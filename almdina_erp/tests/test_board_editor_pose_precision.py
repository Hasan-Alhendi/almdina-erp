"""Saving a board-editor draft must not change geometry the user did not edit.

Draft locals and angles stay at four decimal places so the distribution
fingerprint is stable. Rebuild treats that quantum as storage, not as a move,
and a real edit is checked at the pose the draft will store.
"""

from __future__ import annotations

import copy
import unittest

from almdina_erp.almdina_erp.domain.cutting.board_editor_draft import (
    SYSTEM_PLAN_KERF_TOLERANCE_CM,
    SYSTEM_PLAN_KERF_TOLERANCE_MM,
    distribution_fingerprint,
    normalize_layout,
    quantize_draft_deg,
    quantize_draft_mm,
)
from almdina_erp.almdina_erp.domain.cutting.board_editor_draft_review import (
    _catalog,
    pose_normalized_layout,
    review_saved_draft,
)
from almdina_erp.almdina_erp.domain.cutting.board_editor_rotation import (
    preview_piece_rotation,
    validate_piece_rotation,
)
from almdina_erp.almdina_erp.domain.cutting.board_editor_session_edit import (
    _hole_kerf_conflict,
    _pair_conflict,
    piece_footprint_mm,
    validate_piece_drop,
)
from almdina_erp.almdina_erp.domain.cutting.dxf_geometry import EPSILON, polygon_distance
from almdina_erp.almdina_erp.domain.cutting.dxf_geometry_snapshot import (
    KERF_NUMERIC_TOLERANCE_MM,
)
from almdina_erp.almdina_erp.domain.cutting.dxf_topology import (
    PartGeometry,
    PlacedPartGeometry,
    material_layout_issues,
)
from almdina_erp.almdina_erp.domain.cutting.glass_opening_nesting import (
    _GEOMETRY_TOLERANCE_CM,
    layout_pair_fault,
)
from almdina_erp.tests.test_board_editor_draft_review import (
    boards,
    codes,
    draft,
    model,
    piece,
    rect,
    row,
)


def _poly(points):
    return tuple((float(point[0]), float(point[1])) for point in points)


def _gap(first, second):
    return polygon_distance(_poly(first), _poly(second))


def _layout(pieces, board_rows=None):
    return {"schema": 1, "pieces": pieces, "boards": board_rows or boards(1)}


def _posed(trusted, layout):
    normalized = normalize_layout(layout, _catalog(trusted))
    return pose_normalized_layout(normalized, trusted)


def _by_instance(posed):
    return {piece["piece_instance_id"]: piece for piece in posed["pieces"]}


