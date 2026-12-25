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
--   task_view        = 'list' (lista), 'difficulty' (tablero por dificultad) o 'kanban' (tablero por estado)
--   difficulty_order = 'desc' (de mayor a menor) o 'asc' (de menor a mayor)
-- Es seguro correrlo en una base que ya tiene usuarios: las columnas son opcionales.
alter table public.profiles
  add column if not exists task_view text check (task_view in ('list', 'difficulty', 'kanban'));
alter table public.profiles
  add column if not exists difficulty_order text check (difficulty_order in ('desc', 'asc'));

-- Vista Kanban: en una base que ya tenía task_view, la línea de arriba no cambia nada (la columna ya existe),
-- así que se reemplaza su restricción por una que también acepte 'kanban'. Solo amplía lo permitido: no cambia
-- ningún dato (las filas que hay, 'list', 'difficulty' o vacío, cumplen la regla nueva) y se puede correr más de
-- una vez. Busca la restricción por su contenido, no por su nombre.
do $$
declare
  v_name text;
begin
  for v_name in
    select conname from pg_constraint
    where conrelid = 'public.profiles'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) like '%task_view%'
  loop
    execute format('alter table public.profiles drop constraint %I', v_name);
  end loop;
  alter table public.profiles
    add constraint profiles_task_view_check check (task_view in ('list', 'difficulty', 'kanban'));
end;
$$;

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
--
-- Fase 9D: exige la contraseña de la cuenta. Se comprueba AQUÍ, dentro de la base de datos, y no solo
-- en el servidor, porque el navegador también puede llamar a esta función directo a Supabase con su
-- sesión (la clave publicable es pública). Se compara con el hash que guarda Supabase Auth
-- (auth.users.encrypted_password, bcrypt) usando pgcrypto. Tras 5 contraseñas incorrectas en 15
-- minutos responde 'too_many_password_attempts' y ni siquiera mira la contraseña, para que esta función no
-- sirva para adivinarla. Un bloqueo por cuenta evita que peticiones simultáneas se pasen del tope.
-- La versión anterior, sin contraseña, se quita: si se quedara, seguiría siendo un atajo.

-- Supabase ya trae pgcrypto en el esquema «extensions»; esto no hace nada si ya está.
create extension if not exists pgcrypto with schema extensions;

drop function if exists public.delete_my_account();

-- Contraseñas incorrectas al borrar la cuenta (solo las de los últimos 15 minutos; se limpian solas).
-- Nadie la lee ni la escribe desde fuera: solo delete_my_account.
create table if not exists public.account_delete_attempts (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references public.profiles (id) on delete cascade,
  attempted_at timestamptz not null default now()
);

create index if not exists account_delete_attempts_user_idx on public.account_delete_attempts (user_id, attempted_at);

alter table public.account_delete_attempts enable row level security;
revoke all on table public.account_delete_attempts from public, anon, authenticated;

create or replace function public.delete_my_account(p_password text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_max_fails constant integer := 5;
  c_window    constant interval := interval '15 minutes';
  v_uid  uuid := auth.uid();
  v_hash text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('borrar-cuenta:' || v_uid::text, 0));
  delete from public.account_delete_attempts where user_id = v_uid and attempted_at <= now() - c_window;
  if (select count(*) from public.account_delete_attempts where user_id = v_uid) >= c_max_fails then
    return jsonb_build_object('ok', false, 'reason', 'too_many_password_attempts');
  end if;

  select u.encrypted_password into v_hash from auth.users u where u.id = v_uid;
  if not found then
    -- la cuenta ya se borró (por ejemplo, un doble clic: la segunda petición esperaba el bloqueo)
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  -- Supabase Auth guarda bcrypt con prefijo $2a$; pgcrypto solo entiende $2a$, y $2b$/$2y$ son el mismo
  -- algoritmo para contraseñas de hasta 72 bytes, así que se leen como $2a$ (p. ej. cuentas importadas).
  v_hash := regexp_replace(coalesce(v_hash, ''), '^\$2[by]\$', '$2a$');
  -- bcrypt solo usa los primeros 72 bytes y Supabase no deja crear contraseñas más largas
  if p_password is null or p_password = '' or octet_length(p_password) > 72
     or v_hash = ''
     or extensions.crypt(p_password, v_hash) is distinct from v_hash then
    insert into public.account_delete_attempts (user_id) values (v_uid);
    return jsonb_build_object('ok', false, 'reason', 'wrong_password');
  end if;

  perform public.pass_group_on(g.id, v_uid) from public.study_groups g where g.creator_id = v_uid;
  delete from auth.users where id = v_uid;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.delete_my_account(text) from public, anon, authenticated;
