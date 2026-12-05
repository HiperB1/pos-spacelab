import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Configuración simulada: defaults distintos a los fijos históricos (0.5/15/20/20)
// para detectar cualquier camino que no use la configuración.
const configMock: Record<string, any> = {};
vi.mock('./database', () => ({
  getConfiguracion: () => configMock,
  getProdutos: () => [],
  addProduto: vi.fn(),
  updateProductRow: vi.fn(),
}));

import { defaultsPesoMedidas, pesoCombo } from './pesoMedidas';
import { createOrder, type OrderItemInput } from './venndelo';
import { cotizarEnvio } from './envio';
import type { Factura } from './types';

describe('defaultsPesoMedidas', () => {
  it('usa los valores de configuración', () => {
    expect(defaultsPesoMedidas({ peso_default_kg: 1, alto_default_cm: 10, ancho_default_cm: 11, largo_default_cm: 12 }))
      .toEqual({ peso_kg: 1, alto_cm: 10, ancho_cm: 11, largo_cm: 12 });
  });

  it('cae en 0.5 kg / 15×20×20 cm sin configuración o con ceros', () => {
    const esperado = { peso_kg: 0.5, alto_cm: 15, ancho_cm: 20, largo_cm: 20 };
    expect(defaultsPesoMedidas(undefined)).toEqual(esperado);
    expect(defaultsPesoMedidas({ peso_default_kg: 0, alto_default_cm: 0 })).toEqual(esperado);
  });
});

describe('pesoCombo', () => {
  const productos = [
    { id: 'a', peso_kg: 0.2 },
    { id: 'b', peso_kg: 1.5 },
    { id: 'c' },
  ];

  it('suma peso × cantidad de los componentes', () => {
    const combo = { productos: [{ produto_id: 'a', quantidade: 3 }, { produto_id: 'b', quantidade: 1 }] };
    expect(pesoCombo(combo, productos)).toBe(2.1);
  });

  it('componentes sin peso o inexistentes usan el peso por defecto de configuración', () => {
    const combo = { productos: [{ produto_id: 'c', quantidade: 2 }, { produto_id: 'zz', quantidade: 1 }, { produto_id: 'a', quantidade: 1 }] };
    expect(pesoCombo(combo, productos, { peso_default_kg: 1 })).toBe(3.2);
  });

  it('combo vacío o inexistente → undefined (se usa el default de la línea)', () => {
    expect(pesoCombo(undefined, productos)).toBeUndefined();
    expect(pesoCombo({ productos: [] }, productos)).toBeUndefined();
  });
});

describe('cotización y pedido usan los mismos defaults de peso/medidas', () => {
  const bodies: Record<string, any> = {};

  beforeEach(() => {
    for (const k of Object.keys(configMock)) delete configMock[k];
    Object.assign(configMock, {
      api_key_venndelo: 'test-key',
      ciudad_origen: '05001000',
      peso_default_kg: 1.2,
      alto_default_cm: 30,
      ancho_default_cm: 25,
      largo_default_cm: 40,
    });
    for (const k of Object.keys(bodies)) delete bodies[k];
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: any) => {
      if (url.endsWith('/orders/quotation')) {
        bodies.quotation = JSON.parse(init.body);
        return new Response(JSON.stringify({ quoted_shipping_total: 17000 }), { status: 200 });
      }
      if (url.endsWith('/orders')) {
        bodies.order = JSON.parse(init.body);
        return new Response(JSON.stringify({ id: 'ord-1', status: 'PENDING', pin: '1' }), { status: 201 });
      }
      // Ciudades: falla → resolverOrigenVenndelo usa el origen local (sin red)
      throw new Error('sin red en tests');
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('un ítem sin peso ni medidas sale igual en la cotización y en createOrder', async () => {
    const items: OrderItemInput[] = [{ descripcion: 'Manual', quantidade: 2, precio: 30000 }];
    await cotizarEnvio('11001000', items, 'DC', 'COD');
    const factura = {
      numero: 'F-1', cliente_nome: 'Cliente', ciudad_destino: '11001000', payment_method_code: 'COD', descuento: 0,
    } as unknown as Factura;
    await createOrder(factura, items, 'test-key', {
      ciudad_origen: '05001000', empresa_nome: 'X', empresa_telefono: '3000000000', empresa_direccion: 'Calle 1',
    });

    const q = bodies.quotation.line_items[0];
    const o = bodies.order.line_items[0];
    const pick = (l: any) => ({ weight: l.weight, height: l.height, width: l.width, length: l.length });
    expect(pick(o)).toEqual(pick(q));
    expect(pick(o)).toEqual({ weight: 2.4, height: 30, width: 25, length: 40 });
  });
});
