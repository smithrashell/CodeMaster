import {
  collectAttemptDates,
  getRangeStart,
  getRangeWeeks,
  buildWeeklyHeatmap,
  buildDailyActivity,
  buildCalendarWeeks,
  dateKey,
  startOfWeek,
} from '../heatmapUtils';

// Wednesday 2026-12-09 15:00 local
const NOW = new Date(2026, 11, 9, 15, 0, 0);
const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h, 0, 0);

describe('collectAttemptDates', () => {
  it('keeps only attempted problems with a valid attempt_date', () => {
    const sessions = [{
      problems: [
        { attempted: true, attempt_date: at(2026, 12, 1).toISOString() },
        { attempted: false, attempt_date: at(2026, 12, 2).toISOString() },
        { attempted: true },
        { attempted: true, attempt_date: 'not a date' },
      ],
    }, {}];
    expect(collectAttemptDates(sessions)).toHaveLength(1);
  });
});

describe('getRangeStart / getRangeWeeks', () => {
  it('uses the earliest attempt for All time', () => {
    const dates = [at(2026, 6, 10), at(2026, 3, 1), at(2026, 9, 9)];
    expect(getRangeStart('All time', dates, NOW)).toEqual(at(2026, 3, 1));
  });

  it('falls back to now for All time with no attempts, giving 1 week', () => {
    const start = getRangeStart('All time', [], NOW);
    expect(getRangeWeeks(start, NOW)).toBe(1);
  });

  it('spans 7 and 30 days as 1 and ~4.3 weeks', () => {
    expect(getRangeWeeks(getRangeStart('Last 7 days', [], NOW), NOW)).toBeCloseTo(1, 5);
    expect(getRangeWeeks(getRangeStart('Last 30 days', [], NOW), NOW)).toBeCloseTo(30 / 7, 5);
  });

  it('starts Quarter to date on the first day of the quarter', () => {
    expect(getRangeStart('Quarter to date', [], NOW)).toEqual(new Date(2026, 9, 1));
  });
});

describe('buildWeeklyHeatmap', () => {
  it('buckets by local weekday and hour and divides by weeks', () => {
    // Two Wednesdays at 12:00, one Thursday at 09:00
    const dates = [at(2026, 12, 2), at(2026, 12, 9), at(2026, 12, 10, 9)];
    const cells = buildWeeklyHeatmap(dates, 4);
    expect(cells).toHaveLength(168);
    const wed = cells.find(c => c.dayIndex === 3 && c.hour === 12);
    expect(wed.count).toBe(2);
    expect(wed.perWeek).toBeCloseTo(0.5, 5);
    const thu = cells.find(c => c.dayIndex === 4 && c.hour === 9);
    expect(thu.count).toBe(1);
  });

  it('puts the same activity on a comparable scale across range lengths', () => {
    const dates = [at(2026, 12, 9)];
    const short = buildWeeklyHeatmap(dates, 1).find(c => c.count === 1);
    const long = buildWeeklyHeatmap(dates, 50).find(c => c.count === 1);
    expect(short.count).toBe(long.count);
    expect(long.perWeek).toBeLessThan(short.perWeek);
  });
});

describe('buildDailyActivity / buildCalendarWeeks', () => {
  it('counts attempts per local day', () => {
    const daily = buildDailyActivity([at(2026, 12, 9, 8), at(2026, 12, 9, 20), at(2026, 12, 8)]);
    expect(daily[dateKey(at(2026, 12, 9))]).toBe(2);
    expect(daily[dateKey(at(2026, 12, 8))]).toBe(1);
  });

  it('builds Sunday-first week columns ending in the current week', () => {
    const daily = buildDailyActivity([at(2026, 12, 9)]);
    const weeks = buildCalendarWeeks(at(2026, 11, 20), NOW, daily);
    weeks.forEach(week => expect(week).toHaveLength(7));
    expect(weeks[0][0].date.getDay()).toBe(0);
    expect(weeks[0][0].date <= at(2026, 11, 20)).toBe(true);

    const last = weeks[weeks.length - 1];
    expect(last[0].key).toBe(dateKey(startOfWeek(NOW)));
    expect(last.find(d => d.key === '2026-12-09').count).toBe(1);
    // Thursday-Saturday of the current week are in the future
    expect(last.filter(d => d.future).map(d => d.date.getDay())).toEqual([4, 5, 6]);
  });
});
