import { HttpError, fromSupabase } from '../utils/errors.js';
import { DEFAULT_AVATAR } from './profile.service.js';
import { removeFiles } from '../utils/storage.js';

// Modo online: amigos por código o enlace de invitación, bloqueos, reportes, ranking mensual entre
// amigos y borrado de la cuenta (los grupos están en groups.service.js, que usa los mismos ayudantes de aquí).
// Todo pasa por funciones de la base de datos (db/schema.sql, secciones «Amigos online» e
// «Invitaciones por enlace, reportes y grupos o clases»): las tablas
// no se pueden leer ni escribir directamente. Lo único que se ve de otra persona es su apodo, su
// avatar y el nombre de su rango y, solo en el ranking mensual de amigos, cuántas tareas completó
// ese mes. NUNCA devuelvas aquí el correo, display_name, ids de personas ni el contenido de tareas.

// Edad mínima que la persona declara y versión del aviso de privacidad. Deben ser las mismas que
// client/js/privacyNotice.js (hay una prueba que lo comprueba) y, en la base, enable_online exige
// al menos MIN_AGE años.
export const MIN_AGE = 13;
export const NOTICE_VERSION = 7;
export const CONFIRM_WORD = 'BORRAR';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE_LENGTH = 8;
const MAX_CODE_INPUT = 40; // lo que se escribe puede traer guion o espacios; más que esto no es un código

