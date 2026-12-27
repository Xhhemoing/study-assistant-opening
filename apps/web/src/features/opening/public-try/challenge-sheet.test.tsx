// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChallengeSheet, formatDiagnosisCardText } from "./challenge-sheet";
import { challenges, type TryChallenge, type TryLocale } from "./challenges";
import { handoffStorageKey } from "./handoff-client";

let host: HTMLDivElement;
let root: Root;
const key = "opening:public-try:v1";
const timer = () => host.querySelector('[role="timer"]')!.textContent;
const button = (name: string) => Array.from(host.querySelectorAll("button")).find(item => item.textContent === name)!;
const click = (el: HTMLElement) => act(() => el.click());
const radio = (group: string, index: number) => host.querySelectorAll<HTMLInputElement>(`input[name="${group}"]`)[index]!;
function render(
  entry: "/register" | "/login" = "/login",
  options?: { initialLocale?: TryLocale; initialChallengeId?: TryChallenge["id"] },
) {
  act(() => root.render(
    <ChallengeSheet
      entry={entry}
      initialLocale={options?.initialLocale}
      initialChallengeId={options?.initialChallengeId}
    />,
  ));
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  window.sessionStorage.clear();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("pauses the clock, expires after the remaining time, and gives a fresh attempt", () => {
  render();
  click(button("开始计时"));
  click(radio("step", 1));
  act(() => vi.advanceTimersByTime(31_000));
  expect(timer()).toBe("00:59");
  click(button("暂停"));
  act(() => vi.advanceTimersByTime(120_000));
  expect(timer()).toBe("00:59");
  click(button("继续计时"));
  act(() => vi.advanceTimersByTime(59_000));
  expect(timer()).toBe("00:00");
  expect(host.textContent).toContain("时间到了");
  expect(window.sessionStorage.getItem(key)).toBeNull();
  click(button("重新作答"));
  expect(timer()).toBe("01:30");
  expect(radio("step", 1).checked).toBe(false);
  expect(document.activeElement).toBe(button("开始计时"));
});

it("uses labeled native radio groups, focuses the diagnosis and restores the tab's receipt", () => {
  render();
  click(button("开始计时"));
  expect(host.querySelectorAll("fieldset legend")).toHaveLength(2);
  expect(radio("step", 2).labels?.[0]?.textContent).toContain("第 3 步");
  radio("step", 2).focus();
  expect(document.activeElement).toBe(radio("step", 2));
  click(radio("step", 2));
  expect(button("核对答案").disabled).toBe(true);
  click(radio("reason", 0));
  click(button("核对答案"));
  expect(document.activeElement?.textContent).toBe("错因诊断预览");
  expect(host.textContent).toContain("步骤和原因都找对了");
  expect(host.querySelector("a")?.getAttribute("href")).toBe("/login?from=try&challenge=limit&step=2");
  expect(JSON.parse(window.sessionStorage.getItem(key)!)).toEqual({ challenge: "limit", step: 2, reason: 0 });
  act(() => root.unmount());
  root = createRoot(host);
  render("/register");
  expect(host.querySelector("a")?.getAttribute("href")).toBe("/register?from=try&challenge=limit&step=2");
  expect(host.textContent).toContain("24 小时");
});

it("still grades and shows the handoff when tab storage is blocked", () => {
  vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => { throw new Error("denied"); });
  render("/register");
  click(button("开始计时"));
  click(radio("step", 0));
  click(radio("reason", 2));
  click(button("核对答案"));
  expect(host.textContent).toContain("再看看第 3 步");
  expect(host.textContent).toContain("本次诊断仅在当前页面显示");
  expect(host.querySelector("a")?.getAttribute("href")).toBe("/register?from=try&challenge=limit&step=0");
  expect(host.querySelector("a")?.textContent).toBe("注册并继续跟进这个错因");
});

it("rejects an answer after the deadline even before a throttled tab updates the timer", () => {
  render();
  click(button("开始计时"));
  click(radio("step", 2));
  click(radio("reason", 0));
  vi.setSystemTime(Date.now() + 91_000);
  click(button("核对答案"));
  expect(timer()).toBe("00:00");
  expect(host.textContent).toContain("时间到了");
  expect(window.sessionStorage.getItem(key)).toBeNull();
});