class PosePrecisionTests(unittest.TestCase):
    def test_proven_exact_kerf_survives_four_decimal_save(self):
        x1, width, x2 = 0.00006, 100.00003, 104.00009
        outline_a = rect(x1, 0, width, 80)
        outline_b = rect(x2, 0, 100, 80)
        self.assertEqual(_gap(outline_a, outline_b), 4.0)
        trusted = model(
            [
                piece("pi-a", 1, x1, 0, width, 80, outline=outline_a),
                piece("pi-b", 2, x2, 0, 100, 80, outline=outline_b),
            ],
            kerf=4,
        )
        layout = _layout(
            [
                row("pi-a", quantize_draft_mm(x1), 0),
                row("pi-b", quantize_draft_mm(x2), 0),
            ]
        )
        result = review_saved_draft(draft(layout), trusted)
        self.assertTrue(result["ready"], codes(result))
        self.assertNotIn("kerf_clearance", codes(result))
        posed = _by_instance(_posed(trusted, layout))
        self.assertEqual(posed["pi-a"]["outline_mm"], outline_a)
        self.assertEqual(posed["pi-b"]["outline_mm"], outline_b)
        self.assertEqual(posed["pi-a"]["local_x_mm"], x1)
        self.assertEqual(posed["pi-b"]["local_x_mm"], x2)
        self.assertEqual(_gap(posed["pi-a"]["outline_mm"], posed["pi-b"]["outline_mm"]), 4.0)

    def test_unmoved_piece_keeps_outline_hole_reservation_curve_and_pivot(self):
        x, y = 12.345678, 7.890123
        outer = rect(x, y, 80.000079, 60)
        hole = rect(x + 10.000067, y + 8, 20, 15)
        ring = rect(x + 30.000021, y + 12, 10, 8)
        corner = [
            [x, y + 400],
            [x + 90.000033, y + 400],
            [x + 90.000033, y + 420],
            [x + 70, y + 440.000019],
            [x, y + 440.000019],
        ]
        ell = [
            [x + 400, y + 400],
            [x + 470.000027, y + 400],
            [x + 470.000027, y + 425],
            [x + 430, y + 425],
            [x + 430, y + 455.000041],
            [x + 400, y + 455.000041],
        ]
        instances = [
            piece("pi-regular", 1, x, y, 80.000079, 60, outline=outer),
            piece(
                "pi-glass",
                2,
                x + 400,
                y,
                80,
                60,
                outline=rect(x + 400, y, 80, 60),
                hole=[[point[0] + 400, point[1]] for point in hole],
                piece_type="Glass",
            ),
            piece(
                "pi-special",
                3,
                x + 800,
                y,
                100.000013,
                90,
                outline=rect(x + 800, y, 90, 80),
                piece_type="Special",
            ),
            piece("pi-corner", 4, x, y + 400, 90.000033, 40.000019, outline=corner, piece_type="Clipped Corner"),
            piece("pi-ell", 5, x + 400, y + 400, 70.000027, 55.000041, outline=ell, piece_type="L Shape"),
            piece("pi-curve", 6, x + 800, y + 400, 40.000061, 20, outline=rect(x + 800, y + 400, 40.000061, 20)),
        ]
        trusted_pieces = dict(instances)
        trusted_pieces["pi-glass"]["opening_rings_mm"] = [
            [[point[0] + 400, point[1]] for point in ring]
        ]
        trusted_pieces["pi-special"]["reserves_blank"] = True
        trusted_pieces["pi-curve"]["manufacturing"] = {
            "schema_version": 1,
            "loops": [
                {
                    "role": "outer",
                    "closed": False,
                    "segments": [
                        {
                            "kind": "line",
                            "start": [x + 800, y + 400],
                            "end": [x + 840.000061, y + 405],
                        }
                    ],
                }
            ],
        }
        trusted = model(list(trusted_pieces.items()), kerf=4)
        layout = _layout(
            [
                row(instance, quantize_draft_mm(info["local_x_mm"]), quantize_draft_mm(info["local_y_mm"]))
                for instance, info in trusted["pieces"].items()
            ]
        )
        posed = _by_instance(_posed(trusted, layout))
        for instance, info in trusted["pieces"].items():
            saved = posed[instance]
            self.assertEqual(saved["outline_mm"], info["outline_mm"])
            self.assertEqual(saved["local_x_mm"], info["local_x_mm"])
            self.assertEqual(saved["local_y_mm"], info["local_y_mm"])
            self.assertEqual(saved["glass_hole_local_mm"], info.get("glass_hole_local_mm"))
            self.assertEqual(saved.get("opening_rings_mm") or [], info.get("opening_rings_mm") or [])
            if info.get("reserves_blank"):
                self.assertEqual(saved["reservation_mm"][0][0], info["local_x_mm"])
                self.assertEqual(saved["reservation_mm"][0][1], info["local_y_mm"])
            if info.get("manufacturing"):
                segment = saved["base_manufacturing"]["loops"][0]["segments"][0]
                self.assertEqual(list(segment["start"]), [x + 800, y + 400])
            if info.get("reserves_blank"):
                anchor = saved["reservation_mm"]
            else:
                anchor = info["outline_mm"]
            xs = [point[0] for point in anchor]
            ys = [point[1] for point in anchor]
            self.assertEqual(saved["pivot_mm"]["x"], (min(xs) + max(xs)) / 2.0)
            self.assertEqual(saved["pivot_mm"]["y"], (min(ys) + max(ys)) / 2.0)
        reviewed = review_saved_draft(draft(layout), trusted)
        self.assertTrue(reviewed["ready"], codes(reviewed))

    def test_real_move_is_saved_at_the_checked_quantum(self):
        trusted_piece = {
            "piece_key": "instance:a",
            "piece_instance_id": "pi-a",
            "piece_id": 1,
            "sheet_no": 1,
            "local_x_mm": 0.00006,
            "local_y_mm": 0.0,
            "outline_mm": rect(0.00006, 0, 100, 80),
            "editable": True,
            "distribution": "active",
            "piece_type": "Regular",
        }
        boards_by_key = {
            "1": {
                "sheet_no": 1,
                "origin_x_mm": 0,
                "origin_y_mm": 0,
                "trim_x_mm": 0,
                "trim_y_mm": 0,
                "usable_width_mm": 2000,
                "usable_length_mm": 2000,
                "width_mm": 2000,
                "height_mm": 2000,
            }
        }
        decision = validate_piece_drop(
            piece=trusted_piece,
            pieces={"instance:a": trusted_piece},
            boards=boards_by_key,
            world_x_mm=50.00006,
            world_y_mm=0,
            kerf_mm=4,
        )
        self.assertTrue(decision["ok"], decision)
        quantum = quantize_draft_mm(50.00006) - quantize_draft_mm(0.00006)
        self.assertEqual(decision["delta_x_mm"], quantum)
        self.assertEqual(decision["local_x_mm"], 0.00006 + quantum)
        trusted = model(
            [piece("pi-a", 1, 0.00006, 0, 100, 80, outline=rect(0.00006, 0, 100, 80))],
            kerf=4,
        )
        layout = _layout([row("pi-a", quantize_draft_mm(decision["local_x_mm"]), 0)])
        posed = _by_instance(_posed(trusted, layout))["pi-a"]
        self.assertEqual(posed["local_x_mm"], decision["local_x_mm"])
        self.assertEqual(posed["outline_mm"][0][0], decision["local_x_mm"])

    def test_sub_quantum_drop_does_not_invent_a_move(self):
        piece_row = {
            "piece_key": "instance:a",
            "piece_instance_id": "pi-a",
            "piece_id": 1,
            "sheet_no": 1,
            "local_x_mm": 0.00006,
            "local_y_mm": 0.0,
            "outline_mm": rect(0.00006, 0, 100, 80),
            "editable": True,
            "distribution": "active",
            "piece_type": "Regular",
        }
        boards_by_key = {
            "1": {
                "origin_x_mm": 0,
                "origin_y_mm": 0,
                "trim_x_mm": 0,
                "trim_y_mm": 0,
                "usable_width_mm": 2000,
                "usable_length_mm": 2000,
                "width_mm": 2000,
                "height_mm": 2000,
            }
        }
        decision = validate_piece_drop(
            piece=piece_row,
            pieces={"instance:a": piece_row},
            boards=boards_by_key,
            world_x_mm=0.00009,
            world_y_mm=0,
            kerf_mm=4,
        )
        self.assertTrue(decision["ok"], decision)
        self.assertEqual(decision["delta_x_mm"], 0.0)
        self.assertEqual(decision["local_x_mm"], 0.00006)

    def test_repeated_save_does_not_accumulate_drift(self):
        x1, width, x2 = 0.00006, 100.00003, 104.00009
        trusted = model(
            [
                piece("pi-a", 1, x1, 0, width, 80, outline=rect(x1, 0, width, 80)),
                piece("pi-b", 2, x2, 0, 100, 80, outline=rect(x2, 0, 100, 80)),
            ],
            kerf=4,
        )
        layout = _layout(
            [
                row("pi-a", quantize_draft_mm(x1), 0),
                row("pi-b", quantize_draft_mm(x2), 0),
            ]
        )
        fingerprint = distribution_fingerprint(normalize_layout(layout, _catalog(trusted)))
        for _ in range(100):
            posed = _by_instance(_posed(trusted, layout))
            self.assertEqual(posed["pi-a"]["outline_mm"][0][0], x1)
            self.assertEqual(posed["pi-b"]["outline_mm"][0][0], x2)
            self.assertEqual(_gap(posed["pi-a"]["outline_mm"], posed["pi-b"]["outline_mm"]), 4.0)
            layout = _layout(
                [
                    row(
                        "pi-a",
                        quantize_draft_mm(posed["pi-a"]["local_x_mm"]),
                        quantize_draft_mm(posed["pi-a"]["local_y_mm"]),
                    ),
                    row(
                        "pi-b",
                        quantize_draft_mm(posed["pi-b"]["local_x_mm"]),
                        quantize_draft_mm(posed["pi-b"]["local_y_mm"]),
                    ),
                ]
            )
            self.assertEqual(
                distribution_fingerprint(normalize_layout(layout, _catalog(trusted))),
                fingerprint,
            )

    def test_reopen_after_pose_keeps_the_same_outline(self):
        x1, width, x2 = 0.00006, 100.00003, 104.00009
        trusted = model(
            [
                piece("pi-a", 1, x1, 0, width, 80, outline=rect(x1, 0, width, 80)),
                piece("pi-b", 2, x2, 0, 100, 80, outline=rect(x2, 0, 100, 80)),
            ],
            kerf=4,
        )
        layout = _layout(
            [row("pi-a", quantize_draft_mm(x1), 0), row("pi-b", quantize_draft_mm(x2), 0)]
        )
        first = _by_instance(_posed(trusted, layout))
        reopened = model(
            [
                piece(
                    "pi-a",
                    1,
                    first["pi-a"]["local_x_mm"],
                    0,
                    width,
                    80,
                    outline=first["pi-a"]["outline_mm"],
                ),
                piece(
                    "pi-b",
                    2,
                    first["pi-b"]["local_x_mm"],
                    0,
                    100,
                    80,
                    outline=first["pi-b"]["outline_mm"],
                ),
            ],
            kerf=4,
        )
        again = _by_instance(
            _posed(
                reopened,
                _layout(
                    [
                        row("pi-a", quantize_draft_mm(first["pi-a"]["local_x_mm"]), 0),
                        row("pi-b", quantize_draft_mm(first["pi-b"]["local_x_mm"]), 0),
                    ]
                ),
            )
        )
        self.assertEqual(again["pi-a"]["outline_mm"], first["pi-a"]["outline_mm"])
        self.assertEqual(again["pi-b"]["outline_mm"], first["pi-b"]["outline_mm"])
        self.assertTrue(review_saved_draft(draft(layout), reopened)["ready"])

    def test_cross_sheet_move_still_changes_sheet(self):
        trusted = model(
            [piece("pi-a", 1, 10, 20, 100, 80, outline=rect(10, 20, 100, 80))],
            sheets={
                1: {"resource_kind": "FULL_BOARD", "usable_width_mm": 1200, "usable_length_mm": 2400},
                2: {"resource_kind": "FULL_BOARD", "usable_width_mm": 1200, "usable_length_mm": 2400},
            },
            kerf=4,
        )
        layout = _layout(
            [row("pi-a", 10, 20, sheet=2)],
            [
                {"sheet_no": 1, "origin_x_mm": 0, "origin_y_mm": 0, "user_moved": True},
                {"sheet_no": 2, "origin_x_mm": 3000, "origin_y_mm": 0, "user_moved": True},
            ],
        )
        posed = _by_instance(_posed(trusted, layout))["pi-a"]
        self.assertEqual(posed["sheet_no"], 2)
        self.assertEqual(posed["outline_mm"], rect(10, 20, 100, 80))
        self.assertEqual(posed["local_x_mm"], 10)

    def test_real_short_gap_stays_rejected(self):
        trusted = model(
            [
                piece("pi-a", 1, 0, 0, 100, 80),
                piece("pi-b", 2, 200, 0, 100, 80),
            ],
            kerf=4,
        )
        layout = _layout([row("pi-a", 0, 0), row("pi-b", 102, 0)])
        self.assertIn("kerf_clearance", codes(review_saved_draft(draft(layout), trusted)))

    def test_quantized_rotation_is_the_pose_that_is_checked(self):
        raw = 0.00006
        stored = quantize_draft_deg(raw)
        self.assertEqual(stored, 0.0001)
        width, height = 100.0, 80.0
        base = _rotation_session(width, height, neighbor_x=5000)
        raw_preview = preview_piece_rotation(base, piece_key="instance:a", rotation_deg=raw)
        raw_points = piece_footprint_mm(raw_preview["pieces"]["instance:a"])["points"]
        neighbor_at_raw = max(point[0] for point in raw_points) + 4.0
        exact_raw = _rotation_session(width, height, neighbor_x=neighbor_at_raw)
        stored_preview = preview_piece_rotation(
            exact_raw, piece_key="instance:a", rotation_deg=stored
        )
        stored_points = piece_footprint_mm(stored_preview["pieces"]["instance:a"])["points"]
        neighbor = piece_footprint_mm(exact_raw["pieces"]["instance:b"])["points"]
        self.assertLess(_gap(stored_points, neighbor), 4.0)
        rejected = validate_piece_rotation(exact_raw, piece_key="instance:a", rotation_deg=raw)
        self.assertFalse(rejected["ok"])
        self.assertEqual(rejected["code"], "kerf_clearance")

        stored_only = preview_piece_rotation(base, piece_key="instance:a", rotation_deg=stored)
        stored_edge = max(
            point[0] for point in piece_footprint_mm(stored_only["pieces"]["instance:a"])["points"]
        )
        exact_stored = _rotation_session(width, height, neighbor_x=stored_edge + 4.0)
        accepted = validate_piece_rotation(
            exact_stored, piece_key="instance:a", rotation_deg=raw
        )
        self.assertTrue(accepted["ok"], accepted)
        self.assertEqual(accepted["rotation_deg"], stored)
        accepted_preview = preview_piece_rotation(
            exact_stored, piece_key="instance:a", rotation_deg=accepted["rotation_deg"]
        )
        accepted_points = piece_footprint_mm(accepted_preview["pieces"]["instance:a"])["points"]
        neighbor_points = piece_footprint_mm(exact_stored["pieces"]["instance:b"])["points"]
        self.assertGreaterEqual(_gap(accepted_points, neighbor_points), 4.0)

    def test_cardinal_rotation_is_unchanged_by_the_quantum(self):
        session = _rotation_session(120, 80, neighbor_x=5000)
        decision = validate_piece_rotation(session, piece_key="instance:a", rotation_deg=37)
        self.assertTrue(decision["ok"], decision)
        self.assertEqual(decision["rotation_deg"], 37)

    def test_fingerprint_ignores_only_the_storage_quantum(self):
        trusted = model([piece("pi-a", 1, 0, 0, 100, 80)], kerf=4)
        fine = _layout([row("pi-a", 10.00006, 4.00004)])
        near = _layout([row("pi-a", 10.00009, 4.00001)])
        moved = _layout([row("pi-a", 10.0002, 4)])
        catalog = _catalog(trusted)
        self.assertEqual(
            distribution_fingerprint(normalize_layout(fine, catalog)),
            distribution_fingerprint(normalize_layout(near, catalog)),
        )
        self.assertNotEqual(
            distribution_fingerprint(normalize_layout(fine, catalog)),
            distribution_fingerprint(normalize_layout(moved, catalog)),
        )


    def test_half_even_quantum_matches_python_round(self):
        cases = (
            (0.00005, 0.0001),
            (-0.00005, -0.0001),
            (2.00005, 2.0),
            (-2.00005, -2.0),
            (10.00005, 10.0),
            (-10.00005, -10.0),
            (1.00005, 1.0001),
            (-1.00005, -1.0001),
            (104.00005, 104.0001),
            (-104.00005, -104.0001),
            (-90.00005, -90.0001),
            (180.00005, 180.0),
            (-180.00005, -180.0),
            (359.99995, 360.0),
            (0.00025, 0.0003),
            (-0.00025, -0.0003),
            (2.00006, 2.0001),
            (-0.00004, 0.0),
        )
        for raw, expected in cases:
            self.assertEqual(quantize_draft_mm(raw), expected, raw)
            self.assertEqual(quantize_draft_deg(raw), expected, raw)

    def test_halfway_unmoved_local_stays_when_draft_uses_python_quantum(self):
        trusted = model(
            [piece("pi-a", 1, 2.00005, 0, 100, 80, outline=rect(2.00005, 0, 100, 80))],
            kerf=4,
        )
        layout = _layout([row("pi-a", quantize_draft_mm(2.00005), 0)])
        self.assertEqual(layout["pieces"][0]["local_x_mm"], 2.0)
        posed = _by_instance(_posed(trusted, layout))["pi-a"]
        self.assertEqual(posed["local_x_mm"], 2.00005)
        self.assertEqual(posed["outline_mm"][0][0], 2.00005)
        reviewed = review_saved_draft(draft(layout), trusted)
        self.assertTrue(reviewed["ready"], codes(reviewed))

    def test_one_quantum_move_is_kept(self):
        piece_row = {
            "piece_key": "instance:a",
            "piece_instance_id": "pi-a",
            "piece_id": 1,
            "sheet_no": 1,
            "local_x_mm": 0.00006,
            "local_y_mm": 0.0,
            "outline_mm": rect(0.00006, 0, 100, 80),
            "editable": True,
            "distribution": "active",
            "piece_type": "Regular",
        }
        boards_by_key = {
            "1": {
                "origin_x_mm": 0,
                "origin_y_mm": 0,
                "trim_x_mm": 0,
                "trim_y_mm": 0,
                "usable_width_mm": 2000,
                "usable_length_mm": 2000,
                "width_mm": 2000,
                "height_mm": 2000,
            }
        }
        decision = validate_piece_drop(
            piece=piece_row,
            pieces={"instance:a": piece_row},
            boards=boards_by_key,
            world_x_mm=0.00016,
            world_y_mm=0,
            kerf_mm=4,
        )
        self.assertTrue(decision["ok"], decision)
        self.assertEqual(decision["delta_x_mm"], 0.0001)
        self.assertEqual(decision["local_x_mm"], 0.00016)

    def test_shared_translation_keeps_exact_kerf_gap(self):
        x1, width, x2 = 0.00008, 100.00001, 104.00009
        outline_a = rect(x1, 0, width, 80)
        outline_b = rect(x2, 0, 100, 80)
        self.assertEqual(_gap(outline_a, outline_b), 4.0)
        shift_a = quantize_draft_mm(x1 + 20) - quantize_draft_mm(x1)
        shift_b = quantize_draft_mm(x2 + 20) - quantize_draft_mm(x2)
        self.assertEqual(shift_a, 20.0)
        self.assertEqual(shift_b, 20.0)
        trusted = model(
            [
                piece("pi-a", 1, x1, 0, width, 80, outline=outline_a),
                piece("pi-b", 2, x2, 0, 100, 80, outline=outline_b),
            ],
            kerf=4,
        )
        layout = _layout(
            [
                row("pi-a", quantize_draft_mm(x1 + 20), 0),
                row("pi-b", quantize_draft_mm(x2 + 20), 0),
            ]
        )
        result = review_saved_draft(draft(layout), trusted)
        self.assertTrue(result["ready"], codes(result))
        posed = _by_instance(_posed(trusted, layout))
        self.assertEqual(posed["pi-a"]["local_x_mm"], x1 + 20)
        self.assertEqual(posed["pi-b"]["local_x_mm"], x2 + 20)
        self.assertEqual(_gap(posed["pi-a"]["outline_mm"], posed["pi-b"]["outline_mm"]), 4.0)


