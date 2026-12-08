export function canUseAlternateBackend({
  primaryBase,
  alternateBase,
  url,
  method = 'GET',
  hasSignal = false,
} = {}) {
  const primary = String(primaryBase || '').replace(/\/$/, '');
  const alternate = String(alternateBase || '').replace(/\/$/, '');
  const requestUrl = String(url || '');
  const normalizedMethod = String(method || 'GET').toUpperCase();

  if (!primary || !alternate || primary === alternate) return false;
  if (normalizedMethod !== 'GET' || hasSignal) return false;
  return requestUrl === primary || requestUrl.startsWith(`${primary}/`);
}
