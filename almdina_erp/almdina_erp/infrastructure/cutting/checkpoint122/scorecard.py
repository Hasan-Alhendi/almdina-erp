"""Common, independent geometry scorecard; neither reference nor history enters search."""
import csv, hashlib, io, json, math, statistics, zipfile
from collections import Counter
from pathlib import Path
from deep_lab import reference_result, atomic_json
from verify_results import verify_plan, integer
from geometry import metrics as geometry
from advanced import board_metrics
from manufacturing import metrics as cam_metrics
from portfolio_report import write_csv, layout, esc

PREVIOUS_SOURCE='6561c330a16ccb7fcc05ef242266447e22905b4a2106af81e175ceaa1fac8f64'
# name: (unit, aggregation, direction); None means diagnostic only
METRICS={
 'boards':('board','sum',-1),'requested':('part','sum',None),'placed':('part','sum',1),'unplaced':('part','sum',-1),
 'stock_m2':('m²','sum',-1),'part_m2':('m²','sum',None),'unused_m2':('m²','sum',-1),
 'utilization_pct':('%','weighted_area',1),'min_board_util_pct':('%','mean',None),
 'board_util_std_pct':('pp','mean',None),'boards_above_lower_bound':('board','sum',-1),
 'largest_remnant_m2':('m²','mean',1),'sum_largest_remnants_m2':('m²','sum',1),
 'reusable_m2':('m²','sum',1),'reusable_share_pct':('%','weighted_unused',1),
 'non_reusable_proxy_m2':('m²','sum',-1),'reusable_rectangles':('rectangle','sum',None),
 'alignment_pct':('%','mean',1),'row_alignment_pct':('%','mean',1),'compactness_pct':('%','mean',1),
 'similarity_grouped_pct':('%','mean',1),'similarity_distance_pct':('% board diagonal','mean',-1),
 'free_components':('component','sum',-1),'fragmentation_pct':('%','mean',-1),
 'straight_separable_pct':('%','mean',1),'rotated_parts':('part','sum',None),
 'min_margin_mm':('mm','min',None),'min_axis_gap_mm':('mm','min',None),
 'contour_m':('m','sum',-1),'rapid_xy_m':('m','sum',-1),'plunges':('event','sum',-1),'retracts':('event','sum',-1),
}
def digest(p):return hashlib.sha256(Path(p).read_bytes()).hexdigest()
def load_reference(archive):
    cases={};references={};times={}
    with zipfile.ZipFile(archive) as z:
        for n in sorted(z.namelist()):
            if not(n.startswith('Cases/') and n.endswith('.json')):continue
            c=json.loads(z.read(n));o=c['order']
            if o in cases or n!=f'Cases/{o}.json':raise ValueError('case identity')
            g=json.loads(z.read(f'Geometry/{o}.json'))
            if g['order']!=o or g['input_sha256']!=c['input_sha256'] or g['board']!=c['board']:raise ValueError('reference identity')
            for folder,field in [('Input','input_sha256'),('Output','output_sha256')]:
                if hashlib.sha256(z.read(f'{folder}/{o}.xml')).hexdigest()!=g[field]:raise ValueError('XML digest')
            r,error=reference_result(c,g)
            if error:raise ValueError(f'{o}: {error}')
            cases[o]=c;references[o]=r
        for row in csv.DictReader(io.TextIOWrapper(z.open('Audit/per_order.csv'),encoding='utf-8-sig')):
            o=row['order']
            if o not in cases:continue
            if o in times or row['input_sha256']!=cases[o]['input_sha256'] or int(row['boards'])!=references[o]['boards'] or row['valid']!='True':raise ValueError('audit identity')
            times[o]=float(row['seconds_to_ready']) if row['seconds_to_ready'] else None
    if set(times)!=set(cases):raise ValueError('audit coverage')
    return cases,references,times
def same_layout(a,b):
    return all(a[k]==b[k] for k in ('boards','requested','unplaced','sheets'))
