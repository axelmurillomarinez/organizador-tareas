// Cuestionarios hechos a mano, sin IA (fase 12). Tres piezas:
//   · buildQuizSection: lista de cuestionarios de una materia o de una clase (con «Nuevo», contestar, editar, borrar).
//   · openQuizEditor: ventana para crear o editar (4 tipos de pregunta).
//   · openQuizPlayer: ventana para contestar. La calificación la hace el servidor: aquí nunca se ven las respuestas
//     correctas antes de contestar. El texto de las preguntas siempre se inserta con h(), nunca como HTML.
// Los topes son los de db/schema.sql (quiz_questions_problem): 50 preguntas, enunciado 500, opciones 2 a 5 de 200.
import { api } from './api.js';
import { h, toast } from './ui.js';
import { launchConfetti } from './confetti.js';
import { openDialog } from './onlineDialogs.js';
import { speakButton } from './speech.js';
import { openImport } from './importDialog.js';
import { parseQuestions } from './importText.js';

export const TITLE_MAX = 80;
export const PROMPT_MAX = 500;
export const OPTION_MAX = 200;
export const MAX_QUESTIONS = 50;
export const KIND_LABELS = {
  choice: 'Opción múltiple',
  true_false: 'Verdadero o falso',
  short: 'Respuesta corta',
  open: 'Abierta (te autoevalúas)',
};
const CREDIT_MESSAGES = {
  already: 'Ya habías ganado el punto de rango de este cuestionario.',
  too_short: 'Para ganar un punto de rango el cuestionario necesita al menos 5 preguntas calificables.',
  low_score: 'Con 70 % o más ganas 1 punto de rango.',
  daily_cap: 'Hoy ya ganaste 3 puntos de rango con cuestionarios. Mañana puedes ganar más.',
};

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const pct = (value) => (value == null ? '—' : `${value} %`);

