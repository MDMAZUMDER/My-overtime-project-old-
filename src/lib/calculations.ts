import { AppSettings, DateFormat, OvertimeEntry } from "../types/app";

export const parseLocalDate = (dateStr: string): Date => {
  if (!dateStr) return new Date(NaN);
  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]);
    const day = Number(dateOnlyMatch[3]);
    return new Date(year, month - 1, day);
  }
  return new Date(dateStr);
};

export const formatLocalDateStr = (date: Date): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

export const formatDisplayDate = (
  dateStr: string,
  dateFormat: DateFormat = "DD/MM/YYYY"
): string => {
  const date = parseLocalDate(dateStr);
  if (Number.isNaN(date.getTime())) return dateStr || "";
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const year = date.getFullYear();
  return dateFormat === "MM/DD/YYYY"
    ? `${month}/${day}/${year}`
    : `${day}/${month}/${year}`;
};

export const hoursAndMinutesToDecimal = (hours: number, minutes: number): number => {
  const safeHours = Math.max(0, Math.floor(hours || 0));
  const safeMinutes = Math.max(0, Math.floor(minutes || 0));
  return Number((safeHours + safeMinutes / 60).toFixed(4));
};

export const decimalToHoursAndMinutes = (decimalHours: number): { hours: number; minutes: number } => {
  const totalMinutes = Math.max(0, Math.round((decimalHours || 0) * 60));
  return {
    hours: Math.floor(totalMinutes / 60),
    minutes: totalMinutes % 60,
  };
};

export const formatDuration = (
  decimalHours: number,
  hourUnit: string = "h",
  minuteUnit: string = "m"
): string => {
  const { hours, minutes } = decimalToHoursAndMinutes(decimalHours);
  if (hours > 0 && minutes > 0) {
    return `${hours}${hourUnit} ${minutes}${minuteUnit}`;
  }
  if (minutes > 0) {
    return `${minutes}${minuteUnit}`;
  }
  return `${hours}${hourUnit}`;
};

export const roundCurrency = (amount: number): number => {
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  return Math.round((amount + Number.EPSILON) * 100) / 100;
};

export const calculateHourlyRate = (settings: AppSettings): number => {
  const basicSalary = Math.max(0, Number(settings.overtime.basicSalary) || 0);
  const workingDaysPerMonth = Math.max(0, Number(settings.overtime.workingDaysPerMonth) || 0);
  const workingHoursPerDay = Math.max(0, Number(settings.overtime.workingHoursPerDay) || 0);
  if (!basicSalary || !workingDaysPerMonth || !workingHoursPerDay) return 0;

  // Basic hourly rate + 50% (1.5x)
  return (basicSalary / (workingDaysPerMonth * workingHoursPerDay)) * 1.5;
};

export const getEffectiveEntryRate = (entry: OvertimeEntry, fallbackRate: number): number => {
  if (typeof entry.rate === 'number' && Number.isFinite(entry.rate) && entry.rate > 0) {
    return entry.rate;
  }
  return Math.max(0, fallbackRate || 0);
};

export const calculateEntryEarnings = (entry: OvertimeEntry, hourlyRate: number): number => {
  const safeHours = Math.max(0, Number(entry.hours) || 0);
  const safeRate = Math.max(0, Number(hourlyRate) || 0);
  return roundCurrency(safeHours * safeRate);
};

export const calculateTotalStats = (entries: OvertimeEntry[], settings: AppSettings) => {
  const currentHourlyRate = calculateHourlyRate(settings);
  
  let totalMinutes = 0;
  let totalCents = 0;
  
  entries.forEach(entry => {
    const safeHours = Math.max(0, Number(entry.hours) || 0);
    totalMinutes += Math.round(safeHours * 60);
    const effectiveRate = getEffectiveEntryRate(entry, currentHourlyRate);
    totalCents += Math.round(calculateEntryEarnings(entry, effectiveRate) * 100);
  });
  
  return {
    totalHours: Number((totalMinutes / 60).toFixed(4)),
    totalEarnings: totalCents / 100,
    hourlyRate: currentHourlyRate
  };
};

