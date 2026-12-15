import { offlineDb, type LocalEntry, type LocalProfile } from './db';
import { fetchAll } from '@/lib/supabase/fetch-all';
import { createClient } from '@/lib/supabase/client';
import { setSyncState, syncLog } from './sync-state';

/** Une requête réseau qui ne répond jamais ne doit pas bloquer la synchronisation pour toujours. */
function withTimeout<T>(p: PromiseLike<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`délai dépassé (${label})`)), ms);
    Promise.resolve(p).then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); }
    );
  });
}

export async function recordZikrEntryOfflineFirst(params: {
  ziyaraId: string;
  zikrId: string;
  entryDate: string;
  quantity: number;
  source?: 'personal' | 'pot';
}): Promise<LocalEntry> {
  if (params.quantity <= 0 || !Number.isInteger(params.quantity)) {
    throw new Error('La quantité doit être un entier positif.');
  }

  const clientMutationId = crypto.randomUUID();
  const createdAtClient = new Date().toISOString();
  const source = params.source ?? 'personal';

  const entry: LocalEntry = {
    clientMutationId,
    zikrId: params.zikrId,
    entryDate: params.entryDate,
    source,
    quantity: params.quantity,
    status: 'active',
    createdAtClient,
    synced: false,
  };

  await offlineDb.transaction('rw', offlineDb.entries, offlineDb.outbox, async () => {
    await offlineDb.entries.put(entry);
    await offlineDb.outbox.add({
      clientMutationId,
      type: 'create_entry',
      payload: {
        client_mutation_id: clientMutationId,
        type: 'create_entry',
        zikr_id: params.zikrId,
        entry_date: params.entryDate,
        source,
        quantity: params.quantity,
        created_at_client: createdAtClient,
      },
      createdAt: createdAtClient,
      attempts: 0,
      ziyaraId: params.ziyaraId,
    });
  });

  syncLog(`saisie locale +${params.quantity}`);
  if (typeof navigator !== 'undefined' && navigator.onLine) {
    void flushOutboxAndPull(params.ziyaraId);
  }

  return entry;
}

export async function cancelZikrEntryOfflineFirst(params: {
  ziyaraId: string;
  targetClientMutationId: string;
  reason?: string;
}): Promise<string | null> {
  const cancelMutationId = crypto.randomUUID();
  const nowIso = new Date().toISOString();
  let queued = false;

  await offlineDb.transaction('rw', offlineDb.entries, offlineDb.outbox, async () => {
    const existing = await offlineDb.entries.get(params.targetClientMutationId);
    if (!existing || existing.status !== 'active') return;
    queued = true;

    await offlineDb.entries.update(params.targetClientMutationId, {
      status: 'cancelled',
      cancelledAt: nowIso,
      cancelReason: params.reason ?? 'Annulé par le membre',
      synced: false,
    });

    await offlineDb.outbox.add({
      clientMutationId: cancelMutationId,
      type: 'cancel_entry',
      payload: {
        client_mutation_id: cancelMutationId,
        type: 'cancel_entry',
        target_client_mutation_id: params.targetClientMutationId,
        reason: params.reason ?? 'Annulé par le membre',
      },
      createdAt: nowIso,
      attempts: 0,
      ziyaraId: params.ziyaraId,
    });
  });

  if (queued && typeof navigator !== 'undefined' && navigator.onLine) {
    void flushOutboxAndPull(params.ziyaraId);
  }
  return queued ? cancelMutationId : null;
}

/** Marque un juz comme terminé (ou non) : enregistré tout de suite sur le téléphone, envoyé dès que possible. */
export async function setQuranDoneOfflineFirst(params: {
  ziyaraId: string;
  juzRowId: string;
  cycle: number;
  juz: number;
  done: boolean;
}): Promise<string> {
  const clientMutationId = crypto.randomUUID();
  const nowIso = new Date().toISOString();
  await offlineDb.transaction('rw', offlineDb.quranJuz, offlineDb.outbox, async () => {
    await offlineDb.quranJuz.update(params.juzRowId, { doneAt: params.done ? nowIso : null });
    await offlineDb.outbox.add({
      clientMutationId,
      type: 'quran_done',
      payload: { client_mutation_id: clientMutationId, type: 'quran_done', cycle: params.cycle, juz: params.juz, done: params.done },
      createdAt: nowIso,
      attempts: 0,
      ziyaraId: params.ziyaraId,
    });
  });
  if (typeof navigator !== 'undefined' && navigator.onLine) {
    void flushOutboxAndPull(params.ziyaraId);
  }
  return clientMutationId;
}

