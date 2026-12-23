-- Fase 11B: tareas de clase (el maestro publica tareas en su clase; cada alumno las copia a sus tareas).
-- Qué hace:
--   1. Agrega 1 tabla nueva: class_tasks (las tareas que publica el maestro; hasta 30 por clase).
--   2. Agrega 1 columna OPCIONAL a tasks: class_task_id (enlace a la tarea de clase de la que viene una
--      tarea). Todas las tareas que ya existen quedan con class_task_id en null.
--   3. Agrega 2 índices (uno único parcial: cada alumno agrega cada tarea de clase una sola vez).
--   4. Agrega 4 funciones nuevas: create_class_task, delete_class_task, list_class_tasks y add_class_task.
-- NO modifica ni borra ninguna fila existente y no redefine ninguna función que ya existía.
-- Es seguro correrlo más de una vez (IF NOT EXISTS / CREATE OR REPLACE).
-- REQUISITOS: la migración de la fase 11A (clases y maestros) ya aplicada.
-- ORDEN: córrelo ANTES de publicar el código de la fase 11B. Entre este SQL y el despliegue la app sigue
-- funcionando igual (solo agrega un campo que el código viejo ignora).
-- Supabase puede mostrar un aviso de «destructive operations» por los REVOKE: es normal, solo quitan
-- permisos de la tabla y de las funciones NUEVAS a anon.
-- Al final devuelve una tabla de verificación: todas las filas deben decir true.

-- ---------------------------------------------------------------------
-- Tareas de clase (fase 11B)
-- ---------------------------------------------------------------------
-- El maestro de una clase publica tareas (título, descripción y fecha límite; hasta 30 por clase).
-- Cada alumno las ve en su clase y, con «Agregar a mis tareas», se copia una tarea suya (tasks) con
-- el mismo contenido y el enlace tasks.class_task_id. Esa copia es del alumno: él la edita, la completa
-- y cuenta para su rango y su ranking como cualquier tarea. Si el maestro borra la tarea de la clase
-- (o la clase), las copias se quedan con class_task_id en null. El maestro NO escribe nunca en las
-- tareas de un alumno.
--
-- Lo único nuevo que ve el maestro de un alumno es CUÁNTOS alumnos agregaron cada tarea (un número, sin
-- nombres; no ve si la completaron ni nada de su lista). Solo cuentan los alumnos activos de esa clase
-- con el modo online encendido que aceptaron el aviso de privacidad versión 4 (v_min_notice): el
-- aviso v4 es el primero que habla de este conteo.
--
-- Es seguro correrlo en una base que ya tiene usuarios: solo crea una tabla y funciones nuevas y agrega
-- una columna opcional a tasks (las tareas que ya existen quedan con class_task_id en null).

create table if not exists public.class_tasks (
  id          uuid primary key default gen_random_uuid(),
  group_id    uuid not null references public.study_groups (id) on delete cascade,
  title       text not null check (char_length(title) between 1 and 200 and title = btrim(title)),
  description text check (char_length(description) <= 2000),
  due_date    date,
  created_at  timestamptz not null default now()
);

create index if not exists class_tasks_group_idx on public.class_tasks (group_id, created_at);

alter table public.tasks add column if not exists class_task_id uuid references public.class_tasks (id) on delete set null;

-- Una persona agrega cada tarea de clase una sola vez; el segundo índice sirve al conteo del maestro.
create unique index if not exists tasks_class_task_uniq on public.tasks (user_id, class_task_id) where class_task_id is not null;
create index if not exists tasks_class_task_idx on public.tasks (class_task_id) where class_task_id is not null;

alter table public.class_tasks enable row level security;

revoke all on table public.class_tasks from anon, authenticated;

-- Publica una tarea en una clase (solo su maestro). Máximo 30 tareas por clase.
create or replace function public.create_class_task(p_group_id uuid, p_title text, p_description text, p_due_date date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_max_class_tasks constant integer := 30;
  v_uid uuid := auth.uid();
  v_title text := btrim(regexp_replace(coalesce(p_title, ''), '\s+', ' ', 'g'));
  v_desc text := nullif(btrim(replace(coalesce(p_description, ''), E'\r', '')), '');
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.teachers where user_id = v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'not_teacher');
  end if;
  if char_length(v_title) < 1 or char_length(v_title) > 200 then
    return jsonb_build_object('ok', false, 'reason', 'bad_title');
  end if;
  if char_length(v_desc) > 2000 then
    return jsonb_build_object('ok', false, 'reason', 'bad_description');
  end if;
  -- Se bloquea la fila de la clase para que dos altas a la vez no pasen del tope.
  perform 1 from public.study_groups where id = p_group_id and creator_id = v_uid and is_class for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if (select count(*) from public.class_tasks where group_id = p_group_id) >= c_max_class_tasks then
    return jsonb_build_object('ok', false, 'reason', 'too_many_class_tasks');
  end if;
  insert into public.class_tasks (group_id, title, description, due_date)
  values (p_group_id, v_title, v_desc, p_due_date)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

