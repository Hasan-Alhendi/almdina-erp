(() => {
    "use strict";

    const METHOD = "almdina_erp.almdina_erp.services.cnc_operational_file_service";
    const PROFILE_FIELDS = Object.freeze([
        ["default_name", "Operation name"],
        ["profile_id", "Machining profile"],
        ["final_depth_mm", "Final Depth (mm)"],
        ["safe_z_mm", "Safe Z (mm)"],
        ["home_x_mm", "X"],
        ["home_y_mm", "Y"],
        ["home_z_mm", "Z"],
        ["tool_preset", "Tool preset"],
    ]);
    const TOOL_FIELDS = Object.freeze([
        ["tool_number", "Tool Number"],
        ["diameter_mm", "Tool diameter"],
        ["stepdown_mm", "Stepdown"],
        ["final_tool_offset_mm", "Final tool offset"],
        ["stepover_size_mm", "Stepover Size (mm)"],
        ["stepover_percent", "Stepover percent"],
        ["spindle_speed_rpm", "Spindle Speed (RPM)"],
        ["feed_rate_mm_sec", "Feed rate mm/sec"],
        ["plunge_rate_mm_sec", "Plunge rate mm/sec"],
        ["feed_rate_mm_min", "Feed rate mm/min"],
        ["plunge_rate_mm_min", "Plunge rate mm/min"],
    ]);
    const FIELDS = Object.freeze(PROFILE_FIELDS.concat(TOOL_FIELDS));

    function translate(message) {
        if (typeof __ === "function") return __(message);
        return String(message == null ? "" : message);
    }

    function escapeHtml(value) {
        return String(value == null ? "" : value)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;");
    }

    function sourceDraft(row) {
        const local = Object.assign({}, (row && row.local_values) || {});
        const tool = Object.assign({}, local.tool_values || {});
        const draft = {
            source_key: String((row && row.source_key) || ""),
            source_label: String((row && row.source_label) || (row && row.source_key) || ""),
            default_name: String((row && row.default_name) || ""),
            profile_id: String((row && row.profile_id) || local.profile_id || ""),
            final_depth_mm: local.final_depth_mm == null ? "" : local.final_depth_mm,
            safe_z_mm: local.safe_z_mm == null ? "" : local.safe_z_mm,
            home_x_mm: local.home_x_mm == null ? "" : local.home_x_mm,
            home_y_mm: local.home_y_mm == null ? "" : local.home_y_mm,
            home_z_mm: local.home_z_mm == null ? "" : local.home_z_mm,
            tool_preset: String(local.tool_preset || ""),
        };
        TOOL_FIELDS.forEach(([key]) => {
            draft[key] = tool[key] == null ? "" : tool[key];
        });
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
                    tool_values: TOOL_FIELDS.reduce((values, [key]) => {
                        values[key] = row[key];
                        return values;
                    }, {}),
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
        return state;
    }

    function fieldControl(row, field, label, disabled) {
        const value = row[field] == null ? "" : row[field];
        return `<label><span>${escapeHtml(translate(label))}</span><input class="form-control" data-order-field="${escapeHtml(field)}" value="${escapeHtml(value)}"${disabled}></label>`;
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
        const profileOptions = [`<option value="">${escapeHtml(translate("No default profile"))}</option>`]
            .concat(state.profiles.map(profile => {
                const id = String(profile.profile_id || "");
                return `<option value="${escapeHtml(id)}"${selected && id === selected.profile_id ? " selected" : ""}>${escapeHtml(profile.name || id)}</option>`;
            }))
            .join("");
        const sources = state.sources.map((row, index) => `<li class="dco-order-settings__source">
            <button type="button" data-select-source="${escapeHtml(row.source_key)}" class="${row.source_key === state.selected ? "btn btn-primary btn-sm" : "btn btn-default btn-sm"}">${index + 1}. ${escapeHtml(row.default_name || row.source_label)}</button>
            <button type="button" class="btn btn-default btn-xs" data-move-source="${escapeHtml(row.source_key)}" data-direction="-1"${index === 0 || !state.canEdit ? " disabled" : ""}>↑</button>
            <button type="button" class="btn btn-default btn-xs" data-move-source="${escapeHtml(row.source_key)}" data-direction="1"${index === state.sources.length - 1 || !state.canEdit ? " disabled" : ""}>↓</button>
        </li>`).join("");
        const fields = selected ? FIELDS.map(([field, label]) => {
            if (field === "profile_id") {
                return `<label><span>${escapeHtml(translate(label))}</span><select class="form-control" data-order-field="profile_id"${disabled}>${profileOptions}</select></label>`;
            }
            return fieldControl(selected, field, label, disabled);
        }).join("") : "";
        root.innerHTML = `<section class="dco-order-settings" dir="auto">
            <header class="dco-order-settings__toolbar">
                <div>
                    <h1>${escapeHtml(translate("Order operational settings"))}</h1>
                    <p>${escapeHtml(state.orderName)}</p>
                </div>
                <div class="dco-order-settings__actions">
                    <button type="button" class="btn btn-default btn-sm" data-order-back>${escapeHtml(translate("Back"))}</button>
                    <button type="button" class="btn btn-default btn-sm" data-restore-factory${disabled}>${escapeHtml(translate("Restore factory settings"))}</button>
                    <button type="button" class="btn btn-primary btn-sm" data-save-order-settings${disabled}>${escapeHtml(translate("Save settings"))}</button>
                </div>
            </header>
            <div class="dco-order-settings__general">
                <label><span>${escapeHtml(translate("Default machine"))}</span><select class="form-control" data-order-machine${disabled}>${machineOptions}</select></label>
                <p data-machine-size>${state.machineSize ? `${escapeHtml(translate("Machine size"))}: ${escapeHtml(state.machineSize)}` : ""}</p>
                <label><span>${escapeHtml(translate("Perimeter cut"))}</span>
                    <select class="form-control" data-order-perimeter${disabled}>
                        <option value="separate"${state.perimeter === "separate" ? " selected" : ""}>${escapeHtml(translate("Separate"))}</option>
                        <option value="connected"${state.perimeter === "connected" ? " selected" : ""}>${escapeHtml(translate("Connected"))}</option>
                    </select>
                </label>
            </div>
            <div class="dco-order-settings__work">
                <ol class="dco-order-settings__sources">${sources}</ol>
                <div class="dco-order-settings__fields">${fields}</div>
            </div>
        </section>`;
    }

    function readEditor(root, state) {
        const row = selectedDraft(state);
        if (!row || !root) return;
        root.querySelectorAll("[data-order-field]").forEach(field => {
            row[field.getAttribute("data-order-field")] = field.value;
        });
        const machine = root.querySelector("[data-order-machine]");
        const perimeter = root.querySelector("[data-order-perimeter]");
        if (machine) state.machine = machine.value;
        if (perimeter) state.perimeter = perimeter.value === "connected" ? "connected" : "separate";
    }

    function mount(root, orderName) {
        let state = createState({ order_name: orderName, sources: [] });
        let busy = false;
        const paint = () => render(root, state);
        const load = factorySeed => {
            if (busy || !window.frappe) return;
            busy = true;
            root.innerHTML = `<p role="status">${escapeHtml(translate("Loading order operational settings..."))}</p>`;
            frappe.call({
                method: `${METHOD}.get_cnc_order_operational_settings`,
                args: { order_name: orderName, factory_seed: factorySeed ? 1 : 0 },
                silent: true,
                callback(response) {
                    busy = false;
                    const payload = (response && response.message) || {};
                    if (factorySeed) replaceDrafts(state, payload);
                    else state = createState(payload);
                    paint();
                },
                error(error) {
                    busy = false;
                    const text = (error && (error.message || error._server_messages)) || translate("Order operational settings could not be loaded.");
                    root.innerHTML = `<p role="alert">${escapeHtml(String(text))}</p>`;
                },
            });
        };
        root.addEventListener("click", event => {
            const target = event.target && event.target.closest ? event.target.closest("button") : null;
            if (!target || busy) return;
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
                const confirmText = translate("The custom operational settings for this order will be replaced by the current factory defaults. Prepared sheets will not change until you save and then restore a sheet.");
                const apply = () => load(true);
                if (frappe.confirm) frappe.confirm(confirmText, apply);
                else apply();
                return;
            }
            if (target.hasAttribute("data-save-order-settings")) {
                busy = true;
                frappe.call({
                    method: `${METHOD}.save_cnc_order_operational_settings`,
                    args: {
                        order_name: orderName,
                        values: savePayload(state),
                        base_revision: state.revision,
                    },
                    silent: true,
                    callback(response) {
                        busy = false;
                        state = createState((response && response.message) || {});
                        paint();
                        if (frappe.show_alert) frappe.show_alert({ message: translate("Settings saved."), indicator: "green" });
                    },
                    error(error) {
                        busy = false;
                        const text = translate("Order operational settings could not be saved.");
                        if (frappe.msgprint) frappe.msgprint({ message: text, indicator: "red" });
                        if (error) return;
                    },
                });
            }
        });
        root.addEventListener("change", event => {
            const field = event.target;
            if (!field || !field.getAttribute) return;
            readEditor(root, state);
            if (field.getAttribute("data-order-field") === "profile_id") {
                const row = selectedDraft(state);
                const profile = state.profiles.find(item => item.profile_id === (row && row.profile_id));
                if (row && profile) {
                    row.final_depth_mm = profile.final_depth_mm == null ? row.final_depth_mm : profile.final_depth_mm;
                    row.safe_z_mm = profile.safe_z_mm == null ? row.safe_z_mm : profile.safe_z_mm;
                    row.home_x_mm = profile.home_x_mm == null ? row.home_x_mm : profile.home_x_mm;
                    row.home_y_mm = profile.home_y_mm == null ? row.home_y_mm : profile.home_y_mm;
                    row.home_z_mm = profile.home_z_mm == null ? row.home_z_mm : profile.home_z_mm;
                    row.tool_preset = profile.tool_preset || row.tool_preset;
                    const tool = profile.tool_values || {};
                    TOOL_FIELDS.forEach(([key]) => {
                        if (tool[key] != null && tool[key] !== "") row[key] = tool[key];
                    });
                    paint();
                }
            }
            if (field.hasAttribute("data-order-machine")) {
                const machine = state.machines.find(item => item.name === state.machine);
                state.machineSize = machine ? `${Number(machine.width_cm)} × ${Number(machine.length_cm)} cm` : "";
                const size = root.querySelector("[data-machine-size]");
                if (size) size.textContent = state.machineSize ? `${translate("Machine size")}: ${state.machineSize}` : "";
            }
        });
        load(false);
        return { getState: () => state };
    }

    const api = {
        FIELDS,
        createState,
        mount,
        moveSource,
        replaceDrafts,
        savePayload,
        selectSource,
        selectedDraft,
        sourceDraft,
        updateSelected,
    };
    if (typeof window !== "undefined") window.AlmdinaOrderOperationalSettings = api;
    if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
