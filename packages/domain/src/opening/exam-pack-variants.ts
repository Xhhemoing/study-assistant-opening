import { evaluateMathExpression } from "./math1-exam-verifier";

export type ExamVariant = Readonly<{ prompt: string; answer: string; check?: "turns" | "form"; explanation?: string }>;

// Same-method practice only. The blind-transfer generator deliberately changes the method.
type Exercise = {
  family: string;
  work: string;
  answer: string;
  hint?: "motion" | "cramer" | "volume" | "rowOps";
  alternatives: () => string[];
  transfer?: (used: Set<string>) => ExamVariant | undefined;
  explanation?: string;
};

function near(n: number) {
  return Array.from({ length: 18 }, (_, i) => n + (i % 2 ? -1 : 1) * (1 + Math.floor(i / 2)))
    .filter(k => k > 0 && k < 100 && String(k).length === String(n).length);
}

function fraction(n: number, d: number) {
  let a = Math.abs(n), b = d;
  while (b) [a, b] = [b, a % b];
  return d === a ? String(n / a) : `${n / a}/${d / a}`;
}

function formula(prompt: string) {
  const body = prompt
    .replace(/^(?:求极限|计算|求解|解方程|求|Compute\b|Evaluate\b|Find\b|Solve\b)\s*[:：]?\s*/i, "")
    .replace(/[.。?？]$/, "").trim()
    .replace(/^\$([^$]+)\$$/, "$1").replace(/^\\\((.+)\\\)$/, "$1")
    .replace(/\\(?:left|right)|\\[,!]/g, "").replace(/\\(?:to|rightarrow)|->/g, "→")
    .replace(/\\(?:d|t)?frac\{([^{}]+)\}\{([^{}]+)\}/g, "($1)/($2)")
    .replace(/\\begin\{vmatrix\}([^&]+)&([^&]+)\\\\([^&]+)&([^&]+)\\end\{vmatrix\}/, "det([[$1,$2],[$3,$4]])")
    .replace(/\\(lim|sin|det)/g, "$1").replace(/\\int/g, "∫")
    .replace(/\btimes\b|\\times|\\cdot|[×·]/gi, "*").replace(/−/g, "-").replace(/²/g, "^2").replace(/³/g, "^3")
    .replace(/^∫_(?:0|\{0\})\^(?:\{([1-9])\}|([1-9])(?=\s|x))/, "∫_0^($1$2)")
    .replace(/\^\{([2-5])\}/g, "^$1").replace(/′/g, "'").replace(/，/g, ",");
  if (/\d\s+\d/.test(body)) return "";
  return body.replace(/\s+/g, "").replace(/^lim_?\{(x→\d+)\}/, "lim$1").replace(/^lim_?\((x→\d+)\)/, "lim$1");
}

