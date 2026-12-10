-- Date de début facultative pour le mode « chaque jour » (assign_per_person et distribute_zikr).
-- p_from absent (null) : comportement inchangé, tout le séjour. Sinon : du jour p_from à la fin du séjour.
-- Les dates du voyage ne changent pas. On supprime puis recrée chaque fonction : un second jeu de
-- paramètres créerait une surcharge ambiguë pour les appels qui n'envoient pas p_from.

drop function if exists public.assign_per_person(uuid, uuid, bigint, text, date, uuid[], jsonb, time_slot);
drop function if exists public.distribute_zikr(uuid, uuid, bigint, text, date, uuid[], time_slot);

create or replace function public.assign_per_person(
  p_ziyara_id uuid, p_zikr_id uuid, p_quantity bigint, p_mode text, p_day date, p_member_ids uuid[],
  p_slot_plan jsonb default null::jsonb, p_slot time_slot default 'anytime'::time_slot, p_from date default null::date)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_mgr uuid; v_zik record; v_zi record; v_members uuid[]; v_k int;
  v_dates date[]; v_qty bigint; v_m uuid; v_d date; v_slot time_slot; v_asg uuid; v_from date;
begin
  if not public.is_cheikh(p_ziyara_id) then raise exception 'Action réservée au gestionnaire'; end if;
  v_mgr := public.current_member_id(p_ziyara_id);

  select array(select distinct x from unnest(p_member_ids) x) into v_members;
  v_k := coalesce(array_length(v_members, 1), 0);
  if v_k = 0 then raise exception 'Sélectionnez au moins un participant'; end if;
  if (select count(*) from public.group_members where ziyara_id = p_ziyara_id and id = any(v_members)) <> v_k then
    raise exception 'Participant invalide';
  end if;

  select * into v_zik from public.zikr_definitions where id = p_zikr_id and ziyara_id = p_ziyara_id;
  if not found then raise exception 'Zikr introuvable'; end if;
  select * into v_zi from public.ziyaras where id = p_ziyara_id;

  if p_slot_plan is not null and jsonb_array_length(p_slot_plan) = 0 then p_slot_plan := null; end if;
  perform public.check_slot_plan(p_slot_plan);
  if p_slot_plan is not null then
    select sum((e->>'qty')::bigint) into v_qty from jsonb_array_elements(p_slot_plan) e;
    v_slot := 'anytime';
  else
    v_qty := p_quantity; v_slot := p_slot;
  end if;
  if v_qty is null or v_qty <= 0 then raise exception 'La quantité par personne doit être strictement positive'; end if;

  if p_mode = 'daily' then
    v_from := coalesce(p_from, v_zi.start_date);
    if v_from < v_zi.start_date or v_from > v_zi.end_date then raise exception 'Date de début hors du séjour'; end if;
    select array_agg(d::date order by d) into v_dates
    from generate_series(v_from, v_zi.end_date, interval '1 day') d;
  elsif p_mode = 'stay' then
    v_dates := array[null]::date[];
  elsif p_mode = 'day' then
    if p_day is null or p_day < v_zi.start_date or p_day > v_zi.end_date then raise exception 'Jour hors du séjour'; end if;
    v_dates := array[p_day];
  else
    raise exception 'Mode inconnu';
  end if;

  perform set_config('app.skip_goal_notify', 'on', true);
  foreach v_m in array v_members loop
    foreach v_d in array v_dates loop
      insert into public.member_goals (ziyara_id, member_id, zikr_id, target_date, slot, initial_target)
      values (p_ziyara_id, v_m, p_zikr_id, v_d, v_slot, v_qty)
      on conflict (ziyara_id, member_id, zikr_id, coalesce(target_date, '1970-01-01'::date))
      do update set initial_target = member_goals.initial_target + excluded.initial_target, updated_at = now();
    end loop;
  end loop;

  update public.zikr_definitions
  set total_target = coalesce(total_target, 0) + v_qty * v_k * array_length(v_dates, 1),
      scope = case p_mode when 'daily' then 'daily'::goal_scope when 'stay' then 'stay'::goal_scope else scope end,
      distribution_mode = 'per_person',
      slot_plan = coalesce(p_slot_plan, slot_plan),
      carry_over = case when coalesce(total_target, 0) = 0 then false else carry_over end
  where id = p_zikr_id;

  insert into public.user_notifications (ziyara_id, recipient_member_id, type, title_fr, title_ar, body_fr, body_ar, payload)
  select p_ziyara_id, m, 'goal_assigned',
    'Nouvel objectif : ' || v_zik.name_fr, 'هدف جديد : ' || v_zik.name_ar,
    v_qty * array_length(v_dates, 1) || ' ' || v_zik.name_fr || ' ajoutés à votre programme.',
    'أضيف ' || v_qty * array_length(v_dates, 1) || ' من ' || v_zik.name_ar || ' إلى برنامجك.',
    jsonb_build_object('zikr_id', p_zikr_id, 'quantity', v_qty * array_length(v_dates, 1))
  from unnest(v_members) m
  where m <> v_mgr;
  perform set_config('app.skip_goal_notify', 'off', true);

  insert into public.goal_assignments (ziyara_id, zikr_id, kind, mode, target_date, total, per_person, participants, cycles, surplus, member_ids, created_by)
  values (p_ziyara_id, p_zikr_id, 'per_person', p_mode, case when p_mode = 'day' then p_day end, v_qty * v_k * array_length(v_dates, 1), v_qty, v_k, array_length(v_dates, 1), 0, v_members, v_mgr)
  returning id into v_asg;

  insert into public.goal_assignment_lines (assignment_id, ziyara_id, zikr_id, member_id, target_date, quantity)
  select v_asg, p_ziyara_id, p_zikr_id, m, d, v_qty from unnest(v_members) m cross join unnest(v_dates) d;

  return jsonb_build_object('participants', v_k, 'per_person_per_cycle', v_qty, 'cycles', array_length(v_dates, 1), 'assignment_id', v_asg);
