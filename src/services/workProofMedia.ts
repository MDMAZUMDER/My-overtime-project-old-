import { Capacitor } from "@capacitor/core";
import { Camera, CameraResultType, CameraSource } from "@capacitor/camera";
import { Geolocation } from "@capacitor/geolocation";
import {
  LocationErrorReason,
  WorkProofLocation,
  buildWorkProofLocation,
  computeWatermarkMetrics,
  formatSaudiDateTime,
  getExistingAppLogoDataUrl,
} from "../lib/workProofWatermark";

export type CameraPermissionOutcome = "granted" | "denied" | "unavailable";

export interface RearCameraStreamResult {
  stream: MediaStream;
  deviceId?: string;
  canSwitchCamera: boolean;
}

let nativeCameraPermissionCached = false;

/**
 * Ensures runtime camera permission is granted before opening live WebView camera stream.
 */
export async function ensureCameraPermission(): Promise<CameraPermissionOutcome> {
  if (Capacitor.isNativePlatform()) {
    if (nativeCameraPermissionCached) return "granted";
    try {
      const current = await Camera.checkPermissions();
      if (current.camera === "granted") {
        nativeCameraPermissionCached = true;
        return "granted";
      }
      const requested = await Camera.requestPermissions({ permissions: ["camera"] });
      if (requested.camera === "granted") {
        nativeCameraPermissionCached = true;
        return "granted";
      }
      return "denied";
    } catch (err) {
      console.warn("Native camera permission request failed:", err);
      return "denied";
    }
  }

  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    return "unavailable";
  }

  return "granted";
}

/**
 * Opens an in-app live camera stream using the rear camera by default.
 * Attaches stream immediately without blocking on enumerateDevices().
 */
export async function startInAppCameraStream(
  preferFacing: "environment" | "user" = "environment",
  onMetadata?: (info: { canSwitchCamera: boolean; replacementStream?: MediaStream }) => void
): Promise<RearCameraStreamResult> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    throw new Error("CAMERA_UNSUPPORTED");
  }

  try {
    const initialStream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: preferFacing },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
      },
      audio: false,
    });

    const currentTrack = initialStream.getVideoTracks()[0];
    const selectedDeviceId = currentTrack?.getSettings()?.deviceId;

    if (navigator.mediaDevices.enumerateDevices) {
      void navigator.mediaDevices
        .enumerateDevices()
        .then(async (devices) => {
          const videoInputs = devices.filter((d) => d.kind === "videoinput");
          const canSwitch = videoInputs.length > 1;

          if (preferFacing === "environment" && canSwitch) {
            const currentFacing = currentTrack?.getSettings()?.facingMode;
            const currentLabel = currentTrack?.label || "";
            const isExplicitFront =
              currentFacing === "user" || /front|user|selfie/i.test(currentLabel);
            if (isExplicitFront) {
              const rearDevice = videoInputs.find((d) =>
                /back|rear|environment/i.test(d.label)
              );
              if (rearDevice && rearDevice.deviceId !== selectedDeviceId) {
                const rearStream = await navigator.mediaDevices.getUserMedia({
                  video: {
                    deviceId: { exact: rearDevice.deviceId },
                    width: { ideal: 1920 },
                    height: { ideal: 1080 },
                  },
                  audio: false,
                });
                onMetadata?.({ canSwitchCamera: canSwitch, replacementStream: rearStream });
                return;
              }
            }
          }

          onMetadata?.({ canSwitchCamera: canSwitch });
        })
        .catch(() => {});
    }

    return {
      stream: initialStream,
      deviceId: selectedDeviceId,
      canSwitchCamera: false,
    };
  } catch (err: any) {
    const msg = String(err?.name || err?.message || err || "");
    if (
      err?.name === "NotAllowedError" ||
      err?.name === "PermissionDeniedError" ||
      /Permission denied|NotAllowedError/i.test(msg)
    ) {
      nativeCameraPermissionCached = false;
      throw new Error("CAMERA_PERMISSION_DENIED");
    }
    throw err;
  }
}

/**
 * Captures a crisp JPEG Blob directly from the live camera video frame for zero shutter lag.
 */
