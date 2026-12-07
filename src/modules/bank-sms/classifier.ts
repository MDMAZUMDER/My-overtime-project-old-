import {
  extractBalanceInfo,
  extractOtp,
  extractTransactionAmountAndCurrency,
  extractTransactionId,
  normalizeArabicNumerals,
  normalizeSenderAddress,
  stripBalanceSpan,
  classifyTransactionDirection,
} from "./parser";
import {
  BankSmsMessage,
  ClassificationConfidence,
  SmsClassificationCategory,
  SmsClassificationResult,
  SmsPatternRule,
} from "./types";

interface KnownSenderEntry {
  regex: RegExp;
  displayName: string;
}

const KNOWN_BANK_SENDERS: KnownSenderEntry[] = [
  { regex: /^(?:alrajhi|alrajhibank|arb)$/i, displayName: "Al Rajhi Bank" },
  { regex: /^(?:snb|alahli|ncb)$/i, displayName: "SNB (AlAhli)" },
  { regex: /^(?:alinma|alinmabank)$/i, displayName: "Alinma Bank" },
  { regex: /^(?:riyad|riyadbank)$/i, displayName: "Riyad Bank" },
  { regex: /^(?:sab|sabb)$/i, displayName: "SAB (SABB)" },
  { regex: /^(?:bsf|fransi)$/i, displayName: "Banque Saudi Fransi" },
  { regex: /^(?:anb)$/i, displayName: "Arab National Bank (ANB)" },
  { regex: /^(?:aljazira|baj)$/i, displayName: "Bank AlJazira" },
  { regex: /^(?:stcpay|stc\s*pay)$/i, displayName: "stc pay" },
  { regex: /^(?:urpay)$/i, displayName: "urpay" },
  { regex: /^(?:barq)$/i, displayName: "barq" },
  { regex: /^(?:tiqmo)$/i, displayName: "tiqmo" },
  { regex: /^(?:d360)$/i, displayName: "D360 Bank" },
  { regex: /^(?:meem)$/i, displayName: "meem" },
  { regex: /^(?:mada)$/i, displayName: "mada" },
  { regex: /^(?:enbd|emiratesnbd)$/i, displayName: "Emirates NBD" },
  { regex: /^(?:adcb)$/i, displayName: "ADCB" },
  { regex: /^(?:fab)$/i, displayName: "First Abu Dhabi Bank" },
  { regex: /^(?:qnb)$/i, displayName: "QNB" },
  { regex: /^(?:bkash)$/i, displayName: "bKash" },
  { regex: /^(?:nagad)$/i, displayName: "Nagad" },
  { regex: /^(?:rocket|dbbl)$/i, displayName: "Rocket / DBBL" },
  { regex: /^(?:upay)$/i, displayName: "upay" },
  { regex: /^(?:islami\s*bank|ibbl)$/i, displayName: "Islami Bank (IBBL)" },
  { regex: /^(?:brac\s*bank|bracbank)$/i, displayName: "BRAC Bank" },
  { regex: /^(?:city\s*bank|citybank)$/i, displayName: "City Bank" },
  { regex: /^(?:ebl)$/i, displayName: "Eastern Bank (EBL)" },
  { regex: /^(?:dutch\s*bangla)$/i, displayName: "Dutch-Bangla Bank" },
  { regex: /^(?:wise)$/i, displayName: "Wise" },
  { regex: /^(?:paypal)$/i, displayName: "PayPal" },
  { regex: /^(?:revolut)$/i, displayName: "Revolut" },
  { regex: /^(?:hsbc)$/i, displayName: "HSBC" },
  { regex: /^(?:citibank|citi)$/i, displayName: "Citi" },
  { regex: /^(?:chase)$/i, displayName: "Chase" },
  { regex: /^(?:amex)$/i, displayName: "American Express" },
  { regex: /^(?:hdfc|hdfcbk)$/i, displayName: "HDFC Bank" },
  { regex: /^(?:icici|icicib)$/i, displayName: "ICICI Bank" },
  { regex: /^(?:sbi|sbiinb)$/i, displayName: "SBI" },
];

