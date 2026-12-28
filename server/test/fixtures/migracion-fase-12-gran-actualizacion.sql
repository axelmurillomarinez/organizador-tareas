-- Fase 12: gran actualización.
-- Qué hace (todo en un solo SQL):
--   1. Técnicas de estudio nuevas en study_techniques (ids 5 a 9): Repaso espaciado (Leitner), SQ3R, Mapa mental,
--      Blurting y Mini-bloques.
--   2. Tablas nuevas: subjects (materias), task_steps (pasos pequeños), photos (fotos de apuntes, temarios y perfil),
--      quizzes, quiz_questions, quiz_results y quiz_credits (cuestionarios y puntos de rango).
--   3. Columnas nuevas OPCIONALES: tasks.subject_id, public_profiles.photo_id y recall_cards.box / next_review /
--      last_reviewed_at (con valores por omisión; las tarjetas que ya existen quedan en la caja 1 para repasarse hoy).
--   4. Bucket privado de Storage «fotos» (solo JPEG, máximo 600 KB por archivo) con sus reglas de acceso.
--   5. Funciones nuevas (review_card, due_cards, reserve_photo, discard_photo, list_photos, photo_path, my_photo_paths,
--      class_photo_paths, delete_subject, save_quiz, list_quizzes, get_quiz, submit_quiz, delete_quiz, class_quiz_results, rename_group,
--      delete_group y ayudantes internos).
--   6. Vuelve a definir user_progress, list_friends, list_group_members y get_friends_ranking (misma firma): el rango
--      cuenta también los cuestionarios aprobados y se devuelve la foto de perfil cuando se puede mostrar.
--      El ranking mensual de amigos NO cambia (solo cuenta tareas).
--   7. Amplía user_reports con la razón inappropriate_photo y vuelve a definir report_friend y report_group_member (misma
--      firma) para que la acepten.
-- NO borra ni modifica ninguna fila de datos de las personas. Es seguro correrlo más de una vez.
-- REQUISITOS: las migraciones de las fases 11A, 11B y 11C ya aplicadas (y la 11C es la última).
-- ORDEN: córrelo ANTES de publicar el código de la fase 12. Entre este SQL y el despliegue la app sigue funcionando
-- igual (el código viejo ignora lo nuevo).
-- Supabase puede mostrar un aviso de «destructive operations» por los REVOKE, los DROP POLICY IF EXISTS y el
-- DROP CONSTRAINT del motivo de reportes: es normal, solo quitan permisos a anon o reemplazan una regla por una más amplia.
-- Al final devuelve una tabla de verificación: todas las filas deben decir true.

-- ---------------------------------------------------------------------
-- 12.1 Técnicas nuevas (study_techniques)
-- ---------------------------------------------------------------------
insert into public.study_techniques (id, code, name, description) values
  (5, 'leitner',     'Repaso espaciado (Leitner)',
      'Repasa tus tarjetas en cajas: las que sabes vuelven cada vez más espaciadas y las que fallas vuelven pronto.'),
  (6, 'sq3r',        'SQ3R',
      'Lee con preguntas en 5 pasos: hojear, preguntar, leer, recitar y repasar.'),
  (7, 'mind_map',    'Mapa mental',
      'Escribe el tema central y sus ramas en una lista con niveles para ver cómo se conectan las ideas.'),
  (8, 'blurting',    'Blurting',
      'Escribe de memoria todo lo que recuerdas del tema y luego compáralo con tus apuntes para ver qué te faltó.'),
  (9, 'mini_blocks', 'Mini-bloques',
      'Estudia en bloques cortos de 10 minutos con pausas de 3 minutos, para empezar fácil y no cansarte.')
on conflict (id) do update
  set code        = excluded.code,
      name        = excluded.name,
      description = excluded.description;

-- ---------------------------------------------------------------------
-- 12.2 Materias (solo de la persona; no las ve nadie más)
-- ---------------------------------------------------------------------
create table if not exists public.subjects (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 40 and name = btrim(name)),
  created_at timestamptz not null default now(),
  unique (id, user_id)
);

create unique index if not exists subjects_user_name_idx on public.subjects (user_id, lower(name));

-- Una tarea puede ligarse a una materia de la misma persona (opcional). Si la materia se borra, la
-- tarea se queda sin materia (no se borra).
alter table public.tasks add column if not exists subject_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'tasks_subject_fk' and conrelid = 'public.tasks'::regclass
  ) then
    alter table public.tasks
      add constraint tasks_subject_fk foreign key (subject_id, user_id)
      references public.subjects (id, user_id) on delete set null (subject_id);
  end if;
end;
$$;

create index if not exists tasks_subject_idx on public.tasks (subject_id) where subject_id is not null;

-- Pasos pequeños de una tarea (hasta 7). position es 1..7 y es única por tarea, así que no puede
-- haber más de 7.
create table if not exists public.task_steps (
  id         uuid primary key default gen_random_uuid(),
  task_id    uuid not null,
  user_id    uuid not null,
  position   smallint not null check (position between 1 and 7),
  text       text not null check (char_length(btrim(text)) between 1 and 200),
  done       boolean not null default false,
  created_at timestamptz not null default now(),
  foreign key (task_id, user_id) references public.tasks (id, user_id) on delete cascade,
  unique (task_id, position)
);

create index if not exists task_steps_user_idx on public.task_steps (user_id);

-- Repaso espaciado (Leitner): las tarjetas de la técnica «leitner» usan recall_cards con tres columnas
-- nuevas y opcionales. box = caja 1..5; next_review = día (hora de Ciudad de México) en que toca
-- repasarla (null = nunca repasada, toca hoy); last_reviewed_at = último repaso.
alter table public.recall_cards add column if not exists box smallint not null default 1 check (box between 1 and 5);
alter table public.recall_cards add column if not exists next_review date;
alter table public.recall_cards add column if not exists last_reviewed_at timestamptz;

create index if not exists recall_cards_review_idx on public.recall_cards (user_id, next_review);

-- Topes por cuenta de lo nuevo (mismo estilo que la fase 9A): 20 materias.
create or replace function public.enforce_subject_limits()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtextextended('topes:' || new.user_id::text, 0));
    if (select count(*) from public.subjects where user_id = new.user_id) >= 20 then
      raise exception 'Llegaste al límite de 20 materias. Borra alguna para crear más.' using errcode = '54000';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists subjects_limits on public.subjects;
create trigger subjects_limits before insert on public.subjects
  for each row execute function public.enforce_subject_limits();

revoke all on function public.enforce_subject_limits() from public, anon, authenticated;

alter table public.subjects   enable row level security;
alter table public.task_steps enable row level security;

