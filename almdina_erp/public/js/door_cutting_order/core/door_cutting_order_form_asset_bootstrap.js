(() => {
    "use strict";

    if (window.AlmdinaDcoFormAssetBootstrap) return;

    const DOCTYPE = "Door Cutting Order";
    const BUNDLE = "door_cutting_order_form.bundle.js";
    let pending = null;

    function runtime() {
        return window.frappe || (typeof frappe !== "undefined" ? frappe : null);
    }

    function isReady() {
        return Boolean(
            window.AlmdinaDcoFormBundle
            && window.AlmdinaDcoFormBundle.ready === true
        );
    }

    function resolvedAssetPath() {
        const current = runtime();
        const assets = current && current.assets;
        if (assets && typeof assets.bundled_asset === "function") {
            return assets.bundled_asset(BUNDLE);
        }
        return BUNDLE;
    }

    function forgetFailedAsset() {
        const current = runtime();
        const assets = current && current.assets;
        const path = resolvedAssetPath();
        if (assets && Array.isArray(assets._executed)) {
            assets._executed = assets._executed.filter(item => item !== path);
        }

        if (!window.document || typeof window.document.querySelectorAll !== "function") return;
        let failedUrl = "";
        try {
            failedUrl = new URL(path, window.location && window.location.origin || undefined).href;
        } catch (_error) {
            return;
        }
        window.document.querySelectorAll("script[src]").forEach(script => {
            try {
                if (new URL(script.src, failedUrl).href === failedUrl) script.remove();
            } catch (_error) {
                // A malformed unrelated script URL does not own this asset retry.
            }
        });
    }

    function notifyFailure() {
        const current = runtime();
        if (!current || typeof current.msgprint !== "function") return;
        current.msgprint({
            title: __("Unable to load the order form"),
            indicator: "red",
            message: __("The order form resources could not be loaded. Check the connection and open the order again to retry."),
        });
    }

    function load() {
        if (isReady()) return Promise.resolve(true);
        if (pending) return pending;

        const diagnostics = window.AlmdinaDcoFormAssetPreloader;
        if (diagnostics && typeof diagnostics._recordLoadAttempt === "function") diagnostics._recordLoadAttempt();
        if (window.performance?.mark) window.performance.mark("dco-form-bundle-load-start");

        const current = runtime();
        if (!current || typeof current.require !== "function") {
            return Promise.reject(new Error("Frappe asset loader is unavailable"));
        }

        pending = Promise.resolve(current.require(BUNDLE))
            .then(() => {
                if (isReady()) return true;
                forgetFailedAsset();
                throw new Error("Door Cutting Order form bundle did not become ready");
            })
            .then(value => {
                if (window.performance?.mark) window.performance.mark("dco-form-bundle-load-end");
                const preloader = window.AlmdinaDcoFormAssetPreloader;
                if (preloader && typeof preloader._recordReady === "function") preloader._recordReady();
                return value;
            })
            .catch(error => {
                pending = null;
                notifyFailure();
                throw error;
            });
        return pending;
    }

    window.AlmdinaDcoFormAssetBootstrap = Object.freeze({
        bundle: BUNDLE,
        isReady,
        load,
    });

    frappe.ui.form.on(DOCTYPE, {
        before_load() {
            return load();
        },
        onload_post_render() {
            if (window.performance?.mark) window.performance.mark("dco-form-ready");
        },
    });
})();
