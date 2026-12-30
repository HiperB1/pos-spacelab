import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { crearAlmacen } from './pruebas';

const CLAVE = 'dg_facturacion_db';
let almacen: ReturnType<typeof crearAlmacen>;
let eventos: string[];
let db: typeof import('./database');

const venta = (extra = {}) => ({
  cliente_nome: 'Cliente de prueba',
  items: [{ descripcion: 'Soporte', quantidade: 1, precio: 50000 }],
  ...extra,
});
const enDisco = () => JSON.parse(almacen.datos.get(CLAVE)!);
const llenar = () => { almacen.cupo = 0; };
const vaciar = () => { almacen.cupo = Infinity; };

beforeEach(async () => {
  vi.resetModules();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  almacen = crearAlmacen();
  eventos = [];
  vi.stubGlobal('localStorage', almacen);
  vi.stubGlobal('window', { dispatchEvent: (e: Event) => { eventos.push(e.type); return true; } });
  db = await import('./database');
  await db.initDatabase();
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('almacenamiento lleno', () => {
  it('una factura que no cabe no se confirma y la memoria vuelve a lo guardado', () => {
    const p = db.addProduto({ nome: 'Soporte', descripcion: '', preco: 50000, custo: 0, quantidade_stock: 10 });
    db.createFactura(venta());
    const antes = db.exportRawStore();

    llenar();
    eventos = [];
    expect(() => db.createFactura(venta({
      items: [{ tipo_item: 'produto', produto_id: p.id, descripcion: 'Soporte', quantidade: 3, precio: 50000 }],
    }))).toThrow(db.ErrorGuardado);

    expect(eventos).toEqual(['db-save-error']);
    expect(db.exportRawStore()).toEqual(antes);
    expect(enDisco()).toEqual(antes);
  });

  it('al liberar espacio, la siguiente factura usa el número que quedó libre', () => {
    db.createFactura(venta());
    llenar();
    expect(() => db.createFactura(venta())).toThrow();
    vaciar();
    expect(db.createFactura(venta()).numero).toBe('DG-00002');
    expect(enDisco().facturas).toHaveLength(2);
    expect(eventos[eventos.length - 1]).toBe('db-save-ok');
  });

  it('una operación con varios pasos se guarda entera o nada', () => {
    // Cabe todo menos los últimos caracteres: un guardado a mitad de la operación sí entraría.
    const p = db.addProduto({ nome: 'Soporte', descripcion: '', preco: 1, custo: 0, quantidade_stock: 10 });
    const s = db.addSubproduto({ nome: 'Pieza', tipo: '', quantidade: 10, custo: 0 } as any);
    db.addComponente(p.id, s.id, 5);
    const antes = db.exportRawStore();
    let guardados = 0;
    const original = almacen.setItem;
    almacen.setItem = function (k, v) {
      if (++guardados > 1) throw new Error('lleno');
      original.call(this, k, v);
    };
    db.assembleProduto(p.id, 1);
    expect(guardados).toBe(1);
    expect(db.getProduto(p.id)!.quantidade_stock).toBe(11);
    expect(db.getSubproduto(s.id)!.quantidade).toBe(5);
    expect(() => db.disassembleProduto(p.id, 1)).toThrow();
    expect(db.getProduto(p.id)!.quantidade_stock).toBe(11);
    expect(db.getSubproduto(s.id)!.quantidade).toBe(5);
    expect(antes.productos[0].quantidade_stock).toBe(10);
  });

  it('la lista que la pantalla ya tenía no conserva el registro fallido', () => {
    const lista = db.getClientes();
    db.addCliente({ nome: 'Uno' } as any);
    llenar();
    expect(() => db.addCliente({ nome: 'Dos' } as any)).toThrow();
    expect(lista.map(c => c.nome)).toEqual(['Uno']);
  });

  it('todas las operaciones que guardan fallan sin dejar rastro', () => {
    const cliente = db.addCliente({ nome: 'C' } as any);
    const mp = db.addMateriaPrima({ nome: 'M', quantidade_kg: 1 } as any);
    const sub = db.addSubproduto({ nome: 'S', quantidade: 9 } as any);
    const prod = db.addProduto({ nome: 'P', preco: 1, quantidade_stock: 9 } as any);
    const combo = db.addCombo({ nome: 'K', productos: [], quantidade_stock: 9, activo: true } as any);
    db.addComponente(prod.id, sub.id, 1);
    const comp = db.getComponentes(prod.id)[0];
    const f = db.createFactura(venta());
    const f2 = db.createFactura(venta());
    db.updateFacturaVenndelo(f2.id, { venndeloOrderId: 'o1' });
    const domi = db.addDomiciliario({ nome: 'D', telefono: '1', activo: true } as any);
    const cot = db.createCotizacion(venta());
    const nc = db.createNotaCredito(venta());
    const antes = db.exportRawStore();
    llenar();

    const operaciones: Record<string, () => unknown> = {
      updateConfiguracion: () => db.updateConfiguracion({ qr_guia: 'x' }),
      addCliente: () => db.addCliente({ nome: 'x' } as any),
      updateCliente: () => db.updateCliente(cliente.id, { nome: 'x' }),
      deleteCliente: () => db.deleteCliente(cliente.id),
      addMateriaPrima: () => db.addMateriaPrima({ nome: 'x' } as any),
      updateMateriaPrima: () => db.updateMateriaPrima(mp.id, { nome: 'x' }),
      deleteMateriaPrima: () => db.deleteMateriaPrima(mp.id),
      addSubproduto: () => db.addSubproduto({ nome: 'x' } as any),
      updateSubproduto: () => db.updateSubproduto(sub.id, { nome: 'x' }),
      deleteSubproduto: () => db.deleteSubproduto(sub.id),
      addProduto: () => db.addProduto({ nome: 'x' } as any),
      updateProductRow: () => db.updateProductRow(prod.id, { nome: 'x' }),
      deleteProductRow: () => db.deleteProductRow(prod.id),
      addCombo: () => db.addCombo({ nome: 'x' } as any),
      updateCombo: () => db.updateCombo(combo.id, { nome: 'x' }),
      deleteCombo: () => db.deleteCombo(combo.id),
      adjustComboStock: () => db.adjustComboStock(combo.id, -1),
      addComponente: () => db.addComponente(prod.id, sub.id, 1),
      removeComponente: () => db.removeComponente(comp.id),
      adjustSubproductoStock: () => db.adjustSubproductoStock(sub.id, 1),
      adjustProdutoStock: () => db.adjustProdutoStock(prod.id, 1),
      assembleProduto: () => db.assembleProduto(prod.id, 1),
      disassembleProduto: () => db.disassembleProduto(prod.id, 1),
      createFactura: () => db.createFactura(venta()),
      updateFacturaVenndelo: () => db.updateFacturaVenndelo(f.id, { venndeloOrderId: 'o2' }),
      desvincularPedidoVenndelo: () => db.desvincularPedidoVenndelo(f2.id),
      anularFactura: () => db.anularFactura(f.id, 'x'),
      addDomiciliario: () => db.addDomiciliario({ nome: 'x' } as any),
      updateDomiciliario: () => db.updateDomiciliario(domi.id, { nome: 'x' }),
      deleteDomiciliario: () => db.deleteDomiciliario(domi.id),
      despacharFactura: () => db.despacharFactura(f.id, domi.id),
      actualizarEstadoEntrega: () => db.actualizarEstadoEntrega(f.id, 'entregado'),
      registrarAbono: () => db.registrarAbono({ domiciliario_id: domi.id, monto: 1, fecha: '', factura_ids: [f.id] }),
      descartarDomiciliosPendientes: () => db.descartarDomiciliosPendientes(),
      createCotizacion: () => db.createCotizacion(venta()),
      updateCotizacionEstado: () => db.updateCotizacionEstado(cot.id, 'aprobada'),
      deleteCotizacion: () => db.deleteCotizacion(cot.id),
      createNotaCredito: () => db.createNotaCredito(venta()),
      deleteNotaCredito: () => db.deleteNotaCredito(nc.id),
      resetTransactionalData: () => db.resetTransactionalData(),
      replaceStore: () => db.replaceStore({ clientes: [] }),
    };
    for (const [nombre, operar] of Object.entries(operaciones)) {
      expect(operar, nombre).toThrow(db.ErrorGuardado);
      expect(db.exportRawStore(), nombre).toEqual(antes);
    }
    expect(enDisco()).toEqual(antes);
  });

  it('un error de validación tampoco deja nada a medias', () => {
    const antes = db.exportRawStore();
    expect(() => db.createFactura(venta({ descuento: 99999999 }))).toThrow(/descuento/i);
    expect(db.exportRawStore()).toEqual(antes);
  });
});

describe('orden con Venndelo', () => {
  it('sin espacio para registrar el pedido, avisa antes de crearlo', () => {
    db.createFactura(venta());
    almacen.cupo = CLAVE.length + almacen.datos.get(CLAVE)!.length + 1000;
    expect(() => db.reservarEspacio()).toThrow(db.ErrorGuardado);
  });

  it('con la reserva, el vínculo cabe aunque el almacenamiento quede al límite', () => {
    const f = db.createFactura(venta());
    db.reservarEspacio();
    almacen.cupo = [...almacen.datos].reduce((n, [k, v]) => n + k.length + v.length, 0);
    db.liberarReserva();
    db.updateFacturaVenndelo(f.id, { venndeloOrderId: 'pedido-1', pin: '123', status: 'NEW' });
    expect(enDisco().facturas[0].venndelo_order_id).toBe('pedido-1');
  });
});

describe('datos auxiliares', () => {
  it('no interrumpen la operación si no caben', async () => {
    const { guardarPreferencia } = await import('./preferencias');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    llenar();
    expect(() => guardarPreferencia('dg_last_version_seen', '1.0.7')).not.toThrow();
  });
});
