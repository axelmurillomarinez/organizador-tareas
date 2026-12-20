-- Fase 6: amigos online y privacidad.
-- Solo AGREGA tablas y funciones nuevas, y una restricción de apodos marcada NOT VALID (no revisa los
-- apodos que ya existen); no modifica ni borra ningún dato.
-- Es seguro correrlo más de una vez (IF NOT EXISTS / CREATE OR REPLACE).
-- Córrelo ANTES de publicar el código de la fase 6.
-- Supabase puede mostrar un aviso de «destructive operations» por los REVOKE: es normal, solo
-- quitan permisos de las funciones y tablas NUEVAS a anon.

-- ---------------------------------------------------------------------
-- Amigos online (modo online opcional, apagado por defecto)
-- ---------------------------------------------------------------------
-- Lo que un amigo puede ver de otra persona: apodo, avatar y nombre de rango. Nunca el correo,
-- display_name, tareas, notas ni tarjetas.
--
-- Nadie lee ni escribe estas tablas directamente: no tienen políticas ni permisos (RLS activado y
-- sin acceso para anon ni authenticated). Todo pasa por las funciones de más abajo, que son
-- SECURITY DEFINER (corren con los permisos del dueño de la función, sin clave secret), siempre
-- usan auth.uid() (la persona de la sesión), tienen search_path vacío y solo se pueden ejecutar con
-- una sesión iniciada. public_profiles NO cambia: sigue visible solo para su dueño.
--
-- Convención de las funciones: devuelven jsonb { ok: true, ... } o { ok: false, reason: '...' }.
-- Los fallos esperados NO lanzan excepción: una excepción deshace toda la transacción y se
-- perdería el registro de intentos fallidos con el que se limitan los códigos adivinados.
--
-- Los apodos que ya existían y no pasan el filtro de apodos (más abajo) no se borran ni se cambian,
-- pero estas funciones los muestran como «sin apodo» a los demás.
--
-- Es seguro correrlo en una base que ya tiene usuarios: solo crea tablas y funciones nuevas.

