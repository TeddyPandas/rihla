-- Biographies (plusieurs figures, texte FR + arabe optionnel, photo, lieu) et informations générales.
create table if not exists public.ziyara_bios (
  id uuid primary key default gen_random_uuid(),
  ziyara_id uuid not null references public.ziyaras(id) on delete cascade,
  name_fr text not null,
  name_ar text,
  subtitle_fr text,
  body_fr text not null default '',
  body_ar text,
  photo_path text,
  location text,
  place_id uuid references public.ziyara_places(id) on delete set null,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists ziyara_bios_ziyara_idx on public.ziyara_bios (ziyara_id, sort_order);
alter table public.ziyara_bios enable row level security;
create policy ziyara_bios_select on public.ziyara_bios for select using (public.current_member_id(ziyara_id) is not null);
create policy ziyara_bios_cheikh_all on public.ziyara_bios for all using (public.is_cheikh(ziyara_id)) with check (public.is_cheikh(ziyara_id));

-- Photos : lecture publique (figures historiques), écriture réservée aux gestionnaires du voyage (dossier = id du voyage).
insert into storage.buckets (id, name, public, file_size_limit) values ('bios', 'bios', true, 5242880) on conflict (id) do nothing;
create policy bios_files_write on storage.objects for all to authenticated
  using (bucket_id = 'bios' and public.is_cheikh(((storage.foldername(name))[1])::uuid))
  with check (bucket_id = 'bios' and public.is_cheikh(((storage.foldername(name))[1])::uuid));

insert into public.ziyara_bios (ziyara_id, name_fr, name_ar, subtitle_fr, body_fr, body_ar, location, sort_order)
select z.id,
  'Cheikh Ahmed Skiredj',
  'الشيخ أحمد سكيرج',
  'Savant et juge, voie tijane (1878–1944)',
  E'Sidi Ahmed Skiredj (Aḥmad ibn al-ʿAyyāshī Sukayrij al-Fāsī) est un savant et juge (cadi) marocain, originaire de Fès, grande figure de la voie tijane. Il est né en 1878 et décédé en 1944 à Marrakech.\n\nIl a laissé une œuvre abondante. Il est connu notamment pour « Kachf al-hijab », consacré aux compagnons de Cheikh Ahmed Tijani, et pour « Bulugh al-amani », sur l’autorisation (ijaza) donnée au disciple du wird tijani.',
  E'أحمد بن العياشي سكيرج الفاسي (1878–1944)، عالم وقاضٍ مغربي، ومن أعلام الطريقة التجانية. ألّف كتبًا كثيرة، من أشهرها «كشف الحجاب عمّن تلاقى مع الشيخ التجاني من الأصحاب» و«بلوغ الأماني في الإجازة لمريد الورد التجاني». توفي بمراكش سنة 1944.',
  'Marrakech',
  20
from public.ziyaras z
where not exists (select 1 from public.ziyara_bios b where b.ziyara_id = z.id);

-- Informations générales (catégorie « infos »), modifiables dans l'espace gestionnaire.
insert into public.ziyara_info (ziyara_id, category, title_fr, title_ar, body_fr, body_ar, sort_order)
select z.id, 'infos', v.t_fr, v.t_ar, v.b_fr, v.b_ar, v.ord
from public.ziyaras z
cross join (values
  ('Ouverture de la ziyara', 'افتتاح الزيارة',
   E'La ziyara est ouverte par le cheikh, qui effectue la première ziyara à Fès.',
   'يفتتح الشيخ الزيارة بأداء أول زيارة في فاس.', 1),
  ('Bonnes manières de la ziyara', 'آداب الزيارة',
   E'• Renouveler son intention avant d’entrer, être en état de pureté, vêtements propres et sobres.\n• Entrer dans le calme : voix basse, téléphone en silence.\n• Saluer les occupants des lieux, puis invoquer Allah pour les défunts, pour soi et pour tous les musulmans.\n• Respecter le rythme du groupe et les indications du gestionnaire.',
   E'• تجديد النية قبل الدخول، والطهارة، واللباس النظيف المحتشم.\n• الدخول بسكينة وخفض الصوت وإسكات الهاتف.\n• السلام على أهل المكان ثم الدعاء لهم ولنفسه وللمسلمين.\n• احترام نظام المجموعة وتوجيهات المسؤول.', 2),
  ('Salutation à l’entrée d’un cimetière', 'السلام عند دخول المقبرة',
   E'Formule transmise par le Prophète ﷺ (rapportée par Muslim) :\n\nالسلام عليكم أهل الديار من المؤمنين والمسلمين، وإنا إن شاء الله بكم لاحقون، نسأل الله لنا ولكم العافية.\n\n« Que la paix soit sur vous, habitants de ces demeures, croyants et musulmans. Nous vous rejoindrons, s’il plaît à Allah. Nous demandons à Allah le salut pour nous et pour vous. »\n\nLe gestionnaire peut ajouter ici les formules et invocations propres au groupe.',
   E'السلام عليكم أهل الديار من المؤمنين والمسلمين، وإنا إن شاء الله بكم لاحقون، نسأل الله لنا ولكم العافية. (رواه مسلم)', 3),
  ('Invocations utiles', 'أدعية مفيدة',
   E'• Demander le pardon et la miséricorde pour les défunts et pour ses parents.\n• Prier sur le Prophète ﷺ.\n• Demander à Allah l’acceptation de la ziyara et la sincérité.\n\nLe gestionnaire peut compléter cette rubrique avec les invocations qu’il souhaite faire réciter au groupe.',
   E'• الدعاء بالمغفرة والرحمة للأموات وللوالدين.\n• الصلاة على النبي ﷺ.\n• سؤال الله قبول الزيارة والإخلاص.', 4)
) as v(t_fr, t_ar, b_fr, b_ar, ord)
where not exists (select 1 from public.ziyara_info i where i.ziyara_id = z.id and i.title_fr = v.t_fr);
