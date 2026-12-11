import { FREE_EXPLORE_CONCEPTS, FREE_EXPLORE_MODULES } from "./free-explore-curriculum";
import type { StudioC408ProgramId } from "./studio-c408-programs";
import type { FormulaPeekCard, WorkbenchSubject } from "./workbench-contract";

/**
 * AI-Friendly Flat Atomic Knowledge Graph + Continuous Semantic Zoom (`minZoom` 0..1) + Unified `Ref`.
 *
 * Why a flat atomic graph beats rigid L1-L5 nested folders:
 * - Decouples stable concept identity (`id`) from any textbook chapter numbering.
 * - PDF excerpts, lecture timestamps, and student notes unify into `KnowledgeRef`.
 * - AI appends atomic claims & candidate edges idempotently (`docVersion + locator`) without rewriting subtrees.
 * - All workspace planes share `{ focalNodeId, zoom }` and smoothly project 4 optical lenses:
 *     0.00-0.25 态势 (Overview) | 0.25-0.50 脉络 (1-Hop Network) |
 *     0.50-0.85 骨架⇄精学 (Coupled Study & Probe) | 0.85-1.00 原材 (Authoritative Sources & Fractal Drilldown)
 */

export type OpticalLensId = "overview" | "network" | "study" | "source";

export type KnowledgeRef = Readonly<{
  id: string;
  docVersion: string;
  locator: string;
  sourceTitle: string;
  excerpt: string;
  origin: "textbook" | "uploaded" | "note";
}>;

export type KnowledgeAtomKind = "topic" | "concept" | "claim" | "example";

export type KnowledgeAtomNode = Readonly<{
  id: string;
  courseId: "math" | "cs408";
  kind: KnowledgeAtomKind;
  title: string;
  skeleton: string;
  body: string;
  pitfall?: string;
  generalFormula?: string;
  minZoom: number;
  moduleId: string;
  linkedSubject: WorkbenchSubject;
  linkedProblemId: string;
  /** "exact_subject": real closed-book mastery badge; "study_only": reading/VM atom, never falsely inherits another subject's ●! */
  masteryScope?: "exact_subject" | "study_only";
  c408ProgramId?: StudioC408ProgramId;
  conceptIds: readonly string[];
  refs: readonly KnowledgeRef[];
}>;

export type KnowledgeAtomEdge = Readonly<{
  id: string;
  from: string;
  to: string;
  kind: "contains" | "requires" | "applies";
  label: string;
  refs: readonly KnowledgeRef[];
}>;

export type KnowledgeAtomGraph = Readonly<{
  nodes: readonly KnowledgeAtomNode[];
  edges: readonly KnowledgeAtomEdge[];
}>;

export type OpticalLensMeta = Readonly<{
  id: OpticalLensId;
  label: string;
  scaleLabel: string;
  defaultZoom: number;
  range: readonly [number, number];
  hint: string;
}>;

export const OPTICAL_LENSES: readonly OpticalLensMeta[] = [
  {
    id: "overview",
    label: "态势",
    scaleLabel: "10km",
    defaultZoom: 0.15,
    range: [0.05, 0.27],
    hint: "全局掌握缺口、次日封口钩子与唯一最优下一步",
  },
  {
    id: "network",
    label: "脉络",
    scaleLabel: "1km",
    defaultZoom: 0.4,
    range: [0.28, 0.55],
    hint: "围绕当前焦点只展上下游 1 跳前置与考法，告别毛线球",
  },
  {
    id: "study",
    label: "骨架⇄精学",
    scaleLabel: "10m–1m",
    defaultZoom: 0.72,
    range: [0.56, 0.83],
    hint: "外拨看定理骨架与易错红线，推近原地舒展推导与活板探针",
  },
  {
    id: "source",
    label: "原材",
    scaleLabel: "0.1m",
    defaultZoom: 0.95,
    range: [0.84, 1],
    hint: "直连 OpenStax / OSTEP / RFC 原版教材切片与陌生概念页内折页",
  },
];

export function lensForZoom(zoom: number): OpticalLensId {
  const z = Math.max(0.05, Math.min(1, zoom));
  if (z < 0.28) return "overview";
  if (z < 0.56) return "network";
  if (z < 0.84) return "study";
  return "source";
}

export function clampZoom(zoom: number): number {
  return Math.round(Math.max(0.05, Math.min(1, zoom)) * 100) / 100;
}

/**
 * Authoritative built-in flat atomic knowledge graph grounded 100% in OpenStax Calculus Vol. 1,
 * OSTEP Ch. 19 (Paging & TLBs), IETF RFC 5681/6582 (TCP Reno/NewReno), and 408.stack.v1.
 */
