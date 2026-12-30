// Comparación entre lo que se vende y lo que hay. Funciones puras, sin acceso al store.
import type { Combo, Produto } from './types';

export interface LineaVenta {
  tipo_item?: string;
  produto_id?: string;
  combo_id?: string;
  quantidade: number;
}

export interface Faltante {
  nombre: string;
  pedido: number;
  disponible: number;
  falta: number;
}

/**
 * Qué falta para cubrir la venta. Suma las líneas repetidas y los componentes de los combos:
 * dos líneas que caben por separado pueden no caber juntas.
 */
export function calcularFaltantes(items: LineaVenta[], productos: Produto[], combos: Combo[]): Faltante[] {
  const pedidoProductos = new Map<string, number>();
  const pedidoCombos = new Map<string, number>();
  const sumar = (mapa: Map<string, number>, id: string, n: number) => mapa.set(id, (mapa.get(id) ?? 0) + n);

  for (const item of items) {
    if (item.tipo_item === 'produto' && item.produto_id) {
      sumar(pedidoProductos, item.produto_id, item.quantidade);
    } else if (item.tipo_item === 'combo' && item.combo_id) {
      const combo = combos.find(c => c.id === item.combo_id);
      if (!combo) continue;
      sumar(pedidoCombos, combo.id, item.quantidade);
      for (const cp of combo.productos) sumar(pedidoProductos, cp.produto_id, cp.quantidade * item.quantidade);
    }
  }

  const comparar = (
    pedidos: Map<string, number>,
    filas: { id: string; nome: string; quantidade_stock?: number }[],
    etiqueta: string
  ): Faltante[] =>
    [...pedidos].flatMap(([id, pedido]) => {
      const fila = filas.find(f => f.id === id);
      if (!fila) return [];
      const disponible = Math.max(0, fila.quantidade_stock || 0);
      return pedido > disponible
        ? [{ nombre: etiqueta + fila.nome, pedido, disponible, falta: pedido - disponible }]
        : [];
    });

  return [...comparar(pedidoCombos, combos, 'Combo: '), ...comparar(pedidoProductos, productos, '')];
}

export function describirFaltantes(faltantes: Faltante[]): string {
  return faltantes.map(f => `${f.nombre} (hay ${f.disponible}, faltan ${f.falta})`).join(', ');
}
