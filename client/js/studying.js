import { api } from './api.js';
import { LOCAL_MODE } from './local/mode.js';
import { NOTICE_VERSION } from './privacyNotice.js';
import { askEnableOnline } from './onlineDialogs.js';

// «Estudiando ahora» (fase 13): el bloque de enfoque avisa a la base de datos que estás estudiando, y los amigos que
// también activaron la función lo ven. Opcional y apagado por omisión; si la persona no la activó, la base no hace nada.

// Activa o apaga la función. Responde el estado del modo online (con show_studying).
export const setShowStudying = (visible) => api.put('/online/studying/visibility', { visible });

// El aviso de privacidad cambió (versión 7): pide aceptarlo otra vez. Devuelve el estado nuevo del modo online o null.
export async function acceptCurrentNotice() {
  const accepted = await askEnableOnline({
    title: 'El aviso de privacidad cambió',
    intro: 'Ahora incluye tu racha y «Mi semana», «Estudiando ahora» (opcional) y la meta de la semana en clases y grupos. Léelo para usar esas funciones.',
    confirmLabel: 'Aceptar',
  });
  if (!accepted) return null;
  return api.post('/online/enable', { age_confirmed: true, notice_version: NOTICE_VERSION });
}

// «Estoy estudiando» durante minutes (1 a 60), o 0 para dejar de aparecer. Nunca molesta: si falla, no pasa nada
// (el aviso vence solo en unos minutos). Sin cuenta no hace nada.
export function announceStudying(minutes) {
  if (LOCAL_MODE) return;
  api.put('/online/studying', { minutes }).catch(() => {});
}
