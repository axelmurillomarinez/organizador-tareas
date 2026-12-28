// Plan de repaso para un examen (fase 13): tareas «Repaso 1/3: …» en los días antes de la fecha límite, más seguidas
// conforme se acerca el examen. Sin pantalla ni dependencias, para poder probarlo solo.
import { addDays } from './weekStats.js';

// Cuántos días antes del examen cae cada repaso (de 1 a 5 repasos, el más cercano primero)
export const OFFSETS = [1, 2, 4, 7, 10];
const TITLE_MAX = 200; // el máximo de un título de tarea

// Días enteros entre dos fechas 'AAAA-MM-DD'
export function daysBetween(fromIso, toIso) {
  const t = (iso) => Date.UTC(...iso.split('-').map((n, i) => (i === 1 ? Number(n) - 1 : Number(n))));
  return Math.round((t(toIso) - t(fromIso)) / 86400000);
}

// task: { title, due_date, ... } y today: 'AAAA-MM-DD'. Devuelve [] si el examen es hoy, mañana o ya pasó (hacen falta 2 días o más).
// Cada tarea del plan: { title, due_date } (la pantalla agrega materia, dificultad y técnica si la persona lo pide).
export function examPlan(task, today) {
  if (!task.due_date) return [];
  const away = daysBetween(today, task.due_date);
  if (away < 2) return [];
  const offsets = OFFSETS.filter((n) => n <= away).sort((a, b) => b - a); // el repaso más lejano primero
  return offsets.map((n, i) => {
    const prefix = `Repaso ${i + 1}/${offsets.length}: `;
    return { title: prefix + task.title.slice(0, TITLE_MAX - prefix.length), due_date: addDays(task.due_date, -n) };
  });
}