end;
$function$;

create or replace function public.distribute_zikr(
  p_ziyara_id uuid, p_zikr_id uuid, p_total bigint, p_mode text, p_day date, p_member_ids uuid[],
  p_slot time_slot default 'anytime'::time_slot, p_from date default null::date)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_mgr uuid; v_zik record; v_zi record;
  v_members uuid[]; v_k int;
  v_dates date[]; v_qtys bigint[];
  v_n int; v_per bigint; v_rem int; v_i int;
  v_share bigint; v_surplus bigint; v_m uuid;
  v_share_sum bigint := 0; v_surplus_sum bigint := 0;
  v_asg uuid; v_from date;
  l_member uuid[] := '{}'; l_date date[] := '{}'; l_qty bigint[] := '{}';
begin
  if not public.is_cheikh(p_ziyara_id) then raise exception 'Action réservée au gestionnaire'; end if;
  v_mgr := public.current_member_id(p_ziyara_id);

  if p_total is null or p_total <= 0 then raise exception 'Le total doit être strictement positif'; end if;

  select array(select distinct x from unnest(p_member_ids) x) into v_members;
  v_k := coalesce(array_length(v_members, 1), 0);
  if v_k = 0 then raise exception 'Sélectionnez au moins un participant'; end if;
  if (select count(*) from public.group_members where ziyara_id = p_ziyara_id and id = any(v_members)) <> v_k then
    raise exception 'Participant invalide';
  end if;

  select * into v_zik from public.zikr_definitions where id = p_zikr_id and ziyara_id = p_ziyara_id;
  if not found then raise exception 'Zikr introuvable'; end if;
  select * into v_zi from public.ziyaras where id = p_ziyara_id;

  if p_mode = 'daily' then
    v_from := coalesce(p_from, v_zi.start_date);
    if v_from < v_zi.start_date or v_from > v_zi.end_date then raise exception 'Date de début hors du séjour'; end if;
    select array_agg(d::date order by d) into v_dates
    from generate_series(v_from, v_zi.end_date, interval '1 day') d;
    v_n := array_length(v_dates, 1);
    v_per := p_total / v_n;
    v_rem := (p_total % v_n)::int;
    v_qtys := '{}';
    for v_i in 1..v_n loop
      v_qtys := v_qtys || (v_per + case when v_i <= v_rem then 1 else 0 end);
    end loop;
  elsif p_mode = 'stay' then
    v_dates := array[null]::date[];
    v_qtys := array[p_total];
  elsif p_mode = 'day' then
    if p_day is null or p_day < v_zi.start_date or p_day > v_zi.end_date then
      raise exception 'Jour hors du séjour';
    end if;
    v_dates := array[p_day];
    v_qtys := array[p_total];
  else
    raise exception 'Mode de répartition inconnu';
  end if;

  perform set_config('app.skip_goal_notify', 'on', true);

  for v_i in 1..array_length(v_dates, 1) loop
    v_share := v_qtys[v_i] / v_k;
    v_surplus := v_qtys[v_i] - v_share * v_k;
    v_surplus_sum := v_surplus_sum + v_surplus;
    v_share_sum := v_share_sum + v_share;

    if v_share > 0 then
      foreach v_m in array v_members loop
        insert into public.member_goals (ziyara_id, member_id, zikr_id, target_date, slot, initial_target)
        values (p_ziyara_id, v_m, p_zikr_id, v_dates[v_i], p_slot, v_share)
        on conflict (ziyara_id, member_id, zikr_id, coalesce(target_date, '1970-01-01'::date))
        do update set initial_target = member_goals.initial_target + excluded.initial_target, updated_at = now();
        l_member := l_member || v_m; l_date := l_date || v_dates[v_i]; l_qty := l_qty || v_share;
      end loop;
    end if;

    if v_surplus > 0 then
      insert into public.member_goals (ziyara_id, member_id, zikr_id, target_date, slot, initial_target)
      values (p_ziyara_id, v_mgr, p_zikr_id, v_dates[v_i], p_slot, v_surplus)
      on conflict (ziyara_id, member_id, zikr_id, coalesce(target_date, '1970-01-01'::date))
      do update set initial_target = member_goals.initial_target + excluded.initial_target, updated_at = now();
      l_member := l_member || v_mgr; l_date := l_date || v_dates[v_i]; l_qty := l_qty || v_surplus;
    end if;
  end loop;

  update public.zikr_definitions
  set total_target = coalesce(total_target, 0) + p_total,
      scope = case p_mode when 'daily' then 'daily'::goal_scope when 'stay' then 'stay'::goal_scope else scope end
  where id = p_zikr_id;

  insert into public.user_notifications (
    ziyara_id, recipient_member_id, type, title_fr, title_ar, body_fr, body_ar, payload
  )
  select p_ziyara_id, m, 'goal_assigned',
    'Nouvel objectif : ' || v_zik.name_fr, 'هدف جديد : ' || v_zik.name_ar,
    '+' || v_share_sum || ' ' || v_zik.name_fr || ' ajoutés à votre programme.',
    'أضيف +' || v_share_sum || ' من ' || v_zik.name_ar || ' إلى برنامجك.',
    jsonb_build_object('zikr_id', p_zikr_id, 'quantity', v_share_sum)
  from unnest(v_members) m
  where m <> v_mgr;

  perform set_config('app.skip_goal_notify', 'off', true);

  insert into public.goal_assignments (ziyara_id, zikr_id, kind, mode, target_date, total, per_person, participants, cycles, surplus, member_ids, created_by)
  values (p_ziyara_id, p_zikr_id, 'split', p_mode, case when p_mode = 'day' then p_day end, p_total, v_share_sum, v_k, array_length(v_dates, 1), v_surplus_sum, v_members, v_mgr)
  returning id into v_asg;

  insert into public.goal_assignment_lines (assignment_id, ziyara_id, zikr_id, member_id, target_date, quantity)
  select v_asg, p_ziyara_id, p_zikr_id, l_member[i], l_date[i], l_qty[i]
  from generate_subscripts(l_member, 1) i;

  return jsonb_build_object('participants', v_k, 'share_total_per_member', v_share_sum, 'surplus_to_manager', v_surplus_sum, 'assignment_id', v_asg);
end;
$function$;

revoke execute on function public.assign_per_person(uuid, uuid, bigint, text, date, uuid[], jsonb, time_slot, date) from public, anon;
revoke execute on function public.distribute_zikr(uuid, uuid, bigint, text, date, uuid[], time_slot, date) from public, anon;
grant execute on function public.assign_per_person(uuid, uuid, bigint, text, date, uuid[], jsonb, time_slot, date) to authenticated, service_role;
grant execute on function public.distribute_zikr(uuid, uuid, bigint, text, date, uuid[], time_slot, date) to authenticated, service_role;
