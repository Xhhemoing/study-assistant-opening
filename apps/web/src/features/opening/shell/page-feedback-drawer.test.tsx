// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildFeedbackTriageBundle,
  capturePageFeedbackContext,
  formatStatusFeedbackRow,
  PageFeedbackDrawer,
  sanitizeFeedbackPathname,
  sanitizeFeedbackText,
} from "./page-feedback-drawer";

describe("page feedback sanitization and formatting helpers", () => {
  it("percent-decodes safely, strips query/hash/local paths, and collapses non-allowlisted segments to :param", () => {
    expect(sanitizeFeedbackPathname("/opening/today?token=secret&email=a@b.com#sec")).toBe("/opening/today");
    expect(
      sanitizeFeedbackPathname("/opening/courses/11111111-1111-4111-8111-111111111111/study?foo=bar"),
    ).toBe("/opening/courses/:param/study");
    expect(sanitizeFeedbackPathname("/opening/courses/user%40example.com/study")).toBe(
      "/opening/courses/:param/study",
    );
    expect(sanitizeFeedbackPathname("/opening/library/private-note-slug")).toBe("/opening/library/:param");
    expect(sanitizeFeedbackPathname("/s/secret-share-token-abc")).toBe("/s/:param");
    expect(sanitizeFeedbackPathname("/opening/today/%E0%A4%A")).toBe("/opening/today/:param");
    expect(sanitizeFeedbackPathname("/opening/today%3Ftoken=secret")).toBe("/opening/today");
    expect(sanitizeFeedbackPathname("C:\\Users\\alice\\project\\secret.txt")).toBe("/");
    expect(sanitizeFeedbackPathname("C:/Users/alice/project/secret.txt")).toBe("/");
    expect(sanitizeFeedbackPathname("C%3A%5CUsers%5Calice%5Csecret.txt")).toBe("/");
    expect(sanitizeFeedbackPathname("/Users/alice/private/file.md")).toBe("/");
    expect(sanitizeFeedbackPathname("/home/bob/notes")).toBe("/");
  });

  it("redacts UUIDs, URL query/hash, Windows forward/backslash paths, emails, and tokens from text", () => {
    const clean = sanitizeFeedbackText(
      "点击提交后报错 user@example.com 11111111-1111-4111-8111-111111111111 Bearer secret-tok aistudy_session=abc123 C:\\Users\\alice\\a.txt D:/work/private/notes.md https://a.example/p?token=1#frag https://b.example/doc#secret-hash",
    );
    expect(clean).toContain("点击提交后报错");
    expect(clean).not.toContain("user@example.com");
    expect(clean).not.toContain("11111111-1111-4111-8111-111111111111");
    expect(clean).not.toContain("secret-tok");
    expect(clean).not.toContain("abc123");
    expect(clean).not.toContain("C:\\Users");
    expect(clean).not.toContain("D:/work");
    expect(clean).not.toContain("token=1");
    expect(clean).not.toContain("#frag");
    expect(clean).not.toContain("#secret-hash");
    expect(clean).toContain("https://a.example/p");
    expect(clean).toContain("https://b.example/doc");
  });

  it("builds a STATUS.md row and a DeepSeek-triage-compatible sanitized JSON diagnostic bundle", () => {
    const context = capturePageFeedbackContext({
      pathname: "/opening/review?secret=1",
      locale: "zh",
      viewportWidth: 1440,
      viewportHeight: 900,
      capturedAt: "2026-12-01T08:30:00.000Z",
    });
    expect(context).toEqual({
      pathname: "/opening/review",
      locale: "zh",
      viewport: "1440 x 900",
      capturedAt: "2026-12-01T08:30:00.000Z",
    });

    const row = formatStatusFeedbackRow({
      context,
      category: "grading_or_hint",
      observed: "第 2 步 | 判分未刷新",
      expected: "提交后 1 秒内更新判分",
    });
    expect(row).toBe("2026-12-01 | /opening/review（判分或提示异常） | 第 2 步 ／ 判分未刷新 | 提交后 1 秒内更新判分");

    const bundle = buildFeedbackTriageBundle({
      context,
      category: "grading_or_hint",
      observed: "第 2 步判分未刷新",
      expected: "提交后 1 秒内更新判分",
    });
    expect(bundle).toEqual({
      kind: "aistudy-page-feedback",
      formatVersion: 1,
      capturedAt: "2026-12-01T08:30:00.000Z",
      context: {
        pathname: "/opening/review",
        locale: "zh",
        viewport: "1440 x 900",
      },
      feedback: {
        category: "grading_or_hint",
        categoryLabel: "判分或提示异常",
        observed: "第 2 步判分未刷新",
        expected: "提交后 1 秒内更新判分",
      },
      statusRow: "2026-12-01 | /opening/review（判分或提示异常） | 第 2 步判分未刷新 | 提交后 1 秒内更新判分",
    });
  });
});

