from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import Mock

from almdina_erp.tests.frappe_test_stub import install_if_unavailable

install_if_unavailable()

from almdina_erp.almdina_erp.domain.cutting.plan_settings import normalize_plan_settings
from almdina_erp.almdina_erp.application.cutting.plan_preview_session import (
    optimizer_settings_fingerprint,
)
from almdina_erp.almdina_erp.domain.cutting.addon_cutter_rules import assess_piece_addons
from almdina_erp.almdina_erp.domain.cutting.tool_diameters import diameters_for_record
from almdina_erp.almdina_erp.domain.security.authorization import Capability
from almdina_erp.almdina_erp.services import cutting_plan_preview_service as service
from almdina_erp.almdina_erp.services import cutting_plan_command_service as commands


def _preview_settings(kerf_mm=3):
    return normalize_plan_settings(
        optimization_mode="smart",
        machine_type="CNC Router",
        optimization_time_limit_sec=5,
        kerf_mm=kerf_mm,
        preferred_trim_mm=0,
        deduct_edge_thickness=True,
    )


def test_first_detached_preview_uses_the_canonical_factory_tool_diameters(monkeypatch):
    monkeypatch.setattr(
        service.FrappeCuttingPlanCommandRepository,
        "latest_document",
        lambda *_args, **_kwargs: None,
    )
    monkeypatch.setattr(
        service.FrappeCuttingPlanCommandRepository,
        "_latest_plan_row",
        lambda *_args, **_kwargs: None,
    )
    monkeypatch.setattr(service, "seed_plan_settings", lambda _name: _preview_settings(kerf_mm=4))
    monkeypatch.setattr(service.frappe, "new_doc", lambda _doctype: SimpleNamespace(), raising=False)
    monkeypatch.setattr(service.frappe.db, "exists", lambda *_args, **_kwargs: False, raising=False)
    monkeypatch.setattr(
        service.frappe,
        "get_cached_doc",
        lambda _doctype: SimpleNamespace(
            default_liner_tool_diameter_mm=6,
            default_handle_recess_tool_diameter_mm=None,
            default_rear_groove_tool_diameter_mm=5,
        ),
        raising=False,
    )

    plan = service._system_draft(SimpleNamespace(name="DCO-FIRST"), "recalculate_plan")

    assert plan.based_on_plan is None
    assert plan.liner_tool_diameter_mm == 6
    assert plan.handle_recess_tool_diameter_mm == 4
    assert plan.rear_groove_tool_diameter_mm == 5


def test_detached_preview_inherits_the_same_approved_lineage_as_the_saved_draft(monkeypatch):
    approved = SimpleNamespace(
        name="CP-APPROVED",
        kerf_mm=7,
        liner_tool_diameter_mm=2,
        handle_recess_tool_diameter_mm=None,
        rear_groove_tool_diameter_mm=3,
    )
    monkeypatch.setattr(
        service.FrappeCuttingPlanCommandRepository,
        "latest_document",
        lambda *_args, **_kwargs: None,
    )

    def latest_row(_repo, _order_name, **filters):
        if filters.get("status") == "Approved":
            return {"name": approved.name, "revision": 8}
        return {"name": "CP-LATEST", "revision": 9}

    monkeypatch.setattr(
        service.FrappeCuttingPlanCommandRepository,
        "_latest_plan_row",
        latest_row,
    )
    monkeypatch.setattr(service, "seed_plan_settings", lambda _name: _preview_settings(kerf_mm=4))
    monkeypatch.setattr(service.frappe, "new_doc", lambda _doctype: SimpleNamespace(), raising=False)
    monkeypatch.setattr(service.frappe.db, "exists", lambda *_args, **_kwargs: True, raising=False)
    monkeypatch.setattr(service.frappe, "get_doc", lambda *_args, **_kwargs: approved, raising=False)
    monkeypatch.setattr(
        service.frappe,
        "get_cached_doc",
        lambda *_args, **_kwargs: (_ for _ in ()).throw(
            AssertionError("factory defaults replaced approved lineage")
        ),
        raising=False,
    )

    plan = service._system_draft(SimpleNamespace(name="DCO-LINEAGE"), "recalculate_plan")

    assert plan.based_on_plan == approved.name
    assert plan.revision == 9
    assert plan.liner_tool_diameter_mm == 2
    assert plan.handle_recess_tool_diameter_mm == 7
    assert plan.rear_groove_tool_diameter_mm == 3


def _full_preview_values(**overrides):
    return {
        "packing_mode": "smart",
        "cutting_machine_type": "CNC Router",
        "kerf_mm": 3,
        "trim_margin_mm": 5,
        "optimization_time_limit_sec": 10,
        "deduct_edge_thickness": 1,
        "liner_tool_diameter_mm": 3,
        "handle_recess_tool_diameter_mm": 6,
        "rear_groove_tool_diameter_mm": 5,
    } | overrides


