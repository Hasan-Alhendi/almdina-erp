"""Pure helpers for Door Cutting Order Version activity sanitization.

Classifies and allowlists Version.data for timeline presentation. Framework-free.
"""

from __future__ import annotations

import json
from typing import Any


CAT_PIECES = "pieces"
CAT_EDGE_ADDONS = "edge_addons"
CAT_CALC_COST = "calc_cost"

USER_DIMENSION_FIELDS = frozenset({"width_cm", "length_cm"})
USER_DATA_FIELDS = frozenset({"qty", "piece_type", "allow_rotation", "notes"})
EDGE_ACTIVITY_FIELDS = frozenset(
    {
        "edge_long_right",
        "edge_long_left",
        "edge_width_top",
        "edge_width_bottom",
        "edge_break",
        "edge_break_only",
        "edge_long_right_type_override",
        "edge_long_left_type_override",
        "edge_width_top_type_override",
        "edge_width_bottom_type_override",
    }
)
ADDON_ACTIVITY_FIELDS = frozenset(
    {
        "extra_double",
        "extra_double_reference_sides",
        "extra_full_door_double",
        "extra_liner",
        "liner_specs_json",
        "liner_width_cm",
        "liner_reference_side",
        "liner_offset_cm",
        "liner_start_cm",
        "liner_length_cm",
        "extra_back_groove",
        "back_groove_reference_side",
        "back_groove_width_cm",
        "back_groove_offset_cm",
        "back_groove_start_cm",
        "back_groove_length_cm",
        "extra_recessed_handle_cutout",
        "recessed_handle_reference_side",
        "recessed_handle_width_cm",
        "recessed_handle_offset_cm",
        "recessed_handle_start_cm",
        "recessed_handle_length_cm",
    }
)
DERIVED_FIELDS = frozenset(
    {
        "cut_width_cm",
        "cut_length_cm",
        "cut_size_label",
        "area_m2",
        "edge_meters",
        "edge_long_meters",
        "edge_width_meters",
        "edge_break_meters",
        "edge_break_length_cm",
        "edge_long_thickness_mm",
        "edge_width_thickness_mm",
        "edge_thickness_mm",
        "edge_long_type",
        "edge_width_type",
    }
)
CHILD_ALLOWLIST = (
    USER_DIMENSION_FIELDS
    | USER_DATA_FIELDS
    | EDGE_ACTIVITY_FIELDS
    | ADDON_ACTIVITY_FIELDS
    | DERIVED_FIELDS
    | frozenset({"piece_no", "name"})
)
PARENT_OPERATIONAL_FIELDS = frozenset(
    {
        "total_area_m2",
        "total_edge_meters",
        "required_boards",
        "waste_area_m2",
        "waste_percent",
    }
)
PARENT_FINANCIAL_FIELDS = frozenset(
    {
        "mdf_cost_usd",
        "cutting_cost_usd",
        "edge_cost_usd",
        "total_cost_usd",
    }
)
PARENT_EDGE_FIELDS = frozenset({"default_edge_type"})
PARENT_FINANCIAL_INPUT_FIELDS = frozenset(
    {
        "board_rate_usd",
        "cutting_cost_per_board_usd",
    }
)
PARENT_DIRECT_FIELDS = frozenset(
    {
        "customer",
        "order_date",
        "order_notes",
        "order_cutting_machine",
        "board_description",
        "board_length_cm",
        "board_width_cm",
        "default_edge_type",
        "edge_color",
        "allow_piece_mirroring",
        "board_rate_usd",
        "cutting_cost_per_board_usd",
    }
)
PARENT_DERIVED_FIELDS = frozenset(
    {
        "total_area_m2",
        "total_edge_meters",
        "required_boards",
        "waste_area_m2",
        "waste_percent",
        "mdf_cost_usd",
        "cutting_cost_usd",
        "edge_cost_usd",
        "total_cost_usd",
        "special_shapes_baseline_cost_usd",
        "special_shapes_estimated_total_usd",
        "special_shapes_final_total_usd",
        "extra_addons_total_usd",
        "customer_quote_total_usd",
        "customer_quote_status",
        "material_variance_cost_usd",
        "actual_cost_usd",
        "packing_method",
        "packing_score",
        "engine_version",
        "full_board_length_mm",
        "full_board_width_mm",
        "important_note_preview",
        "important_note_comment",
    }
)
CHILD_DIRECT_FIELDS = (
    USER_DIMENSION_FIELDS
    | USER_DATA_FIELDS
    | EDGE_ACTIVITY_FIELDS
    | ADDON_ACTIVITY_FIELDS
    | frozenset(
        {
            "glass_margin_mm",
            "glass_margin_mode",
            "glass_margin_top_mm",
            "glass_margin_bottom_mm",
            "glass_margin_right_mm",
            "glass_margin_left_mm",
            "clipped_corner_position",
            "clipped_corner_width_cm",
            "clipped_corner_length_cm",
            "special_shape_drawing_json",
            "special_shape_geometry_json",
            "special_shape_custom_unit_price_usd",
            "special_shape_price_note",
            "clipped_corner_edge_price_note",
        }
    )
)
CHILD_DUAL_FIELDS = frozenset(
    {
        "liner_length_cm",
        "back_groove_length_cm",
        "recessed_handle_length_cm",
    }
)
CHILD_FINANCIAL_INPUT_FIELDS = frozenset(
    {
        "special_shape_custom_unit_price_usd",
    }
)
CHILD_DERIVED_FIELDS = DERIVED_FIELDS | frozenset(
    {
        "piece_no",
        "piece_instance_id",
        "edge_type",
        "edge_rate_usd",
        "edge_long_rate_usd",
        "edge_width_rate_usd",
        "edge_break_rate_usd",
        "edge_cost_usd",
        "edge_long_cost_usd",
        "edge_width_cost_usd",
        "edge_break_cost_usd",
        "extra_double_unit_price_usd",
        "extra_double_total_usd",
        "extra_full_door_double_unit_price_usd",
        "extra_full_door_double_total_usd",
        "extra_liner_unit_price_usd",
        "extra_liner_total_usd",
        "extra_back_groove_unit_price_usd",
        "extra_back_groove_total_usd",
        "extra_recessed_handle_cutout_unit_price_usd",
        "extra_recessed_handle_cutout_total_usd",
        "extra_addons_total_usd",
        "special_shape_status",
        "special_shape_drawing_updated_by",
        "special_shape_drawing_updated_on",
        "special_shape_estimated_unit_price_usd",
        "special_shape_final_unit_price_usd",
        "special_shape_price_status",
        "special_shape_price_approved_by",
        "special_shape_price_approved_on",
        "clipped_corner_edge_price_usd",
        "clipped_corner_edge_price_status",
        "clipped_corner_edge_price_set_by",
        "clipped_corner_edge_price_set_on",
    }
)
CHILD_ADDED_KEEP_FIELDS = CHILD_DIRECT_FIELDS | CHILD_DUAL_FIELDS | frozenset(
    {"name", "piece_no"}
)

