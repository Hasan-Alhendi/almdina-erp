/* Parametric liner strip. Millimetres, origin at the piece top-left, y downward.
   This is the client port of domain/cutting/liner_geometry.py. */
(() => {
    "use strict";

    if (window.AlmdinaLinerGeometry) return;

    const CLIPPED = "Clipped Corner";
    const L_SHAPED = "L-Shaped Corner";
    const SIDE_TOP = "edge_width_top";
    const SIDE_BOTTOM = "edge_width_bottom";
    const SIDE_LEFT = "edge_long_left";
    const SIDE_RIGHT = "edge_long_right";
    const SIDE_BREAK = "edge_break";
    const SIDE_BREAK_ONLY = "edge_break_only";
    const OUTER_SIDES = [SIDE_TOP, SIDE_BOTTOM, SIDE_LEFT, SIDE_RIGHT];
    const TOLERANCE_MM = 0.25;
    const BOARD_EDGE_TOLERANCE_MM = 0.05;
    const SIDE_LABELS = {
        [SIDE_TOP]: "أعلى",
        [SIDE_BOTTOM]: "أسفل",
        [SIDE_RIGHT]: "يمين",
        [SIDE_LEFT]: "يسار",
        [SIDE_BREAK]: "الكسر",
        [SIDE_BREAK_ONLY]: "الكسر فقط",
    };

    function num(value) {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : 0;
    }

    function hypot(dx, dy) {
        return Math.sqrt((dx * dx) + (dy * dy));
    }

    function dist(a, b) {
        return hypot(b[0] - a[0], b[1] - a[1]);
    }

    function availableSides(pieceType) {
        if (pieceType === CLIPPED) return OUTER_SIDES.concat([SIDE_BREAK, SIDE_BREAK_ONLY]);
        if (pieceType === L_SHAPED) return OUTER_SIDES.concat([SIDE_BREAK]);
        if (!pieceType || pieceType === "Regular" || pieceType === "Glass") return OUTER_SIDES.slice();
        return [];
    }

    function normalizeSideSelection(value, pieceType, enabled) {
        if (!enabled) return [];
        const available = availableSides(pieceType);
        if (value === null || value === undefined || (typeof value === "string" && !value.trim())) {
            return available.slice();
        }
        let raw = value;
        if (typeof value === "string") {
            try {
                raw = JSON.parse(value);
            } catch (error) {
                return [];
            }
        }
        if (!Array.isArray(raw)) return [];
        const selected = new Set(raw.map(side => String(side || "").trim()).filter(Boolean));
        return available.filter(side => selected.has(side));
    }

    function sideFlagsForSelection(piece, sides, rotated) {
        const selected = new Set(normalizeSideSelection(
            sides,
            piece && (piece.pieceType || piece.piece_type),
            true,
        ));
        const semantic = {
            [SIDE_TOP]: selected.has(SIDE_TOP),
            [SIDE_BOTTOM]: selected.has(SIDE_BOTTOM),
            [SIDE_LEFT]: selected.has(SIDE_LEFT),
            [SIDE_RIGHT]: selected.has(SIDE_RIGHT),
            [SIDE_BREAK]: selected.has(SIDE_BREAK),
            [SIDE_BREAK_ONLY]: selected.has(SIDE_BREAK_ONLY),
        };
        if (!rotated) return semantic;
        return {
            [SIDE_TOP]: semantic[SIDE_LEFT],
            [SIDE_BOTTOM]: semantic[SIDE_RIGHT],
            [SIDE_LEFT]: semantic[SIDE_BOTTOM],
            [SIDE_RIGHT]: semantic[SIDE_TOP],
            [SIDE_BREAK]: semantic[SIDE_BREAK],
            [SIDE_BREAK_ONLY]: semantic[SIDE_BREAK_ONLY],
        };
    }

    function sideLabel(side, pieceType) {
        if (pieceType === L_SHAPED && side === SIDE_BREAK) return "زاوية L";
        return SIDE_LABELS[side] || side;
    }

    function pieceFromRow(row) {
        const source = row || {};
        const width = num(source.cut_width_cm) || num(source.width_cm) || num(source.original_w) || num(source.w);
        const length = num(source.cut_length_cm) || num(source.length_cm) || num(source.original_h) || num(source.h);
        return {
            pieceType: source.piece_type || "Regular",
            widthCm: width,
            lengthCm: length,
            position: source.clipped_corner_position || "Top Right",
            cutWidthCm: num(source.clipped_corner_width_cm),
            cutLengthCm: num(source.clipped_corner_length_cm),
            glassFrameMm: glassFrameMm(source, width, length),
        };
    }

    function edgeSelected(value) {
        if (typeof value === "string") {
            return !["", "0", "false", "no", "off"].includes(value.trim().toLowerCase());
        }
        return Boolean(value);
    }

    function glassFrameMm(source, cutWidthCm, cutLengthCm) {
        if (String(source.piece_type || "") !== "Glass") return null;
        const individual = String(source.glass_margin_mode || "") === "Individual Sides";
        let margins;
        if (individual) {
            margins = {
                top: num(source.glass_margin_top_mm),
                bottom: num(source.glass_margin_bottom_mm),
                right: num(source.glass_margin_right_mm),
                left: num(source.glass_margin_left_mm),
            };
        } else if (source.glass_margin_mm === null || source.glass_margin_mm === undefined || source.glass_margin_mm === "") {
            return null;
        } else {
            const shared = num(source.glass_margin_mm);
            margins = { top: shared, bottom: shared, right: shared, left: shared };
        }
        const removedWidth = (num(source.width_cm) - num(cutWidthCm)) * 10;
        const removedLength = (num(source.length_cm) - num(cutLengthCm)) * 10;
        const band = (flag, field, removed) => (
            edgeSelected(source[flag]) && removed > 0.05 ? num(source[field]) : 0
        );
        return {
            left: margins.left - band("edge_long_left", "edge_long_thickness_mm", removedWidth),
            right: margins.right - band("edge_long_right", "edge_long_thickness_mm", removedWidth),
            top: margins.top - band("edge_width_top", "edge_width_thickness_mm", removedLength),
            bottom: margins.bottom - band("edge_width_bottom", "edge_width_thickness_mm", removedLength),
        };
    }

    function cornerPolygon(piece, width, height, cutX, cutY) {
        const position = piece.position || "Top Right";
        const shaped = piece.pieceType === L_SHAPED;
        const polygons = shaped
            ? {
                "Top Right": [[0, 0], [width - cutX, 0], [width - cutX, cutY], [width, cutY], [width, height], [0, height]],
                "Top Left": [[cutX, 0], [width, 0], [width, height], [0, height], [0, cutY], [cutX, cutY]],
                "Bottom Right": [[0, 0], [width, 0], [width, height - cutY], [width - cutX, height - cutY], [width - cutX, height], [0, height]],
                "Bottom Left": [[0, 0], [width, 0], [width, height], [cutX, height], [cutX, height - cutY], [0, height - cutY]],
            }
            : {
                "Top Right": [[0, 0], [width - cutX, 0], [width, cutY], [width, height], [0, height]],
                "Top Left": [[cutX, 0], [width, 0], [width, height], [0, height], [0, cutY]],
                "Bottom Right": [[0, 0], [width, 0], [width, height - cutY], [width - cutX, height], [0, height]],
                "Bottom Left": [[0, 0], [width, 0], [width, height], [cutX, height], [0, height - cutY]],
            };
        return polygons[position] || null;
    }

    function piecePolygonMm(piece) {
        const width = piece.widthCm * 10;
        const height = piece.lengthCm * 10;
        if (piece.pieceType !== CLIPPED && piece.pieceType !== L_SHAPED) {
            return [[0, 0], [width, 0], [width, height], [0, height]];
        }
        const cutX = Math.min(Math.max(piece.cutWidthCm * 10, 0), width * 0.95);
        const cutY = Math.min(Math.max(piece.cutLengthCm * 10, 0), height * 0.95);
        return cornerPolygon(piece, width, height, cutX, cutY);
    }

    function edgePaths(piece) {
        const width = piece.widthCm * 10;
        const height = piece.lengthCm * 10;
        if (piece.pieceType !== CLIPPED && piece.pieceType !== L_SHAPED) {
            return {
                [SIDE_TOP]: [[0, 0], [width, 0]],
                [SIDE_BOTTOM]: [[0, height], [width, height]],
                [SIDE_LEFT]: [[0, 0], [0, height]],
                [SIDE_RIGHT]: [[width, 0], [width, height]],
            };
        }
        const cutX = Math.min(Math.max(piece.cutWidthCm * 10, 0), width * 0.95);
        const cutY = Math.min(Math.max(piece.cutLengthCm * 10, 0), height * 0.95);
        const position = piece.position || "Top Right";
        const clipped = {
            "Top Right": {
                [SIDE_TOP]: [[0, 0], [width - cutX, 0]],
                [SIDE_RIGHT]: [[width, cutY], [width, height]],
                [SIDE_BOTTOM]: [[width, height], [0, height]],
                [SIDE_LEFT]: [[0, height], [0, 0]],
                [SIDE_BREAK]: [[0, 0], [width - cutX, 0], [width, cutY], [width, height]],
                [SIDE_BREAK_ONLY]: [[width - cutX, 0], [width, cutY]],
            },
            "Top Left": {
                [SIDE_TOP]: [[cutX, 0], [width, 0]],
                [SIDE_RIGHT]: [[width, 0], [width, height]],
                [SIDE_BOTTOM]: [[width, height], [0, height]],
                [SIDE_LEFT]: [[0, height], [0, cutY]],
                [SIDE_BREAK]: [[width, 0], [cutX, 0], [0, cutY], [0, height]],
                [SIDE_BREAK_ONLY]: [[cutX, 0], [0, cutY]],
            },
            "Bottom Right": {
                [SIDE_TOP]: [[0, 0], [width, 0]],
                [SIDE_RIGHT]: [[width, 0], [width, height - cutY]],
                [SIDE_BOTTOM]: [[width - cutX, height], [0, height]],
                [SIDE_LEFT]: [[0, height], [0, 0]],
                [SIDE_BREAK]: [[width, 0], [width, height - cutY], [width - cutX, height], [0, height]],
                [SIDE_BREAK_ONLY]: [[width, height - cutY], [width - cutX, height]],
            },
            "Bottom Left": {
                [SIDE_TOP]: [[0, 0], [width, 0]],
                [SIDE_RIGHT]: [[width, 0], [width, height]],
                [SIDE_BOTTOM]: [[width, height], [cutX, height]],
                [SIDE_LEFT]: [[0, height - cutY], [0, 0]],
                [SIDE_BREAK]: [[0, 0], [0, height - cutY], [cutX, height], [width, height]],
                [SIDE_BREAK_ONLY]: [[0, height - cutY], [cutX, height]],
            },
        };
        const shaped = {
            "Top Right": { [SIDE_BREAK]: [[width - cutX, 0], [width - cutX, cutY], [width, cutY]] },
            "Top Left": { [SIDE_BREAK]: [[cutX, 0], [cutX, cutY], [0, cutY]] },
            "Bottom Right": { [SIDE_BREAK]: [[width, height - cutY], [width - cutX, height - cutY], [width - cutX, height]] },
            "Bottom Left": { [SIDE_BREAK]: [[0, height - cutY], [cutX, height - cutY], [cutX, height]] },
        };
        const paths = Object.assign({}, clipped[position]);
        if (piece.pieceType === L_SHAPED) {
            paths[SIDE_BREAK] = shaped[position][SIDE_BREAK];
            delete paths[SIDE_BREAK_ONLY];
        }
        return paths;
    }

    function edgeLengthMm(piece, side) {
        return polylineLength((edgePaths(piece) || {})[side] || []);
    }

    function visualEdgeMarkerPaths(piece, side, offsetsMm) {
        const reference = (edgePaths(piece) || {})[side];
        const polygon = piecePolygonMm(piece);
        if (!reference || reference.length < 2 || !polygon) return [];
        const sign = inwardSign(reference, polygon);
        return (offsetsMm || [])
            .map(offset => Number(offset))
            .filter(offset => Number.isFinite(offset) && offset >= 0)
            .map(offset => offsetPolyline(reference, offset, sign));
    }

    function onSegment(point, start, end, tolerance) {
        const dx = end[0] - start[0];
        const dy = end[1] - start[1];
        const lengthSq = (dx * dx) + (dy * dy);
        if (lengthSq <= 1e-12) return dist(point, start) <= tolerance;
        const ratio = Math.min(1, Math.max(0, (((point[0] - start[0]) * dx) + ((point[1] - start[1]) * dy)) / lengthSq));
        const nearest = [start[0] + (dx * ratio), start[1] + (dy * ratio)];
        return dist(point, nearest) <= tolerance;
    }

    function pointInPolygon(point, polygon, tolerance = TOLERANCE_MM) {
        if (!polygon || polygon.length < 3) return false;
        for (let index = 0; index < polygon.length; index += 1) {
            const start = polygon[index];
            const end = polygon[(index + 1) % polygon.length];
            if (onSegment(point, start, end, tolerance)) return true;
        }
        let inside = false;
        for (let index = 0; index < polygon.length; index += 1) {
            const start = polygon[index];
            const end = polygon[(index + 1) % polygon.length];
            if ((start[1] > point[1]) === (end[1] > point[1])) continue;
            const crossingX = start[0] + ((point[1] - start[1]) * (end[0] - start[0]) / (end[1] - start[1]));
            if (crossingX > point[0]) inside = !inside;
        }
        return inside;
    }

    function leftNormal(start, end) {
        const dx = end[0] - start[0];
        const dy = end[1] - start[1];
        const length = hypot(dx, dy) || 1;
        return [-dy / length, dx / length];
    }

    function inwardSign(polyline, polygon) {
        let best = -1;
        let segment = [polyline[0], polyline[1]];
        for (let index = 0; index < polyline.length - 1; index += 1) {
            const length = dist(polyline[index], polyline[index + 1]);
            if (length > best) {
                best = length;
                segment = [polyline[index], polyline[index + 1]];
            }
        }
        const normal = leftNormal(segment[0], segment[1]);
        const midpoint = [(segment[0][0] + segment[1][0]) / 2, (segment[0][1] + segment[1][1]) / 2];
        const probe = [midpoint[0] + normal[0], midpoint[1] + normal[1]];
        return pointInPolygon(probe, polygon) ? 1 : -1;
    }

    function intersectOffsetLines(first, second) {
        const direction = [first[1][0] - first[0][0], first[1][1] - first[0][1]];
        const other = [second[1][0] - second[0][0], second[1][1] - second[0][1]];
        const denominator = (direction[0] * other[1]) - (direction[1] * other[0]);
        if (Math.abs(denominator) <= 1e-9) return null;
        const step = (
            ((second[0][0] - first[0][0]) * other[1])
            - ((second[0][1] - first[0][1]) * other[0])
        ) / denominator;
        return [first[0][0] + (direction[0] * step), first[0][1] + (direction[1] * step)];
    }

    function offsetPolyline(polyline, distance, sign) {
        const segments = [];
        for (let index = 0; index < polyline.length - 1; index += 1) {
            const normal = leftNormal(polyline[index], polyline[index + 1]);
            const shift = [sign * normal[0] * distance, sign * normal[1] * distance];
            segments.push([
                [polyline[index][0] + shift[0], polyline[index][1] + shift[1]],
                [polyline[index + 1][0] + shift[0], polyline[index + 1][1] + shift[1]],
            ]);
        }
        if (!segments.length) return [];
        const points = [segments[0][0]];
        for (let index = 1; index < segments.length; index += 1) {
            const joint = intersectOffsetLines(segments[index - 1], segments[index]);
            points.push(joint || segments[index - 1][1]);
        }
        points.push(segments[segments.length - 1][1]);
        return points;
    }

    function quantizeCm(value) {
        return Math.round(num(value) * 1000) / 1000;
    }

    function edgeDeductionDisabled(value) {
        if (value === false || value === 0) return true;
        const token = String(value == null ? "" : value).trim().toLowerCase();
        return token === "0" || token === "false" || token === "no" || token === "off";
    }

    function deductEdgeThicknessEnabled(value) {
        if (value === undefined || value === null || String(value).trim() === "") return true;
        return !edgeDeductionDisabled(value);
    }

    function hasOwn(object, key) {
        return Boolean(object) && Object.prototype.hasOwnProperty.call(object, key);
    }

    function workspaceState(frm) {
        const owner = window.AlmdinaPlanWorkspaceState;
        if (!owner) return null;
        // The identity-scoped snapshot drops a plan that belongs to another order.
        // Test doubles expose only the store snapshot.
        if (typeof owner.snapshot === "function") return owner.snapshot(frm) || null;
        const store = typeof owner.storeFor === "function" ? owner.storeFor(frm) : null;
        return store && typeof store.snapshot === "function" ? store.snapshot() : null;
    }

    function activeDeductEdgeThickness(frm) {
        const state = workspaceState(frm);
        if (state && state.editing && hasOwn(state.draft, "deduct_edge_thickness")) {
            return state.draft.deduct_edge_thickness;
        }
        const owner = window.AlmdinaPlanWorkspaceState;
        const active = owner && typeof owner.activePlan === "function"
            ? owner.activePlan(frm, "System")
            : null;
        if (hasOwn(active && active.settings, "deduct_edge_thickness")) {
            return active.settings.deduct_edge_thickness;
        }
        // No manufacturing plan yet: the workspace calculation settings are the
        // factory default the first plan will use. A plan merely shown on
        // another tab is not this order's policy.
        const calculation = state && state.data && state.data.calculation_settings;
        if (hasOwn(calculation, "deduct_edge_thickness")) {
            return calculation.deduct_edge_thickness;
        }
        if (hasOwn(frm, "_almdina_factory_deduct_edge_thickness")) {
            return frm._almdina_factory_deduct_edge_thickness;
        }
        return undefined;
    }

    function factoryDeductUnresolved(frm) {
        const status = frm && frm._almdina_factory_deduct_status;
        return status === "loading" || status === "failed";
    }

    function resolvedDeductEdgeThickness(frm) {
        const active = activeDeductEdgeThickness(frm);
        if (active !== undefined) return deductEdgeThicknessEnabled(active);
        // A load that has not finished is not the historical on default.
        if (factoryDeductUnresolved(frm)) return null;
        return deductEdgeThicknessEnabled(undefined);
    }

    function whenDeductEdgeThickness(frm) {
        const current = resolvedDeductEdgeThickness(frm);
        if (current !== null) return Promise.resolve(current);
        const defaults = window.AlmdinaOrderDefaults;
        const wait = defaults && typeof defaults.whenFactoryDeductReady === "function"
            ? defaults.whenFactoryDeductReady(frm)
            : Promise.resolve();
        return Promise.resolve(wait).then(
            () => resolvedDeductEdgeThickness(frm),
            () => resolvedDeductEdgeThickness(frm),
        );
    }

    function reportDeductEdgeThicknessUnavailable() {
        const message = __("The factory edge-thickness deduction setting is not available yet. Open the add-ons again after it loads.");
        if (typeof frappe !== "undefined" && frappe && typeof frappe.msgprint === "function") {
            frappe.msgprint({
                title: __("Door piece add-ons"),
                message,
                indicator: "orange",
            });
        }
        return message;
    }

    function openWhenDeductEdgeThickness(frm, openNow) {
        if (typeof openNow !== "function") return false;
        if (resolvedDeductEdgeThickness(frm) !== null) return openNow();
        return whenDeductEdgeThickness(frm).then((resolved) => {
            if (resolved === null) {
                reportDeductEdgeThicknessUnavailable();
                return false;
            }
            return openNow();
        });
    }

    function contourNotchCm(input) {
        const source = input || {};
        const finished = {
            cutWidthCm: num(source.notchWidthCm),
            cutLengthCm: num(source.notchLengthCm),
        };
        // An explicit off choice keeps the finished notch. A missing flag stays
        // on, matching the historical cut. Thickness is not subtracted here.
        if (edgeDeductionDisabled(source.deductEdgeThickness)) return finished;
        if (source.pieceType !== L_SHAPED) return finished;
        if (source.edgeBreak && (source.innerMm === null || source.innerMm === undefined)) {
            return finished;
        }
        const pair = {
            "Top Right": ["long_right", "width_top"],
            "Bottom Right": ["long_right", "width_bottom"],
            "Top Left": ["long_left", "width_top"],
            "Bottom Left": ["long_left", "width_bottom"],
        }[source.position || "Top Right"];
        if (!pair) return finished;
        const inner = source.edgeBreak ? num(source.innerMm) : 0;
        const sides = source.sideThicknessMm || {};
        return {
            cutWidthCm: quantizeCm(finished.cutWidthCm - (num(sides[pair[0]]) / 10) + (inner / 10)),
            cutLengthCm: quantizeCm(finished.cutLengthCm - (num(sides[pair[1]]) / 10) + (inner / 10)),
        };
    }

    function validationCode(piece, side, offsetCm, widthCm) {
        if (!(piece.widthCm > 0) || !(piece.lengthCm > 0)) return "missing_dimensions";
        if (piece.pieceType === CLIPPED || piece.pieceType === L_SHAPED) {
            if (!(piece.cutWidthCm > 0) || !(piece.cutLengthCm > 0)) return "missing_corner";
            if (!["Top Right", "Top Left", "Bottom Right", "Bottom Left"].includes(piece.position)) {
                return "invalid_corner";
            }
        }
        if (!availableSides(piece.pieceType).includes(side)) return "side_unavailable";
        const offset = Number(offsetCm);
        const width = Number(widthCm);
        if (!Number.isFinite(offset) || offset < 0) return "offset_invalid";
        if (!Number.isFinite(width) || width <= 0) return "width_invalid";
        const polygon = piecePolygonMm(piece);
        const reference = edgePaths(piece)[side];
        if (!polygon || !reference) return "side_unavailable";
        const sign = inwardSign(reference, polygon);
        const samples = offsetPolyline(reference, (offset + width) * 10, sign)
            .concat(offsetPolyline(reference, offset * 10, sign));
        if (samples.some(point => !pointInPolygon(point, polygon, TOLERANCE_MM))) return "strip_outside";
        if (piece.pieceType === "Glass" && piece.glassFrameMm) {
            const frames = piece.glassFrameMm;
            if (Object.values(frames).some(value => num(value) > 0)) {
                const key = {
                    [SIDE_TOP]: "top",
                    [SIDE_BOTTOM]: "bottom",
                    [SIDE_LEFT]: "left",
                    [SIDE_RIGHT]: "right",
                }[side];
                const frame = num(frames[key]);
                const extent = (offset + width) * 10;
                if (!(frame > TOLERANCE_MM) || extent > frame + TOLERANCE_MM) {
                    return "liner_enters_glass_opening";
                }
            }
        }
        return "";
    }

    function regionPolygonMm(piece, side, offsetCm, widthCm, startCm, lengthCm) {
        const error = validationCode(piece, side, offsetCm, widthCm);
        if (error) {
            const failure = new Error(error);
            failure.code = error;
            throw failure;
        }
        const polygon = piecePolygonMm(piece);
        const prepared = preparedReference(piece, side, startCm, lengthCm);
        const sign = inwardSign(prepared.reference, polygon);
        const near = offsetPolyline(prepared.clipped, Number(offsetCm) * 10, sign);
        const far = offsetPolyline(prepared.clipped, (Number(offsetCm) + Number(widthCm)) * 10, sign);
        return near.concat(far.slice().reverse());
    }

    function regionReferenceMm(piece, side, startCm, lengthCm) {
        return preparedReference(piece, side, startCm, lengthCm).clipped;
    }

    function stripPolygonMm(piece, side, offsetCm, widthCm) {
        return regionPolygonMm(piece, side, offsetCm, widthCm, 0, null);
    }

    function cutterCenterOffsetsMm(widthMm, diameterMm, options) {
        if (!Number.isFinite(widthMm) || !Number.isFinite(diameterMm) || diameterMm <= TOLERANCE_MM || widthMm <= TOLERANCE_MM) {
            const error = new Error("cutter_diameter_invalid");
            error.code = "cutter_diameter_invalid";
            throw error;
        }
        const kind = options && options.kind;
        const offsetMm = options && Number(options.offsetMm);
        const atEdge = Number.isFinite(offsetMm) && Math.abs(offsetMm) <= TOLERANCE_MM;
        if (widthMm + TOLERANCE_MM < diameterMm) {
            if (kind === "back_groove" && atEdge && !(options && options.stepoverMm)) {
                return [widthMm - (diameterMm / 2)];
            }
            const error = new Error("liner_narrower_than_cutter");
            error.code = "liner_narrower_than_cutter";
            throw error;
        }
        const radius = diameterMm / 2;
        if (Math.abs(widthMm - diameterMm) <= TOLERANCE_MM) return [widthMm / 2];
        const leading = [radius];
        const trailing = [widthMm - radius];
        while (trailing[0] - leading[leading.length - 1] > diameterMm + 1e-9) {
            leading.push(leading[leading.length - 1] + diameterMm);
            if (trailing[0] - leading[leading.length - 1] > diameterMm + 1e-9) {
                trailing.unshift(trailing[0] - diameterMm);
            }
        }
        return leading.concat(trailing);
    }

    function boundaryDistance(point, polygon) {
        const edges = polygon.map((start, index) => [start, polygon[(index + 1) % polygon.length]]);
        return Math.min(...edges.map(edge => pointSegDist(point, edge[0], edge[1])));
    }

    function pointSegDist(point, start, end) {
        const dx = end[0] - start[0];
        const dy = end[1] - start[1];
        const lengthSq = (dx * dx) + (dy * dy);
        if (lengthSq <= 1e-12) return dist(point, start);
        const ratio = Math.min(1, Math.max(0, (((point[0] - start[0]) * dx) + ((point[1] - start[1]) * dy)) / lengthSq));
        return dist(point, [start[0] + (dx * ratio), start[1] + (dy * ratio)]);
    }

    function rayExit(origin, direction, polygon) {
        let best = null;
        polygon.forEach((start, index) => {
            const end = polygon[(index + 1) % polygon.length];
            const edge = [end[0] - start[0], end[1] - start[1]];
            const denominator = (direction[0] * edge[1]) - (direction[1] * edge[0]);
            if (Math.abs(denominator) <= 1e-12) return;
            const offset = [start[0] - origin[0], start[1] - origin[1]];
            const travel = ((offset[0] * edge[1]) - (offset[1] * edge[0])) / denominator;
            const along = ((offset[0] * direction[1]) - (offset[1] * direction[0])) / denominator;
            if (travel <= 1e-6 || along < -1e-6 || along > 1 + 1e-6) return;
            if (best === null || travel < best) best = travel;
        });
        if (best === null) return null;
        return [origin[0] + (direction[0] * best), origin[1] + (direction[1] * best)];
    }

    function fail(code) {
        const error = new Error(code);
        error.code = code;
        throw error;
    }

    function polylineLength(path) {
        let length = 0;
        for (let index = 1; index < path.length; index += 1) length += dist(path[index - 1], path[index]);
        return length;
    }

    function pointAlong(path, distance) {
        if (path.length < 2) fail("side_unavailable");
        if (distance <= 1e-9) return { point: path[0], index: 0 };
        let walked = 0;
        for (let index = 1; index < path.length; index += 1) {
            const start = path[index - 1];
            const end = path[index];
            const length = dist(start, end);
            if (walked + length >= distance - 1e-9) {
                const ratio = length <= 1e-12 ? 0 : Math.min(1, Math.max(0, (distance - walked) / length));
                return {
                    point: [start[0] + ((end[0] - start[0]) * ratio), start[1] + ((end[1] - start[1]) * ratio)],
                    index: index - 1,
                };
            }
            walked += length;
        }
        return { point: path[path.length - 1], index: path.length - 2 };
    }

    function subpolyline(path, startMm, endMm) {
        const total = polylineLength(path);
        if (startMm <= TOLERANCE_MM && endMm >= total - TOLERANCE_MM) return path.map(point => point.slice());
        const start = pointAlong(path, startMm);
        const end = pointAlong(path, endMm);
        const points = [start.point];
        for (let index = start.index + 1; index <= end.index; index += 1) {
            if (dist(points[points.length - 1], path[index]) > 1e-6) points.push(path[index]);
        }
        if (dist(points[points.length - 1], end.point) > 1e-6) points.push(end.point);
        if (points.length < 2) points.push(end.point);
        return points;
    }

    function spanHitsBend(path, startMm, endMm) {
        const total = polylineLength(path);
        let walked = 0;
        for (let index = 1; index < path.length - 1; index += 1) {
            walked += dist(path[index - 1], path[index]);
            if (walked <= TOLERANCE_MM || Math.abs(walked - total) <= TOLERANCE_MM) continue;
            if (Math.abs(walked - startMm) <= TOLERANCE_MM || Math.abs(walked - endMm) <= TOLERANCE_MM) return true;
        }
        return false;
    }

    function resolvedSpanMm(reference, startCm, lengthCm) {
        const edge = polylineLength(reference);
        const start = Math.max(0, num(startCm) * 10);
        if (num(startCm) < -TOLERANCE_MM / 10) fail("liner_start_invalid");
        const explicit = !(lengthCm == null || lengthCm === "" || !(num(lengthCm) > 0));
        let length = explicit ? num(lengthCm) * 10 : edge - start;
        if (!(length > TOLERANCE_MM)) fail("liner_length_invalid");
        if (start + length > edge + TOLERANCE_MM) fail("liner_span_exceeds_edge");
        return { start, end: start + Math.min(length, edge - start), edge };
    }

    function preparedReference(piece, side, startCm, lengthCm) {
        const reference = edgePaths(piece)[side];
        if (!reference) fail("side_unavailable");
        const span = resolvedSpanMm(reference, startCm, lengthCm);
        if (spanHitsBend(reference, span.start, span.end)) fail("liner_span_on_corner");
        return {
            reference,
            clipped: subpolyline(reference, span.start, span.end),
            boundaryStart: span.start <= TOLERANCE_MM,
            boundaryEnd: Math.abs(span.end - span.edge) <= TOLERANCE_MM,
        };
    }

    function endRay(points, atStart) {
        const origin = atStart ? points[0] : points[points.length - 1];
        const toward = atStart ? points[1] : points[points.length - 2];
        const raw = [origin[0] - toward[0], origin[1] - toward[1]];
        const length = Math.hypot(raw[0], raw[1]) || 1;
        return { origin, toward, direction: [raw[0] / length, raw[1] / length] };
    }

    function boundaryHit(origin, direction, polygon) {
        if (boundaryDistance(origin, polygon) <= TOLERANCE_MM) return origin.slice();
        const hit = rayExit(origin, direction, polygon);
        if (!hit) fail("liner_extension_unsafe");
        return hit;
    }

    function coverageRetreatLimitMm(radius) {
        const slack = (2 * radius * TOLERANCE_MM) - (TOLERANCE_MM * TOLERANCE_MM);
        if (!(slack > 0)) return 0;
        return -Math.sqrt(slack);
    }

    function extensionBlocked(start, end, radius, obstacles, margin) {
        // The conflict check rejects only inside radius - tolerance. Inflating the
        // probe by that tolerance makes the threshold radius + margin. A zero
        // margin therefore means "tangent is clear". One micrometre of slack
        // keeps a mathematically tangent end from looking blocked after the
        // centimetre-to-millimetre rounding used by placed doors.
        const tangentSlack = margin <= 0 ? 1e-6 : 0;
        const probeDiameter = 2 * (radius + margin + TOLERANCE_MM - tangentSlack);
        return Boolean(extensionConflictDetails([start, end], probeDiameter, null, obstacles));
    }

    function safeEndExtensionMm(hit, direction, previous, nominalMm, radiusMm, obstacles) {
        if (!obstacles || !obstacles.length) return nominalMm;
        const radius = num(radiusMm);
        const nominal = num(nominalMm);
        function at(amount) {
            return [hit[0] + direction[0] * amount, hit[1] + direction[1] * amount];
        }
        const span = Math.max(0, ((previous[0] - hit[0]) * -direction[0]) + ((previous[1] - hit[1]) * -direction[1]));
        function probe(amount) {
            let inner = Math.min(0, amount) - Math.min(1, radius);
            if (span > TOLERANCE_MM) inner = Math.max(inner, -(span - TOLERANCE_MM));
            else inner = Math.min(0, amount);
            let outer = amount;
            if (outer < inner) {
                const swap = inner;
                inner = outer;
                outer = swap;
            }
            return [at(inner), at(outer)];
        }
        const nominalProbe = probe(nominal);
        if (!extensionBlocked(nominalProbe[0], nominalProbe[1], radius, obstacles, 0)) return nominal;
        let floor = coverageRetreatLimitMm(radius);
        floor = span > TOLERANCE_MM ? Math.max(floor, -(span - TOLERANCE_MM)) : Math.max(floor, 0);
        const floorProbe = probe(floor);
        if (floor > nominal || extensionBlocked(floorProbe[0], floorProbe[1], radius, obstacles, TOLERANCE_MM)) {
            fail("liner_extension_hits_piece");
        }
        let low = floor;
        let high = nominal;
        for (let step = 0; step < 48; step += 1) {
            const mid = (low + high) / 2;
            const sample = probe(mid);
            if (extensionBlocked(sample[0], sample[1], radius, obstacles, TOLERANCE_MM)) high = mid;
            else low = mid;
        }
        return low;
    }

    function safeLineExtension(line, polygon, radius, obstacles, atStart) {
        const ray = endRay(line, atStart);
        const hit = boundaryHit(ray.origin, ray.direction, polygon);
        return safeEndExtensionMm(hit, ray.direction, ray.toward, radius, radius, obstacles);
    }

    function inverseTransformPoint(point, mirrored, quarterTurns, width, height) {
        let x = point[0];
        let y = point[1];
        let boxWidth = width;
        let boxHeight = height;
        const turns = ((Number(quarterTurns) % 4) + 4) % 4;
        for (let index = 0; index < turns; index += 1) {
            const swap = boxWidth;
            boxWidth = boxHeight;
            boxHeight = swap;
        }
        for (let index = 0; index < turns; index += 1) {
            const nextX = y;
            y = boxWidth - x;
            x = nextX;
            const swap = boxWidth;
            boxWidth = boxHeight;
            boxHeight = swap;
        }
        if (mirrored) x = width - x;
        return [x, y];
    }

    function sheetObstaclesToLocal(piece, linerPiece, obstacles) {
        const originX = num(piece && piece.x) * 10;
        const originY = num(piece && piece.y) * 10;
        const mirrored = Boolean(piece && piece.corner_mirrored);
        const turns = pieceQuarterTurns(piece);
        const width = linerPiece.widthCm * 10;
        const height = linerPiece.lengthCm * 10;
        return (obstacles || []).map(obstacle => {
            const material = obstacleMaterial(obstacle);
            const convert = point => inverseTransformPoint(
                [point[0] - originX, point[1] - originY],
                mirrored,
                turns,
                width,
                height
            );
            return {
                polygon: material.outer.map(convert),
                holes: material.holes.map(hole => hole.map(convert)),
            };
        }).filter(item => item.polygon.length >= 3);
    }

    function extendCenterline(polyline, extension, polygon, ends) {
        const points = polyline.map(point => point.slice());
        if (points.length < 2) fail("liner_extension_unsafe");
        const which = ends || { start: true, end: true };
        const pairs = [];
        if (which.start) pairs.push([0, 1]);
        if (which.end) pairs.push([points.length - 1, points.length - 2]);
        pairs.forEach(pair => {
            const atStart = pair[0] === 0;
            const ray = endRay(points, atStart);
            const hit = boundaryHit(ray.origin, ray.direction, polygon);
            const amount = atStart
                ? (which.startExtension != null ? which.startExtension : extension)
                : (which.endExtension != null ? which.endExtension : extension);
            points[pair[0]] = [
                hit[0] + (ray.direction[0] * amount),
                hit[1] + (ray.direction[1] * amount),
            ];
        });
        return points;
    }

    function centerlineMm(piece, side, offsetCm, widthCm, startCm, lengthCm) {
        const error = validationCode(piece, side, offsetCm, widthCm);
        if (error) fail(error);
        const prepared = preparedReference(piece, side, startCm, lengthCm);
        const polygon = piecePolygonMm(piece);
        const sign = inwardSign(prepared.reference, polygon);
        const distance = (num(offsetCm) * 10) + ((num(widthCm) * 10) / 2);
        const reference = prepared.clipped;
        return offsetPolyline(reference, distance, sign);
    }

    function quantizeCm(value) {
        return Math.round(value * 10000) / 10000;
    }

    function positiveCm(value) {
        const number = Number(value);
        return Number.isFinite(number) && number > 0 ? number : null;
    }

    function pointNear(point, target, tolerance) {
        return Math.abs(point[0] - target[0]) <= tolerance && Math.abs(point[1] - target[1]) <= tolerance;
    }

    function centerRecessedHandle(piece, side, widthCm, lengthCm) {
        const source = piece || {};
        const pieceType = String(source.pieceType || source.piece_type || "").trim();
        if (pieceType !== "Regular") return { ok: false, code: "unsupported_piece_type" };
        const resolved = String(side || "").trim() || SIDE_TOP;
        const horizontal = resolved === SIDE_TOP || resolved === SIDE_BOTTOM;
        const vertical = resolved === SIDE_LEFT || resolved === SIDE_RIGHT;
        if (!horizontal && !vertical) return { ok: false, code: "side_unavailable" };
        const doorWidth = positiveCm(source.widthCm);
        const doorHeight = positiveCm(source.lengthCm);
        const handleWidth = positiveCm(widthCm);
        const handleLength = positiveCm(lengthCm);
        if (doorWidth === null) return { ok: false, code: "door_width_invalid" };
        if (doorHeight === null) return { ok: false, code: "door_height_invalid" };
        if (handleLength === null) return { ok: false, code: "handle_length_invalid" };
        if (handleWidth === null) return { ok: false, code: "handle_width_invalid" };
        const span = horizontal ? doorWidth : doorHeight;
        const depth = horizontal ? doorHeight : doorWidth;
        if (handleLength > span + 1e-9) {
            return { ok: false, code: horizontal ? "length_exceeds_door_width" : "length_exceeds_door_height" };
        }
        if (handleWidth > depth + 1e-9) {
            return { ok: false, code: horizontal ? "width_exceeds_door_height" : "width_exceeds_door_width" };
        }
        const startCm = quantizeCm((span - handleLength) / 2);
        const offsetCm = quantizeCm((depth - handleWidth) / 2);
        if (startCm < 0 || offsetCm < 0) return { ok: false, code: "center_rejected" };
        const host = {
            pieceType: "Regular",
            widthCm: doorWidth,
            lengthCm: doorHeight,
            position: source.position || "Top Right",
            cutWidthCm: 0,
            cutLengthCm: 0,
        };
        let line;
        let polygon;
        try {
            line = centerlineMm(host, resolved, offsetCm, handleWidth, startCm, handleLength);
            polygon = regionPolygonMm(host, resolved, offsetCm, handleWidth, startCm, handleLength);
        } catch (error) {
            return { ok: false, code: (error && error.code) || "center_rejected" };
        }
        if (!line || line.length < 2 || !polygon || polygon.length < 4) {
            return { ok: false, code: "center_rejected" };
        }
        const doorCenter = [doorWidth * 5, doorHeight * 5];
        const lineMid = [
            (line[0][0] + line[line.length - 1][0]) / 2,
            (line[0][1] + line[line.length - 1][1]) / 2,
        ];
        const polygonMid = polygon.reduce(
            (sum, point) => [sum[0] + point[0], sum[1] + point[1]],
            [0, 0]
        ).map(value => value / polygon.length);
        if (!pointNear(lineMid, doorCenter, 0.05) || !pointNear(polygonMid, doorCenter, 0.05)) {
            return { ok: false, code: "center_rejected" };
        }
        return { ok: true, code: "", side: resolved, startCm, offsetCm };
    }

    function collinearPoint(start, middle, end) {
        const area = Math.abs(
            ((middle[0] - start[0]) * (end[1] - start[1]))
            - ((middle[1] - start[1]) * (end[0] - start[0]))
        );
        return area <= TOLERANCE_MM * Math.max(dist(start, end), 1);
    }

    function chainPresent(path, points) {
        if (points.length < 2) return true;
        for (let startIndex = 0; startIndex < path.length; startIndex += 1) {
            if (dist(path[startIndex], points[0]) > TOLERANCE_MM) continue;
            let cursor = 1;
            for (let laterIndex = startIndex + 1; laterIndex < path.length; laterIndex += 1) {
                const later = path[laterIndex];
                if (dist(later, points[cursor]) <= TOLERANCE_MM) {
                    cursor += 1;
                    if (cursor === points.length) return true;
                    continue;
                }
                if (!collinearPoint(points[cursor - 1], later, points[cursor])) break;
            }
        }
        return false;
    }

    function spanPresent(path, endpoints) {
        return chainPresent(path, endpoints) || chainPresent(path, endpoints.slice().reverse());
    }

    function prependClosure(path, endpoints) {
        if (spanPresent(path, endpoints)) return path;
        const ordered = endpoints.slice();
        if (dist(ordered[ordered.length - 1], path[0]) > TOLERANCE_MM) ordered.reverse();
        if (dist(ordered[ordered.length - 1], path[0]) > TOLERANCE_MM) fail("liner_extension_unsafe");
        return ordered.slice(0, -1).concat(path);
    }

    function appendClosure(path, endpoints, returnPass) {
        if (spanPresent(path, endpoints)) return path.slice();
        const points = path.slice();
        const nearEnd = Math.min(dist(points[points.length - 1], endpoints[0]), dist(points[points.length - 1], endpoints[endpoints.length - 1]));
        if (nearEnd > TOLERANCE_MM) {
            const retrace = returnPass.slice();
            if (dist(points[points.length - 1], retrace[0]) > TOLERANCE_MM) retrace.reverse();
            if (dist(points[points.length - 1], retrace[0]) > TOLERANCE_MM) fail("liner_extension_unsafe");
            retrace.slice(1).forEach(point => points.push(point));
        }
        const ordered = endpoints.slice();
        if (dist(points[points.length - 1], ordered[0]) > TOLERANCE_MM) ordered.reverse();
        if (dist(points[points.length - 1], ordered[0]) > TOLERANCE_MM) fail("liner_extension_unsafe");
        ordered.slice(1).forEach(point => points.push(point));
        return points;
    }

    function resolveSawn(explicit, boundary) {
        if (explicit == null) return boundary;
        return Boolean(explicit) && boundary;
    }

    function boardEdge(start, end, board) {
        if (!board) return false;
        const sides = [
            [0, num(board.minX)],
            [0, num(board.maxX)],
            [1, num(board.minY)],
            [1, num(board.maxY)],
        ];
        return sides.some(([axis, value]) => (
            Math.abs(start[axis] - value) <= BOARD_EDGE_TOLERANCE_MM
            && Math.abs(end[axis] - value) <= BOARD_EDGE_TOLERANCE_MM
        ));
    }

    function transformDirection(direction, mirrored, quarterTurns, width, height) {
        const origin = transformPoint([0, 0], mirrored, quarterTurns, width, height);
        const moved = transformPoint(direction, mirrored, quarterTurns, width, height);
        return [moved[0] - origin[0], moved[1] - origin[1]];
    }

    function faceEdge(polygon, point, direction) {
        const length = Math.hypot(direction[0], direction[1]) || 1;
        const unit = [direction[0] / length, direction[1] / length];
        let best = null;
        let bestScore = -1;
        polygon.forEach((start, index) => {
            const end = polygon[(index + 1) % polygon.length];
            if (pointSegDist(point, start, end) > TOLERANCE_MM) return;
            const normal = leftNormal(start, end);
            const score = Math.abs((normal[0] * unit[0]) + (normal[1] * unit[1]));
            if (score > bestScore) {
                best = [start, end];
                bestScore = score;
            }
        });
        return best;
    }

    function sawnBoundaryEnds(piece, linerPiece, board) {
        if (!board) return null;
        const prepared = preparedReference(
            linerPiece,
            piece.liner_reference_side,
            piece.liner_start_cm,
            piece.liner_length_cm
        );
        const polygon = placedPolygonMm(piece);
        const width = linerPiece.widthCm * 10;
        const height = linerPiece.lengthCm * 10;
        const mirrored = Boolean(piece.corner_mirrored);
        const turns = pieceQuarterTurns(piece);
        function endSawn(atStart, boundary) {
            if (!boundary) return false;
            const clipped = prepared.clipped;
            const origin = atStart ? clipped[0] : clipped[clipped.length - 1];
            const toward = atStart ? clipped[1] : clipped[clipped.length - 2];
            const direction = transformDirection(
                [origin[0] - toward[0], origin[1] - toward[1]],
                mirrored,
                turns,
                width,
                height
            );
            const placed = placeLocalPath(piece, linerPiece, [origin])[0];
            const edge = faceEdge(polygon, placed, direction);
            if (!edge) return true;
            return !boardEdge(edge[0], edge[1], board);
        }
        return {
            startSawn: endSawn(true, prepared.boundaryStart),
            endSawn: endSawn(false, prepared.boundaryEnd),
        };
    }

    function spanCutterLines(clipped, options) {
        const extendStart = Boolean(options.extendStart);
        const extendEnd = Boolean(options.extendEnd);
        const radius = num(options.radius);
        const trimStart = extendStart ? 0 : radius;
        const trimEnd = extendEnd ? 0 : radius;
        if (polylineLength(clipped) + TOLERANCE_MM < trimStart + trimEnd) {
            fail("liner_flat_end_unmachinable");
        }
        return options.centers.map(center => {
            let line = offsetPolyline(clipped, num(options.offsetMm) + center, options.sign);
            if (trimStart) line = subpolyline(line, trimStart, polylineLength(line));
            if (trimEnd) line = subpolyline(line, 0, polylineLength(line) - trimEnd);
            if (line.length < 2) fail("liner_flat_end_unmachinable");
            if (extendStart || extendEnd) {
                const obstacles = options.obstacles;
                line = extendCenterline(line, radius, options.polygon, {
                    start: extendStart,
                    end: extendEnd,
                    startExtension: extendStart && obstacles && obstacles.length
                        ? safeLineExtension(line, options.polygon, radius, obstacles, true)
                        : null,
                    endExtension: extendEnd && obstacles && obstacles.length
                        ? safeLineExtension(line, options.polygon, radius, obstacles, false)
                        : null,
                });
            }
            return line;
        });
    }

    function toolpathMm(piece, side, offsetCm, widthCm, cutterDiameterMm, startCm, lengthCm, ends) {
        const error = validationCode(piece, side, offsetCm, widthCm);
        if (error) fail(error);
        const widthMm = num(widthCm) * 10;
        const diameterMm = num(cutterDiameterMm);
        const offsetMm = num(offsetCm) * 10;
        const kind = ends && ends.addonKind;
        const centers = cutterCenterOffsetsMm(widthMm, diameterMm, { kind, offsetMm });
        const edgeOversize = kind === "back_groove" && Math.abs(offsetMm) <= TOLERANCE_MM && widthMm + TOLERANCE_MM < diameterMm;
        const polygon = piecePolygonMm(piece);
        const prepared = preparedReference(piece, side, startCm, lengthCm);
        const sign = inwardSign(prepared.reference, polygon);
        const radius = diameterMm / 2;
        const startSawn = resolveSawn(ends && ends.startSawn, prepared.boundaryStart);
        const endSawn = resolveSawn(ends && ends.endSawn, prepared.boundaryEnd);
        const extendStart = prepared.boundaryStart;
        const extendEnd = prepared.boundaryEnd;
        const needsFlat = !startSawn || !endSawn;
        if (needsFlat && centers.length < 2 && !edgeOversize) fail("liner_flat_end_unmachinable");
        const lines = spanCutterLines(prepared.clipped, {
            sign,
            polygon,
            centers,
            offsetMm,
            radius,
            extendStart,
            extendEnd,
            obstacles: ends && ends.obstacles,
        });
        let path = [];
        lines.forEach((line, index) => {
            const sequence = index % 2 ? line.slice().reverse() : line.slice();
            if (path.length && dist(path[path.length - 1], sequence[0]) <= 1e-6) sequence.shift();
            sequence.forEach(point => path.push(point));
        });
        if (!startSawn) path = prependClosure(path, lines.map(line => line[0]));
        if (!endSawn) path = appendClosure(path, lines.map(line => line[line.length - 1]), lines[lines.length - 1]);
        if (edgeOversize && !rearGrooveOversizeSafe(lines, prepared.clipped, sign, polygon, offsetMm, widthMm, radius)) {
            fail("rear_groove_oversize_unsafe");
        }
        return path;
    }

    function nearestLineDistance(point, lines) {
        const distances = (lines || []).filter(line => line && line.length >= 2).map(line => {
            let best = Infinity;
            for (let index = 1; index < line.length; index += 1) {
                best = Math.min(best, pointSegDist(point, line[index - 1], line[index]));
            }
            return best;
        });
        return distances.length ? Math.min(...distances) : Infinity;
    }

    function rearGrooveOversizeSafe(lines, clipped, sign, polygon, offsetMm, widthMm, radius) {
        const near = offsetPolyline(clipped, offsetMm, sign);
        const far = offsetPolyline(clipped, offsetMm + widthMm, sign);
        const band = near.concat(far.slice().reverse());
        const samples = band.slice();
        for (let index = 1; index < band.length; index += 1) {
            samples.push([
                (band[index - 1][0] + band[index][0]) / 2,
                (band[index - 1][1] + band[index][1]) / 2,
            ]);
        }
        if (samples.some(point => nearestLineDistance(point, lines) > radius + TOLERANCE_MM)) return false;
        const gap = Math.max(1, TOLERANCE_MM * 4);
        return offsetPolyline(clipped, offsetMm + widthMm + gap, sign).every(point => {
            if (pointInPolygon(point, polygon)) {
                return nearestLineDistance(point, lines) > radius - TOLERANCE_MM;
            }
            return true;
        });
    }

    function segmentsCross(a, b, c, d) {
        function side(p, q, r) {
            return ((q[0] - p[0]) * (r[1] - p[1])) - ((q[1] - p[1]) * (r[0] - p[0]));
        }
        const ab = side(a, b, c) * side(a, b, d);
        const cd = side(c, d, a) * side(c, d, b);
        return ab < -1e-8 && cd < -1e-8;
    }

    function ringGapToSegment(ring, start, end) {
        return Math.min(
            ...ring.map(corner => pointSegDist(corner, start, end)),
            ...ring.map((corner, cornerIndex) => Math.min(
                pointSegDist(start, corner, ring[(cornerIndex + 1) % ring.length]),
                pointSegDist(end, corner, ring[(cornerIndex + 1) % ring.length])
            ))
        );
    }

    function pointInMaterial(point, outer, holes) {
        if (!pointInPolygon(point, outer)) return false;
        return !(holes || []).some(hole => pointInPolygon(point, hole));
    }

    function obstacleMaterial(obstacle) {
        const outer = obstacleRing(obstacle);
        const holes = obstacle && Array.isArray(obstacle.holes)
            ? obstacle.holes.filter(hole => Array.isArray(hole) && hole.length >= 3)
            : [];
        return { outer, holes };
    }

    function extensionConflictDetails(path, diameterMm, board, obstacles) {
        const radius = num(diameterMm) / 2;
        const blocks = obstacles || [];
        for (let index = 0; index < path.length - 1; index += 1) {
            const start = path[index];
            const end = path[index + 1];
            for (let obstacleIndex = 0; obstacleIndex < blocks.length; obstacleIndex += 1) {
                const obstacle = blocks[obstacleIndex];
                const material = obstacleMaterial(obstacle);
                if (material.outer.length < 3) continue;
                const boundaries = [material.outer].concat(material.holes);
                const minimumDistanceMm = Math.min(
                    ...boundaries.map(ring => ringGapToSegment(ring, start, end))
                );
                let rejectCondition = "";
                if (
                    pointInMaterial(start, material.outer, material.holes)
                    || pointInMaterial(end, material.outer, material.holes)
                ) {
                    rejectCondition = "endpoint_in_material";
                } else {
                    const crossing = boundaries.some(ring => ring.some((corner, cornerIndex) => segmentsCross(
                        start,
                        end,
                        corner,
                        ring[(cornerIndex + 1) % ring.length]
                    )));
                    if (crossing) rejectCondition = "segment_crosses_material_boundary";
                    else if (minimumDistanceMm < radius - TOLERANCE_MM) {
                        rejectCondition = "clearance_below_cutter_radius";
                    }
                }
                if (rejectCondition) {
                    return {
                        code: "liner_extension_hits_piece",
                        segmentIndex: index,
                        obstacleIndex,
                        start: start.slice(),
                        end: end.slice(),
                        minimumDistanceMm,
                        cutterRadiusMm: radius,
                        rejectionThresholdMm: radius - TOLERANCE_MM,
                        rejectCondition,
                        obstacle: obstacle && obstacle.diagnostic ? obstacle.diagnostic : null,
                    };
                }
            }
        }
        return null;
    }

    function extensionConflict(path, diameterMm, board, obstacles, onConflict) {
        void board; // Off-board extensions remain valid; obstacles own material clearance.
        const details = extensionConflictDetails(path, diameterMm, board, obstacles);
        if (details && typeof onConflict === "function") onConflict(details);
        return details ? details.code : "";
    }

    function obstacleRing(obstacle) {
        if (obstacle && Array.isArray(obstacle.polygon) && obstacle.polygon.length >= 3) {
            return obstacle.polygon;
        }
        const rect = obstacle || {};
        return [
            [num(rect.minX), num(rect.minY)],
            [num(rect.maxX), num(rect.minY)],
            [num(rect.maxX), num(rect.maxY)],
            [num(rect.minX), num(rect.maxY)],
        ];
    }

    function pieceQuarterTurns(piece) {
        if (!piece) return 0;
        if (Number.isInteger(piece.rotation_quarter_turns)) {
            return ((piece.rotation_quarter_turns % 4) + 4) % 4;
        }
        if (Number.isInteger(piece.corner_rotation_quarter_turns)) {
            return ((piece.corner_rotation_quarter_turns % 4) + 4) % 4;
        }
        return piece.rotated ? 1 : 0;
    }

    function samePlacedPiece(left, right) {
        if (!left || !right) return false;
        if (left === right) return true;
        if (left.id != null && right.id != null && String(left.id) !== "" && String(left.id) === String(right.id)) {
            return true;
        }
        const leftInstance = String(left.piece_instance_id || "").trim();
        const rightInstance = String(right.piece_instance_id || "").trim();
        if (leftInstance && leftInstance === rightInstance) return true;
        return Boolean(left.label)
            && String(left.label) === String(right.label || "")
            && Number(left.x) === Number(right.x)
            && Number(left.y) === Number(right.y);
    }

    function placementRingMm(piece) {
        const x = num(piece && piece.x) * 10;
        const y = num(piece && piece.y) * 10;
        const width = num(piece && piece.w) * 10;
        const height = num(piece && piece.h) * 10;
        if (!(width > 0) || !(height > 0)) return [];
        return [
            [x, y],
            [x + width, y],
            [x + width, y + height],
            [x, y + height],
        ];
    }

    function placedPolygonMm(piece) {
        const linerPiece = pieceFromRow(piece);
        const polygon = piecePolygonMm(linerPiece);
        if (!polygon) return [];
        const turns = pieceQuarterTurns(piece);
        const mirrored = Boolean(piece && piece.corner_mirrored);
        const originX = num(piece && piece.x) * 10;
        const originY = num(piece && piece.y) * 10;
        return polygon.map(point => {
            const placed = transformPoint(
                point,
                mirrored,
                turns,
                linerPiece.widthCm * 10,
                linerPiece.lengthCm * 10
            );
            return [placed[0] + originX, placed[1] + originY];
        });
    }

    function obstaclePolygonMm(piece) {
        return obstacleGeometryMm(piece).outer;
    }

    function obstacleGeometryMm(piece) {
        // Persisted usable-sheet geometry is already placed and rotated. Preserve
        // its holes: a nested door may safely machine inside a Glass opening.
        const outer = piece && piece.geometry && piece.geometry.outer;
        if (Array.isArray(outer) && outer.length >= 3) {
            const holes = Array.isArray(piece.geometry.holes)
                ? piece.geometry.holes.filter(hole => Array.isArray(hole) && hole.length >= 3)
                    .map(hole => hole.map(point => [num(point[0]), num(point[1])]))
                : [];
            return {
                outer: outer.map(point => [num(point[0]), num(point[1])]),
                holes,
                source: "persisted_geometry",
            };
        }
        const type = String((piece && piece.piece_type) || "Regular");
        // Regular doors: the optimizer/DXF placement box is authoritative. Parametric
        // width_cm without the matching rotation flag can invent an oversized ring
        // that falsely collides with a kerf-clear liner extension on a neighbour.
        if (type !== CLIPPED && type !== L_SHAPED) {
            const ring = placementRingMm(piece);
            if (ring.length >= 3) {
                const originX = num(piece && piece.x) * 10;
                const originY = num(piece && piece.y) * 10;
                const glassHole = piece && piece.glass_hole_local_mm;
                const holes = type === "Glass" && Array.isArray(glassHole) && glassHole.length >= 3
                    ? [glassHole.map(point => [
                        originX + num(point[0]),
                        originY + num(point[1]),
                    ])]
                    : [];
                return { outer: ring, holes, source: holes.length ? "placement_with_glass_hole" : "placement_box" };
            }
        }
        return { outer: placedPolygonMm(piece), holes: [], source: "placed_parametric_polygon" };
    }

    function sheetObstaclesMm(sheet, hostPiece) {
        return ((sheet && sheet.pieces) || [])
            .filter(piece => !samePlacedPiece(piece, hostPiece))
            .map(piece => {
                const geometry = obstacleGeometryMm(piece);
                const diagnostic = {
                    pieceId: piece && piece.id,
                    label: String((piece && piece.label) || ""),
                    positionCm: {
                        x: num(piece && piece.x),
                        y: num(piece && piece.y),
                        w: num(piece && piece.w),
                        h: num(piece && piece.h),
                    },
                    geometrySource: geometry.source || "fallback_rectangle",
                };
                if (geometry.outer.length >= 3) {
                    return {
                        polygon: geometry.outer,
                        holes: geometry.holes,
                        diagnostic,
                    };
                }
                return {
                    minX: num(piece && piece.x) * 10,
                    minY: num(piece && piece.y) * 10,
                    maxX: (num(piece && piece.x) + num(piece && piece.w)) * 10,
                    maxY: (num(piece && piece.y) + num(piece && piece.h)) * 10,
                    diagnostic,
                };
            });
    }

    function transformPoint(point, mirrored, quarterTurns, width, height) {
        let x = point[0];
        let y = point[1];
        let boxWidth = width;
        let boxHeight = height;
        if (mirrored) x = boxWidth - x;
        const turns = ((Number(quarterTurns) % 4) + 4) % 4;
        for (let index = 0; index < turns; index += 1) {
            const nextX = boxHeight - y;
            y = x;
            x = nextX;
            const swap = boxWidth;
            boxWidth = boxHeight;
            boxHeight = swap;
        }
        return [x, y];
    }

    function roundMm(value) {
        return Math.round(value * 1000) / 1000;
    }

    function linerView(piece, spec) {
        return Object.assign({}, piece, {
            liner_reference_side: spec.side,
            liner_offset_cm: spec.offsetCm,
            liner_width_cm: spec.widthCm,
            liner_start_cm: spec.startCm,
            liner_length_cm: spec.lengthCm,
        });
    }

    function generateToolpath(options) {
        const spec = options || {};
        const ends = Object.assign({}, spec.ends || {}, {
            addonKind: spec.type || spec.kind || (spec.ends && spec.ends.addonKind) || "",
        });
        return toolpathMm(
            spec.piece,
            spec.referenceSide,
            spec.offsetCm,
            spec.widthCm,
            spec.cutterDiameterMm,
            spec.startCm,
            spec.lengthCm,
            ends
        );
    }

    function buildMachiningOverlay(piece, spec, mode) {
        if (!piece || !spec) return null;
        const kind = String(spec.kind || "liner");
        const layer = String(spec.layer || "Liner");
        const overlays = Array.isArray(piece.overlays) ? piece.overlays : [];
        const toolpath = mode === "toolpath";
        if (mode !== "visual") {
            if (overlays.some(overlay => overlay && overlay.kind === kind)) return null;
            if (piece.geometry && Array.isArray(piece.geometry.outer) && overlays.length) return null;
        }
        const side = String(spec.side || "").trim();
        if (!side || !(num(spec.widthCm) > 0)) return null;
        const host = linerView(piece, spec);
        const linerPiece = pieceFromRow(host);
        let local;
        try {
            if (toolpath) {
                const mapped = piece.tool_diameters && piece.tool_diameters[kind];
                const mappedDiameter = Number(mapped);
                const diameter = Number.isFinite(mappedDiameter) && mappedDiameter > 0
                    ? mappedDiameter
                    : num(piece.kerf_mm);
                if (!(diameter > TOLERANCE_MM)) {
                    return { kind, layer, synthetic: true, error: "cutter_diameter_invalid" };
                }
                const ends = piece.board ? sawnBoundaryEnds(host, linerPiece, piece.board) : {};
                const sheetObstacles = piece.machining_obstacles || piece.obstacles;
                if (sheetObstacles && sheetObstacles.length) {
                    ends.obstacles = sheetObstaclesToLocal(piece, linerPiece, sheetObstacles);
                }
                local = generateToolpath({
                    type: kind,
                    piece: linerPiece,
                    referenceSide: side,
                    offsetCm: spec.offsetCm,
                    widthCm: spec.widthCm,
                    startCm: spec.startCm,
                    lengthCm: spec.lengthCm,
                    cutterDiameterMm: diameter,
                    ends,
                });
            } else if (kind === "recessed_handle_cutout") {
                local = regionPolygonMm(
                    linerPiece,
                    side,
                    spec.offsetCm,
                    spec.widthCm,
                    spec.startCm,
                    spec.lengthCm
                );
            } else {
                local = centerlineMm(
                    linerPiece,
                    side,
                    spec.offsetCm,
                    spec.widthCm,
                    spec.startCm,
                    spec.lengthCm
                );
            }
        } catch (error) {
            return {
                kind,
                layer,
                synthetic: true,
                error: error.code || "liner_extension_unsafe",
            };
        }
        return {
            kind,
            layer,
            synthetic: true,
            geometry: {
                schema_version: 1,
                unit: "mm",
                coordinate_space: "usable_sheet",
                closed: !toolpath && kind === "recessed_handle_cutout",
                toolpath,
                path: placeLocalPath(piece, linerPiece, local),
            },
        };
    }

    function placeLocalPath(piece, linerPiece, local) {
        const turns = pieceQuarterTurns(piece);
        const mirrored = Boolean(piece.corner_mirrored);
        const originX = num(piece.x) * 10;
        const originY = num(piece.y) * 10;
        return local.map(point => {
            const placed = transformPoint(
                point,
                mirrored,
                turns,
                linerPiece.widthCm * 10,
                linerPiece.lengthCm * 10
            );
            return [roundMm(placed[0] + originX), roundMm(placed[1] + originY)];
        });
    }

    function linerSpec(piece) {
        return {
            kind: "liner",
            layer: "Liner",
            side: piece && piece.liner_reference_side,
            offsetCm: piece && piece.liner_offset_cm,
            widthCm: piece && piece.liner_width_cm,
            startCm: piece && piece.liner_start_cm,
            lengthCm: piece && piece.liner_length_cm,
        };
    }

    function visualCenterline(piece) {
        return buildMachiningOverlay(piece, linerSpec(piece), "visual");
    }

    function centerlineOverlay(piece) {
        return buildMachiningOverlay(piece, linerSpec(piece), "centerline");
    }

    function syntheticOverlay(piece) {
        return buildMachiningOverlay(piece, linerSpec(piece), "toolpath");
    }

    function contourNotchFromOrder(frm, row, deductEdgeThickness) {
        const source = row || {};
        const deduct = arguments.length >= 3
            ? deductEdgeThickness
            : resolvedDeductEdgeThickness(frm);
        const banding = window.AlmdinaMultiEdgeBanding;
        const calculated = banding && typeof banding.calculate === "function"
            ? banding.calculate(frm, source, { deductEdgeThickness: deduct })
            : null;
        const sides = (calculated && calculated.sides) || {};
        const thickness = {};
        ["long_right", "long_left", "width_top", "width_bottom"].forEach(side => {
            thickness[side] = sides[side] && sides[side].selected ? num(sides[side].thickness) : 0;
        });
        const typeName = source.edge_type || (frm && frm.doc && frm.doc.default_edge_type) || "";
        let inner = null;
        if (!Number(source.edge_break)) inner = 0;
        else if (banding && typeof banding.thicknessForType === "function") {
            inner = banding.thicknessForType(frm, typeName);
        }
        return contourNotchCm({
            pieceType: source.piece_type,
            notchWidthCm: source.clipped_corner_width_cm,
            notchLengthCm: source.clipped_corner_length_cm,
            position: source.clipped_corner_position,
            sideThicknessMm: thickness,
            edgeBreak: Boolean(Number(source.edge_break)),
            innerMm: inner,
            deductEdgeThickness: deduct,
        });
    }

    function summary(row) {
        const parsed = parseDoorLiners(row);
        if (!parsed.enabled || !parsed.liners.length) return "";
        const piece = pieceFromRow(row);
        if (parsed.liners.length === 1) {
            const spec = parsed.liners[0];
            return `${sideLabel(spec.side, piece.pieceType)} · ${num(spec.offsetCm)} / ${num(parsed.widthCm)} سم`;
        }
        return `${parsed.liners.length} · ${Math.round(num(parsed.widthCm) * 100) / 10} ${__("mm")}`;
    }

    function linerFaceValue(value) {
        const text = String(value == null ? "" : value).trim().toLowerCase();
        return text === "front" || text === "back" ? text : null;
    }

    function allocateLinerId(existing) {
        let used = 0;
        (existing || []).forEach(id => {
            const match = String(id || "").trim().match(/^liner_(\d+)$/);
            if (match) used = Math.max(used, Number(match[1]));
        });
        return `liner_${used + 1}`;
    }

    function parseDoorLiners(row) {
        const enabled = Boolean(num(row && row.extra_liner));
        const raw = row && row.liner_specs_json;
        if (raw && String(raw).trim()) {
            try {
                const data = JSON.parse(raw);
                const items = Array.isArray(data && data.liners) ? data.liners : [];
                const liners = items.map((item, index) => ({
                    id: String((item && (item.id || item.liner_id)) || (index === 0 ? "liner_1" : allocateLinerId(["liner_1"]))).trim(),
                    side: String((item && (item.side || item.reference_side)) || "").trim(),
                    offsetCm: num(item && (item.offset_cm != null ? item.offset_cm : item.offsetCm)),
                    startCm: num(item && (item.start_cm != null ? item.start_cm : item.startCm)),
                    lengthCm: num(item && (item.length_cm != null ? item.length_cm : item.lengthCm)),
                }));
                if (enabled && liners.length) {
                    const widthCm = data.width_cm != null ? num(data.width_cm) : num(row && row.liner_width_cm);
                    return { enabled: true, widthCm, liners, face: linerFaceValue(data.face) };
                }
            } catch (error) {
                /* fall through to scalar fields */
            }
        }
        if (!enabled) return { enabled: false, widthCm: 0, liners: [], face: null };
        return {
            enabled: true,
            widthCm: num(row && row.liner_width_cm),
            face: null,
            liners: [{
                id: "liner_1",
                side: String((row && row.liner_reference_side) || "").trim(),
                offsetCm: num(row && row.liner_offset_cm),
                startCm: num(row && row.liner_start_cm),
                lengthCm: num(row && row.liner_length_cm),
            }],
        };
    }

    function doorLinerFace(row) {
        return linerFaceValue(parseDoorLiners(row).face);
    }

    function serializeDoorLiners(payload) {
        if (!payload || !payload.enabled || !(payload.liners || []).length) return "";
        const body = {
            width_cm: num(payload.widthCm),
        };
        const face = linerFaceValue(payload.face);
        if (face) body.face = face;
        body.liners = payload.liners.map(spec => ({
            id: spec.id,
            side: spec.side,
            offset_cm: num(spec.offsetCm),
            start_cm: num(spec.startCm),
            length_cm: num(spec.lengthCm),
        }));
        return JSON.stringify(body);
    }

    function millRegionsConnected(first, second) {
        if (!first || first.length < 3 || !second || second.length < 3) return false;
        if (first.some(point => pointInPolygon(point, second))) return true;
        if (second.some(point => pointInPolygon(point, first))) return true;
        for (let i = 0; i < first.length; i += 1) {
            const a = first[i];
            const b = first[(i + 1) % first.length];
            for (let j = 0; j < second.length; j += 1) {
                const c = second[j];
                const d = second[(j + 1) % second.length];
                if (segmentsCross(a, b, c, d)) return true;
                if (pointSegDist(a, c, d) <= TOLERANCE_MM || pointSegDist(c, a, b) <= TOLERANCE_MM) return true;
            }
        }
        return false;
    }

    function connectedLinerComponents(regions) {
        const remaining = new Set(regions.map((_item, index) => index));
        const components = [];
        while (remaining.size) {
            const seed = Math.min(...remaining);
            const group = [seed];
            remaining.delete(seed);
            const queue = [seed];
            while (queue.length) {
                const current = queue.pop();
                Array.from(remaining).forEach(other => {
                    if (!millRegionsConnected(regions[current], regions[other])) return;
                    remaining.delete(other);
                    group.push(other);
                    queue.push(other);
                });
            }
            components.push(group.sort((a, b) => a - b));
        }
        return components;
    }

    function pointDeepInside(point, polygon, marginMm) {
        if (!pointInPolygon(point, polygon, TOLERANCE_MM)) return false;
        return boundaryDistance(point, polygon) > Math.max(marginMm, TOLERANCE_MM);
    }

    function regionAlreadyMilled(region, covered, marginMm) {
        if (!region || region.length < 3 || !(covered || []).length) return false;
        const inflate = Math.max(marginMm, TOLERANCE_MM);
        const minX = Math.min(...region.map(point => point[0]));
        const maxX = Math.max(...region.map(point => point[0]));
        const minY = Math.min(...region.map(point => point[1]));
        const maxY = Math.max(...region.map(point => point[1]));
        const step = Math.max(inflate, 2);
        for (let y = minY + step / 2; y <= maxY + 1e-9; y += step) {
            for (let x = minX + step / 2; x <= maxX + 1e-9; x += step) {
                const point = [x, y];
                if (!pointInPolygon(point, region, TOLERANCE_MM)) continue;
                if (!covered.some(previous => pointInPolygon(point, previous, inflate))) return false;
            }
        }
        return true;
    }

    function clipPassAgainstCovered(line, covered, keepMarginMm) {
        if (!line || line.length < 2 || !(covered || []).length) return line && line.length >= 2 ? [line.map(point => point.slice())] : [];
        const length = polylineLength(line);
        if (!(length > TOLERANCE_MM)) return [];
        const step = Math.min(1, Math.max(length / 64, TOLERANCE_MM * 4));
        const samples = [];
        for (let cursor = 0; cursor <= length + 1e-9; cursor = Math.min(length, cursor + step)) {
            const point = pointAlong(line, Math.min(cursor, length)).point;
            const inside = covered.some(region => pointDeepInside(point, region, keepMarginMm));
            samples.push({ point, inside });
            if (cursor >= length) break;
        }
        const runs = [];
        let current = [];
        samples.forEach(sample => {
            if (sample.inside) {
                if (current.length >= 2) runs.push(current);
                current = [];
                return;
            }
            if (current.length && dist(current[current.length - 1], sample.point) <= TOLERANCE_MM) return;
            current.push(sample.point);
        });
        if (current.length >= 2) runs.push(current);
        return runs;
    }

    function chainCutterLines(lines) {
        const path = [];
        (lines || []).forEach((line, index) => {
            if (!line || line.length < 2) return;
            const sequence = index % 2 ? line.slice().reverse() : line.slice();
            if (path.length && dist(path[path.length - 1], sequence[0]) <= 1e-6) sequence.shift();
            sequence.forEach(point => path.push(point));
        });
        return path;
    }

    function segmentDirection(start, end) {
        const dx = end[0] - start[0];
        const dy = end[1] - start[1];
        const length = hypot(dx, dy);
        if (length <= TOLERANCE_MM) return null;
        return [dx / length, dy / length];
    }

    function segmentInwardSign(start, end, polygon) {
        const normal = leftNormal(start, end);
        const midpoint = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
        const probe = [midpoint[0] + normal[0], midpoint[1] + normal[1]];
        return pointInPolygon(probe, polygon) ? 1 : -1;
    }

    function reverseSpan(span) {
        return {
            start: span.end,
            end: span.start,
            startBoundary: span.endBoundary,
            endBoundary: span.startBoundary,
            startSawn: span.endSawn,
            endSawn: span.startSawn,
        };
    }

    function axisRectangle(points) {
        const ring = (points || []).slice();
        if (ring.length >= 2 && dist(ring[0], ring[ring.length - 1]) <= TOLERANCE_MM) ring.pop();
        if (ring.length !== 4) return null;
        const xs = ring.map(point => point[0]);
        const ys = ring.map(point => point[1]);
        const bounds = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
        if (bounds[2] - bounds[0] <= TOLERANCE_MM || bounds[3] - bounds[1] <= TOLERANCE_MM) return null;
        for (let index = 0; index < ring.length; index += 1) {
            const end = ring[(index + 1) % ring.length];
            if (Math.abs(ring[index][0] - end[0]) > TOLERANCE_MM && Math.abs(ring[index][1] - end[1]) > TOLERANCE_MM) {
                return null;
            }
        }
        return bounds;
    }

    function bandProtrusions(bounds, overlap) {
        const directions = [];
        if (bounds[0] < overlap[0] - TOLERANCE_MM) directions.push("left");
        if (bounds[2] > overlap[2] + TOLERANCE_MM) directions.push("right");
        if (bounds[1] < overlap[1] - TOLERANCE_MM) directions.push("up");
        if (bounds[3] > overlap[3] + TOLERANCE_MM) directions.push("down");
        return directions;
    }

    function signToward(start, end, target) {
        const normal = leftNormal(start, end);
        const midpoint = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
        const toward = [target[0] - midpoint[0], target[1] - midpoint[1]];
        return (normal[0] * toward[0]) + (normal[1] * toward[1]) >= 0 ? 1 : -1;
    }

    function regionLCornerSpan(piece, items, indices, widthCm, endsByIndex) {
        const bands = [];
        const polygon = piecePolygonMm(piece);
        for (let cursor = 0; cursor < indices.length; cursor += 1) {
            const index = indices[cursor];
            const spec = items[index];
            const offset = num(spec.offsetCm != null ? spec.offsetCm : spec.offset_cm);
            if (!Number.isFinite(offset)) return null;
            let reference;
            try {
                reference = preparedReference(piece, spec.side, spec.startCm, spec.lengthCm);
                if (!reference.clipped || reference.clipped.length !== 2) return null;
                const edgeSign = inwardSign(reference.reference, polygon);
                const near = offsetPolyline(reference.clipped, offset * 10, edgeSign);
                const far = offsetPolyline(reference.clipped, (offset + num(widthCm)) * 10, edgeSign);
                const region = near.concat(far.slice().reverse());
                const bounds = axisRectangle(region);
                if (!bounds || near.length !== 2 || far.length !== 2) return null;
                const ends = endsByIndex && endsByIndex[index];
                bands.push({
                    near,
                    bounds,
                    startBoundary: reference.boundaryStart,
                    endBoundary: reference.boundaryEnd,
                    startSawn: ends ? ends.startSawn : null,
                    endSawn: ends ? ends.endSawn : null,
                });
            } catch (error) {
                return null;
            }
        }
        const first = bands[0];
        const second = bands[1];
        const overlap = [
            Math.max(first.bounds[0], second.bounds[0]),
            Math.max(first.bounds[1], second.bounds[1]),
            Math.min(first.bounds[2], second.bounds[2]),
            Math.min(first.bounds[3], second.bounds[3]),
        ];
        if (overlap[2] - overlap[0] <= TOLERANCE_MM || overlap[3] - overlap[1] <= TOLERANCE_MM) return null;
        const firstArms = bandProtrusions(first.bounds, overlap);
        const secondArms = bandProtrusions(second.bounds, overlap);
        if (firstArms.length !== 1 || secondArms.length !== 1) return null;
        const horizontal = { left: true, right: true };
        if (Boolean(horizontal[firstArms[0]]) === Boolean(horizontal[secondArms[0]])) return null;
        const shared = [];
        first.near.forEach((firstPoint, firstIndex) => {
            second.near.forEach((secondPoint, secondIndex) => {
                if (dist(firstPoint, secondPoint) <= TOLERANCE_MM) shared.push([firstIndex, secondIndex, firstPoint]);
            });
        });
        if (shared.length !== 1) return null;
        const firstCorner = shared[0][0];
        const secondCorner = shared[0][1];
        const corner = shared[0][2];
        const arms = firstArms.concat(secondArms);
        const armX = arms.includes("left") ? overlap[2] : overlap[0];
        const armY = arms.includes("up") ? overlap[3] : overlap[1];
        if (dist(corner, [armX, armY]) > TOLERANCE_MM) return null;

        function oriented(band, cornerIndex) {
            if (cornerIndex === 1) {
                return {
                    start: band.near[0],
                    end: band.near[1],
                    startBoundary: band.startBoundary,
                    endBoundary: band.endBoundary,
                    startSawn: band.startSawn,
                    endSawn: band.endSawn,
                };
            }
            return {
                start: band.near[1],
                end: band.near[0],
                startBoundary: band.endBoundary,
                endBoundary: band.startBoundary,
                startSawn: band.endSawn,
                endSawn: band.startSawn,
            };
        }

        let lead = oriented(first, firstCorner);
        let trail = reverseSpan(oriented(second, secondCorner));
        let clipped = [lead.start, corner, trail.end];
        if (clipped[2][0] < clipped[0][0] || (clipped[2][0] === clipped[0][0] && clipped[2][1] < clipped[0][1])) {
            const swappedLead = reverseSpan(trail);
            trail = reverseSpan(lead);
            lead = swappedLead;
            clipped = [lead.start, corner, trail.end];
        }
        const center = [(overlap[0] + overlap[2]) / 2, (overlap[1] + overlap[3]) / 2];
        const sign = signToward(clipped[0], clipped[1], center);
        if (signToward(clipped[1], clipped[2], center) !== sign) return null;
        const firstDirection = segmentDirection(clipped[0], clipped[1]);
        const secondDirection = segmentDirection(clipped[1], clipped[2]);
        if (!firstDirection || !secondDirection) return null;
        const dot = Math.abs((firstDirection[0] * secondDirection[0]) + (firstDirection[1] * secondDirection[1]));
        if (dot > 1e-6) return null;
        const obstacles = (endsByIndex || []).map(ends => ends && ends.obstacles).find(value => value && value.length) || null;
        return {
            clipped,
            offsetCm: 0,
            widthCm,
            sign,
            polygon,
            boundaryStart: lead.startBoundary,
            boundaryEnd: trail.endBoundary,
            startSawn: lead.startSawn,
            endSawn: trail.endSawn,
            obstacles,
        };
    }

    function lCornerSpan(piece, items, indices, widthCm, endsByIndex) {
        const regionSpan = regionLCornerSpan(piece, items, indices, widthCm, endsByIndex);
        if (regionSpan) return regionSpan;
        const prepared = [];
        const offsets = [];
        for (let cursor = 0; cursor < indices.length; cursor += 1) {
            const index = indices[cursor];
            const spec = items[index];
            const offset = num(spec.offsetCm);
            if (!Number.isFinite(offset)) return null;
            let reference;
            try {
                reference = preparedReference(piece, spec.side, spec.startCm, spec.lengthCm);
            } catch (error) {
                return null;
            }
            if (!reference.clipped || reference.clipped.length !== 2) return null;
            const ends = endsByIndex && endsByIndex[index];
            prepared.push({
                start: reference.clipped[0],
                end: reference.clipped[1],
                startBoundary: reference.boundaryStart,
                endBoundary: reference.boundaryEnd,
                startSawn: ends ? ends.startSawn : null,
                endSawn: ends ? ends.endSawn : null,
            });
            offsets.push(offset);
        }
        if (Math.abs(offsets[0] - offsets[1]) * 10 > TOLERANCE_MM) return null;
        const joints = [[true, true], [true, false], [false, true], [false, false]];
        const matches = [];
        joints.forEach(joint => {
            const firstPoint = joint[0] ? prepared[0].start : prepared[0].end;
            const secondPoint = joint[1] ? prepared[1].start : prepared[1].end;
            if (dist(firstPoint, secondPoint) <= TOLERANCE_MM) matches.push(joint);
        });
        if (matches.length !== 1) return null;
        const firstAtStart = matches[0][0];
        const secondAtStart = matches[0][1];
        let lead = firstAtStart ? reverseSpan(prepared[0]) : prepared[0];
        let trail = secondAtStart ? prepared[1] : reverseSpan(prepared[1]);
        if (dist(lead.end, trail.start) > TOLERANCE_MM) return null;
        let clipped = [lead.start, lead.end, trail.end];
        if (clipped[2][0] < clipped[0][0] || (clipped[2][0] === clipped[0][0] && clipped[2][1] < clipped[0][1])) {
            const reversedLead = reverseSpan(trail);
            trail = reverseSpan(lead);
            lead = reversedLead;
            clipped = [lead.start, lead.end, trail.end];
        }
        const polygon = piecePolygonMm(piece);
        const firstDirection = segmentDirection(clipped[0], clipped[1]);
        const secondDirection = segmentDirection(clipped[1], clipped[2]);
        if (!firstDirection || !secondDirection) return null;
        const dot = Math.abs((firstDirection[0] * secondDirection[0]) + (firstDirection[1] * secondDirection[1]));
        if (dot > 1e-6) return null;
        const inward = segmentInwardSign(clipped[0], clipped[1], polygon);
        if (segmentInwardSign(clipped[1], clipped[2], polygon) !== inward) return null;
        const obstacles = (endsByIndex || []).map(ends => ends && ends.obstacles).find(value => value && value.length) || null;
        return {
            clipped,
            offsetCm: offsets[0],
            widthCm,
            sign: inward,
            polygon,
            boundaryStart: lead.startBoundary,
            boundaryEnd: trail.endBoundary,
            startSawn: lead.startSawn,
            endSawn: trail.endSawn,
            obstacles,
        };
    }

    function joinedLToolpathMm(piece, items, indices, widthCm, cutterDiameterMm, endsByIndex) {
        const span = lCornerSpan(piece, items, indices, widthCm, endsByIndex);
        if (!span) return null;
        let centers;
        try {
            centers = cutterCenterOffsetsMm(num(widthCm) * 10, num(cutterDiameterMm));
        } catch (error) {
            return null;
        }
        const radius = num(cutterDiameterMm) / 2;
        const sawStart = resolveSawn(span.startSawn, span.boundaryStart);
        const sawEnd = resolveSawn(span.endSawn, span.boundaryEnd);
        if ((!sawStart || !sawEnd) && centers.length < 2) return null;
        let lines;
        try {
            lines = spanCutterLines(span.clipped, {
                sign: span.sign,
                polygon: span.polygon,
                centers,
                offsetMm: num(span.offsetCm) * 10,
                radius,
                extendStart: span.boundaryStart,
                extendEnd: span.boundaryEnd,
                obstacles: span.obstacles,
            });
        } catch (error) {
            return null;
        }
        if (lines.some(line => line.length < 3)) return null;
        let path = [];
        lines.forEach((line, index) => {
            const sequence = index % 2 ? line.slice().reverse() : line.slice();
            if (path.length && dist(path[path.length - 1], sequence[0]) <= 1e-6) sequence.shift();
            sequence.forEach(point => path.push(point));
        });
        if (!sawStart) path = prependClosure(path, lines.map(line => line[0]));
        if (!sawEnd) path = appendClosure(path, lines.map(line => line[line.length - 1]), lines[lines.length - 1]);
        return path.length >= 2 ? path : null;
    }

    function bandPolygon(reference, offsetMm, widthMm, sign) {
        const near = offsetPolyline(reference, offsetMm, sign);
        const far = offsetPolyline(reference, offsetMm + widthMm, sign);
        return near.concat(far.slice().reverse());
    }

    function mergedRegionPolygonsMm(piece, specs, widthCm) {
        const items = (specs || []).filter(Boolean).map(spec => ({
            side: spec.side,
            offsetCm: spec.offsetCm != null ? spec.offsetCm : spec.offset_cm,
            startCm: spec.startCm != null ? spec.startCm : spec.start_cm,
            lengthCm: spec.lengthCm != null ? spec.lengthCm : spec.length_cm,
        }));
        if (!items.length) return [];
        const regions = items.map(spec => regionPolygonMm(
            piece, spec.side, spec.offsetCm, widthCm, spec.startCm, spec.lengthCm
        ));
        if (items.length === 1) return regions;
        const consumed = new Set();
        const joined = new Map();
        connectedLinerComponents(regions).forEach(component => {
            if (component.length !== 2) return;
            const span = lCornerSpan(piece, items, component, widthCm, null);
            if (!span) return;
            joined.set(component[0], span);
            consumed.add(component[1]);
        });
        const polygons = [];
        items.forEach((_spec, index) => {
            if (consumed.has(index)) return;
            const span = joined.get(index);
            if (!span) {
                polygons.push(regions[index]);
                return;
            }
            polygons.push(bandPolygon(span.clipped, num(span.offsetCm) * 10, num(widthCm) * 10, span.sign));
        });
        return polygons;
    }

    function mergedToolpathsMm(piece, specs, widthCm, cutterDiameterMm, endsByIndex) {
        const items = (specs || []).filter(Boolean);
        if (!items.length) return [];
        const read = spec => ({
            side: spec.side,
            offsetCm: spec.offsetCm != null ? spec.offsetCm : spec.offset_cm,
            startCm: spec.startCm != null ? spec.startCm : spec.start_cm,
            lengthCm: spec.lengthCm != null ? spec.lengthCm : spec.length_cm,
        });
        if (items.length === 1) {
            const spec = read(items[0]);
            return [toolpathMm(
                piece,
                spec.side,
                spec.offsetCm,
                widthCm,
                cutterDiameterMm,
                spec.startCm,
                spec.lengthCm,
                endsByIndex && endsByIndex[0]
            )];
        }
        const regions = items.map(spec => {
            const item = read(spec);
            return regionPolygonMm(piece, item.side, item.offsetCm, widthCm, item.startCm, item.lengthCm);
        });
        const radius = num(cutterDiameterMm) / 2;
        const normalized = items.map(read);
        const paths = [];
        connectedLinerComponents(regions).forEach(component => {
            if (component.length === 2) {
                const joined = joinedLToolpathMm(
                    piece,
                    normalized,
                    component,
                    widthCm,
                    cutterDiameterMm,
                    endsByIndex
                );
                if (joined) {
                    paths.push(joined);
                    return;
                }
            }
            const covered = [];
            component.forEach(index => {
                const spec = read(items[index]);
                const ends = endsByIndex && endsByIndex[index];
                if (covered.length && regionAlreadyMilled(regions[index], covered, radius)) {
                    return;
                }
                if (!covered.length) {
                    paths.push(toolpathMm(
                        piece, spec.side, spec.offsetCm, widthCm, cutterDiameterMm,
                        spec.startCm, spec.lengthCm, ends
                    ));
                    covered.push(regions[index]);
                    return;
                }
                const generated = toolpathMm(
                    piece, spec.side, spec.offsetCm, widthCm, cutterDiameterMm,
                    spec.startCm, spec.lengthCm, Object.assign({}, ends || {}, { startSawn: true, endSawn: true })
                );
                const clipped = clipPassAgainstCovered(generated, covered, radius);
                clipped.forEach(run => {
                    if (run && run.length >= 2) paths.push(run);
                });
                covered.push(regions[index]);
            });
        });
        return paths.filter(path => path && path.length >= 2);
    }

    const VISUAL_POSE_TOLERANCE_MM = 0.75;

    function openDisplayRing(points) {
        const ring = [];
        (points || []).forEach(point => {
            if (!Array.isArray(point) || point.length < 2) return;
            ring.push([num(point[0]), num(point[1])]);
        });
        if (ring.length >= 2 && dist(ring[0], ring[ring.length - 1]) <= VISUAL_POSE_TOLERANCE_MM) {
            ring.pop();
        }
        return ring;
    }

    function displayAabb(points) {
        const xs = points.map(point => point[0]);
        const ys = points.map(point => point[1]);
        return {
            minX: Math.min(...xs),
            minY: Math.min(...ys),
            maxX: Math.max(...xs),
            maxY: Math.max(...ys),
        };
    }

    function translateDisplay(points, dx, dy) {
        return points.map(point => [point[0] + dx, point[1] + dy]);
    }

    function reflectDisplayHorizontal(points, centerX) {
        return points.map(point => [(2 * centerX) - point[0], point[1]]);
    }

    function reflectDisplayVertical(points, centerY) {
        return points.map(point => [point[0], (2 * centerY) - point[1]]);
    }

    function rotateDisplayPoint(point, pivot, angleDeg) {
        const x = point[0] - pivot[0];
        const y = point[1] - pivot[1];
        const rad = (Number(angleDeg) * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        return [pivot[0] + (x * cos) - (y * sin), pivot[1] + (x * sin) + (y * cos)];
    }

    function rotateDisplayRing(points, pivot, angleDeg) {
        return points.map(point => rotateDisplayPoint(point, pivot, angleDeg));
    }

    function displayRingsMatch(left, right) {
        if (left.length !== right.length) return false;
        return left.every((point, index) => (
            Math.abs(point[0] - right[index][0]) <= VISUAL_POSE_TOLERANCE_MM
            && Math.abs(point[1] - right[index][1]) <= VISUAL_POSE_TOLERANCE_MM
        ));
    }

    function poseDisplayPaths(piece, linerPiece, sheet, localPaths) {
        const angle = num(piece && piece.rotation_deg);
        const bounds = displayAabb(sheet);
        const pivot = [(bounds.minX + bounds.maxX) / 2, (bounds.minY + bounds.maxY) / 2];
        const base = Math.abs(angle) > 1e-6
            ? rotateDisplayRing(sheet, pivot, -angle)
            : sheet.map(point => point.slice());
        const baseBounds = displayAabb(base);
        const turns = pieceQuarterTurns(piece);
        const mirrored = Boolean(piece && piece.corner_mirrored);
        const width = linerPiece.widthCm * 10;
        const height = linerPiece.lengthCm * 10;
        let localOutline = piecePolygonMm(linerPiece);
        const pieceType = String((piece && piece.piece_type) || linerPiece.pieceType || "");
        if (pieceType === CLIPPED || pieceType === L_SHAPED) {
            localOutline = localOutline.map(point => transformPoint(point, mirrored, turns, width, height));
        }
        const outlineBounds = displayAabb(localOutline);
        const shiftX = baseBounds.minX - outlineBounds.minX;
        const shiftY = baseBounds.minY - outlineBounds.minY;
        const canonical = translateDisplay(localOutline, shiftX, shiftY);
        const centerX = (baseBounds.minX + baseBounds.maxX) / 2;
        const centerY = (baseBounds.minY + baseBounds.maxY) / 2;
        const candidates = [
            ["", canonical],
            ["h", reflectDisplayHorizontal(canonical, centerX)],
            ["v", reflectDisplayVertical(canonical, centerY)],
            ["hv", reflectDisplayVertical(reflectDisplayHorizontal(canonical, centerX), centerY)],
        ];
        const chosen = candidates.find(item => displayRingsMatch(item[1], base));
        if (!chosen) return [];
        return localPaths.map(local => {
            let shifted = translateDisplay(
                local.map(point => transformPoint(point, mirrored, turns, width, height)),
                shiftX,
                shiftY
            );
            if (chosen[0] === "h") shifted = reflectDisplayHorizontal(shifted, centerX);
            else if (chosen[0] === "v") shifted = reflectDisplayVertical(shifted, centerY);
            else if (chosen[0] === "hv") {
                shifted = reflectDisplayVertical(reflectDisplayHorizontal(shifted, centerX), centerY);
            }
            if (Math.abs(angle) > 1e-6) shifted = rotateDisplayRing(shifted, pivot, angle);
            return shifted;
        }).filter(path => path.length >= 2);
    }

    function visualDisplayOverlays(piece) {
        const outer = piece && piece.geometry && piece.geometry.outer;
        if (!Array.isArray(outer) || outer.length < 3) return [];
        if (String((piece && piece.piece_type) || "") === "Special") return [];
        const parsed = parseDoorLiners(piece);
        if (!parsed.enabled || !(num(parsed.widthCm) > 0)) return [];
        const specs = (parsed.liners || []).filter(item => String(item.side || "").trim());
        if (!specs.length) return [];
        const sheet = openDisplayRing(outer);
        if (sheet.length < 3) return [];
        const linerPiece = pieceFromRow(piece);
        let localPaths = [];
        try {
            localPaths = specs.map(spec => centerlineMm(
                linerPiece,
                spec.side,
                spec.offsetCm,
                parsed.widthCm,
                spec.startCm,
                spec.lengthCm
            )).filter(path => Array.isArray(path) && path.length >= 2);
        } catch (error) {
            return [];
        }
        if (!localPaths.length) return [];
        const posed = poseDisplayPaths(piece, linerPiece, sheet, localPaths);
        return posed.map(path => ({
            kind: "liner",
            layer: "Liner",
            synthetic: true,
            display_only: true,
            geometry_source: "parametric_visual",
            geometry: {
                schema_version: 1,
                unit: "mm",
                coordinate_space: "usable_sheet",
                closed: false,
                toolpath: false,
                path,
            },
        }));
    }

    window.AlmdinaLinerGeometry = Object.freeze({
        toleranceMm: TOLERANCE_MM,
        availableSides,
        normalizeSideSelection,
        sideFlagsForSelection,
        sideLabel,
        pieceFromRow,
        piecePolygonMm,
        edgePaths,
        visualEdgeMarkerPaths,
        edgeLengthMm,
        validationCode,
        stripPolygonMm,
        regionPolygonMm,
        regionReferenceMm,
        cutterCenterOffsetsMm,
        centerlineMm,
        centerRecessedHandle,
        toolpathMm,
        safeEndExtensionMm,
        sheetObstaclesToLocal,
        inverseTransformPoint,
        generateToolpath,
        buildMachiningOverlay,
        extensionConflict,
        extensionConflictDetails,
        pieceQuarterTurns,
        samePlacedPiece,
        placementRingMm,
        placedPolygonMm,
        obstaclePolygonMm,
        obstacleGeometryMm,
        sheetObstaclesMm,
        contourNotchCm,
        contourNotchFromOrder,
        deductEdgeThicknessEnabled,
        resolvedDeductEdgeThickness,
        whenDeductEdgeThickness,
        openWhenDeductEdgeThickness,
        reportDeductEdgeThicknessUnavailable,
        transformPoint,
        centerlineOverlay,
        visualCenterline,
        syntheticOverlay,
        summary,
        parseDoorLiners,
        doorLinerFace,
        linerFaceValue,
        serializeDoorLiners,
        allocateLinerId,
        mergedToolpathsMm,
        mergedRegionPolygonsMm,
        sawnBoundaryEnds,
        placeLocalPath,
        visualDisplayOverlays,
    });
})();
