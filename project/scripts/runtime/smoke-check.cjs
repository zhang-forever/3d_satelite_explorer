const { mkdir, writeFile } = require("node:fs/promises");
const path = require("node:path");
const {
  openBrowser,
  collectFailures,
  readRuntimeState,
  configureFixture,
  markFailure,
  summarizeFrameTimes,
  summarizeLongTasks,
  summarizeMotion,
  motionIsSmooth,
  frameBudgetMet,
  longTaskBudgetMet
} = require("./browser-check.cjs");

const targetUrl = process.env.TARGET_URL || "http://localhost:3123";
const FRAME_WINDOW_MS = 10_000;
const MOTION_SETTLE_MS = 3_000;
const MOTION_FRAMES = 180;
const MOTION_SPEEDS = [60, 600];

function withDebugFlag(url) {
  if (url.includes("debug=1")) return url;
  return `${url}${url.includes("?") ? "&" : "?"}debug=1`;
}

/** Top-bar numbers are localized ("19,939"); keep only the digits. */
function metricCount(text) {
  const normalized = String(text ?? "").replace(/[,\s]/g, "");
  return /^\d+$/.test(normalized) ? Number(normalized) : null;
}

// Keep these self-contained: Playwright serializes them into the browser context.
function readPlaybackState() {
  const debug = window.__ORBITAL_FIELD_DEBUG__;
  return debug ? debug.state() : null;
}

