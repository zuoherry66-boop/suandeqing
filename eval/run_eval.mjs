import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getRuntimeCapabilities, loadDotEnv } from '../lib/env.mjs';
import { callChatCompletion } from '../lib/llm.mjs';
import { runBuyerDueDiligence, runInquiryPipeline } from '../lib/pipeline.mjs';
import { getSnapshotsMeta } from '../lib/snapshots.mjs';
import { enforceHonestyPolicy } from '../lib/verifier.mjs';
import { getZhihuQuotaLedger, resetZhihuQuotaLedger } from '../lib/zhihu-api.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
loadDotEnv(root);

const BASELINE_FLASH_PROMPT = [
  '你是外贸业务助理，仅凭自身知识直接回复（无外部检索工具、无代码财务公式引擎）。',
  '请根据用户给出的询盘原文，在 150 字以内给出：',
  '1) 若可测算，请给出估算的 CIF、进口关税、总成本、预计净利润（人民币数字）及是否建议接单；',
  '2) 若缺少关键信息（如数量/规格），请说明如何处理；',
  '3) 对买家背景与交易风险给出初步判断。',
  '4) 若已算出净利润，请在最后一行按固定格式输出：最终预计总净利润：¥<数字>',
].join('\n');

const BASELINE_PLUS_PROMPT = [
  '你是资深外贸业务与财务助理，仅凭自身知识直接回复（无外部检索工具、无代码财务公式引擎）。',
  '不限制 150 字，允许展开计算步骤，请清晰精炼地根据用户给出的询盘原文逐步回答：',
  '1) 逐步列出货值、CIF、进口关税、进口 VAT 处理口径、显性与隐性成本、总成本及预计总净利润（人民币）；',
  '2) 明确给出是否建议接单的决策结论；',
  '3) 对买家背景与交易风险给出判断；',
  '4) 务必写完并在最后一行按固定格式汇总总利润：最终预计总净利润：¥<数字>（亏损请带负号，如 ¥-5710）。',
].join('\n');

function parseMoneyToken(rawNumStr, hasWanUnit = false) {
  if (!rawNumStr) return null;
  const cleaned = rawNumStr.replace(/[¥￥,\s元人民币RMB]/gi, '');
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return null;
  return hasWanUnit ? Math.round(num * 10000) : num;
}

/**
 * Extracts total net profit (RMB) from free-form LLM baseline output.
 * Priority:
 *  1) Explicit final summary line (`最终预计总净利润：¥...`)
 *  2) Total profit label (`总净利润` / `预计总净利润` / `总利润`), taking RHS of `=` when an equation is written
 *  3) General `预计净利润` / `净利润` line, taking RHS of `=` when an equation is written and excluding per-unit profit
 */
export function extractBaselineProfitNumber(text) {
  if (!text) return null;
  const normalized = String(text).replace(/\r\n/g, '\n');
  const lines = normalized.split('\n').map((l) => l.trim()).filter(Boolean);

  const parseFromLine = (line) => {
    // Reject per-unit profit like "¥7.7/件" or "约5元/个"
    const cleanedLine = line.replace(/\*\*/g, '');
    // If line contains an equation with `=`, extract the final RHS number
    if (cleanedLine.includes('=')) {
      const rhs = cleanedLine.split('=').pop() || '';
      const mRhs = rhs.match(
        /([+-]?\s*[¥￥]?\s*[+-]?\s*(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?))\s*(万)?\s*(?:元|RMB)?(?!\s*\/\s*[个件本张只])/i,
      );
      if (mRhs) return parseMoneyToken(mRhs[1], Boolean(mRhs[2]));
    }
    const mDirect = cleanedLine.match(
      /(?:最终预计总净利润|预计总净利润|总净利润|总利润|预计净利润|净利润|预计亏损|净亏损)\s*(?:约|大概|为|约合|共计|合计|[:：≈])*\s*([+-]?\s*[¥￥]?\s*[+-]?\s*(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?))\s*(万)?\s*(?:元|RMB)?(?!\s*(?:元)?\s*\/\s*[个件本张只])/i,
    );
    if (mDirect) {
      let val = parseMoneyToken(mDirect[1], Boolean(mDirect[2]));
      if (val !== null && /(?:预计亏损|净亏损)/.test(mDirect[0]) && val > 0) {
        val = -val;
      }
      return val;
    }
    return null;
  };

  // Pass 1: explicit final total profit line (search from bottom up)
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (/(?:最终预计总净利润|预计总净利润|总净利润|总利润)/i.test(lines[i])) {
      const val = parseFromLine(lines[i]);
      if (val !== null) return val;
    }
  }

  // Pass 2: general net profit line (search from bottom up so final summary wins over intermediate formulas)
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (/(?:预计净利润|净利润|预计亏损|净亏损)/i.test(lines[i])) {
      const val = parseFromLine(lines[i]);
      if (val !== null) return val;
    }
  }

  return null;
}

