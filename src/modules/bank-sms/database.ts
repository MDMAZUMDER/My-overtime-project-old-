import { BankSenderRecord, BankTransactionRecord } from "./types";

/**
 * Isolated IndexedDB database for the temporary Bank SMS module.
 * Completely separate from Overtime's core localStorage schema.
 */
export const BANK_SMS_DB_NAME = "overtime_bank_sms_db";
export const BANK_SMS_DB_VERSION = 1;

export const BANK_SMS_STORES = {
  SENDERS: "senders",
  TRANSACTIONS: "transactions",
  FINGERPRINTS: "processed_fingerprints",
} as const;

export interface BankSmsRepository {
  getAllSenders(): Promise<BankSenderRecord[]>;
  upsertSender(sender: BankSenderRecord): Promise<BankSenderRecord>;
  deleteSender(id: string): Promise<void>;

  getAllTransactions(): Promise<BankTransactionRecord[]>;
  upsertTransaction(tx: BankTransactionRecord): Promise<BankTransactionRecord>;
  deleteTransaction(id: string): Promise<void>;
  clearAllTransactions(): Promise<void>;

  hasFingerprint(fingerprint: string): Promise<boolean>;
  markFingerprint(fingerprint: string, processedAt?: number): Promise<void>;
  clearFingerprints(): Promise<void>;
}

function openBankSmsIndexedDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }

    const request = indexedDB.open(BANK_SMS_DB_NAME, BANK_SMS_DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(BANK_SMS_STORES.SENDERS)) {
        const senderStore = db.createObjectStore(BANK_SMS_STORES.SENDERS, {
          keyPath: "id",
        });
        senderStore.createIndex("normalizedKey", "normalizedKey", {
          unique: true,
        });
      }

      if (!db.objectStoreNames.contains(BANK_SMS_STORES.TRANSACTIONS)) {
        const txStore = db.createObjectStore(BANK_SMS_STORES.TRANSACTIONS, {
          keyPath: "id",
        });
        txStore.createIndex("timestamp", "timestamp", { unique: false });
        txStore.createIndex("senderId", "senderId", { unique: false });
        txStore.createIndex("type", "type", { unique: false });
        txStore.createIndex("currency", "currency", { unique: false });
      }

      if (!db.objectStoreNames.contains(BANK_SMS_STORES.FINGERPRINTS)) {
        db.createObjectStore(BANK_SMS_STORES.FINGERPRINTS, {
          keyPath: "fingerprint",
        });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error || new Error("Failed to open Bank SMS database."));
  });
}

function reqPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Transaction aborted"));
  });
}

