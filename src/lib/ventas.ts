// Cálculo de ventas para el Dashboard. Funciones puras (sin acceso al store) para poder testearlas.
//
// Definición de "venta" (alineada con Reportes en su filtro por defecto):
//   Σ factura.total de las facturas con estado 'activa' cuya `fecha` (YYYY-MM-DD) cae en el periodo.
//   `total` = subtotal - descuento + costo_envio (IVA siempre 0).

export interface FacturaVenta {
  fecha: string;   // YYYY-MM-DD
  total: number;
  estado: string;  // 'activa' | 'anulada'
}

/** Fecha local (no UTC) como YYYY-MM-DD. `toISOString()` usa UTC y en Colombia (UTC-5)
 *  devuelve el día siguiente a partir de las 7 p. m. */
export function fechaLocalISO(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dia = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dia}`;
}

/** Suma de ventas activas con fecha en [desde, hasta] (inclusive, comparando strings ISO). */
export function sumarVentas(facturas: FacturaVenta[], desde: string, hasta: string): number {
  return facturas
    .filter(f => f.estado === 'activa' && f.fecha >= desde && f.fecha <= hasta)
    .reduce((sum, f) => sum + (Number(f.total) || 0), 0);
}

export interface ResumenVentas {
  ventaHoy: number;
  ingresosMes: number;
}

/** Ventas del día y del mes calendario en curso respecto a `ahora` (hora local). */
export function calcularResumenVentas(facturas: FacturaVenta[], ahora: Date = new Date()): ResumenVentas {
  const hoy = fechaLocalISO(ahora);
  const inicioMes = `${hoy.slice(0, 7)}-01`;
  return {
    ventaHoy: sumarVentas(facturas, hoy, hoy),
    ingresosMes: sumarVentas(facturas, inicioMes, hoy),
  };
}

/** Ventas por mes (índice 0-11) del año indicado. Se lee el mes del string ISO para no
 *  depender de `new Date('YYYY-MM-DD')`, que se interpreta en UTC y corre el día 1 al mes anterior. */
export function ventasPorMes(facturas: FacturaVenta[], anio: number): number[] {
  const totales = new Array(12).fill(0);
  const prefijo = `${anio}-`;
  for (const f of facturas) {
    if (f.estado !== 'activa' || !f.fecha?.startsWith(prefijo)) continue;
    const mes = Number(f.fecha.slice(5, 7)) - 1;
    if (mes >= 0 && mes < 12) totales[mes] += Number(f.total) || 0;
  }
  return totales;
}
