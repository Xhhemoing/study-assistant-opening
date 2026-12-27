import { evaluateMathExpression } from "./math1-exam-verifier";

export type ExamField = { label: string; example?: string; choices?: string[] };
type Slot = ExamField & { accepts: (text: string) => boolean };
type Matrix = number[][];
const clean = (s: string) => s.trim().replace(/−/g, "-").replace(/，/g, ",").replace(/；/g, ";")
  .replace(/（/g, "(").replace(/）/g, ")");
const num = (s: string) => evaluateMathExpression(s) ?? NaN;
const near = (a: number, b: number) => Math.abs(a - b) <= 1e-7;
const same = (a: Matrix, b: Matrix) => a.length > 0 && a.length === b.length &&
  a.every((r, i) => r.length === b[i]!.length && r.every((x, j) => near(x, b[i]![j]!)));
const transpose = (a: Matrix): Matrix => a[0]?.map((_, i) => a.map(r => r[i]!)) ?? [];
const mul = (a: Matrix, b: Matrix): Matrix => a[0]?.length === b.length && b.length
  ? a.map(r => transpose(b).map(c => c.reduce((n, x, i) => n + r[i]! * x, 0))) : [];
const scale = (a: Matrix, k: number) => a.map(r => r.map(x => x * k));
const diag = (xs: number[]) => xs.map((x, i) => xs.map((_, j) => i === j ? x : 0));
const eye = (n: number) => diag(Array<number>(n).fill(1));
const column = (a: Matrix, j: number) => a.map(row => [row[j]!]);
const norm = (a: Matrix) => Math.hypot(...a.flat());
const unit = (a: Matrix) => scale(a, 1 / norm(a));
const shape = (a: Matrix, n: number, m: number) => a.length === n && a[0]?.length === m;
const orthogonal = (a: Matrix, n: number) => shape(a, n, n) && same(mul(transpose(a), a), eye(n));

// Only interpret array notation inside a field with a known mathematical role.
// Commas separate entries and semicolons separate rows. Keep a common divisor outside the brackets.
function matrix(text: string): Matrix {
  let s = clean(text);
  const identity = /^I(?:_?([1-9])|([₂₃]))$/.exec(s);
  if (identity) return eye(Number(identity[1] ?? (identity[2] === "₂" ? 2 : 3)));
  const nested = /^\[\s*(\[[^[\]]+\](?:\s*,\s*\[[^[\]]+\])*)\s*\](.*)$/.exec(s);
  if (nested) s = nested[1]!.replace(/\]\s*,\s*\[/g, ";") + nested[2]!;
  const parts = /^(-?)\[(.+)\](?:\s*\/\s*([+-]?(?:√?\d+(?:\.\d+)?|(?:sqrt|√)?\([^()]+\))))?$/.exec(s);
  if (!parts) return [];
  const rows = parts[2]!.split(";").map(row => row.split(",").map(num));
  if (rows.length > 9 || !rows.every(r => r.length === rows[0]!.length && r.length <= 9)) return [];
  const result = scale(rows, (parts[1] ? -1 : 1) / num(parts[3] ?? "1"));
  return result.flat().every(Number.isFinite) ? result : [];
}

