import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  Package,
  Search,
  Plus,
  PlusCircle,
  Trash2,
  RotateCcw,
  Calendar,
  Boxes,
  CheckCircle2,
  FileText,
  ChevronDown,
  History,
  X,
  Eye,
  Check,
  Edit2,
  Car,
  Truck,
  Archive,
  DollarSign,
  AlertCircle,
} from 'lucide-react';
import { supabase } from '../lib/supabaseClient';
import {
  getCatalogoCached,
  getCachedCatalogoSync,
  invalidateCatalogoCache,
} from '../lib/queryCache';
import { formatUSD, formatVES, formatDate, parseVenezuelanNumber } from '../lib/formatters';
import { getBackdropProps } from '../lib/modalBackdrop';
import { useFloatingDropdown } from '../lib/floatingDropdown';
import { obtenerFotoRepuesto } from '../lib/repuestosImagenes';
import {
  getDeletedRecepciones,
  recordDeletedRecepcion,
  recordBulkDeletedRecepciones,
  removeDeletedRecepcion,
  clearDeletedRecepciones,
  getDeletedProductos,
  removeDeletedProducto,
  clearDeletedProductos,
} from '../lib/auditHistory';
import ModalZoomRepuesto from './ModalZoomRepuesto';
import ConfirmModal from './ui/ConfirmModal';
import ToastNotification from './ui/ToastNotification';
import PaginationBar from './ui/PaginationBar';

const PROVEEDORES_SUGERIDOS = [
  'ATS Distribuidora',
  'Repuestos Bosch de Venezuela',
  'Cardone Automotive',
  'Denso Auto Parts',
  'Volker Repuestos',
  'A y D Repuestos',
  'Brunner Parts',
  'Motorcraft Venezuela',
  'Gabriel Amortiguadores',
  'Valeo Distribución',
  'Distribuidora Carmona C.A.',
  'Inversiones AutoPartes C.A.',
];

