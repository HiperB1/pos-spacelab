import { calcularSaldo, esFacturaAdeudada, estadoFacturas, motivoNoBorrarDomiciliario } from './abonos';
import { descartarDomicilios } from './despacho';
import { fechaLocalISO } from './fechas';
import { calcularFaltantes, describirFaltantes, type Faltante, type LineaVenta } from './existencias';
import type { Cliente, MateriaPrima, Subproducto, Produto, Combo, Factura, FacturaItem, StockDescontado, Configuracion, Domiciliario, Cotizacion, CotizacionItem, NotaCredito, NotaCreditoItem, Abono } from './types';

type DataStore = {
  configuracion: Configuracion;
  clientes: Cliente[];
  materias_primas: MateriaPrima[];
  subproductos: Subproducto[];
  productos: Produto[];
  producto_componentes: { id: string; produto_id: string; subproduto_id: string; quantidade_necesaria: number }[];
  combos: Combo[];
  facturas: Factura[];
  factura_items: FacturaItem[];
  domiciliarios: Domiciliario[];
  abonos: Abono[];
  cotizaciones: Cotizacion[];
  cotizacion_items: CotizacionItem[];
  notas_credito: NotaCredito[];
  nota_credito_items: NotaCreditoItem[];
};

const defaultData: DataStore = {
  configuracion: {
    id: 1,
    prefijo: 'DG-',
    empresa_nome: '',
    empresa_nit: '',
    empresa_direccion: '',
    empresa_telefono: '',
    empresa_email: '',
    siguiente_numero: 1,
    siguiente_numero_cotizacion: 1,
    meta_mensual: 10000000,
    dias_laborables: 25
  },
  clientes: [],
  materias_primas: [],
  subproductos: [],
  productos: [],
  producto_componentes: [],
  combos: [],
  facturas: [],
  factura_items: [],
  domiciliarios: [],
  abonos: [],
  cotizaciones: [],
  cotizacion_items: [],
  notas_credito: [],
  nota_credito_items: []
};

let store: DataStore = JSON.parse(JSON.stringify(defaultData));
let initialized = false;

const CLAVE_DB = 'dg_facturacion_db';
const CLAVE_RESERVA = 'dg_reserva_espacio';
const TAMANO_RESERVA = 8 * 1024;

/** Texto tal como quedó en disco la última vez que se leyó o se guardó con éxito. */
let ultimoGuardado: string | null = null;

/** No se pudo escribir en el almacenamiento: la operación no quedó registrada. */
export class ErrorGuardado extends Error {
  constructor(causa?: unknown) {
    super('No se guardó: el almacenamiento está lleno o no disponible. La operación no quedó registrada.');
    this.name = 'ErrorGuardado';
    console.error('[database] Error al guardar en localStorage:', causa);
  }
}

function emitir(evento: 'db-save-error' | 'db-save-ok') {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(evento));
}

function leerStore(raw: string | null): DataStore {
  const base: DataStore = JSON.parse(JSON.stringify(defaultData));
  if (!raw) return base;
  try {
    // defaultData spread primero para garantizar que colecciones nuevas aparezcan
    // aunque el JSON guardado sea de una versión anterior que no las tenía
    return { ...base, ...JSON.parse(raw) };
  } catch {
    return base;
  }
}

export async function initDatabase(): Promise<void> {
  if (initialized) return;
  liberarReserva(); // pudo quedar si la app se cerró en medio de un pedido
  ultimoGuardado = localStorage.getItem(CLAVE_DB);
  store = leerStore(ultimoGuardado);
  initialized = true;
}

/** Escribe en disco o lanza ErrorGuardado (y avisa a la UI con un aviso fijo). */
function escribir(datos: DataStore) {
  const raw = JSON.stringify(datos);
  try {
    localStorage.setItem(CLAVE_DB, raw);
  } catch (e) {
    emitir('db-save-error');
    throw new ErrorGuardado(e);
  }
  ultimoGuardado = raw;
  emitir('db-save-ok');
}

/** Devuelve la memoria a lo que hay en disco, sin cambiar los arreglos que la UI ya tenga. */
function deshacer() {
  const previo = leerStore(ultimoGuardado) as Record<string, any>;
  const actual = store as Record<string, any>;
  for (const clave of Object.keys(previo)) {
    if (Array.isArray(actual[clave]) && Array.isArray(previo[clave])) {
      actual[clave].length = 0;
      for (const fila of previo[clave]) actual[clave].push(fila);
    } else {
      actual[clave] = previo[clave];
    }
  }
}

/**
 * Si otra ventana guardó desde la última vez, toma sus datos antes de operar: así no se
 * sobrescriben sus cambios ni se repiten números. Devuelve si había algo nuevo.
 */
export function recargarSiCambio(): boolean {
  const raw = localStorage.getItem(CLAVE_DB);
  if (!raw || raw === ultimoGuardado) return false;
  try {
    JSON.parse(raw);
  } catch {
    return false; // texto dañado: se conserva lo que hay en memoria
  }
  store = leerStore(raw);
  ultimoGuardado = raw;
  return true;
}

let enCurso = false;
let hayCambios = false;

