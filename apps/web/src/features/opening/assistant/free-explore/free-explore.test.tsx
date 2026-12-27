// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildMindMapGraph,
  depthPromptFor,
  extractExplorableTerms,
  extractLectureSteps,
} from "./exploration-parser";
import { LecturePlayer } from "./lecture-player";
import { FreeExploreSideSlot, pushDrillNode } from "./free-explore-side-slot";
import { CommandPalette } from "./command-palette";
import { MindScapeModal } from "./mindscape-modal";
import { MessageList } from "../message-list";
import type { ChatMessageView } from "../message-model";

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
  vi.restoreAllMocks();
});

describe("exploration-parser", () => {
  const sampleAnswer = [
    "**PagedAttention** 借鉴了操作系统里的「虚拟内存分页」，把显存切成固定大小的块，消除 **内部碎片**。",
    "逻辑上连续的 token 可以映射到物理上散落的显存块，靠 `Block Table` 记录顺序。",
    "不过要注意区别：操作系统内存不足时会换出到磁盘，而大模型在线生成对延迟极敏感，不能频繁换出。",
  ].join("\n\n");

  it("extracts distinct explorable concepts with surrounding excerpts", () => {
    const terms = extractExplorableTerms(sampleAnswer, "m1");
    expect(terms.map(item => item.term)).toEqual([
      "PagedAttention",
      "内部碎片",
      "虚拟内存分页",
      "Block Table",
    ]);
    expect(terms[0]?.excerpt).toContain("PagedAttention");
  });

  it("splits an answer into synchronized lecture beats with boundary detection", () => {
    const steps = extractLectureSteps(sampleAnswer, "m1");
    expect(steps).toHaveLength(3);
    expect(steps[0]?.heading).toBe("核心直觉");
    expect(steps[2]?.isBoundary).toBe(true);
    expect(steps[2]?.heading).toBe("关键边界与区别");
  });

  it("builds an automatic read-only MindScape graph from conversation turns", () => {
    const messages: ChatMessageView[] = [
      { id: "u1", role: "user", text: "PagedAttention 是如何节省显存的？", citations: [], citationLabels: [], origin: "saved" },
      { id: "a1", role: "assistant", text: sampleAnswer, status: "complete", citations: [], citationLabels: [], origin: "saved" },
    ];
    const graph = buildMindMapGraph(messages);
    expect(graph.nodes.some(node => node.kind === "question")).toBe(true);
    expect(graph.nodes.some(node => node.kind === "concept" && node.label === "Block Table")).toBe(true);
    expect(graph.edges.length).toBeGreaterThan(0);
  });

  it("produces natural learner-facing depth prompts", () => {
    expect(depthPromptFor("shallow", "PagedAttention")).toContain("生活例子");
    expect(depthPromptFor("deep", "PagedAttention")).toContain("失效");
  });

  it("splits single-newline headings and long single-paragraph replies into lecture steps", () => {
    const headingSteps = extractLectureSteps("### 核心思路\n按页切分显存。\n### 常见边界\n注意不能频繁换出。", "m2");
    expect(headingSteps.length).toBeGreaterThanOrEqual(2);

    const longParagraph = "分页注意力机制把原本需要连续预留的显存拆成了固定大小的小块，这样可以大幅减少长上下文推理时的显存浪费。在具体执行过程中，系统会为每个请求维护一张逻辑块到物理块的映射表，按需动态分配新的显存页。不过要注意一个关键边界区别：操作系统虚拟内存可以把冷页换出到磁盘，而大模型在线生成对首字和逐字延迟极其敏感，频繁换出会直接拖垮吞吐。";
    const proseSteps = extractLectureSteps(longParagraph, "m3");
    expect(proseSteps.length).toBeGreaterThanOrEqual(2);
    expect(proseSteps.some(step => step.isBoundary)).toBe(true);
  });

  it("drops dangling edges when MindScape node count reaches its cap", () => {
    const messages: ChatMessageView[] = Array.from({ length: 16 }, (_, index) => ({
      id: `u${index}`,
      role: "user",
      text: `第 ${index + 1} 个探索问题`,
      citations: [],
      citationLabels: [],
      origin: "saved",
    }));
    const graph = buildMindMapGraph(messages);
    const ids = new Set(graph.nodes.map(node => node.id));
    expect(graph.nodes).toHaveLength(14);
    expect(ids.has("q:u15")).toBe(true);
    expect(graph.edges.every(edge => ids.has(edge.from) && ids.has(edge.to))).toBe(true);
  });
});

