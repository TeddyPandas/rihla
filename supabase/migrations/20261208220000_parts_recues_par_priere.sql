-- Parts reçues d'une redistribution, avec l'heure de réception, pour la personne connectée.
-- Sert à répartir une part reçue sur les prières restantes de la journée (calcul fait sur le téléphone).
-- Seules les colonnes utiles sont renvoyées : le membre ne voit pas qui a donné.
create or replace function public.get_my_received_parts(p_ziyara_id uuid)
returns table (id uuid, zikr_id uuid, to_date date, quantity bigint, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.id, r.zikr_id, coalesce(r.to_date, r.target_date), r.quantity, r.created_at
  from public.goal_redistributions r
  where r.ziyara_id = p_ziyara_id
    and r.to_member_id = public.current_member_id(p_ziyara_id)
    and r.mode = 'targeted'
    and r.status = 'active'
  order by r.created_at;
$$;

revoke execute on function public.get_my_received_parts(uuid) from public, anon;
grant execute on function public.get_my_received_parts(uuid) to authenticated;
