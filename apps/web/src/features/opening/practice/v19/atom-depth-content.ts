import type { MicroDrillCard } from "../workbench-contract";

/**
 * Per-atom 3-level depth content (`浅 · 直觉要点` / `中 · 标准推导` / `深 · 严谨拔高`)
 * and atom-matched micro-checks for ALL 18 core atoms in `knowledge-atom-graph.ts`.
 *
 * Guarantees:
 * 1) Selecting ANY atom renders derivations, worked examples, counterexamples, and self-checks
 *    belonging strictly to THAT EXACT atom — NEVER leaking another topic's module (e.g. L'Hôpital
 *    when studying derivative definition, or page tables when studying linked stacks).
 * 2) Switching `浅 / 中 / 深` strictly modulates depth/rigor of the CURRENT atom in-place.
 */
export type AtomWorkedStep = Readonly<{
  heading: string;
  problem: string;
  steps: readonly string[];
  takeaway: string;
}>;

export type AtomDeepRigorous = Readonly<{
  heading: string;
  strictConditions: readonly string[];
  counterexample: string;
  extensionPrompt: string;
}>;

export type AtomMicroCheckSpec = Readonly<{
  drillId: string;
  prompt: string;
  stemDisplay: string;
  options: readonly Readonly<{ id: string; label: string }>[];
  correctId: string;
  explain: string;
}>;

export type AtomDepthProfile = Readonly<{
  /** Whether this atom is the primary owner of its shared FREE_EXPLORE_MODULES sections */
  ownsModuleSections: boolean;
  /** `浅 · 直觉要点`: everyday mental model before formal symbols */
  shallowIntuition: string;
  /** `浅 · 直觉要点`: 1-line check-yourself takeaway */
  shallowChecklist: string;
  /** `中 · 标准推导`: atom-specific worked derivation & example */
  standardExample: AtomWorkedStep;
  /** `深 · 严谨拔高`: strict hypotheses, counterexample & extension */
  deepRigorous: AtomDeepRigorous;
  /** Dedicated 15-second self-check strictly for THIS atom (used for study_only atoms & offline fallback) */
  microCheck?: AtomMicroCheckSpec;
}>;

