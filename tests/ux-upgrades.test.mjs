import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { calculateProfit } from '../lib/profit-engine.mjs';
import { buildQuoteAndDfm, runInquiryPipeline } from '../lib/pipeline.mjs';

const indexHtmlUrl = new URL('../public/index.html', import.meta.url);
const appJsUrl = new URL('../public/app.js', import.meta.url);

test('UX-1/3/4/6/8: HTML removes hackathon badge, renames jargon, uses Dock/editable docs/live FX/AI assistant', async () => {
  const html = await readFile(indexHtmlUrl, 'utf8');
  assert.doesNotMatch(html, /知乎黑客松 S3/, 'UI must not show hackathon competition badge');
  assert.doesNotMatch(html, /强制实时重抓/, 'UI must rename 强制实时重抓 to 重新实时检索');
  assert.doesNotMatch(html, /id="sidebarNav"/, 'Left sidebar must not duplicate the 4 view nav items');
  assert.match(html, /id="floatingDock"/, 'Global centered floating Dock must exist');
  assert.match(html, /开始背调与算账/);
  assert.match(html, /成本与利润试算/);
  assert.match(html, /重新实时检索/);
  assert.match(html, /id="openTutorialBtn"[^>]*>使用教程</);
  assert.match(html, /id="openChangelogBtn"[^>]*>更新日志</);
  assert.match(html, /id="tutorialDialog"/);
  assert.match(html, /id="fxTaxDialog"/);
  assert.match(html, /id="fetchLiveFxBtn"[^>]*>获取实时汇率</);
  assert.match(html, /id="hsHelpBtn"/);
  assert.match(html, /id="hsHelpPopover"/);
  assert.match(html, /id="assistantFab"/);
  assert.match(html, /id="assistantPanel"/);
  assert.match(html, /<textarea[^>]*id="followUpPreview"/);
  assert.match(html, /<textarea[^>]*id="quoteCnPreview"/);
  assert.match(html, /<textarea[^>]*id="quoteEnPreview"/);
});

test('UX-2: Collapsible demo sections default expanded and persist preference in localStorage', async () => {
  const [html, js] = await Promise.all([readFile(indexHtmlUrl, 'utf8'), readFile(appJsUrl, 'utf8')]);
  assert.match(html, /id="sidebarDemosToggle"[\s\S]*?aria-expanded="true"/);
  assert.match(html, /id="composerDemosToggle"[\s\S]*?aria-expanded="true"/);
  assert.match(js, /suandeqing_demos_collapsed_sidebar/);
  assert.match(js, /suandeqing_demos_collapsed_composer/);
});

test('UX-6: Custom USD/EUR FX rates recalculate foreign-currency inquiry profit and sync bilingual quote drafts', async () => {
  const foreignInquiry =
    'Customer requests 1000 pcs custom canvas tote bags to Germany CIF Hamburg, target price USD 5.00 / pc.';
  const baseRun = await runInquiryPipeline(foreignInquiry, { skipLiveSearch: true });
  assert.equal(baseRun.extracted.foreignTargetPrice?.currency, 'USD');
  assert.equal(baseRun.extracted.foreignTargetPrice?.amount, 5);
  assert.equal(baseRun.profitResult.inputs.targetUnitPriceRmb, 36.25); // 5 * 7.25

  const customFx = { USD: 7.50, EUR: 8.10 };
  const recalcProfit = calculateProfit({
    ...baseRun.defaultParams,
    fxRates: customFx,
    foreignTargetPrice: baseRun.extracted.foreignTargetPrice,
    useForeignTargetPrice: true,
  });
  assert.equal(recalcProfit.inputs.targetUnitPriceRmb, 37.5); // 5 * 7.50
  assert.ok(recalcProfit.summary.profitRmb > baseRun.profitResult.summary.profitRmb);

  const syncedQuote = buildQuoteAndDfm(baseRun.extracted, recalcProfit, baseRun.dueDiligence, { fxRates: customFx });
  assert.match(syncedQuote.enEmailDraft, /1 EUR = RMB 8\.10, 1 USD = RMB 7\.50/);
  assert.match(syncedQuote.cnSummary, /USD 5 × 参考汇率 7\.50 = ¥37\.50/);
});

test('UX-7: Pipeline generates deterministic marketBackground with explicit non-entity disclaimer for missing-entity Case 2', async () => {
  const case2Inquiry =
    'Hi, we are sourcing custom laser-engraved wooden bookmarks to Malaysia for a museum gift project. Could you quote your best price? Best regards, Ahmad (ahmad@gmail.com)';
  const res = await runInquiryPipeline(case2Inquiry, { skipLiveSearch: true });
  assert.equal(res.dueDiligence.entityState, 'missing_entity');
  assert.ok(res.marketBackground, 'pipeline must return deterministic marketBackground');
  assert.equal(res.marketBackground.disclaimer, '以下为目的国与品类层面的公开背景，不针对该买家主体');
  assert.equal(res.marketBackground.countryCode, 'MY');
  assert.match(res.marketBackground.vatAndDutySummary, /SST/);
  assert.match(res.marketBackground.hsRateRange, /4421\.99/);
  assert.match(res.marketBackground.riskAndCompliance, /合规重点/);
  assert.equal(res.marketBackground.zhihuTip.available, false);
});
