import { api } from '../api.js';
import { h, toast } from '../ui.js';
import { BOX_DAYS } from '../reviewDialog.js';
import { openImport } from '../importDialog.js';
import { parseCards } from '../importText.js';

// Tarjetas de Active Recall: lees la pregunta, intentas recordar y luego revisas la respuesta.
// Con la técnica Leitner (technique.code) cada tarjeta muestra su caja y cuándo toca repasarla.
// onChange (opcional): se llama después de agregar o eliminar una tarjeta (Leitner refresca «Hoy te toca repasar»)
const IMPORT_MAX = 50;

export function cardsTool(root, task, technique, onChange) {
  const leitner = technique?.code === 'leitner';
  let cards = [];

  const listEl = h('ul', { class: 'cards' });

  function drawList() {
    listEl.replaceChildren(
      ...(cards.length === 0
        ? [h('li', { class: 'empty muted' }, 'Aún no hay tarjetas. Crea la primera abajo.')]
        : cards.map(cardItem)),
    );
  }

  const boxText = (card) =>
    `Caja ${card.box} de ${BOX_DAYS.length} · ${card.next_review ? `toca el ${card.next_review.split('-').reverse().join('/')}` : 'sin repasar todavía'}`;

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
            onChange?.();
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
      leitner && h('p', { class: 'muted small' }, boxText(card)),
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
      onChange?.();
      event.target.reset();
      question.focus();
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      addButton.disabled = false;
    }
  }

  // «Crear tarjetas desde mis notas»: una por línea, «pregunta :: respuesta». Se guardan una por una (hasta 50 a la vez).
  // shortcut: no es atómico; si falla a la mitad quedan las ya creadas y se avisa cuántas.
  async function onImport() {
    const found = await openImport({
      title: 'Crear tarjetas desde mis notas',
      help: 'Una tarjeta por línea: la pregunta, «::» y la respuesta. También sirven renglones pegados de Excel o Google Sheets (separados por tabulador).',
      example: 'Capital de Francia :: París\nFórmula del agua :: H2O',
      placeholder: 'pregunta :: respuesta',
      parse: (text) => {
        const { cards: parsed, errors } = parseCards(text);
        return { items: parsed, errors };
      },
      noun: ['tarjeta', 'tarjetas'],
    });
    if (!found) return;
    let made = 0;
    try {
      for (const card of found.slice(0, IMPORT_MAX)) {
        cards.push(await api.post(`/tasks/${task.id}/cards`, card));
        made += 1;
      }
      toast(`Se crearon ${made} ${made === 1 ? 'tarjeta' : 'tarjetas'}${found.length > IMPORT_MAX ? ` (el máximo por vez es ${IMPORT_MAX}; pega el resto otra vez)` : ''}`, 'success');
    } catch (error) {
      toast(`${made > 0 ? `Se crearon ${made} de ${found.length}. ` : ''}${error.message}`, 'error');
    }
    drawList();
    if (made > 0) onChange?.();
  }

  root.append(
    listEl,
    h('form', { class: 'stack', onsubmit: onAdd }, question, answerInput, addButton),
    h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: onImport }, 'Crear tarjetas desde mis notas'),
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
