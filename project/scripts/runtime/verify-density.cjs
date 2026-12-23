// Run against a local snapshot server. Only this browser sees the synthetic catalog.
const { openBrowser, collectFailures, markFailure, readRuntimeState, summarizeFrameTimes } = require("./browser-check.cjs");
const active = require("../../../public/data/gp/active.json");

function syntheticCatalog() {
  // Populate more than 50k slots so propagation failures and altitude filtering
  // do not turn the high-density check into a smaller workload.
  const records = Array.from({ length: 52_000 }, (_, index) => {
    const seed = active.records[index % active.records.length];
    const cycle = Math.floor(index / active.records.length);
    return {
      ...seed,
      NORAD_CAT_ID: 200_000 + index,
      OBJECT_NAME: `SYNTH ${index}`,
      MEAN_ANOMALY: (Number(seed.MEAN_ANOMALY) + cycle * 90) % 360
    };
  });
  return { ...active, records };
}

function sampleFrames(durationMs) {
  return new Promise((resolve) => {
    const samples = [];
    let start;
    let last;
    function tick(now) {
      if (last !== undefined) samples.push(now - last);
      else start = now;
      last = now;
      if (now - start >= durationMs) resolve(samples);
      else requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  });
}

async function main() {
  const browser = await openBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const failures = collectFailures(page);
    let injected = false;
    await page.route("**/data/gp/active.json*", (route) => {
      injected = true;
      return route.fulfill({ json: syntheticCatalog() });
    });
    await page.goto(process.env.TARGET_URL || "http://localhost:3123", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(readRuntimeState, { waitForReady: true }, { timeout: 60_000 });
    if (!injected) throw new Error("Expected snapshot mode with the active catalog enabled.");
    const filters = page.locator('[aria-describedby="rail-hint-filters"]');
    await filters.click();
    const limit = page.locator('select[aria-describedby="draw-limit-hint"]');
    if (await limit.inputValue() !== "30000") throw new Error("Unexpected default draw limit");
    const counts = [];
    for (const value of [30_000, 10_000, 50_000]) {
      await limit.selectOption(String(value));
      await page.waitForFunction((expected) => {
        const text = document.querySelector(".filter-summary strong")?.textContent;
        return Number(text?.replace(/\D/g, "")) === expected;
      }, value);
      counts.push(value);
    }
    await filters.click();
    await page.waitForTimeout(3000);
    const state = await page.evaluate(readRuntimeState);
    const timing = summarizeFrameTimes(await page.evaluate(sampleFrames, 10_000));
    const end = await page.evaluate(readRuntimeState);
    console.log(JSON.stringify({ synthetic: true, counts, state, timing, ...failures }, null, 2));
    markFailure(failures, [state.propagatedCount === 50_000, end.propagatedCount === 50_000, !!timing]);
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
