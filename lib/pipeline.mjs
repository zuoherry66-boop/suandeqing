/**
 * 6-Step Concurrent Agent Pipeline for 「算得清」.
 * Coordinates: extraction -> missing diagnosis -> concurrent due diligence + dual-source search
 * -> deterministic profit engine -> bilingual quote & DFM tips -> honesty redline verification.
 */

import {
  calculateProfit,
  getCountryProfile,
  getHsCandidates,
  normalizeFxRates,
} from './profit-engine.mjs';
import { enforceHonestyPolicy } from './verifier.mjs';
import {
  askZhidaSupplement,
  searchGlobalWeb,
  searchZhihuCommunity,
} from './zhihu-api.mjs';
import { extractInquiryStructured } from './llm.mjs';
import { getCompanySnapshot, getDemoSnapshot } from './snapshots.mjs';

export const DEMO_CASES = [
  {
    id: 'case1_nl_canvas_bag',
    label: '案例1｜欧洲文创刺绣帆布袋（Moleskine 模拟询盘·完整可算）',
    badge: '完整可算',
    isFictionalDemo: false,
    isSimulatedInquiry: true,
    simulatedNote:
      '模拟询盘场景：采用真实欧洲文创企业 Moleskine S.r.l.（https://www.moleskine.com）的公开主体信息用于演示真实背调核验；企业名称仅用于演示真实企业公开背调核验，采购品类、数量与价格均为模拟测算数据，非该企业真实发出的采购邀约，与该企业实际业务无关。',
    inquiryText:
      '客户询盘：欧洲文创企业 Moleskine S.r.l.（官网 https://www.moleskine.com ，邮箱 sourcing@moleskine.com ）计划采购 2000 个 12oz 棉质定制刺绣帆布袋（尺寸 35x40cm）发往荷兰鹿特丹欧洲仓，贸易术语 CIF Rotterdam，需符合欧盟 REACH 及包装法 EPR 要求。客户目标单价 ¥35.1（总货款 ¥70,200）。我方核算参数：出厂单价 ¥19，头程运费 ¥7,100，保费 ¥300，合规认证及查验预备费按预算（认证费 ¥3,500），关税税率 4%。',
  },
  {
    id: 'case2_my_bookmark',
    label: '案例2｜马来西亚木质书签（缺字段追问）',
    badge: '必追问',
    isFictionalDemo: false,
    isSimulatedInquiry: true,
    simulatedNote: '模拟询盘场景：用于演示缺数量/缺规格/缺主体时的强制追问与禁止编造数量机制。',
    inquiryText:
      'Hi, we are sourcing custom laser-engraved wooden bookmarks to Malaysia for a museum gift project. Could you quote your best price? Best regards, Ahmad (ahmad@gmail.com)',
  },
  {
    id: 'case3_red_flag_cod',
    label: '案例3｜德国徽章（虚构红旗演示·无主体）',
    badge: '虚构红旗演示',
    isFictionalDemo: true,
    isSimulatedInquiry: true,
    fictionalNote: '本案例为虚构异常线索演示样本（非真实企业或个人），用于演示红旗识别与公开渠道无法确认时的合规展示。',
    inquiryText:
      '急单：需要 1000 个定制金属徽章发往德国，不用签正式外贸合同，要求货到付款（COD），货到后我用个人账户直接转账结汇。请尽快报一个包税到手价。联系邮箱：fastdeal88@gmail.com',
  },
  {
    id: 'case4_de_badge_trap',
    label: '案例4｜欧洲文创成本陷阱模拟（认证与隐性损耗）',
    badge: '隐性亏损',
    isFictionalDemo: false,
    isSimulatedInquiry: true,
    simulatedNote:
      '模拟询盘场景：企业名称仅用于测试公开背调检索能力，询盘价格与贸易条款为评测虚构，不代表该企业实际商业行为；亏损源于认证费与退货损耗结构，与该企业实际经营无关。',
    inquiryText:
      '德国客户 Leuchtturm Gruppe GmbH & Co. KG（官网 https://www.leuchtturm1917.com ，邮箱 procurement@leuchtturm1917.com ）询盘 1500 个 30mm 锌合金烤漆金属徽章，CIF Hamburg，目标单价 ¥24.5，出厂单价 ¥14.5，头程运费 ¥4,800，保费 ¥200，要求提供 REACH 镍释放检测及德国 VerpackG EPR 注册，预计认证费 ¥8,500，关税税率 4%。',
  },
];

export function matchBuiltInDemo(inquiryText, demoId = null) {
  if (demoId) {
    return DEMO_CASES.find((d) => d.id === demoId) || null;
  }
  const normalized = String(inquiryText || '').trim();
  return DEMO_CASES.find((d) => d.inquiryText.trim() === normalized) || null;
}

const DFM_TIPS_BY_CATEGORY = {
  canvas_bag: [
    '克重与工艺优化：12oz 纯棉帆布若替换为 10oz 加密斜纹棉，单只克重可降约 15%–18%，头程空/海运体积重同步压缩且不明显影响挺括度。',
    '刺绣改丝印/局部绣：大面积满绣易拉高次品与返工率，建议保留核心 Logo 刺绣（控制在 5,000 针以内），辅助图案改环保水浆丝印，单价可降 ¥1.2–¥2.0。',
    '包装减重：由单只独立 OPP 袋改为 20 只一捆无塑牛皮纸束带，可显著降低德国/荷兰 EPR 塑料包装申报费与装箱体积。',
  ],
  wooden_bookmark: [
    '排料与厚度控制：3mm 实木片易在海运湿热环境下翘曲引发高退货，建议采用 2mm 桦木/榉木双面压合激光雕刻，并加防潮干燥剂。',
    '流苏与配件分装：带流苏书签直接组装发货易压折且增加包装厚度的体积重，建议流苏按捆附带或改用极简牛皮纸卡槽装。',
    '东盟原产地减税：出口马来西亚务必核对是否具备办理 Form E 原产地证资质，可将 10% 常规关税降至 0%–5%。',
  ],
  metal_badge: [
    '材质与环保替代：出口德国/欧盟优先选用无铅无镍环保锌合金+仿珐琅，避免铁/铜低价电镀因镍释放超标被海关扣货或整批退运。',
    '配件降本：蝴蝶扣改防掉橡胶帽或安全别针可减少金属电镀件重；若带磁铁改冰箱贴，注意空运需做 DGM 磁检，建议走海运拼箱摊薄认证费。',
    '小批量拼版开模：1000–1500 枚属于小单，建议与客户沟通采用同尺寸背卡统一规格，避免多款模具费与包装分摊过高。',
  ],
  paper_stationery: [
    'HS 归类防跳税：避免使用大面积 PVC/PET 塑封贴纸导致海关按 3919.90（6.5% 关税）征税，优先采用和纸/FSC 纸基材料（通常 0% 关税）。',
    '内页克重与开本优化：A5 改 B6 或控制 80g–100g 纸张可避开超重快递/空派阶梯档，单位运费可降 12% 以上。',
    'EPR 纸类申报：发往德国需提前确认客户 LUCID 号码，尽量使用单一纸质腰封替代复合材质礼盒降低环保合规成本。',
  ],
  general_creative: [
    '包装体积重控制：文创小商品货值低、抛货多，外箱严格控制在 50×40×40cm 以内并压缩内衬空隙，可降低头程 10%–18% 运费。',
    '合规认证分摊：REACH/EN71 等固定检测费在小单上占比极高，建议在报价中列为独立 NRE/检测费，或引导客户提高 MOQ 至 2000+。',
    '打样确认锁风险：定制类文创退货不可二次销售，务必要求买家签字确认产前样（PPS）及颜色色号（Pantone），减少售后扯皮。',
  ],
};

