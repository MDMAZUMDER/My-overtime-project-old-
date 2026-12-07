import { Capacitor } from "@capacitor/core";
import { Camera, CameraResultType, CameraSource } from "@capacitor/camera";
import { Geolocation } from "@capacitor/geolocation";
import {
  LocationErrorReason,
  WorkProofLocation,
  buildWorkProofLocation,
} from "../lib/workProofWatermark";

export type CameraPermissionOutcome = "granted" | "denied" | "unavailable";

export interface RearCameraStreamResult {
  stream: MediaStream;
  deviceId?: string;
  canSwitchCamera: boolean;
}

/**
 * Ensures runtime camera permission is granted before opening live WebView camera stream.
 */
export async function ensureCameraPermission(): Promise<CameraPermissionOutcome> {
  if (Capacitor.isNativePlatform()) {
    try {
      const current = await Camera.checkPermissions();
      if (current.camera === "granted") return "granted";
      const requested = await Camera.requestPermissions({ permissions: ["camera"] });
      if (requested.camera === "granted") return "granted";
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
 * Never opens gallery or file pickers.
 */
export async function startInAppCameraStream(
  preferFacing: "environment" | "user" = "environment"
): Promise<RearCameraStreamResult> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    throw new Error("CAMERA_UNSUPPORTED");
  }

  let selectedDeviceId: string | undefined;
  let canSwitchCamera = false;

  try {
    const initialStream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: preferFacing },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
      },
      audio: false,
    });

    // Check enumerated video inputs to support optional front/rear switch if multiple lenses exist
    if (navigator.mediaDevices.enumerateDevices) {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = devices.filter((d) => d.kind === "videoinput");
      canSwitchCamera = videoInputs.length > 1;

      const currentTrack = initialStream.getVideoTracks()[0];
      selectedDeviceId = currentTrack?.getSettings()?.deviceId;

      // On Android devices with multiple lenses, only switch if the active track is explicitly front-facing
      if (preferFacing === "environment" && videoInputs.length > 1) {
        const currentFacing = currentTrack?.getSettings()?.facingMode;
        const currentLabel = currentTrack?.label || "";
        const isExplicitFront =
          currentFacing === "user" || /front|user|selfie/i.test(currentLabel);
        if (isExplicitFront) {
          const rearDevice = videoInputs.find((d) =>
            /back|rear|environment/i.test(d.label)
          );
          if (rearDevice && rearDevice.deviceId !== selectedDeviceId) {
            initialStream.getTracks().forEach((t) => t.stop());
            const rearStream = await navigator.mediaDevices.getUserMedia({
              video: {
                deviceId: { exact: rearDevice.deviceId },
                width: { ideal: 1920 },
                height: { ideal: 1080 },
              },
              audio: false,
            });
            return {
              stream: rearStream,
              deviceId: rearDevice.deviceId,
              canSwitchCamera,
            };
          }
        }
      }
    }

    return {
      stream: initialStream,
      deviceId: selectedDeviceId,
      canSwitchCamera,
    };
  } catch (err: any) {
    const msg = String(err?.name || err?.message || err || "");
    if (
      err?.name === "NotAllowedError" ||
      err?.name === "PermissionDeniedError" ||
      /Permission denied|NotAllowedError/i.test(msg)
    ) {
      throw new Error("CAMERA_PERMISSION_DENIED");
    }
    throw err;
  }
}

/**
 * Captures a high-quality JPEG Blob directly from the live camera stream.
 * Uses ImageCapture.takePhoto when available for full camera resolution,
 * with instant canvas frame capture fallback.
 */
export async function captureLiveCameraBlob(
  videoEl: HTMLVideoElement,
  stream: MediaStream
): Promise<Blob> {
  const track = stream.getVideoTracks()[0];

  // Try ImageCapture API for full native sensor photo when supported
  const ImageCaptureCtor = (window as any).ImageCapture;
  if (track && typeof ImageCaptureCtor === "function") {
    try {
      const imageCapture = new ImageCaptureCtor(track);
      if (typeof imageCapture.takePhoto === "function") {
        const photoBlob: Blob = await imageCapture.takePhoto();
        if (photoBlob && photoBlob.size > 0) {
          return photoBlob;
        }
      }
    } catch (e) {
      console.warn("ImageCapture.takePhoto fallback to video frame:", e);
    }
  }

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
      0.95
    );
  });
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
