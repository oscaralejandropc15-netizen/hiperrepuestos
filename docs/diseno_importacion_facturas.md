# Diseño: Importación Rápida de Facturas y Control Anti-Duplicados

**Proyecto:** Hiper Repuestos Familycar C.A.  
**Fecha:** 2026-12-03  
**Estado:** Diseño validado (pendiente de implementación)  
**Presupuesto / Cuota:** $0 (Vercel + Supabase Free Tier + Gemini Free Tier)

---

## 1. Resumen de Entendimiento

- **Qué se construye:** Asistente de importación de facturas (foto, PDF digital o escaneado, Word `.docx`) dentro de **Entrada de Mercancía** (`ModuloIngresoMercancia.jsx`), con tabla de revisión previa, validación matemática, aprendizaje de códigos y bloqueo anti-duplicados entre dispositivos.
- **Por qué existe:** Acelerar la carga de facturas largas (*dos PDF full* o listas impresas) sin que los empleados tecleen cada renglón ni introduzcan errores o cargas repetidas.
- **Para quién es:** Varios empleados y administradores operando desde distintos teléfonos móviles y computadoras.
- **Restricciones clave:**
  - Mantener operación gratuita (**Supabase Free** con mínimo *egress* y sin guardar imágenes/PDFs en Storage).
  - Soportar archivos mixtos (fotos físicas rotadas con rayones manuscritos, PDFs y Word).
  - Detectar facturas duplicadas entre diferentes empleados/dispositivos.
  - Resolver códigos y nombres distintos del proveedor respecto al código corto interno.
- **Fuera de alcance (Non-goals):**
  - Carga automática directa a stock sin revisión ni confirmación humana.
  - Repositorio o archivo histórico de fotos/PDFs originales en la nube.
  - Libro fiscal contable SENIAT o gestión completa de retenciones IVA/ISLR.

---

## 2. Supuestos y Requisitos No Funcionales (NFR)

- **Escala y tráfico:** 2 a 10 usuarios; aprox. 1 a 15 facturas grandes por día (5 a 120 renglones por recepción), dentro de las cuotas gratuitas de Gemini API, Vercel y Supabase Free.
- **Rendimiento:** Extracción de una factura en ~3 a 10 segundos; carga bajo demanda (*lazy import*) de extractores `.docx`/PDF para no penalizar el arranque del POS; emparejamiento contra catálogo 100% en memoria vía `getCatalogoCached()`.
- **Seguridad y privacidad:** La clave `GEMINI_API_KEY` reside únicamente en variables de entorno de Vercel (`/api/parse-invoice`). El endpoint valida el JWT de sesión de Supabase Auth antes de invocar la IA. Las fotos/PDFs se procesan al vuelo y se descartan al confirmar.
- **Confiabilidad y respaldo:** Si falla internet, la foto es ilegible o se agota el cupo gratuito diario, el empleado mantiene disponible el formulario manual y la edición libre de la tabla.
- **Mantenimiento:** Cero servidores propios o reglas frágiles por plantilla de proveedor; solo 1 API key gratuita de Google AI Studio en Vercel y 1 migración SQL en Supabase.

---

## 3. Decision Log

| ID | Decisión | Alternativas consideradas | Motivo de la elección |
|---|---|---|---|
| **D1** | **Enfoque híbrido:** extracción local en navegador para `.docx`/PDF digital + Gemini Flash Free vía Vercel Serverless para fotos/PDF escaneados. | 1) OCR 100% local en navegador (`tesseract.js`).<br>2) Solo PDF/Word digitales + captura manual mirando foto lado a lado. | En pruebas reales (ej. foto rotada 90° de *ATRICA Pedido 442054* con anotaciones a mano), el OCR local rompe columnas y descarga ~15–20 MB en celulares, mientras Gemini Free devuelve JSON estructurado limpio a costo $0. |
| **D2** | **Anti-duplicados centralizado y ultraligero en Supabase:** tabla `recepciones_mercancia` (~500 bytes/factura) con índice único parcial y `firma_hash`, sin guardar archivos. | 1) Historial solo en `localStorage` (estado actual).<br>2) Subir fotos/PDFs a Supabase Storage. | Varios empleados cargan desde dispositivos distintos (`localStorage` no comparte estado) y guardar archivos saturaría la cuota gratuita de Supabase Storage/Egress. |
| **D3** | **Memoria de códigos distintos:** tabla `equivalencias_proveedor` (`proveedor_norm + codigo_proveedor → producto_id`) + sugerencias locales por código/descripción. | 1) Coincidencia exacta solo por `codigo_corto`.<br>2) Creación obligatoria de SKU nuevo por cada código de proveedor distinto. | Evita crear repuestos duplicados cuando el proveedor usa otro código; la primera vinculación entrena al sistema para futuras facturas del mismo proveedor. |
| **D4** | **Semáforo y cuadre matemático previo al guardado:** bloquea confirmar si `cant × costo ≠ subtotal` o faltan asignaciones. | Carga directa al confirmar lectura de IA. | Previene errores por números borrosos, IVA incluido o cifras escritas a mano sobre la factura física. |
| **D5** | **Autenticación del endpoint serverless:** verificar JWT de Supabase Auth y excluir `/api/(.*)` en `vercel.json`. | Endpoint público sin token. | Impide abuso externo de la API key gratuita de Gemini y evita que la regla SPA de Vite intercepte las llamadas a `/api/*`. |

