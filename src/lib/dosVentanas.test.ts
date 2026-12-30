import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { crearAlmacen } from './pruebas';

// Cada "ventana" es una copia independiente del módulo sobre el mismo almacenamiento.
type Db = typeof import('./database');
let almacen: ReturnType<typeof crearAlmacen>;

async function abrirVentana(): Promise<Db> {
  vi.resetModules();
  const db = await import('./database');
  await db.initDatabase();
  return db;
}
const venta = (nombre: string) => ({
  cliente_nome: nombre,
  items: [{ descripcion: 'Soporte', quantidade: 1, precio: 50000 }],
});
const enDisco = () => JSON.parse(almacen.datos.get('dg_facturacion_db')!);

beforeEach(() => {
  almacen = crearAlmacen();
  vi.stubGlobal('localStorage', almacen);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('dos ventanas abiertas', () => {
  it('no se pierde ninguna venta ni se repite el número', async () => {
    const a = await abrirVentana();
    const b = await abrirVentana();
    const numeros = [a, b, a, b].map((v, i) => v.createFactura(venta(`Cliente ${i}`)).numero);
    expect(numeros).toEqual(['DG-00001', 'DG-00002', 'DG-00003', 'DG-00004']);
    expect(enDisco().facturas.map((f: any) => f.numero)).toEqual(numeros);
    expect(enDisco().factura_items).toHaveLength(4);
  });

  it('un cambio cualquiera en una ventana no borra lo que vendió la otra', async () => {
    const a = await abrirVentana();
    const b = await abrirVentana();
    a.createFactura(venta('Cliente A'));
    b.updateConfiguracion({ empresa_telefono: '000' });
    expect(enDisco().facturas).toHaveLength(1);
    expect(enDisco().configuracion).toMatchObject({ empresa_telefono: '000', siguiente_numero: 2 });
  });

  it('el stock se descuenta sobre el valor actual', async () => {
    const a = await abrirVentana();
    const p = a.addProduto({ nome: 'P', descripcion: '', preco: 1, custo: 0, quantidade_stock: 10 });
    const b = await abrirVentana();
    a.adjustProdutoStock(p.id, -4);
    b.adjustProdutoStock(p.id, -3);
    expect(enDisco().productos[0].quantidade_stock).toBe(3);
  });

  it('si el guardado falla, conserva lo que había guardado la otra ventana', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const a = await abrirVentana();
    const b = await abrirVentana();
    a.createFactura(venta('Cliente A'));
    almacen.cupo = 0;
    expect(() => b.createFactura(venta('Cliente B'))).toThrow();
    expect(b.getFacturas().map((f: any) => f.cliente_nome)).toEqual(['Cliente A']);
    expect(enDisco().facturas).toHaveLength(1);
  });
});

describe('consecutivo atrasado', () => {
  it('salta los números que ya existen', async () => {
    const db = await abrirVentana();
    db.createFactura(venta('Uno'));
    db.createFactura(venta('Dos'));
    db.updateConfiguracion({ siguiente_numero: 1 });
    expect(db.getSiguienteNumero()).toBe('DG-00003');
    expect(db.createFactura(venta('Tres')).numero).toBe('DG-00003');
    expect(db.getSiguienteNumero()).toBe('DG-00004');
  });
});
