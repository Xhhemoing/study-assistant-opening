// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stack408Cartridge } from "@aistudy/domain/opening/cartridges";
import { IELTS_WRITING_SPEAKING_FIXTURE } from "../ielts";

vi.mock("../v3/motion/view-transition", () => ({
  TransitionLink: ({
    href,
    children,
    className,
  }: {
    href: string;
    children: ReactNode;
    className?: string;
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

import { CartridgesHub } from "./cartridges-hub";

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
  });

  it("mounts the IELTS writing workbench, speaking transfer card, and 408 stack cartridge probes", async () => {
    await act(async () => root.render(<CartridgesHub />));

    expect(host.querySelector('a[href="/opening/courses"]')).not.toBeNull();
    expect(host.textContent).toContain(IELTS_WRITING_SPEAKING_FIXTURE.promptTitleZh);
    expect(
      host.querySelector('[aria-label="雅思口语 Part 3 迁移复述卡片"]'),
    ).not.toBeNull();

    const stackSection = host.querySelector('[aria-label="408 栈卡带"]');
    expect(stackSection).not.toBeNull();
    expect(stackSection?.textContent).toContain(stack408Cartridge.manifest.id);
    for (const probe of stack408Cartridge.listProbes()) {
      expect(stackSection?.textContent).toContain(probe.probeId);
    }
  });

  it("evaluates speaking feedback out of the box when submitting a transcript", async () => {
    await act(async () => root.render(<CartridgesHub />));

    const textarea = host.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="口语复述记录输入框"]',
    )!;
    const duration = host.querySelector<HTMLInputElement>(
      'input[aria-label="口语作答时长秒数"]',
    )!;
    const evaluateButton = host.querySelector<HTMLButtonElement>("[data-speaking-evaluate]")!;

    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
        textarea,
        "Investing in urban rail helps alleviate chronic congestion and lowers per-capita emissions while feeder buses serve outer suburbs.",
      );
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        duration,
        "65",
      );
      duration.dispatchEvent(new Event("input", { bubbles: true }));
    });

    await act(async () => {
      evaluateButton.click();
    });

    expect(host.querySelector("[data-speaking-epistemic]")).not.toBeNull();
  });
});
