// eslint-disable-next-line no-restricted-imports
import { dbHelper } from "../../db/index.js";
import { getSessionPerformance } from "../../db/stores/sessions.js";
import { StorageService } from "../storage/storageService.js";
import SessionLimits from "../../utils/session/sessionLimits.js";
import logger from "../../utils/logging/logger.js";
import {
  processAndEnrichTags,
  getStableSystemPool,
  calculateMasteryCloseness,
  checkFocusAreasGraduation as checkFocusAreasGraduationHelper,
  graduateFocusAreas as graduateFocusAreasHelper,
} from "./tagServicesHelpers.js";
import { getAllNodeIds, getNodeConfig } from "../../constants/masteryNodes.js";

const openDB = () => dbHelper.openDB();

// Helper function for onboarding fallback when no mastery data exists.
// Sourced entirely from bundled node_mastery.json (via masteryNodes.js) --
// no DB read needed, unlike the old tag_taxonomy-backed version.
function handleOnboardingFallback(allNodeIds) {
  // Select nodes with highest TOTAL problem count (Easy + Medium + Hard)
  // This ensures beginners start with well-covered topics (array, hash table, string, etc.)
  const topTags = allNodeIds
    .map((id) => ({ id, config: getNodeConfig(id) }))
    .filter(({ config }) => config?.classification === "Core Concept")
    .map(({ id, config }) => {
      const dist = config.problemCounts || { easy: 0, medium: 0, hard: 0 };
      const totalProblems = dist.easy + dist.medium + dist.hard;
      return { tag: id, totalProblems, easyProblems: dist.easy };
    })
    .sort((a, b) => {
      // Primary: Total problem count (more problems = better coverage)
      if (b.totalProblems !== a.totalProblems) {
        return b.totalProblems - a.totalProblems;
      }
      // Secondary: Easy problem count (for true beginners)
      return b.easyProblems - a.easyProblems;
    })
    .slice(0, 5)
    .map((entry) => entry.tag);

  // 🛡️ Onboarding safety: Ensure we have focus tags
  const safeFocusTags =
    topTags.length > 0
      ? topTags
      : allNodeIds.length > 0
      ? allNodeIds.slice(0, 3)
      : ["array", "hash table", "string"];

  logger.info("👶 Onboarding with focus tags:", safeFocusTags);

  return {
    masteredTags: [],
    focusTags: safeFocusTags,
    masteryData: [],
  };
}

// NOTE: seedNewTagsIfNeeded() removed - tags now discovered organically through problem attempts
// No longer pre-seeding tags with 0 attempts into tag_mastery
// Tags are added to tag_mastery ONLY when first attempted

/**
 * Current mastery-relevant tag state: mastered nodes, the full node pool, and
 * the next focus tags to work on (ranked by mastery-closeness -- see
 * tagServicesHelpers.js's calculateMasteryCloseness -- rather than the old
 * tier+co-occurrence system now that the DS×Technique cell model owns
 * progression; see docs/traversal-algorithm-spec.md §3).
 */