it("switches questions without carrying over choices or the old deadline", () => {
  render();
  click(button("开始计时"));
  click(radio("step", 2));
  act(() => vi.advanceTimersByTime(88_000));
  const select = host.querySelector("select")!;
  act(() => {
    select.value = "matrix";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  act(() => vi.advanceTimersByTime(3_000));
  expect(timer()).toBe("01:30");
  expect(radio("step", 2).checked).toBe(false);
  expect(host.textContent).toContain("AB = AC");
});

it("allows immediate first-click auto-start, locks answering while paused, and submits after resume", () => {
  render("/register");
  expect(host.querySelector("fieldset")?.disabled).toBe(false);
  expect(button("开始计时")).toBeTruthy();

  click(radio("step", 2));
  expect(button("暂停")).toBeTruthy();
  act(() => vi.advanceTimersByTime(5_000));
  expect(timer()).toBe("01:25");

  click(button("暂停"));
  expect(button("继续计时")).toBeTruthy();
  expect(host.querySelectorAll("fieldset")[0]?.disabled).toBe(true);
  expect(host.querySelectorAll("fieldset")[1]?.disabled).toBe(true);
  expect(button("核对答案").disabled).toBe(true);

  click(button("继续计时"));
  expect(host.querySelectorAll("fieldset")[1]?.disabled).toBe(false);
  click(radio("reason", 0));
  expect(button("核对答案").disabled).toBe(false);
  click(button("核对答案"));
  expect(host.textContent).toContain("步骤和原因都找对了");
});

it("supports initial ?lang=en&challenge=os_vm_tlb deep link and toggles cleanly between EN and 中文", () => {
  render("/register", { initialLocale: "en", initialChallengeId: "os_vm_tlb" });
  expect(host.querySelector("main")?.getAttribute("lang")).toBe("en");
  expect(host.textContent).toContain("Spot the Broken Step");
  expect(host.textContent).toContain("Effective Access Time (EAT)");
  expect(host.querySelector<HTMLSelectElement>("select")?.value).toBe("os_vm_tlb");

  click(radio("step", 2));
  click(radio("reason", 1));
  click(button("Check answer"));
  expect(host.textContent).toContain("You nailed both the broken step and the reason.");
  expect(host.querySelector("a")?.textContent).toBe("Sign up to continue from this diagnosis");
  expect(host.querySelector("a")?.getAttribute("href")).toBe("/register?from=try&challenge=os_vm_tlb&step=2&lang=en");

  const toggle = host.querySelector<HTMLButtonElement>('button[aria-label="切换为中文"]')!;
  click(toggle);
  expect(host.querySelector("main")?.getAttribute("lang")).toBe("zh");
  expect(host.textContent).toContain("找出推导中的错步");
  expect(host.textContent).toContain("步骤和原因都找对了");
  expect(host.querySelector("a")?.getAttribute("href")).toBe("/register?from=try&challenge=os_vm_tlb&step=2");
});

it("copies the formatted diagnosis card to clipboard with temporary confirmation and handles fallback", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });

  render("/register", { initialLocale: "en", initialChallengeId: "os_deadlock" });
  click(radio("step", 2));
  click(radio("reason", 0));
  click(button("Check answer"));

  await act(async () => { button("Copy result card").click(); });
  expect(writeText).toHaveBeenCalledTimes(1);
  const copiedText = writeText.mock.calls[0]?.[0] as string;
  expect(copiedText).toContain("CS Systems · Deadlock & Safety Check");
  expect(copiedText).toContain("2/2 — spotted both the broken step and why it breaks");
  expect(copiedText).not.toContain("Need ≤ Work");
  expect(copiedText).toContain("/try?lang=en&challenge=os_deadlock");
  expect(button("Copied")).toBeTruthy();

  act(() => vi.advanceTimersByTime(2_600));
  expect(button("Copy result card")).toBeTruthy();

  writeText.mockRejectedValueOnce(new Error("blocked"));
  await act(async () => { button("Copy result card").click(); });
  expect(button("Copy unavailable")).toBeTruthy();
  expect(host.querySelector("textarea")?.value).toContain("/try?lang=en&challenge=os_deadlock");
});

it("formats concise spoiler-free Chinese diagnosis card text", () => {
  const challenge = challenges.find(item => item.id === "os_vm_tlb")!;
  const text = formatDiagnosisCardText({
    question: challenge,
    receipt: { challenge: "os_vm_tlb", step: 2, reason: 1 },
    locale: "zh",
    origin: "https://aistudy.example",
  });
  expect(text).toContain("408 操作系统 · 虚拟内存与 TLB");
  expect(text).toContain("2/2 · 一次揪出错步与原因");
  expect(text).not.toContain("第 3 步");
  expect(text).not.toContain("两次主存访问");
  expect(text).toContain("https://aistudy.example/try?challenge=os_vm_tlb");
});

it("only supersedes a previous handoff after submitting a deep-linked question, even if issuance fails", async () => {
  const old = JSON.stringify({ challenge: "limit", step: 0, settled: true });
  window.sessionStorage.setItem(handoffStorageKey, old);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 503 })));
  render("/login", { initialChallengeId: "os_vm_tlb" });
  expect(window.sessionStorage.getItem(handoffStorageKey)).toBe(old);
  click(radio("step", 0));
  click(radio("reason", 0));
  await act(async () => button("核对答案").click());
  expect(JSON.parse(window.sessionStorage.getItem(key)!)).toEqual({ challenge: "os_vm_tlb", step: 0, reason: 0 });
  expect(window.sessionStorage.getItem(handoffStorageKey)).toBeNull();
});

it("requests and stores signed handoff on incorrect answers, and clears it on correct answers or restart", async () => {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ receipt: "signed.handoff-1" }), { status: 201 }),
  );
  vi.stubGlobal("fetch", fetchMock);

  render("/register");
  click(radio("step", 0));
  click(radio("reason", 1));
  click(button("核对答案"));
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledWith("/api/opening/public-try/misconception-handoff", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ challenge: "limit", step: 0, reason: 1 }),
    signal: expect.any(AbortSignal),
  });
  expect(JSON.parse(window.sessionStorage.getItem(handoffStorageKey)!)).toEqual({
    challenge: "limit",
    step: 0,
    receipt: "signed.handoff-1",
  });

  click(button("重新作答"));
  expect(window.sessionStorage.getItem(handoffStorageKey)).toBeNull();

  window.sessionStorage.setItem(
    handoffStorageKey,
    JSON.stringify({ challenge: "limit", step: 0, receipt: "stale.receipt" }),
  );
  click(radio("step", 2));
  click(radio("reason", 0));
  click(button("核对答案"));

  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(window.sessionStorage.getItem(handoffStorageKey)).toBeNull();
});
