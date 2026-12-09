-- ---------------------------------------------------------------------
-- Grupos: borrar, renombrar y ranking del grupo (fase 9)
-- ---------------------------------------------------------------------
-- Requiere haber ejecutado antes los bloques de las fases 6, 7 y 8. Siguen las mismas reglas que el
-- resto del modo online: las tablas no se leen ni se escriben directamente, todo pasa por funciones
-- SECURITY DEFINER que usan auth.uid(), tienen search_path vacío y solo se ejecutan con una sesión
-- iniciada; los fallos esperados devuelven { ok: false, reason } en lugar de lanzar una excepción.
--
-- Qué agrega:
--   * Borrar un grupo (solo el creador). Los demás miembros reciben un aviso «El grupo X fue
--     borrado» la próxima vez que abren la app (tabla group_notices; el aviso se borra al leerlo).
--   * Renombrar un grupo (solo el creador, una vez cada 24 horas; mismas reglas de nombre que al crear).
--   * Ranking del mes dentro de un grupo: se cuenta igual que el ranking de amigos (tareas completadas
--     en el mes, hasta 10 por día, hora de Ciudad de México). Solo aparece y lo ve quien tiene el
--     modo online encendido, aceptó el aviso de privacidad versión 4 o posterior (el primero que dice
--     que los miembros de tus grupos ven tu número) y no salió del ranking (show_in_rankings: el mismo
--     interruptor que el de amigos). Las personas bloqueadas (por ti o que te bloquearon) no se ven.
--
-- Es seguro correrlo en una base que ya tiene usuarios: solo agrega una columna opcional, una tabla
-- y funciones nuevas, y vuelve a definir list_groups (ahora incluye renamed_at para el creador). Nadie
-- aparece en un ranking de grupo hasta aceptar el aviso nuevo. Se puede correr más de una vez.

alter table public.study_groups
  add column if not exists renamed_at timestamptz;

-- Avisos para los miembros de un grupo que se borró. Guarda una copia del nombre porque el grupo ya
-- no existe. Se borran al leerlos (take_group_notices) o al borrar la cuenta.
create table if not exists public.group_notices (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  kind       text not null default 'group_deleted' check (kind in ('group_deleted')),
  group_name text not null check (char_length(group_name) between 1 and 40),
  created_at timestamptz not null default now()
);

create index if not exists group_notices_user_idx on public.group_notices (user_id);

alter table public.group_notices enable row level security;
revoke all on table public.group_notices from anon, authenticated;

-- Grupos de la persona (igual que antes, más renamed_at solo para el creador, para que la app sepa
-- cuándo puede volver a renombrarlo).
create or replace function public.list_groups()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.online_settings where user_id = v_uid and online_enabled) then
    return '[]'::jsonb;
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', g.id,
             'name', g.name,
             'is_creator', g.creator_id = v_uid,
             'code', case when g.creator_id = v_uid then g.code end,
             'renamed_at', case when g.creator_id = v_uid then g.renamed_at end,
             'member_count', (select count(*)
                              from public.group_members m2
                              join public.online_settings os2 on os2.user_id = m2.user_id and os2.online_enabled
                              where m2.group_id = g.id and m2.status = 'active'),
             'joined_at', me.joined_at
           ) order by me.joined_at, g.id), '[]'::jsonb)
    from public.group_members me
    join public.study_groups g on g.id = me.group_id
    where me.user_id = v_uid and me.status = 'active'
  );
end;
$$;

