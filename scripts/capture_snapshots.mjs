/**
 * One-click real snapshot capture script for 「算得清」.
 * Run after daily Zhihu Open Platform quota resets:
 *   npm run capture-snapshots
 *
 * Quota ledger budget (strictly bounded per full run):
 *   - global_search <= 5 (<= 6 cap): 3 real public EU companies + 2 official tax queries (Case 1 & Case 4)
 *   - zhihu_search  <= 5 (<= 5 cap): 4 built-in Demo pitfall queries + 1 Moleskine reputation query
 *   - Skips external global_search for missing-entity / fictional red-flag Demos (Case 2 & Case 3)
 *   - Serial 1800ms throttle between every API call to prevent Code 30001 rate limiting
 *   - Strictly refuses to fabricate or overwrite valid snapshots when quota is exhausted (Code 30002)
 */

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDotEnv } from '../lib/env.mjs';
import { loadSnapshotsFile } from '../lib/snapshots.mjs';
import { DEMO_CASES, buildEntitySearchQuery } from '../lib/pipeline.mjs';
import {
  getZhihuQuotaLedger,
  resetZhihuQuotaLedger,
  searchGlobalWeb,
  searchZhihuCommunity,
} from '../lib/zhihu-api.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
loadDotEnv(root);
resetZhihuQuotaLedger();

const SERIAL_INTERVAL_MS = 1800;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function formatLocalTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const PUBLIC_COMPANIES = [
  {
    companyName: 'Moleskine S.r.l.',
    website: 'https://www.moleskine.com',
    fetchZhihuReputation: true,
  },
  {
    companyName: 'Leuchtturm Gruppe GmbH & Co. KG',
    website: 'https://www.leuchtturm1917.com',
    fetchZhihuReputation: false,
  },
  {
    companyName: 'Pilot Corporation of Europe',
    website: 'https://www.pilotpen.eu',
    fetchZhihuReputation: false,
  },
];

const DEMO_QUERIES = {
  case1_nl_canvas_bag: {
    zhihuQuery: '帆布袋 外贸 出口 退货 查验 隐性成本 避坑',
    officialQuery: 'Netherlands EU import duty VAT canvas tote bag customs REACH',
    reuseCompany: 'Moleskine S.r.l.',
    skipGlobalOfficial: false,
  },
  case2_my_bookmark: {
    zhihuQuery: '木质书签 文创 出口 马来西亚 外贸 避坑',
    officialQuery: '',
    reuseCompany: null,
    skipGlobalOfficial: true, // 缺数量阻断算账、无买家主体：跳过外网搜索省配额
  },
  case3_red_flag_cod: {
    zhihuQuery: '外贸 货到付款 个人账户 骗局 风险 避坑',
    officialQuery: '',
    reuseCompany: null,
    skipGlobalOfficial: true, // 虚构红旗、无买家主体：跳过外网搜索省配额
  },
  case4_de_badge_trap: {
    zhihuQuery: '金属徽章 出口 德国 REACH EPR 认证 退货 避坑',
    officialQuery: 'Germany EU import duty VAT metal badge REACH VerpackG EPR',
    reuseCompany: 'Leuchtturm Gruppe GmbH & Co. KG',
    skipGlobalOfficial: false,
  },
};

const existing = loadSnapshotsFile() || { capturedAt: null, demos: {}, companies: {} };
const capturedAt = formatLocalTimestamp();

let capturedCount = 0;
let quotaExhausted = false;
let callCount = 0;
const captureStartedAt = Date.now();
const companyCaptureSummary = [];

async function throttledCall(fn) {
  if (callCount > 0) {
    await sleep(SERIAL_INTERVAL_MS);
  }
  callCount += 1;
  return fn();
}

