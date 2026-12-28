-- Fase 13: mejoras para estudiar mejor (pantalla «Hoy», rachas semanales, «Mi semana», meta de la clase, «estudiando
-- ahora», importar preguntas y accesibilidad).
-- Qué hace (todo en un solo SQL):
--   1. Tabla nueva activity_days (un renglón por persona y día con estudio) y 5 disparadores que la llenan cuando
--      completas una tarea, terminas un bloque de enfoque, repasas una tarjeta o contestas un cuestionario. Rellena los
--      días de antes con lo que ya existe. La app solo puede LEERLA (GRANT select + regla RLS propia).
--   2. Columnas nuevas OPCIONALES en online_settings: show_studying (apagada por omisión) y studying_until; vuelve a
--      definir online_state (misma firma) para devolver show_studying.
--   3. Funciones nuevas: set_show_studying, set_studying, friends_studying, class_weekly_goal y week_summary.
-- NO borra ni modifica ninguna fila de datos de las personas (solo agrega días de estudio y una columna con valor por
-- omisión). Es seguro correrlo más de una vez.
-- REQUISITOS: la migración de la fase 12 ya aplicada (y el hotfix de permisos de subjects y task_steps).
-- ORDEN: córrelo ANTES de publicar el código de la fase 13. Entre este SQL y el despliegue la app sigue funcionando
-- igual (el código viejo ignora lo nuevo).
-- Supabase puede mostrar un aviso de «destructive operations» por los REVOKE y los DROP TRIGGER / DROP POLICY IF EXISTS:
-- es normal, solo quitan permisos o reemplazan una regla propia de esta fase.
-- Al final devuelve una tabla de verificación: todas las filas deben decir true.

-- ---------------------------------------------------------------------
-- 13.1 Días de estudio (rachas semanales y «Mi semana»)
--   Un renglón por persona y día (hora de Ciudad de México) en que hizo algo de estudio: completó una tarea,
--   terminó un bloque de enfoque, repasó una tarjeta o contestó un cuestionario. Solo lo escriben los disparadores
--   de abajo (la app solo puede leerlo), así que nadie puede inventar días. Se borra junto con la cuenta.
-- ---------------------------------------------------------------------
create table if not exists public.activity_days (
  user_id uuid not null references public.profiles (id) on delete cascade,
  day     date not null,
  primary key (user_id, day)
);

alter table public.activity_days enable row level security;
revoke all on table public.activity_days from anon, authenticated;
grant select on table public.activity_days to authenticated;
drop policy if exists "activity_days_select_own" on public.activity_days;
create policy "activity_days_select_own" on public.activity_days
  for select to authenticated using (user_id = (select auth.uid()));

-- Marca el día de hoy (el del servidor, no el que mande el cliente) para quien hizo algo de estudio.
create or replace function public.mark_activity_day()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.activity_days (user_id, day)
  values (new.user_id, (now() at time zone 'America/Mexico_City')::date)
  on conflict do nothing;
  return null;
end;
$$;

revoke all on function public.mark_activity_day() from public, anon, authenticated;

drop trigger if exists tasks_activity_insert on public.tasks;
create trigger tasks_activity_insert
  after insert on public.tasks
  for each row when (new.status = 'completed')
  execute function public.mark_activity_day();

drop trigger if exists tasks_activity_update on public.tasks;
create trigger tasks_activity_update
  after update of status on public.tasks
  for each row when (new.status = 'completed' and old.status is distinct from 'completed')
  execute function public.mark_activity_day();

drop trigger if exists pomodoro_sessions_activity on public.pomodoro_sessions;
create trigger pomodoro_sessions_activity
  after insert on public.pomodoro_sessions
  for each row when (new.kind = 'focus')
  execute function public.mark_activity_day();

drop trigger if exists recall_cards_activity on public.recall_cards;
create trigger recall_cards_activity
  after update of last_reviewed_at on public.recall_cards
  for each row when (new.last_reviewed_at is not null and new.last_reviewed_at is distinct from old.last_reviewed_at)
  execute function public.mark_activity_day();

