const DEFAULT_FX_RATES = { USD: 7.25, EUR: 7.80 };
const STORAGE_KEYS = {
  sidebarDemosCollapsed: 'suandeqing_demos_collapsed_sidebar',
  composerDemosCollapsed: 'suandeqing_demos_collapsed_composer',
  fxRates: 'suandeqing_fx_rates',
};

function loadSavedFxRates() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.fxRates);
    if (!raw) return { ...DEFAULT_FX_RATES };
    const parsed = JSON.parse(raw);
    const usd = Number(parsed?.USD);
    const eur = Number(parsed?.EUR);
    return {
      USD: Number.isFinite(usd) && usd > 0 ? Number(usd.toFixed(4)) : DEFAULT_FX_RATES.USD,
      EUR: Number.isFinite(eur) && eur > 0 ? Number(eur.toFixed(4)) : DEFAULT_FX_RATES.EUR,
    };
  } catch {
    return { ...DEFAULT_FX_RATES };
  }
}

const BYOK_STORAGE_KEY = 'suandeqing_byok';

function loadByok() {
  try {
    const parsed = JSON.parse(localStorage.getItem(BYOK_STORAGE_KEY) || 'null');
    if (!parsed) return null;
    const baseUrl = String(parsed.baseUrl || '').trim();
    const apiKey = String(parsed.apiKey || '').trim();
    const model = String(parsed.model || '').trim();
    return baseUrl && apiKey && model ? { baseUrl, apiKey, model } : null;
  } catch {
    return null;
  }
}

const state = {
  demos: [],
  selectedDemoId: null,
  result: null,
  stage: 'composer', // 'composer' | 'loading' | 'results'
  activeView: 'profit', // 'profit' | 'dd' | 'extract' | 'quote'
  activeFollowUpTab: 'followup-cn',
  selectedHsCode: null,
  paramsModified: false,
  modifiedParams: new Set(),
  snapshotsMeta: null,
  fxRates: loadSavedFxRates(),
  fxMeta: { source: '内置参考假设', date: null },
  followUpDrafts: { cn: null, en: null },
  quoteUserEdited: false,
  latestSystemQuote: null,
  lastAnim: {
    profit: 0,
    margin: 0,
    breakEven: 0,
  },
};

const TAX_EDITION = '2026-12';
const MAX_INQUIRY_CHARS = 6000;
const GITHUB_ISSUES_URL = 'https://github.com/zuoherry66-boop/suandeqing/issues/new';
const DONUT_CIRCUMFERENCE = 2 * Math.PI * 46; // r = 46 -> ~289.03
const animFrames = new WeakMap();
let activeStreamController = null;
let activeRecalcController = null;
let recalcDebounceTimer = null;
let recalcSeq = 0;

const el = (id) => document.getElementById(id);

// Unified 18px linear SVG icon library (stroke-width="1.5", zero emojis)
const ICONS = {
  check:
    '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5L6.5 11.5L12.5 4.5"/></svg>',
  alert:
    '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 4v4.5"/><circle cx="8" cy="11.5" r="0.8" fill="currentColor" stroke="none"/></svg>',
  dash:
    '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><path d="M4.5 8h7"/></svg>',
  building:
    '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 17V5a2 2 0 0 1 2-2h5a2 2 0 0 1 2 2v12"/><path d="M13 9h2a1.5 1.5 0 0 1 1.5 1.5V17"/><path d="M2.5 17h15M7 6.5h2M7 9.5h2M7 12.5h2"/></svg>',
  pulse:
    '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 10.5h3.2l2-5 3.1 9 2.1-4h4.6"/></svg>',
  globe:
    '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M3 10h14M10 3a11 11 0 0 1 0 14M10 3a11 11 0 0 0 0 14"/></svg>',
  shieldAlert:
    '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 2.5l6 2.5v4.5c0 3.9-2.5 7-6 8.5-3.5-1.5-6-4.6-6-8.5V5l6-2.5z"/><path d="M10 7v3.5"/><circle cx="10" cy="13.2" r="0.7" fill="currentColor" stroke="none"/></svg>',
  star:
    '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 3l2.1 4.3 4.7.7-3.4 3.3.8 4.7L10 13.8 5.8 16l.8-4.7L3.2 8l4.7-.7L10 3z"/></svg>',
  emptyDoc:
    '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="3" width="13" height="14" rx="2.5"/><path d="M7 7.5h6M7 10.5h6M7 13.5h3.5"/></svg>',
};

const DD_DIM_META = {
  entity_existence: { short: '主体', icon: ICONS.building },
  operating_status: { short: '经营', icon: ICONS.pulse },
  website_consistency: { short: '官网', icon: ICONS.globe },
  negative_records: { short: '舆情', icon: ICONS.shieldAlert },
  cooperation_reputation: { short: '口碑', icon: ICONS.star },
};

const DEMO_META = {
  case1_nl_canvas_bag: {
    shortTitle: '刺绣帆布袋 · 正常盈利',
    sub: 'Moleskine 模拟询盘 · 荷兰鹿特丹 CIF · 2000 件',
    dotCls: 'dot-green',
    chipCls: 'demo-chip-ok',
  },
  case2_my_bookmark: {
    shortTitle: '木质书签 · 缺项追问',
    sub: '马来西亚英文询盘 · 缺数量/规格/买家主体',
    dotCls: 'dot-amber',
    chipCls: 'demo-chip-warn',
  },
  case3_red_flag_cod: {
    shortTitle: '金属徽章 · 红旗预警',
    sub: '德国虚构样本 · 个人账户 COD 不签合同',
    dotCls: 'dot-red',
    chipCls: 'demo-chip-danger',
  },
  case4_de_badge_trap: {
    shortTitle: '锌合金徽章 · 隐性亏损',
    sub: '欧洲文创成本陷阱模拟 · REACH/EPR 隐性损耗',
    dotCls: 'dot-orange',
    chipCls: 'demo-chip-danger',
  },
};

const PARAM_TAG_MAP = {
  paramQty: { tagId: 'tagQty', defaultLabel: '假设', sourceHint: '从询盘提取或手动输入' },
  paramFactoryCost: { tagId: 'tagFactoryCost', defaultLabel: '行业经验区间', sourceHint: '询盘提取或品类出厂经验基准' },
  paramFreight: { tagId: 'tagFreight', defaultLabel: '行业经验区间', sourceHint: '询盘提取或海运拼箱经验区间' },
  paramTargetPrice: { tagId: 'tagTargetPrice', defaultLabel: '行业经验区间', sourceHint: '询盘提取或参考报价区间' },
  paramInsurance: { tagId: 'tagInsurance', defaultLabel: '行业经验区间', sourceHint: '询盘提取或货值经验保费' },
  paramDutyPct: { tagId: 'tagDutyPct', defaultLabel: '官方税率', sourceHint: '目的国官方税率与 HS 候选基准' },
  paramCompliance: { tagId: 'tagCompliance', defaultLabel: '行业经验区间', sourceHint: '询盘提取或欧盟/东盟检测预算' },
  paramCustomsMisc: { tagId: 'tagCustomsMisc', defaultLabel: '行业经验区间', sourceHint: '外贸社区清关查验经验区间' },
  paramFxLossPct: { tagId: 'tagFxLossPct', defaultLabel: '行业经验区间', sourceHint: '跨境收款与结汇手续费经验区间' },
  paramReturnSlider: { tagId: 'tagReturn', defaultLabel: '行业经验区间', sourceHint: '外贸文创退货损耗经验区间（3%–6%）' },
};

function formatRmb(num) {
  if (num === null || num === undefined || Number.isNaN(Number(num))) return '—';
  const rounded = Math.round(Number(num));
  return rounded < 0 ? `¥-${Math.abs(rounded).toLocaleString('zh-CN')}` : `¥${rounded.toLocaleString('zh-CN')}`;
}

function escapeHtml(text) {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function showToast(message) {
  const stack = el('toastStack');
  if (!stack) return;
  const item = document.createElement('div');
  item.className = 'toast-item';
  item.textContent = message;
  stack.appendChild(item);
  setTimeout(() => {
    item.classList.add('out');
    setTimeout(() => item.remove(), 220);
  }, 2000);
}

/**
 * Smooth number transition via requestAnimationFrame (cancels prior frame on rapid drag).
 */
function animateNumber(node, from, to, formatter, duration = 280) {
  if (!node) return;
  const prevId = animFrames.get(node);
  if (prevId) cancelAnimationFrame(prevId);

  if (!Number.isFinite(from) || !Number.isFinite(to) || from === to) {
    node.textContent = formatter(to);
    return;
  }
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    const current = from + (to - from) * eased;
    node.textContent = formatter(current);
    if (t < 1) {
      animFrames.set(node, requestAnimationFrame(step));
    } else {
      node.textContent = formatter(to);
      animFrames.delete(node);
    }
  };
  animFrames.set(node, requestAnimationFrame(step));
}

async function copyText(text, btn, toastMsg = '已复制到剪贴板') {
  try {
    await navigator.clipboard.writeText(text || '');
    const orig = btn.textContent;
    btn.textContent = '✓ 已复制';
    btn.classList.add('btn-copied');
    showToast(toastMsg);
    setTimeout(() => {
      btn.textContent = orig;
      btn.classList.remove('btn-copied');
    }, 1500);
  } catch {
    showToast('复制失败，请手动选中复制');
  }
}

function updateSliderFill() {
  const slider = el('paramReturnSlider');
  if (!slider) return;
  const min = Number(slider.min || 0);
  const max = Number(slider.max || 20);
  const val = Number(slider.value || 0);
  const pct = Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100));
  slider.style.setProperty('--slider-pct', `${pct}%`);
}

function updateSegmentIndicator() {
  const container = el('followUpSegment');
  const indicator = el('followUpIndicator');
  if (!container || !indicator) return;
  const activeBtn = container.querySelector('.segment-btn.active');
  if (!activeBtn) return;
  indicator.style.width = `${activeBtn.offsetWidth}px`;
  indicator.style.transform = `translateX(${activeBtn.offsetLeft}px)`;
}

/* ================= Drawer & Stage Switching ================= */
function setDrawerOpen(open) {
  el('appSidebar').classList.toggle('open', open);
  el('drawerBackdrop').classList.toggle('hidden', !open);
}

function setStage(stageName) {
  state.stage = stageName;
  el('composerStage').classList.toggle('hidden', stageName !== 'composer');
  el('loadingStage').classList.toggle('hidden', stageName !== 'loading');
  el('resultsRoot').classList.toggle('hidden', stageName !== 'results');

  el('floatingDock')?.classList.toggle('hidden', stageName !== 'results');
  el('editInquiryTopBtn')?.classList.toggle('hidden', stageName !== 'results');

  if (stageName === 'composer') {
    el('topbarTitle').textContent = '新建买家需求分析';
    el('topbarElapsedBadge').classList.add('hidden');
    el('topbarSnapshotPill').classList.add('hidden');
    el('forceLiveTopBtn').classList.add('hidden');
  }
}

function switchView(viewKey) {
  if (!state.result) return;
  state.activeView = viewKey;
  if (state.stage !== 'results') setStage('results');

  document.querySelectorAll('.dock-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewKey);
  });
  document.querySelectorAll('.view-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `view-${viewKey}`);
  });

  if (viewKey === 'extract') {
    requestAnimationFrame(updateSegmentIndicator);
  }
  setDrawerOpen(false);
}

/* ================= Friendly Errors ================= */
function clearFriendlyError() {
  const box = el('friendlyErrorBox');
  if (!box) return;
  box.classList.add('hidden');
  box.innerHTML = '';
}

