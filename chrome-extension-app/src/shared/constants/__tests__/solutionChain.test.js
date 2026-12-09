import {
  buildHintLadder,
  getHintLadder,
  getNodePrimers,
  getAlternativeSolutions,
  getSolutionComparison
} from "../solutionChain.js";

describe("solutionChain", () => {
  describe("buildHintLadder", () => {
    it("builds the full four-rung ladder from a problem's optimal solution", () => {
      // #3 Longest Substring Without Repeating Characters
      const ladder = buildHintLadder({ id: 3 });

      expect(ladder.source).toBe("chain");
      expect(ladder.totalRungs).toBe(4);
      expect(ladder.rungs.map((r) => r.kind)).toEqual([
        "structure",
        "technique",
        "cost",
        "approach"
      ]);
      expect(ladder.rungs[0].nodes).toEqual(["hash table", "string"]);
      expect(ladder.rungs[1].nodes).toEqual(["sliding window"]);
      expect(ladder.rungs[2]).toMatchObject({ time: "O(n)", space: "O(min(n, m))" });
      expect(ladder.rungs[3].text).toMatch(/last seen index/);
    });

    it("collapses the technique rung when the optimal solution has none", () => {
      // #1 Two Sum -- hash table::none, techniques is []
      const ladder = buildHintLadder({ id: 1 });

      expect(ladder.rungs.map((r) => r.kind)).toEqual(["structure", "cost", "approach"]);
      expect(ladder.totalRungs).toBe(3);
    });

    it("renumbers levels contiguously after a collapse", () => {
      const ladder = buildHintLadder({ id: 1 });
      expect(ladder.rungs.map((r) => r.level)).toEqual([1, 2, 3]);
    });

    it("lists every structure a multi-DS solution needs", () => {
      // #146 LRU Cache -- hash table + doubly-linked list, no techniques
      const ladder = buildHintLadder({ id: 146 });

      expect(ladder.rungs[0].nodes).toEqual(["hash table", "doubly-linked list"]);
      expect(ladder.rungs[0].text).toBe("Built on hash table and doubly-linked list.");
    });

    it("joins three or more nodes with a serial comma", () => {
      // #300 Longest Increasing Subsequence -- binary search, DP, greedy
      const ladder = buildHintLadder({ id: 300 });
      const technique = ladder.rungs.find((r) => r.kind === "technique");

      expect(technique.nodes).toEqual(["binary search", "dynamic programming", "greedy"]);
      expect(technique.text).toBe(
        "Applies binary search, dynamic programming, and greedy."
      );
    });

    it("resolves by slug as well as by id", () => {
      expect(buildHintLadder({ slug: "two-sum" })).toEqual(buildHintLadder({ id: 1 }));
    });

    it("returns null for a problem outside the classified corpus", () => {
      expect(buildHintLadder({ id: 99999999 })).toBeNull();
    });
  });

  describe("getHintLadder", () => {
    it("prefers the verified chain over the tag fallback", () => {
      const ladder = getHintLadder({ id: 1 }, ["Array", "Hash Table"]);
      expect(ladder.source).toBe("chain");
    });

    it("falls back to tag-resolved node cues when the problem is unclassified", () => {
      const ladder = getHintLadder({ id: 99999999 }, ["Hash Table", "Sliding Window"]);

      expect(ladder.source).toBe("primer");
      expect(ladder.rungs.map((r) => r.nodes[0])).toEqual([
        "hash table",
        "sliding window"
      ]);
      // No verified answer exists, so nothing may claim to be the approach.
      expect(ladder.rungs.every((r) => r.kind === "cue")).toBe(true);
    });

    it("returns null when neither the chain nor the tags resolve", () => {
      expect(getHintLadder({ id: 99999999 }, ["Not A Real Tag"])).toBeNull();
    });
  });

  describe("getNodePrimers", () => {
    it("resolves raw page tags to node primers, case-insensitively", () => {
      const primers = getNodePrimers(["Hash Table", "SLIDING WINDOW"]);
      expect(primers.map((p) => p.node)).toEqual(["hash table", "sliding window"]);
      expect(primers[0].trigger).toBeTruthy();
    });

    it("drops tags that aren't registered nodes", () => {
      expect(getNodePrimers(["array", "not-a-node"]).map((p) => p.node)).toEqual([
        "array"
      ]);
    });

    it("de-duplicates repeated tags", () => {
      expect(getNodePrimers(["array", "Array"])).toHaveLength(1);
    });
  });

  describe("getAlternativeSolutions", () => {
    it("returns every solution after the optimal one", () => {
      // #42 Trapping Rain Water -- two pointers, then DP+prefix sum, then monotonic stack
      const alternatives = getAlternativeSolutions({ id: 42 });

      expect(alternatives).toHaveLength(2);
      expect(alternatives[0].techniques).toEqual(["dynamic programming", "prefix sum"]);
      expect(alternatives[1].techniques).toEqual(["monotonic stack"]);
    });

    it("keys on array position, not the non-unique rank field", () => {
      // #200 Number of Islands carries TWO rank-1 entries (DFS and BFS) then a
      // rank-3. Position, not rank, decides what counts as an alternative.
      const solutions = getSolutionComparison({ id: 200 });

      expect(solutions.optimal.techniques).toEqual(["depth-first search"]);
      expect(solutions.alternatives).toHaveLength(2);
      expect(solutions.alternatives[0].techniques).toEqual(["breadth-first search"]);
    });

    it("returns an empty list when the problem has only one solution", () => {
      expect(getAlternativeSolutions({ id: 146 })).toEqual([]);
    });

    it("returns an empty list for an unclassified problem", () => {
      expect(getAlternativeSolutions({ id: 99999999 })).toEqual([]);
    });
  });

  describe("getSolutionComparison", () => {
    it("pairs display metadata with the optimal solution and its alternatives", () => {
      const comparison = getSolutionComparison({ id: 42 });

      expect(comparison.problem).toMatchObject({
        id: 42,
        title: "Trapping Rain Water"
      });
      expect(comparison.optimal).toMatchObject({
        time: "O(n)",
        space: "O(1)",
        techniques: ["two pointers"]
      });
      expect(comparison.alternatives).toHaveLength(2);
    });

    it("returns null for an unclassified problem", () => {
      expect(getSolutionComparison({ id: 99999999 })).toBeNull();
    });
  });
});
