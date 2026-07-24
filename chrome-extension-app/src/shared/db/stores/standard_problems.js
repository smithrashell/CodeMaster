import { dbHelper } from "../index.js";
import logger from "../../utils/logging/logger.js";
import STANDARD_PROBLEMS_DATA from "../../constants/standard_problems_classified.json";

// Standard problems data
let STANDARD_PROBLEMS = STANDARD_PROBLEMS_DATA;
const loadStandardProblems = () => {
  return STANDARD_PROBLEMS;
};
const openDB = () => dbHelper.openDB();
export async function getProblemFromStandardProblems(slug) {
  try {
    logger.info("📌 getProblemFromStandardProblems called with:", {
      slug,
    });

    const db = await openDB();
    if (!db) throw new Error("❌ Failed to open IndexedDB.");

    return new Promise((resolve, reject) => {
      const transaction = db.transaction(["standard_problems"], "readonly");
      const objectStore = transaction.objectStore("standard_problems");

      if (!objectStore.indexNames.contains("by_slug")) {
        console.error("❌ STANDARD_PROBLEMS INDEX ERROR: by_slug index not found", {
          availableIndexes: Array.from(objectStore.indexNames),
          storeName: "standard_problems",
          requestedIndex: "by_slug"
        });
        logger.error("❌ Index 'by_slug' not found in 'standard_problems'.");
        return reject(new Error("Index 'by_slug' not found."));
      }

      let index;
      try {
        index = objectStore.index("by_slug");
      } catch (error) {
        console.error("❌ STANDARD_PROBLEMS INDEX ACCESS ERROR:", {
          error: error.message,
          availableIndexes: Array.from(objectStore.indexNames),
          storeName: "standard_problems"
        });
        return reject(error);
      }

      logger.info("📌 Querying standard_problems with slug:", slug);
      const request = index.get(slug);

      request.onsuccess = (event) => {
        const problem = event.target.result;
        logger.info("🔍 Query Result:", problem);

        if (problem) {
          logger.info("✅ Found problem in standard_problems:", problem);
          resolve(problem); // ✅ Directly resolve the problem object
        } else {
          logger.warn("⚠️ Problem not found in standard_problems.");
          resolve(null); // ✅ Resolve null if not found
        }
      };

      request.onerror = (event) => {
        logger.error(
          "❌ Error querying standard_problems:",
          event.target.error
        );
        reject(new Error("Failed to retrieve the problem: " + event.target.error));
      };
    });
  } catch (error) {
    logger.error("❌ Error in getProblemFromStandardProblems:", error);
    throw error;
  }
}

export async function updateStandardProblemsFromData(problems) {
  try {
    if (!Array.isArray(problems)) {
      throw new Error("❌ Invalid data: expected an array.");
    }

    logger.info("📌 Loaded", problems.length, "problems from local JSON");

    const db = await openDB();
    if (!db) throw new Error("❌ Failed to open IndexedDB.");

    return new Promise((resolve, reject) => {
      const transaction = db.transaction(["standard_problems"], "readwrite");
      const store = transaction.objectStore("standard_problems");

      let updatedCount = 0;

      problems.forEach((problem) => {
        logger.info(problem);
        const request = store.put(problem);
        request.onsuccess = () => {
          updatedCount++;
        };

        request.onerror = (event) => {
          logger.error("❌ Error updating problem:", event.target.error);
        };
      });

      transaction.oncomplete = () => {
        logger.info(`✅ Successfully updated ${updatedCount} problems.`);
        resolve(updatedCount);
      };

      transaction.onerror = (event) => {
        logger.error("❌ Transaction failed:", event.target.error);
        reject(new Error("Transaction failed: " + event.target.error));
      };
    });
  } catch (error) {
    logger.error("❌ updateStandardProblemsFromData error:", error);
    throw error;
  }
}

export async function updateStandardProblems(jsonFilePath) {
  try {
    logger.info("📌 updateStandardProblems called with:", { jsonFilePath });

    // Fetch the JSON file
    const response = jsonFilePath;
    if (!response.ok) throw new Error("❌ Failed to fetch JSON file.");

    const problems = await response.json();

    logger.info("📌 Fetched problems data:", problems.length, "problems");

    const db = await openDB();
    if (!db) throw new Error("❌ Failed to open IndexedDB.");

    return new Promise((resolve, reject) => {
      const transaction = db.transaction(["standard_problems"], "readwrite");
      const store = transaction.objectStore("standard_problems");

      let updatedCount = 0;

      problems.forEach((problem) => {
        const request = store.put(problem);

        request.onsuccess = () => {
          updatedCount++;
        };

        request.onerror = (event) => {
          logger.error("❌ Error updating problem:", event.target.error);
        };
      });

      transaction.oncomplete = () => {
        logger.info(
          `✅ Successfully updated ${updatedCount} problems in IndexedDB.`
        );
        resolve(updatedCount);
      };

      transaction.onerror = (event) => {
        logger.error("❌ Transaction error:", event.target.error);
        reject(new Error("Transaction failed: " + event.target.error));
      };
    });
  } catch (error) {
    logger.error("❌ Error in updateStandardProblems:", error);
    throw error;
  }
}

