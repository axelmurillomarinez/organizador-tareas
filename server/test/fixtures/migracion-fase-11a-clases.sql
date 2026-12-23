-- Fase 11A: clases y maestros (una clase = un grupo con maestro, una materia y su temario en texto).
-- Qué hace:
--   1. Agrega 2 tablas nuevas: teacher_codes (códigos de maestro de un solo uso, solo su hash) y teachers.
--   2. Agrega 2 columnas OPCIONALES a study_groups: is_class (por defecto false) y syllabus (el temario,
--      hasta 5000 caracteres). Todos los grupos que ya existen quedan como grupos normales.
--   3. Agrega 5 funciones nuevas: new_teacher_code (solo para ti, desde este SQL Editor), become_teacher,
--      teacher_state, create_class y set_class_syllabus.
--   4. Vuelve a definir 3 funciones que ya existían: pass_group_on (una clase se borra si su maestro se va,
--      nunca pasa a un alumno), join_group (60 personas en una clase) y list_groups (devuelve is_class y
--      syllabus).
-- NO modifica ni borra ninguna fila existente.
-- Es seguro correrlo más de una vez (IF NOT EXISTS / CREATE OR REPLACE).
-- REQUISITOS: las migraciones de las fases 6, 7 y 9D ya aplicadas.
-- ORDEN: córrelo ANTES de publicar el código de la fase 11A. Entre este SQL y el despliegue la app sigue
-- funcionando igual (solo agrega campos que el código viejo ignora).
-- Supabase puede mostrar un aviso de «destructive operations» por los REVOKE: es normal, solo quitan
-- permisos de las tablas y funciones NUEVAS a anon.
--
-- CÓMO DAR DE ALTA A UN MAESTRO (después de correr esto), en este mismo SQL Editor:
--     select public.new_teacher_code('Maestra Laura');
-- Devuelve un código como ABCD-EFGH-JKLM. Se ve UNA sola vez (en la base solo queda su hash): cópialo y
-- dáselo en privado al maestro. Sirve una vez; el maestro lo escribe en Perfil > «Soy maestro». No lo
-- pegues en un chat ni en el repositorio. Para quitar a un maestro:
--     delete from public.teachers where user_id = '<id del usuario>';
-- Al final devuelve una tabla de verificación: todas las filas deben decir true.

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

-- Funciones que ya existían, ahora con soporte de clases (mismas definiciones que db/schema.sql).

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

-- Verificación: todas las filas deben decir true.
select comprobacion, ok from (
  select 1 as n, '2 tablas nuevas con seguridad por filas (RLS)' as comprobacion,
         (select count(*) from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
          where ns.nspname = 'public' and c.relrowsecurity and c.relname in ('teacher_codes', 'teachers')) = 2 as ok
  union all
  select 2, 'anon y authenticated sin acceso directo a esas tablas',
         not exists (select 1 from information_schema.role_table_grants
                     where table_schema = 'public' and table_name in ('teacher_codes', 'teachers')
                       and grantee in ('anon', 'authenticated'))
  union all
  select 3, 'study_groups tiene las columnas is_class y syllabus',
         (select count(*) from information_schema.columns
          where table_schema = 'public' and table_name = 'study_groups' and column_name in ('is_class', 'syllabus')) = 2
  union all
  select 4, '5 funciones nuevas',
         (select count(*) from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
          where ns.nspname = 'public' and p.proname in ('new_teacher_code', 'become_teacher', 'teacher_state', 'create_class', 'set_class_syllabus')) = 5
  union all
  select 5, 'anon no puede ejecutar ninguna función nueva ni las 3 redefinidas',
         not exists (select 1 from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
                     where ns.nspname = 'public' and p.proname in ('new_teacher_code', 'become_teacher', 'teacher_state', 'create_class', 'set_class_syllabus', 'pass_group_on', 'join_group', 'list_groups')
                       and has_function_privilege('anon', p.oid, 'execute'))
  union all
  select 6, 'new_teacher_code no la puede ejecutar la app (authenticated)',
         not has_function_privilege('authenticated', 'public.new_teacher_code(text)', 'execute')
) v order by n;
