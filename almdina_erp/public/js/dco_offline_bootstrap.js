(() => {
    "use strict";
    const SW_URL = "/dco-service-worker.js";
    const CACHE_NAME = "almdina-dco-runtime-v3";
    const DESK_DOCUMENT = "/__almdina_dco_desk_document__";
    const LOGICAL_BUNDLES = Object.freeze([
        "libs.bundle.js",
        "billing.bundle.js",
        "desk.bundle.js",
        "list.bundle.js",
        "form.bundle.js",
        "controls.bundle.js",
        "report.bundle.js",
        "telemetry.bundle.js",
        "desk.bundle.css",
        "report.bundle.css",
        "almdina_global.bundle.js",
        "almdina_global.bundle.css",
        "door_cutting_order_form.bundle.js",
        "door_cutting_order_plan_display.bundle.js",
        "door_cutting_order_cost_display.bundle.js",
    ]);
    const RAW_ASSETS = Object.freeze([
        "/assets/almdina_erp/js/dco_offline_route.js",
        "/assets/almdina_erp/js/dco_offline_bootstrap.js",
        "/assets/almdina_erp/js/door_cutting_order/core/door_cutting_order_document_context.js",
        "/assets/almdina_erp/js/door_cutting_order/core/door_cutting_order_form_presentation_owner.js",
        "/assets/almdina_erp/js/door_cutting_order/core/door_cutting_order_form_asset_bootstrap.js",
        "/assets/almdina_erp/js/door_cutting_order/list_view/door_cutting_order_list.js",
        "/assets/almdina_erp/css/door_cutting_order_mobile_list.css",
        "/assets/frappe/icons/lucide/icons.svg",
        "/assets/frappe/icons/timeless/icons.svg",
        "/assets/frappe/icons/espresso/icons.svg",
        "/assets/frappe/icons/desktop_icons/alphabets.svg",
        "/assets/frappe/icons/module-icons.svg",
    ]);
    const META_DOCTYPES = Object.freeze([
        "Door Cutting Order",
        "Door Cutting Order Detail",
        "List View Settings",
    ]);

    function translate(message) {
        if (window.AlmdinaLocale?.translate) return window.AlmdinaLocale.translate(message);
        return typeof __ === "function" ? __(message) : message;
    }

    function resolvedBundle(name) {
        const assetsJson = window.frappe?.boot?.assets_json || {};
        const rtl = Boolean(window.frappe?.boot?.lang && ["ar", "he", "fa", "ps"].includes(window.frappe.boot.lang));
        if (name.endsWith(".css") && rtl) {
            return assetsJson[`rtl_${name}`] || assetsJson[name] || "";
        }
        if (window.frappe?.assets?.bundled_asset) {
            try { return window.frappe.assets.bundled_asset(name) || assetsJson[name] || ""; }
            catch (_) { return assetsJson[name] || ""; }
        }
        return assetsJson[name] || "";
    }

    function collectRuntimeAssets() {
        const urls = new Set(RAW_ASSETS);
        LOGICAL_BUNDLES.forEach((name) => {
            const resolved = resolvedBundle(name);
            if (resolved) urls.add(resolved);
        });
        document.querySelectorAll("script[src], link[href]").forEach((node) => {
            const value = node.getAttribute("src") || node.getAttribute("href") || "";
            if (value.includes("/assets/")) urls.add(value);
        });
        if (window.performance?.getEntriesByType) {
            window.performance.getEntriesByType("resource").forEach((entry) => {
                if (String(entry.name || "").includes("/assets/")) urls.add(entry.name);
            });
        }
        return [...urls];
    }

    function metaUrl(doctype) {
        const params = new URLSearchParams({ doctype, with_parent: "1" });
        return `/api/method/frappe.desk.form.load.getdoctype?${params.toString()}`;
    }

    async function waitForAssets(cache, assets) {
        for (let attempt = 0; attempt < 40; attempt += 1) {
            const cached = await Promise.all(assets.map((asset) => cache.match(asset, { ignoreSearch: true }).then(Boolean)));
            if (cached.every(Boolean)) return { cached, complete: true };
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
        const cached = await Promise.all(assets.map((asset) => cache.match(asset, { ignoreSearch: true }).then(Boolean)));
        return { cached, complete: cached.every(Boolean) };
    }

    async function cacheDeskDocument() {
        if (!window.AlmdinaDcoOfflineRoute?.isDcoPath(window.location.pathname)) return false;
        try {
            const response = await fetch(window.location.href, { credentials: "same-origin", cache: "no-store" });
            return Boolean(response && response.ok);
        } catch (_) {
            return false;
        }
    }

    async function prepare() {
        if (!navigator.serviceWorker || !window.isSecureContext) return { supported: false };
        try {
            const registration = await navigator.serviceWorker.register(SW_URL, { scope: "/" });
            await registration.update().catch(() => {});
            await navigator.serviceWorker.ready;
            if (registration.waiting) registration.waiting.postMessage({ type: "SKIP_WAITING" });
            const worker = registration.active || registration.waiting || registration.installing;
            const assets = collectRuntimeAssets();
            if (worker) worker.postMessage({ type: "DCO_PRECACHE", assets });
            await cacheDeskDocument();
            await Promise.allSettled(META_DOCTYPES.map((doctype) => fetch(metaUrl(doctype), {
                credentials: "same-origin",
                headers: { Accept: "application/json" },
            })));
            await fetch("/api/method/frappe.desk.listview.get_list_settings", {
                method: "POST",
                credentials: "same-origin",
                headers: {
                    Accept: "application/json",
                    "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
                    "X-Frappe-CSRF-Token": window.frappe?.csrf_token || "",
                },
                body: "doctype=Door%20Cutting%20Order",
            }).catch(() => {});
            const cache = await caches.open(CACHE_NAME);
            const required = [
                ...LOGICAL_BUNDLES.map(resolvedBundle).filter(Boolean),
                "/assets/almdina_erp/js/dco_offline_route.js",
            ];
            const assetState = await waitForAssets(cache, required.length ? required : assets.slice(0, 8));
            const deskCached = Boolean(await cache.match(DESK_DOCUMENT));
            const cacheReady = assetState.complete && deskCached;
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
            return {
                supported: true,
                controlled,
                activated,
                desk_cached: deskCached,
                assets_cached: assetState.complete,
                context_valid: context.valid,
                ready,
                state: registration.active?.state || "installing",
            };
        } catch (error) {
            return { supported: true, failed: true, reason: String(error?.message || error) };
        }
    }

    window.AlmdinaDcoOffline = Object.freeze({ prepare, translate, cacheName: CACHE_NAME });
    const start = () => {
        const run = () => { prepare(); };
        if (window.frappe?.boot) {
            run();
            return;
        }
        if (window.jQuery) {
            window.jQuery(document).on("app_ready.almdinaDcoOffline", run);
            return;
        }
        run();
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
    else start();
})();
