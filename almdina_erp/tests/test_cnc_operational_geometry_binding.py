"""CNC geometry lookup stays scoped to the approved sheet."""

from __future__ import annotations

import json

import frappe

from almdina_erp.almdina_erp.infrastructure.frappe import (
    cnc_operational_file_repository as repository,
)


def _stored_piece(*, piece_id: int, x_mm: float) -> dict:
    return {
        "id": piece_id,
        "piece_instance_id": "",
        "label": "duplicate",
        "x": x_mm / 10,
        "y": 2,
        "w": 10,
        "h": 20,
        "piece_type": "Regular",
        "geometry": {
            "schema_version": 1,
            "unit": "mm",
            "coordinate_space": "usable_sheet",
            "outer": [
                [x_mm, 20],
                [x_mm + 100, 20],
                [x_mm + 100, 220],
                [x_mm, 220],
            ],
            "holes": [],
        },
    }


def test_label_fallback_cannot_take_geometry_from_another_sheet(monkeypatch):
    snapshot = {
        "sheets": [
            {"sheet_no": 1, "pieces": [_stored_piece(piece_id=1, x_mm=10)]},
            {"sheet_no": 2, "pieces": [_stored_piece(piece_id=2, x_mm=500)]},
        ]
    }
    placed = frappe._dict(
        sheet_no=2,
        piece_id=999,
        piece_instance_id="",
        piece_label="duplicate",
        piece_type="Regular",
        original_width_cm=10,
        original_length_cm=20,
        width_mm=100,
        height_mm=200,
        x_mm=500,
        y_mm=20,
        rotated=0,
    )
    plan = frappe._dict(snapshot_json=json.dumps(snapshot), placed_pieces=[placed])
    monkeypatch.setattr(repository, "approved_plan_for_order", lambda _order: plan)

    [view] = repository.placed_piece_views(object())

    assert min(point[0] for point in view["geometry"]["outer"]) == 500
