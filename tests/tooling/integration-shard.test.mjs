import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  PARSER_INTEGRATION_TESTS,
  computeNormalizedWeight,
  discoverIntegrationTests,
  parseShardSpec,
  partitionIntegrationTests,
  selectIntegrationShard,
} from "../../scripts/ci/run-integration-shard.mjs";

test("parseShardSpec validates exact <index>/<total> bounds", () => {
  assert.deepEqual(parseShardSpec("1/4"), { index: 1, total: 4 });
  assert.deepEqual(parseShardSpec("4/4"), { index: 4, total: 4 });
  for (const invalid of ["", "0/4", "5/4", "1/0", "-1/4", "1/4/1", "abc", undefined]) {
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

test("exclude-parser shards + parser-only shard partition 100% of real integration tests with zero overlap", () => {
  const all = discoverIntegrationTests();
  const nonParser = discoverIntegrationTests(undefined, { mode: "exclude-parser" });
  const parserOnly = discoverIntegrationTests(undefined, { mode: "parser-only" });

  assert.ok(all.length >= 250, `expected >= 250 integration test files, got ${all.length}`);
  assert.equal(parserOnly.length, PARSER_INTEGRATION_TESTS.size);
  assert.equal(nonParser.length + parserOnly.length, all.length);

  const total = 4;
  const buckets = partitionIntegrationTests(nonParser, total);
  assert.equal(buckets.length, total);

  const seen = new Set();
  for (let i = 0; i < total; i += 1) {
    const selected = selectIntegrationShard(`${i + 1}/${total}`, undefined, { mode: "exclude-parser" });
    assert.deepEqual(selected, buckets[i].files);
    assert.ok(selected.length > 0, `shard ${i + 1} must be non-empty`);
    for (const file of selected) {
      assert.ok(!PARSER_INTEGRATION_TESTS.has(file), `pure-Node shard must exclude parser file ${file}`);
      assert.ok(!seen.has(file), `duplicate file across shards: ${file}`);
      seen.add(file);
    }
  }
  const parserShard = selectIntegrationShard("1/1", undefined, { mode: "parser-only" });
  for (const file of parserShard) {
    assert.ok(PARSER_INTEGRATION_TESTS.has(file), `parser shard must contain only parser file ${file}`);
    assert.ok(!seen.has(file), `duplicate parser file across shards: ${file}`);
    seen.add(file);
  }

  assert.deepEqual(
    [...seen].sort(),
    all.map((item) => item.path).sort(),
    "union of 4 pure-Node shards + 1 parser shard must equal full integration suite",
  );

  const loads = buckets.map((bucket) => bucket.load);
  const maxLoad = Math.max(...loads);
  const minLoad = Math.min(...loads);
  assert.ok(
    maxLoad / minLoad <= 1.25,
    `expected balanced weight loads across 4 shards (max/min <= 1.25), got max=${maxLoad} min=${minLoad}`,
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
  const bucketOf = (file) => forward.findIndex((b) => b.files.includes(file));
  assert.notEqual(bucketOf("tests/integration/a-heavy.test.ts"), bucketOf("tests/integration/z-heavy.test.ts"));
});
