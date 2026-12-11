# Mathematics I · 多元微积分 Units 7–12

先读英文题并独立写出方法和适用条件，再展开解答。下文的英文解答可作答题范本，中文段落解释方法选择和失分原因。

## 样卷范围与分值

书面卷 90 分钟，5 道大题各 2 分。每题另起一页，写出步骤；用定理须查条件，要求陈述时须写完整陈述。选择卷 60 分钟，10 题各 1 分，只阅答题格，错答或空白均为 0 分。两卷均禁止计算器、笔记或电子设备。

| 主题 | 单元 | 书面卷 | 选择卷 |
| --- | --- | --- | --- |
| 多元微分与最值 | 7–8 | P1、P2，4/10 | Q1、Q2、Q3、Q4，4/10 |
| Lebesgue 与重积分 | 9–10 | P3、P4，4/10 | Q5、Q6、Q7，3/10 |
| 曲线与曲面积分 | 11–12 | P5，2/10 | Q8、Q9、Q10，3/10 |

这是两份样卷的实际分布。每个 atom 的单元编号是复习编排。题目、分值和选择题答案据本地原卷文本，位置见文末。

## 12 个核心知识点和先修关系

箭头表示建议的先修顺序。每个知识点卡片也列出它直接服务的样卷题。

```mermaid
flowchart LR
  A01["A01 点集、连续与极值存在"]
  A02["A02 可微、梯度与正则等值面"]
  A03["A03 驻点与 Hessian 判别"]
  A04["A04 约束极值与边界候选"]
  A05["A05 可测、零测集与可积"]
  A06["A06 Fubini、Tonelli 与截面"]
  A07["A07 换元与绝对 Jacobian"]
  A08["A08 极、柱、球坐标"]
  A09["A09 曲线积分、势函数与 Green"]
  A10["A10 参数曲面、面积与通量"]
  A11["A11 旋度、诱导方向与 Stokes"]
  A12["A12 散度、闭曲面与补盖"]
  A01 --> A02
  A02 --> A03
  A01 --> A04
  A02 --> A04
  A03 --> A04
  A01 --> A05
  A05 --> A06
  A02 --> A07
  A05 --> A07
  A06 --> A07
  A07 --> A08
  A02 --> A09
  A06 --> A09
  A02 --> A10
  A06 --> A10
  A09 --> A11
  A10 --> A11
  A06 --> A12
  A08 --> A12
  A10 --> A12
```

### A01 点集、连续与极值存在 · Topology, continuity and compact extrema

Unit 7 · 样卷 Q1、P2a

In ℝⁿ, K compact ⇔ K closed and bounded. ∂K = closure(K) \ int(K). Continuous f on nonempty compact K attains max and min. Open ⇔ K=int(K). Closed ⇔ K=closure(K). Vector limits must agree along all paths. C¹ on an open neighborhood ⇒ differentiable ⇒ continuous.

把约束写成连续函数的原像以证闭，再给各坐标上界。极值存在后才求位置。

**易失分**　有界开集可不紧，取 (0,1)。闭集补集也可有界，取 ℝⁿ \ B(0,1)。

### A02 可微、梯度与正则等值面 · Differentiability, gradient and regular level sets

Unit 7 · 样卷 P1a、P1b、P1c、Q2

f(p+h)=f(p)+∇f(p)·h+o(‖h‖). Dᵤf=∇f·u for ‖u‖=1. Max Dᵤf=‖∇f‖. Tangent hyperplane: ∇f(p)·(X−p)=0 when f∈C¹ and ∇f(p)≠0.

连续一阶偏导可证可微。链式法则 D(f∘g)=Df(g)Dg 导出法向。梯度为零时所有单位方向一阶导数为零。

**易失分**　检验点属于等值集并归一化题给向量。仅有各方向导数不足以推得可微。

### A03 驻点与 Hessian 判别 · Stationary points and Hessian classification

Unit 8 · 样卷 Q3

At ∇f=0 for C² f, positive/negative definite H gives strict min/max, indefinite H gives saddle. For interior local extrema, differentiability forces ∇f=0 by Fermat’s theorem. In two variables Δ=fₓₓfᵧᵧ−fₓᵧ². Δ>0 uses sign of fₓₓ, Δ<0 gives saddle, Δ=0 is inconclusive.

先区分局部和全局。二阶判别无结论时试路径、因式分解或配方。

**易失分**　先确认驻点。H=0 的 x⁴+y⁴ 与 x⁴−y⁴ 分别是极小和鞍点。

### A04 约束极值与边界候选 · Constrained extrema and boundary inventory

Unit 8 · 样卷 P2a、P2b、P2c、Q4

Solve ∇f=λ∇g with g=c at regular equality constraints. For several constraints, ∇f=Σλᵢ∇gᵢ under independence. For inequalities, inspect interior, each boundary piece, singular points and corners.

存在性、适用性、候选列表、代值比较各写一步。

**易失分**　直接除以可能为零的坐标可能漏解。乘子条件只给候选。

### A05 可测、零测集与可积 · Measurability, null sets and integrability

Unit 9 · 样卷 Q5、P3a

∫1_E=μ(E) for measurable E. If |f|≤M on measurable finite-measure D, then ∫ᴰ|f|≤Mμ(D) for measurable f. Equality almost everywhere preserves Lebesgue integrals.

可数集零测。连续函数乘可测区域的指示函数仍可测。用上下 Darboux 和判 Dirichlet 函数。

**易失分**　稠密不等于正测度。连续本身不保证在无限测度域上可积。

### A06 Fubini、Tonelli 与截面 · Fubini, Tonelli and slice geometry

Unit 9 · 样卷 P3a、P3b、P3c、Q6

Apply Fubini to h=f·1_D in L¹. Tonelli allows nonnegative measurable h with extended value +∞. A vertical description uses ∫dx∫dy and a horizontal description ∫dy∫dx.

重画切片并沿外变量投影。先决定需不需要分段，再选能简化原函数的积分次序。

**易失分**　有限的两个迭代积分不推出绝对可积。交换积分次序须同时重写上下限。

### A07 换元与绝对 Jacobian · Change of variables and absolute Jacobians

Unit 10 · 样卷 P4a、P4b、P4c、Q7

∫_V f=∫_U (f∘T)|det DT|. On open interiors verify C¹ bijectivity and det DT≠0, or provide a C¹ inverse.

分别验证覆盖、一对一、非零行列式，再指出删去了哪些零测集。

**易失分**　只写 Jacobian 计算不足以证明换元合法。不能重复覆盖同一开区域。

### A08 极、柱、球坐标 · Polar, cylindrical and spherical coordinates

Unit 10 · 样卷 P4a、P4b、P4c、Q7、Q10

Polar (r cosθ,r sinθ): r. Cylindrical (r cosθ,r sinθ,z): r. Spherical (ρ sinφ cosθ,ρ sinφ sinθ,ρ cosφ): ρ²sinφ with φ from +z. An affine ellipse map scales by ab·r.

选择把边界化常数的坐标。写清 r、ρ 非负和角度约定，沿接缝取一次覆盖。

**易失分**　圆盘半径 R 的面积元素不是常数。球坐标中 φ 从 +z 量。

### A09 曲线积分、势函数与 Green · Curve integrals and Green’s theorem

Unit 11 · 样卷 Q8、P5c

∫_C h ds=∫h(α)‖α′‖dt, while ∫_C F·dr=∫F(α)·α′dt. If F=∇u, the latter is u(end)−u(start). Green circulation uses Qₓ−Pᵧ. Green outward flux uses Pₓ+Qᵧ.

先辨认标量、环流和通量。正向边界行进时区域在左，有洞时内圈顺时针。

**易失分**　曲线反向使环流变号。curl=0 需要域条件才能推出全局势函数，例如开且单连通的平面区域。

### A10 参数曲面、面积与通量 · Surface parametrization, area and flux

Unit 12 · 样卷 P5a、Q9、Q10

