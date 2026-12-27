(() => {
    "use strict";

    const METHOD = "almdina_erp.almdina_erp.services.cnc_operational_file_service";
    const SOURCE_LABELS = Object.freeze({
        liner: "Liner",
        recessed_handle_cutout: "Handle Recess",
        back_groove: "Rear Groove",
        cut_path: "cut path",
        sheet_perimeter: "out",
        selected_vectors: "Selected Vectors",
    });
    const PROFILE_FIELDS = Object.freeze([
        ["final_depth_mm", "Final Depth (mm)"],
        ["safe_z_mm", "Safe Z (mm)"],
    ]);
    const HOME_FIELDS = Object.freeze([
        ["home_x_mm", "X"],
        ["home_y_mm", "Y"],
        ["home_z_mm", "Z"],
    ]);
    const TOOL_BASE_FIELDS = Object.freeze([
        ["tool_number", "Tool Number"],
        ["stepdown_mm", "Stepdown"],
        ["stepover_size_mm", "Stepover Size (mm)"],
        ["spindle_speed_rpm", "Spindle Speed (RPM)"],
    ]);

    function browserWindow() {
        return typeof window === "undefined" ? null : window;
    }

    function translate(message) {
        const locale = browserWindow() && browserWindow().AlmdinaLocale;
        if (locale && typeof locale.translate === "function") return locale.translate(message);
        if (typeof __ === "function") return __(message);
        return String(message == null ? "" : message);
    }

    function fieldLabel(kind, english) {
        const labels = browserWindow() && browserWindow().AlmdinaCncLabels;
        if (kind === "tool" && labels && typeof labels.toolLabel === "function") return labels.toolLabel(english);
        if (labels && typeof labels.profileLabel === "function") return labels.profileLabel(english);
        return translate(english);
    }

    function escapeHtml(value) {
        return String(value == null ? "" : value)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;");
    }

    function pageDirection() {
        const locale = browserWindow() && browserWindow().AlmdinaLocale;
        if (locale && typeof locale.direction === "function") {
            const direction = locale.direction();
            if (direction === "ltr" || direction === "rtl") return direction;
        }
        if (typeof document !== "undefined" && document.documentElement) {
            const direction = document.documentElement.getAttribute("dir");
            if (direction === "ltr" || direction === "rtl") return direction;
        }
        return "rtl";
    }

    function blank(value) {
        return value == null ? "" : value;
    }

    function rateFields(tool) {
        if (String((tool && tool.rate_units) || "") === "mm/min") {
            return [
                ["feed_rate_mm_min", "Feed Rate (mm/min)"],
                ["plunge_rate_mm_min", "Plunge Rate (mm/min)"],
            ];
        }
        return [
            ["feed_rate_mm_sec", "Feed Rate (mm/sec)"],
            ["plunge_rate_mm_sec", "Plunge Rate (mm/sec)"],
        ];
    }

    function visibleToolFields(tool) {
        return TOOL_BASE_FIELDS.concat(rateFields(tool));
    }

    function toolPayload(preset) {
        const source = preset || {};
        const number = source.tool_number == null ? "" : source.tool_number;
        return {
            description: source.description || source.tool_name || source.name || "",
            tool_name: source.tool_name || source.description || source.name || "",
            tool_type: source.tool_type || "",
            tool_number: number,
            tool_units: source.tool_units || "mm",
            rate_units: source.rate_units || "mm/sec",
            notes: source.notes || "",
            diameter_mm: source.diameter_mm != null ? source.diameter_mm : source.tool_diameter_mm,
            stepdown_mm: source.stepdown_mm != null ? source.stepdown_mm : source.pass_depth_mm,
            final_tool_offset_mm: source.final_tool_offset_mm,
            stepover_size_mm: source.stepover_size_mm,
            stepover_percent: source.stepover_percent,
            spindle_speed_rpm: source.spindle_speed_rpm,
            feed_rate_mm_sec: source.feed_rate_mm_sec,
            plunge_rate_mm_sec: source.plunge_rate_mm_sec,
            feed_rate_mm_min: source.feed_rate_mm_min,
            plunge_rate_mm_min: source.plunge_rate_mm_min,
        };
    }

    function sourceDraft(row) {
        const local = Object.assign({}, (row && row.local_values) || {});
        const draft = {
            source_key: String((row && row.source_key) || ""),
            source_label: String((row && row.source_label) || SOURCE_LABELS[(row && row.source_key)] || (row && row.source_key) || ""),
            default_name: String((row && row.default_name) || ""),
            profile_id: String((row && row.profile_id) || local.profile_id || ""),
            final_depth_mm: blank(local.final_depth_mm),
            safe_z_mm: blank(local.safe_z_mm),
            home_x_mm: blank(local.home_x_mm),
            home_y_mm: blank(local.home_y_mm),
            home_z_mm: blank(local.home_z_mm),
            tool_preset: String(local.tool_preset || ""),
            tool: Object.assign({}, local.tool_values || {}),
            toolOpen: false,
        };
        return draft;
    }

    function createState(payload) {
        const sources = (Array.isArray(payload && payload.sources) ? payload.sources : [])
            .filter(row => row && !row.hidden)
            .map(sourceDraft);
        return {
            revision: Number((payload && payload.settings_revision) || 0),
            machine: String((payload && payload.cnc_machine) || ""),
            machineSize: String((payload && payload.machine_size) || ""),
            perimeter: payload && payload.perimeter_join_mode === "connected" ? "connected" : "separate",
            sources,
            selected: sources.length ? sources[0].source_key : "",
            canEdit: payload ? payload.can_edit !== false : true,
            profiles: Array.isArray(payload && payload.profiles) ? payload.profiles : [],
            machines: Array.isArray(payload && payload.machines) ? payload.machines : [],
            presets: Array.isArray(payload && payload.presets) ? payload.presets : [],
            orderName: String((payload && payload.order_name) || ""),
        };
    }

    function selectSource(state, key) {
        if (state.sources.some(row => row.source_key === key)) state.selected = key;
        return state;
    }

    function selectedDraft(state) {
        return state.sources.find(row => row.source_key === state.selected) || null;
    }

    function updateSelected(state, patch) {
        const row = selectedDraft(state);
        if (row && patch) Object.assign(row, patch);
        return state;
    }

    function moveSource(state, key, direction) {
        const index = state.sources.findIndex(row => row.source_key === key);
        const target = index + direction;
        if (index < 0 || target < 0 || target >= state.sources.length) return state;
        const next = state.sources.slice();
        const [item] = next.splice(index, 1);
        next.splice(target, 0, item);
        state.sources = next;
        return state;
    }

    function savePayload(state) {
        return {
            cnc_machine: state.machine,
            perimeter_join_mode: state.perimeter,
            sources: state.sources.map(row => ({
                source_key: row.source_key,
                default_name: row.default_name,
                profile_id: row.profile_id,
                local_values: {
                    profile_id: row.profile_id,
                    tool_preset: row.tool_preset,
                    final_depth_mm: row.final_depth_mm,
                    safe_z_mm: row.safe_z_mm,
                    home_x_mm: row.home_x_mm,
                    home_y_mm: row.home_y_mm,
                    home_z_mm: row.home_z_mm,
                    tool_values: Object.assign({}, row.tool || {}),
                },
            })),
        };
    }

    function replaceDrafts(state, payload) {
        const next = createState(Object.assign({}, payload, {
            settings_revision: state.revision,
            can_edit: state.canEdit,
            order_name: state.orderName,
        }));
        state.machine = next.machine;
        state.machineSize = next.machineSize;
        state.perimeter = next.perimeter;
        state.sources = next.sources;
        state.selected = next.sources.some(row => row.source_key === state.selected)
            ? state.selected
            : next.selected;
        state.profiles = next.profiles.length ? next.profiles : state.profiles;
        state.machines = next.machines.length ? next.machines : state.machines;
        state.presets = next.presets.length ? next.presets : state.presets;
        return state;
    }

    function icon(name, fallback) {
        // Frappe has icon-up-line and no icon-down-line. utils.icon still
        // returns an empty <use> for the missing symbol, so the later arrow
        // never reaches the text fallback.
        if (name === "up-line" || name === "down-line") {
            const arrow = fallback || (name === "up-line" ? "↑" : "↓");
            return `<span class="dco-operational-order__arrow" aria-hidden="true">${arrow}</span>`;
        }
        const desk = browserWindow() && browserWindow().frappe;
        if (desk && desk.utils && typeof desk.utils.icon === "function") {
            const markup = desk.utils.icon(name, "sm");
            if (markup && !String(markup).includes("es-icon-missing")) return markup;
        }
        if (name === "refresh-cw") return `<span aria-hidden="true">↺</span>`;
        if (name === "save") {
            return `<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path fill="currentColor" d="M3 2.5h7.2L13.5 5.8V13a.5.5 0 0 1-.5.5H3a.5.5 0 0 1-.5-.5v-10A.5.5 0 0 1 3 2.5Zm1 1V6h6.2V3.5H4Zm0 9h8V7.2H4v5.3Z"/></svg>`;
        }
        return `<span class="dco-operational-order__arrow" aria-hidden="true">${fallback}</span>`;
    }

    function profileName(state, profileId) {
        const profile = state.profiles.find(item => item && item.profile_id === profileId);
        return profile ? String(profile.name || profile.profile_id || "") : "";
    }

    function inputMarkup(name, label, value, kind, disabled) {
        return `<label class="dco-artcam-field">${escapeHtml(fieldLabel(kind || "profile", label))}
            <input class="form-control" dir="ltr" inputmode="decimal" data-order-field="${escapeHtml(name)}" value="${escapeHtml(blank(value))}"${disabled}>
        </label>`;
    }

    function toolPickerMarkup(state, row, disabled) {
        const tool = row.tool || {};
        const selected = String(row.tool_preset || "");
        const rows = state.presets
            .filter(item => item && item.name && item.enabled !== false)
            .map(item => ({
                value: item.name,
                label: item.description || item.tool_name || item.preset_name || item.name,
            }));
        if (selected && !rows.some(item => item.value === selected)) {
            rows.unshift({ value: selected, label: tool.description || tool.tool_name || selected });
        }
        const selectedRow = rows.find(item => item.value === selected);
        const fields = selected ? visibleToolFields(tool).map(([name, label]) => ({
            name,
            label: fieldLabel("tool", label),
            value: tool[name],
        })) : [];
        const spec = {
            label: fieldLabel("profile", "Tool"),
            changeLabel: fieldLabel("profile", "Tool"),
            emptyLabel: translate("Choose a tool"),
            selected,
            selectedLabel: (selectedRow && selectedRow.label) || tool.description || tool.tool_name || selected,
            tools: rows,
            fields,
            valueAttribute: "data-order-tool-summary",
            readOnly: selected ? [{
                label: fieldLabel("tool", "Diameter (mm)"),
                value: tool.diameter_mm == null ? "" : tool.diameter_mm,
            }] : [],
            open: Boolean(row.toolOpen),
        };
        const picker = browserWindow() && browserWindow().AlmdinaCncToolPicker;
        let markup = picker && typeof picker.markup === "function"
            ? picker.markup(spec)
            : fallbackToolMarkup(spec);
        if (row.toolOpen) {
            markup = markup
                .replace("data-tool-picker-panel hidden", "data-tool-picker-panel")
                .replace('aria-expanded="false"', 'aria-expanded="true"');
        }
        if (!disabled) return markup;
        return markup.replace(/<input /g, "<input disabled ").replace(/<select /g, "<select disabled ");
    }

    function fallbackToolMarkup(spec) {
        const tools = Array.isArray(spec.tools) ? spec.tools : [];
        const selected = String(spec.selected || "");
        const face = selected ? (spec.selectedLabel || selected) : spec.emptyLabel;
        const options = [`<option value="">${escapeHtml(spec.emptyLabel)}</option>`].concat(tools.map(item => {
            const value = String(item.value || "");
            return `<option value="${escapeHtml(value)}"${value === selected ? " selected" : ""}>${escapeHtml(item.label || value)}</option>`;
        })).join("");
        const notes = (spec.readOnly || []).map(item => (
            `<p class="dco-tool-picker__note">${escapeHtml(item.label)} ${escapeHtml(item.value == null ? "" : item.value)}</p>`
        )).join("");
        const fields = (spec.fields || []).map(item => (
            `<label class="dco-tool-picker__setting">${escapeHtml(item.label)}
                <input class="form-control" dir="ltr" inputmode="decimal" data-field="${escapeHtml(item.name)}" value="${escapeHtml(item.value == null ? "" : item.value)}">
            </label>`
        )).join("");
        const settings = selected
            ? `<div class="dco-tool-picker__settings" data-tool-picker-settings>${notes}${fields}</div>`
            : `<div class="dco-tool-picker__settings" data-tool-picker-settings hidden></div>`;
        const hidden = spec.open ? "" : " hidden";
        return `<div class="dco-tool-picker" data-tool-picker>
            <span class="dco-tool-picker__caption">${escapeHtml(spec.label)}</span>
            <button type="button" class="dco-tool-picker__face" data-tool-picker-toggle aria-expanded="${spec.open ? "true" : "false"}">
                <span class="dco-tool-picker__value">${escapeHtml(face)}</span>
                <span class="dco-tool-picker__chevron" aria-hidden="true"></span>
            </button>
            <div class="dco-tool-picker__panel" data-tool-picker-panel${hidden}>
                <label class="dco-tool-picker__change">
                    <span>${escapeHtml(spec.changeLabel)}</span>
                    <select class="form-control" data-field="tool_preset" data-tool-picker-select>${options}</select>
                </label>
                ${settings}
            </div>
        </div>`;
    }

    function editorMarkup(state, row) {
        if (!row) return `<p class="dco-order-settings__empty">${escapeHtml(translate("No vector sources are available for this order."))}</p>`;
        const disabled = state.canEdit ? "" : " disabled";
        const profiles = [`<option value="">${escapeHtml(translate("No default profile"))}</option>`]
            .concat(state.profiles.map(profile => {
                const id = String(profile.profile_id || "");
                return `<option value="${escapeHtml(id)}"${id === row.profile_id ? " selected" : ""}>${escapeHtml(profile.name || id)}</option>`;
            }))
            .join("");
        return `<div class="dco-artcam-editor" data-order-editor>
            <div class="dco-artcam-row dco-artcam-row--pair">
                <label class="dco-artcam-field">${escapeHtml(fieldLabel("profile", "Association Name"))}
                    <input class="form-control" data-order-field="default_name" value="${escapeHtml(row.default_name || "")}"${disabled}>
                </label>
                <label class="dco-artcam-field">${escapeHtml(fieldLabel("profile", "Profile"))}
                    <select class="form-control" data-order-field="profile_id"${disabled}>${profiles}</select>
                </label>
            </div>
            <div class="dco-artcam-row dco-artcam-row--pair">
                ${PROFILE_FIELDS.map(([name, label]) => inputMarkup(name, label, row[name], "profile", disabled)).join("")}
            </div>
            <div class="dco-artcam-home">
                <span>${escapeHtml(fieldLabel("profile", "Home Position (mm)"))}</span>
                <div class="dco-artcam-row dco-artcam-row--home">
                    ${HOME_FIELDS.map(([name, label]) => inputMarkup(name, label, row[name], "profile", disabled)).join("")}
                </div>
            </div>
            ${toolPickerMarkup(state, row, disabled)}
        </div>`;
    }

    function render(root, state) {
        const disabled = state.canEdit ? "" : " disabled";
        const selected = selectedDraft(state);
        const machineOptions = [`<option value="">${escapeHtml(translate("No default machine"))}</option>`]
            .concat(state.machines.map(machine => {
                const name = String(machine.name || "");
                return `<option value="${escapeHtml(name)}"${name === state.machine ? " selected" : ""}>${escapeHtml(machine.machine_name || name)}</option>`;
            }))
            .join("");
        const sources = state.sources.map((row, index) => {
            const source = SOURCE_LABELS[row.source_key] || row.source_label || row.source_key;
            const profile = profileName(state, row.profile_id);
            const detail = profile ? `${source} · ${profile}` : source;
            const earlier = index === 0 || !state.canEdit ? " disabled" : "";
            const later = index === state.sources.length - 1 || !state.canEdit ? " disabled" : "";
            const current = row.source_key === state.selected ? " is-selected" : "";
            return `<li class="dco-operational-order__item${current}">
                <button type="button" class="dco-operational-order__label" data-select-source="${escapeHtml(row.source_key)}">
                    <strong>${escapeHtml(row.default_name || source)}</strong>
                    <small>${escapeHtml(detail)}</small>
                </button>
                <span class="dco-operational-order__moves">
                    <button type="button" class="btn btn-default btn-xs dco-operational-order__move" data-move-source="${escapeHtml(row.source_key)}" data-direction="-1" title="${escapeHtml(translate("Move earlier"))}" aria-label="${escapeHtml(translate("Move earlier"))}"${earlier}>${icon("up-line", "↑")}</button>
                    <button type="button" class="btn btn-default btn-xs dco-operational-order__move" data-move-source="${escapeHtml(row.source_key)}" data-direction="1" title="${escapeHtml(translate("Move later"))}" aria-label="${escapeHtml(translate("Move later"))}"${later}>${icon("down-line", "↓")}</button>
                </span>
            </li>`;
        }).join("");
        const size = state.machine && state.machineSize
            ? `<p class="dco-order-settings__size" data-machine-size><span>${escapeHtml(translate("Machine size"))}: </span><span dir="ltr">${escapeHtml(state.machineSize)}</span></p>`
            : `<p class="dco-order-settings__size" data-machine-size hidden></p>`;
        root.innerHTML = `<section class="dco-order-settings" dir="${pageDirection()}">
            <header class="dco-order-settings__toolbar">
                <div class="dco-order-settings__identity">
                    <h1>${escapeHtml(translate("Order operational settings"))}</h1>
                    <p class="dco-order-settings__meta">${escapeHtml(state.orderName)}</p>
                </div>
                <div class="dco-order-settings__actions almdina-ui">
                    <button type="button" class="btn btn-default btn-sm" data-order-back>${escapeHtml(translate("Back"))}</button>
                    <button type="button" class="btn btn-default btn-sm" data-restore-factory${disabled}>${icon("refresh-cw")}${escapeHtml(translate("Restore factory settings"))}</button>
                    <button type="button" class="btn alm-btn-primary btn-sm" data-save-order-settings${disabled}>${icon("save")}${escapeHtml(translate("Save settings"))}</button>
                </div>
            </header>
            <div class="dco-order-settings__body">
                <section class="dco-order-settings__card">
                    <div class="dco-order-settings__general">
                        <div class="dco-order-settings__machine">
                            <label class="dco-artcam-field">${escapeHtml(translate("Default machine"))}
                                <select class="form-control" data-order-machine${disabled}>${machineOptions}</select>
                            </label>
                            ${size}
                        </div>
                        <fieldset class="dco-operational-perimeter">
                            <legend>${escapeHtml(translate("Perimeter cut"))}</legend>
                            <label class="dco-operational-perimeter__option">
                                <input type="radio" name="order_perimeter_join_mode" value="separate" data-order-perimeter${state.perimeter === "separate" ? " checked" : ""}${disabled}>
                                <span>${escapeHtml(translate("Separate"))}</span>
                            </label>
                            <label class="dco-operational-perimeter__option">
                                <input type="radio" name="order_perimeter_join_mode" value="connected" data-order-perimeter${state.perimeter === "connected" ? " checked" : ""}${disabled}>
                                <span>${escapeHtml(translate("Connected"))}</span>
                            </label>
                        </fieldset>
                    </div>
                </section>
                <div class="dco-order-settings__work">
                    <section class="dco-order-settings__card dco-order-settings__sources">
                        <h2 class="dco-order-settings__title">${escapeHtml(translate("Operation order"))}</h2>
                        <ol class="dco-operational-order">${sources}</ol>
                    </section>
                    <section class="dco-order-settings__card dco-order-settings__editor">
                        <h2 class="dco-order-settings__title">${escapeHtml(selected ? (SOURCE_LABELS[selected.source_key] || selected.source_label) : translate("Operation order"))}</h2>
                        ${editorMarkup(state, selected)}
                    </section>
                </div>
            </div>
        </section>`;
        const picker = browserWindow() && browserWindow().AlmdinaCncToolPicker;
        if (picker && typeof picker.bind === "function" && typeof root.querySelector === "function") picker.bind(root);
    }

    function rememberToolOpen(root, state) {
        const row = selectedDraft(state);
        const panel = root && typeof root.querySelector === "function"
            ? root.querySelector("[data-tool-picker-panel]")
            : null;
        if (row && panel) row.toolOpen = !panel.hidden;
    }

    function readEditor(root, state) {
        const row = selectedDraft(state);
        if (!row || !root || typeof root.querySelectorAll !== "function") return;
        root.querySelectorAll("[data-order-field]").forEach(field => {
            row[field.getAttribute("data-order-field")] = field.value;
        });
        const machine = root.querySelector("[data-order-machine]");
        const perimeter = root.querySelector("[data-order-perimeter]:checked");
        if (machine) state.machine = machine.value;
        if (perimeter) state.perimeter = perimeter.value === "connected" ? "connected" : "separate";
        const toolSelect = root.querySelector("[data-field=\"tool_preset\"]");
        if (toolSelect) row.tool_preset = toolSelect.value;
        root.querySelectorAll("[data-tool-picker-settings] input").forEach(field => {
            const name = field.getAttribute("data-field");
            if (!name) return;
            row.tool = Object.assign({}, row.tool || {});
            row.tool[name] = field.value;
        });
        rememberToolOpen(root, state);
    }

    function applyProfile(state, row) {
        const profile = state.profiles.find(item => item.profile_id === (row && row.profile_id));
        if (!row || !profile) return;
        row.final_depth_mm = profile.final_depth_mm == null ? row.final_depth_mm : profile.final_depth_mm;
        row.safe_z_mm = profile.safe_z_mm == null ? row.safe_z_mm : profile.safe_z_mm;
        row.home_x_mm = profile.home_x_mm == null ? row.home_x_mm : profile.home_x_mm;
        row.home_y_mm = profile.home_y_mm == null ? row.home_y_mm : profile.home_y_mm;
        row.home_z_mm = profile.home_z_mm == null ? row.home_z_mm : profile.home_z_mm;
        row.tool_preset = profile.tool_preset || "";
        row.tool = toolPayload(Object.assign({ name: profile.tool_preset || "" }, profile.tool_values || {}));
        row.toolOpen = false;
    }

    function serverErrorMessage(error, fallback) {
        const frontend = browserWindow() && browserWindow().AlmdinaFrontend;
        if (frontend && typeof frontend.errorMessage === "function") {
            return frontend.errorMessage(error, fallback);
        }
        return fallback;
    }

    function serverCall(method, args) {
        return new Promise((resolve, reject) => {
            let settled = false;
            const finish = (callback, value) => {
                if (settled) return;
                settled = true;
                callback(value);
            };
            try {
                frappe.call({
                    method,
                    args,
                    silent: true,
                    callback(response) {
                        finish(resolve, (response && response.message) || {});
                    },
                    error(error) {
                        finish(reject, error);
                    },
                });
            } catch (error) {
                finish(reject, error);
            }
        });
    }

    function mount(root, orderName) {
        const existing = root && root.__almdinaOrderOperationalSettings;
        if (existing && existing.orderName === orderName) {
            if (typeof existing.activate === "function") existing.activate();
            return existing;
        }
        if (existing && typeof existing.dispose === "function") existing.dispose();

        let state = createState({ order_name: orderName, sources: [] });
        let busy = false;
        let active = true;
        let disposed = false;
        let pendingView = null;
        const commit = view => {
            if (disposed || typeof view !== "function") return;
            if (!active) {
                pendingView = view;
                return;
            }
            pendingView = null;
            view();
        };
        const paint = () => commit(() => render(root, state));
        const showLoadError = error => {
            console.error("CNC order operational settings request failed", error);
            const text = serverErrorMessage(
                error,
                translate("Order operational settings could not be loaded.")
            );
            commit(() => {
                root.innerHTML = `<p role="alert">${escapeHtml(text)}</p>`;
            });
        };
        const load = factorySeed => {
            if (busy || disposed || !window.frappe) return Promise.resolve(null);
            busy = true;
            commit(() => {
                root.innerHTML = `<p role="status">${escapeHtml(translate("Loading order operational settings..."))}</p>`;
            });
            const offline = window.AlmdinaCncOperationalOffline;
            const localFirst = !factorySeed && offline && typeof offline.readOrderSettings === "function"
                ? Promise.resolve(offline.readOrderSettings(orderName)).catch(() => null)
                : Promise.resolve(null);
            return Promise.resolve(localFirst).then((local) => {
                if (local && local.payload) {
                    busy = false;
                    if (disposed) return null;
                    state = createState(local.payload);
                    if (offline && typeof offline.readDraft === "function") {
                        offline.readDraft(orderName, 0).then((row) => {
                            const draft = row && row.draft && row.draft.order_settings;
                            if (!draft || disposed) return;
                            if (row.draft.base_settings_revision != null
                                && Number(row.draft.base_settings_revision) !== Number(state.revision || 0)) {
                                if (frappe.msgprint) {
                                    frappe.msgprint(translate("A local draft exists for an older plan or sheet revision and was not applied."));
                                }
                                return;
                            }
                            replaceDrafts(state, Object.assign({}, local.payload, draft, {
                                settings_revision: state.revision,
                                can_edit: state.canEdit,
                                order_name: orderName,
                            }));
                            state.localDraft = true;
                            paint();
                        }).catch(() => {});
                    }
                    paint();
                    if (!(offline.networkUnavailable && offline.networkUnavailable())) {
                        serverCall(
                            `${METHOD}.get_cnc_order_operational_settings`,
                            { order_name: orderName, factory_seed: 0 }
                        ).then((payload) => {
                            if (disposed || !payload) return;
                            if (state && state.localDraft) return;
                            state = createState(payload);
                            paint();
                        }).catch(() => {});
                    }
                    return local.payload;
                }
                if (offline && typeof offline.networkUnavailable === "function" && offline.networkUnavailable()) {
                    busy = false;
                    const message = typeof offline.missingMessage === "function"
                        ? offline.missingMessage((local && local.reasons) || ["order_settings_missing"])
                        : translate("Order operational settings could not be loaded.");
                    if (!disposed) {
                        commit(() => {
                            root.innerHTML = `<p role="alert">${escapeHtml(message)}</p>`;
                        });
                    }
                    return null;
                }
                if (factorySeed && offline && typeof offline.requiresServer === "function" && offline.requiresServer()) {
                    busy = false;
                    return null;
                }
                return serverCall(
                    `${METHOD}.get_cnc_order_operational_settings`,
                    { order_name: orderName, factory_seed: factorySeed ? 1 : 0 }
                )
                    .then(payload => {
                        busy = false;
                        if (disposed) return null;
                        if (factorySeed) replaceDrafts(state, payload);
                        else state = createState(payload);
                        paint();
                        return payload;
                    })
                    .catch(error => {
                        busy = false;
                        if (!disposed) showLoadError(error);
                        return null;
                    });
            }).catch((failure) => {
                if (offline && typeof offline.networkUnavailable === "function" && offline.networkUnavailable()) {
                    busy = false;
                    if (!disposed) showLoadError(failure);
                    return null;
                }
                return serverCall(
                    `${METHOD}.get_cnc_order_operational_settings`,
                    { order_name: orderName, factory_seed: factorySeed ? 1 : 0 }
                )
                    .then(payload => {
                        busy = false;
                        if (disposed) return null;
                        if (factorySeed) replaceDrafts(state, payload);
                        else state = createState(payload);
                        paint();
                        return payload;
                    })
                    .catch(error => {
                        busy = false;
                        if (!disposed) showLoadError(error);
                        return null;
                    });
            });
        };
        const onClick = event => {
            const target = event.target && event.target.closest ? event.target.closest("button") : null;
            if (!target || busy) return;
            if (target.hasAttribute("data-tool-picker-toggle")) return;
            if (target.hasAttribute("data-order-back")) {
                if (window.frappe && frappe.set_route) frappe.set_route("Form", "Door Cutting Order", orderName);
                return;
            }
            readEditor(root, state);
            if (target.hasAttribute("data-select-source")) {
                selectSource(state, target.getAttribute("data-select-source"));
                paint();
                return;
            }
            if (target.hasAttribute("data-move-source")) {
                moveSource(state, target.getAttribute("data-move-source"), Number(target.getAttribute("data-direction") || 0));
                paint();
                return;
            }
            if (target.hasAttribute("data-restore-factory")) {
                const offline = window.AlmdinaCncOperationalOffline;
                const engine = window.AlmdinaCncLocalEngine;
                const confirmText = translate("The custom operational settings for this order will be replaced by the current factory defaults. Prepared sheets will not change until you save and then restore a sheet.");
                const applyLocal = () => {
                    const runRestore = (runtime) => runtime.run("factory_restore", orderName, 1, {
                        settings_revision: state.revision,
                        initialized: true,
                    }).then((payload) => {
                        replaceDrafts(state, Object.assign({}, payload, {
                            profiles: state.profiles,
                            machines: state.machines,
                            presets: state.presets,
                            order_name: orderName,
                            can_edit: state.canEdit,
                        }));
                        paint();
                        if (offline && typeof offline.saveDraft === "function") {
                            offline.saveDraft(orderName, 0, {
                                order_settings: savePayload(state),
                                local: true,
                                local_revision: Date.now(),
                                base_settings_revision: state.revision,
                            }).catch(() => {
                                if (frappe.msgprint) {
                                    frappe.msgprint(translate("Local edits could not be stored on this device."));
                                }
                            });
                        }
                    }).catch((error) => {
                        if (frappe.msgprint) {
                            frappe.msgprint((error && error.almdina_local_message) || translate("Order operational settings could not be loaded."));
                        }
                    });
                    if (engine && typeof engine.run === "function") {
                        runRestore(engine);
                        return;
                    }
                    const script = document.createElement("script");
                    script.src = "/assets/almdina_erp/js/cnc/cnc_local_engine.js?v=cnc-local-1";
                    script.onload = () => {
                        if (window.AlmdinaCncLocalEngine && typeof window.AlmdinaCncLocalEngine.run === "function") {
                            runRestore(window.AlmdinaCncLocalEngine);
                            return;
                        }
                        if (frappe.msgprint) {
                            frappe.msgprint(translate("The local operational-file engine is not ready."));
                        }
                    };
                    script.onerror = () => {
                        if (frappe.msgprint) {
                            frappe.msgprint(translate("The local operational-file engine is not ready."));
                        }
                    };
                    document.head.appendChild(script);
                };
                const apply = () => {
                    if (offline && offline.networkUnavailable && offline.networkUnavailable()) {
                        applyLocal();
                        return;
                    }
                    load(true);
                };
                if (frappe.confirm) frappe.confirm(confirmText, apply);
                else apply();
                return;
            }
            if (target.hasAttribute("data-save-order-settings")) {
                const offline = window.AlmdinaCncOperationalOffline;
                if (offline && typeof offline.networkUnavailable === "function" && offline.networkUnavailable()) {
                    if (typeof offline.saveDraft === "function") {
                        offline.saveDraft(orderName, 0, {
                            order_settings: savePayload(state),
                            local: true,
                            local_revision: Date.now(),
                            base_settings_revision: state.revision,
                        }).then(() => {
                            if (frappe.msgprint) {
                                frappe.msgprint({
                                    message: translate("Order operational settings were kept on this device and were not saved officially."),
                                    indicator: "orange",
                                });
                            }
                        }).catch(() => {
                            if (frappe.msgprint) {
                                frappe.msgprint({
                                    message: translate("Local edits could not be stored on this device."),
                                    indicator: "red",
                                });
                            }
                        });
                        return;
                    }
                    if (frappe.msgprint) {
                        frappe.msgprint({
                            message: translate("Local edits could not be stored on this device."),
                            indicator: "red",
                        });
                    }
                    return;
                }
                if (offline && typeof offline.requiresServer === "function" && offline.requiresServer("official_save")) return;
                busy = true;
                serverCall(
                    `${METHOD}.save_cnc_order_operational_settings`,
                    {
                        order_name: orderName,
                        values: savePayload(state),
                        base_revision: state.revision,
                    }
                )
                    .then(payload => {
                        busy = false;
                        if (disposed) return;
                        state = createState(payload);
                        paint();
                        if (active && frappe.show_alert) {
                            frappe.show_alert({ message: translate("Settings saved."), indicator: "green" });
                        }
                    })
                    .catch(error => {
                        busy = false;
                        if (disposed) return;
                        console.error("CNC order operational settings save failed", error);
                        if (active && frappe.msgprint) {
                            frappe.msgprint({
                                message: serverErrorMessage(
                                    error,
                                    translate("Order operational settings could not be saved.")
                                ),
                                indicator: "red",
                            });
                        }
                    });
            }
        };
        const onInput = event => {
            const field = event.target;
            if (!field || !field.getAttribute || field.getAttribute("data-order-field") !== "default_name") return;
            readEditor(root, state);
            const row = selectedDraft(state);
            const label = row && typeof root.querySelector === "function"
                ? root.querySelector(`[data-select-source="${row.source_key}"] strong`)
                : null;
            if (label) label.textContent = row.default_name || SOURCE_LABELS[row.source_key] || row.source_label;
        };
        const onChange = event => {
            const field = event.target;
            if (!field || !field.getAttribute) return;
            readEditor(root, state);
            if (field.getAttribute("data-order-field") === "profile_id") {
                applyProfile(state, selectedDraft(state));
                paint();
                return;
            }
            if (field.getAttribute("data-field") === "tool_preset") {
                const row = selectedDraft(state);
                const preset = state.presets.find(item => item && item.name === (row && row.tool_preset));
                if (row) {
                    row.tool = preset ? toolPayload(preset) : Object.assign({}, row.tool || {});
                    row.toolOpen = Boolean(preset);
                }
                paint();
                return;
            }
            if (field.hasAttribute("data-order-machine")) {
                const machine = state.machines.find(item => item.name === state.machine);
                state.machineSize = machine && machine.width_cm != null && machine.length_cm != null
                    ? `${Number(machine.width_cm)} × ${Number(machine.length_cm)} cm`
                    : "";
                const size = root.querySelector("[data-machine-size]");
                if (size) {
                    size.hidden = !state.machineSize;
                    size.innerHTML = state.machineSize
                        ? `<span>${escapeHtml(translate("Machine size"))}: </span><span dir="ltr">${escapeHtml(state.machineSize)}</span>`
                        : "";
                }
            }
        };
        root.addEventListener("click", onClick);
        root.addEventListener("input", onInput);
        root.addEventListener("change", onChange);

        const instance = {
            orderName,
            ready: null,
            getState: () => state,
            activate() {
                if (disposed) return false;
                active = true;
                if (pendingView) {
                    const view = pendingView;
                    pendingView = null;
                    view();
                }
                return true;
            },
            deactivate() {
                if (disposed) return false;
                active = false;
                return true;
            },
            dispose() {
                if (disposed) return false;
                disposed = true;
                active = false;
                pendingView = null;
                root.removeEventListener("click", onClick);
                root.removeEventListener("input", onInput);
                root.removeEventListener("change", onChange);
                if (root.__almdinaOrderOperationalSettings === instance) {
                    delete root.__almdinaOrderOperationalSettings;
                }
                return true;
            },
        };
        root.__almdinaOrderOperationalSettings = instance;
        instance.ready = load(false);
        return instance;
    }

    const api = {
        HOME_FIELDS,
        PROFILE_FIELDS,
        createState,
        mount,
        moveSource,
        rateFields,
        render,
        replaceDrafts,
        savePayload,
        selectSource,
        selectedDraft,
        sourceDraft,
        toolPayload,
        updateSelected,
        visibleToolFields,
    };
    if (typeof window !== "undefined") window.AlmdinaOrderOperationalSettings = api;
    if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
