import { SmsPatternRule } from "./types";

/**
 * Isolated storage key ONLY for non-sensitive Transaction ID regex rules.
 * OTPs and SMS bodies are NEVER persisted here.
 */
export const BANK_SMS_PATTERN_STORAGE_KEY = "overtime_bank_sms_patterns_v1";

export const DEFAULT_TX_PATTERN_RULES: SmsPatternRule[] = [
  {
    id: "trx-id",
    label: "TrxID / TxnID",
    pattern:
      "(?:Trx\\s*ID|Txn\\s*ID|Trxn\\s*ID|Trans\\s*ID)\\s*[:#\\-]?\\s*([A-Z0-9][A-Z0-9\\-]{4,31})",
    flags: "i",
    enabled: true,
  },
  {
    id: "transaction-ref",
    label: "Transaction ID / Ref",
    pattern:
      "(?:Transaction\\s*(?:ID|Ref(?:erence)?|No|#)|Transfer\\s*(?:ID|Ref(?:erence)?|No))\\s*[:#\\-]?\\s*([A-Z0-9][A-Z0-9\\-]{4,31})",
    flags: "i",
    enabled: true,
  },
  {
    id: "ref-rrn-utr",
    label: "Ref / RRN / UTR / Auth",
    pattern:
      "(?:Ref(?:erence)?\\s*(?:No|ID|#)?|RRN|UTR|ARN|Auth(?:orization)?\\s*(?:Code|ID|No))\\s*[:#\\-]?\\s*([A-Z0-9][A-Z0-9\\-]{5,31})",
    flags: "i",
    enabled: true,
  },
  {
    id: "mfs-trx",
    label: "MFS (bKash / Nagad / Rocket)",
    pattern: "(?:TrxID|TxnId|TxId)\\s+(?:is\\s+)?([A-Z0-9]{6,24})",
    flags: "i",
    enabled: true,
  },
  {
    id: "arabic-ref",
    label: "Arabic Reference (مرجع / رقم العملية)",
    pattern:
      "(?:رقم\\s*(?:العملية|المرجع|الحوالة)|المرجع|مرجع)\\s*[:#\\-]?\\s*([A-Z0-9][A-Z0-9\\-]{4,31})",
    flags: "iu",
    enabled: true,
  },
];

export function cloneDefaultPatterns(): SmsPatternRule[] {
  return DEFAULT_TX_PATTERN_RULES.map((rule) => ({ ...rule }));
}

export function compileTxPattern(rule: SmsPatternRule): RegExp | null {
  if (!rule.enabled || !rule.pattern.trim()) return null;
  try {
    const safeFlags = rule.flags.replace(/[^imu]/g, "") || "i";
    return new RegExp(rule.pattern, safeFlags);
  } catch {
    return null;
  }
}

export function validateCustomPattern(pattern: string): {
  valid: boolean;
  error?: string;
} {
  const trimmed = pattern.trim();
  if (!trimmed) {
    return { valid: false, error: "Pattern cannot be empty." };
  }
  if (trimmed.length > 250) {
    return { valid: false, error: "Pattern is too long (max 250 characters)." };
  }
  try {
    new RegExp(trimmed, "i");
    return { valid: true };
  } catch {
    return { valid: false, error: "Invalid regular expression syntax." };
  }
}

export function loadSavedTxPatterns(): SmsPatternRule[] {
  if (
    typeof window === "undefined" ||
    typeof window.localStorage === "undefined"
  ) {
    return cloneDefaultPatterns();
  }
  try {
    const raw = window.localStorage.getItem(BANK_SMS_PATTERN_STORAGE_KEY);
    if (!raw) return cloneDefaultPatterns();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return cloneDefaultPatterns();
    }
    const sanitized: SmsPatternRule[] = parsed
      .filter(
        (item): item is SmsPatternRule =>
          Boolean(item) &&
          typeof item.id === "string" &&
          typeof item.label === "string" &&
          typeof item.pattern === "string"
      )
      .map((item) => ({
        id: item.id,
        label: item.label,
        pattern: item.pattern,
        flags: typeof item.flags === "string" ? item.flags : "i",
        enabled: typeof item.enabled === "boolean" ? item.enabled : true,
        isCustom: Boolean(item.isCustom),
      }));
    if (sanitized.length === 0) return cloneDefaultPatterns();

    const existingIds = new Set(sanitized.map((r) => r.id));
    for (const defRule of DEFAULT_TX_PATTERN_RULES) {
      if (!existingIds.has(defRule.id)) {
        sanitized.push({ ...defRule });
      }
    }
    return sanitized;
  } catch {
    return cloneDefaultPatterns();
  }
}

export function saveTxPatterns(patterns: SmsPatternRule[]): void {
  if (
    typeof window === "undefined" ||
    typeof window.localStorage === "undefined"
  ) {
    return;
  }
  try {
    window.localStorage.setItem(
      BANK_SMS_PATTERN_STORAGE_KEY,
      JSON.stringify(patterns)
    );
  } catch {
    // Ignore quota errors
  }
}
