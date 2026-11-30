// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DotWave, ThinkingLine, formatElapsed, useElapsedSeconds } from "./feedback";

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

it("renders the 3x3 wavefront dot matrix with 9 decorative cells", async () => {
  await act(async () => root.render(<DotWave className="text-ai-2" />));
  const wave = host.querySelector("[data-dot-wave]")!;
  expect(wave.getAttribute("aria-hidden")).toBe("true");
  expect(wave.className).toContain("dot-wave");
  expect(wave.className).toContain("text-ai-2");
  expect(wave.children).toHaveLength(9);
});

it("renders ThinkingLine with role=status stage copy and schedules zero timers by default", async () => {
  await act(async () => root.render(<ThinkingLine label="识别图片…" />));
  const status = host.querySelector('[role="status"]')!;
  const wave = status.querySelector("[data-dot-wave]")!;
  expect(wave.children).toHaveLength(9);
  expect(wave.className).toContain("dot-wave");
  expect(status.textContent).toBe("识别图片…");
  expect(vi.getTimerCount()).toBe(0);
});

it("tracks elapsed seconds when enabled and cleans up intervals when turned off or unmounted", async () => {
  await act(async () => root.render(<ThinkingLine label="正在思考…" elapsed />));
  expect(vi.getTimerCount()).toBe(1);
  expect(host.querySelector('[role="status"]')?.textContent).toContain("0.0s");

  await tick(1400);
  expect(host.querySelector('[role="status"]')?.textContent).toContain("1.4s");

  await tick(10600);
  expect(host.querySelector('[role="status"]')?.textContent).toContain("12s");

  await act(async () => root.render(<ThinkingLine label="正在思考…" elapsed={false} />));
  expect(vi.getTimerCount()).toBe(0);
  expect(host.querySelector('[role="status"]')?.textContent).toBe("正在思考…");

  await act(async () => root.render(<ThinkingLine label="正在思考…" elapsed />));
  expect(vi.getTimerCount()).toBe(1);
  await act(async () => root.unmount());
  expect(vi.getTimerCount()).toBe(0);
  root = createRoot(host);
});

it("schedules zero timers when useElapsedSeconds is inactive and resets cleanly on deactivation", async () => {
  function Probe({ active }: { active: boolean }) {
    const seconds = useElapsedSeconds(active);
    return <output>{formatElapsed(seconds)}</output>;
  }
  await act(async () => root.render(<Probe active={false} />));
  expect(host.textContent).toBe("0.0s");
  expect(vi.getTimerCount()).toBe(0);

  await act(async () => root.render(<Probe active />));
  expect(vi.getTimerCount()).toBe(1);
  await tick(1200);
  expect(host.textContent).toBe("1.2s");

  await act(async () => root.render(<Probe active={false} />));
  expect(vi.getTimerCount()).toBe(0);
  expect(host.textContent).toBe("0.0s");
});

it("formats elapsed seconds with tenth-second precision under 10s and whole seconds from 10s", () => {
  expect(formatElapsed(0)).toBe("0.0s");
  expect(formatElapsed(1.44)).toBe("1.4s");
  expect(formatElapsed(9.94)).toBe("9.9s");
  expect(formatElapsed(9.96)).toBe("10s");
  expect(formatElapsed(10)).toBe("10s");
  expect(formatElapsed(12.4)).toBe("12s");
});
