from __future__ import annotations

from pathlib import Path

import pytest

from almdina_erp.almdina_erp.application.cnc.workspace import (
    build_operational_workspace,
    operational_board_layout,
    prepare_sheet_settings,
)
from almdina_erp.almdina_erp.domain.cnc.operations import DEFAULT_MACHINING_ORDER
from almdina_erp.almdina_erp.domain.cnc.placement import PlacementError
from almdina_erp.almdina_erp.domain.cnc.post_processor import PostProcessorError
from almdina_erp.almdina_erp.domain.cnc.operational_file import (
    OperationalFileError,
    ApprovedPlanRef,
    assert_viewed_plan_token,
    catalog_sheet,
    cut_path_precedes_internal,
    default_operation_order,
    settings_fingerprint,
)
from almdina_erp.almdina_erp.domain.security.authorization import Capability


APP_ROOT = Path(__file__).resolve().parents[1]
SERVICE = APP_ROOT / "almdina_erp" / "services" / "cnc_operational_file_service.py"
PANEL = (
    APP_ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "cnc"
    / "door_cutting_order_operational_files_ux.js"
)
NESTING = APP_ROOT / "almdina_erp" / "domain" / "cutting"


def _raw(**overrides):
    values = {
        "preset_name": "Finish T9",
        "tool_name": "Finish",
        "tool_number": "T9",
        "tool_diameter_mm": 6,
        "final_depth_mm": 18.5,
        "spindle_speed_rpm": 15000,
        "feed_rate_mm_min": 10200,
        "plunge_rate_mm_min": 1800,
        "pass_depth_mm": 7,
        "enabled": True,
    }
    values.update(overrides)
    return values


def _piece(instance_id, **extra):
    piece = {
        "piece_instance_id": instance_id,
        "label": extra.pop("label", instance_id),
        "sheet_no": 1,
        "extra_liner": 0,
        "liner_reference_side": "Left",
        "liner_offset_cm": 2,
        "liner_width_cm": 1.5,
        "liner_start_cm": 0,
        "liner_length_cm": 10,
        "extra_back_groove": 0,
        "extra_recessed_handle_cutout": 0,
    }
    piece.update(extra)
    return piece


def _plan():
    return ApprovedPlanRef("PLAN-1", 3, "System", "Approved")


def _prepare(
    pieces,
    *,
    sheet_no=1,
    existing=None,
    presets=None,
    paths=None,
    order=None,
    confirmed=False,
    plan=None,
    post_processor=None,
    toolpath_snapshots=None,
    vector_associations=None,
    cnc_machine=None,
    machine_catalog=None,
    plan_snapshot=None,
    width_stop_side=None,
    width_stop_cm=None,
    length_stop_side=None,
    length_stop_cm=None,
):
    return prepare_sheet_settings(
        order_name="DCO-1",
        approved_plan=plan or _plan(),
        plan_is_current=True,
        pieces=pieces,
        sheet_no=sheet_no,
        existing=existing,
        operation_presets=presets or {},
        path_overrides=paths or {},
        known_presets={
            "Finish": _raw(preset_name="Finish"),
            "Shallow": _raw(preset_name="Shallow", final_depth_mm=7, pass_depth_mm=2),
            "Wide": _raw(preset_name="Wide", tool_diameter_mm=8),
            "Other": _raw(preset_name="Other", tool_number="T8"),
            "Disabled": _raw(preset_name="Disabled", enabled=False),
        },
        machine_profile={"fingerprint_payload": {}},
        operation_order=order,
        cut_path_early_confirmed=confirmed,
        post_processor=post_processor,
        toolpath_snapshots=toolpath_snapshots,
        vector_associations=vector_associations,
        cnc_machine=cnc_machine,
        machine_catalog=machine_catalog,
        plan_snapshot=plan_snapshot,
        width_stop_side=width_stop_side,
        width_stop_cm=width_stop_cm,
        length_stop_side=length_stop_side,
        length_stop_cm=length_stop_cm,
    )


