-- =====================================================================
-- Organizador de tareas estudiantil — esquema PostgreSQL (Supabase)
--
-- Cómo usarlo: Supabase Dashboard → SQL Editor → pegar y ejecutar.
-- Después ejecuta seed.sql (rangos y técnicas de estudio).
-- Pensado para un proyecto nuevo: los usuarios que se registren ANTES de
-- correr este script no tendrán perfil (el trigger solo actúa en altas nuevas).
-- =====================================================================

-- ---------------------------------------------------------------------
-- Catálogos (los llena seed.sql)
-- ---------------------------------------------------------------------
create table if not exists public.ranks (
  id        smallint primary key,
  name      text    not null unique,
  min_tasks integer not null unique check (min_tasks >= 0)
);

create table if not exists public.study_techniques (
  id          smallint primary key,
  code        text not null unique,   -- pomodoro | cornell | feynman | active_recall
  name        text not null,
  description text not null
);

-- ---------------------------------------------------------------------
-- Perfiles (1 a 1 con auth.users)
-- ---------------------------------------------------------------------
create table if not exists public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  -- OJO: se llena con la parte del correo antes de la @. La app no lo usa: nunca lo muestres
  -- ni lo copies a tablas que vean otras personas. El nombre público es public_profiles.nickname.
  display_name text,
  created_at   timestamptz not null default now()
);

-- Crea el perfil automáticamente cuando alguien se registra.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'display_name', split_part(new.email, '@', 1))
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Preferencias de la lista de tareas (opcionales; null = valor por defecto de la app).
--   task_view        = 'list' (lista) o 'difficulty' (tablero por dificultad)
--   difficulty_order = 'desc' (de mayor a menor) o 'asc' (de menor a mayor)
-- Es seguro correrlo en una base que ya tiene usuarios: las columnas son opcionales.
alter table public.profiles
  add column if not exists task_view text check (task_view in ('list', 'difficulty'));
alter table public.profiles
  add column if not exists difficulty_order text check (difficulty_order in ('desc', 'asc'));

-- ---------------------------------------------------------------------
-- Perfil público: apodo y avatar
-- ---------------------------------------------------------------------
-- Es lo único que otras personas pueden llegar a ver de un usuario, y solo a través de las
-- funciones de la sección «Amigos online» (esta tabla sigue siendo visible solo para su dueño).
-- NO copies aquí display_name ni nada privado. La fila se crea al guardar el perfil por primera vez.
--   nickname = apodo; null = sin apodo. 2 a 20 caracteres: letras (con acentos del español y
--              otras lenguas latinas), números, espacios y _ . -; sin espacios al inicio, al
--              final ni dobles; con al menos una letra o número; un punto no puede ir seguido
--              de dos letras (evita enlaces como sitio.com). Sin @, /, <, >, emojis ni
--              caracteres de control o invisibles.
--   avatar   = clave del avatar (zorro, panda…); null = el de por defecto. La lista de claves
--              vive en la app (client/js/avatars.js); aquí solo se revisa el formato.
-- Las reglas se exigen aquí y no solo en el servidor porque el navegador puede escribir directo
-- a Supabase con su sesión.
create table if not exists public.public_profiles (
  user_id    uuid primary key references public.profiles (id) on delete cascade,
  nickname   text,
  avatar     text,
  created_at timestamptz not null default now(),
  constraint public_profiles_nickname_check check (
    nickname is null or (
      char_length(nickname) between 2 and 20
      and nickname = btrim(nickname)
      and nickname !~ '  '
      and nickname ~ '^[A-Za-z0-9\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u00FF\u0100-\u017F _.-]+$'
      and nickname ~ '[A-Za-z0-9\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u00FF\u0100-\u017F]'
      and nickname !~* '\.[a-z]{2}'
    )
  ),
  constraint public_profiles_avatar_check check (avatar is null or avatar ~ '^[a-z0-9_]{1,24}$')
);

-- ---------------------------------------------------------------------
-- Tareas
-- ---------------------------------------------------------------------
create table if not exists public.tasks (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles (id) on delete cascade,
  title        text not null check (char_length(btrim(title)) between 1 and 200),
  description  text,
  due_date     date,
  status       text not null default 'pending'
                 check (status in ('pending', 'in_progress', 'completed')),
  technique_id smallint references public.study_techniques (id),
  completed_at timestamptz,
  created_at   timestamptz not null default now(),
  -- completed_at existe si y solo si la tarea está completada
  check ((status = 'completed') = (completed_at is not null)),
  -- permite que las tablas hijas verifiquen que tarea y usuario coinciden
  unique (id, user_id)
);