describe("LecturePlayer", () => {
  it("steps through beats, replays cleanly from final step, and fires hand-raise interruption", async () => {
    const steps = extractLectureSteps(
      "第一段讲核心直觉：用固定小页消除预留浪费。\n\n第二段讲边界区别：不过大模型生成不能频繁换出到磁盘。",
      "m1",
    );
    const onStepChange = vi.fn();
    const onPlayingChange = vi.fn();
    const onExit = vi.fn();
    const onInterruptToAsk = vi.fn();

    await act(async () => {
      root.render(
        <LecturePlayer
          steps={steps}
          activeStep={0}
          playing={true}
          onStepChange={onStepChange}
          onPlayingChange={onPlayingChange}
          onExit={onExit}
          onInterruptToAsk={onInterruptToAsk}
        />,
      );
    });

    expect(host.textContent).toContain("第 1 / 2 步");
    const nextBtn = host.querySelector<HTMLButtonElement>('[aria-label="下一步"]')!;
    await act(async () => nextBtn.click());
    expect(onStepChange).toHaveBeenCalledWith(1);

    const raiseBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(b => b.textContent?.includes("举手插话"))!;
    await act(async () => raiseBtn.click());
    expect(onPlayingChange).toHaveBeenCalledWith(false);
    expect(onInterruptToAsk).toHaveBeenCalledWith(steps[0]);

    onStepChange.mockClear();
    onPlayingChange.mockClear();
    await act(async () => {
      root.render(
        <LecturePlayer
          steps={steps}
          activeStep={1}
          playing={false}
          onStepChange={onStepChange}
          onPlayingChange={onPlayingChange}
          onExit={onExit}
          onInterruptToAsk={onInterruptToAsk}
        />,
      );
    });
    const replayBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(b => b.textContent?.includes("重播"))!;
    await act(async () => replayBtn.click());
    expect(onStepChange).toHaveBeenCalledWith(0);
    expect(onPlayingChange).toHaveBeenCalledWith(true);

    const exitBtn = host.querySelector<HTMLButtonElement>('[aria-label="退出互动讲解"]')!;
    await act(async () => exitBtn.click());
    expect(onExit).toHaveBeenCalledOnce();
  });
});

