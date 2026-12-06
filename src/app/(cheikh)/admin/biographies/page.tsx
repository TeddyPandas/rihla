'use client';

import { confirmSheet } from '@/components/ui/sheet-dialog';
import React, { useCallback, useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { getManagedZiyara } from '@/lib/ziyara/current';
import { useAppShell } from '@/components/providers/app-shell-provider';
import { compressImage } from '@/lib/image-compress';
import { bioPhotoUrl, type Bio, type Place } from '@/lib/places';

const EMPTY = { id: '', name_fr: '', name_ar: '', subtitle_fr: '', body_fr: '', body_ar: '', photo_path: '' as string, location: '', place_id: '' };

export default function AdminBiographiesPage() {
  const { lang } = useAppShell();
  const isAr = lang === 'ar';
  const [zid, setZid] = useState<string | null>(null);
  const [bios, setBios] = useState<Bio[]>([]);
  const [places, setPlaces] = useState<Place[]>([]);
  const [f, setF] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async (id: string) => {
    const sb = createClient();
    const [b, p] = await Promise.all([
      sb.from('ziyara_bios').select('*').eq('ziyara_id', id).order('sort_order').order('created_at'),
      sb.from('ziyara_places').select('*').eq('ziyara_id', id).order('sort_order'),
    ]);
    setBios((b.data ?? []) as Bio[]); setPlaces((p.data ?? []) as Place[]);
  }, []);
  useEffect(() => { void (async () => { const z = await getManagedZiyara(createClient()); if (z) { setZid(z.id); await load(z.id); } })(); }, [load]);

  async function onPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; e.target.value = '';
    if (!file || !zid) return;
    setBusy(true); setMsg(null);
    const small = await compressImage(file, 1000, 0.82);
    const path = `${zid}/${crypto.randomUUID()}.jpg`;
    const { error } = await createClient().storage.from('bios').upload(path, small, { contentType: small.type || 'image/jpeg' });
    setBusy(false);
    if (error) return setMsg({ ok: false, text: error.message });
    setF((x) => ({ ...x, photo_path: path }));
  }

  async function save() {
    if (!zid) return;
    if (!f.name_fr.trim() || !f.body_fr.trim()) return setMsg({ ok: false, text: isAr ? 'الاسم والنص مطلوبان.' : 'Le nom et le texte français sont obligatoires.' });
    setBusy(true);
    const row = { ziyara_id: zid, name_fr: f.name_fr.trim(), name_ar: f.name_ar.trim() || null, subtitle_fr: f.subtitle_fr.trim() || null, body_fr: f.body_fr.trim(), body_ar: f.body_ar.trim() || null, photo_path: f.photo_path || null, location: f.location.trim() || null, place_id: f.place_id || null };
    const sb = createClient();
    const { error } = f.id ? await sb.from('ziyara_bios').update(row).eq('id', f.id) : await sb.from('ziyara_bios').insert({ ...row, sort_order: (bios.at(-1)?.sort_order ?? 0) + 10 });
    setBusy(false);
    if (error) return setMsg({ ok: false, text: error.message });
    setF(EMPTY); setMsg({ ok: true, text: isAr ? 'تم الحفظ.' : 'Biographie enregistrée.' });
    await load(zid);
  }

  async function remove(b: Bio) {
    if (!zid || !await confirmSheet(isAr ? `حذف «${b.name_fr}» ؟` : `Supprimer « ${b.name_fr} » ?`)) return;
    const { error } = await createClient().from('ziyara_bios').delete().eq('id', b.id);
    if (error) return setMsg({ ok: false, text: error.message });
    await load(zid);
  }

  const card = 'rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3';
  const input = 'h-12 px-3 rounded-xl border-[1.5px] border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-base w-full';
  const area = 'px-3 py-3 rounded-xl border-[1.5px] border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-base w-full min-h-40';
  const photo = bioPhotoUrl(f.photo_path || null);

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-semibold">{isAr ? 'السير' : 'Biographies'}</h2>
        <p className="text-sm text-[var(--text-secondary)]">{isAr ? 'سيرة الشيخ التجاني تبقى أولًا في القائمة. أضف هنا سير الأعلام الآخرين.' : 'La vie de Cheikh Ahmed Tijani reste en tête de liste. Ajoutez ici les autres figures.'}</p>
      </div>
      {msg && <div role="status" className={`p-3 rounded-xl text-sm font-semibold ${msg.ok ? 'bg-[var(--status-ok-soft)] text-[var(--status-ok)]' : 'bg-[var(--status-late-soft)] text-[var(--status-late)]'}`}>{msg.text}</div>}

      <section className={card}>
        <h3 className="text-lg font-semibold">{f.id ? (isAr ? 'تعديل' : 'Modifier') : (isAr ? 'إضافة سيرة' : 'Ajouter une biographie')}</h3>
        <input className={input} placeholder={isAr ? 'الاسم (فرنسي) *' : 'Nom *'} value={f.name_fr} onChange={(e) => setF({ ...f, name_fr: e.target.value })} />
        <input className={input} dir="rtl" lang="ar" placeholder="الاسم بالعربية (اختياري)" value={f.name_ar} onChange={(e) => setF({ ...f, name_ar: e.target.value })} />
        <input className={input} placeholder={isAr ? 'وصف قصير' : 'Sous-titre (ex. Savant, 1878–1944)'} value={f.subtitle_fr} onChange={(e) => setF({ ...f, subtitle_fr: e.target.value })} />
        <textarea className={area} placeholder={isAr ? 'النص بالفرنسية *' : 'Texte en français *'} value={f.body_fr} onChange={(e) => setF({ ...f, body_fr: e.target.value })} />
        <textarea className={area} dir="rtl" lang="ar" placeholder="النص بالعربية (اختياري)" value={f.body_ar} onChange={(e) => setF({ ...f, body_ar: e.target.value })} />
        <div className="grid grid-cols-2 gap-2">
          <input className={input} placeholder={isAr ? 'المكان (نص)' : 'Lieu (texte, ex. Marrakech)'} value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} />
          <select className={input} value={f.place_id} onChange={(e) => setF({ ...f, place_id: e.target.value })}>
            <option value="">{isAr ? 'بدون ربط بالخريطة' : 'Pas de lien carte'}</option>
            {places.map((p) => <option key={p.id} value={p.id}>{p.name_fr}</option>)}
          </select>
        </div>
        <div className="flex items-center gap-3">
          {photo && <img src={photo} alt="" className="h-16 w-16 rounded-xl object-cover" />}
          <label className="h-12 px-4 rounded-xl border-[1.5px] border-[var(--border-subtle)] font-semibold flex items-center cursor-pointer">
            {photo ? (isAr ? 'تغيير الصورة' : 'Changer la photo') : (isAr ? 'إضافة صورة' : 'Ajouter une photo')}
            <input type="file" accept="image/*" className="hidden" onChange={onPhoto} />
          </label>
          {photo && <button type="button" onClick={() => setF({ ...f, photo_path: '' })} className="text-sm font-semibold text-[var(--status-late)]">{isAr ? 'إزالة' : 'Retirer'}</button>}
        </div>
        <div className="flex gap-2">
          <button type="button" disabled={busy} onClick={save} className="h-12 px-5 rounded-xl bg-[var(--accent-primary)] text-[var(--text-on-accent)] font-semibold disabled:opacity-40">{isAr ? 'حفظ' : 'Enregistrer'}</button>
          {f.id && <button type="button" onClick={() => { setF(EMPTY); setMsg(null); }} className="h-12 px-4 rounded-xl border-[1.5px] border-[var(--border-subtle)] font-semibold">{isAr ? 'إلغاء' : 'Annuler'}</button>}
        </div>
      </section>

      <section className="space-y-2">
        {bios.map((b) => (
          <div key={b.id} className={`${card} !space-y-0 flex items-center gap-3`}>
            <div className="min-w-0 flex-1">
              <div className="font-semibold truncate">{b.name_fr}</div>
              <div className="text-sm text-[var(--text-secondary)] truncate">{b.subtitle_fr ?? '—'}</div>
            </div>
            <button type="button" onClick={() => { setF({ id: b.id, name_fr: b.name_fr, name_ar: b.name_ar ?? '', subtitle_fr: b.subtitle_fr ?? '', body_fr: b.body_fr, body_ar: b.body_ar ?? '', photo_path: b.photo_path ?? '', location: b.location ?? '', place_id: b.place_id ?? '' }); window.scrollTo({ top: 0, behavior: 'smooth' }); }} className="h-11 px-3 rounded-xl border-[1.5px] border-[var(--border-subtle)] text-sm font-semibold">{isAr ? 'تعديل' : 'Modifier'}</button>
            <button type="button" onClick={() => remove(b)} className="h-11 px-3 rounded-xl border-[1.5px] border-[var(--status-late)] text-[var(--status-late)] text-sm font-semibold">{isAr ? 'حذف' : 'Supprimer'}</button>
          </div>
        ))}
      </section>
    </div>
  );
}
