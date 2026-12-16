import Dexie, { type Table } from 'dexie';

export type TimeSlot = 'prefajr' | 'morning' | 'fajr' | 'dhuhr' | 'asr' | 'maghrib' | 'isha' | 'night' | 'anytime';

export interface LocalProfile {
  memberId: string;
  ziyaraId: string;
  ziyaraTitleFr: string;
  ziyaraTitleAr: string;
  startDate: string;
  endDate: string;
  fullName: string;
  role: 'cheikh' | 'member';
}

export interface LocalZikrDef {
  id: string;
  nameFr: string;
  nameAr: string | null;
  arabicText: string | null;
  scope: 'daily' | 'stay';
  defaultSlot: TimeSlot;
  sortOrder: number;
  slotPlan?: { slot: TimeSlot; qty: number }[] | null;
  distributionMode?: 'split' | 'per_person';
}

export interface LocalGoal {
  id: string;
  zikrId: string;
  targetDate: string | null;
  slot: TimeSlot;
  initialTarget: number;
  adjustedDelta: number;
}

export interface LocalEntry {
  clientMutationId: string;
  serverId?: string;
  zikrId: string;
  entryDate: string;
  source: 'personal' | 'pot';
  quantity: number;
  status: 'active' | 'cancelled';
  createdAtClient: string;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  synced: boolean;
}

export interface LocalGroupSummary {
  zikrId: string;
  totalInitialTarget: number;
  totalEffectivePersonalTarget: number;
  totalDonePersonal: number;
  totalDonePot: number;
  potAllocated: number;
  potRemaining: number;
}

export interface LocalQuranJuz {
  id: string;
  cycle: number;
  juz: number;
  assignedBy: 'manager' | 'self';
  doneAt: string | null;
}

export interface LocalQuranSettings {
  ziyaraId: string;
  enabled: boolean;
  cycleDays: number;
  /** Début du Coran (vide = premier jour du voyage). */
  startDate?: string | null;
  selfPick: boolean;
  maxSelfPick: number;
}

/** Part reçue d'une redistribution (heure de réception), pour la répartir sur les prières restantes. */
export interface LocalReceived {
  id: string;
  zikrId: string;
  toDate: string | null;
  quantity: number;
  createdAt: string;
}

export interface OutboxMutation {
  id?: number;
  clientMutationId: string;
  type: 'create_entry' | 'cancel_entry' | 'quran_done';
  payload: Record<string, unknown>;
  createdAt: string;
  attempts: number;
  /** Voyage dans lequel l'action a été faite : elle est toujours envoyée pour ce voyage-là. */
  ziyaraId?: string;
}

class ZiyaraOfflineDB extends Dexie {
  profile!: Table<LocalProfile, string>;
  zikrDefs!: Table<LocalZikrDef, string>;
  goals!: Table<LocalGoal, string>;
  entries!: Table<LocalEntry, string>;
  groupSummary!: Table<LocalGroupSummary, string>;
  outbox!: Table<OutboxMutation, number>;
  quranJuz!: Table<LocalQuranJuz, string>;
  quranSettings!: Table<LocalQuranSettings, string>;
  received!: Table<LocalReceived, string>;

  constructor() {
    super('ZiyaraFesDB');
    this.version(1).stores({
      profile: 'memberId',
      zikrDefs: 'id, sortOrder',
      goals: 'id, zikrId, targetDate',
      entries: 'clientMutationId, zikrId, entryDate, source, status, synced',
      groupSummary: 'zikrId',
      outbox: '++id, clientMutationId, createdAt',
    });
    this.version(2).stores({
      quranJuz: 'id, cycle, juz',
      quranSettings: 'ziyaraId',
    });
    this.version(3).stores({
      received: 'id, zikrId, toDate',
    });
  }
}

export const offlineDb = new ZiyaraOfflineDB();