function showFriendlyError({ title, message, actions = [], techDetail = '' }) {
  const box = el('friendlyErrorBox');
  if (!box) return;
  box.classList.remove('hidden');
  const actionsHtml = actions
    .map(
      (act, idx) =>
        `<button type="button" class="btn-glass btn-sm" data-err-action="${idx}">${escapeHtml(act.label)}</button>`,
    )
    .join('');
  const techHtml = techDetail
    ? `<details class="friendly-error-tech"><summary>查看技术详情</summary><pre>${escapeHtml(techDetail)}</pre></details>`
    : '';
  box.innerHTML = `
    <div class="friendly-error-title">${escapeHtml(title)}</div>
    <div>${escapeHtml(message)}</div>
    ${actionsHtml ? `<div class="friendly-error-actions">${actionsHtml}</div>` : ''}
    ${techHtml}
  `;
  actions.forEach((act, idx) => {
    const btn = box.querySelector(`[data-err-action="${idx}"]`);
    if (btn && typeof act.onClick === 'function') btn.addEventListener('click', act.onClick);
  });
}

/* ================= Demo Selectors (Sidebar + Composer 2x2) ================= */
function resetStaleAnalysisState() {
  if (activeStreamController) {
    activeStreamController.abort();
    activeStreamController = null;
  }
  if (activeRecalcController) {
    activeRecalcController.abort();
    activeRecalcController = null;
  }
  if (recalcDebounceTimer) {
    clearTimeout(recalcDebounceTimer);
    recalcDebounceTimer = null;
  }
  recalcSeq += 1;
  state.result = null;
  state.selectedHsCode = null;
  state.paramsModified = false;
  state.modifiedParams.clear();
  state.followUpDrafts = { cn: null, en: null };
  state.quoteUserEdited = false;
  state.latestSystemQuote = null;
  state.lastAnim = { profit: 0, margin: 0, breakEven: 0 };

  const ddBadge = el('badgeNavDd');
  if (ddBadge) {
    ddBadge.textContent = '';
    ddBadge.className = 'nav-badge';
  }
  const extBadge = el('badgeNavExtract');
  if (extBadge) {
    extBadge.textContent = '';
    extBadge.className = 'nav-badge';
  }

  el('contextNoticeWrap')?.classList.add('hidden');
  el('topbarElapsedBadge')?.classList.add('hidden');
  el('topbarSnapshotPill')?.classList.add('hidden');
  el('forceLiveTopBtn')?.classList.add('hidden');
  el('editInquiryTopBtn')?.classList.add('hidden');
  el('forceLiveBtn')?.classList.add('hidden');
  el('floatingDock')?.classList.add('hidden');
}

function selectDemo(demoId, { autoRun = false } = {}) {
  const demo = state.demos.find((d) => d.id === demoId);
  if (!demo) return;
  state.selectedDemoId = demo.id;
  el('inquiryInput').value = demo.inquiryText;
  resetStaleAnalysisState();
  clearFriendlyError();
  renderDemos();
  setDrawerOpen(false);

  const meta = DEMO_META[demo.id];
  showToast(`已切换：${meta ? meta.shortTitle : demo.label}`);

  if (autoRun) {
    runAnalysisStream({ forceLive: false });
  } else {
    setStage('composer');
  }
}

const DELETED_DEMOS_KEY = 'suandeqing_deleted_demos';
function getDeletedDemos() {
  try { return new Set(JSON.parse(localStorage.getItem(DELETED_DEMOS_KEY) || '[]')); } catch { return new Set(); }
}
function setDeletedDemos(set) {
  try { localStorage.setItem(DELETED_DEMOS_KEY, JSON.stringify([...set])); } catch {}
}
function deleteDemo(demoId) {
  const set = getDeletedDemos(); set.add(demoId); setDeletedDemos(set);
  if (state.selectedDemoId === demoId) state.selectedDemoId = null;
  renderDemos(); showToast('案例已删除，可在列表底部恢复');
}
function restoreDemos() {
  setDeletedDemos(new Set()); renderDemos(); showToast('案例已恢复');
}

function renderDemos() {
  const grid = el('demoBar');
  const sidebarList = el('sidebarDemoList');
  grid.innerHTML = '';
  sidebarList.innerHTML = '';

  const deletedDemos = getDeletedDemos();
  for (const demo of state.demos.filter((d) => !deletedDemos.has(d.id))) {
    const meta = DEMO_META[demo.id] || {
      shortTitle: demo.label,
      sub: demo.badge || '内置场景',
      dotCls: 'dot-green',
      chipCls: 'demo-chip-ok',
    };
    const isActive = state.selectedDemoId === demo.id;

    // Composer 2x2 inspiration card
    const card = document.createElement('button');
    card.type = 'button';
    card.className = `demo-card${isActive ? ' active' : ''}`;
    card.dataset.demoId = demo.id;
    card.innerHTML = `
      <div class="demo-card-top">
        <span class="demo-card-title">
          <span class="s-demo-dot ${meta.dotCls}"></span>
          <span>${escapeHtml(meta.shortTitle)}</span>
        </span>
        <span class="demo-chip ${meta.chipCls}">${escapeHtml(demo.badge || '场景')}</span>
        <span class="demo-delete" role="button" aria-label="删除此案例" title="删除此案例">×</span>
      </div>
      <span class="demo-card-sub">${escapeHtml(meta.sub)}</span>
    `;
    card.querySelector('.demo-delete')?.addEventListener('click', (e) => { e.stopPropagation(); deleteDemo(demo.id); });
    card.addEventListener('click', () => selectDemo(demo.id, { autoRun: false }));
    grid.appendChild(card);

    // Sidebar quick demo item
    const sBtn = document.createElement('button');
    sBtn.type = 'button';
    sBtn.className = `s-demo-btn${isActive ? ' active' : ''}`;
    sBtn.dataset.demoId = demo.id;
    sBtn.innerHTML = `
      <span class="s-demo-dot ${meta.dotCls}"></span>
      <span class="s-demo-text">${escapeHtml(meta.shortTitle)}</span>
      <span class="demo-delete s-demo-delete" role="button" aria-label="删除此案例" title="删除此案例">×</span>
    `;
    sBtn.querySelector('.demo-delete')?.addEventListener('click', (e) => { e.stopPropagation(); deleteDemo(demo.id); });
    sBtn.addEventListener('click', () => selectDemo(demo.id, { autoRun: state.stage === 'results' }));
    sidebarList.appendChild(sBtn);
  }
  if (deletedDemos.size > 0) {
    const restore = document.createElement('button');
    restore.type = 'button'; restore.className = 'demo-restore';
    restore.textContent = `恢复已删除案例（${deletedDemos.size}）`;
    restore.addEventListener('click', restoreDemos);
    grid.appendChild(restore);
    const sRestore = restore.cloneNode(true);
    sRestore.addEventListener('click', restoreDemos);
    sidebarList.appendChild(sRestore);
  }
}

/* ================= Health & Initial Load ================= */
async function loadHealthAndDemos() {
  try {
    const [healthRes, demosRes] = await Promise.all([
      fetch('/api/health').then((r) => r.json()),
      fetch('/api/demos').then((r) => r.json()),
    ]);

    state.snapshotsMeta = healthRes.snapshots || null;
    const llmOk = Boolean(healthRes.llmConfigured);
    const zhihuOk = Boolean(healthRes.zhihuConfigured);

    const statusEl = el('sidebarHealthStatus');
    if (llmOk && zhihuOk) {
      statusEl.innerHTML = '<span class="status-dot dot-live"></span><span class="tray-status-text">引擎在线 · 检索就绪</span>';
    } else if (llmOk || zhihuOk) {
      statusEl.innerHTML = '<span class="status-dot dot-warn"></span><span class="tray-status-text">基础计算就绪 · 检索额度受限</span>';
    } else {
      statusEl.innerHTML = '<span class="status-dot dot-warn"></span><span class="tray-status-text">基础计算就绪 · 离线规则模式</span>';
    }

    const snapInfo = el('sidebarSnapshotInfo');
    if (healthRes.snapshots?.available) {
      snapInfo.classList.remove('hidden');
      snapInfo.textContent = `内置快照：${healthRes.snapshots.capturedAt || '已就绪'}`;
    } else {
      snapInfo.classList.add('hidden');
    }

    state.demos = demosRes.demos || [];
    if (state.demos[0] && !el('inquiryInput').value.trim()) {
      state.selectedDemoId = state.demos[0].id;
      el('inquiryInput').value = state.demos[0].inquiryText;
    }
    renderDemos();
  } catch {
    el('sidebarHealthStatus').innerHTML =
      '<span class="status-dot dot-warn"></span><span class="tray-status-text">服务连接异常</span>';
  }
}

/* ================= Progress Stage ================= */
function setProgress(stepKey, message) {
  el('progressMessageText').textContent = message || '';
  const order = ['extracting', 'searching', 'calculating', 'drafting', 'done'];
  const currentIdx = order.indexOf(stepKey);

  document.querySelectorAll('#progressStepper .p-node').forEach((node) => {
    const idx = order.indexOf(node.dataset.step);
    node.classList.remove('active', 'done');
    const circle = node.querySelector('.p-circle');
    if (stepKey === 'done' || idx < currentIdx) {
      node.classList.add('done');
      circle.innerHTML = ICONS.check;
    } else if (idx === currentIdx) {
      node.classList.add('active');
      circle.innerHTML = `<span>${idx + 1}</span>`;
    } else {
      circle.innerHTML = `<span>${idx + 1}</span>`;
    }
  });

  document.querySelectorAll('#progressStepper .p-connector').forEach((conn) => {
    const num = Number(conn.dataset.conn);
    conn.classList.toggle('filled', stepKey === 'done' || currentIdx >= num);
  });
}

/* ================= SVG Donut Chart & Carbon Profit Hero ================= */
function updateDonutChart(profitResult) {
  const col = el('heroDonutCol');
  const expCircle = el('donutExplicit');
  const hidCircle = el('donutHidden');
  const proCircle = el('donutProfit');
  const pctEl = el('donutCenterPct');
  const legDot = el('donutProfitLegendDot');

  if (!profitResult || profitResult.status !== 'calculated') {
    col.classList.add('hidden');
    return;
  }
  col.classList.remove('hidden');

  const base = profitResult.scenarios.base;
  const explicit = Math.max(0, Number(base.explicitCostRmb));
  const hidden = Math.max(0, Number(base.hiddenCostRmb));
  const profit = Number(base.profitRmb);
  const absProfit = Math.abs(profit);
  const total = Math.max(1, explicit + hidden + absProfit);

  const expLen = (explicit / total) * DONUT_CIRCUMFERENCE;
  const hidLen = (hidden / total) * DONUT_CIRCUMFERENCE;
  const proLen = (absProfit / total) * DONUT_CIRCUMFERENCE;

  expCircle.style.strokeDasharray = `${expLen.toFixed(2)} ${DONUT_CIRCUMFERENCE.toFixed(2)}`;
  expCircle.style.strokeDashoffset = '0';

  hidCircle.style.strokeDasharray = `${hidLen.toFixed(2)} ${DONUT_CIRCUMFERENCE.toFixed(2)}`;
  hidCircle.style.strokeDashoffset = `${(-expLen).toFixed(2)}`;

  proCircle.style.strokeDasharray = `${proLen.toFixed(2)} ${DONUT_CIRCUMFERENCE.toFixed(2)}`;
  proCircle.style.strokeDashoffset = `${(-(expLen + hidLen)).toFixed(2)}`;

  const isLoss = profit < 0;
  proCircle.classList.toggle('seg-loss', isLoss);
  proCircle.classList.toggle('seg-profit', !isLoss);
  legDot.classList.toggle('is-loss', isLoss);

  pctEl.textContent = `${profitResult.summary.marginPct}%`;
}

