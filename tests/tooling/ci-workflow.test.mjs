import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { load } from "js-yaml";

const root = fileURLToPath(new URL("../../", import.meta.url));
const workflow = readFileSync(`${root}.github/workflows/ci.yml`, "utf8").replaceAll("\r\n", "\n");
const docs = readFileSync(`${root}docs/operations/ci.md`, "utf8").replaceAll("\r\n", "\n");
const parsedJobs = load(workflow).jobs;

function pushBranches(yaml) {
  const block = yaml.match(/^on:\n([\s\S]*?)\n\nconcurrency:/m)?.[1] ?? "";
  const push = block.match(/push:\n([\s\S]*?)(?=\n[ ]{2}[a-z_]+:|$)/)?.[1] ?? "";
  return [...push.matchAll(/^\s+-\s+(\S+)/gm)].map((match) => match[1]);
}

test("push triggers main and the active release branch, plus manual dispatch", () => {
  const branches = pushBranches(workflow);
  assert.deepEqual(branches, ["main", "feat/opening-release"]);
  assert.match(workflow, /^[ ]{2}workflow_dispatch:/m);
  assert.match(workflow, /^[ ]{2}pull_request:/m);
});

test("quality job keeps every platform gate and the verified MinIO image", () => {
  assert.match(workflow, /jobs:\n[ ]{2}quality:/);
  assert.match(workflow, /name:\s*lint-typecheck-test-build/);
  for (const command of [
    "npm ci",
    "npm run lint",
    "npm run typecheck",
    "node scripts/validate-opening-plan.mjs",
    "node --test tests/tooling/*.test.mjs scripts/opening-local-check.test.mjs",
    "npm test -- --project contract",
    "npm test -- --project unit --shard=1/4",
    "npm test -- --project unit --shard=2/4",
    "npm test -- --project unit --shard=3/4",
    "npm test -- --project unit --shard=4/4",
    "node scripts/ci/run-integration-shard.mjs --parser-only 1/1",
    "node scripts/ci/run-integration-shard.mjs --exclude-parser 1/4",
    "node scripts/ci/run-integration-shard.mjs --exclude-parser 2/4",
    "node scripts/ci/run-integration-shard.mjs --exclude-parser 3/4",
    "node scripts/ci/run-integration-shard.mjs --exclude-parser 4/4",
    "npm run test:integration",
    "npm run test:handler",
    "npm run test:browser -- --shard=1/2 --reporter=list,html,json",
    "npm run test:browser -- --shard=2/2 --reporter=list,html,json",
    "npm run build",
  ]) {
    assert.ok(workflow.includes(command), command);
  }
  assert.match(workflow, /image:\s*bitnamilegacy\/minio:2025\.4\.22-debian-12-r2/);
  assert.doesNotMatch(workflow, /image:\s*bitnami\/minio:/);
  assert.match(workflow, /OPENING_TEST_DB:\s*"1"/);
  assert.match(workflow, /5433:5432/);
});

test("operations doc binds release evidence to the exact SHA and says GitHub runs are not local", () => {
  assert.match(docs, /feat\/opening-release/);
  assert.match(docs, /workflow_dispatch/);
  assert.match(docs, /08-delivery\.md/);
  assert.match(docs, /Q03/);
  assert.match(docs, /exact commit SHA/);
  assert.match(docs, /bitnamilegacy\/minio:2025\.4\.22-debian-12-r2/);
  assert.match(docs, /quay\.io\/minio\/minio:RELEASE\.2025-04-22T22-12-26Z/);
  assert.match(docs, /cannot be forged locally|cannot be reproduced locally|not locally forged/i);
  assert.match(docs, /GitHub Actions `quality` job is authoritative/);
});

