"use client";

/**
 * SVG polar sky plot for one predicted pass: zenith at the centre, horizon on
 * the outer circle, north up. Visible stretches of the arc are gold, the rest
 * muted blue.
 */
import type { Copy } from "@/lib/i18n";
import type { PassWindow } from "@/lib/passes";
import { formatDateTimeShort } from "@/lib/explorer-utils";

export const SKY_PLOT_SIZE = 220;
export const SKY_PLOT_CENTER = SKY_PLOT_SIZE / 2;
export const SKY_PLOT_RADIUS = 90;

export const SKY_VISIBLE_COLOR = "#fbbf24";
export const SKY_HIDDEN_COLOR = "#60a5fa";

/** Azimuth 0° (north) is up, 90° (east) right; elevation 90° is the centre. */
export function skyPlotPoint(
  azimuthDeg: number,
  elevationDeg: number,
  cx = SKY_PLOT_CENTER,
  cy = SKY_PLOT_CENTER,
  radius = SKY_PLOT_RADIUS
) {
  const elevation = Math.min(90, Math.max(0, elevationDeg));
  const r = radius * (1 - elevation / 90);
  const azimuth = (azimuthDeg * Math.PI) / 180;
  return {
    x: cx + r * Math.sin(azimuth),
    y: cy - r * Math.cos(azimuth)
  };
}

type PassSkyPlotProps = {
  pass: PassWindow;
  t: Copy;
};

export function PassSkyPlot({ pass, t }: PassSkyPlotProps) {
  const points = pass.skyPoints ?? [];
  if (points.length === 0) return null;

  const cx = SKY_PLOT_CENTER;
  const cy = SKY_PLOT_CENTER;
  const R = SKY_PLOT_RADIUS;

  const project = (azimuthDeg: number, elevationDeg: number) =>
    skyPlotPoint(azimuthDeg, elevationDeg, cx, cy, R);

  // Split the arc into runs of equal visibility so the stroke changes exactly
  // where the satellite crosses into sunlight or the sky darkens. The vertex at
  // each transition joins both runs, so the trajectory has no gap there.
  type SkyPoint = { x: number; y: number };
  const segments: Array<{ visible: boolean; coords: SkyPoint[] }> = [];
  let runVisible = points[0].visible;
  let coords: SkyPoint[] = [];
  for (const point of points) {
    const projected = project(point.azimuthDeg, point.elevationDeg);
    if (point.visible !== runVisible) {
      coords.push(projected);
      segments.push({ visible: runVisible, coords });
      coords = [];
      runVisible = point.visible;
    }
    coords.push(projected);
  }
  if (coords.length) segments.push({ visible: runVisible, coords });

  let peakIndex = 0;
  for (let i = 1; i < points.length; i += 1) {
    if (points[i].elevationDeg > points[peakIndex].elevationDeg) peakIndex = i;
  }
  const markers = [
    { kind: "rise", label: t.riseAt, point: points[0] },
    { kind: "peak", label: t.peakElevation, point: points[peakIndex] },
    { kind: "set", label: t.setAt, point: points[points.length - 1] }
  ];

  return (
    <div className="sky-plot">
      <div className="sky-plot-head">
        <span>{t.skyPlot}</span>
        {pass.visible ? (
          <span className="status-pill visible-badge">{t.visiblePass}</span>
        ) : null}
      </div>
      <svg
        viewBox={`0 0 ${SKY_PLOT_SIZE} ${SKY_PLOT_SIZE}`}
        role="img"
        aria-label={t.skyPlot}
      >
        <circle className="sky-plot-horizon" cx={cx} cy={cy} r={R} />
        {[30, 60].map((elevation) => (
          <circle
            key={elevation}
            className="sky-plot-ring"
            cx={cx}
            cy={cy}
            r={R * (1 - elevation / 90)}
          />
        ))}
        <line className="sky-plot-axis" x1={cx} y1={cy - R} x2={cx} y2={cy + R} />
        <line className="sky-plot-axis" x1={cx - R} y1={cy} x2={cx + R} y2={cy} />
        <text className="sky-plot-label" x={cx} y={cy - R - 5} textAnchor="middle">
          {t.northShort}
        </text>
        <text className="sky-plot-label" x={cx + R + 7} y={cy + 4}>
          {t.eastShort}
        </text>
        <text className="sky-plot-label" x={cx} y={cy + R + 13} textAnchor="middle">
          {t.southShort}
        </text>
        <text className="sky-plot-label" x={cx - R - 7} y={cy + 4} textAnchor="end">
          {t.westShort}
        </text>
        <text className="sky-plot-label sky-plot-zenith" x={cx} y={cy - 4} textAnchor="middle">
          {t.zenith}
        </text>

        {segments.map((segment, index) =>
          segment.coords.length > 1 ? (
            <polyline
              key={`${segment.visible}-${index}`}
              className={segment.visible ? "sky-plot-path visible" : "sky-plot-path"}
              points={segment.coords.map((point) => `${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(" ")}
              stroke={segment.visible ? SKY_VISIBLE_COLOR : SKY_HIDDEN_COLOR}
            />
          ) : segment.visible ? (
            // A lone visible sample has no line to draw, so keep it as a dot.
            <circle
              key={`${segment.visible}-${index}`}
              className="sky-plot-path visible"
              cx={segment.coords[0].x}
              cy={segment.coords[0].y}
              r={1.6}
              fill={SKY_VISIBLE_COLOR}
            />
          ) : null
        )}

        {points.map((point, index) => {
          const projected = project(point.azimuthDeg, point.elevationDeg);
          return (
            <circle
              key={index}
              data-sky-sample={index}
              className={point.visible ? "sky-plot-sample visible" : "sky-plot-sample"}
              cx={projected.x}
              cy={projected.y}
              r={1.4}
            />
          );
        })}

        {markers.map((marker) => {
          const projected = project(marker.point.azimuthDeg, marker.point.elevationDeg);
          return (
            <circle
              key={marker.kind}
              data-sky-marker={marker.kind}
              className={`sky-plot-marker ${marker.kind}`}
              cx={projected.x}
              cy={projected.y}
              r={3}
            >
              <title>{marker.label}</title>
            </circle>
          );
        })}
      </svg>
      {pass.visible && pass.visibleStartAt && pass.visibleEndAt ? (
        <small className="sky-plot-window">
          {t.visibleWindow}: {formatDateTimeShort(pass.visibleStartAt)} –{" "}
          {formatDateTimeShort(pass.visibleEndAt)}
        </small>
      ) : null}
    </div>
  );
}

export default PassSkyPlot;
