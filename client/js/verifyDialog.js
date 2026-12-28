// Verificador de tareas: se usa al finalizar una tarea con técnica (pantalla de inicio y detalle).
// Pregunta al servidor (GET /api/tasks/:id/verification) qué evidencia hay y, si hace falta,
// abre una ventana. Nunca bloquea: siempre se puede finalizar; sin verificar queda «Sin verificar».
import { api } from './api.js';
import { getTechniques } from './techniques.js';
import { h } from './ui.js';
import { buildChoiceQuiz, passedQuiz, pickCards } from './quiz.js';

const HINTS = {
  pomodoro: 'Un bloque cuenta cuando el temporizador de enfoque termina y se guarda.',
  cornell: 'Las notas cuentan cuando las guardas con «Guardar notas».',
  feynman: 'Las notas cuentan cuando las guardas con «Guardar notas».',
  active_recall: 'Crea las tarjetas en la herramienta de la tarea.',
  leitner: 'Crea tarjetas y repásalas con «Repasar tarjetas»: cada repaso se guarda al contestar «La sabía» o «No la sabía».',
  sq3r: 'Escribe cada uno de los 5 pasos y toca «Guardar notas».',
  mind_map: 'Escribe el tema central y varias ideas (una por renglón) y toca «Guardar notas».',
  blurting: 'Escribe lo que recuerdas, compara con tus apuntes, anota lo que te faltó y toca «Guardar notas».',
  mini_blocks: 'Un mini-bloque cuenta cuando el temporizador de enfoque termina y se guarda.',
};

const STEPS_HINT = 'Los pasos pequeños se marcan en «Para concentrarme mejor», dentro de la tarea.';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// Devuelve qué hacer con la tarea:
//   { action: 'complete', body }  → llamar a POST /tasks/:id/complete con ese cuerpo (body puede ser undefined)
//   { action: 'open' }            → la persona quiere abrir la tarea (solo si canOpen)
//   { action: 'cancel' }          → no finalizar
// canOpen: true en la lista de inicio, donde «Volver a la tarea» significa abrirla.
export async function askVerification(task, { canOpen = false } = {}) {
  if (task.technique_id == null) return { action: 'complete' };

  const verification = await api.get(`/tasks/${task.id}/verification`);
  if (!verification.applies) return { action: 'complete' };
  if (verification.ready && !verification.quiz) return { action: 'complete' }; // queda verificada sin preguntar nada

  const techniques = await getTechniques();
  const techniqueName = techniques.find((t) => t.id === task.technique_id)?.name ?? '';
  const cards = verification.ready && verification.quiz ? await api.get(`/tasks/${task.id}/cards`) : [];
  return runDialog({ verification, techniqueName, cards, canOpen });
}

