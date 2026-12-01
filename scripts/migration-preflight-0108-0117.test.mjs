import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  extractTopLevelSqlAndComments,
  formatRedactedDriverError,
  redactSensitiveText,
  runOfflinePreflight,
  runOnlinePreflight,
  runPreflightCli,
  scanMigrationSqlRisks,
  TARGET_BATCHES,
  TARGET_VERSIONS,
} from "./migration-preflight-0108-0117.mjs";

const SECRET_PASS = "s3cr3t-PgPass!2026";
const SECRET_HOST = "10.42.88.19";
const SECRET_URL = `postgresql://opening_ro:${SECRET_PASS}@${SECRET_HOST}:5432/aistudy_prod?sslmode=require`;

function makeMockSqlFactory({
  txReadOnly = "on",
  serverVersion = "16.4",
  serverVersionNum = 160004,
  schemaMigrationsExists = true,
  registryRows = [],
  btreeGist = { default_version: "1.7", installed_version: null, installed: false },
  workspacesExists = true,
  usersExists = true,
  workspacesRow = {
    duplicate_id_owner_groups: 0,
    null_key_rows: 0,
    duplicate_owner_groups: 0,
    v3_constraint_exists: false,
  },
  orphanOwnerRows = 0,
  throwOnQuery = null,
} = {}) {
  const executedSql = [];
  let released = false;
  let ended = false;

  const conn = {
    async unsafe(query) {
      const normalized = query.trim();
      executedSql.push(normalized);
      if (throwOnQuery && normalized.includes(throwOnQuery)) {
        throw new Error(`connect ECONNREFUSED ${SECRET_URL} host=${SECRET_HOST} password=${SECRET_PASS}`);
      }
      if (normalized === "BEGIN TRANSACTION READ ONLY" || normalized === "ROLLBACK") {
        return [];
      }
      if (normalized === "SHOW transaction_read_only") {
        return [{ transaction_read_only: txReadOnly }];
      }
      if (normalized.includes("current_setting('server_version')")) {
        return [{ server_version: serverVersion, server_version_num: serverVersionNum }];
      }
      if (normalized === "SELECT to_regclass('schema_migrations')::text AS regclass") {
        return [{ regclass: schemaMigrationsExists ? "schema_migrations" : null }];
      }
      if (normalized.startsWith("SELECT id, checksum, verification_state FROM schema_migrations")) {
        return registryRows;
      }
      if (normalized.includes("pg_available_extensions") && normalized.includes("btree_gist")) {
        return [btreeGist];
      }
      if (normalized.includes("to_regclass('workspaces')")) {
        if (normalized.includes("duplicate_id_owner_groups")) {
          return [workspacesRow];
        }
        return [
          {
            workspaces_regclass: workspacesExists ? "workspaces" : null,
            users_regclass: usersExists ? "users" : null,
          },
        ];
      }
      if (normalized.includes("orphan_owner_rows")) {
        return [{ orphan_owner_rows: orphanOwnerRows }];
      }
      throw new Error(`Unexpected query in mock: ${normalized}`);
    },
    release() {
      released = true;
    },
  };

  const factory = async () => ({
    async reserve() {
      return conn;
    },
    async end() {
      ended = true;
    },
  });

  return {
    factory,
    executedSql,
    get released() {
      return released;
    },
    get ended() {
      return ended;
    },
  };
}

