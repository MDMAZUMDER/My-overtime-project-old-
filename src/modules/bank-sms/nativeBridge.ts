import { Capacitor, PluginListenerHandle, registerPlugin } from "@capacitor/core";
import {
  BankSmsMessage,
  DiscoveredSmsSender,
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
  }): Promise<{ senders: DiscoveredSmsSender[] }>;
  readHistoricalSms(options: {
    senders: string[];
    sinceTimestamp?: number;
    limit?: number;
  }): Promise<{ messages: BankSmsMessage[] }>;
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
