(() => {
    "use strict";
    const SW_URL = "/dco-service-worker.js";
    const SHELL_URL = "/dco-offline-shell.html";
    const ASSETS = [
        SHELL_URL,
        "/assets/almdina_erp/js/dco_offline_shell.js",
        "/assets/almdina_erp/js/dco_offline_route.js",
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
    async function waitForAssets(cache, assets) {
        for (let attempt = 0; attempt < 40; attempt += 1) {
            const cached = await Promise.all(assets.map((asset) => cache.match(asset).then(Boolean)));
            if (cached.every(Boolean)) return { cached, complete: true };
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
        const cached = await Promise.all(assets.map((asset) => cache.match(asset).then(Boolean)));
        return { cached, complete: cached.every(Boolean) };
    }
    async function prepare() {
        if (!navigator.serviceWorker || !window.isSecureContext) return { supported: false };
        try {
            const registration = await navigator.serviceWorker.register(SW_URL, { scope: "/" });
            await registration.update().catch(() => {});
            await navigator.serviceWorker.ready;
            const worker = registration.active || registration.waiting || registration.installing;
            if (worker) worker.postMessage({ type: "DCO_PRECACHE", assets: ASSETS });
            const cache = await caches.open("almdina-dco-shell-v2");
            const assetState = await waitForAssets(cache, ASSETS);
            const cached = assetState.cached;
            const cacheReady = assetState.complete;
            const controlled = Boolean(navigator.serviceWorker.controller);
            const activated = Boolean(registration.active && registration.active.state === "activated");
            const context = window.almdina?.dcoCache?.offlineContextStatus
                ? await window.almdina.dcoCache.offlineContextStatus()
                : { valid: false, reason: "official_cache_unavailable" };
            const ready = Boolean(activated && controlled && cacheReady && context.valid);
            if (ready && window.almdina?.dcoCache?.persistOfflineContext) {
                await window.almdina.dcoCache.persistOfflineContext({
                    service_worker_ready: true,
                    assets_ready: true,
                });
            }
            return { supported: true, controlled, activated, shell_cached: cached[0], assets_cached: cacheReady, context_valid: context.valid, ready, state: registration.active?.state || "installing" };
        } catch (error) {
            return { supported: true, failed: true, reason: String(error?.message || error) };
        }
    }
    window.AlmdinaDcoOffline = Object.freeze({ prepare, shellUrl: SHELL_URL, translate });
    const start = () => {
        if (window.AlmdinaDcoOfflineRoute?.isDcoPath(window.location.pathname)) {
            prepare();
            if (navigator.onLine === false && window.AlmdinaDcoOfflineRoute.isListPath(window.location.pathname)) window.location.replace(SHELL_URL);
        } else if (window.almdina?.dcoCache) prepare();
    };
    window.addEventListener("offline", () => {
        if (window.AlmdinaDcoOfflineRoute?.isListPath(window.location.pathname)) window.location.replace(SHELL_URL);
    });
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
    else start();
})();
