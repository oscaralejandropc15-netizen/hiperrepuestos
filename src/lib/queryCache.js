import { supabase } from './supabaseClient';
import { emitDataUpdated } from './versionSync';

/**
 * Caché en memoria + deduplicación de peticiones concurrentes para minimizar
 * el consumo de Egress, Log Ingestion y queries en el Plan Gratuito de Supabase.
 */

const cacheStore = new Map();
const inFlightStore = new Map();

export const PRODUCTOS_LIST_COLUMNS =
  'id, codigo_corto, referencia, descripcion, linea, sublinea, marca, marca_producto, modelo_vehiculo, unidad, medidas, imagen_url, costo_usd, precio_detal_usd, aplica_iva, stock, ubicacion_fisica, updated_at';

export const GUIAS_HISTORIAL_COLUMNS =
  '*, items:items_guia(id, producto_id, cantidad, descripcion, precio_unitario_usd)';

const CATALOGO_CACHE_KEY = 'catalogo:productos';
const CORRELATIVO_CACHE_KEY = 'correlativo:siguiente';
const HISTORIAL_CACHE_KEY = 'historial:guias';
const HISTORIAL_ANULADAS_CACHE_KEY = 'historial:anuladas';
const CXC_CACHE_KEY = 'cxc:lista';
const RECEPCIONES_CACHE_KEY = 'recepciones:lista';
const EQUIVALENCIAS_CACHE_PREFIX = 'equivalencias:';

const DEFAULT_CATALOGO_LIMIT = 1000;
const CATALOGO_SOFT_TTL_MS = 2 * 60 * 1000;
const CATALOGO_HARD_TTL_MS = 12 * 60 * 60 * 1000;
const CORRELATIVO_TTL_MS = 3 * 60 * 1000;
const ANULADAS_TTL_MS = 10 * 60 * 1000;
const CXC_TTL_MS = 5 * 60 * 1000;
const RECEPCIONES_TTL_MS = 3 * 60 * 1000;
const EQUIVALENCIAS_TTL_MS = 10 * 60 * 1000;
const CATALOGO_LOCAL_KEY = 'hr_sb_catalogo_v2';
const SESSION_CACHE_PREFIX = 'hr_sb_cache_v1:';
const SESSION_PERSISTED_PREFIXES = ['correlativo:', 'historial:', 'cxc:', 'recepciones:', 'equivalencias:'];

function isSessionPersistedKey(key) {
  return SESSION_PERSISTED_PREFIXES.some((prefix) => String(key).startsWith(prefix));
}

function readLocalCatalogoEntry() {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(CATALOGO_LOCAL_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.timestamp !== 'number' || !parsed.data?.items) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeLocalCatalogoEntry(entry) {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const serialized = JSON.stringify(entry);
    if (serialized.length < 3_500_000) {
      window.localStorage.setItem(CATALOGO_LOCAL_KEY, serialized);
    }
  } catch {
    // Cuota llena o almacenamiento restringido
  }
}

function removeLocalCatalogoEntry() {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(CATALOGO_LOCAL_KEY);
  } catch {
    // Ignorar
  }
}

function computeLocalCatalogoSignature(items = []) {
  let maxUpdatedRaw = '';
  let maxTime = -1;
  for (const it of items) {
    if (!it?.updated_at) continue;
    const t = new Date(it.updated_at).getTime();
    if (!isNaN(t) && t >= maxTime) {
      maxTime = t;
      maxUpdatedRaw = it.updated_at;
    }
  }
  return `${items.length}|${maxUpdatedRaw}`;
}

async function fetchRemoteCatalogoSignature() {
  try {
    const { count, data, error } = await supabase
      .from('productos')
      .select('updated_at', { count: 'exact' })
      .order('updated_at', { ascending: false, nullsFirst: false })
      .limit(1);

    if (error) return null;
    return `${count ?? 0}|${data?.[0]?.updated_at || ''}`;
  } catch {
    return null;
  }
}

