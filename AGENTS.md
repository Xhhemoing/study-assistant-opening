# AIstudy Repository Guardrails (Project-Specific Only)

Model routing, concurrency limits (<=3 subagents), 2-round blind-review circuit breaker, and `gemini-app` R1/R2 dual-model rules are governed exclusively by `~/.agents/rules/CORE.md`. Do not duplicate or override them here.

## 1. Product Wedge, Surface Cap & Living Docs
- Single target: 18+ Procedural STEM Closed-Book Exams across three seasonal waves — University Calculus/Linear Algebra/CS Systems Finals -> 28 Kaoyan Advanced Math + CS 408 -> Overseas University STEM Finals (`docs/PROJECT_CHARTER.md`).
- Visible web routes cap: <=8 core pages (`/try`, `/login` [+ invite/redeem `/register`], `/opening/{today,agent,courses/[id]/study,review,library/[id],settings}`). Never add parallel UI shells or themes.
- Frozen B-tier (do not edit without explicit Owner L2 approval): `epistemic/{calibration,fsrs-bistable-shadow,bellman-scheduler,prerequisite-dag-*}`, `stage0-simulator`, `cartridge-compiler`, `diagnostic-placement`, `exam-forecast`.
- Living docs: `docs/{PROJECT_CHARTER,STATUS,DECISIONS,RESEARCH_INDEX}.md`, `docs/operations/ci.md`, `docs/operations/launch-0108-0117-runbook.md`, and `docs/research/YYYY-MM-DD-*.md`. Never edit or cite `docs/archive/**`.

## 2. Architecture & Security Boundaries
- Follow `eslint.config.mjs`: `packages/{domain,contracts,ui}` stay pure (no `@aistudy/database`/drivers/`server-only`); `apps/web/src/app/**` calls Application Services only; internal links use `TransitionLink`; all LLM calls go through `apps/worker/src/runtime/model-gateway.ts`.
- Dual-mastery zero-pollution: any assisted/hinted turn (`E0`/`E1`) must take the `noEvidence` short-circuit and never write to independent mastery stability.
- Trust boundaries only: validate HTTP inputs, env vars, external LLM/subprocess outputs, imported files, and untrusted JSONB. Never add defensive fallbacks, synthetic hash/baseline gates, or speculative abstractions for typed internal calls.
- Public repo hygiene: never commit secrets, personal paths, or real user data. Never run `git reset --hard` or force-push; preserve user working-tree edits.

## 3. Git, PR & Ship-or-Freeze Discipline
- Single trunk: `feat/opening-release` on remote `study-assistant-opening`. Legacy `integration/opening` staging trunk and Opus follow-up backlogs are retired.
- PR size cap: Lane 0 `<=5` files / `<=150` LOC (main thread direct fix, 0 subagents); Lane 1 `<=12` files / `<=800` LOC.
- Ship-or-Freeze: if `feat/opening-release` lags production by `>72h` or `>15` merged PRs, freeze all `feat:` merges until deployed.
- Production deploys (`0108–0117` live) with any new `0118+` SQL migrations require explicit Owner L2 approval; monetization & activation codes reuse `0076` with zero new migrations. Never modify merged migrations.

## 4. Fast Verification & Anti-Bloat Rules
- Default `<10s` lock-free inner loop: `npm run check:fast` (changed-file eslint + incremental `--changed --no-heavy` typecheck + `vitest related`).
- High-risk / DB checks: `npm run lint:boundary` + targeted `npx vitest run <file> --project handler` (or `integration`).
- Browser rule: Agents never launch local Playwright/browsers; visual acceptance stays with the user on real devices or CI.
- Anti-test-bloat: new PR test LOC `<=0.6x` new source LOC. Never write `readFileSync` source-text/prompt/doc-wording freezing tests.
- Hygiene rule: never add one-off CLI files to `scripts/` root; keep active worktrees `<=3` and local branches `<=5` (check squash `patch-id`, `.local` SQLite data, and T3 thread bindings before pruning).