N=rᵤ×rᵥ, dS=‖N‖du dv, n dS=±N du dv. For z=g(x,y), upward N=(−gₓ,−gᵧ,1). Area is ∫‖N‖. Flux is ∫F(r)·(±N).

先检验叉积非零，按题意判号。有向面元中用 N 已包含面积因子。

**易失分**　面积用模长，通量用点积。通量不能再乘一次 ‖N‖。

### A11 旋度、诱导方向与 Stokes · Curl, induced orientation and Stokes’ theorem

Unit 12 · 样卷 P5b、P5c

curl F=(Rᵧ−Q_z,P_z−Rₓ,Qₓ−Pᵧ). ∫_S curl F·n dS=∮_∂S F·dr for compatible orientations.

从法向量指向的一侧看向曲面，用右手定则定向。换用同一有向边界的曲面前，检查向量场在相应曲面及邻域 C¹。

**易失分**　朝下的水平投影边界应顺时针。不可把 F 当成 curl F 代入边界积分。

### A12 散度、闭曲面与补盖 · Divergence, closed surfaces and cap subtraction

Unit 12 · 样卷 Q10

div F=Pₓ+Qᵧ+R_z. ∯_∂V F·n dS=∫_V div F dV for outward n. For an open S, close with caps C and subtract their outward flux.

先画立体和每块面外法向，再积分散度与补盖通量。

**易失分**　开曲面不能直接套 Gauss。场在内部有奇点时须另处理。

## 八条定理的完整英文陈述

以下采用可直接写给阅卷人的标准版本。原卷的 Stokes 穿过光滑图面，其余定理同样选用覆盖样卷条件的版本。Heine–Borel 的等价表述列在 A01，Cauchy–Schwarz、链式法则、Hessian 判别及 Tonelli 的考试用法见对应知识点。

### TH1 Extreme Value Theorem

Let K be a nonempty compact subset of ℝⁿ and let f: K → ℝ be continuous. There exist p and q in K such that f(p) ≤ f(x) ≤ f(q) for every x in K.

- K is nonempty and compact (prove closed and bounded in ℝⁿ).
- f is continuous on K.

先封住、再证连续、最后比候选。

### TH2 Implicit Function Theorem (one equation)

Let F be continuously differentiable on an open neighborhood of (a,b) in ℝᵐ × ℝ, suppose F(a,b)=0, and assume ∂F/∂y(a,b)≠0. There are open neighborhoods U of a and J of b and a unique C¹ function h: U → J with h(a)=b such that for (x,y)∈U×J, F(x,y)=0 if and only if y=h(x). For x∈U, Dh(x)=−DₓF(x,h(x))/Fᵧ(x,h(x)).

- F is C¹ on an open neighborhood.
- The point satisfies the equation.
- The partial derivative in the variable to be solved for is nonzero.

先代点，再挑非零偏导来解对应变量。

### TH3 Lagrange Multiplier Theorem (one constraint)

Let f and g be C¹ on an open set U⊂ℝⁿ and let p∈U be a local maximum or minimum of f restricted to {x∈U:g(x)=c}. If g(p)=c and ∇g(p)≠0, then some real λ satisfies ∇f(p)=λ∇g(p).

- f and g are C¹ on an open neighborhood.
- The candidate lies on g=c.
- ∇g is nonzero at the extremum. To exhaust candidates, verify it throughout the constraint or inspect singular points separately.

约束梯度负责正则，两个梯度平行。

### TH4 Fubini’s Theorem (Lebesgue, absolutely integrable case)

Let h∈L¹(ℝᵐ×ℝⁿ) for Lebesgue measure. For almost every x, h(x,·) is integrable, and for almost every y, h(·,y) is integrable. The resulting inner integrals, defined arbitrarily on the exceptional null sets, are integrable functions of the outer variables, and ∫h(x,y) d(x,y)=∫ℝᵐ[∫ℝⁿ h(x,y)dy]dx=∫ℝⁿ[∫ℝᵐ h(x,y)dx]dy.

- On a region D, use h=f·1_D on the product space.
- h is measurable and ∫|h| is finite.
- Identify the slices for both orders.

零延拓，绝对可积，两次序同值。

### TH5 Change of Variables Theorem

Let U,V⊂ℝⁿ be open and T:U→V a C¹ diffeomorphism. For every Lebesgue integrable f:V→ℝ, the function (f∘T)|det DT| is integrable on U and ∫_V f(x)dx=∫_U f(T(u))|det DT(u)|du. The equality also holds in the extended sense for nonnegative measurable f.

- Work with open interiors or cut domains, and justify omitted null sets.
- T is C¹ and bijective onto V, with a C¹ inverse (equivalently here, check the Jacobian is nonzero everywhere).
- f is integrable or nonnegative measurable.

去零测边，验一一及非零，行列式取绝对值。

### TH6 Green’s Theorem (circulation form)

Let D be a bounded planar region whose boundary consists of finitely many disjoint simple closed piecewise C¹ curves oriented with D to the left. If P and Q are C¹ on an open neighborhood of the closure of D, then ∮_∂D P dx+Q dy=∬_D (∂Q/∂x−∂P/∂y)dA.

- D is a bounded planar region with the stated piecewise smooth boundary.
- The domain is on the left along every boundary component.
- The field is C¹ on an open neighborhood of the closure.

区域在左，环流用 Qₓ−Pᵧ。

### TH7 Stokes’ Theorem

Let S be a compact oriented regular C² surface in ℝ³ with piecewise C¹ boundary ∂S, let n be its chosen unit normal, and give ∂S the orientation induced by n. Let F be a C¹ vector field on an open neighborhood of S. Then ∫_S (∇×F)·n dS=∮_∂S F·dr.

- S is compact, regular, oriented and smooth as stated.
- ∂S is piecewise C¹ and has the orientation induced by n.
- F is C¹ on an open neighborhood of S.

曲面旋度通量等于边界环流，右手把二者绑在一起。

### TH8 Gauss’ Divergence Theorem

Let V be a bounded solid region in ℝ³ with piecewise smooth closed boundary ∂V, oriented by its outward unit normal n. If F is C¹ on an open neighborhood of the closure of V, then ∫_∂V F·n dS=∭_V (∇·F)dV.

- V is a bounded solid with a piecewise smooth closed boundary.
- All boundary pieces have outward normals relative to V.
- F is C¹ on an open neighborhood of the entire closed solid.

闭口、外法向、查内部场，再积散度。

## 书面卷全解

有向曲面积分沿用明确的法向记法。原卷写 `∫_S (curl F) dS`，本篇解作 `∫_S (curl F)·n dS`。

### P1 Gradient and directional derivatives · 2 pts

Let f(x,y)=x²+xy+2y² on ℝ² and p=(1,1).

设 f(x,y)=x²+xy+2y²，p=(1,1)。

**a. [0.6 pt]** Compute ∇f(p) and the directional derivative of f at p in the direction of (1,−1).

求 p 处梯度及沿 (1,−1) 方向的方向导数。

<details>
<summary>英文答卷 · 中文推导</summary>

**English**

The polynomial f is differentiable and ∇f(x,y)=(2x+y,x+4y), hence ∇f(p)=(3,5). The unit vector in the given direction is u=(1,−1)/√2. Thus Dᵤf(p)=∇f(p)·u=(3−5)/√2=−√2.

**中文**

梯度的两个分量是沿坐标轴每单位距离的变化率。给定方向长度 √2，先归一化才能得到每单位距离的变化率。负号表示沿这个方向前进时函数一阶下降。

**论证检查**　Polynomial ⇒ differentiable at p. · Normalize the given vector before the dot product.

**易失分**　点积直接用 (1,−1) 会得到沿非单位参数的导数 −2。

</details>

**b. [0.7 pt]** Find the unit vector of maximum increase and the corresponding directional derivative. Justify.

求最大上升方向的单位向量及对应方向导数，并证明。

<details>
<summary>英文答卷 · 中文推导</summary>

**English**

For every unit vector u, Dᵤf(p)=∇f(p)·u≤‖∇f(p)‖‖u‖=√34 by Cauchy–Schwarz. Since ∇f(p)≠0, equality holds exactly when u=(3,5)/√34, the unit vector positively parallel to ∇f(p). The maximum directional derivative is √34.

