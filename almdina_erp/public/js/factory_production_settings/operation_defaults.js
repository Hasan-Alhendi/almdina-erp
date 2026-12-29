(() => {
    "use strict";
    if (window.AlmdinaFactoryProductionSettingsOperationDefaults) return;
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

    function operationDefaults(options) {
        const { $body, store, viewModel, api, translate, render, load, dialogs,
            activeGeneration, isCurrentGeneration, isActive, freezeOptions } = options;
        const state = store.data;
        function readOperationDefaultRows(root) {
            const node = root && root.get ? root.get(0) : root;
            if (!node || typeof node.querySelectorAll !== "function") return [];
            return Array.from(node.querySelectorAll("[data-operation-default]")).map(row => ({
                source_key: String(row.getAttribute("data-source-key") || ""),
                source_label: String((row.querySelector(".aps-operation-default__source") || {}).textContent || ""),
                default_name: String((row.querySelector("[data-default-name]") || {}).value || ""),
                profile_id: String((row.querySelector("[data-default-profile]") || {}).value || ""),
            }));
        }
        function readDefaultMachine(root) {
            const node = root && root.get ? root.get(0) : root;
            const field = node && node.querySelector ? node.querySelector("[data-default-machine]") : null;
            return field ? String(field.value || "") : "";
        }
        $body.off("change.almdinaDefaultsMachine").on("change.almdinaDefaultsMachine", "[data-default-machine]", event => {
            const name = String((event.target && event.target.value) || "");
            const machines = (state.current && state.current.cnc_machines) || [];
            const machine = machines.find(item => item && item.name === name);
            const size = $body.find("[data-default-machine-size]");
            size.text(machine ? `${translate("Machine size")}: ${Number(machine.width_cm)} × ${Number(machine.length_cm)} cm` : "");
        });

        store.lifecycle.track(() => $body.off(".almdinaDefaultsMachine"), "production-settings-default-machine");
        return { callbacks: {
                onMoveOperationDefault: (source, direction) => {
                    if (!viewModel.sectionEditable(state.current, "cnc_operation_defaults")) return;
                    const rows = readOperationDefaultRows($body);
                    const index = rows.findIndex(row => row.source_key === source);
                    const target = index + (direction === "earlier" ? -1 : 1);
                    if (index < 0 || target < 0 || target >= rows.length) return;
                    const next = rows.slice();
                    const [item] = next.splice(index, 1);
                    next.splice(target, 0, item);
                    state.current.cnc_operation_defaults = next.map((row, sequence) => Object.assign({}, row, {
                        sequence: sequence + 1,
                    }));
                    state.current.cnc_default_operational_machine = readDefaultMachine($body);
                    render();
                },
                onSaveOperationDefaults: () => {
                    if (!viewModel.sectionEditable(state.current, "cnc_operation_defaults")) return;
                    const generation = activeGeneration();
                    if (generation === null) return;
                    const rows = readOperationDefaultRows($body);
                    return api.updateSettings(
                        {
                            cnc_operation_defaults_json: rows,
                            cnc_default_operational_machine: readDefaultMachine($body),
                        },
                        freezeOptions(translate("Saving settings..."))
                    ).then(data => {
                        if (!isCurrentGeneration(generation)) {
                            if (isActive()) return load().then(() => data);
                            return data;
                        }
                        store.apply(data || {});
                        render();
                        dialogs.showSaved();
                        return data;
                    });
                },
        } };
    }

    window.AlmdinaFactoryProductionSettingsOperationDefaults = Object.freeze({ attach: operationDefaults, translate });
})();
