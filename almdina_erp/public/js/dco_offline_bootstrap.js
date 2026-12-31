(() => {
    "use strict";
    window.__almdinaCncEngineStorageReady = false;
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
        "Page",
    ]);
    const BOARD_EDITOR_ASSETS = Object.freeze([
        "/assets/almdina_erp/css/board_editor.css?v=61",
        "/assets/almdina_erp/js/almdina_ui.js",
        "/assets/almdina_erp/js/frontend_foundation.js",
        "/assets/almdina_erp/js/board_editor/api.js?v=24",
        "/assets/almdina_erp/js/board_editor/history.js?v=18",
        "/assets/almdina_erp/js/board_editor/session_document.js?v=31",
        "/assets/almdina_erp/js/board_editor/distribution.js?v=18",
        "/assets/almdina_erp/js/board_editor/move_geometry.js?v=27",
        "/assets/almdina_erp/js/board_editor/snap_geometry.js?v=25",
        "/assets/almdina_erp/js/board_editor/rotation_geometry.js?v=24",
        "/assets/almdina_erp/js/board_editor/transform_geometry.js?v=3",
        "/assets/almdina_erp/js/board_editor/measure_geometry.js?v=6",
        "/assets/almdina_erp/js/board_editor/position_geometry.js?v=4",
        "/assets/almdina_erp/js/board_editor/alignment_geometry.js?v=3",
        "/assets/almdina_erp/js/board_editor/marquee_geometry.js?v=3",
        "/assets/almdina_erp/js/board_editor/move_interaction.js?v=21",
        "/assets/almdina_erp/js/board_editor/rotation_interaction.js?v=21",
        "/assets/almdina_erp/js/board_editor/measure_interaction.js?v=9",
        "/assets/almdina_erp/js/board_editor/marquee_interaction.js?v=3",
        "/assets/almdina_erp/js/door_cutting_order/cutting_plan/door_cutting_order_edge_display.js?v=18",
        "/assets/almdina_erp/js/door_cutting_order/drawing/door_cutting_order_clipped_corner_ux.js?v=18",
        "/assets/almdina_erp/js/door_cutting_order/cutting_plan/door_cutting_order_plan_piece_coloring.js?v=2",
        "/assets/almdina_erp/js/board_editor/plan_display_style.js?v=21",
        "/assets/almdina_erp/js/board_editor/plan_edge_marks.js?v=18",
        "/assets/almdina_erp/js/board_editor/editor_mode.js?v=2",
        "/assets/almdina_erp/js/board_editor/drawing_space.js?v=7",
        "/assets/almdina_erp/js/board_editor/drawing_model.js?v=12",
        "/assets/almdina_erp/js/board_editor/drawing_compile.js?v=4",
        "/assets/almdina_erp/js/board_editor/drawing_snap.js?v=1",
        "/assets/almdina_erp/js/board_editor/drawing_reference.js?v=1",
        "/assets/almdina_erp/js/board_editor/store.js?v=26",
        "/assets/almdina_erp/js/board_editor/canvas_renderer.js?v=72",
        "/assets/almdina_erp/js/board_editor/drawing_properties_panel.js?v=4",
        "/assets/almdina_erp/js/board_editor/sidebar_renderer.js?v=23",
        "/assets/almdina_erp/js/board_editor/right_sidebar_renderer.js?v=5",
        "/assets/almdina_erp/js/board_editor/controller.js?v=68",
        "/assets/almdina_erp/js/door_cutting_order/drawing/door_cutting_order_special_shape_geometry.js",
        "/assets/almdina_erp/js/door_cutting_order/drawing/door_cutting_order_shape_output_contract.js",
        "/assets/almdina_erp/fonts/ui/ibm-plex-sans-arabic/IBMPlexSansArabic-Regular.woff2",
        "/assets/almdina_erp/fonts/ui/ibm-plex-sans-arabic/IBMPlexSansArabic-Medium.woff2",
        "/assets/almdina_erp/fonts/ui/ibm-plex-sans-arabic/IBMPlexSansArabic-SemiBold.woff2",
        "/assets/almdina_erp/fonts/ui/ibm-plex-sans-arabic/IBMPlexSansArabic-Bold.woff2",
        "/assets/frappe/icons/lucide/icons.svg",
        "/assets/frappe/icons/timeless/icons.svg",
        "/assets/frappe/icons/espresso/icons.svg",
    ]);
    const OPERATIONAL_FILES_PAGES = Object.freeze([
        "cnc-sheet-settings",
        "cnc-order-settings",
    ]);
    const OPERATIONAL_FILES_ASSETS = Object.freeze([
        "/assets/almdina_erp/css/door_cutting_order_operational_files.css?v=31",
        "/assets/almdina_erp/css/cnc_order_settings.css?v=1",
        "/assets/almdina_erp/js/almdina_ui.js",
        "/assets/almdina_erp/js/almdina_locale.js",
        "/assets/almdina_erp/js/cnc/cnc_field_labels.js",
        "/assets/almdina_erp/js/cnc/cnc_tool_picker.js",
        "/assets/almdina_erp/js/cnc/cnc_profile_tool_binding.js",
        "/assets/almdina_erp/js/cnc/artcam_machining_ux.js?v=4",
        "/assets/almdina_erp/js/cnc/cnc_local_engine.js?v=cnc-local-1",
        "/assets/almdina_erp/js/cnc/cnc_local_engine_worker.js",
        "/assets/almdina_erp/cnc_engine/manifest.json",
        "/assets/almdina_erp/cnc_engine/pyodide/pyodide.js",
        "/assets/almdina_erp/cnc_engine/pyodide/pyodide.mjs",
        "/assets/almdina_erp/cnc_engine/pyodide/pyodide.asm.js",
        "/assets/almdina_erp/cnc_engine/pyodide/pyodide.asm.wasm",
        "/assets/almdina_erp/cnc_engine/pyodide/python_stdlib.zip",
        "/assets/almdina_erp/cnc_engine/pyodide/pyodide-lock.json",
        "/assets/almdina_erp/js/cnc/order_operational_settings_ux.js",
        "/assets/almdina_erp/js/door_cutting_order/cutting_plan/door_cutting_order_piece_geometry.js",
        "/assets/almdina_erp/js/door_cutting_order/cutting_plan/door_cutting_order_edge_display.js",
        "/assets/almdina_erp/js/door_cutting_order/cutting_plan/door_cutting_order_plan_piece_coloring.js?v=2",
        "/assets/almdina_erp/js/door_cutting_order/cutting_plan/door_cutting_order_cutting_plan_print_options.js",
        "/assets/almdina_erp/js/door_cutting_order/cutting_plan/door_cutting_order_cutting_plan_renderer.js",
        "/assets/almdina_erp/js/door_cutting_order/cutting_plan/door_cutting_order_plan_source_presentation.js",
        "/assets/almdina_erp/js/door_cutting_order/cnc/door_cutting_order_operational_files_ux.js?v=13",
        "/assets/almdina_erp/js/door_cutting_order/official_cache/operational_files_offline.js",
        "/assets/almdina_erp/fonts/ui/ibm-plex-sans-arabic/IBMPlexSansArabic-Regular.woff2",
        "/assets/almdina_erp/fonts/ui/ibm-plex-sans-arabic/IBMPlexSansArabic-Medium.woff2",
        "/assets/almdina_erp/fonts/ui/ibm-plex-sans-arabic/IBMPlexSansArabic-SemiBold.woff2",
        "/assets/almdina_erp/fonts/ui/ibm-plex-sans-arabic/IBMPlexSansArabic-Bold.woff2",
    ]);
    const OPERATIONAL_FILES_DISPLAY_ASSETS = Object.freeze([
        "/assets/almdina_erp/css/door_cutting_order_operational_files.css?v=31",
        "/assets/almdina_erp/js/almdina_ui.js",
        "/assets/almdina_erp/js/almdina_locale.js",
        "/assets/almdina_erp/js/door_cutting_order/cutting_plan/door_cutting_order_piece_geometry.js",
        "/assets/almdina_erp/js/door_cutting_order/cutting_plan/door_cutting_order_edge_display.js",
        "/assets/almdina_erp/js/door_cutting_order/cutting_plan/door_cutting_order_plan_piece_coloring.js?v=2",
        "/assets/almdina_erp/js/door_cutting_order/cutting_plan/door_cutting_order_cutting_plan_print_options.js",
        "/assets/almdina_erp/js/door_cutting_order/cutting_plan/door_cutting_order_cutting_plan_renderer.js",
        "/assets/almdina_erp/js/door_cutting_order/cutting_plan/door_cutting_order_plan_source_presentation.js",
        "/assets/almdina_erp/js/door_cutting_order/cnc/door_cutting_order_operational_files_ux.js?v=13",
    ]);
    const CNC_ENGINE_MANIFEST_URL = "/assets/almdina_erp/cnc_engine/manifest.json";
    const CNC_ENGINE_VERSION = "cnc-local-1";
    const ENGINE_BACKGROUND_CONCURRENCY = 2;
    const ENGINE_BOOSTED_CONCURRENCY = 4;

    function isCncEngineAsset(url) {
        const value = String(url || "");
        return value.includes("/cnc_engine/")
            || value.includes("/js/cnc/cnc_local_engine.js")
            || value.includes("/js/cnc/cnc_local_engine_worker.js");
    }

    function enginePythonUrl(filePath) {
        return `/assets/almdina_erp/cnc_engine/python/almdina_erp/almdina_erp/${filePath}`;
    }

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
        const urls = new Set([
            ...RAW_ASSETS,
            ...BOARD_EDITOR_ASSETS,
            ...OPERATIONAL_FILES_ASSETS.filter((asset) => !isCncEngineAsset(asset)),
        ]);
        LOGICAL_BUNDLES.forEach((name) => {
            const resolved = resolvedBundle(name);
            if (resolved) urls.add(resolved);
        });
        document.querySelectorAll("script[src], link[href]").forEach((node) => {
            const value = node.getAttribute("src") || node.getAttribute("href") || "";
            if (value.includes("/assets/") && !isCncEngineAsset(value)) urls.add(value);
        });
        if (window.performance?.getEntriesByType) {
            window.performance.getEntriesByType("resource").forEach((entry) => {
                const name = String(entry.name || "");
                if (name.includes("/assets/") && !isCncEngineAsset(name)) urls.add(name);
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

    async function cacheHasAsset(cache, asset) {
        if (await cache.match(asset)) return true;
        const routeApi = window.AlmdinaDcoOfflineRoute;
        if (!routeApi || typeof routeApi.selectCompatibleCachedAssetUrl !== "function") return false;
        try {
            const keys = await cache.keys();
            const cachedUrls = keys.map((entry) => (entry && entry.url) || String(entry || ""));
            const selected = routeApi.selectCompatibleCachedAssetUrl(asset, cachedUrls, window.location.origin);
            return Boolean(selected && await cache.match(selected));
        } catch (_) {
            return false;
        }
    }

    async function assetsPresent(cache, assets) {
        const cached = await Promise.all(assets.map((asset) => cacheHasAsset(cache, asset)));
        return { cached, complete: cached.length > 0 && cached.every(Boolean) };
    }

    async function waitForAssets(cache, assets, attempts = 40) {
        for (let attempt = 0; attempt < attempts; attempt += 1) {
            const cached = await Promise.all(assets.map((asset) => cacheHasAsset(cache, asset)));
            if (cached.every(Boolean)) return { cached, complete: true };
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
        const cached = await Promise.all(assets.map((asset) => cacheHasAsset(cache, asset)));
        return { cached, complete: cached.every(Boolean) };
    }

    async function sha256Hex(buffer) {
        if (!window.crypto || !window.crypto.subtle) return "";
        const digest = await window.crypto.subtle.digest("SHA-256", buffer);
        return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
    }

    const engineFetchFlights = new Map();
    let engineDownloadPriority = "low";

    function engineFetchPriority() {
        return engineDownloadPriority === "high" ? "high" : "low";
    }

    function engineConcurrency() {
        return engineDownloadPriority === "high" ? ENGINE_BOOSTED_CONCURRENCY : ENGINE_BACKGROUND_CONCURRENCY;
    }

    async function fetchEngineAsset(url) {
        const existing = engineFetchFlights.get(url);
        if (existing) {
            const shared = await existing;
            return shared ? shared.clone() : shared;
        }
        const flight = (async () => {
            const response = await fetch(url, {
                credentials: "same-origin",
                priority: engineFetchPriority(),
            });
            return response;
        })();
        engineFetchFlights.set(url, flight);
        try {
            const response = await flight;
            return response ? response.clone() : response;
        } finally {
            if (engineFetchFlights.get(url) === flight) engineFetchFlights.delete(url);
        }
    }

    async function mapPool(items, limit, worker) {
        const list = Array.isArray(items) ? items : [];
        const concurrency = Math.max(1, Number(limit) || 1);
        let index = 0;
        const runners = Array.from({ length: Math.min(concurrency, list.length) }, async () => {
            while (index < list.length) {
                const current = index;
                index += 1;
                await worker(list[current], current);
            }
        });
        await Promise.all(runners);
    }

    async function verifyEngineFile(cache, url, expectedSha, options = {}) {
        const downloadMissing = options.downloadMissing !== false;
        const cached = await cache.match(url);
        if (cached) {
            if (!expectedSha) return true;
            const hash = await sha256Hex(await cached.clone().arrayBuffer());
            if (hash && hash === expectedSha) return true;
            await cache.delete(url);
        }
        if (!downloadMissing) return false;
        try {
            const response = await fetchEngineAsset(url);
            if (!response || !response.ok) return false;
            const buffer = await response.clone().arrayBuffer();
            if (expectedSha) {
                const hash = await sha256Hex(buffer);
                if (hash && hash !== expectedSha) return false;
            }
            await cache.put(url, response.clone());
            return true;
        } catch (_) {
            return false;
        }
    }

    async function readEngineManifest(cache, options = {}) {
        const downloadMissing = options.downloadMissing === true;
        let manifestResponse = await cache.match(CNC_ENGINE_MANIFEST_URL);
        if (!manifestResponse && downloadMissing) {
            try {
                manifestResponse = await fetchEngineAsset(CNC_ENGINE_MANIFEST_URL);
                if (manifestResponse && manifestResponse.ok) {
                    await cache.put(CNC_ENGINE_MANIFEST_URL, manifestResponse.clone());
                }
            } catch (_) {
                manifestResponse = null;
            }
        }
        if (!manifestResponse || !manifestResponse.ok) {
            return { ok: false, reason: "engine_manifest_missing", missing: [CNC_ENGINE_MANIFEST_URL] };
        }
        try {
            const manifest = await manifestResponse.clone().json();
            return { ok: true, manifest };
        } catch (_) {
            return { ok: false, reason: "engine_manifest_unreadable", missing: [] };
        }
    }

    async function inspectEngineStorage(cache) {
        try {
            const loaded = await readEngineManifest(cache, { downloadMissing: false });
            if (!loaded.ok) {
                return { complete: false, present: false, reason: loaded.reason, missing: loaded.missing || [] };
            }
            const manifest = loaded.manifest;
            if (String(manifest.engine_version || "") !== CNC_ENGINE_VERSION) {
                return { complete: false, present: false, reason: "engine_version_mismatch", missing: [] };
            }
            const missing = [];
            for (const asset of OPERATIONAL_FILES_ASSETS.filter((item) => isCncEngineAsset(item))) {
                if (!(await cacheHasAsset(cache, asset))) missing.push(asset);
            }
            for (const file of manifest.files || []) {
                if (!file || !file.path) continue;
                const url = enginePythonUrl(file.path);
                if (!(await cacheHasAsset(cache, url))) missing.push(url);
            }
            const present = missing.length === 0;
            const verified = window.__almdinaCncEngineStorageReady === true;
            return {
                complete: present && verified,
                present,
                reason: present ? (verified ? null : "engine_files_unverified") : "engine_files_incomplete",
                missing,
                engine_version: manifest.engine_version,
            };
        } catch (_) {
            return { complete: false, present: false, reason: "engine_manifest_unreadable", missing: [] };
        }
    }

    async function verifyEngineManifest(cache, options = {}) {
        const downloadMissing = options.downloadMissing !== false;
        try {
            const loaded = await readEngineManifest(cache, { downloadMissing });
            if (!loaded.ok) {
                window.__almdinaCncEngineStorageReady = false;
                return { complete: false, reason: loaded.reason, missing: loaded.missing || [] };
            }
            let manifest = loaded.manifest;
            if (String(manifest.engine_version || "") !== CNC_ENGINE_VERSION) {
                if (!downloadMissing) {
                    window.__almdinaCncEngineStorageReady = false;
                    return { complete: false, reason: "engine_version_mismatch", missing: [] };
                }
                try {
                    const liveManifest = await fetchEngineAsset(CNC_ENGINE_MANIFEST_URL);
                    if (!liveManifest || !liveManifest.ok) {
                        window.__almdinaCncEngineStorageReady = false;
                        return { complete: false, reason: "engine_version_mismatch", missing: [] };
                    }
                    await cache.put(CNC_ENGINE_MANIFEST_URL, liveManifest.clone());
                    manifest = await liveManifest.clone().json();
                } catch (_) {
                    window.__almdinaCncEngineStorageReady = false;
                    return { complete: false, reason: "engine_version_mismatch", missing: [] };
                }
                if (String(manifest.engine_version || "") !== CNC_ENGINE_VERSION) {
                    window.__almdinaCncEngineStorageReady = false;
                    return { complete: false, reason: "engine_version_mismatch", missing: [] };
                }
            }
            const missing = [];
            const files = (manifest.files || []).filter((file) => file && file.path);
            await mapPool(files, engineConcurrency(), async (file) => {
                const url = enginePythonUrl(file.path);
                const ok = await verifyEngineFile(cache, url, String(file.sha256 || ""), { downloadMissing });
                if (!ok) missing.push(url);
            });
            const engineAssets = OPERATIONAL_FILES_ASSETS.filter((asset) => isCncEngineAsset(asset));
            await mapPool(engineAssets, engineConcurrency(), async (asset) => {
                if (await cacheHasAsset(cache, asset)) return;
                if (!downloadMissing) {
                    missing.push(asset);
                    return;
                }
                try {
                    const response = await fetchEngineAsset(asset);
                    if (response && response.ok) await cache.put(asset, response.clone());
                } catch (_) { /* a later engine prepare retries the missing asset */ }
                if (!(await cacheHasAsset(cache, asset))) missing.push(asset);
            });
            const complete = missing.length === 0;
            window.__almdinaCncEngineStorageReady = complete;
            return { complete, reason: complete ? null : "engine_files_incomplete", missing, engine_version: manifest.engine_version };
        } catch (_) {
            window.__almdinaCncEngineStorageReady = false;
            return { complete: false, reason: "engine_manifest_unreadable", missing: [] };
        }
    }

    async function cacheMissingAssets(cache, assets) {
        for (const asset of assets) {
            if (await cacheHasAsset(cache, asset)) continue;
            try {
                const response = await fetch(asset, { credentials: "same-origin" });
                if (response && response.ok) await cache.put(asset, response.clone());
            } catch (_) { /* a later prepare retries the missing asset */ }
        }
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

    const SESSION_RESTORE_HEADER = "X-Almdina-Dco-Session-Restore";
    const UNSAFE_METHODS = Object.freeze(["POST", "PUT", "PATCH", "DELETE"]);
    let sessionRestoreFlight = null;
    let sessionReady = Promise.resolve();
    let sessionReadyResolve = null;
    let sessionState = "idle";
    const rootFetch = typeof window.fetch === "function"
        ? window.fetch
        : (typeof fetch === "function" ? fetch : null);
    let nativeFetch = rootFetch ? rootFetch.bind(window) : null;
    let requestGateInstalled = false;

    function csrfTokenValue() {
        return String(window.frappe?.csrf_token || "").trim();
    }

    function csrfReady() {
        return Boolean(csrfTokenValue());
    }

    function markSessionReady() {
        if (sessionReadyResolve) {
            sessionReadyResolve();
            sessionReadyResolve = null;
        }
        sessionState = csrfReady() ? "ready" : sessionState;
    }

    function armSessionWait() {
        if (csrfReady()) {
            sessionState = "ready";
            return;
        }
        if (sessionReadyResolve) return;
        sessionState = "waiting";
        sessionReady = new Promise((resolve) => {
            sessionReadyResolve = resolve;
        });
    }

    function parseBoot(html) {
        const marker = "frappe.boot = ";
        const start = String(html || "").indexOf(marker);
        if (start < 0) return null;
        const jsonStart = start + marker.length;
        if (html[jsonStart] !== "{") return null;
        let depth = 0;
        let inString = false;
        let escape = false;
        for (let index = jsonStart; index < html.length; index += 1) {
            const character = html[index];
            if (inString) {
                if (escape) escape = false;
                else if (character === "\\") escape = true;
                else if (character === "\"") inString = false;
                continue;
            }
            if (character === "\"") inString = true;
            else if (character === "{") depth += 1;
            else if (character === "}") {
                depth -= 1;
                if (depth === 0) {
                    try { return JSON.parse(html.slice(jsonStart, index + 1)); }
                    catch (_) { return null; }
                }
            }
        }
        return null;
    }

    function parseCsrfToken(html) {
        const match = String(html || "").match(/frappe\.csrf_token\s*=\s*(["'])(.*?)\1/);
        return match ? String(match[2] || "").trim() : "";
    }

    function bootIdentity(boot) {
        const site = String(boot?.sitename || boot?.site || boot?.site_name || "").trim();
        const userValue = boot?.user;
        const user = String((userValue && userValue.name) || userValue || "").trim();
        if (!site || !user || user === "Guest") return null;
        return { site, user };
    }

    function currentIdentity() {
        const scope = currentScope();
        if (!scope.site || !scope.user || scope.user === "Guest") return null;
        return scope;
    }

    function identitiesMatch(left, right) {
        return Boolean(left && right && left.site === right.site && left.user === right.user);
    }

    function sessionRestoreUrl() {
        if (window.AlmdinaDcoOfflineRoute?.isOfflineDeskPath(window.location.pathname)) {
            return window.location.href.split("#")[0];
        }
        return `${window.location.origin}/desk/almdina-erp/door-cutting-order/view/list`;
    }

    function handleSessionFailure(status) {
        sessionState = status === 401 || status === 403 ? "session_expired" : "failed";
        markSessionReady();
        if ((status === 401 || status === 403) && window.frappe?.app?.handle_session_expired) {
            try { window.frappe.app.handle_session_expired(); } catch (_) { /* Desk owns the expiry dialog. */ }
        }
    }

    async function restoreSessionFromServer() {
        const expected = currentIdentity();
        if (!expected) {
            sessionState = "identity_unavailable";
            markSessionReady();
            return false;
        }
        if (!nativeFetch) {
            sessionState = "failed";
            markSessionReady();
            return false;
        }
        let response;
        try {
            response = await nativeFetch(sessionRestoreUrl(), {
                method: "GET",
                credentials: "same-origin",
                cache: "no-store",
                headers: {
                    Accept: "text/html",
                    [SESSION_RESTORE_HEADER]: "1",
                },
            });
        } catch (_) {
            sessionState = navigator.onLine === false ? "offline" : "failed";
            markSessionReady();
            return false;
        }
        if (!response || response.status === 401 || response.status === 403) {
            handleSessionFailure(response ? response.status : 401);
            return false;
        }
        if (!response.ok) {
            sessionState = "failed";
            markSessionReady();
            return false;
        }
        const html = await response.text();
        const identity = bootIdentity(parseBoot(html));
        const token = parseCsrfToken(html);
        const liveUser = String(window.frappe?.session?.user || expected.user || "").trim();
        if (!identitiesMatch(identity, expected) || liveUser !== expected.user || !token) {
            sessionState = identity && (!identitiesMatch(identity, expected) || liveUser !== expected.user)
                ? "user_changed"
                : "failed";
            markSessionReady();
            if (sessionState === "user_changed" && window.frappe?.app) {
                try {
                    window.frappe.msgprint({
                        title: translate("User Changed"),
                        message: translate("You've logged in as another user from another tab. Refresh this page to continue using system."),
                    });
                } catch (_) { /* identity mismatch stays fail-closed without applying a foreign token */ }
            }
            return false;
        }
        window.frappe.csrf_token = token;
        sessionState = "ready";
        markSessionReady();
        return true;
    }

    function ensureSessionReady() {
        if (csrfReady()) {
            sessionState = "ready";
            markSessionReady();
            return Promise.resolve(true);
        }
        if (!currentIdentity()) return Promise.resolve(false);
        armSessionWait();
        if (!sessionRestoreFlight) {
            sessionRestoreFlight = restoreSessionFromServer().finally(() => {
                sessionRestoreFlight = null;
            });
        }
        return sessionRestoreFlight;
    }

    function isUnsafeMethod(method) {
        return UNSAFE_METHODS.includes(String(method || "GET").toUpperCase());
    }

    function requestUrl(input) {
        try {
            if (typeof input === "string") return new URL(input, window.location.origin);
            if (input && typeof input.url === "string") return new URL(input.url, window.location.origin);
        } catch (_) { /* ignore invalid URLs */ }
        return null;
    }

    function isSessionRestoreFetch(input, init) {
        const headers = new Headers((init && init.headers) || (input && input.headers) || {});
        return headers.get(SESSION_RESTORE_HEADER) === "1";
    }

    function pageNameFromBody(body) {
        if (body == null) return "";
        try {
            if (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams) {
                return String(body.get("name") || "").trim();
            }
        } catch (_) { /* fall through to string parsing */ }
        if (typeof body !== "string") return "";
        try { return String(new URLSearchParams(body).get("name") || "").trim(); }
        catch (_) { return ""; }
    }

    function offlineGetpageName(urlLike, body) {
        let pageName = "";
        try {
            const parsed = urlLike instanceof URL
                ? urlLike
                : new URL(String(urlLike || ""), window.location.origin);
            pageName = String(parsed.searchParams.get("name") || "").trim();
        } catch (_) { /* body parsing below may still identify the page */ }
        if (!pageName) pageName = pageNameFromBody(body);
        return pageName;
    }

    function isAllowedOfflineGetpage(method, urlLike, body) {
        if (String(method || "GET").toUpperCase() !== "POST") return false;
        if (typeof navigator === "undefined" || navigator.onLine !== false) return false;
        const url = urlLike instanceof URL ? urlLike : requestUrl(urlLike);
        if (!url || url.origin !== window.location.origin || url.pathname !== "/api/method/frappe.desk.desk_page.getpage") {
            return false;
        }
        const routeApi = window.AlmdinaDcoOfflineRoute;
        const pageName = offlineGetpageName(url, body);
        return Boolean(pageName && routeApi && routeApi.isOfflinePageName?.(pageName));
    }

    async function hasOfflineGetpageCopy(input, init, body = null) {
        const method = String((init && init.method) || (input && input.method) || "GET").toUpperCase();
        const explicitBody = body != null ? body : (init && init.body);
        if (isAllowedOfflineGetpage(method, input, explicitBody)) return true;
        if (explicitBody != null || method !== "POST") return false;
        if (!input || typeof input.clone !== "function" || typeof input.text !== "function") return false;
        // Request bodies can be read only once. Clone so the Service Worker
        // still receives the original getpage payload.
        try {
            const clonedBody = await input.clone().text();
            return isAllowedOfflineGetpage(method, input, clonedBody);
        } catch (_) {
            return false;
        }
    }

    function csrfHeaderName(name) {
        return String(name || "").toLowerCase() === "x-frappe-csrf-token";
    }

    function settleFailedXhr(xhr) {
        // abort() before send() leaves Chrome XHR in OPENED with no completion
        // events, so jQuery/Frappe promises stay pending and ListView init stalls.
        try { xhr.abort(); } catch (_) { /* fail closed without sending an empty token */ }
        if (xhr.readyState === 4) return;
        try {
            Object.defineProperty(xhr, "readyState", { configurable: true, get() { return 4; } });
            Object.defineProperty(xhr, "status", { configurable: true, get() { return 0; } });
            Object.defineProperty(xhr, "statusText", { configurable: true, get() { return "error"; } });
            Object.defineProperty(xhr, "responseText", { configurable: true, get() { return ""; } });
        } catch (_) { /* native XHR may already expose these as read-only */ }
        const fire = (type) => {
            let event = { type };
            try { event = new Event(type); } catch (_) { /* environments without Event still notify handlers */ }
            try { if (typeof xhr.dispatchEvent === "function") xhr.dispatchEvent(event); } catch (_) { /* ignore */ }
            const handler = xhr[`on${type}`];
            if (typeof handler === "function") {
                try { handler.call(xhr, event); } catch (_) { /* ignore listener errors */ }
            }
        };
        fire("readystatechange");
        fire("abort");
        fire("error");
        fire("loadend");
    }

    function installRequestGate() {
        if (requestGateInstalled) return;
        requestGateInstalled = true;
        if (nativeFetch) {
            window.fetch = async function gatedFetch(input, init) {
                const method = String((init && init.method) || (input && input.method) || "GET").toUpperCase();
                const url = requestUrl(input);
                if (
                    isUnsafeMethod(method)
                    && url
                    && url.origin === window.location.origin
                    && !isSessionRestoreFetch(input, init)
                ) {
                    // A cached page definition is a read-only offline path.
                    // Let the request reach the Service Worker cache even when
                    // the Desk document has no CSRF token. Online requests and
                    // cache misses still go through the normal CSRF gate.
                    if (await hasOfflineGetpageCopy(input, init)) return nativeFetch(input, init);
                    if (!csrfReady()) {
                        await ensureSessionReady();
                        await sessionReady;
                    }
                    if (!csrfReady()) {
                        throw new TypeError("Failed to fetch");
                    }
                    const headers = new Headers((init && init.headers) || (input && input.headers) || {});
                    headers.set("X-Frappe-CSRF-Token", csrfTokenValue());
                    return nativeFetch(input, Object.assign({}, init || {}, { method, headers }));
                }
                return nativeFetch(input, init);
            };
        }
        if (window.XMLHttpRequest && XMLHttpRequest.prototype) {
            const originalOpen = XMLHttpRequest.prototype.open;
            const originalSend = XMLHttpRequest.prototype.send;
            const originalSetHeader = XMLHttpRequest.prototype.setRequestHeader;
            XMLHttpRequest.prototype.open = function gatedOpen(method, url) {
                this.__almdinaDcoMethod = method;
                this.__almdinaDcoUrl = url;
                this.__almdinaDcoCsrfApplied = false;
                return originalOpen.apply(this, arguments);
            };
            XMLHttpRequest.prototype.setRequestHeader = function gatedSetHeader(name, value) {
                // Apply the live token once at send time. Re-setting this header
                // concatenates values and makes Frappe reject the request.
                if (csrfHeaderName(name)) return undefined;
                return originalSetHeader.apply(this, arguments);
            };
            XMLHttpRequest.prototype.send = function gatedSend(body) {
                const xhr = this;
                const method = xhr.__almdinaDcoMethod;
                let sameOrigin = true;
                try {
                    sameOrigin = new URL(xhr.__almdinaDcoUrl, window.location.origin).origin === window.location.origin;
                } catch (_) { sameOrigin = true; }
                const offlineGetpageRequest = !csrfReady()
                    && isAllowedOfflineGetpage(method, xhr.__almdinaDcoUrl, body);
                if (offlineGetpageRequest) {
                    originalSend.call(xhr, body);
                    return undefined;
                }
                const finishSend = () => {
                    if (isUnsafeMethod(method) && sameOrigin) {
                        sendWithCsrf();
                        return;
                    }
                    originalSend.call(xhr, body);
                };
                const sendWithCsrf = () => {
                        if (!csrfReady()) {
                            settleFailedXhr(xhr);
                            return;
                        }
                        if (!xhr.__almdinaDcoCsrfApplied) {
                            originalSetHeader.call(xhr, "X-Frappe-CSRF-Token", csrfTokenValue());
                            xhr.__almdinaDcoCsrfApplied = true;
                        }
                    originalSend.call(xhr, body);
                };
                if (!isUnsafeMethod(method) || !sameOrigin || csrfReady()) {
                    finishSend();
                    return undefined;
                }
                ensureSessionReady().then(() => sessionReady).then(finishSend).catch(() => {
                    settleFailedXhr(xhr);
                });
                return undefined;
            };
        }
    }

    function sessionDiagnostics() {
        return {
            state: sessionState,
            ready: csrfReady(),
            restoring: Boolean(sessionRestoreFlight),
            csrf_present: csrfReady(),
        };
    }

    function deskDocumentUrl() {
        if (window.AlmdinaDcoOfflineRoute?.isOfflineDeskPath(window.location.pathname)) {
            return window.location.href;
        }
        return `${window.location.origin}/desk/almdina-erp/door-cutting-order/view/list`;
    }

    function deskBundleSignature(html) {
        const source = String(html || "");
        const form = source.match(/door_cutting_order_form\.bundle\.[A-Z0-9]+\.js/);
        const globalBundle = source.match(/almdina_global\.bundle\.[A-Z0-9]+\.js/);
        return `${form ? form[0] : ""}|${globalBundle ? globalBundle[0] : ""}`;
    }

    function runningDeskBundleSignature() {
        const scripts = Array.from(document.scripts || []).map((node) => String(node.src || ""));
        const form = scripts.find((src) => src.includes("door_cutting_order_form.bundle."));
        const globalBundle = scripts.find((src) => src.includes("almdina_global.bundle."));
        const formName = form && (form.match(/door_cutting_order_form\.bundle\.[A-Z0-9]+\.js/) || [])[0];
        const globalName = globalBundle && (globalBundle.match(/almdina_global\.bundle\.[A-Z0-9]+\.js/) || [])[0];
        return `${formName || ""}|${globalName || ""}`;
    }

    async function refreshOnlineDeskShell() {
        const scope = currentScope();
        if (!scope.site || !scope.user || scope.user === "Guest") return { reload: false };
        try {
            const registration = await navigator.serviceWorker.getRegistration("/");
            if (registration) await registration.update().catch(() => {});
        } catch (_) { /* keep the current worker if the update check fails */ }
        const stored = await persistDeskDocument(scope).catch(() => false);
        if (!stored) return { reload: false };
        const cache = await caches.open(CACHE_NAME);
        const routeApi = window.AlmdinaDcoOfflineRoute;
        const cached = routeApi?.deskDocumentKey
            ? await cache.match(routeApi.deskDocumentKey(scope.site, scope.user))
            : null;
        if (!cached) return { reload: false };
        const next = deskBundleSignature(await cached.text());
        const current = runningDeskBundleSignature();
        if (!next || next === "|" || !current || current === "|" || next === current) {
            return { reload: false };
        }
        const flag = `almdina-dco-shell-reload:${next}`;
        try {
            if (window.sessionStorage.getItem(flag) === "1") return { reload: false };
            window.sessionStorage.setItem(flag, "1");
        } catch (_) {
            return { reload: false };
        }
        return { reload: true };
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

    async function persistDeskPage(scope, pageName) {
        if (!scope.site || !scope.user || scope.user === "Guest") return false;
        const routeApi = window.AlmdinaDcoOfflineRoute;
        if (!routeApi?.pageDocKey) return false;
        // Page definition is a read. GET does not carry a CSRF token, so the
        // first sync can store cnc-sheet-settings and cnc-order-settings before
        // any of those pages is opened. Write requests stay on the CSRF gate.
        const response = await fetch(
            `/api/method/frappe.desk.desk_page.getpage?name=${encodeURIComponent(pageName)}`,
            {
                method: "GET",
                credentials: "same-origin",
                cache: "no-store",
                headers: { Accept: "application/json" },
            },
        );
        if (!response || !response.ok) return false;
        return persistJson(routeApi.pageDocKey(scope.site, scope.user, pageName), response);
    }

    async function persistBoardEditorPage(scope) {
        return persistDeskPage(scope, "board-editor");
    }

    async function persistOperationalFilesPages(scope) {
        const results = [];
        for (const pageName of OPERATIONAL_FILES_PAGES) {
            results.push(await persistDeskPage(scope, pageName).catch(() => false));
        }
        return results.every(Boolean);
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
    let enginePrepareInFlight = null;
    let engineRetryTimer = null;
    let engineAttempts = 0;
    let enginePrepareQueued = false;
    let uiInteractive = false;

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
                if (route[0] === "board-editor") return true;
                if (route[0] === "cnc-sheet-settings" || route[0] === "cnc-order-settings") return true;
            } catch (_) { /* fall through to the URL matcher */ }
        }
        return Boolean(window.AlmdinaDcoOfflineRoute?.isOfflineDeskPath(window.location.pathname));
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
        if (result.operational_files_pages_cached === false) reasons.push("operational_files_pages_not_cached");
        if (result.operational_files_assets_cached === false) reasons.push("operational_files_assets_not_cached");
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
            ? (await Promise.all(required.map((asset) => cacheHasAsset(cache, asset)))).every(Boolean)
            : false;
        const deskCached = Boolean(await cache.match(routeApi.deskDocumentKey(scope.site, scope.user)));
        const metadataCached = (
            await Promise.all(META_DOCTYPES.map((doctype) => cache.match(routeApi.doctypeMetaKey(scope.site, scope.user, doctype)).then(Boolean)))
        ).every(Boolean);
        const listSettingsCached = Boolean(await cache.match(routeApi.listSettingsKey(scope.site, scope.user)));
        const registration = await navigator.serviceWorker.getRegistration("/");
        const activated = Boolean(registration?.active && registration.active.state === "activated");
        const controlled = Boolean(navigator.serviceWorker.controller);
        const operationalPagesCached = Boolean(routeApi.pageDocKey) && (
            await Promise.all(OPERATIONAL_FILES_PAGES.map((pageName) => (
                cache.match(routeApi.pageDocKey(scope.site, scope.user, pageName))
            )))
        ).every(Boolean);
        const operationalAssetState = await assetsPresent(cache, OPERATIONAL_FILES_ASSETS);
        const engineStorage = await inspectEngineStorage(cache);
        const operationalFilesReady = operationalPagesCached && operationalAssetState.complete && engineStorage.complete;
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
            operational_files_pages_cached: operationalPagesCached,
            operational_files_assets_cached: operationalAssetState.complete,
            operational_files_ready: operationalFilesReady,
            context_valid: cacheState.context?.valid === true,
            context_reason: cacheState.context?.reason || (cacheState.enabled ? null : "official_cache_disabled"),
            ready,
            durable: true,
        };
        return { ready, reasons: failureReasons(result), result, operationalFilesReady };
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
            const assets = collectRuntimeAssets().filter((asset) => !isCncEngineAsset(asset));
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
                    const settingsResponse = await fetch("/api/method/frappe.desk.listview.get_list_settings?doctype=Door%20Cutting%20Order", {
                        method: "GET",
                        credentials: "same-origin",
                        headers: { Accept: "application/json" },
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
            let boardEditorPageCached = false;
            if (online) {
                boardEditorPageCached = await persistBoardEditorPage(scope).catch(() => false);
            } else if (routeApi?.pageDocKey) {
                boardEditorPageCached = Boolean(await cache.match(routeApi.pageDocKey(scope.site, scope.user, "board-editor")));
            }
            const boardEditorAssetState = await waitForAssets(cache, BOARD_EDITOR_ASSETS);
            let operationalFilesPagesCached = false;
            if (online) {
                operationalFilesPagesCached = await persistOperationalFilesPages(scope).catch(() => false);
            } else if (routeApi?.pageDocKey) {
                operationalFilesPagesCached = (
                    await Promise.all(OPERATIONAL_FILES_PAGES.map((pageName) => (
                        cache.match(routeApi.pageDocKey(scope.site, scope.user, pageName))
                    )))
                ).every(Boolean);
            }
            let operationalFilesAssetState = await assetsPresent(cache, OPERATIONAL_FILES_ASSETS);
            const engineStorage = await inspectEngineStorage(cache);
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
                board_editor_assets_cached: boardEditorAssetState.complete,
                board_editor_page_cached: boardEditorPageCached,
                operational_files_assets_cached: operationalFilesAssetState.complete,
                operational_files_pages_cached: operationalFilesPagesCached,
                operational_files_ready: Boolean(
                    operationalFilesPagesCached
                    && operationalFilesAssetState.complete
                    && engineStorage.complete
                ),
                engine_storage_ready: engineStorage.complete,
                engine_storage_reason: engineStorage.reason,
                engine_missing_files: engineStorage.missing || [],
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
            lastReasons = durable.operationalFilesReady ? [] : ["operational_files_not_ready"];
            if (window.almdina?.dcoCache?.persistOfflineContext) {
                await window.almdina.dcoCache.persistOfflineContext({
                    service_worker_ready: true,
                    assets_ready: true,
                });
            }
            if (navigator.onLine !== false) {
                const refreshed = await refreshOnlineDeskShell().catch(() => ({ reload: false }));
                if (refreshed && refreshed.reload) {
                    window.location.reload();
                    return durable.result;
                }
            }
            if (!durable.operationalFilesReady) prepareOperationalFilesInBackground();
            return durable.result;
        }
        autoAttempts += 1;
        const result = await prepare();
        lastReasons = failureReasons(result);
        if (result?.ready) {
            autoAttempts = 0;
            clearRetry();
            if (!result.operational_files_ready) prepareOperationalFilesInBackground();
            return result;
        }
        scheduleRetry(trigger);
        return { ...result, reasons: lastReasons, attempts: autoAttempts, trigger };
    }

    function currentUiInteractive() {
        if (!deskSessionReady()) return false;
        const state = document.readyState;
        if (state && state !== "complete" && state !== "interactive") return false;
        return true;
    }

    function waitForCurrentUiInteractive() {
        if (uiInteractive && currentUiInteractive()) return Promise.resolve(true);
        return new Promise((resolve) => {
            const finish = () => {
                uiInteractive = currentUiInteractive();
                resolve(uiInteractive);
            };
            const afterPaint = () => {
                if (currentUiInteractive()) {
                    finish();
                    return;
                }
                window.setTimeout(() => {
                    waitForCurrentUiInteractive().then(resolve);
                }, 50);
            };
            if (typeof window.requestAnimationFrame === "function") {
                window.requestAnimationFrame(() => window.requestAnimationFrame(afterPaint));
                return;
            }
            window.setTimeout(afterPaint, 0);
        });
    }

    function operationalSurfaceRequested() {
        const pageName = offlinePageNameFromLocation();
        if (pageName === "cnc-sheet-settings" || pageName === "cnc-order-settings") return true;
        try {
            const route = window.frappe?.get_route?.() || [];
            return route[0] === "cnc-sheet-settings" || route[0] === "cnc-order-settings";
        } catch (_) {
            return false;
        }
    }

    function clearEngineRetry() {
        if (engineRetryTimer) {
            window.clearTimeout(engineRetryTimer);
            engineRetryTimer = null;
        }
    }

    function scheduleEngineRetry() {
        if (engineRetryTimer || engineAttempts >= MAX_AUTO_ATTEMPTS) return;
        if (navigator.onLine === false) return;
        const delay = RETRY_DELAYS_MS[Math.min(engineAttempts, RETRY_DELAYS_MS.length - 1)];
        engineRetryTimer = window.setTimeout(() => {
            engineRetryTimer = null;
            prepareOperationalFilesInBackground({ immediate: engineDownloadPriority === "high" });
        }, delay);
    }

    function applyEnginePrepareResult(engineStorage, operationalAssetState, operationalPagesCached) {
        const operationalFilesReady = Boolean(
            operationalPagesCached
            && operationalAssetState?.complete
            && engineStorage?.complete
        );
        if (lastResult) {
            lastResult = {
                ...lastResult,
                operational_files_assets_cached: Boolean(operationalAssetState?.complete),
                operational_files_pages_cached: Boolean(operationalPagesCached),
                operational_files_ready: operationalFilesReady,
                engine_storage_ready: Boolean(engineStorage?.complete),
                engine_storage_reason: engineStorage?.reason || null,
                engine_missing_files: engineStorage?.missing || [],
            };
        }
        lastReasons = operationalFilesReady
            ? (lastResult?.ready ? [] : lastReasons)
            : [...new Set([...(lastReasons || []).filter((reason) => reason !== "operational_files_not_ready"), "operational_files_not_ready"])];
        return operationalFilesReady;
    }

    async function runEnginePrepare() {
        if (!deskSessionReady()) {
            return { complete: false, reason: "desk_session_unavailable" };
        }
        const cache = await caches.open(CACHE_NAME);
        const online = navigator.onLine !== false;
        const engineStorage = await verifyEngineManifest(cache, { downloadMissing: online });
        const operationalAssetState = await assetsPresent(cache, OPERATIONAL_FILES_ASSETS);
        const scope = currentScope();
        const routeApi = window.AlmdinaDcoOfflineRoute;
        let operationalPagesCached = false;
        if (routeApi?.pageDocKey && scope.site && scope.user) {
            operationalPagesCached = (
                await Promise.all(OPERATIONAL_FILES_PAGES.map((pageName) => (
                    cache.match(routeApi.pageDocKey(scope.site, scope.user, pageName))
                )))
            ).every(Boolean);
        }
        if (!operationalPagesCached && online) {
            operationalPagesCached = await persistOperationalFilesPages(scope).catch(() => false);
        }
        if (!operationalAssetState.complete && online) {
            await cacheMissingAssets(
                cache,
                OPERATIONAL_FILES_ASSETS.filter((asset) => !isCncEngineAsset(asset)),
            );
        }
        const refreshedAssets = await assetsPresent(cache, OPERATIONAL_FILES_ASSETS);
        const ready = applyEnginePrepareResult(engineStorage, refreshedAssets, operationalPagesCached);
        return { complete: ready, engineStorage, operationalAssetState: refreshedAssets, operationalPagesCached };
    }

    function prepareOperationalFilesInBackground(options = {}) {
        const immediate = options.immediate === true || engineDownloadPriority === "high" || operationalSurfaceRequested();
        if (enginePrepareInFlight) {
            enginePrepareQueued = true;
            return enginePrepareInFlight;
        }
        enginePrepareInFlight = (async () => {
            if (!immediate) {
                const interactive = await waitForCurrentUiInteractive();
                if (!interactive) return { complete: false, reason: "ui_not_interactive" };
            }
            engineAttempts += 1;
            const result = await runEnginePrepare();
            if (result?.complete) {
                engineAttempts = 0;
                clearEngineRetry();
            } else {
                scheduleEngineRetry();
            }
            return result;
        })().catch(() => {
            scheduleEngineRetry();
            return { complete: false, reason: "engine_prepare_threw" };
        }).finally(() => {
            enginePrepareInFlight = null;
            if (enginePrepareQueued) {
                enginePrepareQueued = false;
                if (window.__almdinaCncEngineStorageReady !== true) {
                    prepareOperationalFilesInBackground({ immediate: engineDownloadPriority === "high" });
                }
            }
        });
        return enginePrepareInFlight;
    }

    function prioritizeEnginePrepare() {
        engineDownloadPriority = "high";
        return prepareOperationalFilesInBackground({ immediate: true });
    }

    function diagnostics() {
        return {
            ready: Boolean(lastResult?.ready),
            in_flight: Boolean(prepareInFlight),
            attempts: autoAttempts,
            last_trigger: lastTrigger,
            last_reasons: lastReasons.slice(),
            last_result: lastResult,
            board_editor_assets: BOARD_EDITOR_ASSETS.slice(),
            operational_files_assets: OPERATIONAL_FILES_ASSETS.slice(),
            operational_files_pages: OPERATIONAL_FILES_PAGES.slice(),
            operational_files_ready: Boolean(lastResult?.operational_files_ready),
            engine_storage_ready: window.__almdinaCncEngineStorageReady === true,
            engine_missing_files: (lastResult && lastResult.engine_missing_files) || [],
            engine_prepare_in_flight: Boolean(enginePrepareInFlight),
            engine_priority: engineDownloadPriority,
            ui_interactive: uiInteractive,
            online: navigator.onLine !== false,
            desk_session_ready: deskSessionReady(),
            on_dco_surface: currentPath(),
            cache_name: CACHE_NAME,
            session: sessionDiagnostics(),
        };
    }

    let offlinePageFlight = null;
    let offlinePageToken = 0;

    function offlinePageNameFromLocation() {
        const routeApi = window.AlmdinaDcoOfflineRoute;
        const pathname = window.location && window.location.pathname;
        if (routeApi?.boardEditorFromPath?.(pathname)) return "board-editor";
        if (routeApi?.cncSheetFromPath?.(pathname)) return "cnc-sheet-settings";
        if (routeApi?.cncOrderFromPath?.(pathname)) return "cnc-order-settings";
        try {
            const route = window.frappe?.get_route?.() || [];
            const name = String(route[0] || "").trim();
            if (routeApi?.isOfflinePageName?.(name)) return name;
        } catch (_) { /* the URL matcher already covered cold loads */ }
        return "";
    }

    function offlinePageRouteKey(pageName) {
        try {
            return `${pageName}::${(window.frappe?.get_route?.() || []).join("/")}::${window.location.pathname}`;
        } catch (_) {
            return `${pageName}::${window.location.pathname}`;
        }
    }

    function offlinePageRegistered(pageName) {
        return Boolean(window.frappe?.pages && window.frappe.pages[pageName]);
    }

    function offlinePageDocReady(pageName) {
        const page = window.locals && window.locals.Page && window.locals.Page[pageName];
        return Boolean(page && page.script);
    }

    function isOfflineManagedPage(pageName) {
        const routeApi = window.AlmdinaDcoOfflineRoute;
        return Boolean(pageName && routeApi && typeof routeApi.isOfflinePageName === "function"
            && routeApi.isOfflinePageName(pageName));
    }

    async function hydrateOfflinePageFromCache(pageName) {
        await hydrateOfflinePageDoctype();
        if (offlinePageDocReady(pageName)) return true;
        const payload = await readCachedOfflinePageDoc(pageName);
        return Boolean(payload && syncCachedOfflinePageDoc(payload) && offlinePageDocReady(pageName));
    }

    function revalidateOfflinePageDoc(pageName) {
        // Background read only. Never freeze Desk. Confirmed browser disconnect
        // must not start a getpage request that cannot complete.
        if (typeof navigator !== "undefined" && navigator.onLine === false) return;
        persistDeskPage(currentScope(), pageName).catch(() => {});
    }

    function localFirstPageContextMatches(name, startRouteKey, startScope) {
        const scope = currentScope();
        if (scope.site !== startScope.site || scope.user !== startScope.user) return false;
        return offlinePageRouteKey(name) === startRouteKey;
    }

    function installLocalFirstPageview() {
        const pageview = window.frappe && window.frappe.views && window.frappe.views.pageview;
        if (!pageview || typeof pageview.with_page !== "function" || pageview.__almdinaLocalFirstPage) {
            return Boolean(pageview && pageview.__almdinaLocalFirstPage);
        }
        const originalWithPage = pageview.with_page.bind(pageview);
        pageview.with_page = function localFirstWithPage(name, callback) {
            if (!isOfflineManagedPage(name) || offlinePageDocReady(name)) {
                return originalWithPage(name, callback);
            }
            // Frappe freezes Desk for getpage until the network returns. Hydrate the
            // scoped cached page definition first so with_page can register the page
            // without waiting for that frozen request.
            const startRouteKey = offlinePageRouteKey(name);
            const startScope = currentScope();
            let settled = false;
            const complete = (hydrated) => {
                if (settled) return;
                settled = true;
                if (!localFirstPageContextMatches(name, startRouteKey, startScope)) return;
                originalWithPage(name, callback);
                if (hydrated) revalidateOfflinePageDoc(name);
            };
            hydrateOfflinePageFromCache(name).then((hydrated) => {
                complete(hydrated);
            }).catch(() => {
                complete(false);
            });
            return undefined;
        };
        pageview.__almdinaLocalFirstPage = true;
        return true;
    }

    async function readCachedOfflinePageDoc(pageName) {
        const scope = currentScope();
        const routeApi = window.AlmdinaDcoOfflineRoute;
        if (!scope.site || !scope.user || scope.user === "Guest" || !routeApi?.pageDocKey) return null;
        if (!routeApi.isOfflinePageName?.(pageName)) return null;
        const cache = await caches.open(CACHE_NAME);
        const response = await cache.match(routeApi.pageDocKey(scope.site, scope.user, pageName));
        if (!response) return null;
        try { return await response.json(); }
        catch (_) { return null; }
    }

    function cachedPayloadDocs(payload) {
        if (payload && Array.isArray(payload.docs)) return payload.docs;
        if (payload && payload.message && Array.isArray(payload.message.docs)) return payload.message.docs;
        return null;
    }

    function syncCachedOfflinePageDoc(payload) {
        const docs = cachedPayloadDocs(payload);
        if (!docs || !window.frappe?.model || typeof window.frappe.model.sync !== "function") return false;
        window.frappe.model.sync({ docs });
        return true;
    }

    function offlinePageDoctypeReady() {
        return Boolean(window.locals && window.locals.DocType && window.locals.DocType.Page);
    }

    async function hydrateOfflinePageDoctype() {
        if (offlinePageDoctypeReady()) return true;
        const scope = currentScope();
        const routeApi = window.AlmdinaDcoOfflineRoute;
        if (!scope.site || !scope.user || scope.user === "Guest" || !routeApi?.doctypeMetaKey) return false;
        const cache = await caches.open(CACHE_NAME);
        const response = await cache.match(routeApi.doctypeMetaKey(scope.site, scope.user, "Page"));
        if (!response) return offlinePageDoctypeReady();
        let payload = null;
        try { payload = await response.json(); }
        catch (_) { return offlinePageDoctypeReady(); }
        const docs = cachedPayloadDocs(payload);
        if (!docs || !window.frappe?.model) return offlinePageDoctypeReady();
        if (typeof window.frappe.model.sync === "function") window.frappe.model.sync({ docs });
        const meta = docs[0];
        if (meta && typeof window.frappe.model.init_doctype === "function") {
            window.frappe.model.init_doctype(meta);
        }
        return offlinePageDoctypeReady();
    }

    async function completeOfflinePageOpen(reason) {
        const pageName = offlinePageNameFromLocation();
        if (!pageName || !window.frappe?.views?.pageview || typeof window.frappe.views.pageview.show !== "function") {
            return false;
        }
        if (offlinePageRegistered(pageName)) return true;
        const routeKey = offlinePageRouteKey(pageName);
        if (offlinePageFlight && offlinePageFlight.routeKey === routeKey) return offlinePageFlight.promise;
        const token = ++offlinePageToken;
        const promise = (async () => {
            // pageview.show waits on with_doctype("Page") then getpage. Hydrate
            // both from the scoped cache so the native lifecycle can register
            // the page without a prior online visit.
            await hydrateOfflinePageDoctype();
            if (token !== offlinePageToken) return false;
            if (offlinePageRouteKey(offlinePageNameFromLocation()) !== routeKey) return false;
            if (!offlinePageDocReady(pageName)) {
                const payload = await readCachedOfflinePageDoc(pageName);
                if (token !== offlinePageToken) return false;
                if (offlinePageRouteKey(pageName) !== routeKey) return false;
                if (payload) syncCachedOfflinePageDoc(payload);
            }
            if (token !== offlinePageToken) return false;
            if (offlinePageRouteKey(offlinePageNameFromLocation()) !== routeKey) return false;
            if (offlinePageRegistered(pageName)) return true;
            // Native Frappe page lifecycle. Do not reconstruct the editor here.
            window.frappe.views.pageview.show(pageName);
            return offlinePageRegistered(pageName);
        })().finally(() => {
            if (offlinePageFlight && offlinePageFlight.token === token) offlinePageFlight = null;
        });
        offlinePageFlight = { token, routeKey, promise, reason };
        return promise;
    }

    function bindRoutePrepare() {
        if (routeBound) return;
        routeBound = true;
        const onRoute = () => {
            if (offlinePageNameFromLocation()) completeOfflinePageOpen("route").catch(() => {});
            if (operationalSurfaceRequested()) prioritizeEnginePrepare();
            if (!currentPath()) return;
            if (lastResult?.ready) return;
            ensurePrepared("dco_route");
        };
        if (window.frappe?.router && typeof window.frappe.router.on === "function") {
            window.frappe.router.on("change", onRoute);
        }
        window.addEventListener("online", () => {
            autoAttempts = 0;
            engineAttempts = 0;
            if (!csrfReady()) ensureSessionReady();
            ensurePrepared("online");
        });
    }

    function startWhenDeskReady() {
        if (deskStartBound) return;
        deskStartBound = true;
        bindRoutePrepare();
        installLocalFirstPageview();
        completeOfflinePageOpen("app_ready").catch(() => {});
        ensurePrepared("app_ready");
        if (operationalSurfaceRequested()) prioritizeEnginePrepare();
    }

    window.AlmdinaDcoOffline = Object.freeze({
        prepare,
        ensurePrepared,
        prioritizeEnginePrepare,
        diagnostics,
        translate,
        cacheName: CACHE_NAME,
        ensureSessionReady,
        sessionDiagnostics,
        boardEditorAssets: () => BOARD_EDITOR_ASSETS.slice(),
        operationalFilesAssets: () => OPERATIONAL_FILES_ASSETS.slice(),
        operationalFilesDisplayAssets: () => OPERATIONAL_FILES_DISPLAY_ASSETS.slice(),
        operationalFilesPages: () => OPERATIONAL_FILES_PAGES.slice(),
    });

    installRequestGate();
    installLocalFirstPageview();
    if (!csrfReady() && currentIdentity()) ensureSessionReady();

    if (navigator.serviceWorker && !window.__almdinaDcoDeskAccessDenied) {
        window.__almdinaDcoDeskAccessDenied = true;
        navigator.serviceWorker.addEventListener("message", (event) => {
            if (event.data && event.data.type === "DCO_DESK_ACCESS_DENIED") {
                if (window.__almdinaDcoDeskReloadIssued) return;
                window.__almdinaDcoDeskReloadIssued = true;
                window.location.reload();
                return;
            }
            if (event.data && event.data.type === "DCO_DESK_SHELL_UPDATED") {
                if (window.__almdinaDcoShellReloadIssued) return;
                window.__almdinaDcoShellReloadIssued = true;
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
