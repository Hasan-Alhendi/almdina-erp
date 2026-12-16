"""Uploaded DXF approval must match the tool diameters used at validation.

Add-on diameters stay out of the packing fingerprint. They are compared with
the cutting diameter against the diameters stored on the uploaded draft.
"""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import patch

import pytest

from almdina_erp.almdina_erp.domain.cutting.plan_freshness import (
    decide_uploaded_manufacturing_tool_mismatch,
)
from almdina_erp.almdina_erp.domain.cutting.plan_lifecycle import APPROVED, DRAFT, UPLOADED_DXF
from almdina_erp.almdina_erp.domain.cutting.dxf_issue import issue
from almdina_erp.almdina_erp.domain.cutting.tool_diameters import (
    MANUFACTURING_SETTING_TOLERANCE_MM,
    compare_manufacturing_tool_diameters,
)
from almdina_erp.almdina_erp.presentation.cutting.dxf_error_presenter import present_issue
from almdina_erp.almdina_erp.services import (
    cutting_plan_command_service as command_service,
    cutting_plan_invalidation_service as invalidation,
)
from almdina_erp.almdina_erp.services.cutting_plan_command_service import (
    _assert_manufacturing_tool_compatibility,
    _assert_plan_ready_for_approval,
)

MATCHING = {
    "kerf_mm": 5,
    "liner_tool_diameter_mm": 10,
    "handle_recess_tool_diameter_mm": 5,
    "rear_groove_tool_diameter_mm": 4,
}


def _plan(**overrides):
    values = dict(
        name="UPLOADED-DRAFT",
        status=DRAFT,
        source_type=UPLOADED_DXF,
        validation_status="Valid",
        snapshot_json='{"sheets":[{"sheet_no":1}]}',
        plan_needs_recalculation=0,
        cost_snapshot_version=command_service.COST_SNAPSHOT_VERSION,
        input_fingerprint="same",
        trim_margin_mm=5,
        dxf_file="/private/files/ok.dxf",
        dxf_status="Validated",
        saw_center_status="Absent",
        **MATCHING,
    )
    values.update(overrides)
    return SimpleNamespace(**values)


def _diameters(**overrides):
    values = dict(MATCHING)
    values.update(overrides)
    return values


def test_setting_tolerance_is_not_the_geometry_allowance():
    assert MANUFACTURING_SETTING_TOLERANCE_MM < 0.25
    assert compare_manufacturing_tool_diameters(
        _diameters(),
        _diameters(liner_tool_diameter_mm=10 + MANUFACTURING_SETTING_TOLERANCE_MM / 2),
    ) == ()
    changed = compare_manufacturing_tool_diameters(
        _diameters(liner_tool_diameter_mm=10),
        _diameters(liner_tool_diameter_mm=8),
    )
    assert [item.kind for item in changed] == ["liner"]
    assert changed[0].difference_mm == 2


@pytest.mark.parametrize(
    ("field", "kind"),
    [
        ("kerf_mm", "kerf"),
        ("liner_tool_diameter_mm", "liner"),
        ("handle_recess_tool_diameter_mm", "recessed_handle_cutout"),
        ("rear_groove_tool_diameter_mm", "back_groove"),
    ],
)
def test_each_manufacturing_tool_is_compared(field, kind):
    mismatches = compare_manufacturing_tool_diameters(
        _diameters(),
        _diameters(**{field: MATCHING[field] + 2}),
    )
    assert [item.kind for item in mismatches] == [kind]
    assert mismatches[0].validated_mm == MATCHING[field]
    assert mismatches[0].current_mm == MATCHING[field] + 2


def test_several_tool_changes_are_reported_together():
    mismatches = compare_manufacturing_tool_diameters(
        _diameters(),
        _diameters(liner_tool_diameter_mm=8, rear_groove_tool_diameter_mm=8),
    )
    assert [item.kind for item in mismatches] == ["liner", "back_groove"]


def test_blank_layer_inherits_kerf_and_matches_another_blank_layer():
    validated = {"kerf_mm": 5, "liner_tool_diameter_mm": 0}
    current = {"kerf_mm": 5}
    assert compare_manufacturing_tool_diameters(validated, current) == ()


