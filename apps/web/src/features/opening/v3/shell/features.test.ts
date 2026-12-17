import { describe, expect, it } from "vitest";
import { FEATURES, NAV_CORE, NAV_TOOLS, activeNavId, featureHref, navDirection, resolveFeature, shellNavigationFeatures } from "./features";

describe("UI v3 feature registry", () => {
  it("resolves static segments before dynamic ones", () => {
    expect(resolveFeature("/opening/courses/new")?.id).toBe("course-new");
    expect(resolveFeature("/opening/courses/cartridges")).toMatchObject({ id: "cartridges", label: "专项练习", depth: 1, parent: "courses" });
    expect(resolveFeature("/opening/courses/cartridges/stack-408")).toMatchObject({ id: "cartridge-stack-408", label: "408 栈练习", depth: 2, layout: "workspace", parent: "courses" });
    expect(resolveFeature("/opening/courses/abc")?.id).toBe("course");
    expect(resolveFeature("/opening/courses/abc/teachback")).toMatchObject({ id: "course-teachback", label: "讲给我听", depth: 2, layout: "workspace", parent: "courses" });
    expect(resolveFeature("/opening/courses/abc/study/matrix")?.id).toBe("study-matrix");
    expect(resolveFeature("/opening/library/new")?.id).toBe("library-new");
    expect(resolveFeature("/opening/library/doc-1?pos=3")?.id).toBe("document");
    expect(resolveFeature("/opening/courses/abc/study/summary")?.id).toBe("study-summary");
    expect(resolveFeature("/opening/review/session")?.id).toBe("review-session");
  });

  it("highlights exactly one navigation entry per path", () => {
    expect(activeNavId("/opening/assistant")).toBe("agent");
    expect(activeNavId("/opening/suggestions")).toBe("agent");
    expect(activeNavId("/opening/courses/cartridges")).toBe("courses");
    expect(activeNavId("/opening/courses/cartridges/stack-408")).toBe("courses");
    expect(activeNavId("/opening/courses/abc/teachback")).toBe("courses");
    expect(activeNavId("/opening/courses/abc/study")).toBe("courses");
    expect(activeNavId("/opening/review")).toBe("review");
    expect(activeNavId("/opening/cards")).toBe("review");
    expect(activeNavId("/opening/practice")).toBe("today");
    expect(activeNavId("/opening/agent")).toBe("agent");
    expect(activeNavId("/opening/agent", { studySessionV2: true })).toBe("agent");
    expect(activeNavId("/opening/assistant", { studySessionV2: true })).toBe("agent");
    expect(resolveFeature("/opening/agent")).toMatchObject({ id: "agent", layout: "workspace", depth: 0, label: "AI 助手" });
    expect(activeNavId("/opening/sprint")).toBe("today");
    expect(activeNavId("/opening/search")).toBe("library");
    expect(activeNavId("/opening/map")).toBe("library");
    expect(activeNavId("/opening/settings/export")).toBe("settings");
    expect(activeNavId("/login")).toBeNull();
  });

  it("derives five primary destinations and no duplicate tools", () => {
    expect(NAV_CORE.map(item => [item.route, item.label])).toEqual([
      ["/opening/today", "今日"],
      ["/opening/courses", "课程"],
      ["/opening/review", "复习"],
      ["/opening/library", "资料库"],
      ["/opening/agent", "AI 助手"],
    ]);
    expect(FEATURES.filter(feature => feature.placement === "core").map(feature => feature.id)).toEqual(["today", "agent", "courses", "review", "library"]);
    expect(NAV_TOOLS).toEqual([]);
  });

  it("derives transition direction from depth", () => {
    expect(navDirection("/opening/courses", "/opening/courses/abc/study")).toBe("forward");
    expect(navDirection("/opening/courses/abc/study", "/opening/courses/abc")).toBe("back");
    expect(navDirection("/opening/courses/cartridges", "/opening/courses/cartridges/stack-408")).toBe("forward");
    expect(navDirection("/opening/courses/cartridges/stack-408", "/opening/courses/cartridges")).toBe("back");
    expect(navDirection("/opening/courses/abc", "/opening/courses/abc/teachback")).toBe("forward");
    expect(navDirection("/opening/courses/abc/teachback", "/opening/courses/abc")).toBe("back");
    expect(navDirection("/opening/agent", "/opening/library")).toBe("swap");
  });

  it("builds hrefs and covers every opening route once", () => {
    expect(featureHref("course", { id: "abc" })).toBe("/opening/courses/abc");
    const routes = FEATURES.map(feature => feature.route);
    expect(new Set(routes).size).toBe(routes.length);
  });

  it("localizes canonical feature labels and shell navigation for English", () => {
    expect(resolveFeature("/opening/courses/cartridges", "en")).toMatchObject({ id: "cartridges", label: "Practice sets" });
    expect(resolveFeature("/opening/courses/abc/teachback", "en")).toMatchObject({ id: "course-teachback", label: "Explain it back" });
    expect(shellNavigationFeatures({ locale: "en" }).map(item => [item.route, item.label])).toEqual([
      ["/opening/today", "Today"],
      ["/opening/courses", "Courses"],
      ["/opening/review", "Review"],
      ["/opening/library", "Library"],
      ["/opening/agent", "Assistant"],
    ]);
  });
});
