-- Fase 8: ranking mensual entre amigos.
-- Solo AGREGA una columna opcional (online_settings.show_in_rankings, con valor predeterminado) y 2
-- funciones nuevas, y vuelve a definir online_state (ahora incluye show_in_rankings). No modifica ni
-- borra ningún dato existente. Nadie aparece en el ranking hasta que acepte el aviso de privacidad
-- versión 3 dentro de la app.
-- Es seguro correrlo más de una vez (ADD COLUMN IF NOT EXISTS / CREATE OR REPLACE).
-- REQUISITO: las migraciones de las fases 6 y 7 (amigos online, invitaciones y grupos) ya deben estar aplicadas.
-- Córrelo ANTES de publicar el código de la fase 8.
-- Supabase puede mostrar un aviso de «destructive operations» por los REVOKE: es normal, solo
-- quitan y vuelven a dar permisos de las funciones de este archivo.

-- ---------------------------------------------------------------------
-- Ranking mensual entre amigos
-- ---------------------------------------------------------------------
-- Siguen las mismas reglas que el resto del modo online: las tablas no se leen ni se escriben
-- directamente, todo pasa por funciones SECURITY DEFINER que usan auth.uid(), tienen search_path
-- vacío y solo se ejecutan con una sesión iniciada; los fallos esperados devuelven
-- { ok: false, reason } en lugar de lanzar una excepción.
--
-- Qué se muestra: en el ranking, tus amigos ven tu apodo, avatar, nombre de rango y CUÁNTAS tareas
-- completaste en el mes. Es lo único nuevo (hasta ahora nadie veía cuántas tareas tenías).
--
-- Quién aparece: solo quien cumple las tres cosas a la vez: tiene el modo online encendido, aceptó
-- el aviso de privacidad versión 3 o posterior (el primero que habla del ranking) y no salió del
-- ranking (show_in_rankings). Quien no cumple no aparece ni ve el ranking de los demás.
--
-- Cómo se cuenta: tareas con status = 'completed' cuya fecha de completado (completed_at) cae en el
-- mes actual de la zona America/Mexico_City (el mes se reinicia el día 1 a las 00:00 de allá).
-- Cada día cuenta como máximo 10 tareas (tope contra inflar el número creando y completando muchas).
-- Los rangos personales NO cambian: siguen contando todas las tareas completadas.
--
-- Es seguro correrlo en una base que ya tiene usuarios: solo agrega una columna con valor
-- predeterminado y funciones nuevas, y vuelve a definir online_state (ahora incluye show_in_rankings).
-- Nadie aparece hasta que acepte el aviso nuevo, así que nada se muestra sin su consentimiento.

alter table public.online_settings
  add column if not exists show_in_rankings boolean not null default true;

-- Estado del modo online (igual que antes, más show_in_rankings).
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
    'show_in_rankings', coalesce(s.show_in_rankings, true)
  );
end;
$$;

-- Sale del ranking (p_visible = false) o vuelve a aparecer (true). Solo con el modo online encendido.
create or replace function public.set_ranking_visibility(p_visible boolean)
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
  if p_visible is null then
    return jsonb_build_object('ok', false, 'reason', 'bad_value');
  end if;
  if not exists (select 1 from public.online_settings where user_id = v_uid and online_enabled) then
    return jsonb_build_object('ok', false, 'reason', 'online_off');
  end if;
  update public.online_settings set show_in_rankings = p_visible, updated_at = now() where user_id = v_uid;
  return jsonb_build_object('ok', true) || public.online_state();
end;
$$;

-- Ranking del mes entre la persona y sus amigos. Devuelve
--   { ok, joined, month: 'AAAA-MM', daily_cap, rows: [{ position, nickname, avatar, rank_id, rank_name, tasks, is_me }] }
-- joined = false (y rows vacío) si quien pregunta no aparece (aviso viejo o salió del ranking): así
-- tampoco ve a los demás. Los empates comparten puesto (1, 2, 2, 4). No se devuelve ningún id de
-- persona. El orden alfabético dentro de un mismo puesto lo da el servidor.
create or replace function public.get_friends_ranking()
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
  v_min_notice constant integer := 3;  -- primera versión del aviso que habla del ranking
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

  with circle as (
    select v_uid as user_id
    union
    select case when f.requester_id = v_uid then f.addressee_id else f.requester_id end
    from public.friendships f
    where f.status = 'accepted' and v_uid in (f.requester_id, f.addressee_id)
  ), shown as (
    select c.user_id
    from circle c
    join public.online_settings os on os.user_id = c.user_id
    where os.online_enabled and os.show_in_rankings and coalesce(os.notice_version, 0) >= v_min_notice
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
revoke all on function public.online_state() from public, anon, authenticated;
revoke all on function public.set_ranking_visibility(boolean) from public, anon, authenticated;
revoke all on function public.get_friends_ranking() from public, anon, authenticated;

grant execute on function public.online_state() to authenticated;
grant execute on function public.set_ranking_visibility(boolean) to authenticated;
grant execute on function public.get_friends_ranking() to authenticated;

-- Verificación: todas las filas deben decir true.
select comprobacion, ok from (
  select 1 as n, 'columna show_in_rankings con valor predeterminado true' as comprobacion,
         exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'online_settings'
                   and column_name = 'show_in_rankings' and column_default = 'true' and is_nullable = 'NO') as ok
  union all
  select 2, 'las 3 funciones existen',
         (select count(*) from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
          where ns.nspname = 'public' and p.proname in ('online_state', 'set_ranking_visibility', 'get_friends_ranking')) = 3
  union all
  select 3, 'anon no puede ejecutar ninguna',
         not has_function_privilege('anon', 'public.online_state()', 'execute')
         and not has_function_privilege('anon', 'public.set_ranking_visibility(boolean)', 'execute')
         and not has_function_privilege('anon', 'public.get_friends_ranking()', 'execute')
  union all
  select 4, 'authenticated puede ejecutar las 3',
         has_function_privilege('authenticated', 'public.online_state()', 'execute')
         and has_function_privilege('authenticated', 'public.set_ranking_visibility(boolean)', 'execute')
         and has_function_privilege('authenticated', 'public.get_friends_ranking()', 'execute')
  union all
  select 5, 'online_state ya devuelve show_in_rankings',
         exists (select 1 from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
                 where ns.nspname = 'public' and p.proname = 'online_state'
                   and pg_get_functiondef(p.oid) like '%show_in_rankings%')
) comprobaciones
order by n;
