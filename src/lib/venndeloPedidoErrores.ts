/**
 * Indica si un error al crear el pedido en Venndelo es ambiguo, es decir, si el pedido
 * pudo haberse creado igual aunque la app recibió un error: falla de red o timeout
 * (la petición pudo llegar), error 5xx del servidor, o respuesta sin ID de orden.
 * En esos casos no se debe reintentar a ciegas: Venndelo no deduplica por
 * external_order_id y un reintento puede crear un pedido duplicado.
 */
export function esErrorAmbiguoCreacion(mensaje: string | undefined | null): boolean {
  const msg = (mensaje || '').toLowerCase();
  if (!msg) return true; // sin información: no se puede descartar que se haya creado
  return (
    msg.includes('no se pudo conectar') ||
    msg.includes('failed to fetch') ||
    msg.includes('load failed') ||
    msg.includes('networkerror') ||
    msg.includes('network error') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('aborted') ||
    msg.includes('no devolvió un id de orden') ||
    msg.includes('error desconocido al crear pedido') ||
    /error 5\d\d\b/.test(msg)
  );
}

export const SOLUCION_ERROR_AMBIGUO =
  'Es posible que el pedido SÍ se haya creado en Venndelo. Revisa el panel de Venndelo antes de reintentar: si el pedido existe, no lo crees de nuevo (se duplicaría el envío y el cobro).';
