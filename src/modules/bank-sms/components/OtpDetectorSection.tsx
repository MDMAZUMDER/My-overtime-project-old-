import { Check, Copy, KeyRound, Trash2 } from "lucide-react";
import { DetectedOtp } from "../types";

interface OtpDetectorSectionProps {
  latestOtp: DetectedOtp | null;
  onManualCopyOtp: () => void;
  onClearOtp: () => void;
}

function formatOtpTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return "";
  }
}

export function OtpDetectorSection({
  latestOtp,
  onManualCopyOtp,
  onClearOtp,
}: OtpDetectorSectionProps) {
  return (
    <section className="bg-surface-variant/30 border border-outline/10 p-5 rounded-3xl space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="p-2 bg-secondary/15 rounded-xl text-secondary">
            <KeyRound className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-on-surface">OTP Detector</h2>
            <p className="text-[11px] text-on-surface-variant opacity-75">
              Selected senders only · Manual copy only · Never saved
            </p>
          </div>
        </div>
      </div>

      {latestOtp ? (
        <div className="bg-surface border border-outline/15 rounded-2xl p-4 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-medium text-on-surface-variant">
                OTP from {latestOtp.sender}
              </p>
              <p className="text-3xl font-extrabold text-primary font-mono tracking-[0.2em] mt-1">
                {latestOtp.otp}
              </p>
            </div>
            <span className="text-[11px] text-on-surface-variant tabular-nums">
              {formatOtpTime(latestOtp.detectedAt)}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onManualCopyOtp}
              className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-primary text-on-primary text-xs font-bold flex items-center justify-center gap-2 active:scale-95 transition-all"
            >
              {latestOtp.copiedManually ? (
                <>
                  <Check className="w-4 h-4" />
                  <span>OTP Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4" />
                  <span>Copy OTP</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onClearOtp}
              aria-label="Clear temporary OTP"
              className="min-h-[44px] px-4 py-2.5 rounded-xl border border-outline/30 text-xs font-semibold text-on-surface hover:bg-surface-variant/40 flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="bg-surface/60 border border-dashed border-outline/20 rounded-2xl p-5 text-center space-y-1">
          <p className="text-sm font-semibold text-on-surface opacity-70">
            No OTP detected yet
          </p>
          <p className="text-xs text-on-surface-variant opacity-60">
            OTPs from selected senders appear only temporarily in memory and are never copied automatically.
          </p>
        </div>
      )}
    </section>
  );
}
