import { useStrings } from "../hooks/useStrings";
import { useEffect, useState, useMemo } from "react";
import { StorageService } from "../services/storage";
import { UserProfile, OvertimeEntry } from "../types/app";
import { User, TrendingUp, Clock, Calendar as CalendarIcon, ChevronRight, MessageSquareText } from "lucide-react";
import { Link } from "react-router-dom";
import {
  calculateTotalStats,
  calculateEntryEarnings,
  getEffectiveEntryRate,
  formatDuration,
  parseLocalDate,
  formatDisplayDate,
} from "../lib/calculations";
import Logo from "../components/Logo";
import { Tooltip } from "../components/ui/Tooltip";
import { BANK_SMS_ROUTE } from "../modules/bank-sms";

export default function Dashboard() {
  const STRINGS = useStrings();
  const [profile, setProfile] = useState<UserProfile | null>(StorageService.getProfile());
  const [entries, setEntries] = useState<OvertimeEntry[]>(StorageService.getEntries());
  const [settings, setSettings] = useState(StorageService.getSettings());

  useEffect(() => {
    const handleEntriesChange = () => setEntries(StorageService.getEntries());
    window.addEventListener("entriesChanged", handleEntriesChange);
    return () => window.removeEventListener("entriesChanged", handleEntriesChange);
  }, []);

  useEffect(() => {
    const handleProfileChange = () => setProfile(StorageService.getProfile());
    window.addEventListener("profileChanged", handleProfileChange);
    return () => window.removeEventListener("profileChanged", handleProfileChange);
  }, []);

  useEffect(() => {
    const handleSettingsChange = () => setSettings(StorageService.getSettings());
    window.addEventListener("settingsChanged", handleSettingsChange);
    return () => window.removeEventListener("settingsChanged", handleSettingsChange);
  }, []);

  const stats = useMemo(() => {
    return calculateTotalStats(entries, settings);
  }, [entries, settings]);

  const formatDate = (dateStr: string) => {
    return formatDisplayDate(dateStr, settings.timeFormat.dateFormat);
  };

  const recentEntries = useMemo(() => {
    return [...entries]
      .sort((a, b) => parseLocalDate(b.date).getTime() - parseLocalDate(a.date).getTime())
      .slice(0, 4);
  }, [entries]);

  const activeProfile = profile;
  const rawName = activeProfile?.fullName?.trim();
  const hasCustomName = Boolean(rawName && rawName !== "User");
  const displayName = hasCustomName ? rawName! : STRINGS.dashboard.guest;
  const subtitleText =
    activeProfile?.designation?.trim() || activeProfile?.companyName?.trim() || "";
  const asciiInitial =
    hasCustomName && /^[A-Za-z0-9]/.test(rawName!)
      ? rawName!.charAt(0).toUpperCase()
      : "";

  return (
    <div className="space-y-8 pb-24">
      <header className="flex items-center justify-between gap-2 pt-1">
        <div className="min-w-0 shrink-0">
          <Logo iconSize={18} textSize="text-lg" />
        </div>
        <Link
          to="/profile"
          aria-label={STRINGS.profile.title}
          className="group flex items-center gap-2.5 min-w-0 rounded-2xl py-1 ps-2 pe-1 hover:bg-surface-variant/40 active:scale-[0.98] transition-all"
        >
          <div className="min-w-0 text-end">
            <p className="text-sm font-bold text-on-surface truncate leading-tight">
              {displayName}
            </p>
            {subtitleText && (
              <p className="text-[11px] font-medium text-on-surface-variant/75 truncate leading-tight mt-0.5">
                {subtitleText}
              </p>
            )}
          </div>
          <div className="relative w-10 h-10 rounded-full p-0.5 bg-gradient-to-br from-primary/60 via-primary/25 to-primary-container shadow-sm shrink-0 group-hover:from-primary group-hover:to-primary/50 transition-colors">
            <div className="w-full h-full rounded-full bg-surface flex items-center justify-center overflow-hidden">
              {activeProfile?.profilePhoto ? (
                <img
                  src={activeProfile.profilePhoto}
                  alt={displayName}
                  className="w-full h-full object-cover"
                />
              ) : asciiInitial ? (
                <div className="w-full h-full bg-gradient-to-br from-primary to-primary/80 text-on-primary flex items-center justify-center text-sm font-bold">
                  {asciiInitial}
                </div>
              ) : (
                <div className="w-full h-full bg-primary-container/70 text-primary flex items-center justify-center">
                  <User className="w-4.5 h-4.5" />
                </div>
              )}
            </div>
          </div>
        </Link>
      </header>

      <div className="grid grid-cols-2 gap-4">
        <Tooltip content={STRINGS.dashboard.totalHours} position="bottom" className="w-full">
          <div className="bg-primary-container p-5 rounded-3xl shadow-sm space-y-2 w-full text-left">
            <div className="flex items-center justify-between">
              <div className="p-2 bg-primary/10 rounded-xl">
                <Clock className="w-4 h-4 text-primary" />
              </div>
              <TrendingUp className="w-4 h-4 text-primary opacity-40" />
            </div>
            <div>
              <p className="text-on-primary-container text-xs font-medium opacity-70">
                {STRINGS.dashboard.totalHours}
              </p>
              <p className="text-on-primary-container text-2xl font-bold">
                {formatDuration(stats.totalHours, STRINGS.addEntry.hoursUnit, STRINGS.addEntry.minutesUnit)}
              </p>
            </div>
          </div>
        </Tooltip>
        <Tooltip content={STRINGS.dashboard.totalEarnings} position="bottom" className="w-full text-left">
          <div className="bg-secondary-container p-5 rounded-3xl shadow-sm space-y-2 w-full">
            <div className="flex items-center justify-between">
              <div className="p-2 bg-secondary/10 rounded-xl flex items-center justify-center w-8 h-8 font-bold text-secondary text-sm">
                {settings.overtime.currency}
              </div>
              <TrendingUp className="w-4 h-4 text-secondary opacity-40" />
            </div>
            <div>
              <p className="text-on-secondary-container text-xs font-medium opacity-70">
                {STRINGS.dashboard.totalEarnings}
              </p>
              <p className="text-on-secondary-container text-2xl font-bold">
                 {stats.totalEarnings.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </p>
            </div>
          </div>
        </Tooltip>
      </div>

      {stats.hourlyRate === 0 && (
        <Link to="/settings/overtime" className="block bg-amber-500/10 border border-amber-500/20 p-4 rounded-2xl flex items-center space-x-3">
          <div className="p-2 bg-amber-500/20 rounded-xl">
            <TrendingUp className="w-4 h-4 text-amber-500" />
          </div>
          <div className="flex-1">
            <p className="text-xs font-bold text-amber-500">{STRINGS.dashboard.rateNotSet}</p>
            <p className="text-[10px] text-amber-500/70">{STRINGS.dashboard.rateNotSetDesc}</p>
          </div>
          <ChevronRight className="w-4 h-4 text-amber-500" />
        </Link>
      )}

      <Link
        to={BANK_SMS_ROUTE}
        className="bg-surface-variant/30 border border-outline/10 p-4 rounded-2xl flex items-center justify-between hover:bg-surface-variant/50 active:scale-[0.99] transition-all"
      >
        <div className="flex items-center space-x-3">
          <div className="p-2 bg-primary/10 rounded-xl">
            <MessageSquareText className="w-4 h-4 text-primary" />
          </div>
          <span className="text-sm font-bold text-on-surface">Bank SMS</span>
        </div>
        <ChevronRight className="w-4 h-4 text-on-surface-variant/40" />
      </Link>

      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-on-surface">{STRINGS.dashboard.recentEntries}</h2>
          <Link to="/reports" state={{ activeTab: "all" }} className="text-xs font-bold text-primary uppercase tracking-wider">{STRINGS.dashboard.viewAll}</Link>
        </div>
        
        {recentEntries.length > 0 ? (
          <div className="space-y-3">
            {recentEntries.map((entry) => {
              const entryEarnings = calculateEntryEarnings(
                entry,
                getEffectiveEntryRate(entry, stats.hourlyRate)
              );
              return (
                <Link
                  key={entry.id}
                  to={`/edit/${entry.id}`}
                  className="bg-surface-variant/30 border border-outline/10 p-4 rounded-2xl flex items-center justify-between hover:bg-surface-variant/50 active:scale-[0.99] transition-all"
                >
                  <div className="flex items-center space-x-3">
                    <div className="p-2 bg-surface rounded-xl">
                      <CalendarIcon className="w-4 h-4 text-on-surface-variant opacity-60" />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-on-surface">
                        {formatDate(entry.date)}
                      </p>
                      <p className="text-[10px] text-on-surface-variant opacity-50">
                        {formatDuration(entry.hours, STRINGS.addEntry.hoursUnit, STRINGS.addEntry.minutesUnit)}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center space-x-2 text-right">
                    <p className="text-sm font-bold text-primary">
                      {settings.overtime.currency} {entryEarnings.toFixed(2)}
                    </p>
                    <ChevronRight className="w-4 h-4 text-on-surface-variant/40" />
                  </div>
                </Link>
              );
            })}
          </div>
        ) : (
          <div className="bg-surface-variant/20 border border-dashed border-outline/30 p-10 rounded-[32px] flex flex-col items-center justify-center text-on-surface-variant/40 space-y-4 text-center">
            <div className="w-16 h-16 bg-surface-variant/50 rounded-full flex items-center justify-center">
              <Clock className="w-8 h-8 opacity-20" />
            </div>
            <div>
              <p className="text-sm font-bold text-on-surface opacity-60">{STRINGS.dashboard.noRecentEntries}</p>
              <p className="text-xs opacity-40 mt-1">{STRINGS.dashboard.startTracking}</p>
            </div>
            <Link 
              to="/add" 
              className="px-6 py-2 bg-primary text-on-primary text-xs font-bold rounded-full shadow-lg shadow-primary/20 active:scale-95 transition-all"
            >
              {STRINGS.tabs.addEntry}
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}

