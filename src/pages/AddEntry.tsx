import { useState, useEffect, FormEvent, useMemo, useRef } from "react";
import { useStrings } from "../hooks/useStrings";
import { StorageService } from "../services/storage";
import { OvertimeEntry } from "../types/app";
import { useNavigate, useParams, useLocation, useSearchParams } from "react-router-dom";
import { ArrowLeft, Save, TrendingUp, BarChart3, Calendar as CalendarIcon, ChevronRight, Clock } from "lucide-react";
import {
  calculateHourlyRate,
  getBarChartData,
  hoursAndMinutesToDecimal,
  decimalToHoursAndMinutes,
  formatDuration,
  roundCurrency,
  getEffectiveEntryRate,
  parseLocalDate,
  formatLocalDateStr,
  formatDisplayDate,
} from "../lib/calculations";
import { ValidationTooltip } from "../components/ui/ValidationTooltip";
import Calendar from "../components/Calendar";
import { motion, AnimatePresence } from "motion/react";
import { 
  BarChart, 
  Bar, 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  ResponsiveContainer,
  Cell
} from 'recharts';

export default function AddEntry() {
  const STRINGS = useStrings();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { id } = useParams();
  const historyId = searchParams.get("historyId") || (location.state as { historyId?: string } | null)?.historyId || null;
  const isEditableHistory = historyId ? StorageService.isLatestHistoryPeriod(historyId) : false;
  const settings = StorageService.getSettings();
  const hourlyRate = useMemo(() => calculateHourlyRate(settings), [settings]);
  const [entries] = useState<OvertimeEntry[]>(StorageService.getEntries());
  const calendarHighlightedDates = useMemo(() => {
    if (historyId && isEditableHistory) {
      const targetHistory = StorageService.getHistory().find(h => h.id === historyId);
      return targetHistory ? targetHistory.entries.map(e => e.date) : [];
    }
    return entries.map(e => e.date);
  }, [entries, historyId, isEditableHistory]);

  const barData = useMemo(() => {
    return getBarChartData(entries, 7);
  }, [entries]);

  const [entry, setEntry] = useState<Partial<OvertimeEntry>>({
    date: (location.state as { date?: string } | null)?.date || formatLocalDateStr(new Date()),
    hours: 0,
    note: "",
  });
  const [hoursInput, setHoursInput] = useState<string>("");
  const [minutesInput, setMinutesInput] = useState<string>("");
  const [showCalendar, setShowCalendar] = useState(false);
  const [showValidation, setShowValidation] = useState<{ field: string | null, message: string | null }>({ field: null, message: null });
  const validationTimer = useRef<NodeJS.Timeout | null>(null);

  const triggerValidation = (field: string, message: string) => {
    setShowValidation({ field, message });
    if (validationTimer.current) clearTimeout(validationTimer.current);
    validationTimer.current = setTimeout(() => setShowValidation({ field: null, message: null }), 3000);
  };

  useEffect(() => {
    if (id) {
      const found = historyId && isEditableHistory
        ? StorageService.getHistory().find(h => h.id === historyId)?.entries.find(e => e.id === id)
        : StorageService.getEntries().find(e => e.id === id);
      if (found) {
        setEntry(found);
        const { hours, minutes } = decimalToHoursAndMinutes(found.hours);
        setHoursInput(hours > 0 ? String(hours) : "");
        setMinutesInput(minutes > 0 ? String(minutes) : "");
      }
    }
  }, [id, historyId, isEditableHistory]);

  const parsedHours = Math.max(0, parseInt(hoursInput || "0", 10) || 0);
  const parsedMinutes = Math.min(59, Math.max(0, parseInt(minutesInput || "0", 10) || 0));
  const totalDecimalHours = useMemo(
    () => hoursAndMinutesToDecimal(parsedHours, parsedMinutes),
    [parsedHours, parsedMinutes]
  );

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!entry.date) {
      triggerValidation('date', STRINGS.addEntry.invalidInput);
      return;
    }
    if (totalDecimalHours <= 0) {
      triggerValidation('hours', STRINGS.addEntry.invalidInput);
      return;
    }

    const entryId =
      id ||
      (typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `entry_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`);
    const effectiveRate = id
      ? getEffectiveEntryRate(entry as OvertimeEntry, hourlyRate)
      : hourlyRate;
    const newEntry: OvertimeEntry = {
      id: entryId,
      date: entry.date,
      hours: totalDecimalHours,
      rate: effectiveRate,
      note: entry.note || "",
      status: entry.status || 'pending'
    };

    if (historyId) {
      if (isEditableHistory) {
        await StorageService.saveEntryToHistory(historyId, newEntry);
      }
      navigate("/reports", {
        state: {
          activeTab: "history",
          expandedHistoryId: historyId,
        },
      });
      return;
    }

    await StorageService.saveEntry(newEntry);

    const updatedTopRecent = StorageService.getEntries()
      .sort((a, b) => parseLocalDate(b.date).getTime() - parseLocalDate(a.date).getTime())
      .slice(0, 4);
    const isVisibleInRecent = updatedTopRecent.some((item) => item.id === newEntry.id);

    navigate("/reports", {
      state: isVisibleInRecent ? undefined : { activeTab: "all" },
    });
  };

  return (
    <div className="space-y-6">
      <AnimatePresence>
        {showCalendar && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setShowCalendar(false)}
            className="fixed inset-0 z-[100] bg-black/60 flex items-center justify-center p-4 backdrop-blur-sm"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[300px] -mt-10"
            >
              <Calendar 
                selectedDate={entry.date || ""} 
                onDateSelect={(date) => {
                  setEntry((prev) => ({ ...prev, date }));
                }}
                onCancel={() => setShowCalendar(false)}
                onClear={() => setEntry((prev) => ({ ...prev, date: "" }))}
                onSet={() => setShowCalendar(false)}
                highlightedDates={calendarHighlightedDates}
                weekStart={settings.timeFormat.weekStart}
                STRINGS={STRINGS}
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <header className="flex items-center space-x-4">
        <button onClick={() => navigate(-1)} className="p-2 -ml-2 text-on-surface-variant hover:text-primary transition-colors">
          <ArrowLeft className="w-6 h-6" />
        </button>
        <h1 className="text-2xl font-bold text-on-surface">
          {id ? STRINGS.addEntry.editEntry : STRINGS.tabs.addEntry}
        </h1>
      </header>

      <form onSubmit={handleSave} className="space-y-4 bg-surface-variant/30 p-6 rounded-3xl border border-outline/10">
        <div className="space-y-3 relative">
          <label className="text-sm font-medium text-on-surface-variant ml-1">
            {STRINGS.addEntry.dateLabel}
          </label>
          <button
            type="button"
            onClick={() => setShowCalendar(true)}
            className="w-full bg-surface border border-outline rounded-xl px-4 py-3 flex items-center justify-between text-on-surface hover:bg-surface-variant/10 transition-all font-bold"
          >
            <div className="flex items-center space-x-3">
              <CalendarIcon className="w-5 h-5 text-primary" />
              <span>{entry.date ? formatDisplayDate(entry.date, settings.timeFormat.dateFormat) : STRINGS.common?.selectDate || "Select Date"}</span>
            </div>
            <ChevronRight className="w-4 h-4 opacity-40" />
          </button>
          <ValidationTooltip 
            isVisible={showValidation.field === 'date'} 
            message={showValidation.message} 
          />
        </div>

        <div className="space-y-3 relative">
          <div className="flex items-center justify-between">
            <label className="text-sm font-medium text-on-surface-variant ml-1">
              {STRINGS.addEntry.hoursLabel}
            </label>
            {totalDecimalHours > 0 && (
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-primary bg-primary/10 px-2.5 py-1 rounded-full">
                <Clock className="w-3.5 h-3.5" />
                {formatDuration(totalDecimalHours, STRINGS.addEntry.hoursUnit, STRINGS.addEntry.minutesUnit)}
                {hourlyRate > 0 && (
                  <span className="opacity-80">
                    • {settings.overtime.currency} {roundCurrency(totalDecimalHours * (id && entry.rate && entry.rate > 0 ? entry.rate : hourlyRate)).toFixed(2)}
                  </span>
                )}
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <span className="text-[11px] font-bold uppercase tracking-wider text-on-surface-variant/70 ml-1">
                {STRINGS.addEntry.hoursInputLabel}
              </span>
              <div className="relative">
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  max="24"
                  step="1"
                  placeholder={STRINGS.addEntry.hoursPlaceholder}
                  value={hoursInput}
                  onChange={(e) => {
                    const raw = e.target.value;
                    if (raw === "") {
                      setHoursInput("");
                      return;
                    }
                    const val = Math.min(24, Math.max(0, parseInt(raw, 10) || 0));
                    setHoursInput(String(val));
                  }}
                  className="w-full bg-surface border border-outline rounded-xl px-4 py-3 pr-12 focus:outline-none focus:ring-2 focus:ring-primary transition-all font-bold"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-on-surface-variant/60 pointer-events-none">
                  {STRINGS.addEntry.hoursUnit}
                </span>
              </div>
            </div>

            <div className="space-y-1">
              <span className="text-[11px] font-bold uppercase tracking-wider text-on-surface-variant/70 ml-1">
                {STRINGS.addEntry.minutesInputLabel}
              </span>
              <div className="relative">
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  max="59"
                  step="1"
                  placeholder={STRINGS.addEntry.minutesPlaceholder}
                  value={minutesInput}
                  onChange={(e) => {
                    const raw = e.target.value;
                    if (raw === "") {
                      setMinutesInput("");
                      return;
                    }
                    const val = Math.min(59, Math.max(0, parseInt(raw, 10) || 0));
                    setMinutesInput(String(val));
                  }}
                  className="w-full bg-surface border border-outline rounded-xl px-4 py-3 pr-14 focus:outline-none focus:ring-2 focus:ring-primary transition-all font-bold"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-on-surface-variant/60 pointer-events-none">
                  {STRINGS.addEntry.minutesUnit}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 pt-1">
            {[0, 15, 30, 45].map((mins) => {
              const isSelected = parsedMinutes === mins && (mins > 0 || minutesInput !== "");
              return (
                <button
                  key={mins}
                  type="button"
                  onClick={() => setMinutesInput(mins === 0 ? "" : String(mins))}
                  className={`flex-1 py-1.5 rounded-xl text-xs font-bold border transition-all active:scale-95 ${
                    isSelected
                      ? "bg-primary text-on-primary border-primary shadow-sm"
                      : "bg-surface border-outline/30 text-on-surface-variant hover:border-primary/40"
                  }`}
                >
                  {mins} {STRINGS.addEntry.minutesUnit}
                </button>
              );
            })}
          </div>

          <ValidationTooltip 
            isVisible={showValidation.field === 'hours'} 
            message={showValidation.message} 
          />
        </div>

        <div className="space-y-2">
          <label className="text-sm font-medium text-on-surface-variant ml-1">
            {STRINGS.addEntry.noteLabel}
          </label>
          <input
            type="text"
            placeholder={STRINGS.addEntry.notePlaceholder}
            value={entry.note}
            onChange={(e) => setEntry({ ...entry, note: e.target.value })}
            className="w-full bg-surface border border-outline rounded-xl px-4 py-3 focus:outline-none focus:ring-2 focus:ring-primary transition-all"
          />
        </div>

        <button
          type="submit"
          className="w-full bg-primary text-on-primary font-bold py-4 rounded-2xl shadow-lg hover:bg-primary/90 active:scale-95 transition-all mt-4 flex items-center justify-center space-x-2"
        >
          <Save className="w-5 h-5" />
          <span>{STRINGS.common.save}</span>
        </button>
      </form>

      {/* Weekly Performance Chart */}
      <div className="bg-surface-variant/30 p-6 rounded-3xl border border-outline/10 space-y-4">
        <div className="flex items-center space-x-3">
          <div className="p-2 bg-primary/10 rounded-xl">
            <BarChart3 className="w-5 h-5 text-primary" />
          </div>
          <h2 className="text-lg font-bold text-on-surface">{STRINGS.addEntry.weeklyPerformance}</h2>
        </div>
        
        <div className="h-48 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={barData}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="currentColor" className="opacity-5" />
              <XAxis 
                dataKey="label" 
                axisLine={false} 
                tickLine={false} 
                tick={{ fontSize: 10, fill: 'currentColor', opacity: 0.5 }}
              />
              <YAxis 
                hide 
              />
              <Tooltip 
                cursor={{ fill: 'currentColor', opacity: 0.05 }}
                content={({ active, payload }) => {
                  if (active && payload && payload.length) {
                    return (
                      <div className="bg-surface border border-outline/20 p-3 rounded-2xl shadow-xl backdrop-blur-md">
                        <p className="text-[10px] font-bold text-on-surface-variant uppercase tracking-wider opacity-60 mb-1">
                          {payload[0].payload.label}
                        </p>
                        <div className="flex items-center space-x-2">
                          <div className="w-2 h-2 rounded-full bg-primary" />
                          <p className="text-sm font-bold text-on-surface">
                            {formatDuration(Number(payload[0].value || 0), STRINGS.addEntry.hoursUnit, STRINGS.addEntry.minutesUnit)}
                          </p>
                        </div>
                      </div>
                    );
                  }
                  return null;
                }}
              />
              <Bar 
                dataKey="hours" 
                radius={[6, 6, 0, 0]}
                barSize={24}
              >
                {barData.map((entry, index) => {
                  const colors = [
                    '#6366f1', // Indigo
                    '#ec4899', // Pink
                    '#f59e0b', // Amber
                    '#10b981', // Emerald
                    '#3b82f6', // Blue
                    '#8b5cf6', // Violet
                    '#f43f5e'  // Rose
                  ];
                  return (
                    <Cell 
                      key={`cell-${index}`} 
                      fill={entry.hours > 0 ? colors[index % colors.length] : 'var(--outline-variant)'} 
                      fillOpacity={entry.hours > 0 ? 0.9 : 0.2}
                    />
                  );
                })}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
        <p className="text-[10px] text-center text-on-surface-variant opacity-50 italic">
          {STRINGS.addEntry.consistencyDesc}
        </p>
      </div>
    </div>
  );
}
