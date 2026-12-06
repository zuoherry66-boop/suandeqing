/**
 * Deterministic financial & tax calculation engine for 「算得清」.
 * All monetary arithmetic runs in pure JavaScript functions (zero LLM math).
 */

export const DEFAULT_FX_RATES = {
  USD: 7.25,
  EUR: 7.80,
};

export function normalizeFxRates(rawFxRates = null) {
  const usd = Number(rawFxRates?.USD);
  const eur = Number(rawFxRates?.EUR);
  return {
    USD: Number.isFinite(usd) && usd > 0 ? Number(usd.toFixed(4)) : DEFAULT_FX_RATES.USD,
    EUR: Number.isFinite(eur) && eur > 0 ? Number(eur.toFixed(4)) : DEFAULT_FX_RATES.EUR,
  };
}

export const COUNTRY_TAX_PROFILES = {
  DE: {
    code: 'DE',
    name: '德国（欧盟核心市场）',
    currency: 'EUR',
    vatLabel: '进口 VAT（19%）',
    vatRate: 0.19,
    vatIncludedInCostDefault: false,
    vatNote: '标准 B2B 进口 VAT 可凭 EORI/VAT 税号抵扣，作为独立现金流单列，不计入采购与履约成本；若走包税不可抵扣渠道可切换计入成本。',
    defaultDutyRate: 0.04,
    defaultComplianceRmb: 3500,
    complianceItems: ['REACH / 偶氮染料检测', '德国包装法 VerpackG (LUCID EPR)'],
  },
  NL: {
    code: 'NL',
    name: '荷兰（欧盟）',
    currency: 'EUR',
    vatLabel: '进口 VAT（21%）',
    vatRate: 0.21,
    vatIncludedInCostDefault: false,
    vatNote: '荷兰标准进口 VAT 为 21%（Article 23 递延或常规清关可抵扣），单列为现金流占用，不计入总成本。',
    defaultDutyRate: 0.04,
    defaultComplianceRmb: 3500,
    complianceItems: ['欧盟 REACH / 纺织品标签合规', '包装法 EPR / 环保申报'],
  },
  IT: {
    code: 'IT',
    name: '意大利（欧盟）',
    currency: 'EUR',
    vatLabel: '进口 VAT（22%）',
    vatRate: 0.22,
    vatIncludedInCostDefault: false,
    vatNote: '意大利标准进口 VAT 为 22%（常规 B2B 清关可凭欧盟 VAT/EORI 税号抵扣），单列为现金流占用，不计入总成本。',
    defaultDutyRate: 0.04,
    defaultComplianceRmb: 3500,
    complianceItems: ['欧盟 REACH / 产品标签合规', '意大利 CONAI 包装环保申报'],
  },
  FR: {
    code: 'FR',
    name: '法国（欧盟）',
    currency: 'EUR',
    vatLabel: '进口 VAT（20%）',
    vatRate: 0.20,
    vatIncludedInCostDefault: false,
    vatNote: '法国标准进口 VAT 为 20%（常规 B2B 清关可凭欧盟 VAT/EORI 税号递延或抵扣），单列为现金流占用，不计入总成本。',
    defaultDutyRate: 0.04,
    defaultComplianceRmb: 3500,
    complianceItems: ['欧盟 REACH / Triman 环保分类标识', '法国 CITEO 包装 EPR'],
  },
  ES: {
    code: 'ES',
    name: '西班牙（欧盟）',
    currency: 'EUR',
    vatLabel: '进口 VAT（21%）',
    vatRate: 0.21,
    vatIncludedInCostDefault: false,
    vatNote: '西班牙标准进口 VAT 为 21%（常规 B2B 清关可凭欧盟 VAT/EORI 税号抵扣），单列为现金流占用，不计入总成本。',
    defaultDutyRate: 0.04,
    defaultComplianceRmb: 3500,
    complianceItems: ['欧盟 REACH / 材质标签合规', '西班牙 Ecoembes 包装 EPR'],
  },
  GB: {
    code: 'GB',
    name: '英国（独立清关）',
    currency: 'GBP',
    vatLabel: '进口 VAT（20%）',
    vatRate: 0.20,
    vatIncludedInCostDefault: false,
    vatNote: '英国标准进口 VAT 为 20%（支持 PVA 递延增值税核算或进项抵扣），单列为现金流占用，不计入总成本。',
    defaultDutyRate: 0.04,
    defaultComplianceRmb: 3200,
    complianceItems: ['UKCA / 英国产品标签合规', '英国 EORI 独立清关申报'],
  },
  SG: {
    code: 'SG',
    name: '新加坡（东盟降级备选）',
    currency: 'SGD',
    vatLabel: '进口 GST（9%）',
    vatRate: 0.09,
    vatIncludedInCostDefault: false,
    vatNote: '新加坡绝大多数文创普通商品进口关税为 0%，进口 GST 9% 对注册商户可作进项抵扣，单列现金流。',
    defaultDutyRate: 0.0,
    defaultComplianceRmb: 1200,
    complianceItems: ['商业发票与原产地说明（Form D 可免税）'],
  },
  MY: {
    code: 'MY',
    name: '马来西亚（东盟降级备选）',
    currency: 'MYR',
    vatLabel: '销售税 SST（10%）',
    vatRate: 0.10,
    vatIncludedInCostDefault: false,
    vatNote: '马来西亚对部分文创/木制品征收 0%–10% 进口关税（Form E 原产地证可享优惠）及最高 10% SST，单列税费现金流参考。',
    defaultDutyRate: 0.10,
    defaultComplianceRmb: 1500,
    complianceItems: ['原产地证 Form E（东盟关税减免）', '植物检疫/木制品熏蒸声明（如适用）'],
  },
};

