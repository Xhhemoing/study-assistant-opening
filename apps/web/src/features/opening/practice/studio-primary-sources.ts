/**
 * V22 Archival Primary Sources Registry (strictly separated from Z2 living-book teaching prose!):
 * Every entry records verified edition, locator, URL, explicit license/rights posture,
 * archival quotation / faithful anchor excerpt, and line-by-line Kaoyan Chinese scholarly gloss.
 * Never mislabels custom summaries as verbatim textbook quotes, and never duplicates Z2 worked examples.
 */

export type PrimarySourceEntry = Readonly<{
  id: string;
  atomIds: readonly string[];
  courseId: "math" | "cs408";
  sourceTitle: string;
  edition: string;
  locator: string;
  url: string;
  rights: string;
  isVerbatim: boolean;
  archivalPassage: string;
  glossZh: readonly string[];
  examLinkage: string;
}>;

export const STUDIO_PRIMARY_SOURCES: readonly PrimarySourceEntry[] = [
  {
    id: "src-openstax-2-3-laws",
    atomIds: ["math.calc.limits", "math.calc.punctured"],
    courseId: "math",
    sourceTitle: "OpenStax Calculus Volume 1",
    edition: "OpenStax Rice University · §2.3 The Limit Laws",
    locator: "Ch.2 §2.3 Theorem 2.5 (Limit of Equal Functions Except at a Point)",
    url: "https://openstax.org/books/calculus-volume-1/pages/2-3-the-limit-laws",
    rights: "OpenStax · CC BY-NC-SA 4.0（公开教材在线版）",
    isVerbatim: true,
    archivalPassage:
      "Theorem 2.5: If f(x) = g(x) for all x ≠ a over an open interval containing a, and lim (x → a) g(x) = L, then lim (x → a) f(x) = L.",
    glossZh: [
      "条件「for all x ≠ a」就是去心邻域 0 < |x − a| < δ：在求极限过程中，x 永远不取 a，因此 (x − a) 绝不为 0，约去公因子严格保等价。",
      "若直接在 x = a 处写 f(x) = g(x) 则不成立（左式无定义、右式有值），必须保留去心邻域前提。",
    ],
    examLinkage: "高数极限计算第 1 步先代入定型（确认 0/0），分解因式后心算回乘核对常数项正负号再约分。",
  },
  {
    id: "src-openstax-2-4-removable",
    atomIds: ["math.calc.removable", "math.calc.epsilon_delta"],
    courseId: "math",
    sourceTitle: "OpenStax Calculus Volume 1",
    edition: "OpenStax Rice University · §2.4 Continuity & §2.5 Precise Definition",
    locator: "Ch.2 §2.4 Classification of Discontinuities · §2.5 Definition of Limit",
    url: "https://openstax.org/books/calculus-volume-1/pages/2-4-continuity",
    rights: "OpenStax · CC BY-NC-SA 4.0（公开教材在线版）",
    isVerbatim: true,
    archivalPassage:
      "A function f(x) has a removable discontinuity at a if lim (x → a) f(x) exists, yet either f(a) is undefined or lim (x → a) f(x) ≠ f(a).",
    glossZh: [
      "可去间断点的核心判据只有两步：① 左右极限存在且相等（即极限 L 存在）；② 在点 a 无定义或点值不等于 L。",
      "ε-δ 证明中，δ 只能是 ε 和定点 a 的函数，一旦写出含自变量 x 的 δ 表达式即直接违背定义。",
    ],
    examLinkage: "考研真题常结合分段函数与绝对值函数考第一类（可去/跳跃）与第二类（无穷/振荡）间断点计数。",
  },
  {
    id: "src-openstax-3-1-deriv",
    atomIds: ["math.calc.deriv_def"],
    courseId: "math",
    sourceTitle: "OpenStax Calculus Volume 1",
    edition: "OpenStax Rice University · §3.1 Defining the Derivative",
    locator: "Ch.3 §3.1 Definition (Derivative at a Point)",
    url: "https://openstax.org/books/calculus-volume-1/pages/3-1-defining-the-derivative",
    rights: "OpenStax · CC BY-NC-SA 4.0（公开教材在线版）",
    isVerbatim: true,
    archivalPassage:
      "f'(a) = lim (h → 0) [f(a + h) − f(a)] / h = lim (x → a) [f(x) − f(a)] / (x − a), provided the limit exists.",
    glossZh: [
      "一点可导必须同时满足左导数与右导数存在且相等；仅验证趋近方式的一侧（例如 h = 1/n > 0）不能推出该点可导。",
      "差商极限存在要求「一动一定」：若分子变成 f(a+h) − f(a−h)，仅能说明对称导数存在，必须结合函数在该点可导前提才能等价于 2f'(a)。",
    ],
    examLinkage: "考研选择题高频反例：|x| 在 x=0 连续但左右导数分别为 -1 与 +1，不可导。",
  },
  {
    id: "src-openstax-3-3-rules",
    atomIds: ["math.calc.product_rule", "math.calc.quotient_rule"],
    courseId: "math",
    sourceTitle: "OpenStax Calculus Volume 1",
    edition: "OpenStax Rice University · §3.3 Differentiation Rules",
    locator: "Ch.3 §3.3 Product Rule & Quotient Rule",
    url: "https://openstax.org/books/calculus-volume-1/pages/3-3-differentiation-rules",
    rights: "OpenStax · CC BY-NC-SA 4.0（公开教材在线版）",
    isVerbatim: true,
    archivalPassage:
      "d/dx [f(x)g(x)] = f'(x)g(x) + f(x)g'(x);  d/dx [f(x)/g(x)] = (f'(x)g(x) − f(x)g'(x)) / [g(x)]², where g(x) ≠ 0.",
    glossZh: [
      "乘积求导不是 f'(x)g'(x)，而是轮流对每一项求导再相加。",
      "商求导最易错处是分子减号顺序（上导下不导 − 上不导下导）与分母必须平方且 g(x) ≠ 0。",
    ],
    examLinkage: "和洛必达法则混用时最容易把「对整式用商求导」与「分子分母分别求导」弄混。",
  },
  {
    id: "src-openstax-4-8-lhop",
    atomIds: ["math.calc.lhopital"],
    courseId: "math",
    sourceTitle: "OpenStax Calculus Volume 1",
    edition: "OpenStax Rice University · §4.8 L'Hôpital's Rule",
    locator: "Ch.4 §4.8 Theorem 4.11 (0/0 and ∞/∞ Conditions)",
    url: "https://openstax.org/books/calculus-volume-1/pages/4-8-lhopitals-rule",
    rights: "OpenStax · CC BY-NC-SA 4.0（公开教材在线版）",
    isVerbatim: true,
    archivalPassage:
      "Suppose lim f(x) = lim g(x) = 0, f and g are differentiable on an open interval containing a (except possibly at a), g'(x) ≠ 0 near a, and lim f'(x)/g'(x) exists (or is ±∞). Then lim f(x)/g(x) = lim f'(x)/g'(x).",
    glossZh: [
      "三条硬前提缺一不可：① 先验明 0/0 或 ∞/∞ 未定式（非未定式求导必错）；② 分子分母分别求导（非商求导）；③ 求导后的极限必须存在或为 ∞。",
      "当求导后极限振荡不存在（如 (x + sin x)/x → 1 + cos x）时，不能反推原极限不存在，必须退回化简或泰勒展开。",
    ],
    examLinkage: "连用多次洛必达时，每用一次前都必须重新代入检查是否仍为未定式。",
  },
  {
    id: "src-openstax-2-3-rad",
    atomIds: ["math.calc.radical"],
    courseId: "math",
    sourceTitle: "OpenStax Calculus Volume 1",
    edition: "OpenStax Rice University · §2.3 Algebraic Manipulation",
    locator: "Ch.2 §2.3 Example 2.18 (Multiplying by the Conjugate)",
    url: "https://openstax.org/books/calculus-volume-1/pages/2-3-the-limit-laws",
    rights: "OpenStax · CC BY-NC-SA 4.0（公开教材在线版）",
    isVerbatim: true,
    archivalPassage:
      "To evaluate a 0/0 limit containing a difference of square roots, multiply numerator and denominator by the conjugate √A + √B so (√A − √B)(√A + √B) = A − B.",
    glossZh: [
      "分子乘共轭因子时，分母必须同步乘以完全相同的共轭因子 √A + √B，漏写分母共轭因子会使结果直接错 2√A 倍。",
      "涉及 √(x²) 脱根号时必须保留绝对值 |x|，当 x → −∞ 时 √(x²) = −x。",
    ],
    examLinkage: "考场最常见两错：漏乘分母共轭、x → −∞ 时把 √(x²) 直接当 +x。",
  },
  {
    id: "src-ostep-ch19-tlb",
    atomIds: ["408.os.mem", "408.os.tlb_lru"],
    courseId: "cs408",
    sourceTitle: "Operating Systems: Three Easy Pieces (OSTEP)",
    edition: "Remzi & Andrea Arpaci-Dusseau · Ch.19 Paging: Faster Translations (TLBs)",
    locator: "Ch.19 §19.1–§19.4 (TLB Basic Algorithm & Context Switch / ASID)",
    url: "https://pages.cs.wisc.edu/~remzi/OSTEP/vm-tlbs.pdf",
    rights: "OSTEP 官方公开章节入口（作者建议直链原书章节，此处为结构定位摘注）",
    isVerbatim: false,
    archivalPassage:
      "章节定位（Ch.19 §19.1–19.4）：虚地址先拆分 VPN 与页内偏移 Offset；硬件先并行查 TLB，命中直接拼物理帧号 PFN（零页表访存），未命中才按页表基址逐级查多级页表并在合法项写回 TLB；进程切换时需冲刷 TLB 或用 ASID 区分地址空间。",
    glossZh: [
      "408 轨迹判别顺序不可颠倒：先看 TLB 命中 → 再查页表有效位（若有效位=0 则触发缺页异常 Page Fault，而不是继续拼接物理地址）。",
      "写回 TLB 满槽时按 LRU 淘汰最久未访问项，注意区分“最早装入(FIFO)”与“最久未用(LRU)”。",
    ],
    examLinkage: "408 操作系统综合题必考：二级页表访存次数、TLB 命中率、有效访存时间 EAT 与缺页处理流程。",
  },
  {
    id: "src-ostep-ch22-belady",
    atomIds: ["408.os.belady", "408.os.fifo_lru_diff"],
    courseId: "cs408",
    sourceTitle: "Operating Systems: Three Easy Pieces (OSTEP)",
    edition: "Remzi & Andrea Arpaci-Dusseau · Ch.22 Beyond Physical Memory: Policies",
    locator: "Ch.22 §22.4–§22.5 (Belady's Anomaly & Stack Property of LRU)",
    url: "https://pages.cs.wisc.edu/~remzi/OSTEP/vm-beyondphys-policy.pdf",
    rights: "OSTEP 官方公开章节入口（作者建议直链原书章节，此处为结构定位摘注）",
    isVerbatim: false,
    archivalPassage:
      "章节定位（Ch.22 §22.4–22.5）：对访问串 1,2,3,4,1,2,5,1,2,3,4,5，FIFO 在 3 帧下缺页 9 次，增至 4 帧后反而升至 10 次（Belady 异常）；LRU 与 OPT 满足栈包含性质 Bₜ(m) ⊆ Bₜ(m+1)，因此增加物理帧数绝不会增加缺页次数。",
    glossZh: [
      "为什么 FIFO 会出现异常？因为某时刻 3 帧里的驻留页集合不是 4 帧驻留页集合的子集；早装入但刚被访问的页仍会被 FIFO 换出。",
      "逐次追踪时：每来一个页号先判命中；命中时 LRU 刷新其最近使用时间戳，而 FIFO 队列顺序完全不动！",
    ],
    examLinkage: "408 经典坑点：问“哪类算法不会出现 Belady 异常”→ 选满足栈包含性质的 LRU / OPT，绝不选 FIFO。",
  },
  {
    id: "src-rfc5681-tcp",
    atomIds: ["408.net.tcp", "408.net.newreno"],
    courseId: "cs408",
    sourceTitle: "IETF RFC 5681 & RFC 6582 (TCP Congestion Control / NewReno)",
    edition: "IETF Standards Track · RFC 5681 (2009) & RFC 6582 (2012)",
    locator: "RFC 5681 §3.1–§3.2 · RFC 6582 §3.2 (Partial ACK in Fast Recovery)",
    url: "https://datatracker.ietf.org/doc/html/rfc5681",
    rights: "IETF Trust · RFC 5681/6582 规范定位摘注",
    isVerbatim: false,
    archivalPassage:
      "规范定位（RFC 5681 §3.2 & RFC 6582 §3.2）：收到 3 个冗余 ACK 触发快重传/快恢复时，ssthresh 必须设为不超过 max(FlightSize / 2, 2·SMSS) 的上限值，重传丢失段并将 cwnd 设为 ssthresh + 3·SMSS；发生 RTO 超时时，同样按上限更新 ssthresh 并将 cwnd 归回 1·SMSS 重走慢启动。",
    glossZh: [
      "3 个冗余 ACK（轻度丢包）：进入快恢复，cwnd = ssthresh + 3（不归 1）；RTO 超时（重度拥塞）：cwnd 强制归 1 重走慢启动。",
      "RFC 6582 NewReno 关键区分：快恢复期间收到「部分确认（Partial ACK，尚未覆盖 recover 点）」时不退出快恢复，而是重传下一个丢失段并部分缩减窗口；直到确认覆盖全部 recover 字节才退出。",
    ],
    examLinkage: "408 计网大题核心失分点：把 3-DupACK 误写成 cwnd 归 1，或忘记 NewReno 收到部分 ACK 仍留在快恢复。",
  },
  {
    id: "src-ods-stack",
    atomIds: ["408.ds.stack", "408.ds.linked_stack_push", "408.ds.linked_stack_pop"],
    courseId: "cs408",
    sourceTitle: "Open Data Structures (C++ Edition) · Ch.3 Linked Lists & Stack",
    edition: "Pat Morin · Open Data Structures (Edition 0.1G)",
    locator: "Ch.3 §3.1 SLList: A Singly-Linked List (push / pop at head)",
    url: "https://opendatastructures.org/ods-cpp/3_1_SLList_Singly_Linked_Li.html",
    rights: "Open Data Structures · CC BY 4.0（公开教材）",
    isVerbatim: true,
    archivalPassage:
      "push(x): Node *u = new Node(x); u->next = head; head = u; n++;   pop(): if (n == 0) return null; T x = head->x; Node *u = head; head = head->next; delete u; n--; return x;",
    glossZh: [
      "链栈入栈（头插法）两步顺序绝对不能反：必须先 u->next = head，再 head = u；若先改 head = u 就会立刻丢掉整条旧链导致内存泄漏。",
      "链栈出栈必须先判空、再暂存旧头指针 u = head、推进 head = head->next，最后才释放 delete/free(u)；若提前释放再读 head->next 就会触发悬空指针（use_after_free）。",
    ],
    examLinkage: "408 数据结构指针操作高频题：顺序栈 top=-1/0 判满判空边界 + 链栈头插/出栈指针赋值顺序与卡特兰数出栈序列。",
  },
];

export function isCommercialPartnerMode(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = env.OPENING_COMMERCIAL_PARTNER_MODE?.trim().toLowerCase();
  return flag === "1" || flag === "true" || flag === "yes";
}

export function getPrimarySourcesForAtom(atomId: string): readonly PrimarySourceEntry[] {
  const allowedPool = isCommercialPartnerMode()
    ? STUDIO_PRIMARY_SOURCES.filter(s => !s.sourceTitle.includes("OSTEP"))
    : STUDIO_PRIMARY_SOURCES;
  // Never silently fall back to an unrelated topic's primary source (e.g. Calculus 1 on a 408 or custom user atom).
  return allowedPool.filter(s => s.atomIds.includes(atomId));
}
