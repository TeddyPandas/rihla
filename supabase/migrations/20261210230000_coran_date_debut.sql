-- Coran : date de début propre (ex. le lendemain de l'arrivée). Vide = premier jour du voyage.
-- Les périodes (Coran n° 1, 2…) sont découpées à partir de cette date.
alter table public.quran_settings add column if not exists start_date date;
