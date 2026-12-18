"use client";

import "katex/dist/katex.min.css";
import {
  AlertTriangle,
  BookOpen,
  Calculator,
  Compass,
  FileText,
  GitBranch,
  Headphones,
  HelpCircle,
  Lightbulb,
  Presentation,
} from "lucide-react";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import type { Element, ElementContent, Root, RootContent } from "hast";
import type { Parent as MdastParent, Root as MdastRoot, Text as MdastText } from "mdast";
import {
  Children,
  cloneElement,
  Component,
  isValidElement,
  memo,
  useContext,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import Markdown, { type Components } from "react-markdown";
import rehypeKatex, { type Options as KatexOptions } from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import {
  artifactSchema,
  COMPARISON_BARS_ID,
  FLOW_DIAGRAM_ID,
  type Artifact,
} from "@aistudy/jingwei";
import { parseJingweiSceneContract } from "@aistudy/contracts";
import { ArtifactView } from "@aistudy/jingwei/react";
import { openingCapabilities, openingRenderers } from "../jingwei-host";
import { JingweiScenePlayer } from "./jingwei-scene-player";
import {
  citationCapsuleIconClass,
  citationCapsuleToneClass,
  type CitationMediaKind,
} from "../inbox/source-viewer";
import { isQueryEvidenceHref, type QueryEvidenceLink } from "./query-evidence-links";
import { ReplyRevealEnabled, ReplyTextGroup } from "./ai-response";
import { repairMathForDisplay } from "./repair-math-display";

/** Model text is untrusted: no `trust` commands, capped sizes and macro expansion. */
const KATEX_OPTIONS: KatexOptions = { trust: false, strict: "ignore", maxSize: 10, maxExpand: 200, errorColor: "#b91c1c" };
const SAFE_LINK = /^(https?:|mailto:)/i;

/** Only absolute http(s)/mailto links survive; everything else loses its href. */
export function proseUrlTransform(url: string): string {
  return SAFE_LINK.test(url.trim()) ? url : "";
}

/** `data-src-*` hold the block's Markdown source offsets; selection-source.ts maps selections back through them. */
type SrcAttrs = { "data-src-start"?: number; "data-src-end"?: number };
const src = (props: object): SrcAttrs => {
  const { "data-src-start": start, "data-src-end": end } = props as SrcAttrs;
  return start === undefined ? {} : { "data-src-start": start, "data-src-end": end };
};

function stamp(node: Element, offset: number) {
  const start = node.position?.start.offset, end = node.position?.end.offset;
  if (start !== undefined && end !== undefined) Object.assign(node.properties, { dataSrcStart: start + offset, dataSrcEnd: end + offset });
}

function stampItems(nodes: ElementContent[], offset: number) {
  for (const node of nodes) {
    if (node.type !== "element") continue;
    if (node.tagName === "li") stamp(node, offset);
    stampItems(node.children, offset);
  }
}

const isDisplayMath = (node: Element) => node.tagName === "pre" && node.children.some((child) =>
  child.type === "element" && Array.isArray(child.properties.className) && child.properties.className.includes("math-display"));

export type CitationLink = {
  href: string;
  label: string;
  capsuleLabel?: string;
  kind?: CitationMediaKind;
  startMs?: number;
  endMs?: number;
};

const CONTIGUOUS_CITE_GAP = /^[\s、,，]*$/;

/**
 * S4: the server stores `[k]` so that it always means citations[k-1]. Only
 * plain text nodes are scanned: code, math and links are other node types.
 * Single in-range markers become `<sup data-cite>`; consecutive in-range markers
 * at the same position collapse into `<sup data-cite-group>` for clean reading.
 */
export function remarkCitationMarkers(options: { count: number }) {
  const split = (value: string): MdastText[] | undefined => {
    const matches: Array<{ index: number; end: number; num: number }> = [];
    for (const match of value.matchAll(/(?<!\w)\[(\d{1,2})\]/g)) {
      const n = Number(match[1]);
      if (n < 1 || n > options.count || match.index === undefined) continue;
      matches.push({ index: match.index, end: match.index + match[0].length, num: n });
    }
    if (!matches.length) return undefined;

    const runs: Array<{ start: number; end: number; nums: number[] }> = [];
    for (const match of matches) {
      const prev = runs.at(-1);
      if (prev && CONTIGUOUS_CITE_GAP.test(value.slice(prev.end, match.index))) {
        prev.end = match.end;
        if (!prev.nums.includes(match.num)) prev.nums.push(match.num);
      } else {
        runs.push({ start: match.index, end: match.end, nums: [match.num] });
      }
    }

    const parts: MdastText[] = [];
    let last = 0;
    for (const run of runs) {
      if (run.start > last) parts.push({ type: "text", value: value.slice(last, run.start) });
      if (run.nums.length === 1) {
        const num = run.nums[0]!;
        parts.push({ type: "text", value: `[${num}]`, data: { hName: "sup", hProperties: { dataCite: num } } });
      } else {
        parts.push({
          type: "text",
          value: value.slice(run.start, run.end),
          data: { hName: "sup", hProperties: { dataCiteGroup: run.nums.join(",") } },
        });
      }
      last = run.end;
    }
    if (last < value.length) parts.push({ type: "text", value: value.slice(last) });
    return parts;
  };
  const walk = (node: MdastParent) => {
    const children: MdastParent["children"] = [];
    for (const child of node.children) {
      if (child.type === "text") { children.push(...(split(child.value) ?? [child])); continue; }
      if ("children" in child && child.type !== "link" && child.type !== "linkReference") walk(child);
      children.push(child);
    }
    node.children = children;
  };
  return (tree: MdastRoot) => { if (options.count > 0) walk(tree); };
}

/**
 * Runs before KaTeX: top-level blocks and list items get offsets; display math gets a wrapper KaTeX leaves intact.
 * `offset` is where this text starts inside the whole answer (a fragment rendered next to a SenseWeave block).
 */
export function rehypeSourceOffsets(options: { offset?: number } = {}) {
  const offset = options.offset ?? 0;
  return (tree: Root) => {
    tree.children = tree.children.map((node) => {
      if (node.type !== "element") return node;
      if (isDisplayMath(node)) {
        const wrapper: Element = { type: "element", tagName: "div", properties: {}, children: [node], position: node.position };
        stamp(wrapper, offset);
        return wrapper;
      }
      stamp(node, offset);
      stampItems(node.children, offset);
      return node;
    });
  };
}

/** Only prose is grouped. Math, code, links and citations keep their complete DOM. */
export function rehypeReplyReveal() {
  if (typeof Intl.Segmenter !== "function") return () => undefined;
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  return (tree: Root) => {
    let order = 0;
    const walk = (parent: Root | Element) => {
      parent.children = (parent.children as RootContent[]).flatMap<RootContent>(node => {
        if (node.type === "text") {
          if (!node.value.trim()) return [node];
          const calloutMatch = CALLOUT_HEAD_RE.exec(node.value);
          const prefix = calloutMatch ? calloutMatch[0] : "";
          const rest = calloutMatch ? node.value.slice(prefix.length) : node.value;
          const groups: RootContent[] = prefix ? [{ type: "text", value: prefix }] : [];
          if (!rest) return groups;
          const letters = Array.from(segmenter.segment(rest), part => part.segment);
          for (let index = 0; index < letters.length; index += 2) groups.push({ type: "element", tagName: "span", properties: { dataReplyReveal: ++order }, children: [{ type: "text", value: letters.slice(index, index + 2).join("") }] });
          return groups;
        }
        if (node.type === "element" && !["a", "code", "pre", "sup"].includes(node.tagName)
          && !(Array.isArray(node.properties.className) && node.properties.className.some(name => String(name).startsWith("katex")))) walk(node);
        return [node];
      }) as ElementContent[];
    };
    walk(tree);
  };
}

type CalloutKind = "intuition" | "analogy" | "example" | "pitfall" | "check" | "diagram" | "translation";

const CALLOUT_META: Record<CalloutKind, { label: string; borderClass: string; bgClass: string; icon: typeof Lightbulb }> = {
  intuition: { label: "直觉画面", borderClass: "border-accent/60", bgClass: "bg-surface-2/35", icon: Lightbulb },
  analogy: { label: "生活类比", borderClass: "border-accent/60", bgClass: "bg-surface-2/35", icon: Compass },
  example: { label: "极小算例", borderClass: "border-line-strong/80", bgClass: "bg-surface-2/30", icon: Calculator },
  pitfall: { label: "考场避坑", borderClass: "border-warn/80", bgClass: "bg-warn/5", icon: AlertTriangle },
  check: { label: "费曼自查", borderClass: "border-accent/55", bgClass: "bg-surface-2/30", icon: HelpCircle },
  diagram: { label: "结构图解", borderClass: "border-line-strong/80", bgClass: "bg-surface-2/30", icon: GitBranch },
  translation: { label: "符号直译", borderClass: "border-line-strong/80", bgClass: "bg-surface-2/30", icon: BookOpen },
};

const CALLOUT_ALIAS_MAP: Record<string, CalloutKind> = {
  直觉: "intuition",
  intuition: "intuition",
  类比: "analogy",
  比喻: "analogy",
  analogy: "analogy",
  算例: "example",
  例子: "example",
  示例: "example",
  example: "example",
  避坑: "pitfall",
  排坑: "pitfall",
  反例: "pitfall",
  警示: "pitfall",
  pitfall: "pitfall",
  caution: "pitfall",
  warning: "pitfall",
  自查: "check",
  自测: "check",
  微题: "check",
  check: "check",
  图解: "diagram",
  diagram: "diagram",
  直译: "translation",
  翻译: "translation",
  translation: "translation",
};

const CALLOUT_HEAD_RE = /^\[!([A-Za-z\u4e00-\u9fff]+)\](?:[ \t]+([^\n]*))?(?:\r?\n|$)/;

function parseCalloutFromBlockquote(children: ReactNode): {
  kind: CalloutKind;
  customTitle?: string;
  body: ReactNode[];
} | null {
  const list = Children.toArray(children);
  const firstIdx = list.findIndex((child) => !(typeof child === "string" && !child.trim()));
  if (firstIdx < 0) return null;
  const first = list[firstIdx];
  if (!isValidElement<{ children?: ReactNode; node?: { tagName?: string } }>(first)) return null;
  const isParagraph =
    first.type === "p" ||
    first.props.node?.tagName === "p" ||
    typeof first.type === "function";
  if (!isParagraph) return null;

  const pChildren = Children.toArray(first.props.children);
  if (pChildren.length === 0 || typeof pChildren[0] !== "string") return null;
  const match = CALLOUT_HEAD_RE.exec(pChildren[0]);
  if (!match) return null;
  const rawTag = match[1]!;
  const kind = CALLOUT_ALIAS_MAP[rawTag.toLowerCase()] ?? CALLOUT_ALIAS_MAP[rawTag];
  if (!kind) return null;

  const customTitle = match[2]?.trim() || undefined;
  const restOfFirstText = pChildren[0].slice(match[0].length);
  const nextPChildren = [
    ...(restOfFirstText ? [restOfFirstText] : []),
    ...pChildren.slice(1),
  ];
  const body = [...list];
  if (nextPChildren.length > 0) {
    body[firstIdx] = cloneElement(first as ReactElement<{ children?: ReactNode }>, {}, ...nextPChildren);
  } else {
    body.splice(firstIdx, 1);
  }
  return { kind, customTitle, body };
}

function parseJingweiFenceArtifact(lang: string, rawCode: string): Artifact | null {
  const trimmed = rawCode.trim();
  if (!trimmed) return null;
  if (lang === "jingwei-flow") {
    const labels = trimmed
      .split(/\s*(?:->|→|⟶|\r?\n)\s*/)
      .map((s) => s.replace(/^[-*+\d.)、\s]+/, "").trim())
      .filter((s) => s.length >= 1 && s.length <= 24);
    if (labels.length < 2 || labels.length > 8 || new Set(labels).size !== labels.length) return null;
    const nodes = labels.map((label, i) => ({ id: `f${i + 1}`, label }));
    const edges = nodes.slice(1).map((node, i) => ({ from: nodes[i]!.id, to: node.id, relation: "sequence" as const }));
    const parsed = artifactSchema.safeParse({
      schemaVersion: "1",
      artifactId: `fence-flow-${nodes.length}`,
      revision: 1,
      provenance: { origin: "rules", note: "步骤流程图" },
      blocks: [{ id: "flow", capability: FLOW_DIAGRAM_ID, params: { nodes, edges }, allowedActions: [], limits: [], sourceRefs: [] }],
    });
    return parsed.success ? parsed.data : null;
  }
  if (lang === "jingwei-bars") {
    const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const bars: Array<{ label: string; value: number }> = [];
    for (const line of lines) {
      const m = /^([^:：|]{1,24})\s*[:：|]\s*([0-9]+(?:\.[0-9]+)?)/.exec(line);
      if (!m) continue;
      bars.push({ label: m[1]!.trim(), value: Number(m[2]) });
    }
    if (bars.length < 2 || bars.length > 10) return null;
    const parsed = artifactSchema.safeParse({
      schemaVersion: "1",
      artifactId: `fence-bars-${bars.length}`,
      revision: 1,
      provenance: { origin: "rules", note: "数值对比图" },
      blocks: [{ id: "bars", capability: COMPARISON_BARS_ID, params: { measure: "数值", bars }, allowedActions: [], limits: [], sourceRefs: [] }],
    });
    return parsed.success ? parsed.data : null;
  }
  return null;
}

