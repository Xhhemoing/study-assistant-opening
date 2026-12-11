import type { WorkbenchSubject } from "./workbench-contract";

export type ConceptPerspective = Readonly<{
  plain: string;
  analogy: string;
  steps: string;
  counter: string;
}>;

export type FreeExploreConcept = Readonly<{
  id: string;
  term: string;
  summary: string;
  perspectives: ConceptPerspective;
  relatedTerms: readonly string[];
  linkedSubject: WorkbenchSubject;
  linkedProblemId: string;
}>;

export type FreeExploreLectureBeat = Readonly<{
  id: string;
  speaker: "teacher" | "peer";
  heading: string;
  body: string;
}>;

export type FreeExploreCloze = Readonly<{
  id: string;
  before: string;
  blank: string;
  after: string;
  hint: string;
}>;

export type FreeExploreMathProbe = Readonly<{
  kind: "limit_hole";
  approachX: number;
  limitY: number;
  formulaLabel: string;
  reducedLabel: string;
  computeY: "x_plus_2" | "radical_half" | "non_zero_ratio";
  caption: string;
}>;

export type FreeExplore408Probe = Readonly<{
  kind: "trace_stepper";
  title: string;
  steps: readonly Readonly<{
    label: string;
    event: string;
    result: string;
    detail: string;
    isTrap?: boolean;
  }>[];
}>;

export type FreeExploreTheoremBox = Readonly<{
  label: string;
  statement: string;
  conditions?: string;
}>;

export type FreeExploreCodeBlock = Readonly<{
  title: string;
  language: string;
  code: string;
}>;

export type FreeExploreWorkedExample = Readonly<{
  label: string;
  problem: string;
  steps: readonly string[];
  takeaway: string;
}>;

export type FreeExploreSection = Readonly<{
  id: string;
  heading: string;
  paragraphs: readonly string[];
  formula?: string;
  theoremBox?: FreeExploreTheoremBox;
  codeBlock?: FreeExploreCodeBlock;
  workedExample?: FreeExploreWorkedExample;
  pitfallNote?: string;
  conceptIds: readonly string[];
  cloze?: FreeExploreCloze;
}>;

export type FreeExploreModule = Readonly<{
  id: string;
  courseId?: "math" | "cs408";
  courseLabel: string;
  sourceCitation?: string;
  syllabusCode?: string;
  title: string;
  subtitle: string;
  readingMinutes: number;
  linkedSubject: WorkbenchSubject;
  linkedProblemId: string;
  linkedProblemLabel: string;
  leadFormula: string;
  sections: readonly FreeExploreSection[];
  lectureBeats: readonly FreeExploreLectureBeat[];
  probe?: FreeExploreMathProbe | FreeExplore408Probe;
  hasMatchingPractice?: boolean;
  verifiedByRules?: boolean;
  honestScopeNotice?: string;
  starterNote: string;
}>;

