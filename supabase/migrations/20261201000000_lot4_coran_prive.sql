-- Lot 4 : Coran en 30 juz (cycles), zikr privés, informations privées.

-- ───────────── 1. Zikr privés ─────────────
alter table public.zikr_definitions add column if not exists is_private boolean not null default false;

drop policy if exists zikr_defs_select on public.zikr_definitions;
create policy zikr_defs_select on public.zikr_definitions for select using (
  public.current_member_id(ziyara_id) is not null
  and (
    not is_private
    or exists (
      select 1 from public.member_goals g
      where g.zikr_id = zikr_definitions.id and g.member_id = public.current_member_id(zikr_definitions.ziyara_id)
    )
  )
);

-- Le résumé du groupe n'expose pas les zikr privés aux personnes non concernées.
create or replace function public.get_group_zikr_summary(p_ziyara_id uuid)
returns table(zikr_id uuid, total_initial_target bigint, total_effective_personal_target bigint,
              total_done_personal bigint, total_done_pot bigint, pot_allocated bigint, pot_remaining bigint)
language plpgsql stable security definer set search_path to 'public' as $function$
declare v_me uuid;
begin
  v_me := public.current_member_id(p_ziyara_id);
  if v_me is null then raise exception 'Accès refusé'; end if;

  return query
  with goals_agg as (
    select mg.zikr_id,
      coalesce(sum(mg.initial_target), 0)::bigint as init_t,
      coalesce(sum(mg.initial_target + mg.adjusted_delta), 0)::bigint as eff_t
    from public.member_goals mg where mg.ziyara_id = p_ziyara_id group by mg.zikr_id
  ),
  entries_agg as (
    select ze.zikr_id,
      coalesce(sum(ze.quantity) filter (where ze.source = 'personal' and ze.status = 'active'), 0)::bigint as done_pers,
      coalesce(sum(ze.quantity) filter (where ze.source = 'pot' and ze.status = 'active'), 0)::bigint as done_pot
    from public.zikr_entries ze where ze.ziyara_id = p_ziyara_id group by ze.zikr_id
  ),
  pots_agg as (
    select cp.zikr_id, coalesce(sum(cp.allocated_quantity), 0)::bigint as pot_alloc
    from public.common_pots cp where cp.ziyara_id = p_ziyara_id group by cp.zikr_id
  )
  select zd.id, coalesce(ga.init_t, 0), coalesce(ga.eff_t, 0), coalesce(ea.done_pers, 0), coalesce(ea.done_pot, 0),
         coalesce(pa.pot_alloc, 0), greatest(coalesce(pa.pot_alloc, 0) - coalesce(ea.done_pot, 0), 0)::bigint
  from public.zikr_definitions zd
  left join goals_agg ga on ga.zikr_id = zd.id
  left join entries_agg ea on ea.zikr_id = zd.id
  left join pots_agg pa on pa.zikr_id = zd.id
  where zd.ziyara_id = p_ziyara_id
    and (
      not zd.is_private
      or public.is_cheikh(p_ziyara_id)
      or exists (select 1 from public.member_goals g where g.zikr_id = zd.id and g.member_id = v_me)
    )
  order by zd.sort_order asc;
end;
$function$;

-- ───────────── 2. Informations privées ─────────────
alter table public.ziyara_info add column if not exists recipient_member_ids uuid[];

drop policy if exists ziyara_info_select on public.ziyara_info;
create policy ziyara_info_select on public.ziyara_info for select using (
  public.current_member_id(ziyara_id) is not null
  and (recipient_member_ids is null or public.current_member_id(ziyara_id) = any(recipient_member_ids))
);

-- ───────────── 3. Coran en 30 juz ─────────────
create table if not exists public.quran_settings (
  ziyara_id uuid primary key references public.ziyaras(id) on delete cascade,
  enabled boolean not null default false,
  cycle_days int not null default 2 check (cycle_days between 1 and 10),
  self_pick boolean not null default true,
  max_self_pick int not null default 3 check (max_self_pick between 1 and 30)
);

create table if not exists public.quran_juz (
  id uuid primary key default gen_random_uuid(),
  ziyara_id uuid not null references public.ziyaras(id) on delete cascade,
  cycle int not null check (cycle between 1 and 60),
  juz int not null check (juz between 1 and 30),
  member_id uuid not null references public.group_members(id) on delete cascade,
  assigned_by text not null default 'manager' check (assigned_by in ('manager', 'self')),
  done_at timestamptz,
  created_at timestamptz not null default now(),
  unique (ziyara_id, cycle, juz)
);
create index if not exists quran_juz_member_idx on public.quran_juz (member_id);

