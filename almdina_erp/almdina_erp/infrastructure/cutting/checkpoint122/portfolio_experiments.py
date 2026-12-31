"""Experiment adapter and an independent one-policy engine entry point."""
from time import perf_counter
from engine import parse, solve
from deep_experiments import quality, verdict, deserialize, serialize
from portfolio_search import improve
from polish import polish
from verify_results import verify_plan

def configurations(profile='full',scope='focus',backend='scipy'):
    t=8 if profile=='full' else .75
    n=240 if profile=='full' else 12
    fixed=dict(id='adaptive_portfolio',kind='portfolio',seconds=t,trials=n,backend=backend)
    exact=dict(id='one_sheet_milp',kind='small_search',seconds=15 if profile=='full' else .5,trials=1,backend=backend)
    return [fixed,exact] if scope=='focus' else [fixed]

def execute(case,baseline,config,baseline_quality=None):
    W,H,K,T,N,parts=parse(case);raw=deserialize(case,baseline)
    baseline_quality=quality(case,baseline) if baseline_quality is None else baseline_quality
    trace=[];t=perf_counter();raw=improve(case,raw,config,t+config['seconds'],trace)
    search=perf_counter()-t;candidate=serialize(raw,len(parts));verify_plan(case,candidate)
    polish_time=0;post=[];before=None
    if candidate['boards']<baseline['boards']:
        before=candidate;t=perf_counter()
        raw,_,post=polish(raw,parts,W,H,K,T,N,t+1,'structured',performance=True)
        candidate=serialize(raw,len(parts));verify_plan(case,candidate);polish_time=perf_counter()-t
    q=quality(case,candidate);status=verdict(baseline,candidate,baseline_quality,q)
    if status not in ('fewer_boards','geometry_dominates'):
        candidate=baseline;q=baseline_quality;status='no_gain'
    return dict(config=config,search_seconds=round(search,6),polish_seconds=round(polish_time,6),
      status=status,candidate=candidate,raw_before_polish=before,quality=q,diagnostics={
          'attempts':len(trace),'accepted':sum(bool(x.get('accepted')) for x in trace),
          'reasons':dict(__import__('collections').Counter(x.get('reason') for x in trace))},
      trace=trace,post_polish=post,validated=True,debug_baseline=baseline,debug_board=case['board'])

def solve_unified(case,baseline_seconds=3,hard_seconds=2,extension_seconds=8,backend='scipy'):
    t=perf_counter();base=solve(case,baseline_seconds,performance=True,hard_seconds=hard_seconds)
    if base['unplaced']:return dict(result=base,baseline=base,extension=None,seconds=perf_counter()-t)
    cfg=dict(id='adaptive_portfolio',kind='portfolio',seconds=extension_seconds,trials=240,backend=backend)
    r=execute(case,base,cfg)
    return dict(result=r['candidate'],baseline=base,extension=r,seconds=perf_counter()-t)