// Motivos que devuelven las funciones de la base de datos → [estado HTTP, mensaje para la persona].
// 429 no se usa a propósito: el cliente lo traduce a «espera unos segundos», pero este límite es de una hora.
const REASONS = {
  age_required: [400, `Para activar el modo online debes declarar que tienes al menos ${MIN_AGE} años`],
  notice_required: [400, 'Primero lee el aviso de privacidad'],
  code_unavailable: [503, 'No se pudo crear tu código. Inténtalo de nuevo en unos segundos'],
  online_off: [409, 'Activa el modo online para usar esta función'],
  bad_code: [404, 'No encontramos a nadie con ese código. Revísalo e inténtalo de nuevo'],
  too_many_attempts: [403, 'Probaste demasiados códigos incorrectos. Espera una hora e inténtalo de nuevo'],
  own_code: [400, 'Ese es tu propio código'],
  blocked_by_me: [409, 'Tienes bloqueada a esa persona. Desbloquéala primero'],
  already_friends: [409, 'Ya son amigos'],
  already_sent: [409, 'Ya le enviaste una solicitud a esa persona'],
  already_requested_you: [409, 'Esa persona ya te envió una solicitud: acéptala en «Solicitudes»'],
  too_many_pending: [409, 'Tienes demasiadas solicitudes pendientes (máximo 20). Espera respuesta o cancela alguna'],
  friend_limit: [409, 'Llegaste al máximo de 50 amigos'],
  unavailable: [409, 'No se pudo completar la acción con esa persona'],
  not_found: [404, 'No se encontró: puede que ya haya cambiado. Actualiza la pantalla'],
  // Ranking
  bad_value: [400, 'Indica si quieres aparecer o no en el ranking'],
  // «Estudiando ahora» (fase 13)
  bad_minutes: [400, 'Los minutos deben ser un número entero de 0 a 60'],
  // Invitaciones por enlace
  bad_token: [404, 'Este enlace no es válido. Pídele a tu amigo que te mande uno nuevo'],
  invite_closed: [410, 'Este enlace ya no sirve: caducó, se canceló o ya lo usó el máximo de personas. Pídele uno nuevo'],
  own_invite: [400, 'Ese es tu propio enlace de invitación'],
  already_used: [409, 'Ya usaste este enlace. Pídele uno nuevo o envíale una solicitud con su código'],
  // Reportes
  bad_reason: [400, 'Elige un motivo de la lista'],
  reports_limit: [409, 'Ya enviaste muchos reportes hoy (máximo 10 cada 24 horas). Inténtalo más tarde'],
  // Grupos
  bad_name: [400, 'El nombre del grupo debe tener entre 1 y 40 caracteres'],
  name_chars: [400, 'El nombre del grupo solo puede llevar letras, números, espacios y . _ - (sin emojis ni otros signos, ni direcciones web)'],
  name_not_allowed: [400, 'Ese nombre no está permitido. Elige otro'],
  too_many_created: [409, 'Ya creaste 3 grupos (el máximo). Sal de alguno para crear otro'],
  too_many_groups: [409, 'Ya estás en 5 grupos (el máximo). Sal de alguno para entrar a otro'],
  group_full: [409, 'Ese grupo ya está lleno (máximo 40 personas, 60 en una clase)'],
  already_member: [409, 'Ya estás en ese grupo'],
  // Clases y maestros (fase 11A)
  not_teacher: [403, 'Solo los maestros pueden hacer esto'],
  already_teacher: [409, 'Tu cuenta ya es de maestro'],
  bad_teacher_code: [404, 'Ese código de maestro no es válido o ya se usó. Pídele uno nuevo a quien administra la app'],
  too_many_classes: [409, 'Ya creaste 10 clases (el máximo). Borra alguna para crear otra'],
  bad_syllabus: [400, 'El temario puede tener hasta 5000 caracteres'],
  // Tareas de clase (fase 11B)
  bad_title: [400, 'El título de la tarea debe tener entre 1 y 200 caracteres'],
  bad_description: [400, 'La descripción de la tarea puede tener hasta 2000 caracteres'],
  too_many_class_tasks: [409, 'Esta clase ya tiene 30 tareas (el máximo). Borra alguna para publicar otra'],
  already_added: [409, 'Ya agregaste esa tarea a tus tareas'],
  // Fotos y cuestionarios (fase 12)
  bad_kind: [400, 'Tipo de foto no válido'],
  bad_size: [400, 'La foto es demasiado grande (máximo 600 KB)'],
  too_many: [409, 'Ya tienes 20 fotos de apuntes y temarios (el máximo). Borra alguna para subir otra'],
  bad_questions: [400, 'Revisa las preguntas del cuestionario'],
  no_questions: [400, 'El cuestionario necesita al menos una pregunta'],
  too_many_questions: [400, 'Un cuestionario puede tener hasta 50 preguntas'],
  bad_prompt: [400, 'Cada pregunta necesita su texto (máximo 500 caracteres)'],
  bad_options: [400, 'Una pregunta de opción múltiple necesita de 2 a 5 opciones con texto'],
  bad_answer: [400, 'Revisa la respuesta correcta de cada pregunta'],
  bad_scope: [400, 'Un cuestionario es personal o de una clase, no las dos cosas, y no cambia de uno a otro'],
  bad_answers: [400, 'Las respuestas del cuestionario no tienen el formato correcto'],
  too_many_quizzes: [409, 'Llegaste al máximo de 30 cuestionarios. Borra alguno para crear otro'],
  own_class_quiz: [400, 'Eres quien publicó este cuestionario: tus alumnos son quienes lo contestan'],
  // Reportar un error (fase 3 del rediseño)
  bad_message: [400, 'Escribe qué pasó, hasta 1000 caracteres'],
  too_many_reports: [409, 'Ya enviaste 5 reportes hoy. Inténtalo mañana'],
  // Borrar la cuenta (403 y no 401: un 401 cerraría la sesión; ni 429, que el cliente traduce a «espera unos segundos»)
  wrong_password: [403, 'La contraseña no es correcta'],
  too_many_password_attempts: [403, 'Escribiste mal la contraseña demasiadas veces. Espera 15 minutos e inténtalo de nuevo'],
};

// overrides: mensajes propios para una llamada en concreto (por ejemplo, «bad_code» de un grupo)
function failure(reason, overrides = {}) {
  const [status, message] = overrides[reason] ?? REASONS[reason] ?? [500, 'No se pudo completar la acción'];
  return new HttpError(status, message);
}

