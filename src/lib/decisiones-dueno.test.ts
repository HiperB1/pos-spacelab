import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { validarMontosFactura } from './facturaValidacion';
import { reconciliarMontosFactura, validarMontosPedidoVenndelo } from './venndelo';
import { createFactura, updateFacturaVenndelo, getFactura as getFacturaById } from './database';
import { debeSugerirAnticipo, aplicarSugerenciaAnticipo, anticipoTrasCotizar } from './anticipoSugerencia';

// Decisiones del dueño para el flujo Venndelo (v1.0.7). Sin red: ninguna prueba llama a Venndelo.

const item = (precio: number, quantidade = 1, descripcion = 'prod') => ({ descripcion, precio, quantidade });

describe('Decisión A: descuento ≥ subtotal en pedido nacional se bloquea en el formulario', () => {
  it('bloquea el descuento del 100 % y sugiere "Ya Pagado"', () => {
    const msg = validarMontosFactura([item(50000)], 50000, 'nacional');
    expect(msg).toMatch(/igual o mayor al valor de los productos/);
    expect(msg).toMatch(/Ya Pagado/);
  });

  it('bloquea el descuento mayor al subtotal en nacional', () => {
    expect(validarMontosFactura([item(50000)], 60000, 'nacional')).toMatch(/Ya Pagado/);
  });

  it('permite un descuento menor al subtotal en nacional', () => {
    expect(validarMontosFactura([item(35000, 2)], 7000, 'nacional')).toBeNull();
  });

  it('en local el descuento del 100 % sigue permitido, pero no mayor al subtotal', () => {
    expect(validarMontosFactura([item(50000)], 50000, 'local')).toBeNull();
    expect(validarMontosFactura([item(50000)], 60000, 'local')).toMatch(/no puede superar/);
  });

  it('la validación de createOrder se mantiene como respaldo', () => {
    expect(validarMontosPedidoVenndelo([{ ...item(50000) }], 50000)).toMatch(/menor al subtotal/);
  });
});

