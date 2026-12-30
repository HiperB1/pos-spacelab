// Lógica pura de saldos y abonos de domiciliarios (sin acceso a localStorage).
//
// Modelo:
// - Lo que debe un domiciliario = suma del total de sus facturas activas en despacho/entregadas.
// - Saldo = deuda − suma de abonos (fórmula histórica, compatible con abonos viejos).
// - Un abono puede traer `factura_ids` (abono por facturas) o no (abono manual / abonos viejos).
// - El estado por factura es solo visual: los abonos se recorren en orden cronológico; los que
//   traen `factura_ids` cubren primero esas facturas y lo que sobre, junto con los abonos
//   manuales, se reparte de la factura más vieja a la más nueva (FIFO).
import type { Abono, Factura } from './types';

/** Factura que cuenta como deuda del domiciliario. */
export function esFacturaAdeudada(f: Factura, domiciliarioId: string): boolean {
  return (
    f.domiciliario_id === domiciliarioId &&
    f.estado === 'activa' &&
    (f.estado_entrega === 'en_despacho' || f.estado_entrega === 'entregado')
  );
}

const montoValido = (n: unknown): number =>
  typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0;

export function totalAdeudado(facturas: Factura[]): number {
  return facturas.reduce((s, f) => s + montoValido(f.total), 0);
}

export function totalAbonado(abonos: Abono[]): number {
  return abonos.reduce((s, a) => s + montoValido(a.monto), 0);
}

/** Saldo pendiente: deuda − abonos, nunca negativo. */
export function calcularSaldo(facturas: Factura[], abonos: Abono[]): number {
  return Math.max(0, totalAdeudado(facturas) - totalAbonado(abonos));
}

/** Excedente (saldo a favor del domiciliario) cuando los abonos superan la deuda. */
export function calcularExcedente(facturas: Factura[], abonos: Abono[]): number {
  return Math.max(0, totalAbonado(abonos) - totalAdeudado(facturas));
}

export interface EstadoFactura {
  factura: Factura;
  abonado: number;
  restante: number;
  /** Cubierta por abonos, o marcada como pagada en datos anteriores. */
  pagada: boolean;
}

const tiempo = (fecha: string | undefined): number => {
  const t = fecha ? new Date(fecha).getTime() : NaN;
  return Number.isNaN(t) ? 0 : t;
};

/** Facturas de la más vieja a la más nueva (desempate por número). */
function ordenarFifo(facturas: Factura[]): Factura[] {
  return [...facturas].sort(
    (a, b) => tiempo(a.fecha) - tiempo(b.fecha) || String(a.numero).localeCompare(String(b.numero))
  );
}

/**
 * Calcula cuánto está abonado y cuánto resta de cada factura. No modifica nada.
 * La suma de `restante` siempre es igual a `calcularSaldo(facturas, abonos)`.
 * Devuelve las facturas en orden FIFO (más vieja primero).
 */
export function estadoFacturas(facturas: Factura[], abonos: Abono[]): EstadoFactura[] {
  const orden = ordenarFifo(facturas);
  const restante = new Map<string, number>(orden.map(f => [f.id, montoValido(f.total)]));

  // Las marcadas como pagadas en datos viejos (sin abono) reciben reparto FIFO al final,
  // para que el dinero manual cubra primero la deuda que se ve como pendiente.
  const fifo = [...orden.filter(f => !f.pagada), ...orden.filter(f => f.pagada)];

  const aplicar = (id: string, disponible: number): number => {
    const r = restante.get(id) ?? 0;
    const usado = Math.min(r, disponible);
    restante.set(id, r - usado);
    return disponible - usado;
  };

  const abonosOrdenados = [...abonos].sort((a, b) => tiempo(a.fecha) - tiempo(b.fecha));
  for (const abono of abonosOrdenados) {
    let disponible = montoValido(abono.monto);
    for (const id of abono.factura_ids ?? []) {
      if (disponible <= 0) break;
      if (restante.has(id)) disponible = aplicar(id, disponible);
    }
    for (const f of fifo) {
      if (disponible <= 0) break;
      disponible = aplicar(f.id, disponible);
    }
  }

  return orden.map(f => {
    const total = montoValido(f.total);
    const r = restante.get(f.id) ?? 0;
    return { factura: f, abonado: total - r, restante: r, pagada: r <= 0 || !!f.pagada };
  });
}

