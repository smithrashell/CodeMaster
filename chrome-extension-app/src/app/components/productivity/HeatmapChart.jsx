import React from "react";
import { Text, Stack, Group, Box } from "@mantine/core";
import { DAY_NAMES, heatColor } from "../../utils/heatmapUtils";

const HOURS = [...Array(24)].map((_, i) => i);
const formatRate = (value) => (value >= 10 ? value.toFixed(0) : value.toFixed(1));

/**
 * "Typical week" grid: day of week x hour, colored by average attempts per
 * week in the selected range (so 7-day and all-time views share one scale).
 */
export function HeatmapChart({ data, weeks = 1 }) {
  if (!data || data.length === 0) {
    return (
      <Stack gap="xs" align="center" style={{ height: '100%', justifyContent: 'center' }}>
        <Text size="sm">No data to display</Text>
        <Text size="xs" c="dark.3">Complete more sessions to see patterns</Text>
      </Stack>
    );
  }

  const maxRate = Math.max(...data.map(d => d.perWeek), 0);
  const weeksLabel = weeks >= 10 ? Math.round(weeks) : weeks.toFixed(1);

  const dataByDay = {};
  DAY_NAMES.forEach(day => {
    dataByDay[day] = data.filter(d => d.day === day);
  });

  const cellTitle = (day, hour, cell) => {
    if (!cell || cell.count === 0) return `${day} ${hour}:00 - no attempts`;
    return `${day} ${hour}:00 - ${formatRate(cell.perWeek)} attempts/week (${cell.count} total over ${weeksLabel} weeks)`;
  };

  return (
    <Box style={{ width: '100%', height: '100%', overflowX: 'auto' }}>
      <Stack gap={4}>
        {DAY_NAMES.map(day => (
          <Group key={day} gap={2} wrap="nowrap">
            <Text size="11px" style={{ width: '35px', textAlign: 'right', paddingRight: '5px' }}>
              {day}
            </Text>

            <Group gap={2} wrap="nowrap">
              {HOURS.map(hour => {
                const cell = dataByDay[day]?.find(d => d.hour === hour);
                const count = cell?.count || 0;

                return (
                  <Box
                    key={`${day}-${hour}`}
                    style={{
                      width: '18px',
                      height: '18px',
                      backgroundColor: heatColor(cell?.perWeek || 0, maxRate),
                      borderRadius: '3px',
                      border: '1px solid var(--cm-border)',
                      cursor: count > 0 ? 'pointer' : 'default',
                      transition: 'transform 0.1s',
                    }}
                    title={cellTitle(day, hour, cell)}
                    onMouseEnter={(e) => {
                      if (count > 0) e.currentTarget.style.transform = 'scale(1.2)';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.transform = 'scale(1)';
                    }}
                  />
                );
              })}
            </Group>
          </Group>
        ))}

        {/* Legend with real numbers: 0 up to the busiest slot's weekly rate */}
        <Group gap="xs" justify="center" mt="sm">
          <Text size="10px">0</Text>
          {[0, 0.25, 0.5, 0.75, 1].map((step, i) => (
            <Box
              key={i}
              style={{
                width: '14px',
                height: '14px',
                backgroundColor: heatColor(step * maxRate, maxRate),
                borderRadius: '2px',
                border: '1px solid var(--cm-border)',
              }}
            />
          ))}
          <Text size="10px">{maxRate > 0 ? `${formatRate(maxRate)} attempts/week` : 'no attempts yet'}</Text>
        </Group>
      </Stack>
    </Box>
  );
}