export const HS_CANDIDATES_BY_CATEGORY = {
  canvas_bag: [
    {
      hsCode: '4202.92',
      title: '纺织材料制面购物袋/帆布包',
      dutyRateByCountry: { DE: 0.04, NL: 0.04, IT: 0.04, FR: 0.04, ES: 0.04, GB: 0.04, SG: 0.0, MY: 0.10 },
      note: '常见帆布手提袋/托特包主归类（欧盟通常 3.7%–4.0% 参考档，视材质归类）',
    },
    {
      hsCode: '4202.22',
      title: '塑料片或纺织材料制面手提包',
      dutyRateByCountry: { DE: 0.097, NL: 0.097, IT: 0.097, FR: 0.097, ES: 0.097, GB: 0.097, SG: 0.0, MY: 0.10 },
      note: '若带内衬、拉链或偏时装手提包结构，海关可能归入 4202.22（税率显著更高）',
    },
    {
      hsCode: '6307.90',
      title: '其他未列名纺织制成品（简易无里衬布袋）',
      dutyRateByCountry: { DE: 0.063, NL: 0.063, IT: 0.063, FR: 0.063, ES: 0.063, GB: 0.063, SG: 0.0, MY: 0.10 },
      note: '简易无隔层促销棉布袋有时按 6307.90 申报，关税差异约 2.3%–5.7%',
    },
  ],
  wooden_bookmark: [
    {
      hsCode: '4421.99',
      title: '其他木制品（激光雕刻木质书签）',
      dutyRateByCountry: { DE: 0.0, NL: 0.0, IT: 0.0, FR: 0.0, ES: 0.0, GB: 0.0, SG: 0.0, MY: 0.10 },
      note: '常见实用型木制文创小件归类；东盟 Form E 常可降至 0%–5%',
    },
    {
      hsCode: '4420.19',
      title: '木制小雕像及其他装饰品',
      dutyRateByCountry: { DE: 0.0, NL: 0.0, IT: 0.0, FR: 0.0, ES: 0.0, GB: 0.0, SG: 0.0, MY: 0.10 },
      note: '工艺摆件/挂饰类木制品，注意木质来源与熏蒸检疫要求',
    },
    {
      hsCode: '4911.99',
      title: '其他印刷品（带印刷图文卡片/书签）',
      dutyRateByCountry: { DE: 0.0, NL: 0.0, IT: 0.0, FR: 0.0, ES: 0.0, GB: 0.0, SG: 0.0, MY: 0.05 },
      note: '若以纸基/复合印刷为主，关税通常更低，需按主要材质判定',
    },
  ],
  metal_badge: [
    {
      hsCode: '7117.19',
      title: '贱金属制仿首饰（胸针/服饰金属徽章）',
      dutyRateByCountry: { DE: 0.04, NL: 0.04, IT: 0.04, FR: 0.04, ES: 0.04, GB: 0.04, SG: 0.0, MY: 0.10 },
      note: '带别针佩戴于衣物的金属徽章常归入 7117.19，欧盟需关注镍释放/铅镉 REACH 限值',
    },
    {
      hsCode: '8310.00',
      title: '贱金属标志牌、铭牌及类似品',
      dutyRateByCountry: { DE: 0.027, NL: 0.027, IT: 0.027, FR: 0.027, ES: 0.027, GB: 0.027, SG: 0.0, MY: 0.10 },
      note: '偏展示/标识用途金属牌（无磁铁），关税略低',
    },
    {
      hsCode: '8505.19',
      title: '永磁体及磁铁制品（冰箱贴）',
      dutyRateByCountry: { DE: 0.022, NL: 0.022, IT: 0.022, FR: 0.022, ES: 0.022, GB: 0.022, SG: 0.0, MY: 0.05 },
      note: '若为金属/PVC 磁性冰箱贴，多归入永磁制品，空运须过磁检',
    },
  ],
  paper_stationery: [
    {
      hsCode: '4820.10',
      title: '登记本、记事本、手账本',
      dutyRateByCountry: { DE: 0.0, NL: 0.0, IT: 0.0, FR: 0.0, ES: 0.0, GB: 0.0, SG: 0.0, MY: 0.10 },
      note: '欧盟对 4820 纸质本册普遍适用零关税（WTO 纸品协议），但需核查 FSC 与 EPR',
    },
    {
      hsCode: '4911.91',
      title: '印刷图片、贴纸及照片',
      dutyRateByCountry: { DE: 0.0, NL: 0.0, IT: 0.0, FR: 0.0, ES: 0.0, GB: 0.0, SG: 0.0, MY: 0.05 },
      note: '文创贴纸/明信片常用编码，注意胶水邻苯二甲酸酯测试',
    },
    {
      hsCode: '3919.90',
      title: '塑料制自粘板、片、膜（PET/PVC 贴纸）',
      dutyRateByCountry: { DE: 0.065, NL: 0.065, IT: 0.065, FR: 0.065, ES: 0.065, GB: 0.065, SG: 0.0, MY: 0.10 },
      note: 'PET/和纸以外的塑料基贴纸可能按 3919 归类，关税从 0% 跳升至 6.5%',
    },
  ],
  general_creative: [
    {
      hsCode: '9505.90',
      title: '节日/文娱礼品及装饰品',
      dutyRateByCountry: { DE: 0.027, NL: 0.027, IT: 0.027, FR: 0.027, ES: 0.027, GB: 0.027, SG: 0.0, MY: 0.10 },
      note: '综合文创礼品常见候选，若涉及儿童使用需关注 EN71 玩具安全指令',
    },
    {
      hsCode: '4202.92',
      title: '纺织面收纳/随身袋包',
      dutyRateByCountry: { DE: 0.04, NL: 0.04, IT: 0.04, FR: 0.04, ES: 0.04, GB: 0.04, SG: 0.0, MY: 0.10 },
      note: '纺织文创周边候选编码',
    },
    {
      hsCode: '4820.10',
      title: '纸质文创本册',
      dutyRateByCountry: { DE: 0.0, NL: 0.0, IT: 0.0, FR: 0.0, ES: 0.0, GB: 0.0, SG: 0.0, MY: 0.10 },
      note: '纸品文创候选编码',
    },
  ],
};