export function createIndexedDbBankSmsRepository(): BankSmsRepository {
  let dbPromise: Promise<IDBDatabase> | null = null;
  const getDb = () => {
    if (!dbPromise) {
      dbPromise = openBankSmsIndexedDb().catch((err) => {
        dbPromise = null;
        throw err;
      });
    }
    return dbPromise;
  };

  return {
    async getAllSenders() {
      const db = await getDb();
      const tx = db.transaction(BANK_SMS_STORES.SENDERS, "readonly");
      const rows = (await reqPromise(
        tx.objectStore(BANK_SMS_STORES.SENDERS).getAll()
      )) as BankSenderRecord[];
      await txDone(tx);
      return rows.sort((a, b) => a.customDisplayName.localeCompare(b.customDisplayName));
    },

    async upsertSender(sender) {
      const db = await getDb();
      const tx = db.transaction(BANK_SMS_STORES.SENDERS, "readwrite");
      tx.objectStore(BANK_SMS_STORES.SENDERS).put(sender);
      await txDone(tx);
      return sender;
    },

    async deleteSender(id) {
      const db = await getDb();
      const tx = db.transaction(BANK_SMS_STORES.SENDERS, "readwrite");
      tx.objectStore(BANK_SMS_STORES.SENDERS).delete(id);
      await txDone(tx);
    },

    async getAllTransactions() {
      const db = await getDb();
      const tx = db.transaction(BANK_SMS_STORES.TRANSACTIONS, "readonly");
      const rows = (await reqPromise(
        tx.objectStore(BANK_SMS_STORES.TRANSACTIONS).getAll()
      )) as BankTransactionRecord[];
      await txDone(tx);
      return rows.sort((a, b) => b.timestamp - a.timestamp);
    },

    async upsertTransaction(record) {
      const db = await getDb();
      const tx = db.transaction(BANK_SMS_STORES.TRANSACTIONS, "readwrite");
      tx.objectStore(BANK_SMS_STORES.TRANSACTIONS).put(record);
      await txDone(tx);
      return record;
    },

    async deleteTransaction(id) {
      const db = await getDb();
      const tx = db.transaction(BANK_SMS_STORES.TRANSACTIONS, "readwrite");
      tx.objectStore(BANK_SMS_STORES.TRANSACTIONS).delete(id);
      await txDone(tx);
    },

    async clearAllTransactions() {
      const db = await getDb();
      const tx = db.transaction(
        [BANK_SMS_STORES.TRANSACTIONS, BANK_SMS_STORES.FINGERPRINTS],
        "readwrite"
      );
      tx.objectStore(BANK_SMS_STORES.TRANSACTIONS).clear();
      tx.objectStore(BANK_SMS_STORES.FINGERPRINTS).clear();
      await txDone(tx);
    },

    async hasFingerprint(fingerprint) {
      const db = await getDb();
      const tx = db.transaction(BANK_SMS_STORES.FINGERPRINTS, "readonly");
      const row = await reqPromise(
        tx.objectStore(BANK_SMS_STORES.FINGERPRINTS).get(fingerprint)
      );
      await txDone(tx);
      return Boolean(row);
    },

    async markFingerprint(fingerprint, processedAt = Date.now()) {
      const db = await getDb();
      const tx = db.transaction(BANK_SMS_STORES.FINGERPRINTS, "readwrite");
      tx.objectStore(BANK_SMS_STORES.FINGERPRINTS).put({
        fingerprint,
        processedAt,
      });
      await txDone(tx);
    },

    async clearFingerprints() {
      const db = await getDb();
      const tx = db.transaction(BANK_SMS_STORES.FINGERPRINTS, "readwrite");
      tx.objectStore(BANK_SMS_STORES.FINGERPRINTS).clear();
      await txDone(tx);
    },
  };
}

/**
 * Pure in-memory repository used cleanly for headless unit tests or environments without IndexedDB.
 */
export function createInMemoryBankSmsRepository(): BankSmsRepository {
  const senders = new Map<string, BankSenderRecord>();
  const transactions = new Map<string, BankTransactionRecord>();
  const fingerprints = new Map<string, number>();

  return {
    async getAllSenders() {
      return [...senders.values()].sort((a, b) =>
        a.customDisplayName.localeCompare(b.customDisplayName)
      );
    },
    async upsertSender(sender) {
      senders.set(sender.id, { ...sender });
      return sender;
    },
    async deleteSender(id) {
      senders.delete(id);
    },
    async getAllTransactions() {
      return [...transactions.values()].sort((a, b) => b.timestamp - a.timestamp);
    },
    async upsertTransaction(record) {
      transactions.set(record.id, { ...record });
      return record;
    },
    async deleteTransaction(id) {
      transactions.delete(id);
    },
    async clearAllTransactions() {
      transactions.clear();
      fingerprints.clear();
    },
    async hasFingerprint(fingerprint) {
      return fingerprints.has(fingerprint);
    },
    async markFingerprint(fingerprint, processedAt = Date.now()) {
      fingerprints.set(fingerprint, processedAt);
    },
    async clearFingerprints() {
      fingerprints.clear();
    },
  };
}

let sharedRepo: BankSmsRepository | null = null;

export function getBankSmsRepository(): BankSmsRepository {
  if (!sharedRepo) {
    sharedRepo =
      typeof indexedDB !== "undefined"
        ? createIndexedDbBankSmsRepository()
        : createInMemoryBankSmsRepository();
  }
  return sharedRepo;
}