// With v(t) = a t² - b t, the only possible interior turn is at b/a.
// Keep the three results in SI order and use integer arithmetic for tenths of a second.
function motion(a: number, b: number, tenths: number): Exercise {
  const turns = a * tenths > 10 * b;
  const displacement = tenths ** 2 * (2 * a * tenths - 30 * b);
  const distance = turns ? displacement * a ** 2 + 2000 * b ** 3 : -displacement * a ** 2;
  const answers = [
    fraction(distance, 6000 * a ** 2),
    fraction(displacement, 600 * tenths),
    fraction(distance, 600 * a ** 2 * tenths),
  ];
  return {
    family: "motion", hint: "motion", answer: answers.join("; "),
    explanation: [
      `令 v(t)=0，除起点外还有 t=${fraction(b, a)} s。` +
        (turns ? "区间内速度由负变正，路程要分段。" : "它不在区间内部，途中没有反向。"),
      `取 s(0)=0，积分得 s(t)=${a}t³/3−${b}t²/2，位移 s(${tenths / 10})=${fraction(displacement, 6000)} m。`,
      (turns ? `折返点的位置为 ${fraction(-(b ** 3), 6 * a ** 2)} m。把前后两段位移的绝对值相加` : "取位移的绝对值") +
        `，路程为 ${answers[0]} m。`,
      `平均速度用位移除以时间，得 ${answers[1]} m/s。平均速率用路程除以时间，得 ${answers[2]} m/s。`,
    ].join("\n"),
    work: [turns, Math.sign(displacement), tenths % 10 === 0, b % a === 0].join(","),
    alternatives: () => near(Math.floor(tenths / 10)).map(k => motionText(a, b, k + tenths % 10 / 10)).concat(
        [2, 3, 4, 5].map(k => motionText(a * k, b * k, tenths / 10))),
    transfer: used => {
      // Cross the nonzero root. An endpoint at v=0 is not a turn inside the interval.
      for (const t of [1, 2, 4, 3, 5, 6]) {
        for (const k of [a, 2, 3, 4, 5, 6]) {
          const n = k * t + (turns ? 1 : -1);
          if (n < 1 || n > 99) continue;
          const next = motion(k, n, 10 * t);
          if (used.has("motion" + next.answer)) continue;
          used.add("motion" + next.answer);
          return { prompt: motionText(k, n, t), answer: next.answer + (turns ? ";0" : ";1"), check: "turns",
            explanation: next.explanation };
        }
      }
    },
  };
}

function motionText(a: number, b: number, t: number) {
  return "v(t) = (" + a + "t² - " + b + "t) m/s, 0 ≤ t ≤ " + t +
    " s. Find distance traveled, average velocity and average speed.";
}

