import {
  scalar,
  derivative,
  limitAt,
  equations,
  substitution,
  unsure,
  type Domain,
  type Equation,
  type Substitution,
  type Result,
} from "./w3-expression";
import {
  tcpTrace,
  pageTrace,
  elementary,
  type TcpState,
  type TcpRow,
  type PageRow,
  type Matrix,
  type RowOp,
} from "./w3-machines";

export type StepProbe =
  | {
      kind: "scalar" | "derivative";
      left: string;
      right: string;
      domain?: Domain;
    }
  | { kind: "equations"; left: Equation; right: Equation; domain?: Domain }
  | { kind: "limit"; source: string; at: string; claim: string }
  | { kind: "substitution"; data: Substitution }
  | {
      kind: "matrix";
      before: Matrix;
      operation: RowOp;
      after: Matrix;
      factor: string;
    }
  | {
      kind: "tcp";
      flavour: "Reno" | "NewReno";
      initial: TcpState;
      rows: readonly TcpRow[];
    }
  | { kind: "pages"; cap: number; rows: readonly PageRow[] };
export function verifyStep(p: StepProbe): Result {
  // Accept ordinary parsed data. External schemas bind the trusted problem and revision.
  try {
    switch (p.kind) {
      case "scalar":
        return scalar(p.left, p.right, p.domain);
      case "derivative":
        return derivative(p.left, p.right, p.domain);
      case "equations":
        return equations(p.left, p.right, p.domain);
      case "limit":
        return limitAt(p.source, p.at, p.claim);
      case "substitution":
        return substitution(p.data);
      case "matrix":
        return elementary(p.before, p.operation, p.after, p.factor);
      case "tcp":
        return tcpTrace(p.flavour, p.initial, p.rows);
      case "pages":
        return pageTrace(p.cap, p.rows);
      default:
        return unsure("unsupported-step");
    }
  } catch (e) {
    if (e instanceof TypeError) return unsure("malformed-step");
    throw e;
  }
}

/** Wire boundary: UTF-16 code units; upstream can cap raw UTF-8 bytes before decoding.
 * The shallow lexical check ignores brackets inside strings and handles escaped quotes.
 */
export function verifyStepJSON(text: string): Result {
  if (typeof text !== "string" || text.length > 49152)
    return unsure("frame-size");
  let depth = 0,
    string = false,
    escaped = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (string) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') string = false;
      continue;
    }
    if (c === '"') string = true;
    else if (c === "{" || c === "[") {
      if (++depth > 16) return unsure("frame-depth");
    } else if (c === "}" || c === "]") {
      if (--depth < 0) return unsure("frame-syntax");
    }
  }
  if (depth || string) return unsure("frame-syntax");
  try {
    return verifyStep(JSON.parse(text) as StepProbe);
  } catch (e) {
    if (e instanceof SyntaxError) return unsure("frame-syntax");
    throw e;
  }
}
