-- Correctif : faire sonner le téléphone pour les notifications créées dans l'app
-- (nouvel objectif, redistribution reçue, juz attribués, reste reporté de la veille).
-- L'envoi est fait par l'application (/api/push/dispatch) ; la base l'appelle toutes les 5 minutes
-- en filet de sécurité, uniquement s'il y a quelque chose à envoyer.
--
-- Prérequis hors migration (secrets, jamais dans le dépôt) :
--   select vault.create_secret('<secret>', 'push_dispatch_secret');
--   select vault.create_secret('https://<domaine>/api/push/dispatch', 'push_dispatch_url');
-- et la même valeur <secret> dans la variable PUSH_DISPATCH_SECRET de Vercel.

create extension if not exists pg_net;

alter table public.user_notifications add column if not exists push_sent_at timestamptz;
-- Les notifications existantes ne doivent pas sonner après coup.
update public.user_notifications set push_sent_at = now() where push_sent_at is null;
create index if not exists user_notifications_push_pending on public.user_notifications (created_at) where push_sent_at is null;

create or replace function public.push_dispatch_tick()
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_url text; v_secret text; v_hour int;
begin
  v_hour := extract(hour from now() at time zone 'Africa/Casablanca');
  if not exists (
    select 1 from public.user_notifications
    where push_sent_at is null and recipient_member_id is not null
      and created_at > now() - interval '12 hours'
      and (type in ('goal_assigned', 'redistribution_received', 'quran')
           or (type = 'carried_over' and v_hour between 7 and 21))
  ) then
    return;
  end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'push_dispatch_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'push_dispatch_secret';
  if v_url is null or v_secret is null then return; end if;
  perform net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', v_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 20000
  );
end $function$;

revoke all on function public.push_dispatch_tick() from public, anon, authenticated;

select cron.schedule('ziyara-push-dispatch', '*/5 * * * *', 'select public.push_dispatch_tick()');