drop trigger if exists quiz_results_activity on public.quiz_results;
create trigger quiz_results_activity
  after insert or update on public.quiz_results
  for each row execute function public.mark_activity_day();

-- Días de antes de esta fase: se rellenan con lo que ya existe (tareas completadas, bloques de enfoque, tarjetas
-- repasadas y cuestionarios). Solo agrega renglones; si se corre otra vez no duplica nada.
insert into public.activity_days (user_id, day)
select user_id, (completed_at at time zone 'America/Mexico_City')::date
from public.tasks where status = 'completed' and completed_at is not null
union
select user_id, (coalesce(finished_at, started_at) at time zone 'America/Mexico_City')::date
from public.pomodoro_sessions where kind = 'focus'
union
select user_id, (last_reviewed_at at time zone 'America/Mexico_City')::date
from public.recall_cards where last_reviewed_at is not null
union
select user_id, (last_at at time zone 'America/Mexico_City')::date
from public.quiz_results
on conflict do nothing;

-- ---------------------------------------------------------------------
-- 13.2 «Estudiando ahora» (opcional, apagado por omisión) y estado del modo online
--   show_studying: la persona acepta que sus amigos vean que está en un bloque de enfoque. studying_until: hasta
--   cuándo se considera que sigue estudiando (la app lo renueva al empezar un bloque y lo borra al pausar).
-- ---------------------------------------------------------------------
alter table public.online_settings
  add column if not exists show_studying boolean not null default false,
  add column if not exists studying_until timestamptz;

-- Estado del modo online (igual que antes, más show_studying).
create or replace function public.online_state()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  s public.online_settings%rowtype;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  select * into s from public.online_settings where user_id = v_uid;
  return jsonb_build_object(
    'enabled', coalesce(s.online_enabled, false),
    'age_declared', s.age_declared,
    'notice_version', s.notice_version,
    'friend_code', case when coalesce(s.online_enabled, false) then s.friend_code end,
    'show_in_rankings', coalesce(s.show_in_rankings, true),
    'show_studying', coalesce(s.show_studying, false)
  );
end;
$$;

