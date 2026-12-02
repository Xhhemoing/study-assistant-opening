import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  computeNormalizedWeight,
  discoverIntegrationTests,
  parseShardSpec,
  partitionIntegrationTests,
  selectIntegrationShard,
} from "../../scripts/ci/run-integration-shard.mjs";

test("parseShardSpec validates exact <index>/<total> bounds", () => {
  assert.deepEqual(parseShardSpec("1/8"), { index: 1, total: 8 });
  assert.deepEqual(parseShardSpec("8/8"), { index: 8, total: 8 });
  for (const invalid of ["", "0/8", "9/8", "1/0", "-1/8", "1/8/1", "abc", undefined]) {
    assert.throws(() => parseShardSpec(invalid), /Invalid shard spec|out of range/);
  }
});

test("computeNormalizedWeight is invariant across CRLF and LF line endings", () => {
  const lf = 'describe("s", () => {\n  it("a", () => {});\n  it.each([1, 2])("b", () => {});\n});\n';
  const crlf = lf.replaceAll("\n", "\r\n");
  assert.equal(computeNormalizedWeight(lf), computeNormalizedWeight(crlf));
  assert.ok(computeNormalizedWeight(lf) > Buffer.byteLength(lf, "utf8"));
});

test("discoverIntegrationTests excludes only top-level tests/integration/handler, keeping nested handler dirs", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "aistudy-shard-discover-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (rel, text) => {
    const abs = path.join(root, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, text, "utf8");
  };
  write("tests/integration/root.test.ts", 'it("root", () => {});\n');
  write("tests/integration/handler/excluded.test.ts", 'it("excluded", () => {});\n');
  write("tests/integration/opening/handler/nested.test.ts", 'it("nested", () => {});\n');
  write("tests/integration/opening/node_modules/ignored.test.ts", 'it("ignored", () => {});\n');

  const discovered = discoverIntegrationTests(root).map((item) => item.path);
  assert.deepEqual(discovered, [
    "tests/integration/opening/handler/nested.test.ts",
    "tests/integration/root.test.ts",
  ]);
});

test("partitionIntegrationTests covers every real integration test exactly once and spreads heavy files", () => {
  const discovered = discoverIntegrationTests();
  assert.ok(discovered.length >= 250, `expected >= 250 integration test files, got ${discovered.length}`);
  assert.ok(
    discovered.every((item) => item.path.startsWith("tests/integration/") && !item.path.startsWith("tests/integration/handler/")),
    "must exclude top-level handler tests and stay under tests/integration/",
  );

  const total = 8;
  const buckets = partitionIntegrationTests(discovered, total);
  assert.equal(buckets.length, total);

  const seen = new Set();
  for (let i = 0; i < total; i += 1) {
    const selected = selectIntegrationShard(`${i + 1}/${total}`);
    assert.deepEqual(selected, buckets[i].files);
    assert.ok(selected.length > 0, `shard ${i + 1} must be non-empty`);
    for (const file of selected) {
      assert.ok(!seen.has(file), `duplicate file across shards: ${file}`);
      seen.add(file);
    }
  }
  assert.deepEqual(
    [...seen].sort(),
    discovered.map((item) => item.path).sort(),
    "union of all shards must equal full discovered integration suite",
  );

  // Heavy files must be balanced: max bucket weight load should be within 1.25x of min bucket weight load.
  const loads = buckets.map((bucket) => bucket.load);
  const maxLoad = Math.max(...loads);
  const minLoad = Math.min(...loads);
  assert.ok(
    maxLoad / minLoad <= 1.25,
    `expected balanced weight loads across 8 shards (max/min <= 1.25), got max=${maxLoad} min=${minLoad}`,
  );
});

test("partitionIntegrationTests is deterministic regardless of input ordering", () => {
  const sample = [
    { path: "tests/integration/z-heavy.test.ts", weight: 1000 },
    { path: "tests/integration/a-heavy.test.ts", weight: 1000 },
    { path: "tests/integration/b-med.test.ts", weight: 500 },
    { path: "tests/integration/c-med.test.ts", weight: 500 },
    { path: "tests/integration/d-small.test.ts", weight: 100 },
    { path: "tests/integration/e-small.test.ts", weight: 100 },
  ];
  const forward = partitionIntegrationTests(sample, 3);
  const reversed = partitionIntegrationTests([...sample].reverse(), 3);
  assert.deepEqual(forward, reversed);
  // Two equal heaviest files must land in distinct buckets.
  const bucketOf = (file) => forward.findIndex((b) => b.files.includes(file));
  assert.notEqual(bucketOf("tests/integration/a-heavy.test.ts"), bucketOf("tests/integration/z-heavy.test.ts"));
});
