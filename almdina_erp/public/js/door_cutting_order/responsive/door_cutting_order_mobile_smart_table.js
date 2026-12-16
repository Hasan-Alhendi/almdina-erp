(() => {
    "use strict";

    // Phone view of pieces_fast_entry.
    // Reading is derived from frm.doc.pieces. Width, length, and quantity edits
    // call AlmdinaDoorCuttingFastEntry and do not write the document themselves.
    // The fast-entry table stays mounted for save, validation, and recovery.
    const SIDE_DEFS = Object.freeze([
        { side: "width_top", field: "edge_width_top", override: "edge_width_top_type_override", label: "Top width side", mark: "Top edge", glyph: "↑" },
        { side: "width_bottom", field: "edge_width_bottom", override: "edge_width_bottom_type_override", label: "Bottom width side", mark: "Bottom edge", glyph: "↓" },
        { side: "long_right", field: "edge_long_right", override: "edge_long_right_type_override", label: "Right length side", mark: "Right edge", glyph: "→" },
        { side: "long_left", field: "edge_long_left", override: "edge_long_left_type_override", label: "Left length side", mark: "Left edge", glyph: "←" },
    ]);
    const ADDONS = Object.freeze([
        ["extra_double", "Double Edge"],
        ["extra_full_door_double", "Full door double"],
        ["extra_liner", "Liner"],
        ["extra_back_groove", "Back groove"],
        ["extra_recessed_handle_cutout", "Recessed handle cutout"],
    ]);
    const SIGNATURE_FIELDS = Object.freeze([
        "name", "idx", "piece_type", "width_cm", "length_cm", "qty", "notes", "allow_rotation",
        "edge_width_top", "edge_width_bottom", "edge_long_right", "edge_long_left",
        "edge_width_top_type_override", "edge_width_bottom_type_override",
        "edge_long_right_type_override", "edge_long_left_type_override",
        "extra_double", "extra_full_door_double", "extra_liner",
        "extra_back_groove", "extra_recessed_handle_cutout",
        "edge_break", "edge_break_only",
        "special_shape_drawing_json", "drawing_json",
        "clipped_corner_position", "clipped_corner_width_cm", "clipped_corner_length_cm",
        "glass_margin_mode", "glass_margin_mm",
        "glass_margin_top_mm", "glass_margin_bottom_mm",
        "glass_margin_right_mm", "glass_margin_left_mm",
    ]);
    const expandedByForm = new WeakMap();

    function edgeFlag(value) {
        return value === true || value === 1 || value === "1";
    }

    function explicitOverride(row, field) {
        return String(row && row[field] || "").trim() !== "";
    }

    function dimensionEdgeMarks(row, kind) {
        return SIDE_DEFS
            .filter(def => (kind === "width" ? def.field.indexOf("width") !== -1 : def.field.indexOf("long") !== -1))
            .filter(def => edgeFlag(row && row[def.field]))
            .map(def => (explicitOverride(row, def.override) ? "custom" : "default"));
    }

    function dimensionEdgeCounts(row) {
        return {
            width: dimensionEdgeMarks(row, "width").length,
            length: dimensionEdgeMarks(row, "length").length,
        };
    }

    function measureText(value) {
        if (value === null || value === undefined) return "";
        if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
        return String(value).trim();
    }

    function displayMeasure(value) {
        const text = measureText(value);
        return text === "" ? "—" : text;
    }

    function pieceKey(row, index) {
        const name = String(row && row.name || "").trim();
        return name || `index:${index}`;
    }

    function displayIndex(row, index) {
        const idx = Number(row && row.idx);
        if (Number.isInteger(idx) && idx > 0) return String(idx);
        return String(index + 1);
    }

    function pieceTypeLabel(value) {
        const type = String(value || "").trim();
        if (!type || type === "Regular") return __("Regular door");
        if (type === "Special") return __("Special door");
        if (type === "Clipped Corner") return __("Clipped corner");
        if (type === "L-Shaped Corner") return __("L-shaped corner");
        if (type === "Glass") return __("Glass Door");
        return type;
    }

    function signaturePart(value) {
        if (value === null || value === undefined || typeof value === "object") return "";
        return String(value);
    }

    function rowSignature(row, index, frm) {
        const defaultEdge = String(frm && frm.doc && frm.doc.default_edge_type || "");
        const parts = [String(index), defaultEdge];
        SIGNATURE_FIELDS.forEach(field => parts.push(signaturePart(row && row[field])));
        parts.push(surfaceEditable(frm) ? "edit" : "read");
        return parts.join("\u001f");
    }

    function sideModels(frm, row) {
        const banding = window.AlmdinaMultiEdgeBanding;
        if (banding && typeof banding.details === "function") {
            try {
                const present = banding.details(frm, row) || [];
                const bySide = new Map();
                present.forEach(item => {
                    if (item && item.side) bySide.set(item.side, item);
                });
                return SIDE_DEFS.map(def => {
                    const item = bySide.get(def.side);
                    if (!item) {
                        return {
                            side: def.side,
                            label: __(def.label),
                            selected: false,
                            custom: false,
                            edgeType: "",
                        };
                    }
                    return {
                        side: def.side,
                        label: item.side_label || __(def.label),
                        selected: true,
                        custom: Boolean(item.custom),
                        edgeType: String(item.edge_type || ""),
                    };
                });
            } catch (error) {
                console.error("Mobile piece edge details failed", error);
            }
        }
        const fallbackType = String(frm && frm.doc && frm.doc.default_edge_type || "").trim();
        return SIDE_DEFS.map(def => {
            const selected = edgeFlag(row && row[def.field]);
            const override = String(row && row[def.override] || "").trim();
            return {
                side: def.side,
                label: __(def.label),
                selected,
                custom: Boolean(selected && override),
                edgeType: selected ? (override || fallbackType) : "",
            };
        });
    }

    function expandedSet(frm) {
        let open = expandedByForm.get(frm);
        if (!open) {
            open = new Set();
            expandedByForm.set(frm, open);
        }
        return open;
    }

    function measurementRoot(frm) {
        const field = frm && frm.fields_dict && frm.fields_dict.pieces_fast_entry;
        if (!field || !field.$wrapper) return null;
        if (typeof field.$wrapper.get === "function") return field.$wrapper.get(0) || null;
        return field.$wrapper.nodeType ? field.$wrapper : (field.$wrapper[0] || null);
    }

    function el(tag, className) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        return node;
    }

    function text(tag, className, value) {
        const node = el(tag, className);
        node.textContent = value == null ? "" : String(value);
        return node;
    }

    function detailDomId(key) {
        return `dco-smart-detail-${String(key).replace(/[^A-Za-z0-9_-]/g, "_")}`;
    }

    function fastEntry() {
        return window.AlmdinaDoorCuttingFastEntry || null;
    }

    function surfaceEditable(frm) {
        const api = fastEntry();
        return Boolean(
            api
            && typeof api.isEditable === "function"
            && api.isEditable(frm)
            && typeof api.beginMeasurementEdit === "function"
            && typeof api.previewMeasurementEdit === "function"
            && typeof api.commitMeasurementEdit === "function"
        );
    }

    function canChooseEdgeProfile(frm) {
        const banding = window.AlmdinaMultiEdgeBanding;
        return Boolean(
            banding
            && typeof banding.canChooseEdgeProfile === "function"
            && banding.canChooseEdgeProfile(frm)
        );
    }

    function editLabel(fieldname) {
        if (fieldname === "length_cm") return __("Edit length");
        if (fieldname === "qty") return __("Edit quantity");
        return __("Edit width");
    }

    function editButton(fieldname, value) {
        const button = el("button", "dco-mobile-smart-edit");
        button.type = "button";
        button.dataset.field = fieldname;
        button.setAttribute("aria-label", editLabel(fieldname));
        const valueNode = text("b", "dco-mobile-smart-value", displayMeasure(value));
        valueNode.setAttribute("dir", "ltr");
        button.appendChild(valueNode);
        return button;
    }

    function measureCell(dimension, value, marks, fieldname, editable) {
        const cell = el("td", "dco-mobile-smart-measure");
        cell.dataset.dimension = dimension;
        const box = el("span", "dco-mobile-smart-dimension");
        box.setAttribute("dir", "ltr");
        if (editable) box.appendChild(editButton(fieldname, value));
        else {
            const valueNode = text("b", "dco-mobile-smart-value", displayMeasure(value));
            valueNode.setAttribute("dir", "ltr");
            box.appendChild(valueNode);
        }
        const states = (Array.isArray(marks) ? marks : []).slice(0, 2);
        const safe = states.length;
        const lines = el("span", `dco-mobile-smart-lines dco-mobile-smart-lines-${safe}`);
        lines.setAttribute("aria-hidden", "true");
        states.forEach(state => {
            const tone = state === "custom" ? "is-custom-edge" : "is-default-edge";
            lines.appendChild(el("span", `dco-mobile-smart-line ${tone}`));
        });
        box.appendChild(lines);
        cell.appendChild(box);
        cell.appendChild(text("span", "dco-mobile-smart-sr", __("{0} edge sides", [String(safe)])));
        return cell;
    }

    function fillSummary(summary, row, index, editable) {
        const display = displayIndex(row, index);
        summary.textContent = "";
        const indexCell = el("th", "dco-mobile-smart-index-cell");
        indexCell.scope = "row";
        const button = el("button", "dco-mobile-smart-toggle");
        button.type = "button";
        button.dataset.indexLabel = display;
        button.setAttribute("aria-controls", detailDomId(summary.dataset.pieceKey || ""));
        button.appendChild(text("span", "dco-mobile-smart-index", display));
        const chevron = el("span", "dco-mobile-smart-chevron");
        chevron.setAttribute("aria-hidden", "true");
        button.appendChild(chevron);
        indexCell.appendChild(button);
        summary.appendChild(indexCell);
        summary.appendChild(text("td", "dco-mobile-smart-type", pieceTypeLabel(row && row.piece_type)));
        summary.appendChild(measureCell("width", row && row.width_cm, dimensionEdgeMarks(row, "width"), "width_cm", editable));
        summary.appendChild(measureCell("length", row && row.length_cm, dimensionEdgeMarks(row, "length"), "length_cm", editable));
        const qty = el("td", "dco-mobile-smart-qty");
        if (editable) qty.appendChild(editButton("qty", row && row.qty));
        else {
            const qtyValue = text("b", "dco-mobile-smart-value", displayMeasure(row && row.qty));
            qtyValue.setAttribute("dir", "ltr");
            qty.appendChild(qtyValue);
        }
        summary.appendChild(qty);
    }

    function addGroupTitle(parent, label) {
        parent.appendChild(text("div", "dco-mobile-smart-group-title", label));
    }

    function addPair(parent, label, value, className) {
        const line = el("p", className || "dco-mobile-smart-side");
        line.appendChild(text("span", "dco-mobile-smart-k", label));
        line.appendChild(text("span", "dco-mobile-smart-v", value));
        parent.appendChild(line);
        return line;
    }

    function drawingNode(row, index) {
        const raw = String((row && (row.special_shape_drawing_json || row.drawing_json)) || "").trim();
        const shape = window.AlmdinaShapePrint;
        const figure = el("div", "dco-mobile-smart-sketch");
        if (!shape || typeof shape.hasVisual !== "function") {
            if (!raw) return null;
            figure.textContent = __("Shape and drawing");
            return figure;
        }
        let visual = false;
        try {
            visual = Boolean(shape.hasVisual(row));
        } catch (error) {
            visual = false;
        }
        if (!visual) {
            if (!raw) return null;
            figure.textContent = __("Shape and drawing");
            return figure;
        }
        let html = "";
        try {
            html = typeof shape.svg === "function"
                ? String(shape.svg(row, {
                    label: __("Door piece drawing {0}", [displayIndex(row, index)]),
                }) || "")
                : "";
        } catch (error) {
            html = "";
        }
        if (html) figure.innerHTML = html;
        else figure.textContent = __("Shape and drawing");
        return figure;
    }

    function optionalText(reader) {
        try {
            const value = reader();
            return value ? String(value) : "";
        } catch (error) {
            return "";
        }
    }

    function lockedEdgeFields(row) {
        const geometry = window.AlmdinaClippedCornerGeometry;
        if (
            !geometry
            || typeof geometry.locksAdjacentSidesForBreak !== "function"
            || !geometry.locksAdjacentSidesForBreak(row)
            || typeof geometry.breakAdjacentSides !== "function"
        ) {
            return new Set();
        }
        return new Set(geometry.breakAdjacentSides(row.clipped_corner_position) || []);
    }

    function edgeStateText(side, locked) {
        if (locked) return __("Locked");
        if (!side.selected) return __("No banding");
        if (side.custom) return side.edgeType || __("Custom");
        return __("Default");
    }

    function edgeTone(side, locked) {
        if (locked) return "is-locked";
        if (!side.selected) return "is-none";
        return side.custom ? "is-custom" : "is-default";
    }

    function edgeMark(side, definition) {
        const mark = el("span", "dco-mobile-smart-edge-mark");
        mark.setAttribute("aria-label", side.label);
        mark.setAttribute("title", side.label);
        const glyph = text("span", "dco-mobile-smart-edge-glyph", definition ? definition.glyph : "");
        glyph.setAttribute("aria-hidden", "true");
        mark.appendChild(glyph);
        mark.appendChild(text("span", "dco-mobile-smart-edge-short", __(definition ? definition.mark : "")));
        return mark;
    }

    function edgeChooser() {
        const choose = actionButton("edge-type", "", "dco-mobile-smart-edge-choose");
        choose.setAttribute("aria-label", __("Choose edge type"));
        choose.setAttribute("title", __("Choose edge type"));
        const icon = el("span", "dco-mobile-smart-edge-choose-icon");
        icon.setAttribute("aria-hidden", "true");
        icon.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" focusable="false" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"></path><circle cx="9" cy="7" r="2.1"></circle><circle cx="15" cy="12" r="2.1"></circle><circle cx="8" cy="17" r="2.1"></circle></svg>';
        choose.appendChild(icon);
        return choose;
    }

    function actionButton(action, label, extraClass) {
        const button = el("button", `dco-mobile-smart-action${extraClass ? ` ${extraClass}` : ""}`);
        button.type = "button";
        button.dataset.smartAction = action;
        button.textContent = label;
        return button;
    }

    function addonCount(row) {
        return ADDONS.reduce((count, [field]) => count + (edgeFlag(row && row[field]) ? 1 : 0), 0);
    }

    function addonsAction(row) {
        const button = actionButton("addons", "", "dco-mobile-smart-addons");
        const icon = el("span", "dco-mobile-smart-addons-icon");
        icon.setAttribute("aria-hidden", "true");
        icon.innerHTML = '<svg viewBox="0 0 16 16" width="16" height="16" focusable="false" aria-hidden="true"><path d="M2.5 2.5h4.2v4.2H2.5zm6.8 0h4.2v4.2H9.3zM2.5 9.3h4.2v4.2H2.5zM10.2 8.6v2.1H8.1v1.6h2.1v2.1h1.6v-2.1h2.1v-1.6h-2.1V8.6z"/></svg>';
        const label = text("span", "dco-mobile-smart-addons-label", __("Add-ons and grooves"));
        button.appendChild(icon);
        button.appendChild(label);
        const count = addonCount(row);
        if (count) {
            const badge = text("span", "dco-mobile-smart-addons-count", String(count));
            badge.setAttribute("aria-hidden", "true");
            button.appendChild(badge);
        }
        const arrow = el("span", "dco-mobile-smart-addons-arrow");
        arrow.setAttribute("aria-hidden", "true");
        button.appendChild(arrow);
        return button;
    }

    function pieceTypeControl(frm, row) {
        const wrap = el("label", "dco-mobile-smart-type-edit");
        wrap.appendChild(text("span", "dco-mobile-smart-k", __("Piece type")));
        const select = el("select", "dco-mobile-smart-type-select");
        select.dataset.smartAction = "piece-type";
        select.dataset.pieceKey = row.name || "";
        const extra = window.AlmdinaExtraDoorAddonsUX;
        const choices = extra && Array.isArray(extra.PIECE_TYPES) && extra.PIECE_TYPES.length
            ? extra.PIECE_TYPES
            : [
                { value: "Regular", label: "Regular" },
                { value: "Special", label: "Special" },
                { value: "Clipped Corner", label: "Clipped corner" },
                { value: "L-Shaped Corner", label: "L-shaped corner" },
                { value: "Glass", label: "Glass" },
            ];
        const current = String(row.piece_type || "Regular");
        choices.forEach(item => {
            const option = el("option");
            option.value = item.value;
            option.textContent = __(item.label || item.value);
            if (item.value === current) option.selected = true;
            select.appendChild(option);
        });
        wrap.appendChild(select);
        return wrap;
    }

    function needsShape(row) {
        const type = String(row && row.piece_type || "");
        const corner = window.AlmdinaClippedCornerGeometry;
        if (corner && typeof corner.isCornerCut === "function" && corner.isCornerCut(row)) return true;
        const glass = window.AlmdinaGlassShape;
        if (glass && typeof glass.isGlass === "function" && glass.isGlass(row)) return true;
        return type === "Special" || type === "Glass" || type === "Clipped Corner" || type === "L-Shaped Corner";
    }

    function edgeEditor(frm, row, editable, canProfile) {
        const edges = el("div", "dco-mobile-smart-group dco-mobile-smart-edge-editor");
        addGroupTitle(edges, __("Edge sides"));
        if ((row.piece_type || "Regular") === "Special") {
            edges.appendChild(text("p", "dco-mobile-smart-note", __("Unavailable")));
            return edges;
        }
        const locked = lockedEdgeFields(row);
        sideModels(frm, row).forEach(side => {
            const definition = SIDE_DEFS.find(item => item.side === side.side);
            const field = definition ? definition.field : "";
            const isLocked = locked.has(field);
            const line = el("div", `dco-mobile-smart-edge-row ${edgeTone(side, isLocked)}`);
            if (editable) {
                const toggle = actionButton("edge", side.selected ? "✓" : "○", "dco-mobile-smart-edge-toggle");
                toggle.dataset.field = field;
                toggle.dataset.side = side.side;
                toggle.classList.toggle("is-on", side.selected);
                toggle.setAttribute("aria-pressed", side.selected ? "true" : "false");
                if (isLocked) toggle.disabled = true;
                line.appendChild(toggle);
            }
            line.appendChild(edgeMark(side, definition));
            line.appendChild(text("span", "dco-mobile-smart-edge-state", edgeStateText(side, isLocked)));
            if (canProfile && side.selected && !isLocked) {
                const choose = edgeChooser();
                choose.dataset.side = side.side;
                line.appendChild(choose);
            }
            edges.appendChild(line);
        });
        return edges;
    }

    function edgeEditAction() {
        const button = actionButton("edge-editor", "", "dco-mobile-smart-edge-edit");
        const label = text("span", "dco-mobile-smart-addons-label", __("Edit edge sides"));
        button.appendChild(label);
        const arrow = el("span", "dco-mobile-smart-addons-arrow");
        arrow.setAttribute("aria-hidden", "true");
        button.appendChild(arrow);
        return button;
    }

    function revealEdgeEditor(host, key, button) {
        const frm = host && host._frm;
        if (!surfaceEditable(frm)) return;
        const found = frm ? rowForKey(frm, key) : null;
        if (!found || !button || !button.parentElement) return;
        const editor = edgeEditor(frm, found.row, true, canChooseEdgeProfile(frm));
        button.parentElement.insertBefore(editor, button);
        if (typeof button.remove === "function") button.remove();
    }

    function appendPieceActions(body, frm, row) {
        const editable = surfaceEditable(frm);
        const showShape = needsShape(row) && (editable || canChooseEdgeProfile(frm));
        if (!editable && !showShape) return;
        const actions = el("div", "dco-mobile-smart-actions");
        actions.dataset.pieceKey = row.name || "";
        if (row.__virtual) {
            actions.appendChild(text("p", "dco-mobile-smart-note", __("Enter the piece width and length before editing add-ons.")));
            body.appendChild(actions);
            return;
        }
        if (editable) actions.appendChild(pieceTypeControl(frm, row));
        if (editable) actions.appendChild(edgeEditAction());
        if (editable) actions.appendChild(addonsAction(row));
        if (showShape) actions.appendChild(actionButton("shape", __("Shape and drawing")));
        if (editable) actions.appendChild(actionButton("notes", __("Edit piece notes")));
        if (editable) actions.appendChild(actionButton("delete", __("Delete door piece"), "is-danger"));
        body.appendChild(actions);
    }

    function listedPieces(frm, root) {
        const pieces = Array.isArray(frm.doc && frm.doc.pieces) ? frm.doc.pieces.slice() : [];
        if (!surfaceEditable(frm) || !root || typeof root.querySelector !== "function") return pieces;
        const virtual = root.querySelector("tr.dco-virtual-row");
        if (!virtual || !virtual.dataset || !virtual.dataset.rowName) return pieces;
        const read = fieldname => {
            const input = virtual.querySelector && virtual.querySelector(`[data-field='${fieldname}']`);
            return input ? input.value : "";
        };
        pieces.push({
            name: virtual.dataset.rowName,
            piece_type: read("piece_type") || "Regular",
            width_cm: read("width_cm"),
            length_cm: read("length_cm"),
            qty: read("qty") || 1,
            __virtual: true,
        });
        return pieces;
    }

    function preserveScroll(work) {
        const x = window.scrollX || 0;
        const y = window.scrollY || 0;
        const result = work();
        if (typeof window.scrollTo === "function") window.scrollTo(x, y);
        return result;
    }

    function refreshSmart(host) {
        const frm = host && host._frm;
        if (!frm) return;
        preserveScroll(() => reconcile(frm, measurementRoot(frm)));
    }

    function watchSource(frm, host) {
        const source = measurementRoot(frm);
        if (!source || typeof source.addEventListener !== "function" || source._dcoSmartWatchHost === host) return;
        source._dcoSmartWatchHost = host;
        const refresh = () => refreshSmart(host);
        source.addEventListener("dco:side-edge-change", refresh);
        source.addEventListener("dco:piece-note-change", refresh);
    }

    function runPieceAction(host, action, key, dataset) {
        const frm = host._frm;
        const api = fastEntry();
        if (!frm) return;
        const shared = action === "add" || action === "select-mode" || action === "select-all" || action === "clear-selection" || action === "delete-selected";
        if (!shared && !key) return;
        if (action === "piece-type" && api && typeof api.changePieceType === "function") {
            api.changePieceType(frm, key, dataset.value || "");
            refreshSmart(host);
            return;
        }
        if (action === "edge" && api && typeof api.togglePieceCheck === "function") {
            if (!surfaceEditable(frm)) return;
            api.togglePieceCheck(frm, key, dataset.field || "");
            refreshSmart(host);
            return;
        }
        if (action === "edge-editor") return;
        if (action === "edge-type") {
            if (!surfaceEditable(frm)) return;
            const banding = window.AlmdinaMultiEdgeBanding;
            const tr = api && typeof api.pieceSourceRow === "function" ? api.pieceSourceRow(frm, key) : null;
            if (banding && typeof banding.openSideDialog === "function" && tr) {
                banding.openSideDialog(frm, tr, dataset.side || "");
            }
            return;
        }
        if (action === "addons" && api && typeof api.openPieceAddonsFor === "function") {
            api.openPieceAddonsFor(frm, key);
            return;
        }
        if (action === "shape" && api && typeof api.openPieceShapeFor === "function") {
            api.openPieceShapeFor(frm, key);
            return;
        }
        if (action === "notes") {
            const notes = window.AlmdinaPieceNotes;
            if (notes && typeof notes.open === "function") notes.open(frm, key);
            return;
        }
        if (action === "delete" && api && typeof api.deletePiece === "function") {
            api.deletePiece(frm, key, () => refreshSmart(host));
            return;
        }
        if (action === "add" && api && typeof api.prepareNewPiece === "function") {
            const created = api.prepareNewPiece(frm);
            refreshSmart(host);
            if (!created || !created.ok) return;
            const rows = host.querySelectorAll(".dco-mobile-smart-summary");
            let match = null;
            for (let index = 0; index < rows.length; index += 1) {
                if (rows[index].dataset.pieceKey === created.rowName) match = rows[index];
            }
            const button = match && buttonFor(match, "width_cm");
            if (button) openEditor(host, button);
            return;
        }
        if (action === "select-mode") {
            host.classList.toggle("is-selecting");
            paintSelection(host, frm);
            return;
        }
        const bulk = window.AlmdinaBulkPieceRows;
        if (action === "select-all" && bulk && typeof bulk.selectAll === "function") {
            bulk.selectAll(frm, true);
            paintSelection(host, frm);
            return;
        }
        if (action === "clear-selection" && bulk && typeof bulk.clear === "function") {
            bulk.clear(frm);
            paintSelection(host, frm);
            return;
        }
        if (action === "delete-selected" && bulk && typeof bulk.deleteSelected === "function") {
            bulk.deleteSelected(frm, () => refreshSmart(host));
        }
    }

    function appendRotationStatus(body, row) {
        if (!edgeFlag(row && row.allow_rotation)) return;
        const line = el("p", "dco-mobile-smart-rotation");
        const mark = text("span", "dco-mobile-smart-rotation-mark", "↻");
        mark.setAttribute("aria-hidden", "true");
        line.appendChild(mark);
        line.appendChild(text("span", "dco-mobile-smart-rotation-label", __("Can be rotated")));
        body.appendChild(line);
    }

    function appendCustomEdgeSummary(body, frm, row) {
        if ((row && row.piece_type) === "Special") return;
        const customSides = sideModels(frm, row).filter(side => side.selected && side.custom);
        if (!customSides.length) return;
        const edges = el("div", "dco-mobile-smart-group dco-mobile-smart-custom-edges");
        addGroupTitle(edges, __("Custom edge banding"));
        customSides.forEach(side => {
            const line = addPair(edges, side.label, side.edgeType || "");
            line.classList.add("is-custom");
        });
        body.appendChild(edges);
    }

    function fillDetail(cell, frm, row, index) {
        cell.textContent = "";
        const body = el("div", "dco-mobile-smart-detail-body");
        if (!surfaceEditable(frm)) appendCustomEdgeSummary(body, frm, row);
        appendRotationStatus(body, row);
        appendPieceActions(body, frm, row);

        const extras = [];
        ADDONS.forEach(([field, label]) => {
            if (edgeFlag(row && row[field])) extras.push(__(label));
        });
        if (edgeFlag(row && row.edge_break)) extras.push(__("Break"));
        if (edgeFlag(row && row.edge_break_only)) extras.push(__("Break only"));
        if (extras.length) {
            const group = el("div", "dco-mobile-smart-group");
            addGroupTitle(group, __("Add-ons"));
            extras.forEach(label => group.appendChild(text("p", "dco-mobile-smart-note", label)));
            body.appendChild(group);
        }

        const notes = String(row && row.notes || "").trim();
        if (notes) {
            const group = el("div", "dco-mobile-smart-group");
            addGroupTitle(group, __("Notes"));
            group.appendChild(text("p", "dco-mobile-smart-notes", notes));
            body.appendChild(group);
        }

        const cornerApi = window.AlmdinaClippedCornerGeometry;
        const cornerText = cornerApi && typeof cornerApi.summary === "function"
            ? optionalText(() => {
                if (typeof cornerApi.isCornerCut === "function" && !cornerApi.isCornerCut(row)) return "";
                return cornerApi.summary(row);
            })
            : "";
        const glassApi = window.AlmdinaGlassShape;
        const glassText = glassApi && typeof glassApi.shapeButtonState === "function"
            ? optionalText(() => {
                const state = glassApi.shapeButtonState(row, { editable: false, virtual: false });
                return state && state.title ? state.title : "";
            })
            : "";
        const drawing = drawingNode(row, index);
        if (cornerText || glassText || drawing) {
            const group = el("div", "dco-mobile-smart-group");
            addGroupTitle(group, __("Shape and drawing"));
            if (cornerText) group.appendChild(text("p", "dco-mobile-smart-note", cornerText));
            if (glassText) group.appendChild(text("p", "dco-mobile-smart-note", glassText));
            if (drawing) group.appendChild(drawing);
            body.appendChild(group);
        }
        cell.appendChild(body);
    }

    function createPair(key) {
        const summary = el("tr", "dco-mobile-smart-summary");
        summary.dataset.pieceKey = key;
        const detail = el("tr", "dco-mobile-smart-detail");
        detail.dataset.pieceKey = key;
        detail.id = detailDomId(key);
        detail.hidden = true;
        const cell = el("td", "dco-mobile-smart-detail-cell");
        cell.colSpan = 5;
        cell.setAttribute("colspan", "5");
        detail.appendChild(cell);
        return { summary, detail };
    }

    function removePair(summary) {
        const detail = summary.nextElementSibling;
        if (detail && detail.classList && detail.classList.contains("dco-mobile-smart-detail") && typeof detail.remove === "function") {
            detail.remove();
        }
        if (typeof summary.remove === "function") summary.remove();
    }

    function syncRows(host, frm) {
        const tbody = host.querySelector(".dco-mobile-smart-body");
        if (!tbody) return false;
        const pieces = listedPieces(frm, measurementRoot(frm));
        const editable = surfaceEditable(frm);
        const orderKey = pieces.map((row, index) => pieceKey(row, index)).join("\u001f");
        const contentKey = `${editable ? "edit" : "read"}\u001e${pieces.map((row, index) => rowSignature(row, index, frm)).join("\u001e")}`;
        if (host._orderKey === orderKey && host._contentKey === contentKey) return false;
        const existing = new Map();
        tbody.querySelectorAll(".dco-mobile-smart-summary").forEach(row => {
            if (row.dataset.pieceKey) existing.set(row.dataset.pieceKey, row);
        });
        tbody.querySelectorAll(".dco-mobile-smart-empty").forEach(row => {
            if (typeof row.remove === "function") row.remove();
        });
        if (!pieces.length) {
            existing.forEach(row => removePair(row));
            const empty = el("tr", "dco-mobile-smart-empty");
            const cell = text("td", "dco-mobile-smart-empty-cell", __("No door pieces"));
            cell.colSpan = 5;
            cell.setAttribute("colspan", "5");
            empty.appendChild(cell);
            tbody.appendChild(empty);
            host._orderKey = orderKey;
            host._contentKey = contentKey;
            return true;
        }
        const seen = new Set();
        pieces.forEach((row, index) => {
            const key = pieceKey(row, index);
            seen.add(key);
            let summary = existing.get(key);
            let detail = summary && summary.nextElementSibling;
            if (!summary || !detail || !detail.classList || !detail.classList.contains("dco-mobile-smart-detail")) {
                if (summary) removePair(summary);
                const pair = createPair(key);
                summary = pair.summary;
                detail = pair.detail;
            }
            const signature = rowSignature(row, index, frm);
            if (summary.classList.contains("is-editing")) {
                summary.dataset.pendingSignature = signature;
            } else if (summary.dataset.signature !== signature) {
                fillSummary(summary, row, index, editable);
                summary.dataset.signature = signature;
                detail.dataset.filled = "";
            }
            tbody.appendChild(summary);
            tbody.appendChild(detail);
        });
        existing.forEach((row, key) => {
            if (seen.has(key)) return;
            removePair(row);
            expandedSet(frm).delete(key);
        });
        host._orderKey = orderKey;
        host._contentKey = contentKey;
        return true;
    }

    function rowForKey(frm, key) {
        const pieces = listedPieces(frm, measurementRoot(frm));
        for (let index = 0; index < pieces.length; index += 1) {
            if (pieceKey(pieces[index], index) === key) return { row: pieces[index], index };
        }
        return null;
    }

    function applyOpenState(host, frm) {
        const open = expandedSet(frm);
        host.querySelectorAll(".dco-mobile-smart-summary").forEach(summary => {
            const key = summary.dataset.pieceKey || "";
            const expanded = Boolean(key) && open.has(key);
            summary.classList.toggle("is-open", expanded);
            const button = summary.querySelector(".dco-mobile-smart-toggle");
            const detail = summary.nextElementSibling;
            if (button) {
                const indexLabel = button.dataset.indexLabel || "";
                button.setAttribute("aria-expanded", expanded ? "true" : "false");
                button.setAttribute(
                    "aria-label",
                    expanded
                        ? __("Hide details for door piece {0}", [indexLabel])
                        : __("Show details for door piece {0}", [indexLabel])
                );
            }
            if (!detail || !detail.classList.contains("dco-mobile-smart-detail")) return;
            detail.hidden = !expanded;
            if (!expanded || detail.dataset.filled === "1") return;
            const found = rowForKey(frm, key);
            const cell = detail.querySelector(".dco-mobile-smart-detail-cell");
            if (!found || !cell) return;
            fillDetail(cell, frm, found.row, found.index);
            detail.dataset.filled = "1";
        });
    }

    function toggleOpen(frm, key) {
        const open = expandedSet(frm);
        if (open.has(key)) {
            open.clear();
            return;
        }
        open.clear();
        open.add(key);
    }

    function rowNameFor(frm, key) {
        const found = rowForKey(frm, key);
        return found && found.row && found.row.name ? found.row.name : key;
    }

    function buttonFor(summary, fieldname) {
        const buttons = summary.querySelectorAll(".dco-mobile-smart-edit");
        for (let index = 0; index < buttons.length; index += 1) {
            if (buttons[index].dataset.field === fieldname) return buttons[index];
        }
        return null;
    }

    function adjacentButton(summary, fieldname, direction) {
        const order = ["width_cm", "length_cm", "qty"];
        const body = summary.closest("tbody");
        if (!body) return null;
        const rows = body.querySelectorAll(".dco-mobile-smart-summary");
        let rowIndex = -1;
        for (let index = 0; index < rows.length; index += 1) {
            if (rows[index] === summary) rowIndex = index;
        }
        if (rowIndex < 0) return null;
        let fieldIndex = order.indexOf(fieldname) + direction;
        if (fieldIndex >= order.length) {
            fieldIndex = 0;
            rowIndex += 1;
        } else if (fieldIndex < 0) {
            fieldIndex = order.length - 1;
            rowIndex -= 1;
        }
        if (!rows[rowIndex]) return null;
        return buttonFor(rows[rowIndex], order[fieldIndex]);
    }

    function focusWithoutScroll(input) {
        const x = window.scrollX || 0;
        const y = window.scrollY || 0;
        if (typeof input.focus === "function") input.focus({ preventScroll: true });
        if (typeof input.select === "function") input.select();
        if (typeof window.scrollTo === "function") window.scrollTo(x, y);
    }

    function paintCellError(cell, message) {
        if (!cell || typeof cell.querySelectorAll !== "function") return;
        const nodes = cell.querySelectorAll(".dco-mobile-smart-error");
        const error = nodes[0] || null;
        if (!message) {
            if (error) error.textContent = "";
            return;
        }
        if (!error) {
            cell.appendChild(text("span", "dco-mobile-smart-error", message));
            return;
        }
        error.textContent = message;
    }

    function restoreEditButton(cell, fieldname, value) {
        const editors = cell.querySelectorAll(".dco-mobile-smart-editor");
        const editor = editors[0] || null;
        const button = editButton(fieldname, value);
        if (editor && typeof editor.replaceWith === "function") editor.replaceWith(button);
        else if (editor && editor.parentElement) {
            editor.parentElement.insertBefore(button, editor);
            editor.remove();
        }
        return button;
    }

    function leavesEditedRow(fieldname, options) {
        if (!options.advance) return true;
        const direction = options.direction || 1;
        if (direction > 0) return fieldname === "qty";
        return fieldname === "width_cm";
    }

    function finishEditor(host, input, rowName, options) {
        if (!input || input._dcoClosed) return;
        input._dcoClosed = true;
        const api = fastEntry();
        const frm = host._frm;
        const fieldname = input.dataset.field;
        const summary = typeof input.closest === "function" ? input.closest(".dco-mobile-smart-summary") : null;
        const cell = typeof input.closest === "function" ? input.closest("td") : input.parentElement;
        const cancel = Boolean(options.cancel);
        let result = null;
        if (cancel && api && typeof api.cancelMeasurementEdit === "function") {
            result = api.cancelMeasurementEdit(frm, rowName, fieldname, input.dataset.originalValue || "");
        } else if (api && typeof api.commitMeasurementEdit === "function") {
            result = api.commitMeasurementEdit(frm, rowName, fieldname);
        }
        const shown = result && Object.prototype.hasOwnProperty.call(result, "value") ? result.value : input.value;
        if (cell) restoreEditButton(cell, fieldname, shown);
        if (summary) summary.classList.remove("is-editing");
        let message = result && result.message || "";
        if (!cancel && leavesEditedRow(fieldname, options) && api && typeof api.showMeasurementIssues === "function") {
            const issues = api.showMeasurementIssues(frm, rowName);
            if (issues && issues.messages && issues.messages[fieldname]) message = issues.messages[fieldname];
        }
        paintCellError(cell, message);
        if (options.advance && summary) {
            const target = adjacentButton(summary, fieldname, options.direction || 1);
            if (target) openEditor(host, target);
        }
    }

    function bindEditor(host, input, rowName) {
        const fieldname = input.dataset.field;
        const api = fastEntry();
        input.addEventListener("beforeinput", event => {
            if (!api) return;
            if (fieldname === "qty") {
                if (event && event.data != null && !/^\d+$/.test(String(event.data))) {
                    if (typeof event.preventDefault === "function") event.preventDefault();
                }
                return;
            }
            const guard = typeof api.guardMeasurementEdit === "function"
                ? api.guardMeasurementEdit(host._frm, rowName, fieldname)
                : null;
            if (guard && guard.blocked) {
                if (event && typeof event.preventDefault === "function") event.preventDefault();
                paintCellError(input.closest("td"), guard.message);
                return;
            }
            if (typeof api.planDimensionInsert !== "function" || !event || event.data == null) return;
            const start = Number.isInteger(input.selectionStart) ? input.selectionStart : String(input.value || "").length;
            const end = Number.isInteger(input.selectionEnd) ? input.selectionEnd : start;
            const plan = api.planDimensionInsert(input.value, event.data, start, end);
            if (!plan) {
                if (typeof event.preventDefault === "function") event.preventDefault();
                return;
            }
            if (plan.replace && typeof input.setRangeText === "function") {
                if (typeof event.preventDefault === "function") event.preventDefault();
                input.setRangeText(plan.text, start, end, "end");
                if (typeof input.dispatchEvent === "function") input.dispatchEvent({ type: "input", bubbles: true });
            }
        });
        input.addEventListener("input", () => {
            if (!api || input._dcoClosed || typeof api.previewMeasurementEdit !== "function") return;
            const result = api.previewMeasurementEdit(host._frm, rowName, fieldname, input.value);
            if (result && result.rowName && result.rowName !== rowName) {
                const summary = input.closest(".dco-mobile-smart-summary");
                input.dataset.pieceKey = result.rowName;
                if (summary) summary.dataset.pieceKey = result.rowName;
                const open = expandedSet(host._frm);
                if (open.has(rowName)) {
                    open.delete(rowName);
                    open.add(result.rowName);
                }
                rowName = result.rowName;
            }
            if (result && result.ok === false && result.reason === "board" && result.value != null) input.value = result.value;
            paintCellError(input.closest("td"), result && result.message);
        });
        input.addEventListener("keydown", event => {
            if (!event) return;
            if (event.key === "Escape") {
                if (typeof event.preventDefault === "function") event.preventDefault();
                finishEditor(host, input, rowName, { cancel: true });
                return;
            }
            if (event.key === "Enter" || event.key === "Tab") {
                if (typeof event.preventDefault === "function") event.preventDefault();
                finishEditor(host, input, rowName, {
                    advance: true,
                    direction: event.key === "Tab" && event.shiftKey ? -1 : 1,
                });
            }
        });
        input.addEventListener("blur", () => {
            finishEditor(host, input, rowName, { advance: false });
        });
    }

    function openEditor(host, button) {
        const summary = button.closest(".dco-mobile-smart-summary");
        const cell = button.closest("td");
        const frm = host._frm;
        const api = fastEntry();
        const fieldname = button.dataset.field;
        const key = summary && summary.dataset.pieceKey;
        if (!summary || !cell || !frm || !api || !fieldname || !key) return;
        if (cell.querySelector(".dco-mobile-smart-editor")) return;
        const rowName = rowNameFor(frm, key);
        const started = api.beginMeasurementEdit(frm, rowName, fieldname);
        if (!started || !started.ok) {
            paintCellError(cell, started && started.message);
            return;
        }
        const input = el("input", "dco-mobile-smart-editor");
        input.type = "text";
        input.inputMode = fieldname === "qty" ? "numeric" : "decimal";
        input.setAttribute("inputmode", input.inputMode);
        input.setAttribute("enterkeyhint", "next");
        input.lang = "en";
        input.dir = "ltr";
        input.autocomplete = "off";
        input.spellcheck = false;
        input.value = started.value == null ? "" : String(started.value);
        input.dataset.field = fieldname;
        input.dataset.pieceKey = key;
        input.dataset.originalValue = input.value;
        input.setAttribute("aria-label", editLabel(fieldname));
        if (typeof button.replaceWith === "function") button.replaceWith(input);
        summary.classList.add("is-editing");
        bindEditor(host, input, rowName);
        focusWithoutScroll(input);
    }

    function actionTarget(target) {
        let current = target;
        while (current) {
            if (current.dataset && current.dataset.smartAction) return current;
            current = current.parentElement;
        }
        return null;
    }

    function actionPieceKey(node) {
        let current = node;
        while (current) {
            if (current.dataset && current.dataset.pieceKey) return current.dataset.pieceKey;
            current = current.parentElement;
        }
        return "";
    }

    function paintSelection(host, frm) {
        const selecting = host.classList.contains("is-selecting");
        const bulk = window.AlmdinaBulkPieceRows;
        const selected = bulk && typeof bulk.selected === "function" ? bulk.selected(frm) : null;
        host.querySelectorAll(".dco-mobile-smart-summary").forEach(summary => {
            const cell = summary.querySelector(".dco-mobile-smart-index-cell");
            if (!cell) return;
            const boxes = cell.querySelectorAll(".dco-mobile-smart-select");
            let box = boxes[0] || null;
            if (!selecting) {
                if (box && typeof box.remove === "function") box.remove();
                return;
            }
            if (!box) {
                box = el("input", "dco-mobile-smart-select");
                box.type = "checkbox";
                box.dataset.rowName = summary.dataset.pieceKey || "";
                if (typeof cell.insertBefore === "function") cell.insertBefore(box, cell.firstChild || null);
                else cell.appendChild(box);
            }
            box.checked = Boolean(selected && typeof selected.has === "function" && selected.has(summary.dataset.pieceKey || ""));
        });
        const bar = host.querySelector(".dco-mobile-smart-select-bar");
        if (bar) bar.hidden = !selecting;
    }

    function ensureTools(host, frm) {
        let tools = host.querySelector(".dco-mobile-smart-tools");
        if (!surfaceEditable(frm)) {
            if (tools && typeof tools.remove === "function") tools.remove();
            host.classList.remove("is-selecting");
            return;
        }
        if (!tools) {
            tools = el("div", "dco-mobile-smart-tools");
            const first = host.children && host.children[0];
            if (typeof host.insertBefore === "function") host.insertBefore(tools, first || null);
            else host.appendChild(tools);
            tools.appendChild(actionButton("add", __("Add door piece")));
            tools.appendChild(actionButton("select-mode", __("Select door pieces")));
            const bar = el("div", "dco-mobile-smart-select-bar");
            bar.hidden = true;
            bar.appendChild(actionButton("select-all", __("Select all")));
            bar.appendChild(actionButton("clear-selection", __("Clear selection")));
            const remove = actionButton("delete-selected", __("Delete selected door pieces"), "is-danger");
            bar.appendChild(remove);
            tools.appendChild(bar);
        }
    }

    function bind(host) {
        if (host._dcoSmartBound) return;
        host._dcoSmartBound = true;
        host.addEventListener("change", event => {
            const target = event.target;
            if (!target) return;
            if (target.classList && target.classList.contains("dco-mobile-smart-select")) {
                const bulk = window.AlmdinaBulkPieceRows;
                if (bulk && typeof bulk.setSelected === "function") {
                    bulk.setSelected(host._frm, target.dataset.rowName || "", Boolean(target.checked));
                }
                return;
            }
            if (target.dataset && target.dataset.smartAction === "piece-type") {
                runPieceAction(host, "piece-type", target.dataset.pieceKey || "", { value: target.value });
            }
        });
        host.addEventListener("click", event => {
            const target = event.target;
            if (!target || typeof target.closest !== "function") return;
            if (target.classList && target.classList.contains("dco-mobile-smart-select")) return;
            const actionNode = actionTarget(target);
            if (actionNode && typeof host.contains === "function" && host.contains(actionNode)) {
                if (actionNode.dataset.smartAction === "piece-type") return;
                if (typeof event.preventDefault === "function") event.preventDefault();
                const pieceKeyForAction = actionPieceKey(actionNode);
                if (actionNode.dataset.smartAction === "edge-editor") {
                    revealEdgeEditor(host, pieceKeyForAction, actionNode);
                    return;
                }
                runPieceAction(host, actionNode.dataset.smartAction, pieceKeyForAction, actionNode.dataset);
                return;
            }
            const edit = target.closest(".dco-mobile-smart-edit");
            if (edit && typeof host.contains === "function" && host.contains(edit)) {
                if (typeof event.preventDefault === "function") event.preventDefault();
                openEditor(host, edit);
                return;
            }
            if (target.closest(".dco-mobile-smart-editor") || target.closest(".dco-mobile-smart-error")) return;
            const summary = target.closest(".dco-mobile-smart-summary");
            if (!summary || typeof host.contains !== "function" || !host.contains(summary)) return;
            if (summary.classList.contains("dco-mobile-smart-empty")) return;
            const frm = host._frm;
            const key = summary.dataset.pieceKey;
            if (!frm || !key) return;
            toggleOpen(frm, key);
            applyOpenState(host, frm);
        });
    }

    function refreshHeaders(host) {
        const labels = [
            __("Row number"),
            __("Piece type"),
            __("Width (cm)"),
            __("Length (cm)"),
            __("Quantity"),
        ];
        const cells = host.querySelectorAll("thead th");
        cells.forEach((cell, index) => {
            if (labels[index] && cell.textContent !== labels[index]) cell.textContent = labels[index];
        });
    }

    function ensureHost(shell) {
        let host = shell.querySelector(".dco-mobile-smart-host");
        if (host) return host;
        host = el("div", "dco-mobile-smart-host");
        const table = el("table", "dco-mobile-smart-grid");
        table.appendChild(text("caption", "dco-mobile-smart-sr", __("Order measurements table")));
        const headRow = el("tr");
        ["dco-mobile-smart-col-no", "dco-mobile-smart-col-type", "dco-mobile-smart-col-width", "dco-mobile-smart-col-length", "dco-mobile-smart-col-qty"]
            .forEach(className => {
                const cell = el("th", className);
                cell.scope = "col";
                headRow.appendChild(cell);
            });
        const thead = el("thead");
        thead.appendChild(headRow);
        table.appendChild(thead);
        table.appendChild(el("tbody", "dco-mobile-smart-body"));
        host.appendChild(table);
        const scroll = shell.querySelector(".dco-fast-entry-scroll");
        if (scroll && scroll.parentNode && typeof scroll.parentNode.insertBefore === "function") {
            scroll.parentNode.insertBefore(host, scroll.nextSibling || null);
        } else {
            shell.appendChild(host);
        }
        bind(host);
        refreshHeaders(host);
        return host;
    }

    function suppressSource(root, suppressed) {
        if (!root || typeof root.querySelector !== "function") return;
        const scroll = root.querySelector(".dco-fast-entry-scroll");
        if (!scroll || !scroll.classList) return;
        const active = scroll.classList.contains("dco-mobile-smart-source-suppressed");
        if (active === Boolean(suppressed)) return;
        scroll.classList.toggle("dco-mobile-smart-source-suppressed", Boolean(suppressed));
        if (suppressed) {
            if (typeof scroll.setAttribute === "function") scroll.setAttribute("aria-hidden", "true");
            scroll.inert = true;
            return;
        }
        if (typeof scroll.removeAttribute === "function") scroll.removeAttribute("aria-hidden");
        scroll.inert = false;
    }

    function removeHost(root) {
        if (!root || typeof root.querySelector !== "function") return;
        const host = root.querySelector(".dco-mobile-smart-host");
        if (host && typeof host.remove === "function") host.remove();
    }

    function reconcile(frm, rootNode) {
        const root = rootNode && typeof rootNode.querySelector === "function"
            ? rootNode
            : measurementRoot(frm);
        if (!root || !root.classList || typeof root.classList.contains !== "function") return true;
        const active = root.classList.contains("dco-mobile-piece-smart-table");
        if (!active) {
            removeHost(root);
            suppressSource(root, false);
            return true;
        }
        const shell = root.querySelector(".dco-fast-entry-shell");
        if (
            !shell
            || typeof shell.querySelector !== "function"
            || typeof document === "undefined"
            || typeof document.createElement !== "function"
        ) {
            suppressSource(root, false);
            return true;
        }
        suppressSource(root, true);
        const host = ensureHost(shell);
        host._frm = frm;
        watchSource(frm, host);
        ensureTools(host, frm);
        refreshHeaders(host);
        if (syncRows(host, frm)) applyOpenState(host, frm);
        paintSelection(host, frm);
        return true;
    }

    const lifecycle = window.AlmdinaMeasurementLifecycle;
    if (lifecycle && typeof lifecycle.registerFeature === "function") {
        lifecycle.registerFeature("mobile-piece-smart-table", { reconcile });
    }

    window.AlmdinaMobileSmartTable = Object.freeze({
        reconcile,
        dimensionEdgeCounts,
        dimensionEdgeMarks,
        measureText,
        sideModels,
        pieceTypeLabel,
        pieceKey,
    });
})();
