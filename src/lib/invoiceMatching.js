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

const PART_SYNONYM_GROUPS = [
  ['AMORT', 'AMORTIGUADOR', 'AMORTIGUADORES'],
  ['LAPIZ', 'ESTAB', 'ESTABILIZADOR', 'ESTABILIZADORA', 'BIELLETA'],
  ['ESPI', 'ESPIRAL', 'ESPIRALES', 'RESORTE'],
  ['ROTULA', 'ROTULAS'],
  ['TERMINAL', 'TERMINALES'],
  ['PASTILLA', 'PASTILLAS', 'FRENO'],
  ['RODAMIENTO', 'ROLINERA', 'CUBO', 'MOZO'],
  ['BASE', 'SOPORTE'],
];

function getPartGroup(tok) {
  for (let i = 0; i < PART_SYNONYM_GROUPS.length; i++) {
    if (PART_SYNONYM_GROUPS[i].includes(tok)) return i;
  }
  return -1;
}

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
  const partGroups = new Set();

  for (const tok of all) {
    const grp = getPartGroup(tok);
    if (grp >= 0) partGroups.add(grp);

    if (GENERIC_PART_WORDS.has(tok) || /^\d{2}-\d{2}$/.test(tok) || /^\d\.\d$/.test(tok)) {
      partTokens.push(tok);
    } else if (!/^\d{1,2}$/.test(tok)) {
      vehicleTokens.push(tok);
    }
  }

  return { all, partTokens, vehicleTokens, partGroups };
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
 * Busca el mejor candidato en catálogo evitando falsos positivos entre vehículos o repuestos distintos.
 */
export function matchProductCandidates(
  item,
  productos = [],
  equivalenciasMap = new Map()
) {
  const rawCodigo = normalizeCodigo(item?.codigo_proveedor || '');
  const compactCodigo = normalizeCompactCode(rawCodigo);
  const itemSplit = splitTokens(item?.descripcion || '');

  // 1. Equivalencia recordada del proveedor
  if (rawCodigo && equivalenciasMap instanceof Map) {
    const eqProdId = equivalenciasMap.get(rawCodigo) || equivalenciasMap.get(compactCodigo);
    if (eqProdId) {
      const encontrado = productos.find((p) => String(p.id) === String(eqProdId));
      if (encontrado) {
        return {
          matchType: 'equivalencia',
          matchedProduct: encontrado,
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
        candidates: [exacto],
      };
    }
  }

  // 3. Puntuación estricta: código parcial válido (sin choque de vehículos) o vehículo + tipo de pieza
  const strippedNoPrefix = rawCodigo.includes('-')
    ? normalizeCompactCode(rawCodigo.split('-').slice(1).join(''))
    : compactCodigo;

  const scored = [];
  for (const p of productos) {
    const prodFullText = [p.descripcion, p.modelo_vehiculo].filter(Boolean).join(' ');
    const prodSplit = splitTokens(prodFullText);
    const prodVehicleSet = new Set(prodSplit.vehicleTokens);

    // Verificar choque de tipo de repuesto (si ambos especifican grupo distinto, p.ej. AMORT vs LAPIZ)
    let partCompatible = itemSplit.partGroups.size === 0 || prodSplit.partGroups.size === 0;
    let samePartGroup = false;
    for (const g of itemSplit.partGroups) {
      if (prodSplit.partGroups.has(g)) {
        partCompatible = true;
        samePartGroup = true;
      }
    }

    // Coincidencia de vehículo/modelo específico (SIGNO, VITARA, CANTER, COROLLA...)
    let vehicleHits = 0;
    for (const vt of itemSplit.vehicleTokens) {
      if (vt.length >= 3 && prodVehicleSet.has(vt)) {
        vehicleHits += 1;
      }
    }

    // Chequear si la parte alfanumérica sin prefijo coincide (ej. K4242085000 en referencia)
    const pCod = normalizeCompactCode(p.codigo_corto);
    const pRef = normalizeCompactCode(p.referencia);
    let codeScore = 0;
    if (strippedNoPrefix.length >= 5) {
      if (pCod === strippedNoPrefix || pRef === strippedNoPrefix) {
        codeScore = 95;
      } else if (
        (pRef && pRef.includes(strippedNoPrefix)) ||
        (pCod && pCod.includes(strippedNoPrefix))
      ) {
        // Solo puntuar coincidencia parcial de código si coincide también algún vehículo o tipo de pieza compatible
        if (vehicleHits > 0 || (itemSplit.vehicleTokens.length === 0 && partCompatible)) {
          codeScore = 68;
        }
      }
    }

    // Regla clave anti-falsos positivos:
    // Palabras genéricas (LAPIZ + ESTAB + DEL) por sí solas NUNCA sugieren un repuesto de otro carro.
    let descScore = 0;
    if (vehicleHits > 0 && partCompatible) {
      descScore = vehicleHits * 35 + (samePartGroup ? 25 : 0);
    }

    const totalScore = codeScore + descScore;
    if (totalScore >= 60) {
      scored.push({ product: p, score: totalScore });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const candidates = scored.slice(0, 5).map((s) => s.product);

  if (candidates.length > 0) {
    return {
      matchType: 'sugerido',
      matchedProduct: scored[0].score >= 95 ? candidates[0] : null,
      suggestedProduct: candidates[0],
      candidates,
    };
  }

  return {
    matchType: 'sin_vincular',
    matchedProduct: null,
    suggestedProduct: null,
    candidates: [],
  };
}

/**
 * Evalúa si un renglón importado tiene descuadre matemático o alerta pendiente.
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

  if (hasInvalidQty || hasInvalidCost || mathMismatch || unacknowledgedNote) {
    return {
      status: 'rojo',
      hasInvalidQty,
      hasInvalidCost,
      mathMismatch,
      expectedLineTotal,
      unacknowledgedNote,
    };
  }

  if (!row.producto_id) {
    return {
      status: 'ambar',
      hasInvalidQty: false,
      hasInvalidCost: false,
      mathMismatch: false,
      expectedLineTotal,
      unacknowledgedNote: false,
    };
  }

  return {
    status: 'verde',
    hasInvalidQty: false,
    hasInvalidCost: false,
    mathMismatch: false,
    expectedLineTotal,
    unacknowledgedNote: false,
  };
}
