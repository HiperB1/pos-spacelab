import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { crearAlmacen } from './pruebas';

let db: typeof import('./database');
let domi: { id: string };

beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal('localStorage', crearAlmacen());
  db = await import('./database');
  await db.initDatabase();
  domi = db.addDomiciliario({ nome: 'Mensajero de prueba', telefono: '000', placa: '', activo: true });
});
afterEach(() => { vi.unstubAllGlobals(); });

const despachar = (precio = 80000) => {
  const f = db.createFactura({ cliente_nome: 'Cliente', items: [{ descripcion: 'Soporte', quantidade: 1, precio }] });
  db.despacharFactura(f.id, domi.id);
  return f;
};
const abonar = (monto: number) =>
  db.registrarAbono({ domiciliario_id: domi.id, monto, fecha: '2026-03-31T15:00:00.000Z' });
const sigueActivo = () => db.getDomiciliarios().some(d => d.id === domi.id && d.activo);

describe('borrar un mensajero', () => {
  it('con dinero y pedidos pendientes no se puede, y dice cuánto debe y qué pedidos son', () => {
    const f = despachar();
    expect(() => db.deleteDomiciliario(domi.id)).toThrow(/debe \$ 80\.000 y tiene 1 pedido pendiente/);
    expect(() => db.deleteDomiciliario(domi.id)).toThrow(f.numero);
    expect(sigueActivo()).toBe(true);
    expect(db.getSaldosDomiciliarios()[0].saldoPendiente).toBe(80000);
  });

  it('con un pago parcial tampoco', () => {
    despachar();
    abonar(30000);
    expect(() => db.deleteDomiciliario(domi.id)).toThrow(/debe \$ 50\.000/);
  });

  it('con saldo a favor tampoco', () => {
    despachar();
    abonar(100000);
    expect(() => db.deleteDomiciliario(domi.id)).toThrow(/saldo a favor de \$ 20\.000/);
  });

  it('con un pedido "despachado" de una versión vieja tampoco', () => {
    const f = despachar();
    db.actualizarEstadoEntrega(f.id, 'despachado');
    expect(() => db.deleteDomiciliario(domi.id)).toThrow(/1 pedido pendiente/);
  });

  it('al día se puede borrar, conserva el historial y se puede reactivar', () => {
    despachar();
    abonar(80000);
    db.deleteDomiciliario(domi.id);
    expect(db.getSaldosDomiciliarios()).toEqual([]);

    db.updateDomiciliario(domi.id, { activo: true });
    expect(db.getSaldosDomiciliarios()).toHaveLength(1);
    expect(db.getFacturasDomiciliario(domi.id)).toHaveLength(1);
    expect(db.getAbonosDomiciliario(domi.id)).toHaveLength(1);
  });

  it('a un mensajero borrado no se le despachan pedidos', () => {
    db.deleteDomiciliario(domi.id);
    const f = db.createFactura({ cliente_nome: 'C', items: [{ descripcion: 'S', quantidade: 1, precio: 1 }] });
    expect(() => db.despacharFactura(f.id, domi.id)).toThrow(/ya no está activo/);
  });
});
