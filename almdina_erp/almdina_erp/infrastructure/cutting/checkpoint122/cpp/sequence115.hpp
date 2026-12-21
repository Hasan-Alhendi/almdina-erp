// Exact integer sequence-pair decoder + bounded annealing for small one-board target.
struct Seq {std::vector<int> a,b,o;};
struct Eval {double score; std::vector<I> x,y,w,h;};
Eval evaluate(const Seq& q,const std::vector<int>& ids){
 int n=ids.size();Eval r{0,std::vector<I>(n),std::vector<I>(n),std::vector<I>(n),std::vector<I>(n)};
 std::vector<int> pos(n);for(int i=0;i<n;i++){pos[q.b[i]]=i;auto t=types[ids[i]];r.w[i]=q.o[i]?t.h:t.w;r.h[i]=q.o[i]?t.w:t.h;}
 I X=0,Y=0;
 for(int k=0;k<n;k++){int i=q.a[k];for(int l=0;l<k;l++){int j=q.a[l];if(pos[j]<pos[i])r.x[i]=std::max(r.x[i],r.x[j]+r.w[j]);else r.y[i]=std::max(r.y[i],r.y[j]+r.h[j]);}X=std::max(X,r.x[i]+r.w[i]);Y=std::max(Y,r.y[i]+r.h[i]);}
 double dx=double(std::max<I>(0,X-U))/U,dy=double(std::max<I>(0,Y-V))/V;r.score=dx+dy+.15*(dx*dx+dy*dy);return r;
}
Result sequence_one(const std::vector<int>& ids,std::mt19937& rng,Clock::time_point stop){
 int n=ids.size(); if(n<2||n>22)return {{},n};
 std::uniform_real_distribution<double> random(0,1);std::vector<std::vector<int>> legal(n);
 for(int i=0;i<n;i++){auto t=types[ids[i]];if(t.w<=U&&t.h<=V)legal[i].push_back(0);if(t.rot&&t.w!=t.h&&t.h<=U&&t.w<=V)legal[i].push_back(1);if(legal[i].empty())return {{},n};}
 double best=1e10;Seq champion;int run=0;
 while(Clock::now()<stop){
  Seq s; s.a.resize(n);s.b.resize(n);s.o.resize(n);std::iota(s.a.begin(),s.a.end(),0);s.b=s.a;
  if(run++%3==2&&best<1e10)s=champion;
  else {std::shuffle(s.a.begin(),s.a.end(),rng);std::shuffle(s.b.begin(),s.b.end(),rng);for(int i=0;i<n;i++)s.o[i]=legal[i][rng()%legal[i].size()];}
  Eval ev=evaluate(s,ids);
  for(int it=0;it<2000&&Clock::now()<stop;it++){
   if(ev.score<best){best=ev.score;champion=s;}
   if(ev.score==0){B b=empty();for(int i=0;i<n;i++){R r{ev.x[i],ev.y[i],ev.w[i],ev.h[i]};b.p.push_back({ids[i],r});b.load+=r.w*r.h;cut(b.free,r);}return {{std::move(b)},0};}
   Seq next=s;int i=rng()%n,j=rng()%n,m=rng()%5;
   if(m==0){if(legal[i].size()>1)next.o[i]^=1;}
   else if(m==1)std::swap(next.a[i],next.a[j]);
   else if(m==2)std::swap(next.b[i],next.b[j]);
   else if(m==3){int a=next.a[i],b=next.a[j];std::swap(next.a[i],next.a[j]);auto u=std::find(next.b.begin(),next.b.end(),a),v=std::find(next.b.begin(),next.b.end(),b);std::iter_swap(u,v);}
   else {auto& a=(rng()%2)?next.a:next.b;int z=a[i];a.erase(a.begin()+i);a.insert(a.begin()+j,z);}
   Eval e=evaluate(next,ids);double temp=.045*std::pow(.002/.045,double(it)/1999);
   if(e.score<=ev.score||random(rng)<std::exp((ev.score-e.score)/temp)){s=std::move(next);ev=std::move(e);}
  }
 }
 return {{},n};
}