-- Borra una tarea de la clase (solo su maestro). Las copias que ya agregaron los alumnos se quedan.
create or replace function public.delete_class_task(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.teachers where user_id = v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'not_teacher');
  end if;
  delete from public.class_tasks ct
  using public.study_groups g
  where ct.id = p_id and g.id = ct.group_id and g.creator_id = v_uid and g.is_class;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Las tareas de una clase, la más nueva primero, para cualquier miembro activo (maestro o alumno).
--   added       = si yo ya la agregué a mis tareas
--   added_count = cuántos alumnos la agregaron; SOLO para el maestro (para un alumno es null)
create or replace function public.list_class_tasks(p_group_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_min_notice constant integer := 4;  -- primera versión del aviso que habla de este conteo
  v_uid uuid := auth.uid();
  v_creator uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.online_settings where user_id = v_uid and online_enabled) then
    return jsonb_build_object('ok', false, 'reason', 'online_off');
  end if;
  select g.creator_id into v_creator
  from public.study_groups g
  join public.group_members me on me.group_id = g.id and me.user_id = v_uid and me.status = 'active'
  where g.id = p_group_id and g.is_class;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  return jsonb_build_object('ok', true, 'tasks', (
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', ct.id,
             'title', ct.title,
             'description', ct.description,
             'due_date', ct.due_date,
             'created_at', ct.created_at,
             'added', exists (select 1 from public.tasks t where t.user_id = v_uid and t.class_task_id = ct.id),
             'added_count', case when v_uid = v_creator then (
               select count(*)::integer
               from public.tasks t
               join public.group_members m
                 on m.group_id = ct.group_id and m.user_id = t.user_id and m.status = 'active' and m.user_id <> v_creator
               join public.online_settings os
                 on os.user_id = t.user_id and os.online_enabled and coalesce(os.notice_version, 0) >= v_min_notice
               where t.class_task_id = ct.id
             ) end
           ) order by ct.created_at desc, ct.id), '[]'::jsonb)
    from public.class_tasks ct
    where ct.group_id = p_group_id
  ));
end;
$$;

-- Copia una tarea de la clase a las tareas de quien la pide (miembro activo de esa clase). Una sola vez
-- por tarea. Los topes de tareas por cuenta (300 abiertas, 3000 en total) se aplican como siempre.
create or replace function public.add_class_task(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_ct record;
  v_task uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.online_settings where user_id = v_uid and online_enabled) then
    return jsonb_build_object('ok', false, 'reason', 'online_off');
  end if;
  select ct.id, ct.title, ct.description, ct.due_date into v_ct
  from public.class_tasks ct
  join public.study_groups g on g.id = ct.group_id and g.is_class
  join public.group_members me on me.group_id = g.id and me.user_id = v_uid and me.status = 'active'
  where ct.id = p_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  begin
    insert into public.tasks (user_id, title, description, due_date, class_task_id)
    values (v_uid, v_ct.title, v_ct.description, v_ct.due_date, v_ct.id)
    returning id into v_task;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'reason', 'already_added');
  end;
  return jsonb_build_object('ok', true, 'task_id', v_task);
end;
$$;

revoke all on function public.create_class_task(uuid, text, text, date) from public, anon, authenticated;
revoke all on function public.delete_class_task(uuid) from public, anon, authenticated;
revoke all on function public.list_class_tasks(uuid) from public, anon, authenticated;
revoke all on function public.add_class_task(uuid) from public, anon, authenticated;
grant execute on function public.create_class_task(uuid, text, text, date) to authenticated;
grant execute on function public.delete_class_task(uuid) to authenticated;
grant execute on function public.list_class_tasks(uuid) to authenticated;
grant execute on function public.add_class_task(uuid) to authenticated;

-- Verificación: todas las filas deben decir true.
select comprobacion, ok from (
  select 1 as n, 'class_tasks existe con seguridad por filas (RLS)' as comprobacion,
         (select count(*) from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
          where ns.nspname = 'public' and c.relrowsecurity and c.relname = 'class_tasks') = 1 as ok
  union all
  select 2, 'anon y authenticated sin acceso directo a class_tasks',
         not exists (select 1 from information_schema.role_table_grants
                     where table_schema = 'public' and table_name = 'class_tasks'
                       and grantee in ('anon', 'authenticated'))
  union all
  select 3, 'tasks tiene la columna class_task_id',
         (select count(*) from information_schema.columns
          where table_schema = 'public' and table_name = 'tasks' and column_name = 'class_task_id') = 1
  union all
  select 4, '2 índices nuevos en tasks',
         (select count(*) from pg_indexes where schemaname = 'public' and tablename = 'tasks'
          and indexname in ('tasks_class_task_uniq', 'tasks_class_task_idx')) = 2
  union all
  select 5, '4 funciones nuevas',
         (select count(*) from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
          where ns.nspname = 'public' and p.proname in ('create_class_task', 'delete_class_task', 'list_class_tasks', 'add_class_task')) = 4
  union all
  select 6, 'anon no puede ejecutar ninguna función nueva',
         not exists (select 1 from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
                     where ns.nspname = 'public' and p.proname in ('create_class_task', 'delete_class_task', 'list_class_tasks', 'add_class_task')
                       and has_function_privilege('anon', p.oid, 'execute'))
) v order by n;
