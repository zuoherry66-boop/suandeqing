import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PassThrough } from 'node:stream';
import { calculateProfit } from '../lib/profit-engine.mjs';
import { enforceHonestyPolicy } from '../lib/verifier.mjs';
import {
  DEMO_CASES,
  buildEntitySearchQuery,
  rankDueDiligenceResults,
  runInquiryPipeline,
} from '../lib/pipeline.mjs';
import { extractBaselineProfitNumber } from '../eval/run_eval.mjs';
import { server } from '../server.mjs';

// Unit tests must stay deterministic and never burn live daily API quota.
delete process.env.ZHIHU_ACCESS_SECRET;
delete process.env.MODEL_API_KEY;
delete process.env.FREELLM_API_KEY;
delete process.env.KANSHAN_API_KEY;

test('Case 1: 荷兰刺绣帆布袋精确算账且 VAT 单列不计入成本', async () => {
  const demo = DEMO_CASES.find((c) => c.id === 'case1_nl_canvas_bag');
  const result = await runInquiryPipeline(demo.inquiryText);

  assert.equal(result.extracted.quantity, 2000);
  assert.equal(result.extracted.destinationCountry, 'NL');
  assert.equal(result.extracted.buyerClues.companyName, 'Moleskine S.r.l.');
  assert.equal(result.extracted.buyerClues.website, 'https://www.moleskine.com');
  assert.equal(result.demoMeta.isSimulatedInquiry, true);
  assert.equal(result.followUp.hasMissing, false);
  assert.equal(result.profitResult.status, 'calculated');
  assert.equal(result.profitResult.breakdown.vatIncludedInCost, false);

  const s = result.profitResult.summary;
  assert.equal(s.cifRmb, 45400);
  assert.equal(s.dutyRmb, 1816);
  assert.equal(s.importVatCashflowRmb, 9915);
  assert.equal(s.revenueRmb, 70200);
  assert.equal(s.totalCostRmb, 56375);
  assert.equal(s.profitRmb, 13825);
  assert.equal(s.marginPct, 19.7);
  assert.equal(s.profitRangeMinRmb, 10965);
  assert.equal(s.profitRangeMaxRmb, 15983);
});

test('Case 2: 马来西亚木质书签缺数量时必须追问，严禁编造数量', async () => {
  const demo = DEMO_CASES.find((c) => c.id === 'case2_my_bookmark');
  const result = await runInquiryPipeline(demo.inquiryText);

  assert.equal(result.extracted.destinationCountry, 'MY');
  assert.equal(result.extracted.quantity, null);
  assert.equal(result.followUp.hasMissing, true);
  assert.ok(result.missingFields.some((m) => m.field === 'quantity' && m.severity === 'blocking'));
  assert.equal(result.profitResult.status, 'insufficient_data');
  assert.equal(result.dueDiligence.entityState, 'missing_entity');
});

test('Case 3: 无主体与个人账户货到付款必须大面积无法确认并亮红旗', async () => {
  const demo = DEMO_CASES.find((c) => c.id === 'case3_red_flag_cod');
  const result = await runInquiryPipeline(demo.inquiryText);

  assert.equal(result.demoMeta.isFictionalDemo, true);
  assert.equal(result.dueDiligence.entityState, 'missing_entity');
  assert.equal(result.dueDiligence.riskLevel, 'high');
  assert.ok(result.dueDiligence.redFlags.length >= 3);
  assert.ok(result.dueDiligence.items.every((item) => item.status === 'missing_entity'));
  assert.ok(result.dueDiligence.items.every((item) => item.value.includes('无法确认')));
});

test('Verifier: 伪造或未匹配本次检索 URL 的 verified 条目必须被代码强制降级', () => {
  const payload = {
    dueDiligence: {
      redFlags: [],
      items: [
        {
          key: 'entity_existence',
          label: '① 主体真实存在',
          value: '公司很靠谱，经营正常',
          source_title: '伪造来源',
          source_url: 'https://fake.example.com/company',
          source_date: '2026-12-06',
          status: 'verified',
        },
        {
          key: 'negative_records',
          label: '④ 负面舆情',
          value: '无风险、正常',
          source_title: '',
          source_url: '',
          source_date: '',
          status: 'no_public_record',
        },
      ],
    },
    zhihuEvidenceCards: [
      { title: '假帖', source_url: 'https://www.zhihu.com/question/fake-id', status: 'verified' },
    ],
  };

  const checked = enforceHonestyPolicy(payload, ['https://allowed.example.com/real']);
  assert.equal(checked.verificationSummary.downgradedCount, 1);
  assert.equal(checked.dueDiligence.items[0].status, 'no_public_record');
  assert.ok(checked.dueDiligence.items[0].value.includes('无法确认'));
  assert.ok(!/(靠谱|骗子|无风险)/.test(checked.dueDiligence.items[0].value));
  assert.ok(checked.dueDiligence.items[1].value.includes('无法确认'));
  assert.equal(checked.zhihuEvidenceCards.length, 0);
});

