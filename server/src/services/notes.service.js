import { HttpError, unwrap } from '../utils/errors.js';
import { requireTechnique } from './tasks.service.js';

// Campos de texto de cada plantilla (hay una igual en client/js/tools/notesTool.js y client/js/local)
const SHAPES = {
  cornell: ['cues', 'notes', 'summary'],
  feynman: ['explanation', 'gaps', 'simplified'],
  // Fase 12. SQ3R: un texto por paso. Mapa mental: tema central y ramas (una por renglón; con espacios al inicio es un nivel más). Blurting: lo que recordé y lo que me faltó.
  sq3r: ['survey', 'question', 'read', 'recite', 'review'],
  mind_map: ['center', 'branches'],
  blurting: ['recall', 'missing'],
};
const CODES = Object.keys(SHAPES);
// Tamaño máximo de una nota (JSON en bytes). La base de datos acepta hasta 5120: jsonb agrega
// unos espacios al guardar, así que lo que pasa aquí siempre cabe allá.
const NOTE_MAX_BYTES = 5000;

function parseContent(code, content) {
  if (!content || typeof content !== 'object' || Array.isArray(content)) {
    throw new HttpError(400, 'content debe ser un objeto');
  }
  const out = {};
  for (const key of SHAPES[code]) {
    const value = content[key] ?? '';
    if (typeof value !== 'string') {
      throw new HttpError(400, `content.${key} debe ser texto`);
    }
    out[key] = value;
  }
  if (Buffer.byteLength(JSON.stringify(out)) > NOTE_MAX_BYTES) {
    throw new HttpError(400, 'Las notas son demasiado largas (máximo 5 KB de texto en total).');
  }
  return out;
}

export async function getNote(db, taskId) {
  const { task, code } = await requireTechnique(db, taskId, CODES);
  const row = unwrap(
    await db
      .from('study_notes')
      .select('task_id, technique_id, content, updated_at')
      .eq('task_id', taskId)
      .eq('technique_id', task.technique_id)
      .maybeSingle(),
  );
  // Si todavía no hay notas, devuelve la plantilla vacía
  return row ?? { task_id: taskId, technique_id: task.technique_id, content: parseContent(code, {}) };
}

export async function saveNote(db, userId, taskId, body = {}) {
  const { task, code } = await requireTechnique(db, taskId, CODES);
  const content = parseContent(code, body.content);
  return unwrap(
    await db
      .from('study_notes')
      .upsert(
        {
          task_id: taskId,
          user_id: userId,
          technique_id: task.technique_id,
          content,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'task_id,technique_id' },
      )
      .select('task_id, technique_id, content, updated_at')
      .single(),
  );
}