**中文**

点积等于梯度长度乘方向夹角的余弦。朝梯度方向时余弦为 1，反方向对应最陡下降。写出上界及达到上界的单位向量，才完成最大值证明。

**论证检查**　Apply Cauchy–Schwarz for all unit vectors. · State and realize the positive equality case.

**易失分**　最大方向要单位化。若只有结论，没有不等式及等号条件，理由不完整。

</details>

**c. [0.7 pt]** Justify that the level curve f(x,y)=4 is regular near p and find its tangent line at p.

证明 f(x,y)=4 在 p 附近是正则曲线，并写切线。

<details>
<summary>英文答卷 · 中文推导</summary>

**English**

We have f(1,1)=4 and fᵧ(1,1)=5≠0. Since f−4 is C¹, the implicit function theorem gives a C¹ graph y=g(x) near p. The parametrization (x,g(x)) is regular because its first derivative component is 1. Differentiating f(x,g(x))=4 gives g′(1)=−3/5. The tangent line is 3(x−1)+5(y−1)=0.

**中文**

沿等值曲线移动时 f 不变，所以切向量和梯度垂直。隐函数定理先确认这里确有一条可微曲线，再用法向写切线。图像参数的首分量导数为 1，故速度不会为零。

**论证检查**　Check f(p)=4. · Apply the implicit function theorem using C¹ and fᵧ(p)≠0. · Use ∇f(p) as normal. · TH2

**易失分**　梯度非零要在等值集上的点检查。斜率不能写成 −5/3。

</details>

### P2 Lagrange multipliers · 2 pts

Find the absolute maximum and minimum of f(x,y)=x+2y on S={(x,y):x²+4y²=8}.

求 f(x,y)=x+2y 在椭圆 x²+4y²=8 上的绝对最大最小值。

**a. [0.5 pt]** Justify the existence of absolute extrema and the applicability of Lagrange multipliers.

证明绝对最值存在，并说明为何可用 Lagrange 乘子法。

<details>
<summary>英文答卷 · 中文推导</summary>

**English**

Let g(x,y)=x²+4y². Its level set S=g⁻¹({8}) is closed by continuity, nonempty because (2√2,0)∈S, and bounded by |x|≤2√2 and |y|≤√2. Heine–Borel makes S compact, so continuous f attains both absolute extrema by the extreme value theorem. Both f and g are C¹ on ℝ², and ∇g=(2x,8y) vanishes only at (0,0)∉S. Hence every extremum on S satisfies the Lagrange equations.

**中文**

极值存在和乘子法合法是两个独立检查。前者由紧致性保证，后者由约束梯度不消失保证。椭圆内部的原点即使梯度为零也无碍，因为题目只在椭圆边界上取值。

**论证检查**　Prove S is nonempty, closed and bounded. · Apply the extreme value theorem to continuous f. · Verify C¹ functions and ∇g≠0 everywhere on S. · TH1、TH3

**易失分**　只说“椭圆”仍需给出闭且有界和约束梯度非零的理由。

</details>

**b. [1.0 pt]** Write the Lagrange equations and find all candidate points.

写乘子方程，求全部候选点。

<details>
<summary>英文答卷 · 中文推导</summary>

**English**

The system is 1=2λx, 2=8λy, x²+4y²=8. The first equality forces λ≠0. Twice that first equality and the second yield 4λx=8λy, hence x=2y. Substitution gives 8y²=8, hence y=±1. The candidates are (2,1) with λ=1/4 and (−2,−1) with λ=−1/4. Each pair satisfies all three equations.

**中文**

两条乘子方程把 x、y 的比例固定。先用第一式排除 λ=0 再约分。约束给出正负两个对称点，不能把平方根只取正值。

**论证检查**　Include the constraint in the system. · Justify λ≠0 before cancelling it. · Retain and verify both signs.

**易失分**　写了乘子等式还要写原约束。候选点要保留耦合符号。

</details>

**c. [0.5 pt]** Determine the absolute maximum and minimum values and where they are attained.

求绝对最大最小值，并给出对应点。

<details>
<summary>英文答卷 · 中文推导</summary>

**English**

The objective values are f(2,1)=4 and f(−2,−1)=−4. The absolute extrema exist by part (a) and the candidate list in part (b) is exhaustive, so the absolute maximum is 4 at (2,1) and the absolute minimum is −4 at (−2,−1).

**中文**

比较目标值并写出取到该值的位置。因为已经知道全局极值存在且只能出现在两个候选点，两次代值足以完成证明。

**论证检查**　Evaluate f at both candidates. · Use existence and exhaustive candidates to conclude global extrema.

**易失分**　极值与取值点是两个评分对象。

</details>

### P3 Fubini’s theorem · 2 pts

Let D be the bounded region between y=x² and y=x. Set I=∬_D (x+y)dA.

D 为 y=x² 与 y=x 围成的有界区域，令 I=∬_D(x+y)dA。

**a. [0.6 pt]** Sketch D, find its boundary intersections and justify Lebesgue integrability.

画 D，找交点，并证明 Lebesgue 可积。

<details>
<summary>英文答卷 · 中文推导</summary>

**English**

The boundaries intersect where x²=x, giving (0,0) and (1,1). Draw the straight segment y=x as upper edge and the parabola y=x² as lower edge between these points, and shade the band between them. Thus D={0≤x≤1, x²≤y≤x}. It is closed by continuity of the defining inequalities and lies in [0,1]², so it is measurable with μ(D)≤1. The continuous integrand is measurable and |x+y|≤2 on D, so ∫_D|x+y|dA≤2μ(D)≤2.

```text
y
1 │                               B
  │                             LP
  │                           L░P
  │                         L░░P
  │                       L░░░P
  │                     L░░░░
  │                   L░░░░P
  │                 L░░░░░P
  │               L░░░░░░P
  │             L░░░░░░P
  │           L░░░░░░░P
  │         L░░░░░░░P
  │       L░░░░░░░P
  │     L░░░░░░░P
  │   L░░░░░░PP
  │ L░░░░PPP
0 OPPPP────────────────────────────
  0                               1  x
L: y=x    P: y=x²    ░: D    O=(0,0), B=(1,1)
```

**中文**

交点先限定 x 的投影，再在中间取 x=1/2 比较上下。画图时用同一根竖线穿过阴影带。Lebesgue 的可积性需要区域可测和绝对积分有限，2μ(D) 是现成的上界。

**论证检查**　Solve x²=x and identify upper/lower curves. · Establish D is Borel and finite-measure. · Bound |x+y| on D.

**易失分**　“连续所以可积”缺少有限测度/紧致性与可测性的交代。

</details>

**b. [0.8 pt]** Use Fubini to express I in both iterated orders.

用 Fubini 写出两种积分次序。

<details>
<summary>英文答卷 · 中文推导</summary>

**English**

Put h(x,y)=(x+y)1_D(x,y). By part (a), h∈L¹(ℝ²), so Fubini applies. Vertical slices give I=∫₀¹[∫ from x² to x (x+y)dy]dx. For fixed y∈[0,1], y≤x and x²≤y with x≥0 give y≤x≤√y. Hence I=∫₀¹[∫ from y to √y (x+y)dx]dy.

**中文**

内层变量就是切片沿着走的方向。横切 y=常数时先遇直线 x=y，再遇抛物线右支 x=√y。根号分支由原区域 x≥0 定下来。

**论证检查**　Invoke Fubini using absolute integrability of the zero extension. · State vertical and horizontal bounds and their projections. · TH4

**易失分**　换积分次序时，上下限和积分微分都要重写。

</details>

**c. [0.6 pt]** Evaluate I using either order.

用任一种积分次序求 I。

<details>
<summary>英文答卷 · 中文推导</summary>

**English**

Using the vertical slices, evaluate the antiderivative xy+y²/2 at y=x and y=x². This leaves I=∫₀¹((3/2)x²−x³−x⁴/2)dx=1/2−1/4−1/10=3/20.