class ClearancePolicyTests(unittest.TestCase):
    def test_numeric_tolerances_are_unchanged(self):
        self.assertEqual(EPSILON, 1e-9)
        self.assertEqual(_GEOMETRY_TOLERANCE_CM, 1e-7)
        self.assertEqual(KERF_NUMERIC_TOLERANCE_MM, 0.1)
        from almdina_erp.almdina_erp.services.dxf_export_service import (
            DXF_KERF_NUMERIC_TOLERANCE_CM,
        )
        from almdina_erp.almdina_erp.services.dxf_import_service import (
            KERF_NUMERIC_TOLERANCE_MM as IMPORT_KERF_MM,
        )

        self.assertEqual(IMPORT_KERF_MM, 0.1)
        self.assertEqual(DXF_KERF_NUMERIC_TOLERANCE_CM, 0.01)
        import inspect

        from almdina_erp.almdina_erp.domain.cutting.evaluation import validate_plan

        self.assertEqual(
            inspect.signature(validate_plan).parameters["tolerance"].default,
            SYSTEM_PLAN_KERF_TOLERANCE_CM,
        )
        self.assertEqual(
            inspect.signature(material_layout_issues).parameters["numeric_tolerance"].default,
            0.0,
        )
        self.assertEqual(SYSTEM_PLAN_KERF_TOLERANCE_MM, _GEOMETRY_TOLERANCE_CM * 10)

    def test_editor_drop_matches_system_plan_kerf_boundary(self):
        def leaf(key, piece_id, x):
            return {
                "piece_key": key,
                "piece_instance_id": key,
                "piece_id": piece_id,
                "sheet_no": 1,
                "local_x_mm": x,
                "local_y_mm": 0.0,
                "outline_mm": rect(x, 0, 100, 80),
                "editable": True,
                "distribution": "active",
                "piece_type": "Regular",
            }

        boards_by_key = {
            "1": {
                "origin_x_mm": 0,
                "origin_y_mm": 0,
                "trim_x_mm": 0,
                "trim_y_mm": 0,
                "usable_width_mm": 5000,
                "usable_length_mm": 5000,
                "width_mm": 5000,
                "height_mm": 5000,
            }
        }
        left = leaf("a", 1, 0)
        right = leaf("b", 2, 104.999999)
        decision = validate_piece_drop(
            piece=right,
            pieces={"a": left, "b": right},
            boards=boards_by_key,
            world_x_mm=104.999999,
            world_y_mm=0,
            kerf_mm=5,
        )
        self.assertTrue(decision["ok"], decision)

        short = leaf("b", 2, 104.99999)
        rejected = validate_piece_drop(
            piece=short,
            pieces={"a": left, "b": short},
            boards=boards_by_key,
            world_x_mm=104.99999,
            world_y_mm=0,
            kerf_mm=5,
        )
        self.assertFalse(rejected["ok"])
        self.assertEqual(rejected["code"], "kerf_clearance")

    def test_each_path_keeps_its_current_verdict(self):
        expected = {
            5.1: (None, None, None, None),
            5.0: (None, None, None, None),
            4.9999999: (None, None, None, None),
            4.999999: (None, None, None, None),
            4.99999: ("kerf", "PART_CLEARANCE_VIOLATION", None, "kerf_clearance"),
            4.95: ("kerf", "PART_CLEARANCE_VIOLATION", None, "kerf_clearance"),
            4.9: ("kerf", "PART_CLEARANCE_VIOLATION", None, "kerf_clearance"),
            4.89: (
                "kerf",
                "PART_CLEARANCE_VIOLATION",
                "PART_CLEARANCE_VIOLATION",
                "kerf_clearance",
            ),
            4.0: (
                "kerf",
                "PART_CLEARANCE_VIOLATION",
                "PART_CLEARANCE_VIOLATION",
                "kerf_clearance",
            ),
            0.0: (
                "kerf",
                "PART_CLEARANCE_VIOLATION",
                "PART_CLEARANCE_VIOLATION",
                "kerf_clearance",
            ),
            -1.0: (
                "overlap",
                "MATERIAL_FOOTPRINT_OVERLAP",
                "MATERIAL_FOOTPRINT_OVERLAP",
                "piece_overlap",
            ),
        }
        for gap, verdict in expected.items():
            system, copy_code, dxf_code, editor = _policy_verdicts(gap)
            self.assertEqual((system, copy_code, dxf_code, editor), verdict, gap)

    def test_layout_function_default_still_rejects_the_system_slack_window(self):
        issues = material_layout_issues(
            _gap_parts(4.999999),
            required_clearance=5,
        )
        self.assertEqual(issues[0]["code"], "PART_CLEARANCE_VIOLATION")

    def test_copy_review_accepts_system_slack_and_rejects_a_real_shortfall(self):
        accepted = review_saved_draft(*_review_pair(4.999999))
        self.assertTrue(accepted["ready"], codes(accepted))
        rejected = review_saved_draft(*_review_pair(4.99999))
        self.assertFalse(rejected["ready"])
        self.assertIn("kerf_clearance", codes(rejected))

    def test_zero_kerf_touch_is_not_imported_from_system_edge_gap(self):
        editor = _pair_conflict(_footprint(rect(0, 0, 100, 80)), _footprint(rect(100, 0, 100, 80)), kerf_mm=0)
        copy = material_layout_issues(_gap_parts(0), required_clearance=0, numeric_tolerance=SYSTEM_PLAN_KERF_TOLERANCE_MM)
        system = layout_pair_fault(
            {"id": 1, "x": 0, "y": 0, "w": 10, "h": 8, "piece_type": "Regular"},
            {"id": 2, "x": 10, "y": 0, "w": 10, "h": 8, "piece_type": "Regular"},
            kerf_cm=0,
        )
        self.assertIsNone(editor)
        self.assertEqual(copy, [])
        self.assertEqual(system, "kerf")

    def test_same_non_rect_geometry_matches_system_editor_and_copy(self):
        cases = (
            ("l-side", lambda gap: (_l_cm(0), _l_cm(20 + gap))),
            ("l-notch", lambda gap: (_l_cm(0), _rect_cm(8 + gap, 10, 4, 4))),
            ("clipped", lambda gap: (_clipped_cm(0), _rect_cm(10 + gap, 0, 4, 4))),
            ("curve", lambda gap: (_bulge_cm(0), _bulge_cm(10 + gap))),
            ("rotated", lambda gap: (_diamond_cm(0), _rect_cm(8 + gap, 2, 4, 4))),
            ("mirrored", lambda gap: (_mirrored_l_cm(0), _rect_cm(20 + gap, 0, 4, 4))),
        )
        for name, build in cases:
            for gap_cm, accepted in (
                (0.51, True),
                (0.5, True),
                (0.49999999, True),
                (0.499999, False),
                (-0.1, False),
            ):
                with self.subTest(shape=name, gap_cm=gap_cm):
                    system, copy_code, editor = _shaped_verdicts_cm(*build(gap_cm))
                    self.assertEqual(system is None, accepted, system)
                    self.assertEqual(copy_code is None, accepted, copy_code)
                    self.assertEqual(editor is None, accepted, editor)

    def test_centimetre_ulp_at_the_slack_boundary_stays_below_one_picometre(self):
        """A binary undershoot of about 1e-15 cm can reject in the system only.

        The editor and the copy path still accept, because their millimetre
        comparison lands on the inclusive side of the same 1e-6 mm slack.
        """

        system, copy_code, editor = _shaped_verdicts_cm(_l_cm(0), _l_cm(20.4999999))
        distance = polygon_distance(_l_cm(0), _l_cm(20.4999999))
        shortfall = 0.5 - (distance + SYSTEM_PLAN_KERF_TOLERANCE_CM)
        self.assertEqual(system, "kerf")
        self.assertIsNone(copy_code)
        self.assertIsNone(editor)
        self.assertGreater(shortfall, 0)
        self.assertLess(shortfall, 1e-12)

    def test_reservation_footprint_uses_the_same_kerf_slack(self):
        reservation = rect(0, 0, 200, 200)
        neighbor = rect(204.999999, 0, 100, 80)
        footprint = piece_footprint_mm(
            {
                "reserves_blank": True,
                "reservation_mm": reservation,
                "outline_mm": rect(10, 10, 40, 40),
            }
        )
        self.assertEqual(footprint["bounds"]["w"], 200)
        self.assertIsNone(_pair_conflict(footprint, _footprint(neighbor), kerf_mm=5))
        short = rect(204.99999, 0, 100, 80)
        self.assertEqual(
            _pair_conflict(footprint, _footprint(short), kerf_mm=5),
            "kerf_clearance",
        )

    def test_hole_clearance_uses_the_same_kerf_slack(self):
        hole = rect(100, 100, 200, 200)
        guest = rect(104.999999, 140, 40, 40)
        self.assertIsNone(_hole_kerf_conflict(_footprint(guest), {"glass_hole_local_mm": hole}, 5))
        accepted = material_layout_issues(
            [
                PlacedPartGeometry("host", PartGeometry(_poly(rect(0, 0, 400, 400)), (_poly(hole),))),
                PlacedPartGeometry("guest", PartGeometry(_poly(guest), ())),
            ],
            required_clearance=5,
            numeric_tolerance=SYSTEM_PLAN_KERF_TOLERANCE_MM,
        )
        self.assertEqual(accepted, [])
        tight = rect(104.99999, 140, 40, 40)
        self.assertEqual(
            _hole_kerf_conflict(_footprint(tight), {"glass_hole_local_mm": hole}, 5),
            "kerf_clearance",
        )


