import { AppSettings } from "../types/app";

export type LocationErrorReason =
  | "permission_denied"
  | "timeout"
  | "unavailable"
  | "unsupported";

export interface WorkProofLocation {
  available: boolean;
  latitude: number | null;
  longitude: number | null;
  accuracyMeters: number | null;
  mapsUrl: string | null;
  displayText: string;
  errorReason?: LocationErrorReason;
}

export interface WatermarkLayoutMetrics {
  width: number;
  height: number;
  margin: number;
  fontSize: number;
  lineHeight: number;
  logoSize: number;
  gap: number;
  logoX: number;
  logoY: number;
  textX: number;
  timeY: number;
  locationY: number;
  maxTextWidth: number;
}

export interface RenderedWatermarkResult {
  watermarkedBlob: Blob;
  width: number;
  height: number;
  contentHash: string;
  saudiDateTime: string;
  location: WorkProofLocation;
  metrics: WatermarkLayoutMetrics;
}

export const EXISTING_APP_LOGO_SVG = `<svg viewBox="0 0 100 100" width="100" height="100" fill="none" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="otLogoGrad" x1="0" y1="0" x2="100" y2="100" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#6750A4" />
      <stop offset="100%" stop-color="#4F378B" />
    </linearGradient>
  </defs>
  <rect width="100" height="100" rx="22" fill="url(#otLogoGrad)" />
  <circle cx="50" cy="50" r="38" stroke="white" stroke-width="7.5" stroke-opacity="0.22" />
  <path d="M50 26V50L64 64" stroke="white" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round" />
  <path d="M68 31L82 17M82 17H72M82 17V27" stroke="white" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" />
  <circle cx="50" cy="50" r="4" fill="white" />
</svg>`;

export function getExistingAppLogoDataUrl(): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(EXISTING_APP_LOGO_SVG)}`;
}

/**
 * Formats an exact capture Date in Saudi Arabia local timezone (Asia/Riyadh, UTC+3).
 * Uses Intl.DateTimeFormat.formatToParts with an explicit Gregorian calendar so output
 * is deterministic across browsers, Android WebView, and Node.
 */
export function formatSaudiDateTime(date: Date = new Date(), use24h: boolean = false): string {
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Riyadh",
    calendar: "gregory",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: !use24h,
  });

  const parts = formatter.formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value || "";

  const day = get("day");
  const month = get("month");
  const year = get("year");
  const hour = get("hour");
  const minute = get("minute");
  const second = get("second");
  const dayPeriod = get("dayPeriod").toUpperCase();

  const timePart = use24h
    ? `${hour}:${minute}:${second}`
    : `${hour}:${minute}:${second} ${dayPeriod}`;

  return `${day}/${month}/${year}, ${timePart} (KSA)`;
}

export function buildWorkProofLocation(
  latitude: number | null | undefined,
  longitude: number | null | undefined,
  accuracyMeters?: number | null,
  errorReason?: LocationErrorReason
): WorkProofLocation {
  const validLat =
    typeof latitude === "number" && Number.isFinite(latitude) && latitude >= -90 && latitude <= 90;
  const validLng =
    typeof longitude === "number" && Number.isFinite(longitude) && longitude >= -180 && longitude <= 180;

  if (!validLat || !validLng) {
    return {
      available: false,
      latitude: null,
      longitude: null,
      accuracyMeters: null,
      mapsUrl: null,
      displayText: "Location Unavailable",
      ...(errorReason ? { errorReason } : {}),
    };
  }

  const latFixed = latitude.toFixed(6);
  const lngFixed = longitude.toFixed(6);

  return {
    available: true,
    latitude: Number(latFixed),
    longitude: Number(lngFixed),
    accuracyMeters:
      typeof accuracyMeters === "number" && Number.isFinite(accuracyMeters) && accuracyMeters >= 0
        ? Math.round(accuracyMeters)
        : null,
    mapsUrl: `https://www.google.com/maps?q=${latFixed},${lngFixed}`,
    displayText: `${latFixed}, ${lngFixed}`,
  };
}

/**
 * Computes responsive corner coordinates and typography metrics for any image aspect ratio
 * (portrait, landscape, square, HD, 4K) while keeping the watermark compact in one corner
 * without obstructing the central subject.
 */
