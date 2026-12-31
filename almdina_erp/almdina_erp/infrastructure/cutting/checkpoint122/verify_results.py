"""Independent validation of captured complete layouts against original cases."""
import argparse
import csv
import hashlib
import json
import sys
import zipfile
from collections import Counter
from decimal import Decimal
from pathlib import Path

def integer(v, factor):
    x=Decimal(str(v))*factor
    if not x.is_finite() or x!=x.to_integral_value():
        raise ValueError(f'invalid precision: {v}')
    return int(x)

def verify_plan(case, result):
    board=case['board']
    W,H=map(lambda x:integer(x,10000),(board['length_cm'],board['width_cm']))
    K,T=map(lambda x:integer(x,1000),(board['kerf_mm'],board['trim_mm_each_side']))
    wanted={}
    for i,p in enumerate(case['pieces']):
        dims=(integer(p['length_cm'],10000),integer(p['width_cm'],10000))
        for j in range(int(p['qty'])):
            wanted[f"{p.get('label',i)}:{i}:{j+1}"]=(dims,bool(p.get('allow_rotation',True)))
    sheets=result['sheets']
    if result['boards']!=len(sheets) or len(sheets)>int(board['stock_quantity']):
        raise ValueError('board count or stock')
    if result['requested']!=len(wanted) or result['unplaced']!=0:
        raise ValueError('incomplete plan')
    seen=set()
    for sheet in sheets:
        if not sheet:raise ValueError('empty sheet')
        rectangles=[]
        for p in sheet:
            pid=p['id']
            if pid not in wanted or pid in seen:raise ValueError('missing, unknown or duplicate identity')
            seen.add(pid)
            x,y,w,h=(integer(p[k],10000) for k in ('x','y','w','h'))
            dims,rotation=wanted[pid]
            if (w,h)!=dims and not (rotation and (h,w)==dims):raise ValueError('dimension/rotation')
            if min(w,h)<=0 or x<T or y<T or x+w>W-T or y+h>H-T:raise ValueError('board margin')
            for a,b,c,d in rectangles:
                if not (x+w+K<=a or a+c+K<=x or y+h+K<=b or b+d+K<=y):raise ValueError('kerf/overlap')
            rectangles.append((x,y,w,h))
    if seen!=set(wanted):raise ValueError('missing pieces')

def main():
    p=argparse.ArgumentParser();p.add_argument('archive');p.add_argument('csv',nargs='+');p.add_argument('--report',default='verification.json');p.add_argument('--limit',type=int,default=0);a=p.parse_args()
    digest=hashlib.sha256(Path(a.archive).read_bytes()).hexdigest()
    with zipfile.ZipFile(a.archive) as z:
        names=sorted(n for n in z.namelist() if n.startswith('Cases/') and n.endswith('.json'))[:a.limit or None]
        cases={c['order']:c for n in names for c in [json.loads(z.read(n))]}
    report={'archive_sha256':digest,'cases':len(cases),'runs':{},'comparisons':{}}
    runs={}; failures=0
    for name in a.csv:
        rows=list(csv.DictReader(open(name,encoding='utf-8-sig')))
        journal=list(map(json.loads,open(name+'.plans.jsonl',encoding='utf-8')))
        meta=json.loads(Path(name+'.meta.json').read_text())
        expected=set(cases)
        errors=[]; indexed={}
        if meta['archive']!=digest:errors.append('archive hash mismatch')
        if meta.get('limit')!=a.limit:errors.append('limit mismatch')
        if len(rows)!=len(journal) or {x['order'] for x in rows}!=expected or len(rows)!=len(expected):
            errors.append('CSV coverage mismatch')
        for row,entry in zip(rows,journal):
            order=row['order']
            try:
                if order!=entry['order'] or order not in cases or order in indexed:raise ValueError('journal mismatch')
                result=entry['result']
                if any(int(row[k])!=result[k] for k in ('boards','requested','unplaced')):raise ValueError('CSV mismatch')
                verify_plan(cases[order],result)
                indexed[order]=result
            except (KeyError,ValueError) as e:errors.append(f'{order}: {e}')
        label=Path(name).name
        report['runs'][label]={'validated':len(indexed),'errors':errors,
           'boards':sum(x['boards'] for x in indexed.values()),
           'engine_seconds':sum(x['seconds'] for x in indexed.values())}
        failures+=len(errors);runs[label]=indexed
    labels=list(runs)
    if labels:
        baseline=runs[labels[0]]
        for label in labels[1:]:
            other=runs[label]; common=set(baseline)&set(other)
            changes={k:other[k]['boards']-baseline[k]['boards'] for k in sorted(common)}
            report['comparisons'][label]={'against':labels[0],'equal_layouts':sum(baseline[k]['sheets']==other[k]['sheets'] for k in common),
              'fewer_boards':sum(v<0 for v in changes.values()),'more_boards':sum(v>0 for v in changes.values()),'board_delta':sum(changes.values()),
              'regressed_orders':{k:v for k,v in changes.items() if v>0}}
    Path(a.report).write_text(json.dumps(report,indent=2),encoding='utf-8')
    print(json.dumps(report,indent=2))
    return 1 if failures else 0
if __name__=='__main__':sys.exit(main())
