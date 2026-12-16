"""Centerline overlay checks use each layer's tool radius at import and save."""

from __future__ import annotations

import math
from pathlib import Path
from types import SimpleNamespace

import pytest

from almdina_erp.tests.frappe_test_stub import install_if_unavailable

install_if_unavailable()

from almdina_erp.almdina_erp.domain.cutting.dxf_geometry_snapshot import (
    DxfGeometrySnapshotError,
    canonicalize_snapshot_geometries,
    serialize_geometry_mm,
)
from almdina_erp.almdina_erp.domain.cutting.dxf_issue import (
    OVERLAY_COLLIDES_WITH_ADJACENT_PIECE,
    OVERLAY_HOST_NOT_FOUND,
    OVERLAY_OUTSIDE_ALLOWED_BOUNDARY,
    OVERLAY_TOOL_DIAMETER_INVALID,
    OVERLAY_TOOL_DIAMETER_MISSING,
    issue as dxf_issue,
)
from almdina_erp.almdina_erp.domain.cutting.dxf_topology import PartGeometry
from almdina_erp.almdina_erp.domain.cutting.extra_overlays import (
    ExtraOverlayCandidate,
    ExtraOverlayError,
    ExtraOverlayHost,
    assign_extra_overlays,
    maximum_centerline_extension_mm,
)
from almdina_erp.almdina_erp.application.orders.plan_snapshot_security import (
    sanitize_plan_snapshot,
    sanitize_stored_plan_snapshot_json,
)
from almdina_erp.almdina_erp.domain.cutting.tool_diameters import (
    diameters_for_record,
    overlay_radii_mm,
)
from almdina_erp.almdina_erp.domain.orders.extra_addons import EXTRA_OVERLAY_LAYER_BY_KIND
from almdina_erp.almdina_erp.presentation.cutting.dxf_error_presenter import present_issue
from almdina_erp.almdina_erp.services.cutting_plan_command_service import (
    _apply_manufacturing_settings_to_uploaded_draft,
)
from almdina_erp.almdina_erp.services.dxf_import_service import _import_tool_diameters
from almdina_erp.almdina_erp.services.strict_dxf_import_service import _proxy_order


TOLERANCE = 0.25


def _rect(x0, y0, x1, y1):
    return ((x0, y0), (x1, y0), (x1, y1), (x0, y1))


def _geometry(outer):
    return serialize_geometry_mm(PartGeometry(outer=tuple(outer)))


def _overlay(path, *, kind="liner", layer="Liner", closed=False):
    return {
        "kind": kind,
        "layer": layer,
        "geometry": {
            "schema_version": 1,
            "unit": "mm",
            "coordinate_space": "usable_sheet",
            "path": [list(point) for point in path],
            "closed": closed,
        },
    }


def _piece(piece_id, outer, path, **fields):
    overlays = fields.pop("overlays", None)
    piece = {
        "id": piece_id,
        "label": fields.pop("label", f"{piece_id}.1"),
        "piece_type": fields.pop("piece_type", "Regular"),
        "w": fields.pop("w", 40),
        "h": fields.pop("h", 60),
        "source_piece_no": fields.pop("source_piece_no", piece_id),
        "copy_no": fields.pop("copy_no", 1),
        "geometry": _geometry(outer),
        "overlays": overlays if overlays is not None else [_overlay(path)],
    }
    piece.update(fields)
    return piece


def _snapshot(*pieces, forged_diameter=None):
    payload = {"sheets": [{"sheet_no": 1, "pieces": list(pieces)}]}
    if forged_diameter is not None:
        payload["liner_tool_diameter_mm"] = forged_diameter
    return payload


def _save(*pieces, radii):
    return canonicalize_snapshot_geometries(_snapshot(*pieces), tool_radii_mm=radii)


def _codes(error: DxfGeometrySnapshotError) -> set[str]:
    return {item.code for item in error.issues}


def _lead_out(radius, extra=0.0):
    """A centerline that meets the door and leaves the right edge by radius+extra."""

    return ((20, 30), (400 + radius + extra, 30), (400 + radius + extra, 45), (20, 45))


