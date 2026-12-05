from __future__ import annotations

import json
from pathlib import Path


APP_ROOT = Path(__file__).resolve().parents[1]
FORM_JSON = APP_ROOT / "almdina_erp" / "doctype" / "door_cutting_order" / "door_cutting_order.json"
UX_JS = (
    APP_ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "order_entry"
    / "door_cutting_order_operator_ux.js"
)
KEYBOARD_COLUMNS_JS = (
    APP_ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "order_entry"
    / "measurements"
    / "door_cutting_order_keyboard_columns_ux.js"
)
COMPACT_MEASUREMENTS_JS = (
    APP_ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "order_entry"
    / "measurements"
    / "door_cutting_order_compact_measurements_ux.js"
)
HOOKS = APP_ROOT / "frontend_assets.py"


def test_order_form_uses_operator_first_tabs_and_dedicated_fast_measurements_surface():
    payload = json.loads(FORM_JSON.read_text(encoding="utf-8"))
    fields = {field["fieldname"]: field for field in payload["fields"]}

    assert fields["order_tab"]["fieldtype"] == "Tab Break"
    assert fields["results_tab"]["fieldtype"] == "Tab Break"
    assert fields["operator_status_strip"]["fieldtype"] == "HTML"
    assert "board_summary_html" not in fields
    assert fields["board_description"]["fieldtype"] == "Data"
    assert fields["board_length_cm"]["fieldtype"] == "Float"
    assert fields["board_width_cm"]["fieldtype"] == "Float"
    assert fields["pieces_fast_entry"]["fieldtype"] == "HTML"

    # The native Frappe editable grid is kept only as the authoritative child-table
    # storage surface. Operators use the dedicated HTML editor, avoiding active-row
    # semantics, delayed control creation and checkbox double-click behaviour. Since
    # the storage field is hidden, it must not use Frappe's schema-level mandatory
    # validation; the server controller enforces at least one valid piece row.
    assert fields["pieces"]["fieldtype"] == "Table"
    assert fields["pieces"].get("hidden") == 1
    assert fields["pieces"].get("reqd") != 1

    for fieldname in (
        "status",
        "revision",
        "approved_plan",
        "board_item",
        "full_board_length_mm",
        "full_board_width_mm",
    ):
        assert fields[fieldname].get("hidden") == 1, fieldname

    for deleted in ("board_material", "board_color", "board_thickness_mm"):
        assert deleted not in fields
        assert deleted not in payload["field_order"]

    order = payload["field_order"]
    assert order.index("customer") < order.index("board_description") < order.index("pieces_fast_entry")
    assert order.index("board_description") < order.index("board_length_cm") < order.index("board_width_cm")
    assert order.index("pieces_fast_entry") < order.index("pieces") < order.index("results_tab")


def test_measurement_keyboard_flow_is_plain_dom_width_tab_length_enter_next_width():
    source = UX_JS.read_text(encoding="utf-8")
    required_fragments = [
        'class="dco-fast-input" type="number"',
        'data-field="${fieldname}"',
        'event.key === "Tab" && !event.shiftKey && fieldname === "width_cm"',
        "the browser moves directly to Length with zero Frappe row activation",
        'event.key === "Enter" && fieldname === "length_cm"',
        "moveToNextWidth(currentFrm, tr)",
        "focusWidth(next)",
        "revealInMeasurementTable(next)",
        'input.focus({ preventScroll:true })',
        "DOM insertion and focus are both synchronous",
    ]
    move = source.split("function moveToNextWidth", 1)[1].split("function applyCornerEdgeCheck", 1)[0]
    assert "scrollIntoView" not in move
    assert "function revealInMeasurementTable(target)" in source
    assert "scroller.scrollLeft = left" in source
    missing = [fragment for fragment in required_fragments if fragment not in source]
    assert not missing, f"Missing fast keyboard UX fragments: {missing}"

    tab_block = source.split('if (event.key === "Tab" && !event.shiftKey && fieldname === "width_cm")', 1)[1]
    tab_block = tab_block.split('if (event.key === "Enter" && fieldname === "width_cm")', 1)[0]
    assert "preventDefault" not in tab_block
    assert "setTimeout" not in tab_block
    assert "toggle_editable_row" not in tab_block
    assert ".click(" not in tab_block


