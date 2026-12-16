"""Build an explicit evidence matrix without inferring causality from trace order."""


from itertools import combinations


def minimum_clearance(sheets):
    smallest = None
    for board_no, board in enumerate(sheets, 1):
        for a, b in combinations(board, 2):
            clearance = max(a["x"] - b["x"] - b["length"], b["x"] - a["x"] - a["length"],
                            a["y"] - b["y"] - b["width"], b["y"] - a["y"] - a["width"])
            if smallest is None or clearance < smallest["clearance_units"]:
                smallest = dict(clearance_units=clearance, required_units=500, board=board_no,
                                pieces=[dict(label=p["label"], copy=p["copy"]) for p in (a, b)])
    return smallest


def invalid_geometry(common, result):
    selected = result["masar"]["selected"]
    snapshot = selected["snapshot"]
    search = snapshot.get("smart_search", {})
    evidence = dict(issues=selected["issues"], engine_validation=snapshot["validation"],
                    selected_method=snapshot.get("method_key"),
                    minimum_axis_clearance=minimum_clearance(selected["sheets"]),
                    native=dict(packing_trials=search.get("packing_trials"),
                                portfolio=search.get("portfolio"),
                                elapsed_seconds=snapshot.get("search_elapsed_sec")))
    experiments = result["experiments"]
    control = [e for e in experiments if e["arm"] == "auto_validity_control" and e["status"] == "invalid"]
    repaired = [e for e in experiments if e["arm"] == "auto_valid_incumbent" and e["status"] == "valid"
                and any(o["fallback"] for o in (e["experiment"] or {}).get("auto_selection", []))]
    entries = [dict(common, category="independent_geometry_failure", evidence=evidence,
                    conclusion="confirmed", proposed_minimal_change=None,
                    expected_benefit=None, risks=["process_requires_valid_cnc_geometry"],
                    acceptance_tests=["verify_piece_ids_and_exact_kerf", "reproduce_on_pinned_develop"])]
    if control and repaired:
        entries.append(dict(common, category="invalid_auto_incumbent_without_valid_fallback",
                            evidence=dict(control=control, repaired=repaired),
                            conclusion="confirmed_in_isolated_ablation",
                            proposed_minimal_change="retain_best_valid_auto_candidate_for_fallback",
                            expected_benefit="valid_complete_result_on_affected_orders",
                            risks=["validation_cost", "candidate_rank_regressions", "wall_clock_competition"],
                            acceptance_tests=["keep_all_existing_valid_cases_valid",
                                              "verify_same_budget_and_reference_free_execution",
                                              "report_per_order_board_quality_and_time_regressions"]))
    return entries


def root_cause_entries(result):
    key = result["order"]
    baseline = result["masar"]
    status = baseline["status"] if baseline else "missing"
    off = result["masar_boards"]
    bound = result["lower_bound"]["boards"]
    common = dict(affected_orders=[key], reproduction=dict(order=key, baseline_trace="off",
                                                         diagnostic_trace="on"))
    if status == "invalid" and baseline.get("selected") and not baseline["selected"]["valid"]:
        return invalid_geometry(common, result)
    if off is None:
        return [dict(common, category="missing_or_failed_baseline",
                     evidence={"checkpoint_status": status},
                     conclusion="unresolved", proposed_minimal_change=None,
                     expected_benefit=None, risks=["missing_evidence"],
                     acceptance_tests=["complete_independent_validation"])]
    if off == bound:
        return [dict(common, category="board_floor", evidence={"verified_boards": off, "lower_bound": bound},
                     conclusion="confirmed", proposed_minimal_change=None, expected_benefit=0,
                     risks=["quality_improvements_remain_possible"],
                     acceptance_tests=["reproduce_bound_and_validate_plan"])]
    entries = []
    proofs = [e for e in result["evidence"] if e["kind"] in {
        "validated_cutting_witness", "validated_independent_witness"}]
    if proofs:
        entries.append(dict(common, category="feasible_reduction", evidence=proofs,
                            conclusion="confirmed", proposed_minimal_change=None,
                            expected_benefit=off-min(e["boards"] for e in proofs),
                            risks=["proof_of_feasibility_does_not_identify_a_search_failure"],
                            acceptance_tests=["validate_witness", "reproduce_blind_baseline"]))
    seeded = [e for e in result.get("experiments", []) if e["status"] == "valid" and e["seed"]
              and e["boards"] is not None and e["boards"] < off]
    if seeded:
        entries.append(dict(common, category="starting_plan_sensitivity", evidence=seeded,
                            conclusion="confirmed_for_observed_seeded_comparison",
                            proposed_minimal_change="evaluate_independent_starting_plan_diversity",
                            expected_benefit=off-min(e["boards"] for e in seeded),
                            risks=["reference_seed_is_excluded_from_independent_results",
                                   "changed_budgets_must_be_matched_with_unseeded_controls"],
                            acceptance_tests=["paired_cold_vs_seeded_at_same_budget",
                                              "validate_seed_and_every_result"]))
    observed = [e for e in result["evidence"] if e["kind"] == "observed_candidate_diagnostic_only"]
    entries.append(dict(common, category="retention_promotion_validation_or_ranking" if observed
                        else "root_cause_unresolved", evidence=observed or {
                            "verified_boards": off, "lower_bound": bound,
                            "trace_coverage": (result["stages"] or {}).get("coverage")},
                        conclusion="hypothesis" if observed else "unresolved",
                        proposed_minimal_change="replay_verified_observed_candidate" if observed else None,
                        expected_benefit=None, risks=["observer_effect", "partial_geometry_coverage"],
                        acceptance_tests=["pin_candidate_geometry_and_event_sequence",
                                          "change_one_policy_at_equal_total_budget",
                                          "verify_per_order_regressions_and_held_out_groups"]))
    return entries