export async function captureLiveCameraBlob(
  videoEl: HTMLVideoElement,
  _stream: MediaStream
): Promise<Blob> {
  const width = videoEl.videoWidth || 1280;
  const height = videoEl.videoHeight || 720;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) {
    throw new Error("Unable to capture video frame.");
  }
  ctx.drawImage(videoEl, 0, 0, width, height);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Failed to encode camera frame."));
      },
      "image/jpeg",
      0.94
    );
  });
}

export interface RecordedVideoResult {
  blob: Blob;
  mimeType: string;
  width: number;
  height: number;
}

export interface VideoRecorderSession {
  stop: () => Promise<RecordedVideoResult>;
  cancel: () => void;
}

function getSupportedVideoMimeCandidates(): string[] {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return [];
  }
  // Prefer WebM first for reliable canvas.captureStream() encoding in Chromium/Android WebView
  const candidates = [
    "video/webm;codecs=vp8",
    "video/webm;codecs=vp9",
    "video/webm",
    "video/mp4;codecs=avc1.42E01E",
    "video/mp4;codecs=avc1",
    "video/mp4",
  ];
  return candidates.filter((type) => {
    try {
      return MediaRecorder.isTypeSupported(type);
    } catch {
      return false;
    }
  });
}

function createAndStartMediaRecorder(
  canvasStream: MediaStream | null,
  sourceStream: MediaStream,
  onDataAvailable: (ev: BlobEvent) => void
): { recorder: MediaRecorder; activeStream: MediaStream; selectedMimeType: string } {
  const mimeCandidates = getSupportedVideoMimeCandidates();
  const attempts: Array<{ stream: MediaStream; options?: MediaRecorderOptions; mime: string }> = [];

  if (canvasStream) {
    for (const mime of mimeCandidates) {
      attempts.push({
        stream: canvasStream,
        options: { mimeType: mime, videoBitsPerSecond: 2_500_000 },
        mime,
      });
      attempts.push({
        stream: canvasStream,
        options: { mimeType: mime },
        mime,
      });
    }
    attempts.push({ stream: canvasStream, mime: "" });
  }

  for (const mime of mimeCandidates) {
    attempts.push({
      stream: sourceStream,
      options: { mimeType: mime },
      mime,
    });
  }
  attempts.push({ stream: sourceStream, mime: "" });

  let lastError: unknown = null;
  for (const attempt of attempts) {
    try {
      const rec = attempt.options
        ? new MediaRecorder(attempt.stream, attempt.options)
        : new MediaRecorder(attempt.stream);
      rec.ondataavailable = onDataAvailable;
      rec.start(200);
      return {
        recorder: rec,
        activeStream: attempt.stream,
        selectedMimeType: rec.mimeType || attempt.mime || "video/webm",
      };
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError instanceof Error ? lastError : new Error("VIDEO_RECORDING_UNSUPPORTED");
}

/**
 * Starts recording a live watermarked video from the camera preview using Canvas + MediaRecorder.
 * Falls back cleanly across WebM/MP4 MIME types and raw camera MediaStream if needed.
 */
export function startWatermarkedVideoSession(
  videoEl: HTMLVideoElement,
  sourceStream: MediaStream,
  options: {
    getLocation: () => WorkProofLocation;
    use24h: boolean;
  }
): VideoRecorderSession {
  if (typeof MediaRecorder === "undefined") {
    throw new Error("VIDEO_RECORDING_UNSUPPORTED");
  }

  const rawW = videoEl.videoWidth || 1280;
  const rawH = videoEl.videoHeight || 720;
  const maxDim = 1280;
  const scale = Math.max(rawW, rawH) > maxDim ? maxDim / Math.max(rawW, rawH) : 1;
  // Ensure even dimensions for hardware H.264/VP8 video encoders on Android
  const width = Math.max(2, Math.round((rawW * scale) / 2) * 2);
  const height = Math.max(2, Math.round((rawH * scale) / 2) * 2);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { alpha: false });

  const logoImg = new Image();
  let logoReady = false;
  logoImg.onload = () => {
    logoReady = true;
  };
  logoImg.src = getExistingAppLogoDataUrl();

  const metrics = computeWatermarkMetrics(width, height);
  let rafId = 0;
  let stopped = false;

  const drawSingleFrame = () => {
    if (!ctx) return;
    if (videoEl.readyState >= 2) {
      ctx.drawImage(videoEl, 0, 0, width, height);

      const loc = options.getLocation();
      const saudiTime = formatSaudiDateTime(new Date(), options.use24h);
      const locationText = loc.available ? loc.displayText : "Location Unavailable";

      ctx.save();
      ctx.shadowColor = "rgba(0, 0, 0, 0.78)";
      ctx.shadowBlur = Math.max(2, Math.round(metrics.fontSize * 0.28));
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = Math.max(1, Math.round(metrics.fontSize * 0.08));

      if (logoReady) {
        ctx.drawImage(logoImg, metrics.logoX, metrics.logoY, metrics.logoSize, metrics.logoSize);
      }

      ctx.fillStyle = "#FFFFFF";
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      ctx.font = `600 ${metrics.fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
      ctx.fillText(saudiTime, metrics.textX, metrics.timeY, metrics.maxTextWidth);

      ctx.font = `500 ${Math.max(10, Math.round(metrics.fontSize * 0.94))}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
      ctx.fillText(locationText, metrics.textX, metrics.locationY, metrics.maxTextWidth);
      ctx.restore();
    }
  };

  const scheduleNextFrame = () => {
    if (stopped) return;
    drawSingleFrame();
    rafId = requestAnimationFrame(scheduleNextFrame);
  };

  let canvasStream: MediaStream | null = null;
  if (ctx && typeof canvas.captureStream === "function") {
    try {
      drawSingleFrame();
      canvasStream = canvas.captureStream(30);
    } catch {
      canvasStream = null;
    }
  }

  const chunks: BlobPart[] = [];
  let recorder: MediaRecorder;
  let activeStream: MediaStream;
  let selectedMimeType: string;

  try {
    const started = createAndStartMediaRecorder(canvasStream, sourceStream, (ev) => {
      if (ev.data && ev.data.size > 0) {
        chunks.push(ev.data);
      }
    });
    recorder = started.recorder;
    activeStream = started.activeStream;
    selectedMimeType = started.selectedMimeType;
  } catch (err) {
    if (canvasStream) {
      canvasStream.getTracks().forEach((t) => t.stop());
    }
    throw err;
  }

  if (activeStream === canvasStream) {
    rafId = requestAnimationFrame(scheduleNextFrame);
  } else if (canvasStream) {
    canvasStream.getTracks().forEach((t) => t.stop());
  }

  const cleanup = () => {
    stopped = true;
    if (rafId) cancelAnimationFrame(rafId);
    if (activeStream !== sourceStream) {
      activeStream.getTracks().forEach((t) => t.stop());
    }
  };

  return {
    stop: () =>
      new Promise<RecordedVideoResult>((resolve, reject) => {
        if (recorder.state === "inactive") {
          cleanup();
          const finalMime = recorder.mimeType || selectedMimeType || "video/webm";
          resolve({
            blob: new Blob(chunks, { type: finalMime }),
            mimeType: finalMime,
            width,
            height,
          });
          return;
        }

        recorder.onstop = () => {
          cleanup();
          const finalMime = recorder.mimeType || selectedMimeType || "video/webm";
          const blob = new Blob(chunks, { type: finalMime });
          resolve({
            blob,
            mimeType: finalMime,
            width,
            height,
          });
        };
        recorder.onerror = (ev: any) => {
          cleanup();
          reject(ev?.error || new Error("Video recording failed."));
        };

        try {
          if (recorder.state === "recording" && typeof recorder.requestData === "function") {
            try {
              recorder.requestData();
            } catch {
              // Ignore requestData issues on browsers that disallow it right before stop
            }
          }
          recorder.stop();
        } catch (err) {
          cleanup();
          reject(err);
        }
      }),
    cancel: () => {
      try {
        if (recorder.state !== "inactive") {
          recorder.ondataavailable = null;
          recorder.onstop = null;
          recorder.stop();
        }
      } catch {
        // Ignore stop errors on cancel
      } finally {
        cleanup();
      }
    },
  };
}

/**
 * Native Android camera fallback (strictly CameraSource.Camera — NEVER Photos/Gallery).
 * Only used if WebView live stream is blocked by hardware/driver limitations.
 */
export async function captureViaNativeRearCameraOnly(): Promise<Blob> {
  const photo = await Camera.getPhoto({
    quality: 95,
    allowEditing: false,
    resultType: CameraResultType.Uri,
    source: CameraSource.Camera,
    saveToGallery: false,
    correctOrientation: true,
  });

  if (!photo.webPath) {
    throw new Error("Camera did not return a captured image.");
  }

  const response = await fetch(photo.webPath);
  if (!response.ok) {
    throw new Error("Failed to read captured camera image.");
  }
  return response.blob();
}

function classifyLocationError(err: unknown): LocationErrorReason {
  const anyErr = err as { code?: number; message?: string } | null;
  if (anyErr && typeof anyErr.code === "number") {
    if (anyErr.code === 1) return "permission_denied";
    if (anyErr.code === 3) return "timeout";
    if (anyErr.code === 2) return "unavailable";
  }
  const msg = String(anyErr?.message || err || "");
  if (/denied|permission|policy/i.test(msg)) return "permission_denied";
  if (/timeout|timed out/i.test(msg)) return "timeout";
  return "unavailable";
}

function getWebPosition(options: PositionOptions): Promise<WorkProofLocation> {
  if (typeof navigator === "undefined" || !navigator.geolocation) {
    return Promise.resolve(buildWorkProofLocation(null, null, null, "unsupported"));
  }

  return new Promise<WorkProofLocation>((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve(
          buildWorkProofLocation(
            pos.coords.latitude,
            pos.coords.longitude,
            pos.coords.accuracy
          )
        );
      },
      (err) => {
        const reason = classifyLocationError(err);
        console.warn("Web geolocation error:", reason, err?.message || err);
        resolve(buildWorkProofLocation(null, null, null, reason));
      },
      options
    );
  });
}