# Tracking / status fields stripped from Version presentation (auto sync noise).
PARENT_STRIP_FIELDS = frozenset(
    {
        "approved_plan",
        "drawing_dxf_status",
        "status",
        "department_status",
        "current_assignee",
        "current_department",
        "current_production_stage",
        "production_path",
        "cancellation_snapshot",
        "modified",
        "modified_by",
    }
)

PIECES_TABLE = "pieces"
CATEGORY_ALL = "all"
CATEGORY_FILTERS = frozenset(
    {CATEGORY_ALL, CAT_PIECES, CAT_EDGE_ADDONS, CAT_CALC_COST}
)


def parse_version_data(raw: Any) -> dict[str, Any] | None:
    if raw is None or raw == "":
        return None
    if isinstance(raw, dict):
        return raw
    if not isinstance(raw, str):
        return None
    try:
        parsed = json.loads(raw)
    except (TypeError, ValueError, json.JSONDecodeError):
        return None
    return parsed if isinstance(parsed, dict) else None


def _is_sensitive_field(fieldname: str) -> bool:
    name = str(fieldname or "")
    lower = name.lower()
    if lower.endswith("_usd") or "cost" in lower or "price" in lower or "rate" in lower:
        return True
    if "geometry" in lower or lower.endswith("_json"):
        # liner_specs_json is allowlisted explicitly above for edge/add-on activity.
        return name not in ADDON_ACTIVITY_FIELDS
    return False


