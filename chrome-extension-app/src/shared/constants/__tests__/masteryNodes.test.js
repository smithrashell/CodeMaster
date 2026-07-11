import {
  getProblemClassification,
  getProblemMetadata,
  isCreditable,
  getNodeConfig,
  isDsNode,
  isTechniqueNode,
  getAllNodeIds,
  getDsNodeIds,
  getTechniqueNodeIds,
  getUnclassifiedProblemIds
} from "../masteryNodes.js";

describe("masteryNodes", () => {
  describe("getProblemClassification", () => {
    it("resolves by leetcode_id", () => {
      const cls = getProblemClassification({ leetcode_id: 1 });
      expect(cls).toEqual({
        primary_ds: "hash table",
        primary_technique: "counting",
        cell: "hash table::counting",
        cell_status: "confirmed"
      });
    });

    it("resolves by id when leetcode_id absent", () => {
      const cls = getProblemClassification({ id: 1 });
      expect(cls?.cell).toBe("hash table::counting");
    });

    it("resolves by problem_id as last numeric fallback", () => {
      const cls = getProblemClassification({ problem_id: 1 });
      expect(cls?.cell).toBe("hash table::counting");
    });

    it("resolves by slug when no numeric id matches", () => {
      const cls = getProblemClassification({ slug: "two-sum" });
      expect(cls?.primary_ds).toBe("hash table");
    });

    it("prefers leetcode_id over a conflicting slug", () => {
      const cls = getProblemClassification({ leetcode_id: 1, slug: "add-two-numbers" });
      expect(cls?.cell).toBe("hash table::counting");
    });

    it("returns null for unknown problems and null input", () => {
      expect(getProblemClassification({ leetcode_id: 999999 })).toBeNull();
      expect(getProblemClassification(null)).toBeNull();
      expect(getProblemClassification({})).toBeNull();
    });
  });

  describe("getProblemMetadata", () => {
    it("resolves title/difficulty/slug by leetcode_id, using the same lookup as getProblemClassification", () => {
      const meta = getProblemMetadata({ leetcode_id: 1 });
      expect(meta).toEqual({ id: 1, title: "Two Sum", slug: "two-sum", difficulty: "Easy" });
    });

    it("resolves by slug when no numeric id matches", () => {
      const meta = getProblemMetadata({ slug: "two-sum" });
      expect(meta?.title).toBe("Two Sum");
    });

    it("returns null for unknown problems and null input", () => {
      expect(getProblemMetadata({ leetcode_id: 999999 })).toBeNull();
      expect(getProblemMetadata(null)).toBeNull();
      expect(getProblemMetadata({})).toBeNull();
    });
  });

  describe("isCreditable", () => {
    it("accepts confirmed and novel cells", () => {
      expect(isCreditable({ cell_status: "confirmed" })).toBe(true);
      expect(isCreditable({ cell_status: "novel" })).toBe(true);
    });

    it("rejects fallback classifications and null", () => {
      expect(isCreditable({ cell_status: "fallback" })).toBe(false);
      expect(isCreditable(null)).toBe(false);
    });
  });

  describe("node config", () => {
    it("returns full config for a DS node", () => {
      const config = getNodeConfig("array");
      expect(config.node_type).toBe("ds");
      expect(config.masteryThreshold).toBe(0.75);
      expect(config.minAttemptsRequired).toBe(19);
      expect(config.minUniqueRequired).toBe(14);
      expect(config.breadthGate.type).toBe("distinctTechniques");
      expect(config.breadthGate.minRequired).toBe(6);
    });

    it("returns full config for a technique node", () => {
      const config = getNodeConfig("dynamic programming");
      expect(config.node_type).toBe("technique");
      expect(config.breadthGate.type).toBe("distinctDs");
      expect(config.breadthGate.minRequired).toBe(2);
    });

    it("monotonic queue breadth gate relaxes to 1 (single-DS technique)", () => {
      expect(getNodeConfig("monotonic queue").breadthGate.minRequired).toBe(1);
    });

    it("returns null for non-node tags", () => {
      expect(getNodeConfig("ordered set")).toBeNull();
      expect(getNodeConfig("game theory")).toBeNull();
    });

    it("discriminates DS vs technique nodes", () => {
      expect(isDsNode("array")).toBe(true);
      expect(isTechniqueNode("array")).toBe(false);
      expect(isTechniqueNode("two pointers")).toBe(true);
      expect(isDsNode("not a node")).toBe(false);
    });
  });

  describe("node universe", () => {
    it("has 14 DS + 26 technique = 40 nodes", () => {
      expect(getDsNodeIds()).toHaveLength(14);
      expect(getTechniqueNodeIds()).toHaveLength(26);
      expect(getAllNodeIds()).toHaveLength(40);
    });

    it("every problem's primary_ds and primary_technique are valid nodes", () => {
      const nodeIds = new Set(getAllNodeIds());
      const dsIds = new Set(getDsNodeIds());
      const techIds = new Set(getTechniqueNodeIds());
      // Sample across the id range rather than all 2,986 for speed
      for (const id of [1, 100, 500, 1000, 2000, 3000]) {
        const cls = getProblemClassification({ leetcode_id: id });
        if (!cls) continue;
        expect(nodeIds.has(cls.primary_ds)).toBe(true);
        expect(dsIds.has(cls.primary_ds)).toBe(true);
        expect(techIds.has(cls.primary_technique)).toBe(true);
      }
    });
  });

  describe("getUnclassifiedProblemIds", () => {
    it("returns exactly the 38 fallback problems", () => {
      const ids = getUnclassifiedProblemIds();
      expect(ids).toHaveLength(38);
      ids.forEach((id) => {
        const cls = getProblemClassification({ leetcode_id: id });
        expect(cls.cell_status).toBe("fallback");
        expect(isCreditable(cls)).toBe(false);
      });
    });
  });
});
