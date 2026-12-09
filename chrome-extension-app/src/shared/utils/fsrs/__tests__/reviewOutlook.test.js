import { averageReviewsPerSession, buildReviewOutlook, OUTLOOK_WEEKS } from "../reviewOutlook.js";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-06-01T12:00:00.000Z");
const inDays = (days) => new Date(NOW.getTime() + days * DAY).toISOString();
const problem = (id, dueInDays, box) => ({ problem_id: id, box_level: box, review_schedule: inDays(dueInDays) });

describe("averageReviewsPerSession", () => {
  it("is null with no session history", () => {
    expect(averageReviewsPerSession([])).toBeNull();
    expect(averageReviewsPerSession(undefined)).toBeNull();
  });

  it("averages review counts and counts sessions with no reviews as zero", () => {
    const points = [{ reviewProblems: 3 }, { reviewProblems: 0 }, { reviewProblems: 3 }];
    expect(averageReviewsPerSession(points)).toBe(2);
  });

  it("only looks at the most recent sessions", () => {
    const points = [{ reviewProblems: 10 }, { reviewProblems: 2 }, { reviewProblems: 4 }];
    expect(averageReviewsPerSession(points, 2)).toBe(3);
  });
});

describe("buildReviewOutlook", () => {
  const base = { reviewsPerSession: 3, sessionsPerWeek: 2, now: NOW };

  it("splits what is due now into learning and mastered and finds the oldest", () => {
    const outlook = buildReviewOutlook({
      ...base,
      problems: [problem("a", -12, 2), problem("b", -1, 5), problem("c", -3, 7)]
    });

    expect(outlook.dueNow).toEqual({ total: 3, learning: 2, mastered: 1, oldestOverdueDays: 12 });
  });

  it("puts the overdue backlog in the first bucket so the chart adds up to the due count", () => {
    const outlook = buildReviewOutlook({
      ...base,
      problems: [problem("a", -12, 2), problem("b", -1, 5), problem("c", -3, 7), problem("d", 3, 2)]
    });

    expect(outlook.weeks[0]).toMatchObject({ label: "Due now", learning: 2, mastered: 1 });
    expect(outlook.weeks[1]).toMatchObject({ learning: 1, mastered: 0 });
    expect(outlook.nextWeekDue).toBe(1);
  });

  it("treats a problem due exactly now as due", () => {
    expect(buildReviewOutlook({ ...base, problems: [problem("a", 0, 1)] }).dueNow.total).toBe(1);
  });

  it("buckets upcoming reviews into weekly windows and ignores anything beyond them", () => {
    const outlook = buildReviewOutlook({
      ...base,
      problems: [problem("a", 2, 1), problem("b", 7, 3), problem("c", 8, 6), problem("d", 20, 2), problem("e", 60, 8)]
    });

    expect(outlook.weeks).toHaveLength(OUTLOOK_WEEKS + 1);
    expect(outlook.weeks[0]).toMatchObject({ label: "Due now", learning: 0, mastered: 0 });
    expect(outlook.weeks[1]).toMatchObject({ label: "Next 7 days", learning: 2, mastered: 0 });
    expect(outlook.weeks[2]).toMatchObject({ learning: 0, mastered: 1 });
    expect(outlook.weeks[3]).toMatchObject({ learning: 1, mastered: 0 });
    expect(outlook.weeks[4]).toMatchObject({ learning: 0, mastered: 0 });
    expect(outlook.nextWeekDue).toBe(2);
  });

  it("measures the due backlog against the observed weekly pace", () => {
    const due = Array.from({ length: 12 }, (_, i) => problem(`p${i}`, -1, 3));
    const outlook = buildReviewOutlook({ ...base, problems: due });

    expect(outlook.reviewsPerWeek).toBe(6);
    expect(outlook.weeksToClear).toBe(2);
  });

  it("reports no pace rather than dividing by zero when there is no history", () => {
    const outlook = buildReviewOutlook({
      problems: [problem("a", -1, 1)],
      reviewsPerSession: null,
      sessionsPerWeek: null,
      now: NOW
    });

    expect(outlook.reviewsPerWeek).toBeNull();
    expect(outlook.weeksToClear).toBeNull();

    const noReviews = buildReviewOutlook({ problems: [], reviewsPerSession: 0, sessionsPerWeek: 3, now: NOW });
    expect(noReviews.weeksToClear).toBeNull();
  });

  it("skips problems without a readable review date", () => {
    const outlook = buildReviewOutlook({
      ...base,
      problems: [{ problem_id: "x", box_level: 1 }, { problem_id: "y", box_level: 1, review_schedule: "nonsense" }]
    });

    expect(outlook.dueNow.total).toBe(0);
    expect(outlook.dueNow.oldestOverdueDays).toBe(0);
  });
});
