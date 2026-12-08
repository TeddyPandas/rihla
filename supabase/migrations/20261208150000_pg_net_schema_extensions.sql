-- pg_net n'est pas déplaçable : on le recrée dans le schéma « extensions » (avertissement Supabase).
-- Ses fonctions restent dans le schéma « net » (net.http_post), utilisées par push_dispatch_tick.
drop extension if exists pg_net;
create extension pg_net with schema extensions;
