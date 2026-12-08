import { describe, expect, it, vi } from "vitest";
import OpeningMapPage from "./page";
import { FreeMapEntry } from "../../../../features/opening/asset-graph/free-map-entry";
import { SeriesMapExample } from "../../../../features/opening/asset-graph/series-map-example";
import { AssetGraphWorkspace } from "../../../../features/opening/asset-graph/asset-graph-workspace";
vi.mock("../../../../features/opening/asset-graph/free-map-entry", () => ({ FreeMapEntry: () => null }));
vi.mock("../../../../features/opening/asset-graph/series-map-example", () => ({ SeriesMapExample: () => null }));
vi.mock("../../../../features/opening/asset-graph/asset-graph-workspace", () => ({ AssetGraphWorkspace: () => null }));
const COURSE_UUID = "10000000-0000-4000-8000-000000000001";
const FOCUS = "requirement/30000000-0000-4000-8000-000000000001";
describe("opening map entry", () => {
  it("defaults to the free canvas and normalizes course links", async () => {
    const element = await OpeningMapPage({ searchParams: Promise.resolve({ context: "course", id: COURSE_UUID, focus: FOCUS, lens: "evidence" }) });
    expect(element.type).toBe(FreeMapEntry);
    expect(element.props).toMatchObject({ endpoint: "/api/opening/asset-graph/query", initialContext: { kind: "course", id: `course/${COURSE_UUID}` }, initialFocus: FOCUS, initialLens: "evidence" });
  });
  it("keeps the workbench deep link and all its context", async () => {
    const element = await OpeningMapPage({ searchParams: Promise.resolve({ view: "workbench", context: "goal", id: "goal/20000000-0000-4000-8000-000000000001", focus: FOCUS, lens: "assets" }) });
    expect(element.type).toBe(AssetGraphWorkspace);
    expect(element.props).toMatchObject({ initialContext: { kind: "goal", id: "goal/20000000-0000-4000-8000-000000000001" }, initialFocus: FOCUS, initialLens: "assets" });
  });
  it("shows fixed questions only in the explicitly labeled series example", async () => {
    const element = await OpeningMapPage({ searchParams: Promise.resolve({ example: "series", context: "course", id: COURSE_UUID, focus: FOCUS, lens: "structure" }) });
    expect(element.type).toBe(SeriesMapExample);
    const url = new URL(element.props.returnHref as string, "https://aistudy.local");
    expect(url.searchParams.get("context")).toBe("course");
    expect(url.searchParams.get("focus")).toBe(FOCUS);
    expect(url.searchParams.get("lens")).toBe("structure");
    expect(url.searchParams.has("example")).toBe(false);
  });
  it("does not synthesize a course scope or substitute a sample for malformed input", async () => {
    const element = await OpeningMapPage({ searchParams: Promise.resolve({ context: "course", id: "missing", focus: "bad", lens: "bad", example: "other" }) });
    expect(element.type).toBe(FreeMapEntry);
    expect(element.props).toMatchObject({ initialContext: { kind: "workspace" }, initialFocus: null, initialLens: "all" });
  });
});

it("preselects fifteen minutes only for an explicit course requirement handoff", async () => {
  const element = await OpeningMapPage({ searchParams: Promise.resolve({ view: "workbench", context: "course", id: COURSE_UUID, focus: FOCUS, minutes: "15" }) });
  expect(element.props.initialMinutes).toBe(15);
  const ordinary = await OpeningMapPage({ searchParams: Promise.resolve({ view: "workbench", context: "course", id: COURSE_UUID, focus: FOCUS }) });
  expect(ordinary.props.initialMinutes).toBeUndefined();
  const invalid = await OpeningMapPage({ searchParams: Promise.resolve({ view: "workbench", context: "workspace", focus: FOCUS, minutes: "15" }) });
  expect(invalid.props.initialMinutes).toBeUndefined();
});
