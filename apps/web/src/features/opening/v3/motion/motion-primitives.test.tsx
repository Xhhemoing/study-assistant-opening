// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CheckDrawIcon } from "./check-draw-icon";
import { ExitCollapse } from "./exit-collapse";
import { ThinkingLine } from "./feedback";
import { StatusToastProvider, useStatusToast } from "../ui/toast";

let host: HTMLDivElement, root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  delete document.documentElement.dataset.motion;
  vi.clearAllTimers();
  vi.useRealTimers();
});
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

it("draws a normalized check path that stays complete without motion", async () => {
  await act(async () => root.render(<CheckDrawIcon label="已复制" size={13} />));
  const path = host.querySelector("path")!;
  expect(path.getAttribute("pathLength")).toBe("1");
  expect(path.getAttribute("class")).toBe("check-draw");
  expect(host.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("已复制");
});

it("keeps a finished row mounted through the 150ms exit then collapses it over 220ms", async () => {
  const onExited = vi.fn();
  function Host() {
    const [open, setOpen] = useState(true);
    return <><button onClick={() => setOpen(false)} type="button">完成</button><ExitCollapse onExited={onExited} open={open}><p>这一项任务</p></ExitCollapse></>;
  }
  await act(async () => root.render(<Host />));
  const row = () => host.querySelector("[data-exit-phase]");
  const fade = () => row()?.children[0]?.children[0];
  expect(row()?.getAttribute("data-exit-phase")).toBe("in");
  await act(async () => host.querySelector("button")!.click());
  expect(row()?.getAttribute("data-exit-phase")).toBe("leaving");
  expect(fade()?.className).toContain("opacity-0");
  await tick(160);
  expect(row()?.getAttribute("data-exit-phase")).toBe("collapsing");
  await tick(230);
  expect(row()).toBeNull();
  expect(onExited).toHaveBeenCalledOnce();
});

it("removes an exited row immediately under reduced motion", async () => {
  document.documentElement.dataset.motion = "reduce";
  function Host() {
    const [open, setOpen] = useState(true);
    return <><button onClick={() => setOpen(false)} type="button">完成</button><ExitCollapse open={open}><p>这一项任务</p></ExitCollapse></>;
  }
  await act(async () => root.render(<Host />));
  await act(async () => host.querySelector("button")!.click());
  expect(host.querySelector("[data-exit-phase]")).toBeNull();
  expect(host.textContent).toBe("完成");
});

it("stays unmounted without flashing or firing onExited when initially closed", async () => {
  const onExited = vi.fn();
  await act(async () => root.render(<ExitCollapse onExited={onExited} open={false}><p>隐藏内容</p></ExitCollapse>));
  expect(host.querySelector("[data-exit-phase]")).toBeNull();
  expect(onExited).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it("renders the 3x3 wavefront dot matrix beside the real stage label", async () => {
  await act(async () => root.render(<ThinkingLine label="识别图片…" />));
  const wave = host.querySelector("[data-dot-wave]")!;
  expect(wave.children).toHaveLength(9);
  expect(wave.className).toContain("dot-wave");
  expect(host.querySelector('[role="status"]')?.textContent).toBe("识别图片…");
  // 计时器是可选的：默认不排任何 interval。
  expect(vi.getTimerCount()).toBe(0);
});

it("renders semantic CheckDrawIcon and DotWave in StatusToastProvider while staying backwards-compatible", async () => {
  function Trigger() {
    const notify = useStatusToast();
    return <>
      <button type="button" onClick={() => notify("已保存更改")}>save</button>
      <button type="button" onClick={() => notify("正在同步…", "busy")}>sync</button>
    </>;
  }
  await act(async () => root.render(<StatusToastProvider><Trigger /></StatusToastProvider>));
  const [saveBtn, syncBtn] = Array.from(host.querySelectorAll("button"));
  await act(async () => saveBtn!.click());
  expect(host.querySelector('[data-toast-tone="success"]')).not.toBeNull();
  expect(host.querySelector("[data-check-draw]")).not.toBeNull();
  expect(host.textContent).toContain("已保存更改");

  await act(async () => syncBtn!.click());
  expect(host.querySelector('[data-toast-tone="busy"]')).not.toBeNull();
  expect(host.querySelector("[data-dot-wave]")).not.toBeNull();
});
