import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Download } from 'lucide-react';
import { exportDatabaseToJSON } from '../lib/backup';

/**
 * Aviso fijo cuando un guardado falla. Queda por encima de los modales y no se cierra solo:
 * desaparece cuando un guardado vuelve a funcionar o si el usuario lo oculta.
 */
export function AvisoAlmacenamiento() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const mostrar = () => setVisible(true);
    const ocultar = () => setVisible(false);
    window.addEventListener('db-save-error', mostrar);
    window.addEventListener('db-save-ok', ocultar);
    return () => {
      window.removeEventListener('db-save-error', mostrar);
      window.removeEventListener('db-save-ok', ocultar);
    };
  }, []);

  if (!visible) return null;

  return createPortal(
    <div role="alert" className="fixed top-4 left-1/2 -translate-x-1/2 z-[100] w-full max-w-2xl px-4">
      <div className="flex items-start gap-4 bg-red-950 border-2 border-red-500 rounded-2xl p-5 shadow-2xl">
        <AlertTriangle className="w-6 h-6 text-red-400 shrink-0 mt-0.5" />
        <div className="flex-1 space-y-3">
          <div>
            <p className="font-bold text-white">No se guardó la última operación</p>
            <p className="text-sm text-white/80 mt-1">
              El almacenamiento está lleno o no disponible. Lo último que hiciste no quedó registrado; lo
              anterior sigue guardado. Exporta un respaldo ahora. Después libera espacio (por ejemplo, borra
              cotizaciones viejas) y repite la operación.
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={exportDatabaseToJSON}
              className="flex items-center gap-2 px-4 py-2 rounded-xl bg-red-500 hover:bg-red-400 text-white text-sm font-bold"
            >
              <Download className="w-4 h-4" /> Exportar respaldo
            </button>
            <button
              type="button"
              onClick={() => setVisible(false)}
              className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white/70 text-sm font-bold"
            >
              Ocultar
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