test("audits the real repository 0108-0117 migrations across all 3 batches", async () => {
  const report = await runOfflinePreflight();
  assert.equal(report.ok, true);
  assert.equal(report.mode, "offline");
  assert.equal(report.readOnly, true);
  assert.equal(report.foundCount, 10);
  assert.equal(report.expectedCount, 10);
  assert.equal(report.contiguous, true);
  assert.deepEqual(report.missingVersions, []);
  assert.deepEqual(report.unexpectedPost0117Migrations, []);
  assert.deepEqual(
    report.migrations.map((m) => m.version),
    [...TARGET_VERSIONS],
  );

  // Batch counts: 1 + 5 + 4 = 10
  assert.deepEqual(
    report.batches.map((b) => [b.id, b.migrations.length, b.complete]),
    [
      ["batch-1-0108", 1, true],
      ["batch-2-0109-0113", 5, true],
      ["batch-3-0114-0117", 4, true],
    ],
  );
  assert.equal(TARGET_BATCHES.length, 3);

  // Canonical 0108 checksum matches packages/database/src/migrate.ts anchor.
  const m0108 = report.migrations.find((m) => m.version === 108);
  assert.equal(m0108.id, "0108_opening_knowledge_confirmations.sql");
  assert.equal(m0108.sha256, "c0cbf85e3d4036f0c7dcecf1a69df5941cd31aa84a520d7bf62e6e6f3b240110");
  assert.equal(m0108.risks.hasUnique, true);
  assert.equal(m0108.risks.hasRollbackGuidance, true);

  // 0109 has 18 triggers; 0113 requires btree_gist + ALTER TABLE workspaces + triggers; 0117 has agent_runs + opening_jobs alter.
  const m0109 = report.migrations.find((m) => m.version === 109);
  assert.equal(m0109.risks.triggers.length, 18);
  assert.equal(m0109.risks.hasRollbackGuidance, true);

  const m0113 = report.migrations.find((m) => m.version === 113);
  assert.deepEqual(m0113.risks.extensions, ["btree_gist"]);
  assert.ok(m0113.risks.alterTables.includes("workspaces"));
  assert.equal(m0113.risks.triggers.length, 4);
  assert.equal(m0113.risks.hasUnique, true);
  assert.equal(m0113.risks.hasRollbackGuidance, true);

  const m0114 = report.migrations.find((m) => m.version === 114);
  assert.equal(m0114.risks.droppedTriggers.length, 6);
  assert.equal(m0114.risks.triggers.length, 5);
  assert.equal(m0114.risks.hasRollbackGuidance, false);

  const m0115 = report.migrations.find((m) => m.version === 115);
  assert.equal(m0115.risks.hasTopLevelDataMutation, true);
  assert.equal(m0115.risks.hasRollbackGuidance, false);

  const m0117 = report.migrations.find((m) => m.version === 117);
  assert.ok(m0117.risks.createdTables.includes("agent_runs"));
  assert.ok(m0117.risks.alterTables.includes("opening_jobs"));
  assert.equal(m0117.risks.uniqueIndexes.length, 1);
  assert.equal(m0117.risks.hasRollbackGuidance, true);
});

test("CLI --offline and --offline --json return exit code 0 on the real migrations directory", async () => {
  const mdRun = await runPreflightCli(["--offline"], {});
  assert.equal(mdRun.exitCode, 0);
  assert.ok(mdRun.stdout.includes("# Migration Preflight Report (`0108` -> `0117`)"));
  assert.ok(mdRun.stdout.includes("0117_opening_agent_runs.sql"));

  const jsonRun = await runPreflightCli(["--offline", "--json"], {});
  assert.equal(jsonRun.exitCode, 0);
  const parsed = JSON.parse(jsonRun.stdout);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.migrations.length, 10);
});

