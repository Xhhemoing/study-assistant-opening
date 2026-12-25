import {expect,it} from "vitest";
import {projectProofFocus,type ProofFeedback} from "./answer-interpretation";
const step=(stepIndex:number,verdict:"correct"|"incorrect"|"unverified",required=true)=>({stepIndex,verdict,required,claim:"原步骤",feedback:"意见",repairPrompt:"复查"});
const focus=(coverage:ProofFeedback["coverage"],steps:ProofFeedback["steps"])=>projectProofFocus({coverage,steps});
it("is read-only and distinguishes documented first error from undetermined issues",()=>{
 const s=[step(2,"incorrect"),step(1,"correct")];expect(focus("complete",s)).toMatchObject({kind:"first_reported",stepIndex:2});expect(s[0]!.stepIndex).toBe(2);
 expect(focus("complete",[step(1,"incorrect"),step(2,"incorrect")])).toMatchObject({kind:"first_reported",stepIndex:1});
 for(const c of [focus("partial",s),focus("complete",[step(3,"incorrect")]),focus("complete",[step(1,"unverified"),step(2,"incorrect")])]) expect(c.kind).toBe("check_reported");
 for(const c of [projectProofFocus(undefined),focus("unreadable",s),focus("complete",[step(1,"incorrect",false)]),focus("complete",[step(1,"correct")])])expect(c.kind).toBe("need_work");
});