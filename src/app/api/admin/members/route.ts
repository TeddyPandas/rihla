import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { normalizePhoneToE164, e164ToInternalEmail } from '@/lib/auth/phone';
import type { CountryCode } from 'libphonenumber-js';

export async function POST(request: Request) {
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Non authentifié' }, { status: 401 });
    }

    const body = await request.json();
    const wantedZiyara = body.ziyaraId ? String(body.ziyaraId) : null;

    let callerQuery = supabase
      .from('group_members')
      .select('id, ziyara_id, role')
      .eq('user_id', user.id)
      .eq('role', 'cheikh');
    if (wantedZiyara) callerQuery = callerQuery.eq('ziyara_id', wantedZiyara);
    const { data: caller } = await callerQuery.limit(1).maybeSingle();

    if (!caller) {
      return NextResponse.json({ error: 'Action réservée au gestionnaire' }, { status: 403 });
    }

    const rawPhone = String(body.phone || '');
    const defaultPassword = String(body.defaultPassword || '');
    const country = (body.country as CountryCode) || 'SN';
    const optionalName = body.fullName ? String(body.fullName).trim() : null;

    const phoneE164 = normalizePhoneToE164(rawPhone, country);
    if (!phoneE164) {
      return NextResponse.json({ error: 'Numéro de téléphone invalide' }, { status: 400 });
    }

    if (defaultPassword.length < 6) {
      return NextResponse.json(
        { error: 'Le mot de passe provisoire doit contenir au moins 6 caractères' },
        { status: 400 }
      );
    }

    const internalEmail = e164ToInternalEmail(phoneE164);
    const adminClient = createAdminSupabaseClient();

    // Une personne déjà présente dans un autre voyage garde le même compte : on l'ajoute simplement à ce voyage.
    const { data: existing } = await adminClient
      .from('group_members')
      .select('user_id, full_name')
      .eq('phone_e164', phoneE164)
      .limit(1)
      .maybeSingle();

    let userId: string;
    let createdNew = false;
    if (existing) {
      userId = existing.user_id;
    } else {
      const { data: createdAuth, error: createUserError } = await adminClient.auth.admin.createUser({
        email: internalEmail,
        password: defaultPassword,
        email_confirm: true,
        user_metadata: { phone_e164: phoneE164, ziyara_id: caller.ziyara_id },
      });
      if (createUserError || !createdAuth.user) {
        // Compte encore présent mais plus dans aucun voyage (voyage supprimé) : on le réutilise.
        const orphan = await findAuthUserByEmail(adminClient, internalEmail);
        if (!orphan) {
          return NextResponse.json(
            { error: createUserError?.message || 'Erreur lors de la création du compte Auth' },
            { status: 400 }
          );
        }
        userId = orphan;
      } else {
        userId = createdAuth.user.id;
        createdNew = true;
      }
    }

    const { data: newMember, error: insertMemberError } = await adminClient
      .from('group_members')
      .insert({
        ziyara_id: caller.ziyara_id,
        user_id: userId,
        phone_e164: phoneE164,
        full_name: optionalName ?? existing?.full_name ?? null,
        role: 'member',
        must_change_password: createdNew,
      })
      .select('id, phone_e164, full_name, must_change_password, created_at')
      .single();

    if (insertMemberError) {
      if (createdNew) await adminClient.auth.admin.deleteUser(userId);
      const dup = insertMemberError.code === '23505';
      return NextResponse.json({ error: dup ? 'Ce numéro fait déjà partie de ce voyage.' : insertMemberError.message }, { status: 400 });
    }

    // existingAccount : la personne avait déjà un compte, elle garde SON mot de passe (pas le provisoire).
    return NextResponse.json({ member: newMember, existingAccount: !createdNew }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erreur serveur interne';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

type AdminClient = ReturnType<typeof createAdminSupabaseClient>;

async function findAuthUserByEmail(admin: AdminClient, email: string): Promise<string | null> {
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error || !data) return null;
    const u = data.users.find((x) => (x.email ?? '').toLowerCase() === email.toLowerCase());
    if (u) return u.id;
    if (data.users.length < 200) return null;
  }
  return null;
}

