import { StorageService } from "../storage/storageService.js";
import { getTagMastery } from "../../db/stores/tag_mastery.js";
import { getAllCellProgress } from "../../db/stores/cell_progress.js";
import { getSessionPerformance } from "../../db/stores/sessions.js";
import { getInterviewAnalyticsData } from "../../../app/services/dashboard/dashboardService.js";
import {
  getCellMasteryBuckets,
  rankInterviewStretchCells,
  buildCellDifficultyTargets,
  MIN_MASTERED_CELLS_FOR_FULL
} from "./interviewCellHelpers.js";
import {
  calculateTransferMetrics,
  emptyInterviewMetrics,
  identifyWeakInterviewNodes
} from "./interviewTransferMetrics.js";

/**
 * Interview Service - Handles all interview simulation logic
 * Provides progressive interview modes and transfer testing capabilities
 *
 * Everything here works in the DS×Technique vocabulary: readiness is measured
 * over cells (interviewCellHelpers' mastered/near-mastery buckets derived from
 * node mastery records), problem selection targets each cell's own
 * cell_progress difficulty against pattern_stats' population, and weak-area
 * feedback names DS/technique nodes. The flat-LeetCode-tag versions of all
 * three are gone — tag_mastery now stores 40 node records, so counting
 * "mastered tags" over it measured nothing.
 */

/**
 * Cells the learner has actually practiced in before an interview is
 * meaningful. Interview-like draws 3-5 problems across a 60/30/10
 * mastered/near/stretch mix; with fewer than three practiced cells the whole
 * session collapses onto one or two patterns, which tests recall of a
 * specific problem set rather than transfer.
 *
 * Counted from cell_progress — records exist only for cells with real
 * attempts — NOT from getCellMasteryBuckets' near-mastery bucket. That bucket
 * marks a cell near-mastery when EITHER axis is mastered, so mastering the
 * single "array" node marks 27 cells near-mastery at once, nearly all of them
 * never attempted. Gating on it would unlock interviews off one mastered node.
 */
const MIN_PRACTICED_CELLS_FOR_INTERVIEW = 3;

/** Recent-session accuracy needed to unlock interview-like mode. */
const INTERVIEW_LIKE_MIN_ACCURACY = 0.7;

/** Applied when settings carry no interviewReadinessThreshold. */
const DEFAULT_READINESS_THRESHOLD = 0.8;

/**
 * The user-facing "Readiness Threshold" is a single strictness dial for FULL
 * interview only (interview-like keeps its own fixed bar). Floored at
 * interview-like's bar so the two can never invert, and capped at 1.0.
 * @param {Object} settings
 * @returns {number}
 */
function resolveReadinessThreshold(settings) {
  const raw = Number(settings?.interviewReadinessThreshold);
  const threshold = Number.isFinite(raw) ? raw : DEFAULT_READINESS_THRESHOLD;
  return Math.min(1, Math.max(INTERVIEW_LIKE_MIN_ACCURACY, threshold));
}

/** Distinct problems attempted at which experience stops adding to transfer readiness. */
const TRANSFER_EXPERIENCE_TARGET = 50;

export class InterviewService {
  // Interview mode configurations
  static INTERVIEW_CONFIGS = {
    'standard': {
      sessionLength: null, // Uses adaptive length
      hints: { max: null, timeRestriction: false },
      timing: { pressure: false, hardCutoff: false },
      primers: { available: true, encouraged: true },
      uiMode: 'full-support'
    },
    'interview-like': {
      sessionLength: { min: 3, max: 5 },
      hints: { max: 2, timeRestriction: false },
      timing: {
        pressure: true,
        hardCutoff: false,
        multiplier: 1.5, // 1.5x normal time
        thresholds: { Easy: 22 * 60000, Medium: 37 * 60000, Hard: 60 * 60000 } // in ms
      },
      primers: { available: true, encouraged: false, max: 2 },
      uiMode: 'pressure-indicators',
      problemMix: { mastered: 0.6, nearMastery: 0.3, challenging: 0.1 }
    },
    'full-interview': {
      sessionLength: { min: 3, max: 4 },
      hints: { max: 0, timeRestriction: true },
      timing: {
        pressure: true,
        hardCutoff: true,
        multiplier: 1.0, // Standard interview timing
        thresholds: { Easy: 15 * 60000, Medium: 25 * 60000, Hard: 40 * 60000 } // in ms
      },
      primers: { available: false, encouraged: false, max: 0 },
      uiMode: 'minimal-clean',
      problemMix: { mastered: 0.6, nearMastery: 0.3, wildcard: 0.1 }
    }
  };

