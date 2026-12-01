import { describe, it, expect } from 'vitest';
import {
  esFacturaAdeudada,
  calcularSaldo,
  calcularExcedente,
  estadoFacturas,
  facturasSeleccionables,
  montoSeleccion,
  construirAbonoPorFacturas,
  validarAbonoManual,
} from './abonos';
import type { Abono, Factura } from './types';

const fac = (id: string, total: number, fecha: string, extra: Partial<Factura> = {}): Factura => ({
  id,
  numero: `DG-${id}`,
  cliente_id: 'c',
  cliente_nome: 'Cliente',
  cliente_celular: '',
  cliente_nit: '',
  cliente_direccion: '',
  fecha,
  subtotal: total,
  iva: 0,
  descuento: 0,
  total,
  estado: 'activa',
  estado_entrega: 'en_despacho',
  domiciliario_id: 'd1',
  ...extra,
});

const ab = (monto: number, fecha: string, extra: Partial<Abono> = {}): Abono => ({
  id: crypto.randomUUID(),
  domiciliario_id: 'd1',
  monto,
  fecha,
  ...extra,
});

describe('esFacturaAdeudada', () => {
  it('solo cuenta facturas activas en despacho o entregadas del domiciliario', () => {
    expect(esFacturaAdeudada(fac('1', 100, '2026-01-01'), 'd1')).toBe(true);
    expect(esFacturaAdeudada(fac('1', 100, '2026-01-01', { estado_entrega: 'entregado' }), 'd1')).toBe(true);
    expect(esFacturaAdeudada(fac('1', 100, '2026-01-01'), 'd2')).toBe(false);
    expect(esFacturaAdeudada(fac('1', 100, '2026-01-01', { estado: 'anulada' }), 'd1')).toBe(false);
    expect(esFacturaAdeudada(fac('1', 100, '2026-01-01', { estado_entrega: 'pendiente' }), 'd1')).toBe(false);
    expect(esFacturaAdeudada(fac('1', 100, '2026-01-01', { estado_entrega: 'descartado' }), 'd1')).toBe(false);
  });
});

describe('calcularSaldo', () => {
  it('caso real: debe 200.000, compra filamento por 100.000 y queda debiendo 100.000', () => {
    const facturas = [fac('1', 120000, '2026-01-01'), fac('2', 80000, '2026-01-02')];
    const abonos = [ab(100000, '2026-01-03', { nota: 'Compra de filamento' })];
    expect(calcularSaldo(facturas, abonos)).toBe(100000);
  });

  it('abonos viejos sin factura_ids se siguen restando igual', () => {
    const legacy = { id: 'x', domiciliario_id: 'd1', monto: 50, fecha: '2025-01-01T00:00:00.000Z' } as Abono;
    expect(calcularSaldo([fac('1', 200, '2025-01-01')], [legacy])).toBe(150);
  });

  it('nunca es negativo y reporta el excedente aparte', () => {
    const facturas = [fac('1', 100, '2026-01-01')];
    const abonos = [ab(150, '2026-01-02')];
    expect(calcularSaldo(facturas, abonos)).toBe(0);
    expect(calcularExcedente(facturas, abonos)).toBe(50);
  });

  it('ignora montos inválidos', () => {
    const abonos = [ab(NaN, '2026-01-02'), ab(-10, '2026-01-02')];
    expect(calcularSaldo([fac('1', 100, '2026-01-01')], abonos)).toBe(100);
  });
});