def test_sheet_stops_stay_on_the_sheet_and_drive_placement():
    pieces = [_piece("A")]
    catalog = [_machine(), _machine(
        name="WIDE",
        width_cm=300,
        length_cm=500,
        width_stop_side="Right Side",
        length_stop_side="Top Side",
    )]
    snapshot = _sheet_snapshot()
    implicit = _prepare(
        pieces,
        cnc_machine="IMA",
        machine_catalog=catalog,
        plan_snapshot=snapshot,
        existing={"cnc_machine": "IMA", "offset_left_cm": 3, "offset_bottom_cm": 4},
    )
    assert implicit["offset_left_cm"] == 80
    assert implicit["offset_bottom_cm"] == 160
    assert implicit["sheet_stops"] is None
    edited = _prepare(
        pieces,
        cnc_machine="IMA",
        machine_catalog=catalog,
        plan_snapshot=snapshot,
        width_stop_side="Right Side",
        width_stop_cm=10,
        length_stop_side="Top Side",
        length_stop_cm=0,
    )
    assert edited["offset_left_cm"] == 70
    assert edited["offset_bottom_cm"] == 160
    assert edited["sheet_stops"]["width_stop_cm"] == 10
    assert edited["sheet_stops"]["length_stop_cm"] == 0
    assert catalog[0]["width_stop_side"] == "Left Side"
    reopened = _prepare(
        pieces,
        cnc_machine="IMA",
        machine_catalog=catalog,
        plan_snapshot=snapshot,
        existing={"cnc_machine": "IMA", "sheet_stops": edited["sheet_stops"]},
    )
    assert reopened["offset_left_cm"] == 70
    assert reopened["sheet_stops"]["width_stop_side"] == "Right Side"
    other_sheet = _prepare(
        pieces,
        cnc_machine="IMA",
        machine_catalog=catalog,
        plan_snapshot=snapshot,
        existing={"cnc_machine": "IMA"},
    )
    assert other_sheet["offset_left_cm"] == 80
    switched = _prepare(
        pieces,
        cnc_machine="WIDE",
        machine_catalog=catalog,
        plan_snapshot=snapshot,
        existing={"cnc_machine": "IMA", "sheet_stops": edited["sheet_stops"]},
    )
    assert switched["sheet_stops"] is None
    assert switched["offset_left_cm"] == 0
    assert switched["offset_bottom_cm"] == 0
    assert implicit["settings_fingerprint"] != edited["settings_fingerprint"]
    with pytest.raises(PlacementError) as invalid:
        _prepare(
            pieces,
            cnc_machine="IMA",
            machine_catalog=catalog,
            plan_snapshot=snapshot,
            width_stop_side="Left Side",
            width_stop_cm="abc",
            length_stop_side="Bottom Side",
            length_stop_cm=0,
        )
    assert invalid.value.code == "width_stop_invalid"


def _machine(**overrides):
    row = {
        "name": "IMA",
        "machine_name": "IMA",
        "width_cm": 200,
        "length_cm": 400,
        "enabled": True,
        "work_zero_position": "Bottom Left",
        "width_stop_side": "Left Side",
        "length_stop_side": "Bottom Side",
        "left_stop_cm": 0,
        "right_stop_cm": 0,
        "bottom_stop_cm": 0,
        "top_stop_cm": 0,
        "post_processor": "ima_wh_ncstudio",
    }
    row.update(overrides)
    return row


def _sheet_snapshot():
    return {"full_board_width_cm": 120, "full_board_length_cm": 240}


def test_default_order_lists_only_operations_present_on_the_sheet():
    assert DEFAULT_MACHINING_ORDER == (
        "liner",
        "recessed_handle_cutout",
        "back_groove",
        "sheet_perimeter",
        "cut_path",
    )
    catalog = catalog_sheet(1, [_piece("piece-a", extra_liner=1, extra_recessed_handle_cutout=1)])
    assert default_operation_order(catalog.operations) == (
        "liner",
        "recessed_handle_cutout",
        "cut_path",
    )
    assert "back_groove" not in catalog.operations
    illustrative = catalog_sheet(
        1,
        [_piece("piece-b", overlays=[{"kind": "note", "layer": "TEXT", "geometry": {"holes": [[0, 0]]}}])],
    )
    assert illustrative.operations == ("cut_path",)


def test_workspace_lists_every_approved_sheet_and_factory_defaults():
    pieces = [
        _piece("piece-a", sheet_no=1, extra_liner=1),
        _piece("piece-b", sheet_no=2),
    ]
    workspace = build_operational_workspace(
        order_name="DCO-1",
        approved_plan=_plan(),
        plan_is_current=True,
        pieces=pieces,
        saved_files=[],
        factory_defaults={"liner": "Finish", "cut_path": "Shallow"},
        known_presets={},
        machine_profile={"production_approved": False, "source_note": "", "fingerprint_payload": {}},
        can_prepare=True,
    )
    assert [sheet["sheet_no"] for sheet in workspace["sheets"]] == [1, 2]
    first = {row["operation_key"]: row["tool_preset"] for row in workspace["sheets"][0]["operations"]}
    assert first["liner"] == "Finish"
    assert first["cut_path"] == "Shallow"
    assert [row["operation_key"] for row in workspace["sheets"][0]["operations"]] == ["liner", "cut_path"]
    assert workspace["sheets"][1]["operations"][0]["operation_key"] == "cut_path"
    assert workspace["can_prepare"] is True