-- Ajustes privados del modo online.
--   online_enabled   = quien lo apaga deja de verse para sus amigos; las amistades se conservan.
--   age_declared     = edad mínima que la persona declaró tener (hoy 13). No es la edad real.
--   notice_version   = versión del aviso de privacidad que aceptó (client/js/privacyNotice.js).
--   friend_code      = código para que otra persona le envíe una solicitud (8 caracteres de
--                      ABCDEFGHJKLMNPQRSTUVWXYZ23456789, sin letras que se confunden).
create table if not exists public.online_settings (
  user_id          uuid primary key references public.profiles (id) on delete cascade,
  online_enabled   boolean not null default false,
  age_declared     smallint check (age_declared between 1 and 99),
  age_confirmed_at timestamptz,
  notice_version   smallint check (notice_version >= 1),
  friend_code      text unique check (friend_code ~ '^[A-HJ-NP-Z2-9]{8}$'),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

-- Solicitudes (pending) y amistades (accepted). Rechazar o cancelar una solicitud la borra.
-- Solo puede haber una fila por pareja de personas, sin importar quién envió la solicitud.
create table if not exists public.friendships (
  id           uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles (id) on delete cascade,
  addressee_id uuid not null references public.profiles (id) on delete cascade,
  status       text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at   timestamptz not null default now(),
  responded_at timestamptz,
  check (requester_id <> addressee_id)
);

create unique index if not exists friendships_pair_idx
  on public.friendships (least(requester_id, addressee_id), greatest(requester_id, addressee_id));
create index if not exists friendships_requester_idx on public.friendships (requester_id);
create index if not exists friendships_addressee_idx on public.friendships (addressee_id);

-- Personas bloqueadas por alguien. Quien bloquea no recibe solicitudes de esa persona y la
-- amistad se borra. La otra persona no se entera: para ella el código simplemente no funciona.
create table if not exists public.user_blocks (
  id         uuid primary key default gen_random_uuid(),
  blocker_id uuid not null references public.profiles (id) on delete cascade,
  blocked_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  check (blocker_id <> blocked_id),
  unique (blocker_id, blocked_id)
);

-- Códigos de amigo equivocados (para limitar los intentos por hora).
create table if not exists public.friend_code_attempts (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references public.profiles (id) on delete cascade,
  attempted_at timestamptz not null default now()
);

create index if not exists friend_code_attempts_user_idx on public.friend_code_attempts (user_id, attempted_at);

alter table public.online_settings      enable row level security;
alter table public.friendships          enable row level security;
alter table public.user_blocks          enable row level security;
alter table public.friend_code_attempts enable row level security;

-- Sin políticas y sin permisos: ni siquiera el dueño de la fila las toca directamente.
revoke all on table public.online_settings, public.friendships, public.user_blocks, public.friend_code_attempts
  from anon, authenticated;

-- Código de amigo nuevo (uso interno: no se puede ejecutar desde la app). 40 bits aleatorios del
-- generador seguro de PostgreSQL, cinco bits por carácter.
create or replace function public.new_friend_code()
returns text
language plpgsql
set search_path = ''
as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  bits bit(40) := ('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10))::bit(40);
  code text := '';
  i integer;
begin
  for i in 0..7 loop
    code := code || substr(alphabet, (substring(bits from i * 5 + 1 for 5)::bit(5))::integer + 1, 1);
  end loop;
  return code;
end;
$$;

-- Estado del modo online de la persona que pregunta. El código solo se devuelve con el modo activo.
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
    'friend_code', case when coalesce(s.online_enabled, false) then s.friend_code end
  );
end;
$$;

-- Activa el modo online. Exige declarar al menos 13 años y haber leído el aviso de privacidad.
create or replace function public.enable_online(p_age_declared integer, p_notice_version integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_code text;
  v_tries integer := 0;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_age_declared is null or p_age_declared < 13 then
    return jsonb_build_object('ok', false, 'reason', 'age_required');
  end if;
  if p_notice_version is null or p_notice_version < 1 then
    return jsonb_build_object('ok', false, 'reason', 'notice_required');
  end if;

  insert into public.online_settings (user_id, online_enabled, age_declared, age_confirmed_at, notice_version)
  values (v_uid, true, least(p_age_declared, 99), now(), p_notice_version)
  on conflict (user_id) do update
    set online_enabled = true,
        age_declared = excluded.age_declared,
        age_confirmed_at = excluded.age_confirmed_at,
        notice_version = excluded.notice_version,
        updated_at = now();

  select friend_code into v_code from public.online_settings where user_id = v_uid;
  while v_code is null and v_tries < 10 loop
    v_tries := v_tries + 1;
    begin
      update public.online_settings set friend_code = public.new_friend_code()
      where user_id = v_uid
      returning friend_code into v_code;
    exception when unique_violation then
      v_code := null;
    end;
  end loop;
  if v_code is null then
    return jsonb_build_object('ok', false, 'reason', 'code_unavailable');
  end if;

  return jsonb_build_object('ok', true) || public.online_state();
end;
$$;

-- Apaga el modo online: la persona deja de verse y de poder recibir solicitudes. Sus amistades,
-- solicitudes y bloqueos se conservan y vuelven a funcionar al activarlo otra vez.
create or replace function public.disable_online()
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
  update public.online_settings set online_enabled = false, updated_at = now() where user_id = v_uid;
  return jsonb_build_object('ok', true) || public.online_state();
end;
$$;

-- Cambia el código de amigo. El anterior deja de funcionar; las amistades no cambian.
create or replace function public.regenerate_friend_code()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_code text;
  v_tries integer := 0;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.online_settings where user_id = v_uid and online_enabled) then
    return jsonb_build_object('ok', false, 'reason', 'online_off');
  end if;
  while v_code is null and v_tries < 10 loop
    v_tries := v_tries + 1;
    begin
      update public.online_settings set friend_code = public.new_friend_code(), updated_at = now()
      where user_id = v_uid
      returning friend_code into v_code;
    exception when unique_violation then
      v_code := null;
    end;
  end loop;
  if v_code is null then
    return jsonb_build_object('ok', false, 'reason', 'code_unavailable');
  end if;
  return jsonb_build_object('ok', true) || public.online_state();
end;
$$;

-- Envía una solicitud de amistad a quien tenga ese código.
-- Límites: 10 códigos equivocados por hora, 20 solicitudes enviadas pendientes, 50 amigos y 50
-- solicitudes recibidas pendientes por persona. Un código que no existe, que está apagado o que
-- pertenece a alguien que te bloqueó responde igual (bad_code), para no revelar nada.
create or replace function public.send_friend_request(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_max_attempts constant integer := 10;
  c_max_pending  constant integer := 20;
  c_max_incoming constant integer := 50;
  c_max_friends  constant integer := 50;
  v_uid uuid := auth.uid();
  v_code text;
  v_target uuid;
  v_f public.friendships%rowtype;
  v_id uuid;
  v_nick text;
  v_avatar text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.online_settings where user_id = v_uid and online_enabled) then
    return jsonb_build_object('ok', false, 'reason', 'online_off');
  end if;

  delete from public.friend_code_attempts
  where user_id = v_uid and attempted_at < now() - interval '1 hour';
  if (select count(*) from public.friend_code_attempts where user_id = v_uid) >= c_max_attempts then
    return jsonb_build_object('ok', false, 'reason', 'too_many_attempts');
  end if;

  v_code := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  select user_id into v_target from public.online_settings where friend_code = v_code and online_enabled;

  if v_target = v_uid then
    return jsonb_build_object('ok', false, 'reason', 'own_code');
  end if;
  if v_target is null
     or exists (select 1 from public.user_blocks where blocker_id = v_target and blocked_id = v_uid) then
    insert into public.friend_code_attempts (user_id) values (v_uid);
    return jsonb_build_object('ok', false, 'reason', 'bad_code');
  end if;
  if exists (select 1 from public.user_blocks where blocker_id = v_uid and blocked_id = v_target) then
    return jsonb_build_object('ok', false, 'reason', 'blocked_by_me');
  end if;

  select * into v_f from public.friendships
  where least(requester_id, addressee_id) = least(v_uid, v_target)
    and greatest(requester_id, addressee_id) = greatest(v_uid, v_target);
  if found then
    return jsonb_build_object('ok', false, 'reason',
      case when v_f.status = 'accepted' then 'already_friends'
           when v_f.requester_id = v_uid then 'already_sent'
           else 'already_requested_you' end);
  end if;

  if (select count(*) from public.friendships where requester_id = v_uid and status = 'pending') >= c_max_pending then
    return jsonb_build_object('ok', false, 'reason', 'too_many_pending');
  end if;
  if (select count(*) from public.friendships
      where status = 'accepted' and v_uid in (requester_id, addressee_id)) >= c_max_friends then
    return jsonb_build_object('ok', false, 'reason', 'friend_limit');
  end if;
  if (select count(*) from public.friendships where addressee_id = v_target and status = 'pending') >= c_max_incoming
     or (select count(*) from public.friendships
         where status = 'accepted' and v_target in (requester_id, addressee_id)) >= c_max_friends then
    return jsonb_build_object('ok', false, 'reason', 'unavailable');
  end if;

  begin
    insert into public.friendships (requester_id, addressee_id) values (v_uid, v_target) returning id into v_id;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'reason', 'already_sent');
  end;

  select case when public.nickname_is_clean(nickname) then nickname end, avatar
  into v_nick, v_avatar
  from public.public_profiles where user_id = v_target;
  return jsonb_build_object('ok', true, 'id', v_id, 'nickname', v_nick, 'avatar', v_avatar);
