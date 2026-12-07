import { compileTxPattern } from "./patterns";
import { classifyBankSms } from "./classifier";
import {
  BankSmsMessage,
  ParsedBankSmsResult,
  ParsedTransactionFields,
  SmsPatternRule,
  TransactionDirection,
} from "./types";

const OTP_PATTERNS: RegExp[] = [
  /(?:OTP|one[- ]time\s*(?:password|passcode|pin|code)|verification\s*code|security\s*code|login\s*code|3D[- ]?Secure|TAC|MADA\s*code|passcode)[^\d\n]{0,35}?\b(\d{4,8})\b/i,
  /\b(\d{4,8})\b[^\d\n]{0,28}?\bis\s+your\s+(?:OTP|one[- ]time\s*(?:password|passcode|pin|code)|verification\s*code|security\s*code|TAC|PIN)\b/i,
  /(?:كود|رمز(?:\s+التحقق|\s+الأمان|\s+الدخول|\s+السري)?|أو\s*تي\s*بي)[^\d\n]{0,25}?\b(\d{4,8})\b/i,
];

const CURRENCY_ALIASES: Record<string, string> = {
  SAR: "SAR",
  SR: "SAR",
  "ر.س": "SAR",
  رس: "SAR",
  ريال: "SAR",
  "ريال سعودي": "SAR",
  BDT: "BDT",
  TK: "BDT",
  TAKA: "BDT",
  "৳": "BDT",
  টাকা: "BDT",
  USD: "USD",
  $: "USD",
  دولار: "USD",
  AED: "AED",
  "د.إ": "AED",
  درهم: "AED",
  INR: "INR",
  "₹": "INR",
  EUR: "EUR",
  "€": "EUR",
  يورو: "EUR",
  GBP: "GBP",
  "£": "GBP",
  KWD: "KWD",
  "د.ك": "KWD",
  QAR: "QAR",
  "ر.ق": "QAR",
  OMR: "OMR",
  "ر.ع": "OMR",
  BHD: "BHD",
  "د.ب": "BHD",
  EGP: "EGP",
  "ج.م": "EGP",
  جنيه: "EGP",
};

const CURRENCY_TOKEN =
  "(?:SAR|SR|BDT|Tk|Taka|USD|AED|INR|EUR|GBP|KWD|QAR|OMR|BHD|EGP|ريال\\s*سعودي|ريال|ر\\.س|رس|د\\.إ|درهم|د\\.ك|ر\\.ق|ر\\.ع|د\\.ب|ج\\.م|جنيه|دولار|يورو|টাকা|৳|\\$|€|£|₹)";

