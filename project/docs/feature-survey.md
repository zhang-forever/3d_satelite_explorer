# Peer feature survey & gap analysis (December 2026)

A survey of satellite-tracking websites, open-source projects and adjacent tools,
compared against Orbital Field's feature set. The goal was to find user-facing
capabilities that peers offer and that a browser-only, CelesTrak-based tracker
can realistically add.

## Sites and tools surveyed

| Source | Kind | Signature features |
|---|---|---|
| [N2YO](https://www.n2yo.com) / [API v1](https://www.n2yo.com/api/) | Website + API | Live 2D/3D tracking, 10-day pass tables, "What's Up in the Sky" above-horizon lists, radio frequency blocks (uplink/downlink/mode), magnitude ratings, email/SMS alerts, satellite database |
| [Heavens-Above](https://www.heavens-above.com) | Website | Location-personalized 10-day visible passes with magnitudes, sky charts, live sky view, Starlink-launch pass groups, amateur-radio passes, Sun/Moon/planets section |
| [SatFlare](https://www.satflare.com) | Website | 2D + 3D tracking, pass and flare/transit prediction, interactive sky chart, re-entry tracking, Starlink shells (L2…L25) |
| [orbit.ing-now.com](https://orbit.ing-now.com/) | Website | "Visible passes tonight" for bright objects, re-entry list, trending objects, per-object pages |
| [uphere.space](https://uphere.space/) | Website | Real-time tracking + pass prediction for 3,200+ satellites, public API |
| [KeepTrack](https://github.com/thkruz/keeptrack.space) | Open source | Sensor look angles and coverage, UTC/local/site time zones, launch/breakup/Walker simulations, solar-system and planetarium modes |
| [Stuff in Space](https://github.com/jeyoder/StuffInSpace) | Open source | Lightweight WebGL globe, launch cross-links ("find all objects from this launch"), collision-debris groups |
| [SatVis](https://github.com/Flowm/satvis) | Open source | 16k+ objects in browser, saved observers + pass lists + **browser notifications**, ground-level sky view, linked catalogue-filter charts, URL-encoded scene state |
| [Satvisor](https://github.com/satvisorcom/satvisor) | Open source | Polar pass planner with eclipse colours, AOS/TCA/LOS markers, **Doppler curve + CSV**, visual-magnitude estimates, sky view, rotator control |
| [TLEscope](https://github.com/aweeri/TLEscope) | Open source | Seamless 2D ground-track/3D view, terminator, line-of-sight coverage |
| [Gpredict](https://oz9aec.dk/gpredict/) / [Orbitron](https://www.stoff.pl/) | Desktop | Multi-satellite modules, Doppler correction, rotator/rig control, printable pass tables |
| [Skyfield](https://rhodesmill.org/skyfield/earth-satellites.html) / [Space-Track](https://www.space-track.org/) / CelesTrak SOCRATES | Reference | Topocentric alt/az/range/range-rate, pass events, sunlit/shadow checks, SATCAT metadata, CDM/decay TIP feeds |
| ISS Detector, Satellite Tracker (Star Walk), Sky Tonight, Heavens-Above app, Find Starlink | Mobile apps | Visible-pass push alarms and countdowns, "add passes to calendar", AR/sky view, red night mode, Starlink-train timings, screenshot editor |
| ASTRA / Gpredict / SatDump / Ground Station / LeoLabs / COMSPOC / Slingshot | Pro tools | GCAT/CDM feeds, manoeuvre detection, reentry processing, SDR decoding, antenna rotator control |

Full survey notes were collected from primary websites, GitHub READMEs, app-store
listings and review roundups; URLs are listed in the table above.

## What Orbital Field already covered before this round

- Textured 3D globe with night lights, eclipse shading, terminator, atmosphere and
  starfield; instanced rendering for the full active catalogue with class-specific
  models; GPU picking with Earth occlusion.
- Inertial orbit track, ground track, footprint, compare orbit, follow/chase camera
  and observer marker.
- 18 CelesTrak groups loaded on demand, server-side cache with stale fallback,
  snapshot/static mode, custom TLE/OMM import.
- SGP4 in Web Workers with lookahead interpolation (`60×`/`600×` smooth motion),
  playback speeds, ±24 h scrub, step buttons, exact datetime seek, data-age and
  extrapolation warnings.
- Search (NORAD-ranked, `/` shortcut, quick picks), filters (class, debris, altitude,
  regime, sun-synchronous, inclination, launch year), watchlist, OMM export, CSV
  exports (visible catalogue, passes, conjunctions), shareable URL state.
- Rendezvous/close-approach scan with hit filtering and sorting, 48 h pass prediction
  with visible-pass optical filtering and polar sky plot, next shadow/sunlight
  transition, observer look angles and sky phase (azimuth, elevation, range,
  horizon status), bilingual UI, keyboard shortcuts, fullscreen, responsive layout.

## Gaps selected for this round

| Gap | Peer evidence | What was added |
|---|---|---|
| Observer place presets | Heavens-Above / Find Starlink location flows | Offline city preset picker (`src/lib/places.ts`) wired into pass and sky views; coordinates still stored locally and editable. |
| Pass planner window + jump | N2YO / Heavens-Above 10-day pass tables | 24 h / 48 h / 7-day window, up to 12 passes, "jump to pass" (pauses clock, seeks to peak, selects and focuses the object), sun elevation at peak. |
| Calendar reminders | Heavens-Above app, ISS Detector per-pass alarms | RFC 5545 `.ics` export with `VALARM` (10 minutes before) for the selected object's passes and for the watchlist's upcoming visible passes (`src/lib/ics.ts`). |
| Watchlist pass schedule + alerts | SatVis notifications, ISS Detector, Find Starlink reminders | Watchlist drawer lists upcoming visible passes in the next 24 h (computed in `passPlanWorker`), with an opt-in browser Notification + in-page alert banner and configurable lead time (5–30 min). |
| Ground-level sky view | SatVis, Satvisor, Heavens-Above live sky view, Sky Tonight | New **Sky now** analysis tab (observer controls, visible-only filter, all-sky dome, elevation-sorted list) and a top-bar **Sky view** overlay that replaces the globe view with the sky dome. Derived from the scene store's live Earth-fixed positions, so no extra propagation. |
| Radio Doppler | N2YO radio blocks, Gpredict, Satvisor Doppler curve | Range rate in the Observer view, persisted radio frequency input, live Doppler shift and shifted frequency, and rise/peak/set Doppler readouts in expanded pass rows (`src/lib/observer.ts`). |
| Launch-family grouping | Stuff in Space "find all objects from this launch" | "Same launch" button on the selected-object panel filters the search to the international designator prefix (e.g. `1998-067`). |
| Red night vision | Heavens-Above Android, Sky Tonight, Star Walk | One-tap red-on-black mode in Tools (`body[data-night]`), CSS-variable palette plus a colour-blend tint over the canvas. |

## Follow-up round: depth, brightness and offline use

| Gap | What was added |
|---|---|
| Visual magnitude / bright-pass planner | `src/lib/magnitude.ts` stores curated Heavens-Above-style standard magnitudes for notable satellites and estimates apparent peak magnitude with a Lambertian phase model; the **Tonight** analysis tab replays the next 24 h of visible passes ranked by magnitude, with a brightness threshold filter, jump-to-pass and `.ics` export. |
| SATCAT metadata | Build-time and workflow-refreshed ingest (`npm run data:enrichment`) of CelesTrak SATCAT plus SatNOGS transmitters into `public/data/`; selected-object records show owner, launch date/site, RCS, ops status and decay, and amateur-radio transmitter presets can fill the Doppler frequency. |
| Sun/Moon in the sky dome | Low-precision Meeus lunar ephemeris (`src/lib/ephemeris.ts`) gives Sun and Moon look angles and Moon illumination; markers appear on the all-sky dome and in the Sky tab summary. |
| Installable / offline use | Web app manifest, PNG icons and a hand-written service worker cache the app shell and latest snapshot data (`src/app/manifest.ts`, `public/sw.js`, `PwaRegister`). |
| Visual refresh | Blue palette replaced by a neutral black / charcoal control-room theme with amber accents; red night mode retained. |

Earlier "left out" entries for visual magnitude and SATCAT metadata above are superseded for a curated, client-only subset; live feeds, push and accounts remain out of scope.

## Gaps assessed and deliberately left out

| Gap | Why not now |
|---|---|
| Visual magnitude / "brightest pass" ranking | CelesTrak OMM has no standard magnitude, size or brightness data. Heuristic estimates can be off by several magnitudes; a curated magnitude table for a handful of objects would cover too little to be worth the UI. |
| SATCAT metadata (owner, country, launch site, mass, mission) | Not in OMM; needs a SATCAT ingest (Space-Track credentials or a build-time CelesTrak SATCAT snapshot). Conflicts with the current no-accounts, snapshot-friendly design and was deferred in the earlier optimisation spec. |
| 2D map mode | Duplicates the existing 3D globe, ground tracks and footprints; large renderer/picking cost for little new capability. |
| Live sky chart with stars/planets | Needs star/planet catalogues and visual clutter; the new sky dome already answers "what is above me". |
| Starlink train finder | Depends on launch batches and brightness (Starlink brightness was reduced); unreliable without maintained brightness and shell data. Same-launch search partially covers it. |
| AR camera overlay | Needs camera permissions, iOS gesture-gated motion sensors and calibration; the sky dome is the no-camera equivalent. |
| Email/SMS alerts and closed-tab push | Requires accounts and push/SMS infrastructure; in-page notifications plus `.ics` calendar reminders cover the client-only case. |
| CDM/decay/manoeuvre feeds, SDR decoding, rotator/rig control, community reports | Require external feeds, hardware or a backend; outside a public-data browser tracker. |
| Launch schedule / astronomy events calendar | External feeds (launch library, eclipses, meteor showers, weather) and scope creep beyond orbital tracking. |

## Verification (this round)

- `npm run typecheck` / `npm run lint`: clean.
- `npm test`: 33 suites / 433 tests passing (previous round: 27 files / 398 tests; new suites: `ephemeris.test.ts`, `magnitude.test.ts`, `enrichment.test.ts`, `enrichment-format.test.ts`, `tonight.test.tsx`, `pwa.test.ts`).
- `npm run build`: succeeds (standalone bundle includes the new pass-plan worker and `features.css`).
- `npm run verify:runtime`: 20,018 indexed / ~19,977 visible objects, no page errors or bad responses.
- `npm run verify:smoke`: frame budget, long-task, 60× and 600× motion budgets all true.
- Browser check: place preset → coordinates, 7-day pass list + expand + ICS download (12 events / 12 alarms), observer Doppler shift, Sky now tab (863 above horizon), sky overlay, watchlist upcoming pass (CSS/Tianhe), night mode toggle.

## UI polish round (December 2026)

The visual review found the interface functionally complete but visually flat:
panels and toolbars had plain single-tone surfaces, controls gave little
hover/press feedback and no motion, secondary text was small and faint, and
empty and first-load states were bare text or a legacy pill. Drawing on
patterns from React Bits, Aceternity UI, Motion Primitives, Cult UI, Animate UI
and libraries.dev, everything was reimplemented locally with zero new npm
dependencies (concepts, not packages).

What was added:

- Glass surfaces with top highlights, amber wash and deeper shadows across
  panels, overlays and toolbars; amber focus rings, selection colour, custom
  scrollbars and clearer typography (`--faint` raised to `#8c8c8c`).
- Active/toggled controls (rail buttons, icon/text buttons, segmented tabs,
  active catalog rows, status pills) get a static conic-gradient border accent
  (animating a registered custom property was dropped after it showed up as a
  55–68 ms long task in `verify:smoke`); analysis tabs get an animated
  underline and expose `aria-pressed`.
- Micro-interactions: delegated click ripple, pointer spotlight with sheen,
  and ±5° 3D tilt on catalog/pass/search/tool rows; single rAF, fine-pointer
  only, skipped under reduced motion.
- An `OrbitalLoader` first-load status card with CSS-only orbital rings and
  scan bar, a rail-brand orbit dot, a slow shell aurora and a live dot on the
  stage hint.
- Top-bar indexed/visible counts animate with an SSR-safe `AnimatedNumber`.
- Search results show a class-colour dot; empty states get a dashed card
  treatment, and controlled components respect `prefers-reduced-motion`.
- Closing search drops the result subscription while keeping the globe filter.
  Each rank retains at most one page of candidates. Search shortcuts leave
  input method composition alone, and clearing search restores input focus.
- Verification on 2026-12-23: 34 test files / 440 tests, typecheck and lint clean;
  `npm run verify:runtime` on the production snapshot build reports no
  console or page errors (20,018 indexed / 19,944 visible, 18 catalogs);
  `npm run verify:smoke` passes all budgets (median 13.3 ms, p95 13.6 ms,
  0 long tasks, smooth 60×/600× motion).

Implementation details, cascade ownership, tuning knobs and constraints are in
[ui-polish.md](ui-polish.md).