export default function ModuloIngresoMercancia({
  productos: productosProp = null,
  cargarInventario,
  tasaBCV,
  abrirModalCrear,
}) {
  const tasaNum = useMemo(() => parseVenezuelanNumber(tasaBCV) || 1, [tasaBCV]);

  const [productosLocal, setProductosLocal] = useState(
    () => getCachedCatalogoSync()?.items || []
  );

  const recargarCatalogoLocal = useCallback(async (force = false) => {
    try {
      const res = await getCatalogoCached({ force });
      setProductosLocal(res.items || []);
    } catch (err) {
      console.warn('Error cargando catálogo en entrada de mercancía:', err);
    }
  }, []);

  useEffect(() => {
    if (!productosProp || productosProp.length === 0) {
      recargarCatalogoLocal(false);
    }
  }, [productosProp, recargarCatalogoLocal]);

  const productos = useMemo(
    () => (productosProp && productosProp.length > 0 ? productosProp : productosLocal),
    [productosProp, productosLocal]
  );

  const [proveedor, setProveedor] = useState('');
  const [fechaRecepcion, setFechaRecepcion] = useState(() => new Date().toISOString().split('T')[0]);
  const [notasOperativas, setNotasOperativas] = useState('');
  const [renglones, setRenglones] = useState([]);

  const [guardando, setGuardando] = useState(false);
  const [notificacionExito, setNotificacionExito] = useState(null);
  const [toast, setToast] = useState(null);
  const [confirmState, setConfirmState] = useState(null); // { type: 'reset' | 'submit' | 'clearHistory' }

  const [vistaTab, setVistaTab] = useState('nueva'); // 'nueva' | 'historico'
  const [subTabHistorico, setSubTabHistorico] = useState('todo'); // 'entradas' | 'eliminados' | 'todo'
  const [busquedaHist, setBusquedaHist] = useState('');
  const [filtroFechaHist, setFiltroFechaHist] = useState('todas');
  const [paginaHist, setPaginaHist] = useState(1);
  const [porPaginaHist, setPorPaginaHist] = useState(10);

  const [repuestoZoom, setRepuestoZoom] = useState(null);
  const [recepcionDetalleModal, setRecepcionDetalleModal] = useState(null);
  const [recepcionAEliminar, setRecepcionAEliminar] = useState(null);
  const [motivoEliminacionRec, setMotivoEliminacionRec] = useState('');
  const [revertirStockAlEliminar, setRevertirStockAlEliminar] = useState(false);
  const [procesandoElimRec, setProcesandoElimRec] = useState(false);

  const [eliminadosRecepciones, setEliminadosRecepciones] = useState(() => getDeletedRecepciones());
  const [eliminadosProductos, setEliminadosProductos] = useState(() => getDeletedProductos());

  const [modalCrearExpress, setModalCrearExpress] = useState(null);
  const [guardandoNuevoProd, setGuardandoNuevoProd] = useState(false);
  const [formNuevoProd, setFormNuevoProd] = useState({
    codigo_corto: '',
    referencia: '',
    descripcion: '',
    marca: '',
    modelo_vehiculo: '',
    linea: 'Tren Delantero y Dirección',
    costo_usd: '',
    precio_detal_usd: '',
    margen: '35',
  });

  const mostrarToast = (mensaje, tipo = 'warning') => {
    setToast({ mensaje, tipo });
    setTimeout(() => setToast(null), 4000);
  };

  const abrirModalCrearExpress = (rowId, texto = '') => {
    const t = (texto || '').trim();
    const pareceCodigo = t.length > 0 && (!t.includes(' ') || t.length <= 8);
    setFormNuevoProd({
      codigo_corto: pareceCodigo ? t.toUpperCase() : '',
      referencia: '',
      descripcion: !pareceCodigo ? t.toUpperCase() : '',
      marca: '',
      modelo_vehiculo: '',
      linea: 'Tren Delantero y Dirección',
      costo_usd: '',
      precio_detal_usd: '',
      margen: '35',
    });
    setModalCrearExpress({ rowId });
  };

  const guardarProductoExpress = async (e) => {
    if (e) e.preventDefault();
    const cod = formNuevoProd.codigo_corto.trim().toUpperCase();
    const desc = formNuevoProd.descripcion.trim().toUpperCase();
    if (!cod || !desc) {
      mostrarToast('El Código Corto y la Descripción son obligatorios.', 'warning');
      return;
    }

    const costoNum = parseFloat(formNuevoProd.costo_usd) || 0;
    let precioNum = parseFloat(formNuevoProd.precio_detal_usd);
    if (isNaN(precioNum) || precioNum <= 0) {
      const m = parseFloat(formNuevoProd.margen) || 35;
      precioNum = Number((costoNum * (1 + m / 100)).toFixed(2));
    }

    setGuardandoNuevoProd(true);
    try {
      const payload = {
        codigo_corto: cod,
        referencia: formNuevoProd.referencia.trim().toUpperCase() || null,
        descripcion: desc,
        marca: formNuevoProd.marca.trim().toUpperCase() || 'GENÉRICO',
        marca_producto: formNuevoProd.marca.trim().toUpperCase() || 'GENÉRICO',
        modelo_vehiculo: formNuevoProd.modelo_vehiculo.trim() || 'Universal',
        linea: formNuevoProd.linea || 'General',
        sublinea: 'General',
        unidad: 'UND',
        costo_usd: costoNum,
        precio_detal_usd: precioNum,
        precio_taller_usd: precioNum,
        precio_mayor_usd: precioNum,
        stock: 0,
        aplica_iva: true,
        recien_llegado: true,
        updated_at: new Date().toISOString(),
      };

      const { data, error } = await supabase.from('productos').insert(payload).select().single();
      if (error) throw error;

      if (modalCrearExpress?.rowId) {
        seleccionarProductoEnRenglon(modalCrearExpress.rowId, data);
        if (costoNum > 0) {
          actualizarRenglon(modalCrearExpress.rowId, 'costo_unitario', costoNum);
        }
      } else {
        setRenglones((prev) => [
          ...prev,
          {
            id: `renglon-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            producto_id: data.id,
            producto: data,
            cantidad: 1,
            costo_unitario: costoNum > 0 ? costoNum : (data.costo_usd ?? ''),
            busqueda: '',
            buscando: false,
          },
        ]);
      }

      invalidateCatalogoCache();
      await recargarCatalogoLocal(true);
      if (typeof cargarInventario === 'function') {
        cargarInventario();
      }
      setModalCrearExpress(null);
      mostrarToast(`Repuesto ${cod} creado y añadido a la recepción.`, 'success');
    } catch (err) {
      mostrarToast('Error al registrar nuevo producto: ' + err.message, 'error');
    } finally {
      setGuardandoNuevoProd(false);
    }
  };

  const [historialRecepciones, setHistorialRecepciones] = useState(() => {
    try {
      const saved = localStorage.getItem('familycar_historial_recepciones');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('familycar_historial_recepciones', JSON.stringify(historialRecepciones));
    } catch (e) {
      console.error('Error guardando historial de recepciones:', e);
    }
  }, [historialRecepciones]);

  useEffect(() => {
    if (vistaTab === 'historico') {
      setEliminadosRecepciones(getDeletedRecepciones());
      setEliminadosProductos(getDeletedProductos());
    }
  }, [vistaTab]);

  const solicitarEliminarRecepcion = (rec) => {
    setRecepcionAEliminar(rec);
    setMotivoEliminacionRec('');
    setRevertirStockAlEliminar(false);
  };

  const confirmarEliminarRecepcion = async () => {
    if (!recepcionAEliminar) return;
    setProcesandoElimRec(true);
    try {
      let stockRevertido = false;
      if (revertirStockAlEliminar && Array.isArray(recepcionAEliminar.items)) {
        const ahoraISO = new Date().toISOString();
        for (const it of recepcionAEliminar.items) {
          const cant = parseInt(it.cantidad_recibida, 10) || 0;
          if (!it.id || cant <= 0) continue;
          const prodActual = productos.find((p) => String(p.id) === String(it.id));
          if (!prodActual) continue;
          const stockActual = parseInt(prodActual.stock, 10) || 0;
          const nuevoStock = Math.max(0, stockActual - cant);
          const { error: errUpd } = await supabase
            .from('productos')
            .update({ stock: nuevoStock, updated_at: ahoraISO })
            .eq('id', it.id);
          if (errUpd) {
            throw new Error(`No se pudo ajustar stock de ${it.codigo_corto}: ${errUpd.message}`);
          }
        }
        stockRevertido = true;
        invalidateCatalogoCache();
        await recargarCatalogoLocal(true);
        if (typeof cargarInventario === 'function') {
          await cargarInventario();
        }
      }

      const actualizados = recordDeletedRecepcion(recepcionAEliminar, {
        motivo: motivoEliminacionRec,
        stockRevertido,
      });
      setEliminadosRecepciones(actualizados);
      setHistorialRecepciones((prev) => prev.filter((r) => r.id !== recepcionAEliminar.id));
      setRecepcionAEliminar(null);
      setRecepcionDetalleModal(null);
      mostrarToast(
        stockRevertido
          ? 'Entrada movida a Eliminados y stock descontado del inventario.'
          : 'Entrada movida al registro de Eliminados.',
        'warning'
      );
    } catch (err) {
      mostrarToast('Error al eliminar recepción: ' + err.message, 'error');
    } finally {
      setProcesandoElimRec(false);
    }
  };

  const restaurarRecepcionEliminada = (rec) => {
    if (!rec) return;
    const { audit_id, tipo_audit, eliminado_en, motivo_eliminacion, stock_revertido, ...limpia } = rec;
    setHistorialRecepciones((prev) => [
      { ...limpia, id: limpia.id || `REC-${Date.now()}` },
      ...prev.filter((r) => r.id !== limpia.id),
    ]);
    setEliminadosRecepciones(removeDeletedRecepcion(audit_id));
    mostrarToast(
      rec.stock_revertido
        ? 'Registro restaurado a Entradas (nota: su stock había sido revertido anteriormente).'
        : 'Entrada restaurada al histórico activo.',
      'success'
    );
  };

  const totalEliminadosMercancia = eliminadosRecepciones.length + eliminadosProductos.length;

  const registrosHistoricoFiltrados = useMemo(() => {
    const entradasActivas = historialRecepciones.map((r) => ({
      ...r,
      audit_id: r.id,
      tipo_audit: 'entrada_activa',
      fecha_orden: r.fechaHoraRegistro || r.fecha || 0,
    }));

    let base = [];
    if (subTabHistorico === 'entradas') {
      base = entradasActivas;
    } else if (subTabHistorico === 'eliminados') {
      base = [...eliminadosRecepciones, ...eliminadosProductos];
    } else {
      base = [...entradasActivas, ...eliminadosRecepciones, ...eliminadosProductos];
    }

    const ahora = new Date();
    const term = busquedaHist.toLowerCase().trim();

    return base
      .filter((item) => {
        if (term) {
          if (item.tipo_audit === 'producto_eliminado') {
            const matchProd =
              (item.codigo_corto || '').toLowerCase().includes(term) ||
              (item.referencia || '').toLowerCase().includes(term) ||
              (item.descripcion || '').toLowerCase().includes(term) ||
              (item.marca || '').toLowerCase().includes(term) ||
              (item.modelo_vehiculo || '').toLowerCase().includes(term) ||
              (item.motivo_eliminacion || '').toLowerCase().includes(term);
            if (!matchProd) return false;
          } else {
            const matchItems = (item.items || []).some(
              (it) =>
                (it.codigo_corto || '').toLowerCase().includes(term) ||
                (it.descripcion || '').toLowerCase().includes(term) ||
                (it.referencia || '').toLowerCase().includes(term)
            );
            const matchRec =
              (item.proveedor || '').toLowerCase().includes(term) ||
              (item.notas || '').toLowerCase().includes(term) ||
              (item.motivo_eliminacion || '').toLowerCase().includes(term) ||
              matchItems;
            if (!matchRec) return false;
          }
        }

        if (filtroFechaHist === 'todas') return true;
        const fechaRaw = item.eliminado_en || item.fechaHoraRegistro || item.fecha;
        if (!fechaRaw) return true;
        const d = new Date(fechaRaw);
        if (isNaN(d.getTime())) return true;

        if (filtroFechaHist === 'hoy') {
          return (
            d.getDate() === ahora.getDate() &&
            d.getMonth() === ahora.getMonth() &&
            d.getFullYear() === ahora.getFullYear()
          );
        }
        if (filtroFechaHist === 'semana') {
          const hace7 = new Date();
          hace7.setDate(ahora.getDate() - 7);
          return d >= hace7;
        }
        if (filtroFechaHist === 'mes') {
          return d.getMonth() === ahora.getMonth() && d.getFullYear() === ahora.getFullYear();
        }
        return true;
      })
      .sort(
        (a, b) =>
          new Date(b.eliminado_en || b.fecha_orden || b.fechaHoraRegistro || b.fecha || 0) -
          new Date(a.eliminado_en || a.fecha_orden || a.fechaHoraRegistro || a.fecha || 0)
      );
  }, [
    historialRecepciones,
    eliminadosRecepciones,
    eliminadosProductos,
    subTabHistorico,
    busquedaHist,
    filtroFechaHist,
  ]);

  const totalHistItems = registrosHistoricoFiltrados.length;
  const totalPaginasHist = Math.max(1, Math.ceil(totalHistItems / porPaginaHist));
  const registrosHistPaginados = registrosHistoricoFiltrados.slice(
    (paginaHist - 1) * porPaginaHist,
    paginaHist * porPaginaHist
  );

  const resumenHistKpi = useMemo(() => {
    const totalUnidades = historialRecepciones.reduce(
      (acc, r) => acc + (parseInt(r.total_piezas, 10) || 0),
      0
    );
    const totalUsd = historialRecepciones.reduce(
      (acc, r) => acc + (parseFloat(r.total_costo_usd) || 0),
      0
    );
    return { totalUnidades, totalUsd };
  }, [historialRecepciones]);

  const agregarRenglon = () => {
    setRenglones((prev) => [
      ...prev,
      {
        id: `renglon-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        producto_id: '',
        producto: null,
        cantidad: 1,
        costo_unitario: '',
        busqueda: '',
        buscando: true,
      },
    ]);
  };

  const eliminarRenglon = (rowId) => {
    setRenglones((prev) => prev.filter((r) => r.id !== rowId));
  };

  const actualizarRenglon = (rowId, campo, valor) => {
    setRenglones((prev) => prev.map((r) => (r.id === rowId ? { ...r, [campo]: valor } : r)));
  };

  const seleccionarProductoEnRenglon = (rowId, prod) => {
    setRenglones((prev) =>
      prev.map((r) =>
        r.id === rowId
          ? {
              ...r,
              producto_id: prod.id,
              producto: prod,
              costo_unitario: prod.costo_usd ?? '',
              busqueda: '',
              buscando: false,
            }
          : r
      )
    );
  };

  const ejecutarResetear = () => {
    setProveedor('');
    setFechaRecepcion(new Date().toISOString().split('T')[0]);
    setNotasOperativas('');
    setRenglones([]);
    setNotificacionExito(null);
    setConfirmState(null);
  };

  const solicitarResetear = () => {
    if (renglones.length > 0 || proveedor || notasOperativas) {
      setConfirmState({ type: 'reset' });
    } else {
      ejecutarResetear();
    }
  };

  const totales = useMemo(() => {
    let cantItems = 0;
    let totalPiezas = 0;
    let totalCostoUSD = 0;
    renglones.forEach((r) => {
      if (r.producto_id) {
        cantItems += 1;
        const cant = parseInt(r.cantidad, 10) || 0;
        const cu = parseFloat(r.costo_unitario) || 0;
        totalPiezas += cant;
        totalCostoUSD += cant * cu;
      }
    });
    return {
      cantItems,
      totalPiezas,
      totalCostoUSD,
      totalCostoVES: totalCostoUSD * tasaNum,
    };
  }, [renglones, tasaNum]);

  const solicitarFinalizarRecepcion = () => {
    if (renglones.length === 0) {
      mostrarToast('Agrega al menos un producto a la lista antes de finalizar.', 'warning');
      return;
    }

    const renglonesValidos = renglones.filter((r) => r.producto_id && r.producto);
    if (renglonesValidos.length === 0) {
      mostrarToast('Selecciona un producto válido en cada renglón de la lista.', 'warning');
      return;
    }

    for (const r of renglonesValidos) {
      const c = parseInt(r.cantidad, 10);
      if (isNaN(c) || c <= 0) {
        mostrarToast(
          `La cantidad para "${r.producto.codigo_corto || r.producto.descripcion}" debe ser mayor a 0.`,
          'warning'
        );
        return;
      }
    }

    setConfirmState({ type: 'submit' });
  };

  const procesarRecepcionConfirmada = async () => {
    const renglonesValidos = renglones.filter((r) => r.producto_id && r.producto);
    const nombreProveedor = (proveedor || 'PROVEEDOR GENERAL').trim();

    setGuardando(true);
    try {
      const ahoraISO = new Date().toISOString();
      const itemsGuardados = [];

      for (const r of renglonesValidos) {
        const cantASumar = parseInt(r.cantidad, 10) || 0;
        const stockActual = parseInt(r.producto.stock, 10) || 0;
        const nuevoStock = stockActual + cantASumar;
        const nuevoCosto =
          r.costo_unitario !== '' && !isNaN(parseFloat(r.costo_unitario))
            ? parseFloat(r.costo_unitario)
            : parseFloat(r.producto.costo_usd) || 0;

        const { error: errUpdate } = await supabase
          .from('productos')
          .update({
            stock: nuevoStock,
            costo_usd: nuevoCosto,
            recien_llegado: true,
            updated_at: ahoraISO,
          })
          .eq('id', r.producto_id);

        if (errUpdate) {
          throw new Error(`Error actualizando ${r.producto.codigo_corto}: ${errUpdate.message}`);
        }

        itemsGuardados.push({
          id: r.producto_id,
          codigo_corto: r.producto.codigo_corto,
          referencia: r.producto.referencia,
          descripcion: r.producto.descripcion,
          marca: r.producto.marca_producto || r.producto.marca,
          modelo_vehiculo: r.producto.modelo_vehiculo,
          stock_anterior: stockActual,
          cantidad_recibida: cantASumar,
          nuevo_stock: nuevoStock,
          costo_unitario: nuevoCosto,
          subtotal_usd: cantASumar * nuevoCosto,
        });
      }

      const registroHistorial = {
        id: `REC-${Date.now()}`,
        fecha: fechaRecepcion,
        fechaHoraRegistro: ahoraISO,
        proveedor: nombreProveedor,
        notas: notasOperativas.trim(),
        total_renglones: renglonesValidos.length,
        total_piezas: totales.totalPiezas,
        total_costo_usd: totales.totalCostoUSD,
        total_costo_ves: totales.totalCostoVES,
        tasa_bcv: tasaNum,
        items: itemsGuardados,
      };

      setHistorialRecepciones((prev) => [registroHistorial, ...prev]);
      setNotificacionExito({
        proveedor: nombreProveedor,
        piezas: totales.totalPiezas,
        renglones: renglonesValidos.length,
        totalUSD: totales.totalCostoUSD,
      });

      invalidateCatalogoCache();
      await recargarCatalogoLocal(true);
      if (typeof cargarInventario === 'function') {
        await cargarInventario();
      }

      setRenglones([]);
      setProveedor('');
      setNotasOperativas('');
      setConfirmState(null);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      mostrarToast('Error procesando la recepción: ' + err.message, 'error');
    } finally {
      setGuardando(false);
    }
  };

  const listaProveedores = useMemo(() => {
    const vistos = new Set();
    const resultado = [];
    const agregar = (nom) => {
      const limpio = (nom || '').trim();
      if (!limpio || limpio.toUpperCase() === 'PROVEEDOR GENERAL') return;
      const key = limpio.toLowerCase();
      if (!vistos.has(key)) {
        vistos.add(key);
        resultado.push(limpio);
      }
    };
    historialRecepciones.forEach((r) => agregar(r.proveedor));
    PROVEEDORES_SUGERIDOS.forEach(agregar);
    return resultado;
  }, [historialRecepciones]);

  return (
    <div className="space-y-5 animate-fade-in">
      <ToastNotification notification={toast} onClose={() => setToast(null)} />

      {/* Cabecera */}
      <div className="surface-card p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-red-50 dark:bg-red-500/15 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
            <PlusCircle className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-heading font-bold text-base sm:text-lg text-slate-900 dark:text-white">
              Ingreso Masivo de Mercancía
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Suma existencias físicas y actualiza costos desde facturas de proveedor
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {vistaTab === 'nueva' && (
            <button
              type="button"
              onClick={solicitarResetear}
              className="min-h-[38px] px-3 py-1.5 btn-secondary text-xs inline-flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Resetear</span>
            </button>
          )}
        </div>
      </div>

      {/* Tabs principales: Nueva Recepción vs Histórico y Eliminados */}
      <div className="surface-card p-1.5">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
        </div>
      </div>
        </>
      ) : (
        <div className="space-y-4">
          {/* KPIs Histórico */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="surface-card p-4 sm:p-5 flex items-center justify-between gap-3">
              <div>
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Entradas activas ({resumenHistKpi.totalUnidades} un.)
                </span>
                <div className="font-heading text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                  {historialRecepciones.length}
                </div>
              </div>
              <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
                <Boxes className="w-5 h-5" />
              </div>
            </div>

            <div className="surface-card p-4 sm:p-5 flex items-center justify-between gap-3 border-l-4 border-l-emerald-600">
              <div>
                <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  Inversión en compras (USD)
                </span>
                <div className="font-heading text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                  {formatUSD(resumenHistKpi.totalUsd)}
                </div>
              </div>
              <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <DollarSign className="w-5 h-5" />
              </div>
            </div>

            <div className="surface-card p-4 sm:p-5 flex items-center justify-between gap-3 border-l-4 border-l-rose-600">
              <div>
                <span className="text-xs font-semibold text-rose-700 dark:text-rose-400">
                  Eliminados / Anulados
                </span>
                <div className="font-heading text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                  {totalEliminadosMercancia}
                </div>
              </div>
              <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <Archive className="w-5 h-5" />
              </div>
            </div>
          </div>

          {/* Barra de subfiltros, búsqueda y fecha */}
          <div className="surface-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {[
                  {
                    id: 'todo',
                    label: `Todo (${historialRecepciones.length + totalEliminadosMercancia})`,
                  },
                  { id: 'entradas', label: `Entradas (${historialRecepciones.length})` },
                  { id: 'eliminados', label: `Eliminados (${totalEliminadosMercancia})` },
                ].map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => {
                      setSubTabHistorico(sub.id);
                      setPaginaHist(1);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                      subTabHistorico === sub.id
                        ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                        : 'bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/10'
                    }`}
                  >
                    {sub.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                {subTabHistorico === 'entradas' && historialRecepciones.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setConfirmState({ type: 'clearHistory' })}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 cursor-pointer"
                  >
                    Archivar todo en Eliminados
                  </button>
                )}
                {subTabHistorico === 'eliminados' && totalEliminadosMercancia > 0 && (
                  <button
                    type="button"
                    onClick={() => setConfirmState({ type: 'clearDeleted' })}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 cursor-pointer"
                  >
                    Vaciar eliminados
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-col md:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  autoComplete="off"
                  value={busquedaHist}
                  onChange={(e) => {
                    setBusquedaHist(e.target.value);
                    setPaginaHist(1);
                  }}
                  placeholder="Buscar por proveedor, código de repuesto, descripción o motivo..."
                  className="input-field h-10 pl-10 pr-4 font-medium"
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
                      setFiltroFechaHist(f.id);
                      setPaginaHist(1);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                      filtroFechaHist === f.id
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

          {/* Lista escritorio (tabla) + tarjetas móvil */}
          <div className="surface-card overflow-hidden">
            {registrosHistPaginados.length === 0 ? (
              <div className="py-16 px-4 text-center text-sm text-slate-500 dark:text-slate-400">
                No hay registros en este filtro todavía.
              </div>
            ) : (
              <>
                <div className="hidden lg:block overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 dark:bg-[#090d16] border-b border-slate-200 dark:border-white/[0.08] text-[11px] font-semibold uppercase text-slate-500">
                      <tr>
                        <th className="py-3 px-4">Tipo</th>
                        <th className="py-3 px-4">Fecha</th>
                        <th className="py-3 px-4">Detalle / Proveedor / Repuesto</th>
                        <th className="py-3 px-3 text-center">Cant.</th>
                        <th className="py-3 px-4 text-right">Monto / Precio</th>
                        <th className="py-3 px-4 text-center">Acciones</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                      {registrosHistPaginados.map((reg) => {
                        const esProductoElim = reg.tipo_audit === 'producto_eliminado';
                        const esRecepElim = reg.tipo_audit === 'recepcion_eliminada';
                        return (
                          <tr
                            key={reg.audit_id}
                            className="hover:bg-slate-50/70 dark:hover:bg-white/[0.02]"
                          >
                            <td className="py-3 px-4 whitespace-nowrap">
                              {esProductoElim ? (
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300">
                                  Repuesto eliminado
                                </span>
                              ) : esRecepElim ? (
                                <div className="space-y-1">
                                  <span className="inline-block px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300">
                                    Entrada eliminada
                                  </span>
                                  {reg.stock_revertido && (
                                    <span className="block text-[10px] font-semibold text-slate-500">
                                      Stock revertido
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                                  Entrada activa
                                </span>
                              )}
                            </td>

                            <td className="py-3 px-4 font-mono whitespace-nowrap text-slate-600 dark:text-slate-300">
                              <div>{formatDate(reg.fechaHoraRegistro || reg.fecha || reg.eliminado_en)}</div>
                              {(esRecepElim || esProductoElim) && reg.eliminado_en && (
                                <div className="text-[11px] text-rose-600 dark:text-rose-400">
                                  Elim: {formatDate(reg.eliminado_en)}
                                </div>
                              )}
                            </td>

                            <td className="py-3 px-4">
                              {esProductoElim ? (
                                <div>
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="font-mono font-bold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/15 px-1.5 py-0.5 rounded">
                                      {reg.codigo_corto}
                                    </span>
                                    <span className="font-semibold text-slate-900 dark:text-white uppercase">
                                      {reg.descripcion}
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                    {reg.marca} · {reg.modelo_vehiculo} · {reg.motivo_eliminacion}
                                  </div>
                                </div>
                              ) : (
                                <div>
                                  <div className="font-semibold uppercase text-slate-900 dark:text-white">
                                    {reg.proveedor}
                                  </div>
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate max-w-md">
                                    {reg.total_renglones} producto(s)
                                    {reg.notas ? ` · ${reg.notas}` : ''}
                                  </div>
                                  {esRecepElim && reg.motivo_eliminacion && (
                                    <div className="text-[11px] text-amber-700 dark:text-amber-300 mt-0.5">
                                      Motivo: {reg.motivo_eliminacion}
                                    </div>
                                  )}
                                </div>
                              )}
                            </td>

                            <td className="py-3 px-3 text-center font-mono font-bold">
                              {esProductoElim ? (
                                <span className="text-slate-600 dark:text-slate-300">
                                  Stock: {reg.stock_al_eliminar}
                                </span>
                              ) : (
                                <span
                                  className={
                                    esRecepElim
                                      ? 'text-rose-600 dark:text-rose-400'
                                      : 'text-emerald-700 dark:text-emerald-400'
                                  }
                                >
                                  +{reg.total_piezas}
                                </span>
                              )}
                            </td>

                            <td className="py-3 px-4 text-right font-mono font-bold whitespace-nowrap">
                              {esProductoElim ? (
                                <div>
                                  <div className="text-slate-900 dark:text-white">
                                    {formatUSD(reg.precio_detal_usd || 0)}
                                  </div>
                                  <div className="text-[11px] font-normal text-slate-500">
                                    Costo: {formatUSD(reg.costo_usd || 0)}
                                  </div>
                                </div>
                              ) : (
                                formatUSD(reg.total_costo_usd || 0)
                              )}
                            </td>

                            <td className="py-3 px-4 text-center whitespace-nowrap">
                              {esProductoElim ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEliminadosProductos(removeDeletedProducto(reg.audit_id));
                                    mostrarToast('Registro de repuesto quitado del historial.', 'success');
                                  }}
                                  aria-label="Quitar del historial"
                                  title="Quitar registro"
                                  className="w-9 h-9 bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 rounded-xl inline-flex items-center justify-center cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              ) : esRecepElim ? (
                                <div className="flex items-center justify-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setRecepcionDetalleModal(reg)}
                                    className="px-2.5 py-1.5 btn-secondary text-xs inline-flex items-center gap-1"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                    <span>Ver</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => restaurarRecepcionEliminada(reg)}
                                    className="px-2.5 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                    <span>Restaurar</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEliminadosRecepciones(removeDeletedRecepcion(reg.audit_id));
                                      mostrarToast('Eliminado definitivo de la papelera.', 'success');
                                    }}
                                    aria-label="Borrar definitivo"
                                    className="w-9 h-9 bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 rounded-xl inline-flex items-center justify-center cursor-pointer"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              ) : (
                                <div className="flex items-center justify-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setRecepcionDetalleModal(reg)}
                                    className="px-2.5 py-1.5 btn-secondary text-xs inline-flex items-center gap-1"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                    <span>Detalle</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => solicitarEliminarRecepcion(reg)}
                                    aria-label="Eliminar recepción"
                                    title="Eliminar / Anular recepción"
                                    className="w-9 h-9 bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 rounded-xl inline-flex items-center justify-center cursor-pointer"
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

                {/* Cards Teléfono / Tablet */}
                <div className="lg:hidden p-3 grid grid-cols-1 md:grid-cols-2 gap-3">
                  {registrosHistPaginados.map((reg) => {
                    const esProductoElim = reg.tipo_audit === 'producto_eliminado';
                    const esRecepElim = reg.tipo_audit === 'recepcion_eliminada';
                    return (
                      <div key={reg.audit_id} className="surface-muted p-4 space-y-2.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                              esProductoElim
                                ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                : esRecepElim
                                  ? 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                  : 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            }`}
                          >
                            {esProductoElim
                              ? 'Repuesto eliminado'
                              : esRecepElim
                                ? 'Entrada eliminada'
                                : 'Entrada activa'}
                          </span>
                          <span className="text-[11px] font-mono text-slate-500">
                            {formatDate(reg.eliminado_en || reg.fechaHoraRegistro || reg.fecha)}
                          </span>
                        </div>

                        {esProductoElim ? (
                          <div>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-mono font-bold text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/15 px-1.5 py-0.5 rounded">
                                {reg.codigo_corto}
                              </span>
                              <span className="text-xs font-semibold text-slate-900 dark:text-white uppercase">
                                {reg.descripcion}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500 mt-1">
                              Stock al eliminar: {reg.stock_al_eliminar} · Venta:{' '}
                              {formatUSD(reg.precio_detal_usd || 0)}
                            </p>
                          </div>
                        ) : (
                          <div>
                            <p className="font-semibold text-sm uppercase text-slate-900 dark:text-white">
                              {reg.proveedor}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              {reg.total_renglones} producto(s) · +{reg.total_piezas} un. ·{' '}
                              <strong className="font-mono text-slate-900 dark:text-white">
                                {formatUSD(reg.total_costo_usd || 0)}
                              </strong>
                            </p>
                            {esRecepElim && reg.motivo_eliminacion && (
                              <p className="text-[11px] text-amber-700 dark:text-amber-300 mt-1">
                                Motivo: {reg.motivo_eliminacion}
                              </p>
                            )}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-end gap-1.5 pt-2 border-t border-slate-200/70 dark:border-white/[0.06]">
                          {esProductoElim ? (
                            <button
                              type="button"
                              onClick={() => {
                                setEliminadosProductos(removeDeletedProducto(reg.audit_id));
                                mostrarToast('Registro quitado.', 'success');
                              }}
                              className="px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs font-semibold cursor-pointer"
                            >
                              Quitar
                            </button>
                          ) : esRecepElim ? (
                            <>
                              <button
                                type="button"
                                onClick={() => setRecepcionDetalleModal(reg)}
                                className="px-3 py-1.5 btn-secondary text-xs"
                              >
                                Ver
                              </button>
                              <button
                                type="button"
                                onClick={() => restaurarRecepcionEliminada(reg)}
                                className="px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-xs font-semibold cursor-pointer"
                              >
                                Restaurar
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEliminadosRecepciones(removeDeletedRecepcion(reg.audit_id));
                                  mostrarToast('Eliminado definitivo.', 'success');
                                }}
                                className="px-2.5 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs font-semibold cursor-pointer"
                              >
                                Borrar
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => setRecepcionDetalleModal(reg)}
                                className="px-3 py-1.5 btn-secondary text-xs"
                              >
                                Ver detalle
                              </button>
                              <button
                                type="button"
                                onClick={() => solicitarEliminarRecepcion(reg)}
                                className="px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs font-semibold cursor-pointer"
                              >
                                Eliminar
                              </button>
                            </>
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
            paginaActual={paginaHist}
            totalPaginas={totalPaginasHist}
            totalItems={totalHistItems}
            itemsPorPagina={porPaginaHist}
            onChangePagina={setPaginaHist}
            onChangeItemsPorPagina={setPorPaginaHist}
            opcionesItemsPorPagina={[10, 25, 50]}
            etiquetaItem="registros"
          />
        </div>
      )}

      {/* Tabs principales: Nueva Recepción vs Histórico y Eliminados */}
      <div className="surface-card p-1.5">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setVistaTab('nueva')}
            className={`px-3.5 py-2.5 rounded-xl font-semibold text-xs flex items-center gap-2 whitespace-nowrap shrink-0 transition-all cursor-pointer ${
              vistaTab === 'nueva'
                ? 'bg-red-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.04]'
            }`}
          >
            <PlusCircle className="w-4 h-4 shrink-0" />
            <span>Nueva recepción</span>
            {renglones.length > 0 && (
              <span
                className={`text-[11px] font-mono px-2 py-0.5 rounded-full ${
                  vistaTab === 'nueva'
                    ? 'bg-black/20 text-white'
                    : 'bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300'
                }`}
              >
                {renglones.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setVistaTab('historico')}
            className={`px-3.5 py-2.5 rounded-xl font-semibold text-xs flex items-center gap-2 whitespace-nowrap shrink-0 transition-all cursor-pointer ${
              vistaTab === 'historico'
                ? 'bg-red-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.04]'
            }`}
          >
            <History className="w-4 h-4 shrink-0" />
            <span>Histórico y Eliminados</span>
            <span
              className={`text-[11px] font-mono px-2 py-0.5 rounded-full ${
                vistaTab === 'historico'
                  ? 'bg-black/20 text-white'
                  : 'bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300'
              }`}
            >
              {historialRecepciones.length + totalEliminadosMercancia}
            </span>
          </button>
        </div>
      </div>
        </>
      ) : (
        <div className="space-y-4">
          {/* KPIs Histórico */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="surface-card p-4 sm:p-5 flex items-center justify-between gap-3">
              <div>
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Entradas activas ({resumenHistKpi.totalUnidades} un.)
                </span>
                <div className="font-heading text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                  {historialRecepciones.length}
                </div>
              </div>
              <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
                <Boxes className="w-5 h-5" />
              </div>
            </div>

      {vistaTab === 'nueva' ? (
        <>

            <div className="surface-card p-4 sm:p-5 flex items-center justify-between gap-3 border-l-4 border-l-emerald-600">
              <div>
                <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  Inversión en compras (USD)
                </span>
                <div className="font-heading text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                  {formatUSD(resumenHistKpi.totalUsd)}
                </div>
              </div>
              <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <DollarSign className="w-5 h-5" />
              </div>
            </div>

            <div className="surface-card p-4 sm:p-5 flex items-center justify-between gap-3 border-l-4 border-l-rose-600">
              <div>
                <span className="text-xs font-semibold text-rose-700 dark:text-rose-400">
                  Eliminados / Anulados
                </span>
                <div className="font-heading text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                  {totalEliminadosMercancia}
                </div>
              </div>
              <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <Archive className="w-5 h-5" />
              </div>
            </div>
          </div>

          {/* Barra de subfiltros, búsqueda y fecha */}
          <div className="surface-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {[
                  {
                    id: 'todo',
                    label: `Todo (${historialRecepciones.length + totalEliminadosMercancia})`,
                  },
                  { id: 'entradas', label: `Entradas (${historialRecepciones.length})` },
                  { id: 'eliminados', label: `Eliminados (${totalEliminadosMercancia})` },
                ].map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => {
                      setSubTabHistorico(sub.id);
                      setPaginaHist(1);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                      subTabHistorico === sub.id
                        ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                        : 'bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/10'
                    }`}
                  >
                    {sub.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                {subTabHistorico === 'entradas' && historialRecepciones.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setConfirmState({ type: 'clearHistory' })}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 cursor-pointer"
                  >
                    Archivar todo en Eliminados
                  </button>
                )}
                {subTabHistorico === 'eliminados' && totalEliminadosMercancia > 0 && (
                  <button
                    type="button"
                    onClick={() => setConfirmState({ type: 'clearDeleted' })}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 cursor-pointer"
                  >
                    Vaciar eliminados
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-col md:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  autoComplete="off"
                  value={busquedaHist}
                  onChange={(e) => {
                    setBusquedaHist(e.target.value);
                    setPaginaHist(1);
                  }}
                  placeholder="Buscar por proveedor, código de repuesto, descripción o motivo..."
                  className="input-field h-10 pl-10 pr-4 font-medium"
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
                      setFiltroFechaHist(f.id);
                      setPaginaHist(1);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                      filtroFechaHist === f.id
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

          {/* Lista escritorio (tabla) + tarjetas móvil */}
          <div className="surface-card overflow-hidden">
            {registrosHistPaginados.length === 0 ? (
              <div className="py-16 px-4 text-center text-sm text-slate-500 dark:text-slate-400">
                No hay registros en este filtro todavía.
              </div>
            ) : (
              <>
                <div className="hidden lg:block overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 dark:bg-[#090d16] border-b border-slate-200 dark:border-white/[0.08] text-[11px] font-semibold uppercase text-slate-500">
                      <tr>
                        <th className="py-3 px-4">Tipo</th>
                        <th className="py-3 px-4">Fecha</th>
                        <th className="py-3 px-4">Detalle / Proveedor / Repuesto</th>
                        <th className="py-3 px-3 text-center">Cant.</th>
                        <th className="py-3 px-4 text-right">Monto / Precio</th>
                        <th className="py-3 px-4 text-center">Acciones</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                      {registrosHistPaginados.map((reg) => {
                        const esProductoElim = reg.tipo_audit === 'producto_eliminado';
                        const esRecepElim = reg.tipo_audit === 'recepcion_eliminada';
                        return (
                          <tr
                            key={reg.audit_id}
                            className="hover:bg-slate-50/70 dark:hover:bg-white/[0.02]"
                          >
                            <td className="py-3 px-4 whitespace-nowrap">
                              {esProductoElim ? (
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300">
                                  Repuesto eliminado
                                </span>
                              ) : esRecepElim ? (
                                <div className="space-y-1">
                                  <span className="inline-block px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300">
                                    Entrada eliminada
                                  </span>
                                  {reg.stock_revertido && (
                                    <span className="block text-[10px] font-semibold text-slate-500">
                                      Stock revertido
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                                  Entrada activa
                                </span>
                              )}
                            </td>

                            <td className="py-3 px-4 font-mono whitespace-nowrap text-slate-600 dark:text-slate-300">
                              <div>{formatDate(reg.fechaHoraRegistro || reg.fecha || reg.eliminado_en)}</div>
                              {(esRecepElim || esProductoElim) && reg.eliminado_en && (
                                <div className="text-[11px] text-rose-600 dark:text-rose-400">
                                  Elim: {formatDate(reg.eliminado_en)}
                                </div>
                              )}
                            </td>

                            <td className="py-3 px-4">
                              {esProductoElim ? (
                                <div>
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="font-mono font-bold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/15 px-1.5 py-0.5 rounded">
                                      {reg.codigo_corto}
                                    </span>
                                    <span className="font-semibold text-slate-900 dark:text-white uppercase">
                                      {reg.descripcion}
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                    {reg.marca} · {reg.modelo_vehiculo} · {reg.motivo_eliminacion}
                                  </div>
                                </div>
                              ) : (
                                <div>
                                  <div className="font-semibold uppercase text-slate-900 dark:text-white">
                                    {reg.proveedor}
                                  </div>
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate max-w-md">
                                    {reg.total_renglones} producto(s)
                                    {reg.notas ? ` · ${reg.notas}` : ''}
                                  </div>
                                  {esRecepElim && reg.motivo_eliminacion && (
                                    <div className="text-[11px] text-amber-700 dark:text-amber-300 mt-0.5">
                                      Motivo: {reg.motivo_eliminacion}
                                    </div>
                                  )}
                                </div>
                              )}
                            </td>

                            <td className="py-3 px-3 text-center font-mono font-bold">
                              {esProductoElim ? (
                                <span className="text-slate-600 dark:text-slate-300">
                                  Stock: {reg.stock_al_eliminar}
                                </span>
                              ) : (
                                <span
                                  className={
                                    esRecepElim
                                      ? 'text-rose-600 dark:text-rose-400'
                                      : 'text-emerald-700 dark:text-emerald-400'
                                  }
                                >
                                  +{reg.total_piezas}
                                </span>
                              )}
                            </td>

                            <td className="py-3 px-4 text-right font-mono font-bold whitespace-nowrap">
                              {esProductoElim ? (
                                <div>
                                  <div className="text-slate-900 dark:text-white">
                                    {formatUSD(reg.precio_detal_usd || 0)}
                                  </div>
                                  <div className="text-[11px] font-normal text-slate-500">
                                    Costo: {formatUSD(reg.costo_usd || 0)}
                                  </div>
                                </div>
                              ) : (
                                formatUSD(reg.total_costo_usd || 0)
                              )}
                            </td>

                            <td className="py-3 px-4 text-center whitespace-nowrap">
                              {esProductoElim ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEliminadosProductos(removeDeletedProducto(reg.audit_id));
                                    mostrarToast('Registro de repuesto quitado del historial.', 'success');
                                  }}
                                  aria-label="Quitar del historial"
                                  title="Quitar registro"
                                  className="w-9 h-9 bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 rounded-xl inline-flex items-center justify-center cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              ) : esRecepElim ? (
                                <div className="flex items-center justify-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setRecepcionDetalleModal(reg)}
                                    className="px-2.5 py-1.5 btn-secondary text-xs inline-flex items-center gap-1"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                    <span>Ver</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => restaurarRecepcionEliminada(reg)}
                                    className="px-2.5 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                    <span>Restaurar</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEliminadosRecepciones(removeDeletedRecepcion(reg.audit_id));
                                      mostrarToast('Eliminado definitivo de la papelera.', 'success');
                                    }}
                                    aria-label="Borrar definitivo"
                                    className="w-9 h-9 bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 rounded-xl inline-flex items-center justify-center cursor-pointer"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              ) : (
                                <div className="flex items-center justify-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setRecepcionDetalleModal(reg)}
                                    className="px-2.5 py-1.5 btn-secondary text-xs inline-flex items-center gap-1"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                    <span>Detalle</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => solicitarEliminarRecepcion(reg)}
                                    aria-label="Eliminar recepción"
                                    title="Eliminar / Anular recepción"
                                    className="w-9 h-9 bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 rounded-xl inline-flex items-center justify-center cursor-pointer"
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

                {/* Cards Teléfono / Tablet */}
                <div className="lg:hidden p-3 grid grid-cols-1 md:grid-cols-2 gap-3">
                  {registrosHistPaginados.map((reg) => {
                    const esProductoElim = reg.tipo_audit === 'producto_eliminado';
                    const esRecepElim = reg.tipo_audit === 'recepcion_eliminada';
                    return (
                      <div key={reg.audit_id} className="surface-muted p-4 space-y-2.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                              esProductoElim
                                ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                : esRecepElim
                                  ? 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                  : 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            }`}
                          >
                            {esProductoElim
                              ? 'Repuesto eliminado'
                              : esRecepElim
                                ? 'Entrada eliminada'
                                : 'Entrada activa'}
                          </span>
                          <span className="text-[11px] font-mono text-slate-500">
                            {formatDate(reg.eliminado_en || reg.fechaHoraRegistro || reg.fecha)}
                          </span>
                        </div>

                        {esProductoElim ? (
                          <div>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-mono font-bold text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/15 px-1.5 py-0.5 rounded">
                                {reg.codigo_corto}
                              </span>
                              <span className="text-xs font-semibold text-slate-900 dark:text-white uppercase">
                                {reg.descripcion}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500 mt-1">
                              Stock al eliminar: {reg.stock_al_eliminar} · Venta:{' '}
                              {formatUSD(reg.precio_detal_usd || 0)}
                            </p>
                          </div>
                        ) : (
                          <div>
                            <p className="font-semibold text-sm uppercase text-slate-900 dark:text-white">
                              {reg.proveedor}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              {reg.total_renglones} producto(s) · +{reg.total_piezas} un. ·{' '}
                              <strong className="font-mono text-slate-900 dark:text-white">
                                {formatUSD(reg.total_costo_usd || 0)}
                              </strong>
                            </p>
                            {esRecepElim && reg.motivo_eliminacion && (
                              <p className="text-[11px] text-amber-700 dark:text-amber-300 mt-1">
                                Motivo: {reg.motivo_eliminacion}
                              </p>
                            )}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-end gap-1.5 pt-2 border-t border-slate-200/70 dark:border-white/[0.06]">
                          {esProductoElim ? (
                            <button
                              type="button"
                              onClick={() => {
                                setEliminadosProductos(removeDeletedProducto(reg.audit_id));
                                mostrarToast('Registro quitado.', 'success');
                              }}
                              className="px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs font-semibold cursor-pointer"
                            >
                              Quitar
                            </button>
                          ) : esRecepElim ? (
                            <>
                              <button
                                type="button"
                                onClick={() => setRecepcionDetalleModal(reg)}
                                className="px-3 py-1.5 btn-secondary text-xs"
                              >
                                Ver
                              </button>
                              <button
                                type="button"
                                onClick={() => restaurarRecepcionEliminada(reg)}
                                className="px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-xs font-semibold cursor-pointer"
                              >
                                Restaurar
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEliminadosRecepciones(removeDeletedRecepcion(reg.audit_id));
                                  mostrarToast('Eliminado definitivo.', 'success');
                                }}
                                className="px-2.5 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs font-semibold cursor-pointer"
                              >
                                Borrar
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => setRecepcionDetalleModal(reg)}
                                className="px-3 py-1.5 btn-secondary text-xs"
                              >
                                Ver detalle
                              </button>
                              <button
                                type="button"
                                onClick={() => solicitarEliminarRecepcion(reg)}
                                className="px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs font-semibold cursor-pointer"
                              >
                                Eliminar
                              </button>
                            </>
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
            paginaActual={paginaHist}
            totalPaginas={totalPaginasHist}
            totalItems={totalHistItems}
            itemsPorPagina={porPaginaHist}
            onChangePagina={setPaginaHist}
            onChangeItemsPorPagina={setPorPaginaHist}
            opcionesItemsPorPagina={[10, 25, 50]}
            etiquetaItem="registros"
          />
        </div>
      )}

      {vistaTab === 'nueva' ? (
        <>

      {/* Banner de éxito */}
      {notificacionExito && (
        <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/25 flex items-start justify-between gap-3 animate-fade-in">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div className="space-y-1 text-xs">
              <p className="font-heading font-bold text-sm text-emerald-800 dark:text-emerald-300">
                Recepción procesada con éxito
              </p>
              <p className="text-slate-700 dark:text-slate-300">
                Proveedor: <strong>{notificacionExito.proveedor}</strong> ·{' '}
                {notificacionExito.renglones} productos · +{notificacionExito.piezas} unidades · Total:{' '}
                <strong className="font-mono">{formatUSD(notificacionExito.totalUSD)}</strong>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setNotificacionExito(null)}
            aria-label="Cerrar aviso"
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Proveedor y Fecha */}
      <div className="surface-card p-4 sm:p-5 grid grid-cols-1 md:grid-cols-12 gap-4">
        <div className="md:col-span-8 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="input-proveedor-recepcion"
              className="text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              Proveedor
            </label>
            <span className="text-[11px] text-slate-400 dark:text-slate-500">
              Elige de la lista o escribe uno nuevo
            </span>
          </div>

          <SelectorProveedor
            inputId="input-proveedor-recepcion"
            value={proveedor}
            onChange={setProveedor}
            sugerencias={listaProveedores}
          />
        </div>

        <div className="md:col-span-4 space-y-1.5">
          <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
            Fecha de recepción
          </label>
          <div className="relative flex items-center">
            <Calendar className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
            <input
              type="date"
              value={fechaRecepcion}
              onChange={(e) => setFechaRecepcion(e.target.value)}
              className="input-field h-10 pl-9 pr-3 font-mono cursor-pointer"
            />
          </div>
        </div>
      </div>
        </>
      ) : (
        <div className="space-y-4">
          {/* KPIs Histórico */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="surface-card p-4 sm:p-5 flex items-center justify-between gap-3">
              <div>
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Entradas activas ({resumenHistKpi.totalUnidades} un.)
                </span>
                <div className="font-heading text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                  {historialRecepciones.length}
                </div>
              </div>
              <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
                <Boxes className="w-5 h-5" />
              </div>
            </div>

            <div className="surface-card p-4 sm:p-5 flex items-center justify-between gap-3 border-l-4 border-l-emerald-600">
              <div>
                <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  Inversión en compras (USD)
                </span>
                <div className="font-heading text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                  {formatUSD(resumenHistKpi.totalUsd)}
                </div>
              </div>
              <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <DollarSign className="w-5 h-5" />
              </div>
            </div>

            <div className="surface-card p-4 sm:p-5 flex items-center justify-between gap-3 border-l-4 border-l-rose-600">
              <div>
                <span className="text-xs font-semibold text-rose-700 dark:text-rose-400">
                  Eliminados / Anulados
                </span>
                <div className="font-heading text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                  {totalEliminadosMercancia}
                </div>
              </div>
              <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <Archive className="w-5 h-5" />
              </div>
            </div>
          </div>

          {/* Barra de subfiltros, búsqueda y fecha */}
          <div className="surface-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {[
                  {
                    id: 'todo',
                    label: `Todo (${historialRecepciones.length + totalEliminadosMercancia})`,
                  },
                  { id: 'entradas', label: `Entradas (${historialRecepciones.length})` },
                  { id: 'eliminados', label: `Eliminados (${totalEliminadosMercancia})` },
                ].map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => {
                      setSubTabHistorico(sub.id);
                      setPaginaHist(1);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                      subTabHistorico === sub.id
                        ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                        : 'bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/10'
                    }`}
                  >
                    {sub.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                {subTabHistorico === 'entradas' && historialRecepciones.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setConfirmState({ type: 'clearHistory' })}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 cursor-pointer"
                  >
                    Archivar todo en Eliminados
                  </button>
                )}
                {subTabHistorico === 'eliminados' && totalEliminadosMercancia > 0 && (
                  <button
                    type="button"
                    onClick={() => setConfirmState({ type: 'clearDeleted' })}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 cursor-pointer"
                  >
                    Vaciar eliminados
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-col md:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  autoComplete="off"
                  value={busquedaHist}
                  onChange={(e) => {
                    setBusquedaHist(e.target.value);
                    setPaginaHist(1);
                  }}
                  placeholder="Buscar por proveedor, código de repuesto, descripción o motivo..."
                  className="input-field h-10 pl-10 pr-4 font-medium"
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
                      setFiltroFechaHist(f.id);
                      setPaginaHist(1);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                      filtroFechaHist === f.id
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

          {/* Lista escritorio (tabla) + tarjetas móvil */}
          <div className="surface-card overflow-hidden">
            {registrosHistPaginados.length === 0 ? (
              <div className="py-16 px-4 text-center text-sm text-slate-500 dark:text-slate-400">
                No hay registros en este filtro todavía.
              </div>
            ) : (
              <>
                <div className="hidden lg:block overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 dark:bg-[#090d16] border-b border-slate-200 dark:border-white/[0.08] text-[11px] font-semibold uppercase text-slate-500">
                      <tr>
                        <th className="py-3 px-4">Tipo</th>
                        <th className="py-3 px-4">Fecha</th>
                        <th className="py-3 px-4">Detalle / Proveedor / Repuesto</th>
                        <th className="py-3 px-3 text-center">Cant.</th>
                        <th className="py-3 px-4 text-right">Monto / Precio</th>
                        <th className="py-3 px-4 text-center">Acciones</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                      {registrosHistPaginados.map((reg) => {
                        const esProductoElim = reg.tipo_audit === 'producto_eliminado';
                        const esRecepElim = reg.tipo_audit === 'recepcion_eliminada';
                        return (
                          <tr
                            key={reg.audit_id}
                            className="hover:bg-slate-50/70 dark:hover:bg-white/[0.02]"
                          >
                            <td className="py-3 px-4 whitespace-nowrap">
                              {esProductoElim ? (
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300">
                                  Repuesto eliminado
                                </span>
                              ) : esRecepElim ? (
                                <div className="space-y-1">
                                  <span className="inline-block px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300">
                                    Entrada eliminada
                                  </span>
                                  {reg.stock_revertido && (
                                    <span className="block text-[10px] font-semibold text-slate-500">
                                      Stock revertido
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                                  Entrada activa
                                </span>
                              )}
                            </td>

                            <td className="py-3 px-4 font-mono whitespace-nowrap text-slate-600 dark:text-slate-300">
                              <div>{formatDate(reg.fechaHoraRegistro || reg.fecha || reg.eliminado_en)}</div>
                              {(esRecepElim || esProductoElim) && reg.eliminado_en && (
                                <div className="text-[11px] text-rose-600 dark:text-rose-400">
                                  Elim: {formatDate(reg.eliminado_en)}
                                </div>
                              )}
                            </td>

                            <td className="py-3 px-4">
                              {esProductoElim ? (
                                <div>
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="font-mono font-bold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/15 px-1.5 py-0.5 rounded">
                                      {reg.codigo_corto}
                                    </span>
                                    <span className="font-semibold text-slate-900 dark:text-white uppercase">
                                      {reg.descripcion}
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                    {reg.marca} · {reg.modelo_vehiculo} · {reg.motivo_eliminacion}
                                  </div>
                                </div>
                              ) : (
                                <div>
                                  <div className="font-semibold uppercase text-slate-900 dark:text-white">
                                    {reg.proveedor}
                                  </div>
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate max-w-md">
                                    {reg.total_renglones} producto(s)
                                    {reg.notas ? ` · ${reg.notas}` : ''}
                                  </div>
                                  {esRecepElim && reg.motivo_eliminacion && (
                                    <div className="text-[11px] text-amber-700 dark:text-amber-300 mt-0.5">
                                      Motivo: {reg.motivo_eliminacion}
                                    </div>
                                  )}
                                </div>
                              )}
                            </td>

                            <td className="py-3 px-3 text-center font-mono font-bold">
                              {esProductoElim ? (
                                <span className="text-slate-600 dark:text-slate-300">
                                  Stock: {reg.stock_al_eliminar}
                                </span>
                              ) : (
                                <span
                                  className={
                                    esRecepElim
                                      ? 'text-rose-600 dark:text-rose-400'
                                      : 'text-emerald-700 dark:text-emerald-400'
                                  }
                                >
                                  +{reg.total_piezas}
                                </span>
                              )}
                            </td>

                            <td className="py-3 px-4 text-right font-mono font-bold whitespace-nowrap">
                              {esProductoElim ? (
                                <div>
                                  <div className="text-slate-900 dark:text-white">
                                    {formatUSD(reg.precio_detal_usd || 0)}
                                  </div>
                                  <div className="text-[11px] font-normal text-slate-500">
                                    Costo: {formatUSD(reg.costo_usd || 0)}
                                  </div>
                                </div>
                              ) : (
                                formatUSD(reg.total_costo_usd || 0)
                              )}
                            </td>

                            <td className="py-3 px-4 text-center whitespace-nowrap">
                              {esProductoElim ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEliminadosProductos(removeDeletedProducto(reg.audit_id));
                                    mostrarToast('Registro de repuesto quitado del historial.', 'success');
                                  }}
                                  aria-label="Quitar del historial"
                                  title="Quitar registro"
                                  className="w-9 h-9 bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 rounded-xl inline-flex items-center justify-center cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              ) : esRecepElim ? (
                                <div className="flex items-center justify-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setRecepcionDetalleModal(reg)}
                                    className="px-2.5 py-1.5 btn-secondary text-xs inline-flex items-center gap-1"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                    <span>Ver</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => restaurarRecepcionEliminada(reg)}
                                    className="px-2.5 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                    <span>Restaurar</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEliminadosRecepciones(removeDeletedRecepcion(reg.audit_id));
                                      mostrarToast('Eliminado definitivo de la papelera.', 'success');
                                    }}
                                    aria-label="Borrar definitivo"
                                    className="w-9 h-9 bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 rounded-xl inline-flex items-center justify-center cursor-pointer"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              ) : (
                                <div className="flex items-center justify-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setRecepcionDetalleModal(reg)}
                                    className="px-2.5 py-1.5 btn-secondary text-xs inline-flex items-center gap-1"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                    <span>Detalle</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => solicitarEliminarRecepcion(reg)}
                                    aria-label="Eliminar recepción"
                                    title="Eliminar / Anular recepción"
                                    className="w-9 h-9 bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 rounded-xl inline-flex items-center justify-center cursor-pointer"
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

                {/* Cards Teléfono / Tablet */}
                <div className="lg:hidden p-3 grid grid-cols-1 md:grid-cols-2 gap-3">
                  {registrosHistPaginados.map((reg) => {
                    const esProductoElim = reg.tipo_audit === 'producto_eliminado';
                    const esRecepElim = reg.tipo_audit === 'recepcion_eliminada';
                    return (
                      <div key={reg.audit_id} className="surface-muted p-4 space-y-2.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                              esProductoElim
                                ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                : esRecepElim
                                  ? 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                  : 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            }`}
                          >
                            {esProductoElim
                              ? 'Repuesto eliminado'
                              : esRecepElim
                                ? 'Entrada eliminada'
                                : 'Entrada activa'}
                          </span>
                          <span className="text-[11px] font-mono text-slate-500">
                            {formatDate(reg.eliminado_en || reg.fechaHoraRegistro || reg.fecha)}
                          </span>
                        </div>

                        {esProductoElim ? (
                          <div>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-mono font-bold text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/15 px-1.5 py-0.5 rounded">
                                {reg.codigo_corto}
                              </span>
                              <span className="text-xs font-semibold text-slate-900 dark:text-white uppercase">
                                {reg.descripcion}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500 mt-1">
                              Stock al eliminar: {reg.stock_al_eliminar} · Venta:{' '}
                              {formatUSD(reg.precio_detal_usd || 0)}
                            </p>
                          </div>
                        ) : (
                          <div>
                            <p className="font-semibold text-sm uppercase text-slate-900 dark:text-white">
                              {reg.proveedor}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              {reg.total_renglones} producto(s) · +{reg.total_piezas} un. ·{' '}
                              <strong className="font-mono text-slate-900 dark:text-white">
                                {formatUSD(reg.total_costo_usd || 0)}
                              </strong>
                            </p>
                            {esRecepElim && reg.motivo_eliminacion && (
                              <p className="text-[11px] text-amber-700 dark:text-amber-300 mt-1">
                                Motivo: {reg.motivo_eliminacion}
                              </p>
                            )}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-end gap-1.5 pt-2 border-t border-slate-200/70 dark:border-white/[0.06]">
                          {esProductoElim ? (
                            <button
                              type="button"
                              onClick={() => {
                                setEliminadosProductos(removeDeletedProducto(reg.audit_id));
                                mostrarToast('Registro quitado.', 'success');
                              }}
                              className="px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs font-semibold cursor-pointer"
                            >
                              Quitar
                            </button>
                          ) : esRecepElim ? (
                            <>
                              <button
                                type="button"
                                onClick={() => setRecepcionDetalleModal(reg)}
                                className="px-3 py-1.5 btn-secondary text-xs"
                              >
                                Ver
                              </button>
                              <button
                                type="button"
                                onClick={() => restaurarRecepcionEliminada(reg)}
                                className="px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-xs font-semibold cursor-pointer"
                              >
                                Restaurar
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEliminadosRecepciones(removeDeletedRecepcion(reg.audit_id));
                                  mostrarToast('Eliminado definitivo.', 'success');
                                }}
                                className="px-2.5 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs font-semibold cursor-pointer"
                              >
                                Borrar
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => setRecepcionDetalleModal(reg)}
                                className="px-3 py-1.5 btn-secondary text-xs"
                              >
                                Ver detalle
                              </button>
                              <button
                                type="button"
                                onClick={() => solicitarEliminarRecepcion(reg)}
                                className="px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs font-semibold cursor-pointer"
                              >
                                Eliminar
                              </button>
                            </>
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
            paginaActual={paginaHist}
            totalPaginas={totalPaginasHist}
            totalItems={totalHistItems}
            itemsPorPagina={porPaginaHist}
            onChangePagina={setPaginaHist}
            onChangeItemsPorPagina={setPorPaginaHist}
            opcionesItemsPorPagina={[10, 25, 50]}
            etiquetaItem="registros"
          />
        </div>
      )}

      {/* Desglose de productos */}
      <div className="surface-card overflow-visible">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200/80 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Boxes className="w-4 h-4 text-red-600 dark:text-red-400" />
            <div>
              <h3 className="font-heading font-bold text-sm text-slate-900 dark:text-white">
                Productos recibidos
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={() => abrirModalCrearExpress(null, '')}
            className="min-h-[34px] px-3 py-1.5 btn-secondary text-xs inline-flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
            <span>Crear nuevo repuesto</span>
          </button>
        </div>

        {/* Cabecera solo en sm+ */}
        <div className="hidden sm:grid grid-cols-12 gap-3 px-4 py-2.5 bg-slate-50 dark:bg-[#090d16] border-b border-slate-200 dark:border-white/[0.06] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          <div className="col-span-7">Producto</div>
          <div className="col-span-2 text-center">Cantidad</div>
          <div className="col-span-2 text-right">Costo unit. ($)</div>
          <div className="col-span-1 text-center">Acción</div>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
          {renglones.map((row) => (
            <FilaRenglon
              key={row.id}
              row={row}
              productos={productos}
              onActualizar={(campo, valor) => actualizarRenglon(row.id, campo, valor)}
              onSeleccionarProducto={(prod) => seleccionarProductoEnRenglon(row.id, prod)}
              onEliminar={() => eliminarRenglon(row.id)}
              onZoom={(prod) => setRepuestoZoom(prod)}
              onCrearNuevo={(texto) => abrirModalCrearExpress(row.id, texto)}
              abrirModalCrear={abrirModalCrear}
            />
          ))}
        </div>

        <div className="p-4">
          <button
            type="button"
            onClick={agregarRenglon}
            className="w-full py-3 px-4 rounded-xl border border-dashed border-slate-300 dark:border-white/20 hover:border-red-500 dark:hover:border-red-500 bg-slate-50/50 dark:bg-white/[0.02] hover:bg-red-50/40 dark:hover:bg-red-500/10 text-red-600 dark:text-red-400 text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <PlusCircle className="w-4 h-4" />
            <span>Agregar producto a la recepción</span>
          </button>
        </div>

        {totales.cantItems > 0 && (
          <div className="px-4 py-3 bg-slate-50 dark:bg-[#090d16] border-t border-slate-200/80 dark:border-white/[0.06] rounded-b-2xl flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-4 text-slate-600 dark:text-slate-400">
              <span>
                Renglones: <strong className="font-mono text-slate-900 dark:text-white">{totales.cantItems}</strong>
              </span>
              <span>
                Unidades a sumar:{' '}
                <strong className="font-mono text-emerald-700 dark:text-emerald-400">
                  +{totales.totalPiezas} un.
                </strong>
              </span>
            </div>
            <div className="flex items-center gap-2 font-mono">
              <span className="text-slate-500 dark:text-slate-400 font-sans">Total costo:</span>
              <span className="font-bold text-sm text-slate-900 dark:text-white">
                {formatUSD(totales.totalCostoUSD)}
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                ({formatVES(totales.totalCostoVES)})
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Notas y envío */}
      <div className="surface-card p-4 sm:p-5 space-y-4">
        <div className="space-y-1.5">
          <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            Notas operativas
          </label>
          <textarea
            rows={2}
            value={notasOperativas}
            onChange={(e) => setNotasOperativas(e.target.value)}
            placeholder="Observaciones de la carga, factura del proveedor, etc."
            className="input-field p-3 resize-none"
          />
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={solicitarFinalizarRecepcion}
            disabled={guardando || renglones.length === 0}
            className="w-full sm:w-auto min-h-[44px] px-6 btn-gradient-red text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2"
          >
            <FileText className="w-4 h-4" />
            <span>{guardando ? 'Procesando ingreso...' : 'Finalizar recepción masiva'}</span>
          </button>
        </div>
      </div>
        </>
      ) : (
        <div className="space-y-4">
          {/* KPIs Histórico */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="surface-card p-4 sm:p-5 flex items-center justify-between gap-3">
              <div>
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Entradas activas ({resumenHistKpi.totalUnidades} un.)
                </span>
                <div className="font-heading text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                  {historialRecepciones.length}
                </div>
              </div>
              <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
                <Boxes className="w-5 h-5" />
              </div>
            </div>

            <div className="surface-card p-4 sm:p-5 flex items-center justify-between gap-3 border-l-4 border-l-emerald-600">
              <div>
                <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  Inversión en compras (USD)
                </span>
                <div className="font-heading text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                  {formatUSD(resumenHistKpi.totalUsd)}
                </div>
              </div>
              <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <DollarSign className="w-5 h-5" />
              </div>
            </div>

            <div className="surface-card p-4 sm:p-5 flex items-center justify-between gap-3 border-l-4 border-l-rose-600">
              <div>
                <span className="text-xs font-semibold text-rose-700 dark:text-rose-400">
                  Eliminados / Anulados
                </span>
                <div className="font-heading text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                  {totalEliminadosMercancia}
                </div>
              </div>
              <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <Archive className="w-5 h-5" />
              </div>
            </div>
          </div>

          {/* Barra de subfiltros, búsqueda y fecha */}
          <div className="surface-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {[
                  {
                    id: 'todo',
                    label: `Todo (${historialRecepciones.length + totalEliminadosMercancia})`,
                  },
                  { id: 'entradas', label: `Entradas (${historialRecepciones.length})` },
                  { id: 'eliminados', label: `Eliminados (${totalEliminadosMercancia})` },
                ].map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => {
                      setSubTabHistorico(sub.id);
                      setPaginaHist(1);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                      subTabHistorico === sub.id
                        ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                        : 'bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/10'
                    }`}
                  >
                    {sub.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                {subTabHistorico === 'entradas' && historialRecepciones.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setConfirmState({ type: 'clearHistory' })}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 cursor-pointer"
                  >
                    Archivar todo en Eliminados
                  </button>
                )}
                {subTabHistorico === 'eliminados' && totalEliminadosMercancia > 0 && (
                  <button
                    type="button"
                    onClick={() => setConfirmState({ type: 'clearDeleted' })}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 cursor-pointer"
                  >
                    Vaciar eliminados
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-col md:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  autoComplete="off"
                  value={busquedaHist}
                  onChange={(e) => {
                    setBusquedaHist(e.target.value);
                    setPaginaHist(1);
                  }}
                  placeholder="Buscar por proveedor, código de repuesto, descripción o motivo..."
                  className="input-field h-10 pl-10 pr-4 font-medium"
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
                      setFiltroFechaHist(f.id);
                      setPaginaHist(1);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                      filtroFechaHist === f.id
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

          {/* Lista escritorio (tabla) + tarjetas móvil */}
          <div className="surface-card overflow-hidden">
            {registrosHistPaginados.length === 0 ? (
              <div className="py-16 px-4 text-center text-sm text-slate-500 dark:text-slate-400">
                No hay registros en este filtro todavía.
              </div>
            ) : (
              <>
                <div className="hidden lg:block overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 dark:bg-[#090d16] border-b border-slate-200 dark:border-white/[0.08] text-[11px] font-semibold uppercase text-slate-500">
                      <tr>
                        <th className="py-3 px-4">Tipo</th>
                        <th className="py-3 px-4">Fecha</th>
                        <th className="py-3 px-4">Detalle / Proveedor / Repuesto</th>
                        <th className="py-3 px-3 text-center">Cant.</th>
                        <th className="py-3 px-4 text-right">Monto / Precio</th>
                        <th className="py-3 px-4 text-center">Acciones</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                      {registrosHistPaginados.map((reg) => {
                        const esProductoElim = reg.tipo_audit === 'producto_eliminado';
                        const esRecepElim = reg.tipo_audit === 'recepcion_eliminada';
                        return (
                          <tr
                            key={reg.audit_id}
                            className="hover:bg-slate-50/70 dark:hover:bg-white/[0.02]"
                          >
                            <td className="py-3 px-4 whitespace-nowrap">
                              {esProductoElim ? (
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300">
                                  Repuesto eliminado
                                </span>
                              ) : esRecepElim ? (
                                <div className="space-y-1">
                                  <span className="inline-block px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300">
                                    Entrada eliminada
                                  </span>
                                  {reg.stock_revertido && (
                                    <span className="block text-[10px] font-semibold text-slate-500">
                                      Stock revertido
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                                  Entrada activa
                                </span>
                              )}
                            </td>

                            <td className="py-3 px-4 font-mono whitespace-nowrap text-slate-600 dark:text-slate-300">
                              <div>{formatDate(reg.fechaHoraRegistro || reg.fecha || reg.eliminado_en)}</div>
                              {(esRecepElim || esProductoElim) && reg.eliminado_en && (
                                <div className="text-[11px] text-rose-600 dark:text-rose-400">
                                  Elim: {formatDate(reg.eliminado_en)}
                                </div>
                              )}
                            </td>

                            <td className="py-3 px-4">
                              {esProductoElim ? (
                                <div>
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="font-mono font-bold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/15 px-1.5 py-0.5 rounded">
                                      {reg.codigo_corto}
                                    </span>
                                    <span className="font-semibold text-slate-900 dark:text-white uppercase">
                                      {reg.descripcion}
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                    {reg.marca} · {reg.modelo_vehiculo} · {reg.motivo_eliminacion}
                                  </div>
                                </div>
                              ) : (
                                <div>
                                  <div className="font-semibold uppercase text-slate-900 dark:text-white">
                                    {reg.proveedor}
                                  </div>
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate max-w-md">
                                    {reg.total_renglones} producto(s)
                                    {reg.notas ? ` · ${reg.notas}` : ''}
                                  </div>
                                  {esRecepElim && reg.motivo_eliminacion && (
                                    <div className="text-[11px] text-amber-700 dark:text-amber-300 mt-0.5">
                                      Motivo: {reg.motivo_eliminacion}
                                    </div>
                                  )}
                                </div>
                              )}
                            </td>

                            <td className="py-3 px-3 text-center font-mono font-bold">
                              {esProductoElim ? (
                                <span className="text-slate-600 dark:text-slate-300">
                                  Stock: {reg.stock_al_eliminar}
                                </span>
                              ) : (
                                <span
                                  className={
                                    esRecepElim
                                      ? 'text-rose-600 dark:text-rose-400'
                                      : 'text-emerald-700 dark:text-emerald-400'
                                  }
                                >
                                  +{reg.total_piezas}
                                </span>
                              )}
                            </td>

                            <td className="py-3 px-4 text-right font-mono font-bold whitespace-nowrap">
                              {esProductoElim ? (
                                <div>
                                  <div className="text-slate-900 dark:text-white">
                                    {formatUSD(reg.precio_detal_usd || 0)}
                                  </div>
                                  <div className="text-[11px] font-normal text-slate-500">
                                    Costo: {formatUSD(reg.costo_usd || 0)}
                                  </div>
                                </div>
                              ) : (
                                formatUSD(reg.total_costo_usd || 0)
                              )}
                            </td>

                            <td className="py-3 px-4 text-center whitespace-nowrap">
                              {esProductoElim ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEliminadosProductos(removeDeletedProducto(reg.audit_id));
                                    mostrarToast('Registro de repuesto quitado del historial.', 'success');
                                  }}
                                  aria-label="Quitar del historial"
                                  title="Quitar registro"
                                  className="w-9 h-9 bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 rounded-xl inline-flex items-center justify-center cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              ) : esRecepElim ? (
                                <div className="flex items-center justify-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setRecepcionDetalleModal(reg)}
                                    className="px-2.5 py-1.5 btn-secondary text-xs inline-flex items-center gap-1"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                    <span>Ver</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => restaurarRecepcionEliminada(reg)}
                                    className="px-2.5 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                    <span>Restaurar</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEliminadosRecepciones(removeDeletedRecepcion(reg.audit_id));
                                      mostrarToast('Eliminado definitivo de la papelera.', 'success');
                                    }}
                                    aria-label="Borrar definitivo"
                                    className="w-9 h-9 bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 rounded-xl inline-flex items-center justify-center cursor-pointer"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              ) : (
                                <div className="flex items-center justify-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setRecepcionDetalleModal(reg)}
                                    className="px-2.5 py-1.5 btn-secondary text-xs inline-flex items-center gap-1"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                    <span>Detalle</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => solicitarEliminarRecepcion(reg)}
                                    aria-label="Eliminar recepción"
                                    title="Eliminar / Anular recepción"
                                    className="w-9 h-9 bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 rounded-xl inline-flex items-center justify-center cursor-pointer"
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

                {/* Cards Teléfono / Tablet */}
                <div className="lg:hidden p-3 grid grid-cols-1 md:grid-cols-2 gap-3">
                  {registrosHistPaginados.map((reg) => {
                    const esProductoElim = reg.tipo_audit === 'producto_eliminado';
                    const esRecepElim = reg.tipo_audit === 'recepcion_eliminada';
                    return (
                      <div key={reg.audit_id} className="surface-muted p-4 space-y-2.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                              esProductoElim
                                ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                : esRecepElim
                                  ? 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                  : 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            }`}
                          >
                            {esProductoElim
                              ? 'Repuesto eliminado'
                              : esRecepElim
                                ? 'Entrada eliminada'
                                : 'Entrada activa'}
                          </span>
                          <span className="text-[11px] font-mono text-slate-500">
                            {formatDate(reg.eliminado_en || reg.fechaHoraRegistro || reg.fecha)}
                          </span>
                        </div>

                        {esProductoElim ? (
                          <div>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-mono font-bold text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/15 px-1.5 py-0.5 rounded">
                                {reg.codigo_corto}
                              </span>
                              <span className="text-xs font-semibold text-slate-900 dark:text-white uppercase">
                                {reg.descripcion}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500 mt-1">
                              Stock al eliminar: {reg.stock_al_eliminar} · Venta:{' '}
                              {formatUSD(reg.precio_detal_usd || 0)}
                            </p>
                          </div>
                        ) : (
                          <div>
                            <p className="font-semibold text-sm uppercase text-slate-900 dark:text-white">
                              {reg.proveedor}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              {reg.total_renglones} producto(s) · +{reg.total_piezas} un. ·{' '}
                              <strong className="font-mono text-slate-900 dark:text-white">
                                {formatUSD(reg.total_costo_usd || 0)}
                              </strong>
                            </p>
                            {esRecepElim && reg.motivo_eliminacion && (
                              <p className="text-[11px] text-amber-700 dark:text-amber-300 mt-1">
                                Motivo: {reg.motivo_eliminacion}
                              </p>
                            )}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-end gap-1.5 pt-2 border-t border-slate-200/70 dark:border-white/[0.06]">
                          {esProductoElim ? (
                            <button
                              type="button"
                              onClick={() => {
                                setEliminadosProductos(removeDeletedProducto(reg.audit_id));
                                mostrarToast('Registro quitado.', 'success');
                              }}
                              className="px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs font-semibold cursor-pointer"
                            >
                              Quitar
                            </button>
                          ) : esRecepElim ? (
                            <>
                              <button
                                type="button"
                                onClick={() => setRecepcionDetalleModal(reg)}
                                className="px-3 py-1.5 btn-secondary text-xs"
                              >
                                Ver
                              </button>
                              <button
                                type="button"
                                onClick={() => restaurarRecepcionEliminada(reg)}
                                className="px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-xs font-semibold cursor-pointer"
                              >
                                Restaurar
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEliminadosRecepciones(removeDeletedRecepcion(reg.audit_id));
                                  mostrarToast('Eliminado definitivo.', 'success');
                                }}
                                className="px-2.5 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs font-semibold cursor-pointer"
                              >
                                Borrar
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => setRecepcionDetalleModal(reg)}
                                className="px-3 py-1.5 btn-secondary text-xs"
                              >
                                Ver detalle
                              </button>
                              <button
                                type="button"
                                onClick={() => solicitarEliminarRecepcion(reg)}
                                className="px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs font-semibold cursor-pointer"
                              >
                                Eliminar
                              </button>
                            </>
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
            paginaActual={paginaHist}
            totalPaginas={totalPaginasHist}
            totalItems={totalHistItems}
            itemsPorPagina={porPaginaHist}
            onChangePagina={setPaginaHist}
            onChangeItemsPorPagina={setPorPaginaHist}
            opcionesItemsPorPagina={[10, 25, 50]}
            etiquetaItem="registros"
          />
        </div>
      )}

      {/* Confirmaciones */}
      <ConfirmModal
        open={confirmState?.type === 'reset'}
        title="¿Resetear el formulario?"
        description="Se limpiarán todos los renglones y datos ingresados en esta recepción."
        confirmLabel="Sí, resetear"
        cancelLabel="Cancelar"
        variant="warning"
        onConfirm={ejecutarResetear}
        onCancel={() => setConfirmState(null)}
      />

      <ConfirmModal
        open={confirmState?.type === 'clearHistory'}
        title="¿Archivar entradas en Eliminados?"
        description="Todas las recepciones activas se moverán a la pestaña Eliminados para mantener el registro."
        confirmLabel="Sí, archivar"
        cancelLabel="Cancelar"
        variant="danger"
        onConfirm={() => {
          const actualizados = recordBulkDeletedRecepciones(
            historialRecepciones,
            'Archivadas masivamente desde Histórico'
          );
          setEliminadosRecepciones(actualizados);
          setHistorialRecepciones([]);
          setConfirmState(null);
          mostrarToast('Recepciones movidas a Eliminados.', 'warning');
        }}
        onCancel={() => setConfirmState(null)}
      />

      <ConfirmModal
        open={confirmState?.type === 'clearDeleted'}
        title="¿Vaciar registros eliminados?"
        description="Se borrarán definitivamente las entradas anuladas y repuestos eliminados guardados localmente."
        confirmLabel="Vaciar eliminados"
        cancelLabel="Cancelar"
        variant="danger"
        onConfirm={() => {
          setEliminadosRecepciones(clearDeletedRecepciones());
          setEliminadosProductos(clearDeletedProductos());
          setConfirmState(null);
          mostrarToast('Historial de eliminados vaciado.', 'success');
        }}
        onCancel={() => setConfirmState(null)}
      />

      {/* Modal confirmar eliminación individual de recepción */}
      {recepcionAEliminar &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            {...getBackdropProps(() => !procesandoElimRec && setRecepcionAEliminar(null))}
            className="fixed inset-0 z-[10000] bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto animate-fade-in"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white dark:bg-[#0e1422] border border-slate-200 dark:border-white/10 rounded-2xl max-w-md w-full p-5 sm:p-6 shadow-2xl space-y-4 my-auto animate-scale-in"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-heading font-bold text-base text-slate-900 dark:text-white">
                    ¿Eliminar esta entrada?
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Se moverá al apartado <strong>Eliminados</strong> conservando todo su detalle.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => !procesandoElimRec && setRecepcionAEliminar(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="bg-slate-50 dark:bg-[#090d16] border border-slate-200/80 dark:border-white/[0.08] rounded-xl p-3.5 text-xs space-y-1">
                <div className="font-semibold uppercase text-slate-900 dark:text-white">
                  {recepcionAEliminar.proveedor}
                </div>
                <div className="text-slate-500 font-mono">
                  {recepcionAEliminar.fecha} · +{recepcionAEliminar.total_piezas} un. ·{' '}
                  {formatUSD(recepcionAEliminar.total_costo_usd || 0)}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Motivo (opcional)
                </label>
                <input
                  type="text"
                  autoComplete="off"
                  value={motivoEliminacionRec}
                  onChange={(e) => setMotivoEliminacionRec(e.target.value)}
                  placeholder="Ej. Recepción duplicada, error en factura..."
                  className="input-field h-10 px-3 text-xs"
                />
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-white/[0.02] cursor-pointer text-xs">
                <input
                  type="checkbox"
                  checked={revertirStockAlEliminar}
                  onChange={(e) => setRevertirStockAlEliminar(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-red-600 focus:ring-red-500"
                />
                <span className="text-slate-700 dark:text-slate-300 leading-relaxed">
                  También <strong>restar del inventario</strong> en Supabase las +{recepcionAEliminar.total_piezas}{' '}
                  unidades ingresadas en esta recepción.
                </span>
              </label>

              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setRecepcionAEliminar(null)}
                  disabled={procesandoElimRec}
                  className="min-h-[40px] px-4 btn-secondary text-xs"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={confirmarEliminarRecepcion}
                  disabled={procesandoElimRec}
                  className="min-h-[40px] px-5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-sm cursor-pointer disabled:opacity-50"
                >
                  {procesandoElimRec ? 'Procesando...' : 'Confirmar eliminación'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      <ConfirmModal
        open={confirmState?.type === 'submit'}
        title="Confirmar recepción masiva"
        description="Se sumará el stock recibido al inventario actual y se actualizarán los costos."
        details={[
          { label: 'Proveedor', value: (proveedor || 'PROVEEDOR GENERAL').trim() },
          { label: 'Fecha', value: fechaRecepcion },
          { label: 'Productos válidos', value: String(totales.cantItems) },
          { label: 'Unidades a sumar', value: `+${totales.totalPiezas} un.` },
          { label: 'Costo total', value: formatUSD(totales.totalCostoUSD) },
        ]}
        confirmLabel="Confirmar ingreso"
        cancelLabel="Revisar"
        variant="primary"
        loading={guardando}
        onConfirm={procesarRecepcionConfirmada}
        onCancel={() => setConfirmState(null)}
      />

      {/* Detalle de recepción */}
      {recepcionDetalleModal &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            {...getBackdropProps(() => setRecepcionDetalleModal(null))}
            className="fixed inset-0 z-[10000] bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto animate-fade-in"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white dark:bg-[#0e1422] border border-slate-200 dark:border-white/10 rounded-2xl max-w-3xl w-full p-5 shadow-2xl space-y-4 my-auto max-h-[90dvh] overflow-y-auto animate-scale-in"
            >
              <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-white/[0.08]">
                <div>
                  <h3 className="font-heading font-bold text-sm sm:text-base text-slate-900 dark:text-white">
                    Recepción: {recepcionDetalleModal.proveedor}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                    {recepcionDetalleModal.fecha} · Total:{' '}
                    {formatUSD(recepcionDetalleModal.total_costo_usd || 0)}
                    {recepcionDetalleModal.eliminado_en
                      ? ` · Eliminada: ${formatDate(recepcionDetalleModal.eliminado_en)}`
                      : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setRecepcionDetalleModal(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-lg cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {recepcionDetalleModal.motivo_eliminacion && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/25 text-xs text-amber-800 dark:text-amber-300">
                  <strong>Motivo:</strong> {recepcionDetalleModal.motivo_eliminacion}
                  {recepcionDetalleModal.stock_revertido ? ' (Stock revertido del inventario)' : ''}
                </div>
              )}

              <div className="max-h-72 overflow-x-auto overflow-y-auto rounded-xl border border-slate-200 dark:border-white/10">
                <table className="w-full min-w-[520px] text-left text-xs border-collapse">
                  <thead className="bg-slate-50 dark:bg-[#090d16] text-[11px] font-semibold uppercase text-slate-500 sticky top-0">
                    <tr>
                      <th className="py-2 px-3">Código</th>
                      <th className="py-2 px-3">Descripción</th>
                      <th className="py-2 px-2 text-center">Stock ant. → nuevo</th>
                      <th className="py-2 px-2 text-center">Cant.</th>
                      <th className="py-2 px-3 text-right">Costo unit.</th>
                      <th className="py-2 px-3 text-right">Subtotal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                    {(recepcionDetalleModal.items || []).map((it, idx) => (
                      <tr key={idx}>
                        <td className="py-2 px-3 font-mono font-bold text-red-600 dark:text-red-400">
                          {it.codigo_corto}
                        </td>
                        <td className="py-2 px-3 uppercase">{it.descripcion}</td>
                        <td className="py-2 px-2 text-center font-mono text-slate-500">
                          {it.stock_anterior ?? '—'} → {it.nuevo_stock ?? '—'}
                        </td>
                        <td className="py-2 px-2 text-center font-mono font-bold text-emerald-700 dark:text-emerald-400">
                          +{it.cantidad_recibida}
                        </td>
                        <td className="py-2 px-3 text-right font-mono">{formatUSD(it.costo_unitario)}</td>
                        <td className="py-2 px-3 text-right font-mono font-semibold">
                          {formatUSD(it.subtotal_usd || it.cantidad_recibida * it.costo_unitario)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Modal Creación Express */}
      {modalCrearExpress &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            {...getBackdropProps(() => setModalCrearExpress(null))}
            className="fixed inset-0 z-[10000] bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto animate-fade-in"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white dark:bg-[#0e1422] border border-slate-200 dark:border-white/10 rounded-2xl max-w-2xl w-full p-5 sm:p-6 shadow-2xl space-y-4 my-auto animate-scale-in"
            >
              <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-white/[0.08]">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-red-50 dark:bg-red-500/15 text-red-600 dark:text-red-400 flex items-center justify-center">
                    <Plus className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-heading font-bold text-sm sm:text-base text-slate-900 dark:text-white">
                      Registrar nuevo repuesto express
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Se guardará en el catálogo y se asignará a esta fila
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setModalCrearExpress(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-lg cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={guardarProductoExpress} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Código corto *
                    </label>
                    <input
                      type="text"
                      required
                      autoFocus
                      value={formNuevoProd.codigo_corto}
                      onChange={(e) =>
                        setFormNuevoProd((prev) => ({
                          ...prev,
                          codigo_corto: e.target.value.toUpperCase(),
                        }))
                      }
                      placeholder="Ej. MD-COR-24"
                      className="input-field h-10 px-3 font-mono font-bold uppercase"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Referencia OEM
                    </label>
                    <input
                      type="text"
                      value={formNuevoProd.referencia}
                      onChange={(e) =>
                        setFormNuevoProd((prev) => ({
                          ...prev,
                          referencia: e.target.value.toUpperCase(),
                        }))
                      }
                      placeholder="Ej. 04465-0K090"
                      className="input-field h-10 px-3 font-mono uppercase"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Descripción *
                    </label>
                    <input
                      type="text"
                      required
                      value={formNuevoProd.descripcion}
                      onChange={(e) =>
                        setFormNuevoProd((prev) => ({
                          ...prev,
                          descripcion: e.target.value.toUpperCase(),
                        }))
                      }
                      placeholder="Ej. PASTILLAS DE FRENO DELANTERAS CERÁMICA"
                      className="input-field h-10 px-3 font-semibold uppercase"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Marca
                    </label>
                    <input
                      type="text"
                      value={formNuevoProd.marca}
                      onChange={(e) =>
                        setFormNuevoProd((prev) => ({
                          ...prev,
                          marca: e.target.value.toUpperCase(),
                        }))
                      }
                      placeholder="Ej. BOSCH, 555, ATS..."
                      className="input-field h-10 px-3 uppercase"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Vehículo compatible
                    </label>
                    <input
                      type="text"
                      value={formNuevoProd.modelo_vehiculo}
                      onChange={(e) =>
                        setFormNuevoProd((prev) => ({ ...prev, modelo_vehiculo: e.target.value }))
                      }
                      placeholder="Ej. Toyota Corolla, Aveo..."
                      className="input-field h-10 px-3"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Línea / Sistema
                    </label>
                    <select
                      value={formNuevoProd.linea}
                      onChange={(e) =>
                        setFormNuevoProd((prev) => ({ ...prev, linea: e.target.value }))
                      }
                      className="input-field h-10 px-3 cursor-pointer"
                    >
                      {[
                        'Tren Delantero y Dirección',
                        'Frenos',
                        'Motor',
                        'Suspensión',
                        'Eléctrico y Encendido',
                        'Refrigeración',
                        'Tracción y Transmisión',
                        'General',
                      ].map((l) => (
                        <option key={l} value={l}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-emerald-700 dark:text-emerald-400 mb-1">
                      Costo compra ($ USD)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={formNuevoProd.costo_usd}
                      onChange={(e) => {
                        const c = parseFloat(e.target.value) || 0;
                        const m = parseFloat(formNuevoProd.margen) || 35;
                        const p = c > 0 ? Number((c * (1 + m / 100)).toFixed(2)) : '';
                        setFormNuevoProd((prev) => ({
                          ...prev,
                          costo_usd: e.target.value,
                          precio_detal_usd: p,
                        }));
                      }}
                      placeholder="0.00"
                      className="input-field h-10 px-3 font-mono font-bold"
                    />
                  </div>

                  <div className="sm:col-span-2 p-3.5 surface-muted space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Precio venta sugerido ($ USD)
                      </label>
                      <div className="flex items-center gap-1">
                        {[30, 35, 40, 50].map((mg) => (
                          <button
                            key={mg}
                            type="button"
                            onClick={() => {
                              const c = parseFloat(formNuevoProd.costo_usd) || 0;
                              const p = c > 0 ? Number((c * (1 + mg / 100)).toFixed(2)) : '';
                              setFormNuevoProd((prev) => ({
                                ...prev,
                                margen: String(mg),
                                precio_detal_usd: p,
                              }));
                            }}
                            className={`px-2 py-0.5 rounded-md font-mono text-[11px] font-semibold cursor-pointer ${
                              formNuevoProd.margen === String(mg)
                                ? 'bg-red-600 text-white'
                                : 'bg-slate-200 dark:bg-white/10 text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            +{mg}%
                          </button>
                        ))}
                      </div>
                    </div>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={formNuevoProd.precio_detal_usd}
                      onChange={(e) =>
                        setFormNuevoProd((prev) => ({ ...prev, precio_detal_usd: e.target.value }))
                      }
                      placeholder="0.00"
                      className="input-field h-10 px-3 font-mono font-bold"
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setModalCrearExpress(null)}
                    className="min-h-[40px] px-4 btn-secondary text-xs"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={guardandoNuevoProd}
                    className="min-h-[40px] px-5 btn-gradient-red text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Check className="w-4 h-4" />
                    <span>{guardandoNuevoProd ? 'Guardando...' : 'Guardar y agregar'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

      {repuestoZoom && (
        <ModalZoomRepuesto
          producto={repuestoZoom}
          onClose={() => setRepuestoZoom(null)}
          tasaBCV={tasaBCV}
        />
      )}
    </div>
  );
}

function FilaRenglon({
  row,
  productos,
  onActualizar,
  onSeleccionarProducto,
  onEliminar,
  onZoom,
  onCrearNuevo,
  abrirModalCrear,
}) {
  const [dropdownAbierto, setDropdownAbierto] = useState(false);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);

  const textoBusqueda = (row.busqueda || '').trim();
  const mostrarResultados = dropdownAbierto && textoBusqueda.length > 0;

  const { isMobile, menuPos } = useFloatingDropdown(mostrarResultados, triggerRef, menuRef, {
    maxDesired: 280,
    minWidthPx: 300,
  });

  useEffect(() => {
    function handleOutside(event) {
      if (triggerRef.current?.contains(event.target) || menuRef.current?.contains(event.target)) {
        return;
      }
      setDropdownAbierto(false);
    }
    document.addEventListener('pointerdown', handleOutside);
    return () => document.removeEventListener('pointerdown', handleOutside);
  }, []);

  const productosFiltrados = useMemo(() => {
    const q = textoBusqueda.toLowerCase();
    if (!q) return [];
    return productos
      .filter((p) => {
        const codigo = (p.codigo_corto || '').toLowerCase();
        const oem = (p.referencia || '').toLowerCase();
        const desc = (p.descripcion || '').toLowerCase();
        const marca = (p.marca_producto || p.marca || '').toLowerCase();
        const vehiculo = (p.modelo_vehiculo || '').toLowerCase();
        return (
          codigo.includes(q) ||
          oem.includes(q) ||
          desc.includes(q) ||
          marca.includes(q) ||
          vehiculo.includes(q)
        );
      })
      .slice(0, 20);
  }, [productos, textoBusqueda]);

  const foto = row.producto ? obtenerFotoRepuesto(row.producto) : null;

  const contenidoResultados = (
    <>
      <div className="px-3.5 py-2 bg-slate-50 dark:bg-[#090d16] text-[11px] font-semibold text-slate-500 flex items-center justify-between sticky top-0 z-10">
        <span>Resultados ({productosFiltrados.length})</span>
        <button
          type="button"
          onClick={() => setDropdownAbierto(false)}
          className="text-slate-500 hover:text-slate-800 dark:hover:text-white inline-flex items-center gap-1 cursor-pointer"
        >
          <X className="w-3 h-3" />
          <span>Ocultar</span>
        </button>
      </div>

      {productosFiltrados.length === 0 ? (
        <div className="p-4 text-center text-xs text-slate-500 space-y-2.5">
          <p>
            No se encontró «<strong>{row.busqueda}</strong>» en el catálogo.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => {
                setDropdownAbierto(false);
                onCrearNuevo?.(row.busqueda);
              }}
              className="px-3.5 py-2 btn-gradient-red text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>Registrar nuevo</span>
            </button>
            {typeof abrirModalCrear === 'function' && (
              <button
                type="button"
                onClick={() => {
                  setDropdownAbierto(false);
                  abrirModalCrear();
                }}
                className="text-xs font-semibold text-slate-500 hover:underline cursor-pointer"
              >
                Ficha completa
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          {productosFiltrados.map((p) => {
            const f = obtenerFotoRepuesto(p);
            const stock = parseInt(p.stock, 10) || 0;
            const costo = parseFloat(p.costo_usd) || 0;

            return (
              <div
                key={p.id}
                onClick={() => {
                  onSeleccionarProducto(p);
                  setDropdownAbierto(false);
                }}
                className="p-2.5 hover:bg-red-50/70 dark:hover:bg-white/[0.06] cursor-pointer transition-colors flex items-center justify-between gap-2.5 text-xs"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 overflow-hidden shrink-0 flex items-center justify-center p-0.5">
                    {f ? (
                      <img src={f} alt="" className="w-full h-full object-contain" />
                    ) : (
                      <Package className="w-4 h-4 text-slate-400" />
                    )}
                  </div>

                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-bold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/15 px-1.5 py-0.5 rounded text-[11px] tabular-nums">
                        {p.codigo_corto}
                      </span>
                      <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        {p.marca_producto || p.marca}
                      </span>
                    </div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100 uppercase truncate">
                      {p.descripcion}
                    </div>
                    {p.modelo_vehiculo && (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1 truncate">
                        <Car className="w-3 h-3 shrink-0" />
                        <span className="truncate">{p.modelo_vehiculo}</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="text-right shrink-0 space-y-0.5 tabular-nums">
                  <span
                    className={`text-[11px] font-semibold px-2 py-0.5 rounded-full block ${
                      stock > 0
                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                        : 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
                    }`}
                  >
                    Stock: {stock}
                  </span>
                  {costo > 0 && (
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                      ${costo.toFixed(2)}
                    </span>
                  )}
                </div>
              </div>
            );
          })}

          <div className="p-2.5 bg-slate-50 dark:bg-[#090d16] flex items-center justify-between gap-2 sticky bottom-0">
            <span className="text-[11px] text-slate-500">¿No es ninguno de estos?</span>
            <button
              type="button"
              onClick={() => {
                setDropdownAbierto(false);
                onCrearNuevo?.(row.busqueda);
              }}
              className="px-3 py-1.5 btn-gradient-red text-xs font-semibold inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Crear nuevo</span>
            </button>
          </div>
        </>
      )}
    </>
  );

  return (
    <div className="grid grid-cols-12 gap-3 px-4 py-3.5 items-center hover:bg-slate-50/50 dark:hover:bg-white/[0.02] transition-colors relative">
      {/* Producto */}
      <div className="col-span-12 sm:col-span-7 relative">
        {!row.producto ? (
          <div ref={triggerRef} className="relative scroll-mt-20">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              value={row.busqueda}
              onChange={(e) => {
                onActualizar('busqueda', e.target.value);
                setDropdownAbierto(true);
              }}
              onFocus={() => {
                if (textoBusqueda.length > 0) setDropdownAbierto(true);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  setDropdownAbierto(false);
                }
              }}
              placeholder="Escribe código, OEM o descripción para buscar..."
              className={`input-field h-10 pl-9 pr-8 ${
                mostrarResultados ? 'border-red-500 ring-2 ring-red-500/15' : ''
              }`}
              autoFocus
            />
            {row.busqueda && (
              <button
                type="button"
                onClick={() => {
                  onActualizar('busqueda', '');
                  setDropdownAbierto(false);
                }}
                aria-label="Limpiar búsqueda"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-white p-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}

            {mostrarResultados && isMobile && (
              <div
                ref={menuRef}
                className="mt-1.5 w-full max-h-52 overflow-y-auto bg-white dark:bg-[#0e1422] border border-slate-200 dark:border-white/15 rounded-xl shadow-lg divide-y divide-slate-100 dark:divide-white/[0.06]"
              >
                {contenidoResultados}
              </div>
            )}

            {mostrarResultados &&
              !isMobile &&
              menuPos &&
              typeof document !== 'undefined' &&
              createPortal(
                <div
                  ref={menuRef}
                  style={{
                    position: 'fixed',
                    left: `${menuPos.left}px`,
                    width: `${menuPos.width}px`,
                    maxHeight: `${menuPos.maxHeight}px`,
                    top: menuPos.top !== undefined ? `${menuPos.top}px` : undefined,
                    bottom: menuPos.bottom !== undefined ? `${menuPos.bottom}px` : undefined,
                    zIndex: 100000,
                  }}
                  className="overflow-y-auto bg-white dark:bg-[#0e1422] border border-slate-200 dark:border-white/15 rounded-xl shadow-2xl divide-y divide-slate-100 dark:divide-white/[0.06] animate-fade-in"
                >
                  {contenidoResultados}
                </div>,
                document.body
              )}
          </div>
        ) : (
          <div className="flex items-center gap-2.5 p-2 rounded-xl surface-muted">
            <button
              type="button"
              onClick={() => onZoom(row.producto)}
              className="w-10 h-10 rounded-lg bg-white dark:bg-[#0e1422] border border-slate-200 dark:border-white/10 overflow-hidden shrink-0 flex items-center justify-center cursor-pointer p-0.5"
              title="Ampliar foto"
            >
              {foto ? (
                <img src={foto} alt="" className="w-full h-full object-contain" />
              ) : (
                <Package className="w-4 h-4 text-slate-400" />
              )}
            </button>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="font-mono font-bold text-[11px] px-1.5 py-0.5 rounded bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300">
                  {row.producto.codigo_corto}
                </span>
                <span className="text-[11px] text-slate-500 font-mono">
                  Stock actual: {row.producto.stock ?? 0}
                </span>
              </div>
              <div className="font-semibold text-slate-900 dark:text-slate-100 uppercase text-xs truncate mt-0.5">
                {row.producto.descripcion}
              </div>
            </div>

            <button
              type="button"
              onClick={() => onActualizar('producto', null)}
              aria-label="Cambiar producto"
              className="p-1.5 text-slate-400 hover:text-slate-800 dark:hover:text-white rounded-lg cursor-pointer"
            >
              <Edit2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Cantidad */}
      <div className="col-span-5 sm:col-span-2 flex flex-col sm:items-center">
        <span className="sm:hidden text-[11px] font-semibold text-slate-500 mb-1">Cantidad</span>
        <input
          type="number"
          min="1"
          value={row.cantidad}
          onChange={(e) => onActualizar('cantidad', e.target.value)}
          className="input-field h-10 sm:w-24 px-2 text-center font-mono font-bold"
        />
      </div>

      {/* Costo unitario */}
      <div className="col-span-5 sm:col-span-2 flex flex-col sm:items-end">
        <span className="sm:hidden text-[11px] font-semibold text-slate-500 mb-1">Costo ($)</span>
        <div className="relative w-full sm:w-28">
          <span className="absolute left-2.5 top-1/2 -translate-y-1/2 font-mono text-xs text-slate-400">
            $
          </span>
          <input
            type="number"
            step="0.01"
            min="0"
            value={row.costo_unitario}
            onChange={(e) => onActualizar('costo_unitario', e.target.value)}
            placeholder="0.00"
            className="input-field h-10 pl-6 pr-2 text-right font-mono font-bold"
          />
        </div>
      </div>
        </>
      ) : (
        <div className="space-y-4">
          {/* KPIs Histórico */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="surface-card p-4 sm:p-5 flex items-center justify-between gap-3">
              <div>
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Entradas activas ({resumenHistKpi.totalUnidades} un.)
                </span>
                <div className="font-heading text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                  {historialRecepciones.length}
                </div>
              </div>
              <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
                <Boxes className="w-5 h-5" />
              </div>
            </div>

            <div className="surface-card p-4 sm:p-5 flex items-center justify-between gap-3 border-l-4 border-l-emerald-600">
              <div>
                <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  Inversión en compras (USD)
                </span>
                <div className="font-heading text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                  {formatUSD(resumenHistKpi.totalUsd)}
                </div>
              </div>
              <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <DollarSign className="w-5 h-5" />
              </div>
            </div>

            <div className="surface-card p-4 sm:p-5 flex items-center justify-between gap-3 border-l-4 border-l-rose-600">
              <div>
                <span className="text-xs font-semibold text-rose-700 dark:text-rose-400">
                  Eliminados / Anulados
                </span>
                <div className="font-heading text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                  {totalEliminadosMercancia}
                </div>
              </div>
              <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <Archive className="w-5 h-5" />
              </div>
            </div>
          </div>

          {/* Barra de subfiltros, búsqueda y fecha */}
          <div className="surface-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {[
                  {
                    id: 'todo',
                    label: `Todo (${historialRecepciones.length + totalEliminadosMercancia})`,
                  },
                  { id: 'entradas', label: `Entradas (${historialRecepciones.length})` },
                  { id: 'eliminados', label: `Eliminados (${totalEliminadosMercancia})` },
                ].map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => {
                      setSubTabHistorico(sub.id);
                      setPaginaHist(1);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                      subTabHistorico === sub.id
                        ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                        : 'bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/10'
                    }`}
                  >
                    {sub.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                {subTabHistorico === 'entradas' && historialRecepciones.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setConfirmState({ type: 'clearHistory' })}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 cursor-pointer"
                  >
                    Archivar todo en Eliminados
                  </button>
                )}
                {subTabHistorico === 'eliminados' && totalEliminadosMercancia > 0 && (
                  <button
                    type="button"
                    onClick={() => setConfirmState({ type: 'clearDeleted' })}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 cursor-pointer"
                  >
                    Vaciar eliminados
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-col md:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  autoComplete="off"
                  value={busquedaHist}
                  onChange={(e) => {
                    setBusquedaHist(e.target.value);
                    setPaginaHist(1);
                  }}
                  placeholder="Buscar por proveedor, código de repuesto, descripción o motivo..."
                  className="input-field h-10 pl-10 pr-4 font-medium"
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
                      setFiltroFechaHist(f.id);
                      setPaginaHist(1);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                      filtroFechaHist === f.id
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

          {/* Lista escritorio (tabla) + tarjetas móvil */}
          <div className="surface-card overflow-hidden">
            {registrosHistPaginados.length === 0 ? (
              <div className="py-16 px-4 text-center text-sm text-slate-500 dark:text-slate-400">
                No hay registros en este filtro todavía.
              </div>
            ) : (
              <>
                <div className="hidden lg:block overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 dark:bg-[#090d16] border-b border-slate-200 dark:border-white/[0.08] text-[11px] font-semibold uppercase text-slate-500">
                      <tr>
                        <th className="py-3 px-4">Tipo</th>
                        <th className="py-3 px-4">Fecha</th>
                        <th className="py-3 px-4">Detalle / Proveedor / Repuesto</th>
                        <th className="py-3 px-3 text-center">Cant.</th>
                        <th className="py-3 px-4 text-right">Monto / Precio</th>
                        <th className="py-3 px-4 text-center">Acciones</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                      {registrosHistPaginados.map((reg) => {
                        const esProductoElim = reg.tipo_audit === 'producto_eliminado';
                        const esRecepElim = reg.tipo_audit === 'recepcion_eliminada';
                        return (
                          <tr
                            key={reg.audit_id}
                            className="hover:bg-slate-50/70 dark:hover:bg-white/[0.02]"
                          >
                            <td className="py-3 px-4 whitespace-nowrap">
                              {esProductoElim ? (
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300">
                                  Repuesto eliminado
                                </span>
                              ) : esRecepElim ? (
                                <div className="space-y-1">
                                  <span className="inline-block px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300">
                                    Entrada eliminada
                                  </span>
                                  {reg.stock_revertido && (
                                    <span className="block text-[10px] font-semibold text-slate-500">
                                      Stock revertido
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                                  Entrada activa
                                </span>
                              )}
                            </td>

                            <td className="py-3 px-4 font-mono whitespace-nowrap text-slate-600 dark:text-slate-300">
                              <div>{formatDate(reg.fechaHoraRegistro || reg.fecha || reg.eliminado_en)}</div>
                              {(esRecepElim || esProductoElim) && reg.eliminado_en && (
                                <div className="text-[11px] text-rose-600 dark:text-rose-400">
                                  Elim: {formatDate(reg.eliminado_en)}
                                </div>
                              )}
                            </td>

                            <td className="py-3 px-4">
                              {esProductoElim ? (
                                <div>
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="font-mono font-bold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/15 px-1.5 py-0.5 rounded">
                                      {reg.codigo_corto}
                                    </span>
                                    <span className="font-semibold text-slate-900 dark:text-white uppercase">
                                      {reg.descripcion}
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                    {reg.marca} · {reg.modelo_vehiculo} · {reg.motivo_eliminacion}
                                  </div>
                                </div>
                              ) : (
                                <div>
                                  <div className="font-semibold uppercase text-slate-900 dark:text-white">
                                    {reg.proveedor}
                                  </div>
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate max-w-md">
                                    {reg.total_renglones} producto(s)
                                    {reg.notas ? ` · ${reg.notas}` : ''}
                                  </div>
                                  {esRecepElim && reg.motivo_eliminacion && (
                                    <div className="text-[11px] text-amber-700 dark:text-amber-300 mt-0.5">
                                      Motivo: {reg.motivo_eliminacion}
                                    </div>
                                  )}
                                </div>
                              )}
                            </td>

                            <td className="py-3 px-3 text-center font-mono font-bold">
                              {esProductoElim ? (
                                <span className="text-slate-600 dark:text-slate-300">
                                  Stock: {reg.stock_al_eliminar}
                                </span>
                              ) : (
                                <span
                                  className={
                                    esRecepElim
                                      ? 'text-rose-600 dark:text-rose-400'
                                      : 'text-emerald-700 dark:text-emerald-400'
                                  }
                                >
                                  +{reg.total_piezas}
                                </span>
                              )}
                            </td>

                            <td className="py-3 px-4 text-right font-mono font-bold whitespace-nowrap">
                              {esProductoElim ? (
                                <div>
                                  <div className="text-slate-900 dark:text-white">
                                    {formatUSD(reg.precio_detal_usd || 0)}
                                  </div>
                                  <div className="text-[11px] font-normal text-slate-500">
                                    Costo: {formatUSD(reg.costo_usd || 0)}
                                  </div>
                                </div>
                              ) : (
                                formatUSD(reg.total_costo_usd || 0)
                              )}
                            </td>

                            <td className="py-3 px-4 text-center whitespace-nowrap">
                              {esProductoElim ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEliminadosProductos(removeDeletedProducto(reg.audit_id));
                                    mostrarToast('Registro de repuesto quitado del historial.', 'success');
                                  }}
                                  aria-label="Quitar del historial"
                                  title="Quitar registro"
                                  className="w-9 h-9 bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 rounded-xl inline-flex items-center justify-center cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              ) : esRecepElim ? (
                                <div className="flex items-center justify-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setRecepcionDetalleModal(reg)}
                                    className="px-2.5 py-1.5 btn-secondary text-xs inline-flex items-center gap-1"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                    <span>Ver</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => restaurarRecepcionEliminada(reg)}
                                    className="px-2.5 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                    <span>Restaurar</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEliminadosRecepciones(removeDeletedRecepcion(reg.audit_id));
                                      mostrarToast('Eliminado definitivo de la papelera.', 'success');
                                    }}
                                    aria-label="Borrar definitivo"
                                    className="w-9 h-9 bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 rounded-xl inline-flex items-center justify-center cursor-pointer"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              ) : (
                                <div className="flex items-center justify-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setRecepcionDetalleModal(reg)}
                                    className="px-2.5 py-1.5 btn-secondary text-xs inline-flex items-center gap-1"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                    <span>Detalle</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => solicitarEliminarRecepcion(reg)}
                                    aria-label="Eliminar recepción"
                                    title="Eliminar / Anular recepción"
                                    className="w-9 h-9 bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 rounded-xl inline-flex items-center justify-center cursor-pointer"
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

                {/* Cards Teléfono / Tablet */}
                <div className="lg:hidden p-3 grid grid-cols-1 md:grid-cols-2 gap-3">
                  {registrosHistPaginados.map((reg) => {
                    const esProductoElim = reg.tipo_audit === 'producto_eliminado';
                    const esRecepElim = reg.tipo_audit === 'recepcion_eliminada';
                    return (
                      <div key={reg.audit_id} className="surface-muted p-4 space-y-2.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                              esProductoElim
                                ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                : esRecepElim
                                  ? 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                  : 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            }`}
                          >
                            {esProductoElim
                              ? 'Repuesto eliminado'
                              : esRecepElim
                                ? 'Entrada eliminada'
                                : 'Entrada activa'}
                          </span>
                          <span className="text-[11px] font-mono text-slate-500">
                            {formatDate(reg.eliminado_en || reg.fechaHoraRegistro || reg.fecha)}
                          </span>
                        </div>

                        {esProductoElim ? (
                          <div>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-mono font-bold text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/15 px-1.5 py-0.5 rounded">
                                {reg.codigo_corto}
                              </span>
                              <span className="text-xs font-semibold text-slate-900 dark:text-white uppercase">
                                {reg.descripcion}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500 mt-1">
                              Stock al eliminar: {reg.stock_al_eliminar} · Venta:{' '}
                              {formatUSD(reg.precio_detal_usd || 0)}
                            </p>
                          </div>
                        ) : (
                          <div>
                            <p className="font-semibold text-sm uppercase text-slate-900 dark:text-white">
                              {reg.proveedor}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              {reg.total_renglones} producto(s) · +{reg.total_piezas} un. ·{' '}
                              <strong className="font-mono text-slate-900 dark:text-white">
                                {formatUSD(reg.total_costo_usd || 0)}
                              </strong>
                            </p>
                            {esRecepElim && reg.motivo_eliminacion && (
                              <p className="text-[11px] text-amber-700 dark:text-amber-300 mt-1">
                                Motivo: {reg.motivo_eliminacion}
                              </p>
                            )}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-end gap-1.5 pt-2 border-t border-slate-200/70 dark:border-white/[0.06]">
                          {esProductoElim ? (
                            <button
                              type="button"
                              onClick={() => {
                                setEliminadosProductos(removeDeletedProducto(reg.audit_id));
                                mostrarToast('Registro quitado.', 'success');
                              }}
                              className="px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs font-semibold cursor-pointer"
                            >
                              Quitar
                            </button>
                          ) : esRecepElim ? (
                            <>
                              <button
                                type="button"
                                onClick={() => setRecepcionDetalleModal(reg)}
                                className="px-3 py-1.5 btn-secondary text-xs"
                              >
                                Ver
                              </button>
                              <button
                                type="button"
                                onClick={() => restaurarRecepcionEliminada(reg)}
                                className="px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-xs font-semibold cursor-pointer"
                              >
                                Restaurar
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEliminadosRecepciones(removeDeletedRecepcion(reg.audit_id));
                                  mostrarToast('Eliminado definitivo.', 'success');
                                }}
                                className="px-2.5 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs font-semibold cursor-pointer"
                              >
                                Borrar
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => setRecepcionDetalleModal(reg)}
                                className="px-3 py-1.5 btn-secondary text-xs"
                              >
                                Ver detalle
                              </button>
                              <button
                                type="button"
                                onClick={() => solicitarEliminarRecepcion(reg)}
                                className="px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs font-semibold cursor-pointer"
                              >
                                Eliminar
                              </button>
                            </>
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
            paginaActual={paginaHist}
            totalPaginas={totalPaginasHist}
            totalItems={totalHistItems}
            itemsPorPagina={porPaginaHist}
            onChangePagina={setPaginaHist}
            onChangeItemsPorPagina={setPorPaginaHist}
            opcionesItemsPorPagina={[10, 25, 50]}
            etiquetaItem="registros"
          />
        </div>
      )}

      {/* Eliminar */}
      <div className="col-span-2 sm:col-span-1 flex items-end sm:items-center justify-end sm:justify-center h-full">
        <button
          type="button"
          onClick={onEliminar}
          aria-label="Eliminar fila"
          className="w-9 h-9 flex items-center justify-center text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 rounded-xl transition-colors cursor-pointer"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

/**
 * Campo único para elegir un proveedor existente o escribir uno nuevo directamente sin cambiar de modo.
 */
function SelectorProveedor({ inputId, value, onChange, sugerencias = [] }) {
  const [abierto, setAbierto] = useState(false);
  const triggerRef = useRef(null);
  const inputRef = useRef(null);
  const menuRef = useRef(null);

  const coincidencias = useMemo(() => {
    const q = (value || '').trim().toLowerCase();
    if (!q) return sugerencias;
    return sugerencias.filter((s) => s.toLowerCase().includes(q));
  }, [value, sugerencias]);

  const { isMobile, menuPos } = useFloatingDropdown(abierto, triggerRef, menuRef, {
    maxDesired: 240,
  });

  useEffect(() => {
    function handleOutside(e) {
      if (triggerRef.current?.contains(e.target) || menuRef.current?.contains(e.target)) return;
      setAbierto(false);
    }
    document.addEventListener('pointerdown', handleOutside);
    return () => document.removeEventListener('pointerdown', handleOutside);
  }, []);

  const yaExisteExacto = sugerencias.some(
    (s) => s.toLowerCase() === (value || '').trim().toLowerCase()
  );

  const contenidoProveedores = (
    <>
      {isMobile && (
        <div className="flex items-center justify-between px-2 py-1 mb-1 border-b border-slate-100 dark:border-white/[0.06] text-[11px] text-slate-500">
          <span>Proveedores ({coincidencias.length})</span>
          <button
            type="button"
            onClick={() => setAbierto(false)}
            className="font-semibold text-red-600 dark:text-red-400 px-1.5 py-0.5 rounded cursor-pointer"
          >
            Ocultar
          </button>
        </div>
      )}

      {coincidencias.map((prov) => {
        const seleccionado = prov.toLowerCase() === (value || '').trim().toLowerCase();
        return (
          <button
            key={prov}
            type="button"
            onClick={() => {
              onChange(prov);
              setAbierto(false);
            }}
            className={`w-full text-left px-3 py-2 rounded-lg font-medium flex items-center justify-between gap-2 cursor-pointer transition-colors ${
              seleccionado
                ? 'bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300 font-semibold'
                : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06]'
            }`}
          >
            <span className="truncate">{prov}</span>
            {seleccionado && <Check className="w-3.5 h-3.5 text-red-600 shrink-0" />}
          </button>
        );
      })}

      {value.trim() && !yaExisteExacto && (
        <button
          type="button"
          onClick={() => setAbierto(false)}
          className="w-full text-left px-3 py-2 rounded-lg text-xs font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50/70 dark:bg-emerald-500/10 hover:bg-emerald-100 dark:hover:bg-emerald-500/20 flex items-center gap-1.5 cursor-pointer"
        >
          <Check className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">Usar proveedor: «{value.trim()}»</span>
        </button>
      )}
    </>
  );

  return (
    <div className="relative scroll-mt-20">
      <div ref={triggerRef} className="relative flex items-center">
        <Truck className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
        <input
          id={inputId}
          ref={inputRef}
          type="text"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="done"
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            setAbierto(true);
          }}
          onFocus={() => setAbierto(true)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              setAbierto(false);
            } else if (e.key === 'Enter' && abierto) {
              e.preventDefault();
              if (coincidencias.length === 1) {
                onChange(coincidencias[0]);
              }
              setAbierto(false);
            }
          }}
          placeholder="Buscar o escribir nombre del proveedor..."
          className={`input-field h-10 pl-9 pr-14 font-medium ${
            abierto ? 'border-red-500 ring-2 ring-red-500/15' : ''
          }`}
        />

        <div className="absolute right-1.5 flex items-center gap-0.5">
          {value && (
            <button
              type="button"
              onClick={() => {
                onChange('');
                setAbierto(true);
                inputRef.current?.focus();
              }}
              aria-label="Limpiar proveedor"
              className="p-1 text-slate-400 hover:text-red-500 rounded-md transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setAbierto((prev) => !prev);
              if (!abierto) inputRef.current?.focus();
            }}
            aria-label={abierto ? 'Cerrar lista de proveedores' : 'Ver proveedores'}
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white transition-colors cursor-pointer"
          >
            <ChevronDown
              className={`w-4 h-4 transition-transform duration-150 ${
                abierto ? 'rotate-180 text-red-500' : ''
              }`}
            />
          </button>
        </div>
      </div>
        </>
      ) : (
        <div className="space-y-4">
          {/* KPIs Histórico */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="surface-card p-4 sm:p-5 flex items-center justify-between gap-3">
              <div>
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Entradas activas ({resumenHistKpi.totalUnidades} un.)
                </span>
                <div className="font-heading text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                  {historialRecepciones.length}
                </div>
              </div>
              <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
                <Boxes className="w-5 h-5" />
              </div>
            </div>

            <div className="surface-card p-4 sm:p-5 flex items-center justify-between gap-3 border-l-4 border-l-emerald-600">
              <div>
                <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  Inversión en compras (USD)
                </span>
                <div className="font-heading text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                  {formatUSD(resumenHistKpi.totalUsd)}
                </div>
              </div>
              <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <DollarSign className="w-5 h-5" />
              </div>
            </div>

            <div className="surface-card p-4 sm:p-5 flex items-center justify-between gap-3 border-l-4 border-l-rose-600">
              <div>
                <span className="text-xs font-semibold text-rose-700 dark:text-rose-400">
                  Eliminados / Anulados
                </span>
                <div className="font-heading text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                  {totalEliminadosMercancia}
                </div>
              </div>
              <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <Archive className="w-5 h-5" />
              </div>
            </div>
          </div>

          {/* Barra de subfiltros, búsqueda y fecha */}
          <div className="surface-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {[
                  {
                    id: 'todo',
                    label: `Todo (${historialRecepciones.length + totalEliminadosMercancia})`,
                  },
                  { id: 'entradas', label: `Entradas (${historialRecepciones.length})` },
                  { id: 'eliminados', label: `Eliminados (${totalEliminadosMercancia})` },
                ].map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => {
                      setSubTabHistorico(sub.id);
                      setPaginaHist(1);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                      subTabHistorico === sub.id
                        ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                        : 'bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/10'
                    }`}
                  >
                    {sub.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                {subTabHistorico === 'entradas' && historialRecepciones.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setConfirmState({ type: 'clearHistory' })}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 cursor-pointer"
                  >
                    Archivar todo en Eliminados
                  </button>
                )}
                {subTabHistorico === 'eliminados' && totalEliminadosMercancia > 0 && (
                  <button
                    type="button"
                    onClick={() => setConfirmState({ type: 'clearDeleted' })}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 cursor-pointer"
                  >
                    Vaciar eliminados
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-col md:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  autoComplete="off"
                  value={busquedaHist}
                  onChange={(e) => {
                    setBusquedaHist(e.target.value);
                    setPaginaHist(1);
                  }}
                  placeholder="Buscar por proveedor, código de repuesto, descripción o motivo..."
                  className="input-field h-10 pl-10 pr-4 font-medium"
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
                      setFiltroFechaHist(f.id);
                      setPaginaHist(1);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                      filtroFechaHist === f.id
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

          {/* Lista escritorio (tabla) + tarjetas móvil */}
          <div className="surface-card overflow-hidden">
            {registrosHistPaginados.length === 0 ? (
              <div className="py-16 px-4 text-center text-sm text-slate-500 dark:text-slate-400">
                No hay registros en este filtro todavía.
              </div>
            ) : (
              <>
                <div className="hidden lg:block overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 dark:bg-[#090d16] border-b border-slate-200 dark:border-white/[0.08] text-[11px] font-semibold uppercase text-slate-500">
                      <tr>
                        <th className="py-3 px-4">Tipo</th>
                        <th className="py-3 px-4">Fecha</th>
                        <th className="py-3 px-4">Detalle / Proveedor / Repuesto</th>
                        <th className="py-3 px-3 text-center">Cant.</th>
                        <th className="py-3 px-4 text-right">Monto / Precio</th>
                        <th className="py-3 px-4 text-center">Acciones</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                      {registrosHistPaginados.map((reg) => {
                        const esProductoElim = reg.tipo_audit === 'producto_eliminado';
                        const esRecepElim = reg.tipo_audit === 'recepcion_eliminada';
                        return (
                          <tr
                            key={reg.audit_id}
                            className="hover:bg-slate-50/70 dark:hover:bg-white/[0.02]"
                          >
                            <td className="py-3 px-4 whitespace-nowrap">
                              {esProductoElim ? (
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300">
                                  Repuesto eliminado
                                </span>
                              ) : esRecepElim ? (
                                <div className="space-y-1">
                                  <span className="inline-block px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300">
                                    Entrada eliminada
                                  </span>
                                  {reg.stock_revertido && (
                                    <span className="block text-[10px] font-semibold text-slate-500">
                                      Stock revertido
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                                  Entrada activa
                                </span>
                              )}
                            </td>

                            <td className="py-3 px-4 font-mono whitespace-nowrap text-slate-600 dark:text-slate-300">
                              <div>{formatDate(reg.fechaHoraRegistro || reg.fecha || reg.eliminado_en)}</div>
                              {(esRecepElim || esProductoElim) && reg.eliminado_en && (
                                <div className="text-[11px] text-rose-600 dark:text-rose-400">
                                  Elim: {formatDate(reg.eliminado_en)}
                                </div>
                              )}
                            </td>

                            <td className="py-3 px-4">
                              {esProductoElim ? (
                                <div>
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="font-mono font-bold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/15 px-1.5 py-0.5 rounded">
                                      {reg.codigo_corto}
                                    </span>
                                    <span className="font-semibold text-slate-900 dark:text-white uppercase">
                                      {reg.descripcion}
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                    {reg.marca} · {reg.modelo_vehiculo} · {reg.motivo_eliminacion}
                                  </div>
                                </div>
                              ) : (
                                <div>
                                  <div className="font-semibold uppercase text-slate-900 dark:text-white">
                                    {reg.proveedor}
                                  </div>
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate max-w-md">
                                    {reg.total_renglones} producto(s)
                                    {reg.notas ? ` · ${reg.notas}` : ''}
                                  </div>
                                  {esRecepElim && reg.motivo_eliminacion && (
                                    <div className="text-[11px] text-amber-700 dark:text-amber-300 mt-0.5">
                                      Motivo: {reg.motivo_eliminacion}
                                    </div>
                                  )}
                                </div>
                              )}
                            </td>

                            <td className="py-3 px-3 text-center font-mono font-bold">
                              {esProductoElim ? (
                                <span className="text-slate-600 dark:text-slate-300">
                                  Stock: {reg.stock_al_eliminar}
                                </span>
                              ) : (
                                <span
                                  className={
                                    esRecepElim
                                      ? 'text-rose-600 dark:text-rose-400'
                                      : 'text-emerald-700 dark:text-emerald-400'
                                  }
                                >
                                  +{reg.total_piezas}
                                </span>
                              )}
                            </td>

                            <td className="py-3 px-4 text-right font-mono font-bold whitespace-nowrap">
                              {esProductoElim ? (
                                <div>
                                  <div className="text-slate-900 dark:text-white">
                                    {formatUSD(reg.precio_detal_usd || 0)}
                                  </div>
                                  <div className="text-[11px] font-normal text-slate-500">
                                    Costo: {formatUSD(reg.costo_usd || 0)}
                                  </div>
                                </div>
                              ) : (
                                formatUSD(reg.total_costo_usd || 0)
                              )}
                            </td>

                            <td className="py-3 px-4 text-center whitespace-nowrap">
                              {esProductoElim ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEliminadosProductos(removeDeletedProducto(reg.audit_id));
                                    mostrarToast('Registro de repuesto quitado del historial.', 'success');
                                  }}
                                  aria-label="Quitar del historial"
                                  title="Quitar registro"
                                  className="w-9 h-9 bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 rounded-xl inline-flex items-center justify-center cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              ) : esRecepElim ? (
                                <div className="flex items-center justify-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setRecepcionDetalleModal(reg)}
                                    className="px-2.5 py-1.5 btn-secondary text-xs inline-flex items-center gap-1"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                    <span>Ver</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => restaurarRecepcionEliminada(reg)}
                                    className="px-2.5 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                    <span>Restaurar</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEliminadosRecepciones(removeDeletedRecepcion(reg.audit_id));
                                      mostrarToast('Eliminado definitivo de la papelera.', 'success');
                                    }}
                                    aria-label="Borrar definitivo"
                                    className="w-9 h-9 bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 rounded-xl inline-flex items-center justify-center cursor-pointer"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              ) : (
                                <div className="flex items-center justify-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setRecepcionDetalleModal(reg)}
                                    className="px-2.5 py-1.5 btn-secondary text-xs inline-flex items-center gap-1"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                    <span>Detalle</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => solicitarEliminarRecepcion(reg)}
                                    aria-label="Eliminar recepción"
                                    title="Eliminar / Anular recepción"
                                    className="w-9 h-9 bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 rounded-xl inline-flex items-center justify-center cursor-pointer"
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

                {/* Cards Teléfono / Tablet */}
                <div className="lg:hidden p-3 grid grid-cols-1 md:grid-cols-2 gap-3">
                  {registrosHistPaginados.map((reg) => {
                    const esProductoElim = reg.tipo_audit === 'producto_eliminado';
                    const esRecepElim = reg.tipo_audit === 'recepcion_eliminada';
                    return (
                      <div key={reg.audit_id} className="surface-muted p-4 space-y-2.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                              esProductoElim
                                ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                : esRecepElim
                                  ? 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                  : 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            }`}
                          >
                            {esProductoElim
                              ? 'Repuesto eliminado'
                              : esRecepElim
                                ? 'Entrada eliminada'
                                : 'Entrada activa'}
                          </span>
                          <span className="text-[11px] font-mono text-slate-500">
                            {formatDate(reg.eliminado_en || reg.fechaHoraRegistro || reg.fecha)}
                          </span>
                        </div>

                        {esProductoElim ? (
                          <div>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-mono font-bold text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/15 px-1.5 py-0.5 rounded">
                                {reg.codigo_corto}
                              </span>
                              <span className="text-xs font-semibold text-slate-900 dark:text-white uppercase">
                                {reg.descripcion}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500 mt-1">
                              Stock al eliminar: {reg.stock_al_eliminar} · Venta:{' '}
                              {formatUSD(reg.precio_detal_usd || 0)}
                            </p>
                          </div>
                        ) : (
                          <div>
                            <p className="font-semibold text-sm uppercase text-slate-900 dark:text-white">
                              {reg.proveedor}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              {reg.total_renglones} producto(s) · +{reg.total_piezas} un. ·{' '}
                              <strong className="font-mono text-slate-900 dark:text-white">
                                {formatUSD(reg.total_costo_usd || 0)}
                              </strong>
                            </p>
                            {esRecepElim && reg.motivo_eliminacion && (
                              <p className="text-[11px] text-amber-700 dark:text-amber-300 mt-1">
                                Motivo: {reg.motivo_eliminacion}
                              </p>
                            )}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-end gap-1.5 pt-2 border-t border-slate-200/70 dark:border-white/[0.06]">
                          {esProductoElim ? (
                            <button
                              type="button"
                              onClick={() => {
                                setEliminadosProductos(removeDeletedProducto(reg.audit_id));
                                mostrarToast('Registro quitado.', 'success');
                              }}
                              className="px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs font-semibold cursor-pointer"
                            >
                              Quitar
                            </button>
                          ) : esRecepElim ? (
                            <>
                              <button
                                type="button"
                                onClick={() => setRecepcionDetalleModal(reg)}
                                className="px-3 py-1.5 btn-secondary text-xs"
                              >
                                Ver
                              </button>
                              <button
                                type="button"
                                onClick={() => restaurarRecepcionEliminada(reg)}
                                className="px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-xs font-semibold cursor-pointer"
                              >
                                Restaurar
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEliminadosRecepciones(removeDeletedRecepcion(reg.audit_id));
                                  mostrarToast('Eliminado definitivo.', 'success');
                                }}
                                className="px-2.5 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs font-semibold cursor-pointer"
                              >
                                Borrar
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => setRecepcionDetalleModal(reg)}
                                className="px-3 py-1.5 btn-secondary text-xs"
                              >
                                Ver detalle
                              </button>
                              <button
                                type="button"
                                onClick={() => solicitarEliminarRecepcion(reg)}
                                className="px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs font-semibold cursor-pointer"
                              >
                                Eliminar
                              </button>
                            </>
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
            paginaActual={paginaHist}
            totalPaginas={totalPaginasHist}
            totalItems={totalHistItems}
            itemsPorPagina={porPaginaHist}
            onChangePagina={setPaginaHist}
            onChangeItemsPorPagina={setPorPaginaHist}
            opcionesItemsPorPagina={[10, 25, 50]}
            etiquetaItem="registros"
          />
        </div>
      )}

      {abierto && isMobile && (
        <div
          ref={menuRef}
          className="mt-1.5 w-full max-h-40 overflow-y-auto bg-white dark:bg-[#0e1422] border border-slate-200 dark:border-white/15 rounded-xl shadow-lg p-1.5 text-xs space-y-0.5"
        >
          {contenidoProveedores}
        </div>
      )}

      {abierto &&
        !isMobile &&
        menuPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            style={{
              position: 'fixed',
              left: `${menuPos.left}px`,
              width: `${menuPos.width}px`,
              maxHeight: `${menuPos.maxHeight}px`,
              top: menuPos.top !== undefined ? `${menuPos.top}px` : undefined,
              bottom: menuPos.bottom !== undefined ? `${menuPos.bottom}px` : undefined,
              zIndex: 100000,
            }}
            className="overflow-y-auto bg-white dark:bg-[#0e1422] border border-slate-200 dark:border-white/15 rounded-xl shadow-2xl p-1.5 text-xs space-y-0.5 animate-fade-in"
          >
            {contenidoProveedores}
          </div>,
          document.body
        )}
    </div>
  );
}
