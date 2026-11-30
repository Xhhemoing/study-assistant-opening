// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const preferences = vi.hoisted(() => ({ diagnostics: false }));
vi.mock("../settings/appearance-preferences", () => ({ useDiagnosticsEnabled: () => preferences.diagnostics }));
vi.mock("./learner-shadow-panel", () => ({ LearnerShadowPanel: () => <div data-shadow-panel /> }));
import { LearnerStateCard } from "./learner-state-card";
import { resetOpeningLocale, setOpeningLocale } from "../opening-copy";

const courseId = "11111111-1111-4111-8111-111111111111";
const otherCourseId = "22222222-2222-4222-8222-222222222222";
const feature = (index: number, changes = {}) => ({ observationId: `answer-${index}`, courseId,
  eligibility: { verifiedCorrect: "yes", usableForCurrentVersion: "yes" }, ...changes });
const response = (features = Array.from({ length: 5 }, (_, index) => feature(index))) => ({
  stateVersion: "state-one", dataAsOf: "2026-10-21T12:00:00.000Z", features,
  display: { scope: "recorded_requirements", total: 1, unscopedObservations: 0,
    counts: { independent: 1, hinted: 0, retest: 0, insufficient: 0 } },
  summary: [{ courseId, requirementKey: "rank", skillLabel: "矩阵的秩", status: "observed_independent", sampleCount: 5,
    views: { independent: 5, retention: 5, transfer: 0, help: 0 }, gaps: [] }],
  completeness: { status: "truncated", total: features.length, returned: 1, stale: false, gaps: [] },
});
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  resetOpeningLocale();
  preferences.diagnostics = false;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); resetOpeningLocale(); vi.unstubAllGlobals();
});
async function render(value: ReturnType<typeof response> & { factBadges?: unknown }, scopedCourseId?: string) {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(value)));
  await act(async () => root.render(<LearnerStateCard courseId={scopedCourseId} proactive />));
}

it("opens a short factual receipt with reminders and links to the original course", async () => {
  await render({ ...response(), factBadges: [{ courseId, requirementKey: "rank", skillLabel: "矩阵的秩", badge: "independent",
    reminders: { reviewDue: true, materialsUpdated: true }, receipt: [{ kind: "independent", at: "2026-10-20T12:00:00.000Z" },
      { kind: "hint", at: "2026-10-19T12:00:00.000Z" }, { kind: "retention_unconfirmed" }] }] }, courseId);
  const badge = host.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')!;
  expect(badge?.textContent).toContain("◕ 独立做对");
  expect(host.textContent).toContain("久未复习");
  expect(host.textContent).toContain("资料已更新");
  const receipt = document.getElementById(badge.getAttribute("aria-controls")!)!;
  expect(receipt.hidden).toBe(true);
  badge.focus();
  await act(async () => badge.click());
  expect(document.activeElement).toBe(badge);
  expect(badge.getAttribute("aria-expanded")).toBe("true");
  expect(receipt.hidden).toBe(false);
  expect(receipt.querySelectorAll("li")).toHaveLength(3);
  expect(receipt.textContent).toContain("2026");
  expect(receipt.textContent).not.toMatch(/封存|曝光|回执|题族|资格|BKT|Brier|状态版本/);
  const links = [...receipt.querySelectorAll("a")];
  expect(links.map(link => [link.textContent, link.getAttribute("href")])).toEqual([
    ["更正记录", `/opening/courses/${courseId}?tab=progress#course-learning-records`],
    ["调整帮助", `/opening/courses/${courseId}/study`],
  ]);
  await act(async () => badge.click());
  expect(receipt.hidden).toBe(true);
});

it("keeps legacy progress readable when the new badge payload has more than three receipt lines", async () => {
  await render({ ...response(), factBadges: [{ courseId, requirementKey: "rank", skillLabel: "矩阵的秩", badge: "retained",
    reminders: { reviewDue: false, materialsUpdated: false }, receipt: Array.from({ length: 4 }, () => ({
      kind: "retained", at: "2026-10-20T12:00:00.000Z",
    })) }] }, courseId);
  expect(host.textContent).toContain("已记录 5 次作答");
  expect(host.textContent).not.toContain("隔后仍会");
});

it("shows a truthful card before five valid answers and keeps the course study entry", async () => {
  const features = Array.from({ length: 4 }, (_, index) => feature(index));
  features.push(feature(0), feature(4, { eligibility: { verifiedCorrect: "unknown", usableForCurrentVersion: "yes" } }),
    feature(5, { eligibility: { verifiedCorrect: "yes", usableForCurrentVersion: "unknown" } }));
  await render(response(features), courseId);
  expect(host.textContent).toContain("已记录 6 次作答");
  expect(host.textContent).toContain("还没有足够的有效记录");
  expect(host.querySelector("a")?.getAttribute("href")).toBe(`/opening/courses/${courseId}/study`);
});

it("distinguishes no answers from recorded answers without usable evidence", async () => {
  const unknown = feature(10, { eligibility: { verifiedCorrect: "unknown", usableForCurrentVersion: "yes" } });
  const stale = feature(11, { eligibility: { verifiedCorrect: "yes", usableForCurrentVersion: "unknown" } });
  await render(response([unknown, stale, unknown]), courseId);
  expect(host.textContent).toContain("已记录 2 次作答");
  expect(host.textContent).toContain("已有作答记录，但暂时没有可用的有效证据");
  expect(host.textContent).not.toContain("已记录 0 次作答");
});

