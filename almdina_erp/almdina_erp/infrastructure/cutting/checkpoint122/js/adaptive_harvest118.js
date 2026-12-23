// Original feasible-subset large neighborhood search. Never reads a reference.
// A state contains exactly the input IDs: placed without overlap or explicitly missing.
'use strict';
const d=JSON.parse(require('fs').readFileSync(0,'utf8'));
const {U,V,K,target,parts,initial,ms,seed}=d, n=parts.length,cap=U*V;
const clock=()=>Date.now(),end=clock()+ms;
let st=seed>>>0;function rand(){st=(Math.imul(st,1664525)+1013904223)>>>0;return st/4294967296}function ri(n){return Math.floor(rand()*n)}
const a=parts.map(p=>p.w*p.h/cap), dims=parts.map(p=>p.rotate&&p.w!==p.h?[[p.w,p.h],[p.h,p.w]]:[[p.w,p.h]]);
const maxs=parts.map(p=>Math.max(p.w,p.h)/Math.max(U,V)),mins=parts.map(p=>Math.min(p.w,p.h)/Math.min(U,V));
const all=Array.from({length:n},(_,i)=>i), pos=initial.map(s=>s.map(p=>p.slice()));
function cut(free,r){let [id,x,y,w,h]=r, X=x+w,Y=y+h,arr=[];
 for(let [l,b,c,e] of free){let R=l+c,T=b+e;if(x>=R||X<=l||y>=T||Y<=b){arr.push([l,b,c,e]);continue}if(x>l)arr.push([l,b,x-l,e]);if(X<R)arr.push([X,b,R-X,e]);if(y>b)arr.push([l,b,c,y-b]);if(Y<T)arr.push([l,Y,c,T-Y])}
 arr.sort((a,b)=>b[2]*b[3]-a[2]*a[3]);let out=[];for(let r of arr){if(!out.some(q=>q[0]<=r[0]&&q[1]<=r[1]&&q[0]+q[2]>=r[0]+r[2]&&q[1]+q[3]>=r[1]+r[3]))out.push(r)}return out
}
function frees(s){let f=[[0,0,U,V]];for(let p of s)f=cut(f,p);return f}
function load(s){return s.reduce((q,p)=>q+a[p[0]],0)}
function metric(s){let miss=s.missing.reduce((q,i)=>q+a[i],0);return miss+.0015*s.missing.length}
const bank=new Map(),type=d.types||all;
function harvest(s,force=false){
 if(!force&&it%19!==0)return;
 for(let sheet of s.s){
   let load0=load(sheet);if(!sheet.length||(!force&&load0<.63))continue;
   let key=sheet.map(p=>type[p[0]]).sort((a,b)=>a-b).join(',');
   if(bank.has(key))continue;
   if(bank.size>=6000){if(!force&&rand()>.06)continue;let k=bank.keys().next().value;bank.delete(k);}
   bank.set(key,{load:load0,p:sheet.map(p=>p.slice())});
 }
}
function record(s){let m=metric(s);harvest(s,m<bestVal-1e-10);if(m<bestVal-1e-10){bestVal=m;best=s;history.push({it,miss:s.missing.length,area:s.missing.reduce((q,i)=>q+a[i],0),elapsed:ms-(end-clock())});}return s.missing.length===0}
function copy(s){return {s:s.s.map(b=>b.slice()),missing:s.missing.slice()}}
function packState(base,idx,style,penalty){
 let chosen=new Set(idx), pool=base.missing.slice(), ss=base.s.map((s,i)=>{if(!chosen.has(i))return s;let keep=[];for(let p of s){if(style%7===6 && rand()<.55)keep.push(p);else pool.push(p[0])}return keep});
 let free=ss.map((s,i)=>chosen.has(i)?frees(s):null);
 // Search actual free rectangles; selected boards repacked, others may be filled but never destroyed.
 let allfree=style%4===3;
 if(allfree)free=ss.map(frees);
 let score=pool.map(id=>{let base=style%6===0?a[id]:style%6===1?maxs[id]:style%6===2?mins[id]:style%6===3?(maxs[id]+mins[id]):style%6===4?a[id]**.65:Math.max(a[id],.01);
    return [id,base*Math.exp((rand()*2-1)*([.12,.4,.8,1.4][Math.floor(style/6)%4]))*(penalty[id]**.35)]});
 score.sort((x,y)=>y[1]-x[1]);
 let missing=[],weights=ss.map(()=>.4+rand()*.5);
 for(let [id] of score){
  let best=null,bv=Infinity;
  for(let b=0;b<target;b++){
   if(!free[b])continue;
   for(let f of free[b]){
    let [x,y,w,h]=f;
    for(let [pw,ph] of dims[id]){
     if(pw>w||ph>h)continue;
     let dw=(w-pw)/U,dh=(h-ph)/V,wa=(w*h-pw*ph)/cap;
     let rank=style%5===0?Math.min(dw,dh)+.06*Math.max(dw,dh):style%5===1?wa+.03*Math.min(dw,dh):style%5===2?Math.max(dw,dh)+.1*Math.min(dw,dh):style%5===3?(dw+dh)*.5:wa*.6+Math.min(dw,dh);
     let bias= style%3===0? -load(ss[b])*.12: style%3===1?weights[b]*.05:0;
     if(!chosen.has(b))bias-=.015;
     let val=rank+bias+rand()*.002;
     if(val<bv){bv=val;let corner=style%8===0?0:ri(4);best=[b,id,x+((corner&1)?w-pw:0),y+((corner&2)?h-ph:0),pw,ph]}
    }
   }
  }
  if(!best){missing.push(id);continue}
  let [b,...p]=best;ss[b]=ss[b].concat([p]);free[b]=cut(free[b],p)
 }
 return {s:ss,missing}
}

