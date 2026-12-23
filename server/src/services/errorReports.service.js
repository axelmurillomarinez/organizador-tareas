import { HttpError } from '../utils/errors.js';
import { rpcAction } from './online.service.js';

// «Reportar un error» (menú Configuración). Se guarda el texto, la pantalla donde estaba la persona y su
// cuenta en error_reports (db/schema.sql); la app no los puede leer, se leen en el panel de Supabase.
// El tope (5 por cuenta cada 24 horas) y el largo los exige la base de datos.

const MAX_MESSAGE = 1000;
const MAX_SCREEN_INPUT = 300; // la base recorta a 100; más de esto ni se envía

// body: { message, screen? }
export async function submitErrorReport(db, body = {}) {
  const { message, screen = null } = body;
  if (typeof message !== 'string' || !message.trim() || message.length > MAX_MESSAGE * 2) {
    throw new HttpError(400, `Escribe qué pasó, hasta ${MAX_MESSAGE} caracteres`);
  }
  if (screen !== null && (typeof screen !== 'string' || screen.length > MAX_SCREEN_INPUT)) {
    throw new HttpError(400, 'La pantalla no es válida');
  }
  await rpcAction(db, 'submit_error_report', { p_message: message, p_screen: screen });
  return { ok: true };
}
