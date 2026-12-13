const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export const POST_ONLY_API_PATHS = new Set([
  '/chat/stream',
  '/chat/guest-stream',
  '/voice/transcribe',
  '/voice/speak',
  '/files/extract',
  '/images/generate',
  '/videos/generate',
  '/videos/enhance-prompt',
  '/preview/session',
  '/payments/manual/submit',
  '/auth/login',
  '/auth/logout',
  '/auth/register',
  '/auth/firebase',
  '/auth/admin-login',
  '/auth/claim-admin',
  '/auth/phone-login',
  '/auth/phone-register',
  '/auth/identify',
  '/auth/session/refresh',
  '/auth/password-reset/request',
  '/auth/password-reset/confirm',
  '/admin/manual-payment-config',
  '/admin/gateway-config',
  '/admin/settings',
]);

export interface RedirectRetryCheckParams {
  method?: string;
  status: number;
  redirected?: boolean;
  contentType?: string | null;
  errorCode?: string;
  errorMessage?: string;
  isHtmlResponse?: boolean;
}

/**
 * Detects when an upstream reverse proxy (such as Cloud Run / AI Studio cookie-check
 * redirects) intercepted an API mutation (POST/PATCH/PUT/DELETE) with a 302 redirect,
 * downgrading it to a GET request that either returns HTML or hits a 404/405 handler.
 */
export function shouldRetryRedirectedMutation(params: RedirectRetryCheckParams): boolean {
  const normalizedMethod = (params.method || 'GET').trim().toUpperCase();
  if (!MUTATION_METHODS.has(normalizedMethod)) {
    return false;
  }

  if (params.errorCode === 'METHOD_DOWNGRADED_RETRY') {
    return true;
  }

  const isHtmlContent =
    Boolean(params.isHtmlResponse) ||
    Boolean(params.contentType && /text\/html/i.test(params.contentType));

  if (params.redirected && (params.status === 404 || params.status === 405 || isHtmlContent)) {
    return true;
  }

  if (params.status === 404 && /api endpoint not found/i.test(params.errorMessage || '')) {
    return true;
  }

  if (isHtmlContent && params.status >= 200 && params.status < 500) {
    return true;
  }

  return false;
}

export function isMethodDowngradedApiPath(method: string, apiSubPath: string): boolean {
  if (method.trim().toUpperCase() !== 'GET') return false;
  const normalizedPath = apiSubPath.replace(/\/+$/, '') || '/';
  return POST_ONLY_API_PATHS.has(normalizedPath);
}

export function formatProxyRecoveryError(
  rawMessage: string,
  errorCode?: string,
  isHtmlResponse?: boolean
): string {
  if (
    errorCode === 'METHOD_DOWNGRADED_RETRY' ||
    isHtmlResponse ||
    /api endpoint not found/i.test(rawMessage)
  ) {
    return 'Connection refreshed after inactivity. Please tap send again or reload the app.';
  }
  return rawMessage;
}
