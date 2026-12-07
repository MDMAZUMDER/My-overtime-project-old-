import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Capacitor, PluginListenerHandle } from "@capacitor/core";
import {
  ArrowLeft,
  BarChart3,
  Building2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  KeyRound,
  Plus,
  ReceiptText,
  RotateCcw,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { cn } from "../../lib/utils";
import { copyTextToDeviceClipboard } from "./clipboard";
import { BankSmsStatsSection } from "./components/BankSmsStatsSection";
import { OtpDetectorSection } from "./components/OtpDetectorSection";
import { SenderManagerSection } from "./components/SenderManagerSection";
import { TransactionDetailModal } from "./components/TransactionDetailModal";
import { TransactionHistorySection } from "./components/TransactionHistorySection";
import { getBankSmsRepository } from "./database";
import {
  fetchInboxSendersResult,
  getBankSmsNativePlugin,
  getSmsPermissionsBundle,
  openDeviceAppSettings,
  requestSmsPermissionsBundle,
} from "./nativeBridge";
import { normalizeSenderAddress, SmsDeduplicator } from "./parser";
import {
  cloneDefaultPatterns,
  loadSavedTxPatterns,
  saveTxPatterns,
  validateCustomPattern,
} from "./patterns";
import { importHistoricalBankSmsBatch, processBankSmsMessage } from "./processor";
import {
  BankSenderRecord,
  BankSmsMessage,
  BankTransactionRecord,
  DetectedOtp,
  HistoricalImportSummary,
  InboxScanResult,
  SmsPatternRule,
  SmsPermissionsBundle,
} from "./types";

type BankSmsTab = "transactions" | "senders" | "stats" | "otp_rules";

function formatShortTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return "";
  }
}