/**
 * Ejecuta una operación completa con un solo guardado al final. Si algo falla (una
 * validación o la escritura), la memoria vuelve al estado anterior y el error sube al
 * llamador, así nunca se llega al mensaje de éxito. Las llamadas anidadas se suman a la
 * operación externa.
 */
export function enTransaccion<T>(operacion: () => T): T {
  if (enCurso) return operacion();
  recargarSiCambio();
  enCurso = true;
  hayCambios = false;
  try {
    const resultado = operacion();
    if (hayCambios) escribir(store);
    return resultado;
  } catch (e) {
    deshacer();
    throw e;
  } finally {
    enCurso = false;
  }
}

function transaccion<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  return (...args) => enTransaccion(() => fn(...args));
}

/** Marca que la operación en curso cambió datos; se escriben al terminar la transacción. */
function save() {
  hayCambios = true;
}

/**
 * Aparta espacio antes de crear o cancelar algo en Venndelo, para que después quepa el
 * registro local. Lanza ErrorGuardado si no hay espacio. Siempre se libera con liberarReserva().
 */
export function reservarEspacio(): void {
  try {
    localStorage.setItem(CLAVE_RESERVA, 'x'.repeat(TAMANO_RESERVA));
  } catch (e) {
    emitir('db-save-error');
    throw new ErrorGuardado(e);
  }
}

export function liberarReserva(): void {
  try {
    localStorage.removeItem(CLAVE_RESERVA);
  } catch { /* almacenamiento no disponible: no hay nada que liberar */ }
}

/**
 * Snapshot profundo del store completo (todas las colecciones) para backup.
 * A diferencia de getFacturas(), NO embebe items: el blob refleja el store tal
 * cual se persiste, garantizando un round-trip sin pérdida.
 */
export function exportRawStore(): DataStore {
  return JSON.parse(JSON.stringify(store));
}

/**
 * Reemplaza el store completo desde un backup y lo persiste. Hace merge con
 * defaultData (incluida configuracion en profundidad) para tolerar backups de
 * versiones anteriores a las que les falten colecciones o campos nuevos.
 * Descarta cualquier `items` embebido en facturas: getFacturas los re-deriva
 * de factura_items, y persistirlos duplicaría datos.
 */
export function replaceStore(data: Partial<DataStore>): void {
  const merged: DataStore = {
    ...JSON.parse(JSON.stringify(defaultData)),
    ...data,
    configuracion: { ...defaultData.configuracion, ...(data.configuracion || {}) },
  };
  if (Array.isArray(merged.facturas)) {
    merged.facturas = merged.facturas.map((f: any) => {
      if (f && typeof f === 'object' && 'items' in f) {
        const { items, ...rest } = f;
        return rest;
      }
      return f;
    });
  }
  escribir(merged); // primero el disco: si no cabe, la memoria no cambia
  store = merged;
  initialized = true;
}

export function getConfiguracion(): Configuracion {
  return store.configuracion;
}

export const updateConfiguracion = transaccion(function updateConfiguracion(data: Partial<Configuracion>) {
  store.configuracion = { ...store.configuracion, ...data };
  save();
});

export function getClientes(): Cliente[] {
  return store.clientes;
}

export function getCliente(id: string): Cliente | undefined {
  return store.clientes.find(c => c.id === id);
}

export const addCliente = transaccion(function addCliente(data: Omit<Cliente, 'id'>): Cliente {
  const id = crypto.randomUUID();
  const cliente: Cliente = { ...data, id };
  store.clientes.push(cliente);
  save();
  return cliente;
});

export const updateCliente = transaccion(function updateCliente(id: string, data: Partial<Cliente>): void {
  const idx = store.clientes.findIndex(c => c.id === id);
  if (idx >= 0) {
    store.clientes[idx] = { ...store.clientes[idx], ...data };
    save();
  }
});

export const deleteCliente = transaccion(function deleteCliente(id: string): void {
  store.clientes = store.clientes.filter(c => c.id !== id);
  save();
});

export function getMateriasPrimas(): MateriaPrima[] {
  return store.materias_primas;
}

export const addMateriaPrima = transaccion(function addMateriaPrima(data: Omit<MateriaPrima, 'id'>): MateriaPrima {
  const id = crypto.randomUUID();
  const item: MateriaPrima = { ...data, id };
  store.materias_primas.push(item);
  save();
  return item;
});

export const updateMateriaPrima = transaccion(function updateMateriaPrima(id: string, data: Partial<MateriaPrima>): void {
  const idx = store.materias_primas.findIndex(m => m.id === id);
  if (idx >= 0) {
    store.materias_primas[idx] = { ...store.materias_primas[idx], ...data };
    save();
  }
});

export const deleteMateriaPrima = transaccion(function deleteMateriaPrima(id: string): void {
  store.materias_primas = store.materias_primas.filter(m => m.id !== id);
  save();
});

export function getSubproductos(): Subproducto[] {
  return store.subproductos;
}

export function getSubproduto(id: string): Subproducto | undefined {
  return store.subproductos.find(s => s.id === id);
}

export const addSubproduto = transaccion(function addSubproduto(data: Omit<Subproducto, 'id'>): Subproducto {
  const id = crypto.randomUUID();
  const item: Subproducto = { ...data, id };
  store.subproductos.push(item);
  save();
  return item;
});

