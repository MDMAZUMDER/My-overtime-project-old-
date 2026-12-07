import { BankSmsRepository } from "./database";
import {
  createCandidateSmsFingerprints,
  normalizeSenderAddress,
  parseBankSmsAutomatically,
  SmsDeduplicator,
} from "./parser";
import {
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

async function isDuplicateAcrossCandidates(
  candidates: string[],
  deduplicator: SmsDeduplicator,
  repository: BankSmsRepository
): Promise<boolean> {
  if (deduplicator.hasProcessed(candidates)) {
    return true;
  }
  const checks = await Promise.all(
    candidates.map((fp) => repository.hasFingerprint(fp))
  );
  return checks.some(Boolean);
}

/**
 * Isolated Automatic Bank SMS processor:
 * - Requires NO manual sender selection or registration
 * - Enforces permission grant
 * - Classifies messages locally with confidence scoring (High / Medium / Low)
 * - Enforces persistent + in-memory duplicate blocking across historical & live incoming SMS
 * - Persists extracted Transaction fields locally (never storing OTPs)
 * - Auto-copies Transaction ID ONLY when enabled on live/manual non-OTP transactions, NEVER OTPs
 */
export async function processBankSmsMessage(
  params: ProcessBankSmsParams
): Promise<SmsProcessOutcome> {
  const {
    message,
    patterns,
    deduplicator,
    repository,
    permissionGranted,
    source,
    autoCopyTransactionId,
    copyToClipboard,
  } = params;

  const candidateFingerprints = createCandidateSmsFingerprints(message);
  const fingerprint = candidateFingerprints[0];
  const parsed = parseBankSmsAutomatically(message, patterns);

  if (!permissionGranted) {
    return {
      status: "permission_denied",
      fingerprint,
      classification: parsed.classification,
      transaction: null,
      otp: null,
    };
  }

  if (
    parsed.classification.category === "unrelated" ||
    parsed.classification.confidence === "low"
  ) {
    return {
      status: "ignored_unrelated",
      fingerprint,
      classification: parsed.classification,
      transaction: null,
      otp: null,
    };
  }

  const effectiveOtp = source === "historical" ? null : parsed.otp;

  if (!parsed.transaction && !effectiveOtp) {
    return {
      status: "ignored_no_match",
      fingerprint,
      classification: parsed.classification,
      transaction: null,
      otp: null,
    };
  }

  // Duplicate check across both in-memory guard & persistent DB (covering ±60s clock drift)
  if (await isDuplicateAcrossCandidates(candidateFingerprints, deduplicator, repository)) {
    deduplicator.markProcessed(fingerprint);
    return {
      status: "duplicate",
      fingerprint,
      classification: parsed.classification,
      transaction: null,
      otp: null,
    };
  }

  deduplicator.markProcessed(fingerprint);
  await repository.markFingerprint(fingerprint, Date.now());

  const senderKey = normalizeSenderAddress(message.sender) || "auto-bank";
  const senderDisplay =
    parsed.classification.inferredBankName || message.sender.trim() || "Bank";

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
    const recordConfidence: "high" | "medium" =
      parsed.classification.confidence === "medium" ? "medium" : "high";
    const needsReview =
      recordConfidence === "medium" || parsed.transaction.needsReview;

    const record: BankTransactionRecord = {
      id: makeRecordId("tx"),
      senderId: senderKey,
      senderAddress: parsed.transaction.senderAddress || message.sender.trim(),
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
      confidence: recordConfidence,
      classificationReasons: parsed.classification.reasons,
      needsReview,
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
    classification: parsed.classification,
    transaction: savedTransaction,
    otp: otpResult,
  };
}

/**
 * Automatically scans historical Inbox messages locally without requiring manual sender selection,
 * classifying banking transactions, ignoring personal chat/noise, and never clobbering clipboard.
 */
export async function importHistoricalBankSmsBatch(params: {
  messages: BankSmsMessage[];
  patterns: SmsPatternRule[];
  deduplicator: SmsDeduplicator;
  repository: BankSmsRepository;
  permissionGranted: boolean;
  copyToClipboard: ClipboardCopyAdapter;
}): Promise<HistoricalImportSummary> {
  let imported = 0;
  let reviewCount = 0;
  let duplicatesSkipped = 0;
  let ignoredUnrelated = 0;
  let ignoredOtpOnly = 0;

  for (const msg of params.messages) {
    const outcome = await processBankSmsMessage({
      message: msg,
      patterns: params.patterns,
      deduplicator: params.deduplicator,
      repository: params.repository,
      permissionGranted: params.permissionGranted,
      source: "historical",
      autoCopyTransactionId: false, // Historical bulk scan never clobbers clipboard
      copyToClipboard: params.copyToClipboard,
    });

    if (outcome.status === "duplicate") {
      duplicatesSkipped += 1;
    } else if (outcome.status === "processed" && outcome.transaction) {
      imported += 1;
      if (outcome.transaction.needsReview || outcome.transaction.confidence === "medium") {
        reviewCount += 1;
      }
    } else if (
      outcome.status === "ignored_no_match" &&
      outcome.classification.category === "otp"
    ) {
      ignoredOtpOnly += 1;
    } else {
      ignoredUnrelated += 1;
    }
  }

  return {
    scanned: params.messages.length,
    imported,
    reviewCount,
    duplicatesSkipped,
    ignoredUnrelated,
    ignoredOtpOnly,
  };
}
