const state = {
  demos: [],
  result: null,
  activeFollowUpTab: 'followup-cn',
  selectedHsCode: null,
};

const el = (id) => document.getElementById(id);

function formatRmb(num) {
  if (num === null || num === undefined || Number.isNaN(Number(num))) return '—';
  return `¥${Math.round(Number(num)).toLocaleString('zh-CN')}`;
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
    btn.textContent = '已复制';
    setTimeout(() => {
      btn.textContent = orig;
    }, 1500);
  } catch {
    alert('复制失败，请手动选中文本复制');
  }
}

async function loadHealthAndDemos() {
  try {
    const [healthRes, demosRes] = await Promise.all([
      fetch('/api/health').then((r) => r.json()),
      fetch('/api/demos').then((r) => r.json()),
    ]);

    const badges = [];
    badges.push(
      healthRes.zhihuConfigured
        ? '<span class="pill pill-ok">知乎检索：在线</span>'
        : '<span class="pill pill-warn">知乎检索：降级模式（缺密钥）</span>',
    );
    badges.push(
      healthRes.llmConfigured
        ? `<span class="pill pill-ok">模型：${escapeHtml(healthRes.llmPrimaryName || '在线')}</span>`
        : '<span class="pill pill-warn">模型：规则降级（缺密钥）</span>',
    );
    if (healthRes.snapshots?.available) {
      badges.push(
        `<span class="pill pill-ok">内置快照：${escapeHtml(healthRes.snapshots.capturedAt || '已就绪')}</span>`,
      );
    }
    badges.push('<span class="pill pill-muted">OAuth：v1 已关闭</span>');
    el('healthBadges').innerHTML = badges.join('');

    state.demos = demosRes.demos || [];
    const bar = el('demoBar');
    bar.innerHTML = '';
    for (const demo of state.demos) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'demo-btn';
      btn.textContent = `${demo.label}`;
      btn.addEventListener('click', () => {
        el('inquiryInput').value = demo.inquiryText;
      });
      bar.appendChild(btn);
    }
    if (state.demos[0] && !el('inquiryInput').value.trim()) {
      el('inquiryInput').value = state.demos[0].inquiryText;
    }
  } catch (err) {
    el('healthBadges').innerHTML = '<span class="pill pill-danger">健康检查失败</span>';
  }
}

function setProgress(stepKey, message) {
  const stepper = el('progressStepper');
  const msgEl = el('progressMessage');
  stepper.classList.remove('hidden');
  msgEl.classList.remove('hidden');
  msgEl.textContent = message || '';

  const order = ['extracting', 'searching', 'calculating', 'drafting', 'done'];
  const currentIdx = order.indexOf(stepKey);
  stepper.querySelectorAll('.step').forEach((node) => {
    const idx = order.indexOf(node.dataset.step);
    node.classList.remove('active', 'done');
    if (stepKey === 'done' || idx < currentIdx) node.classList.add('done');
    else if (idx === currentIdx) node.classList.add('active');
  });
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
  const pill = el('riskLevelPill');
  pill.className = `pill ${riskInfo.cls}`;
  pill.textContent = riskInfo.text;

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

  el('ddItemsGrid').innerHTML = (dd.items || [])
    .map((item) => {
      const badgeCls =
        item.status === 'verified'
          ? 'pill-ok'
          : item.status === 'abnormal_found'
            ? 'pill-danger'
            : 'pill-warn';
      const badgeText = item.statusLabel || (item.status === 'verified' ? '已核验到公开记录' : '公开渠道无法确认');
      const linkHtml = item.source_url
        ? `<a href="${escapeHtml(item.source_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(
            item.source_title || '查看公开来源',
          )}</a>`
        : item.status === 'quota_exhausted'
          ? '今日实时搜索额度已用尽（请查看内置快照或次日重试）'
          : '无公开来源链接';
      return `
        <div class="dd-card">
          <div class="dd-card-head">
            <span>${escapeHtml(item.label)}</span>
            <span class="pill ${badgeCls}">${escapeHtml(badgeText)}</span>
          </div>
          <div class="dd-card-body">${escapeHtml(item.value)}</div>
          <div class="dd-card-meta">${linkHtml}${item.source_date ? ` · ${escapeHtml(item.source_date)}` : ''}</div>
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
        <div class="hs-card ${isSelected ? 'selected' : ''}" data-hs="${escapeHtml(c.hsCode)}" data-duty="${(c.dutyRate * 100).toFixed(1)}">
          <div><strong>HS ${escapeHtml(c.hsCode)}</strong> · 关税 <strong>${(c.dutyRate * 100).toFixed(1)}%</strong></div>
          <div style="font-size:13px;margin-top:4px;">${escapeHtml(c.title)}</div>
          <div class="muted" style="font-size:12px;margin-top:4px;">${escapeHtml(c.note)}</div>
        </div>
      `;
    })
    .join('');

  el('hsCandidatesGrid').querySelectorAll('.hs-card').forEach((card) => {
    card.addEventListener('click', () => {
      state.selectedHsCode = card.dataset.hs;
      el('paramDutyPct').value = card.dataset.duty;
      renderHsCandidates(state.result.hsCandidates, state.selectedHsCode);
      recalculateProfit();
    });
  });
}