export const updateSubproduto = transaccion(function updateSubproduto(id: string, data: Partial<Subproducto>): void {
  const idx = store.subproductos.findIndex(s => s.id === id);
  if (idx >= 0) {
    store.subproductos[idx] = { ...store.subproductos[idx], ...data };
    save();
  }
});

export const deleteSubproduto = transaccion(function deleteSubproduto(id: string): void {
  store.subproductos = store.subproductos.filter(s => s.id !== id);
  save();
});

export function getProdutos(): Produto[] {
  return store.productos;
}

export function getProduto(id: string): Produto | undefined {
  return store.productos.find(p => p.id === id);
}

export const addProduto = transaccion(function addProduto(data: Omit<Produto, 'id'>): Produto {
  const id = crypto.randomUUID();
  const item: Produto = { ...data, id };
  store.productos.push(item);
  save();
  return item;
});

export const updateProductRow = transaccion(function updateProductRow(id: string, data: Partial<Produto>): void {
  const idx = store.productos.findIndex(p => p.id === id);
  if (idx >= 0) {
    store.productos[idx] = { ...store.productos[idx], ...data };
    save();
  }
});

export const deleteProductRow = transaccion(function deleteProductRow(id: string): void {
  store.productos = store.productos.filter(p => p.id !== id);
  store.producto_componentes = store.producto_componentes.filter(c => c.produto_id !== id);
  save();
});

// Por default filtra inactivos: solo InventarioCombos necesita ver todos (includeInactive=true)
export function getCombos(includeInactive = false): Combo[] {
  if (includeInactive) return store.combos;
  return store.combos.filter(c => c.activo);
}

export function getCombo(id: string): Combo | undefined {
  return store.combos.find(c => c.id === id);
}

export const addCombo = transaccion(function addCombo(data: Omit<Combo, 'id' | 'created_at'>): Combo {
  const id = crypto.randomUUID();
  const item: Combo = { ...data, id, created_at: new Date().toISOString() };
  store.combos.push(item);
  save();
  return item;
});

export const updateCombo = transaccion(function updateCombo(id: string, data: Partial<Combo>): void {
  const idx = store.combos.findIndex(c => c.id === id);
  if (idx >= 0) {
    store.combos[idx] = { ...store.combos[idx], ...data };
    save();
  }
});

// Soft delete: se preserva para mantener integridad de facturas históricas que lo referencian
export const deleteCombo = transaccion(function deleteCombo(id: string): void {
  const idx = store.combos.findIndex(c => c.id === id);
  if (idx >= 0) {
    store.combos[idx].activo = false;
    save();
  }
});

export const adjustComboStock = transaccion(function adjustComboStock(id: string, cantidad: number): void {
  const idx = store.combos.findIndex(c => c.id === id);
  if (idx >= 0) {
    store.combos[idx].quantidade_stock = Math.max(0, store.combos[idx].quantidade_stock + cantidad);
    save();
  }
});

export function getComponentes(produtoId: string): any[] {
  return store.producto_componentes
    .filter(c => c.produto_id === produtoId)
    .map(c => {
      const sp = store.subproductos.find(s => s.id === c.subproduto_id);
      return {
        id: c.id,
        subproduto_id: c.subproduto_id,
        subproduto_nome: sp?.nome || '',
        quantidade_necesaria: c.quantidade_necesaria,
        subproduto_quantidade: sp?.quantidade || 0
      };
    });
}

export const addComponente = transaccion(function addComponente(produtoId: string, subprodutoId: string, quantidade: number): void {
  store.producto_componentes.push({
    id: crypto.randomUUID(),
    produto_id: produtoId,
    subproduto_id: subprodutoId,
    quantidade_necesaria: quantidade
  });
  save();
});

export const removeComponente = transaccion(function removeComponente(id: string): void {
  store.producto_componentes = store.producto_componentes.filter(c => c.id !== id);
  save();
});

// Retorna false (sin lanzar error) cuando el stock quedaría negativo;
// el caller muestra el mensaje al usuario
export const adjustSubproductoStock = transaccion(function adjustSubproductoStock(id: string, amount: number): boolean {
  const idx = store.subproductos.findIndex(s => s.id === id);
  if (idx >= 0) {
    if (store.subproductos[idx].quantidade + amount < 0) return false;
    store.subproductos[idx].quantidade += amount;
    save();
    return true;
  }
  return false;
});

export const adjustProdutoStock = transaccion(function adjustProdutoStock(id: string, amount: number): boolean {
  const idx = store.productos.findIndex(p => p.id === id);
  if (idx >= 0) {
    if ((store.productos[idx].quantidade_stock || 0) + amount < 0) return false;
    store.productos[idx].quantidade_stock = (store.productos[idx].quantidade_stock || 0) + amount;
    save();
    return true;
  }
  return false;
});