function vector(text: string): Matrix {
  let s = clean(text).replace(/(?:ᵀ|\^T)(?=\s*(?:\/|$))/, "");
  // A denominator such as sqrt(2) has its own closing parenthesis.
  if (/^-?\(/.test(s)) {
    let depth = 0;
    for (let i = s.indexOf("("); i < s.length; i++) {
      if (s[i] === "(") depth++;
      if (s[i] === ")" && --depth === 0) {
        if (/[,;]/.test(s.slice(0, i))) s = s.slice(0, i).replace("(", "[") + "]" + s.slice(i + 1);
        break;
      }
    }
  }
  const a = matrix(/^-?\[/.test(s) ? s : "[" + s + "]");
  return a.length === 1 ? transpose(a) : a[0]?.length === 1 ? a : [];
}

function diagonal(s: string) {
  const d = /^diag\s*\((.+)\)$/i.exec(clean(s));
  return d ? diag(vector(d[1]!).flat()) : matrix(s);
}

function scalar(label: string, target: number): Slot {
  return { label, accepts: s => near(num(s), target) };
}
function arrayField(label: string, target: Matrix, isVector = false): Slot {
  return { label, example: isVector ? "(a,b,…)" : "[a,b; c,d]",
    accepts: s => same(isVector ? vector(s) : diagonal(s), target) };
}
function axis(label: string, v: Matrix, line = false): Slot {
  return { label, example: "(a,b,…)", accepts: s => {
    const a = vector(line ? s.replace(/^span\s*\{(.+)\}$/i, "$1") : s);
    const u = line ? unit(a) : a;
    return same(u, unit(v)) || same(u, scale(unit(v), -1));
  } };
}
function choice(label: string, choices: string[], target: string): Slot {
  return { label, choices, accepts: s => s === clean(target) };
}
function sheet(slots: Slot[], coupled?: (answers: string[]) => number[]) {
  return {
    fields: slots.map(({ label, example, choices }) => ({ label, example, choices })),
    check(raw: string) {
      const answers = raw.split(/\r?\n/).map(clean);
      if (answers.length !== slots.length) return null;
      const wrong = slots.flatMap((slot, i) => slot.accepts(answers[i]!) ? [] : [i]);
      return wrong.length ? wrong : coupled?.(answers) ?? [];
    },
  };
}

function simpleAnswer(q: string, k: string) {
  const m = /^(?:I[₂₃],即\s*)?(\[.+\](?:\/.+)?)$/.exec(k);
  if (m && /矩阵|matrix/i.test(q) && matrix(m[1]!).length) {
    const a = matrix(m[1]!);
    if (k.startsWith("I") && !same(a, matrix(k.slice(0, 2)))) return;
    const roots = /不同特征值\s*(\S+)\s+和\s+(\S+?)。A²/.exec(q);
    if (roots && (!same(a, eye(2)) || !roots.slice(1).every(x => near(num(x) ** 2, 1)) ||
      near(num(roots[1]!), num(roots[2]!)))) return;
    return sheet([arrayField("矩阵", a)]);
  }
  const lower = /^([a-z])\s*>\s*(.+)$/.exec(k);
  if (lower && /正定|范围|不等式/.test(q) && Number.isFinite(num(lower[2]!))) {
    const [, x, n] = lower;
    const form = /\[([a-z]),\s*([^;]+);\s*([^,]+),\s*\1\]\s*正定/.exec(q);
    if (form && (x !== form[1] || !near(num(form[2]!), num(form[3]!)) || !near(num(n!), Math.abs(num(form[2]!))))) return;
    return sheet([{ label: x + " 的取值范围", example: "不等式或区间", accepts: s => {
      const t = s.replace(/\s*([><∈])\s*/g, "$1");
      const bound = t.startsWith(x + ">") ? t.slice(2) : t.endsWith("<" + x) ? t.slice(0, -2)
        : /^\(([^,]+),\+?(?:∞|inf)\)$/i.exec(t.replace(new RegExp("^" + x + "∈"), ""))?.[1];
      return !!bound && near(num(bound), num(n!));
    } }]);
  }
  const line = /(?:^|=)span\{(.+)\}$/.exec(k);
  if (line && /ker\b|核|子空间/i.test(q) && norm(vector(line[1]!)) > 0) {
    const generator = vector(line[1]!);
    const projection = /T\(x₁,x₂\)=\((0|x₁),(0|x₂)\)/.exec(q);
    if (projection && (!shape(generator, 2, 1) || (projection[1] === "0") === (projection[2] === "0") ||
      !near(unit(generator)[projection[1] === "0" ? 1 : 0]![0]!, 0))) return;
    return sheet([axis("核的一组基 · 一个非零向量", generator, true)]);
  }
  const dims = /^(\d+)\s*×\s*(\d+)$/.exec(k);
  if (dims && /SVD|矩阵|行数|列数/i.test(q)) {
    const size = /(\d+)\s*×\s*(\d+)\s*矩阵,\s*秩为\s*(\d+)/.exec(q);
    if (size && /约化/.test(q)) {
      const [, rows, cols, rank] = size;
      const expected = q.includes("Vᵣᵀ") ? [rank, cols] : q.includes("Vᵣ") ? [cols, rank]
        : q.includes("Uᵣ") ? [rows, rank] : q.includes("Σᵣ") ? [rank, rank] : [];
      if (Number(rank) > Math.min(Number(rows), Number(cols)) || dims[1] !== expected[0] || dims[2] !== expected[1]) return;
    }
    return sheet([{ label: "尺寸（行 × 列）", example: "m × n", accepts: s => {
      const d = /^(\d+)\s*[xX×*]\s*(\d+)$/.exec(s);
      return !!d && d[1] === dims[1] && d[2] === dims[2];
    } }]);
  }
  if (/^\(.+\)(?:ᵀ(?:\/.+)?)?$/.test(k) && /向量|奇异值|坐标/.test(q) && vector(k).length) {
    const answer = vector(k);
    const spectrum = /AᵀA\s*的特征值为([^。]+)/.exec(q);
    if (spectrum && !same(answer, spectrum[1]!.split(/[、,]/).map(num).sort((a, b) => b - a).map(x => [Math.sqrt(x)]))) return;
    const pair = /A=(\[[^\]]+\]),\s*v₁=([^。]+?),\s*σ₁=([^。]+)。求\s*u₁/.exec(q);
    if (pair) {
      const a = matrix(pair[1]!), v = vector(pair[2]!), sigma = num(pair[3]!);
      if (!(sigma > 0) || !near(norm(v), 1) || !near(norm(answer), 1) ||
        !same(mul(a, v), scale(answer, sigma)) || !same(mul(transpose(a), answer), scale(v, sigma))) return;
    }
    return sheet([arrayField(/向量/.test(q) ? "向量分量" : "按题目顺序填写", answer, true)]);
  }
  if (/^[\d.+\-*/()√\s]+$/.test(k) && k.includes("√") && Number.isFinite(num(k))) {
    const outer = /x=(\([^)]+\))ᵀ,\s*y=(\([^)]+\))ᵀ。xyᵀ/.exec(q);
    if (outer && !near(norm(vector(outer[1]!)) * norm(vector(outer[2]!)), num(k))) return;
    return sheet([scalar("数值（可写根式）", num(k))]);
  }
  const polar = /^v\s*=\s*\(([^,]+),([^,]+)\)\s*mm\/s,\s*a\s*=\s*\(([^,]+),([^,]+)\)\s*mm\/s²。?$/.exec(k);
  if (polar && /径向/.test(q)) {
    const targets = polar.slice(1).map(num);
    if (!targets.every(Number.isFinite)) return;
    // When the handout gives the motion laws, validate the key at the requested instant.
    if (/(?:θ|\br)\s*=/.test(q)) {
      const theta = /θ\s*=\s*([-+]?(?:\d+(?:\.\d+)?)?)t(?:³|\^3)\s*rad\b/.exec(q);
      const radius = /\br\s*=\s*(\d+(?:\.\d+)?)t(?:²|\^2)\s*(mm|m)\b/.exec(q);
      const time = /\bt\s*=\s*(\d+(?:\.\d+)?)\s*s\b/.exec(q);
      if (!theta || !radius || !time || !/径向向外/.test(q) || !/角度增加/.test(q)) return;
      const t = Number(time[1]), c = Number(radius[1]) * (radius[2] === "m" ? 1000 : 1);
      const k = theta[1] === "-" ? -1 : Number(theta[1] === "+" || !theta[1] ? 1 : theta[1]);
      const r = c * t * t, vr = 2 * c * t, omega = 3 * k * t * t, alpha = 6 * k * t;
      const components = [vr, r * omega, 2 * c - r * omega ** 2, r * alpha + 2 * vr * omega];
      if (!components.every((v, i) => near(v, targets[i]!))) return;
    }
    return sheet(["vᵣ", "vθ", "aᵣ", "aθ"].map((name, i) => {
      const u = i < 2 ? "m/s" : "m/s²", target = targets[i]!;
      return { label: name + " (m" + u + ")", accepts: s => {
        const v = s.replace(/\^2$/, "²");
        if (v.endsWith("m" + u)) return near(num(v.slice(0, -u.length - 1)), target);
        if (v.endsWith(u)) return near(num(v.slice(0, -u.length)) * 1000, target);
        return near(num(v), target);
      } };
    }));
  }
}