function JingweiCodeBlock({ artifact, rawCode, srcProps }: { artifact: Artifact; rawCode: string; srcProps: SrcAttrs }) {
  const [showRaw, setShowRaw] = useState(false);
  return (
    <div {...srcProps} className="my-3 rounded-ctl border border-line bg-surface px-3.5 py-3" data-jingwei-inline="true">
      <div className="mb-2 flex items-center justify-between gap-2 text-xs text-text-3">
        <span>结构图解</span>
        <button
          type="button"
          onClick={() => setShowRaw((v) => !v)}
          className="rounded px-1.5 py-0.5 text-[11px] text-text-2 hover:bg-surface-2 hover:text-text"
        >
          {showRaw ? "切回图解" : "切回文本"}
        </button>
      </div>
      {showRaw ? (
        <pre className="overflow-x-auto text-xs leading-6 text-text">{rawCode}</pre>
      ) : (
        <ArtifactView artifact={artifact} registry={openingCapabilities} renderers={openingRenderers} />
      )}
    </div>
  );
}

const components: Components = {
  span: ({ children, node, ...props }) => {
    const order = Number(node?.properties.dataReplyReveal);
    return Number.isFinite(order) ? <ReplyTextGroup order={order}>{children}</ReplyTextGroup> : <span {...props}>{children}</span>;
  },
  p: ({ children, ...props }) => <p {...src(props)} className="my-3 first:mt-0 last:mb-0">{children}</p>,
  h1: ({ children, ...props }) => <h3 {...src(props)} className="mb-2 mt-5 text-base font-semibold text-text first:mt-0">{children}</h3>,
  h2: ({ children, ...props }) => <h3 {...src(props)} className="mb-2 mt-5 text-base font-semibold text-text first:mt-0">{children}</h3>,
  h3: ({ children, ...props }) => <h4 {...src(props)} className="mb-1.5 mt-4 font-semibold text-text first:mt-0">{children}</h4>,
  h4: ({ children, ...props }) => <h4 {...src(props)} className="mb-1.5 mt-4 font-semibold text-text first:mt-0">{children}</h4>,
  ul: ({ children, ...props }) => <ul {...src(props)} className="my-3 list-disc space-y-1 pl-6 marker:text-text-3">{children}</ul>,
  ol: ({ children, ...props }) => <ol {...src(props)} className="my-3 list-decimal space-y-1 pl-6 marker:text-text-2">{children}</ol>,
  blockquote: ({ children, ...props }) => {
    const callout = parseCalloutFromBlockquote(children);
    if (!callout) {
      return <blockquote {...src(props)} className="my-3 border-l-[3px] border-line-strong py-2.5 pl-3.5 pr-3 leading-relaxed text-text-2">{children}</blockquote>;
    }
    const meta = CALLOUT_META[callout.kind];
    const Icon = meta.icon;
    return (
      <aside
        {...src(props)}
        data-callout-kind={callout.kind}
        className={`my-3 rounded-r-md border-l-2 py-2 pl-3.5 pr-3 leading-relaxed text-text ${meta.borderClass} ${meta.bgClass}`}
      >
        <p className="mb-1 flex items-center gap-1.5 font-sans text-xs font-medium text-text-3">
          <Icon size={13} className="shrink-0 text-accent/80" aria-hidden="true" />
          <span>{callout.customTitle ? `${meta.label} · ${callout.customTitle}` : meta.label}</span>
        </p>
        <div className="space-y-1.5 text-[15px] leading-7">{callout.body}</div>
      </aside>
    );
  },
  a: ({ href, children }) => href
    ? <a href={href} target="_blank" rel="noopener noreferrer" className="text-accent underline decoration-accent/40 underline-offset-2 hover:decoration-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">{children}</a>
    : <span>{children}</span>,
  // No remote images in answers: they would leak the reader to arbitrary hosts.
  img: ({ alt }) => alt ? <span className="text-text-2">[图片：{alt}]</span> : null,
  pre: ({ children, ...props }) => <pre {...src(props)} className="my-3 overflow-x-auto rounded-ctl border border-line bg-ink px-4 py-3 text-[13px] leading-6 text-on-ink">{children}</pre>,
  code: ({ className, children }) => className
    ? <code className={className}>{children}</code>
    : <code className="rounded-md border border-line/60 bg-surface-2 px-1.5 py-0.5 font-mono text-[length:max(12px,0.88em)] text-text">{children}</code>,
  table: ({ children, ...props }) => <div {...src(props)} className="my-3 overflow-x-auto rounded-ctl border border-line bg-surface"><table className="min-w-full border-collapse text-sm tabular-nums">{children}</table></div>,
  th: ({ children }) => <th className="border-b border-line bg-surface-2/60 px-3 py-2 text-left font-semibold text-text">{children}</th>,
  td: ({ children }) => <td className="border-b border-line/70 px-3 py-2 align-top">{children}</td>,
  hr: (props) => <hr {...src(props)} className="my-5 border-line" />,
  li: ({ children, ...props }) => <li {...src(props)}>{children}</li>,
};

