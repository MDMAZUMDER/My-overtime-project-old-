import { AppSettings, OvertimeEntry } from "../types/app";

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
  if (settings.overtime.useManualHourlyRate) {
    return Math.max(0, Number(settings.overtime.hourlyRate) || 0);
  }
  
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
    const d = new Date(e.date);
    return d.getMonth() === currentMonth && d.getFullYear() === currentYear;
  });

  const lastMonth = currentMonth === 0 ? 11 : currentMonth - 1;
  const lastMonthYear = currentMonth === 0 ? currentYear - 1 : currentYear;

  const lastMonthEntries = entries.filter(e => {
    const d = new Date(e.date);
    return d.getMonth() === lastMonth && d.getFullYear() === lastMonthYear;
  });

  // Group by month-year string for all entries
  const grouped: Record<string, { entries: OvertimeEntry[], stats: any }> = {};
  entries.forEach(e => {
    const d = new Date(e.date);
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
  const cutoff = new Date();
  cutoff.setDate(now.getDate() - days);
  
  return entries
    .filter(e => new Date(e.date) >= cutoff)
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
};

export const getBarChartData = (entries: OvertimeEntry[], days: number = 7) => {
  const data = [];
  const now = new Date();
  
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date();
    d.setDate(now.getDate() - i);
    const dateStr = d.toISOString().split('T')[0];
    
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
    const d = new Date(entry.date);
    const dayIndex = d.getDay();
    distribution[dayIndex].value += entry.hours;
  });
  
  return distribution.filter(d => d.value > 0);
};
