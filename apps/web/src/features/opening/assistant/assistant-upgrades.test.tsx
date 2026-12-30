// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Composer } from "./composer";
import { MessageList } from "./message-list";
import type { ChatMessageView } from "./message-model";
import {
  EMPTY_VERSION_STATE,
  reconcileVersionState,
  resolveVersionedMessages,
  selectMessageVersion,
} from "./message-versions";
import type { UploadStripController } from "./upload-strip";

let host: HTMLDivElement, root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  if (typeof URL.createObjectURL !== "function") {
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:mock-thumb") });
  }
  if (typeof URL.revokeObjectURL !== "function") {
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
  }
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

function makeUploadController(overrides: Partial<UploadStripController> = {}): UploadStripController {
  return {
    items: [],
    notice: "",
    working: false,
    busy: false,
    uploadBusy: false,
    disabled: false,
    recording: false,
    isRecording: () => false,
    pendingRecordedCount: 0,
    hasPendingPublication: false,
    uploadFiles: vi.fn(async () => {}),
    enqueueRecordedFile: vi.fn(),
    retryPendingRecordings: vi.fn(async () => {}),
    retry: vi.fn(async () => {}),
    retryPublication: vi.fn(async () => {}),
    dismiss: vi.fn(),
    setSessionRecording: vi.fn(),
    ...overrides,
  };
}

it("pastes and drops images via shared upload controller, renders thumbnails, retry and remove", async () => {
  const retry = vi.fn(async () => {});
  const dismiss = vi.fn();
  const uploadFiles = vi.fn(async () => {});
  const png = new File([new Uint8Array([1, 2, 3])], "note.png", { type: "image/png" });
  const upload = makeUploadController({
    uploadFiles,
    retry,
    dismiss,
    items: [
      { id: "u1", file: { name: "note.png", type: "image/png", bytes: new Uint8Array([1, 2, 3]) }, state: "failed", message: "网络中断", progress: 0 },
    ],
  });
  await act(async () =>
    root.render(<Composer draft="保留这段草稿" upload={upload} onDraftChange={() => undefined} onSubmit={vi.fn()} />),
  );
  const textarea = host.querySelector("textarea")!;
  const pasteEvent = new Event("paste", { bubbles: true, cancelable: true }) as Event & { clipboardData: { files: File[] } };
  Object.defineProperty(pasteEvent, "clipboardData", { value: { files: [png], items: [] } });
  await act(async () => { textarea.dispatchEvent(pasteEvent); });
  expect(uploadFiles).toHaveBeenCalledWith([png]);
  expect(textarea.value).toBe("保留这段草稿");
  expect(host.querySelector('img[alt="note.png"]')).not.toBeNull();
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="重试上传 note.png"]')!.click());
  expect(retry).toHaveBeenCalledWith("u1");
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="移除附件 note.png"]')!.click());
  expect(dismiss).toHaveBeenCalledWith("u1");
});

it("removes a saved thumbnail from the next turn without deleting the library item", async () => {
  const upload = makeUploadController({ items: [{ id: "u2", source: { id: "s2" } as import("@aistudy/contracts").SourceRecord,
    file: { name: "saved.png", type: "image/png", bytes: new Uint8Array() }, state: "saved", progress: 100 }] });
  const remove = vi.fn();
  const render = (selected: boolean) => act(async () => root.render(<Composer draft="what" upload={upload}
    contextChips={selected ? [{ id: "s2", label: "saved.png" }] : []} onRemoveContext={remove}
    onDraftChange={() => undefined} onSubmit={vi.fn()} />));
  await render(true);
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="移除附件 saved.png"]')!.click());
  expect(remove).toHaveBeenCalledWith("s2");
  expect(upload.dismiss).toHaveBeenCalledWith("u2");
  await render(false);
  expect(host.textContent).not.toContain("saved.png");
});

it("tracks real edit and regenerate versions without deleting history and supports version switching", () => {
  const base: ChatMessageView[] = [
    { id: "u1", role: "user", text: "什么是特征值？", citations: [], citationLabels: [], status: "complete" },
    { id: "a1", role: "assistant", text: "第一版回答", citations: [], citationLabels: [], status: "complete" },
  ];
  const afterEdit = [
    ...base,
    { id: "u2", role: "user" as const, text: "用几何直觉解释特征值？", citations: [], citationLabels: [], status: "complete" as const },
    { id: "a2", role: "assistant" as const, text: "第二版回答", citations: [], citationLabels: [], status: "complete" as const },
  ];
  const linked = reconcileVersionState(
    { ...EMPTY_VERSION_STATE, pending: { kind: "edit", sourceUserId: "u1", sourceAssistantId: "a1", knownIds: ["u1", "a1"] } },
    afterEdit,
  );
  expect(linked.pending).toBeNull();
  const v2 = resolveVersionedMessages(afterEdit, linked, false);
  expect(v2.visibleMessages.map(m => m.id)).toEqual(["u2", "a2"]);
  expect(v2.hiddenCount).toBe(2);
  const switched = selectMessageVersion(linked, "user:u1", 0);
  const v1 = resolveVersionedMessages(afterEdit, switched, false);
  expect(v1.visibleMessages.map(m => m.id)).toEqual(["u1", "a1"]);
  const all = resolveVersionedMessages(afterEdit, switched, true);
  expect(all.visibleMessages).toHaveLength(4);
});

it("preserves inline edit draft on rejection and wires regenerate action", async () => {
  const onRegenerate = vi.fn();
  const onEditUserMessage = vi.fn(async () => ({ accepted: false, error: "模拟拒收" }));
  const messages: ChatMessageView[] = [
    { id: "u1", role: "user", text: "原始问题", citations: [], citationLabels: [], status: "complete" },
    { id: "a1", role: "assistant", text: "原始回答", citations: [], citationLabels: [], status: "complete" },
  ];
  function Harness() {
    const [showAll, setShowAll] = useState(false);
    return (
      <MessageList
        messages={messages}
        artifactsEnabled={false}
        proseEnabled={false}
        showAllVersions={showAll}
        onToggleShowAllVersions={() => setShowAll(v => !v)}
        onRegenerate={onRegenerate}
        onEditUserMessage={onEditUserMessage}
      />
    );
  }
  await act(async () => root.render(<Harness />));
  const editBtn = Array.from(host.querySelectorAll("button")).find(b => b.textContent?.includes("编辑"))!;
  await act(async () => editBtn.click());
  const editor = host.querySelector<HTMLTextAreaElement>('[aria-label="编辑这条提问"]')!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  await act(async () => { setValue.call(editor, "改写后的问题"); editor.dispatchEvent(new Event("input", { bubbles: true })); });
  const sendEditBtn = Array.from(host.querySelectorAll("button")).find(b => b.textContent === "保存并重发")!;
  await act(async () => sendEditBtn.click());
  expect(onEditUserMessage).toHaveBeenCalledWith(messages[0], "改写后的问题");
  expect(host.querySelector<HTMLTextAreaElement>('[aria-label="编辑这条提问"]')?.value).toBe("改写后的问题");
  expect(host.textContent).toContain("模拟拒收");
  const regenBtn = Array.from(host.querySelectorAll("button")).find(b => b.textContent?.includes("重新回答"))!;
  await act(async () => regenBtn.click());
  expect(onRegenerate).toHaveBeenCalledWith(messages[1]);
});
