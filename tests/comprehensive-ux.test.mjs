import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchLiveFxRates } from '../server.mjs';
import { ASSISTANT_SYSTEM_PROMPT, answerReadOnlyAssistant } from '../lib/llm.mjs';
import { buildQuoteAndDfm } from '../lib/pipeline.mjs';
import { calculateProfit } from '../lib/profit-engine.mjs';

test('FX-API: fetchLiveFxRates computes USD/EUR->CNY with real source & date from primary ECB API', async () => {
  const mockFetch = async (url) => {
    assert.match(url, /frankfurter\.app/);
    return {
      ok: true,
      async json() {
        return {
          date: '2026-12-05',
          rates: { CNY: 7.26, EUR: 0.93 },
        };
      },
    };
  };

  const res = await fetchLiveFxRates({ fetchImpl: mockFetch, bypassCache: true });
  assert.equal(res.ok, true);
  assert.equal(res.rates.USD, 7.26);
  assert.equal(res.rates.EUR, Number((7.26 / 0.93).toFixed(4)));
  assert.match(res.source, /Frankfurter\/ECB/);
  assert.equal(res.date, '2026-12-05');
});

test('FX-API: fetchLiveFxRates degrades honestly with fallbackRates when all live sources fail', async () => {
  const failingFetch = async () => {
    throw new Error('network unreachable');
  };
  const res = await fetchLiveFxRates({ fetchImpl: failingFetch, bypassCache: true });
  assert.equal(res.ok, false);
  assert.equal(res.fallbackRates.USD, 7.25);
  assert.equal(res.fallbackRates.EUR, 7.80);
  assert.match(res.message, /实时汇率源暂不可达/);
});

test('Assistant: system prompt enforces anti-hallucination and degraded fallback never reassures on unverified DD', async () => {
  assert.match(ASSISTANT_SYSTEM_PROMPT, /严禁编造/);
  assert.match(ASSISTANT_SYSTEM_PROMPT, /no_public_record/);
  assert.match(ASSISTANT_SYSTEM_PROMPT, /严禁安慰用户/);

  const prevModelKey = process.env.MODEL_API_KEY;
  const prevFreeKey = process.env.FREELLM_API_KEY;
  process.env.MODEL_API_KEY = '';
  process.env.FREELLM_API_KEY = '';
  try {
    const reply = await answerReadOnlyAssistant('买家背调结果怎么看？对方安全吗？', {
      dueDiligence: {
        entityState: 'missing_entity',
        summary: '缺少买家主体，公开渠道无法确认',
        redFlags: ['买家使用免费公共邮箱（gmail.com），非企业域名邮箱'],
        items: [{ key: 'entity_existence', status: 'missing_entity' }],
      },
    });
    assert.equal(reply.ok, true);
    assert.match(reply.answer, /无法.*确认/);
    assert.doesNotMatch(reply.answer, /对方没问题|很安全|放心合作|肯定靠谱/);
  } finally {
    process.env.MODEL_API_KEY = prevModelKey || '';
    process.env.FREELLM_API_KEY = prevFreeKey || '';
  }
});

test('DFM: buildQuoteAndDfm prefers dynamic extracted.dfmTips and falls back cleanly to static category defaults', () => {
  const profit = calculateProfit({
    countryCode: 'NL',
    quantity: 2000,
    unitFactoryCostRmb: 19,
    freightTotalRmb: 7100,
    insuranceTotalRmb: 300,
    targetUnitPriceRmb: 35.1,
    dutyRate: 0.04,
  });

  const dynamicRes = buildQuoteAndDfm(
    {
      productName: '定制刺绣帆布袋',
      categoryKey: 'canvas_bag',
      destinationCountry: 'NL',
      dfmTips: ['建议1：定制棉布降克重', '建议2：局部刺绣替代满绣', '建议3：牛皮纸束带减塑'],
    },
    profit,
    null,
  );
  assert.equal(dynamicRes.dfmSource, 'dynamic');
  assert.equal(dynamicRes.dfmTips[0], '建议1：定制棉布降克重');

  const fallbackRes = buildQuoteAndDfm(
    {
      productName: '定制刺绣帆布袋',
      categoryKey: 'canvas_bag',
      destinationCountry: 'NL',
      dfmTips: [],
    },
    profit,
    null,
  );
  assert.equal(fallbackRes.dfmSource, 'category_default');
  assert.equal(fallbackRes.dfmTips.length, 3);
});