def _sanitize_change_triplet(
    fieldname: Any,
    old: Any,
    new: Any,
    *,
    allow: frozenset[str],
    include_financial: bool,
) -> list[Any] | None:
    name = str(fieldname or "").strip()
    if not name or name in PARENT_STRIP_FIELDS:
        return None
    financial_visible = PARENT_FINANCIAL_FIELDS | PARENT_FINANCIAL_INPUT_FIELDS | CHILD_FINANCIAL_INPUT_FIELDS
    if name in financial_visible and not include_financial:
        return None
    if name not in allow:
        return None
    if _is_sensitive_field(name) and name not in financial_visible and name not in ADDON_ACTIVITY_FIELDS:
        return None
    if isinstance(old, (dict, list)) or isinstance(new, (dict, list)):
        # Keep liner_specs_json as scalar/string only.
        if name != "liner_specs_json":
            return None
        if isinstance(old, (dict, list)):
            old = json.dumps(old, ensure_ascii=False) if old else ""
        if isinstance(new, (dict, list)):
            new = json.dumps(new, ensure_ascii=False) if new else ""
    return [name, old, new]


def _sanitize_row_dict(
    row: Any,
    *,
    include_financial: bool,
) -> dict[str, Any] | None:
    if not isinstance(row, dict):
        return None
    out: dict[str, Any] = {}
    for key, value in row.items():
        name = str(key or "").strip()
        if not name or name not in (CHILD_ALLOWLIST | CHILD_FINANCIAL_INPUT_FIELDS):
            continue
        financial_visible = PARENT_FINANCIAL_FIELDS | CHILD_FINANCIAL_INPUT_FIELDS
        if name in financial_visible and not include_financial:
            continue
        if (
            _is_sensitive_field(name)
            and name not in ADDON_ACTIVITY_FIELDS
            and name not in CHILD_FINANCIAL_INPUT_FIELDS
        ):
            continue
        if isinstance(value, (dict, list)) and name != "liner_specs_json":
            continue
        if name == "liner_specs_json" and isinstance(value, (dict, list)):
            value = json.dumps(value, ensure_ascii=False)
        out[name] = value
    return out or None


def sanitize_order_version_data(
    raw: Any,
    *,
    include_financial: bool,
) -> dict[str, Any] | None:
    """Return allowlisted Version.data for Door Cutting Order activity."""

    data = parse_version_data(raw)
    if not data:
        return None

    parent_allow = (
        PARENT_OPERATIONAL_FIELDS
        | PARENT_EDGE_FIELDS
        | (
            (PARENT_FINANCIAL_FIELDS | PARENT_FINANCIAL_INPUT_FIELDS)
            if include_financial
            else frozenset()
        )
    )

    changed: list[list[Any]] = []
    for entry in data.get("changed") or []:
        if not isinstance(entry, (list, tuple)) or len(entry) < 3:
            continue
        cleaned = _sanitize_change_triplet(
            entry[0],
            entry[1],
            entry[2],
            allow=parent_allow,
            include_financial=include_financial,
        )
        if cleaned:
            changed.append(cleaned)

    row_changed: list[list[Any]] = []
    for entry in data.get("row_changed") or []:
        if not isinstance(entry, (list, tuple)) or len(entry) < 4:
            continue
        table = str(entry[0] or "")
        if table != PIECES_TABLE:
            continue
        field_changes = []
        for change in entry[3] or []:
            if not isinstance(change, (list, tuple)) or len(change) < 3:
                continue
            cleaned = _sanitize_change_triplet(
                change[0],
                change[1],
                change[2],
                allow=CHILD_ALLOWLIST | CHILD_FINANCIAL_INPUT_FIELDS,
                include_financial=include_financial,
            )
            if cleaned:
                field_changes.append(cleaned)
        if not field_changes:
            continue
        row_changed.append([table, entry[1], entry[2], field_changes])

    added: list[list[Any]] = []
    for entry in data.get("added") or []:
        if not isinstance(entry, (list, tuple)) or len(entry) < 2:
            continue
        if str(entry[0] or "") != PIECES_TABLE:
            continue
        row = _sanitize_row_dict(entry[1], include_financial=False)
        if row:
            added.append([PIECES_TABLE, row])

    removed: list[list[Any]] = []
    for entry in data.get("removed") or []:
        if not isinstance(entry, (list, tuple)) or len(entry) < 2:
            continue
        if str(entry[0] or "") != PIECES_TABLE:
            continue
        row = _sanitize_row_dict(entry[1], include_financial=False)
        if row:
            removed.append([PIECES_TABLE, row])

    if not (changed or row_changed or added or removed):
        return None

    return {
        "changed": changed,
        "row_changed": row_changed,
        "added": added,
        "removed": removed,
    }


