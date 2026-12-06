'use client';

import { confirmSheet } from '@/components/ui/sheet-dialog';
import React, { useCallback, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { createClient } from '@/lib/supabase/client';
import { getManagedZiyara } from '@/lib/ziyara/current';
import { useAppShell } from '@/components/providers/app-shell-provider';
import { KIND_LABEL, parseMapsUrl, type Place } from '@/lib/places';

const PlacesMap = dynamic(() => import('@/components/map/places-map').then((m) => m.PlacesMap), { ssr: false, loading: () => <div className="h-[260px] rounded-2xl bg-[var(--bg-surface)]" /> });

const EMPTY = { id: '', name_fr: '', name_ar: '', city: '', kind: 'zawiya' as Place['kind'], link: '', lat: '', lng: '', note: '' };

export default function AdminLieuxPage() {
  const { lang } = useAppShell();
  const isAr = lang === 'ar';
  const [zid, setZid] = useState<string | null>(null);
  const [places, setPlaces] = useState<Place[]>([]);
  const [f, setF] = useState(EMPTY);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (id: string) => {
    const { data } = await createClient().from('ziyara_places').select('*').eq('ziyara_id', id).order('sort_order').order('created_at');
    setPlaces((data ?? []) as Place[]);
  }, []);

  useEffect(() => {
    void (async () => {
      const z = await getManagedZiyara(createClient());
      if (z) { setZid(z.id); await load(z.id); }
    })();
  }, [load]);

  function onLink(v: string) {
    const c = parseMapsUrl(v);
    setF((x) => ({ ...x, link: v, ...(c ? { lat: String(c.lat), lng: String(c.lng) } : {}) }));
    if (v && !c) setMsg({ ok: false, text: isAr ? 'لم أجد إحداثيات في هذا الرابط. الروابط المختصرة غير مدعومة: افتحه ثم انسخ الرابط الطويل، أو أدخل الإحداثيات.' : 'Pas de coordonnées dans ce lien. Les liens courts (goo.gl, maps.app.goo.gl) ne marchent pas : ouvrez-le puis copiez le lien long, ou saisissez les coordonnées.' });
    else setMsg(null);
  }

  async function save() {
    if (!zid) return;
    const lat = Number(f.lat.replace(',', '.')); const lng = Number(f.lng.replace(',', '.'));
    if (!f.name_fr.trim()) return setMsg({ ok: false, text: isAr ? 'الاسم مطلوب.' : 'Le nom est obligatoire.' });
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || f.lat === '' || f.lng === '') return setMsg({ ok: false, text: isAr ? 'الإحداثيات غير صالحة.' : 'Coordonnées manquantes ou invalides.' });
    setBusy(true);
    const row = { ziyara_id: zid, name_fr: f.name_fr.trim(), name_ar: f.name_ar.trim() || null, city: f.city.trim() || null, kind: f.kind, lat, lng, note: f.note.trim() || null };
    const sb = createClient();
    const { error } = f.id
      ? await sb.from('ziyara_places').update(row).eq('id', f.id)
      : await sb.from('ziyara_places').insert({ ...row, sort_order: (places.at(-1)?.sort_order ?? 0) + 10 });
    setBusy(false);
    if (error) return setMsg({ ok: false, text: error.message });
    setF(EMPTY); setMsg({ ok: true, text: isAr ? 'تم الحفظ.' : 'Lieu enregistré.' });
    await load(zid);
  }

  async function remove(p: Place) {
    if (!zid || !await confirmSheet(isAr ? `حذف «${p.name_fr}» ؟` : `Supprimer « ${p.name_fr} » ?`)) return;
    const { error } = await createClient().from('ziyara_places').delete().eq('id', p.id);
    if (error) return setMsg({ ok: false, text: error.message });
    await load(zid);
  }

  const card = 'rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3';
  const input = 'h-12 px-3 rounded-xl border-[1.5px] border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-base w-full';

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-semibold">{isAr ? 'الأماكن على الخريطة' : 'Lieux de la carte'}</h2>
        <p className="text-sm text-[var(--text-secondary)]">{isAr ? 'تظهر هذه الأماكن لدى المريدين في صفحة «اليوم» وفي الخريطة الكاملة.' : 'Ces lieux apparaissent chez les membres, sur « Aujourd’hui » et dans la carte complète.'}</p>
      </div>
      {msg && <div role="status" className={`p-3 rounded-xl text-sm font-semibold ${msg.ok ? 'bg-[var(--status-ok-soft)] text-[var(--status-ok)]' : 'bg-[var(--status-late-soft)] text-[var(--status-late)]'}`}>{msg.text}</div>}

      <PlacesMap places={places} height={260} isAr={isAr} />

      <section className={card}>
        <h3 className="text-lg font-semibold">{f.id ? (isAr ? 'تعديل مكان' : 'Modifier le lieu') : (isAr ? 'إضافة مكان' : 'Ajouter un lieu')}</h3>
        <input className={input} placeholder={isAr ? 'الاسم (بالفرنسية) *' : 'Nom *'} value={f.name_fr} onChange={(e) => setF({ ...f, name_fr: e.target.value })} />
        <input className={input} dir="rtl" lang="ar" placeholder="الاسم بالعربية (اختياري)" value={f.name_ar} onChange={(e) => setF({ ...f, name_ar: e.target.value })} />
        <div className="grid grid-cols-2 gap-2">
          <input className={input} placeholder={isAr ? 'المدينة' : 'Ville (Fès, Casablanca…)'} value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} />
          <select className={input} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as Place['kind'] })}>
            {(Object.keys(KIND_LABEL) as Place['kind'][]).map((k) => <option key={k} value={k}>{isAr ? KIND_LABEL[k].ar : KIND_LABEL[k].fr}</option>)}
          </select>
        </div>
        <input className={input} placeholder={isAr ? 'الصق رابط Google Maps الطويل (يملأ الإحداثيات)' : 'Collez un lien Google Maps long (remplit les coordonnées)'} value={f.link} onChange={(e) => onLink(e.target.value)} />
        <div className="grid grid-cols-2 gap-2">
          <input className={input} inputMode="decimal" placeholder="Latitude" value={f.lat} onChange={(e) => setF({ ...f, lat: e.target.value })} />
          <input className={input} inputMode="decimal" placeholder="Longitude" value={f.lng} onChange={(e) => setF({ ...f, lng: e.target.value })} />
        </div>
        <input className={input} placeholder={isAr ? 'ملاحظة (اختياري)' : 'Note (optionnel : repère, horaires…)'} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
        <div className="flex gap-2">
          <button type="button" disabled={busy} onClick={save} className="h-12 px-5 rounded-xl bg-[var(--accent-primary)] text-[var(--text-on-accent)] font-semibold disabled:opacity-40">{isAr ? 'حفظ' : 'Enregistrer'}</button>
          {f.id && <button type="button" onClick={() => { setF(EMPTY); setMsg(null); }} className="h-12 px-4 rounded-xl border-[1.5px] border-[var(--border-subtle)] font-semibold">{isAr ? 'إلغاء' : 'Annuler'}</button>}
        </div>
      </section>

      <section className="space-y-2">
        {places.map((p) => (
          <div key={p.id} className={`${card} !space-y-0 flex items-center gap-3`}>
            <div className="min-w-0 flex-1">
              <div className="font-semibold truncate flex items-center gap-1.5">{React.createElement(KIND_LABEL[p.kind].Icon, { size: 16, className: 'text-[var(--accent-primary)] shrink-0', 'aria-hidden': true })}{p.name_fr}</div>
              <div className="text-sm text-[var(--text-secondary)] truncate">{p.city ?? '—'} · {p.lat.toFixed(5)}, {p.lng.toFixed(5)}</div>
            </div>
            <button type="button" onClick={() => { setF({ id: p.id, name_fr: p.name_fr, name_ar: p.name_ar ?? '', city: p.city ?? '', kind: p.kind, link: '', lat: String(p.lat), lng: String(p.lng), note: p.note ?? '' }); window.scrollTo({ top: 300, behavior: 'smooth' }); }} className="h-11 px-3 rounded-xl border-[1.5px] border-[var(--border-subtle)] text-sm font-semibold">{isAr ? 'تعديل' : 'Modifier'}</button>
            <button type="button" onClick={() => remove(p)} className="h-11 px-3 rounded-xl border-[1.5px] border-[var(--status-late)] text-[var(--status-late)] text-sm font-semibold">{isAr ? 'حذف' : 'Supprimer'}</button>
          </div>
        ))}
      </section>
    </div>
  );
}
