import { PointerEvent as ReactPointerEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Capacitor, registerPlugin } from "@capacitor/core";
import {
  AlertCircle,
  ArrowLeft,
  Camera,
  Check,
  ExternalLink,
  MapPin,
  RefreshCw,
  RotateCcw,
  SwitchCamera,
  X,
} from "lucide-react";
import { useStrings } from "../hooks/useStrings";
import { StorageService } from "../services/storage";
import {
  buildWorkProofLocation,
  formatSaudiDateTime,
  getExistingAppLogoDataUrl,
  renderWorkProofWatermark,
  WorkProofLocation,
} from "../lib/workProofWatermark";
import {
  captureAccurateDeviceLocation,
  captureLiveCameraBlob,
  captureViaNativeRearCameraOnly,
  ensureCameraPermission,
  startInAppCameraStream,
  startWatermarkedVideoSession,
  VideoRecorderSession,
  watchDeviceLocation,
} from "../services/workProofMedia";
import { WorkProofStorage } from "../services/workProofStorage";
import { cn } from "../lib/utils";

type CameraViewMode = "camera" | "preview";

interface VolumeShutterPlugin {
  setEnabled(options: { enabled: boolean }): Promise<void>;
}

const VolumeShutter = registerPlugin<VolumeShutterPlugin>("VolumeShutter");

type DraftCapture =
  | {
      kind: "photo";
      originalBlob: Blob;
      watermarkedBlob: Blob;
      originalUrl: string;
      watermarkedUrl: string;
      capturedAt: Date;
      saudiDateTime: string;
      location: WorkProofLocation;
      width: number;
      height: number;
    }
  | {
      kind: "video";
      videoBlob: Blob;
      videoUrl: string;
      mimeType: string;
      capturedAt: Date;
      saudiDateTime: string;
      location: WorkProofLocation;
      width: number;
      height: number;
    };

