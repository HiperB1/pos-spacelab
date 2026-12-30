import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { crearAlmacen } from './pruebas';

let db: typeof import('./database');
let almacen: ReturnType<typeof crearAlmacen>;

beforeEach(async () => {
  vi.resetModules();
  almacen = crearAlmacen();
  vi.stubGlobal('localStorage', almacen);
  db = await import('./database');
  await db.initDatabase();
});
afterEach(() => { vi.unstubAllGlobals(); });

const producto = (nome: string, quantidade_stock: number) =>
  db.addProduto({ nome, descripcion: '', preco: 1000, custo: 0, quantidade_stock });
const linea = (p: { id: string; nome: string }, quantidade: number) =>
  ({ tipo_item: 'produto', produto_id: p.id, descripcion: p.nome, quantidade, precio: 1000 });
const lineaCombo = (c: { id: string; nome: string }, quantidade: number) =>
  ({ tipo_item: 'combo', combo_id: c.id, descripcion: c.nome, quantidade, precio: 1000 });
const vender = (items: any[], vender_sin_existencias = false) =>
  db.createFactura({ cliente_nome: 'Cliente', items, vender_sin_existencias });
const stock = (p: { id: string }) => db.getProduto(p.id)!.quantidade_stock;

describe('vender más de lo que hay', () => {
  it('sin confirmar no guarda nada y dice qué falta', () => {
    const p = producto('Soporte', 2);
    const antes = almacen.datos.get('dg_facturacion_db');
    expect(() => vender([linea(p, 5)])).toThrow(/Soporte \(hay 2, faltan 3\)/);
    expect(almacen.datos.get('dg_facturacion_db')).toBe(antes);
    expect(db.getSiguienteNumero()).toBe('DG-00001');
  });

  it('confirmada, descuenta lo que hay y anular devuelve solo eso', () => {
    const p = producto('Soporte', 2);
    const f = vender([linea(p, 5)], true);
    expect(stock(p)).toBe(0);
    expect(f.items[0].quantidade).toBe(5);
    db.anularFactura(f.id, 'prueba');
    expect(stock(p)).toBe(2); // antes: 7
    db.anularFactura(f.id, 'otra vez');
    expect(stock(p)).toBe(2);
  });

  it('suma las líneas repetidas del mismo producto', () => {
    const p = producto('Soporte', 6);
    const items = [linea(p, 4), linea(p, 5)];
    expect(db.getFaltantesStock(items)).toEqual([{ nombre: 'Soporte', pedido: 9, disponible: 6, falta: 3 }]);
    const f = vender(items, true);
    expect(f.items.map((i: any) => i.stock_descontado[0].quantidade)).toEqual([4, 2]);
    db.anularFactura(f.id, 'prueba');
    expect(stock(p)).toBe(6);
  });

  it('en combos cuenta el combo y sus componentes, junto con las líneas sueltas', () => {
    const a = producto('A', 5);
    const b = producto('B', 100);
    const c = db.addCombo({ nome: 'Kit', descripcion: '', preco: 1000, quantidade_stock: 3, activo: true,
      productos: [{ produto_id: a.id, quantidade: 2 }, { produto_id: b.id, quantidade: 1 }] });
    const items = [lineaCombo(c, 4), linea(a, 1)];
    expect(db.getFaltantesStock(items)).toEqual([
      { nombre: 'Combo: Kit', pedido: 4, disponible: 3, falta: 1 },
      { nombre: 'A', pedido: 9, disponible: 5, falta: 4 },
    ]);
    const f = vender(items, true);
    expect([db.getCombo(c.id)!.quantidade_stock, stock(a), stock(b)]).toEqual([0, 0, 96]);
    // Aunque el combo cambie después, anular devuelve lo que salió.
    db.updateCombo(c.id, { productos: [{ produto_id: b.id, quantidade: 9 }] });
    db.anularFactura(f.id, 'prueba');
    expect([db.getCombo(c.id)!.quantidade_stock, stock(a), stock(b)]).toEqual([3, 5, 100]);
  });

  it('con existencias suficientes no pide nada, y las líneas manuales no cuentan', () => {
    const p = producto('Soporte', 5);
    const manual = { tipo_item: 'manual', descripcion: 'Diseño', quantidade: 50, precio: 1 };
    expect(db.getFaltantesStock([linea(p, 5), manual])).toEqual([]);
    const f = vender([linea(p, 5), manual]);
    expect(stock(p)).toBe(0);
    db.anularFactura(f.id, 'prueba');
    expect(stock(p)).toBe(5);
  });
});

describe('datos de versiones anteriores', () => {
  it('un respaldo viejo carga y su factura se anula como antes, sin tocar el stock al cargar', async () => {
    const p = producto('Soporte', 10);
    const c = db.addCombo({ nome: 'Kit', descripcion: '', preco: 1, quantidade_stock: 4, activo: true,
      productos: [{ produto_id: p.id, quantidade: 1 }] });
    vender([linea(p, 3), lineaCombo(c, 2)]);
    const viejo = db.exportRawStore();
    viejo.factura_items.forEach(i => { delete (i as any).stock_descontado; });

    const { importDatabaseFromJSON } = await import('./backup');
    const r = importDatabaseFromJSON({ version: '2.0', created_at: '', store: JSON.parse(JSON.stringify(viejo)) });
    expect(r.success).toBe(true);
    expect(stock(p)).toBe(5);

    db.anularFactura(db.getFacturas()[0].id, 'prueba');
    expect(stock(p)).toBe(10);
    expect(db.getCombo(c.id)!.quantidade_stock).toBe(4);
  });
});
