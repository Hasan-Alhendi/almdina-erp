"""Compare verified checkpoints and derive evidence from the existing SearchReport."""

from collections import Counter, defaultdict
from itertools import chain

from .geometry import geometry_fingerprint, placement, units, validate
from .ranking import certificate, compare_scores, evaluate


def match_boards(left, right):
    """Globally maximize shared source identities, then shared orientations."""
    from ortools.graph.python.linear_sum_assignment import SimpleLinearSumAssignment

    def labels(board):
        return Counter(p["label"] for p in board)

    def poses(board):
        return Counter((p["label"], p["length"], p["width"]) for p in board)

    left_labels, right_labels = list(map(labels, left)), list(map(labels, right))
    left_poses, right_poses = list(map(poses, left)), list(map(poses, right))
    size = max(len(left), len(right))
    multiplier = sum(map(len, left)) + 1
    assignment = SimpleLinearSumAssignment()
    for i in range(size):
        for j in range(size):
            score = 0
            if i < len(left) and j < len(right):
                score = (left_labels[i] & right_labels[j]).total() * multiplier
                score += (left_poses[i] & right_poses[j]).total()
            assignment.add_arc_with_cost(i, j, -score)
    if size and assignment.solve() != assignment.OPTIMAL:
        raise RuntimeError("sheet assignment did not converge")
    matches = []
    for i in range(size):
        j = assignment.right_mate(i)
        if i >= len(left) or j >= len(right):
            matches.append(dict(cutting=i + 1 if i < len(left) else None,
                                masar=j + 1 if j < len(right) else None, shared=0))
        else:
            matches.append(dict(cutting=i + 1, masar=j + 1,
                                shared=(left_labels[i] & right_labels[j]).total(),
                                shared_orientation=(left_poses[i] & right_poses[j]).total()))
    for match in matches:
        i, j = match["cutting"], match["masar"]
        cutting = left[i-1] if i else []
        masar = right[j-1] if j else []
        cutting_labels, masar_labels = labels(cutting), labels(masar)
        match.update(cutting_only=dict(cutting_labels - masar_labels),
                     masar_only=dict(masar_labels - cutting_labels),
                     cutting_rotated=sum(p["rotated"] for p in cutting),
                     masar_rotated=sum(p["rotated"] for p in masar))
    return matches


def trace_sheets(case, drawing):
    valid_sheets = []
    for sheet in drawing["sheets"]:
        for key in ("applied_trim_width_cm", "applied_trim_length_cm"):
            if key in sheet and units(sheet[key], engine=True) != case.trim:
                return None
        if (units(sheet["w"], engine=True) != case.width - 2 * case.trim
                or units(sheet["h"], engine=True) != case.length - 2 * case.trim):
            return None
        board = []
        for p in sheet["pieces"]:
            label, copy = p["piece_instance_id"].rsplit(":", 1)
            board.append(placement(label, int(copy), units(p["y"], engine=True) + case.trim,
                                   units(p["x"], engine=True) + case.trim,
                                   units(p["h"], engine=True), units(p["w"], engine=True), p["rotated"]))
        valid_sheets.append(board)
    return valid_sheets if not validate(case, valid_sheets) else None


def trace_candidate(case, drawing):
    sheets = trace_sheets(case, drawing)
    return dict(boards=len(sheets), fingerprint=geometry_fingerprint(sheets)) if sheets else None


