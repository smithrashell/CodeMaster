#!/usr/bin/env node
/**
 * generate_strategy_data.js — regenerates constants/strategy_data.json.
 *
 * Run: node scripts/generate_strategy_data.js
 *
 * The old strategy_data.json was keyed on the 68 LeetCode tags and carried a
 * `strategies[].when` array of cross-tag tips. Measured against the 204 live
 * DS×Technique cells, that array had a real tip for 58, generic filler for 22
 * ("Apply hash table with counting to combine their complementary strengths"),
 * and nothing for 110 -- with the filler landing on the highest-traffic cells.
 * Per-problem strategy now comes from each problem's own verified solution
 * chain (standard_problems_classified.json -> solutions[0]), so the cross-tag
 * array is deleted rather than regenerated.
 *
 * What survives here is strictly NODE-level: the primer content shown before a
 * problem starts, and the fallback for problems outside the classified corpus.
 * All of it is hand-written in NODE_CONTENT below. `trigger` is the recognition
 * cue ("what do I see in the statement that means reach for this") -- the one
 * thing no corpus statistic can produce, and the part that actually trains
 * pattern recognition.
 *
 * Nothing here is derived from corpus statistics. An earlier version carried a
 * per-node complexity profile computed from rank-1 solution times; it was cut
 * because the hint ladder's cost rung already tells the learner THIS problem's
 * real complexity at the moment it helps, and a node-wide average only
 * duplicates that earlier and less accurately.
 *
 * Node ids come from node_mastery.json, so the file always covers exactly the
 * registered mastery nodes -- no more, no less. That coverage check is now the
 * generator's real job.
 */

const fs = require("fs");
const path = require("path");

const CONSTANTS_DIR = path.join(
  __dirname,
  "..",
  "chrome-extension-app",
  "src",
  "shared",
  "constants"
);
const OUT_PATH = path.join(CONSTANTS_DIR, "strategy_data.json");

const NODE_MASTERY = require(path.join(CONSTANTS_DIR, "node_mastery.json"));
const PROBLEMS = require(path.join(CONSTANTS_DIR, "standard_problems_classified.json"));

/**
 * Hand-written per-node prose. `overview` and `strategy` are carried over from
 * the previous tag-keyed file where they were already good; `intervals` (never
 * had an entry) and `monotonic queue` (had pure filler) are written fresh.
 * `trigger` is new for every node.
 */
