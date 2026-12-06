import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { pushConfigured, sendToMembers } from '@/lib/push/send';

export async function POST(request: Request) {
  try {
    if (!pushConfigured()) return NextResponse.json({ sent: 0, reason: 'push non configuré' });

    const supabase = await createServerSupabaseClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Non authentifié' }, { status: 401 });

    const body = await request.json();
    const ziyaraId = String(body.ziyaraId || '');
    const memberIds: string[] = Array.isArray(body.memberIds) ? body.memberIds.map(String) : [];

    const { data: caller } = await supabase
      .from('group_members').select('id').eq('user_id', user.id).eq('ziyara_id', ziyaraId).eq('role', 'cheikh').maybeSingle();
    if (!caller) return NextResponse.json({ error: 'Action réservée au gestionnaire' }, { status: 403 });

    const admin = createAdminSupabaseClient();
    // Seuls les membres de ce voyage sont ciblés.
    const { data: valid } = await admin.from('group_members').select('id').eq('ziyara_id', ziyaraId).in('id', memberIds);
    const ids = (valid ?? []).map((m) => m.id as string);
    if (ids.length === 0) return NextResponse.json({ sent: 0 });

    // Tous les téléphones de chaque personne, quel que soit le voyage où elle les a activés.
    const payload = {
      title: String(body.title || 'Rappel').slice(0, 80),
      body: String(body.body || '').slice(0, 300),
      url: '/notifications',
    };
    const sent = await sendToMembers(admin, ids.map((memberId) => ({ memberId, payload })));
    return NextResponse.json({ sent });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Erreur' }, { status: 500 });
  }
}
