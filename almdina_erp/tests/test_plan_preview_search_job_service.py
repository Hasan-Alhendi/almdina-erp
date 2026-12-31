from __future__ import annotations

import ast
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "almdina_erp"
PREVIEW = APP / "services" / "cutting_plan_preview_service.py"
JOB = APP / "services" / "cutting_plan_preview_search_job_service.py"
STORE = APP / "infrastructure" / "frappe" / "cutting_plan_preview_search_job_store.py"
SAVE = APP / "services" / "order_save_priority_service.py"
SESSION_JS = (
    ROOT / "public" / "js" / "door_cutting_order" / "cutting_plan"
    / "door_cutting_order_plan_preview_session.js"
)
PRESENTER_JS = (
    ROOT / "public" / "js" / "door_cutting_order" / "cutting_plan"
    / "door_cutting_order_plan_preview_presenter.js"
)
API_JS = (
    ROOT / "public" / "js" / "door_cutting_order" / "cutting_plan"
    / "door_cutting_order_plan_workspace_api.js"
)


class TestPlanPreviewSearchJobService(unittest.TestCase):
    def test_continue_search_returns_immediately_without_order_row_lock(self) -> None:
        source = PREVIEW.read_text(encoding="utf-8")
        tree = ast.parse(source)
        functions = {
            node.name: ast.unparse(node)
            for node in tree.body
            if isinstance(node, ast.FunctionDef)
        }
        continued = functions["continue_cutting_plan_search"]
        self.assertIn("enqueue_preview_search", continued)
        self.assertNotIn("for update", continued)
        self.assertNotIn("_build_session", continued)
        self.assertNotIn("calculate_system_plan", continued)
        worker = JOB.read_text(encoding="utf-8")
        run = worker.split("def run_cutting_plan_preview_search_job", 1)[1]
        calculation = run.split("_release_read_transaction()", 1)[1]
        self.assertNotIn("for update", calculation.split("completed = _replace", 1)[0])
        self.assertIn("queue=\"long\"", worker)
        self.assertIn("search_job_timeout_sec", worker)
        self.assertIn("cancellation_scope", worker)
        self.assertIn("update_owner=False", worker)
        self.assertIn("_reclaim_abandoned_job", worker)
        self.assertIn("heartbeat_alive", worker)
        authorized = worker.split("def authorized_job", 1)[1]
        self.assertIn("state.user != user", authorized)
        self.assertIn("state.order_name != order.name", authorized)

    def test_save_priority_cancels_preview_search_without_mixing_official_plan_jobs(self) -> None:
        save = SAVE.read_text(encoding="utf-8")
        preview = PREVIEW.read_text(encoding="utf-8")
        self.assertIn("cancel_preview_search_for_order", save)
        self.assertIn("save_priority=True", save)
        commit = preview.split("def commit_cutting_plan_preview", 1)[1]
        self.assertIn("cancel_preview_search_for_order", commit)
        self.assertIn("clear_preview_search_save_priority", commit)
        self.assertIn("finally:", commit)
        self.assertIn("apply_exact_system_preview", commit)
        self.assertNotIn("run_system_plan_recalculation_job", preview)
        store = STORE.read_text(encoding="utf-8")
        self.assertIn("almdina_cutting_plan_preview_search", store)
        self.assertNotIn("almdina_system_plan_recalculation", store)

    def test_frontend_keeps_preview_and_save_available_during_search(self) -> None:
        session = SESSION_JS.read_text(encoding="utf-8")
        presenter = PRESENTER_JS.read_text(encoding="utf-8")
        api = API_JS.read_text(encoding="utf-8")
        self.assertIn("searchBusy", session)
        self.assertIn("function isSearching(frm)", session)
        committable = session.split("function isCommittable(frm)", 1)[1].split(
            "function isSearching", 1
        )[0]
        self.assertNotIn("searchBusy", committable)
        continued = session.split("async function continueSearch(frm)", 1)[1].split(
            "async function candidateRequest", 1
        )[0]
        self.assertNotIn('state.status = "stale"', continued)
        self.assertIn("searchStatus = \"failed\"", continued)
        self.assertIn("Searching for new cutting plan alternatives", presenter)
        self.assertIn(
            "Could not finish the search for new cutting plan alternatives. You can keep working with the current plan or try again.",
            presenter,
        )
        self.assertIn("disabled: searching || state.candidateBusy || !payload.can_continue", presenter)
        self.assertIn("searchStatus:", api)
        self.assertNotIn("freeze: true", api.split("continueSearch:", 1)[1].split("searchStatus:", 1)[0])
        preview = PREVIEW.read_text(encoding="utf-8")
        continued = preview.split("def continue_cutting_plan_search", 1)[1].split(
            "def get_cutting_plan_search_status", 1
        )[0]
        self.assertNotIn("discard(", continued)
        acknowledge = preview.split("def acknowledge_cutting_plan_search_result", 1)[1].split(
            "def cancel_cutting_plan_search", 1
        )[0]
        self.assertIn("discard(state.preview_id)", acknowledge)
        context = (
            ROOT / "public" / "js" / "door_cutting_order" / "core"
            / "door_cutting_order_document_context.js"
        ).read_text(encoding="utf-8")
        self.assertIn("AlmdinaPlanPreviewSession.detach", context)
        self.assertIn("AlmdinaPlanPreviewSession?.detach", context)


if __name__ == "__main__":
    unittest.main()
