const DEFAULT_SUPABASE_URL = 'https://rlwugrqpavdxwrubvqym.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJsd3VncnFwYXZkeHdydWJ2cXltIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTM4OTI1NDIsImV4cCI6MjEwOTQ2ODU0Mn0.88PwIDvhQn7KeHUlNBjZNxkfzBRXvUvXBCKbKfTUQsc';

const GEMINI_MODELS = ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'];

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
1. PROVEEDOR vs CLIENTE: El comprador siempre es "HIPER REPUESTOS FAMILYCAR" / "FAMILYCAR". NUNCA pongas "Familycar" ni "Hiper Repuestos" como proveedor. El proveedor es el emisor/distribuidora del encabezado o logo (ej. ATRICA, ATS, Volker, Bosch, Cardone, etc.). Si no se distingue, devuelve "".
2. NÚMERO DE DOCUMENTO: Extrae el número de Factura, Pedido, Nota de Entrega u Orden más claro del encabezado (solo el código/número limpio, ej. "442054", "0001842"). Si no existe, devuelve "".
3. FECHA: En Venezuela las fechas suelen venir en formato DD-MM-YYYY o DD/MM/YYYY. Convierte siempre a YYYY-MM-DD (ej. "01-12-2026" -> "2026-12-01"). Si no es legible, devuelve "".
4. FOTOS ROTADAS O VARIAS PÁGINAS: Lee correctamente aunque la imagen esté girada 90°, 180° o 270°. Si hay varias páginas del mismo documento, concatena todos los renglones de mercancía en un único arreglo "items", omitiendo filas repetidas de cabecera o "van/vienen".
5. IGNORA ANOTACIONES A MANO AL MARGEN: Cálculos escritos a bolígrafo fuera de las columnas impresas (ej. multiplicaciones sueltas al borde derecho) deben ignorarse. Extrae las filas impresas de repuestos. Si algún número de cantidad o precio tiene una corrección/tachón manuscrito encima que genera duda, extrae el valor más probable y explícalo brevemente en "nota_alerta".
6. MONEDA E IVA: Identifica si los montos están en "USD" o "VES". Si los precios unitarios son antes de IVA y el IVA se suma al final (ej. Monto Bruto + IVA = Total), pon precios_incluyen_iva=false.
7. VALORES NUMÉRICOS: Usa 0 si algún campo numérico del pie no aparece impreso. Asegúrate de conservar los decimales exactos (ej. 16.84).`;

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

async function callGeminiWithFallback(apiKey, parts) {
  let lastError = null;
  for (const model of GEMINI_MODELS) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
          responseSchema: RESPONSE_SCHEMA,
        },
      }),
    });

    if (response.ok) {
      const data = await response.json();
      const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!rawText) {
        throw new Error('Gemini no devolvió contenido legible para esta factura.');
      }
      return { parsed: JSON.parse(rawText), model };
    }

    const errBody = await response.text().catch(() => '');
    lastError = { status: response.status, body: errBody };
    // Reintentar otro modelo solo si el modelo no existe o alcanzó cuota temporal
    if (response.status !== 404 && response.status !== 429 && response.status !== 503) {
      break;
    }
  }

  const status = lastError?.status || 502;
  if (status === 429) {
    throw Object.assign(
      new Error('Se alcanzó temporalmente el límite gratuito por minuto/día de Gemini. Espera unos segundos o carga manualmente.'),
      { status: 429 }
    );
  }
  throw Object.assign(
    new Error(`Error en lector de factura (${status}). Revisa que la imagen o PDF esté legible.`),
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

  const apiKey = process.env.GEMINI_API_KEY;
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
