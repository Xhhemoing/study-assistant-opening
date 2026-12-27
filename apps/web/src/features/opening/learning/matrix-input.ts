import { isSupportedMatrixEntry, preservesMatrixNumericLiterals } from "@aistudy/domain";
import type { MatrixExerciseSpec } from "@aistudy/contracts";

export type MatrixInputResult =
  | { ok: true; kind: "dimensions" | "matrix" | "json"; canonical: string; rows?: number; cols?: number; cells?: string[][] }
  | { ok: false; error: string };

const MAX_DIM = 4;
const MAX_ABS = 1_000_000;

/** Replace ASCII minus with typographic minus for aligned matrix display. */
export function formatMatrixEntry(value: string | number): string {
  return String(value).trim().replace(/^-(?!0(?:\/|$))/, "−").replace(/\/-/, "/−");
}

/** Expected output shape for automatic grading; null for dimensions so the stem never leaks the answer. */
export function expectedMatrixShape(spec: MatrixExerciseSpec): { rows: number; cols: number } | null {
  if (spec.exerciseKey === "dimensions" || spec.exerciseKey === "nearest") return null;
  if (spec.exerciseKey === "multiplication") {
    return { rows: spec.matrixA.length, cols: spec.matrixB?.[0]?.length ?? 0 };
  }
  return { rows: spec.matrixA.length, cols: spec.matrixA[0]?.length ?? 0 };
}

function normalizeText(raw: string): string {
  return raw
    .replace(/\r\n?/gu, "\n")
    .replace(/[\uFF10-\uFF19]/gu, ch => String(ch.charCodeAt(0) - 0xff10))
    .replace(/[\u2212\u2013]/gu, "-")
    .replaceAll("\uFF0B", "+")
    .replaceAll("\uFF0F", "/")
    .replaceAll("\uFF0C", ",")
    .replace(/[\u3000\t]/gu, " ");
}

function parseEntryToken(raw: string, row: number, col: number): { json: string; display: string } | { error: string } {
  const loc = `第 ${row + 1} 行第 ${col + 1} 列`;
  if (/^[+-]?\d{1,7}$/.test(raw)) {
    const value = BigInt(raw);
    if (value < BigInt(-MAX_ABS) || value > BigInt(MAX_ABS)) {
      return { error: `${loc}数值超出范围：${raw}。` };
    }
    const json = String(value);
    return { json, display: formatMatrixEntry(json) };
  }
  const frac = /^([+-]?\d{1,7})\/([+-]?\d{1,7})$/.exec(raw);
  if (frac) {
    const den = BigInt(frac[2]!);
    if (den === 0n) return { error: `${loc}的分母不能为零：${raw}。` };
    return { json: JSON.stringify(raw), display: formatMatrixEntry(raw) };
  }
  if (/^[+-]?\d{1,7}\.\d{1,12}$/.test(raw)) {
    const unsigned = raw.startsWith("+") ? raw.slice(1) : raw;
    const normalized = unsigned.replace(/^(-?)0+(?=\d)/, "$1");
    if (!preservesMatrixNumericLiterals(normalized) || !isSupportedMatrixEntry(Number(normalized))) {
      return { error: `${loc}小数超出精确范围：${raw}，请改用分数。` };
    }
    return { json: normalized, display: formatMatrixEntry(normalized) };
  }
  if (raw.includes("/")) {
    return { error: `${loc}分数格式有误：${raw}。请写成 a/b，中间不要加空格。` };
  }
  return { error: `${loc}“${raw}”无法识别，请输入整数、小数或分数（如 -3、0.5、1/2）。` };
}