@pytest.mark.parametrize(
    ("diameter", "radius"),
    [(5, 2.5), (6, 3.0), (8, 4.0), (10, 5.0), (12, 6.0), (16, 8.0)],
)
def test_rectangular_lead_out_follows_each_tool_radius(diameter, radius):
    outer = _rect(0, 0, 400, 600)
    accepted = _save(
        _piece(1, outer, _lead_out(radius)),
        radii={"liner": radius, "back_groove": radius, "recessed_handle_cutout": radius},
    )
    assert accepted["sheets"][0]["pieces"][0]["overlays"][0]["kind"] == "liner"

    with pytest.raises(DxfGeometrySnapshotError) as rejected:
        _save(
            _piece(1, outer, _lead_out(radius, extra=1.0)),
            radii={"liner": radius},
        )
    assert OVERLAY_OUTSIDE_ALLOWED_BOUNDARY in _codes(rejected.value)
    details = rejected.value.issues[0].params
    assert details["tool_diameter_mm"] == pytest.approx(diameter)
    assert details["tool_radius_mm"] == pytest.approx(radius)
    assert details["allowed_extension_mm"] == pytest.approx(radius)
    assert details["actual_extension_mm"] == pytest.approx(radius + 1.0)
    assert details["excess_mm"] == pytest.approx(1.0)


def test_slanted_special_door_judges_3_015_by_tool_radius_not_a_fixed_margin():
    outer = ((0, 0), (400, 0), (300, 500), (0, 500))
    edge = ((400, 0), (300, 500))
    direction = (edge[1][0] - edge[0][0], edge[1][1] - edge[0][1])
    length = math.hypot(*direction)
    outward = (direction[1] / length, -direction[0] / length)
    midpoint = ((edge[0][0] + edge[1][0]) / 2.0, (edge[0][1] + edge[1][1]) / 2.0)
    poke = (
        midpoint[0] + outward[0] * 3.015,
        midpoint[1] + outward[1] * 3.015,
    )
    path = ((50, 40), poke)
    measured = maximum_centerline_extension_mm(path, outer, closed=False, tolerance=TOLERANCE)
    assert measured == pytest.approx(3.015, abs=0.02)
    # The same point sits inside the door's bounding box on one axis and outside
    # the slanted edge. The decision follows the edge distance.
    assert poke[0] < 400

    _save(_piece(1, outer, path, piece_type="Special", label="الخاصة"), radii={"liner": 4.0})
    with pytest.raises(DxfGeometrySnapshotError) as rejected:
        _save(_piece(1, outer, path, piece_type="Special"), radii={"liner": 2.5})
    assert OVERLAY_OUTSIDE_ALLOWED_BOUNDARY in _codes(rejected.value)
    assert rejected.value.issues[0].params["excess_mm"] == pytest.approx(3.015 - 2.5, abs=0.02)


def test_curved_outline_uses_the_boundary_not_its_box():
    outer = [(0, 0), (200, 0)]
    for step in range(0, 9):
        angle = -math.pi / 2 + math.pi * step / 8
        outer.append((200 + 80 * math.cos(angle), 100 + 80 * math.sin(angle)))
    outer.extend([(200, 200), (0, 200)])
    tip = outer[1 + 4]
    previous_point, next_point = outer[1 + 3], outer[1 + 5]
    inward = (
        (previous_point[0] + next_point[0]) / 2.0 - tip[0],
        (previous_point[1] + next_point[1]) / 2.0 - tip[1],
    )
    scale = math.hypot(*inward)
    outward = (-inward[0] / scale, -inward[1] / scale)
    outside = (tip[0] + outward[0] * 3.015, tip[1] + outward[1] * 3.015)
    path = ((20, 100), outside)
    measured = maximum_centerline_extension_mm(path, outer, closed=False, tolerance=TOLERANCE)
    assert measured == pytest.approx(3.015, abs=0.05)
    _save(_piece(1, outer, path), radii={"liner": 4.0})
    with pytest.raises(DxfGeometrySnapshotError) as rejected:
        _save(_piece(1, outer, path), radii={"liner": 2.5})
    assert OVERLAY_OUTSIDE_ALLOWED_BOUNDARY in _codes(rejected.value)


def test_numeric_boundary_accepts_radius_plus_tolerance_and_rejects_the_next_step():
    outer = _rect(0, 0, 400, 600)
    radius = 3.0
    _save(_piece(1, outer, _lead_out(radius, extra=TOLERANCE)), radii={"liner": radius})
    with pytest.raises(DxfGeometrySnapshotError):
        _save(
            _piece(1, outer, _lead_out(radius, extra=TOLERANCE + 0.05)),
            radii={"liner": radius},
        )


def test_centerline_is_not_buffered_a_second_time():
    """A center one radius outside is the cutter body at the outline, not a second offset."""

    outer = _rect(0, 0, 400, 600)
    radius = 4.0
    extension = maximum_centerline_extension_mm(
        _lead_out(radius), outer, closed=False, tolerance=TOLERANCE,
    )
    assert extension == pytest.approx(radius)
    _save(_piece(1, outer, _lead_out(radius)), radii={"liner": radius})