def analyze_trace(case, trace, cutting_count, bound):
    validated = {}
    geometry_checks = {}
    for key, candidate in trace["candidates"].items():
        signature = candidate["geometry_fingerprint"]
        drawing = trace["geometries"].get(signature)
        if candidate["complete"] and drawing is not None:
            if signature not in geometry_checks:
                try:
                    geometry_checks[signature] = trace_candidate(case, drawing)
                except (KeyError, TypeError, ValueError):
                    geometry_checks[signature] = None
            if geometry_checks[signature]:
                validated[key] = geometry_checks[signature]
    events = trace["events"]
    dated = {}
    milestones = dict(first_valid=None, match_cutting=None, beat_cutting=None, reach_bound=None, best=None)
    for event in events:
        keys = chain(event.get("candidate_ids", []), event.get("after", []),
                     [event.get("candidate_id")])
        for key in keys:
            if key not in validated or key in dated:
                continue
            dated[key] = dict(seconds=event["elapsed_sec"], seq=event["seq"], candidate_id=key,
                              boards=validated[key]["boards"])
            count = validated[key]["boards"]
            for milestone, reached in [("first_valid", True), ("match_cutting", count <= cutting_count),
                                       ("beat_cutting", count < cutting_count), ("reach_bound", count == bound)]:
                if reached and milestones[milestone] is None:
                    milestones[milestone] = dated[key]
            if milestones["best"] is None or count < milestones["best"]["boards"]:
                milestones["best"] = dated[key]
    spans = {}
    final_keys = {item["candidate_id"] for item in trace["final_gallery"] if item["candidate_id"] in validated}
    final_poses = {validated[key]["fingerprint"] for key in final_keys}
    ancestors, pending = set(), list(final_keys)
    while pending:
        key = pending.pop()
        parent = trace["candidates"].get(key, {}).get("parent_candidate_id")
        if parent and parent not in ancestors and parent not in final_keys:
            ancestors.add(parent)
            pending.append(parent)
    for span in trace["spans"]:
        input_counts = [validated[k]["boards"] for k in span["input_candidates"] if k in validated]
        output_counts = [validated[k]["boards"] for k in span["output_candidates"] if k in validated]
        output = set(span["output_candidates"])
        new = output - set(span["input_candidates"])
        direct = sorted(k for k in new if k in validated and validated[k]["fingerprint"] in final_poses)
        spans[span["span_id"]] = dict(span, best_input=min(input_counts, default=None),
                                     candidate_outputs=len(output), verified_outputs=len(output.intersection(validated)),
                                     final_pose_outputs=direct, linked_ancestor_outputs=sorted(new & ancestors),
                                     best_output=min(output_counts, default=None))
    changes = []
    candidate_decisions = Counter((event.get("status", "unspecified"), event.get("reason", "unspecified"))
                                  for event in events if event["kind"] == "candidate")
    for event in trace["gallery_history"]:
        before = next((validated[k]["boards"] for k in event["before"] if k in validated), None)
        after = next((validated[k]["boards"] for k in event["after"] if k in validated), None)
        changes.append(dict(seq=event["seq"], seconds=event["elapsed_sec"], span_id=event["span_id"],
                            stage=spans.get(event["span_id"], {}).get("name"), reason=event["reason"],
                            best_before=before, best_after=after,
                            boards_improved=before - after if before is not None and after is not None else None))
    return dict(coverage=trace["coverage_manifest"], unique_geometries_checked=len(geometry_checks),
                observed_attempts=len(trace["attempts"]), observed_candidates=len(trace["candidates"]),
                independently_valid_candidates=validated, milestones=milestones,
                spans=list(spans.values()), gallery_changes=changes,
                candidate_decisions=[dict(status=status, reason=reason, count=count)
                                     for (status, reason), count in candidate_decisions.most_common()],
                decisive_criteria=dict(Counter(e["decisive_criterion"] for e in trace["decisions"]
                                              if e["decisive_criterion"])),
                stop_reasons=dict(Counter(e["reason"] for e in events if e["kind"] == "stage_stop")))


def verify_trace_report(run):
    from almdina_erp.almdina_erp.application.cutting.search_report import fingerprint
    from almdina_erp.almdina_erp.domain.cutting.plan_portfolio import geometry_signature

    trace = run["trace"]
    identity = run["identity"]
    checks = dict(data_fingerprint=trace.get("data_fingerprint") == fingerprint({
                      k: v for k, v in trace.items() if k != "data_fingerprint"}),
                  published_gallery=[x["geometry_fingerprint"] for x in trace["final_gallery"]] == [
                      geometry_signature(x["snapshot"]) for x in run["candidates"]],
                  provenance=all(trace.get(field) == value for field, value in {
                      "git_sha": identity["git_sha"], "input_fingerprint": identity["input"],
                      "settings_fingerprint": identity["settings"], "engine_version": run["engine_version"]}.items()))
    return dict(valid=all(checks.values()), checks=checks)


