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

  // ---------- Fase 12 ----------
  leitner: {
    what: 'Repaso espaciado con tarjetas y cajas. Las tarjetas que sabes vuelven cada vez más tarde (1, 2, 4, 8 y 16 días) y las que fallas vuelven a la caja 1 para repasarlas pronto.',
    when: 'Cuando tienes que memorizar muchas cosas durante semanas: vocabulario, fechas, fórmulas, definiciones.',
    steps: [
      'En «Tarjetas» escribe una pregunta y su respuesta por cada dato que quieras recordar.',
      'Toca «Repasar tarjetas»: lee la pregunta, intenta recordar y luego toca «Mostrar respuesta».',
      'Si la sabías, toca «La sabía»: sube de caja y volverá más tarde. Si no, toca «No la sabía»: vuelve a la caja 1.',
      'Regresa cuando la app te diga «Repasar hoy»: solo aparecen las tarjetas que ya les toca.',
    ],
    example:
      'Tienes 20 tarjetas de Inglés. Hoy sabes 15 y fallas 5. Las 15 vuelven en 2 días y las 5 vuelven mañana. Con el tiempo casi todas llegan a la caja 5.',
  },

  sq3r: {
    what: 'Un método de lectura en 5 pasos: Hojear, Preguntar, Leer, Recitar y Repasar (en inglés Survey, Question, Read, Recite, Review). Lees con un propósito y no solo pasas los ojos por el texto.',
    when: 'Para leer capítulos largos de un libro de texto o artículos que tendrás que entender bien.',
    steps: [
      '1. Hojear: mira títulos, subtítulos, imágenes y resúmenes y anota de qué trata en general.',
      '2. Preguntar: convierte cada título en una pregunta («¿Cómo funciona…?») y anótalas.',
      '3. Leer: lee buscando la respuesta a cada pregunta y anota lo esencial.',
      '4. Recitar: sin mirar el texto, responde cada pregunta con tus palabras.',
      '5. Repasar: repasa tus notas y escribe lo más importante. Toca «Guardar notas».',
    ],
    example:
      'Capítulo «La Revolución Mexicana»: hojeas los subtítulos, preguntas «¿Qué causó la revolución?», lees esa parte, cierras el libro y lo explicas en voz alta, y al final repasas tus notas.',
  },

  mind_map: {
    what: 'Un mapa mental escrito como lista con niveles: el tema va al centro y de él salen ideas y sub-ideas. Sirve para ver cómo se conectan las cosas.',
    when: 'Para organizar un tema con muchas partes, planear un trabajo o repasar antes de un examen.',
    steps: [
      'En «Tema central» escribe el tema en pocas palabras.',
      'En «Ramas e ideas» escribe una idea por renglón.',
      'Para hacer una sub-rama, empieza el renglón con dos espacios (por ejemplo «  Económicas» debajo de «Causas»).',
      'Revisa que las ideas estén conectadas y toca «Guardar notas».',
    ],
    example:
      'Centro: «Sistema solar». Ramas: «Planetas rocosos» con sub-ramas «Mercurio», «Venus»…; «Planetas gaseosos»; «Otros cuerpos» con «Asteroides» y «Cometas».',
  },

  blurting: {
    what: 'Escribes de memoria todo lo que recuerdas de un tema, sin mirar tus apuntes, y después comparas para ver qué te faltó. Es recordar activamente en vez de releer.',
    when: 'Cuando ya estudiaste un tema y quieres comprobar qué tanto de verdad te quedó.',
    steps: [
      'Estudia el tema un rato y luego cierra tus apuntes.',
      'En «Escribe todo lo que recuerdas» vacía tu memoria: ideas, fechas, ejemplos, aunque estén desordenados.',
      'Abre tus apuntes y compara con lo que escribiste.',
      'En «Lo que me faltó» anota lo que olvidaste o dijiste mal, toca «Guardar notas» y repásalo.',
    ],
    example:
      'Estudiaste la fotosíntesis. Sin mirar, escribes lo que recuerdas. Al comparar notas que olvidaste el papel de la clorofila: lo anotas en «Lo que me faltó» y lo repasas.',
  },

  mini_blocks: {
    what: 'Bloques de enfoque muy cortos: 10 minutos de estudio y 3 de pausa (descanso largo después de 4 bloques). Es más fácil empezar cuando sabes que solo serán 10 minutos.',
    when: 'Cuando te cuesta empezar, te distraes rápido o una tarea te abruma. Sirve para cualquier persona.',
    steps: [
      'Elige una sola cosa pequeña para estos 10 minutos.',
      'Toca «Iniciar» y trabaja solo en eso hasta que suene el aviso.',
      'En la pausa de 3 minutos levántate, toma agua o estírate.',
      'Si quieres, activa «Pasos pequeños», el modo «Solo esto» o la «Recompensa por bloque» en «Para concentrarme mejor».',
    ],
    example:
      'Tienes que escribir un ensayo. Primer mini-bloque: solo escribir el título y 3 ideas. Segundo: la introducción. Sin darte cuenta ya avanzaste mucho.',
  },

  // Panel «Para concentrarme mejor» (no es una técnica: son ayudas que se pueden usar con cualquier técnica)
  focus_help: {
    what: 'Tres ayudas opcionales para cuando cuesta concentrarse o empezar. Sirven para cualquier persona y con cualquier técnica; no se guarda nada sobre ti.',
    when: 'Cuando una tarea te abruma, te distraes con facilidad o necesitas un empujón para empezar.',
    steps: [
      'Pasos pequeños: divide la tarea en 3 a 7 pasos fáciles y márcalos al terminarlos.',
      'Solo esto: oculta todo lo demás de la pantalla para ver solo el paso o la herramienta que estás usando.',
      'Recompensa por bloque: al terminar un bloque de enfoque la app te celebra con un mensaje y confeti.',
      'Con la técnica «Mini-bloques» las tres ayudas funcionan especialmente bien.',
    ],
    example:
      'Tarea: «Estudiar para el examen de Química». Pasos: 1) leer el tema 3, 2) hacer 5 tarjetas, 3) resolver 3 ejercicios. Activas «Solo esto» y trabajas un paso a la vez.',
  },
};