export default function BankSmsScreen() {
  const navigate = useNavigate();
  const isNative = Capacitor.isNativePlatform();
  const repo = getBankSmsRepository();

  const [activeTab, setActiveTab] = useState<BankSmsTab>("transactions");
  const [permissions, setPermissions] = useState<SmsPermissionsBundle>({
    receiveSms: isNative ? "prompt" : "web-unsupported",
    readSms: isNative ? "prompt" : "web-unsupported",
    listening: false,
  });
  const [permissionNotice, setPermissionNotice] = useState<string | null>(null);

  // Persisted isolated state (via dedicated overime_bank_sms_db)
  const [selectedSenders, setSelectedSenders] = useState<BankSenderRecord[]>([]);
  const [transactions, setTransactions] = useState<BankTransactionRecord[]>([]);
  const [inboxScan, setInboxScan] = useState<InboxScanResult>(() => ({
    status: isNative ? "idle" : "web_unsupported",
    totalRecords: 0,
    missingAddressCount: 0,
    senders: [],
  }));
  const [isScanningInbox, setIsScanningInbox] = useState(false);
  const [isImportingHistory, setIsImportingHistory] = useState(false);
  const [importSummary, setImportSummary] = useState<HistoricalImportSummary | null>(null);

  // Ephemeral in-memory UI state (OTPs NEVER stored on disk)
  const [latestIncomingTx, setLatestIncomingTx] = useState<BankTransactionRecord | null>(
    null
  );
  const [latestOtp, setLatestOtp] = useState<DetectedOtp | null>(null);
  const [selectedTxModal, setSelectedTxModal] = useState<BankTransactionRecord | null>(null);
  const [copiedTxRecordId, setCopiedTxRecordId] = useState<string | null>(null);

  // Configurable Transaction ID parsing patterns
  const [patterns, setPatterns] = useState<SmsPatternRule[]>(() => loadSavedTxPatterns());
  const [showPatternsPanel, setShowPatternsPanel] = useState(false);
  const [newRuleLabel, setNewRuleLabel] = useState("");
  const [newRuleRegex, setNewRuleRegex] = useState("");
  const [newRuleError, setNewRuleError] = useState<string | null>(null);

  // Compliant offline local SMS analyzer / simulator (never transmits anything)
  const [showLocalInput, setShowLocalInput] = useState(false);
  const [localSender, setLocalSender] = useState("ALRAJHI");
  const [localBody, setLocalBody] = useState(
    "Transfer of SAR 450.00 to Ahmed successful. TrxID: ARB982734165. Card **4321. Available Balance: SAR 3,120.00."
  );
  const [localStatus, setLocalStatus] = useState<string | null>(null);

  const deduplicatorRef = useRef<SmsDeduplicator>(new SmsDeduplicator(250));
  const sendersRef = useRef<BankSenderRecord[]>(selectedSenders);
  const patternsRef = useRef<SmsPatternRule[]>(patterns);
  const permissionsRef = useRef<SmsPermissionsBundle>(permissions);

  useEffect(() => {
    sendersRef.current = selectedSenders;
  }, [selectedSenders]);

  useEffect(() => {
    patternsRef.current = patterns;
  }, [patterns]);

  useEffect(() => {
    permissionsRef.current = permissions;
  }, [permissions]);

  // Clear temporary in-memory OTP when leaving the Bank SMS screen
  useEffect(() => {
    const dedup = deduplicatorRef.current;
    return () => {
      dedup.clear();
    };
  }, []);

  const refreshLocalDb = useCallback(async () => {
    const [loadedSenders, loadedTxs] = await Promise.all([
      repo.getAllSenders(),
      repo.getAllTransactions(),
    ]);
    setSelectedSenders(loadedSenders);
    setTransactions(loadedTxs);
  }, [repo]);

  useEffect(() => {
    void refreshLocalDb();
  }, [refreshLocalDb]);

  const handleIncomingSms = useCallback(
    async (
      msg: BankSmsMessage,
      source: "incoming" | "manual_local" = "incoming",
      overrideGranted?: boolean
    ) => {
      const canProcess =
        typeof overrideGranted === "boolean"
          ? overrideGranted
          : permissionsRef.current.receiveSms === "granted";

      const outcome = await processBankSmsMessage({
        message: msg,
        selectedSenders: sendersRef.current,
        patterns: patternsRef.current,
        deduplicator: deduplicatorRef.current,
        repository: repo,
        permissionGranted: canProcess,
        source,
        autoCopyTransactionId: true,
        copyToClipboard: copyTextToDeviceClipboard,
      });

      if (outcome.transaction) {
        setLatestIncomingTx(outcome.transaction);
        const updatedTxs = await repo.getAllTransactions();
        setTransactions(updatedTxs);
      }

      if (outcome.otp) {
        // Strictly in-memory only; never persisted and never auto-copied
        setLatestOtp(outcome.otp);
      }

      return outcome;
    },
    [repo]
  );

  const handleScanInboxSenders = useCallback(
    async (knownReadGranted?: boolean) => {
      if (!isNative) {
        setInboxScan({
          status: "web_unsupported",
          totalRecords: 0,
          missingAddressCount: 0,
          senders: [],
        });
        return;
      }

      setIsScanningInbox(true);
      setInboxScan((prev) => ({
        ...prev,
        status: "loading",
      }));

      try {
        let canRead = knownReadGranted;
        if (typeof canRead !== "boolean") {
          const livePerms = await getSmsPermissionsBundle();
          setPermissions(livePerms);
          canRead = livePerms.readSms === "granted";
        }

        if (!canRead) {
          setInboxScan({
            status: "permission_denied",
            totalRecords: 0,
            missingAddressCount: 0,
            senders: [],
          });
          return;
        }

        const result = await fetchInboxSendersResult(1000);
        setInboxScan(result);
      } catch {
        setInboxScan({
          status: "query_failed",
          totalRecords: 0,
          missingAddressCount: 0,
          senders: [],
        });
      } finally {
        setIsScanningInbox(false);
      }
    },
    [isNative]
  );

  // Sync live Android permissions, subscribe to SMS broadcasts, and auto-scan Inbox senders
  useEffect(() => {
    if (!isNative) return;
    let mounted = true;
    const plugin = getBankSmsNativePlugin();
    let smsHandle: PluginListenerHandle | null = null;
    let permHandle: PluginListenerHandle | null = null;

    const init = async () => {
      const current = await getSmsPermissionsBundle();
      if (!mounted) return;
      setPermissions(current);

      smsHandle = await plugin.addListener("smsReceived", (msg) => {
        if (!mounted) return;
        void handleIncomingSms(msg, "incoming");
      });

      permHandle = await plugin.addListener("permissionChanged", (bundle) => {
        if (!mounted) return;
        setPermissions(bundle);
        if (bundle.receiveSms !== "granted" && bundle.readSms !== "granted") {
          setPermissionNotice("SMS permissions were revoked in system settings.");
        } else {
          setPermissionNotice(null);
        }
        if (bundle.readSms === "granted") {
          void handleScanInboxSenders(true);
        } else {
          setInboxScan({
            status: "permission_denied",
            totalRecords: 0,
            missingAddressCount: 0,
            senders: [],
          });
        }
      });

      if (current.receiveSms === "granted") {
        try {
          const started = await plugin.startListening();
          if (mounted) {
            setPermissions((prev) => ({
              ...prev,
              listening: Boolean(started.listening),
            }));
          }
        } catch {
          // Listener failed safely
        }
      }

      if (current.readSms === "granted") {
        void handleScanInboxSenders(true);
      } else {
        setInboxScan({
          status: "permission_denied",
          totalRecords: 0,
          missingAddressCount: 0,
          senders: [],
        });
      }
    };

    void init();

    return () => {
      mounted = false;
      void plugin.stopListening().catch(() => {});
      void smsHandle?.remove();
      void permHandle?.remove();
    };
  }, [handleIncomingSms, handleScanInboxSenders, isNative]);

  const handleRequestPermissions = async () => {
    if (!isNative) return;
    setPermissionNotice(null);
    const next = await requestSmsPermissionsBundle(true);
    setPermissions(next);

    if (next.receiveSms === "granted") {
      try {
        const res = await getBankSmsNativePlugin().startListening();
        setPermissions((prev) => ({ ...prev, listening: Boolean(res.listening) }));
      } catch {
        setPermissions((prev) => ({ ...prev, listening: false }));
      }
    }

    if (next.readSms === "granted") {
      await handleScanInboxSenders(true);
    } else {
      setInboxScan({
        status: "permission_denied",
        totalRecords: 0,
        missingAddressCount: 0,
        senders: [],
      });
    }

    if (next.receiveSms === "denied" || next.readSms === "denied") {
      setPermissionNotice(
        "SMS permission denied. On Android 13+, if SMS permission is blocked in App Settings, tap top-right menu (⋮) -> Allow restricted settings, then enable SMS access."
      );
    }
  };

  const handleToggleListening = async () => {
    if (!isNative || permissions.receiveSms !== "granted") return;
    const plugin = getBankSmsNativePlugin();
    if (permissions.listening) {
      await plugin.stopListening();
      setPermissions((prev) => ({ ...prev, listening: false }));
    } else {
      const res = await plugin.startListening();
      setPermissions((prev) => ({ ...prev, listening: Boolean(res.listening) }));
    }
  };

  const handleImportHistoricalSms = async () => {
    if (!isNative || permissions.readSms !== "granted") return;
    if (selectedSenders.length === 0) {
      setPermissionNotice("Select at least one bank sender before importing historical SMS.");
      setActiveTab("senders");
      return;
    }

    setIsImportingHistory(true);
    setImportSummary(null);
    try {
      const senderAddresses = selectedSenders.map((s) => s.address);
      const res = await getBankSmsNativePlugin().readHistoricalSms({
        senders: senderAddresses,
        limit: 250,
      });

      const summary = await importHistoricalBankSmsBatch({
        messages: res.messages || [],
        selectedSenders,
        patterns: patternsRef.current,
        deduplicator: deduplicatorRef.current,
        repository: repo,
        permissionGranted: permissions.readSms === "granted",
        copyToClipboard: copyTextToDeviceClipboard,
      });

      setImportSummary(summary);
      await refreshLocalDb();
    } catch {
      setPermissionNotice("Failed to import historical SMS messages.");
    } finally {
      setIsImportingHistory(false);
    }
  };

  const handleAddOrUpdateSender = async (input: {
    id?: string;
    address: string;
    customDisplayName: string;
    source: "sms" | "manual";
  }) => {
    const normalizedKey = normalizeSenderAddress(input.address);
    if (!normalizedKey) return;
    const now = Date.now();
    const existingByKey = selectedSenders.find((s) => s.normalizedKey === normalizedKey);
    const id =
      input.id ||
      existingByKey?.id ||
      `sender-${now}-${Math.random().toString(36).slice(2, 6)}`;

    await repo.upsertSender({
      id,
      address: input.address.trim(),
      normalizedKey,
      customDisplayName: input.customDisplayName.trim() || input.address.trim(),
      source: input.source,
      createdAt: existingByKey?.createdAt || now,
      updatedAt: now,
    });
    await refreshLocalDb();
  };

  const handleDeleteSender = async (id: string) => {
    await repo.deleteSender(id);
    await refreshLocalDb();
  };

  const handleCopyTxId = async (tx: BankTransactionRecord) => {
    if (!tx.transactionId) return;
    const res = await copyTextToDeviceClipboard(tx.transactionId, "Bank Transaction ID");
    if (res.ok) {
      setCopiedTxRecordId(tx.id);
      setTimeout(() => setCopiedTxRecordId((cur) => (cur === tx.id ? null : cur)), 2000);
      if (latestIncomingTx?.id === tx.id) {
        setLatestIncomingTx((prev) =>
          prev ? { ...prev, copyStatus: "copied_manual" } : null
        );
      }
    }
  };

  const handleSaveEditedTransaction = async (updated: BankTransactionRecord) => {
    await repo.upsertTransaction(updated);
    setSelectedTxModal(updated);
    await refreshLocalDb();
  };

  const handleDeleteTransaction = async (id: string) => {
    await repo.deleteTransaction(id);
    setSelectedTxModal(null);
    if (latestIncomingTx?.id === id) {
      setLatestIncomingTx(null);
    }
    await refreshLocalDb();
  };

  const handleManualCopyOtp = async () => {
    if (!latestOtp) return;
    const res = await copyTextToDeviceClipboard(latestOtp.otp, "Bank OTP");
    if (res.ok) {
      setLatestOtp((prev) => (prev ? { ...prev, copiedManually: true } : null));
    }
  };

  const togglePatternRule = (id: string) => {
    setPatterns((prev) => {
      const updated = prev.map((rule) =>
        rule.id === id ? { ...rule, enabled: !rule.enabled } : rule
      );
      saveTxPatterns(updated);
      return updated;
    });
  };

  const handleAddCustomPattern = () => {
    const label = newRuleLabel.trim();
    const rawRegex = newRuleRegex.trim();
    if (!label) {
      setNewRuleError("Please enter a pattern label.");
      return;
    }
    const validation = validateCustomPattern(rawRegex);
    if (!validation.valid) {
      setNewRuleError(validation.error || "Invalid pattern.");
      return;
    }
    const created: SmsPatternRule = {
      id: `custom-${Date.now()}`,
      label,
      pattern: rawRegex,
      flags: "i",
      enabled: true,
      isCustom: true,
    };
    setPatterns((prev) => {
      const updated = [...prev, created];
      saveTxPatterns(updated);
      return updated;
    });
    setNewRuleLabel("");
    setNewRuleRegex("");
    setNewRuleError(null);
  };

  const handleRunLocalAnalyze = async () => {
    setLocalStatus(null);
    const senderText = localSender.trim() || "BANK";
    // If sender is not yet in selected senders, remind clearly or allow quick-add
    const matching = selectedSenders.find(
      (s) => s.normalizedKey === normalizeSenderAddress(senderText)
    );
    if (!matching) {
      setLocalStatus(
        `Sender "${senderText}" is not in your Selected Bank Senders list. Add it in the Senders tab first.`
      );
      return;
    }

    const outcome = await handleIncomingSms(
      {
        sender: senderText,
        body: localBody,
        timestamp: Date.now(),
      },
      "manual_local",
      true
    );

    if (outcome.status === "duplicate") {
      setLocalStatus("Duplicate SMS blocked (already processed).");
    } else if (outcome.status === "ignored_no_match") {
      setLocalStatus("No recognizable transaction or OTP fields found in message.");
    } else if (outcome.transaction && outcome.otp) {
      setLocalStatus("Transaction saved, TrxID auto-copied, and OTP shown (manual copy only).");
    } else if (outcome.transaction) {
      setLocalStatus(
        outcome.transaction.copyStatus === "copied_auto"
          ? "Transaction saved and Transaction ID auto-copied to clipboard."
          : "Transaction saved locally."
      );
    } else if (outcome.otp) {
      setLocalStatus("OTP detected in memory only (never saved or auto-copied).");
    }
  };

  const bothGranted =
    permissions.receiveSms === "granted" && permissions.readSms === "granted";

  return (
    <div className="space-y-5 pb-24">
      {/* Header */}
      <header className="flex items-center justify-between gap-3">
        <div className="flex items-center space-x-3">
          <button
            type="button"
            onClick={() => navigate("/")}
            aria-label="Back to Dashboard"
            className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center text-on-surface-variant hover:text-primary transition-colors"
          >
            <ArrowLeft className="w-6 h-6" />
          </button>
          <div>
            <h1 className="text-xl font-bold text-on-surface leading-tight">
              Bank SMS
            </h1>
            <p className="text-xs text-on-surface-variant opacity-75">
              Isolated on-device transaction & OTP manager
            </p>
          </div>
        </div>
        <span className="text-[11px] font-semibold text-primary bg-primary/10 px-2.5 py-1 rounded-xl">
          Local Only
        </span>
      </header>

      {/* Transparent Permission & Privacy Control Card */}
      <section className="bg-surface-variant/30 border border-outline/10 p-4 rounded-3xl space-y-3">
        <div className="flex items-start gap-3">
          <div
            className={cn(
              "p-2.5 rounded-2xl shrink-0",
              permissions.receiveSms === "granted" && permissions.listening
                ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                : permissions.receiveSms === "denied"
                  ? "bg-red-500/15 text-red-600 dark:text-red-400"
                  : "bg-primary/15 text-primary"
            )}
          >
            {permissions.receiveSms === "granted" ? (
              <ShieldCheck className="w-5 h-5" />
            ) : (
              <ShieldAlert className="w-5 h-5" />
            )}
          </div>
          <div className="space-y-1 min-w-0">
            <p className="text-sm font-bold text-on-surface">
              {!isNative
                ? "Web Preview Mode (Local Analyzer Ready)"
                : bothGranted
                  ? permissions.listening
                    ? "SMS Permissions Granted · Live Listener Active"
                    : "SMS Permissions Granted · Listener Paused"
                  : permissions.receiveSms === "denied" ||
                      permissions.readSms === "denied"
                    ? "SMS Permission Denied"
                    : "SMS Permissions Required for Automatic Detection"}
            </p>
            <p className="text-xs text-on-surface-variant leading-relaxed">
              RECEIVE_SMS listens for new bank SMS; READ_SMS lets you pick senders and import past bank SMS. All parsing and storage stay strictly on this device.
            </p>
          </div>
        </div>

        {permissionNotice && (
          <p className="text-xs font-medium text-amber-600 dark:text-amber-400 bg-amber-500/10 px-3 py-2 rounded-xl">
            {permissionNotice}
          </p>
        )}

        {isNative && (
          <div className="flex flex-wrap gap-2">
            {!bothGranted && (
              <button
                type="button"
                onClick={handleRequestPermissions}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-primary text-on-primary text-xs font-bold active:scale-95 transition-all"
              >
                Grant SMS Permissions
              </button>
            )}

            {(permissions.receiveSms === "denied" ||
              permissions.readSms === "denied") && (
              <button
                type="button"
                onClick={() => void openDeviceAppSettings()}
                className="min-h-[40px] px-3.5 py-2 rounded-xl border border-outline/30 text-on-surface text-xs font-semibold flex items-center gap-1.5"
              >
                <Settings2 className="w-3.5 h-3.5" />
                <span>App Settings</span>
              </button>
            )}

            {permissions.receiveSms === "granted" && (
              <button
                type="button"
                onClick={handleToggleListening}
                className="min-h-[40px] px-3.5 py-2 rounded-xl border border-outline/30 text-on-surface text-xs font-bold"
              >
                {permissions.listening ? "Pause Live SMS" : "Resume Live SMS"}
              </button>
            )}

            {permissions.readSms === "granted" && (
              <button
                type="button"
                onClick={() => void handleImportHistoricalSms()}
                disabled={isImportingHistory}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-primary/10 text-primary text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                <span>
                  {isImportingHistory ? "Importing..." : "Import Past SMS"}
                </span>
              </button>
            )}
          </div>
        )}

        {importSummary && (
          <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
            Imported {importSummary.imported} transactions ·{" "}
            {importSummary.duplicatesSkipped} duplicates skipped (scanned{" "}
            {importSummary.scanned} selected-sender SMS).
          </p>
        )}
      </section>

      {/* Module Tabs */}
      <nav className="grid grid-cols-4 gap-1 bg-surface-variant/50 p-1 rounded-2xl">
        {(
          [
            { id: "transactions", label: "History", icon: ReceiptText },
            { id: "senders", label: "Senders", icon: Building2 },
            { id: "stats", label: "Stats", icon: BarChart3 },
            { id: "otp_rules", label: "OTP & Rules", icon: KeyRound },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={cn(
              "py-2 px-1 rounded-xl text-[11px] font-bold flex flex-col items-center justify-center gap-1 transition-all",
              activeTab === id
                ? "bg-surface text-primary shadow-sm"
                : "text-on-surface-variant hover:text-on-surface"
            )}
          >
            <Icon className="w-4 h-4" />
            <span className="truncate max-w-full">{label}</span>
          </button>
        ))}
      </nav>

      {/* TAB 1: TRANSACTIONS + LATEST AUTO-COPIED TRX ID */}
      {activeTab === "transactions" && (
        <div className="space-y-4">
          {latestIncomingTx && latestIncomingTx.transactionId && (
            <div className="bg-primary-container/60 border border-primary/20 rounded-2xl p-3.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-bold text-on-primary-container opacity-75">
                  Latest Detected Transaction ID ·{" "}
                  {formatShortTime(latestIncomingTx.createdAt)}
                </p>
                <p className="text-sm font-extrabold font-mono text-on-primary-container truncate">
                  {latestIncomingTx.transactionId}
                </p>
                <p className="text-[10px] font-semibold text-primary">
                  {latestIncomingTx.copyStatus === "copied_auto"
                    ? "Copied automatically to clipboard"
                    : latestIncomingTx.copyStatus === "copied_manual"
                      ? "Copied to clipboard"
                      : "Tap Copy to copy ID"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyTxId(latestIncomingTx)}
                className="px-3 py-2 rounded-xl bg-primary text-on-primary text-xs font-bold flex items-center gap-1 shrink-0"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy</span>
              </button>
            </div>
          )}

          <TransactionHistorySection
            transactions={transactions}
            selectedSenders={selectedSenders}
            copiedTxRecordId={copiedTxRecordId}
            onCopyTxId={(tx) => void handleCopyTxId(tx)}
            onSelectTransaction={(tx) => setSelectedTxModal(tx)}
          />
        </div>
      )}

      {/* TAB 2: BANK / SENDER SELECTION */}
      {activeTab === "senders" && (
        <SenderManagerSection
          selectedSenders={selectedSenders}
          inboxScan={inboxScan}
          readSmsPermission={permissions.readSms}
          isNative={isNative}
          isScanningInbox={isScanningInbox}
          onScanInboxSenders={() => void handleScanInboxSenders()}
          onRequestPermissions={() => void handleRequestPermissions()}
          onOpenAppSettings={() => void openDeviceAppSettings()}
          onAddOrUpdateSender={handleAddOrUpdateSender}
          onDeleteSender={handleDeleteSender}
        />
      )}

      {/* TAB 3: CURRENCY-SEPARATED STATISTICS */}
      {activeTab === "stats" && (
        <BankSmsStatsSection
          transactions={transactions}
          selectedSenders={selectedSenders}
        />
      )}

      {/* TAB 4: OTP DETECTOR + CONFIGURABLE RULES + LOCAL ANALYZER */}
      {activeTab === "otp_rules" && (
        <div className="space-y-5">
          <OtpDetectorSection
            latestOtp={latestOtp}
            onManualCopyOtp={() => void handleManualCopyOtp()}
            onClearOtp={() => setLatestOtp(null)}
          />

          {/* Configurable Transaction ID Regex Rules */}
          <section className="bg-surface-variant/30 border border-outline/10 p-5 rounded-3xl space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-primary" />
                <h2 className="text-sm font-bold text-on-surface">
                  Configurable Transaction ID Patterns
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowPatternsPanel((v) => !v)}
                className="text-xs font-bold text-primary"
              >
                {showPatternsPanel ? "Hide" : "Configure"}
              </button>
            </div>

            {showPatternsPanel && (
              <div className="space-y-3 pt-2 border-t border-outline/10">
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      const defaults = cloneDefaultPatterns();
                      setPatterns(defaults);
                      saveTxPatterns(defaults);
                    }}
                    className="text-[11px] font-semibold text-primary flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset Defaults</span>
                  </button>
                </div>

                <div className="space-y-2">
                  {patterns.map((rule) => (
                    <div
                      key={rule.id}
                      className="flex items-center justify-between gap-2 bg-surface px-3 py-2.5 rounded-xl border border-outline/10"
                    >
                      <label className="flex items-start gap-2.5 min-w-0 flex-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={rule.enabled}
                          onChange={() => togglePatternRule(rule.id)}
                          className="mt-0.5 accent-primary"
                        />
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-on-surface truncate">
                            {rule.label}
                          </p>
                          <p className="text-[10px] font-mono text-on-surface-variant opacity-70 truncate">
                            {rule.pattern}
                          </p>
                        </div>
                      </label>
                      {rule.isCustom && (
                        <button
                          type="button"
                          onClick={() => {
                            setPatterns((prev) => {
                              const next = prev.filter((r) => r.id !== rule.id);
                              saveTxPatterns(next);
                              return next;
                            });
                          }}
                          className="p-1 text-on-surface-variant hover:text-red-500"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                <div className="bg-surface p-3 rounded-xl border border-outline/10 space-y-2">
                  <p className="text-[11px] font-bold text-on-surface">
                    Add Custom Regex Pattern
                  </p>
                  <input
                    type="text"
                    value={newRuleLabel}
                    onChange={(e) => setNewRuleLabel(e.target.value)}
                    placeholder="Rule Name"
                    className="w-full px-3 py-2 rounded-lg bg-surface-variant/30 border border-outline/20 text-xs text-on-surface"
                  />
                  <input
                    type="text"
                    value={newRuleRegex}
                    onChange={(e) => setNewRuleRegex(e.target.value)}
                    placeholder="Regex with 1 capture group"
                    className="w-full px-3 py-2 rounded-lg bg-surface-variant/30 border border-outline/20 text-xs font-mono text-on-surface"
                  />
                  {newRuleError && (
                    <p className="text-[11px] text-red-500 font-medium">
                      {newRuleError}
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={handleAddCustomPattern}
                    className="px-3 py-2 rounded-lg bg-primary text-on-primary text-xs font-bold flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Pattern</span>
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Compliant Local-Only SMS Input / Test Analyzer */}
          <section className="bg-surface-variant/20 border border-outline/10 rounded-3xl overflow-hidden">
            <button
              type="button"
              onClick={() => setShowLocalInput((v) => !v)}
              className="w-full px-5 py-3.5 flex items-center justify-between text-xs font-bold text-on-surface-variant hover:text-on-surface"
            >
              <span>Local Bank SMS Analyzer (Offline / No Permissions Required)</span>
              {showLocalInput ? (
                <ChevronUp className="w-4 h-4" />
              ) : (
                <ChevronDown className="w-4 h-4" />
              )}
            </button>

            {showLocalInput && (
              <div className="px-5 pb-5 space-y-3 border-t border-outline/10 pt-3">
                <input
                  type="text"
                  value={localSender}
                  onChange={(e) => setLocalSender(e.target.value)}
                  placeholder="Selected sender (e.g. ALRAJHI)"
                  className="w-full px-3 py-2 rounded-xl bg-surface border border-outline/20 text-xs text-on-surface"
                />
                <textarea
                  rows={3}
                  value={localBody}
                  onChange={(e) => setLocalBody(e.target.value)}
                  placeholder="Paste bank SMS text to extract locally..."
                  className="w-full px-3 py-2 rounded-xl bg-surface border border-outline/20 text-xs text-on-surface"
                />
                <button
                  type="button"
                  onClick={() => void handleRunLocalAnalyze()}
                  className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-primary text-on-primary text-xs font-bold active:scale-95 transition-all"
                >
                  Process SMS Locally
                </button>
                {localStatus && (
                  <p className="text-[11px] font-medium text-on-surface-variant">
                    {localStatus}
                  </p>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {selectedTxModal && (
        <TransactionDetailModal
          transaction={selectedTxModal}
          onClose={() => setSelectedTxModal(null)}
          onCopyTxId={(tx) => void handleCopyTxId(tx)}
          onSaveEdit={handleSaveEditedTransaction}
          onDelete={handleDeleteTransaction}
        />
      )}
    </div>
  );
}
