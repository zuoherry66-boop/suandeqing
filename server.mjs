import http from 'node:http';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getRuntimeCapabilities, loadDotEnv } from './lib/env.mjs';
import { createOAuthStub } from './lib/oauth.mjs';
import { calculateProfit, getCountryProfile, getHsCandidates } from './lib/profit-engine.mjs';
import { DEMO_CASES, buildQuoteAndDfm, runBuyerDueDiligence, runInquiryPipeline } from './lib/pipeline.mjs';
import { getSnapshotsMeta } from './lib/snapshots.mjs';
import { enforceHonestyPolicy } from './lib/verifier.mjs';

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