def test_neighbor_collision_reports_the_other_door_and_overlap():
    first = _rect(0, 0, 400, 500)
    second = _rect(405, 0, 800, 500)
    path = ((20, 30), (404, 30))
    with pytest.raises(DxfGeometrySnapshotError) as rejected:
        _save(
            _piece(1, first, path, label="1.1", source_piece_no=1),
            _piece(2, second, ((420, 30), (700, 30)), label="2.1", source_piece_no=2),
            radii={"liner": 2.5},
        )
    codes = _codes(rejected.value)
    assert OVERLAY_COLLIDES_WITH_ADJACENT_PIECE in codes
    collision = next(
        item for item in rejected.value.issues
        if item.code == OVERLAY_COLLIDES_WITH_ADJACENT_PIECE
    )
    assert collision.params["neighbor_label"] == "2.1"
    assert collision.params["overlap_mm"] == pytest.approx(1.5)


def test_several_addons_use_their_own_diameters():
    outer = _rect(0, 0, 400, 600)
    liner = _overlay(_lead_out(4.0), kind="liner", layer="Liner")
    groove = _overlay(_lead_out(4.0), kind="back_groove", layer="Rear Groove")
    with pytest.raises(DxfGeometrySnapshotError) as rejected:
        _save(
            _piece(1, outer, _lead_out(4.0), overlays=[liner, groove]),
            radii={"liner": 4.0, "back_groove": 2.5},
        )
    assert _codes(rejected.value) == {OVERLAY_OUTSIDE_ALLOWED_BOUNDARY}
    assert rejected.value.issues[0].params["overlay_kind"] == "back_groove"


def test_missing_and_invalid_tool_radius_are_distinct_and_not_defaulted():
    outer = _rect(0, 0, 400, 600)
    path = ((20, 30), (40, 30))
    with pytest.raises(DxfGeometrySnapshotError) as missing:
        _save(_piece(1, outer, path), radii={"back_groove": 2.5})
    assert _codes(missing.value) == {OVERLAY_TOOL_DIAMETER_MISSING}

    with pytest.raises(DxfGeometrySnapshotError) as invalid:
        _save(_piece(1, outer, path), radii={"liner": float("nan")})
    assert _codes(invalid.value) == {OVERLAY_TOOL_DIAMETER_INVALID}


def test_invalid_overlay_geometry_and_wrong_host_are_rejected():
    with pytest.raises(ExtraOverlayError) as geometry:
        assign_extra_overlays(
            [ExtraOverlayCandidate(1, "liner", "Liner", ((10, 10),))],
            [ExtraOverlayHost(1, "Regular", _rect(0, 0, 400, 600), ("liner",), "1")],
            tolerance=TOLERANCE,
            cutter_radii_mm={"liner": 2.5},
        )
    assert geometry.value.code == "extra_overlay_invalid_path"

    outer = _rect(0, 0, 400, 600)
    other = _rect(500, 0, 900, 600)
    with pytest.raises(DxfGeometrySnapshotError) as wrong_host:
        _save(
            _piece(1, outer, ((520, 40), (700, 40)), label="1.1"),
            _piece(2, other, ((20, 40), (40, 40)), label="2.1"),
            radii={"liner": 4.0},
        )
    assert OVERLAY_HOST_NOT_FOUND in _codes(wrong_host.value)


def test_import_and_save_agree_for_the_same_geometry_and_radii():
    outer = _rect(0, 0, 400, 600)
    radii = {"liner": 4.0, "back_groove": 3.0, "recessed_handle_cutout": 2.5}
    path = _lead_out(3.015)
    host = ExtraOverlayHost(
        1, "Special", outer, ("liner",), "الخاصة",
        width_cm=52.2, length_cm=102.7, source_piece_no=6, copy_no=1,
    )
    assigned = assign_extra_overlays(
        [ExtraOverlayCandidate(1, "liner", "Liner", path)],
        [host],
        tolerance=TOLERANCE,
        cutter_radii_mm=radii,
    )
    assert assigned[0].host_key == 1
    _save(
        _piece(1, outer, path, piece_type="Special", label="الخاصة", w=52.2, h=102.7),
        radii=radii,
    )

    overflowing = _lead_out(4.5)
    with pytest.raises(ExtraOverlayError) as imported:
        assign_extra_overlays(
            [ExtraOverlayCandidate(1, "liner", "Liner", overflowing)],
            [host],
            tolerance=TOLERANCE,
            cutter_radii_mm=radii,
        )
    with pytest.raises(DxfGeometrySnapshotError) as saved:
        _save(_piece(1, outer, overflowing, piece_type="Special"), radii=radii)
    assert imported.value.code == "extra_overlay_outside_boundary"
    assert OVERLAY_OUTSIDE_ALLOWED_BOUNDARY in _codes(saved.value)
    assert saved.value.issues[0].params["excess_mm"] == pytest.approx(
        imported.value.details["excess_mm"]
    )


