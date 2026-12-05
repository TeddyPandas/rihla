-- Messagerie privée membre ↔ gestionnaire (texte, photo, vocal), transfert, non-lus.
alter table public.group_members add column if not exists is_principal boolean not null default false;

-- Gestionnaire principal : le plus ancien gestionnaire de chaque voyage (modifiable ensuite).
update public.group_members g set is_principal = true
where g.role = 'cheikh' and g.id = (
  select g2.id from public.group_members g2 where g2.ziyara_id = g.ziyara_id and g2.role = 'cheikh' order by g2.created_at, g2.id limit 1
) and not exists (select 1 from public.group_members x where x.ziyara_id = g.ziyara_id and x.is_principal);

create or replace function public.is_principal(p_ziyara_id uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.group_members where user_id = auth.uid() and ziyara_id = p_ziyara_id and role = 'cheikh' and is_principal);
$$;

create table if not exists public.message_threads (
  id uuid primary key default gen_random_uuid(),
  ziyara_id uuid not null references public.ziyaras(id) on delete cascade,
  member_id uuid not null references public.group_members(id) on delete cascade,
  manager_id uuid not null references public.group_members(id) on delete cascade,
  created_at timestamptz not null default now(),
  last_message_at timestamptz not null default now(),
  unique (member_id, manager_id)
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.message_threads(id) on delete cascade,
  sender_id uuid references public.group_members(id) on delete set null,
  kind text not null check (kind in ('text','image','audio','system')),
  body text,
  media_path text,
  duration_s int,
  created_at timestamptz not null default now()
);
create index if not exists messages_thread_idx on public.messages(thread_id, created_at);

