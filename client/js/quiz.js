// Mini-prueba de Active Recall con las tarjetas de la tarea (sin IA). Solo lógica pura:
// elegir las preguntas y armar las opciones. La pantalla está en verifyDialog.js.

const normalize = (text) => text.trim().replace(/\s+/g, ' ').toLowerCase();

// Copia mezclada (Fisher-Yates). rng devuelve un número en [0, 1): Math.random, o uno fijo en las pruebas.
export function shuffle(list, rng = Math.random) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// Elige hasta `count` tarjetas al azar (para la autoevaluación escrita).
export function pickCards(cards, count, rng = Math.random) {
  return shuffle(cards, rng).slice(0, count);
}

// Opción múltiple: cada pregunta es una tarjeta y las opciones son su respuesta más 3 respuestas
// de otras tarjetas. Hacen falta al menos 4 respuestas distintas entre las tarjetas (si varias
// tarjetas tienen la misma respuesta, solo cuenta una) para que las 4 opciones no se repitan.
// Devuelve [{ card_id, question, options: [texto, …], correct: índice }], o null si no se puede armar.
export function buildChoiceQuiz(cards, count, rng = Math.random) {
  const distinctAnswers = new Map(); // respuesta normalizada → texto de la respuesta
  for (const card of cards) {
    const key = normalize(card.answer);
    if (!distinctAnswers.has(key)) distinctAnswers.set(key, card.answer);
  }
  if (distinctAnswers.size < 4) return null;

  // Una pregunta por respuesta distinta, para que dos preguntas no tengan la misma correcta
  const chosen = [];
  const used = new Set();
  for (const card of shuffle(cards, rng)) {
    const key = normalize(card.answer);
    if (used.has(key)) continue;
    used.add(key);
    chosen.push(card);
    if (chosen.length === count) break;
  }
  if (chosen.length < count) return null;

  return chosen.map((card) => {
    const key = normalize(card.answer);
    const others = [...distinctAnswers].filter(([otherKey]) => otherKey !== key).map(([, text]) => text);
    const options = shuffle([card.answer, ...shuffle(others, rng).slice(0, 3)], rng);
    return { card_id: card.id, question: card.question, options, correct: options.indexOf(card.answer) };
  });
}

// ¿Aprobó? `needed` viene de la verificación del servidor (verification.quiz.pass).
export const passedQuiz = (correct, needed) => correct >= needed;
