<p align="center">
  <img src="https://raw.githubusercontent.com/zhang-forever/3d_satelite_explorer/main/project/docs/screenshot.png" alt="Orbital Field — Real-time 3D Satellite Tracker" width="800">
</p>

<h1 align="center">🛰️ Orbital Field · 轨道场</h1>

> **Live / 在线访问** [Orbital Field · 轨道场](https://zhang-forever.github.io/3d_satelite_explorer/) — GitHub Actions publishes 18 catalog snapshots from `main`. GitHub Pages 由 `main` 分支构建，内置 18 个目录快照。旧版 Sites 托管记录见 [公开发布记录](project/docs/sites-publication.md)。

### Orbit analysis · 轨道分析

[APF–MPC interactive lab · 直接打开自主避碰实验室](https://zhang-forever.github.io/3d_satelite_explorer/#research)

| 专题入口 | 输入与读图方式 |
| --- | --- |
| [B 平面 · Encounter plane](https://zhang-forever.github.io/3d_satelite_explorer/#research/bplane) | 输入投影后的距离、硬体半径、长轴标准差、轴比和夹角。Pc 为二维高斯在硬体圆内的积分。Pc_max 固定轴比，将长轴对准偏差方向后搜索尺度，仅适用于图中假设。 |
| [TLE 验证 · Forecast validation](https://zhang-forever.github.io/3d_satelite_explorer/#research/tle) | 导入 7 天分箱 JSON、12 h 五星 JSON，或同时选择逐点 results.tsv 和可选 covariance_annex.tsv。分箱展示 RMSE 与 RMS(σ)，逐点展示有符号误差与 σ 的比值。三轴联合覆盖率按三个分量同时达标统计。 |
| [未来轨迹 · MPC horizon](https://zhang-forever.github.io/3d_satelite_explorer/#research/predictions) | 导入 predictions.json。上方切换求解轮次，下方拖动该轮未来时刻。计划可被后续反馈替换。执行结果另见三维避碰。 |

规划文件的顶层字段为 `primary`、`secondary`（NORAD 字符串）、`epoch`（相对 MJD 51544.5 的 UTC-like 秒）、`frame`（GCRS_like）与 `plans`。每轮包含 `call, t, tca, minimumM, maxPc, accepted, burns, samples`。时间相对 epoch，单位为秒。每个推力段给出 start、end 和 RTN 力向量 rtn（N）。样点给出 t、primary、baseline、threat（位置向量，km）。baseline 从当轮导航状态无推力传播。未评估的 maxPc 使用 null。公开的交互示例只演示数据结构和操作。

可选离线打包命令为 `npm run research:offline -- "<复测目录>" replay.json predictions.json validation.json`。末两项按顺序可省略。各数据源独立显示，文件包含本地数据，请勿发布到公开站点。

公开示例使用合成数据。APF 势场显示相遇平面上的距离势和独立的概率项。四组对比只对齐同一星对、同一起点和时窗的共同样点，可选无推力或 `apf_none` 作参考。闭环时间线展示最近 61 周期记录的预测与方案复核距离，未记录的预测留空。可在浏览器中导入自己的文件，科研输出不会随网站发布。

Open **Orbit analysis → Rendezvous**. Expand a scan result and select **3D encounter** to replay 121 synchronized SGP4 samples in the primary's instantaneous RTN frame. Drag or use the arrow keys to rotate the plot. Zoom and switch planes to inspect the miss vector. The centre sample uses the scan TCA, including when the scan minimum lies at a window boundary.

打开 **轨道分析 → 交会计算**。展开扫描结果，点击 **双星三维交会**，可选 TCA 前后 6、60 或 600 秒。每个窗口同步采样 121 次，使用各时刻主目标的 RTN 坐标系。若扫描最小值在窗口边界，回放仍以原扫描时刻为中心。

All three tools read files in the browser. Covariance and maneuver replay include downloadable synthetic JSON examples. 三个工具均在浏览器本地读取文件。协方差和避碰回放提供可下载的合成 JSON 示例。

- [Covariance · 协方差椭球](project/docs/covariance-view.md) — compare 1σ and 3σ at a fixed scale. 核对源文件、历元、坐标系与单位，在同一比例尺下查看位置误差椭球。
- [Maneuver replay · 避碰回放](project/docs/maneuver-view.md) — inspect relative tracks, commands, closest approaches and supplied fuel totals. 对比机动前后轨迹、最近距离和输入文件提供的燃料消耗。
- **Autopilot · MPC experiments / 自主避碰 · MPC 实验** — Open Rendezvous to read a local `mpc_run_report.txt` or compare paired `results.csv` files. 在交会计算中导入原生报告，按计划切换查看预测、方案复核和累计消耗。提前停机复测按工况配对，以全窗独立回放的最近距离 ≥ 5000 m 且最大 Pc ≤ 10⁻⁶ 为达标条件。预测最近距离不能用于还原三维轨迹。

用 Node.js 24 执行 `npm run research:offline -- "<复测目录>"` 可生成单文件离线页面。目录内的 `before/` 与 `after/` 均需包含 `results.csv` 和 `evidence.zip`，压缩包根目录下每份报告以 `<profile>.txt` 命名。脚本核对报告与汇总字段，记录四个输入文件的 SHA-256。生成的 `output/research/<目录名>.html` 含实验数据，仅供本地使用，同名页面再次生成时会更新。

#### 三维避碰 · Independent 3D replay

在项目根目录运行以下 PowerShell 命令。使用原实验的 Python 环境（NumPy、SciPy）与可信的本地科研仓库。将两个路径替换为实际位置。

```powershell
$solver = 'D:/path/to/autopilot-space'
$batch = Join-Path $solver 'testdata/results/mpc_feedback_retest_20261223'
python -B project/scripts/research/export_replay.py $solver $batch output/research/replay.json --all
if ($LASTEXITCODE -eq 0) { npm run research:offline -- $batch output/research/replay.json }
```

双击生成的 HTML，或在「自主避碰 · MPC 实验 → 三维避碰」导入本地 `replay.json`（最大 32 MiB）。省略 `--all` 可只生成 180 s 停机与同一对卫星的四种 APF 配置。生成文件内含科研数据，请留在本地。

该导出器针对这批 J2、0.17 N 实验，调用科研仓库 `external_solver_benchmark.py` 的独立回放函数。从同一初态分别传播无推力基线及按停机上限截断的指令，核对全窗距离、最大 Pc、点火时长与 Δv。轨迹为模拟结果，不能当作实测定位或控制器内部的预测序列。时间采用相对起始历元的秒，位置和速度采用 GCRS-like 轴方向、km 和 km/s。黄色箭头将 RTN 推力方向投影到当前视图，长度仅供指示。

地心视图以透明球表示地球。机动偏移以无推力主星为原点，最近接视图以次目标为原点。显示的两个最小距离各自取全窗最小值。滑块按采样点推进，最近接前后 1 秒内每 0.02 秒采样，另保留控制周期、点火与停机边界。

<p align="center">
  <strong>A real-time 3D tracker for 20,000+ satellites, debris, and rocket bodies — live CelesTrak data, rendered in the browser.</strong>
</p>

<p align="center">
  <a href="https://github.com/zhang-forever/3d_satelite_explorer/stargazers"><img src="https://img.shields.io/github/stars/zhang-forever/3d_satelite_explorer?style=social" alt="GitHub stars"></a>
  <a href="https://github.com/zhang-forever/3d_satelite_explorer/network"><img src="https://img.shields.io/github/forks/zhang-forever/3d_satelite_explorer?style=social" alt="GitHub forks"></a>
  <a href="https://github.com/zhang-forever/3d_satelite_explorer/issues"><img src="https://img.shields.io/github/issues/zhang-forever/3d_satelite_explorer" alt="GitHub issues"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/zhang-forever/3d_satelite_explorer" alt="License"></a>
  <br>
  <a href="https://nextjs.org"><img src="https://img.shields.io/badge/Next.js-16-black?logo=next.js" alt="Next.js"></a>
  <a href="https://react.dev"><img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React"></a>
  <a href="https://www.typescriptlang.org"><img src="https://img.shields.io/badge/TypeScript-6-3178C6?logo=typescript&logoColor=white" alt="TypeScript"></a>
  <a href="https://threejs.org"><img src="https://img.shields.io/badge/Three.js-black?logo=three.js&logoColor=white" alt="Three.js"></a>
</p>

<p align="center">
  <a href="#-english">English</a> · <a href="#-中文">中文</a> · <a href="#getting-started">Getting Started</a> · <a href="#features">Features</a>
</p>

> ⚠️ **For visualization and education only.** Orbits use SGP4 from public TLE/OMM data and are **not** suitable for operational collision avoidance.
>
> ⚠️ **仅用于可视化与教学。** 轨道由公开 TLE/OMM 数据经 SGP4 计算得到，**不可**用于实际的碰撞规避决策。

---

## 🇬🇧 English

### Features

> Feature survey and gap analysis against N2YO, Heavens-Above, SatVis, KeepTrack, Stuff in Space and desktop tools: [project/docs/feature-survey.md](project/docs/feature-survey.md).

**🌍 3D Globe (Three.js)**
- Textured Earth with normal and specular maps, drifting clouds, atmospheric glow, and a procedural starfield.
- Full-catalog rendering (all **20,000+** loaded objects): lightweight instanced meshes per class (payload, rocket body, debris, unknown) plus an additive glow layer.
- **Detailed 3D chase models.** Clicking an object flies the camera to it and streams a real GLB model on demand — NASA's ISS, Hubble and Landsat 8 models, and MIT-licensed satvis models for Tiangong/CSS, Starlink, OneWeb, GPS, GLONASS, Galileo and BeiDou — with procedural fallbacks. The Draco decoder and model bytes are lazy-loaded, so they never touch first load. Credits and licences: [`public/models/NOTICE.md`](public/models/NOTICE.md).
- **Zoom-aware detail.** At overview and search-focus distances only the glow layer is drawn; the 20k instanced meshes appear at true close range, and background glow dots shrink and dim while chasing so the detailed model stays centre stage.
- **Eclipse shading** dims objects inside Earth's shadow, and a day/night terminator great circle is drawn from the Sun's sub-solar point.
- Click any object to select it (GPU raycasting). The camera auto-rotates with damped `OrbitControls`.
- The selected object gets an inertial **orbit track**, a **ground track**, a **footprint** coverage circle, and a highlight ring.
- **Sky view overlay** (top-bar eye button) replaces the globe with a ground-level all-sky dome built from the live store positions — no extra propagation. The dome also marks the **Sun and Moon** (with illumination percentage) from a low-precision ephemeris.

**📡 Live Data & Catalogs**
- 18 color-coded CelesTrak groups: Active, Stations, Last 30 days, Starlink, OneWeb, Planet, GPS, GLONASS, Galileo, BeiDou, Weather, Science, GEO, three debris clouds (COSMOS 2251 / IRIDIUM 33 / Fengyun-1C), Potential Decays, and the GEO Protected Zone.
- Active loads first; the remaining groups preload politely in the background (three at a time) and can be toggled individually. Everything is merged into a single deduplicated propagation set.
- **Server-side cache** (`.cache/celestrak`, overridable with `CELESTRAK_CACHE_DIR`, 4-hour TTL) with conditional requests, request coalescing, atomic writes, and stale-on-error fallback. Repeated source errors trigger persistent cooldowns; HTTP 403/404 responses stop automatic downloads until the issue is reviewed.

**⏱️ Propagation & Time**
- SGP4 via [`satellite.js`](https://github.com/shashwatak/satellite-js), running in a **Web Worker** so propagation stays off the UI thread. Frame rate depends on the device and the number of loaded objects.
- Time controls: play/pause, forward and reverse speed multipliers (±1× / ±10× / ±60× / ±600× plus 0×), step buttons, an exact local date/time picker, a −24 h…+24 h scrub slider, and a "live" reset.

**🔍 Filters**
- Ranked free-text search over name / NORAD ID / international designator (exact IDs and prefixes first), with quick picks, ↑/↓ keyboard navigation, and a <kbd>/</kbd> shortcut that opens and focuses search.
- Filters for class (all / payload / debris / rocket / unknown), debris toggle, altitude band, orbit regime, sun-synchronous only, inclination, and launch year.

**🛸 Orbit Analysis**
- **Relative geometry** — expand a scan result to see secondary minus primary at closest approach. The bars share a zero centre and scale to the largest absolute position component in that encounter. The table projects both position and inertial velocity differences onto the primary radial, transverse and normal axes. The angle between orbit normals distinguishes prograde and retrograde motion. These are geometric estimates from orbital elements. Collision probability requires additional uncertainty and size information.
- **Object details** — the inspector shows estimated semi-major axis and mean motion, and distinguishes times before and after the element epoch.
- **Rendezvous scan** — compares the selected primary against every loaded object within a chosen window (6–72 h) and miss distance (5–200 km), reporting closest approach, miss distance, relative speed, separation at scan start and sub-point. Results can be narrowed to a secondary class **before the worker sweep** (payload / debris / rocket / unknown), sorted by miss distance, time, relative speed or range at scan start, text-filtered, and exported to CSV.
- **Pass prediction** — 24 h / 48 h / 7-day passes for the observer: manual lat/lon, browser geolocation, persisted coordinates, or an offline 30-city **place preset**; minimum-elevation and visible-only filters; rise/peak/set azimuths, peak elevation, duration, sun elevation at peak, polar sky plot, jump-to-pass, CSV export and **`.ics` calendar export with a 10-minute alarm**.
- **Tonight's bright passes** — a dedicated tab replays the next 24 h of visible passes for curated bright objects (ISS, CSS, Hubble, BlueWalker 3, …) and watchlist targets, ranked with estimated peak apparent magnitude from a Lambertian phase model (Heavens-Above standard-magnitude convention), brightness threshold filter, jump-to-pass and `.ics` export.
- **Sky now** analysis tab — all-sky dome plus elevation-sorted list of everything above the observer's horizon from live store positions, with min-elevation and visible-only filters.
- **Observer view** in the inspector — azimuth, elevation, slant range, range rate, horizon status, observer sun elevation, estimated magnitude, SATCAT catalog record (owner, launch date/site, RCS, operational status, decay), SatNOGS **radio transmitter presets** (click to fill frequency/mode), and radio **Doppler shift / shifted frequency** for a persisted carrier frequency (MHz). Pass rows also show rise/peak/set Doppler when a frequency is set.
- **Next sun/shadow crossing** — bisects the next 50 % sunlight/shadow transition within 24 h using the renderer's conical shadow model.
- **Same launch** — a button on the selected object searches every catalog for the same international designator prefix (e.g. `1998-067`).

**✨ Quality-of-life**
- **Watchlist** — starred objects persisted in `localStorage`, plus upcoming visible passes in the next 24 h computed in a dedicated worker. Optional **pass alerts** (5–30 min lead time) show an in-page banner and, with permission, a browser notification; alerts fire while the page is open, and the `.ics` export covers closed-page reminders.
- **Exports** — OMM JSON, currently visible catalog CSV, predicted-pass CSV, conjunction CSV, and `.ics` calendars for selected passes or watchlist passes (formula-injection guarded CSV with UTF-8 BOM).
- **Catalog overview** on the data-status page — counts by class and regime, an altitude-band histogram, and the largest loaded groups.
- **Black / amber control-room theme** (default), with a **red night mode** (Tools) for dark-adapted observing and a **fullscreen** toggle.
- **Installable PWA** — web app manifest, generated icons, and a service worker that caches the app shell plus the latest snapshot data for offline use.
- Bilingual UI (中文 / English), auto-detected from browser, toggleable.
- Shareable URL state (selection, time, speed, filters, observer, loaded catalogs, colour mode) and a session screenshot button.
- Collapsible side rails and panels.

**🎨 UI & Motion**
- **Premium black / amber finish** — frosted glass surfaces, conic gradient border accents on active and toggled controls, premium tabs and segmented controls, refined buttons and inputs, visible focus rings, amber text selection, and higher-contrast secondary text.
- **Interface micro-interactions** — click ripple on buttons, pointer-follow spotlight on panels and rows, ±5° 3D tilt with a hover sheen on cards, pass rows and search results, animated top-bar indexed/visible counters, an orbital-ring "thinking" loader for first load, an animated rail brand orbit, an ambient aurora behind the shell, a live dot on the stage hint, and colour-coded class dots on search results.
- **Accessible and dependency-free** — all effects are implemented locally as CSS plus a small hook; no React Bits, Aceternity UI, Motion Primitives, Cult UI or Animate UI packages are installed. Pointer effects are disabled on touch/coarse pointers and everything honours `prefers-reduced-motion`. Inspired by React Bits, Aceternity UI, Motion Primitives, Cult UI, Animate UI and libraries.dev.

### ⚡ Performance

The scene updates once per second with the full ~20k-object catalog on screen. The hot paths minimize per-object allocation and keep expensive work off the UI thread:

- **Fast first load.** `active.json` and the Earth textures are preloaded from
  the HTML head, textures ship as WebP (~55% smaller than the JPEG/PNG sources),
  and background catalog preloading waits until the first propagated snapshot
  is on screen — so 17 sibling groups no longer compete with the first frame.
  On the 18-catalog build the first objects appear in roughly 2–3 seconds
  (≈2× faster than before) and the full catalog finishes a moment later.
- **Lazy models.** GLB chase models and the Draco decoder are fetched only when
  a chase starts, leaving the initial JS/data payload unchanged.
- **Analysis off the critical path.** Pass prediction calls SGP4 directly from
  numeric Julian dates (~2–4× faster) and the all-sky dome draws three
  colour-grouped SVG paths instead of 1,400 DOM circles, removing the 55–70 ms
  long tasks it used to cause. The scene store caches pooled visible views per
  version, unchanged instance colours are not re-uploaded each tick, and the
  render loop keeps its group list instead of allocating per frame.
- **Struct-of-arrays propagation.** The worker writes into reusable
  `Float32Array` buffers (`propagateBatch`) and posts one flat snapshot per
  update instead of allocating 20,000 objects; the main thread patches a pool
  of plain objects in place. Typed-array snapshots still incur copying and
  allocation at the thread boundary.
- **Decoupled analysis cadence.** The 48 h pass list is recomputed at most once
  a minute, and the orbit track every 5 s, rather than on every tick. The
  rendezvous sweep runs when the selection or settings change (or on <kbd>S</kbd>
  / Rescan) and reports progress instead of restarting every second.
- **A separate thread for scans.** A full 20k-object close-approach sweep takes
  seconds, so it runs on a second worker and never stalls the globe. Class
  filters run inside that worker before propagation, and watchlist pass planning
  runs in a third worker touching only the watched records. The sky dome and
  observer look angles are derived from the store's live positions without any
  extra SGP4 pass.
- **Deterministic de-duplication.** Objects listed in several catalogs
  (Starlink is also "active") are propagated and drawn once, keyed by NORAD id.
- **Zoom-aware drawing.** Beyond ~3.6 Earth radii the 20k instanced meshes are
  not drawn at all (the glow layer covers them); a smooth fade brings them in
  as the camera closes in. Detail points are size-capped so close fly-bys never
  turn into a wall of overlapping silhouettes.
- **Readable dense views.** Additive glow brightness and point size adapt to
  both the drawn count and camera distance, so a 20k-object shell stays a fine
  swarm instead of washing out the Earth.
- **Cheaper per-frame work.** Cached `Intl` formatters, linear-space numeric RGB
  computed without per-object hex parsing, identity-seeded instance matrices
  written as three floats, O(1) GPU hit-testing, no `preserveDrawingBuffer`,
  and instance buffers that start small and grow.
- **Search and motion.** Closing search stops the result scan and keeps the
  globe filter. Input methods retain their candidate selection keys. Pointer
  movement over the globe skips UI animation frames. Touch input and reduced
  motion disable the ripple, tilt and spotlight.

### Tech Stack

| Layer | Choice |
|---|---|
| Framework | Next.js (App Router, React 19) |
| Language | TypeScript |
| 3D | Three.js (`InstancedMesh`, `OrbitControls`) |
| Orbital mechanics | `satellite.js` (SGP4 / OMM) |
| Icons | `lucide-react` |
| Data source | [CelesTrak GP](https://celestrak.org/NORAD/elements/) (OMM JSON) |
| Tests | Vitest + Testing Library + jsdom |

### Getting Started

**Prerequisites:** Node.js **22.12+ (22.x)** or **24.x**. Runtime internet access is required for the CelesTrak GP API; Earth textures ship locally under `public/textures/`.

```bash
# install dependencies
npm ci

# start the dev server
npm run dev

# open http://localhost:3000
```

No environment variables or API keys are required — CelesTrak's GP API is public.

### Publishing without a home server

Deploy the Next.js service to a managed Node.js host with a persistent disk; your development computer can then be shut down. Visitors download records from the hosted API and calculate/render orbits in their own browsers. Watchlists remain local to each browser.

The repository includes a standalone production package, a `Dockerfile`, a paid single-instance Render Blueprint (`render.yaml`), and `/api/health`. See the [deployment and data guide](project/docs/deployment.md) for setup, persistence, recovery, and verification. The full-catalog Node.js API needs shared storage and a large-payload strategy before it can run on Vercel. A separate [snapshot build](project/docs/static-mirror.md) can prepare files for static hosting; a local build does not publish them.

#### 🌐 Access from Other Devices on the Same Network

To access the app from other devices (phone, tablet, another computer) on the same WiFi:

```bash
# Start the dev server bound to all network interfaces
npm run dev -- -H 0.0.0.0

# Or for production build
npm run build && npm start -- -H 0.0.0.0
```

Then open `http://<your-local-ip>:3000` on the other device. Find your local IP:

```bash
# macOS
ipconfig getifaddr en0

# Linux
hostname -I

# Windows
ipconfig
```

> 💡 **Tip:** The 3D globe is GPU-accelerated — performance depends on the device's graphics capability. Desktop browsers with dedicated GPUs work best.

### Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start the Next.js dev server |
| `npm run dev -- -H 0.0.0.0` | Dev server accessible on LAN |
| `npm run build` | Production build (`next build --webpack`) |
| `npm start` | Serve the production build |
| `npm run start:standalone` | Serve the portable package using the same `NEXT_PUBLIC_DATA_MODE` as the build |
| `node project/scripts/runtime/verify-density.cjs` | Check the 30k default, 10k and 50k draw limits on a local snapshot server with the active catalog. Set `TARGET_URL` if the server is outside port 3123. Only the test browser receives synthetic records. |
| `npm run typecheck` | Run TypeScript checks |
| `npm run lint` | Run ESLint |
| `npm test` | Run the Vitest suite once |
| `npm run test:watch` | Run Vitest in watch mode |
| `npm run verify:runtime` | Headless-browser check: hydration errors, 4xx assets, console output |
| `npm run verify:smoke` | Headless-browser smoke test: frame pacing + screenshot |
| `npm run cache:resume -- active` | Clear a reviewed source error while preserving records; restart afterward |
| `npm run data:enrichment` | Refresh SATCAT metadata and SatNOGS transmitter presets in `public/data/` |

> Both `verify:*` scripts target a **running** server (default `http://localhost:3123`; override with `TARGET_URL`) and drive system Chrome through Playwright. Failures return a nonzero exit code. Set `BROWSER_CHANNEL=msedge` to use Edge. `VERIFY_GP_FIXTURE` checks browser behavior against local test data; it does not verify the live data source.

### Project Structure

```
src/
  app/
    api/
      catalogs/route.ts   # catalog summaries + cache status
      gp/route.ts         # per-group GP/OMM fetch (cached)
      health/route.ts     # cache permissions + source status, without downloads
    layout.tsx            # root layout & metadata
    manifest.ts           # PWA web app manifest
    page.tsx              # renders <ExplorerShell />
    globals.css           # entry stylesheet; imports src/app/styles/*
    icon.svg              # favicon
    styles/               # base.css, panels.css, stage.css, features.css,
                          # redesign.css (black/amber mission-control visual layer),
                          # premium.css (glass surfaces, conic borders, controls),
                          # motion.css (ripple, spotlight, tilt, sheen),
                          # loader.css, mobile.css, analysis-detail.css
  components/             # 19 components: shell, drawers, panels, analysis
                          # pages, Tonight planner, timeline, sky dome, observer
                          # fields, TLE/OMM import, polar sky plot, PWA register,
                          # error boundary, OrbitalLoader, AnimatedNumber
    GlobeScene.tsx        # Three.js canvas and render loop
    ObserverFields.tsx    # city presets + lat/lon + geolocation controls
    SkyView.tsx           # all-sky dome ("Sky now" tab + stage overlay)
    globe/                # 12 modules: environment, followCamera, glow,
                          # GlobeCards, instancing, modelAssets (lazy GLB),
                          # modelParts, models, overlays, picking, runtime,
                          # storePack (store → GPU)
  hooks/                  # 13 hooks: catalog loader, enrichment, filters,
                          # shortcuts, interface effects, orbit analysis, pass
                          # alerts, persistence, playback clock, propagation
                          # worker, scene store, URL state, watchlist pass planner
  lib/                    # 27 modules: orbit-{types,elements,propagate,analyze},
                          # motion, sceneStore, tle, catalogs, celestrakCache,
                          # dataAccess, passes, propagationWorker, i18n,
                          # explorer-types (shared types + constants),
                          # explorer-utils (formatters, API helpers, browser probes),
                          # export (CSV builders + download), insights,
                          # observer (look angles + Doppler), places, ics
                          # (calendar export), passPlan + passPlanWorker,
                          # ephemeris (Sun/Moon), magnitude (bright-pass model),
                          # enrichment + enrichmentFormat (SATCAT/transmitters)
project/                  # repository support files (not shipped)
  config/                 # eslint and vitest configuration
  docs/                   # guides, release records, README screenshot,
                          # feature-survey.md (peer survey + gap analysis),
                          # ui-polish.md (premium UI & motion notes)
  scripts/                # build / data / runtime scripts
  tests/                  # Vitest suites and setup.ts
public/                   # Earth textures (WebP), models/ (GLBs + NOTICE.md),
                          # draco/ (lazy decoder), icons/ + sw.js (PWA),
                          # data/ (snapshots ignored; SATCAT + transmitter JSONs)
```

### How It Works

```
┌─────────────────┐     ┌─────────────────┐     ┌──────────────────┐
│  Browser Client  │ ──▶ │  Next.js API     │ ──▶ │  CelesTrak GP    │
│  (React + Three) │     │  /api/gp         │     │  (OMM JSON)      │
└────────┬────────┘     └─────────────────┘     └──────────────────┘
         │                                                │
         │ ◀──── InstancedMesh positions ─────────────────┘
         │
         ▼
┌─────────────────┐
│  Web Worker      │
│  satellite.js    │
│  (SGP4 propagate)│
└─────────────────┘
```

1. On load, the client asks `/api/catalogs` for group metadata and loads the default Active group via `/api/gp?group=active`. Other groups load when requested.
2. The server checks its 4-hour file cache; on a miss it fetches CelesTrak with conditional headers and stores the OMM JSON.
3. OMM records are pushed to a Web Worker, which builds SGP4 `satrec`s and propagates every object to the current scene time.
4. Propagated positions stream back to the main thread and are written into Three.js `InstancedMesh` buffers — one draw call per object class.
5. Selecting an object triggers track sampling, footprint/ground-track overlays, and an on-demand rendezvous scan inside the worker.
6. Clicking an object starts the chase view and lazily loads its detailed GLB model through the Draco-compressed loader; the procedural model stays as the fallback.

### Data & Attribution

Orbital data is provided by **[CelesTrak](https://celestrak.org/)** (Dr. T.S. Kelso). Please review and respect CelesTrak's usage guidelines. Earth textures (`public/textures/*.webp`) are WebP derivatives of the public Three.js example assets from `threejs.org/examples/textures/planets/`, plus NASA's public-domain Black Marble night lights. 3D model credits and licences are listed in [`public/models/NOTICE.md`](public/models/NOTICE.md): NASA 3D Resources (not subject to US copyright; credit NASA, no endorsement implied) and `Flowm/satvis-3d-models` (MIT © 2018 Florian Mauracher). Satellite catalog metadata comes from CelesTrak's public SATCAT table; radio transmitter presets come from the [SatNOGS DB](https://db.satnogs.org/) API (amateur-radio community data, provided as-is).

`public/textures/earth_night_2048.webp` is NASA's **Black Marble 2016** night-lights composite (NASA Earth Observatory, public domain), sourced from the 1 km [Black Marble 2016 image](https://commons.wikimedia.org/wiki/File:BlackMarble20161km.jpg) and downscaled to 2048×1024.

---

## 🇨🇳 中文

### 功能特性

> 与 N2YO、Heavens-Above、SatVis、KeepTrack、Stuff in Space 及桌面工具的调研与差距分析：[project/docs/feature-survey.md](project/docs/feature-survey.md)。

**🌍 3D 地球 (Three.js)**
- 带法线/高光贴图的地球、动态云层、大气辉光，以及程序生成的星空。
- 全量渲染已加载的 **20,000+** 个物体：按类型使用轻量实例化几何体（载荷、火箭体、碎片、未知）并叠加辉光点层。
- **高细节 3D 跟随模型**：点击物体后镜头飞近并按需加载真实 GLB 模型——NASA 的 ISS、Hubble 与 Landsat 8，以及 MIT 许可的 satvis 天宫（CSS）、Starlink、OneWeb、GPS、GLONASS、Galileo、北斗模型；加载失败时保留程序化模型兜底。Draco 解码器与模型文件均为懒加载，不占用首屏。署名与许可见 [`public/models/NOTICE.md`](public/models/NOTICE.md)。
- **按缩放层级切换细节**：远景与搜索聚焦距离只绘制辉光点层，真正拉近后才显示 2 万个实例网格；跟随模式下背景光点自动缩小减淡，突出细节模型。
- **地影遮蔽**：处于地球阴影中的物体自动变暗，并根据太阳直下点绘制昼夜分界的大圆。
- 点击任意物体即可选中（GPU 射线拾取）；相机自动旋转，`OrbitControls` 带阻尼。
- 选中物体后显示惯性系轨道线、星下点轨迹、地面覆盖圈和高亮环。
- **天空视图叠加层**（顶栏眼睛按钮）用基于实时场景位置的地面仰视全天穹顶替换地球视图，无需额外传播计算；穹顶上还会标注**太阳与月亮**（含月面照明百分比），由低精度星历计算。

**📡 实时数据与目录**
- 18 个带配色的 CelesTrak 分组：活跃物体、空间站、近 30 天、Starlink、OneWeb、Planet、GPS、GLONASS、Galileo、北斗、气象、科学、地球同步、三个碎片云（COSMOS 2251 / IRIDIUM 33 / 风云一号 C）、潜在再入，以及 GEO 保护区。
- 启动时先加载活跃物体；其余分组在后台以最多 3 路并发温和预加载，也可单独开关；全部合并进同一个按 NORAD 去重的传播集合。
- **服务端缓存**（默认 `.cache/celestrak`，可用 `CELESTRAK_CACHE_DIR` 覆盖，4 小时有效期）支持条件请求、并发请求合并和原子写入。上游出错时回退到旧缓存，并记录冷却状态；遇到 HTTP 403/404 会停止自动下载，待人工排查后恢复。

**⏱️ 轨道传播与时间**
- 通过 [`satellite.js`](https://github.com/shashwatak/satellite-js) 计算 SGP4，并放在 Web Worker 中执行，避免阻塞界面。实际帧率取决于设备性能和加载规模。
- 时间控制：播放/暂停，正放与倒放倍速（±1× / ±10× / ±60× / ±600× 及 0×）、步进按钮、精确本地日期时间选择器、−24 h…+24 h 拖动滑块，以及"实时"复位。

**🔍 筛选**
- 按名称 / NORAD ID / 国际编号进行带排序的文本搜索（精确编号与名称前缀优先），支持快速选择、↑/↓ 键盘导航，以及 <kbd>/</kbd> 快捷键直接打开并聚焦搜索。
- 支持类型（全部 / 载荷 / 碎片 / 火箭体 / 未知）、碎片开关、高度区间、轨道类型、仅太阳同步轨道、倾角区间与发射年份筛选。

**🛸 轨道分析**
- **交会几何** — 展开一次交会结果，可查看最近接时刻次目标相对主目标的位置，以及惯性速度差在主目标径向、横向和轨道面法向上的投影。三条位置分量条以中央为零点，按此次交会中最大的分量绝对值缩放。轨道法向夹角可区分同向与逆向运动。结果是轨道根数推算的几何量，计算碰撞概率还需考虑轨道误差和目标尺寸。
- **目标详情** — 显示估算半长轴、平均运动，以及场景时间在根数历元之前还是之后。
- **交会扫描**：在 6–72 小时窗口、5–200 km 阈值内比对主目标与全部已加载物体，输出最近接近时刻、最近距离、相对速度、扫描起点距离与星下点。可在 Worker 扫描前按副目标类型（载荷 / 碎片 / 火箭体 / 未知）过滤，结果支持按距离、时刻、相对速度或扫描起点距离排序、按名称/NORAD 文本筛选，并导出 CSV。
- **过境预测**：24 小时 / 48 小时 / 7 天过境表，支持手动经纬度、浏览器定位、本地记忆坐标或 30 个城市的离线**地点预设**；最低仰角与仅可目视筛选；升起/最高/落下方位、最高仰角、持续时长、最高点太阳高度、极坐标天空图、跳转到过境、CSV 导出，以及带 10 分钟提醒的 **`.ics` 日历导出**。
- **今晚亮星过境**：独立页签重放未来 24 小时内精选亮目标（国际空间站、中国空间站、哈勃、蓝行者 3 号等）与关注目标的可见过境，按朗伯相位模型（Heavens-Above 标准星等约定）估算最高点视星等并排序，支持亮度阈值筛选、跳转到过境与 `.ics` 导出。
- **头顶天空（Sky now）**分析页：基于实时场景位置的全天穹顶与按仰角排序的列表，支持最低仰角与只看可目视物体。
- **观测者视角**（检查器）：方位角、仰角、斜距、距离变化率、地平线状态、观测点太阳高度、估算星等、SATCAT 目录档案（所有者、发射日期/场址、雷达截面积、运行状态、再入日期）、SatNOGS **无线电发射机预设**（点选自动填入频率/模式），以及输入并记住无线电频率（MHz）后的**多普勒频移**与偏移后频率；设置频率后过境展开行也会显示升起/最高/落下的多普勒值。
- **下次光影变化**：用与渲染一致的锥形地影模型，二分求出未来 24 小时内下一次 50% 光照/阴影转换时刻。
- **同次发射**：选中物体上的按钮按国际编号前缀（如 `1998-067`）检索全部已加载目录。

**✨ 易用性**
- **关注列表**：星标物体保存在 `localStorage`；关注列表抽屉展示未来 24 小时可见过境（独立 Worker 计算）。可选**过境提醒**（提前 5–30 分钟），同时显示页内横幅并在授权后发送浏览器通知；页面需保持打开，关闭后的提醒由 `.ics` 日历承担。
- **导出**：OMM JSON、当前可见目录 CSV、过境 CSV、交会 CSV，以及选中目标或关注列表过境的 `.ics` 日历（CSV 带公式注入防护与 UTF-8 BOM）。
- **目录概览**：数据状态页展示按类型/轨道类型的计数、高度分布直方图与最大分组。
- **黑色 / 琥珀色任务控制台风格**（默认），工具页提供适合暗适应观测的**红光夜视模式**，以及**全屏**开关。
- **可安装 PWA**：Web App Manifest、生成图标与 Service Worker，离线缓存应用外壳与最新快照数据。
- 中英双语界面，根据浏览器自动识别，可手动切换。
- 可分享 URL 状态（选中目标、时间、倍速、筛选、观测点、已加载分组、着色方式）与截图按钮。
- 可折叠的侧栏与面板。

**🎨 界面与动效**
- **黑金高级视觉**：磨砂玻璃面板、激活/开关控件上的锥形渐变描边、高级页签与分段控件、精修按钮与输入框、清晰可见的焦点环、琥珀色文字选区，以及对比度更高的次要文字。
- **界面微交互**：按钮点击涟漪、面板与行的指针跟随聚光、卡片/过境行/搜索结果上的 ±5° 3D 倾斜与悬停高光、顶栏索引/可见数量的平滑数字动画、首屏轨道环"思考中"加载卡片、侧栏品牌环绕动画、外壳背后的流动极光、舞台提示上的实时圆点，以及搜索结果按类型着色的圆点。
- **无障碍、零新增依赖**：所有效果均由本地 CSS 与一个小型 hook 实现，未安装 React Bits、Aceternity UI、Motion Primitives、Cult UI 或 Animate UI 任何包；指针效果在触屏/粗指针设备上关闭，所有动画均遵循 `prefers-reduced-motion`。灵感来源：React Bits、Aceternity UI、Motion Primitives、Cult UI、Animate UI 与 libraries.dev。

### ⚡ 性能优化

场景每秒更新一次，屏幕上同时显示完整的约 2 万物体的已加载目录。热路径尽量减少逐对象分配，并把昂贵计算移出主线程：

- **更快首屏。** 在 HTML 头部预加载 `active.json` 与地球贴图；贴图转为 WebP（比原 JPEG/PNG 小约 55%）；等待首个传播快照真正显示后才在后台预加载其余 17 个分组，避免它们与首帧争抢网络与 Worker。18 个目录的构建下首屏物体约 2–3 秒出现（约提速 2 倍），随后很快补齐全部目录。
- **懒加载模型。** GLB 跟随模型与 Draco 解码器仅在开始跟随时请求，不增加首屏 JS/数据量。
- **分析计算不阻塞主线程。** 过境预测直接用数值儒略日调用 SGP4（提速约 2–4 倍）；全天穹顶改用 3 条按颜色分组的 SVG 路径代替约 1,400 个 DOM 圆点，消除了原先 55–70 ms 的长任务。场景 store 按版本缓存可见对象池，未变化的实例颜色不再逐帧重传，渲染循环也不再每帧分配分组数组。
- **结构体拆分数组（SoA）传播。** Worker 把结果写入可复用的 `Float32Array` 缓冲（`propagateBatch`），
  每次更新只投递一份扁平快照，而不是分配 20,000 个新对象；主线程用对象池原地回填。
  TypedArray 在线程间传递仍有复制和分配，实际帧率取决于设备和加载规模。
- **分析计算与时钟解耦。** 48 小时过境列表最多每分钟重算一次，轨道轨迹每 5 秒重算一次，
  不再跟随每一次时钟更新。交会扫描只在选中目标或参数变化时触发（或按 <kbd>S</kbd>、
  点「重新扫描」），并实时显示进度，而不是每秒从头重扫。
- **扫描使用独立线程。** 全量 2 万目标的接近事件扫描需要数秒，因此放在第二个 Worker 中，
  不会阻塞地球旋转。类型筛选在 Worker 内、传播之前完成；关注列表过境规划放在第三个 Worker，
  只处理关注记录；天空穹顶与观测者视角直接复用场景 store 的实时位置，不增加 SGP4 计算。
- **确定性去重。** 同时出现在多个分组里的物体（Starlink 也属于「活跃物体」）按 NORAD 编号
  只传播、只渲染一次。
- **按缩放层次绘制。** 相机距离超过约 3.6 个地球半径时不绘制 2 万个实例网格（由辉光层承担显示），拉近时平滑淡入；细节点尺寸设上限，贴近观察也不会糊成一片。
- **密集场景可读性。** 叠加辉光亮度与点大小随绘制数量和相机距离自适应，2 万物体的壳层保持为细腻的星点而不是盖住地球的光斑。
- **更省的逐帧开销。** 缓存 `Intl` 格式化器、在线性空间用数值 RGB 计算颜色（不再逐对象解析十六进制字符串）、实例矩阵一次性写入单位阵后只更新三个浮点、O(1) GPU 拾取、去掉 `preserveDrawingBuffer`、实例缓冲按需扩容。
- **搜索与动效。** 关闭搜索面板后停止扫描结果，保留地球上的筛选条件。输入法选词时，方向键和回车交给输入法处理。指针在地球画布上移动时跳过界面动效，触屏和减少动效模式下关闭涟漪、倾斜与聚光。

### 技术栈

| 层级 | 选型 |
|---|---|
| 框架 | Next.js (App Router, React 19) |
| 语言 | TypeScript |
| 3D | Three.js（`InstancedMesh`、`OrbitControls`） |
| 轨道力学 | `satellite.js`（SGP4 / OMM） |
| 图标 | `lucide-react` |
| 数据源 | [CelesTrak GP](https://celestrak.org/NORAD/elements/)（OMM JSON） |
| 测试 | Vitest + Testing Library + jsdom |

### 快速开始

**环境要求：** Node.js **22.12+ 的 22.x** 或 **24.x**。运行时需联网访问 CelesTrak GP 接口；地球贴图已随仓库附带在 `public/textures/`。

```bash
# 安装依赖
npm ci

# 启动开发服务器
npm run dev
# 浏览器打开 http://localhost:3000
```

无需任何环境变量或 API 密钥 —— CelesTrak 的 GP 接口是公开的。

### 无需自备服务器的部署

把 Next.js 服务部署到带持久磁盘的托管平台后，开发电脑即可关机。访客从云端 API 获取轨道记录，再由自己的浏览器完成轨道计算和渲染。关注列表保存在各浏览器本地，暂不支持跨设备同步。

仓库提供 standalone 生产包、`Dockerfile`、单实例付费 Render 配置（`render.yaml`）和 `/api/health`。详细步骤见[部署与数据指南](project/docs/deployment.md)。Node.js 全量目录接口需要共享缓存和针对大响应的处理，才适合部署到 Vercel；另有[快照构建模式](project/docs/static-mirror.md)可生成静态托管文件，本地构建不会自动发布。

#### 🌐 同一 WiFi 下从其他设备访问

要在同一 WiFi 下的其他设备（手机、平板、另一台电脑）上访问：

```bash
# 开发服务器绑定所有网络接口
npm run dev -- -H 0.0.0.0

# 或者生产构建
npm run build && npm start -- -H 0.0.0.0
```

然后在其他设备上打开 `http://<你的局域网IP>:3000`。查找本机 IP：

```bash
# macOS
ipconfig getifaddr en0

# Linux
hostname -I

# Windows
ipconfig
```

> 💡 **提示：** 3D 地球使用 GPU 加速渲染 —— 性能取决于设备的图形处理能力。带独立显卡的桌面浏览器效果最佳。

### 命令脚本

| 命令 | 说明 |
|---|---|
| `npm run dev` | 启动 Next.js 开发服务器 |
| `npm run dev -- -H 0.0.0.0` | 开发服务器局域网可访问 |
| `npm run build` | 生产构建（`next build --webpack`） |
| `npm start` | 运行生产构建 |
| `npm run start:standalone` | 运行独立生产包，`NEXT_PUBLIC_DATA_MODE` 保持与构建时一致 |
| `node project/scripts/runtime/verify-density.cjs` | 在包含 active 目录的本地快照服务上检查绘制上限。默认 3 万，可在筛选面板切换到 1 万或 5 万。通过 `TARGET_URL` 指定服务地址，合成数据只在测试浏览器内生效。 |
| `npm run typecheck` | 运行 TypeScript 检查 |
| `npm run lint` | 运行 ESLint |
| `npm test` | 运行一次 Vitest 测试 |
| `npm run test:watch` | 以监视模式运行 Vitest |
| `npm run verify:runtime` | 无头浏览器检查：hydration 错误、404 资源、控制台输出 |
| `npm run verify:smoke` | 无头浏览器冒烟测试：帧率 + 截图 |
| `npm run cache:resume -- active` | 排查后清除上游错误并保留数据，随后重启服务 |
| `npm run data:enrichment` | 刷新 `public/data/` 中的 SATCAT 元数据与 SatNOGS 发射机预设 |

> 两个 `verify:*` 脚本都需要**先启动服务器**（默认 `http://localhost:3123`，可用 `TARGET_URL` 覆盖），并通过 Playwright 驱动系统 Chrome；失败时返回非零退出码。设置 `BROWSER_CHANNEL=msedge` 可改用 Edge。`VERIFY_GP_FIXTURE` 用本地数据检查浏览器链路，不能证明真实数据源可用。

### 项目结构

```
src/
  app/
    api/
      catalogs/route.ts   # 目录摘要 + 缓存状态
      gp/route.ts         # 按分组拉取 GP/OMM（带缓存）
      health/route.ts     # 缓存权限与源状态，探针不会下载数据
    layout.tsx            # 根布局与元数据
    manifest.ts           # PWA Web App Manifest
    page.tsx              # 渲染 <ExplorerShell />
    globals.css           # 样式入口，引入 src/app/styles/*
    icon.svg              # 站点图标
    styles/               # base.css、panels.css、stage.css、features.css、
                          # redesign.css（黑/琥珀任务控制台视觉层）、
                          # premium.css（玻璃表面、动态描边、控件）、
                          # motion.css（涟漪、聚光、倾斜、高光）、
                          # loader.css、mobile.css、analysis-detail.css
  components/             # 19 个组件：外壳、抽屉、面板、分析页、今晚亮星
                          # 过境、时间轴、天空穹顶、观测点输入、TLE/OMM 导入、
                          # 天空图、PWA 注册、错误边界、OrbitalLoader、AnimatedNumber
    GlobeScene.tsx        # Three.js 画布与渲染循环
    ObserverFields.tsx    # 城市预设 + 经纬度 + 定位控件
    SkyView.tsx           # 全天穹顶（「头顶天空」页签 + 舞台叠加层）
    globe/                # 12 个模块：environment、followCamera、glow、
                          # GlobeCards、instancing、modelAssets（懒加载 GLB）、
                          # modelParts、models、overlays、picking、runtime、
                          # storePack（store → GPU）
  hooks/                  # 13 个 hook：目录加载、元数据补充、筛选、快捷键、
                          # 界面动效、轨道分析、过境提醒、持久化、播放时钟、
                          # 传播 Worker、场景 store、URL 状态、关注列表过境规划
  lib/                    # 27 个模块：orbit-{types,elements,propagate,analyze}、
                          # motion、sceneStore、tle、catalogs、celestrakCache、
                          # dataAccess、passes、propagationWorker、i18n、
                          # explorer-types（共享类型与常量）、
                          # explorer-utils（格式化、API 辅助、浏览器探测）、
                          # export（CSV 构建与下载）、insights、observer
                          # （观测视角 + 多普勒）、places、ics（日历导出）、
                          # passPlan + passPlanWorker、ephemeris（日月星历）、
                          # magnitude（亮度过境模型）、enrichment +
                          # enrichmentFormat（SATCAT / 发射机）
project/                  # 仓库辅助文件（不随应用发布）
  config/                 # eslint 与 vitest 配置
  docs/                   # 指南、发布记录、README 截图、
                          # feature-survey.md（竞品调研与差距分析）、
                          # ui-polish.md（高级界面与动效说明）
  scripts/                # 构建 / 数据 / 运行时脚本
  tests/                  # Vitest 测试套件与 setup.ts
public/                   # 地球贴图（WebP）、models/（GLB + NOTICE.md）、
                          # draco/（懒加载解码器）、icons/ + sw.js（PWA）、
                          # data/（快照已忽略；SATCAT 与发射机 JSON）
```

### 工作原理

1. 加载时，客户端向 `/api/catalogs` 请求分组元数据，再通过 `/api/gp?group=active` 拉取默认活跃目录。其他分组由用户按需选择。
2. 服务端先查 4 小时文件缓存；未命中时带条件请求头从 CelesTrak 拉取，并存储 OMM JSON。
3. OMM 记录被发送到 Web Worker，构建 SGP4 `satrec` 并将每个物体传播到当前场景时间。
4. 传播得到的位置回传主线程，写入 Three.js `InstancedMesh` 缓冲 —— 每个物体类型一次绘制调用。
5. 选中物体会触发轨迹采样、覆盖圈/星下点叠加层，以及在 Worker 内按需运行的交会扫描。
6. 点击物体进入跟随视角，按需通过 Draco 压缩加载器获取高细节 GLB 模型；加载失败时保留程序化模型兜底。

### 数据与署名

轨道数据来自 **[CelesTrak](https://celestrak.org/)**（Dr. T.S. Kelso）。请阅读并遵守 CelesTrak 的使用条款。地球贴图（`public/textures/*.webp`）是 Three.js 官方示例公开素材（`threejs.org/examples/textures/planets/`）的 WebP 版本，并叠加 NASA 公有领域的 Black Marble 夜间灯光。3D 模型的署名与许可见 [`public/models/NOTICE.md`](public/models/NOTICE.md)：NASA 3D Resources（不受美国版权限制，署名 NASA，不暗示 NASA 背书）与 `Flowm/satvis-3d-models`（MIT © 2018 Florian Mauracher）。 卫星目录档案来自 CelesTrak 公开 SATCAT 表；无线电发射机预设来自 [SatNOGS DB](https://db.satnogs.org/) API（业余无线电社区数据，按现状提供）。

---

## 📄 License

Released under the **MIT License** — see [LICENSE](./LICENSE).

基于 **MIT 许可证** 发布，详见 [LICENSE](./LICENSE)。
