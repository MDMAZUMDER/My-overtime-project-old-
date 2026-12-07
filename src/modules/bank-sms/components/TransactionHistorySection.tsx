import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpDown,
  ArrowUpRight,
  Check,
  Copy,
  CreditCard,
  Search,
} from "lucide-react";
import { cn } from "../../../lib/utils";
import { deriveDetectedSenders, filterTransactionsByCriteria } from "../stats";
import { BankTransactionRecord } from "../types";

interface TransactionHistorySectionProps {
  transactions: BankTransactionRecord[];
  copiedTxRecordId: string | null;
  emptyStatusTitle?: string;
  emptyStatusDescription?: string;
  onCopyTxId: (tx: BankTransactionRecord) => void;
  onSelectTransaction: (tx: BankTransactionRecord) => void;
}

export function TransactionHistorySection({
  transactions,
  copiedTxRecordId,
  emptyStatusTitle,
  emptyStatusDescription,
  onCopyTxId,
  onSelectTransaction,
}: TransactionHistorySectionProps) {
  const [direction, setDirection] = useState<
    "all" | "received" | "sent" | "payment" | "review"
  >("all");
  const [senderId, setSenderId] = useState<string>("all");
  const [startDate, setStartDate] = useState<string>("");
  const [endDate, setEndDate] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [sortOrder, setSortOrder] = useState<"newest" | "oldest">("newest");

  const detectedSenders = useMemo(
    () => deriveDetectedSenders(transactions),
    [transactions]
  );

  const reviewCount = useMemo(
    () =>
      transactions.filter((t) => t.needsReview || t.confidence === "medium")
        .length,
    [transactions]
  );

  const filtered = useMemo(
    () =>
      filterTransactionsByCriteria(transactions, {
        direction,
        senderId,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        searchQuery,
        sortOrder,
      }),
    [transactions, direction, senderId, startDate, endDate, searchQuery, sortOrder]
  );

  return (
    <section className="space-y-4">
      {/* Direction Segmented Filter + Review Tab + Sort */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center bg-surface-variant/50 p-1 rounded-xl gap-1 overflow-x-auto">
          {(["all", "received", "sent", "payment", "review"] as const).map(
            (tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setDirection(tab)}
                className={cn(
                  "px-2.5 py-1.5 rounded-lg text-xs font-bold capitalize whitespace-nowrap transition-colors",
                  direction === tab
                    ? "bg-surface text-on-surface shadow-sm"
                    : "text-on-surface-variant"
                )}
              >
                {tab === "all"
                  ? "All"
                  : tab === "payment"
                    ? "Payments"
                    : tab === "review"
                      ? `Review (${reviewCount})`
                      : tab}
              </button>
            )
          )}
        </div>

        <button
          type="button"
          onClick={() =>
            setSortOrder((prev) => (prev === "newest" ? "oldest" : "newest"))
          }
          className="px-3 py-2 rounded-xl bg-surface-variant/40 border border-outline/15 text-xs font-bold text-on-surface flex items-center gap-1.5 shrink-0"
        >
          <ArrowUpDown className="w-3.5 h-3.5" />
          <span>{sortOrder === "newest" ? "Newest" : "Oldest"}</span>
        </button>
      </div>

      {/* Search & Auto-Detected Bank / Date Filters */}
      <div className="bg-surface-variant/30 border border-outline/10 p-3.5 rounded-2xl space-y-2.5">
        <div className="relative">
          <Search className="w-4 h-4 text-on-surface-variant/60 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by transaction name, bank, account, or TrxID..."
            className="w-full pl-9 pr-3 py-2 rounded-xl bg-surface border border-outline/20 text-xs text-on-surface"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <select
            value={senderId}
            onChange={(e) => setSenderId(e.target.value)}
            aria-label="Filter transactions by detected bank"
            className="px-3 py-2 rounded-xl bg-surface border border-outline/20 text-xs text-on-surface"
          >
            <option value="all">All Detected Banks ({detectedSenders.length})</option>
            {detectedSenders.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>

          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            aria-label="Filter start date"
            className="px-3 py-2 rounded-xl bg-surface border border-outline/20 text-xs text-on-surface"
          />

          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            aria-label="Filter end date"
            className="px-3 py-2 rounded-xl bg-surface border border-outline/20 text-xs text-on-surface"
          />
        </div>
      </div>

      {/* Transaction Cards */}
      {filtered.length > 0 ? (
        <div className="space-y-3">
          {filtered.map((tx) => {
            const isReceived = tx.type === "received";
            const isOutgoing = tx.type === "sent" || tx.type === "payment";
            const amountText =
              tx.amount !== null
                ? `${isReceived ? "+" : isOutgoing ? "-" : ""}${tx.amount.toFixed(2)}${tx.currency ? ` ${tx.currency}` : ""}`
                : tx.availableBalance !== null
                  ? `Bal: ${tx.availableBalance.toFixed(2)}${tx.balanceCurrency ? ` ${tx.balanceCurrency}` : ""}`
                  : "Amount missing";

            return (
              <div
                key={tx.id}
                onClick={() => onSelectTransaction(tx)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectTransaction(tx);
                  }
                }}
                className="bg-surface-variant/30 border border-outline/10 p-4 rounded-2xl space-y-2.5 hover:bg-surface-variant/50 transition-all cursor-pointer"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={cn(
                        "p-2 rounded-xl shrink-0 mt-0.5",
                        isReceived
                          ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                          : isOutgoing
                            ? "bg-red-500/15 text-red-600 dark:text-red-400"
                            : "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                      )}
                    >
                      {isReceived ? (
                        <ArrowDownLeft className="w-4 h-4" />
                      ) : tx.type === "payment" ? (
                        <CreditCard className="w-4 h-4" />
                      ) : (
                        <ArrowUpRight className="w-4 h-4" />
                      )}
                    </div>

                    <div className="min-w-0 space-y-0.5">
                      <p className="text-sm font-bold text-on-surface truncate">
                        {tx.transactionName || tx.senderName}
                      </p>
                      <p className="text-[11px] text-on-surface-variant truncate">
                        {tx.senderName}
                        {tx.maskedAccount ? ` · ${tx.maskedAccount}` : ""}
                      </p>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <p
                      className={cn(
                        "text-sm font-extrabold tabular-nums",
                        isReceived
                          ? "text-emerald-600 dark:text-emerald-400"
                          : isOutgoing
                            ? "text-red-600 dark:text-red-400"
                            : "text-on-surface"
                      )}
                    >
                      {amountText}
                    </p>
                    <span className="text-[10px] font-bold uppercase text-on-surface-variant opacity-75">
                      {tx.type === "unknown" ? "Review" : tx.type}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-outline/10 text-[11px] text-on-surface-variant">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="tabular-nums">
                      {[tx.dateISO, tx.time24].filter(Boolean).join(" ") ||
                        "Date unknown"}
                    </span>
                    {tx.transactionId && (
                      <span className="font-mono text-on-surface font-semibold truncate max-w-[160px]">
                        #{tx.transactionId}
                      </span>
                    )}
                    {(tx.needsReview || tx.confidence === "medium") && (
                      <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 font-bold">
                        <AlertTriangle className="w-3 h-3" />
                        <span>Review</span>
                      </span>
                    )}
                  </div>

                  {tx.transactionId && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onCopyTxId(tx);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-primary/10 text-primary font-bold flex items-center gap-1 active:scale-95 transition-all"
                    >
                      {copiedTxRecordId === tx.id ? (
                        <>
                          <Check className="w-3 h-3" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Copy ID</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="bg-surface-variant/20 border border-dashed border-outline/25 rounded-3xl p-8 text-center space-y-1">
          <p className="text-sm font-bold text-on-surface opacity-75">
            {transactions.length === 0
              ? emptyStatusTitle || "No banking SMS detected yet"
              : "No matching transactions for current filters"}
          </p>
          <p className="text-xs text-on-surface-variant opacity-65">
            {transactions.length === 0
              ? emptyStatusDescription ||
                "Banking and financial SMS in your Inbox will appear here automatically once READ_SMS is granted, or paste a message in the Local Analyzer."
              : "Try clearing search, date, or direction filters."}
          </p>
        </div>
      )}
    </section>
  );
}