alter table public.quran_settings enable row level security;
alter table public.quran_juz enable row level security;

create policy quran_settings_select on public.quran_settings for select
  using (public.current_member_id(ziyara_id) is not null);
create policy quran_settings_cheikh_all on public.quran_settings for all
  using (public.is_cheikh(ziyara_id)) with check (public.is_cheikh(ziyara_id));

-- Un membre ne lit que ses propres juz ; les gestionnaires lisent tout.
create policy quran_juz_select on public.quran_juz for select
  using (member_id = public.current_member_id(ziyara_id) or public.is_cheikh(ziyara_id));
create policy quran_juz_cheikh_all on public.quran_juz for all
  using (public.is_cheikh(ziyara_id)) with check (public.is_cheikh(ziyara_id));

-- État des 30 juz d'un cycle : sans noms pour les membres, avec noms pour les gestionnaires.
create or replace function public.quran_cycle_state(p_ziyara_id uuid, p_cycle int)
returns table(juz int, status text, member_id uuid, member_name text, done boolean)
language plpgsql stable security definer set search_path to 'public' as $function$
declare v_me uuid; v_chk boolean;
begin
  v_me := public.current_member_id(p_ziyara_id);
  if v_me is null then raise exception 'Accès refusé'; end if;
  v_chk := public.is_cheikh(p_ziyara_id);
  return query
  select s.j,
         case when q.id is null then 'free' when q.member_id = v_me then 'mine' else 'taken' end,
         case when v_chk or q.member_id = v_me then q.member_id end,
         case when v_chk then gm.full_name end,
         (q.done_at is not null)
  from generate_series(1, 30) as s(j)
  left join public.quran_juz q on q.ziyara_id = p_ziyara_id and q.cycle = p_cycle and q.juz = s.j
  left join public.group_members gm on gm.id = q.member_id
  order by s.j;
end $function$;

-- Avancement par cycle (compteurs seulement, visibles de tous les membres).
create or replace function public.quran_progress(p_ziyara_id uuid)
returns table(cycle int, assigned int, done int)
language plpgsql stable security definer set search_path to 'public' as $function$
begin
  if public.current_member_id(p_ziyara_id) is null then raise exception 'Accès refusé'; end if;
  return query
  select q.cycle, count(*)::int, (count(*) filter (where q.done_at is not null))::int
  from public.quran_juz q where q.ziyara_id = p_ziyara_id group by q.cycle order by q.cycle;
end $function$;

-- Le membre choisit un juz libre.
create or replace function public.quran_take(p_ziyara_id uuid, p_cycle int, p_juz int)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_me uuid; s public.quran_settings; n int;
begin
  v_me := public.current_member_id(p_ziyara_id);
  if v_me is null then raise exception 'Accès refusé'; end if;
  select * into s from public.quran_settings where ziyara_id = p_ziyara_id;
  if s is null or not s.enabled then raise exception 'Le Coran n''est pas activé pour ce voyage'; end if;
  if not s.self_pick then raise exception 'Le choix libre est désactivé : demandez au gestionnaire'; end if;
  select count(*) into n from public.quran_juz where ziyara_id = p_ziyara_id and cycle = p_cycle and member_id = v_me;
  if n >= s.max_self_pick then raise exception 'Vous avez déjà % juz sur cette période', n; end if;
  begin
    insert into public.quran_juz(ziyara_id, cycle, juz, member_id, assigned_by) values (p_ziyara_id, p_cycle, p_juz, v_me, 'self');
  exception when unique_violation then
    raise exception 'Ce juz vient d''être pris par quelqu''un d''autre';
  end;
end $function$;

-- Le membre rend un juz qu'il avait choisi lui-même et qu'il n'a pas terminé.
create or replace function public.quran_release(p_ziyara_id uuid, p_cycle int, p_juz int)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_me uuid;
begin
  v_me := public.current_member_id(p_ziyara_id);
  if v_me is null then raise exception 'Accès refusé'; end if;
  delete from public.quran_juz
  where ziyara_id = p_ziyara_id and cycle = p_cycle and juz = p_juz and member_id = v_me and assigned_by = 'self' and done_at is null;
end $function$;

