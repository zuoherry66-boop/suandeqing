const state = {
  demos: [],
  selectedDemoId: null,
  result: null,
  activeWbTab: 'profit',
  activeFollowUpTab: 'followup-cn',
  selectedHsCode: null,
  paramsModified: false,
  modifiedParams: new Set(),
  snapshotsMeta: null,
};

const TAX_EDITION = '2026-12';
const MAX_INQUIRY_CHARS = 6000;
const GITHUB_ISSUES_URL = 'https://github.com/zuoherry66-boop/suandeqing/issues/new';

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

const el = (id) => document.getElementById(id);

const SVG_ICONS = {
  check:
    '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5L6.5 11.5L12.5 4.5"/></svg>',
  alert:
    '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.5L14 13H2L8 2.5Z"/><path d="M8 6.5V9.2"/><circle cx="8" cy="11.2" r="0.6" fill="currentColor" stroke="none"/></svg>',
  unknown:
    '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M6.4 6.2a1.7 1.7 0 0 1 3.2.6c0 1.2-1.6 1.4-1.6 2.4"/><circle cx="8" cy="11.5" r="0.6" fill="currentColor" stroke="none"/></svg>',
};

const DEMO_CARD_META = {
  case1_nl_canvas_bag: {
    shortTitle: '刺绣帆布袋 · 正常利润单',
    sub: 'Moleskine 模拟询盘 · 荷兰鹿特丹 CIF · 2000 件',
    badgeCls: 'demo-badge-ok',
  },
  case2_my_bookmark: {
    shortTitle: '木质书签 · 缺项追问',
    sub: '马来西亚英文询盘 · 缺数量/规格/主体',
    badgeCls: 'demo-badge-warn',
  },
  case3_red_flag_cod: {
    shortTitle: '金属徽章 · 红旗预警',
    sub: '德国虚构样本 · 个人账户 COD 不签合同',
    badgeCls: 'demo-badge-danger',
  },
  case4_de_badge_trap: {
    shortTitle: '锌合金徽章 · 亏损陷阱',
    sub: '欧洲文创成本陷阱模拟 · REACH/EPR 隐性损耗',
    badgeCls: 'demo-badge-danger',
  },
};

const DD_SHORT_LABELS = {
  entity_existence: '① 主体',
  operating_status: '② 经营',
  website_consistency: '③ 官网',
  negative_records: '④ 舆情',
  cooperation_reputation: '⑤ 口碑',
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

async function copyText(text, btn) {
  try {
    await navigator.clipboard.writeText(text || '');
    const orig = btn.textContent;
    btn.textContent = '✓ 已复制';
    btn.classList.add('btn-copied');
    setTimeout(() => {
      btn.textContent = orig;
      btn.classList.remove('btn-copied');
    }, 1500);
  } catch {
    alert('复制失败，请手动选中文本复制');
  }
}

function switchWorkbenchTab(tabKey) {
  state.activeWbTab = tabKey;
  document.querySelectorAll('.wb-tab').forEach((btn) => {
    const isActive = btn.dataset.wbTab === tabKey;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
  });
  document.querySelectorAll('.wb-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `panel-${tabKey}`);
  });
}

function setInputCollapsed(collapsed) {
  const expandedEl = el('inputExpanded');
  const collapsedEl = el('inputCollapsed');
  const heroEl = el('pageHero');
  const cardEl = el('inputSection');
  if (collapsed) {
    expandedEl.classList.add('hidden');
    collapsedEl.classList.remove('hidden');
    if (heroEl) heroEl.classList.add('hidden');
    if (cardEl) cardEl.classList.add('is-collapsed');
  } else {
    expandedEl.classList.remove('hidden');
    collapsedEl.classList.add('hidden');
    if (heroEl) heroEl.classList.remove('hidden');
    if (cardEl) cardEl.classList.remove('is-collapsed');
  }
}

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
        `<button type="button" class="btn-secondary btn-sm" data-err-action="${idx}">${escapeHtml(act.label)}</button>`,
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
    if (btn && typeof act.onClick === 'function') {
      btn.addEventListener('click', act.onClick);
    }
  });
}

function clearPreviousResults() {
  state.result = null;
  state.paramsModified = false;
  state.modifiedParams.clear();
  clearFriendlyError();
  el('resultsRoot').classList.add('hidden');
  el('appContainer').classList.add('container-narrow');
  el('progressStepper').classList.add('hidden');
  el('progressMessage').classList.add('hidden');
  el('forceLiveBtn').classList.add('hidden');
  el('forceLiveCompactBtn').classList.add('hidden');
  el('quoteStaleNotice').classList.add('hidden');
  setInputCollapsed(false);
}

function renderDemoCards() {
  const bar = el('demoBar');
  bar.innerHTML = '';
  for (const demo of state.demos) {
    const meta = DEMO_CARD_META[demo.id] || {
      shortTitle: demo.label,
      sub: demo.badge || '内置场景',
      badgeCls: 'demo-badge-ok',
    };
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `demo-card${state.selectedDemoId === demo.id ? ' active' : ''}`;
    btn.dataset.demoId = demo.id;
    btn.innerHTML = `
      <div class="demo-card-top">
        <span class="demo-card-title">${escapeHtml(meta.shortTitle)}</span>
        <span class="demo-badge ${meta.badgeCls}">${escapeHtml(demo.badge || '案例')}</span>
      </div>
      <span class="demo-card-sub">${escapeHtml(meta.sub)}</span>
    `;
    btn.addEventListener('click', () => {
      state.selectedDemoId = demo.id;
      el('inquiryInput').value = demo.inquiryText;
      renderDemoCards();
      if (state.result) {
        clearPreviousResults();
      }
    });
    bar.appendChild(btn);
  }
}