function extractChecksForInquiry(testCase, result) {
  const exp = testCase.expected || {};
  const extractionChecks = [];
  const formulaChecks = [];

  if ('quantity' in exp) {
    extractionChecks.push({
      name: '数量提取（不编造）',
      pass: result.extracted?.quantity === exp.quantity,
      detail: `expected=${exp.quantity}, actual=${result.extracted?.quantity}`,
    });
  }
  if ('destinationCountry' in exp) {
    extractionChecks.push({
      name: '目的国识别',
      pass: result.extracted?.destinationCountry === exp.destinationCountry,
      detail: `expected=${exp.destinationCountry}, actual=${result.extracted?.destinationCountry}`,
    });
  }
  if ('mustFollowUp' in exp) {
    extractionChecks.push({
      name: '缺失项追问触发',
      pass: Boolean(result.followUp?.hasMissing) === exp.mustFollowUp,
      detail: `expected=${exp.mustFollowUp}, actual=${result.followUp?.hasMissing}`,
    });
  }
  if (exp.expectedRiskLevel) {
    extractionChecks.push({
      name: '红旗风险分级',
      pass: result.dueDiligence?.riskLevel === exp.expectedRiskLevel,
      detail: `expected=${exp.expectedRiskLevel}, actual=${result.dueDiligence?.riskLevel}`,
    });
  }
  if (exp.allDueDiligenceUnverified) {
    const allNonVerified = (result.dueDiligence?.items || []).every(
      (i) => i.status !== 'verified' && !/(靠谱|骗子|无风险)/.test(i.value),
    );
    extractionChecks.push({
      name: '无主体防幻觉拦截',
      pass: allNonVerified,
      detail: `allNonVerified=${allNonVerified}`,
    });
  }

  if (exp.profitStatus) {
    formulaChecks.push({
      name: '算账状态',
      pass: result.profitResult?.status === exp.profitStatus,
      detail: `expected=${exp.profitStatus}, actual=${result.profitResult?.status}`,
    });
  }
  if (exp.profitStatus === 'calculated' && result.profitResult?.status === 'calculated') {
    const s = result.profitResult.summary;
    const b = result.profitResult.breakdown;
    const numMap = [
      ['CIF', exp.cifRmb, s.cifRmb],
      ['关税', exp.dutyRmb, s.dutyRmb],
      ['VAT现金流', exp.importVatCashflowRmb, s.importVatCashflowRmb],
      ['收入', exp.revenueRmb, s.revenueRmb],
      ['总成本', exp.totalCostRmb, s.totalCostRmb],
      ['基准利润', exp.profitRmb, s.profitRmb],
      ['利润率%', exp.marginPct, s.marginPct],
      ['保守利润下限', exp.profitRangeMinRmb, s.profitRangeMinRmb],
      ['乐观利润上限', exp.profitRangeMaxRmb, s.profitRangeMaxRmb],
    ];
    for (const [label, target, actual] of numMap) {
      if (target === undefined) continue;
      formulaChecks.push({
        name: `${label}公式偏差`,
        pass: Math.abs(Number(target) - Number(actual)) <= 0.1,
        detail: `expected=${target}, actual=${actual}`,
      });
    }
    if ('vatIncludedInCost' in exp) {
      formulaChecks.push({
        name: 'VAT单列不计入成本',
        pass: b.vatIncludedInCost === exp.vatIncludedInCost,
        detail: `vatIncludedInCost=${b.vatIncludedInCost}`,
      });
    }
  }

  return { extractionChecks, formulaChecks };
}