const GENERIC_BANK_SENDER_REGEX =
  /(?:\bbank\b|\bbnk\b|pay\b|\bwallet\b|\bcard\b|\bmada\b|\bsadad\b|\bfin(?:ance)?\b|مصرف|بنك|محفظة|مدى|سداد)/i;

const BANK_CONTEXT_REGEX =
  /(?:\bbank(?:ing)?\b|\baccount\b|\ba\/c\b|\bacct\b|\bcard\b|\bmada\b|\bvisa\b|\bmastercard\b|\biban\b|\bswift\b|\batm\b|\bpos\b|\bwallet\b|\bsadad\b|\bmerchant\b|\bbeneficiary\b|\bavail(?:able)?\s*bal(?:ance)?\b|\bcurrent\s*bal(?:ance)?\b|\bbalance\b|\btrx\s*id\b|\btxn\s*id\b|\brrn\b|\butr\b|\b3d[- ]?secure\b|مصرف|بنك|حساب(?:ك)?|بطاق(?:ة|تك)|مدى|فيزا|آيبان|ايبان|صراف|نقاط\s*البيع|الرصيد|رصيد|سداد|حوالة|مرجع|رقم\s*العملية)/i;

const TRANSACTION_ACTION_REGEX =
  /(?:\b(?:credited|debited|deposit(?:ed)?|withdraw(?:n|al)?|received|sent\s*(?:to)?|transferred|transfer\s*(?:to|from|of|successful|completed|received)|purchase|purchased|paid\s*(?:to|at|for)?|payment\s*(?:of|to|made|successful|completed)|refund(?:ed)?|deducted|cash\s*in|cash\s*out|salary\s*credited|added\s*to\s*your)\b|إيداع|تم\s*إيداع|واردة|حوالة\s*واردة|حوالة\s*صادرة|تم\s*استلام|استلام|إضافة|خصم|تم\s*خصم|سحب|شراء|عملية\s*شراء|دفع|سداد|تم\s*تحويل|تحويل)/i;

const OTP_BANK_CONTEXT_REGEX =
  /(?:\b(?:3d[- ]?secure|mada|card|account|transfer|transaction|payment|login|purchase|verification|otp|one[- ]time|passcode|pin|tac|bank|wallet)\b|رمز\s*(?:التحقق|الأمان|الدخول)|كود|التحقق|مصرف|بنك|بطاقة|حساب|عملية|شراء|تحويل)/i;

const PROMO_SPAM_REGEX =
  /(?:\b(?:win\s+(?:up\s+to|cash|a\s+prize|prize)|congratulations|promo\s*code|voucher|coupon|get\s+\d+%\s*off|limited\s+time\s+offer|apply\s+now|pre[- ]?approved\s+loan|click\s+here\s+to\s+claim|unsubscribe|reply\s+stop)\b|اربح|عرض\s*خاص|تخفيض|خصم\s*\d+%|مبروك|اضغط\s*هنا)/i;

const CASUAL_CONVERSATION_REGEX =
  /(?:\b(?:hey|hi|hello|bro|mate|dude|pls|please|need\s+\d|borrow|lend\s+me|send\s+me|give\s+me|owe\s+you|see\s+you|dinner|lunch|tomorrow|tonight|call\s+me|whatsapp|package|delivery|birthday|how\s+are\s+you)\b|مرحبا|كيف\s*حالك|أهلا|محتاج|سلفني|ارسل\s*لي|أرسل\s*لي)/i;