-- Terminé / pas terminé (appelé aussi par la synchronisation hors ligne).
create or replace function public.quran_set_done(p_ziyara_id uuid, p_cycle int, p_juz int, p_done boolean)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_me uuid;
begin
  v_me := public.current_member_id(p_ziyara_id);
  if v_me is null then raise exception 'Accès refusé'; end if;
  update public.quran_juz set done_at = case when p_done then coalesce(done_at, now()) else null end
  where ziyara_id = p_ziyara_id and cycle = p_cycle and juz = p_juz and member_id = v_me;
end $function$;

create or replace function public._quran_notify(p_ziyara_id uuid, p_member uuid, p_cycle int, p_juz_list text)
returns void language plpgsql security definer set search_path to 'public' as $function$
begin
  insert into public.user_notifications(ziyara_id, recipient_member_id, type, title_fr, title_ar, body_fr, body_ar, payload)
  values (p_ziyara_id, p_member, 'quran',
    'Coran : vos juz', 'القرآن: أجزاؤك',
    'Le gestionnaire vous a attribué : juz ' || p_juz_list || ' (période ' || p_cycle || ').',
    'أُسند إليك: الجزء ' || p_juz_list || ' (الفترة ' || p_cycle || ').',
    jsonb_build_object('cycle', p_cycle));
end $function$;

-- Le gestionnaire attribue (ou réattribue) un juz.
create or replace function public.quran_assign(p_ziyara_id uuid, p_cycle int, p_juz int, p_member_id uuid)
returns void language plpgsql security definer set search_path to 'public' as $function$
begin
  if not public.is_cheikh(p_ziyara_id) then raise exception 'Réservé aux gestionnaires'; end if;
  if not exists (select 1 from public.group_members where id = p_member_id and ziyara_id = p_ziyara_id) then
    raise exception 'Membre inconnu pour ce voyage';
  end if;
  insert into public.quran_juz(ziyara_id, cycle, juz, member_id, assigned_by)
  values (p_ziyara_id, p_cycle, p_juz, p_member_id, 'manager')
  on conflict (ziyara_id, cycle, juz) do update set member_id = excluded.member_id, assigned_by = 'manager', done_at = null;
  perform public._quran_notify(p_ziyara_id, p_member_id, p_cycle, p_juz::text);
end $function$;

create or replace function public.quran_unassign(p_ziyara_id uuid, p_cycle int, p_juz int)
returns void language plpgsql security definer set search_path to 'public' as $function$
begin
  if not public.is_cheikh(p_ziyara_id) then raise exception 'Réservé aux gestionnaires'; end if;
  delete from public.quran_juz where ziyara_id = p_ziyara_id and cycle = p_cycle and juz = p_juz;
end $function$;

-- Répartit les juz libres du cycle de façon équilibrée entre les membres choisis (tous si null).
create or replace function public.quran_auto_distribute(p_ziyara_id uuid, p_cycle int, p_member_ids uuid[])
returns int language plpgsql security definer set search_path to 'public' as $function$
declare v_ids uuid[]; v_juz int; v_pick uuid; n int := 0; r record;
begin
  if not public.is_cheikh(p_ziyara_id) then raise exception 'Réservé aux gestionnaires'; end if;
  select array_agg(id order by id) into v_ids from public.group_members
  where ziyara_id = p_ziyara_id and (p_member_ids is null or id = any(p_member_ids));
  if v_ids is null then raise exception 'Aucun membre sélectionné'; end if;

  create temp table _qd(member_id uuid, juz int) on commit drop;
  for v_juz in
    select s.j from generate_series(1, 30) s(j)
    where not exists (select 1 from public.quran_juz q where q.ziyara_id = p_ziyara_id and q.cycle = p_cycle and q.juz = s.j)
    order by s.j
  loop
    select m into v_pick from unnest(v_ids) m
    order by (select count(*) from public.quran_juz q where q.ziyara_id = p_ziyara_id and q.cycle = p_cycle and q.member_id = m), m limit 1;
    insert into public.quran_juz(ziyara_id, cycle, juz, member_id, assigned_by) values (p_ziyara_id, p_cycle, v_juz, v_pick, 'manager');
    insert into _qd values (v_pick, v_juz);
    n := n + 1;
  end loop;

  for r in select member_id, string_agg(juz::text, ', ' order by juz) as l from _qd group by member_id loop
    perform public._quran_notify(p_ziyara_id, r.member_id, p_cycle, r.l);
  end loop;
  return n;