def test_blank_historical_layer_does_not_match_an_explicit_new_diameter():
    mismatches = compare_manufacturing_tool_diameters(
        {"kerf_mm": 5, "liner_tool_diameter_mm": 0},
        {"kerf_mm": 5, "liner_tool_diameter_mm": 8},
    )
    assert mismatches[0].kind == "liner"
    assert mismatches[0].validated_mm == 5
    assert mismatches[0].current_mm == 8


def test_missing_cutting_diameter_cannot_be_treated_as_compatible():
    mismatches = compare_manufacturing_tool_diameters({"kerf_mm": 0}, {"kerf_mm": 5})
    assert mismatches[0].kind == "kerf"
    assert mismatches[0].validated_mm is None
    assert mismatches[0].current_mm == 5


def test_approved_revision_is_not_rewritten_when_tools_change():
    decision = decide_uploaded_manufacturing_tool_mismatch(
        source_type=UPLOADED_DXF,
        status=APPROVED,
        mismatches=compare_manufacturing_tool_diameters(
            _diameters(liner_tool_diameter_mm=10),
            _diameters(liner_tool_diameter_mm=8),
        ),
    )
    assert decision.should_invalidate is False
    assert decision.reason == "immutable_revision"


def _sync(order, row, current, *, fingerprint="same", expected="same"):
    writes = []
    clears = []
    plan = SimpleNamespace(
        name=row["name"],
        source_type=UPLOADED_DXF,
        input_fingerprint=row["input_fingerprint"],
        **{key: row[key] for key in MATCHING if key in row},
    )
    with (
        patch.object(invalidation.frappe, "get_all", return_value=[row], create=True),
        patch.object(
            invalidation,
            "manufacturing_plan_settings",
            return_value=SimpleNamespace(preferred_trim_mm=row["trim_margin_mm"]),
        ),
        patch.object(invalidation, "manufacturing_tool_diameters", return_value=current),
        patch.object(invalidation.frappe, "get_doc", return_value=plan, create=True),
        patch.object(invalidation, "_expected_fingerprint", return_value=expected),
        patch.object(
            invalidation,
            "_mark_plan_needs_recalculation",
            side_effect=lambda name: writes.append(name),
        ),
        patch.object(
            invalidation,
            "_set_plan_needs_recalculation",
            side_effect=lambda name, value: clears.append((name, value)),
        ),
    ):
        marked = invalidation.sync_uploaded_draft_manufacturing_trim(order)
    return marked, writes, clears, fingerprint


def _row(**overrides):
    values = dict(
        name="UPLOADED-DRAFT",
        status=DRAFT,
        source_type=UPLOADED_DXF,
        trim_margin_mm=5,
        input_fingerprint="same",
        plan_needs_recalculation=0,
        **MATCHING,
    )
    values.update(overrides)
    return values


def test_sync_marks_a_draft_when_only_the_liner_changes_and_does_not_touch_diameters():
    order = SimpleNamespace(name="26-00370", is_new=lambda: False)
    row = _row()
    marked, writes, clears, _fingerprint = _sync(
        order,
        row,
        _diameters(liner_tool_diameter_mm=8),
    )
    assert marked == "UPLOADED-DRAFT"
    assert writes == ["UPLOADED-DRAFT"]
    assert clears == []
    assert row["liner_tool_diameter_mm"] == 10


def test_sync_does_not_mark_when_the_same_effective_diameter_is_saved():
    order = SimpleNamespace(name="26-00370", is_new=lambda: False)
    marked, writes, _clears, _fingerprint = _sync(order, _row(), _diameters())
    assert marked is None
    assert writes == []


def test_restoring_tools_clears_only_when_trim_and_fingerprint_are_also_fresh():
    order = SimpleNamespace(name="26-00370", is_new=lambda: False)
    marked, _writes, clears, _fingerprint = _sync(
        order,
        _row(plan_needs_recalculation=1),
        _diameters(),
    )
    assert marked is None
    assert clears == [("UPLOADED-DRAFT", 0)]


def test_restored_trim_does_not_clear_a_tool_mismatch():
    order = SimpleNamespace(name="26-00370", is_new=lambda: False)
    marked, writes, clears, _fingerprint = _sync(
        order,
        _row(plan_needs_recalculation=1),
        _diameters(liner_tool_diameter_mm=8),
    )
    assert marked == "UPLOADED-DRAFT"
    assert writes == []
    assert clears == []


