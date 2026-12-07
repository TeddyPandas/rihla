'use client';

import { NameSearch, nameMatch } from '@/components/admin/name-search';
import React, { useCallback, useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useAppShell } from '@/components/providers/app-shell-provider';
import type { CountryCode } from 'libphonenumber-js';
import { sanitizePhoneDigits } from '@/lib/auth/phone';
import { getManagedZiyara } from '@/lib/ziyara/current';
import { confirmSheet, promptSheet } from '@/components/ui/sheet-dialog';

interface MemberRow {
  id: string;
  ziyara_id: string;
  phone_e164: string;
  full_name: string | null;
  role: 'cheikh' | 'member';
  must_change_password: boolean;
  last_synced_at: string | null;
  created_at: string;
  user_id: string;
  is_principal: boolean;
}

export default function CheikhMembersPage() {
  const { lang } = useAppShell();
  const isAr = lang === 'ar';

  const [members, setMembers] = useState<MemberRow[]>([]);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);

  const [country, setCountry] = useState<CountryCode>('SN');
  const [phone, setPhone] = useState('');
  const [defaultPassword, setDefaultPassword] = useState('Ziyara2026');
  const [fullName, setFullName] = useState('');
  const [creating, setCreating] = useState(false);
  const [ziyaraId, setZiyaraId] = useState<string | null>(null);
  const [myUserId, setMyUserId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  const loadMembers = useCallback(async () => {
    const supabase = createClient();
    const z = await getManagedZiyara<{ id: string }>(supabase, 'id');
    setZiyaraId(z?.id ?? null);
    if (!z) { setLoading(false); return; }
    const { data } = await supabase
      .from('group_members')
      .select('id, ziyara_id, phone_e164, full_name, role, must_change_password, last_synced_at, created_at, user_id, is_principal')
      .eq('ziyara_id', z.id)
      .order('created_at', { ascending: true });
    const { data: { session } } = await supabase.auth.getSession();
    setMyUserId(session?.user.id ?? null);
    if (data) setMembers(data as MemberRow[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadMembers();
  }, [loadMembers]);

  const amPrincipal = members.some((x) => x.user_id === myUserId && x.role === 'cheikh' && x.is_principal);
  const hasPrincipal = members.some((x) => x.role === 'cheikh' && x.is_principal);

  async function toggleManager(m: MemberRow) {
    const next = m.role === 'cheikh' ? 'member' : 'cheikh';
    const supabase = createClient();
    const { error } = await supabase.rpc('set_member_role', {
      p_ziyara_id: m.ziyara_id,
      p_member_id: m.id,
      p_role: next,
    });
    if (error) {
      setFeedback({ type: 'err', msg: error.message });
      return;
    }
    setFeedback({
      type: 'ok',
      msg:
        next === 'cheikh'
          ? isAr ? 'تم تعيين مسؤول جديد.' : 'Nouveau gestionnaire nommé.'
          : isAr ? 'تم سحب صفة المسؤول.' : 'Rôle de gestionnaire retiré.',
    });
    await loadMembers();
  }

  // Actions sur un membre : corriger le nom, réinitialiser le mot de passe, retirer du voyage.
  async function memberAction(method: 'PATCH' | 'DELETE', payload: Record<string, unknown>, okMsg: string) {
    setFeedback(null);
    try {
      const res = await fetch('/api/admin/members', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) { setFeedback({ type: 'err', msg: json.error || 'Erreur' }); return; }
      setFeedback({ type: 'ok', msg: okMsg });
      await loadMembers();
    } catch {
      setFeedback({ type: 'err', msg: isAr ? 'خطأ في الشبكة' : 'Erreur réseau' });
    }
  }

  async function renameMember(m: MemberRow) {
    const name = (await promptSheet(isAr ? 'الاسم الكامل' : 'Nom complet', m.full_name ?? ''))?.trim();
    if (!name || name === m.full_name) return;
    await memberAction('PATCH', { memberId: m.id, fullName: name }, isAr ? 'تم تعديل الاسم.' : 'Nom corrigé.');
  }

  async function resetPassword(m: MemberRow) {
    const pwd = (await promptSheet(
      isAr
        ? `كلمة مرور مؤقتة جديدة لـ ${m.full_name ?? m.phone_e164} (6 أحرف على الأقل). سيختار كلمة مرور جديدة عند الدخول.`
        : `Nouveau mot de passe provisoire pour ${m.full_name ?? m.phone_e164} (6 caractères minimum). La personne en choisira un nouveau à sa connexion.`,
      'Ziyara2026'
    ))?.trim();
    if (!pwd) return;
    await memberAction('PATCH', { memberId: m.id, resetPassword: true, newPassword: pwd },
      isAr ? `تمت إعادة التعيين. كلمة المرور المؤقتة: ${pwd}` : `Mot de passe réinitialisé. Mot de passe provisoire : ${pwd}`);
  }

  async function removeMember(m: MemberRow) {
    const ok = await confirmSheet(
      isAr
        ? `إزالة ${m.full_name ?? m.phone_e164} من هذه الرحلة؟ (ممكن فقط إذا لم يسجّل أي شيء بعد)`
        : `Retirer ${m.full_name ?? m.phone_e164} de ce voyage ? (possible seulement si la personne n'a encore rien enregistré)`,
      { confirmLabel: isAr ? 'إزالة' : 'Retirer', danger: true }
    );
    if (!ok) return;
    await memberAction('DELETE', { memberId: m.id }, isAr ? 'تمت الإزالة.' : 'Personne retirée du voyage.');
  }

  async function handleCreateMember(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setCreating(true);

    try {
      const res = await fetch('/api/admin/members', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ziyaraId: ziyaraId ?? undefined,
          country,
          phone,
          defaultPassword,
          fullName: fullName.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'err', msg: json.error || 'Erreur lors de la création' });
        return;
      }

      setFeedback({
        type: 'ok',
        msg: json.existingAccount
          ? isAr
            ? `أُضيف إلى الرحلة (${json.member.phone_e164}). لديه حساب سابق: يحتفظ بكلمة المرور الخاصة به، وليس كلمة المرور المؤقتة.`
            : `Ajouté au voyage (${json.member.phone_e164}). Cette personne avait déjà un compte : elle garde SON mot de passe, pas le mot de passe provisoire.`
          : isAr
          ? `تم إنشاء الحساب بنجاح (${json.member.phone_e164})`
          : `Compte créé avec succès (${json.member.phone_e164})`,
      });
      setPhone('');
      setFullName('');
      await loadMembers();
    } catch {
      setFeedback({ type: 'err', msg: 'Erreur réseau' });
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="space-y-6">
      <section data-tour="adm-members-add" className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5">
        <h2 className="font-display text-xl font-bold text-[var(--accent-primary)] mb-4">
          {isAr ? 'إضافة عضو جديد للمجموعة' : 'Ajouter un membre au groupe'}
        </h2>

        <form onSubmit={handleCreateMember} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
              {isAr ? 'رقم الهاتف (معرف الدخول)' : 'Numéro de téléphone (identifiant)'}
            </label>
            <div className="flex gap-2" dir="ltr">
              <select
                value={country}
                onChange={(e) => setCountry(e.target.value as CountryCode)}
                className="h-12 px-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-sm font-medium"
              >
                <option value="SN">🇸🇳 +221</option>
                <option value="MA">🇲🇦 +212</option>
                <option value="FR">🇫🇷 +33</option>
              </select>
              <input
                type="tel"
                required
                placeholder="77 123 45 67"
                value={phone}
                onChange={(e) => setPhone(sanitizePhoneDigits(e.target.value))}
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={10}
                className="flex-1 h-12 px-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-sm tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
              {isAr ? 'كلمة المرور المؤقتة' : 'Mot de passe par défaut'}
            </label>
            <input
              type="text"
              required
              minLength={6}
              value={defaultPassword}
              onChange={(e) => setDefaultPassword(e.target.value)}
              className="w-full h-12 px-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-sm font-mono"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
              {isAr
                ? 'الاسم الكامل (اختياري — سيُطلب عند أول دخول)'
                : 'Nom indicatif (optionnel — le membre saisira son nom à la 1re connexion)'}
            </label>
            <input
              type="text"
              placeholder={isAr ? 'مثال: عمر تال' : 'Ex. Oumar Tall'}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full h-12 px-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-sm"
            />
          </div>

          {feedback && (
            <div
              className={`sm:col-span-2 p-3 rounded-xl text-sm font-medium ${
                feedback.type === 'ok'
                  ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]'
                  : 'bg-[var(--status-late-soft)] text-[var(--status-late)]'
              }`}
            >
              {feedback.msg}
            </div>
          )}

          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={creating}
              className="w-full sm:w-auto h-12 px-6 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-[var(--text-on-accent)] font-semibold text-sm disabled:opacity-50"
            >
              {creating
                ? isAr
                  ? 'جاري الإنشاء...'
                  : 'Création...'
                : isAr
                ? '+ إنشاء الحساب'
                : '+ Créer le compte membre'}
            </button>
          </div>
        </form>
      </section>

      <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
        <div className="p-4 border-b border-[var(--border-subtle)] flex items-center justify-between">
          <h2 className="font-display text-lg font-bold">
            {isAr ? `أعضاء المجموعة (${members.length})` : `Membres du groupe (${members.length})`}
          </h2>
        </div>
        <div className="p-4 border-b border-[var(--border-subtle)]"><NameSearch value={q} onChange={setQ} isAr={isAr} /></div>

        {loading ? (
          <div className="p-6 text-sm text-[var(--text-secondary)]">Chargement...</div>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)]">
            {members.filter((m) => nameMatch(m, q)).map((m) => (
              <div key={m.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-sm flex items-center gap-2">
                    <span>{m.full_name || (isAr ? 'بدون اسم بعد' : 'Nom non renseigné')}</span>
                    {m.role === 'cheikh' && (
                      <span className="px-2 py-0.5 rounded-full text-[11px] bg-[var(--accent-gold-soft)] text-[var(--accent-gold-text)] font-bold">
                        Gestionnaire
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)] tabular-nums mt-0.5" dir="ltr">
                    {m.phone_e164}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span
                    className={`px-2.5 py-1 rounded-full font-semibold ${
                      m.must_change_password
                        ? 'bg-[var(--status-offline-soft)] text-[var(--status-offline)]'
                        : 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]'
                    }`}
                  >
                    {m.must_change_password
                      ? isAr
                        ? 'في انتظار التفعيل'
                        : '1re connexion en attente'
                      : isAr
                      ? 'مُفعّل'
                      : 'Activé'}
                  </span>

                  {/* Nommer : tout gestionnaire. Retirer les droits : le principal seulement (si le voyage en a un),
                      et jamais sur le gestionnaire principal lui-même. */}
                  {(m.role !== 'cheikh' || (!m.is_principal && (amPrincipal || !hasPrincipal))) && (
                    <button
                      type="button"
                      onClick={() => void toggleManager(m)}
                      className="h-9 px-3 rounded-lg border border-[var(--border-strong)] text-[var(--text-primary)] font-semibold"
                    >
                      {m.role === 'cheikh'
                        ? isAr ? 'سحب صفة المسؤول' : 'Retirer gestionnaire'
                        : isAr ? 'تعيين مسؤولاً' : 'Nommer gestionnaire'}
                    </button>
                  )}
                  {m.is_principal && (
                    <span className="text-xs font-semibold text-[var(--accent-primary)]">{isAr ? 'المسؤول الرئيسي' : 'Gestionnaire principal'}</span>
                  )}

                  <button type="button" onClick={() => void renameMember(m)}
                    className="h-9 px-3 rounded-lg border border-[var(--border-subtle)] font-semibold">
                    {isAr ? 'تعديل الاسم' : 'Renommer'}
                  </button>
                  {amPrincipal && m.user_id !== myUserId && (
                    <button type="button" onClick={() => void resetPassword(m)}
                      className="h-9 px-3 rounded-lg border border-[var(--border-subtle)] font-semibold">
                      {isAr ? 'كلمة المرور' : 'Mot de passe'}
                    </button>
                  )}
                  {m.user_id !== myUserId && !m.is_principal && (m.role !== 'cheikh' || amPrincipal) && (
                    <button type="button" onClick={() => void removeMember(m)}
                      className="h-9 px-3 rounded-lg border border-[var(--status-late)] text-[var(--status-late)] font-semibold">
                      {isAr ? 'إزالة' : 'Retirer'}
                    </button>
                  )}

                  <span className="text-[var(--text-secondary)] tabular-nums">
                    {m.last_synced_at
                      ? `${isAr ? 'آخر مزامنة:' : 'Sync:'} ${new Date(
                          m.last_synced_at
                        ).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                      : isAr
                      ? 'لم يتصل بعد'
                      : 'Jamais synchronisé'}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