it("keeps recorded counts for all-unknown and all-stale answers", async () => {
  const unknown = feature(20, { eligibility: { verifiedCorrect: "unknown", usableForCurrentVersion: "yes" } });
  const stale = feature(21, { eligibility: { verifiedCorrect: "yes", usableForCurrentVersion: "unknown" } });
  for (const features of [[unknown, unknown], [stale, stale]]) {
    await render(response(features), courseId);
    expect(host.textContent).toContain("已记录 1 次作答");
    expect(host.textContent).toContain("已有作答记录，但暂时没有可用的有效证据");
    expect(host.textContent).not.toContain("已记录 0 次作答");
  }
});

it("offers course selection when proactive learning has no course yet", async () => {
  const value = response([]);
  value.summary = [];
  await render(value);
  expect(host.textContent).toContain("还没有作答记录");
  expect(host.querySelector("a")?.getAttribute("href")).toBe("/opening/courses");
});

it("does not add a proactive action to the ordinary progress card", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(response([]))));
  await act(async () => root.render(<LearnerStateCard />));
  expect(host.querySelector("a")).toBeNull();
});

it("shows progress from the full sequence even when displayed evidence is truncated", async () => {
  const value = response();
  value.features[4] = feature(4, { eligibility: { verifiedCorrect: "no", usableForCurrentVersion: "yes" } });
  await render(value, courseId);
  expect(host.querySelector('[aria-label="开始前的学习建议"]')).not.toBeNull();
  expect(host.textContent).toContain("已记录 5 次作答");
  expect(host.querySelector("a")?.getAttribute("href")).toBe(`/opening/courses/${courseId}/study`);
  expect(host.querySelector('[aria-label="学习证据诊断"]')).toBeNull();
  expect(host.querySelector("[data-shadow-panel]")).toBeNull();
});

it("does not borrow another course's answers to reach the display threshold", async () => {
  await render(response([...Array.from({ length: 4 }, (_, index) => feature(index)), feature(4, { courseId: otherCourseId })]), courseId);
  expect(host.textContent).toContain("已记录 4 次作答");
  expect(host.textContent).toContain("还没有足够的有效记录");
  expect(host.querySelector("a")?.getAttribute("href")).toBe(`/opening/courses/${courseId}/study`);
});

it("shows graded answers without zero-content counters when their learning topics are not grouped yet", async () => {
  const value = response();
  value.display = { ...value.display, total: 0, unscopedObservations: 5,
    counts: { independent: 0, hinted: 0, retest: 0, insufficient: 0 } };
  await render(value);
  expect(host.textContent).toContain("已记录 5 次作答");
  expect(host.querySelector('[aria-label="练习进展"] dl')).toBeNull();
  expect(host.textContent).not.toContain("练习了 0 项内容");
});

it("places technical details and predictions inside the developer diagnostic disclosure", async () => {
  preferences.diagnostics = true;
  await render(response());
  const diagnostic = host.querySelector<HTMLDetailsElement>('details[aria-label="学习证据诊断"]');
  expect(diagnostic?.open).toBe(false);
  expect(diagnostic?.textContent).toContain("状态版本：state-one");
  expect(diagnostic?.querySelector("[data-shadow-panel]")).not.toBeNull();
});

it("renders the four factual badges, reminders, receipt lines, and actions in English without refetching", async () => {
  const fetcher = vi.fn(async () => Response.json({
    ...response(),
    factBadges: [
      { courseId, requirementKey: "a", skillLabel: "Topic A", badge: "unverified", reminders: { reviewDue: false, materialsUpdated: false }, receipt: [{ kind: "independent_unconfirmed" }] },
      { courseId, requirementKey: "b", skillLabel: "Topic B", badge: "practiced", reminders: { reviewDue: true, materialsUpdated: false }, receipt: [{ kind: "practice", at: "2026-10-19T12:00:00.000Z" }] },
      { courseId, requirementKey: "c", skillLabel: "Topic C", badge: "independent", reminders: { reviewDue: false, materialsUpdated: true }, receipt: [{ kind: "independent", at: "2026-10-20T12:00:00.000Z" }] },
      { courseId, requirementKey: "d", skillLabel: "Topic D", badge: "retained", reminders: { reviewDue: false, materialsUpdated: false }, receipt: [{ kind: "retained", at: "2026-10-21T12:00:00.000Z" }] },
    ],
  }));
  vi.stubGlobal("fetch", fetcher);
  await act(async () => root.render(<LearnerStateCard courseId={courseId} proactive />));
  expect(fetcher).toHaveBeenCalledTimes(1);

  await act(async () => { setOpeningLocale("en"); });
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(host.textContent).toContain("○ Not yet verified");
  expect(host.textContent).toContain("◔ Practiced");
  expect(host.textContent).toContain("◕ Solved solo");
  expect(host.textContent).toContain("● Retained");
  expect(host.textContent).toContain("Due for review");
  expect(host.textContent).toContain("Source updated");

  const solvedBadge = [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes("Solved solo"))!;
  await act(async () => solvedBadge.click());
  const receipt = document.getElementById(solvedBadge.getAttribute("aria-controls")!)!;
  expect(receipt.hidden).toBe(false);
  expect(receipt.textContent).toContain("Solved this type independently without hints.");
  expect([...receipt.querySelectorAll("a")].map(link => link.textContent)).toEqual(["Correct record", "Adjust help"]);
});
