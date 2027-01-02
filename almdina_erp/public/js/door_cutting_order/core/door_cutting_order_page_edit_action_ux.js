(() => {
    "use strict";

    if (window.AlmdinaPageEditActionUX) return;

    const TAB_KIND = Object.freeze({
        order_tab: "order",
        results_tab: "plan",
        operational_files_tab: "operational_files",
        cost_tab: "cost",
    });
    const KIND_CONFIG = Object.freeze({
        order: Object.freeze({ title: "Order information" }),
        plan: Object.freeze({ title: "Cutting plan" }),
        cost: Object.freeze({ title: "Order cost" }),
    });
    const EDIT_LABEL = "Edit order";
    const SAVE_LABEL = "Save";
    const CANCEL_LABEL = "Cancel";
    const TOOLBAR_CLASS = "dco-tab-edit-toolbar";
    const TOOLBAR_SLOT_CLASS = "dco-tab-edit-toolbar-slot";
    const PAGE_CLASS = "dco-tab-local-edit-actions";
    const STYLE_ID = "dco-tab-local-edit-actions-css-v2";
    const LEGACY_STYLE_IDS = ["dco-tab-local-edit-actions-css"];
    const BUSY_KEY = "__almdinaPageEditActionBusy";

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
                text = text.split("{" + index + "}").join(String(value));
            });
        }
        return text;
    }

    function documentContext() {
        return window.AlmdinaDocumentContext || null;
    }

    function permissionsResolved() {
        const permissions = window.AlmdinaPermissions;
        return Boolean(
            permissions
            && typeof permissions.version === "function"
            && permissions.version() > 0
        );
    }

    function installStyles() {
        LEGACY_STYLE_IDS.forEach((id) => {
            const legacy = document.getElementById(id);
            if (legacy) legacy.remove();
        });
        if (document.getElementById(STYLE_ID)) return;
        $("head").append(`
            <style id="${STYLE_ID}">
                .${PAGE_CLASS} .page-actions .primary-action { display:none !important; }
                .${PAGE_CLASS} .page-actions .dco-context-edit-cancel { display:none !important; }
                .${TOOLBAR_CLASS} {
                    display:flex;align-items:center;justify-content:flex-end;gap:12px;margin:0;padding:0;border:0;
                    border-radius:0;background:transparent;box-shadow:none;direction:inherit;
                }
                .${TOOLBAR_SLOT_CLASS} {
                    margin-inline-start:auto;list-style:none;display:flex;align-items:center;
                }
                .${TOOLBAR_CLASS}__identity { display:flex;align-items:center;gap:8px;min-width:0; }
                .${TOOLBAR_CLASS}[data-compact="1"] .${TOOLBAR_CLASS}__identity { display:none; }
                .${TOOLBAR_CLASS}__title {
                    font-size:13px;font-weight:850;color:var(--text-color,#26313b);white-space:nowrap;
                }
                .${TOOLBAR_CLASS}__state {
                    display:inline-flex;align-items:center;min-height:24px;padding:3px 8px;border-radius:999px;
                    background:var(--subtle-fg,#f4f6f8);color:var(--text-muted,#687481);font-size:10px;font-weight:750;white-space:nowrap;
                }
                .${TOOLBAR_CLASS}[data-editing="1"] {
                    border:0;box-shadow:none;background:transparent;
                }
                .${TOOLBAR_CLASS}[data-editing="1"] .${TOOLBAR_CLASS}__state {
                    background:color-mix(in srgb, var(--alm-primary, #172033) 10%, transparent);color:var(--alm-primary,#172033);
                }
                .${TOOLBAR_CLASS}__actions { display:flex;align-items:center;gap:8px;flex:0 0 auto; }
                .${TOOLBAR_CLASS}__actions :where(.btn, button):focus-visible {
                    outline:none !important;box-shadow:0 0 0 3px color-mix(in srgb, var(--alm-primary, #172033) 15%, transparent) !important;
                }
                .dco-plan-settings-readonly {
                    margin:0 0 2px;padding:0;border:0;border-radius:0;
                    background:transparent;direction:inherit;
                }
                .dco-plan-settings-readonly__strip {
                    display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;font-size:11px;line-height:1.5;
                    color:var(--text-muted,#687481);
                }
                .dco-plan-settings-readonly__lead {
                    color:var(--text-color,#26313b);font-weight:850;white-space:nowrap;
                }
                .dco-plan-settings-readonly__pair {
                    display:inline-flex;align-items:baseline;gap:4px;white-space:nowrap;
                }
                .dco-plan-settings-readonly__pair .dco-plan-settings-readonly__label {
                    font-weight:750;
                }
                .dco-plan-settings-readonly__pair .dco-plan-settings-readonly__value {
                    color:var(--text-color,#26313b);font-weight:850;
                }
                .dco-plan-settings-readonly__header {
                    display:none;
                }
                .dco-plan-settings-readonly__grid {
                    display:none;
                }
                .dco-a53-workspace-polish [data-fieldname="plan_control_actions"][data-almdina-workspace-editing="1"]::before {
                    content:none !important;
                    display:none !important;
                }
                .dco-a53-workspace-polish [data-fieldname="order_cost_invoice_html"][data-almdina-workspace-editing="1"]::before {
                    content:attr(data-dco-edit-banner) !important;
                }
                @media (max-width:900px) {
                    .dco-plan-settings-readonly__strip { gap:5px 10px; }
                }
                @media (max-width:560px) {
                    .${TOOLBAR_CLASS} { align-items:stretch;flex-direction:row;width:100%;justify-content:flex-end; }
                    .${TOOLBAR_CLASS}__actions { width:auto; }
                }
            </style>
        `);
    }

    function formRoot(frm) {
        const wrapper = frm && frm.wrapper;
        return wrapper && (wrapper.nodeType ? wrapper : wrapper[0]);
    }

    function queryRoot(frm) {
        const root = formRoot(frm);
        if (!root || typeof root.closest !== "function") return root;
        return root.closest(".dco-form-presentation-shell.dco-unified-desktop-header") || root;
    }

    function pageRoot(frm) {
        const wrapper = frm && frm.page && frm.page.wrapper;
        return wrapper && (wrapper.nodeType ? wrapper : wrapper[0]);
    }

    function orderApi() { return window.AlmdinaOrderRevisionUX || null; }
    function planApi() { return window.AlmdinaPlanEditSessionUX || null; }
    function costApi() { return window.AlmdinaCostEditSessionUX || null; }

    function apiFor(kind) {
        if (kind === "plan") return planApi();
        if (kind === "cost") return costApi();
        return orderApi();
    }

    function canEdit(frm, kind) {
        const api = apiFor(kind);
        if (!api) return false;
        if (kind === "plan" && typeof api.canEditPlanSettings === "function") {
            return Boolean(api.canEditPlanSettings(frm));
        }
        if (kind === "cost" && typeof api.canEditCostWorkspace === "function") {
            return Boolean(api.canEditCostWorkspace(frm));
        }
        if (kind === "cost" && typeof api.canEditCostSettings === "function") {
            return Boolean(api.canEditCostSettings(frm));
        }
        if (kind === "order" && typeof api.canOfferEditSession === "function") {
            return Boolean(api.canOfferEditSession(frm));
        }
        return false;
    }

    function editSessionCoordinator() {
        return window.AlmdinaDcoEditSessionCoordinator || null;
    }

    function isEditing(frm, kind) {
        const coordinator = editSessionCoordinator();
        return Boolean(coordinator && typeof coordinator.isEditing === "function" && coordinator.isEditing(frm, kind));
    }

    function activeEditingKind(frm) {
        const coordinator = editSessionCoordinator();
        return coordinator && typeof coordinator.activeEditingKind === "function"
            ? coordinator.activeEditingKind(frm)
            : null;
    }

    function currentTabFieldname(frm) {
        const activeTab = frm && typeof frm.get_active_tab === "function"
            ? frm.get_active_tab()
            : null;
        const native = String(activeTab && activeTab.df && activeTab.df.fieldname || "");
        if (TAB_KIND[native]) return native;

        const root = queryRoot(frm);
        if (!root || !root.querySelector) return "order_tab";
        for (const fieldname of Object.keys(TAB_KIND)) {
            const node = root.querySelector(`[data-fieldname="${fieldname}"]`);
            const nav = node && (node.closest("li,.nav-item") || node);
            const link = nav && nav.querySelector ? nav.querySelector(".nav-link") : null;
            if (
                (nav && nav.classList && nav.classList.contains("active"))
                || (link && link.classList && link.classList.contains("active"))
                || (link && link.getAttribute("aria-selected") === "true")
            ) {
                return fieldname;
            }
        }
        return "order_tab";
    }

    function activeKind(frm) {
        return TAB_KIND[currentTabFieldname(frm)] || "order";
    }

    function toolbarSelector(kind) {
        return `.${TOOLBAR_CLASS}[data-almdina-tab-edit-kind="${kind}"]`;
    }

    function toolbarSlotHost(frm) {
        const root = queryRoot(frm);
        if (!root || !root.querySelector) return null;
        for (const fieldname of Object.keys(TAB_KIND)) {
            const node = root.querySelector(`[data-fieldname="${fieldname}"]`);
            if (!node) continue;
            const tabNode = node.closest("li,.nav-item") || node;
            const parent = tabNode.parentElement;
            if (parent) return parent;
        }
        return null;
    }

    function toolbarSlotFor(frm) {
        const root = queryRoot(frm);
        return root && root.querySelector ? root.querySelector(`.${TOOLBAR_SLOT_CLASS}`) : null;
    }

    function ensureToolbarSlot(frm) {
        const existing = toolbarSlotFor(frm);
        if (existing && existing.isConnected) return existing;
        const host = toolbarSlotHost(frm);
        if (!host) return null;
        const isList = host.tagName === "UL" || host.tagName === "OL";
        const slot = document.createElement(isList ? "li" : "div");
        slot.className = TOOLBAR_SLOT_CLASS;
        host.appendChild(slot);
        return slot;
    }

    function toolbarFor(frm, kind) {
        const root = queryRoot(frm);
        return root && root.querySelector ? root.querySelector(toolbarSelector(kind)) : null;
    }

    function ensureToolbar(frm, kind) {
        const existing = toolbarFor(frm, kind);
        if (existing && existing.isConnected) return existing;
        const slot = ensureToolbarSlot(frm);
        if (!slot) return null;
        const toolbar = document.createElement("div");
        toolbar.className = `${TOOLBAR_CLASS} almdina-ui alm-actions--compact`;
        toolbar.setAttribute("data-almdina-tab-edit-kind", kind);
        toolbar.setAttribute("data-compact", "1");
        slot.replaceChildren(toolbar);
        return toolbar;
    }

    function removeToolbars(frm) {
        const root = queryRoot(frm);
        if (!root || !root.querySelectorAll) return;
        root.querySelectorAll(`.${TOOLBAR_CLASS}`).forEach((node) => node.remove());
        root.querySelectorAll(`.${TOOLBAR_SLOT_CLASS}`).forEach((node) => {
            if (!node.childElementCount) node.remove();
        });
    }

    function editBlockedMessage(frm, kind, competingKind = null) {
        if (competingKind && competingKind !== kind) {
            return "Save or cancel the edit that is open in the other section first.";
        }
        if (!permissionsResolved()) return "Checking edit permissions.";
        if (kind === "order") return "You do not have permission to edit the order, or its current status does not allow editing.";
        if (kind === "plan") {
            const job = window.AlmdinaPlanRecalculationJob;
            if (job && typeof job.isActive === "function" && job.isActive(frm)) {
                return "Wait until the cutting plan calculation finishes.";
            }
            return "You do not have permission to edit the cutting plan settings, or the current order status does not allow it.";
        }
        return "You do not have permission to edit the cost or the special door prices for this document.";
    }

    function pencilIconMarkup() {
        return (
            '<span class="dco-tab-edit-start__icon" aria-hidden="true">'
            + '<svg viewBox="0 0 24 24" focusable="false">'
            + '<path d="M12 20h9"></path>'
            + '<path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"></path>'
            + "</svg>"
            + "</span>"
        );
    }

    function button(label, className, disabled, title, options = {}) {
        const ui = window.AlmdinaUi;
        if (!ui || typeof ui.button !== "function") {
            throw new Error("AlmdinaUi.button is required for DCO tab edit actions");
        }
        const normalized = String(className || "");
        let variant = "secondary";
        if (/\bbtn-primary\b/.test(normalized)) variant = "primary";
        else if (/\bbtn-danger\b/.test(normalized)) variant = "danger";
        else if (/\bbtn-success\b/.test(normalized)) variant = "success";
        const extraClass = normalized
            .replace(/\bbtn-primary\b/g, "")
            .replace(/\bbtn-default\b/g, "")
            .replace(/\bbtn-danger\b/g, "")
            .replace(/\bbtn-success\b/g, "")
            .trim();
        const attrs = title ? { title: translate(title) } : {};
        const translatedLabel = translate(label);
        const withIcon = options && options.icon === "pencil";
        const markup = ui.button({
            label: withIcon ? "" : translatedLabel,
            variant,
            className: extraClass,
            disabled: Boolean(disabled),
            attrs,
        });
        if (!withIcon) return markup;
        const escapedLabel = frappe.utils.escape_html(translatedLabel);
        return markup.replace(
            "</button>",
            `${pencilIconMarkup()}<span class="dco-tab-edit-start__label">${escapedLabel}</span></button>`
        );
    }

    function flushOrderSurfaces(frm) {
        const guard = window.AlmdinaEdgeProfileDoubleClickGuard;
        if (guard && typeof guard.flushPendingClick === "function") {
            guard.flushPendingClick(frm);
        }
        const owner = window.AlmdinaDoorCuttingFastEntry;
        if (owner && typeof owner.flush === "function") owner.flush(frm);
    }

    function bindToolbarActions(toolbar) {
        if (!toolbar || toolbar._dcoTabEditBound) return;
        toolbar._dcoTabEditBound = true;
        toolbar.addEventListener("pointerdown", (event) => {
            const save = event.target.closest(".dco-tab-edit-save");
            if (!save || save.disabled || !toolbar.contains(save)) return;
            flushOrderSurfaces(toolbar._dcoTabEditForm);
        });
        toolbar.addEventListener("click", (event) => {
            const frm = toolbar._dcoTabEditForm;
            const kind = toolbar.getAttribute("data-almdina-tab-edit-kind");
            if (!frm || !kind) return;
            const start = event.target.closest(".dco-tab-edit-start");
            if (start && toolbar.contains(start) && !start.disabled) {
                event.preventDefault();
                runAction(frm, () => startFor(frm, kind));
                return;
            }
            const save = event.target.closest(".dco-tab-edit-save");
            if (save && toolbar.contains(save) && !save.disabled) {
                event.preventDefault();
                flushOrderSurfaces(frm);
                runAction(frm, () => saveFor(frm, kind));
                return;
            }
            const cancel = event.target.closest(".dco-tab-edit-cancel");
            if (cancel && toolbar.contains(cancel) && !cancel.disabled) {
                event.preventDefault();
                runAction(frm, () => cancelFor(frm, kind));
            }
        });
    }

    function patchToolbarButtons(toolbar, editing, actionBusy, editDisabled, blockMessage) {
        const status = toolbar.querySelector(`.${TOOLBAR_CLASS}__state`);
        if (status) status.textContent = translate(editing ? "Edit mode" : "Read mode");
        const save = toolbar.querySelector(".dco-tab-edit-save");
        const cancel = toolbar.querySelector(".dco-tab-edit-cancel");
        const start = toolbar.querySelector(".dco-tab-edit-start");
        if (save) save.disabled = actionBusy;
        if (cancel) cancel.disabled = actionBusy;
        if (start) {
            start.disabled = editDisabled;
            if (blockMessage) start.setAttribute("title", frappe.utils.escape_html(translate(blockMessage)));
            else start.removeAttribute("title");
        }
    }

    function renderToolbar(frm, kind) {
        // Operational files have no section editor. The header still offers the
        // existing order edit control when that session is allowed, and removes
        // it only after permissions resolve to a real denial.
        if (kind === "operational_files") {
            if (permissionsResolved() && !canEdit(frm, "order")) {
                removeToolbars(frm);
                return false;
            }
            kind = "order";
        }
        const toolbar = ensureToolbar(frm, kind);
        const config = KIND_CONFIG[kind];
        if (!toolbar || !config) return false;

        const busy = Boolean(frm[BUSY_KEY]);
        const coordinator = editSessionCoordinator();
        const editState = coordinator && typeof coordinator.snapshot === "function"
            ? coordinator.snapshot(frm)
            : { activeKind: null, phase: "idle" };
        const editingKind = editState.activeKind;
        const editing = editingKind === kind;
        const competing = Boolean(editingKind && editingKind !== kind);
        const editable = permissionsResolved() && canEdit(frm, kind);
        const transitionBusy = editState.phase !== "idle" && editState.phase !== "editing";
        const actionBusy = busy || transitionBusy;
        const editDisabled = actionBusy || competing || !editable;
        const blockMessage = editDisabled ? editBlockedMessage(frm, kind, editingKind) : "";
        const actionMode = editing ? "save" : "edit";

        toolbar._dcoTabEditForm = frm;
        toolbar.setAttribute("data-editing", editing ? "1" : "0");
        bindToolbarActions(toolbar);

        const hasMatchingActions = editing
            ? Boolean(toolbar.querySelector(".dco-tab-edit-save"))
            : Boolean(toolbar.querySelector(".dco-tab-edit-start"));
        if (toolbar.getAttribute("data-almdina-action-mode") === actionMode && hasMatchingActions) {
            patchToolbarButtons(toolbar, editing, actionBusy, editDisabled, blockMessage);
            return true;
        }

        toolbar.setAttribute("data-almdina-action-mode", actionMode);
        toolbar.innerHTML = `
            <div class="${TOOLBAR_CLASS}__identity">
                <strong class="${TOOLBAR_CLASS}__title">${frappe.utils.escape_html(translate(config.title))}</strong>
                <span class="${TOOLBAR_CLASS}__state">${frappe.utils.escape_html(translate(editing ? "Edit mode" : "Read mode"))}</span>
            </div>
            <div class="${TOOLBAR_CLASS}__actions">
                ${editing
                    ? button(CANCEL_LABEL, "btn-default dco-tab-edit-cancel", actionBusy, "Discard the unsaved changes")
                        + button(SAVE_LABEL, "btn-primary dco-tab-edit-save", actionBusy, "Save the changes in this section only")
                    : button(EDIT_LABEL, "btn-default dco-tab-edit-start", editDisabled, blockMessage, { icon: "pencil" })}
            </div>
        `;
        return true;
    }

    async function cancelOrder(frm) {
        const api = orderApi();
        if (!api || !isEditing(frm, "order")) return false;
        if (typeof api.lockEditSession === "function") api.lockEditSession(frm, { silent: true });
        await frm.reload_doc();
        return true;
    }

    function startFor(frm, kind) {
        const coordinator = editSessionCoordinator();
        return coordinator && typeof coordinator.start === "function"
            ? coordinator.start(frm, kind)
            : false;
    }

    function saveFor(frm, kind) {
        const coordinator = editSessionCoordinator();
        return coordinator && typeof coordinator.save === "function"
            ? coordinator.save(frm, kind)
            : false;
    }

    function cancelFor(frm, kind) {
        const coordinator = editSessionCoordinator();
        return coordinator && typeof coordinator.cancel === "function"
            ? coordinator.cancel(frm, kind)
            : false;
    }

    async function runAction(frm, callback) {
        if (!frm || frm[BUSY_KEY]) return false;
        frm[BUSY_KEY] = true;
        sync(frm);
        try {
            await Promise.resolve(callback());
            return true;
        } finally {
            frm[BUSY_KEY] = false;
            sync(frm);
            schedule(frm);
        }
    }

    function ensurePlanSummaryVisible(frm) {
        let changed = false;
        ["plan_result_section", "plan_controls_intro"].forEach((fieldname) => {
            const field = frm && frm.fields_dict && frm.fields_dict[fieldname];
            if (!field || !field.df || Number(field.df.hidden || 0) !== 1) return;
            if (typeof frm.set_df_property === "function") frm.set_df_property(fieldname, "hidden", 0);
            else {
                field.df.hidden = 0;
                if (typeof field.refresh === "function") field.refresh();
            }
            changed = true;
        });
        if (changed) {
            const planUx = window.AlmdinaDoorCuttingPlanUX;
            const refreshPlan = () => {
                if (planUx && typeof planUx.refresh === "function") planUx.refresh(frm);
            };
            if (window.requestAnimationFrame) window.requestAnimationFrame(refreshPlan);
            else refreshPlan();
        }
        return changed;
    }

    function planWorkspaceRow(frm) {
        const owner = window.AlmdinaPlanWorkspaceState;
        return owner && typeof owner.activePlan === "function" ? owner.activePlan(frm, "System") : null;
    }

    function planWorkspaceReady(frm) {
        const owner = window.AlmdinaPlanWorkspaceState;
        const state = owner && typeof owner.snapshot === "function" ? owner.snapshot(frm) : null;
        return Boolean(state && state.status === "ready");
    }

    function planSettingValue(value, suffix = "") {
        if (value === null || value === undefined || String(value).trim() === "") return "—";
        return `${String(value)}${suffix}`;
    }

    function renderPlanSettingsReadOnly(frm) {
        const field = frm && frm.fields_dict && frm.fields_dict.plan_control_actions;
        const wrapper = field && field.$wrapper;
        if (!wrapper || !wrapper.length) return false;
        wrapper.find(".dco-plan-settings-readonly").remove();
        if (isEditing(frm, "plan") || !planWorkspaceReady(frm)) return false;

        const row = planWorkspaceRow(frm) || {};
        const settings = row.settings || {};
        const values = [
            [translate("Algorithm"), planSettingValue(settings.packing_mode || "Auto Pro")],
            [translate("Cutting machine"), planSettingValue(settings.cutting_machine_type || "Auto")],
            [translate("Kerf thickness"), planSettingValue(settings.kerf_mm, " " + translate("mm"))],
            [translate("Trim margin"), planSettingValue(settings.trim_margin_mm, " " + translate("mm"))],
            [translate("Optimization time limit"), planSettingValue(settings.optimization_time_limit_sec, " " + translate("s"))],
        ];
        const pairs = values.map(([label, value]) => `
            <span class="dco-plan-settings-readonly__pair">
                <span class="dco-plan-settings-readonly__label">${frappe.utils.escape_html(label)}:</span>
                <strong class="dco-plan-settings-readonly__value">${frappe.utils.escape_html(value)}</strong>
            </span>
        `).join("");
        wrapper.prepend(`
            <section class="dco-plan-settings-readonly" data-almdina-plan-settings-readonly="1">
                <div class="dco-plan-settings-readonly__strip">
                    <span class="dco-plan-settings-readonly__lead">${frappe.utils.escape_html(translate("Plan settings:"))}</span>
                    ${pairs}
                </div>
            </section>
        `);
        return true;
    }

    function removeLegacyPageCancel(frm) {
        const root = pageRoot(frm);
        if (!root || !root.querySelectorAll) return;
        root.querySelectorAll(".dco-context-edit-cancel").forEach((node) => node.remove());
    }

    function sync(frm) {
        if (!frm || !frm.doc || frm.doctype !== "Door Cutting Order" || !frm.page) return false;
        installStyles();
        const page = pageRoot(frm);

        if (frm.is_new && frm.is_new()) {
            if (page && page.classList) page.classList.remove(PAGE_CLASS);
            removeToolbars(frm);
            return true;
        }

        if (page && page.classList) page.classList.add(PAGE_CLASS);
        removeLegacyPageCancel(frm);
        ensurePlanSummaryVisible(frm);
        renderToolbar(frm, activeKind(frm));
        renderPlanSettingsReadOnly(frm);
        return true;
    }

    function schedule(frm) {
        if (!frm || frm.doctype !== "Door Cutting Order") return;
        const context = documentContext();
        if (context && typeof context.scheduleFrame === "function") {
            context.scheduleFrame(frm, "tab-local-edit-actions", () => sync(frm));
            return;
        }
        if (window.requestAnimationFrame) {
            window.requestAnimationFrame(() => {
                if (window.cur_frm === frm) sync(frm);
            });
            return;
        }
        if (window.cur_frm === frm) sync(frm);
    }

    function refresh(frm) {
        installStyles();
        // Tab navigation blocking is owned exclusively by
        // AlmdinaDcoTabEditLifecycleGuard at Frappe Tab.set_active(). This module
        // owns only edit-session discovery and toolbar projection.
        sync(frm);
        schedule(frm);
    }

    frappe.ui.form.on("Door Cutting Order", {
        onload_post_render(frm) { refresh(frm); },
        refresh(frm) { refresh(frm); },
        on_tab_change(frm) { sync(frm); schedule(frm); },
        almdina_edit_session_changed(frm) { sync(frm); schedule(frm); },
        refresh_plan_controls(frm) { schedule(frm); },
    });

    [
        "almdina:permissions-updated",
        "almdina:stage-context-ready",
        "almdina:surfaces-settled",
        "almdina:plan-workspace-updated",
        "almdina:cost-workspace-updated",
        "almdina:plan-recalculation-updated",
    ].forEach((eventName) => {
        window.addEventListener(eventName, () => {
            const frm = window.cur_frm;
            if (frm && frm.doctype === "Door Cutting Order") schedule(frm);
        });
    });

    window.AlmdinaPageEditActionUX = Object.freeze({
        activeKind,
        activeEditingKind,
        canEdit,
        isEditing,
        renderToolbar,
        renderPlanSettingsReadOnly,
        sync,
        schedule,
    });
})();
