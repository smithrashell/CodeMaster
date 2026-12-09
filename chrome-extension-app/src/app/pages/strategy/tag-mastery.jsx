import React, { useState } from "react";
import { Container, Grid, Card, Title, Text, Group, Button, Tabs, TextInput, Stack, Chip } from "@mantine/core";
import { IconRefresh, IconSearch } from "@tabler/icons-react";
import { getDsNodeIds, getTechniqueNodeIds, getCompoundProblems } from "../../../shared/constants/masteryNodes.js";
import {
  useCellTraversalState,
  useCellTraversalLifecycle,
  loadCellTraversalState,
  formatNodeName,
} from "../../components/cells/cellTraversalHelpers.js";
import { NodeMasteryRow } from "../../components/cells/NodeMasteryRow.jsx";
import { CompoundProblemsList } from "../../components/cells/CompoundProblemsList.jsx";
import {
  computeNodeMasteryKpis,
  sortNodeIdsUnmasteredFirst,
  computeNodeFilterCounts,
  filterNodeIdsByBucket,
} from "../../components/cells/nodeMasteryStats.js";

function Section({ title, children, style }) {
  return (
    <Card withBorder radius="md" p="md" style={{ background: "var(--surface)", boxShadow: "var(--shadow)", ...style }}>
      <Text fw={700} c="var(--text)" mb="xs">{title}</Text>
      {children}
    </Card>
  );
}

function Kpis({ items }) {
  return (
    <Grid gutter="sm">
      {items.map((k) => (
        <Grid.Col key={k.label} span={{ base: 6, sm: 3 }}>
          <Card withBorder p="sm" style={{ background: "var(--cm-card-bg)", border: '1px solid var(--cm-border)', textAlign: 'center' }}>
            <Text c="var(--cm-text-dimmed)" size="xs">{k.label}</Text>
            <Text fw={700} size="lg" c="var(--cm-text)">{k.value}</Text>
          </Card>
        </Grid.Col>
      ))}
    </Grid>
  );
}

const FILTER_CHIPS = [
  { value: "all", label: "All" },
  { value: "closeToMastery", label: "Close to mastery" },
  { value: "inProgress", label: "In progress" },
  { value: "notStarted", label: "Not started" },
  { value: "mastered", label: "Mastered" },
];

/** Same counts computeNodeFilterCounts produces, so a chip's number can never drift from what selecting it actually shows. */
function NodeFilterChips({ nodeIds, nodeGates, value, onChange }) {
  const counts = computeNodeFilterCounts(nodeIds, nodeGates);
  return (
    <Group gap="xs" mb="sm">
      {FILTER_CHIPS.map((f) => (
        <Chip key={f.value} checked={value === f.value} onChange={() => onChange(f.value)} size="xs" variant="light">
          {f.label} <Text component="span" size="xs" c="dimmed">{counts[f.value]}</Text>
        </Chip>
      ))}
    </Group>
  );
}

function NodeList({ nodeIds, nodeType, nodeGates, search, filter, expanded, onToggle }) {
  const searched = nodeIds.filter((id) => formatNodeName(id).toLowerCase().includes(search.toLowerCase()));
  const bucketed = filterNodeIdsByBucket(searched, nodeGates, filter);
  const sorted = sortNodeIdsUnmasteredFirst(bucketed, nodeGates);

  if (sorted.length === 0) {
    return <Text size="sm" c="dimmed" ta="center" py="xl">No nodes match this search/filter.</Text>;
  }

  return (
    <Stack gap="xs">
      {sorted.map((id) => (
        <NodeMasteryRow
          key={id}
          nodeId={id}
          nodeType={nodeType}
          nodeGate={nodeGates?.[id]}
          isExpanded={expanded.has(id)}
          onToggle={() => onToggle(id)}
        />
      ))}
    </Stack>
  );
}

export function TagMastery() {
  const cellState = useCellTraversalState();
  useCellTraversalLifecycle(cellState);
  const { traversalState, loading, error } = cellState;

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [expanded, setExpanded] = useState(() => new Set());
  const [recalculating, setRecalculating] = useState(false);

  const toggleExpanded = (nodeId) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  };

  const runRecalculate = () => {
    setRecalculating(true);
    chrome.runtime.sendMessage({ type: 'recalculateTagMastery' }, () => {
      setRecalculating(false);
      loadCellTraversalState(cellState);
    });
  };

  if (loading) return <Container size="xl" p="md"><Text>Loading node mastery data...</Text></Container>;
  if (error) {
    return (
      <Container size="xl" p="md">
        <Text c="red">Error loading node mastery data: {error}</Text>
        <Button leftSection={<IconRefresh size={16} />} onClick={() => loadCellTraversalState(cellState)} mt="md">
          Retry
        </Button>
      </Container>
    );
  }

  const nodeGates = traversalState?.nodeGates || {};
  const kpis = computeNodeMasteryKpis(nodeGates);
  const dsIds = getDsNodeIds();
  const techniqueIds = getTechniqueNodeIds();

  const kpiData = [
    { label: "Mastered", value: kpis.masteredCount },
    { label: "In Progress", value: kpis.inProgressCount },
    { label: "Not Started", value: kpis.notStartedCount },
    { label: "Overall Mastery", value: `${kpis.overallMastery}%` }
  ];

  return (
    <Container size="xl" py="md">
      <Group justify="space-between" mb="md">
        <Title order={2} style={{ color: "var(--cm-text)" }}>
          Node Mastery
        </Title>
        <Group gap="xs">
          <TextInput
            placeholder="Search nodes..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            leftSection={<IconSearch size={16} />}
            size="sm"
          />
          <Button
            variant="light"
            color="orange"
            onClick={runRecalculate}
            loading={recalculating}
            size="sm"
          >
            Recalculate Mastery
          </Button>
          <Button
            leftSection={<IconRefresh size={16} />}
            variant="light"
            onClick={() => loadCellTraversalState(cellState)}
            size="sm"
          >
            Refresh
          </Button>
        </Group>
      </Group>

      <Section title="Mastery Status" style={{ marginBottom: '2.5rem' }}>
        <Kpis items={kpiData} />
      </Section>

      <Tabs defaultValue="ds">
        <Tabs.List>
          <Tabs.Tab value="ds">Data Structures ({dsIds.length})</Tabs.Tab>
          <Tabs.Tab value="technique">Techniques ({techniqueIds.length})</Tabs.Tab>
          <Tabs.Tab value="compound">Compound ({getCompoundProblems().length})</Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value="ds" pt="md">
          <NodeFilterChips nodeIds={dsIds} nodeGates={nodeGates} value={filter} onChange={setFilter} />
          <NodeList
            nodeIds={dsIds}
            nodeType="ds"
            nodeGates={nodeGates}
            search={search}
            filter={filter}
            expanded={expanded}
            onToggle={toggleExpanded}
          />
        </Tabs.Panel>

        <Tabs.Panel value="technique" pt="md">
          <NodeFilterChips nodeIds={techniqueIds} nodeGates={nodeGates} value={filter} onChange={setFilter} />
          <NodeList
            nodeIds={techniqueIds}
            nodeType="technique"
            nodeGates={nodeGates}
            search={search}
            filter={filter}
            expanded={expanded}
            onToggle={toggleExpanded}
          />
        </Tabs.Panel>

        <Tabs.Panel value="compound" pt="md">
          <CompoundProblemsList />
        </Tabs.Panel>
      </Tabs>
    </Container>
  );
}
