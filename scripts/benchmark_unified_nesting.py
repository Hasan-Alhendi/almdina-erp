"""Replay private, hash-verified MASAR cases through the real Application port."""
from __future__ import annotations

import argparse
from collections import Counter
import csv
import hashlib
import json
import os
from pathlib import Path
import platform
import subprocess
import sys
from tempfile import TemporaryDirectory
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from almdina_erp.almdina_erp.application.cutting.optimize_order_plan import (
    BoardGeometry, OptimizeOrderPlanCommand, OptimizerOptions, optimize_order_plan,
)
from almdina_erp.almdina_erp.domain.cutting.dxf_geometry import polygon_area
from almdina_erp.almdina_erp.domain.cutting.cut_line_quality import plan_cut_line_quality
from almdina_erp.almdina_erp.domain.cutting.glass_opening_nesting import finished_part_geometry_cm
from almdina_erp.almdina_erp.domain.cutting.plan_portfolio import geometry_signature
from almdina_erp.almdina_erp.infrastructure.cutting.domain_engine import DomainCuttingEngineAdapter


def cases(kit, scope):
    with (kit / 'baseline/case_manifest.csv').open(encoding='utf-8-sig', newline='') as stream:
        manifest = {row['path']: row['sha256'] for row in csv.DictReader(stream)}
    historical = json.loads((kit / 'baseline/historical_cases.json').read_text(encoding='utf-8'))
    accepted = json.loads((kit / 'baseline/dxf_audit.json').read_text(encoding='utf-8'))
    by_path = {row['path']: row for row in accepted}
    replay = [by_path[row['path']] for row in historical]
    if scope == 'holdout':
        used = {manifest[row['path']] for row in replay}
        replay = [row for row in accepted if manifest[row['path']] not in used]
    if scope == 'all':
        replay = accepted
    seen = set()
    for row in replay:
        path = (kit / row['path']).resolve()
        path.relative_to(kit)
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        if digest != manifest[row['path']]:
            raise ValueError(f'Manifest hash mismatch: {row["path"]}')
        if digest not in seen:
            seen.add(digest)
            yield row, digest


def material_metrics(plan, placed):
    footprints = [finished_part_geometry_cm(piece) for piece in placed]
    if any(footprint is None for footprint in footprints):
        return None, None
    area = sum(polygon_area(p.outer) - sum(polygon_area(h) for h in p.holes) for p in footprints) / 10000
    usable = sum(sheet['w'] * sheet['h'] for sheet in plan['sheets']) / 10000
    return round(area, 6), round(area / usable, 6) if usable else None


def verify_gallery_dxf(gallery, rows, *, preserve_identity=False, edge_profiles=None):
    from almdina_erp.tests.test_smart_cutting_manufacturing import import_saved_plan
    from almdina_erp.tests.test_cutting_industrial_gaps import export_real_js

    outcomes = []
    with TemporaryDirectory(prefix='masar-audit-') as directory:
        for candidate in gallery:
            snapshot = json.loads(json.dumps(candidate))
            signature = geometry_signature(snapshot)
            try:
                imported = import_saved_plan(snapshot, rows, export_real_js(snapshot, Path(directory)),
                                             preserve_identity=preserve_identity, edge_profiles=edge_profiles)
                actual = Counter(p['piece_instance_id'] for s in imported['sheets'] for p in s['pieces'])
                expected = Counter(p['piece_instance_id'] for s in snapshot['sheets'] for p in s['pieces'])
                if actual != expected:
                    raise ValueError('Strict Import identity mismatch')
            except Exception as exc:
                # An individual export or import failure is a benchmark result.
                outcomes.append(dict(geometry=signature, passed=False, reason=f'{type(exc).__name__}: {exc}'))
            else:
                outcomes.append(dict(geometry=signature, passed=True))
    return outcomes