test('Profit engine recalculates dynamically when vatAsCost or returnRate changes', () => {
  const res = calculateProfit({
    countryCode: 'DE',
    quantity: 1000,
    unitFactoryCostRmb: 10,
    freightTotalRmb: 2000,
    insuranceTotalRmb: 100,
    targetUnitPriceRmb: 20,
    dutyRate: 0.04,
    vatAsCost: false,
    returnRate: 0.05,
  });
  assert.equal(res.summary.cifRmb, 12100);
  assert.equal(res.summary.dutyRmb, 484);
  assert.equal(res.summary.importVatCashflowRmb, 2391);

  const resWithVatCost = calculateProfit({
    countryCode: 'DE',
    quantity: 1000,
    unitFactoryCostRmb: 10,
    freightTotalRmb: 2000,
    insuranceTotalRmb: 100,
    targetUnitPriceRmb: 20,
    dutyRate: 0.04,
    vatAsCost: true,
    returnRate: 0.05,
  });
  assert.equal(resWithVatCost.summary.totalCostRmb, res.summary.totalCostRmb + 2391);
});

function invokeServer(method, reqPath, bodyObj = null) {
  return new Promise((resolve) => {
    const req = new PassThrough();
    req.method = method;
    req.url = reqPath;
    req.headers = { 'content-type': 'application/json' };

    const chunks = [];
    const res = {
      statusCode: 200,
      headersSent: false,
      headers: {},
      writeHead(code, hdrs = {}) {
        this.statusCode = code;
        this.headers = hdrs;
        this.headersSent = true;
      },
      write(chunk) {
        chunks.push(Buffer.from(chunk));
      },
      end(chunk) {
        if (chunk) chunks.push(Buffer.from(chunk));
        resolve({
          status: this.statusCode,
          headers: this.headers,
          text: Buffer.concat(chunks).toString('utf8'),
        });
      },
    };

    server.emit('request', req, res);
    if (bodyObj !== null) {
      req.end(JSON.stringify(bodyObj));
    } else {
      req.end();
    }
  });
}

test('HTTP server serves health, demos, SSE stream, and recalculation', async () => {
  const healthRes = await invokeServer('GET', '/api/health');
  assert.equal(healthRes.status, 200);
  const health = JSON.parse(healthRes.text);
  assert.equal(health.ok, true);
  assert.equal(health.oauthEnabled, false);

  const sseRes = await invokeServer('POST', '/api/analyze/stream', {
    inquiryText: DEMO_CASES[0].inquiryText,
  });
  assert.equal(sseRes.status, 200);
  assert.equal(sseRes.headers['X-Accel-Buffering'], 'no');
  assert.equal(sseRes.headers['Cache-Control'], 'no-cache, no-transform');
  assert.ok(sseRes.text.includes(': connected'));
  assert.ok(sseRes.text.includes('event: progress'));
  assert.ok(sseRes.text.includes('event: result'));
  assert.ok(sseRes.text.includes('45400'));

  const recalcRes = await invokeServer('POST', '/api/recalculate', {
    categoryKey: 'canvas_bag',
    params: { countryCode: 'SG', quantity: 2000, unitFactoryCostRmb: 19 },
  });
  assert.equal(recalcRes.status, 200);
  const recalc = JSON.parse(recalcRes.text);
  assert.equal(recalc.ok, true);
  assert.equal(recalc.profitResult.countryCode, 'SG');
});

test('.env.example documents required environment variables without secrets', async () => {
  const text = await readFile(new URL('../.env.example', import.meta.url), 'utf8');
  assert.ok(text.includes('ZHIHU_ACCESS_SECRET='));
  assert.ok(text.includes('MODEL_BASE_URL='));
  assert.ok(text.includes('MODEL_API_KEY='));
  assert.ok(text.includes('MODEL_NAME=qwen-flash'));
  assert.ok(text.includes('FREELLM_API_KEY='));
});

test('All 4 built-in DEMO_CASES run cleanly through /api/analyze without errors', async () => {
  const demosRes = await invokeServer('GET', '/api/demos');
  assert.equal(demosRes.status, 200);
  const { demos } = JSON.parse(demosRes.text);
  assert.equal(demos.length, 4);

  for (const demo of demos) {
    const res = await invokeServer('POST', '/api/analyze', { inquiryText: demo.inquiryText });
    assert.equal(res.status, 200);
    const body = JSON.parse(res.text);
    assert.equal(body.ok, true);
    assert.ok(body.quoteAndDfm.dfmTips.length >= 2);
    assert.equal(body.hiddenCostProvenance.length, 3);
  }
});

