export type ShareablePitfallEntry = {
  readonly pitfallId: string;
  readonly subjectLabel: string;
  readonly pitfallTitle: string;
  readonly trapSummary: string;
  readonly takeawayRule: string;
  /**
   * Cohort statistics remain honestly unset (0 / null) until backed by real
   * server-side database aggregation with n >= 30 verification.
   */
  readonly cohortSampleSize: 0;
  readonly cohortTrapRate: null;
};

const RAW_SHAREABLE_PITFALL_CATALOG: readonly ShareablePitfallEntry[] = [
  {
    pitfallId: "408-ds-binary-search-bounds",
    subjectLabel: "408 · 数据结构",
    pitfallTitle: "二分查找把 < 和 <= 混用导致死循环",
    trapSummary: "区间定义在 [left, right] 与 [left, right) 之间摇摆，更新 right = mid 或 left = mid 时漏掉边界收缩条件。",
    takeawayRule: "先定区间不变量：闭区间用 <= 且加一减一，左闭右开用 < 且 right = mid。",
    cohortSampleSize: 0,
    cohortTrapRate: null,
  },
  {
    pitfallId: "408-ds-bfs-visited-timing",
    subjectLabel: "408 · 数据结构",
    pitfallTitle: "BFS 出队时才标记已访问导致节点重复入队",
    trapSummary: "图遍历时把 visited[v] = true 写在出队之后，同一层多条边会把未出队的邻居反复压入队列。",
    takeawayRule: "BFS 标访问必须在入队那一刻完成，确保每个顶点最多进队一次。",
    cohortSampleSize: 0,
    cohortTrapRate: null,
  },
  {
    pitfallId: "408-os-deadlock-banker-safe",
    subjectLabel: "408 · 操作系统",
    pitfallTitle: "银行家算法把不安全状态等同于已经死锁",
    trapSummary: "看到系统进入不安全状态就直接判定发生死锁，忽略了不安全只是存在死锁风险而非必然死锁。",
    takeawayRule: "安全状态一定无死锁；不安全状态只是可能死锁，死锁一定处于不安全状态。",
    cohortSampleSize: 0,
    cohortTrapRate: null,
  },
  {
    pitfallId: "408-co-cache-write-allocate",
    subjectLabel: "408 · 计算机组成",
    pitfallTitle: "Cache 写命中策略与写不命中策略张冠李戴",
    trapSummary: "把写回法、全写法与写分配、非写分配混为一谈，导致判断脏位与主存访存次数时出错。",
    takeawayRule: "写命中看全写还是写回，写不命中看是否调块；写回常配写分配，全写常配非写分配。",
    cohortSampleSize: 0,
    cohortTrapRate: null,
  },
  {
    pitfallId: "408-cn-tcp-congestion-ssthresh",
    subjectLabel: "408 · 计算机网络",
    pitfallTitle: "TCP 超时重传与三重复 ACK 的窗口调整搞反",
    trapSummary: "超时重传后，cwnd 从 1 SMSS 重新慢开始。收到第 3 个重复 ACK 时，通常取 ssthresh = max(FlightSize / 2, 2 × SMSS)，其中 FlightSize 是已发送但尚未确认的数据量。",
    takeawayRule: "进入快恢复时，cwnd = ssthresh + 3 × SMSS。ACK 确认新数据后，cwnd 回落到 ssthresh，进入拥塞避免。408 按 RTT 画图时，若题设 FlightSize = cwnd，恢复后从新门限起每轮增加 1 SMSS。",
    cohortSampleSize: 0,
    cohortTrapRate: null,
  },
  {
    pitfallId: "math-calculus-lhopital-form",
    subjectLabel: "高等数学",
    pitfallTitle: "洛必达法则未先判型直接上下求导",
    trapSummary: "看到分式极限就习惯性分子分母同时求导，忽略了代入极限点后并非 0/0 或 ∞/∞ 未定式。",
    takeawayRule: "求极限先代入判型，确认 0/0 或 ∞/∞ 且导数比极限存在再用洛必达。",
    cohortSampleSize: 0,
    cohortTrapRate: null,
  },
  {
    pitfallId: "math-calculus-substitution-bounds",
    subjectLabel: "高等数学",
    pitfallTitle: "定积分换元后忘记同步更换上下限",
    trapSummary: "被积函数与微分都已经换成新变量 u，积分上下限却仍然沿用原变量 x 的端点数值。",
    takeawayRule: "定积分换元三步同步：换变量、换微分、换上下限，完成后不必回代原变量。",
    cohortSampleSize: 0,
    cohortTrapRate: null,
  },
  {
    pitfallId: "math-linalg-diagonalizable-multiplicity",
    subjectLabel: "线性代数",
    pitfallTitle: "看到重特征值就默认矩阵一定可对角化",
    trapSummary: "一个特征向量及其非零倍数只提供一个独立方向。遇到重根，要检查对应的特征空间维数。",
    takeawayRule: "在指定数域上，n 阶矩阵 A 可对角化当且仅当特征多项式能分解成一次因式，且每个特征值 λ 的几何重数 n−rank(A−λI) 等于它的代数重数。",
    cohortSampleSize: 0,
    cohortTrapRate: null,
  },
  {
    pitfallId: "math-prob-independent-vs-exclusive",
    subjectLabel: "概率论与数理统计",
    pitfallTitle: "把互斥事件和相互独立混为一谈",
    trapSummary: "认为两个事件互不相容就互不影响，把 P(AB) = 0 误套到独立公式 P(AB) = P(A)P(B) 中。",
    takeawayRule: "互斥看交集为空，独立看乘积相等；正概率的互斥事件一定不独立。",
    cohortSampleSize: 0,
    cohortTrapRate: null,
  },
  {
    pitfallId: "408-ds-pointer-use-after-free",
    subjectLabel: "408 · 数据结构",
    pitfallTitle: "链栈/链表节点先 free 后取 next 触发悬空指针",
    trapSummary: "释放当前节点后再经由旧指针访问 p->next，逻辑上已属于释放后使用（Use-After-Free），真机侥幸读出旧值也会在阅卷中被扣分。",
    takeawayRule: "释放任何堆节点前，必须先把后继指针存到临时变量再执行 free。",
    cohortSampleSize: 0,
    cohortTrapRate: null,
  },
  {
    pitfallId: "math-calculus-equiv-infinitesimal-addition",
    subjectLabel: "高等数学",
    pitfallTitle: "加减法局部直接替换等价无穷小导致高阶项抵消失真",
    trapSummary: "在 tan x - sin x 这类相减结构中直接把两项都换成 x，导致一阶主部相消为 0、漏掉真实的三阶主部。",
    takeawayRule: "等价无穷小默认仅用于乘除因子；加减法使用前须确认替换后主部不相消或改用泰勒展开。",
    cohortSampleSize: 0,
    cohortTrapRate: null,
  },
  {
    pitfallId: "408-os-lru-page-fault-order",
    subjectLabel: "408 · 操作系统",
    pitfallTitle: "LRU 页面置换把首次装入时间误当最近访问时间",
    trapSummary: "命中已在内存中的页面时未刷新其最近访问戳，结果按 FIFO 顺序误淘汰了刚刚再次访问的热页。",
    takeawayRule: "LRU 每次命中都必须把该页移到最近使用端，淘汰时永远选择最久未被访问的页。",
    cohortSampleSize: 0,
    cohortTrapRate: null,
  },
];

export const SHAREABLE_PITFALL_CATALOG: readonly ShareablePitfallEntry[] = Object.freeze(
  RAW_SHAREABLE_PITFALL_CATALOG.map((entry) => Object.freeze({ ...entry })),
);

const SHAREABLE_PITFALL_BY_ID: ReadonlyMap<string, ShareablePitfallEntry> = new Map(
  SHAREABLE_PITFALL_CATALOG.map((entry) => [entry.pitfallId, entry]),
);

export function listShareablePitfalls(): readonly ShareablePitfallEntry[] {
  return SHAREABLE_PITFALL_CATALOG;
}

export function getShareablePitfallById(pitfallId: string): ShareablePitfallEntry | null {
  return SHAREABLE_PITFALL_BY_ID.get(pitfallId) ?? null;
}

export function isKnownShareablePitfallId(pitfallId: string): boolean {
  return SHAREABLE_PITFALL_BY_ID.has(pitfallId);
}
