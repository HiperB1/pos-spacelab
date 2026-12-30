/** Fecha local (no UTC) como YYYY-MM-DD. `toISOString()` usa UTC y en Colombia (UTC-5)
 *  devuelve el día siguiente a partir de las 7 p. m. */
export function fechaLocalISO(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dia = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dia}`;
}

/**
 * Muestra una fecha guardada en formato es-CO. `new Date('YYYY-MM-DD')` se interpreta como
 * medianoche UTC y en Colombia muestra el día anterior, así que las fechas sin hora se arman
 * en hora local. Las que traen hora (abonos) ya son un instante exacto.
 */
export function formatearFecha(fecha: string | undefined): string {
  if (!fecha) return '';
  const soloFecha = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fecha);
  const d = soloFecha
    ? new Date(Number(soloFecha[1]), Number(soloFecha[2]) - 1, Number(soloFecha[3]))
    : new Date(fecha);
  return Number.isNaN(d.getTime()) ? fecha : d.toLocaleDateString('es-CO');
}