def test_forged_snapshot_diameter_cannot_widen_the_server_radius():
    outer = _rect(0, 0, 400, 600)
    forged = _snapshot(_piece(1, outer, _lead_out(10.0)), forged_diameter=100)
    with pytest.raises(DxfGeometrySnapshotError) as rejected:
        canonicalize_snapshot_geometries(forged, tool_radii_mm={"liner": 2.5})
    assert OVERLAY_OUTSIDE_ALLOWED_BOUNDARY in _codes(rejected.value)
    assert rejected.value.issues[0].params["tool_radius_mm"] == pytest.approx(2.5)


def test_legacy_snapshot_without_a_trusted_radius_still_loads():
    outer = _rect(0, 0, 400, 600)
    loaded = canonicalize_snapshot_geometries(
        _snapshot(_piece(1, outer, _lead_out(2.9)))
    )
    assert loaded["sheets"][0]["pieces"][0]["overlays"][0]["kind"] == "liner"
    with pytest.raises(DxfGeometrySnapshotError) as historical:
        canonicalize_snapshot_geometries(_snapshot(_piece(1, outer, _lead_out(3.1))))
    assert historical.value.issues == ()


def test_known_geometry_error_is_a_rejection_with_measurements(monkeypatch):
    from almdina_erp.almdina_erp.domain.cutting.dxf_issue import CATEGORY_OVERLAY
    from almdina_erp.almdina_erp.presentation.cutting import dxf_error_presenter

    monkeypatch.setattr(dxf_error_presenter, "_", lambda message: message)
    card = present_issue(dxf_issue(
        OVERLAY_OUTSIDE_ALLOWED_BOUNDARY,
        CATEGORY_OVERLAY,
        params={
            "overlay_kind": "liner",
            "order_name": "26-00626",
            "piece_label": "الخاصة",
            "piece_type": "Special",
            "piece_width_cm": 52.2,
            "piece_length_cm": 102.7,
            "tool_diameter_mm": 8,
            "tool_radius_mm": 4,
            "allowed_extension_mm": 4,
            "actual_extension_mm": 4.5,
            "excess_mm": 0.5,
        },
    ))
    text = " ".join((card.problem, card.action, *card.details))
    assert card.code == OVERLAY_OUTSIDE_ALLOWED_BOUNDARY
    assert "UNEXPECTED" not in text
    for value in ("26-00626", "52.2", "102.7", "8", "4.5", "0.5"):
        assert value in text
    assert "Traceback" not in text
    catalog = (
        __import__("pathlib").Path(__file__).resolve().parents[1] / "translations" / "ar.csv"
    ).read_text(encoding="utf-8")
    assert "تعذر اعتماد خطة القص لأن مسار تشغيل {0} يتجاوز الحدود المسموح بها." in catalog
    assert "لم يتم تحديد قطر ريشة {0}." in catalog


def test_upload_boundary_rejects_known_geometry_without_unexpected_error(monkeypatch):
    import frappe

    from almdina_erp.almdina_erp.presentation.cutting import dxf_error_presenter
    from almdina_erp.almdina_erp.services import shop_floor_dxf_service as service
    from almdina_erp.almdina_erp.services.shop_floor_dxf_service import (
        reject_known_snapshot_error,
    )

    class Logger:
        def setLevel(self, *_args, **_kwargs):
            return None

        def info(self, *_args, **_kwargs):
            return None

    monkeypatch.setattr(dxf_error_presenter, "_", lambda message: message)
    monkeypatch.setattr(service, "_", lambda message: message)
    monkeypatch.setattr(frappe, "logger", lambda *_args, **_kwargs: Logger(), raising=False)
    monkeypatch.setattr(
        frappe, "local", __import__("types").SimpleNamespace(response={}), raising=False,
    )
    monkeypatch.setattr(
        frappe, "throw",
        lambda message, *_args, **_kwargs: (_ for _ in ()).throw(RuntimeError("rejected")),
    )
    error = DxfGeometrySnapshotError(
        "add-on overlay geometry was rejected.",
        issues=(dxf_issue(
            OVERLAY_OUTSIDE_ALLOWED_BOUNDARY,
            "OVERLAY",
            params={"overlay_kind": "liner", "excess_mm": 0.5},
        ),),
    )
    with pytest.raises(RuntimeError, match="rejected"):
        reject_known_snapshot_error(error, order_name="26-00626")
    payload = frappe.local.response["almdina_error"]
    assert payload["outcome"] == "rejected"
    assert payload["validation_coverage"] == "complete"
    assert payload["issues"][0]["code"] == OVERLAY_OUTSIDE_ALLOWED_BOUNDARY
    assert "26-00626" in " ".join(payload["issues"][0]["details"])