export class PlainTextFallback extends Component<{ text: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) { console.warn("learning prose render failed; showing plain text", error); }
  render() {
    return this.state.failed ? <p className="whitespace-pre-wrap">{this.props.text}</p> : this.props.children;
  }
}

const INLINE_CAPSULE_BASE = "inline-flex max-w-44 items-center gap-1 rounded-pill border px-1.5 py-0.5 align-baseline font-sans text-[11px] font-medium leading-4 tabular-nums no-underline transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-1 motion-reduce:transition-none";
const INLINE_TOGGLE_CLASS = "inline-flex items-center rounded-pill border border-line bg-surface-2 px-1.5 py-0.5 font-sans text-[11px] font-medium leading-4 tabular-nums text-text-2 transition-colors duration-150 hover:border-line-strong hover:bg-surface hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-1 motion-reduce:transition-none";

function InlineCitationIcon({ kind }: { kind: CitationMediaKind }) {
  const className = `shrink-0 ${citationCapsuleIconClass(kind)}`;
  if (kind === "media") return <Headphones size={11} className={className} aria-hidden="true" />;
  if (kind === "slide") return <Presentation size={11} className={className} aria-hidden="true" />;
  return <FileText size={11} className={className} aria-hidden="true" />;
}

function InlineCitationCapsule({ index, link }: { index: number; link: CitationLink }) {
  const kind = link.kind ?? "document";
  const display = link.capsuleLabel ?? `[${index}]`;
  return (
    <a
      href={link.href}
      title={link.label}
      aria-label={`来源 [${index}]：${link.label}`}
      data-citation-capsule="true"
      data-citation-kind={kind}
      data-citation-label={display}
      className={`${INLINE_CAPSULE_BASE} ${citationCapsuleToneClass(kind)}`}
    >
      {link.capsuleLabel ? <InlineCitationIcon kind={kind} /> : null}
      <span className="min-w-0 truncate">{display}</span>
    </a>
  );
}