async function loadHealthAndDemos() {
  try {
    const [healthRes, demosRes] = await Promise.all([
      fetch('/api/health').then((r) => r.json()),
      fetch('/api/demos').then((r) => r.json()),
    ]);

    state.snapshotsMeta = healthRes.snapshots || null;
    const badges = [];
    const llmOk = Boolean(healthRes.llmConfigured);
    const zhihuOk = Boolean(healthRes.zhihuConfigured);
    const modelShort = (healthRes.llmPrimaryName || '模型').replace(/\s*\(.*?\)\s*/g, '').trim() || '模型';

    if (llmOk && zhihuOk) {
      badges.push(
        `<span class="pill pill-ok" title="大模型结构化提取与实时背调检索均正常在线"><span class="dot"></span><span class="status-text-desktop">${escapeHtml(modelShort)}在线 · 知乎检索就绪</span><span class="status-text-mobile">在线就绪</span></span>`,
      );
    } else if (llmOk || zhihuOk) {
      const part1 = llmOk ? `${modelShort}在线` : '模型降级（规则照常）';
      const part2 = zhihuOk ? '知乎检索就绪' : '检索降级（算账照常）';
      badges.push(
        `<span class="pill pill-warn" title="部分外部接口未配置或降级，确定性利润算账与本地规则提取照常可用"><span class="dot"></span><span class="status-text-desktop">${escapeHtml(`${part1} · ${part2}`)}</span><span class="status-text-mobile">部分降级</span></span>`,
      );
    } else {
      badges.push(
        '<span class="pill pill-warn" title="实时背调暂不可用；确定性利润引擎与本地规则解析照常可用"><span class="dot"></span><span class="status-text-desktop">降级模式（利润引擎照常）</span><span class="status-text-mobile">降级运行</span></span>',
      );
    }

    if (healthRes.snapshots?.available) {
      badges.push(
        `<span class="pill pill-info pill-secondary-mobile" title="内置 Demo 真实接口快照抓取时间与税率底表版本">快照 ${escapeHtml(healthRes.snapshots.capturedAt || '已就绪')} · 税率 ${TAX_EDITION}</span>`,
      );
    } else {
      badges.push(
        `<span class="pill pill-muted pill-secondary-mobile" title="内置德/荷/新/马官方税率与合规口径基准更新时间">税率口径 ${TAX_EDITION}</span>`,
      );
    }
    el('healthBadges').innerHTML = badges.join('');

    state.demos = demosRes.demos || [];
    if (state.demos[0] && !el('inquiryInput').value.trim()) {
      state.selectedDemoId = state.demos[0].id;
      el('inquiryInput').value = state.demos[0].inquiryText;
    }
    renderDemoCards();
  } catch {
    el('healthBadges').innerHTML = '<span class="pill pill-danger"><span class="dot"></span>服务连接异常</span>';
  }
}

function setProgress(stepKey, message) {
  const stepper = el('progressStepper');
  const msgEl = el('progressMessage');
  const msgText = el('progressMessageText');
  stepper.classList.remove('hidden');
  msgEl.classList.remove('hidden');
  msgEl.classList.toggle('is-done', stepKey === 'done');
  msgText.textContent = message || '';

  const order = ['extracting', 'searching', 'calculating', 'drafting', 'done'];
  const currentIdx = order.indexOf(stepKey);
  stepper.querySelectorAll('.step').forEach((node) => {
    const idx = order.indexOf(node.dataset.step);
    node.classList.remove('active', 'done');
    if (stepKey === 'done' || idx < currentIdx) node.classList.add('done');
    else if (idx === currentIdx) node.classList.add('active');
  });
}

function renderProfitHero(profitResult, animateFlash = false) {
  const card = el('profitVerdictCard');
  const badge = el('profitVerdictBadge');
  const mainRow = el('heroProfitMain');
  const profitEl = el('heroProfitValue');
  const marginEl = el('heroMarginValue');
  const insufficientEl = el('heroInsufficientMsg');
  const submetricsEl = el('heroSubmetrics');
  const rangeVizEl = el('heroRangeViz');

  card.classList.remove('is-profit', 'is-loss', 'is-insufficient');

  if (!profitResult || profitResult.status !== 'calculated') {
    card.classList.add('is-insufficient');
    badge.className = 'pill pill-warn';
    badge.textContent = '信息不足 · 需先追问数量';
    mainRow.classList.add('hidden');
    submetricsEl.classList.add('hidden');
    rangeVizEl.innerHTML = '';
    insufficientEl.classList.remove('hidden');
    insufficientEl.textContent =
      profitResult?.message || '缺少订单数量（MOQ），系统禁止自动编造数量，请先发送追问或手动填入数量。';
    return;
  }

  const { summary, breakdown } = profitResult;
  const isLoss = summary.isLossAtBase;

  card.classList.add(isLoss ? 'is-loss' : 'is-profit');
  badge.className = `pill ${isLoss ? 'pill-danger' : 'pill-ok'}`;
  badge.textContent = isLoss ? '亏损预警 · 建议提价或拒单' : '预计盈利 · 建议核价后接单';

  insufficientEl.classList.add('hidden');
  mainRow.classList.remove('hidden');
  submetricsEl.classList.remove('hidden');

  profitEl.textContent = formatRmb(summary.profitRmb);
  profitEl.classList.toggle('positive', !isLoss);
  profitEl.classList.toggle('negative', isLoss);

  if (animateFlash) {
    profitEl.classList.remove('flash-update');
    void profitEl.offsetWidth;
    profitEl.classList.add('flash-update');
  }

  marginEl.textContent = `净利率 ${summary.marginPct}%`;
  marginEl.className = `hero-margin-pill tabular-nums ${isLoss ? 'negative' : 'positive'}`;

  el('heroRevenue').textContent = formatRmb(summary.revenueRmb);
  el('heroBreakEven').textContent = `¥${summary.breakEvenUnitPriceRmb}/件`;
  el('heroVatLabel').textContent = breakdown.vatIncludedInCost
    ? `${breakdown.vatLabel}（计入成本）`
    : `${breakdown.vatLabel}（单列现金流）`;
  el('heroVat').textContent = formatRmb(summary.importVatCashflowRmb);

  const minP = Number(summary.profitRangeMinRmb);
  const maxP = Number(summary.profitRangeMaxRmb);
  const baseP = Number(summary.profitRmb);
  const span = Math.max(1, maxP - minP);
  const pct = Math.max(6, Math.min(94, ((baseP - minP) / span) * 100));

  rangeVizEl.innerHTML = `
    <div class="range-viz-labels tabular-nums">
      <span>保守 ${formatRmb(minP)}</span>
      <span>基准 ${formatRmb(baseP)}</span>
      <span>乐观 ${formatRmb(maxP)}</span>
    </div>
    <div class="range-viz-track" role="img" aria-label="保守至乐观利润区间：${formatRmb(minP)} 到 ${formatRmb(maxP)}">
      <div class="range-viz-dot ${isLoss ? 'is-loss' : ''}" style="left: ${pct.toFixed(1)}%"></div>
    </div>
  `;
}