def classify_order_version_categories(data: dict[str, Any] | None) -> list[str]:
    """Return stable category tags for a sanitized Version payload."""

    if not data:
        return []
    cats: set[str] = set()

    for entry in data.get("changed") or []:
        if not isinstance(entry, (list, tuple)) or not entry:
            continue
        field = str(entry[0] or "")
        if (
            field in PARENT_OPERATIONAL_FIELDS
            or field in PARENT_FINANCIAL_FIELDS
            or field in PARENT_FINANCIAL_INPUT_FIELDS
        ):
            cats.add(CAT_CALC_COST)
        if field in PARENT_EDGE_FIELDS:
            cats.add(CAT_EDGE_ADDONS)

    for entry in data.get("row_changed") or []:
        if not isinstance(entry, (list, tuple)) or len(entry) < 4:
            continue
        if str(entry[0] or "") != PIECES_TABLE:
            continue
        has_piece = False
        has_edge = False
        for change in entry[3] or []:
            if not isinstance(change, (list, tuple)) or not change:
                continue
            field = str(change[0] or "")
            if field in USER_DIMENSION_FIELDS or field in USER_DATA_FIELDS or field in DERIVED_FIELDS:
                has_piece = True
            if field in EDGE_ACTIVITY_FIELDS or field in ADDON_ACTIVITY_FIELDS:
                has_edge = True
            if field in CHILD_FINANCIAL_INPUT_FIELDS:
                cats.add(CAT_CALC_COST)
        if has_piece:
            cats.add(CAT_PIECES)
        if has_edge:
            cats.add(CAT_EDGE_ADDONS)
        if not has_piece and not has_edge and (entry[3] or []):
            cats.add(CAT_PIECES)

    if data.get("added") or data.get("removed"):
        cats.add(CAT_PIECES)
        # Added rows may carry edge/add-on defaults.
        for entry in data.get("added") or []:
            row = entry[1] if isinstance(entry, (list, tuple)) and len(entry) > 1 else None
            if not isinstance(row, dict):
                continue
            if any(key in EDGE_ACTIVITY_FIELDS or key in ADDON_ACTIVITY_FIELDS for key in row):
                cats.add(CAT_EDGE_ADDONS)
                break

    return sorted(cats)


def version_matches_category(categories: list[str], category: str | None) -> bool:
    selected = str(category or CATEGORY_ALL).strip() or CATEGORY_ALL
    if selected == CATEGORY_ALL:
        return bool(categories)
    if selected not in CATEGORY_FILTERS:
        return False
    return selected in categories


def order_version_event_id(version_name: str) -> str:
    return f"dco-version:{str(version_name or '').strip()}"


def activity_values_differ(old: Any, new: Any) -> bool:
    """Return True when two stored/submitted values are not the same business value."""

    if old is None:
        old = ""
    if new is None:
        new = ""
    if isinstance(old, bool) or isinstance(new, bool):
        return bool(old) != bool(new)
    try:
        if str(old).strip() != "" and str(new).strip() != "":
            return abs(float(old) - float(new)) > 1e-9
    except (TypeError, ValueError):
        pass
    if isinstance(old, (dict, list)) or isinstance(new, (dict, list)):
        left = json.dumps(old, ensure_ascii=False, sort_keys=True) if old else ""
        right = json.dumps(new, ensure_ascii=False, sort_keys=True) if new else ""
        return left != right
    return str(old) != str(new)


