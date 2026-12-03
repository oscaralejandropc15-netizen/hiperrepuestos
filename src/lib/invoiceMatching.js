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

function tokenizeText(text = '') {
  const stopWords = new Set([
    'DE',
    'DEL',
    'LA',
    'EL',
    'LOS',
    'LAS',
    'PARA',
    'CON',
    'SIN',
    'POR',
    'EN',
    'Y',
    'O',
    'UND',
    'PZ',
    'PZA',
    'AUT',
    'SINC',
  ]);
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .split(/[^A-Z0-9.]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !stopWords.has(t));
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
  return (
    (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')
  );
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
export function convertirMontoAUsdNeto(monto, { monedaFactura = 'USD', incluyeIva = false, tasaBcv = 1 } = {}) {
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
 * Busca el mejor candidato (y alternativas) dentro del catálogo cacheado local.
 * Prioridad:
 * 1) Equivalencia aprendida (equivalencias_proveedor)
 * 2) Coincidencia exacta por codigo_corto o referencia
 * 3) Coincidencia parcial de código (prefijo/sufijo) o palabras clave de descripción/vehículo
 */
export function matchProductCandidates(
  item,
  productos = [],
  equivalenciasMap = new Map()
) {
  const rawCodigo = normalizeCodigo(item?.codigo_proveedor || '');
  const compactCodigo = normalizeCompactCode(rawCodigo);
  const descTokens = tokenizeText(item?.descripcion || '');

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

  // 3. Puntuación por código parcial (ej. ATS-22176 vs 22176) + descripción
  const strippedNoPrefix = rawCodigo.includes('-')
    ? normalizeCompactCode(rawCodigo.split('-').slice(1).join(''))
    : compactCodigo;

  const scored = [];
  for (const p of productos) {
    let score = 0;
    const pCod = normalizeCompactCode(p.codigo_corto);
    const pRef = normalizeCompactCode(p.referencia);

    if (strippedNoPrefix.length >= 4) {
      if (pCod === strippedNoPrefix || pRef === strippedNoPrefix) {
        score += 90;
      } else if (
        (pCod && (pCod.includes(strippedNoPrefix) || strippedNoPrefix.includes(pCod))) ||
        (pRef && (pRef.includes(strippedNoPrefix) || strippedNoPrefix.includes(pRef)))
      ) {
        if (Math.min(pCod.length || 99, strippedNoPrefix.length) >= 4 || Math.min(pRef.length || 99, strippedNoPrefix.length) >= 4) {
          score += 65;
        }
      }
    }

    if (descTokens.length > 0) {
      const prodText = [p.descripcion, p.modelo_vehiculo, p.marca_producto || p.marca, p.linea]
        .filter(Boolean)
        .join(' ')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase();

      let tokenHits = 0;
      for (const tok of descTokens) {
        if (prodText.includes(tok)) {
          tokenHits += tok.length >= 5 ? 16 : 9;
        }
      }
      score += Math.min(tokenHits, 75);
    }

    if (score >= 28) {
      scored.push({ product: p, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const candidates = scored.slice(0, 5).map((s) => s.product);

  if (candidates.length > 0) {
    return {
      matchType: 'sugerido',
      matchedProduct: scored[0].score >= 85 ? candidates[0] : null,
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
