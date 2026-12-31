"""Resumable, reference-separated experiment runner for MASAR v0.9.1."""
import argparse
import csv
import hashlib
import io
import json
import os
import re
import sys
import time
import zipfile
from collections import Counter,defaultdict,deque
from contextlib import contextmanager
from pathlib import Path
from deep_experiments import configurations, execute, quality, verdict
from verify_results import verify_plan

VERSION='0.9.1'
def digest(path):
    with open(path,'rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()

def atomic_json(path,obj):
    path=Path(path);tmp=path.with_suffix(path.suffix+'.tmp')
    with open(tmp,'w',encoding='utf-8') as f:
        json.dump(obj,f,ensure_ascii=False,separators=(',',':'),allow_nan=False); f.flush();os.fsync(f.fileno())
    os.replace(tmp,path)

@contextmanager
def lock(path):
    # OS lock is released on process termination; no stale PID lock.
    with open(path,'a+b') as f:
        f.seek(0,2)
        if f.tell()==0:f.write(b'0');f.flush()
        f.seek(0)
        if os.name=='nt':
            import msvcrt
            try:msvcrt.locking(f.fileno(),msvcrt.LK_NBLCK,1)
            except OSError as e:raise RuntimeError('Output directory already in use') from e
        else:
            import fcntl
            try:fcntl.flock(f.fileno(),fcntl.LOCK_EX|fcntl.LOCK_NB)
            except OSError as e:raise RuntimeError('Output directory already in use') from e
        yield

def reference_result(case,geo):
    # Match labels to actual input identities; reference is for analysis only.
    ids=defaultdict(deque)
    for i,p in enumerate(case['pieces']):
        for j in range(int(p['qty'])):ids[str(p.get('label',i))].append(f"{p.get('label',i)}:{i}:{j+1}")
    sheets=[]
    for sh in geo['sheets']:
        for _ in range(int(sh['quantity'])):
            s=[]
            for p in sh['pieces']:
                label=str(p['label']);pid=ids[label].popleft() if ids[label] else f'unknown:{label}'
                s.append(dict(id=pid,x=float(p['x_cm']),y=float(p['y_cm']),w=float(p['length_cm']),h=float(p['width_cm'])))
            sheets.append(s)
    result=dict(boards=geo['boards'],requested=geo['requested'],unplaced=0,sheets=sheets)
    try:verify_plan(case,result)
    except ValueError as e:return result,str(e)
    return result,None

def load_inputs(archive,baseline_zip,limit=0):
    ref_hash=digest(archive)
    with zipfile.ZipFile(archive) as z,zipfile.ZipFile(baseline_zip) as b:
        cases={}
        for n in sorted(z.namelist()):
            if n.startswith('Cases/') and n.endswith('.json'):
                c=json.loads(z.read(n));order=c['order']
                if order in cases or not re.fullmatch(r'[A-Za-z0-9_-]+',order):raise ValueError('duplicate/invalid case order')
                cases[order]=c
        prefix='benchmark_v09_hard.csv'
        meta=json.loads(b.read(prefix+'.meta.json'))
        if (meta.get('version'),meta.get('archive'),meta.get('limit'),meta.get('performance'),meta.get('hard_seconds'))!=('0.9',ref_hash,0,'on',2.0):
            raise ValueError('Baseline does not match full v0.9 adaptive run / input archive')
        rows=list(csv.DictReader(io.TextIOWrapper(b.open(prefix),encoding='utf-8-sig')))
        plans=[json.loads(l) for l in b.open(prefix+'.plans.jsonl')]
        if len(rows)!=len(cases) or len(plans)!=len(cases) or {r['order'] for r in rows}!=set(cases):raise ValueError('Baseline coverage mismatch')
        focus=[]
        for row,entry in zip(rows,plans):
            order=row['order']; result=entry['result'];case=cases[order]
            if order!=entry['order'] or any(int(row[k])!=result[k] for k in ('boards','requested','unplaced')):raise ValueError(f'Baseline journal mismatch: {order}')
            verify_plan(case,result)
            if int(row['boards'])>int(row['reference_boards']):
                geo=json.loads(z.read(f'Geometry/{order}.json'));reference,error=reference_result(case,geo)
                if reference['boards']!=int(row['reference_boards']):raise ValueError(f'Reference board count mismatch: {order}')
                selected={k:result[k] for k in ('boards','unplaced','requested','sheets','lower_bound','seconds')}
                focus.append(dict(order=order,case=case,baseline=selected,reference=reference,reference_error=error,
                    baseline_quality=quality(case,selected),reference_quality=quality(case,reference) if error is None else None,
                    baseline_trace=result['trace']))
    focus.sort(key=lambda x:x['order'])
    return focus[:limit or None],len(cases),len(focus)

def source_hash():
    base=Path(__file__).parent;h=hashlib.sha256()
    for p in sorted(base.glob('*.py')):
        h.update(p.name.encode());h.update(p.read_bytes())
    return h.hexdigest()

def read_record(path,task,case,baseline,base_q):
    r=json.loads(path.read_text(encoding='utf-8'))
    if r.get('task')!=task or r.get('config')!=task['config']:raise ValueError(f'Saved trial mismatch: {path.name}')
    c=r.get('candidate')
    if c is not None and not c['unplaced']:
        verify_plan(case,c)
        if r.get('quality')!=quality(case,c):raise ValueError(f'Saved quality mismatch: {path.name}')
        if r.get('status')!=verdict(baseline,c,base_q,r['quality']):raise ValueError(f'Saved verdict mismatch: {path.name}')
        if not r.get('validated'):raise ValueError(f'Saved trial not validated: {path.name}')
    else:
        if r.get('validated') or r.get('status')!=('timeout' if c is None else 'incomplete'):raise ValueError(f'Saved incomplete trial mismatch: {path.name}')
    return r

def main():
    p=argparse.ArgumentParser();p.add_argument('archive');p.add_argument('baseline_results');p.add_argument('--output',default='results_v091');p.add_argument('--profile',choices=['full','smoke'],default='full');p.add_argument('--limit',type=int,default=0);p.add_argument('--max-new',type=int,default=0,help='Stop cleanly after N new trials; resume with same config later');p.add_argument('--prepare-only',action='store_true',help='Validate sources and generate comparison before experiments');a=p.parse_args()
    if min(a.limit,a.max_new)<0:p.error('limits must be nonnegative')
    out=Path(a.output);out.mkdir(parents=True,exist_ok=True)
    with lock(out/'run.lock'):
        focus,total,all_focus=load_inputs(a.archive,a.baseline_results,a.limit)
        if not focus:raise ValueError('No selected hard cases')
        cfg=configurations(a.profile)
        tasks=[dict(index=i+1,order=order,config=c) for i,(order,c) in enumerate((x['order'],c) for c in cfg for x in focus)]
        manifest=dict(version=VERSION,archive_sha256=digest(a.archive),baseline_sha256=digest(a.baseline_results),
            source_sha256=source_hash(),total_source_cases=total,total_focus_cases=all_focus,
            orders=[x['order'] for x in focus],profile=a.profile,limit=a.limit,configurations=cfg,tasks=tasks)
        mf=out/'manifest.json';trials=out/'trials';trials.mkdir(exist_ok=True)
        if mf.exists():
            if json.loads(mf.read_text(encoding='utf-8'))!=manifest:raise ValueError('Resume configuration or input/source changed; use a new output directory')
        else:
            if list(trials.glob('*.json')):raise ValueError('Orphaned trials without manifest')
            atomic_json(mf,manifest)
        focus_by={x['order']:x for x in focus};records=[];pending=[]
        for task in tasks:
            f=trials/f'{task["index"]:05d}.json';x=focus_by[task['order']]
            if f.exists():records.append(read_record(f,task,x['case'],x['baseline'],x['baseline_quality']))
            else:pending.append(task)
        found={f.stem for f in trials.glob('*.json')}
        if found-{f'{t["index"]:05d}' for t in tasks}:raise ValueError('Unexpected trial file(s)')
        from deep_report import write_reports
        write_reports(out,focus,records,manifest)
        print(f'{len(focus)} cases, {len(tasks)} trials, resumed {len(records)}, pending {len(pending)}',flush=True)
        print(f'Nominal search budget upper estimate: {sum(t["config"]["seconds"] for t in pending)/60:.1f} min (soft deadlines; post-polish separate)',flush=True)
        if a.prepare_only:return
        started=time.monotonic();new=0
        for task in pending:
            if a.max_new and new>=a.max_new:break
            x=focus_by[task['order']]
            print(f'[{len(records)+1}/{len(tasks)}] START {task["order"]} {task["config"]["id"]}',flush=True)
            r=execute(x['case'],x['baseline'],task['config'],x['baseline_quality']);r['task']=task
            atomic_json(trials/f'{task["index"]:05d}.json',r);records.append(r);new+=1
            eta=(time.monotonic()-started)/new*(len(tasks)-len(records))
            atomic_json(out/'status.json',dict(completed=len(records),total=len(tasks),last=task,verdict=r['status'],eta_seconds=round(eta)))
            boards=r['candidate']['boards'] if r['candidate'] else '-'
            print(f'[{len(records)}/{len(tasks)}] {100*len(records)/len(tasks):.1f}% | {r["status"]} | boards={boards} | {r["search_seconds"]:.2f}s | rough ETA={eta/60:.1f} min',flush=True)
        write_reports(out,focus,records,manifest)
        print(f'Reports saved: {out.resolve()} | completed {len(records)}/{len(tasks)}',flush=True)
if __name__=='__main__':main()
