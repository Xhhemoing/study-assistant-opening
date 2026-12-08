#!/usr/bin/env node
/**
 * Deterministic LPT (Longest Processing Time first) balanced sharding for
 * tests/integration (excluding top-level tests/integration/handler/**).
 *
 * Supports isolating Python/Docling parser integration files via:
 *   --exclude-parser  select only pure-Node integration tests (no Python/HF setup needed)
 *   --parser-only     select only Python/Docling-dependent integration tests
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SHARED_EXCLUDED_DIRS = new Set(["node_modules", "dist", ".next", "coverage"]);

export const PARSER_INTEGRATION_TESTS = new Set([
  "tests/integration/opening-parse-job.test.ts",
  "tests/integration/opening-parser-health-segments.repository.test.ts",
  "tests/integration/opening-parser-health-shutdown.test.ts",
]);

export function parseShardSpec(spec) {
  if (typeof spec !== "string" || !/^\d+\/\d+$/.test(spec)) {
    throw new Error(`Invalid shard spec "${spec}": expected "<index>/<total>" (e.g. 1/4)`);
  }
  const [rawIndex, rawTotal] = spec.split("/");
  const index = Number(rawIndex);
  const total = Number(rawTotal);
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(total) || total < 1 || index < 1 || index > total) {
    throw new Error(`Shard spec out of range "${spec}": require 1 <= index <= total`);
  }
  return { index, total };
}

export function computeNormalizedWeight(content) {
  const lf = content.replaceAll("\r\n", "\n");
  const lfBytes = Buffer.byteLength(lf, "utf8");
  const itEachCount = (lf.match(/\b(?:it|test)\.each\s*\(/g) ?? []).length;
  const itCount = (lf.match(/\b(?:it|test)\s*\(/g) ?? []).length;
  return Math.max(1, lfBytes + itCount * 800 + itEachCount * 4000);
}

export function discoverIntegrationTests(rootDir = DEFAULT_ROOT, options = {}) {
  const mode = options.mode ?? "all";
  if (mode !== "all" && mode !== "exclude-parser" && mode !== "parser-only") {
    throw new Error(`Invalid discovery mode "${mode}"`);
  }
  const baseDir = path.join(rootDir, "tests", "integration");
  const results = [];

  function walk(dir, relFromIntegration) {
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const relChild = relFromIntegration ? `${relFromIntegration}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (SHARED_EXCLUDED_DIRS.has(entry.name)) continue;
        // Match vitest.config.ts exclude: "**/tests/integration/handler/**" (top-level handler only).
        if (relChild === "handler") continue;
        walk(path.join(dir, entry.name), relChild);
      } else if (entry.isFile() && entry.name.endsWith(".test.ts")) {
        const abs = path.join(dir, entry.name);
        const rel = `tests/integration/${relChild}`;
        const isParser = PARSER_INTEGRATION_TESTS.has(rel);
        if (mode === "exclude-parser" && isParser) continue;
        if (mode === "parser-only" && !isParser) continue;
        const weight = computeNormalizedWeight(readFileSync(abs, "utf8"));
        results.push({ path: rel, weight });
      }
    }
  }

  walk(baseDir, "");
  results.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return results;
}

export function partitionIntegrationTests(files, total) {
  if (!Number.isSafeInteger(total) || total < 1) {
    throw new Error(`Invalid shard total: ${total}`);
  }
  const buckets = Array.from({ length: total }, () => ({ load: 0, files: [] }));
  // Sort heaviest first; lexical path tie-break guarantees cross-OS determinism.
  const ordered = [...files].sort((a, b) => {
    if (b.weight !== a.weight) return b.weight - a.weight;
    return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
  });

  for (const item of ordered) {
    let best = 0;
    for (let i = 1; i < buckets.length; i += 1) {
      if (
        buckets[i].load < buckets[best].load ||
        (buckets[i].load === buckets[best].load && buckets[i].files.length < buckets[best].files.length)
      ) {
        best = i;
      }
    }
    buckets[best].files.push(item.path);
    buckets[best].load += item.weight;
  }

  for (const bucket of buckets) {
    bucket.files.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }
  return buckets;
}

export function selectIntegrationShard(spec, rootDir = DEFAULT_ROOT, options = {}) {
  const { index, total } = parseShardSpec(spec);
  const files = discoverIntegrationTests(rootDir, options);
  if (files.length < total) {
    throw new Error(`Discovered ${files.length} integration test files, fewer than ${total} shards`);
  }
  const buckets = partitionIntegrationTests(files, total);
  const selected = buckets[index - 1].files;
  if (selected.length === 0) {
    throw new Error(`Shard ${spec} resolved to zero integration test files`);
  }
  return selected;
}

function isMain() {
  if (!process.argv[1]) return false;
  return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMain()) {
  const argv = process.argv.slice(2);
  let mode = "all";
  let spec;
  for (const arg of argv) {
    if (arg === "--exclude-parser") mode = "exclude-parser";
    else if (arg === "--parser-only") mode = "parser-only";
    else spec = arg;
  }
  const files = selectIntegrationShard(spec, DEFAULT_ROOT, { mode });
  process.stdout.write(`${files.join("\n")}\n`);
}
