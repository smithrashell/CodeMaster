import React, { useState } from "react";
import { Grid, Card, Group, Title, Badge, Text, Stack, SegmentedControl } from "@mantine/core";
import TimeGranularChartCard from "../charts/TimeGranularChartCard";
import { HeatmapChart } from "./HeatmapChart";
import { CalendarHeatmap } from "./CalendarHeatmap";

const VIEW_TYPICAL_WEEK = "Typical week";
const VIEW_BY_WEEK = "By week";

export function ProductivityCharts({ difficultyProgressionData, heatmapData, activityData, timeRange }) {
  const [patternView, setPatternView] = useState(VIEW_TYPICAL_WEEK);
  const weeks = activityData?.weeks || 1;
  const weeksLabel = weeks >= 10 ? Math.round(weeks) : weeks.toFixed(1);
  const isTypicalWeek = patternView === VIEW_TYPICAL_WEEK;

  return (
    <Grid gutter="lg">
      <Grid.Col span={{ base: 12, lg: 6 }}>
        <Card p="md" radius="md" style={{ backgroundColor: 'var(--cm-card-bg)', border: '1px solid var(--cm-border)' }}>
          <Group justify="space-between" align="center" mb="sm">
            <Title order={4}>Difficulty Progression</Title>
            <Badge variant="light" color="gray" size="sm">{timeRange}</Badge>
          </Group>
          <Text size="xs" mb="sm">
            📊 Track your problem difficulty distribution across sessions
          </Text>
          {difficultyProgressionData.length > 0 ? (
            <>
              <div style={{ height: 300 }}>
                <TimeGranularChartCard
                  title=""
                  chartType="bar"
                  useTimeGranularity={false}
                  data={difficultyProgressionData}
                  dataKeys={[
                    { key: "Easy", color: "#82ca9d", name: "Easy", stackId: "a" },
                    { key: "Medium", color: "#ffc658", name: "Medium", stackId: "a" },
                    { key: "Hard", color: "#ff8042", name: "Hard", stackId: "a" }
                  ]}
                  yAxisFormatter={(v) => v}
                  tooltipFormatter={(value, name) => [`${value} problems`, name]}
                />
              </div>
              <Text size="xs" mt="xs">
                💡 Stacked bars show problem difficulty mix per session - aim to progressively tackle harder problems
              </Text>
            </>
          ) : (
            <Stack gap="xs" align="center" style={{ height: 300, justifyContent: 'center' }}>
              <Text size="sm">No completed sessions in this time range</Text>
              <Text size="xs" c="dark.3">Complete sessions to see difficulty progression</Text>
            </Stack>
          )}
        </Card>
      </Grid.Col>

      <Grid.Col span={{ base: 12, lg: 6 }}>
        <Card p="md" radius="md" style={{ backgroundColor: 'var(--cm-card-bg)', border: '1px solid var(--cm-border)' }}>
          <Group justify="space-between" align="center" mb="sm">
            <Title order={4}>Weekly Pattern</Title>
            <Group gap="xs">
              <SegmentedControl
                size="xs"
                value={patternView}
                onChange={setPatternView}
                data={[VIEW_TYPICAL_WEEK, VIEW_BY_WEEK]}
              />
              <Badge variant="light" color="gray" size="sm">{timeRange}</Badge>
            </Group>
          </Group>
          <Text size="xs" mb="sm">
            {isTypicalWeek
              ? `Average attempts per week by day and hour, over ${weeksLabel} week${weeks < 1.5 ? '' : 's'} (${activityData?.total || 0} attempts)`
              : `Attempts per day, one column per week (${activityData?.total || 0} attempts over ${weeksLabel} week${weeks < 1.5 ? '' : 's'})`}
          </Text>
          <div style={{ height: 300, overflowY: 'auto' }}>
            {isTypicalWeek
              ? <HeatmapChart data={heatmapData} weeks={weeks} />
              : <CalendarHeatmap activityData={activityData} />}
          </div>
          <Text size="xs" mt="sm">
            {isTypicalWeek
              ? '💡 Darker cells are the slots you study in most often - use this to find your productive time'
              : '💡 Look for streaks and gaps - darker days are your busiest'}
          </Text>
        </Card>
      </Grid.Col>
    </Grid>
  );
}