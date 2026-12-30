// Las imágenes se guardan dentro del mismo texto que las ventas (~5 millones de caracteres en
// total), así que se reducen antes de guardarlas. Las ya guardadas no se tocan.

export interface LimiteImagen {
  /** Lado mayor en píxeles. */
  maxLado: number;
  /** Largo máximo del data URL, que es lo que ocupa en el almacenamiento. */
  maxCaracteres: number;
  /** PNG primero: sin pérdida, para que los bordes del QR queden nítidos. */
  sinPerdida?: boolean;
}

export const LIMITE_COMPROBANTE: LimiteImagen = { maxLado: 1400, maxCaracteres: 160_000 };
export const LIMITE_QR: LimiteImagen = { maxLado: 1000, maxCaracteres: 250_000, sinPerdida: true };

const CALIDADES = [0.8, 0.65, 0.5];
const ESCALAS = [1, 0.85, 0.7, 0.6];

/**
 * Prueba de mayor a menor calidad hasta que el resultado quepa. Baja primero la calidad y
 * después el tamaño; si ni así cabe, lanza en vez de guardar algo ilegible.
 */
export function ajustarAlLimite(
  dibujar: (escala: number, tipo: 'image/png' | 'image/jpeg', calidad?: number) => string,
  limite: LimiteImagen
): string {
  const cabe = (url: string) => url.length <= limite.maxCaracteres;
  if (limite.sinPerdida) {
    const png = dibujar(1, 'image/png');
    if (cabe(png)) return png;
  }
  for (const escala of ESCALAS) {
    for (const calidad of CALIDADES) {
      const jpeg = dibujar(escala, 'image/jpeg', calidad);
      if (cabe(jpeg)) return jpeg;
    }
  }
  throw new Error('La imagen es demasiado grande. Usa una captura o recórtala.');
}

function leerArchivo(archivo: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const lector = new FileReader();
    lector.onload = () => resolve(lector.result as string);
    lector.onerror = () => reject(new Error('No se pudo leer el archivo.'));
    lector.readAsDataURL(archivo);
  });
}

function cargarImagen(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('El archivo no es una imagen que la app pueda abrir.'));
    img.src = url;
  });
}

/** Lee la imagen elegida y la devuelve como data URL reducido, listo para guardar. */
export async function prepararImagen(archivo: File, limite: LimiteImagen): Promise<string> {
  // data URL y no blob: la CSP de la app solo permite imágenes `data:`
  const img = await cargarImagen(await leerArchivo(archivo));
  const ajuste = Math.min(1, limite.maxLado / Math.max(img.naturalWidth, img.naturalHeight));

  return ajustarAlLimite((escala, tipo, calidad) => {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * ajuste * escala));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * ajuste * escala));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('No se pudo procesar la imagen.');
    ctx.fillStyle = '#fff'; // JPEG no tiene transparencia: sin esto el fondo saldría negro
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL(tipo, calidad);
  }, limite);
}