// ---------- Contestar ----------
export async function openQuizPlayer(summary) {
  let quiz;
  try {
    quiz = await api.get(`/quizzes/${summary.id}`);
  } catch (error) {
    toast(error.message, 'error');
    return;
  }
  const given = {}; // id de la pregunta → respuesta

  return openDialog({
    title: quiz.title,
    className: 'quiz-dialog',
    build: (close) => {
      const body = h('div', { class: 'stack' });

      function questionBlock(q, index) {
        const name = `quiz-q-${index}`;
        let input;
        if (q.kind === 'choice') {
          input = h(
            'div',
            { class: 'quiz-options', role: 'radiogroup', 'aria-label': q.prompt },
            q.options.map((text, i) =>
              h(
                'label',
                { class: 'check-row' },
                h('input', { type: 'radio', name, onchange: () => (given[q.id] = i) }),
                h('span', {}, text),
              ),
            ),
          );
        } else if (q.kind === 'true_false') {
          input = h(
            'div',
            { class: 'quiz-options', role: 'radiogroup', 'aria-label': q.prompt },
            [[true, 'Verdadero'], [false, 'Falso']].map(([value, label]) =>
              h('label', { class: 'check-row' }, h('input', { type: 'radio', name, onchange: () => (given[q.id] = value) }), h('span', {}, label)),
            ),
          );
        } else if (q.kind === 'short') {
          input = h('input', { type: 'text', maxlength: 100, autocomplete: 'off', 'aria-label': 'Tu respuesta', oninput: (e) => (given[q.id] = e.target.value) });
        } else {
          input = h('textarea', { rows: 3, maxlength: PROMPT_MAX, 'aria-label': 'Tu respuesta', placeholder: 'Escribe tu respuesta (no se califica: la comparas después)' });
        }
        return h('li', { class: 'quiz-question stack' }, h('p', { class: 'recall-q' }, `${index + 1}. ${q.prompt}`), speakButton(() => q.prompt), input);
      }

      const submit = h('button', { type: 'submit', class: 'btn btn-primary btn-block' }, 'Enviar respuestas');
      const form = h(
        'form',
        { class: 'stack', onsubmit: send },
        h('ol', { class: 'plain-list quiz-list' }, quiz.questions.map(questionBlock)),
        submit,
        h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: () => close() }, 'Cancelar'),
      );
      body.append(
        h('p', { class: 'muted small' }, 'Contesta lo que sepas. Las preguntas sin respuesta cuentan como incorrectas.'),
        form,
      );

      // Texto que se muestra de la respuesta correcta según el tipo
      const expectedText = (q, expected) => {
        if (q.kind === 'choice') return q.options[expected];
        if (q.kind === 'true_false') return expected ? 'Verdadero' : 'Falso';
        if (q.kind === 'short') return expected.join(' / ');
        return expected;
      };

      async function send(event) {
        event.preventDefault();
        submit.disabled = true;
        try {
          const before = await api.get('/progress').catch(() => null);
          const result = await api.post(`/quizzes/${quiz.id}/submit`, { answers: given });
          showResult(result, before);
        } catch (error) {
          toast(error.message, 'error');
          submit.disabled = false;
        }
      }

      function showResult(result, before) {
        const byId = new Map(result.results.map((r) => [r.id, r]));
        const rows = quiz.questions.map((q, i) => {
          const r = byId.get(q.id);
          const mark = q.kind === 'open' ? '•' : r.correct ? '✓' : '✗';
          const self = q.kind === 'open' ? selfCheck() : null;
          return h(
            'li',
            { class: `quiz-question stack ${q.kind === 'open' ? '' : r.correct ? 'ok' : 'missing'}` },
            h('p', { class: 'recall-q' }, `${mark} ${i + 1}. ${q.prompt}`),
            q.kind !== 'open' && !r.correct && h('p', { class: 'muted small' }, `Respuesta correcta: ${expectedText(q, r.expected)}`),
            q.kind === 'open' && h('p', { class: 'recall-a' }, `Respuesta modelo: ${r.expected}`),
            self,
          );
        });
        const earned = result.credit === 'earned';
        body.replaceChildren(
          result.graded > 0
            ? h('p', { class: 'quiz-score' }, `Acertaste ${result.correct} de ${result.graded} (${result.pct} %)`)
            : h('p', { class: 'muted' }, 'Este cuestionario solo tiene preguntas abiertas: no tiene calificación.'),
          earned && h('p', { class: 'chip chip-accent' }, '¡Ganaste 1 punto de rango!'),
          !earned && CREDIT_MESSAGES[result.credit] && h('p', { class: 'muted small' }, CREDIT_MESSAGES[result.credit]),
          h('ol', { class: 'plain-list quiz-list' }, rows),
          h('button', { type: 'button', class: 'btn btn-primary btn-block', autofocus: true, onclick: () => close(result) }, 'Cerrar'),
        );
        if (earned && before) {
          // El servidor no manda el progreso: se pide de nuevo para saber si subió de rango
          api.get('/progress').then((now) => {
            if (now.rank_min_tasks > before.rank_min_tasks) {
              toast(`¡Subiste de rango! Ahora eres ${now.rank_name}`, 'success');
              launchConfetti();
            }
          }).catch(() => {});
        }
      }

      // «La sabía» / «No la sabía» de una pregunta abierta: es solo para ti, no se guarda
      function selfCheck() {
        const note = h('span', { class: 'muted small', role: 'status' });
        const button = (label, text) => h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => (note.textContent = text) }, label);
        return h('div', { class: 'row' }, button('La sabía', 'Anotado: la sabías.'), button('No la sabía', 'Anotado: a repasarla.'), note);
      }

      return body;
    },
  });
}