create index if not exists tasks_user_status_idx on public.tasks (user_id, status);

-- Horario de la tarea (opcional). due_date sigue siendo la fecha límite.
--   end_at   = hora límite (el instante exacto en que vence)
--   start_at = inicio del horario (puede ser de un día anterior a due_date)
-- Es seguro correrlo en una base que ya tiene tareas: las columnas son opcionales y
-- las tareas existentes quedan con start_at / end_at en null.
alter table public.tasks add column if not exists start_at timestamptz;
alter table public.tasks add column if not exists end_at   timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'tasks_schedule_check' and conrelid = 'public.tasks'::regclass
  ) then
    alter table public.tasks add constraint tasks_schedule_check check (
      (start_at is null or end_at is not null)                -- «Desde» necesita «Hasta»
      and (start_at is null or end_at is null or start_at < end_at)
      and (end_at is null or due_date is not null)            -- «Hasta» necesita fecha límite
    );
  end if;
end;
$$;

-- Dificultad de la tarea (opcional): número del 1 al 5. null = «Sin dificultad».
-- Es seguro correrlo en una base que ya tiene tareas: la columna es opcional y las
-- tareas existentes quedan en null. La dificultad no afecta a los rangos ni a la experiencia.
alter table public.tasks
  add column if not exists difficulty smallint check (difficulty between 1 and 5);

-- Verificación de la tarea (opcional): momento en que la tarea se completó con la
-- verificación cumplida (evidencia de su técnica y, en Active Recall, mini-prueba o
-- conteo de tarjetas). null = sin verificar. No afecta a los rangos.
-- Es seguro correrlo en una base que ya tiene tareas: la columna es opcional y las
-- tareas existentes quedan en null.
alter table public.tasks add column if not exists verified_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'tasks_verified_check' and conrelid = 'public.tasks'::regclass
  ) then
    alter table public.tasks add constraint tasks_verified_check check (
      verified_at is null or status = 'completed'             -- solo una tarea completada puede estar verificada
    );
  end if;
end;
$$;

-- completed_at y verified_at los gestiona la base de datos, no el cliente.
--   completed_at: se fija al completar y se borra al reabrir.
--   verified_at:  solo se puede fijar en el momento de completar (el valor que llegue se
--                 reemplaza por la hora de la base); después no cambia, y al reabrir se borra.
create or replace function public.set_task_completed_at()
returns trigger
language plpgsql
as $$
begin
  if new.status <> 'completed' then
    new.completed_at := null;
    new.verified_at := null;
  elsif tg_op = 'INSERT' then
    new.completed_at := now();
    new.verified_at := null;
  elsif old.status <> 'completed' then
    new.completed_at := now();
    if new.verified_at is not null then
      new.verified_at := now();
    end if;
  else
    new.completed_at := old.completed_at;
    new.verified_at := old.verified_at;
  end if;
  return new;
end;
$$;

drop trigger if exists tasks_set_completed_at on public.tasks;
create trigger tasks_set_completed_at
  before insert or update on public.tasks
  for each row execute function public.set_task_completed_at();

-- ---------------------------------------------------------------------
-- Pomodoro
-- ---------------------------------------------------------------------
create table if not exists public.pomodoro_sessions (
  id           uuid primary key default gen_random_uuid(),
  task_id      uuid not null,
  user_id      uuid not null,
  kind         text not null check (kind in ('focus', 'break')),
  duration_min integer not null check (duration_min between 1 and 180),
  started_at   timestamptz not null default now(),
  finished_at  timestamptz,
  foreign key (task_id, user_id) references public.tasks (id, user_id) on delete cascade,
  check (finished_at is null or finished_at >= started_at)
);

create index if not exists pomodoro_sessions_task_idx on public.pomodoro_sessions (task_id);

-- ---------------------------------------------------------------------
-- Notas de Cornell y Feynman
--   Cornell: {"cues": "", "notes": "", "summary": ""}
--   Feynman: {"explanation": "", "gaps": "", "simplified": ""}
-- ---------------------------------------------------------------------
create table if not exists public.study_notes (
  id           uuid primary key default gen_random_uuid(),
  task_id      uuid not null,
  user_id      uuid not null,
  technique_id smallint not null references public.study_techniques (id),
  content      jsonb not null default '{}'::jsonb,
  updated_at   timestamptz not null default now(),
  foreign key (task_id, user_id) references public.tasks (id, user_id) on delete cascade,
  unique (task_id, technique_id)
);