/** Facturas que aún se pueden marcar para abonar (les queda algo por pagar). */
export function facturasSeleccionables(estados: EstadoFactura[]): EstadoFactura[] {
  return estados.filter(e => e.restante > 0);
}

/** Suma de lo que resta en las facturas seleccionadas. */
export function montoSeleccion(estados: EstadoFactura[], seleccion: Iterable<string>): number {
  const ids = new Set(seleccion);
  return estados.filter(e => ids.has(e.factura.id)).reduce((s, e) => s + e.restante, 0);
}

/** Arma (sin guardar) el abono por facturas: un solo abono por la suma, con sus factura_ids. */
export function construirAbonoPorFacturas(
  domiciliarioId: string,
  estados: EstadoFactura[],
  seleccion: Iterable<string>,
  fecha: string,
  extra: { nota?: string; comprobante?: string } = {}
): Omit<Abono, 'id'> | null {
  const ids = new Set(seleccion);
  const elegidas = estados.filter(e => ids.has(e.factura.id) && e.restante > 0);
  if (elegidas.length === 0) return null;
  const monto = elegidas.reduce((s, e) => s + e.restante, 0);
  const numeros = elegidas.map(e => e.factura.numero).join(', ');
  return {
    domiciliario_id: domiciliarioId,
    monto,
    fecha,
    factura_ids: elegidas.map(e => e.factura.id),
    nota: extra.nota?.trim() || `Pago de factura${elegidas.length > 1 ? 's' : ''} ${numeros}`,
    ...(extra.comprobante ? { comprobante: extra.comprobante } : {}),
  };
}

const pesos = (n: number) => `$ ${Math.round(n).toLocaleString('es-CO')}`;

/**
 * Motivo por el que un domiciliario no se puede borrar, o null si se puede.
 * Pendiente = saldo en cualquier sentido, o pedidos en despacho que aún no están pagados.
 */
export function motivoNoBorrarDomiciliario(
  domiciliarioId: string,
  facturas: Factura[],
  abonos: Abono[]
): string | null {
  const suyos = abonos.filter(a => a.domiciliario_id === domiciliarioId);
  const adeudadas = facturas.filter(f => esFacturaAdeudada(f, domiciliarioId));
  const motivos: string[] = [];

  const saldo = calcularSaldo(adeudadas, suyos);
  if (saldo > 0) motivos.push(`debe ${pesos(saldo)}`);
  const aFavor = calcularExcedente(adeudadas, suyos);
  if (aFavor > 0) motivos.push(`tiene un saldo a favor de ${pesos(aFavor)}`);

  const sinPagar = estadoFacturas(adeudadas, suyos)
    .filter(e => !e.pagada && e.factura.estado_entrega === 'en_despacho')
    .map(e => e.factura);
  // 'despachado' viene de versiones viejas y no entra en el saldo
  const viejos = facturas.filter(f =>
    f.domiciliario_id === domiciliarioId && f.estado === 'activa' && !f.pagada &&
    (f.estado_entrega as string) === 'despachado'
  );
  const pedidos = [...sinPagar, ...viejos].map(f => f.numero);
  if (pedidos.length > 0) {
    const lista = pedidos.slice(0, 5).join(', ') + (pedidos.length > 5 ? ` y ${pedidos.length - 5} más` : '');
    motivos.push(`tiene ${pedidos.length} pedido${pedidos.length !== 1 ? 's' : ''} pendiente${pedidos.length !== 1 ? 's' : ''} (${lista})`);
  }
  return motivos.length > 0 ? motivos.join(' y ') : null;
}

export type ValidacionAbonoManual =
  | { ok: true; monto: number; excede: false }
  | { ok: true; monto: number; excede: true; exceso: number }
  | { ok: false; error: string };

/** Valida un abono manual. Si supera el saldo, es válido pero se marca `excede` para pedir confirmación. */
export function validarAbonoManual(montoTexto: string | number, saldo: number): ValidacionAbonoManual {
  const monto = typeof montoTexto === 'number' ? montoTexto : parseFloat(String(montoTexto).replace(',', '.'));
  if (!Number.isFinite(monto) || monto <= 0) return { ok: false, error: 'Ingresa un monto válido' };
  if (monto > saldo) return { ok: true, monto, excede: true, exceso: monto - saldo };
  return { ok: true, monto, excede: false };
}