/** Vérifie que l'appelant est gestionnaire du voyage de ce membre et renvoie les deux lignes. */
async function authorize(memberId: string) {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: NextResponse.json({ error: 'Non authentifié' }, { status: 401 }) };
  const admin = createAdminSupabaseClient();
  const { data: target } = await admin
    .from('group_members').select('id, ziyara_id, user_id, role, is_principal, full_name').eq('id', memberId).maybeSingle();
  if (!target) return { error: NextResponse.json({ error: 'Membre introuvable' }, { status: 404 }) };
  const { data: caller } = await admin
    .from('group_members').select('id, role, is_principal').eq('user_id', user.id).eq('ziyara_id', target.ziyara_id).maybeSingle();
  if (!caller || caller.role !== 'cheikh') {
    return { error: NextResponse.json({ error: 'Action réservée au gestionnaire' }, { status: 403 }) };
  }
  return { admin, target, caller, userId: user.id };
}

/** Corriger le nom, ou réinitialiser le mot de passe (gestionnaire principal uniquement). */
export async function PATCH(request: Request) {
  try {
    const body = await request.json();
    const auth = await authorize(String(body.memberId || ''));
    if ('error' in auth) return auth.error;
    const { admin, target, caller } = auth;

    if (typeof body.fullName === 'string') {
      const name = body.fullName.trim();
      if (!name) return NextResponse.json({ error: 'Le nom ne peut pas être vide' }, { status: 400 });
      const { error } = await admin.from('group_members').update({ full_name: name }).eq('id', target.id);
      if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    }

    if (body.resetPassword) {
      // Changer le mot de passe d'un compte est sensible : seul le gestionnaire principal peut le faire,
      // jamais sur son propre compte.
      if (!caller.is_principal) {
        return NextResponse.json({ error: 'Seul le gestionnaire principal peut réinitialiser un mot de passe' }, { status: 403 });
      }
      if (target.id === caller.id) {
        return NextResponse.json({ error: 'Changez votre propre mot de passe depuis votre profil' }, { status: 400 });
      }
      const pwd = String(body.newPassword || '');
      if (pwd.length < 6) return NextResponse.json({ error: 'Le mot de passe provisoire doit contenir au moins 6 caractères' }, { status: 400 });
      const { error } = await admin.auth.admin.updateUserById(target.user_id, { password: pwd });
      if (error) return NextResponse.json({ error: error.message }, { status: 400 });
      // La personne choisira un nouveau mot de passe à sa prochaine connexion.
      await admin.from('group_members').update({ must_change_password: true }).eq('user_id', target.user_id);
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Erreur serveur interne' }, { status: 500 });
  }
}

/** Retirer quelqu'un du voyage (erreur de numéro, désistement) tant qu'il n'a encore rien enregistré. */
export async function DELETE(request: Request) {
  try {
    const body = await request.json();
    const auth = await authorize(String(body.memberId || ''));
    if ('error' in auth) return auth.error;
    const { admin, target, caller } = auth;

    if (target.id === caller.id) return NextResponse.json({ error: 'Vous ne pouvez pas vous retirer vous-même' }, { status: 400 });
    if (target.role === 'cheikh' && !caller.is_principal) {
      return NextResponse.json({ error: 'Seul le gestionnaire principal peut retirer un gestionnaire' }, { status: 403 });
    }
    if (target.is_principal) return NextResponse.json({ error: 'Le gestionnaire principal ne peut pas être retiré' }, { status: 400 });

    const { count } = await admin.from('zikr_entries').select('id', { count: 'exact', head: true }).eq('member_id', target.id);
    if ((count ?? 0) > 0) {
      return NextResponse.json({ error: 'Cette personne a déjà des saisies : elle ne peut plus être retirée.' }, { status: 400 });
    }
    const { error } = await admin.from('group_members').delete().eq('id', target.id);
    if (error) {
      const fk = error.code === '23503';
      return NextResponse.json({ error: fk ? 'Cette personne a déjà un historique (redistributions) : elle ne peut plus être retirée.' : error.message }, { status: 400 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Erreur serveur interne' }, { status: 500 });
  }
}
