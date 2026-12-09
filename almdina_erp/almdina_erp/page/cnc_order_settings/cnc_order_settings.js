(() => {
    "use strict";

    const PAGE_ROUTE = "cnc-order-settings";
    const STYLE = "/assets/almdina_erp/css/door_cutting_order_operational_files.css?v=25";
    const PAGE_STYLE = "/assets/almdina_erp/css/cnc_order_settings.css?v=1";
    const ASSET = "/assets/almdina_erp/js/cnc/order_operational_settings_ux.js?v=2";

    function translate(message) {
        if (typeof __ === "function") return __(message);
        return String(message == null ? "" : message);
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

    function orderName() {
        const route = typeof frappe.get_route === "function" ? frappe.get_route() : [];
        return String(route[1] || "").trim();
    }

    frappe.pages[PAGE_ROUTE].on_page_load = function onPageLoad(wrapper) {
        scaffold(wrapper);
    };

    frappe.pages[PAGE_ROUTE].on_page_show = function onPageShow(wrapper) {
        scaffold(wrapper);
        const main = wrapper.querySelector(".layout-main-section");
        if (!main) return;
        const name = orderName();
        if (!name) {
            main.innerHTML = `<p role="alert">${frappe.utils.escape_html(translate("The order settings link is incomplete."))}</p>`;
            return;
        }
        const ready = window.AlmdinaFrontend && typeof window.AlmdinaFrontend.requireAssets === "function"
            ? Promise.all([
                window.AlmdinaFrontend.ensureStylesheet(STYLE, { id: "almdina-cnc-order-settings-shared-css" }),
                window.AlmdinaFrontend.ensureStylesheet(PAGE_STYLE, { id: "almdina-cnc-order-settings-css" }),
                window.AlmdinaFrontend.requireAssets([ASSET]),
            ])
            : Promise.resolve(frappe.require([STYLE.split("?")[0], PAGE_STYLE.split("?")[0], ASSET]));
        ready.then(() => {
            const ux = window.AlmdinaOrderOperationalSettings;
            if (!ux || typeof ux.mount !== "function") throw new Error("Order operational settings are unavailable");
            ux.mount(main, name);
        }).catch(() => {
            main.innerHTML = `<p role="alert">${frappe.utils.escape_html(translate("Order operational settings could not be loaded."))}</p>`;
        });
    };
})();