function renderProfitHero(profitResult, animateFlash = false, { isSliderDrag = false } = {}) {
  const card = el('profitVerdictCard');
  const badge = el('profitVerdictBadge');
  const mainRow = el('heroProfitMain');
  const profitEl = el('heroProfitValue');
  const marginEl = el('heroMarginValue');
  const marginWarnEl = el('heroMarginWarning');
  const insufficientEl = el('heroInsufficientMsg');
  const submetricsEl = el('heroSubmetrics');
  const rangeVizEl = el('heroRangeViz');

  card.classList.remove('is-loss', 'is-insufficient', 'is-empty-state');
  updateDonutChart(profitResult);

  if (!profitResult || profitResult.status !== 'calculated') {
    card.classList.add('is-empty-state');
    card.classList.add('is-insufficient');
    const isMissingCountry = profitResult?.missingFields?.includes('destinationCountry');
    badge.className = 'glow-pill gp-warn';
    badge.textContent = isMissingCountry ? '目的国未识别 · 请手动选择' : '信息不足 · 需先追问数量';
    mainRow.classList.add('hidden');
    marginWarnEl?.classList.add('hidden');
    submetricsEl.classList.add('hidden');
    rangeVizEl.innerHTML = '';
    insufficientEl.classList.remove('hidden');
    insufficientEl.textContent =
      profitResult?.message || '缺少订单数量（MOQ），系统禁止自动编造数量，请先发送追问或在下方手动填入数量。';
    return;
  }

  if (marginWarnEl) {
    const warnMsg = profitResult.warnings?.highMarginWarning || '';
    if (warnMsg) {
      marginWarnEl.textContent = `⚠ ${warnMsg}`;
      marginWarnEl.classList.remove('hidden');
    } else {
      marginWarnEl.textContent = '';
      marginWarnEl.classList.add('hidden');
    }
  }

  const { summary, breakdown } = profitResult;
  const isLoss = summary.isLossAtBase;
  if (isLoss) card.classList.add('is-loss');

  badge.className = `glow-pill ${isLoss ? 'gp-danger' : 'gp-ok'}`;
  badge.textContent = isLoss ? '亏损预警 · 建议提价或拒单' : '预计盈利 · 建议核价后接单';

  insufficientEl.classList.add('hidden');
  mainRow.classList.remove('hidden');
  submetricsEl.classList.remove('hidden');

  const animDuration = isSliderDrag ? 110 : 240;
  profitEl.classList.toggle('is-loss', isLoss);
  animateNumber(profitEl, state.lastAnim.profit, Number(summary.profitRmb), formatRmb, animDuration);
  state.lastAnim.profit = Number(summary.profitRmb);

  if (animateFlash && !isSliderDrag) {
    profitEl.classList.remove('flash-glow');
    void profitEl.offsetWidth;
    profitEl.classList.add('flash-glow');
  }

  marginEl.className = `hero-margin-tag tabular-nums ${isLoss ? 'negative' : 'positive'}`;
  animateNumber(
    marginEl,
    state.lastAnim.margin,
    Number(summary.marginPct),
    (v) => `净利率 ${v.toFixed(1)}%`,
    animDuration,
  );
  state.lastAnim.margin = Number(summary.marginPct);

  el('heroRevenue').textContent = formatRmb(summary.revenueRmb);
  animateNumber(
    el('heroBreakEven'),
    state.lastAnim.breakEven,
    Number(summary.breakEvenUnitPriceRmb),
    (v) => `¥${v.toFixed(2)}/件`,
    animDuration,
  );
  state.lastAnim.breakEven = Number(summary.breakEvenUnitPriceRmb);

  el('heroVatLabel').textContent = breakdown.vatIncludedInCost
    ? `${breakdown.vatLabel}（并入成本）`
    : `${breakdown.vatLabel}（单列现金流）`;
  el('heroVat').textContent = formatRmb(summary.importVatCashflowRmb);

  const minP = Number(summary.profitRangeMinRmb);
  const maxP = Number(summary.profitRangeMaxRmb);
  const baseP = Number(summary.profitRmb);
  const span = Math.max(1, maxP - minP);
  const pct = Math.max(6, Math.min(94, ((baseP - minP) / span) * 100));

  const existingKnob = rangeVizEl.querySelector('.range-bar-knob');
  if (existingKnob) {
    const ends = rangeVizEl.querySelectorAll('.range-ends span');
    if (ends.length === 3) {
      ends[0].textContent = `保守 ${formatRmb(minP)}`;
      ends[1].textContent = `基准 ${formatRmb(baseP)}`;
      ends[2].textContent = `乐观 ${formatRmb(maxP)}`;
    }
    existingKnob.style.left = `${pct.toFixed(1)}%`;
  } else {
    rangeVizEl.innerHTML = `
      <div class="range-ends tabular-nums">
        <span>保守 ${formatRmb(minP)}</span>
        <span>基准 ${formatRmb(baseP)}</span>
        <span>乐观 ${formatRmb(maxP)}</span>
      </div>
      <div class="range-bar-rail" role="img" aria-label="保守至乐观利润区间 ${formatRmb(minP)} 到 ${formatRmb(maxP)}">
        <div class="range-bar-knob" style="left:${pct.toFixed(1)}%"></div>
      </div>
    `;
  }
}

/* ================= Due Diligence Rendering ================= */
function renderDueDiligence(dd) {
  if (!dd) return;
  const riskMap = {
    high: { cls: 'sp-danger', text: dd.riskLabel || '交易条款存在需复核红旗' },
    quota_exhausted: { cls: 'sp-warn', text: dd.riskLabel || '今日实时检索额度已用尽，未能完成核验' },
    rate_limited: { cls: 'sp-warn', text: dd.riskLabel || '今日实时检索额度已用尽，未能完成核验' },
    unknown: { cls: 'sp-warn', text: '公开渠道无法确认' },
    partial: { cls: 'sp-warn', text: '已核验部分公开记录（其余无法确认）' },
    verified: { cls: 'sp-ok', text: '已核验到公开记录' },
  };
  const riskInfo = riskMap[dd.riskLevel] || riskMap.unknown;

  for (const id of ['riskLevelPill', 'ddTabRiskPill']) {
    const pill = el(id);
    if (pill) {
      pill.className = `status-pill ${riskInfo.cls}`;
      pill.textContent = riskInfo.text;
    }
  }

  const heroRed = el('heroRedFlagBox');
  if (dd.redFlags && dd.redFlags.length > 0) {
    heroRed.classList.remove('hidden');
    heroRed.textContent = `红旗预警（${dd.redFlags.length} 项）：${dd.redFlags[0]}${dd.redFlags.length > 1 ? ` 等 ${dd.redFlags.length} 项` : ''}`;
  } else {
    heroRed.classList.add('hidden');
  }

  el('heroDdSummary').textContent = dd.summary || '';

  const items = dd.items || [];
  el('heroDdMatrix').innerHTML = items
    .map((item) => {
      const meta = DD_DIM_META[item.key] || { short: item.label, icon: ICONS.building };
      const stCls =
        item.status === 'verified'
          ? 'st-ok'
          : item.status === 'abnormal_found'
            ? 'st-danger'
            : 'st-warn';
      const stIcon =
        item.status === 'verified'
          ? ICONS.check
          : item.status === 'abnormal_found'
            ? ICONS.alert
            : ICONS.dash;
      return `
        <button type="button" class="dd-dim-card ${stCls}" data-dd-key="${escapeHtml(item.key)}" data-dd-dim="${escapeHtml(item.key)}" title="${escapeHtml(item.statusLabel || '')}">
          <span class="dd-dim-status">${stIcon}</span>
          <span class="dd-dim-icon-box">${meta.icon}</span>
          <span class="dd-dim-label">${escapeHtml(meta.short)}</span>
        </button>
      `;
    })
    .join('');

  el('heroDdMatrix').querySelectorAll('.dd-dim-card').forEach((card) => {
    card.addEventListener('click', () => {
      switchView('dd');
      const target = document.querySelector(`[data-dd-card="${card.dataset.ddKey}"]`);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        target.classList.add('highlight-pulse');
        setTimeout(() => target.classList.remove('highlight-pulse'), 1400);
      }
    });
  });

  // Sidebar nav badge
  const navBadge = el('badgeNavDd');
  const verifiedCount = items.filter((i) => i.status === 'verified').length;
  if (dd.riskLevel === 'high') {
    navBadge.className = 'nav-badge b-danger';
    navBadge.textContent = '红旗';
  } else if (verifiedCount > 0) {
    navBadge.className = 'nav-badge b-ok';
    navBadge.textContent = `${verifiedCount}/${items.length}`;
  } else {
    navBadge.className = 'nav-badge b-warn';
    navBadge.textContent = '待复查';
  }

  // View 2 full details
  const redBox = el('redFlagsBox');
  if (dd.redFlags && dd.redFlags.length > 0) {
    redBox.classList.remove('hidden');
    redBox.innerHTML = `<strong>需复核交易红旗提示：</strong><ul>${dd.redFlags
      .map((f) => `<li>${escapeHtml(f)}</li>`)
      .join('')}</ul>`;
  } else {
    redBox.classList.add('hidden');
    redBox.innerHTML = '';
  }

  el('ddSummary').textContent = dd.summary || '';
  el('ddCompanyInput').value = dd.buyerClues?.companyName || '';
  el('ddWebsiteInput').value = dd.buyerClues?.website || '';

  el('ddItemsGrid').innerHTML = items
    .map((item) => {
      const meta = DD_DIM_META[item.key] || { short: item.label, icon: ICONS.building };
      const pillCls =
        item.status === 'verified'
          ? 'sp-ok'
          : item.status === 'abnormal_found'
            ? 'sp-danger'
            : 'sp-muted';
      const badgeText = item.statusLabel || (item.status === 'verified' ? '已核验到公开记录' : '公开渠道无法确认');

      let bodyText = item.value || '';
      if (!item.source_url) {
        const concise = {
          quota_exhausted: '今日实时搜索额度已用尽，次日零点自动恢复。',
          rate_limited: '触发接口频控保护，请稍候重试。',
          missing_key: '当前环境未配置检索密钥，未发起实时检索。',
          missing_entity: '询盘未提供买家公司名称或官网，暂无法检索。',
          no_public_record: '公开渠道未检索到与该主体匹配的记录。',
        };
        bodyText = concise[item.status] || bodyText;
      }

      let sourceChipHtml = '';
      if (item.source_url) {
        let host = item.source_title || '查看公开来源';
        try {
          host = new URL(item.source_url).hostname.replace(/^www\./, '');
        } catch {
          // keep fallback label
        }
        const datePart = item.source_date ? ` · ${escapeHtml(item.source_date)}` : '';
        sourceChipHtml = `
          <a class="dd-source-chip" href="${escapeHtml(item.source_url)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(item.source_title || item.source_url)}">
            <span>${escapeHtml(host)}${datePart}</span>
            <span>↗</span>
          </a>
        `;
      }

      return `
        <div class="dd-ev-card ${item.status === 'abnormal_found' ? 'is-abnormal' : ''}" data-dd-card="${escapeHtml(item.key)}" data-dd-dim="${escapeHtml(item.key)}">
          <div class="dd-ev-head">
            <span class="dd-ev-title"><span class="dd-ev-icon-box">${meta.icon}</span><span>${escapeHtml(item.label)}</span></span>
            <span class="status-pill ${pillCls}">${escapeHtml(badgeText)}</span>
          </div>
          <div class="dd-ev-body">${escapeHtml(bodyText)}</div>
          ${sourceChipHtml}
        </div>
      `;
    })
    .join('');
}