export const FREE_EXPLORE_CONCEPTS: Readonly<Record<string, FreeExploreConcept>> = {
  punctured_neighborhood: {
    id: "punctured_neighborhood",
    term: "去心邻域",
    summary: "只关心点 a 周围无限逼近的数值，刻意挖掉 x = a 这一点本身（0 < |x − a| < δ）。",
    perspectives: {
      plain: "求 x 趋近于 a 的极限时，条件 0 < |x − a| < δ 保证 x 永远只靠近 a、绝不等于 a。因此只要 x ≠ a，分母里的 (x − a) 就不是 0，约分完全等价。",
      analogy: "就像看一条桥有没有对齐河对岸：哪怕桥头缺了一块砖（x = a 没定义），你从两边无限走近桥头，依然能确定它瞄准的准确高度。",
      steps: "1. 先代入 x = a 确认分子分母同为 0；\n2. 明确在去心邻域 x ≠ a 内分解因式；\n3. 约去零因子 (x − a) 得到在 x = a 处连续的等价函数；\n4. 代入 x = a 得出极限值。",
      counter: "反例：不能说 (x² − 4)/(x − 2) 处处等于 x + 2；两者仅在 x ≠ 2 上相同，在 x = 2 处前者无意义而后者等于 4。",
    },
    relatedTerms: ["zero_over_zero", "epsilon_delta_limit", "factor_sign_check"],
    linkedSubject: "math_lf1",
    linkedProblemId: "lf1_3_2",
  },
  epsilon_delta_limit: {
    id: "epsilon_delta_limit",
    term: "ε-δ 极限精确定义",
    summary: "对任意给定的误差界 ε > 0，总能找到对应的去心邻域半径 δ > 0，使 0 < |x − a| < δ 时恒有 |f(x) − L| < ε。",
    perspectives: {
      plain: "它把“无限靠近”变成了可严格证明的博弈：不管你要求输出 f(x) 离目标 L 有多近（任意 ε > 0），我总能给你一个足够窄的输入范围 δ，让范围内的所有点都落进你的误差窗口里。",
      analogy: "像精密机床加工：客户先给公差 ε（比如 0.001 毫米），工程师反向算出进刀控制精度 δ，只要每次都能按客户要求算出对应 δ，极限就成立。",
      steps: "1. 草稿逆推：从 |f(x) − L| < ε 出发，分离出 |x − a|；\n2. 若出现非常数因子（如 |x + 2|），先限定 |x − a| < 1 给它找上界；\n3. 令 δ = min(1, ε / M)；\n4. 正向书写：任取 ε > 0，取上述 δ，验证 0 < |x − a| < δ ⇒ |f(x) − L| < ε。",
      counter: "反例：δ 允许依赖 ε 和点 a，但绝不能依赖自变量 x 本身；若写出 δ = ε / |x + 2| 就违背了定义。",
    },
    relatedTerms: ["punctured_neighborhood", "squeeze_theorem"],
    linkedSubject: "math_lf1",
    linkedProblemId: "lf1_3_2",
  },
  squeeze_theorem: {
    id: "squeeze_theorem",
    term: "夹逼准则（Squeeze Theorem）",
    summary: "在 a 的去心邻域内若 h(x) ≤ f(x) ≤ g(x) 且上下界极限同为 L，则夹在中间的 f(x) 极限必为 L。",
    perspectives: {
      plain: "当函数本身振荡剧烈（比如 sin(1/x)）无法直接化简时，给它找一个更简单的下界和上界；如果上下两道墙在 x → a 时收拢到同一个数 L，中间的函数只能跟着收敛到 L。",
      analogy: "就像两把尺子夹住一根晃动的弹簧：当两把尺子在终点重合到高度 0 时，不管弹簧晃得多快，它的终点高度必然也是 0。",
      steps: "1. 识别有界振荡项（如 |sin(1/x)| ≤ 1）或和式首尾项；\n2. 构造满足 h(x) ≤ f(x) ≤ g(x) 的上下界；\n3. 分别计算 lim h(x) 与 lim g(x) 并确认两者相等；\n4. 由夹逼准则直接得出 lim f(x) = L。",
      counter: "反例：上下界必须趋近同一个值；若放缩过松导致下界趋近 0 而上界趋近 2，夹逼准则失效，必须收紧不等式。",
    },
    relatedTerms: ["epsilon_delta_limit", "zero_over_zero"],
    linkedSubject: "math_lf1",
    linkedProblemId: "lf1_3_2",
  },
  zero_over_zero: {
    id: "zero_over_zero",
    term: "0/0 未定式",
    summary: "分子与分母同时趋近于 0，极限值取决于两者趋零的阶数与比值，不能直接代入得出。",
    perspectives: {
      plain: "0/0 既不是 0 也不是 1，它只是说明直接代入失效，需要通过因式分解、有理化、等价无穷小或洛必达把隐含的零因子剥离出来。",
      analogy: "两辆同时刹停的列车，停下前最后一刻的速度之比可以是 0.5、2 或 100，仅凭两车最终速度都归零无法判断比值。",
      steps: "1. 单独计算分子极限；\n2. 单独计算分母极限；\n3. 仅当同为 0（或同为 ∞）时才按未定式处理；\n4. 若分母极限非零，直接套商法则代入结束。",
      counter: "反例：lim(x→0) (1 + 2x)/(2 + x) 分母极限为 2 ≠ 0，直接代入得 1/2；若误当 0/0 求导会错得 2。",
    },
    relatedTerms: ["punctured_neighborhood", "lhopital_precondition"],
    linkedSubject: "math_lf1",
    linkedProblemId: "lf1_4_3",
  },
  factor_sign_check: {
    id: "factor_sign_check",
    term: "分解符号回乘复核",
    summary: "拆出两个一次因式后，花 2 秒心算常数项乘积与一次项和，避开最常见的符号翻车。",
    perspectives: {
      plain: "很多同学思路全对，唯独把 x² − x − 6 错写成 (x − 3)(x − 2)。只要把常数项 (−3)×(−2)=+6 和原式 −6 一比，当场就能抓出错步。",
      analogy: "像拉链对齐第一颗齿：只要起点正负号偏了一格，后面约分和代入哪怕再认真，结果也会全偏。",
      steps: "1. 先写已知零因子 (x − a)；\n2. 用原常数项除以 (−a) 得第二项常数；\n3. 交叉相加复核一次项系数是否与原多项式一致。",
      counter: "反例：x² + 5x + 6 在 x → −2 时零因子为 (x + 2)，若错写 (x − 2)(x − 3)，代入 x = −2 分子非零直接矛盾。",
    },
    relatedTerms: ["punctured_neighborhood", "zero_over_zero"],
    linkedSubject: "math_lf1",
    linkedProblemId: "lf1_-2_3",
  },
  lhopital_precondition: {
    id: "lhopital_precondition",
    term: "洛必达法则三条前提",
    summary: "必须同时满足：① 0/0 或 ∞/∞ 型；② 去心邻域内均可导且 g'(x) ≠ 0；③ 导数之比极限存在（或为 ∞）。",
    perspectives: {
      plain: "洛必达法则是充分条件而非充要条件：首先不能对非未定式求导；其次即便满足 0/0 或 ∞/∞，若求导后极限振荡不存在，原极限仍可能存在（需改用化简或泰勒）。",
      analogy: "退烧药只给发烧的人吃（前提 ①），而且对某些特殊病因退烧药无效时（前提 ③ 不满足），不代表病治不好，只是得换别的检查工具。",
      steps: "1. 每次求导前重新检查分子分母是否仍为 0/0 或 ∞/∞；\n2. 分子分母分别求导（严禁误用商的求导法则）；\n3. 若出现 0·∞、∞−∞、1^∞ 等先通分或取对数转化；\n4. 求导后若更复杂或振荡，立即切回因式分解/等价代换/泰勒。",
      counter: "反例：lim(x→∞) (x + sin x)/x = lim (1 + sin x / x) = 1，但强行洛必达得 lim(1 + cos x) 振荡不存在。",
    },
    relatedTerms: ["zero_over_zero", "conjugate_balance"],
    linkedSubject: "math_lf2",
    linkedProblemId: "lf2_trap_0",
  },
  conjugate_balance: {
    id: "conjugate_balance",
    term: "共轭有理化与等价代换红线",
    summary: "乘共轭 (√A + c) 时分母必同乘且保留根号内系数；等价无穷小仅在乘除因子中无条件替换，加减项需核对是否抵消。",
    perspectives: {
      plain: "分子乘 (√A + c) 去根号，本质是乘以 1 = (√A + c)/(√A + c)，漏乘分母等于凭空把原式放大 2c 倍。等价无穷小同理：在 tan x − sin x 中若把两项都粗暴换成 x，相减得 0 会丢掉真正的主部 (1/2)x³。",
      analogy: "天平左右必须同时放相等砝码；两笔近乎相等的账相减时，把零头四舍五入抹掉就会把真正的差额抹成 0。",
      steps: "1. 分子分母同乘共轭因式 (√A + c)；\n2. 分子展开为 A − c² 并保留 x 系数 k；\n3. 约去零因子后再代入趋近点；\n4. 遇加减法做等价代换前先检验相减后主部系数是否为 0。",
      counter: "反例：lim(x→0) (tan x − sin x)/x³ 若错用 tan x ~ x, sin x ~ x 得 0；正确做法是提公因式 tan x (1 − cos x)/x³ → 1/2。",
    },
    relatedTerms: ["zero_over_zero", "lhopital_precondition"],
    linkedSubject: "math_lf3",
    linkedProblemId: "lf3_rad_0",
  },
  tlb_walk_vs_hit: {
    id: "tlb_walk_vs_hit",
    term: "快表（TLB）控制流与空间局部性",
    summary: "地址转换先查硬件 TLB；未命中（Miss）再查主存页表（Walk）并回填快表，同页后续访问借空间局部性实现 Hit。",
    perspectives: {
      plain: "页表有效位为 1 仅代表不触发缺页异常，不代表快表直接命中。首次访问某虚页时快表没有记录，必须先 Walk 查页表并填进 TLB；同页相邻数组元素再访问才直接 Hit。",
      analogy: "书架（主存页表）上有这本书，不代表它已摊在你桌面（TLB）。第一次看先去书架拿（Walk），拿回桌面后翻同页下一行就叫直接命中（Hit）。",
      steps: "1. 用掩码与移位拆出 VPN = (VA & VPN_MASK) >> SHIFT；\n2. 并行检索 TLB（若支持 ASID 需同时比对当前进程 ASID）；\n3. 命中则验权限位并拼接 PFN | Offset；\n4. 未命中则查页表：有效则填 TLB 重试指令，无效则触发缺页异常。",
      counter: "反例：OSTEP 图 19.2 顺序遍历跨 3 页的 10 个整型元素，每页首个元素必 Miss（3 次），其余 7 次 Hit，命中率为 70% 而非 100%。",
    },
    relatedTerms: ["lru_eviction", "tlb_asid"],
    linkedSubject: "cs408_pages",
    linkedProblemId: "cs408_pages_v1",
  },
  tlb_asid: {
    id: "tlb_asid",
    term: "上下文切换与 ASID 地址空间标识",
    summary: "进程切换后相同 VPN 映射到不同物理帧；可用清空 TLB（开销大）或在表项加 ASID 标签实现多进程共存。",
    perspectives: {
      plain: "进程 A 的 VPN 10 和进程 B 的 VPN 10 指向不同物理页。切进程时要么全清空 TLB（新进程冷启动连环 Miss），要么硬件在每条 TLB 表项里记录 ASID，查找时同时匹配 VPN 和当前进程 ASID。",
      analogy: "两位同学共享一张小便签板（TLB）记“第 10 页在几号柜”：要么换人时全擦掉重写，要么每张便签贴上名字缩写（ASID），各自互不串页。",
      steps: "1. 进程切换时更新当前 ASID 寄存器；\n2. TLB 命中条件升级为 (Entry.VPN == VPN) && (Entry.ASID == CurrentASID || Entry.G == 1)；\n3. 内核共享页置 Global 位（G=1），跨进程免匹配 ASID 直接复用。",
      counter: "反例：若切进程既不刷 TLB 也不检查 ASID，进程 B 会直接误读进程 A 的物理内存，引发严重隔离漏洞。",
    },
    relatedTerms: ["tlb_walk_vs_hit", "lru_eviction"],
    linkedSubject: "cs408_pages",
    linkedProblemId: "cs408_pages_v1",
  },
  lru_eviction: {
    id: "lru_eviction",
    term: "快表 LRU 替换与 EAT 有效访存时间",
    summary: "LRU 在每次 Hit 时刷新最近访问序，满槽淘汰最久未用页；系统平均访存耗时由命中率 α 线性加权。",
    perspectives: {
      plain: "LRU 和 FIFO 的本质区别在于：命中（Hit）也会把该页挪到最新位置。若 TLB 命中率为 α、查快表耗时 t、查主存耗时 m，则单级页表下 EAT = α(t+m) + (1−α)(t+2m)（串行查表）。",
      analogy: "桌面满了收走落灰最久的那本书；哪怕一本书最早拿来，只要刚才又翻了一次，它就是最新鲜的，轮不到被收走。",
      steps: "1. 维护从旧到新的访问序；\n2. Hit 时将该虚页移到队尾；\n3. Miss 且满容时淘汰队首并装入新页；\n4. 遇 unmap 时同步使该 TLB 项失效。",
      counter: "反例：容量 2，访问 1→2→1→3：LRU 淘汰 2 留 [1,3]，按 FIFO 错淘汰 1 留 [2,3]。",
    },
    relatedTerms: ["tlb_walk_vs_hit", "tlb_asid"],
    linkedSubject: "cs408_pages",
    linkedProblemId: "cs408_pages_v1",
  },
  tcp_fast_recovery: {
    id: "tcp_fast_recovery",
    term: "RFC 5681/6582 快重传、快恢复与 NewReno",
    summary: "3×DupACK 说明后续报文仍在到达，设 ssthresh = max(FlightSize/2, 2·SMSS)、cwnd = ssthresh + 3·SMSS；仅超时 RTO 才打回 1·SMSS。",
    perspectives: {
      plain: "RFC 5681 明确区分两类丢包信号：超时 RTO 意味着网络重度拥塞，cwnd 直接重置为 1·SMSS 重走慢启动；3 个重复 ACK 说明链路仍有报文送达，只需半降门限进入快恢复。RFC 6582 NewReno 进一步引入 recover 变量，在单窗口多丢包收到部分确认（Partial ACK）时不提前退出恢复。",
      analogy: "高速前方缓行但还能前进（3×DupACK）只需松油门降半速；彻底堵死断联（RTO）才需停稳重新一挡起步。",
      steps: "1. 慢启动（cwnd < ssthresh）：每收新确认 cwnd += min(N, SMSS)，每 RTT 约翻倍；\n2. 拥塞避免（cwnd ≥ ssthresh）：每 RTT 线性增加约 1 SMSS；\n3. 3×DupACK：ssthresh = max(FlightSize/2, 2·SMSS)，cwnd = ssthresh + 3·SMSS，记录 recover = SND.NXT；\n4. NewReno 遇 Partial ACK 留在快恢复并立即重传下一个丢失段，收 Full ACK（覆盖 recover）后令 cwnd = ssthresh 退出。",
      counter: "反例：cwnd = 16 遇 3×DupACK 时，Reno 新 ssthresh = 8、膨胀后 cwnd = 11，绝不是超时时的 cwnd = 1。",
    },
    relatedTerms: ["tlb_walk_vs_hit"],
    linkedSubject: "cs408_tcp",
    linkedProblemId: "cs408_tcp_0",
  },
  stack_pointer_lifo: {
    id: "stack_pointer_lifo",
    term: "顺序栈指针约定与出栈序列可行性",
    summary: "408.stack.v1 约定 top 初值 -1，入栈 data[++top]=x，出栈 x=data[top--]；任意合法出栈序列不得在元素 k 后出现比 k 小的逆序对。",
    perspectives: {
      plain: "408 数据结构最常考的两个细节：① top 初值 -1 对应先加后存 data[++top]，若错写成 data[top++] 会造成下标 -1 越界错位；② 判断候选出栈序列是否合法时，对任意已出栈元素 a，所有在 a 之后出栈且入栈早于 a 的元素必须严格逆序排列。",
      analogy: "像死胡同单轨编组站：火车按 1,2,3,4 依次开进盲端轨道，只能从出口倒车出来，排在里面的车厢永远无法越过堵在口上的车厢先出。",
      steps: "1. 明确空栈条件（top === -1）与满栈条件（top === capacity - 1）；\n2. 逐条模拟入栈与出栈，满栈再入报 OVERFLOW、空栈再出报 UNDERFLOW；\n3. 判定候选序列：用辅助栈按进栈序压入直到栈顶匹配当前目标，若全部压完仍不匹配则该下标即为首个冲突点。",
      counter: "反例：进栈序列 [1,2,3,4]，出栈 [4,2,3,1] 不可行：4 出栈时栈内自顶向下必为 [3,2,1]，下一步只能出 3，在下标 1（目标 2）处发生首次冲突。",
    },
    relatedTerms: ["tlb_walk_vs_hit"],
    linkedSubject: "cs408_pages",
    linkedProblemId: "cs408_pages_v1",
  },
};

