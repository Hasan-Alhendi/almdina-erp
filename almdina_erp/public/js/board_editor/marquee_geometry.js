(() => {
    "use strict";

    const SELECTION_WINDOW = "window";
    const SELECTION_CROSSING = "crossing";

    function num(value) {
        const n = Number(value);
        return Number.isFinite(n) ? n : 0;
    }

    function normalizeRect(x1, y1, x2, y2) {
        const ax = num(x1);
        const ay = num(y1);
        const bx = num(x2);
        const by = num(y2);
        const x = Math.min(ax, bx);
        const y = Math.min(ay, by);
        return {
            x,
            y,
            w: Math.abs(bx - ax),
            h: Math.abs(by - ay),
        };
    }

    function selectionModeFromDrag(startX, currentX, previousMode) {
        const start = num(startX);
        const current = num(currentX);
        if (current > start) return SELECTION_WINDOW;
        if (current < start) return SELECTION_CROSSING;
        if (previousMode === SELECTION_CROSSING || previousMode === SELECTION_WINDOW) {
            return previousMode;
        }
        return SELECTION_WINDOW;
    }

    function rectIntersects(a, b) {
        if (!a || !b) return false;
        return !(
            num(b.x) >= num(a.x) + num(a.w)
            || num(b.x) + num(b.w) <= num(a.x)
            || num(b.y) >= num(a.y) + num(a.h)
            || num(b.y) + num(b.h) <= num(a.y)
        );
    }

    function rectContainsRect(outer, inner) {
        if (!outer || !inner) return false;
        return (
            num(inner.x) >= num(outer.x) - 1e-9
            && num(inner.y) >= num(outer.y) - 1e-9
            && num(inner.x) + num(inner.w) <= num(outer.x) + num(outer.w) + 1e-9
            && num(inner.y) + num(inner.h) <= num(outer.y) + num(outer.h) + 1e-9
        );
    }

    function pointInRect(point, rect) {
        if (!point || !rect) return false;
        const x = num(point[0]);
        const y = num(point[1]);
        return (
            x >= num(rect.x) - 1e-9
            && y >= num(rect.y) - 1e-9
            && x <= num(rect.x) + num(rect.w) + 1e-9
            && y <= num(rect.y) + num(rect.h) + 1e-9
        );
    }

    function pointInPolygon(point, polygon) {
        if (!Array.isArray(polygon) || polygon.length < 3) return false;
        let inside = false;
        for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
            const xi = num(polygon[i][0]);
            const yi = num(polygon[i][1]);
            const xj = num(polygon[j][0]);
            const yj = num(polygon[j][1]);
            const intersect = ((yi > num(point[1])) !== (yj > num(point[1])))
                && (num(point[0]) < (((xj - xi) * (num(point[1]) - yi)) / ((yj - yi) || 1e-12)) + xi);
            if (intersect) inside = !inside;
        }
        return inside;
    }

    function orientation(a, b, c) {
        const value = ((num(b[1]) - num(a[1])) * (num(c[0]) - num(b[0])))
            - ((num(b[0]) - num(a[0])) * (num(c[1]) - num(b[1])));
        if (Math.abs(value) < 1e-12) return 0;
        return value > 0 ? 1 : 2;
    }

    function onSegment(a, b, c) {
        return (
            Math.min(num(a[0]), num(b[0])) - 1e-9 <= num(c[0])
            && num(c[0]) <= Math.max(num(a[0]), num(b[0])) + 1e-9
            && Math.min(num(a[1]), num(b[1])) - 1e-9 <= num(c[1])
            && num(c[1]) <= Math.max(num(a[1]), num(b[1])) + 1e-9
        );
    }

    function segmentsIntersect(a1, a2, b1, b2) {
        const o1 = orientation(a1, a2, b1);
        const o2 = orientation(a1, a2, b2);
        const o3 = orientation(b1, b2, a1);
        const o4 = orientation(b1, b2, a2);
        if (o1 !== o2 && o3 !== o4) return true;
        if (o1 === 0 && onSegment(a1, a2, b1)) return true;
        if (o2 === 0 && onSegment(a1, a2, b2)) return true;
        if (o3 === 0 && onSegment(b1, b2, a1)) return true;
        if (o4 === 0 && onSegment(b1, b2, a2)) return true;
        return false;
    }

    function rectPolygon(rect) {
        const x = num(rect.x);
        const y = num(rect.y);
        const w = num(rect.w);
        const h = num(rect.h);
        return [
            [x, y],
            [x + w, y],
            [x + w, y + h],
            [x, y + h],
        ];
    }

    function boundsFromPoints(points) {
        const xs = points.map((point) => num(point[0]));
        const ys = points.map((point) => num(point[1]));
        const minX = Math.min(...xs);
        const minY = Math.min(...ys);
        return {
            x: minX,
            y: minY,
            w: Math.max(...xs) - minX,
            h: Math.max(...ys) - minY,
        };
    }

    function footprintPoints(footprint) {
        if (!footprint) return null;
        if (Array.isArray(footprint.points) && footprint.points.length >= 3) {
            return footprint.points.map((point) => [num(point[0]), num(point[1])]);
        }
        if (!footprint.bounds) return null;
        return rectPolygon(footprint.bounds);
    }

    function polygonEdgesIntersectRect(points, rect) {
        const corners = rectPolygon(rect);
        for (let i = 0; i < points.length; i += 1) {
            const a1 = points[i];
            const a2 = points[(i + 1) % points.length];
            for (let j = 0; j < corners.length; j += 1) {
                if (segmentsIntersect(a1, a2, corners[j], corners[(j + 1) % corners.length])) {
                    return true;
                }
            }
        }
        return false;
    }

    function pointInAnyRing(point, rings) {
        if (!Array.isArray(rings) || !rings.length) return false;
        for (let i = 0; i < rings.length; i += 1) {
            if (pointInPolygon(point, rings[i])) return true;
        }
        return false;
    }

    function pointOnRingBoundary(point, ring) {
        if (!point || !Array.isArray(ring) || ring.length < 2) return false;
        for (let i = 0; i < ring.length; i += 1) {
            const a = ring[i];
            const b = ring[(i + 1) % ring.length];
            if (orientation(a, b, point) === 0 && onSegment(a, b, point)) return true;
        }
        return false;
    }

    function pointInHoleInterior(point, rings) {
        if (!Array.isArray(rings) || !rings.length) return false;
        for (let i = 0; i < rings.length; i += 1) {
            if (pointOnRingBoundary(point, rings[i])) return false;
            if (pointInPolygon(point, rings[i])) return true;
        }
        return false;
    }

    function polygonIntersectsRect(points, rect) {
        if (!Array.isArray(points) || points.length < 3 || !rect) return false;
        if (!(num(rect.w) > 0) && !(num(rect.h) > 0)) {
            // Degenerate zero-area "rect" (click): treat as a point probe.
            return pointInPolygon([num(rect.x), num(rect.y)], points);
        }
        const bounds = boundsFromPoints(points);
        if (!rectIntersects(bounds, rect)) return false;

        for (let i = 0; i < points.length; i += 1) {
            if (pointInRect(points[i], rect)) return true;
        }

        const corners = rectPolygon(rect);
        for (let i = 0; i < corners.length; i += 1) {
            if (pointInPolygon(corners[i], points)) return true;
        }

        return polygonEdgesIntersectRect(points, rect);
    }

    function polygonContainedInRect(points, rect) {
        if (!Array.isArray(points) || points.length < 3 || !rect) return false;
        if (!(num(rect.w) > 0) || !(num(rect.h) > 0)) return false;
        const bounds = boundsFromPoints(points);
        if (!rectContainsRect(rect, bounds)) return false;
        for (let i = 0; i < points.length; i += 1) {
            if (!pointInRect(points[i], rect)) return false;
        }
        return true;
    }

    function bodyIntersectsRect(points, holes, rect) {
        if (!polygonIntersectsRect(points, rect)) return false;
        const rings = Array.isArray(holes) ? holes.filter((ring) => Array.isArray(ring) && ring.length >= 3) : [];
        if (!rings.length) return true;

        for (let i = 0; i < points.length; i += 1) {
            if (pointInRect(points[i], rect)) return true;
        }
        if (polygonEdgesIntersectRect(points, rect)) return true;

        for (let i = 0; i < rings.length; i += 1) {
            const hole = rings[i];
            for (let j = 0; j < hole.length; j += 1) {
                if (pointInRect(hole[j], rect)) return true;
            }
            if (polygonEdgesIntersectRect(hole, rect)) return true;
        }

        const corners = rectPolygon(rect);
        for (let i = 0; i < corners.length; i += 1) {
            if (pointInPolygon(corners[i], points) && !pointInHoleInterior(corners[i], rings)) {
                return true;
            }
        }

        const probe = [num(rect.x) + (num(rect.w) * 0.5), num(rect.y) + (num(rect.h) * 0.5)];
        if (pointInRect(probe, rect) && pointInPolygon(probe, points) && !pointInHoleInterior(probe, rings)) {
            return true;
        }
        return false;
    }

    function localHoleRings(piece) {
        if (!piece) return [];
        if (Array.isArray(piece.opening_rings_mm) && piece.opening_rings_mm.length) {
            return piece.opening_rings_mm
                .filter((ring) => Array.isArray(ring) && ring.length >= 3)
                .map((ring) => ring.map((point) => [num(point[0]), num(point[1])]));
        }
        if (Array.isArray(piece.glass_hole_local_mm) && piece.glass_hole_local_mm.length >= 3) {
            return [piece.glass_hole_local_mm.map((point) => [num(point[0]), num(point[1])])];
        }
        return [];
    }

    function worldHoleRings(piece, boards) {
        const local = localHoleRings(piece);
        if (!local.length) return [];
        const MoveGeometry = window.AlmdinaBoardEditor && window.AlmdinaBoardEditor.MoveGeometry;
        if (MoveGeometry && typeof MoveGeometry.pointsToWorld === "function") {
            return local.map((ring) => MoveGeometry.pointsToWorld(ring, piece && piece.sheet_no, boards));
        }
        return local;
    }

    function footprintIntersectsRect(footprint, rect, holes) {
        const points = footprintPoints(footprint);
        if (!points) return false;
        return bodyIntersectsRect(points, holes, rect);
    }

    function footprintContainedInRect(footprint, rect) {
        const points = footprintPoints(footprint);
        if (!points) return false;
        return polygonContainedInRect(points, rect);
    }

    function isSelectablePiece(piece) {
        // Outside-board pieces keep sheet_no null/"" and remain marquee-selectable.
        // Only excluded/removed distribution rows are skipped.
        if (!piece) return false;
        if (piece.distribution === "excluded") return false;
        return true;
    }

    function pieceHitsRect(piece, boards, rect, mode, MoveGeometry) {
        const world = MoveGeometry.worldFootprint(piece, boards);
        if (mode === SELECTION_WINDOW) {
            if (world && world.bounds && !rectContainsRect(rect, world.bounds)) return false;
            return footprintContainedInRect(world, rect);
        }
        if (world && world.bounds && !rectIntersects(world.bounds, rect)) return false;
        return footprintIntersectsRect(world, rect, worldHoleRings(piece, boards));
    }

    function hitTestPieceKeys(session, rect, mode) {
        const MoveGeometry = window.AlmdinaBoardEditor && window.AlmdinaBoardEditor.MoveGeometry;
        if (!session || !session.pieces || !MoveGeometry || typeof MoveGeometry.worldFootprint !== "function") {
            return [];
        }
        if (!rect || (!(num(rect.w) > 0) && !(num(rect.h) > 0))) {
            return [];
        }
        const resolvedMode = mode === SELECTION_WINDOW ? SELECTION_WINDOW : SELECTION_CROSSING;
        const keys = [];
        const seen = new Set();
        Object.keys(session.pieces).forEach((key) => {
            const piece = session.pieces[key];
            if (!isSelectablePiece(piece)) return;
            if (!pieceHitsRect(piece, session.boards, rect, resolvedMode, MoveGeometry)) return;
            if (seen.has(key)) return;
            seen.add(key);
            keys.push(key);
        });
        return keys;
    }

    function mergePieceKeys(existingKeys, nextKeys, mode) {
        const incoming = [];
        const seenIncoming = new Set();
        (Array.isArray(nextKeys) ? nextKeys : []).forEach((key) => {
            const value = String(key || "").trim();
            if (!value || seenIncoming.has(value)) return;
            seenIncoming.add(value);
            incoming.push(value);
        });
        if (mode !== "add") return incoming;
        const merged = [];
        const seen = new Set();
        (Array.isArray(existingKeys) ? existingKeys : []).forEach((key) => {
            const value = String(key || "").trim();
            if (!value || seen.has(value)) return;
            seen.add(value);
            merged.push(value);
        });
        incoming.forEach((key) => {
            if (seen.has(key)) return;
            seen.add(key);
            merged.push(key);
        });
        return merged;
    }

    window.AlmdinaBoardEditor = window.AlmdinaBoardEditor || {};
    window.AlmdinaBoardEditor.MarqueeGeometry = Object.freeze({
        SELECTION_WINDOW,
        SELECTION_CROSSING,
        normalizeRect,
        selectionModeFromDrag,
        rectIntersects,
        rectContainsRect,
        pointInRect,
        pointInPolygon,
        polygonIntersectsRect,
        polygonContainedInRect,
        footprintIntersectsRect,
        footprintContainedInRect,
        hitTestPieceKeys,
        mergePieceKeys,
        isSelectablePiece,
        rectPolygon,
        worldHoleRings,
    });
})();
