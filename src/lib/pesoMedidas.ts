import type { Combo, Configuracion, Produto } from './types';

// Defaults de peso/medidas para ítems sin datos propios (manuales, combos, productos
// sin peso). Una sola fuente para la cotización (envio.ts) y la creación del pedido
// (venndelo.ts): si difieren, el flete cotizado no coincide con el real.
export interface PesoMedidas {
  peso_kg: number;
  alto_cm: number;
  ancho_cm: number;
  largo_cm: number;
}

type ConfigPesoMedidas = Pick<Configuracion, 'peso_default_kg' | 'alto_default_cm' | 'ancho_default_cm' | 'largo_default_cm'>;

export function defaultsPesoMedidas(config?: Partial<ConfigPesoMedidas> | null): PesoMedidas {
  return {
    peso_kg: config?.peso_default_kg || 0.5,
    alto_cm: config?.alto_default_cm || 15,
    ancho_cm: config?.ancho_default_cm || 20,
    largo_cm: config?.largo_default_cm || 20,
  };
}

// Peso de UNA unidad de combo = Σ(peso del componente × cantidad en el combo).
// Componentes sin peso (o que ya no existen) usan el peso por defecto.
// Las medidas del combo no se calculan aquí: quedan en los defaults (pendiente de
// decisión del dueño sobre cómo estimar el empaque).
export function pesoCombo(
  combo: Pick<Combo, 'productos'> | undefined,
  productos: Pick<Produto, 'id' | 'peso_kg'>[],
  config?: Partial<ConfigPesoMedidas> | null
): number | undefined {
  if (!combo || !combo.productos?.length) return undefined;
  const pesoDefault = defaultsPesoMedidas(config).peso_kg;
  const total = combo.productos.reduce((sum, cp) => {
    const prod = productos.find(p => p.id === cp.produto_id);
    const peso = prod?.peso_kg && prod.peso_kg > 0 ? prod.peso_kg : pesoDefault;
    return sum + peso * (cp.quantidade || 0);
  }, 0);
  return total > 0 ? Math.round(total * 1000) / 1000 : undefined;
}
