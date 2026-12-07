import { useMemo, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, BarChart3, Scale } from "lucide-react";
import { calculateBankSmsStatistics, deriveDetectedSenders } from "../stats";
import { BankTransactionRecord } from "../types";

interface BankSmsStatsSectionProps {
  transactions: BankTransactionRecord[];
}

export function BankSmsStatsSection({
  transactions,
}: BankSmsStatsSectionProps) {
  const [senderId, setSenderId] = useState<string>("all");
  const [startDate, setStartDate] = useState<string>("");
  const [endDate, setEndDate] = useState<string>("");

  const detectedSenders = useMemo(
    () => deriveDetectedSenders(transactions),
    [transactions]
  );

  const stats = useMemo(
    () =>
      calculateBankSmsStatistics(transactions, {
        senderId,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
      }),
    [transactions, senderId, startDate, endDate]
  );

  return (
    <section className="bg-surface-variant/30 border border-outline/10 p-5 rounded-3xl space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="p-2 bg-primary/10 rounded-xl text-primary">
            <BarChart3 className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-on-surface">
              Local Statistics
            </h2>
            <p className="text-[11px] text-on-surface-variant opacity-75">
              Totals separated strictly by currency ({stats.totalCount} txns)
            </p>
          </div>
        </div>
        {(senderId !== "all" || startDate || endDate) && (
          <button
            type="button"
            onClick={() => {
              setSenderId("all");
              setStartDate("");
              setEndDate("");
            }}
            className="text-[11px] font-bold text-primary hover:underline"
          >
            Reset Filters
          </button>
        )}
      </div>

      {/* Filters for statistics */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <select
          value={senderId}
          onChange={(e) => setSenderId(e.target.value)}
          aria-label="Filter statistics by detected bank"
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
          aria-label="Statistics start date"
          className="px-3 py-2 rounded-xl bg-surface border border-outline/20 text-xs text-on-surface"
        />

        <input
          type="date"
          value={endDate}
          onChange={(e) => setEndDate(e.target.value)}
          aria-label="Statistics end date"
          className="px-3 py-2 rounded-xl bg-surface border border-outline/20 text-xs text-on-surface"
        />
      </div>

      {/* Currency-isolated statistic cards */}
      {stats.byCurrency.length > 0 ? (
        <div className="space-y-3">
          {stats.byCurrency.map((row) => (
            <div
              key={row.currency}
              className="bg-surface border border-outline/15 rounded-2xl p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold uppercase tracking-wider text-primary">
                  {row.currency}
                </span>
                <span className="text-[11px] text-on-surface-variant font-medium">
                  {row.transactionCount} transaction
                  {row.transactionCount === 1 ? "" : "s"}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="bg-emerald-500/10 rounded-xl p-2.5 space-y-0.5">
                  <div className="flex items-center gap-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                    <ArrowDownLeft className="w-3 h-3" />
                    <span>Received</span>
                  </div>
                  <p className="text-sm font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
                    +
                    {row.totalReceived.toLocaleString(undefined, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </p>
                </div>

                <div className="bg-red-500/10 rounded-xl p-2.5 space-y-0.5">
                  <div className="flex items-center gap-1 text-[10px] font-semibold text-red-700 dark:text-red-400">
                    <ArrowUpRight className="w-3 h-3" />
                    <span>Sent / Pay</span>
                  </div>
                  <p className="text-sm font-bold text-red-700 dark:text-red-300 tabular-nums">
                    -
                    {row.totalSent.toLocaleString(undefined, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </p>
                </div>

                <div className="bg-surface-variant/40 rounded-xl p-2.5 space-y-0.5">
                  <div className="flex items-center gap-1 text-[10px] font-semibold text-on-surface-variant">
                    <Scale className="w-3 h-3" />
                    <span>Net</span>
                  </div>
                  <p className="text-sm font-bold text-on-surface tabular-nums">
                    {row.netAmount >= 0 ? "+" : ""}
                    {row.netAmount.toLocaleString(undefined, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </p>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="bg-surface/60 border border-dashed border-outline/20 rounded-2xl p-5 text-center">
          <p className="text-xs font-semibold text-on-surface opacity-70">
            No banking transactions available for statistics yet
          </p>
        </div>
      )}
    </section>
  );
}
