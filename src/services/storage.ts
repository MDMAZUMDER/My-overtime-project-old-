import {
  AppSettings,
  DEFAULT_SETTINGS,
  Language,
  UserProfile,
  OvertimeEntry,
  HistoryEntry,
} from "../types/app";
import { calculateTotalStats, parseLocalDate, formatLocalDateStr } from "../lib/calculations";

const KEYS = {
  SETTINGS: "ot_tracker_settings",
  PROFILE: "ot_tracker_profile",
  ENTRIES: "ot_tracker_entries",
  HISTORY: "ot_tracker_history",
  LOCAL_USER_ID: "ot_tracker_local_id",
};

function safeParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export const StorageService = {
  getLocalUserId(): string {
    let existing = localStorage.getItem(KEYS.LOCAL_USER_ID);
    if (!existing) {
      existing = typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `local_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(KEYS.LOCAL_USER_ID, existing);
    }
    return existing;
  },

  getSettings(): AppSettings {
    const saved = safeParse<Partial<AppSettings> | null>(localStorage.getItem(KEYS.SETTINGS), null);
    if (!saved) return DEFAULT_SETTINGS;

    const validLanguages: Language[] = ["bn", "en", "ar"];
    const language: Language =
      saved.language && validLanguages.includes(saved.language as Language)
        ? (saved.language as Language)
        : DEFAULT_SETTINGS.language;

    return {
      ...DEFAULT_SETTINGS,
      ...saved,
      language,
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

  async saveProfile(profile: UserProfile) {
    localStorage.setItem(KEYS.PROFILE, JSON.stringify(profile));
    window.dispatchEvent(new Event("profileChanged"));
  },

  getEntries(): OvertimeEntry[] {
    const raw = safeParse<OvertimeEntry[]>(localStorage.getItem(KEYS.ENTRIES), []);
    if (!Array.isArray(raw)) return [];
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

  async saveEntry(entry: OvertimeEntry) {
    const now = new Date().toISOString();
    const prepared: OvertimeEntry = {
      ...entry,
      hours: Math.min(24, Math.max(0, Number(entry.hours) || 0)),
      rate: Math.max(0, Number(entry.rate) || 0),
      note: (entry.note || "").slice(0, 500),
      status: entry.status || "pending",
      updatedAt: now,
    };

    const entries = this.getEntries();
    const index = entries.findIndex((e) => e.id === prepared.id);
    if (index > -1) {
      entries[index] = prepared;
    } else {
      entries.push(prepared);
    }
    this.saveEntries(entries);
  },

  async deleteEntry(id: string) {
    const entries = this.getEntries().filter((e) => e.id !== id);
    this.saveEntries(entries);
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
    totalEarnings: number
  ): HistoryEntry | null {
    const entries = this.getEntries();
    if (entries.length === 0) return null;

    const sortedEntries = [...entries].sort(
      (a, b) => parseLocalDate(a.date).getTime() - parseLocalDate(b.date).getTime()
    );
    const startDate = sortedEntries[0].date;
    const endDate = sortedEntries[sortedEntries.length - 1].date;
    const closedAt = new Date().toISOString();

    const historyEntry: HistoryEntry = {
      id:
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `hist_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
      startDate,
      endDate,
      totalHours,
      totalEarnings,
      entries: sortedEntries,
      closedAt,
    };

    const history = this.getHistory();
    history.unshift(historyEntry);
    this.saveHistory(history);
    this.saveEntries([]);

    return historyEntry;
  },

  isLatestHistoryPeriod(historyId: string): boolean {
    const history = this.getHistory();
    return history.length > 0 && history[0].id === historyId;
  },

  async saveEntryToHistory(
    historyId: string,
    entry: OvertimeEntry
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

    const sortedEntries = existingEntries.sort(
      (a, b) => parseLocalDate(a.date).getTime() - parseLocalDate(b.date).getTime()
    );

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

    return updatedHistory;
  },

  async deleteEntryFromHistory(
    historyId: string,
    entryId: string
  ): Promise<HistoryEntry | null> {
    const history = this.getHistory();
    if (history.length === 0 || history[0].id !== historyId) {
      return null;
    }

    const currentPeriod = history[0];
    const remainingEntries = currentPeriod.entries
      .filter((e) => e.id !== entryId)
      .sort((a, b) => parseLocalDate(a.date).getTime() - parseLocalDate(b.date).getTime());

    if (remainingEntries.length === 0) {
      const nextHistory = history.slice(1);
      this.saveHistory(nextHistory);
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

    return updatedHistory;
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
    a.download = `overtime_tracker_backup_${formatLocalDateStr(new Date())}.json`;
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
        const cleanEntries: OvertimeEntry[] = data.entries
          .filter((e: any) => e && typeof e.id === "string" && typeof e.date === "string" && Number(e.hours) > 0)
          .map((e: any) => ({
            id: e.id,
            date: e.date,
            hours: Math.min(24, Math.max(0.01, Number(e.hours) || 0)),
            rate: Math.max(0, Number(e.rate) || 0),
            note: typeof e.note === "string" ? e.note.slice(0, 500) : "",
            status: e.status || "pending",
            updatedAt: e.updatedAt || now,
          }));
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
