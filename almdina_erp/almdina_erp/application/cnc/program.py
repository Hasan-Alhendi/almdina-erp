"""Compile one sheet program from the approved plan.

CUT_PATH centers use the approved kerf offset and are not accepted when the
selected tool diameter differs. Liner, handle recess, and rear groove reuse
the existing cutter-center toolpath when the approved piece has its mill
settings. This module does not nest, approve, or write a machine file.
"""

from __future__ import annotations

import math
from collections import Counter
from collections.abc import Mapping, Sequence
from dataclasses import replace
from typing import Any

from almdina_erp.almdina_erp.domain.cnc.operational_file import (
    OperationalFileError,
    _fingerprint,
    catalog_sheet,
)
from almdina_erp.almdina_erp.domain.cnc.operations import (
    CNC_OPERATIONS_BY_KEY,
    DEFAULT_MACHINING_ORDER,
    primary_operation_for_layer,
)
from almdina_erp.almdina_erp.domain.cnc.overlay_binding import (
    OverlayHost,
    bind_overlay_host,
)
from almdina_erp.almdina_erp.domain.cnc.perimeter import (
    PERIMETER_JOIN_CONNECTED,
    POINT_QUANTUM_MM,
    SHEET_PERIMETER_PATH_KEY,
    extract_connected_perimeter,
    normalize_perimeter_join_mode,
    polyline_segments,
    prefer_uploaded_perimeter_polyline,
    quantize_point,
    remaining_segments_after_perimeter,
    segment_edge_multiset,
    split_segments_at_vertices,
    undirected_edge,
)
from almdina_erp.almdina_erp.domain.cnc.program import (
    CncSourceEntity,
    build_board_program,
    chain_line_paths,
    keyed_source_vectors,
    program_payload,
    reverse_curves,
)
from almdina_erp.almdina_erp.domain.cnc.tool_preset import ToolPresetError, normalize_tool_preset
from almdina_erp.almdina_erp.domain.cutting.cutter_center_paths import (
    CutterCenterGeometryError,
    classify_saw_center_segments,
    cutter_center_from_manufacturing,
    cutter_center_paths,
    cutter_center_segments,
    merge_collinear_segments,
)
from almdina_erp.almdina_erp.domain.cutting.finished_piece_geometry import (
    resolve_finished_geometry_mm,
)
from almdina_erp.almdina_erp.domain.cutting.liner_geometry import (
    LinerGeometryError,
    LinerPiece,
    inverse_transform_point,
    liner_centerline_mm,
    liner_region_polygon_mm,
    piece_quarter_turns,
    sawn_liner_ends,
    transform_point,
)
from almdina_erp.almdina_erp.domain.cutting.machining_overlay import (
    generate_liner_set_toolpaths,
    generate_toolpath,
    machining_values,
)
from almdina_erp.almdina_erp.domain.cutting.tool_diameters import (
    LAYER_FIELDS,
    diameter_for_kind,
    diameters_for_record,
)
from almdina_erp.almdina_erp.domain.orders.extra_addons import EXTRA_OVERLAY_LAYER_BY_KIND
from almdina_erp.almdina_erp.domain.orders.liner_specs import DoorLinerError, door_liners_from_source


_BIND_TOLERANCE_MM = 0.25
_GENERATED = "generated"
_PRESENT = "uploaded_present"
_LEGACY = "uploaded_legacy"
_UNKNOWN = "uploaded_unknown"


