#!/usr/bin/env node
/**
 * Single typecheck orchestration entry (Windows + Linux).
 *
 * Check set is derived from configuration only, identically on every platform:
 *   - every workspace (root package.json "workspaces" globs, in glob order then name)
 *     whose package.json defines a "typecheck" script -> `tsc -p tsconfig.json --noEmit`
 *     run with cwd = that workspace;
 *   - plus root-level projects listed in package.json "aistudy.typecheck.extraProjects".
 *
 * Resource policy: full runs take the heavy-task slot ONCE (by re-executing through
 * scripts/run-heavy.mjs unless HERMES_HEAVY_LOCK_HELD=1 or --no-heavy is passed).
 * Incremental build info is persisted under .local/tsbuildinfo/ (ignored by Git).
 *
 * Usage: node scripts/typecheck.mjs [--list] [--changed] [--base REF] [--no-heavy] [--jobs N] [--timeout-ms MS]
 *        env: TYPECHECK_JOBS, TYPECHECK_TIMEOUT_MS
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { killTree } from "./run-heavy.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SIGNAL_EXIT = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 };
const DEFAULT_BASE_REFS = ["study-assistant-opening/feat/opening-release", "origin/feat/opening-release", "feat/opening-release"];

function expandWorkspaceGlob(rootDir, pattern) {
  const parts = pattern.split("/");
  if (parts.length !== 2 || parts[1] !== "*") return existsSync(path.join(rootDir, pattern)) ? [pattern] : [];
  const base = path.join(rootDir, parts[0]);
  if (!existsSync(base)) return [];
  return readdirSync(base, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .map((name) => `${parts[0]}/${name}`);
}

/** Derived check set; paths are POSIX-style relative to the repo root. */
export function deriveTypecheckSet(rootDir = root) {
  const pkg = JSON.parse(readFileSync(path.join(rootDir, "package.json"), "utf8"));
  const set = [];
  for (const pattern of pkg.workspaces ?? []) {
    for (const dir of expandWorkspaceGlob(rootDir, pattern)) {
      const manifest = path.join(rootDir, dir, "package.json");
      if (!existsSync(manifest)) continue;
      const parsed = JSON.parse(readFileSync(manifest, "utf8"));
      const scripts = parsed.scripts ?? {};
      if (scripts.typecheck && existsSync(path.join(rootDir, dir, "tsconfig.json"))) {
        set.push({
          name: dir,
          packageName: parsed.name ?? dir,
          cwd: dir,
          project: "tsconfig.json",
          deps: [
            ...Object.keys(parsed.dependencies ?? {}),
            ...Object.keys(parsed.devDependencies ?? {}),
            ...Object.keys(parsed.peerDependencies ?? {}),
          ],
        });
      }
    }
  }
  for (const project of pkg.aistudy?.typecheck?.extraProjects ?? []) {
    set.push({ name: project, packageName: project, cwd: ".", project, deps: [] });
  }
  return set;
}

function runGitLines(args, cwd = root) {
  const res = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (res.status !== 0) return [];
  return res.stdout
    .split(/\r?\n/)
    .map((line) => line.trim().replaceAll("\\", "/"))
    .filter(Boolean);
}

export function resolveDefaultBaseRef(cwd = root, explicitBase = "") {
  if (explicitBase) return explicitBase;
  for (const candidate of DEFAULT_BASE_REFS) {
    const check = spawnSync("git", ["rev-parse", "--verify", "--quiet", candidate], { cwd, encoding: "utf8" });
    if (check.status === 0) return candidate;
  }
  return "";
}

/** Collect union of branch-committed + staged + unstaged + untracked changed paths. */
export function collectChangedFiles(cwd = root, explicitBase = "") {
  const files = new Set();
  const base = resolveDefaultBaseRef(cwd, explicitBase);
  if (base) {
    for (const f of runGitLines(["diff", "--name-only", `${base}...HEAD`], cwd)) files.add(f);
  }
  for (const f of runGitLines(["diff", "--name-only"], cwd)) files.add(f);
  for (const f of runGitLines(["diff", "--name-only", "--cached"], cwd)) files.add(f);
  for (const f of runGitLines(["ls-files", "--others", "--exclude-standard"], cwd)) files.add(f);
  return [...files].sort();
}

/** Filter typecheck tasks to those impacted by changedFiles (plus transitive workspace dependents). */
export function filterChangedTasks(tasks, changedFiles) {
  if (changedFiles.length === 0) return [];
  const rootConfigChanged = changedFiles.some(
    (f) => f === "package.json" || f === "package-lock.json" || f === "tsconfig.base.json" || f === "tsconfig.json",
  );
  if (rootConfigChanged) return tasks;

  const affectedNames = new Set();
  for (const file of changedFiles) {
    for (const task of tasks) {
      if (task.cwd !== "." && (file === task.cwd || file.startsWith(`${task.cwd}/`))) {
        affectedNames.add(task.name);
      } else if (task.project === "tsconfig.e2e.json" && (file.startsWith("tests/e2e/") || file === "tsconfig.e2e.json")) {
        affectedNames.add(task.name);
      }
    }
  }
  if (affectedNames.size === 0) return [];

  // Propagate to transitive workspace dependents via packageName -> deps edges.
  let expanded = true;
  while (expanded) {
    expanded = false;
    const affectedPkgNames = new Set(tasks.filter((t) => affectedNames.has(t.name)).map((t) => t.packageName));
    for (const task of tasks) {
      if (affectedNames.has(task.name)) continue;
      if (task.deps?.some((dep) => affectedPkgNames.has(dep))) {
        affectedNames.add(task.name);
        expanded = true;
      }
    }
  }

  return tasks.filter((t) => affectedNames.has(t.name));
}