const MASKED_CARD_OR_DATE_CONTEXT =
  /(?:ending(?:\s+in|\s+with)?|card\s*(?:no|#)?|x{2,4}|[*]{2,4}|sar|bdt|usd|aed|inr|بطاق(?:ة|تك)|حساب)\s*$/i;

export function normalizeArabicNumerals(input: string): string {
  if (!input) return "";
  return input
    .replace(/[\u0660-\u0669]/g, (ch) => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0))
    .replace(/\u066b/g, ".")
    .replace(/\u066c/g, ",");
}

export function normalizeSenderAddress(raw: string): string {
  const cleaned = (raw || "").trim().toLowerCase();
  if (!cleaned) return "";
  const digitsOnly = cleaned.replace(/[^0-9]/g, "");
  if (digitsOnly.length >= 7 && /^[+0-9\s\-()]+$/.test(cleaned)) {
    return `num:${digitsOnly.length > 9 ? digitsOnly.slice(-9) : digitsOnly}`;
  }
  return `txt:${cleaned.replace(/\s+/g, " ")}`;
}

function normalizeCurrency(raw?: string): string {
  if (!raw) return "";
  const trimmed = raw.replace(/\s+/g, " ").trim();
  const key = trimmed.toUpperCase();
  if (CURRENCY_ALIASES[key]) return CURRENCY_ALIASES[key];
  if (CURRENCY_ALIASES[trimmed]) return CURRENCY_ALIASES[trimmed];
  return key;
}

function parseNumericAmount(raw: string): number | null {
  const cleaned = normalizeArabicNumerals(raw).replace(/,/g, "").trim();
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

export function extractOtp(rawBody: string): string | null {
  const body = normalizeArabicNumerals(rawBody);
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
  rawBody: string,
  patterns: SmsPatternRule[]
): { transactionId: string; patternLabel: string } | null {
  const body = normalizeArabicNumerals(rawBody);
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
    if (/^\d{4,8}$/.test(candidate) && /\b(?:otp|رمز)\b/i.test(contextBefore)) {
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
export function extractBalanceInfo(rawBody: string): {
  availableBalance: number | null;
  balanceCurrency: string;
  span: [number, number] | null;
} {
  const body = normalizeArabicNumerals(rawBody);
  const patterns: RegExp[] = [
    new RegExp(
      `(?:avail(?:able)?\\s*bal(?:ance)?|current\\s*bal(?:ance)?|new\\s*bal(?:ance)?|bal(?:ance)?|الرصيد(?:\\s*(?:المتاح|الحالي|المتبقي))?|رصيد(?:ك)?)\\s*[:\\-]?\\s*(${CURRENCY_TOKEN})?\\s*([0-9][0-9,]*(?:\\.\\d{1,2})?)\\s*(${CURRENCY_TOKEN})?`,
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

export function stripBalanceSpan(
  body: string,
  span: [number, number] | null
): string {
  if (!span) return body;
  return `${body.slice(0, span[0])} ${body.slice(span[1])}`;
}

export function extractTransactionAmountAndCurrency(
  rawBodyWithoutBalance: string
): {
  amount: number | null;
  currency: string;
} {
  const bodyWithoutBalance = normalizeArabicNumerals(rawBodyWithoutBalance);

  // 1. Currency before number: "SAR 450.00", "Tk 2,500.00", "$120.50", "ر.س 150.00"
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

  // 2. Number followed by currency: "450.00 SAR", "2,500 BDT", "250.00 ر.س", "1500 ريال"
  const curAfter = new RegExp(
    `\\b([0-9][0-9,]*(?:\\.\\d{1,2})?)\\s*(${CURRENCY_TOKEN})(?=$|[\\s.,;:)\\]\\u0600-\\u06FF])`,
    "i"
  ).exec(bodyWithoutBalance);
  if (curAfter) {
    const val = parseNumericAmount(curAfter[1]);
    const cur = normalizeCurrency(curAfter[2]);
    if (val !== null) {
      return { amount: val, currency: cur };
    }
  }

  // 3. Amount explicitly labeled without currency: "Amount: 350.00" or "مبلغ 350.00"
  const labeledAmt =
    /(?:amount|amt|sum|value|مبلغ|بمبلغ)\s*[:\-]?\s*([0-9][0-9,]*(?:\.\d{1,2})?)\b/i.exec(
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

  // Credit / Received indicators (English & Arabic)
  if (
    /\b(credited|received|cash\s*in|deposit(?:ed)?|refund(?:ed)?|incoming\s*transfer|salary\s*credited|added\s*to\s*your|transfer\s*received|inward)\b/i.test(
      text
    ) ||
    /(?:إيداع|تم\s*إيداع|واردة|حوالة\s*واردة|تم\s*استلام|استلام|إضافة\s*مبلغ|إضافة\s*إلى|راتب)/.test(
      body
    )
  ) {
    return "received";
  }

  // Purchase / POS / Bill Payment indicators (English & Arabic)
  if (
    /\b(purchase|purchased|pos\b|paid\s+(?:to|at|for)|payment\s+(?:of|to|made|successful|completed)|bill\s*pay(?:ment)?|sadad|checkout|merchant\s*payment)\b/i.test(
      text
    ) ||
    /(?:عملية\s*شراء|شراء|نقاط\s*البيع|سداد|دفع|مشتريات)/.test(body)
  ) {
    return "payment";
  }

  // Debit / Sent / Withdrawal indicators (English & Arabic)
  if (
    /\b(debited|sent\s*(?:to)?|cash\s*out|withdraw(?:n|al)?|transferred\s*(?:to)?|transfer\s*to|outgoing\s*transfer|deducted)\b/i.test(
      text
    ) ||
    /(?:خصم|تم\s*خصم|حوالة\s*صادرة|تم\s*تحويل|تحويل\s*مبلغ|سحب)/.test(body)
  ) {
    return "sent";
  }

  return "unknown";
}

function extractMaskedAccount(rawBody: string): string {
  const body = normalizeArabicNumerals(rawBody);
  const explicitMatch =
    /(?:a\/c|acct|account|card|حساب(?:ك)?|بطاق(?:ة|تك))\s*(?:no\.?|number|ending(?:\s+in|\s+with)?|#)?\s*[:\-]?\s*(?:[x*•\-]{1,12}\s*)?(\d{3,16})\b/i.exec(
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
    /(?:لدى|إلى|الى|من)\s+([^\d\n,.;:]{2,36}?)(?=\s*(?:[.,;\n]|في\b|بمبلغ|عبر|بطاقة|بطاقتك|حساب|حسابك|الرصيد|رقم|مرجع|ر\.س|ريال|SAR|USD|$))/,
  ];

  const stopWords =
    /^(your account|bank|account|a\/c|card|atm|pos|branch|app|online|حسابك|بطاقتك|مدى|الصراف|البنك|مصرف)$/i;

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
  rawBody: string,
  fallbackTimestamp: number
): { dateISO: string; time24: string; timestamp: number } {
  const body = normalizeArabicNumerals(rawBody);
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
  const rawBody = (message.body || "").trim();
  if (!rawBody) return null;
  const normalizedBody = normalizeArabicNumerals(rawBody);

  const txMatch = extractTransactionId(normalizedBody, patterns);
  const balanceInfo = extractBalanceInfo(normalizedBody);
  const bodyNoBalance = stripBalanceSpan(normalizedBody, balanceInfo.span);
  const { amount, currency } = extractTransactionAmountAndCurrency(bodyNoBalance);
  const type = classifyTransactionDirection(bodyNoBalance);
  const maskedAccount = extractMaskedAccount(normalizedBody);
  const transactionName = extractOptionalTransactionName(bodyNoBalance);
  const { dateISO, time24, timestamp } = extractDateAndTime(
    normalizedBody,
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
    description: buildSanitizedDescription(rawBody, extractedOtp),
    availableBalance: balanceInfo.availableBalance,
    balanceCurrency: resolvedBalanceCurrency,
    needsReview: uncertainFields.length > 0,
    uncertainFields,
  };
}

/**
 * Fully automatic classification + extraction without requiring manual sender registration.
 */
export function parseBankSmsAutomatically(
  message: BankSmsMessage,
  patterns: SmsPatternRule[]
): ParsedBankSmsResult {
  const classification = classifyBankSms(message, patterns);
  if (classification.category === "unrelated" || classification.confidence === "low") {
    return {
      classification,
      hasTransactionData: false,
      transaction: null,
      otp: null,
    };
  }

  const body = (message.body || "").trim();
  const otp =
    classification.category === "otp" || classification.category === "transaction_and_otp"
      ? extractOtp(body)
      : null;

  const tx =
    classification.category === "transaction" ||
    classification.category === "transaction_and_otp"
      ? parseTransactionFromSms(message, patterns, otp)
      : null;

  return {
    classification,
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

/**
 * Generates deterministic non-reversible candidate fingerprints covering ±60s clock drift
 * between live BroadcastReceiver SMS timestamps and Android Inbox ContentProvider dates.
 */
export function createCandidateSmsFingerprints(message: BankSmsMessage): string[] {
  const normalizedSender = normalizeSenderAddress(message.sender);
  const normalizedBody = normalizeArabicNumerals(message.body || "")
    .replace(/\s+/g, " ")
    .trim();
  const ts = Number.isFinite(message.timestamp) ? message.timestamp : 0;
  const bucket = Math.floor(ts / 60_000);

  const candidates = [
    `h:${fnv1aDigest(`${normalizedSender}::${bucket}::${normalizedBody}`)}`,
  ];

  if (ts > 0) {
    candidates.push(
      `h:${fnv1aDigest(`${normalizedSender}::${bucket - 1}::${normalizedBody}`)}`
    );
    candidates.push(
      `h:${fnv1aDigest(`${normalizedSender}::${bucket + 1}::${normalizedBody}`)}`
    );
  }

  if (message.messageId && message.messageId.trim()) {
    candidates.push(`id:${message.messageId.trim()}`);
  }

  return candidates;
}

export function createSmsFingerprint(message: BankSmsMessage): string {
  return createCandidateSmsFingerprints(message)[0];
}

export class SmsDeduplicator {
  private readonly seen = new Set<string>();
  private readonly order: string[] = [];
  private readonly maxEntries: number;

  constructor(maxEntries: number = 400) {
    this.maxEntries = maxEntries;
  }

  hasProcessed(fingerprintOrCandidates: string | string[]): boolean {
    if (Array.isArray(fingerprintOrCandidates)) {
      return fingerprintOrCandidates.some((fp) => this.seen.has(fp));
    }
    return this.seen.has(fingerprintOrCandidates);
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
    const candidates = createCandidateSmsFingerprints(message);
    const primary = candidates[0];
    if (this.hasProcessed(candidates)) {
      return { isDuplicate: true, fingerprint: primary };
    }
    this.markProcessed(primary);
    return { isDuplicate: false, fingerprint: primary };
  }

  clear(): void {
    this.seen.clear();
    this.order.length = 0;
  }
}