test("returns non-zero exit code when a target migration file in 0108-0117 is missing or 0118+ exists", async () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "study-preflight-missing-"));
  try {
    for (const version of TARGET_VERSIONS) {
      if (version === 112) continue;
      const padded = String(version).padStart(4, "0");
      writeFileSync(path.join(tmpDir, `${padded}_fixture.sql`), "-- Rollback: retain table.\nSELECT 1;\n", "utf8");
    }

    const missingRun = await runPreflightCli(["--offline", "--json", "--migrations-dir", tmpDir], {});
    assert.equal(missingRun.exitCode, 1);
    const missingReport = JSON.parse(missingRun.stdout);
    assert.equal(missingReport.ok, false);
    assert.equal(missingReport.contiguous, false);
    assert.deepEqual(missingReport.missingVersions, ["0112"]);

    // Restore 0112, then add unauthorized 0118 to verify D16 freeze guard.
    writeFileSync(path.join(tmpDir, "0112_fixture.sql"), "-- Rollback: retain.\nSELECT 1;\n", "utf8");
    writeFileSync(path.join(tmpDir, "0118_forbidden_migration.sql"), "-- Rollback: none.\nSELECT 1;\n", "utf8");

    const freezeRun = await runPreflightCli(["--offline", "--json", "--migrations-dir", tmpDir], {});
    assert.equal(freezeRun.exitCode, 1);
    const freezeReport = JSON.parse(freezeRun.stdout);
    assert.equal(freezeReport.ok, false);
    assert.deepEqual(freezeReport.unexpectedPost0117Migrations, ["0118_forbidden_migration.sql"]);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("static SQL risk scanner ignores DDL keywords inside comments and dollar-quoted function bodies", () => {
  const sampleSql = `
    -- Rollback: ALTER TABLE should_not_count DROP COLUMN x;
    /* CREATE EXTENSION fake_ext; */
    CREATE EXTENSION IF NOT EXISTS btree_gist;
    ALTER TABLE workspaces ADD CONSTRAINT v3_workspaces_id_owner_key UNIQUE (id, owner_user_id);
    CREATE FUNCTION demo_fn() RETURNS trigger LANGUAGE plpgsql AS $fn$
    BEGIN
      UPDATE internal_tbl SET x = 1;
      DELETE FROM internal_tbl WHERE x = 2;
      RETURN NEW;
    END;
    $fn$;
    CREATE CONSTRAINT TRIGGER demo_trg AFTER INSERT ON workspaces DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION demo_fn();
    CREATE UNIQUE INDEX demo_uidx ON workspaces (owner_user_id);
  `;
  const { comments } = extractTopLevelSqlAndComments(sampleSql);
  assert.equal(comments.length, 2);

  const risks = scanMigrationSqlRisks(sampleSql);
  assert.deepEqual(risks.extensions, ["btree_gist"]);
  assert.deepEqual(risks.alterTables, ["workspaces"]);
  assert.equal(risks.triggers.length, 1);
  assert.equal(risks.triggers[0].constraintTrigger, true);
  assert.equal(risks.uniqueIndexes.length, 1);
  assert.equal(risks.uniqueConstraintCount, 1);
  assert.equal(risks.hasTopLevelDataMutation, false);
  assert.equal(risks.hasRollbackGuidance, true);
});

test("online read-only mode enforces BEGIN TRANSACTION READ ONLY -> ROLLBACK, checks 0107 watermark, and never leaks credentials", async () => {
  const offline = await runOfflinePreflight();
  const baseline0107Rows = offline.allInventory
    .filter((item) => item.version <= 107)
    .map((item) => ({
      id: item.id,
      checksum: item.sha256,
      verification_state: "verified",
    }));

  const mock = makeMockSqlFactory({ registryRows: baseline0107Rows });
  const cliResult = await runPreflightCli(
    ["--env-var", "DATABASE_URL", "--json"],
    { DATABASE_URL: SECRET_URL },
    { sqlFactory: mock.factory },
  );

  assert.equal(cliResult.exitCode, 0);
  assert.equal(mock.executedSql[0], "BEGIN TRANSACTION READ ONLY");
  assert.equal(mock.executedSql[mock.executedSql.length - 1], "ROLLBACK");
  assert.equal(mock.released, true);
  assert.equal(mock.ended, true);

  // Every middle statement must be strictly read-only SHOW or SELECT.
  for (const stmt of mock.executedSql.slice(1, -1)) {
    assert.match(stmt, /^(SHOW|SELECT)\b/i);
    assert.doesNotMatch(stmt, /\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|COMMIT)\b/i);
  }

  const parsed = JSON.parse(cliResult.stdout);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.mode, "online");
  assert.equal(parsed.online.registry.maxWatermark, "0107_opening_dataset_consent.sql");
  assert.equal(parsed.online.registry.appliedTargetMigrations.length, 0);
  assert.equal(parsed.online.registry.pendingTargetMigrations.length, 10);
  assert.equal(parsed.online.btreeGist.available, true);

  // Strict credential / host redaction check.
  for (const forbidden of [SECRET_PASS, SECRET_HOST, "opening_ro", "aistudy_prod", "sslmode=require"]) {
    assert.equal(cliResult.stdout.includes(forbidden), false, `leaked ${forbidden}`);
    assert.equal(cliResult.stderr.includes(forbidden), false, `leaked ${forbidden}`);
  }
});