function diagonalization(a: Matrix, inverse: Matrix) {
  // Normalize columns first, so rescaling an eigenvector neither changes the verdict nor hides an error.
  const basis = (s: string) => transpose(transpose(matrix(s)).map(col => unit([col])[0]!));
  return sheet([
    { label: "特征向量按列组成的 P", example: "[a,b; c,d]", accepts: s => {
      const p = basis(s);
      return shape(p, 2, 2) && Math.abs(p[0]![0]! * p[1]![1]! - p[1]![0]! * p[0]![1]!) > 1e-7;
    } },
    { label: "对应特征值 D", example: "diag(a,b)", accepts: s => {
      const d = diagonal(s);
      return shape(d, 2, 2) && near(d[0]![1]!, 0) && near(d[1]![0]!, 0);
    } },
    arrayField("A⁻¹", inverse),
  ], ([p, d]) => same(mul(a, basis(p!)), mul(basis(p!), diagonal(d!))) ? [] : [0, 1]);
}

function linearAnswer(q: string, k: string) {
  const a = matrix(/\bA\s*=\s*(\[[^\]]+\])/.exec(q)?.[1] ?? "");
  const area = /det A=(-?\d+),可逆。② 面积(\d+(?:\.\d+)?)。?$/.exec(k);
  if (area && shape(a, 3, 3) && /沿第3列展开/.test(q) && !a[0]![2] && !a[1]![2]) {
    const x = a[0]![0]!, minor = x * a[1]![1]! - a[1]![0]! * a[0]![1]!, det = minor * a[2]![2]!;
    const b = matrix(/B=(\[[^\]]+\])/.exec(q)?.[1] ?? "");
    const initial = Number(/面积(\d+(?:\.\d+)?)的/.exec(q)?.[1]);
    if (!x || !det || !near(det, num(area[1]!)) || !shape(b, 2, 2) ||
      !near(initial * Math.abs(b[0]![0]! * b[1]![1]! - b[0]![1]! * b[1]![0]!), num(area[2]!))) return;
    return sheet([scalar("第 3 行第 3 列的代数余子式", minor), scalar("det A", det),
      arrayField("仅用行倍加消元后的三个主元（依次）", [[x], [minor / x], [a[2]![2]!]], true),
      choice("A 是否可逆", ["可逆", "不可逆"], "可逆"), scalar("变换后的面积", num(area[2]!))]);
  }
  const ed = /P=(\[[^\]]+\]),D=(diag\([^)]+\))。A⁻¹=(.+?)。?$/.exec(k);
  if (ed && shape(a, 2, 2) && /对角化|PDP/.test(q)) {
    const inv = matrix(ed[3]!);
    const result = diagonalization(a, inv);
    if (same(mul(a, inv), eye(2)) && !result.check(ed.slice(1).join("\n"))?.length) return result;
  }
  const stats = /^μ=(.+?)ᵀ,C=(.+?)。主方向 (.+?)ᵀ\/(.+?),方差(.+?),占(.+?)。?$/.exec(k);
  if (stats && /协方差|谱分解/.test(q)) {
    const mean = vector(stats[1]!), c = matrix(stats[2]!), direction = vector(stats[3]! + "/" + stats[4]!);
    const variance = num(stats[5]!), share = num(stats[6]!);
    const samples = Array.from(q.matchAll(/\(([^,()]+),([^,()]+)\)/g), p => [num(p[1]!), num(p[2]!)]);
    if (!shape(c, 2, 2) || !shape(mean, 2, 1) || !near(norm(direction), 1) || !(share > 0.5 && share <= 1) ||
      !same(mul(c, direction), scale(direction, variance)) || !near(share * (c[0]![0]! + c[1]![1]!), variance)) return;
    if (samples.length) {
      const centered = samples.map(row => row.map((x, i) => x - mean[i]![0]!));
      if (!transpose(centered).every(col => near(col.reduce((s, x) => s + x, 0), 0)) ||
        !same(scale(mul(transpose(centered), centered), 1 / samples.length), c)) return;
    }
    return sheet([arrayField("均值 μ", mean, true), arrayField("协方差矩阵 C", c),
      { label: "正交单位特征基 Q（按列）", example: "[a,b; c,d]", accepts: s => orthogonal(matrix(s), 2) },
      { label: "对应的 Λ", example: "diag(a,b)", accepts: s => {
        const d = diagonal(s);
        return shape(d, 2, 2) && near(d[0]![1]!, 0) && near(d[1]![0]!, 0);
      } },
      axis("单位主方向", direction), scalar("主方向方差", variance),
      { label: "方差占比", accepts: s => near(s.endsWith("%") ? num(s.slice(0, -1)) / 100 : num(s), share) },
    ], parts => same(mul(c, matrix(parts[2]!)), mul(matrix(parts[2]!), diagonal(parts[3]!))) ? [] : [2, 3]);
  }
  const basis = /^\[v\]基=(.+?)ᵀ,\[T\]基=(\[[^\]]+\]),\[T\(v\)\]基=(.+?)ᵀ,标准坐标 (.+?)ᵀ。?$/.exec(k);
  if (basis && /换基|基坐标/.test(q)) {
    const v = vector(basis[1]!), t = matrix(basis[2]!), tv = vector(basis[3]!), standard = vector(basis[4]!);
    const b = transpose(Array.from(q.matchAll(/b[₁₂]=(\([^)]+\))ᵀ/g), m => vector(m[1]!).flat()));
    const input = vector(/v=(\([^)]+\))ᵀ/.exec(q)?.[1] ?? "");
    if (!shape(t, 2, 2) || !shape(b, 2, 2) || !same(mul(b, v), input) ||
      !same(mul(t, v), tv) || !same(mul(b, tv), standard)) return;
    const transform = /T\(x,y\)=\(([^,]+),([^)]+)\)ᵀ/.exec(q);
    if (transform) {
      const images = transform.slice(1).map(expr => transpose(b).map(([x, y]) =>
        evaluateMathExpression(expr, { x: x!, y: y! }) ?? NaN));
      if (!same(images, mul(b, t))) return;
    }
    return sheet([arrayField("[v] 基坐标", v, true), arrayField("[T] 新基矩阵", t),
      arrayField("[T(v)] 基坐标", tv, true), arrayField("T(v) 标准坐标", standard, true)]);
  }
  const composition = /^T=(\[[^\]]+\])。核、像的基均可取 \{(.+?)ᵀ\}。两次结果分别为 (.+?)ᵀ 和 (.+?)ᵀ,变换不同。?$/.exec(k);
  const transforms = /S\s*把横坐标(加倍|乘以?\s*\d+),\s*R\s*(逆时针|顺时针)转\s*90°,\s*P\s*投影到纵轴/.exec(q);
  if (composition && transforms && /PRS 与 RPS/.test(q)) {
    const factor = transforms[1] === "加倍" ? 2 : Number(transforms[1]!.replace(/乘以?/, ""));
    const sign = transforms[2] === "逆时针" ? 1 : -1;
    const s = diag([factor, 1]), r = [[0, -sign], [sign, 0]], p = diag([0, 1]), t = mul(p, mul(r, s));
    const v = vector(/输入 (\([^)]+\))ᵀ/.exec(q)?.[1] ?? "");
    const u = vector(composition[2]!);
    if (!factor || !same(t, matrix(composition[1]!)) || !shape(u, 2, 1) || u[0]![0] !== 0 || !norm(u) ||
      !same(mul(t, v), vector(composition[3]!)) || !same(mul(r, mul(p, mul(s, v))), vector(composition[4]!))) return;
    return sheet([arrayField("S", s), arrayField("R", r), arrayField("P", p), arrayField("T = PRS", t),
      axis("核的一个基向量", u, true), axis("像的一个基向量", u, true),
      arrayField("PRS 的输出", vector(composition[3]!), true), arrayField("RPS 的输出", vector(composition[4]!), true)]);
  }
}