---

## 4. Diseño Técnico Final

### 4.1. Infraestructura y Endpoint (`/api/parse-invoice.js`)
1. **`vercel.json`:** Actualizar regla de rewrite a `"/((?!api/).*)"` para exponer Vercel Serverless Functions bajo `/api/`.
2. **`api/parse-invoice.js`:**
   - Recibe `{ mode: 'images' | 'text', images?: string[], text?: string, fileNames?: string[] }` junto con header `Authorization: Bearer <supabase_access_token>`.
   - Valida el JWT contra Supabase (`GET /auth/v1/user` con `VITE_SUPABASE_URL` / `SUPABASE_URL` y anon key).
   - Invoca `gemini-2.5-flash` (vía `GEMINI_API_KEY`) con `responseMimeType: "application/json"` y esquema estricto solicitando:
     - `proveedor`, `numero_documento`, `fecha_documento`, `moneda_detectada` (`USD` | `VES`)
     - `items[]`: `{ codigo_proveedor, descripcion, cantidad, costo_unitario, subtotal, nota_alerta }`
     - `totales_documento`: `{ total_cantidad, monto_bruto, iva, total_final }`
   - Instrucción explícita en el prompt del sistema: soportar hojas rotadas (90°/180°/270°), combinar múltiples imágenes/páginas de un mismo lote (*dos PDF full*) e ignorar anotaciones manuscritas fuera de la tabla impresa.

### 4.2. Preparación de Archivos en Navegador (`src/lib/invoiceExtractor.js`)
- Cargado de forma dinámica (`import()`) al abrir el importador:
  - **`.docx` (Word):** extraído en cliente vía `mammoth` (texto plano + tablas).
  - **`.pdf`:** extraído vía `pdfjs-dist`; si el PDF tiene capa de texto legible (>120 caracteres por página útil), se envía texto; si es escaneado, renderiza páginas a `<canvas>` comprimido (JPEG ~1600px máx, calidad ~0.82). Acepta varios archivos en el mismo lote (hasta 6 páginas por operación para proteger límites gratuitos).
  - **Imágenes (`.jpg`, `.png`, `.webp`, cámara móvil):** compresión inteligente manteniendo legibilidad de tablas con tamaño reducido para redes móviles.

### 4.3. Esquema en Supabase (`supabase/migrations/20261203_recepciones_e_equivalencias.sql`)
1. **`public.recepciones_mercancia`:**
   - Columnas: `id UUID PK`, `proveedor_norm TEXT`, `proveedor_nombre TEXT`, `numero_documento TEXT`, `fecha_documento DATE`, `moneda VARCHAR(10) DEFAULT 'USD'`, `tasa_bcv NUMERIC(12,4)`, `monto_bruto_usd NUMERIC(12,2)`, `iva_usd NUMERIC(12,2)`, `total_usd NUMERIC(12,2)`, `total_renglones INTEGER`, `total_piezas INTEGER`, `firma_hash TEXT`, `items_json JSONB`, `estado TEXT DEFAULT 'activa'`, `motivo_anulacion TEXT`, `notas TEXT`, `usuario_email TEXT`, `created_at TIMESTAMPTZ`.
   - **Índice único anti-duplicados:**
     - `UNIQUE (proveedor_norm, numero_documento) WHERE estado = 'activa' AND numero_documento IS NOT NULL AND numero_documento <> ''`
   - Índice sobre `firma_hash` para detectar facturas sin número visible.
   - Políticas RLS restringidas a usuarios autenticados (`auth.role() = 'authenticated'`).