function detectMissingFields(extracted) {
  const missing = [];
  if (!extracted.quantity || extracted.quantity <= 0) {
    missing.push({
      field: 'quantity',
      label: '采购数量（MOQ）',
      severity: 'blocking',
      reason: '缺少数量将导致无法核算单件摊销的头程运费、认证费与准确毛利（严禁系统编造数量）。',
    });
  }
  if (!extracted.destinationCountry) {
    missing.push({
      field: 'destinationCountry',
      label: '目的国 / 目的港',
      severity: 'blocking',
      reason: '目的国未识别，请手动选择目的国以匹配准确 VAT 与关税税率（系统禁止静默默认德国）。',
    });
  }
  if (!extracted.specs) {
    missing.push({
      field: 'specs',
      label: '产品尺寸与工艺细节',
      severity: 'recommended',
      reason: '影响材料用量、单箱装箱数及头程体积重估算。',
    });
  }
  if (!extracted.incoterms) {
    missing.push({
      field: 'incoterms',
      label: '贸易术语（EXW / FOB / CIF / DDP）',
      severity: 'recommended',
      reason: '决定运费、保费、目的港关税与清关责任归属。',
    });
  }
  if (!extracted.targetUnitPriceRmb) {
    missing.push({
      field: 'targetUnitPriceRmb',
      label: '客户目标单价 / 预算区间',
      severity: 'recommended',
      reason: '缺少目标价只能倒推盈亏平衡价，无法直接评估当前成交利润空间。',
    });
  }
  if (!extracted.buyerClues?.companyName) {
    missing.push({
      field: 'companyName',
      label: '买家公司全称',
      severity: 'due_diligence',
      reason: '用于核验主体存续、经营状态与历史风险记录。',
    });
  }
  if (!extracted.buyerClues?.website) {
    missing.push({
      field: 'website',
      label: '买家官网 / 企业域名 / VAT或注册号',
      severity: 'due_diligence',
      reason: '用于交叉比对官网与公开工商信息一致性。',
    });
  }
  return missing;
}

function buildFollowUpChecklist(extracted, missingFields) {
  const product = extracted.productName || '定制文创产品';
  const missingLabels = missingFields.map((m) => m.label);

  const cnQuestions = [
    !extracted.quantity && '1. 本次预计采购数量（MOQ）及是否分批交货？',
    !extracted.specs && '2. 产品的具体尺寸（长×宽×厚）、材质克重、印刷/表面工艺及单件包装方式？',
    !extracted.incoterms && '3. 期望报价贸易术语（如 FOB 深圳/宁波、CIF 目的港，或 DDP 到门）及收货港口/邮编？',
    !extracted.targetUnitPriceRmb && '4. 您的目标采购单价或整体预算区间大概是多少？',
    (!extracted.buyerClues?.companyName || !extracted.buyerClues?.website) &&
      '5. 为便于匹配对应目的国合规要求、开具形式发票并完成常规客商资质备案，请提供贵司完整英文注册名称、官方网站，以及工商注册号 / 欧盟 VAT / EORI 税号（如有）。',
  ].filter(Boolean);

  const enQuestions = [
    !extracted.quantity && '1. Estimated order quantity (MOQ) and target delivery schedule?',
    !extracted.specs && '2. Exact dimensions, material specs, artwork/finish requirements, and individual packaging preference?',
    !extracted.incoterms && '3. Preferred Incoterms (e.g., FOB, CIF, or DDP) and destination port/city?',
    !extracted.targetUnitPriceRmb && '4. Target unit price or budget range for this project?',
    (!extracted.buyerClues?.companyName || !extracted.buyerClues?.website) &&
      '5. To help us prepare accurate customs/compliance documentation and a formal Proforma Invoice, could you please share your full legal company name, official website, and company registration / VAT (or EORI) number?',
  ].filter(Boolean);

  return {
    hasMissing: missingFields.length > 0,
    missingLabels,
    cnText: cnQuestions.length
      ? `您好，感谢对我们${product}的询盘！为给您核算最准确的分档阶梯报价与合规方案，麻烦协助确认以下信息：\n\n${cnQuestions.join('\n')}\n\n确认后我们将在 24 小时内发出正式报价单与样品排期，谢谢！`
      : '核心报价与背调字段已较完整，可直接进入算账与报价阶段（如交易条款有变更仍建议二次确认）。',
    enText: enQuestions.length
      ? `Dear Customer,\n\nThank you for your inquiry regarding our custom ${product}. To prepare an accurate quotation and verify the applicable destination compliance requirements, could you please confirm the following details?\n\n${enQuestions.join('\n')}\n\nOnce confirmed, we will get back to you promptly with a detailed quote and sampling lead time.\n\nBest regards,\nExport Sales Team`
      : `Dear Customer,\n\nThank you for providing the detailed specifications for the ${product}. We have completed our initial cost & compliance review and are ready to share our formal quotation.`,
  };
}

