/**
 * OpenAI-compatible LLM client:
 * Priority 1: Alibaba Bailian / DashScope (MODEL_BASE_URL / MODEL_API_KEY / MODEL_NAME)
 * Priority 2: FreeLLMAPI (FREELLM_BASE_URL / FREELLM_API_KEY / FREELLM_MODEL)
 * Priority 3: Optional Kanshan fallback (KANSHAN_*)
 * Offline fallback: Strict deterministic rule parser (only when all channels fail or unconfigured)
 */

function normalizeChatUrl(baseUrl) {
  const trimmed = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (trimmed.endsWith('/chat/completions')) return trimmed;
  if (trimmed.endsWith('/v1')) return `${trimmed}/chat/completions`;
  return `${trimmed}/v1/chat/completions`;
}

const BYOK_BLOCKED_HOSTS = new Set(['169.254.169.254', 'metadata.google.internal', 'metadata.google']);

/**
 * Validates a per-request BYOK (bring-your-own-key) config.
 * Returns a provider object or null. The key is only used for this request:
 * never persisted and never logged.
 */
export function normalizeByok(byok) {
  if (!byok || typeof byok !== 'object') return null;
  const baseUrl = String(byok.baseUrl || '').trim();
  const apiKey = String(byok.apiKey || '').trim();
  const model = String(byok.model || '').trim();
  if (!baseUrl || !apiKey || !model) return null;
  if (baseUrl.length > 500 || apiKey.length > 500 || model.length > 200) return null;
  let parsed;
  try {
    parsed = new URL(baseUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (BYOK_BLOCKED_HOSTS.has(parsed.hostname.toLowerCase())) return null;
  return {
    name: 'byok',
    label: '自带模型（BYOK）',
    url: normalizeChatUrl(baseUrl),
    apiKey,
    model,
  };
}

function getLlmProviders(byok = null) {
  const byokProvider = normalizeByok(byok);
  if (byokProvider) return [byokProvider];
  const providers = [];
  if (process.env.MODEL_BASE_URL?.trim() && process.env.MODEL_API_KEY?.trim()) {
    providers.push({
      name: 'bailian',
      label: '阿里云百炼（主通道）',
      url: normalizeChatUrl(process.env.MODEL_BASE_URL),
      apiKey: process.env.MODEL_API_KEY.trim(),
      model: process.env.MODEL_NAME?.trim() || 'qwen-flash',
    });
  }
  if (process.env.FREELLM_BASE_URL?.trim() && process.env.FREELLM_API_KEY?.trim()) {
    const configuredModel = process.env.FREELLM_MODEL?.trim() || 'auto';
    const candidateModels = Array.from(
      new Set([configuredModel, 'glyph-cluster', 'qwen3.5-9b']),
    );
    for (const model of candidateModels) {
      providers.push({
        name: 'freellm',
        label: model === configuredModel ? 'FreeLLMAPI（第二备选）' : 'FreeLLMAPI（备选槽位）',
        url: normalizeChatUrl(process.env.FREELLM_BASE_URL),
        apiKey: process.env.FREELLM_API_KEY.trim(),
        model,
      });
    }
  }
  if (process.env.KANSHAN_BASE_URL?.trim() && process.env.KANSHAN_API_KEY?.trim()) {
    providers.push({
      name: 'kanshan',
      label: '知乎看山工作台（可选）',
      url: normalizeChatUrl(process.env.KANSHAN_BASE_URL),
      apiKey: process.env.KANSHAN_API_KEY.trim(),
      model: process.env.KANSHAN_MODEL?.trim() || 'gpt-4o-mini',
    });
  }
  return providers;
}

export async function callChatCompletion(
  messages,
  { temperature = 0.1, maxTokens = 2400, modelOverride = null, providerOnly = null, timeoutMs = null, byok = null } = {},
) {
  let providers = getLlmProviders(byok);
  if (providerOnly) {
    providers = providers.filter((p) => p.name === providerOnly);
  }
  const baseTimeoutMs = Number(timeoutMs || process.env.LLM_TIMEOUT_MS || 25000);
  const errors = [];

  for (const provider of providers) {
    const activeModel = modelOverride && provider.name === 'bailian' ? modelOverride : provider.model;
    const attemptTimeoutMs = provider.name === 'bailian' || provider.name === 'byok' ? baseTimeoutMs : Math.min(baseTimeoutMs, 8000);
    try {
      const response = await fetch(provider.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${provider.apiKey}`,
        },
        body: JSON.stringify({
          model: activeModel,
          messages,
          temperature,
          max_tokens: maxTokens,
        }),
        signal: AbortSignal.timeout(attemptTimeoutMs),
      });
      const data = await response.json();
      const content = data?.choices?.[0]?.message?.content;
      if (!response.ok || !content) {
        errors.push(`${provider.name}(${activeModel}): ${data?.error?.message || `HTTP ${response.status}`}`);
        continue;
      }
      return {
        ok: true,
        mode: 'live',
        provider: provider.name,
        providerLabel: provider.label,
        model: activeModel,
        content,
      };
    } catch (error) {
      errors.push(`${provider.name}(${activeModel}): ${error?.message || 'timeout'}`);
    }
  }

  return {
    ok: false,
    mode: 'degraded',
    provider: 'rule_fallback',
    providerLabel: providers.length ? '模型调用失败，已切换本地规则降级解析' : '未配置模型密钥（本地规则降级解析）',
    errors,
    content: '',
  };
}

/**
 * Deterministic rule-based structured extractor used as offline/degraded fallback
 * or to supplement strict extraction when LLM keys are not yet filled in .env.
 * Strictly NEVER invents missing quantity, price, or company entity.
 */
export function ruleExtractInquiry(text) {
  const raw = String(text || '').trim();
  const lower = raw.toLowerCase();

  // Category detection
  let categoryKey = 'general_creative';
  let productName = '文创定制商品';
  if (/帆布袋|托特袋|canvas\s*bag|tote\s*bag/i.test(raw)) {
    categoryKey = 'canvas_bag';
    productName = /刺绣|embroider/i.test(raw) ? '刺绣帆布袋' : '定制帆布袋';
  } else if (/书签|bookmark/i.test(raw)) {
    categoryKey = 'wooden_bookmark';
    productName = /木|wood/i.test(raw) ? '木质书签' : '定制书签';
  } else if (/徽章|冰箱贴|pin|badge|magnet/i.test(raw)) {
    categoryKey = 'metal_badge';
    productName = /冰箱贴|magnet/i.test(raw) ? '金属冰箱贴' : '金属徽章';
  } else if (/手账|笔记本|贴纸|notebook|sticker|stationery/i.test(raw)) {
    categoryKey = 'paper_stationery';
    productName = /贴纸|sticker/i.test(raw) ? '文创贴纸' : '纸质手账本';
  }

  // Country detection (explicit only — NEVER silently default to Germany)
  let countryCode = null;
  let countryMentioned = false;
  if (/荷兰|netherlands|dutch|amsterdam|rotterdam|鹿特丹|\.nl\b/i.test(raw)) {
    countryCode = 'NL';
    countryMentioned = true;
  } else if (/意大利|italy|italian|genoa|热那亚|milan|米兰|rome|罗马|venice|威尼斯|trieste|\.it\b/i.test(raw)) {
    countryCode = 'IT';
    countryMentioned = true;
  } else if (/法国|france|french|paris|巴黎|marseille|马赛|le\s*havre|勒阿弗尔|\.fr\b/i.test(raw)) {
    countryCode = 'FR';
    countryMentioned = true;
  } else if (/西班牙|spain|spanish|madrid|马德里|barcelona|巴塞罗那|valencia|瓦伦西亚|\.es\b/i.test(raw)) {
    countryCode = 'ES';
    countryMentioned = true;
  } else if (/英国|\buk\b|united\s*kingdom|britain|london|伦敦|felixstowe|southampton|\.co\.uk\b|\.uk\b/i.test(raw)) {
    countryCode = 'GB';
    countryMentioned = true;
  } else if (/马来西亚|malaysia|kuala\s*lumpur|吉隆坡|\.my\b/i.test(raw)) {
    countryCode = 'MY';
    countryMentioned = true;
  } else if (/新加坡|singapore|\.sg\b/i.test(raw)) {
    countryCode = 'SG';
    countryMentioned = true;
  } else if (/德国|germany|munich|berlin|hamburg|汉堡|\.de\b/i.test(raw)) {
    countryCode = 'DE';
    countryMentioned = true;
  }

  // Quantity extraction (strictly explicit only — NEVER invent)
  let quantity = null;
  const qtyPatterns = [
    /(?:数量|moq|qty|quantity)\s*[:：=]?\s*(\d{2,7})\s*(?:[个件条张枚本套批只]|\b(?:pcs|pieces|units|bags|bookmarks|badges|notebooks|stickers)\b)?/i,
    /(\d{2,7})\s*[个件条张枚本套批只]/,
    /(\d{2,7})\s*(?:tote\s*bags|canvas\s*bags|pcs|pieces|units|bags|bookmarks|badges|notebooks|stickers)\b/i,
  ];
  for (const pattern of qtyPatterns) {
    const match = raw.match(pattern);
    if (match) {
      quantity = Number(match[1]);
      break;
    }
  }

  // Material & specs
  const materialMatches = [];
  if (/12\s*oz|12安|帆布|棉|cotton|canvas/i.test(raw)) materialMatches.push('棉质帆布');
  if (/刺绣|embroid/i.test(raw)) materialMatches.push('刺绣工艺');
  if (/激光|雕刻|laser|engrav/i.test(raw)) materialMatches.push('激光雕刻');
  if (/木|胡桃木|榉木|wood|walnut|bamboo/i.test(raw)) materialMatches.push('天然木质');
  if (/锌合金|铁|铜|enamel|metal|zinc/i.test(raw)) materialMatches.push('金属烤漆/珐琅');
  const material = materialMatches.length ? materialMatches.join(' / ') : null;

  const sizeMatch = raw.match(/(\d+(?:\.\d+)?\s*[x×*]\s*\d+(?:\.\d+)?(?:\s*[x×*]\s*\d+(?:\.\d+)?)?\s*(?:cm|mm|inch)?)/i);
  const specs = sizeMatch ? sizeMatch[1].replace(/\s+/g, '') : null;

  // Incoterms
  const incotermMatch = raw.match(/\b(EXW|FOB|CIF|DDP|DAP|CFR)\b/i);
  const incoterms = incotermMatch ? incotermMatch[1].toUpperCase() : null;

  // Certifications
  const certs = [];
  if (/reach/i.test(raw)) certs.push('REACH');
  if (/en71/i.test(raw)) certs.push('EN71');
  if (/\bce\b/i.test(raw)) certs.push('CE');
  if (/epr|verpackg|lucid/i.test(raw)) certs.push('EPR包装法');
  if (/oeko/i.test(raw)) certs.push('OEKO-TEX');
  if (/fsc/i.test(raw)) certs.push('FSC');

  // Explicit financial numbers (only if stated)
  const extractTaggedNumber = (regex) => {
    const m = raw.match(regex);
    return m ? Number(m[1].replaceAll(',', '')) : null;
  };
  const unitFactoryCostRmb = extractTaggedNumber(/(?:出厂价|出厂单价|工厂价|采购单价|成本单价)\s*[:：=]?\s*[¥￥]?\s*(\d+(?:\.\d+)?)/i);
  const freightTotalRmb = extractTaggedNumber(/(?:头程运费|海运运费|运费)\s*[:：=]?\s*[¥￥]?\s*(\d+(?:,\d{3})*(?:\.\d+)?)/i);
  const insuranceTotalRmb = extractTaggedNumber(/(?:保费|保险费)\s*[:：=]?\s*[¥￥]?\s*(\d+(?:,\d{3})*(?:\.\d+)?)/i);
  const complianceCostRmb = extractTaggedNumber(/(?:认证费|检测费|合规费)\s*[:：=]?\s*[¥￥]?\s*(\d+(?:,\d{3})*(?:\.\d+)?)/i);
  const targetUnitPriceRmb = extractTaggedNumber(/(?:目标单价|报价单价|客户目标价|单价)\s*[:：=]?\s*[¥￥]?\s*(\d+(?:\.\d+)?)/i);
  const targetTotalRmb = extractTaggedNumber(/(?:总货款|目标总价|收入|总价)\s*[:：=]?\s*[¥￥]?\s*(\d+(?:,\d{3})*(?:\.\d+)?)/i);
  const explicitDutyPct = extractTaggedNumber(/(?:关税税率|关税)\s*[:：=]?\s*(\d+(?:\.\d+)?)\s*%/i);

  // Buyer clues
  const companyMatch = raw.match(/(?:公司名?称?|买家公司|Company|Buyer)\s*[:：]\s*([^\n，,;；]+)/i)
    || raw.match(/\b([A-Z][A-Za-z0-9&\-. ]{2,55}(?:GmbH\s*&\s*Co\.?\s*KG|S\.p\.A\.|S\.r\.l\.|B\.V\.|GmbH|Ltd\.?|Limited|Sdn\.?\s*Bhd\.?|Pte\.?\s*Ltd\.?|Inc\.?|LLC|S\.A\.|AG))(?=\s|[，,;；。（()]|$)/);
  const websiteMatch = raw.match(/(?:官网|网站|Website|URL)\s*[:：]?\s*((?:https?:\/\/)?[a-z0-9.-]+\.[a-z]{2,}(?:\/\S*)?)/i);
  const emailMatch = raw.match(/([a-zA-Z0-9._%+-]+@([a-zA-Z0-9.-]+\.[a-zA-Z]{2,}))/);

  const companyName = companyMatch ? companyMatch[1].trim() : null;
  const website = websiteMatch ? websiteMatch[1].trim() : null;
  const email = emailMatch ? emailMatch[1].trim() : null;
  const emailDomain = emailMatch ? emailMatch[2].toLowerCase() : null;

  // Payment red-flag signals
  const paymentFlags = [];
  if (/个人账户|私人账户|personal\s*account/i.test(raw)) paymentFlags.push('买家要求使用个人账户收付款');
  if (/货到付款|cod\b|cash\s*on\s*delivery/i.test(raw)) paymentFlags.push('买家要求货到付款（COD），无定金保障');
  if (/不签合同|免合同|no\s*contract/i.test(raw)) paymentFlags.push('买家拒绝签署正式外贸合同');
  if (emailDomain && /(gmail\.com|yahoo\.com|hotmail\.com|outlook\.com|qq\.com|163\.com)/.test(emailDomain)) {
    paymentFlags.push(`买家使用免费公共邮箱（${emailDomain}），非企业域名邮箱`);
  }

  const fxMatch = raw.match(/(?:target\s*price|unit\s*price|price|目标价|单价)\s*[:：=]?\s*(\$|€|USD|EUR)\s*(\d+(?:\.\d+)?)/i)
    || raw.match(/(\$|€)\s*(\d+(?:\.\d+)?)\s*\/\s*(?:pc|pcs|piece|unit|件)/i);
  let fxNote = null;
  let fxUnitPriceRmb = null;
  if (fxMatch) {
    const cur = /€|EUR/i.test(fxMatch[1]) ? 'EUR' : 'USD';
    const rate = cur === 'EUR' ? 7.8 : 7.25;
    fxUnitPriceRmb = Number((Number(fxMatch[2]) * rate).toFixed(2));
    fxNote = `外币目标价 ${cur} ${fxMatch[2]} 按假设汇率 1 ${cur} = ¥${rate} 折算为 ¥${fxUnitPriceRmb}（汇率可调，非实时）`;
  }
  let derivedUnitPriceRmb = targetUnitPriceRmb ?? fxUnitPriceRmb;
  if (!derivedUnitPriceRmb && targetTotalRmb && quantity) {
    derivedUnitPriceRmb = Number((targetTotalRmb / quantity).toFixed(2));
  }

  return {
    productName,
    categoryKey,
    material,
    specs,
    quantity,
    destinationCountry: countryCode,
    countryMentioned,
    incoterms,
    certifications: certs,
    targetUnitPriceRmb: derivedUnitPriceRmb,
    fxNote,
    targetTotalRmb,
    unitFactoryCostRmb,
    freightTotalRmb,
    insuranceTotalRmb,
    complianceCostRmb,
    explicitDutyRate: explicitDutyPct !== null ? explicitDutyPct / 100 : null,
    buyerClues: {
      companyName,
      website,
      email,
      emailDomain,
      country: countryMentioned ? countryCode : null,
    },
    paymentFlags,
    rawLength: lower.length,
  };
}

/**
 * Uses real LLM when configured to refine structured extraction; falls back to
 * deterministic ruleExtractInquiry if LLM is unavailable or fails.
 */
export async function extractInquiryStructured(inquiryText, { byok = null } = {}) {
  const baseline = ruleExtractInquiry(inquiryText);
  const providers = getLlmProviders(byok);

  if (providers.length === 0) {
    return {
      extracted: baseline,
      llmMeta: {
        mode: 'degraded',
        provider: 'rule_fallback',
        label: '未配置大模型密钥（本地规则降级解析，未编造任何缺失字段）',
      },
    };
  }

  const systemPrompt = [
    '你是「算得清」外贸询盘结构化提取助手。请严格根据原文提取 JSON，绝不可编造或猜测未出现的字段！',
    '规则：',
    '1. 原文未明确给出数量时，quantity 必须为 null（禁止猜 500/1000 等 MOQ）。',
    '2. 原文未给出公司名称或官网时，对应字段必须为 null。',
    '3. categoryKey 仅允许：canvas_bag, wooden_bookmark, metal_badge, paper_stationery, general_creative。',
    '4. destinationCountry 仅允许 DE, NL, IT, FR, ES, GB, SG, MY 或 null（原文未提及目的国或目的港时必须输出 null 且 countryMentioned=false，严禁静默默认德国）。',
    '5. paymentFlags 仅允许填写高风险红旗信号（个人账户收付款、货到付款/COD 无定金保障、拒绝签合同、免费公共邮箱）；外贸常规付款条款（如 T/T 30% 定金 + 70% 见提单副本、L/C 信用证）严禁标为红旗！',
    '6. dfmTips 必须结合当前产品、材质、工艺、尺寸、包装与目的国法规，动态生成 3 条具体的降本或可制造性建议（每条 1 句话，具体可执行）。',
    '7. 仅输出合法 JSON 对象，不要包含 markdown 代码块以外的解释文字。',
  ].join('\n');

  const userPrompt = `询盘原文：\n${inquiryText}\n\n请输出 JSON，字段结构：\n{\n  "productName": string,\n  "categoryKey": string,\n  "material": string|null,\n  "specs": string|null,\n  "quantity": number|null,\n  "destinationCountry": "DE"|"NL"|"IT"|"FR"|"ES"|"GB"|"SG"|"MY"|null,\n  "countryMentioned": boolean,\n  "incoterms": string|null,\n  "certifications": string[],\n  "targetUnitPriceRmb": number|null, "productNameEn": string|null,\n  "unitFactoryCostRmb": number|null,\n  "freightTotalRmb": number|null,\n  "insuranceTotalRmb": number|null,\n  "complianceCostRmb": number|null,\n  "buyerClues": { "companyName": string|null, "website": string|null, "email": string|null, "emailDomain": string|null, "country": string|null },\n  "paymentFlags": string[],\n  "dfmTips": string[]\n}`;

  const res = await callChatCompletion(
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    { temperature: 0.05, maxTokens: 2400, byok },
  );

  if (!res.ok) {
    return {
      extracted: baseline,
      llmMeta: {
        mode: 'degraded',
        provider: 'rule_fallback',
        label: `${res.providerLabel}（${res.errors.join('; ')}）`,
      },
    };
  }

  try {
    const jsonMatch = res.content.match(/\{[\s\S]*\}/);
    const cleaned = (jsonMatch ? jsonMatch[0] : res.content)
      .replace(/^```json\s*/i, '')
      .replace(/```$/i, '')
      .trim();
    const parsed = JSON.parse(cleaned);

    const allowedCategories = new Set([
      'canvas_bag',
      'wooden_bookmark',
      'metal_badge',
      'paper_stationery',
      'general_creative',
    ]);
    const allowedCountries = new Set(['DE', 'NL', 'IT', 'FR', 'ES', 'GB', 'SG', 'MY']);
    const sanitizePaymentFlags = (flags = []) =>
      Array.from(
        new Set(
          (flags || [])
            .map((f) => String(f || '').trim())
            .filter(Boolean)
            .filter((f) => {
              const isHighRisk =
                /(个人账户|私人账户|personal\s*account|货到付款|\bcod\b|cash\s*on\s*delivery|不签合同|免合同|拒绝.*合同|no\s*contract|失信|诉讼|欺诈|破产|scam|fraud|bankrupt|lawsuit|公开异常|免费公共邮箱|gmail\.com|yahoo\.com|hotmail\.com|outlook\.com|qq\.com|163\.com)/i.test(
                  f,
                );
              if (!isHighRisk) return false;
              const isNormalTt =
                /(t\/t|30%|70%|定金|提单|b\/l|l\/c|信用证)/i.test(f) &&
                !/(个人账户|货到付款|\bcod\b|不签合同|拒绝.*合同)/i.test(f);
              return !isNormalTt;
            }),
        ),
      );
    const parsedQty =
      parsed.quantity !== null && parsed.quantity !== undefined && Number(parsed.quantity) > 0
        ? Number(parsed.quantity)
        : null;
    const toPositiveOrNull = (val) =>
      val !== null && val !== undefined && val !== '' && Number.isFinite(Number(val)) && Number(val) > 0
        ? Number(val)
        : null;
    const cleanStrOrNull = (val) =>
      typeof val === 'string' && val.trim() && !/^(null|none|n\/a|未知)$/i.test(val.trim())
        ? val.trim()
        : null;

    const merged = {
      ...baseline,
      productName: cleanStrOrNull(parsed.productName) ?? baseline.productName,
      categoryKey: allowedCategories.has(parsed.categoryKey) ? parsed.categoryKey : baseline.categoryKey,
      material: cleanStrOrNull(parsed.material) ?? baseline.material,
      specs: cleanStrOrNull(parsed.specs) ?? baseline.specs,
      quantity: baseline.quantity ?? parsedQty,
      destinationCountry: baseline.countryMentioned
        ? baseline.destinationCountry
        : allowedCountries.has(parsed.destinationCountry)
          ? parsed.destinationCountry
          : null,
      countryMentioned: baseline.countryMentioned || Boolean(allowedCountries.has(parsed.destinationCountry)),
      incoterms: cleanStrOrNull(parsed.incoterms) ?? baseline.incoterms,
      certifications: Array.from(
        new Set([...(baseline.certifications || []), ...(Array.isArray(parsed.certifications) ? parsed.certifications : [])]),
      ),
      targetUnitPriceRmb: baseline.targetUnitPriceRmb ?? toPositiveOrNull(parsed.targetUnitPriceRmb),
      unitFactoryCostRmb: baseline.unitFactoryCostRmb ?? toPositiveOrNull(parsed.unitFactoryCostRmb),
      freightTotalRmb: baseline.freightTotalRmb ?? toPositiveOrNull(parsed.freightTotalRmb),
      insuranceTotalRmb: baseline.insuranceTotalRmb ?? toPositiveOrNull(parsed.insuranceTotalRmb),
      complianceCostRmb: baseline.complianceCostRmb ?? toPositiveOrNull(parsed.complianceCostRmb),
      buyerClues: {
        companyName: baseline.buyerClues.companyName ?? cleanStrOrNull(parsed.buyerClues?.companyName),
        website: baseline.buyerClues.website ?? cleanStrOrNull(parsed.buyerClues?.website),
        email: baseline.buyerClues.email ?? cleanStrOrNull(parsed.buyerClues?.email),
        emailDomain: baseline.buyerClues.emailDomain ?? cleanStrOrNull(parsed.buyerClues?.emailDomain),
        country: baseline.buyerClues.country ?? cleanStrOrNull(parsed.buyerClues?.country),
      },
      paymentFlags: sanitizePaymentFlags([
        ...(baseline.paymentFlags || []),
        ...(Array.isArray(parsed.paymentFlags) ? parsed.paymentFlags : []),
      ]),
      dfmTips: Array.isArray(parsed.dfmTips)
        ? parsed.dfmTips
            .map((t) => (typeof t === 'string' ? t.trim() : ''))
            .filter(Boolean)
            .slice(0, 3)
        : null,
    };
    return {
      extracted: merged,
      llmMeta: {
        mode: 'live',
        provider: res.provider,
        label: `${res.providerLabel} (${res.model})`,
      },
    };
  } catch {
    return {
      extracted: baseline,
      llmMeta: {
        mode: 'degraded',
        provider: 'rule_fallback',
        label: '模型输出非合法 JSON，已回退本地规则解析',
      },
    };
  }
}

export const ASSISTANT_SYSTEM_PROMPT = [
  '你是「算得清」的只读解释型 AI 问答助手。你必须严格遵守以下不可违反的诚实红线：',
  '1. 你只能基于用户消息中提供的「当前页面分析快照（JSON）」回答问题，负责解释：利润是如何计算出来的、哪项成本最吃利润、某项费用为何偏高、背调状态代表什么、以及常见外贸术语含义。',
  '2. 严禁编造页面快照中不存在的新汇率、新税率、新关税编码或企业背调事实。如果快照中缺少某项数据，请如实回答「当前页面未包含该数据」。',
  '3. 若背调中存在 no_public_record、quota_exhausted、missing_entity、missing_key 或 rate_limited 状态，严禁安慰用户「对方没问题」「很安全」「靠谱」或「可以放心合作」，必须如实说明当前公开渠道无法确认，并建议先向买家索要企业全称、官网或 VAT/EORI 税号做核查。',
  '4. 回答简洁清晰，优先引用快照中的具体数字与条目，分点说明，控制在 200 字以内。',
].join('\n');

const FORBIDDEN_REASSURANCE_RE = /(对方没问题|很安全|完全安全|放心合作|肯定靠谱|绝对靠谱|没有风险|无风险)/g;

function buildDeterministicAssistantFallback(question, ctx = {}) {
  const q = String(question || '').trim();
  const profit = ctx.profit;
  const dd = ctx.dueDiligence;

  if (/vat|增值税|gst|sst|单列|现金流/i.test(q)) {
    if (profit?.breakdown) {
      return `在当前测算中，${profit.breakdown.vatLabel} 为 ¥${Number(profit.breakdown.importVatCashflowRmb || 0).toLocaleString('zh-CN')}。${profit.breakdown.vatNote}（当前状态：${profit.breakdown.vatIncludedInCost ? '已并入总成本' : '单列为现金流占用，不计入总成本'}）。`;
    }
    return '在标准 B2B 出口模式下，目的国进口 VAT/GST 可凭进口商税号抵扣，因此默认作为现金流占用单列、不计入采购与履约成本；若走不可抵扣的包税（DDP）渠道，可在算账台开启「将进口 VAT 并入成本」。';
  }

  if (/背调|买家|安全|靠谱|红旗|风险/i.test(q)) {
    if (!dd) return '当前尚未完成买家背调分析，请先运行一次「开始背调与算账」。';
    const items = Array.isArray(dd.items) ? dd.items : [];
    const verified = items.filter((i) => i.status === 'verified').length;
    const unconfirmed = items.length - verified;
    const redText = dd.redFlags?.length ? `检测到 ${dd.redFlags.length} 项交易红旗（如：${dd.redFlags[0]}）。` : '';
    if (verified === 0 || dd.entityState === 'missing_entity') {
      return `${redText}当前背调结论为「${dd.summary || '公开渠道无法确认'}」，${unconfirmed} 项维度均无法通过公开渠道确认（不代表对方安全或有问题）。建议先向买家索要完整英文公司名、官网与 VAT/EORI 税号并坚持安全付款条款。`;
    }
    return `${redText}当前背调已核验 ${verified}/${items.length} 项公开记录，其余 ${unconfirmed} 项公开渠道无法确认。请点击来源外链人工复核，切勿仅凭初筛结论直接放行赊销或个人账户收款。`;
  }

  if (/吃利润|成本|最高|利润|怎么算|亏损/i.test(q)) {
    if (!profit || profit.status !== 'calculated') {
      return `当前尚未完成利润核算（${profit?.message || '缺少订单数量 MOQ'}），请先补填数量后再查看各项成本占比。`;
    }
    const { breakdown, scenarios, summary } = profit;
    const base = scenarios.base;
    const drivers = [
      { name: '采购货值', val: breakdown.goodsValueRmb },
      { name: '头程运保', val: breakdown.cifRmb - breakdown.goodsValueRmb },
      { name: '进口关税', val: breakdown.dutyRmb },
      { name: '合规认证费', val: breakdown.complianceCostRmb },
      { name: '退货与售后损耗', val: base.returnLossRmb },
      { name: '清关查验杂费', val: base.customsMiscRmb },
      { name: '汇损与结汇费', val: base.fxLossRmb },
    ].sort((a, b) => b.val - a.val);
    const top2 = drivers.slice(0, 2).map((d) => `${d.name}（¥${Math.round(d.val).toLocaleString('zh-CN')}）`).join('、');
    return `当前基准总收入 ¥${summary.revenueRmb.toLocaleString('zh-CN')}，总成本 ¥${summary.totalCostRmb.toLocaleString('zh-CN')}（显性 ¥${base.explicitCostRmb.toLocaleString('zh-CN')} + 隐性 ¥${base.hiddenCostRmb.toLocaleString('zh-CN')}），基准净利润 ¥${summary.profitRmb.toLocaleString('zh-CN')}（净利率 ${summary.marginPct}%）。最吃利润的前两项是：${top2}；盈亏平衡单价为 ¥${summary.breakEvenUnitPriceRmb}/件。`;
  }

  if (!profit && !dd) {
    return '当前页面尚未生成分析快照。请先粘贴买家需求并点击「开始背调与算账」，之后我可以基于测算结果为你逐项解释。';
  }
  const profitLine =
    profit?.status === 'calculated'
      ? `当前基准净利润 ¥${profit.summary.profitRmb.toLocaleString('zh-CN')}（净利率 ${profit.summary.marginPct}%，盈亏平衡价 ¥${profit.summary.breakEvenUnitPriceRmb}/件）。`
      : `利润测算暂未出数（${profit?.message || '缺少数量'}）。`;
  const ddLine = dd ? `买家背调摘要：${dd.summary || '公开渠道无法确认'}（未核验项均不可视为安全担保）。` : '';
  return `${profitLine}${ddLine}你可以继续追问具体某项费用构成、VAT 口径或背调维度含义。`;
}

export async function answerReadOnlyAssistant(question, contextSnapshot = {}, { byok = null } = {}) {
  const cleanQuestion = String(question || '').trim();
  if (!cleanQuestion) {
    return {
      ok: false,
      mode: 'invalid',
      answer: '请输入想了解的问题。',
    };
  }

  const providers = getLlmProviders(byok);
  if (providers.length === 0) {
    return {
      ok: true,
      mode: 'rule_fallback',
      answer: buildDeterministicAssistantFallback(cleanQuestion, contextSnapshot),
    };
  }

  const compactSnapshot = JSON.stringify(contextSnapshot || {}).slice(0, 8000);
  const res = await callChatCompletion(
    [
      { role: 'system', content: ASSISTANT_SYSTEM_PROMPT },
      {
        role: 'user',
        content: `当前页面分析快照（只读事实依据）：\n${compactSnapshot}\n\n用户问题：${cleanQuestion}`,
      },
    ],
    { temperature: 0.1, maxTokens: 500, timeoutMs: 12000, byok },
  );

  if (!res.ok || !res.content) {
    return {
      ok: true,
      mode: 'rule_fallback',
      answer: buildDeterministicAssistantFallback(cleanQuestion, contextSnapshot),
    };
  }

  const hasNonVerifiedDd = (contextSnapshot?.dueDiligence?.items || []).some((i) => i.status !== 'verified');
  let safeAnswer = res.content.trim();
  if (hasNonVerifiedDd || contextSnapshot?.dueDiligence?.entityState === 'missing_entity') {
    safeAnswer = safeAnswer.replace(FORBIDDEN_REASSURANCE_RE, '当前公开渠道无法确认，仍需人工核查');
  }

  return {
    ok: true,
    mode: 'live',
    answer: safeAnswer,
  };
}
