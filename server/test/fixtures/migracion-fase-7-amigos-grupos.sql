-- Fase 7: invitaciones por enlace, reportes y grupos o clases.
-- Solo AGREGA 5 tablas y 16 funciones nuevas y vuelve a definir delete_my_account (para traspasar los
-- grupos de quien borra su cuenta); no modifica ni borra ningún dato existente.
-- Es seguro correrlo más de una vez (IF NOT EXISTS / CREATE OR REPLACE).
-- REQUISITO: la migración de la fase 6 (amigos online) ya debe estar aplicada.
-- Córrelo ANTES de publicar el código de la fase 7.
-- Supabase puede mostrar un aviso de «destructive operations» por los REVOKE: es normal, solo
-- quitan permisos de las tablas y funciones NUEVAS a anon.

-- ---------------------------------------------------------------------
-- Invitaciones por enlace, reportes y grupos o clases
-- ---------------------------------------------------------------------
-- Siguen las mismas reglas que «Amigos online»: nadie lee ni escribe estas tablas directamente
-- (RLS activado y sin permisos para anon ni authenticated), todo pasa por funciones SECURITY DEFINER
-- que usan auth.uid(), tienen search_path vacío y solo se ejecutan con una sesión iniciada, y los
-- fallos esperados devuelven { ok: false, reason } en lugar de lanzar una excepción.
--
-- Lo que otra persona puede ver de ti en un grupo es lo mismo que ven tus amigos: apodo, avatar y
-- nombre de rango. Estar en el mismo grupo NO te hace amigo.
--
-- Es seguro correrlo en una base que ya tiene usuarios: solo crea tablas y funciones nuevas y
-- vuelve a definir delete_my_account (para traspasar los grupos de quien borra su cuenta).

