// Shadow-model reference. Unit of time and stability is one day.
export type Memory = { short: number; long: number; difficulty: number; stock: number; at: number; shortAt: number; longAt: number };
export type Recall = { at: number; correct: boolean; independentFresh: boolean; rho: number };
const clip = (x:number,a:number,b:number) => Math.max(a,Math.min(b,x));
export const stockCap = 0.4, refillPerDay = 0.08, maxFraction = 0.55;

export function initialMemory(at: number): Memory {
  if (!Number.isFinite(at)) throw new Error('invalid time');
  return {short:.35,long:1.6,difficulty:5,stock:stockCap,at,shortAt:at,longAt:at};
}
function curve(gap:number,s:number,d:number) {
  return Math.exp(d*Math.log1p(Math.expm1(Math.log(.9)/d)*gap/s));
}
export function review(s: Memory, e: Recall): {state:Memory; predicted:number; longGain:number} {
  if (![s.short,s.long,s.difficulty,s.stock,s.at,s.shortAt,s.longAt,e.at,e.rho].every(Number.isFinite) ||
      e.at<s.at || s.shortAt>s.at || s.longAt>s.at || e.rho<0 || e.rho>1 ||
      s.short<.02 || s.short>14 || s.long<.25 || s.long>3650 || s.stock<0 || s.stock>stockCap || s.difficulty<1 || s.difficulty>10)
    throw new RangeError('invalid causal state or evidence');
  const dt=e.at-s.at;
  const predicted=.6*curve(e.at-s.shortAt,s.short,-.8)+.4*curve(e.at-s.longAt,s.long,-.25);
  const available=Math.min(stockCap,s.stock+refillPerDay*dt);
  const window=Math.max(0,1-Math.abs((predicted-.8)/.1));
  const eligible=e.correct && e.independentFresh && dt>0;
  const fraction=eligible ? maxFraction*window*e.rho*(11-s.difficulty)/10 : 0;
  const longGain=Math.min(available*fraction,3650-s.long);
  const lapse=!e.correct && e.independentFresh;
  return {predicted,longGain,state:{at:e.at,shortAt:e.at,longAt:longGain>0 || lapse ? e.at : s.longAt,
    short:clip(s.short*(e.correct ? 1+.4*(1.5-predicted) : .55),.02,14),
    long:lapse ? Math.max(.25,.85*s.long) : s.long+longGain,
    difficulty:clip(s.difficulty+(e.independentFresh ? .3*(predicted-Number(e.correct)) : 0),1,10),stock:available-longGain}};
}

export type Task = { id:string; skill:string; duration:number; load:number; gap:number; starts:number[];
  old:number|null; fixed?:boolean; required:boolean; value:(start:number)=>number };
export type Week = { slotsPerDay:number; caps:number[]; tasks:Task[] };