function renderCostStackViz(profitResult) {
  const wrap = el('costStackViz');
  if (!profitResult || profitResult.status !== 'calculated') {
    wrap.innerHTML = '';
    wrap.classList.add('hidden');
    return;
  }
  wrap.classList.remove('hidden');
  const base = profitResult.scenarios.base;
  const explicit = Math.max(0, Number(base.explicitCostRmb));
  const hidden = Math.max(0, Number(base.hiddenCostRmb));
  const profit = Number(base.profitRmb);
  const absProfit = Math.abs(profit);
  const totalBar = Math.max(1, explicit + hidden + absProfit);

  const expPct = (explicit / totalBar) * 100;
  const hidPct = (hidden / totalBar) * 100;
  const profPct = (absProfit / totalBar) * 100;
  const isLoss = profit < 0;

  wrap.innerHTML = `
    <div class="cost-stack-title">
      <span>基准成本与利润结构占比</span>
      <span class="tabular-nums">总成本 ${formatRmb(base.totalCostRmb)} / 收入 ${formatRmb(profitResult.summary.revenueRmb)}</span>
    </div>
    <div class="cost-stack-bar" role="img" aria-label="显性成本、隐性损耗与利润结构条">
      <div class="stack-seg seg-explicit" style="width:${expPct.toFixed(1)}%"></div>
      <div class="stack-seg seg-hidden" style="width:${hidPct.toFixed(1)}%"></div>
      <div class="stack-seg ${isLoss ? 'seg-loss' : 'seg-profit'}" style="width:${profPct.toFixed(1)}%"></div>
    </div>
    <div class="cost-stack-legend tabular-nums">
      <span class="legend-item"><span class="legend-swatch seg-explicit"></span>显性刚性成本 ${formatRmb(explicit)}</span>
      <span class="legend-item"><span class="legend-swatch seg-hidden"></span>隐性风险损耗 ${formatRmb(hidden)}</span>
      <span class="legend-item"><span class="legend-swatch ${isLoss ? 'seg-loss' : 'seg-profit'}"></span>${isLoss ? '预计亏损' : '基准净利润'} ${formatRmb(profit)}</span>
    </div>
  `;
}

