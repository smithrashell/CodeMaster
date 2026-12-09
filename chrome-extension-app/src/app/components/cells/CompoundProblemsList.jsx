import React, { useEffect, useMemo, useState } from "react";
import { Box, Stack, Group, Text, Badge, Chip, TextInput, Checkbox, Loader } from "@mantine/core";
import { IconSearch, IconArrowRight, IconCheck } from "@tabler/icons-react";
import { getCompoundProblems } from "../../../shared/constants/masteryNodes.js";
import { formatNodeName } from "./cellTraversalHelpers.js";
import { ChromeAPIErrorHandler } from "../../../shared/services/chrome/chromeAPIErrorHandler.js";
import logger from "../../../shared/utils/logging/logger.js";

const DIFFICULTY_COLOR = { Easy: "green", Medium: "yellow", Hard: "red" };
const MAX_VISIBLE = 100;

const CHAIN_CHIPS = [
  { value: "all", label: "All" },
  { value: "technique", label: "Technique chain" },
  { value: "ds", label: "DS chain" },
  { value: "both", label: "Both" },
];

/** Which chip a problem belongs to -- mutually exclusive, mirrors getCompoundProblems' own ds.length>1 || techniques.length>1 filter, so every entry lands in exactly one non-"all" bucket. */
function chainKind(problem) {
  const hasDsChain = problem.ds.length > 1;
  const hasTechniqueChain = problem.techniques.length > 1;
  if (hasDsChain && hasTechniqueChain) return "both";
  if (hasDsChain) return "ds";
  return "technique";
}

function matchesChainFilter(problem, filter) {
  return filter === "all" || chainKind(problem) === filter;
}

/**
 * Title + difficulty on the left, the real ds/technique chain on the right
 * -- raw (unfiltered) chain values, same "display vs. credit" split as
 * getCompoundProblems itself. `attemptStatus` is undefined when the problem
 * has never been attempted (no badge at all), true when solved at least
 * once, false when attempted but never solved -- same convention as
 * CellAttemptLog.jsx's Solved/Attempted distinction.
 */
function CompoundProblemRow({ problem, attemptStatus }) {
  return (
    <Group justify="space-between" wrap="nowrap" py={6} gap="md" style={{ borderBottom: "1px solid var(--cm-border)" }}>
      <Group gap={8} wrap="nowrap" style={{ minWidth: 0, flex: "1 1 auto" }}>
        {problem.difficulty && (
          <Badge size="xs" color={DIFFICULTY_COLOR[problem.difficulty] || "gray"} variant="light">
            {problem.difficulty}
          </Badge>
        )}
        {attemptStatus !== undefined && (
          <Badge
            size="xs"
            variant="outline"
            color={attemptStatus ? "green" : "gray"}
            leftSection={attemptStatus ? <IconCheck size={10} /> : undefined}
          >
            {attemptStatus ? "Solved" : "Attempted"}
          </Badge>
        )}
        <Text size="sm" truncate>{problem.title}</Text>
      </Group>
      <Group gap={10} wrap="nowrap" style={{ flexShrink: 0 }}>
        {problem.ds.length > 1 && (
          <Text size="xs" c="dimmed">{problem.ds.map(formatNodeName).join(" + ")}</Text>
        )}
        {problem.techniques.length > 1 && (
          <Group gap={4} wrap="nowrap">
            {problem.techniques.map((technique, index) => (
              <Group gap={4} wrap="nowrap" key={technique}>
                {index > 0 && <IconArrowRight size={11} color="var(--cm-text-dimmed)" />}
                <Badge size="xs" variant="light" color="blue">{formatNodeName(technique)}</Badge>
              </Group>
            ))}
          </Group>
        )}
      </Group>
    </Group>
  );
}

/**
 * Browsable list of "compound" problems -- those whose optimal solution
 * chains more than one ds or more than one technique (e.g. Add Two Numbers:
 * linked list::[simulation, math]). Solving one of these credits every node
 * in the chain, not just the single primary cell (see tag_mastery.js's
 * buildCreditNodes). Self-contained: reads directly from the bundled
 * classification data via getCompoundProblems(), same "no DB, no Chrome
 * messaging" precedent as getDsNodeIds()/getTechniqueNodeIds().
 */
