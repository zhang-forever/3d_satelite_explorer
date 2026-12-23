"""Export dense samples from the trusted local autopilot-space replay solver.

Use the Python environment of the original benchmark. The evidence ZIP is
read as data only. Never execute the archived replay recipe or extract files.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import importlib.util
import io
import json
import sys
from pathlib import Path
from types import ModuleType
from zipfile import ZipFile

import numpy as np


DEFAULTS = ["check_180", *("64754_34556_apf_" + mode for mode in ("both", "none", "init", "cost"))]


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def verify_manifest(evidence: ZipFile, side: str, expected: dict[str, str]) -> None:
    """Match the frozen benchmark's fingerprints when available."""
    if "SHA256SUMS" not in evidence.namelist():
        return
    manifest = {}
    for line in evidence.read("SHA256SUMS").decode("utf-8-sig").splitlines():
        if not line.strip():
            continue
        checksum, path = line.split(maxsplit=1)
        if path == "python/mpc/external_solver_benchmark.py" or f"/{side}/" in path:
            manifest[path.rsplit("/", 1)[-1]] = checksum.lower()
    for name, checksum in expected.items():
        if manifest.get(name) != checksum:
            raise ValueError(f"{side}: missing or inconsistent SHA-256 for {name}")


def load_solver(root: Path) -> ModuleType:
    """Use a private module instance so other solver users are unaffected."""
    path = root / "python/mpc/external_solver_benchmark.py"
    spec = importlib.util.spec_from_file_location("_mpc_replay_solver", path)
    if spec is None or spec.loader is None:
        raise ImportError(path)
    solver = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = solver
    spec.loader.exec_module(solver)
    return solver


def evaluate(solver: ModuleType, case, schedule):
    """Keep the referee's own dense outputs without changing solver arguments."""
    solve = solver.solve_ivp
    dense = []

    def capture(*args, **kwargs):
        result = solve(*args, **kwargs)
        if result.sol is not None:
            dense.append(result.sol)
        return result

    solver.solve_ivp = capture
    try:
        result = solver.referee_evaluate(case, schedule)
    finally:
        solver.solve_ivp = solve

    # The referee integrates the primary piecewise, then the secondary once.
    # Reject a changed layout instead of exporting the wrong object's states.
    primary, secondary = dense[:-1], dense[-1]
    if (not primary or primary[0].t_min != 0 or primary[-1].t_max != case.risk_window_sec
            or secondary.t_min != 0 or secondary.t_max != case.risk_window_sec
            or any(a.t_max != b.t_min for a, b in zip(primary, primary[1:]))
            or not np.allclose(primary[0](0), case.primary0, atol=1e-8, rtol=0)
            or not np.allclose(secondary(0), case.secondary0, atol=1e-8, rtol=0)):
        raise ValueError("Unexpected DOP853 output layout")

    def sample(times):
        states = np.empty((len(times), 6))
        for piece in primary:
            mask = (times >= piece.t_min) & (times <= piece.t_max)
            if mask.any():
                states[mask] = piece(times[mask]).T
        return states, secondary(times).T

    return result, sample


def fields(line: str) -> dict[str, str]:
    return dict(item.split("=", 1) for item in line.split() if "=" in item)


def vector(value: str) -> np.ndarray:
    values = np.array([float(x) for x in value.strip("()").split(",")])
    if values.shape != (3,) or not np.isfinite(values).all():
        raise ValueError("Invalid state or force vector")
    return values


