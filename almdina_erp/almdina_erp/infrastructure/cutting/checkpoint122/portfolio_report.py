"""Local, dependency-free reports and board-by-board visual comparison."""
import csv
import hashlib
import html
import json
import zipfile
import shutil
from collections import Counter,defaultdict
from pathlib import Path
from deep_experiments import verdict
from verify_results import verify_plan

def esc(x):return html.escape(str(x),quote=True)
def write_csv(path,rows,fields):
    with open(path,'w',encoding='utf-8-sig',newline='') as f:
        w=csv.DictWriter(f,fields,extrasaction='ignore');w.writeheader();w.writerows(rows)

def svg_board(s,W,H,i):
    used=100*sum(p['w']*p['h'] for p in s)/(W*H)
    parts=[]
    for p in s:
        typ=tuple(sorted((round(p['w'],4),round(p['h'],4))));hue=int(hashlib.sha256(str(typ).encode()).hexdigest()[:6],16)%360
        x,y,w,h=(p[k] for k in ('x','y','w','h'))
        label=f"{w:g} × {h:g}";name=esc(p.get('id',''))
        parts.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="hsl({hue} 46% 77%)" stroke="#53606d" stroke-width=".25"><title>{name}: {esc(label)} cm</title></rect>')
        if min(w,h)>12 and max(w,h)>25:
            parts.append(f'<text x="{x+w/2}" y="{y+h/2}" dominant-baseline="middle" text-anchor="middle" font-size="{min(4,w/8,h/3):.2f}" fill="#243547">{esc(label)}</text>')
    return f'<figure><svg viewBox="0 0 {W} {H}" role="img" aria-label="Board {i}, utilization {used:.1f}%"><rect width="{W}" height="{H}" fill="#eadfc9"/>{"".join(parts)}</svg><figcaption>Board {i} · {used:.1f}% · {len(s)} parts</figcaption></figure>'

def layout(result,W,H,title):
    return f'<div class="plan"><h3>{esc(title)} · {result["boards"]} boards</h3>'+''.join(svg_board(s,W,H,i) for i,s in enumerate(result['sheets'],1))+'</div>'