/* ================= Market Background Card (Due Diligence Fallback) ================= */
function buildMarketBackgroundHtml(mb) {
  if (!mb) return '';
  const zhihuHtml = mb.zhihuTip?.available
    ? `<a href="${escapeHtml(mb.zhihuTip.source_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(mb.zhihuTip.title)} ↗</a><div class="subtle-meta" style="margin-top:3px;">${escapeHtml(mb.zhihuTip.author)} · ${escapeHtml(mb.zhihuTip.source_date)}：${escapeHtml(mb.zhihuTip.excerpt)}</div>`
    : `<span class="subtle-meta">${escapeHtml(mb.zhihuTip?.reason || '暂无可验证的知乎原帖')}</span>`;

  return `
    <div class="market-bg-disclaimer">${escapeHtml(mb.disclaimer || '以下为目的国与品类层面的公开背景，不针对该买家主体')}</div>
    <div class="market-bg-grid">
      <div class="market-bg-item">
        <strong>目的国 VAT / 关税口径</strong>
        <div>${escapeHtml(mb.vatAndDutySummary || '')}</div>
      </div>
      <div class="market-bg-item">
        <strong>品类主力 HS 税率区间</strong>
        <div>${escapeHtml(mb.hsRateRange || '')}</div>
      </div>
      <div class="market-bg-item">
        <strong>隐性风险与合规认证提示</strong>
        <div>${escapeHtml(mb.riskAndCompliance || '')}</div>
      </div>
      <div class="market-bg-item">
        <strong>知乎实操避坑参考</strong>
        <div>${zhihuHtml}</div>
      </div>
    </div>
    <div class="market-bg-foot">
      <button type="button" class="action-link" data-jump-profit>前往算账台查看完整成本明细 →</button>
    </div>
  `;
}

function renderMarketBackground(mb, dd) {
  const primaryWrap = el('marketBgPrimaryWrap');
  const secondaryWrap = el('marketBgSecondaryWrap');
  const secondaryContent = el('marketBgSecondaryContent');
  if (!primaryWrap || !secondaryWrap || !secondaryContent) return;

  if (!mb) {
    primaryWrap.classList.add('hidden');
    secondaryWrap.classList.add('hidden');
    return;
  }

  const verifiedCount = (dd?.items || []).filter((i) => i.status === 'verified').length;
  const shouldHighlight = dd?.entityState === 'missing_entity' || verifiedCount === 0;
  const html = buildMarketBackgroundHtml(mb);

  if (shouldHighlight) {
    primaryWrap.innerHTML = html;
    primaryWrap.classList.remove('hidden');
    secondaryWrap.classList.add('hidden');
    secondaryWrap.open = false;
  } else {
    primaryWrap.classList.add('hidden');
    primaryWrap.innerHTML = '';
    secondaryContent.innerHTML = `<div class="market-bg-card" style="margin-bottom:0;">${html}</div>`;
    secondaryWrap.classList.remove('hidden');
    secondaryWrap.open = false;
  }

  document.querySelectorAll('[data-jump-profit]').forEach((btn) => {
    btn.addEventListener('click', () => switchView('profit'));
  });
}

/* ================= FX Reference Rate Inline Banner ================= */
function renderFxInlineBanner() {
  const banner = el('fxRateBanner');
  if (!banner) return;
  const foreign = state.result?.extracted?.foreignTargetPrice;
  if (!foreign) {
    banner.classList.add('hidden');
    banner.innerHTML = '';
    return;
  }
  const rate = state.fxRates[foreign.currency] || DEFAULT_FX_RATES[foreign.currency];
  const converted = (Number(foreign.amount) * Number(rate)).toFixed(2);
  banner.classList.remove('hidden');
  banner.innerHTML = `
    <span>已识别外币目标价 <strong>${escapeHtml(foreign.currency)} ${escapeHtml(foreign.amount)}</strong> · 当前假设参考汇率 <strong>1 ${escapeHtml(foreign.currency)} = ¥${Number(rate).toFixed(2)}</strong>（折合 ¥${converted}，非实时）</span>
    <button type="button" class="inline-link-btn" id="inlineEditFxBtn">修改参考汇率</button>
  `;
  el('inlineEditFxBtn')?.addEventListener('click', openFxDialog);
}

function openFxDialog() {
  el('fxUsdInput').value = Number(state.fxRates.USD).toFixed(2);
  el('fxEurInput').value = Number(state.fxRates.EUR).toFixed(2);
  const dialog = el('fxTaxDialog');
  if (dialog) {
    setDrawerOpen(false);
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }
}

/* ================= Profit Workbench ================= */
function renderHsCandidates(candidates, selectedCode) {
  el('hsCandidatesGrid').innerHTML = (candidates || [])
    .map((c) => {
      const isSelected = c.hsCode === selectedCode;
      return `
        <div class="hs-card ${isSelected ? 'selected' : ''}" role="button" tabindex="0" data-hs="${escapeHtml(c.hsCode)}" data-duty="${(c.dutyRate * 100).toFixed(1)}" title="${escapeHtml(c.note || c.title)}">
          <div class="hs-card-head tabular-nums">
            <span>HS ${escapeHtml(c.hsCode)} · ${(c.dutyRate * 100).toFixed(1)}%</span>
            ${isSelected ? `<span class="hs-check">${ICONS.check}</span>` : ''}
          </div>
          <div class="hs-card-title">${escapeHtml(c.title)}</div>
        </div>
      `;
    })
    .join('');

  el('hsCandidatesGrid').querySelectorAll('.hs-card').forEach((card) => {
    const activate = () => {
      state.selectedHsCode = card.dataset.hs;
      el('paramDutyPct').value = card.dataset.duty;
      markParamModified('paramDutyPct');
      renderHsCandidates(state.result.hsCandidates, state.selectedHsCode);
      recalculateProfit(true);
    };
    card.addEventListener('click', activate);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        activate();
      }
    });
  });
}

function renderProfitResult(profitResult, animateFlash = false, { isSliderDrag = false } = {}) {
  renderProfitHero(profitResult, animateFlash, { isSliderDrag });

  const insufficientBox = el('profitInsufficientBox');
  const assumedBanner = el('assumedCostBanner');
  const kpiGrid = el('kpiGrid');
  const vatNote = el('vatCashflowNote');
  const tableWrap = el('scenariosTableWrap');

  if (assumedBanner) {
    const noticeParts = [];
    if (profitResult?.warnings?.hasAssumedCosts) {
      noticeParts.push(profitResult.warnings.assumedCostNotice || '成本为系统假设，请按实际填写');
    }
    if (profitResult?.warnings?.highMarginWarning) {
      noticeParts.push(profitResult.warnings.highMarginWarning);
    }
    if (noticeParts.length > 0) {
      assumedBanner.textContent = `⚠ ${noticeParts.join('；')}`;
      assumedBanner.classList.remove('hidden');
    } else {
      assumedBanner.textContent = '';
      assumedBanner.classList.add('hidden');
    }
  }

  if (!profitResult || profitResult.status !== 'calculated') {
    insufficientBox.classList.add('hidden');
    insufficientBox.textContent = '';
    kpiGrid.innerHTML = '';
    kpiGrid.dataset.rendered = '';
    vatNote.classList.add('hidden');
    tableWrap.innerHTML = '';
    tableWrap.dataset.rendered = '';
    return;
  }

  insufficientBox.classList.add('hidden');
  vatNote.classList.remove('hidden');
  const { breakdown, summary, scenarios } = profitResult;

  if (kpiGrid.dataset.rendered === '1') {
    el('kpiCifVal').textContent = formatRmb(summary.cifRmb);
    el('kpiCifSub').textContent = `货值 ${formatRmb(breakdown.goodsValueRmb)} + 运保`;
    el('kpiDutyVal').textContent = formatRmb(summary.dutyRmb);
    el('kpiDutySub').textContent = `CIF × ${(profitResult.inputs.dutyRate * 100).toFixed(1)}%`;
    el('kpiTotalVal').textContent = formatRmb(summary.totalCostRmb);
    el('kpiVatLabel').textContent = breakdown.vatLabel;
    el('kpiVatVal').textContent = formatRmb(summary.importVatCashflowRmb);
    el('kpiVatSub').textContent = breakdown.vatIncludedInCost ? '已并入成本' : '单列现金流 · 不计入成本';
  } else {
    kpiGrid.innerHTML = `
      <div class="mini-kpi">
        <div class="mini-kpi-label">CIF 完税基数</div>
        <div class="mini-kpi-val tabular-nums" id="kpiCifVal">${formatRmb(summary.cifRmb)}</div>
        <div class="mini-kpi-sub tabular-nums" id="kpiCifSub">货值 ${formatRmb(breakdown.goodsValueRmb)} + 运保</div>
      </div>
      <div class="mini-kpi">
        <div class="mini-kpi-label">进口关税</div>
        <div class="mini-kpi-val tabular-nums" id="kpiDutyVal">${formatRmb(summary.dutyRmb)}</div>
        <div class="mini-kpi-sub tabular-nums" id="kpiDutySub">CIF × ${(profitResult.inputs.dutyRate * 100).toFixed(1)}%</div>
      </div>
      <div class="mini-kpi">
        <div class="mini-kpi-label">基准总成本</div>
        <div class="mini-kpi-val tabular-nums" id="kpiTotalVal">${formatRmb(summary.totalCostRmb)}</div>
        <div class="mini-kpi-sub">含合规认证与隐性损耗</div>
      </div>
      <div class="mini-kpi">
        <div class="mini-kpi-label" id="kpiVatLabel">${escapeHtml(breakdown.vatLabel)}</div>
        <div class="mini-kpi-val tabular-nums" id="kpiVatVal">${formatRmb(summary.importVatCashflowRmb)}</div>
        <div class="mini-kpi-sub" id="kpiVatSub">${breakdown.vatIncludedInCost ? '已并入成本' : '单列现金流 · 不计入成本'}</div>
      </div>
    `;
    kpiGrid.dataset.rendered = '1';
  }

  vatNote.textContent = `税制口径说明（${profitResult.countryName}）：${breakdown.vatNote}`;

  const rows = [scenarios.conservative, scenarios.base, scenarios.optimistic];
  if (tableWrap.dataset.rendered === '1') {
    rows.forEach((r, i) => {
      const tr = tableWrap.querySelector(`tr[data-sc-idx="${i}"]`);
      if (!tr) return;
      const tds = tr.querySelectorAll('td');
      const pCls = r.profitRmb < 0 ? 'val-loss' : 'val-profit';
      tds[1].innerHTML = `${(r.returnRate * 100).toFixed(1)}%<span class="cell-sub">${formatRmb(r.returnLossRmb)}</span>`;
      tds[2].innerHTML = `${(r.fxLossRate * 100).toFixed(1)}%<span class="cell-sub">${formatRmb(r.fxLossRmb)}</span>`;
      tds[3].textContent = formatRmb(r.customsMiscRmb);
      tds[4].textContent = formatRmb(r.explicitCostRmb);
      tds[5].textContent = formatRmb(r.hiddenCostRmb);
      tds[6].textContent = formatRmb(r.totalCostRmb);
      tds[7].className = pCls;
      tds[7].textContent = formatRmb(r.profitRmb);
      tds[8].className = pCls;
      tds[8].textContent = `${r.marginPct}%`;
    });
  } else {
    tableWrap.innerHTML = `
      <table class="finance-table tabular-nums">
        <thead>
          <tr>
            <th>档位</th>
            <th>退货损耗</th>
            <th>汇损</th>
            <th>查验杂费</th>
            <th>显性成本</th>
            <th>隐性成本</th>
            <th>总成本</th>
            <th>净利润</th>
            <th>净利率</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map((r, i) => {
              const pCls = r.profitRmb < 0 ? 'val-loss' : 'val-profit';
              return `
                <tr class="${i === 1 ? 'row-base' : ''}" data-sc-idx="${i}">
                  <td><strong>${escapeHtml(r.label)}</strong></td>
                  <td>${(r.returnRate * 100).toFixed(1)}%<span class="cell-sub">${formatRmb(r.returnLossRmb)}</span></td>
                  <td>${(r.fxLossRate * 100).toFixed(1)}%<span class="cell-sub">${formatRmb(r.fxLossRmb)}</span></td>
                  <td>${formatRmb(r.customsMiscRmb)}</td>
                  <td>${formatRmb(r.explicitCostRmb)}</td>
                  <td>${formatRmb(r.hiddenCostRmb)}</td>
                  <td>${formatRmb(r.totalCostRmb)}</td>
                  <td class="${pCls}">${formatRmb(r.profitRmb)}</td>
                  <td class="${pCls}">${r.marginPct}%</td>
                </tr>
              `;
            })
            .join('')}
        </tbody>
      </table>
    `;
    tableWrap.dataset.rendered = '1';
  }
}