grant execute on function public.delete_my_account(text) to authenticated;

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
-- o, si no queda nadie más, lo borra. Devuelve true si el grupo se borró. Una CLASE (fase 11A) nunca
-- pasa a un alumno: si su maestro sale o borra su cuenta, la clase se borra. Uso interno: la llaman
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
  if exists (select 1 from public.study_groups where id = p_group_id and is_class) then
    delete from public.study_groups where id = p_group_id;
    return true;
  end if;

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
-- Fase 9D: el nombre solo puede llevar los caracteres de group_name_is_valid (como los apodos).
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
  if not public.group_name_is_valid(v_name) then
    return jsonb_build_object('ok', false, 'reason', 'name_chars');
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

-- Entra a un grupo con su código. Máximo 40 personas por grupo (60 en una clase) y 5 grupos por
-- persona. Quien fue expulsado ve el mismo error que un código inexistente.
create or replace function public.join_group(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_max_members constant integer := 40;
  c_max_class_members constant integer := 60;
  c_max_groups  constant integer := 5;
  v_uid uuid := auth.uid();
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_g public.study_groups%rowtype;
  v_m public.group_members%rowtype;
  v_exists boolean;
  v_max integer;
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
  v_max := case when v_g.is_class then c_max_class_members else c_max_members end;
  if (select count(*) from public.group_members where group_id = v_g.id and status = 'active') >= v_max then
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
-- el modo online activo (los demás no se ven). is_class y syllabus (el temario) son de las clases
-- (fase 11A): los ven todos sus miembros.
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
             'is_class', g.is_class,
             'syllabus', case when g.is_class then g.syllabus end,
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

-- ---------------------------------------------------------------------
-- Nombres de grupo: caracteres permitidos (fase 9D)
-- ---------------------------------------------------------------------
-- Antes cualquier carácter valía (emojis, caracteres invisibles, textos con direcciones web). Ahora
-- el nombre sigue la misma regla que el apodo: letras con acentos, números, espacio y . _ - ; sin
-- dobles espacios, con al menos una letra o número y sin un punto seguido de dos letras (para que
-- no pase una dirección web). La longitud (1 a 40) y el filtro de palabras ofensivas siguen igual.
-- Si cambias la regla, cámbiala también en server/src/services/groups.service.js (mensaje) y en
-- client/js/socialDialogs.js (texto de ayuda).
--
-- Se exige en create_group (con su mensaje claro) y, como respaldo, en un disparador que solo mira
-- los nombres que se crean o se cambian. NO es una restricción CHECK a propósito: un CHECK se vuelve
-- a evaluar cuando pass_group_on cambia el creador de un grupo, y un grupo viejo con un nombre que
-- no cumpla haría fallar a quien salga del grupo o borre su cuenta. Los grupos que ya existen no se
-- tocan ni se revisan.
create or replace function public.group_name_is_valid(p_name text)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select coalesce(
    p_name ~ '^[A-Za-z0-9\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u00FF\u0100-\u017F _.-]+$'
    and p_name ~ '[A-Za-z0-9\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u00FF\u0100-\u017F]'
    and p_name !~* '\.[a-z]{2}'
    and p_name !~ '  ',
    false
  );
$$;

create or replace function public.enforce_group_name()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (tg_op = 'INSERT' or new.name is distinct from old.name) and not public.group_name_is_valid(new.name) then
    raise exception 'El nombre del grupo solo puede llevar letras, números, espacios y . _ -' using errcode = '54000';
  end if;
  return new;
end;
$$;

drop trigger if exists study_groups_name_rule on public.study_groups;
create trigger study_groups_name_rule
  before insert or update of name on public.study_groups
  for each row execute function public.enforce_group_name();

-- Nadie las llama a mano; el disparador y create_group (que se ejecuta con los permisos de su dueño)
-- las usan igual sin estos permisos.
revoke all on function public.group_name_is_valid(text) from public, anon, authenticated;
revoke all on function public.enforce_group_name() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Clases y maestros (fase 11A)
-- ---------------------------------------------------------------------
-- Una CLASE es un grupo (study_groups) con is_class = true: su creador es el maestro, se entra con el
-- mismo código de 8 caracteres y el maestro ve a los alumnos y puede expulsar igual que el creador de
-- un grupo. Una clase es una sola materia y lleva un temario en texto (syllabus, hasta 5000
-- caracteres) que escribe el maestro y leen sus alumnos. En 11A el maestro NO ve nada nuevo de los
-- alumnos: apodo, avatar y nombre de rango, como cualquier creador de grupo.
--
-- Quién es maestro: quien canjea un código de un solo uso (teacher_codes). Los códigos los genera el
-- dueño del proyecto desde el SQL Editor con:  select public.new_teacher_code('para quién es');
-- y se los da en privado a cada maestro. En la base solo queda el hash (SHA-256), nunca el código.
-- Para quitar a un maestro:  delete from public.teachers where user_id = '<id>';  (sus clases siguen,
-- pero ya no puede crear ni editar).
--
-- Topes: un maestro puede crear hasta 10 clases (create_class no mira los topes de grupos) y una
-- clase admite hasta 60 personas (join_group). Las clases cuentan como cualquier grupo en los topes de
-- create_group (3 creados) y de join_group (5 por persona), así que con 3 o más clases un maestro ya no
-- crea grupos normales; no los necesita. Si el maestro sale de su clase o borra su cuenta, la clase se
-- borra (pass_group_on): nunca pasa a un alumno.
--
-- Es seguro correrlo en una base que ya tiene usuarios: solo crea tablas y funciones nuevas, agrega
-- dos columnas opcionales a study_groups (todos los grupos existentes quedan como is_class = false)
-- y vuelve a definir join_group, list_groups y pass_group_on.

create table if not exists public.teacher_codes (
  id         uuid primary key default gen_random_uuid(),
  code_hash  text not null unique check (code_hash ~ '^[0-9a-f]{64}$'),
  note       text check (char_length(note) <= 100),
  created_at timestamptz not null default now(),
  used_by    uuid references public.profiles (id) on delete set null,
  used_at    timestamptz
);

create table if not exists public.teachers (
  user_id    uuid primary key references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.study_groups add column if not exists is_class boolean not null default false;
alter table public.study_groups add column if not exists syllabus text
  constraint study_groups_syllabus_check check (syllabus is null or char_length(syllabus) <= 5000);

create index if not exists study_groups_class_idx on public.study_groups (creator_id) where is_class;

alter table public.teacher_codes enable row level security;
alter table public.teachers      enable row level security;

revoke all on table public.teacher_codes, public.teachers from anon, authenticated;

-- Código de maestro nuevo (solo para ti, desde el SQL Editor: la app no puede ejecutarla). Devuelve
-- el código UNA vez, con guiones (12 caracteres, 60 bits); en la tabla queda solo su hash.
create or replace function public.new_teacher_code(p_note text default null)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_code text := public.new_friend_code() || substr(public.new_friend_code(), 1, 4);
begin
  insert into public.teacher_codes (code_hash, note)
  values (encode(sha256(convert_to(v_code, 'UTF8')), 'hex'), left(btrim(p_note), 100));
  return substr(v_code, 1, 4) || '-' || substr(v_code, 5, 4) || '-' || substr(v_code, 9, 4);
end;
$$;

-- Canjea un código de maestro. Cada código sirve una sola vez. Los intentos fallidos cuentan en el
-- mismo límite que los códigos de amigo y de grupo (10 por hora).
create or replace function public.become_teacher(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if exists (select 1 from public.teachers where user_id = v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'already_teacher');
  end if;
  if public.attempts_exceeded(v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'too_many_attempts');
  end if;

  select id into v_id from public.teacher_codes
  where code_hash = encode(sha256(convert_to(v_code, 'UTF8')), 'hex') and used_at is null
  for update;
  if not found then
    insert into public.friend_code_attempts (user_id) values (v_uid);
    return jsonb_build_object('ok', false, 'reason', 'bad_teacher_code');
  end if;

  update public.teacher_codes set used_by = v_uid, used_at = now() where id = v_id;
  insert into public.teachers (user_id) values (v_uid);
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.teacher_state()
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
  return jsonb_build_object('is_teacher', exists (select 1 from public.teachers where user_id = v_uid));
end;
$$;

-- Crea una clase (solo maestros, con el modo online activo). Máximo 10 clases creadas. El nombre
-- sigue las mismas reglas que el de un grupo (largo, caracteres permitidos y filtro de palabras).
create or replace function public.create_class(p_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_max_classes constant integer := 10;
  v_uid uuid := auth.uid();
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  v_code text;
  v_id uuid;
  v_try integer := 0;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.teachers where user_id = v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'not_teacher');
  end if;
  if not exists (select 1 from public.online_settings where user_id = v_uid and online_enabled) then
    return jsonb_build_object('ok', false, 'reason', 'online_off');
  end if;
  if char_length(v_name) < 1 or char_length(v_name) > 40 then
    return jsonb_build_object('ok', false, 'reason', 'bad_name');
  end if;
  if not public.group_name_is_valid(v_name) then
    return jsonb_build_object('ok', false, 'reason', 'name_chars');
  end if;
  if not public.nickname_is_clean(v_name) then
    return jsonb_build_object('ok', false, 'reason', 'name_not_allowed');
  end if;
  if (select count(*) from public.study_groups where creator_id = v_uid and is_class) >= c_max_classes then
    return jsonb_build_object('ok', false, 'reason', 'too_many_classes');
  end if;

  loop
    v_try := v_try + 1;
    v_code := public.new_friend_code();
    begin
      insert into public.study_groups (name, code, creator_id, is_class) values (v_name, v_code, v_uid, true)
      returning id into v_id;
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

-- Guarda el temario de una clase (solo su maestro). Vacío = sin temario. Hasta 5000 caracteres.
create or replace function public.set_class_syllabus(p_group_id uuid, p_text text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_text text := btrim(replace(coalesce(p_text, ''), E'\r', ''));
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.teachers where user_id = v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'not_teacher');
  end if;
  if char_length(v_text) > 5000 then
    return jsonb_build_object('ok', false, 'reason', 'bad_syllabus');
  end if;
  update public.study_groups set syllabus = nullif(v_text, '')
  where id = p_group_id and creator_id = v_uid and is_class;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Nadie fuera de la app (ni anon) las ejecuta; new_teacher_code no la ejecuta nadie desde la app.
revoke all on function public.new_teacher_code(text) from public, anon, authenticated;
revoke all on function public.become_teacher(text) from public, anon, authenticated;
revoke all on function public.teacher_state() from public, anon, authenticated;
revoke all on function public.create_class(text) from public, anon, authenticated;
revoke all on function public.set_class_syllabus(uuid, text) from public, anon, authenticated;
grant execute on function public.become_teacher(text) to authenticated;
grant execute on function public.teacher_state() to authenticated;
grant execute on function public.create_class(text) to authenticated;
grant execute on function public.set_class_syllabus(uuid, text) to authenticated;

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
-- En la fase 11B lo único que ve el maestro de un alumno es CUÁNTOS alumnos agregaron cada tarea (un
-- número, sin nombres; no ve si la completaron ni nada de su lista). La fase 11C, más abajo, amplía eso.
-- El conteo de agregadas cuenta solo a los alumnos activos de esa clase con el modo online encendido que
-- aceptaron el aviso de privacidad versión 4 (v_min_notice): el aviso v4 es el primero que habla de él.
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
--   completed_count = cuántos de esos la completaron (fase 11C; solo cuenta alumnos con el aviso v5); igual,
--                     solo para el maestro
create or replace function public.list_class_tasks(p_group_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_min_notice constant integer := 4;  -- primera versión del aviso que habla de added_count
  v_min_progress constant integer := 5;  -- primera versión del aviso que habla del progreso (completed_count)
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
             ) end,
             'completed_count', case when v_uid = v_creator then (
               select count(*)::integer
               from public.tasks t
               join public.group_members m
                 on m.group_id = ct.group_id and m.user_id = t.user_id and m.status = 'active' and m.user_id <> v_creator
               join public.online_settings os
                 on os.user_id = t.user_id and os.online_enabled and coalesce(os.notice_version, 0) >= v_min_progress
               where t.class_task_id = ct.id and t.status = 'completed'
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

-- ---------------------------------------------------------------------
-- Reportar un error (fase 3 del rediseño)
-- ---------------------------------------------------------------------
-- «Reportar un error» del menú Configuración: la persona escribe qué pasó y se guarda su texto, la
-- pantalla donde estaba y su cuenta (para poder responderle). Los reportes se leen en el panel de
-- Supabase (Table Editor → error_reports); la app NO los puede leer ni cambiar: la tabla no tiene
-- permisos para anon ni authenticated y solo se escribe con submit_error_report. Tope: 5 reportes
-- por cuenta cada 24 horas, para que una sola cuenta no llene la base gratuita. Si se borra la
-- cuenta, se borran sus reportes.
--
-- Es seguro correrlo en una base que ya tiene usuarios: solo crea una tabla y una función nuevas.

create table if not exists public.error_reports (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  screen     text check (char_length(screen) <= 100),
  message    text not null check (char_length(message) between 1 and 1000 and message = btrim(message)),
  created_at timestamptz not null default now()
);

create index if not exists error_reports_user_idx on public.error_reports (user_id, created_at desc);

alter table public.error_reports enable row level security;

revoke all on table public.error_reports from anon, authenticated;

-- Guarda un reporte. p_screen es la pantalla donde estaba la persona (por ejemplo «#/friends»): es
-- opcional y se recorta a 100 caracteres.
create or replace function public.submit_error_report(p_message text, p_screen text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_max_per_day constant integer := 5;
  v_uid uuid := auth.uid();
  v_message text := btrim(replace(coalesce(p_message, ''), E'\r', ''));
  v_screen text := left(nullif(btrim(coalesce(p_screen, '')), ''), 100);
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if char_length(v_message) < 1 or char_length(v_message) > 1000 then
    return jsonb_build_object('ok', false, 'reason', 'bad_message');
  end if;
  -- Un bloqueo por cuenta evita que dos envíos a la vez pasen del tope.
  perform pg_advisory_xact_lock(hashtextextended('error_reports:' || v_uid::text, 0));
  if (select count(*) from public.error_reports
      where user_id = v_uid and created_at > now() - interval '24 hours') >= c_max_per_day then
    return jsonb_build_object('ok', false, 'reason', 'too_many_reports');
  end if;
  insert into public.error_reports (user_id, screen, message) values (v_uid, v_screen, v_message);
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.submit_error_report(text, text) from public, anon, authenticated;
grant execute on function public.submit_error_report(text, text) to authenticated;

-- ---------------------------------------------------------------------
-- Progreso de la clase (fase 11C)
-- ---------------------------------------------------------------------
-- El maestro ve, de cada alumno de su clase, el apodo, el avatar y el estado de las tareas de clase que
-- ESE ALUMNO AGREGÓ a sus tareas: pendiente, en progreso o completada; si una completada fue a tiempo
-- o tarde (contra la fecha límite de la tarea de la CLASE, no la de la copia, que el alumno puede
-- editar) y si pasó por el verificador. Nada más: ni el resto de sus tareas, notas o tarjetas, ni su
-- correo, ni su id de usuario. Es solo lectura.
--
-- Quién cuenta: alumnos activos de esa clase con el modo online encendido. Si su aviso de privacidad es
-- anterior a la versión 5 (la primera que habla de esto), salen con shared = false y sin tareas: el
-- maestro ve «sin datos», nunca «no la agregó». Una tarea que el alumno borró de sus tareas aparece
-- como no agregada; si sale de la clase o es expulsado deja de salir.
--
-- Cada alumno se identifica con group_members.id (el mismo id que ya ve el maestro en la lista de
-- alumnos). Fechas: «a tiempo» usa la hora de Ciudad de México, como el ranking.
--
-- Es seguro correrlo en una base que ya tiene usuarios: solo crea una función nueva (y list_class_tasks
-- se redefine con una llave más, completed_count).

create or replace function public.class_progress(p_group_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_min_progress constant integer := 5;  -- primera versión del aviso que habla del progreso
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.teachers where user_id = v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'not_teacher');
  end if;
  if not exists (select 1 from public.online_settings where user_id = v_uid and online_enabled) then
    return jsonb_build_object('ok', false, 'reason', 'online_off');
  end if;
  if not exists (select 1 from public.study_groups where id = p_group_id and creator_id = v_uid and is_class) then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  return jsonb_build_object(
    'ok', true,
    'class_tasks', (
      select coalesce(jsonb_agg(jsonb_build_object('id', ct.id, 'title', ct.title, 'due_date', ct.due_date)
                                order by ct.created_at desc, ct.id), '[]'::jsonb)
      from public.class_tasks ct
      where ct.group_id = p_group_id
    ),
    'students', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', m.id,
               'nickname', case when public.nickname_is_clean(pp.nickname) then pp.nickname end,
               'avatar', pp.avatar,
               'shared', coalesce(os.notice_version, 0) >= v_min_progress,
               'tasks', case when coalesce(os.notice_version, 0) >= v_min_progress then (
                 select coalesce(jsonb_agg(jsonb_build_object(
                          'id', ct.id,
                          'status', t.status,
                          'verified', t.verified_at is not null,
                          'on_time', case when t.status = 'completed' and ct.due_date is not null
                                          then (t.completed_at at time zone 'America/Mexico_City')::date <= ct.due_date end
                        ) order by ct.created_at desc, ct.id), '[]'::jsonb)
                 from public.tasks t
                 join public.class_tasks ct on ct.id = t.class_task_id and ct.group_id = p_group_id
                 where t.user_id = m.user_id
               ) end
             ) order by m.joined_at, m.id), '[]'::jsonb)
      from public.group_members m
      join public.online_settings os on os.user_id = m.user_id and os.online_enabled
      left join public.public_profiles pp on pp.user_id = m.user_id
      where m.group_id = p_group_id and m.status = 'active' and m.user_id <> v_uid
    )
  );
end;
$$;

revoke all on function public.class_progress(uuid) from public, anon, authenticated;
grant execute on function public.class_progress(uuid) to authenticated;