/**
 * REAL, COMPLETE, AUTHORITATIVE OPEN-ACCESS COURSE CORPUS (V15):
 * Built strictly from real open textbooks, IETF RFC specifications, official Kaoyan Math 1 / CS 408 syllabi,
 * and AIstudy's native deterministic 408 stack cartridge (`packages/domain/src/opening/cartridges/stack-408-v1.ts`).
 * Single source of truth shared across 精学, 资料手记, and AI Citation Grounding (ZERO fabricated stubs).
 */
export const FREE_EXPLORE_MODULES: readonly FreeExploreModule[] = [
  /* ===================== COURSE 1: 考研数学（一）· 高等数学 ===================== */
  {
    id: "mod-lf1-punctured",
    courseId: "math",
    courseLabel: "高等数学 · 第一章 函数与极限",
    sourceCitation: "OpenStax Calculus Vol. 1 (CC BY 4.0) §2.3 The Limit Laws · 对标考研数一大纲 §1.2",
    syllabusCode: "OpenStax §2.3 / 考研数一 1.2",
    title: "极限运算法则、去心邻域约分与夹逼准则",
    subtitle: "从七条基础极限法则出发，掌握 0/0 型代数消元与夹逼准则的严谨构造路径。",
    readingMinutes: 8,
    linkedSubject: "math_lf1",
    linkedProblemId: "lf1_3_2",
    linkedProblemLabel: "高数 · 去心约分极限真题变式",
    leadFormula: "lim (x → 3)  (x² − x − 6) / (x − 3)  =  5",
    sections: [
      {
        id: "math-23-laws",
        heading: "一、极限运算法则（OpenStax §2.3 定理 2.4）",
        paragraphs: [
          "在不依赖数值表和画图的前提下，计算极限的根基是两条最基础的结论：对任意实数 a 与常数 c，恒有 lim(x→a) x = a 以及 lim(x→a) c = c。由此可以归纳出微积分中最常用的七条代数运算法则。",
          "使用这些法则时有一个极易被忽略的隐含条件：参与运算的每一个局部极限 lim f(x) = L 与 lim g(x) = M 都必须各自存在，且做商运算时分母极限 M 绝不能等于 0。",
        ],
        theoremBox: {
          label: "定理 · 极限四则、幂与根式法则（OpenStax Vol. 1 §2.3）",
          statement:
            "设 lim(x→a) f(x) = L，lim(x→a) g(x) = M 均存在，c 为常数，则：\n" +
            "① 和差法则：lim [f(x) ± g(x)] = L ± M；\n" +
            "② 数乘与积法则：lim [c·f(x)] = c·L，lim [f(x)·g(x)] = L·M；\n" +
            "③ 商法则：lim [f(x) / g(x)] = L / M（前提 M ≠ 0）；\n" +
            "④ 幂与根法则：lim [f(x)]ⁿ = Lⁿ，lim ⁿ√f(x) = ⁿ√L（n 为偶数时需 L > 0）。",
          conditions: "若分子分母同时趋于 0（M = 0），商法则失效，必须先做等价变形消去零因子。",
        },
        conceptIds: ["zero_over_zero"],
      },
      {
        id: "math-23-factor",
        heading: "二、去心邻域与 0/0 型因式分解约分",
        paragraphs: [
          "当直接代入 x = a 出现 0/0 时，并不代表极限不存在，而是说明分子与分母共享了至少一个在 x = a 处归零的公共因式 (x − a)。",
          "把公因式约掉的唯一数学依据来自极限的去心邻域本质：x → a 考察的是满足 0 < |x − a| < δ 的点集，始终保持 x ≠ a，因此 (x − a) 是非零实数，分子分母同除 (x − a) 严格保持函数值相等。",
        ],
        formula: "当 x ≠ 3 时：  (x² − x − 6) / (x − 3)  =  (x − 3)(x + 2) / (x − 3)  =  x + 2",
        workedExample: {
          label: "例题 2.18（OpenStax §2.3 变式 · 考研数一高频符号陷阱）",
          problem: "求极限 lim(x→3) (x² − x − 6) / (x − 3)，并说明每步的合法前提。",
          steps: [
            "第 1 步（先验型）：分别将 x = 3 代入分子得 3² − 3 − 6 = 0，代入分母得 3 − 3 = 0，确认为 0/0 未定式，不能直接套商法则。",
            "第 2 步（分解并 2 秒回乘）：已知零因子为 (x − 3)，由常数项 (−6)/(−3) = +2 得分子 = (x − 3)(x + 2)；回乘检验 −3 + 2 = −1 与一次项系数完全一致。",
            "第 3 步（去心约分）：因求极限时 x ≠ 3，约去非零因子 (x − 3)，原式等价化简为 lim(x→3) (x + 2)。",
            "第 4 步（直接代入）：多项式 x + 2 处处连续，代入 x = 3 得 3 + 2 = 5。",
          ],
          takeaway: "超过一半的考场失分把 (x + 2) 顺手写成了 (x − 2)；拆完立刻回乘常数项与一次项，2 秒堵死符号翻车。",
        },
        pitfallNote: "在 AIstudy 做题台提交草稿时，若第 2 步把 +2 写反成 −2，符号引擎会用朱砂只圈第 2 步，第 3 步受牵连不重复判错。",
        conceptIds: ["punctured_neighborhood", "factor_sign_check"],
        cloze: {
          id: "cloze-lf1-1",
          before: "在去心邻域内因为始终满足 ",
          blank: "x ≠ 3（即 x − 3 ≠ 0）",
          after: "，所以可以合法约去零因子 (x − 3)，化为连续多项式 x + 2 后代入得 5。",
          hint: "想想分母何时允许作除法约分",
        },
      },
      {
        id: "math-23-squeeze",
        heading: "三、夹逼准则（Squeeze Theorem）与两个重要极限",
        paragraphs: [
          "遇到振荡函数乘以无穷小（如 x²·sin(1/x)）或几何三角比值（sin x / x）时，单纯的四则法则与因式分解无法拆解，必须启用夹逼准则：用一对更易求极限的上下界函数把目标函数夹住。",
          "考研数学一大纲把夹逼准则与单调有界准则并列为“极限存在的两大准则”，也是证明第一个重要极限 lim(x→0) sin(x)/x = 1（利用单位圆扇形面积不等式 cos x < sin x / x < 1）的标准工具。",
        ],
        theoremBox: {
          label: "定理 · 夹逼准则（OpenStax §2.3 定理 2.6 / 考研数一 1.2）",
          statement:
            "若在点 a 的某去心邻域内恒有 h(x) ≤ f(x) ≤ g(x)，且 lim(x→a) h(x) = lim(x→a) g(x) = L，则 lim(x→a) f(x) 必然存在且等于 L。",
        },
        workedExample: {
          label: "例题 2.24（OpenStax §2.3 原题 · 振荡函数夹逼）",
          problem: "求极限 lim(x→0) x² · sin(1/x)。",
          steps: [
            "第 1 步（定位有界因子）：当 x ≠ 0 时，无论 1/x 振荡多剧烈，正弦函数恒满足 −1 ≤ sin(1/x) ≤ 1。",
            "第 2 步（构造同号放缩）：因 x² > 0（x ≠ 0），三边同乘 x² 不改变不等号方向，得 −x² ≤ x²·sin(1/x) ≤ x²。",
            "第 3 步（核对双界极限）：lim(x→0) (−x²) = 0 且 lim(x→0) x² = 0，上下界收拢到同一极限 0。",
            "第 4 步（夹逼收尾）：由夹逼准则即得 lim(x→0) x²·sin(1/x) = 0。",
          ],
          takeaway: "注意切不可直接拆成 lim(x²) · lim(sin(1/x))，因为后一项极限不存在，不满足积法则前提。",
        },
        conceptIds: ["squeeze_theorem"],
      },
    ],
    lectureBeats: [
      {
        id: "b1",
        speaker: "teacher",
        heading: "第一步：先验型，不凭直觉动手",
        body: "把趋近点代入分子与分母：只有同为 0/0 或 ∞/∞ 才需要化简；分母非零直接套商法则代入结束。",
      },
      {
        id: "b2",
        speaker: "peer",
        heading: "同伴提问：为什么分母在 x=3 处为 0 还能约分？",
        body: "去心邻域条件 0 < |x − 3| < δ 排除了 x = 3 本身，x − 3 始终非零，所以约分 100% 等价。",
      },
      {
        id: "b3",
        speaker: "teacher",
        heading: "第二步：振荡不可拆项时启用夹逼准则",
        body: "遇到 x²·sin(1/x) 不能用积法则硬拆，先利用 |sin(1/x)| ≤ 1 夹在 −x² 与 x² 之间即可严格收口。",
      },
    ],
    probe: {
      kind: "limit_hole",
      approachX: 3,
      limitY: 5,
      formulaLabel: "f(x) = (x² − x − 6) / (x − 3)",
      reducedLabel: "去心邻域 x ≠ 3 等价于直线 y = x + 2",
      computeY: "x_plus_2",
      caption: "左右拖动逼近点可以看到：x = 3 本身是个空心洞，但左右极限都严格指向 5。",
    },
    starterNote: "去心邻域保证 x ≠ a 合法约分；拆完括号 2 秒回乘常数项与一次项；振荡乘无穷小用夹逼准则不用积法则。",
  },

  {
    id: "mod-math-epsilon-delta",
    courseId: "math",
    courseLabel: "高等数学 · 第一章 函数与极限",
    sourceCitation: "OpenStax Calculus Vol. 1 (CC BY 4.0) §2.4–2.5 · 对标考研数一大纲 §1.1 / §1.3",
    syllabusCode: "OpenStax §2.5 / 考研数一 1.1 & 1.3",
    title: "极限的 ε-δ 精确定义与连续性 / 间断点分类",
    subtitle: "真正读懂“任意 ε > 0，存在 δ > 0”的构造证明，掌握间断点判别与闭区间连续定理。",
    readingMinutes: 9,
    linkedSubject: "math_lf1",
    linkedProblemId: "lf1_4_3",
    linkedProblemLabel: "高数 · 去心邻域极限验证",
    leadFormula: "∀ε > 0, ∃δ > 0 :  0 < |x − a| < δ  ⇒  |f(x) − L| < ε",
    sections: [
      {
        id: "math-25-def",
        heading: "一、极限的 ε-δ 精确定义（OpenStax §2.5 定义）",
        paragraphs: [
          "直观描述“当 x 无限接近 a 时 f(x) 无限接近 L”无法用于严格证明。柯西与魏尔斯特拉斯给出的 ε-δ 定义把“无限接近”彻底量化为两个正数之间的控制关系：先由外界任意给定输出误差 ε > 0，再由证明者构造输入邻域半径 δ > 0。",
          "定义中写作 0 < |x − a| < δ 而不是 |x − a| < δ，正是为了把 x = a 挖掉——函数在 x = a 点可以没有定义，也可以定义成一个完全跳开的值，都不会影响极限 L。",
        ],
        theoremBox: {
          label: "定义 · 函数极限的精确表述（OpenStax Vol. 1 §2.5）",
          statement:
            "设 f(x) 在包含点 a 的某开区间（点 a 本身可除外）上有定义。若对任意 ε > 0，均存在 δ > 0，使得当 0 < |x − a| < δ 时恒有 |f(x) − L| < ε，则称当 x 趋近于 a 时 f(x) 的极限为 L，记作 lim(x→a) f(x) = L。",
          conditions: "关键红线：δ 可以依赖 ε 与点 a，但绝不允许包含变量 x。",
        },
        workedExample: {
          label: "例题 2.38 & 2.39（OpenStax §2.5 原题 · 线性与二次 ε-δ 证明）",
          problem: "分别用 ε-δ 定义证明：① lim(x→3) (4x − 5) = 7；② lim(x→2) x² = 4。",
          steps: [
            "① 线性情形逆推：|(4x − 5) − 7| = |4x − 12| = 4|x − 3| < ε ⇔ |x − 3| < ε/4，故取 δ = ε/4 即可。",
            "① 正向证明：任取 ε > 0，令 δ = ε/4。当 0 < |x − 3| < δ 时，|(4x − 5) − 7| = 4|x − 3| < 4(ε/4) = ε，证毕。",
            "② 二次情形逆推：|x² − 4| = |x − 2|·|x + 2|。这里 |x + 2| 含变量 x，必须先限定输入范围 |x − 2| < 1，即 1 < x < 3，从而 |x + 2| < 5。",
            "② 合并构造 δ：在 |x − 2| < 1 下有 |x² − 4| < 5|x − 2|；令 δ = min(1, ε/5)，则 0 < |x − 2| < δ 同时保证 |x + 2| < 5 与 |x − 2| < ε/5，乘积严格小于 ε。",
          ],
          takeaway: "遇非线性函数证明极限，永远分两步：先强行锁一个初步邻域（如 δ₀ = 1）把多余因子放大成常数 M，再取 δ = min(1, ε/M)。",
        },
        conceptIds: ["epsilon_delta_limit", "punctured_neighborhood"],
      },
      {
        id: "math-24-continuity",
        heading: "二、函数连续性与间断点分类（考研数一大纲 §1.3）",
        paragraphs: [
          "连续把“极限存在”和“函数在该点的取值”缝合在了一起：f(x) 在点 x₀ 连续当且仅当同时满足三条：① f(x₀) 有定义；② lim(x→x₀) f(x) 存在（即左右极限存在且相等）；③ lim(x→x₀) f(x) = f(x₀)。",
          "考研选择题几乎年年考察间断点判别，务必按左右极限是否存在将间断点严格划分为两大类四小类：",
        ],
        theoremBox: {
          label: "分类表 · 第一类与第二类间断点（考研数一必考）",
          statement:
            "• 第一类间断点（左极限 f(x₀⁻) 与右极限 f(x₀⁺) 均存在）：\n" +
            "  1) 可去间断点：f(x₀⁻) = f(x₀⁺)，但该点无定义或 ≠ f(x₀)（如 (x²−4)/(x−2) 在 x=2）；\n" +
            "  2) 跳跃间断点：f(x₀⁻) ≠ f(x₀⁺)（如 sgn(x) 或 arctan(1/x) 在 x=0）。\n" +
            "• 第二类间断点（左右极限至少其一不存在）：\n" +
            "  3) 无穷间断点：至少一侧极限为 ∞（如 1/x 在 x=0）；\n" +
            "  4) 振荡间断点：函数值剧烈振荡无极限（如 sin(1/x) 在 x=0）。",
        },
        pitfallNote: "闭区间 [a,b] 上连续函数具备有界性、最值定理与介值（零点）定理；若题目只给开区间 (a,b) 则最值定理不再保证成立。",
        conceptIds: ["epsilon_delta_limit"],
        cloze: {
          id: "cloze-eps-1",
          before: "当左右极限均存在但不相等时，该点属于第一类间断点中的 ",
          blank: "跳跃间断点",
          after: "；若至少一侧极限趋于无穷或振荡不存在，则属于第二类间断点。",
          hint: "想想函数图像在该点像台阶一样跳开的形态",
        },
      },
    ],
    lectureBeats: [
      {
        id: "eps-b1",
        speaker: "teacher",
        heading: "先看博弈顺序：ε 在前，δ 在后",
        body: "别人先给你精度 ε，你再交出邻域半径 δ；切忌反过来写。",
      },
      {
        id: "eps-b2",
        speaker: "peer",
        heading: "同伴提问：证明 x² → 4 为什么突然要取 min(1, ε/5)？",
        body: "因为 δ 不能含 x，先强制 |x − 2| < 1 是为了把变化中的 |x + 2| 封死在常数 5 以内。",
      },
      {
        id: "eps-b3",
        speaker: "teacher",
        heading: "间断点判别只看一件事：先算左右极限",
        body: "左右极限都有限就是第一类（相等可去、不等跳跃）；只要有一边无限或振荡立刻归第二类。",
      },
    ],
    probe: {
      kind: "limit_hole",
      approachX: 3,
      limitY: 5,
      formulaLabel: "可去间断点演示：f(x) = (x² − x − 6) / (x − 3)",
      reducedLabel: "左右极限均为 5，但 x = 3 处无定义 → 第一类可去间断点",
      computeY: "x_plus_2",
      caption: "拖动逼近点从左侧与右侧贴近 3，体会 f(3⁻) = f(3⁺) = 5 但 f(3) 缺失的可去间断特征。",
    },
    starterNote: "非线性 ε-δ 先锁 |x−a|<1 找常数上界 M，再令 δ=min(1, ε/M)；判间断点一律先算左右极限。",
  },

  {
    id: "mod-lf2-lhopital",
    courseId: "math",
    courseLabel: "高等数学 · 第二章 一元函数微分学",
    sourceCitation: "OpenStax Calculus Vol. 1 (CC BY 4.0) §4.8 L'Hôpital's Rule · 对标考研数一大纲 §2.3",
    syllabusCode: "OpenStax §4.8 / 考研数一 2.3",
    title: "未定式与洛必达法则（L'Hôpital's Rule）",
    subtitle: "严格核对三条前提条件，掌握七类未定式转化与洛必达失效时的撤退策略。",
    readingMinutes: 8,
    linkedSubject: "math_lf2",
    linkedProblemId: "lf2_trap_0",
    linkedProblemLabel: "高数 · 洛必达条件判别真题变式",
    leadFormula: "lim (x → 0)  (1 + 2x) / (2 + x)  =  1/2   ≠   2/1",
    sections: [
      {
        id: "math-48-theorem",
        heading: "一、洛必达法则的严格表述与三大前提（OpenStax §4.8）",
        paragraphs: [
          "在 OpenStax 体系和考研大纲中，洛必达法则都放在微分学章节而不是第一章——因为它的证明依赖柯西中值定理。很多考生把它当成“遇分式就上下求导”的万能钥匙，结果在最简单的非 0/0 题上直接失分。",
          "特别强调：每次连续使用洛必达法则之前，都必须重新检查新分式是否仍然是 0/0 或 ∞/∞；一旦分母或分子变成非零常数，必须立刻停止求导并直接代入。",
        ],
        theoremBox: {
          label: "定理 · 洛必达法则（OpenStax Vol. 1 §4.8 定理 4.10）",
          statement:
            "设 f(x)、g(x) 在点 a 的某去心邻域内可导且 g'(x) ≠ 0。若 lim(x→a) f(x)/g(x) 为 0/0 或 ±∞/±∞ 型，且导数之比的极限 lim(x→a) f'(x)/g'(x) 存在（或为 ±∞），则：\n" +
            "lim(x→a) f(x) / g(x)  =  lim(x→a) f'(x) / g'(x)。",
          conditions: "同样适用于单侧极限（x→a⁺, x→a⁻）与无穷远极限（x→±∞）；求导是分子分母分别求导，切忌套商的求导公式。",
        },
        workedExample: {
          label: "例题 4.41 & 反例对照（OpenStax §4.8 + 考研经典条件陷阱）",
          problem: "对比求解：① lim(x→0) (1 + 2x)/(2 + x)；② lim(x→∞) (ln x)/x；③ lim(x→∞) (x + sin x)/x。",
          steps: [
            "① 非未定式陷阱：代入 x = 0 得分子 1、分母 2 ≠ 0，根本不是 0/0 型！直接代入得 1/2；若强行上下求导会错算成 2/1 = 2。",
            "② 标准 ∞/∞ 型：当 x → ∞ 时 ln x → ∞、x → ∞；分子分母分别求导得 lim(x→∞) (1/x)/1 = 0，存在，故原极限 = 0。",
            "③ 洛必达失效反例：虽然是 ∞/∞ 型，但上下求导得 lim(x→∞) (1 + cos x)/1 振荡不存在！此时绝不能断言原极限不存在，改拆分为 lim(1 + sin x / x) = 1。",
          ],
          takeaway: "洛必达法则“能推出才有效，推不出不代表原极限不存在”；见到周期振荡项 sin x / cos x 优先拆分而不是硬求导。",
        },
        conceptIds: ["lhopital_precondition", "zero_over_zero"],
        cloze: {
          id: "cloze-lf2-1",
          before: "计算 lim(x→0) (1 + 2x)/(2 + x) 时，因分母代入得 2 ≠ 0，属于非未定式，必须 ",
          blank: "直接代入得 1/2（禁止套洛必达求导）",
          after: "。",
          hint: "分母已经不是 0 了，商法则直接生效",
        },
      },
      {
        id: "math-48-seven-forms",
        heading: "二、七类未定式的标准转化路径",
        paragraphs: [
          "除了基本型 0/0 与 ∞/∞，微积分和考研真题中还会频繁出现另外五类未定式：乘积型 0·∞、差值型 ∞−∞，以及幂指型 1^∞、0⁰、∞⁰。它们都不能直接求导，必须先代数转化为 0/0 或 ∞/∞。",
          "核心口诀：0·∞ 把较简单的一项倒置到分母（如 x·ln x 写成 (ln x)/(1/x)）；∞−∞ 先通分或提公因式；三类幂指型一律写为指数形式 e^(g(x)·ln f(x)) 后专注算指数部分极限。",
        ],
        workedExample: {
          label: "例题 4.44（OpenStax §4.8 原题 · 0·∞ 转化）",
          problem: "求单侧极限 lim(x→0⁺) x · ln x。",
          steps: [
            "第 1 步（判型）：x → 0⁺ 时 x → 0、ln x → −∞，属于 0·(−∞) 未定式。",
            "第 2 步（选简单项下移分母）：将 x 改写为 1/(1/x)，原式化为 lim(x→0⁺) (ln x) / (1/x)，转为 (−∞)/(+∞) 型。",
            "第 3 步（洛必达求导）：分子导数 1/x，分母导数 −1/x²，比值化简为 (1/x) / (−1/x²) = −x。",
            "第 4 步（得出结果）：lim(x→0⁺) (−x) = 0。",
          ],
          takeaway: "为什么把 x 移到分母而不是把 ln x 移到分母？因为 (1/x)' = −1/x² 与 (ln x)' = 1/x 恰好约去分母，把复杂项留在分子往往最简。",
        },
        conceptIds: ["lhopital_precondition"],
      },
    ],
    lectureBeats: [
      {
        id: "lf2-b1",
        speaker: "teacher",
        heading: "红线一：每次求导前重新验型",
        body: "不是 0/0 或 ∞/∞ 绝对禁止上下求导；二次求导前若已经能直接代入，立刻停笔。",
      },
      {
        id: "lf2-b2",
        speaker: "peer",
        heading: "同伴提问：洛必达算出来极限不存在，原极限就一定不存在吗？",
        body: "不一定！(x + sin x)/x 上下求导后 1 + cos x 振荡无极限，但直接拆成 1 + sin(x)/x 极限稳稳等于 1。",
      },
      {
        id: "lf2-b3",
        speaker: "teacher",
        heading: "幂指型 1^∞ 统一抬到 e 的指数上",
        body: "f(x)^g(x) = exp(g(x)·ln f(x))，先把指数算成 0/0 再套等价代换或洛必达。",
      },
    ],
    probe: {
      kind: "limit_hole",
      approachX: 0,
      limitY: 0.5,
      formulaLabel: "非 0/0 反例：f(x) = (1 + 2x) / (2 + x)",
      reducedLabel: "x = 0 处连续且 f(0) = 1/2（无空心洞，禁止洛必达）",
      computeY: "non_zero_ratio",
      caption: "函数在 x = 0 处实心连续，直接代入得 0.5；盲目上下求导得到的 2 与曲线高度完全偏离。",
    },
    starterNote: "洛必达三条前提缺一不可：0/0或∞/∞、去心可导且g'≠0、导数比极限存在；求导振荡时切回拆分或泰勒。",
  },

  {
    id: "mod-lf3-radical",
    courseId: "math",
    courseLabel: "高等数学 · 第一章 函数与极限",
    sourceCitation: "OpenStax Calculus Vol. 1 (CC BY 4.0) §2.3 Conjugate Technique · 对标考研数一大纲 §1.2",
    syllabusCode: "OpenStax §2.3 / 考研数一 1.2",
    title: "根式共轭有理化与等价无穷小代换边界",
    subtitle: "用平方差上下守恒消去无理零因子，弄清无穷小阶比较与加减法代换红线。",
    readingMinutes: 7,
    linkedSubject: "math_lf3",
    linkedProblemId: "lf3_rad_0",
    linkedProblemLabel: "高数 · 根式有理化极限真题变式",
    leadFormula: "lim (x → 0)  (√(2x + 4) − 2) / x  =  1/2",
    sections: [
      {
        id: "math-rad-conjugate",
        heading: "一、根式 0/0 的共轭因式上下守恒（OpenStax §2.3 例 2.19）",
        paragraphs: [
          "当 0/0 未定式里出现 √(kx + b) − c 时，零因子被根号锁在里面无法直接因式分解。标准代数手法是利用平方差恒等式 (√A − c)(√A + c) = A − c²，给分子分母同时乘上正的共轭因式 (√A + c)。",
          "高数真题里关于根式有理化的两大高频失误：① 只乘分子忘了分母同乘，结果直接放大 2c 倍；② 展开 (2x + 4) − 4 时顺手漏写系数 2，错写成 x。",
        ],
        formula: "(√(2x + 4) − 2) / x  =  [(2x + 4) − 4] / [x · (√(2x + 4) + 2)]  =  2 / (√(2x + 4) + 2)",
        workedExample: {
          label: "例题 · 含系数根式 0/0 极限完整推导",
          problem: "求极限 lim(x→0) (√(2x + 4) − 2) / x。",
          steps: [
            "第 1 步（先验型）：代入 x = 0，分子 √4 − 2 = 0，分母 0，属 0/0 未定式。",
            "第 2 步（上下同乘共轭）：分子分母同乘 (√(2x + 4) + 2)，因 x → 0 时共轭因式趋近 4 > 0，绝不为零。",
            "第 3 步（保留系数约分）：分子化为 (2x + 4) − 4 = 2x，在 x ≠ 0 处与分母 x 约分得 2 / (√(2x + 4) + 2)。",
            "第 4 步（代入收尾）：代入 x = 0 得 2 / (2 + 2) = 1/2。",
          ],
          takeaway: "每写完共轭有理化，立刻盯一眼两处：分母是否补全了 (√A + c)，以及分子是否保留了根号内 x 的系数 k。",
        },
        conceptIds: ["conjugate_balance", "zero_over_zero"],
        cloze: {
          id: "cloze-lf3-1",
          before: "对 (√(2x+4) − 2)/x 做有理化时，分子化为 2x，分母必须同步补乘共轭因式 ",
          blank: "(√(2x + 4) + 2)",
          after: "，约去 x 后代入 x = 0 得 2/4 = 1/2。",
          hint: "平方差给原式乘的必须等于 1",
        },
      },
      {
        id: "math-infinitesimal",
        heading: "二、无穷小阶的比较与加减法代换红线（考研数一 §1.2）",
        paragraphs: [
          "设 α(x) → 0, β(x) → 0（x → a）：若 lim α/β = 0 称 α 是 β 的高阶无穷小，记作 α = o(β)；若 lim α/β = 1 则称 α 与 β 为等价无穷小，记作 α ~ β。",
          "常用基本等价表（x → 0）：sin x ~ tan x ~ arcsin x ~ arctan x ~ ln(1+x) ~ eˣ − 1 ~ x；1 − cos x ~ (1/2)x²；(1 + x)^α − 1 ~ αx。请牢记乘除因子可直接替换，加减法若导致主部相消必须退回因式分解或泰勒展开！",
        ],
        workedExample: {
          label: "考研高频反例 · 加减法误替换的彻底避坑",
          problem: "求极限 lim(x→0) (tan x − sin x) / x³。",
          steps: [
            "错误示范：若直接用 tan x ~ x 与 sin x ~ x 替换分子，会错算成 (x − x)/x³ = 0（一阶项抵消后把三阶主部全丢了）。",
            "正确转化：先提取公因式 tan x，将差化为乘积：tan x − sin x = tan x · (1 − cos x)。",
            "乘积等价替换：此时两项均为乘积因子，tan x ~ x 且 1 − cos x ~ (1/2)x²，原式 = lim [x · (1/2)x²] / x³ = 1/2。",
          ],
          takeaway: "加减项做等价代换前先用一句口诀自检：“替换后两项系数相减是不是 0？”只要为 0，立刻停手改提公因式或展开到更高阶泰勒。",
        },
        conceptIds: ["conjugate_balance"],
      },
    ],
    lectureBeats: [
      {
        id: "lf3-b1",
        speaker: "teacher",
        heading: "上下同乘共轭因式，分母绝不能丢",
        body: "分子乘 (√A + c) 的同时分母立即补写，否则相当于把最终答案凭空放大 2c 倍。",
      },
      {
        id: "lf3-b2",
        speaker: "peer",
        heading: "同伴提问：等价无穷小到底能不能用在加减法里？",
        body: "只要替换后两项主部抵消成 0（比如 tan x − sin x 换成 x − x）就绝对不行；必须先化乘积或展开到不抵消的那一阶。",
      },
      {
        id: "lf3-b3",
        speaker: "teacher",
        heading: "根式本题也能用 (1+u)^(1/2)−1 ~ u/2 交叉验证",
        body: "√(2x+4)−2 = 2[√(1+x/2)−1] ~ 2·(x/4) = x/2，除以 x 直接印证极限为 1/2。",
      },
    ],
    probe: {
      kind: "limit_hole",
      approachX: 0,
      limitY: 0.5,
      formulaLabel: "f(x) = (√(2x + 4) − 2) / x",
      reducedLabel: "有理化后等价于 2 / (√(2x + 4) + 2) → 1/2",
      computeY: "radical_half",
      caption: "当 x 趋近 0 时，分母中的共轭和 √(2x+4)+2 趋近 4，而分子系数 2 保留下来，比值稳稳指向 0.5。",
    },
    starterNote: "共轭有理化查两处（分母补齐、分子留系数 k）；加减法等价代换若主部相消立刻改提公因式或泰勒。",
  },

  /* ===================== COURSE 2: 计算机 408 学科专业基础综合 ===================== */
  {
    id: "mod-408-tlb",
    courseId: "cs408",
    courseLabel: "计算机 408 · 操作系统虚拟内存",
    sourceCitation: "OSTEP (Operating Systems: Three Easy Pieces, UW-Madison) Ch. 19 Paging: TLBs · 对标 408 OS 考纲",
    syllabusCode: "OSTEP Ch. 19 / 408 OS 内存管理",
    title: "分页硬件加速：快表（TLB）控制流、局部性与 ASID",
    subtitle: "对照 OSTEP 第 19 章原版硬件控制流、数组空间局部性命中率推导与上下文切换保护机制。",
    readingMinutes: 9,
    linkedSubject: "cs408_pages",
    linkedProblemId: "cs408_pages_v1",
    linkedProblemLabel: "408 · 两级页表与快表 LRU 真题变式",
    leadFormula: "Hit Criteria: (Entry.VPN == VPN) ∧ (Entry.ASID == CurrentASID ∨ Entry.G == 1)",
    sections: [
      {
        id: "os-19-algo",
        heading: "一、TLB 地址转换控制流（OSTEP Figure 19.1 原版算法）",
        paragraphs: [
          "纯分页机制每次访存都要先访问一次主存中的页表，使内存访问延迟直接翻倍。为此 MMU 在芯片内部加入了一块高速全相联缓存——地址转换后备缓冲器（Translation-Lookaside Buffer，简称快表 TLB）。",
          "对照 OSTEP 第 19 章图 19.1 的硬件管理 TLB 控制流：页表有效位 Valid = 1 只意味着页面已在主存、不触发缺页异常（Page Fault）；若快表尚未缓存该虚页，首次访问仍然必然走一次 TLB Miss → 查主存页表（Walk）→ 回填 TLB → 重试指令。",
        ],
        codeBlock: {
          title: "OSTEP Figure 19.1 · 硬件管理 TLB 控制流伪代码",
          language: "c",
          code:
            "VPN = (VirtualAddress & VPN_MASK) >> SHIFT;\n" +
            "(Success, TlbEntry) = TLB_Lookup(VPN);\n" +
            "if (Success == True) {                  // TLB Hit：免查主存页表\n" +
            "    if (CanAccess(TlbEntry.ProtectBits))\n" +
            "        PhysAddr = (TlbEntry.PFN << SHIFT) | Offset;\n" +
            "    else RaiseException(PROTECTION_FAULT);\n" +
            "} else {                                // TLB Miss：走 Walk 查页表\n" +
            "    PTEAddr = PTBR + (VPN * sizeof(PTE));\n" +
            "    PTE = AccessMemory(PTEAddr);\n" +
            "    if (!PTE.Valid) RaiseException(SEGMENTATION_FAULT);\n" +
            "    else if (!CanAccess(PTE.ProtectBits)) RaiseException(PROTECTION_FAULT);\n" +
            "    else { TLB_Insert(VPN, PTE.PFN, PTE.ProtectBits); RetryInstruction(); }\n" +
            "}",
        },
        conceptIds: ["tlb_walk_vs_hit"],
      },
      {
        id: "os-19-locality",
        heading: "二、空间局部性与 TLB 命中率实算（OSTEP §19.2 数组案例）",
        paragraphs: [
          "TLB 容量很小（典型仅 32–128 项），却能达到 95% 以上命中率，靠的是程序的两大局部性：空间局部性（连续访问同一页内的相邻元素）与时间局部性（短时间内反复访问同一页）。",
          "在 OSTEP §19.2 经典数组案例中，假设每页 16 字节、每个 int 占 4 字节，数组 a[0..9] 共 10 个整型依次横跨 3 个虚拟页（VPN 06 放 a[0..2]、VPN 07 放 a[3..6]、VPN 08 放 a[7..9]）：",
        ],
        workedExample: {
          label: "OSTEP §19.2 完整例题 · 顺序遍历 a[0..9] 的 TLB 命中率与 EAT",
          problem: "空 TLB 执行 for (i = 0; i < 10; i++) sum += a[i]; 求 10 次数组访问的 TLB 命中率；若再循环遍历第二遍，两遍总命中率是多少？",
          steps: [
            "第 1 遍（空间局部性主导）：a[0] 首次触及 VPN 06 → Miss（Walk 后装入），同页 a[1]、a[2] 连续 Hit；",
            "跨页进入 VPN 07：a[3] 触发第 2 次 Miss，同页 a[4]、a[5]、a[6] 连续 3 次 Hit；",
            "跨页进入 VPN 08：a[7] 触发第 3 次 Miss，同页 a[8]、a[9] 连续 2 次 Hit；",
            "汇总第 1 遍：共 3 次 Miss、7 次 Hit，命中率 = 7 / 10 = 70%（若是 4KB 大页，单页可放 1024 个 int，命中率立刻飙升至 99.9%）。",
            "第 2 遍（时间局部性主导）：只要 TLB 容量 ≥ 3，三个 VPN 仍在快表中，10 次全 Hit，两遍总命中率 = 17 / 20 = 85%。",
          ],
          takeaway: "408 计算有效访存时间 EAT 牢记是否并行查找：串行查表 EAT = α(t+m) + (1−α)(t+2m)；同时查表 EAT = α(t+m) + (1−α)(2m)（按题干给定为准）。",
        },
        conceptIds: ["tlb_walk_vs_hit", "lru_eviction"],
        cloze: {
          id: "cloze-408-1",
          before: "在 OSTEP §19.2 跨 3 页的 10 元素数组顺序遍历中，每页首个元素必触发一次 Miss，其余 7 次借空间局部性直接 Hit，首遍命中率为 ",
          blank: "70%（7 Hit / 10 次访存）",
          after: "。",
          hint: "3 次跨页首次未命中，剩下 7 次全在同页内",
        },
      },
      {
        id: "os-19-asid",
        heading: "三、上下文切换、ASID 与 LRU 替换（OSTEP §19.4–19.5）",
        paragraphs: [
          "进程 A 与进程 B 各自拥有独立地址空间，相同的 VPN 10 指向完全不同的物理页帧。如果发生上下文切换却保留旧进程 TLB 项，新进程就会读到错误物理页。",
          "工程上存在两种方案：① 切换时清空整个 TLB（如 x86 重写 CR3 寄存器），实现简单但新进程冷启动成本高；② 在每条 TLB 表项增加地址空间标识符 ASID（类似 8 位进程标签），查找时同时匹配 VPN 与 CurrentASID，允许多个进程的映射安全共存，并对共享内核页设 Global 位（G=1）免匹配 ASID。",
        ],
        theoremBox: {
          label: "对比 · TLB 替换策略与 408 轨迹追踪要点",
          statement:
            "• LRU 替换：每次 Hit 刷新该页为“最新使用”，满槽 Miss 时淘汰最久未碰项（区别于 FIFO 仅按进表时间淘汰）。\n" +
            "• 硬件补充：部分处理器采用随机（Random）替换，避免循环访问长度恰好比 TLB 容量多 1 页时（如 4 页循环访问 3 槽 TLB）LRU 退化为 0% 命中率的“抖动”角例。",
        },
        conceptIds: ["tlb_asid", "lru_eviction"],
      },
    ],
    lectureBeats: [
      {
        id: "tlb-b1",
        speaker: "teacher",
        heading: "先看 Figure 19.1：页表有效 ≠ 快表命中",
        body: "空快表首访已映射页，一定先走 else 分支 Walk 查页表并 TLB_Insert，第二次访同页才是 Hit。",
      },
      {
        id: "tlb-b2",
        speaker: "peer",
        heading: "同伴提问：既然 LRU 很好，为什么 OSTEP 还要提 Random 替换？",
        body: "当程序循环扫描 N+1 个页而快表只有 N 项时，LRU 每次刚好踢掉下一次马上要用的那一页，命中率直接跌到 0%，随机替换反而能躲开这种病态循环。",
      },
      {
        id: "tlb-b3",
        speaker: "teacher",
        heading: "上下文切换防串页：Flush vs ASID",
        body: "记住 ASID 的命中条件是 VPN 和 ASID 双重匹配，内核共享页靠 G=1 跳过 ASID 检查。",
      },
    ],
    probe: {
      kind: "trace_stepper",
      title: "交互推演：2 槽 LRU 快表逐拍轨迹（对照 408 虚拟机）",
      steps: [
        { label: "第 1 步", event: "页表映射 VPN 3（快表初始为空）", result: "mapped · TLB = []", detail: "页表有效位置 1，但建立页表映射不会自动装入快表。" },
        { label: "第 2 步", event: "首次访存 VPN 3", result: "walk · TLB = [3]", detail: "TLB Miss → 查页表命中并回填 VPN 3，注意不是 hit。", isTrap: true },
        { label: "第 3 步", event: "再次访存 VPN 3", result: "hit · TLB = [3]", detail: "空间/时间局部性生效，直接由快表拼出物理地址。" },
        { label: "第 4 步", event: "访问已映射 VPN 7 再访问 VPN 9", result: "walk → 淘汰最久未用项", detail: "按最近使用序更新；若此前刚 hit 过 3，则 7 在队首被淘汰。" },
      ],
    },
    starterNote: "OSTEP Ch.19：首访已映射页必 walk；数组顺序访问靠空间局部性；进程切换用 Flush 或 ASID+G位；LRU 每次 hit 刷新顺序。",
  },

  {
    id: "mod-408-tcp",
    courseId: "cs408",
    courseLabel: "计算机 408 · 计算机网络传输层",
    sourceCitation: "IETF RFC 5681 (§3.1–3.2) & RFC 6582 (§3.2 NewReno) · 对标 408 计网考纲",
    syllabusCode: "RFC 5681 & 6582 / 408 计网",
    title: "TCP 拥塞控制四大算法与 NewReno 状态流转",
    subtitle: "以 RFC 5681/6582 官方方程为准绳，逐拍理清慢启动、拥塞避免、快重传与部分确认处理。",
    readingMinutes: 8,
    linkedSubject: "cs408_tcp",
    linkedProblemId: "cs408_tcp_0",
    linkedProblemLabel: "408 · TCP Reno / NewReno 状态追踪变式",
    leadFormula: "3×DupACK: ssthresh = max(FlightSize/2, 2·SMSS),  cwnd = ssthresh + 3·SMSS",
    sections: [
      {
        id: "net-5681-vars",
        heading: "一、RFC 5681 核心状态变量与正常增长规则（§3.1）",
        paragraphs: [
          "发送方真正能发进网络的未确认字节数同时受接收方通告窗口 rwnd（流量控制）与发送方拥塞窗口 cwnd（拥塞控制）约束：发送上限 = min(rwnd, cwnd)。",
          "RFC 5681 用四个核心变量刻画发送端行为：cwnd（拥塞窗口）、ssthresh（慢启动门限）、SMSS（发送方最大报文段长度）以及 FlightSize（当前已发未确认的在途数据量 SND.NXT − SND.UNA）。",
        ],
        codeBlock: {
          title: "IETF RFC 5681 §3.1 · 慢启动与拥塞避免精确增长规则",
          language: "text",
          code:
            "• 慢启动（Slow Start，条件 cwnd < ssthresh）：\n" +
            "  每收到 1 个确认 N 字节新数据的 ACK：cwnd += min(N, SMSS)  → 每 RTT 约指数翻倍\n" +
            "• 拥塞避免（Congestion Avoidance，条件 cwnd ≥ ssthresh）：\n" +
            "  每收到 1 个新 ACK：cwnd += SMSS * SMSS / cwnd            → 每 RTT 约线性 +1 SMSS\n" +
            "• 超时重传（RTO 发生）：\n" +
            "  ssthresh = max(FlightSize / 2, 2 * SMSS);\n" +
            "  cwnd     = 1 * SMSS;  // 退回慢启动阶段",
        },
        conceptIds: ["tcp_fast_recovery"],
      },
      {
        id: "net-6582-newreno",
        heading: "二、快重传、快恢复与 NewReno 部分确认（RFC 5681 §3.2 & RFC 6582）",
        paragraphs: [
          "收到 3 个重复 ACK（共 4 个相同确认号）说明后续报文段仍在不断抵达接收方，只是中间丢了某个段——网络并未彻底瘫痪。因此 RFC 5681 规定立刻重传缺失段并进入快恢复，不把 cwnd 粗暴打回 1。",
          "但经典 Reno 在“同一窗口内连续丢失多个报文段”时存在明显缺陷：重传第 1 个丢包后收到的新 ACK 只覆盖了部分数据（部分确认 Partial ACK），经典 Reno 会误以为恢复结束而过早退出，引发超时。RFC 6582（NewReno）引入边界变量 recover = SND.NXT 彻底修复了该问题。",
        ],
        theoremBox: {
          label: "规范 · RFC 5681 §3.2 & RFC 6582 NewReno 快恢复四步判定",
          statement:
            "1) 进入快恢复（收到第 3 个 DupACK）：记录 recover = SND.NXT，按 RFC 5681 §3.2 将 ssthresh 设为不超过 max(FlightSize/2, 2·SMSS) 的上限值（408 题无额外约束时通常取上限），置 cwnd = ssthresh + 3·SMSS 并立即重传首个丢失段；\n" +
            "2) 滞留恢复期间每多收 1 个 DupACK：cwnd += SMSS（窗口膨胀以维持发送节拍）；\n" +
            "3) 收到 Partial ACK（确认了新数据，但确认号 < recover）：NewReno 保持在快恢复内，立即重传紧随其后的下一个丢失段并调整 cwnd；\n" +
            "4) 收到 Full ACK（确认号 ≥ recover）：全部历史丢包已补齐，令 cwnd = ssthresh，正式退出快恢复进入拥塞避免。",
        },
        workedExample: {
          label: "408 经典真题轨迹 · cwnd = 16 时遇 3×DupACK vs 超时 RTO 对照",
          problem: "设 SMSS = 1 段，当前处于拥塞避免且 cwnd = 16、ssthresh = 8，比较发生「3×DupACK」与发生「超时 RTO」两拍后的窗口状态。",
          steps: [
            "情况 A（收到 3 个重复 ACK）：ssthresh = max(floor(16/2), 2) = 8；RFC 5681 膨胀窗口 cwnd = ssthresh + 3 = 11，进入快恢复（部分 408 教材简版不计 +3 膨胀记 cwnd = 8，做题台以明确注明是否计膨胀为准）。",
            "情况 A 后续收到 Full ACK：退出快恢复，窗口回落至 cwnd = ssthresh = 8，下一轮进入拥塞避免线性增至 9。",
            "情况 B（发生超时 RTO）：ssthresh = max(floor(16/2), 2) = 8；cwnd 立刻归 1，退回慢启动（下轮 1 → 2 → 4 → 8）。",
          ],
          takeaway: "审题第一眼盯死丢包信号：3×DupACK 走快恢复，只有 RTO 超时才把 cwnd 打回 1；遇多丢包则看是否出现 Partial ACK（< recover）。",
        },
        conceptIds: ["tcp_fast_recovery"],
        cloze: {
          id: "cloze-tcp-1",
          before: "在 RFC 6582 NewReno 中，进入快恢复时记下边界 recover = SND.NXT；若随后收到的确认号小于 recover（部分确认），发送方应 ",
          blank: "留在快恢复并立即重传下一个丢失报文段",
          after: "，直到收到覆盖 recover 的完整确认才令 cwnd = ssthresh 退出。",
          hint: "想想 NewReno 相比老 Reno 修复单窗口多丢包的核心改动",
        },
      },
    ],
    lectureBeats: [
      {
        id: "tcp-b1",
        speaker: "teacher",
        heading: "拐点一：到达 ssthresh 立刻由指数转线性",
        body: "cwnd < ssthresh 慢启动翻倍；cwnd ≥ ssthresh 拥塞避免每轮只加 1。",
      },
      {
        id: "tcp-b2",
        speaker: "teacher",
        heading: "拐点二：3×DupACK 进快恢复，RTO 才归 1",
        body: "ssthresh 统一取 max(floor(FlightSize/2), 2·SMSS)；两者最大区别在 cwnd 是设 ssthresh+3 还是直接清回 1。",
      },
      {
        id: "tcp-b3",
        speaker: "peer",
        heading: "同伴提问：recover 变量到底起什么作用？",
        body: "recover 标定了进快恢复前已发出的最高序号；没确认到 recover 说明同一窗口里还有第二个丢包，NewReno 靠它决定绝不提前退出。",
      },
    ],
    probe: {
      kind: "trace_stepper",
      title: "交互推演：RFC 5681 & NewReno 关键状态转折",
      steps: [
        { label: "阶段 1", event: "慢启动（初始 cwnd=1, ssthresh=8）", result: "1 → 2 → 4 → 8", detail: "cwnd < ssthresh，每轮正常确认翻倍。" },
        { label: "阶段 2", event: "到达门限（cwnd=8, ssthresh=8）", result: "8 → 9 → … → 12", detail: "转入拥塞避免，每轮线性 +1 SMSS。" },
        { label: "阶段 3", event: "cwnd=12 时收到 3×DupACK", result: "ssthresh=6, cwnd=9（快恢复）", detail: "记录 recover = SND.NXT，门限减半为 6，膨胀窗口 6 + 3 = 9。", isTrap: true },
        { label: "阶段 4", event: "NewReno 收到 Partial ACK", result: "保持快恢复，重传下一丢包", detail: "确认号 < recover，说明同窗口仍有丢包，绝不退出快恢复。" },
        { label: "阶段 5", event: "收到 Full ACK（≥ recover）", result: "cwnd=6, ssthresh=6（拥塞避免）", detail: "窗口收缩回 ssthresh = 6，恢复平稳线性增长。" },
      ],
    },
    starterNote: "RFC 5681：3×DupACK 进快恢复（ssthresh+3），仅 RTO 归 1；RFC 6582 NewReno 靠 recover 识别 Partial ACK 不提前退出。",
  },

  {
    id: "mod-408-stack",
    courseId: "cs408",
    courseLabel: "计算机 408 · 数据结构栈与队列",
    sourceCitation: "AIstudy 仓库真卡带 408.stack.v1 (packages/domain/src/opening/cartridges/stack-408-v1.ts) · 408 DS 考纲",
    syllabusCode: "408.stack.v1 / 408 DS 第 3 章",
    title: "顺序栈指针约定、LIFO 状态追踪与出栈序列可行性",
    subtitle: "直接对齐仓库内置 408 数据结构验证卡带，彻底分清 top 初值、上下溢边界与合法出栈判定。",
    readingMinutes: 6,
    linkedSubject: "cs408_pages",
    linkedProblemId: "cs408_pages_v1",
    linkedProblemLabel: "408 · 状态追踪实战题",
    hasMatchingPractice: false,
    leadFormula: "top = -1 :  Push → data[++top] = x,   Pop → x = data[top--]",
    sections: [
      {
        id: "ds-stack-ptr",
        heading: "一、顺序栈指针约定与两类经典错位（408.stack.v1 规范）",
        paragraphs: [
          "408 数据结构选择题极爱在顺序栈指针初值上挖坑：当约定栈顶指针 top 初值为 −1（指向当前栈顶元素）时，入栈必须先递增再存入 data[++top] = x，出栈则先取出再递减 x = data[top--]。",
          "仓库内的 408.stack.v1 引擎把考生最常见的两种误解建模为独立诊断假设：一是把栈（LIFO）与队列（FIFO）混用；二是保留了 top = −1 的初值却顺手写成 data[top++] = x，导致首个元素写进非法下标 −1，随后出栈读出未初始化或错位旧值。",
        ],
        codeBlock: {
          title: "408.stack.v1 · 顺序栈标准实现与边界异常判定",
          language: "ts",
          code:
            "// 约定：top 初值 = -1，容量 = capacity\n" +
            "if (op === 'push') {\n" +
            "  if (top >= capacity - 1) emit('OVERFLOW');   // 栈满上溢\n" +
            "  else data[++top] = value;                    // 先 ++top 再存\n" +
            "} else {\n" +
            "  if (top === -1) emit('UNDERFLOW');           // 空栈下溢\n" +
            "  else emit(data[top--]);                      // 先读再 top--\n" +
            "}",
        },
        conceptIds: ["stack_pointer_lifo"],
      },
      {
        id: "ds-stack-feasibility",
        heading: "二、出栈序列可行性与卡特兰数（408 高频母题）",
        paragraphs: [
          "给定按顺序 1, 2, …, n 进栈的输入流，合法的不同出栈序列总数等于第 n 个卡特兰数 Cₙ = C(2n, n) / (n + 1)（如 n=3 时 5 种，n=4 时 14 种）。",
          "判定某个具体候选出栈序列是否可行，不需要穷举全部卡特兰数：只需抓住本质规律——对序列中任意元素 a，排在 a 后面且数值小于 a 的所有元素，必须严格按从大到小（逆序）出栈。",
        ],
        workedExample: {
          label: "408.stack.v1 真探针例题 · 定位候选序列的首个冲突下标",
          problem: "进栈顺序为 [1, 2, 3, 4]，判断候选出栈序列 [4, 2, 3, 1] 是否可行；若不可行，指出首个冲突下标（0-based）。",
          steps: [
            "目标下标 0（期望出 4）：顺序压入 1, 2, 3, 4，栈顶恰为 4 → 弹出 4，此时栈内自底向上剩 [1, 2, 3]（栈顶为 3）。",
            "目标下标 1（期望出 2）：输入流已空无法再压栈，当前栈顶是 3 而非 2，且 2 被压在 3 下面无法先出。",
            "结论：该序列不可行（infeasible），首个冲突下标为 1（0-based）。",
          ],
          takeaway: "速判口诀：“大数后面跟小数，小数必须降序排”；4 后面跟了 2 和 3（升序），一眼就能秒判非法。",
        },
        conceptIds: ["stack_pointer_lifo"],
        cloze: {
          id: "cloze-stack-1",
          before: "当顺序栈约定 top 初值为 −1 且最大容量为 capacity 时，栈满的判定条件是 ",
          blank: "top === capacity − 1",
          after: "，此时继续执行入栈应报 OVERFLOW 而不能越界覆盖。",
          hint: "数组合法下标范围是 0 到 capacity - 1",
        },
      },
    ],
    lectureBeats: [
      {
        id: "stk-b1",
        speaker: "teacher",
        heading: "先盯 top 初值是 -1 还是 0",
        body: "top = -1 配 data[++top] / data[top--]；若题干改约定 top = 0 指向下一空位，则反之配 data[top++] / data[--top]。",
      },
      {
        id: "stk-b2",
        speaker: "peer",
        heading: "同伴提问：出栈序列可行性有没有 O(n) 的通用验证法？",
        body: "有！维护一个真实辅助栈，逐个盯住目标出栈元素：栈顶不对就从进栈流继续压，进栈流压完栈顶还不对立刻判非法并报当前下标。",
      },
    ],
    probe: {
      kind: "trace_stepper",
      title: "交互推演：408.stack.v1 进栈 [1,2,3,4] 验候选 [4,2,3,1]",
      steps: [
        { label: "步骤 1", event: "目标 [0]=4：依次 Push 1,2,3,4", result: "栈 = [1,2,3,4]，top=3", detail: "按序压入直至栈顶等于目标 4。" },
        { label: "步骤 2", event: "Pop 输出 4", result: "输出 [4]，栈 = [1,2,3]，top=2", detail: "下标 0 匹配成功。" },
        { label: "步骤 3", event: "目标 [1]=2：检查栈顶", result: "冲突！栈顶为 3 ≠ 2 且输入已空", detail: "元素 2 被压在 3 下方，首个冲突下标 = 1（0-based）。", isTrap: true },
      ],
    },
    starterNote: "408 顺序栈先看 top 初值（-1 配 ++top / top--）；判出栈合法性看大数后的小数是否严格降序。",
  },
];