async function getWebLocationWithFallback(): Promise<WorkProofLocation> {
  if (typeof navigator === "undefined" || !navigator.geolocation) {
    return buildWorkProofLocation(null, null, null, "unsupported");
  }

  // Stage 1: High-accuracy GPS fix (allows up to 15s cached warm fix for responsiveness)
  const highAccuracy = await getWebPosition({
    enableHighAccuracy: true,
    timeout: 5000,
    maximumAge: 15000,
  });

  if (
    highAccuracy.available ||
    highAccuracy.errorReason === "permission_denied" ||
    highAccuracy.errorReason === "unsupported"
  ) {
    return highAccuracy;
  }

  // Stage 2: Fused / Wi-Fi / Cell-tower fallback for indoor environments
  return getWebPosition({
    enableHighAccuracy: false,
    timeout: 7000,
    maximumAge: 60000,
  });
}

/**
 * Captures the actual device GPS coordinates at photo capture time.
 * Uses a 2-stage acquisition (high-accuracy GPS, then fused/network fallback indoors).
 * Never fabricates coordinates: returns "Location Unavailable" when denied or unavailable.
 */
export async function captureAccurateDeviceLocation(): Promise<WorkProofLocation> {
  if (Capacitor.isNativePlatform()) {
    try {
      const perms = await Geolocation.checkPermissions();
      if (perms.location !== "granted" && perms.coarseLocation !== "granted") {
        const requested = await Geolocation.requestPermissions({
          permissions: ["location", "coarseLocation"],
        });
        if (
          requested.location !== "granted" &&
          requested.coarseLocation !== "granted"
        ) {
          return buildWorkProofLocation(null, null, null, "permission_denied");
        }
      }

      try {
        const position = await Geolocation.getCurrentPosition({
          enableHighAccuracy: true,
          timeout: 5000,
          maximumAge: 15000,
        });

        return buildWorkProofLocation(
          position.coords.latitude,
          position.coords.longitude,
          position.coords.accuracy
        );
      } catch (highErr) {
        const reason = classifyLocationError(highErr);
        if (reason === "permission_denied") {
          return buildWorkProofLocation(null, null, null, "permission_denied");
        }

        // Stage 2: Fused / network location on native Android
        try {
          const coarsePos = await Geolocation.getCurrentPosition({
            enableHighAccuracy: false,
            timeout: 7000,
            maximumAge: 60000,
          });
          return buildWorkProofLocation(
            coarsePos.coords.latitude,
            coarsePos.coords.longitude,
            coarsePos.coords.accuracy
          );
        } catch (coarseErr) {
          console.warn("Native geolocation fallback to WebView:", coarseErr);
          const webFallback = await getWebLocationWithFallback();
          return webFallback.available
            ? webFallback
            : buildWorkProofLocation(
                null,
                null,
                null,
                classifyLocationError(coarseErr)
              );
        }
      }
    } catch (err) {
      const reason = classifyLocationError(err);
      console.warn("Native geolocation unavailable:", reason, err);
      if (reason === "permission_denied") {
        return buildWorkProofLocation(null, null, null, "permission_denied");
      }
      return getWebLocationWithFallback();
    }
  }

  return getWebLocationWithFallback();
}