def write_reports(out,focus,records,manifest):
    from deep_lab import atomic_json
    records=sorted(records,key=lambda r:r['task']['index'])
    by=defaultdict(list)
    for r in records:by[r['task']['order']].append(r)
    order_rows=[];trial_rows=[];stage_rows=[];best_cases=[];sections=[]
    totals=defaultdict(lambda:dict(experiments=0,valid_complete=0,improved=0,removed_boards=0,seconds=0.0,outcomes=Counter()))
    base_label='MASAR v0.9.2 selected' if manifest['scope']=='focus' else 'MASAR v0.9 frozen baseline'
    for x in focus:
        order=x['order'];case=x['case'];base=x['baseline'];reference=x['reference'];base_q=x['baseline_quality'];winner=base;winner_q=base_q;winner_id='baseline'
        for r in by[order]:
            c=r['candidate'];q=r['quality'];conf=r['config'];status=r['status'];accepted=False;decision=status
            if c is not None and not c['unplaced'] and r['validated']:
                decision=verdict(winner,c,winner_q,q)
                if decision in ('fewer_boards','geometry_dominates'):
                    verify_plan(case,c);winner,winner_q,winner_id=c,q,conf['id'];accepted=True
            row=dict(order=order,experiment=conf['id'],kind=conf['kind'],budget=conf['seconds'],width=conf.get('width',''),
                search_seconds=r['search_seconds'],budget_fraction=round(r['search_seconds']/conf['seconds'],4),polish_seconds=r['polish_seconds'],boards=None if c is None else c['boards'],
                unplaced=None if c is None else c['unplaced'],baseline_boards=base['boards'],reference_boards=reference['boards'],
                delta=None if c is None or c['unplaced'] else c['boards']-base['boards'],
                status=status,validated=r['validated'],accepted_as_incumbent=accepted,incumbent_decision=decision,
                attempts=r['diagnostics'].get('attempts',0),accepted_attempts=r['diagnostics'].get('accepted',0),
                internal_reasons=json.dumps(r['diagnostics'].get('reasons',{}),separators=(',',':')),**(q or {}))
            trial_rows.append(row);t=totals[conf['id']];t['experiments']+=1;t['valid_complete']+=r['validated'];t['improved']+=status=='fewer_boards';t['removed_boards']+=max(0,-row['delta']) if row['delta'] is not None else 0;t['seconds']+=r['search_seconds'];t['outcomes'][status]+=1
            for j,e in enumerate(r['trace']):
                nested=e.get('decisions',e.get('attempts',[]))
                if not isinstance(nested,list):nested=[]
                stage_detail={k:v for k,v in e.items() if k not in ('placement_steps','accepted_sheets','pending_ids') and (k not in ('decisions','attempts') or not isinstance(v,list))}
                if 'placement_steps' in e:stage_detail['placement_step_count']=len(e['placement_steps'])
                stage_rows.append(dict(order=order,experiment=conf['id'],index=j+1,engine=e.get('engine',e.get('mode',conf['kind'])),
                   sort=e.get('sort',''),score=e.get('score',''),reason=e.get('reason',e.get('status','accepted' if e.get('accepted') else 'not_selected')),
                   boards=e.get('boards'),unplaced=e.get('unplaced'),accepted=e.get('accepted'),seconds=e.get('seconds'),detail=json.dumps(stage_detail,ensure_ascii=False,separators=(',',':'))))
                if e.get('accepted') and 'placement_steps' in e:nested=e['placement_steps']
                for k,d in enumerate(nested):
                    stage_rows.append(dict(order=order,experiment=conf['id'],index=f'{j+1}.{k+1}',
                       engine=e.get('engine','')+' / detail',reason=d.get('reason',''),accepted=d.get('accepted'),
                       seconds=d.get('seconds'),detail=json.dumps(d,separators=(',',':'))))
            for j,e in enumerate(r['post_polish']):
                stage_rows.append(dict(order=order,experiment=conf['id'],index=j+1,engine='post_reduction_polish',reason=e.get('reason'),accepted=e.get('accepted'),detail=json.dumps(e,separators=(',',':'))))
        verify_plan(case,winner)
        W,H=float(case['board']['length_cm']),float(case['board']['width_cm'])
        utilization=[sum(p['w']*p['h'] for p in s)/(W*H)*100 for s in base['sheets']]
        baseline_stages=defaultdict(lambda:[0,0,0,0])
        for e in x['baseline_trace']:
            if e.get('engine'):
                a=baseline_stages[e['engine']];a[0]+=1;a[1]+=e.get('seconds',0);a[2]+=e.get('status')=='timeout';a[3]+=bool(e.get('accepted'))
        row=dict(order=order,parts=base['requested'],baseline_boards=base['boards'],reference_boards=reference['boards'],
          reference_validated=x['reference_error'] is None,lower_bound=base['lower_bound'],initial_gap=base['boards']-reference['boards'],
          selected_boards=winner['boards'],saved_boards=base['boards']-winner['boards'],remaining_gap=winner['boards']-reference['boards'],
          winner=winner_id,trials=len(by[order]),least_board_utilization=round(min(utilization),2),
          dimensions=len({(p['length_cm'],p['width_cm']) for p in case['pieces']}),
          rotatable_parts=sum(int(p['qty']) for p in case['pieces'] if p.get('allow_rotation',True)))
        if 'previous_unified_boards' in x:row['previous_v092_unified_boards']=x['previous_unified_boards'];row['delta_vs_v092_unified']=winner['boards']-x['previous_unified_boards']
        order_rows.append(row);best_cases.append(dict(order=order,winner=winner_id,result=winner,quality=winner_q,baseline_quality=base_q,reference_quality=x['reference_quality'],reference_error=x['reference_error']))
        body=''.join(f'<tr><td>{esc(r["config"]["id"])}</td><td>{esc(r["status"])}</td><td>{esc(r["candidate"]["boards"] if r["candidate"] else "—")}</td><td>{r["search_seconds"]:.3f}</td><td>{esc(r["candidate"]["unplaced"] if r["candidate"] else "—")}</td></tr>' for r in by[order])
        stage_summary=''.join(f'<tr><td>{esc(k)}</td><td>{v[0]}</td><td>{v[1]:.3f}</td><td>{v[2]}</td><td>{v[3]}</td></tr>' for k,v in baseline_stages.items())
        if manifest['scope']=='focus' or row['initial_gap']!=0 or row['saved_boards']:
            sections.append(f'<details><summary>{esc(order)} · {base["boards"]} → {winner["boards"]} boards · reference {reference["boards"]} · {len(by[order])} trials</summary><p>Lower area bound {base["lower_bound"]} · least-filled original board {min(utilization):.1f}% · selected {esc(winner_id)} · reference check: {esc(x["reference_error"] or "passed")}</p><div class="plans">{layout(base,W,H,base_label)}{layout(reference,W,H,"Reference")}{layout(winner,W,H,"Selected verified plan")}</div><h3>Baseline engine trace summary</h3><table><thead><tr><th>Engine</th><th>Entries</th><th>Seconds</th><th>Timeouts</th><th>Accepted</th></tr></thead><tbody>{stage_summary}</tbody></table><h3>Experiments</h3><table><thead><tr><th>Experiment</th><th>Verdict</th><th>Boards</th><th>Seconds</th><th>Unplaced</th></tr></thead><tbody>{body}</tbody></table></details>')
    fields=['order','experiment','kind','budget','width','search_seconds','budget_fraction','polish_seconds','boards','unplaced','baseline_boards','reference_boards','delta','status','validated','accepted_as_incumbent','incumbent_decision']
    fields.extend(sorted({k for r in trial_rows for k in r}-set(fields)))
    write_csv(out/'experiments.csv',trial_rows,fields)
    write_csv(out/'orders.csv',order_rows,list(order_rows[0]))
    write_csv(out/'engine_trace.csv',stage_rows,['order','experiment','index','engine','sort','score','reason','boards','unplaced','accepted','seconds','detail'])
    atomic_json(out/'best_plans.json',best_cases)
    stats=dict(version=manifest['version'],scope=manifest['scope'],prior_audit=manifest['prior_audit'],source_cases=manifest['total_source_cases'],focus_cases=len(focus),completed=len(records),
       expected=len(manifest['tasks']),all_complete=len(records)==len(manifest['tasks']),
       baseline_boards=sum(r['baseline_boards'] for r in order_rows),reference_boards=sum(r['reference_boards'] for r in order_rows),
       best_boards=sum(r['selected_boards'] for r in order_rows),saved_boards=sum(r['saved_boards'] for r in order_rows),
       improved_orders=sum(r['saved_boards']>0 for r in order_rows),reference_matches=sum(r['remaining_gap']==0 for r in order_rows),
       reference_better=sum(r['remaining_gap']<0 for r in order_rows),reference_worse=sum(r['remaining_gap']>0 for r in order_rows),
       gross_gap=sum(max(0,r['remaining_gap']) for r in order_rows),regressed_orders=sum(r['saved_boards']<0 for r in order_rows),
       reference_geometry_failed=[x['order'] for x in focus if x['reference_error']],
       reference_at_area_bound=sum(x['reference']['boards']==x['baseline']['lower_bound'] for x in focus),
       search_seconds=round(sum(r['search_seconds'] for r in records),4),polish_seconds=round(sum(r['polish_seconds'] for r in records),4),
       experiments=totals)
    if manifest['scope']=='all':
        stats.update(v092_unified_boards=sum(r['previous_v092_unified_boards'] for r in order_rows),better_than_v092_unified=sum(r['delta_vs_v092_unified']<0 for r in order_rows),worse_than_v092_unified=sum(r['delta_vs_v092_unified']>0 for r in order_rows))
    atomic_json(out/'summary.json',stats)
    summary_rows=''.join(f'<tr><td>{esc(k)}</td><td>{v["experiments"]}</td><td>{v["valid_complete"]}</td><td>{v["improved"]}</td><td>{v["removed_boards"]}</td><td>{v["seconds"]:.2f}</td></tr>' for k,v in totals.items())
    doc=f'''<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>MASAR Deep Search Lab</title><style>
    *{{box-sizing:border-box}}body{{font:15px system-ui,sans-serif;background:#f5f7f9;color:#243547;margin:0}}main{{max-width:1450px;margin:auto;padding:28px}}h1{{font-size:28px;margin:0 0 8px}}h2{{margin-top:26px}}.muted,figcaption{{color:#526476}}.stats{{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin:18px 0}}.stat,details{{background:white;border:1px solid #d5dfe7;border-radius:8px;padding:12px}}.stat strong{{display:block;font-size:24px}}details{{margin:8px 0}}summary{{cursor:pointer;font-weight:650}}.plans{{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;align-items:start}}.plan{{min-width:0}}figure{{margin:0 0 10px}}svg{{display:block;width:100%;height:auto;border:1px solid #a9b5bf;border-radius:4px}}figcaption{{font-size:12px;margin:4px 0}}table{{border-collapse:collapse;width:100%;background:white;margin:8px 0 18px}}th,td{{text-align:left;border-bottom:1px solid #dce4ea;padding:8px;font-size:13px}}th{{background:#eaf0f5}}@media(max-width:720px){{.plans{{grid-template-columns:1fr}}main{{padding:12px}}}}
    </style></head><body><main><h1>MASAR · Adaptive Portfolio v0.9.3</h1><p class="muted">Rectangular benchmark · {esc(manifest["scope"])} scope · {esc(base_label)} · comparator used only for analysis · all selected plans independently validated</p><div class="stats"><div class="stat">Trials<strong>{stats['completed']}/{stats['expected']}</strong></div><div class="stat">Baseline boards<strong>{stats['baseline_boards']}</strong></div><div class="stat">Best verified<strong>{stats['best_boards']}</strong></div><div class="stat">Reference boards<strong>{stats['reference_boards']}</strong></div><div class="stat">Boards saved<strong>{stats['saved_boards']}</strong></div></div><h2>Experiment summary</h2><table><thead><tr><th>Experiment</th><th>Runs</th><th>Complete</th><th>Fewer boards</th><th>Boards saved vs baseline</th><th>Search seconds</th></tr></thead><tbody>{summary_rows}</tbody></table><p class="muted">Savings per experiment are independent and must not be summed. Timeout or failed heuristic does not prove infeasibility. Open an order to inspect drawings. Open TRACE_VIEWER.html and load a trials/*.json file to replay reconstruction placement steps.</p><h2>Order-by-order comparison</h2>{''.join(sections)}</main></body></html>'''
    tmp=out/'comparison.html.tmp';tmp.write_text(doc,encoding='utf-8');tmp.replace(out/'comparison.html')
    shutil.copyfile(Path(__file__).with_name('TRACE_VIEWER.html'),out/'TRACE_VIEWER.html')
    # Packaging uses Python and exact outputs; no Windows Compress-Archive wildcard dependency.
    if stats['all_complete']:
        target=out/f'benchmark_v093_{manifest["scope"]}_results.zip';tmp=target.with_suffix('.zip.tmp')
        with zipfile.ZipFile(tmp,'w',zipfile.ZIP_DEFLATED,compresslevel=6) as z:
            for n in ('manifest.json','summary.json','orders.csv','experiments.csv','engine_trace.csv','best_plans.json','comparison.html','TRACE_VIEWER.html','status.json'):
                if (out/n).is_file():z.write(out/n,n)
            for p in sorted((out/'trials').glob('*.json')):z.write(p,'trials/'+p.name)
        tmp.replace(target)
