-- Fase 9A: topes por cuenta (seguridad).
-- Solo AGREGA 3 índices y 4 disparadores con sus funciones (que nadie puede llamar a mano). No
-- modifica ni borra ningún dato existente: lo que ya está guardado se queda tal cual, aunque pase
-- de un tope (solo no se podrán agregar más filas de ese tipo hasta borrar, ni cambiar un texto
-- por otro igual de largo o más).
-- Antes de correrlo puedes ejecutar «diagnostico-fase-9a-solo-lectura.sql» para ver cuánto usa hoy
-- cada cuenta y si alguien ya pasa algún tope. Ese archivo es solo de lectura.
-- Es seguro correrlo más de una vez (CREATE INDEX IF NOT EXISTS / CREATE OR REPLACE / DROP TRIGGER
-- IF EXISTS solo de los disparadores de este archivo).
-- Córrelo ANTES de publicar el código de la fase 9A.
-- Supabase puede mostrar un aviso de «destructive operations» por los DROP TRIGGER IF EXISTS y los
-- REVOKE: es normal, solo vuelven a crear los disparadores de este archivo y quitan permisos de
-- sus 4 funciones.
-- Al final devuelve una tabla con los 4 disparadores creados, para que veas que quedó bien.

-- ---------------------------------------------------------------------
-- Topes por cuenta (fase 9A)
-- ---------------------------------------------------------------------
-- Para que una sola cuenta no pueda llenar la base de datos gratuita (500 MB) y dejarla en solo
-- lectura para todos. Se exigen aquí y no solo en el servidor porque el navegador también puede
-- escribir directo en Supabase con su sesión (la clave publicable es pública).
--
-- Topes (por cuenta):
--   descripción de una tarea ......... 2000 caracteres
--   pregunta o respuesta de tarjeta .. 2000 caracteres cada una
--   notas (Cornell / Feynman) ........ 5120 bytes de texto por nota (el servidor pide 5000)
--   tareas ........................... 3000 en total y 300 abiertas (sin completar)
--   tarjetas ......................... 500
--   notas guardadas .................. 300
--   sesiones de enfoque .............. 3000 (y otras 3000 de descanso)
--
-- Cómo se aplican: un disparador BEFORE por tabla. NO tocan ninguna fila que ya exista: un texto
-- solo se revisa cuando se crea o se cambia, y los conteos solo cuando se agrega una fila (o se
-- reabre una tarea completada). Quien ya esté por encima de un tope no pierde nada; solo no
-- podrá agregar más hasta borrar. Un bloqueo por cuenta (pg_advisory_xact_lock) evita que
-- muchas peticiones al mismo tiempo se pasen del tope. Al llegar al tope se lanza el error
-- 54000 (program_limit_exceeded) con un mensaje en español; el servidor lo devuelve como 422.
--
-- Es seguro correrlo en una base con usuarios y más de una vez: solo agrega índices y
-- vuelve a crear sus propios disparadores y funciones; no modifica ni borra datos.

-- Los conteos buscan por cuenta; estas tablas solo tenían índice por tarea.
create index if not exists recall_cards_user_idx on public.recall_cards (user_id);
create index if not exists study_notes_user_idx on public.study_notes (user_id);
create index if not exists pomodoro_sessions_user_kind_idx on public.pomodoro_sessions (user_id, kind);