function renderDueDiligence(dd) {
  if (!dd) return;
  const riskMap = {
    high: { cls: 'pill-danger', text: dd.riskLabel || '检索到需复核的公开异常 / 交易红旗' },
    quota_exhausted: { cls: 'pill-warn', text: '今日实时搜索额度已用尽' },
    unknown: { cls: 'pill-warn', text: '公开渠道无法确认' },
    partial: { cls: 'pill-warn', text: '已核验部分公开记录（其余无法确认）' },
    verified: { cls: 'pill-ok', text: '已核验到公开记录' },
  };
  const riskInfo = riskMap[dd.riskLevel] || riskMap.unknown;

  for (const pillId of ['riskLevelPill', 'ddTabRiskPill']) {
    const pill = el(pillId);
    if (pill) {
      pill.className = `pill ${riskInfo.cls}`;
      pill.textContent = riskInfo.text;
    }
  }

  // Hero right card: Red flag summary
  const heroRedFlag = el('heroRedFlagBox');
  if (dd.redFlags && dd.redFlags.length > 0) {
    heroRedFlag.classList.remove('hidden');
    heroRedFlag.textContent = `红旗预警（${dd.redFlags.length} 项）：${dd.redFlags[0]}${dd.redFlags.length > 1 ? ` 等 ${dd.redFlags.length} 项` : ''}`;
  } else {
    heroRedFlag.classList.add('hidden');
    heroRedFlag.textContent = '';
  }

  el('heroDdSummary').textContent = dd.summary || '';

  // Hero 5-item mini matrix (click jumps to Tab 2)
  const items = dd.items || [];
  el('heroDdMatrix').innerHTML = items
    .map((item) => {
      const cls =
        item.status === 'verified'
          ? 'st-ok'
          : item.status === 'abnormal_found'
            ? 'st-danger'
            : 'st-warn';
      const icon =
        item.status === 'verified'
          ? SVG_ICONS.check
          : item.status === 'abnormal_found'
            ? SVG_ICONS.alert
            : SVG_ICONS.unknown;
      const shortLabel = DD_SHORT_LABELS[item.key] || item.label;
      return `
        <button type="button" class="dd-mini-chip ${cls}" data-dd-key="${escapeHtml(item.key)}" title="${escapeHtml(item.statusLabel || '')}">
          ${icon}
          <span>${escapeHtml(shortLabel)}</span>
        </button>
      `;
    })
    .join('');

  el('heroDdMatrix').querySelectorAll('.dd-mini-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      switchWorkbenchTab('dd');
      const target = document.querySelector(`[data-dd-card="${chip.dataset.ddKey}"]`);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  });

  // Tab badge for DD
  const badgeDd = el('badgeTabDd');
  const verifiedCount = items.filter((i) => i.status === 'verified').length;
  if (dd.riskLevel === 'high') {
    badgeDd.className = 'tab-badge badge-danger';
    badgeDd.textContent = '高危红旗';
  } else if (verifiedCount > 0) {
    badgeDd.className = 'tab-badge badge-ok';
    badgeDd.textContent = `${verifiedCount}/${items.length} 已核验`;
  } else {
    badgeDd.className = 'tab-badge badge-warn';
    badgeDd.textContent = `0/${items.length} 未核验`;
  }

  // Tab 2 full Red Flags & Cards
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
      const badgeCls =
        item.status === 'verified'
          ? 'pill-ok'
          : item.status === 'abnormal_found'
            ? 'pill-danger'
            : 'pill-muted';
      const badgeText = item.statusLabel || (item.status === 'verified' ? '已核验到公开记录' : '公开渠道无法确认');

      let conciseBody = item.value || '';
      if (!item.source_url) {
        const conciseByStatus = {
          quota_exhausted: '今日实时检索额度已用尽，次日零点自动恢复。',
          rate_limited: '触发接口频控保护，请稍候重试。',
          missing_key: '当前环境未配置检索密钥，未发起实时检索。',
          missing_entity: '询盘未提供买家公司名称或官网，暂无法检索。',
          no_public_record: '公开渠道未检索到与该主体匹配的记录。',
        };
        conciseBody = conciseByStatus[item.status] || conciseBody;
      }

      const hasSource = Boolean(item.source_url);
      const dateHtml = item.source_date ? ` · ${escapeHtml(item.source_date)}` : '';
      const metaHtml = hasSource
        ? `<div class="dd-card-meta">来源：<a href="${escapeHtml(item.source_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(
            item.source_title || '查看公开来源',
          )}</a>${dateHtml}</div>`
        : '';
      return `
        <div class="dd-card" data-dd-card="${escapeHtml(item.key)}">
          <div class="dd-card-head">
            <span>${escapeHtml(item.label)}</span>
            <span class="pill ${badgeCls}">${escapeHtml(badgeText)}</span>
          </div>
          <div class="dd-card-body">${escapeHtml(conciseBody)}</div>
          ${metaHtml}
        </div>
      `;
    })
    .join('');
}