function readSessionEntry(key) {
  if (!isSessionPersistedKey(key) || typeof window === 'undefined' || !window.sessionStorage) {
    return null;
  }
  try {
    const raw = window.sessionStorage.getItem(`${SESSION_CACHE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.timestamp !== 'number') return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeSessionEntry(key, entry) {
  if (!isSessionPersistedKey(key) || typeof window === 'undefined' || !window.sessionStorage) {
    return;
  }
  try {
    const serialized = JSON.stringify(entry);
    if (serialized.length < 3_000_000) {
      window.sessionStorage.setItem(`${SESSION_CACHE_PREFIX}${key}`, serialized);
    }
  } catch {
    // Cuota de sessionStorage llena o bloqueada: se mantiene solo en memoria RAM
  }
}

function removeSessionEntries(prefixOrKey) {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    const keysToRemove = [];
    for (let i = 0; i < window.sessionStorage.length; i++) {
      const storageKey = window.sessionStorage.key(i);
      if (!storageKey || !storageKey.startsWith(SESSION_CACHE_PREFIX)) continue;
      const cacheKey = storageKey.slice(SESSION_CACHE_PREFIX.length);
      if (!prefixOrKey || cacheKey === prefixOrKey || cacheKey.startsWith(prefixOrKey)) {
        keysToRemove.push(storageKey);
      }
    }
    keysToRemove.forEach((k) => window.sessionStorage.removeItem(k));
  } catch {
    // Ignorar en entornos restringidos
  }
}

export async function fetchWithCache(key, fetcher, { ttlMs = 5 * 60 * 1000, force = false } = {}) {
  const now = Date.now();
  if (!force) {
    const cached = cacheStore.get(key);
    if (cached && now - cached.timestamp < ttlMs) {
      return cached.data;
    }
    const persisted = readSessionEntry(key);
    if (persisted && now - persisted.timestamp < ttlMs) {
      cacheStore.set(key, persisted);
      return persisted.data;
    }
  }

  if (inFlightStore.has(key)) {
    return inFlightStore.get(key);
  }

  const promise = (async () => {
    try {
      const data = await fetcher();
      const entry = { data, timestamp: Date.now() };
      cacheStore.set(key, entry);
      writeSessionEntry(key, entry);
      return data;
    } finally {
      inFlightStore.delete(key);
    }
  })();

  inFlightStore.set(key, promise);
  return promise;
}

export function invalidateCache(prefixOrKey) {
  if (!prefixOrKey) {
    cacheStore.clear();
    removeSessionEntries(null);
    removeLocalCatalogoEntry();
    return;
  }
  for (const k of cacheStore.keys()) {
    if (k === prefixOrKey || k.startsWith(prefixOrKey)) {
      cacheStore.delete(k);
    }
  }
  if (prefixOrKey === CATALOGO_CACHE_KEY || CATALOGO_CACHE_KEY.startsWith(prefixOrKey)) {
    removeLocalCatalogoEntry();
  }
  removeSessionEntries(prefixOrKey);
}

export function getCachedCatalogoSync() {
  const now = Date.now();
  const entry = cacheStore.get(CATALOGO_CACHE_KEY);
  if (entry && now - entry.timestamp < CATALOGO_HARD_TTL_MS) {
    return entry.data || null;
  }
  const persisted = readLocalCatalogoEntry();
  if (persisted && now - persisted.timestamp < CATALOGO_HARD_TTL_MS) {
    cacheStore.set(CATALOGO_CACHE_KEY, persisted);
    return persisted.data || null;
  }
  return entry?.data || null;
}

/**
 * Carga única compartida del catálogo con validación ligera (~120 bytes) contra localStorage
 * para evitar re-descargar todos los productos y fotos al abrir o recargar la app.
 */
export async function getCatalogoCached({ force = false } = {}) {
  const now = Date.now();
  const cachedLocal = !force
    ? cacheStore.get(CATALOGO_CACHE_KEY) || readLocalCatalogoEntry()
    : null;

  if (!force && cachedLocal && now - cachedLocal.timestamp < CATALOGO_SOFT_TTL_MS) {
    cacheStore.set(CATALOGO_CACHE_KEY, cachedLocal);
    return cachedLocal.data;
  }

  if (inFlightStore.has(CATALOGO_CACHE_KEY)) {
    return inFlightStore.get(CATALOGO_CACHE_KEY);
  }

  const promise = (async () => {
    try {
      if (
        !force &&
        cachedLocal &&
        cachedLocal.signature &&
        now - cachedLocal.timestamp < CATALOGO_HARD_TTL_MS
      ) {
        const remoteSig = await fetchRemoteCatalogoSignature();
        if (remoteSig && remoteSig === cachedLocal.signature) {
          const refreshed = { ...cachedLocal, timestamp: Date.now() };
          cacheStore.set(CATALOGO_CACHE_KEY, refreshed);
          writeLocalCatalogoEntry(refreshed);
          return refreshed.data;
        }
      }

      const { data, error } = await supabase
        .from('productos')
        .select(PRODUCTOS_LIST_COLUMNS)
        .order('stock', { ascending: false })
        .order('descripcion', { ascending: true })
        .limit(DEFAULT_CATALOGO_LIMIT);

      if (error) throw error;
      const items = data || [];
      const payload = {
        items,
        isTruncated: items.length >= DEFAULT_CATALOGO_LIMIT,
      };
      const signature = payload.isTruncated
        ? (await fetchRemoteCatalogoSignature()) || computeLocalCatalogoSignature(items)
        : computeLocalCatalogoSignature(items);
      const entry = { data: payload, signature, timestamp: Date.now() };
      cacheStore.set(CATALOGO_CACHE_KEY, entry);
      writeLocalCatalogoEntry(entry);
      return payload;
    } finally {
      inFlightStore.delete(CATALOGO_CACHE_KEY);
    }
  })();

  inFlightStore.set(CATALOGO_CACHE_KEY, promise);
  return promise;
}

export function invalidateCatalogoCache() {
  invalidateCache(CATALOGO_CACHE_KEY);
}

let lastCatalogoSigCheck = 0;

/**
 * Comprueba con ~120 bytes (count + max updated_at) si otro dispositivo modificó el catálogo.
 * Si no hubo cambios no descarga nada; si cambió, refresca y avisa a todas las vistas activas.
 */
export async function syncCatalogoIfRemoteChanged({ minIntervalMs = 20000 } = {}) {
  const now = Date.now();
  if (now - lastCatalogoSigCheck < minIntervalMs) return { changed: false };
  lastCatalogoSigCheck = now;

  try {
    const cachedLocal = cacheStore.get(CATALOGO_CACHE_KEY) || readLocalCatalogoEntry();
    const remoteSig = await fetchRemoteCatalogoSignature();
    if (!remoteSig) return { changed: false };

    if (!cachedLocal || !cachedLocal.signature || cachedLocal.signature !== remoteSig) {
      await getCatalogoCached({ force: true });
      emitDataUpdated('catalogo');
      return { changed: true };
    }

    const refreshed = { ...cachedLocal, timestamp: Date.now() };
    cacheStore.set(CATALOGO_CACHE_KEY, refreshed);
    writeLocalCatalogoEntry(refreshed);
    return { changed: false };
  } catch {
    return { changed: false };
  }
}

/**
 * Próximo correlativo cacheado para no escanear guias_despacho en cada cambio de vista.
 */
export async function getCorrelativoCached({ force = false } = {}) {
  return fetchWithCache(
    CORRELATIVO_CACHE_KEY,
    async () => {
      const { data, error } = await supabase
        .from('guias_despacho')
        .select('numero_guia')
        .order('numero_guia', { ascending: true })
        .limit(1000);

      if (error) throw error;
      if (!data || data.length === 0) return 1;

      const numeros = data.map((d) => d.numero_guia).filter((n) => typeof n === 'number' && n > 0);
      if (numeros.length === 0) return 1;

      const setNumeros = new Set(numeros);
      let candidato = 1;
      while (setNumeros.has(candidato)) {
        candidato++;
      }
      return candidato;
    },
    { ttlMs: CORRELATIVO_TTL_MS, force }
  );
}

export function invalidateCorrelativoCache() {
  invalidateCache(CORRELATIVO_CACHE_KEY);
}

/**
 * Historial reciente acotado por defecto (100 registros) para ahorrar Egress en Plan Gratis.
 */
export async function getHistorialCached({ force = false, limit = 50 } = {}) {
  const key = `${HISTORIAL_CACHE_KEY}:${limit}`;
  return fetchWithCache(
    key,
    async () => {
      const { data, error } = await supabase
        .from('guias_despacho')
        .select(GUIAS_HISTORIAL_COLUMNS)
        .order('fecha', { ascending: false })
        .limit(limit);

      if (error) throw error;
      return data || [];
    },
    { ttlMs: CORRELATIVO_TTL_MS, force }
  );
}

export function invalidateHistorialCache() {
  invalidateCache(HISTORIAL_CACHE_KEY);
}

/**
 * Consulta ventas marcadas como anuladas en Supabase bajo demanda al abrir la pestaña Eliminados.
 */
export async function getVentasAnuladasCached({ force = false, limit = 50 } = {}) {
  return fetchWithCache(
    `${HISTORIAL_ANULADAS_CACHE_KEY}:${limit}`,
    async () => {
      try {
        const { data, error } = await supabase
          .from('ventas')
          .select(
            'id, numero_control, tipo_documento, metodo_pago, subtotal_usd, recargo_cashea_usd, monto_iva_usd, total_usd, tasa_bcv, total_bs, estado, cliente_nombre, cliente_cedula_rif, cliente_telefono, observaciones, created_at, updated_at, items:ventas_items(id, producto_id, codigo_corto, cantidad, descripcion, precio_unitario_usd)'
          )
          .eq('estado', 'anulado')
          .order('updated_at', { ascending: false })
          .limit(limit);

        if (error) return [];
        return data || [];
      } catch {
        return [];
      }
    },
    { ttlMs: ANULADAS_TTL_MS, force }
  );
}

export function invalidateVentasAnuladasCache() {
  invalidateCache(HISTORIAL_ANULADAS_CACHE_KEY);
}

/**
 * Cuentas por cobrar acotadas y cacheadas.
 */
export async function getCuentasCobrarCached({ force = false } = {}) {
  return fetchWithCache(
    CXC_CACHE_KEY,
    async () => {
      const [cxcRes, ventasRes] = await Promise.all([
        supabase
          .from('cuentas_cobrar')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(100),
        supabase
          .from('ventas')
          .select(
            'id, numero_control, cliente_nombre, cliente_cedula_rif, cliente_telefono, total_usd, estado, created_at, metodo_pago'
          )
          .or('metodo_pago.ilike.%Crédito%,metodo_pago.ilike.%credito%')
          .order('created_at', { ascending: false })
          .limit(100),
      ]);

      const cxcData = cxcRes.data || [];
      const ventasCredito = ventasRes.data || [];
      const ventasPorId = new Map(ventasCredito.map((v) => [v.id, v]));

      const listaFinal = cxcData.map((c) => {
        const ventaRel = c.venta_id ? ventasPorId.get(c.venta_id) : null;
        return {
          ...c,
          cliente_nombre: c.cliente_nombre || ventaRel?.cliente_nombre || 'Cliente registrado',
          cliente_cedula_rif: c.cliente_cedula_rif || ventaRel?.cliente_cedula_rif || '—',
          cliente_telefono: c.cliente_telefono || ventaRel?.cliente_telefono || '',
          fecha_emision: c.fecha_emision || ventaRel?.created_at || c.created_at,
        };
      });

      ventasCredito.forEach((v) => {
        if (!listaFinal.some((c) => c.venta_id === v.id || c.guia_id === v.id)) {
          listaFinal.push({
            id: `v_${v.id}`,
            venta_id: v.id,
            cliente_nombre: v.cliente_nombre,
            cliente_cedula_rif: v.cliente_cedula_rif,
            cliente_telefono: v.cliente_telefono,
            monto_total_usd: v.total_usd,
            monto_abonado_usd: 0,
            saldo_pendiente_usd: v.total_usd,
            estado: v.estado === 'pagada' ? 'pagado' : 'pendiente',
            fecha_emision: v.created_at,
            notas: `Venta Nº ${v.numero_control || 'S/N'}`,
          });
        }
      });

      return listaFinal;
    },
    { ttlMs: CXC_TTL_MS, force }
  );
}

export function invalidateCuentasCobrarCache() {
  invalidateCache(CXC_CACHE_KEY);
}

/**
 * Búsqueda de clientes cacheada en sesión para evitar queries repetidas al tipear.
 */
const CLIENTE_COLUMNS = 'id, cedula_rif, nombre, telefono, direccion';

export async function buscarClientesCached(tipo, valor, { variantesCedula = [] } = {}) {
  const normVal = String(valor || '').trim().toLowerCase();
  const key = `cliente:${tipo}:${normVal}`;

  return fetchWithCache(
    key,
    async () => {
      if (tipo === 'doc') {
        const soloDigitos = normVal.replace(/\D/g, '');
        if (variantesCedula.length > 0) {
          const orVariantes = variantesCedula.map((v) => `cedula_rif.eq.${v}`).join(',');
          const { data: exacto } = await supabase
            .from('clientes')
            .select(CLIENTE_COLUMNS)
            .or(orVariantes)
            .limit(1)
            .maybeSingle();

          if (exacto && exacto.nombre) {
            return { exacto, matches: [] };
          }
        }

        const { data: sugeridos } = await supabase
          .from('clientes')
          .select(CLIENTE_COLUMNS)
          .ilike('cedula_rif', `%${soloDigitos}%`)
          .limit(6);

        let matches = sugeridos ? [...sugeridos] : [];
        if (matches.length === 0 && soloDigitos.length >= 5) {
          const { data: guias } = await supabase
            .from('guias_despacho')
            .select('cliente_documento, cliente_nombre, cliente_telefono, cliente_direccion')
            .ilike('cliente_documento', `%${soloDigitos}%`)
            .order('created_at', { ascending: false })
            .limit(4);

          if (guias) {
            const existentes = new Set();
            guias.forEach((g) => {
              const gDig = (g.cliente_documento || '').replace(/\D/g, '');
              if (gDig && !existentes.has(gDig) && g.cliente_nombre) {
                existentes.add(gDig);
                matches.push({
                  id: null,
                  cedula_rif: g.cliente_documento,
                  nombre: g.cliente_nombre,
                  telefono: g.cliente_telefono || '',
                  direccion: g.cliente_direccion || '',
                });
              }
            });
          }
        }
        return { exacto: null, matches };
      }

      // Búsqueda por nombre
      const { data: sugeridos } = await supabase
        .from('clientes')
        .select(CLIENTE_COLUMNS)
        .ilike('nombre', `%${valor.trim()}%`)
        .limit(6);

      let matches = sugeridos ? [...sugeridos] : [];
      if (matches.length === 0 && valor.trim().length >= 3) {
        const { data: guias } = await supabase
          .from('guias_despacho')
          .select('cliente_documento, cliente_nombre, cliente_telefono, cliente_direccion')
          .ilike('cliente_nombre', `%${valor.trim()}%`)
          .order('created_at', { ascending: false })
          .limit(4);

        if (guias) {
          const existentes = new Set();
          guias.forEach((g) => {
            const gDig = (g.cliente_documento || '').replace(/\D/g, '');
            if (gDig && !existentes.has(gDig) && g.cliente_nombre) {
              existentes.add(gDig);
              matches.push({
                id: null,
                cedula_rif: g.cliente_documento,
                nombre: g.cliente_nombre,
                telefono: g.cliente_telefono || '',
                direccion: g.cliente_direccion || '',
              });
            }
          });
        }
      }
      return { exacto: null, matches };
    },
    { ttlMs: 5 * 60 * 1000 }
  );
}

export function invalidateClientesCache() {
  invalidateCache('cliente:');
}

export function isMissingTableError(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table')
  );
}

const RECEPCIONES_COLUMNS =
  'id, proveedor_norm, proveedor_nombre, numero_documento, fecha_documento, moneda, tasa_bcv, monto_bruto_usd, iva_usd, total_usd, total_renglones, total_piezas, firma_hash, origen, items_json, estado, motivo_anulacion, stock_revertido, notas, usuario_email, created_at';

/**
 * Últimas recepciones de mercancía desde Supabase, acotadas y cacheadas para Supabase Free.
 */
export async function getRecepcionesCached({ force = false, limit = 50 } = {}) {
  const key = `${RECEPCIONES_CACHE_KEY}:${limit}`;
  return fetchWithCache(
    key,
    async () => {
      try {
        const { data, error } = await supabase
          .from('recepciones_mercancia')
          .select(RECEPCIONES_COLUMNS)
          .order('created_at', { ascending: false })
          .limit(limit);

        if (error) {
          if (isMissingTableError(error)) {
            return { items: [], tableMissing: true };
          }
          throw error;
        }
        return { items: data || [], tableMissing: false };
      } catch (err) {
        if (isMissingTableError(err)) {
          return { items: [], tableMissing: true };
        }
        throw err;
      }
    },
    { ttlMs: RECEPCIONES_TTL_MS, force }
  );
}

export function invalidateRecepcionesCache() {
  invalidateCache(RECEPCIONES_CACHE_KEY);
}

/**
 * Equivalencias aprendidas por proveedor (codigo_proveedor -> producto_id).
 */
export async function getEquivalenciasProveedorCached(proveedorNorm, { force = false } = {}) {
  const prov = String(proveedorNorm || '').trim().toUpperCase();
  if (!prov) return { items: [], tableMissing: false };

  return fetchWithCache(
    `${EQUIVALENCIAS_CACHE_PREFIX}${prov}`,
    async () => {
      try {
        const { data, error } = await supabase
          .from('equivalencias_proveedor')
          .select('codigo_proveedor_norm, producto_id')
          .eq('proveedor_norm', prov)
          .limit(500);

        if (error) {
          if (isMissingTableError(error)) {
            return { items: [], tableMissing: true };
          }
          throw error;
        }
        return { items: data || [], tableMissing: false };
      } catch (err) {
        if (isMissingTableError(err)) {
          return { items: [], tableMissing: true };
        }
        throw err;
      }
    },
    { ttlMs: EQUIVALENCIAS_TTL_MS, force }
  );
}

export function invalidateEquivalenciasCache(proveedorNorm) {
  if (proveedorNorm) {
    invalidateCache(`${EQUIVALENCIAS_CACHE_PREFIX}${String(proveedorNorm).trim().toUpperCase()}`);
    return;
  }
  invalidateCache(EQUIVALENCIAS_CACHE_PREFIX);
}

/**
 * Verificación ultraligera (~200 bytes) anti-duplicados entre todos los dispositivos.
 */
export async function checkRecepcionDuplicada({
  proveedorNorm = '',
  numeroDocumento = '',
  firmaHash = '',
} = {}) {
  const prov = String(proveedorNorm || '').trim().toUpperCase();
  const doc = String(numeroDocumento || '').trim().toUpperCase();
  const cols = 'id, proveedor_nombre, numero_documento, fecha_documento, total_usd, usuario_email, created_at';

  try {
    if (prov && doc) {
      const { data, error } = await supabase
        .from('recepciones_mercancia')
        .select(cols)
        .eq('estado', 'activa')
        .eq('proveedor_norm', prov)
        .eq('numero_documento', doc)
        .limit(1)
        .maybeSingle();

      if (error) {
        if (isMissingTableError(error)) return { duplicado: null, motivo: null, tableMissing: true };
        throw error;
      }
      if (data) {
        return { duplicado: data, motivo: 'documento', tableMissing: false };
      }
    }

    if (firmaHash) {
      const { data, error } = await supabase
        .from('recepciones_mercancia')
        .select(cols)
        .eq('estado', 'activa')
        .eq('firma_hash', firmaHash)
        .limit(1)
        .maybeSingle();

      if (error) {
        if (isMissingTableError(error)) return { duplicado: null, motivo: null, tableMissing: true };
        throw error;
      }
      if (data) {
        return { duplicado: data, motivo: 'contenido', tableMissing: false };
      }
    }

    return { duplicado: null, motivo: null, tableMissing: false };
  } catch (err) {
    if (isMissingTableError(err)) return { duplicado: null, motivo: null, tableMissing: true };
    throw err;
  }
}

let lastRecepcionesSigCheck = 0;
let lastRecepcionesSig = '';

/**
 * Comprueba con ~100 bytes si otro dispositivo registró o anuló recepciones de mercancía.
 */
export async function syncRecepcionesIfRemoteChanged({ minIntervalMs = 20000 } = {}) {
  const now = Date.now();
  if (now - lastRecepcionesSigCheck < minIntervalMs) return { changed: false };
  lastRecepcionesSigCheck = now;

  try {
    const { count, data, error } = await supabase
      .from('recepciones_mercancia')
      .select('updated_at', { count: 'exact' })
      .order('updated_at', { ascending: false, nullsFirst: false })
      .limit(1);

    if (error) return { changed: false };
    const remoteSig = `${count ?? 0}|${data?.[0]?.updated_at || ''}`;
    if (!lastRecepcionesSig) {
      lastRecepcionesSig = remoteSig;
      return { changed: false };
    }
    if (remoteSig !== lastRecepcionesSig) {
      lastRecepcionesSig = remoteSig;
      invalidateRecepcionesCache();
      await getRecepcionesCached({ force: true });
      emitDataUpdated('recepciones');
      return { changed: true };
    }
    return { changed: false };
  } catch {
    return { changed: false };
  }
}

let lastHistorialSigCheck = 0;
let lastHistorialSig = '';

/**
 * Comprueba con ~100 bytes si otro dispositivo emitió o anuló comprobantes en guias_despacho.
 */
export async function syncHistorialIfRemoteChanged({ minIntervalMs = 25000 } = {}) {
  const now = Date.now();
  if (now - lastHistorialSigCheck < minIntervalMs) return { changed: false };
  lastHistorialSigCheck = now;

  try {
    const { count, data, error } = await supabase
      .from('guias_despacho')
      .select('created_at', { count: 'exact' })
      .order('created_at', { ascending: false, nullsFirst: false })
      .limit(1);

    if (error) return { changed: false };
    const remoteSig = `${count ?? 0}|${data?.[0]?.created_at || ''}`;
    if (!lastHistorialSig) {
      lastHistorialSig = remoteSig;
      return { changed: false };
    }
    if (remoteSig !== lastHistorialSig) {
      lastHistorialSig = remoteSig;
      invalidateHistorialCache();
      invalidateCorrelativoCache();
      emitDataUpdated('historial');
      return { changed: true };
    }
    return { changed: false };
  } catch {
    return { changed: false };
  }
}
