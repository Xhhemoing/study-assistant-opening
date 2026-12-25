import { describe, it, expect, vi } from "vitest";
import { readTutorAttemptContext, assertTutorAttemptContext } from "./opening-tutor-attempt-context";
import { anchor, scope, target, id, integral, basis, stepsA, stepsB, stepsC, fixture } from "./opening-step-diagnosis-fixture";
vi.mock("./opening-study-context",()=>({resolveOpeningStudyContext:vi.fn(async()=>anchor)}));
describe("actual scoped tutor attempt native read, no grade writes",()=>{
 it.each([["wrong lower",integral,"ln(5)",stepsA,"bounds",2],["wrong difference",integral,"ln(5)",stepsB,"log_difference",3],["valid alternative",integral,"ln(5)",stepsC,"checked",3],["dependent basis",basis,"(1,0,1),(0,1,1)","基={(1,0,1),(0,1,1),(1,1,2)}","dependent_basis",1],["alternate basis",basis,"(1,0,1),(0,1,1)","基={(1,1,2),(1,-1,0)}","checked",1]])("%s",async(name,stem,key,a,code,line)=>{const f=fixture(String(stem),String(key),String(a));const r=await readTutorAttemptContext(f.db,scope,target);console.log("BRIDGE",name,JSON.stringify((r as any).stepDiagnosis));expect((r as any).stepDiagnosis).toMatchObject({code,line,observationId:id(16),answerRevision:1});expect(r?.effectiveGrading).toBeNull();expect(f.calls.every(q=>!/^(INSERT|UPDATE|DELETE)\b/.test(q))).toBe(true);});
 it.each([["key false",integral,"ln(10)",stepsA,{}],["alternate substitution",integral,"ln(5)","u=x^2\nu:[1,9]\nln(10)-ln(2)=ln(5)",{}],["final only",integral,"ln(5)","ln(10)",{}],["wrong source",integral,"ln(5)",stepsA,{missingSource:true}],["stale",integral,"ln(5)",stepsA,{stale:true}],["mismatched stem",integral,"ln(5)",stepsA,{wrongStem:true}],["photo",integral,"ln(5)",stepsA,{photo:true}],["ambiguous rendered subscript",String.raw`计算 $\int_12^3 \frac{2x}{1+x^2}\,dx$`,"ln(5)",stepsA,{}],["split digit",integral,"ln(5)","u=1+x^2\nu:[2,1 0]\nln(10)-ln(2)=ln(5)",{}]] as const)("withholds diagnosis: %s",async(_,stem,key,a,opts)=>{const f=fixture(stem,key,a,opts);const r=await readTutorAttemptContext(f.db,scope,target);expect((r as any).stepDiagnosis??null).toBeNull();});
 it("current answer refence changes: previous diagnosis cannot publish",async()=>{const f=fixture(integral,"ln(5)",stepsA);const before=await readTutorAttemptContext(f.db,scope,target);expect((before as any).stepDiagnosis).toBeTruthy();f.setAnswer(stepsB);await expect(assertTutorAttemptContext(f.db,scope,target,before!)).rejects.toMatchObject({code:"CONFLICT"});});
});



