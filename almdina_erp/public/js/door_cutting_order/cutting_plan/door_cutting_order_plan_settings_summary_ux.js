(() => {
    "use strict";

    if (window.AlmdinaPlanSettingsSummaryUX) return;

    const SUMMARY_CLASS = "dco-plan-settings-readonly";
    const OWNER_ATTR = "data-almdina-plan-settings-summary-owner";
    const STYLE_ID = "dco-plan-settings-summary-owner-css-v7";
    const LEGACY_STYLE_IDS = [
        "dco-plan-settings-summary-owner-css",
        "dco-plan-settings-summary-owner-css-v2",
        "dco-plan-settings-summary-owner-css-v3",
        "dco-plan-settings-summary-owner-css-v4",
        "dco-plan-settings-summary-owner-css-v5",
        "dco-plan-settings-summary-owner-css-v6",
    ];
    const PRIMARY_SUMMARY_FIELDS = Object.freeze([
        "kerf_mm",
        "trim_margin_mm",
        "cutting_machine_type",
    ]);
    const TOOL_SETTING_FIELDS = Object.freeze([
        "kerf_mm",
        "liner_tool_diameter_mm",
        "handle_recess_tool_diameter_mm",
        "rear_groove_tool_diameter_mm",
    ]);
    const TIME_LIMIT_HELP = "The maximum time the optimizer may spend searching for a better layout. The search may finish sooner. Increasing it can improve some complex plans, but it makes the preview slower.";
    const FALLBACK_SPECS = Object.freeze([
        Object.freeze({ fieldname: "kerf_mm", shortLabel: "Blade", fieldtype: "Float", suffix: "mm" }),
        Object.freeze({ fieldname: "trim_margin_mm", shortLabel: "Margin", fieldtype: "Float", suffix: "mm" }),
        Object.freeze({ fieldname: "cutting_machine_type", shortLabel: "Cutting machine", fieldtype: "Select" }),
        Object.freeze({
            fieldname: "optimization_time_limit_sec",
            shortLabel: "Time limit",
            fieldtype: "Float",
            suffix: "seconds",
            help: TIME_LIMIT_HELP,
        }),
    ]);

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

    function documentContext() {
        return window.AlmdinaDocumentContext || null;
    }

    function wrapperNode(wrapper) {
        if (!wrapper) return null;
        if (wrapper.nodeType) return wrapper;
        if (wrapper[0] && wrapper[0].nodeType) return wrapper[0];
        return null;
    }

    function formRoot(frm) {
        return wrapperNode(frm && frm.wrapper);
    }

    function anchorNode(frm) {
        const field = frm && frm.fields_dict && frm.fields_dict.plan_actions_section;
        return wrapperNode(field && (field.$wrapper || field.wrapper));
    }

    function workspaceReady(frm) {
        const owner = window.AlmdinaPlanWorkspaceState;
        const state = owner && typeof owner.snapshot === "function"
            ? owner.snapshot(frm)
            : null;
        return Boolean(state && state.status === "ready");
    }

    function isPlanEditing(frm) {
        const editor = window.AlmdinaPlanEditSessionUX;
        return Boolean(
            editor
            && typeof editor.isEditing === "function"
            && editor.isEditing(frm)
        );
    }

    function displayedSettings(frm) {
        const owner = window.AlmdinaPlanWorkspaceState;
        const row = owner && typeof owner.displayedPlan === "function" ? owner.displayedPlan(frm) : null;
        const settings = row && row.settings ? { ...row.settings } : null;
        if (!settings) return activeSettings(frm);
        const system = owner && typeof owner.planForTab === "function" ? owner.planForTab(frm, "System") : null;
        const systemSettings = system && system.settings;
        [
            "liner_tool_diameter_mm",
            "handle_recess_tool_diameter_mm",
            "rear_groove_tool_diameter_mm",
        ].forEach((fieldname) => {
            if ((settings[fieldname] == null || settings[fieldname] === "") && systemSettings && systemSettings[fieldname] != null) {
                settings[fieldname] = systemSettings[fieldname];
            }
        });
        const operational = activeSettings(frm);
        if (operational && Object.prototype.hasOwnProperty.call(operational, "deduct_edge_thickness")) {
            settings.deduct_edge_thickness = operational.deduct_edge_thickness;
        }
        // Cutting settings show the current manufacturing trim. Uploaded rows keep
        // their validated trim separately for the alignment note.
        const alignment = row && row.settings_alignment;
        if (
            alignment
            && Object.prototype.hasOwnProperty.call(alignment, "manufacturing_trim_margin_mm")
        ) {
            settings.trim_margin_mm = alignment.manufacturing_trim_margin_mm;
            settings.validated_trim_margin_mm = alignment.validated_trim_margin_mm;
            settings.trim_matches = alignment.trim_matches;
            settings.tool_mismatches = alignment.tool_mismatches || [];
        }
        return settings;
    }

    function activeSettings(frm) {
        const adapter = window.AlmdinaPlanWorkspacePresenterAdapter;
        if (adapter && typeof adapter.activeSettings === "function") {
            return adapter.activeSettings(frm);
        }
        const owner = window.AlmdinaPlanWorkspaceState;
        const row = owner && typeof owner.activePlan === "function"
            ? owner.activePlan(frm, "System")
            : null;
        return row && row.settings ? { ...row.settings } : null;
    }

    function settingSpecs(frm, settings) {
        const editor = window.AlmdinaPlanEditSessionUX;
        if (editor && typeof editor.planSettingSpecs === "function") {
            return editor.planSettingSpecs(frm, settings || {});
        }
        return FALLBACK_SPECS;
    }

    function edgeDeductionOff(value) {
        return value === false || value === 0 || value === "0" || String(value || "").toLowerCase() === "false";
    }

    function displayValue(spec, settings) {
        const raw = settings ? settings[spec.fieldname] : null;
        if (spec.fieldtype === "Check") {
            return translate(edgeDeductionOff(raw) ? "Disabled" : "Enabled");
        }
        if (spec.fieldtype === "Select") {
            const normalized = String(raw ?? "").trim();
            const option = (spec.options || []).find((entry) => String(entry.value) === normalized);
            if (option && option.canonical) return translate(option.label);
            if (option && option.label) return String(option.label);
            if (normalized) return normalized;
            if (spec.fieldname === "cutting_machine_type") return translate("Automatic");
            return "—";
        }
        if (raw === null || raw === undefined || String(raw).trim() === "") return "—";
        return String(raw);
    }

    function installStyles() {
        LEGACY_STYLE_IDS.forEach((id) => {
            const legacy = document.getElementById(id);
            if (legacy) legacy.remove();
        });
        if (document.getElementById(STYLE_ID)) return;
        const style = document.createElement("style");
        style.id = STYLE_ID;
        style.textContent = `
            [data-fieldname="plan_control_actions"] > .${SUMMARY_CLASS},
            [data-fieldname="plan_control_actions"] .form-control > .${SUMMARY_CLASS} {
                display:none !important;
            }
            .dco-plan-settings-readonly__label-help {
                display:inline-flex;
                align-items:center;
                justify-content:center;
                width:16px;
                height:16px;
                margin-inline-start:4px;
                border-radius:50%;
                border:1px solid var(--border-color,#dfe3e8);
                color:var(--text-muted,#667085);
                font-size:10px;
                cursor:help;
                vertical-align:middle;
            }
            .${SUMMARY_CLASS}[${OWNER_ATTR}="stable"] {
                display:none !important;
            }
            .dco-plan-workspace-settings-slot > .${SUMMARY_CLASS}[${OWNER_ATTR}="stable"] {
                display:inline-flex !important;
                flex-wrap:wrap !important;
                align-items:center !important;
                gap:6px !important;
                width:auto !important;
                max-width:100% !important;
                box-sizing:border-box !important;
                margin:0 !important;
                padding:0 !important;
                border:0 !important;
                border-radius:0 !important;
                background:transparent !important;
                box-shadow:none !important;
                overflow:visible !important;
            }
            .${SUMMARY_CLASS} .dco-plan-settings-readonly__chips,
            .${SUMMARY_CLASS} .dco-plan-settings-readonly__extra {
                display:inline-flex !important;
                flex-wrap:wrap !important;
                align-items:center !important;
                gap:6px !important;
                margin:0 !important;
                padding:0 !important;
                border:0 !important;
                background:transparent !important;
                pointer-events:none !important;
                cursor:default !important;
            }
            .${SUMMARY_CLASS} .dco-plan-settings-readonly__more {
                display:none;
            }
            @media (max-width:720px) {
                .${SUMMARY_CLASS} .dco-plan-settings-readonly__extra {
                    display:none !important;
                }
                .${SUMMARY_CLASS}.is-details-open .dco-plan-settings-readonly__extra {
                    display:inline-flex !important;
                }
                .${SUMMARY_CLASS} .dco-plan-settings-readonly__more {
                    display:inline-flex;
                    align-items:center;
                    min-height:32px;
                    margin:0;
                    padding:0 2px;
                    border:0;
                    background:transparent;
                    color:var(--alm-accent, #2563eb);
                    font-size:12px;
                    font-weight:750;
                    cursor:pointer;
                    pointer-events:auto;
                }
            }
            .${SUMMARY_CLASS} .dco-plan-settings-readonly__chip {
                display:inline-flex !important;
                align-items:center !important;
                gap:5px !important;
                min-height:26px !important;
                padding:3px 9px !important;
                border:1px solid var(--alm-card-border, var(--border-color,#e2e8f0)) !important;
                border-radius:999px !important;
                background:var(--alm-surface-muted,#f4f6f8) !important;
                color:var(--alm-text-muted, var(--text-muted,#5f6b78)) !important;
                font-size:11px !important;
                font-weight:750 !important;
                white-space:nowrap !important;
                pointer-events:none !important;
                cursor:default !important;
                user-select:none !important;
            }
            .${SUMMARY_CLASS} .dco-plan-settings-readonly__chip b {
                color:var(--alm-text-strong,#101828) !important;
                font-weight:850 !important;
                direction:ltr !important;
            }
            .${SUMMARY_CLASS} .dco-plan-settings-readonly__strip {
                display:flex !important;
                flex-wrap:wrap !important;
                align-items:center !important;
                gap:6px !important;
                width:100% !important;
                min-width:0 !important;
                overflow:visible !important;
                font-size:11px;
                line-height:1.2;
                color:var(--text-color,#1f272e);
            }
            .${SUMMARY_CLASS} .dco-plan-settings-readonly__tool-row {
                display:flex !important;
                flex-wrap:wrap !important;
                width:100% !important;
            }
            .${SUMMARY_CLASS} .dco-plan-settings-readonly__trim-note {
                width:100% !important;
                margin:0 !important;
                padding:0 2px !important;
                font-size:11px !important;
                line-height:1.35 !important;
                color:var(--text-muted,#667085) !important;
            }
            .${SUMMARY_CLASS} .dco-plan-settings-readonly__lead {
                display:none !important;
            }
            .${SUMMARY_CLASS} .dco-plan-settings-readonly__field {
                display:inline-flex !important;
                flex:0 0 auto !important;
                flex-direction:row !important;
                align-items:center !important;
                gap:4px !important;
                margin:0 !important;
                padding:0 !important;
                border:0 !important;
                background:transparent !important;
                min-width:0 !important;
            }
            .${SUMMARY_CLASS} .dco-plan-settings-readonly__field label {
                margin:0 !important;
                font-size:11px !important;
                font-weight:700 !important;
                color:var(--text-muted,#667085) !important;
                white-space:nowrap !important;
            }
            .${SUMMARY_CLASS} .dco-plan-settings-readonly__input-wrap {
                position:relative;
                flex:0 1 auto;
                min-width:0;
            }
            .${SUMMARY_CLASS} .dco-plan-settings-readonly__field[data-tool-diameter="1"] .form-control {
                width:4.8em !important;
                min-width:3.6em !important;
                max-width:5.4em !important;
                padding-inline:6px !important;
            }
            .${SUMMARY_CLASS} .dco-plan-settings-readonly__field[data-tool-diameter="1"] .has-suffix .form-control {
                padding-inline-start:22px !important;
                padding-inline-end:4px !important;
            }
            .${SUMMARY_CLASS} .dco-plan-settings-readonly__input-wrap .form-control {
                width:auto !important;
                min-width:3.25em !important;
                max-width:9.5em !important;
                min-height:28px !important;
                height:28px !important;
                padding:2px 8px !important;
                border:1px solid var(--border-color,#d0d5dd) !important;
                border-radius:var(--alm-radius-button,8px) !important;
                background:var(--alm-card,#fff) !important;
                box-shadow:none !important;
                font-size:11px !important;
                font-weight:700 !important;
                color:var(--text-color,#1f272e) !important;
                line-height:1.2 !important;
                cursor:default !important;
                pointer-events:none !important;
            }
            .${SUMMARY_CLASS} .dco-plan-settings-readonly__field[data-fieldtype="Select"] .form-control {
                min-width:7em !important;
                max-width:10.5em !important;
            }
            .${SUMMARY_CLASS} .dco-plan-settings-readonly__input-wrap.has-suffix .form-control {
                padding-inline-start:26px !important;
                padding-inline-end:8px !important;
            }
            .${SUMMARY_CLASS} .dco-plan-settings-readonly__suffix {
                position:absolute;
                inset-inline-start:8px;
                top:50%;
                transform:translateY(-50%);
                color:var(--text-muted,#667085);
                font-size:10px;
                font-weight:700;
                pointer-events:none;
            }
            @media (max-width:560px) {
                .${SUMMARY_CLASS} .dco-plan-settings-readonly__strip {
                    flex-wrap:wrap !important;
                    gap:6px !important;
                }
            }
        `;
        document.head.appendChild(style);
    }

    function ownedSummary(frm) {
        const root = formRoot(frm);
        return root && root.querySelector
            ? root.querySelector(`.${SUMMARY_CLASS}[${OWNER_ATTR}="stable"]`)
            : null;
    }

    function settingsSlot(frm) {
        const root = formRoot(frm);
        return root && root.querySelector
            ? root.querySelector(".dco-plan-workspace-settings-slot")
            : null;
    }

    function restorePlanToolbar(frm) {
        return true;
    }

    function attachPlanToolbar(frm, summary) {
        return true;
    }

    function removeOwnedSummary(frm) {
        restorePlanToolbar(frm);
        const summary = ownedSummary(frm);
        if (summary) summary.remove();
    }

    function hasVisibleSettingValue(spec, settings) {
        if (!spec) return false;
        if (spec.fieldtype === "Check") return true;
        const raw = settings ? settings[spec.fieldname] : null;
        if (raw === null || raw === undefined) return false;
        return String(raw).trim() !== "";
    }

    function groupSettingSpecs(specs) {
        const editor = window.AlmdinaPlanEditSessionUX;
        if (editor && typeof editor.groupPlanSettingSpecs === "function") {
            return editor.groupPlanSettingSpecs(specs);
        }
        const tools = [];
        const plan = [];
        (specs || []).forEach((spec) => {
            if (TOOL_SETTING_FIELDS.includes(spec.fieldname)) tools.push(spec);
            else plan.push(spec);
        });
        return { plan, tools };
    }

    function summaryFields(specs, settings) {
        return specs.map((spec) => {
            const label = frappe.utils.escape_html(translate(spec.shortLabel || spec.label));
            const value = frappe.utils.escape_html(displayValue(spec, settings));
            const helpText = spec.fieldname === "optimization_time_limit_sec" ? TIME_LIMIT_HELP : spec.help;
            const help = helpText
                ? `<span class="dco-plan-settings-readonly__label-help" title="${frappe.utils.escape_html(translate(helpText))}" aria-label="${frappe.utils.escape_html(translate(helpText))}">?</span>`
                : "";
            const suffix = spec.suffix
                ? `<span class="dco-plan-settings-readonly__suffix">${frappe.utils.escape_html(translate(spec.suffix))}</span>`
                : "";
            const wrapClass = spec.suffix
                ? "dco-plan-settings-readonly__input-wrap has-suffix"
                : "dco-plan-settings-readonly__input-wrap";
            const fieldname = frappe.utils.escape_html(spec.fieldname);
            const compact = spec.compact ? ' data-tool-diameter="1"' : "";
            return `
                <div class="dco-plan-settings-readonly__field"${compact} data-fieldname="${fieldname}" data-fieldtype="${frappe.utils.escape_html(spec.fieldtype || "Data")}">
                    <label for="dco-plan-settings-ro-${fieldname}">${label}${help}:</label>
                    <div class="${wrapClass}">
                        <input
                            id="dco-plan-settings-ro-${fieldname}"
                            class="form-control"
                            type="text"
                            value="${value}"
                            readonly
                            tabindex="-1"
                            aria-readonly="true"
                        >
                        ${suffix}
                    </div>
                </div>
            `;
        }).join("");
    }

    function compactChip(spec, settings) {
        const label = frappe.utils.escape_html(translate(spec.shortLabel || spec.label));
        const value = frappe.utils.escape_html(displayValue(spec, settings));
        const suffix = spec.suffix ? ` ${frappe.utils.escape_html(translate(spec.suffix))}` : "";
        return `<span class="dco-plan-settings-readonly__chip"><span>${label}</span><b>${value}${suffix}</b></span>`;
    }

    function validatedToolNote(settings) {
        const rows = settings && settings.tool_mismatches;
        if (!Array.isArray(rows) || !rows.length) return "";
        const lines = rows.map((row) => frappe.utils.escape_html(translate(
            "{0}: the diameter at upload was {1} mm and the current diameter is {2} mm.",
            [
                translate(row.tool_label || row.kind || "tool"),
                row.validated_mm == null ? translate("not set") : String(row.validated_mm),
                row.current_mm == null ? translate("not set") : String(row.current_mm),
            ]
        )));
        return `
            <div class="dco-plan-settings-readonly__trim-note" role="alert">
                ${frappe.utils.escape_html(translate(
                    "The cutting plan cannot be approved because machining tool settings changed after the DXF was validated."
                ))}
                <div>${lines.join("<br>")}</div>
            </div>
        `;
    }

    function validatedTrimNote(settings) {
        if (!settings || settings.trim_matches !== false) return "";
        if (
            settings.validated_trim_margin_mm == null
            || settings.validated_trim_margin_mm === ""
        ) {
            return "";
        }
        return `
            <div class="dco-plan-settings-readonly__trim-note" role="status">
                ${frappe.utils.escape_html(translate(
                    "Uploaded plan was validated with {0} mm trim margin.",
                    [String(settings.validated_trim_margin_mm)]
                ))}
            </div>
        `;
    }

    function visibleSummaryFields(frm, settings) {
        const groups = groupSettingSpecs(settingSpecs(frm, settings));
        const allSpecs = [...(groups.plan || []), ...(groups.tools || [])];
        const compactFields = [];
        const preferred = [
            "kerf_mm",
            "trim_margin_mm",
            "cutting_machine_type",
            "deduct_edge_thickness",
            "liner_tool_diameter_mm",
            "rear_groove_tool_diameter_mm",
            "handle_recess_tool_diameter_mm",
        ];
        preferred.forEach((fieldname) => {
            const match = allSpecs.find((spec) => spec.fieldname === fieldname);
            if (match && hasVisibleSettingValue(match, settings) && !compactFields.includes(match)) {
                compactFields.push(match);
            }
        });
        allSpecs.forEach((spec) => {
            if (!compactFields.includes(spec) && hasVisibleSettingValue(spec, settings)) {
                compactFields.push(spec);
            }
        });
        if (!compactFields.length) {
            compactFields.push(...(groups.plan || []).slice(0, 3));
        }
        const primary = PRIMARY_SUMMARY_FIELDS
            .map((fieldname) => compactFields.find((spec) => spec.fieldname === fieldname))
            .filter(Boolean);
        const extra = compactFields.filter((spec) => !primary.includes(spec));
        return {
            primary: primary.length ? primary : compactFields.slice(0, 3),
            extra: primary.length ? extra : compactFields.slice(3),
        };
    }

    function bindDetailsToggle(summary) {
        if (!summary || summary._dcoMoreBound || typeof summary.addEventListener !== "function") return;
        summary._dcoMoreBound = true;
        summary.addEventListener("click", (event) => {
            const button = event.target && event.target.closest
                ? event.target.closest(".dco-plan-settings-readonly__more")
                : null;
            if (!button || !summary.contains(button) || !summary.classList) return;
            const open = summary.classList.toggle("is-details-open");
            button.setAttribute("aria-expanded", open ? "true" : "false");
            button.textContent = translate(open
                ? "Cutting settings — hide details"
                : "Cutting settings — show details");
        });
    }

    function summaryMarkup(frm, settings) {
        const fields = visibleSummaryFields(frm, settings);
        const more = fields.extra.length
            ? `<button type="button" class="dco-plan-settings-readonly__more" aria-expanded="false">${frappe.utils.escape_html(translate("Cutting settings — show details"))}</button>`
            : "";
        const extra = fields.extra.length
            ? `<div class="dco-plan-settings-readonly__extra">${fields.extra.map((spec) => compactChip(spec, settings)).join("")}</div>`
            : "";
        return `
            <div class="dco-plan-settings-readonly__chips" role="group" aria-label="${frappe.utils.escape_html(translate("Cutting settings"))}">
                ${fields.primary.map((spec) => compactChip(spec, settings)).join("")}
            </div>
            ${more}
            ${extra}
            ${validatedTrimNote(settings)}
            ${validatedToolNote(settings)}
        `;
    }

    function render(frm) {
        if (!frm || !frm.doc || frm.doctype !== "Door Cutting Order") return false;
        installStyles();
        if (!workspaceReady(frm) || isPlanEditing(frm)) {
            removeOwnedSummary(frm);
            return false;
        }

        const settings = displayedSettings(frm);
        const slot = settingsSlot(frm);
        if (!settings || !slot) {
            removeOwnedSummary(frm);
            return false;
        }

        let summary = ownedSummary(frm);
        if (!summary) {
            summary = document.createElement("section");
            summary.className = SUMMARY_CLASS;
            summary.setAttribute(OWNER_ATTR, "stable");
            slot.appendChild(summary);
        } else if (summary.parentNode !== slot) {
            slot.appendChild(summary);
        }
        summary.setAttribute("data-almdina-order", String(frm.doc.name || ""));
        summary.setAttribute("dir", uiDirection());
        summary.innerHTML = summaryMarkup(frm, settings);
        const more = summary.querySelector && summary.querySelector(".dco-plan-settings-readonly__more");
        if (more && summary.classList && summary.classList.contains("is-details-open")) {
            more.setAttribute("aria-expanded", "true");
            more.textContent = translate("Cutting settings — hide details");
        }
        bindDetailsToggle(summary);
        const dialog = window.AlmdinaPlanSettingsDialogUX;
        if (dialog && typeof dialog.sync === "function") dialog.sync(frm);
        return true;
    }

    function readPresentation(frm) {
        const settings = displayedSettings(frm);
        if (!settings) return null;
        const fields = visibleSummaryFields(frm, settings);
        const rows = [...fields.primary, ...fields.extra].map((spec) => ({
            fieldname: spec.fieldname,
            label: translate(spec.shortLabel || spec.label),
            value: displayValue(spec, settings),
            suffix: spec.suffix ? translate(spec.suffix) : "",
        }));
        const note = settings.trim_matches === false
            && settings.validated_trim_margin_mm != null
            && settings.validated_trim_margin_mm !== ""
            ? translate("Uploaded plan was validated with {0} mm trim margin.", [
                String(settings.validated_trim_margin_mm),
            ])
            : "";
        return { rows, note };
    }

    function schedule(frm) {
        if (!frm || frm.doctype !== "Door Cutting Order") return;
        const context = documentContext();
        if (context && typeof context.scheduleFrame === "function") {
            context.scheduleFrame(frm, "plan-settings-summary-owner", () => render(frm));
            return;
        }
        window.requestAnimationFrame(() => {
            if (window.cur_frm === frm) render(frm);
        });
    }

    frappe.ui.form.on("Door Cutting Order", {
        onload_post_render(frm) { schedule(frm); },
        refresh(frm) { schedule(frm); },
        almdina_edit_session_changed(frm) { schedule(frm); },
        refresh_plan_controls(frm) { schedule(frm); },
    });

    [
        "almdina:permissions-updated",
        "almdina:surfaces-settled",
        "almdina:plan-workspace-updated",
        "almdina:plan-selection-changed",
    ].forEach((eventName) => {
        window.addEventListener(eventName, () => {
            const frm = window.cur_frm;
            if (frm && frm.doctype === "Door Cutting Order") schedule(frm);
        });
    });

    window.AlmdinaPlanSettingsSummaryUX = Object.freeze({
        TIME_LIMIT_HELP,
        activeSettings,
        displayedSettings,
        attachPlanToolbar,
        restorePlanToolbar,
        render,
        schedule,
        readPresentation,
    });
})();