def load_previous(path,archive_sha,cases):
    with zipfile.ZipFile(path) as z,zipfile.ZipFile(io.BytesIO(z.read('benchmark_v093_all_results.zip'))) as f:
        m=json.loads(f.read('manifest.json'));s=json.loads(f.read('summary.json'))
        if (m['version'],m['scope'],m['profile'],m['archive_sha256'],m['source_sha256'],m['limit'])!=('0.9.3','all','full',archive_sha,PREVIOUS_SOURCE,0):raise ValueError('previous manifest')
        if not s['all_complete'] or set(m['orders'])!=set(cases):raise ValueError('previous coverage')
        best_list=json.loads(f.read('best_plans.json'));best={r['order']:r['result'] for r in best_list}
        if len(best)!=len(best_list) or set(best)!=set(cases):raise ValueError('previous selected coverage')
        records={};durations={}
        for task in m['tasks']:
            o=task['order'];r=json.loads(f.read(f"trials/{task['index']:05}.json"))
            if o in records or r['task']!=task or r['config']!=task['config'] or not r['validated']:raise ValueError('previous task')
            for key in ('candidate','debug_baseline'):
                verify_plan(cases[o],r[key])
            if r['candidate']['boards']>r['debug_baseline']['boards'] or not same_layout(r['candidate'],best[o]):raise ValueError('previous selection')
            records[o]=r['candidate']
            durations[o]=dict(frozen_baseline_s=r['debug_baseline']['seconds'],extension_s=r['search_seconds'],post_reduction_s=r['polish_seconds'])
        if set(records)!=set(cases) or sum(r['boards'] for r in records.values())!=s['best_boards']:raise ValueError('previous total')
    return records,durations

def score(case,result,*,board_cache=None):
    """Optional bounded per-order memo of board contributions (same case only)."""
    verify_plan(case,result)
    b=case['board'];W,H=float(b['length_cm']),float(b['width_cm']);K,T=float(b['kerf_mm'])/10,float(b['trim_mm_each_side'])/10
    args=W,H,K,T
    board_rows=[];dims={};types=Counter()
    for i,p in enumerate(case['pieces']):
        w,h=float(p['length_cm']),float(p['width_cm'])
        typ=tuple(sorted((w,h))) if p.get('allow_rotation',True) else (w,h)
        for j in range(int(p['qty'])):dims[f"{p.get('label',i)}:{i}:{j+1}"]=(w,h,typ);types[typ]+=1
    # Integer area-bound uses same kerf/trim convention as engine.
    wi,hi,ki,ti=map(lambda x:integer(x,10000),args)
    capacity=(wi-2*ti+ki)*(hi-2*ti+ki)
    lower=(sum((integer(w,10000)+ki)*(integer(h,10000)+ki) for w,h,t in dims.values())+capacity-1)//capacity
    for i,s in enumerate(result['sheets'],1):
        # Geometrically canonical tie-break, identical for both applications.
        s=sorted(s,key=lambda q:(q['x'],q['y'],q['w'],q['h'],q['id']))
        cache_key=(i,tuple((p['id'],p['x'],p['y'],p['w'],p['h']) for p in s))
        if board_cache is not None and cache_key in board_cache:
            board_rows.append(board_cache[cache_key]);continue
        g=geometry([s],*args)['per_board'][0];a=board_metrics(s,*args);cam=cam_metrics([s],K)
        margin=min(min(q['x'],q['y'],W-q['x']-q['w'],H-q['y']-q['h']) for q in s)*10
        gaps=[]
        for j,p in enumerate(s):
            for q in s[j+1:]:
                gx=max(q['x']-p['x']-p['w'],p['x']-q['x']-q['w'])
                gy=max(q['y']-p['y']-p['h'],p['y']-q['y']-q['h'])
                # axis clearance for each disjoint pair (max of separating axes)
                gaps.append(max(gx,gy)*10)
        unused=g['unused_cm2']/10000;reuse=a['reusable_area_cm2']/10000
        board_rows.append(dict(board=i,parts=len(s),stock_m2=W*H/10000,part_m2=sum(q['w']*q['h'] for q in s)/10000,
            unused_m2=unused,utilization_pct=g['utilization'],largest_remnant_m2=g['largest_reusable_cm2']/10000,
            reusable_m2=reuse,reusable_rectangles=a['reusable_rectangles'],alignment_pct=100*g['alignment'],
            row_alignment_pct=100*a['row_column_alignment'],compactness_pct=100*g['compactness'],
            similarity_samples=a['similarity_samples'],similarity_distance_pct=100*a['similarity_distance'],
            free_components=a['free_components'],fragmentation_pct=100*a['free_fragmentation'],
            straight_separable_pct=100*a['straight_separable_fraction'],min_margin_mm=margin,min_axis_gap_mm=min(gaps,default=None),
            rotated_parts=sum((q['w'],q['h'])!=dims[q['id']][:2] for q in s),
            contour_m=cam['contour_cm']/100,rapid_xy_m=cam['rapid_xy_cm']/100,plunges=cam['plunges'],retracts=cam['retracts']))
        if board_cache is not None:
            if len(board_cache)>=256:board_cache.clear()
            board_cache[cache_key]=board_rows[-1]
    n=result['requested'];sums=lambda k:sum(x[k] for x in board_rows)
    avg=lambda k:statistics.mean(x[k] for x in board_rows)
    weighted=lambda k,w:sum(x[k]*x[w] for x in board_rows)/sums(w) if sums(w) else None
    stock,part,unused,reuse=map(sums,('stock_m2','part_m2','unused_m2','reusable_m2'))
    r=dict(boards=result['boards'],requested=n,placed=sums('parts'),unplaced=result['unplaced'],stock_m2=stock,part_m2=part,
      unused_m2=unused,utilization_pct=100*part/stock,min_board_util_pct=min(x['utilization_pct'] for x in board_rows),
      board_util_std_pct=statistics.pstdev(x['utilization_pct'] for x in board_rows),boards_above_lower_bound=result['boards']-lower,
      largest_remnant_m2=max(x['largest_remnant_m2'] for x in board_rows),sum_largest_remnants_m2=sums('largest_remnant_m2'),
      reusable_m2=reuse,reusable_share_pct=100*reuse/unused if unused else None,non_reusable_proxy_m2=max(0,unused-reuse),
      reusable_rectangles=sums('reusable_rectangles'),alignment_pct=weighted('alignment_pct','parts'),
      row_alignment_pct=weighted('row_alignment_pct','parts'),compactness_pct=avg('compactness_pct'),
      similarity_grouped_pct=100*sums('similarity_samples')/n,similarity_distance_pct=weighted('similarity_distance_pct','similarity_samples'),
      free_components=sums('free_components'),fragmentation_pct=avg('fragmentation_pct'),
      straight_separable_pct=weighted('straight_separable_pct','parts'),rotated_parts=sums('rotated_parts'),
      min_margin_mm=min(x['min_margin_mm'] for x in board_rows),min_axis_gap_mm=min((x['min_axis_gap_mm'] for x in board_rows if x['min_axis_gap_mm'] is not None),default=None),
      **{k:sums(k) for k in ('contour_m','rapid_xy_m','plunges','retracts')})
    return r,board_rows