// Remove one leading question label for matching only. Keep the printed prompt and all conditions.
function withoutQuestionLabel(prompt: string) {
  return prompt.trim().replace(/^(?:#{1,4}\s*)?(?:(?:Problem|Question|Exercise|Example|Q|例题?|练习)\s*\d+|题\s*\d+(?=\s*[:：])|第[一二三四五六七八九十百\d]+[题道]|【\d+】|\d+(?=\s*[.、．)）](?!\d)))\s*[.、．:：)）]?\s*/i, "");
}

// Positive leading coefficient. Verify the actual option text, never a fixed answer letter.
export function classifyForm(stem: string) {
  const match = /^Classify q\(x,y\)\s*=\s*([1-9]\d?)?x(?:²|\^2)\s*([+−-])\s*(\d{1,2})xy\s*\+\s*([1-9]\d?)?y(?:²|\^2) over the reals[.?]?$/.exec(withoutQuestionLabel(stem));
  if (!match) return;
  const a = Number(match[1] ?? 1), h = Number(match[3]) / (match[2] === "+" ? 2 : -2), c = Number(match[4] ?? 1);
  const det = a*c - h*h;
  return { id: [a, h, c].join(","), sign: Math.sign(det), explanation: formReason(a, h, c),
    label: det < 0 ? "Indefinite" : det > 0 ? "Positive definite" : "Positive semidefinite but not positive definite" };
}

function formReason(a: number, h: number, c: number) {
  const det = a*c - h*h;
  const ratio = fraction(2 * Math.abs(h), 2 * a);
  const rest = fraction(4 * Math.abs(det), 4 * a);
  const square = (a === 1 ? "" : a) + (h === 0 ? "x²" : `(x ${h < 0 ? "−" : "+"} ${ratio === "1" ? "" : ratio + "·"}y)²`);
  const direction = fraction(-2 * h, 2 * a);
  return [
    `xy 项由两个对称位置给出，所以 2H₁₂ = ${2 * h}，H₁₂ = ${h}，det H = ${det}。`,
    "配方得 q = " + square + (det === 0 ? "" : ` ${det > 0 ? "+" : "−"} ${rest === "1" ? "" : rest + "·"}y²`) + "。",
    det > 0 ? "两项均非负，只有原点能同时取零，所以正定。"
      : det === 0 ? `q(${direction}, 1) = 0，排除了正定。完全平方说明所有方向都非负，所以半正定。`
      : `q(1, 0) = ${a}，q(${direction}, 1) = −${rest}。能取正值也能取负值，所以不定。`,
  ].join("\n");
}

export function formVariants(sign: number, used: Set<string>): [ExamVariant, ExamVariant] | undefined {
  const pick = (same: boolean): ExamVariant | undefined => {
    for (let a = 1; a <= 8; a++) for (let c = 2; c <= 9; c++) for (let h = 2; h <= 9; h++) {
      const det = a*c - h*h;
      const id = [a,h,c].join(",");
      if ((Math.sign(det) === sign) !== same || used.has(id)) continue;
      used.add(id);
      return { check: "form", prompt: "Classify q(x,y) = " + (a === 1 ? "" : a) + "x² + " + (2*h) + "xy + " + c + "y² over the reals.",
        explanation: formReason(a,h,c),
        answer: [h, det, det < 0 ? "IND" : det > 0 ? "PD" : "PSD"].join(";") };
    }
  };
  const now = pick(true), later = pick(false);
  return now && later ? [now, later] : undefined;
}

function appliedExercise(stem: string): Exercise | null {
  const body = stem.replace(/−/g, "-").replace(/\s+/g, " ").trim();
  const matrix = /^已知\s*A\s*=\s*\[\s*(-?\d{1,4})\s*,\s*(-?\d{1,4})\s*;\s*(-?\d{1,4})\s*,\s*(-?\d{1,4})\s*\](?:[，,]\s*回答下列问题)?[。:：]?\s*\d+[.、]\s*求(?:矩阵\s*)?(?:A\s*的)?(秩|迹|行列式)[。?？]?$/.exec(body);
  if (matrix) {
    const [a,b,c,d] = matrix.slice(1,5).map(Number) as [number,number,number,number];
    const det = a*d - b*c;
    const answer = matrix[5] === "迹" ? a+d : matrix[5] === "行列式" ? det
      : det !== 0 ? 2 : a || b || c || d ? 1 : 0;
    return { family: "sharedMatrix", answer: String(answer), work: matrix[5]!, alternatives: () => [] };
  }
  const trip = /^v\(t\) *= *\((\d{1,2})t(?:²|\^2) *- *(\d{1,2})t\) m\/s, 0 (?:≤|<=) t (?:≤|<=) (\d{1,2}(?:\.\d)?) s\. Find distance traveled, average velocity and average speed[.?]?$/.exec(body)
    ?? /^A particle moves along a (?:horizontal|straight) path with a velocity of v *= *\((\d{1,2})t(?:²|\^2) *- *(\d{1,2})t\) m\/s, where t is the time in seconds\. (?:If it is initially located at the origin [O0], determine|Determine) the distance traveled in (\d{1,2}(?:\.\d)?) s, and the particle['’]s average velocity and average speed during the time interval\.$/.exec(body);
  if (trip) {
    const a = Number(trip[1]), b = Number(trip[2]), t = Number(trip[3]);
    return a && b && t ? motion(a, b, Math.round(10 * t)) : null;
  }
  const system = /^(?:Use Cramer['’]s rule for the system |Solve )?([1-9])x *\+ *y *= *(-?\d{1,2}), *x *- *y *= *(-?\d{1,2})\. (?:Then x *= *_*|Find x)[.?]?$/.exec(body);
  if (system) {
    const a = Number(system[1]), b = Number(system[2]), c = Number(system[3]);
    const answer = fraction(b + c, a + 1);
    return { family: "cramer", hint: "cramer", answer,
      work: [Math.sign(b), Math.sign(c), Math.sign(b + c), answer.includes("/")].join(","),
      alternatives: () => near(Math.abs(b)).flatMap(k => [c, ...near(Math.abs(c)).map(n => n * Math.sign(c))]
        .map(n => "Use Cramer's rule for the system " + a + "x + y = " + k * Math.sign(b) + ", x - y = " + n + ". Find x.")) };
  }
  const volume = /^A linear transformation of (?:R|ℝ)(?:³|\^3) has standard matrix M with det M *= *(-?[1-9]\d?)\. A solid has volume ([1-9]\d?) before the transformation\. What is its volume afterwards\?$/.exec(body);
  if (volume) {
    const det = Number(volume[1]), v = Number(volume[2]);
    return { family: "volume", hint: "volume", answer: String(Math.abs(det) * v),
      work: String(Math.sign(det)), alternatives: () => near(v).map(k => body.replace("volume " + v, "volume " + k)) };
  }
  const ops = /^Let det A *= *(-?[1-9]\d?) for a square matrix A\. Matrix B is obtained by interchanging two rows of A, multiplying one row by (-?[1-9]\d?), and then adding a multiple of one row to a different row\. What is det B\?$/.exec(body);
  if (ops) {
    const det = Number(ops[1]), scale = Number(ops[2]);
    return { family: "rowOps", hint: "rowOps", answer: String(-det * scale),
      work: String(Math.sign(det * scale)), alternatives: () => near(Math.abs(scale)).filter(k => k > 1)
        .map(k => body.replace("by " + scale + ",", "by " + k * Math.sign(scale) + ",")) };
  }
  return null;
}

// Parse the entire stem. Never discard qualifications such as a domain or a second subquestion.
function solve(prompt: string): Exercise | null {
  if (prompt.length > 360) return null;
  const stem = withoutQuestionLabel(prompt);
  const applied = appliedExercise(stem);
  if (applied) return applied;
  const s = formula(stem);
  const square = /^limx→([1-9])\(x\^2-(\d{1,2})\)\/\(x-([1-9])\)$/.exec(s);
  if (square) {
    const a = Number(square[1]);
    if (Number(square[2]) !== a * a || Number(square[3]) !== a) return null;
    return { family: "squares", work: "cancel", answer: String(2 * a),
      alternatives: () => near(a).map(k => `lim_{x→${k}} (x^2-${k * k})/(x-${k})`) };
  }
  const sine = /^limx→0sin\(([2-9])\*?x\)\/(?:x|\(([2-9]?)x\))$/.exec(
    s.replace(/^(limx→0)\((sin\([2-9]\*?x\))\)\//, "$1$2/"),
  );
  if (sine) {
    const a = Number(sine[1]), b = Number(sine[2] || 1);
    if (a === b) return null;
    const answer = fraction(a, b);
    const reduced = answer !== `${a}/${b}`;
    return { family: "sine", work: `${b === 1},${a > b},${answer.includes("/")},${reduced}`, answer,
      alternatives: () => near(a).flatMap(k => (b === 1 ? [1] : [b, ...near(b)]).map(j =>
        `lim_{x→0} sin(${k}x)/${j === 1 ? "x" : "(" + j + "x)"}`)) };
  }
  const linear = /^([2-9])\*?x([+-])([1-9]\d?)=([1-9]\d?)$/.exec(s);
  if (linear) {
    const a = Number(linear[1]), b = Number(linear[2]! + linear[3]), c = Number(linear[4]);
    if (b === c) return null;
    const answer = fraction(c - b, a);
    return { family: "linear", work: `${Math.sign(b)},${Math.sign(c-b)},${answer.includes("/")},${String(Math.abs(c-b)).length}`, answer,
      alternatives: () => near(c).flatMap(k => [a, ...near(a)].map(j => `${j}x${linear[2]}${Math.abs(b)}=${k}`)) };
  }
  const det = /^det\(\[\[(-?\d),(-?\d)\],\[(-?\d),(-?\d)\]\]\)$/.exec(s);
  if (det) {
    const v = det.slice(1).map(Number);
    const [a, b, c, d] = v as [number, number, number, number];
    const result = a * d - b * c;
    if (!result) return null;
    const pattern = v.map(x => [Math.sign(x), Math.abs(x) === 1, v.indexOf(x)]);
    return { family: "det2", work: JSON.stringify([pattern, Math.sign(result), String(result).length]), answer: String(result),
      alternatives: () => v.flatMap((x, i) => near(Math.abs(x)).flatMap(k => {
        const next = v[(i + 1) % 4]!;
        return [Math.abs(next), ...near(Math.abs(next))].map(j => {
          const [p, q, r, t] = v.map(y => y === x ? Math.sign(y) * k : y === next ? Math.sign(y) * j : y);
          return `det([[${p},${q}],[${r},${t}]])`;
        });
      })) };
  }
  const integral = /^∫_0\^\(([1-9])\)([2-9]?)x\^([2-5])dx$/.exec(s);
  if (integral) {
    const b = Number(integral[1]), a = Number(integral[2] || 1), n = Number(integral[3]);
    const answer = fraction(a * b ** (n + 1), n + 1);
    return { family: "power", work: `${n},${a === 1},${b === 1},${answer.includes("/")},${a % (n + 1) === 0}`, answer,
      alternatives: () => [b, ...near(b)].flatMap(k => [a, ...near(a)].map(j => `∫_0^${k} ${j === 1 ? "" : j}x^${n} dx`)) };
  }
  const derivative = /^(?:设)?f\(x\)=([2-9])x\^([2-5])([+-][2-9])x,(?:求|find)?f'\(([1-9])\)=?$/.exec(s);
  if (derivative) {
    const a = Number(derivative[1]), n = Number(derivative[2]), b = Number(derivative[3]), t = Number(derivative[4]);
    const result = a * n * t ** (n - 1) + b;
    return { family: "derivative", work: `${Math.sign(result)},${String(result).length}`, answer: String(result),
      alternatives: () => [a, ...near(a)].flatMap(k => [Math.abs(b), ...near(Math.abs(b))].map(j =>
        `f(x)=${k}x^${n}${b > 0 ? "+" : "-"}${j}x, f'(${t})=?`)) };
  }
  const product = /^([1-9]\d?)\*([1-9]\d?)$/.exec(s);
  if (product) {
    const a = Number(product[1]), b = Number(product[2]);
    if (a < 2 || b < 2) return null;
    const carry = (a % 10) * (b % 10) >= 10;
    return { family: "product", work: `${carry},${a === b},${a % 10 === 0},${b % 10 === 0},${String(a * b).length}`,
      answer: String(a * b), alternatives: () => near(b).flatMap(k => [a, ...near(a)].map(j => `${j} × ${k}`)) };
  }
  return null;
}

export function matchExamExercise(prompt: string, targets: readonly string[]) {
  const exercise = solve(prompt);
  if (!exercise) return null;
  if (exercise.family === "motion") return { ...exercise, conflict: targets.length > 0 };
  const expected = evaluateMathExpression(exercise.answer)!;
  const conflict = targets.some(target => {
    const cleaned = target.trim().replace(/[。.]$/, "");
    const value = evaluateMathExpression(exercise.family === "linear" || exercise.family === "cramer" ? cleaned.replace(/^x\s*=\s*/, "") : cleaned);
    return value === null || !Number.isFinite(value) || Math.abs(value - expected) > 1e-10;
  });
  return { ...exercise, conflict };
}

export function selectExamVariants(source: Exercise, used: Set<string>): [ExamVariant, ExamVariant] | undefined {
  const pair: ExamVariant[] = [];
  for (const prompt of source.alternatives()) {
    const candidate = solve(prompt);
    if (!candidate || candidate.family !== source.family || candidate.work !== source.work) continue;
    const { answer } = candidate;
    if (used.has(source.family + answer) || pair.some(v => v.answer === answer)) continue;
    pair.push({ prompt, answer, ...(candidate.explanation && { explanation: candidate.explanation }) });
    if (pair.length === 1 && source.transfer) {
      used.add(source.family + answer);
      const next = source.transfer(used);
      if (next) return [pair[0]!, next];
    }
    if (pair.length === 2) {
      for (const v of pair) used.add(source.family + v.answer);
      return [pair[0]!, pair[1]!];
    }
  }
  return undefined;
}
