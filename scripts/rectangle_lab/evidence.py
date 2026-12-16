"""Build an explicit evidence matrix without inferring causality from trace order."""


def root_cause_entries(result):
    key = result["order"]
    baseline = result["masar"]
    status = baseline["status"] if baseline else "missing"
    off = result["masar_boards"]
    bound = result["lower_bound"]["boards"]
    common = dict(affected_orders=[key], reproduction=dict(order=key, baseline_trace="off",
                                                         diagnostic_trace="on"))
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