export function inferSenderInfo(rawSender: string): {
  inferredBankName: string;
  senderScore: number;
  isPersonalPhoneSender: boolean;
} {
  const trimmed = (rawSender || "").trim();
  if (!trimmed) {
    return {
      inferredBankName: "Unknown Sender",
      senderScore: 0,
      isPersonalPhoneSender: false,
    };
  }

  const compactAlpha = trimmed.replace(/[^A-Za-z0-9\u0600-\u06FF\s]/g, "").trim();
  for (const entry of KNOWN_BANK_SENDERS) {
    if (entry.regex.test(trimmed) || entry.regex.test(compactAlpha)) {
      return {
        inferredBankName: entry.displayName,
        senderScore: 3,
        isPersonalPhoneSender: false,
      };
    }
  }

  const normKey = normalizeSenderAddress(trimmed);
  const isPersonalPhoneSender =
    normKey.startsWith("num:") && trimmed.replace(/\D/g, "").length >= 9;

  if (GENERIC_BANK_SENDER_REGEX.test(trimmed)) {
    return {
      inferredBankName: trimmed,
      senderScore: 2,
      isPersonalPhoneSender: false,
    };
  }

  // Shortcodes (3-6 digits) or branded alphabetic sender IDs (not personal phone numbers)
  const isShortCode = /^\d{3,6}$/.test(trimmed);
  const isBrandSenderId =
    !isPersonalPhoneSender &&
    /^[A-Za-z][A-Za-z0-9._\-\s]{1,18}$/.test(trimmed) &&
    !/^(unknown|spam|promo|info|ad|ads)$/i.test(trimmed);

  if (isShortCode || isBrandSenderId) {
    return {
      inferredBankName: trimmed,
      senderScore: 1,
      isPersonalPhoneSender: false,
    };
  }

  return {
    inferredBankName: trimmed,
    senderScore: 0,
    isPersonalPhoneSender,
  };
}

/**
 * Rule-based 100% local English & Arabic banking SMS classification engine.
 * Guarantees:
 * - Zero internet / cloud / AI calls
 * - Never confirms a transaction solely from a number or currency symbol
 * - Distinguishes High confidence (auto-categorize), Medium confidence (Review), Low confidence (Ignore)
 */