def test_unexpected_programming_error_keeps_its_code_and_support_reference(monkeypatch):
    import frappe

    from almdina_erp.almdina_erp.infrastructure.frappe.error_response import (
        record_unexpected_errors,
    )

    class DistinctValidationError(Exception):
        pass

    class Logger:
        def setLevel(self, *_args, **_kwargs):
            return None

        def info(self, *_args, **_kwargs):
            return None

    monkeypatch.setattr(
        frappe, "local", __import__("types").SimpleNamespace(response={}), raising=False,
    )
    monkeypatch.setattr(frappe, "ValidationError", DistinctValidationError, raising=False)
    monkeypatch.setattr(frappe, "_", lambda message: message, raising=False)
    monkeypatch.setattr(frappe, "logger", lambda *_args, **_kwargs: Logger(), raising=False)

    @record_unexpected_errors("dxf_upload")
    def boom():
        raise DxfGeometrySnapshotError("programmer mistake")

    with pytest.raises(DxfGeometrySnapshotError, match="programmer mistake"):
        boom()
    payload = frappe.local.response["almdina_error"]
    assert payload["issues"][0]["code"] == "UNEXPECTED_ERROR"
    assert payload["outcome"] == "unknown"
    assert payload["request_reference"]


def test_rejection_does_not_return_a_partial_snapshot():
    outer = _rect(0, 0, 400, 600)
    with pytest.raises(DxfGeometrySnapshotError):
        result = _save(_piece(1, outer, _lead_out(10)), radii={"liner": 2.5})
        raise AssertionError(result)


SAW_MM = 5.0
LINER_MM = 8.0
HANDLE_MM = 10.0
REAR_MM = 12.0


def _manufacturing_bits(**overrides):
    values = {
        "kerf_mm": SAW_MM,
        "liner_tool_diameter_mm": LINER_MM,
        "handle_recess_tool_diameter_mm": HANDLE_MM,
        "rear_groove_tool_diameter_mm": REAR_MM,
    }
    values.update(overrides)
    return SimpleNamespace(**values)


def _align_uploaded_draft(monkeypatch, uploaded, manufacturing):
    from almdina_erp.almdina_erp.services import cutting_plan_command_service as service

    settings = SimpleNamespace(
        optimization_mode="smart",
        machine_type="Auto",
        optimization_time_limit_sec=10,
        kerf_mm=SAW_MM,
        preferred_trim_mm=0,
        deduct_edge_thickness=False,
    )
    monkeypatch.setattr(service, "manufacturing_plan_settings", lambda _name: settings)
    monkeypatch.setattr(service, "manufacturing_plan_document", lambda _name: manufacturing)
    _apply_manufacturing_settings_to_uploaded_draft(SimpleNamespace(name="26-00370"), uploaded)
    return uploaded


def test_import_keeps_each_layer_diameter_when_the_order_disagrees():
    """tool_diameters passed into the import proxy win over the order document."""

    order = SimpleNamespace(
        pieces=[],
        board_width_cm=122,
        board_length_cm=244,
        full_board_width_mm=1220,
        full_board_length_mm=2440,
        kerf_mm=3,
        liner_tool_diameter_mm=16,
        handle_recess_tool_diameter_mm=16,
        rear_groove_tool_diameter_mm=16,
    )
    settings = SimpleNamespace(kerf_mm=SAW_MM, preferred_trim_mm=0, trim_margin_mm=0)
    trusted = diameters_for_record(_manufacturing_bits(), kerf_mm=SAW_MM)
    proxy = _proxy_order(order, [], settings, tool_diameters=trusted)
    assert proxy.kerf_mm == SAW_MM
    assert proxy.liner_tool_diameter_mm == LINER_MM
    assert proxy.handle_recess_tool_diameter_mm == HANDLE_MM
    assert proxy.rear_groove_tool_diameter_mm == REAR_MM
    _largest, kinds = _import_tool_diameters(proxy)
    assert kinds == {
        "liner": LINER_MM,
        "recessed_handle_cutout": HANDLE_MM,
        "back_groove": REAR_MM,
    }