def test_workspace_recomputes_manufacturing_fingerprint_without_changing_saved_revision():
    piece = _piece("piece-a", extra_liner=1)
    saved = _prepare(
        [piece],
        presets={"liner": "Finish", "cut_path": "Finish"},
        order=["liner", "cut_path"],
    )
    saved["name"] = "CNC-FILE-1"
    saved["settings_revision"] = 7
    persisted_fingerprint = saved["settings_fingerprint"]

    workspace = build_operational_workspace(
        order_name="DCO-1",
        approved_plan=_plan(),
        plan_is_current=True,
        pieces=[piece],
        saved_files=[saved],
        factory_defaults={"liner": "Finish", "cut_path": "Finish"},
        known_presets={
            "Finish": _raw(preset_name="Finish", feed_rate_mm_min=9900),
        },
        machine_profile={
            "production_approved": False,
            "source_note": "",
            "fingerprint_payload": {},
        },
        can_prepare=True,
    )

    sheet = workspace["sheets"][0]
    assert sheet["settings_fingerprint"] != persisted_fingerprint
    assert sheet["settings_revision"] == 7


def test_factory_sample_does_not_change_new_fingerprint_or_sheet_settings():
    piece = _piece("piece-a")
    first = _prepare([piece], presets={"cut_path": "Finish"}, order=["cut_path"])
    second = prepare_sheet_settings(
        order_name="DCO-1",
        approved_plan=_plan(),
        plan_is_current=True,
        pieces=[piece],
        sheet_no=1,
        existing=None,
        operation_presets={"cut_path": "Finish"},
        path_overrides={},
        known_presets={"Finish": _raw(preset_name="Finish")},
        machine_profile={"fingerprint_payload": {"spindle_speed_rpm": 9999, "example_depth_a_mm": 2, "source_note": "changed"}},
        operation_order=["cut_path"],
        cut_path_early_confirmed=False,
    )
    assert first["settings_fingerprint"] == second["settings_fingerprint"]
    assert first["operation_defaults_initialized"] == second["operation_defaults_initialized"]


def test_legacy_nc_current_requires_matching_old_generation_and_saved_hash():
    piece = _piece("piece-a")
    preset = _raw(preset_name="Finish")
    sample = {"spindle_speed_rpm": 15000, "example_depth_a_mm": 7, "source_note": "old"}
    legacy = settings_fingerprint(
        operation_presets={"cut_path": "Finish"},
        path_overrides={},
        presets={"Finish": preset},
        machine_profile=sample,
        _legacy_machine_profile=True,
        operation_order=["cut_path"],
        toolpath_snapshots=[],
        vector_associations=[],
    )
    saved = _prepare([piece], presets={"cut_path": "Finish"}, order=["cut_path"])
    saved.update(name="CNC-1", settings_fingerprint=legacy, nc_generation_fingerprint=legacy, nc_generation_sha256="a" * 64)

    def view(record, profile=sample, actual_preset=preset):
        return build_operational_workspace(
            order_name="DCO-1", approved_plan=_plan(), plan_is_current=True,
            pieces=[piece], saved_files=[record], factory_defaults={},
            known_presets={"Finish": actual_preset},
            machine_profile={"fingerprint_payload": profile}, can_prepare=True,
        )["sheets"][0]

    current = view(saved)
    assert current["nc_file_current"] is True
    assert current["settings_fingerprint"] != legacy
    assert saved["settings_fingerprint"] == legacy
    assert view({**saved, "nc_generation_fingerprint": "b" * 64})["nc_file_current"] is False
    assert view({**saved, "nc_generation_sha256": ""})["nc_file_current"] is False
    assert view(saved, {**sample, "source_note": "changed"})["nc_file_current"] is False
    assert view(saved, actual_preset=_raw(preset_name="Finish", feed_rate_mm_min=9900))["nc_file_current"] is False