const LOW_MEM_SINGLE_JOB_BYTES = 3.5 * 1024 * 1024 * 1024;

export function defaultTypecheckJobs(freeBytes = os.freemem()) {
  return freeBytes < LOW_MEM_SINGLE_JOB_BYTES ? 1 : 2;
}

function parseArgs(argv) {
  const opts = {
    list: false,
    changed: false,
    base: "",
    noHeavy: false,
    jobs: Number(process.env.TYPECHECK_JOBS ?? defaultTypecheckJobs()),
    timeoutMs: Number(process.env.TYPECHECK_TIMEOUT_MS ?? 0),
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--list") opts.list = true;
    else if (arg === "--changed") opts.changed = true;
    else if (arg === "--base") opts.base = argv[++i] ?? "";
    else if (arg === "--no-heavy") opts.noHeavy = true;
    else if (arg === "--jobs") opts.jobs = Number(argv[++i]);
    else if (arg === "--timeout-ms") opts.timeoutMs = Number(argv[++i]);
    else throw new Error(`unknown argument: ${arg}`);
  }
  if (!Number.isInteger(opts.jobs) || opts.jobs < 1) throw new Error("--jobs must be a positive integer");
  if (!Number.isFinite(opts.timeoutMs) || opts.timeoutMs < 0) throw new Error("--timeout-ms must be >= 0");
  return opts;
}

function tscCommand(task) {
  // Override via TYPECHECK_TSC_CMD (JSON array) is for tests only.
  if (process.env.TYPECHECK_TSC_CMD) return [...JSON.parse(process.env.TYPECHECK_TSC_CMD), task.name];
  const tsc = createRequire(path.join(root, "package.json")).resolve("typescript/bin/tsc");
  const buildInfoDir = path.join(root, ".local", "tsbuildinfo");
  mkdirSync(buildInfoDir, { recursive: true });
  const safeName = task.name.replace(/[^a-zA-Z0-9._-]+/g, "_");
  const buildInfoFile = path.join(buildInfoDir, `${safeName}.tsbuildinfo`);
  return [process.execPath, tsc, "-p", task.project, "--noEmit", "--incremental", "--tsBuildInfoFile", buildInfoFile];
}

export async function runTypecheck(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  let tasks = deriveTypecheckSet();
  if (opts.changed) {
    const changedFiles = collectChangedFiles(root, opts.base);
    tasks = filterChangedTasks(tasks, changedFiles);
    if (tasks.length === 0) {
      console.error("[typecheck] --changed: no impacted TypeScript projects; skipping");
      return 0;
    }
  }
  if (opts.list) {
    for (const task of tasks) console.log(`${task.cwd}\t${task.project}`);
    return 0;
  }
  const running = new Set();
  let next = 0;
  let finished = 0;
  let result = null;
  let timer = null;

  return await new Promise((resolve) => {
    const stopAll = (code, signal = "SIGTERM") => {
      if (result !== null) return;
      result = code;
      if (timer) clearTimeout(timer);
      for (const child of running) killTree(child, signal);
      if (running.size === 0) resolve(result);
    };
    for (const signal of Object.keys(SIGNAL_EXIT)) process.on(signal, () => stopAll(SIGNAL_EXIT[signal], signal));
    if (opts.timeoutMs > 0) {
      timer = setTimeout(() => {
        console.error(`[typecheck] timeout after ${opts.timeoutMs} ms; stopping`);
        stopAll(124);
      }, opts.timeoutMs);
    }
    const launch = () => {
      while (result === null && running.size < opts.jobs && next < tasks.length) {
        const task = tasks[next++];
        const [cmd, ...args] = tscCommand(task);
        console.error(`[typecheck] ${task.name}`);
        const child = spawn(cmd, args, {
          cwd: path.join(root, task.cwd),
          stdio: "inherit",
          detached: process.platform !== "win32",
        });
        running.add(child);
        child.on("error", (error) => {
          console.error(`[typecheck] ${task.name}: failed to start: ${error.message}`);
        });
        child.on("close", (code, signal) => {
          running.delete(child);
          finished += 1;
          if (result === null && (code !== 0 || signal)) {
            console.error(`[typecheck] FAILED ${task.name} (exit ${code ?? signal})`);
            stopAll(code ?? 1);
          }
          if (result !== null) {
            if (running.size === 0) resolve(result);
            return;
          }
          if (finished === tasks.length) {
            if (timer) clearTimeout(timer);
            resolve(0);
            return;
          }
          launch();
        });
      }
    };
    if (tasks.length === 0) resolve(0);
    else launch();
  });
}

async function main() {
  const argv = process.argv.slice(2);
  parseArgs(argv);
  const skipHeavy = argv.includes("--list") || argv.includes("--no-heavy") || process.env.HERMES_HEAVY_LOCK_HELD === "1";
  if (!skipHeavy) {
    // Take the heavy-task slot once, at the outermost layer.
    const child = spawn(process.execPath, [path.join(root, "scripts/run-heavy.mjs"), process.execPath, fileURLToPath(import.meta.url), ...argv], { stdio: "inherit" });
    for (const signal of Object.keys(SIGNAL_EXIT)) process.on(signal, () => child.kill(signal));
    child.on("exit", (code, signal) => process.exit(code ?? SIGNAL_EXIT[signal] ?? 1));
    return;
  }
  process.exit(await runTypecheck(argv));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(`[typecheck] ${error.message}`); process.exit(2); });
}