create table if not exists public.thread_reads (
  thread_id uuid not null references public.message_threads(id) on delete cascade,
  member_id uuid not null references public.group_members(id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (thread_id, member_id)
);

alter table public.message_threads enable row level security;
alter table public.messages enable row level security;
alter table public.thread_reads enable row level security;

create or replace function public.can_access_thread(p_thread uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (
    select 1 from public.message_threads t
    join public.group_members me on me.user_id = auth.uid() and me.ziyara_id = t.ziyara_id
    where t.id = p_thread and (me.id in (t.member_id, t.manager_id) or (me.role = 'cheikh' and me.is_principal))
  );
$$;

create policy threads_select on public.message_threads for select using (public.can_access_thread(id));
create policy messages_select on public.messages for select using (public.can_access_thread(thread_id));
-- thread_reads : aucune lecture directe (passe par les RPC)

-- Liste des gestionnaires que le membre peut écrire.
create or replace function public.message_managers(p_ziyara_id uuid)
returns table(id uuid, name text, is_principal boolean)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if public.current_member_id(p_ziyara_id) is null then raise exception 'Accès refusé'; end if;
  return query select g.id, coalesce(g.full_name, g.phone_e164), g.is_principal
    from public.group_members g where g.ziyara_id = p_ziyara_id and g.role = 'cheikh'
      and g.id <> public.current_member_id(p_ziyara_id)
    order by g.is_principal desc, g.full_name;
end $$;

-- Ouvre (ou retrouve) le fil entre moi (membre) et un gestionnaire.
create or replace function public.message_open_thread(p_ziyara_id uuid, p_manager_id uuid)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_me uuid := public.current_member_id(p_ziyara_id); v_id uuid;
begin
  if v_me is null then raise exception 'Accès refusé'; end if;
  if not exists (select 1 from public.group_members where id = p_manager_id and ziyara_id = p_ziyara_id and role = 'cheikh') then
    raise exception 'Gestionnaire introuvable'; end if;
  if p_manager_id = v_me then raise exception 'Impossible de vous écrire à vous-même'; end if;
  insert into public.message_threads(ziyara_id, member_id, manager_id) values (p_ziyara_id, v_me, p_manager_id)
    on conflict (member_id, manager_id) do nothing;
  select id into v_id from public.message_threads where member_id = v_me and manager_id = p_manager_id;
  return v_id;
end $$;

create or replace function public._message_notify(p_thread uuid, p_to uuid, p_from_name text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare v_z uuid;
begin
  select ziyara_id into v_z from public.message_threads where id = p_thread;
  insert into public.user_notifications(ziyara_id, recipient_member_id, type, title_fr, title_ar, body_fr, body_ar, payload)
  values (v_z, p_to, 'message', 'Nouveau message', 'رسالة جديدة', 'Message de ' || p_from_name, 'رسالة من ' || p_from_name, jsonb_build_object('thread_id', p_thread));
end $$;

-- Envoi d'un message dans un fil (par le membre, le gestionnaire du fil ou le principal).
create or replace function public.message_send(p_thread uuid, p_kind text, p_body text, p_media_path text, p_duration int)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare t public.message_threads; v_me uuid; v_id uuid; v_name text; v_to uuid;
begin
  if not public.can_access_thread(p_thread) then raise exception 'Accès refusé'; end if;
  if p_kind not in ('text','image','audio') then raise exception 'Type invalide'; end if;
  if p_kind = 'text' and coalesce(btrim(p_body), '') = '' then raise exception 'Message vide'; end if;
  if p_kind <> 'text' and p_media_path is null then raise exception 'Fichier manquant'; end if;
  select * into t from public.message_threads where id = p_thread;
  v_me := public.current_member_id(t.ziyara_id);
  insert into public.messages(thread_id, sender_id, kind, body, media_path, duration_s)
    values (p_thread, v_me, p_kind, nullif(btrim(coalesce(p_body,'')), ''), p_media_path, p_duration) returning id into v_id;
  update public.message_threads set last_message_at = now() where id = p_thread;
  insert into public.thread_reads(thread_id, member_id) values (p_thread, v_me)
    on conflict (thread_id, member_id) do update set last_read_at = now();
  select coalesce(full_name, phone_e164) into v_name from public.group_members where id = v_me;
  v_to := case when v_me = t.member_id then t.manager_id else t.member_id end;
  perform public._message_notify(p_thread, v_to, v_name);
  return v_id;
end $$;

-- Transfert du fil à un autre gestionnaire (par le gestionnaire du fil ou le principal).
create or replace function public.message_forward(p_thread uuid, p_new_manager uuid)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare t public.message_threads; v_me uuid; v_target uuid; v_name text; v_old text;
begin
  select * into t from public.message_threads where id = p_thread;
  if t.id is null or not public.can_access_thread(p_thread) then raise exception 'Accès refusé'; end if;
  v_me := public.current_member_id(t.ziyara_id);
  if v_me = t.member_id then raise exception 'Réservé aux gestionnaires'; end if;
  if not exists (select 1 from public.group_members where id = p_new_manager and ziyara_id = t.ziyara_id and role = 'cheikh') then
    raise exception 'Gestionnaire introuvable'; end if;
  if p_new_manager = t.manager_id then return p_thread; end if;
  select coalesce(full_name, phone_e164) into v_name from public.group_members where id = p_new_manager;
  select coalesce(full_name, phone_e164) into v_old from public.group_members where id = t.manager_id;
  select id into v_target from public.message_threads where member_id = t.member_id and manager_id = p_new_manager;
  if v_target is null then
    update public.message_threads set manager_id = p_new_manager where id = p_thread;
    v_target := p_thread;
  else
    update public.messages set thread_id = v_target where thread_id = p_thread;
    delete from public.message_threads where id = p_thread;
  end if;
  insert into public.messages(thread_id, sender_id, kind, body) values (v_target, null, 'system', 'Conversation transmise de ' || v_old || ' à ' || v_name);
  update public.message_threads set last_message_at = now() where id = v_target;
  perform public._message_notify(v_target, p_new_manager, 'transfert');
  return v_target;
end $$;

create or replace function public.message_mark_read(p_thread uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
declare v_z uuid; v_me uuid;
begin
  if not public.can_access_thread(p_thread) then raise exception 'Accès refusé'; end if;
  select ziyara_id into v_z from public.message_threads where id = p_thread;
  v_me := public.current_member_id(v_z);
  insert into public.thread_reads(thread_id, member_id) values (p_thread, v_me)
    on conflict (thread_id, member_id) do update set last_read_at = now();
end $$;

-- Mes fils (le principal voit aussi tous les autres, marqués « supervision »).
create or replace function public.message_threads_list(p_ziyara_id uuid)
returns table(id uuid, member_id uuid, member_name text, manager_id uuid, manager_name text, last_at timestamptz, last_kind text, last_body text, unread int, mine boolean)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_me uuid := public.current_member_id(p_ziyara_id);
begin
  if v_me is null then raise exception 'Accès refusé'; end if;
  return query
  select t.id, t.member_id, coalesce(m.full_name, m.phone_e164), t.manager_id, coalesce(g.full_name, g.phone_e164), t.last_message_at,
    lm.kind, lm.body,
    (select count(*)::int from public.messages x where x.thread_id = t.id and x.sender_id is distinct from v_me and x.kind <> 'system'
       and x.created_at > coalesce((select r.last_read_at from public.thread_reads r where r.thread_id = t.id and r.member_id = v_me), '-infinity'::timestamptz)) as unread,
    (v_me in (t.member_id, t.manager_id)) as mine
  from public.message_threads t
  join public.group_members m on m.id = t.member_id
  join public.group_members g on g.id = t.manager_id
  left join lateral (select kind, body from public.messages z where z.thread_id = t.id order by z.created_at desc limit 1) lm on true
  where t.ziyara_id = p_ziyara_id and public.can_access_thread(t.id)
  order by t.last_message_at desc;
end $$;

create or replace function public.message_unread_count(p_ziyara_id uuid)
returns int language plpgsql stable security definer set search_path to 'public' as $$
declare v_me uuid := public.current_member_id(p_ziyara_id); n int;
begin
  if v_me is null then return 0; end if;
  select coalesce(sum((select count(*) from public.messages x where x.thread_id = t.id and x.sender_id is distinct from v_me and x.kind <> 'system'
    and x.created_at > coalesce((select r.last_read_at from public.thread_reads r where r.thread_id = t.id and r.member_id = v_me), '-infinity'::timestamptz))), 0)::int into n
  from public.message_threads t where t.ziyara_id = p_ziyara_id and v_me in (t.member_id, t.manager_id);
  return n;
end $$;

revoke execute on function public.is_principal(uuid), public.can_access_thread(uuid), public.message_managers(uuid), public.message_open_thread(uuid, uuid),
  public._message_notify(uuid, uuid, text), public.message_send(uuid, text, text, text, int), public.message_forward(uuid, uuid),
  public.message_mark_read(uuid), public.message_threads_list(uuid), public.message_unread_count(uuid) from public, anon;
grant execute on function public.is_principal(uuid), public.can_access_thread(uuid), public.message_managers(uuid), public.message_open_thread(uuid, uuid),
  public.message_send(uuid, text, text, text, int), public.message_forward(uuid, uuid),
  public.message_mark_read(uuid), public.message_threads_list(uuid), public.message_unread_count(uuid) to authenticated;

-- Pièces jointes (photos, vocaux) : bucket privé, dossier = id du fil.
insert into storage.buckets (id, name, public, file_size_limit) values ('messages', 'messages', false, 10485760) on conflict (id) do nothing;
create policy messages_files_select on storage.objects for select to authenticated
  using (bucket_id = 'messages' and public.can_access_thread(((storage.foldername(name))[1])::uuid));
create policy messages_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'messages' and public.can_access_thread(((storage.foldername(name))[1])::uuid));
