import { verifyScalarEquivalence, verifySubstitutionBounds, verifySubspaceBasis } from "@aistudy/domain/symbolic-equivalence";

/** Read-only, bounded diagnosis. It is not a grade, a misconception assignment, or mastery evidence. */
export type ExactStepDiagnosis = { code: "bounds" | "log_difference" | "dependent_basis" | "wrong_span" | "checked";
  line: number; text: string; observationId: string; answerRevision: number };
type Focus = Omit<ExactStepDiagnosis,"observationId"|"answerRevision">;
const footer = "这只是当前写法的核对，不是独立掌握记录。";
const hint = (code: Focus["code"], line: number, text: string): Focus => ({code, line, text: `${text}\n\n${footer}`});
const compact = (value: string) => value.replace(/[ \t]/g, "");
const splitNumericToken = (value:string) => /\d[ \t]+\d/.test(value);
const fenced = (value: string) => { const s=value.trim(); return s.startsWith("$") && s.endsWith("$") && !s.slice(1,-1).includes("$") ? s.slice(1,-1) : s; };
const boundedNumber = "(?:0|[1-9]\\d{0,2})";
const positiveRatio = "[1-9]\\d{0,6}(?:/[1-9]\\d{0,6})?";
function ratioFromLog(value: string): string | null {
  const match = new RegExp(`^(?:ln|\\\\ln)\\((${positiveRatio})\\)$`).exec(compact(fenced(value)));
  return match?.[1] ?? null;
}
function sameRatio(a: string, b: string): boolean { return verifyScalarEquivalence(a,b).status === "equivalent"; }

function integralFocus(stem: string, key: string, submission: string): Focus | null {
  // Closed, rendered text only: ∫ 2x/(c+x²) dx with ascending nonnegative integer bounds and c>0.
  const range = `(?:\\{(${boundedNumber})\\}|([0-9]))`;
  const integral = new RegExp(`^(?:计算|求定积分)[:：]?\\$\\\\int_${range}\\^${range}\\\\frac\\{2x\\}\\{(?:(\\d{1,3})\\+x\\^2|x\\^2\\+(\\d{1,3}))\\}(?:\\\\,)?dx\\$$`);
  const m=integral.exec(compact(stem));
  if (!m) return null;
  const a=Number(m[1]??m[2]), b=Number(m[3]??m[4]), c=Number(m[5]??m[6]);
  if (!(a>=0 && a<b && c>0 && c<=999)) return null;
  const low=c+a*a, high=c+b*b;
  const keyRatio=ratioFromLog(key);
  if (!keyRatio || !sameRatio(keyRatio,`${high}/${low}`)) return null;
  // Preserve actual physical line numbers; no search for a matching substring in arbitrary worked prose.
  const lines=submission.split(/\r?\n/).map((line,index)=>({line:index+1,value:compact(fenced(line))})).filter(row=>row.value);
  if (lines.length!==3) return null;
  const [l1,l2,l3]=lines;
  const change=/^u=([0-9x+^()]{1,32})$/.exec(l1!.value);
  if (!change || verifyScalarEquivalence(change[1]!,`${c}+x^2`,{variable:"x"}).status!=="equivalent") return null;
  const bounds=new RegExp(`^u[:：]\\[(${boundedNumber}|[1-9]\\d{3,6}),(${boundedNumber}|[1-9]\\d{3,6})\\]$`).exec(l2!.value);
  if (!bounds) return null;
  const checked=verifySubstitutionBounds({lower:a,upper:b,substitution:change[1]!,variable:"x",transformedLower:bounds[1]!,transformedUpper:bounds[2]!});
  if (checked.status==="inequivalent" && checked.reason==="transformed_bounds_mismatch") return hint("bounds",l2!.line,
    `第 ${l2!.line} 行的换元区间与原来的上下限不一致。先不要算对数，把 x=${a} 和 x=${b} 分别代入你第 ${l1!.line} 行的 u，再按原顺序写上下限。`);
  if (checked.status!=="equivalent") return null;
  // Diagnose the subtraction only after the earlier displayed bounds are verified. Don't guess from the final number.
  const diff=new RegExp(`^ln\\((${positiveRatio})\\)-ln\\((${positiveRatio})\\)=(ln\\(${positiveRatio}\\))$`).exec(l3!.value);
  if (!diff || !sameRatio(diff[1]!,String(high)) || !sameRatio(diff[2]!,String(low))) return null;
  const finalRatio=ratioFromLog(diff[3]!);
  if (!finalRatio) return null;
  const decision=verifyScalarEquivalence(finalRatio,`${high}/${low}`).status;
  if (decision==="inequivalent") return hint("log_difference",l3!.line,
    `第 ${l2!.line} 行的换元上下限已经对齐。问题出在第 ${l3!.line} 行：两项对数做差时，应把对数里的数相除，这一步的合并结果与两个端点的商不一致。保留这两个端点，重新写成一个对数。`);
  return decision==="equivalent" ? hint("checked",l3!.line,"已核对换元、换元后的上下限和最后对数差，这三处一致。可以再独立做一道换端点的题。") : null;
}

