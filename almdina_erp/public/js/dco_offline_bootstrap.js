(() => {
    "use strict";
    const SW_URL = "/dco-service-worker.js";
    const CACHE_NAME = "almdina-dco-runtime-v4";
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

    function currentScope() {
        const site = String(
            window.frappe?.boot?.sitename
            || window.frappe?.boot?.site
            || window.frappe?.boot?.site_name
            || "",
        ).trim();
        const bootUser = window.frappe?.boot?.user;
        const user = String(
            window.frappe?.session?.user
            || (bootUser && bootUser.name)
            || bootUser
            || "",
        ).trim();
        return { site, user };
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

    async function waitForMatch(cache, key) {
        for (let attempt = 0; attempt < 40; attempt += 1) {
            if (await cache.match(key)) return true;
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
        return Boolean(await cache.match(key));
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

    function postWorkerMessage(worker, message) {
        return new Promise((resolve) => {
            if (!worker) {
                resolve({ cached: false });
                return;
            }
            const channel = new MessageChannel();
            const timer = window.setTimeout(() => resolve({ cached: false, reason: "timeout" }), 8000);
            channel.port1.onmessage = (event) => {
                window.clearTimeout(timer);
                resolve(event.data || { cached: false });
            };
            worker.postMessage(message, [channel.port2]);
        });
    }

    function sanitizeDeskHtml(html) {
        return String(html || "").replace(
            /frappe\.csrf_token\s*=\s*(["']).*?\1/,
            'frappe.csrf_token = ""',
        );
    }

    async function persistDeskDocument(scope) {
        if (!window.AlmdinaDcoOfflineRoute?.isDcoPath(window.location.pathname)) return false;
        if (!scope.site || !scope.user || scope.user === "Guest") return false;
        const response = await fetch(window.location.href, { credentials: "same-origin", cache: "no-store" });
        if (!response || !response.ok) return false;
        const html = await response.text();
        if (!html.includes("frappe.boot") || !html.includes(scope.site) || !html.includes(scope.user)) return false;
        const cache = await caches.open(CACHE_NAME);
        await cache.put(
            window.AlmdinaDcoOfflineRoute.deskDocumentKey(scope.site, scope.user),
            new Response(sanitizeDeskHtml(html), {
                status: 200,
                headers: {
                    "Content-Type": "text/html; charset=utf-8",
                    "Cache-Control": "no-store",
                    "X-Almdina-Dco-Desk-Document": "1",
                    "X-Almdina-Dco-Site": scope.site,
                    "X-Almdina-Dco-User": scope.user,
                },
            }),
        );
        return Boolean(await cache.match(window.AlmdinaDcoOfflineRoute.deskDocumentKey(scope.site, scope.user)));
    }

    async function persistJson(key, response) {
        if (!key || !response || !response.ok) return false;
        const cache = await caches.open(CACHE_NAME);
        await cache.put(key, response.clone());
        return Boolean(await cache.match(key));
    }

    async function cacheDeskDocument(worker, scope) {
        if (!window.AlmdinaDcoOfflineRoute?.isDcoPath(window.location.pathname)) return false;
        if (!scope.site || !scope.user || scope.user === "Guest") return false;
        const stored = await persistDeskDocument(scope).catch(() => false);
        const result = await postWorkerMessage(worker, {
            type: "DCO_CACHE_DESK",
            url: window.location.href,
            site: scope.site,
            user: scope.user,
        });
        return stored || result?.cached === true;
    }

    async function waitForActiveWorker(registration) {
        for (let attempt = 0; attempt < 50; attempt += 1) {
            if (registration.waiting) registration.waiting.postMessage({ type: "SKIP_WAITING" });
            const busy = Boolean(registration.installing || registration.waiting);
            const worker = navigator.serviceWorker.controller || registration.active;
            if (!busy && worker && worker.state === "activated") return worker;
            await new Promise((resolve) => window.setTimeout(resolve, 100));
        }
        return navigator.serviceWorker.controller || registration.active || null;
    }

    async function prepare() {
        if (!navigator.serviceWorker || !window.isSecureContext) return { supported: false };
        try {
            const registration = await navigator.serviceWorker.register(SW_URL, { scope: "/" });
            await registration.update().catch(() => {});
            await navigator.serviceWorker.ready;
            const worker = await waitForActiveWorker(registration);
            const scope = currentScope();
            const assets = collectRuntimeAssets();
            if (worker) worker.postMessage({ type: "DCO_PRECACHE", assets, site: scope.site, user: scope.user });
            const deskStored = await cacheDeskDocument(worker, scope);
            const routeApi = window.AlmdinaDcoOfflineRoute;
            await Promise.allSettled(META_DOCTYPES.map(async (doctype) => {
                const response = await fetch(metaUrl(doctype), {
                    credentials: "same-origin",
                    headers: { Accept: "application/json" },
                });
                if (routeApi?.doctypeMetaKey) {
                    await persistJson(routeApi.doctypeMetaKey(scope.site, scope.user, doctype), response);
                }
            }));
            try {
                const settingsResponse = await fetch("/api/method/frappe.desk.listview.get_list_settings", {
                    method: "POST",
                    credentials: "same-origin",
                    headers: {
                        Accept: "application/json",
                        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
                        "X-Frappe-CSRF-Token": window.frappe?.csrf_token || "",
                    },
                    body: "doctype=Door%20Cutting%20Order",
                });
                if (routeApi?.listSettingsKey) {
                    await persistJson(routeApi.listSettingsKey(scope.site, scope.user), settingsResponse);
                }
            } catch (_) { /* offline prepare keeps the previously stored settings */ }
            const cache = await caches.open(CACHE_NAME);
            const required = [
                ...LOGICAL_BUNDLES.map(resolvedBundle).filter(Boolean),
                "/assets/almdina_erp/js/dco_offline_route.js",
            ];
            const assetState = await waitForAssets(cache, required.length ? required : assets.slice(0, 8));
            const deskKey = routeApi?.deskDocumentKey?.(scope.site, scope.user);
            const listKey = routeApi?.listSettingsKey?.(scope.site, scope.user);
            const deskCached = Boolean(deskKey && await waitForMatch(cache, deskKey));
            const metadataCached = Boolean(routeApi?.doctypeMetaKey) && (
                await Promise.all(META_DOCTYPES.map((doctype) => waitForMatch(
                    cache,
                    routeApi.doctypeMetaKey(scope.site, scope.user, doctype),
                )))
            ).every(Boolean);
            const listSettingsCached = Boolean(listKey && await waitForMatch(cache, listKey));
            const cacheReady = assetState.complete && deskCached && metadataCached && listSettingsCached;
            const controlled = Boolean(navigator.serviceWorker.controller);
            const activated = Boolean(registration.active && registration.active.state === "activated");
            const context = window.almdina?.dcoCache?.offlineContextStatus
                ? await window.almdina.dcoCache.offlineContextStatus()
                : { valid: false, reason: "official_cache_unavailable" };
            const ready = Boolean(activated && controlled && cacheReady && context.valid && deskStored);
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
                desk_stored: deskStored,
                metadata_cached: metadataCached,
                list_settings_cached: listSettingsCached,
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