function fullSvd(q: string, k: string) {
  const a = matrix(/\bA=(\[[^\]]+\])/.exec(q)?.[1] ?? "");
  if (!a.length || !/SVD|奇异/.test(q) || /约化|截断|reduced|truncated/i.test(q)) return;
  const m = a.length, n = a[0]!.length;
  const entry = /^U=(.+?),Σ=(.+?)(?:,V=(.+?)|。V 按列是 (.+?))。?$/.exec(k);
  if (!entry) return;
  const sigma = diagonal(entry[2]!);
  const v = entry[3] ? matrix(entry[3]) : transpose(entry[4]!.split("、").map(col => vector(col).flat()));
  const valid = (left: Matrix, right: Matrix) =>
    same(mul(mul(left, sigma), transpose(right)), a);
  const u = matrix(entry[1]!);
  if (!shape(sigma, m, n) || !orthogonal(u, m) || !orthogonal(v, n) || !valid(u, v) ||
      sigma.some((row, i) => row.some((x, j) => i === j ? x < 0 || (i > 0 && x > sigma[i - 1]![i - 1]!) : x !== 0))) return;
  const leftGram = q.includes("AAᵀ");
  return sheet([
    leftGram ? arrayField("AAᵀ", mul(a, transpose(a))) : arrayField("AᵀA", mul(transpose(a), a)),
    arrayField("Σ（降序，完整尺寸）", sigma),
    { label: "左奇异向量矩阵 U", example: "[a,b; c,d]", accepts: s => orthogonal(matrix(s), m) },
    { label: "右奇异向量矩阵 V（按列）", example: "[a,b; c,d]", accepts: s => orthogonal(matrix(s), n) },
  ], parts => valid(matrix(parts[2]!), matrix(parts[3]!)) ? [] : [2, 3]);
}

