const DEFAULT_SUPABASE_URL = 'https://rlwugrqpavdxwrubvqym.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJsd3VncnFwYXZkeHdydWJ2cXltIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTM4OTI1NDIsImV4cCI6MjEwOTQ2ODU0Mn0.88PwIDvhQn7KeHUlNBjZNxkfzBRXvUvXBCKbKfTUQsc';

const DEFAULT_GEMINI_MODELS = [
  'gemini-3.8-flash',
  'gemini-4-hydrogen',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  'gemini-2.5-flash',
];

const GEMINI_TIMEOUT_MS = 22000;
let cachedWorkingModel = null;

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    proveedor: { type: 'STRING' },
    numero_documento: { type: 'STRING' },
    fecha_documento: { type: 'STRING' },
    moneda_detectada: { type: 'STRING' },
    precios_incluyen_iva: { type: 'BOOLEAN' },
    advertencia_general: { type: 'STRING' },
    totales_documento: {
      type: 'OBJECT',
      properties: {
        total_cantidad: { type: 'NUMBER' },
        monto_bruto: { type: 'NUMBER' },
        descuento: { type: 'NUMBER' },
        iva: { type: 'NUMBER' },
        total_final: { type: 'NUMBER' },
      },
      required: ['total_cantidad', 'monto_bruto', 'iva', 'total_final'],
    },
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          codigo_proveedor: { type: 'STRING' },
          descripcion: { type: 'STRING' },
          cantidad: { type: 'NUMBER' },
          costo_unitario: { type: 'NUMBER' },
          subtotal: { type: 'NUMBER' },
          nota_alerta: { type: 'STRING' },
        },
        required: ['codigo_proveedor', 'descripcion', 'cantidad', 'costo_unitario', 'subtotal'],
      },
    },
  },
  required: ['proveedor', 'numero_documento', 'moneda_detectada', 'items', 'totales_documento'],
};

const SYSTEM_PROMPT = `Eres un asistente contable experto en facturas y pedidos de repuestos automotrices en Venezuela.
Analiza las imágenes o el texto suministrado (pueden ser varias páginas o fotos de un mismo lote) y devuelve exclusivamente el JSON solicitado.

Reglas estrictas:
1. PROVEEDOR vs CLIENTE (MUY IMPORTANTE): El comprador/cliente es "HIPER REPUESTOS FAMILYCAR" / "FAMILYCAR". NUNCA pongas "Familycar" ni "Hiper Repuestos" como proveedor. Busca siempre el nombre del emisor/distribuidora en el logo superior, membrete, sello o razón social (incluso si está en letras grandes estilizadas, rotado 90°/180° o ligeramente recortado al borde de la hoja, ej. ATRICA, ATS, Volker, Bosch, Cardone, etc.). Si ves el nombre o logo arriba aunque sea estilizado, devuélvelo limpio (ej. "ATRICA"). Solo si no aparece ningún nombre de empresa arriba pero los códigos comparten un prefijo único claro de distribuidor, usa ese prefijo; deja "" únicamente si no hay ningún indicio.
2. NÚMERO DE DOCUMENTO: Extrae el número de Factura, Pedido, Nota de Entrega u Orden del encabezado leyendo cada dígito con precisión (sin confundir 5 con 8 ni 6 con 8; solo el código limpio, ej. "442054", "0001842"). Si no existe, devuelve "".
3. FECHA: En Venezuela las fechas suelen venir en formato DD-MM-YYYY o DD/MM/YYYY. Convierte siempre a YYYY-MM-DD (ej. "01-12-2026" -> "2026-12-01"). Si no es legible, devuelve "".
4. FOTOS ROTADAS O VARIAS PÁGINAS: Lee correctamente aunque la imagen esté girada 90°, 180° o 270°. Si hay varias páginas del mismo documento, concatena todos los renglones de mercancía en un único arreglo "items", omitiendo filas repetidas de cabecera o "van/vienen".
5. IGNORA ANOTACIONES A MANO AL MARGEN: Cálculos escritos a bolígrafo fuera de las columnas impresas (ej. multiplicaciones sueltas al borde derecho) deben ignorarse. Extrae las filas impresas de repuestos. Si algún número de cantidad o precio tiene una corrección/tachón manuscrito encima que genera duda, extrae el valor más probable y explícalo brevemente en "nota_alerta".
6. MONEDA E IVA: Identifica si los montos están en "USD" o "VES". Si los precios unitarios son antes de IVA y el IVA se suma al final (ej. Monto Bruto + IVA = Total), pon precios_incluyen_iva=false.
7. VALORES NUMÉRICOS Y DECIMALES EXACTOS: Usa 0 si algún campo numérico del pie no aparece impreso. NUNCA redondees ni trunques precios ni subtotales a enteros: lee con precisión todos los centavos después del punto o coma (ej. 8.05, 11.49, 4.93, 16.84), comprobando que cantidad × costo_unitario = subtotal en cada renglón.`;