function InlineCitationCluster({ items }: { items: Array<{ index: number; link: CitationLink }> }) {
  const [expanded, setExpanded] = useState(false);
  const [primary, ...rest] = items;
  if (!primary) return null;
  return (
    <sup className="ml-1 inline-flex flex-wrap items-center gap-1 align-baseline font-sans text-xs tabular-nums" data-citation-cluster="true">
      <InlineCitationCapsule index={primary.index} link={primary.link} />
      {expanded ? rest.map(item => <InlineCitationCapsule key={item.index} index={item.index} link={item.link} />) : null}
      {rest.length > 0 ? (
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={expanded ? "收起多余出处" : `展开其余 ${rest.length} 条出处`}
          data-citation-collapse-toggle="true"
          onClick={() => setExpanded(value => !value)}
          className={INLINE_TOGGLE_CLASS}
        >
          {expanded ? "收起" : `+${rest.length}`}
        </button>
      ) : null}
    </sup>
  );
}

const NO_CITATIONS: readonly CitationLink[] = [];
type LearningProseProps = {
  text: string;
  citationLinks?: readonly CitationLink[];
  queryEvidenceLinks?: readonly QueryEvidenceLink[];
  objectHref?: (href: string) => string;
  /** UTF-16 start of `text` inside the whole answer, so selections map back to the answer's source. */
  sourceOffset?: number;
  /** True while the turn is actively streaming; defers SVG jingwei upgrades until settled. */
  isStreaming?: boolean;
};