def test_reupload_accepts_a_liner_lead_out_of_its_own_radius_not_the_saw(monkeypatch):
    """Order 26-00370: saw 5 mm, liner 8 mm, centerline extension 4 mm.

    The effective limit is the liner radius plus the 0.25 mm numeric tolerance.
    The stale uploaded draft still stores the saw diameter and must not be the
    source used at save.
    """

    outer = _rect(0, 0, 400, 600)
    extension = LINER_MM / 2.0
    assert extension == pytest.approx(4.0)
    measured = maximum_centerline_extension_mm(
        _lead_out(extension), outer, closed=False, tolerance=TOLERANCE,
    )
    assert measured == pytest.approx(4.0)
    assert measured <= extension + TOLERANCE
    assert extension + TOLERANCE == pytest.approx(4.25)

    stale = SimpleNamespace(
        optimization_mode="old",
        machine_type="CNC Router",
        optimization_time_limit_sec=4,
        kerf_mm=SAW_MM,
        trim_margin_mm=3,
        deduct_edge_thickness=1,
        liner_tool_diameter_mm=SAW_MM,
        handle_recess_tool_diameter_mm=SAW_MM,
        rear_groove_tool_diameter_mm=SAW_MM,
    )
    stale_radii = overlay_radii_mm(stale, kerf_mm=stale.kerf_mm)
    assert stale_radii["liner"] == pytest.approx(SAW_MM / 2.0)
    with pytest.raises(DxfGeometrySnapshotError) as saw_rejection:
        sanitize_plan_snapshot(
            _snapshot(_piece(2, outer, _lead_out(extension), label="2.1")),
            tool_radii_mm=stale_radii,
        )
    assert saw_rejection.value.issues[0].params["tool_diameter_mm"] == pytest.approx(SAW_MM)

    aligned = _align_uploaded_draft(monkeypatch, stale, _manufacturing_bits())
    assert aligned.kerf_mm == SAW_MM
    assert aligned.liner_tool_diameter_mm == LINER_MM
    assert aligned.handle_recess_tool_diameter_mm == HANDLE_MM
    assert aligned.rear_groove_tool_diameter_mm == REAR_MM
    radii = overlay_radii_mm(aligned, kerf_mm=aligned.kerf_mm)
    saved = sanitize_plan_snapshot(
        _snapshot(_piece(2, outer, _lead_out(extension), label="2.1")),
        tool_radii_mm=radii,
    )
    assert saved["sheets"][0]["pieces"][0]["label"] == "2.1"

    host = ExtraOverlayHost(2, "Regular", outer, ("liner",), "2.1")
    imported = assign_extra_overlays(
        [ExtraOverlayCandidate(1, "liner", "Liner", _lead_out(extension))],
        [host],
        tolerance=TOLERANCE,
        cutter_radii_mm={"liner": radii["liner"]},
    )
    assert imported[0].kind == "liner"
    with pytest.raises(ExtraOverlayError) as beyond:
        assign_extra_overlays(
            [ExtraOverlayCandidate(1, "liner", "Liner", _lead_out(extension, extra=0.3))],
            [host],
            tolerance=TOLERANCE,
            cutter_radii_mm={"liner": radii["liner"]},
        )
    assert beyond.value.details["tool_diameter_mm"] == pytest.approx(LINER_MM)
    assert beyond.value.details["allowed_extension_mm"] == pytest.approx(extension)
    assert beyond.value.details["actual_extension_mm"] == pytest.approx(4.3)


