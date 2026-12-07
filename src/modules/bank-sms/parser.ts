import { compileTxPattern } from "./patterns";
import {
  BankSenderRecord,
  BankSmsMessage,
  ParsedBankSmsResult,
  ParsedTransactionFields,
  SmsPatternRule,
  TransactionDirection,
} from "./types";

const OTP_PATTERNS: RegExp[] = [
  /(?:OTP|one[- ]time\s*(?:password|passcode|pin|code)|verification\s*code|security\s*code|login\s*code|3D[- ]?Secure|TAC|MADA\s*code|passcode)[^\d\n]{0,35}?\b(\d{4,8})\b/i,
  /\b(\d{4,8})\b[^\d\n]{0,28}?\bis\s+your\s+(?:OTP|one[- ]time\s*(?:password|passcode|pin|code)|verification\s*code|security\s*code|TAC|PIN)\b/i,
  /(?:كود|رمز(?:\s+التحقق|\s+الأمان|\s+الدخول)?|أو\s*تي\s*بي)[^\d\n]{0,25}?\b(\d{4,8})\b/i,
];

const CURRENCY_ALIASES: Record<string, string> = {
  SAR: "SAR",
  SR: "SAR",
  "ر.س": "SAR",
  BDT: "BDT",
  TK: "BDT",
  TAKA: "BDT",
  "৳": "BDT",
  USD: "USD",
  $: "USD",
  AED: "AED",
  INR: "INR",
  "₹": "INR",
  EUR: "EUR",
  "€": "EUR",
  GBP: "GBP",
  "£": "GBP",
  KWD: "KWD",
  QAR: "QAR",
  OMR: "OMR",
  BHD: "BHD",
};

const CURRENCY_TOKEN =
  "(?:SAR|SR|BDT|Tk|Taka|USD|AED|INR|EUR|GBP|KWD|QAR|OMR|BHD|ر\\.س|৳|\\$|€|£|₹)";

