-- Temps réel sur les juz : la pastille Coran et la grille du membre suivent les attributions du gestionnaire.
-- (Le code écoutait déjà quran_juz, mais la table n'était pas publiée : aucun événement n'arrivait.)
do $$ begin
  alter publication supabase_realtime add table public.quran_juz;
exception when duplicate_object then null; end $$;
