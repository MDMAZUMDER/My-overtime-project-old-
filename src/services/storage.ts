import {
  AppSettings,
  DEFAULT_SETTINGS,
  UserProfile,
  OvertimeEntry,
  HistoryEntry,
  SyncOperation,
  SyncState,
} from "../types/app";
import {
  db,
  doc,
  setDoc,
  collection,
  getDocs,
  query,
  where,
  deleteDoc,
  OperationType,
  handleFirestoreError,
} from "../firebase";
import { calculateTotalStats } from "../lib/calculations";

const KEYS = {
  SETTINGS: "ot_tracker_settings",
  PROFILE: "ot_tracker_profile",
  ENTRIES: "ot_tracker_entries",
  HISTORY: "ot_tracker_history",
  SYNC_QUEUE: "ot_tracker_sync_queue",
  DELETED_TOMBSTONES: "ot_tracker_deleted_entries",
  DELETED_HISTORY_TOMBSTONES: "ot_tracker_deleted_history",
  LAST_SYNC: "ot_tracker_last_sync",
};

function safeParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

let activeSyncPromise: Promise<void> | null = null;
let currentSyncState: SyncState = {
  status: typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "idle",
  pendingCount: 0,
  lastSyncedAt: typeof localStorage !== "undefined" ? localStorage.getItem(KEYS.LAST_SYNC) || undefined : undefined,
};

function getQueue(): SyncOperation[] {
  return safeParse<SyncOperation[]>(localStorage.getItem(KEYS.SYNC_QUEUE), []);
}

function saveQueue(queue: SyncOperation[]) {
  localStorage.setItem(KEYS.SYNC_QUEUE, JSON.stringify(queue));
  updateSyncState({ pendingCount: queue.length });
}

function getTombstones(): Record<string, string> {
  return safeParse<Record<string, string>>(localStorage.getItem(KEYS.DELETED_TOMBSTONES), {});
}

function saveTombstones(tombstones: Record<string, string>) {
  localStorage.setItem(KEYS.DELETED_TOMBSTONES, JSON.stringify(tombstones));
}

function getDeletedHistoryTombstones(): Record<string, string> {
  return safeParse<Record<string, string>>(localStorage.getItem(KEYS.DELETED_HISTORY_TOMBSTONES), {});
}

function saveDeletedHistoryTombstones(tombstones: Record<string, string>) {
  localStorage.setItem(KEYS.DELETED_HISTORY_TOMBSTONES, JSON.stringify(tombstones));
}

function updateSyncState(partial: Partial<SyncState>) {
  const queue = getQueue();
  currentSyncState = {
    ...currentSyncState,
    ...partial,
    pendingCount: partial.pendingCount ?? queue.length,
  };
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("syncStateChanged"));
  }
}

function sanitizeProfileForFirestore(profile: UserProfile): Record<string, any> {
  const clean: Record<string, any> = {
    fullName: (profile.fullName || "User").trim().slice(0, 100) || "User",
  };
  if (typeof profile.companyName === "string") clean.companyName = profile.companyName.slice(0, 120);
  if (typeof profile.employeeId === "string") clean.employeeId = profile.employeeId.slice(0, 40);
  if (typeof profile.department === "string") clean.department = profile.department.slice(0, 80);
  if (typeof profile.designation === "string") clean.designation = profile.designation.slice(0, 80);
  if (typeof profile.joinDate === "string") clean.joinDate = profile.joinDate.slice(0, 30);
  if (typeof profile.profilePhoto === "string") clean.profilePhoto = profile.profilePhoto.slice(0, 700000);
  if (typeof profile.companyId === "string") clean.companyId = profile.companyId.slice(0, 128);
  if (profile.role === "admin" || profile.role === "user") clean.role = profile.role;
  return clean;
}