describe("PageFeedbackDrawer UI interactions", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function setTextareaValue(textarea: HTMLTextAreaElement, value: string) {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    setter?.call(textarea, value);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  }

  it("renders nothing when closed and opens with sanitized context, Escape handling, and focus restoration", async () => {
    const trigger = document.createElement("button");
    trigger.textContent = "触发";
    document.body.append(trigger);
    trigger.focus();

    const onClose = vi.fn();
    await act(async () => root.render(
      <PageFeedbackDrawer open={false} onClose={onClose} pathname="/opening/today?token=abc" locale="zh" />,
    ));
    expect(host.querySelector('[role="dialog"]')).toBeNull();

    await act(async () => root.render(
      <PageFeedbackDrawer open onClose={onClose} pathname="/opening/today?token=abc" locale="zh" />,
    ));
    const dialog = host.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.getAttribute("aria-label")).toBeNull();
    const labelledBy = dialog?.getAttribute("aria-labelledby");
    expect(labelledBy).toBeTruthy();
    expect(document.getElementById(labelledBy!)?.textContent).toBe("反馈此页");
    expect(host.querySelector('[data-feedback-context="pathname"]')?.textContent).toBe("/opening/today");
    expect(host.textContent).not.toContain("token=abc");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("关闭反馈抽屉");

    // Tab / Shift+Tab wraps focus inside the modal dialog
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, cancelable: true }));
    });
    expect(document.activeElement?.textContent).toContain("下载 JSON");

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", cancelable: true }));
    });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("关闭反馈抽屉");

    // Updating pathname/locale while open keeps user focus and original return target intact
    const textarea = host.querySelector<HTMLTextAreaElement>("textarea")!;
    textarea.focus();
    await act(async () => root.render(
      <PageFeedbackDrawer open onClose={onClose} pathname="/opening/library" locale="en" />,
    ));
    expect(document.activeElement).toBe(textarea);
    expect(host.querySelector('[data-feedback-context="pathname"]')?.textContent).toBe("/opening/library");

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true }));
    });
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(onClose).toHaveBeenCalledOnce();

    await act(async () => root.render(
      <PageFeedbackDrawer open={false} onClose={onClose} pathname="/opening/today" locale="zh" />,
    ));
    expect(document.activeElement).toBe(trigger);
    expect(fetch).not.toHaveBeenCalled();
    trigger.remove();
  });

  it("validates required inputs, copies STATUS row & JSON diagnostic bundle, and supports JSON download with zero network calls", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    const createObjectURL = vi.fn(() => "blob:feedback-test");
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, "createObjectURL", { value: createObjectURL, configurable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: revokeObjectURL, configurable: true });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);

    await act(async () => root.render(
      <PageFeedbackDrawer open onClose={vi.fn()} pathname="/opening/library" locale="zh" />,
    ));

    const copyRowBtn = [...host.querySelectorAll("button")].find(btn => btn.textContent?.includes("复制 STATUS 反馈行"))!;
    await act(async () => copyRowBtn.click());
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("请先填写");
    expect(writeText).not.toHaveBeenCalled();

    const formulaRadio = [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(btn =>
      btn.textContent?.includes("内容或公式错误"),
    )!;
    await act(async () => formulaRadio.click());

    const textareas = host.querySelectorAll<HTMLTextAreaElement>("textarea");
    await act(async () => {
      setTextareaValue(
        textareas[0]!,
        "公式渲染截断 user@example.com 11111111-1111-4111-8111-111111111111 C:/Users/alice/doc.md https://a.example/p?k=1#sec",
      );
      setTextareaValue(textareas[1]!, "完整展示公式换行");
    });

    await act(async () => copyRowBtn.click());
    expect(writeText).toHaveBeenCalledTimes(1);
    const copiedRow = writeText.mock.calls[0]![0] as string;
    expect(copiedRow).toContain("/opening/library（内容或公式错误）");
    expect(copiedRow).toContain("公式渲染截断 [redacted]");
    expect(copiedRow).toContain("完整展示公式换行");
    expect(copiedRow).not.toContain("user@example.com");
    expect(copiedRow).not.toContain("11111111-1111-4111-8111-111111111111");
    expect(copiedRow).not.toContain("C:/Users/alice");
    expect(copiedRow).not.toContain("?k=1");
    expect(copiedRow).not.toContain("#sec");

    const copyJsonBtn = [...host.querySelectorAll("button")].find(btn => btn.textContent?.includes("复制脱敏 JSON"))!;
    await act(async () => copyJsonBtn.click());
    expect(writeText).toHaveBeenCalledTimes(2);
    const rawJson = writeText.mock.calls[1]![0] as string;
    expect(rawJson).not.toContain("user@example.com");
    expect(rawJson).not.toContain("11111111-1111-4111-8111-111111111111");
    expect(rawJson).not.toContain("C:/Users/alice");
    expect(rawJson).not.toContain("?k=1");
    expect(rawJson).not.toContain("#sec");
    const parsedBundle = JSON.parse(rawJson) as Record<string, unknown>;
    expect(parsedBundle).toMatchObject({
      kind: "aistudy-page-feedback",
      formatVersion: 1,
      context: { pathname: "/opening/library", locale: "zh" },
      feedback: {
        category: "content_or_formula",
        categoryLabel: "内容或公式错误",
        observed: "公式渲染截断 [redacted] [redacted] [redacted] https://a.example/p",
        expected: "完整展示公式换行",
      },
    });

    const setTimeoutSpy = vi.spyOn(window, "setTimeout");
    const downloadBtn = [...host.querySelectorAll("button")].find(btn => btn.textContent?.includes("下载 JSON"))!;
    await act(async () => downloadBtn.click());
    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(clickSpy).toHaveBeenCalledOnce();
    expect(revokeObjectURL).not.toHaveBeenCalled();
    const revokeCall = setTimeoutSpy.mock.calls.find(([, delay]) => delay === 1000);
    expect(revokeCall).toBeDefined();
    (revokeCall![0] as () => void)();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:feedback-test");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("renders English copy when locale is en", async () => {
    await act(async () => root.render(
      <PageFeedbackDrawer open onClose={vi.fn()} pathname="/opening/agent" locale="en" />,
    ));
    const dialog = host.querySelector('[role="dialog"]');
    expect(dialog?.getAttribute("aria-label")).toBeNull();
    const labelledBy = dialog?.getAttribute("aria-labelledby");
    expect(document.getElementById(labelledBy!)?.textContent).toBe("Page feedback");
    expect(host.textContent).toContain("Copy STATUS row");
    expect(host.textContent).toContain("Copy diagnostic JSON");
  });
});
