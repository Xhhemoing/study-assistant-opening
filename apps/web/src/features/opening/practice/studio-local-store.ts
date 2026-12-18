"use client";

import type { FreeExploreModule } from "./free-explore-curriculum";
import type { StudioAgentActionItem, StudioInlineVerifyCard } from "./studio-agent-service";
import type { FocusedCourseId } from "./studio-course-scope";

export const STUDIO_LOCAL_STORAGE_KEY = "aistudy.studio.workspace.v2";
const MAX_STUDIO_STORAGE_CHARS = 480_000;

export type StudioNoteAnchor = Readonly<{
  view: "explore" | "workbench" | "mindmap" | "library";
  moduleId?: string;
  subview?: "read" | "media";
  timestampSec?: number;
  timeLabel?: string;
  problemId?: string;
}>;

export type StudioNoteBlock = Readonly<{
  id: string;
  courseId: FocusedCourseId;
  author: "human" | "ai";
  cue: string;
  body: string;
  sourceLabel?: string;
  anchor?: StudioNoteAnchor;
  updatedAt: number;
}>;

export type StudioDogearPin = Readonly<{
  id: string;
  courseId: FocusedCourseId;
  title: string;
  excerpt: string;
  sourceView: string;
  moduleId?: string;
  createdAt: number;
}>;

export type StudioParkedQuestion = Readonly<{
  id: string;
  courseId: FocusedCourseId;
  text: string;
  contextLabel: string;
  anchor?: StudioNoteAnchor;
  resolved: boolean;
  createdAt: number;
}>;

export type StudioMaterialChunk = Readonly<{
  id: string;
  heading: string;
  text: string;
}>;

export type StudioUploadedMaterial = Readonly<{
  id: string;
  courseId: FocusedCourseId;
  title: string;
  kind: "text" | "markdown" | "pdf_text";
  chunks: readonly StudioMaterialChunk[];
  enabled: boolean;
  createdAt: number;
}>;

export type StudioCitationItem = Readonly<{
  sourceTitle: string;
  heading: string;
  excerpt: string;
  origin?: "uploaded" | "textbook";
}>;

export type StudioAgentMessage = Readonly<{
  id: string;
  role: "user" | "assistant";
  title?: string;
  body: string;
  traces?: readonly string[];
  citations?: readonly StudioCitationItem[];
  blockedSpoiler?: boolean;
  verifiedByRules?: boolean;
  actions?: readonly StudioAgentActionItem[];
  inlineVerifyCard?: StudioInlineVerifyCard;
  createdAt: number;
}>;

export type StudioAgentThread = Readonly<{
  id: string;
  title: string;
  updatedAt: number;
  messages: readonly StudioAgentMessage[];
}>;

export type PersistedMarginTrace = Readonly<{
  id: string;
  nodeId: string;
  courseId: FocusedCourseId;
  kind: "director_note" | "micro_verified" | "doubt";
  title: string;
  body: string;
  citations?: readonly StudioCitationItem[];
  verifiedByRules?: boolean;
  expanded: boolean;
  createdAt: number;
}>;

export type StudioWorkspaceState = Readonly<{
  v: 3;
  notesLayout: "outline" | "cornell" | "sketch";
  notes: readonly StudioNoteBlock[];
  pins: readonly StudioDogearPin[];
  parkedQuestions: readonly StudioParkedQuestion[];
  uploadedMaterials: readonly StudioUploadedMaterial[];
  marginTraces: readonly PersistedMarginTrace[];
  customModules: readonly FreeExploreModule[];
  activeThreadId: string;
  threads: readonly StudioAgentThread[];
  /** Backward-compatible view of active thread's messages. */
  agentMessages: readonly StudioAgentMessage[];
}>;

function inferCourseFromText(hint?: string): FocusedCourseId {
  const s = (hint ?? "").toLowerCase();
  if (s.includes("408") || s.includes("tlb") || s.includes("tcp") || s.includes("页表") || s.includes("快表")) {
    return "cs408";
  }
  return "math";
}