def _policy_verdicts(gap):
    width, height, kerf = 100.0, 80.0, 5.0
    outline_a = rect(0, 0, width, height)
    outline_b = rect(width + gap, 0, width, height)
    parts = [
        PlacedPartGeometry("a", PartGeometry(_poly(outline_a), ())),
        PlacedPartGeometry("b", PartGeometry(_poly(outline_b), ())),
    ]
    copy_issues = material_layout_issues(
        parts,
        required_clearance=kerf,
        numeric_tolerance=SYSTEM_PLAN_KERF_TOLERANCE_MM,
    )
    dxf_issues = material_layout_issues(
        parts,
        required_clearance=kerf,
        numeric_tolerance=KERF_NUMERIC_TOLERANCE_MM,
    )
    editor = _pair_conflict(_footprint(outline_a), _footprint(outline_b), kerf_mm=kerf)
    system = layout_pair_fault(
        {"id": 1, "x": 0, "y": 0, "w": width / 10.0, "h": height / 10.0, "piece_type": "Regular"},
        {
            "id": 2,
            "x": (width + gap) / 10.0,
            "y": 0,
            "w": width / 10.0,
            "h": height / 10.0,
            "piece_type": "Regular",
        },
        kerf_cm=kerf / 10.0,
    )
    return (
        system,
        copy_issues[0]["code"] if copy_issues else None,
        dxf_issues[0]["code"] if dxf_issues else None,
        editor,
    )


