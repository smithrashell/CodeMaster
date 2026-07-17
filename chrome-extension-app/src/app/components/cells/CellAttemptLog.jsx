import React, { useEffect, useState, useMemo } from "react";
import { Box, Stack, Group, Text, Badge, Loader, Collapse, Checkbox } from "@mantine/core";
import { IconCheck, IconX, IconChevronDown, IconChevronRight } from "@tabler/icons-react";
import { ChromeAPIErrorHandler } from "../../../shared/services/chrome/chromeAPIErrorHandler.js";
import logger from "../../../shared/utils/logging/logger.js";
import { formatNodeName } from "./cellTraversalHelpers.js";

const DIFFICULTY_COLOR = { Easy: "green", Medium: "yellow", Hard: "red" };
const LOG_MAX_HEIGHT = 560;

/**
 * Groups the flat attempt log by problem, preserving each problem's
 * most-recent-attempt-first order. `pairedWith` (node-mode only -- see
 * getNodeAttemptLog) is carried onto the group itself, not just each
 * attempt: a problem's classification is static, so every attempt in the
 * group shares the same value.
 */
function groupByProblem(attempts) {
  const byProblem = new Map();
  for (const attempt of attempts) {
    const key = String(attempt.id ?? attempt.title);
    if (!byProblem.has(key)) {
      byProblem.set(key, {
        key,
        id: attempt.id,
        title: attempt.title,
        difficulty: attempt.difficulty,
        pairedWith: attempt.pairedWith,
        attempts: [],
      });
    }
    byProblem.get(key).attempts.push(attempt);
  }
  return Array.from(byProblem.values());
}

function formatAttemptDate(isoDate) {
  const date = new Date(isoDate);
  return Number.isNaN(date.getTime()) ? "unknown date" : date.toLocaleDateString();
}

function AttemptDetailRow({ attempt }) {
  return (
    <Group gap={6} justify="space-between" wrap="nowrap" py={2}>
      <Group gap={4} wrap="nowrap">
        {attempt.success
          ? <IconCheck size={11} color="var(--cm-success)" />
          : <IconX size={11} color="var(--cm-error)" />}
        <Text size="xs" c="dimmed">{attempt.success ? "Solved" : "Attempted"}</Text>
      </Group>
      <Text size="xs" c="dimmed">{formatAttemptDate(attempt.attemptDate)}</Text>
    </Group>
  );
}

function ProblemGroupRow({ group, isExpanded, onToggle }) {
  const solvedEver = group.attempts.some((a) => a.success);
  const ChevronIcon = isExpanded ? IconChevronDown : IconChevronRight;

  return (
    <Box>
      <Group
        gap={6}
        justify="space-between"
        wrap="nowrap"
        py={4}
        onClick={onToggle}
        style={{ cursor: "pointer", borderBottom: "1px solid var(--cm-border)" }}
      >
        <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
          <ChevronIcon size={12} color="var(--cm-text-dimmed)" />
          {solvedEver
            ? <IconCheck size={12} color="var(--cm-success)" />
            : <IconX size={12} color="var(--cm-text-dimmed)" />}
          <Text size="xs" truncate>{group.title}</Text>
        </Group>
        <Group gap={6} wrap="nowrap">
          {group.difficulty && (
            <Badge size="xs" color={DIFFICULTY_COLOR[group.difficulty] || "gray"} variant="light">
              {group.difficulty}
            </Badge>
          )}
          {group.pairedWith !== undefined && (
            <Badge size="xs" variant="outline" color={group.pairedWith === "none" ? "gray" : "blue"}>
              {formatNodeName(group.pairedWith)}
            </Badge>
          )}
          <Text size="xs" c="dimmed">{group.attempts.length}x</Text>
        </Group>
      </Group>
      <Collapse in={isExpanded}>
        <Stack gap={0} pl={20} py={4}>
          {group.attempts.map((attempt, index) => (
            <AttemptDetailRow attempt={attempt} key={`${attempt.attemptDate}-${index}`} />
          ))}
        </Stack>
      </Collapse>
    </Box>
  );
}