// ---------- Crear o editar ----------
// params: { subject_id } o { group_id } para uno nuevo; summary: un cuestionario existente. Devuelve true si guardó.
export async function openQuizEditor({ params = {}, summary = null }) {
  let quiz = { title: '', subject_id: params.subject_id ?? null, group_id: params.group_id ?? null, questions: [] };
  if (summary) {
    try {
      quiz = await api.get(`/quizzes/${summary.id}`);
    } catch (error) {
      toast(error.message, 'error');
      return false;
    }
  }
  // Estado del editor (se redibuja entero al agregar o quitar preguntas, sin perder lo escrito)
  const questions = quiz.questions.map((q) => ({
    kind: q.kind,
    prompt: q.prompt,
    options: q.kind === 'choice' ? [...q.options] : ['', ''],
    answer: q.kind === 'short' ? q.answer.join('\n') : q.answer,
  }));
  let title = quiz.title;

  return openDialog({
    title: summary ? 'Editar cuestionario' : 'Nuevo cuestionario',
    className: 'quiz-dialog',
    build: (close) => {
      const list = h('div', { class: 'stack' });
      const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
      const titleInput = h('input', { type: 'text', maxlength: TITLE_MAX, value: title, autocomplete: 'off', oninput: (e) => (title = e.target.value) });
      const kindSelect = h('select', { 'aria-label': 'Tipo de pregunta' }, Object.entries(KIND_LABELS).map(([value, label]) => h('option', { value }, label)));
      const save = h('button', { type: 'button', class: 'btn btn-primary btn-block' }, 'Guardar cuestionario');

      function newQuestion(kind) {
        return { kind, prompt: '', options: ['', ''], answer: kind === 'choice' ? 0 : kind === 'true_false' ? true : '' };
      }

      function draw() {
        list.replaceChildren(
          ...questions.map((q, i) => {
            const remove = h('button', { type: 'button', class: 'btn btn-danger', onclick: () => (questions.splice(i, 1), draw()) }, 'Quitar');
            const prompt = h('textarea', { rows: 2, maxlength: PROMPT_MAX, 'aria-label': `Pregunta ${i + 1}`, placeholder: 'Escribe la pregunta', oninput: (e) => (q.prompt = e.target.value) }, q.prompt);
            return h(
              'section',
              { class: 'card stack quiz-edit' },
              h('div', { class: 'row' }, h('strong', {}, `${i + 1}. ${KIND_LABELS[q.kind]}`), remove),
              prompt,
              answerFields(q, i),
            );
          }),
        );
        kindSelect.disabled = questions.length >= MAX_QUESTIONS;
      }

      function answerFields(q, i) {
        if (q.kind === 'choice') {
          const rows = q.options.map((text, k) =>
            h(
              'div',
              { class: 'row quiz-option-row' },
              h('input', { type: 'radio', name: `correct-${i}`, checked: q.answer === k, 'aria-label': `La opción ${k + 1} es la correcta`, onchange: () => (q.answer = k) }),
              h('input', { type: 'text', maxlength: OPTION_MAX, value: text, 'aria-label': `Opción ${k + 1}`, placeholder: `Opción ${k + 1}`, oninput: (e) => (q.options[k] = e.target.value) }),
              q.options.length > 2 &&
                h('button', { type: 'button', class: 'btn btn-ghost', 'aria-label': `Quitar la opción ${k + 1}`, onclick: () => {
                  q.options.splice(k, 1);
                  if (q.answer === k) q.answer = 0;
                  else if (q.answer > k) q.answer -= 1;
                  draw();
                } }, '✕'),
            ),
          );
          return h(
            'div',
            { class: 'stack' },
            h('p', { class: 'muted small' }, 'Marca el círculo de la respuesta correcta.'),
            rows,
            q.options.length < 5 && h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => (q.options.push(''), draw()) }, 'Agregar opción'),
          );
        }
        if (q.kind === 'true_false') {
          return h(
            'div',
            { class: 'row' },
            [[true, 'Verdadero'], [false, 'Falso']].map(([value, label]) =>
              h('label', { class: 'check-row' }, h('input', { type: 'radio', name: `tf-${i}`, checked: q.answer === value, onchange: () => (q.answer = value) }), h('span', {}, `Es ${label.toLowerCase()}`)),
            ),
          );
        }
        if (q.kind === 'short') {
          return h(
            'label',
            { class: 'field' },
            h('span', {}, 'Respuestas aceptadas (una por renglón, hasta 5; no importan mayúsculas ni acentos)'),
            h('textarea', { rows: 2, maxlength: 520, oninput: (e) => (q.answer = e.target.value) }, q.answer),
          );
        }
        return h(
          'label',
          { class: 'field' },
          h('span', {}, 'Respuesta modelo (el alumno la compara con la suya; no se califica)'),
          h('textarea', { rows: 2, maxlength: PROMPT_MAX, oninput: (e) => (q.answer = e.target.value) }, q.answer),
        );
      }

      // Lo que se envía al servidor (que vuelve a validar todo)
      function payload() {
        return {
          title: title.trim(),
          subject_id: quiz.subject_id,
          group_id: quiz.group_id,
          questions: questions.map((q) => ({
            kind: q.kind,
            prompt: q.prompt.trim(),
            ...(q.kind === 'choice' ? { options: q.options.map((o) => o.trim()) } : {}),
            answer: q.kind === 'short' ? q.answer.split('\n').map((a) => a.trim()).filter(Boolean).slice(0, 5) : q.kind === 'open' ? q.answer.trim() : q.answer,
          })),
        };
      }

      save.onclick = async () => {
        error.hidden = true;
        const body = payload();
        const problem = !body.title
          ? 'Escribe un título.'
          : body.questions.length === 0
            ? 'Agrega al menos una pregunta.'
            : body.questions.some((q) => !q.prompt || (q.kind === 'choice' && q.options.some((o) => !o)) || (q.kind !== 'true_false' && q.kind !== 'choice' && (q.answer.length === 0 || q.answer === '')))
              ? 'Cada pregunta necesita su enunciado, sus opciones y su respuesta.'
              : null;
        if (problem) {
          error.textContent = problem;
          error.hidden = false;
          return;
        }
        save.disabled = true;
        try {
          if (summary) await api.put(`/quizzes/${summary.id}`, body);
          else await api.post('/quizzes', body);
          close(true);
        } catch (err) {
          error.textContent = err.message;
          error.hidden = false;
          save.disabled = false;
        }
      };

      // Pegar preguntas de una hoja o de tus notas: se agregan al final (hasta el tope de preguntas)
      async function importQuestions() {
        const found = await openImport({
          title: 'Pegar preguntas',
          help: 'Una pregunta por línea. Con «;» entre las partes (o pega renglones de Excel o Google Sheets).',
          example: 'Capital de Francia; París\nCuánto es 2+2; 3 | 4 | 5; 2\nEl sol es una estrella; verdadero',
          placeholder: 'pregunta; respuesta',
          parse: (text) => {
            const { questions: parsed, errors } = parseQuestions(text);
            return { items: parsed, errors };
          },
          noun: ['pregunta', 'preguntas'],
        });
        if (!found) return;
        const room = MAX_QUESTIONS - questions.length;
        for (const q of found.slice(0, Math.max(room, 0))) {
          questions.push({ kind: q.kind, prompt: q.prompt, options: q.kind === 'choice' ? q.options : ['', ''], answer: q.kind === 'short' ? q.answer.join('\n') : q.answer });
        }
        if (found.length > room) toast(`Solo cabían ${Math.max(room, 0)} (el máximo es ${MAX_QUESTIONS}).`, 'error');
        draw();
      }

      draw();
      return [
        h('label', { class: 'field' }, h('span', {}, 'Título'), titleInput),
        h('p', { class: 'muted small' }, 'Los cuestionarios se califican solos (menos las preguntas abiertas). Con 5 o más preguntas calificables, quien los aprueba con 70 % o más gana 1 punto de rango.'),
        list,
        h(
          'div',
          { class: 'row' },
          kindSelect,
          h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => (questions.push(newQuestion(kindSelect.value)), draw()) }, 'Agregar pregunta'),
          h('button', { type: 'button', class: 'btn btn-ghost', onclick: importQuestions }, 'Pegar preguntas'),
        ),
        error,
        save,
        h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: () => close() }, 'Cancelar'),
      ];
    },
  }).then(Boolean);
}

