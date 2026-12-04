// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import axe from "axe-core";
import { buildComposerMentionOptions } from "./assistant-view";
import { Composer, type ComposerSubmit, type ComposerSubmitResult } from "./composer";
import { MAX_ASSISTANT_SOURCE_IDS } from "./course-source-selection";
import { MessageList } from "./message-list";
import type { ComposerPurpose, TutorMode } from "@aistudy/contracts";

let host: HTMLDivElement, root: Root;
beforeEach(() => { Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
const send = () => act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
const undo = () => act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="撤回本轮选择，恢复自动判断"]')!.click(); });

it.each([false, true])("forces saved practice submissions and preserves retry/double-send protection (compact: %s)", async compact => {
  let finish!: (result: ComposerSubmitResult) => void;
  const first = new Promise<ComposerSubmitResult>(resolve => { finish = resolve; });
  const submit = vi.fn<(input: ComposerSubmit) => Promise<ComposerSubmitResult>>()
    .mockReturnValueOnce(first)
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue({ accepted: true });
  await act(async () => root.render(<Composer compact={compact} practiceMode privacy="ephemeral"
    draft="给我一个提示" onDraftChange={() => undefined} onSubmit={submit} onPrivacyChange={() => undefined} />));
  expect(host.textContent).toContain("练习辅导会保存对话并记录帮助");
  expect(host.querySelector('[aria-label="隐私模式"]')).toBeNull();
  await act(async () => {
    const form = host.querySelector("form")!;
    for (let i = 0; i < 2; i++) form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(submit).toHaveBeenCalledOnce();
  expect(submit.mock.calls[0]?.[0]).toMatchObject({ text: "给我一个提示", privacy: "saved" });
  await act(async () => finish({ accepted: false }));
  await send(); // Network failure must retain the same logical request too.
  await send();
  expect(submit).toHaveBeenCalledTimes(3);
  expect(submit.mock.calls[1]?.[0]).toEqual(submit.mock.calls[0]?.[0]);
  expect(submit.mock.calls[2]?.[0]).toEqual(submit.mock.calls[0]?.[0]);
  await send(); // An accepted send ends the retry chain.
  expect(submit).toHaveBeenCalledTimes(4);
  expect(submit.mock.lastCall?.[0].clientKey).not.toBe(submit.mock.calls[0]?.[0].clientKey);
  expect(submit.mock.lastCall?.[0].privacy).toBe("saved");
});

it("sends an ordinary question without required routing choices and leaves only attachment/send below the input", async () => {
  const submit = vi.fn<(input: ComposerSubmit) => Promise<ComposerSubmitResult>>().mockResolvedValue({ accepted: true });
  await act(async () => root.render(<Composer draft="请解释矩阵乘法" onDraftChange={() => undefined} onSubmit={submit} onContext={() => undefined} onPrivacyChange={() => undefined} />));
  const footer = host.querySelector('[aria-label="消息操作"]')!;
  expect(footer.querySelectorAll("button")).toHaveLength(2);
  expect(footer.querySelector("select,details")).toBeNull();
  await send();
  expect(submit).toHaveBeenCalledOnce();
  expect(submit.mock.calls[0]?.[0]).toMatchObject({ text: "请解释矩阵乘法", privacy: "saved" });
  expect(submit.mock.calls[0]?.[0]).not.toHaveProperty("mode");
  expect(submit.mock.calls[0]?.[0]).not.toHaveProperty("purpose");
  expect(submit.mock.calls[0]?.[0]).not.toHaveProperty("querySystem");
});

it("keeps an unconfirmed override retry stable, and undo returns to automatic routing with a new logical key", async () => {
  const submit = vi.fn<(input: ComposerSubmit) => Promise<ComposerSubmitResult>>().mockResolvedValue({ accepted: false });
  await act(async () => root.render(<Composer draft="解释这一题" modePrefill={{ mode: "hint", nonce: 1 }} purposePrefill={{ purpose: "answer", nonce: 1 }} onDraftChange={() => undefined} onSubmit={submit} />));
  expect(host.textContent).toContain("只给提示");
  await send(); await send();
  expect(submit.mock.calls[0]?.[0]).toMatchObject({ mode: "hint", purpose: "answer" });
  expect(submit.mock.calls[1]?.[0].clientKey).toBe(submit.mock.calls[0]?.[0].clientKey);
  await undo(); await send();
  expect(submit.mock.calls[2]?.[0]).not.toHaveProperty("mode");
  expect(submit.mock.calls[2]?.[0]).not.toHaveProperty("purpose");
  expect(submit.mock.calls[2]?.[0].clientKey).not.toBe(submit.mock.calls[1]?.[0].clientKey);
});

it.each(["send", "undo"])("does not resurrect a one-turn purpose after %s and a composer remount", async action => {
  const submit = vi.fn<(input: ComposerSubmit) => Promise<ComposerSubmitResult>>().mockResolvedValue({ accepted: true });
  function Parent({ version }: { version: number }) {
    const [purpose, setPurpose] = useState<{ purpose: ComposerPurpose; nonce: number } | null>({ purpose: "plan", nonce: 1 });
    return <Composer key={version} draft="帮我看看这道题" purposePrefill={purpose} onClearIntentOverride={() => setPurpose(null)} onDraftChange={() => undefined} onSubmit={submit} />;
  }
  await act(async () => root.render(<Parent version={0} />));
  expect(host.textContent).toContain("准备计划");
  if (action === "send") await send(); else await undo();
  await act(async () => root.render(<Parent version={1} />));
  expect(host.textContent).not.toContain("准备计划");
  await send();
  expect(submit.mock.lastCall?.[0]).not.toHaveProperty("purpose");
});

it("allows automatic record followups despite unavailable AI context, and never locks editing when records are disabled", async () => {
  const submit = vi.fn();
  const history = [{ role: "user", text: "我今天有哪些学习任务？" }];
  await act(async () => root.render(<Composer draft="那明天呢？" history={history} queryAvailable contextBlocked onDraftChange={() => undefined} onSubmit={submit} />));
  expect(host.querySelector<HTMLButtonElement>('[aria-label="发送"]')?.disabled).toBe(false);
  await send();
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({ text: "那明天呢？" }));
  expect(submit.mock.lastCall?.[0]).not.toHaveProperty("querySystem");
  await act(async () => root.render(<Composer draft="我的学习进度怎么样？" queryAvailable={false} contextBlocked onDraftChange={() => undefined} onSubmit={submit} />));
  expect(host.querySelector<HTMLButtonElement>('[aria-label="发送"]')?.disabled).toBe(true);
  expect(host.querySelector<HTMLTextAreaElement>("textarea")?.disabled).toBe(false);
  expect(host.textContent).toContain("学习记录暂时不可查询");
});

it("keeps privacy explicit and does not carry a saved-chat override into the temporary branch", async () => {
  const submit = vi.fn(), changePrivacy = vi.fn();
  const props = { draft: "解释这一步", modePrefill: { mode: "hint" as const, nonce: 1 }, onDraftChange() {}, onSubmit: submit, onPrivacyChange: changePrivacy };
  await act(async () => root.render(<Composer {...props} privacy="saved" />));
  const select = host.querySelector<HTMLSelectElement>('[aria-label="隐私模式"]')!;
  await act(async () => { select.value = "ephemeral"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(changePrivacy).toHaveBeenCalledExactlyOnceWith("ephemeral");
  await act(async () => root.render(<Composer {...props} privacy="ephemeral" />));
  expect(host.textContent).not.toContain("只给提示");
  await send();
  expect(submit.mock.lastCall?.[0]).toMatchObject({ privacy: "ephemeral" });
  expect(submit.mock.lastCall?.[0]).not.toHaveProperty("mode");
});

it("prepares a reversible reply-style choice without sending or overwriting the current question", async () => {
  const submit = vi.fn();
  function Parent() {
    const [mode, setMode] = useState<{ mode: TutorMode; nonce: number } | null>(null);
    return <><MessageList messages={[{ id: "reply", role: "assistant", text: "刚才的回答", status: "complete", citations: [], citationLabels: [] }]} artifactsEnabled={false} proseEnabled={false} onReplyMode={next => setMode({ mode: next, nonce: 1 })} />
      <Composer draft="保留我正在写的问题" modePrefill={mode} onClearIntentOverride={() => setMode(null)} onDraftChange={() => undefined} onSubmit={submit} /></>;
  }
  await act(async () => root.render(<Parent />));
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="更多操作"]')!.click());
  await act(async () => Array.from(host.querySelectorAll("button")).find(button => button.textContent?.includes("听不懂"))!.click());
  expect(submit).not.toHaveBeenCalled();
  expect(host.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("保留我正在写的问题");
  expect(host.querySelector('[aria-label="撤回本轮选择，恢复自动判断"]')).not.toBeNull();
  await undo(); await send();
  expect(submit.mock.lastCall?.[0]).not.toHaveProperty("mode");
});

it("lights the orbiting composer loader only while a reply is pending", async () => {
  await act(async () => root.render(<Composer draft="继续" pending onDraftChange={() => undefined} onSubmit={vi.fn()} />));
  const loader = host.querySelector("[data-composer-loader]")!;
  expect(loader.getAttribute("data-composer-loader")).toBe("active");
  expect(loader.className).toContain("composer-orbit");
  expect(loader.className).toContain("opacity-100");
  await act(async () => root.render(<Composer draft="继续" onDraftChange={() => undefined} onSubmit={vi.fn()} />));
  expect(host.querySelector("[data-composer-loader]")?.getAttribute("data-composer-loader")).toBe("idle");
  expect(host.querySelector("[data-composer-loader]")?.className).toContain("opacity-0");
});

it("offers @ material mentions, ignores emails, filters mounted chips, and navigates without submitting", async () => {
  const submit = vi.fn<(input: ComposerSubmit) => Promise<ComposerSubmitResult>>().mockResolvedValue({ accepted: true });
  const mentionOptions = [
    { id: "src-1", label: "线代第3章讲义.pdf", detail: "本课资料" },
    { id: "src-2", label: "特征值习题.pdf" },
    { id: "src-3", label: "已挂载讲义.pdf" },
  ];
  const selected: string[] = [];
  function Parent() {
    const [draft, setDraft] = useState("");
    const [chips, setChips] = useState([{ id: "src-3", label: "已挂载讲义.pdf" }]);
    return <Composer
      questionMode
      draft={draft}
      onDraftChange={setDraft}
      onSubmit={submit}
      contextChips={chips}
      mentionOptions={mentionOptions}
      onSelectMention={id => {
        selected.push(id);
        const found = mentionOptions.find(item => item.id === id);
        if (found) setChips(current => [...current, { id: found.id, label: found.label }]);
      }}
    />;
  }
  await act(async () => root.render(<Parent />));
  const textarea = host.querySelector("textarea")!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  const type = async (value: string) => act(async () => { setValue.call(textarea, value); textarea.dispatchEvent(new Event("input", { bubbles: true })); });
  const mentionRegion = () => host.querySelector<HTMLElement>('[role="region"][aria-label="快速挂载参考材料"]');
  const options = () => Array.from(mentionRegion()?.querySelectorAll<HTMLButtonElement>("button") ?? []);
  const assertNativeTextbox = () => {
    expect(textarea.hasAttribute("aria-expanded")).toBe(false);
    expect(textarea.hasAttribute("aria-controls")).toBe(false);
    expect(textarea.hasAttribute("aria-activedescendant")).toBe(false);
  };

  // 默认关闭态：纯原生 textbox，无非法 ARIA 属性
  assertNativeTextbox();
  expect(mentionRegion()).toBeNull();

  // 邮箱里的 @ 不得误触材料菜单
  await type("联系 user@example.com");
  assertNativeTextbox();
  expect(mentionRegion()).toBeNull();

  // 空格后输入 @ 展示未挂载的材料，已挂载的 contextChips 被过滤掉
  await type("帮我解释 @");
  assertNativeTextbox();
  expect(mentionRegion()).not.toBeNull();
  expect(options()).toHaveLength(2);
  expect(options()[0]?.getAttribute("data-active")).toBe("true");
  expect(options()[0]?.getAttribute("aria-current")).toBe("true");
  expect(options().map(node => node.textContent).join("|")).not.toContain("已挂载讲义.pdf");

  // 方向键在菜单内循环高亮，Escape 关闭菜单且不提交
  await act(async () => { textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
  expect(options()[1]?.getAttribute("data-active")).toBe("true");
  expect(options()[1]?.getAttribute("aria-current")).toBe("true");
  await act(async () => { textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(mentionRegion()).toBeNull();
  expect(submit).not.toHaveBeenCalled();

  // 继续输入过滤关键词后重新打开，Enter 只挂载材料并清理 @关键词，不触发 questionMode 提交
  await type("帮我解释 @特征");
  expect(mentionRegion()).not.toBeNull();
  expect(options()).toHaveLength(1);
  expect(options()[0]?.textContent).toContain("特征值习题.pdf");
  await act(async () => { textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  expect(submit).not.toHaveBeenCalled();
  expect(selected).toEqual(["src-2"]);
  expect(textarea.value).toBe("帮我解释 ");
  expect(mentionRegion()).toBeNull();
  expect(host.textContent).toContain("特征值习题.pdf");
});

it("passes axe-core with zero ARIA violations in both default and @ mention open states", async () => {
  const mentionOptions = [
    { id: "src-1", label: "线代第3章讲义.pdf", detail: "本课资料" },
    { id: "src-2", label: "特征值习题.pdf" },
  ];
  await act(async () => root.render(
    <Composer
      questionMode
      draft=""
      onDraftChange={() => undefined}
      onSubmit={vi.fn()}
      onPrivacyChange={() => undefined}
      onContext={() => undefined}
      mentionOptions={mentionOptions}
      onSelectMention={() => undefined}
    />,
  ));
  const axeOptions = { rules: { "color-contrast": { enabled: false } } };
  const closedResults = await axe.run(host, axeOptions);
  expect(closedResults.violations).toEqual([]);

  await act(async () => root.render(
    <Composer
      questionMode
      draft="帮我解释 @"
      onDraftChange={() => undefined}
      onSubmit={vi.fn()}
      onPrivacyChange={() => undefined}
      onContext={() => undefined}
      mentionOptions={mentionOptions}
      onSelectMention={() => undefined}
    />,
  ));
  expect(host.querySelector('[role="region"][aria-label="快速挂载参考材料"]')).not.toBeNull();
  const openResults = await axe.run(host, axeOptions);
  expect(openResults.violations).toEqual([]);
});

it("keeps IME composition from confirming a @ material mention or submitting", async () => {
  const submit = vi.fn();
  const selectMention = vi.fn();
  const changeDraft = vi.fn();
  await act(async () => root.render(
    <Composer
      questionMode
      draft="看看 @"
      onDraftChange={changeDraft}
      onSubmit={submit}
      mentionOptions={[{ id: "src-1", label: "高数讲义.pdf" }]}
      onSelectMention={selectMention}
    />,
  ));
  const textarea = host.querySelector("textarea")!;
  expect(host.querySelector('[role="region"][aria-label="快速挂载参考材料"]')).not.toBeNull();

  await act(async () => { textarea.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
  await act(async () => { textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  expect(submit).not.toHaveBeenCalled();
  expect(selectMention).not.toHaveBeenCalled();
  expect(changeDraft).not.toHaveBeenCalled();
  await act(async () => { textarea.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })); });

  await act(async () => { textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", keyCode: 229, bubbles: true, cancelable: true })); });
  expect(submit).not.toHaveBeenCalled();
  expect(selectMention).not.toHaveBeenCalled();
  expect(changeDraft).not.toHaveBeenCalled();
});

it("excludes unready or unuploaded sources from @ mention options and empties options at the 32-source cap", () => {
  const sources = [
    { id: "src-running", name: "解析中讲义.pdf", uploadState: "uploaded" as const, parseState: "running" as const },
    { id: "src-failed", name: "解析失败讲义.pdf", uploadState: "uploaded" as const, parseState: "failed" as const },
    { id: "src-pending", name: "待上传讲义.pdf", uploadState: "pending" as const, parseState: "ready" as const },
    { id: "src-other-ready", name: "其他就绪讲义.pdf", uploadState: "uploaded" as const, parseState: "ready" as const },
    { id: "src-course-ready", name: "本课就绪讲义.pdf", uploadState: "uploaded" as const, parseState: "ready" as const },
  ];
  const membershipIds = new Set(["src-running", "src-course-ready"]);

  expect(buildComposerMentionOptions(sources, membershipIds, 0)).toEqual([
    { id: "src-course-ready", label: "本课就绪讲义.pdf", detail: "本课资料" },
    { id: "src-other-ready", label: "其他就绪讲义.pdf", detail: undefined },
  ]);
  expect(buildComposerMentionOptions(sources, membershipIds, MAX_ASSISTANT_SOURCE_IDS)).toEqual([]);
});

it("does not open @ mention menu or strip @keyword once 32 context chips are mounted", async () => {
  const chips = Array.from({ length: MAX_ASSISTANT_SOURCE_IDS }, (_, index) => ({
    id: `src-${index + 1}`,
    label: `已选资料${index + 1}.pdf`,
  }));
  const mentionOptions = [{ id: "src-33", label: "第33份讲义.pdf", detail: "本课资料" }];
  const selectMention = vi.fn();
  const changeDraft = vi.fn();
  const submit = vi.fn<(input: ComposerSubmit) => Promise<ComposerSubmitResult>>().mockResolvedValue({ accepted: true });

  await act(async () => root.render(
    <Composer
      draft="帮我解释 @第33份"
      onDraftChange={changeDraft}
      onSubmit={submit}
      contextChips={chips}
      mentionOptions={mentionOptions}
      onSelectMention={selectMention}
    />,
  ));
  const textarea = host.querySelector("textarea")!;
  expect(host.querySelector('[role="region"][aria-label="快速挂载参考材料"]')).toBeNull();
  expect(textarea.placeholder).not.toContain("输入 @ 选材料");

  await act(async () => { textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  expect(selectMention).not.toHaveBeenCalled();
  expect(changeDraft).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
  expect(textarea.value).toBe("帮我解释 @第33份");

  await act(async () => root.render(
    <Composer
      questionMode
      draft="帮我解释 @第33份"
      onDraftChange={changeDraft}
      onSubmit={submit}
      contextChips={chips}
      mentionOptions={mentionOptions}
      onSelectMention={selectMention}
    />,
  ));
  expect(host.querySelector('[role="region"][aria-label="快速挂载参考材料"]')).toBeNull();
  await act(async () => { textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  expect(selectMention).not.toHaveBeenCalled();
  expect(changeDraft).not.toHaveBeenCalled();
  expect(submit).toHaveBeenCalledOnce();
  expect(submit.mock.calls[0]?.[0].text).toBe("帮我解释 @第33份");
});
