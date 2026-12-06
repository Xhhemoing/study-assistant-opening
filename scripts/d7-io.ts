import {readFile} from 'node:fs/promises';
import {createHash,randomInt} from 'node:crypto';
import {auditD7,shuffledIds} from './d7';

type Stratum='low'|'high';
type SourceBytes={dataset:Uint8Array;results:Uint8Array};
type EvaluationSource = SourceBytes & { reviewedCaseIds: ReadonlySet<string> };
type SourceHashes={dataset:string;results:string};
type Plan={schema:1;batch:string;source:SourceHashes|null;fixed:[number,number];low:string[];high:string[];digest:string};
function object(x:unknown):Record<string,unknown>{if(!x||typeof x!=='object'||Array.isArray(x))throw Error('expected object');return x as Record<string,unknown>;}
function strings(x:unknown):string[]{if(!Array.isArray(x)||!x.every(s=>typeof s==='string'&&s.trim().length>0))throw Error('bad audit IDs');return x;}
function stratum(x:unknown):Stratum{if(x!=='low'&&x!=='high')throw Error('bad stratum');return x;}
function parseBody(value:unknown) {
  const row=object(value),low=strings(row.low),high=strings(row.high),N=low.length+high.length;
  if(row.schema!==1||typeof row.batch!=='string'||!row.batch.trim()||N===0||N>2000||new Set([...low,...high]).size!==N)throw Error('invalid batch or duplicate ID');
  const f=row.fixed;
  if(!Array.isArray(f)||f.length!==2||!f.every((n,i)=>Number.isSafeInteger(n)&&n>=0&&n<=[low.length,high.length][i]!))throw Error('invalid preplanned sample counts');
  let source:SourceHashes|null=null;
  if(row.source!=null){const r=object(row.source);if(typeof r.dataset!=='string'||typeof r.results!=='string'||![r.dataset,r.results].every(v=>/^[0-9a-f]{64}$/.test(v)))throw Error('invalid source hashes');source={dataset:r.dataset,results:r.results};}
  return {schema:1 as const,batch:row.batch,source,fixed:[f[0],f[1]] as [number,number],low,high};
}
function digest(x:ReturnType<typeof parseBody>){return createHash('sha256').update(JSON.stringify(x)).digest('hex');}
function sourceHashes(files:SourceBytes):SourceHashes{
  const hash=(x:Uint8Array)=>createHash('sha256').update(x).digest('hex');
  return {dataset:hash(files.dataset),results:hash(files.results)};
}
export function makePlan(manifest:unknown,files?:SourceBytes):Plan{
  const data=object(manifest); if(!Array.isArray(data.cases))throw Error('expected cases');
  const bins={low:[] as string[],high:[] as string[]};
  for(const c of data.cases){const r=object(c);if(typeof r.id!=='string')throw Error('bad case');bins[stratum(r.stratum)].push(r.id);}
  const body=parseBody({schema:1,batch:data.batch,fixed:data.fixed,source:files?sourceHashes(files):null,...bins});
  body.low=shuffledIds(body.low,randomInt);body.high=shuffledIds(body.high,randomInt);
  return {...body,digest:digest(body)};
}
export function reportForLog(plan:unknown,labels:unknown,files?:EvaluationSource){
  const frozen=object(plan), p=parseBody(plan), hash=digest(p), log=object(labels);
  if(frozen.digest!==hash||log.planDigest!==hash||!Array.isArray(log.observations))throw Error('audit plan/log mismatch');
  if (files) {
    const actual = sourceHashes(files);
    if (!p.source || p.source.dataset !== actual.dataset || p.source.results !== actual.results) {
      throw Error('audit belongs to different evaluation inputs');
    }
    const plannedIds = [...p.low, ...p.high];
    if (plannedIds.length !== files.reviewedCaseIds.size || plannedIds.some(id => !files.reviewedCaseIds.has(id))) {
      throw Error('audit plan must include exactly the reviewed evaluation cases');
    }
  }
  const h={low:{N:p.low.length,n:0,x:0},high:{N:p.high.length,n:0,x:0}};
  for(const entry of log.observations){
    const r=object(entry), g=stratum(r.stratum), a=h[g];
    if(typeof r.id!=='string'||p[g][a.n]!==r.id||typeof r.error!=='boolean')throw Error('skipped, repeated, or invalid observation');
    a.n++; a.x+=Number(r.error);
  }
  const {fixedLookUpperCount,...result}=auditD7(h.low,h.high);
  return {batch:p.batch,planDigest:hash,planCounts:p.fixed,observed:h,...result,
    fixedLookUpperCount:h.low.n===p.fixed[0]&&h.high.n===p.fixed[1]?fixedLookUpperCount:null};
}
export async function readPlannedAudit(planPath:string,labelPath:string,files?:EvaluationSource){
  const [p,l]=await Promise.all([readFile(planPath,'utf8'),readFile(labelPath,'utf8')]);
  return reportForLog(JSON.parse(p),JSON.parse(l),files);
}