function renderProfitResult(profitResult) {
  const insufficientBox = el('profitInsufficientBox');
  const kpiGrid = el('kpiGrid');
  const vatNote = el('vatCashflowNote');
  const tableWrap = el('scenariosTableWrap');

  if (!profitResult || profitResult.status !== 'calculated') {
    insufficientBox.classList.remove('hidden');
    insufficientBox.textContent = profitResult?.message || '缺少关键参数，请在上方输入数量后再算账。';
    kpiGrid.innerHTML = '';
    vatNote.textContent = '';
    tableWrap.innerHTML = '';
    return;
  }

  insufficientBox.classList.add('hidden');
  const { breakdown, summary, scenarios } = profitResult;
  const profitCls = summary.isLossAtBase ? 'kpi-loss' : 'kpi-highlight';

  kpiGrid.innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">CIF 完税基数</div>
      <div class="kpi-value">${formatRmb(summary.cifRmb)}</div>
      <div class="kpi-sub">货值 ${formatRmb(breakdown.goodsValueRmb)} + 运保</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">进口关税</div>
      <div class="kpi-value">${formatRmb(summary.dutyRmb)}</div>
      <div class="kpi-sub">CIF × ${(profitResult.inputs.dutyRate * 100).toFixed(1)}%</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">${escapeHtml(breakdown.vatLabel)}</div>
      <div class="kpi-value">${formatRmb(summary.importVatCashflowRmb)}</div>
      <div class="kpi-sub">${breakdown.vatIncludedInCost ? '已计入成本' : '单列现金流 · 不计入成本'}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">预期总收入</div>
      <div class="kpi-value">${formatRmb(summary.revenueRmb)}</div>
      <div class="kpi-sub">${profitResult.inputs.quantity} 件</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">基准总成本</div>
      <div class="kpi-value">${formatRmb(summary.totalCostRmb)}</div>
      <div class="kpi-sub">含隐性风险与合规</div>
    </div>
    <div class="kpi-card ${profitCls}">
      <div class="kpi-label">基准净利润（率）</div>
      <div class="kpi-value">${formatRmb(summary.profitRmb)}（${summary.marginPct}%）</div>
      <div class="kpi-sub">盈亏平衡价 ¥${summary.breakEvenUnitPriceRmb}/件</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">三档利润区间</div>
      <div class="kpi-value">${formatRmb(summary.profitRangeMinRmb)} ～ ${formatRmb(summary.profitRangeMaxRmb)}</div>
      <div class="kpi-sub">保守 ～ 乐观</div>
    </div>
  `;

  vatNote.textContent = `税制口径说明（${profitResult.countryName}）：${breakdown.vatNote}`;

  const rows = [scenarios.conservative, scenarios.base, scenarios.optimistic];
  tableWrap.innerHTML = `
    <table class="scenarios">
      <thead>
        <tr>
          <th>档位</th>
          <th>退货损耗率</th>
          <th>汇损率</th>
          <th>查验/杂费</th>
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
            (r) => `
          <tr>
            <td><strong>${escapeHtml(r.label)}</strong></td>
            <td>${(r.returnRate * 100).toFixed(1)}%（${formatRmb(r.returnLossRmb)}）</td>
            <td>${(r.fxLossRate * 100).toFixed(1)}%（${formatRmb(r.fxLossRmb)}）</td>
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

function populateParameterInputs(params) {
  if (!params) return;
  el('countrySelect').value = params.countryCode || 'DE';
  el('paramQty').value = params.quantity ?? '';
  el('tagQty').textContent = params.quantity ? '已提取' : '缺失';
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
}

async function recalculateProfit() {
  if (!state.result) return;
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
    renderProfitResult(res.profitResult);
  }
}

function renderHiddenCostProvenance(items) {
  const wrap = el('hiddenCostProvenanceWrap');
  if (!wrap) return;
  if (!items || items.length === 0) {
    wrap.innerHTML = '';
    return;
  }
  wrap.innerHTML = `
    <div class="section-label"><strong>隐性成本依据与知乎实战溯源：</strong></div>
    <div class="provenance-grid">
      ${items
        .map(
          (item) => `
        <div class="provenance-card">
          <div><strong>${escapeHtml(item.label)}</strong></div>
          <div class="muted" style="margin:3px 0;">${escapeHtml(item.basis)}</div>
          ${
            item.source_url
              ? `<div><a href="${escapeHtml(item.source_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(
                  item.source_title,
                )}</a>（${escapeHtml(item.source_year || item.source_date)}）</div>
                 <div class="muted" style="margin-top:3px;">${escapeHtml(item.excerpt)}</div>`
              : ''
          }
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
  el('resultsRoot').classList.remove('hidden');

  const snapshotBanner = el('snapshotBanner');
  const forceLiveBtn = el('forceLiveBtn');
  if (data.demoMeta?.usedSnapshot) {
    snapshotBanner.classList.remove('hidden');
    snapshotBanner.textContent = `真实接口快照 · 抓取于 ${data.demoMeta.snapshotCapturedAt}（内置 Demo 默认读取真实抓取快照以保护日额度，可点击上方「强制实时重抓」刷新）`;
    forceLiveBtn.classList.remove('hidden');
  } else {
    snapshotBanner.classList.add('hidden');
    if (data.demoMeta) forceLiveBtn.classList.remove('hidden');
    else forceLiveBtn.classList.add('hidden');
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
  const isZhihuNormal = ['live', 'snapshot'].includes(data.capabilities?.zhihuMode);
  if (!isZhihuNormal || data.capabilities?.llmMode === 'degraded') {
    banner.classList.remove('hidden');
    banner.textContent = `运行状态提示：${data.capabilities.llmLabel} ｜ ${data.capabilities.zhihuMessage}（严禁伪造来源或编造缺失数量）`;
  } else {
    banner.classList.add('hidden');
  }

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

  el('missingList').innerHTML = (data.missingFields || []).length
    ? data.missingFields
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
  renderProfitResult(data.profitResult);
  renderHiddenCostProvenance(data.hiddenCostProvenance);

  const zhihuPill = el('zhihuModePill');
  const zMode = data.capabilities?.zhihuMode;
  zhihuPill.className = `pill ${zMode === 'live' || zMode === 'snapshot' ? 'pill-ok' : 'pill-warn'}`;
  zhihuPill.textContent =
    zMode === 'snapshot'
      ? `真实接口快照 · ${data.demoMeta?.snapshotCapturedAt || ''}`
      : zMode === 'live'
        ? '知乎社区实时检索'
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
        <div class="muted" style="font-size:11px;margin:2px 0 6px;">${escapeHtml(c.author)} · ${escapeHtml(
            c.source_date,
          )} · 赞同 ${c.voteUpCount}</div>
        <div>${escapeHtml(c.excerpt)}</div>
      </div>`,
        )
        .join('')
    : '<div class="muted">暂无可验证的知乎社区帖子链接（配置 ZHIHU_ACCESS_SECRET 后将自动拉取真实外贸实战避坑卡片）。</div>';

  el('officialCitationsList').innerHTML = (data.officialCitations || []).length
    ? data.officialCitations
        .map(
          (c) => `
      <div class="evidence-card">
        <a href="${escapeHtml(c.source_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(
            c.source_title,
          )}</a>
        <div class="muted" style="font-size:11px;">${escapeHtml(c.source_date)}</div>
        <div style="margin-top:4px;">${escapeHtml(c.value)}</div>
      </div>`,
        )
        .join('')
    : '<div class="muted">暂无额外外部搜索源链接；当前采用内置德国/荷兰/新马官方税率口径基准表。</div>';

  const zhidaBox = el('zhidaBox');
  if (data.zhidaSupplement?.content) {
    zhidaBox.classList.remove('hidden');
    zhidaBox.innerHTML = `<strong>${escapeHtml(data.zhidaSupplement.note)}：</strong><div>${escapeHtml(
      data.zhidaSupplement.content,
    )}</div>`;
  } else {
    zhidaBox.classList.add('hidden');
  }

  el('quoteReadOnlyNotice').textContent = data.quoteAndDfm?.readOnlyNotice || '';
  el('quoteCnPreview').textContent = data.quoteAndDfm?.cnSummary || '';
  el('quoteEnPreview').textContent = data.quoteAndDfm?.enEmailDraft || '';
  el('dfmTipsList').innerHTML = (data.quoteAndDfm?.dfmTips || [])
    .map((tip) => `<li>${escapeHtml(tip)}</li>`)
    .join('');
}

