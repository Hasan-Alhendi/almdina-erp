"""Diagnose ambiguous reconstructed corner rows against the unchanged importer.

For each historical case, export one native System plan once. Re-import the
same DXF bytes using the individual reconstructed rows and a hypothetical
quantity-grouped reconstruction. The latter is diagnostic evidence only.
"""
from __future__ import annotations

import argparse
from collections import Counter
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory

from benchmark_unified_nesting import cases
from almdina_erp.almdina_erp.application.cutting.optimize_order_plan import (
    BoardGeometry, OptimizeOrderPlanCommand, OptimizerOptions, optimize_order_plan,
)
from almdina_erp.almdina_erp.domain.cutting.primitives import expand_piece_groups
from almdina_erp.almdina_erp.domain.cutting.unified_geometry import CORNER_TYPES, Constraints, make_part
from almdina_erp.almdina_erp.infrastructure.cutting.domain_engine import DomainCuttingEngineAdapter
from almdina_erp.tests.test_cutting_industrial_gaps import export_real_js
from almdina_erp.tests.test_smart_cutting_manufacturing import import_saved_plan


def hypothetical_quantities(rows):
    """Group rotation-equivalent corner outlines in the geometry-only audit."""
    result=[]
    equivalent={}
    for row in rows:
        if row.get('piece_type') not in CORNER_TYPES:
            result.append(dict(row))
            continue
        part=make_part(expand_piece_groups([row])[0],Constraints(1e6,1e6,.5))
        # All rows in the historical reconstruction carry just their observed
        # shape and permissions. Never apply this to an original DCO.
        key=(part.kind,min(tuple(sorted((round(x,6),round(y,6)) for x,y in v.outer))
                           for v in part.variants))
        if key in equivalent:
            equivalent[key]['qty']+=row['qty']
        else:
            group=dict(row)
            equivalent[key]=group
            result.append(group)
    return result


def check(plan,rows,path):
    try:
        imported=import_saved_plan(plan,rows,path)
        actual=sum(len(s['pieces']) for s in imported['sheets'])
        return dict(passed=actual==sum(row['qty'] for row in rows),placed=actual)
    except Exception as exc:
        return dict(passed=False,issues=Counter(str(exc).split('; ')),exception=type(exc).__name__)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--kit',type=Path,required=True)
    parser.add_argument('--output',type=Path,required=True)
    args=parser.parse_args()
    os.environ['MASAR_NESTING_ENGINE']=''
    engine=DomainCuttingEngineAdapter()
    results=[]
    for row,digest in cases(args.kit.resolve(),'historical'):
        rows=[dict(piece,piece_instance_id=f'smart:{i}') for i,piece in enumerate(row['rows'],1)]
        hypothetical=hypothetical_quantities(rows)
        if len(hypothetical)==len(rows):
            continue
        cmd=OptimizeOrderPlanCommand('identity-audit',digest,BoardGeometry(row['w'],row['h'],0,.5),
              OptimizerOptions('smart','CNC Router',2,20,30,30,.09),tuple(rows))
        outcome=optimize_order_plan(cmd,engine=engine)
        with TemporaryDirectory(prefix='masar-identity-') as tmp:
            exported=export_real_js(outcome.snapshot,Path(tmp))
            original=check(outcome.snapshot,rows,exported)
            grouped=check(outcome.snapshot,hypothetical,exported)
        datum=dict(case=Path(row['path']).stem,input_sha256=digest,original_rows=len(rows),
                   hypothetical_rows=len(hypothetical),original=original,grouped=grouped,
                   original_addon_layers=row.get('addons'))
        results.append(datum)
        args.output.write_text(json.dumps(results,ensure_ascii=False,indent=2),encoding='utf-8')
        print(datum['case'],original['passed'],grouped['passed'],flush=True)


if __name__=='__main__':
    main()