-- Supabase ya no da permisos a las tablas nuevas por omisión: sin esto la API responde 403 («Acción no permitida»)
-- aunque existan las políticas. Las demás tablas nuevas (fotos y cuestionarios) solo se usan con funciones.
grant select, insert, update, delete on table public.subjects, public.task_steps to authenticated;

drop policy if exists "subjects_select_own" on public.subjects;
create policy "subjects_select_own" on public.subjects
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "subjects_insert_own" on public.subjects;
create policy "subjects_insert_own" on public.subjects
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "subjects_update_own" on public.subjects;
create policy "subjects_update_own" on public.subjects
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
drop policy if exists "subjects_delete_own" on public.subjects;
create policy "subjects_delete_own" on public.subjects
  for delete to authenticated using (user_id = (select auth.uid()));

drop policy if exists "task_steps_select_own" on public.task_steps;
create policy "task_steps_select_own" on public.task_steps
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "task_steps_insert_own" on public.task_steps;
create policy "task_steps_insert_own" on public.task_steps
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "task_steps_update_own" on public.task_steps;
create policy "task_steps_update_own" on public.task_steps
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
drop policy if exists "task_steps_delete_own" on public.task_steps;
create policy "task_steps_delete_own" on public.task_steps
  for delete to authenticated using (user_id = (select auth.uid()));

-- Repasa una tarjeta (Leitner): si la sabías sube una caja (máximo 5) y si no, vuelve a la caja 1. El
-- siguiente repaso es en 1, 2, 4, 8 o 16 días según la caja nueva. Corre con los permisos de quien llama
-- (RLS): solo puede repasar sus propias tarjetas.
create or replace function public.review_card(p_card_id uuid, p_known boolean)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_box smallint;
  v_next date;
  v_today date := (now() at time zone 'America/Mexico_City')::date;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  select box into v_box from public.recall_cards where id = p_card_id and user_id = v_uid;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  v_box := case when coalesce(p_known, false) then least(v_box + 1, 5) else 1 end;
  v_next := v_today + (array[1, 2, 4, 8, 16])[v_box];
  update public.recall_cards
     set box = v_box, next_review = v_next, last_reviewed_at = now()
   where id = p_card_id and user_id = v_uid;
  return jsonb_build_object('ok', true, 'box', v_box, 'next_review', v_next);
end;
$$;

-- Tarjetas de Repaso espaciado que tocan hoy o antes (máximo 50), de todas tus tareas con esa técnica.
create or replace function public.due_cards()
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_today date := (now() at time zone 'America/Mexico_City')::date;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  return (
    select coalesce(jsonb_agg(x.j order by x.ord), '[]'::jsonb)
    from (
      select jsonb_build_object('id', c.id, 'task_id', c.task_id, 'task_title', t.title,
                                'question', c.question, 'answer', c.answer, 'box', c.box) as j,
             row_number() over (order by c.next_review nulls first, c.created_at, c.id) as ord
      from public.recall_cards c
      join public.tasks t on t.id = c.task_id and t.user_id = c.user_id
      join public.study_techniques st on st.id = t.technique_id and st.code = 'leitner'
      where c.user_id = v_uid and (c.next_review is null or c.next_review <= v_today)
      order by c.next_review nulls first, c.created_at, c.id
      limit 50
    ) x
  );
end;
$$;

revoke all on function public.review_card(uuid, boolean) from public, anon, authenticated;
revoke all on function public.due_cards() from public, anon, authenticated;
grant execute on function public.review_card(uuid, boolean) to authenticated;
grant execute on function public.due_cards() to authenticated;
-- ---------------------------------------------------------------------
-- 12.3 Fotos (apuntes y temarios de una materia, temario de una clase y foto de perfil)
-- ---------------------------------------------------------------------
-- El archivo vive en Supabase Storage (bucket privado «fotos», ruta <id de la persona>/<id de la foto>.jpg) y
-- esta tabla es la lista oficial. Toda lectura y escritura pasa por las funciones de abajo; el navegador no
-- tiene acceso directo a la tabla. kind:
--   subject = foto de apuntes o temario de UNA materia de la persona (solo la ve ella)
--   class   = foto de temario de una clase (la sube el maestro; la ven los miembros de la clase)
--   profile = foto de perfil (la ven amigos y compañeros de clase o grupo que no la hayan bloqueado, y solo si
--             la persona aceptó el aviso de privacidad versión 6)
-- Tope: 20 fotos de materia o clase por cuenta (la foto de perfil aparte, una sola). El servidor reduce cada
-- foto a unos 250 KB y la vuelve a codificar (así se pierde la ubicación GPS de la cámara).
create table if not exists public.photos (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  kind       text not null check (kind in ('subject', 'class', 'profile')),
  subject_id uuid,
  group_id   uuid references public.study_groups (id) on delete cascade,
  path       text not null unique check (path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$'),
  bytes      integer not null check (bytes between 1 and 600000),
  created_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (subject_id, user_id) references public.subjects (id, user_id) on delete cascade,
  check (
    (kind = 'subject' and subject_id is not null and group_id is null)
    or (kind = 'class' and group_id is not null and subject_id is null)
    or (kind = 'profile' and subject_id is null and group_id is null)
  )
);

create unique index if not exists photos_one_profile_idx on public.photos (user_id) where kind = 'profile';
create index if not exists photos_user_idx on public.photos (user_id);
create index if not exists photos_subject_idx on public.photos (subject_id) where subject_id is not null;
create index if not exists photos_group_idx on public.photos (group_id) where group_id is not null;

alter table public.photos enable row level security;
revoke all on table public.photos from anon, authenticated;

-- Foto de perfil elegida (opcional). Los demás solo la reciben por funciones que comprueban que sean amigos o
-- compañeros; aquí solo se guarda cuál es.
alter table public.public_profiles add column if not exists photo_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'public_profiles_photo_fk' and conrelid = 'public.public_profiles'::regclass
  ) then
    alter table public.public_profiles
      add constraint public_profiles_photo_fk foreign key (photo_id, user_id)
      references public.photos (id, user_id) on delete set null (photo_id);
  end if;
end;
$$;

-- Razón nueva para reportar a alguien (foto inapropiada). Solo ensancha la lista permitida.
alter table public.user_reports drop constraint if exists user_reports_reason_check;
alter table public.user_reports add constraint user_reports_reason_check
  check (reason in ('offensive_nickname', 'harassment', 'spam', 'impersonation', 'inappropriate_photo', 'other'));

create or replace function public.enforce_photo_limits()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.kind in ('subject', 'class') then
    perform pg_advisory_xact_lock(hashtextextended('topes:' || new.user_id::text, 0));
    if (select count(*) from public.photos where user_id = new.user_id and kind in ('subject', 'class')) >= 20 then
      raise exception 'Llegaste al límite de 20 fotos. Borra alguna para subir más.' using errcode = '54000';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists photos_limits on public.photos;
