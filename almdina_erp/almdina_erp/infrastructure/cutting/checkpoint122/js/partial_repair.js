// Original conflict-directed guided local search. Temporary overlaps are
// permitted only internally; returned solution must have zero overlap.
'use strict';
const fs=require('fs'),d=JSON.parse(fs.readFileSync(0,'utf8'));
const {U,V,target,parts,initial,ms,seed}=d,n=parts.length;
const end=Date.now()+ms, cap=U*V;
let state=seed>>>0;
function rand(){state=(Math.imul(1664525,state)+1013904223)>>>0;return state/4294967296}
function ri(n){return Math.floor(rand()*n)}
const P=parts.map(p=>({w:p.w,h:p.h,rot:p.rotate,area:p.w*p.h}));
const penalty=new Float64Array(n*n);
let a=[], bins=[], best=null,bestCost=Infinity,near=[],nearScore=Infinity,iterations=0,restarts=0,updates=0,stale=0;
function overlap(p,q){let w=Math.min(p.x+p.w,q.x+q.w)-Math.max(p.x,q.x),h=Math.min(p.y+p.h,q.y+q.h)-Math.max(p.y,q.y);return w>0&&h>0?w*h:0}
function rawCost(){let c=0;for(let b of bins)for(let j=0;j<b.length;j++)for(let k=0;k<j;k++)c+=overlap(a[b[j]],a[b[k]]);return c}
function rebuild(){bins=Array.from({length:target},()=>[]);for(let i=0;i<n;i++)if(a[i].b>=0)bins[a[i].b].push(i)}
function move(i,p){const old=a[i];if(old.b>=0){let b=bins[old.b];b.splice(b.indexOf(i),1)}a[i]=p;bins[p.b].push(i)}
function clone(){return a.map(p=>({...p}))}
function dims(i){let p=P[i];let q=[[p.w,p.h]];if(p.rot&&p.w!==p.h)q.push([p.h,p.w]);return q.filter(([w,h])=>w<=U&&h<=V)}
function weight(i,j){return 1+penalty[i*n+j]}
function bestPosition(i,bs,randomFactor=0){
 let chosen=null,bscore=Infinity, ties=0;
 for(let b of bs)for(let [w,h] of dims(i)){
  const other=bins[b].filter(j=>j!==i),mx=U-w,my=V-h;
  const xs=new Set([0,mx]),ys=new Set([0,my]);
  for(let j of other){let q=a[j];for(let v of [q.x-w,q.x,q.x+q.w-w,q.x+q.w])if(v>=0&&v<=mx)xs.add(v);for(let v of [q.y-h,q.y,q.y+q.h-h,q.y+q.h])if(v>=0&&v<=my)ys.add(v)}
  if(a[i].b===b){if(a[i].x<=mx)xs.add(a[i].x);if(a[i].y<=my)ys.add(a[i].y)}
  // Test every pair of piecewise-linear overlap breakpoints.
  const yy=Array.from(ys),xx=Array.from(xs);
  // Randomized tiny tie preference diversifies zero-cost moves.
  const bias=rand()*2-1;
  for(let x of xx){
   const active=[];for(let j of other){let q=a[j],dx=Math.min(x+w,q.x+q.w)-Math.max(x,q.x);if(dx>0)active.push([q,dx*weight(i,j)])}
   for(let y of yy){
    let c=0;for(let [q,dx] of active){let dy=Math.min(y+h,q.y+q.h)-Math.max(y,q.y);if(dy>0)c+=dx*dy}
    // Slight random bias only outside exact feasibility test.
    let score=c+randomFactor*cap*(bias*x/U+(1-bias)*y/V);
    if(score<bscore-1){bscore=score;chosen={b,x,y,w,h};ties=1}
    else if(Math.abs(score-bscore)<=1&&ri(++ties)===0)chosen={b,x,y,w,h};
   }
  }
 }
 return chosen;
}
function conflicts(){let out=[],total=0;for(let b of bins)for(let j=0;j<b.length;j++)for(let k=0;k<j;k++){let i=b[j],h=b[k],v=overlap(a[i],a[h]);if(v>0){out.push([i,h,v]);total+=v}}return [out,total]}
function perturb(count){for(let k=0;k<count;k++){let i=ri(n),b=ri(target),opts=dims(i),[w,h]=opts[ri(opts.length)];if(rand()<.75)move(i,bestPosition(i,[b],.00001));else move(i,{b,x:Math.floor(rand()*(U-w+1)),y:Math.floor(rand()*(V-h+1)),w,h})}}
function init(){
 penalty.fill(0);
 a=initial.map(p=>({...p}));let oldCount=Math.max(...a.map(p=>p.b))+1;
 let loads=Array(oldCount).fill(0);for(let p of a)loads[p.b]+=p.w*p.h;
 let removed=loads.indexOf(Math.min(...loads));
 if(restarts%4===2)removed=ri(oldCount);if(Number.isInteger(d.removeIndex))removed=d.removeIndex;
 for(let p of a){if(p.b===removed)p.b=-1;else if(p.b>removed)p.b--}
 rebuild();
 let removedIds=a.map((p,i)=>p.b<0?i:-1).filter(i=>i>=0);
 removedIds.sort((i,j)=>P[j].area-P[i].area);
 for(let i of removedIds)move(i,bestPosition(i,Array.from({length:target},(_,k)=>k),.000001));
 if(restarts%4===3&&best){a=best.map(p=>({...p}));rebuild();perturb(Math.max(3,Math.floor(n*.10)))}
 stale=0;restarts++;
}
init();
while(Date.now()<end){
 let [cf,cost]=conflicts();
 if(cost<bestCost){bestCost=cost;best=clone();updates++;stale=0; if(cost/cap<.015){near.push(best.map(p=>({...p})));if(near.length>6)near.shift()}}else stale++;
 if(cost===0){console.log(JSON.stringify({ok:true,positions:a,iterations,restarts,updates,best_overlap:0}));process.exit(0)}
 iterations++;
 // Conflict roulette puts pressure on largest residual conflicts, but allow low-area conflicts.
 let q=cf[ri(cf.length)];
 if(rand()<.65){let s=0;for(let v of cf)s+=Math.sqrt(v[2]);let r=rand()*s;for(let v of cf){r-=Math.sqrt(v[2]);if(r<=0){q=v;break}}}
 let i=rand()<.5?q[0]:q[1];
 if(rand()<.05)i=ri(n);
 const old=a[i];let bs=Array.from({length:target},(_,k)=>k);
 // Most local searches explore all boards; sometimes restrict to two to diversify.
 if(target>2&&rand()<.20)bs=[old.b,ri(target)];
 let newp=bestPosition(i,bs,rand()<.10?.000025:0);
 move(i,newp);
 // Update pair penalties to break local minima. Age out old penalties on restart.
 let [post,pc]=conflicts();
 if(pc>=cost||stale%7===0){
  let u=-1,chosen=null;
  for(let v of post){let x=v[2]/(1+penalty[v[0]*n+v[1]]);if(x>u){u=x;chosen=v}}
  if(chosen){let j=chosen[0],k=chosen[1];penalty[j*n+k]+=.65;penalty[k*n+j]+=.65}
 }
 if(stale>450&&stale%170===0){perturb(Math.max(2,Math.floor(n*.035)))}
 if(stale>1400){init()}
}
console.log(JSON.stringify({ok:false,best_overlap:bestCost/cap,near_positions:near.reverse(),iterations,restarts,updates}));
