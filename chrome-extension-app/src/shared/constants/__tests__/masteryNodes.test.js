import {
  getProblemClassification,
  getProblemMetadata,
  getProblemChain,
  getCompoundProblems,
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
        primary_technique: "none",
        cell: "hash table::none",
        cell_status: "direct"
      });
    });

    it("resolves by id when leetcode_id absent", () => {
      const cls = getProblemClassification({ id: 1 });
      expect(cls?.cell).toBe("hash table::none");
    });

    it("resolves by problem_id as last numeric fallback", () => {
      const cls = getProblemClassification({ problem_id: 1 });
      expect(cls?.cell).toBe("hash table::none");
    });

    it("resolves by slug when no numeric id matches", () => {
      const cls = getProblemClassification({ slug: "two-sum" });
      expect(cls?.primary_ds).toBe("hash table");
    });

    it("prefers leetcode_id over a conflicting slug", () => {
      const cls = getProblemClassification({ leetcode_id: 1, slug: "add-two-numbers" });
      expect(cls?.cell).toBe("hash table::none");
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

  describe("getProblemChain", () => {
    it("returns the direct-cell ds-only chain for Two Sum (hash table::none)", () => {
      const chain = getProblemChain({ leetcode_id: 1 });
      expect(chain).toEqual({ ds: ["hash table"], techniques: [] });
    });

    it("returns the full multi-technique chain for Add Two Numbers", () => {
      const chain = getProblemChain({ leetcode_id: 2 });
      expect(chain).toEqual({ ds: ["linked list"], techniques: ["simulation", "math"] });
    });

    it("returns null for unknown problems and null input", () => {
      expect(getProblemChain({ leetcode_id: 999999 })).toBeNull();
      expect(getProblemChain(null)).toBeNull();
    });

    it("filters out unregistered technique vocabulary (e.g. 'offline processing') while keeping registered ones", () => {
      const chain = getProblemChain({ slug: "checking-existence-of-edge-length-limited-paths" });
      expect(chain.techniques).toEqual(["sorting", "two pointers"]);
      expect(chain.techniques).not.toContain("offline processing");
    });
  });

  describe("getCompoundProblems", () => {
    it("returns a non-empty list of chain problems", () => {
      const compound = getCompoundProblems();
      expect(compound.length).toBeGreaterThan(0);
    });

    it("includes Add Two Numbers with its full ordered technique chain", () => {
      const compound = getCompoundProblems();
      const entry = compound.find((p) => p.id === 2);
      expect(entry).toMatchObject({ title: "Add Two Numbers", ds: ["linked list"], techniques: ["simulation", "math"] });
    });

    it("every entry actually chains more than one ds or more than one technique", () => {
      const compound = getCompoundProblems();
      for (const p of compound) {
        expect(p.ds.length > 1 || p.techniques.length > 1).toBe(true);
      }
    });

    it("is cached -- repeated calls return the same array reference", () => {
      expect(getCompoundProblems()).toBe(getCompoundProblems());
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
      expect(config.minAttemptsRequired).toBe(18);
      expect(config.minUniqueRequired).toBe(13);
      expect(config.breadthGate.type).toBe("distinctTechniques");
      expect(config.breadthGate.minRequired).toBe(7);
    });

    it("returns full config for a technique node", () => {
      const config = getNodeConfig("dynamic programming");
      expect(config.node_type).toBe("technique");
      expect(config.breadthGate.type).toBe("distinctDs");
      expect(config.breadthGate.minRequired).toBe(2);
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
    it("has 15 DS + 27 technique = 42 nodes", () => {
      expect(getDsNodeIds()).toHaveLength(15);
      expect(getTechniqueNodeIds()).toHaveLength(27);
      expect(getAllNodeIds()).toHaveLength(42);
    });

    it("every problem's primary_ds and primary_technique are valid nodes or 'none'", () => {
      const dsIds = new Set(getDsNodeIds());
      const techIds = new Set(getTechniqueNodeIds());
      // Sample across the id range rather than all 2,986 for speed
      for (const id of [1, 100, 500, 1000, 2000, 3000]) {
        const cls = getProblemClassification({ leetcode_id: id });
        if (!cls) continue;
        expect(cls.primary_ds === "none" || dsIds.has(cls.primary_ds)).toBe(true);
        expect(cls.primary_technique === "none" || techIds.has(cls.primary_technique)).toBe(true);
      }
    });
  });

  describe("getUnclassifiedProblemIds", () => {
    it("returns no fallback problems (ground-truth pass classified everything)", () => {
      const ids = getUnclassifiedProblemIds();
      expect(ids).toHaveLength(0);
    });
  });
});
