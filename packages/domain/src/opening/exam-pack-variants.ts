import { evaluateMathExpression } from "./math1-exam-verifier";

export type ExamVariant = Readonly<{ prompt: string; answer: string }>;

// Same-method practice only. The blind-transfer generator deliberately changes the method.
type Exercise = {
  family: string;
  work: string;
  answer: string;
  hint?: "motion" | "cramer" | "volume" | "rowOps";
  alternatives: () => string[];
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
    work: [turns, Math.sign(displacement), tenths % 10 === 0, b % a === 0].join(","),
    alternatives: () => near(Math.floor(tenths / 10)).map(k =>
      "v(t) = (" + a + "t² - " + b + "t) m/s, 0 ≤ t ≤ " + (10 * k + tenths % 10) / 10 +
      " s. Find distance traveled, average velocity and average speed."),
  };
}

function appliedExercise(stem: string): Exercise | null {
  const body = stem.replace(/−/g, "-").replace(/\s+/g, " ").trim();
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
  const stem = prompt.trim().replace(/^(?:#{1,4}\s*)?(?:(?:Problem|Question|Exercise|Example|Q|例题?|练习)\s*\d+|第[一二三四五六七八九十百\d]+[题道]|【\d+】|\d+(?=\s*[.、．)）](?!\d)))\s*[.、．:：)）]?\s*/i, "");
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
    pair.push({ prompt, answer });
    if (pair.length === 2) {
      for (const v of pair) used.add(source.family + v.answer);
      return [pair[0]!, pair[1]!];
    }
  }
  return undefined;
}
