from almdina_erp.almdina_erp.domain.cutting.sheet_edge_trim import (
    physical_edge_margins_mm,
    resolved_sheet_trim_cm,
)
import pytest

from almdina_erp.almdina_erp.domain.cutting.dxf_geometry_snapshot import DxfGeometrySnapshotError


@pytest.mark.parametrize("axis", ["x", "y"])
@pytest.mark.parametrize("scope", ["sheet", "plan"])
def test_equal_full_and_usable_proves_zero_trim_when_applied_is_missing(axis, scope):
    sheet = {"full_width_cm": 122, "usable_width_cm": 122,
             "full_length_cm": 244, "usable_length_cm": 244}
    plan = {"trim_cm": 0.5}
    if scope == "plan":
        plan.update(full_board_width_cm=122, usable_board_width_cm=122,
                    full_board_length_cm=244, usable_board_length_cm=244)
        sheet = {}
    assert resolved_sheet_trim_cm(sheet, plan, axis=axis) == 0


@pytest.mark.parametrize("axis", ["x", "y"])
@pytest.mark.parametrize("scope", ["sheet", "plan"])
def test_usable_larger_than_full_cannot_fall_back_to_preferred_trim(axis, scope):
    sheet = {"full_width_cm": 122, "usable_width_cm": 123,
             "full_length_cm": 244, "usable_length_cm": 245}
    plan = {"trim_cm": 0.5}
    if scope == "plan":
        plan.update(full_board_width_cm=122, usable_board_width_cm=123,
                    full_board_length_cm=244, usable_board_length_cm=245)
        sheet = {}
    with pytest.raises(DxfGeometrySnapshotError):
        resolved_sheet_trim_cm(sheet, plan, axis=axis)


def test_missing_sheet_trim_is_recovered_from_usable_width_not_plan_zero():
    sheet = {
        "full_width_cm": 122,
        "full_length_cm": 244,
        "usable_width_cm": 121,
        "usable_length_cm": 243,
        "pieces": [
            {"x": 0, "y": 203, "w": 40, "h": 40},
            {"x": 40.3, "y": 203, "w": 40, "h": 40},
            {"x": 80.6, "y": 203, "w": 40, "h": 40},
        ],
    }
    plan = {
        "applied_trim_width_cm": 0,
        "applied_trim_length_cm": 0,
        "trim_cm": 0.5,
        "full_board_width_cm": 122,
        "full_board_length_cm": 244,
        "usable_board_width_cm": 122,
        "usable_board_length_cm": 244,
    }

    assert resolved_sheet_trim_cm(sheet, plan, axis="x") == 0.5
    assert resolved_sheet_trim_cm(sheet, plan, axis="y") == 0.5
    margins = physical_edge_margins_mm(sheet, plan)
    assert (margins["left"], margins["right"], margins["bottom"]) == (5, 9, 5)


def test_old_flush_snapshot_is_not_given_trim_without_recalculation():
    sheet = {
        "applied_trim_width_cm": 0,
        "applied_trim_length_cm": 0,
        "full_width_cm": 122,
        "full_length_cm": 244,
        "usable_width_cm": 122,
        "usable_length_cm": 244,
        "pieces": [
            {"x": 0, "y": 204, "w": 40, "h": 40},
            {"x": 40.3, "y": 204, "w": 40, "h": 40},
            {"x": 80.6, "y": 204, "w": 40, "h": 40},
        ],
    }
    plan = {"applied_trim_width_cm": 0, "applied_trim_length_cm": 0, "trim_cm": 0.5}

    assert resolved_sheet_trim_cm(sheet, plan, axis="x") == 0
    assert physical_edge_margins_mm(sheet, plan)["left"] == 0
    assert physical_edge_margins_mm(sheet, plan)["right"] == 14
