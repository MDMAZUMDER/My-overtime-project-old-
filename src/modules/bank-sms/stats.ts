import { BankSmsStatistics, BankTransactionRecord, CurrencyStatsRow } from "./types";

export interface StatsFilterOptions {
  startDate?: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD
  senderId?: string;
}

export interface AutoDetectedSenderOption {
  id: string;
  label: string;
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function deriveDetectedSenders(
  transactions: BankTransactionRecord[]
): AutoDetectedSenderOption[] {
  const map = new Map<string, string>();
  for (const tx of transactions) {
    const id = tx.senderId || tx.senderAddress;
    const label = tx.senderName || tx.senderAddress || "Bank";
    if (id && !map.has(id)) {
      map.set(id, label);
    }
  }
  return Array.from(map.entries())
    .map(([id, label]) => ({ id, label }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export function filterTransactionsByCriteria(
  transactions: BankTransactionRecord[],
  options: {
    direction?: "all" | "received" | "sent" | "payment" | "review";
    senderId?: string;
    startDate?: string;
    endDate?: string;
    searchQuery?: string;
    sortOrder?: "newest" | "oldest";
  }
): BankTransactionRecord[] {
  const query = (options.searchQuery || "").trim().toLowerCase();

  const filtered = transactions.filter((tx) => {
    if (options.direction && options.direction !== "all") {
      if (options.direction === "review") {
        if (!tx.needsReview && tx.confidence !== "medium") return false;
      } else if (options.direction === "sent") {
        if (tx.type !== "sent") return false;
      } else if (tx.type !== options.direction) {
        return false;
      }
    }

    if (options.senderId && options.senderId !== "all") {
      if (tx.senderId !== options.senderId) return false;
    }

    if (options.startDate && tx.dateISO && tx.dateISO < options.startDate) {
      return false;
    }

    if (options.endDate && tx.dateISO && tx.dateISO > options.endDate) {
      return false;
    }

    if (query) {
      const hay = [
        tx.transactionName,
        tx.senderName,
        tx.senderAddress,
        tx.transactionId,
        tx.maskedAccount,
        tx.description,
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(query)) return false;
    }

    return true;
  });

  const direction = options.sortOrder === "oldest" ? 1 : -1;
  return [...filtered].sort((a, b) => (a.timestamp - b.timestamp) * direction);
}

/**
 * Calculates local Bank SMS statistics grouped strictly per currency.
 * Never mixes different currencies into a single combined monetary sum.
 */
export function calculateBankSmsStatistics(
  transactions: BankTransactionRecord[],
  filter: StatsFilterOptions = {}
): BankSmsStatistics {
  const filtered = filterTransactionsByCriteria(transactions, {
    senderId: filter.senderId,
    startDate: filter.startDate,
    endDate: filter.endDate,
  });

  const currencyMap = new Map<string, CurrencyStatsRow>();
  let reviewedNeededCount = 0;

  for (const tx of filtered) {
    if (tx.needsReview) reviewedNeededCount += 1;

    const currencyKey = (tx.currency || "").trim().toUpperCase() || "Unspecified";
    let row = currencyMap.get(currencyKey);
    if (!row) {
      row = {
        currency: currencyKey,
        transactionCount: 0,
        receivedCount: 0,
        sentCount: 0,
        totalReceived: 0,
        totalSent: 0,
        netAmount: 0,
      };
      currencyMap.set(currencyKey, row);
    }

    row.transactionCount += 1;

    const amt = typeof tx.amount === "number" && Number.isFinite(tx.amount) ? tx.amount : 0;
    if (tx.type === "received") {
      row.receivedCount += 1;
      row.totalReceived = roundMoney(row.totalReceived + amt);
    } else if (tx.type === "sent" || tx.type === "payment") {
      row.sentCount += 1;
      row.totalSent = roundMoney(row.totalSent + amt);
    }
    row.netAmount = roundMoney(row.totalReceived - row.totalSent);
  }

  return {
    totalCount: filtered.length,
    reviewedNeededCount,
    byCurrency: [...currencyMap.values()].sort((a, b) =>
      a.currency.localeCompare(b.currency)
    ),
  };
}
