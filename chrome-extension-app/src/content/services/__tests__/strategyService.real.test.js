import StrategyService from "../strategyService.js";

jest.mock("../../../shared/utils/logging/logger.js", () => ({
  __esModule: true,
  default: { error: jest.fn(), warn: jest.fn(), info: jest.fn() }
}));

describe("StrategyService", () => {
  describe("getHintLadder", () => {
    it("returns the verified chain ladder for a classified problem", () => {
      const ladder = StrategyService.getHintLadder({ id: 3 }, ["Hash Table", "String"]);

      expect(ladder.source).toBe("chain");
      expect(ladder.rungs.map((r) => r.kind)).toEqual([
        "structure",
        "technique",
        "cost",
        "approach"
      ]);
    });

    it("falls back to tag cues when the problem isn't classified", () => {
      const ladder = StrategyService.getHintLadder({ id: 99999999 }, ["Two Pointers"]);

      expect(ladder.source).toBe("primer");
      expect(ladder.rungs[0].nodes).toEqual(["two pointers"]);
    });

    it("returns null when nothing resolves", () => {
      expect(StrategyService.getHintLadder({ id: 99999999 }, [])).toBeNull();
    });

    it("returns null rather than throwing on a malformed problem", () => {
      expect(StrategyService.getHintLadder(null, [])).toBeNull();
    });
  });

  describe("getNodePrimers", () => {
    it("resolves page tags to node primer content", () => {
      const primers = StrategyService.getNodePrimers(["Hash Table"]);

      expect(primers).toHaveLength(1);
      expect(primers[0]).toMatchObject({ node: "hash table", node_type: "ds" });
      expect(primers[0].trigger).toBeTruthy();
    });

    it("returns an empty array for tags with no registered node", () => {
      expect(StrategyService.getNodePrimers(["Not A Node"])).toEqual([]);
    });
  });

  describe("getSolutionComparison", () => {
    it("returns the optimal solution and its alternatives", () => {
      const comparison = StrategyService.getSolutionComparison({ id: 42 });

      expect(comparison.optimal.techniques).toEqual(["two pointers"]);
      expect(comparison.alternatives).toHaveLength(2);
    });

    it("returns null for an unclassified problem", () => {
      expect(StrategyService.getSolutionComparison({ id: 99999999 })).toBeNull();
    });
  });

  describe("getStrategyForNode", () => {
    it("looks up primer content by node id", () => {
      expect(StrategyService.getStrategyForNode("sliding window")).toMatchObject({
        node: "sliding window",
        node_type: "technique"
      });
    });

    it("returns null for an unregistered id", () => {
      expect(StrategyService.getStrategyForNode("nope")).toBeNull();
    });
  });
});
