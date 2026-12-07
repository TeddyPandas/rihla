-- Règles sur les rôles :
-- 1. Le rôle du gestionnaire principal ne peut pas être changé (ni retiré).
-- 2. Seul le gestionnaire principal peut retirer à quelqu'un ses droits de gestionnaire
--    (si le voyage n'a aucun principal, tout gestionnaire le peut, comme avant).
-- 3. Nommer quelqu'un gestionnaire reste possible pour tout gestionnaire.
create or replace function public.set_member_role(p_ziyara_id uuid, p_member_id uuid, p_role user_role)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_target record;
begin
  if not public.is_cheikh(p_ziyara_id) then raise exception 'Action réservée au gestionnaire'; end if;
  select * into v_target from public.group_members where id = p_member_id and ziyara_id = p_ziyara_id;
  if not found then raise exception 'Membre introuvable'; end if;
  if v_target.is_principal then
    raise exception 'Le rôle du gestionnaire principal ne peut pas être changé';
  end if;
  if p_role = 'member' and v_target.role = 'cheikh'
     and exists (select 1 from public.group_members where ziyara_id = p_ziyara_id and role = 'cheikh' and is_principal)
     and not public.is_principal(p_ziyara_id) then
    raise exception 'Seul le gestionnaire principal peut retirer les droits de gestionnaire';
  end if;
  if p_role = 'member' and not exists (
    select 1 from public.group_members where ziyara_id = p_ziyara_id and role = 'cheikh' and id <> p_member_id
  ) then
    raise exception 'Il faut au moins un gestionnaire';
  end if;
  update public.group_members set role = p_role where id = p_member_id and ziyara_id = p_ziyara_id;
end;
$function$;
