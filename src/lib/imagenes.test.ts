import { describe, it, expect } from 'vitest';
import { ajustarAlLimite, LIMITE_COMPROBANTE, LIMITE_QR } from './imagenes';

// La reducción real (canvas) se prueba en el navegador; aquí, las reglas del límite.
const url = (n: number) => 'x'.repeat(n);

describe('ajustarAlLimite', () => {
  it('comprobante: usa la mejor calidad que quepa', () => {
    const r = ajustarAlLimite((escala, _t, q = 1) => url(Math.round(220_000 * escala * q)), LIMITE_COMPROBANTE);
    expect(r).toHaveLength(143_000); // 0.65 a tamaño completo; a 0.8 serían 176.000
  });

  it('QR: conserva PNG sin pérdida si cabe', () => {
    const usados: string[] = [];
    ajustarAlLimite((_e, tipo) => { usados.push(tipo); return url(1000); }, LIMITE_QR);
    expect(usados).toEqual(['image/png']);
  });

  it('nunca devuelve algo por encima del límite', () => {
    expect(() => ajustarAlLimite(() => url(5_000_000), LIMITE_COMPROBANTE)).toThrow(/demasiado grande/);
  });
});
