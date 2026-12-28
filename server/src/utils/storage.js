// Storage de Supabase: el bucket privado «fotos» (fase 12, ver photos.service.js).
export const BUCKET = 'fotos';

// Borra archivos del bucket con la sesión de la persona. Si falla, solo queda un archivo huérfano que nadie puede leer
// (las reglas de Storage lo impiden); no se frena nada por eso.
export async function removeFiles(db, paths) {
  if (!Array.isArray(paths) || paths.length === 0) return;
  try {
    const { error } = await db.storage.from(BUCKET).remove(paths);
    if (error) console.error('No se pudieron borrar archivos de Storage:', error.message);
  } catch (err) {
    console.error('No se pudieron borrar archivos de Storage:', err.message);
  }
}
