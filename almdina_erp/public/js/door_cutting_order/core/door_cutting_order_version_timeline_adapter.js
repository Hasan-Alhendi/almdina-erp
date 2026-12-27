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
     * Phase 4.1 adds category filters + historical load-more for plan/ops sources
     * without replacing Frappe communications pagination.
     */
    const DOCTYPE = "Door Cutting Order";
    const CHILD_DOCTYPE = "Door Cutting Order Detail";
    const PIECES_TABLE = "pieces";
    const BIND_FLAG = "_dcoPieceVersionAdapterBound";
    const ITEM_BIND_FLAG = "_dcoPieceVersionAdapterItemBound";
    const PREPARE_BIND_FLAG = "_dcoActivityPrepareBound";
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
    const ORDER_VERSION_CACHE = "_dcoOrderVersionActivityCache";
    const ORDER_VERSION_INFLIGHT = "_dcoOrderVersionActivityInflight";
    const ORDER_VERSION_REQ = "_dcoOrderVersionActivityReqId";
    const ORDER_VERSION_METHOD =
        "almdina_erp.almdina_erp.services.order_version_activity_service.get_order_version_activity";
    const ORDER_VERSION_LIMIT = 25;
    const ACTIVITY_FILTER_STATE = "_dcoActivityFilterState";
    const ACTIVITY_UI_FLAG = "_dcoActivityFilterUiBound";
    const ACTIVITY_USER_LABELS = "_dcoActivityUserLabels";
    const CATEGORY_SEEK_MAX_ROUNDS = 4;
    const DETAILS_COLLAPSE_THRESHOLD = 3;

    const CAT_ALL = "all";
    const CAT_PIECES = "pieces";
    const CAT_EDGE_ADDONS = "edge_addons";
    const CAT_CALC_COST = "calc_cost";
    const CAT_PLANS = "plans";
    const CAT_PRODUCTION = "production";
    const CAT_COMMENTS = "comments";

    const ACTIVITY_FILTERS = Object.freeze([
        { id: CAT_ALL, label: "All activity" },
        { id: CAT_PIECES, label: "Doors" },
        { id: CAT_EDGE_ADDONS, label: "Edge banding and add-ons" },
        { id: CAT_CALC_COST, label: "Calculation and cost" },
        { id: CAT_PLANS, label: "Cutting plans" },
        { id: CAT_PRODUCTION, label: "Production" },
        { id: CAT_COMMENTS, label: "Comments and messages" },
    ]);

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

    // Direct financial inputs. Historical Versions may still also carry totals.
    const FINANCIAL_INPUT_FIELDS = Object.freeze([
        { fieldname: "board_rate_usd", label: "Board price", unit: "USD" },
        { fieldname: "cutting_cost_per_board_usd", label: "Cutting charge / board", unit: "USD" },
    ]);
    const CHILD_FINANCIAL_INPUT_FIELDS = Object.freeze([
        "special_shape_custom_unit_price_usd",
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
        special_shape_custom_unit_price_usd: "Approved Special Unit Price USD",
        clipped_corner_edge_price_usd: "Clipped Corner Edge Banding Price USD",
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

    function buildGroupedResultHtml(versionDoc, headingText, rows, icon, extraClass, meta) {
        if (!rows.length) return null;
        return wrapActivityCard({
            versionDoc,
            headingText: escapeHtml(headingText),
            bodyHtml: renderDetailRows(rows),
            icon,
            extraClass: extraClass || "dco-version-result-activity",
            categories: (meta && meta.categories) || [CAT_CALC_COST],
            eventId: (meta && meta.eventId) || "",
        });
    }

    function buildOperationalResultMessage(versionDoc, frm, data) {
        const collected = collectGroupedChanges(data, OPERATIONAL_RESULT_FIELDS, (fieldname) =>
            canShowParentField(frm, fieldname)
        );
        if (!collected.rows.length) {
            return { html: null, claimed: [] };
        }
        const eventId = `dco-version:${cstr(versionDoc.name)}:calc`;
        return {
            html: buildGroupedResultHtml(
                versionDoc,
                translate("Order calculation results were updated"),
                collected.rows,
                "calculator",
                "dco-version-result-activity",
                { categories: [CAT_CALC_COST], eventId }
            ),
            claimed: collected.claimed,
            categories: [CAT_CALC_COST],
            event_id: eventId,
        };
    }

    function buildFinancialResultMessage(versionDoc, frm, data) {
        const collected = collectGroupedChanges(data, FINANCIAL_RESULT_FIELDS, (fieldname) =>
            canShowFinancialField(frm, fieldname)
        );
        if (!collected.rows.length) {
            return { html: null, claimed: [] };
        }
        const eventId = `dco-version:${cstr(versionDoc.name)}:cost`;
        return {
            html: buildGroupedResultHtml(
                versionDoc,
                translate("Order cost results were updated"),
                collected.rows,
                "receipt",
                "dco-version-result-activity",
                { categories: [CAT_CALC_COST], eventId }
            ),
            claimed: collected.claimed,
            categories: [CAT_CALC_COST],
            event_id: eventId,
        };
    }

    function buildFinancialInputMessage(versionDoc, frm, data) {
        const collected = collectGroupedChanges(data, FINANCIAL_INPUT_FIELDS, (fieldname) =>
            canShowFinancialField(frm, fieldname)
        );
        if (!collected.rows.length) {
            return { html: null, claimed: [] };
        }
        const eventId = `dco-version:${cstr(versionDoc.name)}:cost-input`;
        return {
            html: buildGroupedResultHtml(
                versionDoc,
                translate("Order cost inputs were updated"),
                collected.rows,
                "receipt",
                "dco-version-result-activity",
                { categories: [CAT_CALC_COST], eventId }
            ),
            claimed: collected.claimed,
            categories: [CAT_CALC_COST],
            event_id: eventId,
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
            html: wrapActivityCard({
                versionDoc,
                headingText: translate("Order default edge banding was changed"),
                bodyHtml: `<div class="dco-version-activity__details">${rows
                    .map((row) => `<div class="dco-version-activity__row">${row}</div>`)
                    .join("")}</div>`,
                icon: "pencil",
                extraClass: "dco-version-edge-default-activity",
                categories: [CAT_EDGE_ADDONS],
                eventId: `dco-version:${cstr(versionDoc.name)}:default_edge`,
                linkVersion: true,
            }),
            claimed: ["default_edge_type"],
            categories: [CAT_EDGE_ADDONS],
            event_id: `dco-version:${cstr(versionDoc.name)}:default_edge`,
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
            // Calculated piece prices stay out; direct financial inputs are shown
            // only with view_costs.
            if (CHILD_FINANCIAL_INPUT_FIELDS.includes(fieldname)) {
                if (!canViewCosts(frm)) return;
            } else if (bucket === "financial" || isFinancialLikeField(fieldname)) {
                return;
            } else if (ACTIVITY_CHILD_ALLOWLIST.includes(fieldname)) {
                if (!canShowActivityChildField(frm, fieldname)) return;
            } else if (!canShowChildField(frm, fieldname)) {
                return;
            }
            const row = changeRow(fieldname, pair.oldValue, pair.newValue);
            if (CHILD_FINANCIAL_INPUT_FIELDS.includes(fieldname)) {
                other.push({ fieldname, row, bucket: "financial" });
            } else if (bucket === "dimension" || bucket === "user") user.push({ fieldname, row, bucket });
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

    function looksLikeEmail(value) {
        return String(value || "").includes("@");
    }

    function rememberActivityUserLabels(frm, labels) {
        if (!labels || typeof labels !== "object") return;
        const orderName = frm && frm.doc ? cstr(frm.doc.name) : "";
        if (!frm[ACTIVITY_USER_LABELS] || frm[ACTIVITY_USER_LABELS].orderName !== orderName) {
            frm[ACTIVITY_USER_LABELS] = { orderName, map: Object.create(null) };
        }
        const map = frm[ACTIVITY_USER_LABELS].map;
        const bootMap = Object.create(null);
        Object.keys(labels).forEach((userId) => {
            const id = cstr(userId);
            const label = cstr(labels[userId]).trim();
            if (!id || !label || looksLikeEmail(label)) return;
            map[id] = label;
            bootMap[id] = { fullname: label, email: id };
        });
        if (!Object.keys(bootMap).length) return;
        const frappe = window.frappe;
        if (frappe && typeof frappe.update_user_info === "function") {
            frappe.update_user_info(bootMap);
        } else if (frappe) {
            frappe.boot = frappe.boot || {};
            frappe.boot.user_info = Object.assign({}, frappe.boot.user_info || {}, bootMap);
        }
        // Labels may arrive after cards were rendered — refresh footer names only.
        refreshActivityFooterActors(frm);
    }

    function docInfoUserFullName(frm, userId) {
        const id = cstr(userId);
        if (!id) return "";
        const docInfo = frm && frm.timeline && frm.timeline.doc_info;
        const info = docInfo && docInfo.user_info && docInfo.user_info[id];
        if (!info) return "";
        return cstr(info.fullname || info.full_name || "").trim();
    }

    function resolveUserDisplayName(user, frm) {
        const id = cstr(user).trim();
        if (!id) return translate("Unknown user");

        const orderName = frm && frm.doc ? cstr(frm.doc.name) : "";
        const cached =
            frm
            && frm[ACTIVITY_USER_LABELS]
            && frm[ACTIVITY_USER_LABELS].orderName === orderName
            && frm[ACTIVITY_USER_LABELS].map
                ? cstr(frm[ACTIVITY_USER_LABELS].map[id] || "").trim()
                : "";
        if (cached && !looksLikeEmail(cached)) return cached;

        const fromDocInfo = docInfoUserFullName(frm, id);
        if (fromDocInfo && fromDocInfo !== id && !looksLikeEmail(fromDocInfo)) {
            return fromDocInfo;
        }

        const frappe = window.frappe;
        if (frappe && frappe.user && typeof frappe.user.full_name === "function") {
            const fromUser = cstr(frappe.user.full_name(id) || "").trim();
            if (fromUser && fromUser !== id && !looksLikeEmail(fromUser)) {
                return fromUser;
            }
        }
        if (frappe && typeof frappe.user_info === "function") {
            const info = frappe.user_info(id) || {};
            const fromInfo = cstr(info.fullname || info.full_name || "").trim();
            if (fromInfo && fromInfo !== id && !looksLikeEmail(fromInfo)) {
                return fromInfo;
            }
        }

        // Non-email login ids remain usable; never fall back to an email address.
        if (!looksLikeEmail(id)) return id;
        return translate("Unknown user");
    }

    function activeActivityFrm(frm) {
        if (frm && frm.doctype === DOCTYPE) return frm;
        const cur = window.cur_frm;
        if (cur && cur.doctype === DOCTYPE) return cur;
        return frm || null;
    }

    function userLink(user, frm) {
        const currentFrm = activeActivityFrm(frm);
        const id = cstr(user).trim();
        const label = escapeHtml(resolveUserDisplayName(id, currentFrm));
        if (!id) return label;
        const frappe = window.frappe;
        if (frappe && frappe.utils && typeof frappe.utils.get_form_link === "function") {
            // Visible text is the full name; identity remains the User name for the link.
            return frappe.utils.get_form_link("User", id, true, label);
        }
        return label;
    }

    function rewriteSystemCommentActor(content, frm) {
        // Presentation-only rewrite for known system templates that embedded a
        // user identity. Never rewrite free-form user comments.
        const raw = cstr(content);
        if (!raw) return raw;

        const replaceActor = (actorRaw) => {
            const actor = cstr(actorRaw).trim();
            if (!actor || !looksLikeEmail(actor)) return null;
            const label = resolveUserDisplayName(actor, frm);
            // Keep historical text when we cannot resolve a trusted non-email name.
            if (
                !label
                || label === actor
                || looksLikeEmail(label)
                || label === translate("Unknown user")
            ) {
                return null;
            }
            return label;
        };

        const patterns = [
            /^(تم (?:إعادة اعتماد|اعتماد) خطة القص بواسطة )(.+?)( من المصدر .+)$/,
            /^(تم إلغاء اعتماد خطة القص .+ بواسطة )(.+?)(\.)$/,
            /^(Order submitted for review by )(.+?)( on .+)$/,
            /^(Order cancelled by )(.+?)( on .+)$/,
            /^(Order resumed by )(.+?)( on .+)$/,
            /^(Order returned to draft by )(.+?)( on .+)$/,
            /^(Returned to draft for editing by )(.+?)(\.)$/,
            /^(Order marked as delivered by )(.+?)( on .+)$/,
            /^(أُرسل الطلب للمراجعة بواسطة )(.+?)( في .+)$/,
            /^(أُلغي الطلب بواسطة )(.+?)( في .+)$/,
            /^(استُؤنف الطلب بواسطة )(.+?)( في .+)$/,
            /^(أُعيد الطلب إلى المسودة بواسطة )(.+?)( في .+)$/,
            /^(سُجّل تسليم الطلب بواسطة )(.+?)( في .+)$/,
        ];

        for (let i = 0; i < patterns.length; i += 1) {
            const match = raw.match(patterns[i]);
            if (!match) continue;
            const label = replaceActor(match[2]);
            if (!label) return raw;
            // Plain text replacement; card/link paths escape separately.
            return `${match[1]}${label}${match[3]}`;
        }
        return raw;
    }

    function rewriteDocInfoSystemComments(frm) {
        const docInfo = frm && frm.timeline && frm.timeline.doc_info;
        if (!docInfo) return;
        ["comments", "info_logs"].forEach((key) => {
            const rows = docInfo[key];
            if (!Array.isArray(rows)) return;
            rows.forEach((row) => {
                if (!row || typeof row.content !== "string") return;
                const next = rewriteSystemCommentActor(row.content, frm);
                if (next !== row.content) {
                    row.content = next;
                }
            });
        });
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

        const detailsHtml =
            rows.length <= DETAILS_COLLAPSE_THRESHOLD
                ? `<div class="dco-version-activity__details">${rows.join("")}</div>`
                : `<div class="dco-version-activity__details">${collapseDetailBlocks(rows)}</div>`;
        const bodyHtml = `${planMetaSubtitle(event)}${detailsHtml}`;

        return wrapActivityCard({
            versionDoc: { name: event.version_name, owner: event.owner },
            headingText: translate("Cutting plan settings were updated"),
            bodyHtml,
            icon: "setting",
            extraClass: "dco-version-plan-settings-activity",
            linkVersion: event.can_open_version !== false,
            categories: [CAT_PLANS],
            eventId: cstr(event.event_id || `${event.version_name}:plan_settings`),
        });
    }

    function buildPlanLifecycleActivityHtml(event) {
        if (!event || !event.event_type) return null;
        const eventType = cstr(event.event_type);
        let headingText = "";
        let icon = "solid-success";
        let extraClass = "dco-version-plan-lifecycle-activity";
        const detailRows = [];

        let actorUser = cstr(event.owner || "");
        let actorKind = actorUser ? "user" : "";

        if (eventType === "plan_approved") {
            headingText = translate("Cutting plan was approved");
            icon = "solid-success";
            extraClass += " dco-version-plan-approved-activity";
            // Approver is the event performer when present; footer shows them.
            actorUser = cstr(event.approved_by || event.owner || "");
            actorKind = actorUser ? "user" : "";
            // If approved_by and Version.owner differ, keep a distinct owner note.
            if (
                event.approved_by
                && event.owner
                && cstr(event.approved_by) !== cstr(event.owner)
            ) {
                detailRows.push(
                    `<div class="dco-version-activity__row">${renderLabeledValue(
                        translate("Version author"),
                        userLink(event.owner)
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
            if (event.neutral) {
                actorUser = "";
                actorKind = "system";
            }
            // Manual cancel performer belongs in the footer only (not a detail row).
        } else if (eventType === "plan_superseded") {
            headingText = translate("Approved cutting plan was superseded");
            icon = "change";
            extraClass += " dco-version-plan-superseded-activity";
            actorUser = "";
            actorKind = "system";
            detailRows.push(
                `<div class="dco-version-activity__row"><span class="dco-version-activity__value">${escapeHtml(
                    translate("This plan is no longer the approved production plan.")
                )}</span></div>`
            );
        } else if (eventType === "plan_auto_invalidated") {
            headingText = translate("Cutting plan approval was invalidated");
            icon = "solid-warning";
            extraClass += " dco-version-plan-auto-invalidated-activity";
            actorUser = "";
            actorKind = "system";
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
            categories: [CAT_PLANS],
            eventId: cstr(event.event_id || `${event.version_name}:${eventType}`),
            actorUser,
            actorKind,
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
            items.push(
                makeTimelineItem(event.creation, content, {
                    event_id: eventId,
                    categories: [CAT_PLANS],
                })
            );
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
            // Completing actor belongs in the shared footer beside the timestamp.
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
            categories: [CAT_PRODUCTION],
            eventId: cstr(event.event_id),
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
            items.push(
                makeTimelineItem(event.creation, content, {
                    event_id: eventId,
                    categories: [CAT_PRODUCTION],
                })
            );
        });
        return items;
    }

    function mergeActivityEvents(existing, incoming) {
        const byId = Object.create(null);
        const ordered = [];
        function push(event) {
            const eventId = cstr(event && event.event_id);
            if (!eventId) return;
            if (byId[eventId]) {
                const index = ordered.indexOf(byId[eventId]);
                if (index !== -1) ordered[index] = event;
                byId[eventId] = event;
                return;
            }
            byId[eventId] = event;
            ordered.push(event);
        }
        (existing || []).forEach(push);
        (incoming || []).forEach(push);
        ordered.sort((left, right) => {
            const leftCreation = cstr(left && left.creation);
            const rightCreation = cstr(right && right.creation);
            if (leftCreation === rightCreation) {
                return cstr(right && right.event_id).localeCompare(
                    cstr(left && left.event_id)
                );
            }
            return leftCreation < rightCreation ? 1 : -1;
        });
        return ordered;
    }

    function sourceNeedsLoad(frm, source) {
        const category = getActiveActivityCategory(frm);
        if (category === CAT_ALL) return true;
        if (source === "plans") return category === CAT_PLANS;
        if (source === "ops") return category === CAT_PRODUCTION;
        if (source === "order_versions") {
            return (
                category === CAT_PIECES
                || category === CAT_EDGE_ADDONS
                || category === CAT_CALC_COST
            );
        }
        return false;
    }

    function activityHasMore(frm) {
        const category = getActiveActivityCategory(frm);
        const orderName = frm && frm.doc ? cstr(frm.doc.name) : "";
        const plan = frm && frm[PLAN_SETTINGS_CACHE];
        const ops = frm && frm[OPS_CACHE];
        const versions = frm && frm[ORDER_VERSION_CACHE];
        const planMore = Boolean(plan && plan.orderName === orderName && plan.has_more);
        const opsMore = Boolean(ops && ops.orderName === orderName && ops.has_more);
        const versionProbed = Boolean(versions && versions.orderName === orderName);
        const allStreamProbed = Boolean(versionProbed && versions.allStreamProbed);
        const versionMore = Boolean(versionProbed && versions.has_more);
        const state = getActivityFilterState(frm);
        // Seek may fill matching cards without probing the all-stream cursor.
        const seekOffer =
            Boolean(state && state.seeking)
            || (versionProbed && !allStreamProbed && state && state.seekHasMore !== false);
        const versionOffer = !versionProbed || versionMore || seekOffer;
        if (category === CAT_PLANS) return planMore;
        if (category === CAT_PRODUCTION) return opsMore;
        if (
            category === CAT_PIECES
            || category === CAT_EDGE_ADDONS
            || category === CAT_CALC_COST
        ) {
            if (allStreamProbed) return versionMore;
            if (versionProbed && state && state.seekHasMore === false && !versionMore) {
                return false;
            }
            return versionOffer;
        }
        if (category === CAT_ALL) return planMore || opsMore || versionOffer;
        // Comments remain on Frappe's native communications loader.
        return false;
    }

    function frappeWindowVersionNames(frm) {
        // Only the FormTimeline window (≤10). Historical pages use the composite
        // cursor; sending every loaded name would bloat exclude_names.
        const docInfo = frm && frm.timeline && frm.timeline.doc_info;
        const names = [];
        const seen = Object.create(null);
        ((docInfo && docInfo.versions) || []).forEach((version) => {
            const name = cstr(version && version.name);
            if (!name || seen[name]) return;
            seen[name] = true;
            names.push(name);
        });
        return names;
    }

    function knownOrderVersionNames(frm) {
        // Compatibility helper for tests / callers: Frappe window + historical cache.
        const names = Object.create(null);
        frappeWindowVersionNames(frm).forEach((name) => {
            names[name] = true;
        });
        const cache = frm && frm[ORDER_VERSION_CACHE];
        if (cache && frm.doc && cache.orderName === frm.doc.name) {
            (cache.events || []).forEach((event) => {
                const name = cstr(event && event.version_name);
                if (name) names[name] = true;
            });
        }
        return Object.keys(names);
    }

    function versionDocHasCategory(frm, versionDoc, category) {
        const data = parseVersionData(versionDoc);
        if (!data) return false;
        if (category === CAT_PIECES || category === CAT_EDGE_ADDONS) {
            const pieceCats = derivePieceEventCategories(frm, data);
            if (pieceCats.indexOf(category) !== -1) return true;
        }
        if (category === CAT_EDGE_ADDONS) {
            const edge = buildDefaultEdgeTypeMessage(versionDoc, frm, data);
            if (edge && edge.html) return true;
        }
        if (category === CAT_CALC_COST) {
            const operational = buildOperationalResultMessage(versionDoc, frm, data);
            const financialInputs = buildFinancialInputMessage(versionDoc, frm, data);
            const financial = buildFinancialResultMessage(versionDoc, frm, data);
            if (
                (operational && operational.html)
                || (financialInputs && financialInputs.html)
                || (financial && financial.html)
            ) {
                return true;
            }
        }
        return false;
    }

    function categoryHasLoadedMatch(frm, category) {
        const active = cstr(category || CAT_ALL) || CAT_ALL;
        if (active === CAT_ALL || active === CAT_COMMENTS) return true;
        if (active === CAT_PLANS) {
            return getCachedPlanSettingsEvents(frm).length > 0;
        }
        if (active === CAT_PRODUCTION) {
            return getCachedOperationsEvents(frm).length > 0;
        }
        const docInfo = frm && frm.timeline && frm.timeline.doc_info;
        const windowVersions = (docInfo && docInfo.versions) || [];
        for (let i = 0; i < windowVersions.length; i += 1) {
            if (versionDocHasCategory(frm, windowVersions[i], active)) return true;
        }
        const historical = getCachedOrderVersionEvents(frm);
        for (let i = 0; i < historical.length; i += 1) {
            const cats = normalizeCategories(
                (historical[i] && historical[i].event_categories) || []
            );
            if (cats.indexOf(active) !== -1) return true;
        }
        return false;
    }

    function orderVersionEventsFingerprint(events) {
        return (events || [])
            .map((event) => cstr(event && event.event_id))
            .filter(Boolean)
            .join("|");
    }

    function getCachedOrderVersionEvents(frm) {
        const cache = frm && frm[ORDER_VERSION_CACHE];
        if (!cache || !frm.doc || cache.orderName !== frm.doc.name) {
            return [];
        }
        return Array.isArray(cache.events) ? cache.events : [];
    }

    function buildOrderVersionTimelineItems(frm) {
        const events = getCachedOrderVersionEvents(frm);
        if (!events.length) return [];
        const known = Object.create(null);
        const docInfo = frm && frm.timeline && frm.timeline.doc_info;
        ((docInfo && docInfo.versions) || []).forEach((version) => {
            const name = cstr(version && version.name);
            if (name) known[name] = true;
        });
        const items = [];
        const seenCards = Object.create(null);
        events.forEach((event) => {
            const versionName = cstr(event && event.version_name);
            if (!versionName || known[versionName]) return;
            const versionDoc = {
                name: versionName,
                owner: event.owner,
                creation: event.creation,
                data: JSON.stringify(event.data || {}),
            };
            const data = event.data || parseVersionData(versionDoc);
            if (!data) return;
            const pieceContents = buildPieceContentsForVersion(versionDoc, frm);
            const defaultEdge = buildDefaultEdgeTypeMessage(versionDoc, frm, data);
            const operational = buildOperationalResultMessage(versionDoc, frm, data);
            const financialInputs = buildFinancialInputMessage(versionDoc, frm, data);
            const financial = buildFinancialResultMessage(versionDoc, frm, data);

            pieceContents.forEach((content) => {
                const eventId = `dco-version:${versionName}:pieces`;
                if (seenCards[eventId]) return;
                seenCards[eventId] = true;
                items.push(
                    makeTimelineItem(event.creation, content, {
                        event_id: eventId,
                        categories: derivePieceEventCategories(frm, data),
                    })
                );
            });
            if (defaultEdge.html) {
                const eventId = defaultEdge.event_id || `dco-version:${versionName}:default_edge`;
                if (!seenCards[eventId]) {
                    seenCards[eventId] = true;
                    items.push(
                        makeTimelineItem(event.creation, defaultEdge.html, {
                            event_id: eventId,
                            categories: defaultEdge.categories || [CAT_EDGE_ADDONS],
                        })
                    );
                }
            }
            if (operational.html) {
                const eventId = operational.event_id || `dco-version:${versionName}:calc`;
                if (!seenCards[eventId]) {
                    seenCards[eventId] = true;
                    items.push(
                        makeTimelineItem(event.creation, operational.html, {
                            event_id: eventId,
                            categories: operational.categories || [CAT_CALC_COST],
                        })
                    );
                }
            }
            if (financialInputs.html) {
                const eventId = financialInputs.event_id || `dco-version:${versionName}:cost-input`;
                if (!seenCards[eventId]) {
                    seenCards[eventId] = true;
                    items.push(
                        makeTimelineItem(event.creation, financialInputs.html, {
                            event_id: eventId,
                            categories: financialInputs.categories || [CAT_CALC_COST],
                        })
                    );
                }
            }
            if (financial.html) {
                const eventId = financial.event_id || `dco-version:${versionName}:cost`;
                if (!seenCards[eventId]) {
                    seenCards[eventId] = true;
                    items.push(
                        makeTimelineItem(event.creation, financial.html, {
                            event_id: eventId,
                            categories: financial.categories || [CAT_CALC_COST],
                        })
                    );
                }
            }
        });
        return items;
    }

    function fetchActivitySource(frm, config) {
        const isNew =
            frm && typeof frm.is_new === "function" ? Boolean(frm.is_new()) : false;
        if (!frm || frm.doctype !== DOCTYPE || !frm.doc || isNew) {
            return Promise.resolve(null);
        }
        const orderName = cstr(frm.doc.name);
        if (!orderName) return Promise.resolve(null);

        const force = Boolean(config.force);
        const append = Boolean(config.append);
        const cacheKey = config.cacheKey;
        const inflightKey = config.inflightKey;
        const reqKey = config.reqKey;
        const cache = frm[cacheKey];
        if (
            !force
            && !append
            && cache
            && cache.orderName === orderName
            && Array.isArray(cache.events)
            && Date.now() - (cache.fetchedAt || 0) < 15000
        ) {
            return Promise.resolve(cache);
        }

        const inflight = frm[inflightKey];
        if (inflight && inflight.orderName === orderName && !append) {
            return inflight.promise || Promise.resolve(null);
        }

        const frappe = window.frappe;
        if (!(frappe && typeof frappe.call === "function")) {
            return Promise.resolve(null);
        }

        const requestId = (frm[reqKey] = (frm[reqKey] || 0) + 1);
        const args = {
            order_name: orderName,
            limit: config.limit,
        };
        if (typeof config.buildArgs === "function") {
            Object.assign(args, config.buildArgs(frm, { append, cache, orderName }) || {});
        } else if (append && cache && cache.orderName === orderName && cache.next_before) {
            args.before = cache.next_before;
            if (cache.next_before_event_id) {
                args.before_event_id = cache.next_before_event_id;
            }
        }

        const promise = new Promise((resolve) => {
            frappe.call({
                method: config.method,
                args,
                freeze: false,
                callback(response) {
                    if (frm[reqKey] !== requestId) {
                        resolve(null);
                        return;
                    }
                    if (!frm.doc || cstr(frm.doc.name) !== orderName) {
                        resolve(null);
                        return;
                    }
                    frm[inflightKey] = null;
                    const payload = (response && response.message) || {};
                    const incoming = Array.isArray(payload.events) ? payload.events : [];
                    const previous = cache && cache.orderName === orderName
                        ? cache.events || []
                        : [];
                    let events;
                    let hasMore = Boolean(payload.has_more);
                    let nextBefore = payload.next_before || null;
                    let nextBeforeEventId = payload.next_before_event_id || null;
                    let extended = Boolean(cache && cache.extended);
                    if (append) {
                        events = mergeActivityEvents(previous, incoming);
                        extended = true;
                    } else if (cache && cache.extended && force) {
                        // Soft refresh: merge newest page without dropping older pages.
                        events = mergeActivityEvents(previous, incoming);
                        hasMore = Boolean(cache.has_more);
                        nextBefore = cache.next_before || null;
                        nextBeforeEventId = cache.next_before_event_id || null;
                        extended = true;
                    } else {
                        events = incoming;
                        extended = false;
                    }
                    const previousFingerprint = config.fingerprint(previous);
                    const nextFingerprint = config.fingerprint(events);
                    const allStreamProbed =
                        cacheKey === ORDER_VERSION_CACHE
                            ? true
                            : Boolean(cache && cache.allStreamProbed);
                    rememberActivityUserLabels(frm, payload.user_labels);
                    rewriteDocInfoSystemComments(frm);
                    frm[cacheKey] = {
                        orderName,
                        events,
                        has_more: hasMore,
                        next_before: nextBefore,
                        next_before_event_id: nextBeforeEventId,
                        extended,
                        allStreamProbed,
                        fetchedAt: Date.now(),
                        loadError: null,
                    };
                    if (
                        nextFingerprint !== previousFingerprint
                        || (!previous.length && events.length)
                        || append
                    ) {
                        refreshTimelineOnce(frm);
                    }
                    updateActivityChrome(frm);
                    resolve(frm[cacheKey]);
                },
                error() {
                    if (frm[reqKey] === requestId) {
                        frm[inflightKey] = null;
                        if (frm[cacheKey] && frm[cacheKey].orderName === orderName) {
                            frm[cacheKey].loadError = true;
                        }
                        updateActivityChrome(frm);
                    }
                    resolve(null);
                },
            });
        });
        frm[inflightKey] = { orderName, requestId, promise };
        return promise;
    }

    function shouldFetchSource(frm, source, options) {
        const category = getActiveActivityCategory(frm);
        if (options && options.append) {
            return sourceNeedsLoad(frm, source);
        }
        if (category === CAT_ALL) return true;
        return sourceNeedsLoad(frm, source);
    }

    function deferSecondaryActivity(frm, resume) {
        const open = window.almdina && window.almdina.dcoCache && window.almdina.dcoCache.formOpen;
        if (
            open
            && typeof open.isLocalPresentationPending === "function"
            && open.isLocalPresentationPending(frm)
            && typeof open.deferUntilLocalFormVisible === "function"
        ) {
            return new Promise((resolve) => {
                open.deferUntilLocalFormVisible(frm, () => {
                    Promise.resolve(resume()).then(resolve, () => resolve(null));
                });
            });
        }
        return null;
    }

    function ensureOperationsActivity(frm, options) {
        const deferred = deferSecondaryActivity(frm, () => ensureOperationsActivity(frm, options));
        if (deferred) return deferred;
        if (!shouldFetchSource(frm, "ops", options)) {
            return Promise.resolve(frm[OPS_CACHE] || null);
        }
        return fetchActivitySource(frm, {
            force: Boolean(options && options.force),
            append: Boolean(options && options.append),
            cacheKey: OPS_CACHE,
            inflightKey: OPS_INFLIGHT,
            reqKey: OPS_REQ,
            method: OPS_METHOD,
            limit: OPS_LIMIT,
            fingerprint: operationsEventsFingerprint,
        });
    }

    function ensurePlanSettingsActivity(frm, options) {
        const deferred = deferSecondaryActivity(frm, () => ensurePlanSettingsActivity(frm, options));
        if (deferred) return deferred;
        if (!shouldFetchSource(frm, "plans", options)) {
            return Promise.resolve(frm[PLAN_SETTINGS_CACHE] || null);
        }
        return fetchActivitySource(frm, {
            force: Boolean(options && options.force),
            append: Boolean(options && options.append),
            cacheKey: PLAN_SETTINGS_CACHE,
            inflightKey: PLAN_SETTINGS_INFLIGHT,
            reqKey: PLAN_SETTINGS_REQ,
            method: PLAN_SETTINGS_METHOD,
            limit: PLAN_SETTINGS_LIMIT,
            fingerprint: planSettingsEventsFingerprint,
        });
    }

    function ensureOrderVersionActivity(frm, options) {
        const category = getActiveActivityCategory(frm);
        const wants =
            category === CAT_ALL
            || category === CAT_PIECES
            || category === CAT_EDGE_ADDONS
            || category === CAT_CALC_COST;
        if (!wants) {
            return Promise.resolve(frm[ORDER_VERSION_CACHE] || null);
        }
        // Historical DCO Versions are opt-in via Show more / explicit probe — do not
        // auto-fetch on every mount (Frappe already provides the newest 10).
        if (!(options && (options.append || options.probe || options.force))) {
            return Promise.resolve(frm[ORDER_VERSION_CACHE] || null);
        }
        // Always fetch the unfiltered historical stream and let the timeline
        // category filter hide cards. This preserves one shared cache across
        // pieces / edge / calc / all without dropping sibling categories.
        return fetchActivitySource(frm, {
            force: true,
            append: Boolean(options && options.append),
            cacheKey: ORDER_VERSION_CACHE,
            inflightKey: ORDER_VERSION_INFLIGHT,
            reqKey: ORDER_VERSION_REQ,
            method: ORDER_VERSION_METHOD,
            limit: ORDER_VERSION_LIMIT,
            fingerprint: orderVersionEventsFingerprint,
            buildArgs(currentFrm, meta) {
                const args = {
                    category: CAT_ALL,
                    // Frappe's newest window only — cursor covers historical pages.
                    exclude_names: JSON.stringify(frappeWindowVersionNames(currentFrm)),
                };
                if (
                    meta.append
                    && meta.cache
                    && meta.cache.orderName === meta.orderName
                    && meta.cache.next_before
                ) {
                    args.before = meta.cache.next_before;
                    if (meta.cache.next_before_event_id) {
                        args.before_event_id = meta.cache.next_before_event_id;
                    }
                }
                return args;
            },
        });
    }

    function getTimelineItemsElement(frm) {
        const timeline = frm && frm.timeline;
        if (!timeline) return null;
        if (timeline.timeline_items_wrapper && timeline.timeline_items_wrapper.get) {
            const direct = timeline.timeline_items_wrapper.get(0);
            if (direct) return direct;
        }
        const wrap =
            timeline.timeline_wrapper && timeline.timeline_wrapper.get
                ? timeline.timeline_wrapper.get(0)
                : null;
        if (!wrap || typeof wrap.querySelectorAll !== "function") return null;
        const nodes = wrap.querySelectorAll(".timeline-items");
        for (let i = nodes.length - 1; i >= 0; i -= 1) {
            const node = nodes[i];
            if (node && node.classList && !node.classList.contains("timeline-actions")) {
                return node;
            }
        }
        return null;
    }

    function findActivityScrollParent(startEl) {
        const doc = (startEl && startEl.ownerDocument) || (typeof document !== "undefined" ? document : null);
        if (!doc) return null;
        let node = startEl && startEl.parentElement;
        while (node && node !== doc.body && node !== doc.documentElement) {
            if (node.nodeType === 1) {
                let style = null;
                try {
                    style = (node.ownerDocument.defaultView || window).getComputedStyle(node);
                } catch (error) {
                    style = null;
                }
                const overflowY = style ? String(style.overflowY || "") : "";
                const canScroll =
                    overflowY === "auto"
                    || overflowY === "scroll"
                    || overflowY === "overlay";
                if (canScroll && node.scrollHeight > node.clientHeight + 1) {
                    return node;
                }
            }
            node = node.parentElement;
        }
        const candidates = [
            doc.querySelector(".main-section"),
            doc.querySelector(".layout-main-section-wrapper"),
            doc.querySelector(".page-container"),
            doc.scrollingElement,
            doc.documentElement,
            doc.body,
        ];
        for (let i = 0; i < candidates.length; i += 1) {
            const candidate = candidates[i];
            if (candidate && candidate.scrollHeight > candidate.clientHeight + 1) {
                return candidate;
            }
        }
        return doc.scrollingElement || doc.documentElement || doc.body;
    }

    function readScrollTop(scrollRoot) {
        const doc = typeof document !== "undefined" ? document : null;
        if (!scrollRoot) {
            return typeof window !== "undefined" ? Number(window.scrollY || window.pageYOffset || 0) : 0;
        }
        if (
            doc
            && (scrollRoot === doc.body
                || scrollRoot === doc.documentElement
                || scrollRoot === doc.scrollingElement)
        ) {
            return Number(
                (typeof window !== "undefined" && (window.scrollY || window.pageYOffset))
                || (doc.documentElement && doc.documentElement.scrollTop)
                || (doc.body && doc.body.scrollTop)
                || 0
            );
        }
        return Number(scrollRoot.scrollTop || 0);
    }

    function writeScrollTop(scrollRoot, top) {
        const value = Math.max(0, Number(top) || 0);
        const doc = typeof document !== "undefined" ? document : null;
        if (!scrollRoot) {
            if (typeof window !== "undefined" && typeof window.scrollTo === "function") {
                window.scrollTo(0, value);
            }
            return;
        }
        if (
            doc
            && (scrollRoot === doc.body
                || scrollRoot === doc.documentElement
                || scrollRoot === doc.scrollingElement)
        ) {
            if (typeof window !== "undefined" && typeof window.scrollTo === "function") {
                window.scrollTo(0, value);
            }
            if (doc.documentElement) doc.documentElement.scrollTop = value;
            if (doc.body) doc.body.scrollTop = value;
            return;
        }
        scrollRoot.scrollTop = value;
    }

    function measureTimelineItemsContentHeight(itemsEl) {
        if (!itemsEl) return 0;
        let height = 0;
        Array.prototype.forEach.call(itemsEl.children || [], (child) => {
            if (!child || child.nodeType !== 1) return;
            height += Number(child.offsetHeight || 0);
        });
        let padding = 0;
        try {
            const style = window.getComputedStyle(itemsEl);
            padding =
                (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
        } catch (error) {
            padding = 0;
        }
        return height + padding;
    }

    function captureActivityScroll(frm) {
        const state = getActivityFilterState(frm);
        const itemsEl = getTimelineItemsElement(frm);
        const scrollRoot = findActivityScrollParent(itemsEl);
        state.scrollLock = {
            scrollRoot,
            scrollTop: readScrollTop(scrollRoot),
        };
        return state.scrollLock;
    }

    function reserveTimelineItemsHeight(frm) {
        const state = getActivityFilterState(frm);
        const itemsEl = getTimelineItemsElement(frm);
        if (!itemsEl) return 0;
        const current = Number(itemsEl.offsetHeight || 0);
        const reserved = Math.max(Number(state.reservedItemsHeight || 0), current);
        state.reservedItemsHeight = reserved;
        if (reserved > 0) {
            itemsEl.style.minHeight = `${reserved}px`;
        }
        return reserved;
    }

    function fitReservedTimelineHeight(frm) {
        const state = getActivityFilterState(frm);
        const itemsEl = getTimelineItemsElement(frm);
        if (!itemsEl) return;
        const reserved = Number(state.reservedItemsHeight || 0);
        const natural = measureTimelineItemsContentHeight(itemsEl);
        if (natural >= reserved) {
            state.reservedItemsHeight = natural;
            itemsEl.style.minHeight = "";
        } else if (reserved > 0) {
            // Keep the prior activity footprint so the scroll parent cannot shrink.
            itemsEl.style.minHeight = `${reserved}px`;
        }
    }

    function restoreActivityScroll(frm) {
        const state = getActivityFilterState(frm);
        const lock = state.scrollLock;
        if (!lock) return;
        const apply = () => {
            let root = lock.scrollRoot;
            if (!(root && root.isConnected)) {
                root = findActivityScrollParent(getTimelineItemsElement(frm));
            }
            writeScrollTop(root, lock.scrollTop);
        };
        apply();
        const raf =
            (typeof requestAnimationFrame === "function" && requestAnimationFrame)
            || (typeof window !== "undefined"
                && typeof window.requestAnimationFrame === "function"
                && window.requestAnimationFrame);
        if (raf) {
            raf(apply);
        }
    }

    function filteredActivityItemCount(frm) {
        const items = (frm && frm.timeline && frm.timeline.timeline_items) || [];
        let count = 0;
        items.forEach((item) => {
            if (!item) return;
            if (cstr(item.name) === "load-more") return;
            count += 1;
        });
        return count;
    }

    function categoryHistoryStillOpen(frm, category) {
        const active = cstr(category || CAT_ALL) || CAT_ALL;
        if (active === CAT_ALL || active === CAT_COMMENTS) return false;
        const state = getActivityFilterState(frm);
        if (state.seeking || state.loadingMore) return true;
        if (categoryHasLoadedMatch(frm, active)) return false;
        // Prefer coverage / seek UX over a final empty message while older
        // pages (all-stream or category seek cursor) remain unexplored.
        return Boolean(activityHasMore(frm) || state.seekHasMore === true);
    }

    function shouldShowCategoryEmptyMessage(frm) {
        const category = getActiveActivityCategory(frm);
        if (!category || category === CAT_ALL) return false;
        const state = getActivityFilterState(frm);
        if (state.seeking || state.loadingMore) return false;
        if (categoryHistoryStillOpen(frm, category)) return false;
        return filteredActivityItemCount(frm) === 0;
    }

    function syncActivityEmptyState(frm) {
        const itemsEl = getTimelineItemsElement(frm);
        if (!itemsEl) return;
        const existing = itemsEl.querySelector("[data-dco-activity-empty]");
        if (!shouldShowCategoryEmptyMessage(frm)) {
            if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
            return;
        }
        if (existing) return;
        const doc = itemsEl.ownerDocument || document;
        const empty = doc.createElement("div");
        empty.className = "dco-activity-empty";
        empty.setAttribute("data-dco-activity-empty", "1");
        empty.setAttribute("role", "status");
        empty.textContent = translate("No records for this category.");
        itemsEl.appendChild(empty);
    }

    function scheduleActivityLayoutStabilize(frm) {
        const state = getActivityFilterState(frm);
        const token = (state.layoutToken = (state.layoutToken || 0) + 1);
        const run = () => {
            if (getActivityFilterState(frm).layoutToken !== token) return;
            if (!frm || !frm.doc || cstr(frm.doc.name) !== state.orderName) return;
            syncActivityEmptyState(frm);
            updateActivityChrome(frm);
            fitReservedTimelineHeight(frm);
            restoreActivityScroll(frm);
        };
        const raf =
            (typeof requestAnimationFrame === "function" && requestAnimationFrame)
            || (typeof window !== "undefined"
                && typeof window.requestAnimationFrame === "function"
                && window.requestAnimationFrame);
        if (raf) {
            raf(run);
            return;
        }
        const delay =
            (typeof setTimeout === "function" && setTimeout)
            || (typeof window !== "undefined"
                && typeof window.setTimeout === "function"
                && window.setTimeout);
        if (delay) {
            delay(run, 0);
            return;
        }
        run();
    }

    function refreshTimelineOnce(frm) {
        if (!(frm && frm.timeline && typeof frm.timeline.refresh === "function")) {
            return;
        }
        if (frm[REFRESH_GUARD]) return;
        // Root cause of jump: refresh() empties .timeline-items and filtered
        // categories collapse page height, so the scroll parent clamps scrollTop.
        // Reserve height first; restore the real scroll parent after layout.
        captureActivityScroll(frm);
        reserveTimelineItemsHeight(frm);
        rewriteDocInfoSystemComments(frm);
        frm[REFRESH_GUARD] = true;
        try {
            frm.timeline.refresh();
        } finally {
            frm[REFRESH_GUARD] = false;
        }
        updateActivityChrome(frm);
        scheduleActivityLayoutStabilize(frm);
    }

    function loadMoreActivityEvents(frm) {
        if (!frm || !frm.doc) return Promise.resolve();
        const category = getActiveActivityCategory(frm);
        const tasks = [];
        const plan = frm[PLAN_SETTINGS_CACHE];
        const ops = frm[OPS_CACHE];
        const versions = frm[ORDER_VERSION_CACHE];
        const orderName = cstr(frm.doc.name);
        if (
            (category === CAT_ALL || category === CAT_PLANS)
            && plan
            && plan.orderName === orderName
            && plan.has_more
        ) {
            tasks.push(ensurePlanSettingsActivity(frm, { append: true, force: true }));
        } else if (
            (category === CAT_ALL || category === CAT_PLANS)
            && !(plan && plan.orderName === orderName)
        ) {
            tasks.push(ensurePlanSettingsActivity(frm, { force: true }));
        }
        if (
            (category === CAT_ALL || category === CAT_PRODUCTION)
            && ops
            && ops.orderName === orderName
            && ops.has_more
        ) {
            tasks.push(ensureOperationsActivity(frm, { append: true, force: true }));
        } else if (
            (category === CAT_ALL || category === CAT_PRODUCTION)
            && !(ops && ops.orderName === orderName)
        ) {
            tasks.push(ensureOperationsActivity(frm, { force: true }));
        }
        const wantsVersions =
            category === CAT_ALL
            || category === CAT_PIECES
            || category === CAT_EDGE_ADDONS
            || category === CAT_CALC_COST;
        if (wantsVersions) {
            const versionHasMore = Boolean(
                versions && versions.orderName === orderName && versions.has_more
            );
            const neverProbed = !(versions && versions.orderName === orderName);
            if (versionHasMore || neverProbed) {
                tasks.push(
                    ensureOrderVersionActivity(frm, {
                        append: !neverProbed,
                        force: true,
                        probe: neverProbed,
                    })
                );
            }
        }
        if (!tasks.length) {
            updateActivityChrome(frm);
            return Promise.resolve();
        }
        setLoadMoreBusy(frm, true);
        return Promise.all(tasks).finally(() => {
            setLoadMoreBusy(frm, false);
            updateActivityChrome(frm);
        });
    }

    function setLoadMoreBusy(frm, busy) {
        const state = getActivityFilterState(frm);
        state.loadingMore = Boolean(busy);
        updateActivityChrome(frm);
    }

    function seekVersionCategoryPage(frm, category) {
        // Category-filtered historical page for rare-filter seek. Merges matching
        // events into the shared cache but never advances the all-stream cursor
        // (next_before / has_more), so later "All activity" load-more stays gap-free.
        const orderName = frm && frm.doc ? cstr(frm.doc.name) : "";
        if (!orderName) return Promise.resolve(null);
        const frappe = window.frappe;
        if (!(frappe && typeof frappe.call === "function")) {
            return Promise.resolve(null);
        }
        const state = getActivityFilterState(frm);
        const cache = frm[ORDER_VERSION_CACHE];
        const requestId = (frm[ORDER_VERSION_REQ] = (frm[ORDER_VERSION_REQ] || 0) + 1);
        const args = {
            order_name: orderName,
            limit: ORDER_VERSION_LIMIT,
            category: category,
            exclude_names: JSON.stringify(frappeWindowVersionNames(frm)),
        };
        if (state.seekBefore) {
            args.before = state.seekBefore;
            if (state.seekBeforeEventId) {
                args.before_event_id = state.seekBeforeEventId;
            }
        }
        setLoadMoreBusy(frm, true);
        return new Promise((resolve) => {
            frappe.call({
                method: ORDER_VERSION_METHOD,
                args,
                freeze: false,
                callback(response) {
                    if (frm[ORDER_VERSION_REQ] !== requestId) {
                        resolve(null);
                        return;
                    }
                    if (!frm.doc || cstr(frm.doc.name) !== orderName) {
                        resolve(null);
                        return;
                    }
                    const payload = (response && response.message) || {};
                    const incoming = Array.isArray(payload.events) ? payload.events : [];
                    const previous =
                        cache && cache.orderName === orderName ? cache.events || [] : [];
                    const events = mergeActivityEvents(previous, incoming);
                    const prior = cache && cache.orderName === orderName ? cache : null;
                    rememberActivityUserLabels(frm, payload.user_labels);
                    rewriteDocInfoSystemComments(frm);
                    frm[ORDER_VERSION_CACHE] = {
                        orderName,
                        events,
                        // Preserve all-stream pagination; seek uses state.seek*.
                        has_more: prior ? Boolean(prior.has_more) : true,
                        next_before: prior ? prior.next_before || null : null,
                        next_before_event_id: prior
                            ? prior.next_before_event_id || null
                            : null,
                        extended: true,
                        allStreamProbed: Boolean(prior && prior.allStreamProbed),
                        fetchedAt: Date.now(),
                        loadError: null,
                    };
                    state.seekBefore = payload.next_before || null;
                    state.seekBeforeEventId = payload.next_before_event_id || null;
                    state.seekHasMore = Boolean(payload.has_more);
                    setLoadMoreBusy(frm, false);
                    refreshTimelineOnce(frm);
                    resolve(frm[ORDER_VERSION_CACHE]);
                },
                error() {
                    if (frm[ORDER_VERSION_REQ] === requestId) {
                        if (frm[ORDER_VERSION_CACHE] && frm[ORDER_VERSION_CACHE].orderName === orderName) {
                            frm[ORDER_VERSION_CACHE].loadError = true;
                        }
                        setLoadMoreBusy(frm, false);
                        updateActivityChrome(frm);
                    }
                    resolve(null);
                },
            });
        });
    }

    function beginCategorySeek(frm, category) {
        const state = getActivityFilterState(frm);
        const token = (state.seekToken = (state.seekToken || 0) + 1);
        const active = cstr(category || CAT_ALL) || CAT_ALL;
        state.seekBefore = null;
        state.seekBeforeEventId = null;
        state.seekHasMore = true;
        if (active === CAT_ALL || active === CAT_COMMENTS) {
            state.seeking = false;
            updateActivityChrome(frm);
            return Promise.resolve();
        }
        state.seeking = true;
        updateActivityChrome(frm);

        const isVersionCategory =
            active === CAT_PIECES
            || active === CAT_EDGE_ADDONS
            || active === CAT_CALC_COST;

        const warm = [];
        if (active === CAT_PLANS) {
            warm.push(ensurePlanSettingsActivity(frm, { force: false }));
        } else if (active === CAT_PRODUCTION) {
            warm.push(ensureOperationsActivity(frm, { force: false }));
        }

        function runSeek(round) {
            if (getActivityFilterState(frm).seekToken !== token) {
                return Promise.resolve(null);
            }
            if (cstr(frm.doc && frm.doc.name) !== state.orderName) {
                return Promise.resolve(null);
            }
            if (categoryHasLoadedMatch(frm, active)) {
                state.seeking = false;
                refreshTimelineOnce(frm);
                return Promise.resolve(null);
            }
            const canContinue = isVersionCategory
                ? state.seekHasMore !== false && round < CATEGORY_SEEK_MAX_ROUNDS
                : activityHasMore(frm) && round < CATEGORY_SEEK_MAX_ROUNDS;
            if (!canContinue) {
                state.seeking = false;
                refreshTimelineOnce(frm);
                return Promise.resolve(null);
            }
            const step = isVersionCategory
                ? seekVersionCategoryPage(frm, active)
                : loadMoreActivityEvents(frm);
            return step.then(() => {
                if (getActivityFilterState(frm).seekToken !== token) {
                    return null;
                }
                return runSeek(round + 1);
            });
        }

        return Promise.all(warm).then(() => runSeek(0));
    }

    function buildFilterBarHtml(activeCategory) {
        const chips = ACTIVITY_FILTERS.map((filter) => {
            const isActive = filter.id === activeCategory;
            return `<button type="button" class="dco-activity-filter__chip${
                isActive ? " is-active" : ""
            }" data-dco-activity-filter="${escapeHtml(filter.id)}" aria-pressed="${
                isActive ? "true" : "false"
            }">${escapeHtml(translate(filter.label))}</button>`;
        }).join("");
        return `<div class="dco-activity-filter" data-dco-activity-filter-bar="1"><div class="dco-activity-filter__scroll" role="toolbar" aria-label="${escapeHtml(
            translate("Activity filters")
        )}">${chips}</div></div>`;
    }

    function buildLoadMoreHtml(frm) {
        const state = getActivityFilterState(frm);
        const busy = Boolean(state.loadingMore || state.seeking);
        if (!activityHasMore(frm) && !busy) return "";
        const errored = Boolean(
            (frm[PLAN_SETTINGS_CACHE] && frm[PLAN_SETTINGS_CACHE].loadError)
            || (frm[OPS_CACHE] && frm[OPS_CACHE].loadError)
            || (frm[ORDER_VERSION_CACHE] && frm[ORDER_VERSION_CACHE].loadError)
        );
        const label = state.seeking
            ? translate("Looking for older matching events…")
            : busy
                ? translate("Loading…")
                : errored
                    ? translate("Retry loading older events")
                    : translate("Show more events");
        return `<div class="dco-activity-load-more" data-dco-activity-load-more="1"><button type="button" class="btn btn-default btn-sm dco-activity-load-more__btn" ${
            busy ? "disabled" : ""
        }>${escapeHtml(label)}</button></div>`;
    }

    function coverageNoteForCategory(frm, category) {
        const state = getActivityFilterState(frm);
        if (state.seeking) {
            return translate("Looking for older matching events…");
        }
        if (category === CAT_COMMENTS) {
            return translate(
                "Comments and messages use Frappe's own timeline loading, including Load More Communications."
            );
        }
        if (
            category === CAT_PIECES
            || category === CAT_EDGE_ADDONS
            || category === CAT_CALC_COST
            || category === CAT_PLANS
            || category === CAT_PRODUCTION
        ) {
            if (!categoryHasLoadedMatch(frm, category) && activityHasMore(frm)) {
                return translate(
                    "No matching events in the loaded history yet. Older pages may still contain results."
                );
            }
        }
        if (
            category === CAT_PIECES
            || category === CAT_EDGE_ADDONS
            || category === CAT_CALC_COST
            || category === CAT_ALL
        ) {
            const cache = frm && frm[ORDER_VERSION_CACHE];
            const probed = Boolean(cache && frm.doc && cache.orderName === frm.doc.name);
            if (!probed) {
                return translate(
                    "Older door, edge banding, and calculation history can be loaded with Show more events."
                );
            }
        }
        return "";
    }

    function updateActivityChrome(frm) {
        const timeline = frm && frm.timeline;
        if (!timeline || !timeline.timeline_wrapper) return;
        const $ = window.jQuery || (window.frappe && window.frappe.$);
        if (!$ ) return;
        const wrapper = $(timeline.timeline_wrapper);
        const active = getActiveActivityCategory(frm);

        let filterHost = wrapper.find("[data-dco-activity-filter-bar]").first();
        if (!filterHost.length) {
            const title = wrapper.find(".timeline-item.activity-title").first();
            if (title.length) {
                title.after(buildFilterBarHtml(active));
            } else {
                wrapper.prepend(buildFilterBarHtml(active));
            }
            filterHost = wrapper.find("[data-dco-activity-filter-bar]").first();
            filterHost.on("click", "[data-dco-activity-filter]", function onFilterClick(event) {
                event.preventDefault();
                const next = cstr($(this).attr("data-dco-activity-filter"));
                if (!next || next === getActiveActivityCategory(frm)) return;
                setActiveActivityCategory(frm, next);
                refreshTimelineOnce(frm);
                beginCategorySeek(frm, next);
            });
        } else {
            filterHost.replaceWith(buildFilterBarHtml(active));
            filterHost = wrapper.find("[data-dco-activity-filter-bar]").first();
            filterHost.on("click", "[data-dco-activity-filter]", function onFilterClick(event) {
                event.preventDefault();
                const next = cstr($(this).attr("data-dco-activity-filter"));
                if (!next || next === getActiveActivityCategory(frm)) return;
                setActiveActivityCategory(frm, next);
                refreshTimelineOnce(frm);
                beginCategorySeek(frm, next);
            });
        }

        wrapper.find("[data-dco-activity-coverage]").remove();
        const note = coverageNoteForCategory(frm, active);
        if (note) {
            filterHost.after(
                `<div class="dco-activity-coverage" data-dco-activity-coverage="1">${escapeHtml(
                    note
                )}</div>`
            );
        }

        syncActivityEmptyState(frm);

        wrapper.find("[data-dco-activity-load-more]").remove();
        const loadMoreHtml = buildLoadMoreHtml(frm);
        if (loadMoreHtml) {
            const items = wrapper.find(".timeline-items").not(".timeline-actions").last();
            if (items.length) {
                items.after(loadMoreHtml);
            } else {
                wrapper.append(loadMoreHtml);
            }
            wrapper
                .find("[data-dco-activity-load-more] .dco-activity-load-more__btn")
                .on("click", function onLoadMore(event) {
                    event.preventDefault();
                    loadMoreActivityEvents(frm);
                });
        }
    }

    function bindActivityPrepareFilter(timeline) {
        if (!timeline || typeof timeline.prepare_timeline_contents !== "function") {
            return false;
        }
        if (timeline[PREPARE_BIND_FLAG]) return true;
        const original = timeline.prepare_timeline_contents.bind(timeline);
        timeline.prepare_timeline_contents = function dcoPrepareTimelineContents() {
            const result = original();
            const applyFilter = () => {
                const frm = this.frm;
                const category = getActiveActivityCategory(frm);
                const items = Array.isArray(this.timeline_items) ? this.timeline_items : [];
                items.forEach((item) => {
                    if (!item) return;
                    if (typeof item.content === "string") {
                        item.content = rewriteSystemCommentActor(item.content, frm);
                    }
                    if (!item.dco_event_categories || !item.dco_event_categories.length) {
                        const inferred = categoriesFromContent(item.content).concat(
                            inferNativeCategories(item)
                        );
                        if (inferred.length) {
                            item.dco_event_categories = normalizeCategories(inferred);
                        }
                    }
                });
                this.timeline_items = items.filter((item) =>
                    itemMatchesActivityCategory(item, category)
                );
            };
            if (result && typeof result.then === "function") {
                return result.then(() => {
                    applyFilter();
                });
            }
            applyFilter();
            return result;
        };
        timeline[PREPARE_BIND_FLAG] = true;
        return true;
    }

    function normalizeCategories(categories) {
        const out = [];
        const seen = Object.create(null);
        (categories || []).forEach((value) => {
            const id = cstr(value);
            if (!id || seen[id]) return;
            seen[id] = true;
            out.push(id);
        });
        return out;
    }

    function collapseDetailBlocks(blocks) {
        const items = (blocks || []).filter(Boolean);
        if (items.length <= DETAILS_COLLAPSE_THRESHOLD) {
            return items.join("");
        }
        const preview = items.slice(0, 1).join("");
        const rest = items.slice(1).join("");
        const hiddenCount = items.length - 1;
        return `${preview}<div class="dco-version-activity__extra" hidden>${rest}</div><button type="button" class="dco-version-activity__toggle" data-dco-expand-details="1" aria-expanded="false">${escapeHtml(
            translate("Show {0} more details", [String(hiddenCount)])
        )}</button>`;
    }

    function wrapActivityCard(options) {
        const heading = linkifyHeading(
            options.versionDoc,
            options.headingText,
            options.linkVersion
        );
        const iconHtml = activityIcon(options.icon);
        const categories = normalizeCategories(options.categories);
        const eventId = cstr(options.eventId || "");
        const categoryAttr = categories.length
            ? ` data-dco-event-category="${escapeHtml(categories.join(","))}"`
            : "";
        const eventAttr = eventId
            ? ` data-dco-event-id="${escapeHtml(eventId)}"`
            : "";
        let actorKind = cstr(options.actorKind || "");
        let actorUser = cstr(options.actorUser || "");
        if (!actorKind && !actorUser && options.versionDoc) {
            actorUser = cstr(options.versionDoc.owner || "");
        }
        if (!actorKind && actorUser) actorKind = "user";
        const actorAttr =
            actorKind === "system"
                ? ` data-dco-actor-kind="system"`
                : actorKind === "user" && actorUser
                    ? ` data-dco-actor="${escapeHtml(actorUser)}" data-dco-actor-kind="user"`
                    : "";
        // Timestamp is owned by Frappe's get_timeline_item(); relocateAdapterTimestamp
        // moves that real DOM node into the card footer (keeps .frappe-timestamp live).
        // Actor identity is a data attribute — the footer renders name beside the stamp.
        return `<div class="dco-version-activity dco-version-activity--card ${options.extraClass || ""}" data-dco-activity-card="1"${categoryAttr}${eventAttr}${actorAttr}><div class="dco-version-activity__heading"><span class="dco-version-activity__icon" aria-hidden="true">${iconHtml}</span><span class="dco-version-activity__title">${heading}</span></div>${options.bodyHtml || ""}</div>`;
    }

    function getActivityFilterState(frm) {
        if (!frm) return { category: CAT_ALL };
        if (!frm[ACTIVITY_FILTER_STATE] || frm[ACTIVITY_FILTER_STATE].orderName !== cstr(frm.doc && frm.doc.name)) {
            frm[ACTIVITY_FILTER_STATE] = {
                orderName: cstr(frm.doc && frm.doc.name),
                category: CAT_ALL,
                seeking: false,
                seekToken: 0,
                seekBefore: null,
                seekBeforeEventId: null,
                seekHasMore: true,
                loadingMore: false,
                reservedItemsHeight: 0,
                scrollLock: null,
                layoutToken: 0,
            };
        }
        return frm[ACTIVITY_FILTER_STATE];
    }

    function getActiveActivityCategory(frm) {
        return cstr(getActivityFilterState(frm).category || CAT_ALL) || CAT_ALL;
    }

    function setActiveActivityCategory(frm, category) {
        const state = getActivityFilterState(frm);
        const next = cstr(category || CAT_ALL) || CAT_ALL;
        const allowed = ACTIVITY_FILTERS.some((row) => row.id === next);
        state.category = allowed ? next : CAT_ALL;
        return state.category;
    }

    function categoriesFromContent(content) {
        if (content && typeof content === "object" && content.jquery) {
            const node = content.get && content.get(0);
            if (node && node.getAttribute) {
                const raw = node.getAttribute("data-dco-event-category") || "";
                return normalizeCategories(raw.split(","));
            }
        }
        const html = cstr(content);
        const match = html.match(/data-dco-event-category="([^"]*)"/);
        if (match && match[1]) {
            return normalizeCategories(
                match[1]
                    .replace(/&quot;/g, '"')
                    .split(",")
            );
        }
        if (html.includes("dco-version-operations-activity")) return [CAT_PRODUCTION];
        if (
            html.includes("dco-version-plan-settings-activity")
            || html.includes("dco-version-plan-lifecycle-activity")
        ) {
            return [CAT_PLANS];
        }
        if (html.includes("dco-version-result-activity")) return [CAT_CALC_COST];
        if (html.includes("dco-version-edge-default-activity")) return [CAT_EDGE_ADDONS];
        if (html.includes("dco-version-piece-activity")) return [CAT_PIECES];
        return [];
    }

    function inferNativeCategories(item) {
        if (!item) return [];
        if (item.name === "load-more") return [CAT_COMMENTS];
        if (item.doctype === "Comment" || item.doctype === "Communication") {
            return [CAT_COMMENTS];
        }
        return [];
    }

    function itemMatchesActivityCategory(item, category) {
        const active = cstr(category || CAT_ALL) || CAT_ALL;
        if (active === CAT_ALL) return true;
        const tagged = normalizeCategories(
            item && item.dco_event_categories
                ? item.dco_event_categories
                : categoriesFromContent(item && item.content).concat(
                    inferNativeCategories(item)
                )
        );
        if (!tagged.length) {
            // Creation/modified/assignment/attachment and other untagged Frappe
            // chrome stay available only under "All".
            return false;
        }
        return tagged.indexOf(active) !== -1;
    }

    function makeTimelineItem(creation, content, meta) {
        const categories = normalizeCategories(
            (meta && meta.categories) || categoriesFromContent(content)
        );
        return {
            creation,
            content: content && content.html ? content.html : content,
            dco_event_id: cstr((meta && meta.event_id) || (content && content.event_id) || ""),
            dco_event_categories: categories,
        };
    }

    function derivePieceEventCategories(frm, data) {
        const cats = Object.create(null);
        let sawPieceIdentity = false;
        (data.row_changed || []).forEach((entry) => {
            if (!entry || entry[0] !== PIECES_TABLE) return;
            const parts = partitionChanges(frm, entry[3] || []);
            const addonCount = countAddonSections(parts.addons);
            if (parts.user.length || parts.derived.length || parts.other.length) {
                cats[CAT_PIECES] = true;
            }
            if (parts.edgeRows.length || addonCount) {
                cats[CAT_EDGE_ADDONS] = true;
            }
            if (
                parts.user.length
                || parts.derived.length
                || parts.other.length
                || parts.edgeRows.length
                || addonCount
            ) {
                sawPieceIdentity = true;
            }
        });
        if ((data.added || []).some((entry) => entry && entry[0] === PIECES_TABLE)) {
            cats[CAT_PIECES] = true;
            cats[CAT_EDGE_ADDONS] = true;
            sawPieceIdentity = true;
        }
        if ((data.removed || []).some((entry) => entry && entry[0] === PIECES_TABLE)) {
            cats[CAT_PIECES] = true;
            sawPieceIdentity = true;
        }
        if (sawPieceIdentity && !cats[CAT_PIECES] && !cats[CAT_EDGE_ADDONS]) {
            cats[CAT_PIECES] = true;
        }
        return normalizeCategories(Object.keys(cats));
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

    function fillFooterActorNode(actorEl, card, frm) {
        if (!actorEl || !card) return false;
        const kind = cstr(card.getAttribute("data-dco-actor-kind") || "");
        if (kind === "system") {
            actorEl.removeAttribute("data-dco-actor-id");
            actorEl.textContent = translate("System");
            return true;
        }
        const actorId = cstr(card.getAttribute("data-dco-actor") || "");
        if (!actorId) {
            actorEl.textContent = "";
            return false;
        }
        actorEl.setAttribute("data-dco-actor-id", actorId);
        const label = resolveUserDisplayName(actorId, frm);
        actorEl.textContent = "";
        const doc = actorEl.ownerDocument;
        const frappe = window.frappe;
        if (
            doc
            && typeof doc.createElement === "function"
            && frappe
            && frappe.utils
            && typeof frappe.utils.get_form_link === "function"
        ) {
            const anchor = doc.createElement("a");
            anchor.setAttribute(
                "href",
                frappe.utils.get_form_link("User", actorId, false) || "#"
            );
            anchor.textContent = label;
            actorEl.appendChild(anchor);
            return true;
        }
        actorEl.textContent = label;
        return true;
    }

    function appendFooterActor(footer, card, doc, frm) {
        const kind = cstr(card.getAttribute("data-dco-actor-kind") || "");
        const actorId = cstr(card.getAttribute("data-dco-actor") || "");
        if (kind !== "system" && !actorId) return false;

        const userIcon = activityIcon("user");
        if (userIcon) {
            const iconWrap = doc.createElement("span");
            iconWrap.className = "dco-version-activity__footer-icon dco-version-activity__footer-actor-icon";
            iconWrap.setAttribute("aria-hidden", "true");
            iconWrap.innerHTML = userIcon;
            footer.appendChild(iconWrap);
        }

        const actorEl = doc.createElement("span");
        actorEl.className = "dco-version-activity__footer-actor";
        if (!fillFooterActorNode(actorEl, card, frm)) {
            return false;
        }
        footer.appendChild(actorEl);

        const sep = doc.createElement("span");
        sep.className = "dco-version-activity__footer-sep";
        sep.setAttribute("aria-hidden", "true");
        sep.textContent = "·";
        footer.appendChild(sep);
        return true;
    }

    function refreshActivityFooterActors(frm) {
        const currentFrm = activeActivityFrm(frm);
        const root =
            (currentFrm
                && currentFrm.timeline
                && currentFrm.timeline.timeline_wrapper
                && currentFrm.timeline.timeline_wrapper.get
                && currentFrm.timeline.timeline_wrapper.get(0))
            || null;
        if (!root || typeof root.querySelectorAll !== "function") return 0;
        const nodes = root.querySelectorAll(
            ".dco-version-activity--card .dco-version-activity__footer-actor"
        );
        let updated = 0;
        Array.prototype.forEach.call(nodes, (actorEl) => {
            const card = actorEl.closest
                ? actorEl.closest(".dco-version-activity--card")
                : null;
            if (!card) return;
            if (fillFooterActorNode(actorEl, card, currentFrm)) updated += 1;
        });
        return updated;
    }

    /**
     * Move Frappe's appended timestamp node into the adapter card footer.
     * Prefer relocating the real `.frappe-timestamp` element so relative refresh
     * and hover title keep working. Never parse/escape that HTML as text.
     * Actor display name is placed on the same footer row beside that stamp.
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

        const frm = activeActivityFrm(
            itemEl.__dcoFrm
            || (window.cur_frm && window.cur_frm.doctype === DOCTYPE ? window.cur_frm : null)
        );
        appendFooterActor(footer, card, doc, frm);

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

    function bindExpandDetailsHandler(timelineItem) {
        const root = timelineItem && timelineItem.jquery ? timelineItem.get(0) : timelineItem;
        if (!root || typeof root.querySelectorAll !== "function") return;
        const buttons = root.querySelectorAll("[data-dco-expand-details]");
        Array.prototype.forEach.call(buttons, (button) => {
            if (!button || button.getAttribute("data-dco-expand-bound") === "1") return;
            button.setAttribute("data-dco-expand-bound", "1");
            button.addEventListener("click", (event) => {
                event.preventDefault();
                event.stopPropagation();
                const extra = button.previousElementSibling;
                if (!extra || !extra.classList || !extra.classList.contains("dco-version-activity__extra")) {
                    return;
                }
                const expanded = extra.hasAttribute("hidden") === false;
                if (expanded) {
                    extra.setAttribute("hidden", "hidden");
                    button.setAttribute("aria-expanded", "false");
                    button.textContent = button.getAttribute("data-dco-expand-label")
                        || button.textContent;
                } else {
                    if (!button.getAttribute("data-dco-expand-label")) {
                        button.setAttribute("data-dco-expand-label", button.textContent || "");
                    }
                    extra.removeAttribute("hidden");
                    button.setAttribute("aria-expanded", "true");
                    button.textContent = translate("Show less details");
                }
            });
        });
    }

    function bindTimelineItemEnhancer(timeline) {
        if (!timeline || typeof timeline.get_timeline_item !== "function") return false;
        if (timeline[ITEM_BIND_FLAG]) return true;
        const original = timeline.get_timeline_item.bind(timeline);
        timeline.get_timeline_item = function dcoGetTimelineItem(item) {
            const timelineItem = original(item);
            try {
                relocateAdapterTimestamp(timelineItem);
                bindExpandDetailsHandler(timelineItem);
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

        const categories = derivePieceEventCategories(frm, data);
        return wrapActivityCard({
            versionDoc,
            headingText,
            bodyHtml: collapseDetailBlocks(bodyBlocks),
            icon,
            extraClass: "dco-version-piece-activity",
            categories: categories.length ? categories : [CAT_PIECES],
            eventId: `dco-version:${cstr(versionDoc.name)}:pieces`,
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
                .concat(buildOperationsTimelineItems(frm))
                .concat(buildOrderVersionTimelineItems(frm));
        }

        const adapterItems = [];
        const filteredVersions = versions.map((version) => {
            const data = parseVersionData(version);
            if (!data) return version;

            const pieceContents = buildPieceContentsForVersion(version, frm);
            const defaultEdge = buildDefaultEdgeTypeMessage(version, frm, data);
            const operational = buildOperationalResultMessage(version, frm, data);
            const financialInputs = buildFinancialInputMessage(version, frm, data);
            const financial = buildFinancialResultMessage(version, frm, data);

            // Keep Frappe's native timestamp path (get_timeline_item appends
            // comment_when / absolute datetime). relocateAdapterTimestamp moves
            // that real node into the card footer — do not hide_timestamp here.
            pieceContents.forEach((content) => {
                adapterItems.push(
                    makeTimelineItem(version.creation, content, {
                        event_id: `dco-version:${cstr(version.name)}:pieces`,
                        categories: derivePieceEventCategories(frm, data),
                    })
                );
            });
            if (defaultEdge.html) {
                adapterItems.push(
                    makeTimelineItem(version.creation, defaultEdge.html, {
                        event_id: defaultEdge.event_id,
                        categories: defaultEdge.categories || [CAT_EDGE_ADDONS],
                    })
                );
            }
            if (operational.html) {
                adapterItems.push(
                    makeTimelineItem(version.creation, operational.html, {
                        event_id: operational.event_id,
                        categories: operational.categories || [CAT_CALC_COST],
                    })
                );
            }
            if (financialInputs.html) {
                adapterItems.push(
                    makeTimelineItem(version.creation, financialInputs.html, {
                        event_id: financialInputs.event_id,
                        categories: financialInputs.categories || [CAT_CALC_COST],
                    })
                );
            }
            if (financial.html) {
                adapterItems.push(
                    makeTimelineItem(version.creation, financial.html, {
                        event_id: financial.event_id,
                        categories: financial.categories || [CAT_CALC_COST],
                    })
                );
            }

            // Plan approval pointer + factory tracking fields are presented from
            // plan Versions / Production Stage Events / lifecycle Comments.
            // Strip raw technical diffs so sync_order_status / set_order_tracking
            // do not appear as manual user actions.
            const claimedParentFields = []
                .concat(defaultEdge.claimed || [])
                .concat(operational.claimed || [])
                .concat(financialInputs.claimed || [])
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
        const orderVersionItems = buildOrderVersionTimelineItems(frm);
        return baseItems
            .concat(adapterItems)
            .concat(planItems)
            .concat(opsItems)
            .concat(orderVersionItems);
    }

    function mount(frm) {
        if (!frm || frm.doctype !== DOCTYPE) return false;
        const timeline = frm.timeline;
        if (!timeline || typeof timeline.get_version_timeline_contents !== "function") {
            return false;
        }
        if (timeline[BIND_FLAG]) {
            bindTimelineItemEnhancer(timeline);
            bindActivityPrepareFilter(timeline);
            ensurePlanSettingsActivity(frm);
            ensureOperationsActivity(frm);
            updateActivityChrome(frm);
            return true;
        }

        const original = timeline.get_version_timeline_contents.bind(timeline);
        timeline.get_version_timeline_contents = function dcoPieceVersionTimelineContents() {
            return augmentVersionTimeline(this, original);
        };
        bindTimelineItemEnhancer(timeline);
        bindActivityPrepareFilter(timeline);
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
        updateActivityChrome(frm);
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
        ORDER_VERSION_METHOD,
        ACTIVITY_FILTERS,
        CAT_ALL,
        CAT_PIECES,
        CAT_EDGE_ADDONS,
        CAT_CALC_COST,
        CAT_PLANS,
        CAT_PRODUCTION,
        CAT_COMMENTS,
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
        buildFinancialInputMessage,
        FINANCIAL_INPUT_FIELDS,
        buildPlanSettingsActivityHtml,
        buildPlanLifecycleActivityHtml,
        buildPlanActivityHtml,
        buildPlanSettingsTimelineItems,
        ensurePlanSettingsActivity,
        buildOperationsActivityHtml,
        buildOperationsTimelineItems,
        ensureOperationsActivity,
        ensureOrderVersionActivity,
        buildOrderVersionTimelineItems,
        knownOrderVersionNames,
        frappeWindowVersionNames,
        categoryHasLoadedMatch,
        beginCategorySeek,
        collapseDetailBlocks,
        itemMatchesActivityCategory,
        getActiveActivityCategory,
        setActiveActivityCategory,
        activityHasMore,
        loadMoreActivityEvents,
        mergeActivityEvents,
        updateActivityChrome,
        shouldShowCategoryEmptyMessage,
        categoryHistoryStillOpen,
        findActivityScrollParent,
        getTimelineItemsElement,
        reserveTimelineItemsHeight,
        fitReservedTimelineHeight,
        captureActivityScroll,
        restoreActivityScroll,
        resolveUserDisplayName,
        rememberActivityUserLabels,
        refreshActivityFooterActors,
        fillFooterActorNode,
        rewriteSystemCommentActor,
        userLink,
        wrapActivityCard,
        relocateAdapterTimestamp,
        bindTimelineItemEnhancer,
        bindActivityPrepareFilter,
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
            const versionCache = frm && frm[ORDER_VERSION_CACHE];
            if (versionCache && frm.doc && versionCache.orderName !== frm.doc.name) {
                frm[ORDER_VERSION_CACHE] = null;
                frm[ORDER_VERSION_INFLIGHT] = null;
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
                // Historical DCO Versions stay opt-in via Show more events.
                ensurePlanSettingsActivity(frm, { force: true });
                ensureOperationsActivity(frm, { force: true });
            }
        },
    });
})();
