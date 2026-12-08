#!/usr/bin/env node
/**
 * Lock-free <10s local inner loop (Windows + Linux).
 *
 * Collects the union of committed branch changes (against feat/opening-release)
 * plus staged, unstaged, and untracked files, then runs:
 *   1. eslint --cache on changed JS/TS source files
 *   2. incremental typecheck on impacted workspaces (--changed --jobs 2 --no-heavy)
 *   3. vitest related on changed TS/TSX files (--project unit --passWithNoTests)
 *
 * Usage: node scripts/fast-check.mjs [--unit-only] [--base REF]
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { collectChangedFiles, runTypecheck } from "./typecheck.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "package.json"));
const LINTABLE_EXT = /\.(?:[cm]?js|[cm]?ts|tsx)$/i;
const UNIT_RELATED_RE = /^(?:apps|packages)\/[^/]+\/src\/.*\.(?:ts|tsx)$/i;

function parseArgs(argv) {
  const opts = { unitOnly: false, base: "" };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--unit-only") opts.unitOnly = true;
    else if (arg === "--base") opts.base = argv[++i] ?? "";
    else throw new Error(`unknown argument: ${arg}`);
  }
  return opts;
}

function runNodeBin(binPath, args) {
  const res = spawnSync(process.execPath, [binPath, ...args], { cwd: root, stdio: "inherit" });
  return res.status ?? 1;
}

async function main() {
  const started = Date.now();
  const opts = parseArgs(process.argv.slice(2));
  const changed = collectChangedFiles(root, opts.base);
  const existing = changed.filter((rel) => existsSync(path.join(root, rel)));

  if (existing.length === 0) {
    console.log("[check:fast] No changed files detected; nothing to run.");
    return 0;
  }

  const timings = [];

  if (!opts.unitOnly) {
    const lintFiles = existing.filter(
      (rel) => LINTABLE_EXT.test(rel) && !rel.startsWith(".agents/") && !rel.startsWith("docs/"),
    );
    if (lintFiles.length > 0) {
      const t0 = Date.now();
      mkdirSync(path.join(root, ".local"), { recursive: true });
      const eslintBin = path.join(path.dirname(require.resolve("eslint/package.json")), "bin", "eslint.js");
      console.error(`[check:fast] eslint (${lintFiles.length} files)`);
      const code = runNodeBin(eslintBin, [
        "--cache",
        "--cache-location",
        path.join(root, ".local", "eslintcache"),
        "--no-warn-ignored",
        ...lintFiles,
      ]);
      timings.push(`eslint=${((Date.now() - t0) / 1000).toFixed(2)}s`);
      if (code !== 0) return code;
    }

    const t1 = Date.now();
    const tcArgs = ["--changed", "--jobs", "2", "--no-heavy", ...(opts.base ? ["--base", opts.base] : [])];
    const tcCode = await runTypecheck(tcArgs);
    timings.push(`typecheck=${((Date.now() - t1) / 1000).toFixed(2)}s`);
    if (tcCode !== 0) return tcCode;
  }

  const unitTargets = existing.filter((rel) => UNIT_RELATED_RE.test(rel));
  if (unitTargets.length > 0) {
    const t2 = Date.now();
    const vitestBin = path.join(path.dirname(require.resolve("vitest/package.json")), "vitest.mjs");
    console.error(`[check:fast] vitest related (${unitTargets.length} files)`);
    const code = runNodeBin(vitestBin, [
      "related",
      ...unitTargets,
      "--run",
      "--project",
      "unit",
      "--passWithNoTests",
    ]);
    timings.push(`unit=${((Date.now() - t2) / 1000).toFixed(2)}s`);
    if (code !== 0) return code;
  } else {
    console.error("[check:fast] no apps/*/src or packages/*/src TS files changed; skipping vitest related");
  }

  const totalSec = ((Date.now() - started) / 1000).toFixed(2);
  console.log(`[check:fast] PASS total=${totalSec}s (${timings.join(", ") || "no-op"})`);
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(`[check:fast] ${err.message}`);
    process.exit(2);
  });
