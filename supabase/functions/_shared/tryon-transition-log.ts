// Transition period only: old storefronts and widgets may not send public_id.
// Never log full identifiers, referrer paths/queries, or raw user agents.

function safeIdPrefix(id: string): string {
  const value = String(id || '');
  // Keep most of the identifier hidden, including for unusually short inputs.
  const length = Math.min(6, Math.floor(value.length / 2));
  return value.slice(0, length).replace(/[^A-Za-z0-9_-]/g, '');
}

function safeOrigin(value: string | null): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function userAgentFamily(ua: string | null): string {
  if (!ua) return 'unknown';
  if (/Edg(?:e|A|iOS)?\//i.test(ua)) return 'Edge';
  if (/OPR\/|Opera/i.test(ua)) return 'Opera';
  if (/SamsungBrowser\//i.test(ua)) return 'Samsung Internet';
  if (/Firefox\/|FxiOS\//i.test(ua)) return 'Firefox';
  if (/Chrome\/|CriOS\//i.test(ua)) return 'Chrome';
  if (/Safari\//i.test(ua)) return 'Safari';
  if (/node|undici|deno|curl|python|axios/i.test(ua)) return 'server';
  return 'other';
}

export function warnMissingTryonPublicId(
  req: Request,
  event: 'tryon_status_missing_public_id' | 'tryon_upload_url_missing_public_id',
  id: string,
): void {
  const origin = safeOrigin(req.headers.get('origin')) ?? safeOrigin(req.headers.get('referer'));
  const payload = {
    event,
    ...(event === 'tryon_status_missing_public_id'
      ? { prediction_id_prefix: safeIdPrefix(id) }
      : {
          image_folder: id.split('/')[0],
          image_id_prefix: safeIdPrefix(id.split('/').slice(1).join('/')),
        }),
    origin,
    user_agent_family: userAgentFamily(req.headers.get('user-agent')),
  };
  console.warn(JSON.stringify(payload));
}
