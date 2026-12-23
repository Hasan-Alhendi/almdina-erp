"""Phase 4 / step 4: Cost-tab final-price approval UI wiring contracts."""

from __future__ import annotations

import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public" / "js" / "door_cutting_order"
COSTING = PUBLIC / "costing"
CORE = PUBLIC / "core"
TRANSLATIONS = ROOT / "translations" / "ar.csv"
APPROVAL_CSS = ROOT / "public" / "css" / "door_cutting_order_final_price_approval.css"
ASSETS = ROOT / "frontend_assets.py"


def _read(path: Path) -> str:
    return path.read_text(encoding="utf-8")


class TestFinalPriceApprovalPhase4(unittest.TestCase):
    def test_cost_lazy_bundle_registers_approval_ux_after_edit_session(self) -> None:
        registry = _read(CORE / "door_cutting_order_workspace_asset_registry.js")
        edit_idx = registry.index("door_cutting_order_cost_edit_session_ux.js")
        approval_idx = registry.index("door_cutting_order_final_price_approval_ux.js")
        self.assertGreater(approval_idx, edit_idx)
        self.assertIn("AlmdinaFinalPriceApprovalUX", registry)

    def test_cost_workspace_api_exposes_approve_and_cancel(self) -> None:
        api = _read(COSTING / "door_cutting_order_cost_workspace_api.js")
        self.assertIn(
            "almdina_erp.almdina_erp.services.final_price_approval_service.approve_order_final_price",
            api,
        )
        self.assertIn(
            "almdina_erp.almdina_erp.services.final_price_approval_service.cancel_order_final_price_approval",
            api,
        )
        self.assertIn("approveFinalPrice", api)
        self.assertIn("cancelFinalPriceApproval", api)
        self.assertIn("expected_price_basis_token", api)
        self.assertIn("approval_note", api)
        self.assertIn("expected_current_price_approval", api)

    def test_presenter_keeps_total_card_and_approval_slot(self) -> None:
        presenter = _read(COSTING / "door_cutting_order_cost_presenter.js")
        self.assertIn("dco-invoice-total-card", presenter)
        self.assertIn("dco-invoice-total-figure", presenter)
        self.assertIn("dco-invoice-total-amount", presenter)
        self.assertIn("data-price-approval-panel", presenter)
        self.assertIn("dco-price-approval-slot", presenter)
        self.assertIn("data-price-status-host", presenter)
        figure_block = presenter.split("dco-invoice-total-figure", 1)[1]
        self.assertLess(
            figure_block.index("dco-invoice-total-amount"),
            figure_block.index("data-price-approval-panel"),
        )

    def test_adapter_reconciles_final_price_approval_after_total_card(self) -> None:
        adapter = _read(COSTING / "door_cutting_order_cost_workspace_presenter_adapter.js")
        total_idx = adapter.index("reconcileInvoiceTotalCard(frm)")
        approval_idx = adapter.index("reconcileFinalPriceApproval(frm)")
        self.assertGreater(approval_idx, total_idx)
        self.assertIn("AlmdinaFinalPriceApprovalUX", adapter)

    def test_edit_session_consumes_server_can_edit_cost_settings(self) -> None:
        edit = _read(COSTING / "door_cutting_order_cost_edit_session_ux.js")
        self.assertIn("can_edit_cost_settings", edit)
        self.assertNotIn(
            "Cost settings are locked because the final price is approved.",
            edit,
        )
        self.assertIn('can(frm, "edit_cost_settings")', edit)
        self.assertNotIn("can_approve_final_price", edit)

    def test_approval_ux_wires_dialogs_note_and_cancel(self) -> None:
        ux = _read(COSTING / "door_cutting_order_final_price_approval_ux.js")
        for needle in (
            "can_approve_final_price",
            "can_cancel_final_price_approval",
            "final_price_approval_blocker",
            "final_price_cancellation_blocker",
            "price_basis_token",
            "approve_final_price",
            "cancel_final_price_approval",
            "approval_note",
            "frappe.ui.Dialog",
            "Confirm approval",
            "Cancel final price approval",
            "data-cancel-final-price",
            "data-expand-approval-note",
            "AlmdinaDcoEditSessionCoordinator",
            "alm-btn-primary",
            "alm-btn-secondary",
            "NOTE_MAX",
        ):
            self.assertIn(needle, ux)
        self.assertNotIn("frm.reload_doc", ux)
        self.assertNotIn(
            "Cost settings are locked because the final price is approved.",
            ux,
        )
        self.assertNotIn("${esc(token)", ux)
        self.assertIn("dco-final-price-approve-dialog", ux)
        css = _read(APPROVAL_CSS)
        self.assertIn("var(--alm-primary", css)
        self.assertIn(".dco-final-price-approve-dialog", css)
        self.assertNotIn('createElement("style")', ux)
        self.assertIn(
            "/assets/almdina_erp/css/door_cutting_order_final_price_approval.css?v=4",
            _read(ASSETS),
        )

    def test_arabic_translation_keys_for_cost_tab_ui(self) -> None:
        ar = _read(TRANSLATIONS)
        for key in (
            "Price approval status",
            "Approve final price",
            "Approved",
            "Unapproved",
            "Approval note",
            "Optional",
            "Confirm approval",
            "Cancel final price approval",
            "Go back",
            "Show more",
            "The price approval for this order has been cancelled",
            "Final price approval cancelled",
            "Save or cancel unsaved changes before approving the final price.",
            "Save or cancel unsaved changes before cancelling the final price approval.",
            "The price basis changed. Review the total, then approve again.",
            "Do you want to cancel the final price approval for this order? Order details and prices will stay the same.",
            "Add a note linked to this price approval…",
        ):
            self.assertTrue(
                f"{key}," in ar or f'"{key}",' in ar,
                msg=f"missing Arabic translation for: {key}",
            )


if __name__ == "__main__":
    unittest.main()
