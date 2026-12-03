/**
 * Detección automática de nuevas versiones desplegadas en Vercel CDN (0 bytes de Supabase Egress)
 * y bus local de eventos para refrescar vistas cuando llegan cambios remotos de datos.
 */

const DATA_UPDATED_EVENT = 'hr:data-updated';
let lastVersionCheckAt = 0;

export function getCurrentBuildId() {
  return typeof __APP_BUILD_ID__ !== 'undefined' ? String(__APP_BUILD_ID__) : 'dev';
}

export async function checkAppVersionUpdate({ minIntervalMs = 20000 } = {}) {
  if (typeof window === 'undefined' || !import.meta.env?.PROD) {
    return { hasUpdate: false };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { hasUpdate: false };
  }

  const now = Date.now();
  if (now - lastVersionCheckAt < minIntervalMs) {
    return { hasUpdate: false };
  }
  lastVersionCheckAt = now;

  try {
    const resp = await fetch(`/version.json?t=${now}`, {
      method: 'GET',
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
    });
    if (!resp.ok) return { hasUpdate: false };
    const ct = resp.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return { hasUpdate: false };
    const json = await resp.json();
    const remoteBuildId = json?.buildId ? String(json.buildId) : '';
    const localBuildId = getCurrentBuildId();

    if (remoteBuildId && localBuildId !== 'dev' && remoteBuildId !== localBuildId) {
      return { hasUpdate: true, remoteBuildId };
    }
    return { hasUpdate: false };
  } catch {
    return { hasUpdate: false };
  }
}

export function emitDataUpdated(scope = 'all') {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(DATA_UPDATED_EVENT, { detail: { scope } }));
}

export function subscribeDataUpdated(scopes, handler) {
  if (typeof window === 'undefined' || typeof handler !== 'function') return () => {};
  const list = Array.isArray(scopes) ? scopes : [scopes];
  const listener = (event) => {
    const scope = event?.detail?.scope || 'all';
    if (scope === 'all' || list.includes(scope)) {
      handler(scope);
    }
  };
  window.addEventListener(DATA_UPDATED_EVENT, listener);
  return () => window.removeEventListener(DATA_UPDATED_EVENT, listener);
}
