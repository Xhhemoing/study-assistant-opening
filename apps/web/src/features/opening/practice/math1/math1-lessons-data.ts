export type Math1LessonStep = Readonly<{
  title: string;
  formula?: string;
  explainZh: string;
  examTipZh?: string;
}>;

export type Math1QuickCheck = Readonly<{
  questionZh: string;
  options: readonly Readonly<{ key: "a" | "b" | "c"; text: string }>[];
  correctKey: "a" | "b" | "c";
  feedbackZh: string;
}>;

export type Math1AtomLesson = Readonly<{
  atomId: string;
  readingMinutes: number;
  hookIntuitionZh: string;
  coreBlocks: readonly Readonly<{ label: string; formula: string; noteZh: string }>[];
  workedExampleTitle: string;
  workedExampleStem: string;
  steps: readonly Math1LessonStep[];
  quickCheck: Math1QuickCheck;
  tutorChips: readonly string[];
}>;

// First worked step that reveals a method or result for a specific exercise.
export const EXAMPLE_STEPS: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  A01: { P2a: 1 }, A02: { P1a: 1, P1b: 3, P1c: 4 },
  A04: { P2a: 1, P2b: 2, P2c: 4 }, A05: { P3a: 1 },
  A06: { P3a: 1, P3b: 2, P3c: 3 }, A07: { P4a: 1, P4b: 2, P4c: 3 },
  A10: { P5a: 1 }, A11: { P5a: 1, P5b: 1, P5c: 2 }, A12: { V52: 1 },
};

