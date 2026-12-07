import { useState, useEffect, useMemo } from "react";
import { useStrings } from "../hooks/useStrings";
import { cn } from "../lib/utils";
import { StorageService } from "../services/storage";
import { OvertimeEntry, HistoryEntry } from "../types/app";
import { Calendar, Clock, FileText, Trash2, Edit2, AlertCircle, TrendingUp, Download, Loader2, ArrowLeft, History, CheckCircle2, Plus } from "lucide-react";
import { useNavigate, useLocation } from "react-router-dom";
import {
  calculateTotalStats,
  calculateHourlyRate,
  calculateEntryEarnings,
  getEffectiveEntryRate,
  formatDuration,
  parseLocalDate,
  formatDisplayDate,
} from "../lib/calculations";
import { PDFService } from "../services/pdf";
import { Tooltip } from "../components/ui/Tooltip";

export default function Reports() {
  const STRINGS = useStrings();
  const navigate = useNavigate();
  const location = useLocation();
  const navState = location.state as { activeTab?: string; expandedHistoryId?: string } | null;
  const [activeTab, setActiveTab] = useState(navState?.activeTab || "recent");
  const [entries, setEntries] = useState<OvertimeEntry[]>(StorageService.getEntries());
  const [history, setHistory] = useState<HistoryEntry[]>(StorageService.getHistory());
  const [deleteTarget, setDeleteTarget] = useState<{ entryId: string; historyId?: string } | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [showCloseConfirm, setShowCloseConfirm] = useState(false);
  const settings = StorageService.getSettings();

  useEffect(() => {
    if (navState?.activeTab) {
      setActiveTab(navState.activeTab);
    }
    if (navState?.expandedHistoryId) {
      setExpandedHistoryId(navState.expandedHistoryId);
    }
  }, [navState?.activeTab, navState?.expandedHistoryId]);

  useEffect(() => {
    const handleEntriesChange = () => setEntries(StorageService.getEntries());
    const handleHistoryChange = () => setHistory(StorageService.getHistory());
    window.addEventListener("entriesChanged", handleEntriesChange);
    window.addEventListener("historyChanged", handleHistoryChange);
    return () => {
      window.removeEventListener("entriesChanged", handleEntriesChange);
      window.removeEventListener("historyChanged", handleHistoryChange);
    };
  }, []);

  const formatDate = (dateStr: string) => {
    return formatDisplayDate(dateStr, settings.timeFormat.dateFormat);
  };

  const filteredEntries = useMemo(() => {
    const sorted = [...entries].sort(
      (a, b) => parseLocalDate(b.date).getTime() - parseLocalDate(a.date).getTime()
    );

    if (activeTab === "recent") {
      return sorted.slice(0, 4);
    }

    if (activeTab === "weekly") {
      if (sorted.length === 0) return [];

      const latestEntryDate = parseLocalDate(sorted[0].date);
      const startOfWeek = new Date(
        latestEntryDate.getFullYear(),
        latestEntryDate.getMonth(),
        latestEntryDate.getDate() - 7
      );

      return sorted.filter((e) => parseLocalDate(e.date) > startOfWeek);
    }

    return sorted;
  }, [entries, activeTab]);

  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(navState?.expandedHistoryId || null);

  const stats = useMemo(() => {
    return calculateTotalStats(filteredEntries, settings);
  }, [filteredEntries, settings]);

  const overallStats = useMemo(() => {
    return calculateTotalStats(entries, settings);
  }, [entries, settings]);

  const groupedByMonth = useMemo(() => {
    const groups: { [key: string]: { sortKey: string; label: string; entries: OvertimeEntry[] } } = {};
    const locale =
      settings.language === "bn"
        ? "bn-BD"
        : settings.language === "ar"
          ? "ar-SA"
          : settings.language === "ur"
            ? "ur-PK"
            : "en-US";

    entries.forEach(entry => {
      const date = parseLocalDate(entry.date);
      if (Number.isNaN(date.getTime())) return;
      const year = date.getFullYear();
      const monthIndex = date.getMonth();
      const sortKey = `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
      const label = date.toLocaleString(locale, { month: 'long', year: 'numeric' });
      if (!groups[sortKey]) groups[sortKey] = { sortKey, label, entries: [] };
      groups[sortKey].entries.push(entry);
    });

    // Sort months by YYYY-MM descending (works reliably across all locales)
    return Object.values(groups)
      .sort((a, b) => b.sortKey.localeCompare(a.sortKey))
      .map(group => ({
        sortKey: group.sortKey,
        month: group.label,
        entries: group.entries.sort((a, b) => parseLocalDate(b.date).getTime() - parseLocalDate(a.date).getTime())
      }));
  }, [entries, settings.language]);

  // Find month with highest amount of data (most entries)
  const busiestMonthData = useMemo(() => {
    if (groupedByMonth.length === 0) return null;
    return [...groupedByMonth].sort((a, b) => b.entries.length - a.entries.length)[0];
  }, [groupedByMonth]);

  const handleDelete = async () => {
    if (deleteTarget) {
      if (deleteTarget.historyId) {
        await StorageService.deleteEntryFromHistory(
          deleteTarget.historyId,
          deleteTarget.entryId
        );
      } else {
        await StorageService.deleteEntry(deleteTarget.entryId);
      }
      setDeleteTarget(null);
    }
  };

  const handleCloseCalculation = async () => {
    const closed = StorageService.closeCalculation(
      overallStats.totalHours,
      overallStats.totalEarnings
    );

    setShowCloseConfirm(false);
    setActiveTab("history");
    if (closed) {
      setExpandedHistoryId(closed.id);
    }
  };

  const handleExport = async (action: 'open' | 'share', customEntries?: OvertimeEntry[], customTitle?: string) => {
    const targetEntries = customEntries || filteredEntries;
    if (targetEntries.length === 0) return;
    
    setIsExporting(true);
    try {
      const profile = StorageService.getProfile();
      const title = customTitle || `${STRINGS.reports[activeTab as keyof typeof STRINGS.reports] || activeTab} ${STRINGS.reports.reportTitle}`;
      const { blob, filename } = await PDFService.generateReport(targetEntries, profile, settings, title, STRINGS);
      
      if (action === 'open') {
        await PDFService.openPDF(blob, filename);
      } else {
        await PDFService.sharePDF(blob, filename);
      }
    } catch (error) {
      console.error('Export failed:', error);
    } finally {
      setIsExporting(false);
    }
  };

  const tabs = [
    { id: "recent", label: STRINGS.reports.recent },
    { id: "weekly", label: STRINGS.reports.weekly },
    { id: "monthly", label: STRINGS.reports.monthly },
    { id: "all", label: STRINGS.reports.showAll || "All" },
    { id: "history", label: STRINGS.reports.history },
  ];

  return (
    <div className="space-y-6 pb-20">
      <header className="flex items-center justify-between">
        <div className="flex items-center space-x-4">
          <button onClick={() => navigate(-1)} className="p-2 -ml-2 text-on-surface-variant hover:text-primary transition-colors">
            <ArrowLeft className="w-6 h-6" />
          </button>
          <h1 className="text-2xl font-bold text-on-surface">{STRINGS.tabs.reports}</h1>
        </div>
        <div className="flex items-center space-x-2">
          {entries.length > 0 && (
            <button
              onClick={() => setShowCloseConfirm(true)}
              className="flex items-center space-x-2 px-4 py-2 bg-primary/10 text-primary text-xs font-bold rounded-full hover:bg-primary/20 transition-all active:scale-95 border border-primary/20"
              title={STRINGS.settings.closeCalculation}
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{STRINGS.settings.closeCalculation}</span>
            </button>
          )}
          <Tooltip content={STRINGS.reports.downloadPDF} position="bottom">
            <button
              id="header-export-btn"
              onClick={() => handleExport('open', [...entries].sort((a, b) => parseLocalDate(b.date).getTime() - parseLocalDate(a.date).getTime()), STRINGS.reports.reportTitle)}
              disabled={isExporting || entries.length === 0}
              className="p-2 bg-surface-variant/50 text-on-surface-variant rounded-full hover:bg-primary/10 hover:text-primary transition-all disabled:opacity-30"
            >
              {isExporting ? <Loader2 className="w-5 h-5 animate-spin" /> : <FileText className="w-5 h-5" />}
            </button>
          </Tooltip>
        </div>
      </header>

      <div className="relative overflow-hidden bg-gradient-to-br from-primary/10 via-surface to-secondary/5 border border-outline/10 rounded-[32px] p-6 shadow-sm">
        <div className="absolute top-0 right-0 -mt-4 -mr-4 w-24 h-24 bg-primary/5 rounded-full blur-2xl" />
        <div className="absolute bottom-0 left-0 -mb-4 -ml-4 w-24 h-24 bg-secondary/5 rounded-full blur-2xl" />
        
        <div className="relative space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-[10px] font-bold text-primary uppercase tracking-[0.2em] mb-1">{STRINGS.reports.otEarnings}</p>
              <div className="flex items-baseline space-x-1">
                <span className="text-sm font-bold text-primary/60">{settings.overtime.currency}</span>
                <span className="text-3xl font-black text-on-surface tracking-tight">{overallStats.totalEarnings.toFixed(2)}</span>
              </div>
            </div>
            <div className="text-right">
              <p className="text-[10px] font-bold text-on-surface-variant uppercase tracking-[0.2em] mb-1 opacity-60">{STRINGS.dashboard.totalHours}</p>
              <p className="text-xl font-bold text-on-surface">
                {formatDuration(overallStats.totalHours, STRINGS.addEntry.hoursUnit, STRINGS.addEntry.minutesUnit)}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 pt-4 border-t border-outline/5">
            <div>
              <p className="text-[10px] font-bold text-on-surface-variant uppercase tracking-wider opacity-50 mb-1">{STRINGS.reports.basicSalary}</p>
              <p className="text-sm font-bold text-on-surface/80">{settings.overtime.currency} {settings.overtime.basicSalary.toFixed(2)}</p>
            </div>
            <div className="text-right">
              <p className="text-[10px] font-bold text-primary uppercase tracking-wider opacity-50 mb-1">{STRINGS.reports.totalPayout}</p>
              <p className="text-sm font-bold text-primary">
                {settings.overtime.currency} {(settings.overtime.basicSalary + overallStats.totalEarnings).toFixed(2)}
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="flex bg-surface-variant rounded-full p-1 sticky top-0 z-10 shadow-sm overflow-x-auto no-scrollbar">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={cn(
              "flex-1 py-2 px-4 text-xs font-medium rounded-full transition-all duration-200 whitespace-nowrap",
              activeTab === tab.id
                ? "bg-primary text-on-primary shadow-sm"
                : "text-on-surface-variant hover:bg-primary/10"
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="space-y-8">
        {activeTab === 'history' ? (
          <div className="space-y-4">
            {history.length > 0 ? (
            history.map((item, index) => {
              const isLatestPeriod = index === 0;
              const sortedSubEntries = [...item.entries].sort(
                (a, b) => parseLocalDate(b.date).getTime() - parseLocalDate(a.date).getTime()
              );
              return (
              <div 
                key={item.id} 
                className={cn(
                  "bg-surface-variant/30 border border-outline/10 p-4 rounded-2xl space-y-3 transition-all cursor-pointer hover:bg-surface-variant/40",
                  expandedHistoryId === item.id ? "ring-1 ring-primary/20" : ""
                )}
                onClick={() => setExpandedHistoryId(expandedHistoryId === item.id ? null : item.id)}
              >
                <div className="flex justify-between items-start">
                  <div className="flex items-center space-x-3">
                    <div className="p-2 bg-secondary/10 rounded-xl">
                      <History className="w-5 h-5 text-secondary" />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-on-surface">
                        {formatDate(item.startDate)} - {formatDate(item.endDate)}
                      </p>
                      <p className="text-[10px] text-on-surface-variant opacity-50 italic">
                        {STRINGS.reports.history} • {formatDate(item.closedAt)}
                      </p>
                    </div>
                  </div>
                  <button 
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      handleExport('open', item.entries, `${STRINGS.reports.reportTitle} ${formatDate(item.startDate)} - ${formatDate(item.endDate)}`);
                    }}
                    className="p-2 text-primary hover:bg-primary/10 rounded-full transition-colors"
                    title={STRINGS.reports.downloadPDF}
                  >
                    <Download className="w-4 h-4" />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="bg-surface/50 p-2 rounded-xl text-center">
                    <p className="text-[10px] text-on-surface-variant uppercase font-bold opacity-60">{STRINGS.dashboard.totalHours}</p>
                    <p className="text-sm font-bold text-primary">
                      {formatDuration(item.totalHours, STRINGS.addEntry.hoursUnit, STRINGS.addEntry.minutesUnit)}
                    </p>
                  </div>
                  <div className="bg-surface/50 p-2 rounded-xl text-center">
                    <p className="text-[10px] text-on-surface-variant uppercase font-bold opacity-60">{STRINGS.reports.otEarnings}</p>
                    <p className="text-sm font-bold text-secondary">{settings.overtime.currency} {item.totalEarnings.toFixed(2)}</p>
                  </div>
                </div>

                {expandedHistoryId === item.id && (
                  <div className="pt-3 border-t border-outline/5 space-y-2 animate-in fade-in slide-in-from-top-1 duration-200">
                    <div className="flex items-center justify-between px-1">
                      <p className="text-[10px] font-bold text-on-surface-variant uppercase opacity-40">{STRINGS.dashboard.recentEntries}</p>
                      {isLatestPeriod && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            navigate(`/add?historyId=${encodeURIComponent(item.id)}`);
                          }}
                          className="inline-flex items-center space-x-1 text-[10px] font-bold text-primary bg-primary/10 hover:bg-primary/20 px-2.5 py-1 rounded-full transition-colors"
                        >
                          <Plus className="w-3 h-3" />
                          <span>{STRINGS.tabs.addEntry}</span>
                        </button>
                      )}
                    </div>
                    {sortedSubEntries.map((subEntry) => (
                      <div key={subEntry.id} className="flex justify-between items-center bg-surface/30 p-2.5 rounded-xl text-xs gap-2">
                        <div className="flex items-center space-x-2 min-w-0">
                          <span className="font-bold text-on-surface-variant shrink-0">{formatDate(subEntry.date)}</span>
                          <span className="opacity-40">|</span>
                          <span className="text-primary font-medium shrink-0">
                            {formatDuration(subEntry.hours, STRINGS.addEntry.hoursUnit, STRINGS.addEntry.minutesUnit)}
                          </span>
                        </div>
                        <div className="flex items-center space-x-2 shrink-0">
                          <span className="text-secondary opacity-80 font-semibold">
                            {settings.overtime.currency} {calculateEntryEarnings(
                              subEntry,
                              subEntry.rate && subEntry.rate > 0
                                ? subEntry.rate
                                : item.totalHours > 0
                                  ? item.totalEarnings / item.totalHours
                                  : 0
                            ).toFixed(2)}
                          </span>
                          {isLatestPeriod && (
                            <div className="flex items-center space-x-1 pl-1">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  navigate(`/edit/${subEntry.id}?historyId=${encodeURIComponent(item.id)}`);
                                }}
                                className="p-1.5 text-on-surface-variant hover:text-primary hover:bg-primary/10 rounded-full transition-colors"
                                title={STRINGS.addEntry.editEntry}
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  setDeleteTarget({ entryId: subEntry.id, historyId: item.id });
                                }}
                                className="p-1.5 text-on-surface-variant hover:text-red-500 hover:bg-red-500/10 rounded-full transition-colors"
                                title={STRINGS.common.delete}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              );
            })
          ) : (
            <div className="bg-surface-variant/20 border border-dashed border-outline/30 rounded-[32px] p-12 flex flex-col items-center justify-center text-on-surface-variant/40 space-y-4 text-center">
              <div className="w-16 h-16 bg-surface-variant/50 rounded-full flex items-center justify-center">
                <History className="w-8 h-8 opacity-20" />
              </div>
              <p className="text-sm font-bold text-on-surface opacity-60">{STRINGS.common.noData}</p>
            </div>
            )}
          </div>
        ) : activeTab === "monthly" && groupedByMonth.length > 0 ? (
          <div className="space-y-8">
            {groupedByMonth.map((group) => (
              <div key={group.sortKey} className="space-y-4">
                <div className="flex items-center justify-between px-2">
                  <h3 className="text-sm font-black text-on-surface-variant uppercase tracking-widest">{group.month}</h3>
                  {busiestMonthData?.sortKey === group.sortKey && (
                    <span className="bg-primary/10 text-primary text-[10px] font-bold px-2 py-0.5 rounded-full border border-primary/20">
                      {STRINGS.reports.busiestMonth || STRINGS.reports.recent || "Busiest"}
                    </span>
                  )}
                </div>
                <div className="space-y-3">
                  {group.entries.map((entry) => (
                    <EntryCard 
                      key={entry.id} 
                      entry={entry} 
                      STRINGS={STRINGS} 
                      settings={settings} 
                      onEdit={() => navigate(`/edit/${entry.id}`)}
                      onDelete={() => setDeleteTarget({ entryId: entry.id })}
                      formatDate={formatDate}
                      hourlyRate={calculateHourlyRate(settings)}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : activeTab !== "monthly" && filteredEntries.length > 0 ? (
          <div className="space-y-3">
            {filteredEntries.map((entry) => (
              <EntryCard 
                key={entry.id} 
                entry={entry} 
                STRINGS={STRINGS} 
                settings={settings} 
                onEdit={() => navigate(`/edit/${entry.id}`)}
                onDelete={() => setDeleteTarget({ entryId: entry.id })}
                formatDate={formatDate}
                hourlyRate={calculateHourlyRate(settings)}
              />
            ))}
          </div>
        ) : (
          <div className="bg-surface-variant/20 border border-dashed border-outline/30 rounded-[32px] p-12 flex flex-col items-center justify-center text-on-surface-variant/40 space-y-4 text-center">
            <div className="w-16 h-16 bg-surface-variant/50 rounded-full flex items-center justify-center">
              <FileText className="w-8 h-8 opacity-20" />
            </div>
            <div>
              <p className="text-sm font-bold text-on-surface opacity-60">{STRINGS.common.noData}</p>
              <p className="text-xs opacity-40 mt-1">{STRINGS.reports.noEntriesForPeriod.replace('{period}', activeTab)}</p>
            </div>
            <button 
              onClick={() => navigate("/add")}
              className="px-6 py-2 bg-primary text-on-primary text-xs font-bold rounded-full shadow-lg shadow-primary/20 active:scale-95 transition-all"
            >
              {STRINGS.tabs.addEntry}
            </button>
          </div>
        )}
      </div>

      {/* Delete Confirmation Dialog */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            onClick={() => setDeleteTarget(null)}
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
          />
          <div
            className="relative bg-surface p-6 rounded-3xl shadow-2xl max-w-sm w-full space-y-4"
          >
            <div className="flex items-center space-x-3 text-red-500">
              <AlertCircle className="w-6 h-6" />
              <h3 className="text-lg font-bold">{STRINGS.reports.deleteEntryTitle}</h3>
            </div>
            <p className="text-on-surface-variant text-sm leading-relaxed">
              {STRINGS.reports.deleteEntryConfirm}
            </p>
            <div className="flex space-x-3 pt-2">
              <button
                onClick={() => setDeleteTarget(null)}
                className="flex-1 py-3 px-4 rounded-xl font-bold text-on-surface-variant hover:bg-surface-variant transition-colors"
              >
                {STRINGS.common.cancel}
              </button>
              <button
                onClick={handleDelete}
                className="flex-1 py-3 px-4 rounded-xl font-bold bg-red-500 text-white hover:bg-red-600 shadow-lg shadow-red-500/20 transition-all active:scale-95"
              >
                {STRINGS.common.delete}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Close Calculation Confirmation Dialog */}
      {showCloseConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            onClick={() => setShowCloseConfirm(false)}
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
          />
          <div
            className="relative bg-surface p-6 rounded-3xl shadow-2xl max-w-sm w-full space-y-4"
          >
            <div className="flex items-center space-x-3 text-primary">
              <CheckCircle2 className="w-6 h-6" />
              <h3 className="text-lg font-bold">{STRINGS.settings.closeCalculation}</h3>
            </div>
            <p className="text-on-surface-variant text-sm leading-relaxed">
              {STRINGS.settings.closeCalculationConfirm}
            </p>
            <div className="flex space-x-3 pt-2">
              <button
                onClick={() => setShowCloseConfirm(false)}
                className="flex-1 py-3 px-4 rounded-xl font-bold text-on-surface-variant hover:bg-surface-variant transition-colors"
              >
                {STRINGS.common.cancel}
              </button>
              <button
                onClick={handleCloseCalculation}
                className="flex-1 py-3 px-4 rounded-xl font-bold bg-primary text-on-primary hover:bg-primary/90 shadow-lg shadow-primary/20 transition-all active:scale-95"
              >
                {STRINGS.settings.closeCalculation}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function EntryCard({ entry, STRINGS, settings, onEdit, onDelete, formatDate, hourlyRate }: any) {
  return (
    <div
      key={entry.id}
      className="bg-surface-variant/30 border border-outline/10 p-4 rounded-2xl space-y-3 relative group"
    >
      <div className="flex justify-between items-start">
        <div className="flex items-center space-x-3">
          <div className="p-2 bg-primary/10 rounded-xl">
            <Calendar className="w-5 h-5 text-primary" />
          </div>
          <div>
            <p className="text-sm font-bold text-on-surface">
              {formatDate(entry.date)}
            </p>
            <div className="flex items-center text-xs text-on-surface-variant opacity-70 mt-0.5">
              <Clock className="w-3 h-3 mr-1" />
              <span>{formatDuration(entry.hours, STRINGS.addEntry.hoursUnit, STRINGS.addEntry.minutesUnit)}</span>
              <span className="mx-2 opacity-30">|</span>
              <TrendingUp className="w-3 h-3 mr-1 text-primary" />
              <span className="text-primary font-medium">{settings.overtime.currency} {calculateEntryEarnings(entry, getEffectiveEntryRate(entry, hourlyRate)).toFixed(2)}</span>
              {entry.status && (
                <>
                  <span className="mx-2 opacity-30">|</span>
                  <span className={cn(
                    "font-bold",
                    entry.status === 'approved' ? "text-green-500" :
                    entry.status === 'rejected' ? "text-red-500" :
                    "text-yellow-500"
                  )}>
                    {entry.status === 'approved' ? (STRINGS.profile.approved || 'Approved') : 
                     entry.status === 'rejected' ? (STRINGS.profile.rejected || 'Rejected') : 
                     (STRINGS.profile.pending || 'Pending')}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>
        <div className="flex space-x-1">
          <button 
            onClick={onEdit}
            className="p-2 text-on-surface-variant hover:text-primary hover:bg-primary/10 rounded-full transition-colors"
          >
            <Edit2 className="w-4 h-4" />
          </button>
          <button 
            onClick={onDelete}
            className="p-2 text-on-surface-variant hover:text-red-500 hover:bg-red-500/10 rounded-full transition-colors"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {entry.note && (
        <div className="mt-4 relative group/note">
          <div className="absolute -top-1 left-6 w-2 h-2 bg-on-surface/[0.04] border-l border-t border-on-surface/[0.08] rotate-45 z-0" />
          <div className="relative z-10 flex items-start space-x-3 bg-on-surface/[0.04] p-4 rounded-2xl border border-on-surface/[0.08] backdrop-blur-md transition-all hover:bg-on-surface/[0.06] shadow-sm overflow-hidden">
            <div className="absolute top-0 right-0 p-1 opacity-5 group-hover/note:opacity-10 transition-opacity">
               <FileText className="w-12 h-12 -mr-4 -mt-4 rotate-12" />
            </div>
            <div className="mt-0.5 p-2 bg-primary/15 rounded-xl shrink-0 shadow-inner">
              <FileText className="w-3.5 h-3.5 text-primary" />
            </div>
            <div className="space-y-1.5 relative z-10">
              <div className="flex items-center space-x-2">
                <p className="text-[10px] font-black text-primary/70 uppercase tracking-[0.15em] leading-none">
                  {STRINGS.addEntry?.noteLabel || "Journal Entry"}
                </p>
                <div className="h-[1px] w-8 bg-primary/20" />
              </div>
              <p className="text-xs text-on-surface leading-relaxed font-medium italic">
                {entry.note}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