create or replace function public.enforce_task_limits()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if char_length(new.description) > 2000
     and (tg_op = 'INSERT' or new.description is distinct from old.description) then
    raise exception 'La descripción es demasiado larga (máximo 2000 caracteres).' using errcode = '54000';
  end if;

  -- Altas y reaperturas de una tarea completada (las demás ediciones no cambian los conteos).
  if tg_op = 'INSERT' or (old.status = 'completed' and new.status <> 'completed') then
    perform pg_advisory_xact_lock(hashtextextended('topes:' || new.user_id::text, 0));
    if tg_op = 'INSERT'
       and (select count(*) from public.tasks where user_id = new.user_id) >= 3000 then
      raise exception 'Llegaste al límite de 3000 tareas. Borra alguna para crear más.' using errcode = '54000';
    end if;
    if new.status <> 'completed'
       and (select count(*) from public.tasks where user_id = new.user_id and status <> 'completed') >= 300 then
      raise exception 'Llegaste al límite de 300 tareas abiertas. Completa o borra alguna para seguir.' using errcode = '54000';
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.enforce_card_limits()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if ((tg_op = 'INSERT' or new.question is distinct from old.question) and char_length(new.question) > 2000)
     or ((tg_op = 'INSERT' or new.answer is distinct from old.answer) and char_length(new.answer) > 2000) then
    raise exception 'La pregunta y la respuesta pueden tener hasta 2000 caracteres cada una.' using errcode = '54000';
  end if;

  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtextextended('topes:' || new.user_id::text, 0));
    if (select count(*) from public.recall_cards where user_id = new.user_id) >= 500 then
      raise exception 'Llegaste al límite de 500 tarjetas. Borra alguna para crear más.' using errcode = '54000';
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.enforce_note_limits()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (tg_op = 'INSERT' or new.content is distinct from old.content)
     and octet_length(new.content::text) > 5120 then
    raise exception 'Las notas son demasiado largas (máximo 5 KB de texto en total).' using errcode = '54000';
  end if;

  -- Guardar una nota que ya existe (upsert) también pasa por INSERT: eso no agrega una nota nueva.
  if tg_op = 'INSERT'
     and not exists (select 1 from public.study_notes where task_id = new.task_id and technique_id = new.technique_id) then
    perform pg_advisory_xact_lock(hashtextextended('topes:' || new.user_id::text, 0));
    if (select count(*) from public.study_notes where user_id = new.user_id) >= 300 then
      raise exception 'Llegaste al límite de 300 notas guardadas. Borra tareas que ya no uses para guardar más.' using errcode = '54000';
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.enforce_session_limits()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('topes:' || new.user_id::text, 0));
  if (select count(*) from public.pomodoro_sessions where user_id = new.user_id and kind = new.kind) >= 3000 then
    raise exception 'Llegaste al límite de sesiones guardadas (3000 de enfoque y 3000 de descanso). Borra tareas que ya no uses para registrar más.' using errcode = '54000';
  end if;
  return new;
end;
$$;

drop trigger if exists tasks_limits on public.tasks;
create trigger tasks_limits
  before insert or update of status, description on public.tasks
  for each row execute function public.enforce_task_limits();

drop trigger if exists recall_cards_limits on public.recall_cards;
create trigger recall_cards_limits
  before insert or update of question, answer on public.recall_cards
  for each row execute function public.enforce_card_limits();

drop trigger if exists study_notes_limits on public.study_notes;
create trigger study_notes_limits
  before insert or update of content on public.study_notes
  for each row execute function public.enforce_note_limits();

drop trigger if exists pomodoro_sessions_limits on public.pomodoro_sessions;
create trigger pomodoro_sessions_limits
  before insert on public.pomodoro_sessions
  for each row execute function public.enforce_session_limits();

-- Son funciones de disparador: nadie las llama a mano, así que no se les da permiso de ejecución
-- (el disparador se ejecuta igual cuando se escribe en la tabla).
revoke all on function public.enforce_task_limits() from public, anon, authenticated;
revoke all on function public.enforce_card_limits() from public, anon, authenticated;
revoke all on function public.enforce_note_limits() from public, anon, authenticated;
revoke all on function public.enforce_session_limits() from public, anon, authenticated;

-- Verificación: debe devolver 4 filas (una por disparador).
select t.tgname as disparador, t.tgrelid::regclass::text as tabla
from pg_trigger t
where not t.tgisinternal
  and t.tgname in ('tasks_limits', 'recall_cards_limits', 'study_notes_limits', 'pomodoro_sessions_limits')
order by t.tgname;