const NODE_CONTENT = {
  // ---- data structures ----
  "array": {
    overview:
      "The foundational data structure for indexed access and sequential processing, appearing in over 1/3 of all problems.",
    strategy:
      "Use index-based traversal and consider multiple pointers for optimization. Prefix sums and sliding windows often eliminate nested loops.",
    trigger:
      "Input is already a flat indexed sequence and the answer depends on position or order. Reach past it when you need lookup by value instead."
  },
  "hash table": {
    overview:
      "Data structure providing O(1) average-case lookup, insertion, and deletion operations using key-value mapping.",
    strategy:
      "Use for frequency counting, fast lookups, and eliminating nested loops. Consider space-time tradeoffs and collision handling.",
    trigger:
      "You catch yourself scanning to answer \"have I seen this before?\" or \"how many of these are there?\" — that inner loop becomes a lookup."
  },
  "string": {
    overview:
      "Character sequence problems involving pattern matching, manipulation, and analysis of textual data structures.",
    strategy:
      "Consider character frequency maps and sliding window techniques. Pattern matching often benefits from KMP or Z-algorithm.",
    trigger:
      "Same shape as array work, but check the alphabet first: a fixed 26- or 128-slot table usually replaces the hash map."
  },
  "matrix": {
    overview:
      "Two-dimensional array structure useful for grid-based problems and spatial relationship modeling.",
    strategy:
      "Consider direction vectors for neighbor access. Use DFS/BFS for connected component problems and path finding.",
    trigger:
      "Grid input addressed by (row, col), and the question is about neighbours, regions, or something spreading across cells."
  },
  "stack": {
    overview:
      "Last-In-First-Out (LIFO) data structure supporting push, pop, and peek operations for sequential processing.",
    strategy:
      "Use for problems requiring reversal, matching brackets, or maintaining order constraints. Consider monotonic stack variants.",
    trigger:
      "The question is about the most recent unmatched thing — brackets, nesting, undo, or the previous element still waiting to be resolved."
  },
  "binary tree": {
    overview:
      "Tree data structure where each node has at most two children, referred to as left and right child.",
    strategy:
      "Master three traversal orders: inorder, preorder, postorder. Consider level-order traversal for breadth-first problems.",
    trigger:
      "Nodes with left/right children and a question about paths, depths, or subtrees — recursion mirrors the structure for free."
  },
  "graph": {
    overview:
      "Data structure representing relationships between entities through vertices connected by edges.",
    strategy:
      "Choose DFS for path-related problems, BFS for shortest paths. Consider adjacency list vs matrix representation based on density.",
    trigger:
      "Entities with arbitrary connections — an explicit edge list, or an implicit \"states you can move between\" that you build yourself."
  },
  "queue": {
    overview:
      "First-In-First-Out (FIFO) data structure supporting enqueue and dequeue operations for sequential processing.",
    strategy:
      "Use for level-order traversals and problems requiring processing in arrival order. Consider circular queue for efficiency.",
    trigger:
      "You must process in arrival order, or expand outward one full layer at a time."
  },
  "tree": {
    overview:
      "Hierarchical data structure with nodes connected by edges, forming connected acyclic graph structure.",
    strategy:
      "Use recursion for natural tree traversal patterns. Consider iterative approaches with explicit stacks for optimization.",
    trigger:
      "Hierarchical and acyclic with an arbitrary branching factor — parent/child structure without the two-child guarantee."
  },
  "heap (priority queue)": {
    overview:
      "Complete binary tree with heap property, enabling efficient priority queue operations and selection algorithms.",
    strategy:
      "Use for top-k problems and maintaining extremes efficiently. Min-heap for smallest elements, max-heap for largest elements.",
    trigger:
      "You repeatedly need the current best or worst element while the set keeps changing — \"top k\", \"k-th largest\", \"merge k sorted\"."
  },
  "linked list": {
    overview:
      "Linear data structure where elements are stored in nodes containing data and pointer to next node.",
    strategy:
      "Use two pointers for cycle detection and finding middle. Dummy nodes simplify edge case handling in modifications.",
    trigger:
      "Sequential nodes with no indexing, where rewiring pointers is the actual operation. A dummy head kills most of the edge cases."
  },
  "union find": {
    overview:
      "Data structure for tracking disjoint sets with efficient union and find operations for connectivity queries.",
    strategy:
      "Use path compression and union by rank for optimal performance. Excellent for connectivity problems and cycle detection.",
    trigger:
      "Connectivity asked incrementally — \"are these two joined?\" while edges keep arriving — and you never need the path itself."
  },
  "trie": {
    overview:
      "Tree-like data structure for storing strings with shared prefixes efficiently, enabling fast prefix operations.",
    strategy:
      "Build trie for prefix-related string problems. Each node represents character, paths from root represent complete strings.",
    trigger:
      "Many strings that share prefixes, and the query is by prefix rather than by whole word."
  },
  "binary search tree": {
    overview:
      "Binary tree with ordering property where left subtree values are less than node, which is less than right subtree values.",
    strategy:
      "Leverage BST property for O(log n) operations. Inorder traversal gives sorted sequence for many problems.",
    trigger:
      "A binary tree where the statement guarantees ordering — inorder hands you the sorted sequence for free."
  },
  "doubly-linked list": {
    overview:
      "Linked list variant where each node has pointers to both next and previous nodes for bidirectional traversal.",
    strategy:
      "Leverage bidirectional pointers for efficient insertion and deletion. Useful for implementing LRU caches and deques.",
    trigger:
      "You need O(1) removal of a node you already hold a reference to — nearly always paired with a hash map doing the lookup."
  },

  // ---- techniques ----
  "dynamic programming": {
    overview:
      "Problem-solving technique that breaks complex problems into overlapping subproblems with optimal substructure.",
    strategy:
      "Identify overlapping subproblems and optimal substructure. Start with recursive solution, then add memoization or build bottom-up table.",
    trigger:
      "The brute force recomputes the same subproblem, and each choice constrains the next — counting or optimizing over sequences of decisions."
  },
  "sorting": {
    overview:
      "Algorithms for arranging elements in specific order, often serving as preprocessing step for other algorithms.",
    strategy:
      "Consider whether order matters for the solution approach. Custom comparators enable complex sorting criteria and logic.",
    trigger:
      "Order isn't given but the answer depends on it. Sorting first is usually what unlocks two pointers, greedy, or binary search."
  },
  "math": {
    overview:
      "Problems requiring mathematical concepts, formulas, number theory, and computational mathematics.",
    strategy:
      "Look for mathematical patterns and closed-form solutions. Consider modular arithmetic for large numbers and overflow prevention.",
    trigger:
      "Constraints are far too large to iterate, or the examples hint at a closed form — look for a formula, a parity argument, or modular arithmetic."
  },
  "counting": {
    overview:
      "Problems involving frequency analysis, occurrence tracking, and statistical counting operations on data.",
    strategy:
      "Use hash maps for frequency counting. Consider prefix sums for range counting queries and sliding window for subarray counts.",
    trigger:
      "The answer depends on how many times things occur, not on where they occur."
  },
  "depth-first search": {
    overview:
      "Graph traversal algorithm that explores as far as possible along each branch before backtracking.",
    strategy:
      "Use for path finding, cycle detection, and topological sorting. Mark visited nodes to avoid infinite loops in cyclic graphs.",
    trigger:
      "Follow one path to its end before trying the next — connected regions, enumerating all paths, or cycle detection."
  },
  "greedy": {
    overview:
      "Algorithm paradigm that makes locally optimal choices at each step to find global optimum solution.",
    strategy:
      "Identify problems with optimal substructure but no overlapping subproblems. Sort data first when order matters for greedy choice.",
    trigger:
      "A locally best choice is provably safe — usually visible only after sorting — and you never need to revisit it."
  },
  "two pointers": {
    overview:
      "Technique using two indices to traverse data structure from different positions or directions efficiently.",
    strategy:
      "Use for array/string problems needing O(n) time complexity. Consider fast-slow pointers for cycle detection in linked lists.",
    trigger:
      "A sorted or sortable sequence where moving one end inward rules out a whole side at once. Also fast/slow pointers on a linked list."
  },
  "prefix sum": {
    overview:
      "Preprocessing technique storing cumulative sums to answer range sum queries efficiently in constant time.",
    strategy:
      "Build prefix array where prefix[i] = sum from 0 to i. Range sum = prefix[j] - prefix[i-1] for range [i,j].",
    trigger:
      "Repeated range queries over an array that doesn't change, or \"count the subarrays summing to k\"."
  },
  "binary search": {
    overview:
      "Efficient search algorithm that repeatedly divides sorted search space in half to find target values.",
    strategy:
      "Look for monotonic properties in the search space. Use template: while(left < right) with careful boundary handling to avoid infinite loops.",
    trigger:
      "The search space is monotonic: if a candidate works, everything above it works too. Includes binary-searching the answer, not just an index."
  },
  "simulation": {
    overview:
      "Direct implementation of problem requirements by mimicking the described process step-by-step systematically.",
    strategy:
      "Break down complex requirements into simple steps. Handle edge cases carefully and validate intermediate states.",
    trigger:
      "The statement describes a process and the ask is to execute it faithfully — no shortcut is available, and looking for one wastes time."
  },
  "bit manipulation": {
    overview:
      "Techniques for manipulating individual bits in binary representations to solve problems efficiently.",
    strategy:
      "Master basic operations: AND, OR, XOR, bit shifts. XOR is particularly useful for finding unique elements and toggling states.",
    trigger:
      "Small fixed-size state, something that cancels in pairs (XOR), or subsets of a set of roughly 20 elements or fewer."
  },
  "sliding window": {
    overview:
      "Technique maintaining a window of elements and sliding it across data structure to solve subarray problems.",
    strategy:
      "Identify subarray/substring problems with constraints. Expand window when possible, contract when constraint is violated.",
    trigger:
      "A contiguous subarray or substring under a constraint that only gets worse as the window grows — expand right, contract left."
  },
  "breadth-first search": {
    overview:
      "Graph traversal algorithm that explores neighbors before moving to next level vertices, guaranteeing shortest paths.",
    strategy:
      "Use for shortest path in unweighted graphs and level-order tree traversal. Queue-based implementation is standard.",
    trigger:
      "Shortest path where every edge costs the same, or anything that needs strict layer-by-layer order."
  },
  "enumeration": {
    overview:
      "Systematic counting or listing of all possible cases or solutions to explore the complete solution space.",
    strategy:
      "Generate all valid cases systematically. Use backtracking for complex constraints and pruning for efficiency.",
    trigger:
      "Constraints are small enough to try every case, and the real work is organizing them so none is missed or double-counted."
  },
  "backtracking": {
    overview:
      "Algorithmic approach that incrementally builds solutions and abandons candidates that cannot lead to valid solutions.",
    strategy:
      "Use for generating all possible solutions systematically. Implement proper pruning to avoid unnecessary exploration of invalid paths.",
    trigger:
      "Build a candidate step by step, abandon it the moment it can't work, undo, try the next branch — permutations, subsets, board placement."
  },
  "monotonic stack": {
    overview:
      "Stack variant that maintains elements in monotonic order, useful for finding next greater/smaller elements.",
    strategy:
      "Maintain increasing or decreasing order by popping elements. Useful for histogram problems and temperature-like queries.",
    trigger:
      "\"Next greater/smaller element\", or spans bounded on both sides — a new element makes earlier ones permanently irrelevant, so you pop them."
  },
  "string matching": {
    overview:
      "Finding occurrences of pattern strings within text using efficient algorithms like KMP, Rabin-Karp, or Z-algorithm.",
    strategy:
      "Use KMP for single pattern matching, Aho-Corasick for multiple patterns. Rolling hash enables fast average-case matching.",
    trigger:
      "Locating a pattern inside a text where the naive scan is O(n·m) — KMP, Z-algorithm, or a rolling hash."
  },
  "divide and conquer": {
    overview:
      "Algorithm design paradigm that recursively breaks problems into smaller independent subproblems.",
    strategy:
      "Divide problem into independent subproblems, solve recursively, then combine results. Often yields O(n log n) time complexity.",
    trigger:
      "The problem splits into halves whose results combine cheaply. Unlike DP, the subproblems don't overlap — nothing is worth caching."
  },
  "shortest path": {
    overview:
      "Finding minimum cost path between vertices in weighted graphs using various algorithmic approaches.",
    strategy:
      "Use BFS for unweighted graphs, Dijkstra for non-negative weights. Consider Floyd-Warshall for all-pairs shortest paths.",
    trigger:
      "Weighted edges and a minimum-cost route: Dijkstra for non-negative weights, Bellman-Ford when negatives exist, Floyd-Warshall for all pairs."
  },
  "bitmask": {
    overview:
      "Technique using bit patterns to represent sets of states or subsets efficiently in dynamic programming.",
    strategy:
      "Use for subset enumeration and state compression in DP. Each bit represents inclusion/exclusion of an element.",
    trigger:
      "The state you need to remember is \"which subset of these ≤20 items have I used\" — pack it into an integer and DP over it."
  },
  "topological sort": {
    overview:
      "Linear ordering of vertices in directed acyclic graph respecting edge directions, used in dependency resolution.",
    strategy:
      "Use Kahn's algorithm (BFS-based) or DFS-based approach. Check for cycles before attempting topological ordering.",
    trigger:
      "Directed dependencies plus an ordering question — \"can this be scheduled at all\" or \"in what order\"."
  },
  "recursion": {
    overview:
      "Problem-solving approach where function calls itself with smaller subproblems until reaching base cases.",
    strategy:
      "Define base cases clearly and ensure progress toward base case. Consider memoization for overlapping subproblems.",
    trigger:
      "The problem is defined in terms of itself and the data is self-similar. This is the shape of the solution, not an optimization."
  },
  "combinatorics": {
    overview:
      "Branch of mathematics concerning counting, arrangement, and selection of objects in systematic ways.",
    strategy:
      "Use factorial, combination, and permutation formulas. Dynamic programming helps with complex counting problems involving constraints.",
    trigger:
      "Count arrangements or selections without ever constructing them — the answer is a formula, usually taken modulo a large prime."
  },
  "intervals": {
    overview:
      "Problems over [start, end] pairs — merging overlaps, detecting conflicts, and packing intervals under constraints.",
    strategy:
      "Sort by start for merging, by end for scheduling and greedy variants. Two intervals overlap when a.start <= b.end && b.start <= a.end; merging keeps a running maximum end.",
    trigger:
      "Input is [start, end] pairs and the ask is overlap, merging, or fitting them together. Sorting by one endpoint comes first, almost always."
  },
  "geometry": {
    overview:
      "Problems involving geometric shapes, coordinates, distances, and spatial relationships in 2D or 3D space.",
    strategy:
      "Use coordinate geometry formulas for distance and area calculations. Consider precision issues with floating-point arithmetic.",
    trigger:
      "Coordinates, distances, areas, or orientation. Prefer integer arithmetic (compare squared distances, use cross products) over floating-point."
  },
  "memoization": {
    overview:
      "Optimization technique storing results of expensive function calls to avoid recomputation in recursive solutions.",
    strategy:
      "Add cache to recursive solutions with overlapping subproblems. Use dictionary or array for storage based on state space.",
    trigger:
      "Top-down DP: the recursion is already correct and only re-solves states. Cache on the exact tuple that identifies a state."
  },
  "monotonic queue": {
    overview:
      "A deque kept in monotonic order so the current window's extreme value always sits at the front, giving O(1) amortized max or min over a sliding window.",
    strategy:
      "Store indices rather than values. Pop from the front once an index falls outside the window, and pop from the back while those elements can never beat the incoming one.",
    trigger:
      "A sliding window that needs the maximum or minimum of the window itself — the case a plain sliding window can't answer in O(1)."
  }
};

