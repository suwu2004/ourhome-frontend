const DEFAULT_BACKGROUND_FIELDS = Object.freeze([
  'my_avatar_url',
  'partner_avatar_url',
  'bg_image_url',
  'home_bg_day_image_url',
  'home_bg_night_image_url',
  'home_memo_bg_image_url',
  'whisper_bg_image_url',
]);

export function proxyPrivateBackgroundUrl(value, backendBase = '/api') {
  if (typeof value !== 'string' || !value) return value;
  try {
    const source = new URL(value);
    const prefix = '/storage/v1/object/sign/uploads/';
    if (
      source.protocol !== 'https:'
      || !source.hostname.endsWith('.supabase.co')
      || !source.pathname.startsWith(prefix)
      || !source.pathname.slice(prefix.length)
      || !source.searchParams.has('token')
    ) return value;

    const base = String(backendBase || '/api').replace(/\/+$/, '');
    return `${base}/media-proxy?url=${encodeURIComponent(source.toString())}`;
  } catch {
    return value;
  }
}

export function proxyPrivateBackgroundSettings(settings, backendBase = '/api') {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return settings;
  let changed = false;
  const next = { ...settings };
  DEFAULT_BACKGROUND_FIELDS.forEach(field => {
    const proxied = proxyPrivateBackgroundUrl(settings[field], backendBase);
    if (proxied !== settings[field]) {
      next[field] = proxied;
      changed = true;
    }
  });
  return changed ? next : settings;
}

export { DEFAULT_BACKGROUND_FIELDS };