test("online read-only mode detects btree_gist absence, workspaces conflicts, and redacts driver connection failures", async () => {
  const offline = await runOfflinePreflight();
  const baseline0107Rows = offline.allInventory
    .filter((item) => item.version <= 107)
    .map((item) => ({
      id: item.id,
      checksum: item.sha256,
      verification_state: "verified",
    }));

  const conflictMock = makeMockSqlFactory({
    registryRows: baseline0107Rows,
    btreeGist: { default_version: null, installed_version: null, installed: false },
    workspacesRow: {
      duplicate_id_owner_groups: 2,
      null_key_rows: 0,
      duplicate_owner_groups: 1,
      v3_constraint_exists: true,
    },
    orphanOwnerRows: 3,
  });

  const conflictReport = await runOnlinePreflight({
    databaseUrl: SECRET_URL,
    sqlFactory: conflictMock.factory,
  });
  assert.equal(conflictReport.ok, false);
  assert.ok(conflictReport.errors.includes("BTREE_GIST_UNAVAILABLE"));
  assert.ok(conflictReport.errors.includes("WORKSPACES_DUPLICATE_ID_OWNER_GROUPS:2"));
  assert.ok(conflictReport.errors.includes("WORKSPACES_DUPLICATE_OWNER_GROUPS:1"));
  assert.ok(conflictReport.errors.includes("WORKSPACES_ORPHAN_OWNER_ROWS:3"));
  assert.ok(conflictReport.errors.includes("WORKSPACES_V3_CONSTRAINT_PREEXISTS_BEFORE_0113"));
  assert.equal(conflictMock.executedSql[conflictMock.executedSql.length - 1], "ROLLBACK");

  // Simulate driver connection / query failure containing raw URL, IP, and password.
  const failingMock = makeMockSqlFactory({
    registryRows: baseline0107Rows,
    throwOnQuery: "pg_available_extensions",
  });
  const failedCli = await runPreflightCli(
    ["--database-url", SECRET_URL],
    {},
    { sqlFactory: failingMock.factory },
  );
  assert.equal(failedCli.exitCode, 1);
  assert.equal(failingMock.executedSql[failingMock.executedSql.length - 1], "ROLLBACK");
  for (const forbidden of [SECRET_PASS, SECRET_HOST, SECRET_URL, "opening_ro"]) {
    assert.equal(failedCli.stdout.includes(forbidden), false, `stdout leaked ${forbidden}`);
    assert.equal(failedCli.stderr.includes(forbidden), false, `stderr leaked ${forbidden}`);
  }
  assert.equal(redactSensitiveText(`err: ${SECRET_URL}`).includes(SECRET_PASS), false);
});

