import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  Edit3,
  Inbox,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import { cn } from "../../../lib/utils";
import { normalizeSenderAddress } from "../parser";
import {
  buildInboxScanFeedback,
  formatSenderLastSeen,
} from "../senderDiscovery";
import {
  BankSenderRecord,
  DiscoveredSmsSender,
  InboxScanResult,
  SmsPermissionStatus,
} from "../types";

interface SenderManagerSectionProps {
  selectedSenders: BankSenderRecord[];
  inboxScan: InboxScanResult;
  readSmsPermission: SmsPermissionStatus;
  isNative: boolean;
  isScanningInbox: boolean;
  onScanInboxSenders: () => void;
  onRequestPermissions: () => void;
  onOpenAppSettings: () => void;
  onAddOrUpdateSender: (input: {
    id?: string;
    address: string;
    customDisplayName: string;
    source: "sms" | "manual";
  }) => Promise<void>;
  onDeleteSender: (id: string) => Promise<void>;
}

export function SenderManagerSection({
  selectedSenders,
  inboxScan,
  readSmsPermission,
  isNative,
  isScanningInbox,
  onScanInboxSenders,
  onRequestPermissions,
  onOpenAppSettings,
  onAddOrUpdateSender,
  onDeleteSender,
}: SenderManagerSectionProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [manualAddress, setManualAddress] = useState("");
  const [manualDisplayName, setManualDisplayName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editAddress, setEditAddress] = useState("");
  const [editDisplayName, setEditDisplayName] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const selectedKeyMap = useMemo(() => {
    const map = new Map<string, BankSenderRecord>();
    for (const s of selectedSenders) {
      map.set(s.normalizedKey, s);
    }
    return map;
  }, [selectedSenders]);

  const filteredSelected = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return selectedSenders;
    return selectedSenders.filter(
      (s) =>
        s.address.toLowerCase().includes(q) ||
        s.customDisplayName.toLowerCase().includes(q)
    );
  }, [searchQuery, selectedSenders]);

  const filteredDiscovered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return inboxScan.senders.filter((item) => {
      if (!q) return true;
      return item.address.toLowerCase().includes(q);
    });
  }, [inboxScan.senders, searchQuery]);

  const scanFeedback = useMemo(
    () => buildInboxScanFeedback(inboxScan, readSmsPermission, isNative),
    [inboxScan, isNative, readSmsPermission]
  );

  const handleAddManual = async () => {
    const addr = manualAddress.trim();
    if (!addr) {
      setFormError("Enter a sender name or phone number.");
      return;
    }
    setFormError(null);
    await onAddOrUpdateSender({
      address: addr,
      customDisplayName: manualDisplayName.trim() || addr,
      source: "manual",
    });
    setManualAddress("");
    setManualDisplayName("");
  };

  const handleStartEdit = (sender: BankSenderRecord) => {
    setEditingId(sender.id);
    setEditAddress(sender.address);
    setEditDisplayName(sender.customDisplayName);
  };

  const handleSaveEdit = async (sender: BankSenderRecord) => {
    const addr = editAddress.trim();
    if (!addr) return;
    await onAddOrUpdateSender({
      id: sender.id,
      address: addr,
      customDisplayName: editDisplayName.trim() || addr,
      source: sender.source,
    });
    setEditingId(null);
  };

  const handleToggleDiscovered = async (item: DiscoveredSmsSender) => {
    const key = normalizeSenderAddress(item.address);
    const existing = selectedKeyMap.get(key);
    if (existing) {
      await onDeleteSender(existing.id);
    } else {
      await onAddOrUpdateSender({
        address: item.address,
        customDisplayName: item.address,
        source: "sms",
      });
    }
  };

  return (
    <div className="space-y-5">
      {/* Discovered Senders from Android Inbox — Always Visible with Status & Refresh */}
      <section className="bg-surface-variant/30 border border-outline/10 p-5 rounded-3xl space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-on-surface">
              Inbox SMS Senders ({filteredDiscovered.length})
            </h3>
            <p className="text-[11px] text-on-surface-variant opacity-75">
              Tap one or more senders from content://sms/inbox to monitor
            </p>
          </div>
          {isNative && (
            <button
              type="button"
              onClick={onScanInboxSenders}
              disabled={isScanningInbox}
              className="min-h-[38px] px-3 py-2 rounded-xl bg-primary/10 text-primary text-xs font-bold flex items-center gap-1.5 active:scale-95 transition-all disabled:opacity-50 shrink-0"
            >
              <RefreshCw
                className={cn("w-3.5 h-3.5", isScanningInbox && "animate-spin")}
              />
              <span>{isScanningInbox ? "Scanning..." : "Refresh SMS"}</span>
            </button>
          )}
        </div>

        {/* Explicit Status Diagnostic Banner */}
        <div
          className={cn(
            "rounded-2xl p-3.5 border flex items-start gap-2.5",
            scanFeedback.tone === "success"
              ? "bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-300"
              : scanFeedback.tone === "warning"
                ? "bg-amber-500/10 border-amber-500/20 text-amber-700 dark:text-amber-300"
                : scanFeedback.tone === "error"
                  ? "bg-red-500/10 border-red-500/20 text-red-700 dark:text-red-300"
                  : "bg-surface border-outline/15 text-on-surface-variant"
          )}
        >
          <div className="mt-0.5 shrink-0">
            {scanFeedback.tone === "success" ? (
              <CheckCircle2 className="w-4 h-4" />
            ) : scanFeedback.tone === "warning" ? (
              <ShieldAlert className="w-4 h-4" />
            ) : scanFeedback.tone === "error" ? (
              <AlertTriangle className="w-4 h-4" />
            ) : (
              <Inbox className="w-4 h-4" />
            )}
          </div>
          <div className="space-y-1 min-w-0 flex-1">
            <p className="text-xs font-bold leading-snug">{scanFeedback.title}</p>
            <p className="text-[11px] opacity-90 leading-relaxed">
              {scanFeedback.description}
            </p>
            {isNative && readSmsPermission !== "granted" && (
              <div className="flex flex-wrap gap-2 pt-1.5">
                <button
                  type="button"
                  onClick={onRequestPermissions}
                  className="px-3 py-1.5 rounded-lg bg-primary text-on-primary text-[11px] font-bold"
                >
                  Grant READ_SMS
                </button>
                {scanFeedback.showSettingsHint && (
                  <button
                    type="button"
                    onClick={onOpenAppSettings}
                    className="px-3 py-1.5 rounded-lg border border-outline/30 text-on-surface text-[11px] font-semibold flex items-center gap-1"
                  >
                    <Settings2 className="w-3 h-3" />
                    <span>Open Settings</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Discovered Inbox Sender Rows */}
        {filteredDiscovered.length > 0 && (
          <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
            {filteredDiscovered.map((item) => {
              const isSelected = selectedKeyMap.has(
                normalizeSenderAddress(item.address)
              );
              return (
                <button
                  key={item.address}
                  type="button"
                  onClick={() => void handleToggleDiscovered(item)}
                  className={cn(
                    "w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl border text-left transition-all",
                    isSelected
                      ? "bg-primary-container/50 border-primary/40"
                      : "bg-surface border-outline/15 hover:bg-surface-variant/40"
                  )}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-on-surface truncate">
                      {item.address}
                    </p>
                    <p className="text-[10px] text-on-surface-variant opacity-75">
                      {item.messageCount} message{item.messageCount === 1 ? "" : "s"} ·{" "}
                      {formatSenderLastSeen(item.lastSeenAt)}
                    </p>
                  </div>
                  <span
                    className={cn(
                      "text-[11px] font-bold px-2.5 py-1 rounded-lg shrink-0",
                      isSelected
                        ? "bg-primary text-on-primary"
                        : "bg-surface-variant text-on-surface-variant"
                    )}
                  >
                    {isSelected ? "Selected" : "Select"}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Search + Selected Senders + Manual Entry Card */}
      <section className="bg-surface-variant/30 border border-outline/10 p-5 rounded-3xl space-y-4">
        <div>
          <h2 className="text-base font-bold text-on-surface">
            Selected Bank Senders ({selectedSenders.length})
          </h2>
          <p className="text-[11px] text-on-surface-variant opacity-75">
            Only SMS messages from these senders are processed
          </p>
        </div>

        {/* Search field */}
        <div className="relative">
          <Search className="w-4 h-4 text-on-surface-variant/60 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by sender name or phone number..."
            className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-surface border border-outline/20 text-xs text-on-surface"
          />
        </div>

        {/* Active selected senders list */}
        {filteredSelected.length > 0 ? (
          <div className="space-y-2">
            {filteredSelected.map((sender) => {
              const isEditing = editingId === sender.id;
              return (
                <div
                  key={sender.id}
                  className="bg-surface border border-outline/15 rounded-2xl p-3.5"
                >
                  {isEditing ? (
                    <div className="space-y-2">
                      <input
                        type="text"
                        value={editDisplayName}
                        onChange={(e) => setEditDisplayName(e.target.value)}
                        placeholder="Custom display name (e.g. Al Rajhi)"
                        className="w-full px-3 py-2 rounded-lg bg-surface-variant/40 border border-outline/20 text-xs text-on-surface"
                      />
                      <input
                        type="text"
                        value={editAddress}
                        onChange={(e) => setEditAddress(e.target.value)}
                        placeholder="SMS sender name or phone number"
                        className="w-full px-3 py-2 rounded-lg bg-surface-variant/40 border border-outline/20 text-xs font-mono text-on-surface"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="px-3 py-1.5 rounded-lg border border-outline/20 text-xs font-semibold flex items-center gap-1"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Cancel</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSaveEdit(sender)}
                          className="px-3 py-1.5 rounded-lg bg-primary text-on-primary text-xs font-bold flex items-center gap-1"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Save</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="p-2 rounded-xl bg-primary/10 text-primary shrink-0">
                          <Building2 className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-on-surface truncate">
                            {sender.customDisplayName}
                          </p>
                          <p className="text-[11px] font-mono text-on-surface-variant truncate">
                            {sender.address}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleStartEdit(sender)}
                          aria-label={`Edit ${sender.customDisplayName}`}
                          className="p-2 rounded-lg text-on-surface-variant hover:text-primary"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void onDeleteSender(sender.id)}
                          aria-label={`Delete ${sender.customDisplayName}`}
                          className="p-2 rounded-lg text-on-surface-variant hover:text-red-500"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="bg-surface/60 border border-dashed border-outline/20 rounded-2xl p-4 text-center">
            <p className="text-xs font-semibold text-on-surface opacity-70">
              No bank senders selected yet
            </p>
            <p className="text-[11px] text-on-surface-variant opacity-60 mt-0.5">
              Tap any discovered sender above or add one manually below.
            </p>
          </div>
        )}

        {/* Manual Sender Entry Form */}
        <div className="bg-surface border border-outline/10 rounded-2xl p-4 space-y-2.5">
          <p className="text-xs font-bold text-on-surface">
            Add Sender Manually (Name or Phone Number)
          </p>
          <input
            type="text"
            value={manualAddress}
            onChange={(e) => setManualAddress(e.target.value)}
            placeholder="SMS Sender ID or phone (e.g. ALRAJHI, bKash, +966501234567)"
            className="w-full px-3 py-2 rounded-xl bg-surface-variant/30 border border-outline/20 text-xs text-on-surface"
          />
          <input
            type="text"
            value={manualDisplayName}
            onChange={(e) => setManualDisplayName(e.target.value)}
            placeholder="Custom display name (optional, e.g. Al Rajhi Bank)"
            className="w-full px-3 py-2 rounded-xl bg-surface-variant/30 border border-outline/20 text-xs text-on-surface"
          />
          {formError && (
            <p className="text-[11px] text-red-500 font-medium">{formError}</p>
          )}
          <button
            type="button"
            onClick={() => void handleAddManual()}
            className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-primary text-on-primary text-xs font-bold flex items-center justify-center gap-1.5 active:scale-95 transition-all"
          >
            <Plus className="w-4 h-4" />
            <span>Add Bank Sender</span>
          </button>
        </div>
      </section>
    </div>
  );
}
