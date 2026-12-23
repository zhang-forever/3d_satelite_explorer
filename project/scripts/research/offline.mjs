// Run with Node 22.18+ or 24. Read the existing benchmark without extracting its archives.
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync, unzipSync } from "fflate";
import { build } from "vite";
import { parseMpcReport } from "../../../src/lib/mpc-report.ts";
import { parseReplay } from "../../../src/lib/mpc-replay.ts";
import { parsePredictions } from "../../../src/lib/mpc-horizon.ts";
import { parseFeedback, pairFeedback } from "../../../src/lib/feedback-comparison.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
if (!process.argv[2]) throw new Error("Pass the retest directory containing before/ and after/.");
const input = path.resolve(process.argv[2]);
const csv = {}, reports = {}, hashes = {};
const replay = process.argv[3] ? parseReplay(await readFile(process.argv[3],"utf8")) : undefined;
async function optionalInput(file,label) {
  if (!file) return;
  const bytes = await readFile(file);
  hashes[label] = createHash("sha256").update(bytes).digest("hex");
  return bytes.toString("utf8");
}
const forecastText = await optionalInput(process.argv[4],"predictions.json");
const predictions = forecastText === undefined ? undefined : parsePredictions(forecastText);
const tleText = await optionalInput(process.argv[5],"TLE validation");
if (tleText !== undefined) JSON.parse(tleText.replace(/^\uFEFF/,""));
async function source(file) {
  const bytes = await readFile(path.join(input, file));
  hashes[file] = createHash("sha256").update(bytes).digest("hex");
  return bytes;
}
for (const side of ["before", "after"]) {
  csv[side] = (await source(side + "/results.csv")).toString("utf8");
  const rows = parseFeedback(csv[side]);
  const names = new Set(rows.map(row => row.profile + ".txt"));
  let size = 0;
  const files = unzipSync(await source(side + "/evidence.zip"), {
    filter(file) {
      if (!names.has(file.name)) return false;
      size += file.originalSize;
      if (file.originalSize > 8 * 1024 ** 2 || size > 128 * 1024 ** 2) throw new Error("Archive too large");
      return true;
    }
  });
  reports[side] = Object.create(null);
  for (const row of rows) {
    const file = files[row.profile + ".txt"];
    if (!file) throw new Error("Missing report " + row.profile);
    const run = parseMpcReport(Buffer.from(file).toString("utf8"));
    const track = replay?.[row.profile]?.[side];
    if (track && (track.primary !== run.primary || track.secondary !== run.secondary ||
        Math.abs(track.epoch - run.ticks[0].time) > 1e-5 ||
        track.source?.archiveSha256 !== hashes[side + "/evidence.zip"] ||
        track.source?.csvSha256 !== hashes[side + "/results.csv"] ||
        track.source?.reportSha256 !== createHash("sha256").update(file).digest("hex") ||
        Number(track.minimumM.toFixed(6)) !== row.replay_m ||
        Number(track.maxPc?.toExponential(9)) !== row.replay_pc)) {
      throw new Error("Replay and batch disagree: " + side + "/" + row.profile);
    }
    if (run.distance !== row.reported_m || run.pc !== row.reported_pc ||
        run.dv !== row.delta_v_m_s || run.burn !== row.burn_sec ||
        Number(run.complete) !== row.mission_complete || run.updates !== row.plan_updates ||
        run.failures !== row.failure_events) throw new Error("Report and CSV disagree: " + side + "/" + row.profile);
    reports[side][row.profile] = Buffer.from(gzipSync(Buffer.from(JSON.stringify(run)))).toString("base64");
  }
}
const profiles = pairFeedback(parseFeedback(csv.before), parseFeedback(csv.after)).map(p => p.before.profile);
if (Object.values(reports).some(group => Object.keys(group).length !== profiles.length)) throw new Error("Profile mismatch");
const result = await build({
  configFile: false, publicDir: false, root, logLevel: "error",
  resolve: { alias: { "@": path.join(root,"src") } },
  define: { "process.env.NODE_ENV": '"production"' },
  build: { write:false, lib:{entry:path.join(root,"project/scripts/research/entry.tsx"), name:"Research", formats:["iife"]} }
});
const script = result[0].output.find(item => item.type === "chunk").code;
if (replay && Object.keys(replay).some(name=>!profiles.includes(name))) throw new Error("Unmatched replay");
const bundle = JSON.stringify({name:path.basename(input),csv,reports,profiles,hashes,replay,predictions,tleText}).replaceAll("<","\\u003c");
const styles = (await Promise.all(["orbit-lab","research"].map(file =>
  readFile(path.join(root,"src/app/styles",file+".css"),"utf8")))).join("\n");
const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>自主避碰 · MPC 实验</title>
<style>${styles}</style><body class="mpc-offline"><main id="root"></main>
<script type="application/json" id="batch">${bundle}</script>
<script>${script.replace(/<\/script/gi,"<\\/script")}</script></body></html>`;
const target = path.join(root,"output","research",path.basename(input)+".html");
await mkdir(path.dirname(target),{recursive:true});
await writeFile(target,html);
console.log(profiles.length + " paired profiles verified. Local research data: " + target);
