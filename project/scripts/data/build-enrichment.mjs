import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { loadCatalogDefinitions, projectRoot } from "./update-static-data.mjs";

const SATCAT_URL = "https://celestrak.org/pub/satcat.csv";
const SATNOGS_TRANSMITTERS_URL = "https://db.satnogs.org/api/transmitters/?format=json";
const GP_BASE_URL = "https://celestrak.org/NORAD/elements/gp.php";
const USER_AGENT = "3DSateliteExplorer/0.1 (data enrichment)";
const FETCH_TIMEOUT_MS = 120_000;
const GP_CONCURRENCY = 3;

const SATCAT_COLUMNS = [
  "NORAD_CAT_ID", "OBJECT_TYPE", "OPS_STATUS_CODE", "OWNER",
  "LAUNCH_DATE", "LAUNCH_SITE", "DECAY_DATE", "RCS",
];

function parseArgs(argv) {
  const options = {
    outputDir: process.env.ENRICHMENT_OUTPUT_DIR?.trim() || path.join(projectRoot, "public", "data"),
    cacheDir: process.env.ENRICHMENT_CACHE_DIR?.trim() || path.join(projectRoot, ".cache", "enrichment"),
    celestrakCacheDir: process.env.CELESTRAK_CACHE_DIR?.trim() || path.join(projectRoot, ".cache", "celestrak"),
    refresh: /^(1|true|yes)$/i.test(process.env.ENRICHMENT_REFRESH ?? ""),
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--output-dir" && argv[index + 1]) options.outputDir = argv[++index];
    else if (arg === "--cache-dir" && argv[index + 1]) options.cacheDir = argv[++index];
    else if (arg === "--celestrak-cache-dir" && argv[index + 1]) options.celestrakCacheDir = argv[++index];
    else if (arg === "--refresh") options.refresh = true;
    else if (arg === "--help" || arg === "-h") {
      console.log("Usage: node project/scripts/data/build-enrichment.mjs [options]");
      console.log("  --output-dir <dir>           default: <repo>/public/data (env ENRICHMENT_OUTPUT_DIR)");
      console.log("  --cache-dir <dir>            default: <repo>/.cache/enrichment (env ENRICHMENT_CACHE_DIR)");
      console.log("  --celestrak-cache-dir <dir>  default: <repo>/.cache/celestrak (env CELESTRAK_CACHE_DIR)");
      console.log("  --refresh                    ignore cached downloads (env ENRICHMENT_REFRESH=1)");
      process.exit(0);
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }
  options.outputDir = path.resolve(options.outputDir);
  options.cacheDir = path.resolve(options.cacheDir);
  options.celestrakCacheDir = path.resolve(options.celestrakCacheDir);
  return options;
}

async function atomicWrite(filename, data) {
  await mkdir(path.dirname(filename), { recursive: true });
  const temporary = `${filename}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, data, "utf8");
    await rename(temporary, filename);
  } finally {
    await unlink(temporary).catch((error) => { if (error?.code !== "ENOENT") throw error; });
  }
}

async function fetchText(url, timeoutMs = FETCH_TIMEOUT_MS) {
  const response = await fetch(url, {
    headers: { Accept: "application/json, text/csv;q=0.9, */*;q=0.8", "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`${url} returned HTTP ${response.status}`);
  return response.text();
}

/**
 * Return a parsed upstream payload from the local cache when possible,
 * otherwise download it and persist the raw text for the next run.
 */
async function loadSource({ file, url, refresh, parse }) {
  if (!refresh) {
    try {
      const cached = await readFile(file, "utf8");
      return { value: parse(cached), fromCache: true };
    } catch (error) {
      if (error?.code !== "ENOENT") {
        const message = error instanceof Error ? error.message : String(error);
        console.warn(`[enrichment] Ignoring unusable cache ${file}: ${message}`);
      }
    }
  }
  const text = await fetchText(url);
  const value = parse(text);
  await atomicWrite(file, text);
  return { value, fromCache: false };
}

function parseCsv(text) {
  const rows = [];
  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  let row = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (quoted) {
      if (char === '"' && input[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && input[index + 1] === "\n") index += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function parseSatcatCsv(text) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error("SATCAT CSV is empty");
  const header = rows[0].map((name) => name.trim());
  const columns = new Map(header.map((name, index) => [name, index]));
  for (const name of SATCAT_COLUMNS) {
    if (!columns.has(name)) throw new Error(`SATCAT CSV is missing column ${name}`);
  }
  return { columns, rows: rows.slice(1) };
}

function parseSatnogsJson(text) {
  const value = JSON.parse(text);
  if (!Array.isArray(value)) throw new Error("SatNOGS transmitters response is not an array");
  return value;
}

function sortNumericKeys(map) {
  const sorted = {};
  for (const key of [...map.keys()].sort((a, b) => Number(a) - Number(b))) {
    sorted[key] = map.get(key);
  }
  return sorted;
}

function addRecordIds(records, ids) {
  let added = 0;
  if (!Array.isArray(records)) return added;
  for (const record of records) {
    if (!record || typeof record !== "object") continue;
    const id = String(record.NORAD_CAT_ID ?? "").trim();
    if (/^[1-9]\d*$/.test(id)) {
      ids.add(id);
      added += 1;
    }
  }
  return added;
}

async function loadCatalogIds(catalogs, { celestrakCacheDir, cacheDir, refresh }) {
  const ids = new Set();
  const missing = [];
  for (const group of catalogs) {
    const file = path.join(celestrakCacheDir, `${group.id}.json`);
    try {
      const parsed = JSON.parse(await readFile(file, "utf8"));
      if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.records) ||
        addRecordIds(parsed.records, ids) === 0) {
        missing.push(group);
      }
    } catch {
      missing.push(group);
    }
  }
  if (missing.length > 0) {
    console.warn(`[enrichment] ${missing.length} catalog cache file(s) unavailable; fetching GP group(s) from CelesTrak`);
  }
  const gpDir = path.join(cacheDir, "gp");
  const failures = [];
  let next = 0;
  async function worker() {
    while (next < missing.length) {
      const group = missing[next];
      next += 1;
      const query = new URLSearchParams({ [group.queryKey]: group.queryValue, FORMAT: "json" });
      try {
        const { value } = await loadSource({
          file: path.join(gpDir, `${group.id}.json`),
          url: `${GP_BASE_URL}?${query}`,
          refresh,
          parse: (text) => {
            const records = JSON.parse(text);
            if (!Array.isArray(records)) {
              throw new Error(`CelesTrak GP response for ${group.id} is not an array`);
            }
            return records;
          },
        });
        if (addRecordIds(value, ids) === 0) {
          throw new Error(`CelesTrak GP response for ${group.id} contains no records`);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.warn(`[enrichment] Unable to load catalog group ${group.id}: ${message}`);
        failures.push(`${group.id}: ${message}`);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(GP_CONCURRENCY, missing.length) }, () => worker()));
  if (failures.length > 0) {
    throw new Error(`Refusing to write partial enrichment; unresolved catalog groups: ${failures.join("; ")}`);
  }
  return ids;
}

function buildSatcat({ columns, rows }, catalogIds) {
  const value = (row, name) => {
    const raw = row[columns.get(name)];
    return typeof raw === "string" ? raw.trim() : "";
  };
  const entries = new Map();
  for (const row of rows) {
    const id = value(row, "NORAD_CAT_ID");
    if (!/^[1-9]\d*$/.test(id) || !catalogIds.has(id)) continue;
    const entry = {};
    const owner = value(row, "OWNER");
    if (owner) entry.owner = owner;
    const launch = value(row, "LAUNCH_DATE");
    if (launch) entry.launch = launch;
    const site = value(row, "LAUNCH_SITE");
    if (site) entry.site = site;
    const decay = value(row, "DECAY_DATE");
    if (decay) entry.decay = decay;
    const rcsText = value(row, "RCS");
    if (rcsText) {
      const rcs = Number(rcsText);
      if (Number.isFinite(rcs)) entry.rcs = rcs;
    }
    const status = value(row, "OPS_STATUS_CODE");
    if (status) entry.status = status;
    const type = value(row, "OBJECT_TYPE");
    if (type) entry.type = type;
    if (Object.keys(entry).length > 0) entries.set(id, entry);
  }
  return sortNumericKeys(entries);
}

function positiveNumber(...values) {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  }
  return undefined;
}

function buildTransmitters(rawTransmitters, catalogIds) {
  const grouped = new Map();
  for (const raw of rawTransmitters) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    if (raw.alive === false || raw.status !== "active") continue;
    const id = String(raw.norad_cat_id ?? "").trim();
    if (!/^[1-9]\d*$/.test(id) || !catalogIds.has(id)) continue;
    const downlinkHz = positiveNumber(raw.downlink_low, raw.downlink_high);
    const uplinkHz = positiveNumber(raw.uplink_low, raw.uplink_high);
    if (downlinkHz === undefined && uplinkHz === undefined) continue;
    const entry = {};
    if (typeof raw.mode === "string" && raw.mode.trim()) entry.mode = raw.mode.trim();
    if (downlinkHz !== undefined) entry.downlinkHz = downlinkHz;
    if (uplinkHz !== undefined) entry.uplinkHz = uplinkHz;
    if (typeof raw.description === "string" && raw.description.trim()) {
      entry.description = raw.description.trim().replace(/\s+/g, " ");
    }
    let list = grouped.get(id);
    if (!list) {
      list = new Map();
      grouped.set(id, list);
    }
    const key = JSON.stringify([entry.mode ?? "", entry.downlinkHz ?? 0, entry.uplinkHz ?? 0, entry.description ?? ""]);
    if (!list.has(key)) list.set(key, entry);
  }
  const result = {};
  for (const id of [...grouped.keys()].sort((a, b) => Number(a) - Number(b))) {
    const entries = [...grouped.get(id).values()];
    entries.sort((a, b) => (a.downlinkHz ?? 0) - (b.downlinkHz ?? 0) ||
      (a.uplinkHz ?? 0) - (b.uplinkHz ?? 0) ||
      (a.mode ?? "").localeCompare(b.mode ?? "") ||
      (a.description ?? "").localeCompare(b.description ?? ""));
    result[id] = entries;
  }
  return result;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const catalogs = await loadCatalogDefinitions(projectRoot);
  const catalogIds = await loadCatalogIds(catalogs, options);
  if (catalogIds.size === 0) throw new Error("No catalog NORAD IDs could be loaded");
  console.log(`[enrichment] catalog: ${catalogs.length} groups, ${catalogIds.size} NORAD IDs`);

  const satcatSource = await loadSource({
    file: path.join(options.cacheDir, "satcat.csv"),
    url: SATCAT_URL,
    refresh: options.refresh,
    parse: parseSatcatCsv,
  });
  const transmitterSource = await loadSource({
    file: path.join(options.cacheDir, "satnogs-transmitters.json"),
    url: SATNOGS_TRANSMITTERS_URL,
    refresh: options.refresh,
    parse: parseSatnogsJson,
  });

  // Build both payloads before writing either so a failed source fetch can
  // never leave the tracked pair out of sync or truncated.
  const satcat = buildSatcat(satcatSource.value, catalogIds);
  const transmitters = buildTransmitters(transmitterSource.value, catalogIds);
  const satcatFile = path.join(options.outputDir, "satcat.json");
  const transmittersFile = path.join(options.outputDir, "transmitters.json");
  await atomicWrite(satcatFile, JSON.stringify(satcat) + "\n");
  await atomicWrite(transmittersFile, JSON.stringify(transmitters) + "\n");

  let transmitterCount = 0;
  for (const entries of Object.values(transmitters)) transmitterCount += entries.length;
  const satcatBytes = (await stat(satcatFile)).size;
  const transmitterBytes = (await stat(transmittersFile)).size;
  console.log(`[enrichment] satcat: ${Object.keys(satcat).length} entries, ${satcatBytes} bytes ` +
    `(${satcatSource.fromCache ? "cached" : "downloaded"}) -> ${satcatFile}`);
  console.log(`[enrichment] transmitters: ${Object.keys(transmitters).length} satellites, ${transmitterCount} transmitters, ` +
    `${transmitterBytes} bytes (${transmitterSource.fromCache ? "cached" : "downloaded"}) -> ${transmittersFile}`);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error) => {
    console.error(`[enrichment] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
