import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateProfit } from '../lib/profit-engine.mjs';
import { DEMO_CASES, runInquiryPipeline } from '../lib/pipeline.mjs';
import { ruleExtractInquiry } from '../lib/llm.mjs';
import { enforceHonestyPolicy } from '../lib/verifier.mjs';

test('Calibration-1: Reproduction inquiry (Moleskine S.p.A. CIF Genoa) detects IT VAT 22%, 0 red flags, conservative cost + warnings, IT quote', async () => {
  const prevModelKey = process.env.MODEL_API_KEY;
  const prevFreeKey = process.env.FREELLM_API_KEY;
  process.env.MODEL_API_KEY = '';
  process.env.FREELLM_API_KEY = '';
  try {
    const inquiry =
      'Moleskine S.p.A. 采购部询盘：定制笔记本 5000 本，A5 硬面，单色 logo 烫印，目标价 USD 4.80/pc，CIF 热那亚港，交期 45 天，付款 T/T 30% 定金、70% 见提单副本。公司官网 moleskine.com。';
    const res = await runInquiryPipeline(inquiry, { skipLiveSearch: true });

    assert.equal(res.extracted.destinationCountry, 'IT');
    assert.equal(res.extracted.countryMentioned, true);
    assert.equal(res.profitResult.status, 'calculated');
    assert.equal(res.profitResult.countryCode, 'IT');
    assert.equal(res.profitResult.breakdown.vatLabel, '进口 VAT（22%）');
    assert.equal(res.profitResult.breakdown.vatIncludedInCost, false);

    // Zero false-positive red flags on standard T/T 30/70
    assert.deepEqual(res.dueDiligence.redFlags, []);
    assert.notEqual(res.dueDiligence.riskLevel, 'high');

    // Conservative cost floor prevents 59.7% fake margin and flags assumed costs
    assert.equal(res.profitResult.warnings.hasAssumedCosts, true);
    assert.equal(res.profitResult.warnings.assumedCostNotice, '成本为系统假设，请按实际填写');
    assert.ok(res.profitResult.summary.marginPct < 40, `expected conservative margin < 40%, got ${res.profitResult.summary.marginPct}%`);

    // Quote country matches Italy
    assert.match(res.quoteAndDfm.cnSummary, /意大利/);
    assert.match(res.quoteAndDfm.enEmailDraft, /to IT:/);
  } finally {
    process.env.MODEL_API_KEY = prevModelKey || '';
    process.env.FREELLM_API_KEY = prevFreeKey || '';
  }
});

test('Calibration-2: Recognizes FR (20%), ES (21%), GB (20%) and refuses to silently default unrecognized country to DE', () => {
  assert.equal(ruleExtractInquiry('1000 pcs canvas bags CIF Marseille France').destinationCountry, 'FR');
  assert.equal(ruleExtractInquiry('1000 pcs canvas bags CIF Barcelona Spain').destinationCountry, 'ES');
  assert.equal(ruleExtractInquiry('1000 pcs canvas bags CIF London UK').destinationCountry, 'GB');

  const noCountry = ruleExtractInquiry('Need 1000 custom notebooks, target price USD 4.50/pc');
  assert.equal(noCountry.destinationCountry, null);
  assert.equal(noCountry.countryMentioned, false);

  const profit = calculateProfit({ countryCode: null, quantity: 1000 });
  assert.equal(profit.status, 'insufficient_data');
  assert.match(profit.message, /目的国未识别/);
});

test('Calibration-3: Margin > 40% triggers highMarginWarning banner', () => {
  const profit = calculateProfit({
    countryCode: 'IT',
    quantity: 5000,
    unitFactoryCostRmb: 9.5,
    freightTotalRmb: 3600,
    insuranceTotalRmb: 150,
    targetUnitPriceRmb: 34.8,
    dutyRate: 0.0,
    hasAssumedCosts: true,
  });
  assert.equal(profit.status, 'calculated');
  assert.ok(profit.summary.marginPct > 40);
  assert.equal(
    profit.warnings.highMarginWarning,
    '利润率异常偏高，大概率成本假设过低，请核对采购/物流成本',
  );
});

test('Calibration-4: Quota-exhausted / rate-limited DD never claims public abnormal found and uses 未核验（额度）', () => {
  const verified = enforceHonestyPolicy(
    {
      dueDiligence: {
        redFlags: [],
        items: [
          { key: 'entity_existence', status: 'quota_exhausted', value: '' },
          { key: 'operating_status', status: 'quota_exhausted', value: '' },
          { key: 'website_consistency', status: 'quota_exhausted', value: '' },
          { key: 'negative_records', status: 'quota_exhausted', value: '' },
          { key: 'cooperation_reputation', status: 'quota_exhausted', value: '' },
        ],
      },
    },
    [],
  );
  assert.equal(verified.dueDiligence.riskLevel, 'quota_exhausted');
  assert.equal(verified.dueDiligence.riskLabel, '今日实时检索额度已用尽，未能完成核验');
  assert.doesNotMatch(verified.dueDiligence.riskLabel, /公开异常/);
  for (const item of verified.dueDiligence.items) {
    assert.equal(item.statusLabel, '未核验（额度）');
  }
});

test('Calibration-5: Exact numeric regression lock for all 4 built-in DEMO_CASES (alerts on any default drift)', async () => {
  const prevModelKey = process.env.MODEL_API_KEY;
  const prevFreeKey = process.env.FREELLM_API_KEY;
  process.env.MODEL_API_KEY = '';
  process.env.FREELLM_API_KEY = '';
  try {
    const expected = {
      case1_nl_canvas_bag: { status: 'calculated', profitRmb: 13825, marginPct: 19.7 },
      case2_my_bookmark: { status: 'insufficient_data' },
      case3_red_flag_cod: { status: 'calculated', profitRmb: -2883, marginPct: -11.8 },
      case4_de_badge_trap: { status: 'calculated', profitRmb: -5710, marginPct: -15.5 },
    };

    for (const demo of DEMO_CASES) {
      const res = await runInquiryPipeline(demo.inquiryText, { demoId: demo.id, skipLiveSearch: true });
      const exp = expected[demo.id];
      assert.equal(res.profitResult.status, exp.status, `${demo.id} status mismatch`);
      if (exp.status === 'calculated') {
        assert.equal(res.profitResult.summary.profitRmb, exp.profitRmb, `${demo.id} profitRmb drifted`);
        assert.equal(res.profitResult.summary.marginPct, exp.marginPct, `${demo.id} marginPct drifted`);
      }
    }
  } finally {
    process.env.MODEL_API_KEY = prevModelKey || '';
    process.env.FREELLM_API_KEY = prevFreeKey || '';
  }
});