async function collectPerformanceWindow({ durationMs }) {
  const frameIntervals = [];
  const longTaskDurations = [];
  let supported =
    typeof PerformanceObserver === "function" &&
    Array.isArray(PerformanceObserver.supportedEntryTypes) &&
    PerformanceObserver.supportedEntryTypes.includes("longtask");
  const startedAt = performance.now();
  let observer = null;
  if (supported) {
    try {
      observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          // buffered:true replays load-time tasks too; the budget excludes them.
          if (entry.startTime >= startedAt) longTaskDurations.push(entry.duration);
        }
      });
      observer.observe({ type: "longtask", buffered: true });
    } catch {
      supported = false;
      observer = null;
    }
  }
  await new Promise((resolve) => {
    let last = performance.now();
    const tick = () => {
      const now = performance.now();
      frameIntervals.push(now - last);
      last = now;
      if (now - startedAt >= durationMs) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  if (observer) observer.disconnect();
  return { frameIntervals, longTasks: supported ? longTaskDurations : null };
}

async function sampleSelectedMotion({ frames }) {
  const debug = window.__ORBITAL_FIELD_DEBUG__;
  if (!debug) return { supported: false, frames: 0, missing: 0, displacements: [] };
  const points = [];
  await new Promise((resolve) => {
    const tick = () => {
      points.push(debug.selectedScreenPoint());
      if (points.length >= frames) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const displacements = [];
  let missing = 0;
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const current = points[index];
    if (!previous || !current) {
      missing += 1;
      continue;
    }
    displacements.push(Math.hypot(current.x - previous.x, current.y - previous.y));
  }
  return { supported: true, frames: points.length, missing, displacements };
}

async function main() {
  const browser = await openBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const failures = collectFailures(page);
    let catalogMeta = null;
    page.on("response", (response) => {
      if (!response.url().includes("/api/gp?")) return;
      response
        .json()
        .then((body) => {
          catalogMeta = {
            group: body.group?.id ?? null,
            count: Array.isArray(body.records) ? body.records.length : 0,
            source: body.source ?? null,
            cacheState: body.cacheState ?? null,
            stale: body.stale ?? null,
            fetchedAt: body.fetchedAt ?? null,
            sourceUpdatedAt: body.sourceUpdatedAt ?? null,
            error: body.error ?? null
          };
        })
        .catch(() => {});
    });
    const fixtureMode = await configureFixture(page, targetUrl);
    await page.goto(withDebugFlag(targetUrl), { waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-testid="globe-scene"] canvas', { timeout: 60_000 });
    await page.waitForFunction(readRuntimeState, { waitForReady: true }, { timeout: 60_000 });
    await page.waitForTimeout(5_000);

    // A slowly turning camera keeps the per-frame median non-zero, so the
    // stall ratio stays a number instead of 0/0.
    const playback = await page.evaluate(readPlaybackState);
    if (playback && playback.autoRotate === false) await page.keyboard.press("a");

    // Read the counts before the search narrows the globe to the matches.
    const initialState = await page.evaluate(readRuntimeState);
    const perf = await page.evaluate(collectPerformanceWindow, { durationMs: FRAME_WINDOW_MS });
    const frameTiming = summarizeFrameTimes(perf?.frameIntervals);
    const longTasks = summarizeLongTasks(perf?.longTasks);

    // Select an object through the real UI (search drawer), then clear the
    // query so the scene returns to the full catalog and close the drawer.
    await page.click('button[aria-describedby="rail-hint-search"]');
    const searchInput = page.locator('.drawer-search input[type="search"]');
    await searchInput.fill("ISS");
    await page.locator(".search-result").first().click();
    await searchInput.fill("");
    await page.click('button[aria-describedby="rail-hint-search"]');
    await page.waitForTimeout(MOTION_SETTLE_MS);
    const selection = await page.evaluate(readPlaybackState);

    const outputDir = path.resolve("output/playwright");
    await mkdir(outputDir, { recursive: true });
    const date = new Date().toISOString().slice(0, 10);
    const overviewShot = path.join(outputDir, `baseline-${date}-selected.png`);
    await page.screenshot({ path: overviewShot });

    const motionJitter = {};
    const screenshots = [overviewShot];
    for (const speed of MOTION_SPEEDS) {
      // The option label uses the typographic "×" ("60×", "◀ 600×"); normalize
      // it to the ASCII form so the forward speed is unambiguous.
      const speedValue = await page.evaluate((wanted) => {
        const select = document.querySelector(".timeline select");
        const option = select
          ? Array.from(select.options).find(
              (candidate) =>
                (candidate.textContent ?? "").replace(/×/g, "x").trim() === `${wanted}x`
            )
          : null;
        return option ? option.value : null;
      }, speed);
      if (speedValue === null) throw new Error(`speed option ${speed} not found`);
      await page.selectOption(".timeline select", speedValue);
      await page.waitForTimeout(MOTION_SETTLE_MS);
      const sample = await page.evaluate(sampleSelectedMotion, { frames: MOTION_FRAMES });
      motionJitter[`motionJitter${speed}x`] = {
        supported: Boolean(sample?.supported),
        frames: sample?.frames ?? 0,
        missing: sample?.missing ?? 0,
        ...summarizeMotion(sample?.displacements)
      };
      const motionShot = path.join(outputDir, `baseline-${date}-${speed}x.png`);
      await page.screenshot({ path: motionShot });
      screenshots.push(motionShot);
    }

    const state = await page.evaluate(readRuntimeState);
    const workerStarted = failures.workers.length > 0;
    const report = {
      generatedAt: new Date().toISOString(),
      targetUrl: withDebugFlag(targetUrl),
      fixtureMode,
      catalog: catalogMeta,
      records: {
        indexedCount: metricCount(initialState.metrics?.[0]),
        visibleCount: initialState.propagatedCount,
        catalogRecords: catalogMeta?.count ?? null,
        loadedCatalogs: initialState.loadedCatalogs
      },
      // Legacy top-level frame fields kept for compare scripts.
      ...frameTiming,
      frameTiming,
      longTasks,
      selection: selection?.selectedId ?? null,
      ...motionJitter,
      budgets: {
        p95FrameWithin20ms: frameBudgetMet(frameTiming),
        noLongTasks: longTaskBudgetMet(longTasks),
        motion60xSmooth: motionIsSmooth(motionJitter.motionJitter60x),
        motion600xSmooth: motionIsSmooth(motionJitter.motionJitter600x)
      },
      workerStarted,
      errors: failures.errors,
      badResponses: failures.badResponses,
      screenshots,
      screenshot: overviewShot
    };
    const outputPath = path.join(outputDir, `baseline-${date}.json`);
    await writeFile(outputPath, JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ outputPath, ...report }, null, 2));

    markFailure(failures, [
      initialState.ready,
      state.ready,
      workerStarted,
      Boolean(initialState.canvasSize?.every((size) => size > 0)),
      initialState.loadedCatalogs > 0,
      frameTiming !== null,
      Boolean(selection),
      Boolean(motionJitter.motionJitter60x?.supported && motionJitter.motionJitter60x.samples > 0),
      Boolean(motionJitter.motionJitter600x?.supported && motionJitter.motionJitter600x.samples > 0)
    ]);
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