export const assembleProduto = transaccion(function assembleProduto(produtoId: string, cantidad: number): { success: boolean; message: string } {
  const componentes = getComponentes(produtoId);
  
  // Check if enough stock
  for (const comp of componentes) {
    if (comp.subproduto_quantidade < comp.quantidade_necesaria * cantidad) {
      return { success: false, message: `No hay suficiente stock de: ${comp.subproduto_nome}` };
    }
  }
  
  // Subtract from subproducts
  for (const comp of componentes) {
    adjustSubproductoStock(comp.subproduto_id, -(comp.quantidade_necesaria * cantidad));
  }
  
  // Add to product
  adjustProdutoStock(produtoId, cantidad);
  
  return { success: true, message: `Ensamblado(s) ${cantidad} unidad(es) correctamente` };
});

export const disassembleProduto = transaccion(function disassembleProduto(produtoId: string, cantidad: number): { success: boolean; message: string } {
  const p = getProduto(produtoId);
  if (!p || (p.quantidade_stock || 0) < cantidad) {
    return { success: false, message: 'No hay suficiente stock del producto' };
  }
  
  const componentes = getComponentes(produtoId);
  
  // Add to subproducts
  for (const comp of componentes) {
    adjustSubproductoStock(comp.subproduto_id, comp.quantidade_necesaria * cantidad);
  }
  
  // Subtract from product
  adjustProdutoStock(produtoId, -cantidad);
  
  return { success: true, message: `Desarmado(s) ${cantidad} unidad(es) correctamente` };
});

export function getFacturas(): any[] {
  return store.facturas.map(f => ({
    ...f,
    items: store.factura_items.filter(i => i.factura_id === f.id)
  }));
}

export function getFactura(id: string): any {
  const f = store.facturas.find(fa => fa.id === id);
  if (!f) return undefined;
  return { ...f, items: store.factura_items.filter(i => i.factura_id === id) };
}

/** Consecutivo de la próxima factura. Salta los que ya existan para no repetir un número. */
function siguienteConsecutivo(): { consecutivo: number; numero: string } {
  const { prefijo, siguiente_numero } = store.configuracion;
  const usados = new Set(store.facturas.map(f => f.numero));
  let consecutivo = siguiente_numero;
  const formatear = () => `${prefijo}${consecutivo.toString().padStart(5, '0')}`;
  while (usados.has(formatear())) consecutivo++;
  return { consecutivo, numero: formatear() };
}

/** Productos y combos que no alcanzan para esta venta. Vacío si hay de todo. */
export function getFaltantesStock(items: LineaVenta[]): Faltante[] {
  return calcularFaltantes(items, store.productos, store.combos);
}

/**
 * Descuenta una línea vendida y devuelve lo que se descontó de verdad: si no alcanza, baja a 0
 * y no más. Se guarda en la línea para que anularFactura() devuelva exactamente eso.
 */
function descontarStock(item: LineaVenta): StockDescontado[] {
  const descontado: StockDescontado[] = [];
  const descontar = (tipo: StockDescontado['tipo'], id: string, pedido: number) => {
    const fila = tipo === 'combo' ? getCombo(id) : getProduto(id);
    const quantidade = Math.min(pedido, Math.max(0, fila?.quantidade_stock || 0));
    if (quantidade <= 0) return;
    if (tipo === 'combo') adjustComboStock(id, -quantidade);
    else adjustProdutoStock(id, -quantidade);
    descontado.push({ tipo, id, quantidade });
  };

  if (item.tipo_item === 'produto' && item.produto_id) {
    descontar('produto', item.produto_id, item.quantidade);
  } else if (item.tipo_item === 'combo' && item.combo_id) {
    descontar('combo', item.combo_id, item.quantidade);
    for (const cp of getCombo(item.combo_id)?.productos ?? []) {
      descontar('produto', cp.produto_id, cp.quantidade * item.quantidade);
    }
  }
  return descontado;
}

