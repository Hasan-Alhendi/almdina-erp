"""Lab-only bounded post-optimization, after a complete incumbent exists.
Trusted worker, Windows-compatible spawn, atomic publication, parent rechecks.
No live production integration; no absolute real-time OS scheduling guarantee.
"""
import json,math,multiprocessing as mp,os,tempfile,time
from pathlib import Path
from copy import deepcopy
from verify_results import verify_plan

def atomic_json(path,data):
    tmp=path.with_suffix('.tmp')
    tmp.write_text(json.dumps(data,separators=(',',':')),encoding='utf8')
    os.replace(tmp,path)

def quality(case,plan,min_side_cm=50):
    from engine import parse
    from deep_experiments import deserialize
    from remnant_shape import rectangles,order_shape
    from scorecard import score
    W,H,K,T,*_=parse(case)
    return score(case,plan)[0],order_shape([rectangles(s,W,H,K,T,round(min_side_cm*10000)) for s in deserialize(case,plan)[0]])

def admissible(case,base,proposal):
    from symmetry_polish import order_gate
    from remnant_shape import shape_gate
    verify_plan(case,proposal)
    if proposal['boards']!=base['boards']:return False
    bm,bs=quality(case,base);m,s=quality(case,proposal)
    imp,reg=order_gate(m,bm)
    return bool(imp and not reg and shape_gate(s,bs))

def rank(case,plan):
    m,s=quality(case,plan)
    return (round(m['largest_remnant_m2'],8),round(m['reusable_m2'],8),round(m['sum_largest_remnants_m2'],8))

def shape_worker(case,base,budget,publish):
    from shape_search import search
    # Progressive publication at every shape-strict incumbent update.
    search(case,base,budget=budget,on_candidate=publish)

def _child(worker,case,base,end,folder):
    root=Path(folder);start=time.perf_counter();cpu=time.process_time();count=0;best_rank=None
    def publish(p):
        nonlocal count,best_rank
        # Independent guard in worker before any checkpoint becomes visible.
        if not admissible(case,base,p):return
        r=rank(case,p)
        if best_rank is not None and r<=best_rank:return
        if time.perf_counter()>=end:return
        best_rank=r;count+=1
        atomic_json(root/'candidate.json',dict(plan=p,at=time.perf_counter(),sequence=count))
    try:
        remaining=end-time.perf_counter()
        if remaining>0:worker(case,base,remaining*.8,publish)
        atomic_json(root/'done.json',dict(status='completed',worker_seconds=time.perf_counter()-start,cpu_seconds=time.process_time()-cpu,published=count))
    except Exception as e:
        atomic_json(root/'done.json',dict(status='worker_error',error=type(e).__name__,worker_seconds=time.perf_counter()-start,cpu_seconds=time.process_time()-cpu,published=count))

def supervise(case,base,budget,worker=shape_worker):
    if not math.isfinite(budget) or budget<=0:raise ValueError('positive finite budget required')
    t=time.perf_counter();deadline=t+budget
    verify_plan(case,base)
    # The archived incumbent already exists. Initial packing is NOT included.
    first=time.perf_counter()-t;best=base
    reserve=min(.15,max(.035,budget*.20))
    stop=deadline-reserve
    report=dict(budget=budget,first_feasible_seconds=first,worker_status='skipped_budget',accepted=False,peak_rss_bytes=None,sampled_cpu_seconds=None)
    if time.perf_counter()>=stop:
        return best,dict(report,elapsed=time.perf_counter()-t,deadline_met=time.perf_counter()<=deadline)
    with tempfile.TemporaryDirectory(prefix='masar111-') as folder:
        root=Path(folder);ctx=mp.get_context('spawn')
        p=ctx.Process(target=_child,args=(worker,case,base,stop,folder),daemon=True)
        proc=None;rss=0;cpu=0;sampled=False
        try:
            p.start()
            try:
                import psutil
                proc=psutil.Process(p.pid)
            except Exception:pass
            while p.is_alive() and time.perf_counter()<stop:
                if proc is not None:
                    try:
                        m=proc.memory_info();c=proc.cpu_times()
                        rss=max(rss,m.rss);cpu=max(cpu,c.user+c.system);sampled=True
                    except Exception:pass
                p.join(max(0,min(.01,stop-time.perf_counter())))
            if p.is_alive():
                report['worker_status']='timeout'
                p.terminate();p.join(max(0,min(.015,deadline-time.perf_counter())))
                if p.is_alive():p.kill();p.join()
            else:
                p.join()
                report['worker_status']='completed' if p.exitcode==0 else 'worker_crash'
            report['exitcode']=p.exitcode
            if sampled:report.update(peak_rss_bytes=rss,sampled_cpu_seconds=cpu)
            if (root/'done.json').exists():
                done=json.loads((root/'done.json').read_text());report.update(done)
                if report['worker_status']!='timeout':report['worker_status']=done['status']
            if (root/'candidate.json').exists() and time.perf_counter()<deadline:
                try:
                    q=json.loads((root/'candidate.json').read_text())
                    if q['at']<=stop and admissible(case,base,q['plan']) and time.perf_counter()<deadline:
                        best=q['plan'];report.update(accepted=True,time_to_best_seconds=q['at']-t,sequence=q['sequence'])
                except (ValueError,KeyError,TypeError,OSError):report['candidate_rejected']=True
        except (OSError,RuntimeError) as exc:
            report.update(worker_status="launch_or_supervisor_error",error=type(exc).__name__)
        finally:
            if p.pid is not None:
                if p.is_alive():p.kill();p.join()
                p.close()
    elapsed=time.perf_counter()-t
    if elapsed>budget:
        best=base;report.update(accepted=False,late_result_discarded=True)
    return best,dict(report,elapsed=elapsed,deadline_met=elapsed<=budget)
