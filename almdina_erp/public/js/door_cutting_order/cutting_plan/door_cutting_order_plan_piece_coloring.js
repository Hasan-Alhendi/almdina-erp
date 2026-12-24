(() => {
    "use strict";

    if (window.AlmdinaPlanPieceColoring) return;

    // Presentation-only measurement colors. Nothing here is written back to a plan.
    // Base order is the approved pastel set, rearranged once so neighbouring
    // assignments start farther apart. Dark shades keep the same index.
    const LIGHT_PALETTE = Object.freeze([
        "#ACC9DE", "#E5B6A1", "#D7DDA6", "#D6C3E5",
        "#B9C9A9", "#9CBFB3", "#D7C8B2", "#B9B7E2",
        "#A9D6B3", "#B3D8E5", "#E8C3D0", "#D6B7CE",
        "#E4C59D", "#A8B8D9", "#DDD1A2", "#E2B1BA",
        "#B4D7CA", "#C4D1A5", "#C8C2DD", "#D4C1A5",
        "#98C2C5", "#E0B8B2", "#B0B9CF", "#A5CAD5",
    ]);
    const DARK_PALETTE = Object.freeze([
        "#526372", "#685B5B", "#626A5D", "#626075",
        "#57635E", "#4C5F62", "#626261", "#575C74",
        "#516862", "#556875", "#69606D", "#625C6C",
        "#676159", "#515C70", "#65665B", "#675A64",
        "#55686B", "#5B665C", "#5D6072", "#61605C",
        "#4B6069", "#665C61", "#545D6C", "#4F636F",
    ]);
    const EXTRA_LIGHT = Object.freeze([
        "#C9D6B8", "#D8C4B0", "#C3CDE0", "#E3C9B6",
        "#B7D3C8", "#D5C6DC", "#D0D4A8", "#C7BFD4",
    ]);
    const EXTRA_DARK = Object.freeze([
        "#5D6864", "#636161", "#5B6473", "#676363",
        "#56676A", "#626271", "#60675E", "#5C5F6E",
    ]);

    const cache = new Map();
    const CACHE_LIMIT = 24;

    function positiveNumber(value) {
        if (value === null || value === undefined || value === "") return null;
        const number = Number(String(value).replace(/,/g, ""));
        if (!Number.isFinite(number) || number <= 0) return null;
        return number;
    }

    // Plan and order sizes are centimetres. Canonical units are thousandths of a
    // millimetre so binary noise cannot merge sizes, while a 1 mm difference stays distinct.
    function canonicalMilliMm(cm) {
        const value = positiveNumber(cm);
        if (value === null) return null;
        return Math.round(value * 10 * 1000);
    }

    function measurementKey(widthCm, heightCm) {
        const width = canonicalMilliMm(widthCm);
        const height = canonicalMilliMm(heightCm);
        if (width === null || height === null) return null;
        return width <= height ? `${width}x${height}` : `${height}x${width}`;
    }

    function sameMeasurement(widthA, heightA, widthB, heightB) {
        const left = measurementKey(widthA, heightA);
        const right = measurementKey(widthB, heightB);
        return Boolean(left && right && left === right);
    }

    function orderRowForPiece(frm, piece) {
        const rows = frm && frm.doc && Array.isArray(frm.doc.pieces) ? frm.doc.pieces : null;
        if (!rows) return null;
        const sourceNo = Math.floor(Number(piece && piece.source_piece_no));
        if (!(sourceNo >= 1) || sourceNo > rows.length) return null;
        return rows[sourceNo - 1] || null;
    }

    function reliableOriginalSize(piece, frm) {
        if (!piece || typeof piece !== "object") return null;
        const storedFinal = measurementKey(piece.final_width_cm, piece.final_length_cm);
        if (storedFinal) {
            return {
                widthCm: positiveNumber(piece.final_width_cm),
                heightCm: positiveNumber(piece.final_length_cm),
                key: storedFinal,
            };
        }

        const recorded = measurementKey(piece.original_w, piece.original_h);
        const row = orderRowForPiece(frm, piece);
        if (row) {
            const finished = measurementKey(row.width_cm, row.length_cm);
            if (!finished) return null;
            const cutMatches = sameMeasurement(
                row.cut_width_cm,
                row.cut_length_cm,
                piece.original_w,
                piece.original_h,
            );
            const finishedMatchesRecorded = recorded && sameMeasurement(
                row.width_cm,
                row.length_cm,
                piece.original_w,
                piece.original_h,
            );
            // The order row is trusted only while it still describes this plan piece.
            // Finished size ignores edge deduction; the recorded plan size confirms the match.
            if (cutMatches || finishedMatchesRecorded) {
                return {
                    widthCm: positiveNumber(row.width_cm),
                    heightCm: positiveNumber(row.length_cm),
                    key: finished,
                };
            }
            return null;
        }

        // Uploaded or detached pieces have no order row. Use the plan's own recorded
        // size only when both original fields are present. Never invent a size from w/h.
        if (!recorded) return null;
        return {
            widthCm: positiveNumber(piece.original_w),
            heightCm: positiveNumber(piece.original_h),
            key: recorded,
        };
    }

    function hexRgb(hex) {
        return [
            parseInt(hex.slice(1, 3), 16),
            parseInt(hex.slice(3, 5), 16),
            parseInt(hex.slice(5, 7), 16),
        ];
    }

    function colorDistance(left, right) {
        const a = hexRgb(left);
        const b = hexRgb(right);
        const dr = a[0] - b[0];
        const dg = a[1] - b[1];
        const db = a[2] - b[2];
        return dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11;
    }

    function paletteEntry(index) {
        if (index < LIGHT_PALETTE.length) {
            return {
                index,
                light: LIGHT_PALETTE[index],
                dark: DARK_PALETTE[index],
            };
        }
        const extra = index - LIGHT_PALETTE.length;
        return {
            index,
            light: EXTRA_LIGHT[extra],
            dark: EXTRA_DARK[extra],
        };
    }

    function collectGroups(plans, frm) {
        const groups = new Map();
        (plans || []).forEach((plan, planIndex) => {
            const sheets = plan && Array.isArray(plan.sheets) ? plan.sheets : [];
            sheets.forEach((sheet, sheetIndex) => {
                const sheetId = `${planIndex}:${sheetIndex}`;
                const pieces = sheet && Array.isArray(sheet.pieces) ? sheet.pieces : [];
                pieces.forEach((piece) => {
                    const size = reliableOriginalSize(piece, frm);
                    if (!size) return;
                    let group = groups.get(size.key);
                    if (!group) {
                        group = { key: size.key, sheets: new Set(), neighbors: new Set() };
                        groups.set(size.key, group);
                    }
                    group.sheets.add(sheetId);
                });
            });
        });

        const sheetMembers = new Map();
        groups.forEach((group) => {
            group.sheets.forEach((sheetId) => {
                let members = sheetMembers.get(sheetId);
                if (!members) {
                    members = [];
                    sheetMembers.set(sheetId, members);
                }
                members.push(group.key);
            });
        });
        sheetMembers.forEach((members) => {
            members.forEach((key) => {
                const group = groups.get(key);
                members.forEach((other) => {
                    if (other !== key) group.neighbors.add(other);
                });
            });
        });
        return groups;
    }

    function orderedKeys(groups) {
        return Array.from(groups.keys()).sort((left, right) => {
            const degree = groups.get(right).neighbors.size - groups.get(left).neighbors.size;
            if (degree) return degree;
            return left < right ? -1 : left > right ? 1 : 0;
        });
    }

    function neighborColors(group, assigned) {
        const colors = [];
        group.neighbors.forEach((key) => {
            const color = assigned.get(key);
            if (color) colors.push(color.light);
        });
        return colors;
    }

    function chooseColor(group, assigned, candidates, used) {
        const taken = neighborColors(group, assigned);
        const free = candidates.filter((color) => !taken.includes(color.light) && (!used || !used.has(color.light)));
        const pool = free.length ? free : candidates.filter((color) => !taken.includes(color.light));
        const search = pool.length ? pool : candidates;
        let best = search[0];
        let bestScore = -Infinity;
        search.forEach((color) => {
            const conflicts = taken.filter((item) => item === color.light).length;
            const separation = taken.length
                ? Math.min(...taken.map((item) => colorDistance(color.light, item)))
                : 1e12;
            const score = (pool.length ? 0 : -conflicts * 1e9) + separation;
            if (score > bestScore || (score === bestScore && color.index < best.index)) {
                best = color;
                bestScore = score;
            }
        });
        return best;
    }

    function assignColors(groups) {
        const assigned = new Map();
        const keys = orderedKeys(groups);
        const base = LIGHT_PALETTE.map((_, index) => paletteEntry(index));
        const extras = EXTRA_LIGHT.map((_, index) => paletteEntry(LIGHT_PALETTE.length + index));
        const unique = keys.length <= LIGHT_PALETTE.length;
        const used = new Set();

        keys.forEach((key) => {
            const group = groups.get(key);
            let color = chooseColor(group, assigned, base, unique ? used : null);
            const neighborHit = neighborColors(group, assigned).includes(color.light);
            if (!unique && neighborHit) {
                const extra = chooseColor(group, assigned, extras, null);
                if (!neighborColors(group, assigned).includes(extra.light)) color = extra;
            }
            assigned.set(key, color);
            used.add(color.light);
        });
        return assigned;
    }

    function signatureFor(plans, frm) {
        const groups = collectGroups(plans, frm);
        const keys = Array.from(groups.keys()).sort();
        return keys.map((key) => {
            const sheets = Array.from(groups.get(key).sheets).sort();
            return `${key}@${sheets.join(",")}`;
        }).join("|");
    }

    function plansAlreadyInView(frm, plan) {
        const plans = [plan];
        const session = window.AlmdinaPlanPreviewSession;
        if (!session || typeof session.snapshot !== "function" || !frm) return plans;
        let snapshot = null;
        try {
            snapshot = session.snapshot(frm);
        } catch (error) {
            return plans;
        }
        const candidates = snapshot && snapshot.payload && snapshot.payload.candidates;
        if (!Array.isArray(candidates)) return plans;
        candidates.forEach((candidate) => {
            const candidatePlan = candidate && candidate.plan;
            if (candidatePlan && Array.isArray(candidatePlan.sheets) && candidatePlan !== plan) {
                plans.push(candidatePlan);
            }
        });
        return plans;
    }

    function assignmentFor(frm, plan) {
        const plans = plansAlreadyInView(frm, plan);
        const signature = signatureFor(plans, frm);
        if (cache.has(signature)) return cache.get(signature);
        const assigned = assignColors(collectGroups(plans, frm));
        cache.set(signature, assigned);
        if (cache.size > CACHE_LIMIT) {
            const oldest = cache.keys().next().value;
            cache.delete(oldest);
        }
        return assigned;
    }

    function contextFor(frm, plan) {
        const assigned = assignmentFor(frm, plan);
        return {
            paint(piece, geometryModel) {
                if (!geometryModel || geometryModel.invalid || geometryModel.reservesBlank) return null;
                const special = String((piece && piece.piece_type) || "Regular") === "Special";
                if (special && !geometryModel.exact && !geometryModel.vector) return null;
                const size = reliableOriginalSize(piece, frm);
                if (!size) return null;
                const color = assigned.get(size.key);
                if (!color) return null;
                return {
                    key: size.key,
                    light: color.light,
                    dark: color.dark,
                    index: color.index,
                };
            },
        };
    }

    function assignPlan(frm, plan) {
        const assigned = assignmentFor(frm, plan);
        const result = {};
        assigned.forEach((color, key) => {
            result[key] = { light: color.light, dark: color.dark, index: color.index };
        });
        return result;
    }

    function nextUnusedColor(assigned) {
        const used = new Set();
        assigned.forEach((color) => used.add(color.light));
        const total = LIGHT_PALETTE.length + EXTRA_LIGHT.length;
        for (let index = 0; index < total; index += 1) {
            const color = paletteEntry(index);
            if (!used.has(color.light)) return color;
        }
        return paletteEntry(assigned.size % total);
    }

    function paintFromAssigned(assigned, frm, piece, geometryModel, options) {
        const allowRawSpecial = Boolean(options && options.allowRawSpecial);
        if (geometryModel) {
            if (geometryModel.invalid || geometryModel.reservesBlank) return null;
            const special = String((piece && piece.piece_type) || "Regular") === "Special";
            if (special && !geometryModel.exact && !geometryModel.vector && !allowRawSpecial) return null;
        }
        const size = reliableOriginalSize(piece, frm);
        if (!size) return null;
        let color = assigned.get(size.key);
        if (!color && options && options.adoptNew) {
            color = nextUnusedColor(assigned);
            assigned.set(size.key, color);
        }
        if (!color) return null;
        return {
            key: size.key,
            light: color.light,
            dark: color.dark,
            index: color.index,
        };
    }

    // Frozen for an editor session. Lookups never rebuild the neighbour graph.
    // A measurement that appears later receives a free colour; earlier colours stay.
    function sessionFor(frm, plan) {
        const assigned = new Map(assignmentFor(frm, plan));
        let lookups = 0;
        return {
            paint(piece, geometryModel, options) {
                lookups += 1;
                return paintFromAssigned(assigned, frm, piece, geometryModel, options);
            },
            colorForPiece(piece, options) {
                lookups += 1;
                return paintFromAssigned(assigned, frm, piece, null, Object.assign({ adoptNew: true }, options || {}));
            },
            adoptPieces(pieces) {
                (pieces || []).forEach((piece) => {
                    paintFromAssigned(assigned, frm, piece, null, { adoptNew: true });
                });
            },
            assignment() {
                const result = {};
                assigned.forEach((color, key) => {
                    result[key] = { light: color.light, dark: color.dark, index: color.index };
                });
                return result;
            },
            lookupCount() {
                return lookups;
            },
        };
    }

    function frmFromOrderSizes(rows) {
        return { doc: { pieces: Array.isArray(rows) ? rows : [] } };
    }

    function planFromProjection(projection) {
        const sheets = projection && Array.isArray(projection.sheets) ? projection.sheets : [];
        if (sheets.some((sheet) => sheet && Array.isArray(sheet.pieces) && sheet.pieces.length)) {
            return { sheets };
        }
        const pieces = projection && Array.isArray(projection.pieces) ? projection.pieces : [];
        const grouped = new Map();
        pieces.forEach((piece) => {
            const sheetNo = Number(piece && piece.sheet_no) || 0;
            if (!grouped.has(sheetNo)) grouped.set(sheetNo, []);
            grouped.get(sheetNo).push(piece);
        });
        return {
            sheets: Array.from(grouped.keys()).sort((a, b) => a - b).map((sheetNo) => ({
                sheet_no: sheetNo,
                pieces: grouped.get(sheetNo),
            })),
        };
    }

    window.AlmdinaPlanPieceColoring = Object.freeze({
        LIGHT_PALETTE,
        DARK_PALETTE,
        EXTRA_LIGHT,
        measurementKey,
        reliableOriginalSize,
        contextFor,
        assignPlan,
        sessionFor,
        frmFromOrderSizes,
        planFromProjection,
    });
})();