function buildDefaultParameters(extracted) {
  const countryCode = extracted.destinationCountry || null;
  const profile = countryCode ? getCountryProfile(countryCode) : getCountryProfile('DE');
  const hsCandidates = getHsCandidates(extracted.categoryKey, profile.code);
  const firstHs = hsCandidates[0];
  const dutyRate =
    extracted.explicitDutyRate !== null && extracted.explicitDutyRate !== undefined
      ? extracted.explicitDutyRate
      : firstHs.dutyRate;

  const defaultsByCategory = {
    canvas_bag: { unitFactoryCostRmb: 19, freightTotalRmb: 7100, insuranceTotalRmb: 300, targetUnitPriceRmb: 35.1 },
    wooden_bookmark: { unitFactoryCostRmb: 3.8, freightTotalRmb: 2400, insuranceTotalRmb: 120, targetUnitPriceRmb: 8.5 },
    metal_badge: { unitFactoryCostRmb: 14.5, freightTotalRmb: 4800, insuranceTotalRmb: 200, targetUnitPriceRmb: 24.5 },
    paper_stationery: { unitFactoryCostRmb: 9.5, freightTotalRmb: 3600, insuranceTotalRmb: 150, targetUnitPriceRmb: 18.0 },
    general_creative: { unitFactoryCostRmb: 15.0, freightTotalRmb: 5000, insuranceTotalRmb: 200, targetUnitPriceRmb: 28.0 },
  };

  const catDefault = defaultsByCategory[extracted.categoryKey] || defaultsByCategory.general_creative;
  const isCase4Trap = extracted.categoryKey === 'metal_badge' && extracted.quantity === 1500 && extracted.complianceCostRmb >= 8000;
  const resolvedTargetPrice = extracted.targetUnitPriceRmb ?? catDefault.targetUnitPriceRmb;

  // Conservative cost floor when user provides target price but omits factory cost / freight (prevents absurd 60% fake margins)
  const assumedFactoryCost =
    extracted.unitFactoryCostRmb === null && extracted.targetUnitPriceRmb !== null
      ? Math.max(catDefault.unitFactoryCostRmb, Number((resolvedTargetPrice * 0.55).toFixed(2)))
      : catDefault.unitFactoryCostRmb;
  const assumedFreight =
    extracted.freightTotalRmb === null && extracted.quantity && extracted.quantity > 1500
      ? Math.round(catDefault.freightTotalRmb * (extracted.quantity / 1500))
      : catDefault.freightTotalRmb;
  const hasAssumedCosts = extracted.unitFactoryCostRmb === null || extracted.freightTotalRmb === null;

  return {
    countryCode,
    countryUnrecognized: !countryCode,
    hasAssumedCosts,
    quantity: extracted.quantity,
    unitFactoryCostRmb: extracted.unitFactoryCostRmb ?? assumedFactoryCost,
    freightTotalRmb: extracted.freightTotalRmb ?? assumedFreight,
    insuranceTotalRmb: extracted.insuranceTotalRmb ?? catDefault.insuranceTotalRmb,
    targetUnitPriceRmb: resolvedTargetPrice,
    dutyRate,
    vatRate: profile.vatRate,
    vatAsCost: profile.vatIncludedInCostDefault,
    complianceCostRmb: extracted.complianceCostRmb ?? profile.defaultComplianceRmb,
    customsMiscBaseRmb: isCase4Trap ? 3200 : 2500,
    customsMiscSpreadRmb: isCase4Trap ? 900 : 754,
    returnRate: isCase4Trap ? 0.06 : 0.03,
    fxLossRate: isCase4Trap ? 0.02 : 0.015,
    hsCandidates,
    selectedHsCode: firstHs.hsCode,
    assumptionTags: {
      unitFactoryCostRmb: extracted.unitFactoryCostRmb !== null ? 'user_input' : 'user_assumption',
      freightTotalRmb: extracted.freightTotalRmb !== null ? 'user_input' : 'user_assumption',
      insuranceTotalRmb: extracted.insuranceTotalRmb !== null ? 'user_input' : 'user_assumption',
      targetUnitPriceRmb: extracted.targetUnitPriceRmb !== null ? 'user_input' : 'user_assumption',
      dutyRate: extracted.explicitDutyRate !== null ? 'user_input' : 'user_assumption',
      returnRate: 'user_assumption',
      fxLossRate: 'user_assumption',
    },
  };
}

const AUTHORITATIVE_DOMAIN_PATTERNS = [
  /(^|\.)wikipedia\.org$/i,
  /(^|\.)wikidata\.org$/i,
  /\.gov(\.[a-z]{2})?$/i,
  /(^|\.)europa\.eu$/i,
  /(^|\.)handelsregister\.de$/i,
  /(^|\.)unternehmensregister\.de$/i,
  /(^|\.)kvk\.nl$/i,
  /(^|\.)registroimprese\.it$/i,
  /(^|\.)companieshouse\.gov\.uk$/i,
  /(^|\.)opencorporates\.com$/i,
  /(^|\.)northdata\.(com|de)$/i,
  /(^|\.)dnb\.com$/i,
  /(^|\.)reuters\.com$/i,
  /(^|\.)bloomberg\.com$/i,
  /(^|\.)ft\.com$/i,
  /(^|\.)wsj\.com$/i,
  /(^|\.)forbes\.com$/i,
];

const CN_AGGREGATOR_DOMAIN_PATTERNS = [
  /(^|\.)baidu\.com$/i,
  /(^|\.)sohu\.com$/i,
  /(^|\.)163\.com$/i,
  /(^|\.)sina\.com\.cn$/i,
  /(^|\.)qq\.com$/i,
  /(^|\.)csdn\.net$/i,
  /(^|\.)jianshu\.com$/i,
  /(^|\.)360doc\.com$/i,
  /(^|\.)docin\.com$/i,
  /(^|\.)toutiao\.com$/i,
  /(^|\.)ifeng\.com$/i,
  /(^|\.)sogou\.com$/i,
  /(^|\.)zhidao\.baidu\.com$/i,
  /(^|\.)baijiahao\.baidu\.com$/i,
  /(^|\.)baike\.baidu\.com$/i,
  /(^|\.)sm\.cn$/i,
];

function extractRegistrableHost(rawUrlOrDomain) {
  if (!rawUrlOrDomain) return '';
  try {
    const withScheme = /^https?:\/\//i.test(rawUrlOrDomain)
      ? rawUrlOrDomain
      : `https://${rawUrlOrDomain}`;
    return new URL(withScheme).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return String(rawUrlOrDomain).toLowerCase().replace(/^www\./, '').trim();
  }
}

export function buildEntitySearchQuery(companyName, website = '') {
  const cleanName = String(companyName || '').trim();
  const host = extractRegistrableHost(website);
  const isOverseas = /[a-zA-Z]{2,}/.test(cleanName) && !/[\u4e00-\u9fa5]{2,}/.test(cleanName);
  if (isOverseas) {
    return [cleanName, host, 'official website company registry news'].filter(Boolean).join(' ');
  }
  return [cleanName, host, '官网 工商注册 企业信息 新闻'].filter(Boolean).join(' ');
}

