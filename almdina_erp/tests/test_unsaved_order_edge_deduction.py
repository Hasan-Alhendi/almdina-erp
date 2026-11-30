"""Factory deduction policy for an order that has not been saved yet.

Cut dimensions and add-on validation must read the same flag. A missing order
name is not a reason to turn deduction on.
"""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import patch

from almdina_erp.almdina_erp.domain.cutting.liner_geometry import resolved_liner_span_mm
from almdina_erp.almdina_erp.infrastructure.frappe.orders.cut_dimension_adapter import (
    FrappeOrderCutDimensionAdapter,
)
from almdina_erp.almdina_erp.infrastructure.frappe.orders.piece_policy_adapter import (
    FrappeOrderPiecePolicyAdapter,
)
from almdina_erp.almdina_erp.services.order_defaults_service import get_order_defaults

FACTORY = (
    "almdina_erp.almdina_erp.infrastructure.frappe."
    "cutting_plan_runtime_repository.factory_default_plan_settings"
)
MANUFACTURING_PLAN = (
    "almdina_erp.almdina_erp.infrastructure.frappe."
    "cutting_plan_runtime_repository.manufacturing_plan_document"
)
PLAN_SETTINGS = (
    "almdina_erp.almdina_erp.infrastructure.frappe."
    "cutting_plan_runtime_repository.plan_settings"
)


class _Profiles:
    def __init__(self, thicknesses: dict[str, float]) -> None:
        self._thicknesses = thicknesses

    def profiles(self) -> dict[str, SimpleNamespace]:
        return {
            "PVC": SimpleNamespace(thickness_mm=6),
        }

    def effective_profiles(self, _row: object, _index: int) -> dict[str, SimpleNamespace]:
        return {
            side: SimpleNamespace(name="PVC", thickness_mm=thickness, rate_usd_per_meter=0)
            for side, thickness in self._thicknesses.items()
        }


def _door(**updates: object) -> SimpleNamespace:
    values = {
        "name": "PIECE-1",
        "piece_type": "Regular",
        "width_cm": 50,
        "length_cm": 80,
        "qty": 1,
        "edge_long_right": 1,
        "edge_long_left": 1,
        "edge_width_top": 1,
        "edge_width_bottom": 1,
        "edge_long_right_type_override": "",
        "edge_long_left_type_override": "",
        "edge_width_top_type_override": "",
        "edge_width_bottom_type_override": "",
        "extra_liner": 1,
        "liner_reference_side": "edge_width_top",
        "liner_offset_cm": 2,
        "liner_width_cm": 1,
        "liner_start_cm": 0,
        "liner_length_cm": 0,
        "extra_back_groove": 0,
        "back_groove_reference_side": "",
        "back_groove_offset_cm": 0,
        "back_groove_width_cm": 0,
        "back_groove_start_cm": 0,
        "back_groove_length_cm": 0,
        "extra_recessed_handle_cutout": 0,
        "recessed_handle_reference_side": "",
        "recessed_handle_offset_cm": 0,
        "recessed_handle_width_cm": 0,
        "recessed_handle_start_cm": 0,
        "recessed_handle_length_cm": 0,
        "edge_break": 0,
        "clipped_corner_position": "Top Right",
        "clipped_corner_width_cm": 10,
        "clipped_corner_length_cm": 12,
    }
    values.update(updates)
    return SimpleNamespace(**values)


def _document(row: SimpleNamespace, *, name: str = "", is_new: bool = True) -> SimpleNamespace:
    return SimpleNamespace(
        name=name,
        default_edge_type="PVC",
        pieces=[row],
        is_new=lambda: is_new,
    )


def _pair(document: SimpleNamespace, thicknesses: dict[str, float] | None = None):
    profiles = _Profiles(thicknesses or {
        "long_right": 6,
        "long_left": 6,
        "width_top": 6,
        "width_bottom": 6,
    })
    return (
        FrappeOrderCutDimensionAdapter(document, profiles),
        FrappeOrderPiecePolicyAdapter(document, SimpleNamespace(old_piece_map=lambda: {}), profiles),
    )


def test_unsaved_order_cut_size_and_addons_follow_factory_default_off() -> None:
    row = _door()
    document = _document(row)
    with patch(FACTORY, return_value=SimpleNamespace(deduct_edge_thickness=False)):
        cuts, addons = _pair(document)
        assert cuts._resolved_deduct_edge_thickness() is False
        assert addons._deduct_edge_thickness() is False
        cuts.calculate_rows()
        assert row.cut_width_cm == 50
        assert row.cut_length_cm == 80
        addons.validate_machining_rows()
        assert row.liner_length_cm == 0
        shaped = _door(piece_type="L-Shaped Corner")
        shaped_document = _document(shaped)
        shaped_cuts, shaped_addons = _pair(shaped_document)
        shaped_cuts.calculate_rows()
        assert shaped.cut_width_cm == 50
        assert shaped.cut_length_cm == 80
        assert shaped_addons._liner_notch_cm(shaped) == (10, 12)


