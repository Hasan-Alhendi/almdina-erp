(() => {
    "use strict";

    if (window.AlmdinaPlanPreviewPresenter) return;

    const STYLE_ID = "almdina-plan-preview-style-v2";
    const LEGACY_STYLE_IDS = Object.freeze(["almdina-plan-preview-style"]);
    const TRIM_REASON_LABELS = Object.freeze({
        preferred_retained: "The requested trim margin was kept",
        improved_feasibility: "Trim was reduced so every piece could be placed",
        avoided_extra_board: "Trim was reduced to avoid an unnecessary extra board",
    });
    const SETTING_MESSAGE_IDS = Object.freeze({
        optimization_mode: Object.freeze({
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
        machine_type: Object.freeze({
            Auto: "Automatic",
            "CNC Router": "CNC Router",
            "Panel Saw": "Panel Saw",
        }),
    });
    const STRATEGY_MESSAGE_IDS = Object.freeze({
        Auto: "Auto",
        "Auto Pro": "Auto Pro",
        "Deep Search": "Deep Search",
        "Optimal Search": "Optimal Search",
        "MaxRects Best Short Side": "MaxRects Best Short Side",
        "MaxRects Best Area": "MaxRects Best Area",
        "MaxRects Bottom Left": "MaxRects Bottom Left",
        "MaxRects Contact Point": "MaxRects Contact Point",
        "MaxRects Width": "MaxRects Width",
        "MaxRects Length": "MaxRects Length",
        "Shelf Horizontal": "Shelf Horizontal",
        "Shelf Vertical": "Shelf Vertical",
        "Shelf First Fit": "Shelf First Fit",
        "Shelf Next Fit": "Shelf Next Fit",
        "Guillotine Short Axis": "Guillotine Short Axis",
        "Guillotine Long Axis": "Guillotine Long Axis",
        "Guillotine Best Area Fit": "Guillotine Best Area Fit",
        "Guillotine Best Short Side Fit": "Guillotine Best Short Side Fit",
        "Guillotine Best Long Side Fit": "Guillotine Best Long Side Fit",
        "Skyline Bottom Left": "Skyline Bottom Left",
        "Skyline Best Fit": "Skyline Best Fit",
    });

    function installStyles() {
        LEGACY_STYLE_IDS.forEach((id) => {
            const legacy = document.getElementById(id);
            if (legacy) legacy.remove();
        });
        if (document.getElementById(STYLE_ID)) return;
        $("head").append(`
            <style id="${STYLE_ID}">
                .dco-plan-preview-banner {
                    display:flex;align-items:center;justify-content:space-between;gap:10px;
                    margin:0 0 8px;padding:7px 10px;border:1px solid color-mix(in srgb, var(--alm-primary, #172033) 28%, transparent);
                    border-radius:var(--alm-radius-sm, 10px);background:color-mix(in srgb, var(--alm-primary, #172033) 6%, transparent);
                }
                .dco-plan-preview-banner.is-stale {
                    border-color:rgba(217,119,6,.30);background:rgba(245,158,11,.075);
                }
                .dco-plan-preview-banner.is-error {
                    border-color:rgba(220,38,38,.26);background:rgba(239,68,68,.065);
                }
                .dco-plan-preview-banner.is-searching {
                    border-color:color-mix(in srgb, var(--alm-primary, #172033) 36%, transparent);
                }
                .dco-plan-preview-search-spinner {
                    display:inline-block;width:10px;height:10px;margin-inline-end:6px;
                    border:2px solid color-mix(in srgb, var(--alm-primary, #172033) 28%, transparent);
                    border-top-color:var(--alm-primary, #172033);border-radius:50%;
                    animation:dco-plan-preview-search-spin .8s linear infinite;vertical-align:-1px;
                }
                @media (prefers-reduced-motion: reduce) {
                    .dco-plan-preview-search-spinner { animation:none; }
                }
                @keyframes dco-plan-preview-search-spin { to { transform:rotate(360deg); } }
                .dco-plan-preview-banner strong { font-size:11.5px; font-weight:850; }
                .dco-plan-preview-banner span {
                    display:block;margin-top:2px;color:var(--text-muted,#687481);
                    font-size:10px;line-height:1.4;
                }
                .dco-plan-preview-badge {
                    flex:0 0 auto;padding:3px 8px;border-radius:999px;background:var(--alm-primary,#172033);
                    color:#fff !important;font-size:10px;font-weight:800;white-space:nowrap;
                }
                .dco-plan-preview-banner .dco-plan-preview-badge {
                    display:inline-flex;align-items:center;margin-top:0;color:#fff !important;
                }
                .dco-plan-preview-banner.is-stale .dco-plan-preview-badge { background:#b45309; }
                .dco-plan-preview-banner.is-error .dco-plan-preview-badge { background:#b91c1c; }
                .dco-plan-preview-summary {
                    display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:6px;
                    margin:0 0 8px;
                }
                .dco-plan-preview-summary__item {
                    padding:7px 9px;border:1px solid color-mix(in srgb, var(--alm-primary, #172033) 18%, transparent);
                    border-radius:var(--alm-radius-sm, 10px);background:color-mix(in srgb, var(--alm-primary, #172033) 4%, transparent);
                }
                .dco-plan-preview-summary__item.is-cost {
                    border-color:rgba(31,130,82,.24);background:rgba(31,130,82,.055);
                }
                .dco-plan-preview-summary__item.is-trace {
                    border-color:rgba(82,82,91,.18);background:rgba(82,82,91,.035);
                }
                .dco-plan-preview-summary__item.is-adaptive {
                    border-color:rgba(217,119,6,.24);background:rgba(245,158,11,.06);
                }
                .dco-plan-preview-summary__item span {
                    display:block;color:var(--text-muted,#687481);font-size:10px;font-weight:700;
                }
                .dco-plan-preview-summary__item strong {
                    display:block;margin-top:4px;font-size:13px;font-weight:850;
                }
                .dco-plan-preview-summary__item.is-cost strong { color:#14653d;direction:ltr;text-align:start; }
                .dco-plan-preview-summary__item.is-adaptive strong { color:#8a4b08; }
                .dco-plan-preview-status {
                    padding:8px 10px;border:1px dashed var(--border-color,#ccd3da);
                    border-radius:var(--alm-radius-sm, 10px);background:var(--alm-surface-muted,#f4f6f8);
                }
                .dco-plan-preview-status strong { display:block;font-size:11.5px;font-weight:850; }
                .dco-plan-preview-status span {
                    display:block;margin-top:3px;color:var(--text-muted,#687481);
                    font-size:10px;line-height:1.45;
                }
                .dco-plan-preview-status.is-compact-idle {
                    display:none !important;
                    margin:0 !important;
                    padding:0 !important;
                    border:0 !important;
                    background:transparent !important;
                    min-height:0 !important;
                }
                [data-fieldname="plan_controls_intro"]:has(.dco-plan-preview-status.is-compact-idle) {
                    display:none !important;
                    margin:0 !important;
                    padding:0 !important;
                    min-height:0 !important;
                }
                @media (max-width:480px) {
                    .dco-plan-preview-banner { display:block; }
                    .dco-plan-preview-badge { display:inline-flex;margin-top:8px; }
                    .dco-plan-preview-summary { grid-template-columns:1fr; }
                }
            </style>
        `);
    }

    function syncTrialChip(frm, status, title, description) {
        const wrapper = actionWrapper(frm);
        const chip = wrapper && wrapper.find('[data-role="trial"]').first();
        if (!chip || !chip.length) return;
        if (status === "idle") {
            chip
                .text(translate(title))
                .attr("title", translate(description))
                .attr("aria-label", translate(description))
                .prop("hidden", false);
            return;
        }
        chip.text("").removeAttr("title").removeAttr("aria-label").prop("hidden", true);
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
        return frappe.utils.escape_html(String(value ?? ""));
    }

    function htmlMessage(message, replacements) {
        return escapeHtml(translate(message, replacements));
    }

    function knownSettingText(kind, value) {
        const raw = String(value || "").trim();
        if (!raw) return "—";
        const catalog = SETTING_MESSAGE_IDS[kind] || {};
        return catalog[raw] ? translate(catalog[raw]) : raw;
    }

    function knownStrategyText(methodKey, methodLabel) {
        const key = String(methodKey ?? "").trim();
        const messageId = key && STRATEGY_MESSAGE_IDS[key];
        if (messageId) return translate(messageId);
        const label = String(methodLabel ?? "").trim();
        if (label) return label;
        return key || "—";
    }

    function money(value) {
        const numeric = Number(value || 0);
        return numeric.toLocaleString("en-US", {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
        });
    }

    function numberText(value, decimals = 2) {
        const numeric = Number(value);
        if (!Number.isFinite(numeric)) return "—";
        return numeric.toLocaleString("en-US", {
            maximumFractionDigits: decimals,
        });
    }

    function hasTraceValue(value) {
        return value !== null && value !== undefined && value !== "";
    }

    function actionWrapper(frm) {
        const field = frm && frm.fields_dict && frm.fields_dict.plan_control_actions;
        return field && field.$wrapper && field.$wrapper.length ? field.$wrapper : null;
    }

    function planWrapper(frm) {
        const field = frm && frm.fields_dict && frm.fields_dict.cutting_plan_html;
        const wrapper = field && field.$wrapper;
        return wrapper && wrapper.length ? wrapper : null;
    }

    function summaryWrapper(frm) {
        const field = frm && frm.fields_dict && frm.fields_dict.plan_controls_intro;
        const wrapper = field && field.$wrapper;
        return wrapper && wrapper.length ? wrapper : null;
    }

    function currentPreviewSummary(frm) {
        const owner = window.AlmdinaPlanPreviewSession;
        const state = owner && typeof owner.snapshot === "function"
            ? owner.snapshot(frm)
            : null;
        return state && state.payload && state.payload.summary
            ? state.payload.summary
            : null;
    }

    function previewCostVisible(frm) {
        return Boolean(currentPreviewSummary(frm) && currentPreviewSummary(frm).cost);
    }

    function lockSourceTabs(frm) {
        const tabs = window.AlmdinaPlanTabsUX;
        if (tabs && typeof tabs.lockSourceTabs === "function") {
            tabs.lockSourceTabs(frm);
            return;
        }
        const wrapper = planWrapper(frm);
        if (!wrapper) return;
        wrapper.find("[data-plan-tab]").each((_, element) => {
            const tab = $(element);
            const isSystem = tab.attr("data-plan-tab") === "System";
            tab.prop("disabled", !isSystem);
            if (!isSystem) {
                tab.attr("title", translate("Save or cancel the cutting plan edit before changing the plan source."));
            } else {
                tab.removeAttr("title");
            }
        });
    }

    function statusCopy(status) {
        const copy = {
            idle: [
                "Ready to try",
                "Change the settings, then press “Recalculate with the current settings”. The saved plan has not changed.",
                "Trial",
            ],
            stale: [
                "The previous preview is out of date",
                "You changed a setting after the last preview. The plan shown below is the saved plan; recalculate to see the new result.",
                "Recalculate",
            ],
            previewing: [
                "Calculating the preview",
                "The engine is running on the current settings without saving any change.",
                "Calculating",
            ],
            error: [
                "The preview failed",
                "Nothing was saved. Review the settings, then recalculate.",
                "Not saved",
            ],
        };
        return copy[status] || copy.idle;
    }

    function executionItems(plan) {
        const trace = plan && plan.execution_trace;
        if (!trace || Number(trace.version || 0) < 1) return [];
        const requested = trace.requested || {};
        const adaptive = trace.adaptive_trim || {};
        const optimizer = trace.optimizer || {};
        const items = [
            ["Strategy used", knownStrategyText(optimizer.method_key, optimizer.method_label), "is-trace"],
            ["Cutting machine", knownSettingText("machine_type", requested.machine_type), "is-trace"],
            ["Kerf used", translate("{0} mm", [numberText(requested.kerf_mm)]), "is-trace"],
            ["Requested trim", translate("{0} mm", [numberText(requested.preferred_trim_mm)]), "is-trace"],
            [
                "Applied trim",
                translate("Width {0} mm / length {1} mm", [
                    numberText(adaptive.applied_width_trim_mm),
                    numberText(adaptive.applied_length_trim_mm),
                ]),
                adaptive.applied ? "is-adaptive" : "is-trace",
            ],
        ];
        if (hasTraceValue(optimizer.attempts)) {
            items.push(["Attempts", numberText(optimizer.attempts, 0), "is-trace"]);
        }
        if (hasTraceValue(optimizer.elapsed_sec)) {
            items.push(["Calculation time", translate("{0} s", [numberText(optimizer.elapsed_sec, 3)]), "is-trace"]);
        }
        if (adaptive.reason) {
            const reasonId = TRIM_REASON_LABELS[adaptive.reason];
            items.push([
                "Trim decision",
                reasonId ? translate(reasonId) : String(adaptive.reason),
                adaptive.applied ? "is-adaptive" : "is-trace",
            ]);
        }
        if (optimizer.solver_status) {
            items.push(["Solver status", String(optimizer.solver_status), "is-trace"]);
        }
        return items;
    }

    function renderPreviewSummary(frm, summary, plan) {
        const wrapper = summaryWrapper(frm);
        if (!wrapper) return;
        const totals = (summary && summary.totals) || {};
        const quality = (summary && summary.quality) || {};
        const items = [
            ["Board count", `${Number(totals.required_boards || 0)}`, ""],
            ["Waste percent", `${Number(totals.waste_percent || 0).toFixed(2)}%`, ""],
            ["Cut lines", `${Number(quality.estimated_cut_count || 0)}`, ""],
            ...executionItems(plan),
        ];
        const cost = summary && summary.cost;
        if (cost) {
            items.push(["Expected plan cost", `$ ${money(cost.total_cost_usd)}`, "is-cost"]);
        }
        const markup = items.map(([label, value, className]) => `
            <div class="dco-plan-preview-summary__item ${className}">
                <span>${htmlMessage(label)}</span>
                <strong>${frappe.utils.escape_html(String(value))}</strong>
            </div>
        `).join("");
        wrapper.html(`<div class="dco-plan-preview-summary" dir="${escapeHtml(uiDirection())}">${markup}</div>`);
    }

    function renderPersistedEditingState(frm, status) {
        installStyles();
        const tabs = window.AlmdinaPlanTabsUX;
        frm.__almdina_active_plan_tab = "System";
        if (tabs && typeof tabs.renderDualTabs === "function") tabs.renderDualTabs(frm);
        lockSourceTabs(frm);

        const wrapper = planWrapper(frm);
        const content = wrapper && wrapper.find(".dco-plan-tab-content").first();
        const [title, description, badge] = statusCopy(status);
        syncTrialChip(frm, status, title, description);

        if (status === "idle") {
            if (content && content.length) {
                content.find(".dco-plan-preview-banner").remove();
            }
            const summary = summaryWrapper(frm);
            if (summary) {
                summary.html(`
                    <div class="dco-plan-preview-status is-compact-idle" dir="${escapeHtml(uiDirection())}" hidden>
                        <strong>${htmlMessage(title)}</strong>
                        <span>${htmlMessage(description)}</span>
                    </div>
                `);
            }
            syncAddonCutterBanner(frm);
            return true;
        }

        if (content && content.length) {
            const stateClass = status === "stale"
                ? " is-stale"
                : status === "error"
                    ? " is-error"
                    : "";
            content.prepend(`
                <div class="dco-plan-preview-banner${stateClass}" dir="${escapeHtml(uiDirection())}">
                    <div><strong>${htmlMessage(title)}</strong><span>${htmlMessage(description)}</span></div>
                    <span class="dco-plan-preview-badge">${htmlMessage(badge)}</span>
                </div>
            `);
        }

        const summary = summaryWrapper(frm);
        if (summary) {
            summary.html(`
                <div class="dco-plan-preview-status" dir="${escapeHtml(uiDirection())}">
                    <strong>${htmlMessage(title)}</strong>
                    <span>${htmlMessage(description)}</span>
                </div>
            `);
        }
        syncAddonCutterBanner(frm);
        return true;
    }

    function syncAddonCutterBanner(frm) {
        const owner = window.AlmdinaPlanPreviewSession;
        const renderer = window.AlmdinaCuttingPlanRender;
        const wrapper = planWrapper(frm);
        if (!owner || !renderer || typeof renderer.mountAddonCutterBanner !== "function" || !wrapper) return false;
        const state = typeof owner.snapshot === "function" ? owner.snapshot(frm) : null;
        const findings = state && state.status === "error" ? state.addonCutterRejections || [] : [];
        const host = wrapper.find(".dco-addon-cutter-warning-host").first();
        if (!host || !host.length) return false;
        const node = host[0] || (typeof host.get === "function" ? host.get(0) : null);
        if (!node) return false;
        return renderer.mountAddonCutterBanner(node, findings) === true;
    }

    function renderPreviewPlan(frm, previewState, committable) {
        installStyles();
        const payload = previewState && previewState.payload;
        const plan = payload && payload.plan;
        if (!plan || !Array.isArray(plan.sheets) || !plan.sheets.length) {
            return false;
        }
        syncAddonCutterBanner(frm);

        const tabs = window.AlmdinaPlanTabsUX;
        frm.__almdina_active_plan_tab = "System";
        if (tabs && typeof tabs.renderDualTabs === "function") tabs.renderDualTabs(frm);

        const wrapper = planWrapper(frm);
        const content = wrapper && wrapper.find(".dco-plan-tab-content").first();
        if (!content || !content.length) return false;

        const saving = previewState.status === "saving";
        const searching = Boolean(previewState.searchBusy);
        const invalid = !saving && !committable;
        const hasCost = Boolean(payload.summary && payload.summary.cost);
        const title = saving
            ? "Saving the selected preview"
            : searching
                ? "Searching for new cutting plan alternatives"
                : invalid
                    ? "Preview cannot be saved"
                    : "Unsaved preview";
        const description = saving
            ? "The same plan you see is being saved without running the algorithm again."
            : searching
                ? "The current preview stays available while the search continues in the background."
                : invalid
                    ? "The result is shown for review, but it did not pass the engineering check. Try other settings before saving."
                    : hasCost
                        ? "This plan and its cost are only a preview. They both become official when you press “Save”."
                        : "This plan is only a preview. The new plan becomes official when you press “Save”.";
        const searchFailed = previewState.searchStatus === "failed" && previewState.searchError;
        const stateClass = invalid ? " is-error" : "";
        const badge = saving ? "Save" : searching ? "Searching" : invalid ? "Not valid" : "PREVIEW";

        // Tabs render the displayed plan through the workspace owner. This
        // presenter owns only the transient status and summary around it.
        content.prepend(`
            <div class="dco-plan-preview-banner${stateClass}${searching ? " is-searching" : ""}" dir="${escapeHtml(uiDirection())}">
                <div><strong>${htmlMessage(title)}</strong><span>${htmlMessage(searchFailed ? previewState.searchError : description)}</span></div>
                <span class="dco-plan-preview-badge">${htmlMessage(badge)}</span>
            </div>
        `);
        lockSourceTabs(frm);
        syncTrialChip(frm, previewState.status, "", "");
        const decorations = window.AlmdinaPlanContentUX;
        if (decorations && typeof decorations.apply === "function") decorations.apply(frm);
        renderPreviewSummary(frm, payload.summary || {}, plan);
        syncAddonCutterBanner(frm);
        return true;
    }

    function renderActionMessage(frm, editing, status, committable) {
        const wrapper = actionWrapper(frm);
        const note = wrapper && wrapper.find(".dco-plan-note").first();
        if (!note || !note.length) return;
        note.attr("dir", uiDirection());
        if (!editing) {
            note.text(translate("Press “Edit” to try other settings. The saved plan will not change while you are trying them."));
            syncTrialChip(frm, "", "", "");
            return;
        }
        const hasCost = previewCostVisible(frm);
        const messages = {
            idle: "Change the settings as you like, then press “Recalculate with the current settings” to preview the result. Saving stays unavailable until you preview.",
            stale: "The settings were changed. Recalculate to preview the new plan before saving.",
            previewing: "A temporary preview is being calculated. Nothing is saved during the preview.",
            saving: hasCost
                ? "Saving the same plan and cost that were previewed."
                : "Saving the same plan that was previewed.",
            error: "The preview failed. Adjust the settings if needed, then recalculate.",
        };
        if (status === "ready") {
            syncTrialChip(frm, "", "", "");
            note.text(translate(committable
                ? hasCost
                    ? "The current preview is ready to save. The cost shown is an estimate for this plan and becomes official when you save."
                    : "The current preview is ready to save. Press “Save” to adopt the same plan shown."
                : "The preview was shown but cannot be saved. Try other settings, then recalculate."));
            return;
        }
        const [title, description] = statusCopy(status);
        syncTrialChip(frm, status, title, description);
        note.text(translate(messages[status] || messages.idle));
    }

    function restorePersistedPresentation(frm) {
        const tabs = window.AlmdinaPlanTabsUX;
        if (tabs && typeof tabs.renderDualTabs === "function") tabs.renderDualTabs(frm);
        const planUx = window.AlmdinaDoorCuttingPlanUX;
        if (planUx && typeof planUx.refresh === "function") planUx.refresh(frm);
    }

    function galleryToggleMarkup(collapsed) {
        const label = translate(collapsed ? "Expand gallery" : "Collapse gallery");
        const safeLabel = escapeHtml(label);
        return `<button type="button" class="dco-candidate-toggle${collapsed ? " is-collapsed" : ""}" data-gallery-action="toggle" aria-expanded="${collapsed ? "false" : "true"}" aria-label="${safeLabel}" title="${safeLabel}">`
            + '<svg class="dco-candidate-toggle__icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">'
            + '<path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"></path>'
            + "</svg></button>";
    }

    function galleryMarkup(frm, canvas) {
        const owner = window.AlmdinaPlanPreviewSession;
        if (!owner?.isReady?.(frm)) return canvas;
        const state = owner.snapshot(frm), payload = state.payload;
        if (!payload?.candidates?.length) return canvas;
        if (typeof frm.__almdinaCandidateGalleryCollapsed !== "boolean") {
            frm.__almdinaCandidateGalleryCollapsed = Boolean(window.matchMedia?.("(max-width: 767px)").matches);
        }
        const collapsed = frm.__almdinaCandidateGalleryCollapsed;
        const cards = payload.candidates.map((candidate, index) => {
            const totals = candidate.summary?.totals || {}, quality = candidate.summary?.quality || {};
            const selected = candidate.candidate_id === payload.candidate_id;
            const boards = Number(totals.required_boards || 0);
            const offcut = Number(quality.largest_reusable_free_area_m2 || 0).toFixed(3);
            const badgeLabel = index === 0 ? translate("Recommended") : translate("Alternative layout");
            const badgeClass = index === 0
                ? "dco-candidate-card__badge is-recommended"
                : "dco-candidate-card__badge is-alternative";
            const offcutFull = translate("Reusable offcut: {0} m²", [offcut]);
            return `<button type="button" class="dco-candidate-card${selected ? " is-selected" : ""}"
                data-candidate-id="${escapeHtml(candidate.candidate_id)}" aria-pressed="${selected}" ${state.candidateBusy ? "disabled" : ""}>
                <span class="dco-candidate-card__heading">
                    <strong>${escapeHtml(translate("Plan {0}", [index + 1]))}</strong>
                    <span class="${badgeClass}">${escapeHtml(badgeLabel)}</span>
                </span>
                <span class="dco-candidate-card__metrics">
                    <span>${escapeHtml(translate("Boards: {0}", [boards]))}</span>
                    <span title="${escapeHtml(offcutFull)}">${escapeHtml(translate("Offcut: {0} m²", [offcut]))}</span>
                </span>
                </button>`;
        }).join("");
        const ui = window.AlmdinaUi;
        const toggle = galleryToggleMarkup(collapsed);
        const searching = Boolean(state.searchBusy);
        const more = ui?.button?.({label: translate("Continue search (+{0} seconds)", [payload.search_budget_sec]),
            className: "dco-candidate-continue", disabled: searching || state.candidateBusy || !payload.can_continue,
            attrs: {"data-gallery-action": "continue"}}) || "";
        const notice = searching
            ? `<span class="dco-plan-preview-search-spinner" aria-hidden="true"></span>${htmlMessage("Searching for new cutting plan alternatives")}`
            : state.searchStatus === "failed"
                ? htmlMessage(state.searchError || "Could not finish the search for new cutting plan alternatives. You can keep working with the current plan or try again.")
                : htmlMessage(state.candidateBusy ? "Searching or loading a plan…" : "Search is limited to three batches per preview.");
        return `<div class="almdina-ui dco-candidate-layout${collapsed ? " is-collapsed" : ""}">
            <aside class="dco-candidate-gallery" dir="${escapeHtml(uiDirection())}" aria-label="${escapeHtml(translate("Plan alternatives"))}">
                <div class="dco-candidate-gallery__header">
                    <strong class="dco-candidate-gallery__title">${htmlMessage("Plan alternatives")}</strong>
                    ${toggle}
                </div>
                <div class="dco-candidate-gallery__body">
                <div class="dco-candidate-gallery__cards">${cards}</div>${more}
                <span class="dco-candidate-gallery__notice">${notice}</span>
                </div></aside><div class="dco-candidate-canvas" dir="${escapeHtml(uiDirection())}">${canvas}</div></div>`;
    }

    function bindGallery(frm, wrapper) {
        const root = wrapper?.[0] || wrapper;
        if (!root?.querySelector) return;
        const host = root.querySelector(".dco-candidate-gallery");
        if (!host || host.__almdinaBound) return;
        host.__almdinaBound = true;
        host.addEventListener("click", async event => {
            const control = event.target.closest?.("[data-candidate-id],[data-gallery-action]");
            if (!control || control.disabled || window.cur_frm !== frm) return;
            const owner = window.AlmdinaPlanPreviewSession;
            try {
                const action = control.getAttribute("data-gallery-action");
                if (action === "toggle") {
                    frm.__almdinaCandidateGalleryCollapsed = !frm.__almdinaCandidateGalleryCollapsed;
                    window.AlmdinaPlanTabsUX?.renderDualTabs?.(frm);
                } else if (action === "continue") {
                    await owner.continueSearch(frm);
                } else {
                    await owner.selectCandidate(frm, control.getAttribute("data-candidate-id"));
                }
            } catch (error) {
                const state = owner && typeof owner.snapshot === "function" ? owner.snapshot(frm) : null;
                if (state && state.searchStatus === "failed") return;
                frappe.msgprint(translate("Could not load the plan alternative. Create a new preview if it expired."));
            }
        });
    }

    window.AlmdinaPlanPreviewPresenter = Object.freeze({
        galleryMarkup,
        bindGallery,
        renderActionMessage,
        renderPersistedEditingState,
        renderPreviewPlan,
        restorePersistedPresentation,
        syncAddonCutterBanner,
    });
})();
