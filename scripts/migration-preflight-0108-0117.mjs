#!/usr/bin/env node
/**
 * Read-only launch preflight tool for migrations 0108 -> 0117.
 *
 * Modes:
 *   --offline (default): static audit of packages/database/src/migrations/ (0108..0117),
 *     3-batch grouping, contiguity, SHA-256 digests, and SQL risk scan.
 *   --database-url <url> | --env-var <NAME>: offline static audit PLUS read-only
 *     PostgreSQL inspection inside `BEGIN TRANSACTION READ ONLY` ... `ROLLBACK`.
 *
 * Security invariants:
 *   - Zero writes / DDL / advisory locks / registry bootstrap.
 *   - Never echoes connection URLs, credentials, hostnames, or IPs in stdout/stderr/JSON.
 */
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const DEFAULT_MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../packages/database/src/migrations",
);

const MIGRATION_FILENAME_RE = /^(\d{4})_([a-z0-9_-]+)\.sql$/;

export const TARGET_START_VERSION = 108;
export const TARGET_END_VERSION = 117;
export const TARGET_VERSIONS = Object.freeze(
  Array.from(
    { length: TARGET_END_VERSION - TARGET_START_VERSION + 1 },
    (_, index) => TARGET_START_VERSION + index,
  ),
);

export const TARGET_BATCHES = Object.freeze([
  {
    id: "batch-1-0108",
    label: "Batch 1 (0108)",
    startVersion: 108,
    endVersion: 108,
    versions: Object.freeze([108]),
  },
  {
    id: "batch-2-0109-0113",
    label: "Batch 2 (0109-0113)",
    startVersion: 109,
    endVersion: 113,
    versions: Object.freeze([109, 110, 111, 112, 113]),
  },
  {
    id: "batch-3-0114-0117",
    label: "Batch 3 (0114-0117)",
    startVersion: 114,
    endVersion: 117,
    versions: Object.freeze([114, 115, 116, 117]),
  },
]);

function formatVersion(version) {
  return String(version).padStart(4, "0");
}

