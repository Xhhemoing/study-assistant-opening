// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentAppAction } from "@aistudy/contracts";
import { AppActionCards } from "./app-action-cards";

const sampleAction: AgentAppAction = {
  id: "act-1",
  kind: "create_study_task",
  label: "加入今日复习计划",
  title: "复习 Unit 7 微分方程",
  minutes: 25,
};

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

const button = (label: string) =>
  [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === label);

describe("AppActionCards", () => {
  it("executes an action, shows completion state and link", async () => {
    const onExecute = vi.fn().mockResolvedValue({ message: "已加入今日计划", href: "/opening/today" });
    await act(async () => root.render(<AppActionCards actions={[sampleAction]} onExecute={onExecute} />));
    await act(async () => {
      button("执行")!.click();
    });
    expect(host.textContent).toContain("已加入今日计划");
    const link = host.querySelector("a");
    expect(link?.getAttribute("href")).toBe("/opening/today");
  });

  it("shows an inline alert on failure and allows retry", async () => {
    const onExecute = vi.fn()
      .mockRejectedValueOnce(new Error("网络暂时不可用"))
      .mockResolvedValueOnce({ message: "已加入今日计划" });
    await act(async () => root.render(<AppActionCards actions={[sampleAction]} onExecute={onExecute} />));
    await act(async () => {
      button("执行")!.click();
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("网络暂时不可用");
    await act(async () => {
      button("重试")!.click();
    });
    expect(host.textContent).toContain("已加入今日计划");
  });
});