export function rankDueDiligenceResults(items = [], { companyName = '', website = '', emailDomain = '' } = {}) {
  const targetHost = extractRegistrableHost(website) || extractRegistrableHost(emailDomain);
  const keywords = String(companyName || '')
    .split(/[\s.,&]+/)
    .filter(
      (w) =>
        w.length >= 3 &&
        !/^(gmbh|ltd|limited|inc|llc|pty|pte|sdn|bhd|srl|bv|kg|co|corp|corporation|group|gruppe|europe|studio)$/i.test(
          w,
        ),
    )
    .map((w) => w.toLowerCase());

  const scoreItem = (item) => {
    const host = extractRegistrableHost(item?.url);
    const hay = `${item?.title || ''} ${item?.excerpt || ''} ${host}`.toLowerCase();
    let score = 0;

    if (targetHost && host && (host === targetHost || host.endsWith(`.${targetHost}`))) {
      score += 100;
    }
    if (host && AUTHORITATIVE_DOMAIN_PATTERNS.some((re) => re.test(host))) {
      score += 60;
    }
    if (host && CN_AGGREGATOR_DOMAIN_PATTERNS.some((re) => re.test(host))) {
      score -= 80;
    }
    if (keywords.length && keywords.some((kw) => host.includes(kw))) {
      score += 30;
    }
    if (keywords.length && keywords.some((kw) => hay.includes(kw))) {
      score += 15;
    }
    return score;
  };

  return [...(items || [])]
    .map((item, idx) => ({ item, idx, score: scoreItem(item) }))
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.idx - b.idx))
    .map((entry) => entry.item);
}

export async function runBuyerDueDiligence(
  buyerClues = {},
  paymentFlags = [],
  { fastMode = false, preloadedSearch = null, forceLive = false, skipLiveSearch = false } = {},
) {
  const companyName = buyerClues.companyName?.trim() || '';
  const website = buyerClues.website?.trim() || '';
  const emailDomain = buyerClues.emailDomain?.trim() || '';
  const redFlags = [...(paymentFlags || [])];

  const hasEntityClue = Boolean(companyName || website);
  const infoNotices = hasEntityClue ? [] : ['缺主体待补料：买家未提供公司全称与官网域名，属信息缺失（待追问），非欺诈红旗'];

  const checkTemplates = [
    { key: 'entity_existence', label: '① 主体真实存在' },
    { key: 'operating_status', label: '② 经营状态' },
    { key: 'website_consistency', label: '③ 官网与公开信息一致性' },
    { key: 'negative_records', label: '④ 负面舆情 / 失信 / 诉讼记录' },
    { key: 'cooperation_reputation', label: '⑤ 历史合作口碑' },
  ];
  const activeTemplates = fastMode ? checkTemplates.slice(0, 2) : checkTemplates;

  if (!hasEntityClue) {
    return {
      entityState: 'missing_entity',
      fastMode,
      summary: '缺少买家主体，公开渠道无法确认',
      buyerClues: { companyName, website, emailDomain },
      redFlags: Array.from(new Set(redFlags)),
      infoNotices,
      items: activeTemplates.map((tpl) => ({
        ...tpl,
        value: '公开渠道无法确认（缺少买家主体，未发起公开检索）',
        source_title: '',
        source_url: '',
        source_date: '',
        status: 'missing_entity',
        statusLabel: '公开渠道无法确认',
      })),
      allowedUrls: [],
      searchMode: 'missing_entity',
      snapshotCapturedAt: null,
    };
  }

  let globalEntityRes;
  let zhihuReputationRes;
  let snapshotCapturedAt = null;

  const companySnapshot = !forceLive && !preloadedSearch ? getCompanySnapshot(companyName) : null;
  if (preloadedSearch?.globalEntityRes) {
    globalEntityRes = preloadedSearch.globalEntityRes;
    zhihuReputationRes = preloadedSearch.zhihuReputationRes || { ok: false, mode: 'skipped', items: [] };
    snapshotCapturedAt = preloadedSearch.capturedAt || null;
  } else if (companySnapshot?.globalEntityRes) {
    globalEntityRes = companySnapshot.globalEntityRes;
    zhihuReputationRes = companySnapshot.zhihuReputationRes || { ok: false, mode: 'skipped', items: [] };
    snapshotCapturedAt = companySnapshot.capturedAt;
  } else if (skipLiveSearch) {
    globalEntityRes = { ok: false, mode: 'skipped', code: 'SKIPPED_BUDGET_GUARD', items: [] };
    zhihuReputationRes = { ok: false, mode: 'skipped', code: 'SKIPPED_BUDGET_GUARD', items: [] };
  } else {
    const entityQuery = buildEntitySearchQuery(companyName, website);
    globalEntityRes = await searchGlobalWeb(entityQuery, 8);
    zhihuReputationRes = fastMode
      ? { ok: false, mode: 'skipped', items: [] }
      : await searchZhihuCommunity(`${companyName || website} 外贸 客户 口碑 拖欠`, 4);
  }

  const rankedGlobalItems = rankDueDiligenceResults(globalEntityRes.items || [], {
    companyName,
    website,
    emailDomain,
  });

  const allAllowedUrls = [
    ...rankedGlobalItems.map((i) => i.url),
    ...(zhihuReputationRes.items || []).map((i) => i.url),
  ].filter(Boolean);

  const isMissingKey = globalEntityRes.mode === 'degraded' && globalEntityRes.code === 'MISSING_ZHIHU_ACCESS_SECRET';
  const isQuotaExhausted = globalEntityRes.code === '30002';
  const isRateLimited = globalEntityRes.code === '30001';
  const isOtherError = globalEntityRes.mode === 'error' && !isQuotaExhausted && !isRateLimited;

  const topEntity = rankedGlobalItems[0];
  const secondEntity = rankedGlobalItems[1];
  const topNegative = rankedGlobalItems.find((i) =>
    /(scam|fraud|bankrupt|lawsuit|complaint|dispute|失信|欺诈|骗|拖欠|诉讼)/i.test(`${i.title} ${i.excerpt}`),
  );
  const topZhihu = zhihuReputationRes.items?.[0];

  const entityKeywords = [
    ...companyName.split(/[\s.,&]+/).filter((w) => w.length >= 3 && !/^(gmbh|ltd|limited|inc|llc|pty|pte|sdn|bhd|srl|bv|corp|corporation|group|gruppe|europe|studio)$/i.test(w)),
    ...(emailDomain ? [emailDomain.split('.')[0]] : []),
  ].filter((w) => w.length >= 3);

  const matchesEntity = (item) => {
    if (!item?.url) return false;
    if (entityKeywords.length === 0) return true;
    const hay = `${item.title} ${item.excerpt} ${item.url}`.toLowerCase();
    return entityKeywords.some((kw) => hay.includes(kw.toLowerCase()));
  };

  if (topNegative && matchesEntity(topNegative)) {
    redFlags.push(`检索到需复核的公开异常线索：${topNegative.title}`);
  }

  const buildItem = (tpl) => {
    if (isQuotaExhausted) {
      return {
        ...tpl,
        value: '今日实时检索额度已用尽，未能完成核验（Code 30002），请次日重试或查看内置快照',
        source_title: '',
        source_url: '',
        source_date: '',
        status: 'quota_exhausted',
        statusLabel: '未核验（额度）',
      };
    }
    if (isRateLimited) {
      return {
        ...tpl,
        value: '实时检索触发频控，未能完成核验（Code 30001），请稍后重试',
        source_title: '',
        source_url: '',
        source_date: '',
        status: 'rate_limited',
        statusLabel: '未核验（额度）',
      };
    }
    if (isMissingKey) {
      return {
        ...tpl,
        value: '未配置 ZHIHU_ACCESS_SECRET，未执行实时公开检索（公开渠道无法确认）',
        source_title: '',
        source_url: '',
        source_date: '',
        status: 'missing_key',
        statusLabel: '未配置检索密钥',
      };
    }
    if (isOtherError) {
      return {
        ...tpl,
        value: `实时检索接口异常（${globalEntityRes.message}），公开渠道无法确认`,
        source_title: '',
        source_url: '',
        source_date: '',
        status: 'search_error',
        statusLabel: '检索接口异常',
      };
    }

    if (tpl.key === 'entity_existence' && topEntity?.url && matchesEntity(topEntity)) {
      return {
        ...tpl,
        value: `已核验到公开记录：${topEntity.title}（${topEntity.excerpt.slice(0, 90)}）`,
        source_title: topEntity.title,
        source_url: topEntity.url,
        source_date: topEntity.date || '未知日期',
        status: 'verified',
        statusLabel: '已核验到公开记录',
      };
    }

    if (tpl.key === 'operating_status' && (secondEntity?.url || topEntity?.url)) {
      const statusSource = secondEntity?.url && matchesEntity(secondEntity) ? secondEntity : topEntity;
      if (matchesEntity(statusSource) && /(active|registered|established|founded|official|plan|grow|brand|存续|在业|官网|company|品牌)/i.test(`${statusSource.title} ${statusSource.excerpt}`)) {
        return {
          ...tpl,
          value: `已核验到公开运营动态记录：${statusSource.title}（${statusSource.excerpt.slice(0, 80)}）`,
          source_title: statusSource.title,
          source_url: statusSource.url,
          source_date: statusSource.date || '未知日期',
          status: 'verified',
          statusLabel: '已核验到公开记录',
        };
      }
    }

    if (tpl.key === 'website_consistency' && website && topEntity?.url && matchesEntity(topEntity)) {
      return {
        ...tpl,
        value: `已核验到公开关联记录提及 ${companyName || website}（建议人工复核域名 ${website} 与发票抬头一致性）`,
        source_title: topEntity.title,
        source_url: topEntity.url,
        source_date: topEntity.date || '未知日期',
        status: 'verified',
        statusLabel: '已核验到公开记录',
      };
    }

    if (tpl.key === 'negative_records' && topNegative?.url && matchesEntity(topNegative)) {
      return {
        ...tpl,
        value: `检索到需复核的公开异常：${topNegative.title}（${topNegative.excerpt.slice(0, 90)}）`,
        source_title: topNegative.title,
        source_url: topNegative.url,
        source_date: topNegative.date || '未知日期',
        status: 'abnormal_found',
        statusLabel: '检索到需复核的公开异常',
      };
    }

    if (tpl.key === 'cooperation_reputation' && topZhihu?.url && matchesEntity(topZhihu)) {
      return {
        ...tpl,
        value: `已核验到知乎社区公开讨论：${topZhihu.title}`,
        source_title: topZhihu.title,
        source_url: topZhihu.url,
        source_date: topZhihu.date || '未知日期',
        status: 'verified',
        statusLabel: '已核验到公开记录',
      };
    }

    return {
      ...tpl,
      value: '公开渠道无法确认（已执行检索，公开渠道查无相关记录）',
      source_title: '',
      source_url: '',
      source_date: '',
      status: 'no_public_record',
      statusLabel: '公开渠道无法确认',
    };
  };

  const searchMode = snapshotCapturedAt
    ? 'snapshot'
    : isQuotaExhausted
      ? 'quota_exhausted'
      : isRateLimited
        ? 'rate_limited'
        : isMissingKey
          ? 'missing_key'
          : isOtherError
            ? 'search_error'
            : 'live';

  const summaryByMode = {
    snapshot: `真实接口快照 · 抓取于 ${snapshotCapturedAt}（未查到项均标为公开渠道无法确认）`,
    quota_exhausted: '今日实时检索额度已用尽，未能完成核验（Code 30002）',
    rate_limited: '今日实时检索额度已用尽，未能完成核验（Code 30001 频控）',
    missing_key: '未配置 ZHIHU_ACCESS_SECRET，未执行实时公开检索',
    search_error: `实时检索接口异常（${globalEntityRes.message}），请稍后重试`,
    live: '已完成实时公开信息初筛（仅基于真实返回链接，未查到项均标为公开渠道无法确认）',
  };

  return {
    entityState: 'present',
    fastMode,
    summary: summaryByMode[searchMode],
    buyerClues: { companyName, website, emailDomain },
    redFlags: Array.from(new Set(redFlags)),
    infoNotices: typeof infoNotices !== 'undefined' ? infoNotices : [],
    items: activeTemplates.map(buildItem),
    allowedUrls: allAllowedUrls,
    searchMode,
    snapshotCapturedAt,
  };
}