  /**
   * Get interview configuration for a specific mode
   * @param {string} mode - Interview mode
   * @returns {Object} Interview configuration
   */
  static getInterviewConfig(mode) {
    return this.INTERVIEW_CONFIGS[mode] || this.INTERVIEW_CONFIGS['standard'];
  }

  /**
   * Assess the learner's interview readiness.
   *
   * Gated on how many DS×Technique CELLS they have genuinely practiced in,
   * not on a count of mastered tag records. Under node mastery, tag_mastery
   * holds one record per registered node — including zero-filled records for
   * nodes never practiced (see calculateTagMastery's recompute) — so the old
   * "at least 3 mastered tags out of totalTags" bar counted rows in a fixed
   * 40-row table and reported a denominator that never moved.
   * @returns {Promise<Object>} Interview readiness assessment
   */
  static async assessInterviewReadiness() {
    try {
      const settings = await StorageService.getSettings();
      const recentPerformance = await getSessionPerformance({ recentSessionsLimit: 5 });
      const [tagMastery, cellProgress] = await Promise.all([getTagMastery(), getAllCellProgress()]);
      const { masteredCells } = getCellMasteryBuckets(tagMastery || []);

      const accuracy = recentPerformance?.accuracy || 0;
      const practicedCellCount = (cellProgress || []).filter((c) => (c?.total_attempts ?? 0) > 0).length;
      const transferReadinessScore = this.calculateCurrentTransferReadiness(tagMastery || []);
      const readinessThreshold = resolveReadinessThreshold(settings);

      const consistentPerformance = accuracy >= INTERVIEW_LIKE_MIN_ACCURACY;
      const hasTestableCells = practicedCellCount >= MIN_PRACTICED_CELLS_FOR_INTERVIEW;
      const interviewLikeUnlocked = consistentPerformance && hasTestableCells;
      const fullInterviewUnlocked =
        interviewLikeUnlocked &&
        masteredCells.length >= MIN_MASTERED_CELLS_FOR_FULL &&
        transferReadinessScore >= readinessThreshold &&
        accuracy >= readinessThreshold;

      return {
        interviewLikeUnlocked,
        fullInterviewUnlocked,
        reasoning: this.buildReadinessReasoning({
          consistentPerformance, hasTestableCells, fullInterviewUnlocked, readinessThreshold,
          accuracy, practicedCellCount, masteredCellCount: masteredCells.length, transferReadinessScore
        }),
        metrics: {
          accuracy,
          masteredCellCount: masteredCells.length,
          masteredCellsRequired: MIN_MASTERED_CELLS_FOR_FULL,
          practicedCellCount,
          practicedCellsRequired: MIN_PRACTICED_CELLS_FOR_INTERVIEW,
          transferReadinessScore,
          readinessThreshold
        }
      };
    } catch (error) {
      console.error("Error assessing interview readiness:", error);
      // Fail closed: an assessment that could not run is not evidence the
      // learner is ready, and Full Interview is enforced off this result.
      return {
        interviewLikeUnlocked: false,
        fullInterviewUnlocked: false,
        reasoning: "Could not check interview readiness. Try again in a moment.",
        metrics: {
          accuracy: 0, masteredCellCount: 0, practicedCellCount: 0, transferReadinessScore: 0
        }
      };
    }
  }

