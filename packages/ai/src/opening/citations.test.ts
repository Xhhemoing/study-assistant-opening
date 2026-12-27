import { describe, expect, it } from "vitest";
import type { SourceChunk } from "@aistudy/contracts";
import { renumberInlineCitations, resolveCitations, tutorCitationParagraphs } from "./citations";
import { tutorCitationsFromMarkdown } from "./tutor-metadata";

const base = (id: string, values: Partial<SourceChunk> = {}): SourceChunk => ({
  id,
  sourceId: "00000000-0000-0000-0000-000000000001",
  sourceVersion: 2,
  page: 3,
  slideLabel: null,
  startMs: null,
  endMs: null,
  text: "text",
  imageObjectKey: null,
  ...values,
});

describe("opening citations", () => {
  it("retains the second paragraph after filtering and renumbering streamed citations", () => {
    const page = base("a", { text: "定义\r\n \r\n射线条件" });
    const positioned = tutorCitationParagraphs([page], [page], 64);
    expect(positioned.display.map(c => c.id)).toEqual(["a","a"]);
    const result = tutorCitationsFromMarkdown("只看条件 [2]", positioned.references);
    expect(result.text).toBe("只看条件 [1]");
    expect(positioned.restore(result.citations)).toMatchObject([{chunkId: "a", paragraph: 2}]);
    const clipped = tutorCitationParagraphs([{...page,text:"射线"}], [page], 64);
    expect(clipped.display.map(row => row.text)).toEqual(["射线"]);
    expect(clipped.references[0]?.id).toBe("a");
  });
  it("soft-filters unknown ids by default and never fabricates rows", () => {
    expect(resolveCitations(["invented"], [])).toEqual([]);
    expect(resolveCitations([], [])).toEqual([]);
    expect(resolveCitations(["ok", "missing"], [base("ok")])).toEqual([
      expect.objectContaining({ chunkId: "ok", page: 3 }),
    ]);
  });

  it("strict mode still throws on unknown ids", () => {
    expect(() => resolveCitations(["invented"], [], { soft: false })).toThrowError(
      new RangeError("unknown citation: invented"),
    );
    expect(() =>
      resolveCitations(["ok", "missing"], [base("ok")], { soft: false }),
    ).toThrow(/unknown citation: missing/);
  });

  it("preserves order, formats labels, and populates locator fields", () => {
    const resolved = resolveCitations(
      ["b", "a"],
      [base("a"), base("b", { page: 4, startMs: 65000 })],
    );
    expect(resolved).toEqual([
      expect.objectContaining({
        chunkId: "b",
        page: 4,
        startMs: 65000,
        label: "source 00000000-0000-0000-0000-000000000001 v2 page 4 at 1:05",
      }),
      expect.objectContaining({ chunkId: "a", page: 3 }),
    ]);
    expect(resolved[0]).not.toHaveProperty("slideLabel");
    const slide = resolveCitations(
      ["slide"],
      [base("slide", { page: null, slideLabel: "A-1" })],
    )[0];
    expect(slide.label).toContain("slide A-1");
    expect(slide.slideLabel).toBe("A-1");
    expect(slide.page).toBeUndefined();
    expect(slide.startMs).toBeUndefined();
  });

  it("humanizes label with sourceNames when provided", () => {
    const [cite] = resolveCitations(
      ["a"],
      [base("a", { page: 2 })],
      { sourceNames: { "00000000-0000-0000-0000-000000000001": "牛顿力学讲义" } },
    );
    expect(cite.label).toBe("牛顿力学讲义 v2 page 2");
  });

  it("copies the authorized media chunk range and preserves point-only citations", () => {
    const [segment, point, invalid] = resolveCitations(
      ["segment", "point", "invalid"],
      [
        base("segment", { page: null, startMs: 0, endMs: 900 }),
        base("point", { page: null, startMs: 1_000 }),
        base("invalid", { page: null, startMs: 1_000, endMs: 900 }),
      ],
    );
    expect(segment).toMatchObject({ startMs: 0, endMs: 900 });
    expect(point).toMatchObject({ startMs: 1_000 });
    expect(point).not.toHaveProperty("endMs");
    expect(invalid).not.toHaveProperty("endMs");
  });
});

describe("renumberInlineCitations", () => {
  const cited = ["a", "b", "c"];
  const citations = resolveCitations(["c", "a"], [base("a"), base("c")]);

  it("points each marker at its final citation and drops unresolved ones", () => {
    expect(renumberInlineCitations("甲[1]。乙[2]。丙[3][1]。越界[9]。", cited, citations))
      .toBe("甲[2]。乙。丙[1][2]。越界。");
  });

  it("leaves code, math, links, definitions and identifiers alone", () => {
    const text = "数组 `a[1]` 与 x[1]，$v[1]$，$$M[2]$$，[1](https://x.test)\n\n```ts\nb[1]\n```\n[2]: https://y.test";
    expect(renumberInlineCitations(text, cited, citations)).toBe(text);
  });

  it("keeps text unchanged when the model cited nothing", () => {
    expect(renumberInlineCitations("见 [1]。", [], [])).toBe("见 [1]。");
  });
});
