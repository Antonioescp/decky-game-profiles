/**
 * Battery charts for the quick access panel: battery % and power draw as two
 * stacked single-series line charts sharing one time axis (never one chart
 * with two y-scales). Profile switches are dashed vertical markers labelled
 * with the new profile. The draw line is solid on battery (whole system) and
 * dashed on external power (APU only); the two never join.
 */
import { t } from "./i18n";
import type { BatteryPoint } from "./types";

const WIDTH = 280;
const PLOT_HEIGHT = 56;
const PAD_TOP = 12; // room for profile labels
// Room under the baseline: the bottom axis label and the end-value label are
// centred on their line and would otherwise be clipped by the viewBox.
const PAD_BOTTOM = 8;
const PAD_LEFT = 26; // y labels
const PAD_RIGHT = 40; // end-value label
const LINE = "#1a9fff"; // Steam blue; validated vs the dark QAM surface
const INK = "#dcdedf";
const MUTED = "#8b929a";
const GRID = "rgba(255, 255, 255, 0.1)";
const MARKER = "rgba(255, 255, 255, 0.35)";

type Series = {
  title: string;
  value: (point: BatteryPoint) => number | null;
  format: (value: number) => string;
  /** Axis labels: whole numbers only. */
  axis: (value: number) => string;
  /** y domain from the visible values. */
  domain: (values: number[]) => [number, number];
  /** Draw battery and APU stretches as separate (solid / dashed) lines. */
  split?: boolean;
};

function scaleX(t: number, start: number, end: number) {
  const span = end - start || 1;
  return PAD_LEFT + ((t - start) / span) * (WIDTH - PAD_LEFT - PAD_RIGHT);
}

const isApu = (point: BatteryPoint) => point.source === "apu";

/** Path with a gap wherever the value is missing or `keep` rejects the point. */
function linePath(
  points: BatteryPoint[],
  series: Series,
  x: (t: number) => number,
  y: (v: number) => number,
  keep: (point: BatteryPoint) => boolean = () => true,
) {
  let path = "";
  let pen = false;
  for (const point of points) {
    const value = series.value(point);
    if (value === null || !keep(point)) {
      pen = false;
      continue;
    }
    path += `${pen ? "L" : "M"}${x(point.t).toFixed(1)},${y(value).toFixed(1)}`;
    pen = true;
  }
  return path;
}

function profileSwitches(points: BatteryPoint[]) {
  const switches: BatteryPoint[] = [];
  for (let index = 1; index < points.length; index++) {
    if (points[index].profileId !== points[index - 1].profileId) switches.push(points[index]);
  }
  return switches;
}