def replay(solver: ModuleType, row: dict[str, str], report: bytes) -> dict:
    lines = report.decode("utf-8").splitlines()
    profile = row["profile"]

    def one(prefix):
        line, = (line for line in lines if line.startswith(prefix))
        return line

    def initial(tag):
        state = fields(one("EXEC_INITIAL object=" + tag + " "))
        return np.r_[vector(state["r"]), vector(state["v"])]

    _, primary, _, secondary = one("PRIMARY_NORAD ").split()
    header = fields(one("EXEC_HEADER "))
    if header["model"] != "j2" or header["frame"] != "GCRS_like":
        raise ValueError("Expected J2 / GCRS_like")
    epoch = float(header["epoch_utc"])
    duration = float(header["risk_end_utc"]) - epoch
    cutoff = float(profile[6:]) if profile.startswith("check_") else float("inf")
    pair = "64754_34556" if profile.startswith("check_") else profile.split("_apf_")[0]
    if pair == "fixed_cov":
        cov = dict(hbr_m=5.0, primary=np.eye(3) * 40000, secondary=np.eye(3) * 40000)
    else:
        if pair != primary + "_" + secondary:
            raise ValueError("Profile does not match report IDs")
        cov = solver.TLE_COVARIANCE_DATA[pair]
    case = solver.CaseSpec(profile, "log", initial("primary"), initial("secondary"),
                           np.array(cov["primary"]), np.array(cov["secondary"]),
                           cov["hbr_m"], duration, 5000.0)
    blocks, plans = [], []
    times = {0.0, duration}
    current_plan = 0
    for line in lines:
        if line.startswith("EXEC_INTERVAL source=COMMAND kind=burn "):
            item = fields(line)
            start = float(item["start_utc"]) - epoch
            stop = min(float(item["stop_utc"]) - epoch, start + cutoff)
            blocks.append(dict(start=start, stop=stop, force_rtn=vector(item["force_rtn"])))
            times.update((start, stop))
        elif line.startswith("TICK "):
            tick = fields(line)
            # Printed tick epochs have six decimals, EXEC_HEADER has nine.
            t = round(float(tick["now_utc"]) - epoch, 6)
            if 0 <= t <= duration:
                times.add(t)
                if int(tick["plan"]) != current_plan:
                    current_plan = int(tick["plan"])
                    plans.append(dict(t=t, plan=current_plan))

    schedule = solver.make_block_schedule(blocks, 0.17)
    result, actual = evaluate(solver, case, schedule)
    baseline, coast = evaluate(solver, case, solver.make_block_schedule([], 0.17))
    # Match the published precision and the archived replay.stdin tolerances.
    if (float(f"{result.min_distance_m:.6f}") != float(row["replay_m"])
            or float(f"{result.max_pc:.9e}") != float(row["replay_pc"])
            or abs(result.burn_on_time_sec - float(row["burn_sec"])) >= 1e-5
            or abs(result.delta_v_m_s - float(row["delta_v_m_s"])) >= 1e-7):
        raise ValueError(f"{profile}: replay differs from results.csv")

    tca = result.min_distance_time_sec
    times.update(tca + i / 50 for i in range(-50, 51))
    times.update(tca + i for i in range(-30, 31))
    times.add(baseline.min_distance_time_sec)
    grid = np.array(sorted(t for t in times if 0 <= t <= duration))
    executed, threat = actual(grid)
    nominal, _ = coast(grid)
    samples = []
    for i, t in enumerate(grid):
        sample = {"t": float(t)}
        for name, state in (("baseline", nominal[i]), ("executed", executed[i]), ("threat", threat[i])):
            sample[name] = (state[:3] / 1000).tolist()
            sample[name + "V"] = (state[3:] / 1000).tolist()
        samples.append(sample)
    burns = [dict(start=b.start, end=b.end, rtn=b.force_rtn_n.tolist()) for b in schedule.blocks]
    return dict(primary=primary, secondary=secondary, epoch=epoch, tca=tca, minimumM=result.min_distance_m,
                maxPc=result.max_pc, baselineTca=baseline.min_distance_time_sec,
                baselineMinimumM=baseline.min_distance_m, samples=samples, burns=burns, plans=plans)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("solver_root", type=Path)
    parser.add_argument("batch", type=Path)
    parser.add_argument("output", type=Path)
    selection = parser.add_mutually_exclusive_group()
    selection.add_argument("--profiles", nargs="+", default=DEFAULTS)
    selection.add_argument("--all", action="store_true", help="Export all paired CSV profiles")
    args = parser.parse_args()
    solver = load_solver(args.solver_root)
    payload = {}
    for side in ("before", "after"):
        folder = args.batch / side
        archive = (folder / "evidence.zip").read_bytes()
        csv_bytes = (folder / "results.csv").read_bytes()
        rows = {}
        for row in csv.DictReader(io.StringIO(csv_bytes.decode("utf-8-sig"))):
            name = row["profile"]
            if not name or name in rows:
                raise ValueError(f"{side}: invalid or repeated profile {name!r}")
            rows[name] = row
        if side == "before":
            payload = {name: {} for name in (rows if args.all else args.profiles)}
        if not payload or (args.all and rows.keys() != payload.keys()):
            raise ValueError(f"{side}: incomplete profile pairing")
        with ZipFile(io.BytesIO(archive)) as evidence:
            source = dict(archiveSha256=digest(archive), csvSha256=digest(csv_bytes),
                          solverSha256=digest(Path(solver.__file__).read_bytes()),
                          recipeSha256=digest(evidence.read("replay.stdin")))
            reports = {name: evidence.read(name + ".txt") for name in payload}
            verify_manifest(evidence, side, {
                "external_solver_benchmark.py": source["solverSha256"],
                "results.csv": source["csvSha256"],
                **{name + ".txt": digest(report) for name, report in reports.items()},
            })
            for name, pair in payload.items():
                report = reports[name]
                run = replay(solver, rows[name], report)
                run["source"] = dict(source, reportSha256=digest(report))
                pair[side] = run
                print(side, name, len(run["samples"]), run["tca"], run["minimumM"])
    text = json.dumps(payload, separators=(",", ":"), allow_nan=False)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(text, encoding="utf-8")


if __name__ == "__main__":
    main()