export const createFactura = transaccion(function createFactura(data: any): any {
  const id = crypto.randomUUID();
  const { consecutivo, numero } = siguienteConsecutivo();
  
  for (const i of data.items || []) {
    if (!Number.isInteger(i.quantidade) || i.quantidade < 1) {
      throw new Error(`La cantidad de "${i.descripcion}" debe ser un número entero mayor o igual a 1.`);
    }
    if (!Number.isFinite(i.precio) || i.precio < 0) {
      throw new Error(`El precio de "${i.descripcion}" no puede ser negativo. Para rebajar el valor usa el campo Descuento.`);
    }
  }
  const subtotal = data.items.reduce((sum: number, i: any) => sum + (i.quantidade * i.precio), 0);
  const descuento = data.descuento || 0;
  if (!Number.isFinite(descuento) || descuento < 0) {
    throw new Error('El descuento no puede ser negativo.');
  }
  if (descuento > subtotal) {
    throw new Error('El descuento no puede superar el subtotal de los productos.');
  }
  const faltantes = getFaltantesStock(data.items);
  if (faltantes.length > 0 && !data.vender_sin_existencias) {
    throw new Error(`No hay existencias suficientes: ${describirFaltantes(faltantes)}. Confirma la venta para continuar.`);
  }
  const costoEnvio = data.costo_envio || 0;
  const iva = 0; // IVA no aplica en MySpace — el campo existe por compatibilidad
  const total = subtotal - descuento + costoEnvio;
  const anticipoEnvio = Number.isFinite(data.anticipo_envio) && data.anticipo_envio > 0 ? data.anticipo_envio : 0;
  
  const factura: Factura = {
    id,
    numero,
    cliente_id: data.cliente_id,
    cliente_nome: data.cliente_nome,
    cliente_apellido: data.cliente_apellido || '',
    cliente_celular: data.cliente_celular || '',
    cliente_email: data.cliente_email || '',
    cliente_nit: data.cliente_nit,
    tipo_identificacion: data.tipo_identificacion || 'CC',
    cliente_direccion: data.cliente_direccion,
    barrio_medellin: data.barrio_medellin || '',
    fecha: fechaLocalISO(),
    subtotal,
    iva,
    descuento,
    costo_envio: costoEnvio,
    total,
    ...(anticipoEnvio > 0 ? { anticipo_envio: anticipoEnvio } : {}),
    estado: 'activa',
    notas: data.notas || '',
    tipo_pedido: data.tipo_pedido || 'local',
    payment_method_code: data.payment_method_code || 'EXTERNAL_PAYMENT',
    ciudad_destino: data.ciudad_destino || '',
    estado_entrega: data.tipo_pedido === 'nacional' ? 'en_validacion' : 'pendiente'
  };
  
  store.facturas.push(factura);
  
  // Stock se descuenta al crear la factura, no al despachar.
  // anularFactura() hace el movimiento inverso si se cancela.
  const items: FacturaItem[] = data.items.map((i: any) => ({
    id: crypto.randomUUID(),
    factura_id: id,
    tipo_item: i.tipo_item || 'manual',
    produto_id: i.produto_id,
    combo_id: i.combo_id,
    descripcion: i.descripcion,
    quantidade: i.quantidade,
    precio: i.precio,
    total: i.quantidade * i.precio,
    stock_descontado: descontarStock(i)
  }));
  
  store.factura_items.push(...items);

  store.configuracion.siguiente_numero = consecutivo + 1;
  save();
  
  return { ...factura, items };
});

export const updateFacturaVenndelo = transaccion(function updateFacturaVenndelo(
  facturaId: string,
  data: {
    venndeloOrderId: string;
    tracking?: string;
    labelUrl?: string;
    pin?: string;
    status?: string;
    shipmentCreated?: boolean;
    venndeloLabelLocalPath?: string;
    /** Flete real de Venndelo: reconcilia costo_envio con lo que realmente se cobrará. */
    costoEnvio?: number;
    /** Total reconciliado (subtotal − descuento + flete real de Venndelo). */
    total?: number;
    /** Descuento ajustado para que la factura cuadre con el total de Venndelo. */
    descuento?: number;
  }
): void {
  const idx = store.facturas.findIndex(f => f.id === facturaId);
  if (idx >= 0) {
    const costoEnvioValido = typeof data.costoEnvio === 'number' && Number.isFinite(data.costoEnvio) && data.costoEnvio >= 0;
    const totalValido = typeof data.total === 'number' && Number.isFinite(data.total) && data.total >= 0;
    const descuentoValido = typeof data.descuento === 'number' && Number.isFinite(data.descuento);
    store.facturas[idx] = {
      ...store.facturas[idx],
      venndelo_order_id: data.venndeloOrderId,
      venndelo_tracking: data.tracking ?? store.facturas[idx].venndelo_tracking,
      venndelo_label_url: data.labelUrl ?? store.facturas[idx].venndelo_label_url,
      venndelo_pin: data.pin ?? store.facturas[idx].venndelo_pin,
      venndelo_status: data.status ?? store.facturas[idx].venndelo_status,
      venndelo_shipment_created: data.shipmentCreated ?? store.facturas[idx].venndelo_shipment_created,
      venndelo_label_local_path: data.venndeloLabelLocalPath ?? store.facturas[idx].venndelo_label_local_path,
      costo_envio: costoEnvioValido ? data.costoEnvio! : store.facturas[idx].costo_envio,
      total: totalValido ? data.total! : store.facturas[idx].total,
      descuento: descuentoValido ? data.descuento! : store.facturas[idx].descuento
    };
    save();
    console.log('[database] updateFacturaVenndelo: factura actualizada', {
      facturaId,
      facturaNumero: store.facturas[idx].numero,
      venndelo_order_id: store.facturas[idx].venndelo_order_id,
      venndelo_label_local_path: store.facturas[idx].venndelo_label_local_path
    });
  } else {
    console.warn('[database] updateFacturaVenndelo: factura NO encontrada', { facturaId });
  }
});

/**
 * Quita el vínculo con un pedido Venndelo (p. ej. una factura activa quedó ligada a un
 * pedido cancelado ajeno) para poder crearle uno nuevo.
 */
export const desvincularPedidoVenndelo = transaccion(function desvincularPedidoVenndelo(facturaId: string): void {
  const idx = store.facturas.findIndex(f => f.id === facturaId);
  if (idx < 0) return;
  const {
    venndelo_order_id, venndelo_tracking, venndelo_label_url, venndelo_pin,
    venndelo_status, venndelo_shipment_created, venndelo_label_local_path, ...resto
  } = store.facturas[idx];
  console.log('[database] desvincularPedidoVenndelo', { facturaId, venndelo_order_id });
  store.facturas[idx] = resto;
  save();
});