def test_unsaved_order_cut_size_and_addons_follow_factory_default_on() -> None:
    row = _door(liner_length_cm=50)
    document = _document(row)
    with patch(FACTORY, return_value=SimpleNamespace(deduct_edge_thickness=True)):
        cuts, addons = _pair(document)
        assert cuts._resolved_deduct_edge_thickness() is True
        assert addons._deduct_edge_thickness() is True
        cuts.calculate_rows()
        assert row.cut_width_cm == 48.8
        assert row.cut_length_cm == 78.8
        piece = addons._host_liner_piece(row)
        assert piece.width_cm == 48.8
        assert piece.length_cm == 78.8
        _start, _length, error = resolved_liner_span_mm(piece, "edge_width_top", 0, 50)
        assert error == "liner_span_exceeds_edge"
        _edge_start, edge_mm, _edge_error = resolved_liner_span_mm(piece, "edge_width_top", 0, None)
        assert edge_mm / 10 == 48.8
        _start, _length, long_error = resolved_liner_span_mm(piece, "edge_long_right", 0, 80)
        assert long_error == "liner_span_exceeds_edge"
        shaped = _door(piece_type="L-Shaped Corner", edge_break=0)
        shaped_document = _document(shaped)
        shaped_cuts, shaped_addons = _pair(shaped_document)
        shaped_cuts.calculate_rows()
        assert shaped.cut_width_cm == 48.8
        assert shaped.cut_length_cm == 78.8
        notch_width, notch_length = shaped_addons._liner_notch_cm(shaped)
        assert notch_width == 9.4
        assert notch_length == 11.4


def test_explicit_factory_zero_stays_off_for_a_named_but_unsaved_order() -> None:
    row = _door()
    document = _document(row, name="ORD-NEW", is_new=True)
    with (
        patch(FACTORY, return_value=SimpleNamespace(deduct_edge_thickness=False)) as factory,
        patch(MANUFACTURING_PLAN, side_effect=AssertionError("a new order has no plan")) as plan,
    ):
        cuts, addons = _pair(document)
        assert cuts._resolved_deduct_edge_thickness() is False
        assert addons._deduct_edge_thickness() is False
        cuts.calculate_rows()
        assert row.cut_width_cm == 50
        assert row.cut_length_cm == 80
        assert factory.called
        plan.assert_not_called()


def test_saved_plan_policy_is_kept_when_the_factory_default_changes() -> None:
    row = _door()
    document = _document(row, name="ORD-SAVED", is_new=False)
    with (
        patch(FACTORY, return_value=SimpleNamespace(deduct_edge_thickness=False)) as factory,
        patch(MANUFACTURING_PLAN, return_value=SimpleNamespace(name="PLAN-1")),
        patch(PLAN_SETTINGS, return_value=SimpleNamespace(deduct_edge_thickness=True)),
    ):
        cuts, addons = _pair(document)
        assert cuts._resolved_deduct_edge_thickness() is True
        assert addons._deduct_edge_thickness() is True
        cuts.calculate_rows()
        assert row.cut_width_cm == 48.8
        assert row.cut_length_cm == 78.8
        factory.assert_not_called()


def test_order_defaults_publish_the_same_factory_flag() -> None:
    settings = SimpleNamespace(
        default_kerf_mm=4,
        default_trim_margin_mm=5,
        default_packing_mode="Auto Pro",
        default_cutting_machine_type="Auto",
        default_optimization_time_limit_sec=10,
        default_deduct_edge_thickness=0,
    )
    def publish(flag: bool) -> int:
        with (
            patch("almdina_erp.almdina_erp.services.order_defaults_service._", lambda text: text),
            patch(
                "almdina_erp.almdina_erp.services.order_defaults_service.require_any_doctype_capability"
            ),
            patch(
                "almdina_erp.almdina_erp.services.order_defaults_service.doctype_has_capability",
                return_value=False,
            ),
            patch(
                "almdina_erp.almdina_erp.services.order_defaults_service.frappe.get_single",
                return_value=settings,
            ),
            patch(FACTORY, return_value=SimpleNamespace(deduct_edge_thickness=flag)),
        ):
            return get_order_defaults()["deduct_edge_thickness"]

    assert publish(False) == 0
    assert publish(True) == 1