/** Citation links are derived by the message list; equivalent links do not require reparsing math. */
export function sameLearningProseContent(previous: LearningProseProps, next: LearningProseProps): boolean {
  if (
    previous.text !== next.text
    || previous.objectHref !== next.objectHref
    || (previous.sourceOffset ?? 0) !== (next.sourceOffset ?? 0)
    || Boolean(previous.isStreaming) !== Boolean(next.isStreaming)
  ) return false;
  const beforeEvidence = previous.queryEvidenceLinks ?? NO_CITATIONS;
  const afterEvidence = next.queryEvidenceLinks ?? NO_CITATIONS;
  if (beforeEvidence.length !== afterEvidence.length || beforeEvidence.some((link, index) =>
    link.href !== afterEvidence[index]?.href || link.label !== afterEvidence[index]?.label)) return false;
  const before = previous.citationLinks ?? NO_CITATIONS;
  const after = next.citationLinks ?? NO_CITATIONS;
  return before.length === after.length && before.every((link, index) => {
    const target = after[index];
    return Boolean(target)
      && link.href === target?.href
      && link.label === target?.label
      && link.capsuleLabel === target?.capsuleLabel
      && link.kind === target?.kind
      && link.startMs === target?.startMs
      && link.endMs === target?.endMs;
  });
}

