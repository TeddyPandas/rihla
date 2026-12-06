-- Refonte de l'écran Zikr & Objectifs — base de données.
-- 1. Chaque attribution enregistre le détail de ce qu'elle ajoute (personne, jour, quantité).
-- 2. « Annuler une attribution » retire exactement ces quantités (les récitations faites sont conservées).
-- 3. « Ajouter des participants » applique les mêmes réglages à de nouvelles personnes (attributions « chacun fait X »).
-- Le calcul des objectifs par assign_per_person et distribute_zikr est INCHANGÉ : on ajoute seulement l'enregistrement des lignes.

create table if not exists public.goal_assignment_lines (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.goal_assignments(id) on delete cascade,
  ziyara_id uuid not null references public.ziyaras(id) on delete cascade,
  zikr_id uuid not null references public.zikr_definitions(id) on delete cascade,
  member_id uuid not null references public.group_members(id) on delete cascade,
  target_date date,
  quantity bigint not null check (quantity > 0)
);
create index if not exists goal_assignment_lines_assignment on public.goal_assignment_lines(assignment_id);
alter table public.goal_assignment_lines enable row level security;
create policy goal_assignment_lines_select on public.goal_assignment_lines for select using (public.is_cheikh(ziyara_id));
revoke insert, update, delete on public.goal_assignment_lines from anon, authenticated;

-- assign_per_person : identique, + lignes d'attribution.
create or replace function public.assign_per_person(p_ziyara_id uuid, p_zikr_id uuid, p_quantity bigint, p_mode text, p_day date, p_member_ids uuid[], p_slot_plan jsonb default null::jsonb, p_slot time_slot default 'anytime'::time_slot)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_mgr uuid; v_zik record; v_zi record; v_members uuid[]; v_k int;
  v_dates date[]; v_qty bigint; v_m uuid; v_d date; v_slot time_slot; v_asg uuid;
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
    select array_agg(d::date order by d) into v_dates
    from generate_series(v_zi.start_date, v_zi.end_date, interval '1 day') d;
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

  -- Détail de l'attribution (pour pouvoir l'annuler exactement).
  insert into public.goal_assignment_lines (assignment_id, ziyara_id, zikr_id, member_id, target_date, quantity)
  select v_asg, p_ziyara_id, p_zikr_id, m, d, v_qty from unnest(v_members) m cross join unnest(v_dates) d;

  return jsonb_build_object('participants', v_k, 'per_person_per_cycle', v_qty, 'cycles', array_length(v_dates, 1), 'assignment_id', v_asg);
end;
$function$;

-- distribute_zikr : identique, + lignes d'attribution (parts des participants et surplus du gestionnaire).
create or replace function public.distribute_zikr(p_ziyara_id uuid, p_zikr_id uuid, p_total bigint, p_mode text, p_day date, p_member_ids uuid[], p_slot time_slot default 'anytime'::time_slot)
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
  v_asg uuid;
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
    select array_agg(d::date order by d) into v_dates
    from generate_series(v_zi.start_date, v_zi.end_date, interval '1 day') d;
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

