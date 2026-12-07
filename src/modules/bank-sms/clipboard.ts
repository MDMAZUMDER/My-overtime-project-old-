import { Capacitor } from "@capacitor/core";
import { getBankSmsNativePlugin } from "./nativeBridge";

export interface ClipboardCopyResult {
  ok: boolean;
  error?: string;
}

/**
 * Copies text strictly to the local device clipboard.
 * Uses native Android ClipboardManager when running inside Capacitor Android,
 * and falls back cleanly to navigator.clipboard on Web.
 */
export async function copyTextToDeviceClipboard(
  text: string,
  label: string
): Promise<ClipboardCopyResult> {
  if (!text) {
    return { ok: false, error: "Nothing to copy." };
  }

  if (Capacitor.isNativePlatform()) {
    try {
      const plugin = getBankSmsNativePlugin();
      const res = await plugin.copyToClipboard({ text, label });
      return res.copied ? { ok: true } : { ok: false, error: "Clipboard write declined." };
    } catch {
      // Fall through to Web Clipboard API as backup
    }
  }

  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return { ok: true };
    } catch {
      return { ok: false, error: "Clipboard permission blocked by browser." };
    }
  }

  return { ok: false, error: "Clipboard API unavailable in this environment." };
}