create trigger photos_limits before insert on public.photos
  for each row execute function public.enforce_photo_limits();

revoke all on function public.enforce_photo_limits() from public, anon, authenticated;

-- ¿La persona que pregunta (auth.uid()) puede ver la foto de perfil de p_owner? Debe ser su amiga (aceptada) o
-- compartir con ella un grupo o clase activo, sin bloqueos en ningún sentido, y p_owner debe tener el modo
-- online activo y haber aceptado el aviso versión 6. Uso interno y de la regla de Storage.
create or replace function public.can_see_profile_photo(p_owner uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null and (
    p_owner = auth.uid()
    or (
      exists (select 1 from public.online_settings os
              where os.user_id = p_owner and os.online_enabled and coalesce(os.notice_version, 0) >= 6)
      and not exists (select 1 from public.user_blocks b
                      where (b.blocker_id = auth.uid() and b.blocked_id = p_owner)
                         or (b.blocker_id = p_owner and b.blocked_id = auth.uid()))
      and (
        exists (select 1 from public.friendships f
                where f.status = 'accepted'
                  and ((f.requester_id = auth.uid() and f.addressee_id = p_owner)
                    or (f.requester_id = p_owner and f.addressee_id = auth.uid())))
        or exists (select 1 from public.group_members a
                   join public.group_members b2 on b2.group_id = a.group_id
                   where a.user_id = auth.uid() and a.status = 'active'
                     and b2.user_id = p_owner and b2.status = 'active')
      )
    )
  );
$$;

-- id de la foto de perfil de p_owner, o null si no tiene o no se puede mostrar. Lo usan list_friends,
-- list_group_members y get_friends_ranking, que ya comprobaron que son amigos o compañeros.
create or replace function public.profile_photo_for_viewer(p_owner uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select pp.photo_id
  from public.public_profiles pp
  join public.online_settings os on os.user_id = pp.user_id and os.online_enabled and coalesce(os.notice_version, 0) >= 6
  where pp.user_id = p_owner;
$$;

-- ¿Puede la persona leer el archivo de esta ruta? (regla de Storage y de photo_path)
create or replace function public.can_read_photo(p_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.photos p
    where p.path = p_path
      and auth.uid() is not null
      and (
        p.user_id = auth.uid()
        or (p.kind = 'class' and exists (select 1 from public.group_members m
                                         where m.group_id = p.group_id and m.user_id = auth.uid() and m.status = 'active'))
        or (p.kind = 'profile' and public.can_see_profile_photo(p.user_id))
      )
  );
$$;

create or replace function public.owns_photo_path(p_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.photos p where p.path = p_path and p.user_id = auth.uid());
$$;

-- Reserva una foto antes de subir el archivo: comprueba permisos y tope y devuelve el id y la ruta donde el servidor
-- debe subirla. Para la foto de perfil reemplaza a la anterior y devuelve old_path para que el servidor borre el archivo.
create or replace function public.reserve_photo(p_kind text, p_subject_id uuid, p_group_id uuid, p_bytes integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid := gen_random_uuid();
  v_path text;
  v_old text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_kind not in ('subject', 'class', 'profile') then
    return jsonb_build_object('ok', false, 'reason', 'bad_kind');
  end if;
  if p_bytes is null or p_bytes < 1 or p_bytes > 600000 then
    return jsonb_build_object('ok', false, 'reason', 'bad_size');
  end if;
  v_path := v_uid::text || '/' || v_id::text || '.jpg';

  if p_kind = 'subject' then
    if p_subject_id is null or p_group_id is not null
       or not exists (select 1 from public.subjects where id = p_subject_id and user_id = v_uid) then
      return jsonb_build_object('ok', false, 'reason', 'not_found');
    end if;
  elsif p_kind = 'class' then
    if p_group_id is null or p_subject_id is not null
       or not exists (select 1 from public.study_groups g where g.id = p_group_id and g.creator_id = v_uid and g.is_class)
       or not exists (select 1 from public.teachers where user_id = v_uid) then
      return jsonb_build_object('ok', false, 'reason', 'not_teacher');
    end if;
  else
    if p_subject_id is not null or p_group_id is not null then
      return jsonb_build_object('ok', false, 'reason', 'bad_kind');
    end if;
    select path into v_old from public.photos where user_id = v_uid and kind = 'profile';
    delete from public.photos where user_id = v_uid and kind = 'profile';
  end if;

  begin
    insert into public.photos (id, user_id, kind, subject_id, group_id, path, bytes)
    values (v_id, v_uid, p_kind, case when p_kind = 'subject' then p_subject_id end,
            case when p_kind = 'class' then p_group_id end, v_path, p_bytes);
  exception when sqlstate '54000' then
    return jsonb_build_object('ok', false, 'reason', 'too_many');
  end;

  if p_kind = 'profile' then
    insert into public.public_profiles (user_id) values (v_uid) on conflict (user_id) do nothing;
    update public.public_profiles set photo_id = v_id where user_id = v_uid;
  end if;
  return jsonb_build_object('ok', true, 'id', v_id, 'path', v_path, 'old_path', v_old);
end;
$$;

-- Borra la fila de una foto propia (y quita la foto de perfil si era esa). Devuelve la ruta para que el servidor borre el archivo.
create or replace function public.discard_photo(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_path text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  delete from public.photos where id = p_id and user_id = v_uid returning path into v_path;
  if v_path is null then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  return jsonb_build_object('ok', true, 'path', v_path);
end;
$$;

-- Lista de fotos de una materia propia (p_subject_id) o de una clase a la que perteneces (p_group_id).
create or replace function public.list_photos(p_subject_id uuid, p_group_id uuid)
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
  if (p_subject_id is null) = (p_group_id is null) then
    return jsonb_build_object('ok', false, 'reason', 'bad_kind');
  end if;
  if p_subject_id is not null then
    if not exists (select 1 from public.subjects where id = p_subject_id and user_id = v_uid) then
      return jsonb_build_object('ok', false, 'reason', 'not_found');
    end if;
    return jsonb_build_object('ok', true, 'photos', (
      select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'bytes', p.bytes, 'created_at', p.created_at)
                                order by p.created_at, p.id), '[]'::jsonb)
      from public.photos p where p.kind = 'subject' and p.subject_id = p_subject_id and p.user_id = v_uid));
  end if;
  if not exists (select 1 from public.group_members m
                 join public.study_groups g on g.id = m.group_id and g.is_class
                 where m.group_id = p_group_id and m.user_id = v_uid and m.status = 'active') then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  return jsonb_build_object('ok', true, 'photos', (
    select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'bytes', p.bytes, 'created_at', p.created_at,
                                                 'mine', p.user_id = v_uid) order by p.created_at, p.id), '[]'::jsonb)
    from public.photos p where p.kind = 'class' and p.group_id = p_group_id));
