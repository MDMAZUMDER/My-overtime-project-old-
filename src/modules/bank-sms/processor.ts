import { BankSmsRepository } from "./database";
import {
  createSmsFingerprint,
  parseBankSmsWithSenders,
  SmsDeduplicator,
} from "./parser";
import {
  BankSenderRecord,
  BankSmsMessage,
  BankTransactionRecord,
  DetectedOtp,
  HistoricalImportSummary,
  SmsPatternRule,
  SmsProcessOutcome,
} from "./types";

export type ClipboardCopyAdapter = (
  text: string,
  label: string
) => Promise<{ ok: boolean; error?: string }>;

export interface ProcessBankSmsParams {
  message: BankSmsMessage;
  selectedSenders: BankSenderRecord[];
  patterns: SmsPatternRule[];
  deduplicator: SmsDeduplicator;
  repository: BankSmsRepository;
  permissionGranted: boolean;
  source: "incoming" | "historical" | "manual_local";
  autoCopyTransactionId: boolean;
  copyToClipboard: ClipboardCopyAdapter;
}

function makeRecordId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Isolated Bank SMS processor:
 * - Enforces permission grant
 * - Enforces selected-sender filtering
 * - Enforces persistent + in-memory duplicate blocking
 * - Persists extracted Transaction fields locally (never storing OTPs)
 * - Auto-copies Transaction ID ONLY when enabled (incoming/manual), NEVER OTPs
 */
export async function processBankSmsMessage(
  params: ProcessBankSmsParams
): Promise<SmsProcessOutcome> {
  const {
    message,
    selectedSenders,
    patterns,
    deduplicator,
    repository,
    permissionGranted,
    source,
    autoCopyTransactionId,
    copyToClipboard,
  } = params;

  const fingerprint = createSmsFingerprint(message);

  if (!permissionGranted) {
    return {
      status: "permission_denied",
      fingerprint,
      transaction: null,
      otp: null,
    };
  }

  // Parse and match against user-selected senders first
  const parsed = parseBankSmsWithSenders(message, selectedSenders, patterns);
  if (!parsed.matchedSender) {
    return {
      status: "ignored_unselected_sender",
      fingerprint,
      transaction: null,
      otp: null,
    };
  }

  const effectiveOtp = source === "historical" ? null : parsed.otp;

  if (!parsed.transaction && !effectiveOtp) {
    return {
      status: "ignored_no_match",
      fingerprint,
      transaction: null,
      otp: null,
    };
  }

  // Duplicate check (both in-memory fast guard & persistent repository guard)
  if (deduplicator.hasProcessed(fingerprint) || (await repository.hasFingerprint(fingerprint))) {
    deduplicator.markProcessed(fingerprint);
    return {
      status: "duplicate",
      fingerprint,
      transaction: null,
      otp: null,
    };
  }

  deduplicator.markProcessed(fingerprint);
  await repository.markFingerprint(fingerprint, Date.now());

  const senderDisplay =
    parsed.matchedSender.customDisplayName.trim() ||
    parsed.matchedSender.address ||
    message.sender.trim() ||
    "Bank";

  let savedTransaction: BankTransactionRecord | null = null;
  if (parsed.transaction) {
    let copyStatus: BankTransactionRecord["copyStatus"] = "not_copied";
    if (autoCopyTransactionId && parsed.transaction.transactionId) {
      const copyRes = await copyToClipboard(
        parsed.transaction.transactionId,
        "Bank Transaction ID"
      );
      copyStatus = copyRes.ok ? "copied_auto" : "copy_failed";
    }

    const now = Date.now();
    const record: BankTransactionRecord = {
      id: makeRecordId("tx"),
      senderId: parsed.matchedSender.id,
      senderAddress: parsed.transaction.senderAddress || parsed.matchedSender.address,
      senderName: senderDisplay,
      transactionName: parsed.transaction.transactionName,
      transactionId: parsed.transaction.transactionId,
      patternLabel: parsed.transaction.patternLabel,
      amount: parsed.transaction.amount,
      currency: parsed.transaction.currency,
      type: parsed.transaction.type,
      dateISO: parsed.transaction.dateISO,
      time24: parsed.transaction.time24,
      timestamp: parsed.transaction.timestamp || now,
      maskedAccount: parsed.transaction.maskedAccount,
      description: parsed.transaction.description,
      availableBalance: parsed.transaction.availableBalance,
      balanceCurrency: parsed.transaction.balanceCurrency,
      needsReview: parsed.transaction.needsReview,
      uncertainFields: parsed.transaction.uncertainFields,
      copyStatus,
      source,
      fingerprint,
      createdAt: now,
      updatedAt: now,
    };

    await repository.upsertTransaction(record);
    savedTransaction = record;
  }

  // OTP is ephemeral in-memory ONLY — never stored in DB and never auto-copied
  let otpResult: DetectedOtp | null = null;
  if (effectiveOtp) {
    otpResult = {
      otp: effectiveOtp,
      sender: senderDisplay,
      detectedAt: message.timestamp > 0 ? message.timestamp : Date.now(),
      copiedManually: false,
    };
  }

  return {
    status: "processed",
    fingerprint,
    transaction: savedTransaction,
    otp: otpResult,
  };
}

/**
 * Imports historical SMS messages strictly from selected senders into local transaction DB
 * without overwriting the clipboard.
 */
export async function importHistoricalBankSmsBatch(params: {
  messages: BankSmsMessage[];
  selectedSenders: BankSenderRecord[];
  patterns: SmsPatternRule[];
  deduplicator: SmsDeduplicator;
  repository: BankSmsRepository;
  permissionGranted: boolean;
  copyToClipboard: ClipboardCopyAdapter;
}): Promise<HistoricalImportSummary> {
  let imported = 0;
  let duplicatesSkipped = 0;
  let ignoredNonTransaction = 0;

  for (const msg of params.messages) {
    const outcome = await processBankSmsMessage({
      message: msg,
      selectedSenders: params.selectedSenders,
      patterns: params.patterns,
      deduplicator: params.deduplicator,
      repository: params.repository,
      permissionGranted: params.permissionGranted,
      source: "historical",
      autoCopyTransactionId: false, // Historical bulk import never clobbers clipboard
      copyToClipboard: params.copyToClipboard,
    });

    if (outcome.status === "duplicate") {
      duplicatesSkipped += 1;
    } else if (outcome.status === "processed" && outcome.transaction) {
      imported += 1;
    } else {
      ignoredNonTransaction += 1;
    }
  }

  return {
    scanned: params.messages.length,
    imported,
    duplicatesSkipped,
    ignoredNonTransaction,
  };
}
