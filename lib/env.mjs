import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Loads key-value pairs from a local .env file without overriding
 * environment variables already injected by the host or deployment platform.
 */
export function loadDotEnv(projectRoot) {
  const envPath = path.join(projectRoot, '.env');
  if (!existsSync(envPath)) return { loaded: false, path: envPath };

  const content = readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
  return { loaded: true, path: envPath };
}

/**
 * Returns non-secret runtime capability flags for health checks and UI status badges.
 */
export function getRuntimeCapabilities() {
  const zhihuConfigured = Boolean(process.env.ZHIHU_ACCESS_SECRET?.trim());
  const bailianConfigured = Boolean(
    process.env.MODEL_BASE_URL?.trim() && process.env.MODEL_API_KEY?.trim(),
  );
  const freellmConfigured = Boolean(
    process.env.FREELLM_BASE_URL?.trim() && process.env.FREELLM_API_KEY?.trim(),
  );
  const kanshanConfigured = Boolean(
    process.env.KANSHAN_BASE_URL?.trim() && process.env.KANSHAN_API_KEY?.trim(),
  );
  return {
    oauthEnabled: false,
    zhihuConfigured,
    llmConfigured: bailianConfigured || freellmConfigured || kanshanConfigured,
    llmPrimaryConfigured: bailianConfigured,
    llmPrimaryName: bailianConfigured
      ? `百炼 (${process.env.MODEL_NAME?.trim() || 'qwen-flash'})`
      : freellmConfigured
        ? `FreeLLMAPI (${process.env.FREELLM_MODEL?.trim() || 'auto'})`
        : '本地规则降级',
    llmFallbackConfigured: freellmConfigured || kanshanConfigured,
    fastDueDiligence: process.env.DUE_DILIGENCE_FAST_MODE === 'true',
  };
}