function registeredNodes() {
  return [
    ...NODE_MASTERY.dsNodes.map((n) => ({ id: n.id, node_type: "ds" })),
    ...NODE_MASTERY.techniqueNodes.map((n) => ({ id: n.id, node_type: "technique" }))
  ];
}

function main() {
  const nodes = [];
  const missing = [];

  for (const { id, node_type } of registeredNodes()) {
    const content = NODE_CONTENT[id];
    if (!content) {
      missing.push(id);
      continue;
    }
    nodes.push({
      node: id,
      node_type,
      overview: content.overview,
      strategy: content.strategy,
      trigger: content.trigger
    });
  }

  if (missing.length) {
    console.error(
      `❌ ${missing.length} registered node(s) have no NODE_CONTENT entry: ${missing.join(", ")}`
    );
    process.exit(1);
  }

  const output = {
    generatedFrom: {
      nodeIds: "node_mastery.json",
      notes: [
        "overview/strategy/trigger are hand-written in scripts/generate_strategy_data.js -- regenerating never invents prose. What it does is guarantee this file covers exactly the registered mastery nodes, failing loudly when one has no content.",
        "A derived complexity_profile per node was dropped: the hint ladder's cost rung already gives the learner THIS problem's real time/space at the moment it's useful, which a corpus-wide average of the node only duplicates, worse and earlier.",
        "The old tag-keyed `strategies[].when` cross-tag tips were deleted, not regenerated -- per-problem strategy now comes from each problem's own solutions[0] chain.",
        `Regenerated ${new Date().toISOString().slice(0, 10)} against ${PROBLEMS.length} classified problems.`
      ]
    },
    nodes
  };

  fs.writeFileSync(OUT_PATH, JSON.stringify(output, null, 2) + "\n");
  console.log(`✅ Wrote ${nodes.length} node entries to ${path.relative(process.cwd(), OUT_PATH)}`);
}

main();
