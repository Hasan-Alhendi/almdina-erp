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

    function loadBundle(current) {
        const path = resolvedAssetPath();
        // load_asset executes the hashed bundle without freezing Desk. Warmup on
        // the order list must not raise the global loading overlay.
        if (current.assets && typeof current.assets.load_asset === "function") {
            const url = new URL(path, window.location && window.location.origin || undefined).toString();
            return current.assets.load_asset(path, url);
        }
        return current.require(BUNDLE);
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

    let pendingAnnounce = false;

    function load(options) {
        const announce = !options || options.announce !== false;
        if (isReady()) return Promise.resolve(true);
        if (pending) {
            pendingAnnounce = pendingAnnounce || announce;
            return pending;
        }

        const diagnostics = window.AlmdinaDcoFormAssetPreloader;
        if (diagnostics && typeof diagnostics._recordLoadAttempt === "function") diagnostics._recordLoadAttempt();
        if (window.performance?.mark) window.performance.mark("dco-form-bundle-load-start");

        const current = runtime();
        if (!current || (typeof current.require !== "function"
            && !(current.assets && typeof current.assets.load_asset === "function"))) {
            return Promise.reject(new Error("Frappe asset loader is unavailable"));
        }

        pendingAnnounce = announce;
        pending = Promise.resolve(loadBundle(current))
            .then(() => {
                if (isReady()) return true;
                // Frappe resolves script.onerror, then marks the URL executed.
                // A resolved require is not evidence the bundle ran.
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
                const shouldAnnounce = pendingAnnounce;
                pending = null;
                pendingAnnounce = false;
                if (shouldAnnounce) notifyFailure();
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