export function batchForVersion(version) {
  const found = TARGET_BATCHES.find(
    (batch) => version >= batch.startVersion && version <= batch.endVersion,
  );
  return found ? found.id : null;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const BRACKETED_IPV6_RE = /\[(?=[0-9a-f:.]*:)[0-9a-f:.]+(?:%[0-9a-z_.-]+)?\](?::\d+)?/gi;
const BARE_IPV6_RE = new RegExp(
  "(?<![A-Za-z0-9_:])(?:" +
    "(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|" +
    "(?:[0-9a-f]{1,4}:){6}(?:\\d{1,3}\\.){3}\\d{1,3}|" +
    "(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,5})?::(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,4}:(?:\\d{1,3}\\.){3}\\d{1,3}|(?:\\d{1,3}\\.){3}\\d{1,3}|[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,5})|" +
    "[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6}::" +
  ")(?:%[0-9a-z_.-]+)?(?![A-Za-z0-9_:])",
  "gi",
);

function collectUrlSecretTokens(rawUrl) {
  if (typeof rawUrl !== "string" || rawUrl.trim() === "") {
    return { exactTokens: [], shortBoundaryTokens: [] };
  }
  const exact = new Set([rawUrl, rawUrl.trim()]);
  const shortBoundary = new Set();

  const addPart = (part) => {
    if (!part) return;
    if (part.length >= 3) {
      exact.add(part);
    } else {
      shortBoundary.add(part);
    }
  };

  try {
    const parsed = new URL(rawUrl.trim());
    const unbracketedHost = parsed.hostname.replace(/^\[|\]$/g, "");
    const dbName = parsed.pathname ? decodeURIComponent(parsed.pathname.replace(/^\/+/, "")) : "";
    for (const part of [
      parsed.href,
      parsed.host,
      parsed.hostname,
      unbracketedHost,
      dbName,
      parsed.username,
      parsed.password,
      decodeURIComponent(parsed.username || ""),
      decodeURIComponent(parsed.password || ""),
    ]) {
      addPart(part);
    }
  } catch {
    // Non-URL connection strings are still scrubbed by regex patterns below.
  }

  return {
    exactTokens: [...exact].sort((a, b) => b.length - a.length),
    shortBoundaryTokens: [...shortBoundary].sort((a, b) => b.length - a.length),
  };
}

/**
 * Redacts untrusted external text boundaries ONLY (driver error fields, server_version,
 * unknown migration IDs, or CLI error strings). Never apply to serialized JSON/Markdown reports.
 */
export function redactSensitiveText(input, extraSecrets = []) {
  let text = typeof input === "string" ? input : String(input ?? "");
  text = text
    .replace(/postgres(?:ql)?:\/\/(?:[^\s"'`)[\]]|\[[^\s"'`[\]]*\])+/gi, "postgres://[REDACTED]")
    .replace(/\b(password|passwd|pwd|user|username|host|hostaddr|dbname|database)\s*=\s*('[^']*'|"[^"]*"|[^\s;,'"`)]+)/gi, "$1=[REDACTED]")
    .replace(/\b(for\s+user|role)\s+("[^"]+"|'[^']+')/gi, "$1 \"[REDACTED]\"");

  const exactSecrets = [];
  const shortSecrets = [];
  for (const secret of extraSecrets) {
    const { exactTokens, shortBoundaryTokens } = collectUrlSecretTokens(secret);
    exactSecrets.push(...exactTokens);
    shortSecrets.push(...shortBoundaryTokens);
  }
  exactSecrets.sort((a, b) => b.length - a.length);
  for (const token of exactSecrets) {
    if (token) {
      text = text.split(token).join("[REDACTED]");
    }
  }
  for (const token of [...new Set(shortSecrets)].sort((a, b) => b.length - a.length)) {
    if (token) {
      const boundaryRe = new RegExp(`(?<![A-Za-z0-9_])${escapeRegExp(token)}(?![A-Za-z0-9_])`, "g");
      text = text.replace(boundaryRe, "[REDACTED]");
    }
  }

  return text
    .replace(BRACKETED_IPV6_RE, "[REDACTED_HOST]")
    .replace(BARE_IPV6_RE, "[REDACTED_HOST]")
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g, "[REDACTED_HOST]");
}

export function formatRedactedDriverError(error, extraSecrets = []) {
  if (error && typeof error === "object") {
    const parts = [];
    if (typeof error.code === "string" && error.code.trim() !== "") {
      parts.push(`code=${redactSensitiveText(error.code.trim(), extraSecrets)}`);
    }
    if (typeof error.severity === "string" && error.severity.trim() !== "") {
      parts.push(`severity=${redactSensitiveText(error.severity.trim(), extraSecrets)}`);
    }
    const rawMessage =
      typeof error.message === "string" && error.message.trim() !== ""
        ? error.message.trim()
        : "database error";
    parts.push(redactSensitiveText(rawMessage, extraSecrets));
    return parts.join(" ");
  }
  return redactSensitiveText(String(error ?? "database error"), extraSecrets);
}

function sanitizeMigrationIdentifier(rawId, secrets = []) {
  const id = String(rawId ?? "");
  return MIGRATION_FILENAME_RE.test(id) ? id : redactSensitiveText(id, secrets);
}

/**
 * Single-pass PostgreSQL lexer separating comments from top-level active SQL.
 * Replaces comments, single-quoted strings, and dollar-quoted bodies (e.g. PL/pgSQL
 * trigger functions) with spaces so DDL scanners never match rollback comments or
 * function-body statements.
 */
export function extractTopLevelSqlAndComments(sqlText) {
  const comments = [];
  let out = "";
  let i = 0;
  const len = sqlText.length;

  while (i < len) {
    const ch = sqlText[i];
    const next = sqlText[i + 1];

    // Line comment: -- ... \n
    if (ch === "-" && next === "-") {
      let end = sqlText.indexOf("\n", i + 2);
      if (end === -1) end = len;
      comments.push(sqlText.slice(i + 2, end).trim());
      out += "\n";
      i = end < len ? end + 1 : len;
      continue;
    }

    // Block comment: /* ... */ (with PostgreSQL nesting support)
    if (ch === "/" && next === "*") {
      const start = i + 2;
      let depth = 1;
      i += 2;
      while (i < len && depth > 0) {
        if (sqlText[i] === "/" && sqlText[i + 1] === "*") {
          depth += 1;
          i += 2;
        } else if (sqlText[i] === "*" && sqlText[i + 1] === "/") {
          depth -= 1;
          i += 2;
        } else {
          i += 1;
        }
      }
      const commentEnd = depth === 0 ? i - 2 : len;
      comments.push(sqlText.slice(start, commentEnd).trim());
      out += " ";
      continue;
    }

    // Single-quoted literal: '...' (with '' escape)
    if (ch === "'") {
      out += " '' ";
      i += 1;
      while (i < len) {
        if (sqlText[i] === "'" && sqlText[i + 1] === "'") {
          i += 2;
          continue;
        }
        if (sqlText[i] === "'") {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    // Double-quoted identifier: "..." (preserve identifier characters)
    if (ch === "\"") {
      let ident = "\"";
      i += 1;
      while (i < len) {
        if (sqlText[i] === "\"" && sqlText[i + 1] === "\"") {
          ident += "\"\"";
          i += 2;
          continue;
        }
        if (sqlText[i] === "\"") {
          ident += "\"";
          i += 1;
          break;
        }
        ident += sqlText[i];
        i += 1;
      }
      out += ident;
      continue;
    }

    // Dollar-quoted string / function body: $tag$ ... $tag$
    if (ch === "$") {
      const tagMatch = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sqlText.slice(i));
      if (tagMatch) {
        const tag = tagMatch[0];
        const closeIdx = sqlText.indexOf(tag, i + tag.length);
        out += " '' ";
        if (closeIdx === -1) {
          i = len;
        } else {
          i = closeIdx + tag.length;
        }
        continue;
      }
    }

    out += ch;
    i += 1;
  }

  return { topLevelSql: out, comments };
}

function uniqueSorted(values) {
  return [...new Set(values)];
}

export function scanMigrationSqlRisks(sqlText) {
  const { topLevelSql, comments } = extractTopLevelSqlAndComments(sqlText);

  const extensions = [];
  const extRe = /\bCREATE\s+EXTENSION\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z0-9_"$-]+)/gi;
  for (const match of topLevelSql.matchAll(extRe)) {
    extensions.push(match[1].replaceAll("\"", ""));
  }

  const triggers = [];
  const triggerRe = /\bCREATE\s+(CONSTRAINT\s+)?TRIGGER\s+([a-z0-9_"$-]+)[\s\S]*?\bON\s+(?:ONLY\s+)?([a-z0-9_."$-]+)/gi;
  for (const match of topLevelSql.matchAll(triggerRe)) {
    triggers.push({
      name: match[2].replaceAll("\"", ""),
      table: match[3].replaceAll("\"", ""),
      constraintTrigger: Boolean(match[1]),
    });
  }

  const droppedTriggers = [];
  const dropTriggerRe = /\bDROP\s+TRIGGER\s+(?:IF\s+EXISTS\s+)?([a-z0-9_"$-]+)\s+ON\s+([a-z0-9_."$-]+)/gi;
  for (const match of topLevelSql.matchAll(dropTriggerRe)) {
    droppedTriggers.push({
      name: match[1].replaceAll("\"", ""),
      table: match[2].replaceAll("\"", ""),
    });
  }

  const uniqueIndexes = [];
  const uniqueIdxRe = /\bCREATE\s+UNIQUE\s+INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?([a-z0-9_"$-]+)\s+ON\s+(?:ONLY\s+)?([a-z0-9_."$-]+)/gi;
  for (const match of topLevelSql.matchAll(uniqueIdxRe)) {
    uniqueIndexes.push({
      name: match[1].replaceAll("\"", ""),
      table: match[2].replaceAll("\"", ""),
    });
  }

  // Strip CREATE UNIQUE INDEX phrases before counting table/column UNIQUE constraints.
  const withoutCreateUniqueIndex = topLevelSql.replace(/\bCREATE\s+UNIQUE\s+INDEX\b/gi, "CREATE INDEX");
  const uniqueConstraintMatches = [...withoutCreateUniqueIndex.matchAll(/\bUNIQUE\b/gi)];
  const uniqueConstraintCount = uniqueConstraintMatches.length;

  const alterTables = [];
  const alterTableRe = /\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?([a-z0-9_."$-]+)/gi;
  for (const match of topLevelSql.matchAll(alterTableRe)) {
    alterTables.push(match[1].replaceAll("\"", ""));
  }

  const createdTables = [];
  const createTableRe = /\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z0-9_."$-]+)/gi;
  for (const match of topLevelSql.matchAll(createTableRe)) {
    createdTables.push(match[1].replaceAll("\"", ""));
  }

  const hasTopLevelDataMutation = /\b(?:UPDATE\s+[a-z0-9_."$-]+\s+SET|DELETE\s+FROM\s+[a-z0-9_."$-]+)\b/i.test(topLevelSql);
  const hasRollbackGuidance = comments.some((comment) => /\broll\s*back\b|回滚|回退/i.test(comment));

  const flags = [];
  for (const ext of uniqueSorted(extensions)) {
    flags.push(`CREATE_EXTENSION:${ext}`);
  }
  if (triggers.length > 0) {
    flags.push(`CREATE_TRIGGER(${triggers.length})`);
  }
  if (droppedTriggers.length > 0) {
    flags.push(`DROP_TRIGGER(${droppedTriggers.length})`);
  }
  if (uniqueIndexes.length > 0) {
    flags.push(`CREATE_UNIQUE_INDEX(${uniqueIndexes.length})`);
  }
  if (uniqueConstraintCount > 0) {
    flags.push(`UNIQUE(${uniqueConstraintCount})`);
  }
  const uniqueAlterTables = uniqueSorted(alterTables);
  if (uniqueAlterTables.length > 0) {
    flags.push(`ALTER_TABLE:${uniqueAlterTables.join(",")}`);
  }
  if (hasTopLevelDataMutation) {
    flags.push("DATA_MUTATION");
  }
  if (!hasRollbackGuidance) {
    flags.push("NO_INLINE_ROLLBACK_COMMENT");
  }

  return {
    extensions: uniqueSorted(extensions),
    createdTables: uniqueSorted(createdTables),
    alterTables: uniqueAlterTables,
    triggers,
    droppedTriggers,
    uniqueIndexes,
    uniqueConstraintCount,
    hasUnique: uniqueIndexes.length > 0 || uniqueConstraintCount > 0,
    hasTopLevelDataMutation,
    hasRollbackGuidance,
    flags,
  };
}

export async function runOfflinePreflight(options = {}) {
  const migrationsDir = path.resolve(options.migrationsDir ?? DEFAULT_MIGRATIONS_DIR);
  const errors = [];
  let entries = [];

  try {
    entries = (await readdir(migrationsDir)).filter((name) => name.endsWith(".sql"));
  } catch {
    return {
      mode: "offline",
      readOnly: true,
      ok: false,
      targetRange: "0108-0117",
      expectedCount: TARGET_VERSIONS.length,
      foundCount: 0,
      contiguous: false,
      missingVersions: TARGET_VERSIONS.map(formatVersion),
      duplicateVersions: [],
      invalidFilenames: [],
      unexpectedPost0117Migrations: [],
      totalInventoryCount: 0,
      batches: TARGET_BATCHES.map((b) => ({ ...b, migrations: [] })),
      migrations: [],
      errors: ["MIGRATIONS_DIR_UNREADABLE"],
    };
  }

  const invalidFilenames = [];
  const byVersion = new Map();
  const duplicateVersions = new Set();
  const allParsed = [];

  for (const name of entries.sort()) {
    const match = MIGRATION_FILENAME_RE.exec(name);
    if (!match) {
      invalidFilenames.push(name);
      continue;
    }
    const version = Number(match[1]);
    const body = await readFile(path.join(migrationsDir, name), "utf8");
    const sha256 = createHash("sha256").update(body).digest("hex");
    const record = { id: name, version, versionLabel: formatVersion(version), body, sha256 };
    allParsed.push(record);
    if (byVersion.has(version)) {
      duplicateVersions.add(formatVersion(version));
    } else {
      byVersion.set(version, record);
    }
  }

  allParsed.sort((a, b) => a.version - b.version || a.id.localeCompare(b.id));

  if (invalidFilenames.length > 0) {
    errors.push(`INVALID_MIGRATION_FILENAMES:${invalidFilenames.join(",")}`);
  }
  if (duplicateVersions.size > 0) {
    errors.push(`DUPLICATE_MIGRATION_VERSIONS:${[...duplicateVersions].sort().join(",")}`);
  }

  // If pre-0108 migrations are present (as in the real repository), verify 0001..0107 prefix contiguity too.
  const preTarget = allParsed.filter((item) => item.version < TARGET_START_VERSION);
  if (preTarget.length > 0) {
    for (let expected = 1; expected < TARGET_START_VERSION; expected += 1) {
      if (!byVersion.has(expected)) {
        errors.push(`MISSING_PREDECESSOR_MIGRATION:${formatVersion(expected)}`);
        break;
      }
    }
  }

  const unexpectedPost0117Migrations = allParsed
    .filter((item) => item.version > TARGET_END_VERSION)
    .map((item) => item.id);
  if (unexpectedPost0117Migrations.length > 0) {
    errors.push(`UNEXPECTED_POST_0117_MIGRATIONS:${unexpectedPost0117Migrations.join(",")}`);
  }

  const missingVersions = [];
  const targetMigrations = [];

  for (const version of TARGET_VERSIONS) {
    const item = byVersion.get(version);
    if (!item) {
      missingVersions.push(formatVersion(version));
      continue;
    }
    const risks = scanMigrationSqlRisks(item.body);
    targetMigrations.push({
      id: item.id,
      version: item.version,
      versionLabel: item.versionLabel,
      batch: batchForVersion(item.version),
      sha256: item.sha256,
      risks,
    });
  }

  if (missingVersions.length > 0) {
    errors.push(`MISSING_TARGET_MIGRATIONS:${missingVersions.join(",")}`);
  }

  const contiguous =
    missingVersions.length === 0
    && duplicateVersions.size === 0
    && targetMigrations.length === TARGET_VERSIONS.length
    && targetMigrations.every((item, idx) => item.version === TARGET_START_VERSION + idx);

  if (!contiguous && missingVersions.length === 0) {
    errors.push("TARGET_SEQUENCE_NOT_CONTIGUOUS");
  }

  const batches = TARGET_BATCHES.map((batch) => {
    const migrations = targetMigrations.filter((item) => item.batch === batch.id);
    return {
      id: batch.id,
      label: batch.label,
      expectedVersions: batch.versions.map(formatVersion),
      complete: migrations.length === batch.versions.length,
      migrations,
    };
  });

  const ok = errors.length === 0 && contiguous;

  return {
    mode: "offline",
    readOnly: true,
    ok,
    targetRange: "0108-0117",
    expectedCount: TARGET_VERSIONS.length,
    foundCount: targetMigrations.length,
    contiguous,
    missingVersions,
    duplicateVersions: [...duplicateVersions].sort(),
    invalidFilenames,
    unexpectedPost0117Migrations,
    totalInventoryCount: allParsed.length,
    allInventory: allParsed.map(({ id, version, versionLabel, sha256 }) => ({
      id,
      version,
      versionLabel,
      sha256,
    })),
    batches,
    migrations: targetMigrations,
    errors,
  };
}

async function defaultSqlFactory(databaseUrl) {
  const { default: postgres } = await import("postgres");
  return postgres(databaseUrl, {
    max: 1,
    connect_timeout: 10,
    idle_timeout: 5,
    onnotice: () => {},
    connection: {
      application_name: "aistudy-preflight-0108-0117-readonly",
      default_transaction_read_only: true,
      lock_timeout: 5000,
      statement_timeout: 15000,
    },
  });
}

export async function inspectDatabaseReadOnly(sql, offlineReport, secrets = []) {
  const conn = typeof sql.reserve === "function" ? await sql.reserve() : sql;
  let began = false;

  try {
    await conn.unsafe("BEGIN TRANSACTION READ ONLY");
    began = true;

    const [txRow] = await conn.unsafe("SHOW transaction_read_only");
    if (txRow?.transaction_read_only !== "on") {
      throw new Error("Database session did not confirm transaction_read_only=on");
    }

    const [verRow] = await conn.unsafe(
      "SELECT current_setting('server_version') AS server_version, current_setting('server_version_num')::int AS server_version_num",
    );

    const [regRow] = await conn.unsafe(
      "SELECT to_regclass('schema_migrations')::text AS regclass",
    );
    const schemaMigrationsExists = Boolean(regRow?.regclass);

    const registryRows = schemaMigrationsExists
      ? await conn.unsafe(
          "SELECT id, checksum, verification_state FROM schema_migrations ORDER BY id ASC",
        )
      : [];

    const [extRow] = await conn.unsafe(
      `SELECT
        (SELECT default_version FROM pg_available_extensions WHERE name = 'btree_gist') AS default_version,
        (SELECT installed_version FROM pg_available_extensions WHERE name = 'btree_gist') AS installed_version,
        EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'btree_gist') AS installed`,
    );

    const [tableRow] = await conn.unsafe(
      "SELECT to_regclass('workspaces')::text AS workspaces_regclass, to_regclass('users')::text AS users_regclass",
    );

    let workspacesCheck = {
      tableExists: Boolean(tableRow?.workspaces_regclass),
      duplicateIdOwnerGroups: 0,
      nullKeyRows: 0,
      duplicateOwnerGroups: 0,
      orphanOwnerRows: 0,
      v3ConstraintExists: false,
    };

    if (workspacesCheck.tableExists) {
      const [wsRow] = await conn.unsafe(
        `SELECT
          (SELECT count(*)::int FROM (
            SELECT id, owner_user_id FROM workspaces GROUP BY id, owner_user_id HAVING count(*) > 1
          ) dup_pair) AS duplicate_id_owner_groups,
          (SELECT count(*)::int FROM workspaces WHERE id IS NULL OR owner_user_id IS NULL) AS null_key_rows,
          (SELECT count(*)::int FROM (
            SELECT owner_user_id FROM workspaces WHERE owner_user_id IS NOT NULL GROUP BY owner_user_id HAVING count(*) > 1
          ) dup_owner) AS duplicate_owner_groups,
          EXISTS (
            SELECT 1 FROM pg_constraint
            WHERE conrelid = to_regclass('workspaces') AND conname = 'v3_workspaces_id_owner_key'
          ) AS v3_constraint_exists`,
      );

      let orphanOwnerRows = 0;
      if (tableRow?.users_regclass) {
        const [orphanRow] = await conn.unsafe(
          "SELECT count(*)::int AS orphan_owner_rows FROM workspaces w LEFT JOIN users u ON u.id = w.owner_user_id WHERE u.id IS NULL",
        );
        orphanOwnerRows = Number(orphanRow?.orphan_owner_rows ?? 0);
      }

      workspacesCheck = {
        tableExists: true,
        duplicateIdOwnerGroups: Number(wsRow?.duplicate_id_owner_groups ?? 0),
        nullKeyRows: Number(wsRow?.null_key_rows ?? 0),
        duplicateOwnerGroups: Number(wsRow?.duplicate_owner_groups ?? 0),
        orphanOwnerRows,
        v3ConstraintExists: Boolean(wsRow?.v3_constraint_exists),
      };
    }

    const knownById = new Map(
      (offlineReport.allInventory ?? offlineReport.migrations).map((item) => [item.id, item]),
    );
    const orderedRows = [...registryRows].sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const appliedSet = new Set(orderedRows.map((row) => String(row.id)));

    const unknownRegistryIds = [];
    const checksumDriftIds = [];
    const invalidVerificationIds = [];

    for (const row of orderedRows) {
      const rawId = String(row.id);
      const safeId = sanitizeMigrationIdentifier(rawId, secrets);
      const state = row.verification_state;
      if (state !== "verified" && state !== "legacy-unverified") {
        invalidVerificationIds.push(safeId);
      }
      const known = knownById.get(rawId);
      if (!known) {
        unknownRegistryIds.push(safeId);
        continue;
      }
      if (state === "verified" && row.checksum !== known.sha256) {
        checksumDriftIds.push(safeId);
      }
    }

    const fullInventory = offlineReport.allInventory ?? [];
    let historyGap = false;
    if (fullInventory.length >= orderedRows.length) {
      historyGap = orderedRows.some((row, idx) => row.id !== fullInventory[idx]?.id);
    }

    const maxRow = orderedRows.length > 0 ? orderedRows[orderedRows.length - 1] : null;
    const maxVersionMatch = maxRow ? MIGRATION_FILENAME_RE.exec(String(maxRow.id)) : null;
    const maxVersion = maxVersionMatch ? Number(maxVersionMatch[1]) : null;

    const appliedTargetMigrations = offlineReport.migrations
      .filter((item) => appliedSet.has(item.id))
      .map((item) => item.id);
    const pendingTargetMigrations = offlineReport.migrations
      .filter((item) => !appliedSet.has(item.id))
      .map((item) => item.id);

    const btreeGist = {
      available: Boolean(extRow?.default_version || extRow?.installed),
      installed: Boolean(extRow?.installed),
      defaultVersion: extRow?.default_version ? redactSensitiveText(String(extRow.default_version), secrets) : null,
      installedVersion: extRow?.installed_version ? redactSensitiveText(String(extRow.installed_version), secrets) : null,
    };

    const migration0113Pending = pendingTargetMigrations.some((id) => id.startsWith("0113_"));
    const migration0113Applied = appliedTargetMigrations.some((id) => id.startsWith("0113_"));

    const blockers = [];
    if (!schemaMigrationsExists) {
      blockers.push("SCHEMA_MIGRATIONS_MISSING");
    } else if (orderedRows.length === 0 || maxVersion === null) {
      blockers.push("SCHEMA_MIGRATIONS_EMPTY");
    } else if (maxVersion < 107) {
      blockers.push(`WATERMARK_BELOW_0107:${formatVersion(maxVersion)}`);
    }
    if (unknownRegistryIds.length > 0) blockers.push(`UNKNOWN_REGISTRY_IDS:${unknownRegistryIds.join(",")}`);
    if (checksumDriftIds.length > 0) blockers.push(`CHECKSUM_DRIFT:${checksumDriftIds.join(",")}`);
    if (invalidVerificationIds.length > 0) blockers.push(`INVALID_VERIFICATION_STATE:${invalidVerificationIds.join(",")}`);
    if (historyGap) blockers.push("MIGRATION_HISTORY_GAP");
    if (migration0113Pending && !btreeGist.available) {
      blockers.push("BTREE_GIST_UNAVAILABLE");
    }
    if (!workspacesCheck.tableExists) {
      blockers.push("WORKSPACES_TABLE_MISSING");
    } else {
      if (workspacesCheck.duplicateIdOwnerGroups > 0) {
        blockers.push(`WORKSPACES_DUPLICATE_ID_OWNER_GROUPS:${workspacesCheck.duplicateIdOwnerGroups}`);
      }
      if (workspacesCheck.nullKeyRows > 0) {
        blockers.push(`WORKSPACES_NULL_KEY_ROWS:${workspacesCheck.nullKeyRows}`);
      }
      if (workspacesCheck.duplicateOwnerGroups > 0) {
        blockers.push(`WORKSPACES_DUPLICATE_OWNER_GROUPS:${workspacesCheck.duplicateOwnerGroups}`);
      }
      if (workspacesCheck.orphanOwnerRows > 0) {
        blockers.push(`WORKSPACES_ORPHAN_OWNER_ROWS:${workspacesCheck.orphanOwnerRows}`);
      }
      if (migration0113Pending && workspacesCheck.v3ConstraintExists) {
        blockers.push("WORKSPACES_V3_CONSTRAINT_PREEXISTS_BEFORE_0113");
      }
      if (migration0113Applied && !workspacesCheck.v3ConstraintExists) {
        blockers.push("WORKSPACES_V3_CONSTRAINT_MISSING_AFTER_0113");
      }
    }

    return {
      ok: blockers.length === 0,
      readOnlyTransactionConfirmed: true,
      connection: {
        endpoint: "postgres://[REDACTED]",
      },
      postgres: {
        serverVersion: redactSensitiveText(verRow?.server_version ?? "unknown", secrets),
        serverVersionNum: Number(verRow?.server_version_num ?? 0),
      },
      registry: {
        exists: schemaMigrationsExists,
        appliedCount: orderedRows.length,
        maxWatermark: maxRow ? sanitizeMigrationIdentifier(maxRow.id, secrets) : null,
        maxVersion,
        historyContiguous: !historyGap,
        unknownRegistryIds,
        checksumDriftIds,
        invalidVerificationIds,
        appliedTargetMigrations,
        pendingTargetMigrations,
      },
      btreeGist,
      workspaces: workspacesCheck,
      blockers,
    };
  } finally {
    if (began) {
      try {
        await conn.unsafe("ROLLBACK");
      } catch {
        // Ignore rollback cleanup errors on dropped sockets.
      }
    }
    if (typeof conn.release === "function") {
      try {
        conn.release();
      } catch {
        // Ignore release errors.
      }
    }
  }
}

export async function runOnlinePreflight(options = {}) {
  const { migrationsDir, databaseUrl, sqlFactory = defaultSqlFactory } = options;
  const secrets = typeof databaseUrl === "string" && databaseUrl ? [databaseUrl] : [];
  const offline = await runOfflinePreflight({ migrationsDir });

  if (typeof databaseUrl !== "string" || databaseUrl.trim() === "") {
    return {
      ...offline,
      mode: "online",
      ok: false,
      online: null,
      errors: [...offline.errors, "DATABASE_URL_MISSING"],
    };
  }

  let sql;
  try {
    sql = await sqlFactory(databaseUrl.trim());
    const online = await inspectDatabaseReadOnly(sql, offline, secrets);
    const errors = [...offline.errors, ...online.blockers];
    const { allInventory: _omitInventory, ...publicOffline } = offline;
    return {
      ...publicOffline,
      mode: "online",
      ok: offline.ok && online.ok,
      online,
      errors,
    };
  } catch (error) {
    const safeMsg = formatRedactedDriverError(error, secrets);
    const { allInventory: _omitInventory, ...publicOffline } = offline;
    return {
      ...publicOffline,
      mode: "online",
      ok: false,
      online: null,
      errors: [...offline.errors, `ONLINE_PREFLIGHT_FAILED:${safeMsg}`],
    };
  } finally {
    if (sql && typeof sql.end === "function") {
      try {
        await sql.end({ timeout: 5 });
      } catch {
        // Ignore pool close errors.
      }
    }
  }
}

export function stripInternalFields(report) {
  const { allInventory: _omitInventory, ...rest } = report;
  return rest;
}

export function formatMarkdownReport(report) {
  const lines = [
    "# Migration Preflight Report (`0108` -> `0117`)",
    "",
    `- **Mode:** \`${report.mode}\` (readOnly=\`${report.readOnly}\`)`,
    `- **Overall Status:** ${report.ok ? "PASS" : "FAIL"}`,
    `- **Target Migrations Found:** ${report.foundCount}/${report.expectedCount} (contiguous=\`${report.contiguous}\`)`,
  ];

  if (report.missingVersions.length > 0) {
    lines.push(`- **Missing Target Versions:** ${report.missingVersions.map((v) => `\`${v}\``).join(", ")}`);
  }
  if (report.unexpectedPost0117Migrations.length > 0) {
    lines.push(
      `- **Unexpected Post-0117 Migrations:** ${report.unexpectedPost0117Migrations.map((id) => `\`${id}\``).join(", ")}`,
    );
  }

  lines.push("", "## Launch Batches", "");
  for (const batch of report.batches) {
    lines.push(`### ${batch.label} (\`${batch.id}\`) — complete=\`${batch.complete}\``);
    lines.push("");
    lines.push("| Migration | SHA-256 | Rollback Comment | Key Risks |");
    lines.push("| --- | --- | --- | --- |");
    for (const mig of batch.migrations) {
      const riskSummary = mig.risks.flags.length > 0 ? mig.risks.flags.join(", ") : "none";
      lines.push(
        `| \`${mig.id}\` | \`${mig.sha256.slice(0, 16)}...\` | ${mig.risks.hasRollbackGuidance ? "yes" : "no"} | ${riskSummary} |`,
      );
    }
    lines.push("");
  }

  if (report.mode === "online" && report.online) {
    const { online } = report;
    lines.push("## Online Read-Only Database Verification", "");
    lines.push(`- **Read-Only Transaction:** \`${online.readOnlyTransactionConfirmed}\``);
    lines.push(`- **PostgreSQL Server Version:** \`${online.postgres.serverVersion}\``);
    lines.push(`- **Current Max Watermark:** \`${online.registry.maxWatermark ?? "(none)"}\` (applied=${online.registry.appliedCount})`);
    lines.push(
      `- **Applied in 0108-0117 (${online.registry.appliedTargetMigrations.length}):** ${
        online.registry.appliedTargetMigrations.length > 0
          ? online.registry.appliedTargetMigrations.map((id) => `\`${id}\``).join(", ")
          : "none"
      }`,
    );
    lines.push(
      `- **Pending in 0108-0117 (${online.registry.pendingTargetMigrations.length}):** ${
        online.registry.pendingTargetMigrations.length > 0
          ? online.registry.pendingTargetMigrations.map((id) => `\`${id}\``).join(", ")
          : "none"
      }`,
    );
    lines.push(
      `- **Extension \`btree_gist\`:** available=\`${online.btreeGist.available}\`, installed=\`${online.btreeGist.installed}\`, defaultVersion=\`${online.btreeGist.defaultVersion ?? "n/a"}\``,
    );
    lines.push(
      `- **\`workspaces\` Uniqueness & FK Preflight:** tableExists=\`${online.workspaces.tableExists}\`, duplicate(id,owner)=\`${online.workspaces.duplicateIdOwnerGroups}\`, duplicate(owner)=\`${online.workspaces.duplicateOwnerGroups}\`, nullKeys=\`${online.workspaces.nullKeyRows}\`, orphanOwners=\`${online.workspaces.orphanOwnerRows}\`, v3ConstraintExists=\`${online.workspaces.v3ConstraintExists}\``,
    );
    lines.push("");
  }

  if (report.errors.length > 0) {
    lines.push("## Blockers / Errors", "");
    for (const err of report.errors) {
      lines.push(`- \`${err}\``);
    }
    lines.push("");
  }

  return `${lines.join("\n").trimEnd()}\n`;
}

export function parseCliArgs(argv, env = process.env) {
  let offlineFlag = false;
  let json = false;
  let help = false;
  let databaseUrl;
  let envVarName;
  let migrationsDir;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--offline") {
      offlineFlag = true;
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "--database-url") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error("--database-url requires a value");
      }
      databaseUrl = next;
      i += 1;
    } else if (arg === "--env-var") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--") || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(next)) {
        throw new Error("--env-var requires a valid environment variable name");
      }
      envVarName = next;
      i += 1;
    } else if (arg === "--migrations-dir") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error("--migrations-dir requires a directory path");
      }
      migrationsDir = next;
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${redactSensitiveText(arg)}`);
    }
  }

  const onlineRequested = Boolean(databaseUrl !== undefined || envVarName !== undefined);
  if (offlineFlag && onlineRequested) {
    throw new Error("Cannot combine --offline with --database-url or --env-var");
  }
  if (databaseUrl !== undefined && envVarName !== undefined) {
    throw new Error("Specify either --database-url or --env-var, not both");
  }

  let resolvedUrl;
  if (databaseUrl !== undefined) {
    resolvedUrl = databaseUrl;
  } else if (envVarName !== undefined) {
    resolvedUrl = env[envVarName] ?? "";
    if (resolvedUrl.trim() === "") {
      throw new Error(`Environment variable ${envVarName} is not set or empty`);
    }
  }

  return {
    help,
    mode: onlineRequested ? "online" : "offline",
    json,
    databaseUrl: resolvedUrl,
    migrationsDir,
  };
}

export function usageText() {
  return [
    "Usage:",
    "  node scripts/migration-preflight-0108-0117.mjs [--offline] [--json] [--migrations-dir <dir>]",
    "  node scripts/migration-preflight-0108-0117.mjs --env-var DATABASE_URL [--json]",
    "  node scripts/migration-preflight-0108-0117.mjs --database-url <url> [--json]",
    "",
    "Read-only preflight for AIstudy launch batches 0108 -> 0117.",
    "Never mutates database state or prints connection credentials.",
    "",
  ].join("\n");
}

export async function runPreflightCli(argv = process.argv.slice(2), env = process.env, deps = {}) {
  let parsed;
  try {
    parsed = parseCliArgs(argv, env);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    const argvUrls = argv.filter((arg) => typeof arg === "string" && /postgres(?:ql)?:\/\//i.test(arg));
    return {
      exitCode: 2,
      stdout: "",
      stderr: `migration-preflight-0108-0117: ${redactSensitiveText(msg, argvUrls)}\n`,
    };
  }

  if (parsed.help) {
    return { exitCode: 0, stdout: usageText(), stderr: "" };
  }

  // Offline mode never inspects or touches environment variables.
  const rawReport =
    parsed.mode === "online"
      ? await runOnlinePreflight({
          migrationsDir: parsed.migrationsDir,
          databaseUrl: parsed.databaseUrl,
          sqlFactory: deps.sqlFactory,
        })
      : await runOfflinePreflight({ migrationsDir: parsed.migrationsDir });

  const publicReport = stripInternalFields(rawReport);
  const stdout = parsed.json
    ? `${JSON.stringify(publicReport, null, 2)}\n`
    : formatMarkdownReport(publicReport);

  return {
    exitCode: publicReport.ok ? 0 : 1,
    stdout,
    stderr: "",
    report: publicReport,
  };
}

async function main() {
  const result = await runPreflightCli(process.argv.slice(2), process.env);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.stdout) process.stdout.write(result.stdout);
  process.exitCode = result.exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    const msg = error instanceof Error ? error.message : String(error);
    process.stderr.write(`migration-preflight-0108-0117: ${redactSensitiveText(msg)}\n`);
    process.exitCode = 1;
  });
}
