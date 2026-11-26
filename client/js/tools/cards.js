import { api } from '../api.js';
import { h, toast } from '../ui.js';

// Tarjetas de Active Recall: lees la pregunta, intentas recordar y luego revisas la respuesta.
export function cardsTool(root, task) {
  let cards = [];

  const listEl = h('ul', { class: 'cards' });

  function drawList() {
    listEl.replaceChildren(
      ...(cards.length === 0
        ? [h('li', { class: 'empty muted' }, 'Aún no hay tarjetas. Crea la primera abajo.')]
        : cards.map(cardItem)),
    );
  }

  function cardItem(card) {
    const answer = h('p', { class: 'recall-a', hidden: true }, card.answer);
    const reveal = h(
      'button',
      {
        type: 'button',
        class: 'btn btn-ghost',
        onclick: () => {
          answer.hidden = !answer.hidden;
          reveal.textContent = answer.hidden ? 'Mostrar respuesta' : 'Ocultar respuesta';
        },
      },
      'Mostrar respuesta',
    );
    const remove = h(
      'button',
      {
        type: 'button',
        class: 'btn btn-danger',
        onclick: async () => {
          if (!confirm('¿Eliminar esta tarjeta?')) return;
          try {
            await api.delete(`/cards/${card.id}`);
            cards = cards.filter((c) => c.id !== card.id);
            drawList();
          } catch (error) {
            toast(error.message, 'error');
          }
        },
      },
      'Eliminar',
    );

    return h(
      'li',
      { class: 'recall' },
      h('p', { class: 'recall-q' }, card.question),
      answer,
      h('div', { class: 'row' }, reveal, remove),
    );
  }

  const question = h('input', {
    type: 'text',
    required: true,
    maxlength: 2000,
    placeholder: 'Pregunta',
    'aria-label': 'Pregunta',
  });
  const answerInput = h('textarea', {
    rows: 2,
    required: true,
    maxlength: 2000,
    placeholder: 'Respuesta',
    'aria-label': 'Respuesta',
  });
  const addButton = h('button', { type: 'submit', class: 'btn btn-primary' }, 'Añadir tarjeta');

  async function onAdd(event) {
    event.preventDefault();
    addButton.disabled = true;
    try {
      const card = await api.post(`/tasks/${task.id}/cards`, {
        question: question.value.trim(),
        answer: answerInput.value.trim(),
      });
      cards.push(card);
      drawList();
      event.target.reset();
      question.focus();
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      addButton.disabled = false;
    }
  }

  root.append(
    listEl,
    h('form', { class: 'stack', onsubmit: onAdd }, question, answerInput, addButton),
  );
  drawList();

  api
    .get(`/tasks/${task.id}/cards`)
    .then((loaded) => {
      cards = loaded;
      drawList();
    })
    .catch((error) => toast(error.message, 'error'));
}