def test_new_nc_uses_the_machine_post_processor_and_rejects_an_override():
    piece = _piece("piece-a")
    without_machine = _prepare(
        [piece],
        presets={"cut_path": "Finish"},
        order=["cut_path"],
        post_processor="",
    )
    assert without_machine["post_processor"] == ""

    with pytest.raises(PostProcessorError) as rejected:
        _prepare(
            [piece],
            presets={"cut_path": "Finish"},
            order=["cut_path"],
            post_processor="ima_wh_ncstudio",
        )
    assert rejected.value.code == "post_processor_machine_mismatch"

    historical = dict(without_machine, post_processor="ima_wh_ncstudio")
    chosen = _prepare(
        [piece],
        existing=historical,
        presets={"cut_path": "Finish"},
        order=["cut_path"],
        cnc_machine="IMA",
        machine_catalog=[_machine()],
        plan_snapshot=_sheet_snapshot(),
        toolpath_snapshots=[{"snapshot_id": "snap-1", "association_id": "assoc-1"}],
        vector_associations=[{"association_id": "assoc-1", "toolpath_id": "snap-1"}],
    )
    assert chosen["post_processor"] == "ima_wh_ncstudio"
    assert chosen["settings_fingerprint"] != without_machine["settings_fingerprint"]

    with pytest.raises(PostProcessorError) as mismatch:
        _prepare(
            [piece],
            presets={"cut_path": "Finish"},
            order=["cut_path"],
            cnc_machine="IMA",
            machine_catalog=[_machine()],
            plan_snapshot=_sheet_snapshot(),
            post_processor="other_processor",
        )
    assert mismatch.value.code == "post_processor_machine_mismatch"

    with pytest.raises(PostProcessorError) as missing:
        _prepare(
            [piece],
            presets={"cut_path": "Finish"},
            order=["cut_path"],
            cnc_machine="IMA",
            machine_catalog=[_machine(post_processor="")],
            plan_snapshot=_sheet_snapshot(),
        )
    assert missing.value.code == "cnc_machine_post_processor_unconfigured"


def test_path_override_is_kept_when_the_layer_preset_changes_and_can_be_cleared():
    piece = _piece("piece-a", extra_liner=1)
    path_key = "liner:piece-a:liner_1"
    custom = _prepare(
        [piece],
        presets={"liner": "Finish", "cut_path": "Finish"},
        paths={path_key: "Shallow"},
        order=["liner", "cut_path"],
    )
    saved_path = next(row for row in custom["paths"] if row["path_key"] == path_key)
    assert saved_path["tool_preset"] == "Shallow"
    layer = next(row for row in custom["operations"] if row["operation_key"] == "liner")
    assert layer["tool_preset"] == "Finish"

    changed_layer = _prepare(
        [piece],
        presets={"liner": "Finish", "cut_path": "Finish"},
        paths={path_key: "Shallow"},
        order=["liner", "cut_path"],
    )
    assert next(row for row in changed_layer["paths"] if row["path_key"] == path_key)["tool_preset"] == "Shallow"

    reset = _prepare(
        [piece],
        presets={"liner": "Finish", "cut_path": "Finish"},
        paths={},
        order=["liner", "cut_path"],
    )
    assert next(row for row in reset["paths"] if row["path_key"] == path_key)["tool_preset"] == ""
    assert next(row for row in reset["paths"] if row["path_key"] == path_key)["piece_label"] == "piece-a"


def test_operation_order_is_saved_per_sheet_and_an_early_cut_needs_confirmation():
    pieces = [
        _piece("piece-a", sheet_no=1, extra_liner=1),
        _piece("piece-b", sheet_no=2, extra_liner=1),
    ]
    with pytest.raises(OperationalFileError) as warning:
        _prepare(
            pieces,
            sheet_no=1,
            presets={"liner": "Finish", "cut_path": "Finish"},
            order=["cut_path", "liner"],
            confirmed=False,
        )
    assert warning.value.code == "cut_path_early_unconfirmed"
    assert cut_path_precedes_internal(("cut_path", "liner")) is True

    first = _prepare(
        pieces,
        sheet_no=1,
        presets={"liner": "Finish", "cut_path": "Finish"},
        order=["cut_path", "liner"],
        confirmed=True,
    )
    second = _prepare(
        pieces,
        sheet_no=2,
        presets={"liner": "Finish", "cut_path": "Finish"},
    )
    assert [row["operation_key"] for row in first["operations"]] == ["cut_path", "liner"]
    assert [row["sequence"] for row in first["operations"]] == [1, 2]
    assert first["cut_path_early_confirmed"] is True
    assert [row["operation_key"] for row in second["operations"]] == ["liner", "cut_path"]
    assert second["cut_path_early_confirmed"] is False
    assert first["cutting_plan"] == "PLAN-1"
    assert first["plan_revision"] == 3

    restored = _prepare(
        pieces,
        sheet_no=1,
        existing={
            "operations": first["operations"],
            "paths": first["paths"],
            "cut_path_early_confirmed": True,
        },
        presets={"liner": "Finish", "cut_path": "Finish"},
        paths={row["path_key"]: row["tool_preset"] for row in first["paths"] if row["tool_preset"]},
    )
    assert [row["operation_key"] for row in restored["operations"]] == ["cut_path", "liner"]
    assert restored["cut_path_early_confirmed"] is True