export const anularFactura = transaccion(function anularFactura(id: string, motivo: string): void {
  const idx = store.facturas.findIndex(f => f.id === id);
  if (idx >= 0) {
    // Guarda anti doble-anulación: revertir el stock dos veces inflaría el
    // inventario en silencio. La UI ya oculta el botón, pero esto protege la
    // capa de datos ante llamadas repetidas.
    if (store.facturas[idx].estado === 'anulada') {
      console.warn('[database] anularFactura: factura ya anulada, se ignora', { id });
      return;
    }
    const items = store.factura_items.filter(i => i.factura_id === id);
    
    for (const item of items) {
      if (item.stock_descontado) {
        for (const d of item.stock_descontado) {
          if (d.tipo === 'combo') adjustComboStock(d.id, d.quantidade);
          else adjustProdutoStock(d.id, d.quantidade);
        }
      // Facturas de versiones anteriores: no se sabe cuánto se descontó, se devuelve lo vendido.
      } else if (item.tipo_item === 'produto' && item.produto_id) {
        adjustProdutoStock(item.produto_id, item.quantidade);
      } else if (item.tipo_item === 'combo' && item.combo_id) {
        const combo = getCombo(item.combo_id);
        if (combo) {
          adjustComboStock(item.combo_id, item.quantidade);
          for (const cp of combo.productos) {
            adjustProdutoStock(cp.produto_id, cp.quantidade * item.quantidade);
          }
        }
      }
    }

    store.facturas[idx] = {
      ...store.facturas[idx],
      estado: 'anulada',
      motivo_anulacion: motivo,
      fecha_anulacion: fechaLocalISO()
    };
    save();
  }
});

export function getSiguienteNumero(): string {
  return siguienteConsecutivo().numero;
}

export function getStockMinimo(): { tipo: string; id: string; nome: string; quantidade: number; stock_minimo: number }[] {
  const items: { tipo: string; id: string; nome: string; quantidade: number; stock_minimo: number }[] = [];
  
  for (const mp of store.materias_primas) {
    if (mp.stock_minimo !== undefined && mp.quantidade_kg <= mp.stock_minimo) {
      items.push({
        tipo: 'materia_prima',
        id: mp.id,
        nome: mp.nome,
        quantidade: mp.quantidade_kg,
        stock_minimo: mp.stock_minimo
      });
    }
  }
  
  for (const sp of store.subproductos) {
    if (sp.stock_minimo !== undefined && sp.quantidade <= sp.stock_minimo) {
      items.push({
        tipo: 'subproducto',
        id: sp.id,
        nome: sp.nome,
        quantidade: sp.quantidade,
        stock_minimo: sp.stock_minimo
      });
    }
  }
  
  return items;
}

export function getSinStock(): { tipo: string; id: string; nome: string }[] {
  const items: { tipo: string; id: string; nome: string }[] = [];
  
  for (const mp of store.materias_primas) {
    if (mp.quantidade_kg <= 0) {
      items.push({ tipo: 'materia_prima', id: mp.id, nome: mp.nome });
    }
  }
  
  for (const sp of store.subproductos) {
    if (sp.quantidade <= 0) {
      items.push({ tipo: 'subproducto', id: sp.id, nome: sp.nome });
    }
  }
  
  return items;
}

export function getDomiciliarios(): Domiciliario[] {
  return store.domiciliarios || [];
}

export const addDomiciliario = transaccion(function addDomiciliario(data: Omit<Domiciliario, 'id'>): Domiciliario {
  const id = crypto.randomUUID();
  const domi: Domiciliario = { ...data, id };
  if (!store.domiciliarios) store.domiciliarios = [];
  store.domiciliarios.push(domi);
  save();
  return domi;
});

export const updateDomiciliario = transaccion(function updateDomiciliario(id: string, data: Partial<Domiciliario>): void {
  const idx = store.domiciliarios.findIndex(d => d.id === id);
  if (idx >= 0) {
    store.domiciliarios[idx] = { ...store.domiciliarios[idx], ...data };
    save();
  }
});

/** Por qué no se puede borrar el domiciliario, o null si no tiene nada pendiente. */
export function getMotivoNoBorrarDomiciliario(id: string): string | null {
  return motivoNoBorrarDomiciliario(id, store.facturas || [], store.abonos || []);
}

/**
 * Borrado lógico: deja de aparecer para despachar, pero se conservan el domiciliario y su
 * historial, y se puede reactivar. Lanza si tiene dinero o pedidos pendientes.
 */
export const deleteDomiciliario = transaccion(function deleteDomiciliario(id: string): void {
  const domi = store.domiciliarios.find(d => d.id === id);
  if (!domi) return;
  const motivo = getMotivoNoBorrarDomiciliario(id);
  if (motivo) throw new Error(`No se puede borrar a ${domi.nome}: ${motivo}.`);
  updateDomiciliario(id, { activo: false });
});

