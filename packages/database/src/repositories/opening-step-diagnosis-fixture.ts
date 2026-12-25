import type { TransactionSql } from "postgres";
export const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
export const anchor={purpose:"learning_help",attemptId:id(1),itemVersionId:id(2),courseId:id(3)} as const;
export const scope={workspaceId:id(4),ownerUserId:id(5)}; export const target={userTurnId:id(6),jobId:id(7)};
const promptId=id(8),keyId=id(9),sourceId=id(10),activityId=id(11),revisionId=id(12);
const spec={kind:"teaching_question",specVersion:"teaching-question-v1",activityId,teachingUnitId:id(13),documentId:id(14),revisionId,revisionNumber:1,contentVersion:1,blockId:promptId,answerBlockId:keyId};
export const integral=String.raw`计算 $\int_1^3 \frac{2x}{1+x^2}\,dx$`;
export const basis="求由向量 (1,0,1),(0,1,1) 张成子空间的一组基";
export function fixture(stem:string,key:string,answer:string,options:{stale?:boolean;wrongStem?:boolean;missingSource?:boolean;photo?:boolean}={}){
 const sourceRefs=[{sourceId,version:1}];
 let savedAnswer=answer;
 const calls:string[]=[];
 const db=Object.assign((parts:TemplateStringsArray,..._:unknown[])=>{const q=parts.join("?").replace(/\s+/g," ").trim(); calls.push(q);
  if(!/^(SELECT|WITH|INSERT|UPDATE|DELETE)\b/.test(q))return {fragment:q};
  if(q.startsWith("SELECT t.attempt_id"))return Promise.resolve([{attempt_id:anchor.attemptId,context_anchor:anchor,learning_session_id:id(15),course_id:anchor.courseId,privacy_epoch:1}]);
  if(q.startsWith("SELECT v.stem_snapshot"))return Promise.resolve([{stem_snapshot:stem,session_id:id(15),observation_id:id(16),submitted_at:new Date(),source_ids:[sourceId],source_versions:{[sourceId]:1},evaluation_spec:spec,teaching_revision_id:revisionId,teaching_block_id:promptId,activity_id:activityId}]);
  if(q.startsWith("SELECT to_jsonb(root)")){const o={id:id(16),answer:savedAnswer,answer_revision:1,attempt_id:anchor.attemptId,item_version_id:anchor.itemVersionId,course_id:anchor.courseId,session_id:id(15),revision_kind:"submit",source_ids:[sourceId],source_versions:{[sourceId]:1},workspace_history_revision:1,verdict_source:"self_report",outcome:"correct",...(options.photo?{grading_work_source:{id:sourceId,version:1,physicalPage:1}}:{})};return Promise.resolve([{original:o,current:o,previous:null}]);}
  if(q.endsWith("AS included"))return Promise.resolve([{included:true}]);
  if(q.startsWith("SELECT ref FROM jsonb_array_elements"))return Promise.resolve([]);
  if(q.startsWith("SELECT r.blocks,s.block_order,s.source_refs"))return Promise.resolve(options.stale?[]:[{blocks:[{id:promptId,type:"prompt",content:{text:options.wrongStem?stem+"（另题）":stem,interaction:{kind:"numeric"}}},{id:keyId,type:"answer_key",content:{answer:key}}],block_order:[{blockId:promptId,position:0,role:"prompt",blockType:"prompt"},{blockId:keyId,position:1,role:"answer_key",blockType:"answer_key"}],source_refs:sourceRefs}]);
  if(q.startsWith("SELECT s.version,s.mime"))return Promise.resolve(options.missingSource?[]:[{version:1,mime:"text/plain",has_figures:false}]);
  if(q.startsWith("SELECT ")&&!q.includes("FROM "))return {fragment:q};
  throw new Error("Unexpected SQL "+q);
 },{json:(x:unknown)=>x}) as unknown as TransactionSql;
 return {db,calls,setAnswer:(x:string)=>savedAnswer=x};
}
export const stepsA="u=1+x^2\nu:[1,10]\nln(10)-ln(1)=ln(10)";
export const stepsB="u=1+x^2\nu:[2,10]\nln(10)-ln(2)=ln(10)";
export const stepsC="u=x^2+1\nu:[2,10]\nln(10)-ln(2)=ln(5)";