**中文**

竖切只需多项式，手算更快。把上下限先完整写进原函数，然后用 1/2−1/4−1/10 检查漏项。横切也能得到同值。

**论证检查**　Evaluate the inner antiderivative at both bounds. · Finish the outer integral exactly.

**易失分**　下限 y=x² 的 y²/2 项是 x⁴/2。

</details>

### P4 Change of variables · 2 pts

Let D={(x,y): x≥0, y≥0, x²+4y²≤4}. Compute I=∬_D(x²+4y²)dA using x=2r cosθ, y=r sinθ.

在第一象限四分之一椭圆 D 上，用 x=2r cosθ、y=r sinθ 积分 x²+4y²。

**a. [0.5 pt]** Sketch D and determine the parameter region in the (r,θ)-plane.

画 D，并定出 (r,θ) 参数区域。

<details>
<summary>英文答卷 · 中文推导</summary>

**English**

The ellipse is x²/4+y²=1. Its first-quadrant arc joins (2,0) to (0,1). Draw that arc and shade the region bounded by it and the two axis segments from the origin. Since x²+4y²=4r² and x,y≥0, take 0≤r≤1 and 0≤θ≤π/2. The parameter region is the rectangle [0,1]×[0,π/2] in (r,θ).

```text
y
1 B
  │░░░░░░░░░░●
  │░░░░░░░░░░░░░░●
  │░░░░░░░░░░░░░░░░░░●
  │░░░░░░░░░░░░░░░░░░░░●
  │░░░░░░░░░░░░░░░░░░░░░░●
  │░░░░░░░░░░░░░░░░░░░░░░░●
  │░░░░░░░░░░░░░░░░░░░░░░░░●
  │░░░░░░░░░░░░░░░░░░░░░░░░░●
  │░░░░░░░░░░░░░░░░░░░░░░░░░░●
  │░░░░░░░░░░░░░░░░░░░░░░░░░░░●
  │░░░░░░░░░░░░░░░░░░░░░░░░░░░●
0 O───────────────────────────A
  0                           2  x
●: ellipse arc    ░: D    O=(0,0), A=(2,0), B=(0,1)
```

**中文**

先看标准椭圆，避免把 y 截距误写为 2。缩放 x 变成 x/2 后，区域变成单位四分之一圆，θ 是缩放后平面上的角。

**论证检查**　Translate the quadratic inequality to 4r²≤4. · Use the first-quadrant angle range and r≥0. · Label both intercepts and the enclosed quarter ellipse.

**易失分**　r 上界是 1。角度来自 (x/2,y)，不能把椭圆当半径 2 的圆。

</details>

**b. [0.8 pt]** Compute the Jacobian and justify the change of variables.

求 Jacobian，说明换元为何合法。

<details>
<summary>英文答卷 · 中文推导</summary>

**English**

For T(r,θ)=(2r cosθ,r sinθ), the derivative rows are (2 cosθ,−2r sinθ) and (sinθ,r cosθ), so det DT=2r. On U=(0,1)×(0,π/2), T is C¹ and maps bijectively to D° via the inverse r=√((x/2)²+y²), θ=arctan(2y/x). The determinant is strictly positive on U, so the inverse is C¹ and T is a diffeomorphism there. The axes and ellipse arc in ∂D and the rectangle edges in the parameter plane have area zero. The polynomial integrand is integrable on compact D, so the change-of-variables theorem applies.

**中文**

r=0 处整条参数边压成一个点，不能声称闭矩形上一一。题目允许删零测边界。在开域写出唯一逆式，再验行列式非零，换元才有完整理由。

**论证检查**　Give the derivative matrix in variable order (r,θ). · Check C¹ bijection to the open interior and nonzero determinant. · Identify omitted null boundaries. · TH5

**易失分**　不要在 r=0 处断言 Jacobian 非零。

</details>

**c. [0.7 pt]** Write and evaluate the transformed integral.

列出换元后积分并求值。

<details>
<summary>英文答卷 · 中文推导</summary>

**English**

The change of variables gives I=∫₀^{π/2}∫₀¹ (4r²)(2r)dr dθ=8·(1/4)·(π/2)=π.

**中文**

4r² 来自原被积函数，2r 来自微小面积的膨胀。两项来源不同，必须相乘。

**论证检查**　Transform the integrand to 4r². · Include |det DT|=2r. · Evaluate over the full parameter rectangle.

**易失分**　漏乘 2r 会改变结果。

</details>

### P5 Stokes’ theorem · 2 pts

Let S be the upward-oriented graph z=4−x²−y², z≥0, with F=(−yz,xz+x,0). Calculate the flux of curl F through S using Stokes, without computing the surface integral directly.

曲面 z=4−x²−y²、z≥0 朝上，F=(−yz,xz+x,0)。用 Stokes 求旋度通量。

**a. [0.6 pt]** Parametrize S, find its parameter region D, and compute N=D₁r×D₂r for the prescribed orientation.

参数化 S，写参数域 D，并求朝上的 D₁r×D₂r。

<details>
<summary>英文答卷 · 中文推导</summary>

**English**

Use r(u,v)=(u,v,4−u²−v²) on D={(u,v):u²+v²≤4}. Since rᵤ=(1,0,−2u) and rᵥ=(0,1,−2v), N=rᵤ×rᵥ=(2u,2v,1). Its third component is positive, giving the required upward orientation and showing regularity everywhere.

**中文**

这种曲面已经是显式图像，取水平投影为参数域最直接。叉积最后一个分量为 1，既选对朝上方向，也证明参数化处处正则。

**论证检查**　Derive the disk from z≥0. · Compute both partials and their cross product. · Check the positive third component.

**易失分**　这里求的是叉积 N，单位法向需另除以其模长。

</details>

**b. [0.7 pt]** Parametrize ∂S compatibly, state Stokes’ theorem completely, and justify its hypotheses.

给出相容方向的边界参数化，完整陈述 Stokes，并逐项检查条件。

<details>
<summary>英文答卷 · 中文推导</summary>

**English**

At the boundary u²+v²=4 and z=0. Take α(t)=(2 cos t,2 sin t,0), 0≤t≤2π. Its projection goes counterclockwise viewed from +z, which is the positive disk orientation, and the upward graph parametrization carries that orientation to ∂S.

Stokes’ theorem: Let S be a compact oriented regular C² surface in ℝ³ with piecewise C¹ boundary ∂S, let n be its chosen unit normal, and give ∂S the orientation induced by n. Let F be a C¹ vector field on an open neighborhood of S. Then ∫_S (∇×F)·n dS=∮_∂S F·dr.

Here the graph is the smooth image of a compact disk, its normal never vanishes by part (a), its boundary is a smooth circle with the induced orientation just checked, and the polynomial field is C¹ on all of ℝ³.

**中文**

右手拇指朝上，四指给从上方看的逆时针。定理要写清 F 在含 S 的开邻域 C¹、S 有取向且边界与之相容，再把定理的抽象条件逐项替换成本题对象。

**论证检查**　Boundary is a radius-two circle at z=0. · Counterclockwise as viewed from +z follows the induced orientation on the graph. · State field and surface regularity, neighborhood and orientation hypotheses. · TH7

**易失分**　逆时针要说明观察方向。只写定理等式缺少题目要求的完整陈述。

</details>

**c. [0.7 pt]** Use Stokes to express the flux as a line integral and evaluate that integral directly.

用 Stokes 化成线积分，直接计算该线积分。

<details>
<summary>英文答卷 · 中文推导</summary>

**English**

By Stokes, I=∮_∂S F·dr=∫₀^{2π} F(α(t))·α′(t)dt. On α, z=0 and F(α)=(0,2 cos t,0). Since α′=(−2 sin t,2 cos t,0), I=∫₀^{2π}4 cos²t dt=4π, using cos²t=(1+cos 2t)/2.

**中文**

把 z=0 代入后，含 z 的两项都消失，只剩沿 y 的分量 x。此时积分的是 F 在边界切向上的投影，因此应与 α′ 点积。

