import http from 'node:http';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getRuntimeCapabilities, loadDotEnv } from './lib/env.mjs';
import { createOAuthStub } from './lib/oauth.mjs';
import { DEFAULT_FX_RATES, calculateProfit, getCountryProfile, getHsCandidates } from './lib/profit-engine.mjs';
import { DEMO_CASES, buildQuoteAndDfm, runBuyerDueDiligence, runInquiryPipeline } from './lib/pipeline.mjs';
import { answerReadOnlyAssistant } from './lib/llm.mjs';
import { getSnapshotsMeta } from './lib/snapshots.mjs';
import { enforceHonestyPolicy } from './lib/verifier.mjs';
import { handleMcpMessage, mcpInfoPayload } from './lib/mcp.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
loadDotEnv(root);

const config = JSON.parse(await readFile(path.join(root, 'hackathon.config.json'), 'utf8'));
const publicDir = path.join(root, 'public');
const oauth = createOAuthStub();
const runtimeHost = process.env.HOST || (process.env.PORT ? '0.0.0.0' : config.host || '127.0.0.1');
const runtimePort = Number(process.env.PORT || config.port || 4173);

const CONTENT_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
]);

function securityHeaders(type = 'application/json; charset=utf-8') {
  return {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy':
      "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
  };
}

function sendJson(response, status, payload) {
  response.writeHead(status, securityHeaders());
  response.end(JSON.stringify(payload));
}

async function readJsonBody(request, maxBytes = 256 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new Error('REQUEST_BODY_TOO_LARGE');
    }
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  return JSON.parse(text);
}

function writeSseEvent(response, eventName, data) {
  response.write(`event: ${eventName}\n`);
  response.write(`data: ${JSON.stringify(data)}\n\n`);
}

const FX_CACHE_TTL_MS = 30 * 60 * 1000;
let fxRatesCache = null;

export async function fetchLiveFxRates({ fetchImpl = fetch, bypassCache = false } = {}) {
  const now = Date.now();
  if (!bypassCache && fxRatesCache && now - fxRatesCache.cachedAt < FX_CACHE_TTL_MS) {
    return { ...fxRatesCache.payload, cached: true };
  }

  // Primary: Frankfurter (European Central Bank public rates, no key required)
  try {
    const res = await fetchImpl('https://api.frankfurter.app/latest?from=USD&to=CNY,EUR', {
      signal: AbortSignal.timeout(4000),
    });
    if (res.ok) {
      const data = await res.json();
      const usdCny = Number(data?.rates?.CNY);
      const usdEur = Number(data?.rates?.EUR);
      if (Number.isFinite(usdCny) && usdCny > 0 && Number.isFinite(usdEur) && usdEur > 0) {
        const eurCny = Number((usdCny / usdEur).toFixed(4));
        const payload = {
          ok: true,
          rates: {
            USD: Number(usdCny.toFixed(4)),
            EUR: eurCny,
          },
          source: '欧洲央行公开汇率 (Frankfurter/ECB)',
          date: data.date || new Date().toISOString().slice(0, 10),
          cached: false,
        };
        fxRatesCache = { cachedAt: now, payload };
        return payload;
      }
    }
  } catch {
    // fall through to secondary source
  }

  // Secondary: open.er-api.com (no key required)
  try {
    const res = await fetchImpl('https://open.er-api.com/v6/latest/USD', {
      signal: AbortSignal.timeout(4000),
    });
    if (res.ok) {
      const data = await res.json();
      const usdCny = Number(data?.rates?.CNY);
      const usdEur = Number(data?.rates?.EUR);
      if (Number.isFinite(usdCny) && usdCny > 0 && Number.isFinite(usdEur) && usdEur > 0) {
        const eurCny = Number((usdCny / usdEur).toFixed(4));
        const rawDate = data?.time_last_update_utc ? new Date(data.time_last_update_utc) : new Date();
        const dateStr = Number.isNaN(rawDate.getTime())
          ? new Date().toISOString().slice(0, 10)
          : rawDate.toISOString().slice(0, 10);
        const payload = {
          ok: true,
          rates: {
            USD: Number(usdCny.toFixed(4)),
            EUR: eurCny,
          },
          source: '公开汇率源 (ExchangeRate-API)',
          date: dateStr,
          cached: false,
        };
        fxRatesCache = { cachedAt: now, payload };
        return payload;
      }
    }
  } catch {
    // fall through to honest degradation
  }

  return {
    ok: false,
    fallbackRates: { ...DEFAULT_FX_RATES },
    source: '内置参考假设汇率（非实时）',
    date: null,
    message: '实时汇率源暂不可达，当前使用参考假设汇率，请按银行牌价手动填写',
  };
}