-- ---------------------------------------------------------------------
-- Tarjetas de Active Recall
-- ---------------------------------------------------------------------
create table if not exists public.recall_cards (
  id         uuid primary key default gen_random_uuid(),
  task_id    uuid not null,
  user_id    uuid not null,
  question   text not null check (char_length(btrim(question)) > 0),
  answer     text not null check (char_length(btrim(answer)) > 0),
  created_at timestamptz not null default now(),
  foreign key (task_id, user_id) references public.tasks (id, user_id) on delete cascade
);

create index if not exists recall_cards_task_idx on public.recall_cards (task_id);

-- ---------------------------------------------------------------------
-- Progreso y rango (derivado, no se guarda)
--   security_invoker: la vista respeta el RLS de quien la consulta,
--   así cada usuario solo ve su propia fila.
-- ---------------------------------------------------------------------
create or replace view public.user_progress
with (security_invoker = true) as
with done as (
  select user_id, count(*)::int as completed_tasks
  from public.tasks
  where status = 'completed'
  group by user_id
),
base as (
  select p.id as user_id, coalesce(d.completed_tasks, 0) as completed_tasks
  from public.profiles p
  left join done d on d.user_id = p.id
)
select
  b.user_id,
  b.completed_tasks,
  cur.id        as rank_id,
  cur.name      as rank_name,
  cur.min_tasks as rank_min_tasks,
  nxt.id        as next_rank_id,
  nxt.name      as next_rank_name,
  nxt.min_tasks as next_rank_min_tasks,
  case
    when nxt.id is null then 100
    else least(
      100,
      floor(100.0 * (b.completed_tasks - cur.min_tasks) / (nxt.min_tasks - cur.min_tasks))
    )::int
  end as progress_pct
from base b
join lateral (
  select r.id, r.name, r.min_tasks
  from public.ranks r
  where r.min_tasks <= b.completed_tasks
  order by r.min_tasks desc
  limit 1
) cur on true
left join lateral (
  select r.id, r.name, r.min_tasks
  from public.ranks r
  where r.min_tasks > b.completed_tasks
  order by r.min_tasks asc
  limit 1
) nxt on true;

-- ---------------------------------------------------------------------
-- Row Level Security: cada usuario solo accede a sus propias filas
-- ---------------------------------------------------------------------
alter table public.ranks             enable row level security;
alter table public.study_techniques  enable row level security;
alter table public.profiles          enable row level security;
alter table public.public_profiles   enable row level security;
alter table public.tasks             enable row level security;
alter table public.pomodoro_sessions enable row level security;
alter table public.study_notes       enable row level security;
alter table public.recall_cards      enable row level security;

-- Catálogos: lectura para usuarios autenticados
drop policy if exists "ranks_select" on public.ranks;
create policy "ranks_select" on public.ranks
  for select to authenticated using (true);

drop policy if exists "techniques_select" on public.study_techniques;
create policy "techniques_select" on public.study_techniques
  for select to authenticated using (true);

-- Perfiles: ver y editar solo el propio
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select to authenticated using (id = (select auth.uid()));

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- Perfil público: hoy cada usuario ve y edita solo el suyo (no se borra a mano: se borra con la cuenta)
drop policy if exists "public_profiles_select_own" on public.public_profiles;
create policy "public_profiles_select_own" on public.public_profiles
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists "public_profiles_insert_own" on public.public_profiles;
create policy "public_profiles_insert_own" on public.public_profiles
  for insert to authenticated with check (user_id = (select auth.uid()));

drop policy if exists "public_profiles_update_own" on public.public_profiles;
create policy "public_profiles_update_own" on public.public_profiles
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Permisos de public_profiles: se quita todo y se da solo lo necesario, así queda igual en
-- cualquier proyecto de Supabase. Se puede editar únicamente nickname y avatar.
revoke all on public.public_profiles from anon, authenticated;
grant select on public.public_profiles to authenticated;
grant insert (user_id, nickname, avatar) on public.public_profiles to authenticated;
grant update (nickname, avatar) on public.public_profiles to authenticated;

-- Tablas de datos del usuario
drop policy if exists "tasks_own" on public.tasks;
create policy "tasks_own" on public.tasks
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "pomodoro_sessions_own" on public.pomodoro_sessions;
create policy "pomodoro_sessions_own" on public.pomodoro_sessions
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "study_notes_own" on public.study_notes;
create policy "study_notes_own" on public.study_notes
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "recall_cards_own" on public.recall_cards;
create policy "recall_cards_own" on public.recall_cards
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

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

-- ---------------------------------------------------------------------
-- Ranking mensual entre amigos (fase 8)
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