export const BASE_KNOWLEDGE_GRAPH: KnowledgeAtomGraph = {
  nodes: [
    {
      id: "math.calc.limits",
      courseId: "math",
      kind: "topic",
      title: "微积分基础 · 函数极限与连续性",
      skeleton: "先定型（代入判是否 0/0），再在去心邻域内合法消去零因子或夹逼。",
      body: "极限描述 x 无限逼近 a（但 x ≠ a）时的趋势，不依赖 f(a) 本身是否有定义。考研高数所有求极限、导数定义与间断点判别均建于此底座。",
      pitfall: "把极限值与函数点值 f(a) 混为一谈，或未经定型盲目求导。",
      generalFormula: "lim(x→a) f(x) = L  ⇔  ∀ε > 0, ∃δ > 0, 0 < |x − a| < δ ⇒ |f(x) − L| < ε",
      minZoom: 0.05,
      moduleId: "mod-lf1-punctured",
      linkedSubject: "math_lf1",
      linkedProblemId: "lf1_3_2",
      conceptIds: ["punctured_neighborhood", "epsilon_delta_limit", "squeeze_theorem"],
      refs: [
        {
          id: "ref-openstax-2-3-laws",
          docVersion: "openstax-calc-v1",
          locator: "§2.3 The Limit Laws",
          sourceTitle: "OpenStax Calculus Vol. 1 (CC BY 4.0)",
          excerpt: "若 lim f(x)=L 且 lim g(x)=M，仅当分母极限 M ≠ 0 时商法则 lim f/g = L/M 才直接成立。",
          origin: "textbook",
        },
      ],
    },
    {
      id: "math.calc.punctured",
      courseId: "math",
      kind: "concept",
      title: "去心邻域约分与 0/0 零因子消元",
      skeleton: "0 < |x − a| < δ 保证 x − a ≠ 0，因式分解后务必回乘核对符号再约分。",
      body: "当分子分母同趋于 0 时，先抽出零因子 (x − a)。因式分解后立即心算常数项乘积与一次项系数回乘自检，约去零因子得到在 x = a 连续的等价函数后直接代入。",
      pitfall: "分解二次式正负号写反（如 x² − x − 6 错写成 (x − 3)(x − 2)），或在非 0/0 时强行约分。",
      generalFormula: "若 f(x) = g(x) 在 0 < |x − a| < δ 上成立，则 lim(x→a) f(x) = lim(x→a) g(x)",
      minZoom: 0.3,
      moduleId: "mod-lf1-punctured",
      linkedSubject: "math_lf1",
      linkedProblemId: "lf1_3_2",
      conceptIds: ["punctured_neighborhood", "zero_over_zero", "factor_sign_check"],
      refs: [
        {
          id: "ref-openstax-2-3-factor",
          docVersion: "openstax-calc-v1",
          locator: "§2.3 Algebraic Cancellation",
          sourceTitle: "OpenStax Calculus Vol. 1 (CC BY 4.0)",
          excerpt: "在 x ≠ a 的去心邻域内约去公共零因子不改变极限值；约分后得到的多项式可直接代入求值。",
          origin: "textbook",
        },
      ],
    },
    {
      id: "math.calc.epsilon_delta",
      courseId: "math",
      kind: "claim",
      title: "ε-δ 精确定义与间断点分类",
      skeleton: "由误差界 ε 反推邻域半径 δ（仅依赖 ε 与 a，严禁含 x）；左右极限定间断类型。",
      body: "证明极限时先限定 |x − a| < 1 给非常数因子找上界 M，再令 δ = min(1, ε/M)。判别间断点按第一类（可去/跳跃）与第二类（无穷/振荡）严格查左右极限。",
      pitfall: "令 δ = ε / |x + 2|（让 δ 依赖自变量 x），或漏算左/右单侧极限。",
      generalFormula: "δ = min(1, ε / M)，且 δ 仅允许依赖 ε 与定点 a",
      minZoom: 0.55,
      moduleId: "mod-math-epsilon-delta",
      linkedSubject: "math_lf1",
      linkedProblemId: "lf1_4_3",
      conceptIds: ["epsilon_delta_limit", "squeeze_theorem"],
      refs: [
        {
          id: "ref-openstax-2-5-eps",
          docVersion: "openstax-calc-v1",
          locator: "§2.4–2.5 Precise Definition & Continuity",
          sourceTitle: "OpenStax Calculus Vol. 1 (CC BY 4.0)",
          excerpt: "函数在点 a 连续当且仅当 f(a) 有定义、极限存在且 lim(x→a) f(x) = f(a)。",
          origin: "textbook",
        },
      ],
    },
    {
      id: "math.calc.lhopital",
      courseId: "math",
      kind: "claim",
      title: "洛必达法则三条前提与非 0/0 陷阱",
      skeleton: "动笔前必验 0/0 或 ∞/∞！分母极限非零直接代入，绝不可盲目上下求导。",
      body: "洛必达法则要求同时满足：① 为 0/0 或 ∞/∞ 未定式；② 去心邻域内分子分母均可导且 g'(x) ≠ 0；③ 导数之比极限存在（或为 ∞）。若导数比振荡不存在，并不代表原极限不存在，应退回代数/夹逼法。",
      pitfall: "见到分式就求导，忽略分母趋近非零常数（非 0/0 陷阱），或忘记把乘积/幂指先化商式。",
      generalFormula: "仅当 0/0 或 ∞/∞ 且 lim f'(x)/g'(x) 存在时：lim f(x)/g(x) = lim f'(x)/g'(x)",
      minZoom: 0.45,
      moduleId: "mod-lf2-lhopital",
      linkedSubject: "math_lf2",
      linkedProblemId: "lf2_trap_0",
      conceptIds: ["lhopital_precondition", "zero_over_zero"],
      refs: [
        {
          id: "ref-openstax-4-8-lhop",
          docVersion: "openstax-calc-v1",
          locator: "§4.8 L'Hôpital's Rule",
          sourceTitle: "OpenStax Calculus Vol. 1 (CC BY 4.0)",
          excerpt: "应用洛必达前必须验证未定式类型；若连续多次使用，每一步都必须重新确认仍是未定式。",
          origin: "textbook",
        },
      ],
    },
    {
      id: "math.calc.radical",
      courseId: "math",
      kind: "example",
      title: "根式共轭有理化与系数守恒",
      skeleton: "分子分母同乘共轭 (√(kx+b) + c)，平方差去根号的同时严防漏乘分母与漏系数 k。",
      body: "处理 (√(kx+b) − c)/(x − a) 型 0/0 极限时，分子分母同步乘共轭式。利用 (A−B)(A+B) = A²−B² 抽出系数 k(x−a)，再在去心邻域约去 (x−a) 并将 x = a 代入分母正共轭项 2c。",
      pitfall: "只在分子用平方差却忘了分母补乘共轭式，或忘记链式/系数因子 k。",
      generalFormula: "(√u − c) · (√u + c) = u − c²（分子分母必须同步乘以 √u + c）",
      minZoom: 0.6,
      moduleId: "mod-lf3-radical",
      linkedSubject: "math_lf3",
      linkedProblemId: "lf3_rad_0",
      conceptIds: ["conjugate_balance", "zero_over_zero"],
      refs: [
        {
          id: "ref-openstax-2-3-conj",
          docVersion: "openstax-calc-v1",
          locator: "§2.3 Conjugate Multiplication",
          sourceTitle: "OpenStax Calculus Vol. 1 (CC BY 4.0)",
          excerpt: "带根号的 0/0 型极限可通过上下同乘共轭根式消除分子（或分母）中的无理零因子。",
          origin: "textbook",
        },
      ],
    },
    {
      id: "408.os.mem",
      courseId: "cs408",
      kind: "topic",
      title: "408 操作系统 · 虚拟内存、快表与页面置换",
      skeleton: "先查快表 TLB（hit/miss），未命中再走页表 walk，缺页才触发磁盘调页与淘汰。",
      body: "现代 CPU 借助 TLB 缓存最近翻译的 VPN→PFN 映射；理解硬件控制流、空间局部性、LRU 栈包含性质与 ASID 进程隔离是 408 OS 大题的核心得分线。",
      pitfall: "混淆“快表未命中（TLB miss）”与“缺页异常（Page Fault）”，误以为页表已有映射就会直接 TLB hit。",
      generalFormula: "有效访存时间 EAT = α·(t_TLB + t_mem) + (1 − α)·(t_TLB + 2·t_mem)",
      minZoom: 0.05,
      moduleId: "mod-408-tlb",
      linkedSubject: "cs408_pages",
      linkedProblemId: "cs408_pages_v1",
      conceptIds: ["tlb_walk_vs_hit", "lru_eviction"],
      refs: [
        {
          id: "ref-ostep-19-flow",
          docVersion: "ostep-ch19",
          locator: "Ch.19 Figure 19.1 TLB Control Flow",
          sourceTitle: "OSTEP (Operating Systems: Three Easy Pieces)",
          excerpt: "TLB 未命中但页表项有效时，硬件仅需访存查页表并回填 TLB，随后重试指令，不会触发缺页异常。",
          origin: "textbook",
        },
      ],
    },
    {
      id: "408.os.tlb_lru",
      courseId: "cs408",
      kind: "concept",
      title: "TLB 命中/查表/缺页三态与 LRU 淘汰顺序",
      skeleton: "每次访问必先查 TLB；命中刷新 LRU 新鲜度；满槽淘汰最久未被访问项（而非最早载入项）。",
      body: "2 槽或 k 槽 LRU 快表追踪时，务必区分“载入时间（FIFO）”与“最近一次命中访问时间（LRU）”。首次访问已映射虚页属于 walk（查页表并填表），并非直接 hit。",
      pitfall: "快表命中后忘记刷新该项的最近使用时间戳，导致下一步把热页错当成最久未用页淘汰。",
      generalFormula: "LRU 淘汰键 = argmin(last_used_tick)；首次查空 TLB 访有效页 ⇒ walk（非 hit、非 fault）",
      minZoom: 0.35,
      moduleId: "mod-408-tlb",
      linkedSubject: "cs408_pages",
      linkedProblemId: "cs408_pages_v1",
      conceptIds: ["tlb_walk_vs_hit", "lru_eviction"],
      refs: [
        {
          id: "ref-ostep-19-locality",
          docVersion: "ostep-ch19",
          locator: "Ch.19 §19.2–19.4 Locality & Context Switch",
          sourceTitle: "OSTEP (Operating Systems: Three Easy Pieces)",
          excerpt: "凭借空间与时间局部性，首元素 walk 填表后同页其余元素连续 TLB hit；ASID 允许同驻多进程表项免清空。",
          origin: "textbook",
        },
      ],
    },
    {
      id: "408.os.belady",
      courseId: "cs408",
      kind: "claim",
      title: "Belady 异常与栈算法包含性质",
      skeleton: "只有不满足栈包含性质 M(n) ⊆ M(n+1) 的算法（如 FIFO）才可能加帧反而多缺页。",
      body: "对经典序列 1,2,3,4,1,2,5,1,2,3,4,5，FIFO 在 3 个物理页框下缺页 9 次，增至 4 个物理页框后反而缺页 10 次。OPT 与 LRU 严格满足栈包含性质，永远免疫 Belady 异常。",
      pitfall: "凭直觉认为“分配的物理内存越大，所有替换算法的缺页率必然单调不增”。",
      generalFormula: "栈算法包含性质：∀t, M_n(t) ⊆ M_{n+1}(t)  ⇒  免疫 Belady 异常（OPT / LRU 满足，FIFO 不满足）",
      minZoom: 0.52,
      moduleId: "mod-408-tlb",
      linkedSubject: "cs408_pages",
      linkedProblemId: "cs408_pages_v1",
      conceptIds: ["lru_eviction", "tlb_walk_vs_hit"],
      refs: [
        {
          id: "ref-ostep-22-belady",
          docVersion: "ostep-ch22",
          locator: "Ch.22 Beyond Physical Memory: Policies",
          sourceTitle: "OSTEP (Operating Systems: Three Easy Pieces)",
          excerpt: "FIFO 缺乏栈包含性质，增加页框数时驻留集不再包含小页框集合，经典 12 步序列上 4 帧比 3 帧多出 1 次缺页。",
          origin: "textbook",
        },
      ],
    },
    {
      id: "408.net.tcp",
      courseId: "cs408",
      kind: "claim",
      title: "TCP Reno / NewReno 拥塞窗口与快恢复",
      skeleton: "3 个重复 ACK：ssthresh = max(⌊cwnd/2⌋, 2)，进入快恢复；超时一律回退 cwnd = 1 慢启动。",
      body: "慢启动阶段每收 1 个新 ACK 令 cwnd 翻倍（按 RTT），达 ssthresh 后切拥塞避免每 RTT 线性 +1。NewReno 面对快恢复期内的部分确认（Partial ACK）不退出恢复，而是继续重传下一个丢失段。",
      pitfall: "把“3 个重复 ACK”和“RTO 超时”混为一谈，或在 NewReno 收到部分确认时过早退出快恢复。",
      generalFormula: "3-DupACK: ssthresh = max(⌊cwnd/2⌋, 2)；RTO 超时: ssthresh = max(⌊cwnd/2⌋, 2), cwnd = 1",
      minZoom: 0.42,
      moduleId: "mod-408-tcp",
      linkedSubject: "cs408_tcp",
      linkedProblemId: "cs408_tcp_0",
      conceptIds: ["tcp_fast_recovery"],
      refs: [
        {
          id: "ref-rfc5681-3-1",
          docVersion: "ietf-rfc5681",
          locator: "RFC 5681 §3.1–3.2 & RFC 6582 §3.2",
          sourceTitle: "IETF RFC 5681 / RFC 6582 (TCP Congestion Control)",
          excerpt: "快重传与快恢复区分轻度丢包（3-DupACK）与重度拥塞（RTO 超时）；NewReno 在收到所有恢复点前确认才退出。",
          origin: "textbook",
        },
      ],
    },
    {
      id: "408.ds.stack",
      courseId: "cs408",
      kind: "example",
      title: "顺序栈指针约定与合法出栈序列",
      skeleton: "先定 top 初值（-1 先加后存 vs 0 先存后加）；出栈序禁用「大-小-中」312 模式。",
      body: "408 顺序栈卡带（408.stack.v1）要求严控栈满/栈空边界；合法出栈序列总数服从卡特兰数 C_n，判定任意候选序列是否合法只需模拟压栈并检查栈顶是否匹配。",
      pitfall: "把 top=-1 的先 ++top 再存入与 top=0 的先存入再 ++top 混用，导致越界或漏读。",
      generalFormula: "合法出栈数 = C_n = (1/(n+1))·C(2n, n)；禁出现 i < j < k 时按 k → i → j 出栈",
      minZoom: 0.78,
      moduleId: "mod-408-stack",
      linkedSubject: "cs408_pages",
      linkedProblemId: "cs408_pages_v1",
      masteryScope: "study_only",
      c408ProgramId: "stack_push_pop",
      conceptIds: ["stack_pointer_lifo"],
      refs: [
        {
          id: "ref-408-stack-v1",
          docVersion: "408.stack.v1",
          locator: "stack-408-v1.ts · push/pop invariant",
          sourceTitle: "AIstudy 408 数据结构验证卡带 408.stack.v1",
          excerpt: "顺序栈满栈判据依 top 初值而定；合法出栈模拟中每步仅允许压入下一个未入栈元素或弹出当前栈顶。",
          origin: "textbook",
        },
      ],
    },
    {
      id: "math.calc.removable",
      courseId: "math",
      kind: "claim",
      title: "可去间断点与补定义连续化",
      skeleton: "左右极限存在且相等但 f(a) 无定义或不等于极限值，即可通过补充 f(a)=L 消除间断。",
      body: "可去间断点属于第一类间断点。常见于有理分式约去零因子前的洞点 x=a：约分前原式在 a 处无定义，但去心邻域极限存在。",
      pitfall: "把跳跃间断点（左右极限不等）或无穷间断点误判为可去间断点。",
      generalFormula: "lim(x→a⁻) f(x) = lim(x→a⁺) f(x) = L，且 f(a) 无定义或 f(a) ≠ L",
      minZoom: 0.56,
      moduleId: "mod-math-epsilon-delta",
      linkedSubject: "math_lf1",
      linkedProblemId: "lf1_3_2",
      masteryScope: "study_only",
      conceptIds: ["punctured_neighborhood", "epsilon_delta_limit"],
      refs: [
        {
          id: "ref-openstax-2-4-rem",
          docVersion: "openstax-calc-v1",
          locator: "§2.4 Classification of Discontinuities",
          sourceTitle: "OpenStax Calculus Vol. 1 (CC BY-NC-SA 4.0)",
          excerpt: "若 lim(x→a) f(x) 存在，但 f(a) 无定义或不等于该极限，则 a 为可去间断点。",
          origin: "textbook",
        },
      ],
    },
    {
      id: "math.calc.deriv_def",
      courseId: "math",
      kind: "concept",
      title: "导数定义与左右导数存在性",
      skeleton: "一点可导当且仅当差商极限（左右导数）同时存在且相等；连续不蕴含可导。",
      body: "f'(a) = lim(h→0)[f(a+h)−f(a)]/h 本质就是特殊的 0/0 型极限。判别尖点（如 |x| 在 0 处）必须拆成 h→0⁺ 与 h→0⁻ 分别求值。",
      pitfall: "用对称差商 [f(a+h)−f(a−h)]/(2h) 存在直接反推函数在 a 处可导。",
      generalFormula: "f'(a) = lim(h→0) (f(a+h) − f(a)) / h  ⇔  f'₋(a) = f'₊(a)",
      minZoom: 0.56,
      moduleId: "mod-lf2-lhopital",
      linkedSubject: "math_lf2",
      linkedProblemId: "lf2_trap_0",
      masteryScope: "study_only",
      conceptIds: ["zero_over_zero"],
      refs: [
        {
          id: "ref-openstax-3-1-deriv",
          docVersion: "openstax-calc-v1",
          locator: "§3.1 Defining the Derivative",
          sourceTitle: "OpenStax Calculus Vol. 1 (CC BY-NC-SA 4.0)",
          excerpt: "导数定义为差商的极限，要求增量 h 从左右两侧趋近 0 时极限一致。",
          origin: "textbook",
        },
      ],
    },
    {
      id: "math.calc.product_rule",
      courseId: "math",
      kind: "claim",
      title: "乘积求导法则",
      skeleton: "(fg)' = f'g + fg'：轮流对每个因子求导再相加，绝不等于 f'g'。",
      body: "在多因子乘积与隐函数求导中，必须保持两项相加结构；可在活草稿中用求导核对模式验证任意多项式乘积导数。",
      pitfall: "直接把乘积的导数写成导数的乘积 f'(x)·g'(x)。",
      generalFormula: "(f(x)·g(x))' = f'(x)g(x) + f(x)g'(x)",
      minZoom: 0.72,
      moduleId: "mod-lf2-lhopital",
      linkedSubject: "math_lf2",
      linkedProblemId: "lf2_trap_0",
      masteryScope: "study_only",
      conceptIds: ["lhopital_precondition"],
      refs: [
        {
          id: "ref-openstax-3-3-prod",
          docVersion: "openstax-calc-v1",
          locator: "§3.3 Product Rule",
          sourceTitle: "OpenStax Calculus Vol. 1 (CC BY-NC-SA 4.0)",
          excerpt: "乘积函数求导遵循 d/dx[f(x)g(x)] = f'(x)g(x) + f(x)g'(x)。",
          origin: "textbook",
        },
      ],
    },
    {
      id: "math.calc.quotient_rule",
      courseId: "math",
      kind: "claim",
      title: "商的求导法则与洛必达区分",
      skeleton: "求导分式用 (f'g − fg')/g²；洛必达求未定式极限才是 f'/g'，严禁混淆！",
      body: "考研高数最经典的双重混淆：算 (f/g)' 时套用 f'/g'，或者做洛必达极限时反过来对 f/g 用商的求导法则。",
      pitfall: "把洛必达法则（分子分母分别求导）与商的求导法则（上导下不导减上不导下导除以分母平方）用反。",
      generalFormula: "(f/g)' = (f'g − fg') / g²  (g ≠ 0)   ≠   f'/g'（仅用于 0/0 或 ∞/∞ 极限）",
      minZoom: 0.72,
      moduleId: "mod-lf2-lhopital",
      linkedSubject: "math_lf2",
      linkedProblemId: "lf2_trap_0",
      masteryScope: "study_only",
      conceptIds: ["lhopital_precondition"],
      refs: [
        {
          id: "ref-openstax-3-3-quot",
          docVersion: "openstax-calc-v1",
          locator: "§3.3 Quotient Rule",
          sourceTitle: "OpenStax Calculus Vol. 1 (CC BY-NC-SA 4.0)",
          excerpt: "分式函数求导须按商法则 (f'g − fg')/g²，且分母 g(x) ≠ 0。",
          origin: "textbook",
        },
      ],
    },
    {
      id: "408.os.fifo_lru_diff",
      courseId: "cs408",
      kind: "example",
      title: "FIFO 与 LRU 逐次置换差异轨迹",
      skeleton: "命中页时 LRU 刷新最近访问顺序，FIFO 队列丝毫不动——这是两者分叉的根源。",
      body: "手推页面置换表时，先判断是否命中：命中时缺页计数不变，但 LRU 必须将该页挪到栈顶（最新使用），而 FIFO 保持入队顺序不变。",
      pitfall: "手推 LRU 时忘了在“命中”那一步更新访问时间戳，结果把 LRU 算成了 FIFO。",
      generalFormula: "Hit 时：LRU 更新 recency(p) = t；FIFO 队首淘汰顺序不变",
      minZoom: 0.65,
      moduleId: "mod-408-tlb",
      linkedSubject: "cs408_pages",
      linkedProblemId: "cs408_pages_v1",
      masteryScope: "study_only",
      c408ProgramId: "pointer_alias",
      conceptIds: ["lru_eviction", "tlb_walk_vs_hit"],
      refs: [
        {
          id: "ref-ostep-22-diff",
          docVersion: "ostep-ch22",
          locator: "OSTEP Ch.22 §22.4–§22.5",
          sourceTitle: "Operating Systems: Three Easy Pieces",
          excerpt: "FIFO 仅依据进入内存时间淘汰，LRU 依据最近使用时间更新栈序并满足栈包含性质。",
          origin: "textbook",
        },
      ],
    },
    {
      id: "408.net.newreno",
      courseId: "cs408",
      kind: "claim",
      title: "TCP NewReno 部分确认与快恢复退出",
      skeleton: "快恢复期收到未覆盖 recover 点的 Partial ACK 不退出快恢复，继续重传下一个丢包。",
      body: "传统 Reno 在同一窗口丢失多个分组时容易过早退出快恢复并触发 RTO 超时；RFC 6582 NewReno 记录 recover 序号，仅当累积 ACK 覆盖全部恢复点后才切回拥塞避免。",
      pitfall: "看到快恢复期间来了一个新 ACK 就立刻把 recovery 置为 false 退出快恢复。",
      generalFormula: "Partial ACK (ack < recover) ⇒ 保持 recovery=true 并立即重传；Full ACK (ack ≥ recover) ⇒ 退出快恢复",
      minZoom: 0.68,
      moduleId: "mod-408-tcp",
      linkedSubject: "cs408_tcp",
      linkedProblemId: "cs408_tcp_0",
      masteryScope: "study_only",
      conceptIds: ["tcp_fast_recovery"],
      refs: [
        {
          id: "ref-rfc6582-3-2",
          docVersion: "ietf-rfc6582",
          locator: "RFC 6582 §3.2 (Partial Acknowledgments)",
          sourceTitle: "IETF RFC 6582 (The NewReno Modification to TCP)",
          excerpt: "NewReno 在收到部分确认时留在快恢复阶段并重传首个未确认段，直至覆盖 recover 点。",
          origin: "textbook",
        },
      ],
    },
    {
      id: "408.ds.linked_stack_push",
      courseId: "cs408",
      kind: "example",
      title: "链栈头插指针赋值顺序与别名",
      skeleton: "必须先 u->next = head 再 head = u；颠倒顺序会立刻丢失旧链造成内存泄漏。",
      body: "链栈在表头执行入栈，不需要遍历且无固定容量上限；可通过 408 C 子集虚拟机观察指针别名对同一堆对象的共享读写。",
      pitfall: "先执行 head = u 再写 u->next = head，形成自环并弄丢原栈中所有元素。",
      generalFormula: "u->next = head;  head = u;  （严格顺序不可颠倒）",
      minZoom: 0.72,
      moduleId: "mod-408-stack",
      linkedSubject: "cs408_pages",
      linkedProblemId: "cs408_pages_v1",
      masteryScope: "study_only",
      c408ProgramId: "pointer_alias",
      conceptIds: ["stack_pointer_lifo"],
      refs: [
        {
          id: "ref-ods-3-1-push",
          docVersion: "ods-cpp-0.1g",
          locator: "Open Data Structures Ch.3 §3.1 push(x)",
          sourceTitle: "Open Data Structures (C++ · CC BY 4.0)",
          excerpt: "push(x): 新建节点 u，先连 u->next = head，再更新 head = u。",
          origin: "textbook",
        },
      ],
    },
    {
      id: "408.ds.linked_stack_pop",
      courseId: "cs408",
      kind: "example",
      title: "链栈出栈判空与释放顺序（防 UAF）",
      skeleton: "先判空、暂存 u = head、推进 head = head->next，最后才 free(u) 防悬空指针。",
      body: "如果在读取 head->next 之前就释放了旧节点，或者保留旧别名继续解引用，408 内存虚拟机将立即拦截为 use_after_free。",
      pitfall: "先 free(head) 再访问 head->next，触发悬空指针（use_after_free）。",
      generalFormula: "if (!head) empty;  u = head;  head = head->next;  free(u);",
      minZoom: 0.74,
      moduleId: "mod-408-stack",
      linkedSubject: "cs408_pages",
      linkedProblemId: "cs408_pages_v1",
      masteryScope: "study_only",
      c408ProgramId: "uaf_dangling",
      conceptIds: ["stack_pointer_lifo"],
      refs: [
        {
          id: "ref-ods-3-1-pop",
          docVersion: "ods-cpp-0.1g",
          locator: "Open Data Structures Ch.3 §3.1 pop()",
          sourceTitle: "Open Data Structures (C++ · CC BY 4.0)",
          excerpt: "pop(): 判空后暂存旧头 u，先将 head 移向 head->next，最后释放 u。",
          origin: "textbook",
        },
      ],
    },
  ],
  edges: [
    {
      id: "e-lim-punc",
      from: "math.calc.limits",
      to: "math.calc.punctured",
      kind: "contains",
      label: "包含核心技法",
      refs: [],
    },
    {
      id: "e-lim-eps",
      from: "math.calc.limits",
      to: "math.calc.epsilon_delta",
      kind: "requires",
      label: "严格定义底座",
      refs: [],
    },
    {
      id: "e-punc-rem",
      from: "math.calc.punctured",
      to: "math.calc.removable",
      kind: "applies",
      label: "洞点即间断",
      refs: [],
    },
    {
      id: "e-punc-deriv",
      from: "math.calc.punctured",
      to: "math.calc.deriv_def",
      kind: "requires",
      label: "差商是 0/0 极限",
      refs: [],
    },
    {
      id: "e-deriv-prod",
      from: "math.calc.deriv_def",
      to: "math.calc.product_rule",
      kind: "contains",
      label: "基本求导法则",
      refs: [],
    },
    {
      id: "e-prod-quot",
      from: "math.calc.product_rule",
      to: "math.calc.quotient_rule",
      kind: "applies",
      label: "分式求导对照",
      refs: [],
    },
    {
      id: "e-quot-lhop",
      from: "math.calc.quotient_rule",
      to: "math.calc.lhopital",
      kind: "applies",
      label: "严防混用",
      refs: [],
    },
    {
      id: "e-punc-lhop",
      from: "math.calc.punctured",
      to: "math.calc.lhopital",
      kind: "requires",
      label: "先判 0/0 定型",
      refs: [],
    },
    {
      id: "e-punc-rad",
      from: "math.calc.punctured",
      to: "math.calc.radical",
      kind: "applies",
      label: "根式零因子扩展",
      refs: [],
    },
    {
      id: "e-lhop-rad",
      from: "math.calc.radical",
      to: "math.calc.lhopital",
      kind: "applies",
      label: "双解法对照",
      refs: [],
    },
    {
      id: "e-mem-tlb",
      from: "408.os.mem",
      to: "408.os.tlb_lru",
      kind: "contains",
      label: "快表硬件加速",
      refs: [],
    },
    {
      id: "e-tlb-belady",
      from: "408.os.tlb_lru",
      to: "408.os.belady",
      kind: "requires",
      label: "栈包含性质对照",
      refs: [],
    },
    {
      id: "e-belady-diff",
      from: "408.os.belady",
      to: "408.os.fifo_lru_diff",
      kind: "applies",
      label: "逐次命中分叉",
      refs: [],
    },
    {
      id: "e-mem-tcp",
      from: "408.os.mem",
      to: "408.net.tcp",
      kind: "applies",
      label: "同属 408 轨迹追踪",
      refs: [],
    },
    {
      id: "e-tcp-newreno",
      from: "408.net.tcp",
      to: "408.net.newreno",
      kind: "contains",
      label: "部分确认细化",
      refs: [],
    },
    {
      id: "e-stack-belady",
      from: "408.ds.stack",
      to: "408.os.belady",
      kind: "requires",
      label: "栈结构性质映射",
      refs: [],
    },
    {
      id: "e-stack-push",
      from: "408.ds.stack",
      to: "408.ds.linked_stack_push",
      kind: "contains",
      label: "链式实现入栈",
      refs: [],
    },
    {
      id: "e-push-pop",
      from: "408.ds.linked_stack_push",
      to: "408.ds.linked_stack_pop",
      kind: "requires",
      label: "释放防悬空指针",
      refs: [],
    },
  ],
};