function runDialog({ verification, techniqueName, cards, canOpen }) {
  return new Promise((resolve) => {
    let outcome = { action: 'cancel' };
    const body = h('div', { class: 'stack ranks-body' });
    const dialog = h('dialog', { class: 'ranks-dialog verify-dialog', 'aria-labelledby': 'verify-title' }, body);

    const closeOnNavigate = () => dialog.close();
    window.addEventListener('hashchange', closeOnNavigate);
    dialog.addEventListener('close', () => {
      window.removeEventListener('hashchange', closeOnNavigate);
      dialog.remove();
      resolve(outcome);
    });
    const end = (value) => {
      outcome = value;
      dialog.close();
    };
    const finishUnverified = (quiz) => end({ action: 'complete', body: quiz ? { quiz } : undefined });

    // Cambia lo que se ve en la ventana y lleva el foco al título
    function show(title, ...content) {
      const heading = h('h2', { id: 'verify-title', tabindex: -1 }, title);
      body.replaceChildren(heading, ...content.flat(Infinity).filter((node) => node != null && node !== false));
      heading.focus();
    }

    const button = (label, kind, onclick) => h('button', { type: 'button', class: `btn ${kind} btn-block`, onclick }, label);

    // ---------- Falta evidencia ----------
    function showMissing() {
      const items = verification.checks.map((check) =>
        h(
          'li',
          { class: `verify-check ${check.ok ? 'ok' : 'missing'}` },
          h('span', { class: 'verify-mark', 'aria-hidden': 'true' }, check.ok ? '✓' : '✗'),
          h('span', {}, h('span', { class: 'sr-only' }, check.ok ? 'Cumplido: ' : 'Falta: '), check.label),
        ),
      );
      show(
        'Todavía no se puede verificar',
        h(
          'p',
          { class: 'muted' },
          `Para verificar esta tarea con ${techniqueName} hace falta evidencia. Puedes finalizarla igual: quedará «Sin verificar».`,
        ),
        h('ul', { class: 'verify-checks' }, ...items),
        HINTS[verification.technique] && h('p', { class: 'muted small' }, HINTS[verification.technique]),
        verification.checks.some((check) => check.key === 'steps') && h('p', { class: 'muted small' }, STEPS_HINT),
        button(canOpen ? 'Abrir la tarea' : 'Volver a la tarea', 'btn-primary', () =>
          end({ action: canOpen ? 'open' : 'cancel' }),
        ),
        button('Finalizar sin verificar', 'btn-ghost', () => finishUnverified()),
        canOpen && button('Cancelar', 'btn-ghost', () => end({ action: 'cancel' })),
      );
    }

    // ---------- Active Recall: elegir la mini-prueba ----------
    const { questions: total, pass: needed } = verification.quiz ?? {};

    function choice(title, description, onclick, disabled = false) {
      return h(
        'button',
        { type: 'button', class: 'btn btn-ghost quiz-choice', disabled, onclick },
        h('strong', {}, title),
        h('span', { class: 'muted small' }, description),
      );
    }

    function showMenu() {
      const canChoose = buildChoiceQuiz(cards, total) !== null;
      show(
        'Mini-prueba con tus tarjetas',
        h(
          'p',
          { class: 'muted' },
          `Responde ${plural(total, 'pregunta', 'preguntas')} de tus tarjetas y acierta ${needed} para dejar la tarea «Verificada». Elige cómo hacerla.`,
        ),
        h(
          'div',
          { class: 'quiz-choices' },
          choice(
            'Opción múltiple',
            canChoose
              ? 'Eliges entre 4 respuestas y se califica sola.'
              : 'Necesita al menos 4 respuestas distintas en tus tarjetas.',
            () => startChoice(),
            !canChoose,
          ),
          choice('Escribir y autoevaluar', 'Escribes tu respuesta, ves la de la tarjeta y marcas si la sabías.', () =>
            startSelf(),
          ),
          choice('Solo contar tarjetas', `Sin prueba: ya tienes ${plural(cards.length, 'tarjeta', 'tarjetas')}.`, () =>
            end({ action: 'complete', body: { quiz: 'none' } }),
          ),
        ),
        button('Finalizar sin verificar', 'btn-ghost', () => finishUnverified()),
        button('Cancelar', 'btn-ghost', () => end({ action: 'cancel' })),
      );
    }

    // ---------- Resultado ----------
    function showResult(correct, again) {
      const ok = passedQuiz(correct, needed);
      show(
        ok ? '¡Mini-prueba aprobada!' : 'Mini-prueba no aprobada',
        h('p', { class: 'muted' }, `Acertaste ${correct} de ${total}${ok ? '.' : `; necesitas ${needed}.`}`),
        ok
          ? [
              h('p', {}, 'La tarea quedará «Verificada».'),
              button('Finalizar tarea', 'btn-primary', () => end({ action: 'complete', body: { quiz: 'passed' } })),
              button('Cancelar', 'btn-ghost', () => end({ action: 'cancel' })),
            ]
          : [
              button('Repetir', 'btn-primary', again),
              button('Elegir otra prueba', 'btn-ghost', showMenu),
              button('Finalizar sin verificar', 'btn-ghost', () => finishUnverified('failed')),
              button('Cancelar', 'btn-ghost', () => end({ action: 'cancel' })),
            ],
      );
    }

    // ---------- Opción múltiple ----------
    function startChoice() {
      const quiz = buildChoiceQuiz(cards, total);
      if (!quiz) return showMenu();
      askChoice(quiz, 0, 0);
    }

    function askChoice(quiz, index, correctSoFar) {
      const item = quiz[index];
      const feedback = h('p', { class: 'small', role: 'status', 'aria-live': 'polite' });
      const next = h('button', { type: 'button', class: 'btn btn-primary btn-block', hidden: true }, '');
      const optionButtons = item.options.map((text, i) =>
        h('button', { type: 'button', class: 'btn btn-ghost btn-block quiz-option', onclick: () => pick(i) }, text),
      );

      function pick(i) {
        const right = i === item.correct;
        optionButtons.forEach((el, k) => {
          el.disabled = true;
          if (k === item.correct) {
            el.classList.add('correct');
            el.prepend('✓ ');
          } else if (k === i) {
            el.classList.add('wrong');
            el.prepend('✗ ');
          }
        });
        feedback.textContent = right ? 'Correcto.' : 'Incorrecto. La respuesta es la marcada con ✓.';
        const score = correctSoFar + (right ? 1 : 0);
        const last = index + 1 === quiz.length;
        next.textContent = last ? 'Ver resultado' : 'Siguiente';
        next.hidden = false;
        next.onclick = () => (last ? showResult(score, startChoice) : askChoice(quiz, index + 1, score));
        next.focus();
      }

      show(
        `Pregunta ${index + 1} de ${quiz.length}`,
        h('p', { class: 'recall-q' }, item.question),
        h('div', { class: 'quiz-options' }, ...optionButtons),
        feedback,
        next,
        button('Cancelar', 'btn-ghost', () => end({ action: 'cancel' })),
      );
    }

    // ---------- Escribir y autoevaluar ----------
    function startSelf() {
      askSelf(pickCards(cards, total), 0, 0, startSelf);
    }

    function askSelf(picked, index, knownSoFar) {
      const item = picked[index];
      const typed = h('textarea', { id: 'verify-answer', rows: 3, maxlength: 2000, placeholder: 'Escribe lo que recuerdas…' });
      const answer = h('p', { class: 'recall-a' }, item.answer);
      const answerBox = h('div', { hidden: true }, h('p', { class: 'muted small' }, 'Respuesta de la tarjeta'), answer);
      const grade = h('div', { class: 'quiz-grade', hidden: true });
      const reveal = h('button', { type: 'button', class: 'btn btn-primary btn-block' }, 'Ver respuesta');

      const mark = (knew) => {
        const score = knownSoFar + (knew ? 1 : 0);
        if (index + 1 === picked.length) showResult(score, startSelf);
        else askSelf(picked, index + 1, score);
      };
      grade.append(
        h('p', { class: 'muted small' }, '¿La sabías?'),
        h('div', { class: 'row' }, button('La sabía', 'btn-primary', () => mark(true)), button('No la sabía', 'btn-ghost', () => mark(false))),
      );
      reveal.onclick = () => {
        reveal.hidden = true;
        typed.readOnly = true;
        answerBox.hidden = false;
        grade.hidden = false;
        answer.tabIndex = -1;
        answer.focus();
      };

      show(
        `Pregunta ${index + 1} de ${picked.length}`,
        h('p', { class: 'recall-q' }, item.question),
        h('label', { class: 'field' }, h('span', {}, 'Tu respuesta'), typed),
        reveal,
        answerBox,
        grade,
        button('Cancelar', 'btn-ghost', () => end({ action: 'cancel' })),
      );
    }

    document.body.append(dialog);
    dialog.showModal();
    if (verification.ready) showMenu();
    else showMissing();
  });
}