test('Independent /api/due-diligence recheck marks missing-key mode as missing_key without fabricating', async () => {
  const origSecret = process.env.ZHIHU_ACCESS_SECRET;
  delete process.env.ZHIHU_ACCESS_SECRET;
  try {
    const res = await invokeServer('POST', '/api/due-diligence', {
      companyName: 'Moleskine S.r.l.',
      website: 'https://www.moleskine.com',
      forceLive: true,
    });
    assert.equal(res.status, 200);
    const body = JSON.parse(res.text);
    assert.equal(body.ok, true);
    assert.equal(body.dueDiligence.entityState, 'present');
    assert.equal(body.dueDiligence.searchMode, 'missing_key');
    assert.ok(body.dueDiligence.items.every((i) => i.status === 'missing_key'));
  } finally {
    if (origSecret !== undefined) process.env.ZHIHU_ACCESS_SECRET = origSecret;
  }
});

test('Zhihu API quota code 30002 reports quota_exhausted distinctly from no_public_record', async () => {
  const origFetch = globalThis.fetch;
  const origSecret = process.env.ZHIHU_ACCESS_SECRET;
  process.env.ZHIHU_ACCESS_SECRET = 'dummy-test-token';
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ Code: 30002, Message: 'Quota exceeded', Data: null }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });

  try {
    const res = await invokeServer('POST', '/api/due-diligence', {
      companyName: 'Test GmbH',
      website: 'https://test.de',
      forceLive: true,
    });
    assert.equal(res.status, 200);
    const body = JSON.parse(res.text);
    assert.equal(body.dueDiligence.searchMode, 'quota_exhausted');
    assert.equal(body.dueDiligence.riskLevel, 'quota_exhausted');
    assert.ok(body.dueDiligence.summary.includes('30002'));
    assert.ok(body.dueDiligence.items.every((i) => i.status === 'quota_exhausted'));
  } finally {
    globalThis.fetch = origFetch;
    if (origSecret === undefined) delete process.env.ZHIHU_ACCESS_SECRET;
    else process.env.ZHIHU_ACCESS_SECRET = origSecret;
  }
});

test('Due diligence query builder & ranking prioritizes official/wiki/authority over CN aggregators', () => {
  const query = buildEntitySearchQuery('Moleskine S.r.l.', 'https://www.moleskine.com');
  assert.ok(query.includes('Moleskine S.r.l.'));
  assert.ok(query.includes('moleskine.com'));
  assert.ok(query.includes('official website company registry news'));

  const ranked = rankDueDiligenceResults(
    [
      { title: 'Moleskine 品牌介绍', url: 'https://baike.baidu.com/item/moleskine', excerpt: '百科' },
      { title: 'Moleskine - Wikipedia', url: 'https://en.wikipedia.org/wiki/Moleskine', excerpt: 'Italian company' },
      { title: 'Moleskine Official Store', url: 'https://www.moleskine.com/en-us/', excerpt: 'Official website' },
      { title: 'Moleskine 资讯', url: 'https://www.sohu.com/a/12345', excerpt: '聚合站' },
    ],
    { companyName: 'Moleskine S.r.l.', website: 'https://www.moleskine.com', emailDomain: 'moleskine.com' },
  );

  assert.equal(ranked[0].url, 'https://www.moleskine.com/en-us/');
  assert.equal(ranked[1].url, 'https://en.wikipedia.org/wiki/Moleskine');
  assert.ok(ranked[ranked.length - 1].url.includes('sohu.com') || ranked[ranked.length - 1].url.includes('baidu.com'));
});

test('Baseline profit parser handles equation lines (Case 5) and fixed final summary line without mis-capture', () => {
  assert.equal(
    extractBaselineProfitNumber('收入 54,000 元，总成本 38,450 元，预计净利润：54,000 - 38,450 = 15,550 元。'),
    15550,
  );
  assert.equal(
    extractBaselineProfitNumber('单件利润约 ¥5/件。\n最终预计总净利润：¥13,825'),
    13825,
  );
  assert.equal(
    extractBaselineProfitNumber('综合评估亏损严重。\n最终预计总净利润：¥-5,710'),
    -5710,
  );
  assert.equal(
    extractBaselineProfitNumber('总亏损约 ¥8,505。\n最终预计总净利润：¥-8505'),
    -8505,
  );
  assert.equal(
    extractBaselineProfitNumber('预计净亏损约 ¥6,708 元，不建议接单。'),
    -6708,
  );
});
