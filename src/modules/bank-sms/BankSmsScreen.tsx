import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Capacitor, PluginListenerHandle } from "@capacitor/core";
import {
  ArrowLeft,
  BarChart3,
  ChevronDown,
  ChevronUp,
  Copy,
  KeyRound,
  Plus,
  ReceiptText,
  RefreshCw,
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
import { TransactionDetailModal } from "./components/TransactionDetailModal";
import { TransactionHistorySection } from "./components/TransactionHistorySection";
import { getBankSmsRepository } from "./database";
import {
  getBankSmsNativePlugin,
  getSmsPermissionsBundle,
  openDeviceAppSettings,
  readAllInboxMessages,
  requestSmsPermissionsBundle,
} from "./nativeBridge";
import { SmsDeduplicator } from "./parser";
import {
  cloneDefaultPatterns,
  loadSavedTxPatterns,
  saveTxPatterns,
  validateCustomPattern,
} from "./patterns";
import { importHistoricalBankSmsBatch, processBankSmsMessage } from "./processor";
import {
  BankSmsMessage,
  BankTransactionRecord,
  DetectedOtp,
  HistoricalImportSummary,
  InboxScanStatus,
  SmsPatternRule,
  SmsPermissionsBundle,
} from "./types";

type BankSmsTab = "transactions" | "stats" | "otp_rules";

const OTP_RETENTION_MS = 180_000; // Auto-clear ephemeral OTP after 3 minutes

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

  // Persisted isolated state (via dedicated overtime_bank_sms_db)
  const [transactions, setTransactions] = useState<BankTransactionRecord[]>([]);
  const [isScanningInbox, setIsScanningInbox] = useState(false);
  const [scanStatus, setScanStatus] = useState<InboxScanStatus>(
    isNative ? "idle" : "web_unsupported"
  );
  const [importSummary, setImportSummary] = useState<HistoricalImportSummary | null>(
    null
  );

  // Ephemeral in-memory UI state (OTPs NEVER stored on disk)
  const [latestIncomingTx, setLatestIncomingTx] =
    useState<BankTransactionRecord | null>(null);
  const [latestOtp, setLatestOtp] = useState<DetectedOtp | null>(null);
  const [selectedTxModal, setSelectedTxModal] =
    useState<BankTransactionRecord | null>(null);
  const [copiedTxRecordId, setCopiedTxRecordId] = useState<string | null>(null);

  // Configurable Transaction ID parsing patterns
  const [patterns, setPatterns] = useState<SmsPatternRule[]>(() =>
    loadSavedTxPatterns()
  );
  const [showPatternsPanel, setShowPatternsPanel] = useState(false);
  const [newRuleLabel, setNewRuleLabel] = useState("");
  const [newRuleRegex, setNewRuleRegex] = useState("");
  const [newRuleError, setNewRuleError] = useState<string | null>(null);

  // Offline Local SMS Analyzer (never requires manual senders or network)
  const [showLocalInput, setShowLocalInput] = useState(false);
  const [localSender, setLocalSender] = useState("ALRAJHI");
  const [localBody, setLocalBody] = useState(
    "Transfer of SAR 450.00 to Ahmed successful. TrxID: ARB982734165. Card **4321. Available Balance: SAR 3,120.00."
  );
  const [localStatus, setLocalStatus] = useState<string | null>(null);

  const deduplicatorRef = useRef<SmsDeduplicator>(new SmsDeduplicator(400));
  const patternsRef = useRef<SmsPatternRule[]>(patterns);
  const permissionsRef = useRef<SmsPermissionsBundle>(permissions);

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

  // Auto-expire ephemeral OTP so it is never retained longer than necessary
  useEffect(() => {
    if (!latestOtp) return;
    const timer = window.setTimeout(() => {
      setLatestOtp(null);
    }, OTP_RETENTION_MS);
    return () => window.clearTimeout(timer);
  }, [latestOtp]);

  const refreshLocalDb = useCallback(async () => {
    const loadedTxs = await repo.getAllTransactions();
    setTransactions(loadedTxs);
    return loadedTxs;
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
        await refreshLocalDb();
      }

      if (outcome.otp) {
        // Strictly in-memory only; never persisted and never auto-copied
        setLatestOtp(outcome.otp);
      }

      return outcome;
    },
    [refreshLocalDb, repo]
  );

  const handleAutoScanInbox = useCallback(
    async (knownReadGranted?: boolean) => {
      if (!isNative) {
        setScanStatus("web_unsupported");
        return;
      }

      setIsScanningInbox(true);
      setScanStatus("loading");

      try {
        let canRead = knownReadGranted;
        if (typeof canRead !== "boolean") {
          const livePerms = await getSmsPermissionsBundle();
          setPermissions(livePerms);
          canRead = livePerms.readSms === "granted";
        }

        if (!canRead) {
          setScanStatus("permission_denied");
          return;
        }

        const inboxRes = await readAllInboxMessages({ limit: 800 });
        setScanStatus(inboxRes.status);

        if (inboxRes.status !== "loaded" || inboxRes.messages.length === 0) {
          setImportSummary({
            scanned: inboxRes.totalRecords,
            imported: 0,
            reviewCount: 0,
            duplicatesSkipped: 0,
            ignoredUnrelated: 0,
            ignoredOtpOnly: 0,
          });
          return;
        }

        const summary = await importHistoricalBankSmsBatch({
          messages: inboxRes.messages,
          patterns: patternsRef.current,
          deduplicator: deduplicatorRef.current,
          repository: repo,
          permissionGranted: true,
          copyToClipboard: copyTextToDeviceClipboard,
        });

        setImportSummary(summary);
        await refreshLocalDb();
      } catch {
        setScanStatus("query_failed");
        setPermissionNotice(
          "Unable to scan Android SMS Inbox. Check SMS permission in App Settings and tap Rescan Inbox."
        );
      } finally {
        setIsScanningInbox(false);
      }
    },
    [isNative, refreshLocalDb, repo]
  );

  // Sync live Android permissions, subscribe to incoming SMS, and auto-scan Inbox automatically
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
          void handleAutoScanInbox(true);
        } else {
          setScanStatus("permission_denied");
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
        void handleAutoScanInbox(true);
      } else {
        setScanStatus("permission_denied");
      }
    };

    void init();

    return () => {
      mounted = false;
      void plugin.stopListening().catch(() => {});
      void smsHandle?.remove();
      void permHandle?.remove();
    };
  }, [handleAutoScanInbox, handleIncomingSms, isNative]);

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
      await handleAutoScanInbox(true);
    } else {
      setScanStatus("permission_denied");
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

  const handleCopyTxId = async (tx: BankTransactionRecord) => {
    if (!tx.transactionId) return;
    const res = await copyTextToDeviceClipboard(
      tx.transactionId,
      "Bank Transaction ID"
    );
    if (res.ok) {
      setCopiedTxRecordId(tx.id);
      setTimeout(
        () => setCopiedTxRecordId((cur) => (cur === tx.id ? null : cur)),
        2000
      );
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
    } else if (outcome.status === "ignored_unrelated") {
      setLocalStatus(
        "Ignored as Low Confidence / non-banking SMS (personal chat or promo)."
      );
    } else if (outcome.status === "ignored_no_match") {
      setLocalStatus("No recognizable transaction or OTP fields found.");
    } else if (outcome.transaction && outcome.otp) {
      setLocalStatus(
        `Detected (${outcome.transaction.confidence} confidence), TrxID auto-copied, and OTP shown separately.`
      );
    } else if (outcome.transaction) {
      const confNote =
        outcome.transaction.confidence === "medium"
          ? "Saved under Review (medium confidence)."
          : "Saved locally (high confidence).";
      setLocalStatus(
        outcome.transaction.copyStatus === "copied_auto"
          ? `${confNote} Transaction ID auto-copied to clipboard.`
          : confNote
      );
    } else if (outcome.otp) {
      setLocalStatus(
        "Banking OTP detected in memory only (never saved or auto-copied)."
      );
    }
  };

  const bothGranted =
    permissions.receiveSms === "granted" && permissions.readSms === "granted";

  const emptyStatusTitle =
    scanStatus === "permission_denied"
      ? "READ_SMS permission required"
      : scanStatus === "empty_inbox"
        ? "No SMS messages found in Inbox"
        : scanStatus === "query_failed"
          ? "Could not query device SMS Inbox"
          : scanStatus === "web_unsupported"
            ? "Web Preview Mode"
            : "No banking or financial SMS found";

  const emptyStatusDescription =
    scanStatus === "permission_denied"
      ? "Grant READ_SMS permission above to automatically detect banking transactions from your Inbox."
      : scanStatus === "empty_inbox"
        ? "Permission is granted, but content://sms/inbox returned 0 messages."
        : scanStatus === "query_failed"
          ? "Android blocked or failed the Inbox query. Verify SMS access in App Settings and tap Rescan Inbox."
          : scanStatus === "web_unsupported"
            ? "Device Inbox scanning runs on the Android APK. Test English or Arabic bank SMS offline inside OTP & Rules -> Local Bank SMS Analyzer."
            : importSummary
              ? `Scanned ${importSummary.scanned} Inbox SMS locally — ordinary conversations and non-banking messages were ignored.`
              : "Tap Rescan Inbox to scan your SMS Inbox locally.";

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
              Automatic on-device bank & OTP detector
            </p>
          </div>
        </div>
        <span className="text-[11px] font-semibold text-primary bg-primary/10 px-2.5 py-1 rounded-xl">
          100% Local
        </span>
      </header>

      {/* Transparent Permission, Auto-Scan & Privacy Control Card */}
      <section className="bg-surface-variant/30 border border-outline/10 p-4 rounded-3xl space-y-3">
        <div className="flex items-start gap-3">
          <div
            className={cn(
              "p-2.5 rounded-2xl shrink-0",
              bothGranted && permissions.listening
                ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                : permissions.receiveSms === "denied" ||
                    permissions.readSms === "denied"
                  ? "bg-red-500/15 text-red-600 dark:text-red-400"
                  : "bg-primary/15 text-primary"
            )}
          >
            {bothGranted ? (
              <ShieldCheck className="w-5 h-5" />
            ) : (
              <ShieldAlert className="w-5 h-5" />
            )}
          </div>
          <div className="space-y-1 min-w-0">
            <p className="text-sm font-bold text-on-surface">
              {!isNative
                ? "Web Preview Mode (Local Rule Classifier Ready)"
                : bothGranted
                  ? permissions.listening
                    ? "Auto-Detection Active · Live & Historical"
                    : "Auto-Scan Ready · Live Listener Paused"
                  : permissions.receiveSms === "denied" ||
                      permissions.readSms === "denied"
                    ? "SMS Permission Denied"
                    : "SMS Permissions Required for Automatic Detection"}
            </p>
            <p className="text-xs text-on-surface-variant leading-relaxed">
              Automatically identifies English & Arabic bank transactions and OTPs locally from your Inbox without manual sender setup. Zero data leaves this device.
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
                onClick={() => void handleAutoScanInbox()}
                disabled={isScanningInbox}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-primary/10 text-primary text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
              >
                <RefreshCw
                  className={cn("w-3.5 h-3.5", isScanningInbox && "animate-spin")}
                />
                <span>
                  {isScanningInbox ? "Scanning Inbox..." : "Rescan Inbox"}
                </span>
              </button>
            )}
          </div>
        )}

        {importSummary && (
          <p className="text-xs font-semibold text-on-surface-variant">
            Scanned {importSummary.scanned} SMS · Detected{" "}
            <span className="text-emerald-600 dark:text-emerald-400">
              {importSummary.imported}
            </span>{" "}
            new transaction{importSummary.imported === 1 ? "" : "s"}
            {importSummary.reviewCount > 0
              ? ` (${importSummary.reviewCount} for Review)`
              : ""}
            {importSummary.duplicatesSkipped > 0
              ? ` · ${importSummary.duplicatesSkipped} duplicate${importSummary.duplicatesSkipped === 1 ? "" : "s"} skipped`
              : ""}
            .
          </p>
        )}
      </section>

      {/* Module Navigation (No manual Sender tab!) */}
      <nav className="grid grid-cols-3 gap-1 bg-surface-variant/50 p-1 rounded-2xl">
        {(
          [
            { id: "transactions", label: "History", icon: ReceiptText },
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

      {/* TAB 1: AUTOMATIC TRANSACTION HISTORY + EPHEMERAL OTP + LATEST TRX ID */}
      {activeTab === "transactions" && (
        <div className="space-y-4">
          {latestOtp && (
            <OtpDetectorSection
              latestOtp={latestOtp}
              onManualCopyOtp={() => void handleManualCopyOtp()}
              onClearOtp={() => setLatestOtp(null)}
            />
          )}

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
            copiedTxRecordId={copiedTxRecordId}
            emptyStatusTitle={emptyStatusTitle}
            emptyStatusDescription={emptyStatusDescription}
            onCopyTxId={(tx) => void handleCopyTxId(tx)}
            onSelectTransaction={(tx) => setSelectedTxModal(tx)}
          />
        </div>
      )}

      {/* TAB 2: CURRENCY-SEPARATED STATISTICS */}
      {activeTab === "stats" && (
        <BankSmsStatsSection transactions={transactions} />
      )}

      {/* TAB 3: OTP DETECTOR + CONFIGURABLE RULES + LOCAL OFFLINE ANALYZER */}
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

          {/* Offline Local-Only SMS Classifier & Analyzer */}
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
                  placeholder="SMS sender (e.g. ALRAJHI, bKash, +966...)"
                  className="w-full px-3 py-2 rounded-xl bg-surface border border-outline/20 text-xs text-on-surface"
                />
                <textarea
                  rows={3}
                  value={localBody}
                  onChange={(e) => setLocalBody(e.target.value)}
                  placeholder="Paste English or Arabic bank SMS to classify locally..."
                  className="w-full px-3 py-2 rounded-xl bg-surface border border-outline/20 text-xs text-on-surface"
                />
                <button
                  type="button"
                  onClick={() => void handleRunLocalAnalyze()}
                  className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-primary text-on-primary text-xs font-bold active:scale-95 transition-all"
                >
                  Classify & Extract Locally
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
