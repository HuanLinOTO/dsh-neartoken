import { computed, linkedSignal, signal, token, View } from "nsh";
import { Area, Grid, Plot, PlotAxis } from "nsh/base/plot";
import type { Controller } from "../shared/controller";
import type { Usage, WindowName } from "../shared/protocol";

type Summary = Extract<Usage, { available: true }>;
const tones = ["chart-1", "chart-2", "chart-3", "chart-4", "chart-5", "muted-foreground"] as const;

function label(timestamp: number, range: WindowName) {
  const time = new Date(timestamp * 1000);
  const pad = (value: number) => String(value).padStart(2, "0");
  const clock = pad(time.getHours()) + ":00";
  const date = pad(time.getMonth() + 1) + "-" + pad(time.getDate());
  if (range === "day") return clock;
  return range === "week" ? date + " " + clock : date;
}

// Match the Host order, grouping less frequent models into the sixth series.
function stack(summary: Summary, other: string) {
  const top = 5;
  const series = summary.models.slice(0, top);
  const indexes = new Map(series.map((item, i) => [item.model, i]));
  if (summary.models.length > top) {
    const rest = summary.models.slice(top);
    series.push({
      model: other,
      cost: rest.reduce((sum, m) => sum + m.cost, 0),
      tokens: rest.reduce((sum, m) => sum + m.tokens, 0),
    });
  }
  const rows = summary.buckets.map((bucket) => {
    const levels = Array<number>(series.length + 1).fill(0);
    let tokens = 0;
    for (const item of bucket.models) {
      const index = indexes.get(item.model) ?? top;
      if (index < series.length) levels[index + 1] += item.cost;
      tokens += item.tokens;
    }
    for (let i = 1; i < levels.length; i++) levels[i] += levels[i - 1];
    return {
      levels,
      tokens,
      label: label(bucket.timestamp, summary.range),
      total: levels[levels.length - 1],
    };
  });
  return { series, rows };
}

type Row = ReturnType<typeof stack>["rows"][number];
export function Trend(p: { state: Controller; usage: Summary }) {
  const {
    t,
    ui: { Caption, Note },
  } = p.state;
  const compact = signal(false);
  const data = computed(() => stack(p.usage, t("其他", "Other")));
  const hover = linkedSignal<number | null>(() => {
    void p.usage;
    return null;
  });
  const selected = () => data().rows[hover() ?? -1];
  const money = (value: number) => p.usage.currency + Number(value.toFixed(4));
  const hint = () =>
    selected()
      ? [selected().label, money(selected().total), selected().tokens + " tokens"].join(" · ")
      : "";
  return (
    <View style={{ gap: 8 }} onLayout={(event) => compact.set(event.bounds.size.width < 520)}>
      <If when={data().rows.length > 1 && data().series.length}>
        <View
          testID="near-trend"
          style={{ paddingLeft: 56, paddingRight: 22, paddingTop: 10, paddingBottom: 22 }}
        >
          <Plot
            data={data().rows}
            style={{ height: 132, width: "100%" }}
            xScale={{ type: "linear" }}
            yScale={{
              type: "linear",
              domain: data().rows.some((r) => r.total > 0) ? undefined : [0, 1],
            }}
            accessibilityLabel={t("分时消耗", "Spending over time")}
            accessibilityValue={{ text: hint() }}
            onHoverChange={({ index }) => hover.set(index)}
          >
            <Grid ticks={4} style={{ stroke: token("border") }} />
            <PlotAxis
              placement="left"
              ticks={4}
              format={money}
              labelStyle={{ color: token("muted-foreground"), paddingRight: 6, fontSize: 11 }}
            />
            <PlotAxis
              ticks={compact() ? 3 : 5}
              format={(x) => data().rows[Math.round(x)]?.label ?? ""}
              labelStyle={{ color: token("muted-foreground"), paddingTop: 8, fontSize: 11 }}
            />
            {data().series.map((_, i) => (
              <Area
                y0={(r: Row) => r.levels[i]}
                y1={(r: Row) => r.levels[i + 1]}
                curve="linear"
                style={{ fill: token(tones[i]) }}
              />
            ))}
          </Plot>
        </View>
        <If when={hint()}>
          <Note text={hint()} />
        </If>
      </If>
      <Each of={data().series}>
        {(m, i) => (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <View
              style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: token(tones[i()]) }}
            />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Caption label={m().model} note={m().tokens + " tokens · " + money(m().cost)} />
            </View>
          </View>
        )}
      </Each>
    </View>
  );
}