def _gap_parts(gap):
    outline_b = rect(100 + gap, 0, 100, 80)
    return [
        PlacedPartGeometry("a", PartGeometry(_poly(rect(0, 0, 100, 80)), ())),
        PlacedPartGeometry("b", PartGeometry(_poly(outline_b), ())),
    ]


def _review_pair(gap):
    x2 = 100 + gap
    trusted = model(
        [
            piece("pi-a", 1, 0, 0, 100, 80, outline=rect(0, 0, 100, 80)),
            piece("pi-b", 2, x2, 0, 100, 80, outline=rect(x2, 0, 100, 80)),
        ],
        kerf=5,
    )
    layout = _layout([row("pi-a", 0, 0), row("pi-b", x2, 0)])
    return draft(layout), trusted


def _rect_cm(x, y, w, h):
    return ((x, y), (x + w, y), (x + w, y + h), (x, y + h))


def _l_cm(origin_x):
    x = float(origin_x)
    return (
        (x, 0),
        (x + 20, 0),
        (x + 20, 8),
        (x + 8, 8),
        (x + 8, 16),
        (x, 16),
    )


def _clipped_cm(origin_x):
    x = float(origin_x)
    return ((x, 0), (x + 10, 0), (x + 10, 5), (x + 7, 8), (x, 8))