describe('estadoFacturas', () => {
  it('reparte el abono manual de la factura más vieja a la más nueva', () => {
    const facturas = [fac('nueva', 80000, '2026-01-05'), fac('vieja', 120000, '2026-01-01')];
    const estados = estadoFacturas(facturas, [ab(150000, '2026-01-06')]);
    expect(estados.map(e => e.factura.id)).toEqual(['vieja', 'nueva']);
    expect(estados[0]).toMatchObject({ abonado: 120000, restante: 0, pagada: true });
    expect(estados[1]).toMatchObject({ abonado: 30000, restante: 50000, pagada: false });
  });

  it('el abono por facturas cubre sus facturas, no las más viejas', () => {
    const facturas = [fac('1', 100, '2026-01-01'), fac('2', 50, '2026-01-02')];
    const estados = estadoFacturas(facturas, [ab(50, '2026-01-03', { factura_ids: ['2'] })]);
    expect(estados.find(e => e.factura.id === '1')).toMatchObject({ restante: 100, pagada: false });
    expect(estados.find(e => e.factura.id === '2')).toMatchObject({ restante: 0, pagada: true });
  });

  it('pagar por factura el resto de una factura abonada en parte la deja pagada', () => {
    const facturas = [fac('1', 100, '2026-01-01'), fac('2', 100, '2026-01-02')];
    const abonos = [ab(40, '2026-01-03'), ab(60, '2026-01-04', { factura_ids: ['1'] })];
    const estados = estadoFacturas(facturas, abonos);
    expect(estados[0]).toMatchObject({ restante: 0, pagada: true });
    expect(estados[1]).toMatchObject({ restante: 100, pagada: false });
  });

  it('lo que sobra de un abono por facturas pasa al reparto FIFO', () => {
    const facturas = [fac('1', 100, '2026-01-01'), fac('2', 50, '2026-01-02')];
    const estados = estadoFacturas(facturas, [ab(80, '2026-01-03', { factura_ids: ['2'] })]);
    expect(estados.find(e => e.factura.id === '1')!.restante).toBe(70);
  });

  it('la suma de lo que resta coincide con el saldo', () => {
    const facturas = [fac('1', 100, '2026-01-01'), fac('2', 70, '2026-01-02', { pagada: true }), fac('3', 30, '2026-01-03')];
    const abonos = [ab(20, '2026-01-04'), ab(30, '2026-01-05', { factura_ids: ['3'] })];
    const estados = estadoFacturas(facturas, abonos);
    expect(estados.reduce((s, e) => s + e.restante, 0)).toBe(calcularSaldo(facturas, abonos));
  });

  it('respeta pagada=true de datos viejos y le reparte el abono manual de última', () => {
    const facturas = [fac('legacy', 100, '2026-01-01', { pagada: true }), fac('2', 100, '2026-01-02')];
    const estados = estadoFacturas(facturas, [ab(60, '2026-01-03')]);
    expect(estados[0]).toMatchObject({ restante: 100, pagada: true });
    expect(estados[1]).toMatchObject({ abonado: 60, restante: 40, pagada: false });
  });

  it('no modifica las facturas ni los abonos recibidos', () => {
    const facturas = [fac('1', 100, '2026-01-01')];
    const abonos = [ab(100, '2026-01-02')];
    const copia = JSON.stringify({ facturas, abonos });
    estadoFacturas(facturas, abonos);
    expect(JSON.stringify({ facturas, abonos })).toBe(copia);
  });
});

describe('selección y abono por facturas', () => {
  const facturas = [fac('1', 100, '2026-01-01'), fac('2', 50, '2026-01-02'), fac('3', 30, '2026-01-03')];
  const estados = estadoFacturas(facturas, [ab(120, '2026-01-04')]); // 1 pagada, 2 resta 30

  it('solo se pueden marcar facturas con algo pendiente', () => {
    expect(facturasSeleccionables(estados).map(e => e.factura.id)).toEqual(['2', '3']);
  });

  it('el monto de la selección es lo que resta de cada factura', () => {
    expect(montoSeleccion(estados, ['2', '3'])).toBe(60);
    expect(montoSeleccion(estados, [])).toBe(0);
  });

  it('arma un solo abono por la suma con sus factura_ids', () => {
    const abono = construirAbonoPorFacturas('d1', estados, new Set(['2', '3']), '2026-01-05T10:00:00.000Z');
    expect(abono).toMatchObject({ domiciliario_id: 'd1', monto: 60, factura_ids: ['2', '3'], fecha: '2026-01-05T10:00:00.000Z' });
    expect(abono!.nota).toContain('DG-2');
    expect(abono).not.toHaveProperty('id');
  });

  it('ignora facturas ya pagadas y devuelve null si no queda nada', () => {
    expect(construirAbonoPorFacturas('d1', estados, ['1'], '2026-01-05')).toBeNull();
    expect(construirAbonoPorFacturas('d1', estados, ['1', '3'], '2026-01-05')!.factura_ids).toEqual(['3']);
  });

  it('usa el concepto escrito si lo hay', () => {
    const abono = construirAbonoPorFacturas('d1', estados, ['3'], '2026-01-05', { nota: '  Efectivo  ' });
    expect(abono!.nota).toBe('Efectivo');
  });

  it('tras guardar, las facturas abonadas quedan pagadas', () => {
    const abono = construirAbonoPorFacturas('d1', estados, ['2', '3'], '2026-01-05')!;
    const despues = estadoFacturas(facturas, [ab(120, '2026-01-04'), { ...abono, id: 'n' }]);
    expect(despues.every(e => e.pagada)).toBe(true);
    expect(calcularSaldo(facturas, [ab(120, '2026-01-04'), { ...abono, id: 'n' }])).toBe(0);
  });
});

describe('validarAbonoManual', () => {
  it('acepta un monto dentro del saldo', () => {
    expect(validarAbonoManual('100000', 200000)).toEqual({ ok: true, monto: 100000, excede: false });
  });

  it('marca como excedido un monto mayor al saldo para pedir confirmación', () => {
    expect(validarAbonoManual(250, 200)).toEqual({ ok: true, monto: 250, excede: true, exceso: 50 });
  });

  it('rechaza montos vacíos, cero, negativos o no numéricos', () => {
    for (const m of ['', '0', '-5', 'abc']) expect(validarAbonoManual(m, 100).ok).toBe(false);
  });
});
