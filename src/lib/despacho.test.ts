import { describe, it, expect } from 'vitest';
import { esDomicilioPendiente, domiciliosPendientes, descartarDomicilios } from './despacho';
import type { Factura } from './types';

const fac = (id: string, extra: Partial<Factura> = {}): Factura => ({
  id,
  numero: `DG-${id}`,
  cliente_id: 'c',
  cliente_nome: 'Cliente',
  cliente_celular: '',
  cliente_nit: '',
  cliente_direccion: '',
  fecha: '2026-01-01',
  subtotal: 100,
  iva: 0,
  descuento: 0,
  total: 100,
  estado: 'activa',
  estado_entrega: 'pendiente',
  ...extra,
});

describe('esDomicilioPendiente', () => {
  it('incluye pendientes y facturas viejas sin estado de entrega', () => {
    expect(esDomicilioPendiente(fac('1'))).toBe(true);
    expect(esDomicilioPendiente(fac('1', { estado_entrega: undefined }))).toBe(true);
  });

  it('excluye anuladas, despachadas, nacionales en validación y descartadas', () => {
    expect(esDomicilioPendiente(fac('1', { estado: 'anulada' }))).toBe(false);
    expect(esDomicilioPendiente(fac('1', { estado_entrega: 'en_despacho' }))).toBe(false);
    expect(esDomicilioPendiente(fac('1', { estado_entrega: 'en_validacion' }))).toBe(false);
    expect(esDomicilioPendiente(fac('1', { estado_entrega: 'descartado' }))).toBe(false);
  });
});

describe('descartarDomicilios', () => {
  const facturas = [
    fac('1'),
    fac('2', { estado_entrega: undefined }),
    fac('3', { estado_entrega: 'en_despacho', domiciliario_id: 'd1' }),
    fac('4', { estado: 'anulada' }),
    fac('5', { tipo_pedido: 'nacional', estado_entrega: 'en_validacion' }),
  ];

  it('descarta todos los pendientes y solo cambia el estado de entrega', () => {
    const { facturas: res, descartados } = descartarDomicilios(facturas, '2026-02-01T00:00:00.000Z');
    expect(descartados).toBe(2);
    expect(res[0]).toEqual({ ...facturas[0], estado_entrega: 'descartado', fecha_descarte: '2026-02-01T00:00:00.000Z' });
    expect(res[1].estado_entrega).toBe('descartado');
    // La factura sigue activa: no se anula, total intacto
    expect(res[0].estado).toBe('activa');
    expect(res[0].total).toBe(100);
    // Las demás quedan intactas (misma referencia)
    expect(res[2]).toBe(facturas[2]);
    expect(res[3]).toBe(facturas[3]);
    expect(res[4]).toBe(facturas[4]);
    expect(domiciliosPendientes(res)).toHaveLength(0);
  });

  it('con ids solo descarta esos, y nunca uno que no esté pendiente', () => {
    const { facturas: res, descartados } = descartarDomicilios(facturas, '2026-02-01', ['2', '3']);
    expect(descartados).toBe(1);
    expect(res[0].estado_entrega).toBe('pendiente');
    expect(res[1].estado_entrega).toBe('descartado');
    expect(res[2].estado_entrega).toBe('en_despacho');
  });

  it('no muta el arreglo original', () => {
    const copia = JSON.stringify(facturas);
    descartarDomicilios(facturas, '2026-02-01');
    expect(JSON.stringify(facturas)).toBe(copia);
  });
});