function singularValues(q: string, k: string) {
  const rankOne = /^σ₁=(.+?),u₁=x\/(.+?),v₁=y\/(.+?)。A=(\[[^\]]+\])。?$/.exec(k);
  if (rankOne && /xyᵀ/.test(q)) {
    const x = vector(/x=(\([^)]+\))ᵀ/.exec(q)?.[1] ?? ""), y = vector(/y=(\([^)]+\))ᵀ/.exec(q)?.[1] ?? "");
    const a = mul(x, transpose(y)), sigma = norm(x) * norm(y);
    if (!sigma || !same(a, matrix(rankOne[4]!)) || !near(sigma, num(rankOne[1]!)) ||
      !near(norm(x), num(rankOne[2]!)) || !near(norm(y), num(rankOne[3]!))) return;
    return sheet([scalar("σ₁", sigma), axis("u₁", x), axis("v₁", y), arrayField("乘回去的矩阵", a)],
      parts => same(scale(mul(vector(parts[1]!), transpose(vector(parts[2]!))), sigma), a) ? [] : [1, 2]);
  }

  const axes = /U=(\[[^\]]+\]\/[^,]+),Σ=(diag\([^)]+\)),V=(\[[^\]]+\]\/[^。]+)。/.exec(q);
  if (axes && /半轴/.test(q) && /^Ax=/.test(k)) {
    const u = matrix(axes[1]!), d = diagonal(axes[2]!), v = matrix(axes[3]!);
    const x = vector(/x=(\([^)]+\))ᵀ/.exec(q)?.[1] ?? "");
    if (!shape(x, 2, 1) || !orthogonal(u, 2) || !orthogonal(v, 2) || !shape(d, 2, 2)) return;
    const first = mul(transpose(v), x), second = mul(d, first), end = mul(u, second);
    const major = d[0]![0]!, minor = d[1]![1]!;
    if (!(major > minor && minor > 0) || !same(vector(/^Ax=(.+?),长度/.exec(k)?.[1] ?? ""), end)) return;
    return sheet([arrayField("Vᵀx", first, true), arrayField("ΣVᵀx", second, true),
      arrayField("Ax", end, true), scalar("‖Ax‖", norm(end)),
      scalar("长半轴长度", major), axis("长轴单位方向", column(u, 0)),
      scalar("短半轴长度", minor), axis("短轴单位方向", column(u, 1)),
      scalar("最大输出长度", major), axis("取等的单位输入之一", column(v, 0)),
      axis("另一个取等输入", column(v, 0))],
      p => same(vector(p[9]!), scale(vector(p[10]!), -1)) ? [] : [9, 10]);
  }
  return fullSvd(q, k);
}