/**
 * Idempotently appends user-uploaded study materials as atomic `KnowledgeAtomNode`s + `KnowledgeRef`s
 * linked to the closest verified anchor without rewriting the existing graph.
 */
export function buildKnowledgeGraphWithMaterials(
  uploadedMaterials: readonly Readonly<{
    id: string;
    courseId: "math" | "cs408";
    title: string;
    enabled: boolean;
    chunks: readonly Readonly<{ id: string; heading: string; text: string }>[];
  }>[],
): KnowledgeAtomGraph {
  const activeMats = uploadedMaterials.filter(m => m.enabled);
  if (activeMats.length === 0) return BASE_KNOWLEDGE_GRAPH;

  const extraNodes: KnowledgeAtomNode[] = [];
  const extraEdges: KnowledgeAtomEdge[] = [];
  const seenLocators = new Set<string>();

  for (const mat of activeMats) {
    const fallbackParentId = mat.courseId === "cs408" ? "408.os.mem" : "math.calc.limits";

    for (const chunk of mat.chunks.slice(0, 12)) {
      const locatorKey = `${mat.id}#${chunk.id}`;
      if (seenLocators.has(locatorKey)) continue;
      seenLocators.add(locatorKey);
      const semanticAnchor =
        resolveFocalNodeFromText(`${mat.title} ${chunk.heading} ${chunk.text.slice(0, 120)}`) ??
        findAtomById(BASE_KNOWLEDGE_GRAPH, fallbackParentId);
      const anchor = semanticAnchor.courseId === mat.courseId
        ? semanticAnchor
        : findAtomById(BASE_KNOWLEDGE_GRAPH, fallbackParentId);
      const parentId = anchor.id;
      const defaultSubject: WorkbenchSubject = anchor.linkedSubject;
      const defaultProblemId = anchor.linkedProblemId;
      const defaultModuleId = anchor.moduleId;
      const atomId = `user.${mat.courseId}.${mat.id.slice(-6)}.${chunk.id}`;
      const ref: KnowledgeRef = {
        id: `ref-${atomId}`,
        docVersion: `upload:${mat.id}`,
        locator: `${mat.title} · ${chunk.heading}`,
        sourceTitle: mat.title,
        excerpt: chunk.text.slice(0, 180),
        origin: "uploaded",
      };
      extraNodes.push({
        id: atomId,
        courseId: mat.courseId,
        kind: "example",
        title: `${mat.title} · ${chunk.heading}`,
        skeleton: chunk.text.slice(0, 68),
        body: chunk.text,
        minZoom: 0.72,
        moduleId: defaultModuleId,
        linkedSubject: defaultSubject,
        linkedProblemId: defaultProblemId,
        masteryScope: "study_only",
        conceptIds: [],
        refs: [ref],
      });
      extraEdges.push({
        id: `edge-${parentId}-${atomId}`,
        from: parentId,
        to: atomId,
        kind: "applies",
        label: "自传讲义切片",
        refs: [ref],
      });
    }
  }

  return {
    nodes: [...BASE_KNOWLEDGE_GRAPH.nodes, ...extraNodes],
    edges: [...BASE_KNOWLEDGE_GRAPH.edges, ...extraEdges],
  };
}

