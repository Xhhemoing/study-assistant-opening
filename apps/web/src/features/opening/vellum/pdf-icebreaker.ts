import {
  icebreakerPackSchema,
  type IcebreakerPack,
  type StarterBlindCard,
  type SymbolPerspectiveAnchor,
} from "./stage-types";

export type IcebreakerPageSlice = {
  page: number;
  segId: string;
  text: string;
};

export type ExtractedCandidateSymbol = {
  symbol: string;
  definition: string;
  page: number;
  segId: string;
  latex?: string;
};

const MAX_ICEBREAKER_PAGES = 3;
const MAX_ICEBREAKER_SYMBOLS = 3;

const GREEK_LATEX_MAP: Readonly<Record<string, string>> = {
  α: "\\alpha",
  β: "\\beta",
  γ: "\\gamma",
  δ: "\\delta",
  ε: "\\varepsilon",
  ϵ: "\\epsilon",
  ζ: "\\zeta",
  η: "\\eta",
  θ: "\\theta",
  λ: "\\lambda",
  μ: "\\mu",
  ν: "\\nu",
  ξ: "\\xi",
  π: "\\pi",
  ρ: "\\rho",
  σ: "\\sigma",
  τ: "\\tau",
  φ: "\\varphi",
  ϕ: "\\phi",
  χ: "\\chi",
  ψ: "\\psi",
  ω: "\\omega",
  Γ: "\\Gamma",
  Δ: "\\Delta",
  Θ: "\\Theta",
  Λ: "\\Lambda",
  Π: "\\Pi",
  Σ: "\\Sigma",
  Φ: "\\Phi",
  Ψ: "\\Psi",
  Ω: "\\Omega",
  "√dₖ": "\\sqrt{d_k}",
  d_k: "d_k",
  "dₖ": "d_k",
  "∇": "\\nabla",
  "∮": "\\oint",
};

const KNOWN_SYMBOL_PATTERN =
  /(?:d_k|dₖ|√dₖ|[αβγδεϵζηθλμνξπρστφϕχψωΓΔΘΛΠΣΦΨΩ∇∮])/;

const DEFINITION_PATTERNS: readonly RegExp[] = [
  // Chinese explicit definitions: "其中 α 表示...", "令 λ 为...", "记 ε 是..."
  /(?:其中|令|记|设)\s*(d_k|dₖ|√dₖ|[αβγδεϵζηθλμνξπρστφϕχψωΓΔΘΛΠΣΦΨΩ∇∮]|[A-Z](?:_[a-z0-9]+)?)\s*(?:表示|代表|定义为|记为|为|是)\s*([^。；;\n]{4,140})/gu,
  // English explicit definitions: "where α denotes...", "let λ be...", "d_k is the dimension..."
  /\b(?:where|let|here)\s+(d_k|dₖ|√dₖ|[αβγδεϵζηθλμνξπρστφϕχψωΓΔΘΛΠΣΦΨΩ∇∮]|[A-Z](?:_[a-z0-9]+)?)\s+(?:denotes|represents|is|be|stands for)\s+([^.;\n]{6,160})/giu,
  // Colon/equality inline definitions: "λ: regularization weight", "d_k = dimension of keys"
  /(?:^|[\s,(（])(d_k|dₖ|√dₖ|[αβγδεϵζηθλμνξπρστφϕχψωΓΔΘΛΠΣΦΨΩ∇∮])\s*(?::=|：|:|表示|为|=)\s*([^。；;.\n]{4,140})/gu,
];

function cleanSnippet(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, 380);
}