  /**
   * Whether a learner may start a session in `mode`.
   *
   * Only Full Interview is enforced: it is the strict mode (no hints, hard
   * cutoffs) and is meant to be earned. Interview-Like stays open on purpose
   * so a learner can try interview conditions before they are ready for the
   * real thing; its readiness result is advisory text only.
   *
   * Relies on assessInterviewReadiness failing closed, so an error there
   * keeps Full Interview locked rather than opening it.
   * @param {string} mode - 'standard' | 'interview-like' | 'full-interview'
   * @returns {Promise<{allowed:boolean, reasoning:string|null}>}
   */
  static async isModeAllowed(mode) {
    if (mode !== 'full-interview') return { allowed: true, reasoning: null };
    const readiness = await this.assessInterviewReadiness();
    return readiness.fullInterviewUnlocked
      ? { allowed: true, reasoning: null }
      : { allowed: false, reasoning: readiness.reasoning };
  }

  /**
   * The single most blocking reason a mode is still locked, stated with the
   * real numbers behind it so the UI never shows a bare threshold.
   * @param {Object} state
   * @returns {string}
   */
  static buildReadinessReasoning(state) {
    const thresholdPct = Math.round((state.readinessThreshold ?? DEFAULT_READINESS_THRESHOLD) * 100);

    if (!state.consistentPerformance) {
      return `Need ${Math.round(INTERVIEW_LIKE_MIN_ACCURACY * 100)}%+ accuracy in recent sessions (current: ${(state.accuracy * 100).toFixed(1)}%)`;
    }
    if (!state.hasTestableCells) {
      return `Need ${MIN_PRACTICED_CELLS_FOR_INTERVIEW} practiced DS×technique cells to draw from (current: ${state.practicedCellCount})`;
    }
    if (!state.fullInterviewUnlocked) {
      if (state.masteredCellCount < MIN_MASTERED_CELLS_FOR_FULL) {
        return `Full Interview needs ${MIN_MASTERED_CELLS_FOR_FULL} mastered cells (current: ${state.masteredCellCount})`;
      }
      if (state.accuracy < (state.readinessThreshold ?? DEFAULT_READINESS_THRESHOLD)) {
        return `Full Interview needs ${thresholdPct}%+ recent accuracy (current: ${(state.accuracy * 100).toFixed(1)}%)`;
      }
      return `Full Interview needs ${thresholdPct}%+ transfer readiness (current: ${(state.transferReadinessScore * 100).toFixed(0)}%)`;
    }
    return "All interview modes available based on performance";
  }

  /**
   * Transfer readiness from node mastery state alone — the standing estimate
   * used to gate Full Interview before any interview session exists to
   * measure (interviewTransferMetrics computes the measured score afterward).
   *
   * Ratio is mastered nodes over ENGAGED nodes (at least one real attempt),
   * not mastered cells over all cells: getCellMasteryBuckets marks a cell
   * near-mastery when either axis is mastered, so mastering one more node
   * drags in dozens of never-attempted cells and a cell-level ratio would go
   * DOWN as the learner improves. Nodes have no such fan-out.
   *
   * Experience counts DISTINCT problems attempted, unioned across node
   * records, rather than summed total_attempts — attempts fan out across
   * every node in a problem's solution chain (tag_mastery.js's
   * buildCreditNodes), so summing would count one compound problem twice.
   * @param {Array} tagMasteryRecords - tag_mastery node records
   * @returns {number} Transfer readiness score (0-1)
   */
  static calculateCurrentTransferReadiness(tagMasteryRecords = []) {
    try {
      const records = tagMasteryRecords || [];
      const uniqueProblems = new Set();
      let engagedNodes = 0;
      let masteredNodes = 0;

      for (const record of records) {
        for (const id of record?.attempted_problem_ids || []) uniqueProblems.add(id);
        if ((record?.total_attempts ?? 0) > 0) {
          engagedNodes += 1;
          if (record.mastered) masteredNodes += 1;
        }
      }
      if (uniqueProblems.size === 0) return 0;

      const masteryRatio = engagedNodes > 0 ? masteredNodes / engagedNodes : 0;
      const experienceScore = Math.min(uniqueProblems.size / TRANSFER_EXPERIENCE_TARGET, 1);

      return (masteryRatio * 0.7) + (experienceScore * 0.3);
    } catch (error) {
      console.warn("Error calculating transfer readiness:", error);
      return 0.5; // Neutral score as fallback
    }
  }