describe("FreeExploreSideSlot & MindScapeModal & CommandPalette", () => {
  it("renders multi-depth breadcrumb, dispatches drill prompts, and triggers note/card saves", async () => {
    const termA = { term: "Block Table", excerpt: "靠 Block Table 记录逻辑页与物理块的对应。", sourceMessageId: "m1" };
    const termB = { term: "内部碎片", excerpt: "按最大长度预留会造成大量内部碎片。", sourceMessageId: "m1" };
    const onAskPrompt = vi.fn();
    const onDrillTerm = vi.fn();
    const onSaveTermNote = vi.fn();
    const onCreateTermCard = vi.fn();

    await act(async () => {
      root.render(
        <FreeExploreSideSlot
          stack={[{ term: termA, relatedTerms: [termA, termB] }]}
          mobile={false}
          onJumpBreadcrumb={vi.fn()}
          onDrillTerm={onDrillTerm}
          onClose={vi.fn()}
          onAskPrompt={onAskPrompt}
          onSaveTermNote={onSaveTermNote}
          onCreateTermCard={onCreateTermCard}
        />,
      );
    });

    const counterBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(b => b.textContent?.includes("看边界反例"))!;
    await act(async () => counterBtn.click());
    expect(onAskPrompt).toHaveBeenCalledWith(expect.stringContaining("反例"));

    const saveBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(b => b.textContent?.includes("记为笔记"))!;
    await act(async () => saveBtn.click());
    expect(onSaveTermNote).toHaveBeenCalledWith(termA);

    const cardBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(b => b.textContent?.includes("制成卡片"))!;
    await act(async () => cardBtn.click());
    expect(onCreateTermCard).toHaveBeenCalledWith(termA);

    const siblingBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(b => b.textContent?.includes("内部碎片"))!;
    await act(async () => siblingBtn.click());
    expect(onDrillTerm).toHaveBeenCalledWith(termB, [termA, termB]);
  });

  it("filters conversations and supports keyboard navigation in CommandPalette", async () => {
    const onSelectConversation = vi.fn();
    const onSwitchMode = vi.fn();
    const onClose = vi.fn();
    await act(async () => {
      root.render(
        <CommandPalette
          open={true}
          conversations={[
            { id: "c1", title: "操作系统虚拟内存", courseId: null, updatedAt: "2026-12-03T10:00:00Z", lastTurnPreview: "分页机制" },
          ]}
          onClose={onClose}
          onNewChat={vi.fn()}
          onSelectConversation={onSelectConversation}
          onSwitchMode={onSwitchMode}
          onOpenSuggestions={vi.fn()}
          onOpenImport={vi.fn()}
        />,
      );
    });

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown" }));
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    });
    expect(onSwitchMode).toHaveBeenCalledWith("chat");

    const convBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(b => b.textContent?.includes("操作系统虚拟内存"))!;
    await act(async () => convBtn.click());
    expect(onSelectConversation).toHaveBeenCalledWith("c1");
  });

  it("renders visual SVG preview and jumps to selected concept node in MindScapeModal", async () => {
    const onSelectNode = vi.fn();
    const onClose = vi.fn();
    const term = { term: "Block Table", excerpt: "记录顺序", sourceMessageId: "m1" };
    await act(async () => {
      root.render(
        <MindScapeModal
          open={true}
          graph={{
            nodes: [
              { id: "q:u1", label: "PagedAttention", kind: "question", messageId: "u1" },
              { id: "c:m1:bt", label: "Block Table", kind: "concept", messageId: "m1", term },
            ],
            edges: [{ from: "q:u1", to: "c:m1:bt" }],
          }}
          onClose={onClose}
          onSelectNode={onSelectNode}
        />,
      );
    });
    expect(host.querySelector('svg[role="img"]')).not.toBeNull();
    const arrow = host.querySelector("svg marker")!;
    expect(host.querySelector("path[marker-end]")?.getAttribute("marker-end")).toBe(`url(#${arrow.id})`);
    const conceptBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(b => b.textContent?.includes("Block Table"))!;
    await act(async () => conceptBtn.click());
    expect(onSelectNode).toHaveBeenCalledWith(expect.objectContaining({ label: "Block Table" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("links a learner's emphasis only when the same reply actually mentions the term", () => {
    const base = { citations: [], citationLabels: [], origin: "saved" as const };
    const graph = buildMindMapGraph([
      { ...base, id: "q", role: "user", text: "解释 **正交投影** 和 **残差**" },
      { ...base, id: "a", role: "assistant", text: "正交投影落在给定方向上。" },
      { ...base, id: "q2", role: "user", text: "还有呢？" },
      { ...base, id: "a2", role: "assistant", text: "残差垂直于该方向。" },
    ]);
    expect(graph.nodes.filter(n => n.kind === "concept").map(n => [n.messageId, n.label])).toEqual([["a", "正交投影"]]);
  });

  it.each(["**正交投影**", "【惯性】"])("keeps %s linked to its own reply in both turns", async term => {
    const graph = buildMindMapGraph(["1","2"].flatMap(i => [
      { id: "q"+i, role: "user" as const, text: "第"+i+"次提问", citations: [], citationLabels: [], origin: "saved" as const },
      { id: "a"+i, role: "assistant" as const, text: term+" 的第"+i+"种解释", citations: [], citationLabels: [], origin: "saved" as const },
    ]));
    const concepts = graph.nodes.filter(node => node.kind === "concept");
    expect(concepts.map(node => node.messageId)).toEqual(["a1", "a2"]);
    expect(graph.edges).toContainEqual({ from: "q:q2", to: concepts[1]!.id });
    const select = vi.fn();
    await act(async () => root.render(<MindScapeModal open graph={graph} onSelectNode={select} onClose={vi.fn()} />));
    await act(async () => host.querySelectorAll<SVGGElement>('svg[role="img"] g')[3]!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(select).toHaveBeenCalledWith(expect.objectContaining({ messageId: "a2" }));
  });

  it("renders free-explore strip in MessageList and clears selection bar on Escape", async () => {
    const onDrillTerm = vi.fn();
    const onStartLecture = vi.fn();
    const onOpenMindMap = vi.fn();
    const onPrompt = vi.fn();
    const messages: ChatMessageView[] = [
      {
        id: "a1",
        role: "assistant",
        text: "**PagedAttention** 借鉴了操作系统分页。\n\n不过要注意区别：大模型不能频繁把显存换出到磁盘。",
        status: "complete",
        citations: [],
        citationLabels: [],
        origin: "saved",
      },
    ];

    await act(async () => {
      root.render(
        <MessageList
          messages={messages}
          agent={true}
          proseEnabled={false}
          artifactsEnabled={false}
          onDrillTerm={onDrillTerm}
          onStartLecture={onStartLecture}
          onOpenMindMap={onOpenMindMap}
          onPrompt={onPrompt}
        />,
      );
    });

    // v4.6 A2/AP-03: permanent regex concept-chip / lecture / mindmap strip is removed;
    // quiet selection micro-bar remains active and clears on Escape.
    expect(host.querySelector('[data-free-explore-strip="true"]')).toBeNull();
    expect(host.querySelector('[data-explorable-term="PagedAttention"]')).toBeNull();

    const msgParagraph = Array.from(host.querySelectorAll("li p")).find(node => node.textContent?.includes("PagedAttention"))!;
    const textNode = msgParagraph.firstChild!;
    vi.spyOn(window, "getSelection").mockReturnValue({
      isCollapsed: false,
      anchorNode: textNode,
      focusNode: textNode,
      toString: () => "PagedAttention",
      removeAllRanges: vi.fn(),
    } as unknown as Selection);

    const logArea = host.querySelector<HTMLDivElement>('[role="log"]')!;
    await act(async () => {
      logArea.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    });
    const microBar = host.querySelector('[data-selection-micro-bar="true"]')!;
    expect(microBar).not.toBeNull();
    // Without savedTurnId / provenanceId, 记笔记 is omitted instead of rendering a no-op button.
    expect(microBar.textContent).not.toContain("记笔记");

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(host.querySelector('[data-selection-micro-bar="true"]')).toBeNull();
  });

  it("ignores Enter while IME composition is active in CommandPalette", async () => {
    const onNewChat = vi.fn();
    await act(async () => {
      root.render(
        <CommandPalette
          open={true}
          conversations={[]}
          onClose={vi.fn()}
          onNewChat={onNewChat}
          onSelectConversation={vi.fn()}
          onSwitchMode={vi.fn()}
          onOpenSuggestions={vi.fn()}
          onOpenImport={vi.fn()}
        />,
      );
    });

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true }));
    });
    expect(onNewChat).not.toHaveBeenCalled();
  });

  it("distinguishes same-name concepts from different messages in pushDrillNode", () => {
    const termFromA = { term: "PagedAttention", excerpt: "回答 A 的解释", sourceMessageId: "m1" };
    const termFromB = { term: "PagedAttention", excerpt: "回答 B 的新解释", sourceMessageId: "m2" };
    const step1 = pushDrillNode([], termFromA, [termFromA]);
    const step2 = pushDrillNode(step1, termFromB, [termFromB]);
    expect(step2).toHaveLength(2);
    expect(step2.at(-1)?.term.sourceMessageId).toBe("m2");
    expect(step2.at(-1)?.term.excerpt).toBe("回答 B 的新解释");

    // Re-selecting the exact same (term, sourceMessageId) truncates back cleanly.
    const step3 = pushDrillNode(step2, termFromA, [termFromA]);
    expect(step3).toHaveLength(1);
    expect(step3[0]?.term.sourceMessageId).toBe("m1");
  });

  it("searches beyond the first 8 conversations in CommandPalette and preserves fenced code / math in LectureStep", async () => {
    const conversations = Array.from({ length: 12 }, (_, index) => ({
      id: `c${index}`,
      title: index === 11 ? "目标特征值分解" : `普通会话 ${index}`,
      courseId: null,
      updatedAt: `2026-12-01T0${index < 10 ? index : 9}:00:00Z`,
      lastTurnPreview: null,
    }));
    await act(async () => {
      root.render(
        <CommandPalette
          open={true}
          conversations={conversations}
          onClose={vi.fn()}
          onNewChat={vi.fn()}
          onSelectConversation={vi.fn()}
          onSwitchMode={vi.fn()}
          onOpenSuggestions={vi.fn()}
          onOpenImport={vi.fn()}
        />,
      );
    });
    const input = host.querySelector<HTMLInputElement>("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "特征值");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(host.textContent).toContain("目标特征值分解");

    const fenced = "第一段：计算 `a * b + c * d` 的结果。\n\n```ts\nconst x = 1;\n\nconst y = 2;\n```";
    const steps = extractLectureSteps(fenced, "m-code");
    expect(steps).toHaveLength(2);
    expect(steps[0]?.body).toContain("a * b + c * d");
    expect(steps[1]?.rawBody).toContain("const y = 2;");
  });
});
