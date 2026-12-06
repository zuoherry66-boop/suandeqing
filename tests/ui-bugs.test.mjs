import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const appJsUrl = new URL('../public/app.js', import.meta.url);
const stylesCssUrl = new URL('../public/styles.css', import.meta.url);

test('Bug 1 (TDD): switching Demo resets stale result/badges and aborts in-flight SSE stream', async () => {
  const code = await readFile(appJsUrl, 'utf8');
  assert.match(
    code,
    /function\s+resetStaleAnalysisState\s*\(/,
    'app.js must define resetStaleAnalysisState() to clear stale result, sidebar badges, and lock nav on Demo switch',
  );
  assert.match(
    code,
    /new\s+AbortController\s*\(/,
    'app.js must use AbortController to cancel in-flight SSE streams when switching Demos rapidly',
  );
});

test('Bug 2 (TDD): insufficient_data renders light empty-state card instead of dark empty card and avoids duplicate warning', async () => {
  const [js, css] = await Promise.all([readFile(appJsUrl, 'utf8'), readFile(stylesCssUrl, 'utf8')]);
  assert.match(
    js,
    /card\.classList\.add\(['"]is-empty-state['"]\)/,
    'renderProfitHero must switch to light .is-empty-state when quantity is missing (no dark empty card)',
  );
  assert.match(
    css,
    /\.hero-profit-card\.is-empty-state\s*\{/,
    'styles.css must style .hero-profit-card.is-empty-state with a clean light surface instead of dark carbon void',
  );
  assert.match(
    js,
    /insufficientBox\.classList\.add\(['"]hidden['"]\)/,
    'renderProfitResult must hide duplicate #profitInsufficientBox when Hero card already displays the blocking notice',
  );
});

test('Bug 3 (TDD): countrySelect change must NEVER fabricate quantity: 1 when paramQty is empty', async () => {
  const js = await readFile(appJsUrl, 'utf8');
  assert.doesNotMatch(
    js,
    /quantity:\s*Number\(el\(['"]paramQty['"]\)\.value\)\s*\|\|\s*1/,
    'countrySelect change must not fabricate quantity || 1 when MOQ is missing',
  );
});

test('Bug 4 (TDD): recalculateProfit guards against out-of-order async slider responses and hides forceLiveBtn on custom edit', async () => {
  const js = await readFile(appJsUrl, 'utf8');
  assert.match(
    js,
    /recalcSeq/,
    'recalculateProfit must use a monotonic recalcSeq counter to ignore stale out-of-order responses during rapid slider drags',
  );
  assert.match(
    js,
    /el\(['"]forceLiveBtn['"]\)\.classList\.toggle\(['"]hidden['"],\s*!nextId\)/,
    'editing inquiry text to custom content must hide #forceLiveBtn',
  );
});