-- Cambia el nombre del grupo (solo el creador, una vez cada 24 horas).
create or replace function public.rename_group(p_group_id uuid, p_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  v_g public.study_groups%rowtype;
  v_now timestamptz := now();
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.online_settings where user_id = v_uid and online_enabled) then
    return jsonb_build_object('ok', false, 'reason', 'online_off');
  end if;
  select * into v_g from public.study_groups where id = p_group_id and creator_id = v_uid for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if char_length(v_name) < 1 or char_length(v_name) > 40 then
    return jsonb_build_object('ok', false, 'reason', 'bad_name');
  end if;
  if not public.nickname_is_clean(v_name) then
    return jsonb_build_object('ok', false, 'reason', 'name_not_allowed');
  end if;
  if v_name = v_g.name then
    return jsonb_build_object('ok', false, 'reason', 'same_name');
  end if;
  if v_g.renamed_at is not null and v_g.renamed_at > v_now - interval '24 hours' then
    return jsonb_build_object('ok', false, 'reason', 'rename_too_soon',
                              'next_rename_at', v_g.renamed_at + interval '24 hours');
  end if;
  update public.study_groups set name = v_name, renamed_at = v_now where id = p_group_id;
  return jsonb_build_object('ok', true, 'id', p_group_id, 'name', v_name, 'renamed_at', v_now);
end;
$$;

-- Borra el grupo (solo el creador). Antes deja un aviso a cada uno de los demás miembros activos.
-- Las filas de group_members se borran en cascada; los reportes hechos en el grupo se conservan
-- (user_reports.group_id queda en null).
create or replace function public.delete_group(p_group_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_name text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.online_settings where user_id = v_uid and online_enabled) then
    return jsonb_build_object('ok', false, 'reason', 'online_off');
  end if;
  select name into v_name from public.study_groups where id = p_group_id and creator_id = v_uid for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  insert into public.group_notices (user_id, kind, group_name)
  select m.user_id, 'group_deleted', v_name
  from public.group_members m
  where m.group_id = p_group_id and m.status = 'active' and m.user_id <> v_uid;

  delete from public.study_groups where id = p_group_id;
  return jsonb_build_object('ok', true);
end;
$$;

-- Devuelve los avisos pendientes de la persona y los borra (cada aviso se ve una sola vez).
--   { ok, notices: [{ kind, group_name, created_at }] }
create or replace function public.take_group_notices()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_rows jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  with taken as (
    delete from public.group_notices where user_id = v_uid
    returning kind, group_name, created_at
  )
  select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'group_name', group_name, 'created_at', created_at)
                            order by created_at), '[]'::jsonb)
  into v_rows
  from taken;
  return jsonb_build_object('ok', true, 'notices', v_rows);
end;
$$;