def compare(case, reference, off, on=None, witness=None, *, price=None, currency=None):
    cutting = reference["metrics"]["boards"]
    bound = reference["bound"]["boards"]
    valid = off and off["status"] == "valid"
    masar = off["selected"]["metrics"]["boards"] if valid else None
    outcome = ("win" if masar < cutting else "loss" if masar > cutting else "tie") if valid else None
    diagnostic = on and on["status"] == "valid"
    trace_integrity = verify_trace_report(on) if on and on.get("trace") else None
    stages = analyze_trace(case, on["trace"], cutting, bound) if trace_integrity and trace_integrity["valid"] else None
    agreement = None
    if valid and diagnostic:
        agreement = dict(boards=masar == on["selected"]["metrics"]["boards"],
                         geometry=off["selected"]["fingerprint"] == on["selected"]["fingerprint"],
                         rank=off["selected"]["rank"] == on["selected"]["rank"],
                         wall_difference=on["search_seconds"] - off["search_seconds"],
                         rss_difference_kib=on["search_peak_rss_kib"] - off["search_peak_rss_kib"],
                         packing_trials_off=off["selected"]["snapshot"].get("smart_search", {}).get("packing_trials"),
                         packing_trials_on=on["selected"]["snapshot"].get("smart_search", {}).get("packing_trials"),
                         attempts_observed_on=stages["observed_attempts"] if stages else None,
                         gallery_off=len(off["candidates"]), gallery_on=len(on["candidates"]))
    evidence = []
    if valid:
        if masar == bound:
            evidence.append(dict(kind="proven_impossible_below_bound", boards=masar))
        if cutting < masar:
            evidence.append(dict(kind="validated_cutting_witness", boards=cutting))
        if witness and witness["boards"] < masar:
            evidence.append(dict(kind="validated_independent_witness", boards=witness["boards"]))
        if stages and agreement and agreement["geometry"] and stages["milestones"]["best"]:
            traced_best = stages["milestones"]["best"]
            if traced_best["boards"] < masar:
                evidence.append(dict(kind="observed_candidate_diagnostic_only", **traced_best))
        if masar > bound:
            evidence.append(dict(kind="cause_unresolved", reason="counterfactual_not_established"))
    ranking = evaluate(case, reference, off, price=price, price_scope=currency)
    alternatives = []
    if valid:
        final = {row["key"]: row["masar"] for row in ranking["criteria"]}
        for number, candidate in enumerate(off["candidates"], 1):
            if candidate["fingerprint"] == off["selected"]["fingerprint"]:
                notes = dict(winner="identical", deciding_criterion=None)
            else:
                geometry = certificate(case, candidate["sheets"], candidate["metrics"])
                relative = compare_scores(final, geometry["scores"])
                # Calculation time is shared by candidates in the same run.
                if relative["deciding_criterion"] == "computation_time":
                    relative.update(winner="tie", deciding_criterion=None)
                notes = dict(winner={"cutting": "selected", "masar": "alternative"}.get(relative["winner"],
                                                                                       relative["winner"]),
                             deciding_criterion=relative["deciding_criterion"])
            alternatives.append(dict(number=number, fingerprint=candidate["fingerprint"], **notes))
    return dict(order=case.order, boards=list(reference["board"]), split=reference["split"],
                lower_bound=reference["bound"], cutting=reference, masar=off, diagnostic=on,
                witness=witness, outcome=outcome, masar_boards=masar, cutting_boards=cutting,
                delta=masar - cutting if masar is not None else None,
                matches=match_boards(reference["sheets"], off["selected"]["sheets"]) if valid else [],
                ranking=ranking, alternative_ranking=alternatives,
                agreement=agreement, trace_integrity=trace_integrity, stages=stages, evidence=evidence)
