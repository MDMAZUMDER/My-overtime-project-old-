import { useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  Edit3,
  Trash2,
  X,
} from "lucide-react";
import { BankTransactionRecord, TransactionDirection } from "../types";

interface TransactionDetailModalProps {
  transaction: BankTransactionRecord;
  onClose: () => void;
  onCopyTxId: (tx: BankTransactionRecord) => void;
  onSaveEdit: (updated: BankTransactionRecord) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

export function TransactionDetailModal({
  transaction,
  onClose,
  onCopyTxId,
  onSaveEdit,
  onDelete,
}: TransactionDetailModalProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [transactionName, setTransactionName] = useState(transaction.transactionName);
  const [senderName, setSenderName] = useState(transaction.senderName);
  const [transactionId, setTransactionId] = useState(transaction.transactionId);
  const [amountStr, setAmountStr] = useState(
    transaction.amount !== null ? String(transaction.amount) : ""
  );
  const [currency, setCurrency] = useState(transaction.currency);
  const [type, setType] = useState<TransactionDirection>(transaction.type);
  const [dateISO, setDateISO] = useState(transaction.dateISO);
  const [time24, setTime24] = useState(transaction.time24);
  const [maskedAccount, setMaskedAccount] = useState(transaction.maskedAccount);
  const [balanceStr, setBalanceStr] = useState(
    transaction.availableBalance !== null ? String(transaction.availableBalance) : ""
  );
  const [description, setDescription] = useState(transaction.description);

  const handleSave = async () => {
    const parsedAmount = amountStr.trim() ? Number(amountStr.trim()) : null;
    const parsedBalance = balanceStr.trim() ? Number(balanceStr.trim()) : null;
    const digitsOnlyAccount = maskedAccount.replace(/\D/g, "");
    const safeMaskedAccount =
      digitsOnlyAccount.length >= 3
        ? `****${digitsOnlyAccount.slice(-4)}`
        : maskedAccount.trim();

    const safeAmount =
      parsedAmount !== null && Number.isFinite(parsedAmount) && parsedAmount >= 0
        ? Math.round(parsedAmount * 100) / 100
        : null;
    const safeBalance =
      parsedBalance !== null && Number.isFinite(parsedBalance) && parsedBalance >= 0
        ? Math.round(parsedBalance * 100) / 100
        : null;

    const cleanCurrency = currency.trim().toUpperCase();
    const nextUncertain: string[] = [];
    if (safeAmount === null) nextUncertain.push("amount");
    if (safeAmount !== null && !cleanCurrency) nextUncertain.push("currency");
    if (type === "unknown") nextUncertain.push("type");

    const updatedTimestamp =
      dateISO.trim()
        ? new Date(`${dateISO.trim()}T${time24.trim() || "00:00"}:00`).getTime() ||
          transaction.timestamp
        : transaction.timestamp;

    await onSaveEdit({
      ...transaction,
      senderName: senderName.trim() || transaction.senderAddress,
      transactionName: transactionName.trim(),
      transactionId: transactionId.trim(),
      amount: safeAmount,
      currency: cleanCurrency,
      type,
      dateISO: dateISO.trim(),
      time24: time24.trim(),
      timestamp: updatedTimestamp,
      maskedAccount: safeMaskedAccount,
      availableBalance: safeBalance,
      balanceCurrency: safeBalance !== null ? cleanCurrency || transaction.balanceCurrency : "",
      description: description.trim(),
      confidence: "high",
      needsReview: nextUncertain.length > 0,
      uncertainFields: nextUncertain,
      updatedAt: Date.now(),
    });
    setIsEditing(false);
  };

  const formattedAmount =
    transaction.amount !== null
      ? `${transaction.type === "received" ? "+" : transaction.type === "sent" || transaction.type === "payment" ? "-" : ""}${transaction.amount.toFixed(2)}${transaction.currency ? ` ${transaction.currency}` : ""}`
      : "Not specified";

  return (
    <div className="fixed inset-0 z-[240] bg-black/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-3">
      <div className="w-full max-w-lg max-h-[88vh] overflow-y-auto bg-surface border border-outline/15 rounded-3xl p-5 shadow-2xl space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold text-on-surface">
              {isEditing ? "Edit Transaction" : "Transaction Details"}
            </h3>
            <p className="text-xs text-on-surface-variant">
              {transaction.senderName} ({transaction.senderAddress})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close transaction details"
            className="p-2 rounded-full hover:bg-surface-variant/40 text-on-surface-variant"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {transaction.needsReview && !isEditing && (
          <div className="flex items-start gap-2.5 bg-amber-500/10 border border-amber-500/20 p-3 rounded-2xl text-xs text-amber-700 dark:text-amber-300">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Needs Manual Review</p>
              <p className="opacity-85">
                Uncertain or missing fields: {transaction.uncertainFields.join(", ")}
              </p>
            </div>
          </div>
        )}

        {isEditing ? (
          <div className="space-y-3 text-xs">
            <div>
              <label className="block font-semibold text-on-surface-variant mb-1">
                Transaction / Person Name (Optional)
              </label>
              <input
                type="text"
                value={transactionName}
                onChange={(e) => setTransactionName(e.target.value)}
                placeholder="Leave blank if none"
                className="w-full px-3 py-2 rounded-xl bg-surface-variant/30 border border-outline/20 text-on-surface"
              />
            </div>

            <div>
              <label className="block font-semibold text-on-surface-variant mb-1">
                Bank / Sender Display Name
              </label>
              <input
                type="text"
                value={senderName}
                onChange={(e) => setSenderName(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-surface-variant/30 border border-outline/20 text-on-surface"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-semibold text-on-surface-variant mb-1">
                  Transaction Type
                </label>
                <select
                  value={type}
                  onChange={(e) => setType(e.target.value as TransactionDirection)}
                  className="w-full px-3 py-2 rounded-xl bg-surface-variant/30 border border-outline/20 text-on-surface"
                >
                  <option value="received">Received</option>
                  <option value="sent">Sent</option>
                  <option value="payment">Payment</option>
                  <option value="unknown">Uncertain</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-on-surface-variant mb-1">
                  Currency
                </label>
                <input
                  type="text"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  placeholder="SAR, BDT, USD..."
                  className="w-full px-3 py-2 rounded-xl bg-surface-variant/30 border border-outline/20 text-on-surface uppercase"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-semibold text-on-surface-variant mb-1">
                  Amount
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={amountStr}
                  onChange={(e) => setAmountStr(e.target.value)}
                  placeholder="0.00"
                  className="w-full px-3 py-2 rounded-xl bg-surface-variant/30 border border-outline/20 text-on-surface"
                />
              </div>
              <div>
                <label className="block font-semibold text-on-surface-variant mb-1">
                  Available Balance
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={balanceStr}
                  onChange={(e) => setBalanceStr(e.target.value)}
                  placeholder="Optional"
                  className="w-full px-3 py-2 rounded-xl bg-surface-variant/30 border border-outline/20 text-on-surface"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-semibold text-on-surface-variant mb-1">
                  Date
                </label>
                <input
                  type="date"
                  value={dateISO}
                  onChange={(e) => setDateISO(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-surface-variant/30 border border-outline/20 text-on-surface"
                />
              </div>
              <div>
                <label className="block font-semibold text-on-surface-variant mb-1">
                  Time
                </label>
                <input
                  type="time"
                  value={time24}
                  onChange={(e) => setTime24(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-surface-variant/30 border border-outline/20 text-on-surface"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-semibold text-on-surface-variant mb-1">
                  Transaction ID
                </label>
                <input
                  type="text"
                  value={transactionId}
                  onChange={(e) => setTransactionId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-surface-variant/30 border border-outline/20 font-mono text-on-surface"
                />
              </div>
              <div>
                <label className="block font-semibold text-on-surface-variant mb-1">
                  Account (Last 4 digits)
                </label>
                <input
                  type="text"
                  value={maskedAccount}
                  onChange={(e) => setMaskedAccount(e.target.value)}
                  placeholder="****1234"
                  className="w-full px-3 py-2 rounded-xl bg-surface-variant/30 border border-outline/20 font-mono text-on-surface"
                />
              </div>
            </div>

            <div>
              <label className="block font-semibold text-on-surface-variant mb-1">
                Description
              </label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-surface-variant/30 border border-outline/20 text-on-surface"
              />
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsEditing(false)}
                className="flex-1 min-h-[44px] rounded-xl border border-outline/30 font-semibold text-on-surface"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleSave()}
                className="flex-1 min-h-[44px] rounded-xl bg-primary text-on-primary font-bold flex items-center justify-center gap-1.5"
              >
                <Check className="w-4 h-4" />
                <span>Save Changes</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3 text-xs">
            <div className="bg-surface-variant/30 rounded-2xl p-4 space-y-2.5">
              <DetailRow label="Amount" value={formattedAmount} bold />
              <DetailRow label="Direction" value={transaction.type.toUpperCase()} />
              <DetailRow
                label="Transaction Name"
                value={transaction.transactionName || "—"}
              />
              <DetailRow label="Bank / Sender" value={transaction.senderName} />
              <DetailRow
                label="Transaction ID"
                value={transaction.transactionId || "—"}
                mono
              />
              <DetailRow
                label="Date & Time"
                value={
                  [transaction.dateISO, transaction.time24]
                    .filter(Boolean)
                    .join(" · ") || "—"
                }
              />
              <DetailRow
                label="Account (Masked)"
                value={transaction.maskedAccount || "—"}
                mono
              />
              <DetailRow
                label="Available Balance"
                value={
                  transaction.availableBalance !== null
                    ? `${transaction.availableBalance.toFixed(2)}${transaction.balanceCurrency ? ` ${transaction.balanceCurrency}` : ""}`
                    : "—"
                }
              />
              {transaction.description && (
                <div className="pt-2 border-t border-outline/10">
                  <p className="text-[11px] text-on-surface-variant mb-0.5">
                    Details
                  </p>
                  <p className="text-on-surface leading-relaxed break-words">
                    {transaction.description}
                  </p>
                </div>
              )}
            </div>

            {confirmDelete ? (
              <div className="bg-red-500/10 border border-red-500/20 rounded-2xl p-3.5 space-y-2.5">
                <p className="font-bold text-red-600 dark:text-red-400">
                  Delete this transaction permanently from local history?
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="flex-1 min-h-[40px] rounded-xl border border-outline/30 font-semibold text-on-surface"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => void onDelete(transaction.id)}
                    className="flex-1 min-h-[40px] rounded-xl bg-red-600 text-white font-bold"
                  >
                    Confirm Delete
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2 pt-1">
                {transaction.transactionId && (
                  <button
                    type="button"
                    onClick={() => onCopyTxId(transaction)}
                    className="flex-1 min-h-[44px] px-3 rounded-xl bg-primary/10 text-primary font-bold flex items-center justify-center gap-1.5"
                  >
                    <Copy className="w-4 h-4" />
                    <span>Copy ID</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsEditing(true)}
                  className="flex-1 min-h-[44px] px-3 rounded-xl border border-outline/30 text-on-surface font-bold flex items-center justify-center gap-1.5"
                >
                  <Edit3 className="w-4 h-4" />
                  <span>Edit</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  aria-label="Delete transaction"
                  className="min-h-[44px] px-3.5 rounded-xl border border-red-500/30 text-red-500 font-bold flex items-center justify-center"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function DetailRow({
  label,
  value,
  mono,
  bold,
}: {
  label: string;
  value: string;
  mono?: boolean;
  bold?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-on-surface-variant shrink-0">{label}</span>
      <span
        className={`text-right text-on-surface break-all ${mono ? "font-mono" : ""} ${bold ? "text-base font-extrabold" : "font-semibold"}`}
      >
        {value}
      </span>
    </div>
  );
}
