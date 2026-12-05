import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  createOrder,
  distribuirDescuento,
  validarMontosPedidoVenndelo,
  verificarTotalPedido,
  type OrderItemInput,
} from './venndelo';
import { createFactura } from './database';
import type { Factura } from './types';

// Pruebas de montos, descuentos y validación (hallazgos 1, 4, 8 y 9 de la revisión de
// Venndelo). Todo con fetch simulado: ninguna prueba sale a la red.

const item = (precio: number, quantidade: number, extra: Partial<OrderItemInput> = {}): OrderItemInput => ({
  descripcion: 'prod',
  precio,
  quantidade,
  ...extra,
});

const configOrden = {
  ciudad_origen: '05001000',
  empresa_nome: 'Tienda',
  empresa_telefono: '3001234567',
  empresa_direccion: 'Calle 1',
};

function facturaBase(extra: Partial<Factura> = {}): Factura {
  return {
    id: 'f1',
    numero: 'FAC00001',
    cliente_nome: 'Ana',
    cliente_celular: '3000000000',
    cliente_direccion: 'Cra 1',
    ciudad_destino: '05001000',
    payment_method_code: 'COD',
    descuento: 0,
    ...extra,
  } as Factura;
}

type Respuesta = { status: number; body: unknown };

/** fetch simulado: responde según la URL y guarda el body enviado a /orders. */
function mockFetch(respuestaOrden: Respuesta) {
  const enviados: any[] = [];
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes('/region/cities')) {
      return new Response(JSON.stringify({
        items: [{ code: '05001000', name: 'Medellín', subdivision_code: '05', country_code: 'CO', service_status: 'ACTIVE' }],
      }), { status: 200 });
    }
    if (url.endsWith('/orders') && init?.method === 'POST') {
      enviados.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify(respuestaOrden.body), { status: respuestaOrden.status });
    }
    throw new Error(`URL inesperada en el test: ${url}`);
  });
  vi.stubGlobal('fetch', fn);
  return { fn, enviados };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('validarMontosPedidoVenndelo (H1, H8, H9)', () => {
  it('acepta un pedido normal con descuento menor al subtotal', () => {
    expect(validarMontosPedidoVenndelo([item(35000, 2)], 7000)).toBeNull();
    expect(validarMontosPedidoVenndelo([item(35000, 2)], 0)).toBeNull();
  });

  it('rechaza descuento igual o mayor al subtotal (100 %)', () => {
    expect(validarMontosPedidoVenndelo([item(50000, 1)], 50000)).toMatch(/menor al subtotal/);
    expect(validarMontosPedidoVenndelo([item(50000, 1)], 60000)).toMatch(/menor al subtotal/);
  });

  it('rechaza descuento negativo', () => {
    expect(validarMontosPedidoVenndelo([item(50000, 1)], -5000)).toMatch(/negativo/);
  });

  it('rechaza precio 0 o negativo y sugiere el campo Descuento', () => {
    expect(validarMontosPedidoVenndelo([item(50000, 1), item(0, 1)], 5000)).toMatch(/mayor a \$0.*Descuento/);
    expect(validarMontosPedidoVenndelo([item(50000, 1), item(-10000, 1)], 0)).toMatch(/Descuento/);
  });

  it('rechaza cantidades no enteras o menores a 1', () => {
    expect(validarMontosPedidoVenndelo([item(50000, 0)], 0)).toMatch(/entero/);
    expect(validarMontosPedidoVenndelo([item(50000, 1.5)], 0)).toMatch(/entero/);
  });

  it('rechaza un descuento casi total que deja una línea en $0', () => {
    // 50.000 + 100 con descuento de 50.050 → unit_price [50, 0]
    expect(validarMontosPedidoVenndelo([item(50000, 1), item(100, 1)], 50050)).toMatch(/quedaría en \$0/);
  });
});

describe('distribuirDescuento redondea siempre a pesos enteros (H8)', () => {
  it('sin descuento redondea los unit_price con decimales', () => {
    const r = distribuirDescuento([item(35000.5, 1), item(1000.4, 2)], 0);
    expect(r.itemsAjustados.map(i => i.precio)).toEqual([35001, 1000]);
    expect(r.targetTotal).toBe(37001);
  });

  it('sin descuento y precios enteros deja los items intactos', () => {
    const items = [item(43000, 5)];
    expect(distribuirDescuento(items, 0).itemsAjustados).toEqual(items);
  });
});

