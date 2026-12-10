-- Nouveau créneau « Avant Fajr », placé avant « fajr ».
-- « morning » reste dans le type (Postgres ne permet pas de retirer une valeur) mais n'est plus proposé dans l'app.
alter type public.time_slot add value if not exists 'prefajr' before 'fajr';
