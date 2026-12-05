// Catálogos del modo «sin cuenta»: rangos y técnicas de estudio. Son una copia de lo que en el modo
// con cuenta vive en la base de datos (db/seed.sql). Si cambias algo allá, cámbialo aquí también:
// hay una prueba que compara las dos listas.

// Del rango más bajo al más alto
export const RANKS = [
  { id: 1, name: 'Novato', min_tasks: 0 },
  { id: 2, name: 'Estudiante', min_tasks: 10 },
  { id: 3, name: 'Experto', min_tasks: 30 },
  { id: 4, name: 'Maestro', min_tasks: 60 },
];

export const TECHNIQUES = [
  {
    id: 1,
    code: 'pomodoro',
    name: 'Pomodoro',
    description:
      'Trabaja en bloques de 25 minutos de enfoque con descansos de 5 minutos; cada 4 bloques toma un descanso largo.',
  },
  {
    id: 2,
    code: 'cornell',
    name: 'Método Cornell',
    description: 'Divide tus apuntes en palabras clave, notas y resumen para repasar de forma ordenada.',
  },
  {
    id: 3,
    code: 'feynman',
    name: 'Técnica Feynman',
    description: 'Explica el tema con palabras simples, detecta tus lagunas y vuelve a estudiarlas.',
  },
  {
    id: 4,
    code: 'active_recall',
    name: 'Active Recall',
    description: 'Practica recordando la respuesta con preguntas y tarjetas antes de mirar tus apuntes.',
  },
];
