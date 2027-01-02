(() => {
    "use strict";

    if (window.AlmdinaPlanEditSessionUX) return;

    const PLAN_SETTING_FIELDS = Object.freeze([
        "packing_mode",
        "cutting_machine_type",
        "kerf_mm",
        "liner_tool_diameter_mm",
        "handle_recess_tool_diameter_mm",
        "rear_groove_tool_diameter_mm",
        "trim_margin_mm",
        "optimization_time_limit_sec",
        "deduct_edge_thickness",
    ]);
    const TOOL_SETTING_FIELDS = Object.freeze([
        "kerf_mm",
        "liner_tool_diameter_mm",
        "handle_recess_tool_diameter_mm",
        "rear_groove_tool_diameter_mm",
    ]);
    const PLAN_SETTING_SPECS = Object.freeze([
        Object.freeze({
            fieldname: "kerf_mm",
            label: "Saw blade thickness (mm)",
            shortLabel: "Blade",
            fieldtype: "Float",
            min: 0,
            step: "0.1",
            suffix: "mm",
            compact: true,
        }),
        Object.freeze({
            fieldname: "liner_tool_diameter_mm",
            label: "Liner tool diameter (mm)",
            shortLabel: "Liner",
            fieldtype: "Float",
            min: 0,
            step: "0.1",
            suffix: "mm",
            compact: true,
            positive: true,
            layerKind: "liner",
        }),
        Object.freeze({
            fieldname: "handle_recess_tool_diameter_mm",
            label: "Handle recess tool diameter (mm)",
            shortLabel: "Handle recess",
            fieldtype: "Float",
            min: 0,
            step: "0.1",
            suffix: "mm",
            compact: true,
            positive: true,
            layerKind: "recessed_handle_cutout",
        }),
        Object.freeze({
            fieldname: "rear_groove_tool_diameter_mm",
            label: "Rear groove tool diameter (mm)",
            shortLabel: "Rear groove",
            fieldtype: "Float",
            min: 0,
            step: "0.1",
            suffix: "mm",
            compact: true,
            positive: true,
            layerKind: "back_groove",
        }),
        Object.freeze({
            fieldname: "trim_margin_mm",
            label: "Board trim margin",
            shortLabel: "Margin",
            fieldtype: "Float",
            min: 0,
            step: "0.1",
            suffix: "mm",
        }),
        Object.freeze({
            fieldname: "cutting_machine_type",
            label: "Cutting machine type",
            shortLabel: "Cutting machine",
            fieldtype: "Select",
            catalog: "machine_type_catalog",
        }),
        Object.freeze({
            fieldname: "optimization_time_limit_sec",
            label: "Optimization time limit",
            shortLabel: "Time limit",
            fieldtype: "Float",
            min: 0,
            step: "1",
            suffix: "seconds",
        }),
        Object.freeze({
            fieldname: "deduct_edge_thickness",
            label: "Deduct edge banding thickness automatically",
            shortLabel: "Deduct edge banding thickness automatically",
            fieldtype: "Check",
        }),
    ]);
    // Legacy catalog rows still send Arabic labels. Resolve only known stable IDs.
    const CATALOG_MESSAGE_IDS = Object.freeze({
        optimization_catalog: Object.freeze({
            auto: "Automatic",
            auto_pro: "Auto Pro (recommended)",
            deep_search: "Deep Search",
            optimal: "Optimal Search",
            maxrects: "MaxRects",
            guillotine: "Guillotine",
            shelf: "Shelf packing",
            skyline: "Skyline",
            cp_sat_ortools: "Constraint programming — CP-SAT",
            mip_cbc: "Mixed-integer programming — CBC",
            scip: "SCIP solver",
            highs: "HiGHS solver",
            gecode: "Gecode constraint solver",
            chuffed: "Chuffed constraint solver",
            genetic: "Genetic algorithm",
            simulated_annealing: "Simulated annealing",
        }),
        machine_type_catalog: Object.freeze({
            Auto: "Automatic",
            "CNC Router": "CNC Router",
            "Panel Saw": "Panel Saw",
        }),
    });
    const DRAFT_LIKE = new Set(["Draft", "Pending Review", "Rejected"]);
    const ACTIVE_ROUTED_STATUSES = new Set([
        "At Sharyoun",
        "At Drawing",
        "At CNC",
        "At Sanding",
    ]);
    const BLOCKED_PLAN_ACTIONS = [
        // Preview/recalculation remains active while editing; all operations that
        // depend on a persisted plan stay suspended until Save/Cancel.
        // Include both legacy plan_control_actions buttons and modern context-host tools.
        ".dco-approve-cutting-plan",
        ".dco-plan-context-approve",
        ".dco-plan-context-cancel",
        ".dco-print-cutting-plan",
        ".dco-print-split__menu-btn",
        ".dco-export-dxf",
        ".dco-upload-dxf-plan",
        ".dco-open-board-editor",
    ].join(",");
    const ORIGINAL_DISABLED_ATTR = "data-almdina-plan-edit-original-disabled";
    const ORIGINAL_TITLE_ATTR = "data-almdina-plan-edit-original-title";
    const ORIGINAL_HREF_ATTR = "data-almdina-plan-edit-original-href";
    const PHASE_DISABLED_ATTR = "data-almdina-plan-phase-original-disabled";
    const EDITOR_SELECTOR = ".dco-plan-settings-editor";
    const STYLE_ID = "almdina-plan-settings-editor-style-v10";
    const LEGACY_EDITOR_STYLE_IDS = Object.freeze([
        "almdina-plan-settings-editor-style",
        "almdina-plan-settings-editor-style-v4",
        "almdina-plan-settings-editor-style-v5",
        "almdina-plan-settings-editor-style-v6",
        "almdina-plan-settings-editor-style-v7",
        "almdina-plan-settings-editor-style-v8",
        "almdina-plan-settings-editor-style-v9",
    ]);

    function documentContext() {
        return window.AlmdinaDocumentContext || null;
    }

    function stateOwner() {
        return window.AlmdinaPlanWorkspaceState || null;
    }

    function storeFor(frm) {
        const owner = stateOwner();
        return owner && typeof owner.storeFor === "function" ? owner.storeFor(frm) : null;
    }

    function workspaceSnapshot(frm) {
        const store = storeFor(frm);
        return store ? store.snapshot() : null;
    }

    function workspaceData(frm) {
        const state = workspaceSnapshot(frm);
        return state && state.status === "ready" && state.data ? state.data : null;
    }

    function catalogMessageId(catalogName, entryId) {
        const catalog = CATALOG_MESSAGE_IDS[catalogName];
        return catalog && catalog[entryId] ? catalog[entryId] : "";
    }

    function catalogOptions(frm, catalogName, selectedValue) {
        const data = workspaceData(frm);
        const catalog = data && Array.isArray(data[catalogName]) ? data[catalogName] : [];
        const options = catalog
            .map((entry) => {
                const value = String(entry && entry.id || "").trim();
                const messageId = catalogMessageId(catalogName, value);
                return {
                    value,
                    label: messageId || String((entry && entry.label) || value).trim(),
                    canonical: Boolean(messageId),
                    available: entry && entry.available !== false,
                };
            })
            .filter((entry) => entry.value);

        const selected = String(selectedValue ?? "").trim();
        if (selected && !options.some((entry) => entry.value === selected)) {
            options.push({
                value: selected,
                label: selected,
                canonical: false,
                available: true,
                compatibility: true,
            });
        }
        return options;
    }

    function layerVisibility(frm) {
        const owner = window.AlmdinaPlanWorkspaceState;
        const engine = window.AlmdinaMachiningOverlay;
        const row = owner && typeof owner.displayedPlan === "function" ? owner.displayedPlan(frm) : null;
        if (!engine || typeof engine.layersInPlan !== "function") {
            return { readable: false };
        }
        const visible = row
            ? { ...engine.layersInPlan(row) }
            : { readable: false };
        const pieces = frm && frm.doc && frm.doc.pieces;
        if (!Array.isArray(pieces) || typeof engine.requested !== "function") {
            return visible;
        }

        // The order is authoritative for what the next System calculation must
        // machine. Keep persisted-plan layers as a compatibility union so an
        // older/uploaded drawing remains readable without hiding a newly added
        // order requirement. An unloaded child table is not treated as empty.
        visible.readable = true;
        (engine.ADDONS || []).forEach((addon) => {
            if (visible[addon.kind]) return;
            visible[addon.kind] = pieces.some((piece) => engine.requested(piece, addon.kind));
        });
        return visible;
    }

    function planSettingSpecs(frm, values = {}) {
        const layers = layerVisibility(frm);
        return PLAN_SETTING_SPECS.filter((spec) => {
            if (!spec.layerKind) return true;
            return Boolean(layers.readable && layers[spec.layerKind]);
        }).map((spec) => {
            if (spec.fieldtype !== "Select") return spec;
            return {
                ...spec,
                options: catalogOptions(frm, spec.catalog, values[spec.fieldname]),
            };
        });
    }

    function groupPlanSettingSpecs(specs) {
        const tools = [];
        const plan = [];
        (specs || []).forEach((spec) => {
            if (TOOL_SETTING_FIELDS.includes(spec.fieldname)) tools.push(spec);
            else plan.push(spec);
        });
        return { plan, tools };
    }

    function approvedPlanName(frm) {
        const state = workspaceSnapshot(frm);
        if (!state || state.status !== "ready" || !state.data) return null;
        return String(state.data.approved_plan || "").trim();
    }

    function presenterAdapter() {
        return window.AlmdinaPlanWorkspacePresenterAdapter || null;
    }

    function can(frm, capability) {
        const permissions = window.AlmdinaPermissions;
        if (!permissions) return false;
        if (frm && typeof permissions.canDocument === "function") {
            return Boolean(permissions.canDocument(frm, capability));
        }
        return typeof permissions.can === "function" && Boolean(permissions.can(capability));
    }

    function hasActiveProductionStage(frm) {
        return Boolean(String(
            (frm && frm.doc && frm.doc.current_production_stage) || ""
        ).trim());
    }

    function hasProductionRoute(frm) {
        return Boolean(
            hasActiveProductionStage(frm)
            || String((frm && frm.doc && frm.doc.production_path) || "").trim()
        );
    }

    function hasActiveRoutedLifecycle(frm) {
        if (hasActiveProductionStage(frm)) return true;
        const status = String((frm && frm.doc && frm.doc.status) || "").trim();
        return ACTIVE_ROUTED_STATUSES.has(status);
    }

    function isDrawingStage(frm) {
        if (!frm || !frm.doc) return false;
        const status = String(frm.doc.status || "").trim();
        const stageType = String(
            frm.__almdina_stage_type
            || (frm.__almdina_stage_context && frm.__almdina_stage_context.active_stage_type)
            || ""
        ).trim();
        return status === "At Drawing" || stageType === "Drawing";
    }

    function lifecycleAllowsEdit(frm) {
        if (!frm || !frm.doc || frm.doctype !== "Door Cutting Order") return false;
        if (frm.is_new && frm.is_new()) return false;
        if (Number(frm.doc.docstatus || 0) !== 0) return false;
        if ((frm.doc.revision_state || "Current") === "Superseded") return false;

        const approved = approvedPlanName(frm);
        if (approved === null) return false;

        const status = String(frm.doc.status || "Draft").trim();
        if (status === "Draft" && !hasActiveProductionStage(frm)) return true;

        if (approved && !isDrawingStage(frm)) return false;

        if (hasProductionRoute(frm)) return hasActiveRoutedLifecycle(frm);
        return DRAFT_LIKE.has(status);
    }

    function calculationBlocksPlanEdit(frm) {
        const job = window.AlmdinaPlanRecalculationJob;
        return Boolean(job && typeof job.isActive === "function" && job.isActive(frm));
    }

    function canEditPlanSettings(frm) {
        return Boolean(
            can(frm, "edit_optimizer_settings")
            && lifecycleAllowsEdit(frm)
            && !calculationBlocksPlanEdit(frm)
        );
    }

    function isEditing(frm) {
        const state = workspaceSnapshot(frm);
        return Boolean(state && state.editing);
    }

    function planSettingsMayWrite() {
        // Plan settings are edited only through the canonical Cutting Plan workspace.
        // Retired DCO plan fields must never be restored as mutable controls.
        return false;
    }

    function activeSettings(frm) {
        const adapter = presenterAdapter();
        if (adapter && typeof adapter.activeSettings === "function") {
            return adapter.activeSettings(frm);
        }
        const owner = stateOwner();
        const active = owner && typeof owner.activePlan === "function"
            ? owner.activePlan(frm, "System")
            : null;
        return active && active.settings ? { ...active.settings } : null;
    }

    function signalEditChanged(frm) {
        if (frm && typeof frm.trigger === "function") {
            frm.trigger("almdina_edit_session_changed");
        }
    }

    function refreshFieldAccess(frm) {
        const adapter = window.AlmdinaPlanFieldAccessAdapter;
        if (adapter && typeof adapter.apply === "function") adapter.apply(frm);
    }

    function actionSurface(frm) {
        const field = frm && frm.fields_dict && frm.fields_dict.plan_control_actions;
        const wrapper = field && field.$wrapper;
        return wrapper && wrapper.length ? wrapper : null;
    }

    function formRoot$(frm) {
        const wrapper = frm && frm.wrapper;
        if (!wrapper) return null;
        const node = wrapper.nodeType ? wrapper : wrapper[0];
        if (!node) return null;
        return window.jQuery ? window.jQuery(node) : null;
    }

    function contextActionsHost(frm) {
        const root = formRoot$(frm);
        if (!root || !root.length) return null;
        const host = root.find(".dco-plan-context-actions-host").first();
        return host.length ? host : null;
    }

    function actionSuspendHosts(frm) {
        return [actionSurface(frm), contextActionsHost(frm)].filter(Boolean);
    }

    function settingsSlotHost(frm) {
        const root = formRoot$(frm);
        if (!root || !root.length) return null;
        const slot = root.find(".dco-plan-workspace-settings-slot").first();
        return slot.length ? slot : null;
    }

    function planPhase(frm) {
        const coordinator = window.AlmdinaDcoEditSessionCoordinator;
        const state = coordinator && typeof coordinator.snapshot === "function"
            ? coordinator.snapshot(frm)
            : null;
        return state && state.activeKind === "plan" ? state.phase : null;
    }

    function draftCanChange(frm) {
        const coordinator = window.AlmdinaDcoEditSessionCoordinator;
        if (coordinator && typeof coordinator.snapshot === "function") {
            const state = coordinator.snapshot(frm);
            return state.activeKind === "plan" && state.phase === "editing";
        }
        return isEditing(frm);
    }

    function applyRecalculateAvailability(frm, control) {
        const controls = window.AlmdinaPlanControlsUX;
        if (controls && typeof controls.canCalculate === "function") {
            const allowed = controls.canCalculate(frm) === true;
            control.prop("disabled", !allowed);
            control.attr("aria-disabled", allowed ? "false" : "true");
            return;
        }
        // The controls owner is absent only in a partial page. An open edit
        // session must not keep the disabled state captured before it started.
        if (isEditing(frm)) {
            control.prop("disabled", false);
            control.attr("aria-disabled", "false");
        }
    }

    function syncPhaseLocks(frm) {
        const wrapper = actionSurface(frm);
        if (!wrapper) return;
        const phase = planPhase(frm);
        const locked = phase === "starting" || phase === "saving" || phase === "cancelling";
        wrapper.find("[data-almdina-plan-setting]").each((_, element) => {
            const control = $(element);
            if (locked) {
                if (control.attr(PHASE_DISABLED_ATTR) === undefined) {
                    control.attr(PHASE_DISABLED_ATTR, control.prop("disabled") ? "1" : "0");
                }
                control.prop("disabled", true).attr("aria-disabled", "true");
            } else {
                const original = control.attr(PHASE_DISABLED_ATTR);
                if (original === undefined) return;
                control.prop("disabled", original === "1")
                    .attr("aria-disabled", original === "1" ? "true" : "false")
                    .removeAttr(PHASE_DISABLED_ATTR);
            }
        });
        const scopes = [wrapper, settingsSlotHost(frm)].filter(Boolean);
        scopes.forEach((scope) => {
            scope.find(".dco-recalculate-plan").each((_, element) => {
                const control = $(element);
                if (locked) {
                    control.prop("disabled", true).attr("aria-disabled", "true");
                    return;
                }
                control.removeAttr(PHASE_DISABLED_ATTR);
                applyRecalculateAvailability(frm, control);
            });
        });
    }

    function setPlanActionsSuspended(frm, suspended) {
        const hosts = actionSuspendHosts(frm);
        if (!hosts.length) return;
        const suspendedTitle = translate("Unavailable while editing cutting settings");
        hosts.forEach((wrapper) => {
            wrapper.find(BLOCKED_PLAN_ACTIONS).each((_, element) => {
                const button = $(element);
                const node = element;
                const isAnchor = String((node && node.tagName) || "").toUpperCase() === "A";
                if (suspended) {
                    if (button.attr(ORIGINAL_DISABLED_ATTR) === undefined) {
                        button.attr(
                            ORIGINAL_DISABLED_ATTR,
                            button.prop("disabled") || button.attr("aria-disabled") === "true" ? "1" : "0"
                        );
                    }
                    if (button.attr(ORIGINAL_TITLE_ATTR) === undefined) {
                        const existingTitle = button.attr("title");
                        button.attr(ORIGINAL_TITLE_ATTR, existingTitle == null ? "" : String(existingTitle));
                    }
                    if (isAnchor && button.attr(ORIGINAL_HREF_ATTR) === undefined) {
                        const href = button.attr("href") || button.attr("data-almdina-href") || "";
                        button.attr(ORIGINAL_HREF_ATTR, href);
                    }
                    if (isAnchor) {
                        const href = button.attr("href") || button.attr("data-almdina-href") || "";
                        if (href) button.attr("data-almdina-href", href);
                        button.removeAttr("href")
                            .attr("role", "link")
                            .attr("tabindex", "-1")
                            .addClass("is-disabled");
                    } else {
                        button.prop("disabled", true);
                    }
                    button.attr("aria-disabled", "true").attr("title", suspendedTitle);
                    return;
                }
                const original = button.attr(ORIGINAL_DISABLED_ATTR);
                if (original === undefined) return;
                const wasDisabled = original === "1";
                if (isAnchor) {
                    const href = button.attr(ORIGINAL_HREF_ATTR) || button.attr("data-almdina-href") || "";
                    button.removeClass("is-disabled").removeAttr("tabindex");
                    if (wasDisabled) {
                        button.removeAttr("href")
                            .attr("aria-disabled", "true")
                            .attr("tabindex", "-1")
                            .addClass("is-disabled");
                        if (href) button.attr("data-almdina-href", href);
                    } else if (href) {
                        button.attr("href", href)
                            .attr("aria-disabled", "false")
                            .removeAttr("data-almdina-href");
                    } else {
                        button.attr("aria-disabled", "false");
                    }
                } else {
                    button.prop("disabled", wasDisabled);
                    button.attr("aria-disabled", wasDisabled ? "true" : "false");
                }
                const originalTitle = button.attr(ORIGINAL_TITLE_ATTR);
                if (originalTitle === undefined || originalTitle === "") {
                    button.removeAttr("title");
                } else {
                    button.attr("title", originalTitle);
                }
                button.removeAttr(ORIGINAL_DISABLED_ATTR);
                button.removeAttr(ORIGINAL_TITLE_ATTR);
                button.removeAttr(ORIGINAL_HREF_ATTR);
            });
        });
    }

    function translate(message, replacements) {
        const locale = window.AlmdinaLocale;
        if (locale && typeof locale.translate === "function") {
            return locale.translate(message, replacements);
        }
        if (typeof __ === "function") {
            return replacements === undefined ? __(message) : __(message, replacements);
        }
        return String(message == null ? "" : message);
    }

    function uiDirection() {
        const locale = window.AlmdinaLocale;
        if (locale && typeof locale.direction === "function") {
            const value = locale.direction();
            if (value === "ltr" || value === "rtl") return value;
        }
        const dir = document.documentElement && document.documentElement.getAttribute("dir");
        return dir === "ltr" ? "ltr" : "rtl";
    }

    function escapeHtml(value) {
        if (frappe.utils && typeof frappe.utils.escape_html === "function") {
            return frappe.utils.escape_html(String(value ?? ""));
        }
        return String(value ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }

    function installEditorStyles() {
        LEGACY_EDITOR_STYLE_IDS.forEach((id) => {
            const legacy = document.getElementById(id);
            if (legacy) legacy.remove();
        });
        let style = document.getElementById(STYLE_ID);
        if (!style) {
            style = document.createElement("style");
            style.id = STYLE_ID;
            document.head.appendChild(style);
        }
        // Match read-only chips: shared shell tokens, readable values, no overlay clash.
        style.textContent = `
            .dco-plan-workspace-settings-slot > .dco-plan-settings-editor,
            .dco-plan-settings-editor {
                --dco-settings-chip-min-height: 26px;
                --dco-settings-chip-pad-block: 3px;
                --dco-settings-chip-pad-inline: 9px;
                --dco-settings-chip-gap: 5px;
                --dco-settings-chip-font: 11px;
                --dco-settings-chip-radius: 999px;
                --dco-settings-chip-border: var(--alm-card-border, var(--border-color, #e2e8f0));
                --dco-settings-chip-bg: var(--alm-surface-muted, #f4f6f8);
                --dco-settings-chip-label: var(--alm-text-muted, var(--text-muted, #5f6b78));
                --dco-settings-chip-value: var(--alm-text-strong, #101828);
                display: inline-flex !important;
                flex-wrap: wrap !important;
                align-items: center !important;
                gap: 6px !important;
                width: auto !important;
                max-width: 100% !important;
                margin: 0 !important;
                padding: 0 !important;
                border: 0 !important;
                border-radius: 0 !important;
                background: transparent !important;
                box-shadow: none !important;
                overflow: visible !important;
                box-sizing: border-box !important;
            }
            .dco-plan-settings-editor__sheet,
            .dco-plan-settings-editor__settings-row,
            .dco-plan-settings-editor__groups,
            .dco-plan-settings-editor__grid,
            .dco-plan-settings-editor__tool-row,
            .dco-plan-settings-editor__check-row {
                display: inline-flex !important;
                flex-wrap: wrap !important;
                align-items: center !important;
                gap: 6px !important;
                width: auto !important;
                max-width: 100% !important;
                min-width: 0 !important;
                margin: 0 !important;
                padding: 0 !important;
                border: 0 !important;
                background: transparent !important;
                box-shadow: none !important;
                box-sizing: border-box !important;
            }
            .dco-plan-settings-editor__settings-row,
            .dco-plan-settings-editor__groups {
                flex: 1 1 auto !important;
            }
            .dco-plan-settings-editor__grid,
            .dco-plan-settings-editor__tool-row,
            .dco-plan-settings-editor__check-row {
                flex: 0 1 auto !important;
            }
            .dco-plan-settings-editor__lead,
            .dco-plan-settings-editor__icon {
                display: none !important;
            }
            .dco-plan-settings-editor__field {
                display: inline-flex !important;
                flex: 0 0 auto !important;
                flex-direction: row !important;
                align-items: center !important;
                gap: var(--dco-settings-chip-gap) !important;
                min-width: 0 !important;
                min-height: var(--dco-settings-chip-min-height) !important;
                height: auto !important;
                margin: 0 !important;
                padding: var(--dco-settings-chip-pad-block) var(--dco-settings-chip-pad-inline) !important;
                border: 1px solid var(--dco-settings-chip-border) !important;
                border-radius: var(--dco-settings-chip-radius) !important;
                background: var(--dco-settings-chip-bg) !important;
                box-shadow: none !important;
                color: var(--dco-settings-chip-label) !important;
                font-size: var(--dco-settings-chip-font) !important;
                font-weight: 750 !important;
                line-height: 1.2 !important;
                white-space: nowrap !important;
                box-sizing: border-box !important;
            }
            .dco-plan-settings-editor__field--check {
                padding-inline-end: 10px !important;
            }
            .dco-plan-settings-editor__field--check label {
                display: inline-flex !important;
                align-items: center !important;
                gap: 6px !important;
                min-height: 18px !important;
                margin: 0 !important;
                font-size: var(--dco-settings-chip-font) !important;
                font-weight: 750 !important;
                color: var(--dco-settings-chip-label) !important;
                white-space: nowrap !important;
                cursor: pointer !important;
            }
            .dco-plan-settings-editor__field--check input[type="checkbox"] {
                width: 14px !important;
                height: 14px !important;
                margin: 0 !important;
                flex: 0 0 auto !important;
                accent-color: var(--alm-accent, #2563eb);
            }
            .dco-plan-settings-editor__field > label {
                margin: 0 !important;
                font-size: var(--dco-settings-chip-font) !important;
                font-weight: 750 !important;
                color: var(--dco-settings-chip-label) !important;
                line-height: 1.2 !important;
                white-space: nowrap !important;
                flex: 0 0 auto !important;
            }
            .dco-plan-settings-editor__input-wrap {
                display: inline-flex !important;
                flex-direction: row !important;
                align-items: center !important;
                gap: 4px !important;
                position: static !important;
                flex: 0 0 auto !important;
                min-width: 0 !important;
                max-width: none !important;
                /* Keep value → spinner → unit order at the field end in RTL/LTR. */
                direction: ltr !important;
            }
            .dco-plan-settings-editor .form-control {
                width: auto !important;
                min-width: 4.75ch !important;
                max-width: none !important;
                min-height: 0 !important;
                height: auto !important;
                margin: 0 !important;
                padding: 0 !important;
                border: 0 !important;
                border-radius: 0 !important;
                background: transparent !important;
                box-shadow: none !important;
                font-size: var(--dco-settings-chip-font) !important;
                font-weight: 700 !important;
                line-height: 1.2 !important;
                color: var(--dco-settings-chip-value) !important;
                text-align: start !important;
                direction: ltr !important;
                flex: 0 0 auto !important;
            }
            /* Native steppers stay at the inline-end of the number text. */
            .dco-plan-settings-editor input[type="number"].form-control {
                min-width: 7ch !important;
                width: auto !important;
                max-width: 10ch !important;
                padding-inline-end: 1.35em !important;
                -moz-appearance: number-input !important;
                appearance: auto !important;
                field-sizing: content;
                font-variant-numeric: tabular-nums !important;
                font-weight: 700 !important;
            }
            .dco-plan-settings-editor input[type="number"].form-control::-webkit-outer-spin-button,
            .dco-plan-settings-editor input[type="number"].form-control::-webkit-inner-spin-button {
                -webkit-appearance: inner-spin-button !important;
                opacity: 1 !important;
                display: inline-block !important;
                height: 1.1em !important;
                margin: 0 !important;
                margin-inline-start: 2px !important;
                pointer-events: auto !important;
            }
            .dco-plan-settings-editor__field[data-tool-diameter="1"] input[type="number"].form-control {
                min-width: 6.5ch !important;
                max-width: 9ch !important;
            }
            .dco-plan-settings-editor select.form-control {
                min-width: 7.5em !important;
                width: auto !important;
                max-width: 12em !important;
                padding-inline-end: 1.15em !important;
                cursor: pointer !important;
                appearance: none !important;
                -webkit-appearance: none !important;
                background-image: none !important;
            }
            .dco-plan-settings-editor .form-control:focus {
                outline: none !important;
                box-shadow: none !important;
                border: 0 !important;
            }
            .dco-plan-settings-editor__field:focus-within {
                border-color: color-mix(in srgb, var(--alm-accent, #2563eb) 45%, var(--dco-settings-chip-border)) !important;
                background: color-mix(in srgb, var(--alm-accent, #2563eb) 6%, var(--dco-settings-chip-bg)) !important;
            }
            .dco-plan-settings-editor__suffix {
                position: static !important;
                inset: auto !important;
                transform: none !important;
                display: inline !important;
                flex: 0 0 auto !important;
                margin: 0 !important;
                padding: 0 !important;
                pointer-events: none !important;
                color: var(--dco-settings-chip-value) !important;
                font-size: var(--dco-settings-chip-font) !important;
                font-weight: 850 !important;
                line-height: 1.2 !important;
                white-space: nowrap !important;
                direction: ltr !important;
            }
            .dco-plan-settings-editor__footer {
                display: inline-flex !important;
                flex: 0 0 auto !important;
                margin: 0 !important;
            }
            .dco-plan-settings-editor__action-bar,
            .dco-plan-settings-editor__action-bar.is-edit-layout,
            .dco-plan-settings-editor__action-bar.is-stale,
            .dco-plan-settings-editor__action-bar.is-calculating {
                display: inline-flex !important;
                flex-direction: row !important;
                align-items: center !important;
                justify-content: flex-start !important;
                gap: 6px !important;
                padding: 0 !important;
                border: 0 !important;
                background: transparent !important;
                color: var(--alm-warning, #b45309) !important;
            }
            .dco-plan-settings-editor__stale-copy {
                flex: 0 1 auto !important;
                margin: 0 !important;
                padding: 4px 10px !important;
                border: 1px solid #f0c36d !important;
                border-radius: 999px !important;
                background: var(--alm-warning-bg, #fff7e8) !important;
                color: var(--alm-warning, #b45309) !important;
                font-size: 11px !important;
                font-weight: 800 !important;
                line-height: 1.3 !important;
                white-space: normal !important;
                max-width: min(100%, 22rem) !important;
            }
            .dco-plan-settings-editor__trial-chip {
                display: inline-flex !important;
                align-items: center !important;
                gap: 6px !important;
                min-height: var(--dco-settings-chip-min-height) !important;
                margin: 0 !important;
                padding: var(--dco-settings-chip-pad-block) 9px !important;
                border: 1px dashed var(--dco-settings-chip-border) !important;
                border-radius: var(--dco-settings-chip-radius) !important;
                background: var(--dco-settings-chip-bg) !important;
                color: var(--dco-settings-chip-value) !important;
                font-size: var(--dco-settings-chip-font) !important;
                font-weight: 800 !important;
                line-height: 1.2 !important;
                cursor: help !important;
            }
            .dco-plan-settings-editor__trial-chip[hidden],
            .dco-plan-settings-editor__stale-copy[hidden] {
                display: none !important;
            }
            .dco-plan-settings-editor__recalc-slot {
                flex: 0 0 auto !important;
            }
            .dco-plan-settings-editor__recalc-btn.btn::before {
                content: "↻";
                margin-inline-end: 6px;
                font-size: 12px;
                line-height: 1;
            }
            .dco-plan-settings-editor__recalc-btn.btn {
                min-height: var(--dco-settings-chip-min-height) !important;
                height: var(--dco-settings-chip-min-height) !important;
                padding: 0 10px !important;
                line-height: 1 !important;
                border-radius: var(--dco-settings-chip-radius) !important;
                font-size: var(--dco-settings-chip-font) !important;
                font-weight: 800 !important;
                border-color: var(--alm-accent, #2563eb) !important;
                background: var(--alm-accent, #2563eb) !important;
                color: var(--alm-on-primary, #fff) !important;
                white-space: nowrap !important;
                box-shadow: none !important;
                display: inline-flex !important;
                align-items: center !important;
                justify-content: center !important;
            }
            .dco-plan-settings-editor__recalc-btn.btn:disabled {
                opacity: 0.55 !important;
            }
            body.dco-plan-settings-edit-active [data-fieldname="plan_control_actions"] > .dco-plan-stale-banner,
            body.dco-plan-settings-edit-active [data-fieldname="plan_control_actions"] > .dco-plan-recalc-action-bar,
            [data-fieldname="plan_control_actions"]:has(.dco-plan-settings-editor) > .dco-plan-stale-banner,
            [data-fieldname="plan_control_actions"]:has(.dco-plan-settings-editor) > .dco-plan-recalc-action-bar {
                display: none !important;
            }
            @media (max-width: 575px) {
                .dco-plan-settings-editor,
                .dco-plan-settings-editor__sheet,
                .dco-plan-settings-editor__settings-row,
                .dco-plan-settings-editor__groups {
                    width: 100% !important;
                }
                .dco-plan-settings-editor__footer {
                    width: auto !important;
                }
                .dco-plan-settings-editor__action-bar {
                    flex-wrap: wrap !important;
                }
            }
            @media (max-width: 720px) {
                .dco-plan-settings-editor,
                .dco-plan-settings-editor__sheet,
                .dco-plan-settings-editor__settings-row,
                .dco-plan-settings-editor__groups,
                .dco-plan-settings-editor__footer,
                .dco-plan-settings-editor__action-bar,
                .dco-plan-settings-editor__action-bar.is-edit-layout,
                .dco-plan-settings-editor__action-bar.is-stale,
                .dco-plan-settings-editor__action-bar.is-calculating {
                    display: flex !important;
                    flex-direction: column !important;
                    align-items: stretch !important;
                    width: 100% !important;
                    gap: 8px !important;
                }
                .dco-plan-settings-editor__grid,
                .dco-plan-settings-editor__tool-row,
                .dco-plan-settings-editor__check-row {
                    display: grid !important;
                    grid-template-columns: 1fr !important;
                    width: 100% !important;
                    gap: 8px !important;
                }
                .dco-plan-settings-editor__field,
                .dco-plan-settings-editor__field--check {
                    display: flex !important;
                    flex-direction: row !important;
                    align-items: center !important;
                    justify-content: space-between !important;
                    width: 100% !important;
                    min-height: 44px !important;
                    padding: 6px 10px !important;
                    border-radius: 10px !important;
                    font-size: 14px !important;
                    white-space: normal !important;
                    gap: 10px !important;
                }
                .dco-plan-settings-editor__field > label,
                .dco-plan-settings-editor__field--check label {
                    flex: 1 1 auto !important;
                    min-width: 0 !important;
                    font-size: 14px !important;
                    line-height: 1.35 !important;
                    white-space: normal !important;
                }
                .dco-plan-settings-editor__field--check input[type="checkbox"] {
                    width: 22px !important;
                    height: 22px !important;
                }
                .dco-plan-settings-editor__input-wrap {
                    flex: 0 0 auto !important;
                }
                .dco-plan-settings-editor .form-control,
                .dco-plan-settings-editor input[type="number"].form-control,
                .dco-plan-settings-editor select.form-control,
                .dco-plan-settings-editor__field[data-tool-diameter] input[type="number"].form-control {
                    min-height: 36px !important;
                    min-width: 4.5rem !important;
                    max-width: 9rem !important;
                    padding: 4px 8px !important;
                    border: 1px solid var(--alm-border, #d0d7de) !important;
                    border-radius: 8px !important;
                    background: var(--alm-card, #fff) !important;
                    color: var(--alm-text-strong, #101828) !important;
                    font-size: 16px !important;
                    font-weight: 750 !important;
                }
                .dco-plan-settings-editor .form-control:focus {
                    border: 1px solid var(--alm-accent, #2563eb) !important;
                    box-shadow: none !important;
                }
                .dco-plan-settings-editor__suffix {
                    font-size: 13px !important;
                }
                .dco-plan-settings-editor__stale-copy {
                    max-width: 100% !important;
                    font-size: 13px !important;
                }
                .dco-plan-settings-editor__recalc-slot,
                .dco-plan-settings-editor__recalc-btn.btn {
                    width: 100% !important;
                    min-height: 44px !important;
                    height: auto !important;
                    font-size: 14px !important;
                }
            }
            @media (min-width: 480px) and (max-width: 720px) {
                .dco-plan-settings-editor__grid,
                .dco-plan-settings-editor__tool-row {
                    grid-template-columns: 1fr 1fr !important;
                }
                .dco-plan-settings-editor__check-row {
                    grid-template-columns: 1fr !important;
                }
            }
        `;
    }

    function selectOptions(spec, value) {
        return (spec.options || []).map((option) => {
            const selected = String(option.value) === String(value ?? "") ? " selected" : "";
            const disabled = option.available === false ? " disabled" : "";
            const label = option.canonical ? translate(option.label) : String(option.label || "");
            const text = option.available === false
                ? translate("{0} — currently unavailable", [label])
                : label;
            return `<option value="${escapeHtml(option.value)}"${selected}${disabled}>${escapeHtml(text)}</option>`;
        }).join("");
    }

    function edgeDeductionOff(value) {
        return value === false || value === 0 || value === "0" || String(value || "").toLowerCase() === "false";
    }

    function fieldMarkup(spec, value) {
        const fieldname = escapeHtml(spec.fieldname);
        const label = escapeHtml(translate(spec.shortLabel || spec.label));
        const compact = spec.compact ? ' data-tool-diameter="1"' : "";
        if (spec.fieldtype === "Check") {
            const checked = !edgeDeductionOff(value);
            return `
                <div class="dco-plan-settings-editor__field dco-plan-settings-editor__field--check" data-fieldname="${fieldname}">
                    <label for="dco-plan-setting-${fieldname}">
                        <input
                            id="dco-plan-setting-${fieldname}"
                            type="checkbox"
                            ${checked ? "checked" : ""}
                            data-almdina-plan-setting="${fieldname}"
                        >
                        <span>${label}</span>
                    </label>
                </div>
            `;
        }
        if (spec.fieldtype === "Select") {
            return `
                <div class="dco-plan-settings-editor__field" data-fieldname="${fieldname}">
                    <label for="dco-plan-setting-${fieldname}">${label}</label>
                    <div class="dco-plan-settings-editor__input-wrap">
                        <select id="dco-plan-setting-${fieldname}" class="form-control" data-almdina-plan-setting="${fieldname}">
                            ${selectOptions(spec, value)}
                        </select>
                    </div>
                </div>
            `;
        }
        const suffix = spec.suffix ? escapeHtml(translate(spec.suffix)) : "";
        const wrapClass = suffix
            ? "dco-plan-settings-editor__input-wrap has-suffix"
            : "dco-plan-settings-editor__input-wrap";
        return `
            <div class="dco-plan-settings-editor__field"${compact} data-fieldname="${fieldname}">
                <label for="dco-plan-setting-${fieldname}">${label}</label>
                <div class="${wrapClass}">
                    <input
                        id="dco-plan-setting-${fieldname}"
                        class="form-control"
                        type="number"
                        inputmode="decimal"
                        min="${escapeHtml(spec.min ?? 0)}"
                        step="${escapeHtml(spec.step || "any")}"
                        value="${escapeHtml(value ?? "")}"
                        data-almdina-plan-setting="${fieldname}"
                    >
                    ${suffix ? `<span class="dco-plan-settings-editor__suffix">${suffix}</span>` : ""}
                </div>
            </div>
        `;
    }

    function editorHost(frm) {
        // Prefer the workspace settings slot so edit chips replace the read chips
        // in the same place. While the phone dialog is open, the same editor
        // node is hosted there so the draft is not copied into a second form.
        const dialog = window.AlmdinaPlanSettingsDialogUX;
        if (dialog && typeof dialog.editingHost === "function") {
            const adopted = dialog.editingHost(frm);
            if (adopted && adopted.length) return adopted;
        }
        return settingsSlotHost(frm) || actionSurface(frm);
    }

    function markEditorDirty(host, dirty) {
        if (!host || !host.length) return;
        host.children(EDITOR_SELECTOR).first().toggleClass("is-dirty", Boolean(dirty));
    }

    function patchFromControl(store, control, frm) {
        if (!draftCanChange(frm)) return;
        const input = $(control);
        const fieldname = String(input.attr("data-almdina-plan-setting") || "");
        if (!PLAN_SETTING_FIELDS.includes(fieldname)) return;
        const state = store.snapshot();
        const spec = planSettingSpecs(frm, state && state.draft || {})
            .find((entry) => entry.fieldname === fieldname);
        if (!spec) return;
        const raw = spec.fieldtype === "Check" ? input.prop("checked") : input.val();
        const value = spec.fieldtype === "Check"
            ? (raw ? 1 : 0)
            : spec.fieldtype === "Float"
            ? (String(raw ?? "").trim() === "" ? null : Number(raw))
            : String(raw ?? "");
        store.patchDraft({ [fieldname]: value });
    }

    function editorStructureKey(frm, specs) {
        const fields = (specs || []).map((spec) => {
            const options = (spec.options || [])
                .map((option) => `${option.value}${option.available === false ? "!" : ""}`)
                .join(",");
            return `${spec.fieldname}:${spec.fieldtype}:${options}`;
        }).join("|");
        return `${frm && frm.doc && frm.doc.name || ""}::${uiDirection()}::check-end-v1::${fields}`;
    }

    function rememberEditorFocus() {
        const active = typeof document !== "undefined" ? document.activeElement : null;
        if (!active || !active.id || !String(active.id).startsWith("dco-plan-setting-")) return null;
        return {
            id: active.id,
            start: active.selectionStart,
            end: active.selectionEnd,
        };
    }

    function restoreEditorFocus(host, memory) {
        if (!host || !memory || !memory.id) return;
        const control = host.find(`[id="${memory.id}"]`).first();
        if (!control.length) return;
        const node = control.get(0);
        if (node && typeof node.focus === "function") node.focus();
        if (
            node
            && memory.start != null
            && memory.end != null
            && typeof node.setSelectionRange === "function"
        ) {
            node.setSelectionRange(memory.start, memory.end);
        }
    }

    function mountDraftControls(frm) {
        const store = storeFor(frm);
        const state = store && store.snapshot();
        const host = editorHost(frm);
        if (!store || !state || !state.editing || !host) return false;

        installEditorStyles();
        const specs = planSettingSpecs(frm, state.draft || {});
        const structureKey = editorStructureKey(frm, specs);
        const current = host.children(EDITOR_SELECTOR).first();
        if (current.length && current.attr("data-editor-structure") === structureKey) {
            markEditorDirty(host, state.dirty);
            return true;
        }

        const focusMemory = rememberEditorFocus();
        host.children(EDITOR_SELECTOR).remove();
        const groups = groupPlanSettingSpecs(specs);
        const draft = state.draft || {};
        const planFields = groups.plan
            .filter((spec) => spec.fieldtype !== "Check")
            .map((spec) => fieldMarkup(spec, draft[spec.fieldname]))
            .join("");
        const toolFields = groups.tools
            .map((spec) => fieldMarkup(spec, draft[spec.fieldname]))
            .join("");
        const checkFields = groups.plan
            .filter((spec) => spec.fieldtype === "Check")
            .map((spec) => fieldMarkup(spec, draft[spec.fieldname]))
            .join("");
        host.prepend(`
            <section class="dco-plan-settings-editor${state.dirty ? " is-dirty" : ""}" data-editor-structure="${escapeHtml(structureKey)}" dir="${escapeHtml(uiDirection())}" aria-label="${escapeHtml(translate("Cutting plan settings"))}">
                <div class="dco-plan-settings-editor__sheet">
                    <div class="dco-plan-settings-editor__settings-row">
                        <div class="dco-plan-settings-editor__lead">
                            <span class="dco-plan-settings-editor__icon" aria-hidden="true"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 4.5h3.2M8.2 4.5h5.3M2.5 11.5h5.3M10.3 11.5h3.2"/><circle cx="7" cy="4.5" r="1.6"/><circle cx="9.2" cy="11.5" r="1.6"/></svg></span>
                            <span class="dco-plan-settings-editor__lead-text">${escapeHtml(translate("Cutting settings"))}</span>
                        </div>
                        <div class="dco-plan-settings-editor__groups">
                            <div class="dco-plan-settings-editor__grid" data-settings-group="plan">${planFields}</div>
                            <div class="dco-plan-settings-editor__grid dco-plan-settings-editor__tool-row" data-settings-group="tools">${toolFields}</div>
                            <div class="dco-plan-settings-editor__grid dco-plan-settings-editor__check-row" data-settings-group="checks">${checkFields}</div>
                        </div>
                        <div class="dco-plan-settings-editor__footer">
                            <div class="dco-plan-settings-editor__action-bar is-edit-layout">
                                <div class="dco-plan-settings-editor__recalc-slot" data-role="recalc"></div>
                                <span class="dco-plan-settings-editor__trial-chip" data-role="trial" hidden></span>
                                <p class="dco-plan-settings-editor__stale-copy" data-role="stale" hidden></p>
                            </div>
                        </div>
                    </div>
                </div>
            </section>
        `);
        const editor = host.children(EDITOR_SELECTOR).first();
        editor.find("[data-almdina-plan-setting]")
            .off("input.almdinaPlanEdit change.almdinaPlanEdit")
            .on("input.almdinaPlanEdit change.almdinaPlanEdit", function onSettingChanged() {
                if (!draftCanChange(frm)) return;
                patchFromControl(store, this, frm);
                const current = store.snapshot();
                markEditorDirty(host, Boolean(current && current.dirty));
            });
        restoreEditorFocus(host, focusMemory);
        return true;
    }

    function syncEditorChrome(frm) {
        const host = editorHost(frm);
        if (!host || !isEditing(frm)) return;
        const editor = host.children(EDITOR_SELECTOR).first();
        if (!editor.length) return;

        const controls = window.AlmdinaPlanControlsUX;
        if (controls && typeof controls.syncRecalculateButton === "function") {
            controls.syncRecalculateButton(frm);
        }

        const fastSave = window.AlmdinaFastSaveUX;
        if (fastSave && typeof fastSave.renderStaleState === "function") {
            fastSave.renderStaleState(frm);
        }
        const dialog = window.AlmdinaPlanSettingsDialogUX;
        if (dialog && typeof dialog.sync === "function") dialog.sync(frm);
    }

    function unmountDraftControls(frm) {
        const dialog = window.AlmdinaPlanSettingsDialogUX;
        if (dialog && typeof dialog.releaseEditor === "function") dialog.releaseEditor(frm);
        const hosts = [settingsSlotHost(frm), actionSurface(frm)].filter(Boolean);
        hosts.forEach((wrapper) => {
            wrapper.children(EDITOR_SELECTOR).remove();
            // Also clear nested editors if a previous paint left one deeper.
            wrapper.find(EDITOR_SELECTOR).remove();
        });
        if (dialog && typeof dialog.sync === "function") dialog.sync(frm);
    }

    function focusDraftControl(frm, fieldname) {
        const host = editorHost(frm);
        if (!host) return false;
        const control = host.find(`[data-almdina-plan-setting="${fieldname}"]`).first();
        if (!control.length) return false;
        control.trigger("focus");
        if (control.is("input") && control[0] && typeof control[0].select === "function") {
            control[0].select();
        }
        return true;
    }

    function validateDraft(draft, frm = window.cur_frm) {
        const values = draft || {};
        for (const spec of planSettingSpecs(frm, values)) {
            const value = values[spec.fieldname];
            if (spec.fieldtype === "Check") continue;
            if (spec.fieldtype === "Select") {
                const normalized = String(value ?? "").trim();
                const selected = (spec.options || []).find((option) => option.value === normalized);
                const label = translate(spec.label);
                if (!normalized || !selected || selected.available === false) {
                    return translate("A valid value is required for {0}.", [label]);
                }
                continue;
            }
            const label = translate(spec.label);
            if (value === null || value === undefined || value === "" || !Number.isFinite(Number(value))) {
                return translate("The value entered for {0} is not valid.", [label]);
            }
            if (Number(value) < Number(spec.min || 0)) {
                return translate("{0} cannot be negative.", [label]);
            }
            if (spec.positive && !(Number(value) > 0)) {
                return translate("{0} must be greater than zero.", [label]);
            }
        }
        return "";
    }

    function projectCurrent(frm) {
        const adapter = presenterAdapter();
        if (adapter && typeof adapter.project === "function") adapter.project(frm);
    }

    async function ensureLoaded(frm) {
        const owner = stateOwner();
        const state = workspaceSnapshot(frm);
        if (state && state.status === "ready") return state;
        if (!owner || typeof owner.load !== "function") return state;
        return owner.load(frm);
    }

    function sessionIsCurrent(frm, sessionContext) {
        if (!sessionContext) return window.cur_frm === frm;
        const coordinator = editSessionCoordinator();
        return Boolean(
            coordinator
            && typeof coordinator.isSessionCurrent === "function"
            && coordinator.isSessionCurrent(frm, sessionContext)
        );
    }

    function scheduleSessionFocus(frm, sessionContext, fieldname) {
        const context = documentContext();
        const focus = () => {
            if (sessionIsCurrent(frm, sessionContext)) focusDraftControl(frm, fieldname);
        };
        if (context && typeof context.scheduleFrame === "function") {
            context.scheduleFrame(frm, "plan-edit-session-focus", focus);
            return;
        }
        focus();
    }

    async function startEditing(frm, sessionContext = null) {
        if (calculationBlocksPlanEdit(frm)) {
            return false;
        }
        if (!can(frm, "edit_optimizer_settings")) {
            frappe.msgprint(translate("You do not have permission to edit the cutting plan settings."));
            return false;
        }
        if (frm.is_dirty && frm.is_dirty()) {
            frappe.msgprint(translate("Save or cancel the current order changes before editing the cutting plan settings."));
            return false;
        }

        await ensureLoaded(frm);
        if (!sessionIsCurrent(frm, sessionContext)) return false;
        if (!lifecycleAllowsEdit(frm)) {
            frappe.msgprint(translate("The current order status does not allow editing the cutting plan settings."));
            return false;
        }

        const store = storeFor(frm);
        const seed = activeSettings(frm);
        if (!store || !seed) {
            frappe.msgprint(translate("There is no cutting plan whose settings can be edited right now."));
            return false;
        }
        store.beginEdit(seed);
        refreshFieldAccess(frm);
        setPlanActionsSuspended(frm, true);
        signalEditChanged(frm);
        schedule(frm);
        scheduleSessionFocus(frm, sessionContext, "kerf_mm");
        return true;
    }

    async function cancelEditing(frm, sessionContext = null) {
        if (!sessionIsCurrent(frm, sessionContext)) return false;
        if (!isEditing(frm)) return false;
        const store = storeFor(frm);
        if (store) store.cancelEdit();
        unmountDraftControls(frm);
        setPlanActionsSuspended(frm, false);
        projectCurrent(frm);
        refreshFieldAccess(frm);
        signalEditChanged(frm);
        return true;
    }

    async function saveEditing(frm, sessionContext = null) {
        if (!sessionIsCurrent(frm, sessionContext)) return false;
        if (!isEditing(frm)) return false;
        if (!canEditPlanSettings(frm)) {
            await cancelEditing(frm, sessionContext);
            if (!sessionIsCurrent(frm, sessionContext)) return false;
            frappe.msgprint(translate("The current order status no longer allows you to edit the cutting plan settings."));
            return false;
        }

        const store = storeFor(frm);
        const state = store && store.snapshot();
        const api = window.AlmdinaPlanWorkspaceAPI;
        if (!store || !state || !api || typeof api.saveSettings !== "function") return false;

        const validationMessage = validateDraft(state.draft || {}, frm);
        if (validationMessage) {
            frappe.msgprint(validationMessage);
            const specs = planSettingSpecs(frm, state.draft || {});
            focusDraftControl(
                frm,
                specs.find((spec) => {
                    const value = (state.draft || {})[spec.fieldname];
                    if (spec.fieldtype === "Check") return false;
                    if (spec.fieldtype === "Select") {
                        const selected = (spec.options || []).find(
                            (option) => option.value === String(value ?? "").trim()
                        );
                        return !selected || selected.available === false;
                    }
                    return value === null || value === undefined || value === ""
                        || !Number.isFinite(Number(value)) || Number(value) < Number(spec.min || 0)
                        || (spec.positive && !(Number(value) > 0));
                })?.fieldname || "kerf_mm"
            );
            return false;
        }

        if (state.dirty) {
            await api.saveSettings(frm.doc.name, state.draft || {});
            if (!sessionIsCurrent(frm, sessionContext)) return false;
        }

        unmountDraftControls(frm);
        setPlanActionsSuspended(frm, false);
        const owner = stateOwner();
        if (owner && typeof owner.load === "function") {
            await owner.load(frm, { force: true });
            if (!sessionIsCurrent(frm, sessionContext)) return false;
        } else {
            store.cancelEdit();
        }
        projectCurrent(frm);
        refreshFieldAccess(frm);
        signalEditChanged(frm);
        frappe.show_alert({
            message: translate("The cutting plan settings were saved. Recalculate to update the result."),
            indicator: "green",
        }, 5);
        return true;
    }

    function syncEditPageScope(frm) {
        if (typeof document === "undefined" || !document.body || !document.body.classList) return;
        document.body.classList.toggle("dco-plan-settings-edit-active", Boolean(isEditing(frm)));
    }

    function sync(frm) {
        if (!frm || frm.doctype !== "Door Cutting Order") return;
        syncEditPageScope(frm);
        const visual = window.AlmdinaPlanCostWorkspaceVisualUX;
        if (visual && typeof visual.refresh === "function") {
            visual.refresh(frm);
        }
        if (["starting", "saving", "cancelling"].includes(planPhase(frm))) {
            syncPhaseLocks(frm);
            return;
        }
        if (isEditing(frm) && !canEditPlanSettings(frm)) {
            const coordinator = editSessionCoordinator();
            if (coordinator && typeof coordinator.activeKind === "function" && coordinator.activeKind(frm) === "plan") {
                coordinator.cancel(frm, "plan");
                return;
            }
            const store = storeFor(frm);
            if (store) store.cancelEdit();
            unmountDraftControls(frm);
            setPlanActionsSuspended(frm, false);
            refreshFieldAccess(frm);
            signalEditChanged(frm);
            return;
        }
        if (isEditing(frm)) {
            refreshFieldAccess(frm);
            mountDraftControls(frm);
            syncPhaseLocks(frm);
            syncEditorChrome(frm);
            setPlanActionsSuspended(frm, true);
            return;
        }
        syncPhaseLocks(frm);
        unmountDraftControls(frm);
        setPlanActionsSuspended(frm, false);
        projectCurrent(frm);
        refreshFieldAccess(frm);
    }

    function schedule(frm) {
        if (!frm || frm.doctype !== "Door Cutting Order") return;
        const context = documentContext();
        if (context && typeof context.scheduleFrame === "function") {
            context.scheduleFrame(frm, "plan-settings-edit-session", () => sync(frm));
            return;
        }
        // The DocumentContext is the normal runtime scheduler. Keep the
        // compatibility fallback synchronous so an unowned RAF cannot run
        // against a recycled form/session.
        if (window.cur_frm === frm) sync(frm);
    }

    frappe.ui.form.on("Door Cutting Order", {
        onload_post_render(frm) { schedule(frm); },
        refresh(frm) { schedule(frm); },
        almdina_edit_session_changed(frm) { schedule(frm); },
    });

    [
        "almdina:permissions-updated",
        "almdina:stage-context-ready",
        "almdina:surfaces-settled",
        "almdina:plan-workspace-updated",
        "almdina:plan-selection-changed",
        "almdina:plan-recalculation-updated",
    ].forEach((eventName) => {
        window.addEventListener(eventName, () => {
            const frm = window.cur_frm;
            if (frm && frm.doctype === "Door Cutting Order") schedule(frm);
        });
    });

    function editSessionCoordinator() {
        return window.AlmdinaDcoEditSessionCoordinator || null;
    }

    function coordinated(command, frm, fallback) {
        const coordinator = editSessionCoordinator();
        if (!coordinator || typeof coordinator[command] !== "function") return fallback(frm);
        return coordinator[command](frm, "plan");
    }

    const coordinator = editSessionCoordinator();
    if (coordinator && typeof coordinator.register === "function") {
        coordinator.register("plan", {
            canStart: canEditPlanSettings,
            start: startEditing,
            save: saveEditing,
            cancel: cancelEditing,
            isDirty(frm) {
                const state = workspaceSnapshot(frm);
                return Boolean(state && state.dirty);
            },
        });
    }

    window.AlmdinaPlanEditSessionUX = Object.freeze({
        PLAN_SETTING_FIELDS,
        PLAN_SETTING_SPECS,
        TOOL_SETTING_FIELDS,
        planSettingSpecs,
        groupPlanSettingSpecs,
        canEditPlanSettings,
        isEditing,
        planSettingsMayWrite,
        startEditing: frm => coordinated("start", frm, startEditing),
        cancelEditing: frm => coordinated("cancel", frm, cancelEditing),
        saveEditing: frm => coordinated("save", frm, saveEditing),
        validateDraft,
        draftCanChange,
        syncPhaseLocks,
        schedule,
    });
})();