-- Grupos o clases. El código (8 caracteres, el mismo alfabeto que el código de amigo) lo ve solo
-- el creador; quien lo tenga puede entrar al grupo.
create table if not exists public.study_groups (
  id         uuid primary key default gen_random_uuid(),
  name       text not null
             constraint study_groups_name_check check (char_length(name) between 1 and 40 and name = btrim(name))
             constraint study_groups_name_clean_check check (public.nickname_is_clean(name)),
  code       text not null unique check (code ~ '^[A-HJ-NP-Z2-9]{8}$'),
  creator_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- Quién está en cada grupo. El creador también tiene su fila. Una persona expulsada conserva su
-- fila con status = 'expelled' para que no pueda volver a entrar con el código; si el grupo se
-- borra, se borran todas las filas.
create table if not exists public.group_members (
  id        uuid primary key default gen_random_uuid(),
  group_id  uuid not null references public.study_groups (id) on delete cascade,
  user_id   uuid not null references public.profiles (id) on delete cascade,
  status    text not null default 'active' check (status in ('active', 'expelled')),
  joined_at timestamptz not null default now(),
  unique (group_id, user_id)
);

create index if not exists group_members_user_idx on public.group_members (user_id);
create index if not exists study_groups_creator_idx on public.study_groups (creator_id);

-- Enlaces para invitar a la app. Quien abre el enlace e inicia sesión puede aceptar y queda como
-- amigo al instante. El token son 32 caracteres hexadecimales del generador seguro de PostgreSQL
-- (122 bits). Cada enlace sirve para hasta 5 personas y caduca a los 7 días; se puede cancelar.
create table if not exists public.friend_invites (
  id         uuid primary key default gen_random_uuid(),
  inviter_id uuid not null references public.profiles (id) on delete cascade,
  token      text not null unique check (token ~ '^[0-9a-f]{32}$'),
  max_uses   smallint not null default 5 check (max_uses between 1 and 5),
  uses       smallint not null default 0 check (uses >= 0),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  check (uses <= max_uses)
);

create index if not exists friend_invites_inviter_idx on public.friend_invites (inviter_id);

-- Quién ya usó cada enlace (una persona no puede usar dos veces el mismo enlace).
create table if not exists public.friend_invite_uses (
  invite_id uuid not null references public.friend_invites (id) on delete cascade,
  user_id   uuid not null references public.profiles (id) on delete cascade,
  used_at   timestamptz not null default now(),
  primary key (invite_id, user_id)
);

-- Reportes de personas. Solo se pueden leer desde el panel de Supabase (Table Editor o SQL Editor):
-- la app no los muestra a nadie y no hay respuesta automática. Guardan el apodo que tenía la
-- persona reportada en ese momento, para poder revisarlo aunque lo cambie después.
-- Motivos: offensive_nickname, harassment, spam, impersonation, other.
create table if not exists public.user_reports (
  id                uuid primary key default gen_random_uuid(),
  reporter_id       uuid not null references public.profiles (id) on delete cascade,
  reported_id       uuid not null references public.profiles (id) on delete cascade,
  reason            text not null check (reason in ('offensive_nickname', 'harassment', 'spam', 'impersonation', 'other')),
  context           text not null check (context in ('friend', 'group')),
  group_id          uuid references public.study_groups (id) on delete set null,
  reported_nickname text,
  created_at        timestamptz not null default now(),
  reviewed_at       timestamptz,
  check (reporter_id <> reported_id),
  unique (reporter_id, reported_id, reason)
);

create index if not exists user_reports_created_idx on public.user_reports (created_at desc);

alter table public.study_groups       enable row level security;
alter table public.group_members      enable row level security;
alter table public.friend_invites     enable row level security;
alter table public.friend_invite_uses enable row level security;
alter table public.user_reports       enable row level security;

revoke all on table public.study_groups, public.group_members, public.friend_invites,
                    public.friend_invite_uses, public.user_reports
  from anon, authenticated;

-- ¿La persona ya falló demasiados códigos o enlaces en la última hora? Comparte el contador de
-- friend_code_attempts con las solicitudes por código (10 fallos por hora en total). Uso interno.
create or replace function public.attempts_exceeded(p_uid uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.friend_code_attempts where user_id = p_uid and attempted_at < now() - interval '1 hour';
  return (select count(*) from public.friend_code_attempts where user_id = p_uid) >= 10;
end;
$$;

-- Pasa un grupo a la persona que lleva más tiempo en él (de preferencia con el modo online activo)
-- o, si no queda nadie más, lo borra. Devuelve true si el grupo se borró. Uso interno: la llaman
-- leave_group y delete_my_account.
create or replace function public.pass_group_on(p_group_id uuid, p_uid uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_next uuid;
begin
  select m.user_id into v_next
  from public.group_members m
  left join public.online_settings os on os.user_id = m.user_id
  where m.group_id = p_group_id and m.status = 'active' and m.user_id <> p_uid
  order by coalesce(os.online_enabled, false) desc, m.joined_at, m.id
  limit 1;

  if v_next is null then
    delete from public.study_groups where id = p_group_id;
    return true;
  end if;
  update public.study_groups set creator_id = v_next where id = p_group_id;
  return false;
end;
$$;

-- ----- Invitaciones por enlace -----

-- Devuelve el enlace activo de la persona o crea uno nuevo (7 días, hasta 5 personas).
create or replace function public.ensure_friend_invite()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_inv public.friend_invites%rowtype;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.online_settings where user_id = v_uid and online_enabled) then
    return jsonb_build_object('ok', false, 'reason', 'online_off');
  end if;

  select * into v_inv from public.friend_invites
  where inviter_id = v_uid and revoked_at is null and expires_at > now() and uses < max_uses
  order by created_at desc, id
  limit 1;

  if not found then
    -- Enlaces viejos ya inservibles: se limpian los de más de 30 días
    delete from public.friend_invites
    where inviter_id = v_uid
      and created_at < now() - interval '30 days'
      and (revoked_at is not null or expires_at <= now() or uses >= max_uses);
    insert into public.friend_invites (inviter_id, token, expires_at)
    values (v_uid, replace(gen_random_uuid()::text, '-', ''), now() + interval '7 days')
    returning * into v_inv;
  end if;

  return jsonb_build_object('ok', true, 'token', v_inv.token, 'expires_at', v_inv.expires_at,
                            'max_uses', v_inv.max_uses, 'uses', v_inv.uses);
end;
$$;

-- Cancela el enlace activo de la persona (sirve aunque no tenga ninguno).
create or replace function public.revoke_friend_invite()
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
  update public.friend_invites set revoked_at = now() where inviter_id = v_uid and revoked_at is null;
  return jsonb_build_object('ok', true);
end;
$$;

-- Quién invita (apodo y avatar), para mostrarlo antes de aceptar. No exige tener el modo online
-- activo: quien recibe el enlace puede verlo antes de decidir. Un enlace que no existe, de alguien
-- que lo bloqueó o con el modo online apagado cuenta como intento fallido.
create or replace function public.preview_friend_invite(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_token text := lower(btrim(coalesce(p_token, '')));
  v_inv public.friend_invites%rowtype;
  v_nick text;
  v_avatar text;
  v_friends boolean;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if public.attempts_exceeded(v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'too_many_attempts');
  end if;

  select i.* into v_inv
  from public.friend_invites i
  join public.online_settings os on os.user_id = i.inviter_id and os.online_enabled
  where i.token = v_token
    and not exists (select 1 from public.user_blocks b where b.blocker_id = i.inviter_id and b.blocked_id = v_uid);
  if not found then
    insert into public.friend_code_attempts (user_id) values (v_uid);
    return jsonb_build_object('ok', false, 'reason', 'bad_token');
  end if;
  if v_inv.inviter_id = v_uid then
    return jsonb_build_object('ok', false, 'reason', 'own_invite');
  end if;
  if exists (select 1 from public.user_blocks where blocker_id = v_uid and blocked_id = v_inv.inviter_id) then
    return jsonb_build_object('ok', false, 'reason', 'blocked_by_me');
  end if;

  v_friends := exists (
    select 1 from public.friendships
    where status = 'accepted'
      and least(requester_id, addressee_id) = least(v_uid, v_inv.inviter_id)
      and greatest(requester_id, addressee_id) = greatest(v_uid, v_inv.inviter_id));
  if not v_friends and (v_inv.revoked_at is not null or v_inv.expires_at <= now() or v_inv.uses >= v_inv.max_uses) then
    return jsonb_build_object('ok', false, 'reason', 'invite_closed');
  end if;

  select case when public.nickname_is_clean(nickname) then nickname end, avatar
  into v_nick, v_avatar
  from public.public_profiles where user_id = v_inv.inviter_id;
  return jsonb_build_object('ok', true, 'nickname', v_nick, 'avatar', v_avatar, 'already_friends', v_friends);
end;
$$;

-- Acepta el enlace: la persona y quien invitó quedan como amigos al instante (si ya había una
-- solicitud entre ellas, se acepta). Cada persona puede usar un enlace una sola vez.
create or replace function public.accept_friend_invite(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_max_friends constant integer := 50;
  v_uid uuid := auth.uid();
  v_token text := lower(btrim(coalesce(p_token, '')));
  v_inv public.friend_invites%rowtype;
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
  if public.attempts_exceeded(v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'too_many_attempts');
  end if;

  select i.* into v_inv
  from public.friend_invites i
  join public.online_settings os on os.user_id = i.inviter_id and os.online_enabled
  where i.token = v_token
    and not exists (select 1 from public.user_blocks b where b.blocker_id = i.inviter_id and b.blocked_id = v_uid)
  for update of i;
  if not found then
    insert into public.friend_code_attempts (user_id) values (v_uid);
    return jsonb_build_object('ok', false, 'reason', 'bad_token');
  end if;
  if v_inv.inviter_id = v_uid then
    return jsonb_build_object('ok', false, 'reason', 'own_invite');
  end if;
  if exists (select 1 from public.user_blocks where blocker_id = v_uid and blocked_id = v_inv.inviter_id) then
    return jsonb_build_object('ok', false, 'reason', 'blocked_by_me');
  end if;

  select * into v_f from public.friendships
  where least(requester_id, addressee_id) = least(v_uid, v_inv.inviter_id)
    and greatest(requester_id, addressee_id) = greatest(v_uid, v_inv.inviter_id);
  if found and v_f.status = 'accepted' then
    return jsonb_build_object('ok', false, 'reason', 'already_friends');
  end if;

  if v_inv.revoked_at is not null or v_inv.expires_at <= now() or v_inv.uses >= v_inv.max_uses then
    return jsonb_build_object('ok', false, 'reason', 'invite_closed');
  end if;
  if exists (select 1 from public.friend_invite_uses where invite_id = v_inv.id and user_id = v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'already_used');
  end if;

  if (select count(*) from public.friendships
      where status = 'accepted' and v_uid in (requester_id, addressee_id)) >= c_max_friends then
    return jsonb_build_object('ok', false, 'reason', 'friend_limit');
  end if;
  if (select count(*) from public.friendships
      where status = 'accepted' and v_inv.inviter_id in (requester_id, addressee_id)) >= c_max_friends then
    return jsonb_build_object('ok', false, 'reason', 'unavailable');
  end if;

  if v_f.id is not null then
    update public.friendships set status = 'accepted', responded_at = now() where id = v_f.id;
    v_id := v_f.id;
  else
    begin
      insert into public.friendships (requester_id, addressee_id, status, responded_at)
      values (v_inv.inviter_id, v_uid, 'accepted', now())
      returning id into v_id;
    exception when unique_violation then
      return jsonb_build_object('ok', false, 'reason', 'already_friends');
    end;
  end if;

  update public.friend_invites set uses = uses + 1 where id = v_inv.id;
  insert into public.friend_invite_uses (invite_id, user_id) values (v_inv.id, v_uid) on conflict do nothing;

  select case when public.nickname_is_clean(nickname) then nickname end, avatar
  into v_nick, v_avatar
  from public.public_profiles where user_id = v_inv.inviter_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'nickname', v_nick, 'avatar', v_avatar);
end;
$$;

-- ----- Reportes -----

-- Reporta a un amigo (p_friendship_id es el id de la amistad, como en block_user). Se puede reportar
-- una vez por motivo y persona; repetirlo no hace nada y responde ok. Máximo 10 reportes cada 24 horas.
create or replace function public.report_friend(p_friendship_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_f public.friendships%rowtype;
  v_other uuid;
  v_nick text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_reason is null or p_reason not in ('offensive_nickname', 'harassment', 'spam', 'impersonation', 'other') then
    return jsonb_build_object('ok', false, 'reason', 'bad_reason');
  end if;
  select * into v_f from public.friendships
  where id = p_friendship_id and status = 'accepted' and v_uid in (requester_id, addressee_id);
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  v_other := case when v_f.requester_id = v_uid then v_f.addressee_id else v_f.requester_id end;
  if (select count(*) from public.user_reports
      where reporter_id = v_uid and created_at > now() - interval '24 hours') >= 10 then
    return jsonb_build_object('ok', false, 'reason', 'reports_limit');
  end if;

  select nickname into v_nick from public.public_profiles where user_id = v_other;
  insert into public.user_reports (reporter_id, reported_id, reason, context, reported_nickname)
  values (v_uid, v_other, p_reason, 'friend', v_nick)
  on conflict (reporter_id, reported_id, reason) do nothing;
  return jsonb_build_object('ok', true);
end;
$$;

-- ----- Grupos o clases -----

-- Crea un grupo. Máximo 3 grupos creados y 5 grupos en total por persona.
create or replace function public.create_group(p_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_max_created constant integer := 3;
  c_max_groups  constant integer := 5;
  v_uid uuid := auth.uid();
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  v_code text;
  v_id uuid;
  v_try integer := 0;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.online_settings where user_id = v_uid and online_enabled) then
    return jsonb_build_object('ok', false, 'reason', 'online_off');
  end if;
  if char_length(v_name) < 1 or char_length(v_name) > 40 then
    return jsonb_build_object('ok', false, 'reason', 'bad_name');
  end if;
  if not public.nickname_is_clean(v_name) then
    return jsonb_build_object('ok', false, 'reason', 'name_not_allowed');
  end if;
  if (select count(*) from public.study_groups where creator_id = v_uid) >= c_max_created then
    return jsonb_build_object('ok', false, 'reason', 'too_many_created');
  end if;
  if (select count(*) from public.group_members where user_id = v_uid and status = 'active') >= c_max_groups then
    return jsonb_build_object('ok', false, 'reason', 'too_many_groups');
  end if;

  loop
    v_try := v_try + 1;
    v_code := public.new_friend_code();
    begin
      insert into public.study_groups (name, code, creator_id) values (v_name, v_code, v_uid) returning id into v_id;
      exit;
    exception when unique_violation then
      if v_try >= 5 then
        return jsonb_build_object('ok', false, 'reason', 'code_unavailable');
      end if;
    end;
  end loop;
  insert into public.group_members (group_id, user_id) values (v_id, v_uid);
  return jsonb_build_object('ok', true, 'id', v_id, 'name', v_name, 'code', v_code);
end;
$$;

-- Entra a un grupo con su código. Máximo 40 personas por grupo y 5 grupos por persona. Quien fue
-- expulsado ve el mismo error que un código inexistente.
create or replace function public.join_group(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_max_members constant integer := 40;
  c_max_groups  constant integer := 5;
  v_uid uuid := auth.uid();
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_g public.study_groups%rowtype;
  v_m public.group_members%rowtype;
  v_exists boolean;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.online_settings where user_id = v_uid and online_enabled) then
    return jsonb_build_object('ok', false, 'reason', 'online_off');
  end if;
  if public.attempts_exceeded(v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'too_many_attempts');
  end if;

  select * into v_g from public.study_groups where code = v_code for update;
  v_exists := found;
  if v_exists then
    select * into v_m from public.group_members where group_id = v_g.id and user_id = v_uid;
  end if;
  if not v_exists
     or v_m.status = 'expelled'
     or exists (select 1 from public.user_blocks
                where (blocker_id = v_g.creator_id and blocked_id = v_uid)
                   or (blocker_id = v_uid and blocked_id = v_g.creator_id)) then
    insert into public.friend_code_attempts (user_id) values (v_uid);
    return jsonb_build_object('ok', false, 'reason', 'bad_code');
  end if;
  if v_m.status = 'active' then
    return jsonb_build_object('ok', false, 'reason', 'already_member');
  end if;
  if (select count(*) from public.group_members where group_id = v_g.id and status = 'active') >= c_max_members then
    return jsonb_build_object('ok', false, 'reason', 'group_full');
  end if;
  if (select count(*) from public.group_members where user_id = v_uid and status = 'active') >= c_max_groups then
    return jsonb_build_object('ok', false, 'reason', 'too_many_groups');
  end if;

  begin
    insert into public.group_members (group_id, user_id) values (v_g.id, v_uid);
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'reason', 'already_member');
  end;
  return jsonb_build_object('ok', true, 'id', v_g.id, 'name', v_g.name);
end;
$$;

-- Grupos de la persona. El código solo sale para el creador. member_count cuenta a quienes tienen
-- el modo online activo (los demás no se ven).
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

-- Miembros de un grupo al que pertenece la persona: apodo, avatar y nombre de rango (nunca la
-- cantidad de tareas). No salen quienes apagaron el modo online ni las personas bloqueadas por ti o
-- que te bloquearon; el creador sí ve a todas las que tienen el modo activo, para poder expulsar.
create or replace function public.list_group_members(p_group_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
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
  where g.id = p_group_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  return jsonb_build_object('ok', true, 'members', (
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', m.id,
             'nickname', case when public.nickname_is_clean(pp.nickname) then pp.nickname end,
             'avatar', pp.avatar,
             'rank_id', r.id,
             'rank_name', r.name,
             'is_creator', m.user_id = v_creator,
             'is_me', m.user_id = v_uid
           ) order by m.joined_at, m.id), '[]'::jsonb)
    from public.group_members m
    join public.online_settings os on os.user_id = m.user_id and os.online_enabled
    left join public.public_profiles pp on pp.user_id = m.user_id
    left join lateral (
      select rk.id, rk.name
      from public.ranks rk
      where rk.min_tasks <= (
        select count(*) from public.tasks t where t.user_id = m.user_id and t.status = 'completed'
      )
      order by rk.min_tasks desc
      limit 1
    ) r on true
    where m.group_id = p_group_id and m.status = 'active'
      and (m.user_id = v_uid
           or v_uid = v_creator
           or not exists (select 1 from public.user_blocks b
                          where (b.blocker_id = v_uid and b.blocked_id = m.user_id)
                             or (b.blocker_id = m.user_id and b.blocked_id = v_uid)))
  ));
end;
$$;

-- Salir de un grupo. Si quien sale es el creador, el grupo pasa a la persona que lleva más tiempo
-- en él; si no queda nadie más, el grupo se borra.
create or replace function public.leave_group(p_group_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_creator uuid;
  v_deleted boolean := false;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  select g.creator_id into v_creator
  from public.study_groups g
  join public.group_members me on me.group_id = g.id and me.user_id = v_uid and me.status = 'active'
  where g.id = p_group_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  if v_creator = v_uid then
    v_deleted := public.pass_group_on(p_group_id, v_uid);
  end if;
  delete from public.group_members where group_id = p_group_id and user_id = v_uid;
  return jsonb_build_object('ok', true, 'group_deleted', v_deleted);
end;
$$;

-- Expulsa a un miembro (solo el creador). p_member_id es el id de la fila del miembro, que sale en
-- list_group_members. La persona expulsada no puede volver a entrar con el código.
create or replace function public.expel_member(p_member_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_updated integer;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.online_settings where user_id = v_uid and online_enabled) then
    return jsonb_build_object('ok', false, 'reason', 'online_off');
  end if;
  update public.group_members m set status = 'expelled'
  from public.study_groups g
  where m.id = p_member_id and m.status = 'active' and g.id = m.group_id
    and g.creator_id = v_uid and m.user_id <> v_uid;
  get diagnostics v_updated = row_count;
  if v_updated = 0 then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Cambia el código del grupo (solo el creador). El código anterior deja de funcionar; los miembros
-- actuales no cambian.
create or replace function public.regenerate_group_code(p_group_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_code text;
  v_try integer := 0;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.online_settings where user_id = v_uid and online_enabled) then
    return jsonb_build_object('ok', false, 'reason', 'online_off');
  end if;
  if not exists (select 1 from public.study_groups where id = p_group_id and creator_id = v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  loop
    v_try := v_try + 1;
    v_code := public.new_friend_code();
    begin
      update public.study_groups set code = v_code where id = p_group_id;
      exit;
    exception when unique_violation then
      if v_try >= 5 then
        return jsonb_build_object('ok', false, 'reason', 'code_unavailable');
      end if;
    end;
  end loop;
  return jsonb_build_object('ok', true, 'code', v_code);
end;
$$;

-- Bloquea a un miembro del grupo (como block_user, pero con el id de la fila del miembro). Si eran
-- amigos, la amistad se borra. La otra persona no se entera.
create or replace function public.block_group_member(p_member_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_target uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  select t.user_id into v_target
  from public.group_members t
  join public.group_members me on me.group_id = t.group_id and me.user_id = v_uid and me.status = 'active'
  where t.id = p_member_id and t.status = 'active' and t.user_id <> v_uid;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  insert into public.user_blocks (blocker_id, blocked_id) values (v_uid, v_target)
  on conflict (blocker_id, blocked_id) do nothing;
  delete from public.friendships
  where least(requester_id, addressee_id) = least(v_uid, v_target)
    and greatest(requester_id, addressee_id) = greatest(v_uid, v_target);
  return jsonb_build_object('ok', true);
end;
$$;

-- Reporta a un miembro del grupo (mismas reglas que report_friend).
create or replace function public.report_group_member(p_member_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_target uuid;
  v_group uuid;
  v_nick text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_reason is null or p_reason not in ('offensive_nickname', 'harassment', 'spam', 'impersonation', 'other') then
    return jsonb_build_object('ok', false, 'reason', 'bad_reason');
  end if;
  select t.user_id, t.group_id into v_target, v_group
  from public.group_members t
  join public.group_members me on me.group_id = t.group_id and me.user_id = v_uid and me.status = 'active'
  where t.id = p_member_id and t.status = 'active' and t.user_id <> v_uid;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if (select count(*) from public.user_reports
      where reporter_id = v_uid and created_at > now() - interval '24 hours') >= 10 then
    return jsonb_build_object('ok', false, 'reason', 'reports_limit');
  end if;

  select nickname into v_nick from public.public_profiles where user_id = v_target;
  insert into public.user_reports (reporter_id, reported_id, reason, context, group_id, reported_nickname)
  values (v_uid, v_target, p_reason, 'group', v_group, v_nick)
  on conflict (reporter_id, reported_id, reason) do nothing;
  return jsonb_build_object('ok', true);
end;
$$;

-- Permisos: se quita todo y se da solo a authenticated (las funciones de uso interno no se dan).
revoke all on function public.attempts_exceeded(uuid) from public, anon, authenticated;
revoke all on function public.pass_group_on(uuid, uuid) from public, anon, authenticated;
revoke all on function public.ensure_friend_invite() from public, anon, authenticated;
revoke all on function public.revoke_friend_invite() from public, anon, authenticated;
revoke all on function public.preview_friend_invite(text) from public, anon, authenticated;
revoke all on function public.accept_friend_invite(text) from public, anon, authenticated;
revoke all on function public.report_friend(uuid, text) from public, anon, authenticated;
revoke all on function public.create_group(text) from public, anon, authenticated;
revoke all on function public.join_group(text) from public, anon, authenticated;
revoke all on function public.list_groups() from public, anon, authenticated;
revoke all on function public.list_group_members(uuid) from public, anon, authenticated;
revoke all on function public.leave_group(uuid) from public, anon, authenticated;
revoke all on function public.expel_member(uuid) from public, anon, authenticated;
revoke all on function public.regenerate_group_code(uuid) from public, anon, authenticated;
revoke all on function public.block_group_member(uuid) from public, anon, authenticated;
revoke all on function public.report_group_member(uuid, text) from public, anon, authenticated;

grant execute on function public.ensure_friend_invite() to authenticated;
grant execute on function public.revoke_friend_invite() to authenticated;
grant execute on function public.preview_friend_invite(text) to authenticated;
grant execute on function public.accept_friend_invite(text) to authenticated;
grant execute on function public.report_friend(uuid, text) to authenticated;
grant execute on function public.create_group(text) to authenticated;
grant execute on function public.join_group(text) to authenticated;
grant execute on function public.list_groups() to authenticated;
grant execute on function public.list_group_members(uuid) to authenticated;
grant execute on function public.leave_group(uuid) to authenticated;
grant execute on function public.expel_member(uuid) to authenticated;
grant execute on function public.regenerate_group_code(uuid) to authenticated;
grant execute on function public.block_group_member(uuid) to authenticated;
grant execute on function public.report_group_member(uuid, text) to authenticated;

-- Borra la cuenta de quien la llama y, en cascada, todos sus datos: perfil, apodo, tareas, notas,
-- tarjetas, sesiones de Pomodoro, ajustes online, amistades, bloqueos, invitaciones, reportes y su
-- lugar en los grupos. Los grupos que creó pasan al miembro que lleva más tiempo en ellos (o se
-- borran si no queda nadie). No se puede deshacer.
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
  perform public.pass_group_on(g.id, v_uid) from public.study_groups g where g.creator_id = v_uid;
  delete from auth.users where id = v_uid;
  return jsonb_build_object('ok', true);
end;
$$;

-- Verificación: todas las filas deben decir true.
select comprobacion, ok from (
  select 1 as n, '5 tablas nuevas con seguridad por filas (RLS)' as comprobacion,
         (select count(*) from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
          where ns.nspname = 'public' and c.relrowsecurity
            and c.relname in ('study_groups', 'group_members', 'friend_invites', 'friend_invite_uses', 'user_reports')) = 5 as ok
  union all
  select 2, 'anon y authenticated sin acceso directo a esas tablas',
         not exists (select 1 from information_schema.role_table_grants
                     where table_schema = 'public'
                       and table_name in ('study_groups', 'group_members', 'friend_invites', 'friend_invite_uses', 'user_reports')
                       and grantee in ('anon', 'authenticated'))
  union all
  select 3, '16 funciones nuevas',
         (select count(*) from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
          where ns.nspname = 'public' and p.proname in ('attempts_exceeded', 'pass_group_on', 'ensure_friend_invite', 'revoke_friend_invite', 'preview_friend_invite', 'accept_friend_invite', 'report_friend', 'create_group', 'join_group', 'list_groups', 'list_group_members', 'leave_group', 'expel_member', 'regenerate_group_code', 'block_group_member', 'report_group_member')) = 16
  union all
  select 4, 'anon no puede ejecutar ninguna función nueva',
         not exists (select 1 from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
                     where ns.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')
                       and p.proname in ('attempts_exceeded', 'pass_group_on', 'ensure_friend_invite', 'revoke_friend_invite', 'preview_friend_invite', 'accept_friend_invite', 'report_friend', 'create_group', 'join_group', 'list_groups', 'list_group_members', 'leave_group', 'expel_member', 'regenerate_group_code', 'block_group_member', 'report_group_member'))
  union all
  select 5, 'authenticated puede ejecutar 14 (todas menos attempts_exceeded y pass_group_on)',
         (select count(*) from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
          where ns.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute')
            and p.proname in ('ensure_friend_invite', 'revoke_friend_invite', 'preview_friend_invite', 'accept_friend_invite', 'report_friend', 'create_group', 'join_group', 'list_groups', 'list_group_members', 'leave_group', 'expel_member', 'regenerate_group_code', 'block_group_member', 'report_group_member')) = 14
  union all
  select 6, 'authenticated NO puede ejecutar las funciones de uso interno',
         not has_function_privilege('authenticated', 'public.attempts_exceeded(uuid)', 'execute')
         and not has_function_privilege('authenticated', 'public.pass_group_on(uuid, uuid)', 'execute')
  union all
  select 7, 'delete_my_account traspasa los grupos',
         exists (select 1 from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
                 where ns.nspname = 'public' and p.proname = 'delete_my_account'
                   and pg_get_functiondef(p.oid) like '%pass_group_on%')
) comprobaciones
order by n;