def test_piece_dimensions_display_latin_digits_without_changing_stored_numbers():
    source = UX_JS.read_text(encoding="utf-8")
    dimension = source.split("const dimensionInput = ", 1)[1].split("const pieceType", 1)[0]
    assert 'type="text"' in dimension
    assert 'lang="en"' in dimension
    assert 'dir="ltr"' in dimension
    assert 'inputmode="decimal"' in dimension
    assert 'type="number"' not in dimension
    assert "planDimensionInsert" in source
    qty = source.split('data-field="qty"', 1)[0]
    assert 'type="number"' in qty[-220:]


def test_arrow_keys_navigate_cells_without_changing_number_input_values():
    source = KEYBOARD_COLUMNS_JS.read_text(encoding="utf-8")
    for key in ("ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"):
        assert f'"{key}"' in source
    required = [
        "event.preventDefault()",
        "moveByArrow(event, control)",
        "adjacentRow(tr",
        "controlForKey(destinationRow, controlKey(control))",
        "visibleControls(tr)",
        'event.key === "ArrowLeft" ? index - 1 : index + 1',
        "Tab and Enter are",
        "intentionally untouched",
    ]
    missing = [fragment for fragment in required if fragment not in source]
    assert not missing, f"Missing arrow navigation fragments: {missing}"


def test_rotation_and_each_edge_side_have_independent_select_all_controls():
    source = KEYBOARD_COLUMNS_JS.read_text(encoding="utf-8")
    for fieldname in (
        "allow_rotation",
        "edge_width_top",
        "edge_width_bottom",
        "edge_long_right",
        "edge_long_left",
    ):
        assert f'field: "{fieldname}"' in source
        assert f'headerCheckbox("{fieldname}")' in source or fieldname in source
    required = [
        "dco-column-select-all-input",
        "applyColumnToAll(frm, root, fieldname, !allChecked)",
        "checkbox.indeterminate",
        '__("Clear all")',
        '__("Select all")',
        "dco-edge-header-grid",
        "Promise.allSettled(changedRows.map",
    ]
    missing = [fragment for fragment in required if fragment not in source]
    assert not missing, f"Missing select-all fragments: {missing}"


def test_piece_row_shows_width_edge_toggles_before_length_edges():
    operator = UX_JS.read_text(encoding="utf-8")
    keyboard = KEYBOARD_COLUMNS_JS.read_text(encoding="utf-8")
    edge_block = operator.split('class="dco-edge-buttons"', 1)[1].split("</div>", 1)[0]
    width_top = edge_block.index('toggle("edge_width_top"')
    width_bottom = edge_block.index('toggle("edge_width_bottom"')
    long_right = edge_block.index('toggle("edge_long_right"')
    long_left = edge_block.index('toggle("edge_long_left"')
    assert width_top < width_bottom < long_right < long_left

    columns_block = keyboard.split("const CHECK_COLUMNS = [", 1)[1].split("];", 1)[0]
    assert columns_block.index('field: "edge_width_top"') < columns_block.index(
        'field: "edge_width_bottom"'
    )
    assert columns_block.index('field: "edge_width_bottom"') < columns_block.index(
        'field: "edge_long_right"'
    )
    assert columns_block.index('field: "edge_long_right"') < columns_block.index(
        'field: "edge_long_left"'
    )


def test_fast_entry_hides_area_and_edge_meter_columns_but_keeps_calculation_logic():
    compact = COMPACT_MEASUREMENTS_JS.read_text(encoding="utf-8")
    operator = UX_JS.read_text(encoding="utf-8")
    hooks = HOOKS.read_text(encoding="utf-8")

    assert ".dco-fast-table th.dco-col-calc" in compact
    assert ".dco-fast-table td.dco-col-calc" in compact
    assert "display:none !important" in compact or "display: none !important" in compact
    assert "aria-hidden" in compact
    assert '"public/js/door_cutting_order/order_entry/measurements/door_cutting_order_compact_measurements_ux.js"' in hooks

    # Calculations remain in the model and in other views/invoices; only the two
    # calculated columns are removed from the data-entry surface.
    assert "localArea(row)" in operator
    assert "localEdgeMeters(row)" in operator
    assert "updateCalculatedCells" in operator


