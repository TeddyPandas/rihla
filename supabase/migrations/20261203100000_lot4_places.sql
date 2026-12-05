-- Lieux à visiter (carte) : lisibles par les membres du voyage, gérés par les gestionnaires.
create table if not exists public.ziyara_places (
  id uuid primary key default gen_random_uuid(),
  ziyara_id uuid not null references public.ziyaras(id) on delete cascade,
  name_fr text not null,
  name_ar text,
  city text,
  kind text not null default 'other' check (kind in ('mosque','zawiya','cemetery','other')),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  note text,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists ziyara_places_ziyara_idx on public.ziyara_places (ziyara_id, sort_order);

alter table public.ziyara_places enable row level security;
create policy ziyara_places_select on public.ziyara_places for select
  using (public.current_member_id(ziyara_id) is not null);
create policy ziyara_places_cheikh_all on public.ziyara_places for all
  using (public.is_cheikh(ziyara_id)) with check (public.is_cheikh(ziyara_id));

-- Lieux déjà identifiés à partir des liens fournis (coordonnées lues dans les liens Google Maps).
insert into public.ziyara_places (ziyara_id, name_fr, city, kind, lat, lng, sort_order)
select z.id, v.name_fr, v.city, v.kind, v.lat, v.lng, v.ord
from public.ziyaras z
cross join (values
  ('Zawiya Mawlana Ibn Abi Nasr', 'Fès', 'zawiya', 34.0618639, -4.9801423, 10),
  ('Zaouia Sidi Larbi ben Sayeh', 'Rabat', 'zawiya', 34.0272186, -6.840179, 20),
  ('Zawiya Imam Nazifi', 'Casablanca', 'zawiya', 33.553485, -7.5997774, 30),
  ('Zawiya (médina)', 'Casablanca', 'zawiya', 33.5966817, -7.6199375, 40)
) as v(name_fr, city, kind, lat, lng, ord)
where not exists (select 1 from public.ziyara_places p where p.ziyara_id = z.id);