function updateModifiedCounter() {
  const elCounter = el('modifiedCounter');
  if (!elCounter) return;
  const n = state.modifiedParams.size;
  elCounter.textContent = n > 0 ? `已手动修改 ${n} 项参数` : '调整任意参数即刻纯函数重算';
}

function markParamModified(paramId) {
  const cfg = PARAM_TAG_MAP[paramId];
  if (!cfg) return;
  state.modifiedParams.add(paramId);
  const tagEl = el(cfg.tagId);
  if (tagEl) {
    tagEl.textContent = '已修改';
    tagEl.classList.add('is-modified');
    tagEl.title = `用户已手动修改（原来源：${cfg.sourceHint}）`;
  }
  updateModifiedCounter();
}

function populateParameterInputs(params) {
  if (!params) return;
  state.modifiedParams.clear();
  const countrySel = el('countrySelect');
  countrySel.value = params.countryCode || '';
  countrySel.classList.toggle('needs-selection', !params.countryCode);
  el('paramQty').value = params.quantity ?? '';
  el('paramFactoryCost').value = params.unitFactoryCostRmb ?? 18;
  el('paramFreight').value = params.freightTotalRmb ?? 6500;
  el('paramInsurance').value = params.insuranceTotalRmb ?? 300;
  el('paramTargetPrice').value = params.targetUnitPriceRmb ?? 32;
  el('paramDutyPct').value = ((params.dutyRate ?? 0.04) * 100).toFixed(1);
  el('paramCompliance').value = params.complianceCostRmb ?? 3500;
  el('paramCustomsMisc').value = params.customsMiscBaseRmb ?? 2500;
  el('paramFxLossPct').value = ((params.fxLossRate ?? 0.015) * 100).toFixed(1);
  const retPct = ((params.returnRate ?? 0.03) * 100).toFixed(1);
  el('paramReturnSlider').value = retPct;
  el('returnRateVal').textContent = `${retPct}%`;
  updateSliderFill();
  el('paramVatAsCost').checked = Boolean(params.vatAsCost);

  const tags = params.assumptionTags || {};
  const setTag = (paramId, isUserInput, customLabel = null) => {
    const cfg = PARAM_TAG_MAP[paramId];
    if (!cfg) return;
    const tagEl = el(cfg.tagId);
    if (!tagEl) return;
    tagEl.classList.remove('is-modified');
    tagEl.textContent = customLabel || (isUserInput ? '用户输入' : cfg.defaultLabel);
    tagEl.title = `来源：${isUserInput ? '从询盘原文提取' : cfg.sourceHint}`;
  };

  setTag('paramQty', Boolean(params.quantity), params.quantity ? '已提取' : '缺失');
  setTag('paramFactoryCost', tags.unitFactoryCostRmb === 'user_input');
  setTag('paramFreight', tags.freightTotalRmb === 'user_input');
  setTag('paramInsurance', tags.insuranceTotalRmb === 'user_input');
  setTag('paramTargetPrice', tags.targetUnitPriceRmb === 'user_input');
  setTag('paramDutyPct', tags.dutyRate === 'user_input', tags.dutyRate === 'user_input' ? '用户输入' : '官方税率');
  setTag('paramCompliance', false);
  setTag('paramCustomsMisc', false);
  setTag('paramFxLossPct', false);
  setTag('paramReturnSlider', false);
  updateModifiedCounter();
}

function scheduleRecalculate(fromUserAdjustment = true, delayMs = 120) {
  if (recalcDebounceTimer) clearTimeout(recalcDebounceTimer);
  recalcDebounceTimer = setTimeout(() => {
    recalcDebounceTimer = null;
    recalculateProfit(fromUserAdjustment, { isSliderDrag: true });
  }, delayMs);
}

async function recalculateProfit(
  fromUserAdjustment = false,
  { useForeignTargetPrice = false, isSliderDrag = false } = {},
) {
  if (!state.result) return;
  const seq = ++recalcSeq;
  if (activeRecalcController) {
    activeRecalcController.abort();
  }
  const controller = new AbortController();
  activeRecalcController = controller;

  if (fromUserAdjustment) {
    state.paramsModified = true;
  }

  const qtyRaw = el('paramQty').value.trim();
  const foreignTargetPrice = state.result.extracted?.foreignTargetPrice || null;
  const factoryAssumed =
    state.result.defaultParams?.assumptionTags?.unitFactoryCostRmb !== 'user_input' &&
    !state.modifiedParams.has('paramFactoryCost');
  const freightAssumed =
    state.result.defaultParams?.assumptionTags?.freightTotalRmb !== 'user_input' &&
    !state.modifiedParams.has('paramFreight');
  const params = {
    countryCode: el('countrySelect').value || null,
    hasAssumedCosts: factoryAssumed || freightAssumed,
    quantity: qtyRaw === '' ? null : Number(qtyRaw),
    unitFactoryCostRmb: Number(el('paramFactoryCost').value),
    freightTotalRmb: Number(el('paramFreight').value),
    insuranceTotalRmb: Number(el('paramInsurance').value),
    targetUnitPriceRmb: Number(el('paramTargetPrice').value),
    dutyRate: Number(el('paramDutyPct').value) / 100,
    complianceCostRmb: Number(el('paramCompliance').value),
    customsMiscBaseRmb: Number(el('paramCustomsMisc').value),
    fxLossRate: Number(el('paramFxLossPct').value) / 100,
    returnRate: Number(el('paramReturnSlider').value) / 100,
    vatAsCost: el('paramVatAsCost').checked,
    fxRates: state.fxRates,
  };

  try {
    const res = await fetch('/api/recalculate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        params,
        fxRates: state.fxRates,
        foreignTargetPrice,
        useForeignTargetPrice,
        categoryKey: state.result.extracted?.categoryKey || 'general_creative',
        extracted: state.result.extracted || null,
        dueDiligence: state.result.dueDiligence || null,
      }),
    }).then((r) => r.json());

    if (seq !== recalcSeq || !state.result || controller.signal.aborted) return;

    if (res.ok) {
      state.result.profitResult = res.profitResult;
      state.result.hsCandidates = res.hsCandidates;
      if (useForeignTargetPrice && res.profitResult?.inputs?.targetUnitPriceRmb) {
        el('paramTargetPrice').value = res.profitResult.inputs.targetUnitPriceRmb;
      }
      if (res.quoteAndDfm) {
        state.latestSystemQuote = res.quoteAndDfm;
        if (state.quoteUserEdited) {
          el('quoteStaleNotice').classList.remove('hidden');
        } else {
          state.result.quoteAndDfm = res.quoteAndDfm;
          el('quoteCnPreview').value = res.quoteAndDfm.cnSummary || '';
          el('quoteEnPreview').value = res.quoteAndDfm.enEmailDraft || '';
          el('quoteStaleNotice').classList.add('hidden');
        }
      }
      renderFxInlineBanner();
      renderProfitResult(res.profitResult, fromUserAdjustment, { isSliderDrag });
      renderHiddenCostProvenance(state.result.hiddenCostProvenance, res.profitResult);
    }
  } catch (err) {
    if (err?.name === 'AbortError') return;
  } finally {
    if (activeRecalcController === controller) {
      activeRecalcController = null;
    }
  }
}

/* ================= Context Collapsible Notice Bar ================= */
function renderContextNotice(data) {
  const wrap = el('contextNoticeWrap');
  const chipsEl = el('noticeChips');
  const detailsEl = el('contextNoticeDetails');
  const toggleBtn = el('noticeToggleBtn');

  const chips = [];
  const detailLines = [];

  if (data.demoMeta?.usedSnapshot) {
    chips.push(`<span class="n-chip n-chip-info">真实快照 · ${escapeHtml(data.demoMeta.snapshotCapturedAt)}</span>`);
    detailLines.push(
      `<div><strong>快照保护：</strong>内置 Demo 默认加载真实抓取快照（抓取于 ${escapeHtml(
        data.demoMeta.snapshotCapturedAt,
      )}）以保护每日搜索额度；可点击右上角「重新实时检索」刷新。</div>`,
    );
  }

  if (data.demoMeta?.isFictionalDemo) {
    chips.push('<span class="n-chip n-chip-warn">虚构红旗样本</span>');
    detailLines.push(`<div><strong>演示声明：</strong>${escapeHtml(data.demoMeta.fictionalNote)}</div>`);
  } else if (data.demoMeta?.isSimulatedInquiry && data.demoMeta?.simulatedNote) {
    chips.push('<span class="n-chip n-chip-info">模拟询盘场景</span>');
    detailLines.push(`<div><strong>模拟声明：</strong>${escapeHtml(data.demoMeta.simulatedNote)}</div>`);
  }

  const zMode = data.capabilities?.zhihuMode;
  const llmDegraded = data.capabilities?.llmMode === 'degraded';
  if (!['live', 'snapshot'].includes(zMode) || llmDegraded) {
    const shortWarn =
      zMode === 'quota_exhausted'
        ? '今日实时额度已用尽 · 算账与快照照常可用'
        : zMode === 'rate_limited'
          ? '检索短时频控 · 算账照常可用'
          : '部分外部接口降级 · 确定性利润引擎照常可用';
    chips.push(`<span class="n-chip n-chip-warn">${escapeHtml(shortWarn)}</span>`);
    detailLines.push(
      `<div><strong>降级影响：</strong>${escapeHtml(data.capabilities.zhihuMessage)}（确定性财务公式与本地规则解析照常运行，绝不伪造来源或编造数量）。</div>`,
    );
    detailLines.push(
      `<details class="friendly-error-tech"><summary>技术状态详情</summary><pre>${escapeHtml(
        `${data.capabilities.llmLabel} | ${data.capabilities.zhihuMessage}`,
      )}</pre></details>`,
    );
  }

  if (chips.length === 0) {
    wrap.classList.add('hidden');
    return;
  }

  wrap.classList.remove('hidden');
  chipsEl.innerHTML = chips.join('');
  detailsEl.innerHTML = detailLines.join('');
  detailsEl.classList.add('hidden');
  toggleBtn.setAttribute('aria-expanded', 'false');
}

/* ================= Render Complete Result ================= */
function renderFollowUpBox() {
  if (!state.result?.followUp) return;
  const isEn = state.activeFollowUpTab === 'followup-en';
  const custom = isEn ? state.followUpDrafts.en : state.followUpDrafts.cn;
  el('followUpPreview').value =
    custom !== null ? custom : isEn ? state.result.followUp.enText || '' : state.result.followUp.cnText || '';
}