**论证检查**　Use F along the boundary, not curl F. · Compute α′ and the dot product. · Evaluate over a full traversal.

**易失分**　边界使用 F 而不是 curl F，且此题明确要求直接算线积分。

</details>

## 选择卷全解

官方答案　**1b · 2c · 3d · 4a · 5c · 6b · 7d · 8a · 9b · 10c**

### Q1

Which statement holds for every K⊂ℝⁿ?

对 ℝⁿ 的任意子集 K，哪项恒成立？

- (a) Bounded implies compact.
- (b) Closed and bounded implies compact.
- (c) Open implies it contains its boundary.
- (d) Closed implies its complement is unbounded.

<details>
<summary>答案、英文依据和干扰项</summary>

Choose (b). The Heine–Borel theorem states that a subset of ℝⁿ is compact if and only if it is both closed and bounded.

有界控制范围，闭保证取极限时不掉出集合。在有限维欧氏空间这两个条件正好刻画紧致性。

- (a) The open unit ball is bounded but fails to contain limits of all convergent sequences in it.
- (c) The open unit ball misses its sphere, which is its boundary.
- (d) The complement of the closed set {‖x‖≥1} is the bounded open unit ball.

</details>

### Q2

For f(x,y)=x²+4y², which vector is normal to f(x,y)=5 at (1,1)?

f(x,y)=x²+4y² 的等值曲线 f=5 在 (1,1) 处的法向量是哪一个？

- (a) (4,−1)
- (b) (1,1)
- (c) (2,8)
- (d) (8,−2)

<details>
<summary>答案、英文依据和干扰项</summary>

Choose (c). Since f(1,1)=5 and ∇f(1,1)=(2,8)≠0, the gradient is normal to the regular level curve there. This follows by differentiating f(α(t))=5 along the curve.

法向要跟梯度平行。由 2dx+8dy=0 可取切向 (4,−1)，很适合反查选项。

- (a) (4,−1) is tangent.
- (b) (1,1) gives the position vector. Its coordinate ratio differs from the gradient ratio.
- (d) (8,−2) is another tangent direction.

</details>

### Q3

Classify the point (1,−1) for f(x,y)=x²+2y²−2x+4y.

判断给定二次函数在 (1,−1) 的极值类型。

- (a) Local maximum
- (b) Saddle point
- (c) Neither maximum nor minimum
- (d) Local minimum

<details>
<summary>答案、英文依据和干扰项</summary>

Choose (d). Completing the square gives f=(x−1)²+2(y+1)²−3. Both squares are nonnegative and jointly vanish only at (1,−1), so the point is a strict global minimum. Equivalently, the gradient there is zero and the Hessian diag(2,4) is positive definite.

配方后两项均向上，直接证出全局且唯一。若走 Hessian 路线，先证驻点，再用 Δ=8>0、fₓₓ=2>0。

- (a) Every nearby distinct point gives a higher value.
- (b) There is no decreasing direction from the point.
- (c) The squared terms give a strict minimum.

</details>

### Q4

What is the maximum of xy subject to x²+y²=2?

在 x²+y²=2 上，xy 的最大值是多少？

- (a) 1
- (b) 2
- (c) 0
- (d) √2

<details>
<summary>答案、英文依据和干扰项</summary>

Choose (a). Since (x−y)²≥0, 2xy≤x²+y²=2. Equality requires x=y, and (1,1) and (−1,−1) satisfy the constraint, so the maximum is 1 and is attained at both points.

看到 xy 与平方和就先试 (x−y)²。只给上界还没证最大值，须展示可行等号点。

- (b) 2 is the given sum of squares. The product is bounded by half that sum.
- (c) Axis points give zero, while (1,1) gives 1.
- (d) √2 is the circle radius, which exceeds the product bound.

</details>

### Q5

Let f=1 on the rationals in [0,1] and 0 on the irrationals. Which statement is correct?

[0,1] 上有理点取 1，无理点取 0。哪项正确？

- (a) Riemann integrable with integral 0.
- (b) Not Lebesgue measurable.
- (c) Lebesgue integrable with integral 0, but not Riemann integrable.
- (d) Lebesgue integrable with integral 1.

<details>
<summary>答案、英文依据和干扰项</summary>

Choose (c). The rationals in [0,1] form a countable measurable null set, so the indicator is Lebesgue integrable with integral zero. Every nondegenerate subinterval contains both rational and irrational points, so every lower Darboux sum is 0 and every upper Darboux sum is 1. Hence f is not Riemann integrable.

Lebesgue 按取值集合的测度处理，有理点的测度为零。Riemann 上下和按区间取上下确界，而两类点处处稠密，每个子区间的振幅都是 1。

- (a) The upper and lower Darboux integrals differ.
- (b) A countable union of measurable singletons is measurable.
- (d) The value 1 is assumed only on a null set.

</details>

### Q6

For D={0≤y≤x≤1}, what is ∬_D(x+y)dA?

D={0≤y≤x≤1} 上，求 ∬_D(x+y)dA。

- (a) 1/3
- (b) 1/2
- (c) 1
- (d) 3/2

<details>
<summary>答案、英文依据和干扰项</summary>

Choose (b). The continuous integrand is bounded on the compact triangle, so Fubini gives ∫₀¹[∫ from 0 to x (x+y)dy]dx =∫₀¹(3x²/2)dx=1/2.

竖切内下限是 0，内上限是 x。内积分是 x·x+x²/2；外积分 ∫₀¹ x²dx 才贡献 1/3。

- (a) 1/3 is ∫₀¹x²dx and misses the factor 3/2.
- (c) 1 is the integral over the entire unit square.
- (d) 3/2 is the coefficient of x² before the outer integration.

</details>

### Q7

For D={x²+y²≤4}, what is ∬_D(x²+y²)dA in polar coordinates?

在半径为 2 的圆盘上，用极坐标求 ∬_D(x²+y²)dA。

- (a) 4π
- (b) 16π
- (c) 2π
- (d) 8π

<details>
<summary>答案、英文依据和干扰项</summary>

Choose (d). After discarding the null origin, a radial seam, and the boundary circle, use 0<r<2 and 0<θ<2π with Jacobian r. The integral is 2π∫₀²r³dr=2π·4=8π.

半径平方是 r²，面积伸缩还要再乘 r。圆盘面积 4π、面积加权的平均半径平方为 2，可作独立核对。

- (a) 4π is the disk area, corresponding to integrand 1.
- (b) 16π is the strict upper bound obtained by replacing r² with its maximum 4 over the whole disk.
- (c) 2π is the angular factor alone. The radial factor is 4.

</details>

### Q8

For positive, piecewise C¹ simple closed α=∂D and F=(P,Q) of class C¹ on an open neighborhood of the region, which is Green’s circulation identity?

对区域正向边界 α=∂D 和区域开邻域中的 C¹ 场 F=(P,Q)，哪项是 Green 环流公式？

- (a) ∮α F·dr=∬_D(Qₓ−Pᵧ)dA
- (b) ∮α F·dr=∬_D(Pₓ+Qᵧ)dA
- (c) ∮α F·dr=0 for every F
- (d) ∮α F·dr=∬_D(Pᵧ−Qₓ)dA

<details>
<summary>答案、英文依据和干扰项</summary>

Choose (a). Green’s theorem for circulation with positive orientation is ∮α(P dx+Q dy)=∬_D(Qₓ−Pᵧ)dA. To check the sign, take F=(0,x) on the unit square. Only the right-hand upward edge contributes, giving 1, while Qₓ−Pᵧ=1.

dy 前的 Q 对 x 求导，减去 dx 前的 P 对 y 求导。忘号时拿单位方块和 F=(0,x) 快速校准。

- (b) The divergence integrand belongs to the outward-flux form.
- (c) F=(0,x) on the unit square gives circulation 1.
- (d) The sign would be correct for the reverse orientation.

</details>

### Q9

What is the area of z=x+y over [0,1]×[0,1]?

曲面 z=x+y 在单位正方形上的面积是多少？