function sanitizeEntryForFirestore(entry: OvertimeEntry, userId: string): Record<string, any> {
  return {
    id: entry.id,
    userId,
    date: entry.date,
    hours: Math.min(24, Math.max(0.01, Number(entry.hours) || 0)),
    rate: Math.max(0, Number(entry.rate) || 0),
    note: (entry.note || "").slice(0, 500),
    status: entry.status || "pending",
    updatedAt: entry.updatedAt || new Date().toISOString(),
  };
}

export const StorageService = {
  getSyncState(): SyncState {
    const queue = getQueue();
    return {
      ...currentSyncState,
      pendingCount: queue.length,
      status:
        typeof navigator !== "undefined" && !navigator.onLine
          ? "offline"
          : currentSyncState.status,
    };
  },

  setOfflineStatus(isOnline: boolean) {
    if (!isOnline) {
      updateSyncState({ status: "offline" });
    } else if (currentSyncState.status === "offline") {
      const queue = getQueue();
      updateSyncState({ status: queue.length > 0 ? "idle" : "synced" });
    }
  },

  getSettings(): AppSettings {
    const saved = safeParse<Partial<AppSettings> | null>(localStorage.getItem(KEYS.SETTINGS), null);
    if (!saved) return DEFAULT_SETTINGS;

    return {
      ...DEFAULT_SETTINGS,
      ...saved,
      notifications: { ...DEFAULT_SETTINGS.notifications, ...saved.notifications },
      overtime: { ...DEFAULT_SETTINGS.overtime, ...saved.overtime },
      timeFormat: { ...DEFAULT_SETTINGS.timeFormat, ...saved.timeFormat },
      security: { ...DEFAULT_SETTINGS.security, ...saved.security },
      appearance: { ...DEFAULT_SETTINGS.appearance, ...saved.appearance },
    };
  },

  saveSettings(settings: AppSettings) {
    localStorage.setItem(KEYS.SETTINGS, JSON.stringify(settings));
    window.dispatchEvent(new Event("settingsChanged"));
  },

  getProfile(): UserProfile | null {
    return safeParse<UserProfile | null>(localStorage.getItem(KEYS.PROFILE), null);
  },

  async saveProfile(profile: UserProfile, userId?: string) {
    localStorage.setItem(KEYS.PROFILE, JSON.stringify(profile));
    window.dispatchEvent(new Event("profileChanged"));

    if (!userId) return;

    const op: SyncOperation = {
      id: crypto.randomUUID(),
      type: "save_profile",
      entityId: userId,
      payload: sanitizeProfileForFirestore(profile),
      timestamp: new Date().toISOString(),
    };
    const queue = getQueue().filter((q) => q.type !== "save_profile");
    queue.push(op);
    saveQueue(queue);

    if (typeof navigator === "undefined" || navigator.onLine) {
      await this.processSyncQueue(userId);
    } else {
      updateSyncState({ status: "offline" });
    }
  },

  getEntries(): OvertimeEntry[] {
    const raw = safeParse<OvertimeEntry[]>(localStorage.getItem(KEYS.ENTRIES), []);
    if (!Array.isArray(raw)) return [];
    // Deduplicate by id just in case
    const map = new Map<string, OvertimeEntry>();
    for (const item of raw) {
      if (item && item.id) {
        map.set(item.id, item);
      }
    }
    return Array.from(map.values());
  },

  saveEntries(entries: OvertimeEntry[]) {
    const map = new Map<string, OvertimeEntry>();
    for (const item of entries) {
      if (item && item.id) {
        map.set(item.id, item);
      }
    }
    localStorage.setItem(KEYS.ENTRIES, JSON.stringify(Array.from(map.values())));
    window.dispatchEvent(new Event("entriesChanged"));
  },

  async saveEntry(entry: OvertimeEntry, userId?: string) {
    const now = new Date().toISOString();
    const prepared: OvertimeEntry = {
      ...entry,
      hours: Math.min(24, Math.max(0, Number(entry.hours) || 0)),
      rate: Math.max(0, Number(entry.rate) || 0),
      note: (entry.note || "").slice(0, 500),
      status: entry.status || "pending",
      updatedAt: now,
      syncStatus: "pending",
    };

    const entries = this.getEntries();
    const index = entries.findIndex((e) => e.id === prepared.id);
    if (index > -1) {
      entries[index] = prepared;
    } else {
      entries.push(prepared);
    }
    this.saveEntries(entries);

    // Clear deletion tombstone if an ID is re-saved
    const tombstones = getTombstones();
    if (tombstones[prepared.id]) {
      delete tombstones[prepared.id];
      saveTombstones(tombstones);
    }

    // Queue for Firestore sync
    const queue = getQueue().filter(
      (q) => !(q.entityId === prepared.id && (q.type === "upsert_entry" || q.type === "delete_entry"))
    );
    queue.push({
      id: crypto.randomUUID(),
      type: "upsert_entry",
      entityId: prepared.id,
      payload: prepared,
      timestamp: now,
    });
    saveQueue(queue);

    if (userId) {
      if (typeof navigator === "undefined" || navigator.onLine) {
        await this.processSyncQueue(userId);
      } else {
        updateSyncState({ status: "offline" });
      }
    }
  },

  async deleteEntry(id: string, userId?: string) {
    const now = new Date().toISOString();
    const entries = this.getEntries().filter((e) => e.id !== id);
    this.saveEntries(entries);

    const tombstones = getTombstones();
    tombstones[id] = now;
    saveTombstones(tombstones);

    const queue = getQueue().filter(
      (q) => !(q.entityId === id && (q.type === "upsert_entry" || q.type === "delete_entry"))
    );
    queue.push({
      id: crypto.randomUUID(),
      type: "delete_entry",
      entityId: id,
      timestamp: now,
    });
    saveQueue(queue);

    if (userId) {
      if (typeof navigator === "undefined" || navigator.onLine) {
        await this.processSyncQueue(userId);
      } else {
        updateSyncState({ status: "offline" });
      }
    }
  },

  getHistory(): HistoryEntry[] {
    const raw = safeParse<HistoryEntry[]>(localStorage.getItem(KEYS.HISTORY), []);
    if (!Array.isArray(raw)) return [];
    const map = new Map<string, HistoryEntry>();
    for (const item of raw) {
      if (item && item.id) {
        map.set(item.id, item);
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => new Date(b.closedAt).getTime() - new Date(a.closedAt).getTime()
    );
  },

  saveHistory(history: HistoryEntry[]) {
    const map = new Map<string, HistoryEntry>();
    for (const item of history) {
      if (item && item.id) {
        map.set(item.id, item);
      }
    }
    localStorage.setItem(KEYS.HISTORY, JSON.stringify(Array.from(map.values())));
    window.dispatchEvent(new Event("historyChanged"));
  },

  closeCalculation(
    totalHours: number,
    totalEarnings: number,
    userId?: string,
    userEmail?: string | null,
    userName?: string,
    companyId?: string
  ): HistoryEntry | null {
    const entries = this.getEntries();
    if (entries.length === 0) return null;

    const sortedEntries = [...entries].sort(
      (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
    );
    const startDate = sortedEntries[0].date;
    const endDate = sortedEntries[sortedEntries.length - 1].date;
    const closedAt = new Date().toISOString();

    const historyEntry: HistoryEntry = {
      id: crypto.randomUUID(),
      startDate,
      endDate,
      totalHours,
      totalEarnings,
      entries: sortedEntries.map(({ syncStatus: _s, ...rest }) => rest),
      closedAt,
    };

    const history = this.getHistory();
    history.unshift(historyEntry);
    this.saveHistory(history);

    // Clear current local entries and record tombstones so cloud sync won't resurrect them
    const closedIds = entries.map((e) => e.id);
    const tombstones = getTombstones();
    for (const id of closedIds) {
      tombstones[id] = closedAt;
    }
    saveTombstones(tombstones);
    this.saveEntries([]);

    // Remove pending entry upserts for closed entries and enqueue close_calculation
    const closedSet = new Set(closedIds);
    const queue = getQueue().filter(
      (q) => !((q.type === "upsert_entry" || q.type === "delete_entry") && closedSet.has(q.entityId))
    );
    queue.push({
      id: crypto.randomUUID(),
      type: "close_calculation",
      entityId: historyEntry.id,
      payload: {
        historyEntry,
        closedEntryIds: closedIds,
        userEmail: userEmail || null,
        userName: userName || null,
        companyId: companyId || null,
      },
      timestamp: closedAt,
    });
    saveQueue(queue);

    if (userId && (typeof navigator === "undefined" || navigator.onLine)) {
      this.processSyncQueue(userId).catch((err) =>
        console.warn("Close calculation queued for later sync:", err)
      );
    }

    return historyEntry;
  },

  isLatestHistoryPeriod(historyId: string): boolean {
    const history = this.getHistory();
    return history.length > 0 && history[0].id === historyId;
  },

  async saveEntryToHistory(
    historyId: string,
    entry: OvertimeEntry,
    userId?: string,
    userEmail?: string | null,
    userName?: string
  ): Promise<HistoryEntry | null> {
    const history = this.getHistory();
    if (history.length === 0 || history[0].id !== historyId) {
      return null;
    }

    const now = new Date().toISOString();
    const preparedEntry: OvertimeEntry = {
      id: entry.id,
      date: entry.date,
      hours: Math.min(24, Math.max(0.01, Number(entry.hours) || 0)),
      rate: Math.max(0, Number(entry.rate) || 0),
      note: (entry.note || "").slice(0, 500),
      status: entry.status || "pending",
      updatedAt: now,
    };

    const currentPeriod = history[0];
    const existingEntries = [...currentPeriod.entries];
    const index = existingEntries.findIndex((e) => e.id === preparedEntry.id);
    if (index > -1) {
      existingEntries[index] = preparedEntry;
    } else {
      existingEntries.push(preparedEntry);
    }

    const sortedEntries = existingEntries
      .map(({ syncStatus: _s, ...rest }) => rest)
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

    const stats = calculateTotalStats(sortedEntries, this.getSettings());
    const updatedHistory: HistoryEntry = {
      ...currentPeriod,
      startDate: sortedEntries[0].date,
      endDate: sortedEntries[sortedEntries.length - 1].date,
      totalHours: stats.totalHours,
      totalEarnings: stats.totalEarnings,
      entries: sortedEntries,
    };

    history[0] = updatedHistory;
    this.saveHistory(history);

    if (userId) {
      const queue = getQueue().filter(
        (q) => !((q.type === "update_history" || q.type === "delete_history") && q.entityId === historyId)
      );
      queue.push({
        id: crypto.randomUUID(),
        type: "update_history",
        entityId: historyId,
        payload: {
          historyEntry: updatedHistory,
          userEmail: userEmail || null,
          userName: userName || null,
        },
        timestamp: now,
      });
      saveQueue(queue);

      if (typeof navigator === "undefined" || navigator.onLine) {
        await this.processSyncQueue(userId);
      } else {
        updateSyncState({ status: "offline" });
      }
    }

    return updatedHistory;
  },

  async deleteEntryFromHistory(
    historyId: string,
    entryId: string,
    userId?: string,
    userEmail?: string | null,
    userName?: string
  ): Promise<HistoryEntry | null> {
    const history = this.getHistory();
    if (history.length === 0 || history[0].id !== historyId) {
      return null;
    }

    const now = new Date().toISOString();
    const currentPeriod = history[0];
    const remainingEntries = currentPeriod.entries
      .filter((e) => e.id !== entryId)
      .map(({ syncStatus: _s, ...rest }) => rest)
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

    if (remainingEntries.length === 0) {
      const nextHistory = history.slice(1);
      this.saveHistory(nextHistory);

      const deletedHistory = getDeletedHistoryTombstones();
      deletedHistory[historyId] = now;
      saveDeletedHistoryTombstones(deletedHistory);

      if (userId) {
        const queue = getQueue().filter(
          (q) => !((q.type === "update_history" || q.type === "delete_history" || q.type === "close_calculation") && q.entityId === historyId)
        );
        queue.push({
          id: crypto.randomUUID(),
          type: "delete_history",
          entityId: historyId,
          timestamp: now,
        });
        saveQueue(queue);

        if (typeof navigator === "undefined" || navigator.onLine) {
          await this.processSyncQueue(userId);
        } else {
          updateSyncState({ status: "offline" });
        }
      }
      return null;
    }

    const stats = calculateTotalStats(remainingEntries, this.getSettings());
    const updatedHistory: HistoryEntry = {
      ...currentPeriod,
      startDate: remainingEntries[0].date,
      endDate: remainingEntries[remainingEntries.length - 1].date,
      totalHours: stats.totalHours,
      totalEarnings: stats.totalEarnings,
      entries: remainingEntries,
    };

    history[0] = updatedHistory;
    this.saveHistory(history);

    if (userId) {
      const queue = getQueue().filter(
        (q) => !((q.type === "update_history" || q.type === "delete_history") && q.entityId === historyId)
      );
      queue.push({
        id: crypto.randomUUID(),
        type: "update_history",
        entityId: historyId,
        payload: {
          historyEntry: updatedHistory,
          userEmail: userEmail || null,
          userName: userName || null,
        },
        timestamp: now,
      });
      saveQueue(queue);

      if (typeof navigator === "undefined" || navigator.onLine) {
        await this.processSyncQueue(userId);
      } else {
        updateSyncState({ status: "offline" });
      }
    }

    return updatedHistory;
  },

  async processSyncQueue(userId: string): Promise<void> {
    if (!userId) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      updateSyncState({ status: "offline" });
      return;
    }

    const queue = getQueue();
    if (queue.length === 0) {
      updateSyncState({ status: "synced", error: undefined });
      return;
    }

    updateSyncState({ status: "syncing", error: undefined });
    const remaining: SyncOperation[] = [];
    const syncedEntryIds = new Set<string>();
    let lastError: string | undefined;

    for (const op of queue) {
      try {
        if (op.type === "upsert_entry") {
          const entry = op.payload as OvertimeEntry;
          await setDoc(
            doc(db, `users/${userId}/entries`, entry.id),
            sanitizeEntryForFirestore(entry, userId)
          );
          syncedEntryIds.add(entry.id);
        } else if (op.type === "delete_entry") {
          await deleteDoc(doc(db, `users/${userId}/entries`, op.entityId));
        } else if (op.type === "save_profile") {
          await setDoc(doc(db, "users", userId), op.payload, { merge: true });
        } else if (op.type === "close_calculation") {
          const { historyEntry, closedEntryIds, userEmail, userName, companyId } = op.payload;
          await setDoc(doc(db, "history", historyEntry.id), {
            ...historyEntry,
            userId,
            userEmail: userEmail || null,
            userName: (userName || "").slice(0, 100) || null,
          });
          if (Array.isArray(closedEntryIds)) {
            await Promise.all(
              closedEntryIds.map((entryId: string) =>
                deleteDoc(doc(db, `users/${userId}/entries`, entryId))
              )
            );
          }
          if (companyId) {
            const companyEntriesRef = collection(db, `companies/${companyId}/entries`);
            const q = query(companyEntriesRef, where("userId", "==", userId));
            const companySnapshot = await getDocs(q);
            await Promise.all(companySnapshot.docs.map((d) => deleteDoc(d.ref)));
          }
        } else if (op.type === "update_history") {
          const { historyEntry, userEmail, userName } = op.payload;
          const payload = {
            ...historyEntry,
            userId,
            userEmail: userEmail || null,
            userName: (userName || "").slice(0, 100) || null,
          };
          try {
            await setDoc(doc(db, "history", historyEntry.id), payload);
          } catch (updateErr: any) {
            if (updateErr?.code === "permission-denied") {
              await deleteDoc(doc(db, "history", historyEntry.id));
              await setDoc(doc(db, "history", historyEntry.id), payload);
            } else {
              throw updateErr;
            }
          }
        } else if (op.type === "delete_history") {
          await deleteDoc(doc(db, "history", op.entityId));
        }
      } catch (err: any) {
        remaining.push(op);
        lastError = err instanceof Error ? err.message : String(err);
        console.warn(`Sync op ${op.type} (${op.entityId}) deferred:`, lastError);
      }
    }

    saveQueue(remaining);

    if (syncedEntryIds.size > 0) {
      const updatedEntries = this.getEntries().map((e) =>
        syncedEntryIds.has(e.id) ? { ...e, syncStatus: "synced" as const } : e
      );
      this.saveEntries(updatedEntries);
    }

    if (remaining.length === 0) {
      const now = new Date().toISOString();
      localStorage.setItem(KEYS.LAST_SYNC, now);
      updateSyncState({ status: "synced", lastSyncedAt: now, error: undefined });
    } else {
      updateSyncState({ status: "error", error: lastError });
    }
  },

  async syncEntriesFromFirestore(userId: string): Promise<void> {
    if (!userId) return;
    if (activeSyncPromise) return activeSyncPromise;

    activeSyncPromise = (async () => {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        updateSyncState({ status: "offline" });
        return;
      }

      updateSyncState({ status: "syncing", error: undefined });

      try {
        // 1. Flush pending local mutations first
        await this.processSyncQueue(userId);

        // 2. Fetch cloud entries
        const entriesSnapshot = await getDocs(query(collection(db, `users/${userId}/entries`)));
        const cloudEntries = entriesSnapshot.docs.map((d) => d.data() as OvertimeEntry);

        const localEntries = this.getEntries();
        const tombstones = getTombstones();
        const queue = getQueue();
        const pendingUpserts = new Set(
          queue.filter((q) => q.type === "upsert_entry").map((q) => q.entityId)
        );

        const mergedMap = new Map<string, OvertimeEntry>();

        // Index local entries first
        for (const local of localEntries) {
          mergedMap.set(local.id, local);
        }

        const cloudIds = new Set<string>();
        for (const cloud of cloudEntries) {
          if (!cloud || !cloud.id) continue;
          cloudIds.add(cloud.id);

          const deletedAt = tombstones[cloud.id];
          const cloudUpdatedAt = cloud.updatedAt || "";
          // Never resurrect an entry deleted locally unless cloud has a strictly newer timestamp
          if (deletedAt && (!cloudUpdatedAt || deletedAt >= cloudUpdatedAt)) {
            continue;
          }

          // If local has pending change, prefer local
          if (pendingUpserts.has(cloud.id)) {
            continue;
          }

          const local = mergedMap.get(cloud.id);
          if (!local) {
            mergedMap.set(cloud.id, { ...cloud, syncStatus: "synced" });
          } else {
            const localTs = local.updatedAt ? new Date(local.updatedAt).getTime() : 0;
            const cloudTs = cloud.updatedAt ? new Date(cloud.updatedAt).getTime() : 0;
            if (cloudTs > localTs) {
              mergedMap.set(cloud.id, { ...cloud, syncStatus: "synced" });
            } else {
              mergedMap.set(cloud.id, { ...local, syncStatus: local.syncStatus || "synced" });
            }
          }
        }

        // Preserve any local-only entries (e.g., created offline before auth) and queue for upload
        const newQueueOps: SyncOperation[] = [];
        for (const local of localEntries) {
          if (!cloudIds.has(local.id) && !pendingUpserts.has(local.id)) {
            const withMeta: OvertimeEntry = {
              ...local,
              updatedAt: local.updatedAt || new Date().toISOString(),
              syncStatus: "pending",
            };
            mergedMap.set(local.id, withMeta);
            newQueueOps.push({
              id: crypto.randomUUID(),
              type: "upsert_entry",
              entityId: local.id,
              payload: withMeta,
              timestamp: withMeta.updatedAt!,
            });
          }
        }

        if (newQueueOps.length > 0) {
          saveQueue([...queue, ...newQueueOps]);
        }

        this.saveEntries(Array.from(mergedMap.values()));

        // 3. Merge history from Firestore without losing local history
        try {
          const historySnapshot = await getDocs(
            query(collection(db, "history"), where("userId", "==", userId))
          );
          const cloudHistory = historySnapshot.docs.map((d) => d.data() as HistoryEntry);
          const deletedHistory = getDeletedHistoryTombstones();
          const localHistory = this.getHistory();
          const historyMap = new Map<string, HistoryEntry>();
          for (const h of localHistory) historyMap.set(h.id, h);
          for (const h of cloudHistory) {
            if (h && h.id && !deletedHistory[h.id] && !historyMap.has(h.id)) {
              historyMap.set(h.id, h);
            }
          }
          this.saveHistory(Array.from(historyMap.values()));
        } catch (histErr) {
          console.warn("History sync skipped:", histErr);
        }

        if (newQueueOps.length > 0) {
          await this.processSyncQueue(userId);
        } else if (getQueue().length === 0) {
          const now = new Date().toISOString();
          localStorage.setItem(KEYS.LAST_SYNC, now);
          updateSyncState({ status: "synced", lastSyncedAt: now, error: undefined });
        }
      } catch (err) {
        updateSyncState({
          status: "error",
          error: err instanceof Error ? err.message : String(err),
        });
        try {
          handleFirestoreError(err, OperationType.LIST, `users/${userId}/entries`);
        } catch (wrappedErr) {
          console.warn("Firestore sync failed; local data preserved:", wrappedErr);
        }
      } finally {
        activeSyncPromise = null;
      }
    })();

    return activeSyncPromise;
  },

  clearAllData() {
    localStorage.clear();
    window.location.reload();
  },

  exportData() {
    const data = {
      settings: this.getSettings(),
      profile: this.getProfile(),
      entries: this.getEntries(),
      history: this.getHistory(),
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `overtime_tracker_backup_${new Date().toISOString().split("T")[0]}.json`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 1000);
  },

  async importData(file: File): Promise<boolean> {
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      if (!data || typeof data !== "object") return false;

      if (data.settings && typeof data.settings === "object") {
        localStorage.setItem(KEYS.SETTINGS, JSON.stringify(data.settings));
      }
      if (data.profile && typeof data.profile === "object") {
        localStorage.setItem(KEYS.PROFILE, JSON.stringify(data.profile));
      }
      if (Array.isArray(data.entries)) {
        const now = new Date().toISOString();
        const tombstones = getTombstones();
        const cleanEntries: OvertimeEntry[] = data.entries
          .filter((e: any) => e && typeof e.id === "string" && typeof e.date === "string" && Number(e.hours) > 0)
          .map((e: any) => {
            if (tombstones[e.id]) delete tombstones[e.id];
            return {
              id: e.id,
              date: e.date,
              hours: Math.min(24, Math.max(0.01, Number(e.hours) || 0)),
              rate: Math.max(0, Number(e.rate) || 0),
              note: typeof e.note === "string" ? e.note.slice(0, 500) : "",
              status: e.status || "pending",
              updatedAt: e.updatedAt || now,
              syncStatus: "pending" as const,
            };
          });
        saveTombstones(tombstones);
        this.saveEntries(cleanEntries);
      }
      if (Array.isArray(data.history)) {
        this.saveHistory(data.history.filter((h: any) => h && typeof h.id === "string"));
      }

      window.location.reload();
      return true;
    } catch (error) {
      console.error("Import failed:", error);
      return false;
    }
  },
};