export function classifyBankSms(
  message: BankSmsMessage,
  patterns: SmsPatternRule[]
): SmsClassificationResult {
  const rawBody = (message.body || "").trim();
  const body = normalizeArabicNumerals(rawBody);
  const senderInfo = inferSenderInfo(message.sender);

  if (!body) {
    return {
      category: "unrelated",
      confidence: "low",
      score: 0,
      inferredBankName: senderInfo.inferredBankName,
      reasons: ["empty_body"],
    };
  }

  const otp = extractOtp(body);
  const txMatch = extractTransactionId(body, patterns);
  const balanceInfo = extractBalanceInfo(body);
  const bodyNoBalance = stripBalanceSpan(body, balanceInfo.span);
  const { amount, currency } = extractTransactionAmountAndCurrency(bodyNoBalance);
  const direction = classifyTransactionDirection(bodyNoBalance);
  const hasMaskedAccount =
    /(?:a\/c|acct|account|card|حساب(?:ك)?|بطاق(?:ة|تك))\s*(?:no\.?|number|ending(?:\s+in|\s+with)?|#)?\s*[:\-]?\s*(?:[x*•\-]{1,12}\s*)?\d{3,16}\b/i.test(
      body
    ) || /(?:\*{2,}|x{2,})\d{3,4}\b/i.test(body);

  const hasAmount = amount !== null;
  const hasCurrency = Boolean(currency || balanceInfo.balanceCurrency);
  const hasBalance = balanceInfo.availableBalance !== null;
  const hasTxId = Boolean(txMatch);
  const hasDirectionKeyword = direction !== "unknown";
  const hasBankKeyword = BANK_CONTEXT_REGEX.test(body);
  const hasTxAction = hasDirectionKeyword || TRANSACTION_ACTION_REGEX.test(body);
  const isPromo = PROMO_SPAM_REGEX.test(body);
  const isCasualChat = CASUAL_CONVERSATION_REGEX.test(body);

  const reasons: string[] = [];
  if (senderInfo.senderScore >= 2) reasons.push("bank_sender");
  else if (senderInfo.senderScore === 1) reasons.push("alphanumeric_sender");
  if (hasBankKeyword) reasons.push("bank_keyword");
  if (hasTxAction) reasons.push("transaction_keyword");
  if (hasAmount) reasons.push(hasCurrency ? "amount_with_currency" : "labeled_amount");
  if (hasTxId) reasons.push("transaction_id");
  if (hasBalance) reasons.push("balance_update");
  if (hasMaskedAccount) reasons.push("masked_account");
  if (otp) reasons.push("otp_detected");
  if (isPromo) reasons.push("promo_penalty");
  if (isCasualChat) reasons.push("casual_chat_penalty");

  // Compute structural banking evidence (NOT counting bare numbers or currency symbols!)
  const structuralSignals =
    (hasTxAction ? 1 : 0) +
    (hasBankKeyword ? 1 : 0) +
    (hasBalance ? 1 : 0) +
    (hasTxId ? 1 : 0) +
    (hasMaskedAccount ? 1 : 0);

  // 1. Evaluate OTP signal
  const isValidBankingOtp =
    Boolean(otp) &&
    OTP_BANK_CONTEXT_REGEX.test(body) &&
    (senderInfo.senderScore > 0 || hasBankKeyword || hasMaskedAccount || /\b(?:otp|3d[- ]?secure|mada|رمز\s*التحقق)\b/i.test(body)) &&
    !isPromo;

  // 2. Evaluate Transaction signal with strict anti-false-positive guards
  let txConfidence: ClassificationConfidence = "low";
  let score = 0;

  if (senderInfo.senderScore >= 3) score += 25;
  else if (senderInfo.senderScore === 2) score += 20;
  else if (senderInfo.senderScore === 1) score += 10;

  if (hasTxAction) score += 25;
  if (hasBankKeyword) score += 20;
  if (hasAmount && hasCurrency) score += 15;
  else if (hasAmount) score += 8;
  if (hasTxId) score += 25;
  if (hasBalance) score += 20;
  if (hasMaskedAccount) score += 15;
  if (isPromo) score -= 35;
  if (isCasualChat && !hasTxId && !hasBalance && !hasMaskedAccount) score -= 40;
  if (senderInfo.isPersonalPhoneSender && !hasTxId && !hasBalance && !hasMaskedAccount) {
    score -= 20;
  }

  // Hard rule: never classify as a transaction on ONLY a number or currency symbol,
  // nor on casual chat / promo SMS lacking genuine transaction structure.
  const hardExcluded =
    structuralSignals === 0 ||
    (!hasTxAction && !hasTxId && !hasBalance && !hasMaskedAccount) ||
    (isCasualChat && !hasTxId && !hasBalance && !hasMaskedAccount && senderInfo.senderScore === 0) ||
    (isPromo && !hasTxId && !hasBalance && !hasMaskedAccount) ||
    (Boolean(otp) && !hasAmount && !hasTxId && !hasBalance);

  if (!hardExcluded) {
    const strongStructuredTx =
      hasAmount &&
      hasTxAction &&
      (hasTxId ||
        hasBalance ||
        hasMaskedAccount ||
        (hasBankKeyword && !senderInfo.isPersonalPhoneSender && (senderInfo.senderScore > 0 || hasCurrency)));

    const refBasedTx =
      hasTxId && (hasTxAction || hasBankKeyword || hasBalance || hasMaskedAccount);

    if ((strongStructuredTx || refBasedTx) && score >= 65) {
      txConfidence = "high";
    } else if (
      score >= 40 &&
      (hasBalance || hasTxId || (hasTxAction && (hasBankKeyword || hasMaskedAccount || senderInfo.senderScore > 0)))
    ) {
      txConfidence = "medium";
    } else {
      txConfidence = "low";
    }
  }

  // 3. Combine into final category + confidence
  let category: SmsClassificationCategory = "unrelated";
  let confidence: ClassificationConfidence = "low";

  if (txConfidence !== "low" && isValidBankingOtp) {
    category = "transaction_and_otp";
    confidence = txConfidence;
  } else if (txConfidence !== "low") {
    category = "transaction";
    confidence = txConfidence;
  } else if (isValidBankingOtp) {
    category = "otp";
    confidence =
      senderInfo.senderScore >= 1 || hasBankKeyword || hasMaskedAccount
        ? "high"
        : "medium";
  }

  return {
    category,
    confidence,
    score: Math.max(0, Math.min(100, score)),
    inferredBankName: senderInfo.inferredBankName,
    reasons,
  };
}