async function verificarSesionSupabase(authHeader) {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Sesión requerida para usar el lector de facturas.' };
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    return { ok: false, status: 401, error: 'Token de sesión inválido.' };
  }

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || DEFAULT_SUPABASE_URL;
  const supabaseAnonKey =
    process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY;

  try {
    const resp = await fetch(`${supabaseUrl}/auth/v1/user`, {
      method: 'GET',
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${token}`,
      },
    });
    if (!resp.ok) {
      return { ok: false, status: 401, error: 'Tu sesión expiró. Inicia sesión nuevamente.' };
    }
    const user = await resp.json();
    return { ok: true, user };
  } catch {
    return { ok: false, status: 502, error: 'No se pudo validar tu sesión con Supabase.' };
  }
}

function normalizeImageParts(images = []) {
  const parts = [];
  for (const img of images.slice(0, 6)) {
    if (typeof img !== 'string') continue;
    const match = img.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (match) {
      parts.push({
        inlineData: {
          mimeType: match[1],
          data: match[2],
        },
      });
    }
  }
  return parts;
}

function buildGenerationConfig(modelName, useThinkingConfig = true) {
  const genConfig = {
    temperature: 0.1,
    responseMimeType: 'application/json',
    responseSchema: RESPONSE_SCHEMA,
  };
  if (useThinkingConfig) {
    const low = String(modelName || '').toLowerCase();
    if (/gemini-(3|4)/.test(low)) {
      genConfig.thinkingConfig = { thinkingLevel: 'LOW' };
    } else if (/gemini-2\.5/.test(low)) {
      genConfig.thinkingConfig = { thinkingBudget: 0 };
    }
  }
  return genConfig;
}

async function fetchWithTimeout(url, options, timeoutMs = GEMINI_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function requestGeminiModel(apiKey, model, parts, useThinkingConfig = true) {
  const cleanModel = String(model || '').replace(/^models\//, '').trim();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`;

  let response;
  try {
    response = await fetchWithTimeout(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: SYSTEM_PROMPT }],
        },
        contents: [
          {
            role: 'user',
            parts,
          },
        ],
        generationConfig: buildGenerationConfig(cleanModel, useThinkingConfig),
      }),
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      return {
        ok: false,
        status: 504,
        detail: `Tiempo de espera agotado en modelo ${cleanModel}`,
      };
    }
    return { ok: false, status: 502, detail: err?.message || 'Error de red' };
  }

  if (response.ok) {
    const data = await response.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      throw new Error('Gemini no devolvió contenido legible para esta factura.');
    }
    const cleaned = String(rawText)
      .trim()
      .replace(/^```json\s*/i, '')
      .replace(/```$/i, '')
      .trim();
    return { ok: true, parsed: JSON.parse(cleaned), model: cleanModel };
  }

  const errBody = await response.text().catch(() => '');
  let detail = '';
  try {
    detail = JSON.parse(errBody)?.error?.message || '';
  } catch {
    detail = '';
  }

  // Si el modelo no acepta thinkingConfig, reintentar ese mismo modelo sin ese parámetro
  if (response.status === 400 && useThinkingConfig && /thinking/i.test(detail)) {
    return requestGeminiModel(apiKey, cleanModel, parts, false);
  }

  return { ok: false, status: response.status, detail };
}

