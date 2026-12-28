// Sesión de repaso espaciado (Leitner): una tarjeta a la vez. Se usa dentro de la tarea y desde «Repasar hoy» en el inicio.
// Cada respuesta se guarda al momento (POST /api/cards/:id/review): si cierras a la mitad no pierdes lo ya repasado.
import { api } from './api.js';
import { h, toast } from './ui.js';
import { openDialog } from './onlineDialogs.js';
import { speakButton } from './speech.js';

export const BOX_DAYS = [1, 2, 4, 8, 16]; // lo mismo que LEITNER_DAYS del servidor

// cards: [{ id, question, answer, task_title? }]. Devuelve cuántas tarjetas se repasaron.
export function openReview(cards) {
  let reviewed = 0;
  return openDialog({
    title: 'Repasar tarjetas',
    build: (close) => {
      const body = h('div', { class: 'stack' });

      function finish() {
        body.replaceChildren(
          h('p', {}, reviewed > 0 ? `Repasaste ${reviewed} ${reviewed === 1 ? 'tarjeta' : 'tarjetas'}. ¡Buen trabajo!` : 'No repasaste ninguna tarjeta.'),
          h('button', { type: 'button', class: 'btn btn-primary btn-block', autofocus: true, onclick: () => close(reviewed) }, 'Listo'),
        );
      }

      function show(index) {
        if (index >= cards.length) return finish();
        const card = cards[index];
        const answer = h('p', { class: 'recall-a', hidden: true }, card.answer);
        const known = h('button', { type: 'button', class: 'btn btn-primary btn-block', hidden: true }, 'La sabía');
        const unknown = h('button', { type: 'button', class: 'btn btn-ghost btn-block', hidden: true }, 'No la sabía');
        const reveal = h('button', { type: 'button', class: 'btn btn-ghost btn-block', autofocus: true }, 'Mostrar respuesta');
        reveal.onclick = () => {
          answer.hidden = false;
          reveal.hidden = true;
          known.hidden = false;
          unknown.hidden = false;
          known.focus();
        };
        const answerWith = (isKnown) => async () => {
          known.disabled = true;
          unknown.disabled = true;
          try {
            await api.post(`/cards/${card.id}/review`, { known: isKnown });
            reviewed += 1;
            show(index + 1);
          } catch (error) {
            toast(error.message, 'error');
            known.disabled = false;
            unknown.disabled = false;
          }
        };
        known.onclick = answerWith(true);
        unknown.onclick = answerWith(false);
        body.replaceChildren(
          h('p', { class: 'muted small' }, `Tarjeta ${index + 1} de ${cards.length}${card.task_title ? ` · ${card.task_title}` : ''}`),
          h('p', { class: 'recall-q' }, card.question),
          // Lee la pregunta y, si ya se mostró, también la respuesta
          speakButton(() => (answer.hidden ? card.question : `${card.question}. ${card.answer}`)),
          answer,
          reveal,
          known,
          unknown,
          h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: () => close(reviewed) }, 'Terminar por ahora'),
        );
      }

      show(0);
      return body;
    },
  }).then((count) => count ?? reviewed); // si se cierra tocando fuera, se cuentan las ya repasadas
}
