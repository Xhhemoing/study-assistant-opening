import type { ChatMessageView } from "../message-model";

export type ExplanationDepth = "shallow" | "medium" | "deep";

export type ExplorableTerm = {
  term: string;
  excerpt: string;
  sourceMessageId: string;
};

export type LectureStep = {
  id: string;
  index: number;
  speaker: "teacher" | "peer";
  heading: string;
  body: string;
  rawBody?: string;
  highlightExcerpt: string;
  isBoundary: boolean;
};

export type MindMapNode = {
  id: string;
  label: string;
  kind: "question" | "concept";
  messageId: string;
  term?: ExplorableTerm;
};

export type MindMapEdge = {
  from: string;
  to: string;
};

export type MindMapGraph = {
  nodes: MindMapNode[];
  edges: MindMapEdge[];
};

const MAX_TERMS_PER_MESSAGE = 6;
const BOUNDARY_PATTERN = /(不过|但是|注意|区别|局限|反例|失效|易错|误区|坑|边界|反之)/;
const STOP_TERMS = new Set([
  "总结", "小结", "结论", "例如", "比如", "注意", "步骤", "方法", "原理", "概念",
  "特点", "优点", "缺点", "区别", "联系", "核心", "重点", "提示", "建议", "例子",
  "第一", "第二", "第三", "第四", "原因", "结果", "过程", "定义", "公式", "答案",
  "the", "this", "that", "these", "those", "when", "where", "what", "which", "note",
  "step", "example", "summary", "here", "there", "with", "from", "into", "also",
  "then", "only", "such", "each", "both", "more", "most", "some", "many", "first",
  "second", "third",
]);

