// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SeriesMapExample } from "./series-map-example";
import { SERIES_CHECK_KEY, SERIES_MARK } from "./series-map-example-model";
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); localStorage.clear();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); localStorage.clear(); vi.unstubAllGlobals(); });
async function mount() { await act(async () => root.render(createElement(SeriesMapExample, { returnHref: "/opening/map?context=workspace&lens=all" }))); }
async function click(text: string) {
  const b = [...host.querySelectorAll("button")].find(n => n.textContent === text);
  if (!b) throw new Error(`Missing button ${text}`);
  await act(async () => b.click());
}
describe("SeriesMapExample", () => {
  it("resumes the second question with hint evidence, preserves original answers, and attaches only on request", async () => {
    await mount();
    expect(host.textContent).toContain("数项级数示例");
    await click("做两步辨析");
    await click("看一个提示");
    await click("两种情况都有可能");
    await click("回到导图");
    await act(async () => root.unmount()); root = createRoot(host);
    await mount(); await click("继续这次辨析");
    expect(host.textContent).toContain("选择可用的上界");
    await click("1/n²，因为它是收敛级数的通项，且足够大");
    expect(host.textContent).toContain("换题撤去提示");
    const markSelector = `[data-free-map-node="${SERIES_MARK}"]`;
    expect(host.querySelector(markSelector)).toBeNull();
    await click("把这条复习标记挂到图上");
    const mark = host.querySelector(markSelector)!;
    expect(mark.textContent).toContain("换题撤去提示");
    await click("回到导图");
    await act(async () => mark.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    await click("查看这条标记的两步原答");
    expect(host.textContent).toContain("你选了「两种情况都有可能」");
    expect(host.textContent).toContain("看过提示");
    expect(JSON.parse(localStorage.getItem(SERIES_CHECK_KEY)!).answers).toEqual([2, 1]);
  });
  it("keeps paper review separate from answers and gives an incorrect direction its own next step", async () => {
    await mount();
    const review = host.querySelector<HTMLInputElement>('aside input[type="checkbox"]')!;
    await act(async () => review.click());
    expect(JSON.parse(localStorage.getItem(SERIES_CHECK_KEY)!).answers).toEqual([]);
    await click("做两步辨析"); await click("一定收敛");
    await click("1/n²，因为它是收敛级数的通项，且足够大");
    expect(host.textContent).toContain("再辨比较方向");
    expect(host.textContent).toContain("答错");
    expect(host.querySelector(`[data-free-map-node="${SERIES_MARK}"]`)).toBeNull();
  });
  it("rejects malformed local evidence and never treats an incomplete exercise as attachable", async () => {
    localStorage.setItem(SERIES_CHECK_KEY, JSON.stringify({ answers: [99, 1], hints: ["yes"], attached: true }));
    await mount(); await click("做两步辨析");
    expect(host.textContent).toContain("判断不等式方向");
    expect(host.textContent).not.toContain("已挂到比较判别法旁");
  });
});