export const ATOM_DEPTH_PROFILES: Readonly<Record<string, AtomDepthProfile>> = {
  "math.calc.limits": {
    ownsModuleSections: true,
    shallowIntuition:
      "极限问的不是「站在终点那一格有多高」，而是「一步步逼近终点时，脚下高度往哪个数靠拢」。只要左右两边往同一个数靠，极限就存在。",
    shallowChecklist: "动笔算极限前先做一件事：直接把趋近点代进去，看分母是不是 0。",
    standardExample: {
      heading: "例题：先验型再选策略 · lim(x → 0) x²·sin(1/x)",
      problem: "求 lim(x → 0) x²·sin(1/x)，为什么不能直接拆成 lim x² · lim sin(1/x)？",
      steps: [
        "第一步：检查拆分前提——sin(1/x) 在 x → 0 时在 [−1, 1] 剧烈振荡，极限不存在，因此四则运算法则不能直接拆项。",
        "第二步：利用有界性建立上下夹逼：对一切 x ≠ 0，有 −1 ≤ sin(1/x) ≤ 1，同乘非负项 x² 得 −x² ≤ x²·sin(1/x) ≤ x²。",
        "第三步：两边极限 lim(x→0)(−x²) = 0 且 lim(x→0) x² = 0，由夹逼准则得原极限等于 0。",
      ],
      takeaway: "四则拆项的前提是「每一项极限都各自存在」；一项振荡但有界、另一项趋 0 时，果断用夹逼准则。",
    },
    deepRigorous: {
      heading: "严谨边界与压轴反例",
      strictConditions: [
        "极限四则运算法则要求 lim f(x) 与 lim g(x) 各自为有限数；只要有一项不存在，就严禁先拆再算。",
        "左右极限必须同时存在且相等，双侧极限才存在（分段函数与绝对值函数必检左右极限）。",
      ],
      counterexample: "反例：lim(x→0) [1/x − 1/x] = 0，但拆分后 lim(1/x) 均不存在（∞ − ∞ 型不能拆项）。",
      extensionPrompt: "拔高思考：把 x² 换成 |x| 夹逼仍成立吗？如果换成 sin(1/x)/x 呢？",
    },
  },
  "math.calc.punctured": {
    ownsModuleSections: true,
    shallowIntuition:
      "函数在 x = a 处挖掉一个洞（分母为 0），但在洞周围无限靠近的地方，分子分母都带着同一个 (x − a) 因子；因为极限只看洞周围不看洞本身，可以放心约掉这个零因子。",
    shallowChecklist: "先确认分子分母同趋于 0（0/0 型），再因式分解约分，最后把约后的式子代入检验。",
    standardExample: {
      heading: "例题：0/0 型因式分解与去心邻域约分",
      problem: "求 lim(x → 3) (x² − x − 6) / (x − 3)，并说明为何 x = 3 时约分仍合法。",
      steps: [
        "第一步（验型）：代入 x = 3，分子 9 − 3 − 6 = 0、分母 3 − 3 = 0，确认为 0/0 未定式。",
        "第二步（因式分解）：x² − x − 6 = (x − 3)(x + 2)，交叉检验常数项 (−3)×2 = −6、一次项 −3 + 2 = −1。",
        "第三步（去心邻域约分）：因为极限只考察 x ≠ 3 的去心邻域，(x − 3) ≠ 0，约去得 x + 2，代入 x = 3 得极限值 5。",
      ],
      takeaway: "约分前后两个函数在 x = 3 处「函数值不同」（原函数无定义，x + 2 取 5），但在去心邻域完全一致，所以极限相等。",
    },
    deepRigorous: {
      heading: "严谨等价条件与符号陷阱",
      strictConditions: [
        "等价变形仅在去心邻域 0 < |x − a| < δ 内成立，绝不能写「(x²−9)/(x−3) 与 x+3 在全实数域处处相等」。",
        "非 0/0 型（如分母趋 0 而分子趋非零常数）不存在公共零因子，极限为 ∞ 或不存在，不可强行约分。",
      ],
      counterexample: "反例：lim(x→2) (x² − 1)/(x − 2) 中分子趋 3 ≠ 0，左右极限分别为 −∞ 与 +∞，不存在可约零因子。",
      extensionPrompt: "拔高思考：对于高次多项式 0/0 型（如 x³ − 3x + 2 在 x → 1），如何用综合除法快速抽离 (x − 1)²？",
    },
  },
  "math.calc.epsilon_delta": {
    ownsModuleSections: true,
    shallowIntuition:
      "ε-δ 就是一场你和考官的精度博弈：考官先报一个允许误差 ε（比如 0.001），你必须给出一个只和 ε 有关的邻域半径 δ，保证只要 x 离定点 a 不超过 δ，函数值就绝不偏离 L 超过 ε。",
    shallowChecklist: "δ 只能由 ε 和定点 a 算出来，答案里一旦出现变量 x 就直接扣光。",
    standardExample: {
      heading: "例题：二次函数极限的 ε-δ 两步放缩法",
      problem: "用 ε-δ 定义证明 lim(x → 2) x² = 4。",
      steps: [
        "第一步（拆出 |x − 2|）：|x² − 4| = |x + 2| · |x − 2|，多出来的 |x + 2| 含变量 x，必须先给它封顶。",
        "第二步（先锁半径上界）：约定 δ ≤ 1，则 |x − 2| < 1 ⇒ 1 < x < 3 ⇒ |x + 2| < 5。",
        "第三步（合并取 min）：于是 |x² − 4| < 5|x − 2|；取 δ = min(1, ε/5)，即可保证 0 < |x − 2| < δ 时 |x² − 4| < ε。",
      ],
      takeaway: "遇到非常数因子 g(x)·|x − a|，先假定 |x − a| < 1 算出上界 M，再令 δ = min(1, ε/M)。",
    },
    deepRigorous: {
      heading: "严谨量词顺序与经典错误",
      strictConditions: [
        "量词顺序严格为 ∀ε > 0, ∃δ > 0, ∀x (0 < |x − a| < δ ⇒ |f(x) − L| < ε)，先 ε 后 δ 不可颠倒。",
        "条件是 0 < |x − a| < δ（去心邻域），刻意排除了 x = a 处的函数值，避免单点突变破坏极限。",
      ],
      counterexample: "反例：写「取 δ = ε / |x + 2|」是逻辑循环错误，因为 δ 必须在 x 选定之前就先固定下来。",
      extensionPrompt: "拔高思考：证明 lim(x→1) 1/x = 1 时，为什么不能只限制 |x − 1| < 1，而要先限制 |x − 1| < 1/2？",
    },
  },
  "math.calc.removable": {
    ownsModuleSections: false,
    shallowIntuition:
      "可去间断点就像路面上的一个小坑：左边走过来和右边走过去高度完全一样，唯独正中间少了一块砖（或者那块砖垫歪了）。只要把洞按极限值补平，整条曲线立刻丝滑连续。",
    shallowChecklist: "判断可去间断点只看两点：① 左右极限都存在且相等；② 该点没定义，或函数值不等于极限值。",
    standardExample: {
      heading: "例题：判定可去间断点并补定义使其连续",
      problem: "设 f(x) = (x² − 4)/(x − 2)（x ≠ 2），判断 x = 2 的间断点类型，并补充 f(2) 使 f 在 x = 2 连续。",
      steps: [
        "第一步（查定义）：x = 2 使分母为 0，f(2) 无定义，因此 x = 2 是间断点。",
        "第二步（算左右极限）：在 x ≠ 2 时 f(x) = x + 2，故 lim(x→2⁻) f(x) = lim(x→2⁺) f(x) = 4，左右极限存在且相等。",
        "第三步（定类型并补定义）：满足「双侧极限存在」条件，属于第一类可去间断点；令 f(2) = 4 即可使其在 x = 2 连续。",
      ],
      takeaway: "能修补的间断点只有「可去间断点」；一旦左右极限不等（跳跃）或趋于无穷，改再多单点函数值都救不回来。",
    },
    deepRigorous: {
      heading: "间断点全分类对照与边界陷阱",
      strictConditions: [
        "第一类间断点（左右极限均存在）：相等为可去间断点，不等为跳跃间断点（如 sgn(x) 在 x = 0）。",
        "第二类间断点（至少一侧极限不存在）：含无穷间断点（如 1/x）与振荡间断点（如 sin(1/x) 在 x = 0）。",
      ],
      counterexample: "反例：f(x) = |x|/x 在 x = 0 处左极限 −1、右极限 +1，无论把 f(0) 定义成几都无法连续（它是跳跃间断点而非可去间断点）。",
      extensionPrompt: "拔高思考：f(x) = sin(x)/x 在 x = 0 处是什么间断点？f(x) = x·sin(1/x) 呢？",
    },
    microCheck: {
      drillId: "atom-removable-1",
      prompt: "已知 lim(x → 1⁻) f(x) = 3，lim(x → 1⁺) f(x) = 3，且 f(1) = 0。x = 1 是哪种间断点？",
      stemDisplay: "lim(x → 1⁻) f(x) = lim(x → 1⁺) f(x) = 3，f(1) = 0",
      options: [
        { id: "removable", label: "可去间断点：只要改定义 f(1) = 3 即可连续" },
        { id: "jump", label: "跳跃间断点：因为 f(1) 和极限不相等" },
        { id: "second", label: "第二类间断点：函数值与极限冲突无法修补" },
      ],
      correctId: "removable",
      explain: "左右极限存在且相等（都为 3），仅单点函数值 f(1) ≠ 3，属于典型的第一类可去间断点，只需将 f(1) 改为 3 即可连续。",
    },
  },
  "math.calc.deriv_def": {
    ownsModuleSections: false,
    shallowIntuition:
      "导数就是曲线在某一点的「瞬时坡度」。把镜头无限放大到点 x₀ 附近，如果曲线被放大成一条顺滑直线，它就可导；如果放大后还是尖角（折线）、竖直断崖或断开，那就不可导。",
    shallowChecklist: "判断分段点或绝对值点是否可导，不能直接套求导公式，必须老老实实用左右导数定义算差商极限。",
    standardExample: {
      heading: "例题：用左右导数定义检验尖角函数 f(x) = |x| 在 x = 0 处的可导性",
      problem: "判断 f(x) = |x| 在 x = 0 处是否连续、是否可导。",
      steps: [
        "第一步（先看连续性）：lim(x→0) |x| = 0 = f(0)，因此 f(x) = |x| 在 x = 0 处连续。",
        "第二步（算右导数）：f′₊(0) = lim(h→0⁺) (|0 + h| − |0|)/h = lim(h→0⁺) h/h = +1。",
        "第三步（算左导数）：f′₋(0) = lim(h→0⁻) (|0 + h| − |0|)/h = lim(h→0⁻) (−h)/h = −1。",
        "第四步（下结论）：f′₋(0) = −1 ≠ +1 = f′₊(0)，左右导数不相等，故在 x = 0 处连续但不可导。",
      ],
      takeaway: "「可导 ⇒ 连续」永远成立，但「连续 ⇏ 可导」；折点、尖点、分段衔接点一律回归差商定义查左右导数。",
    },
    deepRigorous: {
      heading: "导数定义变形与考场高频陷阱",
      strictConditions: [
        "f′(x₀) 存在 ⇔ f′₋(x₀) 与 f′₊(x₀) 均存在（有限）且相等。",
        "由对称差商 lim(h→0) [f(x₀+h) − f(x₀−h)]/(2h) 存在，不能反推 f′(x₀) 存在（例如 f(x)=|x| 在 0 处对称差商恒为 0，却不可导！）。",
      ],
      counterexample: "反例：f(x) = |x| 满足 lim(h→0) (|h| − |−h|)/(2h) = 0，但它在 x = 0 处不可导，因为差商没有把定点值 f(x₀) 锚住。",
      extensionPrompt: "拔高思考：为什么 f(x) = x²·sin(1/x)（x≠0），f(0)=0 在 x=0 处可导，但导函数 f′(x) 在 x=0 处不连续？",
    },
    microCheck: {
      drillId: "atom-deriv-def-1",
      prompt: "对 f(x) = |x| 在 x = 0 处，下面哪项结论正确？",
      stemDisplay: "f(x) = |x|，考察 x = 0",
      options: [
        { id: "cont_not_diff", label: "在 x = 0 处连续，但左导数 −1 ≠ 右导数 +1，故不可导" },
        { id: "diff_zero", label: "因为对称差商 (|h| − |−h|)/(2h) = 0，所以 f′(0) = 0" },
        { id: "not_cont", label: "在 x = 0 处既不连续也不可导" },
      ],
      correctId: "cont_not_diff",
      explain: "左导数 −1 与右导数 +1 不等，故在 x = 0 处不可导；对称差商极限存在不能推出导数存在。",
    },
  },
  "math.calc.product_rule": {
    ownsModuleSections: false,
    shallowIntuition:
      "把 u(x)·v(x) 想象成一块宽 u、高 v 的矩形面积：当宽和高同时长出一点点，增加的面积是「右边一条 u·Δv」加「上边一条 v·Δu」（角落的 Δu·Δv 是高阶小量忽略），所以绝不是 u′·v′！",
    shallowChecklist: "记住口诀「前导后不导 + 前不导后导」，三项连乘就轮流求导一次再相加。",
    standardExample: {
      heading: "例题：用乘积法则求导并避开 u′·v′ 错觉",
      problem: "求 f(x) = x²·eˣ 的一阶导数 f′(x) 与二阶导数 f″(x)。",
      steps: [
        "第一步（识别两因子）：令 u(x) = x²（u′ = 2x），v(x) = eˣ（v′ = eˣ）。",
        "第二步（套用乘积法则）：f′(x) = u′v + uv′ = 2x·eˣ + x²·eˣ = (x² + 2x)eˣ。",
        "第三步（再求二阶导）：对 (x² + 2x) 与 eˣ 再次套乘积法则，得 f″(x) = (2x + 2)eˣ + (x² + 2x)eˣ = (x² + 4x + 2)eˣ。",
      ],
      takeaway: "每多求一次导，乘积项都要重新用「前导后不导 + 前不导后导」；不要直接把导数相乘。",
    },
    deepRigorous: {
      heading: "高阶莱布尼茨公式与可导前提",
      strictConditions: [
        "乘积法则要求 u(x) 与 v(x) 在点 x 处各自可导；若某因子在该点不可导，需回到定义检验乘积是否反而可导。",
        "n 阶导数满足莱布尼茨公式：(uv)^(n) = Σ C(n, k) · u^(k) · v^(n−k)，形式与二项式展开完全一致。",
      ],
      counterexample: "反例：u(x) = x 与 v(x) = |x| 在 x = 0 处 v 不可导，但乘积 u(x)v(x) = x|x| 在 x = 0 处反而可导（导数为 0）——不可导因子的乘积不能直接套法则，须用定义验算。",
      extensionPrompt: "拔高思考：用莱布尼茨公式写出 (x²·sin x) 的 10 阶导数，为什么只需保留前 3 项？",
    },
    microCheck: {
      drillId: "atom-product-rule-1",
      prompt: "已知 u(1) = 2, u′(1) = 3, v(1) = 5, v′(1) = −1，则 (u·v)′(1) 等于多少？",
      stemDisplay: "(u·v)′(1) = u′(1)v(1) + u(1)v′(1)",
      options: [
        { id: "13", label: "3×5 + 2×(−1) = 13" },
        { id: "neg3", label: "u′(1)·v′(1) = 3×(−1) = −3" },
        { id: "17", label: "3×5 − 2×(−1) = 17" },
      ],
      correctId: "13",
      explain: "乘积法则是 u′v + uv′ = 3×5 + 2×(−1) = 13，切记不能写成 u′·v′。",
    },
  },
  "math.calc.quotient_rule": {
    ownsModuleSections: false,
    shallowIntuition:
      "商的求导法则是在求「整个分式函数的导数」，结果仍是分母平方上头的 (u′v − uv′)/v²；它和洛必达法则（只在 0/0 或 ∞/∞ 极限里上下各自求导）是完全不同的两件事！",
    shallowChecklist: "求分式导数一律「(上导下不导 − 上不导下导) / 下²」，分子是减号不是加号，绝不能上下直接各求各的导。",
    standardExample: {
      heading: "例题：商的求导法则 vs 洛必达法则彻底区分",
      problem: "求 f(x) = (x² + 1) / (x − 2) 的导函数 f′(x)，为什么不能写成 2x / 1？",
      steps: [
        "第一步（分清目标）：本题求的是导函数 f′(x)，不是 0/0 型极限，严禁使用上下各自求导的洛必达做法。",
        "第二步（套商法则）：令 u = x² + 1（u′ = 2x），v = x − 2（v′ = 1），分子为 u′v − uv′ = 2x(x − 2) − (x² + 1)·1。",
        "第三步（化简并保分母平方）：分子展开得 2x² − 4x − x² − 1 = x² − 4x − 1，故 f′(x) = (x² − 4x − 1) / (x − 2)²。",
      ],
      takeaway: "求导用商法则 (u′v − uv′)/v²；求 0/0 或 ∞/∞ 极限才在满足前提时用洛必达 f′/g′，两者绝不混用。",
    },
    deepRigorous: {
      heading: "商法则等价推导与符号防错",
      strictConditions: [
        "商法则要求 u, v 在点 x 处均可导且 v(x) ≠ 0；若记混符号，可把 u/v 改写成 u·v⁻¹ 用乘积+链式法则现场 3 秒反推。",
        "分子项顺序严格是「先上导后下导」的减法，顺序颠倒会导致整个导数差一个负号。",
      ],
      counterexample: "反例：对 f(x) = x / (x + 1) 若误用“上下分别求导”得 1/1 = 1，明显荒谬；正确商法则给出 [(1)(x+1) − x(1)]/(x+1)² = 1/(x+1)²。",
      extensionPrompt: "拔高思考：验证 tan x = sin x / cos x 套商法则为什么正好得到 sec²x。",
    },
    microCheck: {
      drillId: "atom-quotient-rule-1",
      prompt: "求导数 d/dx [ x / (x + 1) ] 时，下列哪一步完全正确？",
      stemDisplay: "d/dx [ x / (x + 1) ]",
      options: [
        { id: "quotient", label: "用商法则：[1·(x + 1) − x·1] / (x + 1)² = 1 / (x + 1)²" },
        { id: "lhopital", label: "上下分别求导得 1 / 1 = 1" },
        { id: "plus", label: "分子写成加号：[1·(x + 1) + x·1] / (x + 1)²" },
      ],
      correctId: "quotient",
      explain: "求分式导数必须使用商法则 (u′v − uv′)/v²，上下分别求导只在 0/0 或 ∞/∞ 极限的洛必达法则里才合法。",
    },
  },
  "math.calc.lhopital": {
    ownsModuleSections: true,
    shallowIntuition:
      "洛必达法则只在两个数同时冲向 0（0/0）或同时冲向无穷（∞/∞）时，通过比较它们「冲的速度比」来分出胜负；如果分母根本没冲向 0，直接代入就能算，强行求导必错。",
    shallowChecklist: "每次用洛必达前默念三检：① 是 0/0 或 ∞/∞ 吗？② 上下可导吗？③ 求导后极限存在吗？",
    standardExample: {
      heading: "例题：先验型拦下非 0/0 陷阱，再解真 0/0 极限",
      problem: "对比 lim(x→0) (1 + 2x)/(2 + x) 与 lim(x→0) (eˣ − 1 − x)/x²。",
      steps: [
        "第一题（非 0/0 陷阱）：代入 x = 0 得分子 1、分母 2 ≠ 0，直接得 1/2；若误用洛必达会错算出 2。",
        "第二题（第一次洛必达）：代入 x = 0 得 0/0，上下求导得 lim(x→0) (eˣ − 1)/(2x)。",
        "第二题（二次验型再洛必达）：再代入仍是 0/0，继续求导得 lim(x→0) eˣ/2 = 1/2。",
      ],
      takeaway: "连续多次洛必达时，每用一次前都必须重新代入确认它还是 0/0 或 ∞/∞。",
    },
    deepRigorous: {
      heading: "洛必达失效反例与转化路径",
      strictConditions: [
        "洛必达是充分非必要条件：若 lim f′(x)/g′(x) 振荡不存在，绝不能断定原极限不存在！",
        "0·∞、∞−∞、1^∞ 等未定式必须先代数变形或取对数化为 0/0 或 ∞/∞ 才能使用。",
      ],
      counterexample: "经典反例：lim(x→∞) (x + sin x)/x = 1，但上下求导后 1 + cos x 在 [0, 2] 永久振荡无极限，此时洛必达失效，应直接拆项 1 + (sin x)/x = 1。",
      extensionPrompt: "拔高思考：为什么处理 (tan x − sin x)/x³ 时，先提公因式或泰勒展开比连用三次洛必达更稳更快？",
    },
  },
  "math.calc.radical": {
    ownsModuleSections: true,
    shallowIntuition:
      "根号差 √A − c 就像把零因子锁在了根号壳里，只要上下同时乘以它的「正号搭档」√A + c，用平方差就能把根号壳敲碎，把藏在里面的 (x − a) 放出来约掉。",
    shallowChecklist: "记住「上下同乘」四个字：分子用了平方差去根号，分母一定要老实带上 (√A + c)，系数 k 也绝不能丢。",
    standardExample: {
      heading: "例题：根式 0/0 型的共轭有理化与系数守恒",
      problem: "求 lim(x → 0) (√(2x + 4) − 2) / x。",
      steps: [
        "第一步（验型）：代入 x = 0 得 (√4 − 2)/0 = 0/0。",
        "第二步（上下同乘共轭）：分子分母同乘 (√(2x + 4) + 2)，分子由平方差化为 (2x + 4) − 4 = 2x。",
        "第三步（约分代入）：在 x ≠ 0 约去 x 得 2 / (√(2x + 4) + 2)，代入 x = 0 得 2 / (2 + 2) = 1/2。",
      ],
      takeaway: "系数 k = 2 留在分子，共轭和 2c = 4 留在分母，最后结果正好是 k / (2c) = 2/4 = 1/2。",
    },
    deepRigorous: {
      heading: "泰勒等价交叉验算与双根式推广",
      strictConditions: [
        "共轭项在趋近点的值 2c 必须非零，且须确保根号内表达式在趋近点附近严格非负。",
        "可用广义二项等价 (1 + u)^α − 1 ~ αu 交叉验算：√(2x+4) − 2 = 2[(1 + x/2)^(1/2) − 1] ~ 2·(1/2)·(x/2) = x/2，除以 x 得 1/2。",
      ],
      counterexample: "反例：遇到 (√(x² + 1) − x)（x → −∞）时要注意 √(x²) = |x| = −x，若错写成 +x 会把趋近 +∞ 误算成 0。",
      extensionPrompt: "拔高思考：遇到立方根 ∛(1 + 3x) − 1 时，应乘以哪三项共轭因式 (A² + AB + B²)？",
    },
  },
  "408.os.mem": {
    ownsModuleSections: true,
    shallowIntuition:
      "虚拟内存查地址就像查通讯录：TLB 是桌面的常用联系人便签，先看便签（快表命中 1 次访存）；便签没有再去翻抽屉里的完整电话本（查页表 + 读数据 = 2 次访存）；电话本里标着不在本机才去磁盘调页（缺页异常）。",
    shallowChecklist: "分清三件事：TLB 命中（1 次主存）、TLB 未命中但页表有效（2 次主存）、缺页异常（磁盘 I/O）。",
    standardExample: {
      heading: "例题：单级页表有效访存时间 EAT 计算",
      problem: "查 TLB 需 10ns、访主存需 100ns，TLB 命中率 90%（无缺页），求平均有效访存时间 EAT。",
      steps: [
        "第一步（TLB 命中分支）：查 TLB (10ns) + 读主存数据 (100ns) = 110ns。",
        "第二步（TLB 未命中分支）：查 TLB (10ns) + 访主存读页表 (100ns) + 访主存读数据 (100ns) = 210ns。",
        "第三步（加权平均）：EAT = 0.9 × 110 + 0.1 × 210 = 99 + 21 = 120ns。",
      ],
      takeaway: "TLB 未命中≠缺页！查页表只是完成地址翻译，后面还要再访一次主存拿真正的数据。",
    },
    deepRigorous: {
      heading: "多级页表、缺页率与 ASID 上下文切换",
      strictConditions: [
        "k 级页表在 TLB 未命中时需要 k 次访存查页表 + 1 次访存读数据 = (k + 1) 次主存访问。",
        "引入缺页率 p 后，未命中路径还需按缺页概率叠加磁盘换页耗时，不可把缺页与 TLB 未命中混为一个概率。",
      ],
      counterexample: "反例：带 ASID（进程地址空间标识）的 TLB 在进程切换时无需全量清空表项，避免“冷启动”连串 TLB miss。",
      extensionPrompt: "拔高思考：如果采用两级页表且 TLB 命中率 95%、缺页率 0.01%（缺页耗时 10ms），EAT 会增加多少？",
    },
  },
  "408.os.tlb_lru": {
    ownsModuleSections: true,
    shallowIntuition:
      "LRU 就像书桌上只能放两本书：每次你重新翻了一下桌上的旧书，就要把它挪到最上面表示「刚刚用过」；新书进来桌满时，扔掉的是压在最底下最久没翻过的那本，而不是最早买来的那本。",
    shallowChecklist: "每次 TLB hit 必须立刻更新该页的「最近使用时间」；首次访问空槽里的已映射页叫 walk（不是 hit 也不是 fault）。",
    standardExample: {
      heading: "例题：2 槽 LRU 快表逐次状态追踪",
      problem: "空 2 槽 LRU 快表依次访问已映射虚页 A → B → A → C，写出每步状态（hit / walk）与淘汰项。",
      steps: [
        "第 1 步访 A：快表空，走页表装入 [A]（状态：walk）。",
        "第 2 步访 B：快表未满，走页表装入 [A, B]，最近用过顺序为 B > A（状态：walk）。",
        "第 3 步访 A：命中！关键动作——刷新 A 的新鲜度，现在顺序变为 A > B（状态：hit）。",
        "第 4 步访 C：快表满，淘汰最久未用的 B（不是 A！），槽位变为 [A, C]（状态：walk）。",
      ],
      takeaway: "对比 FIFO：若第 3 步忘了刷新 A 的时间戳，第 4 步就会错把热页 A 踢出去。",
    },
    deepRigorous: {
      heading: "硬件近似 LRU（Clock / 改进 Clock）与栈算法证明",
      strictConditions: [
        "精确 LRU 需硬件维护访问时间戳或双向链表，开销大，真实 OS 常以 Clock（二次机会）或老化寄存器近似。",
        "因为任意时刻前 k 个最近访问页必然是前 k+1 个最近访问页的子集，LRU 严格满足栈包含性质。",
      ],
      counterexample: "反例：大数组顺序循环扫描（工作集容量 N > 物理帧数 M）时，LRU 会出现每步都把马上要用的最老页踢掉的「全失配抖动」。",
      extensionPrompt: "拔高思考：比较改进型 Clock（使用位 A + 修改位 M）的四轮扫描优先级顺序。",
    },
  },
  "408.os.belady": {
    ownsModuleSections: false,
    shallowIntuition:
      "直觉上给电脑多加内存条应该更少卡顿，但 FIFO（只按排队先后不管热不热）是个傻规则：多给 1 个格子反而可能刚好把下一秒要用的热页错开节奏踢走，导致缺页次数不降反升——这就是 Belady 异常。",
    shallowChecklist: "记住铁律：OPT 和 LRU 满足「大内存永远包含小内存里的页」，永不出现 Belady 异常；FIFO 会出现。",
    standardExample: {
      heading: "例题：用经典 12 步序列现场复现 FIFO 的 Belady 异常",
      problem: "对页面访问序列 1, 2, 3, 4, 1, 2, 5, 1, 2, 3, 4, 5，比较 FIFO 在 3 帧与 4 帧下的缺页次数。",
      steps: [
        "第一步（3 帧 FIFO）：按先入先出模拟 12 次访问，命中发生在第 5(1)、6(2) 和第 12(5) 步以外——实际命中 3 次，总缺页 9 次。",
        "第二步（4 帧 FIFO）：前 4 步装满 {1,2,3,4}，第 5、6 步全命中；但第 7 步访 5 踢掉 1 后，引发第 8(1)、9(2)、10(3)、11(4)、12(5) 连续 5 次连环缺页！总缺页飙升到 10 次。",
        "第三步（对比 LRU）：同一序列用 LRU，3 帧缺页 10 次、4 帧缺页降到 8 次，严格单调不增。",
      ],
      takeaway: "4 帧 FIFO 缺页 10 次 > 3 帧 FIFO 缺页 9 次，根因是 FIFO 在第 7 步后驻留集 {2,3,4,5} 不再包含 3 帧时的关键热页集合。",
    },
    deepRigorous: {
      heading: "栈算法包含性质的严格判据",
      strictConditions: [
        "设 M_n(t) 为分配 n 个物理帧在时刻 t 的驻留页集合。若对任意访问序列和任意时刻均有 M_n(t) ⊆ M_{n+1}(t)，则该算法称为栈算法。",
        "栈算法保证：凡在 n 帧下命中的页，在 n+1 帧下必然命中，因此缺页次数关于 n 严格单调非增，免疫 Belady 异常。",
      ],
      counterexample: "反例：Clock（二次机会）算法虽然参考访问位，但本质仍依赖循环队列指针位置，不满足栈包含性质，某些构造序列上同样可能出现 Belady 异常。",
      extensionPrompt: "拔高思考：为什么说「淘汰优先级只依赖访问历史排序、不依赖物理帧数 n」是成为栈算法的核心特征？",
    },
    microCheck: {
      drillId: "atom-belady-1",
      prompt: "对经典序列 1,2,3,4,1,2,5,1,2,3,4,5，把物理帧从 3 增至 4 时，哪种算法会出现缺页反而增加的 Belady 异常？",
      stemDisplay: "3 帧 → 4 帧：Belady 异常与栈包含性质",
      options: [
        { id: "fifo", label: "FIFO（3 帧 9 次缺页 → 4 帧 10 次缺页），因不满足栈包含性质" },
        { id: "lru", label: "LRU，因为 LRU 会频繁更新访问顺序" },
        { id: "opt", label: "OPT，因为最佳置换依赖未来序列" },
      ],
      correctId: "fifo",
      explain: "OPT 与 LRU 严格满足栈包含性质 M(n) ⊆ M(n+1)，永不出现 Belady 异常；FIFO 在 12 步经典序列上 3 帧缺 9 次、4 帧缺 10 次。",
    },
  },
  "408.os.fifo_lru_diff": {
    ownsModuleSections: false,
    shallowIntuition:
      "FIFO 只看「谁来得最早」（像排队买奶茶，先来的先走，不管你是不是常客）；LRU 看「谁最久没被翻牌」（常客每次来都会重新排到队尾保命）。",
    shallowChecklist: "手算对比表时，FIFO 命中后队列绝对不动；LRU 命中后必须把命中的那一页立刻抽出来放到最新端。",
    standardExample: {
      heading: "例题：同一 3 帧序列下 FIFO 与 LRU 的首次分叉点",
      problem: "3 个物理页框初始为空，访问序列为 A, B, C, A, D，找出 FIFO 与 LRU 第一次淘汰不同页面的时刻。",
      steps: [
        "第 1–3 步（A, B, C）：两者完全一致，均缺页 3 次，内存装入 [A, B, C]。",
        "第 4 步（再访 A）：两者都命中！但内部状态在此分叉——FIFO 队列保持 [A(最老), B, C] 不变；LRU 把 A 刷成最新，队列变为 [B(最久未用), C, A]。",
        "第 5 步（访 D）：FIFO 踢掉刚用过的热页 A，剩 [B, C, D]；LRU 踢掉最久未用的 B，剩 [C, A, D]。",
      ],
      takeaway: "FIFO 与 LRU 差异的唯一来源，就是「命中那一拍是否刷新新鲜度」。",
    },
    deepRigorous: {
      heading: "工作集局部性与抖动界限",
      strictConditions: [
        "当程序具有强时间局部性（热页反复命中）时，LRU 显著优于 FIFO；当访问序列为纯周期大循环（长度 = 帧数 + 1）时，两者均退化为 100% 缺页。",
        "手画 408 置换表时务必在每一列标明「当前队首待淘汰页」，防止跳步算错缺页率。",
      ],
      counterexample: "反例：访问序列 1, 2, 3, 4, 1, 2, 3, 4 在 3 帧下，无论 FIFO 还是 LRU 缺页率都是 100%（周期 4 > 3 帧）。",
      extensionPrompt: "拔高思考：为什么在 3 帧下给序列加上少量热页（如 1,2,3,1,4,1,2）就能立刻拉开 LRU 与 FIFO 的缺页率差距？",
    },
    microCheck: {
      drillId: "atom-fifo-lru-1",
      prompt: "3 帧内存依次访问 A, B, C, A, D。第 5 步访问 D 时，FIFO 与 LRU 分别淘汰哪一页？",
      stemDisplay: "3 帧对比：A → B → C → A → D",
      options: [
        { id: "a_vs_b", label: "FIFO 淘汰 A（最早载入）；LRU 淘汰 B（第 4 步 A 命中已刷新）" },
        { id: "both_a", label: "FIFO 和 LRU 都淘汰 A" },
        { id: "b_vs_a", label: "FIFO 淘汰 B；LRU 淘汰 A" },
      ],
      correctId: "a_vs_b",
      explain: "第 4 步命中 A 时，FIFO 不改载入顺序所以第 5 步踢 A；LRU 刷新 A 的最近使用时间，所以最久未用的是 B。",
    },
  },
  "408.net.tcp": {
    ownsModuleSections: true,
    shallowIntuition:
      "TCP 拥塞控制就像开车试探限速：刚开始每过一轮速度翻倍（慢启动）；过了安全阈值就每次慢慢加 1（拥塞避免）；如果只是偶发丢包（收到 3 个重复 ACK），减速一半继续稳开（快恢复）；如果彻底堵死超时了（RTO），直接踩死刹车从 1 重新起步。",
    shallowChecklist: "408 必背分界线：3 个重复 ACK → ssthresh = cwnd/2、进快恢复；RTO 超时 → ssthresh = cwnd/2、cwnd 强制归 1。",
    standardExample: {
      heading: "例题：对比 3-DupACK 与 RTO 超时的窗口演进",
      problem: "当前 cwnd = 12 MSS、ssthresh = 16 MSS。分别写出发生「3 个重复 ACK」与「RTO 超时」后的新 ssthresh 与 cwnd。",
      steps: [
        "共同动作：两种丢包都将慢启动阈值设为当前拥塞窗口的一半：ssthresh = max(⌊12/2⌋, 2) = 6 MSS（绝不是旧 ssthresh 16 的一半！）。",
        "情况一（3 个重复 ACK · TCP Reno）：进入快恢复，cwnd = ssthresh = 6 MSS（RFC 5681 膨胀阶段记为 ssthresh + 3 = 9 MSS），退出恢复后 cwnd = 6 MSS 线性增长。",
        "情况二（RTO 超时）：说明网络重度拥塞，cwnd 必须强制重置为 1 MSS 重新慢启动（1 → 2 → 4 → 6 → 7…）。",
      ],
      takeaway: "「阈值看当前 cwnd 的一半」，「超时必归 1，三冗余进快恢复」。",
    },
    deepRigorous: {
      heading: "RFC 5681 精确细节与常见题库口径差异",
      strictConditions: [
        "新 ssthresh 基准永远是当前 cwnd（或 FlightSize）的一半，而不是旧 ssthresh 的一半，且下限为 2 MSS。",
        "国内 408 教材（谢希仁口径）常记快恢复起点为 cwnd = ssthresh 直接线性 +1；RFC 5681 标准还区分了快恢复期内每收一个 DupACK 膨胀 +1 MSS、退出时回落至 ssthresh。",
      ],
      counterexample: "反例：把「cwnd = 12, ssthresh = 16 遇 RTO 超时」误算成 ssthresh = 8（拿旧阈值折半）或误令 cwnd = 6（忘了超时必须归 1）。",
      extensionPrompt: "拔高思考：如果同一窗口内同时丢了 2 个分组，经典 TCP Reno 为什么会两次折半 cwnd，而 NewReno 如何解决？",
    },
  },
  "408.net.newreno": {
    ownsModuleSections: false,
    shallowIntuition:
      "如果一趟货车里同时丢了两件包裹，普通 Reno 补发完第一件收到「部分签收」就以为万事大吉退出了快恢复，结果第二件包裹被迫再降速甚至超时；NewReno 聪明在于记住了这趟车的「最末编号（recover）」，没全部签收前绝不提前退出快恢复！",
    shallowChecklist: "识别 NewReno 关键点：快恢复期间收到「部分确认（Partial ACK）」不退出快恢复，而是立刻重传下一个未确认段。",
    standardExample: {
      heading: "例题：同一窗口双包丢失下 Reno 与 NewReno 行为对比",
      problem: "发送窗口发出序号 1–6，其中包 2 和包 4 同时丢失。收到 3 个针对包 1 的重复 ACK 进入快恢复（记录 recover = 6），重传包 2 后收到 ACK=4（部分确认），NewReno 如何动作？",
      steps: [
        "第一步（判断 ACK 类型）：收到的 ACK = 4 推进了确认号，但仍小于恢复点 recover = 6，属于「部分确认（Partial ACK）」。",
        "第二步（NewReno 动作）：保持在快恢复阶段不退出，立刻重传包 4，并把 cwnd 扣减刚确认的新数据量后补加 1 MSS。",
        "第三步（退出条件）：直到收到确认号覆盖 recover = 6 的完整确认（Full ACK），才退出快恢复并令 cwnd = ssthresh 进入拥塞避免。",
      ],
      takeaway: "部分确认（Partial ACK < recover）→ 继续留在快恢复并立即补发下一丢失段，避免二次减半或 RTO 超时。",
    },
    deepRigorous: {
      heading: "RFC 6582 恢复点机制与 SACK 对比",
      strictConditions: [
        "进入快恢复时锁定变量 recover = 当前已发送的最高字节序号。",
        "仅当新 ACK ≥ recover 时才判定本轮丢包全部修复并退出快恢复；Partial ACK 只重传不重置 ssthresh。",
      ],
      counterexample: "反例：经典 Reno 在收到 ACK = 4 时立刻退出快恢复，导致后续包 4 丢失要么再次触发 3-DupACK 把 ssthresh 二次腰斩，要么在剩余包不足 3 个时被迫死等 RTO 超时。",
      extensionPrompt: "拔高思考：有了 TCP SACK（选择确认）选项后，发送方为什么连一个 RTT 都不用等就能一次知道包 2 和包 4 都丢了？",
    },
    microCheck: {
      drillId: "atom-newreno-1",
      prompt: "TCP NewReno 进入快恢复（recover = 6）后，重传首个丢失段收到 ACK = 4（部分确认）。下一步应该怎么做？",
      stemDisplay: "TCP NewReno · Partial ACK (4 < recover = 6)",
      options: [
        { id: "stay", label: "留在快恢复不退出，立即重传下一个丢失段（包 4），直到 ACK 覆盖 recover" },
        { id: "exit", label: "立刻退出快恢复，重新把 ssthresh 减半" },
        { id: "reset1", label: "立刻把 cwnd 归 1 重跑慢启动" },
      ],
      correctId: "stay",
      explain: "NewReno 的核心改进就是面对 Partial ACK（< recover）绝不提前退出快恢复，而是继续重传下一丢失段直到 Full ACK 到达。",
    },
  },
  "408.ds.stack": {
    ownsModuleSections: true,
    shallowIntuition:
      "顺序栈就像一摞只能从最上面放盘子、拿盘子的弹簧托盘（后进先出 LIFO）。写代码前先盯死一个约定：栈空时 top 是 −1（先挪指针再放盘子）还是 0（先放盘子再挪指针），两条规矩千万别混着用。",
    shallowChecklist: "判出栈序列合不合法，只需盯住有没有「大 → 小 → 中」（312 模式）：只要大的先出去了，比它小的剩下元素必须按倒序出。",
    standardExample: {
      heading: "例题：用 312 模式秒判合法出栈序列",
      problem: "入栈顺序为 1, 2, 3, 4，判断「4, 2, 3, 1」与「3, 2, 4, 1」哪个是合法出栈序列。",
      steps: [
        "检查「4, 2, 3, 1」：4 最先出栈时，1, 2, 3 都已经在栈里且自底向上排好，弹出顺序必然是 3 → 2 → 1，不可能先出 2 再出 3（出现 4 → 2 → 3 的 312 违规），故非法！",
        "检查「3, 2, 4, 1」：压 1,2,3 → 弹 3 → 弹 2 → 压 4 → 弹 4 → 弹 1，全程合法！",
        "总合法数验证：n = 4 时卡特兰数 C₄ = C(8,4)/5 = 70/5 = 14 种。",
      ],
      takeaway: "元素 k 出栈后，所有比 k 小且尚未出栈的元素只能严格按降序弹出。",
    },
    deepRigorous: {
      heading: "top = −1 与 top = 0 边界条件对照",
      strictConditions: [
        "top 初值 = −1：栈空 top == −1，栈满 top == MaxSize − 1，进栈 data[++top] = x，出栈 x = data[top--]。",
        "top 初值 = 0：栈空 top == 0，栈满 top == MaxSize，进栈 data[top++] = x，出栈 x = data[--top]。",
      ],
      counterexample: "反例：共享栈（两栈共享数组 [0..MaxSize−1]）中，左栈 top0 = −1 向右长、右栈 top1 = MaxSize 向左长，栈满条件是 top0 + 1 == top1，绝不是 top0 == top1。",
      extensionPrompt: "拔高思考：共享栈为什么要求 top0 + 1 == top1 判满？如果写成 top0 == top1 会覆盖掉谁的数据？",
    },
    microCheck: {
      drillId: "atom-stack-1",
      prompt: "入栈顺序为 1, 2, 3, 4，以下哪个出栈序列是非法的？",
      stemDisplay: "入栈顺序：1 → 2 → 3 → 4",
      options: [
        { id: "4231", label: "4, 2, 3, 1（4 出栈后 2 不能在 3 之前出）" },
        { id: "3241", label: "3, 2, 4, 1" },
        { id: "2431", label: "2, 4, 3, 1" },
      ],
      correctId: "4231",
      explain: "4 出栈时 1, 2, 3 均已在栈内且 3 在 2 之上，不可能先弹 2 后弹 3（违反 312 禁律）。",
    },
  },
  "408.ds.linked_stack_push": {
    ownsModuleSections: false,
    shallowIntuition:
      "链栈头插就像往一串钥匙最前面加一把新钥匙：必须先把新钥匙扣在原来的第一把钥匙上（s->next = top），再把手挪到新钥匙上（top = s）。一旦手先松开旧钥匙，整串旧栈瞬间断链丢失！",
    shallowChecklist: "铁顺序：① s->next = top（先接后手）→ ② top = s（再挪栈顶），两行绝对不能写反！",
    standardExample: {
      heading: "例题：链栈头插指针顺序与断链自环现场对比",
      problem: "无头结点链栈栈顶指针为 top，现将新节点 s 压入栈顶。对比正确顺序与写反顺序的内存后果。",
      steps: [
        "正确写法：第 1 步 s->next = top（新节点先指向旧栈顶）；第 2 步 top = s（栈顶指针再指向新节点）。原链完整保留。",
        "写反灾难：若先写 top = s，此时 top 已经指向 s；紧接着写 s->next = top 等价于 s->next = s！新节点自己指向自己形成死循环自环，原来的旧链彻底泄漏失联。",
      ],
      takeaway: "链表插入的核心原则：永远先用新指针拉住旧后继，再改写旧指针（防止别名覆写）。",
    },
    deepRigorous: {
      heading: "带头结点 vs 不带头结点链栈与指针别名分析",
      strictConditions: [
        "不带头结点链栈修改 top 本身，C 函数形参必须传二级指针 Node **top（或 C++ 引用 Node *&top），否则实参不更新。",
        "带头结点链栈的头插是 s->next = head->next; head->next = s; 顺序逻辑完全相同，但无需改写 head 本身。",
      ],
      counterexample: "反例：写 void push(Node *top, int x) { s->next = top; top = s; } 在 C 语言中只改了局部变量副本，函数返回后外部栈顶依然为空！",
      extensionPrompt: "拔高思考：为什么在 408 内存虚拟机里，写反头插两行会在遍历栈时立刻触发无限环（cycle）检测？",
    },
    microCheck: {
      drillId: "atom-linked-push-1",
      prompt: "无头结点链栈压入新节点 s，若写反成「top = s; s->next = top;」，内存里会发生什么？",
      stemDisplay: "错误代码：top = s; s->next = top;",
      options: [
        { id: "self_loop", label: "s->next 指向了自己（自环），原来的旧链表全部断链丢失" },
        { id: "ok", label: "两行顺序无关，都能正确入栈" },
        { id: "null_deref", label: "立刻触发空指针解引用崩溃" },
      ],
      correctId: "self_loop",
      explain: "先执行 top = s 后，top 与 s 成为同一节点的别名，下一行 s->next = top 会让 s 指向自己并丢弃全部旧节点。",
    },
  },
  "408.ds.linked_stack_pop": {
    ownsModuleSections: false,
    shallowIntuition:
      "链栈出栈就像拆走最上面一节火车车厢：先确认列车不是空的（判空 head == NULL），再把车头指针挪到第二节车厢（head = u->next）并记下要拿走的货物，最后才能把旧车厢送进废品站（free(u)）。如果先拆成废品再读它的下一节，就是严重的释放后使用（UAF）！",
    shallowChecklist: "出栈四步铁律：① 判空 head == NULL → ② u = head 取值 → ③ head = u->next 挪顶 → ④ free(u) 释放。",
    standardExample: {
      heading: "例题：链栈出栈防 UAF（Use-After-Free）与空栈保护",
      problem: "写出无头结点链栈（栈顶指针 head）出栈的安全 4 步，并说明为什么不能把 free(u) 放在 head = u->next 之前。",
      steps: [
        "第 1 步（判空保护）：if (head == NULL) return false; 防止空栈解引用崩毁。",
        "第 2 步（暂存节点与数据）：Node *u = head; *out = u->val; 先拿到待删节点指针与数据。",
        "第 3 步（先挪栈顶再释放）：head = u->next; 此时新栈顶已经安全指向下一节点。",
        "第 4 步（安全释放）：free(u); 并在需要时将局部指针置 NULL，零内存泄漏且零 UAF。",
      ],
      takeaway: "只要在 free(u) 之后再去读 u->val 或 u->next，就构成悬空指针释放后使用（UAF）未定义行为。",
    },
    deepRigorous: {
      heading: "悬空指针、内存泄漏与单节点出栈边界",
      strictConditions: [
        "free(u) 不会自动把 u 置为 NULL，也不保证立刻清零堆内存——测试环境里“偶尔没崩”不代表合法，属于高危未定义行为（UB）。",
        "栈中仅剩最后一个节点时，u->next == NULL，执行 head = u->next 后栈顶 head（亦常记作 top）自然归 NULL，不需要额外特判分支。",
      ],
      counterexample: "反例：只写 head = head->next 却忘了暂存旧节点并 free(u)，不会立刻崩溃，但每次出栈都造成永久内存泄漏。",
      extensionPrompt: "拔高思考：在 408 内存虚拟机里，如何通过释放后将堆块标记为 FREED 并在后续读 u->next 时第一时间抓出 UAF？",
    },
    microCheck: {
      drillId: "atom-linked-pop-1",
      prompt: "链栈出栈代码写成「Node *u = head; free(u); head = u->next;」，错在哪里？",
      stemDisplay: "Node *u = head; free(u); head = u->next;",
      options: [
        { id: "uaf", label: "释放后使用（UAF）：free(u) 后再读 u->next 访问了已释放堆内存" },
        { id: "leak", label: "这会导致内存泄漏，应该多 free 一次" },
        { id: "safe", label: "只要没人立刻重新 malloc，就完全安全" },
      ],
      correctId: "uaf",
      explain: "必须在 free(u) 之前先完成 head = u->next 与读取数据；free 之后继续访问 u->next 是典型的 Use-After-Free 未定义行为。",
    },
  },
};

export function getAtomDepthProfile(atomId: string): AtomDepthProfile | null {
  return ATOM_DEPTH_PROFILES[atomId] ?? null;
}

export function buildAtomMicroDrillCard(atomId: string, subject: MicroDrillCard["subject"]): MicroDrillCard | null {
  const spec = ATOM_DEPTH_PROFILES[atomId]?.microCheck;
  if (!spec) return null;
  return {
    drillId: spec.drillId,
    sourceProblemId: spec.drillId,
    subject,
    mode: "choice",
    prompt: spec.prompt,
    stemDisplay: spec.stemDisplay,
    options: spec.options,
  };
}

export function gradeAtomMicroDrillChoice(
  atomId: string,
  drillId: string,
  choiceId: string,
): { ok: boolean; explain: string } | null {
  const spec = ATOM_DEPTH_PROFILES[atomId]?.microCheck;
  if (!spec || spec.drillId !== drillId) return null;
  return {
    ok: choiceId === spec.correctId,
    explain: spec.explain,
  };
}
