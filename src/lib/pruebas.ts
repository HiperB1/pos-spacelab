/**
 * Solo para pruebas: almacenamiento en memoria con cupo, como el localStorage del navegador.
 * Si no cabe, lanza y deja el valor anterior intacto.
 */
export function crearAlmacen(cupo = Infinity) {
  const datos = new Map<string, string>();
  return {
    cupo,
    datos,
    getItem(k: string) { return datos.get(k) ?? null; },
    setItem(k: string, v: string) {
      let total = k.length + v.length;
      for (const [clave, valor] of datos) if (clave !== k) total += clave.length + valor.length;
      if (total > this.cupo) throw new DOMException('Cupo excedido', 'QuotaExceededError');
      datos.set(k, v);
    },
    removeItem(k: string) { datos.delete(k); },
  };
}