export function findAtomById(graph: KnowledgeAtomGraph, nodeId: string): KnowledgeAtomNode {
  return graph.nodes.find(n => n.id === nodeId) ?? graph.nodes[0]!;
}

export function defaultFocalNodeForSubject(subject?: WorkbenchSubject): string {
  switch (subject) {
    case "math_lf2":
      return "math.calc.lhopital";
    case "math_lf3":
      return "math.calc.radical";
    case "cs408_pages":
      return "408.os.belady";
    case "cs408_tcp":
      return "408.net.tcp";
    default:
      return "math.calc.punctured";
  }
}

export function defaultFocalNodeForModule(moduleId?: string): string {
  switch (moduleId) {
    case "mod-math-epsilon-delta":
      return "math.calc.epsilon_delta";
    case "mod-lf2-lhopital":
      return "math.calc.lhopital";
    case "mod-lf3-radical":
      return "math.calc.radical";
    case "mod-408-tlb":
      return "408.os.belady";
    case "mod-408-tcp":
      return "408.net.tcp";
    case "mod-408-stack":
      return "408.ds.stack";
    default:
      return "math.calc.punctured";
  }
}

export function resolveFocalNodeFromText(text: string): KnowledgeAtomNode | null {
  const q = text.toLowerCase();
  if (/链栈.*出栈|悬空指针|uaf|use_after_free|free\(/.test(q)) {
    return findAtomById(BASE_KNOWLEDGE_GRAPH, "408.ds.linked_stack_pop");
  }
  if (/链栈.*入栈|头插|指针别名/.test(q)) {
    return findAtomById(BASE_KNOWLEDGE_GRAPH, "408.ds.linked_stack_push");
  }
  if (/newreno|部分确认|partial\s*ack|rfc\s*6582/.test(q)) {
    return findAtomById(BASE_KNOWLEDGE_GRAPH, "408.net.newreno");
  }
  if (/fifo.*lru|逐次置换/.test(q)) {
    return findAtomById(BASE_KNOWLEDGE_GRAPH, "408.os.fifo_lru_diff");
  }
  if (/belady|异常|栈算法|包含性质|fifo/.test(q)) {
    return findAtomById(BASE_KNOWLEDGE_GRAPH, "408.os.belady");
  }
  if (/tlb|快表|页表|lru|缺页|asid|ostep/.test(q)) {
    return findAtomById(BASE_KNOWLEDGE_GRAPH, "408.os.tlb_lru");
  }
  if (/tcp|拥塞|cwnd|ssthresh|reno|慢启动|快恢复|rfc/.test(q)) {
    return findAtomById(BASE_KNOWLEDGE_GRAPH, "408.net.tcp");
  }
  if (/顺序栈|出栈|卡特兰|lifo/.test(q)) {
    return findAtomById(BASE_KNOWLEDGE_GRAPH, "408.ds.stack");
  }
  if (/商.*求导|商法则|quotient/.test(q)) {
    return findAtomById(BASE_KNOWLEDGE_GRAPH, "math.calc.quotient_rule");
  }
  if (/乘积.*求导|乘积法则|product/.test(q)) {
    return findAtomById(BASE_KNOWLEDGE_GRAPH, "math.calc.product_rule");
  }
  if (/导数定义|左右导数|差商|尖点/.test(q)) {
    return findAtomById(BASE_KNOWLEDGE_GRAPH, "math.calc.deriv_def");
  }
  if (/可去间断|补定义/.test(q)) {
    return findAtomById(BASE_KNOWLEDGE_GRAPH, "math.calc.removable");
  }
  if (/洛必达|l'h|lhopital|非\s*0\/0|求导陷阱/.test(q)) {
    return findAtomById(BASE_KNOWLEDGE_GRAPH, "math.calc.lhopital");
  }
  if (/根式|有理化|共轭|平方差/.test(q)) {
    return findAtomById(BASE_KNOWLEDGE_GRAPH, "math.calc.radical");
  }
  if (/ε|δ|epsilon|delta|间断点|连续/.test(q)) {
    return findAtomById(BASE_KNOWLEDGE_GRAPH, "math.calc.epsilon_delta");
  }
  if (/去心|约分|因式分解|零因子|0\/0|极限/.test(q)) {
    return findAtomById(BASE_KNOWLEDGE_GRAPH, "math.calc.punctured");
  }
  return null;
}

/** Strict atom-level mastery lookup: study-only nodes (e.g. Stack / Linked Stack / uploaded handouts) never inherit another subject's ●! */
export function resolveAtomMasteryStatus(
  node: KnowledgeAtomNode,
  subjectMasteryMap: Partial<Record<WorkbenchSubject, "solid" | "practiced">>,
): "solid" | "practiced" | "unseen" | "study_only" {
  if (node.masteryScope === "study_only") return "study_only";
  const s = subjectMasteryMap[node.linkedSubject];
  if (s === "solid") return "solid";
  if (s === "practiced") return "practiced";
  return "unseen";
}

export type ProjectedLensState = Readonly<{
  lens: OpticalLensId;
  zoom: number;
  focal: KnowledgeAtomNode;
  visibleNodes: readonly KnowledgeAtomNode[];
  upstreamOneHop: readonly Readonly<{ edge: KnowledgeAtomEdge; node: KnowledgeAtomNode }>[];
  downstreamOneHop: readonly Readonly<{ edge: KnowledgeAtomEdge; node: KnowledgeAtomNode }>[];
  moduleMeta: (typeof FREE_EXPLORE_MODULES)[number];
  concepts: readonly (typeof FREE_EXPLORE_CONCEPTS)[string][];
}>;

/**
 * Projects a single `{ focalNodeId, zoom }` coordinate onto the active optical lens,
 * returning strictly 1-hop upstream/downstream edges (zero hairball graph) and `minZoom <= zoom` nodes.
 */
export function projectLensForFocal(
  graph: KnowledgeAtomGraph,
  focalNodeId: string,
  zoom: number,
  courseFilter?: "all" | "math" | "cs408",
): ProjectedLensState {
  const z = clampZoom(zoom);
  const focal = findAtomById(graph, focalNodeId);
  const scopedNodes =
    courseFilter && courseFilter !== "all"
      ? graph.nodes.filter(n => n.courseId === courseFilter)
      : graph.nodes;
  const visibleNodes = scopedNodes.filter(n => n.minZoom <= z || n.id === focal.id);

  const nodeMap = new Map(graph.nodes.map(n => [n.id, n]));
  const upstreamOneHop = graph.edges
    .filter(e => e.to === focal.id)
    .map(edge => {
      const node = nodeMap.get(edge.from);
      return node ? { edge, node } : null;
    })
    .filter((x): x is { edge: KnowledgeAtomEdge; node: KnowledgeAtomNode } => x !== null);

  const downstreamOneHop = graph.edges
    .filter(e => e.from === focal.id)
    .map(edge => {
      const node = nodeMap.get(edge.to);
      return node ? { edge, node } : null;
    })
    .filter((x): x is { edge: KnowledgeAtomEdge; node: KnowledgeAtomNode } => x !== null);

  const moduleMeta = FREE_EXPLORE_MODULES.find(m => m.id === focal.moduleId) ?? FREE_EXPLORE_MODULES[0]!;
  const concepts = focal.conceptIds
    .map(cid => FREE_EXPLORE_CONCEPTS[cid])
    .filter((c): c is (typeof FREE_EXPLORE_CONCEPTS)[string] => Boolean(c));

  return {
    lens: lensForZoom(z),
    zoom: z,
    focal,
    visibleNodes,
    upstreamOneHop,
    downstreamOneHop,
    moduleMeta,
    concepts,
  };
}

/**
 * Pre-vetted GENERAL theorem & formula lookup card for Closed-Book Corner Peel (`○ 查阅`).
 * Strictly contains ONLY general textbook theorem statements and conditions — NEVER problem-specific
 * numeric substitutions, factored answers, or step solutions!
 */
export function getSafeFormulaPeekForSubject(subject: WorkbenchSubject): FormulaPeekCard {
  const nodeId = defaultFocalNodeForSubject(subject);
  const node = findAtomById(BASE_KNOWLEDGE_GRAPH, nodeId);
  const primaryRef = node.refs[0];
  return {
    nodeId: node.id,
    title: node.title,
    generalFormula: node.generalFormula ?? node.skeleton,
    conditions: node.skeleton,
    pitfall: node.pitfall ?? "先核对定理成立的前提条件，再应用变形规则。",
    citation: primaryRef ? `${primaryRef.sourceTitle} · ${primaryRef.locator}` : "公开教材原典",
    excerpt: primaryRef?.excerpt ?? node.body,
  };
}