/**
 * Assistant answer body: GFM + math, raw HTML dropped, falls back to the original text on failure.
 * `citationLinks[k-1]` is where an inline `[k]` points; without it markers stay plain text.
 */
export const LearningProse = memo(function LearningProse({ text, citationLinks = NO_CITATIONS, queryEvidenceLinks = NO_CITATIONS, objectHref, sourceOffset = 0, isStreaming = false }: LearningProseProps) {
  const reveal = useContext(ReplyRevealEnabled);
  const { text: displayText, repaired } = useMemo(() => repairMathForDisplay(text), [text]);
  const approvedHrefs = useMemo(() => new Set(queryEvidenceLinks.map(link => link.href).filter(isQueryEvidenceHref)), [queryEvidenceLinks]);
  const withCitations = useMemo<Components>(() => ({
    ...components,
    // CommonMark parses 1*2*3 as emphasis. Recover only arithmetic spans at
    // operand boundaries, leaving code, math nodes and source offsets intact.
    em: ({ node, children }) => {
      const start = node?.position?.start.offset;
      const end = node?.position?.end.offset;
      if (start && end && /[\dA-Za-z)]/.test(displayText.charAt(start - 1)) && /[\dA-Za-z(]/.test(displayText.charAt(end))) {
        const span = displayText.slice(start, end);
        if (/^\*[\dA-Za-z().+\-^/]+\*$/.test(span) && /\d|[()]/.test(displayText.slice(start - 1, end + 1))) return span;
      }
      return <em>{children}</em>;
    },
    pre: ({ children, ...props }) => {
      const onlyChild = Children.count(children) === 1 ? Children.only(children) : null;
      if (isValidElement<{ className?: string; children?: ReactNode }>(onlyChild)) {
        const sceneMatch = /language-jingwei-scene\b/.exec(onlyChild.props.className ?? "");
        if (sceneMatch) {
          if (isStreaming) {
            return (
              <div {...src(props)} className="my-3 flex aspect-[28/15] max-w-[600px] items-center justify-center rounded-ctl border border-line bg-surface-2/50 text-xs text-text-3" data-jingwei-scene-pending="true">
                正在整理轻动画图解…
              </div>
            );
          }
          const rawCode = typeof onlyChild.props.children === "string"
            ? onlyChild.props.children
            : Children.toArray(onlyChild.props.children).join("");
          const scene = parseJingweiSceneContract(rawCode);
          if (scene) return <JingweiScenePlayer scene={scene} />;
          // Graceful 1-line fallback when a scene block is malformed: never dump raw dark JSON.
          return (
            <div {...src(props)} className="my-2 rounded-ctl border border-line bg-surface-2/50 px-3 py-2 text-xs text-text-2" data-jingwei-scene-fallback="true">
              该步图解未能生成，可直接参考正文推导。
            </div>
          );
        }
        if (!isStreaming) {
          const langMatch = /language-(jingwei-flow|jingwei-bars)\b/.exec(onlyChild.props.className ?? "");
          if (langMatch) {
            const rawCode = typeof onlyChild.props.children === "string"
              ? onlyChild.props.children
              : Children.toArray(onlyChild.props.children).join("");
            const artifact = parseJingweiFenceArtifact(langMatch[1]!, rawCode);
            if (artifact) return <JingweiCodeBlock artifact={artifact} rawCode={rawCode} srcProps={src(props)} />;
          }
        }
      }
      return <pre {...src(props)} className="my-3 overflow-x-auto rounded-ctl border border-line bg-ink px-4 py-3 text-[13px] leading-6 text-on-ink">{children}</pre>;
    },
    a: ({ href, children }) => href && approvedHrefs.has(href)
      ? <Link href={objectHref?.(href) ?? href} className="text-accent underline decoration-accent/40 underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">{children}</Link>
      : href ? <a href={href} target="_blank" rel="noopener noreferrer" className="text-accent underline decoration-accent/40 underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">{children}</a> : <span>{children}</span>,
    sup: ({ children, ...props }) => {
      const groupRaw = (props as { "data-cite-group"?: string })["data-cite-group"];
      if (typeof groupRaw === "string" && groupRaw.length > 0) {
        const items = groupRaw
          .split(",")
          .map(part => Number(part))
          .filter(index => Number.isInteger(index) && index >= 1)
          .map(index => ({ index, link: citationLinks[index - 1] }))
          .filter((item): item is { index: number; link: CitationLink } => Boolean(item.link));
        if (items.length > 0) return <InlineCitationCluster items={items} />;
      }
      const index = Number((props as { "data-cite"?: number })["data-cite"]);
      const link = citationLinks[index - 1];
      return link
        ? <sup className="ml-1 inline-flex align-baseline font-sans text-xs tabular-nums"><InlineCitationCapsule index={index} link={link} /></sup>
        : <sup>{children}</sup>;
    },
  }), [citationLinks, approvedHrefs, objectHref, isStreaming, displayText]);
  return <PlainTextFallback text={text}>
    <div className="prose-reading break-words [&_.katex]:text-[1.05em] [&_.katex-display]:my-3 [&_.katex-display]:overflow-x-auto [&_.katex-display]:overflow-y-hidden [&_.katex-display]:py-1">
      <Markdown
        remarkPlugins={[remarkGfm, remarkMath, [remarkCitationMarkers, { count: citationLinks.length }]]}
        rehypePlugins={repaired
          ? [[rehypeKatex, KATEX_OPTIONS], ...(reveal ? [rehypeReplyReveal] : [])]
          : [[rehypeSourceOffsets, { offset: sourceOffset }], [rehypeKatex, KATEX_OPTIONS], ...(reveal ? [rehypeReplyReveal] : [])]}
        skipHtml
        urlTransform={(url, key) => key === "href" && approvedHrefs.has(url) ? url : proseUrlTransform(url)}
        components={withCitations}
      >{displayText}</Markdown>
    </div>
  </PlainTextFallback>;
}, sameLearningProseContent);
