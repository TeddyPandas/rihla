-- Troisième rubrique d'informations : « Invocations ».
alter table public.ziyara_info drop constraint if exists ziyara_info_category_check;
alter table public.ziyara_info add constraint ziyara_info_category_check check (category in ('programme', 'infos', 'invocations'));

-- Les fiches d'invocations et de bonnes manières y passent, dans tous les voyages.
update public.ziyara_info set category = 'invocations'
where category = 'infos' and title_fr in ('Salutation à l’entrée d’un cimetière', 'Invocations utiles', 'Bonnes manières de la ziyara');