export const despacharFactura = transaccion(function despacharFactura(id: string, domiciliarioId: string): void {
  const fIdx = store.facturas.findIndex(f => f.id === id);
  const dObj = store.domiciliarios.find(d => d.id === domiciliarioId);
  
  if (fIdx >= 0 && dObj) {
    if (dObj.activo === false) throw new Error(`${dObj.nome} ya no está activo. Elige otro mensajero.`);
    store.facturas[fIdx] = {
      ...store.facturas[fIdx],
      estado_entrega: 'en_despacho',
      domiciliario_id: domiciliarioId,
      domiciliario_nome: dObj.nome,
      fecha_despacho: new Date().toISOString()
    };
    save();
  }
});

export const actualizarEstadoEntrega = transaccion(function actualizarEstadoEntrega(id: string, nuevoEstado: string): void {
  const fIdx = store.facturas.findIndex(f => f.id === id);
  
  if (fIdx >= 0) {
    const update: any = { estado_entrega: nuevoEstado };
    
    if (nuevoEstado === 'entregado') {
      update.fecha_entrega = new Date().toISOString();
    }
    
    store.facturas[fIdx] = {
      ...store.facturas[fIdx],
      ...update
    };
    save();
  }
});

export function getSaldosDomiciliarios(): { domiciliario: Domiciliario; saldoPendiente: number; facturasPendientes: number }[] {
  const domiciliarios = store.domiciliarios || [];
  const facturas = store.facturas || [];
  const abonos = store.abonos || [];
  
  return domiciliarios.filter(d => d.activo !== false).map(domi => {
    const facturasDomi = facturas.filter(f => esFacturaAdeudada(f, domi.id));
    const abonosDomi = abonos.filter(a => a.domiciliario_id === domi.id);
    return {
      domiciliario: domi,
      saldoPendiente: calcularSaldo(facturasDomi, abonosDomi),
      facturasPendientes: estadoFacturas(facturasDomi, abonosDomi).filter(e => !e.pagada).length
    };
  });
}

export function getFacturasDomiciliario(domiciliarioId: string): Factura[] {
  return (store.facturas || []).filter(f => esFacturaAdeudada(f, domiciliarioId))
    .sort((a, b) => new Date(b.fecha).getTime() - new Date(a.fecha).getTime());
}

/**
 * Guarda un abono. Si trae `factura_ids`, esas facturas quedan marcadas como pagadas.
 * Todo se escribe en un solo save().
 */
export const registrarAbono = transaccion(function registrarAbono(data: Omit<Abono, 'id'>): Abono {
  const abono: Abono = { ...data, id: crypto.randomUUID() };
  if (!store.abonos) store.abonos = [];
  store.abonos.push(abono);
  if (abono.factura_ids?.length) {
    const ids = new Set(abono.factura_ids);
    store.facturas = store.facturas.map(f => (ids.has(f.id) ? { ...f, pagada: true } : f));
  }
  save();
  return abono;
});

/**
 * Quita de la lista de despacho los domicilios pendientes (estado_entrega → 'descartado').
 * No anula facturas, no toca stock ni Venndelo. Devuelve cuántos se quitaron.
 */
export const descartarDomiciliosPendientes = transaccion(function descartarDomiciliosPendientes(ids?: string[]): number {
  const { facturas, descartados } = descartarDomicilios(store.facturas, new Date().toISOString(), ids);
  if (descartados > 0) {
    store.facturas = facturas;
    save();
  }
  return descartados;
});

export function getAbonosDomiciliario(domiciliarioId: string): Abono[] {
  return (store.abonos || [])
    .filter(a => a.domiciliario_id === domiciliarioId)
    .sort((a, b) => new Date(b.fecha).getTime() - new Date(a.fecha).getTime());
}

export function getCotizaciones(): any[] {
  return (store.cotizaciones || []).map(c => ({
    ...c,
    items: (store.cotizacion_items || []).filter(i => i.cotizacion_id === c.id)
  }));
}

export function getCotizacion(id: string): any {
  const c = store.cotizaciones.find(co => co.id === id);
  if (!c) return undefined;
  return { ...c, items: store.cotizacion_items.filter(i => i.cotizacion_id === id) };
}

export function getSiguienteNumeroCotizacion(): string {
  const prefijo = store.configuracion.prefijo;
  const numero = (store.configuracion.siguiente_numero_cotizacion || 1).toString().padStart(5, '0');
  return `${prefijo}COT-${numero}`;
}