end $function$;

-- La synchronisation hors ligne sait désormais marquer un juz terminé.
create or replace function public.sync_member_batch(p_ziyara_id uuid, p_mutations jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare
  v_member_id uuid; v_mut jsonb;
  v_processed_ids jsonb := '[]'::jsonb; v_failed jsonb := '[]'::jsonb;
  v_mut_id uuid; v_type text; v_zikr uuid; v_source entry_source; v_qty bigint; v_left bigint;
begin
  v_member_id := public.current_member_id(p_ziyara_id);
  if v_member_id is null then raise exception 'Membre non autorisé pour ce séjour'; end if;

  for v_mut in select * from jsonb_array_elements(p_mutations) loop
    begin
      v_mut_id := (v_mut->>'client_mutation_id')::uuid;
      v_type := v_mut->>'type';

      if v_type = 'create_entry' then
        v_zikr := (v_mut->>'zikr_id')::uuid;
        v_source := coalesce((v_mut->>'source')::entry_source, 'personal');
        v_qty := (v_mut->>'quantity')::bigint;

        if not exists (select 1 from public.zikr_definitions where id = v_zikr and ziyara_id = p_ziyara_id) then
          raise exception 'Zikr inconnu pour ce séjour';
        end if;

        if v_source = 'pot' and not exists (select 1 from public.zikr_entries where client_mutation_id = v_mut_id) then
          select coalesce((select sum(allocated_quantity) from public.common_pots where ziyara_id = p_ziyara_id and zikr_id = v_zikr), 0)
               - coalesce((select sum(quantity) from public.zikr_entries where ziyara_id = p_ziyara_id and zikr_id = v_zikr and source = 'pot' and status = 'active'), 0)
          into v_left;
          if v_qty > v_left then raise exception 'Réserve insuffisante (reste %)', v_left; end if;
        end if;

        insert into public.zikr_entries (client_mutation_id, ziyara_id, member_id, zikr_id, entry_date, source, quantity, created_at_client)
        values (v_mut_id, p_ziyara_id, v_member_id, v_zikr, (v_mut->>'entry_date')::date, v_source, v_qty, (v_mut->>'created_at_client')::timestamptz)
        on conflict (client_mutation_id) do nothing;

      elsif v_type = 'cancel_entry' then
        update public.zikr_entries
        set status = 'cancelled', cancelled_at = now(), cancelled_by = v_member_id,
            cancel_reason = coalesce(v_mut->>'reason', 'Annulé par le membre')
        where client_mutation_id = (v_mut->>'target_client_mutation_id')::uuid
          and member_id = v_member_id and status = 'active';

      elsif v_type = 'quran_done' then
        perform public.quran_set_done(p_ziyara_id, (v_mut->>'cycle')::int, (v_mut->>'juz')::int, coalesce((v_mut->>'done')::boolean, true));

      else
        raise exception 'Type de mutation inconnu';
      end if;

      v_processed_ids := v_processed_ids || to_jsonb(v_mut_id::text);
    exception when others then
      if v_mut_id is not null then
        v_processed_ids := v_processed_ids || to_jsonb(v_mut_id::text);
        v_failed := v_failed || jsonb_build_object('id', v_mut_id, 'error', sqlerrm);
      end if;
    end;
  end loop;

  update public.group_members set last_synced_at = now() where id = v_member_id;
  return jsonb_build_object('processed_ids', v_processed_ids, 'failed', v_failed, 'synced_at', now());
end;
$function$;

-- Droits d'exécution (même régime que les autres fonctions : connectés seulement).
revoke execute on function public.quran_cycle_state(uuid, int), public.quran_progress(uuid), public.quran_take(uuid, int, int),
  public.quran_release(uuid, int, int), public.quran_set_done(uuid, int, int, boolean), public._quran_notify(uuid, uuid, int, text),
  public.quran_assign(uuid, int, int, uuid), public.quran_unassign(uuid, int, int), public.quran_auto_distribute(uuid, int, uuid[]) from public, anon;
grant execute on function public.quran_cycle_state(uuid, int), public.quran_progress(uuid), public.quran_take(uuid, int, int),
  public.quran_release(uuid, int, int), public.quran_set_done(uuid, int, int, boolean),
  public.quran_assign(uuid, int, int, uuid), public.quran_unassign(uuid, int, int), public.quran_auto_distribute(uuid, int, uuid[]) to authenticated;
