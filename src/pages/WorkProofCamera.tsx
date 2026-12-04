import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Capacitor } from "@capacitor/core";
import {
  AlertCircle,
  ArrowLeft,
  Camera,
  Check,
  ExternalLink,
  Loader2,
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
  renderWorkProofWatermark,
  WorkProofLocation,
} from "../lib/workProofWatermark";
import {
  captureAccurateDeviceLocation,
  captureLiveCameraBlob,
  captureViaNativeRearCameraOnly,
  ensureCameraPermission,
  startInAppCameraStream,
  watchDeviceLocation,
} from "../services/workProofMedia";
import { WorkProofStorage } from "../services/workProofStorage";
import { cn } from "../lib/utils";

type CameraViewMode = "camera" | "preview";

interface DraftCapture {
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

export default function WorkProofCamera() {
  const STRINGS = useStrings();
  const wpStrings = STRINGS.workProof;
  const navigate = useNavigate();
  const settings = useMemo(() => StorageService.getSettings(), []);

  const [mode, setMode] = useState<CameraViewMode>("camera");

  // Camera state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [canSwitchCamera, setCanSwitchCamera] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(true);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);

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
  const [savedToGallery, setSavedToGallery] = useState(false);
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
        URL.revokeObjectURL(prev.originalUrl);
        URL.revokeObjectURL(prev.watermarkedUrl);
      }
      return null;
    });
    setPreviewVariant("watermarked");
    setSavedToGallery(false);
  }, []);

  const closeCameraView = useCallback(() => {
    stopCameraStream();
    clearDraft();
    if (typeof window !== "undefined" && window.history.state?.idx > 0) {
      navigate(-1);
    } else {
      navigate("/");
    }
  }, [clearDraft, navigate, stopCameraStream]);

  useEffect(() => {
    return () => {
      stopCameraStream();
      setDraft((prev) => {
        if (prev) {
          URL.revokeObjectURL(prev.originalUrl);
          URL.revokeObjectURL(prev.watermarkedUrl);
        }
        return null;
      });
    };
  }, [stopCameraStream]);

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
      clearDraft();
      stopCameraStream();
      setMode("camera");
      setCameraStarting(true);
      setCameraError(null);
      setPermissionDenied(false);

      // Warm up GPS concurrently without delaying camera preview
      refreshLiveGps();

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

        const result = await startInAppCameraStream(requestedFacing);
        streamRef.current = result.stream;
        setCanSwitchCamera(result.canSwitchCamera);
        setFacingMode(requestedFacing);

        if (videoRef.current) {
          videoRef.current.srcObject = result.stream;
          await videoRef.current.play().catch(() => {});
        }
      } catch (err: any) {
        const msg = String(err?.message || err || "");
        if (msg.includes("CAMERA_PERMISSION_DENIED")) {
          setPermissionDenied(true);
          setCameraError(wpStrings.cameraPermissionDenied);
        } else {
          setCameraError(wpStrings.cameraUnavailable);
        }
      } finally {
        setCameraStarting(false);
      }
    },
    [
      clearDraft,
      refreshLiveGps,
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

  // Attach stream once <video> mounts if cameraStarting resolved before ref update
  useEffect(() => {
    if (mode === "camera" && videoRef.current && streamRef.current && !videoRef.current.srcObject) {
      videoRef.current.srcObject = streamRef.current;
      videoRef.current.play().catch(() => {});
    }
  }, [mode, cameraStarting]);

  const processCapturedRawBlob = useCallback(
    async (originalBlob: Blob) => {
      const capturedAt = new Date();
      const recentLive =
        liveLocationRef.current.available && Date.now() - liveLocationAtRef.current < 30_000
          ? liveLocationRef.current
          : null;

      const freshLoc = recentLive
        ? await Promise.race([
            captureAccurateDeviceLocation(),
            new Promise<WorkProofLocation>((resolve) =>
              setTimeout(() => resolve(recentLive), 1800)
            ),
          ])
        : await captureAccurateDeviceLocation();

      const finalLocation = freshLoc.available
        ? freshLoc
        : recentLive || liveLocationRef.current;

      const rendered = await renderWorkProofWatermark(originalBlob, {
        capturedAt,
        location: finalLocation.available ? finalLocation : buildWorkProofLocation(null, null, null),
        settings,
      });

      stopCameraStream();

      const originalUrl = URL.createObjectURL(originalBlob);
      const watermarkedUrl = URL.createObjectURL(rendered.watermarkedBlob);

      setDraft({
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
      setSavedToGallery(false);
      setMode("preview");
    },
    [settings, stopCameraStream]
  );

  const handleCapture = async () => {
    if (!videoRef.current || !streamRef.current || isCapturing) return;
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
  };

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
    if (!draft || isSaving || savedToGallery) return;
    setIsSaving(true);
    try {
      const res = await WorkProofStorage.saveToGallery(draft.watermarkedBlob, {
        capturedAt: draft.capturedAt,
      });
      setSavedToGallery(true);
      showToast(
        res.target === "gallery" ? wpStrings.savedToGallery : wpStrings.savedToDownloads,
        "success"
      );
    } catch (err) {
      console.error("Failed to save photo to gallery:", err);
      showToast(wpStrings.saveFailed, "error");
    } finally {
      setIsSaving(false);
    }
  };

  // ==========================
  // MODE: POST-CAPTURE PREVIEW (RETAKE / SAVE TO GALLERY)
  // ==========================
  if (mode === "preview" && draft) {
    const activeUrl =
      previewVariant === "watermarked" ? draft.watermarkedUrl : draft.originalUrl;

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
        </header>

        <div className="rounded-3xl overflow-hidden bg-black border border-outline/10 shadow-sm">
          <img
            src={activeUrl}
            alt="Photo preview"
            className="w-full max-h-[60vh] object-contain mx-auto"
          />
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
                ? `${draft.location.displayText}${draft.location.accuracyMeters !== null ? ` · ±${draft.location.accuracyMeters}m` : ""}`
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
            disabled={isSaving || savedToGallery}
            className={cn(
              "min-h-[48px] py-3.5 px-4 rounded-2xl font-bold text-sm flex items-center justify-center gap-2 active:scale-95 transition-all",
              savedToGallery
                ? "bg-emerald-600 text-white shadow-lg shadow-emerald-600/20"
                : "bg-primary text-on-primary shadow-lg shadow-primary/20 disabled:opacity-50"
            )}
          >
            {isSaving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Check className="w-4 h-4" />
            )}
            <span className="whitespace-nowrap">
              {isSaving
                ? wpStrings.saving
                : savedToGallery
                  ? wpStrings.savedToGallery
                  : wpStrings.savePhoto}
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

        <div className="text-right text-xs leading-tight drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]">
          <p className="font-semibold tabular-nums">{liveClock}</p>
          <button
            type="button"
            onClick={() => refreshLiveGps()}
            className="text-[11px] opacity-90 hover:opacity-100 active:scale-95 transition-all inline-flex items-center gap-1"
          >
            <span>
              {gpsStatus === "locating"
                ? wpStrings.gpsLocating
                : liveLocation.available
                  ? `${liveLocation.displayText}${liveLocation.accuracyMeters !== null ? ` · ±${liveLocation.accuracyMeters}m` : ""}`
                  : wpStrings.locationUnavailable}
            </span>
            {gpsStatus === "unavailable" && (
              <RefreshCw className="w-3 h-3 inline shrink-0" />
            )}
          </button>
        </div>

        {canSwitchCamera ? (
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
            {cameraStarting && (
              <div className="absolute inset-0 bg-black/60 flex items-center justify-center">
                <Loader2 className="w-10 h-10 text-white animate-spin" />
              </div>
            )}
          </>
        )}
      </div>

      {/* Bottom Ergonomic Thumb-Zone Shutter Bar */}
      <div className="px-6 pb-8 pt-4 bg-black flex flex-col items-center">
        <div className="flex items-center justify-center gap-8">
          <button
            type="button"
            disabled={cameraStarting || Boolean(cameraError) || isCapturing}
            onClick={handleCapture}
            aria-label={wpStrings.capturePhoto}
            className="w-20 h-20 rounded-full border-4 border-white flex items-center justify-center active:scale-90 transition-transform disabled:opacity-40"
          >
            <div className="w-16 h-16 rounded-full bg-white flex items-center justify-center">
              {isCapturing ? (
                <Loader2 className="w-6 h-6 text-black animate-spin" />
              ) : (
                <Camera className="w-6 h-6 text-black" />
              )}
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