def summarize(rows):
    out=[]
    for cohort in ('all','equal_boards'):
        rr=[r for r in rows if cohort=='all' or r['masar_boards']==r['reference_boards']]
        for k,(unit,agg,direction) in METRICS.items():
            valid=[r for r in rr if r['masar_'+k] is not None and r['reference_'+k] is not None]
            if not valid:continue
            a=[r['masar_'+k] for r in valid];b=[r['reference_'+k] for r in valid]
            def aggregate(side,values):
                if agg=='weighted_area':return 100*sum(r[side+'_part_m2'] for r in valid)/sum(r[side+'_stock_m2'] for r in valid)
                if agg=='weighted_unused':return 100*sum(r[side+'_reusable_m2'] for r in valid)/sum(r[side+'_unused_m2'] for r in valid)
                return {'sum':sum,'mean':statistics.mean,'min':min}[agg](values)
            aa,bb=aggregate('masar',a),aggregate('reference',b)
            d=[(x-y)*direction for x,y in zip(a,b)] if direction else []
            out.append(dict(cohort=cohort,metric=k,unit=unit,aggregation=agg,direction=direction,paired_orders=len(valid),masar=aa,reference=bb,
                delta=aa-bb,masar_median=statistics.median(a),reference_median=statistics.median(b),
                wins=sum(x>1e-7 for x in d) if direction else None,ties=sum(abs(x)<=1e-7 for x in d) if direction else None,
                losses=sum(x< -1e-7 for x in d) if direction else None))
    return out

