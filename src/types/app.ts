export interface UserProfile {
  fullName: string;
  companyName?: string;
  employeeId?: string;
  department?: string;
  designation?: string;
  joinDate?: string;
  profilePhoto?: string; // Base64 string
  companyId?: string;
  role?: 'admin' | 'user';
}

export interface OvertimeEntry {
  id: string;
  date: string; // ISO string (YYYY-MM-DD)
  hours: number;
  rate?: number; // Store historical rate at the time of entry
  note?: string;
  status?: 'pending' | 'approved' | 'rejected';
  updatedAt?: string; // ISO timestamp for conflict resolution
  syncStatus?: 'synced' | 'pending'; // Local offline sync status
}

export interface SyncOperation {
  id: string;
  type: 'upsert_entry' | 'delete_entry' | 'save_profile' | 'close_calculation' | 'update_history' | 'delete_history';
  entityId: string;
  payload?: any;
  timestamp: string;
}

export interface SyncState {
  status: 'idle' | 'syncing' | 'synced' | 'offline' | 'error';
  pendingCount: number;
  lastSyncedAt?: string;
  error?: string;
}

export interface HistoryEntry {
  id: string;
  startDate: string;
  endDate: string;
  totalHours: number;
  totalEarnings: number;
  entries: OvertimeEntry[];
  closedAt: string;
}

export interface WorkProofRecord {
  id: string;
  userId?: string;
  capturedAtIso: string;
  saudiDateTime: string;
  locationAvailable: boolean;
  latitude: number | null;
  longitude: number | null;
  accuracyMeters: number | null;
  mapsUrl: string | null;
  imageWidth: number;
  imageHeight: number;
  contentHash: string;
  originalFileName: string;
  watermarkedFileName: string;
  originalFileUri?: string;
  watermarkedFileUri?: string;
  originalStoragePath?: string;
  watermarkedStoragePath?: string;
  originalDownloadUrl?: string;
  watermarkedDownloadUrl?: string;
  note?: string;
  syncStatus: 'pending' | 'syncing' | 'synced' | 'error' | 'offline';
  syncError?: string;
  syncedAt?: string;
  createdAt: string;
}

export type Language = 'bn' | 'en' | 'ar' | 'ur';
export type Currency = 'SAR';
export type DateFormat = 'DD/MM/YYYY' | 'MM/DD/YYYY';
export type WeekStart = 'Sunday' | 'Monday';
export type Theme = 'light' | 'dark' | 'system';

export interface AppSettings {
  language: Language;
  notifications: {
    enabled: boolean;
    time: string; // HH:mm
    reminderMessage?: string;
  };
  overtime: {
    currency: Currency;
    basicSalary: number;
    workingDaysPerMonth: number;
    workingHoursPerDay: number;
  };
  timeFormat: {
    use24h: boolean;
    dateFormat: DateFormat;
    weekStart: WeekStart;
  };
  security: {
    enabled: boolean;
  };
  appearance: {
    theme: Theme;
  };
  hasSetLanguage: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  language: 'en',
  notifications: {
    enabled: false,
    time: '20:00',
    reminderMessage: '',
  },
  overtime: {
    currency: 'SAR',
    basicSalary: 0,
    workingDaysPerMonth: 30,
    workingHoursPerDay: 8,
  },
  timeFormat: {
    use24h: true,
    dateFormat: 'DD/MM/YYYY',
    weekStart: 'Monday',
  },
  security: {
    enabled: false,
  },
  appearance: {
    theme: 'system',
  },
  hasSetLanguage: false,
};
