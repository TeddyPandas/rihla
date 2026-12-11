-- Noms à prier (Fidaou pour nos défunts) : onglet « Noms » de la partie Coran.
-- Chaque répartition (« vague ») confie chaque nom à un seul membre. Les vagues précédentes sont conservées
-- et restent visibles par les membres. Mode « séjour » (une répartition pour tout le séjour, modifiable)
-- ou « période » (une vague par période du Coran).

-- ───────────── 1. Tables ─────────────
create table if not exists public.prayer_name_settings (
  ziyara_id uuid primary key references public.ziyaras(id) on delete cascade,
  mode text not null default 'stay' check (mode in ('stay', 'cycle'))
);

create table if not exists public.prayer_names (
  id uuid primary key default gen_random_uuid(),
  ziyara_id uuid not null references public.ziyaras(id) on delete cascade,
  full_name text not null check (length(btrim(full_name)) between 1 and 200),
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
create unique index if not exists prayer_names_unique_idx on public.prayer_names (ziyara_id, lower(btrim(full_name)));

create table if not exists public.prayer_name_rounds (
  id uuid primary key default gen_random_uuid(),
  ziyara_id uuid not null references public.ziyaras(id) on delete cascade,
  round_no integer not null,
  cycle integer check (cycle is null or cycle between 1 and 60),
  created_by uuid references public.group_members(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (ziyara_id, round_no)
);

create table if not exists public.prayer_name_assignments (
  id uuid primary key default gen_random_uuid(),
  ziyara_id uuid not null references public.ziyaras(id) on delete cascade,
  round_id uuid not null references public.prayer_name_rounds(id) on delete cascade,
  name_id uuid not null references public.prayer_names(id) on delete cascade,
  member_id uuid not null references public.group_members(id) on delete cascade,
  seen_at timestamptz,
  created_at timestamptz not null default now(),
  unique (round_id, name_id)  -- un seul membre par nom dans une vague
);
create index if not exists prayer_name_assignments_member_idx on public.prayer_name_assignments (member_id, seen_at);

-- ───────────── 2. Droits (RLS) ─────────────
alter table public.prayer_name_settings enable row level security;
alter table public.prayer_names enable row level security;
alter table public.prayer_name_rounds enable row level security;
alter table public.prayer_name_assignments enable row level security;

create policy prayer_name_settings_select on public.prayer_name_settings for select
  using (public.current_member_id(ziyara_id) is not null);
create policy prayer_name_settings_cheikh_all on public.prayer_name_settings for all
  using (public.is_cheikh(ziyara_id)) with check (public.is_cheikh(ziyara_id));

-- Un membre ne lit que les noms qui lui ont été confiés (dans une vague ou une autre).
create policy prayer_names_select on public.prayer_names for select using (
  public.is_cheikh(ziyara_id)
  or exists (
    select 1 from public.prayer_name_assignments a
    where a.name_id = prayer_names.id and a.member_id = public.current_member_id(prayer_names.ziyara_id)
  )
);
create policy prayer_names_cheikh_all on public.prayer_names for all
  using (public.is_cheikh(ziyara_id)) with check (public.is_cheikh(ziyara_id));

create policy prayer_name_rounds_select on public.prayer_name_rounds for select
  using (public.current_member_id(ziyara_id) is not null);
create policy prayer_name_rounds_cheikh_all on public.prayer_name_rounds for all
  using (public.is_cheikh(ziyara_id)) with check (public.is_cheikh(ziyara_id));

create policy prayer_name_assignments_select on public.prayer_name_assignments for select
  using (member_id = public.current_member_id(ziyara_id) or public.is_cheikh(ziyara_id));
create policy prayer_name_assignments_cheikh_all on public.prayer_name_assignments for all
  using (public.is_cheikh(ziyara_id)) with check (public.is_cheikh(ziyara_id));

-- ───────────── 3. Notification « names » ─────────────
alter table public.user_notifications drop constraint if exists user_notifications_type_check;
alter table public.user_notifications add constraint user_notifications_type_check
  check (type = any (array['goal_assigned','redistribution_received','pot_opened','entry_corrected','carried_over','reminder','quran','message','names']::text[]));

create or replace function public._names_notify(p_ziyara_id uuid, p_member uuid, p_count int, p_round_no int)
returns void language plpgsql security definer set search_path to 'public' as $function$
begin
  insert into public.user_notifications(ziyara_id, recipient_member_id, type, title_fr, title_ar, body_fr, body_ar, payload)
  values (p_ziyara_id, p_member, 'names',
    'Noms à prier', 'أسماء للدعاء',
    case when p_count = 1 then 'Le gestionnaire vous a confié 1 nom pour qui prier.'
         else 'Le gestionnaire vous a confié ' || p_count || ' noms pour qui prier.' end,
    'أسند إليك المسؤول ' || p_count || ' اسمًا للدعاء لهم.',
    jsonb_build_object('round_no', p_round_no));
end $function$;

-- ───────────── 4. Fonctions gestionnaire ─────────────

-- Ajoute des noms (déjà nettoyés côté appli). Les doublons sont ignorés. Renvoie le nombre ajouté.
create or replace function public.names_add(p_ziyara_id uuid, p_names text[])
returns integer language plpgsql security definer set search_path to 'public' as $function$
declare v_base int; n int := 0; v_name text; v_i int := 0;
begin
  if not public.is_cheikh(p_ziyara_id) then raise exception 'Réservé aux gestionnaires'; end if;
  select coalesce(max(sort_order), 0) into v_base from public.prayer_names where ziyara_id = p_ziyara_id;
  foreach v_name in array coalesce(p_names, '{}') loop
    v_name := btrim(regexp_replace(v_name, '\s+', ' ', 'g'));
    continue when v_name = '';
    v_i := v_i + 1;
    insert into public.prayer_names(ziyara_id, full_name, sort_order)
    values (p_ziyara_id, v_name, v_base + v_i)
    on conflict (ziyara_id, lower(btrim(full_name))) do nothing;
    if found then n := n + 1; end if;
  end loop;
  return n;
end $function$;

-- Nouvelle vague : répartit TOUS les noms équitablement entre les membres choisis (un seul membre par nom).
-- Les vagues précédentes sont conservées. Renvoie le numéro de la vague.
create or replace function public.names_distribute(p_ziyara_id uuid, p_member_ids uuid[], p_cycle integer default null)
returns integer language plpgsql security definer set search_path to 'public' as $function$
declare v_ids uuid[]; v_round uuid; v_no int; v_me uuid; n_members int; r record;
begin
  if not public.is_cheikh(p_ziyara_id) then raise exception 'Réservé aux gestionnaires'; end if;
  v_me := public.current_member_id(p_ziyara_id);
  -- Ordre aléatoire des membres : celui qui reçoit un nom de plus change d'une vague à l'autre.
  select array_agg(id order by random()) into v_ids from public.group_members
  where ziyara_id = p_ziyara_id and (p_member_ids is null or id = any(p_member_ids));
  if v_ids is null then raise exception 'Aucun membre sélectionné'; end if;
  if not exists (select 1 from public.prayer_names where ziyara_id = p_ziyara_id) then
    raise exception 'Aucun nom à répartir : ajoutez d''abord la liste';
  end if;
  n_members := array_length(v_ids, 1);

  perform pg_advisory_xact_lock(hashtext('names_round_' || p_ziyara_id::text));
  select coalesce(max(round_no), 0) + 1 into v_no from public.prayer_name_rounds where ziyara_id = p_ziyara_id;
  insert into public.prayer_name_rounds(ziyara_id, round_no, cycle, created_by)
  values (p_ziyara_id, v_no, p_cycle, v_me) returning id into v_round;

  -- Noms mélangés puis distribués à tour de rôle.
  insert into public.prayer_name_assignments(ziyara_id, round_id, name_id, member_id)
  select p_ziyara_id, v_round, x.id, v_ids[((x.rn - 1) % n_members) + 1]
  from (select id, row_number() over (order by random()) as rn from public.prayer_names where ziyara_id = p_ziyara_id) x;

  for r in select member_id, count(*)::int c from public.prayer_name_assignments where round_id = v_round group by member_id loop
    perform public._names_notify(p_ziyara_id, r.member_id, r.c, v_no);
  end loop;
  return v_no;
end $function$;

-- Confie un nom à un autre membre dans une vague existante (ou l'ajoute à la vague s'il n'y était pas).
create or replace function public.names_reassign(p_round_id uuid, p_name_id uuid, p_member_id uuid)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_z uuid; v_no int;
begin
  select ziyara_id, round_no into v_z, v_no from public.prayer_name_rounds where id = p_round_id;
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
  if found then perform public._names_notify(v_z, p_member_id, 1, v_no); end if;
end $function$;

-- ───────────── 5. Fonction membre ─────────────
-- Marque comme vus les noms reçus (la pastille « Nouveau » disparaît).
create or replace function public.names_mark_seen(p_ziyara_id uuid)
returns integer language plpgsql security definer set search_path to 'public' as $function$
declare v_me uuid; n int;
begin
  v_me := public.current_member_id(p_ziyara_id);
  if v_me is null then raise exception 'Accès refusé'; end if;
  update public.prayer_name_assignments set seen_at = now()
  where ziyara_id = p_ziyara_id and member_id = v_me and seen_at is null;
  get diagnostics n = row_count;
  return n;
end $function$;

-- ───────────── 6. Push : le type « names » part comme « quran » ─────────────
create or replace function public.push_dispatch_tick()
returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_url text; v_secret text; v_hour int;
begin
  v_hour := extract(hour from now() at time zone 'Africa/Casablanca');
  if not exists (
    select 1 from public.user_notifications
    where push_sent_at is null and recipient_member_id is not null
      and created_at > now() - interval '12 hours'
      and (type in ('goal_assigned', 'redistribution_received', 'quran', 'names')
           or (type = 'carried_over' and v_hour between 7 and 21))
  ) then
    return;
  end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'push_dispatch_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'push_dispatch_secret';
  if v_url is null or v_secret is null then return; end if;
  perform net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', v_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 20000
  );
end $function$;

-- ───────────── 7. Temps réel et droits d'exécution ─────────────
do $$ begin
  alter publication supabase_realtime add table public.prayer_name_assignments;
exception when duplicate_object then null; end $$;

revoke execute on function public._names_notify(uuid, uuid, int, int), public.names_add(uuid, text[]),
  public.names_distribute(uuid, uuid[], integer), public.names_reassign(uuid, uuid, uuid),
  public.names_mark_seen(uuid) from public, anon;
revoke execute on function public._names_notify(uuid, uuid, int, int) from authenticated;
grant execute on function public.names_add(uuid, text[]), public.names_distribute(uuid, uuid[], integer),
  public.names_reassign(uuid, uuid, uuid), public.names_mark_seen(uuid) to authenticated;
