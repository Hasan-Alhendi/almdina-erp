(() => {
    "use strict";

    /**
     * Door Cutting Order — Version Timeline Presentation Adapter
     * (Phases 1–2 + 3.1 edge banding / door add-ons + 3.2 plan settings).
     *
     * Presentation only: rewrites piece diffs and groups selected parent computed
     * result fields inside the existing Form Timeline. Phases 3.2–3.4 merge
     * sanitized Cutting Plan settings/lifecycle Versions and Production Stage
     * Events (read-only RPCs) without writing Version rows on Door Cutting Order.
     * Does not touch Frappe core or own comments / communications / assignments.
     */
    const DOCTYPE = "Door Cutting Order";
    const CHILD_DOCTYPE = "Door Cutting Order Detail";
    const PIECES_TABLE = "pieces";
    const BIND_FLAG = "_dcoPieceVersionAdapterBound";
    const ITEM_BIND_FLAG = "_dcoPieceVersionAdapterItemBound";
    const REFRESH_GUARD = "_dcoPieceVersionAdapterRefreshing";
    const PLAN_SETTINGS_CACHE = "_dcoPlanSettingsActivityCache";
    const PLAN_SETTINGS_INFLIGHT = "_dcoPlanSettingsActivityInflight";
    const PLAN_SETTINGS_REQ = "_dcoPlanSettingsActivityReqId";
    const PLAN_SETTINGS_METHOD =
        "almdina_erp.almdina_erp.services.plan_settings_activity_service.get_order_plan_settings_activity";
    const PLAN_SETTINGS_LIMIT = 50;
    const OPS_CACHE = "_dcoOperationsActivityCache";
    const OPS_INFLIGHT = "_dcoOperationsActivityInflight";
    const OPS_REQ = "_dcoOperationsActivityReqId";
    const OPS_METHOD =
        "almdina_erp.almdina_erp.services.order_operations_activity_service.get_order_operations_activity";
    const OPS_LIMIT = 50;

    const USER_DIMENSION_FIELDS = Object.freeze(["width_cm", "length_cm"]);
    const USER_DATA_FIELDS = Object.freeze(["qty", "piece_type", "allow_rotation", "notes"]);
    const USER_EDGE_TOGGLE_FIELDS = Object.freeze([
        "edge_long_right",
        "edge_long_left",
        "edge_width_top",
        "edge_width_bottom",
        "edge_break",
        "edge_break_only",
    ]);
    const EDGE_SIDE_SPECS = Object.freeze([
        {
            toggle: "edge_long_right",
            override: "edge_long_right_type_override",
            sideLabel: "Right side",
        },
        {
            toggle: "edge_long_left",
            override: "edge_long_left_type_override",
            sideLabel: "Left side",
        },
        {
            toggle: "edge_width_top",
            override: "edge_width_top_type_override",
            sideLabel: "Top side",
        },
        {
            toggle: "edge_width_bottom",
            override: "edge_width_bottom_type_override",
            sideLabel: "Bottom side",
        },
    ]);
    const EDGE_OVERRIDE_FIELDS = Object.freeze(
        EDGE_SIDE_SPECS.map((spec) => spec.override)
    );
    const EDGE_ACTIVITY_FIELDS = Object.freeze([
        ...EDGE_SIDE_SPECS.map((spec) => spec.toggle),
        ...EDGE_OVERRIDE_FIELDS,
    ]);

    const LINER_SCALAR_FIELDS = Object.freeze([
        "liner_width_cm",
        "liner_reference_side",
        "liner_offset_cm",
        "liner_start_cm",
        "liner_length_cm",
    ]);
    const LINER_ACTIVITY_FIELDS = Object.freeze([
        "extra_liner",
        "liner_specs_json",
        ...LINER_SCALAR_FIELDS,
    ]);
    const BACK_GROOVE_ACTIVITY_FIELDS = Object.freeze([
        "extra_back_groove",
        "back_groove_reference_side",
        "back_groove_width_cm",
        "back_groove_offset_cm",
        "back_groove_start_cm",
        "back_groove_length_cm",
    ]);
    const HANDLE_ACTIVITY_FIELDS = Object.freeze([
        "extra_recessed_handle_cutout",
        "recessed_handle_reference_side",
        "recessed_handle_width_cm",
        "recessed_handle_offset_cm",
        "recessed_handle_start_cm",
        "recessed_handle_length_cm",
    ]);
    const DOUBLE_ACTIVITY_FIELDS = Object.freeze([
        "extra_double",
        "extra_double_reference_sides",
    ]);
    const FULL_DOOR_DOUBLE_ACTIVITY_FIELDS = Object.freeze(["extra_full_door_double"]);
    const ADDON_ACTIVITY_FIELDS = Object.freeze([
        ...DOUBLE_ACTIVITY_FIELDS,
        ...FULL_DOOR_DOUBLE_ACTIVITY_FIELDS,
        ...LINER_ACTIVITY_FIELDS,
        ...BACK_GROOVE_ACTIVITY_FIELDS,
        ...HANDLE_ACTIVITY_FIELDS,
    ]);
    // Presentation allowlist only — never include *_usd / rate / price fields.
    const ACTIVITY_CHILD_ALLOWLIST = Object.freeze([
        ...EDGE_ACTIVITY_FIELDS,
        ...ADDON_ACTIVITY_FIELDS,
        "edge_break",
        "edge_break_only",
    ]);

    const USER_FIELDS = Object.freeze([
        ...USER_DIMENSION_FIELDS,
        ...USER_DATA_FIELDS,
        ...USER_EDGE_TOGGLE_FIELDS,
        ...EDGE_OVERRIDE_FIELDS,
        ...ADDON_ACTIVITY_FIELDS,
    ]);
    const DERIVED_FIELDS = Object.freeze([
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
    ]);

    // Fixed display order for Phase 2 operational totals (parent `changed` only).
    const OPERATIONAL_RESULT_FIELDS = Object.freeze([
        { fieldname: "total_area_m2", label: "Total door area", unit: "m²" },
        { fieldname: "total_edge_meters", label: "Total edge meters", unit: "m" },
        { fieldname: "required_boards", label: "Required boards", unit: "board(s)" },
        { fieldname: "waste_area_m2", label: "Waste area", unit: "m²" },
        { fieldname: "waste_percent", label: "Waste percent", unit: "%" },
    ]);

    // Computed cost totals only — not manual rate inputs like board_rate_usd.
    const FINANCIAL_RESULT_FIELDS = Object.freeze([
        { fieldname: "mdf_cost_usd", label: "Board material cost", unit: "USD" },
        { fieldname: "cutting_cost_usd", label: "Cutting cost", unit: "USD" },
        { fieldname: "edge_cost_usd", label: "Edge banding cost", unit: "USD" },
        { fieldname: "total_cost_usd", label: "Total planned cost", unit: "USD" },
    ]);

    // Cutting Plan settings allowlist (Phase 3.2) — fieldnames match Cutting Plan.
    const PLAN_SETTINGS_ACTIVITY_FIELDS = Object.freeze([
        {
            fieldname: "kerf_mm",
            label: "Saw blade thickness",
            kind: "mm",
        },
        {
            fieldname: "trim_margin_mm",
            label: "Cutting margin",
            kind: "mm",
        },
        {
            fieldname: "liner_tool_diameter_mm",
            label: "Liner tool diameter",
            kind: "mm",
        },
        {
            fieldname: "handle_recess_tool_diameter_mm",
            label: "Handle recess tool diameter",
            kind: "mm",
        },
        {
            fieldname: "rear_groove_tool_diameter_mm",
            label: "Rear groove tool diameter",
            kind: "mm",
        },
        {
            fieldname: "deduct_edge_thickness",
            label: "Deduct edge banding thickness",
            kind: "check",
        },
        {
            fieldname: "machine_type",
            label: "Cutting machine type",
            kind: "machine",
        },
        {
            fieldname: "optimization_time_limit_sec",
            label: "Optimization time limit",
            kind: "sec",
        },
        {
            fieldname: "optimization_mode",
            label: "Board packing algorithm",
            kind: "mode",
        },
    ]);
    const PLAN_SETTINGS_FIELD_BY_NAME = Object.freeze(
        PLAN_SETTINGS_ACTIVITY_FIELDS.reduce((acc, spec) => {
            acc[spec.fieldname] = spec;
            return acc;
        }, {})
    );
    const PLAN_SOURCE_LABELS = Object.freeze({
        System: "System cutting plan",
        "Uploaded DXF": "Uploaded cutting plan",
        "Board Editor": "Board editor cutting plan",
    });
    const PLAN_MODE_LABELS = Object.freeze({
        smart: "Smart",
        auto: "Auto",
        auto_pro: "Auto Pro",
        deep_search: "Deep Search",
        optimal: "Optimal Search",
        Auto: "Auto",
        "Auto Pro": "Auto Pro",
        "Deep Search": "Deep Search",
        "Optimal Search": "Optimal Search",
    });
    const PLAN_MACHINE_LABELS = Object.freeze({
        Auto: "Auto",
        "CNC Router": "CNC Router",
        "Panel Saw": "Panel Saw",
    });

    const FIELD_LABEL_KEYS = Object.freeze({
        width_cm: "Finished Width (CM)",
        length_cm: "Finished Length (CM)",
        qty: "Quantity",
        piece_type: "Piece Type",
        allow_rotation: "Allow Rotation",
        notes: "Notes",
        cut_width_cm: "Cut Width (CM)",
        cut_length_cm: "Cut Length (CM)",
        cut_size_label: "Cut Size (CM)",
        area_m2: "Area M2",
        edge_meters: "Edge Meters",
        edge_long_right: "Edge Long Right",
        edge_long_left: "Edge Long Left",
        edge_width_top: "Edge Width Top",
        edge_width_bottom: "Edge Width Bottom",
    });

    const PIECE_TYPE_LABELS = Object.freeze({
        Regular: "Regular",
        "Clipped Corner": "Clipped Corner",
        "L-Shaped Corner": "L-Shaped Corner",
        Special: "Special",
        Glass: "Glass",
    });

    function translate(message, replace, context) {
        if (typeof window !== "undefined" && typeof window.__ === "function") {
            return window.__(message, replace, context);
        }
        if (typeof __ === "function") {
            return __(message, replace, context);
        }
        let out = String(message || "");
        (replace || []).forEach((value, index) => {
            out = out.replace(new RegExp(`\\{${index}\\}`, "g"), String(value));
        });
        return out;
    }

    function escapeHtml(value) {
        const utils = window.frappe && window.frappe.utils;
        if (utils && typeof utils.escape_html === "function") {
            return utils.escape_html(cstr(value));
        }
        return cstr(value)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function cstr(value) {
        if (value === null || value === undefined) return "";
        return String(value);
    }

    function cint(value) {
        const n = parseInt(value, 10);
        return Number.isFinite(n) ? n : null;
    }

    function isBlank(value) {
        return value === null || value === undefined || value === "";
    }

    function isTruthyFlag(value) {
        return value === 1 || value === "1" || value === true;
    }

    function isFalsyFlag(value) {
        return value === 0 || value === "0" || value === false || isBlank(value);
    }

    function formatDisplayValue(fieldname, value) {
        if (isBlank(value)) return '""';
        if (fieldname === "piece_type") {
            const key = PIECE_TYPE_LABELS[value] || value;
            // No DocType context: app CSV keys are uncontextualized.
            return translate(key);
        }
        if (
            fieldname === "allow_rotation"
            || USER_EDGE_TOGGLE_FIELDS.includes(fieldname)
            || fieldname === "extra_double"
            || fieldname === "extra_liner"
            || fieldname === "extra_back_groove"
            || fieldname === "extra_recessed_handle_cutout"
            || fieldname === "extra_full_door_double"
        ) {
            if (isTruthyFlag(value)) return translate("Yes");
            if (isFalsyFlag(value)) return translate("No");
        }
        return cstr(value);
    }

    function isFinancialLikeField(fieldname) {
        return /(_usd|_rate|cost|price)/i.test(cstr(fieldname));
    }

    /**
     * Activity allowlist may include schema-hidden operational UX fields
     * (edge overrides, add-ons). Elevated permlevel / missing meta still fail closed.
     * Financial fields are never shown through this path.
     */
    function canShowActivityChildField(frm, fieldname) {
        if (isFinancialLikeField(fieldname)) return false;
        if (!ACTIVITY_CHILD_ALLOWLIST.includes(fieldname)) {
            return canShowChildField(frm, fieldname);
        }
        if (!frm) return true;
        const frappe = window.frappe;
        if (!(frappe && frappe.meta && typeof frappe.meta.get_docfield === "function")) {
            return true;
        }
        const df = frappe.meta.get_docfield(CHILD_DOCTYPE, fieldname, frm.docname);
        if (!df) return false;
        if ((df.permlevel || 0) > 0) {
            if (!(frappe.perm && typeof frappe.perm.get_field_display_status === "function")) {
                return false;
            }
            const status = frappe.perm.get_field_display_status(df, null, frm.perm);
            return status === "Read" || status === "Write";
        }
        return true;
    }

    function fieldLabel(fieldname) {
        const key = FIELD_LABEL_KEYS[fieldname] || fieldname;
        // Activity labels must match uncontextualized ar.csv keys.
        return translate(key);
    }

    function ltrNumber(value) {
        return `<span class="dco-version-activity__num" dir="ltr">${escapeHtml(formatResultValue(value))}</span>`;
    }

    function formatFromTo(oldValue, newValue, unitKey) {
        const unit = unitKey ? ` ${escapeHtml(translate(unitKey))}` : "";
        return translate("from {0} to {1}{2}", [ltrNumber(oldValue), ltrNumber(newValue), unit]);
    }

    function renderDetailRows(rows) {
        if (!rows.length) return "";
        return `<div class="dco-version-activity__details">${rows
            .map((row) => `<div class="dco-version-activity__row">${row}</div>`)
            .join("")}</div>`;
    }

    function renderLabeledValue(label, valueHtml) {
        return `<div class="dco-version-activity__label">${escapeHtml(label)}</div><div class="dco-version-activity__value" dir="auto">${valueHtml}</div>`;
    }

    function canShowChildField(frm, fieldname) {
        if (!frm) return true;
        const frappe = window.frappe;
        if (!(frappe && frappe.meta && typeof frappe.meta.get_docfield === "function")) {
            return true;
        }
        const df = frappe.meta.get_docfield(CHILD_DOCTYPE, fieldname, frm.docname);
        if (!df) return false;
        if (df.hidden && !df.show_on_timeline) return false;
        if (!(frappe.perm && typeof frappe.perm.get_field_display_status === "function")) {
            return !df.hidden || !!df.show_on_timeline;
        }
        const status = frappe.perm.get_field_display_status(df, null, frm.perm);
        return status === "Read" || status === "Write" || (df.hidden && df.show_on_timeline);
    }

    function canShowParentField(frm, fieldname) {
        if (!frm) return true;
        const frappe = window.frappe;
        if (!(frappe && frappe.meta && typeof frappe.meta.get_docfield === "function")) {
            return true;
        }
        const df = frappe.meta.get_docfield(DOCTYPE, fieldname, frm.docname);
        if (!df) return false;
        if (df.hidden && !df.show_on_timeline) return false;
        if (!(frappe.perm && typeof frappe.perm.get_field_display_status === "function")) {
            return !df.hidden || !!df.show_on_timeline;
        }
        const status = frappe.perm.get_field_display_status(df, null, frm.perm);
        return status === "Read" || status === "Write" || (df.hidden && df.show_on_timeline);
    }

    function canViewCosts(frm) {
        const permissions = window.AlmdinaPermissions;
        if (!permissions) return true;
        if (typeof permissions.canDocument === "function") {
            return Boolean(permissions.canDocument(frm, "view_costs"));
        }
        if (typeof permissions.can === "function") {
            return Boolean(permissions.can("view_costs"));
        }
        return true;
    }

    function canShowFinancialField(frm, fieldname) {
        if (!canViewCosts(frm)) return false;
        return canShowParentField(frm, fieldname);
    }

    function valuesDiffer(oldValue, newValue) {
        // Preserve numeric zero: only null/undefined/"" are blank for display,
        // but change detection compares the Version payload as stored.
        return cstr(oldValue) !== cstr(newValue);
    }

    function formatResultValue(value) {
        if (value === null || value === undefined || value === "") return '""';
        return cstr(value);
    }

    function parseVersionData(versionDoc) {
        if (!versionDoc || !versionDoc.data) return null;
        if (typeof versionDoc.data === "object") return versionDoc.data;
        try {
            return JSON.parse(versionDoc.data);
        } catch (error) {
            return null;
        }
    }

    function cloneData(data) {
        return JSON.parse(JSON.stringify(data || {}));
    }

    function stripPiecesFromData(data) {
        const copy = cloneData(data);
        const keepOther = (entry) => !(Array.isArray(entry) && entry[0] === PIECES_TABLE);
        if (Array.isArray(copy.row_changed)) {
            copy.row_changed = copy.row_changed.filter(keepOther);
        }
        if (Array.isArray(copy.added)) {
            copy.added = copy.added.filter(keepOther);
        }
        if (Array.isArray(copy.removed)) {
            copy.removed = copy.removed.filter(keepOther);
        }
        return copy;
    }

    function stripClaimedParentChanges(data, claimedFields) {
        const copy = cloneData(data);
        const claimed = new Set(claimedFields || []);
        if (!claimed.size || !Array.isArray(copy.changed)) return copy;
        copy.changed = copy.changed.filter(
            (entry) => !(Array.isArray(entry) && claimed.has(entry[0]))
        );
        return copy;
    }

    function stripAdaptedPresentationFields(data, claimedParentFields) {
        return stripClaimedParentChanges(stripPiecesFromData(data), claimedParentFields);
    }

    function changedMap(data) {
        const map = new Map();
        (data && data.changed ? data.changed : []).forEach((entry) => {
            if (!Array.isArray(entry) || !entry[0]) return;
            map.set(entry[0], entry);
        });
        return map;
    }

    function collectGroupedChanges(data, catalog, canShow) {
        const byField = changedMap(data);
        const rows = [];
        const claimed = [];
        catalog.forEach((spec) => {
            const entry = byField.get(spec.fieldname);
            if (!entry) return;
            if (!valuesDiffer(entry[1], entry[2])) return;
            if (!canShow(spec.fieldname)) return;
            const label = translate(spec.label);
            rows.push(renderLabeledValue(label, formatFromTo(entry[1], entry[2], spec.unit)));
            claimed.push(spec.fieldname);
        });
        return { rows, claimed };
    }

    function buildGroupedResultHtml(versionDoc, headingText, rows, icon, extraClass) {
        if (!rows.length) return null;
        return wrapActivityCard({
            versionDoc,
            headingText: escapeHtml(headingText),
            bodyHtml: renderDetailRows(rows),
            icon,
            extraClass: extraClass || "dco-version-result-activity",
        });
    }

    function buildOperationalResultMessage(versionDoc, frm, data) {
        const collected = collectGroupedChanges(data, OPERATIONAL_RESULT_FIELDS, (fieldname) =>
            canShowParentField(frm, fieldname)
        );
        if (!collected.rows.length) {
            return { html: null, claimed: [] };
        }
        return {
            html: buildGroupedResultHtml(
                versionDoc,
                translate("Order calculation results were updated"),
                collected.rows,
                "calculator",
                "dco-version-result-activity"
            ),
            claimed: collected.claimed,
        };
    }

    function buildFinancialResultMessage(versionDoc, frm, data) {
        const collected = collectGroupedChanges(data, FINANCIAL_RESULT_FIELDS, (fieldname) =>
            canShowFinancialField(frm, fieldname)
        );
        if (!collected.rows.length) {
            return { html: null, claimed: [] };
        }
        return {
            html: buildGroupedResultHtml(
                versionDoc,
                translate("Order cost results were updated"),
                collected.rows,
                "receipt",
                "dco-version-result-activity"
            ),
            claimed: collected.claimed,
        };
    }

    function buildDefaultEdgeTypeMessage(versionDoc, frm, data) {
        if (!canShowParentField(frm, "default_edge_type")) {
            return { html: null, claimed: [] };
        }
        const entry = changedMap(data).get("default_edge_type");
        if (!entry || !valuesDiffer(entry[1], entry[2])) {
            return { html: null, claimed: [] };
        }
        const rows = [
            renderLabeledValue(
                translate("Default edge banding"),
                translate("from {0} to {1}{2}", [
                    escapeHtml(cstr(entry[1]) || '""'),
                    escapeHtml(cstr(entry[2]) || '""'),
                    "",
                ])
            ),
        ];
        return {
            html: buildGroupedResultHtml(
                versionDoc,
                translate("Order default edge banding was changed"),
                rows,
                "pencil",
                "dco-version-edge-default-activity"
            ),
            claimed: ["default_edge_type"],
        };
    }

    function dataHasVisibleDiff(data) {
        if (!data) return false;
        if ((data.changed || []).length) return true;
        if ((data.row_changed || []).length) return true;
        if ((data.added || []).length) return true;
        if ((data.removed || []).length) return true;
        if (data.comment || data.created_by) return true;
        return false;
    }

    function pieceNoFromChangeList(changes) {
        const hit = (changes || []).find((item) => item && item[0] === "piece_no");
        if (!hit) return null;
        const preferred = !isBlank(hit[2]) ? hit[2] : hit[1];
        return cint(preferred);
    }

    function lookupCurrentPieceNo(frm, rowName) {
        if (!rowName || !(frm && frm.doc && Array.isArray(frm.doc.pieces))) return null;
        const row = frm.doc.pieces.find((piece) => piece && piece.name === rowName);
        if (!row || isBlank(row.piece_no)) return null;
        return cint(row.piece_no);
    }

    /**
     * Resolve a display identity without inventing piece numbers.
     * Prefer event/dict piece_no, then current-doc match by stable row name.
     */
    function resolvePieceIdentity(options) {
        const fromEvent = cint(options.pieceNo);
        if (fromEvent !== null) {
            return { kind: "piece_no", value: fromEvent };
        }
        const fromCurrent = lookupCurrentPieceNo(options.frm, options.rowName);
        if (fromCurrent !== null) {
            return { kind: "piece_no", value: fromCurrent };
        }
        const rowNumber = cint(options.rowIndex);
        if (rowNumber !== null) {
            return { kind: "row", value: rowNumber + 1 };
        }
        return { kind: "unknown", value: null };
    }

    function identityLabel(identity) {
        if (identity.kind === "piece_no") {
            return translate("door piece no. {0}", [identity.value]);
        }
        if (identity.kind === "row") {
            return translate(
                "the piece in table row {0} (row order, not the original piece number)",
                [identity.value]
            );
        }
        return translate("a door piece");
    }

    function classifyField(fieldname) {
        if (USER_DIMENSION_FIELDS.includes(fieldname)) return "dimension";
        if (USER_DATA_FIELDS.includes(fieldname)) return "user";
        if (EDGE_ACTIVITY_FIELDS.includes(fieldname)) return "edge";
        if (ADDON_ACTIVITY_FIELDS.includes(fieldname)) return "addon";
        if (fieldname === "edge_break" || fieldname === "edge_break_only") return "user";
        if (DERIVED_FIELDS.includes(fieldname)) return "derived";
        if (isFinancialLikeField(fieldname)) return "financial";
        return "other";
    }

    function changeRow(fieldname, oldValue, newValue) {
        const label = fieldLabel(fieldname);
        let unit = "";
        if (
            fieldname === "width_cm"
            || fieldname === "length_cm"
            || fieldname === "cut_width_cm"
            || fieldname === "cut_length_cm"
        ) {
            unit = "cm";
        }
        const oldText = formatDisplayValue(fieldname, oldValue);
        const newText = formatDisplayValue(fieldname, newValue);
        // Non-numeric labels (Yes/No, piece type) still use from/to with ltr wrappers.
        const valueHtml = formatFromTo(oldText, newText, unit || null);
        return renderLabeledValue(label, valueHtml);
    }

    function changesToMap(changes) {
        const map = new Map();
        (changes || []).forEach((item) => {
            if (!item || !item[0] || item[0] === "piece_no") return;
            map.set(item[0], { oldValue: item[1], newValue: item[2] });
        });
        return map;
    }

    function sideLabelText(spec) {
        return translate(spec.sideLabel);
    }

    function describeEdgeSideChange(frm, spec, changeMap) {
        if (!canShowActivityChildField(frm, spec.toggle) && !canShowActivityChildField(frm, spec.override)) {
            return null;
        }
        const toggle = changeMap.get(spec.toggle);
        const override = changeMap.get(spec.override);
        const parts = [];
        if (toggle && valuesDiffer(toggle.oldValue, toggle.newValue) && canShowActivityChildField(frm, spec.toggle)) {
            if (isTruthyFlag(toggle.newValue) && isFalsyFlag(toggle.oldValue)) {
                parts.push(translate("Edge banding enabled"));
            } else if (isFalsyFlag(toggle.newValue) && isTruthyFlag(toggle.oldValue)) {
                parts.push(translate("Edge banding disabled"));
            }
        }
        if (
            override
            && valuesDiffer(override.oldValue, override.newValue)
            && canShowActivityChildField(frm, spec.override)
        ) {
            // Empty override = order default. Non-empty = explicit selection even when
            // the type name equals the current default_edge_type.
            if (isBlank(override.oldValue) && !isBlank(override.newValue)) {
                parts.push(
                    translate("from default edge banding to {0}", [
                        escapeHtml(cstr(override.newValue)),
                    ])
                );
            } else if (!isBlank(override.oldValue) && isBlank(override.newValue)) {
                parts.push(
                    translate("from selected edge banding {0} to default edge banding", [
                        escapeHtml(cstr(override.oldValue)),
                    ])
                );
            } else {
                parts.push(
                    translate("from {0} to {1}{2}", [
                        escapeHtml(cstr(override.oldValue)),
                        escapeHtml(cstr(override.newValue)),
                        "",
                    ])
                );
            }
        }
        if (!parts.length) return null;
        return renderLabeledValue(sideLabelText(spec), parts.join(" — "));
    }

    function buildEdgeRows(frm, changeMap) {
        const rows = [];
        EDGE_SIDE_SPECS.forEach((spec) => {
            const row = describeEdgeSideChange(frm, spec, changeMap);
            if (row) rows.push(row);
        });
        return rows;
    }

    function parseJsonSafe(raw) {
        if (isBlank(raw)) return null;
        if (typeof raw === "object") return raw;
        try {
            return JSON.parse(raw);
        } catch (error) {
            return null;
        }
    }

    function parseDoubleSides(raw) {
        if (isBlank(raw)) return { kind: "legacy_all" };
        const parsed = parseJsonSafe(raw);
        if (!Array.isArray(parsed)) return { kind: "unknown" };
        const sides = parsed
            .map((item) => cstr(item).trim())
            .filter(Boolean);
        return { kind: "list", sides };
    }

    function formatSideList(sides) {
        if (!sides || !sides.length) return translate("no sides listed");
        return sides
            .map((side) => {
                const spec = EDGE_SIDE_SPECS.find((item) => item.toggle === side);
                return spec ? sideLabelText(spec) : escapeHtml(side);
            })
            .join(", ");
    }

    function formatDoubleSidesValue(parsed) {
        if (parsed.kind === "legacy_all") {
            return translate("all available sides");
        }
        if (parsed.kind === "list") {
            return formatSideList(parsed.sides);
        }
        return translate("sides could not be interpreted");
    }

    function faceLabel(face) {
        const normalized = cstr(face).trim().toLowerCase();
        if (normalized === "front") return translate("front face");
        if (normalized === "back") return translate("back face");
        return translate("face not specified");
    }

    function parseLinerPayload(rawJson, scalars) {
        const parsed = parseJsonSafe(rawJson);
        if (parsed && typeof parsed === "object" && Array.isArray(parsed.liners)) {
            const liners = [];
            parsed.liners.forEach((item, index) => {
                if (!item || typeof item !== "object") return;
                const id = cstr(item.id || item.liner_id || `liner_${index + 1}`).trim();
                liners.push({
                    id,
                    side: cstr(item.side || "").trim(),
                    offset_cm: item.offset_cm,
                    start_cm: item.start_cm,
                    length_cm: item.length_cm,
                });
            });
            return {
                kind: "json",
                width_cm: parsed.width_cm,
                face: parsed.face,
                liners,
            };
        }
        if (scalars && (!isBlank(scalars.side) || !isBlank(scalars.width_cm))) {
            return {
                kind: "legacy",
                width_cm: scalars.width_cm,
                face: null,
                liners: [
                    {
                        id: "liner_1",
                        side: cstr(scalars.side || "").trim(),
                        offset_cm: scalars.offset_cm,
                        start_cm: scalars.start_cm,
                        length_cm: scalars.length_cm,
                    },
                ],
            };
        }
        if (!isBlank(rawJson)) {
            return { kind: "invalid" };
        }
        return { kind: "empty", width_cm: null, face: null, liners: [] };
    }

    function cmFromTo(oldValue, newValue) {
        return formatFromTo(
            formatResultValue(oldValue),
            formatResultValue(newValue),
            "cm"
        );
    }

    function buildDoubleAddonRows(frm, changeMap) {
        if (!canShowActivityChildField(frm, "extra_double")) return { rows: [], mode: null };
        const toggle = changeMap.get("extra_double");
        const sides = changeMap.get("extra_double_reference_sides");
        const rows = [];
        let mode = null;
        const enabledNow = toggle
            ? isTruthyFlag(toggle.newValue)
            : sides
                ? true
                : null;
        const enabledBefore = toggle ? isTruthyFlag(toggle.oldValue) : null;

        if (toggle && valuesDiffer(toggle.oldValue, toggle.newValue)) {
            if (isTruthyFlag(toggle.newValue) && isFalsyFlag(toggle.oldValue)) {
                mode = "added";
            } else if (isFalsyFlag(toggle.newValue) && isTruthyFlag(toggle.oldValue)) {
                mode = "removed";
            }
        }

        if (sides && valuesDiffer(sides.oldValue, sides.newValue) && canShowActivityChildField(frm, "extra_double_reference_sides")) {
            const oldSides = formatDoubleSidesValue(parseDoubleSides(sides.oldValue));
            const newSides = formatDoubleSidesValue(parseDoubleSides(sides.newValue));
            if (mode === "added") {
                rows.push(renderLabeledValue(translate("Sides"), newSides));
            } else if (mode === "removed") {
                rows.push(renderLabeledValue(translate("Previous sides"), oldSides));
            } else {
                mode = mode || "updated";
                rows.push(
                    renderLabeledValue(
                        translate("Sides"),
                        translate("from {0} to {1}{2}", [oldSides, newSides, ""])
                    )
                );
            }
        } else if (mode === "added" || mode === "removed") {
            // Toggle-only: do not invent side lists when Version omitted them.
        }

        if (!mode && !rows.length) return { rows: [], mode: null };
        if (!mode) mode = "updated";
        if (!rows.length) {
            rows.push(
                renderLabeledValue(
                    translate("Double Edge"),
                    mode === "removed" ? translate("disabled") : translate("enabled")
                )
            );
        }
        return { rows, mode, enabledNow, enabledBefore };
    }

    function buildSimpleToggleAddon(frm, fieldname, changeMap) {
        if (!canShowActivityChildField(frm, fieldname)) return { rows: [], mode: null };
        const toggle = changeMap.get(fieldname);
        if (!toggle || !valuesDiffer(toggle.oldValue, toggle.newValue)) {
            return { rows: [], mode: null };
        }
        if (isTruthyFlag(toggle.newValue) && isFalsyFlag(toggle.oldValue)) {
            return {
                rows: [renderLabeledValue(translate("Status"), translate("enabled"))],
                mode: "added",
            };
        }
        if (isFalsyFlag(toggle.newValue) && isTruthyFlag(toggle.oldValue)) {
            return {
                rows: [renderLabeledValue(translate("Status"), translate("disabled"))],
                mode: "removed",
            };
        }
        return { rows: [], mode: null };
    }

    function buildParamAddonRows(frm, changeMap, config) {
        const toggleField = config.toggle;
        const fields = config.fields;
        const visible = fields.some((field) => canShowActivityChildField(frm, field));
        if (!visible) return { rows: [], mode: null };

        const touched = fields.some((field) => {
            const hit = changeMap.get(field);
            return hit && valuesDiffer(hit.oldValue, hit.newValue);
        });
        if (!touched) return { rows: [], mode: null };

        const toggle = changeMap.get(toggleField);
        let mode = "updated";
        if (toggle && valuesDiffer(toggle.oldValue, toggle.newValue)) {
            if (isTruthyFlag(toggle.newValue) && isFalsyFlag(toggle.oldValue)) mode = "added";
            if (isFalsyFlag(toggle.newValue) && isTruthyFlag(toggle.oldValue)) mode = "removed";
        }

        const rows = [];
        config.paramFields.forEach((field) => {
            if (!canShowActivityChildField(frm, field)) return;
            const hit = changeMap.get(field);
            if (!hit || !valuesDiffer(hit.oldValue, hit.newValue)) return;
            if (field.endsWith("_reference_side")) {
                rows.push(
                    renderLabeledValue(
                        translate("Side"),
                        mode === "added"
                            ? escapeHtml(formatSideName(hit.newValue))
                            :                         translate("from {0} to {1}{2}", [
                            escapeHtml(formatSideName(hit.oldValue)),
                            escapeHtml(formatSideName(hit.newValue)),
                            "",
                        ])
                    )
                );
                return;
            }
            const labelKey = field.includes("width")
                ? "Width"
                : field.includes("offset")
                    ? "Offset"
                    : field.includes("start")
                        ? "Start"
                        : field.includes("length")
                            ? "Length"
                            : field;
            if (mode === "added") {
                rows.push(
                    renderLabeledValue(
                        translate(labelKey),
                        `<span class="dco-version-activity__num" dir="ltr">${escapeHtml(
                            formatResultValue(hit.newValue)
                        )}</span> ${escapeHtml(translate("cm"))}`
                    )
                );
            } else if (mode === "removed") {
                rows.push(
                    renderLabeledValue(
                        translate(labelKey),
                        `<span class="dco-version-activity__num" dir="ltr">${escapeHtml(
                            formatResultValue(hit.oldValue)
                        )}</span> ${escapeHtml(translate("cm"))}`
                    )
                );
            } else {
                rows.push(renderLabeledValue(translate(labelKey), cmFromTo(hit.oldValue, hit.newValue)));
            }
        });
        if (!rows.length && (mode === "added" || mode === "removed")) {
            rows.push(
                renderLabeledValue(
                    translate("Status"),
                    mode === "added" ? translate("enabled") : translate("disabled")
                )
            );
        }
        return { rows, mode };
    }

    function formatSideName(side) {
        const spec = EDGE_SIDE_SPECS.find((item) => item.toggle === cstr(side).trim());
        if (spec) return sideLabelText(spec);
        if (side === "edge_break") return translate("Break side");
        if (side === "edge_break_only") return translate("Break-only side");
        return cstr(side) || '""';
    }

    function linerSummaryRows(before, after, mode) {
        const rows = [];
        if (before.kind === "invalid" || after.kind === "invalid") {
            rows.push(
                renderLabeledValue(
                    translate("Liner"),
                    translate("Liner details could not be interpreted from the saved history")
                )
            );
            return rows;
        }
        if (valuesDiffer(before.width_cm, after.width_cm)) {
            if (mode === "added") {
                rows.push(
                    renderLabeledValue(
                        translate("Width"),
                        `<span class="dco-version-activity__num" dir="ltr">${escapeHtml(
                            formatResultValue(after.width_cm)
                        )}</span> ${escapeHtml(translate("cm"))}`
                    )
                );
            } else if (mode !== "removed") {
                rows.push(renderLabeledValue(translate("Width"), cmFromTo(before.width_cm, after.width_cm)));
            }
        } else if (mode === "added" && !isBlank(after.width_cm)) {
            rows.push(
                renderLabeledValue(
                    translate("Width"),
                    `<span class="dco-version-activity__num" dir="ltr">${escapeHtml(
                        formatResultValue(after.width_cm)
                    )}</span> ${escapeHtml(translate("cm"))}`
                )
            );
        }

        if (valuesDiffer(before.face, after.face) || (mode === "added" && after.face)) {
            if (mode === "added") {
                rows.push(renderLabeledValue(translate("Face"), escapeHtml(faceLabel(after.face))));
            } else if (mode !== "removed") {
                rows.push(
                    renderLabeledValue(
                        translate("Face"),
                        translate("from {0} to {1}{2}", [
                            escapeHtml(faceLabel(before.face)),
                            escapeHtml(faceLabel(after.face)),
                            "",
                        ])
                    )
                );
            }
        }

        const beforeById = new Map((before.liners || []).map((item) => [item.id, item]));
        const afterById = new Map((after.liners || []).map((item) => [item.id, item]));
        const ids = Array.from(new Set([...beforeById.keys(), ...afterById.keys()]));
        ids.forEach((id) => {
            const prev = beforeById.get(id);
            const next = afterById.get(id);
            if (!prev && next) {
                rows.push(
                    renderLabeledValue(
                        translate("Liner {0}", [escapeHtml(id)]),
                        translate("added on {0}", [escapeHtml(formatSideName(next.side))])
                    )
                );
                return;
            }
            if (prev && !next) {
                rows.push(
                    renderLabeledValue(
                        translate("Liner {0}", [escapeHtml(id)]),
                        translate("removed from {0}", [escapeHtml(formatSideName(prev.side))])
                    )
                );
                return;
            }
            if (!prev || !next) return;
            const bits = [];
            if (valuesDiffer(prev.side, next.side)) {
                bits.push(
                    translate("side from {0} to {1}{2}", [
                        escapeHtml(formatSideName(prev.side)),
                        escapeHtml(formatSideName(next.side)),
                        "",
                    ])
                );
            }
            ["offset_cm", "start_cm", "length_cm"].forEach((key) => {
                if (!valuesDiffer(prev[key], next[key])) return;
                const label =
                    key === "offset_cm" ? "Offset" : key === "start_cm" ? "Start" : "Length";
                bits.push(
                    `${translate(label)}: ${translate("from {0} to {1}{2}", [
                        ltrNumber(prev[key]),
                        ltrNumber(next[key]),
                        ` ${escapeHtml(translate("cm"))}`,
                    ])}`
                );
            });
            if (bits.length) {
                rows.push(
                    renderLabeledValue(translate("Liner {0}", [escapeHtml(id)]), bits.join(" — "))
                );
            }
        });

        if (!rows.length && mode === "updated") {
            rows.push(
                renderLabeledValue(
                    translate("Liner"),
                    translate("Liner settings were updated")
                )
            );
        }
        return rows;
    }

    function buildLinerAddonRows(frm, changeMap) {
        const touched = LINER_ACTIVITY_FIELDS.some((field) => {
            const hit = changeMap.get(field);
            return hit && valuesDiffer(hit.oldValue, hit.newValue) && canShowActivityChildField(frm, field);
        });
        if (!touched) return { rows: [], mode: null };

        const toggle = changeMap.get("extra_liner");
        let mode = "updated";
        if (toggle && valuesDiffer(toggle.oldValue, toggle.newValue)) {
            if (isTruthyFlag(toggle.newValue) && isFalsyFlag(toggle.oldValue)) mode = "added";
            if (isFalsyFlag(toggle.newValue) && isTruthyFlag(toggle.oldValue)) mode = "removed";
        }

        const jsonHit = changeMap.get("liner_specs_json");
        const widthHit = changeMap.get("liner_width_cm");
        const sideHit = changeMap.get("liner_reference_side");
        const offsetHit = changeMap.get("liner_offset_cm");
        const startHit = changeMap.get("liner_start_cm");
        const lengthHit = changeMap.get("liner_length_cm");

        const before = parseLinerPayload(jsonHit ? jsonHit.oldValue : "", {
            side: sideHit ? sideHit.oldValue : "",
            width_cm: widthHit ? widthHit.oldValue : "",
            offset_cm: offsetHit ? offsetHit.oldValue : "",
            start_cm: startHit ? startHit.oldValue : "",
            length_cm: lengthHit ? lengthHit.oldValue : "",
        });
        const after = parseLinerPayload(jsonHit ? jsonHit.newValue : "", {
            side: sideHit ? sideHit.newValue : "",
            width_cm: widthHit ? widthHit.newValue : "",
            offset_cm: offsetHit ? offsetHit.newValue : "",
            start_cm: startHit ? startHit.newValue : "",
            length_cm: lengthHit ? lengthHit.newValue : "",
        });

        // Prefer JSON when present so legacy scalar mirrors of liner_1 are not duplicated.
        const rows = linerSummaryRows(before, after, mode);
        return { rows, mode };
    }

    function renderSection(title, rows) {
        if (!rows.length) return "";
        return `<div class="dco-version-activity__piece"><div class="dco-version-activity__related">${escapeHtml(
            title
        )}</div>${renderDetailRows(rows)}</div>`;
    }

    function addonTitle(mode, identityText, labels) {
        if (mode === "added") return translate(labels.added, [identityText]);
        if (mode === "removed") return translate(labels.removed, [identityText]);
        return translate(labels.updated, [identityText]);
    }

    function partitionChanges(frm, changes) {
        const changeMap = changesToMap(changes);
        const user = [];
        const derived = [];
        const other = [];
        const claimed = new Set();

        const edgeRows = buildEdgeRows(frm, changeMap);
        EDGE_ACTIVITY_FIELDS.forEach((field) => {
            if (changeMap.has(field)) claimed.add(field);
        });

        const doubleInfo = buildDoubleAddonRows(frm, changeMap);
        DOUBLE_ACTIVITY_FIELDS.forEach((field) => {
            if (changeMap.has(field)) claimed.add(field);
        });
        const fullDoorInfo = buildSimpleToggleAddon(frm, "extra_full_door_double", changeMap);
        FULL_DOOR_DOUBLE_ACTIVITY_FIELDS.forEach((field) => {
            if (changeMap.has(field)) claimed.add(field);
        });
        const linerInfo = buildLinerAddonRows(frm, changeMap);
        LINER_ACTIVITY_FIELDS.forEach((field) => {
            if (changeMap.has(field)) claimed.add(field);
        });
        const backGrooveInfo = buildParamAddonRows(frm, changeMap, {
            toggle: "extra_back_groove",
            fields: BACK_GROOVE_ACTIVITY_FIELDS,
            paramFields: [
                "back_groove_width_cm",
                "back_groove_offset_cm",
                "back_groove_start_cm",
                "back_groove_length_cm",
                "back_groove_reference_side",
            ],
        });
        BACK_GROOVE_ACTIVITY_FIELDS.forEach((field) => {
            if (changeMap.has(field)) claimed.add(field);
        });
        const handleInfo = buildParamAddonRows(frm, changeMap, {
            toggle: "extra_recessed_handle_cutout",
            fields: HANDLE_ACTIVITY_FIELDS,
            paramFields: [
                "recessed_handle_width_cm",
                "recessed_handle_offset_cm",
                "recessed_handle_start_cm",
                "recessed_handle_length_cm",
                "recessed_handle_reference_side",
            ],
        });
        HANDLE_ACTIVITY_FIELDS.forEach((field) => {
            if (changeMap.has(field)) claimed.add(field);
        });

        changeMap.forEach((pair, fieldname) => {
            if (claimed.has(fieldname)) return;
            if (!valuesDiffer(pair.oldValue, pair.newValue)) return;
            const bucket = classifyField(fieldname);
            if (bucket === "edge" || bucket === "addon") return;
            // Piece-level prices stay out of edge/add-on activity; Phase 2 owns costs.
            if (bucket === "financial" || isFinancialLikeField(fieldname)) return;
            if (ACTIVITY_CHILD_ALLOWLIST.includes(fieldname)) {
                if (!canShowActivityChildField(frm, fieldname)) return;
            } else if (!canShowChildField(frm, fieldname)) {
                return;
            }
            const row = changeRow(fieldname, pair.oldValue, pair.newValue);
            if (bucket === "dimension" || bucket === "user") user.push({ fieldname, row, bucket });
            else if (bucket === "derived") derived.push({ fieldname, row, bucket });
            else other.push({ fieldname, row, bucket });
        });

        return {
            user,
            derived,
            other,
            edgeRows,
            addons: {
                double: doubleInfo,
                fullDoor: fullDoorInfo,
                liner: linerInfo,
                backGroove: backGrooveInfo,
                handle: handleInfo,
            },
        };
    }

    function countAddonSections(addons) {
        let count = 0;
        Object.keys(addons || {}).forEach((key) => {
            if (addons[key] && addons[key].mode) count += 1;
        });
        return count;
    }

    function titleForPieceEdit(parts, identityText) {
        const hasDimension = parts.user.some((item) => item.bucket === "dimension");
        const hasUserData = parts.user.some((item) => item.bucket === "user");
        const hasEdges = parts.edgeRows.length > 0;
        const addonCount = countAddonSections(parts.addons);
        const categories =
            (hasDimension || hasUserData ? 1 : 0) + (hasEdges ? 1 : 0) + (addonCount ? 1 : 0);

        if (categories > 1) {
            return translate("Updated data for {0}", [identityText]);
        }
        if (hasDimension) {
            return translate("Updated dimensions for {0}", [identityText]);
        }
        if (hasUserData) {
            return translate("Updated data for {0}", [identityText]);
        }
        if (hasEdges) {
            return translate("Updated edge banding for {0}", [identityText]);
        }
        if (addonCount === 1) {
            if (parts.addons.double.mode) {
                return addonTitle(parts.addons.double.mode, identityText, {
                    added: "Added Double Edge to {0}",
                    removed: "Removed Double Edge from {0}",
                    updated: "Updated Double Edge sides for {0}",
                });
            }
            if (parts.addons.fullDoor.mode) {
                return addonTitle(parts.addons.fullDoor.mode, identityText, {
                    added: "Added Full Door Double to {0}",
                    removed: "Removed Full Door Double from {0}",
                    updated: "Updated Full Door Double for {0}",
                });
            }
            if (parts.addons.liner.mode) {
                return addonTitle(parts.addons.liner.mode, identityText, {
                    added: "Added Liner to {0}",
                    removed: "Removed Liner from {0}",
                    updated: "Updated Liner for {0}",
                });
            }
            if (parts.addons.backGroove.mode) {
                return addonTitle(parts.addons.backGroove.mode, identityText, {
                    added: "Added Back Groove to {0}",
                    removed: "Removed Back Groove from {0}",
                    updated: "Updated Back Groove for {0}",
                });
            }
            if (parts.addons.handle.mode) {
                return addonTitle(parts.addons.handle.mode, identityText, {
                    added: "Added Recessed Handle Cutout to {0}",
                    removed: "Removed Recessed Handle Cutout from {0}",
                    updated: "Updated Recessed Handle Cutout for {0}",
                });
            }
        }
        if (addonCount > 1) {
            return translate("Updated add-ons for {0}", [identityText]);
        }
        return translate("Related calculated updates for {0}", [identityText]);
    }

    function renderPieceEditBlock(frm, rowEntry, owner) {
        // row_changed tuple: [table, row_index, row_name, [[field, old, new], ...]]
        const rowIndex = rowEntry[1];
        const rowName = rowEntry[2];
        const changes = rowEntry[3] || [];
        const identity = resolvePieceIdentity({
            pieceNo: pieceNoFromChangeList(changes),
            rowName,
            rowIndex,
            frm,
        });
        const parts = partitionChanges(frm, changes);
        const addonCount = countAddonSections(parts.addons);
        if (
            !parts.user.length
            && !parts.derived.length
            && !parts.other.length
            && !parts.edgeRows.length
            && !addonCount
        ) {
            return null;
        }
        const identityText = escapeHtml(identityLabel(identity));
        const title = parts.user.length || parts.edgeRows.length || addonCount
            ? titleForPieceEdit(parts, identityText)
            : translate("Related calculated updates for {0}", [identityText]);

        const mixed =
            ((parts.user.length ? 1 : 0) + (parts.edgeRows.length ? 1 : 0) + (addonCount ? 1 : 0)) > 1
            || addonCount > 1;

        const chunks = [];
        if (parts.user.length) {
            const rows = parts.user.map((item) => item.row);
            chunks.push(
                mixed
                    ? renderSection(translate("Dimensions and piece data"), rows)
                    : renderDetailRows(rows)
            );
        }
        if (parts.edgeRows.length) {
            chunks.push(
                mixed
                    ? renderSection(translate("Edge banding"), parts.edgeRows)
                    : renderDetailRows(parts.edgeRows)
            );
        }
        if (parts.addons.double.mode) {
            chunks.push(
                mixed
                    ? renderSection(translate("Double Edge"), parts.addons.double.rows)
                    : renderDetailRows(parts.addons.double.rows)
            );
        }
        if (parts.addons.fullDoor.mode) {
            chunks.push(
                mixed
                    ? renderSection(translate("Full Door Double"), parts.addons.fullDoor.rows)
                    : renderDetailRows(parts.addons.fullDoor.rows)
            );
        }
        if (parts.addons.liner.mode) {
            chunks.push(
                mixed
                    ? renderSection(translate("Liner"), parts.addons.liner.rows)
                    : renderDetailRows(parts.addons.liner.rows)
            );
        }
        if (parts.addons.backGroove.mode) {
            chunks.push(
                mixed
                    ? renderSection(translate("Back Groove"), parts.addons.backGroove.rows)
                    : renderDetailRows(parts.addons.backGroove.rows)
            );
        }
        if (parts.addons.handle.mode) {
            chunks.push(
                mixed
                    ? renderSection(translate("Recessed Handle Cutout"), parts.addons.handle.rows)
                    : renderDetailRows(parts.addons.handle.rows)
            );
        }
        if (parts.derived.length) {
            const rows = [
                `<div class="dco-version-activity__related">${escapeHtml(
                    translate("Related calculated results")
                )}</div>`,
                ...parts.derived.map((item) => item.row),
            ];
            chunks.push(renderDetailRows(rows));
        }
        if (parts.other.length) {
            chunks.push(renderDetailRows(parts.other.map((item) => item.row)));
        }

        const detailsHtml = chunks.join("");
        return {
            identity,
            title,
            detailsHtml,
            html: `<div class="dco-version-activity__piece"><div class="dco-version-activity__subtitle">${title}</div>${detailsHtml}</div>`,
        };
    }

    function sizeSummary(row) {
        if (!row) return null;
        const width = row.width_cm;
        const length = row.length_cm;
        if (isBlank(width) && isBlank(length)) return null;
        // Door convention in activity copy: length × width.
        return translate("{0} × {1} cm", [
            escapeHtml(formatDisplayValue("length_cm", length)),
            escapeHtml(formatDisplayValue("width_cm", width)),
        ]);
    }

    function summarizeAddedEdges(frm, row) {
        if (!row) return [];
        const rows = [];
        EDGE_SIDE_SPECS.forEach((spec) => {
            if (!canShowActivityChildField(frm, spec.toggle)) return;
            if (!isTruthyFlag(row[spec.toggle])) return;
            let text = translate("Edge banding enabled");
            const override = row[spec.override];
            if (!isBlank(override) && canShowActivityChildField(frm, spec.override)) {
                text = translate("selected edge banding {0}", [escapeHtml(cstr(override))]);
            } else {
                text = translate("default edge banding");
            }
            rows.push(renderLabeledValue(sideLabelText(spec), text));
        });
        return rows;
    }

    function summarizeAddedAddons(frm, row) {
        if (!row) return [];
        const chunks = [];
        if (isTruthyFlag(row.extra_double) && canShowActivityChildField(frm, "extra_double")) {
            const sides = canShowActivityChildField(frm, "extra_double_reference_sides")
                ? formatDoubleSidesValue(parseDoubleSides(row.extra_double_reference_sides))
                : "";
            chunks.push(
                sides
                    ? renderLabeledValue(translate("Double Edge"), sides)
                    : renderLabeledValue(translate("Double Edge"), translate("enabled"))
            );
        }
        if (
            isTruthyFlag(row.extra_full_door_double)
            && canShowActivityChildField(frm, "extra_full_door_double")
        ) {
            chunks.push(
                renderLabeledValue(translate("Full Door Double"), translate("enabled"))
            );
        }
        if (isTruthyFlag(row.extra_liner) && canShowActivityChildField(frm, "extra_liner")) {
            const payload = parseLinerPayload(row.liner_specs_json, {
                side: row.liner_reference_side,
                width_cm: row.liner_width_cm,
                offset_cm: row.liner_offset_cm,
                start_cm: row.liner_start_cm,
                length_cm: row.liner_length_cm,
            });
            const bits = [];
            if (!isBlank(payload.width_cm)) {
                bits.push(
                    `${translate("Width")}: <span class="dco-version-activity__num" dir="ltr">${escapeHtml(
                        formatResultValue(payload.width_cm)
                    )}</span> ${escapeHtml(translate("cm"))}`
                );
            }
            if (payload.face) bits.push(`${translate("Face")}: ${escapeHtml(faceLabel(payload.face))}`);
            if ((payload.liners || []).length) {
                bits.push(
                    translate("{0} liner path(s)", [payload.liners.length])
                );
            }
            chunks.push(
                renderLabeledValue(
                    translate("Liner"),
                    bits.length ? bits.join(" — ") : translate("enabled")
                )
            );
        }
        if (isTruthyFlag(row.extra_back_groove) && canShowActivityChildField(frm, "extra_back_groove")) {
            chunks.push(renderLabeledValue(translate("Back Groove"), translate("enabled")));
        }
        if (
            isTruthyFlag(row.extra_recessed_handle_cutout)
            && canShowActivityChildField(frm, "extra_recessed_handle_cutout")
        ) {
            chunks.push(
                renderLabeledValue(translate("Recessed Handle Cutout"), translate("enabled"))
            );
        }
        return chunks;
    }

    function renderAddedBlock(frm, row) {
        const identity = resolvePieceIdentity({
            pieceNo: row && row.piece_no,
            rowName: row && row.name,
            frm,
        });
        const rows = [];
        const size = sizeSummary(row);
        if (size && canShowChildField(frm, "width_cm") && canShowChildField(frm, "length_cm")) {
            rows.push(renderLabeledValue(translate("Size"), size));
        }
        if (!isBlank(row && row.qty) && canShowChildField(frm, "qty")) {
            rows.push(
                renderLabeledValue(
                    fieldLabel("qty"),
                    `<span class="dco-version-activity__num" dir="ltr">${escapeHtml(
                        formatDisplayValue("qty", row.qty)
                    )}</span>`
                )
            );
        }
        if (!isBlank(row && row.piece_type) && canShowChildField(frm, "piece_type")) {
            rows.push(
                renderLabeledValue(
                    fieldLabel("piece_type"),
                    escapeHtml(formatDisplayValue("piece_type", row.piece_type))
                )
            );
        }
        const edgeRows = summarizeAddedEdges(frm, row);
        const addonRows = summarizeAddedAddons(frm, row);
        const title = translate("Added {0}", [escapeHtml(identityLabel(identity))]);
        const chunks = [renderDetailRows(rows)];
        if (edgeRows.length) {
            chunks.push(renderSection(translate("Edge banding"), edgeRows));
        }
        if (addonRows.length) {
            chunks.push(renderSection(translate("Add-ons"), addonRows));
        }
        const detailsHtml = chunks.join("");
        return {
            title,
            detailsHtml,
            html: `<div class="dco-version-activity__piece"><div class="dco-version-activity__subtitle">${title}</div>${detailsHtml}</div>`,
        };
    }

    function renderRemovedBlock(frm, row) {
        // Never resolve deleted piece_no from the live document.
        const identity = resolvePieceIdentity({
            pieceNo: row && row.piece_no,
            rowName: null,
            frm: null,
        });
        const rows = [];
        const size = sizeSummary(row);
        if (size && canShowChildField(frm, "width_cm") && canShowChildField(frm, "length_cm")) {
            rows.push(renderLabeledValue(translate("Previous size"), size));
        }
        if (!isBlank(row && row.qty) && canShowChildField(frm, "qty")) {
            rows.push(
                renderLabeledValue(
                    fieldLabel("qty"),
                    `<span class="dco-version-activity__num" dir="ltr">${escapeHtml(
                        formatDisplayValue("qty", row.qty)
                    )}</span>`
                )
            );
        }
        const title = translate("Removed {0}", [escapeHtml(identityLabel(identity))]);
        const detailsHtml = renderDetailRows(rows);
        return {
            title,
            detailsHtml,
            html: `<div class="dco-version-activity__piece"><div class="dco-version-activity__subtitle">${title}</div>${detailsHtml}</div>`,
        };
    }

    function userLink(user) {
        const frappe = window.frappe;
        if (frappe && frappe.utils && typeof frappe.utils.get_form_link === "function") {
            const info = (frappe.user_info && frappe.user_info(user)) || {};
            const label = escapeHtml(info.fullname || user || "");
            return frappe.utils.get_form_link("User", user, true, label);
        }
        return escapeHtml(user || "");
    }

    function isCurrentUser(user) {
        const frappe = window.frappe;
        if (frappe && frappe.utils && typeof frappe.utils.is_current_user === "function") {
            return frappe.utils.is_current_user(user);
        }
        return false;
    }

    function wrapUserMessage(owner, selfText, otherText) {
        return isCurrentUser(owner) ? selfText : otherText;
    }

    function linkifyHeading(versionDoc, headingText, canOpenVersion) {
        // Make the event title itself the Version link. Never prefix a separate
        // "Version" / «الإصدار» label — that is technical Frappe jargon.
        if (canOpenVersion === false) {
            return headingText;
        }
        const frappe = window.frappe;
        if (!(frappe && frappe.utils && typeof frappe.utils.get_form_link === "function")) {
            return headingText;
        }
        if (!versionDoc || !versionDoc.name) return headingText;
        return frappe.utils.get_form_link("Version", versionDoc.name, true, headingText);
    }

    function activityIcon(name) {
        const frappe = window.frappe;
        if (frappe && frappe.utils && typeof frappe.utils.icon === "function" && name) {
            try {
                return frappe.utils.icon(name, "sm");
            } catch (error) {
                return "";
            }
        }
        return "";
    }

    function formatPlanSettingsCheck(value) {
        return isTruthyFlag(value) ? translate("Enabled") : translate("Not enabled");
    }

    function formatPlanSettingsSelect(kind, value) {
        const raw = cstr(value);
        if (!raw) return translate("empty");
        if (kind === "machine") {
            const key = PLAN_MACHINE_LABELS[raw] || raw;
            return translate(key);
        }
        if (kind === "mode") {
            const key = PLAN_MODE_LABELS[raw] || raw;
            return translate(key);
        }
        return translate(raw);
    }

    function formatPlanSettingsValue(spec, value) {
        if (!spec) return escapeHtml(cstr(value));
        if (spec.kind === "check") {
            return escapeHtml(formatPlanSettingsCheck(value));
        }
        if (spec.kind === "machine" || spec.kind === "mode") {
            return escapeHtml(formatPlanSettingsSelect(spec.kind, value));
        }
        if (isBlank(value)) {
            return escapeHtml(translate("empty"));
        }
        const num = escapeHtml(cstr(value));
        if (spec.kind === "mm") {
            return `<span class="dco-version-activity__num" dir="ltr">${num}</span> ${escapeHtml(
                translate("mm")
            )}`;
        }
        if (spec.kind === "sec") {
            return `<span class="dco-version-activity__num" dir="ltr">${num}</span> ${escapeHtml(
                translate("sec")
            )}`;
        }
        return `<span class="dco-version-activity__num" dir="ltr">${num}</span>`;
    }

    function planSourceLabel(sourceType) {
        const key = PLAN_SOURCE_LABELS[cstr(sourceType)] || null;
        return key ? translate(key) : "";
    }

    function planSettingsEventsFingerprint(events) {
        return (events || [])
            .map((event) => cstr((event && event.event_id) || (event && event.version_name)))
            .filter(Boolean)
            .join("|");
    }

    function getCachedPlanSettingsEvents(frm) {
        const cache = frm && frm[PLAN_SETTINGS_CACHE];
        if (!cache || !frm.doc || cache.orderName !== frm.doc.name) {
            return [];
        }
        return Array.isArray(cache.events) ? cache.events : [];
    }

    function planMetaSubtitle(event) {
        const source = planSourceLabel(event && event.source_type);
        const metaParts = [];
        if (source) metaParts.push(escapeHtml(source));
        if (event && event.plan_name) {
            metaParts.push(
                `<span class="dco-version-activity__num" dir="ltr">${escapeHtml(
                    cstr(event.plan_name)
                )}</span>`
            );
        }
        if (event && event.plan_revision != null && event.plan_revision !== "") {
            metaParts.push(
                `${escapeHtml(translate("Revision"))} <span class="dco-version-activity__num" dir="ltr">${escapeHtml(
                    cstr(event.plan_revision)
                )}</span>`
            );
        }
        return metaParts.length
            ? `<div class="dco-version-activity__subtitle">${metaParts.join(" · ")}</div>`
            : "";
    }

    function buildPlanSettingsChangeRow(change) {
        const fieldname = cstr(change && change.fieldname);
        const spec = PLAN_SETTINGS_FIELD_BY_NAME[fieldname];
        if (!spec) return "";
        const label = escapeHtml(translate(spec.label));
        const oldHtml = formatPlanSettingsValue(spec, change.old_value);
        const newHtml = formatPlanSettingsValue(spec, change.new_value);
        // Unit already embedded in value formatting for mm/sec; empty suffix.
        const text = translate("from {0} to {1}{2}", [oldHtml, newHtml, ""]);
        return `<div class="dco-version-activity__row"><span class="dco-version-activity__label">${label}:</span> <span class="dco-version-activity__value">${text}</span></div>`;
    }

    function buildPlanSettingsActivityHtml(event) {
        if (!event || !Array.isArray(event.changes) || !event.changes.length) {
            return null;
        }
        const rows = event.changes
            .map((change) => buildPlanSettingsChangeRow(change))
            .filter(Boolean);
        if (!rows.length) return null;

        const bodyHtml = `${planMetaSubtitle(event)}<div class="dco-version-activity__details">${rows.join(
            ""
        )}</div>`;

        return wrapActivityCard({
            versionDoc: { name: event.version_name, owner: event.owner },
            headingText: translate("Cutting plan settings were updated"),
            bodyHtml,
            icon: "setting",
            extraClass: "dco-version-plan-settings-activity",
            linkVersion: event.can_open_version !== false,
        });
    }

    function buildPlanLifecycleActivityHtml(event) {
        if (!event || !event.event_type) return null;
        const eventType = cstr(event.event_type);
        let headingText = "";
        let icon = "solid-success";
        let extraClass = "dco-version-plan-lifecycle-activity";
        const detailRows = [];

        if (eventType === "plan_approved") {
            headingText = translate("Cutting plan was approved");
            icon = "solid-success";
            extraClass += " dco-version-plan-approved-activity";
            if (event.approved_by) {
                detailRows.push(
                    `<div class="dco-version-activity__row">${renderLabeledValue(
                        translate("Approved by"),
                        userLink(event.approved_by)
                    )}</div>`
                );
            }
        } else if (eventType === "plan_cancelled") {
            // Neutral when provenance is unknown (order cancel / return-to-draft
            // also write Approved→Cancelled without the auto_invalidate marker).
            headingText = event.neutral
                ? translate("Cutting plan approval ended")
                : translate("Cutting plan approval was cancelled");
            icon = "close";
            extraClass += " dco-version-plan-cancelled-activity";
            if (!event.neutral && event.owner) {
                detailRows.push(
                    `<div class="dco-version-activity__row">${renderLabeledValue(
                        translate("Cancelled by"),
                        userLink(event.owner)
                    )}</div>`
                );
            }
        } else if (eventType === "plan_superseded") {
            headingText = translate("Approved cutting plan was superseded");
            icon = "change";
            extraClass += " dco-version-plan-superseded-activity";
            detailRows.push(
                `<div class="dco-version-activity__row"><span class="dco-version-activity__value">${escapeHtml(
                    translate("This plan is no longer the approved production plan.")
                )}</span></div>`
            );
        } else if (eventType === "plan_auto_invalidated") {
            headingText = translate("Cutting plan approval was invalidated");
            icon = "solid-warning";
            extraClass += " dco-version-plan-auto-invalidated-activity";
            detailRows.push(
                `<div class="dco-version-activity__row"><span class="dco-version-activity__value">${escapeHtml(
                    translate(
                        "Approval was cleared automatically because order inputs no longer match this plan."
                    )
                )}</span></div>`
            );
        } else {
            return null;
        }

        const details = detailRows.length
            ? `<div class="dco-version-activity__details">${detailRows.join("")}</div>`
            : "";
        const bodyHtml = `${planMetaSubtitle(event)}${details}`;

        return wrapActivityCard({
            versionDoc: { name: event.version_name, owner: event.owner },
            headingText,
            bodyHtml,
            icon,
            extraClass,
            linkVersion: event.can_open_version !== false,
        });
    }

    function buildPlanActivityHtml(event) {
        if (!event) return null;
        const eventType = cstr(event.event_type || "plan_settings");
        if (eventType === "plan_settings" || (!event.event_type && event.changes)) {
            return buildPlanSettingsActivityHtml(event);
        }
        return buildPlanLifecycleActivityHtml(event);
    }

    function buildPlanSettingsTimelineItems(frm) {
        const events = getCachedPlanSettingsEvents(frm);
        if (!events.length) return [];
        const items = [];
        const seen = Object.create(null);
        events.forEach((event) => {
            const eventId = cstr(
                (event && event.event_id) ||
                    `${cstr(event && event.version_name)}:${cstr(
                        (event && event.event_type) || "plan_settings"
                    )}`
            );
            if (!eventId || seen[eventId]) return;
            seen[eventId] = true;
            const content = buildPlanActivityHtml(event);
            if (!content) return;
            items.push({
                creation: event.creation,
                content,
            });
        });
        return items;
    }

    function getCachedOperationsEvents(frm) {
        const cache = frm && frm[OPS_CACHE];
        if (!cache || !frm.doc || cache.orderName !== frm.doc.name) {
            return [];
        }
        return Array.isArray(cache.events) ? cache.events : [];
    }

    function operationsEventsFingerprint(events) {
        return (events || [])
            .map((event) => cstr(event && event.event_id))
            .filter(Boolean)
            .join("|");
    }

    function opsDetailValue(details, key) {
        if (!details) return "";
        const value = details[key];
        if (value === null || value === undefined || value === "") return "";
        return cstr(value);
    }

    function buildOperationsActivityHtml(event) {
        if (!event || !event.event_type) return null;
        const eventType = cstr(event.event_type);
        const details = event.details || {};
        const stageLabel =
            cstr(event.department_label || event.stage_type || "").trim() ||
            translate("Production stage");
        const detailRows = [];
        let headingText = "";
        let icon = "organize";
        let extraClass = "dco-version-operations-activity";

        if (eventType === "order_dispatched") {
            headingText = translate("Order was sent to production");
            icon = "shipping";
            const path = opsDetailValue(details, "path");
            if (path) {
                detailRows.push(
                    `<div class="dco-version-activity__row">${renderLabeledValue(
                        translate("Production route"),
                        escapeHtml(path)
                    )}</div>`
                );
            }
            detailRows.push(
                `<div class="dco-version-activity__row">${renderLabeledValue(
                    translate("First stage"),
                    escapeHtml(stageLabel)
                )}</div>`
            );
            const assignee = opsDetailValue(details, "assignee");
            if (assignee) {
                detailRows.push(
                    `<div class="dco-version-activity__row">${renderLabeledValue(
                        translate("Assigned worker"),
                        userLink(assignee)
                    )}</div>`
                );
            }
        } else if (eventType === "stage_started") {
            headingText = translate("Work started on stage {0}", [escapeHtml(stageLabel)]);
            icon = "play";
            const worker =
                opsDetailValue(details, "assigned_to") ||
                opsDetailValue(details, "assignee");
            if (worker) {
                detailRows.push(
                    `<div class="dco-version-activity__row">${renderLabeledValue(
                        translate("Responsible worker"),
                        userLink(worker)
                    )}</div>`
                );
            }
        } else if (eventType === "stage_finished") {
            headingText = translate("Stage {0} was completed", [escapeHtml(stageLabel)]);
            icon = "solid-success";
            const completedQty = opsDetailValue(details, "completed_qty");
            if (completedQty) {
                detailRows.push(
                    `<div class="dco-version-activity__row">${renderLabeledValue(
                        translate("Completed quantity"),
                        escapeHtml(completedQty)
                    )}</div>`
                );
            }
            const nextType = opsDetailValue(details, "next_stage_type");
            if (nextType) {
                detailRows.push(
                    `<div class="dco-version-activity__row">${renderLabeledValue(
                        translate("Next stage"),
                        escapeHtml(nextType)
                    )}</div>`
                );
            }
            if (event.owner) {
                detailRows.push(
                    `<div class="dco-version-activity__row">${renderLabeledValue(
                        translate("Completed by"),
                        userLink(event.owner)
                    )}</div>`
                );
            }
        } else if (eventType === "stage_ready_for_delivery") {
            headingText = translate("Order became ready for delivery");
            icon = "solid-success";
            detailRows.push(
                `<div class="dco-version-activity__row">${renderLabeledValue(
                    translate("Completed stage"),
                    escapeHtml(stageLabel)
                )}</div>`
            );
        } else if (eventType === "stage_handed_off") {
            headingText = translate("Work was handed to the next stage");
            icon = "change";
            detailRows.push(
                `<div class="dco-version-activity__row">${renderLabeledValue(
                    translate("Receiving stage"),
                    escapeHtml(stageLabel)
                )}</div>`
            );
            const assignee = opsDetailValue(details, "assignee");
            if (assignee) {
                detailRows.push(
                    `<div class="dco-version-activity__row">${renderLabeledValue(
                        translate("Receiving worker"),
                        userLink(assignee)
                    )}</div>`
                );
            }
        } else if (eventType === "worker_reassigned") {
            headingText = translate("Responsible worker was changed");
            icon = "assign";
            detailRows.push(
                `<div class="dco-version-activity__row">${renderLabeledValue(
                    translate("Stage"),
                    escapeHtml(stageLabel)
                )}</div>`
            );
            const previous = opsDetailValue(details, "previous_assignee");
            const next = opsDetailValue(details, "assignee");
            if (previous || next) {
                detailRows.push(
                    `<div class="dco-version-activity__row"><span class="dco-version-activity__value">${translate(
                        "from {0} to {1}{2}",
                        [
                            previous ? userLink(previous) : escapeHtml(translate("empty")),
                            next ? userLink(next) : escapeHtml(translate("empty")),
                            "",
                        ]
                    )}</span></div>`
                );
            }
        } else if (eventType === "stage_reverted") {
            headingText = translate("Work was returned to an earlier stage");
            icon = "reply";
            detailRows.push(
                `<div class="dco-version-activity__row">${renderLabeledValue(
                    translate("Stage"),
                    escapeHtml(stageLabel)
                )}</div>`
            );
            const reason = opsDetailValue(details, "reason");
            if (reason) {
                detailRows.push(
                    `<div class="dco-version-activity__row">${renderLabeledValue(
                        translate("Reason"),
                        escapeHtml(reason)
                    )}</div>`
                );
            }
        } else if (eventType === "stage_cancelled") {
            headingText = translate("Production stage was cancelled");
            icon = "close";
            detailRows.push(
                `<div class="dco-version-activity__row">${renderLabeledValue(
                    translate("Stage"),
                    escapeHtml(stageLabel)
                )}</div>`
            );
            const reason = opsDetailValue(details, "reason");
            if (reason) {
                detailRows.push(
                    `<div class="dco-version-activity__row">${renderLabeledValue(
                        translate("Reason"),
                        escapeHtml(reason)
                    )}</div>`
                );
            }
        } else if (eventType === "stage_paused") {
            headingText = translate("Stage {0} was paused", [escapeHtml(stageLabel)]);
            icon = "pause";
        } else if (eventType === "stage_resumed") {
            headingText = translate("Stage {0} was resumed", [escapeHtml(stageLabel)]);
            icon = "play";
        } else if (eventType === "stage_created") {
            headingText = translate("Production stage {0} was created", [
                escapeHtml(stageLabel),
            ]);
            icon = "add";
        } else {
            return null;
        }

        const detailsHtml = detailRows.length
            ? `<div class="dco-version-activity__details">${detailRows.join("")}</div>`
            : "";
        return wrapActivityCard({
            versionDoc: { name: null, owner: event.owner },
            headingText,
            bodyHtml: detailsHtml,
            icon,
            extraClass,
            linkVersion: false,
        });
    }

    function buildOperationsTimelineItems(frm) {
        const events = getCachedOperationsEvents(frm);
        if (!events.length) return [];
        const items = [];
        const seen = Object.create(null);
        events.forEach((event) => {
            const eventId = cstr(event && event.event_id);
            if (!eventId || seen[eventId]) return;
            seen[eventId] = true;
            const content = buildOperationsActivityHtml(event);
            if (!content) return;
            items.push({
                creation: event.creation,
                content,
            });
        });
        return items;
    }

    function ensureOperationsActivity(frm, options) {
        const isNew =
            frm && typeof frm.is_new === "function" ? Boolean(frm.is_new()) : false;
        if (!frm || frm.doctype !== DOCTYPE || !frm.doc || isNew) {
            return;
        }
        const orderName = cstr(frm.doc.name);
        if (!orderName) return;

        const force = Boolean(options && options.force);
        const cache = frm[OPS_CACHE];
        if (
            !force
            && cache
            && cache.orderName === orderName
            && Array.isArray(cache.events)
            && Date.now() - (cache.fetchedAt || 0) < 15000
        ) {
            return;
        }

        const inflight = frm[OPS_INFLIGHT];
        if (inflight && inflight.orderName === orderName) {
            return;
        }

        const frappe = window.frappe;
        if (!(frappe && typeof frappe.call === "function")) {
            return;
        }

        const requestId = (frm[OPS_REQ] = (frm[OPS_REQ] || 0) + 1);
        frm[OPS_INFLIGHT] = { orderName, requestId };

        frappe.call({
            method: OPS_METHOD,
            args: {
                order_name: orderName,
                limit: OPS_LIMIT,
            },
            freeze: false,
            callback(response) {
                if (frm[OPS_REQ] !== requestId) {
                    return;
                }
                if (!frm.doc || cstr(frm.doc.name) !== orderName) {
                    return;
                }
                frm[OPS_INFLIGHT] = null;
                const payload = (response && response.message) || {};
                const events = Array.isArray(payload.events) ? payload.events : [];
                const previous = getCachedOperationsEvents(frm);
                const nextFingerprint = operationsEventsFingerprint(events);
                const prevFingerprint = operationsEventsFingerprint(previous);
                frm[OPS_CACHE] = {
                    orderName,
                    events,
                    fetchedAt: Date.now(),
                };
                if (nextFingerprint !== prevFingerprint) {
                    refreshTimelineOnce(frm);
                } else if (!previous.length && events.length) {
                    refreshTimelineOnce(frm);
                }
            },
            error() {
                if (frm[OPS_REQ] === requestId) {
                    frm[OPS_INFLIGHT] = null;
                }
            },
        });
    }

    function refreshTimelineOnce(frm) {
        if (!(frm && frm.timeline && typeof frm.timeline.refresh === "function")) {
            return;
        }
        if (frm[REFRESH_GUARD]) return;
        frm[REFRESH_GUARD] = true;
        try {
            frm.timeline.refresh();
        } finally {
            frm[REFRESH_GUARD] = false;
        }
    }

    function ensurePlanSettingsActivity(frm, options) {
        const isNew =
            frm && typeof frm.is_new === "function" ? Boolean(frm.is_new()) : false;
        if (!frm || frm.doctype !== DOCTYPE || !frm.doc || isNew) {
            return;
        }
        const orderName = cstr(frm.doc.name);
        if (!orderName) return;

        const force = Boolean(options && options.force);
        const cache = frm[PLAN_SETTINGS_CACHE];
        if (
            !force
            && cache
            && cache.orderName === orderName
            && Array.isArray(cache.events)
            && Date.now() - (cache.fetchedAt || 0) < 15000
        ) {
            return;
        }

        const inflight = frm[PLAN_SETTINGS_INFLIGHT];
        if (inflight && inflight.orderName === orderName) {
            return;
        }

        const frappe = window.frappe;
        if (!(frappe && typeof frappe.call === "function")) {
            return;
        }

        const requestId = (frm[PLAN_SETTINGS_REQ] = (frm[PLAN_SETTINGS_REQ] || 0) + 1);
        frm[PLAN_SETTINGS_INFLIGHT] = { orderName, requestId };

        frappe.call({
            method: PLAN_SETTINGS_METHOD,
            args: {
                order_name: orderName,
                limit: PLAN_SETTINGS_LIMIT,
            },
            freeze: false,
            callback(response) {
                if (frm[PLAN_SETTINGS_REQ] !== requestId) {
                    return;
                }
                if (!frm.doc || cstr(frm.doc.name) !== orderName) {
                    return;
                }
                frm[PLAN_SETTINGS_INFLIGHT] = null;
                const payload = (response && response.message) || {};
                const events = Array.isArray(payload.events) ? payload.events : [];
                const previous = getCachedPlanSettingsEvents(frm);
                const nextFingerprint = planSettingsEventsFingerprint(events);
                const prevFingerprint = planSettingsEventsFingerprint(previous);
                frm[PLAN_SETTINGS_CACHE] = {
                    orderName,
                    events,
                    fetchedAt: Date.now(),
                };
                if (nextFingerprint !== prevFingerprint) {
                    refreshTimelineOnce(frm);
                } else if (!previous.length && events.length) {
                    refreshTimelineOnce(frm);
                }
            },
            error() {
                if (frm[PLAN_SETTINGS_REQ] === requestId) {
                    frm[PLAN_SETTINGS_INFLIGHT] = null;
                }
            },
        });
    }

    function wrapActivityCard(options) {
        const heading = linkifyHeading(
            options.versionDoc,
            options.headingText,
            options.linkVersion
        );
        const iconHtml = activityIcon(options.icon);
        // Timestamp is owned by Frappe's get_timeline_item(); relocateAdapterTimestamp
        // moves that real DOM node into the card footer (keeps .frappe-timestamp live).
        return `<div class="dco-version-activity dco-version-activity--card ${options.extraClass || ""}" data-dco-activity-card="1"><div class="dco-version-activity__heading"><span class="dco-version-activity__icon" aria-hidden="true">${iconHtml}</span><span class="dco-version-activity__title">${heading}</span></div>${options.bodyHtml || ""}</div>`;
    }

    function directChildByClass(parent, className) {
        if (!parent || !parent.children) return null;
        return Array.prototype.find.call(parent.children, (child) => {
            return child && child.classList && child.classList.contains(className);
        }) || null;
    }

    function lastDirectChildSpan(parent) {
        if (!parent || !parent.children) return null;
        let found = null;
        Array.prototype.forEach.call(parent.children, (child) => {
            if (child && String(child.tagName || "").toUpperCase() === "SPAN") {
                found = child;
            }
        });
        return found;
    }

    /**
     * Move Frappe's appended timestamp node into the adapter card footer.
     * Prefer relocating the real `.frappe-timestamp` element so relative refresh
     * and hover title keep working. Never parse/escape that HTML as text.
     */
    function relocateAdapterTimestamp(timelineItemEl) {
        const itemEl = timelineItemEl && timelineItemEl.jquery
            ? timelineItemEl.get(0)
            : timelineItemEl;
        if (!itemEl || !itemEl.children) return false;

        const content = directChildByClass(itemEl, "timeline-content");
        if (!content) return false;
        const card = directChildByClass(content, "dco-version-activity--card");
        if (!card) return false;
        if (directChildByClass(card, "dco-version-activity__footer")) return false;

        const stampWrap = lastDirectChildSpan(content);
        if (!stampWrap || stampWrap === card) return false;
        // Guard: only consume the sibling Frappe appended after our card content.
        if (stampWrap.parentNode !== content) return false;

        const doc = itemEl.ownerDocument || (typeof document !== "undefined" ? document : null);
        if (!doc || typeof doc.createElement !== "function") return false;

        const footer = doc.createElement("div");
        footer.className = "dco-version-activity__footer";

        const clock = activityIcon("clock");
        if (clock) {
            const iconWrap = doc.createElement("span");
            iconWrap.className = "dco-version-activity__footer-icon";
            iconWrap.setAttribute("aria-hidden", "true");
            iconWrap.innerHTML = clock;
            footer.appendChild(iconWrap);
        }

        const liveTs = stampWrap.querySelector
            ? stampWrap.querySelector(".frappe-timestamp")
            : null;
        if (liveTs) {
            footer.appendChild(liveTs);
        } else {
            const raw = String(stampWrap.textContent || "").replace(/^\s*·\s*/, "").trim();
            if (!raw) {
                if (stampWrap.parentNode) stampWrap.parentNode.removeChild(stampWrap);
                return false;
            }
            const timeEl = doc.createElement("span");
            timeEl.className = "dco-version-activity__footer-time";
            timeEl.textContent = raw;
            footer.appendChild(timeEl);
        }

        if (stampWrap.parentNode) stampWrap.parentNode.removeChild(stampWrap);
        card.appendChild(footer);
        return true;
    }

    function bindTimelineItemEnhancer(timeline) {
        if (!timeline || typeof timeline.get_timeline_item !== "function") return false;
        if (timeline[ITEM_BIND_FLAG]) return true;
        const original = timeline.get_timeline_item.bind(timeline);
        timeline.get_timeline_item = function dcoGetTimelineItem(item) {
            const timelineItem = original(item);
            try {
                relocateAdapterTimestamp(timelineItem);
            } catch (error) {
                // Presentation only — never break Frappe timeline rendering.
            }
            return timelineItem;
        };
        timeline[ITEM_BIND_FLAG] = true;
        return true;
    }

    function buildPieceActivityHtml(versionDoc, frm, data) {
        // `pieces` may be schema-hidden while child diffs remain visible in Frappe's
        // default row_changed path. Do not drop the whole adapter on table.hidden.
        const editBlocks = [];
        (data.row_changed || []).forEach((entry) => {
            if (!entry || entry[0] !== PIECES_TABLE) return;
            const block = renderPieceEditBlock(frm, entry, versionDoc.owner);
            if (block) editBlocks.push(block);
        });
        const addedBlocks = (data.added || [])
            .filter((entry) => entry && entry[0] === PIECES_TABLE)
            .map((entry) => renderAddedBlock(frm, entry[1]))
            .filter(Boolean);
        const removedBlocks = (data.removed || [])
            .filter((entry) => entry && entry[0] === PIECES_TABLE)
            .map((entry) => renderRemovedBlock(frm, entry[1]))
            .filter(Boolean);

        if (!editBlocks.length && !addedBlocks.length && !removedBlocks.length) {
            return null;
        }

        const editCount = editBlocks.length;
        const onlyEdits = editCount && !addedBlocks.length && !removedBlocks.length;
        let headingText;
        let bodyBlocks;
        let icon = "pencil";

        if (onlyEdits && editCount === 1) {
            headingText = editBlocks[0].title;
            bodyBlocks = [editBlocks[0].detailsHtml];
            icon = "pencil";
        } else if (onlyEdits && editCount > 1) {
            headingText = translate("Updated data for {0} door pieces", [editCount]);
            bodyBlocks = editBlocks.map((block) => block.html);
            icon = "pencil";
        } else if (addedBlocks.length === 1 && !editCount && !removedBlocks.length) {
            headingText = addedBlocks[0].title;
            bodyBlocks = [addedBlocks[0].detailsHtml];
            icon = "plus";
        } else if (removedBlocks.length === 1 && !editCount && !addedBlocks.length) {
            headingText = removedBlocks[0].title;
            bodyBlocks = [removedBlocks[0].detailsHtml];
            icon = "trash";
        } else if (addedBlocks.length && !editCount && !removedBlocks.length) {
            headingText = translate("Added door pieces");
            bodyBlocks = addedBlocks.map((block) => block.html);
            icon = "plus";
        } else if (removedBlocks.length && !editCount && !addedBlocks.length) {
            headingText = translate("Removed door pieces");
            bodyBlocks = removedBlocks.map((block) => block.html);
            icon = "trash";
        } else {
            headingText = translate("Updated door pieces");
            bodyBlocks = [
                ...editBlocks.map((block) => block.html),
                ...addedBlocks.map((block) => block.html),
                ...removedBlocks.map((block) => block.html),
            ];
            icon = "pencil";
        }

        return wrapActivityCard({
            versionDoc,
            headingText,
            bodyHtml: bodyBlocks.join(""),
            icon,
            extraClass: "dco-version-piece-activity",
        });
    }

    function buildPieceContentsForVersion(versionDoc, frm) {
        const data = parseVersionData(versionDoc);
        if (!data) return [];
        const html = buildPieceActivityHtml(versionDoc, frm, data);
        return html ? [html] : [];
    }

    function augmentVersionTimeline(timeline, originalFn) {
        if (!timeline || typeof originalFn !== "function") {
            return typeof originalFn === "function" ? originalFn() : [];
        }
        const frm = timeline.frm;
        const versions = (timeline.doc_info && timeline.doc_info.versions) || [];
        if (!(frm && frm.doctype === DOCTYPE)) {
            return originalFn();
        }
        // Plan-settings / operations events can exist even when the order itself
        // has no Version rows yet — still merge them after the base timeline.
        if (!versions.length) {
            return (originalFn() || [])
                .concat(buildPlanSettingsTimelineItems(frm))
                .concat(buildOperationsTimelineItems(frm));
        }

        const adapterItems = [];
        const filteredVersions = versions.map((version) => {
            const data = parseVersionData(version);
            if (!data) return version;

            const pieceContents = buildPieceContentsForVersion(version, frm);
            const defaultEdge = buildDefaultEdgeTypeMessage(version, frm, data);
            const operational = buildOperationalResultMessage(version, frm, data);
            const financial = buildFinancialResultMessage(version, frm, data);

            // Keep Frappe's native timestamp path (get_timeline_item appends
            // comment_when / absolute datetime). relocateAdapterTimestamp moves
            // that real node into the card footer — do not hide_timestamp here.
            pieceContents.forEach((content) => {
                adapterItems.push({
                    creation: version.creation,
                    content,
                });
            });
            if (defaultEdge.html) {
                adapterItems.push({
                    creation: version.creation,
                    content: defaultEdge.html,
                });
            }
            if (operational.html) {
                adapterItems.push({
                    creation: version.creation,
                    content: operational.html,
                });
            }
            if (financial.html) {
                adapterItems.push({
                    creation: version.creation,
                    content: financial.html,
                });
            }

            // Plan approval pointer + factory tracking fields are presented from
            // plan Versions / Production Stage Events / lifecycle Comments.
            // Strip raw technical diffs so sync_order_status / set_order_tracking
            // do not appear as manual user actions.
            const claimedParentFields = []
                .concat(defaultEdge.claimed || [])
                .concat(operational.claimed || [])
                .concat(financial.claimed || [])
                .concat([
                    "approved_plan",
                    "drawing_dxf_status",
                    "status",
                    "department_status",
                    "current_assignee",
                    "current_department",
                    "current_production_stage",
                    "production_path",
                    "cancellation_snapshot",
                ]);
            const stripped = stripAdaptedPresentationFields(data, claimedParentFields);
            if (!dataHasVisibleDiff(stripped)) {
                // Keep a stub version object so original builder can no-op safely.
                return Object.assign({}, version, {
                    data: JSON.stringify({
                        changed: [],
                        added: [],
                        removed: [],
                        row_changed: [],
                    }),
                });
            }
            return Object.assign({}, version, { data: JSON.stringify(stripped) });
        });

        const docInfo = timeline.doc_info;
        const previous = docInfo.versions;
        let baseItems = [];
        docInfo.versions = filteredVersions;
        try {
            baseItems = originalFn() || [];
        } finally {
            docInfo.versions = previous;
        }

        // Same-creation items stay distinct; FormTimeline sorts by creation.
        // Plan-settings events use original Cutting Plan Version.creation.
        // Operations events use Production Stage Event.event_time.
        const planItems = buildPlanSettingsTimelineItems(frm);
        const opsItems = buildOperationsTimelineItems(frm);
        return baseItems.concat(adapterItems).concat(planItems).concat(opsItems);
    }

    function mount(frm) {
        if (!frm || frm.doctype !== DOCTYPE) return false;
        const timeline = frm.timeline;
        if (!timeline || typeof timeline.get_version_timeline_contents !== "function") {
            return false;
        }
        if (timeline[BIND_FLAG]) {
            bindTimelineItemEnhancer(timeline);
            ensurePlanSettingsActivity(frm);
            ensureOperationsActivity(frm);
            return true;
        }

        const original = timeline.get_version_timeline_contents.bind(timeline);
        timeline.get_version_timeline_contents = function dcoPieceVersionTimelineContents() {
            return augmentVersionTimeline(this, original);
        };
        bindTimelineItemEnhancer(timeline);
        timeline[BIND_FLAG] = true;

        if (typeof timeline.refresh === "function" && !frm[REFRESH_GUARD]) {
            frm[REFRESH_GUARD] = true;
            try {
                timeline.refresh();
            } finally {
                frm[REFRESH_GUARD] = false;
            }
        }
        ensurePlanSettingsActivity(frm);
        ensureOperationsActivity(frm);
        return true;
    }

    function isMounted(frm) {
        return Boolean(frm && frm.timeline && frm.timeline[BIND_FLAG]);
    }

    const api = Object.freeze({
        DOCTYPE,
        CHILD_DOCTYPE,
        PIECES_TABLE,
        USER_FIELDS,
        DERIVED_FIELDS,
        EDGE_ACTIVITY_FIELDS,
        ADDON_ACTIVITY_FIELDS,
        ACTIVITY_CHILD_ALLOWLIST,
        OPERATIONAL_RESULT_FIELDS,
        FINANCIAL_RESULT_FIELDS,
        PLAN_SETTINGS_ACTIVITY_FIELDS,
        PLAN_SETTINGS_METHOD,
        OPS_METHOD,
        parseVersionData,
        stripPiecesFromData,
        stripClaimedParentChanges,
        stripAdaptedPresentationFields,
        resolvePieceIdentity,
        buildPieceContentsForVersion,
        buildPieceActivityHtml,
        buildDefaultEdgeTypeMessage,
        buildOperationalResultMessage,
        buildFinancialResultMessage,
        buildPlanSettingsActivityHtml,
        buildPlanLifecycleActivityHtml,
        buildPlanActivityHtml,
        buildPlanSettingsTimelineItems,
        ensurePlanSettingsActivity,
        buildOperationsActivityHtml,
        buildOperationsTimelineItems,
        ensureOperationsActivity,
        wrapActivityCard,
        relocateAdapterTimestamp,
        bindTimelineItemEnhancer,
        augmentVersionTimeline,
        mount,
        isMounted,
        escapeHtml,
        canShowChildField,
        canShowActivityChildField,
        canShowParentField,
        canShowFinancialField,
        canViewCosts,
    });

    window.AlmdinaDcoVersionTimelineAdapter = api;

    frappe.ui.form.on(DOCTYPE, {
        onload_post_render(frm) {
            mount(frm);
        },
        refresh(frm) {
            // Drop stale plan-settings / operations caches when navigating orders.
            const planCache = frm && frm[PLAN_SETTINGS_CACHE];
            if (planCache && frm.doc && planCache.orderName !== frm.doc.name) {
                frm[PLAN_SETTINGS_CACHE] = null;
                frm[PLAN_SETTINGS_INFLIGHT] = null;
            }
            const opsCache = frm && frm[OPS_CACHE];
            if (opsCache && frm.doc && opsCache.orderName !== frm.doc.name) {
                frm[OPS_CACHE] = null;
                frm[OPS_INFLIGHT] = null;
            }
            mount(frm);
        },
        timeline_refresh(frm) {
            // Footer may rebuild the timeline instance; remount without forcing a loop.
            if (frm && frm.timeline && !frm.timeline[BIND_FLAG]) {
                mount(frm);
            } else {
                // Soft force: pick up new Cutting Plan Versions / PSE rows after
                // saves without clearing comments; fingerprint guards block loops.
                ensurePlanSettingsActivity(frm, { force: true });
                ensureOperationsActivity(frm, { force: true });
            }
        },
    });
})();