test("static-unit, static-tooling, unit shards, and sharded DB integration jobs isolate responsibilities cleanly", () => {
  const staticBlock = workflow.match(/^[ ]{2}static-unit:\n[\s\S]*?(?=^[ ]{2}[a-z][\w-]*:|$(?![\s\S]))/m)?.[0];
  const toolingBlock = workflow.match(/^[ ]{2}static-tooling:\n[\s\S]*?(?=^[ ]{2}[a-z][\w-]*:|$(?![\s\S]))/m)?.[0];
  assert.ok(staticBlock, "static-unit job must exist");
  assert.ok(toolingBlock, "static-tooling job must exist");
  assert.equal(parsedJobs["static-unit"].name, "static-unit-contract-spikes");
  assert.equal(parsedJobs["static-tooling"].name, "static-tooling");
  assert.equal(parsedJobs["static-unit"].strategy, undefined, "static-unit must be an explicit job, not a matrix");
  assert.equal(parsedJobs["static-tooling"].strategy, undefined, "static-tooling must be an explicit job, not a matrix");
  assert.equal(parsedJobs["static-unit"].services, undefined, "static-unit runs without service containers");
  assert.equal(parsedJobs["static-tooling"].services, undefined, "static-tooling runs without service containers");
  assert.deepEqual(parsedJobs["static-unit"].env, parsedJobs["handler-tests"].env,
    "static-unit inherits the shared test env regardless of anchor location");
  assert.deepEqual(parsedJobs["static-tooling"].env, parsedJobs["handler-tests"].env,
    "static-tooling inherits the shared test env regardless of anchor location");
  assert.deepEqual(parsedJobs["static-unit"].env, parsedJobs["browser-spikes"].env,
    "browser-spikes inherits the shared test env regardless of anchor location");
  assert.deepEqual(parsedJobs["static-unit"].env, parsedJobs["browser-spikes-2"].env,
    "browser-spikes-2 inherits the shared test env regardless of anchor location");
  const toolingCommand = "node --test tests/tooling/*.test.mjs scripts/opening-local-check.test.mjs scripts/check-new-fixed-colors.test.mjs";
  assert.ok(toolingBlock.includes("node scripts/validate-opening-plan.mjs"), "static-tooling must validate opening plan");
  assert.ok(toolingBlock.includes(toolingCommand), "static-tooling must run tooling tests");
  assert.ok(!staticBlock.includes("validate-opening-plan.mjs"), "static-unit must not repeat opening plan validation");
  assert.ok(!staticBlock.includes("tests/tooling/*.test.mjs"), "static-unit must not repeat tooling tests");
  assert.equal(workflow.split("validate-opening-plan.mjs").length - 1, 1, "plan validation executes once");
  assert.equal(workflow.split("tests/tooling/*.test.mjs").length - 1, 1, "tooling suite executes once");

  const unitShardIds = ["unit-shard-1", "unit-shard-2", "unit-shard-3", "unit-shard-4"];
  for (const [index, shardId] of unitShardIds.entries()) {
    const unitBlock = workflow.match(new RegExp(`^[ ]{2}${shardId}:\\n[\\s\\S]*?(?=^[ ]{2}[a-z][\\w-]*:|$(?![\\s\\S]))`, "m"))?.[0];
    assert.ok(unitBlock, `${shardId} job must exist`);
    assert.equal(parsedJobs[shardId].strategy, undefined, `${shardId} must be an explicit job, not a matrix`);
    assert.equal(parsedJobs[shardId].services, undefined, `${shardId} runs without service containers`);
    assert.deepEqual(parsedJobs[shardId].env, parsedJobs["handler-tests"].env,
      `${shardId} inherits the shared test env regardless of anchor location`);
    const requiredUnitSteps = [
      "      - *setup-parser-python",
      "      - *cache-parser-venv",
      "      - *install-parser",
      `        run: npm test -- --project unit --shard=${index + 1}/4`,
    ];
    let previous = -1;
    for (const step of requiredUnitSteps) {
      const pos = unitBlock.indexOf(step);
      assert.ok(pos > previous, `${shardId} must run ${step.trim()} in order`);
      previous = pos;
    }
    assert.doesNotMatch(unitBlock, /\*(?:cache-parser-models|prepare-parser-models)/);
  }

  const parser = workflow.match(/^[ ]{2}integration-parser:\n[\s\S]*?(?=^[ ]{2}[a-z][\w-]*:|$(?![\s\S]))/m)?.[0];
  assert.ok(parser, "integration-parser job must exist");
  assert.equal(parsedJobs["integration-parser"].services, undefined, "parser pytest runs without service containers");
  for (const variable of ["PARSER_PYTHON", "PARSER_CWD", "HF_HOME", "HF_HUB_OFFLINE"]) {
    assert.equal(parsedJobs["integration-parser"].env[variable], parsedJobs["unit-shard-1"].env[variable],
      `${variable} is shared by the real parser and PDF renderer units`);
  }
  let previous = -1;
  for (const step of [
    "      - &setup-parser-python",
    "      - &cache-parser-venv",
    "      - &install-parser",
    '          "$PARSER_PYTHON" -m pytest services/parser/tests -q',
  ]) {
    const pos = parser.indexOf(step);
    assert.ok(pos > previous, `integration-parser must run ${step.trim()} in order`);
    previous = pos;
  }

  const doclingBlock = workflow.match(/^[ ]{2}integration-docling:\n[\s\S]*?(?=^[ ]{2}[a-z][\w-]*:|$(?![\s\S]))/m)?.[0];
  assert.ok(doclingBlock, "integration-docling job must exist");
  assert.equal(parsedJobs["integration-docling"].strategy, undefined, "integration-docling must be an explicit job, not a matrix");
  previous = -1;
  for (const step of [
    "      - *setup-parser-python",
    "      - *cache-parser-venv",
    "      - *install-parser",
    "      - *cache-parser-models",
    "      - *prepare-parser-models",
    "          shard_output=$(node scripts/ci/run-integration-shard.mjs --parser-only 1/1)",
    '          npm run test:integration -- "${shard_files[@]}"',
  ]) {
    const pos = doclingBlock.indexOf(step);
    assert.ok(pos > previous, `integration-docling must run ${step.trim()} in order`);
    previous = pos;
  }

  const integrationShardIds = [
    "integration-shard-1",
    "integration-shard-2",
    "integration-shard-3",
    "integration-shard-4",
  ];
  for (const [index, shardId] of integrationShardIds.entries()) {
    const shardBlock = workflow.match(new RegExp(`^[ ]{2}${shardId}:\\n[\\s\\S]*?(?=^[ ]{2}[a-z][\\w-]*:|$(?![\\s\\S]))`, "m"))?.[0];
    assert.ok(shardBlock, `${shardId} job must exist`);
    assert.equal(parsedJobs[shardId].strategy, undefined, `${shardId} must be an explicit job, not a matrix`);
    assert.doesNotMatch(shardBlock, /\*(?:setup-parser-python|cache-parser-venv|install-parser|cache-parser-models|prepare-parser-models)/,
      `${shardId} must stay Python/Docling-free`);
    previous = -1;
    for (const step of [
      `          shard_output=$(node scripts/ci/run-integration-shard.mjs --exclude-parser ${index + 1}/4)`,
      '          npm run test:integration -- "${shard_files[@]}"',
    ]) {
      const pos = shardBlock.indexOf(step);
      assert.ok(pos > previous, `${shardId} must run ${step.trim()} in order`);
      previous = pos;
    }
  }
});

