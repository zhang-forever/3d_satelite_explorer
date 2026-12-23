# UI polish layer

Notes for the December 2026 visual polish round: ownership, tuning and
constraints. Everything is local — no new dependencies, libraries or assets.

## Goal & design language
The black/amber mission-control theme stays the reference; this round adds
materials, motion and legibility without changing layout or behaviour.

- **Glass surfaces** — top highlight, faint amber wash and deep shadow
  separate panels, overlays and toolbars from the black stage.
- **Visible control state** — active controls carry a static conic gradient
  border (amber or catalog group colour); toggled buttons/tabs get a tinted
  fill; press/hover feedback uses a spring easing token.
- **Short, purposeful motion** — click ripples, pointer spotlight/sheen and
  ±5° card tilt; ambient motion is limited to the loader, rail-brand orbit
  dot and a slow shell aurora.
- **Legibility** — faint text raised to `--faint: #8c8c8c` (`redesign.css`),
  restrained label tracking, tabular figures, amber focus and selection.

## Reference libraries and what was borrowed
Concepts only; each effect is reimplemented in local CSS, React and DOM code.

| Reference | Borrowed concept | Local implementation |
|---|---|---|
| React Bits | Spotlight cards, tilt, count-up | `useInterfaceEffects` vars; `AnimatedNumber` |
| Aceternity UI | Conic border accents, glass surfaces | Static conic-gradient ring in `premium.css` |
| Motion Primitives | Tab underline, button micro-states, ripple | `.analysis-tabs` underline, `.ui-ripple` |
| Cult UI | Polished empty states and control details | `.empty-state`, search cancel reset, scrollbars |
| Animate UI | Loading/telemetry feedback | `OrbitalLoader` rings and scan bar |
| libraries.dev | Pattern index for selection | Concept review only |

## Architecture
### CSS cascade

`src/app/globals.css` (imported by `src/app/layout.tsx`) is the single entry
point; later partials in `src/app/styles/` override earlier ones:

| # | File | Ownership |
|---|---|---|
| 1 | `base.css` | Reset, variables, app layout |
| 2 | `panels.css` | Panels and navigation chrome |
| 3 | `stage.css` | Stage, overlays, baseline theme and focus ring |
| 4 | `features.css` | Feature styles and red night mode |
| 5 | `redesign.css` | Black/amber theme tokens (including `--faint`) |
| 6 | `premium.css` | Glass surfaces, control states, conic borders, tabs, inputs, focus ring, typography, selection |
| 7 | `motion.css` | Ripple, spotlight/sheen (`::after`), tilt, reduced-motion overrides |
| 8 | `loader.css` | Orbital loader, rail-brand orbit, `.app-shell::before` aurora, `.stage-hint` live dot |
| 9 | `mobile.css` | Touch targets, safe areas, short landscape layouts and reduced compositing |
| 10 | `analysis-detail.css` | Closest-approach RTN table and signed distance bars |
| 11 | `orbit-lab.css` | Analysis dialogs, trajectory plots, controls and legends |

Ownership rules: `premium.css` is decoration only (no layout, sizing or
behaviour changes) and never touches `::after` or hover transforms on cards;
colours derive from theme tokens so red night mode still works. `motion.css`
owns `::after` on panes/rows/overlays and appends `.ui-ripple` spans to
buttons. `loader.css` uses `.app-shell::before` for the aurora, while shell
`::after` belongs to night mode (`features.css`).

### Motion tokens and runtime variables

`premium.css` defines `--premium-ease` (transitions), `--premium-spring`
(press/tab overshoot) and `--premium-hi` (glass highlight). JS writes
`--mx`/`--my` (spotlight, percent) and `--tilt-x`/`--tilt-y` (degrees, ±5°
clamp). Disable an effect by removing its selector or adding
`[data-no-ripple]`; global calming uses the existing
`prefers-reduced-motion` blocks. The conic border ring is static by design:
an earlier `@property --ui-angle` rotation produced 55–68 ms long tasks in
`verify:smoke`; a fixed `0deg` gradient keeps the accent without any
main-thread animation cost.

### `useInterfaceEffects` (delegated, mounted once in `ExplorerShell`)

- **Ripple** — document `pointerdown` finds the nearest `button`; primary
  button only, skipped for disabled buttons and `[data-no-ripple]`. A
  `.ui-ripple` span is positioned at the pointer and removed on
  `animationend` (700 ms timeout fallback). A second click replaces the
  previous ripple on that button. Cleanup restores its inline position.
