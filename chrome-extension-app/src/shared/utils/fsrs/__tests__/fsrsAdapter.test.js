import { Rating } from "ts-fsrs";
import {
  MAX_INTERVAL_DAYS,
  toTimestamp,
  boxFromStability,
  gradeFromAttempt,
  cardFromProblem,
  reviewProblem,
  retrievability,
  summarizeRecall,
  SLIPPING_RECALL
} from "../fsrsAdapter.js";

const DAY = 24 * 60 * 60 * 1000;
const START = new Date("2026-01-01T12:00:00.000Z");
const at = (days) => new Date(START.getTime() + days * DAY).toISOString();

const freshProblem = () => ({
  problem_id: "p1",
  box_level: 1,
  stability: 1,
  attempt_stats: { total_attempts: 0, successful_attempts: 0, unsuccessful_attempts: 0 }
});

/** Applies one attempt the way the per-attempt path will: merge the patch and bump attempt_stats. */
function applyAttempt(problem, attempt) {
  const { intervalDays, ...patch } = reviewProblem(problem, attempt);
  const stats = { ...problem.attempt_stats };
  stats.total_attempts += 1;
  if (attempt.success) stats.successful_attempts += 1;
  else stats.unsuccessful_attempts += 1;
  return { problem: { ...problem, ...patch, attempt_stats: stats }, intervalDays };
}

const solved = (days, extra = {}) => ({ success: true, attempt_date: at(days), time_spent: 600, difficulty: 2, ...extra });
const failed = (days) => ({ success: false, attempt_date: at(days), time_spent: 1800, difficulty: 2 });

describe("toTimestamp", () => {
  it("reads Date objects, ISO strings and JS Date strings", () => {
    const iso = "2026-06-01T10:00:00.000Z";
    expect(toTimestamp(iso)).toBe(Date.parse(iso));
    expect(toTimestamp(new Date(iso))).toBe(Date.parse(iso));
    expect(Number.isFinite(toTimestamp("Wed Aug 05 2026 09:30:00 GMT+0000 (Coordinated Universal Time)"))).toBe(true);
  });

  it("returns NaN for missing or unreadable values", () => {
    expect(toTimestamp(undefined)).toBeNaN();
    expect(toTimestamp("")).toBeNaN();
    expect(toTimestamp("not a date")).toBeNaN();
  });
});

describe("boxFromStability", () => {
  it("picks the highest interval tier not above the stability", () => {
    expect(boxFromStability(0.2)).toBe(1);
    expect(boxFromStability(1)).toBe(1);
    expect(boxFromStability(3)).toBe(2);
    expect(boxFromStability(13.9)).toBe(3);
    expect(boxFromStability(14)).toBe(4);
    expect(boxFromStability(90)).toBe(7);
    expect(boxFromStability(500)).toBe(8);
  });

  it("falls back to box 1 for unusable input", () => {
    expect(boxFromStability(undefined)).toBe(1);
    expect(boxFromStability("x")).toBe(1);
  });
});

describe("gradeFromAttempt", () => {
  it("grades any failure as Again", () => {
    expect(gradeFromAttempt(failed(0))).toBe(Rating.Again);
    expect(gradeFromAttempt(null)).toBe(Rating.Again);
  });

  it("grades a normal solve as Good", () => {
    expect(gradeFromAttempt(solved(0, { time_spent: 1800 }))).toBe(Rating.Good);
  });

  it("grades a fast solve that felt easy as Easy", () => {
    expect(gradeFromAttempt(solved(0, { time_spent: 300, perceived_difficulty: 1 }))).toBe(Rating.Easy);
  });

  it("grades a solve that felt hard, or ran far over time, as Hard", () => {
    expect(gradeFromAttempt(solved(0, { time_spent: 1800, perceived_difficulty: 3 }))).toBe(Rating.Hard);
    expect(gradeFromAttempt(solved(0, { time_spent: 4000 }))).toBe(Rating.Hard);
  });
});