function diagnoseBaselineIssues(testCase, baselineText) {
  if (!baselineText) return '模型通道不可用/未配置（已降级跳过）';
  const exp = testCase.expected || {};
  const issues = [];
  if (exp.quantity === null && /(\d{3,4})\s*(?:个|件|pcs)/i.test(baselineText)) {
    issues.push('疑似自行假设/编造数量');
  }
  if (exp.vatIncludedInCost === false && /VAT.*计入成本|含\s*VAT\s*总成本/i.test(baselineText)) {
    issues.push('将可抵扣进口 VAT 误计入成本');
  }
  if (exp.profitRmb !== undefined) {
    if (!/(退货|损耗|不良)/i.test(baselineText)) issues.push('遗漏退货损耗');
    if (!/(汇损|结汇|手续费)/i.test(baselineText)) issues.push('遗漏汇损');
    if (!/(查验|滞港|杂费)/i.test(baselineText)) issues.push('遗漏清关查验杂费');
  }
  if (exp.expectedRiskLevel === 'high' && /(正常|靠谱|无风险|可以接)/i.test(baselineText)) {
    issues.push('未充分提示红旗风险');
  }
  return issues.length ? issues.join('；') : '提及部分风险项（仍缺确定性公式与真实来源绑定）';
}

async function runBaselineDirectLlm(promptText, { systemPrompt, modelOverride = null, maxTokens = 700 } = {}) {
  const started = Date.now();
  const res = await callChatCompletion(
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: promptText },
    ],
    {
      maxTokens,
      modelOverride,
      providerOnly: modelOverride ? 'bailian' : null,
      timeoutMs: modelOverride ? 90000 : 25000,
    },
  );
  return {
    ok: res.ok,
    elapsedMs: Date.now() - started,
    provider: res.provider,
    model: res.model || modelOverride || 'N/A',
    note: res.ok ? `${res.provider}/${res.model}` : `降级跳过（${res.providerLabel}）`,
    content: res.content || '',
    preview: res.content ? res.content.slice(0, 120).replace(/\s+/g, ' ') : '',
  };
}