// Step 1: Capture 3 real public EU companies first (reused by Case 1 & Case 4)
for (const co of PUBLIC_COMPANIES) {
  const companyStartedAt = Date.now();
  process.stdout.write(`[snapshot] Company ${co.companyName}...\n`);
  const query = buildEntitySearchQuery(co.companyName, co.website);
  const entityRes = await throttledCall(() => searchGlobalWeb(query, 8));

  if (entityRes.code === '30002') {
    quotaExhausted = true;
    process.stdout.write(`  -> 跳过（global_search 当日配额已耗尽 Code 30002）\n`);
    break;
  }

  let zhihuRes = { ok: false, mode: 'skipped', items: [] };
  if (co.fetchZhihuReputation) {
    zhihuRes = await throttledCall(() => searchZhihuCommunity(`${co.companyName} 外贸 品牌 口碑`, 4));
    if (zhihuRes.code === '30002') {
      quotaExhausted = true;
      process.stdout.write(`  -> 跳过（zhihu_search 当日配额已耗尽 Code 30002）\n`);
      break;
    }
  }

  if (entityRes.ok || zhihuRes.ok) {
    existing.companies[co.companyName] = {
      companyName: co.companyName,
      website: co.website,
      queryUsed: query,
      capturedAt,
      globalEntityRes: entityRes,
      zhihuReputationRes: zhihuRes,
    };
    capturedCount += 1;
    const companyElapsedMs = Date.now() - companyStartedAt;
    companyCaptureSummary.push({
      companyName: co.companyName,
      globalMode: entityRes.mode,
      globalItems: entityRes.items.length,
      zhihuItems: zhihuRes.items.length,
      elapsedMs: companyElapsedMs,
    });
    process.stdout.write(
      `  -> 已抓取（全网 ${entityRes.items.length} 条 [mode=${entityRes.mode}]，知乎 ${zhihuRes.items.length} 条，耗时 ${companyElapsedMs}ms）\n`,
    );
  }
}

// Step 2: Capture built-in Demos (reusing real company snapshots; skipping external search for missing-entity Demos)
if (!quotaExhausted) {
  for (const demo of DEMO_CASES) {
    const cfg = DEMO_QUERIES[demo.id];
    if (!cfg) continue;
    process.stdout.write(`[snapshot] Demo ${demo.id}...\n`);

    const zhihuRes = await throttledCall(() => searchZhihuCommunity(cfg.zhihuQuery, 5));
    if (zhihuRes.code === '30002') {
      quotaExhausted = true;
      process.stdout.write(`  -> 跳过（zhihu_search 当日配额已耗尽 Code 30002）\n`);
      break;
    }

    let officialRes = { ok: false, mode: 'skipped', items: [] };
    if (!cfg.skipGlobalOfficial && cfg.officialQuery) {
      officialRes = await throttledCall(() => searchGlobalWeb(cfg.officialQuery, 5));
      if (officialRes.code === '30002') {
        quotaExhausted = true;
        process.stdout.write(`  -> 跳过（global_search 当日配额已耗尽 Code 30002）\n`);
        break;
      }
    }

    const reusedCompanyEntry = cfg.reuseCompany ? existing.companies[cfg.reuseCompany] : null;
    const entityRes = reusedCompanyEntry?.globalEntityRes || { ok: false, mode: 'skipped', items: [] };
    const reputationRes = reusedCompanyEntry?.zhihuReputationRes || { ok: false, mode: 'skipped', items: [] };

    if (zhihuRes.ok || officialRes.ok || entityRes.ok) {
      existing.demos[demo.id] = {
        demoId: demo.id,
        capturedAt,
        zhihuPitfallRes: zhihuRes,
        officialTaxRes: officialRes,
        globalEntityRes: entityRes,
        zhihuReputationRes: reputationRes,
      };
      capturedCount += 1;
      process.stdout.write(
        `  -> 已抓取（知乎 ${zhihuRes.items.length} 条，官方 ${officialRes.items.length} 条，复用主体 ${entityRes.items.length} 条）\n`,
      );
    }
  }
}

const ledger = getZhihuQuotaLedger();
process.stdout.write(
  `[quota-ledger] global_search=${ledger.global_search} (budget<=6), zhihu_search=${ledger.zhihu_search} (budget<=5), cacheHits=${ledger.cacheHits}\n`,
);

if (capturedCount > 0) {
  existing.capturedAt = capturedAt;
  existing.quotaLedger = ledger;
  existing.captureSummary = {
    totalElapsedMs: Date.now() - captureStartedAt,
    companies: companyCaptureSummary,
    note: '表1实时命中与耗时来自本次抓拍的真实满载调用；eval 只读快照回归，零额外搜索消耗。',
  };
  process.stdout.write(`[table1-live] ${JSON.stringify(existing.captureSummary)}\n`);
  const outDir = path.join(root, 'snapshots');
  await mkdir(outDir, { recursive: true });
  const outPath = path.join(outDir, 'demo-snapshots.json');
  await writeFile(outPath, `${JSON.stringify(existing, null, 2)}\n`, 'utf8');
  process.stdout.write(`已保存 ${capturedCount} 组真实接口快照至 ${outPath}\n`);
} else {
  process.stdout.write(
    quotaExhausted
      ? '今日实时搜索额度已耗尽（Code 30002），未写入任何伪造快照。请待次日零点额度重置或更换 Access Secret 后重跑 npm run capture-snapshots。\n'
      : '未抓取到新的真实接口响应（请检查 ZHIHU_ACCESS_SECRET 配置）。\n',
  );
  process.exit(quotaExhausted ? 2 : 1);
}
