'use client';

import { Camera, Eye, Mic, Square } from 'lucide-react';
import { confirmSheet } from '@/components/ui/sheet-dialog';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { compressImage } from '@/lib/image-compress';
import { createClient } from '@/lib/supabase/client';

interface Thread { id: string; member_id: string; member_name: string; manager_id: string; manager_name: string; last_at: string; last_kind: string | null; last_body: string | null; unread: number; mine: boolean }
interface Msg { id: string; sender_id: string | null; kind: 'text' | 'image' | 'audio' | 'system'; body: string | null; media_path: string | null; duration_s: number | null; created_at: string; edited_at: string | null; deleted_at: string | null }
interface Manager { id: string; name: string; is_principal: boolean }

function Media({ path, kind }: { path: string; kind: 'image' | 'audio' }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let ok = true;
    createClient().storage.from('messages').createSignedUrl(path, 3600).then(({ data }) => { if (ok) setUrl(data?.signedUrl ?? null); });
    return () => { ok = false; };
  }, [path]);
  if (!url) return <div className="text-xs opacity-60">…</div>;
  // eslint-disable-next-line @next/next/no-img-element
  return kind === 'image' ? <a href={url} target="_blank" rel="noreferrer"><img src={url} alt="" className="max-h-64 rounded-xl" /></a> : <audio controls src={url} className="max-w-full" />;
}