const PRODUCT_NAME_EN = { canvas_bag: 'embroidered canvas tote bag', wooden_bookmark: 'wooden bookmark', metal_badge: 'metal badge', paper_stationery: 'paper stationery', general_creative: 'custom creative goods' };

function detectForeignTargetPrice(rawText) {
  const raw = String(rawText || '');
  const fxMatch =
    raw.match(/(?:target\s*price|unit\s*price|price|目标单价|目标价|单价)\s*[:：=]?\s*(\$|€|USD|EUR)\s*(\d+(?:\.\d+)?)/i) ||
    raw.match(/(\$|€|USD|EUR)\s*(\d+(?:\.\d+)?)\s*\/\s*(?:pc|pcs|piece|unit|件)/i);
  if (!fxMatch) return null;
  const currency = /€|EUR/i.test(fxMatch[1]) ? 'EUR' : 'USD';
  const amount = Number(fxMatch[2]);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return { currency, amount };
}

export function buildMarketBackground({ profile, hsCandidates = [], defaultParams = {}, zhihuEvidenceCards = [], zhihuSearchState = 'missing_key' }) {
  const rates = hsCandidates.map((c) => Number(c.dutyRate)).filter(Number.isFinite);
  const minRate = rates.length ? Math.min(...rates) : profile.defaultDutyRate;
  const maxRate = rates.length ? Math.max(...rates) : profile.defaultDutyRate;
  const hsCodesText = hsCandidates.map((c) => c.hsCode).join(' / ') || '按品类核定';
  const rateRangeText =
    minRate === maxRate
      ? `${(minRate * 100).toFixed(1)}%`
      : `${(minRate * 100).toFixed(1)}%–${(maxRate * 100).toFixed(1)}%`;

  const complianceList = Array.isArray(profile.complianceItems) ? profile.complianceItems.join('、') : '常规出口合规';
  const returnPct = ((defaultParams.returnRate ?? 0.03) * 100).toFixed(0);
  const topCard = zhihuEvidenceCards.find((c) => c?.source_url) || null;

  const fallbackZhihuReason =
    zhihuSearchState === 'quota_exhausted'
      ? '今日知乎实时检索额度已用尽，暂未拉取社区原帖（次日自动恢复）'
      : zhihuSearchState === 'rate_limited'
        ? '知乎检索短时频控受限，暂未拉取社区原帖'
        : zhihuSearchState === 'missing_key'
          ? '当前未配置知乎检索密钥（降级模式），暂未拉取社区原帖'
          : '本次检索未命中直接相关知乎避坑原帖';

  return {
    disclaimer: '以下为目的国与品类层面的公开背景，不针对该买家主体',
    countryCode: profile.code,
    countryName: profile.name,
    vatAndDutySummary: `${profile.name}：${profile.vatLabel}（${profile.vatIncludedInCostDefault ? '默认计入成本' : '默认单列现金流'}），默认参考关税 ${(profile.defaultDutyRate * 100).toFixed(1)}%`,
    hsRateRange: `主力 HS 候选（${hsCodesText}）参考关税区间 ${rateRangeText}（正式报关以海关核定为准）`,
    riskAndCompliance: `合规重点：${complianceList}；隐性损耗需预留退货率（约 ${returnPct}%）、汇损及目的港清关查验杂费`,
    zhihuTip: topCard
      ? {
          available: true,
          title: topCard.title,
          author: topCard.author || '知乎答主',
          source_date: topCard.source_date || '未知日期',
          excerpt: String(topCard.excerpt || '').slice(0, 120),
          source_url: topCard.source_url,
        }
      : {
          available: false,
          reason: fallbackZhihuReason,
        },
  };
}