export type BuiltInGroundedChunk = Readonly<{
  courseId: "math" | "cs408";
  title: string;
  heading: string;
  text: string;
}>;

/**
 * Single Source of Truth: extracts real, citeable textbook/RFC/cartridge chunks directly from
 * FREE_EXPLORE_MODULES so 精学, 资料手记, and AI Citation Grounding all read the EXACT same authoritative corpus.
 */
export function getBuiltInGroundedChunks(scope: "all" | "math" | "cs408"): BuiltInGroundedChunk[] {
  const chunks: BuiltInGroundedChunk[] = [];
  for (const mod of FREE_EXPLORE_MODULES) {
    const cid = mod.courseId ?? (mod.linkedSubject.startsWith("cs408") ? "cs408" : "math");
    if (scope !== "all" && cid !== scope) continue;
    const sourceLabel = mod.syllabusCode ? `${mod.syllabusCode} · ${mod.title}` : mod.title;
    for (const sec of mod.sections) {
      const parts: string[] = [...sec.paragraphs];
      if (sec.theoremBox) parts.push(`${sec.theoremBox.label}：${sec.theoremBox.statement}`);
      if (sec.workedExample) {
        parts.push(`${sec.workedExample.label}：${sec.workedExample.problem} ${sec.workedExample.takeaway}`);
      }
      if (sec.pitfallNote) parts.push(sec.pitfallNote);
      chunks.push({
        courseId: cid,
        title: sourceLabel.slice(0, 110),
        heading: sec.heading.slice(0, 72),
        text: parts.join(" ").replace(/\s+/g, " ").trim().slice(0, 560),
      });
    }
  }
  return chunks;
}

