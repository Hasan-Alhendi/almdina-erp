(() => {
    "use strict";
    const DCO_PATH = /^\/app\/(?:door-cutting-order|Form\/Door%20Cutting%20Order|Form\/Door%20Cutting%20Order\/)/i;
    const SW_URL = "/dco-service-worker.js";
    const SHELL_URL = "/dco-offline-shell.html";
    const ASSETS = [
        SHELL_URL,
        "/assets/almdina_erp/js/dco_offline_shell.js",
        "/assets/almdina_erp/css/dco_offline_shell.css",
        "/assets/almdina_erp/js/almdina_global.bundle.js",
        "/assets/almdina_erp/css/almdina_global.bundle.css",
        "/assets/almdina_erp/js/door_cutting_order_plan_display.bundle.js",
        "/assets/almdina_erp/js/door_cutting_order_cost_display.bundle.js",
    ];
    function translate(message) {
        if (window.AlmdinaLocale?.translate) return window.AlmdinaLocale.translate(message);
        return typeof __ === "function" ? __(message) : message;
    }
    async function prepare() {
        if (!navigator.serviceWorker || !window.isSecureContext) return { supported: false };
        try {
            const registration = await navigator.serviceWorker.register(SW_URL, { scope: "/" });
            await navigator.serviceWorker.ready;
            const worker = registration.active || registration.waiting || registration.installing;
            if (worker) worker.postMessage({ type: "DCO_PRECACHE", assets: ASSETS });
            if (window.almdina?.dcoCache?.persistOfflineContext) {
                await window.almdina.dcoCache.persistOfflineContext({
                    service_worker_ready: Boolean(registration.active),
                    assets_ready: Boolean(registration.active),
                });
            }
            return { supported: true, controlled: Boolean(navigator.serviceWorker.controller), state: registration.active?.state || "installing" };
        } catch (error) {
            return { supported: true, failed: true, reason: String(error?.message || error) };
        }
    }
    window.AlmdinaDcoOffline = Object.freeze({ prepare, shellUrl: SHELL_URL, translate });
    const start = () => {
        if (DCO_PATH.test(window.location.pathname)) {
            prepare();
            if (navigator.onLine === false && window.location.pathname.toLowerCase().endsWith("door-cutting-order")) window.location.replace(SHELL_URL);
        } else if (window.almdina?.dcoCache) prepare();
    };
    window.addEventListener("offline", () => {
        if (DCO_PATH.test(window.location.pathname) && window.location.pathname.toLowerCase().endsWith("door-cutting-order")) window.location.replace(SHELL_URL);
    });
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
    else start();
})();
