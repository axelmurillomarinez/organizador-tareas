-- Fase 3 del rediseño: «Reportar un error» (menú Configuración).
-- Qué hace:
--   1. Agrega 1 tabla nueva: error_reports (los reportes de error que escriben las personas).
--   2. Agrega 1 índice y 1 función nuevos: submit_error_report (valida el texto y aplica el tope de 5
--      reportes por cuenta cada 24 horas).
-- NO modifica ni borra ninguna fila existente y no redefine ninguna función que ya existía.
-- Es seguro correrlo más de una vez (IF NOT EXISTS / CREATE OR REPLACE).
-- ORDEN: córrelo ANTES de publicar el código de la fase 3. Entre este SQL y el despliegue la app sigue
-- funcionando igual (solo agrega una tabla y una función que el código viejo no usa).
-- Para leer los reportes: Supabase → Table Editor → error_reports (la app no los puede leer).
-- Supabase puede mostrar un aviso de «destructive operations» por los REVOKE: es normal, solo quitan
-- permisos de la tabla y de la función NUEVAS a anon.
-- Al final devuelve una tabla de verificación: todas las filas deben decir true.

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

select n, what, ok from (
  select 1 as n, 'la tabla error_reports existe' as what,
         exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'error_reports') as ok
  union all
  select 2, 'la seguridad por filas (RLS) está activa en error_reports',
         (select relrowsecurity from pg_class where oid = 'public.error_reports'::regclass)
  union all
  select 3, 'anon y authenticated sin acceso directo a error_reports',
         not exists (select 1 from information_schema.role_table_grants
                     where table_schema = 'public' and table_name = 'error_reports'
                       and grantee in ('anon', 'authenticated'))
  union all
  select 4, 'la función submit_error_report existe y es SECURITY DEFINER',
         exists (select 1 from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
                 where ns.nspname = 'public' and p.proname = 'submit_error_report' and p.prosecdef)
  union all
  select 5, 'anon no puede ejecutar submit_error_report',
         not exists (select 1 from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
                     where ns.nspname = 'public' and p.proname = 'submit_error_report'
                       and has_function_privilege('anon', p.oid, 'execute'))
  union all
  select 6, 'authenticated sí puede ejecutarla',
         exists (select 1 from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
                 where ns.nspname = 'public' and p.proname = 'submit_error_report'
                   and has_function_privilege('authenticated', p.oid, 'execute'))
) v order by n;