- (a) 1
- (b) √3
- (c) 2
- (d) 3

<details>
<summary>答案、英文依据和干扰项</summary>

Choose (b). For r(x,y)=(x,y,x+y), the partials are (1,0,1) and (0,1,1). Their cross product is (−1,−1,1), with norm √3. Integrating this constant over the unit square gives √3.

底面只有面积 1，但斜面被拉伸。叉积的模长才是面积倍率，平方和 3 还必须开根号。

- (a) 1 is the area of the projection.
- (c) The derivatives and the unit vertical component give a norm √(1+1+1), differing from 2.
- (d) 3 is the squared norm.

</details>

### Q10

For the outward unit sphere and F=(x,y,z), what is the flux by Gauss’ theorem?

单位球面向外定向，对 F=(x,y,z) 用 Gauss 求通量。

- (a) 4π/3
- (b) 3π
- (c) 4π
- (d) 0

<details>
<summary>答案、英文依据和干扰项</summary>

Choose (c). The unit sphere is the smooth closed boundary of the unit ball, and F is C¹ on ℝ³. Since div F=3, the outward flux is 3·Vol(B₁)=3·(4π/3)=4π. Equivalently F·n=1 on the unit sphere.

球面是闭边界，先积散度 3 再乘体积。用球面上 F=n 再核对一次，通量应等于表面积。

- (a) 4π/3 is the interior volume alone.
- (b) Multiplying 3 by the volume 4π/3 does not give 3π.
- (d) Odd components do not cancel the outward flux. F·n=1 everywhere on the sphere.

</details>

## 两道定理条件诊断题

这两题用于十分钟诊断，属于另外编写的练习。

### D11

At the origin of F(x,y)=x²−y²=0, why can the regular-level conclusion fail?

F=x²−y²=0 经过原点，为什么正则等值曲线的结论可失败？

- (a) F is not C¹.
- (b) The origin is not on the level.
- (c) ∇F(0,0)=0 and the level consists of two crossing lines.
- (d) The argument fails only outside ℝ².

<details>
<summary>答案、英文依据和干扰项</summary>

Choose (c). The polynomial is C¹ and the origin lies on the level, but the gradient vanishes. The factorization (x−y)(x+y)=0 gives two distinct tangents through the origin, which precludes a regular local level curve.

先区分能否套隐函数定理与曲线真实形状。梯度零仅让定理无法保证。本题因式分解给出交叉，另证结论确实失败。

- (a) Polynomials are smooth.
- (b) F(0,0)=0.
- (d) The failure occurs at the origin of ℝ².

</details>

### D12

On (0,1)² set h(x,y)=(x²−y²)/(x²+y²)². Both iterated integrals are finite. What justifies exchanging orders using Fubini?

在 (0,1)² 上 h=(x²−y²)/(x²+y²)²。两种迭代积分均有限，何时可用 Fubini 换序？

- (a) Both iterated integrals are finite, so Fubini applies.
- (b) The unit square is bounded, so Fubini applies.
- (c) Continuity on the open square is enough.
- (d) Absolute integrability is needed for the L¹ theorem and fails here.

<details>
<summary>答案、英文依据和干扰项</summary>

Choose (d). The y-antiderivative is y/(x²+y²), so integrating y first gives ∫₀¹(1+x²)⁻¹dx=π/4. The x-antiderivative is −x/(x²+y²), giving −π/4 in the other order. To see the absolute divergence directly, on 0<y<x/2<1/2, h≥12/(25x²). Its integral on that wedge diverges since the slice width is x/2 and ∫₀¹dx/x=∞.

开正方形上的连续函数在边缘可无界。这里靠近原点时绝对值在一条楔形区至少像 1/x²，而宽度正比于 x，积分出现发散的 1/x。两个迭代值相反，不能用相互抵消来代替绝对可积。

- (a) The two finite values are unequal.
- (b) Finite area does not control an unbounded integrand.
- (c) The singularity is approached at the boundary.

</details>

## 10 道参数化变式

参数条件是题干的一部分。做完各类样卷题后，用核心变式复现方法，再用挑战题检查遗漏的分支、区域或方向。练习可按每题 2 分自评。

### V11 Non-unit direction and parameter-dependent regularity

P1 · A02 · 核心

For a real parameter a let fₐ=x²+a xy+2y² and p=(1,1). Find the gradient, directional derivative along (2,−1), and maximal unit-direction derivative with its direction. Justify regularity and give the tangent line to fₐ=a+3 at p for every a.

给定任意实数 a，求 fₐ=x²+a xy+2y² 在 p=(1,1) 的梯度、沿 (2,−1) 的方向导数、最大方向导数与对应单位方向，并证明等值线正则、求切线。

<details>
<summary>分层提示</summary>

1. 先算两偏导。
2. 两个梯度分量相差 2。
3. Isolate x by the implicit function theorem if a=−4.

</details>

<details>
<summary>英文答卷 · 中文推导</summary>

The polynomial is C¹ and ∇fₐ(p)=(a+2,a+4). The unit direction (2,−1)/√5 gives Dᵤfₐ(p)=a/√5. The gradient cannot vanish because its components differ by 2. With M=√((a+2)²+(a+4)²), Cauchy–Schwarz gives a maximum M, attained uniquely by u=(a+2,a+4)/M. We have fₐ(p)=a+3. Since at least one partial is nonzero, the implicit function theorem gives a regular local graph. The tangent equation is (a+2)(x−1)+(a+4)(y−1)=0. For a=−4 this is x=1.

a=−4 时不能解 y，但可以解 x，所以仍然正则。一条隐式切线方程自动包含竖直切线。用分量相差 2 一步排除零梯度，并用归一化直查 a/√5。

**论证检查**　Normalize (2,−1). · Check the positive Cauchy–Schwarz equality case. · Handle the possible zero of each individual partial derivative.

**易失分**　把切线总写成斜率式会漏掉 a=−4。

</details>

### V12 Zero gradient and crossing levels

P1 · A03 · 挑战

For a>0 set fₐ=x²−a²y². At the origin find every unit directional derivative, classify the stationary point, and state whether the zero level is a regular curve near the origin. Find its local branches.

设 a>0，fₐ=x²−a²y²。求原点全部单位方向导数、判驻点，并判断零等值线在原点附近是否正则、找其分支。

<details>
<summary>分层提示</summary>

1. Gradient at the origin vanishes.
2. 分别沿 x 轴和 y 轴前进。
3. Factor as (x−ay)(x+ay).

</details>

<details>
<summary>英文答卷 · 中文推导</summary>

Since fₐ is differentiable and ∇fₐ(0,0)=0, Dᵤfₐ(0,0)=0 for every unit u. For s≠0, fₐ(s,0)=s²>0 and fₐ(0,s)=−a²s²<0. Thus the origin is a saddle. The zero level factors as (x−ay)(x+ay)=0, so its branches are y=x/a and y=−x/a. They have different tangent lines, so their union has no single tangent at the origin and is not a regular curve there.

所有一阶方向导数为零仍可能是鞍点，区别在二阶。梯度为零仅说明通常的正则判据用不上。真正排除正则的是两条不同方向的线交于原点。

**论证检查**　Use differentiability and zero gradient. · Exhibit both signs arbitrarily close to the origin. · Prove failure of regularity from crossing branches.

**易失分**　不能仅从 ∇f=0 推出等值曲线一定不正则。

</details>

### V21 An equality constraint in three variables

P2 · A04 · 核心

For R>0 find and justify the absolute extrema of x+2y+2z on x²+y²+z²=R² by Lagrange multipliers.

对 R>0，用 Lagrange 法求 x+2y+2z 在球面 x²+y²+z²=R² 上的绝对最值，写出理由。

<details>
<summary>分层提示</summary>

1. g=x²+y²+z².
2. (1,2,2)=2λ(x,y,z).
3. The vector (1,2,2) has norm 3.

</details>

<details>
<summary>英文答卷 · 中文推导</summary>