def _bulge_cm(origin_x):
    x = float(origin_x)
    return (
        (x, 2),
        (x + 3, 0),
        (x + 7, 0),
        (x + 10, 2),
        (x + 10, 6),
        (x + 7, 8),
        (x + 3, 8),
        (x, 6),
    )


def _diamond_cm(origin_x):
    x = float(origin_x)
    return ((x, 4), (x + 4, 0), (x + 8, 4), (x + 4, 8))


def _mirrored_l_cm(origin_x):
    x = float(origin_x)
    return ((x + 20, 0), (x, 0), (x, 8), (x + 12, 8), (x + 12, 16), (x + 20, 16))


def _cm_piece(points, piece_id):
    xs = [point[0] for point in points]
    ys = [point[1] for point in points]
    return {
        "id": piece_id,
        "piece_type": "Regular",
        "x": min(xs),
        "y": min(ys),
        "w": max(xs) - min(xs),
        "h": max(ys) - min(ys),
        "placement_outline_cm": points,
    }


def _shaped_verdicts_cm(first_cm, second_cm):
    first_mm = tuple((point[0] * 10.0, point[1] * 10.0) for point in first_cm)
    second_mm = tuple((point[0] * 10.0, point[1] * 10.0) for point in second_cm)
    system = layout_pair_fault(
        _cm_piece(first_cm, 1),
        _cm_piece(second_cm, 2),
        kerf_cm=0.5,
    )
    issues = material_layout_issues(
        [
            PlacedPartGeometry("a", PartGeometry(first_mm, ())),
            PlacedPartGeometry("b", PartGeometry(second_mm, ())),
        ],
        required_clearance=5,
        numeric_tolerance=SYSTEM_PLAN_KERF_TOLERANCE_MM,
    )
    editor = _pair_conflict(_footprint(first_mm), _footprint(second_mm), kerf_mm=5)
    return system, issues[0]["code"] if issues else None, editor


