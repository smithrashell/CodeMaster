// Pure helpers for the Productivity Insights activity heatmaps.
// Kept free of React so the date math can be unit tested.

export const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Shared cell color: empty stays neutral, any activity is visibly tinted. */
export const heatColor = (value, max) =>
  value <= 0 || max <= 0
    ? 'var(--cm-bg-secondary)'
    : `rgba(130, 202, 157, ${0.2 + (value / max) * 0.8})`;

/** Local-time YYYY-MM-DD key, so "Tuesday" means the user's Tuesday. */
export const dateKey = (date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** Start of the Sunday-based week containing `date`, at local midnight. */
export const startOfWeek = (date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() - date.getDay());

/** Dates of every attempted problem across the given sessions. */
export function collectAttemptDates(sessions) {
  const dates = [];
  sessions.forEach((session) => {
    (session.problems || []).forEach((problem) => {
      if (problem.attempted && problem.attempt_date) {
        const date = new Date(problem.attempt_date);
        if (!Number.isNaN(date.getTime())) dates.push(date);
      }
    });
  });
  return dates;
}

/** First day covered by the selected time range (mirrors the session filter). */
export function getRangeStart(timeRange, attemptDates, now = new Date()) {
  switch (timeRange) {
    case 'Last 30 days':
      return new Date(now.getTime() - 30 * MS_PER_DAY);
    case 'Quarter to date':
      return new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1);
    case 'All time':
      return attemptDates.length > 0
        ? new Date(Math.min(...attemptDates.map((d) => d.getTime())))
        : now;
    case 'Last 7 days':
    default:
      return new Date(now.getTime() - 7 * MS_PER_DAY);
  }
}

/** Number of weeks the range spans; never below 1 so rates stay finite. */
export const getRangeWeeks = (start, now = new Date()) =>
  Math.max(1, (now.getTime() - start.getTime()) / (7 * MS_PER_DAY));

/**
 * 7 x 24 day-of-week by hour grid. `count` is the raw total; `perWeek` divides
 * by the weeks in range so ranges of different length share one scale.
 */
export function buildWeeklyHeatmap(attemptDates, weeks) {
  const cells = [];
  for (let day = 0; day < 7; day++) {
    for (let hour = 0; hour < 24; hour++) {
      cells.push({
        day: DAY_NAMES[day],
        dayIndex: day,
        hour,
        hourLabel: `${String(hour).padStart(2, '0')}:00`,
        count: 0,
        perWeek: 0,
      });
    }
  }
  attemptDates.forEach((date) => {
    cells[date.getDay() * 24 + date.getHours()].count += 1;
  });
  cells.forEach((cell) => {
    cell.perWeek = cell.count / weeks;
  });
  return cells;
}

/** Attempts per local calendar day: { 'YYYY-MM-DD': count }. */
export function buildDailyActivity(attemptDates) {
  const daily = {};
  attemptDates.forEach((date) => {
    const key = dateKey(date);
    daily[key] = (daily[key] || 0) + 1;
  });
  return daily;
}

/** Week columns (Sunday first) from the range start through `end`. */
export function buildCalendarWeeks(start, end, daily) {
  const weeks = [];
  const cursor = startOfWeek(start);
  const endKey = dateKey(end);
  while (cursor <= end) {
    const days = [];
    for (let i = 0; i < 7; i++) {
      const day = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + i);
      const key = dateKey(day);
      days.push({ date: day, key, count: daily[key] || 0, future: key > endKey });
    }
    weeks.push(days);
    cursor.setDate(cursor.getDate() + 7);
  }
  return weeks;
}