-- Activa o apaga «estudiando ahora». Activarlo exige el modo online y haber aceptado el aviso versión 7.
create or replace function public.set_show_studying(p_visible boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_min_notice constant integer := 7;  -- primera versión del aviso que habla de «estudiando ahora»
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_visible is null then
    return jsonb_build_object('ok', false, 'reason', 'bad_value');
  end if;
  if not exists (select 1 from public.online_settings where user_id = v_uid and online_enabled) then
    return jsonb_build_object('ok', false, 'reason', 'online_off');
  end if;
  if p_visible and not exists (
    select 1 from public.online_settings where user_id = v_uid and coalesce(notice_version, 0) >= v_min_notice
  ) then
    return jsonb_build_object('ok', false, 'reason', 'notice_required');
  end if;
  update public.online_settings
     set show_studying = p_visible,
         studying_until = case when p_visible then studying_until end,
         updated_at = now()
   where user_id = v_uid;
  return jsonb_build_object('ok', true) || public.online_state();
end;
$$;

-- «Estoy estudiando» durante p_minutes (1 a 60), o 0 para dejar de aparecer. Si la persona no activó la función
-- no hace nada (y responde bien): así la app puede llamarla siempre sin preguntar antes.
create or replace function public.set_studying(p_minutes integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_min_notice constant integer := 7;
  v_uid uuid := auth.uid();
  v_rows integer;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_minutes is null or p_minutes < 0 or p_minutes > 60 then
    return jsonb_build_object('ok', false, 'reason', 'bad_minutes');
  end if;
  update public.online_settings
     set studying_until = case when p_minutes > 0 then now() + make_interval(mins => p_minutes) end
   where user_id = v_uid and online_enabled and show_studying and coalesce(notice_version, 0) >= v_min_notice;
  get diagnostics v_rows = row_count;
  return jsonb_build_object('ok', true, 'active', v_rows > 0 and p_minutes > 0);
end;
$$;

-- Amigos que están estudiando ahora (solo apodo, avatar y foto). Solo la ve quien también activó la función, igual
-- que el ranking: si no apareces, no ves a nadie. Un amigo aparece solo si activó la función, aceptó el aviso
-- versión 7 y su bloque de enfoque sigue vigente.
create or replace function public.friends_studying()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_min_notice constant integer := 7;
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not exists (
    select 1 from public.online_settings
    where user_id = v_uid and online_enabled and show_studying and coalesce(notice_version, 0) >= v_min_notice
  ) then
    return jsonb_build_object('ok', true, 'joined', false, 'rows', '[]'::jsonb);
  end if;

  return jsonb_build_object('ok', true, 'joined', true, 'rows', (
    select coalesce(jsonb_agg(jsonb_build_object(
             'nickname', case when public.nickname_is_clean(pp.nickname) then pp.nickname end,
             'avatar', pp.avatar,
             'photo', public.profile_photo_for_viewer(os.user_id)
           ) order by os.user_id), '[]'::jsonb)
    from public.friendships f
    join public.online_settings os
      on os.user_id = case when f.requester_id = v_uid then f.addressee_id else f.requester_id end
     and os.online_enabled and os.show_studying and coalesce(os.notice_version, 0) >= v_min_notice
     and os.studying_until > now()
    left join public.public_profiles pp on pp.user_id = os.user_id
    where f.status = 'accepted' and v_uid in (f.requester_id, f.addressee_id)
  ));
end;
$$;

-- ---------------------------------------------------------------------
-- 13.3 Meta de la semana de una clase o grupo
--   Meta automática: 3 tareas completadas por participante en la semana (lunes a domingo, hora de Ciudad de
--   México). De cada participante cuentan hasta 3, así nadie «llena» la meta solo. Solo se devuelven totales
--   (nunca nombres ni de quién es cada tarea), solo cuentan miembros con el modo online activo y el aviso versión 7,
--   y solo se muestra si son 3 o más.
-- ---------------------------------------------------------------------
create or replace function public.class_weekly_goal(p_group_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_min_notice constant integer := 7;
  v_per_person constant integer := 3;
  v_min_people constant integer := 3;
  v_tz constant text := 'America/Mexico_City';
  v_uid uuid := auth.uid();
  v_monday date := (now() at time zone v_tz)::date - (extract(isodow from (now() at time zone v_tz)::date)::integer - 1);
  v_from timestamptz;
  v_to timestamptz;
  v_people integer;
  v_done integer;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.online_settings where user_id = v_uid and online_enabled) then
    return jsonb_build_object('ok', false, 'reason', 'online_off');
  end if;
  if not exists (select 1 from public.group_members where group_id = p_group_id and user_id = v_uid and status = 'active') then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if not exists (select 1 from public.online_settings where user_id = v_uid and coalesce(notice_version, 0) >= v_min_notice) then
    return jsonb_build_object('ok', true, 'available', false);
  end if;

  v_from := v_monday::timestamp at time zone v_tz;
  v_to := (v_monday + 7)::timestamp at time zone v_tz;

  with members as (
    select m.user_id
    from public.group_members m
    join public.online_settings os on os.user_id = m.user_id and os.online_enabled and coalesce(os.notice_version, 0) >= v_min_notice
    where m.group_id = p_group_id and m.status = 'active'
  ), per_person as (
    select mm.user_id, least(count(t.id), v_per_person)::integer as n
    from members mm
    left join public.tasks t
      on t.user_id = mm.user_id and t.status = 'completed' and t.completed_at >= v_from and t.completed_at < v_to
    group by mm.user_id
  )
  select count(*)::integer, coalesce(sum(n), 0)::integer into v_people, v_done from per_person;

  if v_people < v_min_people then
    return jsonb_build_object('ok', true, 'available', false);
  end if;
  return jsonb_build_object('ok', true, 'available', true, 'people', v_people, 'per_person', v_per_person,
                            'goal', v_people * v_per_person, 'done', v_done, 'week_start', v_monday);
end;
$$;

-- ---------------------------------------------------------------------
-- 13.4 «Mi semana»
--   Corre con tus permisos (RLS), así que solo ve tus datos. Devuelve la semana actual (lunes a domingo, hora de
--   Ciudad de México): minutos de enfoque y tareas completadas por día, la materia con más estudio y los días con
--   estudio de los últimos 6 meses (la app saca de ahí la racha semanal).
-- ---------------------------------------------------------------------
create or replace function public.week_summary()
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_tz constant text := 'America/Mexico_City';
  v_uid uuid := auth.uid();
  v_today date := (now() at time zone v_tz)::date;
  v_monday date := (now() at time zone v_tz)::date - (extract(isodow from (now() at time zone v_tz)::date)::integer - 1);
  v_from timestamptz;
  v_to timestamptz;
  v_days jsonb;
  v_top jsonb;
  v_active jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  v_from := v_monday::timestamp at time zone v_tz;
  v_to := (v_monday + 7)::timestamp at time zone v_tz;

  select jsonb_agg(jsonb_build_object('day', d.day, 'focus_min', coalesce(f.m, 0), 'tasks_done', coalesce(t.n, 0)) order by d.day)
  into v_days
  from (select (v_monday + g)::date as day from generate_series(0, 6) g) d
  left join (
    select (coalesce(finished_at, started_at) at time zone v_tz)::date as day, sum(duration_min)::integer as m
    from public.pomodoro_sessions
    where user_id = v_uid and kind = 'focus' and coalesce(finished_at, started_at) >= v_from and coalesce(finished_at, started_at) < v_to
    group by 1
  ) f on f.day = d.day
  left join (
    select (completed_at at time zone v_tz)::date as day, count(*)::integer as n
    from public.tasks
    where user_id = v_uid and status = 'completed' and completed_at >= v_from and completed_at < v_to
    group by 1
  ) t on t.day = d.day;

  with done as (
    select subject_id, count(*)::integer as n
    from public.tasks
    where user_id = v_uid and subject_id is not null and status = 'completed' and completed_at >= v_from and completed_at < v_to
    group by subject_id
  ), focus as (
    select t.subject_id, sum(p.duration_min)::integer as m
    from public.pomodoro_sessions p
    join public.tasks t on t.id = p.task_id and t.user_id = p.user_id
    where p.user_id = v_uid and p.kind = 'focus' and t.subject_id is not null
      and coalesce(p.finished_at, p.started_at) >= v_from and coalesce(p.finished_at, p.started_at) < v_to
    group by t.subject_id
  ), joined as (
    select coalesce(d.subject_id, f.subject_id) as subject_id, coalesce(d.n, 0) as n, coalesce(f.m, 0) as m
    from done d full join focus f on f.subject_id = d.subject_id
  )
  select jsonb_build_object('name', s.name, 'focus_min', j.m, 'tasks_done', j.n)
  into v_top
  from joined j
  join public.subjects s on s.id = j.subject_id and s.user_id = v_uid
  order by j.m desc, j.n desc, s.name
  limit 1;

  select coalesce(jsonb_agg(day order by day), '[]'::jsonb) into v_active
  from public.activity_days where user_id = v_uid and day >= v_today - 182;

  return jsonb_build_object('week_start', v_monday, 'days', v_days, 'top_subject', v_top, 'active_days', v_active);
end;
$$;

revoke all on function public.set_show_studying(boolean) from public, anon, authenticated;
revoke all on function public.set_studying(integer) from public, anon, authenticated;
revoke all on function public.friends_studying() from public, anon, authenticated;
revoke all on function public.class_weekly_goal(uuid) from public, anon, authenticated;
revoke all on function public.week_summary() from public, anon, authenticated;
grant execute on function public.set_show_studying(boolean) to authenticated;
grant execute on function public.set_studying(integer) to authenticated;
grant execute on function public.friends_studying() to authenticated;
grant execute on function public.class_weekly_goal(uuid) to authenticated;
grant execute on function public.week_summary() to authenticated;

-- ---------------------------------------------------------------------
-- Verificación: todas las filas deben decir true
-- ---------------------------------------------------------------------
select n, comprobacion, ok from (
  select 1 as n, 'activity_days existe y tiene RLS' as comprobacion,
         exists (select 1 from pg_tables where schemaname = 'public' and tablename = 'activity_days' and rowsecurity) as ok
  union all
  select 2, 'La app puede leer activity_days pero no escribirla (GRANT select solamente)',
         has_table_privilege('authenticated', 'public.activity_days', 'select')
         and not has_table_privilege('authenticated', 'public.activity_days', 'insert')
         and not has_table_privilege('authenticated', 'public.activity_days', 'update')
         and not has_table_privilege('authenticated', 'public.activity_days', 'delete')
         and not has_table_privilege('anon', 'public.activity_days', 'select')
  union all
  select 3, 'Los 5 disparadores de días de estudio existen',
         (select count(*) from pg_trigger where not tgisinternal and tgname in ('tasks_activity_insert', 'tasks_activity_update', 'pomodoro_sessions_activity', 'recall_cards_activity', 'quiz_results_activity')) = 5
  union all
  select 4, 'online_settings tiene show_studying (apagada por omisión) y studying_until',
         (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'online_settings' and column_name in ('show_studying', 'studying_until')) = 2
         and (select column_default from information_schema.columns where table_schema = 'public' and table_name = 'online_settings' and column_name = 'show_studying') = 'false'
  union all
  select 5, 'Las funciones nuevas existen, usan search_path vacío, anon no las ejecuta y la app sí',
         (select count(*) from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
           where ns.nspname = 'public' and p.proconfig[1] = 'search_path=""'
             and p.proname in ('set_show_studying', 'set_studying', 'friends_studying', 'class_weekly_goal', 'week_summary')
             and not has_function_privilege('anon', p.oid, 'execute') and has_function_privilege('authenticated', p.oid, 'execute')) = 5
  union all
  select 6, 'El ayudante interno mark_activity_day no lo puede ejecutar la app',
         not has_function_privilege('authenticated', 'public.mark_activity_day()', 'execute') and not has_function_privilege('anon', 'public.mark_activity_day()', 'execute')
  union all
  select 7, 'online_state ya devuelve show_studying',
         position('show_studying' in pg_get_functiondef('public.online_state()'::regprocedure)) > 0
  union all
  select 8, 'Las 4 funciones de «estudiando ahora» y de la meta piden el aviso versión 7',
         (select count(*) from pg_proc where pronamespace = 'public'::regnamespace
            and proname in ('set_show_studying', 'set_studying', 'friends_studying', 'class_weekly_goal')
            and position('v_min_notice constant integer := 7' in pg_get_functiondef(oid)) > 0) = 4
  union all
  select 9, 'Cada tarea completada, bloque de enfoque y tarjeta repasada de antes ya tiene su día de estudio',
         not exists (select 1 from public.tasks t where t.status = 'completed' and t.completed_at is not null
                       and not exists (select 1 from public.activity_days a where a.user_id = t.user_id and a.day = (t.completed_at at time zone 'America/Mexico_City')::date))
         and not exists (select 1 from public.pomodoro_sessions s where s.kind = 'focus'
                       and not exists (select 1 from public.activity_days a where a.user_id = s.user_id and a.day = (coalesce(s.finished_at, s.started_at) at time zone 'America/Mexico_City')::date))
         and not exists (select 1 from public.recall_cards c where c.last_reviewed_at is not null
                       and not exists (select 1 from public.activity_days a where a.user_id = c.user_id and a.day = (c.last_reviewed_at at time zone 'America/Mexico_City')::date))
) v order by n;