def test_restored_tools_do_not_clear_a_trim_mismatch():
    order = SimpleNamespace(name="26-00370", is_new=lambda: False)
    with (
        patch.object(invalidation.frappe, "get_all", return_value=[_row(
            plan_needs_recalculation=1,
        )], create=True),
        patch.object(
            invalidation,
            "manufacturing_plan_settings",
            return_value=SimpleNamespace(preferred_trim_mm=0),
        ),
        patch.object(invalidation, "manufacturing_tool_diameters", return_value=_diameters()),
        patch.object(invalidation, "_mark_plan_needs_recalculation") as mark,
        patch.object(invalidation, "_set_plan_needs_recalculation") as clear,
    ):
        marked = invalidation.sync_uploaded_draft_manufacturing_trim(order)
    assert marked == "UPLOADED-DRAFT"
    mark.assert_not_called()
    clear.assert_not_called()


def test_restored_settings_do_not_clear_an_unrelated_fingerprint_mismatch():
    order = SimpleNamespace(name="26-00370", is_new=lambda: False)
    marked, _writes, clears, _fingerprint = _sync(
        order,
        _row(plan_needs_recalculation=1),
        _diameters(),
        expected="changed-order",
    )
    assert marked is None
    assert clears == []


def _bound_approval():
    def _throw(message, *_args, **_kwargs):
        raise command_service.frappe.ValidationError(str(message))

    command_service.frappe.local.response = {}
    return patch.object(command_service.frappe, "throw", _throw)


def test_approval_rejects_each_direction_of_liner_change():
    order = SimpleNamespace(name="26-00370")
    for current in (8, 10):
        validated = 10 if current == 8 else 8
        plan = _plan(liner_tool_diameter_mm=validated)
        throw_patch = _bound_approval()
        with (
            throw_patch,
            patch.object(command_service, "manufacturing_tool_diameters", return_value=_diameters(
                liner_tool_diameter_mm=current,
            )),
        ):
            with pytest.raises(command_service.frappe.ValidationError) as caught:
                _assert_manufacturing_tool_compatibility(order, plan)
            code = command_service.frappe.local.response["almdina_error"]["issues"][0]["code"]
        assert plan.status == DRAFT
        assert plan.liner_tool_diameter_mm == validated
        assert "10" in str(caught.value)
        assert "8" in str(caught.value)
        assert code == "MANUFACTURING_TOOL_DIAMETERS_MISMATCH"


def test_approval_reports_every_changed_tool_and_not_piece_dimensions():
    order = SimpleNamespace(name="26-00370")
    plan = _plan()
    throw_patch = _bound_approval()
    with (
        throw_patch,
        patch.object(command_service, "manufacturing_plan_settings", return_value=SimpleNamespace(
            preferred_trim_mm=5,
        )),
        patch.object(command_service, "manufacturing_tool_diameters", return_value=_diameters(
            liner_tool_diameter_mm=8,
            rear_groove_tool_diameter_mm=8,
        )),
    ):
        with pytest.raises(command_service.frappe.ValidationError) as caught:
            _assert_plan_ready_for_approval(order, plan)
    text = str(caught.value)
    assert "PERSISTED_CUT_SPECS" not in text
    assert "PIECE_IDENTITY_MISSING" not in text
    assert "UNEXPECTED_ERROR" not in text
    response = command_service.frappe.local.response["almdina_error"]
    found = response["issues"][0]
    assert found["code"] == "MANUFACTURING_TOOL_DIAMETERS_MISMATCH"
    assert "10" in found["problem"] and "8" in found["problem"]
    assert "4" in found["problem"]
    card = present_issue(issue(
        "MANUFACTURING_TOOL_DIAMETERS_MISMATCH",
        "WORKFLOW",
        params={
            "order_name": "26-00370",
            "cutting_plan": "UPLOADED-DRAFT",
            "mismatches": [
                {
                    "kind": "liner",
                    "tool_label": "liner tool",
                    "validated_mm": 10,
                    "current_mm": 8,
                    "difference_mm": 2,
                },
                {
                    "kind": "back_groove",
                    "tool_label": "rear groove tool",
                    "validated_mm": 4,
                    "current_mm": 8,
                    "difference_mm": 4,
                },
            ],
        },
    ))
    assert "10" in card.problem and "8" in card.problem
    assert "4" in card.problem
    assert card.action