/**
 * Fills the space beside the grid: every problem attempted for whichever
 * target is currently selected, grouped by problem (i.e. unique attempts,
 * not one row per rep) -- click a problem to expand a dropdown of its
 * individual attempts (pass/fail, date). Two targets, mutually exclusive:
 * - `cell` -- one specific DS::technique cell (unchanged behavior).
 * - `node` ({ id, nodeType }) -- an entire DS or technique row/column
 *   header, aggregated across every cell on that axis.
 * Self-fetches the raw per-attempt log on demand (not part of the bulk grid
 * payload, since a heavily-used cell/node's history is unbounded).
 */
export function CellAttemptLog({ cell, cellLabel, node, nodeLabel, sideBySide = false }) {
  const [attempts, setAttempts] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [expandedKeys, setExpandedKeys] = useState(new Set());
  const [directOnly, setDirectOnly] = useState(false);

  const mode = node ? "node" : cell ? "cell" : null;

  useEffect(() => {
    setExpandedKeys(new Set());
    setDirectOnly(false);

    if (!mode) {
      setAttempts(null);
      setLoading(false);
      return undefined;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    const message = mode === "node"
      ? { type: "getNodeAttemptLog", nodeId: node.id, nodeType: node.nodeType }
      : { type: "getCellAttemptLog", cell };

    ChromeAPIErrorHandler.sendMessageWithRetry(message)
      .then((response) => {
        if (cancelled) return;
        if (response?.result) setAttempts(response.result);
        else setError("Failed to load attempted problems.");
      })
      .catch((err) => {
        if (cancelled) return;
        logger.error("Error loading attempt log:", err);
        setError("Failed to load attempted problems.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [mode, cell, node?.id, node?.nodeType]);

  // "Direct" here means a direct-use problem -- solved by a DS's native
  // operation with no technique layered on (or vice versa), pairedWith
  // "none". Only meaningful in node mode (a row/column can mix direct and
  // paired problems); cell mode is already scoped to one exact cell.
  const hasDirectEntries = mode === "node" && (attempts || []).some((a) => a.pairedWith === "none");
  const directCount = mode === "node" ? (attempts || []).filter((a) => a.pairedWith === "none").length : 0;
  const groups = useMemo(() => {
    const source = attempts || [];
    const visible = mode === "node" && directOnly ? source.filter((a) => a.pairedWith === "none") : source;
    return groupByProblem(visible);
  }, [attempts, mode, directOnly]);

  const toggleGroup = (key) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const title = mode === "node"
    ? `Attempted using ${nodeLabel}`
    : mode === "cell"
      ? `Attempted in ${cellLabel}`
      : "Attempted problems";
  const emptyText = mode === "node"
    ? `No problems attempted using ${nodeLabel} yet.`
    : "No problems attempted here yet.";

  return (
    <Box style={{ flex: "1 1 260px", minWidth: 260 }} mt={sideBySide ? 250 : 0}>
      <Text size="sm" fw={500} mb={4}>{title}</Text>

      {hasDirectEntries && (
        <Checkbox
          size="xs"
          mb="xs"
          label={`Show only direct-use problems (${directCount})`}
          checked={directOnly}
          onChange={(e) => setDirectOnly(e.currentTarget.checked)}
        />
      )}

      {!mode && <Text size="xs" c="dimmed">Select a cell, row, or column to see everything you&apos;ve attempted there.</Text>}
      {mode && loading && (
        <Group gap="xs"><Loader size="xs" /><Text size="xs" c="dimmed">Loading…</Text></Group>
      )}
      {mode && !loading && error && <Text size="xs" c="red">{error}</Text>}
      {mode && !loading && !error && groups.length === 0 && (
        <Text size="xs" c="dimmed">{emptyText}</Text>
      )}
      {mode && !loading && !error && groups.length > 0 && (
        <Box style={{ maxHeight: LOG_MAX_HEIGHT, overflowY: "auto" }}>
          <Stack gap={0}>
            {groups.map((group) => (
              <ProblemGroupRow
                group={group}
                isExpanded={expandedKeys.has(group.key)}
                onToggle={() => toggleGroup(group.key)}
                key={group.key}
              />
            ))}
          </Stack>
        </Box>
      )}
    </Box>
  );
}
