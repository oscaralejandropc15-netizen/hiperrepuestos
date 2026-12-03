import React, { useState, useMemo, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Upload,
  Camera,
  FileText,
  Trash2,
  Sparkles,
  AlertTriangle,
  AlertCircle,
  CheckCircle2,
  Search,
  Plus,
  Link2,
  ShieldAlert,
  Loader2,
  Check,
  Eye,
} from 'lucide-react';
import { supabase } from '../lib/supabaseClient';
import { getBackdropProps } from '../lib/modalBackdrop';
import { formatUSD } from '../lib/formatters';
import {
  getEquivalenciasProveedorCached,
  checkRecepcionDuplicada,
} from '../lib/queryCache';
import { prepararYAnalizarDocumentos } from '../lib/invoiceExtractor';
import {
  normalizeProveedor,
  normalizeCodigo,
  computeInvoiceHash,
  convertirMontoAUsdNeto,
  extractSearchHints,
  calcularPrecioVentaSugerido,
  inferirMarcaRepuesto,
  matchProductCandidates,
  evaluateImportedRowHealth,
} from '../lib/invoiceMatching';

function SelectorProductoInline({
  row,
  productos,
  onSelect,
  onToggleModoNuevo,
  onUpdateNuevoField,
  onCrearExpress,
}) {
  const [busqueda, setBusqueda] = useState('');
  const [abierto, setAbierto] = useState(false);

  const hints = useMemo(
    () => extractSearchHints(row.descripcion_proveedor, row.codigo_proveedor),
    [row.descripcion_proveedor, row.codigo_proveedor]
  );

  const resultados = useMemo(() => {
    const q = (busqueda || '').trim().toLowerCase();
    if (!q) return row.candidates || [];
    const tokens = q.split(/\s+/).filter(Boolean);
    return productos
      .filter((p) => {
        const haystack = [
          p.codigo_corto,
          p.referencia,
          p.descripcion,
          p.marca_producto || p.marca,
          p.modelo_vehiculo,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return tokens.every((tok) => haystack.includes(tok));
      })
      .slice(0, 12);
  }, [busqueda, productos, row.candidates]);

  if (row.producto && !row.editandoProducto) {
    return (
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="font-mono font-bold text-[11px] bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300 px-1.5 py-0.5 rounded shrink-0">
              {row.producto.codigo_corto}
            </span>
            <span className="text-xs font-semibold text-slate-900 dark:text-white uppercase truncate">
              {row.producto.descripcion}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onSelect(null, { editandoProducto: true, modoNuevo: false })}
            className="text-[11px] font-semibold text-slate-500 hover:text-red-600 dark:hover:text-red-400 cursor-pointer shrink-0"
          >
            Cambiar
          </button>
        </div>

        <div className="flex items-center gap-2 flex-wrap text-[11px] text-slate-500 dark:text-slate-400">
          <span>Stock actual: {parseInt(row.producto.stock, 10) || 0}</span>
          {row.matchType === 'equivalencia' && (
            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold">
              <Link2 className="w-3 h-3" /> Equivalencia guardada
            </span>
          )}
          {row.codigo_proveedor &&
            normalizeCodigo(row.codigo_proveedor) !== normalizeCodigo(row.producto.codigo_corto) && (
              <label className="inline-flex items-center gap-1 cursor-pointer select-none text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={Boolean(row.recordarEquivalencia)}
                  onChange={(e) =>
                    onSelect(row.producto, {
                      editandoProducto: false,
                      recordarEquivalencia: e.target.checked,
                    })
                  }
                  className="rounded border-slate-300 text-red-600 focus:ring-red-500"
                />
                <span>Recordar «{row.codigo_proveedor}»</span>
              </label>
            )}
        </div>
      </div>
    );
  }

  if (row.modoNuevo) {
    return (
      <div className="p-2.5 rounded-xl bg-sky-50/70 dark:bg-sky-500/[0.07] border border-sky-200 dark:border-sky-500/25 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-sky-800 dark:text-sky-300">
            Código no encontrado en catálogo · Se registrará automático al cargar
          </span>
          <div className="flex items-center gap-2 text-[11px]">
            <button
              type="button"
              onClick={() => onToggleModoNuevo(false)}
              className="font-semibold text-slate-600 dark:text-slate-300 hover:text-red-600 cursor-pointer underline"
            >
              Buscar existente
            </button>
            <button
              type="button"
              onClick={() => onCrearExpress(row)}
              className="font-semibold text-sky-700 dark:text-sky-300 hover:underline cursor-pointer"
            >
              Ficha completa
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div>
            <label className="block text-[10px] text-slate-500 dark:text-slate-400">
              Código corto nuevo *
            </label>
            <input
              type="text"
              autoComplete="off"
              value={row.nuevo_codigo ?? row.codigo_proveedor ?? ''}
              onChange={(e) => onUpdateNuevoField('nuevo_codigo', e.target.value.toUpperCase())}
              placeholder="Ej. ATS-M-022-R"
              className="input-field h-9 px-2.5 font-mono font-bold text-xs uppercase bg-white dark:bg-[#090d16]"
            />
          </div>
          <div>
            <label className="block text-[10px] text-slate-500 dark:text-slate-400">
              Precio venta sugerido ($ USD)
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={row.nuevo_precio_usd ?? ''}
              onChange={(e) => {
                onUpdateNuevoField('nuevo_precio_usd', e.target.value);
                onUpdateNuevoField('precioEditadoManual', true);
              }}
              placeholder="0.00"
              className="input-field h-9 px-2.5 font-mono font-bold text-xs text-right bg-white dark:bg-[#090d16]"
            />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      {row.suggestedProduct && !row.producto && (
        <div className="p-2 rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/25 flex items-center justify-between gap-2 flex-wrap">
          <div className="text-[11px] text-amber-900 dark:text-amber-200 min-w-0">
            <span className="font-semibold">Mismo código en catálogo:</span>{' '}
            <strong className="font-mono">{row.suggestedProduct.codigo_corto}</strong> ·{' '}
            <span className="uppercase">{row.suggestedProduct.descripcion}</span>
          </div>
          <button
            type="button"
            onClick={() =>
              onSelect(row.suggestedProduct, {
                editandoProducto: false,
                modoNuevo: false,
                recordarEquivalencia: true,
              })
            }
            className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
          >
            <Check className="w-3 h-3" />
            <span>Vincular</span>
          </button>
        </div>
      )}

      <div className="flex items-center gap-1.5">
        <div className="relative flex-1 min-w-0">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            autoComplete="off"
            value={busqueda}
            onFocus={() => {
              if (busqueda.trim() || (row.candidates || []).length > 0) setAbierto(true);
            }}
            onChange={(e) => {
              setBusqueda(e.target.value);
              setAbierto(true);
            }}
            placeholder="Buscar en tu catálogo (código o descripción)..."
            className="input-field h-10 sm:h-9 pl-8 pr-8 text-xs"
          />
          {busqueda && (
            <button
              type="button"
              onClick={() => setBusqueda('')}
              aria-label="Limpiar búsqueda"
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => onToggleModoNuevo(true)}
          title="Registrar automáticamente al cargar"
          className="h-10 sm:h-9 px-3 btn-secondary text-[11px] inline-flex items-center gap-1 shrink-0 text-sky-700 dark:text-sky-300"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Crear automático</span>
        </button>
      </div>

      {hints.length > 0 && (
        <div className="flex items-center gap-1 flex-wrap">
          <span className="text-[10px] text-slate-400 mr-0.5">Buscar rápido:</span>
          {hints.map((h) => (
            <button
              key={h}
              type="button"
              onClick={() => {
                setBusqueda(h);
                setAbierto(true);
              }}
              className="px-2 py-0.5 rounded-md bg-slate-100 hover:bg-red-50 dark:bg-white/[0.06] dark:hover:bg-red-500/15 text-[10px] font-semibold text-slate-600 dark:text-slate-300 hover:text-red-700 dark:hover:text-red-300 cursor-pointer transition-colors"
            >
              {h}
            </button>
          ))}
        </div>
      )}

      {abierto && (
        <div className="max-h-48 overflow-y-auto rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0b1120] divide-y divide-slate-100 dark:divide-white/[0.06] shadow-lg">
          <div className="px-3 py-1.5 bg-slate-50 dark:bg-[#090d16] flex items-center justify-between text-[11px] text-slate-500 sticky top-0">
            <span>Coincidencias ({resultados.length})</span>
            <button
              type="button"
              onClick={() => setAbierto(false)}
              className="font-semibold hover:text-slate-800 dark:hover:text-white cursor-pointer"
            >
              Ocultar
            </button>
          </div>
          {resultados.length === 0 ? (
            <div className="p-2.5 text-[11px] text-slate-500 text-center">
              Sin coincidencias para «{busqueda}». Usa <strong>+ Crear automático</strong>.
            </div>
          ) : (
            resultados.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  onSelect(p, { editandoProducto: false, modoNuevo: false, recordarEquivalencia: true });
                  setAbierto(false);
                }}
                className="w-full text-left px-3 py-2 hover:bg-red-50/70 dark:hover:bg-white/[0.05] flex items-center justify-between gap-2 text-xs cursor-pointer"
              >
                <div className="min-w-0">
                  <span className="font-mono font-bold text-red-700 dark:text-red-300 mr-1.5">
                    {p.codigo_corto}
                  </span>
                  <span className="uppercase text-slate-800 dark:text-slate-100 font-medium">
                    {p.descripcion}
                  </span>
                  {p.modelo_vehiculo && (
                    <span className="block text-[10px] text-slate-400 truncate">
                      {p.marca_producto || p.marca} · {p.modelo_vehiculo}
                    </span>
                  )}
                </div>
                <span className="font-mono text-[11px] text-slate-500 shrink-0">
                  Stock: {parseInt(p.stock, 10) || 0}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export default function ImportadorFacturaModal({
  open,
  onClose,
  productos = [],
  tasaBCV,
  proveedoresSugeridos = [],
  historialRecepcionesLocal = [],
  onVerRecepcionExistente,
  onAbrirCrearExpress,
  onConfirmarImportacion,
}) {
  const fileInputRef = useRef(null);
  const cameraInputRef = useRef(null);

  const [step, setStep] = useState('upload'); // 'upload' | 'review'
  const [files, setFiles] = useState([]);
  const [analizando, setAnalizando] = useState(false);
  const [progresoMsg, setProgresoMsg] = useState('');
  const [errorAnalisis, setErrorAnalisis] = useState('');
  const [advertenciaGeneral, setAdvertenciaGeneral] = useState('');

  const [proveedor, setProveedor] = useState('');
  const [numeroDocumento, setNumeroDocumento] = useState('');
  const [fechaDocumento, setFechaDocumento] = useState(
    () => new Date().toISOString().split('T')[0]
  );
  const [monedaFactura, setMonedaFactura] = useState('USD');
  const [incluyeIva, setIncluyeIva] = useState(false);
  const [totalesDoc, setTotalesDoc] = useState({
    total_cantidad: 0,
    monto_bruto: 0,
    iva: 0,
    total_final: 0,
  });
  const [rows, setRows] = useState([]);
  const [margenNuevos, setMargenNuevos] = useState(35);
  const [creandoNuevos, setCreandoNuevos] = useState(false);
  const [errorCreacion, setErrorCreacion] = useState('');
  const [duplicadoInfo, setDuplicadoInfo] = useState(null);
  const [verificandoDup, setVerificandoDup] = useState(false);
  const [migrationMissing, setMigrationMissing] = useState(false);

  const tasaNum = useMemo(() => {
    const clean = parseFloat(String(tasaBCV || '').replace(',', '.'));
    return clean > 0 ? clean : 1;
  }, [tasaBCV]);

  useEffect(() => {
    if (!open) {
      setStep('upload');
      setFiles([]);
      setAnalizando(false);
      setProgresoMsg('');
      setErrorAnalisis('');
      setAdvertenciaGeneral('');
      setErrorCreacion('');
      setCreandoNuevos(false);
      setDuplicadoInfo(null);
      setRows([]);
    }
  }, [open]);

  const provLimpio = (proveedor || '').trim();
  const proveedorExiste = useMemo(
    () =>
      Boolean(
        provLimpio &&
          proveedoresSugeridos.some(
            (p) => normalizeProveedor(p) === normalizeProveedor(provLimpio)
          )
      ),
    [provLimpio, proveedoresSugeridos]
  );

  const firmaHashActual = useMemo(
    () =>
      computeInvoiceHash({
        proveedor,
        fecha: fechaDocumento,
        totalUsd: totalesDoc.monto_bruto || totalesDoc.total_final || 0,
        items: rows.filter((r) => r.incluir),
      }),
    [proveedor, fechaDocumento, totalesDoc, rows]
  );

  // Verificación live de duplicados (Supabase + historial local respaldo) al cambiar proveedor o nro doc
  useEffect(() => {
    if (!open || step !== 'review') return;
    let cancelled = false;
    const provNorm = normalizeProveedor(proveedor);
    const docNorm = normalizeCodigo(numeroDocumento);

    if (!provNorm && !docNorm) {
      setDuplicadoInfo(null);
      return;
    }

    const timer = setTimeout(async () => {
      setVerificandoDup(true);
      try {
        // 1. Chequeo local inmediato
        const localMatch = (historialRecepcionesLocal || []).find((r) => {
          if (r.estado === 'anulada') return false;
          const rProv = normalizeProveedor(r.proveedor_nombre || r.proveedor);
          const rDoc = normalizeCodigo(r.numero_documento);
          if (provNorm && docNorm && rProv === provNorm && rDoc && rDoc === docNorm) return true;
          if (firmaHashActual && r.firma_hash && r.firma_hash === firmaHashActual) return true;
          return false;
        });

        if (localMatch && !cancelled) {
          setDuplicadoInfo({
            duplicado: localMatch,
            motivo: docNorm && normalizeCodigo(localMatch.numero_documento) === docNorm ? 'documento' : 'contenido',
          });
          setVerificandoDup(false);
          return;
        }

        // 2. Chequeo centralizado en Supabase (~200 bytes)
        const remote = await checkRecepcionDuplicada({
          proveedorNorm: provNorm,
          numeroDocumento: docNorm,
          firmaHash: firmaHashActual,
        });
        if (!cancelled) {
          setMigrationMissing(Boolean(remote?.tableMissing));
          setDuplicadoInfo(remote?.duplicado ? remote : null);
        }
      } catch {
        if (!cancelled) setDuplicadoInfo(null);
      } finally {
        if (!cancelled) setVerificandoDup(false);
      }
    }, 350);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, step, proveedor, numeroDocumento, firmaHashActual, historialRecepcionesLocal]);

  // Recargar equivalencias del proveedor si el usuario corrige manualmente el nombre del proveedor
  useEffect(() => {
    if (!open || step !== 'review') return;
    const provNorm = normalizeProveedor(proveedor);
    if (!provNorm) return;
    let cancelled = false;

    const timer = setTimeout(async () => {
      try {
        const eqRes = await getEquivalenciasProveedorCached(provNorm);
        if (cancelled || !eqRes?.items?.length) return;
        const eqMap = new Map(
          eqRes.items.map((it) => [it.codigo_proveedor_norm, it.producto_id])
        );
        setRows((prev) =>
          prev.map((row) => {
            if (row.producto_id) return row;
            const res = matchProductCandidates(row, productos, eqMap);
            if (!res.matchedProduct) return row;
            return {
              ...row,
              producto_id: res.matchedProduct.id,
              producto: res.matchedProduct,
              modoNuevo: false,
              matchType: res.matchType,
              suggestedProduct: res.suggestedProduct || null,
              candidates: res.candidates,
            };
          })
        );
      } catch {
        // Silencioso
      }
    }, 450);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, step, proveedor, productos]);

  const agregarArchivos = (newFileList) => {
    const incoming = Array.from(newFileList || []);
    if (incoming.length === 0) return;
    setErrorAnalisis('');
    setFiles((prev) => {
      const seen = new Set(prev.map((f) => `${f.name}:${f.size}`));
      const merged = [...prev];
      incoming.forEach((f) => {
        if (!seen.has(`${f.name}:${f.size}`) && merged.length < 6) {
          merged.push(f);
        }
      });
      return merged;
    });
  };

  const quitarArchivo = (index) => {
    setFiles((prev) => prev.filter((_, idx) => idx !== index));
  };

  const iniciarLecturaFactura = async () => {
    if (files.length === 0) {
      setErrorAnalisis('Selecciona al menos una foto, PDF o documento Word.');
      return;
    }

    setAnalizando(true);
    setErrorAnalisis('');
    setProgresoMsg('Preparando documentos...');

    try {
      const { parsed, hayPaginasOmitidas } = await prepararYAnalizarDocumentos(files, {
        onProgress: setProgresoMsg,
      });

      const provDetectado = (parsed.proveedor || '').trim();
      const docDetectado = normalizeCodigo(parsed.numero_documento || '');
      const fechaDetectada = /^\d{4}-\d{2}-\d{2}$/.test(parsed.fecha_documento || '')
        ? parsed.fecha_documento
        : new Date().toISOString().split('T')[0];
      const monDetectada =
        String(parsed.moneda_detectada || 'USD').toUpperCase() === 'VES' ? 'VES' : 'USD';
      const ivaIncluido = Boolean(parsed.precios_incluyen_iva);

      const provNorm = normalizeProveedor(provDetectado);
      let eqMap = new Map();
      if (provNorm) {
        const eqRes = await getEquivalenciasProveedorCached(provNorm);
        eqMap = new Map((eqRes?.items || []).map((it) => [it.codigo_proveedor_norm, it.producto_id]));
      }

      const mappedRows = (parsed.items || []).map((it, idx) => {
        const rawCost = parseFloat(it.costo_unitario) || 0;
        const rawSub = parseFloat(it.subtotal) || 0;
        const costoUsd = convertirMontoAUsdNeto(rawCost, {
          monedaFactura: monDetectada,
          incluyeIva: ivaIncluido,
          tasaBcv: tasaNum,
        });

        const match = matchProductCandidates(it, productos, eqMap);
        const codProv = normalizeCodigo(it.codigo_proveedor || '');
        const matched = match.matchedProduct || null;
        const esNuevoAuto = !matched && !match.suggestedProduct;

        return {
          rowId: `imp-${Date.now()}-${idx}`,
          incluir: true,
          codigo_proveedor: codProv,
          descripcion_proveedor: String(it.descripcion || '').trim(),
          cantidad: parseFloat(it.cantidad) || 0,
          raw_costo_unitario: rawCost,
          raw_subtotal: rawSub,
          costo_unitario_usd: costoUsd,
          costoEditadoManual: false,
          nota_alerta: String(it.nota_alerta || '').trim(),
          notaAcknowledged: false,
          mathAcknowledged: false,
          producto_id: matched ? matched.id : '',
          producto: matched,
          modoNuevo: esNuevoAuto,
          nuevo_codigo: codProv || `REP-${Date.now().toString().slice(-4)}-${idx + 1}`,
          nuevo_precio_usd: calcularPrecioVentaSugerido(costoUsd, margenNuevos),
          precioEditadoManual: false,
          matchType: match.matchType,
          suggestedProduct: match.suggestedProduct || null,
          candidates: match.candidates || [],
          editandoProducto: false,
          recordarEquivalencia: Boolean(
            codProv && (!matched || normalizeCodigo(matched.codigo_corto) !== codProv)
          ),
        };
      });

      const avisos = [];
      if (parsed.advertencia_general) avisos.push(parsed.advertencia_general);
      if (hayPaginasOmitidas) {
        avisos.push('Se procesaron hasta 6 páginas en este lote para proteger tu cuota gratuita.');
      }

      setProveedor(provDetectado);
      setNumeroDocumento(docDetectado);
      setFechaDocumento(fechaDetectada);
      setMonedaFactura(monDetectada);
      setIncluyeIva(ivaIncluido);
      setTotalesDoc(
        parsed.totales_documento || {
          total_cantidad: 0,
          monto_bruto: 0,
          iva: 0,
          total_final: 0,
        }
      );
      setAdvertenciaGeneral(avisos.join(' · '));
      setRows(mappedRows);
      setStep('review');
    } catch (err) {
      setErrorAnalisis(err?.message || 'No se pudo analizar la factura.');
    } finally {
      setAnalizando(false);
      setProgresoMsg('');
    }
  };

  const recalcularCostosBatch = (nextMoneda, nextIva) => {
    setMonedaFactura(nextMoneda);
    setIncluyeIva(nextIva);
    setRows((prev) =>
      prev.map((r) => {
        if (r.costoEditadoManual) return r;
        const nextUsd = convertirMontoAUsdNeto(r.raw_costo_unitario, {
          monedaFactura: nextMoneda,
          incluyeIva: nextIva,
          tasaBcv: tasaNum,
        });
        return {
          ...r,
          costo_unitario_usd: nextUsd,
          ...(r.modoNuevo && !r.precioEditadoManual
            ? { nuevo_precio_usd: calcularPrecioVentaSugerido(nextUsd, margenNuevos) }
            : {}),
        };
      })
    );
  };

  const cambiarMargenNuevosGlobal = (pct) => {
    setMargenNuevos(pct);
    setRows((prev) =>
      prev.map((r) =>
        r.modoNuevo && !r.precioEditadoManual
          ? { ...r, nuevo_precio_usd: calcularPrecioVentaSugerido(r.costo_unitario_usd, pct) }
          : r
      )
    );
  };

  const actualizarFila = (rowId, patch) => {
    setRows((prev) => prev.map((r) => (r.rowId === rowId ? { ...r, ...patch } : r)));
  };

  const resumenEvaluado = useMemo(() => {
    let rojas = 0;
    let sinVincular = 0;
    let nuevosAuto = 0;
    let incluidas = 0;
    let sumaCant = 0;
    let sumaBrutoDoc = 0;
    let sumaCostoUsd = 0;

    const evaluated = rows.map((r) => {
      const health = evaluateImportedRowHealth(r);
      if (r.incluir) {
        incluidas += 1;
        if (health.status === 'rojo') rojas += 1;
        if (!r.producto_id && !r.modoNuevo) sinVincular += 1;
        if (!r.producto_id && r.modoNuevo) nuevosAuto += 1;
        const cantVal = parseFloat(r.cantidad) || 0;
        const usdVal = parseFloat(r.costo_unitario_usd) || 0;
        const unitEnMonedaDoc = r.costoEditadoManual
          ? usdVal * (monedaFactura === 'VES' ? tasaNum : 1) * (incluyeIva ? 1.16 : 1)
          : parseFloat(r.raw_costo_unitario) || 0;
        sumaCant += cantVal;
        sumaBrutoDoc += cantVal * unitEnMonedaDoc;
        sumaCostoUsd += cantVal * usdVal;
      }
      return { ...r, health };
    });

    return {
      evaluated,
      rojas,
      sinVincular,
      nuevosAuto,
      incluidas,
      sumaCant: Math.round(sumaCant * 100) / 100,
      sumaBrutoDoc: Math.round(sumaBrutoDoc * 100) / 100,
      sumaCostoUsd: Math.round(sumaCostoUsd * 100) / 100,
    };
  }, [rows, monedaFactura, incluyeIva, tasaNum]);

  const docCantEsperada = parseFloat(totalesDoc?.total_cantidad) || 0;
  const docBrutoEsperado = parseFloat(totalesDoc?.monto_bruto) || 0;
  const cantCuadra =
    docCantEsperada <= 0 || Math.abs(resumenEvaluado.sumaCant - docCantEsperada) < 0.01;
  const brutoCuadra =
    docBrutoEsperado <= 0 ||
    Math.abs(resumenEvaluado.sumaBrutoDoc - docBrutoEsperado) <= Math.max(0.15, docBrutoEsperado * 0.02);

  const puedeImportar =
    step === 'review' &&
    !creandoNuevos &&
    !duplicadoInfo?.duplicado &&
    resumenEvaluado.incluidas > 0 &&
    resumenEvaluado.rojas === 0 &&
    resumenEvaluado.sinVincular === 0;

  const confirmarYCargar = async () => {
    if (!puedeImportar) return;
    setErrorCreacion('');

    const incluidas = resumenEvaluado.evaluated.filter((r) => r.incluir);
    const filasExistentes = incluidas.filter((r) => r.producto_id && r.producto);
    const filasNuevas = incluidas.filter((r) => !r.producto_id && r.modoNuevo);

    let nuevosCreadosCount = 0;
    const productoPorRowId = new Map();

    if (filasNuevas.length > 0) {
      setCreandoNuevos(true);
      try {
        const catalogoPorCod = new Map(
          productos.map((p) => [normalizeCodigo(p.codigo_corto), p])
        );
        const aInsertarMap = new Map();
        const ahoraISO = new Date().toISOString();

        for (const r of filasNuevas) {
          const cod = normalizeCodigo(r.nuevo_codigo || r.codigo_proveedor);
          const yaEnCatalogo = catalogoPorCod.get(cod);
          if (yaEnCatalogo) {
            productoPorRowId.set(r.rowId, yaEnCatalogo);
            continue;
          }
          if (!aInsertarMap.has(cod)) {
            const costoUsd = parseFloat(r.costo_unitario_usd) || 0;
            const precioVenta =
              parseFloat(r.nuevo_precio_usd) > 0
                ? Number(parseFloat(r.nuevo_precio_usd).toFixed(2))
                : calcularPrecioVentaSugerido(costoUsd, margenNuevos) || 0;
            const marca = inferirMarcaRepuesto(r.codigo_proveedor || cod, proveedor);

            aInsertarMap.set(cod, {
              codigo_corto: cod,
              referencia: r.codigo_proveedor || cod,
              descripcion: (r.descripcion_proveedor || cod).toUpperCase(),
              marca,
              marca_producto: marca,
              modelo_vehiculo: 'Universal',
              linea: 'General',
              sublinea: 'General',
              unidad: 'UND',
              costo_usd: costoUsd,
              precio_detal_usd: precioVenta,
              precio_taller_usd: precioVenta,
              precio_mayor_usd: precioVenta,
              stock: 0,
              aplica_iva: true,
              recien_llegado: true,
              updated_at: ahoraISO,
            });
          }
        }

        const payloads = Array.from(aInsertarMap.values());
        if (payloads.length > 0) {
          const { data: insertados, error: errIns } = await supabase
            .from('productos')
            .insert(payloads)
            .select();

          if (errIns) {
            if (errIns.code === '23505') {
              const cods = payloads.map((p) => p.codigo_corto);
              const { data: existentes } = await supabase
                .from('productos')
                .select('*')
                .in('codigo_corto', cods);
              const existMap = new Map(
                (existentes || []).map((p) => [normalizeCodigo(p.codigo_corto), p])
              );
              const faltantes = payloads.filter((p) => !existMap.has(normalizeCodigo(p.codigo_corto)));
              let creadosRest = [];
              if (faltantes.length > 0) {
                const { data: insRest, error: errRest } = await supabase
                  .from('productos')
                  .insert(faltantes)
                  .select();
                if (errRest) throw errRest;
                creadosRest = insRest || [];
              }
              [...(existentes || []), ...creadosRest].forEach((p) =>
                catalogoPorCod.set(normalizeCodigo(p.codigo_corto), p)
              );
              nuevosCreadosCount = creadosRest.length;
            } else {
              throw errIns;
            }
          } else {
            (insertados || []).forEach((p) =>
              catalogoPorCod.set(normalizeCodigo(p.codigo_corto), p)
            );
            nuevosCreadosCount = (insertados || []).length;
          }
        }

        for (const r of filasNuevas) {
          if (!productoPorRowId.has(r.rowId)) {
            const cod = normalizeCodigo(r.nuevo_codigo || r.codigo_proveedor);
            const resolved = catalogoPorCod.get(cod);
            if (!resolved) {
              throw new Error(`No se pudo resolver el repuesto nuevo ${cod}.`);
            }
            productoPorRowId.set(r.rowId, resolved);
          }
        }
      } catch (err) {
        setErrorCreacion(
          err?.message || 'Error creando repuestos nuevos en catálogo. Revisa los códigos.'
        );
        setCreandoNuevos(false);
        return;
      } finally {
        setCreandoNuevos(false);
      }
    }

    const filasFinales = [
      ...filasExistentes,
      ...filasNuevas.map((r) => {
        const prod = productoPorRowId.get(r.rowId);
        return {
          ...r,
          producto_id: prod.id,
          producto: prod,
        };
      }),
    ];

    const equivalencias = filasFinales
      .filter((r) => r.recordarEquivalencia && r.codigo_proveedor && r.producto_id)
      .map((r) => ({
        codigo_proveedor_norm: normalizeCodigo(r.codigo_proveedor),
        descripcion_proveedor: r.descripcion_proveedor,
        producto_id: r.producto_id,
      }));

    await onConfirmarImportacion({
      proveedor: proveedor.trim(),
      numero_documento: normalizeCodigo(numeroDocumento),
      fecha_documento: fechaDocumento,
      moneda_factura: monedaFactura,
      incluye_iva: incluyeIva,
      totales_documento: totalesDoc,
      firma_hash: firmaHashActual,
      filas: filasFinales,
      equivalencias,
      nuevosCreadosCount,
    });
  };

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      {...getBackdropProps(() => !analizando && onClose())}
      className="fixed inset-0 z-[10000] bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto animate-fade-in"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-[#0e1422] border border-slate-200 dark:border-white/10 rounded-2xl max-w-5xl w-full p-4 sm:p-6 shadow-2xl space-y-4 my-auto max-h-[94dvh] flex flex-col animate-scale-in"
      >
        {/* Cabecera Modal */}
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-white/[0.08] shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-red-50 dark:bg-red-500/15 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-heading font-bold text-sm sm:text-base text-slate-900 dark:text-white">
                {step === 'upload'
                  ? 'Importar factura por Foto, PDF o Word'
                  : 'Revisión y conciliación de factura'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {step === 'upload'
                  ? 'Procesamiento al vuelo sin guardar archivos pesados en Supabase'
                  : 'Verifica coincidencias con inventario y alertas antes de pasar al ingreso'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => !analizando && onClose()}
            aria-label="Cerrar importador"
            className="p-2 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-xl cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Contenido Scrollable */}
        <div className="overflow-y-auto flex-1 space-y-4 pr-0.5">
          {step === 'upload' ? (
            <>
              <div className="p-5 sm:p-6 rounded-2xl border-2 border-dashed border-slate-300 dark:border-white/15 bg-slate-50/70 dark:bg-white/[0.02] text-center space-y-4">
                <div className="w-12 h-12 rounded-2xl bg-red-50 dark:bg-red-500/15 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto">
                  <Upload className="w-6 h-6" />
                </div>

                <div className="space-y-1 max-w-md mx-auto">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    Sube varias fotos, 2 PDFs seguidos o un Word (.docx)
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Soporta fotos giradas e ignora anotaciones a mano fuera de la tabla. Máximo 6
                    páginas por lote.
                  </p>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5">
                  <button
                    type="button"
                    disabled={analizando}
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[44px] px-4 btn-gradient-red text-xs font-semibold inline-flex items-center justify-center gap-2"
                  >
                    <FileText className="w-4 h-4" />
                    <span>Elegir PDF / Word / Fotos</span>
                  </button>

                  <button
                    type="button"
                    disabled={analizando}
                    onClick={() => cameraInputRef.current?.click()}
                    className="min-h-[44px] px-4 btn-secondary text-xs font-semibold inline-flex items-center justify-center gap-2"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Tomar foto ahora</span>
                  </button>
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="image/*,.pdf,.docx,.txt,.csv"
                  className="hidden"
                  onChange={(e) => {
                    agregarArchivos(e.target.files);
                    e.target.value = '';
                  }}
                />
                <input
                  ref={cameraInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => {
                    agregarArchivos(e.target.files);
                    e.target.value = '';
                  }}
                />
              </div>

              {files.length > 0 && (
                <div className="surface-muted p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      Archivos en lote ({files.length}/6)
                    </span>
                    <button
                      type="button"
                      disabled={analizando}
                      onClick={() => setFiles([])}
                      className="text-rose-600 dark:text-rose-400 font-semibold cursor-pointer"
                    >
                      Limpiar
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {files.map((f, idx) => (
                      <div
                        key={`${f.name}-${idx}`}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white dark:bg-[#090d16] border border-slate-200 dark:border-white/10 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-slate-800 dark:text-slate-100 truncate">
                            {f.name}
                          </p>
                          <p className="text-[11px] text-slate-400">
                            {(f.size / 1024).toFixed(0)} KB
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={analizando}
                          onClick={() => quitarArchivo(idx)}
                          aria-label="Quitar archivo"
                          className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {analizando && (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200 dark:border-white/10 flex items-center gap-3 text-xs">
                  <Loader2 className="w-5 h-5 text-red-600 animate-spin shrink-0" />
                  <span className="font-medium text-slate-700 dark:text-slate-200">
                    {progresoMsg || 'Analizando factura...'}
                  </span>
                </div>
              )}

              {errorAnalisis && (
                <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/25 flex items-start gap-2.5 text-xs text-rose-700 dark:text-rose-300">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{errorAnalisis}</span>
                </div>
              )}
            </>
          ) : (
            <>
              {/* Bloqueo Anti-Duplicados */}
              {duplicadoInfo?.duplicado && (
                <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-500/15 border-2 border-rose-400 dark:border-rose-500/50 space-y-2">
                  <div className="flex items-start gap-3">
                    <ShieldAlert className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                    <div className="flex-1 text-xs space-y-1">
                      <p className="font-heading font-bold text-sm text-rose-800 dark:text-rose-200">
                        ¡Factura duplicada bloqueada!
                      </p>
                      <p className="text-rose-700 dark:text-rose-300">
                        {duplicadoInfo.motivo === 'documento'
                          ? `Ya existe una recepción activa para ${duplicadoInfo.duplicado.proveedor_nombre || proveedor} con el documento Nro. ${duplicadoInfo.duplicado.numero_documento || numeroDocumento}.`
                          : 'El contenido y monto coinciden exactamente con una recepción ya registrada.'}
                        {duplicadoInfo.duplicado.usuario_email
                          ? ` Cargada por: ${duplicadoInfo.duplicado.usuario_email}.`
                          : ''}
                        {duplicadoInfo.duplicado.total_usd
                          ? ` Total: ${formatUSD(duplicadoInfo.duplicado.total_usd)}.`
                          : ''}
                      </p>
                      <p className="text-[11px] text-rose-600 dark:text-rose-400">
                        Si necesitas recargarla corregida, anula primero la entrada anterior desde
                        «Histórico y Eliminados».
                      </p>
                    </div>
                    {typeof onVerRecepcionExistente === 'function' && (
                      <button
                        type="button"
                        onClick={() => onVerRecepcionExistente(duplicadoInfo.duplicado)}
                        className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Ver entrada</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {advertenciaGeneral && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/25 flex items-start gap-2 text-xs text-amber-800 dark:text-amber-200">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{advertenciaGeneral}</span>
                </div>
              )}

              {migrationMissing && (
                <div className="p-3 rounded-xl bg-slate-100 dark:bg-white/[0.05] border border-slate-300 dark:border-white/15 flex items-start gap-2 text-xs text-slate-700 dark:text-slate-300">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                  <span>
                    Aviso: Ejecuta el script SQL{' '}
                    <code className="font-mono font-semibold">
                      20261203_recepciones_e_equivalencias.sql
                    </code>{' '}
                    en Supabase para activar anti-duplicados entre varios equipos y memoria de códigos.
                  </span>
                </div>
              )}

              {/* Cabecera Editable + Modo de Moneda/IVA */}
              <div className="surface-muted p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
                <div className="lg:col-span-4 space-y-1">
                  <div className="flex items-center justify-between gap-1.5">
                    <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Proveedor (Emisor)
                    </label>
                    {!provLimpio ? (
                      <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                        Sin detectar
                      </span>
                    ) : proveedorExiste ? (
                      <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                        Registrado
                      </span>
                    ) : (
                      <span className="text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                        Nuevo · se guardará
                      </span>
                    )}
                  </div>
                  <input
                    type="text"
                    autoComplete="off"
                    list="proveedores-import-datalist"
                    value={proveedor}
                    onChange={(e) => setProveedor(e.target.value)}
                    placeholder="Ej. ATRICA, ATS..."
                    className={`input-field h-9 px-3 text-xs font-semibold uppercase ${
                      !provLimpio
                        ? 'border-amber-400 dark:border-amber-500/60 ring-1 ring-amber-400/20'
                        : ''
                    }`}
                  />
                  <datalist id="proveedores-import-datalist">
                    {proveedoresSugeridos.map((p) => (
                      <option key={p} value={p} />
                    ))}
                  </datalist>
                </div>

                <div className="lg:col-span-2 space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Nro. Factura / Pedido
                  </label>
                  <input
                    type="text"
                    autoComplete="off"
                    value={numeroDocumento}
                    onChange={(e) => setNumeroDocumento(e.target.value.toUpperCase())}
                    placeholder="Ej. 442054"
                    className="input-field h-9 px-3 text-xs font-mono font-bold uppercase"
                  />
                </div>

                <div className="lg:col-span-2 space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Fecha doc.
                  </label>
                  <input
                    type="date"
                    value={fechaDocumento}
                    onChange={(e) => setFechaDocumento(e.target.value)}
                    className="input-field h-9 px-2.5 text-xs font-mono"
                  />
                </div>

                <div className="lg:col-span-2 space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Moneda lectura
                  </label>
                  <select
                    value={monedaFactura}
                    onChange={(e) => recalcularCostosBatch(e.target.value, incluyeIva)}
                    className="input-field h-9 px-2.5 text-xs cursor-pointer"
                  >
                    <option value="USD">Dólares ($ USD)</option>
                    <option value="VES">Bolívares (÷ BCV {tasaNum})</option>
                  </select>
                </div>

                <div className="lg:col-span-2 space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    IVA en precios
                  </label>
                  <select
                    value={incluyeIva ? 'con_iva' : 'sin_iva'}
                    onChange={(e) =>
                      recalcularCostosBatch(monedaFactura, e.target.value === 'con_iva')
                    }
                    className="input-field h-9 px-2.5 text-xs cursor-pointer"
                  >
                    <option value="sin_iva">Netos (Sin IVA)</option>
                    <option value="con_iva">Con IVA 16% (÷ 1.16)</option>
                  </select>
                </div>
              </div>

              {/* Barra Cuadre Global */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090d16] border border-slate-200 dark:border-white/[0.08] text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <span
                    className={`inline-flex items-center gap-1 font-semibold ${
                      cantCuadra
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {cantCuadra ? (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5" />
                    )}
                    Cantidades: {resumenEvaluado.sumaCant}
                    {docCantEsperada > 0 ? ` / doc: ${docCantEsperada}` : ''}
                  </span>

                  <span
                    className={`inline-flex items-center gap-1 font-semibold ${
                      brutoCuadra
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {brutoCuadra ? (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5" />
                    )}
                    Bruto: {monedaFactura === 'VES' ? `Bs. ${resumenEvaluado.sumaBrutoDoc.toFixed(2)}` : formatUSD(resumenEvaluado.sumaBrutoDoc)}
                    {docBrutoEsperado > 0 ? ` / doc: ${docBrutoEsperado.toFixed(2)}` : ''}
                  </span>

                  {totalesDoc?.iva > 0 && (
                    <span className="text-slate-500 dark:text-slate-400 font-mono">
                      IVA doc: {Number(totalesDoc.iva).toFixed(2)} · Total doc:{' '}
                      {Number(totalesDoc.total_final || 0).toFixed(2)}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 font-semibold">
                  {verificandoDup && (
                    <span className="text-slate-400 text-[11px]">Verificando duplicados...</span>
                  )}
                  {resumenEvaluado.rojas > 0 && (
                    <span className="px-2 py-0.5 rounded-md bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300 text-[11px]">
                      {resumenEvaluado.rojas} alerta(s) roja(s)
                    </span>
                  )}
                  {resumenEvaluado.nuevosAuto > 0 && (
                    <span className="px-2 py-0.5 rounded-md bg-sky-100 dark:bg-sky-500/20 text-sky-800 dark:text-sky-300 text-[11px]">
                      {resumenEvaluado.nuevosAuto} nuevo(s) al cargar
                    </span>
                  )}
                  {resumenEvaluado.sinVincular > 0 && (
                    <span className="px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 text-[11px]">
                      {resumenEvaluado.sinVincular} por elegir
                    </span>
                  )}
                </div>
              </div>

              {resumenEvaluado.nuevosAuto > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-sky-50/70 dark:bg-sky-500/[0.06] border border-sky-200 dark:border-sky-500/20 text-xs">
                  <span className="text-sky-900 dark:text-sky-200 font-medium">
                    Margen automático para repuestos nuevos ({resumenEvaluado.nuevosAuto}):
                  </span>
                  <div className="flex items-center gap-1">
                    {[30, 35, 40, 50].map((mg) => (
                      <button
                        key={mg}
                        type="button"
                        onClick={() => cambiarMargenNuevosGlobal(mg)}
                        className={`px-2.5 py-1 rounded-lg font-mono text-[11px] font-semibold cursor-pointer ${
                          margenNuevos === mg
                            ? 'bg-red-600 text-white'
                            : 'bg-white dark:bg-white/10 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-white/10'
                        }`}
                      >
                        +{mg}%
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {errorCreacion && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/25 flex items-start gap-2 text-xs text-rose-700 dark:text-rose-300">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{errorCreacion}</span>
                </div>
              )}

              {/* Lista de Renglones para Conciliación */}
              <div className="divide-y divide-slate-200 dark:divide-white/[0.08] border border-slate-200 dark:border-white/10 rounded-2xl overflow-hidden">
                {resumenEvaluado.evaluated.map((row) => {
                  const st = row.health.status;
                  return (
                    <div
                      key={row.rowId}
                      className={`p-3.5 space-y-2.5 transition-colors ${
                        !row.incluir
                          ? 'opacity-45 bg-slate-50 dark:bg-white/[0.01]'
                          : st === 'rojo'
                            ? 'bg-rose-50/40 dark:bg-rose-500/[0.05]'
                            : st === 'ambar'
                              ? 'bg-amber-50/35 dark:bg-amber-500/[0.04]'
                              : 'bg-white dark:bg-transparent'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2 flex-wrap">
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                          <input
                            type="checkbox"
                            checked={row.incluir}
                            onChange={(e) =>
                              actualizarFila(row.rowId, { incluir: e.target.checked })
                            }
                            aria-label="Incluir renglón"
                            className="mt-1 rounded border-slate-300 text-red-600 focus:ring-red-500 cursor-pointer"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                                  !row.incluir
                                    ? 'bg-slate-200 dark:bg-white/10 text-slate-600'
                                    : st === 'verde'
                                      ? 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300'
                                      : st === 'ambar'
                                        ? 'bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300'
                                        : 'bg-rose-100 dark:bg-rose-500/20 text-rose-800 dark:text-rose-300'
                                }`}
                              >
                                {!row.incluir
                                  ? 'Omitido'
                                  : st === 'rojo'
                                    ? 'Revisar alerta'
                                    : row.modoNuevo && !row.producto
                                      ? 'Nuevo en catálogo'
                                      : st === 'verde'
                                        ? 'Listo'
                                        : 'Por elegir'}
                              </span>
                              {row.codigo_proveedor && (
                                <span className="font-mono text-[11px] font-bold text-slate-600 dark:text-slate-300">
                                  [{row.codigo_proveedor}]
                                </span>
                              )}
                              <span className="text-xs font-medium text-slate-600 dark:text-slate-300 uppercase">
                                {row.descripcion_proveedor}
                              </span>
                            </div>

                            {row.incluir && (row.health.mathMismatch || row.health.unacknowledgedNote) && (
                              <div className="mt-1.5 flex items-center gap-2 flex-wrap text-[11px] text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/10 px-2.5 py-1.5 rounded-lg">
                                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  {row.health.mathMismatch
                                    ? `Descuadre: ${row.cantidad} × ${row.raw_costo_unitario} = ${row.health.expectedLineTotal.toFixed(2)}, factura dice ${row.raw_subtotal.toFixed(2)}.`
                                    : ''}
                                  {row.health.unacknowledgedNote ? ` Nota lectura: ${row.nota_alerta}` : ''}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    actualizarFila(row.rowId, {
                                      mathAcknowledged: true,
                                      notaAcknowledged: true,
                                    })
                                  }
                                  className="px-2 py-0.5 rounded bg-rose-600 text-white font-semibold cursor-pointer"
                                >
                                  Confirmar monto
                                </button>
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Cant y Costo editable */}
                        {row.incluir && (
                          <div className="flex items-center gap-2 shrink-0">
                            <div>
                              <label className="block text-[10px] text-slate-400">Cant.</label>
                              <input
                                type="number"
                                min="1"
                                step="1"
                                value={row.cantidad}
                                onChange={(e) =>
                                  actualizarFila(row.rowId, {
                                    cantidad: parseInt(e.target.value, 10) || 0,
                                    mathAcknowledged: false,
                                  })
                                }
                                className="input-field h-9 w-20 px-2 text-center font-mono font-bold text-xs"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] text-slate-400">
                                Costo $ USD
                              </label>
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={row.costo_unitario_usd}
                                onChange={(e) => {
                                  const nextUsd = e.target.value;
                                  actualizarFila(row.rowId, {
                                    costo_unitario_usd: nextUsd,
                                    costoEditadoManual: true,
                                    mathAcknowledged: true,
                                    ...(row.modoNuevo && !row.precioEditadoManual
                                      ? {
                                          nuevo_precio_usd: calcularPrecioVentaSugerido(
                                            nextUsd,
                                            margenNuevos
                                          ),
                                        }
                                      : {}),
                                  });
                                }}
                                className="input-field h-9 w-24 px-2 text-right font-mono font-bold text-xs"
                              />
                            </div>
                          </div>
                        )}
                      </div>

                      {row.incluir && (
                        <div className="pl-6">
                          <SelectorProductoInline
                            row={row}
                            productos={productos}
                            onSelect={(prod, extra = {}) =>
                              actualizarFila(row.rowId, {
                                producto_id: prod ? prod.id : '',
                                producto: prod || null,
                                ...extra,
                              })
                            }
                            onToggleModoNuevo={(activar) =>
                              actualizarFila(row.rowId, {
                                modoNuevo: activar,
                                editandoProducto: !activar,
                                ...(activar && !row.nuevo_precio_usd
                                  ? {
                                      nuevo_precio_usd: calcularPrecioVentaSugerido(
                                        row.costo_unitario_usd,
                                        margenNuevos
                                      ),
                                    }
                                  : {}),
                              })
                            }
                            onUpdateNuevoField={(campo, val) =>
                              actualizarFila(row.rowId, { [campo]: val })
                            }
                            onCrearExpress={(r) => {
                              onAbrirCrearExpress?.(
                                {
                                  codigo_corto: r.nuevo_codigo || r.codigo_proveedor,
                                  referencia: r.codigo_proveedor,
                                  descripcion: r.descripcion_proveedor,
                                  costo_usd: r.costo_unitario_usd,
                                },
                                (nuevoProd) => {
                                  actualizarFila(r.rowId, {
                                    producto_id: nuevoProd.id,
                                    producto: nuevoProd,
                                    modoNuevo: false,
                                    editandoProducto: false,
                                    recordarEquivalencia: Boolean(
                                      r.codigo_proveedor &&
                                        normalizeCodigo(r.codigo_proveedor) !==
                                          normalizeCodigo(nuevoProd.codigo_corto)
                                    ),
                                  });
                                }
                              );
                            }}
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        {step === 'review' && !brutoCuadra && docBrutoEsperado > 0 && (
          <div className="px-3.5 py-2 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/30 text-[11px] text-amber-900 dark:text-amber-200 flex items-center gap-2 shrink-0">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
            <span>
              Atención: La suma de filas ({resumenEvaluado.sumaBrutoDoc.toFixed(2)}) no coincide con
              el monto bruto del pie de factura ({docBrutoEsperado.toFixed(2)}). Verifica centavos o
              cantidades arriba.
            </span>
          </div>
        )}
        <div className="pt-3 border-t border-slate-200 dark:border-white/[0.08] flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2 shrink-0">
          {step === 'upload' ? (
            <>
              <button
                type="button"
                disabled={analizando}
                onClick={onClose}
                className="min-h-[42px] px-4 btn-secondary text-xs"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={analizando || files.length === 0}
                onClick={iniciarLecturaFactura}
                className="min-h-[42px] px-5 btn-gradient-red text-xs font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {analizando ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Leyendo factura...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    <span>Analizar factura{files.length > 1 ? `s (${files.length})` : ''}</span>
                  </>
                )}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setStep('upload')}
                className="min-h-[42px] px-4 btn-secondary text-xs"
              >
                Subir otro archivo
              </button>
              <button
                type="button"
                disabled={!puedeImportar}
                onClick={confirmarYCargar}
                className="min-h-[42px] px-5 btn-gradient-red text-xs font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {creandoNuevos ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Creando repuestos nuevos y cargando...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      Cargar {resumenEvaluado.incluidas} renglones a recepción (
                      {formatUSD(resumenEvaluado.sumaCostoUsd)})
                    </span>
                  </>
                )}
              </button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
