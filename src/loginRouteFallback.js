const LOGIN_RETRYABLE_STATUS = new Set([408, 425, 502, 503, 504]);

async function requestWithTimeout(fetchImpl, url, options, timeoutMs) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted) {
      const timeoutError = new Error(`登录请求超过 ${Math.round(timeoutMs / 1000)} 秒仍未响应`);
      timeoutError.code = 'OURHOME_LOGIN_TIMEOUT';
      timeoutError.cause = error;
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Login is a stateless token-minting operation. It may use the configured
 * alternate route only when the primary cannot be reached or returns a gateway /
 * timeout response. Authentication failures and rate limits are never retried.
 */
export async function fetchLoginWithFallback({
  primaryUrl,
  alternateUrl,
  password,
  fetchImpl = globalThis.fetch,
  timeoutMs = 6500,
} = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('当前环境不支持网络请求');
  if (!primaryUrl) throw new TypeError('缺少主线路登录地址');

  const options = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  };

  let primaryResponse = null;
  let primaryError = null;
  try {
    primaryResponse = await requestWithTimeout(fetchImpl, primaryUrl, options, timeoutMs);
    if (!LOGIN_RETRYABLE_STATUS.has(primaryResponse.status)) return primaryResponse;
  } catch (error) {
    primaryError = error;
  }

  if (!alternateUrl || alternateUrl === primaryUrl) {
    if (primaryResponse) return primaryResponse;
    throw primaryError;
  }

  try {
    return await requestWithTimeout(fetchImpl, alternateUrl, options, timeoutMs);
  } catch (alternateError) {
    if (primaryResponse) return primaryResponse;
    const error = new Error('主线路和备用线路都无法连接到云端，请切换网络后重试。');
    error.code = 'OURHOME_LOGIN_NETWORK_UNAVAILABLE';
    error.cause = primaryError || alternateError;
    error.alternateCause = alternateError;
    throw error;
  }
}
