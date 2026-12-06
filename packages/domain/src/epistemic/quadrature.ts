// Standard normal nodes and normalized weights, rounded once to binary64.
export type Rule = ReadonlyArray<readonly [number, number]>;
export const GH3: Rule = [
  [-1.7320508075688772, 0.16666666666666666],
  [0, 0.66666666666666663],
  [1.7320508075688772, 0.16666666666666666],
];
export const GH7: Rule = [
  [-3.7504397177257425, 0.00054826885597221778],
  [-2.3667594107345411, 0.030757123967586498],
  [-1.1544053947399682, 0.24012317860501273],
  [0, 0.45714285714285713],
  [1.1544053947399682, 0.24012317860501273],
  [2.3667594107345411, 0.030757123967586498],
  [3.7504397177257425, 0.00054826885597221778],
];
export const GH15: Rule = [
  [-6.3639478888298386, 8.5896498996332705e-10],
  [-5.1900935913047812, 5.9754195979206046e-07],
  [-4.1962077112690155, 5.642146405189017e-05],
  [-3.2890824243987664, 0.0015673575035499562],
  [-2.4324368270097581, 0.017365774492137605],
  [-1.6067100690287297, 0.089417795399844402],
  [-0.799129068324548, 0.23246229360973222],
  [0, 0.31825951825951826],
  [0.799129068324548, 0.23246229360973222],
  [1.6067100690287297, 0.089417795399844402],
  [2.4324368270097581, 0.017365774492137605],
  [3.2890824243987664, 0.0015673575035499562],
  [4.1962077112690155, 5.642146405189017e-05],
  [5.1900935913047812, 5.9754195979206046e-07],
  [6.3639478888298386, 8.5896498996332705e-10],
];

// Positive eight-point Gauss–Legendre panels; transition locations are in standardized z.
const GL8:Rule=[
  [-.9602898564975363,.1012285362903763],[-.7966664774136267,.2223810344533745],
  [-.5255324099163290,.3137066458778873],[-.1834346424956498,.3626837833783620],
  [.1834346424956498,.3626837833783620],[.5255324099163290,.3137066458778873],
  [.7966664774136267,.2223810344533745],[.9602898564975363,.1012285362903763]
];
export function logadd(a:number,b:number):number{
  const h=Math.max(a,b);return h===-Infinity?h:h+Math.log1p(Math.exp(Math.min(a,b)-h));
}
export function logSigmoid(x:number){return x>=0?-Math.log1p(Math.exp(-x)):x-Math.log1p(Math.exp(x));}
export function logIrt(correct:boolean,t:number,g:number,l:number):number{
  const residual=1-g-l;
  return logadd(Math.log(correct?g:l),Math.log(Math.max(0,residual))+logSigmoid(correct?t:-t));
}
function panels(extent:number,step:number,centers:readonly number[],steep:number):Rule{
  const cuts=new Set([-extent,extent]);
  for(let x=-extent+step;x<extent;x+=step)cuts.add(x);
  for(const center of centers)for(const s of [-24,-8,-2,0,2,8,24]){
    const x=center+s/Math.max(steep,1);
    if(x>-extent && x<extent)cuts.add(x);
  }
  const xs=[...cuts].sort((a,b)=>a-b),nodes:Array<readonly [number,number]>=[];
  for(let i=1;i<xs.length;i++){
    const half=(xs[i]!-xs[i-1]!)/2,mid=xs[i-1]!+half;
    for(const [t,w] of GL8){
      const z=mid+t*half,mass=half*w*Math.exp(-z*z/2)/Math.sqrt(2*Math.PI);
      if(mass>0)nodes.push([z,mass]);
    }
  }
  return nodes;
}
// Vector begins with log normalizer. Other coordinates use standardized moments,
// retrieval and all state masses. The difference test is an error indicator.
export function adaptive<T>(evaluate:(nodes:Rule)=>T, vector:(v:T)=>readonly number[],
    steep:number,centers:readonly number[],logEnvelope=0,tol=2e-9):T{
  if(!Number.isFinite(steep)||!(tol>0))throw RangeError("quadrature parameters");
  const close=(a:T,b:T)=>vector(a).every((x,i)=>{
    const y=vector(b)[i]!;return Number.isFinite(x)&&Number.isFinite(y)&&Math.abs(x-y)<=tol*(1+Math.abs(i===0?0:y));
  });
  const lo=evaluate(GH3),mid=evaluate(GH7);
  if(steep<=.5 && close(lo,mid))return mid;
  const hi=evaluate(GH15);
  if(steep<=2 && close(mid,hi))return hi;
  for(const extent of [10,16,24,32,37]){
    let previous=evaluate(panels(extent,1,centers,steep));
    for(let level=1;level<=6;level++){
      const current=evaluate(panels(extent,2**-level,centers,steep));
      // 2*phi(T)*(T+1/T) bounds both tails' second standardized moment
      // and also bounds omitted probability/first absolute moment for T>=1.
      const logTail=Math.log(2*(extent+1/extent)/Math.sqrt(2*Math.PI))-extent**2/2+logEnvelope;
      if(logTail-vector(current)[0]!>Math.log(tol/8))break;
      if(close(previous,current))return current;
      previous=current;
    }
  }
  throw RangeError("quadrature tolerance or relative tail budget exhausted");
}
export type NormalPrior={mean:number;sd:number};
export function marginalLog(correct:boolean,b:number,prior:NormalPrior,g:number,l:number,a=1):number{
  if(![b,prior.mean,prior.sd,g,l,a].every(Number.isFinite)||prior.sd<0||g<0||l<0||g+l>1)throw RangeError("IRT parameters");
  if(prior.sd===0||a===0)return logIrt(correct,a*(prior.mean-b),g,l);
  if((correct?g:l)===0 && 1-g-l===0)return -Infinity;
  const evalRule=(nodes:Rule)=>nodes.reduce((sum,[z,w])=>
    logadd(sum,Math.log(w)+logIrt(correct,a*(prior.mean-b+prior.sd*z),g,l)),-Infinity);
  return adaptive(evalRule,v=>[v],Math.abs(a)*prior.sd,[(b-prior.mean)/prior.sd]);
}