test("redaction stays at untrusted boundaries: colliding credentials, 1-2 char users, and IPv6 never corrupt JSON keys, booleans, filenames, or SHA-256", async () => {
  const offline = await runOfflinePreflight();
  const baseline0107Rows = offline.allInventory
    .filter((item) => item.version <= 107)
    .map((item) => ({
      id: item.id,
      checksum: item.sha256,
      verification_state: "verified",
    }));

  const trickyUrls = [
    "postgresql://postgres:true@[2001:db8:85a3::8a2e:370:7334]:5432/opening",
    "postgresql://opening:c0cbf85e@[::1]:5432/postgres",
    "postgresql://a:xy@[fe80::1]:5432/db",
  ];

  for (const url of trickyUrls) {
    const mock = makeMockSqlFactory({ registryRows: baseline0107Rows });
    const res = await runPreflightCli(["--database-url", url, "--json"], {}, { sqlFactory: mock.factory });
    assert.equal(res.exitCode, 0, url);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.readOnly, true);
    assert.equal(typeof parsed.online.postgres.serverVersion, "string");
    assert.deepEqual(
      parsed.migrations.map((m) => [m.id, m.sha256]),
      offline.migrations.map((m) => [m.id, m.sha256]),
    );
    assert.equal(res.stdout.includes("2001:db8"), false);
    assert.equal(res.stdout.includes("[::1]"), false);
    assert.equal(res.stdout.includes("fe80::1"), false);
  }

  // Verify allowlisted driver error extraction + 1-2 char user + bare/bracketed IPv6 redaction + bracketed hex non-false-positive.
  const pgDriverErr = Object.assign(
    new Error('connect failed for user "ro" at 2001:db8:85a3::8a2e:370:7334 and [fe80::1%eth0]:5432 tag=[deadbeef]'),
    {
      code: "28P01",
      severity: "FATAL",
      host: "2001:db8:85a3::8a2e:370:7334",
      detail: "private_non_allowlisted_detail_payload",
    },
  );
  const formattedErr = formatRedactedDriverError(pgDriverErr, ["postgresql://ro:x@[2001:db8:85a3::8a2e:370:7334]:5432/db"]);
  assert.ok(formattedErr.includes("code=28P01"));
  assert.ok(formattedErr.includes("severity=FATAL"));
  assert.ok(formattedErr.includes("tag=[deadbeef]"), "bracketed hex without colon must not be treated as IPv6");
  assert.equal(formattedErr.includes("2001:db8"), false);
  assert.equal(formattedErr.includes("fe80::1"), false);
  assert.equal(formattedErr.includes('"ro"'), false);
  assert.equal(formattedErr.includes("private_non_allowlisted_detail_payload"), false);
});

test("offline mode never reads or enumerates environment variables", async () => {
  const poisonedEnv = new Proxy(
    {},
    {
      get() {
        throw new Error("env.get must not be called in --offline mode");
      },
      ownKeys() {
        throw new Error("Object.keys/values(env) must not be called in --offline mode");
      },
    },
  );

  const mdRun = await runPreflightCli(["--offline"], poisonedEnv);
  assert.equal(mdRun.exitCode, 0);

  const jsonRun = await runPreflightCli(["--offline", "--json"], poisonedEnv);
  assert.equal(jsonRun.exitCode, 0);
  assert.equal(JSON.parse(jsonRun.stdout).ok, true);
});

test("online read-only mode blocks when schema_migrations is empty (0 rows), missing, or below 0107", async () => {
  const emptyMock = makeMockSqlFactory({ schemaMigrationsExists: true, registryRows: [] });
  const emptyRun = await runPreflightCli(
    ["--database-url", SECRET_URL, "--json"],
    {},
    { sqlFactory: emptyMock.factory },
  );
  assert.equal(emptyRun.exitCode, 1);
  const emptyParsed = JSON.parse(emptyRun.stdout);
  assert.equal(emptyParsed.ok, false);
  assert.ok(emptyParsed.errors.includes("SCHEMA_MIGRATIONS_EMPTY"));
  assert.equal(emptyMock.executedSql[emptyMock.executedSql.length - 1], "ROLLBACK");

  const missingMock = makeMockSqlFactory({ schemaMigrationsExists: false, registryRows: [] });
  const missingRun = await runPreflightCli(
    ["--database-url", SECRET_URL, "--json"],
    {},
    { sqlFactory: missingMock.factory },
  );
  assert.equal(missingRun.exitCode, 1);
  assert.ok(JSON.parse(missingRun.stdout).errors.includes("SCHEMA_MIGRATIONS_MISSING"));

  const offline = await runOfflinePreflight();
  const rows0106 = offline.allInventory
    .filter((item) => item.version <= 106)
    .map((item) => ({ id: item.id, checksum: item.sha256, verification_state: "verified" }));
  const lowMock = makeMockSqlFactory({ registryRows: rows0106 });
  const lowRun = await runPreflightCli(
    ["--database-url", SECRET_URL, "--json"],
    {},
    { sqlFactory: lowMock.factory },
  );
  assert.equal(lowRun.exitCode, 1);
  assert.ok(JSON.parse(lowRun.stdout).errors.includes("WATERMARK_BELOW_0107:0106"));
});
