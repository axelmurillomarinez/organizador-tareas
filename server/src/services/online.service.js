import { HttpError, fromSupabase } from '../utils/errors.js';
import { DEFAULT_AVATAR } from './profile.service.js';

// Modo online: amigos por código, bloqueos y borrado de la cuenta.
// Todo pasa por funciones de la base de datos (db/schema.sql, sección «Amigos online»): las tablas
// no se pueden leer ni escribir directamente. Lo único que se ve de otra persona es su apodo, su
// avatar y el nombre de su rango. NUNCA devuelvas aquí el correo, display_name ni tareas.

// Edad mínima que la persona declara y versión del aviso de privacidad. Deben ser las mismas que
// client/js/privacyNotice.js (hay una prueba que lo comprueba) y, en la base, enable_online exige
// al menos MIN_AGE años.
export const MIN_AGE = 13;
export const NOTICE_VERSION = 1;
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
};

function failure(reason) {
  const [status, message] = REASONS[reason] ?? [500, 'No se pudo completar la acción'];
  return new HttpError(status, message);
}

// Llama a una función de la base de datos con la sesión de la persona.
async function rpc(db, name, args) {
  const { data, error } = await db.rpc(name, args);
  if (error) {
    if (error.code === '28000') throw new HttpError(401, 'Tu sesión ya no es válida. Inicia sesión de nuevo');
    throw fromSupabase(error);
  }
  return data;
}

// Las funciones que modifican devuelven { ok: true, ... } o { ok: false, reason }.
async function rpcAction(db, name, args) {
  const result = await rpc(db, name, args);
  if (result?.ok !== true) throw failure(result?.reason);
  return result;
}

const stateOf = (row) => ({
  enabled: row?.enabled === true,
  friend_code: row?.enabled === true ? (row.friend_code ?? null) : null,
  age_declared: row?.age_declared ?? null,
  notice_version: row?.notice_version ?? null,
});

const withAvatar = (row) => ({ ...row, avatar: row.avatar ?? DEFAULT_AVATAR });

function assertId(id) {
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

// ---------- Cuenta ----------

// Borra la cuenta y todos los datos de quien llama. No se puede deshacer.
// body: { confirm: 'BORRAR' }
export async function deleteAccount(db, body = {}) {
  if (body.confirm !== CONFIRM_WORD) {
    throw new HttpError(400, `Para borrar tu cuenta escribe ${CONFIRM_WORD}`);
  }
  await rpcAction(db, 'delete_my_account', {});
  return { ok: true };
}
