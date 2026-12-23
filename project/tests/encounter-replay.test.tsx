// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { EncounterView } from "@/components/EncounterView";
import { scanRendezvous } from "@/lib/orbit";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("plays the sampled track, pauses when seeking and returns to the original TCA", () => {
  const primary = {
    OBJECT_NAME: "A", NORAD_CAT_ID: 1, EPOCH: "2026-04-28T00:00:00",
    MEAN_MOTION: 15.49, ECCENTRICITY: 0.0007, INCLINATION: 51.6,
    RA_OF_ASC_NODE: 187.5, ARG_OF_PERICENTER: 0, MEAN_ANOMALY: 0
  };
  const secondary = { ...primary, OBJECT_NAME: "B", NORAD_CAT_ID: 2, MEAN_ANOMALY: 0.1 };
  const [hit] = scanRendezvous(primary, [{ groupId: "test", record: secondary }],
    new Date(primary.EPOCH + "Z"), { windowHours: 1 });
  vi.useFakeTimers();
  render(<EncounterView primary={primary} secondary={secondary} hit={hit} locale="en" />);
  const slider = screen.getByRole("slider", { name: "Encounter replay time" });
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  expect(slider).toHaveValue("60");
  click("Start");
  click("Play");
  act(() => vi.advanceTimersByTime(500));
  expect(slider).toHaveValue("5");
  fireEvent.change(slider, { target: { value: "70" } });
  act(() => vi.advanceTimersByTime(500));
  expect(slider).toHaveValue("70");
  expect(slider).toHaveAttribute("aria-valuetext", "TCA + 10.0 s");
  click("Go to TCA");
  expect(slider).toHaveValue("60");
  expect(screen.getByRole("img")).toHaveAttribute("aria-label", expect.stringContaining("R / T / N"));
});
