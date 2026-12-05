export type TryLocale = "zh" | "en";

export const challenges = [
  {
    id: "limit",
    topic: "微积分 · 极限",
    question: "当 x 趋近 0，(1 + 2x) / (2 + x) 的极限是多少？",
    steps: [
      "记分子为 f(x) = 1 + 2x，分母为 g(x) = 2 + x。",
      "在 0 附近，f 和 g 都可导，且 g′(x) = 1。",
      "由洛必达法则，原极限等于 f′(x) / g′(x) 在 0 处的极限。",
      "计算导数之比：f′(x) / g′(x) = 2 / 1 = 2。",
    ],
    reasons: ["先检查原式是否为未定式。", "先确认分子和分母的次数相同。", "求导后还需再对分母求一次导。"],
    brokenStep: 2, correctReason: 0,
    diagnosis: "可导只是条件之一。分子趋近 1，分母趋近 2，这里没有出现 0/0 或 ∞/∞ 型。直接代入就得到 1/2。",
    retest: "换一组常数项，先判断能否直接代入，再决定是否求导。",
    en: {
      topic: "Calculus · Limits",
      question: "As x approaches 0, what is the limit of (1 + 2x) / (2 + x)?",
      steps: [
        "Let the numerator be f(x) = 1 + 2x and the denominator be g(x) = 2 + x.",
        "Near 0, both f and g are differentiable, with g′(x) = 1.",
        "By L'Hôpital's rule, the original limit equals the limit of f′(x) / g′(x) as x approaches 0.",
        "Compute the ratio of derivatives: f′(x) / g′(x) = 2 / 1 = 2.",
      ],
      reasons: [
        "Check whether the original limit is actually an indeterminate form first.",
        "Confirm that the numerator and denominator have the same degree first.",
        "You must differentiate the denominator a second time after applying the rule.",
      ],
      diagnosis: "Differentiability alone is not enough. The numerator approaches 1 and the denominator approaches 2, so this is neither 0/0 nor ∞/∞. Direct substitution immediately gives 1/2.",
      retest: "Swap the constant terms, check whether direct substitution works first, and only then decide whether to differentiate.",
    },
  },
  {
    id: "integral",
    topic: "微积分 · 反常积分",
    question: "从 1 到正无穷，对 1/x² 积分，面积有多大？",
    steps: [
      "取 R > 1，先求从 1 到 R 的积分，再令 R 趋近正无穷。",
      "令 u = 1/x，则 du = −dx/x²。",
      "当 x = 1 时，u = 1；当 x = R 时，u = 1/R。",
      "于是这段面积等于从 1 到 R 对 −1 关于 u 的积分。",
    ],
    reasons: ["应先去掉负号，再改变积分变量。", "上限无穷意味着面积一定发散。", "积分限也要换成新变量的值。"],
    brokenStep: 3, correctReason: 2,
    diagnosis: "式子用了 u，上限却沿用了 x 的值 R。新上限应为 1/R，积分得到 1 − 1/R，令 R 趋近正无穷后面积为 1。",
    retest: "把起点改成 2，分别写出两个新端点，再取极限。",
    en: {
      topic: "Calculus · Improper Integrals",
      question: "What is the area under 1/x² from 1 to positive infinity?",
      steps: [
        "Pick R > 1, integrate from 1 to R first, and then let R approach positive infinity.",
        "Substitute u = 1/x, so du = −dx/x².",
        "When x = 1, u = 1; when x = R, u = 1/R.",
        "Therefore, the area equals the integral of −1 with respect to u from 1 to R.",
      ],
      reasons: [
        "Drop the negative sign before changing the integration variable.",
        "An infinite upper bound means the area must always diverge.",
        "The integration bounds must also be converted to values of the new variable.",
      ],
      diagnosis: "The integrand switched to u, but the upper limit still used the x-value R. The new upper bound is 1/R, giving 1 − 1/R, which approaches 1 as R goes to infinity.",
      retest: "Change the starting point to 2, rewrite both endpoints in the new variable, and then take the limit.",
    },
  },
  {
    id: "matrix",
    topic: "线性代数 · 矩阵",
    question: "已知 AB = AC，两个二阶方阵 B 和 C 一定相等吗？",
    steps: [
      "取 A 为对角矩阵，对角线上依次为 1 和 0。",
      "两边相减，得到 AB − AC = 0。",
      "用分配律合并，得到 A(B − C) = 0。",
      "因为 A 不是零矩阵，所以可以消去 A，得到 B = C。",
    ],
    reasons: ["分配律只对可交换矩阵成立。", "左乘必须是单射，才能消去左因子。", "只要左右两边都是方阵就能消去。"],
    brokenStep: 3, correctReason: 1,
    diagnosis: "左乘这个 A 会抹去第二行。B 和 C 的第二行即使不同，乘积也可以相同。对方阵，只有 A 可逆时才能对任意 B、C 作这种消去。",
    retest: "换一个秩为一的矩阵，找出两个不同的列向量，使它们左乘后的结果相同。",
    en: {
      topic: "Linear Algebra · Matrices",
      question: "Given AB = AC for 2×2 matrices, must B and C always be equal?",
      steps: [
        "Take A to be the diagonal matrix with 1 and 0 on its diagonal.",
        "Subtract both sides to get AB − AC = 0.",
        "Factor using distributivity to obtain A(B − C) = 0.",
        "Because A is not the zero matrix, cancel A from both sides to get B = C.",
      ],
      reasons: [
        "Distributivity only holds for commuting matrices.",
        "Left multiplication must be injective (invertible for square matrices) to cancel the left factor.",
        "Cancellation is always valid whenever all matrices are square.",
      ],
      diagnosis: "Left-multiplying by this A zeroes out the second row. B and C can differ in their second row and still produce the same product. For square matrices, A must be invertible to cancel it for arbitrary B and C.",
      retest: "Pick another rank-1 matrix and construct two distinct column vectors that produce the same output under left multiplication.",
    },
  },
  {
    id: "os_vm_tlb",
    topic: "408 操作系统 · 虚拟内存与 TLB",
    question: "页式虚存中，查 TLB 需 10ns、访主存需 100ns，TLB 命中率 90%（假设无缺页）。平均有效访存时间（EAT）是多少？",
    steps: [
      "TLB 命中时，查 TLB 拿到物理页框号后直接访问主存数据，耗时 10 + 100 = 110ns。",
      "TLB 未命中时，先查 TLB 确认未命中，再访问主存中的页表查到物理页框号。",
      "因此 TLB 未命中分支总耗时为 10 + 100 = 110ns。",
      "按命中率加权得 EAT = 0.9 × 110 + 0.1 × 110 = 110ns。",
    ],
    reasons: [
      "页表本身存在 TLB 中，未命中时无需访问主存。",
      "查完主存页表只完成了地址翻译，还需第二次访问主存读取目标数据。",
      "TLB 命中时已包含目标数据，命中分支耗时应为 10ns。",
    ],
    brokenStep: 2, correctReason: 1,
    diagnosis: "TLB 未命中时读页表只是拿到物理地址，紧接着还必须再访问一次主存才能取到数据，所以未命中耗时是 10 + 100 + 100 = 210ns，正确 EAT = 0.9 × 110 + 0.1 × 210 = 120ns。",
    retest: "换成两级页表并加入 1% 缺页率，分别数清命中与未命中的主存访问次数再求加权平均。",
    en: {
      topic: "CS Systems · Virtual Memory & TLB",
      question: "In a paged virtual memory system (10ns TLB lookup, 100ns main memory access, 90% TLB hit rate, no page faults), what is the Effective Access Time (EAT)?",
      steps: [
        "On a TLB hit, look up the frame in the TLB and fetch the data from main memory: 10 + 100 = 110ns.",
        "On a TLB miss, the TLB lookup misses and hardware reads the page table in main memory to find the frame number.",
        "Therefore, the TLB-miss path takes 10 + 100 = 110ns in total.",
        "Weighting both cases gives EAT = 0.9 × 110 + 0.1 × 110 = 110ns.",
      ],
      reasons: [
        "Page tables live inside the TLB, so a miss never touches main memory.",
        "Reading the page table only translates the address; a second main-memory access is still needed to fetch the data.",
        "A TLB hit already holds the target data, so the hit path only takes 10ns.",
      ],
      diagnosis: "Reading the page table entry only completes address translation. The CPU still needs a second main-memory access for the data itself, so a miss costs 10 + 100 + 100 = 210ns and EAT = 0.9 × 110 + 0.1 × 210 = 120ns.",
      retest: "Switch to a two-level page table and count the exact number of main-memory accesses on hit and miss paths before averaging.",
    },
  },
  {
    id: "os_deadlock",
    topic: "408 操作系统 · 死锁与银行家算法",
    question: "系统共有 6 台同类设备，当前剩余 Available = 2。进程 P1 已分配 2 台、最大需求 4 台；P2 已分配 2 台、最大需求 5 台。当前状态安全吗？",
    steps: [
      "计算各进程还需资源 Need = Max − Allocation：P1 还需 2 台，P2 还需 3 台。",
      "安全性检查从当前剩余资源开始，令 Work = Available = 2。",
      "因为 P1 的最大需求 4 > 2、P2 的最大需求 5 > 2，所以没有进程能被满足。",
      "因此不存在安全序列，系统当前处于不安全状态。",
    ],
    reasons: [
      "安全性检查应比较还需量 Need ≤ Work，而不是总最大需求 Max ≤ Work。",
      "总设备数 6 大于单个进程的最大需求，所以任何状态都必然安全。",
      "应当先从最大需求更高的进程 P2 开始检查，再检查 P1。",
    ],
    brokenStep: 2, correctReason: 0,
    diagnosis: "进程已经持有已分配资源，只需再拿到 Need 就能运行完毕并归还全部已分配设备。这里 P1 的 Need = 2 ≤ Work = 2，P1 完成后释放 2 台使 Work = 4，紧接着 P2（Need = 3 ≤ 4）也能完成，存在安全序列 <P1, P2>。",
    retest: "把 P1 的已分配改成 1 台、最大需求不变，重新计算 Need 并判断是否还存在安全序列。",
    en: {
      topic: "CS Systems · Deadlock & Safety Check",
      question: "A system has 6 identical devices with Available = 2. P1 holds 2 (Max = 4) and P2 holds 2 (Max = 5). Is this state safe?",
      steps: [
        "Compute remaining demand Need = Max − Allocation: P1 needs 2 more, and P2 needs 3 more.",
        "Initialize the safety-check vector Work = Available = 2.",
        "Because P1 has Max = 4 > 2 and P2 has Max = 5 > 2, neither process can proceed.",
        "No safe sequence exists, so the system is in an unsafe state.",
      ],
      reasons: [
        "The safety check must compare remaining Need ≤ Work, not total Max ≤ Work.",
        "Because total devices (6) exceed each process's Max, every state is automatically safe.",
        "The algorithm must test the process with the larger Max (P2) before P1.",
      ],
      diagnosis: "Each process already holds its Allocation and only needs Need more to finish and release everything. Here P1 has Need = 2 ≤ Work = 2; once P1 finishes, Work becomes 2 + 2 = 4, which satisfies P2 (Need = 3 ≤ 4), giving the safe sequence <P1, P2>.",
      retest: "Reduce P1's Allocation to 1 while keeping Max unchanged, recompute Need, and test whether a safe sequence still exists.",
    },
  },
] as const;

