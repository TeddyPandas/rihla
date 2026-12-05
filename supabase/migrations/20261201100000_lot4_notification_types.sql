-- Autorise les nouveaux types de notification (Coran, messagerie).
alter table public.user_notifications drop constraint if exists user_notifications_type_check;
alter table public.user_notifications add constraint user_notifications_type_check
  check (type = any (array['goal_assigned','redistribution_received','pot_opened','entry_corrected','carried_over','reminder','quran','message']::text[]));
