// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AnimatedNumber } from "@/components/AnimatedNumber";
import { useInterfaceEffects } from "@/hooks/useInterfaceEffects";

function mockMatchMedia(matches: Record<string, boolean>) {
  const changes = new EventTarget();
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      get matches() { return Boolean(matches[query]); },
      media: query,
      addEventListener: changes.addEventListener.bind(changes),
      removeEventListener: changes.removeEventListener.bind(changes)
    }))
  );
  return (query: string, value: boolean) => {
    matches[query] = value;
    changes.dispatchEvent(new Event("change"));
  };
}

describe("AnimatedNumber", () => {
  beforeEach(() => {
    mockMatchMedia({});
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("renders the final value immediately and animates later changes", () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      frames.push(cb);
      return frames.length;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    vi.spyOn(performance, "now").mockReturnValue(0);

    const { rerender } = render(<AnimatedNumber value={1000} data-testid="num" />);
    expect(screen.getByTestId("num")).toHaveTextContent("1,000");

    rerender(<AnimatedNumber value={2000} data-testid="num" />);
    expect(screen.getByTestId("num")).toHaveTextContent("1,000");

    act(() => frames.shift()?.(250));
    expect(screen.getByTestId("num").textContent).not.toBe("1,000");
    expect(screen.getByTestId("num").textContent).not.toBe("2,000");

    act(() => frames.shift()?.(500));
    expect(screen.getByTestId("num")).toHaveTextContent("2,000");
  });

  it("jumps straight to the new value under reduced motion", () => {
    mockMatchMedia({ "(prefers-reduced-motion: reduce)": true });
    const { rerender } = render(<AnimatedNumber value={5} />);
    rerender(<AnimatedNumber value={42} />);
    expect(screen.getByText("42")).toBeInTheDocument();
  });
});

describe("useInterfaceEffects", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("spawns a ripple on primary button pointerdown", () => {
    mockMatchMedia({ "(hover: hover) and (pointer: fine)": true });
    renderHook(() => useInterfaceEffects());
    const button = document.createElement("button");
    document.body.appendChild(button);
    button.getBoundingClientRect = () =>
      ({ left: 10, top: 10, width: 100, height: 40 }) as DOMRect;

    fireEvent.pointerDown(button, { button: 0, clientX: 30, clientY: 20 });
    const ripple = button.querySelector(".ui-ripple");
    expect(ripple).not.toBeNull();
    expect((ripple as HTMLElement).style.left).toBe("20px");

    button.remove();
  });

  it("cancels pending work and removes ripples when preferences change or the hook unmounts", () => {
    const fine = "(hover: hover) and (pointer: fine)";
    const reduced = "(prefers-reduced-motion: reduce)";
    const change = mockMatchMedia({ [fine]: false });
    const schedule = vi.fn(() => 42);
    const cancel = vi.fn();
    vi.stubGlobal("requestAnimationFrame", schedule);
    vi.stubGlobal("cancelAnimationFrame", cancel);
    const { unmount } = renderHook(() => useInterfaceEffects());
    render(<button className="catalog-item" style={{ position: "static" }}>Test</button>);
    const button = screen.getByRole("button");
    const click = () => fireEvent.pointerDown(button, { button: 0 });
    click();
    expect(button.children).toHaveLength(0);
    change(fine, true);
    fireEvent.pointerDown(button, { button: 0, pointerType: "touch" });
    expect(button.children).toHaveLength(0);
    click();
    click();
    expect(button.children).toHaveLength(1);
    fireEvent.pointerMove(button);
    fireEvent.pointerMove(button);
    expect(schedule).toHaveBeenCalledTimes(1);
    change(reduced, true);
    expect(cancel).toHaveBeenCalledWith(42);
    expect(button.style.position).toBe("static");
    click();
    expect(button.children).toHaveLength(0);
    change(reduced, false);
    click();
    expect(button.children).toHaveLength(1);
    unmount();
    expect(button.children).toHaveLength(0);
    expect(button.style.position).toBe("static");
  });

  it("skips animation frames while exploring the globe", () => {
    mockMatchMedia({ "(hover: hover) and (pointer: fine)": true });
    const schedule = vi.fn();
    vi.stubGlobal("requestAnimationFrame", schedule);
    renderHook(() => useInterfaceEffects());
    render(<canvas data-testid="globe" />);
    fireEvent.pointerMove(screen.getByTestId("globe"));
    expect(schedule).not.toHaveBeenCalled();
  });

  it("sets spotlight and tilt vars on pointermove and clears on pointerleave", () => {
    mockMatchMedia({ "(hover: hover) and (pointer: fine)": true });
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    renderHook(() => useInterfaceEffects());

    const item = document.createElement("button");
    item.className = "catalog-item";
    document.body.appendChild(item);
    item.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 100, height: 50 }) as DOMRect;

    fireEvent.pointerMove(item, { clientX: 75, clientY: 25 });
    expect(item.style.getPropertyValue("--mx")).toBe("75.0%");
    expect(item.style.getPropertyValue("--my")).toBe("50.0%");
    expect(item.style.getPropertyValue("--tilt-y")).toBe("2.50deg");

    fireEvent.pointerLeave(document);
    expect(item.style.getPropertyValue("--mx")).toBe("");
    expect(item.style.getPropertyValue("--tilt-x")).toBe("");

    item.remove();
  });
});