def test_preview_normalization_applies_all_diameters_before_manufacturing_validation(monkeypatch):
    monkeypatch.setattr(
        service.frappe,
        "get_meta",
        lambda _doctype: SimpleNamespace(get_field=lambda _name: SimpleNamespace()),
        raising=False,
    )
    settings = service._normalized_settings(
        _full_preview_values(rear_groove_tool_diameter_mm=4),
    )
    plan = SimpleNamespace()
    service._apply_settings(plan, settings)

    assert plan.liner_tool_diameter_mm == 3
    assert plan.handle_recess_tool_diameter_mm == 6
    assert plan.rear_groove_tool_diameter_mm == 4
    piece = {
        "piece_type": "Regular",
        "extra_back_groove": 1,
        "back_groove_reference_side": "edge_long_left",
        "back_groove_offset_cm": 2,
        "back_groove_width_cm": 0.4,
        "back_groove_start_cm": 0,
        "back_groove_length_cm": 10,
    }
    assert assess_piece_addons(piece, diameters_for_record(plan)) == []


def test_preview_settings_fingerprint_binds_each_tool_diameter_without_changing_old_tokens():
    legacy = _full_preview_values()
    for fieldname in (
        "liner_tool_diameter_mm",
        "handle_recess_tool_diameter_mm",
        "rear_groove_tool_diameter_mm",
    ):
        legacy.pop(fieldname)
    legacy_hash = optimizer_settings_fingerprint(legacy)
    assert legacy_hash == optimizer_settings_fingerprint(dict(legacy))

    trusted = _full_preview_values()
    baseline = optimizer_settings_fingerprint(trusted)
    for fieldname in (
        "liner_tool_diameter_mm",
        "handle_recess_tool_diameter_mm",
        "rear_groove_tool_diameter_mm",
    ):
        assert optimizer_settings_fingerprint(trusted | {fieldname: trusted[fieldname] + 1}) != baseline


def test_preview_api_requires_settings_capability_for_tool_diameter_changes(monkeypatch):
    source = SimpleNamespace(
        optimization_mode="smart",
        machine_type="CNC Router",
        kerf_mm=3,
        trim_margin_mm=5,
        optimization_time_limit_sec=10,
        deduct_edge_thickness=1,
        liner_tool_diameter_mm=3,
        handle_recess_tool_diameter_mm=6,
        rear_groove_tool_diameter_mm=5,
    )
    required = []
    monkeypatch.setattr(
        service,
        "require_cutting_plan_capability",
        lambda _order, capability, **_kwargs: required.append(capability),
    )

    service._settings_authority(
        SimpleNamespace(name="DCO-SECURITY"),
        source,
        _full_preview_values(rear_groove_tool_diameter_mm=4),
    )

    assert required == [Capability.EDIT_OPTIMIZER_SETTINGS]


def test_exact_commit_rejects_client_diameter_drift_and_legacy_sessions(monkeypatch):
    monkeypatch.setattr(
        service.frappe,
        "get_meta",
        lambda _doctype: SimpleNamespace(get_field=lambda _name: SimpleNamespace()),
        raising=False,
    )
    session = SimpleNamespace(version=3, settings=_full_preview_values())
    trusted = service._trusted_committed_tool_diameters(
        session,
        rear_groove_tool_diameter_mm=5,
    )
    assert trusted["rear_groove_tool_diameter_mm"] == 5

    try:
        service._trusted_committed_tool_diameters(
            session,
            rear_groove_tool_diameter_mm=4,
        )
    except ValueError as exc:
        assert "changed after this preview" in str(exc)
    else:
        raise AssertionError("client diameter drift was accepted")

    try:
        service._trusted_committed_tool_diameters(
            SimpleNamespace(version=2, settings={}),
        )
    except ValueError as exc:
        assert "preview expired" in str(exc)
    else:
        raise AssertionError("legacy preview session was accepted")


def test_diameter_only_save_validates_before_persisting(monkeypatch):
    plan = SimpleNamespace(
        name="CP-DRAFT",
        liner_tool_diameter_mm=3,
        handle_recess_tool_diameter_mm=6,
        rear_groove_tool_diameter_mm=4,
    )
    repository = Mock()
    repository.ensure_system_draft.return_value = plan
    monkeypatch.setattr(commands, "require_cutting_plan_capability", lambda *_args, **_kwargs: None)
    monkeypatch.setattr(commands, "FrappeCuttingPlanCommandRepository", lambda *_args: repository)
    monkeypatch.setattr(
        commands,
        "_assert_addon_cutter_approval",
        Mock(side_effect=ValueError("unsafe cutter")),
    )

    try:
        commands.save_system_plan_settings(
            SimpleNamespace(name="DCO-DIAMETER"),
            {"rear_groove_tool_diameter_mm": 5},
        )
    except ValueError as exc:
        assert "unsafe cutter" in str(exc)
    else:
        raise AssertionError("unsafe diameter-only edit was accepted")

    repository.save_document.assert_not_called()
