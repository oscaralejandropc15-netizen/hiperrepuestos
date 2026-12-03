import { supabase } from './supabaseClient';

const MAX_PAGES_TOTAL = 6;
const MAX_IMAGE_DIM = 1800;
const JPEG_QUALITY = 0.9;
const SMALL_LOSSLESS_BYTES = 650 * 1024;

function readFileAsArrayBuffer(file) {
  return file.arrayBuffer();
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`No se pudo leer "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

async function compressImageElementToJpeg(bitmapOrImg, origW, origH) {
  const maxDim = Math.max(origW, origH);
  const scale = maxDim > MAX_IMAGE_DIM ? MAX_IMAGE_DIM / maxDim : 1;
  const w = Math.max(1, Math.round(origW * scale));
  const h = Math.max(1, Math.round(origH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmapOrImg, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', JPEG_QUALITY);
}

async function compressImageFile(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      try {
        if (
          file.size <= SMALL_LOSSLESS_BYTES &&
          Math.max(bitmap.width, bitmap.height) <= MAX_IMAGE_DIM &&
          String(file.type || '').toLowerCase() === 'image/png'
        ) {
          return await readFileAsDataUrl(file);
        }
        return await compressImageElementToJpeg(bitmap, bitmap.width, bitmap.height);
      } finally {
        bitmap.close?.();
      }
    } catch {
      // Fallback a HTMLImageElement si createImageBitmap con opciones no está disponible
    }
  }

  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = async () => {
      try {
        const dataUrl = await compressImageElementToJpeg(
          img,
          img.naturalWidth || img.width,
          img.naturalHeight || img.height
        );
        resolve(dataUrl);
      } catch (err) {
        reject(err);
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`No se pudo cargar la imagen "${file.name}".`));
    };
    img.src = url;
  });
}

function groupPdfTextItemsIntoLines(items = []) {
  const rows = [];
  for (const item of items) {
    const str = (item.str || '').trim();
    if (!str) continue;
    const x = item.transform?.[4] ?? 0;
    const y = item.transform?.[5] ?? 0;

    let row = rows.find((r) => Math.abs(r.y - y) <= 4);
    if (!row) {
      row = { y, cells: [] };
      rows.push(row);
    }
    row.cells.push({ x, str });
  }

  rows.sort((a, b) => b.y - a.y);
  return rows
    .map((r) =>
      r.cells
        .sort((a, b) => a.x - b.x)
        .map((c) => c.str)
        .join(' | ')
    )
    .join('\n');
}

async function renderPdfPageToJpeg(page) {
  const baseViewport = page.getViewport({ scale: 1 });
  const maxDim = Math.max(baseViewport.width, baseViewport.height) || 1000;
  const scale = Math.min(2.2, Math.max(1.25, MAX_IMAGE_DIM / maxDim));
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({ canvasContext: ctx, viewport }).promise;
  return canvas.toDataURL('image/jpeg', JPEG_QUALITY);
}

async function extractFromPdfFile(file, remainingSlots, onProgress) {
  const [pdfjsLib, workerUrlMod] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrlMod.default;

  const buffer = await readFileAsArrayBuffer(file);
  const pdf = await pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    verbosity: 0,
  }).promise;
  const totalPages = Math.min(pdf.numPages, remainingSlots);

  const textChunks = [];
  const imageChunks = [];

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    onProgress?.(`Procesando PDF "${file.name}" (pág. ${pageNum}/${totalPages})...`);
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();
    const pageText = groupPdfTextItemsIntoLines(content.items);
    const usefulChars = pageText.replace(/[\s|]+/g, '').length;

    if (usefulChars >= 120) {
      textChunks.push(`--- ${file.name} (Página ${pageNum}) ---\n${pageText}`);
    } else {
      const jpeg = await renderPdfPageToJpeg(page);
      imageChunks.push(jpeg);
    }
  }

  return {
    textChunks,
    imageChunks,
    pagesConsumed: totalPages,
    truncated: pdf.numPages > totalPages,
  };
}

function htmlTablesToStructuredText(html = '') {
  if (!html) return '';
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const lines = [];

  const blocks = doc.body.querySelectorAll('p, tr, h1, h2, h3, h4, li');
  blocks.forEach((el) => {
    if (el.tagName === 'TR') {
      const cells = Array.from(el.querySelectorAll('td, th')).map((c) =>
        (c.textContent || '').replace(/\s+/g, ' ').trim()
      );
      if (cells.some(Boolean)) {
        lines.push(cells.join(' | '));
      }
    } else if (!el.closest('tr')) {
      const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (txt) lines.push(txt);
    }
  });

  return lines.join('\n');
}

async function extractFromWordFile(file, onProgress) {
  onProgress?.(`Extrayendo texto de Word "${file.name}"...`);
  const mammothMod = await import('mammoth');
  const mammoth = mammothMod.default?.convertToHtml ? mammothMod.default : mammothMod;
  const arrayBuffer = await readFileAsArrayBuffer(file);
  const { value: html } = await mammoth.convertToHtml({ arrayBuffer });
  const structured = htmlTablesToStructuredText(html);
  if (structured.trim().length >= 30) {
    return `--- ${file.name} ---\n${structured}`;
  }
  const { value: rawText } = await mammoth.extractRawText({ arrayBuffer });
  return `--- ${file.name} ---\n${rawText || ''}`;
}

/**
 * Procesa una lista mixta de archivos (imágenes, PDFs, Word .docx, TXT/CSV) en el cliente
 * para enviar el menor peso posible a /api/parse-invoice.
 */
export async function prepararYAnalizarDocumentos(files = [], { onProgress } = {}) {
  if (!files || files.length === 0) {
    throw new Error('Selecciona al menos una foto, PDF o documento Word.');
  }

  const images = [];
  const textSections = [];
  const fileNames = [];
  let slotsLeft = MAX_PAGES_TOTAL;
  let hayPaginasOmitidas = false;

  for (const file of files) {
    if (slotsLeft <= 0) {
      hayPaginasOmitidas = true;
      break;
    }

    const nameLower = (file.name || '').toLowerCase();
    const mimeLower = (file.type || '').toLowerCase();
    fileNames.push(file.name);

    if (mimeLower === 'application/pdf' || nameLower.endsWith('.pdf')) {
      const pdfRes = await extractFromPdfFile(file, slotsLeft, onProgress);
      textSections.push(...pdfRes.textChunks);
      images.push(...pdfRes.imageChunks);
      slotsLeft -= pdfRes.pagesConsumed;
      if (pdfRes.truncated) hayPaginasOmitidas = true;
    } else if (
      nameLower.endsWith('.docx') ||
      mimeLower === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    ) {
      const wordText = await extractFromWordFile(file, onProgress);
      textSections.push(wordText);
      slotsLeft -= 1;
    } else if (nameLower.endsWith('.doc')) {
      throw new Error(
        `El archivo "${file.name}" usa formato Word antiguo (.doc). Guárdalo como .docx o PDF para importarlo.`
      );
    } else if (
      mimeLower.startsWith('text/') ||
      nameLower.endsWith('.txt') ||
      nameLower.endsWith('.csv')
    ) {
      onProgress?.(`Leyendo archivo de texto "${file.name}"...`);
      const txt = await file.text();
      textSections.push(`--- ${file.name} ---\n${txt}`);
      slotsLeft -= 1;
    } else if (mimeLower.startsWith('image/') || /\.(jpe?g|png|webp|bmp)$/i.test(nameLower)) {
      onProgress?.(`Optimizando imagen "${file.name}"...`);
      const jpeg = await compressImageFile(file);
      images.push(jpeg);
      slotsLeft -= 1;
    } else {
      throw new Error(
        `Formato no compatible en "${file.name}". Usa fotos (JPG/PNG), PDF o Word (.docx).`
      );
    }
  }

  onProgress?.('Enviando al lector de facturas (máx. 45s)...');

  const {
    data: { session },
  } = await supabase.auth.getSession();

  const token = session?.access_token;
  if (!token) {
    throw new Error('Tu sesión expiró. Vuelve a iniciar sesión para importar facturas.');
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 45000);
  let resp;
  try {
    resp = await fetch('/api/parse-invoice', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        images: images.slice(0, MAX_PAGES_TOTAL),
        text: textSections.join('\n\n'),
        fileNames,
      }),
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error(
        'La lectura tardó demasiado (>45s). Vuelve a intentar o sube la foto más nítida/recortada.'
      );
    }
    throw new Error('Error de red comunicando con el lector. Revisa tu conexión e intenta de nuevo.');
  } finally {
    clearTimeout(timeoutId);
  }

  const contentType = resp.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    if (resp.status === 504) {
      throw new Error(
        'El servidor tardó demasiado procesando la foto (504). Toma la foto más derecha o súbela en menor tamaño.'
      );
    }
    throw new Error(
      'El servicio de lectura (/api/parse-invoice) no devolvió una respuesta válida. Reintenta en unos segundos.'
    );
  }

  const json = await resp.json().catch(() => ({}));
  if (!resp.ok || !json?.data) {
    throw new Error(
      json?.error || `No se pudo leer la factura (HTTP ${resp.status}). Intenta de nuevo.`
    );
  }

  return {
    parsed: json.data,
    model: json.model || '',
    hayPaginasOmitidas,
  };
}