The sphere is nonempty, closed by continuity of g, and bounded, so it is compact. The continuous objective attains both extrema. The C¹ constraint has ∇g=2(x,y,z)≠0 there. At any extremum, (1,2,2)=2λ(x,y,z). Taking norms gives 3=2|λ|R, so λ=±3/(2R). Hence the only candidates are ±(R/3)(1,2,2). Their values are ±3R, with the maximum at the positive point and the minimum at the negative point.

球面上梯度不消失，方程说明最优位置与目标方向平行或反平行。取模长度先确定 |λ|，两种符号都试，避免分量分开产生伪组合。

**论证检查**　Use compactness and continuity. · Show ∇g≠0 on the sphere. · Solve the coupled signs and compare both objective values.

**易失分**　球面是约束集合，检查 ∇g 在其上非零并验 R>0。

</details>

### V22 Interior saddle and disk boundary

P2 · A04 · 挑战

For R>0 find the absolute extrema of x²−y² on x²+y²≤R². Classify all interior stationary points and exhaust the boundary candidates by Lagrange multipliers.

对 R>0，求 x²−y² 在闭圆盘上的绝对最值。判断内部驻点，用 Lagrange 法列全边界候选。

<details>
<summary>分层提示</summary>

1. 分内部和圆周。
2. Boundary equations are (1−λ)x=0 and (1+λ)y=0.
3. x and y cannot both be nonzero on the candidate list.

</details>

<details>
<summary>英文答卷 · 中文推导</summary>

The disk is nonempty, closed and bounded, and f is continuous, so extrema exist. In the interior ∇f=(2x,−2y)=0 gives only the origin, which is a saddle by the opposite signs on the coordinate axes. On x²+y²=R² the constraint is C¹ with nonzero gradient. The multiplier equations are (1−λ)x=0 and (1+λ)y=0. Both coordinates cannot be nonzero, since this would require λ=1 and λ=−1. The boundary candidates are (±R,0) at λ=1 and (0,±R) at λ=−1. Their objective values are R² and −R² respectively, which are the absolute extrema.

内部找驻点，边界改成等式约束。若开头就除 x 或 y，会恰好删掉所有真正的极值点。圆盘没有角点，圆周整圈正则，候选检查在此结束。

**论证检查**　Check compactness and continuity. · Solve the interior equations and classify the origin. · On the regular boundary, split x=0 or y=0 before cancelling any factor.

**易失分**　不能把圆盘直接当圆周，也不能略过零坐标分支。

</details>

### V31 Choose the order that gives an elementary primitive

P3 · A06 · 核心

For a>0 let Dₐ={(x,y):0≤y≤x≤a}. Justify Fubini, express ∬_Dₐ e^(x²)dA in both orders, and evaluate it exactly.

对 a>0 的三角形 Dₐ，证明可用 Fubini，将 ∬_Dₐ e^(x²)dA 写成两种次序并求值。

<details>
<summary>分层提示</summary>

1. The horizontal slice is y≤x≤a.
2. Integrating y first produces x e^(x²).
3. Use u=x².

</details>

<details>
<summary>英文答卷 · 中文推导</summary>

The continuous integrand is bounded by e^(a²) on the compact triangle, so its measurable zero extension is absolutely integrable. Fubini gives ∫₀ᵃ[∫ from 0 to x e^(x²)dy]dx and ∫₀ᵃ[∫ from y to a e^(x²)dx]dy. The first gives ∫₀ᵃ x e^(x²)dx=(e^(a²)−1)/2.

两个次序都合法，但先积 x 会碰到非初等原函数。先积 y 得到截面宽 x，正好配出指数内部 x² 的导数。选择计算更短的次序是一种得分技能。

**论证检查**　Show boundedness and measurability of the zero extension. · Use vertical and horizontal slices. · Choose y first so the slice width creates an x factor.

**易失分**　分清可以换序与适合手算是两回事。

</details>

### V32 Disconnected slices on reversal

P3 · A06 · 挑战

For a>0 let Dₐ={(x,y):−a≤x≤a, 0≤y≤x²}. Write ∬_Dₐ y dA in both orders, explain why a single connected horizontal slice does not represent Dₐ, and compute the value.

对 a>0，Dₐ={−a≤x≤a, 0≤y≤x²}。写出两种次序，解释为何反序时横切需分支，并算 ∬_Dₐ y dA。

<details>
<summary>分层提示</summary>

1. 固定 y 后，条件是 |x|≥√y。
2. 反序用左右各一项。
3. 先积 y 得 x⁴/2; use evenness.

</details>

<details>
<summary>英文答卷 · 中文推导</summary>

The continuous integrand y is bounded on the compact region, so Fubini applies to the zero extension. In vertical order the integral is ∫_{−a}^a[∫₀^{x²} y dy]dx. For 0<y<a² the condition x²≥y gives [−a,−√y]∪[√y,a], with a gap. Therefore the reversed order is ∫₀^{a²}[∫_{−a}^{−√y} y dx+∫_{√y}^{a} y dx]dy. A single interval with integrand y would include missing points or omit one component. The first order gives ∫_{−a}^a x⁴/2 dx=a⁵/5.

y 正时，横切分成两片。在同一个连续区间里写原被积函数会把中间空白带也算进去。可用对称性把右半边积分乘 2，本质仍保留两片贡献。

**论证检查**　Use bounded measurable Dₐ and bounded y to invoke Fubini. · For 0<y<a² show the horizontal slice is a union of disjoint intervals. · Integrate with one correct order.

**易失分**　反序不能把 Dₐ 写成 −√y≤x≤√y，这正好取到了被排除的中间。

</details>

### V41 Shifted ellipse and scale factors

P4 · A07 · 核心

For a,b>0 and h,k∈ℝ, set q=((x−h)/a)²+((y−k)/b)² and D={q≤1}. Using x=h+ar cosθ, y=k+br sinθ, justify change of variables and compute ∬_D q dA.

对中心 (h,k)、半轴 a,b>0 的椭圆，令 q=((x−h)/a)²+((y−k)/b)²，D={q≤1}。用给定伸缩平移极坐标证明换元并积分 q。

<details>
<summary>分层提示</summary>

1. 平移只改变中心。
2. 开域用 0<r<1 and 0<θ<2π。
3. q=r² and det DT=ab r.

</details>

<details>
<summary>英文答卷 · 中文推导</summary>

After discarding the boundary ellipse, center, and the ray segment on θ=0, the map is a C¹ bijection from (0,1)×(0,2π) onto the open cut ellipse: r is the norm and θ the unique cut argument of ((x−h)/a,(y−k)/b). The determinant is ab r(cos²θ+sin²θ)=ab r>0. The deleted sets have area zero in their respective planes, and q is continuous on compact D. The transformed integral is ab∫₀^{2π}∫₀¹r³ dr dθ=πab/2.

平移前后面积倍率相同，两个方向的缩放相乘给 ab，极坐标再带 r。选开角区间避免重复覆盖，删的是有限条曲线及中心。

**论证检查**　Remove the boundary ellipse, center and one radial seam. · Show single coverage and det DT>0 on the open cut domain. · Transform q and the area element.

**易失分**　不能用 ab 代替 ab r，也不能声称在闭矩形上一一。

</details>

### V42 Spherical coordinates on a solid half-ball

P4 · A08 · 挑战

For R>0 use spherical coordinates to compute ∭_{x²+y²+z²≤R², z≥0}(x²+y²+z²)dV. Give parameter bounds and justify the substitution.

对 R>0，用球坐标计算上实半球 x²+y²+z²≤R²、z≥0 上 x²+y²+z² 的体积分，写参数范围并证明换元合法。

<details>
<summary>分层提示</summary>

1. Choose θ for azimuth and φ for polar angle.
2. Bounds: 0≤ρ≤R, 0≤φ≤π/2, 0≤θ≤2π.
3. Radial factor is ρ⁴.

</details>

<details>
<summary>英文答卷 · 中文推导</summary>

