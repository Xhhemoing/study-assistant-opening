"use client";

import "katex/dist/katex.min.css";
import { FileText, Headphones, Presentation } from "lucide-react";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import type { Element, ElementContent, Root, RootContent } from "hast";
import type { Parent as MdastParent, Root as MdastRoot, Text as MdastText } from "mdast";
import { Component, memo, useContext, useMemo, useState, type ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";
import rehypeKatex, { type Options as KatexOptions } from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import {
  citationCapsuleIconClass,
  citationCapsuleToneClass,
  type CitationMediaKind,
} from "../inbox/source-viewer";
import { isQueryEvidenceHref, type QueryEvidenceLink } from "./query-evidence-links";
import { ReplyRevealEnabled, ReplyTextGroup } from "./ai-response";
import { repairMathForDisplay } from "./repair-math-display";

/** Model text is untrusted: no `trust` commands, capped sizes and macro expansion. */
const KATEX_OPTIONS: KatexOptions = { trust: false, strict: "ignore", throwOnError: false, maxSize: 10, maxExpand: 200, errorColor: "#b91c1c" };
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
          const letters = Array.from(segmenter.segment(node.value), part => part.segment);
          const groups: Element[] = [];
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
  blockquote: ({ children, ...props }) => <blockquote {...src(props)} className="my-3 border-l border-line-strong pl-4 text-text-2">{children}</blockquote>,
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
};

/** Citation links are derived by the message list; equivalent links do not require reparsing math. */
export function sameLearningProseContent(previous: LearningProseProps, next: LearningProseProps): boolean {
  if (previous.text !== next.text || previous.objectHref !== next.objectHref || (previous.sourceOffset ?? 0) !== (next.sourceOffset ?? 0)) return false;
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
export const LearningProse = memo(function LearningProse({ text, citationLinks = NO_CITATIONS, queryEvidenceLinks = NO_CITATIONS, objectHref, sourceOffset = 0 }: LearningProseProps) {
  const reveal = useContext(ReplyRevealEnabled);
  const { text: displayText, repaired } = useMemo(() => repairMathForDisplay(text), [text]);
  const approvedHrefs = useMemo(() => new Set(queryEvidenceLinks.map(link => link.href).filter(isQueryEvidenceHref)), [queryEvidenceLinks]);
  const withCitations = useMemo<Components>(() => ({
    ...components,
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
  }), [citationLinks, approvedHrefs, objectHref]);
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