describe('createOrder no envía precios llenos si el descuento no se puede aplicar (H1)', () => {
  it('descuento del 100 %: lanza error y no llama a la red', async () => {
    const { fn } = mockFetch({ status: 201, body: { id: 'x' } });
    await expect(
      createOrder(facturaBase({ descuento: 50000 }), [item(50000, 1)], 'key-test', configOrden)
    ).rejects.toThrow(/menor al subtotal/);
    expect(fn).not.toHaveBeenCalled();
  });

  it('descuento negativo: lanza error y no llama a la red', async () => {
    const { fn } = mockFetch({ status: 201, body: { id: 'x' } });
    await expect(
      createOrder(facturaBase({ descuento: -5000 }), [item(50000, 1)], 'key-test', configOrden)
    ).rejects.toThrow(/negativo/);
    expect(fn).not.toHaveBeenCalled();
  });

  it('línea negativa: lanza error y no llama a la red', async () => {
    const { fn } = mockFetch({ status: 201, body: { id: 'x' } });
    await expect(
      createOrder(facturaBase(), [item(50000, 1), item(-10000, 1)], 'key-test', configOrden)
    ).rejects.toThrow(/Descuento/);
    expect(fn).not.toHaveBeenCalled();
  });

  it('precio con decimales sin descuento: envía unit_price entero y devuelve el subtotal de Venndelo', async () => {
    const { enviados } = mockFetch({
      status: 201,
      body: { id: 'ord-1', status: 'PENDING', subtotal: 35001, shipping_total: 17000, total: 52001 },
    });
    const r = await createOrder(facturaBase(), [item(35000.5, 1)], 'key-test', configOrden);
    expect(enviados[0].line_items[0].unit_price).toBe(35001);
    expect(r?.subtotal).toBe(35001);
    expect(r?.total).toBe(52001);
  });
});

describe('verificarTotalPedido (H4)', () => {
  it('cuadra cuando Venndelo cobra lo mismo que la factura', () => {
    const v = verificarTotalPedido({ facturaSubtotal: 70000, descuento: 7000, costoEnvio: 17000, anticipo: 0, totalVenndelo: 80000 });
    expect(v).toMatchObject({ esperado: 80000, diferencia: 0, cuadra: true });
  });

  it('descuenta el anticipo de lo esperado', () => {
    const v = verificarTotalPedido({ facturaSubtotal: 50000, descuento: 0, costoEnvio: 17000, anticipo: 17000, totalVenndelo: 50000 });
    expect(v?.cuadra).toBe(true);
  });

  it('tolera $1 de diferencia', () => {
    const v = verificarTotalPedido({ facturaSubtotal: 50000, descuento: 0, costoEnvio: 17000, anticipo: 0, totalVenndelo: 67001 });
    expect(v?.cuadra).toBe(true);
  });

  it('detecta que Venndelo repreció e ignoró el descuento (cobra de más)', () => {
    // 2 × 35.000 con 10 %: la factura espera 63.000 + 17.000; Venndelo cobra 70.000 + 17.000.
    const v = verificarTotalPedido({ facturaSubtotal: 70000, descuento: 7000, costoEnvio: 17000, anticipo: 0, totalVenndelo: 87000 });
    expect(v).toMatchObject({ esperado: 80000, totalVenndelo: 87000, diferencia: 7000, cuadra: false });
  });

  it('retorna null si Venndelo no devolvió total', () => {
    expect(verificarTotalPedido({ facturaSubtotal: 1, descuento: 0, costoEnvio: 0, anticipo: 0, totalVenndelo: undefined })).toBeNull();
  });
});

describe('createFactura valida montos (H1, H8, H9)', () => {
  beforeEach(() => {
    const mem = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => { mem.set(k, v); },
      removeItem: (k: string) => { mem.delete(k); },
    });
  });

  const datos = (extra: Record<string, unknown> = {}) => ({
    cliente_id: '',
    cliente_nome: 'Ana',
    cliente_celular: '',
    cliente_nit: '',
    cliente_direccion: '',
    items: [{ descripcion: 'prod', quantidade: 1, precio: 50000 }],
    ...extra,
  });

  it('crea una factura válida', () => {
    const f = createFactura(datos({ descuento: 5000 }));
    expect(f.total).toBe(45000);
    expect(f.iva).toBe(0);
  });

  it('permite descuento igual al subtotal (100 %)', () => {
    expect(createFactura(datos({ descuento: 50000 })).total).toBe(0);
  });

  it('rechaza descuento mayor al subtotal', () => {
    expect(() => createFactura(datos({ descuento: 60000 }))).toThrow(/superar el subtotal/);
  });

  it('rechaza descuento negativo', () => {
    expect(() => createFactura(datos({ descuento: -5000 }))).toThrow(/negativo/);
  });

  it('rechaza líneas con precio negativo', () => {
    expect(() => createFactura(datos({
      items: [{ descripcion: 'prod', quantidade: 1, precio: 50000 }, { descripcion: 'Descuento', quantidade: 1, precio: -10000 }],
    }))).toThrow(/negativo/);
  });

  it('rechaza cantidades no enteras o menores a 1', () => {
    expect(() => createFactura(datos({ items: [{ descripcion: 'prod', quantidade: 0, precio: 1000 }] }))).toThrow(/entero/);
    expect(() => createFactura(datos({ items: [{ descripcion: 'prod', quantidade: 1.5, precio: 1000 }] }))).toThrow(/entero/);
  });
});