-- Ranking del mes dentro de un grupo al que pertenece la persona. Devuelve
--   { ok, joined, month: 'AAAA-MM', daily_cap, rows: [{ position, nickname, avatar, rank_id, rank_name, tasks, is_me }] }
-- Misma forma y misma cuenta que get_friends_ranking. joined = false (y rows vacío) si quien
-- pregunta no aparece (aviso anterior a la versión 4 o salió del ranking). No se devuelve ningún id
-- de persona. Las personas bloqueadas (en cualquier sentido) no salen, tampoco para el creador.
create or replace function public.get_group_ranking(p_group_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_tz constant text := 'America/Mexico_City';
  v_cap constant integer := 10;        -- tareas por día que cuentan al ranking
  v_min_notice constant integer := 4;  -- primera versión del aviso que habla del ranking de grupo
  v_local_start timestamp;
  v_start timestamptz;
  v_end timestamptz;
  v_rows jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.online_settings where user_id = v_uid and online_enabled) then
    return jsonb_build_object('ok', false, 'reason', 'online_off');
  end if;
  if not exists (select 1 from public.group_members
                 where group_id = p_group_id and user_id = v_uid and status = 'active') then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  v_local_start := date_trunc('month', now() at time zone v_tz);
  v_start := v_local_start at time zone v_tz;
  v_end := (v_local_start + interval '1 month') at time zone v_tz;

  if not exists (
    select 1 from public.online_settings
    where user_id = v_uid and online_enabled and show_in_rankings and coalesce(notice_version, 0) >= v_min_notice
  ) then
    return jsonb_build_object('ok', true, 'joined', false, 'month', to_char(v_local_start, 'YYYY-MM'),
                              'daily_cap', v_cap, 'rows', '[]'::jsonb);
  end if;

  with shown as (
    select m.user_id
    from public.group_members m
    join public.online_settings os on os.user_id = m.user_id
    where m.group_id = p_group_id and m.status = 'active'
      and os.online_enabled and os.show_in_rankings and coalesce(os.notice_version, 0) >= v_min_notice
      and (m.user_id = v_uid
           or not exists (select 1 from public.user_blocks b
                          where (b.blocker_id = v_uid and b.blocked_id = m.user_id)
                             or (b.blocker_id = m.user_id and b.blocked_id = v_uid)))
  ), per_day as (
    select t.user_id, (t.completed_at at time zone v_tz)::date as task_day, least(count(*)::integer, v_cap) as n
    from public.tasks t
    join shown s on s.user_id = t.user_id
    where t.status = 'completed' and t.completed_at >= v_start and t.completed_at < v_end
    group by t.user_id, (t.completed_at at time zone v_tz)::date
  ), scored as (
    select s.user_id, coalesce(sum(p.n), 0)::integer as score
    from shown s
    left join per_day p on p.user_id = s.user_id
    group by s.user_id
  ), ranked as (
    select sc.user_id, sc.score, (rank() over (order by sc.score desc))::integer as pos
    from scored sc
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'position', rk.pos,
           'nickname', case when public.nickname_is_clean(pp.nickname) then pp.nickname end,
           'avatar', pp.avatar, 'rank_id', r.id, 'rank_name', r.name,
           'tasks', rk.score, 'is_me', rk.user_id = v_uid
         ) order by rk.pos, (rk.user_id = v_uid) desc, pp.nickname, rk.user_id), '[]'::jsonb)
  into v_rows
  from ranked rk
  left join public.public_profiles pp on pp.user_id = rk.user_id
  left join lateral (
    select rr.id, rr.name
    from public.ranks rr
    where rr.min_tasks <= (
      select count(*) from public.tasks t where t.user_id = rk.user_id and t.status = 'completed'
    )
    order by rr.min_tasks desc
    limit 1
  ) r on true;

  return jsonb_build_object('ok', true, 'joined', true, 'month', to_char(v_local_start, 'YYYY-MM'),
                            'daily_cap', v_cap, 'rows', v_rows);
end;
$$;

-- Permisos: se quita todo y se da solo a authenticated.
revoke all on function public.list_groups() from public, anon, authenticated;
revoke all on function public.rename_group(uuid, text) from public, anon, authenticated;
revoke all on function public.delete_group(uuid) from public, anon, authenticated;
revoke all on function public.take_group_notices() from public, anon, authenticated;
revoke all on function public.get_group_ranking(uuid) from public, anon, authenticated;

grant execute on function public.list_groups() to authenticated;
grant execute on function public.rename_group(uuid, text) to authenticated;
grant execute on function public.delete_group(uuid) to authenticated;
grant execute on function public.take_group_notices() to authenticated;
grant execute on function public.get_group_ranking(uuid) to authenticated;

-- Consulta de verificación (opcional): las 6 filas deben decir true.
-- select 'group_notices' as objeto, to_regclass('public.group_notices') is not null as ok
-- union all select 'renamed_at', exists (select 1 from information_schema.columns
--   where table_schema = 'public' and table_name = 'study_groups' and column_name = 'renamed_at')
-- union all select 'rename_group', to_regprocedure('public.rename_group(uuid,text)') is not null
-- union all select 'delete_group', to_regprocedure('public.delete_group(uuid)') is not null
-- union all select 'take_group_notices', to_regprocedure('public.take_group_notices()') is not null
-- union all select 'get_group_ranking', to_regprocedure('public.get_group_ranking(uuid)') is not null;
