-- Fase 9A: diagnóstico de solo lectura (no modifica nada).
-- Córrelo en el SQL Editor de Supabase ANTES de la migración «migracion-fase-9a-topes.sql».
-- Devuelve UNA fila con dos grupos de números:
--   1) «pasan_*»: cuántas filas YA guardadas pasan de algún tope. Lo ideal es que todo sea 0.
--      Si alguno no es 0, esas filas no se borran ni se cambian, pero esa cuenta no podrá agregar
--      más de ese tipo (ni alargar ese texto) hasta que borre o acorte. Avísame y lo vemos.
--   2) «max_*»: lo máximo que usa hoy UNA sola cuenta, para ver qué tan lejos está del tope.
-- No devuelve correos, nombres ni contenido: solo conteos.
select
  (select count(*) from public.tasks where char_length(description) > 2000)                     as pasan_descripcion_2000,
  (select count(*) from public.recall_cards where char_length(question) > 2000
                                                or char_length(answer) > 2000)                  as pasan_tarjeta_2000,
  (select count(*) from public.study_notes where octet_length(content::text) > 5120)            as pasan_nota_5kb,
  (select count(*) from (select 1 from public.tasks group by user_id having count(*) > 3000) s) as cuentas_con_mas_de_3000_tareas,
  (select count(*) from (select 1 from public.tasks where status <> 'completed'
                         group by user_id having count(*) > 300) s)                              as cuentas_con_mas_de_300_abiertas,
  (select count(*) from (select 1 from public.recall_cards group by user_id having count(*) > 500) s) as cuentas_con_mas_de_500_tarjetas,
  (select count(*) from (select 1 from public.study_notes group by user_id having count(*) > 300) s)  as cuentas_con_mas_de_300_notas,
  (select count(*) from (select 1 from public.pomodoro_sessions group by user_id, kind
                         having count(*) > 3000) s)                                              as cuentas_con_mas_de_3000_sesiones,
  (select coalesce(max(n), 0) from (select count(*) n from public.tasks group by user_id) s)   as max_tareas_en_una_cuenta,
  (select coalesce(max(n), 0) from (select count(*) n from public.tasks where status <> 'completed'
                                    group by user_id) s)                                         as max_abiertas_en_una_cuenta,
  (select coalesce(max(n), 0) from (select count(*) n from public.recall_cards group by user_id) s) as max_tarjetas_en_una_cuenta,
  (select coalesce(max(n), 0) from (select count(*) n from public.study_notes group by user_id) s)  as max_notas_en_una_cuenta,
  (select coalesce(max(n), 0) from (select count(*) n from public.pomodoro_sessions
                                    group by user_id, kind) s)                                   as max_sesiones_de_un_tipo_en_una_cuenta,
  (select coalesce(max(char_length(description)), 0) from public.tasks)                         as descripcion_mas_larga,
  (select coalesce(max(octet_length(content::text)), 0) from public.study_notes)                as nota_mas_grande_bytes;