end;
$$;

-- Solicitudes pendientes de la persona: las que recibió (incoming) y las que envió (outgoing).
-- Solo salen las de personas con el modo online activo.
create or replace function public.list_friend_requests()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_in jsonb;
  v_out jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.online_settings where user_id = v_uid and online_enabled) then
    return jsonb_build_object('incoming', '[]'::jsonb, 'outgoing', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', f.id, 'nickname', case when public.nickname_is_clean(pp.nickname) then pp.nickname end,
           'avatar', pp.avatar, 'created_at', f.created_at
         ) order by f.created_at desc), '[]'::jsonb)
  into v_in
  from public.friendships f
  join public.online_settings os on os.user_id = f.requester_id and os.online_enabled
  left join public.public_profiles pp on pp.user_id = f.requester_id
  where f.status = 'pending' and f.addressee_id = v_uid;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', f.id, 'nickname', case when public.nickname_is_clean(pp.nickname) then pp.nickname end,
           'avatar', pp.avatar, 'created_at', f.created_at
         ) order by f.created_at desc), '[]'::jsonb)
  into v_out
  from public.friendships f
  join public.online_settings os on os.user_id = f.addressee_id and os.online_enabled
  left join public.public_profiles pp on pp.user_id = f.addressee_id
  where f.status = 'pending' and f.requester_id = v_uid;

  return jsonb_build_object('incoming', v_in, 'outgoing', v_out);
