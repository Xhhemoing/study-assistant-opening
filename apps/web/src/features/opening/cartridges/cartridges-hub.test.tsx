// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../v3/motion/view-transition", () => ({
  TransitionLink: ({
    href,
    direction,
    children,
    className,
  }: {
    href: string;
    direction?: string;
    children: ReactNode;
    className?: string;
  }) => (
    <a href={href} data-direction={direction} className={className}>
      {children}
    </a>
  ),
}));

import OpeningCartridgesPage from "../../../app/(opening)/opening/courses/cartridges/page";
import { parseCartridgeTrack } from "./cartridges-hub";
import { resetOpeningLocale, setOpeningLocale } from "../opening-copy";

describe("CartridgesHub", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    resetOpeningLocale();
  });

  it("renders plain-language STEM practice hub, interactive 408 entry link, and sanitized probes without leaking internal IDs or spoilers", async () => {
    const page = await OpeningCartridgesPage({});
    await act(async () => root.render(page));

    expect(host.querySelector("h1")?.textContent).toBe("专项练习");
    const coursesBackLink = host.querySelector('a[href="/opening/courses"]');
    expect(coursesBackLink).not.toBeNull();
    expect(coursesBackLink?.getAttribute("data-direction")).toBe("back");

    const stackSection = host.querySelector('[aria-label="408 栈专项练习"]');
    expect(stackSection).not.toBeNull();
    expect(stackSection?.textContent).toContain("408 数据结构 · 顺序栈专项练习");
    expect(stackSection?.textContent).toContain("第 1 题");
    expect(stackSection?.textContent).toContain("第 2 题");
    expect(stackSection?.textContent).toContain("第 3 题");
    expect(stackSection?.textContent).toContain("LIFO 状态追踪");
    expect(stackSection?.textContent).toContain("栈顶指针约定");
    expect(stackSection?.textContent).toContain("出栈序列可行性");

    const stackEntryLink = stackSection?.querySelector('a[href="/opening/courses/cartridges/stack-408"]');
    expect(stackEntryLink).not.toBeNull();
    expect(stackEntryLink?.getAttribute("data-direction")).toBe("forward");
    expect(stackEntryLink?.textContent).toContain("进入 408 栈练习");

    const serializedProps = JSON.stringify(page.props);
    for (const forbidden of [
      "即将接入完整交互",
      "L4_EVIDENCE",
      "catalan-invalid",
      "卡带工坊",
      "408.stack.v1",
      "队列混淆",
      "绕过 LIFO",
      "IELTS",
      "雅思",
    ]) {
      expect(host.textContent).not.toContain(forbidden);
      expect(serializedProps).not.toContain(forbidden);
    }
  });

  it("forwards valid conversation query param to the 408 workbench link and drops invalid values", async () => {
    const convId = "11111111-2222-4333-8444-555555555555";
    const validPage = await OpeningCartridgesPage({
      searchParams: Promise.resolve({ conversation: convId }),
    });
    await act(async () => root.render(validPage));

    const stackEntryLink = host.querySelector(
      `a[href="/opening/courses/cartridges/stack-408?conversation=${convId}"]`,
    );
    expect(stackEntryLink).not.toBeNull();
    expect(stackEntryLink?.getAttribute("data-direction")).toBe("forward");

    const coursesBackLink = host.querySelector(`a[href="/opening/courses?conversation=${convId}"]`);
    expect(coursesBackLink).not.toBeNull();

    const invalidPage = await OpeningCartridgesPage({
      searchParams: Promise.resolve({ conversation: "not-a-uuid" }),
    });
    await act(async () => root.render(invalidPage));

    expect(host.querySelector('a[href="/opening/courses/cartridges/stack-408"]')).not.toBeNull();
    expect(host.querySelector('a[href*="not-a-uuid"]')).toBeNull();
  });

  it("renders Practice sets labels in English when locale switches", async () => {
    const page = await OpeningCartridgesPage({});
    await act(async () => root.render(page));
    await act(async () => { setOpeningLocale("en"); });
    expect(host.querySelector("h1")?.textContent).toBe("Practice sets");
    expect(host.textContent).toContain("Back to courses");
    expect(host.textContent).toContain("Open 408 stack practice");
  });

  it("parses cartridge track query values with a strict STEM allowlist", () => {
    expect(parseCartridgeTrack("408")).toBe("408");
    expect(parseCartridgeTrack("all")).toBe("all");
    expect(parseCartridgeTrack(undefined)).toBe("all");
    expect(parseCartridgeTrack("")).toBe("all");
    expect(parseCartridgeTrack("ielts")).toBe("all");
    expect(parseCartridgeTrack("math")).toBe("all");
    expect(parseCartridgeTrack(["408"])).toBe("all");
  });

  it("exposes bilingual workspace warmup link when initialTrack is 408", async () => {
    const page = await OpeningCartridgesPage({
      searchParams: Promise.resolve({ track: "408" }),
    });
    await act(async () => root.render(page));

    const zhWarmup = host.querySelector('a[href="/opening/practice?view=warmup"]');
    expect(zhWarmup).not.toBeNull();
    expect(zhWarmup?.textContent).toContain("三题热身");

    await act(async () => {
      setOpeningLocale("en");
    });

    const enWarmup = host.querySelector('a[href="/opening/practice?view=warmup&lang=en"]');
    expect(enWarmup).not.toBeNull();
    expect(enWarmup?.textContent).toContain("Three-question warmup");
    expect(host.querySelector('a[href="/opening/practice?view=warmup"]')).toBeNull();
  });
});