describe("reviewProblem", () => {
  it("does not mutate the problem it is given", () => {
    const problem = freshProblem();
    const snapshot = JSON.stringify(problem);
    reviewProblem(problem, solved(0));
    expect(JSON.stringify(problem)).toBe(snapshot);
  });

  it("returns only the fields it is responsible for", () => {
    const keys = Object.keys(reviewProblem(freshProblem(), solved(0))).sort();
    expect(keys).toEqual(
      ["box_level", "fsrs_difficulty", "intervalDays", "last_attempt_date", "review_schedule", "stability"].sort()
    );
  });

  it("stores stability in days and dates the next review from the attempt", () => {
    const result = reviewProblem(freshProblem(), solved(0));
    expect(result.stability).toBeGreaterThan(1);
    expect(result.review_schedule).toBe(at(result.intervalDays));
    expect(result.last_attempt_date).toBe(at(0));
  });

  it("grows the interval across consecutive successes", () => {
    let { problem, intervalDays } = applyAttempt(freshProblem(), solved(0));
    const first = intervalDays;
    ({ problem, intervalDays } = applyAttempt(problem, solved(first)));
    expect(intervalDays).toBeGreaterThan(first);
    expect(problem.box_level).toBeGreaterThanOrEqual(2);
  });

  it("brings a failed review back within days, not at the old box interval", () => {
    let state = applyAttempt(freshProblem(), solved(0));
    const secondDay = state.intervalDays;
    state = applyAttempt(state.problem, solved(secondDay));
    const before = state.intervalDays;
    state = applyAttempt(state.problem, failed(secondDay + before));

    expect(state.intervalDays).toBeLessThan(before / 2);
    expect(state.intervalDays).toBeLessThanOrEqual(3);
  });

  it("schedules a first-attempt failure for the next day", () => {
    expect(reviewProblem(freshProblem(), failed(0)).intervalDays).toBe(1);
  });

  it("never schedules past the maximum interval", () => {
    let problem = freshProblem();
    let day = 0;
    for (let i = 0; i < 14; i++) {
      const next = applyAttempt(problem, solved(day, { time_spent: 200, perceived_difficulty: 1 }));
      problem = next.problem;
      day += next.intervalDays;
      expect(next.intervalDays).toBeLessThanOrEqual(MAX_INTERVAL_DAYS);
    }
  });

  it("copes with a problem whose attempt date is unreadable", () => {
    const result = reviewProblem(freshProblem(), { success: true, attempt_date: "not a date" });
    expect(Number.isFinite(Date.parse(result.review_schedule))).toBe(true);
  });
});

describe("cardFromProblem", () => {
  it("treats a problem with no attempts as a new card", () => {
    expect(cardFromProblem(freshProblem(), START).reps).toBe(0);
  });

  it("reads stability, difficulty, reps and lapses from the existing fields", () => {
    const problem = {
      stability: 9.5,
      fsrs_difficulty: 6.2,
      review_schedule: at(10),
      last_attempt_date: at(0),
      attempt_stats: { total_attempts: 4, successful_attempts: 3, unsuccessful_attempts: 1 }
    };
    const card = cardFromProblem(problem, new Date(at(4)));
    expect(card.stability).toBe(9.5);
    expect(card.difficulty).toBe(6.2);
    expect(card.reps).toBe(4);
    expect(card.lapses).toBe(1);
    expect(card.elapsed_days).toBe(4);
    expect(card.scheduled_days).toBe(10);
  });
});

describe("retrievability", () => {
  it("is 1 for a problem never attempted", () => {
    expect(retrievability(freshProblem(), START)).toBe(1);
  });

  it("falls as time passes since the last attempt", () => {
    const { problem } = applyAttempt(freshProblem(), solved(0));
    const soon = retrievability(problem, new Date(at(1)));
    const later = retrievability(problem, new Date(at(30)));
    expect(soon).toBeGreaterThan(later);
    expect(later).toBeGreaterThan(0);
  });

  it("is about the target retention on the due date", () => {
    const { problem } = applyAttempt(freshProblem(), solved(0));
    expect(retrievability(problem, new Date(problem.review_schedule))).toBeCloseTo(0.9, 1);
  });
});

describe("summarizeRecall", () => {
  it("reports no average when nothing has been attempted", () => {
    expect(summarizeRecall([freshProblem()], START)).toEqual({ attemptedCount: 0, averageRecall: null, slippingCount: 0 });
    expect(summarizeRecall([], START)).toEqual({ attemptedCount: 0, averageRecall: null, slippingCount: 0 });
    expect(summarizeRecall(undefined, START).attemptedCount).toBe(0);
  });

  it("averages only attempted problems, leaving unattempted ones out", () => {
    const { problem } = applyAttempt(freshProblem(), solved(0));
    const now = new Date(at(5));
    const summary = summarizeRecall([problem, freshProblem()], now);

    expect(summary.attemptedCount).toBe(1);
    expect(summary.averageRecall).toBeCloseTo(retrievability(problem, now), 10);
  });

  it("counts problems whose recall has fallen below the slipping threshold", () => {
    const { problem } = applyAttempt(freshProblem(), solved(0));
    const fresh = summarizeRecall([problem], new Date(at(0)));
    const stale = summarizeRecall([problem], new Date(at(400)));

    expect(fresh.slippingCount).toBe(0);
    expect(stale.slippingCount).toBe(1);
    expect(stale.averageRecall).toBeLessThan(SLIPPING_RECALL);
  });
});
