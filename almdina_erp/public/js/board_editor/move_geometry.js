(() => {
    "use strict";

    // Mirrors domain/cutting/board_editor_session_edit.py for session-local preview.
    // Saved manufacturing plans never consume this path; nothing is persisted here.

    const DROP_OK = "ok";
    const DROP_PARTIAL_BOARD = "partial_board_overlap";
    const DROP_AMBIGUOUS_BOARD = "ambiguous_board_target";
    const DROP_OVERLAP = "piece_overlap";
    const DROP_KERF = "kerf_clearance";
    const DROP_BOARD_OVERLAP = "board_overlap";
    const DROP_NOT_EDITABLE = "not_editable";
    // System-plan kerf slack is 1e-7 cm. Editor geometry is millimetres: 1e-6 mm.
    // Overlap and containment keep their own 1e-9 checks.
    const SYSTEM_PLAN_KERF_TOLERANCE_MM = 1e-6;

    const REASON_LABELS = Object.freeze({
        [DROP_PARTIAL_BOARD]: "Drop rejected: the piece crosses a board edge.",
        [DROP_AMBIGUOUS_BOARD]: "Drop rejected: the piece overlaps more than one board.",
        [DROP_OVERLAP]: "Drop rejected: the piece overlaps another piece.",
        [DROP_KERF]: "Drop rejected: kerf clearance is insufficient.",
        [DROP_BOARD_OVERLAP]: "Drop rejected: boards would overlap.",
        [DROP_NOT_EDITABLE]: "This piece cannot be moved in the session.",
    });

    function num(value) {
        const n = Number(value);
        return Number.isFinite(n) ? n : 0;
    }

    function reasonMessage(code) {
        return REASON_LABELS[code] || "Drop rejected.";
    }

    function pieceKeyFromInstance(pieceInstanceId) {
        const id = String(pieceInstanceId || "").trim();
        return id ? `instance:${id}` : null;
    }

    function resolvePieceKey(session, pieceKeyOrInstance) {
        const raw = String(pieceKeyOrInstance || "").trim();
        if (!raw) return null;
        if (session.pieces[raw]) return raw;
        const asInstance = pieceKeyFromInstance(raw);
        if (asInstance && session.pieces[asInstance]) return asInstance;
        return null;
    }

    function rectIntersects(a, b) {
        return !(
            b.x >= a.x + a.w
            || b.x + b.w <= a.x
            || b.y >= a.y + a.h
            || b.y + b.h <= a.y
        );
    }

    function isContained(a, b) {
        return a.x >= b.x
            && a.y >= b.y
            && a.x + a.w <= b.x + b.w
            && a.y + a.h <= b.y + b.h;
    }

    function rectsHaveClearance(a, b, clearance, tolerance) {
        const gap = Math.max(0, num(clearance));
        const slack = Math.max(0, num(tolerance));
        return (
            a.x + a.w + gap <= b.x + slack
            || b.x + b.w + gap <= a.x + slack
            || a.y + a.h + gap <= b.y + slack
            || b.y + b.h + gap <= a.y + slack
        );
    }

    function footprint(piece) {
        if (piece.reserves_blank && Array.isArray(piece.reservation_mm) && piece.reservation_mm.length >= 3) {
            const xs = piece.reservation_mm.map((point) => num(point[0]));
            const ys = piece.reservation_mm.map((point) => num(point[1]));
            return {
                kind: "polygon",
                points: piece.reservation_mm.map((point) => [num(point[0]), num(point[1])]),
                bounds: {
                    x: Math.min(...xs),
                    y: Math.min(...ys),
                    w: Math.max(...xs) - Math.min(...xs),
                    h: Math.max(...ys) - Math.min(...ys),
                },
            };
        }
        if (Array.isArray(piece.outline_mm) && piece.outline_mm.length >= 3) {
            const xs = piece.outline_mm.map((point) => num(point[0]));
            const ys = piece.outline_mm.map((point) => num(point[1]));
            return {
                kind: "polygon",
                points: piece.outline_mm.map((point) => [num(point[0]), num(point[1])]),
                bounds: {
                    x: Math.min(...xs),
                    y: Math.min(...ys),
                    w: Math.max(...xs) - Math.min(...xs),
                    h: Math.max(...ys) - Math.min(...ys),
                },
            };
        }
        const placement = piece.placement_cm || {};
        let w = num(placement.w) * 10;
        let h = num(placement.h) * 10;
        if (placement.rotated) {
            const swap = w;
            w = h;
            h = swap;
        }
        return {
            kind: "rect",
            points: null,
            bounds: {
                x: piece.local_x_mm != null ? num(piece.local_x_mm) : num(placement.x) * 10,
                y: piece.local_y_mm != null ? num(piece.local_y_mm) : num(placement.y) * 10,
                w,
                h,
            },
        };
    }

    function sheetOriginMm(boards, sheetNo) {
        if (sheetNo == null || sheetNo === "") return { x: 0, y: 0 };
        const board = (boards && boards[String(sheetNo)]) || {};
        return {
            x: num(board.origin_x_mm) + num(board.trim_x_mm),
            y: num(board.origin_y_mm) + num(board.trim_y_mm),
        };
    }

    function pointsToWorld(points, sheetNo, boards) {
        if (!Array.isArray(points)) return points;
        const origin = sheetOriginMm(boards, sheetNo);
        return points.map((point) => [num(point[0]) + origin.x, num(point[1]) + origin.y]);
    }

    function pointsFromWorld(points, sheetNo, boards) {
        if (!Array.isArray(points)) return points;
        const origin = sheetOriginMm(boards, sheetNo);
        return points.map((point) => [num(point[0]) - origin.x, num(point[1]) - origin.y]);
    }

    function pivotInWorld(piece, boards) {
        const origin = sheetOriginMm(boards, piece && piece.sheet_no);
        const pivot = (piece && piece.pivot_mm) || {};
        if (pivot.x != null && pivot.y != null) {
            return { x: num(pivot.x) + origin.x, y: num(pivot.y) + origin.y };
        }
        const local = footprint(piece);
        return {
            x: local.bounds.x + local.bounds.w * 0.5 + origin.x,
            y: local.bounds.y + local.bounds.h * 0.5 + origin.y,
        };
    }

    function worldFootprint(piece, boards) {
        const local = footprint(piece);
        if (piece.sheet_no == null || piece.sheet_no === "") return local;
        const origin = sheetOriginMm(boards, piece.sheet_no);
        return {
            kind: local.kind,
            points: local.points
                ? local.points.map((point) => [point[0] + origin.x, point[1] + origin.y])
                : null,
            bounds: {
                x: local.bounds.x + origin.x,
                y: local.bounds.y + origin.y,
                w: local.bounds.w,
                h: local.bounds.h,
            },
        };
    }

    function reframePoints(points, boards, fromSheet, toSheet, worldDx, worldDy) {
        if (!Array.isArray(points)) return points;
        const from = sheetOriginMm(boards, fromSheet);
        const to = sheetOriginMm(boards, toSheet);
        return points.map((point) => [
            num(point[0]) + from.x + num(worldDx) - to.x,
            num(point[1]) + from.y + num(worldDy) - to.y,
        ]);
    }

    function reframePieceGeometry(piece, boards, fromSheet, toSheet, worldDx, worldDy) {
        piece.outline_mm = reframePoints(piece.outline_mm, boards, fromSheet, toSheet, worldDx, worldDy);
        piece.base_outline_mm = reframePoints(
            piece.base_outline_mm,
            boards,
            fromSheet,
            toSheet,
            worldDx,
            worldDy
        );
        piece.reservation_mm = reframePoints(
            piece.reservation_mm,
            boards,
            fromSheet,
            toSheet,
            worldDx,
            worldDy
        );
        piece.base_reservation_mm = reframePoints(
            piece.base_reservation_mm,
            boards,
            fromSheet,
            toSheet,
            worldDx,
            worldDy
        );
        piece.glass_hole_local_mm = reframePoints(
            piece.glass_hole_local_mm,
            boards,
            fromSheet,
            toSheet,
            worldDx,
            worldDy
        );
        piece.base_hole_mm = reframePoints(
            piece.base_hole_mm,
            boards,
            fromSheet,
            toSheet,
            worldDx,
            worldDy
        );
        ["opening_rings_mm", "base_opening_rings_mm"].forEach((field) => {
            if (!Array.isArray(piece[field])) return;
            piece[field] = piece[field].map((ring) => (
                reframePoints(ring, boards, fromSheet, toSheet, worldDx, worldDy)
            ));
        });
        if (piece.pivot_mm && typeof piece.pivot_mm === "object") {
            const from = sheetOriginMm(boards, fromSheet);
            const to = sheetOriginMm(boards, toSheet);
            piece.pivot_mm = {
                x: num(piece.pivot_mm.x) + from.x + num(worldDx) - to.x,
                y: num(piece.pivot_mm.y) + from.y + num(worldDy) - to.y,
            };
        }
        // entry_pivot_mm stays in the immutable entry usable-sheet frame.
    }

    function pieceAtProposedPose(piece, boards, fromSheet, toSheet, worldDx, worldDy, localX, localY) {
        // Validation must see the same rings applyPieceMove will commit.
        // A shallow copy keeps the source piece intact; reframe assigns new rings.
        const posed = { ...piece };
        reframePieceGeometry(posed, boards, fromSheet, toSheet, worldDx, worldDy);
        posed.sheet_no = toSheet;
        posed.local_x_mm = localX;
        posed.local_y_mm = localY;
        return posed;
    }

    function pieceWorldOrigin(session, pieceKeyOrInstance) {
        const key = resolvePieceKey(session, pieceKeyOrInstance);
        const piece = key && session.pieces[key];
        if (!piece) return { x: 0, y: 0 };
        const world = worldFootprint(piece, session.boards);
        return { x: world.bounds.x, y: world.bounds.y };
    }

    function draggedPieceIds(session, pieceKeyOrInstance) {
        const key = resolvePieceKey(session, pieceKeyOrInstance);
        if (!key) return [];
        const ids = [key];
        Object.keys(session.pieces || {}).forEach((guestKey) => {
            if (
                session.pieces[guestKey].glass_host_key === key
                && session.pieces[guestKey].distribution !== "excluded"
            ) ids.push(guestKey);
        });
        return ids;
    }

    function groupMovePlan(session, selectedKeys, pressedKey) {
        const selectedList = (selectedKeys || []).filter((key) => session && session.pieces && session.pieces[key]);
        const selected = new Set(selectedList);
        const pressed = resolvePieceKey(session, pressedKey);
        const useSelection = Boolean(pressed && selected.has(pressed));
        const seeds = useSelection ? selectedList.slice() : (pressed ? [pressed] : []);
        const seedSet = new Set(seeds);
        const roots = [];
        seeds.forEach((key) => {
            const piece = session.pieces[key];
            if (!piece || piece.distribution === "excluded") return;
            const hostKey = piece.glass_host_key;
            if (
                hostKey
                && seedSet.has(hostKey)
                && session.pieces[hostKey]
                && session.pieces[hostKey].distribution !== "excluded"
            ) {
                return;
            }
            roots.push(key);
        });
        const moving = [];
        const seen = new Set();
        roots.forEach((key) => {
            draggedPieceIds(session, key).forEach((id) => {
                if (seen.has(id)) return;
                seen.add(id);
                moving.push(id);
            });
        });
        const locked = seeds.length > 1 && seeds.some((key) => {
            const piece = session.pieces[key];
            return piece && !piece.editable;
        });
        return { roots, moving, locked, seeds };
    }

    function proposeGroupMove(session, rootKeys, dx, dy) {
        const roots = (rootKeys || []).filter((key) => session && session.pieces && session.pieces[key]);
        if (!roots.length) {
            return { ok: false, code: DROP_NOT_EDITABLE, reason: reasonMessage(DROP_NOT_EDITABLE), commands: [] };
        }
        const moving = new Set();
        roots.forEach((key) => draggedPieceIds(session, key).forEach((id) => moving.add(id)));
        const commands = [];
        let sharedDelta = null;
        for (let index = 0; index < roots.length; index += 1) {
            const key = roots[index];
            const origin = pieceWorldOrigin(session, key);
            const decision = validatePieceDrop(session, key, origin.x + num(dx), origin.y + num(dy), moving);
            if (!decision.ok) {
                return { ok: false, code: decision.code, reason: reasonMessage(decision.code), commands: [] };
            }
            if (
                sharedDelta
                && (
                    Math.abs(decision.delta_x_mm - sharedDelta.x) >= 1e-8
                    || Math.abs(decision.delta_y_mm - sharedDelta.y) >= 1e-8
                )
            ) {
                // Independent quanta would change the gap between members.
                return { ok: false, code: "draft_quantum", reason: reasonMessage("draft_quantum"), commands: [] };
            }
            sharedDelta = { x: decision.delta_x_mm, y: decision.delta_y_mm };
            const piece = session.pieces[key];
            const localShiftX = decision.local_x_mm - num(piece.local_x_mm);
            const localShiftY = decision.local_y_mm - num(piece.local_y_mm);
            const members = draggedPieceIds(session, key);
            for (let memberIndex = 0; memberIndex < members.length; memberIndex += 1) {
                const memberKey = members[memberIndex];
                if (memberKey === key) continue;
                const member = session.pieces[memberKey];
                if (
                    !member
                    || !shiftMatchesQuantum(member.local_x_mm, localShiftX)
                    || !shiftMatchesQuantum(member.local_y_mm, localShiftY)
                ) {
                    return { ok: false, code: "draft_quantum", reason: reasonMessage("draft_quantum"), commands: [] };
                }
            }
            const trial = pieceAtProposedPose(
                piece,
                session.boards,
                piece.sheet_no,
                decision.sheet_no,
                decision.delta_x_mm,
                decision.delta_y_mm,
                decision.local_x_mm,
                decision.local_y_mm
            );
            const hosting = (piece.glass_host_key && moving.has(piece.glass_host_key))
                ? { detach_host: false, attach_host_key: null, attach_host_piece_id: null }
                : resolveHostRelationship(session, piece, trial);
            commands.push({
                piece_key: key,
                target_sheet_no: decision.sheet_no,
                local_x_mm: decision.local_x_mm,
                local_y_mm: decision.local_y_mm,
                delta_x_mm: decision.delta_x_mm,
                delta_y_mm: decision.delta_y_mm,
                detach_host: hosting.detach_host,
                attach_host_key: hosting.attach_host_key,
                attach_host_piece_id: hosting.attach_host_piece_id,
            });
        }
        const moved = commands.some((command) => (
            Math.abs(command.delta_x_mm) >= 1e-8 || Math.abs(command.delta_y_mm) >= 1e-8
        ));
        if (!moved) return { ok: true, commands: [], dx: num(dx), dy: num(dy) };
        return { ok: true, commands, dx: num(dx), dy: num(dy) };
    }

    function boardsOverlap(a, b, gapMm) {
        const pad = Math.max(0, num(gapMm));
        const titleA = num(a.title_band_mm) || 36;
        const titleB = num(b.title_band_mm) || 36;
        const ra = {
            x: num(a.origin_x_mm) - pad,
            y: num(a.origin_y_mm) - titleA - pad,
            w: num(a.width_mm) + pad * 2,
            h: num(a.height_mm) + titleA + pad * 2,
        };
        const rb = {
            x: num(b.origin_x_mm) - pad,
            y: num(b.origin_y_mm) - titleB - pad,
            w: num(b.width_mm) + pad * 2,
            h: num(b.height_mm) + titleB + pad * 2,
        };
        return rectIntersects(ra, rb);
    }

    function validateBoardPlacement(boards, sheetNo, originX, originY) {
        const moving = { ...(boards[String(sheetNo)] || {}), origin_x_mm: originX, origin_y_mm: originY };
        for (const [otherNo, other] of Object.entries(boards || {})) {
            if (String(otherNo) === String(sheetNo)) continue;
            if (boardsOverlap(moving, other, 8)) {
                return { ok: false, code: DROP_BOARD_OVERLAP };
            }
        }
        return { ok: true, code: DROP_OK };
    }

    function proposeBoardDrop(session, sheetNo, originX, originY) {
        const check = validateBoardPlacement(session.boards, sheetNo, originX, originY);
        if (!check.ok) {
            return { ok: false, reason: reasonMessage(check.code), code: check.code };
        }
        return {
            ok: true,
            origin_x_mm: num(originX),
            origin_y_mm: num(originY),
        };
    }

    function insideUsable(localFootprint, board) {
        const usable = {
            x: 0,
            y: 0,
            w: num(board.usable_width_mm) || num(board.width_mm),
            h: num(board.usable_length_mm) || num(board.height_mm),
        };
        return isContained(localFootprint.bounds, usable);
    }

    function intersectsUsable(localFootprint, board) {
        const usable = {
            x: 0,
            y: 0,
            w: num(board.usable_width_mm) || num(board.width_mm),
            h: num(board.usable_length_mm) || num(board.height_mm),
        };
        return rectIntersects(localFootprint.bounds, usable);
    }

    function resolveDropSheet(footprintWorld, boards) {
        const inside = [];
        const partial = [];
        Object.entries(boards || {}).forEach(([sheetNo, board]) => {
            const ox = num(board.origin_x_mm) + num(board.trim_x_mm);
            const oy = num(board.origin_y_mm) + num(board.trim_y_mm);
            const local = {
                kind: footprintWorld.kind,
                points: footprintWorld.points
                    ? footprintWorld.points.map((point) => [point[0] - ox, point[1] - oy])
                    : null,
                bounds: {
                    x: footprintWorld.bounds.x - ox,
                    y: footprintWorld.bounds.y - oy,
                    w: footprintWorld.bounds.w,
                    h: footprintWorld.bounds.h,
                },
            };
            if (insideUsable(local, board)) inside.push(sheetNo);
            else if (intersectsUsable(local, board)) partial.push(sheetNo);
        });
        if (partial.length) return { ok: false, code: DROP_PARTIAL_BOARD };
        if (inside.length > 1) return { ok: false, code: DROP_AMBIGUOUS_BOARD };
        if (inside.length === 1) {
            const sheetNo = inside[0];
            const board = boards[sheetNo];
            const ox = num(board.origin_x_mm) + num(board.trim_x_mm);
            const oy = num(board.origin_y_mm) + num(board.trim_y_mm);
            return {
                ok: true,
                code: DROP_OK,
                sheet_no: Number(sheetNo),
                local_x_mm: footprintWorld.bounds.x - ox,
                local_y_mm: footprintWorld.bounds.y - oy,
            };
        }
        return {
            ok: true,
            code: DROP_OK,
            sheet_no: null,
            local_x_mm: footprintWorld.bounds.x,
            local_y_mm: footprintWorld.bounds.y,
        };
    }

    function segmentsIntersect(a1, a2, b1, b2) {
        function cross(o, a, b) {
            return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
        }
        const d1 = cross(a1, a2, b1);
        const d2 = cross(a1, a2, b2);
        const d3 = cross(b1, b2, a1);
        const d4 = cross(b1, b2, a2);
        return (
            ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0))
            && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
        );
    }

    function pointInPolygon(point, polygon) {
        let inside = false;
        for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
            const xi = num(polygon[i][0]);
            const yi = num(polygon[i][1]);
            const xj = num(polygon[j][0]);
            const yj = num(polygon[j][1]);
            const intersect = ((yi > point[1]) !== (yj > point[1]))
                && (point[0] < ((xj - xi) * (point[1] - yi)) / ((yj - yi) || 1e-12) + xi);
            if (intersect) inside = !inside;
        }
        return inside;
    }

    function polygonsOverlap(a, b) {
        if (!Array.isArray(a) || !Array.isArray(b) || a.length < 3 || b.length < 3) return false;
        for (let i = 0; i < a.length; i += 1) {
            const a1 = a[i];
            const a2 = a[(i + 1) % a.length];
            for (let j = 0; j < b.length; j += 1) {
                if (segmentsIntersect(a1, a2, b[j], b[(j + 1) % b.length])) return true;
            }
        }
        return pointInPolygon(a[0], b) || pointInPolygon(b[0], a);
    }

    function polygonStrictlyContainsPolygon(container, nested) {
        // Mirror domain dxf_topology.polygon_strictly_contains_polygon for session drops.
        if (!Array.isArray(container) || !Array.isArray(nested) || container.length < 3 || nested.length < 3) {
            return false;
        }
        for (let i = 0; i < nested.length; i += 1) {
            if (!pointInPolygon(nested[i], container)) return false;
        }
        for (let i = 0; i < nested.length; i += 1) {
            const n1 = nested[i];
            const n2 = nested[(i + 1) % nested.length];
            for (let j = 0; j < container.length; j += 1) {
                if (segmentsIntersect(n1, n2, container[j], container[(j + 1) % container.length])) {
                    return false;
                }
            }
        }
        return polygonDistance(container, nested) > 1e-9;
    }

    function holeRing(piece) {
        const hole = piece && piece.glass_hole_local_mm;
        if (!Array.isArray(hole) || hole.length < 3) return null;
        return hole.map((point) => [num(point[0]), num(point[1])]);
    }

    function footprintPoints(fp) {
        if (fp && Array.isArray(fp.points) && fp.points.length >= 3) {
            return fp.points.map((point) => [num(point[0]), num(point[1])]);
        }
        if (!fp || !fp.bounds) return null;
        const b = fp.bounds;
        return [
            [num(b.x), num(b.y)],
            [num(b.x) + num(b.w), num(b.y)],
            [num(b.x) + num(b.w), num(b.y) + num(b.h)],
            [num(b.x), num(b.y) + num(b.h)],
        ];
    }

    function nestedInHole(guestFp, hostPiece) {
        const hole = holeRing(hostPiece);
        const guest = footprintPoints(guestFp);
        if (!hole || !guest) return false;
        return polygonStrictlyContainsPolygon(hole, guest);
    }

    function holeKerfConflict(guestFp, hostPiece, kerfMm) {
        const hole = holeRing(hostPiece);
        const guest = footprintPoints(guestFp);
        const gap = Math.max(0, num(kerfMm));
        if (!hole || !guest || gap <= 0) return null;
        if (polygonDistance(hole, guest) + SYSTEM_PLAN_KERF_TOLERANCE_MM < gap) return DROP_KERF;
        return null;
    }

    function materialPairConflict(pieceA, fpA, pieceB, fpB, kerfMm) {
        // Material is outer minus holes. A guest wholly inside the other's opening
        // does not collide with host stock; kerf is measured to the hole wall.
        if (nestedInHole(fpA, pieceB)) return holeKerfConflict(fpA, pieceB, kerfMm);
        if (nestedInHole(fpB, pieceA)) return holeKerfConflict(fpB, pieceA, kerfMm);
        return pairConflict(fpA, fpB, kerfMm);
    }

    function trustedHostKey(piece) {
        return piece && piece.source_glass_host_key
            ? String(piece.source_glass_host_key)
            : null;
    }

    function pointSegmentDistance(point, a, b) {
        const dx = num(b[0]) - num(a[0]);
        const dy = num(b[1]) - num(a[1]);
        const denom = (dx * dx) + (dy * dy);
        if (denom <= 1e-18) {
            return Math.hypot(num(point[0]) - num(a[0]), num(point[1]) - num(a[1]));
        }
        let t = (
            ((num(point[0]) - num(a[0])) * dx) + ((num(point[1]) - num(a[1])) * dy)
        ) / denom;
        t = Math.max(0, Math.min(1, t));
        return Math.hypot(
            num(point[0]) - (num(a[0]) + (t * dx)),
            num(point[1]) - (num(a[1]) + (t * dy))
        );
    }

    function segmentDistance(a1, a2, b1, b2) {
        if (segmentsIntersect(a1, a2, b1, b2)) return 0;
        return Math.min(
            pointSegmentDistance(a1, b1, b2),
            pointSegmentDistance(a2, b1, b2),
            pointSegmentDistance(b1, a1, a2),
            pointSegmentDistance(b2, a1, a2)
        );
    }

    function polygonDistance(a, b) {
        if (!Array.isArray(a) || !Array.isArray(b) || a.length < 2 || b.length < 2) {
            return Number.POSITIVE_INFINITY;
        }
        let min = Number.POSITIVE_INFINITY;
        for (let i = 0; i < a.length; i += 1) {
            const a1 = a[i];
            const a2 = a[(i + 1) % a.length];
            for (let j = 0; j < b.length; j += 1) {
                const distance = segmentDistance(a1, a2, b[j], b[(j + 1) % b.length]);
                if (distance < min) min = distance;
            }
        }
        return min;
    }

    function pairConflict(a, b, kerfMm) {
        // Material overlap via polygons; AABB only early-accepts far pairs for kerf.
        const gap = Math.max(0, num(kerfMm));
        if (a.kind === "polygon" && b.kind === "polygon" && a.points && b.points) {
            if (polygonsOverlap(a.points, b.points)) return DROP_OVERLAP;
            if (rectsHaveClearance(a.bounds, b.bounds, gap, SYSTEM_PLAN_KERF_TOLERANCE_MM)) return null;
            if (polygonDistance(a.points, b.points) + SYSTEM_PLAN_KERF_TOLERANCE_MM < gap) return DROP_KERF;
            return null;
        }
        if (rectIntersects(a.bounds, b.bounds)) return DROP_OVERLAP;
        if (!rectsHaveClearance(a.bounds, b.bounds, gap, SYSTEM_PLAN_KERF_TOLERANCE_MM)) return DROP_KERF;
        return null;
    }

    function round4(value) {
        // Same Python round(value, 4) quantum as SessionDocument.layoutDocument.
        const number = Number(value);
        if (!Number.isFinite(number) || number === 0) return 0;
        const buf = new ArrayBuffer(8);
        const view = new DataView(buf);
        view.setFloat64(0, Math.abs(number));
        const bits = view.getBigUint64(0);
        const expBits = Number((bits >> 52n) & 0x7ffn);
        const frac = bits & ((1n << 52n) - 1n);
        let mantissa;
        let exp;
        if (expBits === 0) {
            mantissa = frac;
            exp = -1022 - 52;
        } else if (expBits === 0x7ff) {
            return 0;
        } else {
            mantissa = frac | (1n << 52n);
            exp = expBits - 1023 - 52;
        }
        let scaled = mantissa * 625n;
        const shift = exp + 4;
        if (shift >= 0) {
            scaled <<= BigInt(shift);
        } else {
            const rshift = BigInt(-shift);
            const half = 1n << (rshift - 1n);
            const remainder = scaled & ((1n << rshift) - 1n);
            scaled >>= rshift;
            if (remainder > half || (remainder === half && (scaled & 1n) === 1n)) scaled += 1n;
        }
        const quantized = Number(scaled) / 10000;
        return number < 0 ? -quantized : quantized;
    }

    function shiftMatchesQuantum(local, shift) {
        const next = num(local) + num(shift);
        return Math.abs((round4(next) - round4(local)) - num(shift)) < 1e-8;
    }

    function shiftWorld(footprint, dx, dy) {
        return {
            kind: footprint.kind,
            points: footprint.points
                ? footprint.points.map((point) => [point[0] + dx, point[1] + dy])
                : null,
            bounds: {
                x: footprint.bounds.x + dx,
                y: footprint.bounds.y + dy,
                w: footprint.bounds.w,
                h: footprint.bounds.h,
            },
        };
    }

    function poseMatchingDraft(piece, boards, worldX, worldY) {
        // The draft stores four decimal places. The checked pose moves by that
        // quantum only and keeps the smaller residue, so neighbours that share
        // the translation keep the gap between them.
        const current = worldFootprint(piece, boards);
        const dx = num(worldX) - current.bounds.x;
        const dy = num(worldY) - current.bounds.y;
        const proposed = shiftWorld(current, dx, dy);
        const target = resolveDropSheet(proposed, boards);
        if (!target.ok) return { ok: false, code: target.code, delta_x_mm: dx, delta_y_mm: dy };
        const storedX = round4(target.local_x_mm);
        const storedY = round4(target.local_y_mm);
        const sourceX = num(piece.local_x_mm);
        const sourceY = num(piece.local_y_mm);
        const shiftX = storedX - round4(sourceX);
        const shiftY = storedY - round4(sourceY);
        const nextX = sourceX + shiftX;
        const nextY = sourceY + shiftY;
        if (Math.abs(round4(nextX) - storedX) > 1e-9 || Math.abs(round4(nextY) - storedY) > 1e-9) {
            return { ok: false, code: "draft_quantum", delta_x_mm: shiftX, delta_y_mm: shiftY };
        }
        const fromOrigin = sheetOriginMm(boards, piece.sheet_no);
        const toOrigin = sheetOriginMm(boards, target.sheet_no);
        return {
            ok: true,
            code: DROP_OK,
            sheet_no: target.sheet_no,
            local_x_mm: nextX,
            local_y_mm: nextY,
            delta_x_mm: shiftX + toOrigin.x - fromOrigin.x,
            delta_y_mm: shiftY + toOrigin.y - fromOrigin.y,
        };
    }

    function validatePieceDrop(session, pieceKeyOrInstance, worldX, worldY, ignoreKeys) {
        const pieceKey = resolvePieceKey(session, pieceKeyOrInstance);
        const piece = pieceKey && session.pieces[pieceKey];
        if (!piece || !piece.editable || piece.distribution === "excluded") {
            return { ok: false, code: DROP_NOT_EDITABLE };
        }
        const pose = poseMatchingDraft(piece, session.boards, worldX, worldY);
        if (!pose.ok) return pose;
        const dx = pose.delta_x_mm;
        const dy = pose.delta_y_mm;

        const moved = pieceAtProposedPose(
            piece,
            session.boards,
            piece.sheet_no,
            pose.sheet_no,
            dx,
            dy,
            pose.local_x_mm,
            pose.local_y_mm
        );
        const movedLocal = footprint(moved);
        const movingKeys = ignoreKeys && typeof ignoreKeys.has === "function"
            ? ignoreKeys
            : new Set(draggedPieceIds(session, pieceKey));
        if (pose.sheet_no != null) {
            for (const [otherKey, other] of Object.entries(session.pieces)) {
                if (movingKeys.has(otherKey)) continue;
                if (other.distribution === "excluded") continue;
                if (Number(other.sheet_no) !== Number(pose.sheet_no)) continue;
                // Host/guest relationship alone never skips material checks.
                const conflict = materialPairConflict(
                    moved,
                    movedLocal,
                    other,
                    footprint(other),
                    session.kerf_mm || 0
                );
                if (conflict) return { ok: false, code: conflict, delta_x_mm: dx, delta_y_mm: dy };
            }
        }
        return {
            ok: true,
            code: DROP_OK,
            sheet_no: pose.sheet_no,
            local_x_mm: pose.local_x_mm,
            local_y_mm: pose.local_y_mm,
            delta_x_mm: dx,
            delta_y_mm: dy,
        };
    }

    function resolveHostRelationship(session, piece, trial) {
        const activeKey = piece.glass_host_key ? String(piece.glass_host_key) : null;
        const sourceKey = trustedHostKey(piece);
        const result = {
            detach_host: false,
            attach_host_key: null,
            attach_host_piece_id: null,
        };
        if (activeKey && session.pieces[activeKey]) {
            const host = session.pieces[activeKey];
            if (
                Number(trial.sheet_no) !== Number(host.sheet_no)
                || !guestRemainsInHost(trial, host)
            ) {
                result.detach_host = true;
            }
            return result;
        }
        // Re-attach only to the source-declared host; never invent a forged host.
        if (sourceKey && session.pieces[sourceKey]) {
            const host = session.pieces[sourceKey];
            if (
                Number(trial.sheet_no) === Number(host.sheet_no)
                && guestRemainsInHost(trial, host)
                && !holeKerfConflict(footprint(trial), host, session.kerf_mm || 0)
            ) {
                result.attach_host_key = sourceKey;
                result.attach_host_piece_id = host.piece_id == null ? null : Number(host.piece_id);
            }
        }
        return result;
    }

    function proposePieceDrop(session, pieceKeyOrInstance, worldX, worldY) {
        const pieceKey = resolvePieceKey(session, pieceKeyOrInstance);
        const decision = validatePieceDrop(session, pieceKey, worldX, worldY);
        if (!decision.ok) {
            return {
                ok: false,
                reason: reasonMessage(decision.code),
                code: decision.code,
            };
        }
        const piece = session.pieces[pieceKey];
        const trial = pieceAtProposedPose(
            piece,
            session.boards,
            piece.sheet_no,
            decision.sheet_no,
            decision.delta_x_mm,
            decision.delta_y_mm,
            decision.local_x_mm,
            decision.local_y_mm
        );
        const hosting = resolveHostRelationship(session, piece, trial);
        return {
            ok: true,
            target_sheet_no: decision.sheet_no,
            local_x_mm: decision.local_x_mm,
            local_y_mm: decision.local_y_mm,
            delta_x_mm: decision.delta_x_mm,
            delta_y_mm: decision.delta_y_mm,
            detach_host: hosting.detach_host,
            attach_host_key: hosting.attach_host_key,
            attach_host_piece_id: hosting.attach_host_piece_id,
            piece_key: pieceKey,
        };
    }

    function guestRemainsInHost(guest, host) {
        const guestFp = footprint(guest);
        if (nestedInHole(guestFp, host)) return true;
        const hole = holeRing(host);
        if (hole) {
            // Fallback AABB only when guest has no outline points.
            if (!footprintPoints(guestFp)) {
                const xs = hole.map((point) => point[0]);
                const ys = hole.map((point) => point[1]);
                return isContained(guestFp.bounds, {
                    x: Math.min(...xs),
                    y: Math.min(...ys),
                    w: Math.max(...xs) - Math.min(...xs),
                    h: Math.max(...ys) - Math.min(...ys),
                });
            }
            return false;
        }
        return Number(guest.sheet_no) === Number(host.sheet_no);
    }

    function boardExists(boards, sheetNo) {
        if (sheetNo == null || sheetNo === "") return true;
        return Boolean(boards && boards[String(sheetNo)]);
    }

    // Move-path origin read: absent optional offsets stay 0; present non-finite values fail closed.
    // Does not change sheetOriginMm() used by preview/hit-test paths.
    function optionalBoardOffsetMm(value) {
        if (value == null || value === "") return 0;
        const n = Number(value);
        return Number.isFinite(n) ? n : null;
    }

    function usableSheetOriginMm(boards, sheetNo) {
        if (sheetNo == null || sheetNo === "") return { x: 0, y: 0 };
        if (!boardExists(boards, sheetNo)) return null;
        const board = boards[String(sheetNo)];
        const originX = optionalBoardOffsetMm(board.origin_x_mm);
        const originY = optionalBoardOffsetMm(board.origin_y_mm);
        const trimX = optionalBoardOffsetMm(board.trim_x_mm);
        const trimY = optionalBoardOffsetMm(board.trim_y_mm);
        if (originX == null || originY == null || trimX == null || trimY == null) return null;
        return { x: originX + trimX, y: originY + trimY };
    }

    function worldDeltaForApply(piece, boards, previousSheet, targetSheet, command) {
        // Prefer explicit world deltas from propose* paths. Fallback must also be
        // world-space: outside locals are world mm, on-board locals are sheet mm.
        if (!boardExists(boards, previousSheet) || !boardExists(boards, targetSheet)) {
            return null;
        }
        const fromOrigin = usableSheetOriginMm(boards, previousSheet);
        const toOrigin = usableSheetOriginMm(boards, targetSheet);
        if (!fromOrigin || !toOrigin) return null;

        const hasDx = command.delta_x_mm != null;
        const hasDy = command.delta_y_mm != null;
        if (hasDx !== hasDy) return null;
        if (hasDx && hasDy) {
            const dx = Number(command.delta_x_mm);
            const dy = Number(command.delta_y_mm);
            if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
            return { dx, dy };
        }

        if (command.local_x_mm == null || command.local_y_mm == null) return null;
        if (piece.local_x_mm == null || piece.local_y_mm == null) return null;
        const sourceLocalX = Number(piece.local_x_mm);
        const sourceLocalY = Number(piece.local_y_mm);
        const targetLocalX = Number(command.local_x_mm);
        const targetLocalY = Number(command.local_y_mm);
        if (![sourceLocalX, sourceLocalY, targetLocalX, targetLocalY].every(Number.isFinite)) {
            return null;
        }
        // world_source = local_source + origin_source
        // world_target = local_target + origin_target
        // dx/dy = world_target - world_source
        const worldDx = (targetLocalX + toOrigin.x) - (sourceLocalX + fromOrigin.x);
        const worldDy = (targetLocalY + toOrigin.y) - (sourceLocalY + fromOrigin.y);
        if (!Number.isFinite(worldDx) || !Number.isFinite(worldDy)) return null;
        return { dx: worldDx, dy: worldDy };
    }

    function applyPieceMove(session, command) {
        if (!session || !command) return session;
        // Validate against the live session first: JSON clone collapses NaN/Infinity to null.
        const pieceKey = resolvePieceKey(session, command.piece_key || command.piece_instance_id);
        const sourcePiece = pieceKey && session.pieces[pieceKey];
        if (!sourcePiece) return session;
        const previousSheet = sourcePiece.sheet_no;
        const targetSheet = command.target_sheet_no !== undefined
            ? command.target_sheet_no
            : command.sheet_no;
        if (command.local_x_mm == null || command.local_y_mm == null) return session;
        const targetLocalX = Number(command.local_x_mm);
        const targetLocalY = Number(command.local_y_mm);
        if (!Number.isFinite(targetLocalX) || !Number.isFinite(targetLocalY)) return session;
        const delta = worldDeltaForApply(
            sourcePiece,
            session.boards,
            previousSheet,
            targetSheet,
            command
        );
        if (!delta) return session;
        const sourceGuests = Object.values(session.pieces || {}).filter((guest) => (
            guest.glass_host_key === pieceKey && guest.distribution !== "excluded"
        ));
        for (let i = 0; i < sourceGuests.length; i += 1) {
            if (!usableSheetOriginMm(session.boards, sourceGuests[i].sheet_no)) return session;
        }

        const next = JSON.parse(JSON.stringify(session));
        const piece = next.pieces[pieceKey];
        const dx = delta.dx;
        const dy = delta.dy;
        // World delta must be reframed when the usable-sheet origin changes
        // (board ↔ board or board ↔ outside). Same-sheet reduces to a plain translate.
        reframePieceGeometry(piece, next.boards, previousSheet, targetSheet, dx, dy);
        piece.sheet_no = targetSheet;
        piece.local_x_mm = targetLocalX;
        piece.local_y_mm = targetLocalY;

        Object.values(next.pieces).forEach((guest) => {
            if (guest.glass_host_key !== pieceKey) return;
            if (guest.distribution === "excluded") return;
            const guestFrom = guest.sheet_no;
            reframePieceGeometry(guest, next.boards, guestFrom, targetSheet, dx, dy);
            guest.sheet_no = targetSheet;
            const guestFp = footprint(guest);
            guest.local_x_mm = guestFp.bounds.x;
            guest.local_y_mm = guestFp.bounds.y;
        });

        if (command.attach_host_key && next.pieces[command.attach_host_key]) {
            const host = next.pieces[command.attach_host_key];
            const trusted = trustedHostKey(piece);
            if (trusted && trusted === String(command.attach_host_key)) {
                piece.glass_host_key = String(command.attach_host_key);
                piece.glass_host_piece_id = command.attach_host_piece_id == null
                    ? (host.piece_id == null ? null : Number(host.piece_id))
                    : Number(command.attach_host_piece_id);
            }
        } else if (command.detach_host || (piece.glass_host_key && next.pieces[piece.glass_host_key])) {
            const host = piece.glass_host_key ? next.pieces[piece.glass_host_key] : null;
            if (
                command.detach_host
                || !host
                || Number(piece.sheet_no) !== Number(host.sheet_no)
                || !guestRemainsInHost(piece, host)
            ) {
                // Clear live hosting only; source_glass_host_* stays for safe re-entry.
                piece.glass_host_key = null;
                piece.glass_host_piece_id = null;
            }
        }

        function mark(sheetNo) {
            if (sheetNo == null || sheetNo === "") return;
            const key = String(sheetNo);
            if (!next.stale_cut_path_sheets.includes(key)) next.stale_cut_path_sheets.push(key);
            if (!next.stale_unbound_text_sheets.includes(key)) next.stale_unbound_text_sheets.push(key);
        }
        mark(previousSheet);
        mark(targetSheet);
        return next;
    }

    function applyBoardMove(session, commandOrSheetNo, originX, originY) {
        const next = JSON.parse(JSON.stringify(session));
        const isObject = commandOrSheetNo && typeof commandOrSheetNo === "object";
        const sheetNo = isObject ? commandOrSheetNo.sheet_no : commandOrSheetNo;
        const board = next.boards[String(sheetNo)];
        if (!board) return session;
        board.origin_x_mm = num(isObject ? commandOrSheetNo.origin_x_mm : originX);
        board.origin_y_mm = num(isObject ? commandOrSheetNo.origin_y_mm : originY);
        board.user_moved = true;
        return next;
    }

    window.AlmdinaBoardEditor = window.AlmdinaBoardEditor || {};
    window.AlmdinaBoardEditor.MoveGeometry = Object.freeze({
        DROP_OK,
        DROP_PARTIAL_BOARD,
        DROP_AMBIGUOUS_BOARD,
        DROP_OVERLAP,
        DROP_KERF,
        DROP_BOARD_OVERLAP,
        DROP_NOT_EDITABLE,
        SYSTEM_PLAN_KERF_TOLERANCE_MM,
        reasonMessage,
        round4,
        footprint,
        worldFootprint,
        sheetOriginMm,
        pointsToWorld,
        pointsFromWorld,
        pivotInWorld,
        reframePoints,
        reframePieceGeometry,
        pieceWorldOrigin,
        draggedPieceIds,
        groupMovePlan,
        validatePieceDrop,
        validateBoardPlacement,
        proposePieceDrop,
        proposeGroupMove,
        proposeBoardDrop,
        applyPieceMove,
        applyBoardMove,
        boardsOverlap,
        pairConflict,
        materialPairConflict,
        guestRemainsInHost,
        polygonDistance,
        polygonStrictlyContainsPolygon,
        resolvePieceKey,
        pieceKeyFromInstance,
    });
})();
