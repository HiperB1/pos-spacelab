import { describe, it, expect, vi, afterEach } from 'vitest';
import { cancelOrder } from './venndelo';
import { esErrorAmbiguoCreacion } from './venndeloPedidoErrores';

// fetch simulado: sin red. Cada respuesta se consume en orden.
function mockFetch(respuestas: Array<{ status: number; body: unknown }>) {
  const fn = vi.fn(async (_url: string, _init?: RequestInit) => {
    const r = respuestas.shift();
    if (!r) throw new Error('fetch inesperado');
    const text = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      text: async () => text,
      json: async () => JSON.parse(text),
    } as Response;
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('cancelOrder', () => {
  it('200 → éxito sin consultar getOrder', async () => {
    const f = mockFetch([{ status: 200, body: {} }]);
    await expect(cancelOrder('o1', 'k')).resolves.toEqual({ success: true });
    expect(f).toHaveBeenCalledTimes(1);
    expect(f.mock.calls[0][0]).toContain('/orders/o1/cancel');
  });

  it('400 + getOrder CANCELLED → ya cancelado', async () => {
    const f = mockFetch([
      { status: 400, body: { message: 'Order already cancelled' } },
      { status: 200, body: { id: 'o1', status: 'CANCELLED' } },
    ]);
    await expect(cancelOrder('o1', 'k')).resolves.toEqual({ success: true, alreadyCancelled: true });
    expect(f.mock.calls[1][0]).toMatch(/\/orders\/o1$/);
  });

  it('400 "cannot be cancelled" con pedido despachado → lanza (no lo toma como cancelado)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockFetch([
      { status: 400, body: { message: 'Order cannot be cancelled' } },
      { status: 200, body: { id: 'o1', status: 'DISPATCHED' } },
    ]);
    await expect(cancelOrder('o1', 'k')).rejects.toThrow('HTTP 400: Order cannot be cancelled');
  });

  it('400 y getOrder falla → lanza', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockFetch([
      { status: 400, body: { message: 'no se puede cancelar' } },
      { status: 500, body: 'boom' },
    ]);
    await expect(cancelOrder('o1', 'k')).rejects.toThrow('HTTP 400');
  });

  it('errJson.error como objeto no provoca TypeError', async () => {
    mockFetch([
      { status: 400, body: { error: { code: 'NOT_CANCELLABLE' } } },
      { status: 200, body: { id: 'o1', status: 'IN_TRANSIT' } },
    ]);
    await expect(cancelOrder('o1', 'k')).rejects.toThrow(/HTTP 400: .*NOT_CANCELLABLE/);
  });

  it('errJson.error objeto con message usa el message', async () => {
    mockFetch([
      { status: 400, body: { error: { message: 'Pedido despachado' } } },
      { status: 200, body: { id: 'o1', status: 'DISPATCHED' } },
    ]);
    await expect(cancelOrder('o1', 'k')).rejects.toThrow('HTTP 400: Pedido despachado');
  });

  it('500 → lanza sin consultar getOrder', async () => {
    const f = mockFetch([{ status: 500, body: { message: 'cancel failed' } }]);
    await expect(cancelOrder('o1', 'k')).rejects.toThrow('HTTP 500');
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe('esErrorAmbiguoCreacion', () => {
  it.each([
    'No se pudo conectar con Venndelo. Verifica tu conexión a internet.',
    'Failed to fetch',
    'Load failed',
    'NetworkError when attempting to fetch resource.',
    'The operation timed out',
    'Request timeout',
    'The user aborted a request.',
    'Venndelo respondió con error 502: Bad Gateway',
    'Venndelo respondió con error 500: Internal Server Error',
    'Venndelo no devolvió un ID de orden válido. Response: {}. El pedido podría no haberse creado.',
    'Error desconocido al crear pedido en Venndelo',
    '',
  ])('ambiguo: %s', (msg) => {
    expect(esErrorAmbiguoCreacion(msg)).toBe(true);
  });

  it.each([
    'Venndelo respondió con error 422: invalid city',
    'Venndelo respondió con error 400: variation_id is required',
    'Venndelo respondió con error 401: unauthorized',
  ])('no ambiguo (rechazo claro): %s', (msg) => {
    expect(esErrorAmbiguoCreacion(msg)).toBe(false);
  });

  it('null/undefined se trata como ambiguo', () => {
    expect(esErrorAmbiguoCreacion(undefined)).toBe(true);
    expect(esErrorAmbiguoCreacion(null)).toBe(true);
  });
});