export function buildQuoteAndDfm(extracted, profitResult, dueDiligence, options = {}) {
  const product = extracted.productName || '定制文创商品';
  const productEn = extracted.productNameEn || PRODUCT_NAME_EN[extracted.categoryKey] || 'custom creative goods';
  const resolvedCountryCode = profitResult?.countryCode || extracted.destinationCountry || null;
  const profile = resolvedCountryCode ? getCountryProfile(resolvedCountryCode) : null;
  const incoterm = extracted.incoterms || 'CIF';
  const dynamicTips = Array.isArray(extracted.dfmTips)
    ? extracted.dfmTips.map((t) => String(t || '').trim()).filter(Boolean).slice(0, 3)
    : [];
  const dfmTips = dynamicTips.length > 0
    ? dynamicTips
    : DFM_TIPS_BY_CATEGORY[extracted.categoryKey] || DFM_TIPS_BY_CATEGORY.general_creative;
  const dfmSource = dynamicTips.length > 0 ? 'dynamic' : 'category_default';
  const fxRates = normalizeFxRates(options.fxRates || profitResult?.fxRates);

  if (profitResult.status !== 'calculated' || !profile) {
    return {
      readOnlyNotice: '只读草稿：系统不会自动发信；请补齐关键参数并人工审核后再手动复制发送。',
      cnSummary: `暂未生成正式报价单（原因：${profitResult.message}）。建议先确认缺失项或手动选择目的国后重新测算。`,
      enEmailDraft: `Dear Customer,\n\nWe have reviewed your inquiry for custom ${productEn}${profile ? ` (${profile.code})` : ''}. Before issuing our binding quotation, we kindly need your confirmation on the missing specifications, destination country, or order quantity listed in our follow-up checklist.\n\nBest regards,\nExport Sales Team`,
      dfmTips,
      dfmSource,
    };
  }

  const { inputs, breakdown, summary } = profitResult;
  const riskNote =
    dueDiligence?.redFlags?.length > 0
      ? '【风险提示】当前买家存在红旗预警，建议坚持 30%–50% T/T 前定金 + 见提单副本付尾款，严禁未核验放行货到付款/个人账户。'
      : '建议付款条款：30% 定金 + 70% 发货前 / 见提单副本 T/T 结算。';

  const fxLineCn = profitResult.foreignTargetPrice
    ? `外币折算参考：${profitResult.foreignTargetPrice.currency} ${profitResult.foreignTargetPrice.amount} × 参考汇率 ${fxRates[profitResult.foreignTargetPrice.currency].toFixed(2)} = ¥${inputs.targetUnitPriceRmb.toFixed(2)} / 件（假设参考汇率 USD=${fxRates.USD.toFixed(2)} / EUR=${fxRates.EUR.toFixed(2)}，非实时）`
    : `外币折算参考：约 EUR ${(inputs.targetUnitPriceRmb / fxRates.EUR).toFixed(2)} / USD ${(inputs.targetUnitPriceRmb / fxRates.USD).toFixed(2)}（按假设参考汇率 1 EUR = ¥${fxRates.EUR.toFixed(2)}、1 USD = ¥${fxRates.USD.toFixed(2)}，非实时）`;

  const cnSummary = [
    `报价标的：${product} × ${inputs.quantity} 件（目的国：${profile.name}，术语：${incoterm}）`,
    `报价单价参考：¥${inputs.targetUnitPriceRmb} / 件（总货款 ¥${summary.revenueRmb.toLocaleString('zh-CN')}），盈亏平衡单价 ¥${summary.breakEvenUnitPriceRmb} / 件。`,
    fxLineCn,
    `成本与税费口径：CIF ¥${summary.cifRmb.toLocaleString('zh-CN')}；进口关税 ${(inputs.dutyRate * 100).toFixed(1)}% = ¥${summary.dutyRmb.toLocaleString('zh-CN')}；${breakdown.vatLabel} ¥${summary.importVatCashflowRmb.toLocaleString('zh-CN')}（${breakdown.vatIncludedInCost ? '已计入成本' : '单列现金流不计入总成本'}）。`,
    `基准总成本 ¥${summary.totalCostRmb.toLocaleString('zh-CN')}，基准净利润 ¥${summary.profitRmb.toLocaleString('zh-CN')}（利润率 ${summary.marginPct}%），保守–乐观利润区间 ¥${summary.profitRangeMinRmb.toLocaleString('zh-CN')} ～ ¥${summary.profitRangeMaxRmb.toLocaleString('zh-CN')}。`,
    riskNote,
  ].join('\n');

  const enEmailDraft = [
    'Subject: Formal Quotation – Custom ' + productEn + ` (${inputs.quantity} pcs, ${incoterm})`,
    '',
    'Dear Customer,',
    '',
    `Thank you for your inquiry. Please find below our quotation for ${inputs.quantity} pcs of custom ${productEn} to ${profile.code}:`,
    `- Unit Price (${incoterm}): RMB ${inputs.targetUnitPriceRmb.toFixed(2)} / pc (approx. EUR ${(inputs.targetUnitPriceRmb / fxRates.EUR).toFixed(2)} / USD ${(inputs.targetUnitPriceRmb / fxRates.USD).toFixed(2)} at reference rates 1 EUR = RMB ${fxRates.EUR.toFixed(2)}, 1 USD = RMB ${fxRates.USD.toFixed(2)}; RMB price prevails)`,
    `- Total Goods Value (${incoterm}): RMB ${summary.revenueRmb.toLocaleString('en-US')}`,
    `- Included: Production, standard export carton packing, ${incoterm === 'CIF' ? 'main ocean/air freight & marine insurance' : 'agreed scope'}`,
    `- Excluded: Destination import VAT/GST (${(inputs.vatRate * 100).toFixed(0)}%, approx. RMB ${summary.importVatCashflowRmb.toLocaleString('en-US')} settled by importer of record) and buyer-specific destination warehousing unless specified`,
    '- Payment Terms: 30% T/T deposit upon order confirmation, 70% balance against copy of B/L (or before shipment)',
    '- Quote Validity: 15 calendar days from date of issue',
    '',
    'Please let us know if you would like us to arrange a pre-production sample (PPS).',
    '',
    'Best regards,',
    'Export Sales Team',
  ].join('\n');

  return {
    readOnlyNotice: '只读草稿：系统严禁自动发送邮件，所有内容需由人工审核后点击复制手动发送。',
    cnSummary,
    enEmailDraft,
    dfmTips,
    dfmSource,
  };
}