function parseJsonInput(exerciseKey: MatrixExerciseSpec["exerciseKey"], answer: string): MatrixInputResult {
  let decoded: unknown;
  try {
    decoded = JSON.parse(answer);
  } catch {
    return {
      ok: false,
      error: exerciseKey === "dimensions"
        ? "请先写行数，再写列数，中间留一个空格。"
        : "数组格式无法识别；分数需加引号（如 [[\"1/2\",-1]]），也可以去掉方括号按空格分列、换行分行填写。",
    };
  }
  if (!preservesMatrixNumericLiterals(answer)) return { ok: false, error: "有数字超出精确范围，请改用分数。" };
  if (exerciseKey === "dimensions") {
    if (Array.isArray(decoded) && decoded.length === 2 && decoded.every(v => typeof v === "number" && Number.isSafeInteger(v) && v > 0)) {
      return { ok: true, kind: "json", canonical: answer, rows: 1, cols: 2, cells: [[String(decoded[0]), String(decoded[1])]] };
    }
    return { ok: false, error: "请用两个正整数表示行数和列数。" };
  }
  if (Array.isArray(decoded) && decoded.length > 0 && decoded.every(row => Array.isArray(row))) {
    const rows = decoded as unknown[][];
    const colCount = rows[0]!.length;
    if (rows.length > MAX_DIM || colCount > MAX_DIM) return { ok: false, error: "每个矩阵最多填 4 行、4 列。" };
    for (let r = 0; r < rows.length; r++) {
      if (rows[r]!.length === 0) return { ok: false, error: `第 ${r + 1} 行为空，请补齐后再提交。` };
      if (rows[r]!.length !== colCount) {
        return { ok: false, error: `第 ${r + 1} 行有 ${rows[r]!.length} 列，与第 1 行的 ${colCount} 列不一致，请检查行列数后再提交。` };
      }
    }
    const cells: string[][] = [];
    for (let r = 0; r < rows.length; r++) {
      const displayRow: string[] = [];
      for (let c = 0; c < rows[r]!.length; c++) {
        const cell = rows[r]![c];
        if ((typeof cell !== "string" && typeof cell !== "number") || !isSupportedMatrixEntry(cell)) {
          return { ok: false, error: `第 ${r + 1} 行第 ${c + 1} 列的数字无法核算，请检查数值或分数。` };
        }
        displayRow.push(formatMatrixEntry(cell));
      }
      cells.push(displayRow);
    }
    return { ok: true, kind: "json", canonical: answer, rows: rows.length, cols: colCount, cells };
  }
  return { ok: false, error: "请把矩阵的每一行写在单独的一行。" };
}

/** Parse either space/newline plain text or legacy JSON matrix arrays without altering legacy bytes. */
export function parseMatrixInput(exerciseKey: MatrixExerciseSpec["exerciseKey"], answer: string): MatrixInputResult {
  if (exerciseKey === "nearest") return { ok: true, kind: "json", canonical: answer };
  const trimmed = answer.trim();
  if (!trimmed) return { ok: false, error: "请先填写答案。" };
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) return parseJsonInput(exerciseKey, answer);

  const lines = normalizeText(trimmed).split(/[\n;；]/u).map(line => line.trim());
  if (lines.some(line => !line || /^,|,\s*,|,$/u.test(line))) return { ok: false, error: "有一行或一格没填，请补齐后再提交。" };
  if (exerciseKey === "dimensions") {
    const parts = /^([1-9]\d?)(?:\s*[,×xX]\s*|\s+)([1-9]\d?)$/.exec(lines[0]!);
    if (lines.length !== 1 || !parts) return { ok: false, error: "请在同一行填写两个正整数，行数在前，列数在后。" };
    const r = Number(parts[1]), c = Number(parts[2]);
    return { ok: true, kind: "dimensions", canonical: `[${r},${c}]`, rows: 1, cols: 2, cells: [[String(r), String(c)]] };
  }

  if (lines.length > MAX_DIM) return { ok: false, error: `最多支持 ${MAX_DIM} 行，请检查是否多换了行。` };
  const jsonRows: string[] = [];
  const cells: string[][] = [];
  let colCount = 0;

  for (let r = 0; r < lines.length; r++) {
    const tokens = lines[r]!.split(/[\s,]+/).filter(Boolean);
    if (tokens.length === 0) continue;
    if (r === 0) colCount = tokens.length;
    if (tokens.length !== colCount) {
      return { ok: false, error: `第 ${r + 1} 行有 ${tokens.length} 列，与第 1 行的 ${colCount} 列不一致。请按空格分列、换行分行填写。` };
    }
    if (colCount > MAX_DIM) return { ok: false, error: `最多支持 ${MAX_DIM} 列，请检查是否漏了换行或多了空格。` };
    const jsonCells: string[] = [];
    const displayRow: string[] = [];
    for (let c = 0; c < tokens.length; c++) {
      const parsed = parseEntryToken(tokens[c]!, r, c);
      if ("error" in parsed) return { ok: false, error: parsed.error };
      jsonCells.push(parsed.json);
      displayRow.push(parsed.display);
    }
    jsonRows.push(`[${jsonCells.join(",")}]`);
    cells.push(displayRow);
  }
  return { ok: true, kind: "matrix", canonical: `[${jsonRows.join(",")}]`, rows: cells.length, cols: colCount, cells };
}

/** Only reformat answers that were actually recorded in the evaluator's array format. */
export function parseDisplayMatrix(key: MatrixExerciseSpec["exerciseKey"], answer: string): string[][] | null {
  if (!answer.trimStart().startsWith("[")) return null;
  const parsed = parseJsonInput(key, answer);
  return parsed.ok ? parsed.cells ?? null : null;
}
