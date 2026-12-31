(() => {
    "use strict";

    // Display engine: native SVG.
    // Chosen because the cutting-plan preview already uses SVG paths, no CDN is
    // required, pan/zoom map cleanly to a root transform, and session moves
    // attach to <g> transforms without inventing a second geometry model.

    const ACI = Object.freeze({
        1: "#ff0000",
        2: "#ffff00",
        3: "#00ff00",
        4: "#00ffff",
        5: "#0000ff",
        6: "#ff00ff",
        7: "#ffffff",
        8: "#808080",
    });

    function esc(value) {
        return frappe.utils.escape_html(String(value == null ? "" : value));
    }

    function frappeIcon(name) {
        if (window.frappe && frappe.utils && typeof frappe.utils.icon === "function") {
            return frappe.utils.icon(name, "sm", "", "", "currentColor", true);
        }
        return `<svg class="icon icon-sm abe-tool-icon" viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-${esc(name)}"></use></svg>`;
    }

    function toolButton(className, iconName, label, options) {
        const extra = options || {};
        const disabled = extra.disabled ? " disabled" : "";
        const pressed = extra.pressed == null ? "" : ` aria-pressed="${extra.pressed ? "true" : "false"}"`;
        const title = extra.title || label;
        const attrs = extra.attrs || "";
        const icon = extra.iconHtml || frappeIcon(iconName);
        return `<button type="button" class="alm-btn-secondary ${className} abe-tool-btn"${disabled}${pressed}${attrs} title="${esc(title)}" aria-label="${esc(label)}">${icon}</button>`;
    }

    function drawingsDirty(storeView) {
        return Boolean(
            (storeView && storeView.drawingsDirty)
            || (storeView && storeView.drawingView && storeView.drawingView.dirty)
        );
    }

    function saveStatusText(storeView) {
        const state = (storeView && storeView.saveState) || "clean";
        if (drawingsDirty(storeView) && state !== "saving" && state !== "failed" && state !== "conflict") {
            return __("Unsaved changes");
        }
        if (state === "dirty") return __("Unsaved changes");
        if (state === "saving") return __("Saving layout");
        if (state === "saved") return __("Layout saved");
        if (state === "failed") return __("Save failed. Your changes are still here.");
        if (state === "conflict") {
            const code = storeView && storeView.saveConflictCode;
            if (code === "version_conflict") {
                return __("A newer draft was saved. Your local edits are still here.");
            }
            if (code === "source_conflict") {
                return __("The source cutting plan data changed. Your local edits are still here.");
            }
            return __("This layout conflicts with another save or a changed source. Your changes are still here.");
        }
        return __("No unsaved changes");
    }

    function saveDisabled(storeView) {
        const state = (storeView && storeView.saveState) || "clean";
        if (!storeView || storeView.canSaveLayout === false || storeView.sourceOnly) return true;
        if (state === "saving") return true;
        if (drawingsDirty(storeView)) return false;
        return state === "saved" || state === "clean";
    }

    function saveTitle(storeView) {
        if (storeView && storeView.sourceOnly) {
            return __("This view shows the source plan. The saved draft is unchanged.");
        }
        if (storeView && storeView.canSaveLayout === false) {
            return __("You do not have permission to save this layout.");
        }
        if (drawingsDirty(storeView) && storeView.distributionDirty) {
            return `${__("Save layout and drawing")}. ${saveStatusText(storeView)}`;
        }
        if (drawingsDirty(storeView)) return __("Save drawing");
        return `${__("Save layout")}. ${saveStatusText(storeView)}`;
    }

    function copyPlanReady(storeView) {
        if (!storeView || storeView.createPlanInFlight || storeView.sourceOnly || storeView.canSaveLayout === false) {
            return false;
        }
        if (storeView.distributionDirty || drawingsDirty(storeView)) return true;
        if (Number(storeView.draftVersion) > 0) return true;
        return storeView.savedDrawingReady === true;
    }

    function pageActionsHtml(storeView) {
        const createDisabled = !copyPlanReady(storeView);
        const createTitle = !copyPlanReady(storeView)
            ? (
                storeView.sourceOnly
                    ? __("This view shows the source plan. The saved draft is unchanged.")
                    : (storeView.canSaveLayout === false
                        ? __("You do not have permission to save this layout.")
                        : __("Save a door drawing or the board distribution before copying the cutting plan."))
            )
            : ((storeView.distributionDirty || drawingsDirty(storeView))
                ? __("Unsaved edits are saved before the cutting plan is copied.")
                : __("Apply this layout as an unapproved edited cutting plan copy."));
        return `
            <div class="abe-page-actions" role="toolbar" aria-label="${esc(__("Board editor page actions"))}">
                ${toolButton("abe-save", "save", saveTitle(storeView), {
                    disabled: saveDisabled(storeView),
                    attrs: ` data-abe-save-state="${esc(storeView.saveState || "clean")}"`,
                })}
                <span class="abe-save-state" data-abe-save-state="${esc(storeView.saveState || "clean")}" data-abe-drawings-dirty="${drawingsDirty(storeView) ? "1" : "0"}" role="status">${esc(saveStatusText(storeView))}</span>
                ${toolButton("abe-create-plan", "copy", __("Apply to cutting plan"), {
                    disabled: createDisabled,
                    title: createTitle,
                })}
                ${toolButton("abe-review", "clipboard-check", __("Review distribution"), {
                    disabled: Boolean(storeView.reviewInFlight),
                    title: __("Review distribution"),
                })}
                ${toolButton("abe-back", "arrow-left", __("Back to order"))}
            </div>
        `;
    }

    function bindPageActions(host, handlers) {
        if (!host) return;
        const save = host.querySelector(".abe-save");
        const review = host.querySelector(".abe-review");
        const createPlan = host.querySelector(".abe-create-plan");
        const back = host.querySelector(".abe-back");
        if (save) save.onclick = () => handlers && handlers.saveDraft && handlers.saveDraft();
        if (review) review.onclick = () => handlers && handlers.reviewDraft && handlers.reviewDraft();
        if (createPlan) {
            createPlan.onclick = () => handlers && handlers.createPlanCopy && handlers.createPlanCopy();
        }
        if (back) back.onclick = () => handlers && handlers.onBack && handlers.onBack();
    }

    function renderPageActions(host, storeView, handlers) {
        if (!host) return null;
        host.innerHTML = pageActionsHtml(storeView || {});
        bindPageActions(host, handlers || {});
        return host;
    }

    function aciToCss(aci, fallback) {
        const key = Number(aci);
        if (Number.isFinite(key) && ACI[key]) return ACI[key];
        return fallback || "var(--alm-text, #172033)";
    }

    function layerColor(storeView, matchKey) {
        const layers = (storeView.projection && storeView.projection.layers) || [];
        const row = layers.find((layer) => String(layer.match_key) === String(matchKey));
        return aciToCss(row && row.aci_color, "var(--alm-text, #172033)");
    }

    function isCutPathPresentationElement(element) {
        // Presentation-only filter. Manufacturing CUT_PATH data stays in the
        // projection/session; the editor canvas never paints or hit-tests it.
        if (!element || typeof element !== "object") return false;
        if (String(element.kind || "").trim().toLowerCase() === "cut_path") return true;
        const role = String(element.layer_role || "").trim().toUpperCase();
        if (role === "CUT_PATH") return true;
        const matchKey = String(element.layer_match_key || "").trim().toUpperCase();
        if (matchKey === "CUT_PATH") return true;
        const original = String(element.layer_original_name || "").trim().toUpperCase();
        return original === "CUT_PATH";
    }

    function clickTargetKeepsSelection(target) {
        if (!target || typeof target.closest !== "function") return false;
        return Boolean(target.closest(
            "[data-piece-id], [data-piece-key], [data-abe-rotate-handle], [data-abe-angle-mirror], [data-board-drag], [data-sheet], [data-abe-drawing-path], [data-abe-drawing-measure], [data-abe-drawing-cursor]"
        ));
    }

    function marqueeBlockedTarget(target) {
        if (!target || typeof target.closest !== "function") return true;
        return Boolean(target.closest(
            "[data-piece-id], [data-piece-key], [data-abe-rotate-handle], [data-abe-angle-mirror], [data-board-drag], .abe-float-dock, .abe-canvas-tools, button, input, textarea, select, a"
        ));
    }

    function leftOuterEdgeMidpoint(points) {
        if (!Array.isArray(points) || points.length < 2) return null;
        let best = null;
        for (let index = 0; index < points.length; index += 1) {
            const a = points[index];
            const b = points[(index + 1) % points.length];
            const ax = Number(a[0]);
            const ay = Number(a[1]);
            const bx = Number(b[0]);
            const by = Number(b[1]);
            if (![ax, ay, bx, by].every(Number.isFinite)) continue;
            const dx = bx - ax;
            const dy = by - ay;
            const length = Math.hypot(dx, dy);
            if (length < 1e-6) continue;
            const midX = (ax + bx) * 0.5;
            const midY = (ay + by) * 0.5;
            const verticalness = Math.abs(dy) / length;
            const score = midX - (verticalness * 0.01);
            if (
                !best
                || score < best.score - 1e-9
                || (Math.abs(score - best.score) < 1e-9 && length > best.length)
            ) {
                best = { x: midX, y: midY, score, length };
            }
        }
        return best;
    }

    function lCornerMirrorControlSvg(session, sessionPiece, framePoints, scale) {
        if (!sessionPiece || String(sessionPiece.piece_type || "") !== "L-Shaped Corner") return "";
        if (sessionPiece.distribution === "excluded" || !sessionPiece.editable) return "";
        const TG = window.AlmdinaBoardEditor && window.AlmdinaBoardEditor.TransformGeometry;
        if (!TG || typeof TG.angleMirrorEligibility !== "function") return "";
        const eligibility = TG.angleMirrorEligibility(session, sessionPiece.piece_key);
        if (!eligibility || !eligibility.allowed) return "";
        const anchor = leftOuterEdgeMidpoint(framePoints);
        if (!anchor) return "";
        const safeScale = Math.max(Number(scale) || 1, 0.05);
        const half = Math.max(10, 12 / safeScale);
        const offset = Math.max(14, 16 / safeScale);
        const cx = anchor.x - offset;
        const cy = anchor.y;
        const iconScale = (half * 1.15) / 12;
        const title = __("Mirror angle");
        return `<g class="abe-l-mirror-btn" data-abe-angle-mirror="${esc(sessionPiece.piece_key)}" transform="translate(${cx},${cy})" style="pointer-events:all;cursor:pointer">
            <title>${esc(title)}</title>
            <rect class="abe-l-mirror-hit" x="${-half}" y="${-half}" width="${half * 2}" height="${half * 2}" rx="${Math.max(3, 4 / safeScale)}" ry="${Math.max(3, 4 / safeScale)}" fill="#ffffff" stroke="#c9d2e3" stroke-width="${1.5 / safeScale}" vector-effect="non-scaling-stroke"/>
            <g transform="translate(${-12 * iconScale},${-12 * iconScale}) scale(${iconScale})" fill="none" stroke="#172033" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" pointer-events="none">
                <path d="m3 7 5 5-5 5"/>
                <path d="M21 12H8"/>
                <path d="M21 19V5a2 2 0 0 0-2-2H8"/>
                <path d="M8 5v14"/>
            </g>
        </g>`;
    }

    function selectedPieceKeys(storeView, session) {
        const listed = Array.isArray(storeView && storeView.selectedPieceKeys)
            ? storeView.selectedPieceKeys.filter((key) => session && session.pieces && session.pieces[key])
            : [];
        if (listed.length) return listed;
        if (storeView && storeView.selectedPieceKey && session && session.pieces && session.pieces[storeView.selectedPieceKey]) {
            return [storeView.selectedPieceKey];
        }
        if (!session || storeView.selectedPieceId == null) return [];
        const match = Object.values(session.pieces || {}).find(
            (row) => Number(row.piece_id) === Number(storeView.selectedPieceId)
        );
        return match ? [match.piece_key] : [];
    }

    function selectionChromeForPiece(session, sessionPiece, scale, showHandle) {
        if (!sessionPiece || sessionPiece.distribution === "excluded") return "";
        const RG = window.AlmdinaBoardEditor && window.AlmdinaBoardEditor.RotationGeometry;
        const MoveGeometry = window.AlmdinaBoardEditor && window.AlmdinaBoardEditor.MoveGeometry;
        if (!RG || !MoveGeometry) return "";
        RG.ensureBaseGeometry(sessionPiece);
        const worldFp = MoveGeometry.worldFootprint(sessionPiece, session.boards);
        const framePoints = (worldFp.points && worldFp.points.length >= 3)
            ? worldFp.points
            : [
                [worldFp.bounds.x, worldFp.bounds.y],
                [worldFp.bounds.x + worldFp.bounds.w, worldFp.bounds.y],
                [worldFp.bounds.x + worldFp.bounds.w, worldFp.bounds.y + worldFp.bounds.h],
                [worldFp.bounds.x, worldFp.bounds.y + worldFp.bounds.h],
            ];
        const framePath = pointsToPath(framePoints, true);
        if (!framePath) return "";
        const safeScale = Math.max(Number(scale) || 1, 0.05);
        const handleOffsetMm = Math.max(18, 28 / safeScale);
        const handle = RG.handleWorldPosition(sessionPiece, session.boards, handleOffsetMm);
        const eligibility = RG.pieceRotationEligibility(session, sessionPiece.piece_key);
        const handleRadius = Math.max(5, 7 / safeScale);
        let chrome = `<g class="abe-selection-chrome" data-abe-selection-chrome="1" data-abe-selection-for="${esc(sessionPiece.piece_key)}" data-rotation-deg="${esc(String(Number(sessionPiece.rotation_deg) || 0))}" style="pointer-events:none">
            <path class="abe-selection-outline" d="${esc(framePath)}" fill="none" stroke="#0b5fff" stroke-width="2" vector-effect="non-scaling-stroke" pointer-events="none"/>`;
        if (showHandle && eligibility.rotatable) {
            chrome += `<line x1="${handle.pivotWorld.x}" y1="${handle.pivotWorld.y}" x2="${handle.handleWorld.x}" y2="${handle.handleWorld.y}" stroke="#0b5fff" stroke-width="${1.4 / safeScale}" pointer-events="none"/>
            <circle class="abe-rotate-handle" data-abe-rotate-handle="${esc(sessionPiece.piece_key)}" cx="${handle.handleWorld.x}" cy="${handle.handleWorld.y}" r="${handleRadius}" fill="#fff" stroke="#0b5fff" stroke-width="2" style="pointer-events:all;cursor:grab"/>`;
        }
        if (showHandle) {
            chrome += lCornerMirrorControlSvg(session, sessionPiece, framePoints, safeScale);
        }
        chrome += `</g>`;
        return chrome;
    }

    function selectionChromeSvg(session, storeView, scale) {
        if (!session || !storeView) return "";
        const keys = selectedPieceKeys(storeView, session);
        if (!keys.length) return "";
        const showHandle = keys.length === 1;
        return keys.map((key) => selectionChromeForPiece(session, session.pieces[key], scale, showHandle)).join("");
    }

    function pointsToPath(points, closed) {
        if (!Array.isArray(points) || points.length < 2) return "";
        const parts = points.map((point, index) => {
            const x = Number(point[0]);
            const y = Number(point[1]);
            const cmd = index === 0 ? "M" : "L";
            return `${cmd}${x} ${y}`;
        });
        if (closed) parts.push("Z");
        return parts.join(" ");
    }

    function geometryPath(geometry) {
        if (!geometry || typeof geometry !== "object") return "";
        if (Array.isArray(geometry.outer)) {
            let d = pointsToPath(geometry.outer, true);
            (geometry.holes || []).forEach((hole) => {
                d += " " + pointsToPath(hole, true);
            });
            return d;
        }
        if (Array.isArray(geometry.path)) {
            return pointsToPath(geometry.path, Boolean(geometry.closed));
        }
        return "";
    }

    function placementRectMm(payload) {
        const placement = (payload && payload.placement_cm) || {};
        let w = Number(placement.w) || 0;
        let h = Number(placement.h) || 0;
        if (payload && payload.apply_rotated_to_dimensions && placement.rotated) {
            const swap = w;
            w = h;
            h = swap;
        }
        const x = (Number(placement.x) || 0) * 10;
        const y = (Number(placement.y) || 0) * 10;
        return { x, y, w: w * 10, h: h * 10 };
    }

    function displayStyle() {
        return (window.AlmdinaBoardEditor && window.AlmdinaBoardEditor.PlanDisplayStyle) || null;
    }

    function defaultEdgeTypeOf(storeView) {
        const display = storeView && storeView.projection && storeView.projection.edge_display;
        return String((display && display.default_edge_type) || "").trim();
    }

    function screenFontMm(px, scale) {
        const display = window.AlmdinaEdgeDisplay;
        if (display && typeof display.screenFontMm === "function") return display.screenFontMm(px, scale);
        return Number(px) / Math.max(Number(scale) || 0, 0.02);
    }

    function fillRoleOf(element, sessionPiece, storeView) {
        const payload = (element && element.payload) || {};
        if (payload.fill_role) return String(payload.fill_role);
        if (payload.classification === "OFFCUT") return "offcut";
        const piece = ((storeView.projection && storeView.projection.pieces) || []).find((row) => (
            (sessionPiece && sessionPiece.piece_key && String(row.piece_instance_id || "") === String(sessionPiece.piece_instance_id || ""))
            || (element.piece_id != null && Number(row.piece_id) === Number(element.piece_id))
        ));
        if (piece && piece.fill_role) return String(piece.fill_role);
        const type = String((piece && piece.piece_type) || (sessionPiece && sessionPiece.piece_type) || "");
        if (type === "Special") return "special";
        if (type === "Glass") return "glass";
        if (type === "L-Shaped Corner") return "l_shaped";
        if (type === "Clipped Corner") return "clipped_corner";
        return "regular";
    }

    function pieceRecord(element, sessionPiece, storeView) {
        const match = (row) => (
            (sessionPiece && String(row.piece_instance_id || "") === String(sessionPiece.piece_instance_id || ""))
            || (element.piece_id != null && Number(row.piece_id) === Number(element.piece_id))
        );
        return ((storeView.projection && storeView.projection.pieces) || []).find(match)
            || ((storeView.projection && storeView.projection.unplaced) || []).find(match)
            || null;
    }

    function measurePaintFor(piece, storeView) {
        const session = storeView && storeView.pieceColorSession;
        if (!piece || !session || typeof session.colorForPiece !== "function") return null;
        try {
            return session.colorForPiece(piece, { allowRawSpecial: true });
        } catch (error) {
            return null;
        }
    }

    function materialPaint(role, shaped, exactSpecial, measurePaint) {
        const style = displayStyle();
        if (style && typeof style.piecePaint === "function") {
            return style.piecePaint(role, {
                shaped,
                exactSpecial,
                measureFill: measurePaint && measurePaint.light,
            });
        }
        return {
            fill: (measurePaint && measurePaint.light) || "var(--dco-door-fill-regular, #e4f5ff)",
            stroke: "#111111",
            strokeWidth: 1,
        };
    }

    function measureAttrs(measurePaint) {
        if (!measurePaint) return "";
        return ` data-measure-key="${esc(measurePaint.key)}" data-measure-fill-dark="${esc(measurePaint.dark)}" style-measure="1"`;
    }

    function edgeBandsVisible(storeView, sessionPiece) {
        const api = window.AlmdinaBoardEditor;
        const pieceKey = sessionPiece && sessionPiece.piece_key;
        if (api && typeof api.isPieceEdgeBandVisibleInView === "function") {
            return api.isPieceEdgeBandVisibleInView(storeView, pieceKey);
        }
        return Boolean(storeView && storeView.showEdgeBands);
    }

    function edgeMarkSvg(piece, edges, geometrySource, sessionPiece, boards, origin, scale, defaultType, storeView) {
        // Visual gate only — manufacturing edges stay on the piece/projection.
        if (!edgeBandsVisible(storeView, sessionPiece)) return "";
        const marks = window.AlmdinaBoardEditor && window.AlmdinaBoardEditor.PlanEdgeMarks;
        if (!marks || !piece || !edges) return "";
        const bands = marks.bandsForPiece(piece, edges, scale, geometrySource, defaultType);
        return bands.map((band) => {
            // Band points stay in the entry frame. Session mirror/flip is the
            // same pose already applied to parametric overlays, then rotation
            // and translation stay in entryPointToWorld.
            const posed = sessionPiece
                ? reflectDisplayPath(band.points || [], sessionPiece)
                : (band.points || []);
            const points = posed.map((point) => {
                const world = sessionPiece
                    ? entryPointToWorld(point, sessionPiece, boards)
                    : [Number(point[0]) + (origin.ox || 0), Number(point[1]) + (origin.oy || 0)];
                return `${world[0]},${world[1]}`;
            }).join(" ");
            if (!points) return "";
            const paint = (window.AlmdinaEdgeDisplay && window.AlmdinaEdgeDisplay.bandPaint)
                ? window.AlmdinaEdgeDisplay.bandPaint(band.custom)
                : { color: band.custom ? "#2563eb" : "#d00000", dash: "" };
            const color = paint.color;
            const dash = paint.dash ? ` stroke-dasharray="${paint.dash}"` : "";
            const side = band.side ? ` data-edge-side="${esc(band.side)}"` : "";
            return `<polyline class="abe-edge-band"${side} fill="none" stroke="${color}" stroke-width="3"${dash} vector-effect="non-scaling-stroke" stroke-linecap="butt" pointer-events="none" points="${points}"/>`;
        }).join("");
    }

    function doubleEdgeMarkup(corners, edges) {
        if (!edges || !edges.extra_double || !Array.isArray(corners) || corners.length < 4) return "";
        const sides = String(edges.extra_double_reference_sides || "");
        const active = {
            top: sides.includes("edge_width_top"),
            bottom: sides.includes("edge_width_bottom"),
            left: sides.includes("edge_long_left"),
            right: sides.includes("edge_long_right"),
        };
        if (!(active.top || active.bottom || active.left || active.right)) return "";
        const xs = corners.map((point) => Number(point[0]) || 0);
        const ys = corners.map((point) => Number(point[1]) || 0);
        const minX = Math.min(...xs);
        const maxX = Math.max(...xs);
        const minY = Math.min(...ys);
        const maxY = Math.max(...ys);
        const w = maxX - minX;
        const h = maxY - minY;
        const span0 = 0.16667;
        const span1 = 0.83333;
        const insets = [0.035, 0.07];
        const color = (displayStyle() && displayStyle().DOUBLE) || "#FF8000";
        const lines = [];
        insets.forEach((inset) => {
            if (active.top) lines.push(`<line x1="${minX + w * span0}" y1="${minY + h * inset}" x2="${minX + w * span1}" y2="${minY + h * inset}" stroke="${color}" stroke-width="1.4" vector-effect="non-scaling-stroke" pointer-events="none"/>`);
            if (active.bottom) lines.push(`<line x1="${minX + w * span0}" y1="${maxY - h * inset}" x2="${minX + w * span1}" y2="${maxY - h * inset}" stroke="${color}" stroke-width="1.4" vector-effect="non-scaling-stroke" pointer-events="none"/>`);
            if (active.left) lines.push(`<line x1="${minX + w * inset}" y1="${minY + h * span0}" x2="${minX + w * inset}" y2="${minY + h * span1}" stroke="${color}" stroke-width="1.4" vector-effect="non-scaling-stroke" pointer-events="none"/>`);
            if (active.right) lines.push(`<line x1="${maxX - w * inset}" y1="${minY + h * span0}" x2="${maxX - w * inset}" y2="${minY + h * span1}" stroke="${color}" stroke-width="1.4" vector-effect="non-scaling-stroke" pointer-events="none"/>`);
        });
        return lines.join("");
    }

    function pieceCaption(element, sessionPiece, storeView, sessionBoards, origin, scale) {
        const style = displayStyle();
        const marks = window.AlmdinaBoardEditor && window.AlmdinaBoardEditor.PlanEdgeMarks;
        const piece = pieceRecord(element, sessionPiece, storeView);
        if (!style || !marks || !piece) return "";
        const placement = piece.placement_cm || {};
        const widthMm = (Number(placement.w) || 0) * 10;
        const heightMm = (Number(placement.h) || 0) * 10;
        if (!(widthMm > 0) || !(heightMm > 0)) return "";
        const role = fillRoleOf(element, sessionPiece, storeView);
        const exact = Boolean(piece.exact_geometry && role === "special");
        const badge = style.kindBadge(role, exact);
        const size = style.sizeLabel(piece.original_w, piece.original_h, placement.w, placement.h);
        const font = marks.measurementFontMm(Math.min(widthMm, heightMm), scale);
        const local = [
            (Number(placement.x) || 0) * 10 + widthMm / 2,
            (Number(placement.y) || 0) * 10 + heightMm / 2,
        ];
        const world = sessionPiece
            ? entryPointToWorld(local, sessionPiece, sessionBoards)
            : [local[0] + (origin.ox || 0), local[1] + (origin.oy || 0)];
        const angle = Number(sessionPiece && sessionPiece.rotation_deg) || 0;
        const badgeFill = role === "special" ? "#7a4c13" : "#8a5700";
        const badgeLine = badge
            ? `<text x="${world[0]}" y="${world[1] - font.mm}" text-anchor="middle" font-size="${font.mm * 0.8}" font-weight="900" fill="${badgeFill}">${esc(badge)}</text>`
            : "";
        return `<g class="abe-piece-caption" data-measure-px="${font.px}" transform="rotate(${angle} ${world[0]} ${world[1]})" pointer-events="none">${badgeLine}<text class="abe-piece-size" x="${world[0]}" y="${world[1]}" text-anchor="middle" dominant-baseline="middle" font-size="${font.mm}" fill="#111">${esc(size)}</text></g>`;
    }

    const BOARD_GAP_MM = 48;
    const BOARD_TITLE_MM = 36;
    const FIT_PADDING_PX = 28;
    const SCENE_PAD_PX = 16;
    const FLOAT_CLEARANCE_PX = 56;
    const SCALE_MIN = 0.02;
    const SCALE_MAX = 8;
    const GRID_WIDTH_RATIO = 0.625;
    // Opening boards render denser than the old fit-to-grid scale (~30% smaller).
    const OPENING_SCALE_FACTOR = 0.7;
    // Must match --abe-ui-zoom in board_editor.css (visual chrome only).
    const UI_ZOOM = 0.9;
    const BOARD_SCREEN_MIN_PX = 300;
    const BOARD_SCREEN_MAX_PX = 380;

    function declaredUiZoom(element) {
        const page = element && element.closest
            ? element.closest(".abe-page")
            : null;
        if (page && typeof window.getComputedStyle === "function") {
            const raw = String(window.getComputedStyle(page).getPropertyValue("--abe-ui-zoom") || "").trim();
            const parsed = Number(raw);
            if (Number.isFinite(parsed) && parsed > 0.05 && parsed < 8) return parsed;
        }
        return UI_ZOOM;
    }

    function elementCssZoom(element) {
        // UI chrome scale (transform:scale / CSS zoom / Browser Zoom) makes
        // getBoundingClientRect visual while clientWidth stays in layout units.
        if (!element || typeof element.getBoundingClientRect !== "function") {
            return declaredUiZoom(element);
        }
        const layout = Math.max(0, Number(element.clientWidth) || 0);
        if (!(layout > 0)) return declaredUiZoom(element);
        const visual = Number(element.getBoundingClientRect().width) || 0;
        if (!(visual > 0)) return declaredUiZoom(element);
        const ratio = visual / layout;
        if (!(ratio > 0.05) || !(ratio < 8)) return declaredUiZoom(element);
        return ratio;
    }

    function clientPointToLocal(element, clientX, clientY) {
        const rect = element && typeof element.getBoundingClientRect === "function"
            ? element.getBoundingClientRect()
            : { left: 0, top: 0, width: 1, height: 1 };
        const zoom = elementCssZoom(element);
        return {
            x: (Number(clientX) - Number(rect.left)) / zoom,
            y: (Number(clientY) - Number(rect.top)) / zoom,
            zoom,
            rect,
        };
    }

    function clientDeltaToLocal(element, deltaX, deltaY) {
        const zoom = elementCssZoom(element);
        return {
            x: Number(deltaX) / zoom,
            y: Number(deltaY) / zoom,
            zoom,
        };
    }

    function sheetSize(sheet) {
        return {
            widthMm: (Number(sheet.full_width_cm) || Number(sheet.w) || 122) * 10,
            heightMm: (Number(sheet.full_length_cm) || Number(sheet.h) || 244) * 10,
            trimX: (Number(sheet.applied_trim_width_cm) || 0) * 10,
            trimY: (Number(sheet.applied_trim_length_cm) || 0) * 10,
        };
    }

    function printStyleRowSizes(count) {
        // Same row packing as cutting-plan print (`printRowSizes`), kept local so
        // the editor does not couple to the print document builder.
        if (count <= 0) return [];
        if (count <= 6) return [count];
        if (count === 7) return [4, 3];
        if (count === 8) return [4, 4];
        if (count === 9) return [5, 4];
        return [5, Math.max(0, count - 5)].filter(Boolean);
    }

    function editorBoardRowSizes(totalCount) {
        const total = Math.max(0, Math.floor(Number(totalCount) || 0));
        if (!total) return [];
        const rows = [];
        let remaining = total;
        while (remaining > 0) {
            const chunk = Math.min(10, remaining);
            rows.push(...printStyleRowSizes(chunk));
            remaining -= chunk;
        }
        return rows;
    }

    function defaultBoardColumns(sheetCount) {
        const rows = editorBoardRowSizes(sheetCount);
        return rows.length ? Math.max(...rows) : 1;
    }

    function columnCount(maxBoardMm, viewportWidth) {
        // Legacy viewport heuristic kept for older call sites/tests. Default
        // board arrangement uses defaultBoardColumns(sheetCount) instead.
        const width = Number(viewportWidth) || 0;
        const boardMm = Math.max(1, Number(maxBoardMm) || 1);
        if (width < 40) return 2;
        const twoColumnMm = boardMm * 2 + BOARD_GAP_MM;
        const scale = (width * GRID_WIDTH_RATIO) / twoColumnMm;
        return boardMm * scale < BOARD_SCREEN_MIN_PX ? 1 : 2;
    }

    function shouldZoomWheel(event) {
        return Boolean(event && event.ctrlKey);
    }

    function normalizedWheelPixels(deltaY, deltaMode, viewportSize) {
        const delta = Number(deltaY) || 0;
        const mode = Number(deltaMode) || 0;
        if (mode === 1) return delta * 16;
        if (mode === 2) return delta * Math.max(1, Number(viewportSize) || 1);
        return delta;
    }

    function wheelZoomFactor(deltaY, deltaMode, viewportSize) {
        const pixels = normalizedWheelPixels(deltaY, deltaMode, viewportSize);
        return Math.exp(-pixels * 0.0016);
    }

    function cameraPads(camera) {
        const fallback = SCENE_PAD_PX;
        if (!camera || typeof camera !== "object") {
            return { padX: fallback, padY: fallback, minX: 0, minY: 0 };
        }
        const shared = camera.pad != null ? Number(camera.pad) : null;
        const padX = camera.padX != null ? Number(camera.padX) : (shared != null ? shared : fallback);
        const padY = camera.padY != null ? Number(camera.padY) : (shared != null ? shared : fallback);
        const minX = Number(camera.minX);
        const minY = Number(camera.minY);
        return {
            padX: Number.isFinite(padX) ? padX : fallback,
            padY: Number.isFinite(padY) ? padY : fallback,
            minX: Number.isFinite(minX) ? minX : 0,
            minY: Number.isFinite(minY) ? minY : 0,
        };
    }

    function cameraPointToWorld(scrollX, scrollY, focalX, focalY, scale, padOrCamera) {
        // SVG contract (must stay in sync with render()):
        //   viewBox = "0 0 contentW contentH"
        //   .abe-world = translate(padX - minX*scale, padY - minY*scale) scale(scale)
        //   stage.scrollLeft/Top shifts the SVG inside the viewport
        // screen = pad - min*scale + world*scale - scroll
        // world  = (scroll + screen - pad) / scale + min
        const safeScale = Number(scale) || 1;
        let padX = SCENE_PAD_PX;
        let padY = SCENE_PAD_PX;
        let minX = 0;
        let minY = 0;
        if (padOrCamera && typeof padOrCamera === "object") {
            const pads = cameraPads(padOrCamera);
            padX = pads.padX;
            padY = pads.padY;
            minX = pads.minX;
            minY = pads.minY;
        } else if (padOrCamera != null) {
            padX = Number(padOrCamera) || 0;
            padY = padX;
        }
        return {
            x: ((Number(scrollX) || 0) + Number(focalX) - padX) / safeScale + minX,
            y: ((Number(scrollY) || 0) + Number(focalY) - padY) / safeScale + minY,
        };
    }

    function worldToScreen(worldX, worldY, camera) {
        const scale = Number(camera && camera.scale) || 1;
        const pads = cameraPads(camera);
        const scrollX = Number(camera && camera.scrollX) || 0;
        const scrollY = Number(camera && camera.scrollY) || 0;
        return {
            x: pads.padX - pads.minX * scale + Number(worldX) * scale - scrollX,
            y: pads.padY - pads.minY * scale + Number(worldY) * scale - scrollY,
        };
    }

    function contentSizeForCamera(camera, viewSize, worldSize) {
        const scale = Math.max(Number(camera && camera.scale) || 1, 1e-9);
        const viewW = Math.max(1, Number(viewSize && viewSize.width) || 1);
        const viewH = Math.max(1, Number(viewSize && viewSize.height) || 1);
        const worldW = Math.max(0, Number(worldSize && worldSize.width) || 0);
        const worldH = Math.max(0, Number(worldSize && worldSize.height) || 0);
        const pads = cameraPads(camera);
        const scrollX = Math.max(0, Number(camera && camera.scrollX) || 0);
        const scrollY = Math.max(0, Number(camera && camera.scrollY) || 0);
        const worldPxW = worldW * scale;
        const worldPxH = worldH * scale;
        // Trail is derived, never an accumulating input: content must cover the
        // world+default pad and the requested scroll, then trail is the remainder.
        const contentW = Math.max(
            viewW,
            Math.ceil(worldPxW + pads.padX + SCENE_PAD_PX),
            Math.ceil(scrollX + viewW)
        );
        // FLOAT_CLEARANCE is always outside the scrollable world+pad+trail block
        // (matches historical render: max(stage, worldBlock) + clearance).
        const contentH = Math.max(
            viewH,
            Math.ceil(worldPxH + pads.padY + SCENE_PAD_PX),
            Math.ceil(scrollY + viewH)
        ) + FLOAT_CLEARANCE_PX;
        return {
            contentW,
            contentH,
            maxScrollX: Math.max(0, contentW - viewW),
            maxScrollY: Math.max(0, contentH - viewH),
            trailX: Math.max(SCENE_PAD_PX, contentW - worldPxW - pads.padX),
            trailY: Math.max(SCENE_PAD_PX, contentH - FLOAT_CLEARANCE_PX - worldPxH - pads.padY),
        };
    }

    function fitCameraScroll(camera, viewSize, worldSize) {
        // Make pad/scroll/trail mutually achievable in the browser scrollport.
        const scale = Math.max(Number(camera && camera.scale) || 1, 1e-9);
        const pads = cameraPads(camera);
        let padX = pads.padX;
        let padY = pads.padY;
        let scrollX = Number(camera && camera.scrollX) || 0;
        let scrollY = Number(camera && camera.scrollY) || 0;
        let adjusted = false;
        if (scrollX < 0) {
            padX -= scrollX;
            scrollX = 0;
            adjusted = true;
        }
        if (scrollY < 0) {
            padY -= scrollY;
            scrollY = 0;
            adjusted = true;
        }
        const sized = contentSizeForCamera({
            scale,
            scrollX,
            scrollY,
            padX,
            padY,
            trailX: camera && camera.trailX,
            trailY: camera && camera.trailY,
            minX: pads.minX,
            minY: pads.minY,
        }, viewSize, worldSize);
        if (
            Math.abs(sized.trailX - (Number(camera && camera.trailX) || SCENE_PAD_PX)) > 1e-9
            || Math.abs(sized.trailY - (Number(camera && camera.trailY) || SCENE_PAD_PX)) > 1e-9
        ) {
            adjusted = true;
        }
        return {
            scale,
            scrollX,
            scrollY,
            padX,
            padY,
            trailX: sized.trailX,
            trailY: sized.trailY,
            minX: pads.minX,
            minY: pads.minY,
            contentW: sized.contentW,
            contentH: sized.contentH,
            maxScrollX: sized.maxScrollX,
            maxScrollY: sized.maxScrollY,
            adjusted,
        };
    }

    function zoomAroundFocal(camera, focal, factor, viewSize, worldSize) {
        const previous = Number(camera && camera.scale) || 1;
        const next = Math.min(SCALE_MAX, Math.max(SCALE_MIN, previous * (Number(factor) || 1)));
        const pads = cameraPads(camera);
        const scrollX = Number(camera && camera.scrollX) || 0;
        const scrollY = Number(camera && camera.scrollY) || 0;
        const focalX = Number(focal && focal.x) || 0;
        const focalY = Number(focal && focal.y) || 0;
        const world = cameraPointToWorld(scrollX, scrollY, focalX, focalY, previous, {
            padX: pads.padX,
            padY: pads.padY,
            minX: pads.minX,
            minY: pads.minY,
        });
        if (!(Math.abs(next - previous) > 1e-12)) {
            return {
                scale: previous,
                scrollX,
                scrollY,
                padX: pads.padX,
                padY: pads.padY,
                trailX: Number(camera && camera.trailX) || SCENE_PAD_PX,
                trailY: Number(camera && camera.trailY) || SCENE_PAD_PX,
                minX: pads.minX,
                minY: pads.minY,
                worldX: world.x,
                worldY: world.y,
                changed: false,
            };
        }
        // Keep the same world point under the focal, then expand content/trail so
        // the required scroll is actually attainable (not browser-clamped).
        let nextPadX = pads.padX;
        let nextPadY = pads.padY;
        let nextScrollX = nextPadX - pads.minX * next + world.x * next - focalX;
        let nextScrollY = nextPadY - pads.minY * next + world.y * next - focalY;
        const fitted = fitCameraScroll({
            scale: next,
            scrollX: nextScrollX,
            scrollY: nextScrollY,
            padX: nextPadX,
            padY: nextPadY,
            trailX: camera && camera.trailX,
            trailY: camera && camera.trailY,
            minX: pads.minX,
            minY: pads.minY,
        }, viewSize || {}, worldSize || {});
        return {
            scale: next,
            scrollX: fitted.scrollX,
            scrollY: fitted.scrollY,
            padX: fitted.padX,
            padY: fitted.padY,
            trailX: fitted.trailX,
            trailY: fitted.trailY,
            minX: pads.minX,
            minY: pads.minY,
            contentW: fitted.contentW,
            contentH: fitted.contentH,
            worldX: world.x,
            worldY: world.y,
            changed: true,
        };
    }

    function reconcileCameraWorldOrigin(camera, nextMinX, nextMinY, viewSize, worldSize) {
        const pads = cameraPads(camera);
        const scale = Number(camera && camera.scale) || 1;
        const prevMinX = camera && camera.minX != null ? Number(camera.minX) : pads.minX;
        const prevMinY = camera && camera.minY != null ? Number(camera.minY) : pads.minY;
        const minX = Number(nextMinX);
        const minY = Number(nextMinY);
        const safeMinX = Number.isFinite(minX) ? minX : 0;
        const safeMinY = Number.isFinite(minY) ? minY : 0;
        let scrollX = Number(camera && camera.scrollX) || 0;
        let scrollY = Number(camera && camera.scrollY) || 0;
        let changed = false;
        if (Number.isFinite(prevMinX) && Math.abs(prevMinX - safeMinX) > 1e-9) {
            // translate(pad - min*scale) shifts by (prevMin - nextMin)*scale; compensate via scroll.
            scrollX += (prevMinX - safeMinX) * scale;
            changed = true;
        }
        if (Number.isFinite(prevMinY) && Math.abs(prevMinY - safeMinY) > 1e-9) {
            scrollY += (prevMinY - safeMinY) * scale;
            changed = true;
        }
        const fitted = fitCameraScroll({
            scale,
            scrollX,
            scrollY,
            padX: pads.padX,
            padY: pads.padY,
            trailX: camera && camera.trailX,
            trailY: camera && camera.trailY,
            minX: safeMinX,
            minY: safeMinY,
        }, viewSize || {}, worldSize || {});
        if (
            !changed
            && !fitted.adjusted
            && camera
            && camera.minX != null
            && camera.minY != null
            && Math.abs(Number(camera.minX) - safeMinX) <= 1e-9
            && Math.abs(Number(camera.minY) - safeMinY) <= 1e-9
        ) {
            return null;
        }
        return {
            scale,
            scrollX: fitted.scrollX,
            scrollY: fitted.scrollY,
            padX: fitted.padX,
            padY: fitted.padY,
            trailX: fitted.trailX,
            trailY: fitted.trailY,
            minX: safeMinX,
            minY: safeMinY,
            changed: true,
        };
    }

    function openingScale(maxBoardMm, columns, viewportWidth) {
        const width = Math.max(1, Number(viewportWidth) || 0);
        const boardMm = Math.max(1, Number(maxBoardMm) || 1);
        const cols = Math.max(1, Number(columns) || 1);
        const gridMm = boardMm * cols + BOARD_GAP_MM * Math.max(0, cols - 1);
        let scale = (width * GRID_WIDTH_RATIO) / gridMm;
        if (boardMm * scale > BOARD_SCREEN_MAX_PX) scale = BOARD_SCREEN_MAX_PX / boardMm;
        return scale * OPENING_SCALE_FACTOR;
    }

    function contentFrame(metrics, fitBounds, scale, stageW, stageH) {
        const safeScale = Math.max(Number(scale) || 1, 1e-9);
        const minX = Number(metrics && metrics.minX) || 0;
        const minY = Number(metrics && metrics.minY) || 0;
        const worldPxW = Math.max(1, (Number(metrics && metrics.width) || 1) * safeScale);
        const worldPxH = Math.max(1, (Number(metrics && metrics.height) || 1) * safeScale);
        const bounds = fitBounds || { x: 0, y: 0, width: 1, height: 1 };
        const boardPxW = Math.max(1, Number(bounds.width) || 1) * safeScale;
        const boardPxH = Math.max(1, Number(bounds.height) || 1) * safeScale;
        const boardOffsetX = (Number(bounds.x) - minX) * safeScale;
        const boardOffsetY = (Number(bounds.y) - minY) * safeScale;
        const viewW = Math.max(1, Number(stageW) || 1);
        const viewH = Math.max(1, Number(stageH) || 1);
        const minContentW = Math.ceil(worldPxW + SCENE_PAD_PX * 2);
        const minContentH = Math.ceil(worldPxH + SCENE_PAD_PX * 2) + FLOAT_CLEARANCE_PX;
        const contentW = Math.max(viewW, minContentW);
        const contentH = Math.max(viewH, minContentH);
        let padX = SCENE_PAD_PX;
        let padY = SCENE_PAD_PX;
        if (contentW <= viewW + 0.5) {
            padX = Math.max(SCENE_PAD_PX, (viewW - boardPxW) / 2 - boardOffsetX);
        }
        if (contentH <= viewH + 0.5) {
            padY = Math.max(
                SCENE_PAD_PX,
                (viewH - FLOAT_CLEARANCE_PX - boardPxH) / 2 - boardOffsetY
            );
        }
        let scrollX = 0;
        let scrollY = 0;
        if (contentW > viewW) {
            const boardCenterX = padX + boardOffsetX + boardPxW / 2;
            scrollX = Math.max(0, Math.min(contentW - viewW, boardCenterX - viewW / 2));
        }
        if (contentH > viewH) {
            const boardCenterY = padY + boardOffsetY + boardPxH / 2;
            scrollY = Math.max(0, Math.min(contentH - viewH, boardCenterY - viewH / 2));
        }
        return {
            contentW,
            contentH,
            padX,
            padY,
            scrollX,
            scrollY,
        };
    }

    function frameCamera(fitBounds, scale, viewportWidth, viewportHeight, metrics) {
        const viewW = Number(viewportWidth) || 0;
        const viewH = Number(viewportHeight) || 0;
        if (viewW < 40 || viewH < 40) return null;
        const bounds = fitBounds || { x: 0, y: 0, width: 1, height: 1 };
        const frameMetrics = metrics || {
            minX: Number(bounds.x) || 0,
            minY: Number(bounds.y) || 0,
            width: Math.max(1, Number(bounds.width) || 1),
            height: Math.max(1, Number(bounds.height) || 1),
        };
        const frame = contentFrame(frameMetrics, bounds, scale, viewW, viewH);
        return {
            scale: Number(scale) || 1,
            scrollX: frame.scrollX,
            scrollY: frame.scrollY,
            padX: frame.padX,
            padY: frame.padY,
            fitted: true,
        };
    }

    function planBoardNumber(sheetNo, displayBoardNo) {
        // Plan titles use full_board_no. sheet_no remains the piece link.
        const number = Number(displayBoardNo);
        if (Number.isInteger(number) && number > 0) return number;
        const physical = Number(sheetNo);
        return Number.isFinite(physical) ? physical : sheetNo;
    }

    function sheetLayout(sheets) {
        // Editor display positions only. Piece coordinates stay in usable-sheet
        // millimetres and are translated by origin + applied trim.
        // Rows follow cutting-plan print packing. Within a row the first board
        // sits on the right and the next boards continue left. A shorter row
        // shares that right edge. Viewport width must not reshuffle membership.
        const list = sheets || [];
        const sizes = list.map((sheet) => sheetSize(sheet));
        const rowSizes = editorBoardRowSizes(list.length);
        const cols = rowSizes.length ? Math.max(...rowSizes) : 1;
        let maxWidth = 1;
        sizes.forEach((size) => {
            maxWidth = Math.max(maxWidth, size.widthMm);
        });

        const rows = [];
        let cursor = 0;
        rowSizes.forEach((rowCount) => {
            const rowItems = [];
            for (let offset = 0; offset < rowCount; offset += 1) {
                const index = cursor + offset;
                if (index >= list.length) break;
                rowItems.push({ sheet: list[index], size: sizes[index] });
            }
            let rowHeight = 1;
            let rowWidth = 0;
            rowItems.forEach((item, itemIndex) => {
                rowHeight = Math.max(rowHeight, item.size.heightMm);
                rowWidth += item.size.widthMm;
                if (itemIndex < rowItems.length - 1) rowWidth += BOARD_GAP_MM;
            });
            rows.push({ rowItems, rowHeight, rowWidth });
            cursor += rowCount;
        });

        const positions = {};
        let top = 0;
        let gridWidth = 1;
        rows.forEach((row) => {
            gridWidth = Math.max(gridWidth, row.rowWidth || 1);
        });
        rows.forEach((row) => {
            let x = gridWidth;
            row.rowItems.forEach((item, itemIndex) => {
                x -= item.size.widthMm;
                positions[String(item.sheet.sheet_no)] = {
                    originX: x,
                    originY: top + BOARD_TITLE_MM,
                    titleY: top + 26,
                    widthMm: item.size.widthMm,
                    heightMm: item.size.heightMm,
                    trimX: item.size.trimX,
                    trimY: item.size.trimY,
                    sheetNo: item.sheet.sheet_no,
                };
                if (itemIndex < row.rowItems.length - 1) x -= BOARD_GAP_MM;
            });
            top += BOARD_TITLE_MM + row.rowHeight + BOARD_GAP_MM;
        });
        const gridHeight = list.length ? Math.max(1, top - BOARD_GAP_MM) : 1;
        const fitBounds = { x: 0, y: 0, width: Math.max(gridWidth, 1), height: Math.max(gridHeight, 1) };
        return {
            positions,
            columns: cols,
            rowSizes,
            maxBoardMm: maxWidth,
            fitBounds,
            staging: {
                x: fitBounds.width,
                y: 0,
                width: fitBounds.width * ((1 - GRID_WIDTH_RATIO) / GRID_WIDTH_RATIO),
                height: fitBounds.height,
            },
        };
    }

    function mergeSessionLayout(layout, session) {
        if (!session || !session.boards) return layout;
        const positions = { ...layout.positions };
        let minX = 0;
        let minY = 0;
        let maxX = layout.fitBounds.width;
        let maxY = layout.fitBounds.height;
        Object.values(session.boards).forEach((board) => {
            const key = String(board.sheet_no);
            const base = positions[key] || {};
            const originX = Number(board.origin_x_mm);
            const originY = Number(board.origin_y_mm);
            const widthMm = Number(board.width_mm) || base.widthMm || 1;
            const heightMm = Number(board.height_mm) || base.heightMm || 1;
            const titleBand = Number(board.title_band_mm) || BOARD_TITLE_MM;
            positions[key] = {
                ...base,
                originX,
                originY,
                titleY: originY - 10,
                widthMm,
                heightMm,
                trimX: Number(board.trim_x_mm) || base.trimX || 0,
                trimY: Number(board.trim_y_mm) || base.trimY || 0,
                sheetNo: board.sheet_no,
                userMoved: Boolean(board.user_moved),
            };
            minX = Math.min(minX, originX);
            minY = Math.min(minY, originY - titleBand);
            maxX = Math.max(maxX, originX + widthMm);
            maxY = Math.max(maxY, originY + heightMm);
        });
        Object.values(session.pieces || {}).forEach((piece) => {
            if (piece.sheet_no != null && piece.sheet_no !== "") return;
            const fp = window.AlmdinaBoardEditor.MoveGeometry
                ? window.AlmdinaBoardEditor.MoveGeometry.footprint(piece)
                : null;
            if (!fp) return;
            minX = Math.min(minX, fp.bounds.x);
            minY = Math.min(minY, fp.bounds.y);
            maxX = Math.max(maxX, fp.bounds.x + fp.bounds.w);
            maxY = Math.max(maxY, fp.bounds.y + fp.bounds.h);
        });
        const fitBounds = {
            x: minX,
            y: minY,
            width: Math.max(1, maxX - minX),
            height: Math.max(1, maxY - minY),
        };
        return {
            ...layout,
            positions,
            fitBounds,
            staging: {
                x: fitBounds.x + fitBounds.width,
                y: fitBounds.y,
                width: Math.max(layout.staging.width, fitBounds.width * 0.35),
                height: fitBounds.height,
            },
            worldMinX: minX,
            worldMinY: minY,
        };
    }

    function fitBoards(fitBounds, viewportWidth, viewportHeight) {
        const viewW = Number(viewportWidth) || 0;
        const viewH = Number(viewportHeight) || 0;
        if (viewW < 40 || viewH < 40) return null;
        const bounds = fitBounds || { x: 0, y: 0, width: 1, height: 1 };
        const innerW = Math.max(1, viewW - FIT_PADDING_PX * 2);
        const innerH = Math.max(1, viewH - FIT_PADDING_PX * 2 - FLOAT_CLEARANCE_PX);
        const scale = Math.min(innerW / Math.max(bounds.width, 1), innerH / Math.max(bounds.height, 1));
        return frameCamera(bounds, scale, viewW, viewH);
    }

    function sessionPieceForElement(session, element) {
        if (!session || !session.pieces) return null;
        const instanceId = String(element.piece_instance_id || "").trim();
        if (instanceId && session.pieces[`instance:${instanceId}`]) {
            return session.pieces[`instance:${instanceId}`];
        }
        if (element.piece_id == null || element.piece_id === "") return null;
        return Object.values(session.pieces).find((piece) => Number(piece.piece_id) === Number(element.piece_id)) || null;
    }

    function pieceOrigin(session, piece, layout) {
        // Board usable origin in world space. Geometry paths are converted to world
        // separately so translation/rotation are applied once.
        if (!piece) {
            return {
                ox: 0,
                oy: 0,
                dx: 0,
                dy: 0,
                rotationDeg: 0,
                pivotX: 0,
                pivotY: 0,
                entryPivotX: 0,
                entryPivotY: 0,
            };
        }
        const entryPivot = piece.entry_pivot_mm || piece.pivot_mm || {};
        const MoveGeometry = window.AlmdinaBoardEditor && window.AlmdinaBoardEditor.MoveGeometry;
        const boards = (session && session.boards) || {};
        const worldPivot = MoveGeometry
            ? MoveGeometry.pivotInWorld(piece, boards)
            : { x: Number(piece.pivot_mm && piece.pivot_mm.x) || 0, y: Number(piece.pivot_mm && piece.pivot_mm.y) || 0 };
        if (piece.sheet_no == null || piece.sheet_no === "") {
            return {
                ox: 0,
                oy: 0,
                dx: 0,
                dy: 0,
                rotationDeg: Number(piece.rotation_deg) || 0,
                pivotX: worldPivot.x,
                pivotY: worldPivot.y,
                entryPivotX: Number(entryPivot.x) || 0,
                entryPivotY: Number(entryPivot.y) || 0,
            };
        }
        const sheetPos = layout.positions[String(piece.sheet_no)] || { originX: 0, originY: 0, trimX: 0, trimY: 0 };
        return {
            ox: sheetPos.originX + (sheetPos.trimX || 0),
            oy: sheetPos.originY + (sheetPos.trimY || 0),
            dx: 0,
            dy: 0,
            rotationDeg: Number(piece.rotation_deg) || 0,
            pivotX: worldPivot.x,
            pivotY: worldPivot.y,
            entryPivotX: Number(entryPivot.x) || 0,
            entryPivotY: Number(entryPivot.y) || 0,
        };
    }

    function reflectDisplayPath(path, piece) {
        // Session mirror flags are the only pose not already in the loaded path.
        // Reflect once about the entry pivot; rotation and translation stay in
        // entryPointToWorld so a saved mirror is not applied a second time.
        if (!piece || !Array.isArray(path)) return path;
        const pivot = piece.entry_pivot_mm || piece.pivot_mm || { x: 0, y: 0 };
        const centerX = Number(pivot.x) || 0;
        const centerY = Number(pivot.y) || 0;
        let next = path;
        if (piece.mirrored) {
            next = next.map((point) => [(2 * centerX) - (Number(point[0]) || 0), Number(point[1]) || 0]);
        }
        if (piece.flip_h) {
            next = next.map((point) => [(2 * centerX) - (Number(point[0]) || 0), Number(point[1]) || 0]);
        }
        if (piece.flip_v) {
            next = next.map((point) => [Number(point[0]) || 0, (2 * centerY) - (Number(point[1]) || 0)]);
        }
        return next;
    }

    function entryPointToWorld(point, piece, boards) {
        // Projection geometry stays in the immutable entry usable-sheet frame.
        // Map once: rotate about entry_pivot, then place that pivot at the live world pivot.
        const MoveGeometry = window.AlmdinaBoardEditor && window.AlmdinaBoardEditor.MoveGeometry;
        const RG = window.AlmdinaBoardEditor && window.AlmdinaBoardEditor.RotationGeometry;
        const entryPivot = piece.entry_pivot_mm || piece.pivot_mm || { x: 0, y: 0 };
        const worldPivot = MoveGeometry
            ? MoveGeometry.pivotInWorld(piece, boards)
            : { x: Number(piece.pivot_mm && piece.pivot_mm.x) || 0, y: Number(piece.pivot_mm && piece.pivot_mm.y) || 0 };
        let x = Number(point[0]) || 0;
        let y = Number(point[1]) || 0;
        const angle = Number(piece.rotation_deg) || 0;
        if (RG && angle) {
            const rotated = RG.rotatePoint([x, y], entryPivot, angle);
            x = rotated[0];
            y = rotated[1];
        }
        return [
            x - (Number(entryPivot.x) || 0) + worldPivot.x,
            y - (Number(entryPivot.y) || 0) + worldPivot.y,
        ];
    }

    function sessionPointsToWorld(points, piece, boards) {
        const MoveGeometry = window.AlmdinaBoardEditor && window.AlmdinaBoardEditor.MoveGeometry;
        if (!MoveGeometry || !Array.isArray(points)) return points;
        return MoveGeometry.pointsToWorld(points, piece.sheet_no, boards);
    }

    function worldMetricsFor(layout, scale) {
        const minX = Number(layout.worldMinX) || 0;
        const minY = Number(layout.worldMinY) || 0;
        const width = Math.max(
            layout.fitBounds.width + layout.staging.width,
            1
        );
        const height = Math.max(layout.fitBounds.height, 1);
        return {
            minX,
            minY,
            width,
            height,
            scale: Number(scale) || 1,
            pad: SCENE_PAD_PX,
        };
    }

    function patchDragPreview(host, preview) {
        const world = host.querySelector(".abe-world");
        if (!world) return;
        let ghost = world.querySelector("[data-abe-ghost]");
        let angleBadge = world.querySelector("[data-abe-angle-badge]");
        const dragHomes = patchDragPreview._dragHomes || (patchDragPreview._dragHomes = new Map());
        function restoreDragHomes() {
            world.querySelectorAll("[data-abe-drag-shift]").forEach((node) => {
                const base = node.getAttribute("data-abe-base-transform");
                if (base != null) node.setAttribute("transform", base);
                else node.removeAttribute("transform");
                node.removeAttribute("data-abe-base-transform");
                node.removeAttribute("data-abe-drag-shift");
                const home = dragHomes.get(node);
                if (home && home.parent && home.parent.isConnected) {
                    if (home.next && home.next.parentNode === home.parent) {
                        home.parent.insertBefore(node, home.next);
                    } else {
                        home.parent.appendChild(node);
                    }
                }
                dragHomes.delete(node);
            });
            const emptyLayer = world.querySelector("[data-abe-drag-layer]");
            if (emptyLayer && !emptyLayer.childNodes.length) emptyLayer.remove();
        }
        function ensureDragLayer() {
            let layer = world.querySelector("[data-abe-drag-layer]");
            if (!layer) {
                layer = document.createElementNS("http://www.w3.org/2000/svg", "g");
                layer.setAttribute("data-abe-drag-layer", "1");
            }
            // Keep the live drag layer above sheet groups so destination boards
            // cannot cover a piece still parented under its origin sheet group.
            if (ghost && ghost.parentNode === world) world.insertBefore(layer, ghost);
            else world.appendChild(layer);
            return layer;
        }
        function elevateDragNode(node, layer) {
            if (!dragHomes.has(node)) {
                dragHomes.set(node, {
                    parent: node.parentNode,
                    next: node.nextSibling,
                });
            }
            layer.appendChild(node);
        }
        restoreDragHomes();
        world.querySelectorAll("[data-abe-guide]").forEach((node) => node.remove());
        world.querySelectorAll("[data-abe-rotate-preview]").forEach((node) => node.remove());
        if (!preview) {
            if (ghost) ghost.remove();
            if (angleBadge) angleBadge.remove();
            return;
        }
        const dx = Number(preview.dx) || 0;
        const dy = Number(preview.dy) || 0;
        function attrSel(value) {
            return String(value || "").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
        }
        if (preview.kind === "rotate" && Array.isArray(preview.ids)) {
            const angle = Number(preview.rotation_deg) || 0;
            const pivotWorldX = Number(preview.pivotX) || 0;
            const pivotWorldY = Number(preview.pivotY) || 0;
            // Material paths are already in world millimetres; rotate about the world pivot.
            const px = pivotWorldX;
            const py = pivotWorldY;
            preview.ids.forEach((pieceKey) => {
                const instanceId = String(pieceKey).replace(/^instance:/, "");
                world.querySelectorAll(`[data-piece-key="${attrSel(pieceKey)}"], [data-piece-instance="${attrSel(instanceId)}"]`).forEach((node) => {
                    if (node.getAttribute("data-abe-base-transform") == null) {
                        node.setAttribute("data-abe-base-transform", node.getAttribute("transform") || "");
                    }
                    const base = node.getAttribute("data-abe-base-transform") || "";
                    // Preview delta from the committed session angle already in the base transform.
                    const committed = Number(node.getAttribute("data-rotation-deg")) || 0;
                    const delta = angle - committed;
                    node.setAttribute(
                        "transform",
                        `${base} rotate(${delta},${px},${py})`.trim()
                    );
                    node.setAttribute("data-abe-drag-shift", "1");
                });
            });
            world.querySelectorAll("[data-abe-selection-chrome]").forEach((node) => {
                if (node.getAttribute("data-abe-base-transform") == null) {
                    node.setAttribute("data-abe-base-transform", node.getAttribute("transform") || "");
                }
                const base = node.getAttribute("data-abe-base-transform") || "";
                const committed = Number(node.getAttribute("data-rotation-deg")) || 0;
                node.setAttribute("transform", `${base} rotate(${angle - committed},${px},${py})`.trim());
                node.setAttribute("data-abe-drag-shift", "1");
            });
            if (!angleBadge) {
                angleBadge = document.createElementNS("http://www.w3.org/2000/svg", "text");
                angleBadge.setAttribute("data-abe-angle-badge", "1");
                angleBadge.setAttribute("pointer-events", "none");
                angleBadge.setAttribute("fill", preview.valid ? "#12b76a" : "#f04438");
                angleBadge.setAttribute("font-size", "14");
                world.appendChild(angleBadge);
            }
            const display = Number(preview.display_deg != null ? preview.display_deg : preview.rotation_deg) || 0;
            angleBadge.textContent = `${Math.round(display * 10) / 10}°`;
            angleBadge.setAttribute("x", String(pivotWorldX + 12));
            angleBadge.setAttribute("y", String(pivotWorldY - 12));
            angleBadge.setAttribute("fill", preview.valid ? "#12b76a" : "#f04438");
            if (ghost) ghost.style.display = "none";
            return;
        }
        if (angleBadge) angleBadge.remove();
        if (preview.kind === "piece" && Array.isArray(preview.ids)) {
            const dragLayer = ensureDragLayer();
            preview.ids.forEach((pieceKey) => {
                const instanceId = String(pieceKey).replace(/^instance:/, "");
                world.querySelectorAll(`[data-piece-key="${attrSel(pieceKey)}"], [data-piece-instance="${attrSel(instanceId)}"], [data-abe-selection-for="${attrSel(pieceKey)}"]`).forEach((node) => {
                    if (node.getAttribute("data-abe-base-transform") == null) {
                        node.setAttribute("data-abe-base-transform", node.getAttribute("transform") || "");
                    }
                    const base = node.getAttribute("data-abe-base-transform") || "";
                    elevateDragNode(node, dragLayer);
                    node.setAttribute("transform", `${base} translate(${dx},${dy})`.trim());
                    node.setAttribute("data-abe-drag-shift", "1");
                });
            });
        } else if (preview.kind === "board") {
            const sheet = String(preview.sheetNo);
            world.querySelectorAll(`[data-sheet-group="${attrSel(sheet)}"]`).forEach((node) => {
                // Outer host only: nested matches would inherit this translate and
                // receive a second one if also selected.
                if (node.parentNode !== world) return;
                if (node.getAttribute("data-abe-base-transform") == null) {
                    node.setAttribute("data-abe-base-transform", node.getAttribute("transform") || "");
                }
                const base = node.getAttribute("data-abe-base-transform") || "";
                node.setAttribute("transform", `${base} translate(${dx},${dy})`.trim());
                node.setAttribute("data-abe-drag-shift", "1");
            });
        }
        if (!ghost) {
            ghost = document.createElementNS("http://www.w3.org/2000/svg", "rect");
            ghost.setAttribute("data-abe-ghost", "1");
            ghost.setAttribute("fill", "none");
            ghost.setAttribute("stroke-dasharray", "8 6");
            ghost.setAttribute("stroke-width", "2");
            ghost.setAttribute("pointer-events", "none");
            world.appendChild(ghost);
        }
        ghost.setAttribute("stroke", preview.valid ? "#12b76a" : "#f04438");
        ghost.setAttribute("x", String((Number(preview.ghostX) || 0)));
        ghost.setAttribute("y", String((Number(preview.ghostY) || 0)));
        ghost.setAttribute("width", String(Math.max(1, Number(preview.ghostW) || 40)));
        ghost.setAttribute("height", String(Math.max(1, Number(preview.ghostH) || 40)));
        ghost.style.display = preview.kind === "piece" ? "block" : "none";

        if (preview.snapped && Array.isArray(preview.guides)) {
            preview.guides.forEach((guide) => {
                const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
                line.setAttribute("data-abe-guide", "1");
                if (guide.kind) line.setAttribute("data-abe-guide-kind", String(guide.kind));
                if (guide.mode) line.setAttribute("data-abe-guide-mode", String(guide.mode));
                line.setAttribute("x1", String(Number(guide.x1) || 0));
                line.setAttribute("y1", String(Number(guide.y1) || 0));
                line.setAttribute("x2", String(Number(guide.x2) || 0));
                line.setAttribute("y2", String(Number(guide.y2) || 0));
                // Piece-to-piece alignment is a solid red stroke. Kerf and board
                // edges stay blue and dashed so they are not read as the same cue.
                const isAlignment = guide.kind === "alignment";
                line.setAttribute("stroke", isAlignment ? "#d92d20" : "#0b5fff");
                line.setAttribute("stroke-width", isAlignment ? "2" : "1.25");
                if (!isAlignment) line.setAttribute("stroke-dasharray", "6 4");
                line.setAttribute("vector-effect", "non-scaling-stroke");
                line.setAttribute("pointer-events", "none");
                world.appendChild(line);
            });
        }
    }

    function marqueeModeOf(rect) {
        return rect && rect.mode === "crossing" ? "crossing" : "window";
    }

    function marqueeDarkTheme() {
        if (typeof document === "undefined") return false;
        const root = document.documentElement;
        const body = document.body;
        return Boolean(
            (root && root.getAttribute("data-theme") === "dark")
            || (body && body.getAttribute("data-theme") === "dark")
        );
    }

    function applyMarqueeOverlayStyle(node, mode) {
        const crossing = mode === "crossing";
        const dark = marqueeDarkTheme();
        node.setAttribute("data-abe-marquee-mode", crossing ? "crossing" : "window");
        node.setAttribute("class", crossing ? "abe-marquee is-crossing" : "abe-marquee is-window");
        if (crossing) {
            node.setAttribute("fill", dark ? "rgba(61, 220, 132, 0.2)" : "rgba(34, 160, 74, 0.16)");
            node.setAttribute("stroke", dark ? "#3ddc84" : "#1f9d4d");
            node.setAttribute("stroke-dasharray", "6 4");
        } else {
            node.setAttribute("fill", dark ? "rgba(77, 163, 255, 0.2)" : "rgba(11, 95, 255, 0.14)");
            node.setAttribute("stroke", dark ? "#4da3ff" : "#0b5fff");
            node.removeAttribute("stroke-dasharray");
        }
        node.setAttribute("stroke-width", "1.25");
        node.setAttribute("vector-effect", "non-scaling-stroke");
    }

    function patchMarqueeOverlay(host, rect) {
        const world = host && host.querySelector(".abe-world");
        if (!world) return;
        let node = world.querySelector("[data-abe-marquee]");
        if (!rect || !(Number(rect.w) > 0 || Number(rect.h) > 0)) {
            if (node) node.remove();
            return;
        }
        if (!node) {
            node = document.createElementNS("http://www.w3.org/2000/svg", "rect");
            node.setAttribute("data-abe-marquee", "1");
            node.setAttribute("pointer-events", "none");
            world.appendChild(node);
        }
        applyMarqueeOverlayStyle(node, marqueeModeOf(rect));
        node.setAttribute("x", String(Number(rect.x) || 0));
        node.setAttribute("y", String(Number(rect.y) || 0));
        node.setAttribute("width", String(Math.max(0, Number(rect.w) || 0)));
        node.setAttribute("height", String(Math.max(0, Number(rect.h) || 0)));
    }

    function setPieceSelectedClass(node, selected) {
        if (!node || !node.classList) return;
        node.classList.toggle("is-selected", Boolean(selected));
    }

    function patchMarqueePreview(host, preview) {
        const world = host && host.querySelector(".abe-world");
        if (!world) return;
        if (typeof world.querySelectorAll === "function") {
            world.querySelectorAll("[data-abe-marquee-preview]").forEach((node) => node.remove());
        }
        if (!preview) return;
        const session = preview.session;
        const committed = new Set(
            (preview.committedKeys || []).map((key) => String(key || "").trim()).filter(Boolean)
        );
        const previewKeys = Array.isArray(preview.keys)
            ? preview.keys.map((key) => String(key || "").trim()).filter(Boolean)
            : null;
        const active = preview.restore || !previewKeys ? committed : new Set(previewKeys);
        if (typeof world.querySelectorAll === "function") {
            world.querySelectorAll("[data-piece-key]").forEach((node) => {
                const key = String(node.getAttribute("data-piece-key") || "").trim();
                if (!key) return;
                setPieceSelectedClass(node, active.has(key));
            });
        }
        if (preview.restore || !previewKeys || !session || !session.pieces) return;
        const MoveGeometry = window.AlmdinaBoardEditor && window.AlmdinaBoardEditor.MoveGeometry;
        if (!MoveGeometry || typeof MoveGeometry.worldFootprint !== "function") return;
        previewKeys.forEach((key) => {
            const piece = session.pieces[key];
            if (!piece) return;
            const worldFp = MoveGeometry.worldFootprint(piece, session.boards);
            const framePoints = (worldFp.points && worldFp.points.length >= 3)
                ? worldFp.points
                : [
                    [worldFp.bounds.x, worldFp.bounds.y],
                    [worldFp.bounds.x + worldFp.bounds.w, worldFp.bounds.y],
                    [worldFp.bounds.x + worldFp.bounds.w, worldFp.bounds.y + worldFp.bounds.h],
                    [worldFp.bounds.x, worldFp.bounds.y + worldFp.bounds.h],
                ];
            const framePath = pointsToPath(framePoints, true);
            if (!framePath) return;
            const group = document.createElementNS("http://www.w3.org/2000/svg", "g");
            group.setAttribute("class", "abe-selection-chrome");
            group.setAttribute("data-abe-marquee-preview", "1");
            group.setAttribute("data-abe-selection-for", key);
            group.setAttribute("pointer-events", "none");
            const outline = document.createElementNS("http://www.w3.org/2000/svg", "path");
            outline.setAttribute("class", "abe-selection-outline");
            outline.setAttribute("d", framePath);
            outline.setAttribute("fill", "none");
            outline.setAttribute("stroke", "#0b5fff");
            outline.setAttribute("stroke-width", "2");
            outline.setAttribute("vector-effect", "non-scaling-stroke");
            outline.setAttribute("pointer-events", "none");
            group.appendChild(outline);
            world.appendChild(group);
        });
    }

    function patchMeasureOverlay(host, lines, scale) {
        const world = host && host.querySelector(".abe-world");
        if (!world) return;
        world.querySelectorAll("[data-abe-measure]").forEach((node) => node.remove());
        const rows = Array.isArray(lines) ? lines : [];
        host.__abeMeasureLines = rows;
        const safeScale = Math.max(0.05, Number(scale) || Number((host.__abeWorldMetrics || {}).scale) || 1);
        const fontMm = Math.max(10 / safeScale, 2.4);
        rows.forEach((row) => {
            if (!row || !row.start || !row.end) return;
            const color = row.style === "alt" ? "#c026d3" : "#ea580c";
            const group = document.createElementNS("http://www.w3.org/2000/svg", "g");
            group.setAttribute("data-abe-measure", "1");
            group.setAttribute("pointer-events", "none");
            const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
            line.setAttribute("x1", String(row.start[0]));
            line.setAttribute("y1", String(row.start[1]));
            line.setAttribute("x2", String(row.end[0]));
            line.setAttribute("y2", String(row.end[1]));
            line.setAttribute("stroke", color);
            line.setAttribute("stroke-width", "1.35");
            line.setAttribute("vector-effect", "non-scaling-stroke");
            line.setAttribute("pointer-events", "none");
            if (row.dashed !== false || row.style === "committed" || row.style === "alt") {
                line.setAttribute("stroke-dasharray", "7 5");
            }
            group.appendChild(line);
            [[row.start, "start"], [row.end, "end"]].forEach((entry) => {
                const tick = document.createElementNS("http://www.w3.org/2000/svg", "circle");
                tick.setAttribute("cx", String(entry[0][0]));
                tick.setAttribute("cy", String(entry[0][1]));
                tick.setAttribute("r", String(2.2 / safeScale));
                tick.setAttribute("fill", color);
                tick.setAttribute("pointer-events", "none");
                group.appendChild(tick);
            });
            if (row.label) {
                const midX = (Number(row.start[0]) + Number(row.end[0])) / 2;
                const midY = (Number(row.start[1]) + Number(row.end[1])) / 2;
                const dx = Number(row.end[0]) - Number(row.start[0]);
                const dy = Number(row.end[1]) - Number(row.start[1]);
                const len = Math.hypot(dx, dy) || 1;
                const ox = (-dy / len) * (8 / safeScale);
                const oy = (dx / len) * (8 / safeScale);
                const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
                text.setAttribute("x", String(midX + ox));
                text.setAttribute("y", String(midY + oy));
                text.setAttribute("text-anchor", "middle");
                text.setAttribute("dominant-baseline", "middle");
                text.setAttribute("font-size", String(fontMm));
                text.setAttribute("font-weight", "700");
                text.setAttribute("fill", color);
                text.setAttribute("paint-order", "stroke");
                text.setAttribute("stroke", "#fff");
                text.setAttribute("stroke-width", String(3 / safeScale));
                text.setAttribute("pointer-events", "none");
                text.setAttribute("direction", "ltr");
                text.textContent = String(row.label);
                group.appendChild(text);
            }
            world.appendChild(group);
        });
    }

    function editorModeSwitch(mode) {
        const current = mode === "drawing" ? "drawing" : "board";
        const button = (value, label) => {
            const pressed = current === value;
            return `<button type="button" class="abe-mode-btn${pressed ? " is-active" : ""}" data-abe-editor-mode="${value}" aria-pressed="${pressed ? "true" : "false"}">${esc(__(label))}</button>`;
        };
        return `<div class="abe-mode-switch" role="group" aria-label="${esc(__("Editor mode"))}">${button("board", "Board")}${button("drawing", "Drawing")}</div>`;
    }

    const DRAWING_TOOL_ICONS = {
        select: "mouse-pointer-2",
        polyline: "spline",
        shapes: "shapes",
        pen: "pen-tool",
        text: "type",
        node_edit: "waypoints",
        snap: "magnet",
        reference_image: "image",
    };

    function drawingToolControl(tool, label, pressed, enabled, extraAttrs) {
        const translated = __(label);
        const icon = frappeIcon(DRAWING_TOOL_ICONS[tool] || "circle");
        if (!enabled && tool !== "select" && tool !== "polyline") {
            return `<span class="abe-drawing-tool abe-tool-btn" aria-disabled="true" title="${esc(translated)}">${icon}</span>`;
        }
        const extras = extraAttrs || "";
        const pressedAttr = extras.indexOf("aria-pressed=") >= 0 ? "" : ` aria-pressed="${pressed ? "true" : "false"}"`;
        const toolAttr = extras.indexOf("data-abe-") >= 0 ? "" : ` data-abe-drawing-tool="${esc(tool)}"`;
        return `<button type="button" class="alm-btn-secondary abe-drawing-tool abe-tool-btn${pressed ? " is-active" : ""}"${toolAttr}${pressedAttr}${enabled ? "" : " disabled"}${extras} title="${esc(translated)}" aria-label="${esc(translated)}">${icon}</button>`;
    }

    function iconAction(className, iconName, label, attrs, alreadyTranslated) {
        const translated = alreadyTranslated ? label : __(label);
        return `<button type="button" class="alm-btn-secondary abe-tool-btn ${className}"${attrs || ""} title="${esc(translated)}" aria-label="${esc(translated)}">${frappeIcon(iconName)}</button>`;
    }

    function cutProblemHtml(drawing) {
        const problem = drawing && drawing.cutProblem;
        if (!problem || !problem.messageKey) return "";
        const size = problem.widthCm != null && problem.lengthCm != null
            ? __("Door {0}. Size {1} × {2} cm. {3}")
                .replace("{0}", String(problem.label || ""))
                .replace("{1}", String(problem.widthCm))
                .replace("{2}", String(problem.lengthCm))
                .replace("{3}", __(problem.messageKey))
            : __(problem.messageKey);
        return `<div class="abe-cut-problem" data-abe-cut-problem="1" role="alert">
            <strong>${esc(__("Invalid cut outline"))}</strong>
            <span>${esc(size)}</span>
            <button type="button" data-abe-drawing-action="select-problem">${esc(__("Select the problem path"))}</button>
            <button type="button" data-abe-drawing-action="clear-problem">${esc(__("Clear cut outline"))}</button>
        </div>`;
    }

    function drawingWorkspaceHtml(storeView) {
        if ((storeView && storeView.editorMode) !== "drawing") return "";
        const target = (storeView && storeView.drawingTarget) || {};
        const drawing = storeView.drawingView || {};
        const EditorMode = window.AlmdinaBoardEditor && window.AlmdinaBoardEditor.EditorMode;
        const tools = (EditorMode && EditorMode.futureTools) || [];
        const enabled = target.status === "special" && target.canEdit === true && drawing.ready !== false;
        const activeTool = drawing.tool || "select";
        const historyHtml = `
            <span class="abe-tool-sep" aria-hidden="true"></span>
            ${iconAction("abe-drawing-history", "undo-2", "Undo", ` data-abe-drawing-history="undo"${drawing.canUndo ? "" : " disabled"}`)}
            ${iconAction("abe-drawing-history", "redo-2", "Redo", ` data-abe-drawing-history="redo"${drawing.canRedo ? "" : " disabled"}`)}
        `;
        const toolHtml = tools.map((tool) => {
            if (tool.id === "select" || tool.id === "polyline") {
                return drawingToolControl(tool.id, tool.labelKey, activeTool === tool.id, enabled);
            }
            if ((tool.id === "shapes" || tool.id === "node_edit" || tool.id === "pen" || tool.id === "text") && enabled) {
                return drawingToolControl(tool.id, tool.labelKey, activeTool === tool.id, true);
            }
            if (tool.id === "snap" && enabled) {
                const settings = drawing.snapSettings || {};
                const snapOn = settings.enabled !== false;
                const menuOpen = drawing.snapMenuOpen === true;
                return drawingToolControl("snap", tool.labelKey, menuOpen, true, ` data-abe-snap-toggle="1" aria-pressed="${snapOn ? "true" : "false"}"`);
            }
            if (tool.id === "reference_image" && enabled) {
                const menuOpen = drawing.referenceMenuOpen === true;
                return drawingToolControl("reference_image", tool.labelKey, menuOpen, true, ` data-abe-reference-toggle="1"`);
            }
            return drawingToolControl(tool.id, tool.labelKey, false, false);
        }).join("");
        return `<div class="abe-drawing-tools" data-abe-drawing-workspace="1" role="group" aria-label="${esc(__("Drawing tools"))}">${toolHtml}${historyHtml}</div>`;
    }

    function pageDirection() {
        const locale = window.AlmdinaLocale;
        if (locale && typeof locale.direction === "function") return locale.direction();
        return (frappe.boot && frappe.boot.lang === "ar") ? "rtl" : "ltr";
    }

    function formatMeasureMm(value) {
        if (value == null || value === "") return "";
        const number = Number(value);
        if (!Number.isFinite(number)) return "";
        return String(Math.round(number * 1000) / 1000);
    }

    function formatMeasureAngle(value) {
        if (value == null || value === "") return "";
        const number = Number(value);
        if (!Number.isFinite(number)) return "";
        let wrapped = number % 360;
        if (wrapped < 0) wrapped += 360;
        if (Math.abs(wrapped) < 1e-9 || Math.abs(wrapped - 360) < 1e-9) wrapped = 0;
        return String(Math.round(wrapped * 1000) / 1000);
    }

    function drawingMeasureHtml(storeView, activeTool, pieceEnabled) {
        if (!pieceEnabled) return "";
        const drawing = (storeView && storeView.drawingView) || {};
        const measure = drawing.measure || null;
        if (activeTool === "polyline") {
            return measureFieldsHtml(measure || { mode: "draw", enabled: false });
        }
        if (!measure || (measure.mode !== "edit" && measure.mode !== "closed")) return "";
        if (measure.mode === "closed") {
            return `<p class="abe-drawing-closed" data-abe-drawing-closed="1">${esc(__(measure.messageKey || "Closed paths cannot be resized one segment at a time."))}</p>`;
        }
        return measureFieldsHtml(measure);
    }

    function measureFieldsHtml(measure) {
        const source = measure || {};
        const enabled = source.enabled === true;
        const lengthValue = source.lengthLocked
            ? String(source.lengthText == null ? "" : source.lengthText)
            : formatMeasureMm(source.lengthMm);
        const angleValue = source.angleLocked
            ? String(source.angleText == null ? "" : source.angleText)
            : formatMeasureAngle(source.angleDeg);
        const disabled = enabled ? "" : " disabled";
        const lengthLocked = source.lengthLocked ? ` data-locked="1"` : "";
        const angleLocked = source.angleLocked ? ` data-locked="1"` : "";
        const title = enabled
            ? ""
            : ` title="${esc(__("Click a start point before entering a length."))}"`;
        const lengthInvalid = source.errorField === "length" ? ` aria-invalid="true"` : "";
        const angleInvalid = source.errorField === "angle" ? ` aria-invalid="true"` : "";
        const error = source.errorKey
            ? `<p class="abe-drawing-measure-error" data-abe-drawing-measure-error="1" role="alert">${esc(__(source.errorKey))}</p>`
            : "";
        return `<div class="abe-drawing-measure" data-abe-drawing-measure="1" data-abe-measure-mode="${esc(source.mode || "draw")}" dir="${esc(pageDirection())}"${title}>
            <label>
                <span>${esc(__("Length (mm)"))}</span>
                <input type="text" inputmode="decimal" dir="ltr" autocomplete="off" spellcheck="false" data-abe-drawing-length="1" value="${esc(lengthValue)}"${disabled}${lengthLocked}${lengthInvalid} aria-label="${esc(__("Length (mm)"))}" />
            </label>
            <label>
                <span>${esc(__("Angle (°)"))}</span>
                <input type="text" inputmode="decimal" dir="ltr" autocomplete="off" spellcheck="false" data-abe-drawing-angle="1" value="${esc(angleValue)}"${disabled}${angleLocked}${angleInvalid} aria-label="${esc(__("Angle (°)"))}" />
            </label>
            ${error}
            ${source.hintKey ? `<p class="abe-drawing-closed">${esc(__(source.hintKey))}</p>` : ""}
        </div>`;
    }

    function penSettingsHtml(drawing, enabled) {
        if (!enabled || !drawing || drawing.tool !== "pen") return "";
        const Space = window.AlmdinaBoardEditor && window.AlmdinaBoardEditor.DrawingSpace;
        const levels = Space && Space.penTools ? Space.penTools() : [];
        const current = drawing.pen && drawing.pen.smoothing ? drawing.pen.smoothing : "low";
        const closeDisabled = drawing.pen && drawing.pen.canClose ? "" : " disabled";
        return `<div class="abe-pen-settings" data-abe-pen-settings="1" dir="${esc(pageDirection())}">
            <span>${esc(__("Smoothing"))}</span>
            <div role="group" aria-label="${esc(__("Smoothing"))}">${levels.map((level) => {
                const active = current === level.id;
                return `<button type="button" class="abe-pen-level${active ? " is-active" : ""}" data-abe-pen-smoothing="${esc(level.id)}" aria-pressed="${active ? "true" : "false"}">${esc(__(level.labelKey))}</button>`;
            }).join("")}</div>
            <button type="button" data-abe-drawing-action="close-pen"${closeDisabled}>${esc(__("Close path"))}</button>
        </div>`;
    }

    function snapMenuHtml(drawing, enabled) {
        if (!enabled || !drawing || drawing.snapMenuOpen !== true) return "";
        const settings = drawing.snapSettings || {};
        const box = (key, label) => {
            const checked = key === "grid" ? settings.grid === true : settings[key] !== false;
            return `<label><input type="checkbox" data-abe-snap-option="${esc(key)}"${checked ? " checked" : ""} />${esc(__(label))}</label>`;
        };
        const spacing = [1, 5, 10, 25, 50].indexOf(Number(settings.spacing)) >= 0 ? Number(settings.spacing) : 10;
        const options = [1, 5, 10, 25, 50].map((step) => (
            `<option value="${step}"${step === spacing ? " selected" : ""}>${step} mm</option>`
        )).join("");
        return `<div class="abe-snap-menu" data-abe-snap-menu="1" dir="${esc(pageDirection())}">
            ${box("enabled", "Smart Snap")}
            ${box("endpoint", "Endpoint")}
            ${box("midpoint", "Midpoint")}
            ${box("intersection", "Intersection")}
            ${box("alignment", "Horizontal / Vertical")}
            ${box("grid", "Grid")}
            <label><span>${esc(__("Grid spacing"))}</span><select data-abe-snap-spacing="1" aria-label="${esc(__("Grid spacing"))}">${options}</select></label>
        </div>`;
    }

    function referenceMenuHtml(drawing, enabled) {
        if (!enabled || !drawing || drawing.referenceMenuOpen !== true) return "";
        const rows = (drawing.references || []).map((reference, index) => {
            const selected = reference.selected ? " is-active" : "";
            const selectLabel = `${__("Reference image")} ${index + 1}`;
            return `<span class="abe-reference-row${selected}">
                ${iconAction("", "image", selectLabel, ` data-abe-reference-select="${esc(reference.id)}"`, true)}
                ${iconAction("", reference.hidden ? "eye" : "eye-off", reference.hidden ? "Show reference image" : "Hide reference image", ` data-abe-reference-action="hide" data-abe-reference-id="${esc(reference.id)}"`)}
                ${iconAction("", reference.locked ? "lock-open" : "lock", reference.locked ? "Unlock reference image" : "Lock reference image", ` data-abe-reference-action="lock" data-abe-reference-id="${esc(reference.id)}"`)}
                ${iconAction("", "trash-2", "Delete reference image", ` data-abe-reference-action="delete" data-abe-reference-id="${esc(reference.id)}"`)}
            </span>`;
        }).join("");
        return `<div class="abe-reference-menu" data-abe-reference-menu="1" dir="${esc(pageDirection())}">
            ${iconAction("", "upload", "Upload reference image", ` data-abe-reference-upload="1"`)}
            <input type="file" accept="image/*,.svg,.heic" data-abe-reference-file="1" hidden />
            ${rows}
        </div>`;
    }

    function referenceFormHtml(drawing) {
        const form = drawing && drawing.referenceForm;
        if (!form) return "";
        const field = (key, label, value) => `<label class="abe-metric"><span>${esc(__(label))}</span><input type="text" inputmode="decimal" dir="ltr" autocomplete="off" spellcheck="false" data-abe-reference-field="${esc(key)}" value="${esc(value)}" aria-label="${esc(__(label))}" /></label>`;
        const percent = Math.round(Number(form.opacity) * 1000) / 10;
        const calibration = form.calibration
            ? `<p class="abe-reference-note" data-abe-reference-calibration="1">${esc(__("Calibrated"))}: <span dir="ltr">${esc(form.calibration.known_distance_mm)} mm</span></p>`
            : (form.calibrating
                ? `<p class="abe-reference-note">${esc(__(form.calibrationMessage || "Pick the first point on the image."))}${form.currentDistance != null ? ` <span dir="ltr">${esc(form.currentDistance)} mm</span>` : ""}</p>
                    <label><span>${esc(__("Known distance (mm)"))}</span><input type="text" inputmode="decimal" dir="ltr" data-abe-reference-known="1" value="${esc(form.knownText || "")}" /></label>
                    ${iconAction("", "crosshair", "Apply calibration", ` data-abe-reference-action="apply-calibration"`)}`
                : "");
        return `<div class="abe-reference-form" data-abe-reference-form="1" dir="${esc(pageDirection())}">
            ${field("x_mm", "Drawing X (mm)", form.x_mm)}
            ${field("y_mm", "Drawing Y (mm)", form.y_mm)}
            ${field("width_mm", "Width (mm)", form.width_mm)}
            ${field("height_mm", "Height (mm)", form.height_mm)}
            ${field("rotation_deg", "Angle (°)", form.rotation_deg)}
            <label><span>${esc(__("Opacity (%)"))}</span><input type="range" min="0" max="100" step="1" dir="ltr" data-abe-reference-opacity="1" value="${esc(percent)}" aria-label="${esc(__("Opacity (%)"))}" /></label>
            <label><input type="checkbox" data-abe-reference-aspect="1"${form.aspectLocked !== false ? " checked" : ""} />${esc(__("Lock aspect ratio"))}</label>
            ${iconAction("", "crosshair", "Calibrate", ` data-abe-reference-action="calibrate"`)}
            ${calibration}
        </div>`;
    }

    function shapeMenuHtml(drawing) {
        if (!drawing || drawing.tool !== "shapes") return "";
        const Space = window.AlmdinaBoardEditor && window.AlmdinaBoardEditor.DrawingSpace;
        const tools = Space && Space.shapeTools ? Space.shapeTools() : [];
        return `<div class="abe-shape-menu" role="group" aria-label="${esc(__("Shapes"))}">${tools.map((tool) => {
            const active = drawing.shapeKind === tool.id;
            return `<button type="button" class="abe-shape-kind${active ? " is-active" : ""}" data-abe-shape-kind="${esc(tool.id)}" aria-pressed="${active ? "true" : "false"}">${esc(__(tool.labelKey))}</button>`;
        }).join("")}</div>`;
    }

    function shapeFormHtml(drawing) {
        const form = drawing && drawing.shapeForm;
        const actions = form && form.actions || {};
        const hasActions = actions.convert || actions.copy || actions.paste || actions.remove || actions.insert;
        if (!form || ((!form.fields || !form.fields.length) && !hasActions)) return "";
        const corners = [
            ["top_left", "Top left"],
            ["top_right", "Top right"],
            ["bottom_left", "Bottom left"],
            ["bottom_right", "Bottom right"],
        ];
        const fields = (form.fields || []).map((field) => {
            if (field.key === "corner") {
                const options = corners.map(([value, label]) => (
                    `<option value="${esc(value)}"${String(field.value) === value ? " selected" : ""}>${esc(__(label))}</option>`
                )).join("");
                return `<label class="abe-metric"><span>${esc(__(field.labelKey))}</span><select data-abe-shape-field="${esc(field.key)}" aria-label="${esc(__(field.labelKey))}">${options}</select></label>`;
            }
            return `<label class="abe-metric"><span>${esc(__(field.labelKey))}</span><input type="text" inputmode="decimal" dir="ltr" autocomplete="off" spellcheck="false" data-abe-shape-field="${esc(field.key)}" value="${esc(field.value == null ? "" : field.value)}" aria-label="${esc(__(field.labelKey))}" /></label>`;
        }).join("");
        const error = form.errorKey
            ? `<p class="abe-drawing-measure-error" data-abe-shape-error="1" role="alert">${esc(__(form.errorKey))}</p>`
            : "";
        const buttons = [
            actions.convert ? `<button type="button" data-abe-drawing-action="convert" title="${esc(__("Convert the shape into independent nodes and segments so its geometry can be edited."))}">${esc(__("Convert to path"))}</button>` : "",
            actions.copy ? `<button type="button" data-abe-drawing-action="copy">${esc(__("Copy"))}</button>` : "",
            actions.paste ? `<button type="button" data-abe-drawing-action="paste">${esc(__("Paste"))}</button>` : "",
            actions.remove ? `<button type="button" data-abe-drawing-action="remove">${esc(__("Delete"))}</button>` : "",
            actions.insert ? `<button type="button" data-abe-drawing-action="insert-node">${esc(__("Add node"))}</button>` : "",
        ].join("");
        const actionRow = buttons ? `<div class="abe-drawing-actions">${buttons}</div>` : "";
        return `<div class="abe-drawing-measure abe-shape-form" data-abe-shape-form="1" data-abe-shape-mode="${esc(form.mode || "create")}" dir="${esc(pageDirection())}">${fields}${error}${actionRow}</div>`;
    }

    function referenceImageMarkup(reference, scale) {
        const world = reference && reference.world;
        const width = Number(reference && reference.widthMm);
        const height = Number(reference && reference.heightMm);
        if (!world || !(width > 0) || !(height > 0)) return "";
        const a = (world.xAxis.x - world.origin.x) / width;
        const b = (world.xAxis.y - world.origin.y) / width;
        const c = (world.yAxis.x - world.origin.x) / height;
        const d = (world.yAxis.y - world.origin.y) / height;
        const matrix = `matrix(${a} ${b} ${c} ${d} ${world.origin.x} ${world.origin.y})`;
        const opacity = reference.opacity == null ? 0.5 : reference.opacity;
        const image = reference.href
            ? `<image data-abe-reference-image="${esc(reference.id)}" href="${esc(reference.href)}" width="${width}" height="${height}" transform="${matrix}" opacity="${opacity}" pointer-events="none" preserveAspectRatio="none"/>`
            : `<g data-abe-reference-image="${esc(reference.id)}" transform="${matrix}" pointer-events="none"><rect width="${width}" height="${height}" fill="none" stroke="#98a2b3" stroke-dasharray="6 4" vector-effect="non-scaling-stroke"/></g>`;
        if (!reference.selected || !reference.interactive) return image;
        const corners = [world.origin, world.xAxis, {
            x: world.xAxis.x + (world.yAxis.x - world.origin.x),
            y: world.xAxis.y + (world.yAxis.y - world.origin.y),
        }, world.yAxis];
        const outline = corners.map((point) => `${point.x},${point.y}`).join(" ");
        const handles = reference.locked ? "" : ["nw", "ne", "se", "sw"].map((corner, index) => {
            const point = corners[index === 0 ? 0 : (index === 1 ? 1 : (index === 2 ? 2 : 3))];
            return `<circle data-abe-reference-handle="${esc(corner)}" data-abe-reference-id="${esc(reference.id)}" cx="${point.x}" cy="${point.y}" r="${6 / scale}" fill="#fff" stroke="#0b5fff" pointer-events="all"/>`;
        }).join("") + `<circle data-abe-reference-handle="rotate" data-abe-reference-id="${esc(reference.id)}" cx="${(world.origin.x + world.xAxis.x) / 2}" cy="${(world.origin.y + world.xAxis.y) / 2 - (16 / scale)}" r="${6 / scale}" fill="#f79009" stroke="#7a2e0e" pointer-events="all"/>`;
        return `${image}<polygon data-abe-reference-bounds="${esc(reference.id)}" points="${outline}" fill="none" stroke="#0b5fff" stroke-width="1.2" vector-effect="non-scaling-stroke" pointer-events="none"/>${handles}`;
    }

    function proposedCutSvg(storeView) {
        const cuts = storeView && storeView.proposedCuts;
        if (!Array.isArray(cuts) || !cuts.length) return "";
        return cuts.map((cut) => {
            const points = cut.points || [];
            if (points.length < 3) return "";
            const commands = points.map((point, index) => `${index === 0 ? "M" : "L"}${point.x} ${point.y}`).join(" ") + " Z";
            const label = points[0];
            return `<g class="abe-proposed-cut" data-abe-proposed-cut="${esc(cut.pieceInstanceId || "")}" pointer-events="none"><path d="${commands}" fill="none" stroke="#b54708" stroke-width="2" stroke-dasharray="7 3" vector-effect="non-scaling-stroke"/><text x="${label.x}" y="${label.y}" font-size="12" fill="#b54708">${esc(__("Proposed cut"))}</text></g>`;
        }).join("");
    }

    function drawingPathPaint(path) {
        if (path.selected) return { stroke: "#0b5fff", width: 2.4, dash: "" };
        if (path.role === "manufacturing_outer" && path.problem) return { stroke: "#d92d20", width: 2.2, dash: ' stroke-dasharray="5 3"' };
        if (path.role === "manufacturing_outer") return { stroke: "#b54708", width: 2.2, dash: "" };
        if (path.role === "annotation") return { stroke: "#667085", width: 1.4, dash: ' stroke-dasharray="2 3"' };
        return { stroke: "#344054", width: 1.6, dash: "" };
    }

    function pathFormHtml(drawing) {
        const form = drawing && drawing.pathForm;
        if (!form) return "";
        const role = form.role || "construction";
        const current = { construction: "role-construction", annotation: "role-annotation", manufacturing_outer: "role-manufacturing" }[role];
        const button = (value, label) => `<button type="button" data-abe-drawing-action="${value}"${current === value ? ' aria-pressed="true"' : ""}>${esc(__(label))}</button>`;
        const clear = role === "manufacturing_outer"
            ? `<button type="button" data-abe-drawing-action="role-clear">${esc(__("Clear cut outline"))}</button>`
            : "";
        const validate = role === "manufacturing_outer"
            ? `<button type="button" data-abe-drawing-action="validate-path">${esc(__("Validate cut outline"))}</button>`
            : "";
        return `<div class="abe-path-form abe-drawing-actions" data-abe-path-form="1">
            <span>${esc(__("Path purpose"))}</span>
            ${button("role-construction", "Guide line")}
            ${button("role-annotation", "Note")}
            ${button("role-manufacturing", "Cut outline")}
            ${clear}
            ${validate}
            <label class="abe-metric">${esc(__("Move X (mm)"))}<input data-abe-path-dx="1" inputmode="decimal" dir="ltr" value="0"></label>
            <label class="abe-metric">${esc(__("Move Y (mm)"))}<input data-abe-path-dy="1" inputmode="decimal" dir="ltr" value="0"></label>
            <button type="button" data-abe-drawing-action="move-path">${esc(__("Move path"))}</button>
        </div>`;
    }

    function drawingOverlaySvg(storeView, scale) {
        const drawing = storeView && storeView.drawingView;
        if (!drawing || storeView.editorMode !== "drawing") return "";
        const safeScale = Math.max(0.05, Number(scale) || 1);
        const nodeRadius = 4.5 / safeScale;
        const selectCursor = drawing && drawing.tool === "select"
            ? (drawing.dragging ? ' style="cursor:grabbing"' : ' style="cursor:grab"')
            : "";
        const parts = [];
        (drawing.references || []).forEach((reference) => {
            if (reference.hidden) return;
            parts.push(referenceImageMarkup(reference, safeScale));
        });
        (drawing.paths || []).forEach((path) => {
            const points = path.points || [];
            if (!points.length) return;
            if (points.length >= 2 || path.markup) {
                const commands = path.markup || points.map((point, index) => (
                    `${index === 0 ? "M" : "L"}${point.x} ${point.y}`
                )).join(" ");
                const paint = drawingPathPaint(path);
                parts.push(`<path data-abe-drawing-path="${esc(path.id)}" data-abe-drawing-role="${esc(path.role || "construction")}"${path.problem ? ' data-abe-path-problem="1"' : ""} d="${commands}${path.markup || !path.closed ? "" : " Z"}" fill="none" stroke="${paint.stroke}" stroke-width="${paint.width}"${paint.dash} vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"${selectCursor}/>`);
                if (path.role === "manufacturing_outer" && points[0]) {
                    const mark = path.problem ? __("Cut outline problem") : __("Cut");
                    parts.push(`<text data-abe-cut-mark="${esc(path.id)}" x="${points[0].x}" y="${points[0].y}" font-size="${11 / safeScale}" fill="${paint.stroke}">${esc(mark)}</text>`);
                }
            }
            if (!path.selected && !path.active) return;
            if (drawing.tool === "select" && path.selected) return;
            points.forEach((point, index) => {
                const end = index === points.length - 1 && !path.closed;
                const start = index === 0;
                const fill = point.selected ? "#f79009" : (start ? "#12b76a" : (end ? "#0b5fff" : "#fff"));
                parts.push(`<circle data-abe-drawing-node="${esc(point.id)}" cx="${point.x}" cy="${point.y}" r="${point.selected ? nodeRadius * 1.35 : nodeRadius}" fill="${fill}" stroke="#0b5fff" stroke-width="${1.4 / safeScale}"/>`);
            });
            (path.controls || []).forEach((control) => {
                parts.push(`<circle data-abe-drawing-control="${esc(control.segmentId)}" data-abe-control-index="${esc(control.index)}" cx="${control.x}" cy="${control.y}" r="${3.2 / safeScale}" fill="#f79009" stroke="#7a2e0e" stroke-width="${1.2 / safeScale}"/>`);
            });
        });
        (drawing.texts || []).forEach((text) => {
            (text.rings || []).forEach((ring, index) => {
                if (!ring.length) return;
                const commands = ring.map((point, pointIndex) => `${pointIndex === 0 ? "M" : "L"}${point.x} ${point.y}`).join(" ");
                parts.push(`<path data-abe-drawing-text="${esc(text.id)}" data-abe-text-ring="${index}" d="${commands} Z" fill="none" stroke="${text.approved ? "#b54708" : "#175cd3"}" stroke-width="${text.selected ? 2.2 : 1.4}" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"${selectCursor}/>`);
            });
            if (!text.selected || !text.frame) return;
            const frame = text.frame;
            parts.push(`<rect data-abe-text-frame="${esc(text.id)}" x="${frame.x}" y="${frame.y}" width="${frame.width}" height="${frame.height}" fill="none" stroke="#0b5fff" stroke-width="${1.2 / safeScale}" stroke-dasharray="${4 / safeScale} ${3 / safeScale}"/>`);
            (text.handles || []).forEach((handle) => {
                parts.push(`<circle data-abe-text-handle="${esc(text.id)}" data-abe-text-handle-kind="${esc(handle.kind)}" cx="${handle.x}" cy="${handle.y}" r="${nodeRadius}" fill="#fff" stroke="#0b5fff" stroke-width="${1.4 / safeScale}"/>`);
            });
        });
        (drawing.shapes || []).forEach((shape) => {
            const points = shape.points || [];
            if (points.length < 2) return;
            const commands = points.map((point, index) => `${index === 0 ? "M" : "L"}${point.x} ${point.y}`).join(" ");
            parts.push(`<path data-abe-drawing-shape="${esc(shape.id)}" d="${commands}${shape.closed ? " Z" : ""}" fill="none" stroke="${shape.selected ? "#0b5fff" : "#344054"}" stroke-width="${shape.selected ? 2.4 : 1.6}" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"${selectCursor}/>`);
            if (!shape.selected || drawing.tool === "select") return;
            (shape.handles || []).forEach((handle) => {
                parts.push(`<circle data-abe-shape-handle="${esc(shape.id)}" cx="${handle.x}" cy="${handle.y}" r="${nodeRadius}" fill="#fff" stroke="#0b5fff" stroke-width="${1.4 / safeScale}"/>`);
            });
        });
        const resize = drawing.resize;
        if (resize && drawing.tool === "select" && Array.isArray(resize.handles)) {
            const box = (resize.corners || []).map((point) => `${point.x},${point.y}`).join(" ");
            if (box) {
                parts.push(`<polygon data-abe-resize-box="1" points="${box}" fill="none" stroke="#0b5fff" stroke-width="${1.2 / safeScale}" vector-effect="non-scaling-stroke" pointer-events="none"/>`);
            }
            const visual = 8 / safeScale;
            const hit = 18 / safeScale;
            resize.handles.forEach((handle) => {
                parts.push(`<g data-abe-resize-handle="${esc(handle.id)}" style="cursor:${esc(handle.cursor || "nwse-resize")}"><rect x="${handle.x - hit / 2}" y="${handle.y - hit / 2}" width="${hit}" height="${hit}" fill="transparent"/><rect x="${handle.x - visual / 2}" y="${handle.y - visual / 2}" width="${visual}" height="${visual}" fill="#fff" stroke="#0b5fff" stroke-width="${1.4 / safeScale}" pointer-events="none"/></g>`);
            });
            if (resize.live && resize.readout) {
                parts.push(`<text class="abe-resize-readout" data-abe-resize-readout="1" x="${resize.readout.x}" y="${resize.readout.y - (14 / safeScale)}" font-size="${12 / safeScale}" fill="#0b5fff" text-anchor="middle" pointer-events="none">${esc(resize.readout.text)}</text>`);
            }
        }
        if (drawing.preview) {
            const preview = drawing.preview;
            parts.push(`<line data-abe-drawing-preview="1" x1="${preview.x1}" y1="${preview.y1}" x2="${preview.x2}" y2="${preview.y2}" stroke="#0b5fff" stroke-width="1.4" stroke-dasharray="7 5" vector-effect="non-scaling-stroke" pointer-events="none"/>`);
        }
        if (drawing.snap) parts.push(drawingSnapMarkup(drawing.snap, safeScale));
        return parts.join("");
    }

    function drawingCursorHtml(storeView) {
        const drawing = storeView && storeView.drawingView;
        const target = storeView && storeView.drawingTarget;
        if (!drawing || storeView.editorMode !== "drawing" || drawing.tool !== "polyline") return "";
        if (!target || target.canEdit !== true) return "";
        const measure = drawing.measure || { mode: "draw", enabled: false };
        return `<div class="abe-drawing-cursor" data-abe-drawing-cursor="1" data-abe-drawing-measure="1" dir="${esc(pageDirection())}">
            ${measureFieldsHtml(measure)}
        </div>`;
    }

    function finiteScrollPair(x, y) {
        const sx = Number(x);
        const sy = Number(y);
        if (!Number.isFinite(sx) || !Number.isFinite(sy)) return null;
        return { x: sx, y: sy };
    }

    function liveCameraScroll(stage, handlers) {
        // The stage's scroll is the visual camera. Read it even when the scroll
        // listener has not yet copied the latest pointerup value into liveScroll.
        if (stage) {
            const fromStage = finiteScrollPair(stage.scrollLeft, stage.scrollTop);
            if (fromStage) return fromStage;
        }
        if (handlers && typeof handlers.readScroll === "function") {
            const value = handlers.readScroll() || {};
            return finiteScrollPair(value.x, value.y);
        }
        return null;
    }

    function render(host, storeView, handlers) {
        const projection = storeView.projection || {};
        const session = storeView.session || null;
        const sheets = projection.sheets || [];
        const elements = projection.elements || [];
        const previousStage = host.querySelector("[data-abe-stage]");
        const stageW = Math.max(
            (previousStage && previousStage.clientWidth) || host.clientWidth || 640,
            1
        );
        const stageH = Math.max(
            (previousStage && previousStage.clientHeight) || host.clientHeight || 480,
            1
        );
        let layout = sheetLayout(sheets);
        layout = mergeSessionLayout(layout, session);
        const columns = layout.columns;
        let scale = Number(storeView.viewport.scale) || 0;
        if (!storeView.viewport.opened && !storeView.viewport.userAdjusted) {
            scale = openingScale(layout.maxBoardMm, columns, stageW);
        }
        if (!(scale > 0)) scale = openingScale(layout.maxBoardMm, columns, stageW);
        const metrics = worldMetricsFor(layout, scale);
        const viewportPads = cameraPads(storeView.viewport);
        const openingFrame = (!storeView.viewport.opened && !storeView.viewport.userAdjusted)
            ? contentFrame(metrics, layout.fitBounds, scale, stageW, stageH)
            : null;
        let padX = openingFrame
            ? openingFrame.padX
            : (storeView.viewport.padX != null ? viewportPads.padX : SCENE_PAD_PX);
        let padY = openingFrame
            ? openingFrame.padY
            : (storeView.viewport.padY != null ? viewportPads.padY : SCENE_PAD_PX);
        const cameraToken = Number(storeView.viewport.cameraToken) || 0;
        // Peek only. takeCamera() commits the token after the new stage accepts
        // the scroll, so a failed paint can still apply the same command.
        const takeOwned = Boolean(
            handlers && (
                typeof handlers.cameraUnapplied === "function"
                    ? handlers.cameraUnapplied(cameraToken)
                    : (typeof handlers.takeCamera === "function" && handlers.takeCamera(cameraToken))
            )
        );
        const cameraConsumedEarly = Boolean(
            takeOwned
            && handlers
            && typeof handlers.cameraUnapplied !== "function"
            && typeof handlers.takeCamera === "function"
        );
        const cameraProtocol = Boolean(
            handlers && (
                typeof handlers.takeCamera === "function"
                || typeof handlers.cameraUnapplied === "function"
                || typeof handlers.readScroll === "function"
            )
        );
        // Repaints (drop, undo, message) keep the stage image. A new cameraToken
        // — zoom, fit, reveal, opening — supplies the scroll instead.
        const followLive = Boolean(
            cameraProtocol
            && !openingFrame
            && !takeOwned
            && (storeView.viewport.opened || storeView.viewport.userAdjusted)
        );
        const storedScrollX = Number(storeView.viewport.scrollX) || 0;
        const storedScrollY = Number(storeView.viewport.scrollY) || 0;
        let scrollX = storedScrollX;
        let scrollY = storedScrollY;
        if (openingFrame) {
            scrollX = openingFrame.scrollX;
            scrollY = openingFrame.scrollY;
        } else if (followLive) {
            const live = liveCameraScroll(previousStage, handlers);
            if (live) {
                scrollX = live.x;
                scrollY = live.y;
            }
        }
        let trailX = Number(storeView.viewport.trailX);
        let trailY = Number(storeView.viewport.trailY);
        if (!(trailX >= 0)) trailX = SCENE_PAD_PX;
        if (!(trailY >= 0)) trailY = SCENE_PAD_PX;

        // Keep on-screen world stable when mergeSessionLayout expands/shrinks mins.
        if (storeView.viewport.opened || storeView.viewport.userAdjusted) {
            const originFix = reconcileCameraWorldOrigin({
                scale,
                scrollX,
                scrollY,
                padX,
                padY,
                trailX,
                trailY,
                minX: storeView.viewport.minX != null ? storeView.viewport.minX : metrics.minX,
                minY: storeView.viewport.minY != null ? storeView.viewport.minY : metrics.minY,
            }, metrics.minX, metrics.minY, { width: stageW, height: stageH }, {
                width: metrics.width,
                height: metrics.height,
            });
            if (originFix) {
                scrollX = originFix.scrollX;
                scrollY = originFix.scrollY;
                padX = originFix.padX;
                padY = originFix.padY;
                trailX = originFix.trailX;
                trailY = originFix.trailY;
                if (handlers && handlers.persistCamera) {
                    handlers.persistCamera({
                        scrollX,
                        scrollY,
                        padX,
                        padY,
                        trailX,
                        trailY,
                        minX: metrics.minX,
                        minY: metrics.minY,
                    });
                }
            }
        }

        const sized = contentSizeForCamera({
            scale,
            scrollX,
            scrollY,
            padX,
            padY,
            trailX,
            trailY,
            minX: metrics.minX,
            minY: metrics.minY,
        }, { width: stageW, height: stageH }, {
            width: metrics.width,
            height: metrics.height,
        });
        trailX = sized.trailX;
        trailY = sized.trailY;
        const contentW = sized.contentW;
        const contentH = sized.contentH;
        metrics.pad = padX;
        metrics.padX = padX;
        metrics.padY = padY;
        metrics.trailX = trailX;
        metrics.trailY = trailY;
        metrics.scrollX = scrollX;
        metrics.scrollY = scrollY;
        if (
            handlers && handlers.persistCamera
            && (
                Math.abs(trailX - (Number(storeView.viewport.trailX) || SCENE_PAD_PX)) > 1e-9
                || Math.abs(trailY - (Number(storeView.viewport.trailY) || SCENE_PAD_PX)) > 1e-9
                || storeView.viewport.minX == null
                || storeView.viewport.minY == null
                || Math.abs(Number(storeView.viewport.minX) - metrics.minX) > 1e-9
                || Math.abs(Number(storeView.viewport.minY) - metrics.minY) > 1e-9
            )
        ) {
            handlers.persistCamera({
                trailX,
                trailY,
                minX: metrics.minX,
                minY: metrics.minY,
            });
        }
        if (
            followLive
            && handlers
            && handlers.persistCamera
            && (
                Math.abs(scrollX - storedScrollX) > 0.5
                || Math.abs(scrollY - storedScrollY) > 0.5
            )
        ) {
            // Catch the viewport up to the stage without emitting another paint.
            handlers.persistCamera({
                scrollX,
                scrollY,
                padX,
                padY,
                trailX,
                trailY,
                minX: metrics.minX,
                minY: metrics.minY,
            });
        }

        const selectedKeys = new Set(selectedPieceKeys(storeView, session));
        const multiSelection = selectedKeys.size > 1;
        const staleText = new Set((session && session.stale_unbound_text_sheets) || []);
        const body = [];
        const sheetGroups = {};
        const outlinedSheets = new Set();

        sheets.forEach((sheet) => {
            const key = String(sheet.sheet_no);
            sheetGroups[key] = [];
        });
        if (session && session.boards) {
            Object.keys(session.boards).forEach((key) => {
                if (!sheetGroups[key]) sheetGroups[key] = [];
            });
        }
        sheetGroups.__outside = [];

        elements.forEach((element) => {
            if (isCutPathPresentationElement(element)) return;
            const matchKey = String(element.layer_match_key || "");
            const visible = storeView.layerVisibility[matchKey] !== false;
            const sessionPiece = sessionPieceForElement(session, element);
            if (sessionPiece && sessionPiece.distribution === "excluded") return;
            if (
                session
                && session.boards
                && element.sheet_no != null
                && element.sheet_no !== ""
                && !session.boards[String(element.sheet_no)]
                && !(sessionPiece && (sessionPiece.sheet_no == null || sessionPiece.sheet_no === ""))
            ) {
                return;
            }
            const sheetKey = sessionPiece
                ? (sessionPiece.sheet_no == null || sessionPiece.sheet_no === ""
                    ? "__outside"
                    : String(sessionPiece.sheet_no))
                : String(element.sheet_no == null ? "__outside" : element.sheet_no);
            const sheetPos = layout.positions[sheetKey] || { originX: 0, originY: 0, trimX: 0, trimY: 0 };
            const color = element.aci_color != null
                ? aciToCss(element.aci_color, layerColor(storeView, matchKey))
                : layerColor(storeView, matchKey);
            const selectedPiece = sessionPiece
                ? selectedKeys.has(sessionPiece.piece_key)
                : (storeView.selectedPieceId != null
                    && Number(element.piece_id) === Number(storeView.selectedPieceId));
            const selectedSheet = storeView.selectedSheetNo != null
                && Number(element.sheet_no) === Number(storeView.selectedSheetNo)
                && element.kind === "sheet_outline";
            const selected = selectedPiece || selectedSheet
                || (storeView.selectedElementId && storeView.selectedElementId === element.element_id);

            if (!visible) return;

            const origin = sessionPiece
                ? pieceOrigin(session, sessionPiece, layout)
                : {
                    ox: sheetPos.originX + (sheetPos.trimX || 0),
                    oy: sheetPos.originY + (sheetPos.trimY || 0),
                    dx: 0,
                    dy: 0,
                    rotationDeg: 0,
                    pivotX: 0,
                    pivotY: 0,
                    entryPivotX: 0,
                    entryPivotY: 0,
                };
            const pointer = "all";
            const opacity = 1;

            const pieceKeyAttr = sessionPiece
                ? ` data-piece-key="${esc(sessionPiece.piece_key)}" data-piece-instance="${esc(sessionPiece.piece_instance_id)}" data-editable="${sessionPiece.editable ? "1" : "0"}" data-rotation-deg="${esc(String(Number(sessionPiece.rotation_deg) || 0))}"`
                : "";
            const pieceIdAttr = element.piece_id != null ? ` data-piece-id="${esc(element.piece_id)}"` : "";

            if (element.kind === "sheet_outline") {
                outlinedSheets.add(String(element.sheet_no));
                const fullW = (Number(element.payload.full_width_cm) || 122) * 10;
                const fullH = (Number(element.payload.full_length_cm) || 244) * 10;
                const usableW = (Number(element.payload.usable_width_cm) || fullW / 10) * 10;
                const usableH = (Number(element.payload.usable_length_cm) || fullH / 10) * 10;
                const trimX = (Number(element.payload.applied_trim_width_cm) || ((fullW - usableW) / 20)) * 10;
                const trimY = (Number(element.payload.applied_trim_length_cm) || ((fullH - usableH) / 20)) * 10;
                const pos = layout.positions[String(element.sheet_no)] || sheetPos;
                const isOffcut = String((element.payload && element.payload.resource_kind) || "").toUpperCase() === "OFFCUT";
                const style = displayStyle();
                // Count by live session sheet_no. Projection.sheet_no stays at the
                // manufacturing origin and must not hide cross-sheet session moves.
                const boardPieces = ((storeView.projection && storeView.projection.pieces) || []).filter((row) => {
                    if (!session || !session.pieces) {
                        return Number(row.sheet_no) === Number(element.sheet_no);
                    }
                    const instanceId = String(row.piece_instance_id || "").trim();
                    const live = instanceId ? session.pieces[`instance:${instanceId}`] : null;
                    if (!live) {
                        return Number(row.sheet_no) === Number(element.sheet_no);
                    }
                    if (live.distribution === "excluded") return false;
                    return Number(live.sheet_no) === Number(element.sheet_no);
                });
                const waste = style ? style.sheetWaste(storeView.projection.board || {}, boardPieces) : null;
                const SessionDocument = window.AlmdinaBoardEditor && window.AlmdinaBoardEditor.SessionDocument;
                const composition = session && SessionDocument && typeof SessionDocument.boardCompositionKind === "function"
                    ? SessionDocument.boardCompositionKind(session, element.sheet_no)
                    : null;
                const boardNo = planBoardNumber(
                    element.sheet_no,
                    element.payload && element.payload.display_board_no
                );
                let title = isOffcut
                    ? __("Offcut")
                    : __("Board {0}", [String(boardNo)]);
                if (composition === "mixed") {
                    title = `${__("Board {0}", [String(boardNo)])} — ${__("Mixed")}`;
                } else if (composition === "OFFCUT") {
                    title = isOffcut
                        ? __("Offcut")
                        : `${__("Board {0}", [String(boardNo)])} — ${__("OFFCUT")}`;
                } else if (composition === "GEOMETRY" && !isOffcut) {
                    title = `${__("Board {0}", [String(boardNo)])} — ${__("GEOMETRY")}`;
                }
                const stats = waste
                    ? __("Pieces: {0} | waste: {1} m² ({2}%)", [String(waste.pieces), String(waste.waste), String(waste.percent)])
                    : "";
                const edgeDisplay = window.AlmdinaEdgeDisplay;
                const titlePx = (edgeDisplay && edgeDisplay.BOARD_TITLE_PX) || 11.5;
                const statsPx = (edgeDisplay && edgeDisplay.BOARD_STATS_PX) || 9;
                const edgePx = (edgeDisplay && edgeDisplay.BOARD_ORIGINAL_EDGE_PX) || 9;
                const edgeNames = edgeDisplay && typeof edgeDisplay.originalEdges === "function"
                    ? edgeDisplay.originalEdges(
                        projection.board || {},
                        {
                            pieces: boardPieces.map((row) => {
                                const placement = (row && row.placement_cm) || {};
                                return { x: placement.x, y: placement.y, w: placement.w, h: placement.h };
                            }),
                            full_width_cm: element.payload.full_width_cm,
                            full_length_cm: element.payload.full_length_cm,
                            usable_width_cm: element.payload.usable_width_cm,
                            usable_length_cm: element.payload.usable_length_cm,
                            applied_trim_width_cm: element.payload.applied_trim_width_cm,
                            applied_trim_length_cm: element.payload.applied_trim_length_cm,
                        }
                    )
                    : [];
                const edgeOrder = ["top", "bottom", "right", "left"].filter((name) => edgeNames.indexOf(name) >= 0);
                const edgeLabels = {
                    top: __("Original edge · top"),
                    bottom: __("Original edge · bottom"),
                    right: __("Original edge · right"),
                    left: __("Original edge · left"),
                };
                const edgeText = edgeOrder.map((name) => edgeLabels[name]).join("  ");
                const titleLift = screenFontMm(edgeOrder.length ? 16 : 4, scale);
                const titleY = pos.originY - titleLift;
                const edgeY = pos.originY - screenFontMm(3, scale);
                // data-sheet identifies the frame for selection. data-sheet-group
                // belongs only on the outer host that wraps frame + pieces so
                // board-drag preview translate applies once (never double-shift).
                const html = `<g data-sheet="${esc(String(element.sheet_no))}" data-element-id="${esc(element.element_id)}" class="abe-sheet${selected ? " is-selected" : ""}${isOffcut ? " is-offcut" : ""}${composition === "mixed" ? " is-mixed" : ""}" style="pointer-events:${pointer};opacity:${opacity}">
                    <text class="abe-board-title" data-screen-px="${titlePx}" data-board-drag="${esc(String(element.sheet_no))}" x="${pos.originX}" y="${titleY}" font-size="${screenFontMm(titlePx, scale)}" font-weight="900" fill="#101828" style="pointer-events:all;cursor:default">${esc(title)}</text>
                    <text class="abe-board-stats" data-screen-px="${statsPx}" x="${pos.originX + fullW}" y="${titleY}" text-anchor="end" font-size="${screenFontMm(statsPx, scale)}" fill="#667085" pointer-events="none">${esc(stats)}</text>
                    ${edgeText ? `<text class="abe-board-original-edges" data-screen-px="${edgePx}" x="${pos.originX}" y="${edgeY}" font-size="${screenFontMm(edgePx, scale)}" font-weight="700" fill="#8a5a00" pointer-events="none">${esc(edgeText)}</text>` : ""}
                    <rect class="abe-board-surface" x="${pos.originX}" y="${pos.originY}" width="${fullW}" height="${fullH}" fill="${esc((displayStyle() && displayStyle().BOARD_FILL) || "#F3EDE0")}" stroke="#111111" stroke-width="2" vector-effect="non-scaling-stroke"/>
                    <rect class="abe-board-waste-hatch" x="${pos.originX}" y="${pos.originY}" width="${fullW}" height="${fullH}" fill="url(#abe-waste-hatch)" pointer-events="none"/>
                </g>`;
                // Frame must stay under pieces. Cross-sheet session moves keep the
                // projection element order of the origin sheet; a later push of this
                // frame would cover the relocated piece (empty blue selection only).
                const frameBucket = sheetGroups[String(element.sheet_no)];
                if (frameBucket) frameBucket.unshift(html);
                else body.push(html);
                return;
            }

            const boards = (session && session.boards) || {};

            if (element.kind === "text_label") {
                const boundInstance = String(element.piece_instance_id || "").trim();
                if (!boundInstance && staleText.has(String(element.sheet_no == null ? "" : element.sheet_no))) {
                    return;
                }
                if (boundInstance && sessionPiece) {
                    // Bound system labels travel with the piece identity. Uploaded
                    // free text without piece_instance_id stays reference-only.
                    const MoveGeometry = window.AlmdinaBoardEditor.MoveGeometry;
                    const world = MoveGeometry.worldFootprint(sessionPiece, boards);
                    const absX = world.bounds.x + 4;
                    const absY = world.bounds.y + 14;
                    const height = Number(element.payload.height_mm) || 12;
                    const html = `<text${pieceKeyAttr}${pieceIdAttr} x="${absX}" y="${absY}" font-size="${height}" fill="${esc(color)}" style="pointer-events:none;opacity:${opacity}" direction="ltr">${esc(element.payload.text || sessionPiece.label || "")}</text>`;
                    (sheetGroups[sheetKey] || sheetGroups.__outside).push(html);
                    return;
                }
                const x = (sheetPos.originX + (sheetPos.trimX || 0)) + (Number(element.payload.x_mm) || 0);
                const y = (sheetPos.originY + (sheetPos.trimY || 0)) + (Number(element.payload.y_mm) || 0);
                const height = Number(element.payload.height_mm) || 12;
                const html = `<text x="${x}" y="${y}" font-size="${height}" fill="${esc(color)}" style="pointer-events:none;opacity:${opacity * 0.85}" direction="ltr">${esc(element.payload.text || "")}</text>`;
                (sheetGroups[sheetKey] || sheetGroups.__outside).push(html);
                return;
            }

            // Piece geometry is emitted in world millimetres. One conversion only —
            // never translate by board origin again on the SVG node.
            if (element.kind === "placement_rect") {
                const rect = placementRectMm(element.payload);
                const corners = [
                    [rect.x, rect.y],
                    [rect.x + rect.w, rect.y],
                    [rect.x + rect.w, rect.y + rect.h],
                    [rect.x, rect.y + rect.h],
                ].map((point) => (
                    sessionPiece
                        ? entryPointToWorld(point, sessionPiece, boards)
                        : [point[0] + origin.ox, point[1] + origin.oy]
                ));
                const d = pointsToPath(corners, true);
                const role = fillRoleOf(element, sessionPiece, storeView);
                const piece = pieceRecord(element, sessionPiece, storeView);
                const exact = role === "special" && Boolean(piece && piece.exact_geometry);
                const measurePaint = measurePaintFor(piece, storeView);
                const paint = materialPaint(role, false, exact, measurePaint);
                const edges = edgeMarkSvg(
                    piece,
                    (element.payload && element.payload.display_edges) || (piece && piece.display_edges) || null,
                    (element.payload && element.payload.geometry_source) || (piece && piece.geometry_source) || "",
                    sessionPiece,
                    boards,
                    origin,
                    scale,
                    defaultEdgeTypeOf(storeView),
                    storeView
                );
                const caption = pieceCaption(element, sessionPiece, storeView, boards, origin, scale);
                const html = `<g${pieceKeyAttr}${pieceIdAttr} data-element-id="${esc(element.element_id)}" data-fill-role="${esc(role)}"${measureAttrs(measurePaint)} class="abe-piece${measurePaint ? " abe-piece--measured" : ""}${selected ? " is-selected" : ""}${sessionPiece && !sessionPiece.editable ? " is-locked" : ""}" style="pointer-events:${pointer};opacity:${opacity}${measurePaint ? `;--abe-measure-fill-dark:${esc(measurePaint.dark)}` : ""}">
                    <path class="abe-piece-body" d="${esc(d)}" fill="${esc(paint.fill)}" stroke="${esc(paint.stroke)}" stroke-width="${paint.strokeWidth}" vector-effect="non-scaling-stroke"/>
                    ${edges}
                    ${doubleEdgeMarkup(corners, (element.payload && element.payload.display_edges) || null)}
                    ${caption}
                </g>`;
                (sheetGroups[sheetKey] || sheetGroups.__outside).push(html);
                return;
            }

            if (element.kind === "unresolved" && element.payload && element.payload.reason === "special_geometry_unavailable") {
                const rect = placementRectMm(element.payload);
                const corners = [
                    [rect.x, rect.y],
                    [rect.x + rect.w, rect.y],
                    [rect.x + rect.w, rect.y + rect.h],
                    [rect.x, rect.y + rect.h],
                ].map((point) => (
                    sessionPiece
                        ? entryPointToWorld(point, sessionPiece, boards)
                        : [point[0] + origin.ox, point[1] + origin.oy]
                ));
                const xs = corners.map((point) => point[0]);
                const ys = corners.map((point) => point[1]);
                const unavailablePiece = pieceRecord(element, sessionPiece, storeView);
                const unavailablePaint = measurePaintFor(unavailablePiece, storeView);
                const html = `<g${pieceKeyAttr}${pieceIdAttr} data-element-id="${esc(element.element_id)}"${measureAttrs(unavailablePaint)} class="abe-piece is-unavailable${unavailablePaint ? " abe-piece--measured" : ""}${selected ? " is-selected" : ""}" style="pointer-events:${pointer};opacity:${Math.max(opacity, selected ? 0.5 : 0)}${unavailablePaint ? `;--abe-measure-fill-dark:${esc(unavailablePaint.dark)}` : ""}" title="${esc(__("Special geometry unavailable — not editable"))}">
                    <rect class="abe-piece-body" x="${Math.min(...xs)}" y="${Math.min(...ys)}" width="${Math.max(...xs) - Math.min(...xs)}" height="${Math.max(...ys) - Math.min(...ys)}" fill="${esc((unavailablePaint && unavailablePaint.light) || "none")}" stroke="${selected ? "#0b5fff" : "#98a2b3"}" stroke-dasharray="10 8" stroke-width="1.6"/>
                </g>`;
                (sheetGroups[sheetKey] || sheetGroups.__outside).push(html);
                return;
            }

            function sessionOpeningRings(piece) {
                if (Array.isArray(piece.opening_rings_mm) && piece.opening_rings_mm.length) {
                    return piece.opening_rings_mm.filter((ring) => Array.isArray(ring) && ring.length >= 3);
                }
                if (Array.isArray(piece.glass_hole_local_mm) && piece.glass_hole_local_mm.length >= 3) {
                    return [piece.glass_hole_local_mm];
                }
                return [];
            }

            let geometry = element.geometry;
            if (
                sessionPiece
                && element.kind === "finished_outline"
                && Array.isArray(sessionPiece.outline_mm)
                && sessionPiece.outline_mm.length >= 3
            ) {
                // Authoritative session outline already carries pose; lift to world once.
                geometry = {
                    outer: sessionPointsToWorld(sessionPiece.outline_mm, sessionPiece, boards),
                    holes: sessionOpeningRings(sessionPiece).map((ring) => (
                        sessionPointsToWorld(ring, sessionPiece, boards)
                    )),
                };
            } else if (sessionPiece && element.kind === "hole") {
                const rings = sessionOpeningRings(sessionPiece);
                const holeIndex = element.payload && Number.isInteger(element.payload.hole_index)
                    ? element.payload.hole_index
                    : 0;
                const ring = rings[holeIndex] || (holeIndex === 0 ? rings[0] : null);
                if (Array.isArray(ring) && ring.length >= 3) {
                    geometry = {
                        outer: sessionPointsToWorld(ring, sessionPiece, boards),
                        holes: [],
                    };
                }
            } else if (sessionPiece && geometry && Array.isArray(geometry.outer)) {
                geometry = {
                    outer: geometry.outer.map((point) => entryPointToWorld(point, sessionPiece, boards)),
                    holes: (geometry.holes || []).map((hole) => (
                        hole.map((point) => entryPointToWorld(point, sessionPiece, boards))
                    )),
                };
            } else if (sessionPiece && geometry && Array.isArray(geometry.path)) {
                const sourcePath = element.payload && element.payload.geometry_source === "parametric_visual"
                    ? reflectDisplayPath(geometry.path, sessionPiece)
                    : geometry.path;
                geometry = {
                    path: sourcePath.map((point) => entryPointToWorld(point, sessionPiece, boards)),
                    closed: geometry.closed,
                };
            } else if (geometry && Array.isArray(geometry.outer)) {
                geometry = {
                    outer: geometry.outer.map((point) => [Number(point[0]) + origin.ox, Number(point[1]) + origin.oy]),
                    holes: (geometry.holes || []).map((hole) => (
                        hole.map((point) => [Number(point[0]) + origin.ox, Number(point[1]) + origin.oy])
                    )),
                };
            } else if (geometry && Array.isArray(geometry.path)) {
                geometry = {
                    path: geometry.path.map((point) => [Number(point[0]) + origin.ox, Number(point[1]) + origin.oy]),
                    closed: geometry.closed,
                };
            }

            const d = geometryPath(geometry);
            if (!d && element.payload && element.payload.start && element.payload.end) {
                const a = sessionPiece
                    ? entryPointToWorld(element.payload.start, sessionPiece, boards)
                    : [Number(element.payload.start[0]) + origin.ox, Number(element.payload.start[1]) + origin.oy];
                const b = sessionPiece
                    ? entryPointToWorld(element.payload.end, sessionPiece, boards)
                    : [Number(element.payload.end[0]) + origin.ox, Number(element.payload.end[1]) + origin.oy];
                const html = `<line data-element-id="${esc(element.element_id)}"${pieceKeyAttr}${pieceIdAttr} x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="${esc(color)}" stroke-width="${selected ? 2.2 : 1.2}" style="pointer-events:${pointer};opacity:${opacity}"/>`;
                (sheetGroups[sheetKey] || sheetGroups.__outside).push(html);
                return;
            }
            if (!d) return;
            const role = fillRoleOf(element, sessionPiece, storeView);
            const style = displayStyle();
            let fill = "none";
            let stroke = color;
            let strokeWidth = 1.3;
            let dash = "";
            const shaped = element.kind === "finished_outline" && geometry && style
                && style.isShaped(geometry.outer, geometry.holes);
            let measurePaint = null;
            if (element.kind === "hole") {
                fill = (displayStyle() && displayStyle().BOARD_FILL) || "#F3EDE0";
                stroke = "#111111";
                strokeWidth = 1;
            } else if (element.kind === "finished_outline") {
                const piece = pieceRecord(element, sessionPiece, storeView);
                const exact = role === "special" && Boolean((piece || {}).exact_geometry);
                measurePaint = measurePaintFor(piece, storeView);
                const paint = materialPaint(role, shaped, exact, measurePaint);
                fill = paint.fill;
                stroke = paint.stroke;
                strokeWidth = paint.strokeWidth;
            } else if (element.kind === "addon_overlay") {
                const overlay = style
                    ? style.overlayPaint(element.payload && element.payload.kind)
                    : { stroke: "#1d6fbf", fill: "none", dash: "3 2.2", width: 0.7 };
                stroke = overlay.stroke;
                fill = overlay.fill;
                strokeWidth = overlay.width;
                dash = overlay.dash ? ` stroke-dasharray="${overlay.dash}"` : "";
            }
            let edges = "";
            let caption = "";
            if (element.kind === "finished_outline" && geometry && Array.isArray(geometry.outer)) {
                const piece = pieceRecord(element, sessionPiece, storeView);
                edges = edgeMarkSvg(
                    piece,
                    (element.payload && element.payload.display_edges) || (piece && piece.display_edges) || null,
                    (element.payload && element.payload.geometry_source) || (piece && piece.geometry_source) || "",
                    sessionPiece,
                    boards,
                    origin,
                    scale,
                    defaultEdgeTypeOf(storeView),
                    storeView
                );
                caption = pieceCaption(element, sessionPiece, storeView, boards, origin, scale);
            }
            let reserved = "";
            if (
                element.kind === "finished_outline"
                && sessionPiece
                && sessionPiece.reserves_blank
                && Array.isArray(sessionPiece.reservation_mm)
                && sessionPiece.reservation_mm.length >= 3
            ) {
                const ring = sessionPointsToWorld(sessionPiece.reservation_mm, sessionPiece, boards);
                const reservedPath = ring.map((point, index) => `${index ? "L" : "M"}${point[0]} ${point[1]}`).join(" ") + " Z";
                reserved = `<path d="${esc(reservedPath)}" fill="none" stroke="#98a2b3" stroke-width="0.8" stroke-dasharray="4 3" vector-effect="non-scaling-stroke" pointer-events="none"/>`;
            }
            const holeClass = element.kind === "hole" ? " abe-piece-hole" : "";
            const measuredClass = measurePaint ? " abe-piece--measured" : "";
            const measureStyle = measurePaint ? `;--abe-measure-fill-dark:${esc(measurePaint.dark)}` : "";
            const html = (edges || caption || reserved)
                ? `<g data-element-id="${esc(element.element_id)}"${pieceKeyAttr}${pieceIdAttr} data-fill-role="${esc(role)}"${measureAttrs(measurePaint)} class="abe-piece${measuredClass}${selected ? " is-selected" : ""}${sessionPiece && !sessionPiece.editable ? " is-locked" : ""}" style="pointer-events:${pointer};opacity:${opacity}${measureStyle}">${reserved}<path class="abe-piece-body" d="${esc(d)}" fill="${esc(fill)}" fill-rule="evenodd" stroke="${esc(stroke)}" stroke-width="${strokeWidth}"${dash} vector-effect="non-scaling-stroke"/>${edges}${doubleEdgeMarkup(geometry && geometry.outer, (element.payload && element.payload.display_edges) || null)}${caption}</g>`
                : `<path data-element-id="${esc(element.element_id)}"${pieceKeyAttr}${pieceIdAttr} data-fill-role="${esc(role)}"${measureAttrs(measurePaint)} d="${esc(d)}" fill="${esc(fill)}" fill-rule="evenodd" stroke="${esc(stroke)}" stroke-width="${strokeWidth}"${dash} vector-effect="non-scaling-stroke" style="pointer-events:${pointer};opacity:${opacity}${measureStyle}" class="abe-piece${holeClass}${measuredClass}${selected ? " is-selected" : ""}${sessionPiece && !sessionPiece.editable ? " is-locked" : ""}"/>`;
            (sheetGroups[sheetKey] || sheetGroups.__outside).push(html);
        });

        if (session && session.boards) {
            const SessionDocument = window.AlmdinaBoardEditor && window.AlmdinaBoardEditor.SessionDocument;
            const edgeDisplay = window.AlmdinaEdgeDisplay;
            const titlePx = (edgeDisplay && edgeDisplay.BOARD_TITLE_PX) || 11.5;
            Object.values(session.boards).forEach((board) => {
                const key = String(board.sheet_no);
                if (outlinedSheets.has(key)) return;
                if (!sheetGroups[key]) sheetGroups[key] = [];
                const pos = layout.positions[key] || {
                    originX: Number(board.origin_x_mm) || 0,
                    originY: Number(board.origin_y_mm) || BOARD_TITLE_MM,
                };
                const fullW = Number(board.width_mm) || 1;
                const fullH = Number(board.height_mm) || 1;
                const composition = SessionDocument && typeof SessionDocument.boardCompositionKind === "function"
                    ? SessionDocument.boardCompositionKind(session, board.sheet_no)
                    : "empty";
                let title = __("Board {0}", [String(board.sheet_no)]);
                if (composition === "mixed") {
                    title = `${title} — ${__("Mixed")}`;
                } else if (composition === "GEOMETRY" || composition === "OFFCUT") {
                    title = `${title} — ${__(composition)}`;
                }
                const selected = Number(storeView.selectedSheetNo) === Number(board.sheet_no);
                const titleY = (Number(pos.originY) || 0) - screenFontMm(4, scale);
                const html = `<g data-sheet="${esc(key)}" data-element-id="session-sheet:${esc(key)}" class="abe-sheet${selected ? " is-selected" : ""}${composition === "mixed" ? " is-mixed" : ""}" style="pointer-events:all;opacity:1">
                    <text class="abe-board-title" data-screen-px="${titlePx}" data-board-drag="${esc(key)}" x="${pos.originX}" y="${titleY}" font-size="${screenFontMm(titlePx, scale)}" font-weight="900" fill="#101828" style="pointer-events:all;cursor:default">${esc(title)}</text>
                    <rect class="abe-board-surface" x="${pos.originX}" y="${pos.originY}" width="${fullW}" height="${fullH}" fill="${esc((displayStyle() && displayStyle().BOARD_FILL) || "#F3EDE0")}" stroke="#111111" stroke-width="2" vector-effect="non-scaling-stroke"/>
                    <rect class="abe-board-waste-hatch" x="${pos.originX}" y="${pos.originY}" width="${fullW}" height="${fullH}" fill="url(#abe-waste-hatch)" pointer-events="none"/>
                </g>`;
                sheetGroups[key].unshift(html);
            });
        }

        Object.keys(sheetGroups).forEach((key) => {
            if (key === "__outside") return;
            const parts = sheetGroups[key] || [];
            if (!parts.length) return;
            body.push(`<g data-sheet-group="${esc(key)}">${parts.join("")}</g>`);
        });
        if ((sheetGroups.__outside || []).length) {
            body.push(`<g data-sheet-group="outside" class="abe-outside-group">${sheetGroups.__outside.join("")}</g>`);
        }
        body.push(proposedCutSvg(storeView));
        const selectionChrome = selectionChromeSvg(session, storeView, metrics.scale || 1);
        if (selectionChrome) body.push(selectionChrome);

        const dropNote = storeView.dropMessage
            ? `<div class="abe-drop-message" role="status">${esc(storeView.dropMessage)}</div>`
            : "";

        const selectedKeyList = selectedPieceKeys(storeView, session);
        const selectedSessionPiece = !multiSelection && selectedKeyList.length === 1
            ? session.pieces[selectedKeyList[0]]
            : null;
        const RG = window.AlmdinaBoardEditor && window.AlmdinaBoardEditor.RotationGeometry;
        const angleEligibility = selectedSessionPiece && RG
            ? RG.pieceRotationEligibility(session, selectedSessionPiece.piece_key)
            : { rotatable: false, reason: multiSelection ? "multi_selection" : "no_selection" };
        const angleEditable = Boolean(selectedSessionPiece && angleEligibility.rotatable);
        const angleValue = selectedSessionPiece
            ? (Number(selectedSessionPiece.rotation_deg) || 0)
            : 0;
        const angleTitle = multiSelection
            ? __("Select one piece to set its rotation angle. Group rotation is not available.")
            : (angleEditable
                ? __("Rotation angle in degrees")
                : __(
                    RG && typeof RG.reasonMessage === "function"
                        ? RG.reasonMessage(angleEligibility.reason)
                        : "This piece cannot be rotated."
                ));
        const TG = window.AlmdinaBoardEditor && window.AlmdinaBoardEditor.TransformGeometry;
        const transformReason = multiSelection
            ? "multi_selection"
            : (!selectedSessionPiece ? "no_selection" : null);
        const mirrorEligibility = (!transformReason && selectedSessionPiece && TG && session)
            ? TG.angleMirrorEligibility(session, selectedSessionPiece.piece_key)
            : { allowed: false, reason: transformReason || "no_selection" };
        const transformMirrorEnabled = Boolean(mirrorEligibility.allowed);
        const anglePairTitle = angleEditable
            ? null
            : angleTitle;
        const angle0_180Label = __("Toggle rotation 0° ↔ 180°");
        const angle90_270Label = __("Toggle rotation 90° ↔ 270°");
        const transformMirrorTitle = transformMirrorEnabled
            ? __("Mirror this corner or L piece horizontally in its local axes. Apply twice to restore the original shape.")
            : __(
                TG && typeof TG.reasonMessage === "function"
                    ? TG.reasonMessage(mirrorEligibility.reason)
                    : "Angle mirror is only available for corner-break and L pieces."
            );
        const canRemovePiece = Boolean(
            !multiSelection
            && selectedSessionPiece
            && selectedSessionPiece.editable
            && selectedSessionPiece.distribution !== "excluded"
        );
        const removePieceTitle = multiSelection
            ? __("Select one piece to remove it.")
            : __("Remove the selected piece from this session layout. The order row stays unchanged.");
        const canRemoveBoard = Boolean(
            session
            && session.boards
            && storeView.selectedSheetNo != null
            && session.boards[String(storeView.selectedSheetNo)]
        );

        const magnetOn = storeView.magnetEnabled !== false;
        const drawingMode = storeView.editorMode === "drawing";
        const boardCommands = !drawingMode;
        const selectCursor = drawingMode && storeView.drawingView && storeView.drawingView.tool === "select"
            ? (storeView.drawingView.dragging ? "cursor:grabbing;" : "cursor:grab;")
            : "";
        const measureOn = boardCommands && storeView.measureToolActive === true;
        const toolSep = `<span class="abe-tool-sep" aria-hidden="true"></span>`;
        host.innerHTML = `
            ${dropNote}
            <div class="abe-canvas-stage${measureOn ? " is-measuring" : ""}${drawingMode ? " is-drawing" : ""}${drawingMode && storeView.drawingView && storeView.drawingView.tool === "select" ? " is-select" : ""}${drawingMode && storeView.drawingView && storeView.drawingView.tool === "polyline" ? " is-polyline" : ""}${drawingMode && storeView.drawingView && storeView.drawingView.tool === "pen" ? " is-pen" : ""}" data-abe-stage="1"${selectCursor ? ` style="${selectCursor}"` : ""}>
                <svg class="abe-svg" xmlns="http://www.w3.org/2000/svg" width="${contentW}" height="${contentH}" viewBox="0 0 ${contentW} ${contentH}" role="img" aria-label="${esc(__("Board layout canvas"))}" style="direction:ltr;touch-action:pan-x pan-y">
                    <defs>${(displayStyle() && displayStyle().defs(scale)) || ""}</defs>
                    <g class="abe-world" transform="translate(${padX - metrics.minX * scale},${padY - metrics.minY * scale}) scale(${scale})">
                        ${body.join("")}
                        ${drawingOverlaySvg(storeView, scale)}
                    </g>
                </svg>
            </div>
            ${drawingCursorHtml(storeView)}
            <div class="abe-float-dock">
                <div class="abe-float-stack">
                <div class="abe-canvas-tools abe-float-tools" role="toolbar" aria-label="${esc(__("Canvas tools"))}">
                    ${editorModeSwitch(storeView.editorMode)}
                    ${drawingMode ? drawingWorkspaceHtml(storeView) : ""}
                    ${toolSep}
                    ${toolButton("abe-zoom-in", "zoom-in", __("Zoom in"))}
                    ${toolButton("abe-zoom-out", "zoom-out", __("Zoom out"))}
                    ${toolButton("abe-fit-all", "maximize-2", __("Fit all"))}
                    ${drawingMode ? "" : `${toolSep}
                    ${toolButton("abe-undo", "undo-2", __("Undo"), { disabled: !storeView.canUndo })}
                    ${toolButton("abe-redo", "redo-2", __("Redo"), { disabled: !boardCommands || !storeView.canRedo })}
                    ${toolButton("abe-restore", "refresh-ccw", __("Restore entry layout"), { disabled: !boardCommands })}
                    ${toolSep}
                    ${toolButton("abe-magnet" + (magnetOn ? " is-active" : ""), "magnet", __("Magnet"), {
                        pressed: magnetOn,
                        disabled: !boardCommands,
                        attrs: ` data-abe-magnet="1"`,
                        title: __("Magnet: snap pieces to board edges and neighbouring pieces while dragging. Hold Alt to bypass."),
                    })}
                    ${toolButton("abe-measure" + (measureOn ? " is-active" : ""), "ruler", __("Measure"), {
                        pressed: measureOn,
                        disabled: !boardCommands,
                        attrs: ` data-abe-measure-tool="1"`,
                        title: __("Measure tool: drag a straight line on a board to read its length in millimetres. Esc clears the line."),
                    })}
                    <label class="abe-angle-field${angleEditable && boardCommands ? "" : " is-disabled"}" title="${esc(angleTitle)}">
                        <input type="text" inputmode="decimal" class="abe-angle-input" value="${esc(String(Math.round(angleValue * 1000) / 1000))}" ${angleEditable && boardCommands ? "" : "disabled"} aria-label="${esc(angleTitle)}" title="${esc(angleTitle)}" />
                        <span aria-hidden="true">°</span>
                    </label>
                    ${toolButton("abe-angle-0-180", "arrow-left-right", angle0_180Label, {
                        disabled: !boardCommands || !angleEditable,
                        title: anglePairTitle || angle0_180Label,
                    })}
                    ${toolButton("abe-angle-90-270", "arrow-up-down", angle90_270Label, {
                        disabled: !boardCommands || !angleEditable,
                        title: anglePairTitle || angle90_270Label,
                    })}
                    ${toolButton("abe-rotate-30", "refresh", __("Rotate +30°"), {
                        disabled: !boardCommands || !angleEditable,
                        title: angleEditable
                            ? __("Add 30 degrees in the positive rotation direction.")
                            : angleTitle,
                    })}
                    ${toolButton("abe-angle-mirror", "flip-horizontal-2", __("Mirror angle"), {
                        disabled: !boardCommands || !transformMirrorEnabled,
                        title: transformMirrorTitle,
                    })}
                    ${toolSep}
                    ${toolButton("abe-remove-piece", "trash-2", __("Remove from distribution"), {
                        disabled: !boardCommands || !canRemovePiece,
                        title: removePieceTitle,
                    })}
                    ${toolButton("abe-remove-board", "square-x", __("Remove board from distribution"), { disabled: !canRemoveBoard })}`}
                </div>
                </div>
            </div>
        `;

        const stage = host.querySelector("[data-abe-stage]");
        const svg = host.querySelector(".abe-svg");
        host.__abeWorldMetrics = metrics;
        host.__abeLayout = layout;
        let targetScrollX = scrollX;
        let targetScrollY = scrollY;
        if (!takeOwned && !followLive && handlers && typeof handlers.readScroll === "function") {
            const parkedValue = handlers.readScroll() || {};
            const parked = finiteScrollPair(parkedValue.x, parkedValue.y);
            if (parked) {
                targetScrollX = parked.x;
                targetScrollY = parked.y;
            }
        }
        // Content was sized for the camera scroll; still verify browser acceptance once.
        const holdCamera = takeOwned || followLive;
        stage.scrollLeft = targetScrollX;
        stage.scrollTop = targetScrollY;
        let appliedX = Number(stage.scrollLeft) || 0;
        let appliedY = Number(stage.scrollTop) || 0;
        if (
            holdCamera
            && handlers
            && handlers.persistCamera
            && (
                Math.abs(appliedX - targetScrollX) > 0.5
                || Math.abs(appliedY - targetScrollY) > 0.5
            )
        ) {
            // The browser clamped the visual scroll. Grow the scrollport so the
            // same world point can stay on the same pixel.
            const rescue = fitCameraScroll({
                scale,
                scrollX: targetScrollX,
                scrollY: targetScrollY,
                padX,
                padY,
                trailX: Math.max(trailX, targetScrollX + stageW - metrics.width * scale - padX),
                trailY: Math.max(trailY, targetScrollY + stageH - FLOAT_CLEARANCE_PX - metrics.height * scale - padY),
                minX: metrics.minX,
                minY: metrics.minY,
            }, { width: stageW, height: stageH }, {
                width: metrics.width,
                height: metrics.height,
            });
            handlers.persistCamera({
                scrollX: rescue.scrollX,
                scrollY: rescue.scrollY,
                padX: rescue.padX,
                padY: rescue.padY,
                trailX: rescue.trailX,
                trailY: rescue.trailY,
                minX: metrics.minX,
                minY: metrics.minY,
            });
            svg.setAttribute("width", String(rescue.contentW));
            svg.setAttribute("height", String(rescue.contentH));
            svg.setAttribute("viewBox", `0 0 ${rescue.contentW} ${rescue.contentH}`);
            if (Math.abs(rescue.padX - padX) > 1e-6 || Math.abs(rescue.padY - padY) > 1e-6) {
                const world = svg.querySelector && svg.querySelector(".abe-world");
                if (world && world.setAttribute) {
                    world.setAttribute(
                        "transform",
                        `translate(${rescue.padX - metrics.minX * scale},${rescue.padY - metrics.minY * scale}) scale(${scale})`
                    );
                }
                padX = rescue.padX;
                padY = rescue.padY;
                metrics.pad = rescue.padX;
                metrics.padX = rescue.padX;
                metrics.padY = rescue.padY;
            }
            stage.scrollLeft = rescue.scrollX;
            stage.scrollTop = rescue.scrollY;
            appliedX = Number(stage.scrollLeft) || 0;
            appliedY = Number(stage.scrollTop) || 0;
            metrics.contentWidth = rescue.contentW;
            metrics.contentHeight = rescue.contentH;
            metrics.trailX = rescue.trailX;
            metrics.trailY = rescue.trailY;
            scrollX = rescue.scrollX;
            scrollY = rescue.scrollY;
        }
        metrics.scrollX = appliedX;
        metrics.scrollY = appliedY;
        if (takeOwned && !cameraConsumedEarly && handlers && typeof handlers.takeCamera === "function") {
            handlers.takeCamera(cameraToken);
        }
        if (holdCamera && handlers && handlers.onScroll) {
            handlers.onScroll(appliedX, appliedY);
        }
        stage.addEventListener("scroll", () => {
            handlers && handlers.onScroll && handlers.onScroll(stage.scrollLeft, stage.scrollTop);
        });
        host.querySelector(".abe-fit-all").onclick = () => handlers && handlers.fitAll && handlers.fitAll(layout);
        host.querySelector(".abe-zoom-in").onclick = () => handlers && handlers.zoom && handlers.zoom(1.2);
        host.querySelector(".abe-zoom-out").onclick = () => handlers && handlers.zoom && handlers.zoom(1 / 1.2);
        host.querySelectorAll("[data-abe-editor-mode]").forEach((button) => {
            button.addEventListener("click", () => {
                if (handlers && handlers.setEditorMode) {
                    handlers.setEditorMode(button.getAttribute("data-abe-editor-mode"));
                }
            });
        });
        host.querySelectorAll("[data-abe-drawing-tool]").forEach((button) => {
            button.addEventListener("click", () => {
                if (button.disabled) return;
                if (handlers && handlers.setDrawingTool) {
                    handlers.setDrawingTool(button.getAttribute("data-abe-drawing-tool"));
                }
            });
        });
        host.querySelectorAll("[data-abe-drawing-history]").forEach((button) => {
            button.addEventListener("pointerdown", (event) => event.stopPropagation());
            button.addEventListener("click", (event) => {
                event.stopPropagation();
                if (button.disabled) return;
                if (handlers && handlers.drawingHistory) {
                    handlers.drawingHistory(button.getAttribute("data-abe-drawing-history"));
                }
            });
        });
        host.querySelectorAll("[data-abe-drawing-action]").forEach((button) => {
            button.addEventListener("click", () => {
                if (button.disabled) return;
                if (handlers && handlers.drawingAction) {
                    handlers.drawingAction(button.getAttribute("data-abe-drawing-action"));
                }
            });
        });
        host.querySelectorAll("[data-abe-reference-toggle]").forEach((button) => {
            button.addEventListener("click", (event) => {
                event.stopPropagation();
                if (handlers && handlers.openReferencePicker) handlers.openReferencePicker();
                else if (handlers && handlers.toggleReferenceMenu) handlers.toggleReferenceMenu();
            });
        });
        host.querySelectorAll("[data-abe-reference-menu], [data-abe-reference-form], [data-abe-path-form]").forEach((panel) => {
            const stop = (event) => event.stopPropagation();
            panel.addEventListener("pointerdown", stop);
            panel.addEventListener("click", stop);
        });
        host.querySelectorAll("[data-abe-reference-upload]").forEach((button) => {
            button.addEventListener("click", (event) => {
                event.stopPropagation();
                const input = button.parentElement && button.parentElement.querySelector("[data-abe-reference-file]");
                if (input && input.click) input.click();
            });
        });
        host.querySelectorAll("[data-abe-reference-file]").forEach((input) => {
            input.addEventListener("change", () => {
                const files = input.files ? Array.prototype.slice.call(input.files) : [];
                if (handlers && handlers.uploadReferenceFiles && files.length) handlers.uploadReferenceFiles(files);
                input.value = "";
            });
        });
        host.querySelectorAll("[data-abe-reference-select]").forEach((button) => {
            button.addEventListener("click", (event) => {
                event.stopPropagation();
                if (handlers && handlers.selectReference) handlers.selectReference(button.getAttribute("data-abe-reference-select"));
            });
        });
        host.querySelectorAll("[data-abe-reference-action]").forEach((button) => {
            button.addEventListener("click", (event) => {
                event.stopPropagation();
                if (handlers && handlers.referenceAction) {
                    handlers.referenceAction(button.getAttribute("data-abe-reference-action"), button.getAttribute("data-abe-reference-id"));
                }
            });
        });
        host.querySelectorAll("[data-abe-reference-field], [data-abe-reference-opacity], [data-abe-reference-known]").forEach((input) => {
            input.addEventListener("change", (event) => {
                event.stopPropagation();
                if (handlers && handlers.commitReferenceField) {
                    handlers.commitReferenceField(input.getAttribute("data-abe-reference-field") || (input.hasAttribute("data-abe-reference-opacity") ? "opacity" : "known"), input.value);
                }
            });
        });
        host.querySelectorAll("[data-abe-reference-aspect]").forEach((input) => {
            input.addEventListener("change", (event) => {
                event.stopPropagation();
                if (handlers && handlers.setReferenceAspect) handlers.setReferenceAspect(input.checked === true);
            });
        });
        host.querySelectorAll("[data-abe-snap-toggle]").forEach((button) => {
            button.addEventListener("click", (event) => {
                event.stopPropagation();
                if (handlers && handlers.toggleSnapMenu) handlers.toggleSnapMenu();
            });
        });
        host.querySelectorAll("[data-abe-snap-menu]").forEach((menu) => {
            const stop = (event) => event.stopPropagation();
            menu.addEventListener("pointerdown", stop);
            menu.addEventListener("click", stop);
        });
        host.querySelectorAll("[data-abe-snap-option]").forEach((input) => {
            input.addEventListener("change", (event) => {
                event.stopPropagation();
                if (handlers && handlers.setSnapOption) {
                    handlers.setSnapOption(input.getAttribute("data-abe-snap-option"), input.checked === true);
                }
            });
        });
        host.querySelectorAll("[data-abe-snap-spacing]").forEach((select) => {
            select.addEventListener("change", (event) => {
                event.stopPropagation();
                if (handlers && handlers.setSnapOption) handlers.setSnapOption("spacing", select.value);
            });
        });
        host.querySelectorAll("[data-abe-pen-settings]").forEach((bar) => {
            const stop = (event) => event.stopPropagation();
            bar.addEventListener("pointerdown", stop);
            bar.addEventListener("click", stop);
        });
        host.querySelectorAll("[data-abe-pen-smoothing]").forEach((button) => {
            button.addEventListener("click", (event) => {
                event.stopPropagation();
                if (handlers && handlers.setPenSmoothing) {
                    handlers.setPenSmoothing(button.getAttribute("data-abe-pen-smoothing"));
                }
            });
        });
        host.querySelectorAll("[data-abe-shape-kind]").forEach((button) => {
            button.addEventListener("click", (event) => {
                event.stopPropagation();
                if (handlers && handlers.setShapeKind) handlers.setShapeKind(button.getAttribute("data-abe-shape-kind"));
            });
        });
        host.querySelectorAll("[data-abe-shape-form]").forEach((form) => {
            const stop = (event) => event.stopPropagation();
            form.addEventListener("pointerdown", stop);
            form.addEventListener("click", stop);
            form.querySelectorAll("[data-abe-shape-field]").forEach((input) => {
                input.addEventListener("input", () => {
                    if (handlers && handlers.onShapeInput) {
                        handlers.onShapeInput(input.getAttribute("data-abe-shape-field"), input.value);
                    }
                });
                input.addEventListener("keydown", (event) => {
                    if (event.key !== "Enter" && event.code !== "Enter" && event.code !== "NumpadEnter" && (event.keyCode || event.which) !== 13) {
                        return;
                    }
                    event.preventDefault();
                    event.stopPropagation();
                    if (handlers && handlers.commitShapeForm) handlers.commitShapeForm(input.getAttribute("data-abe-shape-field"));
                });
            });
        });
        bindDrawingMeasure(host, handlers);
        const drawingCursor = host.querySelector("[data-abe-drawing-cursor]");
        if (drawingCursor) {
            const keepDrawingGesture = (event) => {
                event.stopPropagation();
            };
            drawingCursor.addEventListener("pointerdown", keepDrawingGesture);
            drawingCursor.addEventListener("pointerup", keepDrawingGesture);
            drawingCursor.addEventListener("click", keepDrawingGesture);
        }
        const floatDock = host.querySelector(".abe-float-dock");
        if (floatDock) {
            floatDock.addEventListener("pointerdown", (event) => {
                event.stopPropagation();
            });
            floatDock.addEventListener("wheel", (event) => {
                event.stopPropagation();
            });
        }
        const magnet = host.querySelector("[data-abe-magnet]");
        if (magnet) {
            magnet.onclick = () => handlers && handlers.toggleMagnet && handlers.toggleMagnet();
        }
        const measure = host.querySelector("[data-abe-measure-tool]");
        if (measure) {
            measure.onclick = () => handlers && handlers.toggleMeasureTool && handlers.toggleMeasureTool();
        }
        const undo = host.querySelector(".abe-undo");
        const redo = host.querySelector(".abe-redo");
        const restore = host.querySelector(".abe-restore");
        if (undo) undo.onclick = () => handlers && handlers.undo && handlers.undo();
        if (redo) redo.onclick = () => handlers && handlers.redo && handlers.redo();
        if (restore) restore.onclick = () => handlers && handlers.restoreEntry && handlers.restoreEntry();
        const removePiece = host.querySelector(".abe-remove-piece");
        const removeBoard = host.querySelector(".abe-remove-board");
        if (removePiece) {
            removePiece.onclick = () => handlers && handlers.removePiece && handlers.removePiece(
                selectedSessionPiece && selectedSessionPiece.piece_key
            );
        }
        if (removeBoard) {
            removeBoard.onclick = () => handlers && handlers.removeBoard && handlers.removeBoard(
                storeView.selectedSheetNo
            );
        }
        const angle0180 = host.querySelector(".abe-angle-0-180");
        const angle90270 = host.querySelector(".abe-angle-90-270");
        const rotate30 = host.querySelector(".abe-rotate-30");
        const angleMirror = host.querySelector(".abe-angle-mirror");
        if (angle0180) {
            angle0180.onclick = () => handlers && handlers.toggleAngle0_180 && handlers.toggleAngle0_180(
                selectedSessionPiece && selectedSessionPiece.piece_key
            );
        }
        if (angle90270) {
            angle90270.onclick = () => handlers && handlers.toggleAngle90_270 && handlers.toggleAngle90_270(
                selectedSessionPiece && selectedSessionPiece.piece_key
            );
        }
        if (rotate30) {
            rotate30.onclick = () => handlers && handlers.rotateByDegrees && handlers.rotateByDegrees(
                selectedSessionPiece && selectedSessionPiece.piece_key,
                30
            );
        }
        if (angleMirror) {
            angleMirror.onclick = () => handlers && handlers.mirrorAngle && handlers.mirrorAngle(
                selectedSessionPiece && selectedSessionPiece.piece_key
            );
        }

        const suppressed = () => {
            if (handlers && handlers.consumeClickSuppression && handlers.consumeClickSuppression()) return true;
            if (handlers && handlers.consumeMarqueeClickSuppression && handlers.consumeMarqueeClickSuppression()) {
                return true;
            }
            return false;
        };

        const angleInput = host.querySelector(".abe-angle-input");
        if (angleInput && selectedSessionPiece) {
            const commitAngle = () => {
                if (handlers && handlers.applyAngle) {
                    handlers.applyAngle(selectedSessionPiece.piece_key, angleInput.value);
                }
            };
            angleInput.addEventListener("keydown", (event) => {
                if (event.key === " " || event.code === "Space" || event.key === "Delete") {
                    event.stopPropagation();
                }
                if (event.key === "Enter") {
                    event.preventDefault();
                    commitAngle();
                    angleInput.blur();
                }
            });
            angleInput.addEventListener("wheel", (event) => {
                event.stopPropagation();
            });
            angleInput.addEventListener("change", commitAngle);
        }

        svg.querySelectorAll("[data-abe-rotate-handle]").forEach((node) => {
            node.addEventListener("pointerdown", (event) => {
                if (handlers && handlers.isPanKey && handlers.isPanKey()) return;
                if (event.button === 1) return;
                if (handlers && handlers.drawingPointerDown && handlers.drawingPointerDown(event)) {
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }
                const pieceKey = node.getAttribute("data-abe-rotate-handle");
                if (handlers && handlers.beginRotateGesture) {
                    handlers.beginRotateGesture(pieceKey, event);
                }
                event.preventDefault();
                event.stopPropagation();
            });
        });

        svg.querySelectorAll("[data-abe-angle-mirror]").forEach((node) => {
            const stopGesture = (event) => {
                event.preventDefault();
                event.stopPropagation();
            };
            node.addEventListener("pointerdown", stopGesture);
            node.addEventListener("click", (event) => {
                stopGesture(event);
                if (suppressed()) return;
                const pieceKey = node.getAttribute("data-abe-angle-mirror");
                if (handlers && handlers.mirrorAngle) handlers.mirrorAngle(pieceKey);
            });
        });

        svg.querySelectorAll("[data-piece-id], [data-piece-key]").forEach((node) => {
            node.addEventListener("pointerdown", (event) => {
                if (handlers && handlers.isPanKey && handlers.isPanKey()) return;
                if (event.button === 1) return;
                if (handlers && handlers.drawingPointerDown && handlers.drawingPointerDown(event)) {
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }
                const pieceKey = node.getAttribute("data-piece-key");
                const pieceId = node.getAttribute("data-piece-id");
                if (handlers && handlers.beginPieceGesture) {
                    handlers.beginPieceGesture(pieceKey || pieceId, event, {
                        pieceId,
                        elementId: node.getAttribute("data-element-id"),
                    });
                }
            });
            node.addEventListener("click", (event) => {
                event.stopPropagation();
                if (suppressed()) return;
                // Selection is applied on pointerup by the gesture owner.
            });
        });
        svg.querySelectorAll("[data-board-drag]").forEach((node) => {
            node.addEventListener("pointerdown", (event) => {
                if (handlers && handlers.isPanKey && handlers.isPanKey()) return;
                if (event.button === 1) return;
                const sheetNo = node.getAttribute("data-board-drag");
                if (handlers && handlers.beginBoardGesture) {
                    handlers.beginBoardGesture(sheetNo, event);
                }
            });
            node.addEventListener("click", (event) => {
                event.stopPropagation();
                if (suppressed()) return;
            });
        });
        svg.querySelectorAll("[data-sheet]").forEach((node) => {
            node.addEventListener("click", (event) => {
                event.stopPropagation();
                if (suppressed()) return;
                // Title long-press owns board selection; body click still selects.
                if (event.target && event.target.closest && event.target.closest("[data-board-drag]")) return;
                handlers && handlers.selectSheet && handlers.selectSheet(node.getAttribute("data-sheet"));
            });
        });

        let panning = false;
        let ignoreBackgroundClick = false;
        let lastX = 0;
        let lastY = 0;
        const panRequested = (event) => event.button === 1
            || (event.button === 0 && handlers && handlers.isPanKey && handlers.isPanKey());
        svg.addEventListener("click", (event) => {
            if (ignoreBackgroundClick) {
                ignoreBackgroundClick = false;
                return;
            }
            if (suppressed()) return;
            if (event.shiftKey) return;
            if (clickTargetKeepsSelection(event.target)) return;
            if (handlers && handlers.clearSelection) handlers.clearSelection();
        });
        stage.addEventListener("dragover", (event) => {
            const files = event.dataTransfer && event.dataTransfer.types;
            const hasFile = files && Array.prototype.indexOf.call(files, "Files") >= 0;
            if (!hasFile || !handlers || !handlers.uploadReferenceFiles) return;
            event.preventDefault();
        });
        stage.addEventListener("drop", (event) => {
            const files = event.dataTransfer && event.dataTransfer.files;
            if (!files || !files.length || !handlers || !handlers.uploadReferenceFiles) return;
            event.preventDefault();
            event.stopPropagation();
            handlers.uploadReferenceFiles(Array.prototype.slice.call(files));
        });
        stage.addEventListener("pointerdown", (event) => {
            if (panRequested(event)) {
                ignoreBackgroundClick = true;
                // Pan has priority: cancel any pending long-press on a piece/board.
                if (handlers && handlers.onPanIntent) handlers.onPanIntent();
                panning = true;
                lastX = event.clientX;
                lastY = event.clientY;
                stage.classList.add("is-panning");
                event.preventDefault();
                stage.setPointerCapture(event.pointerId);
                return;
            }
            const drawingField = event.target && event.target.closest
                && event.target.closest("[data-abe-drawing-cursor], [data-abe-drawing-measure], [data-abe-shape-form], [data-abe-pen-settings], [data-abe-snap-menu], [data-abe-snap-toggle], [data-abe-reference-menu], [data-abe-reference-form], [data-abe-reference-toggle]");
            if (drawingField) return;
            if (event.button === 0 && event.target && event.target.closest && event.target.closest("[data-abe-reference-handle]")) {
                ignoreBackgroundClick = true;
                if (handlers && handlers.referencePointerDown) handlers.referencePointerDown(event);
                event.preventDefault();
                return;
            }
            if (event.button === 0 && handlers && handlers.drawingPointerDown && handlers.drawingPointerDown(event)) {
                ignoreBackgroundClick = true;
                event.preventDefault();
                return;
            }
            if (measureOn && event.button === 0 && handlers && handlers.beginMeasureGesture) {
                ignoreBackgroundClick = true;
                if (handlers.beginMeasureGesture(event)) {
                    stage.setPointerCapture(event.pointerId);
                }
                return;
            }
            if (
                event.button === 0
                && handlers
                && handlers.beginMarqueeGesture
                && !marqueeBlockedTarget(event.target)
            ) {
                if (handlers.beginMarqueeGesture(event)) {
                    // Capture only after marquee activates (real drag); pending empty
                    // clicks are settled by marquee finish + click suppression.
                }
            }
        });
        stage.addEventListener("dblclick", (event) => {
            if (handlers && handlers.drawingDoubleClick && handlers.drawingDoubleClick(event)) {
                event.preventDefault();
            }
        });
        stage.addEventListener("pointermove", (event) => {
            if (handlers && handlers.onCanvasPointerMove) handlers.onCanvasPointerMove(event);
            if (handlers && handlers.onStagePointerMove) handlers.onStagePointerMove(event);
            if (
                !ignoreBackgroundClick
                && handlers
                && handlers.isMarqueeSelecting
                && handlers.isMarqueeSelecting()
            ) {
                ignoreBackgroundClick = true;
                try {
                    stage.setPointerCapture(event.pointerId);
                } catch (err) {
                    /* ignore */
                }
            }
            if (!panning) return;
            const delta = clientDeltaToLocal(stage, event.clientX - lastX, event.clientY - lastY);
            lastX = event.clientX;
            lastY = event.clientY;
            stage.scrollLeft -= delta.x;
            stage.scrollTop -= delta.y;
        });
        stage.addEventListener("pointerup", (event) => {
            if (panning) {
                panning = false;
                stage.classList.remove("is-panning");
                return;
            }
            if (handlers && handlers.onStagePointerUp) handlers.onStagePointerUp(event);
        });
        stage.addEventListener("pointercancel", (event) => {
            panning = false;
            stage.classList.remove("is-panning");
            if (handlers && handlers.onStagePointerCancel) handlers.onStagePointerCancel(event);
        });

        if (storeView.dragPreview) patchDragPreview(host, storeView.dragPreview);
        if (Array.isArray(host.__abeMeasureLines) && host.__abeMeasureLines.length) {
            patchMeasureOverlay(host, host.__abeMeasureLines, scale);
        }
        patchMarqueeOverlay(host, null);
        patchMarqueePreview(host, null);

        metrics.contentWidth = contentW;
        metrics.contentHeight = contentH;

        return {
            layout,
            metrics,
            patchDragPreview: (preview) => patchDragPreview(host, preview),
            patchMeasureOverlay: (lines) => patchMeasureOverlay(host, lines, scale),
            patchMarqueeOverlay: (rect) => patchMarqueeOverlay(host, rect),
            patchMarqueePreview: (preview) => patchMarqueePreview(host, preview),
        };
    }

    function matrixTransformPoint(matrix, x, y) {
        return {
            x: matrix.a * x + matrix.c * y + matrix.e,
            y: matrix.b * x + matrix.d * y + matrix.f,
        };
    }

    function clientToWorldViaCtm(svg, clientX, clientY) {
        if (!svg) return null;
        const worldGroup = typeof svg.querySelector === "function"
            ? svg.querySelector(".abe-world")
            : null;
        const target = worldGroup || svg;
        if (!target || typeof target.getScreenCTM !== "function") return null;
        const ctm = target.getScreenCTM();
        if (!ctm || typeof ctm.inverse !== "function") return null;
        let inverse = null;
        try {
            inverse = ctm.inverse();
        } catch (err) {
            return null;
        }
        if (!inverse) return null;
        const root = (svg.ownerSVGElement && svg.ownerSVGElement.createSVGPoint)
            ? svg.ownerSVGElement
            : (typeof svg.createSVGPoint === "function" ? svg : null);
        if (root) {
            try {
                const point = root.createSVGPoint();
                point.x = clientX;
                point.y = clientY;
                const local = point.matrixTransform(inverse);
                if (local && Number.isFinite(local.x) && Number.isFinite(local.y)) {
                    return { x: local.x, y: local.y };
                }
            } catch (err) {
                /* fall through */
            }
        }
        const local = matrixTransformPoint(inverse, clientX, clientY);
        if (!Number.isFinite(local.x) || !Number.isFinite(local.y)) return null;
        return local;
    }

    function clientToWorldViaMetrics(svg, metrics, clientX, clientY) {
        if (!svg || !metrics || !(metrics.width > 0) || !(metrics.height > 0)) return null;
        if (typeof svg.getBoundingClientRect !== "function") return null;
        const rect = svg.getBoundingClientRect();
        if (!(rect.width > 0) || !(rect.height > 0)) return null;
        const scale = Math.max(Number(metrics.scale) || 1, 1e-9);
        const pads = cameraPads(metrics);
        const minX = Number(metrics.minX) || 0;
        const minY = Number(metrics.minY) || 0;
        const attrW = Number(svg.getAttribute && svg.getAttribute("width"));
        const attrH = Number(svg.getAttribute && svg.getAttribute("height"));
        const contentW = Number(metrics.contentWidth) > 0
            ? Number(metrics.contentWidth)
            : (attrW > 0 ? attrW : rect.width);
        const contentH = Number(metrics.contentHeight) > 0
            ? Number(metrics.contentHeight)
            : (attrH > 0 ? attrH : rect.height);
        // viewBox is "0 0 contentW contentH" — map client → SVG local → world.
        const nx = (clientX - rect.left) / rect.width;
        const ny = (clientY - rect.top) / rect.height;
        const svgX = nx * contentW;
        const svgY = ny * contentH;
        return {
            x: (svgX - pads.padX) / scale + minX,
            y: (svgY - pads.padY) / scale + minY,
        };
    }

    function clientToWorld(svg, metrics, clientX, clientY) {
        const viaCtm = clientToWorldViaCtm(svg, clientX, clientY);
        if (viaCtm) return viaCtm;
        return clientToWorldViaMetrics(svg, metrics, clientX, clientY);
    }

    function measureInputs(host, kind) {
        if (!host || typeof host.querySelectorAll !== "function") return [];
        const attr = kind === "angle" ? "data-abe-drawing-angle" : "data-abe-drawing-length";
        return Array.from(host.querySelectorAll(`[${attr}]`));
    }

    function measureFocused(node) {
        return typeof document !== "undefined"
            && document
            && node
            && document.activeElement === node;
    }

    function measureLocked(node) {
        return Boolean(node && node.dataset && node.dataset.locked === "1");
    }

    function writeUnlockedMeasure(node, value) {
        if (!node || node.disabled || measureLocked(node) || measureFocused(node)) return;
        node.value = value;
    }

    function syncMeasureTwins(host, kind) {
        const inputs = measureInputs(host, kind);
        if (!inputs.length) return;
        const source = inputs.find((node) => measureFocused(node))
            || inputs.find((node) => measureLocked(node))
            || inputs[0];
        inputs.forEach((node) => {
            if (node === source || measureFocused(node)) return;
            node.value = source.value;
            if (measureLocked(source) && node.dataset) node.dataset.locked = "1";
        });
    }

    function bindDrawingMeasure(host, handlers) {
        if (!host || typeof host.querySelectorAll !== "function") return;
        const inputs = measureInputs(host, "length").concat(measureInputs(host, "angle"));
        if (!inputs.length) return;
        const isMeasureEnter = (event) => {
            if (!event || event.isComposing) return false;
            if (event.key === "Enter" || event.code === "Enter" || event.code === "NumpadEnter") return true;
            return (event.keyCode || event.which) === 13;
        };
        const commit = (event) => {
            if (!isMeasureEnter(event) || event.defaultPrevented) return;
            event.preventDefault();
            event.stopPropagation();
            const kind = event.target && event.target.getAttribute
                && event.target.getAttribute("data-abe-drawing-angle") ? "angle" : "length";
            measureInputs(host, kind).forEach((input) => {
                if (input !== event.target) input.value = event.target.value;
            });
            const bar = host.querySelector("[data-abe-drawing-measure]") || host;
            const lengthInput = bar.querySelector("[data-abe-drawing-length]");
            const angleInput = bar.querySelector("[data-abe-drawing-angle]");
            if (handlers && handlers.commitDrawingHud) {
                handlers.commitDrawingHud(
                    lengthInput && lengthInput.value,
                    angleInput && angleInput.value,
                    kind
                );
            }
        };
        inputs.forEach((input) => {
            input.addEventListener("input", () => {
                const text = input.value == null ? "" : String(input.value);
                const locked = text.trim() !== "";
                if (input.dataset) input.dataset.locked = locked ? "1" : "";
                const kind = input.getAttribute("data-abe-drawing-angle") ? "angle" : "length";
                measureInputs(host, kind).forEach((twin) => {
                    if (twin === input) return;
                    twin.value = text;
                    if (twin.dataset) twin.dataset.locked = locked ? "1" : "";
                });
                if (handlers && handlers.onDrawingMeasureInput) {
                    handlers.onDrawingMeasureInput(kind, locked ? text : "");
                }
            });
            input.addEventListener("keydown", (event) => {
                if (isMeasureEnter(event)) commit(event);
                if (
                    event.key === "Escape"
                    || event.key === " "
                    || event.key === "Delete"
                    || event.key === "Backspace"
                    || (event.key && event.key.indexOf("Arrow") === 0)
                ) {
                    event.stopPropagation();
                }
                if (event.key === "Enter" || event.key === "Escape" || event.key === " ") {
                    event.preventDefault();
                }
            });
            input.addEventListener("wheel", (event) => {
                event.stopPropagation();
            });
        });
    }

    const DRAWING_HUD_GAP_PX = 24;
    const DRAWING_HUD_HYSTERESIS_PX = 16;

    function clampNumber(value, min, max) {
        if (!(max > min)) return min;
        return Math.min(max, Math.max(min, value));
    }

    function computePolylineHudPosition(spec) {
        const input = spec || {};
        const endX = Number(input.endX);
        const startX = Number(input.startX);
        const startY = Number(input.startY);
        const width = Math.max(1, Number(input.width) || 1);
        const height = Math.max(1, Number(input.height) || 1);
        const gap = input.gap == null ? DRAWING_HUD_GAP_PX : Math.max(0, Number(input.gap) || 0);
        const hysteresis = input.hysteresis == null
            ? DRAWING_HUD_HYSTERESIS_PX
            : Math.max(0, Number(input.hysteresis) || 0);
        const bounds = input.bounds || {
            left: 0,
            top: 0,
            right: startX + width + gap + 8,
            bottom: startY + height + gap + 8,
        };
        // End point chooses the side only. The box itself is anchored to the fixed start node.
        const dx = Number.isFinite(startX) && Number.isFinite(endX) ? endX - startX : 0;
        let side = input.previousSide === "left" ? "left" : "right";
        if (dx >= hysteresis) side = "right";
        else if (dx <= -hysteresis) side = "left";
        const opposite = side === "right" ? "left" : "right";

        function candidate(placeSide, above) {
            return {
                left: placeSide === "right" ? startX + gap : startX - width - gap,
                top: above ? startY - height - gap : startY + gap,
                side,
                placedSide: placeSide,
                above,
            };
        }

        function fits(pos) {
            return pos.left >= bounds.left
                && pos.top >= bounds.top
                && pos.left + width <= bounds.right
                && pos.top + height <= bounds.bottom;
        }

        function covers(pos) {
            return startX >= pos.left
                && startX <= pos.left + width
                && startY >= pos.top
                && startY <= pos.top + height;
        }

        const options = [
            candidate(side, true),
            candidate(opposite, true),
            candidate(side, false),
            candidate(opposite, false),
        ];
        let chosen = null;
        for (let index = 0; index < options.length; index += 1) {
            if (fits(options[index]) && !covers(options[index])) {
                chosen = options[index];
                break;
            }
        }
        if (!chosen) {
            const maxLeft = Math.max(bounds.left, bounds.right - width);
            const maxTop = Math.max(bounds.top, bounds.bottom - height);
            const preferred = options[0];
            preferred.left = clampNumber(preferred.left, bounds.left, maxLeft);
            preferred.top = clampNumber(preferred.top, bounds.top, maxTop);
            const below = options[2];
            below.left = clampNumber(below.left, bounds.left, maxLeft);
            below.top = clampNumber(below.top, bounds.top, maxTop);
            chosen = covers(preferred) && !covers(below) ? below : preferred;
            if (covers(chosen)) {
                chosen.left = clampNumber(side === "right" ? startX + gap : startX - width - gap, bounds.left, maxLeft);
            }
            chosen.side = side;
        }
        return {
            left: chosen.left,
            top: chosen.top,
            side: chosen.side,
            placedSide: chosen.placedSide,
            above: chosen.above === true,
        };
    }

    const computeDynamicInputPosition = computePolylineHudPosition;

    function parseWorldTransform(world) {
        const raw = world && world.getAttribute ? String(world.getAttribute("transform") || "") : "";
        const translate = raw.match(/translate\(\s*([-\d.eE]+)(?:[,\s]+([-\d.eE]+))?\s*\)/);
        const scale = raw.match(/scale\(\s*([-\d.eE]+)\s*\)/);
        if (!translate || !scale) return null;
        const tx = Number(translate[1]);
        const ty = translate[2] == null ? 0 : Number(translate[2]);
        const factor = Number(scale[1]);
        if (![tx, ty, factor].every(Number.isFinite) || !(Math.abs(factor) > 1e-9)) return null;
        return { tx, ty, scale: factor };
    }

    function worldToHostLocal(host, worldX, worldY) {
        if (!host || !Number.isFinite(Number(worldX)) || !Number.isFinite(Number(worldY))) return null;
        const svg = host.querySelector(".abe-svg");
        const world = host.querySelector(".abe-world");
        if (!svg || !world) return null;
        if (typeof world.getScreenCTM === "function" && typeof svg.createSVGPoint === "function") {
            try {
                const ctm = world.getScreenCTM();
                if (ctm && typeof ctm.a === "number") {
                    const point = svg.createSVGPoint();
                    point.x = Number(worldX);
                    point.y = Number(worldY);
                    const mapped = point.matrixTransform(ctm);
                    if (mapped && Number.isFinite(mapped.x) && Number.isFinite(mapped.y)) {
                        const local = clientPointToLocal(host, mapped.x, mapped.y);
                        return { x: local.x, y: local.y, clientX: mapped.x, clientY: mapped.y };
                    }
                }
            } catch (err) {
                /* metric fallback below */
            }
        }
        const transform = parseWorldTransform(world);
        if (!transform || typeof svg.getBoundingClientRect !== "function") return null;
        const svgX = transform.tx + Number(worldX) * transform.scale;
        const svgY = transform.ty + Number(worldY) * transform.scale;
        const rect = svg.getBoundingClientRect();
        const contentW = Number(svg.getAttribute && svg.getAttribute("width")) || rect.width;
        const contentH = Number(svg.getAttribute && svg.getAttribute("height")) || rect.height;
        if (!(contentW > 0) || !(contentH > 0) || !(rect.width > 0) || !(rect.height > 0)) return null;
        const clientX = rect.left + (svgX / contentW) * rect.width;
        const clientY = rect.top + (svgY / contentH) * rect.height;
        const local = clientPointToLocal(host, clientX, clientY);
        return { x: local.x, y: local.y, clientX, clientY };
    }

    function drawingHudBounds(host) {
        const width = host.clientWidth || 0;
        const height = host.clientHeight || 0;
        const bounds = { left: 8, top: 8, right: Math.max(8, width - 8), bottom: Math.max(8, height - 8) };
        const stage = host.querySelector("[data-abe-stage]");
        if (stage && typeof stage.getBoundingClientRect === "function") {
            const rect = stage.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
                const origin = clientPointToLocal(host, rect.left, rect.top);
                const far = clientPointToLocal(host, rect.right, rect.bottom);
                bounds.left = Math.max(bounds.left, origin.x + 8);
                bounds.top = Math.max(bounds.top, origin.y + 8);
                bounds.right = Math.min(bounds.right, far.x - 8);
                bounds.bottom = Math.min(bounds.bottom, far.y - 8);
            }
        }
        const dock = host.querySelector(".abe-float-dock");
        if (dock && typeof dock.getBoundingClientRect === "function") {
            const dockTop = clientPointToLocal(host, 0, dock.getBoundingClientRect().top).y;
            if (dockTop > bounds.top + 8) bounds.bottom = Math.min(bounds.bottom, dockTop - 8);
        }
        return bounds;
    }

    function drawingCursorFocused(cursor) {
        const active = typeof document !== "undefined" && document ? document.activeElement : null;
        let node = active;
        while (node) {
            if (node === cursor) return true;
            node = node.parentElement || null;
        }
        return false;
    }

    function placeDrawingCursor(host, cursor, hud, preview) {
        if (drawingCursorFocused(cursor) && cursor.style && cursor.style.left) return;
        const width = cursor.offsetWidth || 180;
        const height = cursor.offsetHeight || 28;
        const bounds = drawingHudBounds(host);
        const previewStart = preview ? worldToHostLocal(host, preview.x1, preview.y1) : null;
        const previewEnd = preview ? worldToHostLocal(host, preview.x2, preview.y2) : null;
        const pointer = hud && hud.clientX != null && hud.clientY != null
            ? clientPointToLocal(host, hud.clientX, hud.clientY)
            : null;
        const anchor = previewStart || (hud && hud.startClientX != null
            ? clientPointToLocal(host, hud.startClientX, hud.startClientY)
            : null);
        const end = previewEnd || pointer;
        if (!anchor || !end) return;
        const previousSide = cursor.dataset && (cursor.dataset.hudSide === "left" || cursor.dataset.hudSide === "right")
            ? cursor.dataset.hudSide
            : null;
        const placed = computePolylineHudPosition({
            startX: anchor.x,
            startY: anchor.y,
            endX: end.x,
            endY: end.y,
            width,
            height,
            bounds,
            gap: DRAWING_HUD_GAP_PX,
            hysteresis: DRAWING_HUD_HYSTERESIS_PX,
            previousSide,
        });
        if (cursor.dataset) cursor.dataset.hudSide = placed.side;
        if (cursor.setAttribute) {
            cursor.setAttribute("data-abe-hud-side", placed.side);
            cursor.setAttribute("data-abe-hud-placed", placed.placedSide);
        }
        cursor.style.left = `${placed.left}px`;
        cursor.style.top = `${placed.top}px`;
    }

    function patchDrawingMeasure(host, hud, preview) {
        if (!host) return;
        const cursor = host.querySelector("[data-abe-drawing-cursor]");
        const toolbar = host.querySelector("[data-abe-drawing-measure]");
        const toolbarLength = toolbar && toolbar.querySelector("[data-abe-drawing-length]");
        if (!hud || !toolbarLength || toolbarLength.disabled) {
            if (cursor && cursor.classList) cursor.classList.remove("is-visible");
            return;
        }
        if (hud.lengthMm != null) {
            measureInputs(host, "length").forEach((input) => writeUnlockedMeasure(input, formatMeasureMm(hud.lengthMm)));
        }
        if (hud.angleDeg != null) {
            measureInputs(host, "angle").forEach((input) => writeUnlockedMeasure(input, formatMeasureAngle(hud.angleDeg)));
        }
        syncMeasureTwins(host, "length");
        syncMeasureTwins(host, "angle");
        if (!cursor || hud.clientX == null || hud.clientY == null) {
            if (cursor && cursor.classList) cursor.classList.remove("is-visible");
            return;
        }
        if (cursor.classList) cursor.classList.add("is-visible");
        placeDrawingCursor(host, cursor, hud, preview);
    }

    function drawingSnapMarkup(snap, scale) {
        if (!snap || snap.x == null || snap.y == null) return "";
        const safeScale = Math.max(0.05, Number(scale) || 1);
        const type = snap.type || "endpoint";
        const label = snap.labelKey ? esc(__(snap.labelKey)) : "";
        const unit = 1 / safeScale;
        const guide = snap.guide
            ? `<line data-abe-snap-guide="1" x1="${snap.guide.x1}" y1="${snap.guide.y1}" x2="${snap.guide.x2}" y2="${snap.guide.y2}" stroke="#f79009" stroke-width="${unit}" pointer-events="none"/>`
            : "";
        let glyph = `<rect x="${snap.x - (4 * unit)}" y="${snap.y - (4 * unit)}" width="${8 * unit}" height="${8 * unit}" fill="none" stroke="#b54708" stroke-width="${1.6 * unit}" pointer-events="none"/>`;
        if (type === "midpoint") {
            glyph = `<polygon points="${snap.x},${snap.y - (6 * unit)} ${snap.x + (6 * unit)},${snap.y + (4 * unit)} ${snap.x - (6 * unit)},${snap.y + (4 * unit)}" fill="none" stroke="#b54708" stroke-width="${1.6 * unit}" pointer-events="none"/>`;
        } else if (type === "intersection") {
            glyph = `<path d="M${snap.x - (5 * unit)} ${snap.y - (5 * unit)} L${snap.x + (5 * unit)} ${snap.y + (5 * unit)} M${snap.x + (5 * unit)} ${snap.y - (5 * unit)} L${snap.x - (5 * unit)} ${snap.y + (5 * unit)}" fill="none" stroke="#b54708" stroke-width="${1.6 * unit}" pointer-events="none"/>`;
        } else if (type === "grid") {
            glyph = `<path d="M${snap.x} ${snap.y - (6 * unit)} V${snap.y + (6 * unit)} M${snap.x - (6 * unit)} ${snap.y} H${snap.x + (6 * unit)}" fill="none" stroke="#b54708" stroke-width="${1.6 * unit}" pointer-events="none"/>`;
        }
        const text = label
            ? `<text data-abe-snap-label="${label}" x="${snap.x + (12 * unit)}" y="${snap.y + (16 * unit)}" fill="#b54708" font-size="${11 * unit}" pointer-events="none">${label}</text>`
            : "";
        return `<g data-abe-drawing-snap="1" data-abe-snap-type="${esc(type)}" pointer-events="none">${guide}${glyph}${text}</g>`;
    }

    function patchReferenceFrame(host, reference, frame, Space) {
        const Reference = window.AlmdinaBoardEditor && window.AlmdinaBoardEditor.DrawingReference;
        const node = host && reference && host.querySelector(`[data-abe-reference-image="${reference.id}"]`);
        if (!Reference || !node || !frame || !Space) return;
        const width = Number(reference.width_mm);
        const height = Number(reference.height_mm);
        if (!(width > 0) || !(height > 0)) return;
        const project = Reference.project(reference, (x, y) => Space.doorToWorld(frame, x, y));
        const a = (project.xAxis.x - project.origin.x) / width;
        const b = (project.xAxis.y - project.origin.y) / width;
        const c = (project.yAxis.x - project.origin.x) / height;
        const d = (project.yAxis.y - project.origin.y) / height;
        node.setAttribute("transform", `matrix(${a} ${b} ${c} ${d} ${project.origin.x} ${project.origin.y})`);
        if (node.tagName && String(node.tagName).toLowerCase() === "image") {
            node.setAttribute("width", String(width));
            node.setAttribute("height", String(height));
        }
        const corners = [project.origin, project.xAxis, {
            x: project.xAxis.x + (project.yAxis.x - project.origin.x),
            y: project.xAxis.y + (project.yAxis.y - project.origin.y),
        }, project.yAxis];
        const bounds = host.querySelector(`[data-abe-reference-bounds="${reference.id}"]`);
        if (bounds) bounds.setAttribute("points", corners.map((point) => `${point.x},${point.y}`).join(" "));
        ["nw", "ne", "se", "sw"].forEach((corner, index) => {
            const handle = host.querySelector(`[data-abe-reference-handle="${corner}"][data-abe-reference-id="${reference.id}"]`);
            if (!handle) return;
            handle.setAttribute("cx", String(corners[index].x));
            handle.setAttribute("cy", String(corners[index].y));
        });
    }

    function patchDrawingPreview(host, preview, snap, hud) {
        const world = host && host.querySelector(".abe-world");
        if (world) {
            world.querySelectorAll("[data-abe-drawing-preview], [data-abe-drawing-snap]").forEach((node) => node.remove());
            const svgNs = "http://www.w3.org/2000/svg";
            if (preview && typeof document !== "undefined" && document.createElementNS) {
                const line = document.createElementNS(svgNs, "line");
                line.setAttribute("data-abe-drawing-preview", "1");
                line.setAttribute("x1", String(preview.x1));
                line.setAttribute("y1", String(preview.y1));
                line.setAttribute("x2", String(preview.x2));
                line.setAttribute("y2", String(preview.y2));
                line.setAttribute("stroke", "#0b5fff");
                line.setAttribute("stroke-width", "1.4");
                line.setAttribute("stroke-dasharray", "7 5");
                line.setAttribute("vector-effect", "non-scaling-stroke");
                line.setAttribute("pointer-events", "none");
                world.appendChild(line);
            }
            if (snap && snap.x != null && typeof document !== "undefined" && document.createElementNS) {
                const scale = Math.max(0.05, Number((host.__abeWorldMetrics || {}).scale) || 1);
                const unit = 1 / scale;
                const type = snap.type || "endpoint";
                const group = document.createElementNS(svgNs, "g");
                group.setAttribute("data-abe-drawing-snap", "1");
                group.setAttribute("data-abe-snap-type", type);
                group.setAttribute("pointer-events", "none");
                if (snap.guide) {
                    const guide = document.createElementNS(svgNs, "line");
                    guide.setAttribute("data-abe-snap-guide", "1");
                    guide.setAttribute("x1", String(snap.guide.x1));
                    guide.setAttribute("y1", String(snap.guide.y1));
                    guide.setAttribute("x2", String(snap.guide.x2));
                    guide.setAttribute("y2", String(snap.guide.y2));
                    guide.setAttribute("stroke", "#f79009");
                    guide.setAttribute("pointer-events", "none");
                    group.appendChild(guide);
                }
                const glyph = document.createElementNS(svgNs, type === "midpoint" ? "polygon" : (type === "endpoint" ? "rect" : "path"));
                glyph.setAttribute("fill", "none");
                glyph.setAttribute("stroke", "#b54708");
                glyph.setAttribute("stroke-width", String(1.6 * unit));
                glyph.setAttribute("pointer-events", "none");
                if (type === "midpoint") {
                    glyph.setAttribute("points", `${snap.x},${snap.y - (6 * unit)} ${snap.x + (6 * unit)},${snap.y + (4 * unit)} ${snap.x - (6 * unit)},${snap.y + (4 * unit)}`);
                } else if (type === "endpoint") {
                    glyph.setAttribute("x", String(snap.x - (4 * unit)));
                    glyph.setAttribute("y", String(snap.y - (4 * unit)));
                    glyph.setAttribute("width", String(8 * unit));
                    glyph.setAttribute("height", String(8 * unit));
                } else if (type === "grid") {
                    glyph.setAttribute("d", `M${snap.x} ${snap.y - (6 * unit)} V${snap.y + (6 * unit)} M${snap.x - (6 * unit)} ${snap.y} H${snap.x + (6 * unit)}`);
                } else {
                    glyph.setAttribute("d", `M${snap.x - (5 * unit)} ${snap.y - (5 * unit)} L${snap.x + (5 * unit)} ${snap.y + (5 * unit)} M${snap.x + (5 * unit)} ${snap.y - (5 * unit)} L${snap.x - (5 * unit)} ${snap.y + (5 * unit)}`);
                }
                group.appendChild(glyph);
                if (snap.labelKey) {
                    const text = document.createElementNS(svgNs, "text");
                    text.setAttribute("data-abe-snap-label", String(__(snap.labelKey)));
                    text.setAttribute("x", String(snap.x + (12 * unit)));
                    text.setAttribute("y", String(snap.y + (16 * unit)));
                    text.setAttribute("pointer-events", "none");
                    text.textContent = String(__(snap.labelKey));
                    group.appendChild(text);
                }
                world.appendChild(group);
            }
        }
        patchDrawingMeasure(host, hud, preview);
    }

    function patchPenPreview(host, points) {
        const world = host && host.querySelector(".abe-world");
        if (!world) return;
        const existing = world.querySelector("[data-abe-pen-preview]");
        if (!points || points.length < 2) {
            if (existing && existing.remove) existing.remove();
            return;
        }
        const markup = points.map((point, index) => `${index === 0 ? "M" : "L"}${point.x} ${point.y}`).join(" ");
        if (existing) {
            existing.setAttribute("d", markup);
            return;
        }
        if (typeof document === "undefined" || !document.createElementNS) return;
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("data-abe-pen-preview", "1");
        path.setAttribute("d", markup);
        path.setAttribute("fill", "none");
        path.setAttribute("stroke", "#243044");
        path.setAttribute("stroke-width", "1.8");
        path.setAttribute("stroke-linecap", "round");
        path.setAttribute("stroke-linejoin", "round");
        path.setAttribute("vector-effect", "non-scaling-stroke");
        path.setAttribute("pointer-events", "none");
        world.appendChild(path);
    }

    function patchShapePreview(host, points, closed) {
        const world = host && host.querySelector(".abe-world");
        if (!world) return;
        const existing = world.querySelector("[data-abe-shape-preview]");
        if (!points || points.length < 2) {
            if (existing) existing.remove();
            return;
        }
        const commands = points.map((point, index) => `${index === 0 ? "M" : "L"}${point.x} ${point.y}`).join(" ");
        const markup = `${commands}${closed ? " Z" : ""}`;
        if (existing) {
            existing.setAttribute("d", markup);
            return;
        }
        if (typeof document === "undefined" || !document.createElementNS) return;
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("data-abe-shape-preview", "1");
        path.setAttribute("d", markup);
        path.setAttribute("fill", "none");
        path.setAttribute("stroke", "#0b5fff");
        path.setAttribute("stroke-width", "1.4");
        path.setAttribute("stroke-dasharray", "7 5");
        path.setAttribute("vector-effect", "non-scaling-stroke");
        path.setAttribute("pointer-events", "none");
        world.appendChild(path);
    }

    window.AlmdinaBoardEditor = window.AlmdinaBoardEditor || {};
    window.AlmdinaBoardEditor.CanvasRenderer = Object.freeze({
        render,
        renderPageActions,
        planBoardNumber,
        sheetLayout,
        mergeSessionLayout,
        fitBoards,
        frameCamera,
        contentFrame,
        columnCount,
        defaultBoardColumns,
        editorBoardRowSizes,
        openingScale,
        shouldZoomWheel,
        normalizedWheelPixels,
        wheelZoomFactor,
        cameraPointToWorld,
        worldToScreen,
        contentSizeForCamera,
        fitCameraScroll,
        zoomAroundFocal,
        reconcileCameraWorldOrigin,
        clientToWorld,
        clientToWorldViaCtm,
        clientToWorldViaMetrics,
        SCALE_MIN,
        SCALE_MAX,
        patchDragPreview,
        patchMeasureOverlay,
        patchDrawingPreview,
        patchReferenceFrame,
        patchShapePreview,
        patchPenPreview,
        bindDrawingMeasure,
        copyPlanReady,
        patchMarqueeOverlay,
        patchMarqueePreview,
        clickTargetKeepsSelection,
        marqueeBlockedTarget,
        leftOuterEdgeMidpoint,
        FIT_PADDING_PX,
        SCENE_PAD_PX,
        FLOAT_CLEARANCE_PX,
        GRID_WIDTH_RATIO,
        OPENING_SCALE_FACTOR,
        UI_ZOOM,
        declaredUiZoom,
        elementCssZoom,
        clientPointToLocal,
        clientDeltaToLocal,
        computePolylineHudPosition,
        computeDynamicInputPosition,
        worldToHostLocal,
        BOARD_SCREEN_MIN_PX,
        BOARD_SCREEN_MAX_PX,
        BOARD_TITLE_MM,
    });
})();