/** Splits user-uploaded handout / notes / PDF text into compact grounded reference chunks. */
export function chunkUploadedMaterialText(
  title: string,
  rawText: string,
): StudioMaterialChunk[] {
  const normalized = rawText.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];
  const blocks = normalized
    .split(/\n{2,}/)
    .map(b => b.trim())
    .filter(b => b.length > 0);
  const chunks: StudioMaterialChunk[] = [];
  let currentHeading = title.slice(0, 28) || "正文";
  let idx = 0;

  for (const block of blocks) {
    if (chunks.length >= 16) break;
    const lines = block.split("\n");
    const first = lines[0]?.trim() ?? "";
    if (/^#{1,4}\s+/.test(first) || /^第[一二三四五六七八九十\d]+[章节讲页](?=$|[\s：:、，,.（(【[])/.test(first)) {
      currentHeading = first.replace(/^#{1,4}\s+/, "").slice(0, 36);
      const rest = lines.slice(1).join(" ").trim();
      if (rest) {
        chunks.push({ id: `chk-${++idx}`, heading: currentHeading, text: rest.slice(0, 520) });
      }
      continue;
    }
    const flat = block.replace(/\s+/g, " ").trim();
    if (flat.length <= 520) {
      chunks.push({ id: `chk-${++idx}`, heading: currentHeading, text: flat });
    } else {
      for (let pos = 0; pos < flat.length && chunks.length < 16; pos += 480) {
        chunks.push({
          id: `chk-${++idx}`,
          heading: `${currentHeading} (${Math.floor(pos / 480) + 1})`,
          text: flat.slice(pos, pos + 520),
        });
      }
    }
  }
  if (chunks.length === 0) {
    chunks.push({ id: "chk-1", heading: currentHeading, text: normalized.slice(0, 520) });
  }
  return chunks;
}

export type HandoutFormulaItem = Readonly<{ id: string; heading: string; formula: string }>;
export type HandoutTrapItem = Readonly<{ id: string; heading: string; text: string }>;
export type HandoutClozeProbe = Readonly<{ id: string; heading: string; promptBefore: string; hiddenTarget: string; promptAfter: string }>;
export type HandoutProblemSeed = Readonly<{ id: string; heading: string; cleanPrompt: string; subjectHint: "math_lf1" | "cs408_pages" }>;
export type HandoutStudyPack = Readonly<{
  verbatimFormulas: readonly HandoutFormulaItem[];
  premiseTraps: readonly HandoutTrapItem[];
  clozeProbes: readonly HandoutClozeProbe[];
  executableProblems: readonly HandoutProblemSeed[];
}>;

function findTopLevelEquals(s: string, startAt = 0): number {
  let brace = 0, paren = 0;
  for (let i = startAt; i < s.length; i++) {
    const ch = s[i]!;
    if (ch === "{") brace++;
    else if (ch === "}") brace = Math.max(0, brace - 1);
    else if (ch === "(") paren++;
    else if (ch === ")") paren = Math.max(0, paren - 1);
    else if (ch === "=" && brace === 0 && paren === 0 && s[i - 1] !== "!" && s[i - 1] !== "<" && s[i - 1] !== ">" && s[i + 1] !== "=") {
      return i;
    }
  }
  return -1;
}

function stripWorkedProblemSpoilers(rawSent: string): string {
  let s = rawSent
    .replace(/^例\s*[\d.]+\s*[：:]\s*/, "")
    .replace(/\s*(?:[，,；;]\s*)?(?:解析|解答|答案|解|证明)\s*[：:][\s\S]*$/, "")
    .trim();
  const limMatch = /\\?lim\s*(?:_\{[^}]*\}|\([^)]*\))?/i.exec(s);
  const searchFrom = limMatch ? limMatch.index + limMatch[0].length : 0;
  const eqIdx = findTopLevelEquals(s, searchFrom);
  if (eqIdx > 0) {
    const prefix = s.slice(0, eqIdx).trim();
    const dollarCount = (prefix.match(/\$/g) ?? []).length;
    s = dollarCount % 2 === 1 ? `${prefix}$` : prefix;
  }
  return s.replace(/\s*(?:（[^）]*）|[，,]\s*(?:其中|注|提示)[\s\S]*)$/, "").trim();
}