function formatRecordingTimer(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export default function WorkProofCamera() {
  const STRINGS = useStrings();
  const wpStrings = STRINGS.workProof;
  const navigate = useNavigate();
  const settings = useMemo(() => StorageService.getSettings(), []);
  const logoDataUrl = useMemo(() => getExistingAppLogoDataUrl(), []);

  const [mode, setMode] = useState<CameraViewMode>("camera");

  // Camera state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [canSwitchCamera, setCanSwitchCamera] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);

  // Hold-to-record video state
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const isRecordingRef = useRef(false);
  const pressActiveRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const handledViaPointerRef = useRef(false);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recorderSessionRef = useRef<VideoRecorderSession | null>(null);

  // Live HUD state (Saudi Time & GPS)
  const [liveClock, setLiveClock] = useState(() =>
    formatSaudiDateTime(new Date(), settings.timeFormat.use24h)
  );
  const [gpsStatus, setGpsStatus] = useState<"locating" | "ready" | "unavailable">("locating");
  const [liveLocation, setLiveLocation] = useState<WorkProofLocation>(() =>
    buildWorkProofLocation(null, null, null)
  );
  const liveLocationRef = useRef<WorkProofLocation>(liveLocation);
  const liveLocationAtRef = useRef<number>(0);

  // Post-capture preview state (in-memory only — never stored inside app)
  const [draft, setDraft] = useState<DraftCapture | null>(null);
  const [previewVariant, setPreviewVariant] = useState<"watermarked" | "original">("watermarked");
  const [isSaving, setIsSaving] = useState(false);
  const [toast, setToast] = useState<{ message: string; type: "success" | "error" } | null>(null);

  const showToast = useCallback((message: string, type: "success" | "error" = "success") => {
    setToast({ message, type });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const clearDraft = useCallback(() => {
    setDraft((prev) => {
      if (prev) {
        if (prev.kind === "photo") {
          URL.revokeObjectURL(prev.originalUrl);
          URL.revokeObjectURL(prev.watermarkedUrl);
        } else {
          URL.revokeObjectURL(prev.videoUrl);
        }
      }
      return null;
    });
    setPreviewVariant("watermarked");
  }, []);

  const cancelActiveRecording = useCallback(() => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    pressActiveRef.current = false;
    activePointerIdRef.current = null;
    handledViaPointerRef.current = false;
    isRecordingRef.current = false;
    setIsRecording(false);
    setRecordingSeconds(0);
    if (recorderSessionRef.current) {
      recorderSessionRef.current.cancel();
      recorderSessionRef.current = null;
    }
  }, []);

  const closeCameraView = useCallback(() => {
    cancelActiveRecording();
    stopCameraStream();
    clearDraft();
    if (typeof window !== "undefined" && window.history.state?.idx > 0) {
      navigate(-1);
    } else {
      navigate("/");
    }
  }, [cancelActiveRecording, clearDraft, navigate, stopCameraStream]);

  useEffect(() => {
    return () => {
      cancelActiveRecording();
      stopCameraStream();
      setDraft((prev) => {
        if (prev) {
          if (prev.kind === "photo") {
            URL.revokeObjectURL(prev.originalUrl);
            URL.revokeObjectURL(prev.watermarkedUrl);
          } else {
            URL.revokeObjectURL(prev.videoUrl);
          }
        }
        return null;
      });
    };
  }, [cancelActiveRecording, stopCameraStream]);

  const applyLiveLocation = useCallback((loc: WorkProofLocation) => {
    setLiveLocation(loc);
    if (loc.available) {
      liveLocationRef.current = loc;
      liveLocationAtRef.current = Date.now();
      setGpsStatus("ready");
    } else {
      setGpsStatus("unavailable");
    }
  }, []);

  // Live Saudi Arabia clock + continuous GPS warm-up while camera is active
  useEffect(() => {
    if (mode !== "camera") return;
    setLiveClock(formatSaudiDateTime(new Date(), settings.timeFormat.use24h));
    const timer = setInterval(() => {
      setLiveClock(formatSaudiDateTime(new Date(), settings.timeFormat.use24h));
    }, 1000);

    const stopWatch = watchDeviceLocation((loc) => {
      applyLiveLocation(loc);
    });

    return () => {
      clearInterval(timer);
      stopWatch();
    };
  }, [applyLiveLocation, mode, settings.timeFormat.use24h]);

  // Recording elapsed seconds timer
  useEffect(() => {
    if (!isRecording) {
      setRecordingSeconds(0);
      return;
    }
    const start = Date.now();
    const timer = setInterval(() => {
      setRecordingSeconds(Math.floor((Date.now() - start) / 1000));
    }, 250);
    return () => clearInterval(timer);
  }, [isRecording]);

  const refreshLiveGps = useCallback(async () => {
    setGpsStatus("locating");
    const loc = await captureAccurateDeviceLocation();
    applyLiveLocation(loc);
    if (!loc.available && loc.errorReason === "permission_denied") {
      showToast("Location permission denied — allow GPS in settings", "error");
    }
    return loc;
  }, [applyLiveLocation, showToast]);

  const openLiveCamera = useCallback(
    async (requestedFacing: "environment" | "user" = "environment") => {
      cancelActiveRecording();
      clearDraft();
      stopCameraStream();
      setMode("camera");
      setCameraReady(false);
      setCameraError(null);
      setPermissionDenied(false);

      try {
        const perm = await ensureCameraPermission();
        if (perm === "denied") {
          setPermissionDenied(true);
          setCameraError(wpStrings.cameraPermissionDenied);
          return;
        }
        if (perm === "unavailable") {
          setCameraError(wpStrings.cameraUnavailable);
          return;
        }

        const result = await startInAppCameraStream(
          requestedFacing,
          ({ canSwitchCamera: canSwitch, replacementStream }) => {
            setCanSwitchCamera(canSwitch);
            if (replacementStream) {
              if (streamRef.current && streamRef.current !== replacementStream) {
                streamRef.current.getTracks().forEach((t) => t.stop());
              }
              streamRef.current = replacementStream;
              if (videoRef.current) {
                videoRef.current.srcObject = replacementStream;
                videoRef.current.play().catch(() => {});
              }
            }
          }
        );

        streamRef.current = result.stream;
        setCanSwitchCamera(result.canSwitchCamera);
        setFacingMode(requestedFacing);
        setCameraReady(true);

        if (videoRef.current) {
          videoRef.current.srcObject = result.stream;
          videoRef.current.play().catch(() => {});
        }
      } catch (err: any) {
        const msg = String(err?.message || err || "");
        if (msg.includes("CAMERA_PERMISSION_DENIED")) {
          setPermissionDenied(true);
          setCameraError(wpStrings.cameraPermissionDenied);
        } else {
          setCameraError(wpStrings.cameraUnavailable);
        }
      }
    },
    [
      cancelActiveRecording,
      clearDraft,
      stopCameraStream,
      wpStrings.cameraPermissionDenied,
      wpStrings.cameraUnavailable,
    ]
  );

  // Open rear camera directly on mount
  const initializedRef = useRef(false);
  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;
    openLiveCamera("environment");
  }, [openLiveCamera]);

  // Attach stream once <video> mounts if cameraReady resolved before ref update
  useEffect(() => {
    if (mode === "camera" && videoRef.current && streamRef.current && !videoRef.current.srcObject) {
      videoRef.current.srcObject = streamRef.current;
      videoRef.current.play().catch(() => {});
    }
  }, [mode, cameraReady]);

  const processCapturedRawBlob = useCallback(
    async (originalBlob: Blob) => {
      const capturedAt = new Date();
      const recentLive =
        liveLocationRef.current.available && Date.now() - liveLocationAtRef.current < 60_000
          ? liveLocationRef.current
          : null;

      const finalLocation = recentLive
        ? recentLive
        : await Promise.race([
            captureAccurateDeviceLocation(),
            new Promise<WorkProofLocation>((resolve) =>
              setTimeout(() => resolve(liveLocationRef.current), 400)
            ),
          ]);

      const rendered = await renderWorkProofWatermark(originalBlob, {
        capturedAt,
        location: finalLocation.available ? finalLocation : buildWorkProofLocation(null, null, null),
        settings,
      });

      stopCameraStream();

      const originalUrl = URL.createObjectURL(originalBlob);
      const watermarkedUrl = URL.createObjectURL(rendered.watermarkedBlob);

      setDraft({
        kind: "photo",
        originalBlob,
        watermarkedBlob: rendered.watermarkedBlob,
        originalUrl,
        watermarkedUrl,
        capturedAt,
        saudiDateTime: rendered.saudiDateTime,
        location: rendered.location,
        width: rendered.width,
        height: rendered.height,
      });
      setPreviewVariant("watermarked");
      setMode("preview");
    },
    [settings, stopCameraStream]
  );

  const handleCapture = useCallback(async () => {
    if (!videoRef.current || !streamRef.current || isCapturing || isRecordingRef.current) return;
    setIsCapturing(true);
    try {
      const rawBlob = await captureLiveCameraBlob(videoRef.current, streamRef.current);
      await processCapturedRawBlob(rawBlob);
    } catch (err) {
      console.error("Camera capture failed:", err);
      showToast("Failed to capture photo. Please try again.", "error");
    } finally {
      setIsCapturing(false);
    }
  }, [isCapturing, processCapturedRawBlob, showToast]);

  const startVideoRecording = useCallback(() => {
    if (!videoRef.current || !streamRef.current || isRecordingRef.current || isCapturing) return;
    try {
      const session = startWatermarkedVideoSession(videoRef.current, streamRef.current, {
        getLocation: () => liveLocationRef.current,
        use24h: settings.timeFormat.use24h,
      });
      recorderSessionRef.current = session;
      isRecordingRef.current = true;
      setIsRecording(true);
    } catch (err) {
      console.error("Failed to start video recording:", err);
      isRecordingRef.current = false;
      setIsRecording(false);
      showToast("Video recording is not supported on this device.", "error");
    }
  }, [isCapturing, settings.timeFormat.use24h, showToast]);

  const stopVideoRecording = useCallback(async () => {
    const session = recorderSessionRef.current;
    recorderSessionRef.current = null;
    isRecordingRef.current = false;
    setIsRecording(false);

    if (!session) return;

    try {
      const result = await session.stop();
      if (!result.blob || result.blob.size === 0) {
        showToast("Hold the button longer to record video.", "error");
        return;
      }

      const capturedAt = new Date();
      const saudiDateTime = formatSaudiDateTime(capturedAt, settings.timeFormat.use24h);
      const loc = liveLocationRef.current.available
        ? liveLocationRef.current
        : buildWorkProofLocation(null, null, null);

      stopCameraStream();

      const videoUrl = URL.createObjectURL(result.blob);
      setDraft({
        kind: "video",
        videoBlob: result.blob,
        videoUrl,
        mimeType: result.mimeType,
        capturedAt,
        saudiDateTime,
        location: loc,
        width: result.width,
        height: result.height,
      });
      setMode("preview");
    } catch (err) {
      console.error("Failed to finish video recording:", err);
      showToast("Failed to save recorded video.", "error");
    }
  }, [settings.timeFormat.use24h, showToast, stopCameraStream]);

  const finishShutterPress = useCallback(
    (pointerId?: number) => {
      if (
        pointerId !== undefined &&
        activePointerIdRef.current !== null &&
        pointerId !== activePointerIdRef.current
      ) {
        return;
      }

      if (holdTimerRef.current) {
        clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
      if (!pressActiveRef.current) return;

      pressActiveRef.current = false;
      activePointerIdRef.current = null;
      handledViaPointerRef.current = true;
      setTimeout(() => {
        handledViaPointerRef.current = false;
      }, 400);

      if (isRecordingRef.current) {
        void stopVideoRecording();
      } else {
        void handleCapture();
      }
    },
    [handleCapture, stopVideoRecording]
  );

  const handleShutterPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== undefined && e.button !== 0) return;
    if (!cameraReady || Boolean(cameraError) || isCapturing || isRecordingRef.current) return;

    e.preventDefault();
    handledViaPointerRef.current = false;
    pressActiveRef.current = true;
    activePointerIdRef.current = e.pointerId;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unsupported on this synthetic/WebView event
    }

    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
    }
    holdTimerRef.current = setTimeout(() => {
      holdTimerRef.current = null;
      if (pressActiveRef.current) {
        startVideoRecording();
      }
    }, 350);
  };

  const handleShutterClick = () => {
    if (handledViaPointerRef.current) {
      handledViaPointerRef.current = false;
      return;
    }
    if (!cameraReady || Boolean(cameraError) || isCapturing || isRecordingRef.current) return;
    void handleCapture();
  };

  useEffect(() => {
    const onGlobalRelease = (ev: PointerEvent) => {
      if (pressActiveRef.current) {
        finishShutterPress(ev.pointerId);
      }
    };
    window.addEventListener("pointerup", onGlobalRelease);
    window.addEventListener("pointercancel", onGlobalRelease);
    return () => {
      window.removeEventListener("pointerup", onGlobalRelease);
      window.removeEventListener("pointercancel", onGlobalRelease);
    };
  }, [finishShutterPress]);

  const handleCaptureRef = useRef(handleCapture);
  useEffect(() => {
    handleCaptureRef.current = handleCapture;
  }, [handleCapture]);

  // Hardware Volume Up / Volume Down shutter support while camera is open
  useEffect(() => {
    const isCameraActive = mode === "camera" && !cameraError;

    const syncNativeVolumeShutter = (enabled: boolean) => {
      if (Capacitor.isNativePlatform()) {
        VolumeShutter.setEnabled({ enabled }).catch(() => {});
      }
    };

    syncNativeVolumeShutter(isCameraActive);
    if (!isCameraActive) return;

    const onVolumeShutter = () => {
      if (!isRecordingRef.current) {
        void handleCaptureRef.current();
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === "AudioVolumeUp" ||
        e.key === "AudioVolumeDown" ||
        e.key === "VolumeUp" ||
        e.key === "VolumeDown"
      ) {
        e.preventDefault();
        if (!isRecordingRef.current) {
          void handleCaptureRef.current();
        }
      }
    };

    const onVisibilityChange = () => {
      syncNativeVolumeShutter(document.visibilityState === "visible");
    };

    window.addEventListener("volumeShutterPress", onVolumeShutter);
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      syncNativeVolumeShutter(false);
      window.removeEventListener("volumeShutterPress", onVolumeShutter);
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [mode, cameraError]);

  const handleNativeCameraFallback = async () => {
    if (isCapturing) return;
    setIsCapturing(true);
    try {
      const rawBlob = await captureViaNativeRearCameraOnly();
      await processCapturedRawBlob(rawBlob);
    } catch (err: any) {
      const msg = String(err?.message || err || "");
      if (!/cancel/i.test(msg)) {
        showToast(wpStrings.cameraUnavailable, "error");
      }
    } finally {
      setIsCapturing(false);
    }
  };

  const handleRetake = () => {
    openLiveCamera(facingMode);
  };

  const handleSaveToGallery = async () => {
    if (!draft || isSaving) return;
    setIsSaving(true);
    try {
      const res =
        draft.kind === "photo"
          ? await WorkProofStorage.saveToGallery(draft.watermarkedBlob, {
              capturedAt: draft.capturedAt,
            })
          : await WorkProofStorage.saveVideoToGallery(draft.videoBlob, {
              capturedAt: draft.capturedAt,
              mimeType: draft.mimeType,
            });
      clearDraft();
      showToast(
        res.target === "gallery" ? wpStrings.savedToGallery : wpStrings.savedToDownloads,
        "success"
      );
      void openLiveCamera(facingMode);
    } catch (err) {
      console.error("Failed to save media to gallery:", err);
      showToast(wpStrings.saveFailed, "error");
    } finally {
      setIsSaving(false);
    }
  };

  // ==========================
  // MODE: POST-CAPTURE PREVIEW (PHOTO OR VIDEO)
  // ==========================
  if (mode === "preview" && draft) {
    return (
      <div className="space-y-5 pb-24">
        <header className="flex items-center justify-between gap-3">
          <div className="flex items-center space-x-3">
            <button
              type="button"
              onClick={handleRetake}
              className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center text-on-surface-variant hover:text-primary transition-colors"
            >
              <ArrowLeft className="w-6 h-6" />
            </button>
            <h1 className="text-xl font-bold text-on-surface">{wpStrings.title}</h1>
          </div>

          {draft.kind === "photo" && (
            <div className="flex items-center bg-surface-variant/60 p-1 rounded-xl">
              <button
                type="button"
                onClick={() => setPreviewVariant("watermarked")}
                className={cn(
                  "px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap",
                  previewVariant === "watermarked"
                    ? "bg-surface text-on-surface shadow-sm"
                    : "text-on-surface-variant"
                )}
              >
                {wpStrings.viewWatermarked}
              </button>
              <button
                type="button"
                onClick={() => setPreviewVariant("original")}
                className={cn(
                  "px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap",
                  previewVariant === "original"
                    ? "bg-surface text-on-surface shadow-sm"
                    : "text-on-surface-variant"
                )}
              >
                {wpStrings.viewOriginal}
              </button>
            </div>
          )}
        </header>

        <div className="rounded-3xl overflow-hidden bg-black border border-outline/10 shadow-sm">
          {draft.kind === "photo" ? (
            <img
              src={previewVariant === "watermarked" ? draft.watermarkedUrl : draft.originalUrl}
              alt="Photo preview"
              className="w-full max-h-[60vh] object-contain mx-auto"
            />
          ) : (
            <video
              src={draft.videoUrl}
              controls
              playsInline
              autoPlay
              loop
              className="w-full max-h-[60vh] object-contain mx-auto"
            />
          )}
        </div>

        {/* Unboxed Capture Metadata */}
        <div className="px-1 space-y-1 text-xs text-on-surface-variant">
          <p className="font-semibold text-on-surface tabular-nums">
            {draft.saudiDateTime}
          </p>
          <p className="flex flex-wrap items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5 text-primary shrink-0" />
            <span>
              {draft.location.available
                ? draft.location.displayText
                : wpStrings.locationUnavailable}
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              {draft.width} × {draft.height}
            </span>
            {draft.location.available && draft.location.mapsUrl && (
              <>
                <span aria-hidden="true">·</span>
                <a
                  href={draft.location.mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>{wpStrings.openInMaps}</span>
                </a>
              </>
            )}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3 pt-1">
          <button
            type="button"
            onClick={handleRetake}
            disabled={isSaving}
            className="min-h-[48px] py-3.5 px-4 rounded-2xl border border-outline/30 font-bold text-sm text-on-surface hover:bg-surface-variant/40 flex items-center justify-center gap-2 active:scale-95 transition-all"
          >
            <RotateCcw className="w-4 h-4" />
            <span className="whitespace-nowrap">{wpStrings.retake}</span>
          </button>

          <button
            type="button"
            onClick={handleSaveToGallery}
            disabled={isSaving}
            className="min-h-[48px] py-3.5 px-4 rounded-2xl font-bold text-sm flex items-center justify-center gap-2 active:scale-95 transition-all bg-primary text-on-primary shadow-lg shadow-primary/20 disabled:opacity-50"
          >
            <Check className="w-4 h-4" />
            <span className="whitespace-nowrap">
              {isSaving ? wpStrings.saving : wpStrings.savePhoto}
            </span>
          </button>
        </div>

        {toast && (
          <div
            className={cn(
              "fixed bottom-24 left-1/2 -translate-x-1/2 z-[250] px-4 py-2.5 rounded-2xl shadow-xl text-xs font-bold whitespace-nowrap",
              toast.type === "error"
                ? "bg-red-600 text-white"
                : "bg-on-surface text-surface"
            )}
          >
            {toast.message}
          </div>
        )}
      </div>
    );
  }

  // ==========================
  // MODE: LIVE CAMERA VIEWFINDER
  // ==========================
  return (
    <div className="fixed inset-0 z-[220] bg-black text-white flex flex-col">
      {/* Top Overlay Controls */}
      <div className="flex items-center justify-between px-4 pt-4 pb-2 z-10">
        <button
          type="button"
          onClick={closeCameraView}
          aria-label={STRINGS.common.cancel}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full bg-black/40 text-white active:scale-95 transition-transform"
        >
          <X className="w-6 h-6" />
        </button>

        {isRecording ? (
          <div className="flex items-center gap-2 px-3 py-1 rounded-full bg-red-600/90 text-white text-xs font-bold tabular-nums shadow-md">
            <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
            <span>REC {formatRecordingTimer(recordingSeconds)}</span>
          </div>
        ) : (
          <div />
        )}

        {canSwitchCamera && !isRecording ? (
          <button
            type="button"
            onClick={() =>
              openLiveCamera(facingMode === "environment" ? "user" : "environment")
            }
            aria-label="Switch Camera"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full bg-black/40 text-white active:scale-95 transition-transform"
          >
            <SwitchCamera className="w-5 h-5" />
          </button>
        ) : (
          <div className="min-w-[44px]" />
        )}
      </div>

      {/* Live Rear Camera Preview */}
      <div className="flex-1 relative flex items-center justify-center overflow-hidden">
        {cameraError ? (
          <div className="px-6 text-center max-w-sm space-y-4">
            <AlertCircle className="w-12 h-12 text-amber-400 mx-auto" />
            <p className="text-sm font-medium text-white/90 leading-relaxed">
              {cameraError}
            </p>
            <div className="flex flex-col gap-3">
              <button
                type="button"
                onClick={() => openLiveCamera("environment")}
                className="w-full min-h-[48px] px-5 py-3 rounded-2xl bg-white text-black font-bold text-sm active:scale-95 transition-transform"
              >
                {wpStrings.retryCamera}
              </button>
              {Capacitor.isNativePlatform() && !permissionDenied && (
                <button
                  type="button"
                  onClick={handleNativeCameraFallback}
                  className="w-full min-h-[48px] px-5 py-3 rounded-2xl border border-white/30 text-white font-semibold text-sm active:scale-95 transition-transform"
                >
                  {wpStrings.useNativeCamera}
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            <video
              ref={videoRef}
              playsInline
              autoPlay
              muted
              className="w-full h-full object-cover"
            />
            {/* Live Watermark Overlay inside Camera Frame */}
            <div className="absolute bottom-4 left-4 z-10 flex items-center gap-2.5 max-w-[calc(100%-2rem)] drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)]">
              <img
                src={logoDataUrl}
                alt=""
                aria-hidden="true"
                className="w-8 h-8 shrink-0 rounded-lg"
              />
              <div className="text-left text-xs leading-snug text-white">
                <p className="font-semibold tabular-nums">{liveClock}</p>
                <button
                  type="button"
                  onClick={() => refreshLiveGps()}
                  className="text-[11px] opacity-95 hover:opacity-100 active:scale-95 transition-all inline-flex items-center gap-1"
                >
                  <span>
                    {liveLocation.available
                      ? liveLocation.displayText
                      : gpsStatus === "unavailable"
                        ? wpStrings.locationUnavailable
                        : ""}
                  </span>
                  {gpsStatus === "unavailable" && (
                    <RefreshCw className="w-3 h-3 inline shrink-0" />
                  )}
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Bottom Ergonomic Thumb-Zone Shutter Bar */}
      <div className="px-6 pb-8 pt-4 bg-black flex flex-col items-center touch-none select-none">
        <div className="flex items-center justify-center gap-8">
          <button
            type="button"
            disabled={!cameraReady || Boolean(cameraError) || isCapturing}
            onPointerDown={handleShutterPointerDown}
            onPointerUp={(e) => finishShutterPress(e.pointerId)}
            onPointerCancel={(e) => finishShutterPress(e.pointerId)}
            onClick={handleShutterClick}
            onContextMenu={(e) => e.preventDefault()}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                void handleCapture();
              }
            }}
            aria-label={wpStrings.capturePhoto}
            className={cn(
              "w-20 h-20 rounded-full border-4 flex items-center justify-center transition-all touch-none select-none disabled:opacity-40",
              isRecording
                ? "border-red-500 scale-110"
                : "border-white active:scale-90"
            )}
          >
            <div
              className={cn(
                "pointer-events-none flex items-center justify-center transition-all",
                isRecording
                  ? "w-8 h-8 rounded-lg bg-red-500"
                  : "w-16 h-16 rounded-full bg-white"
              )}
            >
              {!isRecording && <Camera className="w-6 h-6 text-black pointer-events-none" />}
            </div>
          </button>
        </div>
      </div>

      {toast && (
        <div
          className={cn(
            "fixed bottom-28 left-1/2 -translate-x-1/2 z-[250] px-4 py-2.5 rounded-2xl shadow-xl text-xs font-bold whitespace-nowrap",
            toast.type === "error"
              ? "bg-red-600 text-white"
              : "bg-on-surface text-surface"
          )}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
