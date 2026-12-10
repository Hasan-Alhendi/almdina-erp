(() => {
    "use strict";

    const PAGE_ROUTE = "cnc-order-settings";
    const STYLE = "/assets/almdina_erp/css/door_cutting_order_operational_files.css?v=25";
    const PAGE_STYLE = "/assets/almdina_erp/css/cnc_order_settings.css?v=1";
    const DEPENDENCIES = Object.freeze([
        "/assets/almdina_erp/js/almdina_locale.js",
        "/assets/almdina_erp/js/cnc/cnc_field_labels.js",
        "/assets/almdina_erp/js/cnc/cnc_tool_picker.js",
    ]);
    const ASSET = "/assets/almdina_erp/js/cnc/order_operational_settings_ux.js";

    function translate(message) {
        if (typeof __ === "function") return __(message);
        return String(message == null ? "" : message);
    }

    function escapeHtml(value) {
        return frappe.utils.escape_html(String(value == null ? "" : value));
    }

    function scaffold(wrapper) {
        wrapper.classList.add("dco-order-settings-page");
        if (wrapper.querySelector(".layout-main-section")) return;
        frappe.ui.make_app_page({
            parent: wrapper,
            title: translate("Order operational settings"),
            single_column: true,
        });
    }

    function mainSection(wrapper) {
        return wrapper.querySelector(".layout-main-section");
    }

    function renderStatus(main, message, role) {
        if (!main) return;
        main.innerHTML = `<p role="${role || "status"}">${escapeHtml(message)}</p>`;
    }

    function orderName() {
        const route = typeof frappe.get_route === "function" ? frappe.get_route() : [];
        return String(route[1] || "").trim();
    }

    function assertDependencies() {
        if (!window.AlmdinaLocale) throw new Error("AlmdinaLocale is unavailable");
        if (!window.AlmdinaCncLabels) throw new Error("AlmdinaCncLabels is unavailable");
        if (!window.AlmdinaCncToolPicker) throw new Error("AlmdinaCncToolPicker is unavailable");
    }

    function assertEditor() {
        const editor = window.AlmdinaOrderOperationalSettings;
        if (!editor || typeof editor.mount !== "function") {
            throw new Error("AlmdinaOrderOperationalSettings.mount is unavailable");
        }
        return editor;
    }

    function loadAssets() {
        const frontend = window.AlmdinaFrontend;
        const hasFrontendLoader = frontend
            && typeof frontend.requireAssets === "function"
            && typeof frontend.ensureStylesheet === "function";
        const loadScripts = hasFrontendLoader
            ? items => frontend.requireAssets(items)
            : items => Promise.resolve(frappe.require(items));
        const styles = hasFrontendLoader
            ? Promise.all([
                frontend.ensureStylesheet(STYLE, { id: "almdina-cnc-order-settings-shared-css" }),
                frontend.ensureStylesheet(PAGE_STYLE, { id: "almdina-cnc-order-settings-css" }),
            ])
            : Promise.resolve(frappe.require([
                STYLE.split("?")[0],
                PAGE_STYLE.split("?")[0],
            ]));

        // Frappe owns cache versioning for frappe.require(). Load raw JavaScript
        // paths in dependency order; query revisions are only safe on direct CSS links.
        const scripts = Promise.resolve(loadScripts(DEPENDENCIES))
            .then(assertDependencies)
            .then(() => loadScripts([ASSET]))
            .then(assertEditor);
        return Promise.all([styles, scripts]);
    }

    function bootstrap(wrapper) {
        if (wrapper.__almdinaCncOrderSettingsBoot) {
            return wrapper.__almdinaCncOrderSettingsBoot;
        }
        renderStatus(mainSection(wrapper), translate("Loading order operational settings..."), "status");
        const pending = loadAssets().catch(error => {
            wrapper.__almdinaCncOrderSettingsBoot = null;
            throw error;
        });
        wrapper.__almdinaCncOrderSettingsBoot = pending;
        return pending;
    }

    function disposeMount(wrapper) {
        const current = wrapper.__almdinaCncOrderSettingsMount;
        if (current && current.instance && typeof current.instance.dispose === "function") {
            current.instance.dispose();
        }
        wrapper.__almdinaCncOrderSettingsMount = null;
    }

    function mount(wrapper, name) {
        const current = wrapper.__almdinaCncOrderSettingsMount;
        if (current && current.orderName === name && current.instance) {
            if (typeof current.instance.activate === "function") current.instance.activate();
            return current.instance;
        }
        disposeMount(wrapper);
        const instance = assertEditor().mount(mainSection(wrapper), name);
        wrapper.__almdinaCncOrderSettingsMount = { orderName: name, instance };
        return instance;
    }

    function bindLifecycle(wrapper) {
        $(wrapper).off("hide.almdinaCncOrderSettings").on("hide.almdinaCncOrderSettings", () => {
            wrapper.__almdinaCncOrderSettingsActive = false;
            wrapper.__almdinaCncOrderSettingsGeneration =
                Number(wrapper.__almdinaCncOrderSettingsGeneration || 0) + 1;
            const current = wrapper.__almdinaCncOrderSettingsMount;
            if (current && current.instance && typeof current.instance.deactivate === "function") {
                current.instance.deactivate();
            }
        });
    }

    frappe.pages[PAGE_ROUTE].on_page_load = function onPageLoad(wrapper) {
        scaffold(wrapper);
        bindLifecycle(wrapper);
    };

    frappe.pages[PAGE_ROUTE].on_page_show = function onPageShow(wrapper) {
        scaffold(wrapper);
        bindLifecycle(wrapper);
        const main = mainSection(wrapper);
        if (!main) return Promise.resolve(null);
        wrapper.__almdinaCncOrderSettingsActive = true;
        const generation = Number(wrapper.__almdinaCncOrderSettingsGeneration || 0) + 1;
        wrapper.__almdinaCncOrderSettingsGeneration = generation;
        const name = orderName();
        if (!name) {
            disposeMount(wrapper);
            renderStatus(main, translate("The order settings link is incomplete."), "alert");
            return Promise.resolve(null);
        }

        return bootstrap(wrapper)
            .then(() => {
                if (!wrapper.__almdinaCncOrderSettingsActive) return null;
                if (wrapper.__almdinaCncOrderSettingsGeneration !== generation) return null;
                if (orderName() !== name) return null;
                return mount(wrapper, name);
            })
            .catch(error => {
                if (!wrapper.__almdinaCncOrderSettingsActive) return null;
                if (wrapper.__almdinaCncOrderSettingsGeneration !== generation) return null;
                console.error("CNC order settings interface bootstrap failed", error);
                renderStatus(
                    main,
                    translate("Order settings interface could not be loaded. Reload the page and try again."),
                    "alert"
                );
                return null;
            });
    };
})();