def test_measurement_table_keeps_notes_readable_with_horizontal_scroll():
    source = COMPACT_MEASUREMENTS_JS.read_text(encoding="utf-8")

    required = [
        "overflow-x:auto !important",
        "min-width:1180px !important",
        "max-width:none !important",
        "table-layout:fixed !important",
        "scrollbar-gutter:stable",
        ".dco-fast-table .dco-col-notes",
        "min-width:300px !important",
        ".dco-fast-table .dco-col-edges{width:188px !important;}",
        "@media (max-width:900px)",
        "@media (max-width:720px)",
    ]
    missing = [fragment for fragment in required if fragment not in source]
    assert not missing, f"Missing readable notes / horizontal-scroll fragments: {missing}"
    assert "overflow-x:hidden !important" not in source


def test_row_delete_stays_in_its_own_cell_after_the_notes_editor():
    compact = COMPACT_MEASUREMENTS_JS.read_text(encoding="utf-8")
    operator = UX_JS.read_text(encoding="utf-8")
    resilience = (
        Path(__file__).resolve().parents[1]
        / "public"
        / "js"
        / "door_cutting_order"
        / "order_entry"
        / "measurements"
        / "door_cutting_order_measurement_resilience_ux.js"
    ).read_text(encoding="utf-8")

    row = operator.split("function rowHtml", 1)[1].split("function shellDirection", 1)[0]
    assert row.index('class="dco-col-notes"') < row.index('class="dco-col-delete"')
    assert "deleteRowButtonHtml()" in row
    assert 'aria-label="${label}"' in operator
    assert '__("Delete row")' in operator
    assert "editable && !virtual" in row

    assert "td.dco-col-delete" in compact
    assert "min-width:44px !important" in compact
    assert "width:32px !important" in compact
    assert "height:35px !important" in compact
    assert ".dco-col-delete{display:none" not in compact.replace(" ", "")
    assert "minmax(0,1fr) 31px" in resilience
    assert "min-width:260px" not in resilience


def test_materialized_piece_gets_delete_button_without_waiting_for_save():
    operator = UX_JS.read_text(encoding="utf-8")
    materialize = operator.split("function materializeVirtualRow(frm, tr)", 1)[1].split(
        "function deleteRowButtonHtml", 1
    )[0]
    sync = operator.split("function syncDeleteCell(frm, tr)", 1)[1].split(
        "function localArea", 1
    )[0]

    assert "syncDeleteCell(frm, tr)" in materialize
    assert 'class="dco-delete-row"' in operator.split("function deleteRowButtonHtml", 1)[1].split(
        "function syncDeleteCell", 1
    )[0]
    assert 'rowName.startsWith("__virtual__")' in sync
    assert 'tr.classList.contains("dco-virtual-row")' in sync
    assert "isEditable(frm)" in sync
    assert 'cell.querySelector(".dco-delete-row")' in sync
    assert "deleteRowButtonHtml()" in sync
    assert "syncDeleteCell," in operator
    assert "__islocal" not in sync


def test_edge_cells_use_compact_visual_side_indicators_and_accessibility_labels():
    source = COMPACT_MEASUREMENTS_JS.read_text(encoding="utf-8")
    for fieldname in (
        "edge_long_right",
        "edge_long_left",
        "edge_width_top",
        "edge_width_bottom",
    ):
        assert f'data-check-field="{fieldname}"' in source
        assert fieldname in source

    required = [
        ".dco-col-edges .dco-check-toggle::before",
        ".dco-col-edges .dco-check-toggle::after",
        "border-right:3px solid currentColor",
        "border-left:3px solid currentColor",
        "border-top:3px solid currentColor",
        "border-bottom:3px solid currentColor",
        'button.setAttribute("aria-label", label)',
    ]
    missing = [fragment for fragment in required if fragment not in source]
    assert not missing, f"Missing compact visual edge-control fragments: {missing}"