end;
$$;

-- Ruta del archivo de una foto, solo si la persona puede verla.
create or replace function public.photo_path(p_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select p.path from public.photos p where p.id = p_id and public.can_read_photo(p.path);
$$;

-- Rutas de TODAS las fotos de la persona (para borrar los archivos antes de borrar la cuenta) y de las
-- fotos de una clase propia (para borrarlos antes de salir de ella o borrarla).
create or replace function public.my_photo_paths()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(p.path order by p.created_at), '[]'::jsonb)
  from public.photos p where p.user_id = auth.uid();
$$;

create or replace function public.class_photo_paths(p_group_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(p.path order by p.created_at), '[]'::jsonb)
  from public.photos p
  join public.study_groups g on g.id = p.group_id
  where p.group_id = p_group_id and g.creator_id = auth.uid();
$$;

-- Storage: bucket privado y reglas. Leer: solo si can_read_photo; subir: solo a una ruta reservada por la persona;
-- borrar: solo dentro de su carpeta. No se puede reemplazar ni listar archivos de otras personas.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fotos', 'fotos', false, 614400, array['image/jpeg'])
on conflict (id) do update
  set public = false, file_size_limit = 614400, allowed_mime_types = array['image/jpeg'];

drop policy if exists "fotos_select" on storage.objects;
create policy "fotos_select" on storage.objects
  for select to authenticated
  using (bucket_id = 'fotos' and public.can_read_photo(name));

drop policy if exists "fotos_insert" on storage.objects;
create policy "fotos_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'fotos' and public.owns_photo_path(name));

drop policy if exists "fotos_delete" on storage.objects;
create policy "fotos_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'fotos' and (storage.foldername(name))[1] = (select auth.uid())::text);