// Llama a una función de la base de datos con la sesión de la persona.
export async function rpc(db, name, args) {
  const { data, error } = await db.rpc(name, args);
  if (error) {
    if (error.code === '28000') throw new HttpError(401, 'Tu sesión ya no es válida. Inicia sesión de nuevo');
    throw fromSupabase(error);
  }
  return data;
}

// Las funciones que modifican devuelven { ok: true, ... } o { ok: false, reason }.
export async function rpcAction(db, name, args, overrides) {
  const result = await rpc(db, name, args);
  if (result?.ok !== true) throw failure(result?.reason, overrides);
  return result;
}

const stateOf = (row) => ({
  enabled: row?.enabled === true,
  friend_code: row?.enabled === true ? (row.friend_code ?? null) : null,
  age_declared: row?.age_declared ?? null,
  notice_version: row?.notice_version ?? null,
  show_in_rankings: row?.show_in_rankings !== false,
  show_studying: row?.show_studying === true,
});

export const withAvatar = (row) => ({ ...row, avatar: row.avatar ?? DEFAULT_AVATAR });

export function assertId(id) {
  if (typeof id !== 'string' || !UUID.test(id)) throw new HttpError(400, 'Identificador con formato inválido');
  return id;
}

// Orden alfabético en español (sin distinguir mayúsculas ni acentos); sin apodo, al final.
const collator = new Intl.Collator('es', { sensitivity: 'base' });
export function sortByNickname(rows) {
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      const an = a.row.nickname;
      const bn = b.row.nickname;
      if (an == null && bn == null) return a.index - b.index;
      if (an == null) return 1;
      if (bn == null) return -1;
      return collator.compare(an, bn) || a.index - b.index;
    })
    .map(({ row }) => row);
}

// ---------- Modo online ----------

export async function getOnlineState(db) {
  return stateOf(await rpc(db, 'online_state', {}));
}

// body: { age_confirmed: true, notice_version: <la versión actual del aviso> }
export async function enableOnline(db, body = {}) {
  if (body.age_confirmed !== true) {
    throw new HttpError(400, `Marca que tienes al menos ${MIN_AGE} años para activar el modo online`);
  }
  if (body.notice_version !== NOTICE_VERSION) {
    throw new HttpError(400, 'El aviso de privacidad cambió. Vuelve a leerlo y acéptalo');
  }
  return stateOf(
    await rpcAction(db, 'enable_online', { p_age_declared: MIN_AGE, p_notice_version: NOTICE_VERSION }),
  );
}

export async function disableOnline(db) {
  return stateOf(await rpcAction(db, 'disable_online', {}));
}

export async function regenerateCode(db) {
  return stateOf(await rpcAction(db, 'regenerate_friend_code', {}));
}

// ---------- Solicitudes y amigos ----------

// body: { code } con el código del amigo, con o sin guion y en mayúsculas o minúsculas.
export async function sendRequest(db, body = {}) {
  if (typeof body.code !== 'string') throw new HttpError(400, 'Escribe el código de tu amigo');
  if (body.code.length > MAX_CODE_INPUT) throw new HttpError(400, `El código tiene ${CODE_LENGTH} caracteres`);
  const code = body.code.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (code.length !== CODE_LENGTH) throw new HttpError(400, `El código tiene ${CODE_LENGTH} caracteres`);
  const result = await rpcAction(db, 'send_friend_request', { p_code: code });
  return { id: result.id, nickname: result.nickname ?? null, avatar: result.avatar ?? DEFAULT_AVATAR };
}

export async function listRequests(db) {
  const data = await rpc(db, 'list_friend_requests', {});
  return {
    incoming: (data?.incoming ?? []).map(withAvatar),
    outgoing: (data?.outgoing ?? []).map(withAvatar),
  };
}

export async function acceptRequest(db, id) {
  await rpcAction(db, 'accept_friend_request', { p_id: assertId(id) });
  return { ok: true };
}

// Quitar un amigo, rechazar una solicitud recibida o cancelar una enviada.
export async function removeFriendship(db, id) {
  await rpcAction(db, 'remove_friendship', { p_id: assertId(id) });
  return { ok: true };
}