async function discoverAvailableGeminiModels(apiKey) {
  try {
    const resp = await fetchWithTimeout(
      'https://generativelanguage.googleapis.com/v1beta/models',
      {
        method: 'GET',
        headers: { 'x-goog-api-key': apiKey },
      },
      6000
    );
    if (!resp.ok) return [];
    const data = await resp.json();
    const models = Array.isArray(data?.models) ? data.models : [];

    const candidates = models
      .filter((m) => {
        const methods = m.supportedGenerationMethods || [];
        if (!methods.includes('generateContent')) return false;
        const name = String(m.name || '').toLowerCase();
        if (!name.includes('gemini')) return false;
        if (
          name.includes('embedding') ||
          name.includes('tts') ||
          name.includes('audio') ||
          name.includes('image') ||
          name.includes('robotics') ||
          name.includes('veo') ||
          name.includes('imagen') ||
          name.includes('-pro') ||
          name.includes('ultra')
        ) {
          return false;
        }
        return name.includes('flash') || name.includes('hydrogen') || name.includes('lite');
      })
      .map((m) => String(m.name || '').replace(/^models\//, ''))
      .filter(Boolean)
      .sort((a, b) => {
        const score = (id) => {
          const low = id.toLowerCase();
          const numMatch = low.match(/gemini-(\d+(?:\.\d+)?)/);
          const ver = numMatch ? parseFloat(numMatch[1]) : 1;
          const tierBoost = low.includes('lite') ? 0 : 10;
          const stableBoost = low.includes('exp') || low.includes('preview') ? -1 : 1;
          return tierBoost + ver + stableBoost;
        };
        return score(b) - score(a);
      });

    return candidates;
  } catch {
    return [];
  }
}

async function callGeminiWithFallback(apiKey, parts) {
  const tried = new Set();
  let lastError = null;

  const tryCandidate = async (modelName) => {
    const m = String(modelName || '').replace(/^models\//, '').trim();
    if (!m || tried.has(m)) return null;
    tried.add(m);
    const res = await requestGeminiModel(apiKey, m, parts);
    if (res.ok) {
      cachedWorkingModel = m;
      return res;
    }
    lastError = res;
    return null;
  };

  // 1. Reusar directamente el modelo que ya funcionó en instancias calientes
  if (cachedWorkingModel) {
    const cachedHit = await tryCandidate(cachedWorkingModel);
    if (cachedHit) return cachedHit;
    if (lastError?.status === 404) {
      cachedWorkingModel = null;
    }
  }

  // 2. Descubrir modelos reales activos para evitar perder segundos en alias 404
  const discovered = await discoverAvailableGeminiModels(apiKey);
  const queue = [...discovered, ...DEFAULT_GEMINI_MODELS];

  for (const model of queue) {
    const hit = await tryCandidate(model);
    if (hit) return hit;
    if (
      lastError &&
      lastError.status !== 404 &&
      lastError.status !== 429 &&
      lastError.status !== 503 &&
      lastError.status !== 504
    ) {
      break;
    }
  }

  const status = lastError?.status || 502;
  if (status === 429) {
    throw Object.assign(
      new Error(
        'Se alcanzó temporalmente el límite gratuito por minuto/día de Gemini. Espera unos segundos o carga manualmente.'
      ),
      { status: 429 }
    );
  }
  if (status === 504) {
    throw Object.assign(
      new Error(
        'El lector de Gemini tardó demasiado con esta foto. Toma la foto más derecha o con mejor luz e inténtalo de nuevo.'
      ),
      { status: 504 }
    );
  }
  if (status === 400 || status === 403) {
    throw Object.assign(
      new Error(
        `Error de API Gemini (${status})${lastError?.detail ? `: ${lastError.detail}` : '. Verifica que tu GEMINI_API_KEY sea válida.'}`
      ),
      { status: 400 }
    );
  }
  throw Object.assign(
    new Error(
      `Error en lector de factura (${status})${lastError?.detail ? `: ${lastError.detail}` : '. Revisa que la imagen o PDF esté legible.'}`
    ),
    { status: 502 }
  );
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Método no permitido' });
  }

  const auth = await verificarSesionSupabase(req.headers.authorization);
  if (!auth.ok) {
    return res.status(auth.status).json({ error: auth.error });
  }

  const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    return res.status(503).json({
      error:
        'Falta configurar GEMINI_API_KEY gratuita en Vercel para leer fotos/PDF automáticamente. Puedes seguir cargando manualmente.',
      missingApiKey: true,
    });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    const images = Array.isArray(body.images) ? body.images : [];
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    const fileNames = Array.isArray(body.fileNames) ? body.fileNames : [];

    const parts = [];
    if (fileNames.length > 0) {
      parts.push({
        text: `Archivos adjuntos en este lote (${fileNames.length}): ${fileNames.join(', ')}`,
      });
    }
    if (text) {
      parts.push({
        text: `TEXTO EXTRAÍDO DEL DOCUMENTO:\n${text.slice(0, 60000)}`,
      });
    }
    const imageParts = normalizeImageParts(images);
    parts.push(...imageParts);

    if (parts.length === 0 || (imageParts.length === 0 && !text)) {
      return res.status(400).json({
        error: 'No se recibió imagen ni texto legible para analizar.',
      });
    }

    const { parsed, model } = await callGeminiWithFallback(apiKey, parts);
    return res.status(200).json({
      ok: true,
      model,
      data: parsed,
    });
  } catch (err) {
    const status = err?.status || 500;
    return res.status(status).json({
      error: err?.message || 'Error inesperado analizando la factura.',
    });
  }
}