function renderHiddenCostProvenance(items, profitResult = null) {
  const wrap = el('hiddenCostProvenanceWrap');
  if (!items || items.length === 0) {
    wrap.innerHTML = `<div class="empty-state-box">${ICONS.emptyDoc}<span>暂无隐性成本溯源记录。</span></div>`;
    return;
  }
  const base = profitResult?.status === 'calculated' ? profitResult.scenarios?.base : null;
  const amountByKey = {
    return_loss: base ? formatRmb(base.returnLossRmb) : '3%–6%',
    fx_loss: base ? formatRmb(base.fxLossRmb) : '1.5%–2%',
    customs_misc: base ? formatRmb(base.customsMiscRmb) : '¥2,500 起',
  };
  wrap.innerHTML = `
    <div class="prov-compact-list">
      ${items
        .map(
          (item) => `
        <div class="prov-compact-row">
          <div class="prov-compact-left">
            <strong>${escapeHtml(item.label)}</strong>
            <div class="prov-compact-basis" title="${escapeHtml(item.basis)}">${escapeHtml(item.basis)}</div>
          </div>
          <div class="prov-compact-right tabular-nums">
            <span>${escapeHtml(amountByKey[item.key] || '区间参考')}</span>
            ${
              item.source_url
                ? `<a href="${escapeHtml(item.source_url)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(item.source_title)}">来源↗</a>`
                : ''
            }
          </div>
        </div>
      `,
        )
        .join('')}
    </div>
  `;
}

function renderResult(data) {
  state.result = data;
  state.selectedHsCode = data.selectedHsCode;
  state.paramsModified = false;
  state.followUpDrafts = { cn: null, en: null };
  state.quoteUserEdited = false;
  state.latestSystemQuote = data.quoteAndDfm || null;
  state.lastAnim = { profit: 0, margin: 0, breakEven: 0 };

  // Reset in-place render flags on fresh result
  if (el('kpiGrid')) el('kpiGrid').dataset.rendered = '';
  if (el('scenariosTableWrap')) el('scenariosTableWrap').dataset.rendered = '';

  if (data.demoMeta?.id) { state.selectedDemoId = data.demoMeta.id; renderDemos(); }
  // Update topbar context
  const meta = data.demoMeta?.id ? DEMO_META[data.demoMeta.id] : null;
  el('topbarTitle').textContent = meta ? meta.shortTitle : data.extracted?.productName || '买家需求分析';
  const elapsedSec = (Math.max(100, Number(data.elapsedMs || 0)) / 1000).toFixed(1);
  const elapsedBadge = el('topbarElapsedBadge');
  elapsedBadge.textContent = `✓ ${elapsedSec}s`;
  elapsedBadge.classList.remove('hidden');

  const snapPill = el('topbarSnapshotPill');
  if (data.demoMeta?.usedSnapshot) {
    snapPill.textContent = `真实快照 · ${data.demoMeta.snapshotCapturedAt}`;
    snapPill.classList.remove('hidden');
  } else {
    snapPill.classList.add('hidden');
  }

  const showForce = Boolean(data.demoMeta?.usedSnapshot || data.demoMeta);
  el('forceLiveTopBtn').classList.toggle('hidden', !showForce);
  el('forceLiveBtn').classList.toggle('hidden', !Boolean(data.demoMeta?.usedSnapshot));

  el('quoteStaleNotice').classList.add('hidden');
  renderContextNotice(data);

  // Freshness note on hero dark card
  const zMode = data.capabilities?.zhihuMode;
  const freshEl = el('heroDataFreshness');
  if (data.demoMeta?.usedSnapshot && data.demoMeta?.snapshotCapturedAt) {
    freshEl.textContent = `快照 ${data.demoMeta.snapshotCapturedAt} · 税率 ${TAX_EDITION}`;
  } else if (zMode === 'live') {
    freshEl.textContent = `实时检索 · 税率 ${TAX_EDITION}`;
  } else {
    freshEl.textContent = `公式与规则运行 · 税率 ${TAX_EDITION}`;
  }

  // View 3: Extraction & Follow-up
  const llmPill = el('llmModePill');
  llmPill.className = `status-pill ${data.capabilities?.llmMode === 'live' ? 'sp-ok' : 'sp-warn'}`;
  llmPill.textContent = data.capabilities?.llmMode === 'live' ? '模型在线解析' : '规则降级解析';

  const ext = data.extracted || {};
  const fields = [
    ['产品名称', ext.productName || '未识别'],
    ['材质工艺', ext.material || '未提及（需追问）'],
    ['尺寸规格', ext.specs || '未提及（需追问）'],
    ['数量 MOQ', ext.quantity ? `${ext.quantity} 件` : '缺失（禁止编造）'],
    ['目的国', ext.destinationCountry || '未识别（请手动选择）'],
    ['贸易术语', ext.incoterms || '未提及（需追问）'],
    ['目标单价', ext.targetUnitPriceRmb ? `¥${ext.targetUnitPriceRmb}` : '未提及'],
    ['买家公司', ext.buyerClues?.companyName || '缺失'],
    ['买家官网', ext.buyerClues?.website || '缺失'],
  ];
  el('extractedGrid').innerHTML = fields
    .map(([k, v]) => `<div class="kv-card"><div class="kv-k">${escapeHtml(k)}</div><div class="kv-v">${escapeHtml(v)}</div></div>`)
    .join('');

  const missing = data.missingFields || [];
  const badgeExt = el('badgeNavExtract');
  if (missing.length > 0) {
    const hasBlocking = missing.some((m) => m.severity === 'blocking');
    badgeExt.className = `nav-badge ${hasBlocking ? 'b-danger' : 'b-warn'}`;
    badgeExt.textContent = `缺 ${missing.length} 项`;
  } else {
    badgeExt.className = 'nav-badge b-ok';
    badgeExt.textContent = '完整';
  }

  el('missingList').innerHTML = missing.length
    ? missing
        .map(
          (m) =>
            `<div class="missing-row ${m.severity === 'blocking' ? 'blocking' : ''}"><strong>${escapeHtml(
              m.label,
            )}</strong>：${escapeHtml(m.reason)}</div>`,
        )
        .join('')
    : '<span class="status-pill sp-ok">核心报价与背调字段基本完整</span>';

  renderFollowUpBox();
  renderDueDiligence(data.dueDiligence);
  renderMarketBackground(data.marketBackground, data.dueDiligence);
  renderHsCandidates(data.hsCandidates, state.selectedHsCode);
  populateParameterInputs(data.defaultParams);
  renderFxInlineBanner();
  renderProfitResult(data.profitResult, false);
  renderHiddenCostProvenance(data.hiddenCostProvenance, data.profitResult);

  // Dynamic Zhihu scene heading & compact evidence feed
  const countryShort = (data.profitResult?.countryName || data.marketBackground?.countryName || '目的国')
    .replace(/（.*?）/g, '')
    .trim();
  const productShort = data.extracted?.productName || '当前品类';
  const zhihuHeadingEl = el('zhihuDynamicTitle');
  if (zhihuHeadingEl) {
    zhihuHeadingEl.textContent = `针对「${countryShort} · ${productShort}」的社区避坑提示`;
  }

  const zhihuPill = el('zhihuModePill');
  zhihuPill.className = `status-pill ${zMode === 'live' || zMode === 'snapshot' ? 'sp-ok' : 'sp-warn'}`;
  zhihuPill.textContent =
    zMode === 'snapshot'
      ? `快照 · ${data.demoMeta?.snapshotCapturedAt || ''}`
      : zMode === 'live'
        ? '实时检索'
        : zMode === 'quota_exhausted'
          ? '今日额度已用尽'
          : '降级模式';
  el('zhihuNotice').textContent = data.capabilities?.zhihuMessage || '';

  el('zhihuCardsGrid').innerHTML = (data.zhihuEvidenceCards || []).length
    ? data.zhihuEvidenceCards
        .map(
          (c) => `
      <a class="zhihu-post-card" href="${escapeHtml(c.source_url)}" target="_blank" rel="noopener noreferrer">
        <div class="zhihu-post-title">${escapeHtml(c.title)}</div>
        <div class="zhihu-post-meta">${escapeHtml(c.author)} · ${escapeHtml(c.source_date)} · 赞同 ${c.voteUpCount}</div>
        <div class="zhihu-post-quote">${escapeHtml(c.excerpt)}</div>
      </a>`,
        )
        .join('')
    : `<div class="empty-state-box">${ICONS.emptyDoc}<span>当前暂无可验证的知乎社区原帖链接（额度重置或配置密钥后自动展示真实外贸避坑实录）。</span></div>`;

  el('officialCitationsList').innerHTML = (data.officialCitations || []).length
    ? data.officialCitations
        .map(
          (c) => `
      <a class="zhihu-post-card" href="${escapeHtml(c.source_url)}" target="_blank" rel="noopener noreferrer">
        <div class="zhihu-post-title">${escapeHtml(c.source_title)}</div>
        <div class="zhihu-post-meta">${escapeHtml(c.source_date)}</div>
        <div class="zhihu-post-quote">${escapeHtml(c.value)}</div>
      </a>`,
        )
        .join('')
    : `<div class="empty-state-box">${ICONS.emptyDoc}<span>当前采用内置德国 / 荷兰 / 新马官方税率口径基准表（${TAX_EDITION}）。</span></div>`;

  const zhidaBox = el('zhidaBox');
  if (data.zhidaSupplement?.content) {
    zhidaBox.classList.remove('hidden');
    zhidaBox.innerHTML = `<strong>${escapeHtml(data.zhidaSupplement.note)}：</strong><div style="margin-top:4px;">${escapeHtml(
      data.zhidaSupplement.content,
    )}</div>`;
  } else {
    zhidaBox.classList.add('hidden');
    zhidaBox.innerHTML = '';
  }

  // View 4: Quote & DFM (editable textareas + dynamic DFM badge)
  el('quoteReadOnlyNotice').textContent = data.quoteAndDfm?.readOnlyNotice || '';
  el('quoteCnPreview').value = data.quoteAndDfm?.cnSummary || '';
  el('quoteEnPreview').value = data.quoteAndDfm?.enEmailDraft || '';
  const dfmPill = el('dfmSourcePill');
  if (dfmPill) {
    const isDynamic = data.quoteAndDfm?.dfmSource === 'dynamic';
    dfmPill.className = `status-pill ${isDynamic ? 'sp-ok' : 'sp-muted'}`;
    dfmPill.textContent = isDynamic ? '按当前商品动态生成' : '品类默认参考';
  }
  el('dfmTipsList').innerHTML = (data.quoteAndDfm?.dfmTips || [])
    .map(
      (tip, i) => `
      <div class="dfm-card">
        <span class="dfm-num">${i + 1}</span>
        <div>${escapeHtml(tip)}</div>
      </div>`,
    )
    .join('');

  setStage('results');
  switchView('profit');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ================= SSE Stream Runner ================= */
async function runAnalysisStream({ forceLive = false } = {}) {
  clearFriendlyError();
  const inquiryText = el('inquiryInput').value.trim();
  if (!inquiryText) {
    setStage('composer');
    showFriendlyError({
      title: '请先输入买家询盘内容',
      message: '你可以直接粘贴英文/中文询盘，或点击下方按钮一键体验内置典型案例。',
      actions: state.demos[0]
        ? [
            {
              label: '填入案例 1 试试',
              onClick: () => selectDemo(state.demos[0].id, { autoRun: false }),
            },
          ]
        : [],
    });
    return;
  }

  if (inquiryText.length > MAX_INQUIRY_CHARS) {
    setStage('composer');
    showFriendlyError({
      title: '询盘文本过长，建议精简后再测算',
      message: `当前输入 ${inquiryText.length} 字，超过单次建议上限 ${MAX_INQUIRY_CHARS} 字。建议保留核心产品、数量、报价与买家公司信息。`,
      actions: [
        {
          label: `自动保留前 ${MAX_INQUIRY_CHARS} 字`,
          onClick: () => {
            el('inquiryInput').value = inquiryText.slice(0, MAX_INQUIRY_CHARS);
            clearFriendlyError();
          },
        },
      ],
    });
    return;
  }

  if (activeStreamController) {
    activeStreamController.abort();
  }
  const controller = new AbortController();
  activeStreamController = controller;

  const btn = el('analyzeBtn');
  btn.disabled = true;
  setStage('loading');
  setProgress('extracting', forceLive ? '正在重新实时检索并分析…' : '正在连接分析流…');

  try {
    const response = await fetch('/api/analyze/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        inquiryText,
        fastMode: el('fastModeToggle').checked,
        forceLive,
        fxRates: state.fxRates,
        byok: loadByok(),
      }),
    });

    if (!response.ok || !response.body) {
      throw new Error(`HTTP ${response.status}`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done || controller.signal.aborted) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() || '';

      for (const block of blocks) {
        if (controller.signal.aborted) break;
        let eventName = 'message';
        let dataLine = '';
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) eventName = line.slice(6).trim();
          if (line.startsWith('data:')) dataLine += line.slice(5).trim();
        }
        if (!dataLine) continue;
        const parsed = JSON.parse(dataLine);
        if (eventName === 'progress') {
          setProgress(parsed.step, parsed.label);
        } else if (eventName === 'result') {
          setProgress('done', `测算完成（耗时 ${parsed.elapsedMs} ms）`);
          renderResult(parsed);
        }
      }
    }
  } catch (err) {
    if (err?.name === 'AbortError' || controller.signal.aborted) {
      return;
    }
    setStage('composer');
    const rawMsg = String(err?.message || '未知网络错误');
    const isTimeout = /timeout|abort/i.test(rawMsg);
    const isNetwork = /failed to fetch|network/i.test(rawMsg);
    showFriendlyError({
      title: isTimeout ? '分析响应超时' : isNetwork ? '网络连接已断开' : '本次分析未能完成',
      message: isTimeout
        ? '当前模型或外部检索响应较慢，建议点击「重试分析」，或开启「极速背调模式」缩短等待。'
        : isNetwork
          ? '请检查网络连接后点击「重试分析」。'
          : '服务暂时遇到波动，请重试或切换内置 Demo 体验。',
      actions: [
        { label: '重试分析', onClick: () => runAnalysisStream({ forceLive }) },
        ...(state.demos[0]
          ? [{ label: '切换内置案例 1', onClick: () => selectDemo(state.demos[0].id, { autoRun: false }) }]
          : []),
      ],
      techDetail: rawMsg,
    });
  } finally {
    if (activeStreamController === controller) {
      activeStreamController = null;
      btn.disabled = false;
    }
  }
}