revoke all on function public.can_see_profile_photo(uuid) from public, anon, authenticated;
revoke all on function public.profile_photo_for_viewer(uuid) from public, anon, authenticated;
revoke all on function public.can_read_photo(text) from public, anon, authenticated;
revoke all on function public.owns_photo_path(text) from public, anon, authenticated;
revoke all on function public.reserve_photo(text, uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.discard_photo(uuid) from public, anon, authenticated;
revoke all on function public.list_photos(uuid, uuid) from public, anon, authenticated;
revoke all on function public.photo_path(uuid) from public, anon, authenticated;
revoke all on function public.my_photo_paths() from public, anon, authenticated;
revoke all on function public.class_photo_paths(uuid) from public, anon, authenticated;
-- Estas dos las usa la regla de Storage con el rol de la persona; las demás de la lista, la app.
grant execute on function public.can_read_photo(text) to authenticated;
grant execute on function public.owns_photo_path(text) to authenticated;
grant execute on function public.reserve_photo(text, uuid, uuid, integer) to authenticated;
grant execute on function public.discard_photo(uuid) to authenticated;
grant execute on function public.list_photos(uuid, uuid) to authenticated;
grant execute on function public.photo_path(uuid) to authenticated;
grant execute on function public.my_photo_paths() to authenticated;
grant execute on function public.class_photo_paths(uuid) to authenticated;
-- ---------------------------------------------------------------------
-- 12.4 Cuestionarios (sin IA)
-- ---------------------------------------------------------------------
-- Un cuestionario es de una persona (user_id). Con group_id = null es personal (con materia opcional); con
-- group_id de una clase es un cuestionario de clase: lo publica el maestro y lo contestan los alumnos. Tipos de
-- pregunta: choice (opción múltiple, 2 a 5 opciones, answer = índice desde 0), true_false (answer = true/false),
-- short (respuesta corta, answer = lista de 1 a 5 textos aceptados; se compara sin mayúsculas, acentos ni
-- espacios de más) y open (abierta: el alumno se autoevalúa y NO cuenta en la calificación ni en el rango).
-- Las respuestas correctas solo las ve quien creó el cuestionario; un alumno las recibe hasta después de contestar.
-- Topes: 30 cuestionarios personales por cuenta, 30 por clase y 50 preguntas por cuestionario.
create table if not exists public.quizzes (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  title      text not null check (char_length(title) between 1 and 80 and title = btrim(title)),
  subject_id uuid,
  group_id   uuid references public.study_groups (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (subject_id, user_id) references public.subjects (id, user_id) on delete set null (subject_id),
  check (group_id is null or subject_id is null)
);

create index if not exists quizzes_user_idx on public.quizzes (user_id);
create index if not exists quizzes_group_idx on public.quizzes (group_id) where group_id is not null;

create table if not exists public.quiz_questions (
  id       uuid primary key default gen_random_uuid(),
  quiz_id  uuid not null references public.quizzes (id) on delete cascade,
  position smallint not null check (position between 1 and 50),
  kind     text not null check (kind in ('choice', 'true_false', 'short', 'open')),
  prompt   text not null check (char_length(btrim(prompt)) between 1 and 500),
  options  jsonb,
  answer   jsonb not null,
  unique (quiz_id, position)
);

-- Un renglón por persona y cuestionario: cuántas veces lo contestó y su mejor y última calificación (%).
create table if not exists public.quiz_results (
  quiz_id   uuid not null references public.quizzes (id) on delete cascade,
  user_id   uuid not null references public.profiles (id) on delete cascade,
  attempts  integer not null default 0,
  best_pct  smallint,
  last_pct  smallint,
  last_at   timestamptz not null default now(),
  primary key (quiz_id, user_id)
);

-- Puntos de rango ganados con cuestionarios: aprobar (70 % o más) un cuestionario con al menos 5 preguntas
-- calificables cuenta como 1 tarea completada, solo la primera vez que se aprueba ese cuestionario y hasta 3 por día
-- (hora de Ciudad de México). No lleva llave foránea al cuestionario para que borrar el cuestionario no quite rango.
create table if not exists public.quiz_credits (
  user_id     uuid not null references public.profiles (id) on delete cascade,
  quiz_id     uuid not null,
  credited_on date not null,
  created_at  timestamptz not null default now(),
  primary key (user_id, quiz_id)
);

create index if not exists quiz_credits_day_idx on public.quiz_credits (user_id, credited_on);

alter table public.quizzes        enable row level security;
alter table public.quiz_questions enable row level security;
alter table public.quiz_results   enable row level security;
alter table public.quiz_credits   enable row level security;
revoke all on table public.quizzes, public.quiz_questions, public.quiz_results, public.quiz_credits from anon, authenticated;

-- La vista del rango (security_invoker) necesita leer los puntos propios.
grant select on table public.quiz_credits to authenticated;
drop policy if exists "quiz_credits_select_own" on public.quiz_credits;
create policy "quiz_credits_select_own" on public.quiz_credits
  for select to authenticated using (user_id = (select auth.uid()));

-- Tareas completadas + cuestionarios aprobados de una persona (lo que cuenta para el rango). Uso interno: las
-- demás funciones la llaman; la app no puede pedir el conteo de otra persona.
create or replace function public.completed_count(p_user uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select ((select count(*) from public.tasks t where t.user_id = p_user and t.status = 'completed')
        + (select count(*) from public.quiz_credits c where c.user_id = p_user))::integer;
$$;

revoke all on function public.completed_count(uuid) from public, anon, authenticated;

-- Misma vista de la fase 1 con una suma más (cuestionarios aprobados).
create or replace view public.user_progress
with (security_invoker = true) as
with done as (
  select user_id, count(*)::int as completed_tasks
  from public.tasks
  where status = 'completed'
  group by user_id
),
credits as (
  select user_id, count(*)::int as quiz_points
  from public.quiz_credits
  group by user_id
),
base as (
  select p.id as user_id, coalesce(d.completed_tasks, 0) + coalesce(c.quiz_points, 0) as completed_tasks
  from public.profiles p
  left join done d on d.user_id = p.id
  left join credits c on c.user_id = p.id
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

-- Texto de una respuesta corta sin mayúsculas, acentos ni espacios de más (para compararlas).
create or replace function public.quiz_norm(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select btrim(regexp_replace(lower(translate(coalesce(p_text, ''),
    'ÁÀÄÂÃáàäâãÉÈËÊéèëêÍÌÏÎíìïîÓÒÖÔÕóòöôõÚÙÜÛúùüûÑñ',
    'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuNn')), '\s+', ' ', 'g'));
$$;

-- Revisa la lista de preguntas que llega de la app. Devuelve null si está bien o un texto con el motivo.
create or replace function public.quiz_questions_problem(p jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  q jsonb;
  v_kind text;
  v_n integer := 0;
  v_graded integer := 0;
  v_opt jsonb;
  v_acc jsonb;
begin
  if p is null or jsonb_typeof(p) is distinct from 'array' then return 'bad_questions'; end if;
  if jsonb_array_length(p) < 1 then return 'no_questions'; end if;
  if jsonb_array_length(p) > 50 then return 'too_many_questions'; end if;
  for q in select * from jsonb_array_elements(p) loop
    v_n := v_n + 1;
    if jsonb_typeof(q) is distinct from 'object' then return 'bad_questions'; end if;
    v_kind := q ->> 'kind';
    if v_kind is null or v_kind not in ('choice', 'true_false', 'short', 'open') then return 'bad_kind'; end if;
    if jsonb_typeof(q -> 'prompt') is distinct from 'string' then return 'bad_prompt'; end if;
    if char_length(btrim(q ->> 'prompt')) not between 1 and 500 then return 'bad_prompt'; end if;
    if v_kind = 'choice' then
      if jsonb_typeof(q -> 'options') is distinct from 'array' then return 'bad_options'; end if;
      if jsonb_array_length(q -> 'options') not between 2 and 5 then return 'bad_options'; end if;
      for v_opt in select * from jsonb_array_elements(q -> 'options') loop
        if jsonb_typeof(v_opt) is distinct from 'string' then return 'bad_options'; end if;
        if char_length(btrim(v_opt #>> '{}')) not between 1 and 200 then return 'bad_options'; end if;
      end loop;
      if jsonb_typeof(q -> 'answer') is distinct from 'number' then return 'bad_answer'; end if;
      if (q ->> 'answer') !~ '^[0-9]$' then return 'bad_answer'; end if;
      if (q ->> 'answer')::integer >= jsonb_array_length(q -> 'options') then return 'bad_answer'; end if;
      v_graded := v_graded + 1;
    elsif v_kind = 'true_false' then
      if jsonb_typeof(q -> 'answer') is distinct from 'boolean' then return 'bad_answer'; end if;
      v_graded := v_graded + 1;
    elsif v_kind = 'short' then
      v_acc := q -> 'answer';
      if jsonb_typeof(v_acc) is distinct from 'array' then return 'bad_answer'; end if;
      if jsonb_array_length(v_acc) not between 1 and 5 then return 'bad_answer'; end if;
      for v_opt in select * from jsonb_array_elements(v_acc) loop
        if jsonb_typeof(v_opt) is distinct from 'string' then return 'bad_answer'; end if;
        if char_length(public.quiz_norm(v_opt #>> '{}')) not between 1 and 100 then return 'bad_answer'; end if;
      end loop;
      v_graded := v_graded + 1;
    else
      if jsonb_typeof(q -> 'answer') is distinct from 'string' then return 'bad_answer'; end if;
      if char_length(btrim(q ->> 'answer')) not between 1 and 500 then return 'bad_answer'; end if;
    end if;
  end loop;
  return null;
end;
$$;

-- Crea o reemplaza un cuestionario (p_id null = nuevo). p_group_id = clase propia (solo maestro) o null = personal.
-- Al reemplazar, las preguntas se escriben de nuevo (las calificaciones guardadas se conservan).
create or replace function public.save_quiz(p_id uuid, p_title text, p_subject_id uuid, p_group_id uuid, p_questions jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_title text := btrim(regexp_replace(coalesce(p_title, ''), '\s+', ' ', 'g'));
  v_problem text;
  v_id uuid;
  v_q jsonb;
  v_pos integer := 0;
  v_old public.quizzes%rowtype;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if char_length(v_title) < 1 or char_length(v_title) > 80 then
    return jsonb_build_object('ok', false, 'reason', 'bad_title');
  end if;
  v_problem := public.quiz_questions_problem(p_questions);
  if v_problem is not null then
    return jsonb_build_object('ok', false, 'reason', v_problem);
  end if;
  if p_group_id is not null and p_subject_id is not null then
    return jsonb_build_object('ok', false, 'reason', 'bad_scope');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('topes:' || v_uid::text, 0));

  if p_id is not null then
    select * into v_old from public.quizzes where id = p_id and user_id = v_uid;
    if not found then
      return jsonb_build_object('ok', false, 'reason', 'not_found');
    end if;
    -- Un cuestionario no cambia de personal a clase ni de clase en clase.
    if v_old.group_id is distinct from p_group_id then
      return jsonb_build_object('ok', false, 'reason', 'bad_scope');
    end if;
  end if;

  if p_group_id is not null then
    if not exists (select 1 from public.teachers where user_id = v_uid)
       or not exists (select 1 from public.study_groups g where g.id = p_group_id and g.creator_id = v_uid and g.is_class) then
      return jsonb_build_object('ok', false, 'reason', 'not_teacher');
    end if;
  elsif p_subject_id is not null
        and not exists (select 1 from public.subjects where id = p_subject_id and user_id = v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  if p_id is null then
    if p_group_id is null and (select count(*) from public.quizzes where user_id = v_uid and group_id is null) >= 30 then
      return jsonb_build_object('ok', false, 'reason', 'too_many_quizzes');
    end if;
    if p_group_id is not null and (select count(*) from public.quizzes where group_id = p_group_id) >= 30 then
      return jsonb_build_object('ok', false, 'reason', 'too_many_quizzes');
    end if;
    insert into public.quizzes (user_id, title, subject_id, group_id)
    values (v_uid, v_title, p_subject_id, p_group_id) returning id into v_id;
  else
    v_id := p_id;
    update public.quizzes set title = v_title, subject_id = p_subject_id, updated_at = now() where id = v_id;
    delete from public.quiz_questions where quiz_id = v_id;
  end if;

  for v_q in select * from jsonb_array_elements(p_questions) loop
    v_pos := v_pos + 1;
    insert into public.quiz_questions (quiz_id, position, kind, prompt, options, answer)
    values (v_id, v_pos, v_q ->> 'kind', btrim(v_q ->> 'prompt'),
            case when v_q ->> 'kind' = 'choice' then v_q -> 'options' end, v_q -> 'answer');
  end loop;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

create or replace function public.delete_quiz(p_id uuid)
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
  delete from public.quizzes where id = p_id and user_id = v_uid;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Lista de cuestionarios: p_group_id = los de una clase a la que perteneces; si no, los personales (con p_subject_id
-- se filtran por materia). Cada uno trae cuántas preguntas tiene, cuántas se califican y tu mejor y última calificación.
create or replace function public.list_quizzes(p_group_id uuid, p_subject_id uuid)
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
  if p_group_id is not null
     and not exists (select 1 from public.group_members m
                     join public.study_groups g on g.id = m.group_id and g.is_class
                     where m.group_id = p_group_id and m.user_id = v_uid and m.status = 'active') then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  return jsonb_build_object('ok', true, 'quizzes', (
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', z.id, 'title', z.title, 'subject_id', z.subject_id, 'group_id', z.group_id,
             'is_owner', z.user_id = v_uid,
             'questions', (select count(*) from public.quiz_questions q where q.quiz_id = z.id),
             'graded', (select count(*) from public.quiz_questions q where q.quiz_id = z.id and q.kind <> 'open'),
             'attempts', coalesce(r.attempts, 0), 'best_pct', r.best_pct, 'last_pct', r.last_pct
           ) order by z.created_at, z.id), '[]'::jsonb)
    from public.quizzes z
    left join public.quiz_results r on r.quiz_id = z.id and r.user_id = v_uid
    where (p_group_id is not null and z.group_id = p_group_id)
       or (p_group_id is null and z.group_id is null and z.user_id = v_uid
           and (p_subject_id is null or z.subject_id = p_subject_id))
  ));
end;
$$;

-- Un cuestionario con sus preguntas. Quien lo creó recibe también las respuestas correctas; un alumno de la clase no.
create or replace function public.get_quiz(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  z public.quizzes%rowtype;
  v_owner boolean;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  select * into z from public.quizzes where id = p_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  v_owner := z.user_id = v_uid;
  if not v_owner and (z.group_id is null or not exists (
       select 1 from public.group_members m where m.group_id = z.group_id and m.user_id = v_uid and m.status = 'active')) then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  return jsonb_build_object('ok', true, 'id', z.id, 'title', z.title, 'subject_id', z.subject_id,
    'group_id', z.group_id, 'is_owner', v_owner,
    'questions', (
      select coalesce(jsonb_agg(
               jsonb_build_object('id', q.id, 'kind', q.kind, 'prompt', q.prompt, 'options', q.options)
               || case when v_owner then jsonb_build_object('answer', q.answer) else '{}'::jsonb end
               order by q.position), '[]'::jsonb)
      from public.quiz_questions q where q.quiz_id = z.id));
end;
$$;

-- Contesta un cuestionario. p_answers = { "<id de pregunta>": respuesta } (choice: índice; true_false: true/false; short:
-- texto; open: 'knew' o 'missed', no se califica). Devuelve la calificación, qué estuvo bien y la respuesta correcta de
-- cada pregunta, y si ganó 1 punto de rango (credit: earned | already | daily_cap | too_short | low_score | none).
create or replace function public.submit_quiz(p_id uuid, p_answers jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_tz constant text := 'America/Mexico_City';
  v_uid uuid := auth.uid();
  z public.quizzes%rowtype;
  q record;
  v_given jsonb;
  v_ok boolean;
  v_correct integer := 0;
  v_graded integer := 0;
  v_pct integer;
  v_results jsonb := '[]'::jsonb;
  v_today date := (now() at time zone c_tz)::date;
  v_credit text := 'none';
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_answers is null or jsonb_typeof(p_answers) is distinct from 'object' then
    return jsonb_build_object('ok', false, 'reason', 'bad_answers');
  end if;
  select * into z from public.quizzes where id = p_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if z.group_id is null then
    if z.user_id <> v_uid then
      return jsonb_build_object('ok', false, 'reason', 'not_found');
    end if;
  else
    if z.user_id = v_uid then
      return jsonb_build_object('ok', false, 'reason', 'own_class_quiz');
    end if;
    if not exists (select 1 from public.group_members m
                   where m.group_id = z.group_id and m.user_id = v_uid and m.status = 'active') then
      return jsonb_build_object('ok', false, 'reason', 'not_found');
    end if;
  end if;

  for q in select * from public.quiz_questions where quiz_id = z.id order by position loop
    v_given := p_answers -> q.id::text;
    if q.kind = 'open' then
      v_results := v_results || jsonb_build_array(jsonb_build_object('id', q.id, 'correct', null, 'expected', q.answer));
      continue;
    end if;
    v_graded := v_graded + 1;
    v_ok := case q.kind
      when 'choice' then v_given is not null and jsonb_typeof(v_given) = 'number' and v_given = q.answer
      when 'true_false' then v_given is not null and jsonb_typeof(v_given) = 'boolean' and v_given = q.answer
      else v_given is not null and jsonb_typeof(v_given) = 'string'
           and exists (select 1 from jsonb_array_elements_text(q.answer) a
                       where public.quiz_norm(a) = public.quiz_norm(v_given #>> '{}'))
    end;
    if v_ok then v_correct := v_correct + 1; end if;
    v_results := v_results || jsonb_build_array(jsonb_build_object('id', q.id, 'correct', v_ok, 'expected', q.answer));
  end loop;

  if v_graded = 0 then
    return jsonb_build_object('ok', true, 'correct', 0, 'graded', 0, 'pct', null, 'credit', 'none', 'results', v_results);
  end if;
  v_pct := round(100.0 * v_correct / v_graded);

  insert into public.quiz_results (quiz_id, user_id, attempts, best_pct, last_pct, last_at)
  values (z.id, v_uid, 1, v_pct, v_pct, now())
  on conflict (quiz_id, user_id) do update
    set attempts = public.quiz_results.attempts + 1,
        best_pct = greatest(coalesce(public.quiz_results.best_pct, 0), excluded.best_pct),
        last_pct = excluded.last_pct,
        last_at = now();

  if exists (select 1 from public.quiz_credits where user_id = v_uid and quiz_id = z.id) then
    v_credit := 'already';
  elsif v_graded < 5 then
    v_credit := 'too_short';
  elsif v_pct < 70 then
    v_credit := 'low_score';
  else
    perform pg_advisory_xact_lock(hashtextextended('creditos:' || v_uid::text, 0));
    if (select count(*) from public.quiz_credits where user_id = v_uid and credited_on = v_today) >= 3 then
      v_credit := 'daily_cap';
    else
      insert into public.quiz_credits (user_id, quiz_id, credited_on) values (v_uid, z.id, v_today)
      on conflict do nothing;
      v_credit := 'earned';
    end if;
  end if;

  return jsonb_build_object('ok', true, 'correct', v_correct, 'graded', v_graded, 'pct', v_pct,
                            'credit', v_credit, 'results', v_results);
end;
$$;

-- Resultados de una clase para su maestro: por cuestionario publicado, la mejor y última calificación de cada alumno.
-- Solo salen alumnos que aceptaron el aviso de privacidad versión 6; los demás salen con shared = false («Sin datos»).
create or replace function public.class_quiz_results(p_group_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c_min_notice constant integer := 6;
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
  if not exists (select 1 from public.study_groups g where g.id = p_group_id and g.creator_id = v_uid and g.is_class) then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  return jsonb_build_object(
    'ok', true,
    'quizzes', (
      select coalesce(jsonb_agg(jsonb_build_object('id', z.id, 'title', z.title,
               'graded', (select count(*) from public.quiz_questions q where q.quiz_id = z.id and q.kind <> 'open'))
               order by z.created_at, z.id), '[]'::jsonb)
      from public.quizzes z where z.group_id = p_group_id),
    'students', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', m.id,
               'nickname', case when public.nickname_is_clean(pp.nickname) then pp.nickname end,
               'avatar', pp.avatar,
               'shared', coalesce(os.notice_version, 0) >= c_min_notice,
               'results', case when coalesce(os.notice_version, 0) >= c_min_notice then (
                 select coalesce(jsonb_agg(jsonb_build_object('quiz_id', r.quiz_id, 'attempts', r.attempts,
                          'best_pct', r.best_pct, 'last_pct', r.last_pct) order by z2.created_at, z2.id), '[]'::jsonb)
                 from public.quiz_results r
                 join public.quizzes z2 on z2.id = r.quiz_id and z2.group_id = p_group_id
                 where r.user_id = m.user_id) end
             ) order by m.joined_at, m.id), '[]'::jsonb)
      from public.group_members m
      join public.online_settings os on os.user_id = m.user_id and os.online_enabled
      left join public.public_profiles pp on pp.user_id = m.user_id
      where m.group_id = p_group_id and m.status = 'active' and m.user_id <> v_uid)
  );
end;
$$;

revoke all on function public.quiz_norm(text) from public, anon, authenticated;
revoke all on function public.quiz_questions_problem(jsonb) from public, anon, authenticated;
revoke all on function public.save_quiz(uuid, text, uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.delete_quiz(uuid) from public, anon, authenticated;
revoke all on function public.list_quizzes(uuid, uuid) from public, anon, authenticated;
revoke all on function public.get_quiz(uuid) from public, anon, authenticated;
revoke all on function public.submit_quiz(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.class_quiz_results(uuid) from public, anon, authenticated;
grant execute on function public.save_quiz(uuid, text, uuid, uuid, jsonb) to authenticated;
grant execute on function public.delete_quiz(uuid) to authenticated;
grant execute on function public.list_quizzes(uuid, uuid) to authenticated;
grant execute on function public.get_quiz(uuid) to authenticated;
grant execute on function public.submit_quiz(uuid, jsonb) to authenticated;
grant execute on function public.class_quiz_results(uuid) to authenticated;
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
           'avatar', pp.avatar, 'photo', public.profile_photo_for_viewer(os.user_id), 'rank_id', r.id, 'rank_name', r.name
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
      select public.completed_count(os.user_id)
    )
    order by rk.min_tasks desc
    limit 1
  ) r on true
  where f.status = 'accepted' and v_uid in (f.requester_id, f.addressee_id);

  return v_list;
end;
$$;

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
             'photo', public.profile_photo_for_viewer(m.user_id),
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
        select public.completed_count(m.user_id)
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
           'avatar', pp.avatar, 'photo', public.profile_photo_for_viewer(rk.user_id), 'rank_id', r.id, 'rank_name', r.name,
           'tasks', rk.score, 'is_me', rk.user_id = v_uid
         ) order by rk.pos, (rk.user_id = v_uid) desc, pp.nickname, rk.user_id), '[]'::jsonb)
  into v_rows
  from ranked rk
  left join public.public_profiles pp on pp.user_id = rk.user_id
  left join lateral (
    select rr.id, rr.name
    from public.ranks rr
    where rr.min_tasks <= (
      select public.completed_count(rk.user_id)
    )
    order by rr.min_tasks desc
    limit 1
  ) r on true;

  return jsonb_build_object('ok', true, 'joined', true, 'month', to_char(v_local_start, 'YYYY-MM'),
                            'daily_cap', v_cap, 'rows', v_rows);
end;
$$;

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
  if p_reason is null or p_reason not in ('offensive_nickname', 'harassment', 'spam', 'impersonation', 'inappropriate_photo', 'other') then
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
  if p_reason is null or p_reason not in ('offensive_nickname', 'harassment', 'spam', 'impersonation', 'inappropriate_photo', 'other') then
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


-- Permisos de las funciones que se vuelven a definir (los mismos de antes).
revoke all on function public.list_friends() from public, anon, authenticated;
revoke all on function public.list_group_members(uuid) from public, anon, authenticated;
revoke all on function public.get_friends_ranking() from public, anon, authenticated;
grant execute on function public.list_friends() to authenticated;
grant execute on function public.list_group_members(uuid) to authenticated;
grant execute on function public.get_friends_ranking() to authenticated;
revoke all on function public.report_friend(uuid, text) from public, anon, authenticated;
revoke all on function public.report_group_member(uuid, text) from public, anon, authenticated;
grant execute on function public.report_friend(uuid, text) to authenticated;
grant execute on function public.report_group_member(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- 12.5 Renombrar y borrar grupos y clases (solo su creador)
-- ---------------------------------------------------------------------
-- Borrar: se van los miembros, las tareas de clase, los cuestionarios y las fotos de esa clase. Las tareas que los
-- alumnos ya agregaron se quedan como tareas normales (class_task_id pasa a null). Devuelve las rutas de las fotos de la
-- clase para que el servidor borre los archivos.
create or replace function public.rename_group(p_group_id uuid, p_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.study_groups where id = p_group_id and creator_id = v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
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
  update public.study_groups set name = v_name where id = p_group_id;
  return jsonb_build_object('ok', true, 'name', v_name);
end;
$$;

create or replace function public.delete_group(p_group_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_paths jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.study_groups where id = p_group_id and creator_id = v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  select coalesce(jsonb_agg(path), '[]'::jsonb) into v_paths from public.photos where group_id = p_group_id;
  delete from public.study_groups where id = p_group_id;
  return jsonb_build_object('ok', true, 'paths', v_paths);
end;
$$;

-- Borrar una materia propia: sus tareas se quedan sin materia, sus cuestionarios también, y sus fotos se borran.
-- Devuelve las rutas de esas fotos para que el servidor borre los archivos.
create or replace function public.delete_subject(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_paths jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.subjects where id = p_id and user_id = v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  select coalesce(jsonb_agg(path), '[]'::jsonb) into v_paths from public.photos where subject_id = p_id and user_id = v_uid;
  delete from public.subjects where id = p_id and user_id = v_uid;
  return jsonb_build_object('ok', true, 'paths', v_paths);
end;
$$;

revoke all on function public.delete_subject(uuid) from public, anon, authenticated;
grant execute on function public.delete_subject(uuid) to authenticated;

revoke all on function public.rename_group(uuid, text) from public, anon, authenticated;
revoke all on function public.delete_group(uuid) from public, anon, authenticated;
grant execute on function public.rename_group(uuid, text) to authenticated;
grant execute on function public.delete_group(uuid) to authenticated;

-- Verificación: todas las filas deben decir true.
select comprobacion, ok from (
  select 1 as n, 'Hay 9 técnicas de estudio' as comprobacion,
         (select count(*) from public.study_techniques) = 9 as ok
  union all
  select 2, 'Existen las 7 tablas nuevas y todas tienen RLS',
         (select count(*) from pg_tables where schemaname = 'public' and tablename in ('subjects','task_steps','photos','quizzes','quiz_questions','quiz_results','quiz_credits') and rowsecurity) = 7
  union all
  select 3, 'tasks.subject_id y public_profiles.photo_id existen',
         (select count(*) from information_schema.columns where table_schema = 'public' and ((table_name = 'tasks' and column_name = 'subject_id') or (table_name = 'public_profiles' and column_name = 'photo_id'))) = 2
  union all
  select 4, 'recall_cards tiene box, next_review y last_reviewed_at',
         (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'recall_cards' and column_name in ('box','next_review','last_reviewed_at')) = 3
  union all
  select 5, 'El bucket «fotos» es privado, solo JPEG y de máximo 600 KB',
         exists (select 1 from storage.buckets where id = 'fotos' and not public and file_size_limit = 614400 and allowed_mime_types = array['image/jpeg'])
  union all
  select 6, 'Las 3 reglas de Storage existen',
         (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname in ('fotos_select','fotos_insert','fotos_delete')) = 3
  union all
  select 7, 'Las funciones nuevas existen, usan search_path vacío y anon no las ejecuta',
         (select count(*) from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname = 'public' and p.prosecdef and p.proconfig[1] = 'search_path=""'
      and p.proname in ('reserve_photo','discard_photo','list_photos','photo_path','my_photo_paths','class_photo_paths','save_quiz','list_quizzes','get_quiz','submit_quiz','delete_quiz','class_quiz_results','rename_group','delete_group','delete_subject')
      and not has_function_privilege('anon', p.oid, 'execute') and has_function_privilege('authenticated', p.oid, 'execute')) = 15
  union all
  select 8, 'completed_count y los ayudantes internos no los puede ejecutar la app',
         not has_function_privilege('authenticated', 'public.completed_count(uuid)', 'execute') and not has_function_privilege('authenticated', 'public.can_see_profile_photo(uuid)', 'execute') and not has_function_privilege('authenticated', 'public.profile_photo_for_viewer(uuid)', 'execute')
  union all
  select 9, 'El rango ya cuenta los cuestionarios aprobados (user_progress, list_friends, list_group_members, get_friends_ranking)',
         position('quiz_credits' in pg_get_viewdef('public.user_progress'::regclass)) > 0
   and position('completed_count' in pg_get_functiondef('public.list_friends()'::regprocedure)) > 0
   and position('completed_count' in pg_get_functiondef('public.list_group_members(uuid)'::regprocedure)) > 0
   and position('completed_count' in pg_get_functiondef('public.get_friends_ranking()'::regprocedure)) > 0
  union all
  select 10, 'Las listas de amigos y miembros ya traen la foto de perfil',
         position('profile_photo_for_viewer' in pg_get_functiondef('public.list_friends()'::regprocedure)) > 0
   and position('profile_photo_for_viewer' in pg_get_functiondef('public.list_group_members(uuid)'::regprocedure)) > 0
   and position('profile_photo_for_viewer' in pg_get_functiondef('public.get_friends_ranking()'::regprocedure)) > 0
  union all
  select 11, 'user_reports acepta inappropriate_photo',
         position('inappropriate_photo' in pg_get_constraintdef((select oid from pg_constraint where conname = 'user_reports_reason_check'))) > 0
  union all
  select 12, 'Las tablas nuevas no se pueden leer directo desde la app (solo quiz_credits en lectura)',
         not has_table_privilege('authenticated', 'public.photos', 'select') and not has_table_privilege('authenticated', 'public.quizzes', 'select') and not has_table_privilege('authenticated', 'public.quiz_questions', 'select') and not has_table_privilege('authenticated', 'public.quiz_results', 'select') and has_table_privilege('authenticated', 'public.quiz_credits', 'select') and not has_table_privilege('authenticated', 'public.quiz_credits', 'insert')
) v order by n;