function ejectState(base,pen){
 let id=base.missing[ri(base.missing.length)],ss=base.s.slice(),options=[];
 for(let b=0;b<target;b++){
  let s=ss[b];
  for(let [w,h] of dims[id]){
   if(w>U||h>V)continue;
   let xs=new Set([0,U-w]),ys=new Set([0,V-h]);
   for(let q of s){xs.add(q[1]);xs.add(q[1]+q[3]);xs.add(q[1]-w);xs.add(q[1]+q[3]-w);ys.add(q[2]);ys.add(q[2]+q[4]);ys.add(q[2]-h);ys.add(q[2]+q[4]-h)}
   for(let x of xs)if(x>=0&&x+w<=U)for(let y of ys)if(y>=0&&y+h<=V){
     let removed=[],cost=0;
     for(let q of s)if(x<q[1]+q[3]&&q[1]<x+w&&y<q[2]+q[4]&&q[2]<y+h){removed.push(q[0]);cost+=a[q[0]]*pen[q[0]]**.25}
     if(removed.length>4||cost>a[id]+.16)continue;
     let val=cost+.003*removed.length+rand()*.013;
     if(options.length<8||val<options[options.length-1][0]){
       options.push([val,b,[id,x,y,w,h],removed]);options.sort((a,b)=>a[0]-b[0]);if(options.length>8)options.pop()
     }
   }
  }
 }
 if(!options.length)return base;
 let [v,b,p,removed]=options[ri(Math.min(options.length,rand()<.7?3:8))];
 let remset=new Set(removed);ss[b]=ss[b].filter(q=>!remset.has(q[0])).concat([p]);
 let pool=base.missing.filter(i=>i!==id).concat(removed),free=ss.map(frees),missing=[];
 pool.sort((i,j)=>a[j]*pen[j]-a[i]*pen[i]);
 for(let i of pool){
  let chosen=null,score=Infinity;
  for(let c=0;c<target;c++)for(let f of free[c])for(let [w,h] of dims[i]){
   let [x,y,fw,fh]=f;if(w>fw||h>fh)continue;
   let v=Math.min((fw-w)/U,(fh-h)/V)+.1*(fw*fh-w*h)/cap+rand()*.002;
   if(v<score){score=v;chosen=[c,i,x,y,w,h]}
  }
  if(!chosen){missing.push(i);continue}
  let [c,...p]=chosen;ss[c]=ss[c].concat([p]);free[c]=cut(free[c],p);
 }
 return {s:ss,missing};
}

function initialState(k){let bins=pos.filter((_,i)=>i!==k).map(x=>x.slice()),missing=pos[k].map(x=>x[0]);while(bins.length<target)bins.push([]);return {s:bins,missing}}
let it=0,best=null,bestVal=Infinity,history=[],restarts=0,accepted=0;
let ranked=pos.map((s,i)=>[i,load(s)]).sort((a,b)=>a[1]-b[1]),cur=d.warm?{s:d.warm.boards,missing:d.warm.missing}:initialState(ranked[0][0]);record(cur);
let archive=[],pen=parts.map(()=>1);
function output(ok){
 harvest(best,true);harvest({s:pos},true);
 let list=Array.from(bank.values()).sort((x,y)=>y.load-x.load);
 let first=list.slice(0,2400),rest=list.slice(2400);for(let i=0;i<Math.min(600,rest.length);i++){let j=i+ri(rest.length-i);[rest[i],rest[j]]=[rest[j],rest[i]];first.push(rest[i]);}
 require("fs").writeFileSync(1,JSON.stringify({ok,iterations:it,restarts,accepted,history,missing:best.missing,boards:best.s,patterns:first.map(x=>x.p),harvested:bank.size,seconds:(ms-(end-clock()))/1000}));
}
while(clock()<end){
 restarts++;if(restarts>1){if(restarts%4===0)cur=initialState(ranked[ri(Math.min(4,ranked.length))][0]);else if(archive.length&&rand()<.45)cur=copy(archive[ri(archive.length)]);else cur=copy(best)}
 for(let step=0;step<500&&clock()<end;step++){
  it++;
  if(!cur.missing.length){best=cur;output(true);process.exit(0)}
  // More weight to chronic missing parts; objective remains unweighted for the retained incumbent.
  if(step%30===0){for(let i=0;i<n;i++)pen[i]=1+(pen[i]-1)*.92;for(let i of cur.missing)pen[i]=Math.min(8,pen[i]+.35)}
  let count=Math.min(target,step%29===0?target:1+ri(Math.min(target,5))),idx=[];
  if(rand()<.35){let ls=cur.s.map((s,i)=>[i,load(s)+rand()*.25]).sort((a,b)=>a[1]-b[1]);idx=ls.slice(0,count).map(x=>x[0])}
  else while(idx.length<count){let i=ri(target);if(!idx.includes(i))idx.push(i)}
  let elapsed=ms-(end-clock()), last=history.length?history[history.length-1].elapsed:0;
  let rate=d.mode==='ejection'?.27:((elapsed>ms*.6&&elapsed-last>ms*.12)?.22:0);
  let next=(rate>0&&rand()<rate&&cur.missing.length<=7)?ejectState(cur,pen):packState(cur,idx,ri(72),pen);
  if(record(next)){output(true);process.exit(0)}
  let v=metric(next),u=metric(cur), temp=.04*Math.pow(.002/.04,step/499);
  if(v<=u||rand()<Math.exp((u-v)/temp)){cur=next;accepted++}
  if(step%75===0){archive.push(copy(cur));archive.sort((a,b)=>metric(a)-metric(b));if(archive.length>15)archive.pop()}
 }
}
output(false)
