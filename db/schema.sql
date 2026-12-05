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
-- Es lo único que otras personas podrán llegar a ver de un usuario (las fases de amigos y
-- grupos agregarán políticas de lectura). Hoy solo lo ve su dueño. NO copies aquí
-- display_name ni nada privado. La fila se crea al guardar el perfil por primera vez.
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
