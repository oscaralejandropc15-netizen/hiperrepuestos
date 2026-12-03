import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { supabase } from '../lib/supabaseClient';
import {
  getHistorialCached,
  invalidateHistorialCache,
  getVentasAnuladasCached,
  invalidateVentasAnuladasCache,
  invalidateCatalogoCache,
} from '../lib/queryCache';
import { subscribeDataUpdated } from '../lib/versionSync';
import {
  getDeletedGuias,
  recordDeletedGuia,
  removeDeletedGuia,
  clearDeletedGuias,
} from '../lib/auditHistory';
import { getBackdropProps } from '../lib/modalBackdrop';
import { formatUSD, formatVES, formatDate } from '../lib/formatters';
import {
  Search,
  RotateCcw,
  Eye,
  Trash2,
  ArrowLeft,
  AlertCircle,
  Receipt,
  DollarSign,
  TrendingUp,
  Archive,
  X,
} from 'lucide-react';
import PaginationBar from './ui/PaginationBar';
import ConfirmModal from './ui/ConfirmModal';
import ToastNotification from './ui/ToastNotification';

export default function HistorialPage({ onVolverAlFacturador, onVerGuia, onGuiaEliminada }) {
  const [tabVista, setTabVista] = useState('activos'); // 'activos' | 'eliminados'
  const [guias, setGuias] = useState([]);
  const [eliminadosLocal, setEliminadosLocal] = useState(() => getDeletedGuias());
  const [ventasAnuladasRemotas, setVentasAnuladasRemotas] = useState([]);
  const [cargandoAnuladas, setCargandoAnuladas] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [successMsg, setSuccessMsg] = useState(null);

  const [busqueda, setBusqueda] = useState('');
  const [filtroFecha, setFiltroFecha] = useState('todas');
  const [paginaActual, setPaginaActual] = useState(1);
  const [porPagina, setPorPagina] = useState(10);

  const [guiaAEliminar, setGuiaAEliminar] = useState(null);
  const [motivoEliminacion, setMotivoEliminacion] = useState('');
  const [eliminando, setEliminando] = useState(false);
  const [detalleEliminado, setDetalleEliminado] = useState(null);
  const [confirmBorrarPapelera, setConfirmBorrarPapelera] = useState(null);
  const [restaurandoId, setRestaurandoId] = useState(null);
  const [limiteCarga, setLimiteCarga] = useState(50);
  const limiteCargaRef = useRef(limiteCarga);
  limiteCargaRef.current = limiteCarga;

  const cargarGuias = async (force = false, nextLimit = limiteCarga) => {
    setLoading(true);
    setError(null);
    try {
      const data = await getHistorialCached({ force, limit: nextLimit });
      setGuias(data || []);
    } catch (err) {
      console.error(err);
      setError(err.message || 'Error al cargar el historial.');
    } finally {
      setLoading(false);
    }
  };

  const cargarAnuladas = async (force = false) => {
    setCargandoAnuladas(true);
    try {
      const data = await getVentasAnuladasCached({ force, limit: 50 });
      setVentasAnuladasRemotas(data || []);
    } catch {
      setVentasAnuladasRemotas([]);
    } finally {
      setCargandoAnuladas(false);
    }
  };

  useEffect(() => {
    cargarGuias(false, 50);
    return subscribeDataUpdated('historial', () => {
      cargarGuias(false, limiteCargaRef.current);
    });
  }, []);

  useEffect(() => {
    if (tabVista === 'eliminados') {
      setEliminadosLocal(getDeletedGuias());
      cargarAnuladas(false);
    }
  }, [tabVista]);

  const mostrarExito = (msg) => {
    setSuccessMsg(msg);
    setTimeout(() => setSuccessMsg(null), 4000);
  };

  const eliminadosUnificados = useMemo(() => {
    const mapa = new Map();
    eliminadosLocal.forEach((g) => {
      const numCtrl = String(
        g.numero_guia || (g.codigo_guia || '').replace(/\D/g, '') || g.id || ''
      );
      const clave = numCtrl || g.audit_id;
      mapa.set(clave, {
        ...g,
        fecha_orden: g.eliminado_en || g.fecha,
        origen: 'local',
      });
    });

    ventasAnuladasRemotas.forEach((v) => {
      const numCtrl = String(v.numero_control || '').replace(/\D/g, '');
      const clave = numCtrl || `rem-${v.id}`;
      if (mapa.has(clave)) return;

      const tasa = parseFloat(v.tasa_bcv) || 1;
      const esNota =
        v.tipo_documento === 'nota_entrega' ||
        v.metodo_pago === 'Efectivo' ||
        v.metodo_pago === 'Crédito';

      mapa.set(clave, {
        id: v.id,
        audit_id: `REM-VENTA-${v.id}`,
        venta_id: v.id,
        numero_guia: numCtrl ? parseInt(numCtrl, 10) : null,
        codigo_guia: numCtrl ? numCtrl.padStart(6, '0') : 'S/N',
        fecha: v.created_at,
        eliminado_en: v.updated_at || v.created_at,
        fecha_orden: v.updated_at || v.created_at,
        cliente_nombre: v.cliente_nombre || 'Cliente registrado',
        cliente_documento: v.cliente_cedula_rif || '—',
        cliente_telefono: v.cliente_telefono || '',
        tasa_bcv: tasa,
        subtotal_usd: v.subtotal_usd || 0,
        monto_iva_usd: v.monto_iva_usd || 0,
        iva_usd: v.monto_iva_usd || 0,
        total_usd: v.total_usd || 0,
        total_bs: v.total_bs || 0,
        forma_pago: v.metodo_pago || 'Efectivo',
        tipo_documento: esNota ? 'nota_entrega' : 'factura_fiscal',
        observaciones: v.observaciones || '',
        motivo_eliminacion: v.observaciones || 'Venta anulada en base de datos',
        items: (v.items || []).map((it) => ({
          id: it.id,
          producto_id: it.producto_id || null,
          cantidad: it.cantidad,
          descripcion: it.descripcion,
          precio_unitario_usd: it.precio_unitario_usd,
        })),
        origen: 'remoto',
      });
    });

    return Array.from(mapa.values()).sort(
      (a, b) => new Date(b.fecha_orden || 0) - new Date(a.fecha_orden || 0)
    );
  }, [eliminadosLocal, ventasAnuladasRemotas]);

  const confirmarEliminacion = async () => {
    if (!guiaAEliminar) return;
    setEliminando(true);
    setError(null);

    try {
      const { error: itemsErr } = await supabase
        .from('items_guia')
        .delete()
        .eq('guia_id', guiaAEliminar.id);

      if (itemsErr) console.warn('Aviso al eliminar renglones:', itemsErr);

      const { data, error: guiaErr } = await supabase
        .from('guias_despacho')
        .delete()
        .eq('id', guiaAEliminar.id)
        .select('id');

      if (guiaErr) throw guiaErr;

      if (!data || data.length === 0) {
        throw new Error(
          'No se pudo eliminar el comprobante (0 filas afectadas). Verifica las políticas RLS de DELETE en Supabase.'
        );
      }

      const listaActualizada = recordDeletedGuia(guiaAEliminar, motivoEliminacion);
      setEliminadosLocal(listaActualizada);

      const numCtrl = String(
        guiaAEliminar.numero_guia || (guiaAEliminar.codigo_guia || '').replace(/\D/g, '') || ''
      ).replace(/^0+/, '');
      const candidatosCtrl = Array.from(
        new Set([
          String(guiaAEliminar.numero_guia || ''),
          numCtrl,
          numCtrl ? numCtrl.padStart(6, '0') : '',
        ].filter(Boolean))
      );

      if (candidatosCtrl.length > 0) {
        try {
          const obsMotivo = motivoEliminacion.trim()
            ? `[Anulado: ${motivoEliminacion.trim()}]`
            : '[Anulado desde Historial]';
          await supabase
            .from('ventas')
            .update({
              estado: 'anulado',
              observaciones: guiaAEliminar.observaciones
                ? `${guiaAEliminar.observaciones} · ${obsMotivo}`
                : obsMotivo,
              updated_at: new Date().toISOString(),
            })
            .in('numero_control', candidatosCtrl);
        } catch {
          // Si ventas no tiene registro vinculado o RLS difiere, no interrumpir
        }
      }

      setGuias((prev) => prev.filter((g) => g.id !== guiaAEliminar.id));
      invalidateHistorialCache();
      invalidateVentasAnuladasCache();
      invalidateCatalogoCache();
      mostrarExito(
        `Comprobante ${guiaAEliminar.codigo_guia || guiaAEliminar.numero_guia} movido a Eliminados.`
      );
      setGuiaAEliminar(null);
      setMotivoEliminacion('');
      onGuiaEliminada?.();
    } catch (err) {
      console.error('Error al eliminar factura:', err);
      setError(err.message || 'No se pudo eliminar el comprobante.');
    } finally {
      setEliminando(false);
    }
  };

  const restaurarComprobante = async (eliminado) => {
    if (!eliminado) return;
    setRestaurandoId(eliminado.audit_id || eliminado.id);
    setError(null);

    try {
      const numeroOriginal =
        eliminado.numero_guia ||
        parseInt(String(eliminado.codigo_guia || '').replace(/\D/g, ''), 10) ||
        null;

      const insertPayload = {
        numero_guia: numeroOriginal,
        cliente_id: eliminado.cliente_id || null,
        cliente_nombre: eliminado.cliente_nombre || 'Cliente registrado',
        cliente_documento: eliminado.cliente_documento || 'V-0',
        cliente_telefono: eliminado.cliente_telefono || null,
        cliente_direccion: eliminado.cliente_direccion || null,
        fecha: eliminado.fecha || new Date().toISOString(),
        tasa_bcv: parseFloat(eliminado.tasa_bcv) || 1,
        subtotal_usd: parseFloat(eliminado.subtotal_usd) || 0,
        monto_recargo_cashea_usd: parseFloat(eliminado.monto_recargo_cashea_usd) || 0,
        monto_iva_usd: parseFloat(eliminado.monto_iva_usd ?? eliminado.iva_usd) || 0,
        iva_usd: parseFloat(eliminado.iva_usd ?? eliminado.monto_iva_usd) || 0,
        total_usd: parseFloat(eliminado.total_usd) || 0,
        total_bs: parseFloat(eliminado.total_bs) || 0,
        observaciones: eliminado.observaciones || null,
        condicion_pago: eliminado.condicion_pago || 'CONTADO',
        forma_pago: eliminado.forma_pago || 'EFECTIVO',
        tipo_documento: eliminado.tipo_documento || 'factura_fiscal',
        estado_pago: eliminado.estado_pago === 'pendiente' ? 'pendiente' : 'pagado',
      };

      let { data: guiaRestaurada, error: errIns } = await supabase
        .from('guias_despacho')
        .insert(insertPayload)
        .select()
        .single();

      if (
        errIns &&
        errIns.message &&
        (errIns.message.includes('condicion_pago') ||
          errIns.message.includes('tipo_documento') ||
          errIns.message.includes('estado_pago'))
      ) {
        delete insertPayload.condicion_pago;
        delete insertPayload.forma_pago;
        delete insertPayload.tipo_documento;
        delete insertPayload.estado_pago;
        delete insertPayload.monto_recargo_cashea_usd;
        delete insertPayload.cliente_id;
        const retry = await supabase
          .from('guias_despacho')
          .insert(insertPayload)
          .select()
          .single();
        guiaRestaurada = retry.data;
        errIns = retry.error;
      }

      if (errIns) throw errIns;

      const itemsOrig = Array.isArray(eliminado.items) ? eliminado.items : [];
      if (itemsOrig.length > 0 && guiaRestaurada?.id) {
        const renglones = itemsOrig.map((it) => {
          const cant = parseFloat(it.cantidad) || 1;
          const pu = parseFloat(it.precio_unitario_usd) || 0;
          return {
            guia_id: guiaRestaurada.id,
            producto_id: it.producto_id || null,
            cantidad: cant,
            descripcion: (it.descripcion || 'Repuesto').trim(),
            precio_unitario_usd: pu,
            subtotal_usd: cant * pu,
          };
        });
        await supabase.from('items_guia').insert(renglones);
      }

      if (eliminado.venta_id) {
        try {
          await supabase
            .from('ventas')
            .update({ estado: 'pagado', updated_at: new Date().toISOString() })
            .eq('id', eliminado.venta_id);
        } catch {
          // Ignorar si no aplica
        }
      }

      setEliminadosLocal(removeDeletedGuia(eliminado.audit_id || eliminado.id));
      setVentasAnuladasRemotas((prev) => prev.filter((v) => v.id !== eliminado.id));
      invalidateHistorialCache();
      invalidateVentasAnuladasCache();
      invalidateCatalogoCache();
      await cargarGuias(true, limiteCarga);
      onGuiaEliminada?.();
      setDetalleEliminado(null);
      mostrarExito(
        `Comprobante ${guiaRestaurada?.codigo_guia || eliminado.codigo_guia} restaurado a Activos.`
      );
    } catch (err) {
      setError('No se pudo restaurar el comprobante: ' + (err.message || err));
    } finally {
      setRestaurandoId(null);
    }
  };

  const ejecutarBorradoDefinitivo = async () => {
    if (!confirmBorrarPapelera) return;
    if (confirmBorrarPapelera.type === 'clearAll') {
      setEliminadosLocal(clearDeletedGuias());
      setConfirmBorrarPapelera(null);
      mostrarExito('Papelera local vaciada.');
      return;
    }

    const item = confirmBorrarPapelera.item;
    if (item?.origen === 'remoto' && item.venta_id) {
      try {
        await supabase.from('ventas').delete().eq('id', item.venta_id);
        setVentasAnuladasRemotas((prev) => prev.filter((v) => v.id !== item.venta_id));
        invalidateVentasAnuladasCache();
      } catch (err) {
        setError('Error al eliminar definitivamente: ' + err.message);
      }
    }
    setEliminadosLocal(removeDeletedGuia(item.audit_id || item.id));
    setConfirmBorrarPapelera(null);
    setDetalleEliminado(null);
    mostrarExito('Registro eliminado definitivamente de la papelera.');
  };

  const listaActivaBase = tabVista === 'eliminados' ? eliminadosUnificados : guias;

  const guiasFiltradas = useMemo(() => {
    const ahora = new Date();
    const term = busqueda.toLowerCase().trim();

    return listaActivaBase.filter((g) => {
      const codigo = (g.codigo_guia || '').toLowerCase();
      const numero = String(g.numero_guia || '');
      const numClean = codigo.replace(/^gd-/, '');
      const cliente = (g.cliente_nombre || '').toLowerCase();
      const doc = (g.cliente_documento || '').toLowerCase();
      const motivo = (g.motivo_eliminacion || '').toLowerCase();

      const coincideTexto =
        !term ||
        codigo.includes(term) ||
        numero.includes(term) ||
        numClean.includes(term) ||
        cliente.includes(term) ||
        doc.includes(term) ||
        motivo.includes(term);

      if (!coincideTexto) return false;
      if (filtroFecha === 'todas') return true;

      const fechaRef = new Date(tabVista === 'eliminados' ? g.eliminado_en || g.fecha : g.fecha);
      if (filtroFecha === 'hoy') {
        return (
          fechaRef.getDate() === ahora.getDate() &&
          fechaRef.getMonth() === ahora.getMonth() &&
          fechaRef.getFullYear() === ahora.getFullYear()
        );
      }
      if (filtroFecha === 'semana') {
        const hace7Dias = new Date();
        hace7Dias.setDate(ahora.getDate() - 7);
        return fechaRef >= hace7Dias;
      }
      if (filtroFecha === 'mes') {
        return (
          fechaRef.getMonth() === ahora.getMonth() &&
          fechaRef.getFullYear() === ahora.getFullYear()
        );
      }
      return true;
    });
  }, [listaActivaBase, busqueda, filtroFecha, tabVista]);

  const totalGuias = guiasFiltradas.length;
  const totalPaginas = Math.ceil(totalGuias / porPagina) || 1;
  const indexInicio = (paginaActual - 1) * porPagina;
  const guiasPaginadas = guiasFiltradas.slice(indexInicio, indexInicio + porPagina);

  const totalMontoUSD = guiasFiltradas.reduce(
    (acc, g) => acc + (parseFloat(g.total_usd) || 0),
    0
  );
  const totalMontoBs = guiasFiltradas.reduce((acc, g) => acc + (parseFloat(g.total_bs) || 0), 0);
  const esVistaEliminados = tabVista === 'eliminados';
  const cargandoVista = esVistaEliminados ? cargandoAnuladas && eliminadosUnificados.length === 0 : loading;

  return (
    <div className="space-y-4 sm:space-y-5 pb-12 animate-fade-in">
      <ToastNotification notification={successMsg} onClose={() => setSuccessMsg(null)} />

      {error && (
        <div
          role="alert"
          className="p-3.5 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 rounded-2xl text-rose-700 dark:text-rose-300 text-xs sm:text-sm flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-5 h-5 shrink-0 text-rose-600 dark:text-rose-400" />
            <span className="font-medium">{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            className="p-1 text-rose-500 hover:text-rose-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Cabecera */}
      <div className="surface-card p-4 sm:p-5 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onVolverAlFacturador}
            aria-label="Regresar al punto de venta"
            className="w-10 h-10 flex items-center justify-center btn-secondary shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <h1 className="font-heading font-bold text-base sm:text-lg text-slate-900 dark:text-white">
              Historial de Facturas y Notas
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Consulta, filtra y reimprime comprobantes emitidos en mostrador
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!esVistaEliminados && guias.length >= limiteCarga && limiteCarga < 250 && (
            <button
              type="button"
              onClick={() => {
                setLimiteCarga(250);
                cargarGuias(false, 250);
              }}
              disabled={loading}
              className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3.5 btn-secondary text-xs"
            >
              <span>Cargar anteriores</span>
            </button>
          )}
          {esVistaEliminados && eliminadosLocal.length > 0 && (
            <button
              type="button"
              onClick={() => setConfirmBorrarPapelera({ type: 'clearAll' })}
              className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3.5 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/10 dark:hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-500/20 text-xs font-semibold cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Vaciar papelera</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => (esVistaEliminados ? cargarAnuladas(true) : cargarGuias(true, limiteCarga))}
            disabled={esVistaEliminados ? cargandoAnuladas : loading}
            className="min-h-[42px] inline-flex items-center justify-center gap-2 px-4 btn-secondary text-xs"
          >
            <RotateCcw
              className={`w-4 h-4 ${
                (esVistaEliminados ? cargandoAnuladas : loading)
                  ? 'animate-spin text-emerald-600'
                  : ''
              }`}
            />
            <span>Actualizar lista</span>
          </button>
        </div>
      </div>

      {/* Selector de vista: Activos vs Eliminados */}
      <div className="surface-card p-1.5">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => {
              setTabVista('activos');
              setPaginaActual(1);
            }}
            className={`px-3.5 py-2.5 rounded-xl font-semibold text-xs flex items-center gap-2 whitespace-nowrap shrink-0 transition-all cursor-pointer ${
              tabVista === 'activos'
                ? 'bg-red-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.04]'
            }`}
          >
            <Receipt className="w-4 h-4 shrink-0" />
            <span>Comprobantes activos</span>
            <span
              className={`text-[11px] font-mono px-2 py-0.5 rounded-full ${
                tabVista === 'activos'
                  ? 'bg-black/20 text-white'
                  : 'bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300'
              }`}
            >
              {guias.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setTabVista('eliminados');
              setPaginaActual(1);
            }}
            className={`px-3.5 py-2.5 rounded-xl font-semibold text-xs flex items-center gap-2 whitespace-nowrap shrink-0 transition-all cursor-pointer ${
              tabVista === 'eliminados'
                ? 'bg-red-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.04]'
            }`}
          >
            <Archive className="w-4 h-4 shrink-0" />
            <span>Eliminados / Papelera</span>
            <span
              className={`text-[11px] font-mono px-2 py-0.5 rounded-full ${
                tabVista === 'eliminados'
                  ? 'bg-black/20 text-white'
                  : 'bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300'
              }`}
            >
              {eliminadosUnificados.length}
            </span>
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div className="surface-card p-4 sm:p-5 flex items-center justify-between gap-3">
          <div>
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              {esVistaEliminados ? 'Eliminados filtrados' : 'Comprobantes filtrados'}
            </span>
            <div className="font-heading text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
              {totalGuias}
            </div>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
            {esVistaEliminados ? <Archive className="w-5 h-5" /> : <Receipt className="w-5 h-5" />}
          </div>
        </div>

        <div className="surface-card p-4 sm:p-5 flex items-center justify-between gap-3 border-l-4 border-l-red-600">
          <div>
            <span className="text-xs font-semibold text-red-700 dark:text-red-400">
              {esVistaEliminados ? 'Total anulado (USD)' : 'Total facturado (USD)'}
            </span>
            <div className="font-heading text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
              {formatUSD(totalMontoUSD)}
            </div>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-red-50 dark:bg-red-500/15 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
            <DollarSign className="w-5 h-5" />
          </div>
        </div>

        <div className="surface-card p-4 sm:p-5 flex items-center justify-between gap-3 border-l-4 border-l-emerald-600">
          <div className="min-w-0">
            <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
              Total en Bolívares
            </span>
            <div className="font-heading text-xl sm:text-2xl font-bold text-emerald-700 dark:text-emerald-400 mt-1 tabular-nums truncate">
              {formatVES(totalMontoBs)}
            </div>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <TrendingUp className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Búsqueda y filtros */}
      <div className="surface-card p-4 sm:p-5">
        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={busqueda}
              onChange={(e) => {
                setBusqueda(e.target.value);
                setPaginaActual(1);
              }}
              placeholder={
                esVistaEliminados
                  ? 'Buscar eliminado por código, cliente, cédula o motivo...'
                  : 'Buscar por número de factura, cliente o cédula/RIF...'
              }
              className="input-field h-11 pl-10 pr-4 font-medium"
            />
          </div>

          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar bg-slate-100 dark:bg-[#090d16] p-1 rounded-xl border border-slate-200 dark:border-white/[0.08]">
            {[
              { id: 'todas', label: 'Todas' },
              { id: 'hoy', label: 'Hoy' },
              { id: 'semana', label: 'Últimos 7 días' },
              { id: 'mes', label: 'Este mes' },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  setFiltroFecha(f.id);
                  setPaginaActual(1);
                }}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                  filtroFecha === f.id
                    ? 'bg-red-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Tabla escritorio + Cards móvil */}
      <div className="surface-card overflow-hidden">
        {cargandoVista ? (
          <div className="py-20 text-center text-slate-500 dark:text-slate-400 text-sm">
            {esVistaEliminados
              ? 'Cargando comprobantes eliminados...'
              : 'Cargando historial de ventas...'}
          </div>
        ) : guiasPaginadas.length === 0 ? (
          <div className="py-20 text-center text-slate-500 dark:text-slate-400 text-sm px-4">
            {esVistaEliminados
              ? 'No hay comprobantes eliminados registrados todavía.'
              : 'No se encontraron comprobantes con los filtros aplicados.'}
          </div>
        ) : (
          <>
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="bg-slate-50 dark:bg-[#090d16] border-b border-slate-200 dark:border-white/[0.08] text-[11px] font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider">
                    <th className="py-3.5 px-4">Comprobante</th>
                    <th className="py-3.5 px-4">
                      {esVistaEliminados ? 'Emisión / Eliminación' : 'Fecha y hora'}
                    </th>
                    <th className="py-3.5 px-4">
                      {esVistaEliminados ? 'Cliente y motivo' : 'Cliente / Razón Social'}
                    </th>
                    <th className="py-3.5 px-4 text-center">Ítems</th>
                    <th className="py-3.5 px-4 text-right">Total USD</th>
                    <th className="py-3.5 px-4 text-right">Total Bs.</th>
                    <th className="py-3.5 px-4 text-center">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/[0.05]">
                  {guiasPaginadas.map((guia) => {
                    const numDoc =
                      (guia.codigo_guia || '').replace(/^GD-/, '') ||
                      String(guia.numero_guia || '').padStart(6, '0');
                    const esNota =
                      guia.tipo_documento === 'nota_entrega' ||
                      guia.forma_pago === 'EFECTIVO' ||
                      guia.forma_pago === 'CREDITO_TIENDA';

                    return (
                      <tr
                        key={guia.audit_id || guia.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-white/[0.02] transition-colors"
                      >
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`inline-block font-bold px-2.5 py-0.5 rounded-lg text-xs tabular-nums ${
                                esVistaEliminados
                                  ? 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300'
                                  : esNota
                                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                                    : 'bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300'
                              }`}
                            >
                              {esNota ? 'NOTA' : 'FACTURA'} Nº {numDoc}
                            </span>
                            {esVistaEliminados && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase bg-slate-200/70 dark:bg-white/10 text-slate-600 dark:text-slate-300">
                                Eliminado
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                            Control: 00-{numDoc}
                          </div>
                        </td>

                        <td className="py-3.5 px-4 text-slate-600 dark:text-slate-300 text-xs tabular-nums whitespace-nowrap">
                          <div>{formatDate(guia.fecha)}</div>
                          {esVistaEliminados && guia.eliminado_en && (
                            <div className="text-[11px] text-rose-600 dark:text-rose-400 mt-0.5">
                              Elim: {formatDate(guia.eliminado_en)}
                            </div>
                          )}
                        </td>

                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {guia.cliente_nombre}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                            {guia.cliente_documento}
                          </div>
                          {esVistaEliminados && guia.motivo_eliminacion && (
                            <div className="text-[11px] text-amber-700 dark:text-amber-300 mt-0.5">
                              Motivo: {guia.motivo_eliminacion}
                            </div>
                          )}
                        </td>

                        <td className="py-3.5 px-4 text-center tabular-nums">
                          <span className="px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-white/[0.06] text-slate-700 dark:text-slate-300 font-semibold text-xs">
                            {guia.items?.length || 0}
                          </span>
                        </td>

                        <td className="py-3.5 px-4 text-right font-bold text-slate-900 dark:text-white tabular-nums">
                          {formatUSD(guia.total_usd)}
                        </td>

                        <td className="py-3.5 px-4 text-right font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                          {formatVES(guia.total_bs)}
                        </td>

                        <td className="py-3.5 px-4 text-center">
                          {esVistaEliminados ? (
                            <div className="flex items-center justify-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setDetalleEliminado(guia)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 btn-secondary text-xs min-h-[36px]"
                              >
                                <Eye className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />
                                <span>Detalle</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => restaurarComprobante(guia)}
                                disabled={restaurandoId === (guia.audit_id || guia.id)}
                                title="Restaurar comprobante a Activos"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 text-xs font-semibold min-h-[36px] cursor-pointer disabled:opacity-50"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                <span>Restaurar</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmBorrarPapelera({ type: 'single', item: guia })
                                }
                                aria-label="Borrar definitivo"
                                title="Borrar definitivo de papelera"
                                className="w-9 h-9 bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/10 dark:hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 rounded-xl flex items-center justify-center cursor-pointer transition-colors"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center justify-center gap-2">
                              <button
                                type="button"
                                onClick={() => onVerGuia(guia)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 btn-secondary text-xs min-h-[36px]"
                              >
                                <Eye className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                                <span>Ver</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setGuiaAEliminar(guia);
                                  setMotivoEliminacion('');
                                  setError(null);
                                }}
                                aria-label="Eliminar comprobante"
                                className="w-9 h-9 bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/10 dark:hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 rounded-xl flex items-center justify-center cursor-pointer transition-colors"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Tarjetas Teléfono (1 col) y Tablet (2 cols) */}
            <div className="lg:hidden p-3 grid grid-cols-1 md:grid-cols-2 gap-3">
              {guiasPaginadas.map((guia) => {
                const numDoc =
                  (guia.codigo_guia || '').replace(/^GD-/, '') ||
                  String(guia.numero_guia || '').padStart(6, '0');
                return (
                  <div key={guia.audit_id || guia.id} className="surface-muted p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5">
                        <span className="font-bold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/15 px-2.5 py-0.5 rounded-lg text-xs tabular-nums">
                          Nº {numDoc}
                        </span>
                        {esVistaEliminados && (
                          <span className="px-2 py-0.5 rounded text-[10px] font-semibold uppercase bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300">
                            Eliminado
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {formatDate(esVistaEliminados ? guia.eliminado_en || guia.fecha : guia.fecha)}
                      </span>
                    </div>

                    <div>
                      <div className="font-semibold text-slate-900 dark:text-white text-sm">
                        {guia.cliente_nombre}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {guia.cliente_documento}
                      </div>
                      {esVistaEliminados && guia.motivo_eliminacion && (
                        <div className="text-[11px] text-amber-700 dark:text-amber-300 mt-1">
                          Motivo: {guia.motivo_eliminacion}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-end justify-between gap-2 pt-2.5 border-t border-slate-200/80 dark:border-white/[0.06]">
                      <div className="tabular-nums min-w-0">
                        <span className="text-base font-bold text-emerald-700 dark:text-emerald-400 block">
                          {formatVES(guia.total_bs)}
                        </span>
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          {formatUSD(guia.total_usd)}
                        </span>
                      </div>

                      {esVistaEliminados ? (
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => setDetalleEliminado(guia)}
                            className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1.5 btn-secondary text-xs"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Ver</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => restaurarComprobante(guia)}
                            disabled={restaurandoId === (guia.audit_id || guia.id)}
                            className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-xs font-semibold cursor-pointer disabled:opacity-50"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Restaurar</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmBorrarPapelera({ type: 'single', item: guia })}
                            aria-label="Borrar definitivo"
                            className="w-9 h-9 bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 rounded-xl flex items-center justify-center cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onVerGuia(guia)}
                            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 btn-secondary text-xs"
                          >
                            <Eye className="w-3.5 h-3.5 text-emerald-600" />
                            <span>Ver</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setGuiaAEliminar(guia);
                              setMotivoEliminacion('');
                              setError(null);
                            }}
                            aria-label="Eliminar comprobante"
                            className="w-9 h-9 bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 rounded-xl flex items-center justify-center cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      <PaginationBar
        paginaActual={paginaActual}
        totalPaginas={totalPaginas}
        totalItems={totalGuias}
        itemsPorPagina={porPagina}
        onChangePagina={setPaginaActual}
        onChangeItemsPorPagina={setPorPagina}
        opcionesItemsPorPagina={[5, 10, 20, 50]}
        etiquetaItem={esVistaEliminados ? 'eliminados' : 'comprobantes'}
      />

      {/* Modal confirmar eliminación con motivo opcional */}
      {guiaAEliminar &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            {...getBackdropProps(() => !eliminando && setGuiaAEliminar(null))}
            className="fixed inset-0 z-[99999] bg-slate-950/60 dark:bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto animate-fade-in"
            role="dialog"
            aria-modal="true"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md bg-white dark:bg-[#0e1422] border border-slate-200 dark:border-white/10 rounded-2xl p-5 sm:p-6 shadow-2xl space-y-4 my-auto animate-scale-in"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-heading font-bold text-base text-slate-900 dark:text-white">
                    ¿Eliminar este comprobante?
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Se repondrá el stock en inventario y podrás consultarlo o restaurarlo desde la
                    pestaña <strong>Eliminados</strong>.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => !eliminando && setGuiaAEliminar(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="bg-slate-50 dark:bg-[#090d16] border border-slate-200/80 dark:border-white/[0.08] rounded-xl p-3.5 space-y-1.5 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Comprobante</span>
                  <span className="font-bold font-mono text-slate-900 dark:text-white">
                    {guiaAEliminar.codigo_guia || guiaAEliminar.numero_guia}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Cliente</span>
                  <span className="font-semibold text-slate-900 dark:text-white truncate">
                    {guiaAEliminar.cliente_nombre}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Total USD</span>
                  <span className="font-bold font-mono text-slate-900 dark:text-white">
                    {formatUSD(guiaAEliminar.total_usd)}
                  </span>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Motivo (opcional)
                </label>
                <input
                  type="text"
                  autoComplete="off"
                  value={motivoEliminacion}
                  onChange={(e) => setMotivoEliminacion(e.target.value)}
                  placeholder="Ej. Error en monto, cliente cambió pedido..."
                  className="input-field h-10 px-3 text-xs"
                />
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setGuiaAEliminar(null)}
                  disabled={eliminando}
                  className="min-h-[40px] px-4 btn-secondary text-xs"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={confirmarEliminacion}
                  disabled={eliminando}
                  className="min-h-[40px] px-5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-sm cursor-pointer disabled:opacity-50"
                >
                  {eliminando ? 'Eliminando...' : 'Sí, mover a Eliminados'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Modal Detalle de Comprobante Eliminado */}
      {detalleEliminado &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            {...getBackdropProps(() => setDetalleEliminado(null))}
            className="fixed inset-0 z-[99999] bg-slate-950/65 dark:bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto animate-fade-in"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-2xl bg-white dark:bg-[#0e1422] border border-slate-200 dark:border-white/10 rounded-2xl p-5 sm:p-6 shadow-2xl space-y-4 my-auto max-h-[90dvh] overflow-y-auto animate-scale-in"
            >
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-white/[0.08]">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2 py-0.5 rounded bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 font-bold text-xs tabular-nums">
                      Nº {(detalleEliminado.codigo_guia || '').replace(/^GD-/, '') || 'S/N'}
                    </span>
                    <span className="text-[11px] font-semibold uppercase px-2 py-0.5 rounded bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300">
                      Eliminado
                    </span>
                  </div>
                  <h3 className="font-heading font-bold text-base text-slate-900 dark:text-white mt-1.5">
                    {detalleEliminado.cliente_nombre}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {detalleEliminado.cliente_documento} · Emitido:{' '}
                    {formatDate(detalleEliminado.fecha)} · Eliminado:{' '}
                    {formatDate(detalleEliminado.eliminado_en || detalleEliminado.fecha)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDetalleEliminado(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-lg cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {detalleEliminado.motivo_eliminacion && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/25 text-xs text-amber-800 dark:text-amber-300">
                  <strong>Motivo:</strong> {detalleEliminado.motivo_eliminacion}
                </div>
              )}

              <div className="max-h-64 overflow-x-auto overflow-y-auto rounded-xl border border-slate-200 dark:border-white/10">
                <table className="w-full min-w-[440px] text-left text-xs border-collapse">
                  <thead className="bg-slate-50 dark:bg-[#090d16] text-[11px] font-semibold uppercase text-slate-500 sticky top-0">
                    <tr>
                      <th className="py-2 px-3 text-center">Cant.</th>
                      <th className="py-2 px-3">Descripción</th>
                      <th className="py-2 px-3 text-right">Precio Unit.</th>
                      <th className="py-2 px-3 text-right">Subtotal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                    {(detalleEliminado.items || []).length > 0 ? (
                      detalleEliminado.items.map((it, idx) => (
                        <tr key={it.id || idx}>
                          <td className="py-2 px-3 text-center font-mono font-bold">
                            {it.cantidad}
                          </td>
                          <td className="py-2 px-3 uppercase">{it.descripcion}</td>
                          <td className="py-2 px-3 text-right font-mono">
                            {formatUSD(it.precio_unitario_usd || 0)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono font-semibold">
                            {formatUSD((it.cantidad || 1) * (it.precio_unitario_usd || 0))}
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan="4" className="py-6 text-center text-slate-500">
                          Sin renglones detallados disponibles.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-white/[0.08]">
                <div className="text-xs font-mono">
                  <span className="text-slate-500 font-sans">Total: </span>
                  <strong className="text-sm text-slate-900 dark:text-white">
                    {formatUSD(detalleEliminado.total_usd)}
                  </strong>{' '}
                  <span className="text-slate-500">({formatVES(detalleEliminado.total_bs)})</span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {(detalleEliminado.items || []).length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setDetalleEliminado(null);
                        onVerGuia(detalleEliminado);
                      }}
                      className="min-h-[38px] px-3.5 btn-secondary text-xs inline-flex items-center gap-1.5"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Vista impresión</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => restaurarComprobante(detalleEliminado)}
                    disabled={restaurandoId === (detalleEliminado.audit_id || detalleEliminado.id)}
                    className="min-h-[38px] px-4 btn-gradient-emerald text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Restaurar a Activos</span>
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      <ConfirmModal
        open={!!confirmBorrarPapelera}
        title={
          confirmBorrarPapelera?.type === 'clearAll'
            ? '¿Vaciar la papelera local?'
            : '¿Eliminar registro definitivamente?'
        }
        description="Se quitará este registro del apartado de Eliminados."
        confirmLabel="Sí, borrar"
        cancelLabel="Cancelar"
        variant="danger"
        onConfirm={ejecutarBorradoDefinitivo}
        onCancel={() => setConfirmBorrarPapelera(null)}
      />
    </div>
  );
}
