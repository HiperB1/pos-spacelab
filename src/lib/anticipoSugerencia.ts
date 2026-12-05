// Sugerencia "usa Anticipo de envío en vez de descuento" del formulario de Facturas.
// Caso típico: en contra entrega el cliente pagó el envío por adelantado y se registra
// como descuento por el mismo valor. Eso baja el valor declarado (y la comisión COD), así
// que cambia el flete; el anticipo, en cambio, no toca el precio de los productos.
// Solo es una sugerencia: nunca se aplica sola ni bloquea la emisión.

/** Diferencia máxima (en pesos) para considerar que el descuento "es" el envío. */
export const TOLERANCIA_DESCUENTO_ENVIO = 1;

export function debeSugerirAnticipo(params: {
  tipoPedido: 'local' | 'nacional';
  paymentMethod: 'COD' | 'EXTERNAL_PAYMENT';
  descuento: number;
  costoEnvio: number;
}): boolean {
  const { tipoPedido, paymentMethod, descuento, costoEnvio } = params;
  if (tipoPedido !== 'nacional' || paymentMethod !== 'COD') return false;
  if (!Number.isFinite(descuento) || !Number.isFinite(costoEnvio)) return false;
  if (descuento <= 0 || costoEnvio <= 0) return false;
  return Math.abs(descuento - costoEnvio) <= TOLERANCIA_DESCUENTO_ENVIO;
}

/**
 * Montos tras pulsar "Usar anticipo": descuento en 0 y anticipo = envío cotizado.
 * `recotizar` indica que el envío debe recalcularse (el valor declarado cambió) y
 * `anticipoSigueEnvio` que el anticipo debe igualarse al nuevo envío cuando llegue.
 */
export function aplicarSugerenciaAnticipo(costoEnvio: number): {
  descuento: number;
  anticipoEnvio: number;
  recotizar: true;
  anticipoSigueEnvio: true;
} {
  return { descuento: 0, anticipoEnvio: Math.round(costoEnvio), recotizar: true, anticipoSigueEnvio: true };
}

/** Anticipo a usar tras una nueva cotización de envío. */
export function anticipoTrasCotizar(anticipoActual: number, nuevoEnvio: number, anticipoSigueEnvio: boolean): number {
  return anticipoSigueEnvio ? Math.round(nuevoEnvio) : anticipoActual;
}