function vectorList(value: string): string[][] | null {
  let text=compact(fenced(value)).replaceAll("（","(").replaceAll("）",")").replaceAll("，",",");
  // Only explicit lists of rational row vectors; each row here is one whole vector, not matrix columns.
  if (text.startsWith("基=")) text=text.slice(2);
  if (text.startsWith("{") && text.endsWith("}")) text=text.slice(1,-1);
  const entry="-?(?:0|[1-9]\\d{0,3})(?:/[1-9]\\d{0,3})?";
  const vector=`\\(${entry}(?:,${entry}){0,7}\\)`;
  if (!new RegExp(`^${vector}(?:,${vector}){0,7}$`).test(text)) return null;
  const out=[...text.matchAll(/\(([^()]+)\)/g)].map(match=>match[1]!.split(","));
  return out.length && out.every(row=>row.length===out[0]!.length) ? out : null;
}
function basisFocus(stem:string,key:string,submission:string): Focus|null {
  const match=/^求由向量(.+)张成子空间的一组基[。？?]?$/.exec(compact(stem));
  if (!match) return null;
  const original=vectorList(match[1]!),reference=vectorList(key);
  if (!original || !reference || verifySubspaceBasis(original,reference).status!=="equivalent") return null;
  const lines=submission.split(/\r?\n/).map((value,index)=>({value,line:index+1})).filter(row=>row.value.trim());
  if (lines.length!==1) return null;
  const student=vectorList(lines[0]!.value);
  if (!student || student[0]!.length!==reference[0]!.length) return null;
  const result=verifySubspaceBasis(reference,student),line=lines[0]!.line;
  if (result.status==="equivalent") return hint("checked",line,"你列出的向量线性无关，而且张成了题目的同一个空间；它们不必和参考基长得一样。这里只核对这组基，没有替你验证未写出的推导。" );
  if (result.status!=="inequivalent") return null;
  if (result.reason==="student_vectors_dependent") return hint("dependent_basis",line,
    `第 ${line} 行列出的候选向量存在线性相关关系，即使可能张成同一空间，也不是一组基。先找出能用其他向量表示的那个向量，再检查保留的向量是否仍张成题目空间。这里只核对候选向量，不猜前面哪一步算错。`);
  if (result.reason==="rank_or_span_mismatch") return hint("wrong_span",line,
    `第 ${line} 行的候选向量没有张成题目的同一空间。先检查这些向量是否都在原空间，再核对候选组的秩；不要仅凭向量数量判断。这里只核对候选向量，不猜未写出的推导。`);
  return null;
}
/** Cheap gate before re-reading a teacher-key publication on an unrelated attempt. */
export function isExactStepQuestion(stem:string):boolean { return stem.length<=400 && /^(?:(?:计算|求定积分)[:：]?\s*\$\\int_|求由向量)/.test(stem); }
export function diagnoseExactTeachingSteps(stem:string,key:string,answer:string): Focus|null {
  if (stem.length>400 || key.length>400 || answer.length>1200 || [stem,key,answer].some(splitNumericToken)) return null;
  return integralFocus(stem,key,answer) ?? basisFocus(stem,key,answer);
}

