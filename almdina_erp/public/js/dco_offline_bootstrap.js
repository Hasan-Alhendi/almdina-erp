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

    function deskDocumentUrl() {
        if (window.AlmdinaDcoOfflineRoute?.isDcoPath(window.location.pathname)) {
            return window.location.href;
        }
        return `${window.location.origin}/desk/almdina-erp/door-cutting-order/view/list`;
    }

    async function persistDeskDocument(scope) {
        if (!scope.site || !scope.user || scope.user === "Guest") return false;
        const response = await fetch(deskDocumentUrl(), { credentials: "same-origin", cache: "no-store" });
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
        if (!scope.site || !scope.user || scope.user === "Guest") return false;
        const stored = await persistDeskDocument(scope).catch(() => false);
        const result = await postWorkerMessage(worker, {
            type: "DCO_CACHE_DESK",
            url: deskDocumentUrl(),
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

    const RETRY_DELAYS_MS = Object.freeze([400, 800, 1600, 3200, 6400, 8000]);
    const MAX_AUTO_ATTEMPTS = 16;
    let prepareInFlight = null;
    let retryTimer = null;
    let autoAttempts = 0;
    let lastTrigger = null;
    let lastResult = null;
    let lastReasons = [];
    let lifecycleBound = false;
    let routeBound = false;
    let deskStartBound = false;

    function sleep(ms) {
        return new Promise((resolve) => window.setTimeout(resolve, ms));
    }

    function deskSessionReady() {
        const scope = currentScope();
        return Boolean(window.frappe?.boot && scope.site && scope.user && scope.user !== "Guest");
    }

    function currentPath() {
        if (window.frappe?.get_route) {
            try {
                const route = window.frappe.get_route() || [];
                if (route[0] === "List" && route[1] === "Door Cutting Order") return true;
                if (route[0] === "Form" && route[1] === "Door Cutting Order") return true;
            } catch (_) { /* fall through to the URL matcher */ }
        }
        return Boolean(window.AlmdinaDcoOfflineRoute?.isDcoPath(window.location.pathname));
    }

    function failureReasons(result) {
        if (!result) return ["prepare_not_run"];
        if (result.supported === false) return ["service_worker_unsupported"];
        const reasons = [];
        if (result.failed) reasons.push(result.reason || "prepare_threw");
        if (result.waiting_for) reasons.push(result.waiting_for);
        if (result.activated === false) reasons.push("service_worker_not_activated");
        if (result.controlled === false) reasons.push("service_worker_not_controlling");
        if (result.desk_cached === false && result.desk_stored === false) reasons.push("desk_document_not_stored");
        if (result.metadata_cached === false) reasons.push("doctype_metadata_not_cached");
        if (result.list_settings_cached === false) reasons.push("list_settings_not_cached");
        if (result.assets_cached === false) reasons.push("runtime_assets_not_cached");
        if (result.context_valid === false) reasons.push(result.context_reason || "offline_context_invalid");
        if (!result.ready && !reasons.length) reasons.push("prepare_incomplete");
        return [...new Set(reasons)];
    }

    async function officialCacheState() {
        const cacheApi = window.almdina?.dcoCache;
        if (!cacheApi?.status || !cacheApi?.offlineContextStatus) {
            return { enabled: false, context: { valid: false, reason: "official_cache_unavailable" } };
        }
        const status = await cacheApi.status();
        const context = await cacheApi.offlineContextStatus();
        return { enabled: status?.enabled === true, context };
    }

    async function inspectDurableReady() {
        if (!navigator.serviceWorker || !window.isSecureContext) {
            return { ready: false, reasons: ["service_worker_unsupported"] };
        }
        const scope = currentScope();
        const routeApi = window.AlmdinaDcoOfflineRoute;
        if (!scope.site || !scope.user || scope.user === "Guest" || !routeApi?.deskDocumentKey) {
            return { ready: false, reasons: ["desk_session_unavailable"] };
        }
        const cacheState = await officialCacheState();
        const cache = await caches.open(CACHE_NAME);
        const required = [
            ...LOGICAL_BUNDLES.map(resolvedBundle).filter(Boolean),
            "/assets/almdina_erp/js/dco_offline_route.js",
        ];
        const assetsCached = required.length
            ? (await Promise.all(required.map((asset) => cache.match(asset, { ignoreSearch: true }).then(Boolean)))).every(Boolean)
            : false;
        const deskCached = Boolean(await cache.match(routeApi.deskDocumentKey(scope.site, scope.user)));
        const metadataCached = (
            await Promise.all(META_DOCTYPES.map((doctype) => cache.match(routeApi.doctypeMetaKey(scope.site, scope.user, doctype)).then(Boolean)))
        ).every(Boolean);
        const listSettingsCached = Boolean(await cache.match(routeApi.listSettingsKey(scope.site, scope.user)));
        const registration = await navigator.serviceWorker.getRegistration("/");
        const activated = Boolean(registration?.active && registration.active.state === "activated");
        const controlled = Boolean(navigator.serviceWorker.controller);
        const ready = Boolean(
            cacheState.enabled
            && cacheState.context?.valid
            && activated
            && controlled
            && assetsCached
            && deskCached
            && metadataCached
            && listSettingsCached,
        );
        const result = {
            supported: true,
            controlled,
            activated,
            desk_cached: deskCached,
            desk_stored: deskCached,
            metadata_cached: metadataCached,
            list_settings_cached: listSettingsCached,
            assets_cached: assetsCached,
            context_valid: cacheState.context?.valid === true,
            context_reason: cacheState.context?.reason || (cacheState.enabled ? null : "official_cache_disabled"),
            ready,
            durable: true,
        };
        return { ready, reasons: failureReasons(result), result };
    }

    async function runPrepare() {
        if (!navigator.serviceWorker || !window.isSecureContext) {
            return { supported: false, ready: false, waiting_for: "service_worker_unsupported" };
        }
        if (!deskSessionReady()) {
            return { supported: true, ready: false, waiting_for: "desk_session_unavailable" };
        }
        const cacheState = await officialCacheState();
        if (!cacheState.enabled) {
            return { supported: true, ready: false, waiting_for: "official_cache_not_ready", context_valid: false, context_reason: "official_cache_disabled" };
        }
        if (!cacheState.context?.valid) {
            return {
                supported: true,
                ready: false,
                waiting_for: "offline_context_not_ready",
                context_valid: false,
                context_reason: cacheState.context?.reason || "offline_context_missing_or_expired",
            };
        }
        try {
            const registration = await navigator.serviceWorker.register(SW_URL, { scope: "/" });
            await registration.update().catch(() => {});
            await navigator.serviceWorker.ready;
            const worker = await waitForActiveWorker(registration);
            const scope = currentScope();
            const assets = collectRuntimeAssets();
            if (worker) worker.postMessage({ type: "DCO_PRECACHE", assets, site: scope.site, user: scope.user });
            const online = navigator.onLine !== false;
            let deskStored = false;
            if (online) {
                deskStored = await cacheDeskDocument(worker, scope);
            }
            const routeApi = window.AlmdinaDcoOfflineRoute;
            if (online) {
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
            }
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
            const ready = Boolean(activated && controlled && cacheReady && context.valid && (deskStored || deskCached));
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
                desk_stored: deskStored || deskCached,
                metadata_cached: metadataCached,
                list_settings_cached: listSettingsCached,
                assets_cached: assetState.complete,
                context_valid: context.valid,
                context_reason: context.reason || null,
                ready,
                state: registration.active?.state || "installing",
            };
        } catch (error) {
            return { supported: true, failed: true, ready: false, reason: String(error?.message || error) };
        }
    }

    function prepare() {
        if (prepareInFlight) return prepareInFlight;
        prepareInFlight = runPrepare().then((result) => {
            lastResult = result;
            lastReasons = failureReasons(result);
            return result;
        }).finally(() => { prepareInFlight = null; });
        return prepareInFlight;
    }

    function clearRetry() {
        if (retryTimer) {
            window.clearTimeout(retryTimer);
            retryTimer = null;
        }
    }

    function scheduleRetry(trigger) {
        if (retryTimer || autoAttempts >= MAX_AUTO_ATTEMPTS) return;
        const delay = RETRY_DELAYS_MS[Math.min(autoAttempts, RETRY_DELAYS_MS.length - 1)];
        retryTimer = window.setTimeout(() => {
            retryTimer = null;
            ensurePrepared(trigger || "retry");
        }, delay);
    }

    async function ensurePrepared(trigger = "manual") {
        lastTrigger = trigger;
        if (!deskSessionReady()) {
            lastReasons = ["desk_session_unavailable"];
            scheduleRetry(trigger);
            return { ready: false, waiting_for: "desk_session_unavailable", reasons: lastReasons };
        }
        const durable = await inspectDurableReady();
        if (durable.ready) {
            autoAttempts = 0;
            clearRetry();
            lastResult = durable.result;
            lastReasons = [];
            if (window.almdina?.dcoCache?.persistOfflineContext) {
                await window.almdina.dcoCache.persistOfflineContext({
                    service_worker_ready: true,
                    assets_ready: true,
                });
            }
            return durable.result;
        }
        autoAttempts += 1;
        const result = await prepare();
        lastReasons = failureReasons(result);
        if (result?.ready) {
            autoAttempts = 0;
            clearRetry();
            return result;
        }
        scheduleRetry(trigger);
        return { ...result, reasons: lastReasons, attempts: autoAttempts, trigger };
    }

    function diagnostics() {
        return {
            ready: Boolean(lastResult?.ready),
            in_flight: Boolean(prepareInFlight),
            attempts: autoAttempts,
            last_trigger: lastTrigger,
            last_reasons: lastReasons.slice(),
            last_result: lastResult,
            online: navigator.onLine !== false,
            desk_session_ready: deskSessionReady(),
            on_dco_surface: currentPath(),
            cache_name: CACHE_NAME,
        };
    }

    function bindRoutePrepare() {
        if (routeBound) return;
        routeBound = true;
        const onRoute = () => {
            if (!currentPath()) return;
            if (lastResult?.ready) return;
            ensurePrepared("dco_route");
        };
        if (window.frappe?.router && typeof window.frappe.router.on === "function") {
            window.frappe.router.on("change", onRoute);
        }
        window.addEventListener("online", () => {
            autoAttempts = 0;
            ensurePrepared("online");
        });
    }

    function startWhenDeskReady() {
        if (deskStartBound) return;
        deskStartBound = true;
        bindRoutePrepare();
        ensurePrepared("app_ready");
    }

    window.AlmdinaDcoOffline = Object.freeze({
        prepare,
        ensurePrepared,
        diagnostics,
        translate,
        cacheName: CACHE_NAME,
    });

    if (navigator.serviceWorker && !window.__almdinaDcoDeskAccessDenied) {
        window.__almdinaDcoDeskAccessDenied = true;
        navigator.serviceWorker.addEventListener("message", (event) => {
            if (event.data && event.data.type === "DCO_DESK_ACCESS_DENIED") {
                window.location.reload();
            }
        });
    }

    const start = () => {
        if (lifecycleBound) return;
        lifecycleBound = true;
        if (window.jQuery) {
            window.jQuery(document).on("app_ready.almdinaDcoOffline", startWhenDeskReady);
            // Late script evaluation after Desk already finished startup.
            if (window.frappe?.app && deskSessionReady()) startWhenDeskReady();
            return;
        }
        if (deskSessionReady()) startWhenDeskReady();
        else scheduleRetry("boot");
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
    else start();
})();