export const createCotizacion = transaccion(function createCotizacion(data: any): any {
  const id = crypto.randomUUID();
  const prefijo = store.configuracion.prefijo;
  const numeroCot = (store.configuracion.siguiente_numero_cotizacion || 1).toString().padStart(5, '0');
  const numero = `${prefijo}COT-${numeroCot}`;
  
  const validezDias = data.validez_dias || 15;
  const fechaVencimiento = new Date();
  fechaVencimiento.setDate(fechaVencimiento.getDate() + validezDias);
  
  const subtotal = data.items.reduce((sum: number, i: any) => sum + (i.quantidade * i.precio), 0);
  const descuento = data.descuento || 0;
  const iva = 0;
  const costoEnvio = data.costo_envio || 0;
  const total = subtotal - descuento + costoEnvio;
  
  const cotizacion: Cotizacion = {
    id,
    numero,
    cliente_id: data.cliente_id,
    cliente_nome: data.cliente_nome,
    cliente_celular: data.cliente_celular || '',
    cliente_nit: data.cliente_nit,
    cliente_direccion: data.cliente_direccion,
    ciudad: data.ciudad,
    fecha: fechaLocalISO(),
    fecha_vencimiento: fechaLocalISO(fechaVencimiento),
    validez_dias: validezDias,
    subtotal,
    iva,
    descuento,
    costo_envio: costoEnvio,
    total,
    estado: 'abierta',
    notas: data.notas || ''
  };
  
  store.cotizaciones.push(cotizacion);
  
  const items: CotizacionItem[] = data.items.map((i: any) => ({
    id: crypto.randomUUID(),
    cotizacion_id: id,
    descripcion: i.descripcion,
    quantidade: i.quantidade,
    precio: i.precio,
    total: i.quantidade * i.precio
  }));
  
  store.cotizacion_items.push(...items);
  
  store.configuracion.siguiente_numero_cotizacion = (store.configuracion.siguiente_numero_cotizacion || 1) + 1;
  save();
  
  return { ...cotizacion, items };
});

export const updateCotizacionEstado = transaccion(function updateCotizacionEstado(id: string, estado: 'abierta' | 'aprobada' | 'rechazada' | 'vencida'): void {
  const idx = store.cotizaciones.findIndex(c => c.id === id);
  if (idx >= 0) {
    store.cotizaciones[idx] = { ...store.cotizaciones[idx], estado };
    save();
  }
});

export const deleteCotizacion = transaccion(function deleteCotizacion(id: string): void {
  store.cotizaciones = store.cotizaciones.filter(c => c.id !== id);
  store.cotizacion_items = store.cotizacion_items.filter(i => i.cotizacion_id !== id);
  save();
});

export function getNotasCredito(): any[] {
  return (store.notas_credito || []).map(nc => ({
    ...nc,
    items: (store.nota_credito_items || []).filter(i => i.nota_credito_id === nc.id)
  }));
}

export function getNotaCredito(id: string): any {
  const nc = store.notas_credito.find(n => n.id === id);
  if (!nc) return undefined;
  return { ...nc, items: store.nota_credito_items.filter(i => i.nota_credito_id === id) };
}

export function getSiguienteNumeroNotaCredito(): string {
  const prefijo = store.configuracion.prefijo;
  const numero = (store.configuracion.siguiente_numero_nota_credito || 1).toString().padStart(5, '0');
  return `${prefijo}NC-${numero}`;
}

export const createNotaCredito = transaccion(function createNotaCredito(data: any): any {
  const id = crypto.randomUUID();
  const prefijo = store.configuracion.prefijo;
  const numeroNC = (store.configuracion.siguiente_numero_nota_credito || 1).toString().padStart(5, '0');
  const numero = `${prefijo}NC-${numeroNC}`;
  
  const subtotal = data.items.reduce((sum: number, i: any) => sum + (i.quantidade * i.precio), 0);
  const descuento = data.descuento || 0;
  const iva = 0;
  const total = subtotal - descuento;
  
  const notaCredito: NotaCredito = {
    id,
    numero,
    factura_afectada_id: data.factura_afectada_id,
    factura_numero: data.factura_numero,
    cliente_nome: data.cliente_nome,
    cliente_nit: data.cliente_nit,
    cliente_direccion: data.cliente_direccion,
    fecha: fechaLocalISO(),
    subtotal,
    iva,
    descuento,
    total,
    motivo: data.motivo,
    observaciones: data.observaciones || ''
  };
  
  store.notas_credito.push(notaCredito);
  
  const items: NotaCreditoItem[] = data.items.map((i: any) => ({
    id: crypto.randomUUID(),
    nota_credito_id: id,
    descripcion: i.descripcion,
    quantidade: i.quantidade,
    precio: i.precio,
    total: i.quantidade * i.precio
  }));
  
  store.nota_credito_items.push(...items);
  
  store.configuracion.siguiente_numero_nota_credito = (store.configuracion.siguiente_numero_nota_credito || 1) + 1;
  save();
  
  return { ...notaCredito, items };
});

export const deleteNotaCredito = transaccion(function deleteNotaCredito(id: string): void {
  store.notas_credito = store.notas_credito.filter(nc => nc.id !== id);
  store.nota_credito_items = store.nota_credito_items.filter(i => i.nota_credito_id !== id);
  save();
});

export function getTransactionalCounts() {
  return {
    facturas: store.facturas.length,
    cotizaciones: store.cotizaciones.length,
    notas: store.notas_credito.length,
    abonos: store.abonos.length,
    domiciliarios: store.domiciliarios.length,
  };
}

export const resetTransactionalData = transaccion(function resetTransactionalData(): void {
  store.facturas = [];
  store.factura_items = [];
  store.cotizaciones = [];
  store.cotizacion_items = [];
  store.notas_credito = [];
  store.nota_credito_items = [];
  store.abonos = [];
  store.domiciliarios = [];
  store.configuracion.siguiente_numero = 1;
  save();
});

// Force re-export
export type { Cliente, MateriaPrima, Subproducto, Produto, Factura, FacturaItem, Configuracion, Domiciliario, Abono, Cotizacion, CotizacionItem, NotaCredito, NotaCreditoItem };