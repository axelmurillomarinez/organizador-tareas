-- Fase 11C: progreso de la clase para el maestro.
-- Qué hace:
--   1. Agrega 1 función nueva: class_progress (solo lectura). El maestro de una clase ve, de cada alumno,
--      apodo, avatar y el estado de las tareas de clase que ESE alumno agregó a sus tareas (pendiente,
--      en progreso o completada; a tiempo o tarde; verificada). Solo cuentan alumnos que aceptaron el
--      aviso de privacidad versión 5; los demás salen como «sin datos».
--   2. Redefine list_class_tasks (misma firma) para que el maestro vea también completed_count (cuántos
--      alumnos completaron cada tarea). Todo lo demás de esa función queda igual.
-- NO crea ni modifica tablas ni columnas, NO modifica ni borra ninguna fila y no toca otras funciones.
-- Es seguro correrlo más de una vez (CREATE OR REPLACE).
-- REQUISITOS: las migraciones de las fases 11A (clases) y 11B (tareas de clase) ya aplicadas.
-- ORDEN: córrelo ANTES de publicar el código de la fase 11C. Entre este SQL y el despliegue la app sigue
-- funcionando igual (el código viejo ignora completed_count).
-- Supabase puede mostrar un aviso de «destructive operations» por los REVOKE: es normal, solo quitan
-- permisos a anon de la función NUEVA.
-- Al final devuelve una tabla de verificación: todas las filas deben decir true.


-- list_class_tasks: misma función de la fase 11B con una llave más (completed_count).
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

-- Verificación: todas las filas deben decir true.
select comprobacion, ok from (
  select 1 as n, 'class_progress existe, es de solo lectura y usa search_path vacío' as comprobacion,
         exists (select 1 from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
                 where ns.nspname = 'public' and p.proname = 'class_progress'
                   and p.provolatile = 's' and p.prosecdef and p.proconfig[1] = 'search_path=""') as ok
  union all
  select 2, 'anon no puede ejecutar class_progress y authenticated sí',
         not has_function_privilege('anon', 'public.class_progress(uuid)', 'execute')
         and has_function_privilege('authenticated', 'public.class_progress(uuid)', 'execute')
  union all
  select 3, 'list_class_tasks ya trae completed_count',
         position('completed_count' in pg_get_functiondef('public.list_class_tasks(uuid)'::regprocedure)) > 0
  union all
  select 4, 'anon sigue sin poder ejecutar list_class_tasks',
         not has_function_privilege('anon', 'public.list_class_tasks(uuid)', 'execute')
) v order by n;