  /**
   * Create interview session problems with mode-specific constraints
   * @param {string} mode - Interview mode
   * @param {Object} options - Additional options
   * @returns {Promise<Array>} Interview session problems
   */
  static async createInterviewSession(mode, _options = {}) {
    const config = this.getInterviewConfig(mode);
    const settings = await StorageService.getSettings();

    try {
      // Determine session length based on mode
      let sessionLength;
      if (config.sessionLength) {
        sessionLength = Math.floor(Math.random() *
          (config.sessionLength.max - config.sessionLength.min + 1)) +
          config.sessionLength.min;
      } else {
        // Use standard adaptive length for normal mode
        sessionLength = settings.sessionLength || 5;
      }

      console.log("🔍 InterviewService: Getting node mastery and cell progress...");
      const stateStart = Date.now();

      // Add additional timeout wrapper in case the database operation hangs
      const INTERVIEW_TIMEOUT = 8000; // 8 seconds for interview service operations
      const timeoutPromise = new Promise((_, reject) => {
        setTimeout(() => reject(new Error(`InterviewService.createInterviewSession timed out after ${INTERVIEW_TIMEOUT}ms`)), INTERVIEW_TIMEOUT);
      });

      // cell_progress is read alongside node mastery because difficulty
      // targeting needs both: the buckets come from node mastery, the tier to
      // test each bucket's cells at comes from that cell's own progress record.
      const [tagMastery, cellProgress] = await Promise.race([
        Promise.all([getTagMastery(), getAllCellProgress()]),
        timeoutPromise
      ]);
      console.log(`✅ InterviewService: Got interview state in ${Date.now() - stateStart}ms`);

      const selectionCriteria = this.buildInterviewProblemCriteria(mode, config, tagMastery, cellProgress);

      return {
        sessionType: mode,
        sessionLength,
        config,
        selectionCriteria,
        interviewMetrics: this.initializeInterviewMetrics(),
        createdAt: new Date().toISOString()
      };
    } catch (error) {
      console.error("❌ InterviewService.createInterviewSession failed:", error);

      // Provide more specific error information
      if (error.message.includes('timed out')) {
        console.error("🕐 Interview session creation timed out - possible database hang");
        throw new Error(`Interview session creation timed out: ${error.message}`);
      }

      // For other errors, provide fallback behavior
      console.warn("🔄 Attempting fallback interview session configuration");
      return {
        sessionType: mode,
        sessionLength: settings?.sessionLength || 5,
        config: this.getInterviewConfig(mode),
        selectionCriteria: {
          allowedCells: [],
          difficultyTargets: new Map(),
          difficulty: 'adaptive',
          reviewRatio: 0.3
        },
        interviewMetrics: this.initializeInterviewMetrics(),
        createdAt: new Date().toISOString(),
        fallbackMode: true
      };
    }
  }