end;
$$;

-- Acepta una solicitud que la persona recibió.
create or replace function public.accept_friend_request(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_max_friends constant integer := 50;
  v_uid uuid := auth.uid();
  v_f public.friendships%rowtype;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.online_settings where user_id = v_uid and online_enabled) then
    return jsonb_build_object('ok', false, 'reason', 'online_off');
  end if;

  select f.* into v_f
  from public.friendships f
  join public.online_settings os on os.user_id = f.requester_id and os.online_enabled
  where f.id = p_id and f.addressee_id = v_uid and f.status = 'pending';
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  if (select count(*) from public.friendships
      where status = 'accepted' and v_uid in (requester_id, addressee_id)) >= c_max_friends then
    return jsonb_build_object('ok', false, 'reason', 'friend_limit');
  end if;
  if (select count(*) from public.friendships
      where status = 'accepted' and v_f.requester_id in (requester_id, addressee_id)) >= c_max_friends then
    return jsonb_build_object('ok', false, 'reason', 'unavailable');
  end if;

  update public.friendships set status = 'accepted', responded_at = now() where id = v_f.id;
  return jsonb_build_object('ok', true);
end;
$$;

-- Borra una fila de amistad en la que participa la persona: sirve para quitar un amigo, rechazar
-- una solicitud recibida o cancelar una enviada.
create or replace function public.remove_friendship(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_deleted integer;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  delete from public.friendships where id = p_id and v_uid in (requester_id, addressee_id);
  get diagnostics v_deleted = row_count;
  if v_deleted = 0 then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Amigos de la persona: apodo, avatar y nombre de rango (nunca la cantidad de tareas).
-- Solo salen los amigos con el modo online activo. Van en el orden en que se hicieron amigos:
-- el orden alfabético lo da el servidor, porque el de la base depende de su configuración regional.
create or replace function public.list_friends()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_list jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.online_settings where user_id = v_uid and online_enabled) then
    return '[]'::jsonb;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', f.id, 'nickname', case when public.nickname_is_clean(pp.nickname) then pp.nickname end,
           'avatar', pp.avatar, 'rank_id', r.id, 'rank_name', r.name
         ) order by f.created_at, f.id), '[]'::jsonb)
  into v_list
  from public.friendships f
  join public.online_settings os
    on os.user_id = case when f.requester_id = v_uid then f.addressee_id else f.requester_id end
   and os.online_enabled
  left join public.public_profiles pp on pp.user_id = os.user_id
  left join lateral (
    select rk.id, rk.name
    from public.ranks rk
    where rk.min_tasks <= (
      select count(*) from public.tasks t where t.user_id = os.user_id and t.status = 'completed'
    )
    order by rk.min_tasks desc
    limit 1
  ) r on true
  where f.status = 'accepted' and v_uid in (f.requester_id, f.addressee_id);

  return v_list;
end;
$$;

-- Bloquea a la persona de una fila de amistad (solicitud o amigo): la fila se borra y esa persona
-- ya no puede enviarle solicitudes.
create or replace function public.block_user(p_friendship_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_f public.friendships%rowtype;
  v_other uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  select * into v_f from public.friendships
  where id = p_friendship_id and v_uid in (requester_id, addressee_id);
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  v_other := case when v_f.requester_id = v_uid then v_f.addressee_id else v_f.requester_id end;

  insert into public.user_blocks (blocker_id, blocked_id) values (v_uid, v_other)
  on conflict (blocker_id, blocked_id) do nothing;
  delete from public.friendships where id = v_f.id;
  return jsonb_build_object('ok', true);
end;
$$;

-- Personas bloqueadas por quien pregunta. Si la otra persona apagó su modo online solo sale la fila,
-- sin apodo ni avatar.
create or replace function public.list_blocks()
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
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', b.id,
             'nickname', case when os.online_enabled and public.nickname_is_clean(pp.nickname) then pp.nickname end,
             'avatar', case when os.online_enabled then pp.avatar end,
             'created_at', b.created_at
           ) order by b.created_at desc), '[]'::jsonb)
    from public.user_blocks b
    left join public.online_settings os on os.user_id = b.blocked_id
    left join public.public_profiles pp on pp.user_id = b.blocked_id
    where b.blocker_id = v_uid
  );
