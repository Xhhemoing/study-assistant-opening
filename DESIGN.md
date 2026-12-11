---
modality: operate
secondary_modality: ai-agentic
runtime: web-modern
chroma: restrained
icon_source: lucide
token_entry: packages/ui/src/motion-tokens.ts
epistemic_ink: strict
banned_hex: [#6366f1, #7c3aed, #8b5cf6, #a855f7, #ec4899, #d946ef, #00ff00]
---

# AIstudy Visual & Interaction Contract (V11 · Kyoto Warm Xuan)

> Executable design contract enforced by `craft-lint.mjs` (v3.1) and `t3-gate:visual_gate` (CDP + 6-frame contact filmstrip). Product scope remains locked to `docs/PROJECT_CHARTER.md` (18+ Kaoyan Advanced Math + CS 408).

## 1. Single Paper World (Zero Parallel Themes)
- **Three-Step Xuan Luminance**: Base `#F6F3EB` → Float `#FAF9F5` → Recessed Well `#EDE9DF`. Separate regions by luminance and hairline rules instead of nested SaaS bordered cards (`max bordered nesting <= 2`).
- **Optical & Type Discipline**: Reading column locked to `64ch` (`max-w-[64ch]`); headings use crisp serif (`>=17px`, never `<15px` CJK serif, zero faux CJK italic); all problem numbers, steps, timers, and scrubbable values enforce `tabular-nums`.

## 2. Three-Ink Four-Channel Ownership (`epistemic_ink: strict`)
Every epistemic block binds four orthogonal channels (color + border style + natural Chinese label + `data-ink-owner` / `data-epistemic-tier`) so ownership remains 100% legible in grayscale:
- `user` / `draft-blind`: Personal dark ink `#181A19` (`>=14:1`) + `2px solid` left rule (`盲转录原稿`).
- `ai` / `zero-weight-hint`: Assisted light ink `#5B605D` (`>=5.4:1`) + `2px dashed` left rule (`受助分步提示 · 本轮不计入独立掌握`). **Hard UI invariant**: `owner="ai"` never renders a bamboo-green seal.
- `verified` / `verified-hollow | verified-solid`: Bamboo green `#2D6A4F` square seal (`160ms` stamp curve). Assisted turns cap at `verified-hollow`; only unassisted verification or 48h blind retest promotes to `verified-solid`.

## 3. Compositor Physics & Reading-Anchor Conservation
- **Compositor-Only Motion**: Animate only `transform` and `opacity` (never `transition-all` or `width/height/margin/left/top`). Use `SHOJI_SPRING_EASING` (`240ms` enter / `160ms` exit / `40ms` repeat collapse within `3s`) and `prefers-reduced-motion` instant fallback.
- **Zero-Reflow Rail**: Panels stay mounted with `data-state` + `inert` for `C¹` mid-flight reversal. Desktop opening shifts the fixed-`64ch` main column via `transform` (`|Δtop| <= 2px`, `Range` line-box delta `= 0`); `390×844` adapts to a `max-h-[62dvh]` bottom drawer with `0px` horizontal overflow and `>=44px` touch targets.
- **Zero-Re-Render Direct Manipulation & Tactile Precision**: `<ScrubbableVar>` enforces `Touch Slop` (`6px` touch / `3px` mouse), `touch-action: pan-y` axis disambiguation (`|dx| >= |dy| * 1.2`), `pointercancel`/`Escape` rollback (never commit interrupted drags), `Shift` `3x` fine step, and `navigator.vibrate?.(4)` step ticks via `createRafSignal`.
- **Focus, Scroll & Optical Truth**: `<ShojiRail>` restores trigger focus on close (`preventScroll: true`), isolates scroll (`overflow-anchor: auto` on main, `overscroll-behavior-y: contain` on rail), supports mobile drag-dismiss Hysteresis (`dy > 80px` or `vy > 0.4px/ms`) + Rubber Banding, grounds surfaces with Contact+Ambient shadow + `1px` Beveled Edge, gates hovers to `@media (hover: hover) and (pointer: fine)`, and uses `36ms` Hitstop + high-contrast solid vs. hollow badges for Trust Calibration.
- **Study Surface Hard Bans**: Never add `Glitch`, `Chromatic Aberration`, `Cursor/Particle Trail`, `Neumorphism`, `Aurora/Mesh Gradient`, `Typewriter` prose delay, `Infinite Scroll`, or `Text Marquee`.

## 4. Surface Cap & Four-Role Separation
- **Core Visible Routes (`<=8`)**: `/try`, `/login`, `/opening/{today,agent,courses/[id]/study,review,library/[id],settings}`. Never add parallel UI shells or extra user routes.
- **Anti-Collapse Separation**: `DESIGN.md` locks machine-checkable rules → `packages/ui` builds pure zero-fetch primitives → `apps/web` wires business state under `baseline_guard` → `t3-gate:visual_gate` blind-audits 6-frame filmstrips (`<=2` rounds).
