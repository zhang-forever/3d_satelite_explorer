// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { CovarianceView } from "@/components/CovarianceView";
import { covarianceExample } from "@/lib/covariance-view";

afterEach(cleanup);

it("switches scale, imports a local file and clears obsolete data after a failed import", async () => {
  render(<CovarianceView locale="en" />);
  const sample = screen.getByRole("link", { name: "Download example" });
  expect(JSON.parse(decodeURIComponent(sample.getAttribute("href")!.split(",")[1]))).toEqual(covarianceExample);
  const input = screen.getByLabelText("Import position covariance JSON");
  const choose = (object: unknown) => fireEvent.change(input, {
    target: { files: [{ size: 256, text: async () => JSON.stringify(object) }] }
  });
  choose({ ...covarianceExample, target: "TEST-04", frame: "GCRF", unit: "km2",
    covariance: [[1, 0, 0], [0, 4, 0], [0, 0, 9]] });
  expect(await screen.findByText(/TEST-04/)).toBeInTheDocument();
  expect(screen.getByText("3 / 9 km")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "3σ" }));
  expect(screen.getByText("9 km")).toBeInTheDocument();
  choose({ ...covarianceExample, unit: "m" });
  expect(await screen.findByRole("alert")).toHaveTextContent("m2");
  expect(screen.queryByText(/TEST-04/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Restore example" }));
  expect(screen.getByText(/DEMO-01/)).toBeInTheDocument();
});