export async function listFriends(db) {
  const data = await rpc(db, 'list_friends', {});
  return sortByNickname((data ?? []).map(withAvatar));
}

// ---------- Ranking mensual entre amigos ----------

// Qué devuelve la base de datos de cada fila del ranking. Se copian solo estos campos (nunca ids de
// personas): lo único nuevo que ven los amigos es cuántas tareas completaste en el mes.
const RANKING_FIELDS = ['position', 'nickname', 'avatar', 'photo', 'rank_id', 'rank_name', 'tasks', 'is_me'];

// Mismo puesto → primero tú, luego orden alfabético en español; sin apodo, al final.
export function sortRanking(rows) {
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      if (a.row.position !== b.row.position) return a.row.position - b.row.position;
      if (a.row.is_me !== b.row.is_me) return a.row.is_me ? -1 : 1;
      const an = a.row.nickname;
      const bn = b.row.nickname;
      if (an == null && bn == null) return a.index - b.index;
      if (an == null) return 1;
      if (bn == null) return -1;
      return collator.compare(an, bn) || a.index - b.index;
    })
    .map(({ row }) => row);
}

// { month: 'AAAA-MM', joined, daily_cap, rows }. joined = false (y sin filas) si la persona no
// aparece en el ranking (aviso viejo o salió): así tampoco ve a los demás.
export async function getRanking(db) {
  const result = await rpcAction(db, 'get_friends_ranking', {});
  // Si no apareces, tampoco ves a nadie (la base ya lo garantiza; aquí se vuelve a asegurar).
  const rows = (result.joined === true ? (result.rows ?? []) : []).map((row) => withAvatar(Object.fromEntries(RANKING_FIELDS.map((key) => [key, row[key] ?? null]))));
  return {
    month: result.month,
    joined: result.joined === true,
    daily_cap: result.daily_cap,
    rows: sortRanking(rows),
  };
}

// body: { visible: true | false } → salir del ranking o volver a aparecer. Responde el estado del modo online.
export async function setRankingVisibility(db, body = {}) {
  if (typeof body.visible !== 'boolean') throw failure('bad_value');
  return stateOf(await rpcAction(db, 'set_ranking_visibility', { p_visible: body.visible }));
}

// ---------- «Estudiando ahora» (fase 13) ----------
// Opcional y apagado por omisión. Un amigo solo ve que estás en un bloque de enfoque (apodo y avatar), nunca qué
// estudias ni desde cuándo, y solo si los dos lo activaron y aceptaron el aviso versión 7.

// body: { visible: boolean } → activar o apagar. Responde el estado del modo online.
export async function setShowStudying(db, body = {}) {
  if (typeof body.visible !== 'boolean') {
    throw failure('bad_value', { bad_value: [400, 'Indica si quieres que tus amigos vean cuándo estudias'] });
  }
  return stateOf(await rpcAction(db, 'set_show_studying', { p_visible: body.visible }));
}

// body: { minutes: 0 a 60 } → «estoy estudiando» durante esos minutos; 0 deja de aparecer. Si la persona no activó la
// función no hace nada y responde bien, así el cliente puede llamarla siempre.
export async function setStudying(db, body = {}) {
  if (!Number.isInteger(body.minutes) || body.minutes < 0 || body.minutes > 60) throw failure('bad_minutes');
  const result = await rpcAction(db, 'set_studying', { p_minutes: body.minutes });
  return { active: result.active === true };
}

// { joined, rows: [{ nickname, avatar, photo }] }. Sin activar la función, joined = false y no hay filas.
export async function getFriendsStudying(db) {
  const result = await rpcAction(db, 'friends_studying', {});
  const rows = result.joined === true ? (result.rows ?? []) : [];
  return {
    joined: result.joined === true,
    rows: sortByNickname(rows.map((row) => withAvatar({ nickname: row.nickname ?? null, avatar: row.avatar ?? null, photo: row.photo ?? null }))),
  };
}

