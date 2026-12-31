(() => {
    "use strict";

    // Canonical cutting-plan renderer shared by the order and shop-floor views.
    function num(value) {
        if (value === null || value === undefined) return 0;
        return parseFloat(String(value).replace(/,/g, "")) || 0;
    }

    function round(value, decimals = 3) {
        const factor = Math.pow(10, decimals);
        return Math.round(num(value) * factor) / factor;
    }

    function escape_html(value) {
        return String(value || "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }

    function translate(message, replacements) {
        const locale = window.AlmdinaLocale;
        if (locale && typeof locale.translate === "function") {
            return locale.translate(message, replacements);
        }
        if (typeof __ === "function") {
            return replacements === undefined ? __(message) : __(message, replacements);
        }
        let text = String(message == null ? "" : message);
        if (Array.isArray(replacements)) {
            replacements.forEach((value, index) => {
                text = text.split(`{${index}}`).join(String(value));
            });
        }
        return text;
    }

    function uiDirection() {
        const locale = window.AlmdinaLocale;
        if (locale && typeof locale.direction === "function") {
            const value = locale.direction();
            if (value === "ltr" || value === "rtl") return value;
        }
        const root = typeof document !== "undefined" ? document.documentElement : null;
        const dir = root && root.getAttribute("dir");
        return dir === "ltr" ? "ltr" : "rtl";
    }

    function uiLanguage() {
        const locale = window.AlmdinaLocale;
        if (locale && typeof locale.currentLanguage === "function") {
            const value = String(locale.currentLanguage() || "").trim();
            if (value) return value;
        }
        const root = typeof document !== "undefined" ? document.documentElement : null;
        const lang = root && root.getAttribute("lang");
        return String(lang || "");
    }

    function htmlText(message, replacements) {
        return escape_html(translate(message, replacements));
    }

    const STRATEGY_MESSAGE_IDS = Object.freeze({
        Auto: "Auto",
        "Auto Pro": "Auto Pro",
        "Deep Search": "Deep Search",
        "Optimal Search": "Optimal Search",
        "MaxRects Best Short Side": "MaxRects Best Short Side",
        "MaxRects Best Area": "MaxRects Best Area",
        "MaxRects Bottom Left": "MaxRects Bottom Left",
        "MaxRects Contact Point": "MaxRects Contact Point",
        "MaxRects Width": "MaxRects Width",
        "MaxRects Length": "MaxRects Length",
        "Shelf Horizontal": "Shelf Horizontal",
        "Shelf Vertical": "Shelf Vertical",
        "Shelf First Fit": "Shelf First Fit",
        "Shelf Next Fit": "Shelf Next Fit",
        "Guillotine Short Axis": "Guillotine Short Axis",
        "Guillotine Long Axis": "Guillotine Long Axis",
        "Guillotine Best Area Fit": "Guillotine Best Area Fit",
        "Guillotine Best Short Side Fit": "Guillotine Best Short Side Fit",
        "Guillotine Best Long Side Fit": "Guillotine Best Long Side Fit",
        "Skyline Bottom Left": "Skyline Bottom Left",
        "Skyline Best Fit": "Skyline Best Fit",
    });

    function knownStrategyText(methodKey, methodLabel) {
        const key = String(methodKey ?? "").trim();
        const messageId = key && STRATEGY_MESSAGE_IDS[key];
        if (messageId) return translate(messageId);
        const label = String(methodLabel ?? "").trim();
        if (label) return label;
        return key;
    }

    // Domain nesting depth is capped at 2. Paint nested guests above their Glass
    // hosts so adversarial snapshot order cannot hide doors inside openings.
    const MAX_GLASS_NEST_PAINT_DEPTH = 2;

    function glassNestPaintDepth(piece, piecesById) {
        let depth = 0;
        let hostId = piece && piece.glass_host_piece_id;
        const seen = new Set();
        while (hostId !== undefined && hostId !== null && hostId !== "") {
            const key = String(hostId);
            if (seen.has(key) || depth >= MAX_GLASS_NEST_PAINT_DEPTH) {
                break;
            }
            seen.add(key);
            depth += 1;
            const host = piecesById.get(Number(hostId));
            hostId = host && host.glass_host_piece_id;
        }
        return depth;
    }

    function physicalCutQuantity(row) {
        const extra = window.AlmdinaExtraDoorAddonsUX;
        if (extra && typeof extra.physicalCutQuantity === "function") {
            return extra.physicalCutQuantity(row);
        }
        const qty = Math.max(0, Math.floor(num(row && row.qty)));
        return qty * (Number(row && row.extra_full_door_double) ? 2 : 1);
    }

    function parse_plan(frm) {
        const raw = frm.doc.cutting_plan_json;
        if (!raw) return null;

        if (typeof raw === "object") return raw;

        try {
            return JSON.parse(raw);
        } catch (error) {
            console.error("Invalid cutting_plan_json", error);
            return null;
        }
    }

    // =====================================================
    // Cutting plan rendering
    // =====================================================

    function explicitCornerOrientation(piece) {
        if (!piece) return null;
        const hasTurns = Number.isInteger(piece.corner_rotation_quarter_turns);
        const mirrored = Boolean(piece.corner_mirrored || piece.mirrored);
        if (!hasTurns && !mirrored) return null;
        const recorded = hasTurns ? piece.corner_rotation_quarter_turns : 0;
        return {
            turns: ((recorded % 4) + 4) % 4,
            mirrored,
        };
    }

    const EDGE_BAND_DEFAULT_COLOR = "#d00000";
    // Keep in sync with AlmdinaEdgeDisplay: accent-blue non-default bands.
    const EDGE_BAND_CUSTOM_COLOR = "#2563eb";
    // Keep in sync with AlmdinaEdgeDisplay: non-default bands stay solid.
    const EDGE_BAND_CUSTOM_DASHARRAY = "";
    const EDGE_BAND_DEFAULT_VIEWBOX_INSET = 1;
    const EDGE_BAND_CUSTOM_VIEWBOX_INSET = 4;
    const EDGE_TYPE_OVERRIDE_FIELDS = Object.freeze([
        "edge_long_right_type_override",
        "edge_long_left_type_override",
        "edge_width_top_type_override",
        "edge_width_bottom_type_override",
    ]);
    const EDGE_SIDE_OVERRIDE = Object.freeze({
        long_right: "edge_long_right_type_override",
        long_left: "edge_long_left_type_override",
        width_top: "edge_width_top_type_override",
        width_bottom: "edge_width_bottom_type_override",
    });
    const EDGE_SIDE_SELECTED = Object.freeze({
        long_right: "edge_long_right",
        long_left: "edge_long_left",
        width_top: "edge_width_top",
        width_bottom: "edge_width_bottom",
    });

    function defaultEdgeTypeName(frm) {
        return String((frm && frm.doc && frm.doc.default_edge_type) || "").trim();
    }

    function edgeDisplay() {
        const api = window.AlmdinaEdgeDisplay;
        if (!api) throw new Error("Cutting plan edge display is unavailable");
        return api;
    }

    function edgeTypeIsNonDefault(effectiveType, defaultType) {
        return edgeDisplay().edgeTypeIsNonDefault(effectiveType, defaultType);
    }

    function effectiveSideEdgeType(frm, piece, side) {
        return edgeDisplay().effectiveSideEdgeType(piece, side, defaultEdgeTypeName(frm));
    }

    function sideEdgeIsNonDefault(frm, piece, side) {
        return edgeDisplay().sideIsCustom(piece, side, defaultEdgeTypeName(frm));
    }

    function breakEdgeIsNonDefault(frm, piece) {
        // Inner L / clipped break follows the same resolver as cut dimensions:
        // row.edge_type, else order default — not a per-side override field.
        return edgeDisplay().breakIsCustom(piece, defaultEdgeTypeName(frm));
    }

    function pieceWithEdgeTypeSpec(frm, piece) {
        // Approved/current snapshots that already carry override keys are frozen
        // manufacturing evidence. Old plans without those keys keep the order-row
        // compatibility fallback (same pattern as liner/double specs).
        if (piece && EDGE_TYPE_OVERRIDE_FIELDS.some(field => (
            Object.prototype.hasOwnProperty.call(piece, field)
        ))) {
            return piece;
        }
        const row = extraOrderRowForPiece(frm, piece);
        if (!row) return piece;
        const copy = Object.assign({}, piece);
        EDGE_TYPE_OVERRIDE_FIELDS.forEach(field => {
            copy[field] = String(row[field] || "").trim();
        });
        if (!Object.prototype.hasOwnProperty.call(piece, "edge_type")) {
            copy.edge_type = String(row.edge_type || "").trim();
        }
        return copy;
    }

    function mapSemanticSidesToDisplay(semantic, piece, geometryModel = null) {
        return edgeDisplay().mapSemanticSidesToDisplay(semantic, piece, geometryModel);
    }

    function piece_edge_flags(piece, geometryModel = null) {
        return edgeDisplay().pieceEdgeFlags(piece, geometryModel);
    }

    function piece_edge_custom_flags(frm, piece, geometryModel = null) {
        return edgeDisplay().pieceEdgeCustomFlags(piece, defaultEdgeTypeName(frm), geometryModel);
    }

    function edgeViewBoxInset(custom) {
        const display = window.AlmdinaEdgeDisplay;
        if (display && typeof display.bandPaint === "function") {
            return Number(display.bandPaint(Boolean(custom)).viewBoxInset) || (
                custom ? EDGE_BAND_CUSTOM_VIEWBOX_INSET : EDGE_BAND_DEFAULT_VIEWBOX_INSET
            );
        }
        return custom ? EDGE_BAND_CUSTOM_VIEWBOX_INSET : EDGE_BAND_DEFAULT_VIEWBOX_INSET;
    }

    function svgEdgeLineMarkup(x1, y1, x2, y2, custom) {
        if (custom) {
            return `<line class="dco-edge-line-svg dco-edge-line--custom" vector-effect="non-scaling-stroke" stroke="${EDGE_BAND_CUSTOM_COLOR}" stroke-linecap="round" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
        }
        return `<line class="dco-edge-line-svg" vector-effect="non-scaling-stroke" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
    }

    function hasImportedCornerOrientation(piece) {
        // Uploaded DXF corners persist an integer quarter-turn. `null` / missing must
        // not coerce through Number(null)===0, or posed Board Editor copies look imported.
        const raw = piece && piece.corner_rotation_quarter_turns;
        if (raw === null || raw === undefined || raw === "") return false;
        const turns = Number(raw);
        return Number.isInteger(turns) && turns >= 0 && turns <= 3;
    }

    function isPosedUsableSheetGeometry(piece) {
        // Board Editor materialize bakes placement into usable-sheet geometry and
        // marks this false so consumers never rotate the contour a second time.
        return Boolean(piece && piece.apply_rotated_to_geometry === false);
    }

    function cornerRingSignature(points) {
        if (!Array.isArray(points) || points.length < 3) return "";
        const coords = points.map((point) => [Number(point[0]), Number(point[1])]);
        if (coords.some((point) => !Number.isFinite(point[0]) || !Number.isFinite(point[1]))) return "";
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        coords.forEach((point) => {
            minX = Math.min(minX, point[0]);
            minY = Math.min(minY, point[1]);
            maxX = Math.max(maxX, point[0]);
            maxY = Math.max(maxY, point[1]);
        });
        const spanX = maxX - minX;
        const spanY = maxY - minY;
        if (!(spanX > 1e-6) || !(spanY > 1e-6)) return "";
        const edges = [];
        for (let index = 0; index < coords.length; index += 1) {
            const start = coords[index];
            const end = coords[(index + 1) % coords.length];
            const a = `${Math.round(((start[0] - minX) / spanX) * 1000)},${Math.round(((start[1] - minY) / spanY) * 1000)}`;
            const b = `${Math.round(((end[0] - minX) / spanX) * 1000)},${Math.round(((end[1] - minY) / spanY) * 1000)}`;
            edges.push(a < b ? `${a}|${b}` : `${b}|${a}`);
        }
        edges.sort();
        return edges.join(";");
    }

    function posedOutlineMatchesRotatedCorner(piece) {
        // System nesting bakes a 90° `rotated` swap into the Board Editor outline
        // and then clears the flag. The saved contour still matches the rotated
        // corner model drawn in the placed box; semantic flags do not.
        const geometry = window.AlmdinaClippedCornerGeometry;
        if (!geometry || typeof geometry.points !== "function" || typeof geometry.isCornerCut !== "function") return false;
        if (!geometry.isCornerCut(piece)) return false;
        const stored = piece && piece.geometry && piece.geometry.outer;
        const widthMm = Math.max(0, (Number(piece && piece.w) || 0) * 10);
        const heightMm = Math.max(0, (Number(piece && piece.h) || 0) * 10);
        if (!(widthMm > 0) || !(heightMm > 0)) return false;
        const storedSignature = cornerRingSignature(stored);
        if (!storedSignature) return false;
        const flatSignature = cornerRingSignature(geometry.points({ ...piece, rotated: false }, widthMm, heightMm));
        const rotatedSignature = cornerRingSignature(geometry.points({ ...piece, rotated: true }, widthMm, heightMm));
        if (!rotatedSignature || storedSignature === flatSignature) return false;
        return storedSignature === rotatedSignature;
    }

    function remapRotatedCornerEdgePiece(piece) {
        // Remap selection flags and type overrides together so style stays
        // bound to the same physical side after the 90° clockwise turn.
        return {
            ...piece,
            edge_width_top: piece.edge_long_left,
            edge_width_bottom: piece.edge_long_right,
            edge_long_right: piece.edge_width_top,
            edge_long_left: piece.edge_width_bottom,
            edge_width_top_type_override: piece.edge_long_left_type_override || "",
            edge_width_bottom_type_override: piece.edge_long_right_type_override || "",
            edge_long_right_type_override: piece.edge_width_top_type_override || "",
            edge_long_left_type_override: piece.edge_width_bottom_type_override || "",
        };
    }

    function rotateCornerBandPoint(point, pivot, angleDeg) {
        // Matches domain board_editor_rotation.rotate_point (SVG Y-down clockwise).
        const rad = (Number(angleDeg) || 0) * Math.PI / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const x = Number(point[0]) - pivot.x;
        const y = Number(point[1]) - pivot.y;
        return [pivot.x + x * cos + y * sin, pivot.y - x * sin + y * cos];
    }

    function resolveCornerEdgePiece(piece, geometryModel) {
        const geometry = window.AlmdinaClippedCornerGeometry;
        const isDxf = Boolean(geometryModel && geometryModel.source === "dxf");
        const posed = isPosedUsableSheetGeometry(piece);

        // True imported DXF contours are already drawn; remap semantic sides via
        // the stored quarter-turn instead of rotating the contour again.
        // Posed Board Editor copies keep semantic sides and transform band geometry.
        if (isDxf && !posed && hasImportedCornerOrientation(piece)) {
            if (!geometry || typeof geometry.pieceForQuarterTurns !== "function") return null;
            return geometry.pieceForQuarterTurns(
                piece,
                piece.corner_rotation_quarter_turns,
                piece.corner_mirrored
            );
        }
        // Unknown import orientation — fail closed (do not guess sides on DXF).
        if (isDxf && !posed) {
            return null;
        }
        // System plans may store quarter-turn/mirror explicitly. Apply that once
        // through the same corner transform as the outline. Posed Board Editor
        // copies keep semantic sides and transform band geometry separately.
        const recorded = explicitCornerOrientation(piece);
        if (!posed && recorded && geometry && typeof geometry.pieceForQuarterTurns === "function") {
            return geometry.pieceForQuarterTurns(piece, recorded.turns, recorded.mirrored) || piece;
        }
        // Historical system pieces that only have `rotated` keep that 90° swap.
        // Posed free-angle copies keep semantic flags; band polylines rotate later.
        if (piece && piece.rotated && !posed) {
            return remapRotatedCornerEdgePiece(piece);
        }
        // Edited plans store the already-rotated contour and clear `rotated`.
        // With no further session angle, bands use the same 90° model as the
        // system plan. A non-zero session angle still spins semantic bands.
        if (posed && !(Math.abs(Number(piece && piece.rotation_deg) || 0) > 1e-6)) {
            const recordedTurns = Number(piece && piece.rotation_quarter_turns);
            const bakedRightAngle = Number.isInteger(recordedTurns) && ((recordedTurns % 4) + 4) % 4 === 1;
            if (bakedRightAngle || posedOutlineMatchesRotatedCorner(piece)) {
                return remapRotatedCornerEdgePiece({ ...piece, rotated: true });
            }
        }
        return piece;
    }

    function cornerEdgeBandOptions(sideCustom) {
        const options = {
            inheritStroke: true,
            sideCustom,
            customColor: EDGE_BAND_CUSTOM_COLOR,
            customDasharray: EDGE_BAND_CUSTOM_DASHARRAY,
        };
        // When any non-default band is present, pull the drawn paths farther
        // from the outline so the teal mark is not glued to the border.
        if (sideCustom && Object.values(sideCustom).some(Boolean)) {
            options.insetPx = EDGE_BAND_CUSTOM_VIEWBOX_INSET;
        }
        return options;
    }

    function posedCornerEdgeMarkup(piece, geometry, sideCustom) {
        // A baked nesting rotation is already the system-plan corner model.
        // Do not rebuild those bands in the unrotated frame.
        if (piece && piece.rotated && !(Math.abs(Number(piece.rotation_deg) || 0) > 1e-6)) {
            return geometry.edgeBandSvgMarkup(piece, 100, 100, cornerEdgeBandOptions(sideCustom));
        }
        // Build bands in the unrotated manufacturing frame, then apply the same
        // session rotation that posed the usable-sheet outline — never twice.
        if (!geometry || typeof geometry.clippedEdgePaths !== "function") return "";
        const widthMm = Math.max(
            0,
            (Number(piece.original_w) || Number(piece.w) || 0) * 10,
        );
        const heightMm = Math.max(
            0,
            (Number(piece.original_h) || Number(piece.h) || 0) * 10,
        );
        if (!(widthMm > 0) || !(heightMm > 0)) return "";
        const angle = Number(piece.rotation_deg) || 0;
        const localPiece = {
            ...piece,
            rotated: false,
            w: widthMm / 10,
            h: heightMm / 10,
            original_w: widthMm / 10,
            original_h: heightMm / 10,
        };
        if (!(Math.abs(angle) > 1e-6)) {
            return geometry.edgeBandSvgMarkup(localPiece, 100, 100, cornerEdgeBandOptions(sideCustom));
        }
        if (typeof geometry.points !== "function") return "";
        const localOutline = geometry.points(localPiece, widthMm, heightMm);
        const pivot = { x: widthMm / 2, y: heightMm / 2 };
        const rotatedOutline = localOutline.map(
            (point) => rotateCornerBandPoint(point, pivot, angle),
        );
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        rotatedOutline.forEach((point) => {
            minX = Math.min(minX, point[0]);
            minY = Math.min(minY, point[1]);
            maxX = Math.max(maxX, point[0]);
            maxY = Math.max(maxY, point[1]);
        });
        const spanX = maxX - minX;
        const spanY = maxY - minY;
        if (!(spanX > 1e-6) || !(spanY > 1e-6)) return "";
        const pathOptions = Object.values(sideCustom || {}).some(Boolean)
            ? { insetPx: EDGE_BAND_CUSTOM_VIEWBOX_INSET }
            : {};
        const paths = geometry.clippedEdgePaths(localPiece, widthMm, heightMm, pathOptions);
        const toView = (path) => (path || []).map((point) => {
            const rotated = rotateCornerBandPoint(point, pivot, angle);
            return [
                ((rotated[0] - minX) / spanX) * 100,
                ((rotated[1] - minY) / spanY) * 100,
            ];
        });
        const customColor = EDGE_BAND_CUSTOM_COLOR;
        const polyline = (path, extraClass, custom) => {
            if (!path || path.length < 2) return "";
            const points = path.map((point) => `${Number(point[0].toFixed(4))},${Number(point[1].toFixed(4))}`).join(" ");
            if (custom) {
                return `<polyline class="dco-edge-line-svg ${extraClass} dco-edge-line--custom" fill="none" stroke="${customColor}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke" points="${points}"/>`;
            }
            return `<polyline class="dco-edge-line-svg ${extraClass}" fill="none" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke" points="${points}"/>`;
        };
        const lines = [];
        if (localPiece.edge_width_top && paths.top) {
            lines.push(polyline(toView(paths.top), "", Boolean(sideCustom.top)));
        }
        if (localPiece.edge_width_bottom && paths.bottom) {
            lines.push(polyline(toView(paths.bottom), "", Boolean(sideCustom.bottom)));
        }
        if (localPiece.edge_long_left && paths.left) {
            lines.push(polyline(toView(paths.left), "", Boolean(sideCustom.left)));
        }
        if (localPiece.edge_long_right && paths.right) {
            lines.push(polyline(toView(paths.right), "", Boolean(sideCustom.right)));
        }
        if (localPiece.edge_break && paths.break) {
            lines.push(polyline(toView(paths.break), "dco-edge-break-svg", Boolean(sideCustom.break)));
        }
        if (localPiece.edge_break_only && paths.breakOnly) {
            lines.push(polyline(
                toView(paths.breakOnly),
                "dco-edge-break-only-svg",
                Boolean(sideCustom.breakOnly),
            ));
        }
        return lines.join("");
    }

    function render_clipped_corner_edge_lines(piece, geometryModel, clipId, frm = null) {
        const geometry = window.AlmdinaClippedCornerGeometry;
        if (!geometry || typeof geometry.edgeBandSvgMarkup !== "function") return "";
        const isCorner = (
            (typeof geometry.isCornerCut === "function" && geometry.isCornerCut(piece))
            || (typeof geometry.isClipped === "function" && geometry.isClipped(piece))
        );
        if (!isCorner) return "";

        const edgePiece = resolveCornerEdgePiece(piece, geometryModel);
        if (!edgePiece) return "";
        // Classify after orientation remap so custom teal marks follow the drawn path.
        const sideCustom = {
            top: sideEdgeIsNonDefault(frm, edgePiece, "width_top"),
            bottom: sideEdgeIsNonDefault(frm, edgePiece, "width_bottom"),
            left: sideEdgeIsNonDefault(frm, edgePiece, "long_left"),
            right: sideEdgeIsNonDefault(frm, edgePiece, "long_right"),
            break: breakEdgeIsNonDefault(frm, edgePiece),
            breakOnly: breakEdgeIsNonDefault(frm, edgePiece),
        };
        const markup = isPosedUsableSheetGeometry(piece)
            ? posedCornerEdgeMarkup(edgePiece, geometry, sideCustom)
            : geometry.edgeBandSvgMarkup(edgePiece, 100, 100, cornerEdgeBandOptions(sideCustom));
        if (!markup) return "";
        const pathData = (
            geometryModel
            && geometryModel.geometry
            && geometryModel.geometry.pathData
        ) || "";
        const clipDef = pathData
            ? `<defs><clipPath id="${clipId}"><path d="${pathData}" fill-rule="evenodd" clip-rule="evenodd"/></clipPath></defs>`
            : "";
        const clipAttr = pathData ? ` clip-path="url(#${clipId})"` : "";
        // Same stroke contract as regular-door vector edges in render_piece_edge_lines.
        return `
            <svg class="dco-piece-edge-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" style="position:absolute;inset:0;width:100%;height:100%;z-index:3;overflow:hidden;">
                ${clipDef}
                <g${clipAttr} fill="none" stroke="${EDGE_BAND_DEFAULT_COLOR}" stroke-width="3" vector-effect="non-scaling-stroke">${markup}</g>
            </svg>
        `;
    }

    function render_piece_edge_lines(piece, geometryModel = null, clipId = "", frm = null) {
        const { left, right, top, bottom, edgeBreak, edgeBreakOnly } = piece_edge_flags(piece, geometryModel);
        const custom = piece_edge_custom_flags(frm, piece, geometryModel);
        const geometry = window.AlmdinaClippedCornerGeometry;
        const isCornerPiece = Boolean(
            geometry
            && (
                (typeof geometry.isCornerCut === "function" && geometry.isCornerCut(piece))
                || (typeof geometry.isClipped === "function" && geometry.isClipped(piece))
            )
        );
        if (isCornerPiece && (left || right || top || bottom || edgeBreak || edgeBreakOnly)) {
            return render_clipped_corner_edge_lines(piece, geometryModel, clipId, frm);
        }

        const color = EDGE_BAND_DEFAULT_COLOR;
        const thickness = "3px";
        const inset = "3px";
        const EDGE_LINE_PERCENT = 66.666;
        const EDGE_LINE_START = (100 - EDGE_LINE_PERCENT) / 2;
        let html = "";

        if (geometryModel && geometryModel.vector) {
            const lines = [];
            const end = EDGE_LINE_START + EDGE_LINE_PERCENT;
            if (left) {
                const insetX = edgeViewBoxInset(custom.left);
                lines.push(svgEdgeLineMarkup(insetX, EDGE_LINE_START, insetX, end, custom.left));
            }
            if (right) {
                const insetX = edgeViewBoxInset(custom.right);
                lines.push(svgEdgeLineMarkup(100 - insetX, EDGE_LINE_START, 100 - insetX, end, custom.right));
            }
            if (top) {
                const insetY = edgeViewBoxInset(custom.top);
                lines.push(svgEdgeLineMarkup(EDGE_LINE_START, insetY, end, insetY, custom.top));
            }
            if (bottom) {
                const insetY = edgeViewBoxInset(custom.bottom);
                lines.push(svgEdgeLineMarkup(EDGE_LINE_START, 100 - insetY, end, 100 - insetY, custom.bottom));
            }
            if (!lines.length) return "";
            return `
                <svg class="dco-piece-edge-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" style="position:absolute;inset:0;width:100%;height:100%;z-index:3;overflow:hidden;">
                    <defs><clipPath id="${clipId}"><path d="${geometryModel.geometry.pathData}" fill-rule="evenodd" clip-rule="evenodd"/></clipPath></defs>
                    <g clip-path="url(#${clipId})" fill="none" stroke="${color}" stroke-width="3" vector-effect="non-scaling-stroke">${lines.join("")}</g>
                </svg>
            `;
        }

        // Rectangle pieces: solid default stays CSS border (existing contract);
        // non-default sides use a solid teal SVG stroke for print-safe contrast.
        const customSvgLines = [];
        const end = EDGE_LINE_START + EDGE_LINE_PERCENT;
        const customInset = edgeViewBoxInset(true);
        if (left) {
            if (custom.left) {
                customSvgLines.push(svgEdgeLineMarkup(customInset, EDGE_LINE_START, customInset, end, true));
            } else {
                html += `<span class="dco-edge-line" style="position:absolute;left:${inset};top:${EDGE_LINE_START}%;height:${EDGE_LINE_PERCENT}%;border-left:${thickness} solid ${color};z-index:3;"></span>`;
            }
        }
        if (right) {
            if (custom.right) {
                customSvgLines.push(svgEdgeLineMarkup(100 - customInset, EDGE_LINE_START, 100 - customInset, end, true));
            } else {
                html += `<span class="dco-edge-line" style="position:absolute;right:${inset};top:${EDGE_LINE_START}%;height:${EDGE_LINE_PERCENT}%;border-right:${thickness} solid ${color};z-index:3;"></span>`;
            }
        }
        if (top) {
            if (custom.top) {
                customSvgLines.push(svgEdgeLineMarkup(EDGE_LINE_START, customInset, end, customInset, true));
            } else {
                html += `<span class="dco-edge-line" style="position:absolute;top:${inset};left:${EDGE_LINE_START}%;width:${EDGE_LINE_PERCENT}%;border-top:${thickness} solid ${color};z-index:3;"></span>`;
            }
        }
        if (bottom) {
            if (custom.bottom) {
                customSvgLines.push(svgEdgeLineMarkup(EDGE_LINE_START, 100 - customInset, end, 100 - customInset, true));
            } else {
                html += `<span class="dco-edge-line" style="position:absolute;bottom:${inset};left:${EDGE_LINE_START}%;width:${EDGE_LINE_PERCENT}%;border-bottom:${thickness} solid ${color};z-index:3;"></span>`;
            }
        }
        if (customSvgLines.length) {
            html += `
                <svg class="dco-piece-edge-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" style="position:absolute;inset:0;width:100%;height:100%;z-index:3;overflow:hidden;pointer-events:none;">
                    <g fill="none" stroke-width="3" vector-effect="non-scaling-stroke">${customSvgLines.join("")}</g>
                </svg>
            `;
        }

        return html;
    }

    function double_edge_sides(piece) {
        if (!piece || !Number(piece.extra_double)) return [];
        const liner = window.AlmdinaLinerGeometry;
        if (liner && typeof liner.normalizeSideSelection === "function") {
            return liner.normalizeSideSelection(
                piece.extra_double_reference_sides,
                piece.piece_type || "Regular",
                true,
            );
        }
        const available = ["edge_width_top", "edge_width_bottom", "edge_long_left", "edge_long_right"];
        if (piece.piece_type === "Clipped Corner") available.push("edge_break", "edge_break_only");
        if (piece.piece_type === "L-Shaped Corner") available.push("edge_break");
        if (piece.extra_double_reference_sides) {
            try {
                const selected = JSON.parse(piece.extra_double_reference_sides);
                if (Array.isArray(selected)) return available.filter(side => selected.includes(side));
            } catch (error) {
                return [];
            }
        }
        return available;
    }

    function selectionEdgeState(sides) {
        const selected = new Set(sides || []);
        return {
            edge_width_top: selected.has("edge_width_top") ? 1 : 0,
            edge_width_bottom: selected.has("edge_width_bottom") ? 1 : 0,
            edge_long_left: selected.has("edge_long_left") ? 1 : 0,
            edge_long_right: selected.has("edge_long_right") ? 1 : 0,
            edge_break: selected.has("edge_break") ? 1 : 0,
            edge_break_only: selected.has("edge_break_only") ? 1 : 0,
        };
    }

    function visualFlagsFromState(state) {
        const source = state || {};
        return {
            left: Boolean(source.edge_long_left),
            right: Boolean(source.edge_long_right),
            top: Boolean(source.edge_width_top),
            bottom: Boolean(source.edge_width_bottom),
            edgeBreak: Boolean(source.edge_break),
            edgeBreakOnly: Boolean(source.edge_break_only),
        };
    }

    function rotateVisualFlags(flags, turns) {
        let current = flags;
        const count = ((Number(turns) % 4) + 4) % 4;
        for (let turn = 0; turn < count; turn += 1) {
            current = {
                left: current.bottom,
                top: current.left,
                right: current.top,
                bottom: current.right,
                edgeBreak: current.edgeBreak,
                edgeBreakOnly: current.edgeBreakOnly,
            };
        }
        return current;
    }

    function double_edge_flags(piece, geometryModel) {
        const sides = double_edge_sides(piece);
        const liner = window.AlmdinaLinerGeometry;
        if (liner && typeof liner.sideFlagsForSelection === "function") {
            const rotated = geometryModel && geometryModel.source === "dxf"
                ? false
                : Boolean(piece && piece.rotated);
            const raw = liner.sideFlagsForSelection({
                pieceType: piece && piece.piece_type,
            }, sides, rotated);
            let flags = visualFlagsFromState(raw);
            if (geometryModel && geometryModel.source === "dxf"
                && Number.isInteger(piece.rotation_quarter_turns)) {
                flags = rotateVisualFlags(flags, piece.rotation_quarter_turns);
            }
            return flags;
        }
        return piece_edge_flags({
            ...piece,
            ...selectionEdgeState(sides),
        }, geometryModel);
    }

    const DOUBLE_EDGE_CORNER_SIDES = Object.freeze([
        Object.freeze({ flag: "left", fieldname: "edge_long_left" }),
        Object.freeze({ flag: "right", fieldname: "edge_long_right" }),
        Object.freeze({ flag: "top", fieldname: "edge_width_top" }),
        Object.freeze({ flag: "bottom", fieldname: "edge_width_bottom" }),
        Object.freeze({ flag: "edgeBreak", fieldname: "edge_break" }),
        Object.freeze({ flag: "edgeBreakOnly", fieldname: "edge_break_only" }),
    ]);

    const DOUBLE_EDGE_WITH_BAND_INSETS = Object.freeze([8, 11]);
    const DOUBLE_EDGE_WITHOUT_BAND_INSETS = Object.freeze([4.5, 7.5]);
    // Preview draws the red band at 4px and these purple offsets in the same
    // pixel frame. Corner plan bands use the 100×100 default inset
    // (min(width, height) * 0.035). Straight vector bands sit on viewBox unit 1.
    const PREVIEW_BAND_INSET_PX = 4;
    const CORNER_BAND_VIEWBOX_INSET = 3.5;
    const REGULAR_BAND_VIEWBOX_INSET = 1;

    function planPiecePixels(piece, geometryModel, renderContext) {
        const scalePxPerCm = Number(renderContext && renderContext.scalePxPerCm);
        const placement = geometryModel && geometryModel.placement;
        const widthCm = Number(placement && placement.widthCm)
            || Number(piece && piece.w)
            || Number(piece && piece.width_cm);
        const heightCm = Number(placement && placement.heightCm)
            || Number(piece && piece.h)
            || Number(piece && piece.length_cm);
        if (!(scalePxPerCm > 0) || !(widthCm > 0) || !(heightCm > 0)) return null;
        return {
            widthPx: widthCm * scalePxPerCm,
            heightPx: heightCm * scalePxPerCm,
        };
    }

    function doubleEdgePreviewInsets(hasNormalBand) {
        return hasNormalBand ? DOUBLE_EDGE_WITH_BAND_INSETS : DOUBLE_EDGE_WITHOUT_BAND_INSETS;
    }

    function doubleEdgeViewBoxInsets(hasNormalBand, axis, geometryModel, renderContext) {
        const previewInsets = doubleEdgePreviewInsets(hasNormalBand);
        const pixels = planPiecePixels(null, geometryModel, renderContext);
        const axisPx = !pixels ? 0 : (axis === "horizontal" ? pixels.heightPx : pixels.widthPx);
        if (!(axisPx > 0)) {
            return previewInsets.map(offsetPx => offsetPx * (REGULAR_BAND_VIEWBOX_INSET / PREVIEW_BAND_INSET_PX));
        }
        return previewInsets.map(offsetPx => {
            const bandPx = (REGULAR_BAND_VIEWBOX_INSET / 100) * axisPx;
            const targetPx = hasNormalBand
                ? bandPx + (offsetPx - PREVIEW_BAND_INSET_PX)
                : offsetPx;
            return (targetPx / axisPx) * 100;
        });
    }

    function cornerViewBoxInsets(hasNormalBand, pixels) {
        const previewInsets = doubleEdgePreviewInsets(hasNormalBand);
        const shortPx = pixels
            ? Math.min(Number(pixels.widthPx) || 0, Number(pixels.heightPx) || 0)
            : 0;
        return previewInsets.map(offsetPx => {
            // Same ratio as the preview (8px and 11px against a 4px band),
            // expressed in the corner band's own 100×100 viewBox.
            const proportional = offsetPx * (CORNER_BAND_VIEWBOX_INSET / PREVIEW_BAND_INSET_PX);
            if (!(shortPx > 0)) return proportional;
            // On a short side the percentage gap can fall under the stroke.
            // Keep at least the preview's pixel gap, measured on that side.
            const extraPx = offsetPx - PREVIEW_BAND_INSET_PX;
            const clearance = CORNER_BAND_VIEWBOX_INSET + (extraPx * (100 / shortPx));
            return Math.max(proportional, clearance);
        });
    }

    function doubleEdgeCornerMarkup(geometry, sidePiece, insetPx) {
        return geometry.edgeBandSvgMarkup(sidePiece, 100, 100, {
            inheritStroke: false,
            color: EXTRA_DOUBLE_MARK_COLOR,
            strokeWidth: DOUBLE_EDGE_STROKE_WIDTH,
            insetPx,
            endTrimPx: DOUBLE_EDGE_END_TRIM,
        });
    }

    function orientedCornerPiece(piece, state, geometryModel) {
        const merged = { ...piece, ...state };
        const oriented = resolveCornerEdgePiece(merged, geometryModel);
        if (!oriented) return null;
        // Keep the caller-selected side mask from `state` after orientation remap
        // when the remapper already applied those flags (import / quarter-turn).
        // For identity posed copies, merge ensures double-edge side isolation works.
        if (oriented === merged || oriented === piece) {
            return merged;
        }
        return oriented;
    }

    function cornerEdgePieceForSide(edgePiece, fieldname) {
        const result = { ...edgePiece };
        DOUBLE_EDGE_CORNER_SIDES.forEach(side => {
            result[side.fieldname] = 0;
        });
        result[fieldname] = 1;
        if (fieldname === "edge_break") result.edge_break_only = 0;
        if (fieldname === "edge_break_only") result.edge_break = 0;
        return result;
    }

    function render_piece_double_edge_lines(piece, geometryModel = null, clipId = "", renderContext = null) {
        const sides = double_edge_sides(piece);
        if (!sides.length) return "";
        const flags = double_edge_flags(piece, geometryModel);
        const geometry = window.AlmdinaClippedCornerGeometry;
        const isCornerPiece = Boolean(
            geometry
            && ((typeof geometry.isCornerCut === "function" && geometry.isCornerCut(piece))
                || (typeof geometry.isClipped === "function" && geometry.isClipped(piece)))
        );
        if (isCornerPiece && geometry && typeof geometry.edgeBandSvgMarkup === "function") {
            const orientedDouble = orientedCornerPiece(piece, selectionEdgeState(sides), geometryModel);
            const orientedNormal = orientedCornerPiece(piece, {
                edge_width_top: piece.edge_width_top,
                edge_width_bottom: piece.edge_width_bottom,
                edge_long_left: piece.edge_long_left,
                edge_long_right: piece.edge_long_right,
                edge_break: piece.edge_break,
                edge_break_only: piece.edge_break_only,
            }, geometryModel);
            if (!orientedDouble || !orientedNormal) return "";
            const piecePixels = planPiecePixels(piece, geometryModel, renderContext);
            const markup = DOUBLE_EDGE_CORNER_SIDES
                .filter(({ fieldname }) => Boolean(orientedDouble[fieldname]))
                .map(({ fieldname }) => {
                    const sidePiece = cornerEdgePieceForSide(orientedDouble, fieldname);
                    const insets = cornerViewBoxInsets(Boolean(orientedNormal[fieldname]), piecePixels);
                    return insets
                        .map(inset => {
                            const lines = doubleEdgeCornerMarkup(geometry, sidePiece, inset);
                            return lines
                                ? `<g data-double-edge-side="${fieldname}">${lines}</g>`
                                : "";
                        })
                        .filter(Boolean)
                        .join("");
                })
                .join("");
            if (!markup) return "";
            const pathData = geometryModel && geometryModel.geometry && geometryModel.geometry.pathData;
            const clipDef = pathData
                ? `<defs><clipPath id="${clipId}-double"><path d="${pathData}" fill-rule="evenodd" clip-rule="evenodd"/></clipPath></defs>`
                : "";
            const clipAttr = pathData ? ` clip-path="url(#${clipId}-double)"` : "";
            return `<svg class="dco-piece-double-edge-svg" data-double-edge-lines="1" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" style="position:absolute;inset:0;width:100%;height:100%;z-index:4;overflow:hidden;pointer-events:none;-webkit-print-color-adjust:exact;print-color-adjust:exact;">${clipDef}<g${clipAttr}>${markup}</g></svg>`;
        }

        const color = EXTRA_DOUBLE_MARK_COLOR;
        const thickness = `${DOUBLE_EDGE_STROKE_WIDTH}px`;
        const start = 16.667;
        const length = 66.666;
        if (geometryModel && geometryModel.vector) {
            const lines = [];
            const addPair = (side, active, axis) => {
                if (!active) return;
                const normal = piece_edge_flags(piece, geometryModel);
                const hasNormal = Boolean(normal[axis]);
                const insets = doubleEdgeViewBoxInsets(
                    hasNormal,
                    axis === "top" || axis === "bottom" ? "horizontal" : "vertical",
                    geometryModel,
                    renderContext,
                );
                insets.forEach((inset, index) => {
                    const line = axis === "left"
                        ? `x1="${inset}" y1="${start}" x2="${inset}" y2="${start + length}"`
                        : axis === "right"
                            ? `x1="${100 - inset}" y1="${start}" x2="${100 - inset}" y2="${start + length}"`
                            : axis === "top"
                                ? `x1="${start}" y1="${inset}" x2="${start + length}" y2="${inset}"`
                                : `x1="${start}" y1="${100 - inset}" x2="${start + length}" y2="${100 - inset}"`;
                    lines.push(`<line data-double-edge-side="${side}" data-double-edge-line-index="${index}" ${line}/>`);
                });
            };
            addPair("edge_long_left", flags.left, "left");
            addPair("edge_long_right", flags.right, "right");
            addPair("edge_width_top", flags.top, "top");
            addPair("edge_width_bottom", flags.bottom, "bottom");
            if (!lines.length) return "";
            return `<svg class="dco-piece-double-edge-svg" data-double-edge-lines="1" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" style="position:absolute;inset:0;width:100%;height:100%;z-index:4;overflow:hidden;pointer-events:none;-webkit-print-color-adjust:exact;print-color-adjust:exact;"><defs><clipPath id="${clipId}-double"><path d="${geometryModel.geometry.pathData}" fill-rule="evenodd" clip-rule="evenodd"/></clipPath></defs><g clip-path="url(#${clipId}-double)" fill="none" stroke="${color}" stroke-width="${DOUBLE_EDGE_STROKE_WIDTH}" vector-effect="non-scaling-stroke">${lines.join("")}</g></svg>`;
        }
        let html = `<span data-double-edge-lines="1" style="position:absolute;inset:0;z-index:4;pointer-events:none;">`;
        const addHtmlPair = (side, active, cssSide, border, normal) => {
            if (!active) return;
            const insets = normal ? DOUBLE_EDGE_WITH_BAND_INSETS : DOUBLE_EDGE_WITHOUT_BAND_INSETS;
            insets.forEach((inset, index) => {
                html += `<span data-double-edge-side="${side}" data-double-edge-line-index="${index}" style="position:absolute;${cssSide}:${inset}px;${cssSide === "left" || cssSide === "right" ? `top:${start}%;height:${length}%;` : `left:${start}%;width:${length}%;`}border-${border}:${thickness} solid ${color};"></span>`;
            });
        };
        const normalFlags = piece_edge_flags(piece, geometryModel);
        addHtmlPair("edge_long_left", flags.left, "left", "left", normalFlags.left);
        addHtmlPair("edge_long_right", flags.right, "right", "right", normalFlags.right);
        addHtmlPair("edge_width_top", flags.top, "top", "top", normalFlags.top);
        addHtmlPair("edge_width_bottom", flags.bottom, "bottom", "bottom", normalFlags.bottom);
        return `${html}</span>`;
    }

    function print_piece_number(value) {
        const label = String(value || "—").trim();
        const primary = label.split(".")[0].trim();
        return primary || "—";
    }

    const EXTRA_OVERLAY_STROKE_BY_KIND = Object.freeze({
        liner: "#1d6fbf",
        back_groove: "#2a7d4f",
        recessed_handle_cutout: "#c45c12",
    });
    const EXTRA_DOUBLE_MARK_COLOR = (
        window.AlmdinaEdgeDisplay && window.AlmdinaEdgeDisplay.DOUBLE_EDGE_MARK_COLOR
    ) || "#FF8000";
    const DOUBLE_EDGE_STROKE_WIDTH = 1.4;
    const DOUBLE_EDGE_END_TRIM = 6;
    const EXTRA_FULL_DOOR_DOUBLE_MARK_COLOR = "#1a5f4a";
    const EXTRA_ADDON_LEGEND_ITEMS = Object.freeze([
        Object.freeze({ fieldname: "extra_liner", label: "Liner", overlayKind: "liner" }),
        Object.freeze({ fieldname: "extra_back_groove", label: "Back groove", overlayKind: "back_groove" }),
        Object.freeze({
            fieldname: "extra_recessed_handle_cutout",
            label: "Recessed handle",
            overlayKind: "recessed_handle_cutout",
        }),
        Object.freeze({ fieldname: "extra_double", label: "Double Edge", addonKind: "double" }),
        Object.freeze({
            fieldname: "extra_full_door_double",
            label: "Full door double",
            addonKind: "full_door_double",
        }),
    ]);

    function extraAddonLegendItem(fieldname) {
        return EXTRA_ADDON_LEGEND_ITEMS.find(item => item.fieldname === fieldname) || null;
    }

    function extraAddonLegendLabel(itemOrFieldname) {
        const item = typeof itemOrFieldname === "string"
            ? extraAddonLegendItem(itemOrFieldname)
            : itemOrFieldname;
        return item ? translate(item.label) : "";
    }

    function extraGroupNo(piece) {
        const sourceNo = Math.floor(Number(piece && piece.source_piece_no));
        if (sourceNo >= 1) return sourceNo;
        const group = Math.floor(Number(String((piece && piece.label) || "").split(".")[0]));
        return group >= 1 ? group : 0;
    }

    function extraOrderRowForPiece(frm, piece) {
        const rows = (frm && frm.doc && frm.doc.pieces) || [];
        const groupNo = extraGroupNo(piece);
        if (!(groupNo >= 1) || groupNo > rows.length) return null;
        return rows[groupNo - 1] || null;
    }

    function extraAddonFlags(frm, piece) {
        const row = extraOrderRowForPiece(frm, piece);
        if (!row) return { double: false, fullDoorDouble: false };
        return {
            double: Boolean(Number(row.extra_double)),
            fullDoorDouble: Boolean(Number(row.extra_full_door_double)),
        };
    }

    function extraOverlayStrokeSample(color) {
        return `<svg class="dco-extra-addon-legend-swatch" viewBox="0 0 28 10" width="28" height="10" aria-hidden="true"><path d="M2 5 H26" fill="none" stroke="${escape_html(color)}" stroke-width="1" stroke-dasharray="3 2.2" stroke-linecap="round"/></svg>`;
    }

    function extraDoubleLegendSwatch() {
        return `<svg class="dco-extra-addon-legend-swatch" viewBox="0 0 28 10" width="28" height="10" aria-hidden="true"><path d="M2 3.5 H26 M2 6.5 H26" fill="none" stroke="${EXTRA_DOUBLE_MARK_COLOR}" stroke-width="1.1" stroke-linecap="round"/></svg>`;
    }

    function extraHandleLegendSwatch() {
        const color = EXTRA_OVERLAY_STROKE_BY_KIND.recessed_handle_cutout;
        return `<svg class="dco-extra-addon-legend-swatch" viewBox="0 0 28 10" width="28" height="10" aria-hidden="true"><rect x="6" y="2.2" width="16" height="5.6" fill="none" stroke="${color}" stroke-width="0.9"/></svg>`;
    }

    function extraAddonTextColor(kind) {
        return kind === "double" ? EXTRA_DOUBLE_MARK_COLOR : EXTRA_FULL_DOOR_DOUBLE_MARK_COLOR;
    }

    function extraAddonTextMark(kind, label, options = {}) {
        // In-board marks stay block stacked; legend copy must stay inline beside the swatch.
        const display = options.inline ? "inline" : "block";
        return `<span class="dco-extra-addon-text" data-addon-kind="${escape_html(kind)}" style="display:${display};color:${extraAddonTextColor(kind)};font-size:9px;font-weight:900;line-height:1.15;white-space:nowrap;padding:1px 3px;font-family:var(--alm-font-family-ui);">${escape_html(label)}</span>`;
    }

    function extraAddonLegendSwatch(item) {
        if (item.addonKind === "double") return extraDoubleLegendSwatch();
        if (item.overlayKind === "recessed_handle_cutout") return extraHandleLegendSwatch();
        if (item.overlayKind) {
            return extraOverlayStrokeSample(EXTRA_OVERLAY_STROKE_BY_KIND[item.overlayKind]);
        }
        return "";
    }

    function edgeBandLegendSwatch(custom) {
        if (custom) {
            return `<svg class="dco-extra-addon-legend-swatch dco-edge-band-legend-swatch" viewBox="0 0 28 10" width="28" height="10" aria-hidden="true"><path d="M2 5 H26" fill="none" stroke="${EDGE_BAND_CUSTOM_COLOR}" stroke-width="1.6" stroke-linecap="round"/></svg>`;
        }
        return `<svg class="dco-extra-addon-legend-swatch dco-edge-band-legend-swatch" viewBox="0 0 28 10" width="28" height="10" aria-hidden="true"><path d="M2 5 H26" fill="none" stroke="${EDGE_BAND_DEFAULT_COLOR}" stroke-width="1.6" stroke-linecap="round"/></svg>`;
    }

    function render_edge_band_legend() {
        const items = [
            { custom: false, label: "Default edge banding" },
            { custom: true, label: "Non-default edge banding" },
        ].map(item => `
            <span class="dco-extra-addon-legend-item dco-edge-band-legend-item">
                ${edgeBandLegendSwatch(item.custom)}
                <span>${htmlText(item.label)}</span>
            </span>`).join("");
        return `<div class="dco-edge-band-legend" dir="${escape_html(uiDirection())}">
            ${items}
        </div>`;
    }

    function render_extra_addon_legend(options) {
        const includeTitle = !(options && options.omitTitle);
        const items = EXTRA_ADDON_LEGEND_ITEMS.map(item => {
            const label = extraAddonLegendLabel(item);
            if (item.addonKind) {
                return `
            <span class="dco-extra-addon-legend-item">
                ${item.addonKind === "double" ? extraAddonLegendSwatch(item) : ""}
                ${extraAddonTextMark(item.addonKind, label, { inline: true })}
            </span>`;
            }
            return `
            <span class="dco-extra-addon-legend-item">
                ${extraAddonLegendSwatch(item)}
                <span>${escape_html(label)}</span>
            </span>`;
        }).join("");
        const title = includeTitle
            ? `<span class="dco-extra-addon-legend-title">${htmlText("Door add-on symbols")}</span>`
            : "";
        return `<div class="dco-extra-addon-legend" dir="${escape_html(uiDirection())}">
            ${title}
            ${items}
        </div>`;
    }

    const ADDON_CUTTER_BANNER_CODES = new Set([
        "liner_narrower_than_cutter",
        "rear_groove_oversize_unsafe",
        "rear_groove_neighbor_conflict",
        "liner_extension_hits_piece",
    ]);

    function addonKindLabel(kind) {
        if (kind === "back_groove") return translate("rear groove");
        if (kind === "recessed_handle_cutout") return translate("plunge handle");
        if (kind === "liner") return translate("liner");
        return translate("add-on");
    }

    function millimetreText(value) {
        const number = Number(value);
        if (!Number.isFinite(number)) return "—";
        const rounded = Math.round(number * 100) / 100;
        return String(rounded);
    }

    function addonFindingKey(finding) {
        return [
            finding && finding.code,
            finding && finding.kind,
            millimetreText(finding && finding.width_mm),
            millimetreText(finding && finding.diameter_mm),
            finding && finding.neighbor_piece_no,
        ].map(value => String(value == null ? "" : value)).join("\u001f");
    }

    function groupedAddonFindings(findings) {
        const groups = new Map();
        (Array.isArray(findings) ? findings : []).filter(Boolean).forEach(finding => {
            const key = addonFindingKey(finding);
            if (!groups.has(key)) groups.set(key, { finding, doors: [] });
            const door = finding.door_no == null || finding.door_no === "" ? "—" : String(finding.door_no);
            const group = groups.get(key);
            if (!group.doors.includes(door)) group.doors.push(door);
        });
        return Array.from(groups.values());
    }

    function addonCutterLine(group) {
        const finding = group.finding;
        const doors = group.doors.join(", ");
        const width = millimetreText(finding.width_mm);
        const diameter = millimetreText(finding.diameter_mm);
        const code = String(finding.code || "");
        const neighbor = finding.neighbor_piece_no;
        if (code === "rear_groove_neighbor_conflict" && neighbor != null && neighbor !== "") {
            return [
                translate(
                    "Affected doors {0}: the rear groove is {1} mm wide and its cutter is {2} mm. The cutter body enters door {3}. The cutting plan cannot be calculated or approved.",
                    [doors, width, diameter, neighbor]
                ),
                translate("Separate the two doors along that edge, or turn the grooved door so the groove faces an open edge, then calculate again. The groove width and the cutter are not changed automatically."),
            ].join(" ");
        }
        if (code === "liner_extension_hits_piece") {
            return [
                translate(
                    "Affected doors {0}: the {1} cutter extension overlaps another piece. The cutting plan cannot be calculated or approved.",
                    [doors, addonKindLabel(finding.kind)]
                ),
                translate("Move the doors apart along that edge, or change the add-on so its cutter stays clear of the neighboring piece, then calculate again."),
            ].join(" ");
        }
        if (code === "rear_groove_oversize_unsafe") {
            return [
                translate(
                    "Affected doors {0}: the rear groove is {1} mm wide and its cutter is {2} mm. A wider cutter is allowed only when the groove starts at the door edge and the cutter covers that width without cutting the rest of the door.",
                    [doors, width, diameter]
                ),
                translate("Run the rear groove along the open door edge, or choose a cutter whose diameter is less than or equal to the groove width, then calculate again."),
            ].join(" ");
        }
        return [
            translate(
                "Affected doors {0}: the {1} is {2} mm wide and its cutter is {3} mm. The cutter is wider than the add-on, so the cutting plan cannot be calculated or approved.",
                [doors, addonKindLabel(finding.kind), width, diameter]
            ),
            translate("Choose a cutter whose diameter is less than or equal to the add-on width, or increase the add-on width, then calculate again. Values are not changed automatically."),
        ].join(" ");
    }

    function renderAddonCutterBanner(findings, source) {
        const groups = groupedAddonFindings(findings);
        if (!groups.length) return "";
        const items = groups.map(group => `<li>${escape_html(addonCutterLine(group))}</li>`).join("");
        const origin = source ? ` data-addon-cutter-source="${escape_html(source)}"` : "";
        return `<div class="dco-addon-cutter-warning" role="alert"${origin} dir="${escape_html(uiDirection())}"><strong class="dco-addon-cutter-warning__title">${htmlText("Manufacturing error")}</strong><p class="dco-addon-cutter-warning__summary">${htmlText("A cutter is wider than an add-on path, so the cutting plan cannot be calculated or approved.")}</p><ul class="dco-addon-cutter-warning__items">${items}</ul></div>`;
    }

    function addonCutterMessage(findings) {
        const lines = groupedAddonFindings(findings).map(addonCutterLine);
        if (!lines.length) return "";
        return [
            translate("Manufacturing error"),
            translate("A cutter is wider than an add-on path, so the cutting plan cannot be calculated or approved."),
            ...lines,
            translate("No new cutting plan was saved."),
        ].join("\n\n");
    }

    let addonGuardCache = null;

    function doorNoForPiece(piece) {
        const head = String((piece && piece.label) || "").split(".")[0];
        return piece && piece.source_piece_no != null && piece.source_piece_no !== ""
            ? piece.source_piece_no
            : (head || "—");
    }

    function rememberGuardedOverlays(frm, piece, sheet, frame, overlays) {
        const guarded = () => guardLinerToolpath(frm, piece, sheet, frame, overlays);
        if (!addonGuardCache) return guarded();
        const key = [
            sheet && sheet.sheet_no,
            piece && (piece.id != null && piece.id !== "" ? piece.id : piece.label),
            piece && piece.x,
            piece && piece.y,
            piece && piece.source_piece_no,
        ].join(":");
        if (!addonGuardCache.has(key)) addonGuardCache.set(key, guarded());
        return addonGuardCache.get(key);
    }

    function extensionFindingsFromGuard(frm, plan) {
        const geometry = window.AlmdinaCuttingPlanPieceGeometry;
        const findings = [];
        (plan.sheets || []).forEach(sheet => {
            const frame = sheetBoardFrame(plan, sheet, frm);
            (sheet.pieces || []).forEach(raw => {
                const piece = pieceWithEdgeTypeSpec(
                    frm,
                    pieceWithDoubleSpec(frm, pieceWithLinerSpec(frm, raw))
                );
                if (String(piece.piece_type || "") === "Special") return;
                const model = geometry && typeof geometry.resolve === "function"
                    ? geometry.resolve(piece)
                    : null;
                if (model && model.source === "dxf") return;
                const overlays = rememberGuardedOverlays(
                    frm,
                    piece,
                    sheet,
                    frame,
                    drawingOverlays(piece)
                );
                (overlays || []).forEach(overlay => {
                    if (!overlay || overlay.error !== "liner_extension_hits_piece") return;
                    findings.push({
                        door_no: doorNoForPiece(piece),
                        kind: overlay.kind || "liner",
                        code: "liner_extension_hits_piece",
                    });
                });
            });
        });
        return findings;
    }

    function mergeAddonFindings(primary, extra) {
        const rows = (primary || []).slice();
        (extra || []).forEach(item => {
            const known = rows.some(existing => existing
                && String(existing.code || "") === String(item.code || "")
                && String(existing.door_no) === String(item.door_no)
                && String(existing.kind || "") === String(item.kind || ""));
            if (!known) rows.push(item);
        });
        return rows;
    }

    function collectAddonCutterFindings(frm, plan) {
        const extensionFindings = extensionFindingsFromGuard(frm, plan);
        if (plan && Array.isArray(plan.addon_cutter_rejections)) {
            return mergeAddonFindings(plan.addon_cutter_rejections, extensionFindings);
        }
        const diameters = layerToolDiameters(plan, frm, planCutterDiameterMm(plan, frm));
        const specs = [
            ["liner", "extra_liner", "liner_width_cm", "liner_offset_cm"],
            ["back_groove", "extra_back_groove", "back_groove_width_cm", "back_groove_offset_cm"],
            ["recessed_handle_cutout", "extra_recessed_handle_cutout", "recessed_handle_width_cm", "recessed_handle_offset_cm"],
        ];
        const findings = [];
        (plan.sheets || []).forEach(sheet => {
            (sheet.pieces || []).forEach(raw => {
                const piece = pieceWithLinerSpec(frm, raw);
                if (String(piece.piece_type || "") === "Special") return;
                specs.forEach(([kind, enabled, widthField, offsetField]) => {
                    if (!num(piece[enabled]) || !(num(piece[widthField]) > 0)) return;
                    const widthMm = num(piece[widthField]) * 10;
                    const diameter = diameters[kind];
                    if (!(diameter > 0) || widthMm + 0.25 >= diameter) return;
                    if (kind === "back_groove" && Math.abs(num(piece[offsetField]) * 10) <= 0.25) return;
                    findings.push({
                        door_no: doorNoForPiece(piece),
                        kind,
                        width_mm: widthMm,
                        diameter_mm: diameter,
                        code: "liner_narrower_than_cutter",
                    });
                });
            });
        });
        return mergeAddonFindings(findings, extensionFindings);
    }

    function mountAddonCutterBanner(planRoot, findings) {
        if (!planRoot || typeof planRoot.querySelector !== "function") return false;
        const previous = planRoot.querySelector(".dco-addon-cutter-warning[data-addon-cutter-source='server']");
        if (previous) previous.remove();
        const rows = Array.isArray(findings) ? findings.filter(Boolean) : [];
        if (!rows.length) return true;
        planRoot.querySelectorAll(".dco-addon-cutter-warning").forEach(node => node.remove());
        const markup = renderAddonCutterBanner(rows, "server");
        const gallery = planRoot.querySelector(".dco-board-gallery") || planRoot.querySelector(".dco-sheet-card");
        if (gallery && typeof gallery.insertAdjacentHTML === "function") {
            gallery.insertAdjacentHTML("beforebegin", markup);
        } else if (typeof planRoot.insertAdjacentHTML === "function") {
            planRoot.insertAdjacentHTML("afterbegin", markup);
        }
        return Boolean(planRoot.querySelector(".dco-addon-cutter-warning[data-addon-cutter-source='server']"));
    }

    function render_unplaced_pieces_warning(plan) {
        const unplaced = plan && Array.isArray(plan.unplaced) ? plan.unplaced : [];
        if (!unplaced.length) return "";
        return `<div class="dco-unplaced-pieces-warning" dir="${escape_html(uiDirection())}" style="display:block;width:100%;box-sizing:border-box;border:1px solid #d9534f;background:#fff5f5;color:#a94442;padding:8px;border-radius:8px;margin:0 0 12px 0;"><b>${htmlText("Warning:")}</b> ${htmlText("{0} pieces were not placed on the boards. Review the measurements, the board size, or the rotation allowance.", [unplaced.length])}</div>`;
    }

    function render_plan_meta_strip(frm, plan) {
        const coverage = render_special_raw_coverage(frm, plan);
        const edgeLegend = render_edge_band_legend();
        const legend = render_extra_addon_legend({ omitTitle: true });
        const cards = [];
        if (edgeLegend) {
            cards.push(`
                <div class="dco-drawing-guide__card" data-guide="cut-lines">
                    <h3 class="dco-drawing-guide__title">${htmlText("Cut lines")}</h3>
                    <div class="dco-drawing-guide__body">${edgeLegend}</div>
                </div>
            `);
        }
        if (legend) {
            cards.push(`
                <div class="dco-drawing-guide__card" data-guide="door-addons">
                    <h3 class="dco-drawing-guide__title">${htmlText("Door add-ons")}</h3>
                    <div class="dco-drawing-guide__body">${legend}</div>
                </div>
            `);
        }
        // Coverage stays in the plan paint so Content UX can relocate the badge
        // into the workspace meta row without changing calculation ownership.
        const guideHtml = cards.length
            ? `<section class="dco-plan-meta-strip dco-drawing-guide" dir="${escape_html(uiDirection())}" aria-label="${escape_html(translate("Drawing guide"))}">${cards.join("")}</section>`
            : "";
        if (!coverage && !guideHtml) return "";
        return `${coverage || ""}${guideHtml}`;
    }

    function extraAddonMarkPlate(slot, kind, innerHtml) {
        const corner = slot === "top-start"
            ? "top:4%;left:4%;right:auto;"
            : "top:4%;right:4%;left:auto;";
        return `<div class="dco-extra-addon-mark" data-addon-kind="${escape_html(kind)}" data-addon-slot="${escape_html(slot)}" style="position:absolute;${corner}z-index:5;background:#fff;border:0.6px solid #c5ccd3;border-radius:2px;padding:1px;line-height:1.1;">${innerHtml}</div>`;
    }

    function render_piece_addon_marks(frm, piece) {
        const flags = extraAddonFlags(frm, piece);
        const marks = [];
        if (flags.fullDoorDouble) {
            marks.push(extraAddonMarkPlate(
                "top-start",
                "full_door_double",
                extraAddonTextMark(
                    "full_door_double",
                    extraAddonLegendLabel("extra_full_door_double")
                )
            ));
        }
        if (!marks.length) return "";
        return `<div class="dco-extra-addon-marks" aria-hidden="true" style="position:absolute;inset:0;z-index:5;pointer-events:none;">${marks.join("")}</div>`;
    }

    function overlayRegionCenterline(local, closed) {
        if (!closed || local.length < 4 || local.length % 2 !== 0) return local;
        const half = local.length / 2;
        const near = local.slice(0, half);
        const far = local.slice(half).slice().reverse();
        return near.map((point, index) => [
            (point[0] + far[index][0]) / 2,
            (point[1] + far[index][1]) / 2,
        ]);
    }

    function overlaySingleLine(local, closed) {
        return overlayRegionCenterline(local, closed);
    }

    function axisAlignedPolygon(local) {
        if (!local || local.length < 4) return false;
        return local.every((point, index) => {
            const next = local[(index + 1) % local.length];
            return Math.abs(point[0] - next[0]) <= 0.05 || Math.abs(point[1] - next[1]) <= 0.05;
        });
    }

    function overlayHandleRect(local) {
        const xs = local.map(point => point[0]);
        const ys = local.map(point => point[1]);
        const minX = Math.min(...xs);
        const maxX = Math.max(...xs);
        const minY = Math.min(...ys);
        const maxY = Math.max(...ys);
        return {
            x: minX,
            y: minY,
            w: Math.max(0, maxX - minX),
            h: Math.max(0, maxY - minY),
        };
    }

    function pieceWithLinerSpec(frm, piece) {
        // A plan snapshot is frozen manufacturing evidence. Do not let later
        // edits in the live order rewrite its machining path in Preview while
        // DXF continues to consume the persisted piece. Old snapshots without
        // add-on fields retain the order-row compatibility fallback below.
        if (piece && [
            "extra_liner",
            "extra_back_groove",
            "extra_recessed_handle_cutout",
        ].some(field => Object.prototype.hasOwnProperty.call(piece, field))) {
            return piece;
        }
        const row = extraOrderRowForPiece(frm, piece);
        if (!row) return piece;
        const engine = window.AlmdinaMachiningOverlay;
        const copy = engine && typeof engine.applySpecs === "function"
            ? engine.applySpecs(piece, row)
            : Object.assign({}, piece, {
            extra_liner: row.extra_liner,
            liner_reference_side: row.liner_reference_side,
            liner_offset_cm: row.liner_offset_cm,
            liner_width_cm: row.liner_width_cm,
            liner_start_cm: row.liner_start_cm,
            liner_length_cm: row.liner_length_cm,
            kerf_mm: num(frm && frm.doc && frm.doc.kerf_mm),
            piece_type: row.piece_type || piece.piece_type,
            clipped_corner_position: row.clipped_corner_position || piece.clipped_corner_position,
            clipped_corner_width_cm: row.clipped_corner_width_cm,
            clipped_corner_length_cm: row.clipped_corner_length_cm,
        });
        if (engine && typeof engine.applySpecs === "function") {
            copy.kerf_mm = num(frm && frm.doc && frm.doc.kerf_mm);
            copy.piece_type = row.piece_type || piece.piece_type;
            copy.clipped_corner_position = row.clipped_corner_position || piece.clipped_corner_position;
            copy.clipped_corner_width_cm = row.clipped_corner_width_cm;
            copy.clipped_corner_length_cm = row.clipped_corner_length_cm;
        }
        const liner = window.AlmdinaLinerGeometry;
        if (liner && typeof liner.contourNotchFromOrder === "function") {
            const notch = liner.contourNotchFromOrder(
                frm,
                row,
                renderedDeductEdgeThickness(frm)
            );
            copy.clipped_corner_width_cm = notch.cutWidthCm;
            copy.clipped_corner_length_cm = notch.cutLengthCm;
        }
        return copy;
    }

    function pieceWithDoubleSpec(frm, piece) {
        if (piece && ["extra_double", "extra_double_reference_sides"].some(field => (
            Object.prototype.hasOwnProperty.call(piece, field)
        ))) return piece;
        const row = extraOrderRowForPiece(frm, piece);
        if (!row) return piece;
        return Object.assign({}, piece, {
            extra_double: row.extra_double,
            extra_double_reference_sides: row.extra_double_reference_sides,
        });
    }

    function planCutterDiameterMm(plan, frm) {
        const millimetres = num(plan && plan.kerf_mm);
        if (millimetres > 0) return millimetres;
        const centimetres = num(plan && plan.kerf_cm);
        if (centimetres > 0) return centimetres * 10;
        return num(frm && frm.doc && frm.doc.kerf_mm);
    }

    function renderedDeductEdgeThickness(frm) {
        const liner = window.AlmdinaLinerGeometry;
        if (liner && typeof liner.resolvedDeductEdgeThickness === "function") {
            return liner.resolvedDeductEdgeThickness(frm);
        }
        const source = diameterSource(null, frm);
        if (!source || !Object.prototype.hasOwnProperty.call(source, "deduct_edge_thickness")) {
            return undefined;
        }
        return source.deduct_edge_thickness;
    }

    function diameterSource(plan, frm) {
        const owner = window.AlmdinaPlanWorkspaceState;
        const store = owner && typeof owner.storeFor === "function" ? owner.storeFor(frm) : null;
        const state = store && typeof store.snapshot === "function" ? store.snapshot() : null;
        if (state && state.editing && state.draft) return state.draft;
        const row = owner && typeof owner.displayedPlan === "function" ? owner.displayedPlan(frm) : null;
        if (row && row.settings) return row.settings;
        return plan || {};
    }

    function layerToolDiameters(plan, frm, cutterMm) {
        const source = diameterSource(plan, frm);
        const fields = {
            liner: "liner_tool_diameter_mm",
            recessed_handle_cutout: "handle_recess_tool_diameter_mm",
            back_groove: "rear_groove_tool_diameter_mm",
        };
        const map = {};
        Object.keys(fields).forEach(kind => {
            const explicit = num(source && source[fields[kind]]);
            map[kind] = explicit > 0 ? explicit : cutterMm;
        });
        return map;
    }

    function drawingOverlays(piece) {
        const overlays = Array.isArray(piece && piece.overlays) ? piece.overlays.slice() : [];
        const engine = window.AlmdinaMachiningOverlay;
        if (engine && typeof engine.visualOverlays === "function") {
            const visuals = engine.visualOverlays(piece);
            if (!visuals.length) return overlays;
            const kinds = new Set(visuals.map(item => item && item.kind));
            return overlays.filter(item => !(item && kinds.has(item.kind))).concat(visuals);
        }
        const liner = window.AlmdinaLinerGeometry;
        const drawCenter = liner && typeof liner.visualCenterline === "function"
            ? liner.visualCenterline
            : null;
        const visual = drawCenter ? drawCenter(piece) : null;
        if (!visual) return overlays;
        return overlays.filter(item => !(item && item.kind === "liner")).concat(visual);
    }

    const LINER_TOOLPATH_MESSAGES = Object.freeze({
        cutter_diameter_invalid: "Specify a tool diameter above zero for {0} toolpaths",
        liner_narrower_than_cutter: "The width of {0} is less than its tool diameter",
        rear_groove_oversize_unsafe: "The rear groove cutter would cut {0} outside the requested width",
        liner_extension_hits_piece: "The {0} extension overlaps another piece",
        liner_extension_unsafe: "Could not extend the {0} toolpath safely",
        strip_outside: "The {0} strip extends beyond the door",
        offset_invalid: "The {0} offset is invalid",
        width_invalid: "The {0} width is invalid",
        side_unavailable: "The {0} side is unavailable for this door",
        liner_start_invalid: "The {0} start position is invalid",
        liner_length_invalid: "The {0} length is invalid",
        liner_span_exceeds_edge: "The start and length exceed the side length",
        liner_flat_end_unmachinable: "The flat {0} end cannot be machined with this cutter",
        liner_span_on_corner: "The {0} start or end falls on a corner without one direction",
    });

    function samePlacedPiece(left, right) {
        const liner = window.AlmdinaLinerGeometry;
        if (liner && typeof liner.samePlacedPiece === "function") {
            return liner.samePlacedPiece(left, right);
        }
        if (!left || !right) return false;
        if (left === right) return true;
        if (left.id != null && right.id != null && String(left.id) !== "" && String(left.id) === String(right.id)) {
            return true;
        }
        return Boolean(left.label)
            && String(left.label) === String(right.label || "")
            && Number(left.x) === Number(right.x)
            && Number(left.y) === Number(right.y);
    }

    function overlayObstacles(sheet, piece) {
        const liner = window.AlmdinaLinerGeometry;
        if (liner && typeof liner.sheetObstaclesMm === "function") {
            return liner.sheetObstaclesMm(sheet, piece);
        }
        return (sheet.pieces || []).filter(other => !samePlacedPiece(other, piece)).map(other => {
            const geometry = liner && typeof liner.obstacleGeometryMm === "function"
                ? liner.obstacleGeometryMm(other)
                : null;
            const polygon = geometry && Array.isArray(geometry.outer)
                ? geometry.outer
                : (liner && typeof liner.obstaclePolygonMm === "function"
                    ? liner.obstaclePolygonMm(other)
                    : (liner && typeof liner.placedPolygonMm === "function" ? liner.placedPolygonMm(other) : []));
            if (polygon.length >= 3) return { polygon, holes: (geometry && geometry.holes) || [] };
            return {
                minX: num(other.x) * 10,
                minY: num(other.y) * 10,
                maxX: (num(other.x) + num(other.w)) * 10,
                maxY: (num(other.y) + num(other.h)) * 10,
            };
        });
    }

    function logLinerConflict(piece, path, details) {
        console.error("[liner-extension-conflict]", {
            host: {
                pieceId: piece && piece.id,
                label: String((piece && piece.label) || ""),
                positionCm: {
                    x: num(piece && piece.x),
                    y: num(piece && piece.y),
                    w: num(piece && piece.w),
                    h: num(piece && piece.h),
                },
            },
            neighbour: details && details.obstacle,
            linerPathMm: path.map(point => point.slice()),
            minimumDistanceMm: details && details.minimumDistanceMm,
            cutterRadiusMm: details && details.cutterRadiusMm,
            rejectionThresholdMm: details && details.rejectionThresholdMm,
            rejectCondition: details && details.rejectCondition,
            segmentIndex: details && details.segmentIndex,
        });
    }

    function overlayToolDiameter(frame, piece, kind) {
        const mapped = frame && frame.toolDiameters && frame.toolDiameters[kind];
        const parsed = num(mapped);
        if (parsed > 0) return parsed;
        return num(frame && frame.cutterMm) || num(piece && piece.kerf_mm);
    }

    function guardLinerToolpath(frm, piece, sheet, frame, overlays) {
        const liner = window.AlmdinaLinerGeometry;
        const cutterMm = num(frame && frame.cutterMm) || num(piece && piece.kerf_mm);
        const kept = overlays.filter(overlay => !(overlay && overlay.geometry && overlay.geometry.toolpath));
        const engine = window.AlmdinaMachiningOverlay;
        if (engine && typeof engine.syntheticOverlays === "function" && sheet && frame) {
            if (kept.some(item => item && item.error)) return kept;
            const board = {
                minX: -num(frame.insetX) * 10,
                minY: -num(frame.insetY) * 10,
                maxX: (num(frame.drawW) - num(frame.insetX)) * 10,
                maxY: (num(frame.drawH) - num(frame.insetY)) * 10,
            };
            const obstacles = overlayObstacles(sheet, piece);
            const tools = engine.syntheticOverlays(Object.assign({}, piece, {
                board,
                kerf_mm: cutterMm,
                tool_diameters: (frame && frame.toolDiameters) || null,
                machining_obstacles: obstacles,
            }));
            function diagnoseRejectedTool(kind) {
                if (!liner || typeof liner.extensionConflict !== "function") return;
                let bareTools = [];
                try {
                    bareTools = engine.syntheticOverlays(Object.assign({}, piece, {
                        board,
                        kerf_mm: cutterMm,
                        tool_diameters: (frame && frame.toolDiameters) || null,
                        machining_obstacles: null,
                    }));
                } catch (error) {
                    return;
                }
                const bare = bareTools.find(item => item && item.kind === kind && item.geometry && item.geometry.path);
                if (!bare) return;
                let conflictDetails = null;
                const conflict = liner.extensionConflict(
                    bare.geometry.path,
                    overlayToolDiameter(frame, piece, kind),
                    board,
                    obstacles,
                    details => { conflictDetails = details; }
                );
                if (conflict) logLinerConflict(piece, bare.geometry.path, conflictDetails);
            }
            const result = kept.slice();
            tools.forEach(tool => {
                if (!tool) return;
                if (tool.error) {
                    if (tool.error === "liner_extension_hits_piece") diagnoseRejectedTool(tool.kind);
                    result.push(tool);
                    return;
                }
                if (liner && typeof liner.extensionConflict === "function" && tool.geometry) {
                    let conflictDetails = null;
                    const conflict = liner.extensionConflict(
                        tool.geometry.path,
                        overlayToolDiameter(frame, piece, tool.kind),
                        board,
                        obstacles,
                        details => { conflictDetails = details; }
                    );
                    if (conflict) {
                        logLinerConflict(piece, tool.geometry.path, conflictDetails);
                        result.push({ kind: tool.kind, layer: tool.layer, synthetic: true, error: conflict });
                        return;
                    }
                }
                result.push(tool);
            });
            return result;
        }
        if (!liner || typeof liner.syntheticOverlay !== "function" || !sheet || !frame) return kept;
        if (kept.some(item => item && item.error)) return kept;
        const board = {
            minX: -num(frame.insetX) * 10,
            minY: -num(frame.insetY) * 10,
            maxX: (num(frame.drawW) - num(frame.insetX)) * 10,
            maxY: (num(frame.drawH) - num(frame.insetY)) * 10,
        };
        const obstacles = overlayObstacles(sheet, piece);
        const tool = liner.syntheticOverlay(Object.assign({}, piece, {
            board,
            machining_obstacles: obstacles,
        }));
        if (!tool) return kept;
        if (tool.error) {
            if (tool.error === "liner_extension_hits_piece" && typeof liner.extensionConflict === "function") {
                const bare = liner.syntheticOverlay(Object.assign({}, piece, {
                    board,
                    machining_obstacles: null,
                }));
                if (bare && bare.geometry && bare.geometry.path) {
                    let conflictDetails = null;
                    const conflict = liner.extensionConflict(
                        bare.geometry.path,
                        overlayToolDiameter(frame, piece, "liner"),
                        board,
                        obstacles,
                        details => { conflictDetails = details; }
                    );
                    if (conflict) logLinerConflict(piece, bare.geometry.path, conflictDetails);
                }
            }
            return kept.concat({ kind: "liner", layer: "Liner", synthetic: true, error: tool.error });
        }
        if (typeof liner.extensionConflict !== "function" || !tool.geometry) {
            return kept.concat(tool);
        }
        let conflictDetails = null;
        const conflict = liner.extensionConflict(
            tool.geometry.path,
            overlayToolDiameter(frame, piece, "liner"),
            board,
            obstacles,
            details => { conflictDetails = details; }
        );
        if (conflict) {
            logLinerConflict(piece, tool.geometry.path, conflictDetails);
            return kept.concat({ kind: "liner", layer: "Liner", synthetic: true, error: conflict });
        }
        return kept.concat(tool);
    }

    function dxfDisplayOverlays(piece) {
        const persisted = Array.isArray(piece && piece.overlays) ? piece.overlays : [];
        const liner = window.AlmdinaLinerGeometry;
        const visuals = liner && typeof liner.visualDisplayOverlays === "function"
            ? liner.visualDisplayOverlays(piece)
            : [];
        if (!visuals.length) return persisted;
        return persisted.filter(item => !(item && item.kind === "liner")).concat(visuals);
    }

    function render_piece_overlays(frm, piece, geometryModel, sheet, frame) {
        const spec = pieceWithLinerSpec(frm, piece);
        // DXF paths are imported physical evidence. A synthetic redraw from
        // order-side settings can reverse their orientation after a half-turn.
        const overlays = geometryModel && geometryModel.source === "dxf"
            ? dxfDisplayOverlays(piece)
            : rememberGuardedOverlays(
                frm,
                spec,
                sheet,
                frame,
                drawingOverlays(spec)
            );
        if (!overlays.length || !geometryModel) return "";
        const originX = num(geometryModel.placement.xCm) * 10;
        const originY = num(geometryModel.placement.yCm) * 10;
        const widthMm = num(geometryModel.placement.widthCm) * 10;
        const heightMm = num(geometryModel.placement.heightCm) * 10;
        if (!(widthMm > 0) || !(heightMm > 0)) return "";
        const paths = overlays.map((overlay, index) => {
            const kind = String((overlay && overlay.kind) || "").trim();
            const geometry = overlay && overlay.geometry;
            if (overlay && overlay.error && ADDON_CUTTER_BANNER_CODES.has(overlay.error)) return "";
            if (overlay && overlay.error) {
                const engine = window.AlmdinaMachiningOverlay;
                const addon = engine && typeof engine.addon === "function" ? engine.addon(kind) : null;
                const noun = translate(addon && addon.nounMessageId || "the liner");
                const message = translate(LINER_TOOLPATH_MESSAGES[overlay.error] || overlay.error, [noun]);
                return `<text data-liner-toolpath-error="${escape_html(overlay.error)}" x="50" y="50" text-anchor="middle" font-size="8" fill="#9a6207">${escape_html(message)}</text>`;
            }
            const points = geometry && Array.isArray(geometry.path)
                ? geometry.path
                : (geometry && Array.isArray(geometry.outer) ? geometry.outer : []);
            if (points.length < 2) return "";
            const local = points.map(point => [
                ((Number(point[0]) - originX) / widthMm) * 100,
                ((Number(point[1]) - originY) / heightMm) * 100,
            ]);
            const stroke = EXTRA_OVERLAY_STROKE_BY_KIND[kind] || "#5c4d2e";
            const layer = String((overlay && overlay.layer) || kind || "overlay");
            const attrs = `data-overlay-kind="${escape_html(kind)}" data-overlay-layer="${escape_html(layer)}" data-overlay-index="${index}" fill="none" stroke="${stroke}" vector-effect="non-scaling-stroke"`;
            const closed = Boolean(geometry && geometry.closed) && local.length >= 3;
            const isToolpath = Boolean(geometry && geometry.toolpath);
            if (isToolpath) return "";
            if (kind === "recessed_handle_cutout") {
                const handleAttrs = `data-overlay-kind="${escape_html(kind)}" data-overlay-layer="${escape_html(layer)}" data-overlay-index="${index}" fill="rgba(196,92,18,0.16)" stroke="${stroke}" vector-effect="non-scaling-stroke"`;
                if (axisAlignedPolygon(local)) {
                    const box = overlayHandleRect(local);
                    return `<rect class="dco-extra-overlay-path dco-extra-overlay-handle" ${handleAttrs} x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" stroke-width="0.65" stroke-linejoin="miter"/>`;
                }
                const outline = local
                    .map((point, pointIndex) => `${pointIndex ? "L" : "M"}${point[0]} ${point[1]}`)
                    .join(" ") + (closed ? " Z" : "");
                return `<path class="dco-extra-overlay-path dco-extra-overlay-handle" ${handleAttrs} d="${outline}" stroke-width="0.65" stroke-linejoin="miter"/>`;
            }
            const machiningKind = kind === "liner" || kind === "back_groove";
            const strokePoints = machiningKind ? overlaySingleLine(local, closed) : local;
            const d = strokePoints
                .map((point, pointIndex) => `${pointIndex ? "L" : "M"}${point[0]} ${point[1]}`)
                .join(" ") + (machiningKind ? "" : (closed ? " Z" : ""));
            const dash = machiningKind ? ` stroke-dasharray="3 2.2" stroke-linecap="round"` : "";
            return `<path class="dco-extra-overlay-path" ${attrs} d="${d}" stroke-width="0.7"${dash} stroke-linejoin="round"/>`;
        }).filter(Boolean).join("");
        if (!paths) return "";
        return `<svg class="dco-extra-overlay" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" style="position:absolute;inset:0;width:100%;height:100%;z-index:2;overflow:visible;pointer-events:none">${paths}</svg>`;
    }

    function storedLinerFace(piece) {
        if (!piece || !num(piece.extra_liner)) return null;
        const raw = piece.liner_specs_json;
        if (!raw || !String(raw).trim()) return null;
        try {
            const data = JSON.parse(raw);
            const face = String(data && data.face || "").trim().toLowerCase();
            return face === "front" || face === "back" ? face : null;
        } catch (error) {
            return null;
        }
    }

    function doorLinerFace(piece) {
        const liner = window.AlmdinaLinerGeometry;
        if (liner && typeof liner.doorLinerFace === "function") return liner.doorLinerFace(piece);
        return storedLinerFace(piece);
    }

    function backLinerNote(piece) {
        if (doorLinerFace(piece) !== "back") return "";
        const minCm = Math.min(num(piece && piece.w), num(piece && piece.h));
        const compact = minCm > 0 && minCm < 18;
        const fontSize = compact ? "7px" : "9px";
        const padding = compact ? "0 3px" : "1px 6px";
        const label = translate("Liner on the back");
        const badge = [
            "display:inline-block",
            "width:auto",
            "max-width:100%",
            `padding:${padding}`,
            "border:1px solid #1e3a8a",
            "border-radius:999px",
            "background:#1d4ed8",
            "color:#fff",
            "font-weight:700",
            "line-height:1.15",
            `font-size:${fontSize}`,
            "white-space:nowrap",
            "overflow:hidden",
            "text-overflow:ellipsis",
            "box-sizing:border-box",
            "vertical-align:top",
        ].join(";");
        return `<span class="dco-piece-back-liner-line" style="display:block;width:auto;max-width:100%;margin-top:3px;text-align:center;line-height:1;"><span class="dco-piece-back-liner${compact ? " is-compact" : ""}" data-liner-face="back" title="${escape_html(label)}" style="${badge}">${escape_html(label)}</span></span>`;
    }

    function render_piece_label(piece, geometryModel) {
        const exact_special = piece.piece_type === "Special"
            && geometryModel
            && geometryModel.exact;
        const special = piece.piece_type === "Special"
            ? `<span class="dco-piece-kind-badge" style="display:inline-block;margin-bottom:2px;padding:2px 6px;border-radius:999px;background:#7a4c13;color:#fff;font-size:9px;font-weight:900">${exact_special ? htmlText("Special door · geometric path") : htmlText("Special door · CNC raw")}</span><br>`
            : "";
        const invalidGeometry = geometryModel && geometryModel.invalid
            ? `<span class="dco-geometry-error-badge" style="display:inline-block;margin-bottom:2px;padding:2px 6px;border-radius:999px;background:#a61b1b;color:#fff;font-size:9px;font-weight:900">${htmlText("Could not display the geometric path")}</span><br>`
            : "";
        const clippedGeometry = window.AlmdinaClippedCornerGeometry;
        const clipped = Boolean(clippedGeometry && clippedGeometry.isCornerCut(piece));
        const clippedLabel = clipped
            ? `<span class="dco-piece-kind-badge" style="display:inline-block;margin-bottom:2px;padding:2px 6px;border-radius:999px;background:#8a5700;color:#fff;font-size:9px;font-weight:900">${clippedGeometry.typeIcon(piece)} ${clippedGeometry.typeLabel(piece)}</span><br>`
            : "";
        const piece_number = print_piece_number(piece.label);
        const labelStyle = geometryModel && geometryModel.vector
            ? `position:absolute;left:${geometryModel.labelPoint.xPercent}%;top:${geometryModel.labelPoint.yPercent}%;transform:translate(-50%,-50%);max-width:84%;`
            : "position:relative;max-width:100%;";
        return `
            <div class="dco-piece-label" style="${labelStyle}z-index:4;direction:ltr;text-align:center;">
                ${invalidGeometry}${special}${clippedLabel}
                <span class="dco-piece-size">${round(piece.original_w, 1)}*${round(piece.original_h, 1)}</span>
                <span class="dco-piece-size-mm" style="display:none">${round(num(piece.original_w) * 10, 0)} × ${round(num(piece.original_h) * 10, 0)}</span>
                <span class="dco-piece-number" style="display:none">${escape_html(piece_number)}</span>
                ${backLinerNote(piece)}
            </div>
        `;
    }

    function render_special_raw_coverage(frm, plan) {
        const requested_from_rows = (frm.doc.pieces || []).reduce((total, row) => {
            if ((row.piece_type || "Regular") !== "Special") return total;
            return total + Math.max(0, Math.floor(num(row.qty)));
        }, 0);
        const placed_from_plan = (plan.sheets || []).reduce((total, sheet) => {
            return total + (sheet.pieces || []).filter(piece => piece.piece_type === "Special").length;
        }, 0);
        const snapshot = plan.special_shape_raw_summary || {};
        const requested = Number.isFinite(Number(snapshot.requested))
            ? Number(snapshot.requested)
            : requested_from_rows;
        const placed = Number.isFinite(Number(snapshot.placed))
            ? Number(snapshot.placed)
            : placed_from_plan;
        if (!requested) return "";

        const complete = Boolean(snapshot.complete ?? (placed === requested));
        // Completion stays a calculation fact. Only the incomplete warning is painted.
        if (complete) return "";

        const counts = `<b>${escape_html(translate("{0} of {1}", [placed, requested]))}</b>`;
        const message = `${htmlText("Warning: only")} ${counts} ${htmlText("special doors were placed in the cutting plan. Review the measurements and the unplaced pieces.")}`;

        return `
            <div class="dco-special-raw-coverage is-incomplete" dir="${escape_html(uiDirection())}" role="status">
                <span class="dco-special-raw-coverage__mark" aria-hidden="true">✦</span>
                <span class="dco-special-raw-coverage__text">${message}</span>
            </div>
        `;
    }

    function render_piece_groups_summary(frm) {
        const rows = (frm.doc.pieces || []).filter(row => {
            return num(row.width_cm) || num(row.length_cm) || num(row.qty);
        });

        if (!rows.length) return "";

        let html = `
            <div class="dco-piece-groups" style="border:1px solid #ddd;border-radius:8px;padding:8px;margin:8px 0 12px 0;font-size:12px;line-height:1.8;background:#fafafa;">
                <b>${htmlText("Door list:")}</b><br>
        `;

        rows.forEach((row, index) => {
            const cornerGeometry = window.AlmdinaClippedCornerGeometry;
            const typeLabel = row.piece_type === "Special"
                ? ` · ${htmlText("Special (CNC)")}`
                : (cornerGeometry && cornerGeometry.isCornerCut(row)
                    ? ` · ${cornerGeometry.typeIcon(row)} ${escape_html(cornerGeometry.typeLabel(row))}`
                    : "");
            html += `
                <span style="display:inline-block;margin-inline-start:16px;white-space:nowrap;direction:ltr;">
                    ${index + 1}- ${round(row.width_cm, 1)}*${round(row.length_cm, 1)} ${htmlText("Qty {0}", [physicalCutQuantity(row)])}${typeLabel}
                </span>
            `;
        });

        html += "</div>";
        return html;
    }

    function format_order_date(frm) {
        const raw = frm && frm.doc && frm.doc.order_date;
        if (!raw) return "—";
        if (window.frappe && frappe.datetime && typeof frappe.datetime.str_to_user === "function") {
            return frappe.datetime.str_to_user(raw);
        }
        return String(raw);
    }

    function render_plan_header_cards(frm) {
        const cards = [
            { label: translate("Order number"), value: frm.doc.name || "—" },
            { label: translate("Customer name"), value: frm.doc.customer || "—" },
            { label: translate("Order date"), value: format_order_date(frm) },
            { label: translate("Board type"), value: frm.doc.board_description || "—" },
            { label: translate("Edge color"), value: frm.doc.edge_color || "—" },
        ];

        return `
            <div class="dco-plan-header-cards" style="display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;margin:8px 0 12px 0;">
                ${cards.map(card => `
                    <div class="dco-plan-header-card" style="border:1px solid #ddd;border-radius:8px;padding:8px;background:#f8fafc;min-width:0;">
                        <b style="display:block;font-size:10px;color:#555;margin-bottom:4px;">${escape_html(card.label)}</b>
                        <span style="display:block;font-size:12px;font-weight:700;line-height:1.35;word-break:break-word;">${escape_html(card.value)}</span>
                    </div>
                `).join("")}
            </div>
        `;
    }

    function hasOwn(source, key) {
        return Boolean(source) && Object.prototype.hasOwnProperty.call(source, key);
    }

    function resolvedTrimCm(plan, sheet, axis) {
        // Usable-frame coordinates. Physical inset is this trim. An explicit
        // sheet value, including 0, wins. The shared display module owns the rule.
        return edgeDisplay().resolvedTrimCm(plan, sheet, axis);
    }

    function physicalMarginsMm(plan, sheet) {
        return edgeDisplay().physicalMarginsMm(plan, sheet);
    }

    function originalEdges(plan, sheet) {
        return edgeDisplay().originalEdges(plan, sheet);
    }

    function sheetBoardFrame(plan, sheet, frm) {
        const fullW = num(sheet && sheet.full_width_cm) || num(plan.full_board_width_cm);
        const fullH = num(sheet && sheet.full_length_cm) || num(plan.full_board_length_cm);
        const usableW = num(sheet && sheet.usable_width_cm) || num(sheet && sheet.w) || num(plan.usable_board_width_cm) || fullW;
        const usableH = num(sheet && sheet.usable_length_cm) || num(sheet && sheet.h) || num(plan.usable_board_length_cm) || fullH;
        const drawW = fullW > 0 ? fullW : usableW;
        const drawH = fullH > 0 ? fullH : usableH;
        let insetX = resolvedTrimCm(plan, sheet, "x");
        let insetY = resolvedTrimCm(plan, sheet, "y");
        insetX = Math.max(0, Math.min(insetX, drawW / 2));
        insetY = Math.max(0, Math.min(insetY, drawH / 2));
        const innerW = usableW > 0 ? Math.min(usableW, Math.max(0, drawW - (insetX * 2))) : Math.max(0, drawW - (insetX * 2));
        const innerH = usableH > 0 ? Math.min(usableH, Math.max(0, drawH - (insetY * 2))) : Math.max(0, drawH - (insetY * 2));
        return {
            drawW,
            drawH,
            usableW: innerW > 0 ? innerW : usableW,
            usableH: innerH > 0 ? innerH : usableH,
            insetX,
            insetY,
            innerW: innerW > 0 ? innerW : usableW,
            innerH: innerH > 0 ? innerH : usableH,
            cutterMm: planCutterDiameterMm(plan, frm),
            toolDiameters: layerToolDiameters(plan, frm, planCutterDiameterMm(plan, frm)),
        };
    }

    function build_cutting_plan_html(frm, plan, options) {
        if (!plan || !plan.sheets || !plan.sheets.length) return "";
        addonGuardCache = new Map();
        try {
        return buildCuttingPlanMarkup(frm, plan, options);
        } finally {
            addonGuardCache = null;
        }
    }

    function planPieceColoring(frm, plan, options) {
        // Coloring is opt-in. Print and any caller that omits the flag keep
        // the existing type fills. Operational previews request the same flag.
        if (!options || options.pieceColoring !== true) return null;
        const api = window.AlmdinaPlanPieceColoring;
        if (!api || typeof api.contextFor !== "function") return null;
        try {
            return api.contextFor(frm, plan);
        } catch (error) {
            return null;
        }
    }

    function buildCuttingPlanMarkup(frm, plan, options) {
        const pieceColoring = planPieceColoring(frm, plan, options);

        const board_w_cm = num(plan.usable_board_width_cm);
        const board_h_cm = num(plan.usable_board_length_cm);
        const full_board_w_cm = num(plan.full_board_width_cm);
        const full_board_h_cm = num(plan.full_board_length_cm);
        const board_area_m2 = (board_w_cm * board_h_cm) / 10000;
        const fullBoardSheets = (plan.sheets || []).filter(
            sheet => String(sheet.resource_kind || "FULL_BOARD").toUpperCase() === "FULL_BOARD"
        );
        const used_area_m2 = round(plan.used_area_m2, 3);
        const total_board_area_m2 = round(plan.total_board_area_m2, 3);
        const waste_area_m2 = round(plan.waste_area_m2, 3);
        const waste_percent = total_board_area_m2 ? round((waste_area_m2 / total_board_area_m2) * 100, 2) : 0;

        const board_width_px = 560;

        let html = `
            <div class="dco-cutting-plan" dir="${escape_html(uiDirection())}" data-almdina-order="${escape_html(frm.doc.name || "")}" style="font-family:var(--alm-font-family-ui);color:#111;background:#fff;">
                <h2 style="margin:0 0 8px 0;font-size:18px;">${htmlText("Cutting plan")}</h2>
                ${render_plan_header_cards(frm)}

                <div class="dco-summary-grid" style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:8px 0 12px 0;">
                    <div class="dco-summary-card" style="border:1px solid #ddd;border-radius:8px;padding:8px;background:#f8fafc;"><b>${htmlText("Board count")}</b><span style="direction:ltr;">${fullBoardSheets.length}</span></div>
                    <div class="dco-summary-card" style="border:1px solid #ddd;border-radius:8px;padding:8px;background:#f8fafc;"><b>${htmlText("Cut area")}</b><span style="direction:ltr;">${htmlText("{0} m²", [used_area_m2])}</span></div>
                    <div class="dco-summary-card" style="border:1px solid #ddd;border-radius:8px;padding:8px;background:#f8fafc;"><b>${htmlText("Waste area")}</b><span style="direction:ltr;">${htmlText("{0} m²", [waste_area_m2])}</span></div>
                    <div class="dco-summary-card" style="border:1px solid #ddd;border-radius:8px;padding:8px;background:#f8fafc;"><b>${htmlText("Waste percent")}</b><span style="direction:ltr;">${waste_percent}%</span></div>
                </div>

                ${render_piece_groups_summary(frm)}
                ${render_plan_meta_strip(frm, plan)}

                <div class="dco-plan-method-line" style="font-size:12px;margin-bottom:8px;"><b>${htmlText("Layout method:")}</b> ${escape_html(knownStrategyText(plan.method_key, plan.method_label || frm.doc.packing_method || ""))}</div>
                ${renderAddonCutterBanner(collectAddonCutterFindings(frm, plan))}
                ${render_unplaced_pieces_warning(plan)}
        `;

        plan.sheets.forEach(sheet => {
            const isOffcut = String(sheet.resource_kind || "FULL_BOARD").toUpperCase() === "OFFCUT";
            const sheetTitle = isOffcut ? translate("Offcut") : translate("Board {0}", [sheet.sheet_no]);
            const sheet_used_area_m2 = round((sheet.pieces || []).reduce((sum, p) => sum + num(p.area_m2), 0), 3);
            const sheet_waste_area_m2 = round(Math.max(0, board_area_m2 - sheet_used_area_m2), 3);
            const sheet_waste_percent = board_area_m2 ? round((sheet_waste_area_m2 / board_area_m2) * 100, 2) : 0;
            const frame = sheetBoardFrame(plan, sheet, frm);
            const board_height_px = Math.max(260, Math.round(board_width_px * (frame.drawH / frame.drawW)));
            const planScalePxPerCm = board_width_px / Math.max(frame.drawW, 0.001);
            const usableLeft = frame.drawW ? (frame.insetX / frame.drawW) * 100 : 0;
            const usableTop = frame.drawH ? (frame.insetY / frame.drawH) * 100 : 0;
            const usableWidth = frame.drawW ? (frame.innerW / frame.drawW) * 100 : 100;
            const usableHeight = frame.drawH ? (frame.innerH / frame.drawH) * 100 : 100;
            const caption_width_cm = frame.drawW || full_board_w_cm || board_w_cm;
            const caption_length_cm = frame.drawH || full_board_h_cm || board_h_cm;
            const board_caption = caption_width_cm && caption_length_cm
                ? `${round(caption_length_cm * 10, 0)} × ${round(caption_width_cm * 10, 0)}`
                : "";

            html += `
                <div class="dco-sheet-card" data-sheet-no="${escape_html(sheet.sheet_no)}" data-resource-kind="${isOffcut ? "OFFCUT" : "FULL_BOARD"}" style="border:1px solid #bbb;border-radius:10px;padding:10px;margin:14px 0;background:#fff;page-break-inside:avoid;break-inside:avoid;">
                    <div class="dco-sheet-title" style="display:flex;justify-content:space-between;gap:10px;margin-bottom:8px;font-size:13px;font-weight:bold;">
                        <div>${escape_html(sheetTitle)}</div>
                        <div>
                            <span class="dco-sheet-stats-read" style="direction:ltr;">${htmlText("Pieces: {0} | waste: {1} m² ({2}%)", [(sheet.pieces || []).length, sheet_waste_area_m2, sheet_waste_percent])}</span>
                            <span class="dco-sheet-stats-edit" style="display:none;direction:ltr;">${htmlText("Cuts: {0} | waste: {1} m² ({2}%)", [(sheet.pieces || []).length, sheet_waste_area_m2, sheet_waste_percent])}</span>
                        </div>
                    </div>
                    <div class="dco-sheet-board" data-trim-width-cm="${frame.insetX}" data-trim-length-cm="${frame.insetY}" style="position:relative;direction:ltr;width:${board_width_px}px;height:${board_height_px}px;max-width:100%;border:2px solid #111;background:#fff;overflow:hidden;margin:0 auto 8px auto;">
                        <div class="dco-board-waste-hatch" aria-hidden="true" style="position:absolute;inset:0;z-index:0;pointer-events:none;background-image:repeating-linear-gradient(45deg,rgba(71,85,105,.18) 0 1px,transparent 1px 8px);"></div>
                        ${board_caption ? `<div class="dco-board-size-caption" aria-hidden="true" style="display:none">${escape_html(board_caption)}</div>` : ""}
                        <div class="dco-usable-sheet" style="position:absolute;z-index:1;left:${usableLeft}%;top:${usableTop}%;width:${usableWidth}%;height:${usableHeight}%;box-sizing:border-box;overflow:visible;">
            `;

            const sheetPieces = sheet.pieces || [];
            const piecesById = new Map();
            sheetPieces.forEach(piece => {
                if (piece && piece.id != null && piece.id !== "") {
                    piecesById.set(Number(piece.id), piece);
                }
            });
            sheetPieces.forEach(piece => {
                const geometry = window.AlmdinaCuttingPlanPieceGeometry;
                if (!geometry || typeof geometry.resolve !== "function") {
                    throw new Error("Canonical cutting-plan piece geometry is unavailable");
                }
                const manufacturingPiece = pieceWithEdgeTypeSpec(
                    frm,
                    pieceWithDoubleSpec(frm, pieceWithLinerSpec(frm, piece)),
                );
                const geometryModel = geometry.resolve(manufacturingPiece);
                const placement = geometryModel.placement;
                const left = (num(placement.xCm) / frame.usableW) * 100;
                const top = (num(placement.yCm) / frame.usableH) * 100;
                const width = (num(placement.widthCm) / frame.usableW) * 100;
                const height = (num(placement.heightCm) / frame.usableH) * 100;
                const clippedGeometry = window.AlmdinaClippedCornerGeometry;
                const clipped = Boolean(clippedGeometry && clippedGeometry.isCornerCut(piece));
                const exactSpecial = piece.piece_type === "Special"
                    && geometryModel.exact;
                const shaped = geometryModel.vector;
                let measurePaint = null;
                if (pieceColoring && typeof pieceColoring.paint === "function") {
                    try {
                        measurePaint = pieceColoring.paint(piece, geometryModel);
                    } catch (error) {
                        measurePaint = null;
                    }
                }
                const measureStyle = measurePaint
                    ? `--dco-piece-measure-fill:${measurePaint.light};--dco-piece-measure-fill-dark:${measurePaint.dark};`
                    : "";
                const special_piece_style = piece.piece_type === "Special"
                    ? "border:2px solid #7a4c13;background:linear-gradient(135deg,var(--dco-door-fill-special, #fff2cf),var(--dco-door-fill-special-end, #ffe2a3));box-shadow:inset 0 0 0 2px rgba(255,255,255,.45);"
                    : "border:1px solid #111;background:var(--dco-door-fill-regular, #e4f5ff);";
                const measuredRectStyle = measurePaint && !shaped
                    ? (piece.piece_type === "Special"
                        ? `border:2px solid #7a4c13;background:${measurePaint.light};box-shadow:inset 0 0 0 2px rgba(255,255,255,.45);${measureStyle}`
                        : `border:1px solid #111;background:${measurePaint.light};${measureStyle}`)
                    : "";
                const nestDepth = glassNestPaintDepth(piece, piecesById);
                const shapeFill = measurePaint
                    ? measurePaint.light
                    : (exactSpecial ? "var(--dco-door-fill-exact, #ffe5ad)" : "var(--dco-door-fill-shaped, #fff0c7)");
                const shapeOutline = shaped
                    ? `<svg class="dco-shaped-piece-outline" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" style="position:absolute;inset:0;width:100%;height:100%;z-index:1;overflow:visible"><path d="${geometryModel.geometry.pathData}" fill="${shapeFill}" fill-rule="evenodd" clip-rule="evenodd" stroke="${exactSpecial ? "#7a4c13" : "#8a5700"}" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>`
                    : "";
                const pieceStyle = shaped
                    ? `border:0;background:transparent;box-shadow:none;${measureStyle}${geometryModel.reservesBlank ? "outline:1px dashed #98a2b3;outline-offset:-1px;" : ""}`
                    : (measuredRectStyle || special_piece_style);
                const clipId = `dco-clip-${sheet.sheet_no || 0}-${piece.id || piece.label || 0}-${geometryModel.geometryIdentity}`
                    .replace(/[^a-zA-Z0-9_-]/g, "-");
                const edgeLines = render_piece_edge_lines(manufacturingPiece, geometryModel, clipId, frm);
                const doubleEdgeLines = render_piece_double_edge_lines(
                    manufacturingPiece,
                    geometryModel,
                    clipId,
                    { scalePxPerCm: planScalePxPerCm },
                );
                const hostAttr = piece.glass_host_piece_id != null && piece.glass_host_piece_id !== ""
                    ? ` data-glass-host="${escape_html(piece.glass_host_piece_id)}"`
                    : "";

                html += `
                    <div class="dco-piece ${piece.piece_type === "Special" ? "dco-special-raw-piece" : ""} ${exactSpecial ? "dco-special-exact-piece" : ""} ${clipped ? "dco-clipped-corner-piece" : ""} ${shaped ? "dco-vector-piece" : ""} ${measurePaint ? "dco-piece--measured" : ""}" data-piece-type="${escape_html(piece.piece_type || "Regular")}" data-geometry-source="${escape_html(geometryModel.source)}" data-geometry-id="${escape_html(geometryModel.geometryIdentity)}" data-nest-depth="${nestDepth}"${hostAttr}${measurePaint ? ` data-measure-key="${escape_html(measurePaint.key)}"` : ""} style="position:absolute;left:${left}%;top:${top}%;width:${width}%;height:${height}%;z-index:${2 + nestDepth};${pieceStyle}color:#111;overflow:visible;padding:2px;font-size:10px;line-height:1.2;text-align:center;box-sizing:border-box;display:flex;align-items:center;justify-content:center;">
                        ${shapeOutline}
                        ${render_piece_overlays(frm, manufacturingPiece, geometryModel, sheet, frame)}
                        ${edgeLines}
                        ${doubleEdgeLines}
                        ${render_piece_addon_marks(frm, manufacturingPiece)}
                        ${render_piece_label(manufacturingPiece, geometryModel)}
                    </div>
                `;
            });

            html += "</div></div></div>";
        });

        html += "</div>";
        return html;
    }

    // =====================================================
    // Print cutting plan — dynamic A4 landscape, max 10 boards per page
    // =====================================================

    const MAX_SHEETS_PER_PAGE = 10;

    function planRootFromVisibleDom(frm) {
        const field = frm.fields_dict && frm.fields_dict.cutting_plan_html;
        const root = field && field.$wrapper && field.$wrapper.get(0);
        if (!root) return null;
        const planRoot = root.querySelector(".dco-cutting-plan");
        return planRoot ? planRoot.cloneNode(true) : null;
    }

    function printColoringEnabled(options) {
        return Boolean(options && options.pieceColoring === true);
    }

    function planRootFromPlan(frm, plan, options) {
        if (!plan || !plan.sheets || !plan.sheets.length) return null;
        const holder = document.createElement("div");
        const markup = build_cutting_plan_html(frm, plan, printColoringEnabled(options)
            ? { pieceColoring: true }
            : undefined);
        const presentation = window.AlmdinaPlanSourcePresentation;
        // Decorate only the verified, frozen plan. OFFCUT assignment labels
        // used to come from a visible DOM clone, which is not a print source.
        holder.innerHTML = presentation?.decorateHtml
            ? presentation.decorateHtml(markup, plan) : markup;
        return holder.querySelector(".dco-cutting-plan");
    }

    function printRowSizes(count) {
        if (count <= 0) return [];
        if (count <= 6) return [count];
        if (count === 7) return [4, 3];
        if (count === 8) return [4, 4];
        if (count === 9) return [5, 4];
        return [5, Math.max(0, count - 5)].filter(Boolean);
    }

    function printGridColumns(count) {
        const rows = printRowSizes(count);
        return rows.length ? Math.max(...rows) : 1;
    }

    function requestedPieceCount(frm) {
        return (frm.doc.pieces || []).reduce(
            (total, row) => total + physicalCutQuantity(row),
            0
        );
    }

    function printBoardSize(frm, plan) {
        const width = num(plan && plan.full_board_width_cm) || num(frm.doc.board_width_cm);
        const length = num(plan && plan.full_board_length_cm) || num(frm.doc.board_length_cm);
        if (!width || !length) return "—";
        return translate("{0} × {1} cm", [round(width, 1), round(length, 1)]);
    }

    function printThemeApi() {
        return window.AlmdinaOrderDocumentPrintTheme || null;
    }

    function printHeaderHtml(identity, title, meta, reference) {
        const theme = printThemeApi();
        if (!theme || typeof theme.headerHtml !== "function") {
            throw new Error("Unified factory print header is unavailable");
        }
        return theme.headerHtml(identity, { title, meta, reference });
    }

    function printHeaderCss() {
        const theme = printThemeApi();
        if (!theme || typeof theme.headerCss !== "function") {
            throw new Error("Unified factory print header styles are unavailable");
        }
        return theme.fontCss() + theme.headerCss() + theme.footerCss();
    }

    function printOrderMetaHtml(frm, plan, totalSheets, source) {
        // Lifecycle metadata stays in the verified source; order reference belongs in the header.
        void source;
        const items = [
            [translate("Customer name"), frm.doc.customer || "—"],
            [translate("Board color"), frm.doc.board_description || "—"],
            [translate("Board size"), printBoardSize(frm, plan)],
            [translate("Board count"), totalSheets],
            [translate("Piece count"), requestedPieceCount(frm)],
        ];
        return `<div class="dco-print-order-meta">${items.map(([label, value]) => `
            <div><b>${escape_html(label)}:</b> <span>${escape_html(value)}</span></div>
        `).join("")}</div>`;
    }

    function stripPrintOnlyBoardChrome(card) {
        // OFFCUT source/execution labels remain in the in-app preview; print
        // drops them entirely so they cannot occupy space or leak into PDF text.
        card.querySelectorAll(".dco-offcut-business-context").forEach(node => {
            if (typeof node.remove === "function") {
                node.remove();
                return;
            }
            if (node.parentNode && typeof node.parentNode.removeChild === "function") {
                node.parentNode.removeChild(node);
            }
        });
        return card;
    }

    function printCardHtml(card) {
        return String(card.outerHTML || "").replace(
            /<div class="dco-offcut-business-context\b[^>]*>[\s\S]*?<\/div>/g,
            ""
        );
    }

    function boardAspectFromCards(cards, frm, plan) {
        const firstBoard = cards[0] && cards[0].querySelector(".dco-sheet-board");
        const renderedW = parseFloat(firstBoard && firstBoard.style.width);
        const renderedH = parseFloat(firstBoard && firstBoard.style.height);
        if (renderedW > 0 && renderedH > 0) return renderedH / renderedW;

        const width = num(plan && plan.full_board_width_cm)
            || num(plan && plan.usable_board_width_cm)
            || num(frm.doc.board_width_cm);
        const length = num(plan && plan.full_board_length_cm)
            || num(plan && plan.usable_board_length_cm)
            || num(frm.doc.board_length_cm);
        return width > 0 && length > 0 ? length / width : 2;
    }

    function sizeBoardsForPage(cards, frm, plan) {
        const count = cards.length;
        const rowSizes = printRowSizes(count);
        const cols = printGridColumns(count);
        const rows = rowSizes.length;
        const aspect = Math.max(0.15, boardAspectFromCards(cards, frm, plan));
        const pageGridWidthMm = 281;
        const pageGridHeightMm = 148;
        const columnGapMm = 2.2;
        const rowGapMm = 2.2;
        const titleHeightMm = 4.2;
        const cardHorizontalSpaceMm = 1;

        const widthLimit = (
            pageGridWidthMm
            - (cols - 1) * columnGapMm
            - cols * cardHorizontalSpaceMm
        ) / cols;
        const heightPerRow = (
            pageGridHeightMm
            - (rows - 1) * rowGapMm
        ) / Math.max(rows, 1);
        const heightLimit = Math.max(12, heightPerRow - titleHeightMm);
        const boardWmm = Math.max(8, Math.min(widthLimit, heightLimit / aspect));
        const boardHmm = boardWmm * aspect;
        const cardWmm = boardWmm + cardHorizontalSpaceMm;

        let boardIndex = 0;
        cards.forEach(card => {
            stripPrintOnlyBoardChrome(card);
            const board = card.querySelector(".dco-sheet-board");
            const title = card.querySelector(".dco-sheet-title");
            const isOffcut = card.dataset.resourceKind === "OFFCUT";
            if (!isOffcut) boardIndex += 1;
            if (title) title.innerHTML = `<div class="dco-print-sheet-number">${isOffcut ? htmlText("Offcut") : htmlText("Board {0}", [boardIndex])}</div>`;
            if (board) {
                board.style.width = `${boardWmm}mm`;
                board.style.height = `${boardHmm}mm`;
                board.style.maxWidth = "100%";
                board.style.margin = "0 auto";
            }
            card.style.setProperty("--print-card-width", `${cardWmm}mm`);
            card.style.margin = "0";
            card.style.padding = ".4mm";
        });
        return { cols, rows, rowSizes };
    }

    function pageChunks(cards) {
        const chunks = [];
        for (let index = 0; index < cards.length; index += MAX_SHEETS_PER_PAGE) {
            chunks.push(cards.slice(index, index + MAX_SHEETS_PER_PAGE));
        }
        return chunks;
    }

    function buildPrintPages(frm, planRoot, plan, identity, source) {
        const sourceCards = [...planRoot.querySelectorAll(".dco-sheet-card")]
            .map(card => card.cloneNode(true));
        const totalSheets = sourceCards.filter(
            card => card.dataset.resourceKind !== "OFFCUT"
        ).length;
        const chunks = pageChunks(sourceCards);
        let globalBoardIndex = 0;

        return chunks.map((cards, pageIndex) => {
            const layout = sizeBoardsForPage(cards, frm, plan);
            let cardOffset = 0;
            const gridRows = layout.rowSizes.map(rowSize => {
                const rowCards = cards.slice(cardOffset, cardOffset + rowSize);
                cardOffset += rowSize;
                const rowHtml = rowCards.map(card => {
                    stripPrintOnlyBoardChrome(card);
                    const title = card.querySelector(".dco-sheet-title");
                    const isOffcut = card.dataset.resourceKind === "OFFCUT";
                    if (!isOffcut) globalBoardIndex += 1;
                    if (title) title.innerHTML = `<div class="dco-print-sheet-number">${isOffcut ? htmlText("Offcut") : htmlText("Board {0}", [globalBoardIndex])}</div>`;
                    return printCardHtml(card);
                }).join("");
                return `<div class="dco-print-sheets-row">${rowHtml}</div>`;
            }).join("");
            return `<section class="dco-print-page" data-page="${pageIndex + 1}">
                ${printHeaderHtml(identity, translate("Cutting plan"), translate("Page {0} of {1}", [pageIndex + 1, chunks.length]), frm.doc.name || "—")}
                ${printOrderMetaHtml(frm, plan, totalSheets, source)}
                ${render_edge_band_legend()}
                ${render_extra_addon_legend()}
                ${pageIndex === 0 ? renderAddonCutterBanner(collectAddonCutterFindings(frm, plan)) : ""}
                <div class="dco-print-sheets-grid">${gridRows}</div>
                ${printThemeApi().footerHtml(translate)}
            </section>`;
        }).join("");
    }

    function printFontStack() {
        const theme = window.AlmdinaOrderDocumentPrintTheme;
        return theme && theme.fontStack
            ? theme.fontStack
            : 'Inter, "IBM Plex Sans Arabic", Tahoma, "Segoe UI", Arial, sans-serif';
    }

    function printFontReadyScript() {
        const failureMessage = JSON.stringify(translate(
            "Could not prepare the cutting plan for printing. Reload the page and try again."
        ));
        return `<script>window.onload=function(){var failureMessage=${failureMessage};function fail(){if(document.getElementById("dco-print-font-failure"))return;var note=document.createElement("p");note.id="dco-print-font-failure";note.setAttribute("role","alert");note.textContent=failureMessage;note.style.cssText="margin:4mm;padding:3mm;border:1px solid #8c1d1d;background:#fff7f7;color:#8c1d1d;font-family:Inter,\\"IBM Plex Sans Arabic\\",Tahoma,sans-serif;font-size:12pt;font-weight:700";document.body.insertBefore(note,document.body.firstChild);}function facesReady(fonts){try{return fonts.check('700 12px "IBM Plex Sans Arabic"',String.fromCodePoint(0x0639))&&fonts.check("400 12px Inter","A");}catch(error){return false;}}var fonts=document.fonts;if(!fonts||!fonts.load||!fonts.check){fail();return;}var jobs=[["400 12px Inter","A"],["700 12px Inter","A"],['400 12px "IBM Plex Sans Arabic"',String.fromCodePoint(0x0639)],['700 12px "IBM Plex Sans Arabic"',String.fromCodePoint(0x0639)]];var pending;try{pending=Promise.all(jobs.map(function(job){return fonts.load(job[0],job[1]).catch(function(){return null;});}));}catch(error){fail();return;}var checked=pending.then(function(){return facesReady(fonts);});var ceiling=new Promise(function(resolve){setTimeout(function(){resolve(facesReady(fonts));},8000);});Promise.race([checked,ceiling]).then(function(ready){if(!ready){fail();return;}setTimeout(function(){window.focus();window.print();},350);});};<\/script>`;
    }

    function printPieceFillCss(colored) {
        if (colored) {
            return `
html.dco-print-colored .dco-piece {
    overflow: visible !important;
    background: #fff !important;
    border-color: #111 !important;
    color: #111 !important;
    box-shadow: none !important;
    padding: 0 !important;
}
html.dco-print-colored .dco-vector-piece { background: transparent !important; border: 0 !important; }
html.dco-print-colored .dco-shaped-piece-outline path { fill: #fff !important; stroke: #111 !important; }
html.dco-print-colored .dco-piece--measured:not(.dco-vector-piece) {
    background: var(--dco-piece-measure-fill) !important;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
}
html.dco-print-colored .dco-piece--measured.dco-vector-piece {
    background: transparent !important;
}
html.dco-print-colored .dco-piece--measured .dco-shaped-piece-outline path {
    fill: var(--dco-piece-measure-fill) !important;
    stroke: #111 !important;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
}`;
        }
        return `
html.dco-print-uncolored .dco-piece {
    overflow: visible !important;
    background: #fff !important;
    border-color: #111 !important;
    color: #111 !important;
    box-shadow: none !important;
    padding: 0 !important;
}
html.dco-print-uncolored .dco-vector-piece { background: transparent !important; border: 0 !important; }
html.dco-print-uncolored .dco-shaped-piece-outline path { fill: #fff !important; stroke: #111 !important; }`;
    }

    function buildPrintDocument(title, frm, planRoot, plan, identity, source, options) {
        const colored = printColoringEnabled(options);
        const pages = buildPrintPages(frm, planRoot, plan, identity, source);
        const language = uiLanguage();
        const direction = uiDirection();
        const printModeClass = colored ? "dco-print-colored" : "dco-print-uncolored";
        return `<!DOCTYPE html>
<html lang="${escape_html(language)}" dir="${escape_html(direction)}" class="${printModeClass}">
<head>
<meta charset="UTF-8">
<title>${escape_html(title)}</title>
<style>
@page { size: A4 landscape; margin: 6mm; }
* { box-sizing: border-box !important; }
html, body {
    margin: 0;
    padding: 0;
    background: #fff !important;
    color: #111 !important;
    font-family: ${printFontStack()};
    direction: ${direction};
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
}
${printHeaderCss()}
.dco-print-page {
    width: 100%;
    min-height: 198mm;
    display: flex;
    flex-direction: column;
    break-after: page;
    page-break-after: always;
}
.dco-print-page:last-child {
    break-after: auto;
    page-break-after: auto;
}
.dco-print-page .footer {
    position: static;
    flex: 0 0 auto;
    margin-top: auto;
    padding-bottom: 0;
}
.dco-print-order-meta {
    display: grid;
    grid-template-columns: minmax(0,1.3fr) repeat(4,minmax(0,1fr));
    gap: 0;
    margin: 1.25mm 0 1.4mm;
    border: .55pt solid #d3dce8;
    border-radius: 1.3mm;
    background: #f2f5f9;
    overflow: hidden;
}
.dco-print-order-meta > div {
    min-width: 0;
    padding: 1mm 1.5mm;
    line-height: 1.3;
    text-align: start;
    overflow-wrap: anywhere;
}
.dco-print-order-meta > div+div { border-inline-start: .55pt solid #d3dce8; }
.dco-print-order-meta b { font-size: 6.5pt; font-weight: 400; color: #64748b; }
.dco-print-order-meta span { font-size: 8pt; font-weight: 700; color: #0d223b; }
.dco-extra-addon-legend {
    display: flex !important;
    flex-wrap: wrap !important;
    align-items: center !important;
    gap: 1.2mm 3.2mm !important;
    margin: 0 0 1mm !important;
    padding: .45mm 1.1mm !important;
    border: .45pt solid #aab0b6 !important;
    border-radius: 1mm !important;
    background: #fff !important;
    font-size: 6.2pt !important;
    font-weight: 750 !important;
    line-height: 1.1 !important;
    color: #111 !important;
}
.dco-extra-addon-legend-title { font-weight: 900 !important; white-space: nowrap !important; }
.dco-extra-addon-legend-item {
    display: inline-flex !important;
    align-items: center !important;
    gap: .8mm !important;
    white-space: nowrap !important;
    flex: 0 0 auto !important;
}
.dco-extra-addon-legend-swatch { width: 7mm !important; height: 2.4mm !important; flex: 0 0 auto !important; }
.dco-extra-overlay { display: block !important; }
.dco-extra-addon-marks {
    display: block !important;
    position: absolute !important;
    inset: 0 !important;
    z-index: 5 !important;
    pointer-events: none !important;
}
.dco-extra-addon-mark {
    position: absolute !important;
    z-index: 5 !important;
    background: #fff !important;
    border: .3pt solid #c5ccd3 !important;
    border-radius: .4mm !important;
    padding: .15mm .4mm !important;
    line-height: 1.1 !important;
}
.dco-extra-addon-mark[data-addon-slot="top-start"] {
    top: 4% !important;
    left: 4% !important;
    right: auto !important;
}
.dco-extra-addon-mark[data-addon-slot="top-end"] {
    top: 4% !important;
    right: 4% !important;
    left: auto !important;
}
.dco-extra-addon-text {
    display: block !important;
    font-size: 5.2pt !important;
    font-weight: 900 !important;
    line-height: 1.1 !important;
    white-space: nowrap !important;
    font-family: ${printFontStack()} !important;
}
.dco-extra-addon-legend .dco-extra-addon-text {
    display: inline !important;
    font-size: 6.2pt !important;
    padding: 0 !important;
}
.dco-print-sheets-grid {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    justify-content: flex-start;
    align-content: stretch;
    align-items: stretch;
    gap: 2.2mm;
    padding-top: .8mm;
}
.dco-print-sheets-row {
    width: 100%;
    display: flex;
    flex: 0 0 auto;
    flex-wrap: nowrap;
    justify-content: center;
    align-items: flex-start;
    gap: 2.2mm;
}
.dco-addon-cutter-warning {
    display: block;
    width: 100%;
    box-sizing: border-box;
    border: 1px solid #d9534f;
    background: #fff5f5;
    color: #a94442;
    padding: 8px;
    border-radius: 8px;
    margin: 0 0 12px 0;
}
.dco-sheet-card {
    flex: 0 0 var(--print-card-width, auto);
    width: var(--print-card-width, auto) !important;
    max-width: var(--print-card-width, 100%) !important;
    margin: 0 !important;
    padding: .4mm !important;
    border: 0 !important;
    border-radius: 0 !important;
    background: #fff !important;
    box-shadow: none !important;
    break-inside: avoid !important;
    page-break-inside: avoid !important;
}
.dco-sheet-title {
    display: block !important;
    margin: 0 0 .6mm !important;
    text-align: center !important;
    font-size: 8.5pt !important;
    font-weight: 950 !important;
    line-height: 1 !important;
}
.dco-print-sheet-number { text-align: center; }
.dco-board-original-edges {
    display: flex !important;
    flex-wrap: wrap;
    gap: .2mm .8mm;
    margin: 0 0 .25mm !important;
    padding: 0 !important;
    direction: inherit;
    line-height: 1 !important;
}
.dco-board-original-edge {
    position: static !important;
    color: #6b4a12 !important;
    font-size: 5.4pt !important;
    font-weight: 700 !important;
    line-height: 1 !important;
    white-space: nowrap !important;
}
.dco-sheet-board {
    position: relative !important;
    direction: ltr !important;
    display: block !important;
    border: 1.05pt solid #111 !important;
    background: #fff !important;
    overflow: hidden !important;
    box-shadow: none !important;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
}
.dco-sheet-card[data-resource-kind="OFFCUT"] .dco-sheet-board {
    background: #E5E7EB !important;
}
.dco-sheet-card[data-resource-kind="OFFCUT"] .dco-board-waste-hatch {
    display: none !important;
    background: none !important;
    background-image: none !important;
}
.dco-offcut-business-context {
    display: none !important;
    margin: 0 !important;
    padding: 0 !important;
    height: 0 !important;
    overflow: hidden !important;
    border: 0 !important;
}
.dco-usable-sheet {
    position: absolute !important;
    overflow: visible !important;
    border: 0 !important;
    background: transparent !important;
}
${printPieceFillCss(colored)}
.dco-piece-label {
    direction: ltr !important;
    text-align: center !important;
    line-height: 1 !important;
    color: #111 !important;
    white-space: nowrap !important;
}
.dco-piece-kind-badge,
.dco-piece-size { display: none !important; }
.dco-piece-size-mm,
.dco-board-size-caption,
.dco-sheet-stats-edit { display: none !important; }
.dco-piece-number {
    display: block !important;
    padding: 0 !important;
    border: 0 !important;
    background: transparent !important;
    color: #111 !important;
    font-size: 6.6pt !important;
    font-weight: 950 !important;
    line-height: 1 !important;
}
.dco-piece-back-liner-line {
    display: block !important;
    width: auto !important;
    max-width: 100% !important;
    margin-top: .4mm !important;
    text-align: center !important;
    line-height: 1 !important;
}
.dco-piece-back-liner {
    display: inline-block !important;
    width: auto !important;
    max-width: 100% !important;
    margin: 0 !important;
    padding: .15mm .9mm !important;
    overflow: hidden !important;
    border: 0.6pt solid #111 !important;
    border-radius: 999px !important;
    background: #dbeafe !important;
    color: #111 !important;
    font-size: 5.4pt !important;
    font-weight: 700 !important;
    line-height: 1.15 !important;
    text-overflow: ellipsis !important;
    white-space: nowrap !important;
    box-sizing: border-box !important;
    vertical-align: top !important;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
}
.dco-edge-line {
    border-color: #e00000 !important;
    border-width: .45pt !important;
}
.dco-edge-line-svg {
    stroke: #e00000 !important;
    stroke-width: .45pt !important;
}
.dco-edge-line-svg.dco-edge-line--custom,
.dco-piece-edge-svg .dco-edge-line-svg.dco-edge-line--custom {
    stroke: #2563eb !important;
    stroke-dasharray: none !important;
    stroke-linecap: round !important;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
}
.dco-edge-band-legend {
    display: flex !important;
    flex-wrap: wrap !important;
    gap: 2mm 4mm !important;
    align-items: center !important;
    margin: 0 0 2mm 0 !important;
    font-size: 7.2pt !important;
}
.dco-edge-band-legend-item { display: inline-flex !important; align-items: center !important; gap: 1.2mm !important; }
.dco-piece-double-edge-svg,
.dco-piece-double-edge-svg .dco-edge-line-svg,
.dco-piece-double-edge-svg line,
.dco-piece-double-edge-svg polyline {
    stroke: ${EXTRA_DOUBLE_MARK_COLOR} !important;
    stroke-width: .4pt !important;
    stroke-dasharray: none !important;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
}
@media print {
    a { color: inherit !important; text-decoration: none !important; }
}
</style>
</head>
<body>${pages}${printFontReadyScript()}</body>
</html>`;
    }

    function printPlanRow(frm, tab) {
        return window.AlmdinaPlanWorkspaceState?.displayedPlanForTab?.(frm, tab) || null;
    }

    function rowGeometry(row) {
        const raw = row?.snapshot_json;
        if (!raw) return null;
        try {
            return typeof raw === "string" ? JSON.parse(raw) : raw;
        } catch (error) {
            return null;
        }
    }

    function rowAssignmentJson(row) {
        return JSON.stringify(Array.isArray(row?.offcut?.assignments)
            ? row.offcut.assignments : []);
    }

    function printAllowed(frm) {
        const permissions = window.AlmdinaPermissions;
        return Boolean(permissions && (typeof permissions.canDocument === "function"
            ? permissions.canDocument(frm, "print_cutting_plan")
            : permissions.can?.("print_cutting_plan")));
    }

    function printableDoc(doc) {
        return {
            name: doc.name, modified: doc.modified, customer: doc.customer,
            order_date: doc.order_date, board_description: doc.board_description,
            board_width_cm: doc.board_width_cm, board_length_cm: doc.board_length_cm,
            kerf_mm: doc.kerf_mm, default_edge_type: doc.default_edge_type,
            edge_color: doc.edge_color, packing_method: doc.packing_method,
            pieces: doc.pieces || [],
        };
    }

    function printableEdgeProfiles(frm) {
        const profiles = frm && frm._dco_side_edge_profiles;
        if (!(profiles instanceof Map)) return [];
        return [...profiles].map(([name, profile]) => [String(name), Number(profile?.thickness_mm) || 0])
            .sort(([left], [right]) => left.localeCompare(right));
    }

    function printSource(frm, planOverride, hint) {
        const context = window.AlmdinaDocumentContext;
        const owner = window.AlmdinaPlanWorkspaceState;
        const token = context?.capture?.(frm);
        const state = owner?.snapshot?.(frm);
        const tab = hint?.tab || window.AlmdinaPlanTabsUX?.activeTab?.(frm) || "System";
        const row = printPlanRow(frm, tab);
        const geometry = rowGeometry(row);
        if (!token || !context.isCurrent(frm, token) || !printAllowed(frm)
            || !state || state.status !== "ready" || state.freshness === "stale"
            || state.data?.order_name !== frm.doc?.name
            || state.data?.capabilities?.print === false
            || !row?.name || !geometry?.sheets?.length
            || (row.board?.description && row.board.description !== frm.doc.board_description)
            || (hint?.row && (hint.row.name !== row.name
                || hint.row.revision !== row.revision
                || JSON.stringify(rowGeometry(hint.row)) !== JSON.stringify(geometry)))
            || (planOverride && JSON.stringify(planOverride) !== JSON.stringify(geometry))) return null;
        const plan = JSON.parse(JSON.stringify(geometry));
        // Presentation labels are owned by the selected Workspace row. A
        // caller's non-enumerable plan metadata is outside the geometry check.
        const assignmentJson = rowAssignmentJson(row);
        Object.defineProperty(plan, "__offcut_assignments", {
            value: JSON.parse(assignmentJson), enumerable: false,
        });
        const frozenDoc = JSON.parse(JSON.stringify(printableDoc(frm.doc)));
        const edgeProfilesJson = JSON.stringify(printableEdgeProfiles(frm));
        const planStatus = String(row.status || "");
        const displayContext = String(row.display_context || (
            planStatus === "Cancelled" || planStatus === "Superseded"
            || (planStatus === "Approved"
                && String(row.name || "") !== String(state.data?.approved_plan || ""))
                ? "historical" : "current"
        ));
        return { token, tab, orderName: frm.doc.name, planName: row.name,
            revision: row.revision, planStatus, displayContext,
            geometryJson: JSON.stringify(geometry), assignmentJson,
            documentJson: JSON.stringify(frozenDoc), edgeProfilesJson, plan,
            frm: { doc: frozenDoc, _dco_side_edge_profiles: new Map(JSON.parse(edgeProfilesJson)
                .map(([name, thickness_mm]) => [name, { thickness_mm }])) } };
    }

    function printSourceStillCurrent(frm, source) {
        const context = window.AlmdinaDocumentContext;
        const state = window.AlmdinaPlanWorkspaceState?.snapshot?.(frm);
        const row = printPlanRow(frm, source.tab);
        return Boolean(context?.isCurrent(frm, source.token)
            && printAllowed(frm) && frm.doc.name === source.orderName
            && JSON.stringify(printableDoc(frm.doc)) === source.documentJson
            && JSON.stringify(printableEdgeProfiles(frm)) === source.edgeProfilesJson
            && state?.status === "ready" && state.freshness !== "stale"
            && state.data?.order_name === source.orderName
            && state.data?.capabilities?.print !== false
            && row?.name === source.planName && row.revision === source.revision
            && String(row.status || "") === source.planStatus
            && String(row.display_context || (
                source.planStatus === "Cancelled" || source.planStatus === "Superseded"
                || (source.planStatus === "Approved"
                    && String(row.name || "") !== String(state.data?.approved_plan || ""))
                    ? "historical" : "current"
            )) === source.displayContext
            && (!row.board?.description || row.board.description === frm.doc.board_description)
            && JSON.stringify(rowGeometry(row)) === source.geometryJson
            && rowAssignmentJson(row) === source.assignmentJson);
    }

    let printInFlight = false;

    function resolvePrintOptions(hint) {
        const api = window.AlmdinaCuttingPlanPrintOptions;
        if (api && typeof api.printOptionsFromHint === "function") {
            return api.printOptionsFromHint(hint);
        }
        const explicit = hint && (hint.printMode === "colored" || hint.printMode === "plain")
            ? hint.printMode
            : (hint && hint.pieceColoring === true
                ? "colored"
                : (hint && hint.pieceColoring === false ? "plain" : null));
        const mode = explicit === "colored" || explicit === "plain" ? explicit : "plain";
        return { pieceColoring: mode === "colored", printMode: mode };
    }

    async function print_cutting_plan(frm, planOverride = null, hint = null) {
        if (printInFlight) return false;
        printInFlight = true;
        const releasePrintLock = () => {
            printInFlight = false;
        };
        const source = printSource(frm, planOverride, hint);
        if (!source) {
            releasePrintLock();
            frappe.msgprint(translate("Could not prepare printing."));
            return false;
        }
        const printOptions = resolvePrintOptions(hint);
        if (!printSourceStillCurrent(frm, source)) {
            releasePrintLock();
            frappe.msgprint(translate("Could not prepare printing."));
            return false;
        }
        if (printOptions.pieceColoring && !(window.AlmdinaPlanPieceColoring
            && typeof window.AlmdinaPlanPieceColoring.contextFor === "function")) {
            releasePrintLock();
            frappe.msgprint(translate("Could not prepare the cutting plan for printing. Reload the page and try again."));
            return false;
        }
        const plan = source.plan;
        const frozenFrm = source.frm;
        // Always build from the verified Plan row. A visible DOM node may
        // outlive its owning document or represent a different plan revision.
        const planRoot = planRootFromPlan(frozenFrm, plan, printOptions);
        if (!planRoot || !planRoot.querySelector(".dco-sheet-card")) {
            releasePrintLock();
            frappe.msgprint(translate("There is no cutting plan to print. Recalculate the cutting plan first."));
            return false;
        }

        const title = translate("Cutting plan - {0}", [source.orderName]);
        const print_window = window.open("", "_blank");
        if (!print_window) {
            releasePrintLock();
            frappe.msgprint(translate("The browser blocked the print window. Allow pop-ups and try again."));
            return false;
        }

        print_window.document.open();
        const language = uiLanguage();
        const direction = uiDirection();
        print_window.document.write(`<!doctype html><html lang="${escape_html(language)}" dir="${escape_html(direction)}"><head><meta charset="utf-8"><title>${htmlText("Preparing the cutting plan…")}</title></head><body style="font-family:${printFontStack()};padding:24px">${htmlText("Preparing the cutting plan for printing…")}</body></html>`);
        print_window.document.close();

        try {
            const identityApi = window.AlmdinaFactoryPrintIdentity;
            const identity = identityApi && typeof identityApi.get === "function"
                ? await identityApi.get()
                : (identityApi && typeof identityApi.fallback === "function" ? identityApi.fallback() : {});
            if (!printSourceStillCurrent(frm, source)) {
                print_window.close();
                return false;
            }
            print_window.document.open();
            print_window.document.write(buildPrintDocument(
                title, frozenFrm, planRoot, plan, identity, source, printOptions
            ));
            print_window.document.close();
            return true;
        } catch (error) {
            console.error("Cutting plan print preparation failed", error);
            try { print_window.close(); } catch (closeError) { /* ignored */ }
            frappe.msgprint(translate("Could not prepare the cutting plan for printing. Reload the page and try again."));
            return false;
        } finally {
            printInFlight = false;
        }
    }

    window.AlmdinaCuttingPlanRender = {
        build: build_cutting_plan_html,
        addonCutterBanner: renderAddonCutterBanner,
        mountAddonCutterBanner,
        addonCutterMessage,
        parse: parse_plan,
        print: print_cutting_plan,
        physicalMarginsMm,
        originalEdges,
    };
})();