type SupabaseBrowser = ReturnType<typeof createClient>;

/** Identifiant « membre » de la personne connectée dans ce voyage (profil du téléphone, sinon serveur). */
async function resolveMemberId(supabase: SupabaseBrowser, ziyaraId: string): Promise<string | null> {
  const local = (await offlineDb.profile.toArray()).find((p) => p.ziyaraId === ziyaraId);
  if (local) return local.memberId;
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.user) return null;
  const { data } = await supabase.from('group_members').select('id').eq('ziyara_id', ziyaraId).eq('user_id', session.user.id).maybeSingle();
  return (data?.id as string | undefined) ?? null;
}

/**
 * Installe le profil du voyage en cours sur le téléphone. Si le téléphone contenait un autre voyage
 * (ou plusieurs profils), les actions en attente sont d'abord rattachées à leur voyage d'origine,
 * puis les données de l'ancien voyage sont effacées du téléphone.
 */
export async function installProfile(next: LocalProfile): Promise<void> {
  const existing = await offlineDb.profile.toArray();
  const changed = existing.length > 1 || (existing.length === 1 && existing[0].memberId !== next.memberId);
  if (!changed) {
    await offlineDb.profile.put(next);
    return;
  }
  const old = existing.find((p) => p.memberId !== next.memberId) ?? existing[0];
  syncLog(`changement de voyage : ${old?.ziyaraTitleFr ?? '?'} → ${next.ziyaraTitleFr}`);
  await offlineDb.transaction(
    'rw',
    [offlineDb.profile, offlineDb.zikrDefs, offlineDb.goals, offlineDb.entries, offlineDb.groupSummary, offlineDb.outbox, offlineDb.quranJuz, offlineDb.quranSettings, offlineDb.received],
    async () => {
      // Les actions en attente sans voyage indiqué (ancienne version) appartiennent à l'ancien voyage.
      if (old) {
        const legacy = (await offlineDb.outbox.toArray()).filter((o) => !o.ziyaraId);
        for (const o of legacy) await offlineDb.outbox.update(o.id!, { ziyaraId: old.ziyaraId });
      }
      await Promise.all([
        offlineDb.profile.clear(),
        offlineDb.zikrDefs.clear(),
        offlineDb.goals.clear(),
        offlineDb.entries.clear(),
        offlineDb.groupSummary.clear(),
        offlineDb.quranJuz.clear(),
        offlineDb.quranSettings.clear(),
        offlineDb.received.clear(),
      ]);
      await offlineDb.profile.put(next);
    }
  );
}

/** Un onglet en arrière-plan peut être endormi par le navigateur au milieu d'une écriture : la mémoire locale
 * resterait alors verrouillée pour l'onglet utilisé. Seul l'onglet affiché synchronise. */
