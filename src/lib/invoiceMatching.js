/**
 * Utilidades de normalización, huella anti-duplicados, emparejamiento contra catálogo
 * y validaciones matemáticas para facturas importadas.
 */

export function normalizeProveedor(nombre = '') {
  return String(nombre || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

export function normalizeCodigo(codigo = '') {
  return String(codigo || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

export function normalizeCompactCode(codigo = '') {
  return normalizeCodigo(codigo).replace(/[^A-Z0-9]/g, '');
}

const STOP_WORDS = new Set([
  'DE', 'DEL', 'LA', 'EL', 'LOS', 'LAS', 'PARA', 'CON', 'SIN', 'POR', 'EN', 'Y', 'O',
  'UND', 'PZ', 'PZA', 'AUT', 'SINC', 'C/U', 'CU', 'UNIDAD', 'MARCA', 'TODOS', 'DEL.', 'TRAS.',
]);

// Palabras de tipo de repuesto o posición que NO identifican el vehículo por sí solas
const GENERIC_PART_WORDS = new Set([
  'AMORT', 'AMORTIGUADOR', 'AMORTIGUADORES', 'LAPIZ', 'BARRA', 'ESTAB', 'ESTABILIZADOR',
  'ESTABILIZADORA', 'ESPI', 'ESPIRAL', 'ESPIRALES', 'ROTULA', 'TERMINAL', 'MESETA',
  'BUJIA', 'BUJIAS', 'FILTRO', 'BOMBA', 'BASE', 'CUBO', 'MOZO', 'PUNTA', 'TRIPOIDE',
  'PASTILLA', 'PASTILLAS', 'DISCO', 'RODAMIENTO', 'ROLINERA', 'KIT', 'JUEGO', 'EMPACADURA',
  'DEL', 'DELANTERO', 'DELANTEROS', 'DELANTERA', 'DELANTERAS', 'TRAS', 'TRASERO',
  'TRASEROS', 'TRASERA', 'TRASERAS', 'IZQ', 'IZQUIERDO', 'IZQUIERDA', 'DER', 'DERECHO',
  'DERECHA', 'EXTERNO', 'EXTERNA', 'INTERNO', 'INTERNA', 'EXT', 'LH', 'RH', 'PAR',
  'UNIVERSAL', '4X4', '4X2', 'GLX', 'CVT', 'STD', 'GRAND', 'GRAN', 'NEW', 'SUPER',
  'SPORT', 'MAX', 'PLUS', 'DIESEL', '1.3', '1.5', '1.6', '1.8', '2.0', '2.4',
  // Marcas comerciales frecuentes que no distinguen aplicación si chocan los carros
  'ATS', 'VOLKER', 'TRENDER', 'TREND', 'MOOG', 'KAIZEN', 'HYTEC', 'RGA', 'ANCOV',
]);

function tokenizeText(text = '') {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .split(/[^A-Z0-9.]+/)
    .map((t) => t.replace(/^\.+|\.+$/g, '').trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

function splitTokens(text = '') {
  const all = tokenizeText(text);
  const partTokens = [];
  const vehicleTokens = [];

  for (const tok of all) {
    if (GENERIC_PART_WORDS.has(tok) || /^\d{2}-\d{2}$/.test(tok) || /^\d\.\d$/.test(tok)) {
      partTokens.push(tok);
    } else if (!/^\d{1,2}$/.test(tok)) {
      vehicleTokens.push(tok);
    }
  }

  return { all, partTokens, vehicleTokens };
}

export function calcularPrecioVentaSugerido(costoUsd, margenPct = 35) {
  const c = parseFloat(costoUsd) || 0;
  const m = parseFloat(margenPct);
  const pct = isNaN(m) ? 35 : m;
  if (c <= 0) return '';
  return Number((c * (1 + pct / 100)).toFixed(2));
}

export function inferirMarcaRepuesto(codigoProveedor = '', proveedor = '') {
  const cod = normalizeCodigo(codigoProveedor);
  if (cod.startsWith('ATS-')) return 'ATS';
  if (cod.startsWith('VK-') || cod.startsWith('VK')) return 'VOLKER';
  if (cod.startsWith('MOOG-')) return 'MOOG';
  if (cod.startsWith('TRW-')) return 'TRW';
  if (cod.startsWith('NGK-')) return 'NGK';
  if (cod.startsWith('BOSCH-')) return 'BOSCH';
  if (cod.startsWith('DENSO-')) return 'DENSO';
  const prov = normalizeProveedor(proveedor);
  if (prov && prov.includes('VOLKER')) return 'VOLKER';
  return 'GENÉRICO';
}

/**
 * Chips cortos sugeridos para ayudar al empleado a buscar manual con 1 toque.
 */
export function extractSearchHints(descripcion = '', codigoProveedor = '') {
  const { vehicleTokens, partTokens } = splitTokens(descripcion);
  const hints = [];
  const seen = new Set();
  const pushHint = (t) => {
    if (!t || t.length < 3 || seen.has(t)) return;
    seen.add(t);
    hints.push(t);
  };

  vehicleTokens.filter((t) => !/^\d+$/.test(t)).forEach(pushHint);
  partTokens
    .filter((t) => !['DEL', 'TRAS', 'IZQ', 'DER', 'EXT', 'PAR', '1.3', '1.5', '1.6', '1.8', '2.0'].includes(t))
    .slice(0, 2)
    .forEach(pushHint);

  const rawCode = normalizeCodigo(codigoProveedor);
  if (rawCode.includes('-')) {
    const tail = rawCode.split('-').slice(1).join('-');
    if (tail.length >= 4) pushHint(tail);
  }
  return hints.slice(0, 5);
}

function hashFNV1a(str) {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i << 1);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

/**
 * Huella determinista para detectar facturas duplicadas incluso cuando no tienen
 * número de documento impreso o llegan re-fotografiadas.
 */
export function computeInvoiceHash({ proveedor = '', fecha = '', totalUsd = 0, items = [] }) {
  const prov = normalizeProveedor(proveedor);
  const totalRounded = (Number(totalUsd) || 0).toFixed(2);
  const itemsSig = (items || [])
    .map((it) => {
      const code = normalizeCompactCode(it.codigo_proveedor || it.codigo_corto || it.descripcion || '');
      const qty = Math.round(Number(it.cantidad ?? it.cantidad_recibida) || 0);
      return `${code.slice(0, 16)}:${qty}`;
    })
    .filter(Boolean)
    .sort()
    .join(',');

  const base = `${prov}|${String(fecha || '').trim()}|${totalRounded}|${itemsSig}`;
  return hashFNV1a(base);
}

/**
 * Convierte un monto leído desde la factura a USD neto según el modo elegido por el empleado.
 */
export function convertirMontoAUsdNeto(
  monto,
  { monedaFactura = 'USD', incluyeIva = false, tasaBcv = 1 } = {}
) {
  const val = parseFloat(monto) || 0;
  if (val <= 0) return 0;
  const tasa = parseFloat(tasaBcv) > 0 ? parseFloat(tasaBcv) : 1;
  let enUsd = monedaFactura === 'VES' ? val / tasa : val;
  if (incluyeIva) {
    enUsd = enUsd / 1.16;
  }
  return Math.round(enUsd * 100) / 100;
}

/**
 * Busca coincidencia ESTRICTA por código (nunca por palabras genéricas ni nombres de vehículo
 * para evitar sugerir un repuesto equivocado):
 * 1) Equivalencia aprendida (equivalencias_proveedor)
 * 2) Coincidencia exacta por codigo_corto o referencia
 * 3) Código exacto al quitar el prefijo de marca/proveedor (ej. ATS-MB241974 -> MB241974)
 */
export function matchProductCandidates(
  item,
  productos = [],
  equivalenciasMap = new Map()
) {
  const rawCodigo = normalizeCodigo(item?.codigo_proveedor || '');
  const compactCodigo = normalizeCompactCode(rawCodigo);

  // 1. Equivalencia recordada del proveedor
  if (rawCodigo && equivalenciasMap instanceof Map) {
    const eqProdId = equivalenciasMap.get(rawCodigo) || equivalenciasMap.get(compactCodigo);
    if (eqProdId) {
      const encontrado = productos.find((p) => String(p.id) === String(eqProdId));
      if (encontrado) {
        return {
          matchType: 'equivalencia',
          matchedProduct: encontrado,
          suggestedProduct: null,
          candidates: [encontrado],
        };
      }
    }
  }

  // 2. Coincidencia exacta por codigo_corto o referencia
  if (rawCodigo) {
    const exacto = productos.find((p) => {
      const c1 = normalizeCodigo(p.codigo_corto);
      const c2 = normalizeCodigo(p.referencia);
      if (c1 === rawCodigo || (c2 && c2 === rawCodigo)) return true;
      const cc1 = normalizeCompactCode(p.codigo_corto);
      const cc2 = normalizeCompactCode(p.referencia);
      return (
        compactCodigo.length >= 4 &&
        (cc1 === compactCodigo || (cc2 && cc2 === compactCodigo))
      );
    });
    if (exacto) {
      return {
        matchType: 'exacto',
        matchedProduct: exacto,
        suggestedProduct: null,
        candidates: [exacto],
      };
    }
  }

  // 3. Coincidencia exacta del código sin el prefijo inicial (ej. ATS-MB241974 vs MB-241974 / MB241974)
  if (rawCodigo.includes('-')) {
    const tailCompact = normalizeCompactCode(rawCodigo.split('-').slice(1).join(''));
    const hasEnoughDigits = (tailCompact.match(/\d/g) || []).length >= 3;
    if (tailCompact.length >= 5 && hasEnoughDigits) {
      const porCodigoSinPrefijo = productos.filter((p) => {
        const cc1 = normalizeCompactCode(p.codigo_corto);
        const cc2 = normalizeCompactCode(p.referencia);
        const c1Tail = String(p.codigo_corto || '').includes('-')
          ? normalizeCompactCode(String(p.codigo_corto).split('-').slice(1).join(''))
          : cc1;
        return (
          cc1 === tailCompact ||
          (cc2 && cc2 === tailCompact) ||
          (c1Tail && c1Tail === tailCompact && c1Tail.length >= 5)
        );
      });
      if (porCodigoSinPrefijo.length === 1) {
        return {
          matchType: 'sugerido',
          matchedProduct: null,
          suggestedProduct: porCodigoSinPrefijo[0],
          candidates: porCodigoSinPrefijo,
        };
      }
      if (porCodigoSinPrefijo.length > 1) {
        return {
          matchType: 'sugerido',
          matchedProduct: null,
          suggestedProduct: null,
          candidates: porCodigoSinPrefijo.slice(0, 5),
        };
      }
    }
  }

  return {
    matchType: 'sin_vincular',
    matchedProduct: null,
    suggestedProduct: null,
    candidates: [],
  };
}

/**
 * Evalúa si un renglón importado tiene descuadre matemático, dato inválido o falta destino.
 */
export function evaluateImportedRowHealth(row) {
  const cant = parseFloat(row.cantidad) || 0;
  const rawCost = parseFloat(row.raw_costo_unitario);
  const rawSubtotal = parseFloat(row.raw_subtotal) || 0;
  const costoUsd = parseFloat(row.costo_unitario_usd) || 0;

  const hasInvalidQty = cant <= 0;
  const hasInvalidCost = costoUsd <= 0;

  let mathMismatch = false;
  let expectedLineTotal = 0;
  if (!row.mathAcknowledged && rawSubtotal > 0 && !isNaN(rawCost) && rawCost >= 0) {
    expectedLineTotal = Math.round(cant * rawCost * 100) / 100;
    const diff = Math.abs(expectedLineTotal - rawSubtotal);
    const tol = Math.max(0.1, rawSubtotal * 0.025);
    if (diff > tol) {
      mathMismatch = true;
    }
  }

  const unacknowledgedNote = Boolean(row.nota_alerta && !row.notaAcknowledged);
  const invalidNewCode = Boolean(row.modoNuevo && !normalizeCodigo(row.nuevo_codigo || row.codigo_proveedor));

  if (hasInvalidQty || hasInvalidCost || mathMismatch || unacknowledgedNote || invalidNewCode) {
    return {
      status: 'rojo',
      hasInvalidQty,
      hasInvalidCost,
      mathMismatch,
      expectedLineTotal,
      unacknowledgedNote,
      invalidNewCode,
    };
  }

  if (!row.producto_id && !row.modoNuevo) {
    return {
      status: 'ambar',
      hasInvalidQty: false,
      hasInvalidCost: false,
      mathMismatch: false,
      expectedLineTotal,
      unacknowledgedNote: false,
      invalidNewCode: false,
    };
  }

  return {
    status: 'verde',
    hasInvalidQty: false,
    hasInvalidCost: false,
    mathMismatch: false,
    expectedLineTotal,
    unacknowledgedNote: false,
    invalidNewCode: false,
  };
}