def test_sheet_settings_reject_a_disabled_preset_a_tool_conflict_and_a_stale_plan():
    piece = _piece("piece-a", extra_back_groove=1)
    with pytest.raises(OperationalFileError) as disabled:
        _prepare(
            [piece],
            presets={"cut_path": "Disabled", "back_groove": "Disabled"},
            order=["back_groove", "cut_path"],
        )
    assert disabled.value.code == "preset_disabled"

    different_diameters = _prepare(
        [piece],
        presets={"cut_path": "Finish", "back_groove": "Finish"},
        paths={"back_groove:piece-a:primary": "Wide"},
        order=["back_groove", "cut_path"],
    )
    assert next(
        row
        for row in different_diameters["paths"]
        if row["path_key"] == "back_groove:piece-a:primary"
    )["tool_preset"] == "Wide"

    with pytest.raises(OperationalFileError) as number:
        _prepare(
            [piece],
            presets={"cut_path": "Finish", "back_groove": "Other"},
            order=["back_groove", "cut_path"],
        )
    assert number.value.code == "tool_identity_conflict"

    plan = _plan()
    assert_viewed_plan_token(plan, "PLAN-1::3")
    with pytest.raises(OperationalFileError) as stale:
        assert_viewed_plan_token(plan, "PLAN-1::2")
    assert stale.value.code == "plan_not_current"
    with pytest.raises(OperationalFileError) as replaced:
        assert_viewed_plan_token(plan, "PLAN-OLD::3")
    assert replaced.value.code == "plan_not_current"


def test_board_layout_keeps_placement_and_drops_financial_fields():
    layout = operational_board_layout(
        {
            "approved_cost": 50,
            "full_board_width_cm": 122,
            "full_board_length_cm": 244,
            "sheets": [
                {
                    "sheet_no": 1,
                    "pieces": [
                        {
                            "id": 1,
                            "label": "1.1",
                            "x": 1,
                            "y": 2,
                            "w": 10,
                            "h": 20,
                            "special_shape_price_usd": 9,
                        }
                    ],
                }
            ],
        }
    )
    assert layout["full_board_width_cm"] == 122
    piece = layout["sheets"][0]["pieces"][0]
    assert piece["x"] == 1
    assert "approved_cost" not in layout
    assert "special_shape_price_usd" not in piece


def test_phase2_surface_does_not_generate_nc_or_recompute_cutting():
    service = SERVICE.read_text(encoding="utf-8")
    signature = service.split("def save_cnc_operational_sheet", 1)[1].split(") ->", 1)[0]
    assert "viewed_plan_token" in signature
    assert "operation_order" in signature
    assert "cutting_plan" not in signature
    assert "Capability.PREPARE_CNC_OPERATIONAL_FILES" in service
    assert "Capability.VIEW_CNC_OPERATIONAL_FILES" in service
    assert "approve_cutting_plan" not in service
    assert "export_dxf" not in service
    for path in NESTING.glob("*.py"):
        text = path.read_text(encoding="utf-8")
        assert "cnc_operational" not in text

    panel = PANEL.read_text(encoding="utf-8")
    assert "AlmdinaCuttingPlanRender.build" in panel
    assert "data-path-key" in panel
    assert "Move earlier" in panel
    assert "draggable" not in panel
    assert "Cutting first may let the pieces move" in panel
    assert "G01" not in panel
    assert "generate_cnc_sheet_nc" in panel
    assert "Generate NC file" in panel
    assert "content_b64" in panel
    assert "Download simulation NC" not in panel
    assert "not approved for a workshop machine" not in panel
    assert Capability.VIEW_CNC_OPERATIONAL_FILES