async function recheckDueDiligence() {
  const companyName = el('ddCompanyInput').value.trim();
  const website = el('ddWebsiteInput').value.trim();
  const btn = el('recheckDdBtn');
  btn.disabled = true;
  const orig = btn.textContent;
  btn.textContent = '复查中…';
  try {
    const res = await fetch('/api/due-diligence', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        companyName,
        website,
        emailDomain: state.result?.extracted?.buyerClues?.emailDomain || '',
        paymentFlags: state.result?.extracted?.paymentFlags || [],
        fastMode: el('fastModeToggle').checked,
      }),
    }).then((r) => r.json());

    if (res.ok && res.dueDiligence) {
      if (state.result) state.result.dueDiligence = res.dueDiligence;
      renderDueDiligence(res.dueDiligence);
      renderMarketBackground(state.result?.marketBackground, res.dueDiligence);
      showToast('买家背调已更新');
    }
  } finally {
    btn.disabled = false;
    btn.textContent = orig;
  }
}

/* ================= Event Bindings ================= */
el('analyzeBtn').addEventListener('click', () => runAnalysisStream({ forceLive: false }));
el('forceLiveBtn').addEventListener('click', () => runAnalysisStream({ forceLive: true }));
el('forceLiveTopBtn').addEventListener('click', () => runAnalysisStream({ forceLive: true }));
el('newInquiryBtn').addEventListener('click', () => {
  setStage('composer');
  setDrawerOpen(false);
  el('inquiryInput').focus();
});
el('editInquiryTopBtn').addEventListener('click', () => {
  setStage('composer');
  el('inquiryInput').focus();
});

el('openDrawerBtn').addEventListener('click', () => setDrawerOpen(true));
el('closeDrawerBtn').addEventListener('click', () => setDrawerOpen(false));
el('drawerBackdrop').addEventListener('click', () => setDrawerOpen(false));

el('recheckDdBtn').addEventListener('click', recheckDueDiligence);
el('jumpToDdBtn').addEventListener('click', () => switchView('dd'));
el('jumpToProfitBtn').addEventListener('click', () => switchView('profit'));

el('noticeToggleBtn').addEventListener('click', () => {
  const details = el('contextNoticeDetails');
  const expanded = details.classList.toggle('hidden') === false;
  el('noticeToggleBtn').setAttribute('aria-expanded', expanded ? 'true' : 'false');
});

document.querySelectorAll('.dock-item').forEach((btn) => {
  btn.addEventListener('click', () => switchView(btn.dataset.view));
});

document.querySelectorAll('#followUpSegment .segment-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#followUpSegment .segment-btn').forEach((b) => {
      const isAct = b === btn;
      b.classList.toggle('active', isAct);
      b.setAttribute('aria-selected', isAct ? 'true' : 'false');
    });
    state.activeFollowUpTab = btn.dataset.tab;
    renderFollowUpBox();
    updateSegmentIndicator();
  });
});

window.addEventListener('resize', () => {
  if (state.activeView === 'extract') updateSegmentIndicator();
});

el('followUpPreview')?.addEventListener('input', () => {
  if (state.activeFollowUpTab === 'followup-en') {
    state.followUpDrafts.en = el('followUpPreview').value;
  } else {
    state.followUpDrafts.cn = el('followUpPreview').value;
  }
});

el('resetFollowUpBtn')?.addEventListener('click', () => {
  state.followUpDrafts = { cn: null, en: null };
  renderFollowUpBox();
  showToast('已恢复系统生成的追问内容');
});

el('copyFollowUpCn').addEventListener('click', (e) => {
  const txt = state.followUpDrafts.cn !== null ? state.followUpDrafts.cn : state.result?.followUp?.cnText;
  copyText(txt, e.currentTarget, '已复制中文追问清单');
});
el('copyFollowUpEn').addEventListener('click', (e) => {
  const txt = state.followUpDrafts.en !== null ? state.followUpDrafts.en : state.result?.followUp?.enText;
  copyText(txt, e.currentTarget, '已复制英文追问邮件');
});

['quoteCnPreview', 'quoteEnPreview'].forEach((id) => {
  el(id)?.addEventListener('input', () => {
    state.quoteUserEdited = true;
  });
});

el('resetQuoteBtn')?.addEventListener('click', () => {
  const src = state.latestSystemQuote || state.result?.quoteAndDfm;
  if (!src) return;
  state.quoteUserEdited = false;
  el('quoteCnPreview').value = src.cnSummary || '';
  el('quoteEnPreview').value = src.enEmailDraft || '';
  el('quoteStaleNotice').classList.add('hidden');
  showToast('已恢复系统生成的报价草稿');
});

el('applyLatestQuoteBtn')?.addEventListener('click', () => {
  const src = state.latestSystemQuote || state.result?.quoteAndDfm;
  if (!src) return;
  state.quoteUserEdited = false;
  state.result.quoteAndDfm = src;
  el('quoteCnPreview').value = src.cnSummary || '';
  el('quoteEnPreview').value = src.enEmailDraft || '';
  el('quoteStaleNotice').classList.add('hidden');
  showToast('已用最新测算更新报价草稿');
});

el('copyQuoteCn').addEventListener('click', (e) =>
  copyText(el('quoteCnPreview').value, e.currentTarget, '已复制中文报价说明'),
);
el('copyQuoteEn').addEventListener('click', (e) =>
  copyText(el('quoteEnPreview').value, e.currentTarget, '已复制英文报价草稿'),
);

el('inquiryInput').addEventListener('input', () => {
  const val = el('inquiryInput').value.trim();
  const matched = state.demos.find((d) => d.inquiryText.trim() === val);
  const nextId = matched ? matched.id : null;
  el('forceLiveBtn').classList.toggle('hidden', !nextId);
  if (nextId !== state.selectedDemoId) {
    state.selectedDemoId = nextId;
    renderDemos();
  }
});

[
  'countrySelect',
  'paramQty',
  'paramFactoryCost',
  'paramFreight',
  'paramInsurance',
  'paramTargetPrice',
  'paramDutyPct',
  'paramCompliance',
  'paramCustomsMisc',
  'paramFxLossPct',
  'paramVatAsCost',
].forEach((id) => {
  el(id).addEventListener('change', () => {
    if (id !== 'countrySelect' && id !== 'paramVatAsCost') {
      markParamModified(id);
    }
    if (id === 'countrySelect' && state.result) {
      const code = el('countrySelect').value;
      el('countrySelect').classList.toggle('needs-selection', !code);
      if (state.result.extracted && code) {
        state.result.extracted.destinationCountry = code;
      }
      const qtyRaw = el('paramQty').value.trim();
      const qty = qtyRaw === '' ? null : Number(qtyRaw);
      fetch('/api/recalculate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          params: { countryCode: code || null, quantity: qty, fxRates: state.fxRates },
          fxRates: state.fxRates,
          categoryKey: state.result.extracted?.categoryKey || 'general_creative',
          extracted: state.result.extracted || null,
          dueDiligence: state.result.dueDiligence || null,
        }),
      })
        .then((r) => r.json())
        .then((res) => {
          if (res.ok) {
            state.result.hsCandidates = res.hsCandidates;
            if (res.quoteAndDfm) {
              state.latestSystemQuote = res.quoteAndDfm;
              if (state.quoteUserEdited) {
                el('quoteStaleNotice').classList.remove('hidden');
              } else {
                state.result.quoteAndDfm = res.quoteAndDfm;
                el('quoteCnPreview').value = res.quoteAndDfm.cnSummary || '';
                el('quoteEnPreview').value = res.quoteAndDfm.enEmailDraft || '';
                el('quoteStaleNotice').classList.add('hidden');
              }
            }
            state.selectedHsCode = res.hsCandidates?.[0]?.hsCode || null;
            if (res.hsCandidates?.[0]) {
              el('paramDutyPct').value = (res.hsCandidates[0].dutyRate * 100).toFixed(1);
            }
            renderHsCandidates(res.hsCandidates, state.selectedHsCode);
            recalculateProfit(true);
          }
        });
      return;
    }
    recalculateProfit(true);
  });
});

el('paramReturnSlider').addEventListener('input', () => {
  el('returnRateVal').textContent = `${Number(el('paramReturnSlider').value).toFixed(1)}%`;
  updateSliderFill();
  markParamModified('paramReturnSlider');
  scheduleRecalculate(true, 120);
});

// Accessible native <dialog> bindings (Esc, backdrop click, close button)
function bindDialog(triggerId, dialogId) {
  const trigger = el(triggerId);
  const dialog = el(dialogId);
  if (!trigger || !dialog) return;
  trigger.addEventListener('click', () => {
    setDrawerOpen(false);
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  });
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });
  dialog.querySelectorAll('[data-close-dialog]').forEach((closeBtn) => {
    closeBtn.addEventListener('click', () => dialog.close());
  });
}

bindDialog('openTutorialBtn', 'tutorialDialog');
bindDialog('openTermsBtn', 'termsDialog');
bindDialog('openPrivacyBtn', 'privacyDialog');
bindDialog('openChangelogBtn', 'changelogDialog');
bindDialog('openFeedbackBtn', 'feedbackDialog');
bindDialog('openByokBtn', 'byokDialog');
bindDialog('openMcpBtn', 'mcpDialog');

function refreshByokDialog() {
  const saved = loadByok();
  if (el('byokBaseUrlInput')) el('byokBaseUrlInput').value = saved?.baseUrl || '';
  if (el('byokApiKeyInput')) el('byokApiKeyInput').value = saved?.apiKey || '';
  if (el('byokModelInput')) el('byokModelInput').value = saved?.model || '';
  if (el('byokStatus')) {
    el('byokStatus').textContent = saved
      ? `已启用自带模型：${saved.model}（Key 仅存本浏览器）`
      : '当前使用本站默认模型。';
  }
}