export function computeWatermarkMetrics(width: number, height: number): WatermarkLayoutMetrics {
  const safeWidth = Math.max(1, Math.round(width));
  const safeHeight = Math.max(1, Math.round(height));
  const shortEdge = Math.min(safeWidth, safeHeight);

  const margin = Math.max(12, Math.round(shortEdge * 0.024));
  const fontSize = Math.max(11, Math.min(64, Math.round(shortEdge * 0.022)));
  const lineHeight = Math.max(14, Math.round(fontSize * 1.35));
  const logoSize = Math.max(24, Math.round(lineHeight * 2.0));
  const gap = Math.max(8, Math.round(fontSize * 0.6));

  const logoX = margin;
  const logoY = safeHeight - margin - logoSize;
  const textX = logoX + logoSize + gap;

  // Vertically align the two text lines cleanly beside the 1:1 logo
  const textBlockHeight = lineHeight * 2;
  const textTop = logoY + (logoSize - textBlockHeight) / 2;
  const timeY = Math.round(textTop + lineHeight * 0.42);
  const locationY = Math.round(timeY + lineHeight);
  const maxTextWidth = Math.max(80, safeWidth - textX - margin);

  return {
    width: safeWidth,
    height: safeHeight,
    margin,
    fontSize,
    lineHeight,
    logoSize,
    gap,
    logoX,
    logoY,
    textX,
    timeY,
    locationY,
    maxTextWidth,
  };
}

function loadImageFromSrc(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to decode image for watermarking."));
    img.src = src;
  });
}

export async function computeBlobSha256(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const digest = await crypto.subtle.digest("SHA-256", buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }

  // Deterministic lightweight fallback hash if crypto.subtle is unavailable
  const bytes = new Uint8Array(buffer);
  let hash = 2166136261;
  for (let i = 0; i < bytes.length; i += Math.max(1, Math.floor(bytes.length / 4096))) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 16777619);
  }
  return `fnv-${(hash >>> 0).toString(16)}-${bytes.length}`;
}

export async function renderWorkProofWatermark(
  sourceBlob: Blob,
  options: {
    capturedAt: Date;
    location: WorkProofLocation;
    settings?: AppSettings;
  }
): Promise<RenderedWatermarkResult> {
  const objectUrl = URL.createObjectURL(sourceBlob);
  try {
    const [photoImg, logoImg] = await Promise.all([
      loadImageFromSrc(objectUrl),
      loadImageFromSrc(getExistingAppLogoDataUrl()),
    ]);

    const naturalWidth = photoImg.naturalWidth || photoImg.width;
    const naturalHeight = photoImg.naturalHeight || photoImg.height;

    // Preserve original resolution cleanly; only cap extreme >4096px dimensions to prevent mobile WebView OOM
    const maxCanvasDim = 4096;
    const scale =
      Math.max(naturalWidth, naturalHeight) > maxCanvasDim
        ? maxCanvasDim / Math.max(naturalWidth, naturalHeight)
        : 1;

    const canvasWidth = Math.max(1, Math.round(naturalWidth * scale));
    const canvasHeight = Math.max(1, Math.round(naturalHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = canvasWidth;
    canvas.height = canvasHeight;

    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) {
      throw new Error("Canvas 2D context is unavailable.");
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(photoImg, 0, 0, canvasWidth, canvasHeight);

    const metrics = computeWatermarkMetrics(canvasWidth, canvasHeight);
    const use24h = Boolean(options.settings?.timeFormat?.use24h);
    const saudiDateTime = formatSaudiDateTime(options.capturedAt, use24h);
    const locationText = options.location.available
      ? options.location.displayText
      : "Location Unavailable";

    // Draw ONLY the 3 transparent watermark elements directly onto the photo:
    // 1. Existing My Overtime logo (1:1 aspect ratio)
    // 2. Saudi Arabia date & time (Asia/Riyadh)
    // 3. Actual GPS coordinates or "Location Unavailable"
    // Zero background box, zero panel, zero banner, zero footer.
    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.78)";
    ctx.shadowBlur = Math.max(2, Math.round(metrics.fontSize * 0.28));
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = Math.max(1, Math.round(metrics.fontSize * 0.08));

    ctx.drawImage(
      logoImg,
      metrics.logoX,
      metrics.logoY,
      metrics.logoSize,
      metrics.logoSize
    );

    ctx.fillStyle = "#FFFFFF";
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";

    // Line 1: Saudi Date & Time
    ctx.font = `600 ${metrics.fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    ctx.fillText(saudiDateTime, metrics.textX, metrics.timeY, metrics.maxTextWidth);

    // Line 2: GPS Coordinates or Location Unavailable
    ctx.font = `500 ${Math.max(10, Math.round(metrics.fontSize * 0.94))}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    ctx.fillText(locationText, metrics.textX, metrics.locationY, metrics.maxTextWidth);
    ctx.restore();

    const watermarkedBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error("Failed to encode watermarked JPEG."));
        },
        "image/jpeg",
        0.94
      );
    });

    const contentHash = await computeBlobSha256(watermarkedBlob);

    return {
      watermarkedBlob,
      width: canvasWidth,
      height: canvasHeight,
      contentHash,
      saudiDateTime,
      location: options.location,
      metrics,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