end;
$$;

create or replace function public.unblock_user(p_block_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_deleted integer;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  delete from public.user_blocks where id = p_block_id and blocker_id = v_uid;
  get diagnostics v_deleted = row_count;
  if v_deleted = 0 then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Borra la cuenta de quien la llama y, en cascada, todos sus datos: perfil, apodo, tareas, notas,
-- tarjetas, sesiones de Pomodoro, ajustes online, amistades y bloqueos. No se puede deshacer.
-- Solo borra a la persona de la sesión (auth.uid()); no recibe ningún identificador.
create or replace function public.delete_my_account()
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
  delete from auth.users where id = v_uid;
  return jsonb_build_object('ok', true);
end;
$$;

-- Permisos de las funciones. En Supabase las funciones nuevas quedan ejecutables por anon y por
-- cualquiera (PUBLIC) de forma predeterminada: aquí se quita todo y se da solo a authenticated.
revoke all on function public.new_friend_code() from public, anon, authenticated;
revoke all on function public.online_state() from public, anon, authenticated;
revoke all on function public.enable_online(integer, integer) from public, anon, authenticated;
revoke all on function public.disable_online() from public, anon, authenticated;
revoke all on function public.regenerate_friend_code() from public, anon, authenticated;
revoke all on function public.send_friend_request(text) from public, anon, authenticated;
revoke all on function public.list_friend_requests() from public, anon, authenticated;
revoke all on function public.accept_friend_request(uuid) from public, anon, authenticated;
revoke all on function public.remove_friendship(uuid) from public, anon, authenticated;
revoke all on function public.list_friends() from public, anon, authenticated;
revoke all on function public.block_user(uuid) from public, anon, authenticated;
revoke all on function public.list_blocks() from public, anon, authenticated;
revoke all on function public.unblock_user(uuid) from public, anon, authenticated;
revoke all on function public.delete_my_account() from public, anon, authenticated;

grant execute on function public.online_state() to authenticated;
grant execute on function public.enable_online(integer, integer) to authenticated;
grant execute on function public.disable_online() to authenticated;
grant execute on function public.regenerate_friend_code() to authenticated;
grant execute on function public.send_friend_request(text) to authenticated;
grant execute on function public.list_friend_requests() to authenticated;
grant execute on function public.accept_friend_request(uuid) to authenticated;
grant execute on function public.remove_friendship(uuid) to authenticated;
grant execute on function public.list_friends() to authenticated;
grant execute on function public.block_user(uuid) to authenticated;
grant execute on function public.list_blocks() to authenticated;
grant execute on function public.unblock_user(uuid) to authenticated;
grant execute on function public.delete_my_account() to authenticated;

-- ---------------------------------------------------------------------
-- Filtro básico de apodos ofensivos
-- ---------------------------------------------------------------------
-- La lista y el método son los mismos que en server/src/utils/nicknameFilter.js (hay una prueba que
-- comprueba que coincidan). Para cambiar la lista: edítala aquí y en esos archivos y vuelve a
-- ejecutar este «create or replace function»; la restricción de abajo usa la versión nueva sola.
create or replace function public.nickname_is_clean(p_nickname text)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select not exists (
    select 1
    from (
      select translate(
        p_nickname,
        'ABCDEFGHIJKLMNOPQRSTUVWXYZÀÁÂÃÄÅÇÈÉÊËÌÍÎÏÑÒÓÔÕÖÙÚÛÜÝàáâãäåçèéêëìíîïñòóôõöùúûüýÿ@$013457',
        'abcdefghijklmnopqrstuvwxyzaaaaaaceeeeiiiinooooouuuuyaaaaaaceeeeiiiinooooouuuuyyasoieast'
      ) as folded
    ) s
    cross join unnest(array[
      'cabron', 'cabrona', 'cabrones', 'chinga', 'chingada', 'chingadera', 'chingado', 'chingar',
      'chingatumadre', 'cojones', 'culera', 'culero', 'culeros', 'culo', 'culos', 'estupida',
      'estupido', 'hdp', 'hijueputa', 'idiota', 'imbecil', 'joto', 'jotos', 'mamada', 'mamadas',
      'mamon', 'mamona', 'marica', 'maricon', 'maricones', 'mierda', 'mierdas', 'mongolo',
      'pendeja', 'pendejada', 'pendejas', 'pendejo', 'pendejos', 'puta', 'putamadre', 'putas',
      'putita', 'putito', 'puto', 'putos', 'retrasada', 'retrasado', 'verga', 'vergas', 'zorra',
      'asshole', 'bastard', 'bitch', 'bitches', 'cunt', 'faggot', 'fuck', 'fucker', 'fucking',
      'nazi', 'nigga', 'nigger', 'porn', 'porno', 'pussy', 'retard', 'shit', 'slut', 'whore'
    ]) as bad(word)
    where bad.word = regexp_replace(s.folded, '[^a-z]', '', 'g')
       or bad.word = any (regexp_split_to_array(s.folded, '[^a-z]+'))
  );
$$;

-- La restricción de abajo la evalúa quien guarda el perfil, así que authenticated necesita ejecutarla.
revoke all on function public.nickname_is_clean(text) from public, anon, authenticated;
grant execute on function public.nickname_is_clean(text) to authenticated;

-- NOT VALID: no revisa los apodos que ya existen (no se toca ningún dato), solo los que se guarden
-- o cambien desde ahora. Quien ya tenga un apodo que no pasa el filtro deberá cambiarlo la próxima
-- vez que guarde su perfil.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'public_profiles_nickname_clean_check' and conrelid = 'public.public_profiles'::regclass
  ) then
    alter table public.public_profiles
      add constraint public_profiles_nickname_clean_check
      check (nickname is null or public.nickname_is_clean(nickname)) not valid;
  end if;
