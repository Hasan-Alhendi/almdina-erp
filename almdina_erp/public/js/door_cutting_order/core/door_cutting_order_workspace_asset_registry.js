(() => {
    "use strict";

    if (window.AlmdinaDcoWorkspaceAssetRegistry) return;

    const ASSET_ROOT = "/assets/almdina_erp/js/door_cutting_order";
    const pending = new Map();
    const states = new Map();

    const FEATURES = Object.freeze({
        plan: Object.freeze({
            activationField: "results_tab",
            // One content-hashed build. Execution order is the bundle import
            // order, with Preview Save last. Requiring this name executes the
            // modules; a preload or an HTTP cache entry does not.
            bundle: "door_cutting_order_plan_display.bundle.js",
            assets: Object.freeze([
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_plan_preview_session.js`,
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_plan_preview_search_job.js`,
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_piece_geometry.js`,
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_edge_display.js`,
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_plan_piece_coloring.js`,
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_cutting_plan_print_options.js`,
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_cutting_plan_renderer.js`,
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_plan_source_presentation.js`,
                `${ASSET_ROOT}/cutting_plan/secure_dxf_upload.js`,
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_plan_ux.js`,
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_text_board_plan_ux.js`,
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_plan_controls_ux.js`,
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_plan_content_styles.js`,
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_plan_board_presenter.js`,
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_plan_content_ux.js`,
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_plan_context_actions_ux.js`,
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_plan_tabs_ux.js`,
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_plan_workspace_presenter_adapter.js`,
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_plan_surface_bootstrap.js`,
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_drawing_plan_ux.js`,
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_drawing_approval_ux.js`,
                `${ASSET_ROOT}/cutting_plan/secure_dxf_export.js`,
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_plan_edit_session_ux.js`,
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_plan_preview_presenter.js`,
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_plan_preview_edit_ux.js`,
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_plan_settings_summary_ux.js`,
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_plan_settings_dialog_ux.js`,
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_plan_field_access_adapter.js`,
            ]),
            readyGlobals: Object.freeze([
                "AlmdinaCuttingPlanPieceGeometry",
                "AlmdinaCuttingPlanPrintOptions",
                "AlmdinaPlanSourcePresentation",
                "AlmdinaPlanWorkspacePresenterAdapter",
                "AlmdinaCuttingPlanSurfaceBootstrap",
                "AlmdinaPlanEditSessionUX",
                // The legacy settings adapter alone cannot commit a trusted
                // Preview. Do not mark Plan ready until its Save decorator loads.
                "AlmdinaPlanPreviewEditUX",
                "AlmdinaPlanFieldAccessAdapter",
            ]),
        }),
        cost: Object.freeze({
            activationField: "cost_tab",
            bundle: "door_cutting_order_cost_display.bundle.js",
            assets: Object.freeze([
                `${ASSET_ROOT}/costing/door_cutting_order_multi_edge_documents_ux.js`,
                `${ASSET_ROOT}/costing/door_cutting_order_cost_presenter.js`,
                `${ASSET_ROOT}/costing/door_cutting_order_customer_invoice_addon_summary.js`,
                `${ASSET_ROOT}/costing/door_cutting_order_cost_page_layout_ux.js`,
                `${ASSET_ROOT}/costing/door_cutting_order_compact_pricing_ux.js`,
                `${ASSET_ROOT}/costing/door_cutting_order_cost_offcut_assignment_ux.js`,
                `${ASSET_ROOT}/costing/door_cutting_order_cost_workspace_presenter_adapter.js`,
                `${ASSET_ROOT}/costing/door_cutting_order_cost_permissions_ux.js`,
                `${ASSET_ROOT}/costing/door_cutting_order_financial_documents_ux.js`,
                `${ASSET_ROOT}/costing/door_cutting_order_customer_invoice_toolbar_ux.js`,
                `${ASSET_ROOT}/costing/door_cutting_order_cost_edit_session_ux.js`,
                `${ASSET_ROOT}/costing/door_cutting_order_final_price_approval_ux.js`,
            ]),
            readyGlobals: Object.freeze([
                "AlmdinaOrderCostUX",
                "AlmdinaCompactPricingUX",
                "AlmdinaCostWorkspacePresenterAdapter",
                "AlmdinaCostPermissionsUX",
                "AlmdinaCostEditSessionUX",
                "AlmdinaFinalPriceApprovalUX",
            ]),
        }),
        operational_files: Object.freeze({
            activationField: "operational_files_tab",
            assets: Object.freeze([
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_piece_geometry.js`,
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_edge_display.js`,
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_plan_piece_coloring.js`,
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_cutting_plan_print_options.js`,
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_cutting_plan_renderer.js`,
                `${ASSET_ROOT}/cutting_plan/door_cutting_order_plan_source_presentation.js`,
                "/assets/almdina_erp/js/cnc/artcam_machining_ux.js?v=4",
                "/assets/almdina_erp/js/cnc/cnc_local_engine.js?v=cnc-local-1",
                `${ASSET_ROOT}/cnc/door_cutting_order_operational_files_ux.js?v=13`,
            ]),
            readyGlobals: Object.freeze([
                "AlmdinaCuttingPlanPieceGeometry",
                "AlmdinaEdgeDisplay",
                "AlmdinaPlanPieceColoring",
                "AlmdinaCuttingPlanPrintOptions",
                "AlmdinaCuttingPlanRender",
                "AlmdinaPlanSourcePresentation",
                "AlmdinaOperationalFilesUX",
            ]),
        }),
    });

    function descriptor(featureName) {
        return FEATURES[String(featureName || "").trim()] || null;
    }

    function featureForTab(fieldname) {
        const target = String(fieldname || "").trim();
        return Object.keys(FEATURES).find(
            name => FEATURES[name].activationField === target
        ) || "";
    }

    function activationFields() {
        return Object.values(FEATURES).map(feature => feature.activationField);
    }

    function globalsReady(feature) {
        return Boolean(
            feature
            && feature.readyGlobals.every(name => Boolean(window[name]))
        );
    }

    function missingGlobals(feature) {
        return feature
            ? feature.readyGlobals.filter(name => !window[name])
            : [];
    }

    function finishPlanPresentation(name) {
        if (name !== "plan" && name !== "operational_files") return;
        // The asset group can finish with SourcePresentation evaluated before
        // the Renderer, and the operational-files group loads the raw renderer
        // after the Plan bundle. Reinstall against the final Renderer so Plan
        // titles keep full_board_no online and offline.
        window.AlmdinaPlanSourcePresentation?.install?.();
    }

    function isLoaded(featureName) {
        return globalsReady(descriptor(featureName));
    }

    function emit(featureName, phase, error = null) {
        const feature = descriptor(featureName);
        if (!feature || typeof window.dispatchEvent !== "function") return;
        window.dispatchEvent(new CustomEvent("almdina:workspace-assets-status", {
            detail: {
                feature: featureName,
                fieldname: feature.activationField,
                phase,
                error: error ? String(error.message || error) : "",
            },
        }));
    }

    function state(featureName) {
        if (!states.has(featureName)) {
            states.set(featureName, {
                phase: "idle",
                attempts: 0,
                last_attempt_at: null,
                last_failure: "",
            });
        }
        return states.get(featureName);
    }

    function assetVersion() {
        const boot = window.frappe && window.frappe.boot;
        if (boot && (boot.developer_mode || window.dev_server)) return String(Date.now());
        return String(window._version_number || "");
    }

    function requireAsset(asset) {
        const raw = String(asset || "");
        const splitAt = raw.indexOf("?");
        const path = splitAt === -1 ? raw : raw.slice(0, splitAt);
        // Frappe v16 AssetManager.extn() treats the query string as the file
        // extension. `artcam_machining_ux.js?v=4` becomes handler key "v=4",
        // so frappe.require throws TypeError: handler is not a function.
        // Keep the cache token on the request URL and pass a clean path.
        // load_asset executes without freezing Desk, so list warmup cannot
        // cover locally painted orders with the global loading overlay.
        if (window.frappe && window.frappe.assets && typeof window.frappe.assets.load_asset === "function") {
            const bundled = typeof window.frappe.assets.bundled_asset === "function"
                ? window.frappe.assets.bundled_asset(path)
                : path;
            const href = splitAt === -1 ? bundled : raw;
            const url = new URL(href, window.location.origin);
            if (splitAt === -1 && !String(bundled).includes(".bundle.") && !url.searchParams.get("v")) {
                const version = assetVersion();
                if (version) url.searchParams.set("v", version);
            }
            return window.frappe.assets.load_asset(splitAt === -1 ? bundled : path, url.toString());
        }
        if (splitAt === -1 && window.frappe && typeof window.frappe.require === "function") {
            return window.frappe.require(path);
        }
        return Promise.reject(new Error("Frappe asset loader is unavailable"));
    }

    function loadVersionedGroup(assets) {
        const list = Array.isArray(assets) ? assets.slice() : [assets];
        // Sequential evaluation keeps renderer/presentation/UX dependencies in
        // declaration order. Plan and Cost stay on the batched bundle path.
        return list.reduce(
            (chain, asset) => chain.then(() => requireAsset(asset)),
            Promise.resolve()
        ).then(() => list);
    }

    function loader() {
        if (!(window.frappe && (
            (window.frappe.assets && typeof window.frappe.assets.load_asset === "function")
            || typeof window.frappe.require === "function"
        ))) {
            return null;
        }
        return assets => {
            const list = Array.isArray(assets) ? assets : [assets];
            if (list.some(item => String(item || "").includes("?"))) {
                return loadVersionedGroup(list);
            }
            return Promise.all(list.map(item => requireAsset(item))).then(() => list);
        };
    }

    function invalidatePendingGroup(assets) {
        const frontend = window.AlmdinaFrontend;
        if (frontend && typeof frontend.invalidateAssetGroup === "function") {
            frontend.invalidateAssetGroup(assets);
        }
    }

    function loadTracked(requireAssets, assets) {
        const failed = new Set();
        const doc = window.document;
        const runtime = window.frappe;
        const bundled = path => runtime?.assets?.bundled_asset
            ? runtime.assets.bundled_asset(path)
            : path;
        const paths = new Set((assets || []).map(path => String(bundled(path))));
        const sameAssetPath = (left, right) => {
            try {
                const base = window.location?.href || window.location?.origin || "http://localhost";
                return new URL(left, base).pathname === new URL(right, base).pathname;
            } catch (_error) {
                return String(left) === String(right);
            }
        };
        const onError = event => {
            const script = event && event.target;
            const source = String(script && script.src || "");
            if (!source) return;
            for (const path of paths) {
                try {
                    // Frappe appends a version query to raw assets; the asset
                    // identity is its normalized path, not that cache-busting key.
                    if (sameAssetPath(path, source)) {
                        failed.add(path);
                        break;
                    }
                } catch (_error) { /* ignore malformed unrelated asset URLs */ }
            }
        };
        if (doc && typeof doc.addEventListener === "function") doc.addEventListener("error", onError, true);
        const cleanup = () => {
            if (doc && typeof doc.removeEventListener === "function") doc.removeEventListener("error", onError, true);
            if (!failed.size || !runtime?.assets || !Array.isArray(runtime.assets._executed)) return;
            runtime.assets._executed = runtime.assets._executed.filter(item =>
                !Array.from(failed).some(path => sameAssetPath(path, item))
            );
            if (doc && typeof doc.querySelectorAll === "function") {
                doc.querySelectorAll("script[src]").forEach(script => {
                    if (Array.from(failed).some(path => sameAssetPath(path, script.src || ""))) {
                        script.remove();
                    }
                });
            }
        };
        let flight;
        try {
            flight = requireAssets(assets);
        } catch (error) {
            cleanup();
            return Promise.reject(error);
        }
        // Return the loader's original promise so existing callers retain the
        // same concurrency/microtask contract; cleanup is observational only.
        Promise.resolve(flight).then(cleanup, cleanup);
        return flight;
    }

    function ensure(featureName, options = {}) {
        const name = String(featureName || "").trim();
        const feature = descriptor(name);
        if (!feature) return Promise.resolve(false);
        if (globalsReady(feature)) {
            state(name).phase = "ready";
            finishPlanPresentation(name);
            return Promise.resolve(true);
        }
        if (pending.has(name)) return pending.get(name);

        const requireAssets = loader();
        if (!requireAssets) {
            return Promise.reject(new Error("DCO workspace asset loader is unavailable"));
        }

        const record = state(name);
        record.phase = "loading";
        record.attempts += 1;
        record.last_attempt_at = new Date().toISOString();
        record.last_failure = "";
        emit(name, "loading");
        // Plan and Cost execute one versioned bundle. Preview Save is the last
        // import in the Plan bundle, so it decorates the legacy adapter in the
        // same evaluation instead of racing a parallel script batch. Operational
        // files stay a separate raw group and are not part of display warmup.
        const requestAssets = feature.bundle ? [feature.bundle] : feature.assets.slice();
        const operation = loadTracked(requireAssets, requestAssets)
            .then(() => {
                if (!globalsReady(feature)) {
                    const missing = missingGlobals(feature);
                    const error = new Error(
                        `DCO ${name} workspace assets did not initialize completely: ${missing.join(", ") || "unknown"}`
                    );
                    error.code = "workspace_assets_incomplete";
                    error.missing_globals = missing;
                    throw error;
                }
                finishPlanPresentation(name);
                record.phase = "ready";
                emit(name, "loaded");
                return true;
            })
            .catch(error => {
                invalidatePendingGroup(requestAssets);
                record.phase = "failed";
                record.last_failure = String(error?.message || error || "asset_load_failed");
                emit(name, "failed", error);
                throw error;
            })
            .finally(() => {
                if (pending.get(name) === operation) pending.delete(name);
            });

        pending.set(name, operation);
        return operation;
    }

    function ensureForTab(fieldname, options = {}) {
        const name = featureForTab(fieldname);
        return name ? ensure(name, options) : Promise.resolve(false);
    }

    function assetsFor(featureName) {
        const feature = descriptor(featureName);
        return feature ? feature.assets.slice() : [];
    }

    function diagnostics() {
        return Object.fromEntries(Object.keys(FEATURES).map(name => {
            const record = state(name);
            return [name, {
                phase: record.phase,
                attempts: record.attempts,
                last_attempt_at: record.last_attempt_at,
                last_failure: record.last_failure || null,
                ready: globalsReady(FEATURES[name]),
                missing_globals: missingGlobals(FEATURES[name]),
                loading: pending.has(name),
            }];
        }));
    }

    function displayFeatures() {
        return ["plan", "cost"];
    }

    function prepare(options = {}) {
        const names = Array.isArray(options.features) && options.features.length
            ? options.features
            : displayFeatures();
        return Promise.all(names.map(name => ensure(name).then(
            () => ({ feature: name, ok: true }),
            error => ({ feature: name, ok: false, error: String(error?.message || error || "asset_load_failed") })
        ))).then(results => ({ results, diagnostics: diagnostics() }));
    }

    window.AlmdinaDcoWorkspaceAssetRegistry = Object.freeze({
        activationFields,
        assetsFor,
        displayFeatures,
        ensure,
        ensureForTab,
        featureForTab,
        isLoaded,
        diagnostics,
        prepare,
    });
})();
