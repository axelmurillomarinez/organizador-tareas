// Guías de las técnicas de estudio que se leen en el panel «¿Cómo funciona?» (guidePanel.js).
// Cada clave es el code de la técnica (como en la tabla study_techniques). Para cambiar un texto,
// edita este archivo. Los pasos nombran botones y campos de cada herramienta: si cambias esos
// nombres en js/tools/, actualiza también la guía.
export const TECHNIQUE_GUIDES = {
  pomodoro: {
    what: 'Estudias en bloques cortos de 25 minutos con toda tu atención y descansas 5 minutos entre uno y otro. Así te cansas menos y empezar cuesta menos.',
    when: 'Cuando te cuesta ponerte a estudiar, te distraes con el celular o tienes mucho por hacer.',
    steps: [
      'Decide qué vas a estudiar en este bloque (una sola cosa).',
      'Toca «Iniciar» y estudia 25 minutos sin mirar el celular.',
      'Cuando la app te avise que terminó el bloque, toca «Iniciar» para el descanso de 5 minutos: levántate, toma agua, estírate.',
      'Al terminar el descanso, inicia el siguiente bloque. Cada 4 bloques de enfoque toca un descanso largo de 15 minutos.',
    ],
    example:
      'Tienes que leer un capítulo de Historia. Lees 25 minutos, descansas 5 y en el segundo bloque haces un resumen de lo que leíste. La app cuenta los bloques que terminas en esa tarea.',
  },

  cornell: {
    what: 'Una forma de ordenar tus apuntes en tres partes para que después sea fácil repasar: notas, palabras clave y preguntas, y un resumen.',
    when: 'En clases, lecturas o videos con mucho contenido que tendrás que repasar para un examen.',
    steps: [
      'Mientras escuchas o lees, escribe en «Notas» las ideas principales con frases cortas. No copies todo.',
      'Al terminar, en «Palabras clave y preguntas» anota los términos importantes y preguntas que podrían venir en un examen.',
      'En «Resumen» explica en pocas líneas lo más importante de toda la clase o lectura.',
      'Toca «Guardar notas». Para repasar, tapa tus notas e intenta responder tus preguntas.',
    ],
    example:
      'En una clase de Biología sobre la célula, en «Notas» escribes qué hace cada parte, en «Palabras clave y preguntas» pones «¿Qué hace la mitocondria?» y en «Resumen» escribes «La célula es la unidad básica de la vida y cada parte tiene una función».',
  },

  feynman: {
    what: 'Aprendes un tema explicándolo con palabras muy simples, como si se lo enseñaras a alguien que no sabe nada. Donde te trabas es justo lo que todavía te falta estudiar.',
    when: 'Cuando sientes que ya entendiste algo pero no estás seguro, o con temas y conceptos difíciles.',
    steps: [
      'Elige el tema que quieres aprender.',
      'En «Explícalo con tus palabras», explícalo sin copiar el libro, como si hablaras con un niño.',
      'En «Lagunas», anota lo que no pudiste explicar o no entiendes bien.',
      'Vuelve a tus apuntes o a tu libro y estudia solo esas lagunas.',
      'En «Versión simple», reescribe la explicación completa, clara y con un ejemplo o una comparación. Toca «Guardar notas».',
    ],
    example:
      'Quieres aprender qué es la inflación. La explicas como «los precios suben y con el mismo dinero compras menos». Si no sabes decir por qué suben los precios, esa es tu laguna: la anotas y la estudias.',
  },

  active_recall: {
    what: 'Estudias intentando recordar la respuesta de memoria, en lugar de solo releer. El esfuerzo de recordar es lo que fortalece la memoria.',
    when: 'Para memorizar definiciones, fechas, fórmulas o vocabulario, y para repasar antes de un examen.',
    steps: [
      'Crea tarjetas: escribe la pregunta en «Pregunta» y la respuesta en «Respuesta», y toca «Añadir tarjeta».',
      'Lee solo la pregunta e intenta responder, en voz alta o en tu mente, antes de mirar.',
      'Toca «Mostrar respuesta» y compárala con lo que pensaste.',
      'Si fallaste, vuelve a esa tarjeta más tarde. Repasa tus tarjetas varias veces, en días distintos.',
    ],
    example:
      'Pregunta: «¿Qué es la fotosíntesis?». Respuesta: «El proceso con el que las plantas convierten luz, agua y dióxido de carbono en azúcares y oxígeno».',
  },
};
