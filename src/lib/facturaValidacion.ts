// Validación de montos del formulario "Nueva Factura" antes de guardar la factura.
// Es pura (sin UI ni localStorage) para poder probarla; Facturas.tsx muestra el mensaje
// devuelto como toast. createFactura (database.ts) y createOrder (venndelo.ts) repiten
// las validaciones críticas como respaldo.

export interface ItemMontoFactura {
  descripcion: string;
  quantidade: number;
  precio: number;
}

const formatoPesos = (n: number) =>
  new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 }).format(n);

/**
 * Retorna el mensaje de error a mostrar, o null si los montos son válidos.
 * - Locales: se permiten productos en $0 (regalos) y descuento hasta el subtotal.
 * - Nacionales (Venndelo): ni productos en $0 ni descuento ≥ subtotal, porque Venndelo
 *   cobraría el precio completo en la puerta.
 */
export function validarMontosFactura(
  items: ItemMontoFactura[],
  descuento: number,
  tipoPedido: 'local' | 'nacional'
): string | null {
  const itemNegativo = items.find(i => !Number.isFinite(i.precio) || i.precio < 0);
  if (itemNegativo) {
    return `"${itemNegativo.descripcion}" tiene precio negativo. No uses líneas negativas: para rebajar el valor usa el campo Descuento.`;
  }
  const itemCantidadInvalida = items.find(i => !Number.isInteger(i.quantidade) || i.quantidade < 1);
  if (itemCantidadInvalida) {
    return `La cantidad de "${itemCantidadInvalida.descripcion}" debe ser un número entero mayor o igual a 1.`;
  }
  if (tipoPedido === 'nacional') {
    const itemSinPrecio = items.find(i => i.precio <= 0);
    if (itemSinPrecio) {
      return `"${itemSinPrecio.descripcion}" no tiene precio. Venndelo no acepta productos en $0: pon un precio mayor a $0 y, si quieres rebajarlo, usa el campo Descuento.`;
    }
  }

  const subtotal = items.reduce((sum, i) => sum + i.quantidade * i.precio, 0);
  if (!Number.isFinite(descuento) || descuento < 0) {
    return 'El descuento no puede ser negativo.';
  }
  if (tipoPedido === 'nacional' && descuento > 0 && descuento >= subtotal) {
    return `Un pedido nacional no puede tener un descuento igual o mayor al valor de los productos (${formatoPesos(descuento)} de ${formatoPesos(subtotal)}): Venndelo cobraría el precio completo en la puerta. Si el cliente ya pagó todo, deja el descuento en $0 y usa el método de pago "Ya Pagado".`;
  }
  if (descuento > subtotal) {
    return `El descuento (${formatoPesos(descuento)}) no puede superar el subtotal de los productos (${formatoPesos(subtotal)}).`;
  }
  return null;
}