function stripMarkdown(input: string): string {
  return input
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/(?<!\*)\*(?!\s)([^*\n]+?)(?<!\s)\*(?!\*)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^[-*+]\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

function splitMarkdownBlocks(normalized: string): string[] {
  const blocks: string[] = [];
  const current: string[] = [];
  let inFence = false;
  for (const line of normalized.split("\n")) {
    const trimmed = line.trim();
    if (/^```/.test(trimmed)) {
      inFence = !inFence;
      current.push(line);
      continue;
    }
    if (!inFence && trimmed === "") {
      if (current.length > 0) {
        const chunk = current.join("\n").trim();
        if (chunk) blocks.push(chunk);
        current.length = 0;
      }
      continue;
    }
    current.push(line);
  }
  if (current.length > 0) {
    const chunk = current.join("\n").trim();
    if (chunk) blocks.push(chunk);
  }
  return blocks;
}

function findSurroundingSentence(text: string, term: string): string {
  const plain = stripMarkdown(text);
  const sentences = plain.split(/(?<=[。！？!?；;])\s*/).filter(Boolean);
  const hit = sentences.find(sentence => sentence.includes(term));
  if (hit) return hit.length > 150 ? `${hit.slice(0, 148)}…` : hit;
  return plain.length > 150 ? `${plain.slice(0, 148)}…` : plain;
}

function cleanCandidate(raw: string): string | null {
  const cleaned = raw.replace(/^[\s「」『』《》【】()（）"'：:，,。.]+|[\s「」『』《》【】()（）"'：:，,。.]+$/g, "").trim();
  if (cleaned.length < 2 || cleaned.length > 24) return null;
  if (/^\d+(\.\d+)?%?$/.test(cleaned)) return null;
  if (STOP_TERMS.has(cleaned.toLocaleLowerCase())) return null;
  if (/[。！？\n]/.test(cleaned)) return null;
  return cleaned;
}

/** Deterministically extracts clickable concept terms from a completed AI answer. */
export function extractExplorableTerms(
  text: string,
  sourceMessageId: string,
  question = "",
): ExplorableTerm[] {
  if (!text.trim()) return [];
  const withoutFences = text.replace(/```[\s\S]*?```/g, " ");
  const seen = new Set<string>();
  const results: ExplorableTerm[] = [];

  const collect = (pattern: RegExp, source = withoutFences) => {
    for (const match of source.matchAll(pattern)) {
      if (results.length >= MAX_TERMS_PER_MESSAGE) return;
      const candidate = cleanCandidate(match[1] ?? match[0] ?? "");
      if (!candidate || !withoutFences.includes(candidate)) continue;
      const key = candidate.toLocaleLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({
        term: candidate,
        excerpt: findSurroundingSentence(withoutFences, candidate),
        sourceMessageId,
      });
    }
  };

  // A reply can repeat the learner's term without preserving its emphasis.
  // Keep the excerpt and the jump target on the reply, never the question.
  const bold = /\*\*([^*\n]{2,24})\*\*/g;
  if (question) collect(bold, question.replace(/```[\s\S]*?```/g, " "));
  collect(bold);
  collect(/「([^」\n]{2,20})」/g);
  collect(/【([^】\n]{2,20})】/g);
  collect(/`([^`\n]{2,24})`/g);
  collect(/\b([A-Z][a-zA-Z0-9]{2,}(?:\s+[A-Z][a-zA-Z0-9]{2,})?)\b/g);

  return results;
}

/** Splits a completed AI answer into OpenMAIC-style synchronized lecture beats. */
export function extractLectureSteps(text: string, messageId: string): LectureStep[] {
  const normalized = text.replace(/\r\n?/g, "\n").trim();
  if (!normalized) return [];

  let blocks = splitMarkdownBlocks(normalized);

  if (blocks.length < 2 && !normalized.includes("```")) {
    const structured = normalized
      .split(/(?=\n#{1,4}\s+)|(?=\n\d+[.)、]\s+)|(?=\n[-*+]\s+)/)
      .map(part => part.trim())
      .filter(part => part.length > 0);
    if (structured.length >= 2) {
      blocks = structured;
    } else {
      const plain = stripMarkdown(normalized);
      if (plain.length > 110) {
        const sentences = plain.split(/(?<=[。！？!?])\s*/).filter(Boolean);
        if (sentences.length >= 2) {
          const grouped: string[] = [];
          let current = "";
          for (const sentence of sentences) {
            if (current && (current.length + sentence.length > 85 || (grouped.length < 3 && BOUNDARY_PATTERN.test(sentence)))) {
              grouped.push(current.trim());
              current = sentence;
            } else {
              current = current ? `${current} ${sentence}` : sentence;
            }
          }
          if (current.trim()) grouped.push(current.trim());
          if (grouped.length >= 2) blocks = grouped;
        }
      }
    }
  }

  if (!blocks.length) return [];

  const merged: string[] = [];
  for (const block of blocks) {
    if (
      blocks.length > 2 &&
      merged.length > 0 &&
      block.length < 18 &&
      !BOUNDARY_PATTERN.test(block) &&
      merged[merged.length - 1]!.length < 160
    ) {
      merged[merged.length - 1] = `${merged[merged.length - 1]}\n${block}`;
    } else if (merged.length >= 5) {
      merged[merged.length - 1] = `${merged[merged.length - 1]}\n${block}`;
    } else {
      merged.push(block);
    }
  }

  return merged.map((raw, index) => {
    const plain = stripMarkdown(raw);
    const firstLine = raw.split("\n")[0]?.replace(/^#{1,6}\s+/, "").trim() ?? "";
    const isBoundary = index > 0 && BOUNDARY_PATTERN.test(plain);
    const isPeer = index > 0 && index < merged.length - 1 && (/[？?]/.test(plain) || (isBoundary && index === merged.length - 2));
    const heading = firstLine.length > 2 && firstLine.length <= 28
      ? stripMarkdown(firstLine)
      : index === 0
        ? "核心直觉"
        : isBoundary
          ? "关键边界与区别"
          : `第 ${index + 1} 步展开`;

    return {
      id: `${messageId}:step:${index}`,
      index,
      speaker: isPeer ? "peer" : "teacher",
      heading,
      body: plain || raw,
      rawBody: raw,
      highlightExcerpt: plain.length > 120 ? `${plain.slice(0, 118)}…` : (plain || raw.slice(0, 120)),
      isBoundary,
    };
  });
}

/** Builds a read-only automatic MindScape graph from the current conversation turns. */
export function buildMindMapGraph(messages: readonly ChatMessageView[]): MindMapGraph {
  const nodes: MindMapNode[] = [];
  const edges: MindMapEdge[] = [];
  let lastQuestion: { nodeId: string; text: string } | null = null;

  for (const message of messages) {
    if (message.role === "user" && message.text.trim()) {
      const compact = stripMarkdown(message.text);
      const label = compact.length > 18 ? `${compact.slice(0, 17)}…` : compact;
      const nodeId = `q:${message.id}`;
      nodes.push({ id: nodeId, label, kind: "question", messageId: message.id });
      if (lastQuestion) edges.push({ from: lastQuestion.nodeId, to: nodeId });
      lastQuestion = { nodeId, text: message.text };
      continue;
    }

    if (message.role === "assistant" && (!message.status || message.status === "complete") && message.text.trim()) {
      const terms = extractExplorableTerms(message.text, message.id, lastQuestion?.text).slice(0, 4);
      for (const term of terms) {
        const key = term.term.toLocaleLowerCase();
        // Terms are already unique within a reply. Later explanations have their own anchors.
        const nodeId = `c:${message.id}:${key}`;
        nodes.push({ id: nodeId, label: term.term, kind: "concept", messageId: message.id, term });
        if (lastQuestion) edges.push({ from: lastQuestion.nodeId, to: nodeId });
      }
    }
  }

  const recent = nodes.slice(-14);
  // Don't start mid-answer when the limit cuts through a question's concepts.
  const firstQuestion = recent.findIndex(node => node.kind === "question");
  const cappedNodes = firstQuestion > 0 && nodes.length > recent.length ? recent.slice(firstQuestion) : recent;
  const keptIds = new Set(cappedNodes.map(node => node.id));
  return {
    nodes: cappedNodes,
    edges: edges.filter(edge => keptIds.has(edge.from) && keptIds.has(edge.to)),
  };
}

export function depthPromptFor(depth: ExplanationDepth, focusHint?: string): string {
  const scope = focusHint ? `围绕「${focusHint}」` : "针对刚才的内容";
  if (depth === "shallow") {
    return `${scope}，请换一个更浅显直白的生活例子或最小数字例子重讲一遍，少用公式。`;
  }
  if (depth === "deep") {
    return `${scope}，请展开更深层的完整推导、核心公式，以及这个结论在什么边界条件下会失效。`;
  }
  return `${scope}，请用清晰适中的机制视角再梳理一遍核心因果和关键区别。`;
}

export function drillActionPrompt(
  kind: "angle" | "counter" | "diverge" | "follow_up",
  term: string,
): string {
  if (kind === "angle") return `请换一种完全不同的角度或日常类比，重新讲清楚「${term}」。`;
  if (kind === "counter") return `关于「${term}」，请举一个反例，说明如果拿掉它的关键条件或者用错了会发生什么？`;
  if (kind === "diverge") return `顺着「${term}」向外发散一步：它和哪个最相关的相邻概念经常一起出现？它们有什么区别？`;
  return `请围绕「${term}」继续展开讲清来龙去脉，并给一个具体小例子。`;
}