def make_report(out,cases,refs,times,plans,durations,label):
    out=Path(out);out.mkdir(parents=True,exist_ok=True);rows=[];boards=[];sections=[]
    for o in sorted(plans):
        c=cases[o];r,rb=score(c,refs[o]);m,mb=score(c,plans[o])
        row={'order':o,**{'masar_'+k:v for k,v in m.items()},**{'reference_'+k:v for k,v in r.items()},
             **{'delta_'+k:(m[k]-r[k] if m[k] is not None and r[k] is not None else None) for k in METRICS},
             'reference_seconds_to_ready':times[o],**durations.get(o,{})}
        rows.append(row)
        for side,bb in [('MASAR',mb),('Cutting Optimization Pro',rb)]:
            boards.extend(dict(order=o,app=side,**v) for v in bb)
        def val(x):return 'N/A' if x is None else f'{x:.4f}'
        tr=''.join(f'<tr><td>{esc(k)}</td><td>{val(m[k])}</td><td>{val(r[k])}</td><td>{val(row["delta_"+k])}</td></tr>' for k in METRICS)
        W,H=float(c['board']['length_cm']),float(c['board']['width_cm'])
        sections.append(f'<details data-gap="{m["boards"]-r["boards"]}"><summary>{esc(o)} · MASAR {m["boards"]} / Cutting {r["boards"]} · {m["placed"]} parts</summary><div class="plans">{layout(plans[o],W,H,label)}{layout(refs[o],W,H,"Cutting Optimization Pro")}</div><table><tr><th>Metric</th><th>MASAR</th><th>Cutting</th><th>Delta</th></tr>{tr}</table></details>')
    metrics=summarize(rows)
    write_csv(out/'orders_comparison.csv',rows,list(dict.fromkeys(k for r in rows for k in r)))
    write_csv(out/'boards_comparison.csv',boards,list(boards[0]))
    write_csv(out/'metrics_summary.csv',metrics,list(metrics[0]))
    timing=[r for r in rows if r['reference_seconds_to_ready'] is not None]
    timing_summary={'reference_timed_orders':len(timing),'reference_ready_sum_s':sum(r['reference_seconds_to_ready'] for r in timing),'reference_ready_median_s':statistics.median(r['reference_seconds_to_ready'] for r in timing) if timing else None,
      'note':'Historical GUI ready vs separate solver/stage times; not a controlled runtime comparison.'}
    for k in set(k for d in durations.values() for k in d if k.endswith('_s')):
        a=[d[k] for o,d in durations.items() if o in plans and d.get(k) is not None]
        if a:timing_summary[k+'_sum']=sum(a);timing_summary[k+'_median']=statistics.median(a)
    summary={'label':label,'source_cases':len(cases),'compared_orders':len(rows),'complete':len(rows)==len(cases),
       'equal_board_orders':sum(r['masar_boards']==r['reference_boards'] for r in rows),'metrics':metrics,'timing':timing_summary}
    atomic_json(out/'summary.json',summary)
    tab=''.join(f'<tr><td>{esc(x["cohort"])}</td><td>{esc(x["metric"])}</td><td>{esc(x["unit"])}</td><td>{val(x["masar"])}</td><td>{val(x["reference"])}</td><td>{val(x["delta"])}</td><td>{x["paired_orders"]}</td><td>{x["wins"]}/{x["ties"]}/{x["losses"]}</td></tr>' for x in metrics)
    (out/'comparison_all.html').write_text(f'''<!doctype html><meta charset="utf-8"><title>{esc(label)} — scorecard</title><style>body{{font:15px system-ui;background:#f4f6f8;color:#172b3a;max-width:1250px;margin:24px auto;padding:0 20px}}h1,h2{{color:#163950}}table{{border-collapse:collapse;width:100%;margin:16px 0;background:white}}td,th{{padding:7px;border-bottom:1px solid #dce3e7;text-align:right}}td:first-child,th:first-child{{text-align:left}}details{{background:white;padding:12px;margin:8px 0;border-radius:6px}}summary{{cursor:pointer}}.plans{{display:grid;grid-template-columns:1fr 1fr;gap:20px}}figure{{margin:12px 0}}svg{{width:100%;max-height:290px}}input,select{{padding:8px}}@media(max-width:700px){{.plans{{display:block}}}}</style><h1>{esc(label)} vs Cutting Optimization Pro</h1><p>{len(rows)} / {len(cases)} verified orders · {summary["equal_board_orders"]} equal board counts. Geometry proxies, not verified CNC execution. All metrics are calculated with the same evaluator. Timing is historical GUI ready versus separate solver stages.</p><h2>Metrics</h2><table><tr><th>Cohort</th><th>Metric</th><th>Unit</th><th>MASAR</th><th>Cutting</th><th>Delta</th><th>Pairs</th><th>Win/tie/loss</th></tr>{tab}</table><h2>Order layouts</h2><input id="q" placeholder="Order number"><select id="filter"><option value="all">All</option><option value="worse">MASAR more boards</option><option value="equal">Equal boards</option><option value="better">MASAR fewer boards</option></select>{''.join(sections)}<script>function update(){{document.querySelectorAll('details').forEach(d=>{{let gap=+d.dataset.gap,f=filter.value;d.hidden=!d.querySelector('summary').textContent.includes(q.value)||(f==='worse'&&gap<=0)||(f==='equal'&&gap!==0)||(f==='better'&&gap>=0)}})}}q.oninput=update;filter.onchange=update;</script>''',encoding='utf-8')
    return summary
