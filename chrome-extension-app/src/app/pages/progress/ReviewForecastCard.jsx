import { Grid, Card, Title, Text, Group, Badge } from "@mantine/core";
import TimeGranularChartCard from "../../components/charts/TimeGranularChartCard";

const cardStyle = { backgroundColor: "var(--cm-card-bg)", border: "1px solid var(--cm-border)" };

const CHART_HEIGHT = 240;

const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

/**
 * The pace line is what makes the forecast readable: "14 due" means little until
 * it is set against what this user actually gets through in a week.
 */
function paceSummary(reviewOutlook, reviewPace) {
  const { reviewsPerSession, sessionsPerWeek } = reviewPace || {};
  const { reviewsPerWeek, nextWeekDue, dueNow } = reviewOutlook;
  if (!reviewsPerWeek) {
    return { text: "Not enough session history yet to compare against your pace.", overloaded: false };
  }

  const text =
    `You usually review about ${reviewsPerSession.toFixed(1)} per session across ` +
    `${sessionsPerWeek.toFixed(1)} sessions a week, so roughly ${Math.round(reviewsPerWeek)} reviews a week. ` +
    `${plural(dueNow.total, "problem")} ${dueNow.total === 1 ? "is" : "are"} due now, and ` +
    `${nextWeekDue} more come due in the next 7 days.`;
  // The backlog counts toward the week's load: 41 overdue is not "within your usual week".
  return { text, overloaded: dueNow.total + nextWeekDue > reviewsPerWeek };
}

export function ReviewForecastCard({ reviewOutlook, reviewPace }) {
  if (!reviewOutlook) return null;

  const { text, overloaded } = paceSummary(reviewOutlook, reviewPace);
  const chartData = reviewOutlook.weeks.map((week) => ({
    name: week.label,
    learning: week.learning,
    mastered: week.mastered
  }));

  return (
    <Grid gutter="md" mt="md">
      <Grid.Col span={12}>
        <Card p="md" radius="md" style={cardStyle}>
          <Group justify="space-between" align="center">
            <Title order={4}>Reviews Coming Due</Title>
            {reviewOutlook.reviewsPerWeek && (
              <Badge variant="light" color={overloaded ? "orange" : "teal"}>
                {overloaded ? "More than you clear in a week" : "Within your usual week"}
              </Badge>
            )}
          </Group>
          <Text size="xs" c="var(--cm-text-dimmed)" mb="sm">{text}</Text>
          <div style={{ height: CHART_HEIGHT }}>
            <TimeGranularChartCard
              title=""
              chartHeight={CHART_HEIGHT}
              chartType="bar"
              useTimeGranularity={false}
              data={chartData}
              dataKeys={[
                { key: "learning", color: "#8884d8" },
                { key: "mastered", color: "#82ca9d" }
              ]}
              yAxisFormatter={(v) => v}
              tooltipFormatter={(value, name) => [`${value}`, name === "learning" ? "Learning (boxes 1-5)" : "Mastered (boxes 6-8)"]}
            />
          </div>
        </Card>
      </Grid.Col>
    </Grid>
  );
}