test("handler-tests isolates route handlers and browser-spikes / browser-spikes-2 shard browser tests cleanly", () => {
  assert.equal(parsedJobs["handler-browser-spikes"], undefined, "legacy combined handler-browser-spikes job must be removed");
  const handler = workflow.match(/^[ ]{2}handler-tests:\n[\s\S]*?(?=^[ ]{2}[a-z][\w-]*:|$(?![\s\S]))/m)?.[0];
  const browser = workflow.match(/^[ ]{2}browser-spikes:\n[\s\S]*?(?=^[ ]{2}[a-z][\w-]*:|$(?![\s\S]))/m)?.[0];
  const browser2 = workflow.match(/^[ ]{2}browser-spikes-2:\n[\s\S]*?(?=^[ ]{2}[a-z][\w-]*:|$(?![\s\S]))/m)?.[0];
  const staticUnit = workflow.match(/^[ ]{2}static-unit:\n[\s\S]*?(?=^[ ]{2}[a-z][\w-]*:|$(?![\s\S]))/m)?.[0];
  const staticTooling = workflow.match(/^[ ]{2}static-tooling:\n[\s\S]*?(?=^[ ]{2}[a-z][\w-]*:|$(?![\s\S]))/m)?.[0];
  assert.ok(handler, "handler-tests job must exist");
  assert.ok(browser, "browser-spikes job must exist");
  assert.ok(browser2, "browser-spikes-2 job must exist");
  assert.ok(staticUnit, "static-unit job must exist");
  assert.ok(staticTooling, "static-tooling job must exist");
  assert.equal(parsedJobs["handler-tests"].name, "handler-tests");
  assert.equal(parsedJobs["browser-spikes"].name, "browser-spikes");
  assert.equal(parsedJobs["browser-spikes-2"].name, "browser-spikes-2");
  assert.equal(parsedJobs["browser-spikes"].strategy, undefined, "browser-spikes must be an explicit job, not a matrix");
  assert.equal(parsedJobs["browser-spikes-2"].strategy, undefined, "browser-spikes-2 must be an explicit job, not a matrix");
  assert.equal(parsedJobs["handler-tests"].services["postgres-e2e"], undefined, "handler-tests must not start postgres-e2e");
  assert.doesNotMatch(handler, /\b5433:5432\b/, "handler-tests must not bind the E2E DB port");
  assert.doesNotMatch(handler, /ms-playwright|install-playwright\.sh/, "handler-tests must not cache or install Playwright");
  const handlerCommand = "run: npm run test:handler -- --reporter=default --reporter=json --reporter=github-actions --outputFile.json=test-reports/handler.json";
  assert.equal(workflow.split("npm run test:handler").length - 1, 1, "handler suite must execute in exactly one job");
  assert.ok(handler.includes(handlerCommand), "handler-tests must run test:handler");
  assert.ok(!browser.includes("npm run test:handler"), "browser-spikes must not repeat test:handler");
  assert.ok(!browser2.includes("npm run test:handler"), "browser-spikes-2 must not repeat test:handler");
  assert.match(handler, /name: ci-failure-handler-tests-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}/);
  assert.match(browser, /name: browser-acceptance-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}/);
  assert.match(browser, /name: ci-failure-browser-spikes-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}/);
  assert.match(browser2, /name: browser-acceptance-shard-2-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}/);
  assert.match(browser2, /name: ci-failure-browser-spikes-2-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}/);
  const spike = "run: npm test -- --project '@aistudy/spike-*'";
  assert.equal(workflow.split(spike).length - 1, 0, "retired spikes must not run in CI");
  const installIndex = browser.indexOf("run: bash scripts/ci/install-playwright.sh");
  const installIndex2 = browser2.indexOf("run: bash scripts/ci/install-playwright.sh");
  const installSteps = ["browser-spikes", "browser-spikes-2", "opening-worker-flow"].map(name =>
    parsedJobs[name].steps.find(step => step.name === "Install Playwright Chromium"));
  assert.deepEqual(installSteps[0], installSteps[1], "both browser shards share the same installer and time budget");
  assert.deepEqual(installSteps[0], installSteps[2], "all browser jobs share the same installer and time budget");
  assert.equal(installSteps[0]["timeout-minutes"], 10);
  assert.equal(installSteps[0].if, undefined, "browser cache hit must not skip system dependencies");
  assert.equal(installSteps[0]["continue-on-error"], undefined);
  const staticSteps = parsedJobs["static-unit"].steps;
  const npmIndex = staticSteps.findIndex(step => step.run === "npm ci");
  const fixturesIndex = staticSteps.findIndex(step => step.run?.includes("unittest discover -s scripts/ci"));
  assert.ok(npmIndex >= 0 && fixturesIndex > npmIndex, "installer fixtures need the pinned Playwright before execution");
  const browserIndex = browser.indexOf("run: npm run test:browser -- --shard=1/2 --reporter=list,html,json");
  const browser2Index = browser2.indexOf("run: npm run test:browser -- --shard=2/2 --reporter=list,html,json");
  assert.ok(installIndex >= 0 && installIndex < browserIndex,
    "browser-spikes must install Chromium before browser shard 1/2");
  assert.ok(installIndex2 >= 0 && installIndex2 < browser2Index,
    "browser-spikes-2 must install Chromium before browser shard 2/2");
  const browserShardMatches = [...workflow.matchAll(/npm run test:browser -- --shard=(\d+\/\d+)/g)].map(m => m[1]);
  assert.deepEqual(browserShardMatches, ["1/2", "2/2"], "browser shards must cover 1/2 and 2/2 with zero duplicates or gaps");
});

