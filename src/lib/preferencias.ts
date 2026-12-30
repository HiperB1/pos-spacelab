/**
 * Guarda un dato auxiliar (última versión vista, último respaldo…). Si el almacenamiento
 * está lleno se pierde ese dato, pero no se interrumpe lo que el usuario estaba haciendo.
 */
export function guardarPreferencia(clave: string, valor: string): void {
  try {
    localStorage.setItem(clave, valor);
  } catch (e) {
    console.warn(`[preferencias] No se pudo guardar ${clave}:`, e);
  }
}
