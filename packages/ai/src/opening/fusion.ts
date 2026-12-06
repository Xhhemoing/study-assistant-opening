/** Input text comes only from the server-admitted snapshot. All scores are larger-is-better. */
export type Row = {
  id: string;
  text: string;
  dense?: number;
  denseRank?: number;
};
export type Reference = { center: number; scale: number };
export type Lane = {
  id: string;
  lexical: number;
  semantic: number;
  fused: number;
};
const stop = new Set([
  "the",
  "of",
  "is",
  "a",
  "an",
  "on",
  "in",
  "to",
  "please",
  "explain",
  "what",
  "and",
  "for",
]);
const literal =
  /\\[A-Za-z]+(?:[_^](?:\{[^{}\s]+\}|[A-Za-z0-9]))*|[A-Za-z][A-Za-z0-9]*(?:[_.:][A-Za-z0-9_]+)+|[a-z]+(?:[A-Z][A-Za-z0-9]*)+|(?=[\u0080-\u{10ffff}])[\p{Script=Greek}\p{Sm}]/gu;
const special = (s: string) =>
  Array.from(s.normalize("NFKC").matchAll(literal), (m) =>
    m[0].replace(/([_^])\{([A-Za-z0-9])\}/g, "$1$2"),
  );
const asciiFormulaOp =
  /!=|<=|>=|->|[+*^=<>]|-(?!(?<=[A-Za-z]-)[A-Za-z]{2})(?!(?<=[A-Za-z]{2}-)[A-Za-z])|(?<!:)\/(?!\/)(?!(?<=[A-Za-z]{2}\/)[A-Za-z]{2})/;
