-- Correctif (relecture) : les fonctions internes qui créent des notifications ne doivent pas être
-- appelables directement par un membre connecté (sinon n'importe qui pourrait faire sonner le téléphone
-- des autres). Elles restent utilisées par les fonctions de l'app, qui s'exécutent avec les droits du propriétaire.
revoke execute on function public._message_notify(uuid, uuid, text) from public, anon, authenticated;
revoke execute on function public._quran_notify(uuid, uuid, integer, text) from public, anon, authenticated;

-- À faire plus tard (avertissement de rangement, sans risque) : déplacer pg_net du schéma « public »
-- vers « extensions » (drop extension pg_net; create extension pg_net with schema extensions;).