// Each candidate start is prefiltered by availability and release/deadline. Stocks include breaks/locks.
// A partial result explicitly lists unplaced work. Only proven-feasible placements are committed.
export function repairWeek(w:Week,budgetMs=12,now=()=>performance.now()) {
  const deadline=now()+budgetMs, plan=new Map<string,number>();
  const tasks=w.tasks, byId=new Map(tasks.map(t=>[t.id,t]));
  if (!Number.isInteger(w.slotsPerDay)||w.slotsPerDay<=0||w.caps.length!==7||w.caps.some(x=>!Number.isFinite(x)||x<0)||byId.size!==tasks.length) throw Error('bad calendar');
  for (const t of tasks) if(!Number.isInteger(t.duration)||t.duration<=0||!Number.isFinite(t.load)||t.load<0||!Number.isInteger(t.gap)||t.gap<0||(t.fixed && t.old===null)) throw Error('bad task');
  const allowedStarts=new Map(tasks.map(t=>[t.id,new Set(t.starts)]));
  function conflicts(t:Task,s:number,p:Map<string,number>) {
    const day=Math.floor(s/w.slotsPerDay), end=s+t.duration;
    if (!Number.isInteger(s)||day<0||day>=7||end>(day+1)*w.slotsPerDay||!allowedStarts.get(t.id)!.has(s)) return null;
    const blockers:Task[]=[]; let load=t.load;
    for (const [id,z] of p) {
      if (id===t.id) continue;
      const u=byId.get(id)!;
      const gap=t.skill && t.skill===u.skill ? Math.max(t.gap,u.gap) : 0;
      if (s<z+u.duration+gap && z<end+gap) blockers.push(u);
      if (Math.floor(z/w.slotsPerDay)===day) load+=u.load;
    }
    return {blockers,withinCap:load<=w.caps[day]!};
  }
  const val=(t:Task,s:number)=>t.value(s)-(t.old===null?0:(s===t.old?0:1)+.1*Math.abs(s-t.old));
  // Locked appointments are hard. A conflicting pair is already a valid conflict explanation.
  for(const t of tasks.filter(j=>j.fixed)) {
    const c=conflicts(t,t.old!,plan);
    if(!c||c.blockers.length||!c.withinCap) return {status:'fixed-conflict',plan,unplaced:[t.id]};
    plan.set(t.id,t.old!);
  }
  const rest=tasks.filter(t=>!t.fixed).sort((a,b)=>Number(b.required)-Number(a.required)||a.starts.length-b.starts.length||a.id.localeCompare(b.id));
  // Retain existing legal assignments before inserting displaced tasks.
  for(const t of rest) if(t.old!==null) {
    const c=conflicts(t,t.old,plan);
    if(c?.withinCap && !c.blockers.length) plan.set(t.id,t.old);
  }
  // Build a complete feasible incumbent early. Improvements below can be interrupted safely.
  const inserted:Task[]=[];
  for(const t of rest) {
    if(!t.required || plan.has(t.id) || now()>=deadline) continue;
    for(const s of t.starts) {
      if(now()>=deadline) break;
      const c=conflicts(t,s,plan);
      if(c?.withinCap && !c.blockers.length) {plan.set(t.id,s);inserted.push(t);break;}
    }
  }
  let timedOut=false;
  outer: for(const t of rest) {
    if(plan.has(t.id)) continue;
    let best: {score:number; s:number; moved?:[string,number]}|undefined;
    // A direct insertion leaves every scheduled task in place. Check these cheap moves first.
    for(const s of t.starts) {
      if(now()>=deadline) {timedOut=true;break;}
      const c=conflicts(t,s,plan);
      if(!c?.withinCap || c.blockers.length) continue;
      const score=val(t,s);
      if(!best||score>best.score) best={score,s};
    }
    if(best) {
      if(t.required || best.score>0) plan.set(t.id,best.s);
      if(timedOut) break outer;
      continue;
    }
    if(timedOut) break outer;
    for(const s of t.starts) {
      if(now()>=deadline) {timedOut=true;break;}
      const c=conflicts(t,s,plan);
      if(!c||c.blockers.length>1) continue;
      // One ejection. On pure capacity conflicts try already placed tasks on the same day.
      const blockers=c.blockers.length ? c.blockers : [...plan.keys()].map(id=>byId.get(id)!).filter(j=>Math.floor(plan.get(j.id)!/w.slotsPerDay)===Math.floor(s/w.slotsPerDay));
      for(const u of blockers) {
        if(u.fixed) continue;
        const old=plan.get(u.id)!, shadow=new Map(plan); shadow.delete(u.id);
        const free=conflicts(t,s,shadow);
        if(!free?.withinCap || free.blockers.length) continue;
        shadow.set(t.id,s);
        for(const z of u.starts) {
          if(now()>=deadline) {timedOut=true;break;}
          const next=conflicts(u,z,shadow);
          if(!next?.withinCap || next.blockers.length) continue;
          const score=val(t,s)+val(u,z)-val(u,old);
          if(!best||score>best.score) best={score,s,moved:[u.id,z]};
        }
        if(timedOut) break;
      }
      if(timedOut) break;
    }
    if(best && (t.required || best.score>0)) { if(best.moved) plan.set(...best.moved);plan.set(t.id,best.s); }
    if(timedOut) break outer;
  }
  // Move only newly inserted tasks in this last pass. A timeout preserves a valid incumbent.
  for(const t of inserted) {
    if(now()>=deadline) {timedOut=true;break;}
    let bestStart=plan.get(t.id)!, bestScore=val(t,bestStart);
    for(const s of t.starts){
      if(now()>=deadline) {timedOut=true;break;}
      const score=val(t,s);
      if(score<=bestScore) continue;
      const c=conflicts(t,s,plan);
      if(c?.withinCap && !c.blockers.length){bestStart=s;bestScore=score;}
    }
    plan.set(t.id,bestStart);
  }
  const unplaced=tasks.filter(t=>t.required && !plan.has(t.id)).map(t=>t.id);
  return {status:unplaced.length ? 'partial' : 'feasible',timedOut,plan,unplaced};
}
