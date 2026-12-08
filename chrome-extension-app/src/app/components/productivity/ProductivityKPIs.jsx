import React from "react";
import { SimpleGrid, Card, Text, Group } from "@mantine/core";
import { calculateStudyStreak } from "../../utils/productivityUtils";

// Reusable Slim KPI Card Component
function SlimKPI({ title, value, sub }) {
  return (
    <Card p="sm" radius="md" style={{ backgroundColor: 'var(--cm-card-bg)', border: '1px solid var(--cm-border)', textAlign: 'center' }}>
      <Text size="xs" mb={2}>{title}</Text>
      <Group align="baseline" gap={4} justify="center">
        <Text size="lg" fw={700}>{value}</Text>
        {sub && <Text size="xs">{sub}</Text>}
      </Group>
    </Card>
  );
}

export function ProductivityKPIs({ totalSessions, avgAccuracy, peakHour, timeRange, appState }) {
  // Calculate actual study streak from session dates
  const studyStreak = calculateStudyStreak(appState?.allSessions || []);

  // Use the service's rate (commented attempts / all attempts) so numerator and
  // denominator count the same thing. Dividing attempts by session problems
  // could exceed 100% when a problem has several commented attempts.
  const reflectionRate = Math.round(appState?.reflectionData?.reflectionRate || 0);

  return (
    <SimpleGrid cols={{ base: 2, sm: 5 }} spacing="sm">
      <SlimKPI title="Study Streak" value={studyStreak} sub="days" />
      <SlimKPI title="Sessions" value={totalSessions} sub={timeRange.toLowerCase()} />
      <SlimKPI title="Accuracy" value={`${avgAccuracy}%`} sub="average" />
      <SlimKPI title="Peak Hour" value={peakHour} sub="best time" />
      <SlimKPI title="Reflection Rate" value={`${reflectionRate}%`} sub="engagement" />
    </SimpleGrid>
  );
}