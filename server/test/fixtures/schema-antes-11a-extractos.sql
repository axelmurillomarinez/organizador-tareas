-- Extractos del schema ANTES de la fase 11A (clases y maestros): pass_group_on, join_group y list_groups,
-- tal como los trae la migración de la fase 7. parity7.test.mjs los usa para comprobar que esa migración
-- sigue siendo el bloque de entonces aunque el schema ya tenga las versiones con clases.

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