def measure(row, digest, requested, budget, head, repeat, verify_dxf):
    os.environ['MASAR_NESTING_ENGINE'] = '' if requested == 'native' else requested

    class TimedEngine(DomainCuttingEngineAdapter):
        search_wall_sec = 0.

        def optimize(self, *args, **kwargs):
            started = time.monotonic()
            try:
                return super().optimize(*args, **kwargs)
            finally:
                self.search_wall_sec += time.monotonic() - started

    engine = TimedEngine()
    width, length = row['w'], row['h']
    source = tuple(dict(piece, piece_instance_id=f'smart:{index}')
                   for index, piece in enumerate(row['rows'], 1))
    expected = Counter(p['piece_instance_id'] for p in engine.expand_pieces(list(source)))
    command = OptimizeOrderPlanCommand(
        head, digest, BoardGeometry(width, length, 0, .5),
        OptimizerOptions('smart', 'CNC Router', budget, 20, 30, 30, .09), source,
    )
    started, cpu = time.monotonic(), time.process_time()
    outcome = optimize_order_plan(command, engine=engine)
    wall_sec, cpu_sec = time.monotonic() - started, time.process_time() - cpu
    plan = outcome.snapshot
    placed = [p for sheet in plan['sheets'] for p in sheet['pieces']]
    actual = Counter(p['piece_instance_id'] for p in placed)
    search = plan.get('smart_search') or {}
    returned = 'unified' if plan['method_label'] == 'MASAR Unified' else search.get('experiment_engine', 'native')
    status = (('accepted' if returned == 'unified' else 'native_incumbent') if 'unified' in search
              else search.get('experiment_engine_status', 'skipped_ineligible' if requested == 'unified' else 'native'))
    gallery = outcome.candidate_snapshots
    area, occupancy = material_metrics(plan, placed)
    paths = plan_cut_line_quality(plan, .5)
    dxf = verify_gallery_dxf(gallery or [plan], source) if verify_dxf else None
    return dict(
        head=head, runtime=f'{platform.system()} Python {platform.python_version()}',
        repeat=repeat, case=Path(row['path']).stem, input_sha256=digest,
        input_class='provisional_dxf_reconstruction', width_cm=width, length_cm=length,
        machine='CNC Router', mode='smart', kerf_mm=5, trim_mm=0,
        mirroring=False, budget_sec=budget, engine_requested=requested,
        engine_returned=returned, engine_status=status,
        reference_boards=row['boards'], boards=len(plan['sheets']),
        pieces=sum(expected.values()), placed=len(placed), unplaced=len(plan.get('unplaced') or []),
        missing=sum((expected - actual).values()), duplicate=sum((actual - expected).values()),
        valid=plan['validation']['is_valid'] and actual == expected,
        material_area_m2=area, material_occupancy=occupancy, stochastic_order_seed=0,
        reusable_offcut_m2=plan['industrial_metrics']['largest_reusable_free_area_m2'],
        industrial_metrics=plan['industrial_metrics'],
        cutter_center_mm=paths[0] if paths else None, cutter_center_segments=paths[1] if paths else None,
        glass_links=sum(bool(piece.get('glass_host_piece_id')) for piece in placed),
        gallery_valid=all(p['validation']['is_valid'] for p in gallery),
        unique_candidates=len({geometry_signature(p) for p in gallery}),
        search_wall_sec=round(engine.search_wall_sec, 4), wall_sec=round(wall_sec, 4), cpu_sec=round(cpu_sec, 4),
        execution_trace=plan.get('execution_trace'), search_trace=search,
        dxf_verified=None if dxf is None else all(c['passed'] for c in dxf), dxf_candidates=dxf,
    )


def save(results, output):
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding='utf-8')
    columns = [key for key, value in results[0].items() if not isinstance(value, (dict, list))]
    with output.with_suffix('.csv').open('w', encoding='utf-8', newline='') as stream:
        writer = csv.DictWriter(stream, fieldnames=columns, extrasaction='ignore')
        writer.writeheader()
        writer.writerows(results)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--kit', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--engines', nargs='+', choices=('native', 'checkpoint122', 'unified'), required=True)
    parser.add_argument('--budget', type=float, nargs='+', default=[5])
    parser.add_argument('--repeat', type=int, default=1)
    parser.add_argument('--scope', choices=('historical', 'holdout', 'all'), default='historical')
    parser.add_argument('--case', action='append', help='Exact kit-relative path or unambiguous stem')
    parser.add_argument('--limit', type=int)
    parser.add_argument('--shard', default='0/1', help='Zero-based shard index and count, for example 1/4')
    parser.add_argument('--verify-dxf', action='store_true', help='Round-trip every candidate with Node and strict import')
    args = parser.parse_args()
    try:
        shard, total_shards = map(int, args.shard.split('/'))
        if not 0 <= shard < total_shards:
            raise ValueError
    except ValueError:
        parser.error('--shard must be INDEX/COUNT with 0 <= INDEX < COUNT')
    head = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip()
    results = []
    selected = list(cases(args.kit.resolve(), args.scope))
    if args.case:
        matches = []
        for case in args.case:
            found = [item for item in selected if item[0]['path'] == case or Path(item[0]['path']).stem == case]
            if len(found) != 1:
                parser.error(f'Expected one case for {case!r}, found {len(found)}')
            matches.extend(found)
        selected = matches
    for row, digest in selected[:args.limit][shard::total_shards]:
        for budget in args.budget:
            for repeat in range(args.repeat):
                for engine in args.engines:
                    result = measure(row, digest, engine, budget, head, repeat, args.verify_dxf)
                    results.append(result)
                    save(results, args.output)
                    print(result['case'], engine, result['engine_status'], result['boards'], result['valid'], flush=True)


if __name__ == '__main__':
    main()