function truncate(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function Chart({
  points,
  series,
  start,
  end,
  showMarkerLabels,
}: {
  points: BatteryPoint[];
  series: Series;
  start: number;
  end: number;
  showMarkerLabels: boolean;
}) {
  const values = points.map(series.value).filter((value): value is number => value !== null);
  if (!values.length) return null;
  const [low, high] = series.domain(values);
  const height = PAD_TOP + PLOT_HEIGHT + PAD_BOTTOM;
  const x = (t: number) => scaleX(t, start, end);
  const y = (value: number) => PAD_TOP + (1 - (value - low) / (high - low || 1)) * PLOT_HEIGHT;
  const last = [...points].reverse().find((point) => series.value(point) !== null)!;
  const lastValue = series.value(last)!;

  // The first visible point's profile gets a label too (without a line), so
  // every stretch of the chart is named.
  let lastLabelX = -Infinity;
  const first = points.find((point) => series.value(point) !== null)!;
  const startLabel = showMarkerLabels ? { px: Math.max(PAD_LEFT, x(first.t)), name: first.profile } : null;
  if (startLabel) lastLabelX = startLabel.px;
  const markers = profileSwitches(points).map((point) => {
    const px = x(point.t);
    const label = showMarkerLabels && px - lastLabelX > 70 && px < WIDTH - PAD_RIGHT - 20;
    if (label) lastLabelX = px;
    return { px, label, name: point.profile };
  });

  return (
    <div style={{ marginBottom: 6 }}>
      <div style={{ fontSize: 11, color: MUTED, marginBottom: 2 }}>{t(series.title)}</div>
      <svg viewBox={`0 0 ${WIDTH} ${height}`} width="100%" role="img" aria-label={t(series.title)}>
        {[high, low].map((value) => (
          <g key={value}>
            <line x1={PAD_LEFT} x2={WIDTH - PAD_RIGHT} y1={y(value)} y2={y(value)} stroke={GRID} strokeWidth={1} />
            <text x={PAD_LEFT - 4} y={y(value) + 3} fontSize={9} fill={MUTED} textAnchor="end">
              {series.axis(value)}
            </text>
          </g>
        ))}
        {startLabel && (
          <text x={startLabel.px} y={PAD_TOP - 3} fontSize={9} fill={MUTED}>
            {truncate(startLabel.name, 16)}
          </text>
        )}
        {markers.map((marker, index) => (
          <g key={index}>
            <line
              x1={marker.px}
              x2={marker.px}
              y1={PAD_TOP - 2}
              y2={PAD_TOP + PLOT_HEIGHT}
              stroke={MARKER}
              strokeWidth={1}
              strokeDasharray="3 3"
            />
            {marker.label && (
              <text x={marker.px + 3} y={PAD_TOP - 3} fontSize={9} fill={MUTED}>
                {truncate(marker.name, 16)}
              </text>
            )}
          </g>
        ))}
        <path
          d={linePath(points, series, x, y, series.split ? (point) => !isApu(point) : undefined)}
          fill="none"
          stroke={LINE}
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {series.split && (
          <path
            d={linePath(points, series, x, y, isApu)}
            fill="none"
            stroke={LINE}
            strokeWidth={2}
            strokeDasharray="4 3"
            strokeLinejoin="round"
          />
        )}
        <circle cx={x(last.t)} cy={y(lastValue)} r={3} fill={LINE} stroke="#0e141b" strokeWidth={2} />
        <text x={x(last.t) + 6} y={y(lastValue) + 4} fontSize={11} fill={INK} fontWeight={600}>
          {series.format(lastValue)}
        </text>
      </svg>
    </div>
  );
}

const CAPACITY: Series = {
  title: "Batería (%)",
  value: (point) => point.capacity,
  format: (value) => `${Math.round(value)}%`,
  axis: (value) => `${Math.round(value)}%`,
  // Pad the range so a slow drain is still visible, clamped to 0–100.
  domain: (values) => {
    const low = Math.min(...values);
    const high = Math.max(...values);
    const pad = Math.max(2, (high - low) * 0.1);
    return [Math.max(0, Math.floor(low - pad)), Math.min(100, Math.ceil(high + pad))];
  },
};

const POWER: Series = {
  title: "Consumo (W)",
  value: (point) => point.power,
  format: (value) => `${value.toFixed(value >= 10 ? 0 : 1)} W`,
  axis: (value) => `${Math.round(value)} W`,
  domain: (values) => [0, Math.max(5, Math.ceil(Math.max(...values) * 1.15))],
  split: true,
};

function formatAgo(seconds: number) {
  const time = seconds >= 3600 ? `${Math.round(seconds / 3600)} h` : `${Math.round(seconds / 60)} min`;
  return t("hace {time}", { time });
}

export function BatteryChart({ points, seconds }: { points: BatteryPoint[]; seconds: number }) {
  if (points.length < 2) {
    return <div style={{ fontSize: 11, color: MUTED }}>{t("Aún no hay suficientes muestras para el gráfico.")}</div>;
  }
  const end = points[points.length - 1].t;
  const start = end - seconds;
  return (
    <div>
      <Chart points={points} series={CAPACITY} start={start} end={end} showMarkerLabels />
      <Chart points={points} series={POWER} start={start} end={end} showMarkerLabels={false} />
      {points.some(isApu) && (
        <div
          style={{ display: "flex", gap: 12, fontSize: 10, color: MUTED, paddingLeft: `${(PAD_LEFT / WIDTH) * 100}%` }}
        >
          <span>
            <svg width={16} height={6} style={{ marginRight: 4 }}>
              <line x1={0} x2={16} y1={3} y2={3} stroke={LINE} strokeWidth={2} />
            </svg>
            {t("Batería (sistema)")}
          </span>
          <span>
            <svg width={16} height={6} style={{ marginRight: 4 }}>
              <line x1={0} x2={16} y1={3} y2={3} stroke={LINE} strokeWidth={2} strokeDasharray="4 3" />
            </svg>
            {t("Cargador (solo APU)")}
          </span>
        </div>
      )}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          fontSize: 10,
          color: MUTED,
          paddingLeft: `${(PAD_LEFT / WIDTH) * 100}%`,
          paddingRight: `${(PAD_RIGHT / WIDTH) * 100}%`,
        }}
      >
        <span>{formatAgo(seconds)}</span>
        <span>{t("ahora")}</span>
      </div>
    </div>
  );
}
