import React, { useEffect, useMemo, useRef } from "react";
import { Text, Stack, Group, Box } from "@mantine/core";
import { DAY_NAMES, buildCalendarWeeks, heatColor } from "../../utils/heatmapUtils";

const CELL = 14;
const GAP = 2;
const LABEL_ROW = 16;
const GRID_ROWS = `${LABEL_ROW}px repeat(7, ${CELL}px)`;

const MONTH_FORMAT = { month: 'short' };
const DAY_FORMAT = { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' };

/**
 * Calendar view: one column per week, one row per weekday, colored by attempts
 * that day. Shows how activity moves over the whole range, which the
 * typical-week grid deliberately averages away.
 */
export function CalendarHeatmap({ activityData }) {
  const scrollRef = useRef(null);

  const weeks = useMemo(
    () => (activityData
      ? buildCalendarWeeks(activityData.start, activityData.end, activityData.daily)
      : []),
    [activityData]
  );
  const maxDaily = useMemo(
    () => Math.max(0, ...weeks.flatMap(week => week.map(day => day.count))),
    [weeks]
  );

  // Open scrolled to the most recent week
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollLeft = scrollRef.current.scrollWidth;
  }, [weeks]);

  if (!activityData || activityData.total === 0) {
    return (
      <Stack gap="xs" align="center" style={{ height: '100%', justifyContent: 'center' }}>
        <Text size="sm">No attempts in this time range</Text>
        <Text size="xs" c="dark.3">Complete more sessions to see activity over time</Text>
      </Stack>
    );
  }

  const monthLabel = (week, index) => {
    const month = week[0].date.getMonth();
    const prevMonth = index > 0 ? weeks[index - 1][0].date.getMonth() : -1;
    return month !== prevMonth ? week[0].date.toLocaleDateString('en-US', MONTH_FORMAT) : '';
  };

  return (
    <Stack gap="xs">
      <Box style={{ display: 'flex', gap: 6 }}>
        {/* Weekday labels */}
        <Box style={{ display: 'grid', gridTemplateRows: GRID_ROWS, gap: GAP }}>
          <span />
          {DAY_NAMES.map((day, i) => (
            <Text key={day} size="10px" style={{ lineHeight: `${CELL}px`, textAlign: 'right' }}>
              {i % 2 === 1 ? day : ''}
            </Text>
          ))}
        </Box>

        <Box ref={scrollRef} style={{ overflowX: 'auto', flex: 1, paddingBottom: 4 }}>
          <Box
            style={{
              display: 'grid',
              gridAutoFlow: 'column',
              gridTemplateRows: GRID_ROWS,
              gridAutoColumns: `${CELL}px`,
              gap: GAP,
              width: 'max-content',
            }}
          >
            {weeks.flatMap((week, weekIndex) => [
              <Text
                key={`m-${weekIndex}`}
                size="10px"
                style={{ lineHeight: `${LABEL_ROW}px`, whiteSpace: 'nowrap', overflow: 'visible' }}
              >
                {monthLabel(week, weekIndex)}
              </Text>,
              ...week.map(day => (
                <Box
                  key={day.key}
                  title={day.future
                    ? ''
                    : `${day.date.toLocaleDateString('en-US', DAY_FORMAT)} - ${day.count} attempt${day.count === 1 ? '' : 's'}`}
                  style={{
                    width: CELL,
                    height: CELL,
                    borderRadius: 3,
                    border: day.future ? 'none' : '1px solid var(--cm-border)',
                    backgroundColor: day.future ? 'transparent' : heatColor(day.count, maxDaily),
                  }}
                />
              )),
            ])}
          </Box>
        </Box>
      </Box>

      {/* Legend with real numbers: 0 up to the busiest day */}
      <Group gap="xs" justify="center">
        <Text size="10px">0</Text>
        {[0, 0.25, 0.5, 0.75, 1].map((step, i) => (
          <Box
            key={i}
            style={{
              width: 14,
              height: 14,
              backgroundColor: heatColor(step * maxDaily, maxDaily),
              borderRadius: 2,
              border: '1px solid var(--cm-border)',
            }}
          />
        ))}
        <Text size="10px">{maxDaily} attempts/day</Text>
      </Group>
    </Stack>
  );
}
