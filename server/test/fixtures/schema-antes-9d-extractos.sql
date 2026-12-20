-- Dos trozos del schema.sql de antes de la fase 9D (lo que la migración 7 trae tal cual).
-- Los lee parity7.test.mjs; no se ejecuta en ninguna base de datos.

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
