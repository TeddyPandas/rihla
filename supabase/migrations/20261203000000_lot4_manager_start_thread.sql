-- Un gestionnaire peut lancer une conversation avec un membre.

create or replace function public.message_members(p_ziyara_id uuid)
returns table(id uuid, name text)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_me uuid := public.current_member_id(p_ziyara_id);
begin
  if v_me is null or not exists (select 1 from public.group_members where group_members.id = v_me and role = 'cheikh') then
    raise exception 'Accès refusé';
  end if;
  return query select g.id, coalesce(g.full_name, g.phone_e164)
    from public.group_members g
    where g.ziyara_id = p_ziyara_id and g.role <> 'cheikh'
    order by coalesce(g.full_name, g.phone_e164);
end $$;

-- Ouvre (ou retrouve) le fil entre moi (gestionnaire) et un membre.
create or replace function public.message_open_thread_for_member(p_ziyara_id uuid, p_member_id uuid)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_me uuid := public.current_member_id(p_ziyara_id); v_id uuid;
begin
  if v_me is null or not exists (select 1 from public.group_members where group_members.id = v_me and role = 'cheikh') then
    raise exception 'Accès refusé';
  end if;
  if not exists (select 1 from public.group_members where id = p_member_id and ziyara_id = p_ziyara_id and role <> 'cheikh') then
    raise exception 'Membre introuvable';
  end if;
  insert into public.message_threads(ziyara_id, member_id, manager_id) values (p_ziyara_id, p_member_id, v_me)
    on conflict (member_id, manager_id) do nothing;
  select id into v_id from public.message_threads where member_id = p_member_id and manager_id = v_me;
  return v_id;
end $$;

revoke execute on function public.message_members(uuid), public.message_open_thread_for_member(uuid, uuid) from public, anon;
grant execute on function public.message_members(uuid), public.message_open_thread_for_member(uuid, uuid) to authenticated;