function terms(text: string): string[] {
  const s = text.normalize("NFKC");
  const result: string[] = [];
  for (const m of s.matchAll(
    /\p{Script=Han}+|(?:(?!\p{Script=Han})[\p{L}\p{N}])+|(?=[\u0080-\u{10ffff}])\p{Sm}|!=|<=|>=|->|[+*^=<>]|-(?!(?<=[A-Za-z]-)[A-Za-z]{2})(?!(?<=[A-Za-z]{2}-)[A-Za-z])|(?<!:)\/(?!\/)(?!(?<=[A-Za-z]{2}\/)[A-Za-z]{2})/gu,
  )) {
    const raw = m[0];
    if (/^\p{Script=Han}/u.test(raw)) {
      const chars = Array.from(raw);
      if (chars.length === 1) result.push(raw);
      for (let i = 1; i < chars.length; i++)
        result.push(chars.slice(i - 1, i + 1).join(""));
    } else if (asciiFormulaOp.test(raw)) {
      result.push(raw);
      const rhs = s
        .slice((m.index ?? 0) + raw.length)
        .match(/^\s*\{?\s*(\\?[A-Za-z0-9]+)/);
      if (rhs?.[1]) {
        const atom = rhs[1];
        result.push(
          `${raw}${/^[A-Z]$/.test(atom) ? atom : atom.toLowerCase()}`,
        );
      }
    } else if (/^[A-Z]$/.test(raw)) {
      result.push(raw);
    } else {
      const word = raw.toLowerCase();
      if (!stop.has(word)) result.push(word);
    }
  }
  return result;
}
const quantile = (sorted: number[], p: number) => {
  const t = (sorted.length - 1) * p,
    i = Math.floor(t);
  return (
    sorted[i]! +
    (t - i) * (sorted[Math.min(i + 1, sorted.length - 1)]! - sorted[i]!)
  );
};
/** Fit once to independent, permitted background scores from the same metric/query stratum.
 * Top-k results are selection biased. Never include them, or rows rejected by an ACL. */
export function fitReference(
  background: readonly number[],
  anchor: Reference,
): Reference {
  if (
    !Number.isFinite(anchor.center) ||
    !(anchor.scale > 0) ||
    !Number.isFinite(anchor.scale)
  )
    throw RangeError("reference");
  const ref = background.filter(Number.isFinite).sort((a, b) => a - b);
  if (!ref.length) return { ...anchor };
  const mix = ref.length / (ref.length + 32);
  const spread = quantile(ref, 0.75) - quantile(ref, 0.25);
  return {
    center: mix * quantile(ref, 0.5) + (1 - mix) * anchor.center,
    scale: mix * spread + (1 - mix) * anchor.scale,
  };
}
export function calibrate(s: number | undefined, r: Reference) {
  if (s === undefined || !Number.isFinite(s)) return 0;
  const delta = Math.max(0, s - r.center);
  return delta / (delta + r.scale);
}
function coverage(query: Set<string>, text: string[]): number {
  if (!query.size) return 0;
  let best = 0;
  for (let start = 0; start < text.length; start += 48) {
    const matched = new Set(
      text.slice(start, start + 96).filter((t) => query.has(t)),
    );
    best = Math.max(best, matched.size / query.size);
    if (best === 1 || start + 96 >= text.length) break;
  }
  return best;
}
export function fuse(
  query: string,
  rows: readonly Row[],
  options: {
    denseRef?: Reference;
    denseQuality?: number;
    lexicalQuality?: number;
  } = {},
): Lane[] {
  const queryTerms = new Set(terms(query)),
    spec = new Set(special(query));
  const han = (query.match(/\p{Script=Han}/gu) ?? []).length;
  const latin = (query.match(/[a-z]/gi) ?? []).length;
  const mixed = han && latin ? (2 * Math.min(han, latin)) / (han + latin) : 0;
  const docs = rows.map((r) => new Set(special(r.text)));
  // IDF counts belong only to the admitted set; smoothing prevents one small row implying certainty.
  const rarity = [...spec].map((t) =>
    Math.log1p((rows.length + 8) / (docs.filter((d) => d.has(t)).length + 4)),
  );
  const structure = spec.size
    ? Math.min(1, 0.7 + 0.15 * Math.max(...rarity))
    : 0;
  const wl = 0.37 + 0.52 * structure - 0.05 * mixed,
    wd = 1 - wl;
  const ref = fitReference(
    [],
    options.denseRef ?? { center: 0.2, scale: 0.25 },
  );
  const reliability = (x: number | undefined) =>
    x === undefined ? 1 : Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0;
  return rows.map((r, i) => {
    const hits = [...spec].filter((t) => docs[i]!.has(t)).length;
    const cov = coverage(queryTerms, terms(r.text));
    const lexical = spec.size ? 0.25 * cov + (0.75 * hits) / spec.size : cov;
    const rank = r.denseRank;
    const hasRaw = typeof r.dense === "number" && Number.isFinite(r.dense);
    const semantic = hasRaw
      ? calibrate(r.dense, ref)
      : rank !== undefined && Number.isInteger(rank) && rank > 0
        ? 0.4 / Math.sqrt(rank)
        : 0;
    const a = wl * lexical * reliability(options.lexicalQuality),
      b = wd * semantic * reliability(options.denseQuality);
    return { id: r.id, lexical, semantic, fused: a + b - a * b };
  });
}
export type ScopedRow = Row & {
  workspace: string;
  owner: string;
  source: string;
  version: number;
  epoch: number;
  purpose: "teaching" | "reference" | "exam-only";
};
export type Pin = {
  workspace: string;
  owner: string;
  versions: ReadonlyMap<string, number>;
  epoch: number;
};
/** Reference boundary for offline fixtures; database ownership and pin are resolved server-side. */
export function scoreSnapshot(
  query: string,
  rows: readonly ScopedRow[],
  pin: Pin,
) {
  const admitted = rows.filter(
    (r) =>
      r.workspace === pin.workspace &&
      r.owner === pin.owner &&
      r.epoch === pin.epoch &&
      pin.versions.get(r.source) === r.version &&
      (r.purpose === "teaching" || r.purpose === "reference"),
  );
  return fuse(query, admitted).sort(
    (a, b) => b.fused - a.fused || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}