@pytest.mark.parametrize(
    ("kind", "field", "diameter"),
    [
        ("recessed_handle_cutout", "handle_recess_tool_diameter_mm", HANDLE_MM),
        ("back_groove", "rear_groove_tool_diameter_mm", REAR_MM),
    ],
)
def test_other_addons_use_their_own_diameter_when_it_differs_from_the_saw(
    monkeypatch, kind, field, diameter,
):
    outer = _rect(0, 0, 400, 600)
    radius = diameter / 2.0
    manufacturing = _manufacturing_bits(**{field: diameter})
    uploaded = SimpleNamespace(
        optimization_mode="old",
        machine_type="Auto",
        optimization_time_limit_sec=10,
        kerf_mm=SAW_MM,
        trim_margin_mm=0,
        deduct_edge_thickness=0,
        liner_tool_diameter_mm=SAW_MM,
        handle_recess_tool_diameter_mm=SAW_MM,
        rear_groove_tool_diameter_mm=SAW_MM,
    )
    aligned = _align_uploaded_draft(monkeypatch, uploaded, manufacturing)
    assert getattr(aligned, field) == diameter
    radii = overlay_radii_mm(aligned, kerf_mm=aligned.kerf_mm)
    piece = _piece(
        1,
        outer,
        _lead_out(radius),
        overlays=[_overlay(
            _lead_out(radius),
            kind=kind,
            layer=EXTRA_OVERLAY_LAYER_BY_KIND[kind],
        )],
    )
    sanitize_plan_snapshot(_snapshot(piece), tool_radii_mm=radii)
    assign_extra_overlays(
        [ExtraOverlayCandidate(1, kind, EXTRA_OVERLAY_LAYER_BY_KIND[kind], _lead_out(radius))],
        [ExtraOverlayHost(1, "Regular", outer, (kind,), "1.1")],
        tolerance=TOLERANCE,
        cutter_radii_mm={kind: radii[kind]},
    )


def test_a_blank_layer_diameter_still_inherits_the_saw(monkeypatch):
    uploaded = SimpleNamespace(
        optimization_mode="old",
        machine_type="Auto",
        optimization_time_limit_sec=10,
        kerf_mm=SAW_MM,
        trim_margin_mm=0,
        deduct_edge_thickness=0,
        liner_tool_diameter_mm=SAW_MM,
        handle_recess_tool_diameter_mm=SAW_MM,
        rear_groove_tool_diameter_mm=SAW_MM,
    )
    blank = _manufacturing_bits(
        liner_tool_diameter_mm=0,
        handle_recess_tool_diameter_mm=None,
        rear_groove_tool_diameter_mm="",
    )
    aligned = _align_uploaded_draft(monkeypatch, uploaded, blank)
    assert aligned.liner_tool_diameter_mm == 0
    radii = overlay_radii_mm(aligned, kerf_mm=aligned.kerf_mm)
    assert radii["liner"] == pytest.approx(SAW_MM / 2.0)
    outer = _rect(0, 0, 400, 600)
    with pytest.raises(DxfGeometrySnapshotError) as rejected:
        sanitize_plan_snapshot(
            _snapshot(_piece(1, outer, _lead_out(4.0))),
            tool_radii_mm=radii,
        )
    assert rejected.value.issues[0].params["tool_diameter_mm"] == pytest.approx(SAW_MM)


def test_uploaded_snapshot_survives_the_plan_save_hook_with_the_liner_radius(monkeypatch):
    """The document hook re-sanitizes after import. It must use the plan bit.

    Order 26-00370: saw 5 mm, liner 8 mm, centerline extension 4 mm. The
    effective limit is 4.25 mm. The hook previously omitted the radii and
    raised an unstructured geometry error, which the upload reported as
    UNEXPECTED_ERROR.
    """

    import inspect
    import json

    from almdina_erp.almdina_erp.services import cost_service
    from almdina_erp.almdina_erp.services.shop_floor_dxf_service import (
        reject_known_snapshot_error,
    )
    from almdina_erp.almdina_erp.services.strict_dxf_import_service import (
        parse_production_dxf as upload_parser,
    )

    signature = inspect.signature(upload_parser)
    assert "settings" in signature.parameters
    assert "tool_diameters" in signature.parameters
    upload_source = (
        Path(__file__).resolve().parents[1]
        / "almdina_erp"
        / "services"
        / "shop_floor_dxf_service.py"
    ).read_text(encoding="utf-8")
    assert "strict_dxf_import_service import" in upload_source
    assert "tool_diameters=manufacturing_tool_diameters(order.name)" in upload_source

    def _plain(value):
        if isinstance(value, tuple):
            return [_plain(item) for item in value]
        if isinstance(value, list):
            return [_plain(item) for item in value]
        if isinstance(value, dict):
            return {key: _plain(item) for key, item in value.items()}
        return value

    outer = _rect(0, 0, 400, 600)
    extension = LINER_MM / 2.0
    radii = {"liner": extension, "back_groove": SAW_MM / 2.0, "recessed_handle_cutout": SAW_MM / 2.0}
    accepted = sanitize_plan_snapshot(
        _snapshot(_piece(2, outer, _lead_out(extension), label="2.1")),
        tool_radii_mm=radii,
    )
    accepted["validation"] = {"is_valid": True}
    plan = SimpleNamespace(
        kerf_mm=SAW_MM,
        liner_tool_diameter_mm=LINER_MM,
        handle_recess_tool_diameter_mm=HANDLE_MM,
        rear_groove_tool_diameter_mm=REAR_MM,
        snapshot_json=json.dumps(_plain(accepted)),
        plan_kind="Order",
        status="Draft",
        door_cutting_order="26-00370",
    )
    cost_service.on_order_plan_update(plan)
    stored = json.loads(plan.snapshot_json)
    assert stored["sheets"][0]["pieces"][0]["label"] == "2.1"

    overflowing = _snapshot(_piece(2, outer, _lead_out(extension, extra=1.0), label="2.1"))
    plan.snapshot_json = json.dumps(_plain(overflowing))
    with pytest.raises(DxfGeometrySnapshotError) as rejected:
        cost_service.on_order_plan_update(plan)
    assert OVERLAY_OUTSIDE_ALLOWED_BOUNDARY in _codes(rejected.value)
    assert rejected.value.issues[0].params["tool_diameter_mm"] == pytest.approx(LINER_MM)
    assert rejected.value.issues[0].params["allowed_extension_mm"] == pytest.approx(extension)

    import frappe
    from almdina_erp.almdina_erp.services import shop_floor_dxf_service as uploads

    class DistinctValidationError(Exception):
        pass

    response = {}

    def _throw(message, title=None, exc=None, **_kwargs):
        response["message"] = message
        raise DistinctValidationError(message)

    monkeypatch.setattr(uploads.frappe, "throw", _throw)
    monkeypatch.setattr(uploads.frappe, "_", lambda message: message, raising=False)
    monkeypatch.setattr(uploads.frappe, "local", SimpleNamespace(response=response), raising=False)
    monkeypatch.setattr(frappe, "local", SimpleNamespace(response=response), raising=False)
    with pytest.raises(DistinctValidationError):
        reject_known_snapshot_error(rejected.value, order_name="26-00370")
    payload = response["almdina_error"]
    assert payload["issues"][0]["code"] == OVERLAY_OUTSIDE_ALLOWED_BOUNDARY
    assert payload["outcome"] == "rejected"
    assert payload["issues"][0]["code"] != "UNEXPECTED_ERROR"


