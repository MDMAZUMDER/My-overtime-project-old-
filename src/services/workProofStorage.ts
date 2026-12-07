import { Capacitor, registerPlugin } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";

interface GallerySaverPlugin {
  saveImage(options: {
    base64Data: string;
    fileName: string;
    album?: string;
  }): Promise<{ uri: string; fileName: string; album: string }>;
  saveVideo(options: {
    base64Data: string;
    fileName: string;
    mimeType?: string;
    album?: string;
  }): Promise<{ uri: string; fileName: string; album: string }>;
}

const GallerySaver = registerPlugin<GallerySaverPlugin>("GallerySaver");

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = reader.result as string;
      resolve(result.split(",")[1] || "");
    };
    reader.onerror = () => reject(reader.error || new Error("Failed to read image data."));
    reader.readAsDataURL(blob);
  });
}

export function buildPhotoFileName(capturedAt: Date, suffix: string = ""): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = [
    capturedAt.getFullYear(),
    pad(capturedAt.getMonth() + 1),
    pad(capturedAt.getDate()),
    "_",
    pad(capturedAt.getHours()),
    pad(capturedAt.getMinutes()),
    pad(capturedAt.getSeconds()),
  ].join("");
  return `MyOvertime_${stamp}${suffix}.jpg`;
}

export function buildVideoFileName(capturedAt: Date, extension: "mp4" | "webm" = "mp4"): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = [
    capturedAt.getFullYear(),
    pad(capturedAt.getMonth() + 1),
    pad(capturedAt.getDate()),
    "_",
    pad(capturedAt.getHours()),
    pad(capturedAt.getMinutes()),
    pad(capturedAt.getSeconds()),
  ].join("");
  return `MyOvertime_${stamp}.${extension}`;
}

function triggerBrowserDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 1000);
}

export interface GallerySaveResult {
  target: "gallery" | "downloads";
  fileName: string;
  uri?: string;
}

export const WorkProofStorage = {
  /**
   * Saves the captured photo directly to the device's Gallery (Android MediaStore)
   * or triggers a direct device download on Web browsers.
   * Does not store photos inside the application.
   */
  async saveToGallery(
    blob: Blob,
    options: { capturedAt: Date; suffix?: string }
  ): Promise<GallerySaveResult> {
    const fileName = buildPhotoFileName(options.capturedAt, options.suffix || "");

    if (Capacitor.isNativePlatform()) {
      const base64Data = await blobToBase64(blob);
      const saved = await GallerySaver.saveImage({
        base64Data,
        fileName,
        album: "My Overtime",
      });
      return {
        target: "gallery",
        fileName: saved.fileName || fileName,
        uri: saved.uri,
      };
    }

    triggerBrowserDownload(blob, fileName);
    return {
      target: "downloads",
      fileName,
    };
  },

  /**
   * Saves a recorded video directly to the device's Gallery (Android MediaStore.Video)
   * or triggers a direct download on Web browsers.
   */
  async saveVideoToGallery(
    blob: Blob,
    options: { capturedAt: Date; mimeType?: string }
  ): Promise<GallerySaveResult> {
    const cleanMime = (options.mimeType || blob.type || "video/mp4").split(";")[0].trim();
    const extension: "mp4" | "webm" = cleanMime.includes("mp4") ? "mp4" : "webm";
    const fileName = buildVideoFileName(options.capturedAt, extension);

    if (Capacitor.isNativePlatform()) {
      const base64Data = await blobToBase64(blob);
      const saved = await GallerySaver.saveVideo({
        base64Data,
        fileName,
        mimeType: cleanMime || `video/${extension}`,
        album: "My Overtime",
      });
      return {
        target: "gallery",
        fileName: saved.fileName || fileName,
        uri: saved.uri,
      };
    }

    triggerBrowserDownload(blob, fileName);
    return {
      target: "downloads",
      fileName,
    };
  },

  /**
   * Shares the watermarked photograph through WhatsApp or system share sheet.
   */
  async sharePhoto(
    blob: Blob,
    options: {
      capturedAt: Date;
      saudiDateTime: string;
      locationText: string;
      mapsUrl?: string | null;
    }
  ): Promise<"shared" | "downloaded"> {
    const fileName = buildPhotoFileName(options.capturedAt);
    const locationPart = options.mapsUrl
      ? `${options.locationText}\n${options.mapsUrl}`
      : options.locationText;
    const shareText = `My Overtime\n${options.saudiDateTime}\n${locationPart}`;

    if (Capacitor.isNativePlatform()) {
      const base64 = await blobToBase64(blob);
      const cached = await Filesystem.writeFile({
        path: fileName,
        data: base64,
        directory: Directory.Cache,
      });

      await Share.share({
        title: "Photo",
        text: shareText,
        files: [cached.uri],
        dialogTitle: "Share",
      });
      return "shared";
    }

    const file = new File([blob], fileName, { type: "image/jpeg" });
    const canShareFiles =
      typeof navigator !== "undefined" &&
      typeof navigator.share === "function" &&
      (typeof navigator.canShare !== "function" || navigator.canShare({ files: [file] }));

    if (canShareFiles) {
      await navigator.share({
        files: [file],
        title: "Photo",
        text: shareText,
      });
      return "shared";
    }

    triggerBrowserDownload(blob, fileName);
    return "downloaded";
  },
};