function isHiddenTab(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

/** Délai maximum d'une étape dans la mémoire du téléphone (au-delà, on abandonne et on réessaie plus tard). */
const LOCAL_STEP_MS = 15000;

let isSyncRunning = false;
/** Nombre d'essais de suite où la mémoire du téléphone était occupée (remis à zéro après une réussite). */
let localBusyStreak = 0;
let syncStartedAt = 0;
/** Une demande arrivée pendant une synchronisation est rejouée juste après (sinon elle serait perdue). */
let rerunZiyara: string | null = null;

export async function flushOutboxAndPull(ziyaraId: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
  if (isHiddenTab()) return false;
  // Garde-fou : une synchronisation « en cours » depuis plus de 60 s est considérée comme perdue.
  if (isSyncRunning && Date.now() - syncStartedAt < 60000) {
    rerunZiyara = ziyaraId;
    return false;
  }

  isSyncRunning = true;
  syncStartedAt = Date.now();
  setSyncState({ phase: 'syncing' });
  let rejectedCount = 0;
  let rejectedMsg: string | null = null;
  try {
    const supabase = createClient();
    const pending = await withTimeout(offlineDb.outbox.orderBy('id').toArray(), LOCAL_STEP_MS, 'lecture locale');
    syncLog(`début : ${pending.length} en attente`);

    // Chaque action part avec le voyage dans lequel elle a été faite (une saisie faite avant un changement
    // de voyage ne doit jamais être enregistrée dans le nouveau).
    const groups = new Map<string, typeof pending>();
    for (const m of pending) {
      const z = m.ziyaraId ?? ziyaraId;
      if (!groups.has(z)) groups.set(z, []);
      groups.get(z)!.push(m);
    }
    const ordered = [...groups.entries()].sort(([a], [b]) => (a === ziyaraId ? 1 : 0) - (b === ziyaraId ? 1 : 0));

    for (const [groupZiyara, groupItems] of ordered) {
      const isCurrent = groupZiyara === ziyaraId;
      const mutationsPayload = groupItems.map((m) => m.payload);
      const { data: syncData, error: syncError } = await withTimeout(
        supabase.rpc('sync_member_batch', { p_ziyara_id: groupZiyara, p_mutations: mutationsPayload }),
        20000,
        'envoi'
      );

      if (syncError) {
        syncLog(`envoi refusé${isCurrent ? '' : ' (ancien voyage)'} : ${syncError.message}`);
        if (!isCurrent) {
          // Personne retirée de l'ancien voyage : ces actions ne pourront jamais partir, on les abandonne.
          if (/non autoris/i.test(syncError.message)) {
            await offlineDb.outbox.bulkDelete(groupItems.map((m) => m.id!).filter(Boolean));
          }
          continue; // un ancien voyage ne bloque pas le voyage en cours ; nouvel essai plus tard
        }
        setSyncState({ phase: 'error', lastError: `Envoi impossible : ${syncError.message}` });
        return false;
      }

      // Le serveur renvoie les mutations traitées (réussies OU rejetées définitivement).
      // Une mutation rejetée est retirée de la file pour ne pas bloquer les suivantes.
      const processed = new Set<string>(
        ((syncData as { processed_ids?: string[] } | null)?.processed_ids ?? []).map(String)
      );
      const failed = ((syncData as { failed?: { id: string; error: string }[] } | null)?.failed ?? []) as { id: string; error: string }[];

      const idsToDelete = groupItems
        .filter((p) => processed.has(p.clientMutationId))
        .map((p) => p.id!)
        .filter(Boolean);
      await withTimeout(offlineDb.outbox.bulkDelete(idsToDelete), LOCAL_STEP_MS, 'écriture locale');
      syncLog(`envoi ok : ${idsToDelete.length} traitée(s), ${failed.length} rejetée(s)`);

      // Une saisie rejetée ne doit pas rester affichée comme valide : on la marque refusée, avec la raison.
      for (const f of failed) {
        const m = groupItems.find((p) => p.clientMutationId === String(f.id));
        syncLog(`rejet ${m?.type ?? '?'} : ${f.error}`);
        rejectedCount += 1;
        rejectedMsg = f.error;
        if (m?.type === 'create_entry') {
          await offlineDb.entries.update(m.clientMutationId, {
            status: 'cancelled',
            cancelledAt: new Date().toISOString(),
            cancelReason: `Refusé par le serveur : ${f.error}`,
            synced: true,
          });
        }
      }
    }

    // Uniquement les objectifs, saisies et juz de la personne connectée : un gestionnaire a le droit de voir
    // ceux de tout le groupe, mais son écran « membre » ne doit montrer que les siens.
    const memberId = await withTimeout(resolveMemberId(supabase, ziyaraId), LOCAL_STEP_MS, 'profil local');
    if (!memberId) {
      syncLog('lecture impossible : membre introuvable pour ce voyage');
      setSyncState({ phase: 'error', lastError: 'Membre introuvable pour ce voyage' });
      return false;
    }

    // Marque la présence pour la vue du gestionnaire (Suivi), même quand il n'y avait aucune saisie
    // personnelle à envoyer : sync_member_batch ne met à jour last_synced_at que dans ce dernier cas,
    // ce qui laissait un gestionnaire connecté mais jamais « synchronisé » à ses propres yeux.
    void supabase.from('group_members').update({ last_synced_at: new Date().toISOString() }).eq('id', memberId).then(() => {}, () => {});

    const [defsRes, goalsRes, entriesRes, summaryRes, quranRes, quranSetRes, receivedRes] = await withTimeout(
      Promise.all([
        supabase.from('zikr_definitions').select('*').eq('ziyara_id', ziyaraId).order('sort_order'),
        fetchAll((a, b) => supabase.from('member_goals').select('*').eq('ziyara_id', ziyaraId).eq('member_id', memberId).order('id').range(a, b)),
        fetchAll((a, b) => supabase.from('zikr_entries').select('*').eq('ziyara_id', ziyaraId).eq('member_id', memberId).order('id').range(a, b)),
        supabase.rpc('get_group_zikr_summary', { p_ziyara_id: ziyaraId }),
        supabase.from('quran_juz').select('id, cycle, juz, assigned_by, done_at').eq('ziyara_id', ziyaraId).eq('member_id', memberId),
        supabase.from('quran_settings').select('*').eq('ziyara_id', ziyaraId).maybeSingle(),
        // Parts reçues avec leur heure : réparties sur les prières restantes. Sans réponse, elles restent libres dans la journée.
        supabase.rpc('get_my_received_parts', { p_ziyara_id: ziyaraId }),
      ]),
      25000,
      'lecture'
    );

    const readError = [defsRes, goalsRes, entriesRes, summaryRes].find((r) => r.error)?.error;
    if (readError) {
      syncLog(`lecture impossible : ${readError.message}`);
      setSyncState({ phase: 'error', lastError: `Lecture impossible : ${readError.message}` });
      return false;
    }

    await withTimeout(offlineDb.transaction(
      'rw',
      [offlineDb.profile, offlineDb.zikrDefs, offlineDb.goals, offlineDb.entries, offlineDb.groupSummary, offlineDb.outbox, offlineDb.quranJuz, offlineDb.quranSettings, offlineDb.received],
      async () => {
        // Le voyage a changé pendant la lecture : ces données ne sont plus celles du téléphone.
        if (!(await offlineDb.profile.toArray()).some((p) => p.ziyaraId === ziyaraId)) {
          syncLog('lecture ignorée : le voyage a changé entre-temps');
          return;
        }
        if (defsRes.data) {
          await offlineDb.zikrDefs.clear();
          await offlineDb.zikrDefs.bulkPut(
            defsRes.data.map((d) => ({
              id: d.id,
              nameFr: d.name_fr,
              nameAr: d.name_ar,
              arabicText: d.arabic_text,
              scope: d.scope,
              defaultSlot: d.default_slot,
              sortOrder: d.sort_order,
              slotPlan: d.slot_plan ?? null,
              distributionMode: d.distribution_mode ?? 'split',
            }))
          );
        }

        if (goalsRes.data) {
          await offlineDb.goals.clear();
          await offlineDb.goals.bulkPut(
            goalsRes.data.map((g) => ({
              id: g.id,
              zikrId: g.zikr_id,
              targetDate: g.target_date,
              slot: g.slot,
              initialTarget: Number(g.initial_target),
              adjustedDelta: Number(g.adjusted_delta),
            }))
          );
        }

        const queuedNow = await offlineDb.outbox.toArray();
        if (entriesRes.data) {
          const stillQueued = new Set(queuedNow.map((o) => o.clientMutationId));
          // Une saisie déjà envoyée qui n'existe plus sur le serveur (données effacées, ou saisie d'une autre
          // personne gardée par une ancienne version) est retirée. Les saisies pas encore envoyées et les refus restent.
          const onServer = new Set(entriesRes.data.map((e) => e.client_mutation_id as string));
          const stale = (await offlineDb.entries.toArray())
            .filter((e) => e.synced && !onServer.has(e.clientMutationId) && !stillQueued.has(e.clientMutationId)
              && !(e.cancelReason ?? '').startsWith('Refusé par le serveur'))
            .map((e) => e.clientMutationId);
          if (stale.length) await offlineDb.entries.bulkDelete(stale);
          // Une seule écriture groupée : la mémoire locale reste verrouillée le moins longtemps possible.
          await offlineDb.entries.bulkPut(
            entriesRes.data
              .filter((e) => !stillQueued.has(e.client_mutation_id))
              .map((e) => ({
                clientMutationId: e.client_mutation_id,
                serverId: e.id,
                zikrId: e.zikr_id,
                entryDate: e.entry_date,
                source: e.source,
                quantity: Number(e.quantity),
                status: e.status,
                createdAtClient: e.created_at_client,
                cancelledAt: e.cancelled_at,
                cancelReason: e.cancel_reason,
                synced: true,
              }))
          );
        }

        if (quranRes.data) {
          // Un « terminé » fait hors ligne et pas encore envoyé ne doit pas être écrasé par la lecture serveur.
          const pendingDone = queuedNow.some((o) => o.type === 'quran_done');
          if (!pendingDone) {
            await offlineDb.quranJuz.clear();
            await offlineDb.quranJuz.bulkPut(
              quranRes.data.map((q) => ({
                id: q.id,
                cycle: q.cycle,
                juz: q.juz,
                assignedBy: q.assigned_by,
                doneAt: q.done_at,
              }))
            );
          }
        }
        if (!quranSetRes.error) {
          await offlineDb.quranSettings.clear();
          if (quranSetRes.data) {
            await offlineDb.quranSettings.put({
              ziyaraId,
              enabled: quranSetRes.data.enabled,
              cycleDays: quranSetRes.data.cycle_days,
              startDate: quranSetRes.data.start_date ?? null,
              selfPick: quranSetRes.data.self_pick,
              maxSelfPick: quranSetRes.data.max_self_pick,
            });
          }
        }

        if (!receivedRes.error && Array.isArray(receivedRes.data)) {
          await offlineDb.received.clear();
          await offlineDb.received.bulkPut(
            (receivedRes.data as Record<string, unknown>[]).map((r) => ({
              id: String(r.id),
              zikrId: String(r.zikr_id),
              toDate: (r.to_date as string | null) ?? null,
              quantity: Number(r.quantity),
              createdAt: String(r.created_at),
            }))
          );
        }

        if (summaryRes.data) {
          await offlineDb.groupSummary.clear();
          await offlineDb.groupSummary.bulkPut(
            summaryRes.data.map((s: Record<string, unknown>) => ({
              zikrId: String(s.zikr_id),
              totalInitialTarget: Number(s.total_initial_target),
              totalEffectivePersonalTarget: Number(s.total_effective_personal_target),
              totalDonePersonal: Number(s.total_done_personal),
              totalDonePot: Number(s.total_done_pot),
              potAllocated: Number(s.pot_allocated),
              potRemaining: Number(s.pot_remaining),
            }))
          );
        }
      }
    ), LOCAL_STEP_MS, 'écriture locale');

    syncLog('lecture ok');
    setSyncState({
      phase: 'idle',
      lastSyncAt: Date.now(),
      lastError: rejectedCount > 0 ? `${rejectedCount} saisie(s) refusée(s) : ${rejectedMsg}` : null,
      rejected: rejectedCount,
    });
    localBusyStreak = 0;
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    syncLog(`échec : ${msg}`);
    if (/délai dépassé \((lecture locale|écriture locale|profil local)\)/.test(msg)) {
      // Mémoire du téléphone momentanément occupée : rien n'est perdu, on réessaie tout seul.
      localBusyStreak += 1;
      setSyncState({ phase: 'error', lastError: 'Le téléphone était occupé — nouvel essai…' });
      if (localBusyStreak <= 5) {
        setTimeout(() => { void flushOutboxAndPull(ziyaraId); }, 3000);
      }
    } else {
      setSyncState({ phase: 'error', lastError: msg });
    }
    return false;
  } finally {
    isSyncRunning = false;
    const again = rerunZiyara;
    rerunZiyara = null;
    if (again) setTimeout(() => { void flushOutboxAndPull(again); }, 0);
  }
}