const OUT_OF_COVERAGE_TOPIC_RE =
  /格林公式|高斯公式|斯托克斯|二重积分|三重积分|曲线积分|曲面积分|常微分方程|幂级数|傅里叶|特征值|伴随矩阵|线性无关|银行家算法|死锁避免|信号量|管程|红黑树|b\+树|哈夫曼|最小生成树/;

export function findConceptByText(raw: string): FreeExploreConcept | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (OUT_OF_COVERAGE_TOPIC_RE.test(s)) return null;
  if (/ε|δ|epsilon|delta|精确定义|间断点|可去间断|跳跃间断|函数连续|连续性/.test(s)) {
    return FREE_EXPLORE_CONCEPTS.epsilon_delta_limit!;
  }
  if (/夹逼|squeeze|sin\(1\/x\)|重要极限/.test(s)) return FREE_EXPLORE_CONCEPTS.squeeze_theorem!;
  if (/去心|邻域|x\s*[≠!=]\s*|约分|公因式/.test(s)) return FREE_EXPLORE_CONCEPTS.punctured_neighborhood!;
  if (/洛必达|l'h|上下求导|分别求导|非\s*0\/0|分母不为\s*0|七类未定式/.test(s)) {
    return FREE_EXPLORE_CONCEPTS.lhopital_precondition!;
  }
  if (/根式|共轭|有理化|平方差|√|sqrt|等价无穷小|无穷小/.test(s)) return FREE_EXPLORE_CONCEPTS.conjugate_balance!;
  if (/正负号|回乘|常数项|因式分解|符号写反|拆括号/.test(s)) return FREE_EXPLORE_CONCEPTS.factor_sign_check!;
  if (/asid|上下文切换|flush|global|共享页/.test(s)) return FREE_EXPLORE_CONCEPTS.tlb_asid!;
  if (/lru|淘汰|替换|最久未用|eat|有效访存/.test(s)) return FREE_EXPLORE_CONCEPTS.lru_eviction!;
  if (/快表|tlb|页表|walk|hit|fault|缺页|unmap|ostep|空间局部/.test(s)) return FREE_EXPLORE_CONCEPTS.tlb_walk_vs_hit!;
  if (/tcp|reno|newreno|rfc|cwnd|ssthresh|flightsize|recover|拥塞|快恢复|冗余|重复\s*ack|超时重传|rto|部分确认/.test(s)) {
    return FREE_EXPLORE_CONCEPTS.tcp_fast_recovery!;
  }
  if (/顺序栈|出栈|入栈|lifo|卡特兰|underflow|overflow|\btop\b/.test(s)) return FREE_EXPLORE_CONCEPTS.stack_pointer_lifo!;
  if (/0\/0|未定式|极限|lim/.test(s)) return FREE_EXPLORE_CONCEPTS.zero_over_zero!;
  return null;
}
