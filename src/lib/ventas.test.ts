import { describe, it, expect } from 'vitest';
import { calcularResumenVentas, fechaLocalISO, sumarVentas, ventasPorMes, type FacturaVenta } from './ventas';

const f = (fecha: string, total: number, estado = 'activa'): FacturaVenta => ({ fecha, total, estado });

describe('calcularResumenVentas', () => {
  // 15 de marzo de 2026, 10:00 hora local
  const ahora = new Date(2026, 2, 15, 10, 0, 0);

  it('Ingresos (Mes) solo suma facturas del mes en curso (antes sumaba todo el histórico)', () => {
    const facturas = [
      f('2025-03-10', 500_000), // mismo mes, otro año
      f('2026-01-20', 200_000), // mes anterior
      f('2026-02-28', 300_000), // mes anterior
      f('2026-03-01', 100_000),
      f('2026-03-15', 50_000),
    ];
    const r = calcularResumenVentas(facturas, ahora);
    expect(r.ingresosMes).toBe(150_000); // antes: 1_150_000
    expect(r.ventaHoy).toBe(50_000);
  });

  it('excluye facturas anuladas', () => {
    const r = calcularResumenVentas([f('2026-03-15', 80_000, 'anulada'), f('2026-03-15', 20_000)], ahora);
    expect(r).toEqual({ ventaHoy: 20_000, ingresosMes: 20_000 });
  });

  it('usa la fecha local para "hoy" aunque en UTC ya sea el día siguiente', () => {
    const noche = new Date(2026, 2, 31, 23, 30, 0); // 31-mar 23:30 local
    expect(fechaLocalISO(noche)).toBe('2026-03-31');
    const r = calcularResumenVentas([f('2026-03-31', 70_000), f('2026-04-01', 9_000)], noche);
    expect(r).toEqual({ ventaHoy: 70_000, ingresosMes: 70_000 });
  });
});

describe('sumarVentas', () => {
  it('rango inclusivo por string ISO', () => {
    expect(sumarVentas([f('2026-03-01', 1), f('2026-03-31', 2), f('2026-04-01', 4)], '2026-03-01', '2026-03-31')).toBe(3);
  });
});

describe('ventasPorMes', () => {
  it('agrupa por mes del año indicado sin mezclar años ni correr el día 1 al mes anterior', () => {
    const totales = ventasPorMes([f('2026-03-01', 100), f('2025-03-05', 999), f('2026-12-31', 7), f('2026-03-02', 1, 'anulada')], 2026);
    expect(totales[1]).toBe(0);
    expect(totales[2]).toBe(100);
    expect(totales[11]).toBe(7);
  });
});
