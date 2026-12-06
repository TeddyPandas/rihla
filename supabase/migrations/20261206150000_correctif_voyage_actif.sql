-- Correctif : seul le gestionnaire principal peut changer le voyage que voient les membres
-- (si le voyage n'a aucun principal, tout gestionnaire de ce voyage le peut, comme avant).
create or replace function public.set_active_ziyara(p_ziyara_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if not public.is_cheikh(p_ziyara_id) then raise exception 'Réservé aux gestionnaires'; end if;
  if exists (select 1 from public.group_members where ziyara_id = p_ziyara_id and role = 'cheikh' and is_principal)
     and not public.is_principal(p_ziyara_id) then
    raise exception 'Seul le gestionnaire principal peut changer le voyage actif';
  end if;
  update public.ziyaras set is_active = false where is_active;
  update public.ziyaras set is_active = true where id = p_ziyara_id;
end $function$;

-- Correctif : la personne qui crée un voyage en devient le gestionnaire principal.
create or replace function public.create_ziyara(p_title_fr text, p_title_ar text, p_city text, p_timezone text, p_start date, p_end date, p_copy_from uuid default null::uuid, p_copy_members boolean default false)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare new_id uuid; me record; src uuid := p_copy_from;
begin
  if auth.uid() is null then raise exception 'Non authentifié'; end if;
  if src is not null and not public.is_cheikh(src) then raise exception 'Réservé aux gestionnaires du voyage source'; end if;
  if src is null and not exists (select 1 from public.group_members where user_id = auth.uid() and role = 'cheikh') then
    raise exception 'Réservé aux gestionnaires';
  end if;
  if p_end < p_start then raise exception 'Dates invalides'; end if;

  select * into me from public.group_members where user_id = auth.uid() and role = 'cheikh'
    order by (ziyara_id = src) desc nulls last, created_at limit 1;

  insert into public.ziyaras(title_fr, title_ar, city, timezone, start_date, end_date, is_active)
  values (p_title_fr, p_title_ar, p_city, coalesce(p_timezone, 'Africa/Casablanca'), p_start, p_end, false)
  returning id into new_id;

  insert into public.group_members(ziyara_id, user_id, phone_e164, full_name, role, must_change_password, preferred_lang, is_principal)
  values (new_id, auth.uid(), me.phone_e164, me.full_name, 'cheikh', false, me.preferred_lang, true);

  if src is not null then
    insert into public.zikr_definitions(ziyara_id, name_fr, name_ar, arabic_text, scope, default_slot, sort_order, distribution_mode, slot_plan, carry_over)
    select new_id, name_fr, name_ar, arabic_text, scope, default_slot, sort_order, distribution_mode, slot_plan, carry_over
    from public.zikr_definitions where ziyara_id = src;

    if p_copy_members then
      insert into public.group_members(ziyara_id, user_id, phone_e164, full_name, role, must_change_password, preferred_lang)
      select new_id, user_id, phone_e164, full_name, role, false, preferred_lang
      from public.group_members where ziyara_id = src and user_id <> auth.uid();
    end if;
  end if;
  return new_id;
end $function$;
