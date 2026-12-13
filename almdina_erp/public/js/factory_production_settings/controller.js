(() => {
    "use strict";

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

    if (window.AlmdinaFactoryProductionSettingsController) return;

    function mount(wrapper, options = {}) {
        if (!wrapper) throw new Error("Production Settings wrapper is required");
        if (
            wrapper.__almdinaProductionSettingsController
            && typeof wrapper.__almdinaProductionSettingsController.dispose === "function"
        ) {
            wrapper.__almdinaProductionSettingsController.dispose();
        }

        const frontend = window.AlmdinaFrontend;
        const pageLifecycleModule = window.AlmdinaPageRevisit;
        const api = window.AlmdinaFactoryProductionSettingsApi;
        const stateModule = window.AlmdinaFactoryProductionSettingsState;
        const viewModelModule = window.AlmdinaFactoryProductionSettingsViewModel;
        const rendererModule = window.AlmdinaFactoryProductionSettingsRenderer;
        const interactionsModule = window.AlmdinaFactoryProductionSettingsInteractions;
        const dialogsModule = window.AlmdinaFactoryProductionSettingsDialogs;
        if (
            !frontend
            || !pageLifecycleModule
            || typeof pageLifecycleModule.bindActivationLifecycle !== "function"
            || !api
            || !stateModule
            || !viewModelModule
            || !rendererModule
            || !interactionsModule
            || !dialogsModule
        ) {
            throw new Error("Production Settings frontend modules are unavailable");
        }

        const store = stateModule.create();
        const state = store.data;
        const page = wrapper.page;
        if (!page) throw new Error("Production Settings page shell is unavailable");
        const $body = $(wrapper).find(".layout-main-section");
        const escapeHtml = value => frappe.utils.escape_html(String(value ?? ""));
        const viewModel = viewModelModule.create({ translate });
        const renderer = rendererModule.create({ $body, escapeHtml, translate });
        const dialogs = dialogsModule.create({ translate, escapeHtml });
        let activation = null;
        let initialLoadPending = true;
        let whatsapp = null;
        let backups = null;

        if (typeof page.clear_inner_toolbar === "function") page.clear_inner_toolbar();
        page.add_inner_button(translate("Change log"), openAudit, null, "history");
        page.add_inner_button(translate("Refresh"), load, null, "refresh");
        if (options.mode === "operational_files") state.activeTab = "operational_files";
        const cncEditable = () => Boolean(
            state.current
            && state.current.permissions
            && (
                state.current.permissions.can_manage_cnc
                || viewModel.sectionEditable(state.current, "cnc")
            )
        );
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
        const cncPresets = window.AlmdinaFactoryProductionSettingsCncPresets ? window.AlmdinaFactoryProductionSettingsCncPresets.attach({ editable: cncEditable }) : null;
        const cncMachines = window.AlmdinaFactoryProductionSettingsCncMachines ? window.AlmdinaFactoryProductionSettingsCncMachines.attach({ editable: cncEditable }) : null;
        $body.off("change.almdinaDefaultsMachine").on("change.almdinaDefaultsMachine", "[data-default-machine]", event => {
            const name = String((event.target && event.target.value) || "");
            const machines = (state.current && state.current.cnc_machines) || [];
            const machine = machines.find(item => item && item.name === name);
            const size = $body.find("[data-default-machine-size]");
            size.text(machine ? `${translate("Machine size")}: ${Number(machine.width_cm)} × ${Number(machine.length_cm)} cm` : "");
        });
        interactionsModule.bind({
            $body,
            lifecycle: store.lifecycle,
            callbacks: {
                onSelectTab: key => { state.activeTab = key === "operational_files" ? "operational_files" : "settings"; render(); },
                onEditSection: openSectionDialog,
                onCreateWhatsApp: () => whatsapp && whatsapp.create(),
                onReconnectWhatsApp: () => whatsapp && whatsapp.reconnect(),
                onManageToolPresets: () => cncPresets && cncPresets.manage(),
                onAddToolPreset: () => cncPresets && cncPresets.create(),
                onManageMachiningProfiles: () => {
                    if (window.frappe && typeof frappe.set_route === "function") frappe.set_route("List", "CNC Machining Profile");
                },
                onAddMachiningProfile: () => {
                    if (!cncEditable()) return;
                    if (window.frappe && typeof frappe.new_doc === "function") frappe.new_doc("CNC Machining Profile");
                    else if (window.frappe && typeof frappe.set_route === "function") frappe.set_route("Form", "CNC Machining Profile", "new");
                },
                onManageCncMachines: () => cncMachines && cncMachines.manage(),
                onAddCncMachine: () => cncMachines && cncMachines.create(),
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
                            if (activation.isActive()) return load().then(() => data);
                            return data;
                        }
                        store.apply(data || {});
                        render();
                        dialogs.showSaved();
                        return data;
                    });
                },
            },
        });
        const instance = Object.freeze({
            load,
            dispose() {
                if (whatsapp && typeof whatsapp.dispose === "function") whatsapp.dispose();
                if (backups && typeof backups.dispose === "function") backups.dispose();
                dialogs.dispose();
                store.dispose();
                if (wrapper.__almdinaProductionSettingsController === instance) wrapper.__almdinaProductionSettingsController = null;
            },
        });
        wrapper.__almdinaProductionSettingsController = instance;
        activation = pageLifecycleModule.bindActivationLifecycle(wrapper, {
            onActivate: load,
            onDeactivate: () => {
                if (whatsapp && typeof whatsapp.deactivate === "function") whatsapp.deactivate();
                if (backups && typeof backups.deactivate === "function") backups.deactivate();
                dialogs.deactivate();
                store.deactivate();
            },
        });
        if (!activation) {
            instance.dispose();
            throw new Error("Production Settings page lifecycle is unavailable");
        }
        const whatsappModule = window.AlmdinaFactoryProductionSettingsWhatsApp;
        if (whatsappModule && typeof whatsappModule.attach === "function") {
            whatsapp = whatsappModule.attach({
                api,
                renderer,
                dialogs,
                frontend,
                lifecycle: store.lifecycle,
                translate,
                isActive: () => Boolean(activation && activation.isActive()),
            });
        }
        const backupModule = window.AlmdinaFactoryProductionSettingsBackups;
        if (backupModule && typeof backupModule.attach === "function") {
            backups = backupModule.attach({
                api,
                renderer,
                dialogs,
                frontend,
                lifecycle: store.lifecycle,
                translate,
                $body,
                isActive: () => Boolean(activation && activation.isActive()),
            });
        }
        store.lifecycle.track(() => activation.dispose(), "production-settings-page-activation");
        if (activation.isActive()) load();
        return instance;

        function errorMessage(error, fallback) {
            return frontend.errorMessage(error, fallback);
        }

        function freezeOptions(message) {
            return { freeze: true, freezeMessage: message };
        }

        function activeGeneration() {
            return activation && activation.isActive() ? activation.generation() : null;
        }

        function isCurrentGeneration(generation) {
            return generation !== null
                && activation.isActive()
                && activation.generation() === generation;
        }

        function render() {
            const model = viewModel.page(state);
            renderer.render(model);
            if (model.activeTab !== "settings") return;
            // Full-page render always replaces the live session card with the
            // loading placeholder, so the OpenWA snapshot must be re-fetched.
            if (model.canManageWhatsAppSession && typeof whatsapp?.refresh === "function") {
                whatsapp.refresh();
            }
            if (model.showBackupPanel && typeof backups?.refresh === "function") {
                backups.refresh();
            }
        }

        function load() {
            if (!activation || !activation.isActive()) return Promise.resolve(null);
            const isInitialLoad = initialLoadPending;
            initialLoadPending = false;
            const token = store.requests.settings.begin();
            if (!isInitialLoad) renderer.renderLoading();
            return api.getSettings({ freeze: false }).then(data => {
                if (!activation.isActive() || !store.requests.settings.isCurrent(token)) return null;
                store.apply(data || {});
                render();
                return data;
            }).catch(error => {
                if (!activation.isActive() || !store.requests.settings.isCurrent(token)) return null;
                renderer.renderError(errorMessage(error, translate("Could not load factory settings.")));
                return null;
            });
        }

        function openSectionDialog(section) {
            if (!viewModel.sectionEditable(state.current, section)) return;
            const generation = activeGeneration();
            if (generation === null) return;
            dialogs.openSection({
                section,
                current: state.current,
                onSubmit: payload => api.updateSettings(
                    payload,
                    freezeOptions(translate("Saving settings..."))
                ).then(data => {
                    if (!isCurrentGeneration(generation)) {
                        if (activation.isActive()) return load().then(() => data);
                        return data;
                    }
                    store.apply(data || {});
                    render();
                    if (
                        section === "print_identity"
                        && window.AlmdinaFactoryPrintIdentity
                        && typeof window.AlmdinaFactoryPrintIdentity.clear === "function"
                    ) {
                        window.AlmdinaFactoryPrintIdentity.clear();
                    }
                    dialogs.showSaved();
                    return data;
                }),
            });
        }

        function openAudit() {
            const generation = activeGeneration();
            if (generation === null) return;
            const token = store.requests.audit.begin();
            const surface = dialogs.openAudit(renderer.auditLoadingHtml());
            return api.getAudit({ freeze: false }).then(rows => {
                if (!isCurrentGeneration(generation) || !store.requests.audit.isCurrent(token)) return;
                surface.setHtml(renderer.auditHtml(rows));
            }).catch(error => {
                if (!isCurrentGeneration(generation) || !store.requests.audit.isCurrent(token)) return;
                surface.setHtml(renderer.auditErrorHtml(
                    errorMessage(error, translate("Could not load the log."))
                ));
            });
        }
    }

    window.AlmdinaFactoryProductionSettingsController = Object.freeze({ mount });
})();