async function getCurrentTier() {
  const db = await openDB();
  const tx = db.transaction(["tag_mastery"], "readonly");
  const masteryStore = tx.objectStore("tag_mastery");

  const masteryData = await new Promise((resolve, reject) => {
    const request = masteryStore.getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  logger.info("🔍 masteryData:", masteryData);

  const allNodeIds = getAllNodeIds();

  // ✅ Onboarding fallback: No mastery data yet
  if (!masteryData || masteryData.length === 0) {
    return handleOnboardingFallback(allNodeIds);
  }

  // Use actual 'mastered' field from database which considers both success rate AND min_attempts_required
  const masteredTags = masteryData
    .filter((tag) => allNodeIds.includes(tag.tag) && tag.mastered === true)
    .map((tag) => tag.tag);

  const unmasteredTags = await getIntelligentFocusTags(masteryData, allNodeIds);

  // 🛡️ CRITICAL: Focus tags should never be empty
  const safeFocusTags =
    unmasteredTags && unmasteredTags.length > 0
      ? unmasteredTags
      : allNodeIds.slice(0, 3);

  if (!unmasteredTags || unmasteredTags.length === 0) {
    logger.warn("⚠️ No unmastered tags, using node pool as fallback");
  }

  return {
    masteredTags,
    focusTags: safeFocusTags,
    masteryData,
  };
}

async function getCurrentLearningState() {
  const { masteredTags, focusTags, masteryData } = await getCurrentTier();

  const sessionPerformance = await getSessionPerformance();
  logger.info(`✅ Mastered Tags: ${masteredTags.join(", ")}`);
  logger.info(`🔹 Focus Tags: ${focusTags.join(", ")}`);

  return {
    masteredTags,
    focusTags,
    masteryData,
    sessionPerformance,
  };
}

/**
 * Gets candidate tags for system pool, ranked by mastery-closeness rather
 * than the old tag-taxonomy tier+co-occurrence scoring.
 */
function getCandidatesForSystemPool(masteryData, availableTags, excludedTags) {
  // Process attempted tags
  const attemptedTags = processAndEnrichTags(masteryData, availableTags);

  const unmasteredAttemptedTags = attemptedTags.filter(
    (tag) => !tag.mastered && !excludedTags.includes(tag.tag)
  );

  // Unattempted tags
  const unattemptedTagNames = availableTags.filter(
    (tag) => !masteryData.some((m) => m.tag === tag) && !excludedTags.includes(tag)
  );

  const unattemptedTagsEnriched = unattemptedTagNames.map((tagName) => {
    const nodeConfig = getNodeConfig(tagName);
    const dist = nodeConfig?.problemCounts || { easy: 0, medium: 0, hard: 0 };
    const totalProblems = dist.easy + dist.medium + dist.hard;

    return {
      tag: tagName,
      total_attempts: 0,
      successful_attempts: 0,
      successRate: 0,
      adjustedMasteryThreshold: nodeConfig?.masteryThreshold ?? 0.8,
      timeBasedEscapeHatch: false,
      learningVelocity: 0.5,
      closeness: calculateMasteryCloseness(tagName, null),
      totalProblems
    };
  });

  return [...unmasteredAttemptedTags, ...unattemptedTagsEnriched];
}

async function getIntelligentFocusTags(masteryData, availableTags) {
  logger.info("🧠 Selecting intelligent focus tags with stable pool...");

  // Get user manual selections
  const settings = await StorageService.getSettings();
  const userFocusAreas = settings.focusAreas || [];

  logger.info(`📊 User has ${userFocusAreas.length} manual focus areas selected`);

  // CASE 1: User has 3+ manual selections → use user choices only
  if (userFocusAreas.length >= 3) {
    logger.info('🎯 Using full user focus areas (3+ tags selected)');
    return userFocusAreas.slice(0, 5); // Max 5, respects FOCUS_CONFIG.limits.totalTags
  }

  // CASE 2 & 3: Get stable system pool
  const systemPool = await getStableSystemPool(masteryData, availableTags, userFocusAreas, getCandidatesForSystemPool);

  // CASE 2: User has 1-2 manual selections → blend user + system pool
  if (userFocusAreas.length > 0) {
    logger.info('🎯 Blending user selections with stable system pool');
    const remainingSlots = 5 - userFocusAreas.length;
    const blendedTags = [...userFocusAreas, ...systemPool.slice(0, remainingSlots)];
    logger.info(`✅ Final focus tags (user + system): ${blendedTags.join(', ')}`);
    return blendedTags;
  }

  // CASE 3: User has NO manual selections → use stable system pool only
  logger.info('🎯 Using stable system pool (no user selections)');
  logger.info(`✅ Final focus tags (system only): ${systemPool.join(', ')}`);

  // An empty system pool just means there's nothing left to rank (e.g. every
  // node already mastered) -- not a data-integrity problem now that the node
  // pool is always the bundled node_mastery.json set. getCurrentTier() falls
  // back to the raw node pool when this comes back empty.
  return systemPool;
}

// Wrapper functions for graduation helpers
function checkFocusAreasGraduation() {
  return checkFocusAreasGraduationHelper(getCurrentLearningState);
}

function graduateFocusAreas() {
  return graduateFocusAreasHelper(checkFocusAreasGraduation);
}

/**
 * Gets available tags for focus area selection.
 * @param {string} userId - User identifier (for future use)
 * @returns {Promise<Object>} Available tags with access/cap info
 */
async function getAvailableTagsForFocus(userId) {
  try {
    logger.info("🔍 TAGSERVICE: getAvailableTagsForFocus called with userId:", userId);

    // Get current learning state - this already has most of what we need!
    const learningState = await getCurrentLearningState();
    const settings = await StorageService.getSettings();

    // Check onboarding status using same logic as session generation
    const sessionStateKey = `sessionState_${userId}`;
    const sessionState = (await StorageService.migrateSessionStateToIndexedDB()) ||
      (await StorageService.getSessionState(sessionStateKey)) || {
        num_sessions_completed: 0
      };
    const isOnboarding = SessionLimits.isOnboarding(sessionState);
    logger.info(`🔰 Onboarding status: ${isOnboarding} (sessions completed: ${sessionState.num_sessions_completed})`);

    // PURE SYSTEM RECOMMENDATIONS - from stable system pool (algorithm only, no user influence)
    const pureSystemTags = settings.systemFocusPool?.tags || [];
    logger.info(`🎯 Pure system recommendations (algorithm only): [${pureSystemTags.join(', ')}]`);

    // ACTIVE FOCUS TAGS - what sessions actually use (may include user blending)
    const activeFocusTags = learningState?.focusTags || [];
    logger.info(`🎯 Active focus tags (may include user blending): [${activeFocusTags.join(', ')}]`);

    const userOverrideTags = settings.focusAreas || [];

    // Flat node-id list, no tier grouping (the DS×Technique cell model owns
    // progression now -- see docs/traversal-algorithm-spec.md §2-3)
    const tags = getAllNodeIds().map((id) => ({
      tagId: id,
      tag: id,
      name: id.charAt(0).toUpperCase() + id.slice(1).replace(/[-_]/g, " "),
      selectable: true,
      reason: "available"
    }));

    // Apply onboarding restrictions to caps and active tags
    const onboardingCaps = isOnboarding
      ? { core: 1, fundamental: 3, advanced: 3 }
      : { core: Infinity, fundamental: 3, advanced: 3 };

    // Limit active session tags during onboarding (using centralized config)
    const maxFocusTags = SessionLimits.getMaxFocusTags(sessionState);
    let effectiveActiveSessionTags;
    if (userOverrideTags.length > 0) {
      effectiveActiveSessionTags = userOverrideTags.slice(0, maxFocusTags);
    } else {
      effectiveActiveSessionTags = activeFocusTags.slice(0, maxFocusTags);
    }

    logger.info(`🔰 Focus areas limit: ${isOnboarding ? '1 (onboarding)' : '3+ (post-onboarding)'}`);
    logger.info(`🔰 Effective active session tags: [${effectiveActiveSessionTags.join(', ')}]`);

    return {
      access: { core: "confirmed", fundamental: "none", advanced: "none" },
      caps: onboardingCaps,
      tags,
      starterCore: [],
      systemSelectedTags: pureSystemTags, // Pure algorithm picks, no user influence
      userOverrideTags,
      activeSessionTags: effectiveActiveSessionTags, // What will actually be used in sessions
      isOnboarding, // Add onboarding status for UI feedback
    };

  } catch (error) {
    logger.error("Error in getAvailableTagsForFocus:", error);
    // Fallback to current behavior with conservative onboarding assumption
    const learningState = await getCurrentLearningState();
    const isOnboardingFallback = true; // Conservative assumption for error case

    return {
      access: { core: "confirmed", fundamental: "none", advanced: "none" },
      caps: { core: isOnboardingFallback ? 1 : 2, fundamental: 3, advanced: 3 },
      tags: getAllNodeIds().map(tag => ({
        tagId: tag,
        name: tag.charAt(0).toUpperCase() + tag.slice(1).replace(/[-_]/g, " "),
        selectable: true,
        reason: "available"
      })),
      starterCore: getAllNodeIds().slice(0, 8),
      systemSelectedTags: learningState.focusTags || [],
      userOverrideTags: [],
      activeSessionTags: (learningState.focusTags || []).slice(0, isOnboardingFallback ? 1 : 3),
      isOnboarding: isOnboardingFallback,
    };
  }
}

// Export TagService after all functions are defined
export const TagService = {
  getCurrentTier,
  getCurrentLearningState,
  checkFocusAreasGraduation,
  graduateFocusAreas,
  getAvailableTagsForFocus,
};