// ---------- Bloqueos ----------

export async function blockUser(db, friendshipId) {
  await rpcAction(db, 'block_user', { p_friendship_id: assertId(friendshipId) });
  return { ok: true };
}

export async function listBlocks(db) {
  const data = await rpc(db, 'list_blocks', {});
  return (data ?? []).map(withAvatar);
}

export async function unblockUser(db, blockId) {
  await rpcAction(db, 'unblock_user', { p_block_id: assertId(blockId) });
  return { ok: true };
}

// ---------- Invitaciones por enlace ----------

// El token viaja en el cuerpo de la petición (no en la URL) para que no quede en los registros del servidor.
const TOKEN = /^[0-9a-fA-F]{32}$/;
function cleanToken(value) {
  const token = typeof value === 'string' ? value.trim() : '';
  if (!TOKEN.test(token)) throw new HttpError(400, 'El enlace de invitación no es válido');
  return token.toLowerCase();
}

// Motivos de un reporte (los mismos que acepta la base de datos y que ofrece la pantalla).
export const REPORT_REASONS = ['offensive_nickname', 'harassment', 'spam', 'impersonation', 'inappropriate_photo', 'other'];
export function cleanReason(value) {
  if (typeof value !== 'string' || !REPORT_REASONS.includes(value)) throw failure('bad_reason');
  return value;
}

// Devuelve el enlace activo de la persona o crea uno (7 días, hasta 5 personas).
export async function ensureInvite(db) {
  const result = await rpcAction(db, 'ensure_friend_invite', {});
  return { token: result.token, expires_at: result.expires_at, max_uses: result.max_uses, uses: result.uses };
}

export async function revokeInvite(db) {
  await rpcAction(db, 'revoke_friend_invite', {});
  return { ok: true };
}

// Quién invita, para mostrarlo antes de aceptar.
export async function previewInvite(db, body = {}) {
  const result = await rpcAction(db, 'preview_friend_invite', { p_token: cleanToken(body.token) });
  return {
    nickname: result.nickname ?? null,
    avatar: result.avatar ?? DEFAULT_AVATAR,
    already_friends: result.already_friends === true,
  };
}

export async function acceptInvite(db, body = {}) {
  const result = await rpcAction(db, 'accept_friend_invite', { p_token: cleanToken(body.token) });
  return { id: result.id, nickname: result.nickname ?? null, avatar: result.avatar ?? DEFAULT_AVATAR };
}

// ---------- Reportes ----------

// Reporta a un amigo. body: { reason }. Solo lo ve quien administra la base de datos.
export async function reportFriend(db, friendshipId, body = {}) {
  await rpcAction(db, 'report_friend', { p_friendship_id: assertId(friendshipId), p_reason: cleanReason(body.reason) });
  return { ok: true };
}

// ---------- Cuenta ----------

// Borra la cuenta y todos los datos de quien llama. No se puede deshacer.
// body: { confirm: 'BORRAR', password }. La contraseña se comprueba dentro de la base de datos
// (delete_my_account), que es lo único que no se puede saltar llamando directo a Supabase.
// Nunca la registres ni la devuelvas en un mensaje.
export async function deleteAccount(db, body = {}) {
  if (body.confirm !== CONFIRM_WORD) {
    throw new HttpError(400, `Para borrar tu cuenta escribe ${CONFIRM_WORD}`);
  }
  if (typeof body.password !== 'string' || body.password === '') {
    throw new HttpError(400, 'Escribe tu contraseña para borrar la cuenta');
  }
  // Las rutas de las fotos hay que pedirlas ANTES: al borrar la cuenta se borran también sus filas. Con la sesión aún
  // válida se borran los archivos; si algo falla solo quedan archivos huérfanos que nadie puede leer.
  const paths = await rpc(db, 'my_photo_paths', {}).catch(() => []);
  await rpcAction(db, 'delete_my_account', { p_password: body.password });
  await removeFiles(db, paths);
  return { ok: true };
}
