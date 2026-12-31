(() => {
    "use strict";

    const namespace = window.almdina = window.almdina || {};
    const DB_NAME = "almdina_erp_dco_order_cache";
    const DB_VERSION = 7;
    const STORE = "official_cnc_operational_projections";
    const CATALOG_STORE_KEY = "__cnc_shared_catalogs__";
    const METHOD =
        "almdina_erp.almdina_erp.services.cnc_operational_file_service.get_cnc_operational_offline_projection";
    const CONCURRENCY = 1;
    const RETRY_BASE_MS = 2000;
    const RETRY_MAX_MS = 5 * 60 * 1000;

    let dbPromise = null;
    let paused = false;
    let draining = false;
    const queue = [];
    const queued = new Set();
    const inflight = new Map();
    const generations = new Map();
    const retries = new Map();
    let retryTimer = null;
    let lastOpen = {
        source: null,
        order_name: "",
        sheet_no: null,
        open_ms: null,
        sheet_open_ms: null,
        at: null,
    };
    let lastPrepare = {
        state: "idle",
        order_name: "",
        error: null,
        next_retry_at: null,
        at: null,
    };
    let preferLocalEngine = false;
    let lastHttpReachable = null;
    let preparedAssetsToken = "";
    let assetsReady = false;
    let assetsReason = "operational_files_assets_not_checked";
    let pagesReady = false;
    let pagesReason = "operational_files_pages_not_checked";

    const cacheApi = () => namespace.dcoCache || null;
    const scope = () => {
        const runtime = cacheApi()?.runtimeContext?.() || {};
        return {
            site: String(runtime.site || window.frappe?.boot?.sitename || "").trim(),
            user: String(runtime.user || window.frappe?.session?.user || "").trim(),
            factory: String(
                runtime.factory
                || window.frappe?.boot?.almdina_factory
                || window.frappe?.boot?.sitename
                || "",
            ).trim(),
            scopeKey: String(runtime.scopeKey || ""),
            enabled: runtime.enabled === true,
        };
    };
    const bytesOf = (value) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
    const recordKey = (scopeKey, orderName) => (
        `${scopeKey}::${encodeURIComponent(orderName)}`
    );
    const catalogKey = (scopeKey) => `${scopeKey}::${CATALOG_STORE_KEY}`;
    const draftKey = (scopeKey, orderName, sheetNo) => (
        `${scopeKey}::draft::${encodeURIComponent(orderName)}::${Number(sheetNo)}`
    );

    function translate(message, replacements) {
        if (window.AlmdinaLocale?.translate) return window.AlmdinaLocale.translate(message, replacements);
        if (typeof __ === "function") {
            return replacements === undefined ? __(message) : __(message, replacements);
        }
        return String(message == null ? "" : message);
    }

    function currentAssetToken() {
        const list = window.AlmdinaDcoOffline?.operationalFilesAssets?.() || [];
        return list.join("|");
    }

    function currentDisplayAssetToken() {
        const list = window.AlmdinaDcoOffline?.operationalFilesDisplayAssets?.()
            || window.AlmdinaDcoOffline?.operationalFilesAssets?.()
            || [];
        return list.join("|");
    }

    function permissionAllowed() {
        const permissions = window.AlmdinaPermissions;
        if (permissions && typeof permissions.can === "function") {
            return permissions.can("view_cnc_operational_files") === true;
        }
        return true;
    }

    async function refreshReachability() {
        const cache = cacheApi();
        if (!cache || typeof cache.status !== "function") return lastHttpReachable;
        try {
            const status = await cache.status();
            lastHttpReachable = status && Object.prototype.hasOwnProperty.call(status, "http_reachable")
                ? status.http_reachable
                : lastHttpReachable;
        } catch (_) { /* keep the last known reachability */ }
        return lastHttpReachable;
    }

    function networkUnavailable() {
        if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
        if (lastHttpReachable === false) return true;
        return false;
    }

    function openDb() {
        if (dbPromise) return dbPromise;
        if (!window.indexedDB) return Promise.reject(new Error("IndexedDB unavailable"));
        dbPromise = new Promise((resolve, reject) => {
            const request = window.indexedDB.open(DB_NAME, DB_VERSION);
            request.onupgradeneeded = () => {
                try { request.transaction.abort(); } catch (_) { /* official cache owns schema upgrades */ }
                reject(new Error("CNC operational cache schema is not ready"));
            };
            request.onsuccess = () => {
                const db = request.result;
                db.onversionchange = () => {
                    try { db.close(); } catch (_) { /* already closed */ }
                    dbPromise = null;
                };
                resolve(db);
            };
            request.onerror = () => {
                dbPromise = null;
                reject(request.error || new Error("IndexedDB open failed"));
            };
            request.onblocked = () => {
                dbPromise = null;
                reject(Object.assign(new Error("IndexedDB upgrade blocked"), { code: "open_blocked" }));
            };
        });
        return dbPromise;
    }

    function requestValue(req) {
        return new Promise((resolve, reject) => {
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error || new Error("IndexedDB request failed"));
        });
    }

    async function withStore(mode, operation) {
        const db = await openDb();
        if (!db.objectStoreNames.contains(STORE)) return null;
        return new Promise((resolve, reject) => {
            let result;
            const tx = db.transaction(STORE, mode);
            const store = tx.objectStore(STORE);
            tx.oncomplete = () => resolve(result);
            tx.onerror = () => reject(tx.error || new Error("IndexedDB transaction failed"));
            tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted"));
            Promise.resolve(operation(store)).then((value) => { result = value; }).catch((error) => {
                try { tx.abort(); } catch (_) { /* already inactive */ }
                reject(error);
            });
        });
    }

    function payloadComplete(payload, orderName) {
        if (!payload || typeof payload !== "object") return false;
        if (String(payload.order_name || "").trim() !== orderName) return false;
        if (!payload.workspace || typeof payload.workspace !== "object") return false;
        if (payload.eligible === true && !Array.isArray(payload.workspace.sheets)) return false;
        if (payload.eligible === true && (!payload.manufacturing || !payload.manufacturing.snapshot || !Array.isArray(payload.manufacturing.pieces))) {
            return false;
        }
        return true;
    }

    function displayPayloadComplete(payload, orderName) {
        if (!payload || typeof payload !== "object") return false;
        if (String(payload.order_name || "").trim() !== orderName) return false;
        return Boolean(payload.workspace && typeof payload.workspace === "object");
    }

    function revisionToken(payload) {
        const workspace = (payload && payload.workspace) || {};
        const sheets = Array.isArray(payload && payload.sheet_revisions) ? payload.sheet_revisions : [];
        return [
            payload && payload.schema_version || 0,
            payload && payload.cutting_plan || workspace.cutting_plan || "",
            payload && payload.plan_revision || workspace.plan_revision || "",
            String(payload && payload.order_settings_revision || workspace.order_settings_revision || 0),
            sheets.map((row) => `${row.sheet_no}:${row.settings_revision}`).join(","),
            payload && payload.manufacturing && payload.manufacturing.schema_version || 0,
            payload && payload.plan_source_type || workspace.plan_source_type || "",
            payload && payload.engine_version || "cnc-local-1",
            catalogFingerprint((payload && payload.catalogs) || {}),
            manufacturingFingerprint(payload && payload.manufacturing),
        ].join("|");
    }

    function manufacturingFingerprint(manufacturing) {
        if (!manufacturing || typeof manufacturing !== "object") return "";
        try {
            return JSON.stringify({
                schema_version: manufacturing.schema_version || 0,
                pieces: manufacturing.pieces || [],
                sheets: manufacturing.sheets || {},
            });
        } catch (_) {
            return "";
        }
    }

    function workspaceFreshnessToken(workspace) {
        const sheets = Array.isArray(workspace && workspace.sheets) ? workspace.sheets : [];
        return [
            workspace && workspace.cutting_plan || "",
            workspace && workspace.plan_revision || "",
            String(workspace && workspace.order_settings_revision || 0),
            workspace && workspace.plan_source_type || "",
            sheets.map((sheet) => `${sheet.sheet_no}:${sheet.settings_revision || 0}`).join(","),
        ].join("|");
    }

    function catalogFingerprint(catalogs) {
        try { return JSON.stringify(catalogs || {}); }
        catch (_) { return ""; }
    }

    async function readRecord(orderName) {
        const current = scope();
        if (!current.scopeKey || !orderName) return null;
        return withStore("readonly", (store) => requestValue(store.get(recordKey(current.scopeKey, orderName))));
    }

    async function listRecords() {
        const current = scope();
        if (!current.scopeKey) return [];
        const rows = await withStore("readonly", (store) => {
            if (!store.indexNames.contains("scope_key")) return requestValue(store.getAll());
            return requestValue(store.index("scope_key").getAll(current.scopeKey));
        });
        return (Array.isArray(rows) ? rows : []).filter((row) => (
            row && row.order_name && row.order_name !== CATALOG_STORE_KEY && row.kind !== "draft"
        ));
    }

    async function readCatalogs() {
        const current = scope();
        if (!current.scopeKey) return null;
        return withStore("readonly", (store) => requestValue(store.get(catalogKey(current.scopeKey))));
    }

    async function storeCatalogs(catalogs) {
        const current = scope();
        if (!current.scopeKey || !catalogs) return;
        const fingerprint = catalogFingerprint(catalogs);
        const existing = await readCatalogs();
        if (existing && existing.fingerprint === fingerprint) return existing;
        const record = {
            cache_key: catalogKey(current.scopeKey),
            scope_key: current.scopeKey,
            site: current.site,
            user: current.user,
            factory: current.factory,
            order_name: CATALOG_STORE_KEY,
            catalogs,
            fingerprint,
            payload_size_bytes: bytesOf(catalogs),
            prepared_at: new Date().toISOString(),
        };
        await withStore("readwrite", (store) => { store.put(record); });
        return record;
    }

    async function deleteRecord(orderName) {
        const current = scope();
        if (!current.scopeKey || !orderName) return;
        generations.set(orderName, (generations.get(orderName) || 0) + 1);
        await withStore("readwrite", (store) => { store.delete(recordKey(current.scopeKey, orderName)); });
    }

    async function forgetOrder(orderName) {
        if (!orderName) {
            const rows = await listRecords();
            for (const row of rows) await deleteRecord(row.order_name);
            return;
        }
        await deleteRecord(String(orderName || "").trim());
    }

    async function officialOrder(orderName) {
        const api = cacheApi();
        if (!api || typeof api.readOfficial !== "function") return null;
        return api.readOfficial(orderName);
    }

    function snapshotWorkspace(official) {
        const payload = official && official.payload;
        const resources = payload && payload.resources;
        const completeness = payload && payload.completeness;
        if (!resources || completeness && completeness.operational_files === false) return null;
        const workspace = resources.operational_files;
        if (!workspace || typeof workspace !== "object") return null;
        return workspace;
    }

    function eligibleOrder(snapshot) {
        if (!permissionAllowed()) return false;
        const workspace = snapshotWorkspace({ payload: snapshot }) || (snapshot && snapshot.resources && snapshot.resources.operational_files);
        if (workspace && workspace.eligible === true) return true;
        const plans = snapshot && snapshot.resources && snapshot.resources.plan_workspace && snapshot.resources.plan_workspace.plans;
        const approved = plans && plans.approved;
        return Boolean(approved && approved.name);
    }

    async function storageWouldExceed(extraBytes, orderName) {
        const api = cacheApi();
        if (!api || typeof api.status !== "function") return false;
        const status = await api.status();
        const used = Number(status.total_cache_size || 0);
        const limit = Number(api.config && api.config.maxBytes) || (200 * 1024 * 1024);
        const rows = await listRecords();
        const catalogs = await readCatalogs();
        const extra = rows.reduce((sum, row) => sum + Number(row.payload_size_bytes || 0), 0)
            + Number(catalogs && catalogs.payload_size_bytes || 0);
        const existing = orderName ? rows.find((row) => row && row.order_name === orderName) : null;
        const previous = Number(existing && existing.payload_size_bytes || 0);
        return (used + extra - previous + extraBytes) > limit;
    }

    function serverCall(orderName) {
        const csrf = window.frappe && window.frappe.csrf_token;
        if (!csrf || typeof window.fetch !== "function") {
            return Promise.reject(Object.assign(new Error("Frappe RPC unavailable"), { code: "http_unavailable" }));
        }
        return window.fetch(`/api/method/${METHOD}`, {
            method: "POST",
            credentials: "same-origin",
            headers: {
                Accept: "application/json",
                "Content-Type": "application/json",
                "X-Frappe-CSRF-Token": csrf,
            },
            body: JSON.stringify({ order_name: orderName }),
        }).then(async (response) => {
            const status = Number(response.status || 0);
            let data = null;
            try { data = await response.json(); } catch (_) { data = null; }
            if (status === 401 || status === 403) {
                throw Object.assign(new Error("CNC operational projection denied"), {
                    httpStatus: status,
                    permission_denied: true,
                });
            }
            if (!response.ok || (data && data.exc)) {
                throw Object.assign(new Error("CNC operational projection failed"), {
                    httpStatus: status,
                    code: "http_failure",
                });
            }
            return data && data.message;
        });
    }

    function isPermissionDenial(error) {
        const status = Number(error && (error.httpStatus || error.status) || 0);
        if (status === 401 || status === 403) return true;
        const text = String((error && (error.exc_type || error.message)) || "").toLowerCase();
        return text.includes("permission") || text.includes("not permitted");
    }

    async function storeProjection(orderName, payload, extras = {}) {
        const current = scope();
        if (!current.scopeKey || !payloadComplete(payload, orderName)) {
            return { stored: false, reason: "incomplete_projection" };
        }
        const size = bytesOf(payload);
        if (await storageWouldExceed(size, orderName)) return { stored: false, reason: "storage_limit" };
        const existing = await readRecord(orderName);
        if (
            existing
            && extras.generation != null
            && Number(existing.generation || 0) !== Number(extras.generation)
        ) {
            return { stored: false, reason: "stale_generation" };
        }
        if (existing && existing.prepared_at && extras.prepared_at && existing.prepared_at > extras.prepared_at) {
            return { stored: false, reason: "older_response" };
        }
        const official = await officialOrder(orderName);
        const fingerprint = official && official.metadata && official.metadata.permission_fingerprint;
        const record = {
            cache_key: recordKey(current.scopeKey, orderName),
            scope_key: current.scopeKey,
            site: current.site,
            user: current.user,
            factory: current.factory,
            order_name: orderName,
            plan_name: String(payload.cutting_plan || ""),
            payload,
            payload_size_bytes: size,
            revision_token: revisionToken(payload),
            cutting_plan: String(payload.cutting_plan || ""),
            plan_revision: payload.plan_revision,
            order_settings_revision: Number(payload.order_settings_revision || 0),
            permission_fingerprint: fingerprint || extras.permission_fingerprint || null,
            assets_token: currentAssetToken(),
            prepared_at: extras.prepared_at || new Date().toISOString(),
            generation: Number(existing && existing.generation || 0),
            permission_invalidated: false,
        };
        await withStore("readwrite", (store) => { store.put(record); });
        if (payload.catalogs) await storeCatalogs(payload.catalogs);
        retries.delete(orderName);
        return { stored: true, record };
    }

    function scheduleRetry(orderName) {
        const current = retries.get(orderName) || { count: 0 };
        current.count += 1;
        const delay = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * (2 ** Math.min(current.count, 8)))
            + Math.floor(Math.random() * 1000);
        current.next_retry_at = new Date(Date.now() + delay).toISOString();
        retries.set(orderName, current);
        lastPrepare = { ...lastPrepare, next_retry_at: current.next_retry_at };
        if (retryTimer) return;
        retryTimer = window.setTimeout(() => {
            retryTimer = null;
            queueOrder(orderName);
            drainQueue();
        }, delay);
    }

    async function prepareOrder(orderName, extras = {}) {
        const name = String(orderName || "").trim();
        if (!name) return { stored: false, reason: "missing_order" };
        if (paused) {
            lastPrepare = { state: "paused", order_name: name, error: "offline", next_retry_at: null, at: new Date().toISOString() };
            return { stored: false, reason: "offline" };
        }
        if (!permissionAllowed()) {
            await deleteRecord(name);
            return { stored: false, reason: "permission_denied" };
        }
        const official = await officialOrder(name);
        if (!official || !official.payload) return { stored: false, reason: "order_not_cached" };
        if (official.metadata && official.metadata.permission_invalidated) {
            await deleteRecord(name);
            return { stored: false, reason: "order_permission_invalidated" };
        }
        if (!eligibleOrder(official.payload) && extras.requireEligible !== false) {
            const workspace = snapshotWorkspace(official);
            if (workspace && workspace.eligible === false) {
                return { stored: false, reason: "not_eligible" };
            }
        }
        const existing = await readRecord(name);
        const snapshot = snapshotWorkspace(official);
        if (
            existing
            && existing.permission_invalidated !== true
            && payloadComplete(existing.payload, name)
            && existing.assets_token === currentAssetToken()
            && snapshot
            && workspaceFreshnessToken(existing.payload.workspace || {}) === workspaceFreshnessToken(snapshot)
            && extras.force !== true
        ) {
            return { stored: true, skipped: true, reason: "unchanged_revision" };
        }
        const retry = retries.get(name);
        if (retry && retry.next_retry_at && Date.parse(retry.next_retry_at) > Date.now() && extras.force !== true) {
            return { stored: false, skipped: true, reason: "retry_scheduled", next_retry_at: retry.next_retry_at };
        }
        const generation = (generations.get(name) || 0) + 1;
        generations.set(name, generation);
        inflight.set(name, generation);
        lastPrepare = { state: "running", order_name: name, error: null, next_retry_at: null, at: new Date().toISOString() };
        const startedAt = new Date().toISOString();
        try {
            const payload = await serverCall(name);
            if (inflight.get(name) !== generation) return { stored: false, reason: "stale_response" };
            const result = await storeProjection(name, payload, {
                generation: existing ? existing.generation : 0,
                prepared_at: startedAt,
            });
            lastPrepare = {
                state: result.stored ? "ready" : "rejected",
                order_name: name,
                error: result.stored ? null : result.reason,
                next_retry_at: null,
                at: new Date().toISOString(),
            };
            return result;
        } catch (error) {
            if (isPermissionDenial(error)) {
                await deleteRecord(name);
                lastPrepare = { state: "denied", order_name: name, error: "permission_denied", next_retry_at: null, at: new Date().toISOString() };
                return { stored: false, reason: "permission_denied" };
            }
            const failedError = String(error && error.message || error);
            scheduleRetry(name);
            lastPrepare = {
                state: "failed",
                order_name: name,
                error: failedError,
                next_retry_at: retries.get(name) && retries.get(name).next_retry_at,
                at: new Date().toISOString(),
            };
            return { stored: false, reason: "prepare_failed", error: failedError };
        } finally {
            if (inflight.get(name) === generation) inflight.delete(name);
        }
    }

    async function queueOrder(orderName) {
        const name = String(orderName || "").trim();
        if (!name || queued.has(name)) return;
        queued.add(name);
        const current = window.frappe && typeof frappe.get_route === "function" ? frappe.get_route() : [];
        const currentOrder = currentOrderName(current);
        if (currentOrder && name === currentOrder) queue.unshift(name);
        else queue.push(name);
        drainQueue();
    }

    function currentOrderName(route) {
        const current = route || (window.frappe && typeof frappe.get_route === "function" ? frappe.get_route() : []);
        if (!current || !current.length) return "";
        if (current[0] === "Form" && current[1] === "Door Cutting Order") return String(current[2] || "").trim();
        if (current[0] === "cnc-sheet-settings" || current[0] === "cnc-order-settings") {
            return String(current[1] || "").trim();
        }
        return "";
    }

    async function queueStoredOrders() {
        const api = cacheApi();
        if (!api || typeof api.list !== "function") return;
        const rows = await api.list();
        const current = currentOrderName();
        const names = rows
            .filter((row) => row && row.payload_present && !row.permission_invalidated)
            .map((row) => row.name)
            .sort((left, right) => (left === current ? -1 : right === current ? 1 : 0));
        names.forEach((name) => { queueOrder(name); });
    }

    async function drainQueue() {
        if (draining) return;
        draining = true;
        try {
            while (queue.length) {
                if (paused) break;
                const orderName = queue.shift();
                queued.delete(orderName);
                await prepareOrder(orderName);
            }
        } finally {
            draining = false;
            if (queue.length && !paused) drainQueue();
        }
    }

    function pause() {
        paused = true;
        lastPrepare = { ...lastPrepare, state: lastPrepare.state === "running" ? "paused" : lastPrepare.state };
    }

    function resume() {
        paused = false;
        queueStoredOrders().catch(() => {});
        drainQueue();
    }

    async function refreshAssetReadiness() {
        const token = currentDisplayAssetToken();
        preparedAssetsToken = token;
        if (!token) {
            assetsReady = false;
            assetsReason = "operational_files_asset_list_unavailable";
            return false;
        }
        if (!window.caches) {
            assetsReady = false;
            assetsReason = "cache_storage_unavailable";
            return false;
        }
        try {
            const cacheName = window.AlmdinaDcoOffline?.cacheName || "almdina-dco-runtime-v4";
            const cache = await caches.open(cacheName);
            const assets = token.split("|").filter(Boolean);
            const matches = await Promise.all(assets.map(async (asset) => {
                if (await cache.match(asset)) return true;
                const routeApi = window.AlmdinaDcoOfflineRoute;
                if (!routeApi || typeof routeApi.selectCompatibleCachedAssetUrl !== "function") return false;
                const keys = await cache.keys();
                const cachedUrls = keys.map((entry) => (entry && entry.url) || String(entry || ""));
                const selected = routeApi.selectCompatibleCachedAssetUrl(asset, cachedUrls, window.location.origin);
                return Boolean(selected && await cache.match(selected));
            }));
            assetsReady = matches.length > 0 && matches.every(Boolean);
            assetsReason = assetsReady ? null : "operational_files_assets_not_cached";
            const pages = window.AlmdinaDcoOffline?.operationalFilesPages?.() || [];
            const routeApi = window.AlmdinaDcoOfflineRoute;
            const current = scope();
            if (!pages.length || !routeApi?.pageDocKey) {
                pagesReady = false;
                pagesReason = "operational_files_page_list_unavailable";
            } else {
                const pageMatches = await Promise.all(pages.map((pageName) => (
                    cache.match(routeApi.pageDocKey(current.site, current.user, pageName))
                )));
                pagesReady = pageMatches.every(Boolean);
                pagesReason = pagesReady ? null : "operational_files_pages_not_cached";
            }
            return assetsReady && pagesReady;
        } catch (_) {
            assetsReady = false;
            assetsReason = "operational_files_assets_unreadable";
            pagesReady = false;
            pagesReason = "operational_files_pages_unreadable";
            return false;
        }
    }

    async function inspect(orderName, sheetNo) {
        const name = String(orderName || "").trim();
        const row = await readRecord(name);
        const official = await officialOrder(name);
        const snapshot = snapshotWorkspace(official);
        if (!row && !snapshot) return { stored: false, reason: "not_prepared" };
        const payload = row && row.payload;
        const workspace = (payload && payload.workspace) || snapshot;
        const sheets = Array.isArray(workspace && workspace.sheets) ? workspace.sheets : [];
        const sheet = sheetNo == null || sheetNo === ""
            ? null
            : sheets.find((item) => Number(item.sheet_no) === Number(sheetNo)) || null;
        return {
            stored: Boolean(row),
            snapshot_workspace: Boolean(snapshot),
            order_name: name,
            plan_name: row ? row.plan_name : (workspace && workspace.cutting_plan) || "",
            bytes: row ? row.payload_size_bytes : 0,
            cutting_plan: workspace && workspace.cutting_plan,
            plan_revision: workspace && workspace.plan_revision,
            order_settings_revision: payload ? payload.order_settings_revision : workspace && workspace.order_settings_revision,
            permission_invalidated: Boolean(row && row.permission_invalidated),
            complete: payload ? payloadComplete(payload, name) : Boolean(snapshot),
            sheets: sheets.map((item) => Number(item.sheet_no)),
            sheet: sheet ? {
                sheet_no: sheet.sheet_no,
                settings_revision: sheet.settings_revision,
                operation_defaults_initialized: sheet.operation_defaults_initialized,
                ready: true,
            } : (sheetNo ? { sheet_no: Number(sheetNo), ready: false, reason: "sheet_not_prepared" } : null),
            missing: missingReasons(row, official, workspace, sheetNo),
        };
    }

    function missingReasons(row, official, workspace, sheetNo) {
        const reasons = [];
        if (!official || !official.payload) reasons.push("order_not_cached");
        if (!permissionAllowed()) reasons.push("view_cnc_operational_files_denied");
        if (!row) reasons.push("operational_projection_not_prepared");
        if (row && !payloadComplete(row.payload, row.order_name)) reasons.push("operational_projection_incomplete");
        if (!workspace) reasons.push("operational_workspace_missing");
        if (workspace && workspace.eligible === false) reasons.push("approved_plan_missing");
        if (workspace && !workspace.layout) reasons.push("board_layout_missing");
        if (sheetNo != null && sheetNo !== "") {
            const sheets = Array.isArray(workspace && workspace.sheets) ? workspace.sheets : [];
            if (!sheets.some((item) => Number(item.sheet_no) === Number(sheetNo))) reasons.push("sheet_not_prepared");
        }
        if (row && row.payload && row.payload.eligible && !row.payload.order_settings) {
            reasons.push("order_settings_missing");
        }
        if (row && row.payload && row.payload.eligible && !row.payload.manufacturing) {
            reasons.push("manufacturing_inputs_missing");
        }
        return reasons;
    }

    function prioritizeEnginePrepare() {
        try {
            if (window.AlmdinaDcoOffline && typeof window.AlmdinaDcoOffline.prioritizeEnginePrepare === "function") {
                window.AlmdinaDcoOffline.prioritizeEnginePrepare();
            }
        } catch (_) { /* engine prepare stays on the background schedule if the boost hook is unavailable */ }
    }

    async function readForOpen(orderName, sheetNo, options = {}) {
        prioritizeEnginePrepare();
        const name = String(orderName || "").trim();
        const reasons = [];
        const requirePages = options.requirePages !== false;
        await refreshReachability();
        const context = cacheApi()?.offlineContextStatus ? await cacheApi().offlineContextStatus() : { valid: false, reason: "official_cache_unavailable" };
        if (!context.valid) reasons.push(context.reason || "offline_context_invalid");
        if (!permissionAllowed()) reasons.push("view_cnc_operational_files_denied");
        await refreshAssetReadiness();
        if (!assetsReady) reasons.push(assetsReason || "operational_files_assets_not_ready");
        if (requirePages && !pagesReady) reasons.push(pagesReason || "operational_files_pages_not_ready");
        const official = await officialOrder(name);
        if (!official || !official.payload) reasons.push("order_not_cached");
        if (official && official.metadata && official.metadata.permission_invalidated) reasons.push("order_permission_invalidated");
        const row = await readRecord(name);
        const snapshot = snapshotWorkspace(official);
        const payload = row && displayPayloadComplete(row.payload, name) ? row.payload : null;
        const workspace = (payload && payload.workspace) || snapshot;
        if (!payload && !snapshot) reasons.push("operational_projection_not_prepared");
        if (row && row.permission_invalidated) reasons.push("projection_permission_invalidated");
        if (row && official && official.metadata && row.permission_fingerprint
            && official.metadata.permission_fingerprint
            && row.permission_fingerprint !== official.metadata.permission_fingerprint) {
            reasons.push("permission_fingerprint_mismatch");
        }
        // Displaying the stored workspace only needs the display bundle. The
        // full engine token is checked by calculation paths, not by opening
        // the operational-files tab.
        if (sheetNo != null && sheetNo !== "") {
            const sheets = Array.isArray(workspace && workspace.sheets) ? workspace.sheets : [];
            if (!sheets.some((item) => Number(item.sheet_no) === Number(sheetNo))) reasons.push("sheet_not_prepared");
        }
        const ready = reasons.length === 0 && Boolean(workspace);
        return {
            ready,
            reasons,
            payload: ready ? (payload || {
                order_name: name,
                eligible: Boolean(workspace && workspace.eligible),
                workspace,
                order_settings: null,
                catalogs: (await readCatalogs() || {}).catalogs || null,
            }) : null,
            workspace: ready ? workspace : null,
            order_settings: ready && payload ? payload.order_settings : null,
            source: payload ? "projection" : (snapshot ? "snapshot" : null),
            revision_token: row ? row.revision_token : "",
            prepared_at: row ? row.prepared_at : null,
            calculation_ready: Boolean(
                ready
                && payload
                && payload.manufacturing
                && payload.manufacturing.snapshot
                && payload.manufacturing.pieces
                && row
                && row.assets_token === currentAssetToken()
            ),
        };
    }

    async function readStoredPayload(orderName) {
        const local = await readForOpen(orderName, null, { requirePages: false });
        return local.ready ? local.payload : null;
    }

    async function readWorkspace(orderName) {
        const local = await readForOpen(orderName, null, { requirePages: false });
        if (local.ready && local.workspace) {
            return { message: local.workspace, source: "local", reasons: [] };
        }
        return { message: null, source: null, reasons: local.reasons };
    }

    async function readOrderSettings(orderName) {
        const local = await readForOpen(orderName, null, { requirePages: true });
        if (local.ready && local.order_settings) {
            return { payload: local.order_settings, source: "local", reasons: [] };
        }
        if (local.ready && local.workspace && !local.workspace.eligible) {
            return { payload: null, source: "local", reasons: ["approved_plan_missing"] };
        }
        return { payload: null, source: null, reasons: local.reasons.concat(local.order_settings ? [] : ["order_settings_missing"]) };
    }

    function missingMessage(reasons) {
        const labels = {
            order_not_cached: translate("The order is not stored on this device."),
            operational_projection_not_prepared: translate("Operational files data is not prepared on this device."),
            operational_workspace_missing: translate("Operational files workspace data is missing."),
            manufacturing_inputs_missing: translate("Manufacturing geometry for operational files is not prepared on this device."),
            order_settings_missing: translate("Order operational settings are not prepared on this device."),
            board_layout_missing: translate("Approved board layout is not available locally."),
            sheet_not_prepared: translate("This sheet is not prepared on this device."),
            operational_files_assets_not_cached: translate("Operational files interface files are not prepared."),
            operational_files_pages_not_cached: translate("Operational files page definitions are not prepared."),
            view_cnc_operational_files_denied: translate("You do not have permission to view operational files."),
            approved_plan_missing: translate("This order has no approved cutting plan stored locally."),
            offline_context_invalid: translate("The local access context is not valid."),
        };
        const unique = [...new Set((reasons || []).filter(Boolean))];
        if (!unique.length) return translate("Operational files are not available in the local copy.");
        return unique.map((reason) => labels[reason] || reason).join(" ");
    }

    function localEngineReady() {
        const engine = window.AlmdinaCncLocalEngine;
        return Boolean(engine && typeof engine.isReady === "function" && engine.isReady());
    }

    function requiresServer(action) {
        if (!networkUnavailable() && !preferLocalEngine) return false;
        if (localEngineReady() && action !== "official_save") return false;
        const message = localEngineReady()
            ? translate("Official save needs an internet connection. Local edits stay on this device.")
            : translate("The local operational-file engine is not ready.");
        if (window.frappe && typeof frappe.msgprint === "function") {
            frappe.msgprint({
                message,
                indicator: "orange",
                title: translate(localEngineReady() ? "Saved locally" : "Local engine not ready"),
            });
        }
        return true;
    }

    async function saveDraft(orderName, sheetNo, draft) {
        const current = scope();
        const name = String(orderName || "").trim();
        if (!current.scopeKey || !name || sheetNo == null || sheetNo === "") return null;
        const savedAt = new Date().toISOString();
        const existing = await readDraft(name, sheetNo);
        if (existing && existing.saved_at && existing.saved_at > savedAt) return existing;
        if (existing && existing.draft && existing.draft.local_revision
            && draft && draft.local_revision != null
            && Number(existing.draft.local_revision) > Number(draft.local_revision)) {
            return existing;
        }
        const record = {
            cache_key: draftKey(current.scopeKey, name, sheetNo),
            scope_key: current.scopeKey,
            site: current.site,
            user: current.user,
            factory: current.factory,
            order_name: name,
            sheet_no: Number(sheetNo),
            kind: "draft",
            draft: draft || {},
            saved_at: savedAt,
        };
        await withStore("readwrite", (store) => { store.put(record); });
        return record;
    }

    async function readDraft(orderName, sheetNo) {
        const current = scope();
        const name = String(orderName || "").trim();
        if (!current.scopeKey || !name || sheetNo == null || sheetNo === "") return null;
        const row = await withStore("readonly", (store) => requestValue(store.get(draftKey(current.scopeKey, name, sheetNo))));
        return row && row.kind === "draft" ? row : null;
    }

    async function clearDraft(orderName, sheetNo) {
        const current = scope();
        const name = String(orderName || "").trim();
        if (!current.scopeKey || !name) return;
        if (sheetNo == null || sheetNo === "") {
            const rows = await withStore("readonly", (store) => requestValue(store.getAll()));
            const keys = (Array.isArray(rows) ? rows : [])
                .filter((row) => (
                    row
                    && row.kind === "draft"
                    && row.order_name === name
                    && row.scope_key === current.scopeKey
                ))
                .map((row) => row.cache_key);
            if (!keys.length) return;
            await withStore("readwrite", (store) => { keys.forEach((key) => store.delete(key)); });
            return;
        }
        await withStore("readwrite", (store) => { store.delete(draftKey(current.scopeKey, name, sheetNo)); });
    }

    function noteOpen(details) {
        lastOpen = {
            source: details && details.source || lastOpen.source,
            order_name: details && details.order_name || lastOpen.order_name,
            sheet_no: details && details.sheet_no != null ? details.sheet_no : lastOpen.sheet_no,
            open_ms: details && details.open_ms != null ? Number(details.open_ms) : lastOpen.open_ms,
            sheet_open_ms: details && details.sheet_open_ms != null ? Number(details.sheet_open_ms) : lastOpen.sheet_open_ms,
            at: new Date().toISOString(),
        };
    }

    async function diagnostics() {
        await refreshAssetReadiness();
        const rows = await listRecords().catch(() => []);
        const catalogs = await readCatalogs().catch(() => null);
        const api = cacheApi();
        const listed = api && typeof api.list === "function" ? await api.list().catch(() => []) : [];
        const eligible = [];
        for (const row of listed) {
            if (!row || !row.payload_present || row.permission_invalidated) continue;
            const official = await officialOrder(row.name);
            if (official && eligibleOrder(official.payload)) eligible.push(row.name);
        }
        const prepared = rows.filter((row) => row && row.permission_invalidated !== true && payloadComplete(row.payload, row.order_name));
        const pendingNames = queue.slice();
        const failed = [...retries.entries()].map(([order_name, info]) => ({
            order_name,
            attempts: info.count,
            next_retry_at: info.next_retry_at,
        }));
        const bytes = rows.reduce((sum, row) => sum + Number(row.payload_size_bytes || 0), 0)
            + Number(catalogs && catalogs.payload_size_bytes || 0);
        return {
            resources_ready: assetsReady && pagesReady,
            assets_ready: assetsReady,
            assets_reason: assetsReason,
            pages_ready: pagesReady,
            pages_reason: pagesReason,
            assets_token: preparedAssetsToken,
            eligible_orders: eligible.length,
            prepared_orders: prepared.length,
            pending_orders: pendingNames.length,
            failed_orders: failed.length,
            stored_bytes: bytes,
            catalog_fingerprint: catalogs && catalogs.fingerprint || "",
            background: {
                paused,
                draining,
                queued: pendingNames,
                inflight: [...inflight.keys()],
                last_prepare: lastPrepare,
                retries: failed,
            },
            last_open: lastOpen,
            prefer_local_engine: preferLocalEngine,
            engine: window.AlmdinaCncLocalEngine && typeof window.AlmdinaCncLocalEngine.diagnostics === "function"
                ? window.AlmdinaCncLocalEngine.diagnostics()
                : { ready: false, reason: "engine_script_not_loaded" },
            orders: rows.map((row) => ({
                order_name: row.order_name,
                plan_name: row.plan_name,
                cutting_plan: row.cutting_plan,
                plan_revision: row.plan_revision,
                order_settings_revision: row.order_settings_revision,
                bytes: row.payload_size_bytes,
                prepared_at: row.prepared_at,
                complete: payloadComplete(row.payload, row.order_name),
            })),
        };
    }

    const api = {
        queueOrder,
        queueStoredOrders,
        forgetOrder,
        pause,
        resume,
        inspect,
        readForOpen,
        readStoredPayload,
        readWorkspace,
        readOrderSettings,
        diagnostics,
        missingMessage,
        requiresServer,
        networkUnavailable,
        localEngineReady,
        saveDraft,
        readDraft,
        clearDraft,
        noteOpen,
        prepareOrder,
        storePayload: (orderName, payload) => storeProjection(
            String(orderName || "").trim(),
            payload,
            { prepared_at: new Date().toISOString() },
        ),
        payloadComplete,
        revisionToken,
        permissionAllowed,
        get preferLocalEngine() { return preferLocalEngine; },
        set preferLocalEngine(value) { preferLocalEngine = Boolean(value); },
    };

    window.AlmdinaCncOperationalOffline = api;
    if (cacheApi() && typeof cacheApi().registerOperationalFiles === "function") {
        cacheApi().registerOperationalFiles(api);
    }
    if (typeof window.addEventListener === "function") {
        window.addEventListener("online", () => {
            const cache = cacheApi();
            const settle = (reachable) => {
                if (reachable !== false) preferLocalEngine = false;
            };
            refreshReachability().then((reachable) => settle(reachable)).catch(() => settle(navigator.onLine !== false));
        });
    }
})();