export function getCountryProfile(countryCode) {
  const normalized = String(countryCode || 'DE').toUpperCase();
  return COUNTRY_TAX_PROFILES[normalized] || COUNTRY_TAX_PROFILES.DE;
}

export function getHsCandidates(categoryKey, countryCode) {
  const candidates = HS_CANDIDATES_BY_CATEGORY[categoryKey] || HS_CANDIDATES_BY_CATEGORY.general_creative;
  const code = getCountryProfile(countryCode).code;
  return candidates.map((item) => ({
    hsCode: item.hsCode,
    title: item.title,
    dutyRate: item.dutyRateByCountry[code] ?? item.dutyRateByCountry.DE ?? 0.04,
    note: item.note,
  }));
}

function toFiniteNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

/**
 * Pure deterministic profit calculation.
 * Never invents missing quantity; returns insufficient_data when required inputs are absent.
 */
export function calculateProfit(rawParams = {}) {
  const fxRates = normalizeFxRates(rawParams.fxRates);
  const foreignTargetPrice =
    rawParams.foreignTargetPrice &&
    (rawParams.foreignTargetPrice.currency === 'USD' || rawParams.foreignTargetPrice.currency === 'EUR') &&
    Number.isFinite(Number(rawParams.foreignTargetPrice.amount)) &&
    Number(rawParams.foreignTargetPrice.amount) > 0
      ? {
          currency: rawParams.foreignTargetPrice.currency,
          amount: Number(rawParams.foreignTargetPrice.amount),
        }
      : null;

  if (rawParams.countryCode === null || rawParams.countryCode === '') {
    return {
      status: 'insufficient_data',
      countryCode: null,
      countryName: '目的国未识别',
      fxRates,
      foreignTargetPrice,
      missingFields: ['destinationCountry'],
      message: '目的国未识别，请手动选择目的国后再核算关税与 VAT（系统禁止静默默认德国）。',
    };
  }

  const profile = getCountryProfile(rawParams.countryCode);
  const quantity = toFiniteNumber(rawParams.quantity);

  if (quantity === null || quantity <= 0) {
    return {
      status: 'insufficient_data',
      countryCode: profile.code,
      countryName: profile.name,
      fxRates,
      foreignTargetPrice,
      missingFields: ['quantity'],
      message: '缺少订单数量（MOQ），系统禁止自动编造数量。请先发送追问清单确认数量，或在下方向参数区手工填入假设数量。',
    };
  }

  const unitFactoryCostRmb = toFiniteNumber(rawParams.unitFactoryCostRmb) ?? 18;
  const freightTotalRmb = toFiniteNumber(rawParams.freightTotalRmb) ?? 6500;
  const insuranceTotalRmb = toFiniteNumber(rawParams.insuranceTotalRmb) ?? 300;
  const convertedForeignUnitPriceRmb =
    foreignTargetPrice && (rawParams.useForeignTargetPrice || toFiniteNumber(rawParams.targetUnitPriceRmb) === null)
      ? Number((foreignTargetPrice.amount * fxRates[foreignTargetPrice.currency]).toFixed(2))
      : null;
  const targetUnitPriceRmb = convertedForeignUnitPriceRmb ?? toFiniteNumber(rawParams.targetUnitPriceRmb) ?? 32;
  const dutyRate = toFiniteNumber(rawParams.dutyRate) ?? profile.defaultDutyRate;
  const vatRate = toFiniteNumber(rawParams.vatRate) ?? profile.vatRate;
  const vatAsCost = Boolean(rawParams.vatAsCost ?? profile.vatIncludedInCostDefault);
  const complianceCostRmb = toFiniteNumber(rawParams.complianceCostRmb) ?? profile.defaultComplianceRmb;
  const customsMiscBaseRmb = toFiniteNumber(rawParams.customsMiscBaseRmb) ?? 2500;
  const customsMiscSpreadRmb =
    toFiniteNumber(rawParams.customsMiscSpreadRmb) ?? Math.round(customsMiscBaseRmb * 0.3016);
  const returnRate = Math.max(0, Math.min(0.6, toFiniteNumber(rawParams.returnRate) ?? 0.03));
  const fxLossRate = Math.max(0, Math.min(0.2, toFiniteNumber(rawParams.fxLossRate) ?? 0.015));

  const goodsValueRmb = Math.round(quantity * unitFactoryCostRmb);
  const cifRmb = Math.round(goodsValueRmb + freightTotalRmb + insuranceTotalRmb);
  const dutyRmb = Math.round(cifRmb * dutyRate);
  const importVatCashflowRmb = Math.round((cifRmb + dutyRmb) * vatRate);
  const revenueRmb = Math.round(quantity * targetUnitPriceRmb);

  const buildScenario = (label, scenarioReturnRate, scenarioFxRate, scenarioCustomsMiscRmb) => {
    const returnLossRmb = Math.round(revenueRmb * scenarioReturnRate);
    const fxLossRmb = Math.round(revenueRmb * scenarioFxRate);
    const vatCostImpactRmb = vatAsCost ? importVatCashflowRmb : 0;
    const explicitCostRmb = cifRmb + dutyRmb + complianceCostRmb + vatCostImpactRmb;
    const hiddenCostRmb = scenarioCustomsMiscRmb + returnLossRmb + fxLossRmb;
    const totalCostRmb = explicitCostRmb + hiddenCostRmb;
    const profitRmb = revenueRmb - totalCostRmb;
    const marginPct = revenueRmb > 0 ? Number(((profitRmb / revenueRmb) * 100).toFixed(1)) : 0;

    return {
      label,
      returnRate: scenarioReturnRate,
      fxLossRate: scenarioFxRate,
      customsMiscRmb: scenarioCustomsMiscRmb,
      returnLossRmb,
      fxLossRmb,
      vatCostImpactRmb,
      explicitCostRmb,
      hiddenCostRmb,
      totalCostRmb,
      profitRmb,
      marginPct,
    };
  };

  const optimistic = buildScenario(
    '乐观',
    Math.max(0, Number((returnRate - 0.015).toFixed(4))),
    Math.max(0, Number((fxLossRate - 0.005).toFixed(4))),
    Math.max(0, customsMiscBaseRmb - customsMiscSpreadRmb),
  );
  const base = buildScenario('基准', returnRate, fxLossRate, customsMiscBaseRmb);
  const conservative = buildScenario(
    '保守',
    Number((returnRate + 0.02).toFixed(4)),
    Number((fxLossRate + 0.01).toFixed(4)),
    customsMiscBaseRmb + customsMiscSpreadRmb,
  );

  const denominator = Math.max(0.05, 1 - returnRate - fxLossRate);
  const fixedCostForBreakEven =
    cifRmb + dutyRmb + complianceCostRmb + customsMiscBaseRmb + (vatAsCost ? importVatCashflowRmb : 0);
  const breakEvenRevenueRmb = Math.round(fixedCostForBreakEven / denominator);
  const breakEvenUnitPriceRmb = Number((breakEvenRevenueRmb / quantity).toFixed(2));

  const hasAssumedCosts = Boolean(rawParams.hasAssumedCosts);
  const warnings = {
    hasAssumedCosts,
    assumedCostNotice: hasAssumedCosts ? '成本为系统假设，请按实际填写' : null,
    highMarginWarning:
      base.marginPct > 40 ? '利润率异常偏高，大概率成本假设过低，请核对采购/物流成本' : null,
  };

  return {
    status: 'calculated',
    countryCode: profile.code,
    countryName: profile.name,
    currency: profile.currency,
    fxRates,
    foreignTargetPrice,
    warnings,
    inputs: {
      quantity,
      unitFactoryCostRmb,
      freightTotalRmb,
      insuranceTotalRmb,
      targetUnitPriceRmb,
      dutyRate,
      vatRate,
      vatAsCost,
      complianceCostRmb,
      customsMiscBaseRmb,
      customsMiscSpreadRmb,
      returnRate,
      fxLossRate,
      fxRates,
    },
    breakdown: {
      goodsValueRmb,
      cifRmb,
      dutyRmb,
      importVatCashflowRmb,
      vatLabel: profile.vatLabel,
      vatIncludedInCost: vatAsCost,
      vatNote: profile.vatNote,
      complianceCostRmb,
      revenueRmb,
    },
    scenarios: {
      conservative,
      base,
      optimistic,
    },
    summary: {
      cifRmb,
      dutyRmb,
      importVatCashflowRmb,
      revenueRmb,
      totalCostRmb: base.totalCostRmb,
      profitRmb: base.profitRmb,
      marginPct: base.marginPct,
      profitRangeMinRmb: conservative.profitRmb,
      profitRangeMaxRmb: optimistic.profitRmb,
      breakEvenUnitPriceRmb,
      breakEvenRevenueRmb,
      isLossAtBase: base.profitRmb < 0,
      isLossAtConservative: conservative.profitRmb < 0,
    },
  };
}