el('openByokBtn')?.addEventListener('click', refreshByokDialog);

el('copyMcpEndpointBtn')?.addEventListener('click', (e) => {
  copyText(el('mcpEndpoint')?.textContent.trim() || '', e.currentTarget, '已复制 MCP 端点');
});

el('copyMcpConfigBtn')?.addEventListener('click', (e) => {
  copyText(el('mcpConfigExample')?.textContent.trim() || '', e.currentTarget, '已复制 MCP 客户端配置');
});

el('saveByokBtn')?.addEventListener('click', () => {
  const baseUrl = el('byokBaseUrlInput')?.value.trim() || '';
  const apiKey = el('byokApiKeyInput')?.value.trim() || '';
  const model = el('byokModelInput')?.value.trim() || '';
  if (!baseUrl || !apiKey || !model) {
    if (el('byokStatus')) el('byokStatus').textContent = '三项都要填：接口地址、API Key、模型名。';
    return;
  }
  try {
    localStorage.setItem(BYOK_STORAGE_KEY, JSON.stringify({ baseUrl, apiKey, model }));
  } catch {
    if (el('byokStatus')) el('byokStatus').textContent = '浏览器本地存储不可用，未能保存。';
    return;
  }
  refreshByokDialog();
  showToast(`已启用自带模型：${model}`);
  el('byokDialog')?.close();
});

el('clearByokBtn')?.addEventListener('click', () => {
  try { localStorage.removeItem(BYOK_STORAGE_KEY); } catch {}
  refreshByokDialog();
  showToast('已清除自带模型，恢复本站默认模型');
});

el('startFromTutorialBtn')?.addEventListener('click', () => {
  el('tutorialDialog')?.close();
  setStage('composer');
  el('inquiryInput')?.focus();
});

// FX & Tax Reference Rate Modal
el('openFxTopBtn')?.addEventListener('click', openFxDialog);
el('openFxParamBtn')?.addEventListener('click', openFxDialog);
el('fxTaxDialog')?.addEventListener('click', (e) => {
  if (e.target === el('fxTaxDialog')) el('fxTaxDialog').close();
});
el('fxTaxDialog')?.querySelectorAll('[data-close-dialog]').forEach((btn) => {
  btn.addEventListener('click', () => el('fxTaxDialog')?.close());
});

el('saveFxRatesBtn')?.addEventListener('click', async () => {
  const usd = Number(el('fxUsdInput').value);
  const eur = Number(el('fxEurInput').value);
  if (!Number.isFinite(usd) || usd <= 0 || !Number.isFinite(eur) || eur <= 0) {
    showToast('请输入有效的正数汇率');
    return;
  }
  state.fxRates = {
    USD: Number(usd.toFixed(4)),
    EUR: Number(eur.toFixed(4)),
  };
  try {
    localStorage.setItem(STORAGE_KEYS.fxRates, JSON.stringify(state.fxRates));
  } catch {
    // ignore storage quota errors
  }
  el('fxTaxDialog')?.close();
  showToast(`参考汇率已更新：USD=${state.fxRates.USD.toFixed(2)} / EUR=${state.fxRates.EUR.toFixed(2)}`);
  if (state.result) {
    const hasForeign = Boolean(state.result.extracted?.foreignTargetPrice);
    await recalculateProfit(true, { useForeignTargetPrice: hasForeign });
  }
});

el('fetchLiveFxBtn')?.addEventListener('click', async () => {
  const btn = el('fetchLiveFxBtn');
  const metaEl = el('fxLiveMeta');
  const srcEl = el('fxSourceLabel');
  btn.disabled = true;
  const orig = btn.textContent;
  btn.textContent = '获取中…';
  try {
    const data = await fetch('/api/fx-rates?fresh=1').then((r) => r.json());
    if (data.ok && data.rates) {
      el('fxUsdInput').value = Number(data.rates.USD).toFixed(4);
      el('fxEurInput').value = Number(data.rates.EUR).toFixed(4);
      state.fxRates = {
        USD: Number(data.rates.USD),
        EUR: Number(data.rates.EUR),
      };
      state.fxMeta = { source: data.source, date: data.date };
      try {
        localStorage.setItem(STORAGE_KEYS.fxRates, JSON.stringify(state.fxRates));
      } catch {
        // ignore
      }
      if (srcEl) srcEl.textContent = `来源：${data.source} · 日期 ${data.date}`;
      if (metaEl) {
        metaEl.textContent = `已更新公开参考汇率（1 USD = ¥${state.fxRates.USD.toFixed(4)}，1 EUR = ¥${state.fxRates.EUR.toFixed(4)}；来源：${data.source}，日期：${data.date}）。`;
      }
      showToast(`已拉取实时汇率（${data.date}）`);
      if (state.result) {
        const hasForeign = Boolean(state.result.extracted?.foreignTargetPrice);
        await recalculateProfit(true, { useForeignTargetPrice: hasForeign });
      }
    } else {
      if (srcEl) srcEl.textContent = '当前来源：内置参考假设（实时源暂不可达）';
      if (metaEl) {
        metaEl.textContent = data.message || '实时汇率源暂不可达，当前使用参考假设汇率，请按银行牌价手动填写';
      }
      showToast('实时汇率源暂不可达，已保留参考假设汇率');
    }
  } catch {
    if (metaEl) {
      metaEl.textContent = '实时汇率源暂不可达，当前使用参考假设汇率，请按银行牌价手动填写';
    }
    showToast('实时汇率获取失败，请手动输入银行牌价');
  } finally {
    btn.disabled = false;
    btn.textContent = orig;
  }
});

// Floating Read-Only AI Assistant
function buildAssistantContext() {
  if (!state.result) return {};
  return {
    extracted: state.result.extracted || null,
    dueDiligence: state.result.dueDiligence || null,
    profit: state.result.profitResult || null,
    zhihuEvidence: (state.result.zhihuEvidenceCards || []).slice(0, 3),
    quote: {
      cnSummary: el('quoteCnPreview')?.value || state.result.quoteAndDfm?.cnSummary || '',
    },
  };
}

function appendAssistantMessage(text, role = 'bot') {
  const list = el('assistantMessages');
  if (!list) return null;
  const div = document.createElement('div');
  div.className = `a-msg ${role === 'user' ? 'a-msg-user' : 'a-msg-bot'}`;
  div.textContent = text;
  list.appendChild(div);
  list.scrollTop = list.scrollHeight;
  return div;
}

async function askAssistantQuestion(question) {
  const q = String(question || '').trim();
  if (!q) return;
  appendAssistantMessage(q, 'user');
  const pendingNode = appendAssistantMessage('正在结合当前页面数据核对…', 'bot');
  const sendBtn = el('assistantSendBtn');
  if (sendBtn) sendBtn.disabled = true;

  try {
    const res = await fetch('/api/assistant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: q, context: buildAssistantContext(), byok: loadByok() }),
    }).then((r) => r.json());
    if (pendingNode) {
      pendingNode.textContent = res.ok && res.answer ? res.answer : res.error || '暂时无法回答，请稍后再试。';
    }
  } catch {
    if (pendingNode) pendingNode.textContent = '网络请求失败，请检查服务连接后重试。';
  } finally {
    if (sendBtn) sendBtn.disabled = false;
    const list = el('assistantMessages');
    if (list) list.scrollTop = list.scrollHeight;
  }
}

el('assistantFab')?.addEventListener('click', () => {
  const panel = el('assistantPanel');
  if (!panel) return;
  const isNowOpen = !panel.classList.toggle('hidden');
  if (isNowOpen) el('assistantInput')?.focus();
});

el('closeAssistantBtn')?.addEventListener('click', () => {
  el('assistantPanel')?.classList.add('hidden');
});

el('assistantForm')?.addEventListener('submit', (e) => {
  e.preventDefault();
  const input = el('assistantInput');
  if (!input) return;
  const q = input.value.trim();
  if (!q) return;
  input.value = '';
  askAssistantQuestion(q);
});

document.querySelectorAll('#assistantQuickChips .a-chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    const q = chip.dataset.q || chip.textContent;
    askAssistantQuestion(q);
  });
});

el('resetFxRatesBtn')?.addEventListener('click', async () => {
  state.fxRates = { ...DEFAULT_FX_RATES };
  el('fxUsdInput').value = DEFAULT_FX_RATES.USD.toFixed(2);
  el('fxEurInput').value = DEFAULT_FX_RATES.EUR.toFixed(2);
  try {
    localStorage.removeItem(STORAGE_KEYS.fxRates);
  } catch {
    // ignore
  }
  showToast('已恢复默认参考汇率（USD 7.25 / EUR 7.80）');
  if (state.result) {
    const hasForeign = Boolean(state.result.extracted?.foreignTargetPrice);
    await recalculateProfit(true, { useForeignTargetPrice: hasForeign });
  }
});

// Collapsible Demo Sections (default expanded on first visit, persisted in localStorage)
function bindCollapsibleSection(toggleId, targetId, storageKey) {
  const toggleBtn = el(toggleId);
  const targetEl = el(targetId);
  if (!toggleBtn || !targetEl) return;

  const applyState = (collapsed) => {
    toggleBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    targetEl.classList.toggle('hidden', collapsed);
  };

  let initialCollapsed = false;
  try {
    initialCollapsed = localStorage.getItem(storageKey) === 'true';
  } catch {
    initialCollapsed = false;
  }
  applyState(initialCollapsed);

  toggleBtn.addEventListener('click', () => {
    const nextCollapsed = toggleBtn.getAttribute('aria-expanded') === 'true';
    applyState(nextCollapsed);
    try {
      localStorage.setItem(storageKey, nextCollapsed ? 'true' : 'false');
    } catch {
      // ignore
    }
  });
}

bindCollapsibleSection('sidebarDemosToggle', 'sidebarDemoList', STORAGE_KEYS.sidebarDemosCollapsed);
bindCollapsibleSection('composerDemosToggle', 'demoBar', STORAGE_KEYS.composerDemosCollapsed);

// HS Code Plain-Language Popover (works on desktop click & mobile tap)
const hsHelpBtn = el('hsHelpBtn');
const hsHelpPopover = el('hsHelpPopover');
if (hsHelpBtn && hsHelpPopover) {
  const setHsPopover = (open) => {
    hsHelpBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    hsHelpPopover.classList.toggle('hidden', !open);
  };
  hsHelpBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = hsHelpBtn.getAttribute('aria-expanded') === 'true';
    setHsPopover(!isOpen);
  });
  document.addEventListener('click', (e) => {
    if (!hsHelpPopover.classList.contains('hidden') && !hsHelpPopover.contains(e.target) && e.target !== hsHelpBtn) {
      setHsPopover(false);
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !hsHelpPopover.classList.contains('hidden')) {
      setHsPopover(false);
    }
  });
}

document.querySelectorAll('.feedback-type-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const issueType = btn.dataset.issueType || '结论反馈';
    const caseLabel = state.result?.demoMeta?.id || '自定义询盘（未附带原文）';
    const title = encodeURIComponent(`[结论纠错] ${issueType}`);
    const body = encodeURIComponent(
      `问题类型：${issueType}\n触发场景：${caseLabel}\n版本：v2.0\n\n请补充你认为有误的具体数字或链接（请勿粘贴客户隐私或敏感询盘原文）：\n`,
    );
    window.open(`${GITHUB_ISSUES_URL}?title=${title}&body=${body}`, '_blank', 'noopener,noreferrer');
    const dialog = el('feedbackDialog');
    if (dialog?.open) dialog.close();
  });
});

updateSliderFill();
loadHealthAndDemos();
