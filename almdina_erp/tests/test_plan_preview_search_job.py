from __future__ import annotations

import unittest

from almdina_erp.almdina_erp.application.cutting.plan_preview_search_job import (
    COMPLETED,
    ENQUEUE,
    FAILED,
    QUEUED,
    REJECT,
    REUSE,
    RUNNING,
    PreviewSearchJobState,
    decide_enqueue_preview_search,
    job_presentation,
    remaining_ttl_allows_search,
    search_job_timeout_sec,
)


def _state(**overrides: object) -> PreviewSearchJobState:
    values = {
        "job_id": "job-1",
        "order_name": "DCO-1",
        "user": "planner@example.test",
        "preview_id": "preview-1",
        "status": QUEUED,
        "generation": 1,
        "search_round": 0,
        "search_budget_sec": 200,
    }
    values.update(overrides)
    return PreviewSearchJobState(**values)  # type: ignore[arg-type]


class TestPlanPreviewSearchJob(unittest.TestCase):
    def test_timeout_exceeds_search_budget_with_validation_margin(self) -> None:
        self.assertGreaterEqual(search_job_timeout_sec(200), 320)
        self.assertGreaterEqual(search_job_timeout_sec(10), 300)

    def test_remaining_ttl_refuses_search_that_cannot_finish(self) -> None:
        self.assertFalse(
            remaining_ttl_allows_search(remaining_ttl_sec=200, search_budget_sec=200)
        )
        self.assertTrue(
            remaining_ttl_allows_search(remaining_ttl_sec=260, search_budget_sec=200)
        )

    def test_enqueue_reuses_in_flight_job_for_the_same_preview(self) -> None:
        decision = decide_enqueue_preview_search(
            search_round=0,
            remaining_ttl_sec=800,
            search_budget_sec=200,
            current=_state(status=RUNNING),
            preview_id="preview-1",
        )
        self.assertEqual(decision.action, REUSE)
        self.assertEqual(decision.reason, "already_running")

    def test_enqueue_rejects_batch_limit_and_conflicting_preview(self) -> None:
        limited = decide_enqueue_preview_search(
            search_round=2,
            remaining_ttl_sec=800,
            search_budget_sec=10,
        )
        self.assertEqual(limited.action, REJECT)
        self.assertEqual(limited.reason, "batch_limit")
        conflict = decide_enqueue_preview_search(
            search_round=0,
            remaining_ttl_sec=800,
            search_budget_sec=10,
            current=_state(status=QUEUED, preview_id="preview-1"),
            preview_id="preview-2",
        )
        self.assertEqual(conflict.action, REJECT)
        self.assertEqual(conflict.reason, "conflicting_search")

    def test_enqueue_starts_when_preview_can_outlive_the_search(self) -> None:
        decision = decide_enqueue_preview_search(
            search_round=1,
            remaining_ttl_sec=800,
            search_budget_sec=200,
            current=_state(status=COMPLETED, generation=3),
            preview_id="preview-1",
        )
        self.assertEqual(decision.action, ENQUEUE)
        self.assertEqual(decision.next_generation, 4)

    def test_failed_or_cancelled_jobs_do_not_present_a_result_preview(self) -> None:
        cancelled = job_presentation(
            _state(status="cancelled", result_preview_id="preview-2")
        )
        self.assertEqual(cancelled["status"], "cancelled")
        self.assertEqual(cancelled["result_preview_id"], "")

    def test_presentation_never_exposes_plan_or_cost(self) -> None:
        presented = job_presentation(
            _state(status=FAILED, error="worker died", result_preview_id="preview-2")
        )
        self.assertEqual(presented["status"], FAILED)
        self.assertEqual(presented["result_preview_id"], "")
        self.assertNotIn("plan", presented)
        self.assertNotIn("cost", presented)
        self.assertNotIn("total_cost_usd", presented)


if __name__ == "__main__":
    unittest.main()
