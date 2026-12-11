// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TimeTimeline } from "@/components/ExplorerTimeline";
import { usePlaybackClock } from "@/hooks/usePlaybackClock";
import { copy } from "@/lib/i18n";

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** The real timeline driven by the real clock — the same wiring Wave 4C uses. */
function ClockTimeline({ medianEpochMs }: { medianEpochMs?: number | null }) {
  const clock = usePlaybackClock(medianEpochMs);
  const lastOffset = React.useRef(0);
  return (
    <div>
      <span data-testid="scene-time">{clock.sceneTime.toISOString()}</span>
      <span data-testid="playing">{String(clock.isPlaying)}</span>
      <span data-testid="anchor">{clock.sliderAnchorMs}</span>
      <span data-testid="offset">{clock.sliderOffsetHours}</span>
      <span data-testid="warning">{String(clock.epochWarning)}</span>
      <button
        type="button"
        onClick={() => {
          lastOffset.current = 30;
          clock.setSceneTime(new Date(clock.sliderAnchorMs + 30 * HOUR_MS));
          clock.commitSlider(30);
        }}
      >
        scrub-beyond
      </button>
      <TimeTimeline
        t={copy.en}
        isPlaying={clock.isPlaying}
        isLive={clock.isLive}
        timeOffsetHours={clock.timeOffsetHours}
        speedIndex={clock.speedIndex}
        onTogglePlay={() => clock.setIsPlaying((value) => !value)}
        onScrub={(hours) => {
          lastOffset.current = hours;
          clock.setSceneTime(new Date(clock.sliderAnchorMs + hours * HOUR_MS));
        }}
        onGoLive={clock.goLive}
        onSpeedChange={(index) => clock.setSpeedIndex(index)}
        sceneTime={clock.sceneTime}
        sliderOffsetHours={clock.sliderOffsetHours}
        onStepTime={clock.stepTime}
        onSetExactTime={clock.setExactTime}
        onCommitSlider={() => clock.commitSlider(lastOffset.current)}
        epochWarning={clock.epochWarning}
      />
    </div>
  );
}

function sceneMs(): number {
  return new Date(screen.getByTestId("scene-time").textContent ?? "").getTime();
}

describe("timeline", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-05T12:00:00Z"));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("pauses playback and steps the clock by the exact delta", () => {
    render(<ClockTimeline />);
    expect(screen.getByTestId("playing").textContent).toBe("true");
    const before = sceneMs();

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "+1h" }));
    });

    expect(screen.getByTestId("playing").textContent).toBe("false");
    expect(sceneMs() - before).toBe(HOUR_MS);

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "−10m" }));
    });
    expect(sceneMs() - before).toBe(HOUR_MS - 10 * 60_000);
  });

  it("maps the datetime-local input to the same local instant and UTC", () => {
    render(<ClockTimeline />);
    const input = screen.getByLabelText("Local time") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "2026-10-05T13:45" } });

    const expected = new Date(2026, 9, 5, 13, 45);
    expect(sceneMs()).toBe(expected.getTime());
    expect(screen.getByTestId("playing").textContent).toBe("false");
    // The field keeps showing the local wall time, with no timezone shift.
    expect(input.value).toBe("2026-10-05T13:45");
    expect(
      screen.getByText(`${expected.toISOString().slice(0, 16).replace("T", " ")} UTC`)
    ).toBeInTheDocument();
  });

  it("formats an arbitrary instant as local datetime without shifting it", () => {
    const instant = new Date(2026, 0, 2, 3, 4, 5);
    render(
      <TimeTimeline
        t={copy.en}
        isPlaying={false}
        isLive={false}
        timeOffsetHours={0}
        speedIndex={5}
        onTogglePlay={() => {}}
        onScrub={() => {}}
        onGoLive={() => {}}
        onSpeedChange={() => {}}
        sceneTime={instant}
      />
    );
    expect((screen.getByLabelText("Local time") as HTMLInputElement).value).toBe(
      "2026-01-02T03:04"
    );
  });

  it("re-centers the slider anchor beyond ±24 h instead of clamping", () => {
    render(<ClockTimeline />);
    const before = sceneMs();

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "scrub-beyond" }));
    });

    expect(sceneMs() - before).toBe(30 * HOUR_MS);
    // The scrub was not truncated, and the anchor moved onto the new instant.
    expect(Number(screen.getByTestId("anchor").textContent)).toBe(before + 30 * HOUR_MS);
    expect(Number(screen.getByTestId("offset").textContent)).toBe(0);
  });

  it("commits at the slider bounds and re-centers on release", () => {
    render(<ClockTimeline />);
    const before = sceneMs();
    const range = screen.getByLabelText("Time") as HTMLInputElement;

    fireEvent.change(range, { target: { value: "24" } });
    expect(Number(screen.getByTestId("offset").textContent)).toBe(24);

    act(() => {
      fireEvent.pointerUp(range);
    });

    expect(Number(screen.getByTestId("offset").textContent)).toBe(0);
    expect(Number(screen.getByTestId("anchor").textContent)).toBe(before + 24 * HOUR_MS);
  });

  it("counts the clock down for reverse speeds", () => {
    render(<ClockTimeline />);
    const before = sceneMs();
    const speed = screen.getByLabelText("Speed") as HTMLSelectElement;

    expect(screen.getByRole("option", { name: "◀ 600×" })).toBeInTheDocument();
    act(() => {
      fireEvent.change(speed, { target: { value: "2" } });
    });
    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(sceneMs() - before).toBe(-10_000);
  });

  it("warns beyond 14 days from the median epoch and clears inside it", () => {
    const now = new Date("2026-10-05T12:00:00Z").getTime();
    render(<ClockTimeline medianEpochMs={now + 15 * DAY_MS} />);

    expect(screen.getByTestId("warning").textContent).toBe("true");
    expect(
      screen.getByText("Orbit extrapolation error may be large")
    ).toBeInTheDocument();

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "+1d" }));
    });
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "+1d" }));
    });

    expect(screen.getByTestId("warning").textContent).toBe("false");
    expect(screen.queryByText("Orbit extrapolation error may be large")).not.toBeInTheDocument();
  });

  it("does not warn at exactly 14 days or without a median epoch", () => {
    const now = new Date("2026-10-05T12:00:00Z").getTime();
    const { rerender } = render(<ClockTimeline medianEpochMs={now - 14 * DAY_MS} />);
    expect(screen.getByTestId("warning").textContent).toBe("false");

    rerender(<ClockTimeline medianEpochMs={null} />);
    expect(screen.getByTestId("warning").textContent).toBe("false");
  });
});
