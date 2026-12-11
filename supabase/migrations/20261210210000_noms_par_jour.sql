-- Noms à prier : répartition par jour et date d'effet.
-- Chaque vague a une date à partir de laquelle elle s'applique (effective_date, heure de Fès).
-- Tant qu'aucune nouvelle vague n'est faite, la précédente reste valable chaque jour.

alter table public.prayer_name_settings drop constraint if exists prayer_name_settings_mode_check;
alter table public.prayer_name_settings add constraint prayer_name_settings_mode_check
  check (mode in ('stay', 'cycle', 'day'));

alter table public.prayer_name_rounds
  add column if not exists effective_date date not null default ((now() at time zone 'Africa/Casablanca')::date);

-- Notification : précise la date quand la répartition commence plus tard.
drop function if exists public._names_notify(uuid, uuid, int, int);
create or replace function public._names_notify(p_ziyara_id uuid, p_member uuid, p_count int, p_round_no int, p_from date)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_today date := (now() at time zone 'Africa/Casablanca')::date; v_when_fr text := ''; v_when_ar text := '';
begin
  if p_from > v_today then
    v_when_fr := ' à partir du ' || to_char(p_from, 'DD/MM');
    v_when_ar := ' ابتداءً من ' || to_char(p_from, 'DD/MM');
  end if;
  insert into public.user_notifications(ziyara_id, recipient_member_id, type, title_fr, title_ar, body_fr, body_ar, payload)
  values (p_ziyara_id, p_member, 'names',
    'Noms à prier', 'أسماء للدعاء',
    case when p_count = 1 then 'Le gestionnaire vous a confié 1 nom pour qui prier chaque jour' || v_when_fr || '.'
         else 'Le gestionnaire vous a confié ' || p_count || ' noms pour qui prier chaque jour' || v_when_fr || '.' end,
    'أسند إليك المسؤول ' || p_count || ' اسمًا للدعاء لهم كل يوم' || v_when_ar || '.',
    jsonb_build_object('round_no', p_round_no, 'from', p_from));
end $function$;

drop function if exists public.names_distribute(uuid, uuid[], integer);
create or replace function public.names_distribute(p_ziyara_id uuid, p_member_ids uuid[], p_cycle integer default null, p_from date default null)
returns integer language plpgsql security definer set search_path to 'public' as $function$
declare v_ids uuid[]; v_round uuid; v_no int; v_me uuid; n_members int; r record; v_from date;
begin
  if not public.is_cheikh(p_ziyara_id) then raise exception 'Réservé aux gestionnaires'; end if;
  v_me := public.current_member_id(p_ziyara_id);
  v_from := coalesce(p_from, (now() at time zone 'Africa/Casablanca')::date);
  select array_agg(id order by random()) into v_ids from public.group_members
  where ziyara_id = p_ziyara_id and (p_member_ids is null or id = any(p_member_ids));
  if v_ids is null then raise exception 'Aucun membre sélectionné'; end if;
  if not exists (select 1 from public.prayer_names where ziyara_id = p_ziyara_id) then
    raise exception 'Aucun nom à répartir : ajoutez d''abord la liste';
  end if;
  n_members := array_length(v_ids, 1);

  perform pg_advisory_xact_lock(hashtext('names_round_' || p_ziyara_id::text));
  select coalesce(max(round_no), 0) + 1 into v_no from public.prayer_name_rounds where ziyara_id = p_ziyara_id;
  insert into public.prayer_name_rounds(ziyara_id, round_no, cycle, created_by, effective_date)
  values (p_ziyara_id, v_no, p_cycle, v_me, v_from) returning id into v_round;

  insert into public.prayer_name_assignments(ziyara_id, round_id, name_id, member_id)
  select p_ziyara_id, v_round, x.id, v_ids[((x.rn - 1) % n_members) + 1]
  from (select id, row_number() over (order by random()) as rn from public.prayer_names where ziyara_id = p_ziyara_id) x;

  for r in select member_id, count(*)::int c from public.prayer_name_assignments where round_id = v_round group by member_id loop
    perform public._names_notify(p_ziyara_id, r.member_id, r.c, v_no, v_from);
  end loop;
  return v_no;
end $function$;

create or replace function public.names_reassign(p_round_id uuid, p_name_id uuid, p_member_id uuid)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_z uuid; v_no int; v_from date;
begin
  select ziyara_id, round_no, effective_date into v_z, v_no, v_from from public.prayer_name_rounds where id = p_round_id;
  if v_z is null or not public.is_cheikh(v_z) then raise exception 'Réservé aux gestionnaires'; end if;
  if not exists (select 1 from public.group_members where id = p_member_id and ziyara_id = v_z) then
    raise exception 'Membre inconnu pour ce voyage';
  end if;
  if not exists (select 1 from public.prayer_names where id = p_name_id and ziyara_id = v_z) then
    raise exception 'Nom inconnu pour ce voyage';
  end if;
  insert into public.prayer_name_assignments(ziyara_id, round_id, name_id, member_id)
  values (v_z, p_round_id, p_name_id, p_member_id)
  on conflict (round_id, name_id) do update set member_id = excluded.member_id, seen_at = null, created_at = now()
  where prayer_name_assignments.member_id is distinct from excluded.member_id;
  if found then perform public._names_notify(v_z, p_member_id, 1, v_no, v_from); end if;
end $function$;

revoke execute on function public._names_notify(uuid, uuid, int, int, date), public.names_distribute(uuid, uuid[], integer, date) from public, anon;
revoke execute on function public._names_notify(uuid, uuid, int, int, date) from authenticated;
grant execute on function public.names_distribute(uuid, uuid[], integer, date) to authenticated;