export const calculateMonthlyStats = (entries: OvertimeEntry[], settings: AppSettings) => {
  const now = new Date();
  const currentMonth = now.getMonth();
  const currentYear = now.getFullYear();
  
  const thisMonthEntries = entries.filter(e => {
    const d = parseLocalDate(e.date);
    return !Number.isNaN(d.getTime()) && d.getMonth() === currentMonth && d.getFullYear() === currentYear;
  });

  const lastMonth = currentMonth === 0 ? 11 : currentMonth - 1;
  const lastMonthYear = currentMonth === 0 ? currentYear - 1 : currentYear;

  const lastMonthEntries = entries.filter(e => {
    const d = parseLocalDate(e.date);
    return !Number.isNaN(d.getTime()) && d.getMonth() === lastMonth && d.getFullYear() === lastMonthYear;
  });

  // Group by month-year string for all entries
  const grouped: Record<string, { entries: OvertimeEntry[], stats: any }> = {};
  entries.forEach(e => {
    const d = parseLocalDate(e.date);
    if (Number.isNaN(d.getTime())) return;
    const key = `${d.getFullYear()}-${d.getMonth() + 1}`;
    if (!grouped[key]) {
      grouped[key] = { entries: [], stats: null };
    }
    grouped[key].entries.push(e);
  });

  Object.keys(grouped).forEach(key => {
    grouped[key].stats = calculateTotalStats(grouped[key].entries, settings);
  });

  // Find busiest month
  let busiestKey = "";
  let maxHours = 0;
  Object.keys(grouped).forEach(key => {
    if (grouped[key].stats.totalHours > maxHours) {
      maxHours = grouped[key].stats.totalHours;
      busiestKey = key;
    }
  });

  let busiestMonth = null;
  if (busiestKey) {
    const [year, month] = busiestKey.split("-").map(Number);
    const date = new Date(year, month - 1, 1);
    const locale = settings.language === 'bn' ? 'bn-BD' : settings.language === 'ar' ? 'ar-SA' : 'en-US';
    busiestMonth = {
      name: date.toLocaleString(locale, { month: 'long' }),
      year,
      stats: grouped[busiestKey].stats,
      count: grouped[busiestKey].entries.length
    };
  }

  return {
    thisMonth: calculateTotalStats(thisMonthEntries, settings),
    lastMonth: calculateTotalStats(lastMonthEntries, settings),
    thisMonthEntriesCount: thisMonthEntries.length,
    lastMonthEntriesCount: lastMonthEntries.length,
    busiestMonth,
    grouped
  };
};

export const getRecentSummary = (entries: OvertimeEntry[], days: number = 7) => {
  const now = new Date();
  const cutoff = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
  
  return entries
    .filter(e => {
      const d = parseLocalDate(e.date);
      return !Number.isNaN(d.getTime()) && d >= cutoff;
    })
    .sort((a, b) => parseLocalDate(b.date).getTime() - parseLocalDate(a.date).getTime());
};

export const getBarChartData = (entries: OvertimeEntry[], days: number = 7) => {
  const data = [];
  const now = new Date();
  
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const dateStr = formatLocalDateStr(d);
    
    const dayEntries = entries.filter(e => e.date === dateStr);
    const totalHours = dayEntries.reduce((acc, curr) => acc + curr.hours, 0);
    
    data.push({
      date: dateStr,
      label: d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
      hours: Number(totalHours.toFixed(2))
    });
  }
  
  return data;
};

export const getPieChartData = (entries: OvertimeEntry[]) => {
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const distribution = days.map(day => ({ name: day, value: 0 }));
  
  entries.forEach(entry => {
    const d = parseLocalDate(entry.date);
    if (Number.isNaN(d.getTime())) return;
    const dayIndex = d.getDay();
    distribution[dayIndex].value += entry.hours;
  });
  
  return distribution.filter(d => d.value > 0);
};
