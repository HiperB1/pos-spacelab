import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { getAllFacturas, getFacturaById, createFactura, getSiguienteNumero, anularFactura, getConfiguracion } from '../lib/facturas';
import { getProdutos, getCombos, getClientes, getFaltantesStock, updateFacturaVenndelo, desvincularPedidoVenndelo, anularFactura as anularFacturaDB, enTransaccion, reservarEspacio, liberarReserva } from '../lib/database';
import { gerarPDFFactura, gerarPDFGuia } from '../lib/pdf';
import { getCiudades, createOrder, createShipment, generateLabel, getOrder, cancelOrder, distribuirDescuento, saldoContraEntrega, reconciliarMontosFactura, type CreateOrderResult, type OrderItemInput } from '../lib/venndelo';
import { cotizarEnvioSimple, type ItemEnvio } from '../lib/envio';
import { esErrorAmbiguoCreacion, SOLUCION_ERROR_AMBIGUO } from '../lib/venndeloPedidoErrores';
import { pesoCombo } from '../lib/pesoMedidas';
import { fechaLocalISO, formatearFecha } from '../lib/fechas';
import { validarMontosFactura } from '../lib/facturaValidacion';
import { debeSugerirAnticipo, aplicarSugerenciaAnticipo, anticipoTrasCotizar } from '../lib/anticipoSugerencia';
import type { Faltante } from '../lib/existencias';
import type { CiudadVenndelo } from '../lib/venndelo';
import { exportToExcel, exportToCSV } from '../lib/export';
import { DataTable, DataTableColumn } from '../components/ui/DataTable';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';
import { Input } from '../components/ui/Input';
import { Select } from '../components/ui/Select';
import { Badge } from '../components/ui/Badge';
import { toast } from 'sonner';
import { useNavigation } from '../context/NavigationContext';
import { openUrl, openPath } from '@tauri-apps/plugin-opener';
import { invoke } from '@tauri-apps/api/core';
import {
  ReceiptText,
  Plus,
  FileSpreadsheet,
  FileText,
  Ban,
  X,
  Search,
  Truck,
  Package,
  PackagePlus,
  Eye,
  ExternalLink,
  RefreshCw
} from 'lucide-react';

interface Factura {
  id: string;
  numero: string;
  fecha: string;
  cliente_id: string;
  cliente_nome: string;
  cliente_nit: string;
  subtotal: number;
  iva: number;
  descuento?: number;
  costo_envio?: number;
  total: number;
  estado: string;
  notas?: string;
  tipo_pedido?: string;
  venndelo_order_id?: string;
  venndelo_tracking?: string;
  venndelo_label_url?: string;
  venndelo_label_local_path?: string;
  venndelo_pin?: string;
  venndelo_status?: string;
  cliente_apellido?: string;
  cliente_direccion?: string;
  payment_method_code?: string;
}


function interpretarErrorVenndelo(errMsg: string): { causa: string; solucion: string } {
  const msg = errMsg.toLowerCase();

  if (msg.includes('ciudad origen') && msg.includes('suspendida')) {
    return {
      causa: 'Venndelo suspendió temporalmente los envíos desde tu ciudad origen.',
      solucion: 'Espera a que Venndelo reactive la ciudad o crea el pedido manualmente desde su panel. Cuando se resuelva, usa "Crear pedido" en el historial.'
    };
  }
  if (msg.includes('ciudad origen')) {
    return {
      causa: 'No hay una ciudad origen configurada, o su código DANE no es válido. Venndelo necesita saber desde qué ciudad se despacha.',
      solucion: 'Ve a Configuración → Integración Venndelo e ingresa el código DANE de la ciudad origen (5 u 8 dígitos, ej. 11001 para Bogotá). Luego usa "Crear pedido" en el historial.'
    };
  }
  if (msg.includes('ciudad de destino') && (msg.includes('inactiva') || msg.includes('suspendid') || msg.includes('fuera de servicio'))) {
    return {
      causa: 'Venndelo suspendió temporalmente los envíos hacia la ciudad de destino.',
      solucion: 'Consulta con el cliente otra dirección de entrega o espera a que Venndelo reactive la ciudad; luego usa "Crear pedido" en el historial.'
    };
  }
  if (msg.includes('no se pudo encontrar una ciudad') || msg.includes('ciudad de recogida no encontrada')) {
    return {
      causa: 'Venndelo no reconoce el código DANE de la ciudad de origen o de destino.',
      solucion: 'Revisa la ciudad origen en Configuración → Integración Venndelo y la ciudad de destino de la factura. Luego usa "Crear pedido" en el historial.'
    };
  }
  if (msg.includes('variation_id')) {
    return {
      causa: 'Un producto del catálogo de Venndelo se envió sin su variante.',
      solucion: 'Sincroniza los productos con Venndelo (Inventario) y vuelve a intentarlo con "Crear pedido".'
    };
  }
  if (msg.includes('tarifa de transporte no localizada') || (msg.includes('422') && msg.includes('transport'))) {
    return {
      causa: 'El transportador no tiene cobertura en la ciudad de destino, o el método "Contra Entrega" no está disponible para esa ruta.',
      solucion: 'Selecciona una ciudad principal o capital de departamento. Si el destino es correcto, intenta con el método de pago "Ya Pagado".'
    };
  }
  if (msg.includes('422')) {
    return {
      causa: 'Venndelo rechazó el pedido porque algún dato no es válido para esa ruta o producto.',
      solucion: 'Revisa la ciudad de destino, el método de pago y las dimensiones del producto.'
    };
  }
  if (msg.includes('invalid values') || (msg.includes('500') && msg.includes('entity'))) {
    return {
      causa: 'Los datos del pedido no son válidos: precio cero, nombre de cliente muy corto o campos requeridos vacíos.',
      solucion: 'Verifica que el producto tenga precio mayor a $0 y que los datos del cliente (nombre, teléfono, dirección) estén completos.'
    };
  }
  if (msg.includes('500')) {
    return {
      causa: 'Error interno de Venndelo al procesar el pedido.',
      solucion: 'Intenta de nuevo en unos minutos o crea el pedido manualmente desde el panel de Venndelo.'
    };
  }
  if (msg.includes('401') || msg.includes('403') || msg.includes('api key') || msg.includes('unauthorized')) {
    return {
      causa: 'El API Key de Venndelo no es válido o no tiene los permisos necesarios.',
      solucion: 'Ve a Configuración → Integración y verifica que el API Key de Venndelo sea correcto.'
    };
  }
  if (msg.includes('no se pudo conectar') || msg.includes('failed to fetch') || msg.includes('network')) {
    return {
      causa: 'No se pudo establecer conexión con Venndelo.',
      solucion: 'Verifica tu conexión a internet e intenta de nuevo.'
    };
  }
  if (msg.includes('id de orden') || msg.includes('order') || msg.includes('id válido')) {
    return {
      causa: 'El pedido se creó en Venndelo pero no se pudo confirmar el ID de la orden.',
      solucion: 'Revisa el panel de Venndelo para confirmar si el pedido fue creado y vincúlalo manualmente si es necesario.'
    };
  }
  return {
    causa: 'Venndelo rechazó el pedido por una razón desconocida.',
    solucion: 'Puedes crear el pedido manualmente desde el panel de Venndelo o contactar al soporte.'
  };
}

interface ItemFactura {
  tipo_item: 'inventario' | 'manual';
  origen: 'produto' | 'combo';
  produto_id?: string;
  combo_id?: string;
  venndelo_id?: string;
  venndelo_variation_id?: string;
  descripcion: string;
  quantidade: number;
  precio: number;
  peso_kg?: number;
  alto_cm?: number;
  ancho_cm?: number;
  largo_cm?: number;
}

/**
 * Pedidos creados en Venndelo cuyo vínculo no se pudo guardar (factura → pedido). Vive fuera
 * del componente para sobrevivir al cambio de pestaña: "Crear pedido" vincula este en vez de
 * crear otro igual.
 */
const pedidosSinVincular = new Map<string, CreateOrderResult>();

