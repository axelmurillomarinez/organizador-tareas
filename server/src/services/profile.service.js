import { HttpError, fromSupabase } from '../utils/errors.js';
import { isNicknameClean } from '../utils/nicknameFilter.js';

// Perfil público del usuario: apodo y avatar (tabla public_profiles). Es lo único que otras
// personas podrán llegar a ver. NUNCA uses aquí display_name ni el correo (ver db/schema.sql).
// En la base, null significa «sin apodo» / «avatar por defecto»; aquí el avatar siempre se
// devuelve con un valor concreto.

// Claves de los avatares. Deben ser las mismas que client/js/avatars.js (hay una prueba que lo
// comprueba). Se guardan las claves, no los emojis, para poder cambiar el dibujo sin tocar datos.
export const AVATAR_KEYS = [
  'zorro', 'panda', 'gato', 'perro', 'buho', 'pulpo',
  'rana', 'koala', 'leon', 'cohete', 'estrella', 'libro',
];
export const DEFAULT_AVATAR = 'estrella';

const NICKNAME_MIN = 2;
const NICKNAME_MAX = 20;
const LETTERS = 'A-Za-z0-9\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u00FF\\u0100-\\u017F';
// Mismas reglas que la restricción public_profiles_nickname_check de la base de datos.
const NICKNAME_CHARS = new RegExp(`^[${LETTERS} _.-]+$`);
const HAS_LETTER_OR_DIGIT = new RegExp(`[${LETTERS}]`);
const LOOKS_LIKE_DOMAIN = /\.[A-Za-z]{2}/;
const FIELDS = 'nickname, avatar, photo_id';
const NICKNAME_NOT_ALLOWED = 'Ese apodo no está permitido. Prueba con otro.';

function withDefaults(row) {
  // photo: id de tu foto de perfil (fase 12) o null; los bytes se piden en GET /api/photos/:id/file
  return { nickname: row?.nickname ?? null, avatar: row?.avatar ?? DEFAULT_AVATAR, photo: row?.photo_id ?? null };
}

// Devuelve el apodo limpio (o null si lo dejó vacío) o lanza un 400 con un mensaje para la persona.
// Limpia: normaliza el texto (las tildes escritas en dos partes quedan como una sola), quita
// espacios al inicio y al final y reduce los dobles. No cambia nada más: lo demás se rechaza.
export function cleanNickname(value) {
  if (value === null) return null;
  if (typeof value !== 'string') throw new HttpError(400, 'El apodo debe ser texto');
  const nickname = value.normalize('NFC').trim().replace(/ {2,}/g, ' ');
  if (nickname === '') return null;

  const length = Array.from(nickname).length;
  if (length < NICKNAME_MIN) throw new HttpError(400, `El apodo debe tener al menos ${NICKNAME_MIN} caracteres`);
  if (length > NICKNAME_MAX) throw new HttpError(400, `El apodo puede tener hasta ${NICKNAME_MAX} caracteres`);
  if (!NICKNAME_CHARS.test(nickname)) {
    throw new HttpError(400, 'El apodo solo puede tener letras, números, espacios y los signos _ . -');
  }
  if (!HAS_LETTER_OR_DIGIT.test(nickname)) {
    throw new HttpError(400, 'El apodo debe tener al menos una letra o un número');
  }
  if (LOOKS_LIKE_DOMAIN.test(nickname)) {
    throw new HttpError(400, 'El apodo no puede parecer un enlace: después de un punto no pueden ir dos letras');
  }
  if (!isNicknameClean(nickname)) throw new HttpError(400, NICKNAME_NOT_ALLOWED);
  return nickname;
}

// Un apodo guardado antes del filtro de apodos que no lo pasa: la base de datos no deja guardar
// ningún cambio del perfil (ni siquiera el avatar) hasta que se cambie.
function profileError(error) {
  if (error.code === '23514' && String(error.message).includes('public_profiles_nickname_clean_check')) {
    return new HttpError(400, 'Tu apodo actual no está permitido. Cámbialo para poder guardar tu perfil.');
  }
  return fromSupabase(error);
}

export async function getProfile(db, userId) {
  const { data, error } = await db.from('public_profiles').select(FIELDS).eq('user_id', userId).maybeSingle();
  if (error) throw fromSupabase(error);
  return withDefaults(data);
}

// PATCH parcial: solo valida y guarda lo que llegó. La fila se crea la primera vez que se guarda.
export async function updateProfile(db, userId, body = {}) {
  const input = {};
  if ('nickname' in body) input.nickname = cleanNickname(body.nickname);
  if ('avatar' in body) {
    if (!AVATAR_KEYS.includes(body.avatar)) throw new HttpError(400, 'Ese avatar no existe');
    input.avatar = body.avatar;
  }
  if (Object.keys(input).length === 0) {
    throw new HttpError(400, 'No se envió ningún campo para actualizar');
  }

  // No se usa upsert: PostgREST incluiría user_id en el UPDATE y la base solo deja editar
  // nickname y avatar. Se intenta actualizar y, si todavía no hay fila, se crea.
  const update = () => db.from('public_profiles').update(input).eq('user_id', userId).select(FIELDS).maybeSingle();
  let result = await update();
  if (result.error) throw profileError(result.error);
  if (!result.data) {
    result = await db.from('public_profiles').insert({ user_id: userId, ...input }).select(FIELDS).single();
    // Dos guardados a la vez por primera vez: el otro ganó la creación, así que ahora sí hay fila.
    if (result.error?.code === '23505') result = await update();
    if (result.error) throw profileError(result.error);
    if (!result.data) throw new HttpError(500, 'No se pudo guardar el perfil');
  }
  return withDefaults(result.data);
}
