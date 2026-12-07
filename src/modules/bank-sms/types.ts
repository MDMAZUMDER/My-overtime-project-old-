export type SmsPermissionStatus =
  | "granted"
  | "denied"
  | "prompt"
  | "prompt-with-rationale"
  | "web-unsupported";

export interface SmsPermissionsBundle {
  receiveSms: SmsPermissionStatus;
  readSms: SmsPermissionStatus;
  listening: boolean;
}

export interface DiscoveredSmsSender {
  address: string;
  lastSeenAt: number;
  messageCount: number;
}

export type InboxScanStatus =
  | "idle"
  | "loading"
  | "loaded"
  | "empty_inbox"
  | "missing_addresses"
  | "permission_denied"
  | "query_failed"
  | "web_unsupported";

export interface RawInboxSmsRecord {
  id?: string;
  address: string | null | undefined;
  body?: string;
  date: number;
}

export interface InboxScanResult {
  status: InboxScanStatus;
  totalRecords: number;
  missingAddressCount: number;
  senders: DiscoveredSmsSender[];
}

export interface BankSenderRecord {
  id: string;
  address: string;
  normalizedKey: string;
  customDisplayName: string;
  source: "sms" | "manual";
  createdAt: number;
  updatedAt: number;
}

export interface SmsPatternRule {
  id: string;
  label: string;
  pattern: string;
  flags: string;
  enabled: boolean;
  isCustom?: boolean;
}

export type TransactionDirection = "received" | "sent" | "payment" | "unknown";

export type ClassificationConfidence = "high" | "medium" | "low";

export type SmsClassificationCategory =
  | "transaction"
  | "otp"
  | "transaction_and_otp"
  | "unrelated";

export interface SmsClassificationResult {
  category: SmsClassificationCategory;
  confidence: ClassificationConfidence;
  score: number;
  inferredBankName: string;
  reasons: string[];
}

export type ClipboardCopyStatus =
  | "copied_auto"
  | "copied_manual"
  | "copy_failed"
  | "not_copied";

export interface BankTransactionRecord {
  id: string;
  senderId: string;
  senderAddress: string;
  senderName: string; // Automatically detected bank/sender display name
  transactionName: string; // Optional person/merchant/custom name (kept separate from senderName)
  transactionId: string;
  patternLabel: string;
  amount: number | null;
  currency: string;
  type: TransactionDirection;
  dateISO: string; // YYYY-MM-DD or ""
  time24: string; // HH:mm or ""
  timestamp: number;
  maskedAccount: string; // e.g. "****1234" or ""
  description: string; // Sanitized note, never contains OTP
  availableBalance: number | null;
  balanceCurrency: string;
  confidence: "high" | "medium";
  classificationReasons: string[];
  needsReview: boolean;
  uncertainFields: string[];
  copyStatus: ClipboardCopyStatus;
  source: "incoming" | "historical" | "manual_local";
  fingerprint: string;
  createdAt: number;
  updatedAt: number;
}

export interface DetectedOtp {
  otp: string;
  sender: string;
  detectedAt: number;
  copiedManually: boolean;
}

export interface BankSmsMessage {
  sender: string;
  body: string;
  timestamp: number;
  messageId?: string;
}

export interface ParsedTransactionFields {
  senderAddress: string;
  transactionName: string;
  transactionId: string;
  patternLabel: string;
  amount: number | null;
  currency: string;
  type: TransactionDirection;
  dateISO: string;
  time24: string;
  timestamp: number;
  maskedAccount: string;
  description: string;
  availableBalance: number | null;
  balanceCurrency: string;
  needsReview: boolean;
  uncertainFields: string[];
}

export interface ParsedBankSmsResult {
  classification: SmsClassificationResult;
  hasTransactionData: boolean;
  transaction: ParsedTransactionFields | null;
  otp: string | null;
}

export type SmsProcessStatus =
  | "processed"
  | "duplicate"
  | "ignored_unrelated"
  | "ignored_no_match"
  | "permission_denied";

export interface SmsProcessOutcome {
  status: SmsProcessStatus;
  fingerprint: string;
  classification: SmsClassificationResult;
  transaction: BankTransactionRecord | null;
  otp: DetectedOtp | null;
}

export interface CurrencyStatsRow {
  currency: string; // e.g. "SAR", "BDT", or "Unspecified"
  transactionCount: number;
  receivedCount: number;
  sentCount: number;
  totalReceived: number;
  totalSent: number;
  netAmount: number;
}

export interface BankSmsStatistics {
  totalCount: number;
  reviewedNeededCount: number;
  byCurrency: CurrencyStatsRow[];
}

export interface HistoricalImportSummary {
  scanned: number;
  imported: number;
  reviewCount: number;
  duplicatesSkipped: number;
  ignoredUnrelated: number;
  ignoredOtpOnly: number;
}
