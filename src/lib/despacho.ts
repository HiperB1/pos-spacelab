// Lógica pura de la lista de despacho (domicilios pendientes). Sin acceso a localStorage.
import type { Factura } from './types';

/**
 * Domicilio pendiente de despacho: factura activa sin estado de entrega (datos viejos) o en
 * 'pendiente'. Las nacionales empiezan en 'en_validacion' y las descartadas en 'descartado',
 * así que no entran.
 */
export function esDomicilioPendiente(f: Factura): boolean {
  return f.estado === 'activa' && (!f.estado_entrega || f.estado_entrega === 'pendiente');
}

export function domiciliosPendientes(facturas: Factura[]): Factura[] {
  return facturas.filter(esDomicilioPendiente);
}

/**
 * Devuelve las facturas con los domicilios pendientes indicados marcados como 'descartado'.
 * Solo cambia el estado de entrega: la factura sigue activa (no se anula, no se toca el stock).
 * Si `ids` es undefined, descarta todos los pendientes.
 */
export function descartarDomicilios(
  facturas: Factura[],
  fecha: string,
  ids?: Iterable<string>
): { facturas: Factura[]; descartados: number } {
  const filtro = ids ? new Set(ids) : null;
  let descartados = 0;
  const resultado = facturas.map(f => {
    if (!esDomicilioPendiente(f) || (filtro && !filtro.has(f.id))) return f;
    descartados++;
    return { ...f, estado_entrega: 'descartado' as const, fecha_descarte: fecha };
  });
  return { facturas: resultado, descartados };
}
