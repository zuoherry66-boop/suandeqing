/**
 * Zhihu Open Platform HTTP API client (read-only).
 * Uses Bearer Access Secret + X-Request-Timestamp per references/http-api.md.
 * Explicitly enters degraded mode when ZHIHU_ACCESS_SECRET is absent.
 */

const ZHIHU_BASE_URL = 'https://developer.zhihu.com';
const CACHE_TTL_MS = 30 * 60 * 1000;
const responseCache = new Map();
const quotaLedger = {
  global_search: 0,
  zhihu_search: 0,
  hot_list: 0,
  zhida: 0,
  cacheHits: 0,
};

export function getZhihuQuotaLedger() {
  return { ...quotaLedger };
}

export function resetZhihuQuotaLedger() {
  quotaLedger.global_search = 0;
  quotaLedger.zhihu_search = 0;
  quotaLedger.hot_list = 0;
  quotaLedger.zhida = 0;
  quotaLedger.cacheHits = 0;
}

function stripHighlightTags(text) {
  return String(text || '')
    .replaceAll('<em>', '')
    .replaceAll('</em>', '')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatUnixDate(unixSeconds) {
  const num = Number(unixSeconds);
  if (!Number.isFinite(num) || num <= 0) return '';
  return new Date(num * 1000).toISOString().slice(0, 10);
}

function getTimeoutMs() {
  const raw = Number(process.env.ZHIHU_TIMEOUT_MS || 12000);
  return Number.isFinite(raw) && raw > 1000 ? raw : 12000;
}

function getAccessSecret() {
  return process.env.ZHIHU_ACCESS_SECRET?.trim() || '';
}

async function zhihuGet(endpointPath, paramsObj) {
  const secret = getAccessSecret();
  if (!secret) {
    return {
      ok: false,
      mode: 'degraded',
      code: 'MISSING_ZHIHU_ACCESS_SECRET',
      message: '未配置 ZHIHU_ACCESS_SECRET，当前处于降级模式（不伪造检索结果）',
      items: [],
    };
  }

  const url = new URL(`${ZHIHU_BASE_URL}${endpointPath}`);
  for (const [k, v] of Object.entries(paramsObj || {})) {
    if (v !== undefined && v !== null && v !== '') {
      url.searchParams.set(k, String(v));
    }
  }

  const cacheKey = url.toString();
  const cached = responseCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    quotaLedger.cacheHits += 1;
    return { ...cached.value, cached: true };
  }

  if (endpointPath.includes('global_search')) quotaLedger.global_search += 1;
  else if (endpointPath.includes('zhihu_search')) quotaLedger.zhihu_search += 1;
  else if (endpointPath.includes('hot_list')) quotaLedger.hot_list += 1;

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${secret}`,
        'X-Request-Timestamp': String(Math.floor(Date.now() / 1000)),
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(getTimeoutMs()),
    });
    const payload = await response.json();
    if (!response.ok || payload?.Code !== 0) {
      const code = String(payload?.Code ?? response.status);
      const codeHints = {
        20001: 'Access Secret 鉴权失败（Code 20001），请核对 ZHIHU_ACCESS_SECRET',
        30001: '知乎接口触发频率限制（Code 30001），已降级为安全只读提示，请勿连点重试',
        30002: '知乎开放平台当日配额已耗尽（Code 30002），已切换降级模式',
      };
      return {
        ok: false,
        mode: 'error',
        code,
        message: codeHints[code] || payload?.Message || `HTTP ${response.status}`,
        items: [],
      };
    }
    const items = Array.isArray(payload?.Data?.Items) ? payload.Data.Items : [];
    const result = {
      ok: true,
      mode: 'live',
      code: '0',
      message: 'success',
      items: items.map((item) => ({
        title: stripHighlightTags(item.Title),
        contentType: item.ContentType || '',
        excerpt: stripHighlightTags(item.ContentText || item.Summary).slice(0, 280),
        url: item.Url || '',
        author: item.AuthorName || '',
        voteUpCount: item.VoteUpCount ?? 0,
        authorityLevel: item.AuthorityLevel || '',
        date: formatUnixDate(item.EditTime),
      })),
    };
    responseCache.set(cacheKey, { ts: Date.now(), value: result });
    return result;
  } catch (error) {
    return {
      ok: false,
      mode: 'error',
      code: 'NETWORK_ERROR',
      message: error?.message || '知乎开放平台请求超时或网络异常',
      items: [],
    };
  }
}

export async function searchZhihuCommunity(query, count = 6) {
  return zhihuGet('/api/v1/content/zhihu_search', {
    Query: query,
    Count: Math.min(10, Math.max(1, count)),
  });
}

export async function searchGlobalWeb(query, count = 8, searchDb = 'all') {
  return zhihuGet('/api/v1/content/global_search', {
    Query: query,
    Count: Math.min(20, Math.max(1, count)),
    SearchDB: searchDb,
  });
}

export async function fetchZhihuHotList(limit = 10) {
  return zhihuGet('/api/v1/content/hot_list', {
    Limit: Math.min(30, Math.max(1, limit)),
  });
}

export async function askZhidaSupplement(query) {
  const secret = getAccessSecret();
  if (!secret) {
    return {
      ok: false,
      mode: 'degraded',
      code: 'MISSING_ZHIHU_ACCESS_SECRET',
      content: '',
    };
  }
  try {
    quotaLedger.zhida += 1;
    const response = await fetch(`${ZHIHU_BASE_URL}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secret}`,
        'X-Request-Timestamp': String(Math.floor(Date.now() / 1000)),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'zhida-fast-1p5',
        stream: false,
        messages: [{ role: 'user', content: query }],
      }),
      signal: AbortSignal.timeout(getTimeoutMs()),
    });
    const payload = await response.json();
    const content = payload?.choices?.[0]?.message?.content || '';
    if (!response.ok || !content) {
      return { ok: false, mode: 'error', code: String(response.status), content: '' };
    }
    return { ok: true, mode: 'live', code: '0', content };
  } catch (error) {
    return { ok: false, mode: 'error', code: 'NETWORK_ERROR', content: '' };
  }
}
