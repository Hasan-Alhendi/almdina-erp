(() => {
    "use strict";

    if (window.AlmdinaFactoryProductionSettingsOperationDefaults) return;

    function attach({ $body, store, viewModel, api, translate, render, activeGeneration,
        isCurrentGeneration, reload, freezeOptions, dialogs }) {
        const state = store.data;
        const editable = () => viewModel.sectionEditable(state.current, "cnc_operation_defaults");
        const root = $body.get ? $body.get(0) : $body;
        const rows = () => root ? Array.from(root.querySelectorAll("[data-operation-default]")).map(row => ({
            source_key: String(row.getAttribute("data-source-key") || ""),
            source_label: String((row.querySelector(".aps-operation-default__source") || {}).textContent || ""),
            default_name: String((row.querySelector("[data-default-name]") || {}).value || ""),
            profile_id: String((row.querySelector("[data-default-profile]") || {}).value || ""),
        })) : [];
        const machineName = () => String(root?.querySelector("[data-default-machine]")?.value || "");

        function changeMachine() {
            const machine = (state.current?.cnc_machines || []).find(item => item?.name === machineName());
            $body.find("[data-default-machine-size]").text(machine
                ? `${translate("Machine size")}: ${Number(machine.width_cm)} × ${Number(machine.length_cm)} cm` : "");
        }

        $body.off("change.almdinaDefaultsMachine")
            .on("change.almdinaDefaultsMachine", "[data-default-machine]", changeMachine);
        store.lifecycle.track(() => $body.off("change.almdinaDefaultsMachine"), "production-settings-default-machine");

        function move(source, direction) {
            if (!editable()) return;
            const next = rows();
            const index = next.findIndex(row => row.source_key === source);
            const target = index + (direction === "earlier" ? -1 : 1);
            if (index < 0 || target < 0 || target >= next.length) return;
            const [item] = next.splice(index, 1);
            next.splice(target, 0, item);
            state.current.cnc_operation_defaults = next.map((row, sequence) => Object.assign({}, row, {
                sequence: sequence + 1,
            }));
            state.current.cnc_default_operational_machine = machineName();
            render();
        }

        function save() {
            if (!editable()) return;
            const generation = activeGeneration();
            if (generation === null) return;
            return api.updateSettings({
                cnc_operation_defaults_json: rows(),
                cnc_default_operational_machine: machineName(),
            }, freezeOptions(translate("Saving settings..."))).then(data => {
                if (!isCurrentGeneration(generation)) return reload().then(() => data);
                store.apply(data || {});
                render();
                dialogs.showSaved();
                return data;
            });
        }

        return Object.freeze({ move, save });
    }

    window.AlmdinaFactoryProductionSettingsOperationDefaults = Object.freeze({ attach });
})();
