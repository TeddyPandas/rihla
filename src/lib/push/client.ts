import { createClient } from '@/lib/supabase/client';

async function currentSubscription(): Promise<PushSubscription | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator) || typeof window === 'undefined' || !('PushManager' in window)) return null;
  const reg = await navigator.serviceWorker.getRegistration('/sw.js');
  return (await reg?.pushManager.getSubscription()) ?? null;
}

/**
 * Si ce téléphone a déjà accepté les notifications mais que le serveur ne le connaît pas pour cette personne
 * (activation ratée, ancienne version), on le réenregistre. Sans effet sinon.
 */
export async function syncPushSubscription(memberId: string): Promise<void> {
  try {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    const sub = await currentSubscription();
    if (!sub) return;
    const j = sub.toJSON();
    if (!j.endpoint || !j.keys?.p256dh || !j.keys?.auth) return;
    const supabase = createClient();
    // Les règles d'accès ne montrent que les téléphones de la personne connectée.
    const { data } = await supabase.from('push_subscriptions').select('id').eq('endpoint', j.endpoint).limit(1);
    if (data && data.length > 0) return;
    await supabase.from('push_subscriptions').insert({ member_id: memberId, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth });
  } catch {
    /* sans réseau ou sans service worker : on réessaiera à la prochaine ouverture */
  }
}

/** À la déconnexion : ce téléphone ne doit plus recevoir les notifications de cette personne. */
export async function forgetPushSubscription(): Promise<void> {
  try {
    const sub = await currentSubscription();
    if (!sub) return;
    await createClient().from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
    await sub.unsubscribe();
  } catch {
    /* ignore */
  }
}
