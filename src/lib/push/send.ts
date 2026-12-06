import * as webpushModule from 'web-push';

// « web-push » est un module CommonJS : selon l'empaquetage, ses fonctions sont sur l'export par défaut ou à la racine.
const webpush = ((webpushModule as unknown as { default?: typeof webpushModule }).default ?? webpushModule) as typeof webpushModule;
import type { createAdminSupabaseClient } from '@/lib/supabase/admin';

type Admin = ReturnType<typeof createAdminSupabaseClient>;

export interface PushPayload {
  title: string;
  body: string;
  url: string;
}

export function pushConfigured(): boolean {
  return !!(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}

let vapidSet = false;
function ensureVapid() {
  if (vapidSet) return;
  webpush.setVapidDetails(
    'mailto:contact@zaadul-moussafir.app',
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY as string,
    process.env.VAPID_PRIVATE_KEY as string
  );
  vapidSet = true;
}

/**
 * Téléphones d'une liste de membres. Un téléphone est rattaché à la PERSONNE et non à un voyage :
 * on retrouve tous les téléphones qu'elle a activés, quel que soit le voyage où elle les a activés.
 * Renvoie, pour chaque membre demandé, ses abonnements (sans doublon).
 */
export async function subscriptionsForMembers(admin: Admin, memberIds: string[]) {
  const out = new Map<string, { id: string; endpoint: string; p256dh: string; auth: string }[]>();
  if (memberIds.length === 0) return out;
  const { data: targets } = await admin.from('group_members').select('id, user_id').in('id', memberIds);
  const userIds = [...new Set((targets ?? []).map((t) => t.user_id as string))];
  if (userIds.length === 0) return out;
  const { data: allRows } = await admin.from('group_members').select('id, user_id').in('user_id', userIds);
  const rowsByUser = new Map<string, string[]>();
  for (const r of allRows ?? []) {
    const list = rowsByUser.get(r.user_id as string) ?? [];
    list.push(r.id as string);
    rowsByUser.set(r.user_id as string, list);
  }
  const allMemberIds = (allRows ?? []).map((r) => r.id as string);
  const { data: subs } = await admin.from('push_subscriptions').select('id, member_id, endpoint, p256dh, auth').in('member_id', allMemberIds);
  for (const t of targets ?? []) {
    const mine = new Set(rowsByUser.get(t.user_id as string) ?? []);
    const seen = new Set<string>();
    const list = (subs ?? [])
      .filter((s) => mine.has(s.member_id as string))
      .filter((s) => (seen.has(s.endpoint as string) ? false : (seen.add(s.endpoint as string), true)))
      .map((s) => ({ id: s.id as string, endpoint: s.endpoint as string, p256dh: s.p256dh as string, auth: s.auth as string }));
    out.set(t.id as string, list);
  }
  return out;
}

/** Envoie un message à chaque membre (payload propre à chacun). Les téléphones désinscrits sont nettoyés. */
export async function sendToMembers(admin: Admin, items: { memberId: string; payload: PushPayload }[]): Promise<number> {
  if (!pushConfigured() || items.length === 0) return 0;
  ensureVapid();
  const subsByMember = await subscriptionsForMembers(admin, [...new Set(items.map((i) => i.memberId))]);
  let sent = 0;
  const dead = new Set<string>();
  await Promise.all(
    items.flatMap((it) =>
      (subsByMember.get(it.memberId) ?? []).map(async (s) => {
        try {
          await webpush.sendNotification(
            { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
            JSON.stringify({
              title: it.payload.title.slice(0, 80),
              body: it.payload.body.slice(0, 300),
              url: it.payload.url,
            })
          );
          sent++;
        } catch (err) {
          const code = (err as { statusCode?: number }).statusCode;
          if (code === 404 || code === 410) dead.add(s.id);
        }
      })
    )
  );
  if (dead.size) await admin.from('push_subscriptions').delete().in('id', [...dead]);
  return sent;
}