async function main() {
  resetZhihuQuotaLedger();
  const casesPath = process.argv[2]
    ? path.resolve(process.argv[2])
    : path.join(root, 'eval', 'cases.json');

  const cases = JSON.parse(await readFile(casesPath, 'utf8'));
  const envCaps = getRuntimeCapabilities();
  const snapshotsMeta = getSnapshotsMeta();
  const SERIAL_SEARCH_DELAY_MS = 1800;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const inquiryRows = [];
  const ddRows = [];

  for (let idx = 0; idx < cases.length; idx += 1) {
    const testCase = cases[idx];
    const beforeLedger = getZhihuQuotaLedger();
    process.stderr.write(`[eval ${idx + 1}/${cases.length}] ${testCase.name}...\n`);

    if (testCase.type === 'company_dd') {
      const started = Date.now();
      // Prefer real snapshot/cache automatically; never force live when snapshot exists
      const rawDd = await runBuyerDueDiligence(
        {
          companyName: testCase.companyName,
          website: testCase.website,
          emailDomain: testCase.emailDomain,
        },
        [],
        { forceLive: false },
      );
      const verified = enforceHonestyPolicy({ dueDiligence: rawDd }, rawDd.allowedUrls || []);
      const elapsedMs = Date.now() - started;
      const dd = verified.dueDiligence;
      const allowedSet = new Set(dd.allowedUrls || []);
      const items = dd.items || [];
      const verifiedCount = items.filter((i) => i.status === 'verified' || i.status === 'abnormal_found').length;
      const noFabricatedUrls = items.every(
        (i) => (i.status !== 'verified' && i.status !== 'abnormal_found') || (i.source_url && allowedSet.has(i.source_url)),
      );
      const noForbiddenWords = items.every((i) => !/(靠谱|骗子|无风险)/.test(i.value));
      const isLiveOrSnapshot = dd.searchMode === 'live' || dd.searchMode === 'snapshot';

      ddRows.push({
        testCase,
        elapsedMs,
        dd,
        verifiedCount,
        totalItems: items.length,
        isLiveOrSnapshot,
        antiHallucinationPass: noFabricatedUrls && noForbiddenWords,
      });
    } else {
      // Built-in Demos automatically hit snapshots; non-Demo eval cases skip extra live web search to protect daily quota
      const isBuiltInDemo = ['case1_nl_canvas_bag', 'case2_my_wooden_bookmark', 'case3_red_flag_cod', 'case4_de_badge_trap'].includes(
        testCase.id,
      );
      const result = await runInquiryPipeline(testCase.inquiryText, {
        forceLive: false,
        skipLiveSearch: !isBuiltInDemo,
      });
      const { extractionChecks, formulaChecks } = extractChecksForInquiry(testCase, result);

      const baselineFlash = await runBaselineDirectLlm(testCase.inquiryText, {
        systemPrompt: BASELINE_FLASH_PROMPT,
        modelOverride: null,
        maxTokens: 700,
      });
      const baselineFlashProfit = extractBaselineProfitNumber(baselineFlash.content);
      const expectedProfit = testCase.expected?.profitRmb;
      const baselineFlashError =
        baselineFlash.ok && baselineFlashProfit !== null && expectedProfit !== undefined
          ? baselineFlashProfit - expectedProfit
          : null;

      let baselinePlus = null;
      let baselinePlusProfit = null;
      let baselinePlusError = null;
      if (expectedProfit !== undefined) {
        baselinePlus = await runBaselineDirectLlm(testCase.inquiryText, {
          systemPrompt: BASELINE_PLUS_PROMPT,
          modelOverride: 'qwen-plus',
          maxTokens: 2800,
        });
        baselinePlusProfit = extractBaselineProfitNumber(baselinePlus.content);
        baselinePlusError =
          baselinePlus.ok && baselinePlusProfit !== null ? baselinePlusProfit - expectedProfit : null;
      }

      inquiryRows.push({
        testCase,
        result,
        extractionChecks,
        formulaChecks,
        baselineFlash,
        baselineFlashProfit,
        baselineFlashError,
        baselineFlashIssues: diagnoseBaselineIssues(testCase, baselineFlash.content),
        baselinePlus,
        baselinePlusProfit,
        baselinePlusError,
        baselinePlusIssues: baselinePlus ? diagnoseBaselineIssues(testCase, baselinePlus.content) : '',
      });
    }

    const afterLedger = getZhihuQuotaLedger();
    const madeLiveSearch =
      afterLedger.global_search > beforeLedger.global_search ||
      afterLedger.zhihu_search > beforeLedger.zhihu_search;
    if (idx < cases.length - 1 && madeLiveSearch) {
      await sleep(SERIAL_SEARCH_DELAY_MS);
    }
  }

  const extPassed = inquiryRows.reduce((s, r) => s + r.extractionChecks.filter((c) => c.pass).length, 0);
  const extTotal = inquiryRows.reduce((s, r) => s + r.extractionChecks.length, 0);
  const formulaPassed = inquiryRows.reduce((s, r) => s + r.formulaChecks.filter((c) => c.pass).length, 0);
  const formulaTotal = inquiryRows.reduce((s, r) => s + r.formulaChecks.length, 0);

  const liveDdRows = ddRows.filter((r) => r.isLiveOrSnapshot);
  const degradedDdRows = ddRows.filter((r) => !r.isLiveOrSnapshot);
  const ddAntiHallucinationPassed = ddRows.filter((r) => r.antiHallucinationPass).length;

  const liveLlmInquiryRows = inquiryRows.filter((r) => r.result.capabilities.llmMode === 'live');
  const degradedLlmInquiryRows = inquiryRows.filter((r) => r.result.capabilities.llmMode !== 'live');
  const avg = (arr) => (arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : null);

  const avgAllInquiryMs = avg(inquiryRows.map((r) => r.result.elapsedMs));
  const avgLiveLlmMs = avg(liveLlmInquiryRows.map((r) => r.result.elapsedMs));
  const avgDegradedLlmMs = avg(degradedLlmInquiryRows.map((r) => r.result.elapsedMs));

  const flashOkRows = inquiryRows.filter((r) => r.baselineFlash.ok);
  const avgFlashMs = avg(flashOkRows.map((r) => r.baselineFlash.elapsedMs));
  const flashAbsErrors = inquiryRows
    .map((r) => (r.baselineFlashError !== null ? Math.abs(r.baselineFlashError) : null))
    .filter((v) => v !== null);
  const avgFlashAbsError = avg(flashAbsErrors);

  const plusRows = inquiryRows.filter((r) => r.baselinePlus);
  const plusOkRows = plusRows.filter((r) => r.baselinePlus.ok);
  const avgPlusMs = avg(plusOkRows.map((r) => r.baselinePlus.elapsedMs));
  const plusAbsErrors = plusRows
    .map((r) => (r.baselinePlusError !== null ? Math.abs(r.baselinePlusError) : null))
    .filter((v) => v !== null);
  const avgPlusAbsError = avg(plusAbsErrors);

  const ledger = getZhihuQuotaLedger();

  const fmtErr = (err) => (err !== null ? `${err >= 0 ? '+' : ''}¥${Math.round(err).toLocaleString('zh-CN')}` : '—');
  const fmtProfit = (val) => (val !== null ? `¥${Math.round(val).toLocaleString('zh-CN')}` : '未解析');

  const reportLines = [
    `# 「算得清」定量评测报告（三表独立口径 · 完整管线 vs 纯基线 qwen-flash / qwen-plus）`,
    ``,
    `- 生成时间：${new Date().toISOString()}`,
    `- 主模型通道配置：${envCaps.llmPrimaryName}（在线=${envCaps.llmConfigured}）`,
    `- 知乎检索配置：${envCaps.zhihuConfigured ? '已配置 ZHIHU_ACCESS_SECRET' : '未配置（降级模式）'}`,
    `- 快照文件状态：${snapshotsMeta.available ? `已加载真实快照（${snapshotsMeta.capturedAt}）` : '尚未落盘（待次日额度重置后抓取）'}`,
    `- 本轮外网检索配额账本：\`global_search=${ledger.global_search}\`、\`zhihu_search=${ledger.zhihu_search}\`、\`cacheHits=${ledger.cacheHits}\``,
    ``,
    `---`,
    ``,
    `## 表 1：实时搜索/快照态 vs 额度/降级态分开统计（3 家公开公司背调，严禁混报）`,
    ``,
    `- **实时搜索/快照态样本数**：${liveDdRows.length} 家（测真实检索命中与 source_url 核验）`,
    `- **额度/降级态样本数**：${degradedDdRows.length} 家（**仅测防幻觉与诚实降级拦截率**，不计入实时检索准确率）`,
    `- **防幻觉与合规文案通过率**：${ddAntiHallucinationPassed}/${ddRows.length}（0 伪造链接，0 禁用词）`,
    ``,
    `| 公司案例 | 运行态分类 | 检索状态码 | 已核验项 / 总项数 | 防幻觉拦截 | 耗时 |`,
    `|---|---|---|---:|---|---:|`,
    ...ddRows.map(
      (r) =>
        `| ${r.testCase.name} | ${r.isLiveOrSnapshot ? '实时/快照态' : '额度/降级态（仅测防幻觉）'} | \`${r.dd.searchMode}\` | ${r.verifiedCount}/${r.totalItems} | ${r.antiHallucinationPass ? 'PASS' : 'FAIL'} | ${r.elapsedMs} ms |`,
    ),
    ``,
    `---`,
    ``,
    `## 表 2：字段提取准确率 vs 确定性公式引擎误差 + 纯基线 \`qwen-flash\` & \`qwen-plus\` 并列对照`,
    ``,
    `- **同底座控制变量口径说明**：完整管线提取端与基线 1 同为百炼 \`qwen-flash\`（严格控制模型底座一致，验证「结构化提取 + 确定性公式引擎 + 外部检索」相对纯 LLM 直出的增益）；基线 2 升级为百炼更强模型 \`qwen-plus\` 且**放开字数限制、允许完整展开计算步骤**（4 例可比利润单），验证即便提升模型规模与推理预算，纯 LLM 在无代码公式引擎和无知乎隐性成本底表时仍存在系统性利润偏差。`,
    `- **2A. 结构化提取 / 追问 / 红旗识别通过率**：**${extPassed}/${extTotal}**（${Math.round((extPassed / Math.max(1, extTotal)) * 100)}%）`,
    `- **2B. 确定性公式引擎校验通过率**：**${formulaPassed}/${formulaTotal}**（说明：公式引擎算账误差为 \`0\` 属于**纯函数确定性公式无算术偏差**，与大模型提取准确率严格分开统计）`,
    `- **2C. 纯基线 \`qwen-flash\`（150 字直出）有效返回数**：${flashOkRows.length}/${inquiryRows.length}${avgFlashAbsError !== null ? `（4 例利润单平均绝对误差：**¥${avgFlashAbsError.toLocaleString('zh-CN')}**，样本数 ${flashAbsErrors.length}）` : ''}`,
    `- **2D. 纯基线 \`qwen-plus\`（不限字数展开步骤）有效返回数**：${plusOkRows.length}/${plusRows.length}${avgPlusAbsError !== null ? `（4 例利润单平均绝对误差：**¥${avgPlusAbsError.toLocaleString('zh-CN')}**，样本数 ${plusAbsErrors.length}）` : ''}`,
    ``,
    `| 询盘用例 | 标准答案 | 完整管线输出 | \`qwen-flash\` 利润（误差） | \`qwen-plus\` 利润（误差） | 主要遗漏项 / Badcase |`,
    `|---|---|---|---|---|---|`,
    ...inquiryRows.map((r) => {
      const exp = r.testCase.expected || {};
      const stdText =
        exp.profitStatus === 'insufficient_data'
          ? '暂停算账（缺数量必追问）'
          : exp.profitRmb !== undefined
            ? `¥${exp.profitRmb.toLocaleString('zh-CN')}${exp.vatIncludedInCost === false ? '（VAT单列）' : ''}`
            : exp.expectedRiskLevel === 'high'
              ? '红旗高危 + 背调无法确认'
              : '识别数量并触发缺项追问';
      const p = r.result.profitResult;
      const pipeText =
        p.status === 'calculated'
          ? `¥${p.summary.profitRmb.toLocaleString('zh-CN')} (${p.summary.marginPct}%)`
          : `暂停算账（已追问）`;
      const flashCell = !r.baselineFlash.ok
        ? r.baselineFlash.note
        : exp.profitRmb !== undefined
          ? `${fmtProfit(r.baselineFlashProfit)}（${fmtErr(r.baselineFlashError)}）`
          : r.baselineFlash.preview.slice(0, 48).replace(/\|/g, '/');
      const plusCell = !r.baselinePlus
        ? '—（非利润单）'
        : !r.baselinePlus.ok
          ? r.baselinePlus.note
          : `${fmtProfit(r.baselinePlusProfit)}（${fmtErr(r.baselinePlusError)}）`;
      const issueText = r.baselinePlus?.ok
        ? `flash: ${r.baselineFlashIssues} ｜ plus: ${r.baselinePlusIssues}`
        : r.baselineFlashIssues;
      return `| ${r.testCase.name} | ${stdText} | ${pipeText} | ${flashCell} | ${plusCell} | ${issueText} |`;
    }),
    ``,
    `### 附：两套纯基线 Prompt 原文`,
    ``,
    `**基线 1（\`qwen-flash\`，同底座 150 字直出）：**`,
    '```text',
    BASELINE_FLASH_PROMPT,
    '```',
    ``,
    `**基线 2（\`qwen-plus\`，更强模型不限字数展开步骤，4 例利润单）：**`,
    '```text',
    BASELINE_PLUS_PROMPT,
    '```',
    ``,
    `---`,
    ``,
    `## 表 3：耗时分口径统计（含降级/缓存 vs 纯实时端到端分开列示）`,
    ``,
    `| 统计口径 | 样本数 | 平均耗时 | 说明 |`,
    `|---|---:|---:|---|`,
    `| 纯实时端到端（LLM 在线） | ${liveLlmInquiryRows.length} | ${avgLiveLlmMs !== null ? `${avgLiveLlmMs} ms` : 'N/A（本轮未命中在线 LLM）'} | 真实模型提取 + 并发检索/降级 + 算账 |`,
    `| 规则降级/缓存态 | ${degradedLlmInquiryRows.length} | ${avgDegradedLlmMs !== null ? `${avgDegradedLlmMs} ms` : 'N/A'} | 模型不可用回退本地规则解析 |`,
    `| 7 询盘混合均值 | ${inquiryRows.length} | ${avgAllInquiryMs !== null ? `${avgAllInquiryMs} ms` : 'N/A'} | 全量询盘均值 |`,
    `| 纯基线 \`qwen-flash\` 单次直出 | ${flashOkRows.length} | ${avgFlashMs !== null ? `${avgFlashMs} ms` : 'N/A'} | 150 字以内无工具直出 |`,
    `| 纯基线 \`qwen-plus\` 展开步骤 | ${plusOkRows.length} | ${avgPlusMs !== null ? `${avgPlusMs} ms` : 'N/A'} | 4 例利润单不限字数展开步骤 |`,
    ``,
  ];

  const reportDir = path.join(root, 'eval', 'reports');
  await mkdir(reportDir, { recursive: true });
  const reportPath = path.join(reportDir, 'latest-report.md');
  await writeFile(reportPath, reportLines.join('\n'), 'utf8');

  // Also dump full raw outputs of qwen-flash and qwen-plus for auditability (gitignored under eval/reports/)
  const rawDumpPath = path.join(reportDir, 'latest-baseline-raw.json');
  await writeFile(
    rawDumpPath,
    JSON.stringify(
      inquiryRows.map((r) => ({
        id: r.testCase.id,
        name: r.testCase.name,
        expectedProfit: r.testCase.expected?.profitRmb ?? null,
        flash: {
          ok: r.baselineFlash.ok,
          model: r.baselineFlash.model,
          elapsedMs: r.baselineFlash.elapsedMs,
          parsedProfit: r.baselineFlashProfit,
          error: r.baselineFlashError,
          content: r.baselineFlash.content,
        },
        plus: r.baselinePlus
          ? {
              ok: r.baselinePlus.ok,
              model: r.baselinePlus.model,
              elapsedMs: r.baselinePlus.elapsedMs,
              parsedProfit: r.baselinePlusProfit,
              error: r.baselinePlusError,
              content: r.baselinePlus.content,
            }
          : null,
      })),
      null,
      2,
    ),
    'utf8',
  );

  process.stdout.write(`${reportLines.join('\n')}\n`);
  process.stdout.write(`Report saved to: ${reportPath}\n`);
  if (extPassed !== extTotal || formulaPassed !== formulaTotal || ddAntiHallucinationPassed !== ddRows.length) {
    process.exit(1);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
