import {
  saveHintInteraction,
  getInteractionsByProblem,
  getInteractionsBySession,
  getAllInteractions,
  getInteractionStats,
  getHintEffectiveness,
  deleteOldInteractions,
} from "../../db/stores/hint_interactions.js";
import { SessionService } from "../session/sessionService.js";
import {
  attributeHintToCell,
  calculateCellHintReliance,
  calculateNodeHintReliance
} from "./hintAttribution.js";

/**
 * Service for managing hint interactions and analytics
 * Handles persistence, session context, and privacy-compliant analytics
 *
 * **Field vocabulary.** Records carry `primary_node`/`related_node`, not the
 * old `primary_tag`/`related_tag`. The rename is honest rather than cosmetic:
 * the floating hint ladder has always written `rung.nodes[0]`/`[1]` into those
 * fields, i.e. DS/technique node ids, so the `_tag` names described a
 * vocabulary the data had already left. `relationship_score` is gone with
 * them — it held a tag-similarity graph score that nothing has written since
 * the ladder replaced the cross-tag tip table.
 *
 * Every record is also attributed to its DS×Technique cell and solution-chain
 * nodes at save time (hintAttribution.js), which is what lets hint reliance be
 * asked in the same vocabulary as mastery.
 */
export const HintInteractionService = {
  /**
   * Save a hint interaction with complete context
   * @param {Object} interactionData - Raw interaction data from components
   * @param {Object} sessionContext - Current session context
   * @returns {Promise<Object>} - Saved interaction record
   */
  async saveHintInteraction(interactionData, sessionContext = {}) {
    try {
      const startTime = performance.now();

      // Generate unique interaction ID using timestamp and random component
      const interactionId = `hint_${Date.now()}_${Math.random()
        .toString(36)
        .substr(2, 9)}`;

      // Extract session information
      let sessionId = sessionContext.session_id;
      let boxLevel = sessionContext.box_level || 1;
      let problemDifficulty = sessionContext.problem_difficulty || "Medium";

      // Try to get current session from storage if not provided
      if (!sessionId) {
        try {
          const currentSession = await SessionService.resumeSession();

          if (currentSession) {
            sessionId = currentSession.id;
          } else {
            sessionId = `session_${Date.now()}`; // Fallback session ID
          }
        } catch (error) {
          console.warn("Could not retrieve current session:", error);
          sessionId = `session_${Date.now()}`; // Fallback
        }
      }

      // Use problem context from enriched data (provided by background script) or fallback values
      if (interactionData.box_level !== undefined) {
        boxLevel = interactionData.box_level;
      }
      if (interactionData.problem_difficulty) {
        problemDifficulty = interactionData.problem_difficulty;
      }
      // Additional fallback from sessionContext if available
      if (!interactionData.box_level && sessionContext.box_level) {
        boxLevel = sessionContext.box_level;
      }
      if (!interactionData.problem_difficulty && sessionContext.problem_difficulty) {
        problemDifficulty = sessionContext.problem_difficulty;
      }

      // Cell/node attribution. Pure bundled lookups, so this costs no DB read
      // and works identically in the content script and the background.
      const problemId = interactionData.problem_id || "unknown";
      const attribution = attributeHintToCell(problemId);

      // Build the complete interaction record (all snake_case to match database schema)
      const completeInteraction = {
        id: interactionId,
        problem_id: problemId,
        hint_type: interactionData.hint_type || "general",
        hint_id:
          interactionData.hint_id ||
          `${interactionData.hint_type}_${interactionData.primary_node}_${Date.now()}`,
        timestamp: new Date().toISOString(),
        session_id: sessionId,
        box_level: boxLevel,
        user_action:
          interactionData.action || interactionData.user_action || "clicked",
        // The bundled classification is authoritative; the enriched/session
        // value is only a fallback for a problem outside the classified corpus.
        problem_difficulty: attribution.problem_difficulty || problemDifficulty,
        tags_combination:
          interactionData.problem_tags || interactionData.tags_combination || [],

        // DS×Technique attribution — which cell and which chain nodes this hint
        // was actually spent on (hintAttribution.js). Null/empty for a problem
        // outside the classified corpus or one classified as fallback.
        cell: attribution.cell,
        primary_ds: attribution.primary_ds,
        primary_technique: attribution.primary_technique,
        chain_nodes: attribution.chain_nodes,

        // Additional context for analytics
        primary_node: interactionData.primary_node,
        related_node: interactionData.related_node,
        content: interactionData.content || interactionData.tip,
        session_context: interactionData.session_context || {},

        // Which rung of the hint ladder this was, and how deep the ladder went
        // (structure -> technique -> cost -> approach). Recorded, deliberately
        // not scored: being told "reach for a hash table" is the cell system
        // teaching the association it exists to teach, so it must not weaken
        // mastery credit. Storing it keeps "solved cold" distinguishable from
        // "solved after a cue" if that ever becomes worth surfacing.
        rung_level: interactionData.rung_level ?? null,
        rung_total: interactionData.rung_total ?? null,
        ladder_source: interactionData.ladder_source || null,

        // Performance tracking
        processing_time: null, // Will be set below
      };

      // Record processing time before saving
      const processingTime = performance.now() - startTime;
      completeInteraction.processing_time = processingTime;

      // Save to database - route through background script if in content script context
      const savedInteraction = await this._saveInteractionWithContext(completeInteraction, sessionContext);

      return savedInteraction;
    } catch (error) {
      console.error("❌ Failed to save hint interaction:", error);

      // For analytics - track failed saves (but don't throw to avoid breaking UI)
      console.warn("Hint interaction will not be tracked due to error:", {
        action: interactionData.action,
        hint_type: interactionData.hint_type,
        error: error.message,
      });

      // Return a minimal record indicating failure
      return {
        id: null,
        error: error.message,
        failed_data: interactionData,
      };
    }
  },

  /**
   * Get interaction analytics for a specific problem
   * @param {string} problemId - Problem identifier
   * @returns {Promise<Object>} - Analytics data for the problem
   */
  async getProblemAnalytics(problemId) {
    try {
      const interactions = await getInteractionsByProblem(problemId);

      const analytics = {
        totalInteractions: interactions.length,
        uniqueSessions: new Set(interactions.map((i) => i.session_id)).size,
        byAction: {},
        byHintType: {},
        engagementRate: 0,
        mostPopularHints: {},
        timeline: interactions
          .map((i) => ({
            timestamp: i.timestamp,
            action: i.user_action,
            hintType: i.hint_type,
          }))
          .sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp)),
      };

      // Calculate breakdowns
      interactions.forEach((interaction) => {
        analytics.byAction[interaction.user_action] =
          (analytics.byAction[interaction.user_action] || 0) + 1;
        analytics.byHintType[interaction.hint_type] =
          (analytics.byHintType[interaction.hint_type] || 0) + 1;

        // Track hint popularity
        const hintKey = `${interaction.hint_type}-${interaction.primary_node}${
          interaction.related_node ? "-" + interaction.related_node : ""
        }`;
        analytics.mostPopularHints[hintKey] =
          (analytics.mostPopularHints[hintKey] || 0) + 1;
      });

      // Calculate engagement rate
      const expansions = analytics.byAction.expand || 0;
      analytics.engagementRate =
        interactions.length > 0 ? expansions / interactions.length : 0;

      return analytics;
    } catch (error) {
      console.error("Error getting problem analytics:", error);
      throw error;
    }
  },

  /**
   * Get interaction analytics for a specific session
   * @param {string} sessionId - Session identifier
   * @returns {Promise<Object>} - Analytics data for the session
   */
  async getSessionAnalytics(sessionId) {
    try {
      const interactions = await getInteractionsBySession(sessionId);

      const analytics = {
        sessionId,
        totalInteractions: interactions.length,
        uniqueProblems: new Set(interactions.map((i) => i.problem_id)).size,
        byAction: {},
        byHintType: {},
        averageEngagementRate: 0,
        hintEffectiveness: {},
        interactionPattern: [],
      };

      // Group by problem to calculate per-problem engagement
      const byProblem = {};
      interactions.forEach((interaction) => {
        if (!byProblem[interaction.problem_id]) {
          byProblem[interaction.problem_id] = [];
        }
        byProblem[interaction.problem_id].push(interaction);

        // Overall breakdowns
        analytics.byAction[interaction.user_action] =
          (analytics.byAction[interaction.user_action] || 0) + 1;
        analytics.byHintType[interaction.hint_type] =
          (analytics.byHintType[interaction.hint_type] || 0) + 1;
      });

      // Calculate engagement per problem and average
      let totalEngagement = 0;
      Object.values(byProblem).forEach((problemInteractions) => {
        const expansions = problemInteractions.filter(
          (i) => i.user_action === "expand"
        ).length;
        const engagement =
          problemInteractions.length > 0
            ? expansions / problemInteractions.length
            : 0;
        totalEngagement += engagement;
      });

      analytics.averageEngagementRate =
        Object.keys(byProblem).length > 0
          ? totalEngagement / Object.keys(byProblem).length
          : 0;

      // Create interaction timeline
      analytics.interactionPattern = interactions
        .sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp))
        .map((i) => ({
          timestamp: i.timestamp,
          problemId: i.problem_id,
          action: i.user_action,
          hintType: i.hint_type,
        }));

      return analytics;
    } catch (error) {
      console.error("Error getting session analytics:", error);
      throw error;
    }
  },

  /**
   * Get system-wide hint effectiveness metrics
   * @param {Object} filters - Optional filters for date range, difficulty, etc.
   * @returns {Promise<Object>} - Comprehensive effectiveness analytics
   */
  async getSystemAnalytics(filters = {}) {
    try {
      let interactions = await getAllInteractions();

      // Apply filters
      if (filters.startDate && filters.endDate) {
        const start = new Date(filters.startDate);
        const end = new Date(filters.endDate);
        interactions = interactions.filter((i) => {
          const date = new Date(i.timestamp);
          return date >= start && date <= end;
        });
      }

      if (filters.difficulty) {
        interactions = interactions.filter(
          (i) => i.problem_difficulty === filters.difficulty
        );
      }

      if (filters.hintType) {
        interactions = interactions.filter(
          (i) => i.hint_type === filters.hintType
        );
      }

      if (filters.cell) {
        interactions = interactions.filter((i) => i.cell === filters.cell);
      }

      // Get basic stats
      const stats = await getInteractionStats();
      const effectiveness = await getHintEffectiveness();

      // Calculate advanced metrics
      const analytics = {
        overview: stats,
        effectiveness,
        trends: {
          dailyInteractions: this._calculateDailyTrends(interactions),
          hintTypePopularity: this._calculateHintTypePopularity(interactions),
          difficultyBreakdown: this._calculateDifficultyBreakdown(interactions),
        },
        // Where hints are actually being spent, in the DS×Technique vocabulary
        // the rest of the app reasons in. Previously the only breakdowns were
        // day, hint type and difficulty — none of which can answer "which
        // pattern can't I enter unaided yet".
        reliance: {
          byCell: calculateCellHintReliance(interactions),
          byNode: calculateNodeHintReliance(interactions),
          unattributed: interactions.filter((i) => !i.cell).length,
        },
        insights: this._generateInsights(interactions, effectiveness),
      };

      return analytics;
    } catch (error) {
      console.error("Error getting system analytics:", error);
      throw error;
    }
  },

  /**
   * Clean up old interaction data (for privacy and performance)
   * @param {number} daysToKeep - Number of days of data to retain (default: 90)
   * @returns {Promise<Object>} - Cleanup results
   */
  async cleanupOldData(daysToKeep = 90) {
    try {
      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - daysToKeep);

      const deletedCount = await deleteOldInteractions(cutoffDate);

      // eslint-disable-next-line no-console
      console.log(
        `🧹 Cleaned up ${deletedCount} old hint interactions (older than ${daysToKeep} days)`
      );

      return {
        success: true,
        deletedCount,
        cutoffDate: cutoffDate.toISOString(),
        daysKept: daysToKeep,
      };
    } catch (error) {
      console.error("Error cleaning up old interaction data:", error);
      throw error;
    }
  },

  // Private helper methods for analytics calculations
  _calculateDailyTrends(interactions) {
    const dailyCounts = {};
    interactions.forEach((interaction) => {
      const date = new Date(interaction.timestamp).toDateString();
      dailyCounts[date] = (dailyCounts[date] || 0) + 1;
    });

    return Object.entries(dailyCounts)
      .map(([date, count]) => ({ date, count }))
      .sort((a, b) => new Date(a.date) - new Date(b.date));
  },

  _calculateHintTypePopularity(interactions) {
    const popularity = {};
    interactions.forEach((interaction) => {
      popularity[interaction.hint_type] =
        (popularity[interaction.hint_type] || 0) + 1;
    });

    return Object.entries(popularity)
      .map(([hintType, count]) => ({ hintType, count }))
      .sort((a, b) => b.count - a.count);
  },

  _calculateDifficultyBreakdown(interactions) {
    const breakdown = {};
    interactions.forEach((interaction) => {
      const diff = interaction.problem_difficulty;
      if (!breakdown[diff]) {
        breakdown[diff] = { total: 0, expanded: 0 };
      }
      breakdown[diff].total++;
      if (interaction.user_action === "expand") {
        breakdown[diff].expanded++;
      }
    });

    // Calculate engagement rates
    Object.keys(breakdown).forEach((diff) => {
      breakdown[diff].engagementRate =
        breakdown[diff].total > 0
          ? breakdown[diff].expanded / breakdown[diff].total
          : 0;
    });

    return breakdown;
  },

  _generateInsights(interactions, effectiveness) {
    const insights = [];

    // Find most effective hint types
    const effectivenessArray = Object.values(effectiveness);
    if (effectivenessArray.length > 0) {
      const mostEffective = effectivenessArray.reduce((a, b) =>
        a.engagementRate > b.engagementRate ? a : b
      );
      insights.push(
        `Most effective hints: ${mostEffective.hintType} for ${
          mostEffective.difficulty
        } problems (${(mostEffective.engagementRate * 100).toFixed(
          1
        )}% engagement)`
      );
    }

    // Find usage patterns
    const recentInteractions = interactions.filter(
      (i) =>
        new Date(i.timestamp) > new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
    );
    if (recentInteractions.length > 0) {
      insights.push(
        `${recentInteractions.length} hint interactions in the past week`
      );
    }

    // The cell a learner reaches deepest down the ladder in is the one they
    // can least enter unaided — a more actionable statement than any
    // difficulty- or hint-type-level aggregate.
    const [heaviestCell] = calculateCellHintReliance(interactions);
    if (heaviestCell) {
      insights.push(
        `Most hints spent in ${heaviestCell.cell}: ${heaviestCell.interactions} across ${heaviestCell.problems} problem${heaviestCell.problems === 1 ? "" : "s"}` +
          (heaviestCell.deepestRung > 0 ? ` (reached rung ${heaviestCell.deepestRung})` : "")
      );
    }

    return insights;
  },

  /**
   * Save interaction with context detection - routes through background script if in content script
   * @param {Object} interactionData - Complete interaction data
   * @param {Object} sessionContext - Session context information
   * @returns {Promise<Object>} - Saved interaction record
   * @private
   */
  async _saveInteractionWithContext(interactionData, sessionContext) {
    // Detect if we're running in a content script context
    const isContentScript = this._isContentScriptContext();

    if (isContentScript) {
      // eslint-disable-next-line no-console
      console.log("🔄 Routing hint interaction through background script");

      // Use Chrome messaging to route through background script
      return new Promise((resolve, reject) => {
        if (typeof chrome === 'undefined' || !chrome.runtime) {
          reject(new Error('Chrome extension API not available'));
          return;
        }

        // Use longer timeout for hint interactions due to IndexedDB operations
        const timeoutId = setTimeout(() => {
          reject(new Error('Hint interaction save timeout - background script may be busy'));
        }, 15000); // 15 second timeout for IndexedDB operations

        chrome.runtime.sendMessage({
          type: "saveHintInteraction",
          data: interactionData,
          sessionContext: sessionContext
        }, (response) => {
          clearTimeout(timeoutId);
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
          } else if (response.error) {
            reject(new Error(response.error));
          } else {
            resolve(response.interaction);
          }
        });
      });
    } else {
      // eslint-disable-next-line no-console
      console.log("💾 Direct database save (background/dashboard context)");

      // Direct database access (background script or dashboard context)
      return await saveHintInteraction(interactionData);
    }
  },

  /**
   * Detect if we're running in a content script context
   * @returns {boolean} - True if content script, false if background/dashboard
   * @private
   */
  _isContentScriptContext() {
    try {
      // Content scripts have window object and run on web pages
      if (typeof window !== 'undefined' && window.location) {
        // Check if we're on a web page (not extension page)
        const protocol = window.location.protocol;
        const isWebPage = protocol === 'http:' || protocol === 'https:';
        const isNotExtensionPage = !window.location.href.startsWith('chrome-extension://');

        return isWebPage && isNotExtensionPage;
      }

      // Background scripts don't have window object
      return false;
    } catch (error) {
      // If any error in detection, assume content script for safety
      return true;
    }
  },
};
