import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { pushConfigured, sendToMembers } from '@/lib/push/send';

// Prévient l'autre personne d'un fil qu'un message est arrivé (le contenu n'est jamais envoyé).
export async function POST(request: Request) {
  try {
    if (!pushConfigured()) return NextResponse.json({ sent: 0, reason: 'push non configuré' });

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

    // Tous les téléphones de la personne, quel que soit le voyage où elle les a activés.
    const items = [{
      memberId: toId as string,
      payload: {
        title: 'Nouveau message · رسالة جديدة',
        body: `${me.full_name ?? ''}`.slice(0, 80),
        url: toIsManager ? '/admin/messages' : '/messages',
      },
    }];
    // Le gestionnaire principal qui répond dans le fil d'un autre gestionnaire : ce gestionnaire est prévenu aussi.
    if (me.id !== t.member_id && me.id !== t.manager_id) {
      items.push({ memberId: t.manager_id as string, payload: { ...items[0].payload, url: '/admin/messages' } });
    }
    const sent = await sendToMembers(admin, items);
    return NextResponse.json({ sent });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Erreur' }, { status: 500 });
  }
}