  /**
   * Build problem selection criteria for interview modes.
   *
   * Three cell buckets, all derived from the DS×Technique model rather than
   * from leftovers: mastered and near-mastery come from node mastery
   * (getCellMasteryBuckets), and the "challenging"/"wildcard" slice comes from
   * pattern_stats adjacency (rankInterviewStretchCells) so a stretch problem
   * is one step off known ground instead of an arbitrary unrelated cell.
   *
   * `difficultyTargets` carries each cell's own current tier so selection can
   * test the learner where they actually are — previously interview selection
   * ignored difficulty entirely and shuffled.
   * @param {string} mode - Interview mode
   * @param {Object} config - Interview configuration
   * @param {Array} tagMastery - DS/technique node mastery records (tag_mastery store)
   * @param {Array} cellProgress - cell_progress records
   * @returns {Object} Problem selection criteria
   */
  static buildInterviewProblemCriteria(mode, config, tagMastery = [], cellProgress = []) {
    const { masteredCells, nearMasteryCells } = getCellMasteryBuckets(tagMastery);

    if (mode === 'standard') {
      const allowedCells = masteredCells.concat(nearMasteryCells);
      return {
        allowedCells,
        difficultyTargets: buildCellDifficultyTargets(allowedCells, cellProgress),
        difficulty: 'adaptive',
        reviewRatio: 0.4
      };
    }

    // Interview modes use specific problem mixes
    const problemMix = config.problemMix || { mastered: 0.6, nearMastery: 0.3, challenging: 0.1 };
    const stretchCells = rankInterviewStretchCells(masteredCells, nearMasteryCells);
    const allowedCells = masteredCells.concat(nearMasteryCells, stretchCells);

    return {
      problemMix,
      masteredCells,
      nearMasteryCells,
      stretchCells,
      allowedCells,
      difficultyTargets: buildCellDifficultyTargets(allowedCells, cellProgress),
      difficulty: 'balanced',
      reviewRatio: 0 // No spaced repetition in interviews
    };
  }

  /**
   * Initialize interview metrics structure
   * @returns {Object} Empty interview metrics
   */
  static initializeInterviewMetrics() {
    return emptyInterviewMetrics();
  }

  /**
   * Calculate transfer metrics from interview session attempts.
   *
   * `nodeBaselines` is the learner's own non-interview pace per DS/technique
   * node (interviewBaselines.js) — speed is only meaningful as a delta
   * against it. This replaced a `tagBaselines` parameter that was accepted,
   * named `_tagBaselines`, and never read.
   * @param {Array} attempts - Session attempts (attempts store records)
   * @param {Map} nodeBaselines - From interviewBaselines.getNodeBaselines()
   * @returns {Object} Transfer metrics
   */
  static calculateTransferMetrics(attempts = [], nodeBaselines = new Map()) {
    try {
      return calculateTransferMetrics(attempts, nodeBaselines);
    } catch (error) {
      console.error("Error calculating transfer metrics:", error);
      return emptyInterviewMetrics();
    }
  }

  /**
   * Get interview insights for adaptive learning integration
   * Analyzes recent interview performance to influence regular session parameters
   * @returns {Promise<Object>} Interview insights for adaptive learning
   */
  static async getInterviewInsightsForAdaptiveLearning() {
    try {
      // Get recent interview sessions (last 30 days)
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

      const settings = await StorageService.getSettings();
      // interviewMode is a string: 'disabled' | 'interview-like' | 'full-interview'.
      // (This used to read `interviewMode.enabled`, which is always undefined on
      // a string, so the insights were empty for every learner.)
      const mode = settings?.interviewMode;
      if (!mode || mode === 'disabled') return this.emptyInterviewInsights();

      const analyticsData = await getInterviewAnalyticsData({
        dateRange: { start: thirtyDaysAgo.toISOString() }
      });

      const metrics = analyticsData?.metrics;
      const analytics = analyticsData?.analytics || [];
      if (!metrics || analytics.length === 0) return this.emptyInterviewInsights();

      const transferAccuracy = metrics.transferAccuracy || 0;
      const speedDelta = metrics.avgSpeedDelta || 0;
      const hintPressure = metrics.avgHintPressure || 0;
      const nodePerformance = metrics.nodePerformance || [];

      return {
        hasInterviewData: true,
        recentSessionCount: analytics.length,
        transferAccuracy,
        speedDelta,
        hintPressure,
        recommendations: {
          sessionLengthAdjustment: this.calculateSessionLengthAdjustment(transferAccuracy, speedDelta),
          difficultyAdjustment: this.calculateDifficultyAdjustment(transferAccuracy),
          newProblemsAdjustment: this.calculateNewProblemsAdjustment(transferAccuracy, speedDelta),
          focusNodesWeight: this.calculateFocusNodesWeight(nodePerformance),
          needsSpeedFocus: speedDelta > 0.3, // 30% slower than the learner's own baseline
          needsHintReduction: hintPressure > 1.5, // more than 1.5 hints per minute
          weakNodes: identifyWeakInterviewNodes(nodePerformance)
        }
      };
    } catch (error) {
      console.error("Error getting interview insights for adaptive learning:", error);
      return { ...this.emptyInterviewInsights(), error: error.message };
    }
  }