export const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://${runtimeHost}:${runtimePort}`);

  try {
    if (request.method === 'GET' && url.pathname === '/api/health') {
      return sendJson(response, 200, {
        ok: true,
        project: config.projectName,
        ...getRuntimeCapabilities(),
        snapshots: getSnapshotsMeta(),
      });
    }

    if (request.method === 'GET' && url.pathname === '/api/demos') {
      return sendJson(response, 200, { ok: true, demos: DEMO_CASES, snapshots: getSnapshotsMeta() });
    }

    if (request.method === 'GET' && url.pathname === '/api/oauth/status') {
      return sendJson(response, 200, { ok: true, ...oauth.status() });
    }

    if (request.method === 'GET' && url.pathname === '/api/fx-rates') {
      const fxData = await fetchLiveFxRates({ bypassCache: url.searchParams.get('fresh') === '1' });
      return sendJson(response, 200, fxData);
    }

    if (request.method === 'POST' && url.pathname === '/api/assistant') {
      const body = await readJsonBody(request);
      const question = String(body.question || '').trim();
      if (!question) {
        return sendJson(response, 400, { ok: false, error: '请输入要咨询的问题' });
      }
      const reply = await answerReadOnlyAssistant(question, body.context || {}, { byok: body.byok || null });
      return sendJson(response, 200, {
        ...reply,
        disclaimer: '只读解释助手：仅基于当前页面测算与背调数据作答，不编造新汇率、税率或企业背调事实。',
      });
    }

    if (request.method === 'POST' && url.pathname === '/api/analyze') {
      const body = await readJsonBody(request);
      const inquiryText = String(body.inquiryText || '').trim();
      if (!inquiryText) {
        return sendJson(response, 400, { ok: false, error: '请输入买家询盘内容' });
      }
      const result = await runInquiryPipeline(inquiryText, {
        fastMode: Boolean(body.fastMode),
        forceLive: Boolean(body.forceLive),
        demoId: body.demoId || null,
        overrides: body.overrides || {},
        fxRates: body.fxRates || null,
        byok: body.byok || null,
      });
      return sendJson(response, 200, result);
    }

    if (request.method === 'POST' && url.pathname === '/api/analyze/stream') {
      const body = await readJsonBody(request);
      const inquiryText = String(body.inquiryText || '').trim();
      if (!inquiryText) {
        return sendJson(response, 400, { ok: false, error: '请输入买家询盘内容' });
      }

      response.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
        'X-Content-Type-Options': 'nosniff',
      });
      response.write(': connected\n\n');
      writeSseEvent(response, 'progress', { step: 'extracting', label: '连接成功，正在解析询盘结构…' });

      const heartbeat = setInterval(() => {
        if (!response.writableEnded) {
          response.write(': keep-alive\n\n');
        }
      }, 15000);
      heartbeat.unref?.();
      request.on?.('close', () => clearInterval(heartbeat));

      try {
        await runInquiryPipeline(inquiryText, {
          fastMode: Boolean(body.fastMode),
          forceLive: Boolean(body.forceLive),
          demoId: body.demoId || null,
          overrides: body.overrides || {},
          fxRates: body.fxRates || null,
          byok: body.byok || null,
          onStage(stageEvent) {
            if (response.writableEnded) return;
            if (stageEvent.step === 'done') {
              writeSseEvent(response, 'result', stageEvent.payload);
            } else {
              writeSseEvent(response, 'progress', stageEvent);
            }
          },
        });
        if (!response.writableEnded) {
          writeSseEvent(response, 'done', { ok: true });
          response.end();
        }
      } finally {
        clearInterval(heartbeat);
      }
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/due-diligence') {
      const body = await readJsonBody(request);
      const dueDiligence = await runBuyerDueDiligence(
        {
          companyName: body.companyName || '',
          website: body.website || '',
          emailDomain: body.emailDomain || '',
        },
        Array.isArray(body.paymentFlags) ? body.paymentFlags : [],
        { fastMode: Boolean(body.fastMode), forceLive: Boolean(body.forceLive) },
      );
      const verified = enforceHonestyPolicy({ dueDiligence }, dueDiligence.allowedUrls || []);
      return sendJson(response, 200, { ok: true, ...verified });
    }

    if (request.method === 'POST' && url.pathname === '/api/recalculate') {
      const body = await readJsonBody(request);
      const fxRates = body.fxRates || body.params?.fxRates || null;
      const foreignTargetPrice = body.foreignTargetPrice || body.extracted?.foreignTargetPrice || null;
      const profitResult = calculateProfit({
        ...(body.params || {}),
        fxRates,
        foreignTargetPrice,
        useForeignTargetPrice: Boolean(body.useForeignTargetPrice),
      });
      const profile = getCountryProfile(body.params?.countryCode);
      const hsCandidates = getHsCandidates(body.categoryKey, profile.code);
      const quoteAndDfm = body.extracted
        ? buildQuoteAndDfm(body.extracted, profitResult, body.dueDiligence || null, { fxRates })
        : null;
      return sendJson(response, 200, { ok: true, profitResult, profile, hsCandidates, quoteAndDfm });
    }

    if (url.pathname === '/mcp') {
      if (request.method === 'GET') {
        const origin = `http://${request.headers.host || `${runtimeHost}:${runtimePort}`}`;
        return sendJson(response, 200, mcpInfoPayload(origin));
      }
      if (request.method === 'POST') {
        const body = await readJsonBody(request);
        if (Array.isArray(body)) {
          const responses = [];
          for (const message of body) {
            const res = await handleMcpMessage(message);
            if (res) responses.push(res);
          }
          if (!responses.length) {
            response.writeHead(202, securityHeaders());
            return response.end();
          }
          return sendJson(response, 200, responses);
        }
        const res = await handleMcpMessage(body);
        if (!res) {
          response.writeHead(202, securityHeaders());
          return response.end();
        }
        return sendJson(response, 200, res);
      }
      return sendJson(response, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    }

    if (request.method !== 'GET') {
      return sendJson(response, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    }

    const requested = url.pathname === '/' ? '/index.html' : url.pathname;
    const normalized = path.normalize(requested).replace(/^(\.\.(\/|\\|$))+/, '');
    const filePath = path.join(publicDir, normalized);
    if (!filePath.startsWith(publicDir) || !existsSync(filePath)) {
      return sendJson(response, 404, { ok: false, error: 'NOT_FOUND' });
    }

    const ext = path.extname(filePath);
    response.writeHead(200, securityHeaders(CONTENT_TYPES.get(ext) || 'application/octet-stream'));
    response.end(await readFile(filePath));
  } catch (error) {
    if (!response.headersSent) {
      sendJson(response, 500, { ok: false, error: error?.message || 'INTERNAL_SERVER_ERROR' });
    } else {
      response.end();
    }
  }
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  server.listen(runtimePort, runtimeHost, () => {
    process.stdout.write(`${config.projectName}: http://${runtimeHost}:${runtimePort}/\n`);
  });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => server.close(() => process.exit(0)));
  }
}