/**
 * Continuously warms up and listens for live GPS coordinates while camera viewfinder is open.
 * Returns a cleanup function.
 */
export function watchDeviceLocation(
  onUpdate: (loc: WorkProofLocation) => void
): () => void {
  let cancelled = false;
  let webWatchId: number | null = null;
  let nativeWatchId: string | null = null;

  const startWebWatch = () => {
    if (cancelled || typeof navigator === "undefined" || !navigator.geolocation) {
      if (!cancelled) {
        onUpdate(buildWorkProofLocation(null, null, null, "unsupported"));
      }
      return;
    }

    webWatchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (cancelled) return;
        onUpdate(
          buildWorkProofLocation(
            pos.coords.latitude,
            pos.coords.longitude,
            pos.coords.accuracy
          )
        );
      },
      (err) => {
        if (cancelled) return;
        const reason = classifyLocationError(err);
        if (reason === "permission_denied") {
          onUpdate(buildWorkProofLocation(null, null, null, "permission_denied"));
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 10000,
      }
    );
  };

  if (Capacitor.isNativePlatform()) {
    (async () => {
      try {
        const perms = await Geolocation.checkPermissions();
        if (perms.location !== "granted" && perms.coarseLocation !== "granted") {
          const requested = await Geolocation.requestPermissions({
            permissions: ["location", "coarseLocation"],
          });
          if (
            requested.location !== "granted" &&
            requested.coarseLocation !== "granted"
          ) {
            if (!cancelled) {
              onUpdate(buildWorkProofLocation(null, null, null, "permission_denied"));
            }
            return;
          }
        }

        if (cancelled) return;
        // Fast initial network/cached fix so coordinates appear immediately indoors
        Geolocation.getCurrentPosition({
          enableHighAccuracy: false,
          timeout: 3000,
          maximumAge: 60000,
        })
          .then((quickPos) => {
            if (cancelled) return;
            onUpdate(
              buildWorkProofLocation(
                quickPos.coords.latitude,
                quickPos.coords.longitude,
                quickPos.coords.accuracy
              )
            );
          })
          .catch(() => {});

        nativeWatchId = await Geolocation.watchPosition(
          {
            enableHighAccuracy: true,
            timeout: 15000,
            maximumAge: 10000,
          },
          (position, err) => {
            if (cancelled) return;
            if (position) {
              onUpdate(
                buildWorkProofLocation(
                  position.coords.latitude,
                  position.coords.longitude,
                  position.coords.accuracy
                )
              );
            } else if (err) {
              const reason = classifyLocationError(err);
              if (reason === "permission_denied") {
                onUpdate(buildWorkProofLocation(null, null, null, "permission_denied"));
              }
            }
          }
        );
      } catch {
        startWebWatch();
      }
    })();
  } else {
    startWebWatch();
  }

  return () => {
    cancelled = true;
    if (webWatchId !== null && typeof navigator !== "undefined" && navigator.geolocation) {
      navigator.geolocation.clearWatch(webWatchId);
    }
    if (nativeWatchId !== null) {
      Geolocation.clearWatch({ id: nativeWatchId }).catch(() => {});
    }
  };
}
