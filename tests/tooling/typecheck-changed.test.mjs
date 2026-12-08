import assert from "node:assert/strict";
import test from "node:test";
import { deriveTypecheckSet, filterChangedTasks } from "../../scripts/typecheck.mjs";

test("deriveTypecheckSet excludes retired spikes and retains core workspaces", () => {
  const names = deriveTypecheckSet().map((task) => task.name);
  assert.ok(names.includes("apps/web"));
  assert.ok(names.includes("apps/worker"));
  assert.ok(names.includes("packages/domain"));
  assert.ok(!names.some((name) => name.startsWith("spikes/")));
});

test("filterChangedTasks isolates leaf packages and propagates to transitive dependents", () => {
  const tasks = [
    { name: "packages/contracts", packageName: "@aistudy/contracts", cwd: "packages/contracts", project: "tsconfig.json", deps: [] },
    { name: "packages/domain", packageName: "@aistudy/domain", cwd: "packages/domain", project: "tsconfig.json", deps: ["@aistudy/contracts"] },
    { name: "apps/web", packageName: "@aistudy/web", cwd: "apps/web", project: "tsconfig.json", deps: ["@aistudy/domain"] },
    { name: "apps/worker", packageName: "@aistudy/worker", cwd: "apps/worker", project: "tsconfig.json", deps: [] },
    { name: "tsconfig.e2e.json", packageName: "tsconfig.e2e.json", cwd: ".", project: "tsconfig.e2e.json", deps: [] },
  ];

  // Docs-only change hits zero TS projects.
  assert.deepEqual(filterChangedTasks(tasks, ["docs/STATUS.md"]), []);

  // Leaf app change checks only that app.
  assert.deepEqual(
    filterChangedTasks(tasks, ["apps/web/src/features/opening/today/view.tsx"]).map((t) => t.name),
    ["apps/web"],
  );

  // Shared contracts change propagates transitively to domain -> web, without pulling unrelated worker.
  assert.deepEqual(
    filterChangedTasks(tasks, ["packages/contracts/src/index.ts"]).map((t) => t.name),
    ["packages/contracts", "packages/domain", "apps/web"],
  );

  // Root tsconfig change fails closed and runs all projects.
  assert.equal(filterChangedTasks(tasks, ["tsconfig.base.json"]).length, tasks.length);
});