def _number(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(number):
        return None
    return number


def _positive(value: Any) -> float | None:
    number = _number(value)
    if number is None or number <= 0:
        return None
    return number


def _has(source: Mapping[str, Any] | None, key: str) -> bool:
    return isinstance(source, Mapping) and key in source and source.get(key) is not None


def _sheet_record(snapshot: Mapping[str, Any], sheet_no: int) -> Mapping[str, Any]:
    sheets = snapshot.get("sheets")
    if isinstance(sheets, (str, bytes)) or not isinstance(sheets, Sequence):
        return {}
    for index, sheet in enumerate(sheets, start=1):
        if isinstance(sheet, Mapping) and int(sheet.get("sheet_no") or index) == int(sheet_no):
            return sheet
    return {}


def _trim_cm(snapshot: Mapping[str, Any], sheet: Mapping[str, Any], axis: str) -> float:
    trim_key = "applied_trim_width_cm" if axis == "x" else "applied_trim_length_cm"
    full_key = "full_width_cm" if axis == "x" else "full_length_cm"
    usable_key = "usable_width_cm" if axis == "x" else "usable_length_cm"
    plan_full_key = "full_board_width_cm" if axis == "x" else "full_board_length_cm"
    plan_usable_key = "usable_board_width_cm" if axis == "x" else "usable_board_length_cm"
    if _has(sheet, trim_key):
        return max(0.0, _number(sheet.get(trim_key)) or 0.0)
    sheet_full = _number(sheet.get(full_key)) or 0.0
    sheet_usable = _number(sheet.get(usable_key)) or 0.0
    if sheet_full > sheet_usable > 0:
        return (sheet_full - sheet_usable) / 2.0
    if _has(snapshot, trim_key):
        return max(0.0, _number(snapshot.get(trim_key)) or 0.0)
    plan_full = _number(snapshot.get(plan_full_key)) or 0.0
    plan_usable = _number(snapshot.get(plan_usable_key)) or 0.0
    if plan_full > plan_usable > 0:
        return (plan_full - plan_usable) / 2.0
    return max(0.0, _number(snapshot.get("trim_cm")) or 0.0)


def _sheet_size_mm(snapshot: Mapping[str, Any], sheet: Mapping[str, Any]) -> tuple[float | None, float | None]:
    width_cm = _positive(sheet.get("full_width_cm")) or _positive(snapshot.get("full_board_width_cm"))
    length_cm = _positive(sheet.get("full_length_cm")) or _positive(snapshot.get("full_board_length_cm"))
    return (
        None if width_cm is None else width_cm * 10.0,
        None if length_cm is None else length_cm * 10.0,
    )


def _kerf_mm(snapshot: Mapping[str, Any]) -> float | None | str:
    millimetres = _number(snapshot.get("kerf_mm")) if _has(snapshot, "kerf_mm") else None
    centimetres = _number(snapshot.get("kerf_cm")) if _has(snapshot, "kerf_cm") else None
    from_centimetres = None if centimetres is None else centimetres * 10.0
    if millimetres is not None and from_centimetres is not None and abs(millimetres - from_centimetres) > 0.05:
        return "conflict"
    chosen = millimetres if millimetres is not None else from_centimetres
    if chosen is None or chosen <= 0:
        return None
    return chosen


def _sheet_manufacturing_loops(
    piece: Mapping[str, Any],
    *,
    trim_x: float,
    trim_y: float,
    length_mm: float,
    hole_count: int,
) -> list[list[dict[str, Any]]]:
    geometry = piece.get("geometry") if isinstance(piece.get("geometry"), Mapping) else None
    loops = ((geometry or {}).get("manufacturing") or {}).get("loops") if isinstance(geometry, Mapping) else None
    if not isinstance(loops, list) or not loops:
        return []
    from almdina_erp.almdina_erp.domain.cutting.manufacturing_curves import map_loops

    def mapper(point: tuple[float, float]) -> tuple[float, float]:
        return (trim_x + float(point[0]), length_mm - trim_y - float(point[1]))

    mapped = map_loops(loops, mapper, reflection=True)
    outer = next((list(item.get("segments") or []) for item in mapped if item.get("role") != "hole"), [])
    holes = [list(item.get("segments") or []) for item in mapped if item.get("role") == "hole"]
    while len(holes) < hole_count:
        holes.append([])
    return [outer, *holes[:hole_count]]


def _to_sheet(points: Sequence[Sequence[float]], *, trim_x: float, trim_y: float, length_mm: float) -> list[tuple[float, float]] | None:
    converted: list[tuple[float, float]] = []
    for point in points:
        if isinstance(point, (str, bytes)) or len(point) < 2:
            return None
        x = _number(point[0])
        y = _number(point[1])
        if x is None or y is None:
            return None
        converted.append((trim_x + x, length_mm - trim_y - y))
    return converted


def _point_segment_distance(
    point: tuple[float, float],
    start: tuple[float, float],
    end: tuple[float, float],
) -> float:
    dx = end[0] - start[0]
    dy = end[1] - start[1]
    length_sq = dx * dx + dy * dy
    if length_sq <= 1e-12:
        return math.dist(point, start)
    ratio = ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / length_sq
    ratio = min(1.0, max(0.0, ratio))
    return math.dist(point, (start[0] + ratio * dx, start[1] + ratio * dy))


def _distance_to_ring(point: tuple[float, float], ring: Sequence[tuple[float, float]]) -> float:
    if len(ring) < 2:
        return math.inf
    count = len(ring)
    return min(
        _point_segment_distance(point, ring[index], ring[(index + 1) % count])
        for index in range(count)
    )


def _midpoint(points: Sequence[tuple[float, float]]) -> tuple[float, float]:
    if len(points) == 1:
        return points[0]
    total = sum(math.dist(start, end) for start, end in zip(points, points[1:]))
    target = total / 2.0
    walked = 0.0
    for start, end in zip(points, points[1:]):
        length = math.dist(start, end)
        if walked + length >= target and length > 0:
            ratio = (target - walked) / length
            return (start[0] + (end[0] - start[0]) * ratio, start[1] + (end[1] - start[1]) * ratio)
        walked += length
    return points[-1]


def _usable_geometry(geometry: Mapping[str, Any] | None) -> tuple[list[list[float]], list[list[list[float]]]] | str:
    if not isinstance(geometry, Mapping):
        return "finished_geometry_missing"
    if geometry.get("unit") not in (None, "", "mm") or geometry.get("coordinate_space") not in (
        None,
        "",
        "usable_sheet",
    ):
        return "geometry_invalid"
    outer = geometry.get("outer")
    if isinstance(outer, (str, bytes)) or not isinstance(outer, Sequence) or len(outer) < 3:
        return "finished_geometry_missing"
    holes = geometry.get("holes") or []
    if isinstance(holes, (str, bytes)) or not isinstance(holes, Sequence):
        return "geometry_invalid"
    return (
        [list(point) for point in outer],
        [[list(point) for point in hole] for hole in holes if isinstance(hole, Sequence)],
    )


def _finished_geometry_for_piece(piece: Mapping[str, Any]) -> tuple[list[list[float]], list[list[list[float]]]] | str:
    """Use stored geometry when valid; otherwise rebuild from approved placement."""

    stored = piece.get("geometry") if isinstance(piece.get("geometry"), Mapping) else None
    parsed = _usable_geometry(stored)
    if not isinstance(parsed, str):
        return parsed
    if parsed != "finished_geometry_missing":
        return parsed
    rebuilt = resolve_finished_geometry_mm(
        stored_geometry=None,
        piece=piece,
        stored_piece=piece,
    )
    if rebuilt is None:
        return "finished_geometry_missing"
    return _usable_geometry(rebuilt)


def _hole_keys(piece_id: str, holes: Sequence[Any]) -> list[tuple[str, int]]:
    ranked = sorted((_fingerprint(hole), index) for index, hole in enumerate(holes))
    seen: dict[str, int] = {}
    keys: list[tuple[str, int]] = []
    for digest, index in ranked:
        seen[digest] = seen.get(digest, 0) + 1
        suffix = digest if seen[digest] == 1 else f"{digest}:{seen[digest]}"
        keys.append((f"cut_path:{piece_id}:hole:{suffix}", index))
    return keys


def _complete_order(requested: Sequence[str], present: set[str]) -> list[str]:
    """Keep a requested order and insert newly present operations by default rank."""

    from almdina_erp.almdina_erp.domain.cnc.operational_file import merge_operation_order

    known = [
        str(raw or "").strip()
        for raw in requested
        if str(raw or "").strip() in CNC_OPERATIONS_BY_KEY
    ]
    return list(merge_operation_order(sorted(present), known))


def _near_point(left: Sequence[float], right: Sequence[float], tolerance: float = 0.001) -> bool:
    return math.hypot(float(left[0]) - float(right[0]), float(left[1]) - float(right[1])) <= tolerance


def _polylines_from_segments(segments: Sequence[Any]) -> list[tuple[list[tuple[float, float]], bool]]:
    """Chain uploaded center segments without offsetting them again."""

    unused: list[tuple[tuple[float, float], tuple[float, float]]] = []
    for segment in segments:
        if not isinstance(segment, Sequence) or len(segment) != 2:
            continue
        start, end = segment
        if isinstance(start, (str, bytes)) or isinstance(end, (str, bytes)) or len(start) < 2 or len(end) < 2:
            continue
        unused.append(((float(start[0]), float(start[1])), (float(end[0]), float(end[1]))))
    paths: list[tuple[list[tuple[float, float]], bool]] = []
    while unused:
        start, end = unused.pop(0)
        points = [start, end]
        closed = False
        progressed = True
        while progressed and not closed:
            progressed = False
            for index, (left, right) in enumerate(unused):
                if _near_point(points[-1], left):
                    nxt = right
                elif _near_point(points[-1], right):
                    nxt = left
                else:
                    continue
                unused.pop(index)
                if len(points) >= 3 and _near_point(nxt, points[0]):
                    closed = True
                else:
                    points.append(nxt)
                progressed = True
                break
        if closed and len(points) >= 2 and _near_point(points[0], points[-1]):
            points = points[:-1]
        if len(points) >= 2:
            paths.append((points, closed))
    return paths


def _uploaded_center_paths(uploaded: Mapping[str, Any]) -> list[dict[str, Any]]:
    raw_paths = uploaded.get("cut_paths") if isinstance(uploaded, Mapping) else None
    if isinstance(raw_paths, Sequence) and not isinstance(raw_paths, (str, bytes)) and raw_paths:
        paths = []
        for path in raw_paths:
            if not isinstance(path, Mapping):
                continue
            points = [
                (float(point[0]), float(point[1]))
                for point in path.get("points") or ()
                if isinstance(point, Sequence) and not isinstance(point, (str, bytes)) and len(point) >= 2
            ]
            if len(points) < 2:
                continue
            closed = bool(path.get("closed"))
            if closed and len(points) >= 2 and _near_point(points[0], points[-1]):
                points = points[:-1]
            paths.append({"points": points, "closed": closed, "curves": tuple(path.get("curves") or ())})
        return paths
    return [
        {"points": points, "closed": closed, "curves": ()}
        for points, closed in _polylines_from_segments((uploaded or {}).get("cut_segments") or ())
    ]


def _ring_records(hosts: Sequence[Mapping[str, Any]]) -> list[tuple[str, str, str, str, Sequence[tuple[float, float]]]]:
    rings = []
    for host in hosts:
        for key, hole in zip(host["hole_keys"], host["holes"]):
            rings.append(("hole", str(host["piece_id"]), str(host["label"]), str(key), hole))
        rings.append(("outer", str(host["piece_id"]), str(host["label"]), str(host["outer_key"]), host["outer"]))
    return rings


def _edge_midpoints(points: Sequence[tuple[float, float]], closed: bool) -> list[tuple[float, float]]:
    if len(points) < 2:
        return []
    sequence = list(points)
    if closed:
        sequence.append(points[0])
    return [
        ((start[0] + end[0]) / 2.0, (start[1] + end[1]) / 2.0)
        for start, end in zip(sequence, sequence[1:])
    ]


def _assign_center_keys(
    paths: Sequence[Mapping[str, Any]],
    hosts: Sequence[Mapping[str, Any]],
    radius: float,
) -> list[tuple[str, str, str, str]]:
    """Bind each uploaded center to the same piece key the closed-ring zip uses."""

    rings = _ring_records(hosts)
    limit = max(float(radius) + _BIND_TOLERANCE_MM, 0.5)
    if paths and rings and len(paths) == len(rings) and all(path.get("closed") for path in paths):
        used: set[int] = set()
        assigned: list[tuple[str, str, str, str]] = []
        for path in paths:
            mids = _edge_midpoints(path["points"], True)
            best_index = None
            best_distance = math.inf
            for index, (_ring, _piece_id, _label, _key, ring) in enumerate(rings):
                if index in used or not mids:
                    continue
                distance = min(_distance_to_ring(point, ring) for point in mids)
                if distance < best_distance:
                    best_distance = distance
                    best_index = index
            if best_index is None or best_distance > limit:
                assigned = []
                break
            used.add(best_index)
            ring, piece_id, label, key, _points = rings[best_index]
            assigned.append((ring, piece_id, label, key))
        if len(assigned) == len(paths):
            return assigned
        return [(ring, piece_id, label, key) for ring, piece_id, label, key, _points in rings]
    assigned = []
    for path in paths:
        piece_id, label, ring, key = _bind_open_path(path["points"], hosts, radius)
        if not key:
            from almdina_erp.almdina_erp.domain.cnc.program import _source_path_key

            key = _source_path_key("cut_path", path["points"], bool(path.get("closed")))
            ring = "open"
        assigned.append((ring, piece_id, label, key))
    return assigned


def _append_matched_uploaded_centers(
    entities: list[CncSourceEntity],
    uploaded: Mapping[str, Any],
    hosts: Sequence[Mapping[str, Any]],
    radius: float,
) -> bool:
    """Use the uploaded cutter centers that already matched. Do not substitute generated ones."""

    paths = _uploaded_center_paths(uploaded)
    if not paths:
        return False
    for path, (ring, piece_id, label, path_key) in zip(paths, _assign_center_keys(paths, hosts, radius), strict=True):
        entities.append(
            _entity(
                layer="CUT_PATH",
                points=path["points"],
                closed=bool(path["closed"]),
                entity_type="LWPOLYLINE" if path["closed"] or len(path["points"]) > 2 or path["curves"] else "LINE",
                role="tool_center",
                ring=ring,
                path_key=path_key,
                piece_id=piece_id,
                piece_label=label,
                curves=path["curves"],
            )
        )
    return True


def _sheet_frame(snapshot: Mapping[str, Any], sheet_no: int) -> tuple[Mapping[str, Any], float, float, float, float] | None:
    sheet = _sheet_record(snapshot, int(sheet_no))
    _width_mm, length_mm = _sheet_size_mm(snapshot, sheet)
    if length_mm is None:
        return None
    trim_x = _trim_cm(snapshot, sheet, "x") * 10.0
    trim_y = _trim_cm(snapshot, sheet, "y") * 10.0
    return sheet, trim_x, trim_y, float(length_mm), float(_sheet_size_mm(snapshot, sheet)[0] or 0.0)


def _usable_from_sheet(point: tuple[float, float], *, trim_x: float, trim_y: float, length_mm: float) -> tuple[float, float]:
    return (float(point[0]) - trim_x, length_mm - trim_y - float(point[1]))


def _sheet_from_usable(point: tuple[float, float], *, trim_x: float, trim_y: float, length_mm: float) -> tuple[float, float]:
    return (trim_x + float(point[0]), length_mm - trim_y - float(point[1]))


def _curves_to_space(curves: Sequence[Mapping[str, Any]], mapper, *, closed: bool) -> tuple[dict, ...]:
    if not curves:
        return ()
    from almdina_erp.almdina_erp.domain.cutting.manufacturing_curves import map_loops

    mapped = map_loops([{"role": "outer", "closed": closed, "segments": list(curves)}], mapper, reflection=True)
    return tuple(mapped[0]["segments"])


def _line_curves(points: Sequence[tuple[float, float]], closed: bool) -> tuple[dict, ...]:
    from almdina_erp.almdina_erp.domain.cutting.manufacturing_curves import line_segment

    if len(points) < 2:
        return ()
    segments = [line_segment(start, end) for start, end in zip(points, points[1:])]
    if closed and len(points) >= 3:
        segments.append(line_segment(points[-1], points[0]))
    return tuple(segments)


def _entity_to_stored_path(
    entity: CncSourceEntity,
    *,
    trim_x: float,
    trim_y: float,
    length_mm: float,
    source: str,
) -> dict[str, Any]:
    def mapper(point: tuple[float, float]) -> tuple[float, float]:
        return _usable_from_sheet(point, trim_x=trim_x, trim_y=trim_y, length_mm=length_mm)

    curves = entity.curves or _line_curves(entity.points, entity.closed)
    segments = _curves_to_space(curves, mapper, closed=entity.closed)
    return {
        "path_id": entity.path_key,
        "piece_instance_id": entity.piece_instance_id,
        "piece_label": entity.piece_label,
        "ring": entity.ring,
        "closed": bool(entity.closed),
        "entity_type": entity.entity_type,
        "source": source,
        "segments": [dict(segment) for segment in segments],
    }


def _stored_path_to_entity(
    path: Mapping[str, Any],
    *,
    trim_x: float,
    trim_y: float,
    length_mm: float,
) -> CncSourceEntity | None:
    from almdina_erp.almdina_erp.domain.cutting.manufacturing_curves import sample_loop

    segments = path.get("segments") or ()
    if not isinstance(segments, Sequence) or isinstance(segments, (str, bytes)) or not segments:
        return None

    def mapper(point: tuple[float, float]) -> tuple[float, float]:
        return _sheet_from_usable(point, trim_x=trim_x, trim_y=trim_y, length_mm=length_mm)

    curves = _curves_to_space(segments, mapper, closed=bool(path.get("closed")))
    points = sample_loop(curves, closed=bool(path.get("closed")))
    if len(points) < 2:
        return None
    return _entity(
        layer="CUT_PATH",
        points=points,
        closed=bool(path.get("closed")),
        entity_type=str(path.get("entity_type") or "LWPOLYLINE"),
        role="tool_center",
        ring=str(path.get("ring") or "outer"),
        path_key=str(path.get("path_id") or ""),
        piece_id=str(path.get("piece_instance_id") or ""),
        piece_label=str(path.get("piece_label") or ""),
        curves=curves,
    )


def _cut_geometry_material(snapshot: Mapping[str, Any], pieces: Sequence[Mapping[str, Any]]) -> dict[str, Any] | str:
    kerf = _kerf_mm(snapshot)
    if kerf == "conflict" or kerf is None:
        return "kerf_unknown"
    sheets = []
    seen: set[int] = set()
    raw_sheets = snapshot.get("sheets") if isinstance(snapshot.get("sheets"), Sequence) else ()
    if isinstance(raw_sheets, (str, bytes)):
        raw_sheets = ()
    for index, sheet in enumerate(raw_sheets, start=1):
        if not isinstance(sheet, Mapping):
            continue
        sheet_no = int(sheet.get("sheet_no") or index)
        seen.add(sheet_no)
        frame = _sheet_frame(snapshot, sheet_no)
        if frame is None:
            return "geometry_invalid"
        _sheet, trim_x, trim_y, length_mm, width_mm = frame
        stored_pieces = [
            piece for piece in (sheet.get("pieces") or ())
            if isinstance(piece, Mapping) and ((piece.get("geometry") or {}).get("outer") if isinstance(piece.get("geometry"), Mapping) else None)
        ]
        source_pieces = []
        if stored_pieces:
            for piece in stored_pieces:
                row = dict(piece)
                row["sheet_no"] = sheet_no
                source_pieces.append(row)
        else:
            source_pieces = [piece for piece in pieces if int(piece.get("sheet_no") or 0) == sheet_no]
        piece_rows = []
        for piece in source_pieces:
            parsed = _finished_geometry_for_piece(piece)
            if isinstance(parsed, str):
                return parsed
            outer, holes = parsed
            geometry = piece.get("geometry") if isinstance(piece.get("geometry"), Mapping) else {}
            loops = ((geometry or {}).get("manufacturing") or {}).get("loops") if isinstance(geometry, Mapping) else []
            piece_rows.append(
                {
                    "piece_instance_id": str(piece.get("piece_instance_id") or ""),
                    "outer": outer,
                    "holes": holes,
                    "manufacturing": loops or [],
                }
            )
        piece_rows.sort(key=lambda row: row["piece_instance_id"])
        sheets.append(
            {
                "sheet_no": sheet_no,
                "width_mm": width_mm,
                "length_mm": length_mm,
                "trim_x_mm": trim_x,
                "trim_y_mm": trim_y,
                "pieces": piece_rows,
            }
        )
    sheets.sort(key=lambda row: row["sheet_no"])
    return {"kerf_mm": float(kerf), "sheets": sheets}


def _sheet_hosts_for_pieces(
    snapshot: Mapping[str, Any],
    pieces: Sequence[Mapping[str, Any]],
    sheet_no: int,
) -> tuple[list[dict[str, Any]], list[tuple[list[tuple[float, float]], list[list[tuple[float, float]]]]], float, float, float] | str:
    frame = _sheet_frame(snapshot, int(sheet_no))
    if frame is None:
        return "geometry_invalid"
    _sheet, trim_x, trim_y, length_mm, _width = frame
    hosts: list[dict[str, Any]] = []
    shapes: list[tuple[list[tuple[float, float]], list[list[tuple[float, float]]]]] = []
    for piece in pieces:
        if int(piece.get("sheet_no") or 0) != int(sheet_no):
            continue
        piece_id = str(piece.get("piece_instance_id") or "")
        label = str(piece.get("label") or "")
        parsed = _finished_geometry_for_piece(piece)
        if isinstance(parsed, str):
            return parsed
        outer_raw, holes_raw = parsed
        outer = _to_sheet(outer_raw, trim_x=trim_x, trim_y=trim_y, length_mm=length_mm)
        hole_pairs = []
        keyed_holes = _hole_keys(piece_id, holes_raw)
        if outer is None:
            return "geometry_invalid"
        for key, index in keyed_holes:
            converted = _to_sheet(holes_raw[index], trim_x=trim_x, trim_y=trim_y, length_mm=length_mm)
            if converted is None:
                return "geometry_invalid"
            hole_pairs.append((key, converted))
        host_loops = _sheet_manufacturing_loops(
            piece,
            trim_x=trim_x,
            trim_y=trim_y,
            length_mm=length_mm,
            hole_count=len(hole_pairs),
        )
        if host_loops:
            host_loops = [host_loops[0], *(host_loops[index + 1] for _key, index in keyed_holes)]
        hosts.append(
            {
                "piece_id": piece_id,
                "label": label,
                "outer": outer,
                "outer_key": f"cut_path:{piece_id}:outer",
                "holes": [points for _key, points in hole_pairs],
                "hole_keys": [key for key, _points in hole_pairs],
                "loops": host_loops,
            }
        )
        shapes.append((outer, [points for _key, points in hole_pairs]))
    return hosts, shapes, trim_x, trim_y, length_mm


def _generated_center_entities(
    hosts: Sequence[dict[str, Any]],
    shapes: Sequence[tuple[list[tuple[float, float]], list[list[tuple[float, float]]]]],
    radius: float,
) -> list[CncSourceEntity]:
    if any(host.get("loops") for host in hosts):
        manufactured = []
        for host in hosts:
            loops = list(host.get("loops") or [])
            while len(loops) < 1 + len(host["holes"]):
                loops.append([])
            manufactured.append((host["outer"], host["holes"], loops[: 1 + len(host["holes"])]))
        try:
            generated = cutter_center_from_manufacturing(manufactured, radius)
        except CutterCenterGeometryError as exc:
            from almdina_erp.almdina_erp.domain.cutting.approved_cut_paths import ApprovedCutPathsError

            raise ApprovedCutPathsError("geometry_invalid") from exc
    else:
        generated = cutter_center_paths(shapes, radius)
    entities: list[CncSourceEntity] = []
    rings = _ring_records(hosts)
    if generated and all(path.closed for path in generated) and len(generated) == len(rings):
        paired = zip(generated, rings, strict=True)
        for path, (ring, piece_id, label, path_key, _points) in paired:
            entities.append(
                _entity(
                    layer="CUT_PATH",
                    points=path.points,
                    closed=True,
                    entity_type="LWPOLYLINE",
                    role="tool_center",
                    ring=ring,
                    path_key=path_key,
                    piece_id=piece_id,
                    piece_label=label,
                    curves=path.curves,
                )
            )
        return entities
    used_closed_keys: set[str] = set()
    for path in generated:
        if path.closed:
            piece_id, label, ring, path_key = _bind_closed_generated_path(
                path.points,
                hosts,
                radius,
                used_closed_keys,
            )
            if path_key:
                used_closed_keys.add(path_key)
        else:
            piece_id, label, ring, path_key = _bind_open_path(path.points, hosts, radius)
        if not path_key:
            from almdina_erp.almdina_erp.domain.cnc.program import _source_path_key

            path_key = _source_path_key("cut_path", path.points, path.closed)
        entities.append(
            _entity(
                layer="CUT_PATH",
                points=path.points,
                closed=path.closed,
                entity_type="LWPOLYLINE",
                role="tool_center",
                ring=ring if path.closed else "open",
                path_key=path_key,
                piece_id=piece_id,
                piece_label=label,
                curves=path.curves,
            )
        )
    return entities


def _entities_to_sheet_record(
    entities: Sequence[CncSourceEntity],
    *,
    sheet_no: int,
    trim_x: float,
    trim_y: float,
    length_mm: float,
    source: str,
) -> dict[str, Any]:
    return {
        "sheet_no": int(sheet_no),
        "paths": [
            _entity_to_stored_path(
                entity,
                trim_x=trim_x,
                trim_y=trim_y,
                length_mm=length_mm,
                source=source,
            )
            for entity in entities
        ],
    }


def build_approved_cut_paths_document(
    snapshot: Mapping[str, Any],
    pieces: Sequence[Mapping[str, Any]],
    *,
    manufacturing_mode: str,
    uploaded_by_sheet: Mapping[int, Mapping[str, Any]] | None = None,
) -> dict[str, Any]:
    """Seal cutter centers for one approval. Raises instead of returning a partial document."""

    from almdina_erp.almdina_erp.domain.cutting.approved_cut_paths import (
        DISPOSITION_LEGACY,
        DISPOSITION_SEALED,
        DISPOSITION_UNVERIFIED,
        ApprovedCutPathsError,
        document,
        fingerprint_for,
    )

    material = _cut_geometry_material(snapshot, pieces)
    if isinstance(material, str):
        raise ApprovedCutPathsError(material)
    fingerprint = fingerprint_for(material)
    kerf = float(material["kerf_mm"])
    mode = str(manufacturing_mode or _GENERATED)
    if mode == _LEGACY:
        return document(fingerprint=fingerprint, kerf_mm=kerf, disposition=DISPOSITION_LEGACY, sheets=[])
    if mode == _UNKNOWN:
        return document(fingerprint=fingerprint, kerf_mm=kerf, disposition=DISPOSITION_UNVERIFIED, sheets=[])
    sheets = []
    for sheet in material["sheets"]:
        sheet_no = int(sheet["sheet_no"])
        if not sheet["pieces"]:
            continue
        prepared = _sheet_hosts_for_pieces(snapshot, pieces, sheet_no)
        if isinstance(prepared, str):
            raise ApprovedCutPathsError(prepared)
        hosts, shapes, trim_x, trim_y, length_mm = prepared
        radius = kerf / 2.0
        if mode == _PRESENT:
            uploaded = (uploaded_by_sheet or {}).get(sheet_no)
            if not isinstance(uploaded, Mapping) or uploaded.get("unreadable") or uploaded.get("read_error"):
                raise ApprovedCutPathsError(str((uploaded or {}).get("read_error") or "dxf_unreadable"))
            if str(uploaded.get("units") or "mm") != "mm" or uploaded.get("origin") is None:
                raise ApprovedCutPathsError("dxf_unreadable")
            if any(host.get("loops") for host in hosts):
                manufactured = []
                for host in hosts:
                    loops = list(host.get("loops") or [])
                    while len(loops) < 1 + len(host["holes"]):
                        loops.append([])
                    manufactured.append((host["outer"], host["holes"], loops[: 1 + len(host["holes"])]))
                try:
                    generated = cutter_center_from_manufacturing(manufactured, radius)
                except CutterCenterGeometryError as exc:
                    raise ApprovedCutPathsError("geometry_invalid") from exc
            else:
                generated = cutter_center_paths(shapes, radius)
            expected = cutter_center_segments(shapes, radius)
            observed = list(uploaded.get("cut_segments") or [])
            if not _uploaded_centers_match(uploaded, observed, expected, generated, shapes):
                raise ApprovedCutPathsError("cut_path_does_not_match_approved_centers")
            entities: list[CncSourceEntity] = []
            if not _append_matched_uploaded_centers(entities, uploaded, hosts, radius):
                raise ApprovedCutPathsError("approved_cut_paths_missing")
            source = "uploaded"
        else:
            entities = _generated_center_entities(hosts, shapes, radius)
            source = "generated"
            if not entities:
                raise ApprovedCutPathsError("approved_cut_paths_incomplete")
        record = _entities_to_sheet_record(
            entities,
            sheet_no=sheet_no,
            trim_x=trim_x,
            trim_y=trim_y,
            length_mm=length_mm,
            source=source,
        )
        if not record["paths"] or any(not path["segments"] for path in record["paths"]):
            raise ApprovedCutPathsError("approved_cut_paths_incomplete")
        sheets.append(record)
    if not sheets:
        raise ApprovedCutPathsError("approved_cut_paths_incomplete")
    return document(fingerprint=fingerprint, kerf_mm=kerf, disposition=DISPOSITION_SEALED, sheets=sheets)


def _consume_approved_cut_paths(
    entities: list[CncSourceEntity],
    snapshot: Mapping[str, Any],
    pieces: Sequence[Mapping[str, Any]],
    sheet_no: int,
    blocked_path,
    manufacturing_mode: str,
) -> str:
    """Apply a sealed document. ``absent`` leaves the legacy resolver in charge.

    A stored document that does not match the plan blocks the sheet. It is not
    replaced by a fresh multi-offset.
    """

    from almdina_erp.almdina_erp.domain.cutting.approved_cut_paths import (
        APPROVED_CUT_PATHS_KEY,
        DISPOSITION_SEALED,
        ApprovedCutPathsError,
        fingerprint_for,
        require_consumable,
    )

    stored = snapshot.get(APPROVED_CUT_PATHS_KEY) if isinstance(snapshot, Mapping) else None
    if not isinstance(stored, Mapping) or not stored:
        return "absent"
    material = _cut_geometry_material(snapshot, pieces)
    if isinstance(material, str):
        blocked_path(material if material != "kerf_unknown" else "kerf_unknown", "")
        return "blocked"
    try:
        disposition = require_consumable(
            stored,
            fingerprint=fingerprint_for(material),
            kerf_mm=float(material["kerf_mm"]),
        )
    except ApprovedCutPathsError as exc:
        blocked_path(exc.code, "")
        return "blocked"
    if disposition != DISPOSITION_SEALED:
        if manufacturing_mode in {_LEGACY, _UNKNOWN}:
            return disposition
        blocked_path("approved_cut_paths_unverified", "")
        return "blocked"
    sheet = next(
        (item for item in stored.get("sheets") or () if isinstance(item, Mapping) and int(item.get("sheet_no") or 0) == int(sheet_no)),
        None,
    )
    frame = _sheet_frame(snapshot, int(sheet_no))
    paths = list((sheet or {}).get("paths") or []) if isinstance(sheet, Mapping) else []
    if frame is None or not paths:
        blocked_path("approved_cut_paths_missing", "")
        return "blocked"
    _sheet, trim_x, trim_y, length_mm, _width = frame
    for path in paths:
        if not isinstance(path, Mapping):
            blocked_path("approved_cut_paths_incomplete", "")
            return "blocked"
        entity = _stored_path_to_entity(path, trim_x=trim_x, trim_y=trim_y, length_mm=length_mm)
        if entity is None or len(entity.points) < 2:
            blocked_path("approved_cut_paths_incomplete", str(path.get("path_id") or ""))
            return "blocked"
        entities.append(entity)
    return "applied"


def _uploaded_centers_match(uploaded, observed, expected, generated, shapes) -> bool:
    if any(getattr(path, "curves", ()) for path in generated):
        from almdina_erp.almdina_erp.domain.cutting.manufacturing_curves import (
            SAW_CURVE_MATCH,
            classify_curve_centers,
            paths_to_loops,
        )

        observed_loops = []
        for path in (uploaded or {}).get("cut_paths") or []:
            curves = path.get("curves") or []
            if curves:
                observed_loops.append(
                    {"closed": bool(path.get("closed")), "segments": curves, "role": "outer"}
                )
        if not observed_loops:
            return classify_saw_center_segments(observed, expected) == "match"
        material = [(outer, holes) for outer, holes in shapes]
        return (
            classify_curve_centers(observed_loops, paths_to_loops(generated), material)
            == SAW_CURVE_MATCH
        )
    return classify_saw_center_segments(observed, expected) == "match"


def _entity(
    *,
    layer: str,
    points: Sequence[tuple[float, float]],
    closed: bool,
    entity_type: str,
    role: str,
    ring: str,
    path_key: str = "",
    piece_id: str = "",
    piece_label: str = "",
    curves: Sequence[Mapping[str, Any]] = (),
) -> CncSourceEntity:
    return CncSourceEntity(
        layer=layer,
        points=tuple((float(point[0]), float(point[1])) for point in points),
        closed=closed,
        entity_type=entity_type,
        role=role,
        ring=ring,
        path_key=path_key,
        piece_instance_id=piece_id,
        piece_label=piece_label,
        curves=tuple(curves),
    )


def _bind_closed_generated_path(
    points: Sequence[tuple[float, float]],
    hosts: Sequence[dict[str, Any]],
    radius: float,
    used_keys: set[str],
) -> tuple[str, str, str, str]:
    """Keep hole/outer identity when rejoin restores a closed ring among open chains."""

    rings = _ring_records(hosts)
    limit = max(float(radius) + _BIND_TOLERANCE_MM, 0.5)
    mids = _edge_midpoints(points, True)
    best: tuple[str, str, str, str] | None = None
    best_distance = math.inf
    for ring, piece_id, label, key, host_ring in rings:
        if key in used_keys or not mids:
            continue
        distance = min(_distance_to_ring(point, host_ring) for point in mids)
        if distance < best_distance:
            best_distance = distance
            best = (piece_id, label, ring, key)
    if best is None or best_distance > limit:
        return "", "", "unknown", ""
    return best


def _bind_open_path(
    points: Sequence[tuple[float, float]],
    hosts: Sequence[dict[str, Any]],
    radius: float,
) -> tuple[str, str, str, str]:
    midpoint = _midpoint(points)
    hits: list[tuple[float, dict[str, Any], str]] = []
    for host in hosts:
        outer_distance = _distance_to_ring(midpoint, host["outer"])
        hole_hits = [
            ( _distance_to_ring(midpoint, hole), key)
            for hole, key in zip(host["holes"], host["hole_keys"])
        ]
        hole_distance = min((distance for distance, _key in hole_hits), default=math.inf)
        nearest = min(outer_distance, hole_distance)
        if nearest <= radius + _BIND_TOLERANCE_MM:
            kind = "hole" if hole_distance + 0.05 < outer_distance else "outer"
            hits.append((nearest, host, kind))
    if len(hits) != 1:
        return "", "", "open", ""
    _distance, host, kind = hits[0]
    if kind == "hole":
        hole_key = host["hole_keys"][0] if len(host["hole_keys"]) == 1 else ""
        return host["piece_id"], host["label"], "hole" if hole_key else "unknown", hole_key
    return host["piece_id"], host["label"], "outer", host["outer_key"]


def _cut_center_segments(entities: Sequence[CncSourceEntity]) -> list[tuple[tuple[float, float], tuple[float, float]]]:
    segments: list[tuple[tuple[float, float], tuple[float, float]]] = []
    for entity in entities:
        if entity.layer.upper() != "CUT_PATH" or entity.role != "tool_center":
            continue
        segments.extend(polyline_segments(entity.points, closed=entity.closed))
    return segments


def _apply_connected_perimeter(
    entities: list[CncSourceEntity],
    *,
    uploaded: Mapping[str, Any] | None,
    blocked_path,
) -> list[CncSourceEntity]:
    cut_entities = [
        entity
        for entity in entities
        if entity.layer.upper() == "CUT_PATH" and entity.role == "tool_center"
    ]
    if not cut_entities:
        blocked_path("perimeter_unavailable", SHEET_PERIMETER_PATH_KEY)
        return entities
    network = _cut_center_segments(cut_entities)
    curved = [entity for entity in cut_entities if any(p["kind"] in {"arc", "circle"} for p in entity.curves)]
    # The straight-network grid can mistake neighbouring arc chords for
    # overlapping edges. A finer grid is used only to trace curved networks.
    quantum = 0.001 if curved else POINT_QUANTUM_MM
    try:
        preferred = None
        if isinstance(uploaded, Mapping):
            preferred = prefer_uploaded_perimeter_polyline(
                list(uploaded.get("cut_paths") or []),
                network,
                quantum=quantum,
            )
        perimeter = preferred or extract_connected_perimeter(network, quantum=quantum)
        leftovers = remaining_segments_after_perimeter(network, perimeter, quantum=quantum)
    except OperationalFileError as exc:
        blocked_path(exc.code, SHEET_PERIMETER_PATH_KEY)
        return entities
    planar_network = split_segments_at_vertices(network, quantum=quantum)
    network_vertices = sorted({point for segment in planar_network for point in segment})
    from almdina_erp.almdina_erp.domain.cutting.manufacturing_curves import (
        arc_segment,
        line_segment,
        sample_segment,
    )

    def key(a, b):
        return undirected_edge(a, b, quantum=quantum)

    def vertex(point):
        return quantize_point(point, quantum=quantum)

    def edge_counts(segments):
        # Planarize at every approved-network vertex first. A straight cut may
        # be stored whole while the perimeter analysis split it at a junction,
        # and those two representations cover the same geometry.
        planar = split_segments_at_vertices(
            segments,
            extra_vertices=network_vertices,
            quantum=quantum,
        )
        return segment_edge_multiset(planar, quantum=quantum)

    def restore_curves(points, closed):
        """Rebuild original arcs from the analytic chords that belong to this path.

        A chord run may be the whole arc or a contiguous piece split at a real
        network junction. The piece keeps the source center, radius, and sweep.
        """

        edges = list(polyline_segments(points, closed=closed))
        if not edges:
            return points, ()
        keys = [key(*edge) for edge in edges]
        path_edges = set(keys)
        owned: dict = {}
        exact_points: dict = {}
        for entity in curved:
            if closed and entity.closed and edge_counts(edges) == edge_counts(
                polyline_segments(entity.points, closed=True)
            ):
                return entity.points, entity.curves
            for primitive in entity.curves:
                if primitive["kind"] not in {"arc", "circle"}:
                    continue
                sampled = sample_segment(primitive)
                chord_edges = split_segments_at_vertices(
                    list(zip(sampled, sampled[1:])),
                    extra_vertices=network_vertices,
                    quantum=quantum,
                )
                ordered = tuple(key(*edge) for edge in chord_edges)
                if not ordered or not (path_edges & set(ordered)):
                    continue
                for point in (*sampled, primitive["start"], primitive["end"]):
                    position = vertex(point)
                    previous = exact_points.get(position)
                    if previous is not None and math.dist(previous, point) > 1e-6:
                        raise OperationalFileError("perimeter_geometry_invalid")
                    exact_points[position] = point
                for arc_key in ordered:
                    if arc_key not in path_edges:
                        continue
                    previous = owned.get(arc_key)
                    if previous is not None and previous[0] is not primitive:
                        raise OperationalFileError("perimeter_geometry_invalid")
                    owned[arc_key] = (primitive, ordered)
        if not owned:
            return points, ()

        def slice_index(ordered_keys, run_keys):
            size = len(ordered_keys)
            if not run_keys or len(run_keys) > size:
                return None
            doubled = tuple(ordered_keys) + tuple(ordered_keys)
            for index in range(size):
                if doubled[index:index + len(run_keys)] == tuple(run_keys):
                    return index
            return None

        def exact(point):
            return exact_points.get(vertex(point), point)

        def emit_run(primitive, ordered_keys, run_edges, run_keys):
            forward = slice_index(ordered_keys, run_keys)
            backward = slice_index(tuple(reversed(ordered_keys)), run_keys)
            if forward is None and backward is None:
                raise OperationalFileError("perimeter_geometry_invalid")
            start = exact(run_edges[0][0])
            end = exact(run_edges[-1][1])
            full = len(run_keys) == len(ordered_keys)
            if full and primitive["kind"] == "circle":
                return dict(primitive)
            if full and vertex(start) == vertex(primitive["start"]) and vertex(end) == vertex(primitive["end"]):
                return dict(primitive)
            if full and vertex(start) == vertex(primitive["end"]) and vertex(end) == vertex(primitive["start"]):
                return reverse_curves([primitive])[0]
            center = primitive["center"]
            radius = float(primitive["radius"])

            def directed_sweep(origin, target, ccw):
                if math.dist(origin, target) <= 1e-6:
                    return 0.0
                delta = (
                    math.atan2(target[1] - center[1], target[0] - center[0])
                    - math.atan2(origin[1] - center[1], origin[0] - center[0])
                )
                if ccw and delta <= 1e-12:
                    delta += math.tau
                if not ccw and delta >= -1e-12:
                    delta -= math.tau
                return delta

            middle = exact(run_edges[len(run_edges) // 2][0])
            for ccw in (bool(primitive.get("ccw", True)), not bool(primitive.get("ccw", True))):
                sweep = directed_sweep(start, end, ccw)
                covered = directed_sweep(start, middle, ccw)
                on_sweep = (
                    sweep > 0 and 0 <= covered <= sweep + 1e-9
                    or sweep < 0 and sweep - 1e-9 <= covered <= 0
                )
                if on_sweep:
                    return arc_segment(start, end, center, radius, ccw=ccw)
            raise OperationalFileError("perimeter_geometry_invalid")

        if closed:
            def owner_at(index):
                info = owned.get(keys[index % len(keys)])
                return id(info[0]) if info else None

            start_index = next(
                (index for index in range(len(edges)) if owner_at(index) != owner_at(index - 1)),
                0,
            )
            edges = edges[start_index:] + edges[:start_index]
            keys = keys[start_index:] + keys[:start_index]
        primitives = []
        index = 0
        while index < len(edges):
            info = owned.get(keys[index])
            if info is None:
                start, end = edges[index]
                primitives.append(line_segment(exact(start), exact(end)))
                index += 1
                continue
            primitive, ordered_keys = info
            stop = index + 1
            while stop < len(edges) and owned.get(keys[stop]) is not None and owned[keys[stop]][0] is primitive:
                stop += 1
            run_edges = edges[index:stop]
            run_keys = keys[index:stop]
            primitives.append(emit_run(primitive, ordered_keys, run_edges, run_keys))
            index = stop
        return points, tuple(primitives)

    perimeter_remaining = Counter(
        edge_counts(polyline_segments(perimeter.points, closed=True))
    )
    rebuilt: list[CncSourceEntity] = []
    rebuilt_cut_segments: list[tuple[tuple[float, float], tuple[float, float]]] = []
    try:
        for entity in entities:
            if entity.layer.upper() != "CUT_PATH" or entity.role != "tool_center":
                rebuilt.append(entity)
                continue
            source_segments = polyline_segments(entity.points, closed=entity.closed)
            planar_entity = split_segments_at_vertices(
                source_segments,
                extra_vertices=network_vertices,
                quantum=quantum,
            )
            retained: list[tuple[tuple[float, float], tuple[float, float]]] = []
            removed = 0
            for segment in planar_entity:
                edge = key(*segment)
                if perimeter_remaining.get(edge, 0) > 0:
                    perimeter_remaining[edge] -= 1
                    removed += 1
                else:
                    retained.append(segment)
            if not removed:
                # Preserve the exact source entity and therefore its stable
                # identity, piece/ring metadata, associations, and snapshots.
                rebuilt.append(entity)
                rebuilt_cut_segments.extend(source_segments)
                continue
            remaining = retained if entity in curved else merge_collinear_segments(retained)
            for points, closed in chain_line_paths(remaining):
                if len(points) < 2:
                    continue
                restored_points, curves = restore_curves(points, closed)
                replacement = _entity(
                    layer=entity.layer,
                    points=restored_points,
                    closed=closed,
                    entity_type="LWPOLYLINE" if len(points) > 2 or closed else "LINE",
                    role=entity.role,
                    ring=entity.ring if closed else "open",
                    path_key="",
                    piece_id=entity.piece_instance_id,
                    piece_label=entity.piece_label,
                    curves=curves,
                )
                rebuilt.append(replacement)
                rebuilt_cut_segments.extend(polyline_segments(points, closed=closed))
    except OperationalFileError:
        blocked_path("perimeter_geometry_invalid", SHEET_PERIMETER_PATH_KEY)
        return entities

    if any(perimeter_remaining.values()):
        blocked_path("perimeter_geometry_invalid", SHEET_PERIMETER_PATH_KEY)
        return entities
    try:
        perimeter_points, perimeter_curves = restore_curves(perimeter.points, True)
    except OperationalFileError as exc:
        blocked_path(exc.code, SHEET_PERIMETER_PATH_KEY)
        return entities
    perimeter_entity = _entity(
        layer="CUT_PATH",
        points=perimeter_points,
        closed=True,
        entity_type="LWPOLYLINE",
        role="tool_center",
        ring="outer",
        path_key=SHEET_PERIMETER_PATH_KEY,
        piece_id="",
        piece_label="",
        curves=perimeter_curves,
    )
    perimeter_segments = polyline_segments(perimeter.points, closed=True)
    if edge_counts(rebuilt_cut_segments) != edge_counts(leftovers):
        blocked_path("perimeter_geometry_invalid", SHEET_PERIMETER_PATH_KEY)
        return entities
    if edge_counts(rebuilt_cut_segments + perimeter_segments) != edge_counts(network):
        blocked_path("perimeter_geometry_invalid", SHEET_PERIMETER_PATH_KEY)
        return entities
    rebuilt.append(perimeter_entity)
    return rebuilt


def compile_sheet_program(
    *,
    sheet_no: int,
    pieces: Sequence[Mapping[str, Any]],
    snapshot: Mapping[str, Any] | None,
    operation_presets: Mapping[str, str],
    path_overrides: Mapping[str, str],
    operation_order: Sequence[str],
    known_presets: Mapping[str, Mapping[str, Any]],
    cut_path_early_confirmed: bool = False,
    manufacturing_mode: str = _GENERATED,
    uploaded: Mapping[str, Any] | None = None,
    perimeter_join_mode: str = "separate",
    cut_path_sequence: Sequence[str] | None = None,
    perimeter_cut_early_confirmed: bool = False,
) -> dict[str, Any]:
    """Return the JSON program for one sheet. Nothing is stored."""

    sheet_pieces = [
        piece for piece in pieces if int(piece.get("sheet_no") or 0) == int(sheet_no)
    ]
    if int(sheet_no) <= 0 or not sheet_pieces:
        raise OperationalFileError("sheet_not_in_plan")
    join_mode = normalize_perimeter_join_mode(perimeter_join_mode)
    catalog = catalog_sheet(
        int(sheet_no),
        sheet_pieces,
        include_sheet_perimeter=join_mode == PERIMETER_JOIN_CONNECTED,
    )
    plan = snapshot if isinstance(snapshot, Mapping) else {}
    sheet = _sheet_record(plan, int(sheet_no))
    width_mm, length_mm = _sheet_size_mm(plan, sheet)
    trim_x = _trim_cm(plan, sheet, "x") * 10.0
    trim_y = _trim_cm(plan, sheet, "y") * 10.0
    kerf = _kerf_mm(plan)
    plan_kerf = float(kerf) if isinstance(kerf, (int, float)) and not isinstance(kerf, bool) else None
    plan_diameters = diameters_for_record(plan, kerf_mm=plan_kerf)
    mode = str(manufacturing_mode or _GENERATED)
    present = {path.operation_key for path in catalog.paths}
    order = _complete_order(operation_order, present)
    blocked: list[dict[str, str]] = []
    entities: list[CncSourceEntity] = []
    hosts: list[dict[str, Any]] = []

    def blocked_path(code: str, path_key: str) -> None:
        blocked.append({"code": code, "path_key": path_key})

    if width_mm is None or length_mm is None:
        program = build_board_program(
            sheet_no=int(sheet_no),
            entities=(),
            operation_order=order,
            operation_presets=operation_presets,
            path_overrides=path_overrides,
            known_presets=known_presets,
            cut_path_early_confirmed=cut_path_early_confirmed,
            units="mm",
            frame_origin_mm=None,
            sheet_width_mm=width_mm,
            sheet_length_mm=length_mm,
            blocked_catalog_paths=blocked,
            approved_diameters=plan_diameters,
        )
        return _stamp_plan_diameters(program_payload(program), plan_diameters)

    units = "mm"
    if isinstance(uploaded, Mapping):
        raw_units = str(uploaded.get("units") or "mm")
        if raw_units == "unspecified":
            units = "unspecified"
        elif raw_units != "mm":
            units = "unknown"
    if isinstance(uploaded, Mapping) and uploaded.get("unsupported"):
        blocked_path("geometry_invalid", "")

    shapes: list[tuple[list[tuple[float, float]], list[list[tuple[float, float]]]]] = []
    for piece in sheet_pieces:
        piece_id = str(piece.get("piece_instance_id") or "")
        label = str(piece.get("label") or "")
        parsed = _finished_geometry_for_piece(piece)
        if isinstance(parsed, str):
            for path in catalog.paths:
                if path.piece_instance_id == piece_id and path.operation_key == "cut_path" and path.path_key.endswith(":outer"):
                    blocked_path(parsed, path.path_key)
            continue
        outer_raw, holes_raw = parsed
        outer = _to_sheet(outer_raw, trim_x=trim_x, trim_y=trim_y, length_mm=length_mm)
        hole_pairs = []
        hole_failed = outer is None
        keyed_holes = _hole_keys(piece_id, holes_raw)
        if outer is not None:
            for key, index in keyed_holes:
                converted = _to_sheet(holes_raw[index], trim_x=trim_x, trim_y=trim_y, length_mm=length_mm)
                if converted is None:
                    hole_failed = True
                    break
                hole_pairs.append((key, converted))
        if hole_failed or outer is None:
            blocked_path("geometry_invalid", f"cut_path:{piece_id}:outer")
            continue
        host_loops = _sheet_manufacturing_loops(
            piece,
            trim_x=trim_x,
            trim_y=trim_y,
            length_mm=length_mm,
            hole_count=len(hole_pairs),
        )
        if host_loops:
            host_loops = [host_loops[0], *(host_loops[index + 1] for _key, index in keyed_holes)]
        hosts.append(
            {
                "piece_id": piece_id,
                "label": label,
                "outer": outer,
                "outer_key": f"cut_path:{piece_id}:outer",
                "holes": [points for _key, points in hole_pairs],
                "hole_keys": [key for key, _points in hole_pairs],
                "loops": host_loops,
            }
        )
        shapes.append((outer, [points for _key, points in hole_pairs]))

    uploaded_overlays = list((uploaded or {}).get("overlays") or []) if isinstance(uploaded, Mapping) else []
    # A modern uploaded drawing is authoritative even when its machining
    # layers are empty. Falling back to parametric paths in that case would
    # hide a genuinely missing uploaded path and bypass require_upload_match.
    use_file_overlays = mode == _PRESENT or (
        mode in {_LEGACY, _UNKNOWN} and bool(uploaded_overlays)
    )
    sealed_state = _consume_approved_cut_paths(
        entities,
        plan,
        pieces,
        int(sheet_no),
        blocked_path,
        mode,
    )
    if sealed_state in {"applied", "blocked"}:
        pass
    elif kerf == "conflict" or kerf is None:
        if mode in {_GENERATED, _PRESENT}:
            blocked_path("kerf_unknown", "")
    elif mode in {_GENERATED, _PRESENT} and shapes:
        radius = float(kerf) / 2.0
        if any(host.get("loops") for host in hosts):
            manufactured = []
            for host in hosts:
                loops = list(host.get("loops") or [])
                while len(loops) < 1 + len(host["holes"]):
                    loops.append([])
                manufactured.append((host["outer"], host["holes"], loops[: 1 + len(host["holes"])]))
            try:
                generated = cutter_center_from_manufacturing(manufactured, radius)
            except CutterCenterGeometryError:
                generated = []
                blocked_path("geometry_invalid", "")
        else:
            generated = cutter_center_paths(shapes, radius)
        expected = cutter_center_segments(shapes, radius)
        use_generated = mode == _GENERATED
        if mode == _PRESENT:
            observed = list((uploaded or {}).get("cut_segments") or [])
            read_error = str(uploaded.get("read_error") or "") if isinstance(uploaded, Mapping) else ""
            if not isinstance(uploaded, Mapping) or uploaded.get("unreadable"):
                use_generated = False
                blocked_path("dxf_unreadable", "")
            elif read_error:
                use_generated = False
                blocked_path(read_error, "")
            elif uploaded.get("origin") is None and not observed:
                use_generated = False
                blocked_path("dxf_unreadable", "")
            elif str(uploaded.get("units") or "mm") != "mm":
                use_generated = False
            elif not _uploaded_centers_match(uploaded, observed, expected, generated, shapes):
                use_generated = False
                for segment in observed:
                    if len(segment) != 2:
                        continue
                    entities.append(
                        _entity(
                            layer="CUT_PATH",
                            points=(tuple(segment[0]), tuple(segment[1])),
                            closed=False,
                            entity_type="LINE",
                            role="unmatched_cut",
                            ring="open",
                        )
                    )
                if not observed:
                    blocked_path("cut_path_does_not_match_approved_centers", "")
            elif not _append_matched_uploaded_centers(entities, uploaded if isinstance(uploaded, Mapping) else {}, hosts, radius):
                use_generated = False
                blocked_path("approved_cut_paths_missing", "")
            else:
                use_generated = False
        if use_generated:
            rings: list[tuple[str, str, str, str]] = []
            for host in hosts:
                for key in host["hole_keys"]:
                    rings.append(("hole", host["piece_id"], host["label"], key))
                rings.append(("outer", host["piece_id"], host["label"], host["outer_key"]))
            if generated and all(path.closed for path in generated) and len(generated) == len(rings):
                for path, (ring, piece_id, label, path_key) in zip(generated, rings):
                    entities.append(
                        _entity(
                            layer="CUT_PATH",
                            points=path.points,
                            closed=True,
                            entity_type="LWPOLYLINE",
                            role="tool_center",
                            ring=ring,
                            path_key=path_key,
                            piece_id=piece_id,
                            piece_label=label,
                            curves=path.curves,
                        )
                    )
            else:
                for path in generated:
                    piece_id, label, ring, path_key = _bind_open_path(path.points, hosts, radius)
                    entities.append(
                        _entity(
                            layer="CUT_PATH",
                            points=path.points,
                            closed=path.closed,
                            entity_type="LWPOLYLINE",
                            role="tool_center",
                            ring=ring if path.closed else "open",
                            path_key=path_key if piece_id else "",
                            piece_id=piece_id,
                            piece_label=label,
                            curves=path.curves,
                        )
                    )
    elif mode == _LEGACY:
        legacy_error = str(uploaded.get("read_error") or "") if isinstance(uploaded, Mapping) else ""
        if legacy_error:
            blocked_path(legacy_error, "")
        elif not _uploaded_frame_ready(uploaded):
            blocked_path("dxf_unreadable", "")
        else:
            _append_uploaded_cuts(entities, uploaded, role="finished_boundary")
    elif mode == _UNKNOWN:
        unknown_error = str(uploaded.get("read_error") or "") if isinstance(uploaded, Mapping) else ""
        if unknown_error:
            blocked_path(unknown_error, "")
        elif not _uploaded_frame_ready(uploaded):
            blocked_path("dxf_unreadable", "")
        else:
            _append_uploaded_cuts(entities, uploaded, role="unverified")
    elif mode == _PRESENT:
        blocked_path("dxf_unreadable", "")

    if use_file_overlays:
        _append_file_overlays(entities, uploaded_overlays, hosts, blocked_path=blocked_path)
    else:
        _append_snapshot_overlays(entities, sheet_pieces, trim_x=trim_x, trim_y=trim_y, length_mm=length_mm)
        _append_parametric_source_overlays(
            entities,
            sheet_pieces,
            trim_x=trim_x,
            trim_y=trim_y,
            length_mm=length_mm,
        )

    mill_display_paths = _capture_mill_display_paths(entities)
    if not use_file_overlays:
        mill_display_paths.update(
            _plan_mill_display_paths(
                entities,
                sheet_pieces,
                catalog,
                plan=plan,
                plan_diameters=plan_diameters,
                trim_x=trim_x,
                trim_y=trim_y,
                length_mm=length_mm,
                width_mm=width_mm,
                manufacturing_mode=mode,
            )
        )

    absorbed = _apply_parametric_mills(
        entities,
        sheet_pieces,
        catalog,
        trim_x=trim_x,
        trim_y=trim_y,
        length_mm=length_mm,
        width_mm=width_mm,
        operation_presets=operation_presets,
        path_overrides=path_overrides,
        known_presets=known_presets,
        blocked_path=blocked_path,
        manufacturing_mode=mode,
        require_upload_match=mode == _PRESENT and use_file_overlays,
        plan_diameters=plan_diameters,
    )
    extracted = {entity.path_key for entity in entities if entity.path_key}
    extracted_cut = any(entity.layer.upper() == "CUT_PATH" for entity in entities)
    covered_overlays = {
        (entity.piece_instance_id, kind)
        for entity in entities
        if entity.piece_instance_id
        for kind, layer in EXTRA_OVERLAY_LAYER_BY_KIND.items()
        if entity.layer.upper() == layer.upper()
    }
    kerf_blocked = any(item["code"] == "kerf_unknown" for item in blocked)
    for path in catalog.paths:
        if path.path_key in extracted or path.path_key in absorbed:
            continue
        if (path.piece_instance_id, path.operation_key) in covered_overlays:
            continue
        if path.operation_key == "cut_path" and (extracted_cut or kerf_blocked):
            continue
        if path.operation_key == "cut_path":
            continue
        # Filled by the connected-perimeter pass below; do not mark missing yet.
        if path.operation_key == "sheet_perimeter":
            continue
        if not any(item["path_key"] == path.path_key for item in blocked):
            blocked_path("toolpath_missing", path.path_key)

    if join_mode == PERIMETER_JOIN_CONNECTED:
        entities = _apply_connected_perimeter(
            entities,
            uploaded=uploaded if isinstance(uploaded, Mapping) else None,
            blocked_path=blocked_path,
        )
        extracted = {entity.path_key for entity in entities if entity.path_key}
        if SHEET_PERIMETER_PATH_KEY not in extracted and not any(
            item["path_key"] == SHEET_PERIMETER_PATH_KEY for item in blocked
        ):
            blocked_path("perimeter_unavailable", SHEET_PERIMETER_PATH_KEY)
    # Legacy cut_path_sequence is ignored for execution; operation_order wins.
    _ = cut_path_sequence
    _ = perimeter_cut_early_confirmed
    # A validated DXF path must stay visible even when the piece catalog does
    # not list that add-on. Dropping it here is what hides a real layer.
    read_operations = {
        operation.key
        for entity in entities
        if (operation := primary_operation_for_layer(entity.layer)) is not None
    }
    if read_operations - set(order):
        order = _complete_order(order, present | read_operations)

    # Shared cutter centers are independent physical vectors with their own
    # stable path key.  A preset override on another, piece-bound vector does
    # not assign two presets to the shared cut and must not block it.
    # Ensure connected perimeter inherits the cut_path preset when omitted.
    presets = dict(operation_presets)
    if join_mode == PERIMETER_JOIN_CONNECTED and not str(presets.get("sheet_perimeter") or "").strip():
        inherited = str(presets.get("cut_path") or "").strip()
        if inherited:
            presets["sheet_perimeter"] = inherited
    overrides = {str(key): value for key, value in path_overrides.items()}
    program = build_board_program(
        sheet_no=int(sheet_no),
        entities=entities,
        operation_order=order,
        operation_presets=presets,
        path_overrides=overrides,
        known_presets=known_presets,
        cut_path_early_confirmed=cut_path_early_confirmed,
        units=units,
        frame_origin_mm=(0.0, 0.0),
        sheet_width_mm=width_mm,
        sheet_length_mm=length_mm,
        blocked_catalog_paths=blocked,
        approved_kerf_mm=float(kerf) if isinstance(kerf, (int, float)) and not isinstance(kerf, bool) else None,
        approved_diameters=plan_diameters,
        path_execution_order=(),
    )
    return _attach_mill_display_paths(
        _stamp_plan_diameters(program_payload(program), plan_diameters),
        mill_display_paths,
    )


def _stamp_plan_diameters(payload: dict[str, Any], plan_diameters: Mapping[str, Any]) -> dict[str, Any]:
    stamped = dict(payload)
    stamped["approved_tool_diameters"] = {
        str(key): float(value)
        for key, value in plan_diameters.items()
        if isinstance(value, (int, float)) and not isinstance(value, bool)
    }
    return stamped


def _uploaded_frame_ready(uploaded: Mapping[str, Any] | None) -> bool:
    return (
        isinstance(uploaded, Mapping)
        and not uploaded.get("unreadable")
        and uploaded.get("origin") is not None
        and str(uploaded.get("units") or "mm") == "mm"
    )


def _append_uploaded_cuts(entities: list[CncSourceEntity], uploaded: Mapping[str, Any] | None, *, role: str) -> None:
    if not isinstance(uploaded, Mapping) or uploaded.get("unreadable") or uploaded.get("origin") is None:
        return
    for segment in uploaded.get("cut_segments") or []:
        if not isinstance(segment, Sequence) or len(segment) != 2:
            continue
        entities.append(
            _entity(
                layer="CUT_PATH",
                points=(tuple(segment[0]), tuple(segment[1])),
                closed=False,
                entity_type="LINE",
                role=role,
                ring="open",
            )
        )


def _append_file_overlays(
    entities: list[CncSourceEntity],
    overlays: Sequence[Mapping[str, Any]],
    hosts: Sequence[dict[str, Any]],
    *,
    blocked_path,
) -> None:
    grouped: dict[tuple[str, str], list[Mapping[str, Any]]] = {}
    binding_hosts = tuple(
        OverlayHost(
            piece_instance_id=str(item["piece_id"]),
            outer=tuple(item["outer"]),
            holes=tuple(tuple(hole) for hole in item["holes"]),
        )
        for item in hosts
    )
    for overlay in overlays:
        if not isinstance(overlay, Mapping):
            continue
        layer = str(overlay.get("layer") or "")
        kind = next((key for key, name in EXTRA_OVERLAY_LAYER_BY_KIND.items() if name.upper() == layer.upper()), "")
        if not kind:
            continue
        points = overlay.get("points") or []
        if not isinstance(points, Sequence) or isinstance(points, (str, bytes)) or len(points) < 2:
            continue
        normalized = [(float(point[0]), float(point[1])) for point in points]
        binding = bind_overlay_host(
            normalized,
            closed=bool(overlay.get("closed")),
            hosts=binding_hosts,
            tolerance_mm=_BIND_TOLERANCE_MM,
        )
        host = next(
            (item for item in hosts if item["piece_id"] == binding.piece_instance_id),
            None,
        )
        if binding.status != "bound":
            blocked_path("mill_overlay_owner_unresolved", "")
        piece_id = host["piece_id"] if host else ""
        grouped.setdefault((kind, piece_id), []).append(overlay)
    for (kind, piece_id), rows in grouped.items():
        host = next((item for item in hosts if item["piece_id"] == piece_id), None)
        label = host["label"] if host else ""
        for overlay in rows:
            closed = bool(overlay.get("closed"))
            points = [(float(point[0]), float(point[1])) for point in overlay["points"]]
            entities.append(
                _entity(
                    layer=EXTRA_OVERLAY_LAYER_BY_KIND[kind],
                    points=points,
                    closed=closed,
                    entity_type=str(overlay.get("entity_type") or "LWPOLYLINE"),
                    role="region_boundary" if closed else "mill_path_unverified",
                    ring="unknown" if closed else "open",
                    piece_id=piece_id,
                    piece_label=label,
                )
            )


def _append_snapshot_overlays(
    entities: list[CncSourceEntity],
    pieces: Sequence[Mapping[str, Any]],
    *,
    trim_x: float,
    trim_y: float,
    length_mm: float,
) -> None:
    for piece in pieces:
        piece_id = str(piece.get("piece_instance_id") or "")
        label = str(piece.get("label") or "")
        overlays = piece.get("overlays") or []
        if isinstance(overlays, (str, bytes)) or not isinstance(overlays, Sequence):
            continue
        prepared = []
        for overlay in overlays:
            if not isinstance(overlay, Mapping):
                continue
            kind = str(overlay.get("kind") or "").strip()
            if kind not in EXTRA_OVERLAY_LAYER_BY_KIND:
                continue
            geometry = overlay.get("geometry") if isinstance(overlay.get("geometry"), Mapping) else None
            if geometry is None:
                continue
            path = geometry.get("path")
            if isinstance(path, (str, bytes)) or not isinstance(path, Sequence) or len(path) < 2:
                continue
            prepared.append((f"{kind}:{piece_id}:overlay:{_fingerprint(geometry)}", kind, geometry, path))
        prepared.sort(key=lambda item: item[0])
        seen: dict[str, int] = {}
        for base, kind, geometry, path in prepared:
            seen[base] = seen.get(base, 0) + 1
            path_key = base if seen[base] == 1 else f"{base}:{seen[base]}"
            closed = bool(geometry.get("closed"))
            verified_center = bool(geometry.get("toolpath")) and not closed
            points = _to_sheet(path, trim_x=trim_x, trim_y=trim_y, length_mm=length_mm)
            if points is None:
                entities.append(
                    _entity(
                        layer=EXTRA_OVERLAY_LAYER_BY_KIND[kind],
                        points=(),
                        closed=False,
                        entity_type="LWPOLYLINE",
                        role="invalid",
                        ring="unknown",
                        path_key=path_key,
                        piece_id=piece_id,
                        piece_label=label,
                    )
                )
                continue
            if closed:
                role = "region_boundary"
            elif verified_center:
                role = "tool_center"
            else:
                role = "mill_path_unverified"
            entities.append(
                _entity(
                    layer=EXTRA_OVERLAY_LAYER_BY_KIND[kind],
                    points=points,
                    closed=closed,
                    entity_type="LINE" if str(geometry.get("entity_type") or "").upper() == "LINE" else "LWPOLYLINE",
                    role=role,
                    ring="open" if not closed else "unknown",
                    path_key=path_key,
                    piece_id=piece_id,
                    piece_label=label,
                )
            )


def _append_parametric_source_overlays(
    entities: list[CncSourceEntity],
    pieces: Sequence[Mapping[str, Any]],
    *,
    trim_x: float,
    trim_y: float,
    length_mm: float,
) -> None:
    """Publish trusted add-on source vectors before resolving a tool.

    The centerline is selection/reference geometry only. It is deliberately
    not a cutter center and never enters NC as a ready path. Persisted DXF
    overlays win, so this fills only the missing system-plan representation.
    """

    for piece in pieces:
        piece_id = str(piece.get("piece_instance_id") or "")
        label = str(piece.get("label") or "")
        placement = _placement(piece)
        if not piece_id or placement is None or str(piece.get("piece_type") or "") == "Special":
            continue
        existing_layers = {
            entity.layer.upper()
            for entity in entities
            if entity.piece_instance_id == piece_id
        }
        values = machining_values(piece)
        try:
            liner_set = door_liners_from_source(piece)
        except DoorLinerError:
            liner_set = None
        specs_by_kind: dict[str, list[dict[str, Any]]] = {}
        if liner_set is not None and liner_set.enabled and liner_set.liners:
            specs_by_kind["liner"] = [
                {
                    "id": spec.liner_id,
                    "side": spec.side,
                    "offset_cm": spec.offset_cm,
                    "start_cm": spec.start_cm,
                    "length_cm": spec.length_cm,
                }
                for spec in liner_set.liners
            ]
        for kind in ("back_groove", "recessed_handle_cutout"):
            spec = values.get(kind) or {}
            if spec.get("enabled"):
                specs_by_kind[kind] = [{"id": "primary", **spec}]
        liner_piece = LinerPiece(
            placement["piece_type"],
            placement["width_cm"],
            placement["length_cm"],
            placement["clipped_corner_position"],
            float(placement["clipped_corner_width_cm"]),
            float(placement["clipped_corner_length_cm"]),
        )
        for kind, specs in specs_by_kind.items():
            layer = EXTRA_OVERLAY_LAYER_BY_KIND[kind].upper()
            if layer in existing_layers:
                continue
            width_cm = (
                float(liner_set.width_cm)
                if kind == "liner" and liner_set is not None
                else float((values.get(kind) or {}).get("width_cm") or 0)
            )
            if width_cm <= 0:
                continue
            for spec in specs:
                try:
                    local = liner_centerline_mm(
                        liner_piece,
                        str(spec.get("side") or ""),
                        float(spec.get("offset_cm") or 0),
                        width_cm,
                        float(spec.get("start_cm") or 0)
                        if spec.get("start_cm") not in (None, "")
                        else None,
                        float(spec.get("length_cm") or 0)
                        if spec.get("length_cm") not in (None, "")
                        else None,
                    )
                    points = _place_mill_path(
                        local,
                        placement,
                        trim_x=trim_x,
                        trim_y=trim_y,
                        length_mm=length_mm,
                    )
                except (LinerGeometryError, TypeError, ValueError):
                    continue
                if points is None or len(points) < 2:
                    continue
                entities.append(
                    _entity(
                        layer=EXTRA_OVERLAY_LAYER_BY_KIND[kind],
                        points=points,
                        closed=False,
                        entity_type="LWPOLYLINE",
                        role="source_geometry",
                        ring="open",
                        path_key=f"{kind}:{piece_id}:{spec['id']}",
                        piece_id=piece_id,
                        piece_label=label,
                    )
                )


def _capture_mill_display_paths(
    entities: Sequence[CncSourceEntity],
    *,
    roles: set[str] | None = None,
) -> dict[tuple[str, str], list[dict[str, Any]]]:
    """Keep open DXF/source paths for preview without changing NC geometry."""

    captured: dict[tuple[str, str], list[dict[str, Any]]] = {}
    visible_kinds = {"liner", "recessed_handle_cutout"}
    for entity in entities:
        kind = next(
            (
                key
                for key, layer in EXTRA_OVERLAY_LAYER_BY_KIND.items()
                if key in visible_kinds and entity.layer.upper() == layer.upper()
            ),
            "",
        )
        if (
            not kind
            or entity.closed
            or len(entity.points) < 2
            or (roles is not None and entity.role not in roles)
        ):
            continue
        captured.setdefault((kind, entity.piece_instance_id), []).append(
            {
                "path_key": entity.path_key,
                "points": [[float(point[0]), float(point[1])] for point in entity.points],
            }
        )
    return captured


def _plan_mill_display_paths(
    entities: Sequence[CncSourceEntity],
    pieces: Sequence[Mapping[str, Any]],
    catalog,
    *,
    plan: Mapping[str, Any],
    plan_diameters: Mapping[str, Any],
    trim_x: float,
    trim_y: float,
    length_mm: float,
    width_mm: float,
    manufacturing_mode: str,
) -> dict[tuple[str, str], list[dict[str, Any]]]:
    """Build preview-only paths with the approved plan's DXF tool diameters.

    Selected operational profiles still own motions and NC readiness. This
    copy exists only so an unassigned vector is drawn with the same geometry
    the approved plan exports to its machining layer instead of one reference
    centerline.
    """

    operation_presets: dict[str, str] = {}
    known_presets: dict[str, dict[str, Any]] = {}
    for kind, fieldname in LAYER_FIELDS:
        diameter = _positive(plan.get(fieldname))
        if diameter is None:
            continue
        preset_name = f"__DXF_DISPLAY_{kind}"
        operation_presets[kind] = preset_name
        known_presets[preset_name] = {
            "preset_name": preset_name,
            "tool_name": preset_name,
            "tool_number": "T1",
            "tool_diameter_mm": diameter,
            "spindle_speed_rpm": 1,
            "feed_rate_mm_min": 1,
            "plunge_rate_mm_min": 1,
            "enabled": True,
        }
    if not operation_presets:
        return {}

    preview_entities = list(entities)
    _apply_parametric_mills(
        preview_entities,
        pieces,
        catalog,
        trim_x=trim_x,
        trim_y=trim_y,
        length_mm=length_mm,
        width_mm=width_mm,
        operation_presets=operation_presets,
        path_overrides={},
        known_presets=known_presets,
        blocked_path=lambda _code, _path_key: None,
        manufacturing_mode=manufacturing_mode,
        require_upload_match=False,
        plan_diameters=plan_diameters,
    )
    return _capture_mill_display_paths(preview_entities, roles={"tool_center"})


def _display_path_center(points: Sequence[Sequence[float]]) -> tuple[float, float]:
    usable = [point for point in points if len(point) >= 2]
    if not usable:
        return (0.0, 0.0)
    return (
        sum(float(point[0]) for point in usable) / len(usable),
        sum(float(point[1]) for point in usable) / len(usable),
    )


def _attach_mill_display_paths(
    payload: dict[str, Any],
    captured: Mapping[tuple[str, str], Sequence[Mapping[str, Any]]],
) -> dict[str, Any]:
    """Publish preview-only source lines; motions and cutter-center points remain untouched."""

    for operation in payload.get("operations") or []:
        kind = str(operation.get("operation_key") or "")
        if kind not in {"liner", "recessed_handle_cutout"}:
            continue
        by_piece: dict[str, list[dict[str, Any]]] = {}
        for toolpath in operation.get("toolpaths") or []:
            by_piece.setdefault(str(toolpath.get("piece_instance_id") or ""), []).append(toolpath)
        for piece_id, toolpaths in by_piece.items():
            sources = [dict(source) for source in captured.get((kind, piece_id), ())]
            if not sources or not toolpaths:
                continue
            assigned: dict[int, list[list[list[float]]]] = {index: [] for index in range(len(toolpaths))}
            remaining = []
            for source in sources:
                exact = next(
                    (
                        index
                        for index, toolpath in enumerate(toolpaths)
                        if source.get("path_key")
                        and source.get("path_key") == toolpath.get("path_key")
                    ),
                    None,
                )
                points = source.get("points") or []
                if exact is None:
                    remaining.append(points)
                else:
                    assigned[exact].append(points)
            for points in remaining:
                source_center = _display_path_center(points)
                nearest = min(
                    range(len(toolpaths)),
                    key=lambda index: math.dist(
                        source_center,
                        _display_path_center(toolpaths[index].get("points") or []),
                    ),
                )
                assigned[nearest].append(points)
            for index, paths in assigned.items():
                if paths:
                    toolpaths[index]["display_paths"] = paths
    return payload


def _preset_diameter(name: str, known: Mapping[str, Mapping[str, Any]]) -> float | None:
    raw = known.get(str(name or "").strip())
    if not isinstance(raw, Mapping):
        return None
    try:
        preset = normalize_tool_preset(raw)
    except ToolPresetError:
        return None
    if not preset.enabled:
        return None
    return float(preset.tool_diameter_mm)


def _placement(piece: Mapping[str, Any]) -> dict[str, Any] | None:
    width = _positive(piece.get("original_width_cm"))
    length = _positive(piece.get("original_length_cm"))
    origin_x = _number(piece.get("x_mm"))
    origin_y = _number(piece.get("y_mm"))
    if width is None or length is None or origin_x is None or origin_y is None:
        return None
    return {
        "piece_type": str(piece.get("piece_type") or "Regular"),
        "width_cm": width,
        "length_cm": length,
        "x_mm": origin_x,
        "y_mm": origin_y,
        "quarter_turns": piece_quarter_turns(piece),
        "mirrored": bool(int(piece.get("corner_mirrored") or 0)),
        "clipped_corner_position": str(piece.get("clipped_corner_position") or "Top Right"),
        "clipped_corner_width_cm": _number(piece.get("clipped_corner_width_cm")) or 0.0,
        "clipped_corner_length_cm": _number(piece.get("clipped_corner_length_cm")) or 0.0,
    }


def _same_polyline(
    left: Sequence[tuple[float, float]],
    right: Sequence[tuple[float, float]],
) -> bool:
    if len(left) < 2 or len(right) < 2:
        return False
    for candidate in (tuple(right), tuple(reversed(right))):
        if len(candidate) != len(left):
            continue
        if all(math.dist(start, end) <= 0.05 for start, end in zip(left, candidate)):
            return True
    return False


def _on_ring(points: Sequence[tuple[float, float]], ring: Sequence[tuple[float, float]]) -> bool:
    if len(points) < 2 or len(ring) < 2:
        return False
    edges = list(zip(ring, ring[1:]))
    if math.dist(ring[0], ring[-1]) > 0.5:
        edges.append((ring[-1], ring[0]))
    return all(
        min(_point_segment_distance(point, start, end) for start, end in edges) <= 0.5
        for point in points
    )


def _keep_mill_outline(entities: list[CncSourceEntity], piece_id: str, layer: str) -> bool:
    """Leave source mill geometry on the board when the cutter center cannot be calculated."""

    kept = False
    updated: list[CncSourceEntity] = []
    for entity in entities:
        same_layer = entity.piece_instance_id == piece_id and entity.layer.upper() == layer.upper()
        if same_layer and len(entity.points) >= 2 and entity.role != "tool_center":
            updated.append(replace(entity, role="mill_diameter_required"))
            kept = True
            continue
        updated.append(entity)
    if kept:
        entities[:] = updated
    return kept


def _drop_layer(entities: list[CncSourceEntity], piece_id: str, layer: str) -> None:
    entities[:] = [
        entity
        for entity in entities
        if not (entity.piece_instance_id == piece_id and entity.layer.upper() == layer.upper())
    ]


def _layer_entities(
    entities: Sequence[CncSourceEntity],
    piece_id: str,
    layer: str,
) -> list[CncSourceEntity]:
    return [
        entity
        for entity in entities
        if entity.piece_instance_id == piece_id and entity.layer.upper() == layer.upper()
    ]


def _place_mill_path(
    path: Sequence[tuple[float, float]],
    placement: Mapping[str, Any],
    *,
    trim_x: float,
    trim_y: float,
    length_mm: float,
) -> list[tuple[float, float]] | None:
    width = float(placement["width_cm"]) * 10.0
    height = float(placement["length_cm"]) * 10.0
    placed = []
    for point in path:
        turned = transform_point(
            (float(point[0]), float(point[1])),
            mirrored=bool(placement.get("mirrored")),
            quarter_turns=int(placement["quarter_turns"]),
            width=width,
            height=height,
        )
        placed.append((turned[0] + float(placement["x_mm"]), turned[1] + float(placement["y_mm"])))
    return _to_sheet(placed, trim_x=trim_x, trim_y=trim_y, length_mm=length_mm)


def _to_canonical(
    sheet_points: Sequence[tuple[float, float]],
    placement: Mapping[str, Any],
    *,
    trim_x: float,
    trim_y: float,
    length_mm: float,
) -> list[tuple[float, float]]:
    width = float(placement["width_cm"]) * 10.0
    height = float(placement["length_cm"]) * 10.0
    canonical = []
    for point in sheet_points:
        usable = (point[0] - trim_x, length_mm - trim_y - point[1])
        local = (usable[0] - float(placement["x_mm"]), usable[1] - float(placement["y_mm"]))
        canonical.append(
            inverse_transform_point(
                local,
                mirrored=bool(placement.get("mirrored")),
                quarter_turns=int(placement["quarter_turns"]),
                width=width,
                height=height,
            )
        )
    return canonical


def _kind_specs(piece: Mapping[str, Any], kind: str, values: Mapping[str, Mapping[str, Any]]):
    if kind == "liner":
        try:
            liner_set = door_liners_from_source(piece)
        except DoorLinerError:
            return None
        if not liner_set.enabled or not liner_set.liners or liner_set.width_cm <= 0:
            return []
        if any(not str(spec.side or "").strip() for spec in liner_set.liners):
            return []
        return liner_set.width_cm, [
            {
                "id": spec.liner_id,
                "side": spec.side,
                "offset_cm": spec.offset_cm,
                "start_cm": spec.start_cm,
                "length_cm": spec.length_cm,
            }
            for spec in liner_set.liners
        ]
    spec = values[kind]
    if not spec["enabled"] or not str(spec["side"] or "").strip() or float(spec["width_cm"] or 0) <= 0:
        return []
    return float(spec["width_cm"]), [
        {
            "id": "primary",
            "side": spec["side"],
            "offset_cm": spec["offset_cm"],
            "start_cm": spec["start_cm"],
            "length_cm": spec["length_cm"],
        }
    ]


def _mill_issue(code: str) -> str:
    if code in {
        "liner_narrower_than_cutter",
        "rear_groove_oversize_unsafe",
        "rear_groove_neighbor_conflict",
    }:
        return code
    if code == "side_unavailable":
        return code
    if code == "cutter_diameter_invalid":
        return "mill_diameter_required"
    return "mill_parameters_missing"


def _overlay_spec_keys(
    existing: Sequence[CncSourceEntity],
    catalog_keys: Sequence[str],
    specs: Sequence[Mapping[str, Any]],
    solos: Sequence[Sequence[tuple[float, float]]],
    liner_piece: LinerPiece,
    width_cm: float,
    placement: Mapping[str, Any],
    *,
    trim_x: float,
    trim_y: float,
    length_mm: float,
) -> dict[int, str]:
    found: dict[int, str] = {}
    for entity in existing:
        if entity.path_key not in catalog_keys or len(entity.points) < 2:
            continue
        canonical = _to_canonical(
            entity.points,
            placement,
            trim_x=trim_x,
            trim_y=trim_y,
            length_mm=length_mm,
        )
        hits = []
        for index, spec in enumerate(specs):
            if _same_polyline(canonical, tuple(solos[index])):
                hits.append(index)
                continue
            try:
                region = liner_region_polygon_mm(
                    liner_piece,
                    spec["side"],
                    spec["offset_cm"],
                    width_cm,
                    spec["start_cm"],
                    spec["length_cm"],
                )
            except LinerGeometryError:
                continue
            if _on_ring(canonical, region) and _on_ring(region, canonical):
                hits.append(index)
        if len(hits) == 1 and hits[0] not in found:
            found[hits[0]] = entity.path_key
    return found


def _bind_mill_paths(
    kind: str,
    piece_id: str,
    catalog_keys: Sequence[str],
    generated: Sequence[Sequence[tuple[float, float]]],
    solos: Sequence[Sequence[tuple[float, float]]],
    specs: Sequence[Mapping[str, Any]],
    overlay_keys: Mapping[int, str],
) -> tuple[list[str], set[str], bool]:
    matches = []
    for path in generated:
        matches.append([index for index, solo in enumerate(solos) if _same_polyline(path, solo)])
    merged = any(len(hits) != 1 for hits in matches) or len(generated) != len(specs)
    used: set[str] = set()
    bindings = []
    for index, hits in enumerate(matches):
        key = ""
        if len(hits) == 1:
            spec_id = str(specs[hits[0]]["id"])
            exact = f"{kind}:{piece_id}:{spec_id}"
            key = exact if exact in catalog_keys else overlay_keys.get(hits[0], "")
        if not key and len(catalog_keys) == 1 and len(generated) == 1:
            key = catalog_keys[0]
        if not key:
            key = f"{kind}:{piece_id}:merged:{_fingerprint([[round(point[0], 3), round(point[1], 3)] for point in generated[index]])}"
        bindings.append(key)
        if key in catalog_keys:
            used.add(key)
    return bindings, {key for key in catalog_keys if key not in used}, merged


def _effective_mill_diameter(
    catalog_keys: Sequence[str],
    kind: str,
    operation_presets: Mapping[str, str],
    path_overrides: Mapping[str, str],
    known_presets: Mapping[str, Mapping[str, Any]],
) -> float | None | str:
    """Return one diameter, None when missing, or ``conflict`` when paths disagree."""

    keys = list(catalog_keys) or [""]
    diameters: set[float] = set()
    for key in keys:
        name = str(path_overrides.get(key) or operation_presets.get(kind) or "").strip()
        diameter = _preset_diameter(name, known_presets)
        if diameter is None:
            return None
        diameters.add(round(diameter, 3))
    if len(diameters) != 1:
        return "conflict"
    return next(iter(diameters))


def _approved_open_handles(existing: Sequence[CncSourceEntity]) -> list[CncSourceEntity]:
    """Open Handle Recess polylines already stored or read from the approved DXF."""

    return [
        entity
        for entity in existing
        if (
            not entity.closed
            and entity.role in {"tool_center", "mill_path_unverified"}
            and len(entity.points) >= 2
        )
    ]


def _consumed_handle_key(
    entity: CncSourceEntity,
    catalog_keys: Sequence[str],
    index: int,
    count: int,
    piece_id: str,
) -> str:
    if entity.path_key and (not catalog_keys or entity.path_key in catalog_keys):
        return entity.path_key
    if count == 1 and len(catalog_keys) == 1:
        return catalog_keys[0]
    if index < len(catalog_keys):
        return catalog_keys[index]
    if entity.path_key:
        return entity.path_key
    return f"recessed_handle_cutout:{piece_id}:approved:{index + 1}"


def _uploaded_matches_generated(
    existing: Sequence[CncSourceEntity],
    generated_sheet: Sequence[Sequence[tuple[float, float]]],
) -> bool:
    uploaded = [entity.points for entity in existing if len(entity.points) >= 2]
    if not uploaded:
        return False
    unused = list(range(len(uploaded)))
    for expected in generated_sheet:
        found = None
        for index in unused:
            if _same_polyline(uploaded[index], expected):
                found = index
                break
        if found is None:
            return False
        unused.remove(found)
    return not unused


def _replace_uploaded_mill_selection(
    entities: list[CncSourceEntity],
    piece_id: str,
    layer: str,
    source_vectors: Sequence[CncSourceEntity],
    selected_keys: set[str],
) -> None:
    """Keep the uploaded XY and identities after the piece's mill group is verified."""

    _drop_layer(entities, piece_id, layer)
    entities.extend(
        replace(
            vector,
            # LINE chains have already been collected for the source preview.
            entity_type="LWPOLYLINE",
            role="tool_center" if vector.path_key in selected_keys else "mill_diameter_required",
        )
        for vector in source_vectors
    )


def _apply_parametric_mills(
    entities: list[CncSourceEntity],
    pieces: Sequence[Mapping[str, Any]],
    catalog,
    *,
    trim_x: float,
    trim_y: float,
    length_mm: float,
    width_mm: float,
    operation_presets: Mapping[str, str],
    path_overrides: Mapping[str, str],
    known_presets: Mapping[str, Mapping[str, Any]],
    blocked_path,
    manufacturing_mode: str = _GENERATED,
    require_upload_match: bool = False,
    plan_diameters: Mapping[str, Any] | None = None,
) -> set[str]:
    """Replace a mill outline with the existing cutter-center path when it can be calculated."""

    absorbed: set[str] = set()
    board = (-trim_x, -trim_y, width_mm - trim_x, length_mm - trim_y)
    for piece in pieces:
        piece_id = str(piece.get("piece_instance_id") or "")
        label = str(piece.get("label") or "")
        if not piece_id:
            continue
        values = machining_values(piece)
        placement = _placement(piece)
        for kind in ("liner", "back_groove", "recessed_handle_cutout"):
            parsed = _kind_specs(piece, kind, values)
            if parsed is None:
                blocked_path("liner_specs_invalid", "")
                continue
            if not parsed:
                continue
            width_cm, specs = parsed
            layer = EXTRA_OVERLAY_LAYER_BY_KIND[kind]
            catalog_keys = [
                path.path_key
                for path in catalog.paths
                if path.piece_instance_id == piece_id and path.operation_key == kind
            ]
            existing = _layer_entities(entities, piece_id, layer)
            if not catalog_keys and not existing:
                continue
            # A source preview without a layer preset exposes the DXF keys.
            # Keep logical spec keys for full-group validation, and use only
            # the selected source keys to resolve the profile and freeze XY.
            source_vectors = (
                keyed_source_vectors(existing, kind)
                if require_upload_match and any(
                    key.startswith(f"{kind}:center:") for key in path_overrides
                )
                else []
            )
            selected_vectors = [
                vector for vector in source_vectors if path_overrides.get(vector.path_key)
            ]
            source_keys = {vector.path_key for vector in selected_vectors}
            layer_preset = str(operation_presets.get(kind) or "").strip()
            exact_overrides = set(path_overrides).intersection(catalog_keys)
            targeted_keys = set()
            targeted_specs = list(specs)
            preserved_source = []
            if not source_keys and not layer_preset and exact_overrides:
                targeted_keys = exact_overrides
                targeted_specs = [
                    spec
                    for spec in specs
                    if f"{kind}:{piece_id}:{spec['id']}" in targeted_keys
                ]
                preserved_source = [
                    entity
                    for entity in existing
                    if entity.path_key not in targeted_keys
                ]
                if targeted_specs:
                    catalog_keys = [key for key in catalog_keys if key in targeted_keys]
                else:
                    targeted_keys = set()
                    targeted_specs = list(specs)
            if manufacturing_mode in {_LEGACY, _UNKNOWN}:
                continue
            if any(
                vector.closed or not any(
                    not entity.closed and _same_polyline(vector.points, entity.points)
                    for entity in existing
                )
                for vector in selected_vectors
            ):
                # A display chain cannot replace multiple independent DXF centers.
                _drop_layer(entities, piece_id, layer)
                for key in sorted(source_keys):
                    blocked_path("mill_upload_mismatch", key)
                continue
            open_centers = [
                entity for entity in existing if not entity.closed and entity.role == "tool_center"
            ]
            issue_keys = sorted(source_keys) or catalog_keys
            if placement is None:
                if open_centers:
                    continue
                _drop_layer(entities, piece_id, layer)
                for key in issue_keys:
                    blocked_path("mill_placement_unknown", key)
                continue
            diameter = _effective_mill_diameter(
                issue_keys, kind, operation_presets, path_overrides, known_presets
            )
            if diameter == "conflict":
                _drop_layer(entities, piece_id, layer)
                for key in issue_keys:
                    blocked_path("mill_group_diameter_conflict", key)
                continue
            if diameter is None:
                if open_centers:
                    continue
                # Keep the approved outline visible and selectable. Do not invent a cutter center.
                if _keep_mill_outline(entities, piece_id, layer):
                    continue
                _drop_layer(entities, piece_id, layer)
                for key in issue_keys:
                    blocked_path("mill_diameter_required", key)
                continue
            cutter_diameter = float(diameter)
            from almdina_erp.almdina_erp.domain.cutting.addon_cutter_rules import (
                assess_piece_addons,
            )

            selected_fit = assess_piece_addons(
                piece,
                {**(plan_diameters or {}), kind: cutter_diameter},
            )
            selected_fit = [item for item in selected_fit if item.get("kind") == kind]
            if selected_fit:
                _drop_layer(entities, piece_id, layer)
                for key in issue_keys or [f"{kind}:{piece_id}:primary"]:
                    blocked_path(str(selected_fit[0].get("code") or "liner_narrower_than_cutter"), key)
                continue
            # The approved plan owns the cutter center. A different selected
            # diameter is rejected later and must not move the generated path.
            planned = diameter_for_kind(kind, plan_diameters or {})
            if planned is not None:
                cutter_diameter = float(planned)
            if kind == "recessed_handle_cutout":
                preserved_ids = {id(entity) for entity in preserved_source}
                approved = [
                    entity
                    for entity in _approved_open_handles(existing)
                    if id(entity) not in preserved_ids
                ]
                if approved or require_upload_match:
                    _drop_layer(entities, piece_id, layer)
                    entities.extend(preserved_source)
                    if not approved:
                        for key in issue_keys or [f"{kind}:{piece_id}:primary"]:
                            blocked_path("toolpath_missing", key)
                        continue
                    if source_keys:
                        _replace_uploaded_mill_selection(
                            entities, piece_id, layer, source_vectors, source_keys
                        )
                        continue
                    used: set[str] = set()
                    for index, entity in enumerate(approved):
                        key = _consumed_handle_key(
                            entity, catalog_keys, index, len(approved), piece_id
                        )
                        used.add(key)
                        entities.append(
                            _entity(
                                layer=layer,
                                points=entity.points,
                                closed=False,
                                entity_type=entity.entity_type or "LWPOLYLINE",
                                role="tool_center",
                                ring="open",
                                path_key=key,
                                piece_id=piece_id,
                                piece_label=label,
                            )
                        )
                    absorbed.update(key for key in catalog_keys if key not in used)
                    continue
                planned = diameter_for_kind(kind, plan_diameters or {})
                if planned is not None:
                    cutter_diameter = float(planned)
            liner_piece = LinerPiece(
                placement["piece_type"],
                placement["width_cm"],
                placement["length_cm"],
                placement["clipped_corner_position"],
                float(placement["clipped_corner_width_cm"]),
                float(placement["clipped_corner_length_cm"]),
            )
            mirrored = bool(placement.get("mirrored"))
            try:
                sawn = [
                    sawn_liner_ends(
                        liner_piece,
                        spec["side"],
                        origin_mm=(placement["x_mm"], placement["y_mm"]),
                        mirrored=mirrored,
                        quarter_turns=placement["quarter_turns"],
                        board=board,
                        start_cm=spec["start_cm"],
                        length_cm=spec["length_cm"],
                    )
                    for spec in targeted_specs
                ]
                solos = [
                    generate_toolpath(
                        kind=kind,
                        piece=liner_piece,
                        reference_side=spec["side"],
                        offset_cm=float(spec["offset_cm"]),
                        width_cm=float(width_cm),
                        start_cm=spec["start_cm"],
                        length_cm=spec["length_cm"],
                        cutter_diameter_mm=cutter_diameter,
                        start_sawn=sawn[index][0],
                        end_sawn=sawn[index][1],
                    )
                    for index, spec in enumerate(targeted_specs)
                ]
                if kind == "liner":
                    generated = generate_liner_set_toolpaths(
                        piece=liner_piece,
                        specs=targeted_specs,
                        width_cm=float(width_cm),
                        cutter_diameter_mm=cutter_diameter,
                        start_sawn=[item[0] for item in sawn],
                        end_sawn=[item[1] for item in sawn],
                    )
                else:
                    generated = solos
            except LinerGeometryError as exc:
                _drop_layer(entities, piece_id, layer)
                code = _mill_issue(exc.code)
                for key in issue_keys or [f"{kind}:{piece_id}:primary"]:
                    blocked_path(code, key)
                continue
            if not generated or any(len(path) < 2 for path in generated):
                _drop_layer(entities, piece_id, layer)
                for key in issue_keys:
                    blocked_path("mill_parameters_missing", key)
                continue
            sheet_generated = []
            for path in generated:
                sheet_points = _place_mill_path(
                    path,
                    placement,
                    trim_x=trim_x,
                    trim_y=trim_y,
                    length_mm=length_mm,
                )
                if not sheet_points:
                    sheet_generated = []
                    break
                sheet_generated.append(sheet_points)
            if not sheet_generated:
                _drop_layer(entities, piece_id, layer)
                for key in issue_keys:
                    blocked_path("geometry_invalid", key)
                continue
            if require_upload_match and existing:
                if not _uploaded_matches_generated(existing, sheet_generated):
                    _drop_layer(entities, piece_id, layer)
                    for key in issue_keys or [f"{kind}:{piece_id}:primary"]:
                        blocked_path("mill_upload_mismatch", key)
                    continue
            elif require_upload_match and not existing:
                for key in catalog_keys:
                    blocked_path("toolpath_missing", key)
                continue
            if source_keys:
                _replace_uploaded_mill_selection(
                    entities, piece_id, layer, source_vectors, source_keys
                )
                continue
            overlay_keys = _overlay_spec_keys(
                existing,
                catalog_keys,
                targeted_specs,
                solos,
                liner_piece,
                float(width_cm),
                placement,
                trim_x=trim_x,
                trim_y=trim_y,
                length_mm=length_mm,
            )
            bindings, unused, merged = _bind_mill_paths(
                kind, piece_id, catalog_keys, generated, solos, targeted_specs, overlay_keys
            )
            ambiguous = merged and any(
                str(path_overrides.get(key) or "").strip() not in {"", layer_preset}
                for key in catalog_keys
            )
            _drop_layer(entities, piece_id, layer)
            entities.extend(preserved_source)
            for path, key in zip(sheet_generated, bindings):
                entities.append(
                    _entity(
                        layer=layer,
                        points=path,
                        closed=False,
                        entity_type="LWPOLYLINE",
                        role="merged_mill_preset_ambiguous" if ambiguous else "tool_center",
                        ring="open",
                        path_key=key,
                        piece_id=piece_id,
                        piece_label=label,
                    )
                )
            absorbed.update(unused)
            if ambiguous:
                for key in unused:
                    blocked_path("merged_mill_preset_ambiguous", key)
    return absorbed


__all__ = ["compile_sheet_program"]