// ---------- Lista de cuestionarios ----------
// params: { subject_id } o { group_id }. canCreate: puede crear/editar/borrar los suyos. mode 'class': el alumno ve su mejor
// y última calificación. Devuelve { el }.
export function buildQuizSection({ params, canCreate, title = 'Cuestionarios', hint }) {
  const query = params.subject_id ? `subject_id=${params.subject_id}` : `group_id=${params.group_id}`;
  const listEl = h('div', { class: 'stack' });
  let quizzes = [];

  async function reload() {
    try {
      quizzes = await api.get(`/quizzes?${query}`);
      draw();
    } catch (error) {
      listEl.replaceChildren(h('p', { class: 'muted' }, error.message));
    }
  }

  function row(q) {
    const owner = q.is_owner;
    const stats = [plural(q.questions, 'pregunta', 'preguntas')];
    if (q.graded < q.questions) stats.push(`${q.questions - q.graded} abierta${q.questions - q.graded === 1 ? '' : 's'}`);
    if (q.attempts > 0) stats.push(`mejor ${pct(q.best_pct)} · última ${pct(q.last_pct)} · ${plural(q.attempts, 'intento', 'intentos')}`);
    // El maestro no contesta los cuestionarios que publicó en su clase
    const canTake = !(q.group_id && owner);
    return h(
      'li',
      { class: 'person-item' },
      h('div', { class: 'stack' }, h('strong', {}, q.title), h('span', { class: 'muted small' }, stats.join(' · '))),
      h(
        'div',
        { class: 'person-actions' },
        canTake && h('button', { type: 'button', class: 'btn btn-primary', 'aria-label': `Contestar ${q.title}`, onclick: async () => ((await openQuizPlayer(q)) ? reload() : null) }, 'Contestar'),
        owner && h('button', { type: 'button', class: 'btn btn-ghost', 'aria-label': `Editar ${q.title}`, onclick: async () => ((await openQuizEditor({ summary: q })) ? reload() : null) }, 'Editar'),
        owner &&
          h(
            'button',
            {
              type: 'button',
              class: 'btn btn-danger',
              'aria-label': `Borrar ${q.title}`,
              onclick: async () => {
                if (!confirm(`¿Borrar «${q.title}»? Se borran también las calificaciones. No se puede deshacer.`)) return;
                try {
                  await api.delete(`/quizzes/${q.id}`);
                  reload();
                } catch (error) {
                  toast(error.message, 'error');
                }
              },
            },
            'Borrar',
          ),
      ),
    );
  }

  function draw() {
    listEl.replaceChildren(
      quizzes.length === 0
        ? h('p', { class: 'muted' }, canCreate ? 'Aún no hay cuestionarios. Crea el primero.' : 'Aún no hay cuestionarios.')
        : h('ul', { class: 'people' }, quizzes.map(row)),
    );
  }

  const el = h(
    'section',
    { class: 'stack', 'aria-label': title },
    h('h3', { class: 'card-sub' }, title),
    hint && h('p', { class: 'muted small' }, hint),
    canCreate &&
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn btn-primary', onclick: async () => ((await openQuizEditor({ params })) ? reload() : null) }, 'Nuevo cuestionario')),
    listEl,
  );
  reload();
  return { el, reload };
}