export function Facturas() {
  const { pendingAction, setPendingAction } = useNavigation();
  const [facturas, setFacturas] = useState<any[]>([]);
  const [dbClientes, setDbClientes] = useState<any[]>([]);
  const [productos, setProductos] = useState<any[]>([]);
  const [combos, setCombos] = useState<any[]>([]);
  const [showNueva, setShowNueva] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [showAnular, setShowAnular] = useState<any>(null);
  const [motivoAnulacion, setMotivoAnulacion] = useState('');
  // Error al cancelar en Venndelo: si existe, el modal pide confirmación explícita para anular igual.
  const [anularError, setAnularError] = useState<string | null>(null);
  const [anulando, setAnulando] = useState(false);
  // Factura cuyo reintento de "Crear pedido" espera confirmación (evita duplicar pedidos).
  const [confirmarReintento, setConfirmarReintento] = useState<any>(null);

  const [busqueda, setBusqueda] = useState('');
  const [filtroEstado, setFiltroEstado] = useState('todas');
  const [filtroFecha, setFiltroFecha] = useState('este_mes');
  const [fechaInicio, setFechaInicio] = useState('');
  const [fechaFin, setFechaFin] = useState('');

  const [formData, setFormData] = useState({
    cliente_id: '',
    cliente_nome: '',
    cliente_celular: '',
    cliente_nit: '',
    cliente_direccion: ''
  });
  const [notas, setNotas] = useState('');
  const [descuento, setDescuento] = useState(0);
  const [anticipoEnvio, setAnticipoEnvio] = useState(0);
  // true tras "Usar anticipo": el anticipo se iguala al envío cuando se vuelva a cotizar.
  const anticipoSigueEnvioRef = useRef(false);
  const [items, setItems] = useState<ItemFactura[]>([
    { tipo_item: 'inventario', origen: 'produto', descripcion: '', quantidade: 1, precio: 0 }
  ]);

  const [tipoPedido, setTipoPedido] = useState<'local' | 'nacional'>('local');
  const [barrioMedellin, setBarrioMedellin] = useState('');
  const [clienteApellido, setClienteApellido] = useState('');
  const [clienteEmail, setClienteEmail] = useState('');
  const [tipoIdentificacion, setTipoIdentificacion] = useState<'CC' | 'NIT'>('CC');
  const [paymentMethod, setPaymentMethod] = useState<'COD' | 'EXTERNAL_PAYMENT'>('EXTERNAL_PAYMENT');
  const [ciudadDestino, setCiudadDestino] = useState('');
  const [ciudades, setCiudades] = useState<CiudadVenndelo[]>([]);
  const [showVenndeloSuccess, setShowVenndeloSuccess] = useState(false);
  const [venndeloResult, setVenndeloResult] = useState<{
    factura: any;
    labelUrl: string;
    tracking: string;
  } | null>(null);
  const [creatingVenndelo, setCreatingVenndelo] = useState(false);
  // Evita doble envío de "Emitir Factura" (doble clic o Enter mientras se cotiza/crea
  // el pedido): el ref corta en seco la segunda llamada; el estado deshabilita el botón.
  const submittingRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  // Lo que falta en stock, esperando que el usuario confirme la venta.
  const [faltantes, setFaltantes] = useState<Faltante[] | null>(null);
  const [costoEnvio, setCostoEnvio] = useState(0);
  const [cargandoEnvio, setCargandoEnvio] = useState(false);
  const [envioCalculado, setEnvioCalculado] = useState(false);
  const [showVenndeloOrder, setShowVenndeloOrder] = useState(false);
  const [venndeloOrderInfo, setVenndeloOrderInfo] = useState<any>(null);
  const [venndeloOrderLoading, setVenndeloOrderLoading] = useState(false);

  useEffect(() => {
    loadData();
    if (pendingAction === 'new') {
      setShowNueva(true);
      setPendingAction(null);
    }
  }, [pendingAction]);

  useEffect(() => {
    if (showNueva) {
      getCiudades().then(setCiudades).catch(() => {});
    }
  }, [showNueva]);

  function loadData() {
    setFacturas(getAllFacturas());
    setDbClientes(getClientes());
    setProductos(getProdutos());
    setCombos(getCombos());
  }

  const getRangoFechas = (filtro: string) => {
    const hoy = new Date();
    const año = hoy.getFullYear();
    const mes = hoy.getMonth();

    if (filtro === 'este_mes') {
      return {
        inicio: fechaLocalISO(new Date(año, mes, 1)),
        fin: fechaLocalISO(new Date(año, mes + 1, 0))
      };
    }
    if (filtro === 'mes_pasado') {
      return {
        inicio: fechaLocalISO(new Date(año, mes - 1, 1)),
        fin: fechaLocalISO(new Date(año, mes, 0))
      };
    }
    if (filtro === 'este_año') {
      return { inicio: `${año}-01-01`, fin: `${año}-12-31` };
    }
    return { inicio: '', fin: '' };
  };

  const facturasFiltradas = useMemo(() => {
    let result = [...facturas];

    if (busqueda) {
      const lower = busqueda.toLowerCase();
      result = result.filter(f =>
        f.numero.toLowerCase().includes(lower) ||
        f.cliente_nome.toLowerCase().includes(lower) ||
        f.cliente_nit?.toLowerCase().includes(lower)
      );
    }

    if (filtroEstado !== 'todas') {
      result = result.filter(f => f.estado === filtroEstado);
    }

    if (filtroFecha !== 'todas') {
      const range = filtroFecha === 'rango' ? { inicio: fechaInicio, fin: fechaFin } : getRangoFechas(filtroFecha);
      if (range.inicio) result = result.filter(f => f.fecha >= range.inicio);
      if (range.fin) result = result.filter(f => f.fecha <= range.fin);
    }

    return result;
  }, [facturas, busqueda, filtroEstado, filtroFecha, fechaInicio, fechaFin]);

  function handleClienteSelect(id: string) {
    if (id) {
      const cliente = dbClientes.find(c => c.id === id);
      if (cliente) {
        setFormData({
          cliente_id: id,
          cliente_nome: cliente.nome,
          cliente_celular: cliente.telefono || '',
          cliente_nit: cliente.nit || '',
          cliente_direccion: cliente.direccion || ''
        });
        setClienteApellido('');
        setClienteEmail(cliente.email || '');
      }
    } else {
      setFormData({ cliente_id: '', cliente_nome: 'Consumidor Final', cliente_celular: '', cliente_nit: '', cliente_direccion: '' });
      setClienteApellido('');
      setClienteEmail('');
    }
  }

  // Cualquier cambio de ítems cambia peso, valor declarado y comisión COD: la
  // cotización de envío previa deja de valer (igual que al cambiar el descuento).
  function invalidarCotizacionEnvio() {
    if (tipoPedido === 'nacional') setEnvioCalculado(false);
  }

  function addItem() {
    invalidarCotizacionEnvio();
    setItems([...items, { tipo_item: 'inventario', origen: 'produto', descripcion: '', quantidade: 1, precio: 0 }]);
  }

  function removeItem(index: number) {
    if (items.length > 1) {
      invalidarCotizacionEnvio();
      setItems(items.filter((_, i) => i !== index));
    }
  }

  function updateItem(index: number, field: keyof ItemFactura, value: any) {
    invalidarCotizacionEnvio();
    const newItems = [...items];
    newItems[index] = { ...newItems[index], [field]: value };
    setItems(newItems);
  }

  function handleSelectProducto(index: number, tipo: 'inventario' | 'manual', origen?: 'produto' | 'combo', id?: string) {
    const newItems = [...items];
    newItems[index].tipo_item = tipo;
    newItems[index].origen = tipo === 'inventario' ? (origen || 'produto') : 'produto';
    newItems[index].produto_id = undefined;
    newItems[index].combo_id = undefined;
    newItems[index].venndelo_id = undefined;
    newItems[index].venndelo_variation_id = undefined;
    newItems[index].descripcion = '';
    newItems[index].precio = 0;
    // No heredar peso/medidas del producto anterior de la fila
    newItems[index].peso_kg = undefined;
    newItems[index].alto_cm = undefined;
    newItems[index].ancho_cm = undefined;
    newItems[index].largo_cm = undefined;
    invalidarCotizacionEnvio();

    if (tipo === 'inventario') {
      if (newItems[index].origen === 'combo') {
        const combo = combos.find(c => c.id === id);
        newItems[index].combo_id = id;
        newItems[index].descripcion = combo ? `COMBO: ${combo.nome}` : '';
        newItems[index].precio = combo?.preco || 0;
        newItems[index].peso_kg = pesoCombo(combo, productos, getConfiguracion());
      } else {
        const prod = productos.find(p => p.id === id);
        newItems[index].produto_id = id;
        newItems[index].descripcion = prod?.nome || '';
        newItems[index].precio = prod?.preco || 0;
        newItems[index].venndelo_id = prod?.venndelo_id;
        newItems[index].venndelo_variation_id = prod?.venndelo_variation_id;
        newItems[index].peso_kg = prod?.peso_kg;
        newItems[index].alto_cm = prod?.alto_cm;
        newItems[index].ancho_cm = prod?.ancho_cm;
        newItems[index].largo_cm = prod?.largo_cm;
      }
    }
    setItems(newItems);
  }

  // El flete de Venndelo depende del valor declarado (unit_price). Como createOrder
  // envía los precios YA descontados, la cotización debe usar esos mismos precios
  // descontados; si no, el envío mostrado al crear la factura no coincide con el real.
  function itemsParaCotizar(validos: typeof items): ItemEnvio[] {
    const orderItems = validos.map(i => ({
      descripcion: i.descripcion,
      quantidade: i.quantidade,
      precio: i.precio,
      peso_kg: i.peso_kg,
      alto_cm: i.alto_cm,
      ancho_cm: i.ancho_cm,
      largo_cm: i.largo_cm,
      venndelo_variation_id: i.venndelo_variation_id,
    }));
    return distribuirDescuento(orderItems, descuento || 0).itemsAjustados as ItemEnvio[];
  }

  async function handleCotizarEnvio() {
    const itemsValidos = items.filter(i => i.descripcion && i.quantidade > 0 && i.precio > 0);
    if (itemsValidos.length === 0) {
      toast.error('Agrega al menos un producto con precio antes de cotizar el envío.');
      return;
    }
    if (!ciudadDestino) return;
    const config = getConfiguracion();
    if (!config.api_key_venndelo) {
      toast.error('API Key de Venndelo no configurada.');
      return;
    }
    setCargandoEnvio(true);
    try {
      const ciudad = ciudades.find(c => c.code === ciudadDestino);
      const subtotalActual = items.reduce((sum, item) => sum + (item.quantidade * item.precio), 0);
      const precio = await cotizarEnvioSimple(
        ciudadDestino,
        itemsParaCotizar(itemsValidos),
        ciudad?.subdivision_code,
        paymentMethod,
        subtotalActual
      );
      setCostoEnvio(precio);
      setEnvioCalculado(true);
      setAnticipoEnvio(a => anticipoTrasCotizar(a, precio, anticipoSigueEnvioRef.current));
      toast.success(`Envío cotizado: ${formatCurrency(precio)}`);
    } catch (e: any) {
      const errMsg = e?.message || 'Error desconocido';
      toast.error(`No se pudo cotizar el envío: ${errMsg}`);
    } finally {
      setCargandoEnvio(false);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    void enviarFactura(false);
  }

  async function enviarFactura(venderSinExistencias: boolean) {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      await emitirFactura(venderSinExistencias);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  async function emitirFactura(venderSinExistencias: boolean) {
    const validItems = items.filter(i => i.descripcion && i.quantidade > 0);
    if (validItems.length === 0) {
      toast.error('Debe agregar al menos un ítem válido');
      return;
    }

    const errorMontos = validarMontosFactura(validItems, descuento, tipoPedido);
    if (errorMontos) {
      toast.error(errorMontos, { duration: 10000 });
      return;
    }

    if (tipoPedido === 'nacional' && !ciudadDestino) {
      toast.error('Debe seleccionar una ciudad de destino para pedidos nacionales');
      return;
    }

    if (aplicaAnticipo && anticipoEnvio > subtotal - descuento) {
      toast.error('El anticipo no puede superar el valor de los productos. Si el cliente pagó todo por adelantado, usa el método "Ya Pagado".');
      return;
    }

    const itemsParaGuardar = validItems.map(item => ({
      tipo_item: item.tipo_item === 'inventario' ? item.origen : 'manual',
      produto_id: item.produto_id,
      combo_id: item.combo_id,
      venndelo_id: item.venndelo_id,
      venndelo_variation_id: item.venndelo_variation_id,
      descripcion: item.descripcion,
      quantidade: item.quantidade,
      precio: item.precio,
      peso_kg: item.peso_kg,
      alto_cm: item.alto_cm,
      ancho_cm: item.ancho_cm,
      largo_cm: item.largo_cm,
    }));

    // Antes de cotizar o guardar: si se cancela aquí, no quedó nada ni en local ni en Venndelo.
    const sinStock = venderSinExistencias ? [] : getFaltantesStock(itemsParaGuardar);
    if (sinStock.length > 0) {
      setFaltantes(sinStock);
      return;
    }

    let costoEnvioFinal = costoEnvio;
    let anticipoFinal = aplicaAnticipo ? anticipoEnvio : 0;
    if (tipoPedido === 'nacional' && !envioCalculado) {
      const itemsConPrecio = validItems.filter(i => i.precio > 0);
      if (itemsConPrecio.length > 0 && ciudadDestino) {
        const configEnvio = getConfiguracion();
        if (configEnvio.api_key_venndelo) {
          try {
            const ciudadObj = ciudades.find(c => c.code === ciudadDestino);
            const subtotalActual = validItems.reduce((sum, i) => sum + i.quantidade * i.precio, 0);
            costoEnvioFinal = await cotizarEnvioSimple(
              ciudadDestino,
              itemsParaCotizar(itemsConPrecio),
              ciudadObj?.subdivision_code,
              paymentMethod,
              subtotalActual
            );
            setCostoEnvio(costoEnvioFinal);
            setEnvioCalculado(true);
            if (aplicaAnticipo) {
              anticipoFinal = anticipoTrasCotizar(anticipoFinal, costoEnvioFinal, anticipoSigueEnvioRef.current);
              setAnticipoEnvio(anticipoFinal);
            }
          } catch (e: any) {
            // No se crea la factura: con la cotización fallida quedaría con envío $0 y,
            // si el pedido también falla, con un total inconsistente sin que nadie lo note.
            const errMsg = e?.message || 'Error desconocido';
            toast.error(`No se creó la factura: no se pudo cotizar el envío. ${errMsg}`, { duration: 10000 });
            return;
          }
        }
      }
    }

    if (anticipoFinal > subtotal - descuento) {
      toast.error('El anticipo no puede superar el valor de los productos. Si el cliente pagó todo por adelantado, usa el método "Ya Pagado".');
      return;
    }

    try {
      const f = createFactura({
        ...formData,
        cliente_apellido: clienteApellido,
        cliente_email: clienteEmail,
        tipo_identificacion: tipoIdentificacion,
        items: itemsParaGuardar,
        notas,
        descuento,
        costo_envio: tipoPedido === 'nacional' ? costoEnvioFinal : 0,
        anticipo_envio: anticipoFinal,
        tipo_pedido: tipoPedido,
        payment_method_code: paymentMethod,
        ciudad_destino: tipoPedido === 'nacional' ? ciudadDestino : '',
        barrio_medellin: tipoPedido === 'local' ? barrioMedellin : '',
        vender_sin_existencias: venderSinExistencias
      });

      if (tipoPedido === 'nacional') {
        await registrarPedidoVenndelo(f, itemsParaGuardar);
      }

      toast.success('Factura creada: ' + f.numero);
      setShowNueva(false);
      loadData();
      resetForm();
    } catch (e: any) {
      toast.error('Error al crear factura' + (e?.message ? `: ${e.message}` : ''));
    }
  }

  /**
   * Crea el pedido en Venndelo para una factura nacional ya guardada, genera envío y guía
   * y reconcilia el flete. Maneja y muestra sus propios errores (no lanza). Se usa al
   * emitir la factura y para reintentar desde el historial si el pedido no se creó.
   */
  async function registrarPedidoVenndelo(f: any, itemsOrden: OrderItemInput[]): Promise<void> {
    setCreatingVenndelo(true);
    const config = getConfiguracion();

    if (!config.api_key_venndelo) {
      toast.warning('API Key de Venndelo no configurada. La factura se creó pero no se registró el envío.');
      setCreatingVenndelo(false);
    } else if (!f.cliente_celular || !f.cliente_direccion) {
      const missing: string[] = [];
      if (!f.cliente_celular) missing.push('• Teléfono del cliente');
      if (!f.cliente_direccion) missing.push('• Dirección del cliente');
      toast.custom((t) => (
        <div className="bg-surface border border-yellow-500/20 rounded-2xl p-5 shadow-2xl max-w-md w-full" onClick={() => toast.dismiss(t)}>
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-yellow-500/10 flex items-center justify-center shrink-0">
              <span className="text-xl">⚠️</span>
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-bold text-white">Datos del cliente incompletos</p>
              <p className="text-xs text-yellow-400/80 mt-1.5 leading-relaxed">
                Para crear el pedido en Venndelo, el cliente debe tener:
              </p>
              <div className="text-xs text-white/70 mt-2 font-mono leading-relaxed">
                {missing.join('\n')}
              </div>
              <p className="text-[11px] text-white/40 mt-2">
                La factura se guardó localmente. Completa los datos del cliente y vuelve a intentarlo.
              </p>
            </div>
          </div>
        </div>
      ), { duration: 10000 });
      setCreatingVenndelo(false);
    } else if (!config.empresa_telefono || !config.empresa_direccion) {
      const missing: string[] = [];
      if (!config.empresa_telefono) missing.push('• Teléfono de la empresa');
      if (!config.empresa_direccion) missing.push('• Dirección de la empresa');
      toast.custom((t) => (
        <div className="bg-surface border border-yellow-500/20 rounded-2xl p-5 shadow-2xl max-w-md w-full" onClick={() => toast.dismiss(t)}>
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-yellow-500/10 flex items-center justify-center shrink-0">
              <span className="text-xl">⚙️</span>
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-bold text-white">Configuración incompleta</p>
              <p className="text-xs text-yellow-400/80 mt-1.5 leading-relaxed">
                Para crear pedidos en Venndelo, necesitas configurar:
              </p>
              <div className="text-xs text-white/70 mt-2 font-mono leading-relaxed">
                {missing.join('\n')}
              </div>
              <p className="text-[11px] text-white/40 mt-2">
                Ve a Configuración → Datos de la Empresa y completa la información.
              </p>
            </div>
          </div>
        </div>
      ), { duration: 10000 });
      setCreatingVenndelo(false);
    } else {
      let order: CreateOrderResult | null = null;
      let venndeloError = false;
      try {
        // Sin espacio para registrar el pedido no se crea: quedaría en Venndelo sin rastro local.
        reservarEspacio();
      } catch {
        toast.error(
          `La factura ${f.numero} está guardada, pero NO se creó el pedido en Venndelo porque no hay espacio para registrarlo. Libera espacio y usa "Crear pedido" en el historial.`,
          { duration: Infinity }
        );
        setCreatingVenndelo(false);
        return;
      }
      try {
        order = await createOrder(f, itemsOrden, config.api_key_venndelo, {
          ciudad_origen: config.ciudad_origen || '',
          empresa_nome: config.empresa_nome || '',
          empresa_telefono: config.empresa_telefono || '',
          empresa_direccion: config.empresa_direccion || ''
        }, f.anticipo_envio || 0);
        if (order?.anticipoAplicado === false) {
          toast.error(
            `Venndelo NO aplicó el anticipo de envío de ${formatCurrency(f.anticipo_envio || 0)} al pedido ${order.pin || order.id}: cobraría de más en la puerta. Revísalo en Venndelo y, si es así, cancélalo (anulando la factura).`,
            { duration: 20000 }
          );
        }
        if (!order) {
          // createOrder returned null without throwing (shouldn't happen now, but just in case)
          venndeloError = true;
          toast.warning('Factura creada. No se pudo crear el pedido en Venndelo, puedes crearlo manualmente desde el panel.');
          setCreatingVenndelo(false);
        }
      } catch (e: any) {
        venndeloError = true;
        const errMsg = e?.message || 'Error desconocido';
        console.error('[Facturas] createOrder error:', errMsg);
        const interpretado = interpretarErrorVenndelo(errMsg);
        // Error ambiguo (red, timeout, 5xx, sin ID): el pedido pudo crearse igual, así que
        // no se sugiere reintentar sino revisar el panel de Venndelo primero.
        const ambiguo = esErrorAmbiguoCreacion(errMsg);
        const causa = interpretado.causa;
        const solucion = ambiguo ? SOLUCION_ERROR_AMBIGUO : interpretado.solucion;
        toast.custom((t) => (
          <div className="bg-surface border border-red-500/20 rounded-2xl p-5 shadow-2xl max-w-md w-full" onClick={() => toast.dismiss(t)}>
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-500/10 flex items-center justify-center shrink-0">
                <span className="text-xl">⚠️</span>
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-bold text-white">{ambiguo ? 'Pedido sin confirmar en Venndelo' : 'Pedido no creado en Venndelo'}</p>
                <p className="text-xs text-red-400 font-semibold mt-2">¿Por qué ocurrió?</p>
                <p className="text-xs text-white/70 mt-1 leading-relaxed">{causa}</p>
                <p className="text-xs text-yellow-400 font-semibold mt-2">¿Qué hacer?</p>
                <p className="text-xs text-white/70 mt-1 leading-relaxed">{solucion}</p>
                <p className="text-[10px] text-white/30 mt-3 font-mono border-t border-white/10 pt-2">{errMsg}</p>
              </div>
            </div>
          </div>
        ), { duration: 15000 });
        setCreatingVenndelo(false);
      } finally {
        liberarReserva();
      }

      if (venndeloError) {
        // Ya se manejó arriba, no hacer nada más aquí
      } else if (order) {
        // Guardar el vínculo apenas Venndelo responde, antes de crear envío/guía (que
        // pueden tardar ~40 s): si la app se cierra o falla a mitad, la factura ya queda
        // ligada al pedido y no se ofrece "Crear pedido" (que lo duplicaría).
        try {
          updateFacturaVenndelo(f.id, {
            venndeloOrderId: order.id,
            pin: order.pin,
            status: order.status
          });
        } catch {
          pedidosSinVincular.set(f.id, order);
          toast.error(
            `El pedido ${order.pin || order.id} SÍ se creó en Venndelo, pero no quedó registrado en la factura ${f.numero}. Anota este número. Libera espacio y, sin cerrar la app, pulsa "Crear pedido" en esa factura: se vinculará este pedido, no se creará otro.`,
            { duration: Infinity }
          );
          setCreatingVenndelo(false);
          return;
        }

        let tracking = '';
        let labelUrl = '';
        let shipmentCreated = false;

        // Verificar si Venndelo ya creó el envío automáticamente
        const orderShipments = order.shipments;
        const hasExistingShipments = Array.isArray(orderShipments) && orderShipments.length > 0;

        if (!hasExistingShipments) {
          // No hay envío aún → intentar crearlo
          try {
            await createShipment(order.id, config.api_key_venndelo);
            shipmentCreated = true;
          } catch (e: any) {
            console.error('[Facturas] createShipment error:', e?.message || e);
            toast.warning(
              `Pedido ${order.pin || order.id} creado en Venndelo, pero no se pudo crear el envío: ${e?.message || 'error desconocido'}. No hay guía ni tracking todavía: genéralos desde el botón Guía del historial.`,
              { duration: 15000 }
            );
          }
        } else {
          // Ya tiene envío → extraer tracking si existe
          shipmentCreated = true;
          const existingTracking = orderShipments[0]?.tracking_number;
          if (existingTracking) tracking = existingTracking;
        }

        // Intentar generar guía si hay envío
        let localPath: string | null = null;
        if (shipmentCreated) {
          try {
            const label = await generateLabel(order.id, config.api_key_venndelo);
            labelUrl = label.labelUrl;
            if (label.tracking) tracking = label.tracking;
            // Descargar localmente
            const filename = `guia_${f.numero}.pdf`;
            localPath = await downloadGuideLocally(labelUrl, filename);
          } catch (e: any) {
            console.error('[Facturas] generateLabel error:', e?.message || e);
            toast.warning(
              `Pedido ${order.pin || order.id} creado en Venndelo, pero no se pudo generar la guía: ${e?.message || 'error desconocido'}. Genérala desde el botón Guía del historial.`,
              { duration: 15000 }
            );
          }
        }

        // Reconciliar con lo que realmente cobrará Venndelo: el flete de creación puede
        // diferir unos pesos de la cotización, y si el total del pedido no cuadra (p. ej.
        // Venndelo repreció las líneas e ignoró el descuento) la factura adopta los números
        // de Venndelo (productos + flete, con el descuento ajustado) para cuadrar con el
        // cobro en la puerta. Igual se avisa de forma persistente y se ofrece cancelar.
        const anticipoEnviado = f.payment_method_code === 'COD' ? Math.round(Number(f.anticipo_envio) || 0) : 0;
        const montos = reconciliarMontosFactura({
          facturaSubtotal: f.subtotal,
          descuento: f.descuento || 0,
          costoEnvioFactura: f.costo_envio ?? 0,
          totalFactura: f.total ?? 0,
          anticipo: anticipoEnviado,
          order,
        });
        const costoEnvioReal = montos.costoEnvio;
        const totalReal = montos.total;
        const descuentoReal = montos.descuento;

        try {
          updateFacturaVenndelo(f.id, {
            venndeloOrderId: order.id,
            tracking,
            labelUrl,
            pin: order.pin,
            status: order.status,
            shipmentCreated,
            venndeloLabelLocalPath: localPath || undefined,
            ...(montos.reconciliaFlete || montos.ajustadoAVenndelo ? { costoEnvio: costoEnvioReal, total: totalReal } : {}),
            ...(montos.ajustadoAVenndelo ? { descuento: descuentoReal } : {})
          });
        } catch {
          // La factura y su pedido ya están guardados: no se pide repetir la venta.
          toast.error(
            `La factura ${f.numero} y su pedido ${order.pin || order.id} quedaron registrados, pero no se guardaron la guía ni los valores finales de Venndelo (total ${formatCurrency(totalReal)}). Libera espacio y usa el botón Guía.`,
            { duration: Infinity }
          );
        }

        const verificacion = montos.verificacion;
        if (verificacion && !verificacion.cuadra) {
          console.warn('[Facturas] Total de Venndelo distinto al de la factura:', { factura: f.numero, ...verificacion, subtotalVenndelo: order.subtotal, ajustadoAVenndelo: montos.ajustadoAVenndelo });
          mostrarAvisoDiferenciaTotal(f, order, verificacion, anticipoEnviado, montos.ajustadoAVenndelo ? { descuentoOriginal: f.descuento || 0, descuentoNuevo: descuentoReal, totalNuevo: totalReal } : null);
        }

      setVenndeloResult({
        factura: {
          ...f,
          costo_envio: costoEnvioReal,
          total: totalReal,
          descuento: descuentoReal,
          venndelo_order_id: order.id,
          venndelo_tracking: tracking,
          venndelo_label_url: labelUrl,
          venndelo_label_local_path: localPath,
          venndelo_pin: order.pin,
          venndelo_status: order.status
        },
        labelUrl,
        tracking
      });
      setShowVenndeloSuccess(true);
      setCreatingVenndelo(false);
    }
    }
  }

  /**
   * Reintenta crear el pedido Venndelo de una factura nacional activa que quedó sin
   * pedido (p. ej. Venndelo lo rechazó al emitirla). No se busca un pedido previo por
   * número de factura: Venndelo no guarda external_order_id y el filtro ?external_id=
   * no filtra (devuelve el pedido más reciente). La app guarda el ID cuando el pedido
   * se crea bien, así que un reintento solo ocurre si el anterior falló.
   */
  async function handleCrearPedidoPendiente(factura: any) {
    const config = getConfiguracion();
    if (!config.api_key_venndelo) {
      toast.error('API Key de Venndelo no configurada');
      return;
    }
    const f = getFacturaById(factura.id);
    if (!f || f.estado !== 'activa' || f.venndelo_order_id) {
      loadData();
      return;
    }

    const yaCreado = pedidosSinVincular.get(f.id);
    if (yaCreado) {
      updateFacturaVenndelo(f.id, { venndeloOrderId: yaCreado.id, pin: yaCreado.pin, status: yaCreado.status });
      pedidosSinVincular.delete(f.id);
      toast.success(`Pedido ${yaCreado.pin || yaCreado.id} vinculado a la factura ${f.numero}. Genera la guía con el botón Guía.`, { duration: 10000 });
      loadData();
      return;
    }

    // Los ítems guardados no llevan peso/dimensiones ni IDs de Venndelo: se completan
    // desde el producto actual del inventario (combos y manuales van sin catálogo).
    const productosActuales = getProdutos();
    const itemsOrden: OrderItemInput[] = f.items.map((item: any) => {
      const prod = item.produto_id ? productosActuales.find((p: any) => p.id === item.produto_id) : undefined;
      const combo = item.combo_id ? getCombos().find((c: any) => c.id === item.combo_id) : undefined;
      return {
        descripcion: item.descripcion,
        quantidade: item.quantidade,
        precio: item.precio,
        venndelo_id: prod?.venndelo_id,
        venndelo_variation_id: prod?.venndelo_variation_id,
        peso_kg: combo ? pesoCombo(combo, productosActuales, getConfiguracion()) : prod?.peso_kg,
        alto_cm: prod?.alto_cm,
        ancho_cm: prod?.ancho_cm,
        largo_cm: prod?.largo_cm,
      };
    });

    await registrarPedidoVenndelo(f, itemsOrden);
    loadData();
  }

  function mostrarAvisoDiferenciaTotal(
    f: any,
    order: CreateOrderResult,
    verificacion: { esperado: number; totalVenndelo: number; diferencia: number },
    anticipo: number,
    ajuste: { descuentoOriginal: number; descuentoNuevo: number; totalNuevo: number } | null
  ) {
    const ref = order.pin || order.id;
    const cobraDeMas = verificacion.diferencia > 0;
    toast.custom((t) => (
      <div className="bg-surface border border-red-500/40 rounded-2xl p-5 shadow-2xl max-w-md w-full">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-red-500/10 flex items-center justify-center shrink-0">
            <span className="text-xl">⚠️</span>
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-bold text-white">El total de Venndelo no coincide con la factura {f.numero}</p>
            <p className="text-xs text-white/70 mt-1.5 leading-relaxed">
              Venndelo {cobraDeMas ? 'cobrará DE MÁS' : 'cobrará de menos'} en el pedido {ref}: diferencia de {formatCurrency(Math.abs(verificacion.diferencia))}.
            </p>
            <div className="text-xs text-white/70 mt-2 font-mono leading-relaxed">
              <div>Factura (a cobrar{anticipo > 0 ? ', sin anticipo' : ''}): {formatCurrency(verificacion.esperado)}</div>
              <div>Venndelo (total del pedido): {formatCurrency(verificacion.totalVenndelo)}</div>
              {typeof order.subtotal === 'number' && (
                <div>Productos según Venndelo: {formatCurrency(order.subtotal)} (factura: {formatCurrency(f.subtotal - (f.descuento || 0))})</div>
              )}
            </div>
            {ajuste && (
              <p className="text-xs text-white/80 mt-2 leading-relaxed">
                La factura se ajustó a los valores de Venndelo para que cuadre con lo que se cobra en la puerta:
                descuento {formatCurrency(ajuste.descuentoOriginal)} → {formatCurrency(ajuste.descuentoNuevo)}, total {formatCurrency(ajuste.totalNuevo)}.
              </p>
            )}
            <p className="text-[11px] text-yellow-400/80 mt-2 leading-relaxed">
              Puede que Venndelo haya ignorado el descuento. Revisa el pedido en el panel de Venndelo. Si el cobro no es correcto, cancélalo.
            </p>
            <div className="flex gap-2 mt-3">
              <button
                type="button"
                className="px-3 py-1.5 rounded-lg bg-red-500/20 text-red-300 text-xs font-bold hover:bg-red-500/30"
                onClick={() => { toast.dismiss(t); void cancelarPedidoPorDiferencia(f, order.id); }}
              >
                Cancelar pedido en Venndelo
              </button>
              <button
                type="button"
                className="px-3 py-1.5 rounded-lg bg-white/10 text-white/70 text-xs font-bold hover:bg-white/20"
                onClick={() => toast.dismiss(t)}
              >
                Mantener pedido
              </button>
            </div>
          </div>
        </div>
      </div>
    ), { duration: Infinity });
  }

  /** Cancela el pedido recién creado por diferencia de total; solo lo marca CANCELLED si Venndelo lo confirma. */
  async function cancelarPedidoPorDiferencia(f: any, orderId: string) {
    const config = getConfiguracion();
    if (!config.api_key_venndelo) {
      toast.error('API Key de Venndelo no configurada: cancela el pedido desde el panel de Venndelo.');
      return;
    }
    try {
      await cancelOrder(orderId, config.api_key_venndelo);
      const confirmado = await getOrder(orderId, config.api_key_venndelo);
      if (confirmado?.status === 'CANCELLED') {
        try {
          updateFacturaVenndelo(f.id, { venndeloOrderId: orderId, status: 'CANCELLED' });
        } catch {
          toast.error(`El pedido SÍ se canceló en Venndelo, pero la factura ${f.numero} no guardó ese estado. Libera espacio y consúltala con el botón Orden.`, { duration: Infinity });
          return;
        }
        toast.success(`Pedido cancelado en Venndelo. La factura ${f.numero} sigue activa: anúlala o crea el pedido de nuevo.`, { duration: 10000 });
      } else {
        toast.error(`Venndelo no confirmó la cancelación (estado: ${confirmado?.status || 'desconocido'}). Revísalo en el panel de Venndelo.`, { duration: 15000 });
      }
    } catch (e: any) {
      toast.error(`No se pudo cancelar el pedido en Venndelo: ${e?.message || e}. Cancélalo desde el panel.`, { duration: 15000 });
    }
    loadData();
  }

  function resetForm() {
    setFormData({ cliente_id: '', cliente_nome: '', cliente_celular: '', cliente_nit: '', cliente_direccion: '' });
    setNotas('');
    setDescuento(0);
    setAnticipoEnvio(0);
    anticipoSigueEnvioRef.current = false;
    setItems([{ tipo_item: 'inventario', origen: 'produto', descripcion: '', quantidade: 1, precio: 0 }]);
    setTipoPedido('local');
    setBarrioMedellin('');
    setClienteApellido('');
    setClienteEmail('');
    setTipoIdentificacion('CC');
    setPaymentMethod('EXTERNAL_PAYMENT');
    setCiudadDestino('');
    setCostoEnvio(0);
    setEnvioCalculado(false);
    // No se resetean venndeloResult/showVenndeloSuccess: resetForm corre justo después de
    // registrarPedidoVenndelo (mismo batch) y apagaría el modal "Pedido creado en Venndelo".
    // El modal se cierra solo con su botón/onClose.
  }

  function cerrarAnular() {
    setShowAnular(null);
    setMotivoAnulacion('');
    setAnularError(null);
  }

  /**
   * Anula una factura. Si tiene pedido Venndelo, primero lo cancela allá y solo anula en
   * local si Venndelo lo confirmó. Si la cancelación falla (o no hay API key), muestra el
   * error en el modal y exige un segundo clic explícito ("Anular de todas formas").
   */
  async function handleAnular() {
    if (!showAnular || !motivoAnulacion.trim() || anulando) return;
    const factura = showAnular;
    const tieneVenndelo = factura.tipo_pedido === 'nacional' && !!factura.venndelo_order_id;
    const refPedido = factura.venndelo_pin || factura.venndelo_order_id;

    const sinVincular = pedidosSinVincular.get(factura.id);
    if (sinVincular) {
      toast.error(`Esta factura tiene el pedido ${sinVincular.pin || sinVincular.id} en Venndelo sin registrar. Pulsa primero "Crear pedido" para vincularlo y después anúlala.`, { duration: 15000 });
      return;
    }

    if (tieneVenndelo && !anularError) {
      const config = getConfiguracion();
      if (!config.api_key_venndelo) {
        setAnularError(`No hay API Key de Venndelo configurada: no se puede cancelar el pedido ${refPedido}. Si anulas igual, el pedido seguirá activo en Venndelo y podría despacharse y cobrarse.`);
        return;
      }
      try {
        reservarEspacio();
      } catch {
        toast.error('No se canceló el pedido ni se anuló la factura: no hay espacio para guardar el cambio.', { duration: 15000 });
        return;
      }
      setAnulando(true);
      try {
        await cancelOrder(factura.venndelo_order_id, config.api_key_venndelo);
        liberarReserva();
        try {
          enTransaccion(() => {
            anularFacturaDB(factura.id, motivoAnulacion);
            updateFacturaVenndelo(factura.id, {
              venndeloOrderId: factura.venndelo_order_id,
              status: 'CANCELLED'
            });
          });
        } catch {
          // Venndelo responde "ya cancelado" al reintentar, así que basta con anular otra vez.
          toast.error(`El pedido ${refPedido} SÍ se canceló en Venndelo, pero la factura ${factura.numero} sigue activa porque no se pudo guardar. Libera espacio y anúlala otra vez.`, { duration: Infinity });
          return;
        }
        toast.success(`Pedido ${refPedido} cancelado en Venndelo y factura anulada`);
        cerrarAnular();
        loadData();
      } catch (e: any) {
        setAnularError(`Venndelo no confirmó la cancelación del pedido ${refPedido}: ${e?.message || e}. Puede que ya esté despachado: revisa el panel de Venndelo. Si anulas igual, el pedido seguirá activo y podría cobrarse.`);
      } finally {
        liberarReserva();
        setAnulando(false);
      }
      return;
    }

    // Sin pedido Venndelo, o confirmación explícita tras un fallo al cancelar.
    anularFactura(factura.id, motivoAnulacion);
    if (tieneVenndelo) {
      toast.warning(`Factura anulada solo en local. El pedido ${refPedido} sigue activo en Venndelo: cancélalo manualmente desde el panel.`, { duration: 15000 });
    } else {
      toast.success('Factura anulada correctamente');
    }
    cerrarAnular();
    loadData();
  }

  const handleViewPDF = useCallback(async (factura: any) => {
    await gerarPDFFactura(factura);
  }, []);

  async function openExternalUrl(url: string) {
    try {
      await openUrl(url);
    } catch {
      const link = document.createElement('a');
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }
  }

  async function downloadGuideLocally(url: string, filename: string): Promise<string | null> {
    try {
      const localPath = await invoke<string>('download_guide', { url, filename });
      console.log('[Facturas] Guía descargada localmente:', localPath);
      return localPath;
    } catch (e: any) {
      console.error('[Facturas] Error descargando guía local:', e);
      return null;
    }
  }

  async function openLocalGuide(path: string, fallbackUrl?: string) {
    try {
      await openPath(path);
      return;
    } catch {
      try {
        await openUrl('file://' + path);
        return;
      } catch {}
      if (fallbackUrl) {
        toast.warning('No se pudo abrir el archivo local. Abriendo en el navegador...');
        await openExternalUrl(fallbackUrl);
        return;
      }
      toast.error('No se pudo abrir el archivo PDF. Está guardado en: ' + path);
    }
  }

  const handleViewGuia = useCallback(async (factura: any) => {
    await gerarPDFGuia(factura);
  }, []);

  async function handleRegenerateVenndeloLabel(factura: any) {
    const config = getConfiguracion();
    if (!config.api_key_venndelo) {
      toast.error('API Key de Venndelo no configurada');
      return;
    }
    const orderId = factura.venndelo_order_id;
    if (!orderId) {
      toast.error('No hay Order ID de Venndelo para esta factura');
      return;
    }
    toast.loading('Generando guía de envío desde Venndelo...', { id: 'regen-label' });
    try {
      const label = await generateLabel(orderId, config.api_key_venndelo);
      const filename = `guia_${factura.numero}.pdf`;
      const localPath = await downloadGuideLocally(label.labelUrl, filename);
      updateFacturaVenndelo(factura.id, {
        venndeloOrderId: orderId,
        labelUrl: label.labelUrl,
        tracking: label.tracking || factura.venndelo_tracking,
        venndeloLabelLocalPath: localPath || undefined
      });
      loadData();
      toast.success('¡Guía generada!', { id: 'regen-label' });
      if (localPath) {
        await openLocalGuide(localPath, label.labelUrl);
      } else {
        await openExternalUrl(label.labelUrl);
      }
    } catch (e: any) {
      toast.error('Error al generar la guía desde Venndelo: ' + (e?.message || e), { id: 'regen-label' });
    }
  }

  const handleViewVenndeloOrder = useCallback(async (factura: any) => {
    const config = getConfiguracion();

    // Obtener la factura más actualizada desde la base de datos
    const facturaActualizada = getAllFacturas().find((f: any) => f.id === factura.id);
    const orderId = facturaActualizada?.venndelo_order_id || factura.venndelo_order_id;

    if (!orderId) {
      console.warn('[Facturas] handleViewVenndeloOrder: sin venndelo_order_id', {
        facturaId: factura.id,
        facturaNumero: factura.numero,
        facturaKeys: Object.keys(factura),
        tieneOrderId: 'venndelo_order_id' in factura,
        valorOrderId: factura.venndelo_order_id
      });

      if (!config.api_key_venndelo) {
        toast.error('API Key de Venndelo no configurada');
        return;
      }

      // Intentar buscar por external_order_id (número de factura)
      toast.loading('Buscando pedido por número de factura...', { id: 'buscar-venndelo' });
      try {
        const res = await fetch(`https://api.venndelo.com/v1/admin/orders?external_id=${factura.numero}`, {
          headers: {
            'X-Venndelo-Api-Key': config.api_key_venndelo,
            'Content-Type': 'application/json'
          }
        });
        if (res.ok) {
          const data = await res.json();
          // Venndelo ignora el filtro external_id y devuelve el pedido más reciente:
          // solo se vincula si de verdad corresponde a esta factura.
          const found = (data.items || []).find((o: any) => o.external_order_id === factura.numero);
          if (found) {
            // Guardar el ID encontrado
            updateFacturaVenndelo(factura.id, {
              venndeloOrderId: found.id,
              status: found.status,
              pin: found.pin
            });
            loadData();
            toast.success('¡Pedido encontrado y vinculado!', { id: 'buscar-venndelo' });
            // Reabrir con datos
            setVenndeloOrderInfo({ factura: { ...factura, venndelo_order_id: found.id }, order: found });
            setShowVenndeloOrder(true);
            setVenndeloOrderLoading(false);
            return;
          }
        }
      } catch (e) {
        console.error('[Facturas] error buscando orden por external_id:', e);
      }
      toast.error('No se encontró un pedido Venndelo asociado a esta factura', { id: 'buscar-venndelo' });
      return;
    }

    setVenndeloOrderInfo(null);
    setShowVenndeloOrder(true);
    setVenndeloOrderLoading(true);

    if (!config.api_key_venndelo) {
      setVenndeloOrderInfo({
        error: true,
        message: 'API Key de Venndelo no configurada',
        factura
      });
      setVenndeloOrderLoading(false);
      return;
    }

    const order = await getOrder(orderId, config.api_key_venndelo);
    setVenndeloOrderInfo({
      factura: { ...factura, venndelo_order_id: orderId },
      order,
      error: !order,
      message: !order ? 'No se pudo obtener la información desde Venndelo.' : undefined
    });
    setVenndeloOrderLoading(false);
  }, [setVenndeloOrderInfo, setShowVenndeloOrder, setVenndeloOrderLoading]);

  async function handleExportar(formato: 'excel' | 'csv') {
    const data = facturasFiltradas.map(f => ({
      Número: f.numero,
      Fecha: f.fecha,
      Cliente: f.cliente_nome,
      NIT: f.cliente_nit,
      Total: f.total,
      Estado: f.estado
    }));

    try {
      if (formato === 'excel') await exportToExcel(data, 'facturas');
      else await exportToCSV(data, 'facturas');
      setShowExport(false);
      toast.success('Exportación generada');
    } catch {
      toast.error('Error al exportar');
    }
  }

  function formatCurrency(value: number): string {
    return new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP' }).format(value);
  }

  const subtotal = items.reduce((sum, item) => sum + (item.quantidade * item.precio), 0);
  const iva = 0;
  const total = subtotal - descuento + costoEnvio;
  // El anticipo de envío solo existe en contra entrega nacional: es lo que el cliente ya
  // pagó y se descuenta de lo que cobra el transportador, sin tocar el precio del producto.
  const aplicaAnticipo = tipoPedido === 'nacional' && paymentMethod === 'COD';
  const saldoACobrar = saldoContraEntrega(total, aplicaAnticipo ? anticipoEnvio : 0);
  const sugerirAnticipo = debeSugerirAnticipo({ tipoPedido, paymentMethod, descuento, costoEnvio });

  function usarAnticipoEnLugarDeDescuento() {
    const r = aplicarSugerenciaAnticipo(costoEnvio);
    setDescuento(r.descuento);
    setAnticipoEnvio(r.anticipoEnvio);
    anticipoSigueEnvioRef.current = r.anticipoSigueEnvio;
    // Sin descuento cambia el valor declarado: el envío se vuelve a cotizar (al cotizar o
    // al emitir) y el anticipo se iguala al nuevo valor.
    if (r.recotizar) setEnvioCalculado(false);
  }

  const columns: DataTableColumn<Factura>[] = useMemo(() => [
    { key: 'numero', header: 'Número', sortable: true, searchable: true },
    { key: 'fecha', header: 'Fecha', sortable: true, render: (item) => formatearFecha(item.fecha) },
    { key: 'cliente_nome', header: 'Cliente', sortable: true, searchable: true },
    {
      key: 'total',
      header: 'Total',
      sortable: true,
      render: (item) => <span className="font-bold text-white">{formatCurrency(item.total)}</span>
    },
    {
      key: 'estado',
      header: 'Estado',
      render: (item) => (
        <Badge variant={item.estado === 'activa' ? 'success' : 'danger'}>
          {item.estado}
        </Badge>
      )
    },
    {
      key: 'envio',
      header: 'Envío',
      render: (item) => {
        if (item.tipo_pedido !== 'nacional') return <span className="text-white/20 text-xs">—</span>;
        if (item.venndelo_tracking) {
          return (
            <div className="flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-green-400" />
              <span className="text-xs text-green-400 font-medium">{item.venndelo_tracking}</span>
            </div>
          );
        }
        if (item.venndelo_order_id) {
          return (
            <div className="flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-yellow-400" />
              <span className="text-xs text-yellow-400">Pendiente</span>
            </div>
          );
        }
        return <span className="text-white/20 text-xs">—</span>;
      }
    },
    {
      key: 'acciones',
      header: '',
      render: (item) => (
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" onClick={() => handleViewPDF(item)} title="Ver Factura">
            <FileText className="w-4 h-4 mr-1" /> PDF
          </Button>
          {item.tipo_pedido !== 'nacional' && (
            <Button variant="secondary" size="sm" onClick={() => handleViewGuia(item)} title="Generar Guía de Envío Local">
              <Truck className="w-4 h-4 mr-1" /> Guía
            </Button>
          )}
          {item.tipo_pedido === 'nacional' && item.estado === 'activa' && !item.venndelo_order_id && (
            <Button variant="secondary" size="sm" onClick={() => setConfirmarReintento(item)} disabled={creatingVenndelo} title="El pedido no se creó en Venndelo: reintentar">
              <RefreshCw className={`w-4 h-4 mr-1 ${creatingVenndelo ? 'animate-spin' : ''}`} /> Crear pedido
            </Button>
          )}
          {item.tipo_pedido === 'nacional' && (
            <Button variant="secondary" size="sm" onClick={() => handleViewVenndeloOrder(item)} title="Ver detalles del pedido Venndelo">
              <Eye className="w-4 h-4 mr-1" /> Orden
            </Button>
          )}
          {item.estado === 'activa' && (
            <Button variant="danger" size="sm" onClick={() => setShowAnular(item)} title="Anular Factura">
              <Ban className="w-4 h-4" />
            </Button>
          )}
        </div>
      )
    }
  ], [handleViewPDF, handleViewGuia, handleViewVenndeloOrder, handleCrearPedidoPendiente, creatingVenndelo]);

  return (
    <div className="space-y-6">
      <div className="card">
        <div className="card-header flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-orange-500/10 text-orange-400">
              <ReceiptText className="w-5 h-5" />
            </div>
            <h3 className="card-title">Historial de Facturación</h3>
          </div>
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" onClick={() => setShowExport(true)}>
              <FileSpreadsheet className="w-4 h-4 mr-2" /> Exportar
            </Button>
            <Button size="sm" onClick={() => setShowNueva(true)}>
              <Plus className="w-4 h-4 mr-2" /> Nueva Factura
            </Button>
          </div>
        </div>

        <div className="p-4 border-b border-white/5 bg-white/[0.01] grid grid-cols-1 md:grid-cols-4 gap-4">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-white/20" />
            <input
              className="w-full pl-10 pr-4 py-2 bg-white/5 border border-white/10 rounded-xl text-sm focus:border-primary/50 outline-none transition-colors"
              placeholder="Buscar por número o cliente..."
              value={busqueda}
              onChange={e => setBusqueda(e.target.value)}
            />
          </div>
          <Select
            value={filtroEstado}
            onChange={e => setFiltroEstado(e.target.value)}
            options={[
              { value: 'todas', label: 'Todos los estados' },
              { value: 'activa', label: 'Activas' },
              { value: 'anulada', label: 'Anuladas' }
            ]}
          />
          <Select
            value={filtroFecha}
            onChange={e => setFiltroFecha(e.target.value)}
            options={[
              { value: 'este_mes', label: 'Este mes' },
              { value: 'mes_pasado', label: 'Mes pasado' },
              { value: 'este_año', label: 'Este año' },
              { value: 'todas', label: 'Todas las fechas' },
              { value: 'rango', label: 'Rango personalizado' }
            ]}
          />
          {filtroFecha === 'rango' && (
            <div className="flex gap-2">
              <input type="date" value={fechaInicio} onChange={e => setFechaInicio(e.target.value)} className="bg-white/5 border border-white/10 rounded-xl p-2 text-xs text-white" />
              <input type="date" value={fechaFin} onChange={e => setFechaFin(e.target.value)} className="bg-white/5 border border-white/10 rounded-xl p-2 text-xs text-white" />
            </div>
          )}
        </div>

        <DataTable
          data={facturasFiltradas}
          columns={columns}
          keyField="id"
          sortable
          paginated
          pageSize={10}
          selectable
          onSelect={(ids) => console.log('Selected:', ids)}
        />
      </div>

      <Modal
        show={showNueva}
        onClose={() => setShowNueva(false)}
        title="Crear Nueva Factura"
        size="xl"
      >
        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="bg-white/5 p-6 rounded-3xl border border-white/5 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Select
                label="Seleccionar Cliente Registrado"
                value={formData.cliente_id}
                onChange={e => handleClienteSelect(e.target.value)}
                options={[
                  { value: '', label: 'Cliente Ocasional / Manual' },
                  ...dbClientes.map(c => ({ value: c.id, label: c.nome }))
                ]}
              />
              {tipoPedido === 'local' ? (
                <Input
                  label="Nombre Cliente"
                  value={formData.cliente_nome}
                  onChange={e => setFormData({ ...formData, cliente_nome: e.target.value })}
                  required
                />
              ) : (
                <div className="grid grid-cols-2 gap-4">
                  <Input
                    label="Nombre"
                    value={formData.cliente_nome}
                    onChange={e => setFormData({ ...formData, cliente_nome: e.target.value })}
                    required
                  />
                  <Input
                    label="Apellido"
                    value={clienteApellido}
                    onChange={e => setClienteApellido(e.target.value)}
                    required
                  />
                </div>
              )}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <Input label="Teléfono" value={formData.cliente_celular} onChange={e => setFormData({ ...formData, cliente_celular: e.target.value })} />
              <div className="md:col-span-2">
                <Input label="Dirección" value={formData.cliente_direccion} onChange={e => setFormData({ ...formData, cliente_direccion: e.target.value })} />
              </div>
            </div>
            {tipoPedido === 'local' && (
              <Input
                label="Barrio"
                value={barrioMedellin}
                onChange={e => setBarrioMedellin(e.target.value)}
                placeholder="Escribe el barrio..."
              />
            )}
          </div>

          <div className="bg-white/5 p-6 rounded-3xl border border-white/5">
            <label className="text-xs font-bold text-white/40 uppercase tracking-widest mb-3 block">
              Tipo de Pedido
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => { setTipoPedido('local'); setCostoEnvio(0); setEnvioCalculado(false); anticipoSigueEnvioRef.current = false; }}
                className={`flex-1 py-3 px-4 rounded-xl text-sm font-medium transition-colors ${
                  tipoPedido === 'local'
                    ? 'bg-primary/20 text-primary border border-primary/30'
                    : 'bg-white/5 text-white/60 hover:bg-white/10 border border-transparent'
                }`}
              >
                📍 Local
              </button>
              <button
                type="button"
                onClick={() => setTipoPedido('nacional')}
                className={`flex-1 py-3 px-4 rounded-xl text-sm font-medium transition-colors ${
                  tipoPedido === 'nacional'
                    ? 'bg-primary/20 text-primary border border-primary/30'
                    : 'bg-white/5 text-white/60 hover:bg-white/10 border border-transparent'
                }`}
              >
                🚚 Nacional
              </button>
            </div>

            {tipoPedido === 'nacional' && (
              <div className="mt-4 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <Select
                    label="Tipo de Identificación"
                    value={tipoIdentificacion}
                    onChange={e => setTipoIdentificacion(e.target.value as 'CC' | 'NIT')}
                    options={[
                      { value: 'CC', label: 'Cédula de Ciudadanía (CC)' },
                      { value: 'NIT', label: 'NIT' }
                    ]}
                  />
                  <Input
                    label="Número de Identificación"
                    value={formData.cliente_nit}
                    onChange={e => setFormData({ ...formData, cliente_nit: e.target.value })}
                    placeholder={tipoIdentificacion === 'CC' ? '1234567890' : '900123456-7'}
                    required
                  />
                </div>
                <Input
                  label="Correo Electrónico"
                  type="email"
                  value={clienteEmail}
                  onChange={e => setClienteEmail(e.target.value)}
                  placeholder="cliente@ejemplo.com"
                />
                <Select
                  label="Ciudad de Destino"
                  value={ciudadDestino}
                  onChange={e => { setCiudadDestino(e.target.value); setCostoEnvio(0); setEnvioCalculado(false); }}
                  options={[
                    { value: '', label: 'Seleccionar ciudad...' },
                    ...ciudades.map(c => ({
                      value: c.code,
                      label: `${c.name}${c.department ? `, ${c.department}` : ''}`
                    }))
                  ]}
                />
                {ciudadDestino && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={handleCotizarEnvio}
                    disabled={cargandoEnvio}
                  >
                    <Truck className={`w-4 h-4 mr-2 ${cargandoEnvio ? 'animate-pulse' : ''}`} />
                    {cargandoEnvio ? 'Cotizando...' : envioCalculado ? `Envío: ${formatCurrency(costoEnvio)}` : 'Cotizar Envío'}
                  </Button>
                )}
                <div className="bg-white/5 p-4 rounded-2xl border border-white/5">
                  <label className="text-xs font-bold text-white/40 uppercase tracking-widest mb-3 block">
                    💳 Método de Pago
                  </label>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => { setPaymentMethod('EXTERNAL_PAYMENT'); setCostoEnvio(0); setEnvioCalculado(false); anticipoSigueEnvioRef.current = false; }}
                      className={`flex-1 py-3 px-4 rounded-xl text-sm font-medium transition-colors text-left ${
                        paymentMethod === 'EXTERNAL_PAYMENT'
                          ? 'bg-primary/20 text-primary border border-primary/30'
                          : 'bg-white/5 text-white/60 hover:bg-white/10 border border-transparent'
                      }`}
                    >
                      <span className="block font-bold">Ya Pagado</span>
                      <span className="block text-[10px] opacity-70 mt-0.5">El cliente ya pagó por otro medio</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => { setPaymentMethod('COD'); setCostoEnvio(0); setEnvioCalculado(false); }}
                      className={`flex-1 py-3 px-4 rounded-xl text-sm font-medium transition-colors text-left ${
                        paymentMethod === 'COD'
                          ? 'bg-primary/20 text-primary border border-primary/30'
                          : 'bg-white/5 text-white/60 hover:bg-white/10 border border-transparent'
                      }`}
                    >
                      <span className="block font-bold">Contra Entrega</span>
                      <span className="block text-[10px] opacity-70 mt-0.5">El transportador cobra al entregar</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-white/40 uppercase tracking-widest">Detalle de Factura</h4>
              <Button type="button" variant="secondary" size="sm" onClick={addItem}>
                <Plus className="w-4 h-4 mr-1" /> Añadir Fila
              </Button>
            </div>
            <div className="rounded-2xl border border-white/5 overflow-hidden">
              <table className="w-full">
                <thead className="bg-white/5 text-[10px] uppercase font-bold text-white/40 tracking-widest">
                  <tr>
                    <th className="px-4 py-3 text-left">Producto/Servicio</th>
                    <th className="px-4 py-3 w-20 text-center">Cant.</th>
                    <th className="px-4 py-3 w-32">Precio</th>
                    <th className="px-4 py-3 w-32 text-right">Subtotal</th>
                    <th className="px-4 py-3 w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {items.map((item, idx) => (
                    <tr key={idx}>
                      <td className="p-3 space-y-2">
                        <select
                          value={item.tipo_item}
                          onChange={e => handleSelectProducto(idx, e.target.value as 'inventario' | 'manual')}
                          className="w-full border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:border-primary/50 outline-none"
                        >
                          <option value="manual">✏️ Escribir manualmente</option>
                          <option value="inventario">📦 Del inventario</option>
                        </select>

                        {item.tipo_item === 'manual' ? (
                          <input
                            className="w-full bg-transparent border-b border-white/10 focus:border-primary/50 py-1 text-white text-sm"
                            placeholder="Descripción del producto o servicio"
                            value={item.descripcion}
                            onChange={e => updateItem(idx, 'descripcion', e.target.value)}
                            required
                          />
                        ) : (
                          <div className="space-y-2">
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={() => handleSelectProducto(idx, 'inventario', 'produto')}
                                className={`flex-1 py-2 px-3 rounded-lg text-xs font-medium transition-colors ${item.origen === 'produto' ? 'bg-primary/20 text-primary' : 'bg-white/5 text-white/60 hover:bg-white/10'}`}
                              >
                                <Package className="w-3 h-3 inline mr-1" /> Productos
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSelectProducto(idx, 'inventario', 'combo')}
                                className={`flex-1 py-2 px-3 rounded-lg text-xs font-medium transition-colors ${item.origen === 'combo' ? 'bg-primary/20 text-primary' : 'bg-white/5 text-white/60 hover:bg-white/10'}`}
                              >
                                <PackagePlus className="w-3 h-3 inline mr-1" /> Combos
                              </button>
                            </div>

                            {item.origen === 'produto' && (
                              <select
                                value={item.produto_id || ''}
                                onChange={e => handleSelectProducto(idx, 'inventario', 'produto', e.target.value)}
                                className="w-full bg-[#1a1a2e] border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:border-primary/50 outline-none [&>option]:bg-[#1a1a2e] [&>option]:text-white"
                              >
                                <option value="">Seleccionar producto...</option>
                                {productos.filter(p => p.quantidade_stock > 0 || p.quantidade_stock === undefined || p.venndelo_id).map(p => (
                                  <option key={p.id} value={p.id}>
                                    {p.nome} - {formatCurrency(p.preco)} {p.quantidade_stock !== undefined ? `(Stock: ${p.quantidade_stock})` : ''}
                                  </option>
                                ))}
                              </select>
                            )}

                            {item.origen === 'combo' && (
                              <select
                                value={item.combo_id || ''}
                                onChange={e => handleSelectProducto(idx, 'inventario', 'combo', e.target.value)}
                                className="w-full bg-[#1a1a2e] border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:border-primary/50 outline-none [&>option]:bg-[#1a1a2e] [&>option]:text-white"
                              >
                                <option value="">Seleccionar combo...</option>
                                {combos.filter(c => c.activo && c.quantidade_stock > 0).map(c => (
                                  <option key={c.id} value={c.id}>
                                    {c.nome} ({c.productos.length} productos) - {formatCurrency(c.preco)} (Stock: {c.quantidade_stock})
                                  </option>
                                ))}
                              </select>
                            )}

                            {item.descripcion && (
                              <div className="text-xs text-white/60 bg-white/5 px-3 py-2 rounded-lg">
                                {item.descripcion}
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="p-2"><input type="number" className="w-full bg-transparent border-none focus:ring-0 text-white text-center" value={item.quantidade} min="1" step="1" onChange={e => updateItem(idx, 'quantidade', parseInt(e.target.value) || 0)} required /></td>
                      <td className="p-2"><input type="number" className="w-full bg-transparent border-none focus:ring-0 text-white" value={item.precio} step="1" onChange={e => updateItem(idx, 'precio', Math.round(parseFloat(e.target.value) || 0))} required /></td>
                      <td className="px-4 py-2 text-right font-mono text-white">{formatCurrency(item.quantidade * item.precio)}</td>
                      <td className="p-2">
                        {items.length > 1 && <button type="button" onClick={() => removeItem(idx)} className="text-white/20 hover:text-red-400"><X className="w-4 h-4" /></button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="flex flex-col md:flex-row gap-6">
            <div className="flex-1">
              <label className="text-xs font-bold text-white/40 uppercase mb-2 block">Observaciones</label>
              <textarea value={notas} onChange={e => setNotas(e.target.value)} className="w-full h-32 bg-white/5 border border-white/10 rounded-2xl p-4 text-white focus:border-primary/50 outline-none transition-colors" />
            </div>
            <div className="w-full md:w-72 bg-primary/5 p-6 rounded-3xl border border-primary/10 space-y-3">
              <div className="flex justify-between text-white/40 text-sm">
                <span>Subtotal:</span>
                <span>{formatCurrency(subtotal)}</span>
              </div>
              {tipoPedido === 'nacional' && (costoEnvio > 0 || cargandoEnvio) && (
                <div className="flex justify-between text-white/40 text-sm">
                  <span>Envío:</span>
                  <span className={envioCalculado ? 'text-green-400' : 'text-white/20'}>
                    {cargandoEnvio ? 'Calculando...' : formatCurrency(costoEnvio)}
                  </span>
                </div>
              )}
              <div className="flex flex-col gap-1 pb-2 border-b border-white/5">
                <label className="text-[10px] font-bold text-white/40 uppercase tracking-widest">Descuento Manual</label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-white/40 text-xs">$</span>
                  <input
                    type="number"
                    value={descuento}
                    min="0"
                    onChange={e => {
                      setDescuento(Math.max(0, parseFloat(e.target.value) || 0));
                      // El descuento cambia el valor declarado y por tanto el flete:
                      // invalidar la cotización para que se recalcule (queda en gris).
                      if (tipoPedido === 'nacional') setEnvioCalculado(false);
                    }}
                    className="w-full pl-6 pr-3 py-1.5 bg-white/5 border border-white/10 rounded-xl text-sm text-white focus:border-primary/50 outline-none transition-colors"
                  />
                </div>
                {sugerirAnticipo && (
                  <div className="mt-1 rounded-xl border border-yellow-500/30 bg-yellow-500/10 p-2.5 text-[11px] text-yellow-200 leading-relaxed">
                    <p>
                      ¿El cliente pagó el envío por adelantado? Usa <strong>Anticipo de envío</strong> en vez de descuento:
                      el descuento baja el valor declarado y cambia el costo del envío.
                    </p>
                    <button
                      type="button"
                      onClick={usarAnticipoEnLugarDeDescuento}
                      className="mt-1.5 px-2.5 py-1 rounded-lg bg-yellow-500/20 text-yellow-100 font-bold hover:bg-yellow-500/30"
                    >
                      Usar anticipo
                    </button>
                  </div>
                )}
              </div>
              {aplicaAnticipo && (
                <div className="flex flex-col gap-1 pb-2 border-b border-white/5">
                  <div className="flex items-center justify-between">
                    <label className="text-[10px] font-bold text-white/40 uppercase tracking-widest">Anticipo de envío</label>
                    {costoEnvio > 0 && (
                      <button
                        type="button"
                        onClick={() => { anticipoSigueEnvioRef.current = false; setAnticipoEnvio(Math.round(costoEnvio)); }}
                        className="text-[10px] font-bold text-primary hover:underline"
                        title="El cliente pagó exactamente el envío cotizado"
                      >
                        = envío cotizado
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-white/40 text-xs">$</span>
                    <input
                      type="number"
                      value={anticipoEnvio}
                      onChange={e => { anticipoSigueEnvioRef.current = false; setAnticipoEnvio(Math.max(0, parseFloat(e.target.value) || 0)); }}
                      className="w-full pl-6 pr-3 py-1.5 bg-white/5 border border-white/10 rounded-xl text-sm text-white focus:border-primary/50 outline-none transition-colors"
                    />
                  </div>
                  <span className="text-[10px] text-white/30">Ya pagado por el cliente. No cambia el precio del producto.</span>
                </div>
              )}
              <div className="flex justify-between text-xl font-bold text-white pt-1">
                <span>Total:</span>
                <span className="text-primary">{formatCurrency(total)}</span>
              </div>
              {aplicaAnticipo && anticipoEnvio > 0 && (
                <>
                  <div className="flex justify-between text-white/40 text-sm">
                    <span>Anticipo:</span>
                    <span>-{formatCurrency(anticipoEnvio)}</span>
                  </div>
                  <div className="flex justify-between text-sm font-bold text-white">
                    <span>A cobrar contra entrega:</span>
                    <span className="text-primary">{formatCurrency(saldoACobrar)}</span>
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="flex justify-end gap-3">
            <Button variant="secondary" type="button" onClick={() => setShowNueva(false)}>Cancelar</Button>
            <Button type="submit" size="lg" loading={submitting || creatingVenndelo} disabled={submitting || creatingVenndelo}>
              {creatingVenndelo ? 'Creando envío...' : submitting ? 'Emitiendo...' : 'Emitir Factura'}
            </Button>
          </div>
        </form>
      </Modal>

      {showAnular && (
        <Modal show={!!showAnular} onClose={cerrarAnular} title="Anular Factura" size="md">
          <div className="space-y-4">
            <p className="text-white/60">¿Deseas anular la factura <strong>{showAnular.numero}</strong>? Esta acción es irreversible.</p>
            {showAnular.tipo_pedido === 'nacional' && showAnular.venndelo_order_id && !anularError && (
              <p className="text-xs text-white/50">Primero se cancelará el pedido en Venndelo; la factura solo se anula si Venndelo confirma la cancelación.</p>
            )}
            <Input label="Motivo de Anulación" value={motivoAnulacion} onChange={e => setMotivoAnulacion(e.target.value)} required />
            {anularError && (
              <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300 leading-relaxed">
                ⚠️ {anularError}
              </div>
            )}
            <div className="flex justify-end gap-3 pt-4">
              <Button variant="secondary" onClick={cerrarAnular} disabled={anulando}>Salir</Button>
              <Button variant="danger" onClick={handleAnular} loading={anulando}>
                {anularError ? 'Anular de todas formas' : 'Confirmar Anulación'}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {confirmarReintento && (
        <Modal show={!!confirmarReintento} onClose={() => setConfirmarReintento(null)} title="Crear pedido en Venndelo" size="md">
          <div className="space-y-4">
            <p className="text-white/70 text-sm leading-relaxed">
              Antes de crear el pedido de la factura <strong>{confirmarReintento.numero}</strong>, revisa en el panel de Venndelo que no exista ya:
              un intento anterior pudo haberlo creado aunque la app mostró un error. Si existe, no lo crees de nuevo (se duplicaría el envío y el cobro).
            </p>
            <div className="flex justify-end gap-3 pt-2">
              <Button variant="secondary" onClick={() => setConfirmarReintento(null)}>Cancelar</Button>
              <Button
                onClick={() => {
                  const factura = confirmarReintento;
                  setConfirmarReintento(null);
                  handleCrearPedidoPendiente(factura);
                }}
                disabled={creatingVenndelo}
              >
                Ya revisé, crear pedido
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {showExport && (
        <Modal show={showExport} onClose={() => setShowExport(false)} title="Exportar Datos" size="sm">
          <div className="grid grid-cols-1 gap-3">
            <Button variant="secondary" onClick={() => handleExportar('excel')}>Exportar a Excel (.xlsx)</Button>
            <Button variant="secondary" onClick={() => handleExportar('csv')}>Exportar a CSV (.csv)</Button>
          </div>
        </Modal>
      )}

      <Modal
        show={showVenndeloSuccess}
        onClose={() => setShowVenndeloSuccess(false)}
        title="✅ Pedido Creado en Venndelo"
        size="md"
      >
        <div className="space-y-6 text-center">
          <div className="bg-primary/10 p-6 rounded-2xl border border-primary/20">
            <p className="text-3xl mb-3">✅</p>
            <p className="text-white/90 text-lg font-medium">
              Factura <strong className="text-primary">{venndeloResult?.factura?.numero}</strong> creada
              y pedido registrado en <strong>Venndelo</strong> correctamente.
            </p>
            <div className="flex items-center justify-center gap-4 mt-4 text-sm">
              <span className="px-3 py-1 bg-white/10 rounded-lg text-white/60">
                {venndeloResult?.factura?.payment_method_code === 'COD' ? '💰 Contra Entrega' : '💳 Ya Pagado'}
              </span>
              {venndeloResult?.tracking && (
                <span className="px-3 py-1 bg-white/10 rounded-lg text-white/60">
                  📦 Tracking: <span className="text-white font-mono">{venndeloResult.tracking}</span>
                </span>
              )}
            </div>
            {!venndeloResult?.labelUrl && venndeloResult?.factura?.venndelo_order_id && (
              <p className="text-xs text-white/50 mt-4">
                Si deseas generar la guía de envío, puedes hacerlo desde el botón <strong className="text-white/70">Guía</strong> en el historial de facturas.
              </p>
            )}
          </div>

          <div className="flex flex-col gap-3">
            <Button
              onClick={() => venndeloResult?.factura && gerarPDFFactura(venndeloResult.factura)}
            >
              <FileText className="w-4 h-4 mr-2" />
              Descargar PDF Factura
            </Button>
            {venndeloResult?.labelUrl ? (
              <Button
                variant="secondary"
                onClick={async () => {
                  if (venndeloResult.factura?.venndelo_label_local_path) {
                    await openLocalGuide(venndeloResult.factura.venndelo_label_local_path);
                  } else {
                    await openExternalUrl(venndeloResult.labelUrl);
                  }
                }}
              >
                <Truck className="w-4 h-4 mr-2" />
                Abrir Guía de Envío
              </Button>
            ) : venndeloResult?.factura?.venndelo_order_id ? (
              <Button
                variant="ghost"
                onClick={() => openExternalUrl('https://app.venndelo.com/orders')}
              >
                <Truck className="w-4 h-4 mr-2" />
                Ir al panel de Venndelo
              </Button>
            ) : null}
          </div>

          <p className="text-xs text-white/30">
            Puedes cerrar esta ventana y descargar los documentos después desde el historial.
          </p>
        </div>
      </Modal>

      <Modal
        show={showVenndeloOrder}
        onClose={() => setShowVenndeloOrder(false)}
        title="📦 Detalles del Pedido Venndelo"
        size="lg"
      >
        {venndeloOrderLoading ? (
          <div className="text-center py-12 text-white/40">Cargando información del pedido...</div>
        ) : venndeloOrderInfo?.error ? (
          <div className="space-y-4">
            <p className="text-white/60">
              {venndeloOrderInfo.message || 'No se pudo obtener la información del pedido desde Venndelo.'}
            </p>
            <div className="bg-surface p-4 rounded-2xl space-y-2">
              <p className="text-sm text-white/40">Order ID local:</p>
              <p className="text-sm text-white font-mono">{venndeloOrderInfo.factura?.venndelo_order_id}</p>
              {venndeloOrderInfo.factura?.venndelo_tracking && (
                <>
                  <p className="text-sm text-white/40">Tracking:</p>
                  <p className="text-sm text-white font-mono">{venndeloOrderInfo.factura.venndelo_tracking}</p>
                </>
              )}
            </div>
            <Button variant="secondary" onClick={() => openExternalUrl('https://app.venndelo.com/orders')}>
              <ExternalLink className="w-4 h-4 mr-2" /> Ir al panel de Venndelo
            </Button>
          </div>
        ) : venndeloOrderInfo ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="bg-surface p-4 rounded-2xl space-y-1">
                <p className="text-xs text-white/40">Factura</p>
                <p className="text-white font-bold">{venndeloOrderInfo.factura.numero}</p>
              </div>
              <div className="bg-surface p-4 rounded-2xl space-y-1">
                <p className="text-xs text-white/40">Estado en Venndelo</p>
                <Badge variant={
                  venndeloOrderInfo.order?.status === 'CONFIRMED' || venndeloOrderInfo.order?.status === 'SUCCESS'
                    ? 'success' : 'warning'
                }>
                  {venndeloOrderInfo.order?.status || 'Desconocido'}
                </Badge>
              </div>
              <div className="bg-surface p-4 rounded-2xl space-y-1">
                <p className="text-xs text-white/40">Order ID</p>
                <p className="text-sm text-white font-mono text-xs break-all">
                  {venndeloOrderInfo.order?.id || venndeloOrderInfo.factura.venndelo_order_id}
                </p>
              </div>
              <div className="bg-surface p-4 rounded-2xl space-y-1">
                <p className="text-xs text-white/40">PIN</p>
                <p className="text-sm text-white font-mono">
                  {venndeloOrderInfo.order?.pin || venndeloOrderInfo.factura.venndelo_pin || '—'}
                </p>
              </div>
              <div className="bg-surface p-4 rounded-2xl space-y-1">
                <p className="text-xs text-white/40">Tracking</p>
                <p className="text-sm text-white font-mono">
                  {venndeloOrderInfo.order?.tracking || venndeloOrderInfo.factura.venndelo_tracking || '—'}
                </p>
              </div>
              <div className="bg-surface p-4 rounded-2xl space-y-1">
                <p className="text-xs text-white/40">Método de Pago</p>
                <p className="text-sm text-white">
                  {venndeloOrderInfo.factura.payment_method_code === 'COD' ? '💰 Contra Entrega' : '💳 Ya Pagado'}
                </p>
              </div>
            </div>

            <div className="bg-surface p-4 rounded-2xl space-y-1">
              <p className="text-xs text-white/40">Cliente</p>
              <p className="text-white">
                {venndeloOrderInfo.factura.cliente_nome} {venndeloOrderInfo.factura.cliente_apellido || ''}
              </p>
              <p className="text-sm text-white/60">{venndeloOrderInfo.factura.cliente_direccion}</p>
            </div>

            <div className="flex flex-col gap-2">
              {venndeloOrderInfo.factura.venndelo_label_url ? (
                <Button onClick={async () => {
                  if (venndeloOrderInfo.factura.venndelo_label_local_path) {
                    await openLocalGuide(venndeloOrderInfo.factura.venndelo_label_local_path, venndeloOrderInfo.factura.venndelo_label_url);
                  } else {
                    await openExternalUrl(venndeloOrderInfo.factura.venndelo_label_url);
                  }
                }}>
                  <Truck className="w-4 h-4 mr-2" /> Abrir Guía de Envío
                </Button>
              ) : (
                <Button variant="secondary" onClick={() => {
                  setShowVenndeloOrder(false);
                  handleRegenerateVenndeloLabel(venndeloOrderInfo.factura);
                }}>
                  <RefreshCw className="w-4 h-4 mr-2" /> Generar Guía de Envío
                </Button>
              )}
              {venndeloOrderInfo.order?.status === 'CANCELLED' && venndeloOrderInfo.factura?.estado === 'activa' && (
                <Button
                  variant="secondary"
                  disabled={creatingVenndelo}
                  onClick={async () => {
                    const facturaId = venndeloOrderInfo.factura.id;
                    desvincularPedidoVenndelo(facturaId);
                    setShowVenndeloOrder(false);
                    await handleCrearPedidoPendiente({ id: facturaId });
                  }}
                  title="El pedido vinculado está cancelado: quitar el vínculo y crear uno nuevo para esta factura"
                >
                  <RefreshCw className="w-4 h-4 mr-2" /> Desvincular y crear pedido nuevo
                </Button>
              )}
              <Button
                variant="ghost"
                onClick={() => openExternalUrl(`https://app.venndelo.com/orders/${venndeloOrderInfo.factura.venndelo_order_id}`)}
              >
                <ExternalLink className="w-4 h-4 mr-2" /> Ver en Venndelo
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Modal Confirmar venta sin existencias */}
      <Modal show={!!faltantes} onClose={() => setFaltantes(null)} title="No hay existencias suficientes" size="md">
        <div className="space-y-4">
          <p className="text-white/80">Esta venta pide más de lo que hay en inventario:</p>
          <ul className="space-y-2 max-h-[40vh] overflow-y-auto">
            {faltantes?.map((f, i) => (
              <li key={i} className="bg-yellow-500/10 border border-yellow-500/30 rounded-2xl p-3 text-sm text-white">
                <p className="font-bold">{f.nombre}</p>
                <p className="text-white/70">
                  Pide {f.pedido}, hay {f.disponible}: <b className="text-yellow-400">{f.falta === 1 ? 'falta 1 unidad' : `faltan ${f.falta} unidades`}</b>
                </p>
              </li>
            ))}
          </ul>
          <p className="text-sm text-white/50">
            Si continúas, el inventario de estos productos queda en 0. Si cancelas, no se guarda nada{tipoPedido === 'nacional' ? ' ni se crea el pedido en Venndelo' : ''}.
          </p>
          <div className="flex justify-end gap-3">
            <Button variant="secondary" onClick={() => setFaltantes(null)}>Cancelar</Button>
            <Button onClick={() => { setFaltantes(null); void enviarFactura(true); }}>Vender de todas formas</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