- **Spotlight** — on fine pointers, a passive `pointermove` stores the latest
  event and schedules one rAF. The coalesced frame resolves `closest()` against
  `.panel, .elements-section, .catalog-item, .tool-row, .search-result,
  .pass-row, .topbar, .timeline`, writes `--mx`/`--my`, and clears the
  previous target's vars.
- **Tilt + sheen** — `.catalog-item, .search-result, .tool-row, .pass-row` also
  get `--tilt-x`/`--tilt-y`; `motion.css` applies
  `perspective(900px) rotateX/rotateY` and a sheen sweep on `::after`.
- **Guards** — the hook follows live changes to reduced motion and pointer
  capabilities. It ignores touch events and skips animation frames over the
  globe canvas. Disabling effects cancels pending frames and removes ripples.

### Other integration points

- `AnimatedNumber` (`ExplorerTopBar.tsx` counts) starts at the final value so
  SSR/first paint never show zero; later changes ease over 500 ms, or jump
  instantly without rAF or under reduced motion.
- `OrbitalLoader` replaces the legacy loading pill when `showInitialLoading`
  is true: `role="status"` + `aria-live="polite"`, visuals `aria-hidden`.
- `ExplorerAnalysis.tsx` tabs expose `aria-pressed`; `ExplorerChrome.tsx`
  search results show a class-colour `.search-result-dot`.

### Performance rationale

One passive delegated listener per event type; pointer moves coalesce into a
single rAF that only writes CSS variables on the current target (no per-frame
allocation, no React state). Animations are CSS-only, `will-change` is limited
to the aurora, and no runtime dependency was added.

## Accessibility
- **Reduced motion** — `premium.css` disables transitions and press
  transforms; `motion.css` hides ripple/spotlight and forces
  `transform: none`; `loader.css` renders a static loader; JS skips effects.
- **Pointer guards & focus** — spotlight/sheen/tilt are desktop-only so touch
  gets no stuck hover state; `:focus-visible` draws a 2 px amber outline plus
  soft halo on buttons, links, inputs, selects, textareas, summaries and
  `[role="button"]`, restoring radii flattened by `stage.css`.
- **Semantics & contrast** — tabs/toggles/legend modes expose `aria-pressed`;
  the loader announces one polite status; faint text is `#8c8c8c`.

## Verification checklist
```bash
npm run typecheck
npm run lint
npm test                 # includes project/tests/motion-effects.test.tsx
npm run build
```

Run `npm run verify:runtime` and `npm run verify:smoke` against the production
snapshot server (default `TARGET_URL` is `http://localhost:3123`). Check browser
errors, object counts, frame times, long tasks and motion at 60× and 600×.

Manual checks: toggled rail button, analysis tab and legend mode show the
conic border with `aria-pressed`; desktop row hover shows spotlight/sheen and
≤5° tilt, cleared on leave; reduced motion removes all motion; keyboard focus
keeps radii; red night mode tints the polish layers.

## Known constraints
- Decorative CSS animations (shell aurora, rail-brand orbit, loader rings,
  stage-hint pulse) still cost paint/composite on very low-end devices; trim
  them first if needed. Active-control conic borders are static (see above).
- Touch input skips ripple, spotlight, sheen and tilt.
- No layout changes: panel sizes and scroll positions match the redesign
  baseline (`.legend-modes button` trades 1 px padding for a 1 px transparent
  border to keep pill width).
- Engines without `color-mix`/conic-gradient support fall back to solid
  amber-tinted active states via `@supports not`. `OrbitalLoader` covers
  initial load; later loads keep inline status indicators.

## File map
| File | Role |
|---|---|
| `src/app/globals.css` | Imports the style partials in cascade order |
| `src/app/styles/premium.css` | Surfaces, control states, conic borders, tabs, focus ring, typography, selection |
| `src/app/styles/motion.css` | Ripple, spotlight/sheen, 3D tilt, reduced motion |
| `src/app/styles/loader.css` | Orbital loader, rail orbit, aurora, stage-hint dot |
| `src/app/styles/redesign.css` | Theme tokens, including `--faint: #8c8c8c` |
| `src/hooks/useInterfaceEffects.ts` | Delegated pointer effects |
| `src/components/AnimatedNumber.tsx` | SSR-safe count-up number |
| `src/components/OrbitalLoader.tsx` | Accessible first-load status overlay |
| `src/components/ExplorerShell.tsx` | Mounts hook and loader |
| `src/components/ExplorerTopBar.tsx` | Animated indexed/visible metrics |
| `src/components/ExplorerAnalysis.tsx` | Analysis tabs with `aria-pressed` |
| `src/components/ExplorerChrome.tsx` | Search result class dots |
| `project/tests/motion-effects.test.tsx` | Hook and count-up tests |
