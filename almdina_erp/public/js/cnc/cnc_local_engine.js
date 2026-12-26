(() => {
    "use strict";

    const ENGINE_VERSION = "cnc-local-1";
    const WORKER_URL = "/assets/almdina_erp/js/cnc/cnc_local_engine_worker.js";
    let worker = null;
    let nextId = 1;
    let startPromise = null;
    let startedMs = null;
    const pending = new Map();
    let last = {
        action: null,
        ms: null,
        source: null,
        fingerprint: null,
        error: null,
    };

    function isReady() {
        return Boolean(window.Worker && window.AlmdinaCncOperationalOffline);
    }

    function ensureWorker() {
        if (worker) return worker;
        worker = new Worker(WORKER_URL);
        worker.onmessage = (event) => {
            const message = event.data || {};
            const waiter = pending.get(message.id);
            if (!waiter) return;
            pending.delete(message.id);
            if (message.ok) waiter.resolve(message.result);
            else waiter.reject(Object.assign(new Error(message.error || "engine_failed"), {
                code: message.code,
                almdina_local_message: message.error || "",
            }));
        };
        worker.onerror = (event) => {
            pending.forEach((waiter) => waiter.reject(new Error(event.message || "engine_worker_failed")));
            pending.clear();
        };
        return worker;
    }

    function call(action, request) {
        const runtime = ensureWorker();
        const id = nextId;
        nextId += 1;
        const started = Date.now();
        return new Promise((resolve, reject) => {
            pending.set(id, { resolve, reject });
            runtime.postMessage({ id, action, request: request || {} });
        }).then((result) => {
            last = {
                action,
                ms: Date.now() - started,
                source: "local",
                fingerprint: result && result.input_fingerprint || null,
                error: null,
            };
            return result;
        }).catch((error) => {
            last = {
                action,
                ms: Date.now() - started,
                source: "local",
                fingerprint: null,
                error: String(error && error.message || error),
            };
            throw error;
        });
    }

    function start() {
        if (startPromise) return startPromise;
        const started = Date.now();
        startPromise = call("start", {}).then((result) => {
            startedMs = result && result.started_ms != null ? result.started_ms : Date.now() - started;
            return result;
        }).catch((error) => {
            startPromise = null;
            throw error;
        });
        return startPromise;
    }

    function stop() {
        if (worker) worker.terminate();
        worker = null;
        startPromise = null;
        pending.clear();
    }

    function extrasAssociations(sheet, sheetInputs) {
        const live = ((sheet.machining || {}).associations) || [];
        if (live.length) return live;
        return sheetInputs.vector_associations || [];
    }

    async function manufacturingRequest(orderName, sheetNo, extras) {
        const api = window.AlmdinaCncOperationalOffline;
        const stored = api && typeof api.readStoredPayload === "function"
            ? await api.readStoredPayload(orderName)
            : null;
        const local = stored ? { payload: stored, reasons: [] } : (
            api && typeof api.readForOpen === "function"
                ? await api.readForOpen(orderName, sheetNo, { requirePages: false })
                : null
        );
        const payload = (stored || (local && local.payload));
        const manufacturing = payload && payload.manufacturing;
        if (!manufacturing || !manufacturing.snapshot || !Array.isArray(manufacturing.pieces)) {
            const reasons = (local && local.reasons && local.reasons.length)
                ? local.reasons
                : ["manufacturing_inputs_missing"];
            throw Object.assign(new Error("manufacturing_inputs_missing"), {
                almdina_local_missing: true,
                reasons,
                almdina_local_message: api && api.missingMessage ? api.missingMessage(reasons.concat(["manufacturing_inputs_missing"])) : "",
            });
        }
        const sheetInputs = (manufacturing.sheets || {})[String(sheetNo)] || {};
        const catalogs = payload.catalogs || {};
        const workspace = payload.workspace || {};
        const sheet = ((workspace.sheets || []).find((item) => Number(item.sheet_no) === Number(sheetNo))) || {};
        const request = Object.assign({
            order_name: orderName,
            sheet_no: Number(sheetNo),
            pieces: manufacturing.pieces,
            snapshot: manufacturing.snapshot,
            known_presets: manufacturing.known_presets || {},
            manufacturing_mode: sheetInputs.manufacturing_mode || "generated",
            uploaded: sheetInputs.uploaded || null,
            cutting_plan: payload.cutting_plan,
            plan_revision: payload.plan_revision,
            order_sources: (payload.order_settings && payload.order_settings.sources) || catalogs.operation_defaults || [],
            profile_catalog: catalogs.profiles || [],
            profiles: catalogs.profiles || [],
            associations: extrasAssociations(sheet, sheetInputs),
            stored_associations: extrasAssociations(sheet, sheetInputs),
            stored_profiles: ((sheet.machining || {}).profiles) || [],
            toolpath_snapshots: sheetInputs.toolpath_snapshots || sheet.toolpath_snapshots || [],
            reversed_path_keys: sheetInputs.reversed_path_keys || sheet.reversed_path_keys || [],
            factory_operation_defaults: catalogs.factory_operation_defaults || catalogs.operation_defaults || [],
            factory_machine: catalogs.factory_machine || "",
        }, extras || {});
        if (!Array.isArray(request.toolpath_snapshots) || !request.toolpath_snapshots.length) {
            request.toolpath_snapshots = sheetInputs.toolpath_snapshots || [];
        }
        if (!request.saved || !Array.isArray(request.saved.toolpath_snapshots) || !request.saved.toolpath_snapshots.length) {
            request.saved = Object.assign({}, request.saved || {}, {
                vector_associations: request.associations || extrasAssociations(sheet, sheetInputs),
                toolpath_snapshots: request.toolpath_snapshots,
                reversed_path_keys: request.reversed_path_keys || sheetInputs.reversed_path_keys || [],
            });
        }
        return request;
    }

    async function run(action, orderName, sheetNo, extras) {
        await start();
        if (action === "factory_restore") {
            const api = window.AlmdinaCncOperationalOffline;
            const stored = api && typeof api.readStoredPayload === "function"
                ? await api.readStoredPayload(orderName)
                : null;
            const local = stored ? { payload: stored, order_settings: stored.order_settings } : (
                api && typeof api.readForOpen === "function"
                    ? await api.readForOpen(orderName, null, { requirePages: false })
                    : null
            );
            const catalogs = (local && local.payload && local.payload.catalogs) || {};
            return call(action, Object.assign({
                factory_operation_defaults: catalogs.factory_operation_defaults || catalogs.operation_defaults || [],
                factory_machine: catalogs.factory_machine || "",
                profiles: catalogs.profiles || [],
                profile_catalog: catalogs.profiles || [],
                present_sources: ((local && local.order_settings && local.order_settings.sources) || []).map((row) => row.source_key),
            }, extras || {}));
        }
        const request = await manufacturingRequest(orderName, sheetNo, extras);
        return call(action, request);
    }

    function diagnostics() {
        return {
            ready: isReady(),
            worker: Boolean(worker),
            engine_version: ENGINE_VERSION,
            technology: "pyodide-shared-python",
            started_ms: startedMs,
            last,
        };
    }

    window.AlmdinaCncLocalEngine = {
        ENGINE_VERSION,
        isReady,
        start,
        stop,
        run,
        diagnostics,
        manufacturingRequest,
    };
})();
