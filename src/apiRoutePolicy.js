function backendSuffix(value, primaryBase) {
  const requestUrl = String(value || '');
  const primary = String(primaryBase || '').replace(/\/$/, '');
  if (!requestUrl || !primary) return null;
  if (requestUrl === primary) return '';
  if (requestUrl.startsWith(`${primary}/`)) return requestUrl.slice(primary.length);

  // Android callers use logical /api/... paths. When the configured base is
  // an absolute backend URL ending in /api, resolve those paths against it.
  try {
    const configured = new URL(primary);
    const prefix = configured.pathname.replace(/\/$/, '') || '/';
    if (requestUrl === prefix) return '';
    if (prefix !== '/' && requestUrl.startsWith(`${prefix}/`)) {
      return requestUrl.slice(prefix.length);
    }
  } catch {
    // Relative bases such as /api are handled by the exact-prefix case above.
  }
  return null;
}

export function resolveBackendUrl(value, primaryBase, targetBase = primaryBase) {
  const suffix = backendSuffix(value, primaryBase);
  if (suffix === null) return String(value || '');
  return `${String(targetBase || '').replace(/\/$/, '')}${suffix}`;
}

export function canUseAlternateBackend({
  primaryBase,
  alternateBase,
  url,
  method = 'GET',
  hasSignal = false,
} = {}) {
  const primary = String(primaryBase || '').replace(/\/$/, '');
  const alternate = String(alternateBase || '').replace(/\/$/, '');
  const normalizedMethod = String(method || 'GET').toUpperCase();

  if (!primary || !alternate || primary === alternate) return false;
  if (normalizedMethod !== 'GET' || hasSignal) return false;
  return backendSuffix(url, primary) !== null;
}
