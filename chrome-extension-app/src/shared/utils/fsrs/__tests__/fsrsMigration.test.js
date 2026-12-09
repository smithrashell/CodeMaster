import { orderAttempts, replayAttempts, buildMigrationPreview, traceReplay } from "../fsrsMigration.js";
import { OBSOLETE_PROBLEM_FIELDS } from "../../leitner/leitnerHelpers.js";

const DAY = 24 * 60 * 60 * 1000;
const START = Date.parse("2026-01-01T12:00:00.000Z");
const at = (days) => new Date(START + days * DAY).toISOString();
const NOW = new Date(START + 100 * DAY);

const attempt = (days, success = true, extra = {}) => ({
  success,
  attempt_date: at(days),
  time_spent: 600,
  difficulty: 2,
  ...extra
});

const legacyProblem = (overrides = {}) => ({
  problem_id: "p1",
  leetcode_id: 1,
  title: "two sum",
  box_level: 5,
  stability: 3.2,
  review_schedule: at(1),
  attempt_stats: { total_attempts: 9, successful_attempts: 9, unsuccessful_attempts: 0 },
  perceived_difficulty: 14,
  consecutive_failures: 1,
  cooldown_status: true,
  ...overrides
});

describe("orderAttempts", () => {
  it("sorts by date and drops attempts whose date cannot be read", () => {
    const ordered = orderAttempts([attempt(5), { success: true, attempt_date: "nope" }, attempt(1), attempt(3)]);
    expect(ordered.map((a) => a.attempt_date)).toEqual([at(1), at(3), at(5)]);
  });

  it("accepts Date objects as well as strings", () => {
    const ordered = orderAttempts([attempt(2), { ...attempt(1), attempt_date: new Date(START + DAY) }]);
    expect(ordered).toHaveLength(2);
  });
});

describe("replayAttempts", () => {
  it("rebuilds attempt_stats and last_attempt_date from the history, ignoring stale stored values", () => {
    const result = replayAttempts(legacyProblem(), [attempt(0), attempt(3, false), attempt(10)]);

    expect(result.attempt_stats).toEqual({ total_attempts: 3, successful_attempts: 2, unsuccessful_attempts: 1 });
    expect(result.last_attempt_date).toBe(at(10));
    expect(result.stability).toBeGreaterThan(0);
    expect(result.fsrs_difficulty).toBeGreaterThan(0);
  });

  it("does not mutate the problem it was given", () => {
    const problem = legacyProblem();
    const snapshot = JSON.stringify(problem);
    replayAttempts(problem, [attempt(0)]);
    expect(JSON.stringify(problem)).toBe(snapshot);
  });

  it("removes obsolete fields", () => {
    const withAll = legacyProblem();
    OBSOLETE_PROBLEM_FIELDS.forEach((field) => { withAll[field] = 1; });

    const result = replayAttempts(withAll, [attempt(0)]);

    OBSOLETE_PROBLEM_FIELDS.forEach((field) => expect(result).not.toHaveProperty(field));
  });

  it("with no usable attempts keeps the schedule it had, minus obsolete fields", () => {
    const result = replayAttempts(legacyProblem(), []);

    expect(result.review_schedule).toBe(at(1));
    expect(result).not.toHaveProperty("cooldown_status");
  });

  it("makes a recent failure due within days of that attempt", () => {
    const result = replayAttempts(legacyProblem(), [attempt(0), attempt(20), attempt(60, false)]);

    const gap = Math.round((Date.parse(result.review_schedule) - Date.parse(at(60))) / DAY);
    expect(gap).toBeLessThanOrEqual(3);
  });
});

describe("traceReplay", () => {
  const history = [attempt(0), attempt(3), attempt(30, false), attempt(34)];

  it("returns one row per attempt, oldest first, with the gap since the previous one", () => {
    const rows = traceReplay(legacyProblem(), [history[2], history[0], history[3], history[1]]);

    expect(rows.map((r) => r.gapDays)).toEqual([null, 3, 27, 4]);
    expect(rows.map((r) => r.success)).toEqual([true, true, false, true]);
    expect(rows[0].recallBefore).toBeNull();
    expect(rows[1].recallBefore).toBeGreaterThan(0);
  });

  it("ends on the same stability and difficulty the migration writes", () => {
    const rows = traceReplay(legacyProblem(), history);
    const replayed = replayAttempts(legacyProblem(), history);

    expect(rows[rows.length - 1].stability).toBe(replayed.stability);
    expect(rows[rows.length - 1].difficulty).toBe(replayed.fsrs_difficulty);
  });

  it("grades a failure Again and collapses stability on it", () => {
    const rows = traceReplay(legacyProblem(), history);

    expect(rows[2].grade).toBe("Again");
    expect(rows[2].stability).toBeLessThan(rows[1].stability);
  });

  it("does not mutate the problem and handles no attempts", () => {
    const problem = legacyProblem();
    traceReplay(problem, history);

    expect(problem).toEqual(legacyProblem());
    expect(traceReplay(problem, [])).toEqual([]);
  });
});

describe("buildMigrationPreview", () => {
  const problems = [
    legacyProblem({ problem_id: "a", leetcode_id: 1, review_schedule: at(50) }),
    legacyProblem({ problem_id: "b", leetcode_id: 2, box_level: 2, review_schedule: at(200) })
  ];
  const attemptsByProblemId = {
    a: [attempt(0), attempt(2, false), attempt(90, false)],
    b: [attempt(0), attempt(5), attempt(30), attempt(95)]
  };

  it("reports counts without changing the inputs", () => {
    const snapshot = JSON.stringify(problems);
    const preview = buildMigrationPreview(problems, attemptsByProblemId, NOW);

    expect(preview.problemCount).toBe(2);
    expect(preview.dueNow.before).toBe(1);
    expect(preview.boxMoves.up + preview.boxMoves.down + preview.boxMoves.same).toBe(2);
    expect(JSON.stringify(problems)).toBe(snapshot);
  });

  it("counts a problem that failed 10 days ago as due after the replay", () => {
    const preview = buildMigrationPreview(problems, attemptsByProblemId, NOW);

    expect(preview.dueNow.after).toBeGreaterThanOrEqual(1);
    expect(preview.learningDueNow.after).toBeGreaterThanOrEqual(1);
  });

  it("lists the problems whose box changes the most", () => {
    const preview = buildMigrationPreview(problems, attemptsByProblemId, NOW);

    expect(preview.biggestMoves.length).toBeGreaterThan(0);
    expect(preview.biggestMoves[0]).toEqual(
      expect.objectContaining({ leetcode_id: expect.any(Number), boxBefore: expect.any(Number), boxAfter: expect.any(Number) })
    );
  });

  it("handles problems with no attempts and empty input", () => {
    expect(buildMigrationPreview([], {}, NOW).problemCount).toBe(0);
    expect(buildMigrationPreview([legacyProblem()], {}, NOW).problemCount).toBe(1);
  });
});
