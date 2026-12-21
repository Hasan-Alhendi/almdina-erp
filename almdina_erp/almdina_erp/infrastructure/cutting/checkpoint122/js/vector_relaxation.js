// Exact, finite orientation-aware vector feasibility relaxation.
// If exhausted, no packing satisfying the selected necessary inequalities exists.
// A feasible relaxation is NOT a geometry plan.
'use strict';
const d=JSON.parse(require('fs').readFileSync(0,'utf8'));
let {vectors,conflicts,cap,target,ms,nodeLimit}=d,n=vectors.length,m=cap.length;
const end=Date.now()+ms;
const all=Array.from({length:n},(_,i)=>i);
const difficulty=i=>Math.max(...vectors[i].map(v=>Math.max(...v.map((q,k)=>q/cap[k]))));
let order=all.slice().sort((a,b)=>conflicts[b].length-conflicts[a].length||difficulty(b)-difficulty(a)||Math.max(...vectors[b][0])-Math.max(...vectors[a][0]));
let conflict=conflicts.map(a=>a.reduce((s,i)=>s|(1n<<BigInt(i)),0n));
const bits=all.map(i=>1n<<BigInt(i));
let bins=Array.from({length:target},()=>({loads:Array(m).fill(0),mask:0n}));
let nodes=0,pruned=0,cacheHits=0,stopped=false,assignment=[],seen=new Set();
let future=Array(n+1).fill(0n);for(let i=n-1;i>=0;i--)future[i]=future[i+1]|bits[order[i]];
function state(b,k){return b.loads.join(',')+'|'+(b.mask&future[k]).toString(36)}
// A bin's future incompatibility signature is the union of incompatible remaining IDs,
// not the actual set of previously placed IDs.
let forbid=Array(target).fill(0n);
function keyBin(b,k){return bins[b].loads.join(',')+'|'+(forbid[b]&future[k]).toString(36)}
function dfs(k){
 nodes++;
 if((nodes&255)===0&&(Date.now()>=end||nodes>=nodeLimit)){stopped=true;return false}
 if(k===n)return true;
 let i=order[k],key=k+':'+bins.map((_,b)=>keyBin(b,k)).sort().join(';');
 if(seen.has(key)){cacheHits++;return false;}
 let used=new Set();
 let choices=Array.from({length:target},(_,b)=>b).sort((a,b)=>bins[b].loads[0]-bins[a].loads[0]);
 for(let b of choices){
  let signature=keyBin(b,k);
  if(used.has(signature))continue;used.add(signature);
  if((forbid[b]&bits[i])!==0n){pruned++;continue}
  let ov=new Set();
  for(let o=0;o<vectors[i].length;o++){
   let v=vectors[i][o],vs=v.join(',');if(ov.has(vs))continue;ov.add(vs);
   if(v.some((q,j)=>bins[b].loads[j]+q>cap[j])){pruned++;continue}
   let f=forbid[b];forbid[b]|=conflict[i];
   for(let j=0;j<m;j++)bins[b].loads[j]+=v[j];
   assignment.push([i,b,o]);
   if(dfs(k+1))return true;
   assignment.pop();for(let j=0;j<m;j++)bins[b].loads[j]-=v[j];forbid[b]=f;
   if(stopped)return false;
  }
 }
 if(seen.size<100000)seen.add(key);
 return false
}
let ok=dfs(0);
console.log(JSON.stringify({status:ok?'relaxation_feasible':stopped?'limit_unknown':'exhausted_relaxation_infeasible',nodes,pruned,cacheHits,assignment:ok?assignment:[]}));
