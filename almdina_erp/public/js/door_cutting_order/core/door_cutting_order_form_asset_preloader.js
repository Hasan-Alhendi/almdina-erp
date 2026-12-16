(() => {
    "use strict";

    if (window.AlmdinaDcoFormAssetPreloader) return;

    const DOCTYPE = "Door Cutting Order";
    const BUNDLE = "door_cutting_order_form.bundle.js";
    const FLAG = "almdina.dco.form_asset_preload.enabled";
    const LINK_ID = "almdina-dco-form-bundle-preload";
    const metrics = {
        transitionCount: 0,
        preloadCount: 0,
        loadAttemptCount: 0,
        readyCount: 0,
    };

    function enabled() {
        try {
            return window.localStorage?.getItem(FLAG) !== "0"
                && window.__ALMDINA_DCO_FORM_ASSET_PRELOAD__ !== false;
        } catch (_error) {
            return window.__ALMDINA_DCO_FORM_ASSET_PRELOAD__ !== false;
        }
    }

    function routeIsDcoForm() {
        const current = window.frappe || (typeof frappe !== "undefined" ? frappe : null);
        const route = current && typeof current.get_route === "function"
            ? current.get_route() || []
            : [];
        return String(route[0] || "") === "Form"
            && String(route[1] || "") === DOCTYPE
            && Boolean(String(route[2] || "").trim());
    }

    function mark(name, detail) {
        if (window.performance?.mark) {
            try { window.performance.mark(name, { detail }); } catch (_error) { window.performance.mark(name); }
        }
    }

    function path() {
        const current = window.frappe || (typeof frappe !== "undefined" ? frappe : null);
        const assets = current && current.assets;
        return assets && typeof assets.bundled_asset === "function"
            ? assets.bundled_asset(BUNDLE)
            : `/${BUNDLE}`;
    }

    function preload() {
        if (!enabled() || !routeIsDcoForm() || !window.document?.head) return false;
        const href = path();
        const existing = window.document.getElementById(LINK_ID);
        if (existing && existing.href === new URL(href, window.location.href).href) return true;

        if (existing) existing.remove();
        const link = window.document.createElement("link");
        link.id = LINK_ID;
        link.rel = "preload";
        link.as = "script";
        link.href = href;
        link.onload = () => { link.dataset.loaded = "1"; };
        link.onerror = () => link.remove();
        window.document.head.appendChild(link);
        metrics.preloadCount += 1;
        mark("dco-form-bundle-preload-start", { href });
        return true;
    }

    function onRouteChange() {
        if (!routeIsDcoForm()) return;
        metrics.transitionCount += 1;
        mark("dco-form-transition-start");
        preload();
    }

    function setEnabled(value, { persist = true } = {}) {
        window.__ALMDINA_DCO_FORM_ASSET_PRELOAD__ = Boolean(value);
        if (persist) {
            try { window.localStorage?.setItem(FLAG, value ? "1" : "0"); } catch (_error) { /* optional diagnostics toggle */ }
        }
        return Boolean(value);
    }

    function resourceEntries() {
        if (!window.performance?.getEntriesByType) return [];
        return window.performance.getEntriesByType("resource")
            .filter(entry => String(entry.name || "").includes("door_cutting_order_form.bundle"))
            .map(entry => ({
                name: entry.name,
                startTime: entry.startTime,
                duration: entry.duration,
                transferSize: entry.transferSize,
                encodedBodySize: entry.encodedBodySize,
                decodedBodySize: entry.decodedBodySize,
                initiatorType: entry.initiatorType,
            }));
    }

    function getdocEntries() {
        if (!window.performance?.getEntriesByType) return [];
        return window.performance.getEntriesByType("resource")
            .filter(entry => /getdoc|form\.load/i.test(String(entry.name || "")))
            .map(entry => ({
                name: entry.name,
                startTime: entry.startTime,
                duration: entry.duration,
                endTime: entry.startTime + entry.duration,
                transferSize: entry.transferSize,
                encodedBodySize: entry.encodedBodySize,
            }));
    }

    const current = window.frappe || (typeof frappe !== "undefined" ? frappe : null);
    if (current?.router && typeof current.router.on === "function" && !current.router.__almdinaDcoFormAssetPreloader) {
        current.router.__almdinaDcoFormAssetPreloader = true;
        current.router.on("change", onRouteChange);
    }
    onRouteChange();

    window.AlmdinaDcoFormAssetPreloader = Object.freeze({
        bundle: BUNDLE,
        enabled,
        preload,
        setEnabled,
        diagnostics() {
            return {
                ...metrics,
                enabled: enabled(),
                resources: resourceEntries(),
                getdocResources: getdocEntries(),
                marks: window.performance?.getEntriesByType
                    ? window.performance.getEntriesByType("mark")
                        .filter(entry => entry.name.startsWith("dco-form-"))
                        .map(entry => ({ name: entry.name, startTime: entry.startTime }))
                    : [],
            };
        },
        _recordLoadAttempt() { metrics.loadAttemptCount += 1; },
        _recordReady() { metrics.readyCount += 1; mark("dco-form-bundle-ready"); },
    });
})();