test("parser is installed and seeded before integration runs with explicit Linux paths", () => {
  assert.match(workflow, /uses: actions\/setup-python@v5[\s\S]*?python-version: "3\.13"/);
  assert.match(workflow, /PARSER_PYTHON:.*\.local\/docling-venv\/bin\/python/);
  assert.match(workflow, /PARSER_CWD:.*services\/parser/);
  assert.match(workflow, /HF_HOME:.*\.local\/hf-home/);
  assert.match(workflow, /HF_HUB_OFFLINE: "1"/);
  const install = workflow.indexOf("services/parser/requirements-lock.txt");
  const seed = workflow.indexOf("opening_parser.prepare_models");
  const check = workflow.indexOf("opening_parser --check");
  const parserTests = workflow.indexOf("-m pytest services/parser/tests");
  const integration = workflow.indexOf("npm run test:integration");
  assert.ok(install > 0 && install < seed && seed < check && check < parserTests && parserTests < integration);
});

// Job ids: any GitHub-valid id (letter or "_" first), optionally quoted. The jobs
// section ends at the next top-level key, so later top-level keys are not jobs.
const JOB_KEY = String.raw`^[ ]{2}["']?([A-Za-z_][\w-]*)["']?:[ \t]*(?:#.*)?\n`;
function jobBlocks(yaml) {
  const start = yaml.search(/^jobs:[ \t]*(?:#.*)?\n/m);
  if (start < 0) return [];
  const rest = yaml.slice(start).replace(/^jobs:[^\n]*\n/, "");
  const end = rest.search(/^[^\s#][^\n]*:/m);
  const body = end < 0 ? rest : rest.slice(0, end);
  // Fail closed: a job-level line the parser cannot read as a job key (an anchored
  // `lint: &x`, a flow `lint: {...}`, a stray shallow line) would otherwise be folded
  // into the previous job and escape every per-job check. Block scalar content is
  // always indented deeper than its key, so it never sits at indent 1-3.
  const jobKeyLine = new RegExp(JOB_KEY);
  for (const line of body.split("\n")) {
    // Whitespace-only lines (spaces then a tab) are blank in YAML, not job keys.
    if (/^[ ]{1,3}[^\s#]/.test(line)) {
      assert.match(`${line}\n`, jobKeyLine, `jobs section line is not a plain job key: ${line.trim()}`);
    }
  }
  return [...body.matchAll(new RegExp(`${JOB_KEY}([\\s\\S]*?)(?=${JOB_KEY}|(?![\\s\\S]))`, "gm"))]
    .map((match) => ({ name: match[1], block: match[2] }));
}

test("every job in every workflow pins a runner image that the pinned Playwright supports", () => {
  const dir = `${root}.github/workflows/`;
  const files = readdirSync(dir).filter((name) => /\.ya?ml$/.test(name));
  assert.ok(files.includes("ci.yml"));
  for (const file of files) {
    const yaml = readFileSync(`${dir}${file}`, "utf8").replaceAll("\r\n", "\n");
    const jobs = jobBlocks(yaml);
    assert.ok(jobs.length > 0, `${file} defines jobs`);
    for (const { name, block } of jobs) {
      if (/^[ ]{4}uses:/m.test(block)) continue; // reusable workflow call: the callee pins its own runner
      const runner = block.match(/^[ ]{4}runs-on:[ \t]*["']?([^"'\s#]+)["']?/m)?.[1];
      const releaseBuild = file === "ci.yml" && name === "build";
      assert.equal(runner, releaseBuild ? "ubuntu-22.04" : "ubuntu-24.04",
        `${file} job ${name} must pin its supported quality or exact production image`);
      if (releaseBuild) {
        const job = parsedJobs.build;
        assert.equal(job.name, "production-build");
        assert.equal(job.steps.find(step => step.uses === "actions/setup-node@v4").with["node-version"], "24.19.0");
        const pin = job.steps.findIndex(step => step.name === "Pin release npm");
        const platform = job.steps.findIndex(step => step.name === "Verify exact release platform");
        const install = job.steps.findIndex(step => step.name === "Install dependencies");
        assert.ok(pin >= 0 && pin < platform && platform < install, "exact platform check precedes dependency installation");
        assert.match(job.steps[pin].run, /npm install --global npm@11\.17\.0/);
        assert.match(job.steps[platform].run, /assert\.deepEqual\(platform,/);
        for (const field of ["node: '24.19.0'", "npm: '11.17.0'", "os: 'linux'", "arch: 'x64'", "libc: 'glibc-2.35'"])
          assert.ok(job.steps[platform].run.includes(field), `exact release platform requires ${field}`);
      }
    }
  }
  assert.ok(jobBlocks(workflow).length >= 9);
  assert.match(docs, /ubuntu-24\.04/);
  assert.match(docs, /transaction_timeout/);
  // The parser venv key has no image component, so unpinning must also re-key it.
  assert.match(docs, /ImageOS/);
  assert.match(docs, /ImageVersion/);
  assert.match(docs, /parser-venv-v2/);
});

test("quality gate requires all split jobs and handler-tests/browser-spikes share the test env", () => {
  const jobs = Object.fromEntries(jobBlocks(workflow).map(({ name, block }) => [name, block]));
  const needs = jobs.quality.match(/^[ ]{4}needs:\s*\[([^\]]*)\]/m)?.[1].split(",").map((name) => name.trim());
  const gate = jobs.quality.match(/checks\.py gate ([^\n]+)/)?.[1].trim().split(/\s+/);
  const integrationShardIds = [
    "integration-shard-1",
    "integration-shard-2",
    "integration-shard-3",
    "integration-shard-4",
  ];
  const unitShardIds = ["unit-shard-1", "unit-shard-2", "unit-shard-3", "unit-shard-4"];
  for (const name of ["integration-parser", "integration-docling", ...integrationShardIds, "handler-tests", "browser-spikes", "browser-spikes-2", "static-unit", "static-tooling", ...unitShardIds, "build"]) {
    assert.ok(jobs[name], `${name} job exists`);
    assert.ok(needs?.includes(name), `quality needs ${name}`);
    assert.ok(gate?.includes(name), `quality gate requires ${name}`);
  }
  // Assert resolved consumer values, not which job happens to define the anchor.
  const commonEnv = {
    HERMES_HEAVY_ENABLED: "0",
    NODE_ENV: "test",
    OPENING_TEST_DB: "1",
    E2E_DATABASE_URL: "postgres://aistudy:aistudy@127.0.0.1:5433/aistudy_e2e",
    E2E_BASE_URL: "http://127.0.0.1:3000",
    REDIS_URL: "redis://127.0.0.1:6379",
    S3_ENDPOINT: "http://127.0.0.1:9000",
    S3_REGION: "us-east-1",
    S3_BUCKET: "aistudy",
    S3_ACCESS_KEY_ID: "minioadmin",
    S3_SECRET_ACCESS_KEY: "minioadmin",
    S3_FORCE_PATH_STYLE: "true",
    PUBLIC_BASE_URL: "http://localhost:3000",
    AUTH_SECRET: "ci-test-auth-secret-at-least-32-chars",
    SESSION_COOKIE_SECURE: "false",
    SESSION_TTL_SECONDS: "3600",
    AUTH_COOKIE_NAME: "aistudy_session",
    PARSER_PYTHON: "${{ github.workspace }}/.local/docling-venv/bin/python",
    PARSER_CWD: "${{ github.workspace }}/services/parser",
    HF_HOME: "${{ github.workspace }}/.local/hf-home",
    HF_HUB_OFFLINE: "1",
  };
  const testDatabaseUrl = "postgres://aistudy:aistudy@127.0.0.1:55432/aistudy_opening_test";
  for (const name of ["handler-tests", "browser-spikes", "browser-spikes-2", "static-unit", "static-tooling", ...unitShardIds, "build"]) {
    assert.deepEqual(parsedJobs[name].env, {
      ...commonEnv,
      OPENING_TEST_DATABASE_URL: testDatabaseUrl,
      DATABASE_URL: testDatabaseUrl,
    }, `${name} retains the shared env and guarded test DB URLs`);
  }
  assert.deepEqual(parsedJobs["handler-tests"].services.postgres.ports, ["55432:5432"], "handler-tests test DB port");
  assert.equal(parsedJobs["handler-tests"].services["postgres-e2e"], undefined, "handler-tests has no E2E DB service");
  for (const browserJob of ["browser-spikes", "browser-spikes-2"]) {
    assert.deepEqual(parsedJobs[browserJob].services.postgres.ports, ["55432:5432"], `${browserJob} test DB port`);
    assert.deepEqual(parsedJobs[browserJob].services["postgres-e2e"].ports, ["5433:5432"], `${browserJob} E2E DB port`);
  }

  const nextCacheStep = parsedJobs.build.steps.find((step) => step.name === "Cache Next.js build");
  assert.ok(nextCacheStep, "PR builds cache apps/web/.next/cache");
  assert.equal(nextCacheStep.if, "github.event_name == 'pull_request'", "release push builds stay clean from scratch");

  assert.deepEqual(parsedJobs["integration-parser"].env, commonEnv, "parser pytest job env excludes step-only database URLs");
  const integrationDatabaseUrl = "postgres://aistudy:aistudy@127.0.0.1:${{ job.services.postgres.ports[5432] }}/aistudy_opening_test";
  for (const [index, shardId] of integrationShardIds.entries()) {
    const { steps, ...integrationConfig } = parsedJobs[shardId];
    assert.deepEqual(integrationConfig.env, commonEnv, `${shardId} env excludes step-only database URLs`);
    assert.doesNotMatch(JSON.stringify(integrationConfig), /job\.services\.postgres\.ports/,
      "the service port context is unavailable in job-level configuration");
    assert.deepEqual(integrationConfig.services.postgres.ports, ["5432/tcp"], `${shardId} allocates a dynamic host port`);
    assert.doesNotMatch(jobs[shardId], /\b55432\b/, `${shardId} must not consume the fixed handler DB port`);
    const integration = steps.find((step) => step.name === "Integration tests");
    assert.ok(integration, `${shardId} Integration tests step exists`);
    assert.match(integration.run, new RegExp(`node scripts/ci/run-integration-shard\\.mjs --exclude-parser ${index + 1}/4`));
    assert.match(integration.run, /npm run test:integration -- "\$\{shard_files\[@\]\}"/);
    assert.deepEqual(integration.env, {
      OPENING_TEST_DATABASE_URL: integrationDatabaseUrl,
      DATABASE_URL: integrationDatabaseUrl,
    }, `${shardId} integration DB consumers use the allocated postgres port at step scope`);
  }
  const dir = `${root}.github/workflows/`;
  for (const file of readdirSync(dir).filter((name) => /\.ya?ml$/.test(name))) {
    assert.doesNotMatch(readFileSync(`${dir}${file}`, "utf8"), /^\s+cache:\s*["']?pip/m,
      `${file}: the parser venv cache is the only Python dependency cache`);
  }
});

test("every gate job runs even when a worker fails and requires exactly the workers it waits for", () => {
  const jobs = Object.fromEntries(jobBlocks(workflow).map(({ name, block }) => [name, block]));
  const gates = Object.entries(jobs).filter(([, block]) => /checks\.py gate /.test(block));
  assert.deepEqual(gates.map(([name]) => name).sort(), ["quality", "worker-gate"]);
  for (const [name, block] of gates) {
    // Without always(), a failed worker skips the gate, and a skipped required check can pass.
    assert.match(block, /^[ ]{4}if:\s*\$\{\{\s*always\(\)\s*\}\}\s*$/m, `${name} must run with if: always()`);
    const needs = block.match(/^[ ]{4}needs:\s*\[([^\]]*)\]/m)?.[1].split(",").map((item) => item.trim());
    const gate = block.match(/checks\.py gate ([^\n]+)/)?.[1].trim().split(/\s+/);
    const sharedNeeds = ["changes", "docs", "fast-draft-check"];
    for (const job of sharedNeeds) assert.ok(needs.includes(job), `${name} waits for ${job}`);
    assert.deepEqual([...gate].sort(), needs.filter((item) => !sharedNeeds.includes(item)).sort(),
      `${name} requires every full CI worker it waits for`);
    const gateStep = parsedJobs[name].steps.find((step) => step.run?.includes("checks.py gate "));
    assert.equal(gateStep.env.CI_NEEDS, "${{ toJSON(needs) }}");
    assert.equal(gateStep.env.CI_IS_DRAFT,
      "${{ (github.event_name == 'pull_request' && github.event.pull_request.draft == true) && 'true' || 'false' }}");
    for (const worker of gate) assert.ok(jobs[worker], `${name} gate names an existing job ${worker}`);
  }
});

test("the draft-only check runs without services and exercises the real PDF units", () => {
  const fast = parsedJobs["fast-draft-check"];
  assert.equal(fast.needs, "changes");
  assert.equal(fast.if, "github.event_name == 'pull_request' && github.event.pull_request.draft == true && needs.changes.outputs.docs_only == 'false'");
  assert.equal(fast.services, undefined);
  assert.equal(fast.env.HERMES_HEAVY_ENABLED, "0");
  assert.equal(fast.steps.find(step => step.uses === "actions/checkout@v4").with["fetch-depth"], 2);
  const lint = fast.steps.find(step => step.run === "npm run lint");
  assert.equal(lint.env.FIXED_COLOR_BASE, "HEAD^1");
  const test = fast.steps.find(step => step.run === "npm test -- --project unit --project contract");
  assert.ok(test.env.PARSER_PYTHON);
});

test("every full CI worker is required by exactly one gate job", () => {
  const jobs = jobBlocks(workflow);
  // Workers are defined by exclusion, not by matching their `if:` text, so a job whose
  // condition is spelled differently (or missing) cannot silently escape every gate.
  const gateJobs = jobs.filter(({ block }) => /checks\.py gate /.test(block));
  const nonWorkers = new Set(["changes", "docs", "fast-draft-check", ...gateJobs.map(({ name }) => name)]);
  const workers = jobs.filter(({ name }) => !nonWorkers.has(name));
  for (const name of [
    "integration-parser",
    "integration-docling",
    "integration-shard-1",
    "integration-shard-2",
    "integration-shard-3",
    "integration-shard-4",
    "handler-tests",
    "browser-spikes",
    "browser-spikes-2",
    "static-unit",
    "static-tooling",
    "unit-shard-1",
    "unit-shard-2",
    "unit-shard-3",
    "unit-shard-4",
    "build",
    "opening-worker-flow",
  ]) {
    assert.ok(workers.some(worker => worker.name === name), `missing full CI worker ${name}`);
  }
  assert.equal(workers.length, 17, "full CI worker count must stay at 17 (4 pure-Node shards + 1 dedicated docling shard)");
  const expectedIfByWorker = {
    "integration-parser":
      "needs.changes.outputs.docs_only == 'false' && (needs.changes.outputs.run_parser == 'true' || (github.event_name == 'push' && github.ref == 'refs/heads/feat/opening-release')) && !(github.event_name == 'pull_request' && github.event.pull_request.draft == true)",
    "integration-docling":
      "needs.changes.outputs.docs_only == 'false' && needs.changes.outputs.run_parser == 'true' && needs.changes.outputs.run_integration == 'true' && !(github.event_name == 'pull_request' && github.event.pull_request.draft == true)",
    "integration-shard-1":
      "needs.changes.outputs.docs_only == 'false' && needs.changes.outputs.run_integration == 'true' && !(github.event_name == 'pull_request' && github.event.pull_request.draft == true)",
    "integration-shard-2":
      "needs.changes.outputs.docs_only == 'false' && needs.changes.outputs.run_integration == 'true' && !(github.event_name == 'pull_request' && github.event.pull_request.draft == true)",
    "integration-shard-3":
      "needs.changes.outputs.docs_only == 'false' && needs.changes.outputs.run_integration == 'true' && !(github.event_name == 'pull_request' && github.event.pull_request.draft == true)",
    "integration-shard-4":
      "needs.changes.outputs.docs_only == 'false' && needs.changes.outputs.run_integration == 'true' && !(github.event_name == 'pull_request' && github.event.pull_request.draft == true)",
  };
  const defaultWorkerIf =
    "needs.changes.outputs.docs_only == 'false' && !(github.event_name == 'pull_request' && github.event.pull_request.draft == true)";
  for (const { name } of workers) {
    assert.equal(parsedJobs[name].if, expectedIfByWorker[name] ?? defaultWorkerIf,
      `full CI worker ${name} must match its path-filtered condition`);
  }
  const gated = gateJobs
    .flatMap(({ block }) => block.match(/checks\.py gate ([^\n]+)/)[1].trim().split(/\s+/));
  for (const { name: worker } of workers) {
    const count = gated.filter((name) => name === worker).length;
    // An ungated worker can fail without blocking merge; a twice-gated one has ambiguous ownership.
    assert.equal(count, 1, `worker ${worker} must appear in exactly one gate, found ${count}`);
  }
  assert.deepEqual([...gated].sort(), workers.map(({ name }) => name).sort(), "gates name only docs_only=false workers");
});