Take (x,y,z)=(ρ sinφ cosθ,ρ sinφ sinθ,ρ cosφ), with 0≤ρ≤R, 0≤φ≤π/2, 0≤θ≤2π. Removing the boundary, the axis and the azimuthal seam leaves volume-zero exclusions and a one-to-one C¹ chart on the open parameter box. There ρ is the radius, φ=arccos(z/ρ), and θ is the cut argument of x+iy. In variable order (ρ,φ,θ), the Jacobian is ρ²sinφ>0. The integrand is ρ² and bounded on the half-ball. The integral is (R⁵/5)(∫₀^{π/2}sinφ dφ)(2π)=2πR⁵/5.

φ 从 +z 轴量，因此上半球用 0 到 π/2。ρ² 本来是被积函数，另一个 ρ²来自体积微元，乘成 ρ⁴。这里是有内部的半球体，不能直接拿半球面面积代入体积分。

**论证检查**　Define φ from the positive z-axis. · Use a cut spherical chart and omit only volume-zero sets. · Include ρ² sinφ in the differential.

**易失分**　把 φ 当作从赤道向上量却仍用 sinφ，会造成不一致的坐标约定。

</details>

### V51 Downward orientation on a plane cap

P5 · A11 · 核心

For R>0 and h∈ℝ, let S be z=h+x over x²+y²≤R², oriented downward. For F=(−y,x,0), use Stokes and a direct boundary calculation to find the flux of curl F.

对 R>0 和任意 h，平面圆盘图像 z=h+x 下向定向。取 F=(−y,x,0)，用 Stokes 和直接线积分求旋度通量。

<details>
<summary>分层提示</summary>

1. Upward graph normal is (−1,0,1).
2. Use y=−R sin t for the downward boundary orientation.
3. The dot product is −R².

</details>

<details>
<summary>英文答卷 · 中文推导</summary>

The graph r(u,v)=(u,v,h+u) over u²+v²≤R² has upward cross product (−1,0,1), so a downward area vector is (1,0,−1). The compact smooth graph is regular, the boundary is smooth, and F is C¹ on ℝ³. Its compatible parametrization is α(t)=(R cos t,−R sin t,h+R cos t), 0≤t≤2π, whose projection is clockwise from +z. Here F(α)=(R sin t,R cos t,0) and α′=(−R sin t,−R cos t,−R sin t). Thus F(α)·α′=−R², and Stokes yields −2πR².

下向朝向诱导从 +z 看顺时针。斜面上的边界高度变化只改变 α′ 的第三分量，而 F 第三分量为零，平面高度与通量无关。反转方向功积分立刻变号。

**论证检查**　Use the downward normal on the graph. · Give the induced clockwise projection viewed from +z. · Verify Stokes conditions and evaluate F(α)·α′.

**易失分**　自然参数叉积先朝上，按题意翻法向和边界方向。

</details>

### V52 Close an upper hemisphere with its base

P5 · A12 · 挑战

For R>0 and c∈ℝ let S be the upper spherical hemisphere of radius R with outward normal of the half-ball. For F=(x,y,z+c), use Gauss with a planar cap to find the flux through S. Justify the hypotheses and cap orientation.

对 R>0、任意 c，S 为半径 R 上半球的球面部分。取半球体外法向，用 Gauss 补底面盘求 F=(x,y,z+c) 的通量，说明条件和盘方向。

<details>
<summary>分层提示</summary>

1. 半球体的闭边界由球面和圆盘组成。
2. div F=3 and half-ball volume=2πR³/3.
3. Disk flux is −cπR².

</details>

<details>
<summary>英文答卷 · 中文推导</summary>

Let V be the closed upper half-ball. Its boundary consists of the smooth hemisphere S and the base disk C, making a piecewise smooth closed surface. The polynomial field is C¹ on a neighborhood of V. Since div F=3, Gauss gives total outward flux 3·(2πR³/3)=2πR³. On C, the outward normal is (0,0,−1) and F·n=−c, so the disk flux is −cπR². Subtracting this disk flux yields 2πR³+cπR² through S.

Gauss 先算整个闭边界的外通量。半球体在盘的上方，盘外侧向下。若 c>0，底盘通量为负，从总量中扣掉负数会让所求的曲面通量变大。

**论证检查**　Close the hemisphere with the disk at z=0. · Use outward normal (0,0,−1) on the disk. · Compute total flux, disk flux and subtract.

**易失分**　不能直接在开半球面上套 Gauss。底盘必须取朝下法向。

</details>

## 冲刺与现场得分

### 论证预算

练习按 **40% 论证、60% 计算与结论** 自评。卷面只说明理由不全会失分，40% 是训练目标。每道 2 分练习题，可先把约 0.8 分留给条件、几何、方向或候选完备性，再把约 1.2 分留给方程、计算及结论。空白时也先落下一个已核验的条件及正确设置。

| 题 | 需要落笔的理由 | 最后检查 |
| --- | --- | --- |
| P1 | 多项式可微，给定方向单位化，Cauchy–Schwarz 及等号，点属于等值集且选定偏导非零 | 最大方向写成单位向量，切线过 p |
| P2 | 非空闭有界加连续，约束梯度在整条曲线非零，乘子覆盖所有全局候选 | 正负候选都代回目标函数 |
| P3 | 区域可测、有限测度、绝对可积，换序前读两种切片 | 两种限都完整，任选一种计算 |
| P4 | 删去点、轴段和曲线边；开域一一、C¹、Jacobian 非零 | 积分用绝对 Jacobian，角与径边界正确 |
| P5 | 参数化正则、边界相容定向、F 在开邻域 C¹、完整 Stokes 陈述 | 线积分使用 F(α)·α′，从指定方向查符号 |

可套用的英文起手句

- “The set is nonempty, closed and bounded in ℝⁿ, hence compact. Continuity gives both extrema.”
- “The zero extension is measurable and absolutely integrable, so Fubini’s theorem applies.”
- “On the open parameter domain the map is C¹ and bijective with nonzero Jacobian. The excluded sets have measure zero.”
- “The boundary orientation is induced by the chosen normal, and the field is C¹ on an open neighborhood of the surface.”

### 十分钟诊断

| 时间 | 独立写下 | 用结果定位 |
| --- | --- | --- |
| 0:00–2:30 | Q1–Q4 的选项和 P1 的单位向量、P2 的两条合法性理由 | A01–A04。可微、紧致与乘子法分开查 |
| 2:30–5:00 | Q5–Q7 的选项和 P3 两种次序的完整限、P4 的绝对 Jacobian | A05–A08。不会写横切，优先重画截面 |
| 5:00–7:30 | Q8–Q10 的选项和 P5 边界的参数式、方向 | A09–A12。口头区分面积、环流、通量 |
| 7:30–10:00 | 完成 D11–D12 并核对。每个错项旁写一个遗漏条件 | 梯度零补 A02，换序证不出绝对可积补 A05–A06 |

### 考前最后 60 分钟

1. **0–20 分钟**　按诊断错误先修。若诊断全对，重做 P3b/P4b/P5b 的设置与条件，并试 V32 或 V51。
2. **20–35 分钟**　闭卷写 TH4–TH8，每条写应用对象、正则性、方向与等式中本条实际要求的项目。
3. **35–50 分钟**　限时写一题完整 P1 或 P2，再做对应变式，核对是否把上界、候选、取到分开证明。
4. **50–60 分钟**　快速重做十道选择题，在练习答题格逐格对号。选择卷答错无扣分，最后填完每格。

书面卷可用前 5 分钟扫题、每题约 15 分钟、末 10 分钟复核。最后按「条件 → 设置 → 运算 → 结论」逐题补齐。选择卷可先用约 30 分钟做速度轮，再用 20 分钟解决跳过的题，留 10 分钟检查答题格与符号。

## 原卷位置

- `Mock_Exam_Problems_Math_I_Second_Part_2026.pdf` 第 1 页包含说明、P1–P2，第 2 页包含 P3–P5。
- `Mock_Test_Math_I_Second_Part_2026_model1.pdf` 第 1–3 页包含 Q1–Q10，第 4 页是官方答案。
- 本地核对材料见 `extracted-source.md` 与 `pages/`。
