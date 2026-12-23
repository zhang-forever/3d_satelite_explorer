// @vitest-environment jsdom
import { fireEvent, render, screen, cleanup } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ResearchView } from "@/components/ResearchView";
import { parseReplay } from "@/lib/mpc-replay";
import { sampleTracks } from "@/lib/research-demo";

afterEach(cleanup);

it("advances the solution and the horizon cursor independently",()=>{
  render(<ResearchView locale="en" initialTab="predictions"/>);
  fireEvent.change(screen.getByLabelText("Future sample"), {target:{value:"0"}});
  expect(screen.getByText("Sample +0.000 s")).toBeTruthy();
  fireEvent.click(screen.getByText("Next"));
  expect(screen.getByText(/Solve #2/)).toBeTruthy();
  expect(screen.getByText("Sample +120.000 s")).toBeTruthy();
  fireEvent.click(screen.getByText("Near TCA"));
  expect(screen.getByText("Sample +120.000 s")).toBeTruthy();
});

it("keeps the distance and probability terms independent at the threshold", () => {
  render(<ResearchView locale="zh"/>);
  expect(screen.getByText("0.204800")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("d (km)"), {target:{value:"5"}});
  expect(screen.getByText("0.000000")).toBeTruthy();
  expect(screen.getByText("0.693147")).toBeTruthy();
});

it("labels public examples and allows jumping between plans", () => {
  expect(Object.keys(parseReplay(JSON.stringify(sampleTracks)))).toHaveLength(4);
  render(<ResearchView locale="zh"/>);
  fireEvent.click(screen.getByText("四组对比"));
  expect(screen.getByText(/合成示例/)).toBeTruthy();
  expect(screen.getAllByText("apf_both").length).toBeGreaterThan(0);
  fireEvent.click(screen.getByText("闭环时间线"));
  fireEvent.click(screen.getByText(/#2 · \+60.0 s/));
  expect(screen.getByText(/#60 ·/, {selector:"output"})).toBeTruthy();
});