def _keep_direct_change(
    fieldname: str,
    old: Any,
    new: Any,
    *,
    submitted: Any,
    previous: Any,
    dual_fields: frozenset[str],
    derived_fields: frozenset[str],
) -> bool:
    name = str(fieldname or "").strip()
    if not name or name in derived_fields or name in PARENT_STRIP_FIELDS:
        return False
    if not activity_values_differ(old, new):
        return False
    if name in dual_fields:
        # Dual fields are logged only when the pre-calculation submitted value
        # actually changed. Recalculation alone must not create an event.
        return activity_values_differ(previous, submitted)
    return True


def _filter_row_snapshot(row: Any) -> dict[str, Any] | None:
    if not isinstance(row, dict):
        return None
    kept = {
        key: value
        for key, value in row.items()
        if str(key or "") in CHILD_ADDED_KEEP_FIELDS
    }
    return kept or None


def filter_direct_order_version_data(
    raw: Any,
    snapshot: dict[str, Any] | None,
) -> dict[str, Any] | None:
    """Keep direct Door Cutting Order edits and drop automatic dependents.

    ``snapshot`` holds previous DB values and the pre-calculation submitted
    values captured before order validate. Historical Version payloads are not
    passed through this function.
    """

    data = parse_version_data(raw)
    if not data:
        return None
    snapshot = snapshot or {}
    piece_snapshots = snapshot.get("pieces") or {}

    changed: list[list[Any]] = []
    for entry in data.get("changed") or []:
        if not isinstance(entry, (list, tuple)) or len(entry) < 3:
            continue
        fieldname = str(entry[0] or "").strip()
        if _keep_direct_change(
            fieldname,
            entry[1],
            entry[2],
            submitted=entry[2],
            previous=entry[1],
            dual_fields=frozenset(),
            derived_fields=PARENT_DERIVED_FIELDS,
        ):
            changed.append([fieldname, entry[1], entry[2]])

    row_changed: list[list[Any]] = []
    for entry in data.get("row_changed") or []:
        if not isinstance(entry, (list, tuple)) or len(entry) < 4:
            continue
        table = str(entry[0] or "")
        if table != PIECES_TABLE:
            continue
        row_name = str(entry[2] or "")
        row_snapshot = piece_snapshots.get(row_name) or {}
        previous_row = row_snapshot.get("previous") or {}
        submitted_row = row_snapshot.get("submitted") or {}
        field_changes = []
        for change in entry[3] or []:
            if not isinstance(change, (list, tuple)) or len(change) < 3:
                continue
            fieldname = str(change[0] or "").strip()
            if _keep_direct_change(
                fieldname,
                change[1],
                change[2],
                submitted=submitted_row.get(fieldname, change[2]),
                previous=previous_row.get(fieldname, change[1]),
                dual_fields=CHILD_DUAL_FIELDS,
                derived_fields=CHILD_DERIVED_FIELDS,
            ):
                field_changes.append([fieldname, change[1], change[2]])
        if field_changes:
            row_changed.append([table, entry[1], entry[2], field_changes])

    added: list[list[Any]] = []
    for entry in data.get("added") or []:
        if not isinstance(entry, (list, tuple)) or len(entry) < 2:
            continue
        if str(entry[0] or "") != PIECES_TABLE:
            continue
        row = _filter_row_snapshot(entry[1])
        if row:
            added.append([PIECES_TABLE, row])

    removed: list[list[Any]] = []
    for entry in data.get("removed") or []:
        if not isinstance(entry, (list, tuple)) or len(entry) < 2:
            continue
        if str(entry[0] or "") != PIECES_TABLE:
            continue
        row = _filter_row_snapshot(entry[1])
        if row:
            removed.append([PIECES_TABLE, row])

    filtered = dict(data)
    filtered["changed"] = changed
    filtered["row_changed"] = row_changed
    filtered["added"] = added
    filtered["removed"] = removed
    return filtered


__all__ = [
    "CAT_CALC_COST",
    "CAT_EDGE_ADDONS",
    "CAT_PIECES",
    "CATEGORY_ALL",
    "CATEGORY_FILTERS",
    "CHILD_DUAL_FIELDS",
    "activity_values_differ",
    "classify_order_version_categories",
    "filter_direct_order_version_data",
    "order_version_event_id",
    "parse_version_data",
    "sanitize_order_version_data",
    "version_matches_category",
]
