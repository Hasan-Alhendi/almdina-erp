(() => {
    "use strict";

    const root = window.AlmdinaDcoRecovery = window.AlmdinaDcoRecovery || Object.create(null);
    if (root.CostRecovery) return;

    const SETTINGS_FIELDS = Object.freeze([
        "board_rate_usd",
        "cutting_cost_per_board_usd",
        "offcut_price_usd",
    ]);

    class CostRecoveryError extends Error {
        constructor(code, message) {
            super(message);
            this.name = "CostRecoveryError";
            this.code = code;
        }
    }

    function fail(code, message) {
        throw new CostRecoveryError(code, message);
    }

    function clone(value) {
        const projection = root.Projection;
        if (!projection) fail("dependency_unavailable", "Recovery projection is unavailable");
        return JSON.parse(projection.canonicalStringify(value === undefined ? null : value));
    }

    function same(left, right) {
        const projection = root.Projection;
        return projection.canonicalStringify(left === undefined ? null : left)
            === projection.canonicalStringify(right === undefined ? null : right);
    }

    function policyFields(policy) {
        if (!policy || !policy.SPECIAL_PRICE_BASIS_FIELDS || !policy.PIECE_COST_ONLY_FIELDS) {
            fail("dependency_unavailable", "Cost pricing basis policy is unavailable");
        }
        return [...new Set([
            ...policy.SPECIAL_PRICE_BASIS_FIELDS,
            "special_shape_geometry_json",
            ...policy.PIECE_COST_ONLY_FIELDS,
            "clipped_corner_position",
            "clipped_corner_width_cm",
            "clipped_corner_length_cm",
        ])];
    }

    function pricingBasis(piece, policy) {
        const basis = {};
        policyFields(policy).forEach((fieldname) => {
            basis[fieldname] = piece && piece[fieldname] !== undefined ? piece[fieldname] : null;
        });
        return basis;
    }

    function changedSettings(snapshot) {
        if (!snapshot || snapshot.editing !== true || !snapshot.draft || !snapshot.baseline) return {};
        const changed = {};
        SETTINGS_FIELDS.forEach((fieldname) => {
            if (!Object.prototype.hasOwnProperty.call(snapshot.draft, fieldname)) return;
            if (!same(snapshot.draft[fieldname], snapshot.baseline[fieldname])) {
                changed[fieldname] = snapshot.draft[fieldname];
            }
        });
        return changed;
    }

    function manualPricesFromPieces(pieces) {
        return (Array.isArray(pieces) ? pieces : []).flatMap((piece) => {
            const kind = piece && piece.__almdina_pending_price_edit;
            if (kind !== "special" && kind !== "clipped") return [];
            if (!piece || !Object.prototype.hasOwnProperty.call(piece, "__almdina_pending_price_raw")) return [];
            const key = String(piece.name || "").trim();
            if (!key) return [];
            const raw = piece.__almdina_pending_price_raw == null ? "" : String(piece.__almdina_pending_price_raw);
            const inputState = piece.__almdina_pending_price_input_state
                || (raw.trim() === "" ? "cleared" : "modified");
            if (inputState !== "cleared" && inputState !== "modified") return [];
            return [{
                piece_key: key,
                kind,
                input_state: inputState,
                raw_value: raw,
            }];
        });
    }

    function changedOffcutAssignments(savedRows, pendingMap) {
        const pending = pendingMap && typeof pendingMap === "object" ? pendingMap : {};
        return (Array.isArray(savedRows) ? savedRows : []).flatMap((row) => {
            const id = String(row && row.piece_instance_id || "").trim();
            if (!id || !Object.prototype.hasOwnProperty.call(pending, id)) return [];
            if (String(pending[id]) === String(row.business_state || "")) return [];
            return [{
                piece_instance_id: id,
                business_state: String(pending[id]),
            }];
        });
    }

    function unionInputs(live, retained) {
        const settings = { ...(retained && retained.draft || {}), ...(live && live.settings || {}) };
        const prices = new Map();
        (retained && retained.manual_prices || []).forEach((price) => {
            prices.set(`${price.kind}:${price.piece_key}`, price);
        });
        (live && live.manualPrices || []).forEach((price) => {
            prices.set(`${price.kind}:${price.piece_key}`, price);
        });
        const offcuts = new Map();
        (retained && retained.offcut_assignments || []).forEach((row) => {
            offcuts.set(row.piece_instance_id, row);
        });
        (live && live.offcutAssignments || []).forEach((row) => {
            offcuts.set(row.piece_instance_id, row);
        });
        return {
            settings,
            manualPrices: [...prices.values()],
            offcutAssignments: [...offcuts.values()],
        };
    }

    function hasInputs(inputs) {
        return Boolean(
            inputs
            && (
                Object.keys(inputs.settings || {}).length
                || (inputs.manualPrices || []).length
                || (inputs.offcutAssignments || []).length
            )
        );
    }

    function summarize(cost) {
        const prices = Array.isArray(cost && cost.manual_prices) ? cost.manual_prices : [];
        const special = prices.filter((price) => price.kind === "special");
        const clipped = prices.filter((price) => price.kind === "clipped");
        const doors = new Set(prices.map((price) => price.piece_key));
        return Object.freeze({
            door_count: doors.size,
            special_count: special.length,
            clipped_count: clipped.length,
            settings_count: Object.keys(cost && cost.draft || {}).length,
            offcut_count: Array.isArray(cost && cost.offcut_assignments) ? cost.offcut_assignments.length : 0,
        });
    }

    function baselineHashFor(cost, pieceKey) {
        const rows = cost && cost.baseline && cost.baseline.piece_baselines || [];
        const match = rows.find((row) => String(row && row.piece_key || "") === String(pieceKey || ""));
        return match ? String(match.basis_hash || "") : "";
    }

    function settingsFieldsIn(draft) {
        return Object.keys(draft || {}).filter((fieldname) => fieldname !== "offcut_price_usd");
    }

    function assessRestore(cost, official) {
        if (!cost || !cost.baseline) fail("invalid_cost_draft", "The cost draft is incomplete");
        if (!official || official.view_costs !== true) {
            return Object.freeze({
                ok: false,
                code: "permission_denied",
                reveal: false,
                conflicts: Object.freeze([]),
            });
        }
        const conflicts = [];
        const prices = Array.isArray(cost.manual_prices) ? cost.manual_prices : [];
        const legacy = cost.baseline.order_modified == null && !prices.length;
        if (!legacy && String(official.modified || "") !== String(cost.baseline.order_modified || "")) {
            conflicts.push(Object.freeze({ code: "order_version" }));
        }
        if (String(official.cutting_plan || "") !== String(cost.baseline.cutting_plan || "")) {
            conflicts.push(Object.freeze({ code: "cutting_plan" }));
        }
        if (
            settingsFieldsIn(cost.draft).length
            && String(official.settings_hash || "") !== String(cost.baseline.normalized_settings_hash || "")
        ) {
            conflicts.push(Object.freeze({ code: "cost_settings" }));
        }
        if (
            cost.draft
            && Object.prototype.hasOwnProperty.call(cost.draft, "offcut_price_usd")
            && !same(official.offcut_price_usd, cost.baseline.offcut_price_usd)
        ) {
            conflicts.push(Object.freeze({ code: "offcut_price" }));
        }
        const pieces = new Map((official.pieces || []).map((piece) => [
            String(piece.piece_key || piece.name || ""),
            piece,
        ]));
        prices.forEach((price) => {
            const row = pieces.get(price.piece_key);
            if (!row) {
                conflicts.push(Object.freeze({ code: "piece_missing", piece_key: price.piece_key, kind: price.kind }));
                return;
            }
            if (String(row.basis_hash || "") !== baselineHashFor(cost, price.piece_key)) {
                conflicts.push(Object.freeze({ code: "pricing_basis", piece_key: price.piece_key, kind: price.kind }));
            }
        });
        if ((cost.offcut_assignments || []).length
            && String(official.offcut_baseline_hash || "") !== String(cost.baseline.offcut_baseline_hash || "")) {
            conflicts.push(Object.freeze({ code: "offcut_identity" }));
        }
        return Object.freeze({
            ok: conflicts.length === 0,
            code: conflicts.length ? "cost_conflict" : "ready",
            reveal: true,
            conflicts: Object.freeze(conflicts),
        });
    }

    function pricePermitted(price, permissions) {
        if (!permissions) return false;
        if (price.kind === "special") return permissions.edit_cost_settings === true;
        if (price.kind === "clipped") return permissions.edit_clipped_price === true;
        return false;
    }

    function applyPlan(cost, permissions) {
        const assessment = assessRestore(cost, permissions && permissions.official);
        if (!assessment.reveal) {
            return Object.freeze({
                blocked: true,
                code: "permission_denied",
                settings: Object.freeze({}),
                prices: Object.freeze([]),
                offcut: Object.freeze([]),
                retained: clone(cost),
            });
        }
        if (!assessment.ok) {
            return Object.freeze({
                blocked: true,
                code: "cost_conflict",
                conflicts: assessment.conflicts,
                settings: Object.freeze({}),
                prices: Object.freeze([]),
                offcut: Object.freeze([]),
                retained: clone(cost),
            });
        }
        const settings = permissions.edit_cost_settings === true ? { ...(cost.draft || {}) } : {};
        const prices = (cost.manual_prices || []).filter((price) => pricePermitted(price, permissions));
        const offcut = permissions.edit_offcut_classification === true
            ? [...(cost.offcut_assignments || [])]
            : [];
        const appliedKeys = new Set(prices.map((price) => `${price.kind}:${price.piece_key}`));
        const retained = {
            projection_version: cost.projection_version,
            baseline: clone(cost.baseline),
            draft: permissions.edit_cost_settings === true ? {} : { ...(cost.draft || {}) },
            manual_prices: (cost.manual_prices || []).filter((price) => !appliedKeys.has(`${price.kind}:${price.piece_key}`)),
            offcut_assignments: permissions.edit_offcut_classification === true ? [] : [...(cost.offcut_assignments || [])],
        };
        const retainedEmpty = !Object.keys(retained.draft).length
            && !retained.manual_prices.length
            && !retained.offcut_assignments.length;
        return Object.freeze({
            blocked: false,
            code: "ready",
            settings: Object.freeze(settings),
            prices: Object.freeze(prices.map((price) => Object.freeze({ ...price }))),
            offcut: Object.freeze(offcut.map((row) => Object.freeze({ ...row }))),
            retained: retainedEmpty ? null : Object.freeze(retained),
        });
    }

    function subtractProof(current, attempt, proof) {
        const next = clone(current);
        next.draft = { ...(next.draft || {}) };
        next.manual_prices = [...(next.manual_prices || [])];
        next.offcut_assignments = [...(next.offcut_assignments || [])];
        if (proof && proof.settings) {
            Object.keys(attempt && attempt.draft || {}).forEach((fieldname) => {
                if (same(next.draft[fieldname], attempt.draft[fieldname])) delete next.draft[fieldname];
            });
        }
        const provenPrices = [
            ...(proof && proof.special || []).map((row) => ({ ...row, kind: "special" })),
            ...(proof && proof.clipped || []).map((row) => ({ ...row, kind: "clipped" })),
        ];
        next.manual_prices = next.manual_prices.filter((price) => {
            const proven = provenPrices.find((row) => row.piece_key === price.piece_key && row.kind === price.kind);
            if (!proven) return true;
            return !(same(price.raw_value, proven.raw_value) && price.input_state === proven.input_state);
        });
        if (proof && proof.offcut) {
            const provenRows = new Set((attempt && attempt.offcut_assignments || []).map((row) => (
                `${row.piece_instance_id}:${row.business_state}`
            )));
            next.offcut_assignments = next.offcut_assignments.filter((row) => (
                !provenRows.has(`${row.piece_instance_id}:${row.business_state}`)
            ));
        }
        if (!Object.keys(next.draft).length && !next.manual_prices.length && !next.offcut_assignments.length) {
            return null;
        }
        return next;
    }

    function cleanupDecision(snapshot, remaining) {
        if (remaining) return Object.freeze({ action: "retain", payload: remaining });
        const revision = Number(snapshot && snapshot.recovery_revision);
        const saved = Number(snapshot && snapshot.saved_revision);
        if (!Number.isSafeInteger(revision) || revision !== saved) {
            return Object.freeze({ action: "retain_newer" });
        }
        return Object.freeze({ action: "delete", expectedRevision: saved });
    }

    function proofFromWorkspaceResponse(sent, response) {
        const payload = response && response.message !== undefined ? response.message : response;
        if (
            !payload
            || !payload.order
            || !Object.prototype.hasOwnProperty.call(payload.order, "board_rate_usd")
            || !Object.prototype.hasOwnProperty.call(payload.order, "cutting_cost_per_board_usd")
        ) return null;
        const savedNames = new Set(Array.isArray(payload.saved_special_piece_names)
            ? payload.saved_special_piece_names.map((name) => String(name))
            : null);
        if (!Array.isArray(payload.saved_special_piece_names)) return null;
        const sentPrices = sent && sent.special || [];
        if (sentPrices.some((price) => !savedNames.has(String(price.piece_key)))) return null;
        return Object.freeze({
            settings: Boolean(sent && sent.settings),
            special: sentPrices.filter((price) => savedNames.has(String(price.piece_key))),
            clipped: [],
            offcut: false,
        });
    }

    function localSaveConfirmed(snapshot) {
        if (!snapshot) return false;
        const revision = Number(snapshot.recovery_revision || 0);
        return snapshot.state === "LOCAL_SAVED"
            && revision > 0
            && Number(snapshot.saved_revision || 0) === revision;
    }

    function validateRecord(record, identity) {
        if (
            !record
            || !identity
            || record.mode !== "EDIT"
            || record.dirty_scope !== "COST"
            || record.target_doctype !== "Door Cutting Order"
            || String(record.target_name || "") !== String(identity.target_name || "")
            || String(record.draft_id || "") !== String(identity.draft_id || "")
            || String(identity.site || "") === ""
            || String(identity.user || "") === ""
        ) {
            fail("invalid_cost_draft", "Only this user's matching cost draft can be restored");
        }
        let payload;
        try {
            payload = root.Projection.deserialize(record.payload, "COST");
        } catch (error) {
            fail(String(error && error.code || "invalid_cost_draft"), "The cost draft is invalid");
        }
        if (!payload.cost_workspace_draft || payload.plan_workspace_draft || payload.special_shape_drafts.length) {
            fail("invalid_cost_draft", "COST recovery accepts cost inputs only");
        }
        return payload.cost_workspace_draft;
    }

    async function discover(repository, identity) {
        if (!repository || typeof repository.discover !== "function") {
            return { ok: false, error: { code: "storage_unavailable", message: "Recovery storage is unavailable" } };
        }
        const result = await repository.discover({
            site: identity && identity.site,
            user: identity && identity.user,
            target_doctype: "Door Cutting Order",
            target_name: identity && identity.target_name,
            mode: "EDIT",
        });
        if (!result || result.ok !== true) return result;
        return {
            ok: true,
            value: {
                records: (result.value.records || []).filter((record) => record.dirty_scope === "COST"),
                rejected: result.value.rejected || [],
            },
        };
    }

    function exportReadable(cost, official) {
        const assessment = assessRestore(cost, official);
        if (!assessment.reveal) fail("permission_denied", "Cost draft values are hidden");
        return root.Projection.canonicalStringify({
            draft: cost.draft || {},
            manual_prices: cost.manual_prices || [],
            offcut_assignments: cost.offcut_assignments || [],
        });
    }

    root.CostRecovery = Object.freeze({
        CostRecoveryError,
        SETTINGS_FIELDS,
        pricingBasis,
        changedSettings,
        manualPricesFromPieces,
        changedOffcutAssignments,
        unionInputs,
        hasInputs,
        summarize,
        assessRestore,
        applyPlan,
        subtractProof,
        cleanupDecision,
        proofFromWorkspaceResponse,
        localSaveConfirmed,
        validateRecord,
        discover,
        exportReadable,
    });
})();
