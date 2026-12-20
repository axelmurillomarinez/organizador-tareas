-- Fase 9D: caracteres permitidos en nombres de grupo y contraseña para borrar la cuenta (seguridad).
-- Qué hace:
--   1. Activa pgcrypto en el esquema «extensions» (Supabase ya lo trae: si ya está, no hace nada).
--   2. Quita la función delete_my_account() SIN contraseña y crea delete_my_account(p_password). Es un
--      cambio de función, no de datos. Si la dejara, cualquiera con una sesión robada podría seguir
--      borrando la cuenta llamando directo a Supabase sin la contraseña.
--   3. Agrega la tabla account_delete_attempts (vacía; cuenta las contraseñas incorrectas de los
--      últimos 15 minutos; tope de 5).
--   4. Agrega las funciones group_name_is_valid y enforce_group_name y un disparador en study_groups que
--      solo mira los nombres que se CREAN o se CAMBIAN, y vuelve a definir create_group para pedir esa
--      regla.
-- NO modifica ni borra ninguna fila existente: los grupos que ya tienen un nombre que no cumpla la
-- regla se quedan como están (la regla vale para nombres nuevos).
-- Antes de correrlo puedes ejecutar «diagnostico-fase-9d-solo-lectura.sql», que solo lee: cuántos
-- grupos no cumplirían la regla y si todas las cuentas tienen una contraseña que se pueda comprobar.
-- Es seguro correrlo más de una vez (CREATE ... IF NOT EXISTS / CREATE OR REPLACE / DROP ... IF EXISTS
-- solo de objetos de este archivo).
-- ORDEN: córrelo ANTES de publicar el código de la fase 9D. Entre este SQL y el despliegue, borrar la
-- cuenta falla (el código viejo llama a la función sin contraseña, que ya no existe); es solo un rato.
-- Supabase puede mostrar un aviso de «destructive operations» por los DROP y los REVOKE: es normal.
-- Al final devuelve una tabla de verificación: todas las filas deben decir true.

-- ---------------------------------------------------------------------
-- 1. Nombres de grupo (fase 9D)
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

-- ---------------------------------------------------------------------
-- 2. Borrar la cuenta pide la contraseña (fase 9D)
-- ---------------------------------------------------------------------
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

-- Verificación: todas las filas deben decir true.
select 'pgcrypto funciona (extensions.crypt)' as comprobacion,
       extensions.crypt('prueba', extensions.gen_salt('bf')) is not null as ok
union all
select 'existe delete_my_account(text)', to_regprocedure('public.delete_my_account(text)') is not null
union all
select 'ya NO existe delete_my_account() sin contraseña', to_regprocedure('public.delete_my_account()') is null
union all
select 'existe la tabla account_delete_attempts', to_regclass('public.account_delete_attempts') is not null
union all
select 'existe group_name_is_valid(text)', to_regprocedure('public.group_name_is_valid(text)') is not null
union all
select 'existe el disparador study_groups_name_rule',
       exists (select 1 from pg_trigger where tgname = 'study_groups_name_rule' and not tgisinternal);