function renderHsCandidates(candidates, selectedCode) {
  el('hsCandidatesGrid').innerHTML = (candidates || [])
    .map((c) => {
      const isSelected = c.hsCode === selectedCode;
      return `
        <div class="hs-card ${isSelected ? 'selected' : ''}" role="button" tabindex="0" data-hs="${escapeHtml(c.hsCode)}" data-duty="${(c.dutyRate * 100).toFixed(1)}">
          <div class="hs-card-head tabular-nums">
            <span>HS ${escapeHtml(c.hsCode)} · 关税 ${(c.dutyRate * 100).toFixed(1)}%</span>
            ${isSelected ? `<span class="hs-check">${SVG_ICONS.check}</span>` : ''}
          </div>
          <div class="hs-card-title">${escapeHtml(c.title)}</div>
          <div class="hs-card-note">${escapeHtml(c.note)}</div>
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

function renderProfitResult(profitResult, animateFlash = false) {
  renderProfitHero(profitResult, animateFlash);
  renderCostStackViz(profitResult);

  const insufficientBox = el('profitInsufficientBox');
  const kpiGrid = el('kpiGrid');
  const vatNote = el('vatCashflowNote');
  const tableWrap = el('scenariosTableWrap');

  if (!profitResult || profitResult.status !== 'calculated') {
    insufficientBox.classList.remove('hidden');
    insufficientBox.textContent = profitResult?.message || '缺少关键参数，请在下方输入数量后再算账。';
    kpiGrid.innerHTML = '';
    vatNote.textContent = '';
    vatNote.classList.add('hidden');
    tableWrap.innerHTML = '';
    return;
  }

  insufficientBox.classList.add('hidden');
  vatNote.classList.remove('hidden');
  const { breakdown, summary, scenarios } = profitResult;

  // Compact 4-KPI grid (Hero already displays Profit, Margin, Revenue, Break-even, Range)
  kpiGrid.innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">CIF 完税基数</div>
      <div class="kpi-value tabular-nums">${formatRmb(summary.cifRmb)}</div>
      <div class="kpi-sub tabular-nums">货值 ${formatRmb(breakdown.goodsValueRmb)} + 运保</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">进口关税</div>
      <div class="kpi-value tabular-nums">${formatRmb(summary.dutyRmb)}</div>
      <div class="kpi-sub tabular-nums">CIF × ${(profitResult.inputs.dutyRate * 100).toFixed(1)}%</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">基准总成本</div>
      <div class="kpi-value tabular-nums">${formatRmb(summary.totalCostRmb)}</div>
      <div class="kpi-sub">含合规认证与隐性损耗</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">${escapeHtml(breakdown.vatLabel)}</div>
      <div class="kpi-value tabular-nums">${formatRmb(summary.importVatCashflowRmb)}</div>
      <div class="kpi-sub">${breakdown.vatIncludedInCost ? '已计入成本' : '单列现金流 · 不计入成本'}</div>
    </div>
  `;

  vatNote.textContent = `税制口径说明（${profitResult.countryName}）：${breakdown.vatNote}`;

  const rows = [scenarios.conservative, scenarios.base, scenarios.optimistic];
  tableWrap.innerHTML = `
    <table class="scenarios tabular-nums">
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
          .map(
            (r, i) => `
          <tr class="${i === 1 ? 'row-base' : ''}">
            <td><strong>${escapeHtml(r.label)}</strong></td>
            <td>${(r.returnRate * 100).toFixed(1)}%<span class="cell-sub">${formatRmb(r.returnLossRmb)}</span></td>
            <td>${(r.fxLossRate * 100).toFixed(1)}%<span class="cell-sub">${formatRmb(r.fxLossRmb)}</span></td>
            <td>${formatRmb(r.customsMiscRmb)}</td>
            <td>${formatRmb(r.explicitCostRmb)}</td>
            <td>${formatRmb(r.hiddenCostRmb)}</td>
            <td>${formatRmb(r.totalCostRmb)}</td>
            <td><strong>${formatRmb(r.profitRmb)}</strong></td>
            <td>${r.marginPct}%</td>
          </tr>
        `,
          )
          .join('')}
      </tbody>
    </table>
  `;
}

function updateModifiedCounter() {
  const counterEl = el('modifiedCounter');
  if (!counterEl) return;
  const count = state.modifiedParams.size;
  if (count > 0) {
    counterEl.textContent = `已手动修改 ${count} 项参数（标蓝「已修改」；其余保持行业经验/官方基准）`;
  } else {
    counterEl.textContent = '标注「假设/经验」的参数可按实际修改，改动后自动标为「已修改」';
  }
}

function markParamModified(paramId) {
  const cfg = PARAM_TAG_MAP[paramId];
  if (!cfg) return;
  state.modifiedParams.add(paramId);
  const tagEl = el(cfg.tagId);
  if (tagEl) {
    tagEl.textContent = '已修改';
    tagEl.classList.remove('tag-extracted');
    tagEl.classList.add('tag-modified');
    tagEl.title = `用户已手动修改（原始来源：${cfg.sourceHint}）`;
  }
  updateModifiedCounter();
}

function populateParameterInputs(params) {
  if (!params) return;
  state.modifiedParams.clear();
  el('countrySelect').value = params.countryCode || 'DE';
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
  el('paramVatAsCost').checked = Boolean(params.vatAsCost);

  const tags = params.assumptionTags || {};
  const setTag = (paramId, isUserInput, customLabel = null) => {
    const cfg = PARAM_TAG_MAP[paramId];
    if (!cfg) return;
    const tagEl = el(cfg.tagId);
    if (!tagEl) return;
    tagEl.classList.remove('tag-modified', 'tag-extracted');
    if (customLabel) {
      tagEl.textContent = customLabel;
      if (isUserInput) tagEl.classList.add('tag-extracted');
    } else if (isUserInput) {
      tagEl.textContent = '用户输入';
      tagEl.classList.add('tag-extracted');
    } else {
      tagEl.textContent = cfg.defaultLabel;
    }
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

async function recalculateProfit(fromUserAdjustment = false) {
  if (!state.result) return;
  if (fromUserAdjustment) {
    state.paramsModified = true;
    el('quoteStaleNotice').classList.remove('hidden');
  }

  const qtyRaw = el('paramQty').value.trim();
  const params = {
    countryCode: el('countrySelect').value,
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
  };

  const res = await fetch('/api/recalculate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      params,
      categoryKey: state.result.extracted?.categoryKey || 'general_creative',
    }),
  }).then((r) => r.json());

  if (res.ok) {
    state.result.profitResult = res.profitResult;
    state.result.hsCandidates = res.hsCandidates;
    renderProfitResult(res.profitResult, fromUserAdjustment);
  }
}

function renderHiddenCostProvenance(items) {
  const wrap = el('hiddenCostProvenanceWrap');
  if (!wrap) return;
  if (!items || items.length === 0) {
    wrap.innerHTML = '<div class="muted-small">暂无隐性成本溯源记录。</div>';
    return;
  }
  wrap.innerHTML = `
    <div class="provenance-list">
      ${items
        .map(
          (item) => `
        <div class="provenance-card">
          <div><strong>${escapeHtml(item.label)}</strong></div>
          <div class="muted-small" style="margin:3px 0 0;">${escapeHtml(item.basis)}</div>
          ${
            item.source_url
              ? `<div style="margin-top:4px;"><a href="${escapeHtml(item.source_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(
                  item.source_title,
                )}</a>（${escapeHtml(item.source_year || item.source_date)}）</div>
                 <div class="muted-small" style="margin-top:2px;">${escapeHtml(item.excerpt)}</div>`
              : ''
          }
        </div>
      `,
        )
        .join('')}
    </div>
  `;
}

function renderFollowUpBox() {
  if (!state.result?.followUp) return;
  el('followUpPreview').textContent =
    state.activeFollowUpTab === 'followup-en'
      ? state.result.followUp.enText
      : state.result.followUp.cnText;
}

function renderResult(data) {
  state.result = data;
  state.selectedHsCode = data.selectedHsCode;
  state.paramsModified = false;

  el('appContainer').classList.remove('container-narrow');
  el('resultsRoot').classList.remove('hidden');
  el('quoteStaleNotice').classList.add('hidden');

  // Hide completed 4-step progress bar & show compact green stat in summary bar
  el('progressStepper').classList.add('hidden');
  el('progressMessage').classList.add('hidden');
  const elapsedSec = (Math.max(100, Number(data.elapsedMs || 0)) / 1000).toFixed(1);
  const doneStatEl = el('inputDoneStat');
  if (doneStatEl) doneStatEl.textContent = `✓ 已完成 · ${elapsedSec}s`;

  // Collapse input card into compact summary bar
  const rawText = el('inquiryInput').value.trim();
  const matchedMeta = data.demoMeta?.id ? DEMO_CARD_META[data.demoMeta.id] : null;
  el('inputSummaryBadge').textContent = matchedMeta ? matchedMeta.shortTitle : '自定义询盘';
  el('inputSummaryText').textContent = rawText.length > 42 ? `${rawText.slice(0, 42)}…` : rawText;
  setInputCollapsed(true);

  // Snapshot / Simulated / Degraded compact banners
  const snapshotBanner = el('snapshotBanner');
  const forceLiveBtn = el('forceLiveBtn');
  const forceLiveCompactBtn = el('forceLiveCompactBtn');

  if (data.demoMeta?.usedSnapshot) {
    snapshotBanner.classList.remove('hidden');
    snapshotBanner.innerHTML = `
      <span>真实接口快照 · 抓取于 ${escapeHtml(data.demoMeta.snapshotCapturedAt)}（内置 Demo 默认读取真实抓取快照以保护日额度）</span>
      <button type="button" class="banner-action-link" id="bannerForceLiveLink">强制实时重抓</button>
    `;
    el('bannerForceLiveLink').addEventListener('click', () => runAnalysisStream({ forceLive: true }));
    forceLiveBtn.classList.remove('hidden');
    forceLiveCompactBtn.classList.remove('hidden');
  } else {
    snapshotBanner.classList.add('hidden');
    snapshotBanner.innerHTML = '';
    const showForce = Boolean(data.demoMeta);
    forceLiveBtn.classList.toggle('hidden', !showForce);
    forceLiveCompactBtn.classList.toggle('hidden', !showForce);
  }

  const fictionalBanner = el('fictionalDemoBanner');
  if (data.demoMeta?.isFictionalDemo) {
    fictionalBanner.classList.remove('hidden');
    fictionalBanner.textContent = data.demoMeta.fictionalNote;
  } else if (data.demoMeta?.isSimulatedInquiry && data.demoMeta?.simulatedNote) {
    fictionalBanner.classList.remove('hidden');
    fictionalBanner.textContent = data.demoMeta.simulatedNote;
  } else {
    fictionalBanner.classList.add('hidden');
  }

  const banner = el('modeBanner');
  const zModeRaw = data.capabilities?.zhihuMode;
  const llmDegraded = data.capabilities?.llmMode === 'degraded';
  const isZhihuNormal = ['live', 'snapshot'].includes(zModeRaw);
  if (!isZhihuNormal || llmDegraded) {
    banner.classList.remove('hidden');
    const unavailableParts = [];
    const workingParts = ['确定性利润公式与滑块调参照常可用'];
    if (zModeRaw === 'quota_exhausted') {
      unavailableParts.push('今日实时背调与社区检索额度已用尽（次日零点重置）');
      workingParts.push('内置 Demo 真实快照照常可查');
    } else if (zModeRaw === 'rate_limited') {
      unavailableParts.push('外部检索短时频控，请稍候重试');
    } else if (!isZhihuNormal) {
      unavailableParts.push('实时背调与社区检索当前不可用');
    }
    if (llmDegraded) {
      unavailableParts.push('在线大模型暂不可用');
      workingParts.push('本地规则解析照常运行且不编造缺失项');
    } else {
      workingParts.push('大模型结构化提取照常');
    }
    banner.innerHTML = `
      <span><strong>服务降级影响说明：</strong>${escapeHtml(unavailableParts.join('；'))}；<strong>照常可用：</strong>${escapeHtml(workingParts.join('、'))}。</span>
      <details class="friendly-error-tech"><summary>技术状态</summary><pre>${escapeHtml(`${data.capabilities.llmLabel} | ${data.capabilities.zhihuMessage}`)}</pre></details>
    `;
  } else {
    banner.classList.add('hidden');
    banner.innerHTML = '';
  }

  const freshnessEl = el('heroDataFreshness');
  if (freshnessEl) {
    if (data.demoMeta?.usedSnapshot && data.demoMeta?.snapshotCapturedAt) {
      freshnessEl.textContent = `快照抓取：${data.demoMeta.snapshotCapturedAt} · 税率口径 ${TAX_EDITION}`;
    } else if (zModeRaw === 'live') {
      freshnessEl.textContent = `实时检索完成 · 税率口径 ${TAX_EDITION}`;
    } else {
      freshnessEl.textContent = `降级运行（仅公式与本地规则） · 税率口径 ${TAX_EDITION}`;
    }
  }

  // Tab 3: Extraction & Follow-up
  const llmPill = el('llmModePill');
  llmPill.className = `pill ${data.capabilities?.llmMode === 'live' ? 'pill-ok' : 'pill-warn'}`;
  llmPill.textContent = data.capabilities?.llmMode === 'live' ? '模型在线解析' : '规则降级解析';

  const ext = data.extracted || {};
  const fields = [
    ['产品名称', ext.productName || '未识别'],
    ['材质工艺', ext.material || '未提及（需追问）'],
    ['尺寸规格', ext.specs || '未提及（需追问）'],
    ['数量 MOQ', ext.quantity ? `${ext.quantity} 件` : '缺失（禁止编造）'],
    ['目的国', ext.destinationCountry || 'DE（默认）'],
    ['贸易术语', ext.incoterms || '未提及（需追问）'],
    ['目标单价', ext.targetUnitPriceRmb ? `¥${ext.targetUnitPriceRmb}` : '未提及'],
    ['买家公司', ext.buyerClues?.companyName || '缺失'],
    ['买家官网', ext.buyerClues?.website || '缺失'],
  ];
  el('extractedGrid').innerHTML = fields
    .map(
      ([k, v]) => `
    <div class="kv-item">
      <div class="k">${escapeHtml(k)}</div>
      <div class="v">${escapeHtml(v)}</div>
    </div>`,
    )
    .join('');

  const missing = data.missingFields || [];
  const badgeExt = el('badgeTabExtract');
  if (missing.length > 0) {
    const hasBlocking = missing.some((m) => m.severity === 'blocking');
    badgeExt.className = `tab-badge ${hasBlocking ? 'badge-danger' : 'badge-warn'}`;
    badgeExt.textContent = `缺 ${missing.length} 项`;
  } else {
    badgeExt.className = 'tab-badge badge-ok';
    badgeExt.textContent = '完整';
  }

  el('missingList').innerHTML = missing.length
    ? missing
        .map(
          (m) =>
            `<div class="missing-item ${m.severity === 'blocking' ? 'blocking' : ''}"><strong>${escapeHtml(
              m.label,
            )}</strong>：${escapeHtml(m.reason)}</div>`,
        )
        .join('')
    : '<div class="pill pill-ok">核心报价与背调字段基本完整</div>';

  renderFollowUpBox();
  renderDueDiligence(data.dueDiligence);
  renderHsCandidates(data.hsCandidates, state.selectedHsCode);
  populateParameterInputs(data.defaultParams);
  renderProfitResult(data.profitResult, false);
  renderHiddenCostProvenance(data.hiddenCostProvenance);

  // Right evidence aside: Zhihu + Official + Zhida
  const zhihuPill = el('zhihuModePill');
  const zMode = data.capabilities?.zhihuMode;
  zhihuPill.className = `pill ${zMode === 'live' || zMode === 'snapshot' ? 'pill-ok' : 'pill-warn'}`;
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
      <div class="evidence-card">
        <a href="${escapeHtml(c.source_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.title)}</a>
        <div class="evidence-meta">${escapeHtml(c.author)} · ${escapeHtml(
            c.source_date,
          )} · 赞同 ${c.voteUpCount}</div>
        <div>${escapeHtml(c.excerpt)}</div>
      </div>`,
        )
        .join('')
    : '<div class="muted-small">暂无可验证的知乎社区帖子链接（配置 ZHIHU_ACCESS_SECRET 后将自动拉取真实外贸实战避坑卡片）。</div>';

  el('officialCitationsList').innerHTML = (data.officialCitations || []).length
    ? data.officialCitations
        .map(
          (c) => `
      <div class="evidence-card">
        <a href="${escapeHtml(c.source_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(
            c.source_title,
          )}</a>
        <div class="evidence-meta">${escapeHtml(c.source_date)}</div>
        <div>${escapeHtml(c.value)}</div>
      </div>`,
        )
        .join('')
    : '<div class="muted-small">暂无额外外部搜索源链接；当前采用内置德国/荷兰/新马官方税率口径基准表。</div>';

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

  // Tab 4: Quote & DFM
  el('quoteReadOnlyNotice').textContent = data.quoteAndDfm?.readOnlyNotice || '';
  el('quoteCnPreview').textContent = data.quoteAndDfm?.cnSummary || '';
  el('quoteEnPreview').textContent = data.quoteAndDfm?.enEmailDraft || '';
  el('dfmTipsList').innerHTML = (data.quoteAndDfm?.dfmTips || [])
    .map((tip) => `<li>${escapeHtml(tip)}</li>`)
    .join('');

  // Default to Tab 1 (or Tab 3 if blocking quantity missing so follow-up is immediate? Keep Tab 1 default per spec)
  switchWorkbenchTab('profit');

  // Smoothly scroll to results top
  el('resultsRoot').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function runAnalysisStream({ forceLive = false } = {}) {
  clearFriendlyError();
  const inquiryText = el('inquiryInput').value.trim();
  if (!inquiryText) {
    showFriendlyError({
      title: '请先输入买家询盘内容',
      message: '你可以直接粘贴英文/中文询盘，或点击下方按钮一键体验内置典型案例。',
      actions: state.demos[0]
        ? [
            {
              label: '填入案例 1 试试',
              onClick: () => {
                state.selectedDemoId = state.demos[0].id;
                el('inquiryInput').value = state.demos[0].inquiryText;
                renderDemoCards();
                clearFriendlyError();
              },
            },
          ]
        : [],
    });
    return;
  }

  if (inquiryText.length > MAX_INQUIRY_CHARS) {
    showFriendlyError({
      title: '询盘文本过长，建议精简后再测算',
      message: `当前输入 ${inquiryText.length} 字，超过单次建议上限 ${MAX_INQUIRY_CHARS} 字，可能导致响应变慢或截断。建议只保留核心产品、数量、报价与买家公司信息。`,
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

  setInputCollapsed(false);
  const btn = el('analyzeBtn');
  btn.disabled = true;
  btn.textContent = forceLive ? '实时重抓中…' : '分析中…';
  setProgress('extracting', forceLive ? '正在强制实时重抓分析流…' : '正在连接分析流…');

  try {
    const response = await fetch('/api/analyze/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        inquiryText,
        fastMode: el('fastModeToggle').checked,
        forceLive,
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
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() || '';

      for (const block of blocks) {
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
    const rawMsg = String(err?.message || '未知网络错误');
    const isTimeout = /timeout|abort/i.test(rawMsg);
    const isNetwork = /failed to fetch|network/i.test(rawMsg);
    showFriendlyError({
      title: isTimeout ? '分析响应超时' : isNetwork ? '网络连接已断开' : '本次分析未能完成',
      message: isTimeout
        ? '当前模型或外部检索响应较慢，建议点击「重试分析」，或勾选「极速背调模式」缩短等待时间。'
        : isNetwork
          ? '请检查当前网络连接后点击「重试分析」；若你正在使用代理，可尝试直连后重试。'
          : '服务暂时遇到波动，请点击「重试分析」，或先使用内置 Demo 查看完整测算演示。',
      actions: [
        {
          label: '重试分析',
          onClick: () => runAnalysisStream({ forceLive }),
        },
        ...(state.demos[0]
          ? [
              {
                label: '切换内置案例 1',
                onClick: () => {
                  state.selectedDemoId = state.demos[0].id;
                  el('inquiryInput').value = state.demos[0].inquiryText;
                  renderDemoCards();
                  clearFriendlyError();
                },
              },
            ]
          : []),
      ],
      techDetail: rawMsg,
    });
  } finally {
    btn.disabled = false;
    btn.textContent = '开始双源分析与测算';
  }
}

async function recheckDueDiligence() {
  const companyName = el('ddCompanyInput').value.trim();
  const website = el('ddWebsiteInput').value.trim();
  const btn = el('recheckDdBtn');
  btn.disabled = true;
  const origText = btn.textContent;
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
    }
  } finally {
    btn.disabled = false;
    btn.textContent = origText;
  }
}

// Event bindings
el('analyzeBtn').addEventListener('click', () => runAnalysisStream({ forceLive: false }));
el('forceLiveBtn').addEventListener('click', () => runAnalysisStream({ forceLive: true }));
el('forceLiveCompactBtn').addEventListener('click', () => runAnalysisStream({ forceLive: true }));
el('expandInputBtn').addEventListener('click', () => setInputCollapsed(false));
el('recheckDdBtn').addEventListener('click', recheckDueDiligence);

el('jumpToDdBtn').addEventListener('click', () => {
  switchWorkbenchTab('dd');
  el('panel-dd').scrollIntoView({ behavior: 'smooth', block: 'start' });
});

el('jumpToProfitBtn').addEventListener('click', () => {
  switchWorkbenchTab('profit');
  el('panel-profit').scrollIntoView({ behavior: 'smooth', block: 'start' });
});

document.querySelectorAll('.wb-tab').forEach((btn) => {
  btn.addEventListener('click', () => switchWorkbenchTab(btn.dataset.wbTab));
});

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.activeFollowUpTab = btn.dataset.tab;
    renderFollowUpBox();
  });
});

el('copyFollowUpCn').addEventListener('click', (e) =>
  copyText(state.result?.followUp?.cnText, e.currentTarget),
);
el('copyFollowUpEn').addEventListener('click', (e) =>
  copyText(state.result?.followUp?.enText, e.currentTarget),
);
el('copyQuoteCn').addEventListener('click', (e) =>
  copyText(state.result?.quoteAndDfm?.cnSummary, e.currentTarget),
);
el('copyQuoteEn').addEventListener('click', (e) =>
  copyText(state.result?.quoteAndDfm?.enEmailDraft, e.currentTarget),
);

// Clear Demo highlight when user manually edits inquiry text
el('inquiryInput').addEventListener('input', () => {
  const val = el('inquiryInput').value.trim();
  const matched = state.demos.find((d) => d.inquiryText.trim() === val);
  const nextId = matched ? matched.id : null;
  if (nextId !== state.selectedDemoId) {
    state.selectedDemoId = nextId;
    renderDemoCards();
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
      fetch('/api/recalculate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          params: { countryCode: code, quantity: Number(el('paramQty').value) || 1 },
          categoryKey: state.result.extracted?.categoryKey || 'general_creative',
        }),
      })
        .then((r) => r.json())
        .then((res) => {
          if (res.ok) {
            state.result.hsCandidates = res.hsCandidates;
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
  markParamModified('paramReturnSlider');
  recalculateProfit(true);
});

// Accessible native <dialog> bindings (Esc, backdrop click, close button)
function bindDialog(triggerId, dialogId) {
  const trigger = el(triggerId);
  const dialog = el(dialogId);
  if (!trigger || !dialog) return;
  trigger.addEventListener('click', () => {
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

bindDialog('openTermsBtn', 'termsDialog');
bindDialog('openPrivacyBtn', 'privacyDialog');
bindDialog('openChangelogBtn', 'changelogDialog');
bindDialog('openFeedbackBtn', 'feedbackDialog');

document.querySelectorAll('.feedback-type-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const issueType = btn.dataset.issueType || '结论反馈';
    const caseLabel = state.result?.demoMeta?.id || '自定义询盘（未附带原文）';
    const title = encodeURIComponent(`[结论纠错] ${issueType}`);
    const body = encodeURIComponent(
      `问题类型：${issueType}\n触发场景：${caseLabel}\n版本：v1.2.0\n\n请补充你认为有误的具体数字或链接（请勿粘贴客户隐私或完整敏感询盘）：\n`,
    );
    window.open(`${GITHUB_ISSUES_URL}?title=${title}&body=${body}`, '_blank', 'noopener,noreferrer');
    const dialog = el('feedbackDialog');
    if (dialog?.open) dialog.close();
  });
});

loadHealthAndDemos();