function renderFollowUpBox() {
  if (!state.result?.followUp) return;
  el('followUpPreview').textContent =
    state.activeFollowUpTab === 'followup-en'
      ? state.result.followUp.enText
      : state.result.followUp.cnText;
}

async function runAnalysisStream({ forceLive = false } = {}) {
  const inquiryText = el('inquiryInput').value.trim();
  if (!inquiryText) {
    alert('请先输入或选择一个 Demo 询盘内容');
    return;
  }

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
    alert(`分析失败：${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = '开始双源分析与测算';
  }
}

async function recheckDueDiligence() {
  const companyName = el('ddCompanyInput').value.trim();
  const website = el('ddWebsiteInput').value.trim();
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
}

el('analyzeBtn').addEventListener('click', () => runAnalysisStream({ forceLive: false }));
el('forceLiveBtn').addEventListener('click', () => runAnalysisStream({ forceLive: true }));
el('recheckDdBtn').addEventListener('click', recheckDueDiligence);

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
            recalculateProfit();
          }
        });
      return;
    }
    recalculateProfit();
  });
});

el('paramReturnSlider').addEventListener('input', () => {
  el('returnRateVal').textContent = `${Number(el('paramReturnSlider').value).toFixed(1)}%`;
  recalculateProfit();
});

loadHealthAndDemos();
