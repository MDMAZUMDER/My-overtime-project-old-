import { Capacitor, PluginListenerHandle, registerPlugin } from "@capacitor/core";
import {
  BankSmsMessage,
  InboxScanResult,
  InboxScanStatus,
  SmsPermissionsBundle,
} from "./types";

export interface BankSmsNativePlugin {
  getPermissionStatus(): Promise<SmsPermissionsBundle>;
  requestSmsPermissions(options: {
    includeReadSms?: boolean;
  }): Promise<SmsPermissionsBundle>;
  openAppSettings(): Promise<void>;
  listSmsSenders(options?: {
    limit?: number;
  }): Promise<InboxScanResult>;
  readHistoricalSms(options?: {
    senders?: string[];
    sinceTimestamp?: number;
    limit?: number;
  }): Promise<{
    status?: InboxScanStatus;
    totalRecords?: number;
    messages: BankSmsMessage[];
  }>;
  startListening(): Promise<{ listening: boolean }>;
  stopListening(): Promise<{ listening: boolean }>;
  copyToClipboard(options: {
    text: string;
    label?: string;
  }): Promise<{ copied: boolean }>;
  addListener(
    eventName: "smsReceived",
    listenerFunc: (event: BankSmsMessage) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "permissionChanged",
    listenerFunc: (event: SmsPermissionsBundle) => void
  ): Promise<PluginListenerHandle>;
}

const BankSmsNative = registerPlugin<BankSmsNativePlugin>("BankSms");

export function getBankSmsNativePlugin(): BankSmsNativePlugin {
  return BankSmsNative;
}

export async function getSmsPermissionsBundle(): Promise<SmsPermissionsBundle> {
  if (!Capacitor.isNativePlatform()) {
    return {
      receiveSms: "web-unsupported",
      readSms: "web-unsupported",
      listening: false,
    };
  }
  try {
    const res = await BankSmsNative.getPermissionStatus();
    return {
      receiveSms: res.receiveSms || "prompt",
      readSms: res.readSms || "prompt",
      listening: Boolean(res.listening),
    };
  } catch {
    return {
      receiveSms: "denied",
      readSms: "denied",
      listening: false,
    };
  }
}

export async function requestSmsPermissionsBundle(
  includeReadSms: boolean = true
): Promise<SmsPermissionsBundle> {
  if (!Capacitor.isNativePlatform()) {
    return {
      receiveSms: "web-unsupported",
      readSms: "web-unsupported",
      listening: false,
    };
  }
  try {
    return await BankSmsNative.requestSmsPermissions({ includeReadSms });
  } catch {
    return {
      receiveSms: "denied",
      readSms: "denied",
      listening: false,
    };
  }
}

export async function fetchInboxSendersResult(
  limit: number = 1000
): Promise<InboxScanResult> {
  if (!Capacitor.isNativePlatform()) {
    return {
      status: "web_unsupported",
      totalRecords: 0,
      missingAddressCount: 0,
      senders: [],
    };
  }
  try {
    const res = await BankSmsNative.listSmsSenders({ limit });
    const sorted = [...(res.senders || [])].sort(
      (a, b) => b.lastSeenAt - a.lastSeenAt
    );
    return {
      status: res.status || (sorted.length > 0 ? "loaded" : "empty_inbox"),
      totalRecords: typeof res.totalRecords === "number" ? res.totalRecords : sorted.length,
      missingAddressCount:
        typeof res.missingAddressCount === "number" ? res.missingAddressCount : 0,
      senders: sorted,
    };
  } catch {
    return {
      status: "query_failed",
      totalRecords: 0,
      missingAddressCount: 0,
      senders: [],
    };
  }
}

export async function readAllInboxMessages(options?: {
  sinceTimestamp?: number;
  limit?: number;
}): Promise<{
  status: InboxScanStatus;
  totalRecords: number;
  messages: BankSmsMessage[];
}> {
  if (!Capacitor.isNativePlatform()) {
    return {
      status: "web_unsupported",
      totalRecords: 0,
      messages: [],
    };
  }
  try {
    const res = await BankSmsNative.readHistoricalSms({
      senders: [],
      sinceTimestamp: options?.sinceTimestamp,
      limit: options?.limit ?? 800,
    });
    const messages = Array.isArray(res.messages) ? res.messages : [];
    const totalRecords =
      typeof res.totalRecords === "number" ? res.totalRecords : messages.length;
    return {
      status: res.status || (totalRecords === 0 ? "empty_inbox" : "loaded"),
      totalRecords,
      messages,
    };
  } catch {
    return {
      status: "query_failed",
      totalRecords: 0,
      messages: [],
    };
  }
}

export async function openDeviceAppSettings(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) {
    return false;
  }
  try {
    await BankSmsNative.openAppSettings();
    return true;
  } catch {
    return false;
  }
}