export function MessagesView({ ziyaraId, isManager, isAr, myMemberId }: { ziyaraId: string; isManager: boolean; isAr: boolean; myMemberId: string | null }) {
  const [threads, setThreads] = useState<Thread[]>([]);
  const [tq, setTq] = useState('');
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [managers, setManagers] = useState<Manager[]>([]);
  const [otherManagers, setOtherManagers] = useState<Manager[]>([]);
  const [members, setMembers] = useState<{ id: string; name: string }[]>([]);
  const [pick, setPick] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [rec, setRec] = useState<{ mr: MediaRecorder; chunks: Blob[]; start: number } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const [forwardTo, setForwardTo] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [editText, setEditText] = useState('');

  const loadThreads = useCallback(async () => {
    const s = createClient();
    const { data } = await s.rpc('message_threads_list', { p_ziyara_id: ziyaraId });
    setThreads((data ?? []) as Thread[]);
    if (isManager) {
      const mm = await s.rpc('message_members', { p_ziyara_id: ziyaraId });
      setMembers((mm.data ?? []) as { id: string; name: string }[]);
      const og = await s.rpc('message_managers', { p_ziyara_id: ziyaraId });
      setOtherManagers((og.data ?? []) as Manager[]);
    } else {
      const mg = await s.rpc('message_managers', { p_ziyara_id: ziyaraId });
      setManagers((mg.data ?? []) as Manager[]);
    }
  }, [ziyaraId, isManager]);

  const loadMsgs = useCallback(async (id: string) => {
    const s = createClient();
    const { data } = await s.from('messages').select('*').eq('thread_id', id).order('created_at');
    setMsgs((data ?? []) as Msg[]);
    await s.rpc('message_mark_read', { p_thread: id });
    window.dispatchEvent(new Event('messages-read'));
    setTimeout(() => endRef.current?.scrollIntoView({ block: 'end' }), 50);
  }, []);

  const openRef = useRef<string | null>(null);
  openRef.current = open;
  useEffect(() => {
    void loadThreads();
    const i = setInterval(() => { void loadThreads(); }, 30000);
    // Temps réel : un nouveau message déclenche aussitôt le rafraîchissement.
    const sb = createClient();
    const ch = sb.channel(`msgs-${ziyaraId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, () => {
        void loadThreads();
        if (openRef.current) void loadMsgs(openRef.current);
      })
      .subscribe();
    return () => { clearInterval(i); void sb.removeChannel(ch); };
  }, [loadThreads, loadMsgs, ziyaraId]);
  useEffect(() => {
    if (!open) return;
    void loadMsgs(open);
    const i = setInterval(() => { void loadMsgs(open); }, 30000);
    return () => clearInterval(i);
  }, [open, loadMsgs]);

  async function send(kind: 'text' | 'image' | 'audio', body: string | null, path: string | null, dur: number | null) {
    if (!open) return;
    setBusy(true); setErr(null);
    const { error } = await createClient().rpc('message_send', { p_thread: open, p_kind: kind, p_body: body, p_media_path: path, p_duration: dur });
    setBusy(false);
    if (error) return setErr(error.message);
    setText('');
    void fetch('/api/messages/push', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ threadId: open }) }).catch(() => {});
    await loadMsgs(open);
    void loadThreads();
  }

  async function upload(blob: Blob, ext: string): Promise<string | null> {
    if (!open) return null;
    const path = `${open}/${crypto.randomUUID()}.${ext}`;
    const { error } = await createClient().storage.from('messages').upload(path, blob, { contentType: blob.type });
    if (error) { setErr(error.message); return null; }
    return path;
  }

  async function onPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    setBusy(true);
    const small = await compressImage(f);
    const path = await upload(small, small === f ? (f.name.split('.').pop() || 'jpg').toLowerCase() : 'jpg');
    setBusy(false);
    if (path) await send('image', null, path, null);
  }

  async function toggleRec() {
    if (rec) {
      rec.mr.stop();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      const start = Date.now();
      mr.ondataavailable = (ev) => { if (ev.data.size) chunks.push(ev.data); };
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setRec(null);
        const type = mr.mimeType || 'audio/webm';
        const blob = new Blob(chunks, { type });
        const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
        setBusy(true);
        const path = await upload(blob, ext);
        setBusy(false);
        if (path) await send('audio', null, path, Math.round((Date.now() - start) / 1000));
      };
      mr.start();
      setRec({ mr, chunks, start });
    } catch {
      setErr(isAr ? 'الميكروفون غير متاح.' : 'Micro indisponible (autorisez-le dans le navigateur).');
    }
  }

  async function startThread(managerId: string) {
    // Entre deux gestionnaires : on rouvre la conversation existante, quel que soit celui qui l'a ouverte.
    const existing = isManager ? threads.find((t) => (t.member_id === myMemberId && t.manager_id === managerId) || (t.member_id === managerId && t.manager_id === myMemberId)) : undefined;
    if (existing) { setOpen(existing.id); return; }
    const { data, error } = await createClient().rpc('message_open_thread', { p_ziyara_id: ziyaraId, p_manager_id: managerId });
    if (error) return setErr(error.message);
    await loadThreads();
    setOpen(data as string);
  }

  async function startThreadWithMember(memberId: string) {
    if (!memberId) return;
    const { data, error } = await createClient().rpc('message_open_thread_for_member', { p_ziyara_id: ziyaraId, p_member_id: memberId });
    if (error) return setErr(error.message);
    setPick('');
    await loadThreads();
    setOpen(data as string);
  }

  async function forward() {
    if (!open || !forwardTo) return;
    if (!await confirmSheet(isAr ? 'تحويل هذه المحادثة ؟' : 'Transmettre cette conversation à ce gestionnaire ?')) return;
    const { data, error } = await createClient().rpc('message_forward', { p_thread: open, p_new_manager: forwardTo });
    if (error) return setErr(error.message);
    setForwardTo('');
    await loadThreads();
    setOpen(null);
    void data;
  }

  function startEdit(m: Msg) { setEditing(m.id); setEditText(m.body ?? ''); }

  async function saveEdit() {
    if (!editing || !open) return;
    const { error } = await createClient().rpc('message_edit', { p_message: editing, p_body: editText });
    if (error) return setErr(error.message);
    setEditing(null); setEditText('');
    await loadMsgs(open);
    void loadThreads();
  }

  async function del(id: string) {
    if (!open) return;
    if (!await confirmSheet(isAr ? 'حذف هذه الرسالة ؟' : 'Supprimer ce message ?')) return;
    const { error } = await createClient().rpc('message_delete', { p_message: id });
    if (error) return setErr(error.message);
    await loadMsgs(open);
    void loadThreads();
  }

  // L'autre personne de la conversation (un gestionnaire peut aussi écrire à un autre gestionnaire).
  const otherName = (t: Thread) =>
    myMemberId && t.member_id === myMemberId ? t.manager_name
    : myMemberId && t.manager_id === myMemberId ? t.member_name
    : (isManager ? t.member_name : t.manager_name);
  const card = 'rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4';
  const cur = threads.find((t) => t.id === open);
  const hhmm = (iso: string) => new Date(iso).toLocaleString(isAr ? 'ar-u-nu-latn' : 'fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const preview = (t: Thread) => t.last_kind === 'image' ? (isAr ? 'صورة' : 'Photo') : t.last_kind === 'audio' ? (isAr ? 'رسالة صوتية' : 'Message vocal') : (t.last_body ?? '');

  if (open && cur) {
    const canForward = isManager && managers.filter((m) => m.id !== cur.manager_id).length > 0;
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-3">
          <button type="button" onClick={() => { setOpen(null); void loadThreads(); }} className="h-12 w-12 rounded-xl border-[1.5px] border-[var(--border-subtle)]" aria-label={isAr ? 'رجوع' : 'Retour'}>‹</button>
          <div className="min-w-0">
            <div className="font-bold truncate">{otherName(cur)}</div>
            {isManager && !cur.mine && <div className="text-xs text-[var(--accent-gold-text)]">{isAr ? `إشراف · المسؤول: ${cur.manager_name}` : `Supervision · géré par ${cur.manager_name}`}</div>}
          </div>
        </div>
        {err && <div role="alert" className="p-3 rounded-xl text-sm font-semibold bg-[var(--status-late-soft)] text-[var(--status-late)]">{err}</div>}
        <div className={`${card} space-y-2 max-h-[55vh] overflow-y-auto`}>
          {msgs.length === 0 && <p className="text-sm text-[var(--text-secondary)]">{isAr ? 'لا رسائل بعد.' : 'Aucun message pour le moment.'}</p>}
          {msgs.map((m) => {
            if (m.kind === 'system') return <div key={m.id} className="text-center text-xs text-[var(--text-secondary)] py-1">{m.body}</div>;
            const mine = m.sender_id === myMemberId;
            const isEditing = editing === m.id;
            return (
              <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[85%] rounded-2xl px-3.5 py-2 space-y-1 ${mine ? 'bg-[var(--accent-primary)] text-[var(--text-on-accent)]' : 'bg-[var(--bg-surface)]'}`}>
                  {m.deleted_at ? (
                    <div className="italic opacity-70">{isAr ? 'تم حذف الرسالة' : 'Message supprimé'}</div>
                  ) : isEditing ? (
                    <div className="space-y-2 min-w-48">
                      <textarea value={editText} onChange={(e) => setEditText(e.target.value)} rows={2} className="w-full px-2 py-1.5 rounded-lg border-[1.5px] border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] text-base" />
                      <div className="flex gap-2 justify-end">
                        <button type="button" onClick={() => { setEditing(null); setEditText(''); }} className="text-xs font-semibold opacity-80">{isAr ? 'إلغاء' : 'Annuler'}</button>
                        <button type="button" disabled={!editText.trim()} onClick={saveEdit} className="text-xs font-semibold underline disabled:opacity-40">{isAr ? 'حفظ' : 'Enregistrer'}</button>
                      </div>
                    </div>
                  ) : (
                    <>
                      {m.kind === 'text' && <div className="whitespace-pre-wrap break-words">{m.body}</div>}
                      {m.kind === 'image' && m.media_path && <Media path={m.media_path} kind="image" />}
                      {m.kind === 'audio' && m.media_path && <Media path={m.media_path} kind="audio" />}
                    </>
                  )}
                  <div className="flex items-center gap-2 text-[11px] opacity-70 tabular-nums">
                    <span>{hhmm(m.created_at)}</span>
                    {m.edited_at && !m.deleted_at && <span className="italic">{isAr ? '(معدّلة)' : '(modifié)'}</span>}
                    {mine && !m.deleted_at && !isEditing && (
                      <span className="flex gap-2 ms-auto">
                        {m.kind === 'text' && <button type="button" onClick={() => startEdit(m)} className="underline font-semibold">{isAr ? 'تعديل' : 'Modifier'}</button>}
                        <button type="button" onClick={() => del(m.id)} className="underline font-semibold">{isAr ? 'حذف' : 'Supprimer'}</button>
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
          <div ref={endRef} />
        </div>
        {canForward && (
          <div className="flex gap-2">
            <select value={forwardTo} onChange={(e) => setForwardTo(e.target.value)} className="h-12 flex-1 min-w-0 px-3 rounded-xl border-[1.5px] border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
              <option value="">{isAr ? 'تحويل إلى…' : 'Transmettre à…'}</option>
              {managers.filter((m) => m.id !== cur.manager_id).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
            <button type="button" disabled={!forwardTo} onClick={forward} className="h-12 px-4 rounded-xl border-[1.5px] border-[var(--accent-primary)] text-[var(--accent-primary)] font-semibold disabled:opacity-40">{isAr ? 'تحويل' : 'Transmettre'}</button>
          </div>
        )}
        <div className="flex items-end gap-2">
          <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={onPhoto} />
          <button type="button" disabled={busy} onClick={() => fileRef.current?.click()} className="h-12 w-12 shrink-0 rounded-xl border-[1.5px] border-[var(--border-subtle)] flex items-center justify-center" aria-label="Photo"><Camera size={22} aria-hidden="true" /></button>
          <button type="button" disabled={busy && !rec} onClick={toggleRec} className={`h-12 w-12 shrink-0 rounded-xl border-[1.5px] flex items-center justify-center ${rec ? 'bg-[var(--status-late)] text-white border-[var(--status-late)]' : 'border-[var(--border-subtle)]'}`} aria-label={rec ? 'Arrêter' : 'Vocal'}>{rec ? <Square size={18} fill="currentColor" aria-hidden="true" /> : <Mic size={22} aria-hidden="true" />}</button>
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={1} placeholder={isAr ? 'اكتب رسالة…' : 'Votre message…'} className="flex-1 min-w-0 min-h-12 max-h-32 px-3 py-3 rounded-xl border-[1.5px] border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-base shadow-sm focus:outline-none focus:border-[var(--accent-primary)]" />
          <button type="button" disabled={busy || !text.trim()} onClick={() => send('text', text, null, null)} className="h-12 px-4 shrink-0 rounded-xl bg-[var(--accent-primary)] text-[var(--text-on-accent)] font-semibold disabled:opacity-40">{isAr ? 'إرسال' : 'Envoyer'}</button>
        </div>
        {rec && <div className="text-sm text-[var(--status-late)] font-semibold">● {isAr ? 'تسجيل… المس ■ للإرسال' : 'Enregistrement… touchez ■ pour envoyer'}</div>}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {err && <div role="alert" className="p-3 rounded-xl text-sm font-semibold bg-[var(--status-late-soft)] text-[var(--status-late)]">{err}</div>}
      {isManager && members.length > 0 && (
        <section data-tour="adm-msg-new" className={`${card} space-y-2`}>
          <h2 className="font-bold">{isAr ? 'اكتب إلى مريد' : 'Écrire à un membre'}</h2>
          <div className="flex gap-2">
            <select value={pick} onChange={(e) => setPick(e.target.value)} className="flex-1 min-w-0 h-12 px-3 rounded-xl border-[1.5px] border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-base">
              <option value="">{isAr ? 'اختر مريدًا…' : 'Choisir un membre…'}</option>
              {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
            <button type="button" disabled={!pick} onClick={() => startThreadWithMember(pick)} className="h-12 px-4 shrink-0 rounded-xl bg-[var(--accent-primary)] text-[var(--text-on-accent)] font-semibold disabled:opacity-40">{isAr ? 'فتح' : 'Ouvrir'}</button>
          </div>
        </section>
      )}
      {isManager && otherManagers.length > 0 && (
        <section className={`${card} space-y-2`}>
          <h2 className="font-bold">{isAr ? 'اكتب إلى مسؤول' : 'Écrire à un gestionnaire'}</h2>
          <div className="flex flex-wrap gap-2">
            {otherManagers.map((m) => <button key={m.id} type="button" onClick={() => startThread(m.id)} className="h-12 px-4 rounded-xl border-[1.5px] border-[var(--accent-primary)] text-[var(--accent-primary)] font-semibold">{m.name}</button>)}
          </div>
        </section>
      )}
      {!isManager && (
        <section data-tour="msg-new" className={`${card} space-y-2`}>
          <h2 className="font-bold">{isAr ? 'اكتب إلى مسؤول' : 'Écrire à un gestionnaire'}</h2>
          <p className="text-xs text-[var(--text-secondary)]">{isAr ? 'رسالتك خاصة: لا يراها إلا المسؤول الذي تختاره والمسؤول الرئيسي.' : 'Votre message est privé : seuls le gestionnaire choisi et le gestionnaire principal le voient.'}</p>
          <div className="flex flex-wrap gap-2">
            {managers.map((m) => <button key={m.id} type="button" onClick={() => startThread(m.id)} className="h-12 px-4 rounded-xl border-[1.5px] border-[var(--accent-primary)] text-[var(--accent-primary)] font-semibold">{m.name}</button>)}
            {managers.length === 0 && <span className="text-sm text-[var(--text-secondary)]">…</span>}
          </div>
        </section>
      )}
      <section className="space-y-2">
        {isManager && threads.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <input type="search" value={tq} onChange={(e) => setTq(e.target.value)} placeholder={isAr ? 'بحث بالاسم…' : 'Rechercher un nom…'} className="flex-1 min-w-40 h-11 px-3 rounded-xl border-[1.5px] border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-base" />
            <button type="button" onClick={() => setOnlyUnread(!onlyUnread)} className={`h-11 px-4 rounded-xl text-sm font-semibold border-[1.5px] ${onlyUnread ? 'bg-[var(--accent-primary)] text-[var(--text-on-accent)] border-[var(--accent-primary)]' : 'border-[var(--border-subtle)]'}`}>
              {isAr ? 'غير المقروءة' : 'Non lus'} ({threads.filter((t) => t.unread > 0).length})
            </button>
          </div>
        )}
        {threads.length === 0 ? (
          <div className={`${card} text-[var(--text-secondary)]`}>{isAr ? 'لا محادثات.' : 'Aucune conversation.'}</div>
        ) : [...threads]
            .filter((t) => (!onlyUnread || t.unread > 0) && (!tq.trim() || otherName(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(tq.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''))))
            .sort((a, b) => (b.unread > 0 ? 1 : 0) - (a.unread > 0 ? 1 : 0) || (b.last_at ?? '').localeCompare(a.last_at ?? ''))
            .map((t) => (
          <button key={t.id} type="button" onClick={() => setOpen(t.id)} className={`${card} w-full text-start flex items-center gap-3`}>
            <div className="min-w-0 flex-1">
              <div className="font-bold truncate">{otherName(t)}{isManager && !t.mine ? <span className="ms-2 text-xs font-semibold text-[var(--accent-gold-text)] inline-flex items-center gap-1"><Eye size={13} aria-hidden="true" />{t.manager_name}</span> : null}</div>
              <div className="text-sm text-[var(--text-secondary)] truncate">{preview(t)}</div>
            </div>
            {t.unread > 0 && <span className="min-w-6 h-6 px-1.5 rounded-full bg-[var(--status-late)] text-white text-xs font-bold flex items-center justify-center tabular-nums">{t.unread}</span>}
          </button>
        ))}
      </section>
    </div>
  );
}