export async function getAllStandardProblems() {
  const db = await openDB();
  const tx = db.transaction("standard_problems", "readonly");
  const store = tx.objectStore("standard_problems");
  const request = store.getAll();

  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
}

export async function fetchProblemById(problemId) {
  try {
    const db = await openDB();
    const tx = db.transaction("standard_problems", "readonly"); // Adjust store name if needed
    const store = tx.objectStore("standard_problems");

    return new Promise((resolve, reject) => {
      const request = store.get(problemId);
      request.onsuccess = () => {
        if (request.result) {
          resolve(request.result);
        } else {
          logger.warn(`⚠️ Problem with ID ${problemId} not found.`);
          resolve(null); // Return null if not found
        }
      };
      request.onerror = () => reject(request.error);
    });
  } catch (error) {
    logger.error(`❌ Error fetching problem ${problemId}:`, error);
    return null;
  }
}

export async function normalizeTagForStandardProblems() {
  let problems = await getAllStandardProblems();
  problems.forEach((problem) => {
    problem.tags = problem.tags.map((tag) => tag.trim().toLowerCase());
  });

  logger.info(problems);
  const db = await openDB();
  const tx = db.transaction("standard_problems", "readwrite");
  const store = tx.objectStore("standard_problems");
  problems.forEach((problem) => {
    store.put(problem);
  });
}

/**
 * True when `existingRecords` (already-stored standard_problems) need to be
 * re-seeded from the bundled JSON: either they predate the DS×Technique
 * classification entirely (missing primary_ds), or a record's cell no
 * longer matches the bundled ground truth (e.g. a reclassification changed
 * primary_ds/primary_technique for existing problems). Missing-field alone
 * can't detect the second case -- pre-reclassification records already HAD
 * a primary_ds/cell, just a stale one, so the field is present but wrong.
 * Only records the bundle still recognizes (by id) are compared; an id
 * absent from the current bundle has nothing to compare against and is left
 * alone. Exported so onboardingService.js's own "does this user need a
 * reseed" gate checks the exact same condition insertStandardProblems will
 * act on, rather than a narrower copy that can silently drift out of sync.
 * @param {Object[]} existingRecords
 * @returns {boolean}
 */
export function needsStandardProblemsRefresh(existingRecords) {
  if (!existingRecords || existingRecords.length === 0) return false;
  const bundledById = new Map(loadStandardProblems().map((p) => [p.id, p]));
  return existingRecords.some((p) => {
    if (p.primary_ds === undefined) return true;
    // Records seeded before the ground-truth reclassification landed carry
    // primary_ds/cell but never got a solutions[] array -- their cell can
    // still match the current bundled data, so the cell-diff check alone
    // would never catch them. getProblemChain/getProblemClassification
    // (masteryNodes.js) fall back to the single primary_ds/primary_technique
    // pair when solutions is absent, silently degrading every compound
    // problem to look like a single-pair one for chain-readiness/relatedness.
    if (!Array.isArray(p.solutions) || p.solutions.length === 0) return true;
    const bundled = bundledById.get(p.id);
    return !!bundled && bundled.cell !== p.cell;
  });
}

export async function insertStandardProblems(passedDb = null) {
  // Use passed database connection (for test scenarios) or default openDB
  const db = passedDb || await openDB();

  // Check if already seeded (separate readonly transaction)
  const existingCheck = await new Promise((resolve, reject) => {
    const tx = db.transaction("standard_problems", "readonly");
    const store = tx.objectStore("standard_problems");
    const request = store.getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  // put() overwrites by id, so a refresh is a plain re-put.
  const needsClassificationRefresh = needsStandardProblemsRefresh(existingCheck);

  if (existingCheck.length > 0 && !needsClassificationRefresh) {
    logger.info("📚 standard_problems already seeded.");
    console.log(`📚 SEEDING SKIPPED: ${existingCheck.length} problems already exist in ${db.name}`);
    return;
  }

  // Lazy load the large JSON file only when seeding
  const standardProblems = await loadStandardProblems();

  if (needsClassificationRefresh) {
    console.log(`🔄 RESEEDING: refreshing ${existingCheck.length} standard problems with classification fields...`);
  }
  console.log(`🌱 SEEDING: Starting to insert ${standardProblems.length} standard problems...`);

  // Create a new readwrite transaction for inserting
  const tx = db.transaction("standard_problems", "readwrite");
  const store = tx.objectStore("standard_problems");

  await Promise.all(
    standardProblems.map((problem) => {
      return new Promise((resolve, reject) => {
        logger.info("🧼 problem:", problem);
        const req = store.put(problem);
        req.onsuccess = resolve;
        req.onerror = () => reject(req.error);
      });
    })
  );

  logger.info(`✅ Inserted ${standardProblems.length} standard problems.`);
  console.log(`✅ SEEDING COMPLETE: ${standardProblems.length} problems inserted into ${db.name}`);
}