export const MATH1_ATOM_LESSONS: Readonly<Record<string, Math1AtomLesson>> = {
  A01: {
    atomId: "A01",
    readingMinutes: 5,
    hookIntuitionZh:
      "想在地图上一定找到「最高峰和最低谷」，地图必须既**有边界围墙（闭集，不能把山顶挖掉）**，又**不能无限延伸到天边（有界）**。在 $\\mathbb{R}^n$ 里，闭且有界 = 紧集（compact），连续函数在非空紧集上必达最大最小值（Weierstrass 极值定理）。",
    coreBlocks: [
      {
        label: "Heine–Borel 判别",
        formula: "K \\subset \\mathbb{R}^n \\text{ compact} \\iff K \\text{ closed and bounded}",
        noteZh: "先把集合写成闭集在连续映射下的原像，再给出每个坐标绝对值的上界。",
      },
      {
        label: "开集与闭集",
        formula: "U \\text{ open} \\iff U = \\operatorname{int}(U), \\quad F \\text{ closed} \\iff \\partial F \\subset F",
        noteZh: "开集不含边界点（如 $(0,1)$）；闭集包含所有边界点（如 $g(x,y)=c$ 等式约束）。",
      },
      {
        label: "Weierstrass 极值存在",
        formula: "f \\in C(K,\\mathbb{R}),\\; K \\neq \\emptyset \\text{ compact} \\implies \\exists p,q \\in K,\\; \\forall x\\in K,\\; f(p)\\le f(x)\\le f(q)",
        noteZh: "Lagrange 乘子法前必写的第一段话：先证最值存在，再找位置！",
      },
    ],
    workedExampleTitle: "考场 0.5 分标准示范：证明椭圆 $S = \\{(x,y): x^2+4y^2=8\\}$ 上 $f(x,y)=x+2y$ 必达最值",
    workedExampleStem: "How do you justify the existence of absolute extrema of $f(x,y)=x+2y$ on $S=\\{x^2+4y^2=8\\}$?",
    steps: [
      {
        title: "Step 1 · 证非空（Nonempty）",
        formula: "(\\sqrt{8}, 0) \\in S \\implies S \\neq \\emptyset",
        explainZh: "随手代一个满足方程的具体点，1 秒证明集合非空（严谨卷常给 0.1 分）。",
      },
      {
        title: "Step 2 · 证闭集（Closed）",
        formula: "g(x,y)=x^2+4y^2 \\text{ continuous} \\implies S = g^{-1}(\\{8\\}) \\text{ is closed}",
        explainZh: "连续函数把闭集 $\\{8\\}$ 拉回来的原像一定是闭集——这是全卷最好用的万能闭集证明模板！",
      },
      {
        title: "Step 3 · 证有界（Bounded）",
        formula: "x^2+4y^2=8 \\implies |x|\\le \\sqrt{8},\\; |y|\\le \\sqrt{2} \\implies \\|(x,y)\\|\\le \\sqrt{10}",
        explainZh: "由非负项之和等于 8，立刻得到每个坐标的上界，从而整个集合装在一个有限半径的圆里。",
      },
      {
        title: "Step 4 · 套定理落锤",
        formula: "S \\text{ compact (Heine–Borel)},\\; f \\text{ continuous} \\implies \\text{Weierstrass applies}",
        explainZh: "点名 Heine–Borel + Weierstrass 两个定理名，0.5 分稳稳全拿！",
        examTipZh: "千万别只写“因为是椭圆所以有最值”，不写 closed & bounded 必扣分。",
      },
    ],
    quickCheck: {
      questionZh: "以下哪句话对 $\\mathbb{R}^n$ 中任意子集 $K$ 恒成立？",
      options: [
        { key: "a", text: "只要 $K$ 有界，就一定紧" },
        { key: "b", text: "$K$ 闭且有界，就一定紧" },
        { key: "c", text: "$K$ 是闭集，则其补集一定无界" },
      ],
      correctKey: "b",
      feedbackZh: "选 B。$(0,1)$ 有界但不紧。单位开球 $B(0,1)$ 的补集是闭集，而这个闭集的补集有界。",
    },
    tutorChips: [
      "为什么闭集在连续函数下的原像是闭集？用通俗例子讲讲",
      "如果约束是 x²-y²=1（双曲线），还紧吗？怎么判断？",
      "开集、闭集、边界的常见选择题反例有哪些？",
    ],
  },

  A02: {
    atomId: "A02",
    readingMinutes: 6,
    hookIntuitionZh:
      "把 $z = f(x,y)$ 想象成一座山：**梯度 $\\nabla f(p)$** 就是你在点 $p$ 处**最陡上坡的指南针**；往任意单位方向 $u$ 迈步的坡度（方向导数），就是指南针在该方向的分量 $\\nabla f(p)\\cdot u$；而**等高线（level curve）**上高度不变，所以等高线切线必然与最陡方向 $\\nabla f(p)$ 垂直！",
    coreBlocks: [
      {
        label: "梯度与方向导数",
        formula: "D_u f(p) = \\nabla f(p) \\cdot u, \\quad u = \\frac{v}{\\|v\\|} \\;(\\|u\\|=1)",
        noteZh: "要求 $f$ 在 $p$ 处可微，且 $v\\ne 0$。例如 $v=(1,-1)$ 要先除以长度 $\\sqrt{2}$。",
      },
      {
        label: "最大增长方向与最大坡度",
        formula: "D_u f(p) = \\|\\nabla f(p)\\|\\cos\\theta \\le \\|\\nabla f(p)\\|, \\quad u_{\\max} = \\frac{\\nabla f(p)}{\\|\\nabla f(p)\\|}",
        noteZh: "梯度非零时，由 Cauchy–Schwarz，沿梯度同向取得最大值。若可微且梯度为零，所有单位方向导数均为零，最大方向不唯一。",
      },
      {
        label: "正则等值线与切线方程",
        formula: "f \\in C^1,\\; f(p)=c,\\; \\nabla f(p)\\neq 0 \\implies \\nabla f(p)\\cdot (X-p) = 0",
        noteZh: "只要 $f\\in C^1$ 且该点梯度非零，由隐函数定理（正则值定理），等值线光滑且法向量就是 $\\nabla f(p)$。",
      },
    ],
    workedExampleTitle: "手把手拆解模拟卷 P1：$f(x,y)=x^2+xy+2y^2$ 在 $p=(1,1)$",
    workedExampleStem: "求 $\\nabla f(1,1)$、沿 $(1,-1)$ 方向导数、最大增长单位方向、以及等值线 $f(x,y)=4$ 在 $p$ 的切线。",
    steps: [
      {
        title: "Step 1 · 算偏导得梯度（顺便声明可微性）",
        formula: "\\nabla f(x,y) = (2x+y,\\; x+4y) \\implies \\nabla f(1,1) = (3,5)",
        explainZh: "$f$ 是多项式，所以 $f \\in C^\\infty(\\mathbb{R}^2)$，处处可微——这样才能合法使用 $D_u f = \\nabla f \\cdot u$！",
      },
      {
        title: "Step 2 · 方向向量务必先单位化！",
        formula: "u = \\frac{(1,-1)}{\\sqrt{1^2+(-1)^2}} = \\left(\\frac{1}{\\sqrt{2}}, -\\frac{1}{\\sqrt{2}}\\right) \\implies D_u f(1,1) = \\frac{3-5}{\\sqrt{2}} = -\\sqrt{2}",
        explainZh: "直接点积 $(3,5)\\cdot(1,-1)=-2$ 会直接扣分，必须除以模长 $\\sqrt{2}$。",
        examTipZh: "负号说明往 $(1,-1)$ 方向走是在下坡。",
      },
      {
        title: "Step 3 · 最大增长方向（单位化！）与最大变化率",
        formula: "\\|\\nabla f(1,1)\\| = \\sqrt{3^2+5^2} = \\sqrt{34}, \\quad u_{\\max} = \\left(\\frac{3}{\\sqrt{34}}, \\frac{5}{\\sqrt{34}}\\right)",
        explainZh: "记得写一句 Justify：By Cauchy–Schwarz, $|\\nabla f(p)\\cdot u| \\le \\|\\nabla f(p)\\|\\|u\\| = \\sqrt{34}$，等号在 $u$ 与 $\\nabla f(p)$ 同向时成立。",
      },
      {
        title: "Step 4 · 验正则性 + 写切线方程",
        formula: "f(1,1)=4,\\; \\nabla f(1,1)=(3,5)\\neq(0,0) \\implies 3(x-1)+5(y-1)=0 \\;(3x+5y=8)",
        explainZh: "缺一不可：先验点确实在等值线上 ($f(1,1)=4$)，再验 $\\nabla f(1,1)\\neq (0,0)$ 证正则，最后用法向量垂直切向量写出切线！",
      },
    ],
    quickCheck: {
      questionZh: "若 $\\nabla f(p) = (3, 4)$，问沿向量 $v = (0, 2)$ 的方向导数是多少？",
      options: [
        { key: "a", text: "$8$" },
        { key: "b", text: "$4$" },
        { key: "c", text: "$5$" },
      ],
      correctKey: "b",
      feedbackZh: "选 B！先把 $v=(0,2)$ 单位化成 $u=(0,1)$，再点积 $(3,4)\\cdot(0,1)=4$。",
    },
    tutorChips: [
      "为什么梯度一定垂直于等值线？用链式法则证明一下",
      "如果某点梯度是 (0,0)，等值线会发生什么（为什么不正则）？",
      "可微、连续、偏导存在三者之间谁能推谁？",
    ],
  },

  A03: {
    atomId: "A03",
    readingMinutes: 5,
    hookIntuitionZh:
      "找无约束极值就像摸黑找碗底、山顶或马鞍：第一步找**水平平地**（驻点 $\\nabla f = 0$）；第二步看各个方向是**全往上翘（碗底=极小）**、**全往下弯（山顶=极大）**，还是**一头翘一头弯（马鞍=鞍点）**——二阶 Hessian 矩阵行列式 $\\Delta$ 就是干这个的！",
    coreBlocks: [
      {
        label: "Fermat 必要条件（先找驻点）",
        formula: "\\nabla f(p) = (f_x(p), f_y(p)) = (0,0)",
        noteZh: "千万别没验驻点就直接算 Hessian！非驻点算 $\\Delta$ 毫无意义。",
      },
      {
        label: "二维 Hessian 判别法",
        formula: "\\Delta = f_{xx}f_{yy} - f_{xy}^2",
        noteZh: "$\\Delta>0, f_{xx}>0 \\Rightarrow$ 极小；$\\Delta>0, f_{xx}<0 \\Rightarrow$ 极大；$\\Delta<0 \\Rightarrow$ 鞍点；$\\Delta=0$ 无结论（需配方/试路径）。",
      },
    ],
    workedExampleTitle: "拆解模拟卷 Q3：$f(x,y)=x^2+2y^2-2x+4y$ 在 $(1,-1)$ 的性态",
    workedExampleStem: "Classify the stationary point $(1,-1)$ of $f(x,y)=x^2+2y^2-2x+4y$.",
    steps: [
      {
        title: "Step 1 · 检验确实是驻点",
        formula: "f_x = 2x-2 = 0,\\; f_y = 4y+4 = 0 \\implies (x,y)=(1,-1)",
        explainZh: "令两个偏导同时为 0，确认 $(1,-1)$ 是唯一驻点。",
      },
      {
        title: "Step 2 · 算二阶偏导组成 Hessian 矩阵",
        formula: "H_f(1,-1) = \\begin{pmatrix} 2 & 0 \\\\ 0 & 4 \\end{pmatrix}, \\quad \\Delta = 2\\times 4 - 0^2 = 8 > 0",
        explainZh: "$\\Delta = 8 > 0$ 且 $f_{xx} = 2 > 0$，说明矩阵正定，曲面像开口朝上的碗！",
      },
      {
        title: "Step 3 · 顺手配方秒验证（还能看全局极小）",
        formula: "f(x,y) = (x-1)^2 + 2(y+1)^2 - 3 \\ge -3",
        explainZh: "配方直接看出在 $(1,-1)$ 处不仅局部极小，还是全局最小值 $-3$！",
      },
    ],
    quickCheck: {
      questionZh: "若在驻点 $p$ 处算得 $f_{xx}=2, f_{yy}=1, f_{xy}=3$，该点是什么点？",
      options: [
        { key: "a", text: "局部极小点（因为 $f_{xx}>0$）" },
        { key: "b", text: "鞍点（因为 $\\Delta = 2\\cdot 1 - 9 = -7 < 0$）" },
        { key: "c", text: "无法判断" },
      ],
      correctKey: "b",
      feedbackZh: "选 B！不能只看 $f_{xx}>0$，必须算 $\\Delta = f_{xx}f_{yy}-f_{xy}^2 = -7 < 0$，所以是鞍点。",
    },
    tutorChips: [
      "为什么 Δ=0 时 Hessian 失效？举两个反例对比一下",
      "三维函数 f(x,y,z) 怎么用顺序主子式判断正定/负定？",
    ],
  },

  A04: {
    atomId: "A04",
    readingMinutes: 6,
    hookIntuitionZh:
      "Lagrange 乘子法的几何秘密只有一句话：**当你被限制在轨道 $g(x,y)=c$ 上走时，只要目标等高线还「斜穿过」轨道，你往前或往后挪一点就能让 $f$ 更大或更小；只有当等高线与轨道「相切」时才可能是极值——相切 ⇔ 两者的法向量平行 ⇔ $\\nabla f = \\lambda \\nabla g$！**",
    coreBlocks: [
      {
        label: "适用前提（正则性检验！）",
        formula: "f,g \\in C^1, \\quad \\nabla g(x,y) \\neq (0,0) \\text{ on } S = \\{g=c\\}",
        noteZh: "若轨道上存在 $\\nabla g=0$ 的奇点，Lagrange 方程会漏掉它，必须单独加入候选集！",
      },
      {
        label: "Lagrange 方程组",
        formula: "\\nabla f(x,y) = \\lambda \\nabla g(x,y), \\quad g(x,y) = c",
        noteZh: "解出所有候选点（含 $\\pm$ 对称点！）后，代入原函数 $f$ 比大小直接定最大最小值。",
      },
    ],
    workedExampleTitle: "手把手拆解模拟卷 P2：$f(x,y)=x+2y$ 在椭圆 $x^2+4y^2=8$ 上的最值",
    workedExampleStem: "Find the absolute max and min of $f(x,y)=x+2y$ on $S=\\{x^2+4y^2=8\\}$.",
    steps: [
      {
        title: "Step 1 · 先验存在性（Weierstrass）与正则性（Lagrange 前提）",
        formula: "\\nabla g(x,y) = (2x, 8y) = (0,0) \\iff (x,y)=(0,0) \\notin S",
        explainZh: "先按 A01 证 $S$ 紧集得最值存在，再证明 $S$ 上处处 $\\nabla g \\neq (0,0)$，确保 Lagrange 乘子法无遗漏！",
      },
      {
        title: "Step 2 · 列方程组并巧妙消元",
        formula: "1 = 2\\lambda x, \\quad 2 = 8\\lambda y, \\quad x^2+4y^2=8",
        explainZh: "由第一式知 $\\lambda \\neq 0$，于是 $x = \\frac{1}{2\\lambda}$、$y = \\frac{1}{4\\lambda}$，立刻看出 $x = 2y$！",
      },
      {
        title: "Step 3 · 代回约束解出全部候选点（别丢负号！）",
        formula: "(2y)^2 + 4y^2 = 8 \\implies 8y^2 = 8 \\implies y = \\pm 1 \\implies (2,1) \\text{ 和 } (-2,-1)",
        explainZh: "开方一定有正负两个解！漏掉 $(-2,-1)$ 就会把最小值整块丢掉。",
      },
      {
        title: "Step 4 · 代回目标函数比大小定锤",
        formula: "f(2,1) = 4 \\text{ (absolute max)}, \\quad f(-2,-1) = -4 \\text{ (absolute min)}",
        explainZh: "因已证绝对最值必在候选点中达到，直接比较数值即可，无需算带约束的二阶 Hessian！",
      },
    ],
    quickCheck: {
      questionZh: "在紧闭圆盘 $x^2+y^2 \\le 4$（含内部+边界）求绝对最值时，正确做法是？",
      options: [
        { key: "a", text: "只对边界 $x^2+y^2=4$ 用 Lagrange 乘子法即可" },
        { key: "b", text: "内部求 $\\nabla f=0$ 的驻点 + 边界用 Lagrange，合在一起比大小" },
        { key: "c", text: "只求内部 $\\nabla f=0$ 的驻点" },
      ],
      correctKey: "b",
      feedbackZh: "选 B！不等式闭区域必须拆成「内部无约束驻点」+「边界 Lagrange 候选点」合并比大小。",
    },
    tutorChips: [
      "解 Lagrange 方程组时，什么情况容易漏掉 λ=0 的分支？",
      "如果题目是 3 个变量 x,y,z 在球面上，步骤有什么变化？",
    ],
  },

  A05: {
    atomId: "A05",
    readingMinutes: 5,
    hookIntuitionZh:
      "Riemann 积分是「把 $x$ 轴切碎竖着量面积」，遇到处处跳来跳去的 Dirichlet 函数就量不出来；**Lebesgue 积分**聪明在于「按函数值高度横着数」，而且**零测集（比如所有有理数 $\\mathbb{Q}$、一条平面曲线、区域的边界线）面积为 0，改几个零测集上的值完全不影响积分！**",
    coreBlocks: [
      {
        label: "零测集与几乎处处相等",
        formula: "m(\\mathbb{Q}) = 0 \\implies \\int_{[0,1]} \\mathbf{1}_{\\mathbb{Q}}\\,dm = 0 \\text{（但非 Riemann 可积）}",
        noteZh: "实数轴上的可数集（如 $\\mathbb{Q}$）长度为零。平面中的可数集和光滑曲线面积为零。",
      },
      {
        label: "考场万能可积性证明模板",
        formula: "f \\text{ continuous on compact } D \\implies f \\text{ measurable and bounded on } m(D)<\\infty \\implies f \\in L^1(D)",
        noteZh: "模拟卷 P3(a) 必背理由：连续 ⇒ 可测且在紧集上有界 $|f|\\le M$，而 $D$ 有界故测度有限，所以 $\\iint_D |f| \\le M\\cdot m(D) < \\infty$，即 Lebesgue 可积！",
      },
    ],
    workedExampleTitle: "秒懂模拟卷 Q5 与 P3(a) 的得分关键",
    workedExampleStem: "Why is $f(x,y)=x+y$ Lebesgue integrable on $D=\\{0\\le x\\le 1, x^2\\le y\\le x\\}$?",
    steps: [
      {
        title: "Step 1 · 指出 $D$ 是紧集（闭且有界）",
        formula: "D \\subset [0,1]\\times[0,1] \\implies D \\text{ compact and measurable, } m(D) \\le 1 < \\infty",
        explainZh: "只要把 $D$ 框进一个有限矩形 $[0,1]^2$，测度立刻有限。",
      },
      {
        title: "Step 2 · 指出被积函数连续 ⇒ 有界可测",
        formula: "|x+y| \\le 1+1 = 2 \\text{ on } D \\implies \\iint_D |x+y|\\,dx\\,dy \\le 2\\cdot m(D) \\le 2 < \\infty",
        explainZh: "写完这两行，就严格证明了 $f \\in L^1(D)$（Lebesgue integrable），后面才能放心用 Fubini 定理！",
      },
    ],
    quickCheck: {
      questionZh: "把一个二元连续函数在区域 $D$ 的边界 $\\partial D$（光滑曲线）上的值全改成 999，它的二重 Lebesgue 积分会变吗？",
      options: [
        { key: "a", text: "会变大" },
        { key: "b", text: "不变，因为光滑曲线在 $\\mathbb{R}^2$ 中是零测集" },
        { key: "c", text: "变得不可积" },
      ],
      correctKey: "b",
      feedbackZh: "选 B！这正是 P4(b) 换元定理允许「忽略零测边界」的底层原理。",
    },
    tutorChips: [
      "为什么 Dirichlet 函数不是 Riemann 可积的？用上和/下和讲一下",
      "除了有理数集，还有哪些集合在 R² 中是零测集？",
    ],
  },

  A06: {
    atomId: "A06",
    readingMinutes: 5,
    hookIntuitionZh:
      "**Fubini 定理**把二维面积分变成「先切细条、再把细条加起来」的两次一维积分。画图定限的唯一口诀：**外层变量写死常数范围，内层变量画一条平行于内轴的射线，从「穿入曲线」积到「穿出曲线」**！",
    coreBlocks: [
      {
        label: "Fubini 定理前提与结论",
        formula: "f \\in L^1(D) \\implies \\iint_D f = \\int_a^b\\!\\left(\\int_{\\varphi_1(x)}^{\\varphi_2(x)} f\\,dy\\right)dx = \\int_c^d\\!\\left(\\int_{\\psi_1(y)}^{\\psi_2(y)} f\\,dx\\right)dy",
        noteZh: "使用 Fubini 前必须先按 A05 确认 $f \\in L^1(D)$（或非负用 Tonelli）。",
      },
    ],
    workedExampleTitle: "手把手拆解模拟卷 P3：$y=x^2$ 与 $y=x$ 围成区域上的 $\\iint_D (x+y)\\,dx\\,dy$",
    workedExampleStem: "Express $\\iint_D (x+y)\\,dx\\,dy$ in both orders and evaluate it.",
    steps: [
      {
        title: "Step 1 · 求交点并比上下",
        formula: "x^2 = x \\implies x(x-1)=0 \\implies (0,0) \\text{ 和 } (1,1)",
        explainZh: "在 $(0,1)$ 区间内，$x > x^2$（比如 $0.5 > 0.25$），所以直线 $y=x$ 在上，抛物线 $y=x^2$ 在下！",
      },
      {
        title: "Step 2 · 两种次序定限（先 y 后 x vs 先 x 后 y）",
        formula: "\\int_0^1\\!\\int_{x^2}^{x} (x+y)\\,dy\\,dx = \\int_0^1\\!\\int_{y}^{\\sqrt{y}} (x+y)\\,dx\\,dy",
        explainZh: "横着画水平射线：左边穿入 $x=y$，右边穿出 $x=\\sqrt{y}$（因为 $x\\ge 0$）。",
      },
      {
        title: "Step 3 · 算定积分拿稳精确分数",
        formula: "\\int_0^1 \\left(x(x-x^2) + \\frac{x^2-x^4}{2}\\right)dx = \\int_0^1 \\left(\\frac{3}{2}x^2 - x^3 - \\frac{1}{2}x^4\\right)dx = \\frac{1}{2}-\\frac{1}{4}-\\frac{1}{10} = \\frac{3}{20}",
        explainZh: "考前小技巧：算完用另一种次序快速验算，两个结果都是 $3/20$ 就能 100% 放心！",
      },
    ],
    quickCheck: {
      questionZh: "遇到 $\\int_0^1 \\int_y^1 e^{x^2}\\,dx\\,dy$ 时，为什么必须交换积分次序？",
      options: [
        { key: "a", text: "因为 $e^{x^2}$ 没有初等原函数，先积 $y$ 会多出一个因子 $x$ 就能凑微分" },
        { key: "b", text: "因为原次序不满足 Fubini 定理" },
        { key: "c", text: "结果会变成 0" },
      ],
      correctKey: "a",
      feedbackZh: "选 A！交换后变成 $\\int_0^1 \\int_0^x e^{x^2}\\,dy\\,dx = \\int_0^1 x e^{x^2}\\,dx = (e-1)/2$（变式 V31 原型）。",
    },
    tutorChips: [
      "画区域反解 x 关于 y 的上下限时总搞反，有什么零失误画线法？",
      "Fubini 定理和 Tonelli 定理有什么区别？",
    ],
  },

  A07: {
    atomId: "A07",
    readingMinutes: 6,
    hookIntuitionZh:
      "碰到椭圆 $x^2+4y^2\\le 4$ 这种歪瓜裂枣的区域，直角坐标上下限全是根号；**换元**就是把椭圆「拉回一个方方正正的矩形 $(r,\\theta)\\in [0,1]\\times[0,\\pi/2]$」，而**雅可比行列式绝对值 $|\\det DT|$** 就是补偿“拉伸面积倍数”的汇率！",
    coreBlocks: [
      {
        label: "重积分换元公式",
        formula: "\\iint_{T(U)} f(x,y)\\,dx\\,dy = \\iint_U f(T(u,v))\\,|\\det DT(u,v)|\\,du\\,dv",
        noteZh: "千万别忘套绝对值，且必须在**开集 $U$** 上检验 $C^1$、单射、$\\det DT \\neq 0$，边界零测可忽略！",
      },
      {
        label: "椭圆换元雅可比速算",
        formula: "x = a r\\cos\\theta,\\; y = b r\\sin\\theta \\implies \\det DT = abr",
        noteZh: "当 $a=2, b=1$ 时雅可比是 $2r$，不是 $r$！",
      },
    ],
    workedExampleTitle: "手把手拆解模拟卷 P4：椭圆第一象限积分 $\\iint_D (x^2+4y^2)\\,dx\\,dy$",
    workedExampleStem: "Use $x=2r\\cos\\theta, y=r\\sin\\theta$ on $D=\\{x\\ge 0, y\\ge 0, x^2+4y^2\\le 4\\}$.",
    steps: [
      {
        title: "Step 1 · 把区域边界代进换元找 $(r,\\theta)$ 矩形",
        formula: "x^2+4y^2 = 4r^2(\\cos^2\\theta+\\sin^2\\theta) = 4r^2 \\le 4 \\implies 0\\le r\\le 1,\\; 0\\le\\theta\\le\\frac{\\pi}{2}",
        explainZh: "因为 $x\\ge 0, y\\ge 0$ 限制在第一象限，所以 $\\theta$ 只取 $[0,\\pi/2]$！",
      },
      {
        title: "Step 2 · 算雅可比矩阵并逐条检验换元定理前提（0.8 分核心！）",
        formula: "DT = \\begin{pmatrix} 2\\cos\\theta & -2r\\sin\\theta \\\\ \\sin\\theta & r\\cos\\theta \\end{pmatrix} \\implies \\det DT = 2r > 0 \\text{ on } U=(0,1)\\times(0,\\frac{\\pi}{2})",
        explainZh: "务必写清 4 条前提：① $T\\in C^1$；② 在开矩形 $U$ 上单射（$r=\\frac{1}{2}\\sqrt{x^2+4y^2}, \\theta=\\arctan(2y/x)$ 唯一反解）；③ $\\det DT=2r\\neq 0$；④ 边界 $\\partial U$ 和 $\\partial D$ 是零测集，可忽略！",
        examTipZh: "只在开集 $U=(0,1)\\times(0,\\pi/2)$ 上单射且雅可比非零，因为 $r=0$ 处雅可比为 0！这正是为什么要扣掉零测边界。",
      },
      {
        title: "Step 3 · 代入被积函数别漏乘 $2r$",
        formula: "I = \\int_0^{\\pi/2}\\!\\int_0^1 (4r^2)(2r)\\,dr\\,d\\theta = \\frac{\\pi}{2}\\cdot\\left[2r^4\\right]_0^1 = \\pi",
        explainZh: "被积函数变 $4r^2$，乘雅可比 $2r$ 得 $8r^3$，积分得 $2$，再乘 $\\pi/2$ 完美得 $\\pi$！",
      },
    ],
    quickCheck: {
      questionZh: "换元 $x=2r\\cos\\theta, y=r\\sin\\theta$ 为什么必须强调「去掉 $r=0$ 等零测边界，在开集 $U$ 上成立」？",
      options: [
        { key: "a", text: "因为 $r=0$ 处 $\\det DT=2r=0$ 且所有 $\\theta$ 都映到原点 $(0,0)$，不再单射" },
        { key: "b", text: "因为 $\\cos\\theta$ 在边界不连续" },
        { key: "c", text: "因为原积分发散" },
      ],
      correctKey: "a",
      feedbackZh: "选 A。去掉零测边界后，在开区域内核对一一对应、连续可微和雅可比行列式非零。",
    },
    tutorChips: [
      "怎么简洁地证明极坐标或椭圆换元在开集上是单射（injective）？",
      "如果区域是整个椭圆而不是第一象限，θ 的范围怎么写才保证单射？",
    ],
  },

  A08: {
    atomId: "A08",
    readingMinutes: 4,
    hookIntuitionZh:
      "极坐标、柱坐标、球坐标其实就是 A07 换元定理的 3 套「VIP 快捷包」——记住各自的雅可比系数（$r$、$r$、$\\rho^2\\sin\\phi$）和角度范围，遇到圆/圆柱/球对称题直接秒杀！",
    coreBlocks: [
      {
        label: "极坐标与柱坐标",
        formula: "dx\\,dy = r\\,dr\\,d\\theta, \\quad dx\\,dy\\,dz = r\\,dr\\,d\\theta\\,dz",
        noteZh: "全圆 $\\theta\\in[0,2\\pi)$，半圆 $[0,\\pi]$，第一象限 $[0,\\pi/2]$。",
      },
      {
        label: "球坐标（注意 $\\phi$ 是与正 z 轴夹角！）",
        formula: "x=\\rho\\sin\\phi\\cos\\theta,\\; y=\\rho\\sin\\phi\\sin\\theta,\\; z=\\rho\\cos\\phi, \\quad dV=\\rho^2\\sin\\phi\\,d\\rho\\,d\\phi\\,d\\theta",
        noteZh: "全空间 $\\phi\\in[0,\\pi]$（上半球 $z\\ge 0$ 是 $\\phi\\in[0,\\pi/2]$），$\\theta\\in[0,2\\pi]$。",
      },
    ],
    workedExampleTitle: "秒杀模拟卷 Q7：$D=\\{x^2+y^2\\le 4\\}$ 上的 $\\iint_D (x^2+y^2)\\,dx\\,dy$",
    workedExampleStem: "Evaluate $\\iint_{x^2+y^2\\le 4}(x^2+y^2)\\,dx\\,dy$ in polar coordinates.",
    steps: [
      {
        title: "Step 1 · 确定半径与角度",
        formula: "x^2+y^2 \\le 4 \\implies 0\\le r\\le 2,\\; 0\\le\\theta\\le 2\\pi",
        explainZh: "注意半径是 $2$ 不是 $4$！",
      },
      {
        title: "Step 2 · 被积函数乘 $r$ 得 $r^3$",
        formula: "\\int_0^{2\\pi}\\!\\int_0^2 r^2\\cdot r\\,dr\\,d\\theta = 2\\pi\\cdot\\left[\\frac{r^4}{4}\\right]_0^2 = 2\\pi\\cdot 4 = 8\\pi",
        explainZh: "最常见错选是忘了乘雅可比 $r$ 或把上限错写成 4。",
      },
    ],
    quickCheck: {
      questionZh: "上半球 $x^2+y^2+z^2\\le R^2, z\\ge 0$ 在球坐标下，$\\phi$ 和 $\\theta$ 的范围是？",
      options: [
        { key: "a", text: "$\\phi\\in[0,\\pi/2],\\; \\theta\\in[0,2\\pi]$" },
        { key: "b", text: "$\\phi\\in[0,\\pi],\\; \\theta\\in[0,\\pi]$" },
        { key: "c", text: "$\\phi\\in[-\\pi/2,\\pi/2],\\; \\theta\\in[0,2\\pi]$" },
      ],
      correctKey: "a",
      feedbackZh: "选 A！$\\phi$ 从北极 $+z$ 轴往下量到赤道面是 $0\\to\\pi/2$，经度 $\\theta$ 绕赤道一整圈 $0\\to 2\\pi$。",
    },
    tutorChips: [
      "球坐标雅可比 ρ²sinφ 是怎么从行列式算出来的？",
      "什么时候该用柱坐标，什么时候该用球坐标？",
    ],
  },

  A09: {
    atomId: "A09",
    readingMinutes: 5,
    hookIntuitionZh:
      "**第二类曲线积分 $\\int_\\alpha F$** 就是力场 $F$ 沿路径 $\\alpha$ 做的功；而 **Green 定理** 是 2D 世界的奇迹：**沿闭曲线逆时针走一圈做的功，等于围住的区域内部所有微元旋度 $\\frac{\\partial Q}{\\partial x}-\\frac{\\partial P}{\\partial y}$ 的总和！**",
    coreBlocks: [
      {
        label: "参数曲线积分计算",
        formula: "\\int_\\alpha F = \\int_a^b F(\\alpha(t))\\cdot \\alpha'(t)\\,dt",
        noteZh: "注意方向！反向走一圈，第二类曲线积分变负号。",
      },
      {
        label: "Green 定理（模拟卷 Q8 原题）",
        formula: "\\oint_{\\partial D^+} (P\\,dx + Q\\,dy) = \\iint_D \\left(\\frac{\\partial Q}{\\partial x} - \\frac{\\partial P}{\\partial y}\\right)dx\\,dy",
        noteZh: "口诀：「$Q_x$ 减 $P_y$」（字母顺序倒着减），正向 $\\partial D^+$ = 沿边界走时区域始终在左手边（外边界逆时针）。",
      },
    ],
    workedExampleTitle: "一眼辨认 Green 定理正负号与适用条件",
    workedExampleStem: "For $F=(P,Q) \\in C^1$ on an open set containing $D$, how to verify and apply Green's theorem?",
    steps: [
      {
        title: "Step 1 · 检查向量场在含 $D$ 的开集上 $C^1$（不能在内部有奇点！）",
        formula: "F \\in C^1(U),\\; D \\subset U",
        explainZh: "经典陷阱：$F=(-y/(x^2+y^2), x/(x^2+y^2))$ 在原点奇异，不能直接对包住原点的圆盘套 Green！",
      },
      {
        title: "Step 2 · 核对逆时针正向与 $Q_x - P_y$ 顺序",
        formula: "\\operatorname{curl}_{2D} F = \\frac{\\partial Q}{\\partial x} - \\frac{\\partial P}{\\partial y}",
        explainZh: "和 2D 散度 $P_x+Q_y$ 彻底区分开！测一个特例 $F=(0,x)$ 沿单位圆逆时针积分得 $+\\pi$，而 $Q_x-P_y=1$ 积单位圆也是 $+\\pi$，永不记反！",
      },
    ],
    quickCheck: {
      questionZh: "若 $F=(-y, x)$，沿逆时针单位圆 $\\alpha$ 的曲线积分 $\\oint_\\alpha F$ 用 Green 定理算等于？",
      options: [
        { key: "a", text: "$0$" },
        { key: "b", text: "$2\\pi$" },
        { key: "c", text: "$-2\\pi$" },
      ],
      correctKey: "b",
      feedbackZh: "选 B！$Q_x - P_y = 1 - (-1) = 2$，在单位圆盘（面积 $\\pi$）上积分得 $2\\pi$。",
    },
    tutorChips: [
      "Green 定理和 Stokes 定理本质上是不是同一个定理？",
      "如何判断一个向量场是不是保守场（存在势函数）？",
    ],
  },

  A10: {
    atomId: "A10",
    readingMinutes: 5,
    hookIntuitionZh:
      "要算一张弯曲曲面 $S$ 的面积或通量，第一步是给曲面「铺坐标网格」$r(u,v)$；网格的两个切向量 $D_1 r, D_2 r$ 叉乘得到的 $N = D_1 r \\times D_2 r$ 一箭双雕：**它的方向是曲面法向（定向），它的长度 $\\|N\\|$ 就是小网格的真实面积元！**",
    coreBlocks: [
      {
        label: "显式曲面 $z=g(x,y)$ 快捷法向与面积元",
        formula: "r(u,v)=(u,v,g(u,v)) \\implies N = D_1 r\\times D_2 r = (-g_u, -g_v, 1), \\quad dS = \\sqrt{1+g_u^2+g_v^2}\\,du\\,dv",
        noteZh: "第三个分量是 $+1 > 0$，所以天生就是**向上定向**！如果要向下定向，整体取负 $(g_u, g_v, -1)$。",
      },
    ],
    workedExampleTitle: "手把手拆解模拟卷 Q9（曲面面积）与 P5(a)（抛物面法向）",
    workedExampleStem: "Parametrize $S=\\{z=4-x^2-y^2, z\\ge 0\\}$ upwards and compute $N=D_1 r\\times D_2 r$.",
    steps: [
      {
        title: "Step 1 · 找参数化与底面对应区域 $D$",
        formula: "r(u,v)=(u,v,4-u^2-v^2), \\quad z\\ge 0 \\iff u^2+v^2\\le 4",
        explainZh: "只要曲面能写成 $z=g(x,y)$，直接令 $x=u, y=v$ 是最稳妥、最不容易算错的参数化！",
      },
      {
        title: "Step 2 · 算两个切向量并做叉乘",
        formula: "D_1 r=(1,0,-2u),\\; D_2 r=(0,1,-2v) \\implies N = D_1 r\\times D_2 r = (2u, 2v, 1)",
        explainZh: "检查第三个分量 $N_3 = 1 > 0$，确认法向量指向 $+z$（向上），完美符合题目要求的 upwards orientation！",
      },
      {
        title: "Step 3 · 对比 Q9 平面面积秒算",
        formula: "z=x+y \\implies g_x=1, g_y=1 \\implies \\operatorname{Area}(S) = \\iint_{[0,1]^2}\\sqrt{1+1+1}\\,dx\\,dy = \\sqrt{3}",
        explainZh: "代入 $\\sqrt{1+g_x^2+g_y^2}$ 一秒出 $\\sqrt{3}$！",
      },
    ],
    quickCheck: {
      questionZh: "对于曲面 $z = x^2 + y^2$，如果题目要求「向下定向（oriented downwards）」，法向量 $N$ 应取？",
      options: [
        { key: "a", text: "$(-2x, -2y, 1)$" },
        { key: "b", text: "$(2x, 2y, -1)$" },
        { key: "c", text: "$(2x, 2y, 1)$" },
      ],
      correctKey: "b",
      feedbackZh: "选 B！$z=g(x,y)$ 向上法向是 $(-g_x,-g_y,1)=(-2x,-2y,1)$，向下定向必须整体取反得 $(2x,2y,-1)$。",
    },
    tutorChips: [
      "两个三维向量叉乘 D1r × D2r 怎么算最不容易搞错符号？",
      "如果曲面是球面或圆柱面，用参数化怎么检查法向是朝外还是朝内？",
    ],
  },

  A11: {
    atomId: "A11",
    readingMinutes: 7,
    hookIntuitionZh:
      "**Stokes 定理**是 3D 版的 Green 定理：与其去算一张弯曲帽子上的复杂旋度曲面积分 $\\iint_S (\\operatorname{curl} F)\\cdot dS$，不如直接**沿着帽檐边界 $\\partial S$ 走一圈算线积分 $\\oint_{\\partial S} F\\cdot dr$**！核心得分点只有两个：**完整写出定理陈述与前提 + 用右手定则配对相容边界定向！**",
    coreBlocks: [
      {
        label: "Stokes 定理公式",
        formula: "\\iint_S (\\operatorname{curl} F)\\cdot dS = \\oint_{\\partial S} F\\cdot dr",
        noteZh: "右手大拇指指向曲面法向 $N$，四指弯曲方向就是相容边界定向 $\\partial S$（法向向上 ⇒ 从上方俯视逆时针）。",
      },
      {
        label: "必检假设（模拟卷 P5(b) 核心得分点）",
        formula: "S \\text{ compact orientable } C^2 \\text{ surface},\\; \\partial S \\text{ piecewise } C^1,\\; F \\in C^1(U \\supset S)",
        noteZh: "题目明确要求 “State Stokes' theorem and justify that its hypotheses are satisfied”，缺一句都会扣分！",
      },
    ],
    workedExampleTitle: "手把手通关压轴题 P5：抛物面 $z=4-x^2-y^2 (z\\ge 0)$ 上 $\\int_S (\\operatorname{curl} F)\\,dS$",
    workedExampleStem: "$F(x,y,z)=(-yz, xz+x, 0)$，用 Stokes 定理免算曲面积分直接求值。",
    steps: [
      {
        title: "Step 1 · 找帽檐边界 $\\partial S$ 并按右手定则定向",
        formula: "z=0 \\implies x^2+y^2=4 \\implies \\alpha(t)=(2\\cos t, 2\\sin t, 0),\\; t\\in[0,2\\pi]",
        explainZh: "由 P5(a) 知 $N=(2u,2v,1)$ 向上（$+z$），从 $+z$ 俯视逆时针就是 $2\\cos t, 2\\sin t$！",
      },
      {
        title: "Step 2 · 完整默写 Stokes 定理 + 逐条检查假设",
        formula: "r \\in C^\\infty,\\; D=\\{u^2+v^2\\le 4\\} \\text{ compact},\\; F \\in C^\\infty(\\mathbb{R}^3)",
        explainZh: "指出 $F$ 是多项式向量场（$C^\\infty$）、曲面光滑定向向上、边界圆周相容逆时针定向，所以 Stokes 成立。",
      },
      {
        title: "Step 3 · 把 $\\alpha(t)$ 代入 $F$ 与 $\\alpha'(t)$（因为 $z=0$ 瞬间大化简！）",
        formula: "F(\\alpha(t)) = (0,\\; 2\\cos t,\\; 0), \\quad \\alpha'(t) = (-2\\sin t,\\; 2\\cos t,\\; 0)",
        explainZh: "感受 Stokes 的威力：边界上 $z=0$，原向量场里的 $-yz$ 和 $xz$ 全变成 0 了！",
      },
      {
        title: "Step 4 · 算一维定积分收官",
        formula: "I = \\int_0^{2\\pi} F(\\alpha(t))\\cdot\\alpha'(t)\\,dt = \\int_0^{2\\pi} 4\\cos^2 t\\,dt = 4\\cdot\\pi = 4\\pi",
        explainZh: "用降幂公式 $\\cos^2 t = \\frac{1+\\cos 2t}{2}$，在 $[0,2\\pi]$ 上积分正好是 $\\pi$，稳拿 $4\\pi$！",
        examTipZh: "如果题目改成「向下定向」（变式 V51），边界变顺时针，结果立刻变成 $-4\\pi$！",
      },
    ],
    quickCheck: {
      questionZh: "若抛物面 $z=4-x^2-y^2 (z\\ge 0)$ 改为「向下定向」，相容的边界圆周 $\\alpha(t)$ 应取？",
      options: [
        { key: "a", text: "逆时针 $(2\\cos t, 2\\sin t, 0)$" },
        { key: "b", text: "顺时针 $(2\\cos t, -2\\sin t, 0)$" },
        { key: "c", text: "方向无所谓，结果一样" },
      ],
      correctKey: "b",
      feedbackZh: "选 B！右手大拇指朝下 ($-z$)，四指从上方俯视是顺时针方向。",
    },
    tutorChips: [
      "为什么不用算 curl F 就能直接做 P5？如果反过来直接算曲面积分结果一样吗？",
      "用右手定则判断空间斜平面的边界定向，有没有代数验证法？",
    ],
  },

  A12: {
    atomId: "A12",
    readingMinutes: 5,
    hookIntuitionZh:
      "**Gauss 散度定理**的物理画面像装满水龙头的水箱：**流出封闭水箱外壁的总水流（外法向通量 $\\iint_{\\partial V} F\\cdot dS$），等于水箱内部所有水龙头出水速度（散度 $\\operatorname{div} F$）的三重积分！** 如果曲面没封口（比如只有上半球），记得先「加个底盖封口」，算完总通量再减掉底盖通量！",
    coreBlocks: [
      {
        label: "Gauss 散度定理",
        formula: "\\iint_{\\partial V} F\\cdot dS = \\iiint_V \\operatorname{div} F\\,dV, \\quad \\operatorname{div} F = \\frac{\\partial F_1}{\\partial x}+\\frac{\\partial F_2}{\\partial y}+\\frac{\\partial F_3}{\\partial z}",
        noteZh: "向量场在包含闭区域的开邻域内连续可微，区域边界分片光滑、封闭且取外法向。",
      },
      {
        label: "非封闭曲面「补盖法」（冲高分必考变式 V52）",
        formula: "\\iint_{S_{\\text{open}}} F\\cdot dS = \\iiint_V \\operatorname{div} F\\,dV - \\iint_{S_{\\text{cap}}} F\\cdot dS_{\\text{out}}",
        noteZh: "曲面和盖子都取相对 $V$ 的外法向。上半球的底盖朝下，下半球的顶盖朝上。若求曲面内向通量，将整个差取负。",
      },
    ],
    workedExampleTitle: "秒杀模拟卷 Q10：单位球面外法向通量（$F=(x,y,z)$）",
    workedExampleStem: "By Gauss' theorem, compute $\\int_S F\\,dS$ for $S=\\{x^2+y^2+z^2=1\\}$ oriented outwards.",
    steps: [
      {
        title: "Step 1 · 验封闭曲面 + 外法向 + $F\\in C^1$",
        formula: "V = \\{x^2+y^2+z^2\\le 1\\},\\; S=\\partial V \\text{ outwards},\\; F=(x,y,z)\\in C^\\infty",
        explainZh: "全部条件完美满足 Gauss 散度定理。",
      },
      {
        title: "Step 2 · 算散度并乘以球体积",
        formula: "\\operatorname{div} F = 1+1+1 = 3 \\implies \\iiint_V 3\\,dV = 3\\cdot\\frac{4}{3}\\pi(1)^3 = 4\\pi",
        explainZh: "球体积公式 $\\frac{4}{3}\\pi R^3$ 别背成面积 $4\\pi R^2$，乘以散度 $3$ 正好约掉分母得 $4\\pi$！",
      },
    ],
    quickCheck: {
      questionZh: "若只求上半球面 $S_+$（不含底面圆盘 $D$）的向上通量，用补盖法时底面圆盘 $D$ 的「朝外」法向量是？",
      options: [
        { key: "a", text: "$(0, 0, 1)$ 朝上" },
        { key: "b", text: "$(0, 0, -1)$ 朝下（指向半球体外侧）" },
        { key: "c", text: "$(x, y, 0)$" },
      ],
      correctKey: "b",
      feedbackZh: "选 B！底面圆盘封在半球下方，指向立体 $V$ 外侧的法向必须朝下 $(0,0,-1)$。",
    },
    tutorChips: [
      "什么时候该用 Stokes 定理，什么时候该用 Gauss 散度定理？一眼区分法",
      "用补盖法算非封闭曲面通量时，怎么防止正负号减错？",
    ],
  },
};