-- Annuler une attribution : retire exactement ce qu'elle avait ajouté. Les récitations sont conservées.
create or replace function public.cancel_assignment(p_assignment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare a record; l record; v_lines int := 0;
begin
  select * into a from public.goal_assignments where id = p_assignment_id;
  if not found then raise exception 'Attribution introuvable'; end if;
  if not public.is_cheikh(a.ziyara_id) then raise exception 'Action réservée au gestionnaire'; end if;
  if not exists (select 1 from public.goal_assignment_lines where assignment_id = a.id) then
    raise exception 'Cette attribution date d''avant la mise à jour : elle ne peut pas être annulée seule. Utilisez « Remettre à zéro » sur le zikr.';
  end if;

  for l in select * from public.goal_assignment_lines where assignment_id = a.id loop
    update public.member_goals
      set initial_target = greatest(0, initial_target - l.quantity), updated_at = now()
      where ziyara_id = l.ziyara_id and member_id = l.member_id and zikr_id = l.zikr_id
        and coalesce(target_date, '1970-01-01'::date) = coalesce(l.target_date, '1970-01-01'::date);
    v_lines := v_lines + 1;
  end loop;

  -- Objectifs devenus vides (rien d'attribué, rien de redistribué) : supprimés.
  delete from public.member_goals g
  where g.zikr_id = a.zikr_id and g.initial_target = 0 and g.adjusted_delta = 0
    and exists (select 1 from public.goal_assignment_lines x where x.assignment_id = a.id and x.member_id = g.member_id
                and coalesce(x.target_date, '1970-01-01'::date) = coalesce(g.target_date, '1970-01-01'::date));

  update public.zikr_definitions
    set total_target = nullif(greatest(0, coalesce(total_target, 0) - a.total), 0)
    where id = a.zikr_id;

  delete from public.goal_assignments where id = a.id;
  return jsonb_build_object('lines', v_lines, 'total', a.total);
end;
$function$;

-- Ajouter des participants à une attribution « chacun fait X » : mêmes réglages pour les nouvelles personnes.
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
    select array_agg(d::date order by d) into v_dates from generate_series(v_zi.start_date, v_zi.end_date, interval '1 day') d;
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

revoke all on function public.cancel_assignment(uuid) from public, anon;
revoke all on function public.add_assignment_participants(uuid, uuid[]) from public, anon;
grant execute on function public.cancel_assignment(uuid) to authenticated;
grant execute on function public.add_assignment_participants(uuid, uuid[]) to authenticated;

-- update_ziyara : identique, + décalage du détail des attributions quand les dates du voyage bougent.
create or replace function public.update_ziyara(p_ziyara_id uuid, p_title_fr text, p_title_ar text, p_city text, p_timezone text, p_start date, p_end date, p_shift boolean default true)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare z record; v_delta int; v_big constant int := 100000; v_bad int;
begin
  if not public.is_cheikh(p_ziyara_id) then raise exception 'Action réservée au gestionnaire'; end if;
  select * into z from public.ziyaras where id = p_ziyara_id for update;
  if not found then raise exception 'Voyage introuvable'; end if;
  if p_start is null or p_end is null or p_end < p_start then raise exception 'Dates invalides'; end if;
  if coalesce(trim(p_title_fr), '') = '' or coalesce(trim(p_title_ar), '') = '' then raise exception 'Les deux titres sont obligatoires'; end if;
  perform now() at time zone coalesce(nullif(trim(p_timezone), ''), z.timezone);

  v_delta := p_start - z.start_date;

  if v_delta <> 0 and p_shift then
    update public.member_goals set target_date = target_date + (v_delta + v_big) where ziyara_id = p_ziyara_id and target_date is not null;
    update public.member_goals set target_date = target_date - v_big where ziyara_id = p_ziyara_id and target_date is not null;
    update public.common_pots set target_date = target_date + (v_delta + v_big) where ziyara_id = p_ziyara_id and target_date is not null;
    update public.common_pots set target_date = target_date - v_big where ziyara_id = p_ziyara_id and target_date is not null;
    update public.zikr_entries set entry_date = entry_date + v_delta where ziyara_id = p_ziyara_id;
    update public.goal_redistributions
      set target_date = target_date + v_delta, to_date = to_date + v_delta
      where ziyara_id = p_ziyara_id;
    update public.goal_assignments set target_date = target_date + v_delta where ziyara_id = p_ziyara_id and target_date is not null;
    update public.goal_assignment_lines set target_date = target_date + v_delta where ziyara_id = p_ziyara_id and target_date is not null;
  end if;

  if v_delta <> 0 or p_end <> z.end_date then
    select count(*) into v_bad from (
      select 1 from public.member_goals where ziyara_id = p_ziyara_id and target_date is not null and (target_date < p_start or target_date > p_end)
      union all
      select 1 from public.zikr_entries where ziyara_id = p_ziyara_id and (entry_date < p_start or entry_date > p_end)
    ) s;
    if v_bad > 0 then
      raise exception 'Des objectifs ou saisies (%) sortiraient de la nouvelle période. Allongez la période, ou effacez d''abord les données de test.', v_bad;
    end if;
  end if;

  update public.ziyaras
  set title_fr = trim(p_title_fr), title_ar = trim(p_title_ar),
      city = coalesce(nullif(trim(p_city), ''), city),
      timezone = coalesce(nullif(trim(p_timezone), ''), timezone),
      start_date = p_start, end_date = p_end
  where id = p_ziyara_id;

  return jsonb_build_object('shifted_days', case when p_shift then v_delta else 0 end, 'start_date', p_start, 'end_date', p_end);
end;
$function$;