2. **`public.equivalencias_proveedor`:**
   - Columnas: `id UUID PK`, `proveedor_norm TEXT`, `codigo_proveedor_norm TEXT`, `descripcion_proveedor TEXT`, `producto_id UUID REFERENCES public.productos(id) ON DELETE CASCADE`, `updated_at TIMESTAMPTZ`.
   - Índice único: `(proveedor_norm, codigo_proveedor_norm)`.
   - RLS restringido a `authenticated`.

### 4.4. Caché, Flujo en UI y Control Anti-Errores
- **Caché (`src/lib/queryCache.js`):**
  - `getRecepcionesCached()` (últimas `50` recepciones, TTL + `sessionStorage`) y `getEquivalenciasProveedorCached(proveedorNorm)` para minimizar lecturas repetidas en Supabase Free.
- **`ModuloIngresoMercancia.jsx` + `ImportadorFacturaModal.jsx`:**
  - Nuevo campo **Nro. Factura / Pedido** junto al selector de proveedor.
  - Botón **"Importar factura (Foto / PDF / Word)"** que acepta múltiples fotos/PDFs a la vez.
  - **Verificación inmediata de duplicados:** al recibir el JSON de `/api/parse-invoice`, consulta si existe una recepción activa por `(proveedor_norm, numero_documento)` o `firma_hash`; si existe, bloquea la carga mostrando usuario, fecha y monto registrados.
  - **Semáforo de conciliación por renglón:**
    - **Verde:** coincide por `equivalencias_proveedor`, `codigo_corto` o `referencia`.
    - **Ámbar:** sugerencia aproximada (p. ej. código parcial o palabras clave de descripción) o pendiente de vincular / crear repuesto con el modal express.
    - **Rojo:** descuadre matemático (`|cantidad × costo - subtotal| > $0.05`), cantidad ≤ 0 o costo faltante.
  - **Controles de cabecera de lote:**
    - Switch rápido de costos detectados (`Netos USD` / `Con IVA 16% incluido (descontar IVA)` / `En Bs. (convertir a USD BCV)`).
    - Comparador en tiempo real entre suma de renglones y totales del pie de factura (`Cantidad` y `Monto Bruto`).
  - **Confirmación:** exige resolver o descartar renglones en rojo; actualiza `productos` (stock y `costo_usd`), inserta en `recepciones_mercancia`, hace upsert en `equivalencias_proveedor` para asignaciones nuevas e invalida `queryCache`.
  - **Histórico y Eliminados:** sincroniza las recepciones desde `recepciones_mercancia`; al anular una recepción pasa a `estado = 'anulada'` (opcionalmente revirtiendo stock), liberando el número de documento por si se necesita recargar corregida.

---

## 5. Estrategia de Pruebas y Criterios de Aceptación

1. **Caso real rotado con rayones:** probar con la foto de *ATRICA Pedido `442054`* (verificando orientación correcta, 4 renglones exactos, `12` unidades, `$126.16` bruto, ignorando `80 / 16 x 15` manuscrito).
2. **Carga multipágina ("dos PDF full") y `.docx`:** confirmar extracción combinada en una sola tabla de revisión.
3. **Bloqueo anti-duplicados multi-dispositivo:** intentar subir nuevamente `ATRICA + 442054` desde otro navegador/sesión y validar bloqueo informativo; anular la primera recepción y confirmar que permite recargar.
4. **Semáforo matemático y equivalencias:** alterar una cantidad o subtotal para verificar alerta en rojo; vincular `ATS-22176` a un código interno diferente y comprobar pre-emparejamiento automático en la siguiente carga.
5. **Compilación y Egress:** `npm run build` sin errores, chunk de PDF/Word separado por carga dinámica y sin escrituras ni descargas en Supabase Storage.

---

## 6. Requisitos de Despliegue (Acción del Usuario al Publicar)

1. Ejecutar la migración SQL en el SQL Editor de Supabase.
2. Obtener una clave gratuita en Google AI Studio y configurarla en Vercel como `GEMINI_API_KEY` (junto con `SUPABASE_URL` y `SUPABASE_ANON_KEY` si no estuvieran definidas para serverless).
