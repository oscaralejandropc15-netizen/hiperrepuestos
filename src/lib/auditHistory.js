/**
 * Persistencia local acotada (sin consumo extra en Supabase Free Tier) para papelera
 * y auditoría de comprobantes eliminados, recepciones anuladas y repuestos eliminados.
 */

const DELETED_GUIAS_KEY = 'familycar_historial_eliminados';
const DELETED_RECEPCIONES_KEY = 'familycar_recepciones_eliminadas';
const DELETED_PRODUCTOS_KEY = 'familycar_repuestos_eliminados';
const MAX_AUDIT_ITEMS = 250;

function readAuditList(key) {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeAuditList(key, items) {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const safeList = Array.isArray(items) ? items.slice(0, MAX_AUDIT_ITEMS) : [];
    window.localStorage.setItem(key, JSON.stringify(safeList));
  } catch {
    // Si la cuota está llena, recortar a los últimos 80 registros
    try {
      const compact = Array.isArray(items) ? items.slice(0, 80) : [];
      window.localStorage.setItem(key, JSON.stringify(compact));
    } catch {
      // Ignorar en entornos sin localStorage disponible
    }
  }
}

export function getDeletedGuias() {
  return readAuditList(DELETED_GUIAS_KEY);
}

export function recordDeletedGuia(guia, motivo = '') {
  if (!guia) return getDeletedGuias();
  const current = getDeletedGuias();
  const auditEntry = {
    ...guia,
    audit_id: `DEL-GUIA-${guia.id || guia.numero_guia || Date.now()}-${Date.now()}`,
    eliminado_en: new Date().toISOString(),
    motivo_eliminacion: (motivo || '').trim() || 'Eliminado desde Historial',
    origen: 'local',
  };
  const next = [
    auditEntry,
    ...current.filter((item) => String(item.id) !== String(guia.id)),
  ];
  writeAuditList(DELETED_GUIAS_KEY, next);
  return next;
}

export function removeDeletedGuia(auditIdOrId) {
  const next = getDeletedGuias().filter(
    (g) => String(g.audit_id) !== String(auditIdOrId) && String(g.id) !== String(auditIdOrId)
  );
  writeAuditList(DELETED_GUIAS_KEY, next);
  return next;
}

export function clearDeletedGuias() {
  writeAuditList(DELETED_GUIAS_KEY, []);
  return [];
}

export function getDeletedRecepciones() {
  return readAuditList(DELETED_RECEPCIONES_KEY);
}

export function recordDeletedRecepcion(recepcion, { motivo = '', stockRevertido = false } = {}) {
  if (!recepcion) return getDeletedRecepciones();
  const current = getDeletedRecepciones();
  const entry = {
    ...recepcion,
    audit_id: `DEL-REC-${recepcion.id || Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    tipo_audit: 'recepcion_eliminada',
    eliminado_en: new Date().toISOString(),
    motivo_eliminacion: (motivo || '').trim() || 'Recepción eliminada / anulada',
    stock_revertido: Boolean(stockRevertido),
  };
  const next = [entry, ...current];
  writeAuditList(DELETED_RECEPCIONES_KEY, next);
  return next;
}

export function recordBulkDeletedRecepciones(lista = [], motivo = 'Historial vaciado') {
  if (!Array.isArray(lista) || lista.length === 0) return getDeletedRecepciones();
  const ahora = new Date().toISOString();
  const current = getDeletedRecepciones();
  const entries = lista.map((rec, idx) => ({
    ...rec,
    audit_id: `DEL-REC-${rec.id || Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
    tipo_audit: 'recepcion_eliminada',
    eliminado_en: ahora,
    motivo_eliminacion: motivo,
    stock_revertido: false,
  }));
  const next = [...entries, ...current];
  writeAuditList(DELETED_RECEPCIONES_KEY, next);
  return next;
}

export function removeDeletedRecepcion(auditId) {
  const next = getDeletedRecepciones().filter((r) => String(r.audit_id) !== String(auditId));
  writeAuditList(DELETED_RECEPCIONES_KEY, next);
  return next;
}

export function clearDeletedRecepciones() {
  writeAuditList(DELETED_RECEPCIONES_KEY, []);
  return [];
}

export function getDeletedProductos() {
  return readAuditList(DELETED_PRODUCTOS_KEY);
}

export function recordDeletedProducto(producto, motivo = 'Eliminado desde Inventario') {
  if (!producto) return getDeletedProductos();
  const current = getDeletedProductos();
  const entry = {
    audit_id: `DEL-PROD-${producto.id || producto.codigo_corto || Date.now()}-${Date.now()}`,
    tipo_audit: 'producto_eliminado',
    id: producto.id,
    codigo_corto: producto.codigo_corto || 'S/C',
    referencia: producto.referencia || '',
    descripcion: producto.descripcion || 'Sin descripción',
    marca: producto.marca_producto || producto.marca || 'GENÉRICO',
    linea: producto.linea || 'General',
    sublinea: producto.sublinea || 'General',
    modelo_vehiculo: producto.modelo_vehiculo || 'Universal',
    stock_al_eliminar: parseInt(producto.stock, 10) || 0,
    costo_usd: parseFloat(producto.costo_usd) || 0,
    precio_detal_usd: parseFloat(producto.precio_detal_usd) || 0,
    eliminado_en: new Date().toISOString(),
    motivo_eliminacion: (motivo || '').trim() || 'Eliminado desde Inventario',
  };
  const next = [entry, ...current];
  writeAuditList(DELETED_PRODUCTOS_KEY, next);
  return next;
}

export function removeDeletedProducto(auditId) {
  const next = getDeletedProductos().filter((p) => String(p.audit_id) !== String(auditId));
  writeAuditList(DELETED_PRODUCTOS_KEY, next);
  return next;
}

export function clearDeletedProductos() {
  writeAuditList(DELETED_PRODUCTOS_KEY, []);
  return [];
}
