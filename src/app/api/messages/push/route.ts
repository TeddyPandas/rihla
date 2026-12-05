import { NextResponse } from 'next/server';
import webpush from 'web-push';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';

// Prévient l'autre personne d'un fil qu'un message est arrivé (le contenu n'est jamais envoyé).
export async function POST(request: Request) {
  try {
    const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    const priv = process.env.VAPID_PRIVATE_KEY;
    if (!pub || !priv) return NextResponse.json({ sent: 0, reason: 'push non configuré' });

    const supabase = await createServerSupabaseClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Non authentifié' }, { status: 401 });

    const { threadId } = await request.json();
    // La lecture passe par les règles d'accès : seul un participant du fil obtient une ligne.
    const { data: t } = await supabase.from('message_threads').select('id, ziyara_id, member_id, manager_id').eq('id', String(threadId || '')).maybeSingle();
    if (!t) return NextResponse.json({ error: 'Accès refusé' }, { status: 403 });

    const admin = createAdminSupabaseClient();
    const { data: me } = await admin.from('group_members').select('id, full_name').eq('user_id', user.id).eq('ziyara_id', t.ziyara_id).maybeSingle();
    if (!me) return NextResponse.json({ error: 'Accès refusé' }, { status: 403 });
    const toId = me.id === t.member_id ? t.manager_id : t.member_id;
    const toIsManager = toId === t.manager_id;

    const { data: subs } = await admin.from('push_subscriptions').select('id, endpoint, p256dh, auth').eq('member_id', toId);
    webpush.setVapidDetails('mailto:contact@zaadul-moussafir.app', pub, priv);
    const payload = JSON.stringify({
      title: 'Nouveau message · رسالة جديدة',
      body: `${me.full_name ?? ''}`.slice(0, 80),
      url: toIsManager ? '/admin/messages' : '/messages',
    });
    let sent = 0;
    const dead: string[] = [];
    await Promise.all((subs ?? []).map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload);
        sent++;
      } catch (err) {
        const code = (err as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) dead.push(s.id);
      }
    }));
    if (dead.length) await admin.from('push_subscriptions').delete().in('id', dead);
    return NextResponse.json({ sent });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Erreur' }, { status: 500 });
  }
}
