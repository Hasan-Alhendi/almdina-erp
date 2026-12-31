from __future__ import annotations

from ..calculation_control import check_cancelled
from typing import Any

from ..search_trace import trace_event, trace_enabled
from ..primitives import make_placed_piece, orientations_for, round_value


def create_skyline_sheet(
    sheet_no: int,
    board_w_cm: float,
    board_h_cm: float,
) -> dict[str, Any]:
    return {
        "sheet_no": sheet_no,
        "w": board_w_cm,
        "h": board_h_cm,
        "pieces": [],
        "skyline": [{"x": 0.0, "y": 0.0, "w": board_w_cm}],
    }


def skyline_rect_fits(
    sheet: dict[str, Any],
    index: int,
    w: float,
    h: float,
) -> dict[str, float] | None:
    x = sheet["skyline"][index]["x"]
    if x + w > sheet["w"]:
        return None
    width_left = w
    y = sheet["skyline"][index]["y"]
    current_index = index
    while width_left > 0:
        check_cancelled()
        if current_index >= len(sheet["skyline"]):
            return None
        y = max(y, sheet["skyline"][current_index]["y"])
        if y + h > sheet["h"]:
            return None
        width_left -= sheet["skyline"][current_index]["w"]
        current_index += 1
    return {"x": x, "y": y}


def _skyline_waste(
    sheet: dict[str, Any],
    index: int,
    width: float,
    y_pos: float,
) -> float:
    """Area between the skyline and the bottom of a candidate placement."""

    waste = 0.0
    remaining = width
    current = index
    while remaining > 1e-9 and current < len(sheet["skyline"]):
        check_cancelled()
        segment = sheet["skyline"][current]
        used = min(segment["w"], remaining)
        waste += max(0.0, y_pos - segment["y"]) * used
        remaining -= segment["w"]
        current += 1
    return waste


def skyline_find_position(
    sheet: dict[str, Any],
    piece: dict[str, Any],
    mode: str,
) -> dict[str, Any] | None:
    best = None
    for index in range(len(sheet["skyline"])):
        for orientation in orientations_for(piece):
            position = skyline_rect_fits(
                sheet,
                index,
                orientation["w"],
                orientation["h"],
            )
            if not position:
                trace_event("position", piece_instance_id=piece.get("piece_instance_id"),
                            sheet_no=sheet.get("sheet_no"), skyline_index=index, reason="skyline_fit_failed",
                            rotated=orientation["rotated"])
                continue
            if mode == "best_fit":
                waste = _skyline_waste(sheet, index, orientation["w"], position["y"])
                score = waste * 1000000 + position["y"] * 1000 + position["x"]
            else:
                score = position["y"] * 100000 + position["x"]
            better = best is None or score < best["score"]
            if trace_enabled():
                trace_event("position", piece_instance_id=piece.get("piece_instance_id"),
                            sheet_no=sheet.get("sheet_no"), x=position["x"], y=position["y"],
                            rotated=orientation["rotated"], search_score=score,
                            reason="better_score" if better else "rank_rejected")
            if better:
                best = {
                    "index": index,
                    "x": position["x"],
                    "y": position["y"],
                    "w": orientation["w"],
                    "h": orientation["h"],
                    "rotated": orientation["rotated"],
                    "score": score,
                }
    return best


def skyline_merge(sheet: dict[str, Any]) -> None:
    index = 0
    while index < len(sheet["skyline"]) - 1:
        check_cancelled()
        if round_value(sheet["skyline"][index]["y"], 3) == round_value(
            sheet["skyline"][index + 1]["y"], 3
        ):
            sheet["skyline"][index]["w"] += sheet["skyline"][index + 1]["w"]
            sheet["skyline"].pop(index + 1)
        else:
            index += 1


def skyline_add_level(
    sheet: dict[str, Any],
    position: dict[str, Any],
    kerf_cm: float,
) -> None:
    new_node = {
        "x": position["x"],
        "y": position["y"] + position["h"] + kerf_cm,
        "w": min(
            position["w"] + kerf_cm,
            sheet["w"] - position["x"],
        ),
    }
    sheet["skyline"].insert(position["index"], new_node)
    index = position["index"] + 1
    while index < len(sheet["skyline"]):
        check_cancelled()
        previous = sheet["skyline"][index - 1]
        current = sheet["skyline"][index]
        if current["x"] < previous["x"] + previous["w"]:
            shrink = previous["x"] + previous["w"] - current["x"]
            current["x"] += shrink
            current["w"] -= shrink
            if current["w"] <= 0:
                sheet["skyline"].pop(index)
                continue
            break
        break
    skyline_merge(sheet)


def pack_skyline(
    pieces: list[dict[str, Any]],
    board_w_cm: float,
    board_h_cm: float,
    kerf_cm: float,
    mode: str,
) -> dict[str, Any]:
    sheets: list[dict[str, Any]] = []
    unplaced: list[dict[str, Any]] = []
    for piece in pieces:
        placed = False
        for sheet in sheets:
            position = skyline_find_position(sheet, piece, mode)
            if position:
                sheet["pieces"].append(
                    make_placed_piece(
                        piece,
                        position["x"],
                        position["y"],
                        position["w"],
                        position["h"],
                        position["rotated"],
                    )
                )
                trace_event("position", piece_instance_id=piece.get("piece_instance_id"),
                            sheet_no=sheet.get("sheet_no"), x=position["x"], y=position["y"],
                            rotated=position["rotated"], reason="placed")
                skyline_add_level(sheet, position, kerf_cm)
                placed = True
                break
        if not placed:
            sheet = create_skyline_sheet(
                len(sheets) + 1,
                board_w_cm,
                board_h_cm,
            )
            position = skyline_find_position(sheet, piece, mode)
            if position:
                sheet["pieces"].append(
                    make_placed_piece(
                        piece,
                        position["x"],
                        position["y"],
                        position["w"],
                        position["h"],
                        position["rotated"],
                    )
                )
                trace_event("position", piece_instance_id=piece.get("piece_instance_id"),
                            sheet_no=sheet.get("sheet_no"), x=position["x"], y=position["y"],
                            rotated=position["rotated"], reason="placed")
                skyline_add_level(sheet, position, kerf_cm)
                sheets.append(sheet)
            else:
                unplaced.append(piece)
    for sheet in sheets:
        sheet.pop("skyline", None)
    return {"sheets": sheets, "unplaced": unplaced}


__all__ = [
    "create_skyline_sheet",
    "pack_skyline",
    "skyline_add_level",
    "skyline_find_position",
    "skyline_merge",
    "skyline_rect_fits",
]
