// Type-aware cold constructive portfolio; C++17, no external libraries.
// Input: usable dimensions, kerf, stock, duration milliseconds, safe bound,
// then type (inflated width,height,rotation,count). Output only verified by Python.
#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <iostream>
#include <limits>
#include <numeric>
#include <random>
#include <set>
#include <map>
#include <tuple>
#include <vector>
using I=std::int64_t;
using Clock=std::chrono::steady_clock;
struct R { I x,y,w,h; };
struct Type { I w,h; int rot,n; };
struct P { int t; R r; };
struct B { std::vector<R> free; std::vector<P> p; I load=0; };
I U,V,K; int N,lower; std::vector<Type> types; Clock::time_point end;
bool expired(){return Clock::now()>=end;}
bool contains(R a,R b){return a.x<=b.x&&a.y<=b.y&&a.x+a.w>=b.x+b.w&&a.y+a.h>=b.y+b.h;}
void cut(std::vector<R>& free,R r){
 std::vector<R> a; a.reserve(free.size()*2+4);
 for(auto f:free){I X=f.x+f.w,Y=f.y+f.h,rx=r.x+r.w,ry=r.y+r.h;
  if(r.x>=X||rx<=f.x||r.y>=Y||ry<=f.y){a.push_back(f);continue;}
  if(r.x>f.x)a.push_back({f.x,f.y,r.x-f.x,f.h});
  if(rx<X)a.push_back({rx,f.y,X-rx,f.h});
  if(r.y>f.y)a.push_back({f.x,f.y,f.w,r.y-f.y});
  if(ry<Y)a.push_back({f.x,ry,f.w,Y-ry});
 }
 std::stable_sort(a.begin(),a.end(),[](R x,R y){return x.w*x.h>y.w*y.h;});
 free.clear();for(auto f:a){bool covered=false;for(auto g:free)if(contains(g,f)){covered=true;break;}if(!covered)free.push_back(f);}
}
struct Choice {bool found=false; std::array<double,6> key{}; int b=0,t=0; R r{};};
void consider(Choice& c,const B& b,int bi,int ti,int mode,int orient,int corner,double priority=0){
 const auto t=types[ti];
 for(const R f:b.free)for(int o=0;o<(t.rot&&t.w!=t.h?2:1);o++){
  I w=o?t.h:t.w,h=o?t.w:t.h;if(w>f.w||h>f.h)continue;
  double s=double(std::min(f.w-w,f.h-h))/std::max(U,V),l=double(std::max(f.w-w,f.h-h))/std::max(U,V),a=double(f.w*f.h-w*h)/(U*V),fill=double(w*h)/(U*V);
  double v=mode%5==0?s+.04*l:mode%5==1?a+.03*s:mode%5==2?l+.1*s:mode%5==3?s+.25*a: a-.45*fill;
  // Type-first mode selects the next type AND free rectangle, not only its position.
  std::array<double,6> key{priority+v,(double)(o!=orient),a,s,(double)bi,(double)f.y};
  if(!c.found||key<c.key){c={true,key,bi,ti,{f.x+((corner&1)?f.w-w:0),f.y+((corner&2)?f.h-h:0),w,h}};}
 }
}
void place(B& b,const Choice& c){cut(b.free,c.r);b.p.push_back({c.t,c.r});b.load+=c.r.w*c.r.h;}
B empty(){return {{{0,0,U,V}},{},0};}
struct Result{std::vector<B> b; int missing=0;};
Result ordered(const std::vector<int>& seq,int mode,int stock,int rotation,int corner){
 Result z; for(int ti:seq){if(expired())return {{},(int)seq.size()};Choice c;
  for(int i=0;i<(int)z.b.size();i++){consider(c,z.b[i],i,ti,mode,rotation,corner);if(mode<5&&c.found)break;}
  if(!c.found&&int(z.b.size())<stock){B b=empty();consider(c,b,z.b.size(),ti,mode,rotation,corner);if(c.found)z.b.push_back(std::move(b));}
  if(c.found)place(z.b[c.b],c);else z.missing++;
 }return z;
}
Result dynamic(int mode,int stock,int rotation,int corner,double weight){
 Result z;std::vector<int> left;int remaining=0;for(auto t:types){left.push_back(t.n);remaining+=t.n;}
 while(remaining&&int(z.b.size())<stock){
  B b=empty();
  while(remaining){if(expired())return {{},remaining};Choice c;
   for(int t=0;t<(int)types.size();t++)if(left[t]){
    double area=double(types[t].w*types[t].h)/(U*V),longside=double(std::max(types[t].w,types[t].h))/std::max(U,V);
    double pri=-weight*(mode%2?longside:area);
    consider(c,b,0,t,mode,rotation,corner,pri);
   }
   if(!c.found)break;
   place(b,c);left[c.t]--;remaining--;
  }
  if(b.p.empty())break;
  z.b.push_back(std::move(b));
 }
 z.missing=remaining;return z;
}
I remnant(const Result& z){I r=0;for(auto& b:z.b)for(auto f:b.free)r=std::max(r,f.w*f.h);return r;}
#include "sequence115.hpp"
Result neighborhood(const Result& best,std::mt19937& rng,int trial){
 int n=best.b.size();if(n<2)return {{},1};
 int k=std::min(n,2+(trial/4)%4);
 std::vector<int> indices(n);std::iota(indices.begin(),indices.end(),0);
 std::stable_sort(indices.begin(),indices.end(),[&](int i,int j){return best.b[i].load<best.b[j].load;});
 int tail=indices.front();indices.erase(indices.begin());
 if(trial%8!=3)std::shuffle(indices.begin(),indices.end(),rng);
 indices.resize(k-1);indices.push_back(tail);
 std::vector<bool> selected(n);std::vector<int> ids;
 for(int i:indices){selected[i]=true;for(auto p:best.b[i].p)ids.push_back(p.t);}
 I area=0;for(int t:ids)area+=types[t].w*types[t].h;
 if(area>I(k-1)*U*V)return {{},1};
 std::uniform_real_distribution<double> jitter(-1,1);std::vector<double> priority(types.size());int kind=(trial/4)%3;
 for(int i=0;i<(int)types.size();i++){auto t=types[i];double a=t.w,b=t.h;priority[i]=(kind==0?a*b:kind==1?std::max(a,b):std::min(a,b))*std::exp(.25*jitter(rng));}
 std::stable_sort(ids.begin(),ids.end(),[&](int a,int b){return priority[a]>priority[b];});
 auto r=ordered(ids,trial%10,k-1,trial%2,(trial/8)%4);
 if(r.missing||r.b.empty())return {{},1};
 for(int i=0;i<n;i++)if(!selected[i])r.b.push_back(best.b[i]);
 return r;
}
int main(){
 int ms,nt;if(!(std::cin>>U>>V>>K>>N>>ms>>lower>>nt)||U<=0||V<=0||N<=0||nt<=0||ms<=0||U>100000000||V>100000000||nt>10000)return 2;
 int total=0;for(int i=0;i<nt;i++){Type t;if(!(std::cin>>t.w>>t.h>>t.rot>>t.n)||t.w<=K||t.h<=K||t.n<=0||t.n>100000||total>100000-t.n)return 2;types.push_back(t);total+=t.n;}
 end=Clock::now()+std::chrono::milliseconds(ms);std::mt19937 rng(115073);std::uniform_real_distribution<double> jitter(-1,1);
 std::vector<int> ids;for(int i=0;i<nt;i++)for(int j=0;j<types[i].n;j++)ids.push_back(i);
 Result best;best.missing=total;I bestRem=0;int attempts=0,dyn=0,seqRuns=0,neighborhoodRuns=0;double first=-1; auto start=Clock::now();
 std::set<std::vector<std::pair<int,int>>> signatures;
 std::vector<std::vector<P>> bank;
 auto harvest=[&](const Result& z){
  for(const auto& b:z.b){
   if(bank.size()>=3000)break;
   if(b.p.empty() || (double(b.load)/(U*V)<.55 && attempts>10))continue;
   std::map<int,int> ct;for(auto p:b.p)ct[p.t]++;
   std::vector<std::pair<int,int>> sig(ct.begin(),ct.end());
   if(signatures.insert(sig).second)bank.push_back(b.p);
  }
 };
 auto accept=[&](Result z){harvest(z);if(z.missing||z.b.empty())return;I rem=remnant(z);if(best.missing||z.b.size()<best.b.size()||(z.b.size()==best.b.size()&&rem>bestRem)){best=std::move(z);bestRem=rem;if(first<0)first=std::chrono::duration<double>(Clock::now()-start).count();}};
 for(int trial=0;!expired();trial++){
  // Once lower bound attained, leave time for native geometry polishing.
  if(!best.missing&&int(best.b.size())==lower&&trial>=8)break;
  if(trial==28 && !best.missing && best.b.size()>1 && lower==1 && total<=22){
    ++seqRuns;auto remain=end-Clock::now();accept(sequence_one(ids,rng,Clock::now()+remain*2/3));
   }
   int stock=best.missing?N:int(best.b.size());
  if(!best.missing&&trial>=18&&stock>lower&&trial%4!=0)--stock;
  int mode=trial%10,rotation=(trial/10)%2,corner=trial<40?0:(trial/7)%4;
  if(trial>=12 && trial%4==3 && !best.missing && int(best.b.size())>lower){++neighborhoodRuns;accept(neighborhood(best,rng,trial));}
  else if(trial%7==6){++dyn;accept(dynamic(mode,stock,rotation,corner,0.5+(trial%4)*.9));}
  else{
   auto seq=ids;std::vector<double> weight(nt);int kind=(trial/2)%5;double spread=trial<20?0:((trial/20)%4+1)*.12;
   for(int i=0;i<nt;i++){auto t=types[i];double a=t.w,b=t.h;double base=kind==0?a*b:kind==1?std::max(a,b):kind==2?std::min(a,b):kind==3?a:b;weight[i]=base*std::exp(spread*jitter(rng));}
   std::stable_sort(seq.begin(),seq.end(),[&](int i,int j){return weight[i]>weight[j];});
   accept(ordered(seq,mode,stock,rotation,corner));
  }
  ++attempts;
 }
 std::cerr<<"sequence_runs="<<seqRuns<<" neighborhood_runs="<<neighborhoodRuns<<"\n";if(best.missing)return 3;
 std::cout<<best.b.size()<<' '<<attempts<<' '<<dyn<<' '<<first<<'\n';
 for(auto& b:best.b){std::cout<<b.p.size()<<'\n';for(auto p:b.p)std::cout<<p.t<<' '<<p.r.x<<' '<<p.r.y<<' '<<p.r.w<<' '<<p.r.h<<'\n';}
 std::cout<<bank.size()<<'\n';for(auto& s:bank){std::cout<<s.size()<<'\n';for(auto p:s)std::cout<<p.t<<' '<<p.r.x<<' '<<p.r.y<<' '<<p.r.w<<' '<<p.r.h<<'\n';}
}