end;
$$;

-- Verificación: todas las filas deben decir true.
select comprobacion, ok from (
  select 1 as n, '4 tablas nuevas con seguridad por filas (RLS)' as comprobacion,
         (select count(*) from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
          where ns.nspname = 'public' and c.relrowsecurity
            and c.relname in ('online_settings', 'friendships', 'user_blocks', 'friend_code_attempts')) = 4 as ok
  union all
  select 2, 'anon y authenticated sin acceso directo a esas tablas',
         not exists (select 1 from information_schema.role_table_grants
                     where table_schema = 'public'
                       and table_name in ('online_settings', 'friendships', 'user_blocks', 'friend_code_attempts')
                       and grantee in ('anon', 'authenticated'))
  union all
  select 3, '15 funciones nuevas',
         (select count(*) from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
          where ns.nspname = 'public' and p.proname in (
            'new_friend_code', 'online_state', 'enable_online', 'disable_online', 'regenerate_friend_code',
            'send_friend_request', 'list_friend_requests', 'accept_friend_request', 'remove_friendship',
            'list_friends', 'block_user', 'list_blocks', 'unblock_user', 'delete_my_account',
            'nickname_is_clean')) = 15
  union all
  select 4, 'anon no puede ejecutar ninguna',
         not exists (select 1 from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
                     where ns.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')
                       and p.proname in (
            'new_friend_code', 'online_state', 'enable_online', 'disable_online', 'regenerate_friend_code',
            'send_friend_request', 'list_friend_requests', 'accept_friend_request', 'remove_friendship',
            'list_friends', 'block_user', 'list_blocks', 'unblock_user', 'delete_my_account',
            'nickname_is_clean'))
  union all
  select 5, 'authenticated puede ejecutar 14 (todas menos new_friend_code)',
         (select count(*) from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
          where ns.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute')
            and p.proname in (
            'online_state', 'enable_online', 'disable_online', 'regenerate_friend_code',
            'send_friend_request', 'list_friend_requests', 'accept_friend_request', 'remove_friendship',
            'list_friends', 'block_user', 'list_blocks', 'unblock_user', 'delete_my_account',
            'nickname_is_clean')) = 14
  union all
  select 6, 'authenticated NO puede ejecutar new_friend_code',
         not has_function_privilege('authenticated', 'public.new_friend_code()', 'execute')
  union all
  select 7, 'filtro de apodos activo',
         exists (select 1 from pg_constraint where conname = 'public_profiles_nickname_clean_check')
) comprobaciones
order by n;
