import React, { useState } from "react";
import { Container, Grid, Card, Title, Text, Group, Button, Tabs, TextInput, SimpleGrid } from "@mantine/core";
import { IconRefresh, IconSearch } from "@tabler/icons-react";
import { getDsNodeIds, getTechniqueNodeIds } from "../../../shared/constants/masteryNodes.js";
import {
  useCellTraversalState,
  useCellTraversalLifecycle,
  loadCellTraversalState,
  formatNodeName,
} from "../../components/cells/cellTraversalHelpers.js";
import { NodeGatesPanel } from "../../components/cells/NodeGatesPanel.jsx";
import { computeNodeMasteryKpis, sortNodeIdsUnmasteredFirst } from "../../components/cells/nodeMasteryStats.js";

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

function NodeGrid({ nodeIds, nodeGates, search }) {
  const filtered = nodeIds.filter((id) => formatNodeName(id).toLowerCase().includes(search.toLowerCase()));
  const sorted = sortNodeIdsUnmasteredFirst(filtered, nodeGates);

  if (sorted.length === 0) {
    return <Text size="sm" c="dimmed" ta="center" py="xl">No nodes match &quot;{search}&quot;</Text>;
  }

  return (
    <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md">
      {sorted.map((id) => (
        <Card key={id} withBorder p="sm" style={{ background: "var(--cm-card-bg)" }}>
          <NodeGatesPanel label={id} nodeGate={nodeGates?.[id]} />
        </Card>
      ))}
    </SimpleGrid>
  );
}

export function TagMastery() {
  const cellState = useCellTraversalState();
  useCellTraversalLifecycle(cellState);
  const { traversalState, loading, error } = cellState;

  const [search, setSearch] = useState("");
  const [recalculating, setRecalculating] = useState(false);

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
        </Tabs.List>

        <Tabs.Panel value="ds" pt="md">
          <NodeGrid nodeIds={dsIds} nodeGates={nodeGates} search={search} />
        </Tabs.Panel>

        <Tabs.Panel value="technique" pt="md">
          <NodeGrid nodeIds={techniqueIds} nodeGates={nodeGates} search={search} />
        </Tabs.Panel>
      </Tabs>
    </Container>
  );
}
