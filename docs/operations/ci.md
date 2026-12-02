# Continuous Integration

## Purpose

Every pull request, every push to `main` or `feat/opening-release`, and every
manual `workflow_dispatch` run must pass platform quality gates before merge or
release sign-off. CI uses isolated service containers and never requires
production secrets. Release evidence must cite the GitHub Actions `quality`
and `opening-worker-flow` job URLs and results for the exact commit SHA being released. Record those results
in the Q03 readiness checklist at
`docs/superpowers/plans/opening-release/08-delivery.md` (section "Q03:
Production image, backup recovery and operational supervision"); do not open a
separate evidence file for the citation itself. A green run on an older SHA, a
green run on `main` alone, or a local contract check does not cover the active
development branch.

## Workflow

File: `.github/workflows/ci.yml`

Triggers:

- `pull_request` on `opened`, `synchronize`, `reopened`, and `ready_for_review`
- `push` to `main` or `feat/opening-release`
- `workflow_dispatch` (manual)

The classifier sends allowlisted documentation-only changes to
`documentation-light-check`, including on draft PRs. A draft PR with code
changes runs `fast-draft-check` on Node 22. It installs npm dependencies,
runs the CI scripts' Python tests, lint, typecheck, and the unit and contract
suites. PDF image tests use a cached lightweight virtualenv with the locked
pypdfium2 and Pillow wheels. This job requires no service containers, Docling
installation, or model downloads.

Both required checks, `lint-typecheck-test-build` (`quality`) and
`real-worker-pdf-browser-flow` (`worker-gate`), report failure on a code draft
even when its fast check succeeds. Mark the PR **Ready for review** to trigger
full CI on the same head. Subsequent code pushes to a ready PR, code pushes to
the tracked branches, and manual runs also run the full suite.

## Gates

| Step | Command | Notes |
|---|---|---|
| Install | `npm ci` | Uses lockfile; cache via setup-node |
| Lint | `npm run lint` | ESLint flat config (`static-unit-contract-spikes`, with CI classifier/gate `unittest` and SenseWeave vendor integrity check) |
| Typecheck | `npm run typecheck` | packages + web + worker (`static-unit-contract-spikes`) |
| Plan/tooling | `node scripts/validate-opening-plan.mjs` and `node --test tests/tooling/*.test.mjs scripts/opening-local-check.test.mjs scripts/check-new-fixed-colors.test.mjs` | Runs in dedicated `static-tooling` without service containers (migration reservation conflicts, workflow/release contracts, and local readiness behavior) |
| Contract/pipeline | `npm test -- --project contract --project notion-pipeline` | Runs in `static-unit-contract-spikes` without service containers |
| Unit shards | `npm test -- --project unit --shard=1/4..4/4` | Four explicit unit shard jobs (`unit-shard-1`..`unit-shard-4`) with cached parser venv for PDF renderer units |
| Technology spikes | `npm test -- --project '@aistudy/spike-*'` | Spike projects run separately in `browser-spikes`; integration/handler suites are not repeated |
| Parser pytest | `"$PARSER_PYTHON" -m pytest services/parser/tests -q` | Runs in `integration-parser` in parallel with DB integration shards |
| Integration shards | `node scripts/ci/run-integration-shard.mjs 1/8..8/8` + `npm run test:integration` | Eight explicit LPT-balanced DB/Redis/storage integration shard jobs (`integration-shard-1`..`integration-shard-8`), each required individually by `quality` |
| Route handlers | `npm run test:handler` | Runs in `handler-tests` against isolated PostgreSQL/Redis/MinIO services without `postgres-e2e` or Playwright Chromium |
| Browser E2E | `npm run test:browser -- --shard=1/2..2/2` | Two explicit Playwright Chromium shards (`browser-spikes` for `--shard=1/2` after spikes, `browser-spikes-2` for `--shard=2/2`), each with a real production web server and isolated `postgres-e2e` |
| Build | `npm run build` | worker typecheck + Next production build; PRs cache `apps/web/.next/cache`, release branch pushes build clean from scratch |

Full CI runs exactly 20 concurrent worker jobs (`19` required by `quality` plus `opening-worker-flow` required by `worker-gate`) so every job starts simultaneously within GitHub Actions' 20-runner concurrency tier without runner queueing. Both jobs must succeed for the final PR head: `lint-typecheck-test-build`
(`quality`, the gates above) and `real-worker-pdf-browser-flow`
(`worker-gate`, which requires `opening-worker-flow` for real PDF processing and persisted learning across Web/worker restarts).
After merge, the release branch's new SHA receives its own push CI; deployment
uses that result rather than the previous PR head's result.

The isolated CI job sets `HERMES_HEAVY_ENABLED=0` to bypass local host locks and
CPU/IO scheduling controls. Vitest uses at most four workers in CI; integration
and handler files remain serial because they share database fixtures. Local
checks retain one Vitest worker and the shared-host protections by default.

All jobs run on `ubuntu-24.04` rather than `ubuntu-latest`. Since 2026-11 the
latest label resolves to Ubuntu 26.04, where Playwright 1.53.2 cannot install
Chromium (`playwright install chromium --with-deps` fails) and the image's newer
`pg_dump` writes `SET transaction_timeout = 0;`, which `pg_restore` into the PG16
service rejects (`opening-measurement-recovery`). Move off the pin only together
with a Playwright upgrade, a PG16-compatible dump client, and a green CI run on
the new image. The parser-venv cache key does not include the runner image, so
when unpinning, bump its prefix to `parser-venv-v2` (or put the image into the key:
`ImageOS`/`ImageVersion` are runner environment variables, not `env` context values,
so first write them to a step output, e.g. `echo "image=$ImageOS-$ImageVersion" >> "$GITHUB_OUTPUT"`,
and use that output in the key); otherwise a venv built on the old image is restored on the new one.

The parser virtualenv cache (`parser-venv-v1-…`, keyed by the lockfile and the
install script) is the only Python dependency cache. `setup-python` no longer uses
`cache: pip`: when the venv cache hits, nothing creates `~/.cache/pip`, and the
pip cache post step then fails whenever its own entry is missing. A venv cache
miss reinstalls from the lockfile.

Playwright browsers and parser model files are cached using the lockfile and
model manifest as cache keys. Install and model preparation/check commands still
run on cache hits. A failed job uploads any available `test-results` and
`playwright-report` files for seven days.

## Service containers

| Service | Image | Host port |
|---|---|---:|
| PostgreSQL | `pgvector/pgvector:0.8.7-pg16` | 5432 |
| PostgreSQL (E2E) | `pgvector/pgvector:0.8.7-pg16` | 5433 |
| Redis | `redis:7-alpine` | 6379 |
| MinIO | `bitnamilegacy/minio:2025.4.22-debian-12-r2` | 9000 |

MinIO image note (2026-09-21): the workflow previously referenced
`bitnami/minio:2025.4.22`, but Bitnami moved pre-2025-08 images to the
`bitnamilegacy` namespace (the `bitnami/minio` repository now has no pullable
tags), and `minio/minio` left Docker Hub entirely. Re-checked 2026-09-22 via
the Docker Hub API: `bitnami/minio` has zero pullable tags (the old tag is
HTTP 404), while `bitnamilegacy/minio:2025.4.22-debian-12-r2` is active for
linux/amd64 and linux/arm64. Its image config starts through
`/opt/bitnami/scripts/minio/entrypoint.sh` and
`/opt/bitnami/scripts/minio/run.sh`, so a GitHub Actions service container can
use the image without overriding CMD. Re-verify pullability whenever CI images
change. Local Compose pins the same MinIO release as
`quay.io/minio/minio:RELEASE.2025-04-22T22-12-26Z`; its manifest v2 was present
on 2026-09-22 (digest `sha256:3f97c5651cb6662b880c787a232b6b34fec8d8922e08d6617b25d241a21164bb`).
Registry manifest existence is not a pulled container or a passing health check.

CI and Compose use the second PostgreSQL service at port 5433 for browser E2E
isolation. Without Compose, Playwright defaults to the local `aistudy_e2e`
database on port 5432. The reset script rejects every database name that does
not end in `_e2e`.

CI environment variables match `.env.example` defaults for local fixtures only.
They are not production credentials.

## Local verification

### Daily development

Run the closest relevant test and the owning package's typecheck. For example,
for web editor draft changes (replace these targets for other modules):

```pwsh
$ErrorActionPreference = 'Stop'
npx vitest run --project unit apps/web/src/features/editor/local-draft.test.ts
npm run typecheck -w @aistudy/web
```

Run lint on changed files when relevant. Documentation-only edits need content
and diff review, not the full suite or build. Do not repeat passing checks
without a new change, failure, or unresolved concern. Unit checks require no
service containers. Select the integration or handler project and relevant
file only when the changed behavior needs those services.

Use `npm run verify:ci` only for CI workflow/heavy-runner changes or CI debugging;
it checks structure contracts and does not replace execution. Ordinary
implementation, commits, and PR preparation do not require a duplicate full
local run. Merge and release still depend on the existing remote CI gates.
Browser acceptance belongs to the user; agents do not run or delegate browser
checks without explicit authorization. Unperformed browser acceptance does not
block further development and must not be reported as passed.

### Full local checks, only when explicitly requested

Prerequisites:

- Node.js 20 or newer and dependencies installed from the lockfile.
- Docker with isolated test PostgreSQL, Redis, and MinIO running via
  `npm run compose:up`; integration/handler tests require `OPENING_TEST_DB=1` and
  the explicit loopback `aistudy_opening_test` URL described below.
- Preserve an existing `.env`; copy `.env.example` only when it is absent.

Run the non-browser checks serially, selecting each test project once:

```pwsh
$ErrorActionPreference = 'Stop'
npm run lint
npm run typecheck
npm test -- --project unit --project contract --project notion-pipeline
npm test -- --project '@aistudy/spike-*'
npm run test:integration
npm run test:handler
npm run build
```

The separate user-run `npm run test:browser:smoke` checks the WP0.8 fresh-account
journey against an already running full stack. It requires `E2E_BASE_URL` and
the intended full merged `AISTUDY_COMMIT`; it does not start services, reset data,
seed an owner, or mock business APIs. The new spec is excluded from the two
existing isolated configurations, whose existing checks remain unchanged.
See the [five-step manual checklist](../quality/2026-10-06-opening-browser-acceptance-checklist.md#wp08-新账户五步冒烟2026-10-25待用户运行).
Its browser execution and screenshots remain pending until the user runs it.

Local browser E2E is performed by the user with `npm run test:browser` and needs
Playwright Chromium plus an isolated E2E database whose name ends in `_e2e`.
The existing CI browser step remains required. Neither a scoped check nor a
full local run replaces the remote CI result for the current commit.

npm scripts call `node scripts/run-heavy.mjs`. On POSIX it delegates to
`run-heavy.sh`, which uses `flock`, `nice`, `ionice`, and `taskset` only when each
tool is available. In minimal containers, unavailable host scheduling controls
produce one warning and the requested command still runs with its exit code
preserved, but without cross-process serialization. On Windows, or with
`HERMES_HEAVY_LOCK_IMPL=node`, the wrapper uses a portable Node directory lock
instead and needs no Bash. The Node lock and `flock` do not exclude each other, so
callers on one host serialize only when they use the same implementation and the
same `HERMES_HEAVY_LOCK` path; do not mix them on a POSIX host. With either lock,
waiting longer than `HERMES_HEAVY_LOCK_TIMEOUT` seconds (default 120) exits with
code 75. The Node lock holder also waits, within that same timeout, until available
memory reaches `HERMES_HEAVY_MIN_FREE_MB` (default 1024; `0` disables) and
otherwise exits with code 75 before starting the command. Negative or non-numeric
values for either setting exit with code 64. Set
`HERMES_HEAVY_ENABLED=0` only when the caller has an isolated environment and does
not need those host controls.

### Authoritative merge gate

The GitHub Actions `quality` job is authoritative because it installs from the
lockfile, starts isolated services, installs Chromium, and executes every gate
from a clean checkout. A dirty local working tree, `npm run verify:ci`, or a
passing unit-only run is not release evidence. An actual GitHub Actions run
cannot be forged locally: this repository has no `act` runner, no Docker CLI,
and no workflow that fabricates check-run URLs or conclusions. Until the
changed workflow is pushed and GitHub records the `quality` job for that exact
SHA, the remote CI gate is not done.

## Failure policy

- PR checks are required before merge.
- Failing logs must not print secrets (env contract + health responses already
  strip credentials).
- Cache must not hide missing dependencies: always `npm ci` from lockfile.

## Opening release evidence index

Machine index for the opening-release candidate tip (RP7). Cite the tip SHA plus
the quality Actions URL; do not treat index presence as packaging verified or
prod cutover.

- JSON: [`docs/archive/superpowers/evidence/2026-10-10-opening-release/release-evidence-index.json`](../archive/superpowers/evidence/2026-10-10-opening-release/release-evidence-index.json)
- Companion MD: [`docs/archive/superpowers/evidence/2026-10-10-opening-release/release-evidence-index.md`](../archive/superpowers/evidence/2026-10-10-opening-release/release-evidence-index.md)

Rows whose commit SHA differs from the index tip are marked `stale` and need
re-run on tip. Q03 ledger status is independent of this index.

Evidence of completed slices now lives under `docs/archive/superpowers/evidence/`
and is read-only apart from privacy redaction; plan lines that point there record
where that evidence ended up. Ordinary development does not create evidence files:
only when a plan explicitly requires merge- or release-stage evidence does it go to
the `docs/superpowers/evidence/<date>…/` path that plan names. The CI classifier
protects both trees, so changes in either take the full CI path.

## Opening parser and isolated test bootstrap

Handler and integration projects validate `OPENING_TEST_DB=1` and the explicit
loopback `aistudy_opening_test` URL, then await the existing migration runner in
`globalSetup`. A single test file receives the same schema initialization as the
full suite. Keep these projects serial while fixtures truncate shared tables.

Parser environment setup and supported text extraction are documented in
[`services/parser/README.md`](../../services/parser/README.md). CI must prepare the
pinned Python dependencies and required model resources before running real
parser tests. Runtime document conversion remains offline; preparing the model
cache is a separate setup operation.

The [2026-09-27 execution record](../archive/superpowers/evidence/2026-09-27-opening-hardening/verification-entry.md)
contains the observed failure, minimal changes, local verification and outstanding
checks for OP-01–OP-03 (B02/F03/Q01/RP5/Q03). It is not a replacement for the
merged-commit GitHub Actions result or the original task ledger.