describe('Decisión B: productos en $0 (regalos) solo en facturas locales', () => {
  beforeEach(() => {
    const mem = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => { mem.set(k, v); },
      removeItem: (k: string) => { mem.delete(k); },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('el formulario acepta un regalo en $0 en local', () => {
    expect(validarMontosFactura([item(50000), item(0, 1, 'Llavero de regalo')], 0, 'local')).toBeNull();
  });

  it('el formulario bloquea el $0 en nacional', () => {
    expect(validarMontosFactura([item(50000), item(0, 1, 'Llavero de regalo')], 0, 'nacional')).toMatch(/Llavero de regalo.*\$0/);
  });

  it('createFactura guarda la factura local con el regalo en $0', () => {
    const f = createFactura({
      cliente_id: '', cliente_nome: 'Ana', cliente_celular: '', cliente_nit: '', cliente_direccion: '',
      tipo_pedido: 'local',
      items: [{ descripcion: 'Figura', quantidade: 1, precio: 50000 }, { descripcion: 'Llavero de regalo', quantidade: 1, precio: 0 }],
    });
    expect(f.total).toBe(50000);
  });

  it('los precios negativos siguen bloqueados en ambos tipos', () => {
    expect(validarMontosFactura([item(-1)], 0, 'local')).toMatch(/negativo/);
    expect(validarMontosFactura([item(-1)], 0, 'nacional')).toMatch(/negativo/);
  });
});

describe('Decisión C: si Venndelo cobra distinto, la factura guarda los números de Venndelo', () => {
  it('Venndelo ignoró el descuento: total = productos Venndelo + flete y el descuento se ajusta', () => {
    // 2 × 35.000 con 10 % (7.000). Venndelo registra 70.000 de productos + 17.000 de flete.
    const r = reconciliarMontosFactura({
      facturaSubtotal: 70000, descuento: 7000, costoEnvioFactura: 16800, totalFactura: 79800, anticipo: 0,
      order: { shippingTotal: 17000, subtotal: 70000, total: 87000, totalDiscount: 0 },
    });
    expect(r.ajustadoAVenndelo).toBe(true);
    expect(r.total).toBe(87000);
    expect(r.descuento).toBe(0);
    expect(r.costoEnvio).toBe(17000);
    expect(r.verificacion?.cuadra).toBe(false);
    // La factura cuadra: subtotal − descuento + flete = total
    expect(70000 - r.descuento + r.costoEnvio).toBe(r.total);
  });

  it('con anticipo: lo que se cobra en la puerta (total − anticipo) es order.total', () => {
    const r = reconciliarMontosFactura({
      facturaSubtotal: 70000, descuento: 7000, costoEnvioFactura: 17000, totalFactura: 80000, anticipo: 17000,
      order: { shippingTotal: 17000, subtotal: 66000, total: 66000, totalDiscount: 17000 },
    });
    expect(r.ajustadoAVenndelo).toBe(true);
    expect(r.total).toBe(83000);
    expect(r.descuento).toBe(4000);
    expect(r.total - 17000).toBe(66000);
  });

  it('sin order.subtotal deduce los productos de order.total + descuentos − flete', () => {
    const r = reconciliarMontosFactura({
      facturaSubtotal: 70000, descuento: 7000, costoEnvioFactura: 17000, totalFactura: 80000, anticipo: 17000,
      order: { shippingTotal: 17000, total: 70000, totalDiscount: 17000 },
    });
    expect(r.ajustadoAVenndelo).toBe(true);
    expect(r.total).toBe(87000);
    expect(r.descuento).toBe(0);
  });

  it('si Venndelo cobra más que el subtotal sin descuento, no ajusta la factura (solo aviso)', () => {
    const r = reconciliarMontosFactura({
      facturaSubtotal: 70000, descuento: 7000, costoEnvioFactura: 17000, totalFactura: 80000, anticipo: 0,
      order: { shippingTotal: 17000, subtotal: 75000, total: 92000 },
    });
    expect(r.ajustadoAVenndelo).toBe(false);
    expect(r.descuento).toBe(7000);
    expect(r.total).toBe(80000);
    expect(r.verificacion?.cuadra).toBe(false);
  });

  it('si cuadra solo reconcilia el flete y no toca el descuento', () => {
    const r = reconciliarMontosFactura({
      facturaSubtotal: 70000, descuento: 7000, costoEnvioFactura: 16800, totalFactura: 79800, anticipo: 0,
      order: { shippingTotal: 17000, subtotal: 63000, total: 80000 },
    });
    expect(r).toMatchObject({ ajustadoAVenndelo: false, descuento: 7000, costoEnvio: 17000, total: 80000, reconciliaFlete: true });
  });

  it('si Venndelo no devolvió total, deja la factura como estaba (salvo el flete)', () => {
    const r = reconciliarMontosFactura({
      facturaSubtotal: 50000, descuento: 0, costoEnvioFactura: 17000, totalFactura: 67000, anticipo: 0,
      order: { shippingTotal: 17200 },
    });
    expect(r).toMatchObject({ ajustadoAVenndelo: false, total: 67200, descuento: 0, verificacion: null });
  });

  describe('updateFacturaVenndelo guarda el descuento ajustado', () => {
    beforeEach(() => {
      const mem = new Map<string, string>();
      vi.stubGlobal('localStorage', {
        getItem: (k: string) => mem.get(k) ?? null,
        setItem: (k: string, v: string) => { mem.set(k, v); },
        removeItem: (k: string) => { mem.delete(k); },
      });
    });
    afterEach(() => vi.unstubAllGlobals());

    it('persiste descuento, flete y total de Venndelo', () => {
      const f = createFactura({
        cliente_id: '', cliente_nome: 'Ana', cliente_celular: '3000000000', cliente_nit: '', cliente_direccion: 'Cra 1',
        tipo_pedido: 'nacional', descuento: 7000, costo_envio: 16800,
        items: [{ descripcion: 'Figura', quantidade: 2, precio: 35000 }],
      });
      updateFacturaVenndelo(f.id, { venndeloOrderId: 'ord-1', costoEnvio: 17000, total: 87000, descuento: 0 });
      const guardada: any = getFacturaById(f.id);
      expect(guardada.descuento).toBe(0);
      expect(guardada.costo_envio).toBe(17000);
      expect(guardada.total).toBe(87000);
      expect(guardada.subtotal - guardada.descuento + guardada.costo_envio).toBe(guardada.total);
    });

    it('sin descuento en los datos conserva el que tenía', () => {
      const f = createFactura({
        cliente_id: '', cliente_nome: 'Ana', cliente_celular: '', cliente_nit: '', cliente_direccion: '',
        descuento: 5000, items: [{ descripcion: 'Figura', quantidade: 1, precio: 50000 }],
      });
      updateFacturaVenndelo(f.id, { venndeloOrderId: 'ord-2', costoEnvio: 17000, total: 62000 });
      expect((getFacturaById(f.id) as any).descuento).toBe(5000);
    });
  });
});

describe('Sugerencia: anticipo de envío en vez de descuento (contra entrega)', () => {
  const base = { tipoPedido: 'nacional' as const, paymentMethod: 'COD' as const, descuento: 17000, costoEnvio: 17000 };

  it('se sugiere cuando el descuento es igual al envío cotizado', () => {
    expect(debeSugerirAnticipo(base)).toBe(true);
  });

  it('tolera $1 de diferencia y no más', () => {
    expect(debeSugerirAnticipo({ ...base, descuento: 17001 })).toBe(true);
    expect(debeSugerirAnticipo({ ...base, descuento: 16999 })).toBe(true);
    expect(debeSugerirAnticipo({ ...base, descuento: 17002 })).toBe(false);
    expect(debeSugerirAnticipo({ ...base, descuento: 16998 })).toBe(false);
  });

  it('no se sugiere fuera de contra entrega nacional, sin envío o sin descuento', () => {
    expect(debeSugerirAnticipo({ ...base, paymentMethod: 'EXTERNAL_PAYMENT' })).toBe(false);
    expect(debeSugerirAnticipo({ ...base, tipoPedido: 'local' })).toBe(false);
    expect(debeSugerirAnticipo({ ...base, costoEnvio: 0, descuento: 0 })).toBe(false);
    expect(debeSugerirAnticipo({ ...base, descuento: 0 })).toBe(false);
  });

  it('"Usar anticipo" pone el descuento en 0, el anticipo = envío y pide recotizar', () => {
    expect(aplicarSugerenciaAnticipo(17000.4)).toEqual({ descuento: 0, anticipoEnvio: 17000, recotizar: true, anticipoSigueEnvio: true });
  });

  it('tras recotizar, el anticipo sigue al nuevo envío solo si vino de "Usar anticipo"', () => {
    expect(anticipoTrasCotizar(17000, 17450, true)).toBe(17450);
    expect(anticipoTrasCotizar(17000, 17450, false)).toBe(17000);
  });

  it('la sugerencia es solo un aviso: no bloquea la emisión', () => {
    // El caso que dispara la sugerencia es válido para el formulario.
    expect(validarMontosFactura([item(50000)], 17000, 'nacional')).toBeNull();
  });
});