def test_stale_flag_does_not_hide_the_tool_mismatch():
    order = SimpleNamespace(name="26-00370")
    plan = _plan(plan_needs_recalculation=1)
    throw_patch = _bound_approval()
    with (
        throw_patch,
        patch.object(command_service, "manufacturing_plan_settings", return_value=SimpleNamespace(
            preferred_trim_mm=5,
        )),
        patch.object(command_service, "manufacturing_tool_diameters", return_value=_diameters(
            liner_tool_diameter_mm=8,
        )),
    ):
        with pytest.raises(command_service.frappe.ValidationError):
            _assert_plan_ready_for_approval(order, plan)
        code = command_service.frappe.local.response["almdina_error"]["issues"][0]["code"]
    assert code == "MANUFACTURING_TOOL_DIAMETERS_MISMATCH"
    assert plan.plan_needs_recalculation == 1
    assert plan.liner_tool_diameter_mm == 10


def test_matching_tools_do_not_block_the_tool_gate():
    order = SimpleNamespace(name="26-00370")
    plan = _plan()
    with (
        patch.object(command_service, "manufacturing_plan_settings", return_value=SimpleNamespace(
            preferred_trim_mm=5,
        )),
        patch.object(command_service, "manufacturing_tool_diameters", return_value=_diameters()),
        patch.object(command_service, "freshness_expected_fingerprint", return_value="same"),
        patch.object(command_service, "_assert_addon_cutter_approval"),
        patch.object(command_service, "_assert_system_plan_special_outline_approval"),
    ):
        _assert_plan_ready_for_approval(order, plan)


def test_direct_approval_does_not_save_when_the_tool_gate_rejects():
    order = SimpleNamespace(name="26-00370", ensure_special_shapes_documented=lambda: None)
    plan = _plan()
    saved = []

    class Repository:
        def __init__(self, _capability):
            pass

        def get_document(self, _name):
            return plan

        def save_document(self, *_args, **_kwargs):
            saved.append(True)

        def approved_documents(self, *_args, **_kwargs):
            return []

    command_service.frappe.local.db = SimpleNamespace(exists=lambda *_args, **_kwargs: True)
    throw_patch = _bound_approval()
    with (
        throw_patch,
        patch.object(command_service, "require_cutting_plan_capability"),
        patch.object(command_service, "FrappeCuttingPlanCommandRepository", Repository),
        patch.object(command_service, "manufacturing_plan_settings", return_value=SimpleNamespace(
            preferred_trim_mm=5,
        )),
        patch.object(command_service, "manufacturing_tool_diameters", return_value=_diameters(
            liner_tool_diameter_mm=8,
        )),
    ):
        with pytest.raises(Exception):
            command_service.approve_order_plan(order, "Custom", plan_name="UPLOADED-DRAFT")
    assert saved == []
    assert plan.status == DRAFT


def test_addon_diameter_is_not_part_of_the_packing_fingerprint_payload():
    source = (
        __import__("pathlib").Path(command_service.__file__).resolve().parents[1]
        / "infrastructure" / "frappe" / "cutting_plan_workspace.py"
    ).read_text(encoding="utf-8")
    payload = source.split("def _plan_settings_payload", 1)[1].split("def _geometry_piece_rows", 1)[0]
    assert "kerf_mm" in payload
    assert "liner_tool_diameter_mm" not in payload
    assert "handle_recess_tool_diameter_mm" not in payload
    assert "rear_groove_tool_diameter_mm" not in payload


def test_frontend_warning_and_approval_block_share_the_tool_mismatch():
    root = __import__("pathlib").Path(__file__).resolve().parents[1]
    tabs = (
        root / "public" / "js" / "door_cutting_order" / "cutting_plan"
        / "door_cutting_order_plan_tabs_ux.js"
    ).read_text(encoding="utf-8")
    actions = (
        root / "public" / "js" / "door_cutting_order" / "cutting_plan"
        / "door_cutting_order_plan_context_actions_ux.js"
    ).read_text(encoding="utf-8")
    catalog = (root / "translations" / "ar.csv").read_text(encoding="utf-8")
    assert "tool_mismatches" in tabs
    assert "machining tool settings changed after the DXF was validated" in tabs
    assert "tool_mismatches" in actions
    assert "تعذر اعتماد خطة القص بسبب تغيير إعدادات ريش التشغيل بعد التحقق من ملف DXF." in catalog
    assert "ريشة اللاينر" in catalog
