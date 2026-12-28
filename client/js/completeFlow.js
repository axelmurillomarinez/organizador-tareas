import { api } from './api.js';
import { askVerification } from './verifyDialog.js';
import { stopFocusIf } from './focus.js';

// Finalizar una tarea desde una lista (el ✓ de Hoy y de «Todas mis tareas»): si la técnica tiene evidencia, primero se
// revisa (verifyDialog.js); siempre se puede finalizar. Devuelve el progreso nuevo, o null si la persona abrió la tarea o
// canceló. Los errores los avisa quien llama. Quien llama avisa la celebración con celebrateCompletion(rangoAntes, progreso).
export async function completeWithVerification(task) {
  const choice = await askVerification(task, { canOpen: true });
  if (choice.action === 'open') {
    location.hash = `#/task/${task.id}`;
    return null;
  }
  if (choice.action === 'cancel') return null;
  const result = await api.post(`/tasks/${task.id}/complete`, choice.body);
  stopFocusIf(task.id);
  return result.progress;
}
