/**
 * OAuth module placeholder (v1 disabled per product decision).
 * Reserved interface for future hackathon/production OAuth integration.
 */
export function createOAuthStub() {
  return {
    enabled: false,
    status() {
      return { enabled: false, authenticated: false, reason: 'OAUTH_DISABLED_IN_V1' };
    },
    start() {
      throw new Error('OAuth is disabled in v1');
    },
    callback() {
      throw new Error('OAuth is disabled in v1');
    },
    logout() {
      return { ok: true };
    },
  };
}
