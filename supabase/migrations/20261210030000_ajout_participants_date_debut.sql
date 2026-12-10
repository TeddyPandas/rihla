-- Ajouter des participants à une attribution « chaque jour » : reprendre les jours de l'attribution d'origine
-- (qui peut commencer après le début du séjour), et non tout le séjour.
-- Pour une ancienne attribution sans lignes, on garde le comportement d'avant (tout le séjour).
create or replace function public.add_assignment_participants(p_assignment_id uuid, p_member_ids uuid[])
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  a record; v_zik record; v_zi record; v_mgr uuid;
  v_new uuid[]; v_k int; v_dates date[]; v_m uuid; v_d date; v_slot time_slot;
begin
  select * into a from public.goal_assignments where id = p_assignment_id;
  if not found then raise exception 'Attribution introuvable'; end if;
  if not public.is_cheikh(a.ziyara_id) then raise exception 'Action réservée au gestionnaire'; end if;
  if a.kind <> 'per_person' then
    raise exception 'Seules les attributions « chacun fait X » peuvent recevoir de nouveaux participants';
  end if;
  v_mgr := public.current_member_id(a.ziyara_id);

  select array(select distinct x from unnest(p_member_ids) x where not (x = any(a.member_ids))) into v_new;
  v_k := coalesce(array_length(v_new, 1), 0);
  if v_k = 0 then raise exception 'Aucun nouveau participant'; end if;
  if (select count(*) from public.group_members where ziyara_id = a.ziyara_id and id = any(v_new)) <> v_k then
    raise exception 'Participant invalide';
  end if;

  select * into v_zik from public.zikr_definitions where id = a.zikr_id;
  select * into v_zi from public.ziyaras where id = a.ziyara_id;
  v_slot := case when v_zik.slot_plan is not null then 'anytime'::time_slot else v_zik.default_slot end;

  if a.mode = 'daily' then
    select array_agg(distinct l.target_date order by l.target_date) into v_dates
    from public.goal_assignment_lines l where l.assignment_id = a.id and l.target_date is not null;
    if v_dates is null then
      select array_agg(d::date order by d) into v_dates from generate_series(v_zi.start_date, v_zi.end_date, interval '1 day') d;
    end if;
  elsif a.mode = 'stay' then
    v_dates := array[null]::date[];
  else
    v_dates := array[a.target_date];
  end if;

  perform set_config('app.skip_goal_notify', 'on', true);
  foreach v_m in array v_new loop
    foreach v_d in array v_dates loop
      insert into public.member_goals (ziyara_id, member_id, zikr_id, target_date, slot, initial_target)
      values (a.ziyara_id, v_m, a.zikr_id, v_d, v_slot, a.per_person)
      on conflict (ziyara_id, member_id, zikr_id, coalesce(target_date, '1970-01-01'::date))
      do update set initial_target = member_goals.initial_target + excluded.initial_target, updated_at = now();
    end loop;
  end loop;

  insert into public.goal_assignment_lines (assignment_id, ziyara_id, zikr_id, member_id, target_date, quantity)
  select a.id, a.ziyara_id, a.zikr_id, m, d, a.per_person from unnest(v_new) m cross join unnest(v_dates) d;

  update public.goal_assignments
    set member_ids = member_ids || v_new,
        participants = participants + v_k,
        total = total + a.per_person * v_k * array_length(v_dates, 1)
    where id = a.id;
  update public.zikr_definitions
    set total_target = coalesce(total_target, 0) + a.per_person * v_k * array_length(v_dates, 1)
    where id = a.zikr_id;

  insert into public.user_notifications (ziyara_id, recipient_member_id, type, title_fr, title_ar, body_fr, body_ar, payload)
  select a.ziyara_id, m, 'goal_assigned',
    'Nouvel objectif : ' || v_zik.name_fr, 'هدف جديد : ' || v_zik.name_ar,
    a.per_person * array_length(v_dates, 1) || ' ' || v_zik.name_fr || ' ajoutés à votre programme.',
    'أضيف ' || a.per_person * array_length(v_dates, 1) || ' من ' || v_zik.name_ar || ' إلى برنامجك.',
    jsonb_build_object('zikr_id', a.zikr_id, 'quantity', a.per_person * array_length(v_dates, 1))
  from unnest(v_new) m
  where m <> v_mgr;
  perform set_config('app.skip_goal_notify', 'off', true);

  return jsonb_build_object('added', v_k);
end;
$function$;