// A bounded proof exercise: the learner must justify both attainment and the universal lower bound.
function singularDistance(q: string, k: string) {
  const given = /(?:二阶|2×2)正交矩阵,\s*A\s*=\s*U\s*diag\(([^,]+),([^)]+)\)Vᵀ/.exec(q);
  const key = /^A⁻¹=V diag\(([^,]+),([^)]+)\)Uᵀ,最大奇异值(.+?)。A₀=(.+?)u₁v₁ᵀ,最小距离(.+?)。?$/.exec(k);
  if (!given || !key || !/(?:证明|求证)任意奇异矩阵\s*B\s*(?:都不更近|无法更近)(?:。矩阵\s*2\s*范数为[^。]+|\(谱范数\))。?$/.test(q)) return;
  const a = num(given[1]!), b = num(given[2]!);
  if (!(a > b && b > 0) || ![1 / a, 1 / b, 1 / b, a, b].every((x, i) => near(x, num(key[i + 1]!)))) return;
  return sheet([
    choice("A⁻¹ 左右因子（保持原配对顺序）", ["U 和 Vᵀ", "V 和 Uᵀ", "Uᵀ 和 V", "Vᵀ 和 U"], "V 和 Uᵀ"),
    arrayField("A⁻¹ 中间的两个对角元", [[1 / a], [1 / b]], true),
    scalar("A⁻¹ 最大奇异值", 1 / b),
    arrayField("A₀ = c uᵢvᵢᵀ，填 (c,i)", [[a], [1]], true),
    scalar("‖A−A₀‖₂", b),
    choice("任取奇异矩阵 B，怎样选单位向量 x 才能保证 (A−B)x = Ax？",
      ["x ∈ im B", "x ∈ ker Bᵀ", "x ∈ ker B"], "x ∈ ker B"),
    arrayField("写 x = s v₁ + t v₂，填 ‖(A−B)x‖² 中 s²、t² 的系数", [[a * a], [b * b]], true),
    scalar("由 s²+t² = 1 得到 ‖Ax‖ 的最大统一下界", b),
    choice("用哪个关系完成最优性证明？",
      ["‖A−B‖₂ ≥ ‖(A−B)x‖", "‖A−B‖₂ ≤ ‖(A−B)x‖", "‖A−B‖₂ = ‖(A−B)x‖"], "‖A−B‖₂ ≥ ‖(A−B)x‖"),
  ]);
}

export function structuredExamAnswer(prompt: string, key: string, proof: boolean) {
  const q = clean(prompt), k = clean(key);
  if (proof) return singularDistance(q, k);
  return simpleAnswer(q, k) ?? linearAnswer(q, k) ?? singularValues(q, k);
}