  /** The no-signal insights shape — adaptive learning proceeds unmodified. */
  static emptyInterviewInsights() {
    return {
      hasInterviewData: false,
      recommendations: {
        sessionLengthAdjustment: 0,
        difficultyAdjustment: 0,
        newProblemsAdjustment: 0,
        focusNodesWeight: 1.0,
        needsSpeedFocus: false,
        needsHintReduction: false,
        weakNodes: []
      }
    };
  }

  /**
   * Calculate session length adjustment based on interview performance
   * @param {number} transferAccuracy - Transfer accuracy (0-1)
   * @param {number} speedDelta - Speed difference in interviews (0-1+)
   * @returns {number} Session length adjustment (-2 to +2)
   */
  static calculateSessionLengthAdjustment(transferAccuracy, speedDelta) {
    // Poor transfer performance suggests need for longer sessions to build confidence
    if (transferAccuracy < 0.6) {
      return 1; // +1 problem per session
    }

    // Slow interview performance suggests sessions are too challenging
    if (speedDelta > 0.4) {
      return -1; // -1 problem per session
    }

    // Good transfer performance allows normal session lengths
    if (transferAccuracy > 0.8 && speedDelta < 0.2) {
      return 1; // Can handle slightly longer sessions
    }

    return 0; // No adjustment needed
  }

  /**
   * Calculate difficulty adjustment based on interview transfer
   * @param {number} transferAccuracy - Transfer accuracy (0-1)
   * @returns {number} Difficulty adjustment (-1, 0, +1)
   */
  static calculateDifficultyAdjustment(transferAccuracy) {
    // Poor interview performance suggests current difficulty is too high
    if (transferAccuracy < 0.5) {
      return -1; // Reduce difficulty temporarily
    }

    // Excellent interview performance suggests can handle more challenge
    if (transferAccuracy > 0.9) {
      return 1; // Increase difficulty progression
    }

    return 0; // Keep current difficulty
  }

  /**
   * Calculate new problems adjustment based on interview performance
   * @param {number} transferAccuracy - Transfer accuracy (0-1)
   * @param {number} speedDelta - Speed difference in interviews
   * @returns {number} New problems adjustment (-2 to +1)
   */
  static calculateNewProblemsAdjustment(transferAccuracy, speedDelta) {
    // Poor transfer suggests need for more review, fewer new problems
    if (transferAccuracy < 0.6) {
      return -1; // Reduce new problems, increase review
    }

    // Slow transfer suggests too much cognitive load
    if (speedDelta > 0.4) {
      return -1; // Focus on consolidation
    }

    // Good transfer performance allows normal new problem introduction
    return 0;
  }

  /**
   * Focus-area breadth multiplier from per-NODE interview transfer. Focus
   * areas are selected in node-id vocabulary (docs/traversal-algorithm-spec.md
   * §2), so this reads the same node performance records
   * identifyWeakInterviewNodes does — the old version averaged a
   * `tagPerformance` array of flat tags that nothing produced.
   * @param {Array<{transferAccuracy:number}>} nodePerformance
   * @returns {number} Focus weight multiplier (0.7 to 1.3)
   */
  static calculateFocusNodesWeight(nodePerformance = []) {
    if (nodePerformance.length === 0) return 1.0;

    const avgTransferAccuracy = nodePerformance.reduce(
      (sum, node) => sum + (node.transferAccuracy || 0), 0
    ) / nodePerformance.length;

    // Poor transfer suggests narrowing onto weak areas; strong transfer allows
    // broader exploration.
    if (avgTransferAccuracy < 0.6) return 0.7;
    if (avgTransferAccuracy > 0.8) return 1.3;
    return 1.0;
  }
}

export default InterviewService;