export function CompoundProblemsList() {
  const allCompound = useMemo(() => getCompoundProblems(), []);
  const [search, setSearch] = useState("");
  const [chainFilter, setChainFilter] = useState("all");
  const [attemptedOnly, setAttemptedOnly] = useState(false);
  const [attemptStatus, setAttemptStatus] = useState(null);
  const [statusLoading, setStatusLoading] = useState(true);

  // Bulk-fetched once (not part of getCompoundProblems' bundled data --
  // this is real IndexedDB attempt history, so it goes through Chrome
  // messaging per this repo's DB-access rules). A missing key means
  // never attempted; present + true means solved at least once.
  useEffect(() => {
    let cancelled = false;
    ChromeAPIErrorHandler.sendMessageWithRetry({ type: "getAttemptedProblemStatus" })
      .then((response) => {
        if (cancelled) return;
        if (response?.result) setAttemptStatus(response.result);
      })
      .catch((err) => {
        if (cancelled) return;
        logger.error("Error loading attempted-problem status:", err);
      })
      .finally(() => {
        if (!cancelled) setStatusLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const attemptedCount = useMemo(() => {
    if (!attemptStatus) return 0;
    return allCompound.filter((p) => String(p.id) in attemptStatus).length;
  }, [allCompound, attemptStatus]);

  const filtered = useMemo(() => {
    const searched = search
      ? allCompound.filter((p) => p.title.toLowerCase().includes(search.toLowerCase()))
      : allCompound;
    const chainMatched = searched.filter((p) => matchesChainFilter(p, chainFilter));
    if (!attemptedOnly || !attemptStatus) return chainMatched;
    return chainMatched.filter((p) => String(p.id) in attemptStatus);
  }, [allCompound, search, chainFilter, attemptedOnly, attemptStatus]);

  const visible = filtered.slice(0, MAX_VISIBLE);

  return (
    <Stack gap="sm">
      <Text size="xs" c="dimmed">
        Problems whose optimal solution chains more than one data structure or technique — solving one credits every node in the chain, not just the primary cell.
      </Text>

      <Group justify="space-between" wrap="wrap" gap="xs">
        <Group gap="xs">
          {CHAIN_CHIPS.map((c) => (
            <Chip key={c.value} checked={chainFilter === c.value} onChange={() => setChainFilter(c.value)} size="xs" variant="light">
              {c.label}
            </Chip>
          ))}
        </Group>
        <TextInput
          placeholder="Search problems..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          leftSection={<IconSearch size={14} />}
          size="xs"
        />
      </Group>

      {statusLoading && (
        <Group gap="xs"><Loader size="xs" /><Text size="xs" c="dimmed">Loading attempted status…</Text></Group>
      )}
      {!statusLoading && attemptedCount > 0 && (
        <Checkbox
          size="xs"
          label={`Show only attempted problems (${attemptedCount})`}
          checked={attemptedOnly}
          onChange={(e) => setAttemptedOnly(e.currentTarget.checked)}
        />
      )}

      {filtered.length === 0 && (
        <Text size="sm" c="dimmed" ta="center" py="xl">No compound problems match this search/filter.</Text>
      )}

      {filtered.length > 0 && (
        <Box style={{ maxHeight: 560, overflowY: "auto" }}>
          <Stack gap={0}>
            {visible.map((p) => (
              <CompoundProblemRow
                key={p.id}
                problem={p}
                attemptStatus={attemptStatus ? attemptStatus[String(p.id)] : undefined}
              />
            ))}
          </Stack>
        </Box>
      )}

      {filtered.length > MAX_VISIBLE && (
        <Text size="xs" c="dimmed" ta="center">
          Showing {MAX_VISIBLE} of {filtered.length} — refine your search to narrow further.
        </Text>
      )}
    </Stack>
  );
}

export default CompoundProblemsList;
