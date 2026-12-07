import { Capacitor } from "@capacitor/core";
import { normalizeSenderAddress } from "./parser";
import {
  DiscoveredSmsSender,
  InboxScanResult,
  RawInboxSmsRecord,
  SmsPermissionStatus,
} from "./types";

export interface InboxScanFeedback {
  tone: "neutral" | "success" | "warning" | "error";
  title: string;
  description: string;
  showSettingsHint: boolean;
}

/**
 * Groups raw content://sms/inbox rows by normalized sender address,
 * keeping original display address/number, message count, and latest timestamp.
 * Mirrors native BankSmsPlugin.listSmsSenders logic so UI states are deterministically testable.
 */
export function groupInboxRecordsBySender(
  records: RawInboxSmsRecord[] | null,
  permissionGranted: boolean,
  scanLimit: number = 1000
): InboxScanResult {
  if (!permissionGranted) {
    return {
      status: "permission_denied",
      totalRecords: 0,
      missingAddressCount: 0,
      senders: [],
    };
  }

  if (records === null) {
    return {
      status: "query_failed",
      totalRecords: 0,
      missingAddressCount: 0,
      senders: [],
    };
  }

  const map = new Map<string, DiscoveredSmsSender>();
  let totalRecords = 0;
  let missingAddressCount = 0;

  for (const row of records) {
    if (totalRecords >= scanLimit) break;
    totalRecords++;

    const rawAddress = typeof row.address === "string" ? row.address.trim() : "";
    if (!rawAddress) {
      missingAddressCount++;
      continue;
    }

    const key = normalizeSenderAddress(rawAddress);
    if (!key) {
      missingAddressCount++;
      continue;
    }

    const msgDate = typeof row.date === "number" && Number.isFinite(row.date) ? row.date : 0;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        address: rawAddress,
        lastSeenAt: msgDate,
        messageCount: 1,
      });
    } else {
      existing.messageCount += 1;
      if (msgDate > existing.lastSeenAt) {
        existing.lastSeenAt = msgDate;
      }
    }
  }

  const senders = Array.from(map.values()).sort((a, b) => b.lastSeenAt - a.lastSeenAt);

  const status =
    totalRecords === 0
      ? "empty_inbox"
      : senders.length === 0
        ? "missing_addresses"
        : "loaded";

  return {
    status,
    totalRecords,
    missingAddressCount,
    senders,
  };
}

/**
 * Produces clear user-facing diagnostics for every Inbox scan & permission state.
 */
export function buildInboxScanFeedback(
  scan: InboxScanResult,
  readSmsPermission: SmsPermissionStatus,
  isNative: boolean = Capacitor.isNativePlatform()
): InboxScanFeedback {
  if (!isNative || scan.status === "web_unsupported") {
    return {
      tone: "neutral",
      title: "Web Preview Mode",
      description:
        "Device SMS Inbox access requires the installed Android APK. Add senders manually below or test parsing in the Local Analyzer.",
      showSettingsHint: false,
    };
  }

  if (scan.status === "loading") {
    return {
      tone: "neutral",
      title: "Scanning SMS Inbox...",
      description: "Reading sender addresses from content://sms/inbox on device.",
      showSettingsHint: false,
    };
  }

  if (scan.status === "permission_denied" || readSmsPermission !== "granted") {
    const permanentlyDenied = readSmsPermission === "denied";
    return {
      tone: "warning",
      title: "READ_SMS permission not granted",
      description: permanentlyDenied
        ? "SMS access is currently denied. Open Android App Settings -> Permissions -> SMS -> Allow (on Android 13+, first tap top-right menu ⋮ -> Allow restricted settings in App Info)."
        : "Grant READ_SMS permission to scan your Android SMS Inbox and list bank senders automatically.",
      showSettingsHint: permanentlyDenied,
    };
  }

  if (scan.status === "query_failed") {
    return {
      tone: "error",
      title: "Inbox query failed",
      description:
        "Android could not query content://sms/inbox. Confirm SMS permission is allowed in App Settings and tap Refresh.",
      showSettingsHint: true,
    };
  }

  if (scan.status === "empty_inbox") {
    return {
      tone: "neutral",
      title: "Permission granted but no Inbox messages found",
      description:
        "No SMS records exist in content://sms/inbox on this device yet. Tap Refresh after receiving SMS or add a sender manually.",
      showSettingsHint: false,
    };
  }

  if (scan.status === "missing_addresses") {
    return {
      tone: "warning",
      title: "SMS records found but sender addresses are missing",
      description: `Scanned ${scan.totalRecords} Inbox record(s), but ${scan.missingAddressCount} lacked valid sender addresses.`,
      showSettingsHint: false,
    };
  }

  if (scan.status === "loaded") {
    return {
      tone: "success",
      title: "Sender list successfully loaded",
      description: `Found ${scan.senders.length} unique sender${scan.senders.length === 1 ? "" : "s"} across ${scan.totalRecords} Inbox SMS messages.`,
      showSettingsHint: false,
    };
  }

  return {
    tone: "neutral",
    title: "Ready to scan SMS Inbox",
    description: "Tap Refresh to load senders from content://sms/inbox.",
    showSettingsHint: false,
  };
}

export function formatSenderLastSeen(timestamp: number): string {
  if (!timestamp || !Number.isFinite(timestamp) || timestamp <= 0) {
    return "Date unavailable";
  }
  try {
    const dt = new Date(timestamp);
    return `${dt.toLocaleDateString()} · ${dt.toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    })}`;
  } catch {
    return "Date unavailable";
  }
}