export function compileHandoutStudyPack(title: string, rawOrChunks: string | readonly StudioMaterialChunk[]): HandoutStudyPack {
  const chunks = typeof rawOrChunks === "string" ? chunkUploadedMaterialText(title, rawOrChunks) : rawOrChunks;
  const verbatimFormulas: HandoutFormulaItem[] = [];
  const premiseTraps: HandoutTrapItem[] = [];
  const clozeProbes: HandoutClozeProbe[] = [];
  const executableProblems: HandoutProblemSeed[] = [];
  const seenFormula = new Set<string>(), seenTrap = new Set<string>(), seenProb = new Set<string>();

  for (const ch of chunks) {
    for (const sent of ch.text.split(/[。！？\n]+/).map(s => s.trim()).filter(s => s.length >= 8)) {
      const isWorkedLimit = /(?:^例\s*[\d.]|求极限|计算极限)/.test(sent) && /(?:求极限|计算极限|\\?lim\s*(?:_\{|\())/i.test(sent);
      if (isWorkedLimit) {
        if (executableProblems.length < 3) {
          const stripped = stripWorkedProblemSpoilers(sent);
          if (stripped.length >= 8 && !seenProb.has(stripped)) {
            seenProb.add(stripped);
            executableProblems.push({
              id: `hp-${executableProblems.length + 1}`, heading: ch.heading, cleanPrompt: stripped,
              subjectHint: inferCourseFromText(stripped) === "cs408" ? "cs408_pages" : "math_lf1",
            });
          }
        }
        continue;
      }
      for (const rawF of sent.match(/\$\$[^$]{2,140}\$\$|\$[^$\n]{2,100}\$/g) ?? []) {
        const cleanF = rawF.replace(/^\$\$|\$\$$/g, "").replace(/^\$|\$$/g, "").trim();
        if (!cleanF || seenFormula.has(cleanF) || verbatimFormulas.length >= 6) continue;
        seenFormula.add(cleanF);
        verbatimFormulas.push({ id: `hf-${verbatimFormulas.length + 1}`, heading: ch.heading, formula: cleanF });
      }
      if (premiseTraps.length < 4 && !seenTrap.has(sent) && /(?:注意|切忌|前提|仅在|仅当|当且仅当|非零|不能|不可|易错|务必|条件|对称)/.test(sent)) {
        seenTrap.add(sent);
        premiseTraps.push({ id: `ht-${premiseTraps.length + 1}`, heading: ch.heading, text: sent });
      }
    }
  }

  for (const f of verbatimFormulas) {
    if (clozeProbes.length >= 3) break;
    const eqIdx = findTopLevelEquals(f.formula);
    if (eqIdx > 0 && eqIdx < f.formula.length - 1) {
      const lhs = f.formula.slice(0, eqIdx).trim(), rhs = f.formula.slice(eqIdx + 1).trim();
      if (lhs && rhs) clozeProbes.push({ id: `hc-${clozeProbes.length + 1}`, heading: f.heading, promptBefore: `${lhs} = `, hiddenTarget: rhs, promptAfter: "" });
    }
  }
  for (const t of premiseTraps) {
    if (clozeProbes.length >= 4) break;
    const commaIdx = t.text.indexOf("，");
    if (commaIdx >= 6 && commaIdx < t.text.length - 4) {
      clozeProbes.push({ id: `hc-${clozeProbes.length + 1}`, heading: t.heading, promptBefore: `${t.text.slice(0, commaIdx)}，`, hiddenTarget: t.text.slice(commaIdx + 1).trim(), promptAfter: "" });
    }
  }
  return { verbatimFormulas, premiseTraps, clozeProbes, executableProblems };
}

export function createWelcomeAgentMessages(): StudioAgentMessage[] {
  const now = 1_760_000_000_000;
  return [
    {
      id: "seed-agent-welcome",
      role: "assistant",
      title: "已接通 284 题规则库、本课资料检索与实时符号引擎",
      body:
        "支持 4 类核心能力：① 直接发「验证 (x-3)(x+2) = x^2-x-6」或「求导 x^3 - 3x^2」实时符号核算；② 结合你上传的本课讲义/笔记带出处答疑；③ 贴入外部 AI 讲解做闭卷验真懂；④ 唤起「多步编排」一次生成脉络 + 讲义 + 无提示真题。",
      traces: ["已接入高数 LF1–LF3 与 408 规则库", "已开启独立做题防剧透护栏"],
      blockedSpoiler: false,
      verifiedByRules: true,
      actions: [
        {
          id: "welcome-split",
          label: "打开「精学 × 做题台」双槽模式",
          kind: "open_split_practice",
          subject: "math_lf1",
          problemId: "lf1_3_2",
          moduleId: "mod-lf1-punctured",
        },
        {
          id: "welcome-mindmap",
          label: "打开知识脉络图",
          kind: "open_explore_subview",
          subview: "mindmap",
        },
      ],
      createdAt: now,
    },
  ];
}

export function createInitialStudioState(): StudioWorkspaceState {
  const now = 1_760_000_000_000;
  const welcome = createWelcomeAgentMessages();
  const defaultThread: StudioAgentThread = {
    id: "thread-default",
    title: "高数极限与 408 研学主线",
    updatedAt: now,
    messages: welcome,
  };
  return {
    v: 3,
    notesLayout: "outline",
    notes: [
      {
        id: "seed-note-human-1",
        courseId: "math",
        author: "human",
        cue: "去心邻域与符号回乘",
        body: "遇到 0/0 有理分式，拆出 (x − a) 后花 2 秒把常数项乘回去核对符号；分母不为 0 时绝不乱用洛必达。",
        sourceLabel: "高等数学 · 去心邻域精读",
        anchor: { view: "explore", moduleId: "mod-lf1-punctured", subview: "read" },
        updatedAt: now,
      },
      {
        id: "seed-note-ai-1",
        courseId: "cs408",
        author: "ai",
        cue: "408 快表首访规律",
        body: "快表初始为空时，即使页表已有映射，首次访问结果也是查页表（walk）并回填快表，第二次连续访问才命中（hit）。",
        sourceLabel: "计算机 408 · 页表与快表精读",
        anchor: { view: "explore", moduleId: "mod-408-tlb", subview: "read" },
        updatedAt: now,
      },
    ],
    pins: [
      {
        id: "seed-pin-1",
        courseId: "math",
        title: "共轭上下守恒",
        excerpt: "√(kx+b) − c 乘共轭时，分母必须同乘 (√(kx+b) + c) 且分子保留系数 k。",
        sourceView: "explore",
        moduleId: "mod-lf3-radical",
        createdAt: now,
      },
      {
        id: "seed-pin-2",
        courseId: "cs408",
        title: "3×DupACK vs RTO",
        excerpt: "3 次重复 ACK 进快恢复（ssthresh=⌊cwnd/2⌋, cwnd=ssthresh+3），超时才归 1。",
        sourceView: "explore",
        moduleId: "mod-408-tcp",
        createdAt: now,
      },
    ],
    parkedQuestions: [],
    uploadedMaterials: [],
    marginTraces: [],
    customModules: [],
    activeThreadId: defaultThread.id,
    threads: [defaultThread],
    agentMessages: welcome,
  };
}

export function syncActiveThreadMessages(
  prev: StudioWorkspaceState,
  nextMessages: readonly StudioAgentMessage[],
  titleHint?: string,
): StudioWorkspaceState {
  const sliced = nextMessages.slice(-28);
  const now = Date.now();
  const threads = prev.threads.map(t =>
    t.id === prev.activeThreadId
      ? {
          ...t,
          title:
            titleHint && t.messages.length <= 1
              ? titleHint.slice(0, 22)
              : t.title,
          updatedAt: now,
          messages: sliced,
        }
      : t,
  );
  return {
    ...prev,
    threads,
    agentMessages: sliced,
  };
}

export function loadStudioWorkspaceState(): StudioWorkspaceState {
  if (typeof window === "undefined") return createInitialStudioState();
  try {
    const raw = window.localStorage.getItem(STUDIO_LOCAL_STORAGE_KEY);
    if (!raw || raw.length > MAX_STUDIO_STORAGE_CHARS) return createInitialStudioState();
    const parsed = JSON.parse(raw) as Omit<Partial<StudioWorkspaceState>, "v"> & { v?: number };
    if (!parsed || (parsed.v !== 2 && parsed.v !== 3)) return createInitialStudioState();
    const base = createInitialStudioState();
    const threads =
      Array.isArray(parsed.threads) && parsed.threads.length > 0
        ? parsed.threads.slice(0, 20)
        : base.threads;
    const activeThread =
      threads.find(t => t.id === parsed.activeThreadId) ?? threads[0]!;
    const rawNotes = Array.isArray(parsed.notes) && parsed.notes.length > 0 ? parsed.notes.slice(0, 80) : base.notes;
    const notes: StudioNoteBlock[] = rawNotes.map(n => ({
      ...n,
      courseId:
        n.courseId === "math" || n.courseId === "cs408"
          ? n.courseId
          : inferCourseFromText(`${n.sourceLabel ?? ""} ${n.cue} ${n.body}`),
    }));
    const rawPins = Array.isArray(parsed.pins) ? parsed.pins.slice(0, 24) : base.pins;
    const pins: StudioDogearPin[] = rawPins.map(p => ({
      ...p,
      courseId:
        p.courseId === "math" || p.courseId === "cs408"
          ? p.courseId
          : inferCourseFromText(`${p.moduleId ?? ""} ${p.title} ${p.excerpt}`),
    }));
    const parkedQuestions: StudioParkedQuestion[] = Array.isArray(parsed.parkedQuestions)
      ? parsed.parkedQuestions
          .filter(
            (q): q is StudioParkedQuestion =>
              Boolean(q && typeof q.id === "string" && typeof q.text === "string"),
          )
          .slice(0, 40)
      : [];
    const uploadedMaterials: StudioUploadedMaterial[] = Array.isArray(parsed.uploadedMaterials)
      ? parsed.uploadedMaterials
          .filter(
            (m): m is StudioUploadedMaterial =>
              Boolean(
                m &&
                  typeof m.id === "string" &&
                  typeof m.title === "string" &&
                  (m.courseId === "math" || m.courseId === "cs408") &&
                  Array.isArray(m.chunks),
              ),
          )
          .slice(0, 12)
      : [];
    const marginTraces: PersistedMarginTrace[] = Array.isArray(parsed.marginTraces)
      ? parsed.marginTraces
          .filter(
            (t): t is PersistedMarginTrace =>
              Boolean(
                t &&
                  typeof t.id === "string" &&
                  typeof t.nodeId === "string" &&
                  typeof t.title === "string" &&
                  typeof t.body === "string",
              ),
          )
          .slice(0, 24)
          .map(t => ({
            ...t,
            courseId: t.courseId === "cs408" ? "cs408" : t.nodeId.startsWith("408.") ? "cs408" : "math",
            expanded: false,
          }))
      : [];
    const customModules: FreeExploreModule[] = Array.isArray(parsed.customModules)
      ? parsed.customModules
          .filter(
            (m): m is FreeExploreModule =>
              Boolean(m && typeof m.id === "string" && typeof m.title === "string" && Array.isArray(m.sections)),
          )
          .slice(0, 12)
      : [];

    return {
      v: 3,
      notesLayout:
        parsed.notesLayout === "cornell" || parsed.notesLayout === "sketch"
          ? parsed.notesLayout
          : "outline",
      notes,
      pins,
      parkedQuestions,
      uploadedMaterials,
      marginTraces,
      customModules,
      activeThreadId: activeThread.id,
      threads,
      agentMessages: activeThread.messages.length > 0 ? activeThread.messages : base.agentMessages,
    };
  } catch {
    return createInitialStudioState();
  }
}

export function saveStudioWorkspaceState(state: StudioWorkspaceState): void {
  if (typeof window === "undefined") return;
  try {
    const payload = JSON.stringify({
      v: 3,
      notesLayout: state.notesLayout,
      notes: state.notes.slice(0, 80),
      pins: state.pins.slice(0, 24),
      parkedQuestions: state.parkedQuestions.slice(0, 40),
      uploadedMaterials: state.uploadedMaterials.slice(0, 12),
      marginTraces: state.marginTraces.slice(0, 24),
      customModules: state.customModules.slice(0, 12),
      activeThreadId: state.activeThreadId,
      threads: state.threads.slice(0, 20),
    });
    if (payload.length <= MAX_STUDIO_STORAGE_CHARS) {
      window.localStorage.setItem(STUDIO_LOCAL_STORAGE_KEY, payload);
    }
  } catch {
    // Ignore quota errors gracefully
  }
}
