-- Kanban (vista por estado): permite guardar task_view = 'kanban' en profiles.
-- Seguro con usuarios existentes: solo amplía los valores permitidos y no cambia ningún dato (las filas que hay,
-- 'list', 'difficulty' o vacío, cumplen la regla nueva). Se puede correr más de una vez.
-- Córrelo en el SQL Editor de Supabase ANTES de desplegar la versión nueva; si no, Kanban funciona pero no se recuerda la elección.
-- Busca la restricción por su contenido, no por su nombre.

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