export type TryChallenge = (typeof challenges)[number];
export type TryReceipt = { challenge: TryChallenge["id"]; step: number; reason: number };
export const storageKey = "opening:public-try:v1";

export function parseTryLocale(value: string | string[] | undefined): TryLocale {
  return value === "en" ? "en" : "zh";
}

export function findTryChallenge(id: string | string[] | undefined): TryChallenge | null {
  if (typeof id !== "string") return null;
  return challenges.find(item => item.id === id) ?? null;
}

export function localizedChallenge(question: TryChallenge, locale: TryLocale) {
  return locale === "en" ? question.en : question;
}

export function gradeTry(question: TryChallenge, step: number, reason: number) {
  return { stepCorrect: step === question.brokenStep, reasonCorrect: reason === question.correctReason };
}

export function readTryReceipt(raw: string | null): TryReceipt | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || !("challenge" in value) || !("step" in value) || !("reason" in value)) return null;
    const { step, reason } = value;
    const question = challenges.find(item => item.id === value.challenge);
    if (!question || typeof step !== "number" || !Number.isInteger(step) || step < 0 || step >= question.steps.length ||
        typeof reason !== "number" || !Number.isInteger(reason) || reason < 0 || reason >= question.reasons.length) return null;
    return { challenge: question.id, step, reason };
  } catch {
    return null;
  }
}
