#!/usr/bin/env node
/**
 * Deterministic LPT (Longest Processing Time first) balanced sharding for
 * tests/integration (excluding tests/integration/handler).
 *
 * Uses file byte size as a deterministic cross-platform weight with lexical
 * POSIX path tie-breaking so large integration files are spread evenly across
 * shards while guaranteeing 100% file coverage with zero overlap.
 */
import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const EXCLUDED_DIRS = new Set(["handler", "node_modules", "dist", ".next", "coverage"]);

export function parseShardSpec(spec) {
  if (typeof spec !== "string" || !/^\d+\/\d+$/.test(spec)) {
    throw new Error(`Invalid shard spec "${spec}": expected "<index>/<total>" (e.g. 1/8)`);
  }
  const [rawIndex, rawTotal] = spec.split("/");
  const index = Number(rawIndex);
  const total = Number(rawTotal);
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(total) || total < 1 || index < 1 || index > total) {
    throw new Error(`Shard spec out of range "${spec}": require 1 <= index <= total`);
  }
  return { index, total };
}

export function discoverIntegrationTests(rootDir = DEFAULT_ROOT) {
  const baseDir = path.join(rootDir, "tests", "integration");
  const results = [];

  function walk(dir) {
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (EXCLUDED_DIRS.has(entry.name)) continue;
        walk(path.join(dir, entry.name));
      } else if (entry.isFile() && entry.name.endsWith(".test.ts")) {
        const abs = path.join(dir, entry.name);
        const rel = path.relative(rootDir, abs).split(path.sep).join("/");
        const size = statSync(abs).size;
        results.push({ path: rel, weight: Math.max(1, size) });
      }
    }
  }

  walk(baseDir);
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

export function selectIntegrationShard(spec, rootDir = DEFAULT_ROOT) {
  const { index, total } = parseShardSpec(spec);
  const files = discoverIntegrationTests(rootDir);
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
  const spec = process.argv[2];
  const files = selectIntegrationShard(spec);
  process.stdout.write(`${files.join("\n")}\n`);
}