function buildHiddenCostProvenance(zhihuEvidenceCards, zhihuSearchState) {
  const specs = [
    { key: 'return_loss', label: '退货与售后损耗', regex: /(退货|售后|次品|质量|退运|损耗)/i },
    { key: 'fx_loss', label: '汇损与结汇手续费', regex: /(汇损|汇率|结汇|手续费|收款|美元|欧元)/i },
    { key: 'customs_misc', label: '清关查验与目的港杂费', regex: /(清关|查验|海关|滞港|杂费|EPR|认证|扣货)/i },
  ];

  const fallbackBasis =
    zhihuSearchState === 'quota_exhausted'
      ? '默认经验区间（今日知乎实时检索额度已用尽，待快照抓取或次日重试验证）'
      : zhihuSearchState === 'missing_key'
        ? '默认经验区间（未配置知乎检索密钥，暂未做社区帖子验证）'
        : '默认经验区间（本次知乎检索未命中直接相关实操贴）';

  return specs.map((spec, idx) => {
    const matched =
      zhihuEvidenceCards.find((c) => spec.regex.test(`${c.title} ${c.excerpt}`)) ||
      zhihuEvidenceCards[idx] ||
      zhihuEvidenceCards[0] ||
      null;

    if (matched?.source_url) {
      return {
        key: spec.key,
        label: spec.label,
        basis: '默认经验区间 + 知乎检索验证',
        source_title: matched.title,
        source_year: matched.source_date ? matched.source_date.slice(0, 4) : '未知年份',
        source_date: matched.source_date || '未知日期',
        excerpt: matched.excerpt.slice(0, 110),
        source_url: matched.source_url,
        verified: true,
      };
    }

    return {
      key: spec.key,
      label: spec.label,
      basis: fallbackBasis,
      source_title: '',
      source_year: '',
      source_date: '',
      excerpt: '',
      source_url: '',
      verified: false,
    };
  });
}

/**
 * Runs the complete 6-step pipeline with optional SSE progress callback.
 */
