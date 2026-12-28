import { HttpError } from '../utils/errors.js';
import { rpc, rpcAction, assertId } from './online.service.js';
import { BUCKET, removeFiles } from '../utils/storage.js';

// Fotos (fase 12): apuntes y temarios de una materia, temarios de una clase y la foto de perfil. Los archivos viven en
// el bucket PRIVADO «fotos» de Supabase Storage; en la tabla photos solo hay quién la subió, de qué es y su ruta.
// El navegador la reduce a unos 250 KB antes de enviarla; aquí se vuelve a revisar TODO (el navegador no es de fiar):
// que sea JPEG de verdad, que no pase de 600 KB y se le quitan los datos ocultos (ubicación, cámara, comentarios).
// El servidor sube y baja los archivos con la sesión de la persona, así que las reglas de Storage de db/schema.sql
// (sección «Fase 12») son las que mandan: nadie lee ni escribe fotos que no le tocan.
export const MAX_BYTES = 600000; // el mismo tope que la base de datos
const KINDS = ['subject', 'class', 'profile'];

// Marcadores JPEG que se quitan: APP1 (EXIF y XMP), APP12, APP13 (IPTC/Photoshop), APP15 y comentarios.
const STRIP = new Set([0xe1, 0xec, 0xed, 0xef, 0xfe]);

// Revisa la estructura del JPEG y devuelve una copia sin los datos ocultos, o lanza un 400.
// shortcut: no revisa que los datos de la imagen en sí se puedan decodificar; si algún día hace falta, usar una librería de imágenes.
export function cleanJpeg(buf) {
  const bad = () => new HttpError(400, 'La foto no es un JPEG válido. Elige otra foto');
  if (!Buffer.isBuffer(buf) || buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) throw bad();
  const parts = [buf.subarray(0, 2)];
  let pos = 2;
  let sawFrame = false;
  for (;;) {
    while (buf[pos] === 0xff && buf[pos + 1] === 0xff) pos += 1; // relleno
    if (buf[pos] !== 0xff || pos + 4 > buf.length) throw bad();
    const marker = buf[pos + 1];
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0) throw bad();
    const end = pos + 2 + buf.readUInt16BE(pos + 2);
    if (end > buf.length) throw bad();
    if (marker === 0xda) {
      // Inicio de los datos de la imagen: de aquí en adelante se copia tal cual, y debe terminar en EOI
      if (!sawFrame || buf[buf.length - 2] !== 0xff || buf[buf.length - 1] !== 0xd9) throw bad();
      parts.push(buf.subarray(pos));
      return Buffer.concat(parts);
    }
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) sawFrame = true;
    if (!STRIP.has(marker)) parts.push(buf.subarray(pos, end));
    pos = end;
  }
}

// query: { kind, subject_id?, group_id? }. buffer: el JPEG tal como llegó. Devuelve { id, bytes }.
export async function uploadPhoto(db, query = {}, buffer) {
  if (typeof query.kind !== 'string' || !KINDS.includes(query.kind)) throw new HttpError(400, 'kind debe ser: subject, class o profile');
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new HttpError(415, 'Envía la foto como imagen JPEG (Content-Type: image/jpeg)');
  }
  const clean = cleanJpeg(buffer);
  if (clean.length > MAX_BYTES) throw new HttpError(413, 'La foto es demasiado grande (máximo 600 KB)');
  const result = await rpcAction(db, 'reserve_photo', {
    p_kind: query.kind,
    p_subject_id: query.subject_id ? assertId(query.subject_id) : null,
    p_group_id: query.group_id ? assertId(query.group_id) : null,
    p_bytes: clean.length,
  });
  const { error } = await db.storage.from(BUCKET).upload(result.path, clean, { contentType: 'image/jpeg', upsert: false });
  if (error) {
    // Se deshace la reserva; la foto de perfil anterior ya no tiene fila, así que su archivo también se va.
    await rpc(db, 'discard_photo', { p_id: result.id }).catch(() => {});
    await removeFiles(db, [result.old_path].filter(Boolean));
    throw new HttpError(502, 'No se pudo guardar la foto. Inténtalo de nuevo');
  }
  await removeFiles(db, [result.old_path].filter(Boolean)); // la foto de perfil anterior
  return { id: result.id, bytes: clean.length };
}

// Fotos de una materia propia (?subject_id) o de una clase en la que estás (?group_id).
export async function listPhotos(db, query = {}) {
  const result = await rpcAction(db, 'list_photos', {
    p_subject_id: query.subject_id ? assertId(query.subject_id) : null,
    p_group_id: query.group_id ? assertId(query.group_id) : null,
  });
  return (result.photos ?? []).map((p) => ({ id: p.id, bytes: p.bytes, created_at: p.created_at }));
}

// Los bytes de una foto que la persona puede ver (la base de datos y Storage lo vuelven a comprobar).
export async function readPhoto(db, id) {
  const path = await rpc(db, 'photo_path', { p_id: assertId(id) });
  if (!path) throw new HttpError(404, 'Recurso no encontrado');
  const { data, error } = await db.storage.from(BUCKET).download(path);
  if (error || !data) throw new HttpError(404, 'Recurso no encontrado');
  return Buffer.from(await data.arrayBuffer());
}

// Borra una foto propia (la fila y el archivo).
export async function deletePhoto(db, id) {
  const result = await rpcAction(db, 'discard_photo', { p_id: assertId(id) });
  await removeFiles(db, [result.path]);
  return { ok: true };
}