function deterministicUuid(seed: string): string {
  // Deterministic 128-bit FNV-1a style hash formatted as RFC 4122 v4 UUID (zero crypto runtime dependency).
  const seeds = [0x811c9dc5, 0x9e3779b1, 0x85ebca77, 0xc2b2ae3d];
  for (let lane = 0; lane < 4; lane += 1) {
    let h = seeds[lane]!;
    for (let i = 0; i < seed.length; i += 1) {
      h ^= seed.charCodeAt(i) + lane * 31;
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    seeds[lane] = h;
  }
  const hex = seeds.map((n) => n.toString(16).padStart(8, "0")).join("");
  const variant = ((parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80)
    .toString(16)
    .padStart(2, "0");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(18, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Deterministically extracts up to 3 core symbol definitions from pages 1..3.
 * Pages beyond page 3 are strictly ignored for the 90s icebreaker fast path.
 */
export function extractCandidateSymbolsFromPages(
  pages: ReadonlyArray<IcebreakerPageSlice>,
): ExtractedCandidateSymbol[] {
  const results: ExtractedCandidateSymbol[] = [];
  const seen = new Set<string>();

  const eligible = pages
    .filter((slice) => slice.page >= 1 && slice.page <= MAX_ICEBREAKER_PAGES)
    .sort((a, b) => a.page - b.page);

  for (const slice of eligible) {
    if (results.length >= MAX_ICEBREAKER_SYMBOLS) break;
    const text = slice.text;
    if (!text.trim()) continue;

    for (const pattern of DEFINITION_PATTERNS) {
      if (results.length >= MAX_ICEBREAKER_SYMBOLS) break;
      pattern.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(text)) !== null) {
        const symbol = match[1]?.trim();
        const defRaw = match[2]?.trim();
        if (!symbol || !defRaw) continue;
        const normalized = symbol.toLowerCase();
        if (seen.has(normalized)) continue;
        seen.add(normalized);
        results.push({
          symbol,
          definition: cleanSnippet(defRaw),
          page: slice.page,
          segId: slice.segId,
          latex: GREEK_LATEX_MAP[symbol] ?? symbol,
        });
        if (results.length >= MAX_ICEBREAKER_SYMBOLS) break;
      }
    }
  }

  // Fallback pass: if structured definition patterns found < 3 symbols, capture standalone Greek/key notation with sentence context.
  if (results.length < MAX_ICEBREAKER_SYMBOLS) {
    for (const slice of eligible) {
      if (results.length >= MAX_ICEBREAKER_SYMBOLS) break;
      const sentences = slice.text.split(/(?<=[。！？.!?;\n])\s*/u).filter(Boolean);
      for (const sentence of sentences) {
        if (results.length >= MAX_ICEBREAKER_SYMBOLS) break;
        const hit = KNOWN_SYMBOL_PATTERN.exec(sentence);
        if (!hit) continue;
        const symbol = hit[0];
        const normalized = symbol.toLowerCase();
        if (seen.has(normalized)) continue;
        seen.add(normalized);
        results.push({
          symbol,
          definition: cleanSnippet(sentence),
          page: slice.page,
          segId: slice.segId,
          latex: GREEK_LATEX_MAP[symbol] ?? symbol,
        });
      }
    }
  }

  return results.slice(0, MAX_ICEBREAKER_SYMBOLS);
}

/**
 * Builds 1 hidden-premise starter blind card grounded in the first 3 pages.
 */
export function buildStarterBlindCardFromPages(input: {
  sourceId: string;
  sourceVersion: number;
  pages: ReadonlyArray<IcebreakerPageSlice>;
  symbols: ReadonlyArray<ExtractedCandidateSymbol>;
  runId?: string;
  stepJobId?: string;
}): StarterBlindCard | null {
  const eligible = input.pages.filter(
    (slice) => slice.page >= 1 && slice.page <= MAX_ICEBREAKER_PAGES && slice.text.trim().length > 0,
  );
  if (eligible.length === 0) return null;

  const topSymbol = input.symbols[0];
  const combined = eligible.map((p) => p.text).join(" ");
  const isMostlyChinese = /[\u4e00-\u9fff]/.test(combined);

  const prompt = topSymbol
    ? isMostlyChinese
      ? `在第 ${topSymbol.page} 页的推导中，符号「${topSymbol.symbol}」所依赖的隐蔽边界前提是什么？若该前提失效，核心结论会发生什么变化？`
      : `On page ${topSymbol.page}, what hidden boundary premise does "${topSymbol.symbol}" rely on, and how does the main claim break if that premise fails?`
    : isMostlyChinese
      ? `合上前 3 页正文：本节核心机制最容易被忽略的成立前提是什么？请用一句话说明。`
      : `Close pages 1–3: what is the most easily overlooked premise behind the core mechanism introduced here?`;

  const choices = isMostlyChinese
    ? [
        "假设始终全局无条件成立，无需边界约束",
        "需要满足前文给出的定义域、尺度或光滑性前提",
        "仅依赖数值近似，与符号定义无关",
      ]
    : [
        "It holds unconditionally everywhere without domain limits",
        "It requires the domain, scaling, or regularity premise stated earlier",
        "It is purely an empirical heuristic unrelated to the symbol definition",
      ];

  const seed = `icebreaker:${input.sourceId}:v${input.sourceVersion}`;
  return {
    questionId: `icebreaker-q1-v${input.sourceVersion}`,
    prompt,
    choices,
    runId: input.runId ?? deterministicUuid(`${seed}:run`),
    stepJobId: input.stepJobId ?? deterministicUuid(`${seed}:step`),
  };
}

/**
 * Produces a schema-validated `IcebreakerPack` from pages 1..3.
 * Returns `status: "skipped"` when scan pages contain zero text characters.
 */
export function buildIcebreakerPackFromPages(input: {
  sourceId: string;
  sourceVersion: number;
  pages: ReadonlyArray<IcebreakerPageSlice>;
  runId?: string;
  stepJobId?: string;
}): IcebreakerPack {
  const firstThree = input.pages.filter(
    (slice) => slice.page >= 1 && slice.page <= MAX_ICEBREAKER_PAGES,
  );
  const totalChars = firstThree.reduce(
    (sum, slice) => sum + slice.text.replace(/\s+/g, "").length,
    0,
  );

  if (totalChars === 0) {
    return icebreakerPackSchema.parse({
      sourceId: input.sourceId,
      sourceVersion: input.sourceVersion,
      status: "skipped",
      symbols: [],
      starterBlindCard: null,
    });
  }

  const extracted = extractCandidateSymbolsFromPages(firstThree);
  const symbols: SymbolPerspectiveAnchor[] = extracted.map((item, idx) => ({
    id: `sym-${item.page}-${idx + 1}`,
    symbol: item.symbol,
    definition: item.definition,
    ...(item.latex ? { latex: item.latex } : {}),
    anchor: {
      srcId: input.sourceId,
      page: item.page,
      segId: item.segId,
    },
  }));

  const starterBlindCard = buildStarterBlindCardFromPages({
    sourceId: input.sourceId,
    sourceVersion: input.sourceVersion,
    pages: firstThree,
    symbols: extracted,
    runId: input.runId,
    stepJobId: input.stepJobId,
  });

  return icebreakerPackSchema.parse({
    sourceId: input.sourceId,
    sourceVersion: input.sourceVersion,
    status: "ready",
    symbols,
    starterBlindCard,
  });
}

export async function fetchOrTriggerIcebreaker(
  sourceId: string,
  version: number,
  fetcher: typeof fetch = fetch,
): Promise<IcebreakerPack> {
  const query = new URLSearchParams({ version: String(version) });
  const response = await fetcher(
    `/api/opening/sources/${encodeURIComponent(sourceId)}/icebreaker?${query.toString()}`,
    { cache: "no-store" },
  );
  if (!response.ok) {
    throw new Error(`破冰符号锚点暂不可读取 (${response.status})`);
  }
  const payload = await response.json();
  return icebreakerPackSchema.parse(payload);
}
