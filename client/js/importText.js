// Importar preguntas pegando texto (fase 13). Una pregunta por línea, con «;» o tabulador entre las partes (así se
// puede pegar tal cual un renglón de Excel o Google Sheets). Sin pantalla ni dependencias, para poder probarlo solo.
//   Respuesta corta:    pregunta; respuesta            (varias respuestas válidas con |)
//   Opción múltiple:    pregunta; a | b | c; 2          (el número es la opción correcta)
//   Verdadero o falso:  pregunta; verdadero             (o falso)
// Los límites son los de quizUi.js y de la base de datos (una prueba lo comprueba).
export const PROMPT_MAX = 500;
export const OPTION_MAX = 200;
export const MAX_QUESTIONS = 50;
export const CARD_MAX = 2000;
export const MAX_ANSWERS = 5;

const fold = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const TRUE_WORDS = new Set(['verdadero', 'cierto', 'true', 'v']);
const FALSE_WORDS = new Set(['falso', 'false', 'f']);

const lines = (text) =>
  String(text ?? '')
    .split(/\r\n|\r|\n/)
    .map((raw, i) => ({ n: i + 1, raw: raw.trim() }))
    .filter(({ raw }) => raw !== '');

// → { questions: [{ kind, prompt, options?, answer }], errors: [{ line, message }] }
export function parseQuestions(text) {
  const questions = [];
  const errors = [];
  for (const { n, raw } of lines(text)) {
    const parts = raw.split(/;|\t/).map((p) => p.trim());
    const prompt = parts[0];
    const fail = (message) => errors.push({ line: n, message });
    if (!prompt) { fail('Falta la pregunta'); continue; }
    if (prompt.length > PROMPT_MAX) { fail(`La pregunta es muy larga (máximo ${PROMPT_MAX} caracteres)`); continue; }
    if (parts.length < 2 || !parts[1]) { fail('Falta la respuesta. Escribe: pregunta; respuesta'); continue; }
    if (parts.length > 3) { fail('Hay demasiados «;». Usa «|» para separar opciones o respuestas'); continue; }

    if (parts.length === 3) {
      const options = parts[1].split('|').map((o) => o.trim());
      if (options.length < 2 || options.length > 5 || options.some((o) => !o)) { fail('Escribe de 2 a 5 opciones con texto, separadas por |'); continue; }
      if (options.some((o) => o.length > OPTION_MAX)) { fail(`Cada opción puede tener hasta ${OPTION_MAX} caracteres`); continue; }
      if (!/^\d{1,2}$/.test(parts[2]) || Number(parts[2]) < 1 || Number(parts[2]) > options.length) { fail(`La respuesta correcta debe ser un número del 1 al ${options.length}`); continue; }
      questions.push({ kind: 'choice', prompt, options, answer: Number(parts[2]) - 1 });
      continue;
    }

    const word = fold(parts[1]);
    if (TRUE_WORDS.has(word) || FALSE_WORDS.has(word)) { questions.push({ kind: 'true_false', prompt, answer: TRUE_WORDS.has(word) }); continue; }
    const answers = parts[1].split('|').map((a) => a.trim()).filter(Boolean);
    if (answers.length > MAX_ANSWERS) { fail(`Una pregunta puede tener hasta ${MAX_ANSWERS} respuestas válidas`); continue; }
    if (answers.some((a) => a.length > PROMPT_MAX)) { fail(`Cada respuesta puede tener hasta ${PROMPT_MAX} caracteres`); continue; }
    questions.push({ kind: 'short', prompt, answer: answers });
  }
  if (questions.length > MAX_QUESTIONS) {
    errors.push({ line: 0, message: `Un cuestionario puede tener hasta ${MAX_QUESTIONS} preguntas: se importarán las primeras ${MAX_QUESTIONS}` });
    questions.length = MAX_QUESTIONS;
  }
  return { questions, errors };
}

// Tarjetas desde tus notas: una por línea, «pregunta :: respuesta» (o con tabulador). → { cards: [{ question, answer }], errors }
export function parseCards(text) {
  const cards = [];
  const errors = [];
  for (const { n, raw } of lines(text)) {
    const parts = raw.includes('::') ? raw.split('::') : raw.split('\t');
    const [question, answer] = parts.map((p) => p.trim());
    const fail = (message) => errors.push({ line: n, message });
    if (parts.length !== 2) fail('Escribe: pregunta :: respuesta');
    else if (!question || !answer) fail('Falta la pregunta o la respuesta');
    else if (question.length > CARD_MAX || answer.length > CARD_MAX) fail(`La pregunta y la respuesta pueden tener hasta ${CARD_MAX} caracteres`);
    else cards.push({ question, answer });
  }
  return { cards, errors };
}