// ---------- Calificaciones de una clase (solo su maestro) ----------
export async function buildClassQuizResults(groupId) {
  const data = await api.get(`/groups/${groupId}/quiz-results`);
  const el = h('div', { class: 'stack' }, h('h3', { class: 'card-sub' }, 'Calificaciones de los alumnos'));
  if (data.quizzes.length === 0) {
    el.append(h('p', { class: 'muted' }, 'Aún no publicas cuestionarios en esta clase.'));
    return el;
  }
  if (data.students.length === 0) {
    el.append(h('p', { class: 'muted' }, 'Aún no hay alumnos en la clase.'));
    return el;
  }
  el.append(
    h('p', { class: 'muted small' }, 'Ves la mejor y la última calificación de cada alumno en los cuestionarios que tú publicaste. Quien no ha aceptado el aviso de privacidad nuevo sale como «Sin datos».'),
    h(
      'ul',
      { class: 'people' },
      data.students.map((s) =>
        h(
          'li',
          { class: 'person-item' },
          h('div', { class: 'stack' }, h('strong', {}, s.nickname ?? 'Sin apodo'),
            s.shared
              ? h('ul', { class: 'progress-tasks' }, data.quizzes.map((q) => {
                  const r = s.results.find((x) => x.quiz_id === q.id);
                  return h('li', {}, h('span', {}, q.title), h('span', { class: 'chip' }, r ? `mejor ${pct(r.best_pct)} · última ${pct(r.last_pct)}` : 'Sin intentos'));
                }))
              : h('span', { class: 'chip' }, 'Sin datos')),
        ),
      ),
    ),
  );
  return el;
}