def test_fast_measurements_editor_does_not_depend_on_frappe_active_grid_row():
    source = UX_JS.read_text(encoding="utf-8")
    forbidden = [
        "gridRow.toggle_editable_row",
        "frappe.ui.form.editable_row",
        "grid.add_new_row",
        "dco-fast-check",
        "toggle_editable_row(true)",
    ]
    leaked = [fragment for fragment in forbidden if fragment in source]
    assert not leaked, f"Native editable-grid dependency leaked back into fast editor: {leaked}"

    required = [
        'frappe.model.add_child(frm.doc, "Door Cutting Order Detail", "pieces")',
        "materializeVirtualRow(frm, tr)",
        "ensureSingleVirtualRow(frm)",
        "row[fieldname] = value",
        "frm.dirty()",
        "function flushMeasurementInputs(frm)",
        "flush: flushMeasurementInputs",
        "phase === \"saving\"",
        "phase === \"starting\"",
        "frm.__almdinaMeasurementRefreshOwned",
        "!tr.isConnected",
    ]
    missing = [fragment for fragment in required if fragment not in source]
    assert not missing, f"Missing direct model synchronization fragments: {missing}"


def test_edge_and_rotation_controls_are_true_one_click_buttons_outside_native_grid():
    source = UX_JS.read_text(encoding="utf-8")
    for fieldname in (
        "allow_rotation",
        "edge_long_right",
        "edge_long_left",
        "edge_width_top",
        "edge_width_bottom",
    ):
        assert f'"{fieldname}"' in source

    required = [
        'class="dco-check-toggle',
        'data-check-field="${field}"',
        "toggleCheck(currentFrm, check)",
        "row[fieldname] = next",
        'button.classList.toggle("is-checked"',
        'root.addEventListener("pointerdown"',
        "event.stopPropagation()",
    ]
    missing = [fragment for fragment in required if fragment not in source]
    assert not missing, f"Missing one-click toggle fragments: {missing}"


def test_fast_editor_binds_measurement_handlers_only_once():
    source = UX_JS.read_text(encoding="utf-8")
    assert "root._dcoFastEntryForm = frm" in source
    assert "if (root._dcoFastMeasurementsBound) return" in source
    assert "root._dcoFastMeasurementsBound = true" in source
    assert "const currentFrm = root._dcoFastEntryForm" in source
    assert "function requirePieceDimensions(frm, row, tr)" in source
    assert 'if (!row || !requirePieceDimensions(frm, row, tr)) return { ok: false, reason: "dimensions" };' in source
    assert 'openPieceShape(currentFrm, sketch.closest("tr[data-row-name]"))' in source
    shape = source.split("function openPieceShape(frm, tr)", 1)[1].split("function openPieceShapeFor", 1)[0]
    assert shape.index("requirePieceDimensions(frm, row, tr)") < shape.index("const special = window.AlmdinaSpecialShapeEditor")
    assert 'if (editable && typeof special.open === "function") special.open(frm, row)' in shape
    assert 'else if (typeof special.view === "function") special.view(frm, row)' in shape
    assert "Please enter board length and width first." in source
    assert 'if (editable && typeof window.AlmdinaClippedCornerEditor.open === "function") window.AlmdinaClippedCornerEditor.open(frm, row)' in shape
    assert 'else if (typeof window.AlmdinaClippedCornerEditor.view === "function") window.AlmdinaClippedCornerEditor.view(frm, row)' in shape
    # html() replaces children of the wrapper; rebinding the wrapper on every
    # render would stack sketch-button handlers and open layered dialogs.
    assert "re-attaching on every render would open stacked shape/corner dialogs" in source


def test_fast_editor_keeps_background_recalculation_separate_from_input_focus():
    source = UX_JS.read_text(encoding="utf-8")
    assert "triggerChildField" in source
    assert "frm.script_manager.trigger(fieldname, row.doctype, row.name)" in source
    assert "syncInputToModel(currentFrm, input, false)" in source
    assert "setTimeout(() => focus" not in source
    assert 'frm.refresh_field("pieces")' not in source


def test_operator_ux_is_server_injected_via_doctype_js_not_static_asset_dependency():
    hooks = HOOKS.read_text(encoding="utf-8")
    assert '"public/js/door_cutting_order/order_entry/door_cutting_order_operator_ux.js"' in hooks
    assert '"public/js/door_cutting_order/order_entry/measurements/door_cutting_order_keyboard_columns_ux.js"' in hooks
    assert '"public/js/door_cutting_order/order_entry/measurements/door_cutting_order_compact_measurements_ux.js"' in hooks
    assert '"Door Cutting Order": [' in hooks
    assert '"/assets/almdina_erp/js/door_cutting_order_operator_ux.js"' not in hooks
