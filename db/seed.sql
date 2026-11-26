-- =====================================================================
-- Datos semilla. Ejecutar DESPUÉS de schema.sql (se puede repetir sin problema).
-- =====================================================================

-- Rangos. Los umbrales son provisionales: ajusta min_tasks cuando los definas.
insert into public.ranks (id, name, min_tasks) values
  (1, 'Novato',      0),
  (2, 'Estudiante', 10),
  (3, 'Experto',    30),
  (4, 'Maestro',    60)
on conflict (id) do update
  set name      = excluded.name,
      min_tasks = excluded.min_tasks;

-- Técnicas de estudio
insert into public.study_techniques (id, code, name, description) values
  (1, 'pomodoro',      'Pomodoro',
      'Trabaja en bloques de 25 minutos de enfoque con descansos de 5 minutos; cada 4 bloques toma un descanso largo.'),
  (2, 'cornell',       'Método Cornell',
      'Divide tus apuntes en palabras clave, notas y resumen para repasar de forma ordenada.'),
  (3, 'feynman',       'Técnica Feynman',
      'Explica el tema con palabras simples, detecta tus lagunas y vuelve a estudiarlas.'),
  (4, 'active_recall', 'Active Recall',
      'Practica recordando la respuesta con preguntas y tarjetas antes de mirar tus apuntes.')
on conflict (id) do update
  set code        = excluded.code,
      name        = excluded.name,
      description = excluded.description;