const MASKED_CARD_OR_DATE_CONTEXT =
  /(?:ending(?:\s+in|\s+with)?|card\s*(?:no|#)?|x{2,4}|[*]{2,4}|sar|bdt|usd|aed|inr)\s*$/i;

export function normalizeSenderAddress(raw: string): string {
  const cleaned = (raw || "").trim().toLowerCase();
  if (!cleaned) return "";
  const digitsOnly = cleaned.replace(/[^0-9]/g, "");
  if (digitsOnly.length >= 7 && /^[+0-9\s\-()]+$/.test(cleaned)) {
    return `num:${digitsOnly.length > 9 ? digitsOnly.slice(-9) : digitsOnly}`;
  }
  return `txt:${cleaned.replace(/\s+/g, " ")}`;
}

export function matchSelectedSender(
  rawSender: string,
  selectedSenders: BankSenderRecord[]
): BankSenderRecord | null {
  const targetKey = normalizeSenderAddress(rawSender);
  if (!targetKey) return null;
  for (const sender of selectedSenders) {
    if (
      sender.normalizedKey === targetKey ||
      normalizeSenderAddress(sender.address) === targetKey
    ) {
      return sender;
    }
  }
  return null;
}

function normalizeCurrency(raw?: string): string {
  if (!raw) return "";
  const key = raw.trim().toUpperCase();
  if (CURRENCY_ALIASES[key]) return CURRENCY_ALIASES[key];
  if (CURRENCY_ALIASES[raw.trim()]) return CURRENCY_ALIASES[raw.trim()];
  return key;
}

function parseNumericAmount(raw: string): number | null {
  const cleaned = raw.replace(/,/g, "").trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) && num >= 0 ? Math.round(num * 100) / 100 : null;
}

function isLikelyMoneyOrCardOrDate(
  body: string,
  matchStart: number,
  value: string
): boolean {
  const before = body.slice(Math.max(0, matchStart - 24), matchStart);
  const after = body.slice(
    matchStart + value.length,
    matchStart + value.length + 12
  );

  if (/^\.\d{1,2}/.test(after)) return true;
  if (/^[\/\-]\d{1,4}/.test(after) || /\d{1,4}[\/\-]$/.test(before)) return true;
  if (
    MASKED_CARD_OR_DATE_CONTEXT.test(before) &&
    !/(?:otp|code|pin|tac|رمز|كود)/i.test(before)
  ) {
    return true;
  }
  return false;
}

export function extractOtp(body: string): string | null {
  for (const regex of OTP_PATTERNS) {
    const match = regex.exec(body);
    if (!match || !match[1]) continue;
    const code = match[1].trim();
    if (!/^\d{4,8}$/.test(code)) continue;
    const codeIndex = body.indexOf(code, Math.max(0, (match.index ?? 0) - 2));
    if (codeIndex >= 0 && isLikelyMoneyOrCardOrDate(body, codeIndex, code)) {
      continue;
    }
    return code;
  }
  return null;
}

export function extractTransactionId(
  body: string,
  patterns: SmsPatternRule[]
): { transactionId: string; patternLabel: string } | null {
  for (const rule of patterns) {
    const regex = compileTxPattern(rule);
    if (!regex) continue;

    const match = regex.exec(body);
    if (!match) continue;

    const candidateRaw = (match[1] ?? match[0] ?? "").trim();
    const candidate = candidateRaw.replace(/^[:#\-\s]+|[.,;:!?]+$/g, "");
    if (candidate.length < 5 || candidate.length > 36) continue;
    if (!/[A-Z0-9]/i.test(candidate) || !/\d/.test(candidate)) continue;

    const contextBefore = body.slice(
      Math.max(0, (match.index ?? 0) - 20),
      (match.index ?? 0) + 12
    );
    if (/^\d{4,8}$/.test(candidate) && /\botp\b/i.test(contextBefore)) {
      continue;
    }

    return {
      transactionId: candidate,
      patternLabel: rule.label,
    };
  }
  return null;
}

/**
 * Extracts available balance and returns both its value/currency AND the text span
 * so transaction amount parsing never confuses remaining balance with transaction amount.
 */
function extractBalanceInfo(body: string): {
  availableBalance: number | null;
  balanceCurrency: string;
  span: [number, number] | null;
} {
  const patterns: RegExp[] = [
    new RegExp(
      `(?:avail(?:able)?\\s*bal(?:ance)?|current\\s*bal(?:ance)?|new\\s*bal(?:ance)?|bal(?:ance)?|الرصيد(?:\\s*المتاح)?)\\s*[:\\-]?\\s*(${CURRENCY_TOKEN})?\\s*([0-9][0-9,]*(?:\\.\\d{1,2})?)\\s*(${CURRENCY_TOKEN})?`,
      "i"
    ),
  ];

  for (const regex of patterns) {
    const m = regex.exec(body);
    if (!m) continue;
    const rawAmount = m[2];
    const parsed = parseNumericAmount(rawAmount);
    if (parsed === null) continue;
    const cur = normalizeCurrency(m[1] || m[3]);
    const idx = m.index ?? 0;
    return {
      availableBalance: parsed,
      balanceCurrency: cur,
      span: [idx, idx + m[0].length],
    };
  }

  return { availableBalance: null, balanceCurrency: "", span: null };
}

function stripBalanceSpan(body: string, span: [number, number] | null): string {
  if (!span) return body;
  return `${body.slice(0, span[0])} ${body.slice(span[1])}`;
}

function extractTransactionAmountAndCurrency(bodyWithoutBalance: string): {
  amount: number | null;
  currency: string;
} {
  // 1. Currency before number: "SAR 450.00", "Tk 2,500.00", "$120.50"
  const curBefore = new RegExp(
    `(?:^|[\\s:(])(${CURRENCY_TOKEN})\\s*([0-9][0-9,]*(?:\\.\\d{1,2})?)\\b`,
    "i"
  ).exec(bodyWithoutBalance);
  if (curBefore) {
    const val = parseNumericAmount(curBefore[2]);
    const cur = normalizeCurrency(curBefore[1]);
    if (val !== null) {
      return { amount: val, currency: cur };
    }
  }

  // 2. Number followed by currency: "450.00 SAR", "2,500 BDT"
  const curAfter = new RegExp(
    `\\b([0-9][0-9,]*(?:\\.\\d{1,2})?)\\s*(${CURRENCY_TOKEN})(?:\\b|$|[.,])`,
    "i"
  ).exec(bodyWithoutBalance);
  if (curAfter) {
    const val = parseNumericAmount(curAfter[1]);
    const cur = normalizeCurrency(curAfter[2]);
    if (val !== null) {
      return { amount: val, currency: cur };
    }
  }

  // 3. Amount explicitly labeled without currency: "Amount: 350.00"
  const labeledAmt = /(?:amount|amt|sum|value|مبلغ)\s*[:\-]?\s*([0-9][0-9,]*(?:\.\d{1,2})?)\b/i.exec(
    bodyWithoutBalance
  );
  if (labeledAmt) {
    const val = parseNumericAmount(labeledAmt[1]);
    if (val !== null) {
      return { amount: val, currency: "" };
    }
  }

  return { amount: null, currency: "" };
}

export function classifyTransactionDirection(
  body: string
): TransactionDirection {
  const text = body.toLowerCase();

  // Credit / Received indicators
  if (
    /\b(credited|received|cash\s*in|deposit(?:ed)?|refund(?:ed)?|incoming\s*transfer|salary\s*credited|added\s*to\s*your|transfer\s*received)\b/i.test(
      text
    ) ||
    /(?:إيداع|واردة|تم\s*استلام|إضافة\s*مبلغ)/.test(body)
  ) {
    return "received";
  }

  // Purchase / POS / Bill Payment indicators
  if (
    /\b(purchase|pos\b|paid\s+to|payment\s+(?:of|to|made|successful|completed)|bill\s*pay(?:ment)?|sadad|checkout|merchant\s*payment)\b/i.test(
      text
    ) ||
    /(?:عملية\s*شراء|نقاط\s*البيع|سداد|دفع)/.test(body)
  ) {
    return "payment";
  }

  // Debit / Sent / Withdrawal indicators
  if (
    /\b(debited|sent\s*(?:to)?|cash\s*out|withdraw(?:n|al)?|transferred\s*to|transfer\s*to|outgoing\s*transfer|deducted)\b/i.test(
      text
    ) ||
    /(?:خصم|حوالة\s*صادرة|تم\s*تحويل|سحب)/.test(body)
  ) {
    return "sent";
  }

  return "unknown";
}

function extractMaskedAccount(body: string): string {
  const explicitMatch =
    /(?:a\/c|acct|account|card)\s*(?:no\.?|number|ending(?:\s+in|\s+with)?|#)?\s*[:\-]?\s*(?:[x*•\-]{1,12}\s*)?(\d{3,16})\b/i.exec(
      body
    ) || /(?:\*{2,}|x{2,})(\d{3,4})\b/i.exec(body);

  if (!explicitMatch || !explicitMatch[1]) return "";
  const digits = explicitMatch[1].replace(/\D/g, "");
  if (digits.length < 3) return "";
  return `****${digits.slice(-4)}`;
}

function extractOptionalTransactionName(body: string): string {
  const candidates: RegExp[] = [
    /(?:beneficiary|recipient|payee|merchant)\s*[:\-]\s*([A-Za-z][A-Za-z0-9 &.'\-]{1,40}?)(?=\s*(?:[.,;\n]|on\b|at\b|via\b|for\b|ref\b|trx|txn|amount|sar|bdt|usd|aed|inr|bal|$))/i,
    /(?:\bto|\bfrom)\s+([A-Z][A-Za-z0-9 &.'\-]{1,38}?)(?=\s*(?:[.,;\n]|on\b|via\b|for\b|ref\b|trx|txn|acct|a\/c|card|sar|bdt|usd|aed|inr|bal|$))/,
    /\bat\s+([A-Z][A-Za-z0-9 &'./\-]{1,38}?)(?=\s*(?:[.,;\n]|on\b|via\b|using\b|card\b|ref\b|trx|txn|sar|bdt|usd|aed|inr|bal|$))/,
  ];

  const stopWords =
    /^(your account|bank|account|a\/c|card|atm|pos|branch|app|online)$/i;

  for (const regex of candidates) {
    const m = regex.exec(body);
    if (!m || !m[1]) continue;
    const cleaned = m[1].replace(/\s+/g, " ").trim();
    if (cleaned.length < 2 || stopWords.test(cleaned)) continue;
    if (/^\d+$/.test(cleaned)) continue;
    return cleaned;
  }

  return "";
}

function extractDateAndTime(
  body: string,
  fallbackTimestamp: number
): { dateISO: string; time24: string; timestamp: number } {
  let dateISO = "";
  let time24 = "";

  const isoDate = /\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/.exec(body);
  const dmyDate = /\b(\d{1,2})[-/](\d{1,2})[-/](20\d{2}|\d{2})\b/.exec(body);

  if (isoDate) {
    const y = isoDate[1];
    const m = isoDate[2].padStart(2, "0");
    const d = isoDate[3].padStart(2, "0");
    if (Number(m) >= 1 && Number(m) <= 12 && Number(d) >= 1 && Number(d) <= 31) {
      dateISO = `${y}-${m}-${d}`;
    }
  } else if (dmyDate) {
    const d = dmyDate[1].padStart(2, "0");
    const m = dmyDate[2].padStart(2, "0");
    const y = dmyDate[3].length === 2 ? `20${dmyDate[3]}` : dmyDate[3];
    if (Number(m) >= 1 && Number(m) <= 12 && Number(d) >= 1 && Number(d) <= 31) {
      dateISO = `${y}-${m}-${d}`;
    }
  }

  const timeMatch = /\b(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?\b/i.exec(body);
  if (timeMatch) {
    let hh = Number(timeMatch[1]);
    const mm = Number(timeMatch[2]);
    const meridiem = (timeMatch[4] || "").toUpperCase();
    if (meridiem === "PM" && hh < 12) hh += 12;
    if (meridiem === "AM" && hh === 12) hh = 0;
    if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
      time24 = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
    }
  }

  const hasValidTs = Number.isFinite(fallbackTimestamp) && fallbackTimestamp > 0;
  if (hasValidTs) {
    const dt = new Date(fallbackTimestamp);
    if (!dateISO) {
      dateISO = [
        dt.getFullYear(),
        String(dt.getMonth() + 1).padStart(2, "0"),
        String(dt.getDate()).padStart(2, "0"),
      ].join("-");
    }
    if (!time24) {
      time24 = `${String(dt.getHours()).padStart(2, "0")}:${String(
        dt.getMinutes()
      ).padStart(2, "0")}`;
    }
  }

  const computedTs =
    hasValidTs
      ? fallbackTimestamp
      : dateISO
        ? new Date(`${dateISO}T${time24 || "00:00"}:00`).getTime()
        : 0;

  return {
    dateISO,
    time24,
    timestamp: Number.isFinite(computedTs) ? computedTs : 0,
  };
}

function buildSanitizedDescription(body: string, otp: string | null): string {
  let clean = body.replace(/\s+/g, " ").trim();
  // Never store OTP digits inside persisted transaction description
  if (otp) {
    clean = clean.replace(new RegExp(`\\b${otp}\\b`, "g"), "******");
  }
  // Mask any unmasked long digit sequences (>= 9 digits) that could be account/card numbers
  clean = clean.replace(/\b(\d{5,})(\d{4})\b/g, "****$2");
  return clean.slice(0, 140);
}

export function parseTransactionFromSms(
  message: BankSmsMessage,
  patterns: SmsPatternRule[],
  extractedOtp: string | null
): ParsedTransactionFields | null {
  const body = (message.body || "").trim();
  if (!body) return null;

  const txMatch = extractTransactionId(body, patterns);
  const balanceInfo = extractBalanceInfo(body);
  const bodyNoBalance = stripBalanceSpan(body, balanceInfo.span);
  const { amount, currency } = extractTransactionAmountAndCurrency(bodyNoBalance);
  const type = classifyTransactionDirection(bodyNoBalance);
  const maskedAccount = extractMaskedAccount(body);
  const transactionName = extractOptionalTransactionName(bodyNoBalance);
  const { dateISO, time24, timestamp } = extractDateAndTime(
    body,
    message.timestamp
  );

  // If SMS only delivered an OTP and has no amount, no transaction ID, and no balance/tx cue, do not create a transaction entry
  const hasFinancialSignal =
    amount !== null ||
    txMatch !== null ||
    balanceInfo.availableBalance !== null ||
    type !== "unknown";

  if (!hasFinancialSignal) {
    return null;
  }
  // If an OTP-only message happens to mention a bank ("Your SNB OTP is 123456 for login") with no amount & no TrxID, exclude from transaction history
  if (extractedOtp && amount === null && txMatch === null) {
    return null;
  }

  const resolvedCurrency = currency || balanceInfo.balanceCurrency || "";
  const resolvedBalanceCurrency =
    balanceInfo.availableBalance !== null
      ? balanceInfo.balanceCurrency || currency || ""
      : "";

  const uncertainFields: string[] = [];
  if (amount === null) uncertainFields.push("amount");
  if (amount !== null && !resolvedCurrency) uncertainFields.push("currency");
  if (type === "unknown") uncertainFields.push("type");
  if (!txMatch) uncertainFields.push("transactionId");

  return {
    senderAddress: (message.sender || "").trim(),
    transactionName,
    transactionId: txMatch ? txMatch.transactionId : "",
    patternLabel: txMatch ? txMatch.patternLabel : "",
    amount,
    currency: resolvedCurrency,
    type,
    dateISO,
    time24,
    timestamp,
    maskedAccount,
    description: buildSanitizedDescription(body, extractedOtp),
    availableBalance: balanceInfo.availableBalance,
    balanceCurrency: resolvedBalanceCurrency,
    needsReview: uncertainFields.length > 0,
    uncertainFields,
  };
}

export function parseBankSmsWithSenders(
  message: BankSmsMessage,
  selectedSenders: BankSenderRecord[],
  patterns: SmsPatternRule[]
): ParsedBankSmsResult {
  const matchedSender = matchSelectedSender(message.sender, selectedSenders);
  if (!matchedSender) {
    return {
      matchedSender: null,
      hasTransactionData: false,
      transaction: null,
      otp: null,
    };
  }

  const body = (message.body || "").trim();
  if (!body) {
    return {
      matchedSender,
      hasTransactionData: false,
      transaction: null,
      otp: null,
    };
  }

  const otp = extractOtp(body);
  const tx = parseTransactionFromSms(message, patterns, otp);

  return {
    matchedSender,
    hasTransactionData: Boolean(tx),
    transaction: tx,
    otp,
  };
}

function fnv1aDigest(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function createSmsFingerprint(message: BankSmsMessage): string {
  if (message.messageId && message.messageId.trim()) {
    return `id:${message.messageId.trim()}`;
  }
  const normalizedSender = normalizeSenderAddress(message.sender);
  const normalizedBody = (message.body || "").replace(/\s+/g, " ").trim();
  const bucket = Math.floor((message.timestamp || 0) / 30_000);
  return `h:${fnv1aDigest(`${normalizedSender}::${bucket}::${normalizedBody}`)}`;
}

export class SmsDeduplicator {
  private readonly seen = new Set<string>();
  private readonly order: string[] = [];
  private readonly maxEntries: number;

  constructor(maxEntries: number = 200) {
    this.maxEntries = maxEntries;
  }

  hasProcessed(fingerprint: string): boolean {
    return this.seen.has(fingerprint);
  }

  markProcessed(fingerprint: string): void {
    if (this.seen.has(fingerprint)) return;
    this.seen.add(fingerprint);
    this.order.push(fingerprint);
    if (this.order.length > this.maxEntries) {
      const oldest = this.order.shift();
      if (oldest) this.seen.delete(oldest);
    }
  }

  checkAndMark(message: BankSmsMessage): {
    isDuplicate: boolean;
    fingerprint: string;
  } {
    const fingerprint = createSmsFingerprint(message);
    if (this.seen.has(fingerprint)) {
      return { isDuplicate: true, fingerprint };
    }
    this.markProcessed(fingerprint);
    return { isDuplicate: false, fingerprint };
  }

  clear(): void {
    this.seen.clear();
    this.order.length = 0;
  }
}
