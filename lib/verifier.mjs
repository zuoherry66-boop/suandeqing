/**
 * Honesty redline & compliance validator for 「算得清」.
 * - Enforces source_url binding on verified/abnormal items.
 * - Preserves split degraded states (quota_exhausted vs no_public_record vs missing_entity).
 * - Blocks forbidden absolute/defamatory terms (靠谱 / 骗子 / 无风险 / 正常经营).
 */

export function normalizeUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  try {
    const parsed = new URL(raw.trim());
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return raw.trim();
  }
}

const FORBIDDEN_DD_WORDS = /(靠谱|骗子|无风险|完全正常|绝对安全|可靠无误|无不良记录|没问题|正常经营)/;

const NON_VERIFIED_STATES = new Set([
  'no_public_record',
  'quota_exhausted',
  'rate_limited',
  'missing_key',
  'missing_entity',
  'search_error',
  'unverified',
]);

export function verifyEvidenceItem(item, allowedUrlSet) {
  const cloned = {
    value: item?.value ?? '公开渠道无法确认（未检索到公开记录）',
    source_title: item?.source_title ?? '',
    source_url: item?.source_url ?? '',
    source_date: item?.source_date ?? '',
    status: item?.status ?? 'no_public_record',
    statusLabel: item?.statusLabel ?? '',
    downgradedReason: null,
  };

  if (cloned.status === 'user_assumption') {
    return cloned;
  }

  const normalized = normalizeUrl(cloned.source_url);
  if (cloned.status === 'verified' || cloned.status === 'abnormal_found') {
    if (!normalized || !allowedUrlSet.has(normalized)) {
      cloned.status = 'no_public_record';
      cloned.statusLabel = '公开渠道无法确认';
      cloned.source_url = '';
      cloned.downgradedReason = '缺失本次检索真实返回的 source_url，代码已强制降级为「公开渠道无法确认」';
      cloned.value = '公开渠道无法确认（未在本次工具检索来源中核验到有效链接）';
    }
  }

  if (NON_VERIFIED_STATES.has(cloned.status)) {
    if (!cloned.value || FORBIDDEN_DD_WORDS.test(String(cloned.value))) {
      cloned.value =
        cloned.status === 'quota_exhausted'
          ? '今日实时搜索额度已用尽，请查看内置真实快照或次日重试'
          : '公开渠道无法确认（未检索到公开记录）';
    }
  } else if (FORBIDDEN_DD_WORDS.test(String(cloned.value))) {
    cloned.value = String(cloned.value).replace(FORBIDDEN_DD_WORDS, '需人工复核');
  }

  if (!cloned.statusLabel) {
    const labelMap = {
      verified: '已核验到公开记录',
      abnormal_found: '检索到需复核的公开异常',
      no_public_record: '公开渠道无法确认',
      quota_exhausted: '未核验（额度）',
      rate_limited: '未核验（额度）',
      missing_key: '未配置检索密钥',
      missing_entity: '公开渠道无法确认',
      search_error: '检索接口异常',
      unverified: '公开渠道无法确认',
    };
    cloned.statusLabel = labelMap[cloned.status] || '公开渠道无法确认';
  }

  return cloned;
}

export function enforceHonestyPolicy(payload, allowedUrls = []) {
  const allowedUrlSet = new Set(allowedUrls.map(normalizeUrl).filter(Boolean));
  let downgradedCount = 0;

  if (payload.dueDiligence?.items) {
    payload.dueDiligence.items = payload.dueDiligence.items.map((item) => {
      const checked = verifyEvidenceItem(item, allowedUrlSet);
      if (checked.downgradedReason) downgradedCount += 1;
      return {
        ...item,
        ...checked,
      };
    });
  }

  if (Array.isArray(payload.zhihuEvidenceCards)) {
    payload.zhihuEvidenceCards = payload.zhihuEvidenceCards.filter((card) => {
      const url = normalizeUrl(card?.source_url);
      return Boolean(url && allowedUrlSet.has(url));
    });
  }

  if (Array.isArray(payload.officialCitations)) {
    payload.officialCitations = payload.officialCitations.map((item) => {
      const checked = verifyEvidenceItem(item, allowedUrlSet);
      if (checked.downgradedReason) downgradedCount += 1;
      return { ...item, ...checked };
    });
  }

  if (payload.dueDiligence) {
    const items = payload.dueDiligence.items || [];
    const hasAbnormal = items.some((item) => item.status === 'abnormal_found');
    const allQuotaOrRateLimited =
      items.length > 0 && items.every((item) => item.status === 'quota_exhausted' || item.status === 'rate_limited');
    const verifiedCount = items.filter((item) => item.status === 'verified').length;
    const redFlags = payload.dueDiligence.redFlags || [];

    if (allQuotaOrRateLimited) {
      payload.dueDiligence.riskLevel = 'quota_exhausted';
      payload.dueDiligence.riskLabel = '今日实时检索额度已用尽，未能完成核验';
    } else if (hasAbnormal) {
      payload.dueDiligence.riskLevel = 'high';
      payload.dueDiligence.riskLabel = '检索到需复核的公开异常';
    } else if (redFlags.length > 0) {
      payload.dueDiligence.riskLevel = 'high';
      payload.dueDiligence.riskLabel = '交易条款存在需复核红旗';
    } else if (verifiedCount === 0) {
      payload.dueDiligence.riskLevel = 'unknown';
      payload.dueDiligence.riskLabel = '公开渠道无法确认';
    } else if (verifiedCount < items.length) {
      payload.dueDiligence.riskLevel = 'partial';
      payload.dueDiligence.riskLabel = '已核验部分公开记录（其余无法确认）';
    } else {
      payload.dueDiligence.riskLevel = 'verified';
      payload.dueDiligence.riskLabel = '已核验到公开记录';
    }
  }

  payload.verificationSummary = {
    allowedSourceCount: allowedUrlSet.size,
    downgradedCount,
    enforcedAt: new Date().toISOString(),
  };

  return payload;
}