def test_workspace_read_accepts_the_saved_liner_lead_out_for_order_26_00370():
    """Opening the order reads the stored snapshot. A 4 mm liner lead-out on an
    8 mm bit must not be rejected by the retired 3 mm margin.
    """

    import json

    outer = _rect(0, 0, 400, 600)
    plan = {
        "kerf_mm": SAW_MM,
        "liner_tool_diameter_mm": LINER_MM,
        "handle_recess_tool_diameter_mm": HANDLE_MM,
        "rear_groove_tool_diameter_mm": REAR_MM,
    }
    raw = json.dumps(_plain_snapshot(_piece(2, outer, _lead_out(LINER_MM / 2.0), label="2.1")))
    loaded = json.loads(sanitize_stored_plan_snapshot_json(raw, plan))
    assert loaded["sheets"][0]["pieces"][0]["label"] == "2.1"

    historical = {
        "kerf_mm": SAW_MM,
        "liner_tool_diameter_mm": SAW_MM,
        "handle_recess_tool_diameter_mm": SAW_MM,
        "rear_groove_tool_diameter_mm": SAW_MM,
    }
    older = json.dumps(_plain_snapshot(_piece(1, outer, _lead_out(2.9), label="1.1")))
    opened = json.loads(sanitize_stored_plan_snapshot_json(older, historical))
    assert opened["sheets"][0]["pieces"][0]["label"] == "1.1"
    with pytest.raises(DxfGeometrySnapshotError):
        sanitize_plan_snapshot(json.loads(older), tool_radii_mm={"liner": SAW_MM / 2.0})


def _plain_snapshot(piece):
    def _plain(value):
        if isinstance(value, tuple):
            return [_plain(item) for item in value]
        if isinstance(value, list):
            return [_plain(item) for item in value]
        if isinstance(value, dict):
            return {key: _plain(item) for key, item in value.items()}
        return value

    return _plain(_snapshot(piece))


def test_overlay_error_names_the_affected_door_not_a_storage_location():
    source = Path(__file__).resolve().parents[1] / "public" / "js" / "almdina_ui.js"
    script = source.read_text(encoding="utf-8")
    assert 't("Location")' not in script
    assert 't("Affected piece")' in script
    assert 't("Problem location")' in script
    catalog = (Path(__file__).resolve().parents[1] / "translations" / "ar.csv").read_text(encoding="utf-8")
    assert "Affected piece,القطعة المعنية" in catalog
    assert "Problem location,موضع المشكلة" in catalog