def _footprint(points):
    xs = [point[0] for point in points]
    ys = [point[1] for point in points]
    return {
        "kind": "polygon",
        "points": [[point[0], point[1]] for point in points],
        "bounds": {
            "x": min(xs),
            "y": min(ys),
            "w": max(xs) - min(xs),
            "h": max(ys) - min(ys),
        },
    }


def _rotation_session(width, height, neighbor_x):
    outline = rect(500, 500, width, height)
    neighbor = rect(neighbor_x, 500, 100, height)
    return {
        "boards": {
            "1": {
                "sheet_no": 1,
                "origin_x_mm": 0,
                "origin_y_mm": 0,
                "trim_x_mm": 0,
                "trim_y_mm": 0,
                "width_mm": 20000,
                "height_mm": 20000,
                "usable_width_mm": 20000,
                "usable_length_mm": 20000,
            }
        },
        "pieces": {
            "instance:a": {
                "piece_key": "instance:a",
                "piece_id": 1,
                "piece_instance_id": "a",
                "sheet_no": 1,
                "local_x_mm": 500,
                "local_y_mm": 500,
                "outline_mm": outline,
                "base_outline_mm": copy.deepcopy(outline),
                "pivot_mm": {"x": 500 + width / 2.0, "y": 500 + height / 2.0},
                "entry_pivot_mm": {"x": 500 + width / 2.0, "y": 500 + height / 2.0},
                "rotation_deg": 0,
                "editable": True,
                "allow_rotation": True,
                "allow_rotation_proven": True,
                "piece_type": "Regular",
                "distribution": "active",
                "apply_rotated_to_geometry": False,
                "source_orientation_applied": True,
            },
            "instance:b": {
                "piece_key": "instance:b",
                "piece_id": 2,
                "piece_instance_id": "b",
                "sheet_no": 1,
                "local_x_mm": neighbor_x,
                "local_y_mm": 500,
                "outline_mm": neighbor,
                "base_outline_mm": copy.deepcopy(neighbor),
                "pivot_mm": {"x": neighbor_x + 50, "y": 500 + height / 2.0},
                "rotation_deg": 0,
                "editable": True,
                "allow_rotation": True,
                "allow_rotation_proven": True,
                "piece_type": "Regular",
                "distribution": "active",
            },
        },
        "kerf_mm": 4,
    }


if __name__ == "__main__":
    unittest.main()
