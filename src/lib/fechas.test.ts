import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as XLSX from 'xlsx';
import { crearAlmacen } from './pruebas';
import { calcularResumenVentas, ventasPorMes } from './ventas';

const guardarArchivo = vi.hoisted(() => vi.fn(async (_cmd: string, _args: any) => '/tmp/x'));
vi.mock('@tauri-apps/api/core', () => ({ invoke: guardarArchivo }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openPath: vi.fn() }));

const zonaOriginal = process.env.TZ;
let db: typeof import('./database');

const datos = (extra = {}) => ({
  cliente_nome: 'Cliente de prueba',
  items: [{ descripcion: 'Soporte', quantidade: 1, precio: 50000 }],
  ...extra,
});
/** Reloj en hora de Colombia (UTC-5). */
const sonLas = (local: string) => vi.setSystemTime(new Date(`${local}-05:00`));

beforeEach(async () => {
  process.env.TZ = 'America/Bogota';
  vi.useFakeTimers();
  vi.resetModules();
  vi.stubGlobal('localStorage', crearAlmacen());
  db = await import('./database');
  await db.initDatabase();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  if (zonaOriginal === undefined) delete process.env.TZ; else process.env.TZ = zonaOriginal;
});

describe.each([
  ['7:30 p. m. de un día cualquiera', '2026-03-10T19:30:00', '2026-03-10', '2026-03-25'],
  ['7:30 p. m. de fin de mes', '2026-03-31T19:30:00', '2026-03-31', '2026-04-15'],
  ['7:30 p. m. de fin de año', '2026-12-31T19:30:00', '2026-12-31', '2027-01-15'],
  ['10 a. m. del día 1', '2026-04-01T10:00:00', '2026-04-01', '2026-04-16'],
])('hora de Colombia: %s', (_caso, hora, hoy, vence) => {
  beforeEach(() => sonLas(hora));

  it('factura, anulación, cotización y nota crédito quedan con la fecha local', () => {
    const f = db.createFactura(datos());
    expect(f.fecha).toBe(hoy);
    const c = db.createCotizacion(datos());
    expect([c.fecha, c.fecha_vencimiento]).toEqual([hoy, vence]);
    expect(db.createNotaCredito(datos()).fecha).toBe(hoy);
    db.anularFactura(f.id, 'prueba');
    expect(db.getFactura(f.id).fecha_anulacion).toBe(hoy);
  });

  it('la venta cuenta en el día y el mes correctos del panel', () => {
    db.createFactura(datos());
    expect(calcularResumenVentas(db.getFacturas(), new Date())).toEqual({ ventaHoy: 50000, ingresosMes: 50000 });
    const mes = Number(hoy.slice(5, 7)) - 1;
    expect(ventasPorMes(db.getFacturas(), Number(hoy.slice(0, 4)))[mes]).toBe(50000);
  });

  it('el Excel de contabilidad lleva la fecha local', async () => {
    db.createFactura(datos());
    const { exportContabilidadDetallada } = await import('./export');
    await exportContabilidadDetallada(db.getFacturas(), {
      totalVentas: 0, gananciaTotal: 0, itemsVendidos: 0, ticketPromedio: 0, numFacturas: 1,
      totalDescuentos: 0, totalEnvios: 0, tablaProductos: [],
    }, { inicio: hoy, fin: hoy, estado: 'Todas' }, 'prueba');
    const libro = XLSX.read(guardarArchivo.mock.lastCall![1].data, { type: 'base64' });
    const filas = XLSX.utils.sheet_to_json<any[]>(libro.Sheets['Facturas'], { header: 1 });
    expect(filas.find(r => r[0] === 'DG-00001')![1]).toBe(hoy);
  });

  it('la fecha guardada se muestra sin correrse', async () => {
    const { formatearFecha } = await import('./fechas');
    const [a, m, d] = hoy.split('-').map(Number);
    expect(formatearFecha(db.createFactura(datos()).fecha)).toBe(`${d}/${m}/${a}`);
    // Los abonos guardan el instante exacto: se muestra su día en Colombia.
    expect(formatearFecha(new Date().toISOString())).toBe(`${d}/${m}/${a}`);
  });
});

describe('formatearFecha', () => {
  it('tolera fechas vacías o dañadas', async () => {
    const { formatearFecha } = await import('./fechas');
    expect(formatearFecha(undefined)).toBe('');
    expect(formatearFecha('sin fecha')).toBe('sin fecha');
  });
});
