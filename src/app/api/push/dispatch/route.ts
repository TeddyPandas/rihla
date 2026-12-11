import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { getFesCurrentTime } from '@/lib/prayer/fes-schedule';
import { pushConfigured, sendToMembers, type PushPayload } from '@/lib/push/send';

// Fait sonner le téléphone pour les notifications créées dans l'app : nouvel objectif, redistribution reçue,
// juz attribués, reste reporté de la veille. Chaque notification n'est envoyée qu'une fois (push_sent_at).
// Appelé par le gestionnaire juste après son action, et toutes les 5 minutes par la base (filet de sécurité).
// Les rappels et les messages ont déjà leur propre envoi : ils ne passent pas par ici.

const TYPES_DAY = ['goal_assigned', 'redistribution_received', 'quran', 'names'];
const TYPE_NIGHT_HELD = 'carried_over'; // créés à minuit : envoyés à partir de 7 h (heure de Fès)
const WINDOW_HOURS = 12;

export async function POST(request: Request) {
  try {
    const admin = createAdminSupabaseClient();
    const secret = process.env.PUSH_DISPATCH_SECRET;
    const fromDb = !!secret && request.headers.get('x-push-secret') === secret;

    let ziyaraId: string | null = null;
    if (!fromDb) {
      const supabase = await createServerSupabaseClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return NextResponse.json({ error: 'Non authentifié' }, { status: 401 });
      const body = await request.json().catch(() => ({}));
      ziyaraId = String((body as { ziyaraId?: string }).ziyaraId || '');
      const { data: caller } = await admin
        .from('group_members').select('id').eq('user_id', user.id).eq('ziyara_id', ziyaraId).eq('role', 'cheikh').maybeSingle();
      if (!caller) return NextResponse.json({ error: 'Action réservée au gestionnaire' }, { status: 403 });
    }
    if (!pushConfigured()) return NextResponse.json({ sent: 0, reason: 'push non configuré' });

    const hour = Number(getFesCurrentTime().slice(0, 2));
    const types = hour >= 7 && hour < 22 ? [...TYPES_DAY, TYPE_NIGHT_HELD] : TYPES_DAY;
    const since = new Date(Date.now() - WINDOW_HOURS * 3600 * 1000).toISOString();

    // « Réserver » les notifications à envoyer : une seule exécution peut les prendre.
    let claim = admin
      .from('user_notifications')
      .update({ push_sent_at: new Date().toISOString() })
      .is('push_sent_at', null)
      .in('type', types)
      .not('recipient_member_id', 'is', null)
      .gt('created_at', since);
    if (ziyaraId) claim = claim.eq('ziyara_id', ziyaraId);
    const { data: claimed, error } = await claim.select('id, ziyara_id, type, recipient_member_id, title_fr, title_ar, body_fr, body_ar');
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    if (!claimed || claimed.length === 0) return NextResponse.json({ sent: 0, notifications: 0 });

    // Seules les notifications du voyage que voient les membres font sonner le téléphone :
    // un voyage en préparation (pas encore actif) ne doit pas déranger les membres.
    const { data: activeRows } = await admin.from('ziyaras').select('id').eq('is_active', true);
    const activeIds = new Set((activeRows ?? []).map((z) => z.id as string));
    const toSend = claimed.filter((n) => activeIds.has(n.ziyara_id as string));
    if (toSend.length === 0) return NextResponse.json({ sent: 0, notifications: claimed.length, skipped: claimed.length });

    const byMember = new Map<string, typeof claimed>();
    for (const n of toSend) {
      const k = n.recipient_member_id as string;
      byMember.set(k, [...(byMember.get(k) ?? []), n]);
    }
    const { data: langs } = await admin.from('group_members').select('id, preferred_lang').in('id', [...byMember.keys()]);
    const isAr = new Map((langs ?? []).map((l) => [l.id as string, l.preferred_lang === 'ar']));

    const items: { memberId: string; payload: PushPayload }[] = [];
    for (const [memberId, list] of byMember) {
      const ar = isAr.get(memberId) ?? false;
      const url = list.every((n) => n.type === 'names') ? '/coran?tab=noms' : list.every((n) => n.type === 'quran' || n.type === 'names') ? '/coran' : list.length === 1 ? '/' : '/notifications';
      const payload: PushPayload =
        list.length === 1
          ? {
              title: (ar ? list[0].title_ar : list[0].title_fr) || list[0].title_fr || 'Zaadul Moussafir',
              body: (ar ? list[0].body_ar : list[0].body_fr) || list[0].body_fr || '',
              url,
            }
          : {
              title: ar ? `${list.length} إشعارات جديدة` : `${list.length} nouvelles notifications`,
              body: list.map((n) => (ar ? n.title_ar : n.title_fr) || n.title_fr).join(' · '),
              url,
            };
      items.push({ memberId, payload });
    }
    let sent = 0;
    try {
      sent = await sendToMembers(admin, items);
    } catch (e) {
      // Échec technique de l'envoi : les notifications redeviennent « à envoyer » pour le prochain passage.
      await admin.from('user_notifications').update({ push_sent_at: null }).in('id', toSend.map((n) => n.id as string));
      throw e;
    }
    return NextResponse.json({ sent, notifications: claimed.length });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Erreur' }, { status: 500 });
  }
}
