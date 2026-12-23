import { describe, expect, it } from "vitest";
import { covarianceExample, parseCovariance } from "@/lib/covariance-view";

function parsed(matrix: number[][], unit = "m2") {
  const result = parseCovariance({ ...covarianceExample, covariance: matrix, unit });
  if ("error" in result) throw new Error(result.error);
  return result;
}

describe("position covariance import", () => {
  it("keeps principal directions paired with their radii after sorting", () => {
    const { axes } = parsed([[4, 0, 0], [0, 1, 0], [0, 0, 9]]);
    expect(axes.map((axis) => axis.sigma)).toEqual([3, 2, 1]);
    expect(axes.map((axis) => axis.direction)).toEqual([[0, 0, 1], [1, 0, 0], [0, 1, 0]]);
  });

  it("reconstructs a tilted covariance over a wide range of scales", () => {
    for (const scale of [1e-12, 1, 1e12]) {
      const input = [[12, -4, 1], [-4, 7, 2], [1, 2, 6]];
      const { axes } = parsed(input.map((row) => row.map((n) => n * scale)));
      for (const [i, row] of input.entries()) {
        for (const [j, expected] of row.entries()) {
          const value = axes.reduce((sum, a) => sum + a.sigma ** 2 * a.direction[i] * a.direction[j], 0);
          expect(value / scale).toBeCloseTo(expected, 10);
        }
      }
    }
  });

  it("uses the square root of the supplied units and handles isotropic covariance", () => {
    const sample = parsed([[1, 0, 0], [0, 1, 0], [0, 0, 1]], "km2");
    expect(sample.lengthUnit).toBe("km");
    expect(sample.axes.map((axis) => axis.sigma)).toEqual([1, 1, 1]);
  });

  it.each([
    [{ target: "" }, "metadata"],
    [{ source: "   " }, "metadata"],
    [{ epoch: "2026-02-29T01:00:00Z" }, "epoch"],
    [{ epoch: "2026-12-23T12:00:00" }, "epoch"],
    [{ frame: "ECI" }, "frame"],
    [{ unit: "km" }, "unit"],
    [{ covariance: [[1, 2], [0, 1]] }, "matrix"],
    [{ covariance: [[1, 0, 0], [0, "2", 0], [0, 0, 3]] }, "matrix"],
    [{ covariance: [[1, 0, 0], [0, Infinity, 0], [0, 0, 3]] }, "matrix"],
    [{ covariance: [[1, 0, 0], [1, 2, 0], [0, 0, 3]] }, "symmetry"],
    [{ covariance: [[1, 0, 0], [0, 1, 0], [0, 0, 0]] }, "positive"],
    [{ covariance: [[1, 2, 0], [2, 1, 0], [0, 0, 1]] }, "positive"]
  ])("rejects invalid %j", (overrides, error) => {
    expect(parseCovariance({ ...covarianceExample, ...overrides })).toEqual({ error });
  });
});
