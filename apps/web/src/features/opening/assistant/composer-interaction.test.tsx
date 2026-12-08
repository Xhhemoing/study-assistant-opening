// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Composer, type ComposerSubmit, type ComposerSubmitResult } from "./composer";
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

it("hides foreground privacy switcher and keeps override intact across privacy prop updates", async () => {
  const submit = vi.fn();
  const props = { draft: "解释这一步", modePrefill: { mode: "hint" as const, nonce: 1 }, onDraftChange() {}, onSubmit: submit, onPrivacyChange: vi.fn() };
  await act(async () => root.render(<Composer {...props} privacy="saved" />));
  expect(host.querySelector('[aria-label="隐私模式"]')).toBeNull();
  expect(host.textContent).toContain("只给提示");
  await act(async () => root.render(<Composer {...props} privacy="ephemeral" />));
  expect(host.textContent).toContain("只给提示");
  await send();
  expect(submit.mock.lastCall?.[0]).toMatchObject({ privacy: "ephemeral", mode: "hint" });
});

it("prepares a reversible reply-style choice without sending or overwriting the current question", async () => {
  const submit = vi.fn();
  function Parent() {
    const [mode, setMode] = useState<{ mode: TutorMode; nonce: number } | null>(null);
    return <><MessageList messages={[{ id: "reply", role: "assistant", text: "刚才的回答", status: "complete", citations: [], citationLabels: [] }]} artifactsEnabled={false} proseEnabled={false} onReplyMode={next => setMode({ mode: next, nonce: 1 })} />
      <Composer draft="保留我正在写的问题" modePrefill={mode} onClearIntentOverride={() => setMode(null)} onDraftChange={() => undefined} onSubmit={submit} /></>;
  }
  await act(async () => root.render(<Parent />));
  await act(async () => Array.from(host.querySelectorAll("button")).find(button => button.textContent === "我没懂")!.click());
  expect(submit).not.toHaveBeenCalled();
  expect(host.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("保留我正在写的问题");
  expect(host.querySelector('[aria-label="撤回本轮选择，恢复自动判断"]')).not.toBeNull();
  await undo(); await send();
  expect(submit.mock.lastCall?.[0]).not.toHaveProperty("mode");
});

it("supports dragging and pasting files when onFiles is provided, while leaving plain text paste untouched", async () => {
  const onFiles = vi.fn();
  const submit = vi.fn();
  await act(async () => root.render(<Composer draft="" onDraftChange={() => undefined} onSubmit={submit} onFiles={onFiles} />));
  const form = host.querySelector("form")!;
  const textarea = host.querySelector("textarea")!;

  const pdf = new File(["pdf"], "notes.pdf", { type: "application/pdf" });
  const dragEnter = new Event("dragenter", { bubbles: true, cancelable: true });
  Object.defineProperty(dragEnter, "dataTransfer", { value: { types: ["Files"], files: [] } });
  await act(async () => { form.dispatchEvent(dragEnter); });
  expect(dragEnter.defaultPrevented).toBe(true);
  expect(form.getAttribute("data-dragging-files")).toBe("true");

  const drop = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(drop, "dataTransfer", { value: { types: ["Files"], files: [pdf] } });
  await act(async () => { form.dispatchEvent(drop); });
  expect(drop.defaultPrevented).toBe(true);
  expect(form.getAttribute("data-dragging-files")).toBeNull();
  expect(onFiles).toHaveBeenCalledTimes(1);
  expect(onFiles.mock.calls[0]?.[0]).toEqual([pdf]);

  // Plain text paste must not be prevented or trigger onFiles
  const textPaste = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(textPaste, "clipboardData", { value: { items: [{ kind: "string", getAsFile: () => null }], files: [] } });
  await act(async () => { textarea.dispatchEvent(textPaste); });
  expect(textPaste.defaultPrevented).toBe(false);
  expect(onFiles).toHaveBeenCalledTimes(1);

  // Image paste calls preventDefault and delivers normalized file
  const screenshot = new File(["img"], "", { type: "image/png" });
  const imagePaste = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(imagePaste, "clipboardData", { value: { items: [{ kind: "file", getAsFile: () => screenshot }], files: [] } });
  await act(async () => { textarea.dispatchEvent(imagePaste); });
  expect(imagePaste.defaultPrevented).toBe(true);
  expect(onFiles).toHaveBeenCalledTimes(2);
  expect(onFiles.mock.calls[1]?.[0]?.[0]?.name).toMatch(/^粘贴截图-\d{6}\.png$/);
});

it("does not intercept paste or drop when onFiles is omitted", async () => {
  await act(async () => root.render(<Composer draft="" onDraftChange={() => undefined} onSubmit={vi.fn()} />));
  const textarea = host.querySelector("textarea")!;
  const screenshot = new File(["img"], "shot.png", { type: "image/png" });
  const imagePaste = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(imagePaste, "clipboardData", { value: { items: [{ kind: "file", getAsFile: () => screenshot }], files: [] } });
  await act(async () => { textarea.dispatchEvent(imagePaste); });
  expect(imagePaste.defaultPrevented).toBe(false);
});

it("offers / learning intents on a fresh draft and writes the existing single-turn override", async () => {
  const submit = vi.fn<(input: ComposerSubmit) => Promise<ComposerSubmitResult>>().mockResolvedValue({ accepted: true });
  function Parent() {
    const [draft, setDraft] = useState("");
    return <Composer draft={draft} onDraftChange={setDraft} onSubmit={submit} queryAvailable />;
  }
  await act(async () => root.render(<Parent />));
  const textarea = host.querySelector("textarea")!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  const type = async (value: string) => act(async () => { setValue.call(textarea, value); textarea.dispatchEvent(new Event("input", { bubbles: true })); });

  await type("/");
  expect(textarea.getAttribute("aria-expanded")).toBe("true");
  const options = () => Array.from(host.querySelectorAll<HTMLElement>('[role="option"]'));
  expect(options()).toHaveLength(4);
  expect(options()[0]?.textContent).toContain("/提示");
  expect(options()[3]?.textContent).toContain("/查记录");

  // 方向键在菜单内移动高亮；Enter 只写入单轮覆盖并清空触发符，绝不发送。
  await act(async () => { textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
  expect(options()[1]?.getAttribute("aria-selected")).toBe("true");
  await act(async () => { textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  expect(submit).not.toHaveBeenCalled();
  expect(textarea.value).toBe("");
  expect(textarea.getAttribute("aria-expanded")).toBe("false");
  expect(host.textContent).toContain("展开讲解");

  await type("/");
  await act(async () => { textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(textarea.getAttribute("aria-expanded")).toBe("false");

  await type("解释这一步");
  await send();
  expect(submit.mock.lastCall?.[0]).toMatchObject({ text: "解释这一步", mode: "explain" });
});

it("keeps IME composition from confirming a slash intent", async () => {  const submit = vi.fn(), changeDraft = vi.fn();
  await act(async () => root.render(<Composer draft="/" onDraftChange={changeDraft} onSubmit={submit} />));
  const textarea = host.querySelector("textarea")!;
  await act(async () => { textarea.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
  await act(async () => { textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  expect(submit).not.toHaveBeenCalled();
  // 合成中的 Enter 交回输入法：既不选意图（不清空触发符）也不提交。
  expect(changeDraft).not.toHaveBeenCalled();
  await act(async () => { textarea.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })); });
});

it("lights the orbiting composer loader only while a reply is pending", async () => {
  await act(async () => root.render(<Composer draft="继续" pending onDraftChange={() => undefined} onSubmit={vi.fn()} />));
  expect(host.querySelector("[data-composer-loader]")?.getAttribute("data-composer-loader")).toBe("active");
  expect(host.querySelector("[data-composer-loader]")?.className).toContain("opacity-100");
  await act(async () => root.render(<Composer draft="继续" onDraftChange={() => undefined} onSubmit={vi.fn()} />));
  expect(host.querySelector("[data-composer-loader]")?.getAttribute("data-composer-loader")).toBe("idle");
  expect(host.querySelector("[data-composer-loader]")?.className).toContain("opacity-0");
});

it("hides the record-query intent when learning records are not queryable", async () => {
  await act(async () => root.render(<Composer draft="/" onDraftChange={() => undefined} onSubmit={vi.fn()} />));
  const options = Array.from(host.querySelectorAll('[role="option"]')).map(option => option.textContent ?? "");
  expect(options).toHaveLength(3);
  expect(options.join("|")).not.toContain("/查记录");
});

it("offers @ material mentions, mounts into context without sending, and ignores emails", async () => {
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

  // 邮箱里的 @ 不得误触材料菜单
  await type("联系 user@example.com");
  expect(textarea.getAttribute("aria-expanded")).toBe("false");

  // 空格后输入 @ 展示未挂载的材料
  await type("帮我解释 @");
  expect(textarea.getAttribute("aria-expanded")).toBe("true");
  const options = () => Array.from(host.querySelectorAll<HTMLElement>('[role="option"]'));
  expect(options()).toHaveLength(2);
  expect(options().map(node => node.textContent).join("|")).not.toContain("已挂载讲义.pdf");

  await act(async () => { textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
  expect(options()[1]?.getAttribute("aria-selected")).toBe("true");
  await act(async () => { textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  expect(submit).not.toHaveBeenCalled();
  expect(selected).toEqual(["src-2"]);
  expect(textarea.value).toBe("帮我解释 ");
  expect(textarea.getAttribute("aria-expanded")).toBe("false");
  expect(host.textContent).toContain("特征值习题.pdf");
});