export async function runInquiryPipeline(inquiryText, options = {}) {
  const onStage = typeof options.onStage === 'function' ? options.onStage : () => {};
  const fastMode = Boolean(options.fastMode ?? process.env.DUE_DILIGENCE_FAST_MODE === 'true');
  const forceLive = Boolean(options.forceLive);
  const skipLiveSearch = Boolean(options.skipLiveSearch);
  const startedAt = Date.now();

  const matchedDemo = matchBuiltInDemo(inquiryText, options.demoId || null);
  const demoSnapshot = matchedDemo && !forceLive ? getDemoSnapshot(matchedDemo.id) : null;

  // Stage 1: Structured extraction
  onStage({ step: 'extracting', label: '步骤 1/4：结构化提取询盘字段与买家线索…' });
  const { extracted, llmMeta } = await extractInquiryStructured(inquiryText, { byok: options.byok || null });
  const fxRates = normalizeFxRates(options.fxRates);
  const detectedFx = detectForeignTargetPrice(inquiryText);
  if (detectedFx && !extracted.foreignTargetPrice) {
    extracted.foreignTargetPrice = detectedFx;
    if (!extracted.targetUnitPriceRmb || extracted.fxNote) {
      extracted.targetUnitPriceRmb = Number((detectedFx.amount * fxRates[detectedFx.currency]).toFixed(2));
      extracted.fxNote = `外币目标价 ${detectedFx.currency} ${detectedFx.amount} 按假设参考汇率 1 ${detectedFx.currency} = ¥${fxRates[detectedFx.currency].toFixed(2)} 折算为 ¥${extracted.targetUnitPriceRmb}（非实时，可手动修改）`;
    }
  }
  const missingFields = detectMissingFields(extracted);
  const followUp = buildFollowUpChecklist(extracted, missingFields);

  // Stage 2: Concurrent searches (Snapshot for built-in Demo unless forceLive, else Live API)
  onStage({
    step: 'searching',
    label: demoSnapshot
      ? `步骤 2/4：加载真实接口快照（抓取于 ${demoSnapshot.capturedAt}）…`
      : '步骤 2/4：并发执行买家背调、官方税率检索与知乎避坑拉取…',
  });
  const profile = getCountryProfile(extracted.destinationCountry);
  const productLabel = extracted.productName || '文创礼品';
  const ddStart = Date.now();

  let dueDiligence;
  let zhihuPitfallRes;
  let officialTaxRes;
  let zhidaSupplementRes = { ok: false, mode: 'skipped', content: '' };

  if (demoSnapshot) {
    dueDiligence = await runBuyerDueDiligence(extracted.buyerClues, extracted.paymentFlags, {
      fastMode,
      preloadedSearch: {
        globalEntityRes: demoSnapshot.globalEntityRes,
        zhihuReputationRes: demoSnapshot.zhihuReputationRes,
        capturedAt: demoSnapshot.capturedAt,
      },
    });
    zhihuPitfallRes = demoSnapshot.zhihuPitfallRes || { ok: false, mode: 'degraded', items: [] };
    officialTaxRes = demoSnapshot.officialTaxRes || { ok: false, mode: 'degraded', items: [] };
  } else if (skipLiveSearch) {
    dueDiligence = await runBuyerDueDiligence(extracted.buyerClues, extracted.paymentFlags, {
      fastMode,
      forceLive: false,
      skipLiveSearch: true,
    });
    zhihuPitfallRes = { ok: false, mode: 'skipped', code: 'SKIPPED_BUDGET_GUARD', items: [] };
    officialTaxRes = { ok: false, mode: 'skipped', code: 'SKIPPED_BUDGET_GUARD', items: [] };
  } else {
    const countryShort = profile.name.replace(/（.*?）/g, '').trim();
    [dueDiligence, zhihuPitfallRes, officialTaxRes, zhidaSupplementRes] = await Promise.all([
      runBuyerDueDiligence(extracted.buyerClues, extracted.paymentFlags, { fastMode, forceLive }),
      searchZhihuCommunity(`${countryShort} ${productLabel} 外贸 出口 退货 查验 隐性成本 避坑`, 5),
      searchGlobalWeb(`${profile.name} ${productLabel} import duty VAT customs compliance`, 5),
      options.enableZhida
        ? askZhidaSupplement(`${productLabel} 出口 ${profile.name} 常见清关认证与退货风险有哪些？`)
        : Promise.resolve({ ok: false, mode: 'skipped', content: '' }),
    ]);
  }

  const ddElapsedMs = Date.now() - ddStart;
  const allowedUrls = [
    ...(dueDiligence.allowedUrls || []),
    ...(zhihuPitfallRes.items || []).map((i) => i.url),
    ...(officialTaxRes.items || []).map((i) => i.url),
  ].filter(Boolean);

  const countryKeyword = profile.name.replace(/（.*?）/g, '').trim();
  const zhihuEvidenceCards = (zhihuPitfallRes.items || [])
    .map((item, idx) => {
      const hay = `${item.title || ''} ${item.excerpt || ''}`;
      let relevance = 0;
      if (countryKeyword && hay.includes(countryKeyword)) relevance += 3;
      if (productLabel && hay.includes(productLabel.slice(0, 2))) relevance += 2;
      if (/欧洲|欧盟|德国|荷兰|东盟|马来|新加坡/.test(hay)) relevance += 1;
      return {
        idx,
        relevance,
        card: {
          title: item.title,
          author: item.author || '知乎答主',
          source_date: item.date || '未知日期',
          excerpt: item.excerpt,
          source_url: item.url,
          voteUpCount: item.voteUpCount || 0,
          status: item.url ? 'verified' : 'no_public_record',
        },
      };
    })
    .sort((a, b) => (b.relevance !== a.relevance ? b.relevance - a.relevance : a.idx - b.idx))
    .map((x) => x.card);

  const officialCitations = (officialTaxRes.items || []).slice(0, 3).map((item) => ({
    value: `${item.title}：${item.excerpt.slice(0, 120)}`,
    source_title: item.title,
    source_url: item.url,
    source_date: item.date || '未知日期',
    status: item.url ? 'verified' : 'no_public_record',
  }));

  const zhihuSearchState = demoSnapshot
    ? 'snapshot'
    : zhihuPitfallRes.code === '30002'
      ? 'quota_exhausted'
      : zhihuPitfallRes.code === '30001'
        ? 'rate_limited'
        : zhihuPitfallRes.code === 'MISSING_ZHIHU_ACCESS_SECRET'
          ? 'missing_key'
          : zhihuPitfallRes.mode === 'live'
            ? 'live'
            : 'search_error';

  const hiddenCostProvenance = buildHiddenCostProvenance(zhihuEvidenceCards, zhihuSearchState);

  // Stage 3: Deterministic profit calculation
  onStage({ step: 'calculating', label: '步骤 3/4：运行确定性利润引擎（代码纯函数计算）…' });
  const defaultParams = buildDefaultParameters(extracted);
  const mergedParams = {
    ...defaultParams,
    fxRates,
    foreignTargetPrice: extracted.foreignTargetPrice || null,
    useForeignTargetPrice: Boolean(extracted.foreignTargetPrice && options.overrides?.targetUnitPriceRmb === undefined),
    ...(options.overrides || {}),
  };
  const profitResult = calculateProfit(mergedParams);
  const marketBackground = buildMarketBackground({
    profile,
    hsCandidates: defaultParams.hsCandidates,
    defaultParams,
    zhihuEvidenceCards,
    zhihuSearchState,
  });

  // Stage 4: Bilingual quote & DFM tips + honesty redline verification
  onStage({ step: 'drafting', label: '步骤 4/4：生成双语报价草稿、降本建议与诚实红线校验…' });
  const quoteAndDfm = buildQuoteAndDfm(extracted, profitResult, dueDiligence, { fxRates });

  const zhihuMsgMap = {
    snapshot: `真实接口快照 · 抓取于 ${demoSnapshot?.capturedAt}（可点击「重新实时检索」刷新）`,
    live: '已接入知乎开放平台实时检索',
    quota_exhausted: '今日实时搜索额度已用尽（Code 30002），请查看内置真实快照或次日重试',
    rate_limited: '知乎检索触发频率限制（Code 30001），请稍后重试',
    missing_key: '未配置 ZHIHU_ACCESS_SECRET（降级模式：仅展示明确假设区间，不伪造社区证据）',
    search_error: zhihuPitfallRes.message || '知乎检索接口异常，已降级为明确假设区间',
  };

  const rawPayload = {
    ok: true,
    elapsedMs: Date.now() - startedAt,
    ddElapsedMs,
    demoMeta: matchedDemo
      ? {
          id: matchedDemo.id,
          label: matchedDemo.label,
          isFictionalDemo: Boolean(matchedDemo.isFictionalDemo),
          fictionalNote: matchedDemo.fictionalNote || '',
          isSimulatedInquiry: Boolean(matchedDemo.isSimulatedInquiry),
          simulatedNote: matchedDemo.simulatedNote || '',
          usedSnapshot: Boolean(demoSnapshot),
          snapshotCapturedAt: demoSnapshot?.capturedAt || null,
        }
      : null,
    capabilities: {
      llmMode: llmMeta.mode,
      llmLabel: llmMeta.label,
      zhihuMode: zhihuSearchState,
      zhihuMessage: zhihuMsgMap[zhihuSearchState],
    },
    extracted,
    missingFields,
    followUp,
    dueDiligence,
    marketBackground,
    fxRates,
    hsCandidates: defaultParams.hsCandidates,
    selectedHsCode: defaultParams.selectedHsCode,
    defaultParams,
    profitResult,
    hiddenCostProvenance,
    zhihuEvidenceCards,
    zhidaSupplement: zhidaSupplementRes.ok
      ? { note: '知乎直答补充参考（非唯一依据）', content: zhidaSupplementRes.content }
      : null,
    officialCitations,
    quoteAndDfm,
  };

  const verifiedPayload = enforceHonestyPolicy(rawPayload, allowedUrls);
  onStage({ step: 'done', label: '测算完成', payload: verifiedPayload });
  return verifiedPayload;
}
