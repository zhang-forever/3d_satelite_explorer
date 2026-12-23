type OrbitalLoaderProps = {
  label: string;
};

/**
 * First-load overlay for the 3D stage. A compact "holo console" with animated
 * orbital rings, a pulsing thinking core and an indeterminate scan bar.
 * Motion is CSS-only; the label is the single announced status string.
 */
export function OrbitalLoader({ label }: OrbitalLoaderProps) {
  return (
    <div className="stage-loading orbital-loader" role="status" aria-live="polite">
      <div className="orbital-visual" aria-hidden="true">
        <svg className="orbital-svg" viewBox="0 0 120 120" fill="none" focusable="false">
          <circle className="orbital-ring" cx="60" cy="60" r="54" />
          <circle
            className="orbital-ring orbital-ring-dashed"
            cx="60"
            cy="60"
            r="43"
          />
          <g className="orbital-arm orbital-arm-outer">
            <circle className="orbital-arc" cx="60" cy="60" r="54" />
            <circle className="orbital-sat" cx="60" cy="6" r="2.8" />
          </g>
          <g className="orbital-arm orbital-arm-inner">
            <circle
              className="orbital-arc orbital-arc-inner"
              cx="60"
              cy="60"
              r="32"
            />
            <circle
              className="orbital-sat orbital-sat-inner"
              cx="92"
              cy="60"
              r="2"
            />
          </g>
          <circle className="orbital-ring orbital-ring-core" cx="60" cy="60" r="19" />
        </svg>
        <span className="orbital-core-glow" />
        <span className="orbital-core" />
      </div>

      <div className="orbital-body">
        <div className="orbital-telemetry" aria-hidden="true">
          <span className="orbital-kicker">Orbital sync</span>
          <span className="orbital-ticks" />
        </div>
        <div className="orbital-track" aria-hidden="true">
          <span className="orbital-progress" />
        </div>
        <p className="orbital-label">{label}</p>
        <div className="orbital-foot" aria-hidden="true">
          <span>SGP4</span>
          <span>WGS84</span>
          <span>TRK · ACQ</span>
        </div>
      </div>
    </div>
  );
}
