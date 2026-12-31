(() => {
    "use strict";

    const namespace = window.almdina = window.almdina || {};
    if (namespace.dcoCache) return;

    const PROJECTION_VERSION = 5;
    const CONFIG = Object.freeze({
        projectionVersion: PROJECTION_VERSION,
        maxOrders: 100,
        maxBytes: 200 * 1024 * 1024,
        retentionMs: 7 * 24 * 60 * 60 * 1000,
        batchSize: 5,
        concurrency: 1,
        checkIntervalMs: 60 * 1000,
        retryBaseMs: 2000,
        retryMaxMs: 5 * 60 * 1000,
    });
    const DB_NAME = "almdina_erp_dco_order_cache";
    const DB_VERSION = 7;
    const STORE = "official_orders";
    const META_STORE = "official_order_metadata";
    const PAYLOAD_STORE = "official_order_payloads";
    const INVALIDATION_STORE = "official_order_invalidations";
    const FILE_STORE = "official_dxf_files";
    const BOARD_EDITOR_STORE = "official_board_editor_projections";
    const CNC_OPERATIONAL_STORE = "official_cnc_operational_projections";
    const SCOPE_TOMBSTONE_NAME = "__scope__";
    const OFFLINE_CONTEXT_NAME = "__offline_access_context__";
    const OFFLINE_ACTIVE_CONTEXT_NAME = "__offline_active_context__";
    const API = "almdina_erp.almdina_erp.services.door_cutting_order_cache_service.";
    const DOCTYPE = "Door Cutting Order";

    let enabled = false;
    let paused = false;
    let dbPromise = null;
    const invalidation = new Map();
    const tombstones = new Map();
    const inflight = new Map();
    let runtimeEpoch = 0;
    let lastVersionCheck = null;
    let activeFetches = 0;
    let pending = new Map();
    const earlyRealtime = new Set();
    let retryCount = 0;
    let nextRetryAt = null;
    let lastErrorCode = null;
    let listenersInstalled = false;
    let listenerCleanup = [];
    let periodicTimer = null;
    let realtimeTimer = null;
    let leadershipTimer = null;
    let lifecycleBound = false;
    let autoInitContextKey = null;
    let autoInitPromise = null;
    let autoInitRetryTimer = null;
    let autoInitRetryCount = 0;
    let enableInFlight = null;
    let activeScopeKey = null;
    let online = navigator.onLine !== false;
    let httpReachable = null;
    let permissionDenied = false;
    const localEnableWaiters = [];
    function setHttpReachable(value) {
        const next = value === true;
        const becameReachable = next && httpReachable !== true;
        httpReachable = next;
        if (becameReachable && typeof window.dispatchEvent === "function") {
            window.dispatchEvent(new CustomEvent("almdina:dco-server-reachable", {
                detail: { http_reachable: true, browser_network: online },
            }));
        }
    }
    function notifyLocallyEnabled() {
        const waiters = localEnableWaiters.splice(0, localEnableWaiters.length);
        waiters.forEach((resolve) => {
            try { resolve(true); } catch (_) { /* waiter errors must not block cache enable */ }
        });
    }
    function whenLocallyEnabled(timeoutMs = 5000) {
        if (enabled) return Promise.resolve(true);
        const waitMs = Math.max(0, Number(timeoutMs) || 0);
        return new Promise((resolve) => {
            let settled = false;
            const finish = (value) => {
                if (settled) return;
                settled = true;
                resolve(value);
            };
            localEnableWaiters.push(() => finish(true));
            if (waitMs) {
                setTimeout(() => finish(enabled === true), waitMs);
            } else {
                finish(enabled === true);
            }
        });
    }
    const scopeGenerations = new Map();
    const metrics = { http_requests: 0, fetched_orders: 0, stored_orders: 0, unchanged_orders: 0, realtime_events: 0, coalesced_events: 0, rejected_old_responses: 0, storage_rejections: {}, retries: 0, fetched_bytes: 0 };
    let formOpenAdapter = null;
    let boardEditorAdapter = null;
    let operationalFilesAdapter = null;
    const tabId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const leaseKey = () => `almdina:dco-cache-leader:${scopeKey()}`;
    const leaseMs = 15000;
    let leader = false;
    const openOrders = new Set();
    const persistedFlagKey = () => `almdina:dco-cache-enabled:${scopeKey()}`;
    const disabledFlagKey = () => `almdina:dco-cache-disabled:${scopeKey()}`;
    const permissionDeniedKey = () => `almdina:dco-cache-permission-denied:${scopeKey()}`;

    const scope = () => ({
        site: String(window.frappe && window.frappe.boot && (window.frappe.boot.sitename || window.frappe.boot.site || window.frappe.boot.site_name) || "").trim(),
        user: String(window.frappe && window.frappe.session && window.frappe.session.user || "").trim(),
    });
    const scopeKey = () => {
        const current = scope();
        return `${encodeURIComponent(current.site)}::${encodeURIComponent(current.user)}`;
    };
    const runtimeReady = () => Boolean(scope().site && authenticated());
    const currentOrderName = () => {
        const route = window.frappe && typeof window.frappe.get_route === "function" ? window.frappe.get_route() : [];
        return route && route[0] === "Form" && route[1] === DOCTYPE ? String(route[2] || "").trim() : "";
    };
    const now = () => Date.now();
    const bytesOf = (value) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
    const validModified = (value) => typeof value === "string" && value.trim().length > 0;
    const recordStorageRejection = (reason) => {
        const key = String(reason || "unknown");
        metrics.storage_rejections[key] = Number(metrics.storage_rejections[key] || 0) + 1;
        if (key === "older_response") metrics.rejected_old_responses += 1;
    };
    const generationFor = (name) => Number(invalidation.get(name) || 0);
    const contextSnapshot = (requiresLeader = false) => ({ scopeKey: scopeKey(), site: scope().site, user: scope().user, epoch: runtimeEpoch, requiresLeader, scopeGeneration: Number(scopeGenerations.get(scopeKey()) || 0) });
    const authenticated = () => Boolean(scope().user && scope().user !== "Guest");
    const backoffActive = () => Boolean(nextRetryAt && now() < nextRetryAt);
    const contextValid = (context) => {
        if (!enabled || !context || context.epoch !== runtimeEpoch || context.scopeKey !== scopeKey() || !context.user || context.user === "Guest") return false;
        if (!context.requiresLeader) return true;
        if (!leader) return false;
        try {
            const lease = JSON.parse(window.localStorage.getItem(leaseKey()) || "null");
            return Boolean(lease && lease.tab_id === tabId && Number(lease.expires_at || 0) > now());
        } catch (_) { return true; }
    };
    function setPermissionDenied(value) {
        permissionDenied = Boolean(value);
        try {
            if (permissionDenied) window.localStorage.setItem(permissionDeniedKey(), "1");
            else window.localStorage.removeItem(permissionDeniedKey());
        } catch (_) { /* localStorage is best effort; IndexedDB remains authoritative */ }
    }
    function restorePermissionDenied() {
        try { permissionDenied = window.localStorage.getItem(permissionDeniedKey()) === "1"; }
        catch (_) { permissionDenied = false; }
    }
    function syncPermissionDeniedFromStorage(value) {
        if (value === undefined) { restorePermissionDenied(); return; }
        permissionDenied = value === "1";
    }
    function explicitlyDisabled() {
        try { return window.localStorage.getItem(disabledFlagKey()) === "1"; }
        catch (_) { return false; }
    }
    function activateFormOpen() {
        const adapter = formOpenAdapter;
        if (!adapter || typeof adapter.configure !== "function" || adapter.isExplicitlyDisabled?.()) return;
        Promise.resolve(adapter.configure({ enabled: true, fromCache: true, syncCache: false })).catch(() => {});
    }
    function claimLeadership() {
        try {
            const key = leaseKey();
            const current = JSON.parse(window.localStorage.getItem(key) || "null");
            if (!current || Number(current.expires_at || 0) <= now() || current.tab_id === tabId) {
                window.localStorage.setItem(key, JSON.stringify({ tab_id: tabId, expires_at: now() + leaseMs }));
                leader = true;
                syncPermissionDeniedFromStorage();
                return true;
            }
        } catch (_) {
            // Storage access can be blocked in private browsing; single-tab
            // operation remains safe and the current coordinator proceeds.
            leader = true;
            syncPermissionDeniedFromStorage();
            return true;
        }
        leader = false;
        return false;
    }
    const apiCall = (method, args = {}) => new Promise((resolve, reject) => {
        metrics.http_requests += 1;
        if (!window.frappe || typeof window.frappe.call !== "function") {
            setHttpReachable(false);
            reject(Object.assign(new Error("Frappe RPC unavailable"), { code: "http_unavailable" }));
            return;
        }
        window.frappe.call({ method: API + method, args, callback: (response) => {
            if (response && response.exc) {
                // A raw 403/PermissionError is not proof that DCO read access
                // was revoked. Only the server's explicit scope_denied result
                // below is allowed to trigger destructive cache invalidation.
                setHttpReachable(false);
                reject(Object.assign(new Error("Frappe RPC failed"), { code: "http_failure", authorization_unknown: true }));
                return;
            }
            setHttpReachable(true);
            resolve(response && response.message);
        }, error: () => { setHttpReachable(false); reject(Object.assign(new Error("Frappe RPC failed"), { code: "http_failure", authorization_unknown: true })); } });
    });

    function openDb() {
        if (dbPromise) return dbPromise;
        if (!window.indexedDB) return Promise.reject(Object.assign(new Error("IndexedDB unavailable"), { code: "api_unavailable" }));
        dbPromise = new Promise((resolve, reject) => {
            const request = window.indexedDB.open(DB_NAME, DB_VERSION);
            request.onupgradeneeded = (event) => {
                const db = request.result;
                const tx = request.transaction;
                // Official cache payloads are disposable.  Version 1 and 2
                // projections predate field-level permission enforcement, so
                // never migrate their data into the trusted stores.
                if (event.oldVersion < 3) {
                    [STORE, META_STORE, PAYLOAD_STORE, INVALIDATION_STORE].forEach((name) => {
                        if (db.objectStoreNames.contains(name)) db.deleteObjectStore(name);
                    });
                } else if (db.objectStoreNames.contains(STORE)) {
                    // Version 3 could have been opened by an older build that
                    // retained the legacy combined store. It is never trusted.
                    db.deleteObjectStore(STORE);
                }
                const meta = db.objectStoreNames.contains(META_STORE)
                    ? tx.objectStore(META_STORE)
                    : db.createObjectStore(META_STORE, { keyPath: "cache_key" });
                if (!db.objectStoreNames.contains(PAYLOAD_STORE)) db.createObjectStore(PAYLOAD_STORE, { keyPath: "cache_key" });
                const invalidations = db.objectStoreNames.contains(INVALIDATION_STORE)
                    ? tx.objectStore(INVALIDATION_STORE)
                    : db.createObjectStore(INVALIDATION_STORE, { keyPath: "cache_key" });
                if (!meta.indexNames.contains("scope_key")) meta.createIndex("scope_key", "scope_key");
                if (!meta.indexNames.contains("last_accessed_at")) meta.createIndex("last_accessed_at", "last_accessed_at");
                if (!invalidations.indexNames.contains("scope_key")) invalidations.createIndex("scope_key", "scope_key");
                const payloads = tx.objectStore(PAYLOAD_STORE);
                if (!payloads.indexNames.contains("scope_key")) payloads.createIndex("scope_key", "scope_key");
                const files = db.objectStoreNames.contains(FILE_STORE)
                    ? tx.objectStore(FILE_STORE)
                    : db.createObjectStore(FILE_STORE, { keyPath: "cache_key" });
                if (!files.indexNames.contains("scope_key")) files.createIndex("scope_key", "scope_key");
                if (!files.indexNames.contains("order_name")) files.createIndex("order_name", "order_name");
                const editor = db.objectStoreNames.contains(BOARD_EDITOR_STORE)
                    ? tx.objectStore(BOARD_EDITOR_STORE)
                    : db.createObjectStore(BOARD_EDITOR_STORE, { keyPath: "cache_key" });
                if (!editor.indexNames.contains("scope_key")) editor.createIndex("scope_key", "scope_key");
                if (!editor.indexNames.contains("order_name")) editor.createIndex("order_name", "order_name");
                const operational = db.objectStoreNames.contains(CNC_OPERATIONAL_STORE)
                    ? tx.objectStore(CNC_OPERATIONAL_STORE)
                    : db.createObjectStore(CNC_OPERATIONAL_STORE, { keyPath: "cache_key" });
                if (!operational.indexNames.contains("scope_key")) operational.createIndex("scope_key", "scope_key");
                if (!operational.indexNames.contains("order_name")) operational.createIndex("order_name", "order_name");
            };
            request.onsuccess = () => {
                const db = request.result;
                db.onversionchange = () => { db.close(); dbPromise = null; };
                resolve(db);
            };
            request.onerror = () => { dbPromise = null; reject(Object.assign(new Error("IndexedDB open failed"), { code: "open_failure" })); };
            request.onblocked = () => { dbPromise = null; reject(Object.assign(new Error("IndexedDB upgrade blocked"), { code: "open_blocked" })); };
        });
        return dbPromise;
    }

    function transaction(storeNames, mode, operation) {
        return openDb().then((db) => new Promise((resolve, reject) => {
            let result;
            let settled = false;
            let tx;
            try { tx = db.transaction(storeNames, mode); } catch (error) { reject(error); return; }
            const stores = Object.fromEntries(storeNames.map((name) => [name, tx.objectStore(name)]));
            tx.oncomplete = () => settled ? resolve(result) : reject(new Error("IndexedDB transaction failed"));
            tx.onerror = () => reject(tx.error || new Error("IndexedDB transaction failed"));
            tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted"));
            Promise.resolve(operation(stores)).then((value) => { result = value; settled = true; }).catch((error) => {
                try { tx.abort(); } catch (_) { /* already inactive */ }
                reject(error);
            });
        }));
    }
    const request = (req) => new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error("IndexedDB request failed"));
    });

    async function records(context = contextSnapshot()) {
        if (!contextValid(context)) return [];
        return transaction([META_STORE], "readonly", (stores) => request(stores[META_STORE].index("scope_key").getAll(context.scopeKey)))
            .then((rows) => rows.filter((row) => row && row.offline_context !== true && row.offline_active_context !== true));
    }
    async function readStoredOfflineContext(context = contextSnapshot(false)) {
        if (!context || !context.scopeKey) return { row: null, active: null };
        try {
            const key = `${context.scopeKey}::${OFFLINE_CONTEXT_NAME}`;
            const activeKey = `origin::${OFFLINE_ACTIVE_CONTEXT_NAME}`;
            const [row, active] = await transaction([META_STORE], "readonly", (stores) => Promise.all([
                request(stores[META_STORE].get(key)), request(stores[META_STORE].get(activeKey)),
            ]));
            return { row: row || null, active: active || null };
        } catch (_) {
            return { row: null, active: null };
        }
    }
    function storedContextUnexpired(row, active) {
        return Boolean(row && row.offline_context === true
            && Date.parse(row.expires_at || "") > now()
            && active?.offline_active_context === true
            && Date.parse(active.expires_at || "") > now());
    }
    async function persistOfflineContext(context = contextSnapshot(false), extras = {}) {
        if (!contextValid(context)) return false;
        const key = `${context.scopeKey}::${OFFLINE_CONTEXT_NAME}`;
        const activeKey = `origin::${OFFLINE_ACTIVE_CONTEXT_NAME}`;
        const timestamp = new Date().toISOString();
        const stored = await readStoredOfflineContext(context);
        const existing = stored.row;
        const renew = extras.renew_verified_access === true;
        const expiresAt = extras.expires_at
            || (renew ? new Date(now() + CONFIG.retentionMs).toISOString() : null)
            || existing?.expires_at
            || null;
        if (!expiresAt) return false;
        if (!renew && Date.parse(expiresAt) <= now()) return false;
        const verifiedOnlineAt = extras.verified_online_at
            || (renew ? timestamp : existing?.verified_online_at)
            || null;
        if (!verifiedOnlineAt) return false;
        const accessToken = `${tabId}:${runtimeEpoch}:${context.scopeKey}`;
        const serviceWorkerReady = extras.service_worker_ready === true
            ? true
            : extras.service_worker_ready === false
                ? false
                : existing?.service_worker_ready === true;
        const assetsReady = extras.assets_ready === true
            ? true
            : extras.assets_ready === false
                ? false
                : existing?.assets_ready === true;
        await transaction([META_STORE], "readwrite", (stores) => {
            stores[META_STORE].put({
                cache_key: key,
                scope_key: context.scopeKey,
                origin: window.location && window.location.origin || "",
                site: context.site,
                user: context.user,
                doctype: DOCTYPE,
                name: OFFLINE_CONTEXT_NAME,
                schema_version: 2,
                projection_version: PROJECTION_VERSION,
                offline_context: true,
                verified_online_at: verifiedOnlineAt,
                expires_at: expiresAt,
                permission_fingerprint: extras.permission_fingerprint || existing?.permission_fingerprint || context.permissionFingerprint || null,
                runtime_epoch: runtimeEpoch,
                access_token: accessToken,
                service_worker_ready: serviceWorkerReady,
                assets_ready: assetsReady,
                last_successful_sync_at: extras.last_successful_sync_at || (renew ? (lastVersionCheck || timestamp) : (existing?.last_successful_sync_at || lastVersionCheck || timestamp)),
            });
            stores[META_STORE].put({
                cache_key: activeKey,
                scope_key: context.scopeKey,
                origin: window.location && window.location.origin || "",
                name: OFFLINE_ACTIVE_CONTEXT_NAME,
                offline_active_context: true,
                access_token: accessToken,
                expires_at: expiresAt,
            });
        });
        return true;
    }
    async function offlineContextStatus(context = contextSnapshot(false)) {
        if (!contextValid(context)) return { valid: false, reason: "runtime_context_unavailable" };
        try {
            const key = `${context.scopeKey}::${OFFLINE_CONTEXT_NAME}`;
            const activeKey = `origin::${OFFLINE_ACTIVE_CONTEXT_NAME}`;
            const rows = await transaction([META_STORE], "readonly", (stores) => Promise.all([
                request(stores[META_STORE].get(key)), request(stores[META_STORE].get(activeKey)),
            ]));
            const [row, active] = rows;
            const valid = Boolean(row && row.offline_context === true
                && row.origin === (window.location && window.location.origin || "")
                && Number(row.projection_version) === PROJECTION_VERSION
                && Date.parse(row.expires_at || "") > now()
                && active?.offline_active_context === true
                && active.origin === row.origin
                && active.scope_key === row.scope_key
                && active.access_token === row.access_token
                && Date.parse(active.expires_at || "") > now());
            return { valid, reason: valid ? null : "offline_context_missing_or_expired", expires_at: row?.expires_at || null };
        } catch (_) {
            return { valid: false, reason: "offline_context_unreadable" };
        }
    }
    async function readOfficial(name) {
        const orderName = String(name || "").trim();
        const context = contextSnapshot(false);
        if (!orderName || !contextValid(context)) return null;
        const key = `${context.scopeKey}::${encodeURIComponent(orderName)}`;
        const result = await transaction([META_STORE, PAYLOAD_STORE, INVALIDATION_STORE], "readonly", async (stores) => {
            const metadata = await request(stores[META_STORE].get(key));
            if (!metadata) return null;
            const tombstone = await request(stores[INVALIDATION_STORE].get(key));
            const payload = metadata.payload_present
                ? await request(stores[PAYLOAD_STORE].get(key))
                : null;
            return { metadata, payload: payload && payload.payload, tombstone };
        });
        return contextValid(context) ? result : null;
    }
    async function beginInflight(names, context) {
        if (!contextValid(context)) return false;
        return transaction([META_STORE, INVALIDATION_STORE], "readwrite", async (stores) => {
            for (const name of names) {
                const key = `${context.scopeKey}::${encodeURIComponent(name)}`;
                const current = await request(stores[META_STORE].get(key));
                const persistentTombstone = await request(stores[INVALIDATION_STORE].get(key));
                const scopeFence = await request(stores[INVALIDATION_STORE].get(`${context.scopeKey}::${SCOPE_TOMBSTONE_NAME}`));
                if (scopeFence) {
                    scopeGenerations.set(context.scopeKey, Math.max(Number(scopeGenerations.get(context.scopeKey) || 0), Number(scopeFence.generation || 0)));
                    context.scopeGeneration = Number(scopeGenerations.get(context.scopeKey) || 0);
                }
                if (persistentTombstone) {
                    tombstones.set(name, Number(persistentTombstone.generation || 0));
                    invalidation.set(name, Math.max(generationFor(name), Number(persistentTombstone.generation || 0)));
                }
                const generation = current
                    ? Number(current.invalidation_generation || 0)
                    : generationFor(name);
                context.generations[name] = generation;
                context.tombstones[name] = tombstones.get(name) || 0;
                inflight.set(name, { epoch: context.epoch, generation });
                stores[META_STORE].put({
                    ...(current || {}), cache_key: key, scope_key: context.scopeKey,
                    site: context.site, user: context.user, doctype: DOCTYPE, name,
                    schema_version: 2, payload_present: Boolean(current && current.payload_present),
                    pending_refresh: Boolean(current && current.pending_refresh),
                    invalidation_generation: generation,
                    last_error_code: current ? current.last_error_code : null,
                });
            }
            return true;
        });
    }
    async function putOfficial(payload, context) {
        const name = String(payload && payload.name || "").trim();
        const modified = String(payload && payload.modified || "");
        const cacheRevision = Number((payload && payload.cache_revision) || 0);
        if (!name || !modified || !Number.isFinite(cacheRevision) || cacheRevision < 0) return { stored: false, reason: "invalid_payload" };
        const size = bytesOf(payload);
        if (size > CONFIG.maxBytes) return { stored: false, reason: "order_too_large" };
        if (!contextValid(context) || (tombstones.get(name) || 0) > Number(context.tombstones[name] || 0)) return { stored: false, reason: "stale_context" };
        const key = `${context.scopeKey}::${encodeURIComponent(name)}`;
        const requestedGeneration = Number(context.generations[name] ?? generationFor(name));
        return transaction([META_STORE, PAYLOAD_STORE, INVALIDATION_STORE], "readwrite", async (stores) => {
            const existing = await request(stores[META_STORE].get(key));
            const persistentTombstone = await request(stores[INVALIDATION_STORE].get(key));
            if (existing && validModified(existing.server_modified) && existing.server_modified > modified) {
                return { stored: false, reason: "older_response" };
            }
            if (existing && Number(existing.cache_revision || 0) > cacheRevision) {
                return { stored: false, reason: "older_cache_revision" };
            }
            const scopeFence = await request(stores[INVALIDATION_STORE].get(`${context.scopeKey}::${SCOPE_TOMBSTONE_NAME}`));
            if (scopeFence && Number(scopeFence.generation || 0) > Number(context.scopeGeneration || 0)) return { stored: false, reason: "newer_scope_invalidation" };
            if (!contextValid(context) || generationFor(name) !== requestedGeneration) return { stored: false, reason: "newer_invalidation" };
            if (existing && Number(existing.invalidation_generation || 0) !== requestedGeneration) return { stored: false, reason: "newer_persisted_generation" };
            if (persistentTombstone && Number(persistentTombstone.generation) > Number(context.tombstones[name] || 0)) return { stored: false, reason: "tombstoned" };
            const timestamp = new Date().toISOString();
            stores[META_STORE].put({
                cache_key: key, scope_key: context.scopeKey, site: context.site, user: context.user,
                doctype: DOCTYPE, name, schema_version: 1, server_modified: modified, cache_revision: cacheRevision,
                payload_size_bytes: size, cached_at: existing && existing.cached_at ? existing.cached_at : timestamp,
                last_accessed_at: existing ? existing.last_accessed_at : null, last_checked_at: timestamp, last_successful_sync_at: timestamp,
                freshness_state: "fresh", pending_refresh: false, payload_present: true,
                retry_count: 0, next_retry_at: null, invalidation_generation: requestedGeneration,
                permission_fingerprint: context.permissionFingerprints?.[name] || context.permissionFingerprint,
                projection_version: context.projectionVersion,
                snapshot_schema_version: Number(payload.snapshot_schema_version || 0),
                view_completeness: payload.completeness && typeof payload.completeness === "object" ? { ...payload.completeness } : null,
                last_error_code: null,
            });
            stores[PAYLOAD_STORE].put({ cache_key: key, scope_key: context.scopeKey, payload });
            if (persistentTombstone) stores[INVALIDATION_STORE].delete(key);
            if (tombstones.get(name) === Number(context.tombstones[name] || 0)) tombstones.delete(name);
            inflight.delete(name);
            metrics.stored_orders += 1;
            return { stored: true };
        });
    }
    async function markPending(name, reason = "realtime", context = contextSnapshot(false)) {
        const normalized = String(name || "").trim();
        if (!normalized) return;
        const key = `${context.scopeKey}::${encodeURIComponent(normalized)}`;
        try {
            await transaction([META_STORE, INVALIDATION_STORE], "readwrite", async (stores) => {
                if (!contextValid(context)) return;
                const known = await request(stores[META_STORE].get(key));
                if (!known && !inflight.has(normalized)) return;
                const value = await request(stores[META_STORE].get(key));
                if (!contextValid(context)) return;
                const durable = await request(stores[INVALIDATION_STORE].get(key));
                const nextGeneration = Math.max(
                    generationFor(normalized),
                    Number(known && known.invalidation_generation || 0),
                    Number(value && value.invalidation_generation || 0),
                    Number(durable && durable.generation || 0),
                ) + 1;
                if (pending.has(normalized)) metrics.coalesced_events += 1;
                invalidation.set(normalized, nextGeneration);
                pending.set(normalized, { generation: nextGeneration, reason });
                if (!value) {
                    if (inflight.has(normalized)) stores[META_STORE].put({ cache_key: key, scope_key: context.scopeKey, site: context.site, user: context.user, doctype: DOCTYPE, name: normalized, schema_version: 2, payload_present: false, pending_refresh: true, freshness_state: "stale", invalidation_generation: nextGeneration });
                    stores[INVALIDATION_STORE].put({ cache_key: key, scope_key: context.scopeKey, name: normalized, generation: nextGeneration, kind: "refresh", reason, created_at: new Date().toISOString() });
                    return;
                }
                value.pending_refresh = true;
                value.freshness_state = "stale";
                value.invalidation_generation = nextGeneration;
                stores[META_STORE].put(value);
                stores[INVALIDATION_STORE].put({ cache_key: key, scope_key: context.scopeKey, name: normalized, generation: nextGeneration, kind: "refresh", reason, created_at: new Date().toISOString() });
            });
        } catch (_) { /* pending state remains in coordinator memory and retries */ }
        scheduleRealtime();
    }
    async function removeUnavailable(name, context = contextSnapshot()) {
        const normalized = String(name || "").trim();
        if (!normalized) return;
        if (!contextValid(context)) return;
        pending.delete(normalized);
        await forgetOfficialDxf(normalized, context).catch(() => {});
        notifyBoardEditorForget(normalized);
        notifyOperationalFilesForget(normalized);
        const key = `${context.scopeKey}::${encodeURIComponent(normalized)}`;
        try {
            await transaction([META_STORE, PAYLOAD_STORE, INVALIDATION_STORE], "readwrite", (stores) => {
                if (!contextValid(context)) return;
                return Promise.all([
                    request(stores[META_STORE].get(key)),
                    request(stores[INVALIDATION_STORE].get(key)),
                ]).then(([current, durable]) => {
                    const nextGeneration = Math.max(
                        generationFor(normalized),
                        Number(context.tombstones && context.tombstones[normalized] || 0),
                        Number(current && current.invalidation_generation || 0),
                        Number(durable && durable.generation || 0),
                    ) + 1;
                    invalidation.set(normalized, nextGeneration);
                    tombstones.set(normalized, nextGeneration);
                    stores[META_STORE].delete(key);
                    stores[PAYLOAD_STORE].delete(key);
                    stores[INVALIDATION_STORE].put({ cache_key: key, scope_key: context.scopeKey, name: normalized, generation: nextGeneration, kind: "tombstone", reason: "unavailable", created_at: new Date().toISOString() });
                });
            });
        } catch (error) {
            pending.set(normalized, { generation: generationFor(normalized), reason: "storage_failure" });
            throw error;
        }
    }
    async function removeAllOfficial(context = contextSnapshot()) {
        if (!contextValid(context)) return false;
        await forgetOfficialDxf("", context).catch(() => {});
        notifyBoardEditorForget("");
        notifyOperationalFilesForget("");
        const key = context.scopeKey;
        const scopeKeyValue = `${key}::${SCOPE_TOMBSTONE_NAME}`;
        return transaction([META_STORE, PAYLOAD_STORE, INVALIDATION_STORE], "readwrite", async (stores) => {
            const rows = await request(stores[META_STORE].index("scope_key").getAll(key));
            const invalidated = await request(stores[INVALIDATION_STORE].index("scope_key").getAll(key));
            const payloads = await request(stores[PAYLOAD_STORE].getAll());
            const durableMax = Math.max(
                Number(scopeGenerations.get(key) || 0),
                Number(context.scopeGeneration || 0),
                ...invalidated.map((row) => Number(row.generation || 0)),
                ...rows.map((row) => Number(row.invalidation_generation || 0)),
            );
            const nextGeneration = durableMax + 1;
            scopeGenerations.set(key, nextGeneration);
            stores[INVALIDATION_STORE].put({ cache_key: scopeKeyValue, scope_key: key, name: SCOPE_TOMBSTONE_NAME, generation: nextGeneration, created_at: new Date().toISOString() });
            rows.forEach((row) => {
                const generation = Math.max(nextGeneration, Number(row.invalidation_generation || 0) + 1);
                stores[INVALIDATION_STORE].put({ cache_key: row.cache_key, scope_key: key, name: row.name, generation, created_at: new Date().toISOString() });
                stores[META_STORE].delete(row.cache_key);
                stores[PAYLOAD_STORE].delete(row.cache_key);
                tombstones.set(row.name, generation);
                invalidation.set(row.name, generation);
            });
            invalidated.forEach((row) => { if (row.name && row.name !== SCOPE_TOMBSTONE_NAME) { tombstones.set(row.name, Math.max(Number(row.generation || 0), nextGeneration)); invalidation.set(row.name, Math.max(Number(row.generation || 0), nextGeneration)); } });
            payloads.filter((row) => String(row.scope_key || "") === key || String(row.cache_key || "").startsWith(`${key}::`)).forEach((row) => stores[PAYLOAD_STORE].delete(row.cache_key));
            pending.clear();
            return true;
        });
    }
    async function purgeScopeStorage(scopeKeyValue) {
        if (!scopeKeyValue) return;
        try {
            await transaction([META_STORE, PAYLOAD_STORE, INVALIDATION_STORE, FILE_STORE], "readwrite", async (stores) => {
                const rows = await request(stores[META_STORE].index("scope_key").getAll(scopeKeyValue));
                const payloads = await request(stores[PAYLOAD_STORE].index("scope_key").getAll(scopeKeyValue));
                const invalidations = await request(stores[INVALIDATION_STORE].index("scope_key").getAll(scopeKeyValue));
                const files = await request(stores[FILE_STORE].index("scope_key").getAll(scopeKeyValue));
                [...rows, ...payloads, ...invalidations, ...files].forEach((row) => stores[row && row.name === OFFLINE_CONTEXT_NAME ? META_STORE : (rows.includes(row) ? META_STORE : payloads.includes(row) ? PAYLOAD_STORE : invalidations.includes(row) ? INVALIDATION_STORE : FILE_STORE)].delete(row.cache_key));
            });
        } catch (_) { /* logout cleanup is best effort; the expiry fence remains */ }
    }
    async function handleScopeDenied(context) {
        if (!contextValid(context)) return false;
        setPermissionDenied(true);
        setHttpReachable(true);
        retryCount = 0;
        nextRetryAt = null;
        lastErrorCode = "read_permission_denied";
        runtimeEpoch += 1;
        await removeAllOfficial(contextSnapshot(false));
        schedule();
        return true;
    }
    async function invalidatePermission(row, context) {
        if (!contextValid(context)) return false;
        const name = row.name;
        const key = row.cache_key;
        await forgetOfficialDxf(name, context).catch(() => {});
        await transaction([META_STORE, PAYLOAD_STORE, INVALIDATION_STORE], "readwrite", async (stores) => {
            if (!contextValid(context)) return;
            const current = await request(stores[META_STORE].get(key));
            if (!current || Number(current.invalidation_generation || 0) !== Number(row.invalidation_generation || 0)) return;
            const durable = await request(stores[INVALIDATION_STORE].get(key));
            const nextGeneration = Math.max(generationFor(name), Number(row.invalidation_generation || 0), Number(durable && durable.generation || 0)) + 1;
            invalidation.set(name, nextGeneration);
            pending.set(name, { generation: nextGeneration, reason: "permission_changed" });
            stores[PAYLOAD_STORE].delete(key);
            current.payload_present = false;
            current.payload_size_bytes = 0;
            current.pending_refresh = true;
            current.freshness_state = "unknown";
            current.permission_invalidated = true;
            current.invalidation_generation = nextGeneration;
            current.last_error_code = null;
            stores[META_STORE].put(current);
            stores[INVALIDATION_STORE].put({ cache_key: key, scope_key: context.scopeKey, name, generation: nextGeneration, created_at: new Date().toISOString() });
        });
        return true;
    }
    function dxfIdentityKey(scopeKeyValue, orderName, plan) {
        const source = plan || {};
        return [
            scopeKeyValue,
            encodeURIComponent(String(orderName || "")),
            encodeURIComponent(String(source.name || "")),
            encodeURIComponent(String(source.revision ?? "")),
            encodeURIComponent(String(source.modified || "")),
            encodeURIComponent(String(source.source || "")),
        ].join("::");
    }
    async function listOfficialDxf(context = contextSnapshot(false)) {
        if (!contextValid(context)) return [];
        try {
            return await transaction([FILE_STORE], "readonly", async (stores) => {
                const rows = await request(stores[FILE_STORE].index("scope_key").getAll(context.scopeKey));
                return Array.isArray(rows) ? rows : [];
            });
        } catch (_error) {
            return [];
        }
    }
    async function forgetOfficialDxf(name, context = contextSnapshot(false)) {
        if (!contextValid(context)) return false;
        const normalized = String(name || "").trim();
        await transaction([FILE_STORE], "readwrite", async (stores) => {
            const rows = await request(stores[FILE_STORE].index("scope_key").getAll(context.scopeKey));
            (rows || []).forEach((row) => {
                if (!normalized || row.order_name === normalized) stores[FILE_STORE].delete(row.cache_key);
            });
        });
        return true;
    }
    async function putOfficialDxf(record) {
        const orderName = String(record && record.order_name || "").trim();
        const planName = String(record && record.plan_name || "").trim();
        const source = String(record && record.plan_source || "").trim();
        const bytes = record && record.content;
        const context = contextSnapshot(false);
        if (!contextValid(context) || !orderName || !planName || !source || !bytes || record.export_authorized !== true) {
            return { stored: false, reason: "invalid_dxf" };
        }
        const identity = {
            name: planName,
            revision: record.plan_revision,
            modified: record.plan_modified || "",
            source,
        };
        const key = dxfIdentityKey(context.scopeKey, orderName, identity);
        const byteLength = Number(record.byte_length || bytes.byteLength || bytes.size || 0);
        await transaction([FILE_STORE], "readwrite", async (stores) => {
            const rows = await request(stores[FILE_STORE].index("scope_key").getAll(context.scopeKey));
            (rows || []).forEach((row) => {
                if (row.order_name === orderName && row.plan_name === planName && row.plan_source === source && row.cache_key !== key) {
                    stores[FILE_STORE].delete(row.cache_key);
                }
            });
            stores[FILE_STORE].put({
                cache_key: key,
                scope_key: context.scopeKey,
                order_name: orderName,
                plan_name: planName,
                plan_revision: record.plan_revision,
                plan_modified: String(record.plan_modified || ""),
                plan_source: source,
                permission_fingerprint: record.permission_fingerprint || null,
                filename: String(record.filename || ""),
                file_url: String(record.file_url || ""),
                content: bytes,
                byte_length: byteLength,
                kind: record.kind === "original_upload" ? "original_upload" : "normalized",
                verified_online_at: new Date().toISOString(),
            });
        });
        cleanup(context).catch(() => {});
        return { stored: true, cache_key: key, byte_length: byteLength };
    }
    async function readOfficialDxf(query) {
        const orderName = String(query && query.order_name || "").trim();
        const context = contextSnapshot(false);
        if (!contextValid(context) || !orderName || query.export_authorized !== true) return null;
        const key = dxfIdentityKey(context.scopeKey, orderName, {
            name: query.plan_name,
            revision: query.plan_revision,
            modified: query.plan_modified || "",
            source: query.plan_source,
        });
        let row = null;
        try {
            row = await transaction([FILE_STORE], "readonly", async (stores) => request(stores[FILE_STORE].get(key)));
        } catch (_error) {
            return null;
        }
        if (!row || row.order_name !== orderName) return null;
        if (String(row.plan_name || "") !== String(query.plan_name || "")) return null;
        if (String(row.plan_revision ?? "") !== String(query.plan_revision ?? "")) return null;
        if (String(row.plan_modified || "") !== String(query.plan_modified || "")) return null;
        if (String(row.plan_source || "") !== String(query.plan_source || "")) return null;
        const expected = query.permission_fingerprint;
        if (expected && row.permission_fingerprint && row.permission_fingerprint !== expected) {
            await forgetOfficialDxf(orderName, context).catch(() => {});
            return null;
        }
        return {
            filename: row.filename,
            file_url: row.file_url || "",
            content: row.content,
            byte_length: Number(row.byte_length || 0),
            kind: row.kind,
            verified_online_at: row.verified_online_at,
            plan_name: row.plan_name,
            plan_revision: row.plan_revision,
            plan_modified: row.plan_modified,
            plan_source: row.plan_source,
        };
    }
    async function cleanup(context = contextSnapshot()) {
        if (!contextValid(context)) return;
        const rows = await records(context);
        const files = await listOfficialDxf(context);
        const cutoff = now() - CONFIG.retentionMs;
        const removable = rows.filter((row) => row.payload_present && !row.pending_refresh && !openOrders.has(row.name));
        removable.sort((a, b) => String(a.last_accessed_at || a.cached_at || "").localeCompare(String(b.last_accessed_at || b.cached_at || "")));
        let total = rows.reduce((sum, row) => sum + (row.payload_present ? Number(row.payload_size_bytes || 0) : 0), 0);
        total += files.reduce((sum, row) => sum + Number(row.byte_length || 0), 0);
        const dropFiles = files
            .filter((row) => !openOrders.has(row.order_name))
            .sort((a, b) => String(a.verified_online_at || "").localeCompare(String(b.verified_online_at || "")));
        const removeFiles = [];
        for (const file of dropFiles) {
            if (total <= CONFIG.maxBytes) break;
            removeFiles.push(file.cache_key);
            total -= Number(file.byte_length || 0);
        }
        if (removeFiles.length) {
            await transaction([FILE_STORE], "readwrite", (stores) => {
                if (!contextValid(context)) return;
                removeFiles.forEach((key) => stores[FILE_STORE].delete(key));
            });
        }
        const remove = [];
        for (const row of removable) {
            if (rows.length - remove.length <= CONFIG.maxOrders && total <= CONFIG.maxBytes && Date.parse(row.last_accessed_at || row.cached_at || "") >= cutoff) break;
            remove.push(row.cache_key);
            total -= Number(row.payload_size_bytes || 0);
        }
        if (!remove.length) return;
        const removedNames = [];
        await transaction([META_STORE, PAYLOAD_STORE], "readwrite", (stores) => {
            if (!contextValid(context)) return;
            remove.forEach((key) => { stores[META_STORE].delete(key); stores[PAYLOAD_STORE].delete(key); });
        });
        remove.forEach((key) => {
            const row = rows.find((item) => item && item.cache_key === key);
            if (row && row.name) removedNames.push(row.name);
        });
        removedNames.forEach((name) => notifyOperationalFilesForget(name));
    }
    async function commitSnapshot(payload, extras = {}) {
        const name = String(payload && payload.name || "").trim();
        if (!name) return { stored: false, reason: "invalid_payload" };
        const context = contextSnapshot(false);
        if (!contextValid(context)) return { stored: false, reason: "stale_context" };
        const existing = await readOfficial(name);
        context.generations = {};
        context.tombstones = {};
        context.generations[name] = existing && existing.metadata
            ? Number(existing.metadata.invalidation_generation || 0)
            : generationFor(name);
        context.tombstones[name] = tombstones.get(name) || 0;
        context.permissionFingerprints = { ...(extras.permissionFingerprints || {}) };
        const fingerprint = extras.permissionFingerprint || existing?.metadata?.permission_fingerprint || null;
        if (fingerprint) context.permissionFingerprints[name] = fingerprint;
        context.permissionFingerprint = fingerprint;
        context.projectionVersion = Number(extras.projectionVersion || payload._cache_projection_version || PROJECTION_VERSION);
        return putOfficial(payload, context);
    }
    async function mergeSnapshotResources(name, resources, completeness) {
        const orderName = String(name || "").trim();
        const existing = await readOfficial(orderName);
        if (!existing || !existing.payload || Number(existing.payload.snapshot_schema_version) !== 1) {
            return { stored: false, reason: "missing_snapshot" };
        }
        let payload;
        try { payload = JSON.parse(JSON.stringify(existing.payload)); }
        catch (_error) { return { stored: false, reason: "invalid_payload" }; }
        payload.resources = { ...(payload.resources || {}), ...(resources || {}) };
        payload.completeness = { ...(payload.completeness || {}), ...(completeness || {}) };
        return commitSnapshot(payload, {
            permissionFingerprint: existing.metadata && existing.metadata.permission_fingerprint,
            projectionVersion: existing.metadata && existing.metadata.projection_version,
        });
    }
    async function touchOrder(name) {
        const normalized = String(name || "").trim();
        if (!normalized) return;
        const context = contextSnapshot(false);
        const key = `${context.scopeKey}::${encodeURIComponent(normalized)}`;
        try {
            await transaction([META_STORE], "readwrite", async (stores) => {
                if (!contextValid(context)) return;
                const row = await request(stores[META_STORE].get(key));
                if (!row) return;
                row.last_accessed_at = new Date().toISOString();
                stores[META_STORE].put(row);
            });
        } catch (_) { /* cache diagnostics must not affect form navigation */ }
    }
    function boardEditorRuntime() {
        return window.AlmdinaBoardEditorOffline || boardEditorAdapter || null;
    }
    function notifyBoardEditorPrepare(name) {
        const runtime = boardEditorRuntime();
        if (runtime && typeof runtime.queueOrder === "function") {
            Promise.resolve(runtime.queueOrder(name)).catch(() => {});
        }
    }
    function notifyBoardEditorPrepareAll() {
        const runtime = boardEditorRuntime();
        if (runtime && typeof runtime.queueStoredOrders === "function") {
            Promise.resolve(runtime.queueStoredOrders()).catch(() => {});
        }
    }
    function notifyBoardEditorForget(name) {
        const runtime = boardEditorRuntime();
        if (runtime && typeof runtime.forgetOrder === "function") {
            Promise.resolve(runtime.forgetOrder(name)).catch(() => {});
        }
    }
    function notifyBoardEditorPause() {
        const runtime = boardEditorRuntime();
        if (runtime && typeof runtime.pause === "function") runtime.pause();
    }
    function notifyBoardEditorResume() {
        const runtime = boardEditorRuntime();
        if (runtime && typeof runtime.resume === "function") runtime.resume();
    }
    function operationalFilesRuntime() {
        return window.AlmdinaCncOperationalOffline || operationalFilesAdapter || null;
    }
    function notifyOperationalFilesPrepare(name) {
        const runtime = operationalFilesRuntime();
        if (runtime && typeof runtime.queueOrder === "function") {
            Promise.resolve(runtime.queueOrder(name)).catch(() => {});
        }
    }
    function notifyOperationalFilesPrepareAll() {
        const runtime = operationalFilesRuntime();
        if (runtime && typeof runtime.queueStoredOrders === "function") {
            Promise.resolve(runtime.queueStoredOrders()).catch(() => {});
        }
    }
    function notifyOperationalFilesForget(name) {
        const runtime = operationalFilesRuntime();
        if (runtime && typeof runtime.forgetOrder === "function") {
            Promise.resolve(runtime.forgetOrder(name)).catch(() => {});
        }
    }
    function notifyOperationalFilesPause() {
        const runtime = operationalFilesRuntime();
        if (runtime && typeof runtime.pause === "function") runtime.pause();
    }
    function notifyOperationalFilesResume() {
        const runtime = operationalFilesRuntime();
        if (runtime && typeof runtime.resume === "function") runtime.resume();
    }
    const STORED_DXF_SURFACES = Object.freeze([
        ["system_draft", "System"],
        ["approved", "Approved"],
        ["uploaded_draft", "Custom"],
        ["board_editor_draft", "BoardEditor"],
    ]);
    const dxfQueue = [];
    const dxfQueued = new Set();
    const dxfAttempted = new Set();
    let dxfDrain = null;

    function storedDxfUrl(value) {
        const url = String(value || "").trim();
        if (!url || url.includes("..") || url.includes("://") || url.includes("\\")) return "";
        const path = url.split("?")[0].split("#")[0];
        if (!/^\/(?:private\/)?files\/[^/]+\.dxf$/i.test(path)) return "";
        return path;
    }
    function storedDxfFilename(url) {
        const base = String(url || "").split("/").pop() || "cutting-plan.dxf";
        try { return decodeURIComponent(base); } catch (_) { return base; }
    }
    function queueStoredDxf(name, refresh = false) {
        const normalized = String(name || "").trim();
        if (!normalized) return;
        if (refresh) {
            const prefix = `${normalized}::`;
            for (const key of dxfAttempted) if (key.startsWith(prefix)) dxfAttempted.delete(key);
        }
        if (dxfQueued.has(normalized)) return;
        dxfQueued.add(normalized);
        dxfQueue.push(normalized);
        if (!dxfDrain) dxfDrain = drainStoredDxf();
    }
    async function drainStoredDxf() {
        try {
            while (dxfQueue.length) {
                if (!online || !enabled || paused) break;
                const name = dxfQueue.shift();
                dxfQueued.delete(name);
                try { await storeExistingDxfFiles(name); } catch (_) { /* a missing file is not an order-cache failure */ }
            }
        } finally {
            dxfDrain = null;
            if (dxfQueue.length && online && enabled && !paused) dxfDrain = drainStoredDxf();
            else if (!online || !enabled || paused) {
                dxfQueue.length = 0;
                dxfQueued.clear();
            }
        }
    }
    async function storeExistingDxfFiles(orderName) {
        if (!online || typeof fetch !== "function") return;
        const local = await readOfficial(orderName);
        const workspace = local && local.payload && local.payload.resources && local.payload.resources.plan_workspace;
        const plans = workspace && workspace.plans;
        if (!plans || !workspace.capabilities || workspace.capabilities.export_dxf !== true) return;
        const fingerprint = local.metadata && local.metadata.permission_fingerprint;
        for (const [key, source] of STORED_DXF_SURFACES) {
            const plan = plans[key];
            const fileUrl = storedDxfUrl(plan && plan.dxf && plan.dxf.file);
            if (!plan || !plan.name || !fileUrl) continue;
            const query = {
                order_name: orderName,
                plan_name: plan.name,
                plan_revision: plan.revision,
                plan_modified: plan.modified || "",
                plan_source: source,
                permission_fingerprint: fingerprint,
                export_authorized: true,
            };
            const existing = await readOfficialDxf(query);
            if (existing && existing.content && existing.file_url === fileUrl) continue;
            const attemptKey = `${orderName}::${fileUrl}`;
            if (dxfAttempted.has(attemptKey)) continue;
            dxfAttempted.add(attemptKey);
            let response = null;
            try {
                response = await fetch(fileUrl, { credentials: "same-origin", cache: "no-store" });
            } catch (_) {
                continue;
            }
            if (!response || !response.ok) continue;
            const type = String(response.headers && response.headers.get ? response.headers.get("content-type") || "" : "").toLowerCase();
            if (type.includes("text/html") || type.includes("application/json")) continue;
            const bytes = new Uint8Array(await response.arrayBuffer());
            if (!bytes.byteLength) continue;
            await putOfficialDxf({
                ...query,
                filename: storedDxfFilename(fileUrl),
                file_url: fileUrl,
                content: bytes,
                byte_length: bytes.byteLength,
                kind: "original_upload",
            }).catch(() => {});
        }
    }
    async function saveBatch(names) {
        if (!online || paused || backoffActive() || !names.length || activeFetches >= CONFIG.concurrency) return false;
        activeFetches += 1;
        let operationContext = null;
        try {
            if (!claimLeadership()) return false;
            const context = contextSnapshot(true);
            operationContext = context;
            context.generations = {};
            context.tombstones = {};
            names.forEach((name) => inflight.set(name, { epoch: context.epoch, generation: generationFor(name) }));
            await beginInflight(names, context);
            for (const name of names) {
                if (!earlyRealtime.has(name)) continue;
                earlyRealtime.delete(name);
                await markPending(name, "realtime", context);
            }
            if (!contextValid(context)) return false;
            const response = await apiCall("get_order_cache_batch", { order_names: names });
            if (!contextValid(context)) return false;
            // Realtime callbacks are intentionally not awaited by the event
            // bus.  Fence any event that arrived while HTTP was in flight
            // before accepting the response into the payload store.
            for (const name of names) {
                if (!earlyRealtime.has(name)) continue;
                earlyRealtime.delete(name);
                await markPending(name, "realtime", operationContext);
            }
            if (response && response.scope_denied === true) { await handleScopeDenied(context); return false; }
            if (response && response.scope_denied === false && contextValid(context)) setPermissionDenied(false);
            if (!contextValid(context)) return false;
            context.permissionFingerprint = response && response.permission_fingerprint;
            context.permissionFingerprints = response && response.permission_fingerprints || {};
            context.projectionVersion = response && response.projection_version;
            const storedNames = new Set();
            for (const payload of (response && response.orders) || []) {
                metrics.fetched_orders += 1;
                metrics.fetched_bytes += Number(bytesOf(payload) || 0);
                const result = await putOfficial(payload, context);
                if (!contextValid(context)) return false;
                if (result && result.stored) storedNames.add(payload.name);
                else recordStorageRejection(result && result.reason);
            }
            if (!contextValid(context)) return false;
            // A realtime invalidation can arrive after the pre-write fence,
            // while putOfficial is yielding to IndexedDB. Apply only that
            // newer marker; a pending entry that was already covered by this
            // operation must be cleared after a successful write.
            for (const name of names) {
                if (earlyRealtime.has(name)) {
                    earlyRealtime.delete(name);
                    await markPending(name, "realtime", operationContext);
                }
            }
            for (const unavailable of (response && response.unavailable) || []) await removeUnavailable(unavailable, context);
            const resolvedNames = new Set([...storedNames, ...((response && response.unavailable) || [])]);
            const unresolvedNames = names.filter((name) => !resolvedNames.has(name));
            unresolvedNames.forEach((name) => {
                if (!pending.has(name)) pending.set(name, { generation: generationFor(name), reason: "storage_rejected" });
            });
            storedNames.forEach((name) => {
                const processedGeneration = Number(context.generations[name] || 0);
                const currentGeneration = generationFor(name);
                const entry = pending.get(name);
                if (entry && Number(entry.generation || 0) > processedGeneration) return;
                if (currentGeneration === processedGeneration) pending.delete(name);
                queueStoredDxf(name, true);
                notifyBoardEditorPrepare(name);
                notifyOperationalFilesPrepare(name);
            });
            if (!unresolvedNames.length && (storedNames.size || (response && response.unavailable && response.unavailable.length))) {
                retryCount = 0; nextRetryAt = null; lastErrorCode = null;
            }
            await cleanup(context);
            if (unresolvedNames.length) {
                retryCount += 1;
                metrics.retries += 1;
                lastErrorCode = "storage_incomplete";
                nextRetryAt = now() + Math.min(CONFIG.retryMaxMs, CONFIG.retryBaseMs * (2 ** Math.min(retryCount, 8)));
                return false;
            }
            return true;
        } catch (error) {
            if (!operationContext || !contextValid(operationContext)) return false;
            retryCount += 1;
            metrics.retries += 1;
            lastErrorCode = String(error && error.code || "http_failure");
            nextRetryAt = now() + Math.min(CONFIG.retryMaxMs, CONFIG.retryBaseMs * (2 ** Math.min(retryCount, 8)) + Math.floor(Math.random() * 1000));
            pending.forEach((entry, name) => { entry.retry_count = retryCount; pending.set(name, entry); });
            try {
                await transaction([META_STORE], "readwrite", async (stores) => {
                    for (const name of names) {
                        if (!contextValid(operationContext)) return;
                        const key = `${operationContext.scopeKey}::${encodeURIComponent(name)}`;
                        const row = await request(stores[META_STORE].get(key));
                        if (!row) continue;
                        row.pending_refresh = true; row.freshness_state = "unknown";
                        row.retry_count = retryCount; row.next_retry_at = new Date(nextRetryAt).toISOString();
                        row.last_error_code = lastErrorCode; stores[META_STORE].put(row);
                    }
                });
            } catch (_) { /* preserve the original failure and retry state in memory */ }
            return false;
        } finally { activeFetches -= 1; schedule(); if (pending.size) scheduleRealtime(); }
    }
    async function checkVersions() {
        if (!enabled || paused || !online || backoffActive() || activeFetches || !authenticated() || !claimLeadership()) return;
        const context = contextSnapshot(true);
        const pendingNames = [...pending.keys()].slice(0, CONFIG.batchSize);
        if (pendingNames.length) {
            const pendingResult = await saveBatch(pendingNames);
            if (pendingResult === false || !contextValid(context)) return;
        }
        const rows = await records(context);
        if (!contextValid(context)) return;
        if (!rows.length) {
            if (permissionDenied) {
                try {
                    const probeContext = contextSnapshot(true);
                    const probe = await apiCall("get_order_cache_candidates", { limit: 1 });
                    if (!contextValid(probeContext)) return;
                    if (probe && probe.scope_denied === true) { await handleScopeDenied(probeContext); return; }
                    if (probe && probe.scope_denied === false) { setPermissionDenied(false); lastErrorCode = null; await prefetch(); }
                } catch (_) { /* keep local data empty and retry discovery later */ }
            }
            lastVersionCheck = new Date().toISOString(); schedule(); return;
        }
        activeFetches += 1;
        try {
            const result = await apiCall("check_order_cache_versions", { local_versions: rows.filter((row) => row.payload_present).map((row) => ({ name: row.name, modified: row.server_modified, cache_revision: Number(row.cache_revision || 0), permission_fingerprint: row.permission_fingerprint, projection_version: row.projection_version })) });
            if (!contextValid(context)) return;
            if (result && result.scope_denied === true) { await handleScopeDenied(context); return; }
            if (result && result.scope_denied === false && contextValid(context)) setPermissionDenied(false);
            if (!result || !Array.isArray(result.unchanged) || !Array.isArray(result.changed) || !Array.isArray(result.unavailable)) throw Object.assign(new Error("Invalid version response"), { code: "invalid_response" });
            const requestedNames = new Set(rows.map((row) => row.name));
            const responseNames = [
                ...result.unchanged,
                ...result.unavailable,
                ...result.changed.map((item) => item && item.name),
                ...((result.permission_changed || []).map((item) => item && item.name)),
            ];
            if (responseNames.some((name) => !requestedNames.has(name))) throw Object.assign(new Error("Version response scope mismatch"), { code: "invalid_response" });
            if (!contextValid(context)) return;
            const hasPerOrderFingerprints = result.permission_fingerprints && typeof result.permission_fingerprints === "object";
            const permissionChanged = rows.filter((row) => {
                if (!row.payload_present) return false;
                const serverFingerprint = hasPerOrderFingerprints
                    ? result.permission_fingerprints[row.name]
                    : result.permission_fingerprint;
                return !serverFingerprint || row.permission_fingerprint !== serverFingerprint
                    || Number(row.projection_version) !== Number(result.projection_version);
            });
            for (const row of permissionChanged) await invalidatePermission(row, context);
            for (const item of (result.permission_changed || [])) {
                const row = rows.find((candidate) => candidate.name === item.name);
                if (row && !permissionChanged.some((candidate) => candidate.name === row.name)) await invalidatePermission(row, context);
            }
            for (const item of (result && result.changed) || []) await markPending(item.name, "version_check", context);
            for (const name of (result && result.unavailable) || []) await removeUnavailable(name, context);
            const unchangedNames = new Set(result.unchanged);
            const changedNames = new Set((result && result.changed || []).map((item) => item.name));
            const unavailableNames = new Set(result && result.unavailable || []);
            await transaction([META_STORE], "readwrite", async (stores) => {
                if (!contextValid(context)) return;
                for (const row of rows) {
                    if (!unchangedNames.has(row.name) || changedNames.has(row.name) || unavailableNames.has(row.name) || permissionChanged.some((item) => item.name === row.name)) continue;
                    if (generationFor(row.name) !== Number(row.invalidation_generation || 0)) continue;
                    const current = await request(stores[META_STORE].get(row.cache_key));
                    if (!current) continue;
                    current.last_checked_at = new Date().toISOString();
                    current.pending_refresh = false;
                    current.permission_invalidated = false;
                    current.freshness_state = "fresh";
                    const serverFingerprint = hasPerOrderFingerprints ? result.permission_fingerprints[row.name] : result.permission_fingerprint;
                    if (!serverFingerprint) continue;
                    current.permission_fingerprint = serverFingerprint;
                    current.projection_version = result.projection_version;
                    stores[META_STORE].put(current);
                    pending.delete(row.name);
                    metrics.unchanged_orders += 1;
                }
            });
            lastVersionCheck = new Date().toISOString();
            activeFetches -= 1;
            await saveBatch([...pending.keys()].slice(0, CONFIG.batchSize));
        } catch (error) {
            lastErrorCode = String(error && error.code || "version_check_failed");
            retryCount += 1; metrics.retries += 1;
            nextRetryAt = now() + Math.min(CONFIG.retryMaxMs, CONFIG.retryBaseMs * (2 ** Math.min(retryCount, 8)) + Math.floor(Math.random() * 1000));
        }
        finally { if (activeFetches > 0) activeFetches -= 1; schedule(); }
    }
    async function prefetch() {
        if (!enabled || paused || !online || backoffActive() || activeFetches || !authenticated() || !claimLeadership()) return;
        const context = contextSnapshot(true);
        const rows = await records(context);
        if (!contextValid(context)) return;
        const existing = new Set(rows.filter((row) => row.payload_present && Number(row.projection_version) === PROJECTION_VERSION && !row.permission_invalidated).map((row) => row.name));
        const current = currentOrderName();
        if (current && !existing.has(current)) {
            const currentResult = await saveBatch([current]);
            if (currentResult) existing.add(current);
        }
        let candidates;
        try {
            candidates = await apiCall("get_order_cache_candidates", { limit: CONFIG.maxOrders });
            if (!contextValid(context)) return;
            if (candidates && candidates.scope_denied === true) { await handleScopeDenied(context); return; }
            if (candidates && candidates.scope_denied === false && contextValid(context)) setPermissionDenied(false);
            candidates = Array.isArray(candidates) ? candidates : ((candidates && candidates.orders) || []);
        } catch (error) {
            lastErrorCode = String(error && error.code || "candidate_fetch_failed");
            retryCount += 1; metrics.retries += 1;
            nextRetryAt = now() + Math.min(CONFIG.retryMaxMs, CONFIG.retryBaseMs * (2 ** Math.min(retryCount, 8)) + Math.floor(Math.random() * 1000));
            return;
        }
        const names = (candidates || [])
            .slice()
            .sort((left, right) => (left.name === current ? -1 : right.name === current ? 1 : 0))
            .map((row) => row.name)
            .filter((name) => !existing.has(name));
        // One background fetch at a time; continue in small batches until the
        // target is reached, while preserving the current form's priority.
        for (let offset = 0; offset < names.length && !paused && online; offset += CONFIG.batchSize) {
            const result = await saveBatch(names.slice(offset, offset + CONFIG.batchSize));
            if (result === false) break;
        }
        try {
            (await records()).forEach((row) => {
                if (row && row.payload_present && !row.permission_invalidated) queueStoredDxf(row.name);
            });
        } catch (_) { /* file collection must not interrupt order prefetch */ }
        notifyBoardEditorPrepareAll();
        notifyOperationalFilesPrepareAll();
    }
    function schedule() {
        if (periodicTimer || !enabled || paused || document.hidden) return;
        const jitter = Math.floor(Math.random() * 5000);
        const delay = nextRetryAt ? Math.max(1000, nextRetryAt - now()) : CONFIG.checkIntervalMs + jitter;
        periodicTimer = setTimeout(() => {
            periodicTimer = null;
            Promise.resolve(checkVersions()).finally(() => schedule());
        }, delay);
    }
    function scheduleRealtime() {
        if (realtimeTimer || !enabled || paused || document.hidden) return;
        const delay = nextRetryAt ? Math.max(750, nextRetryAt - now()) : 750;
        realtimeTimer = setTimeout(() => {
            realtimeTimer = null;
            checkVersions().catch(() => {}).finally(() => schedule());
        }, delay);
    }
    function realtimeEvent(message) {
        if (!enabled || !message || message.doctype !== DOCTYPE) return;
        metrics.realtime_events += 1;
        if (message.name) {
            const name = String(message.name);
            // Keep the marker synchronous until saveBatch can fence the
            // response. This covers the window where markPending's IDB
            // transaction would otherwise race putOfficial.
            if (enableInFlight || inflight.has(name)) earlyRealtime.add(name);
            else markPending(message.name, "realtime");
        }
        else checkVersions().catch(() => {});
    }
    function installListeners() {
        if (listenersInstalled) return;
        listenersInstalled = true;
        const onOnline = () => { online = true; nextRetryAt = null; checkVersions().then(prefetch).catch(() => {}).finally(() => schedule()); notifyBoardEditorResume(); notifyOperationalFilesResume(); };
        const onOffline = () => { online = false; setHttpReachable(false); if (periodicTimer) clearTimeout(periodicTimer); periodicTimer = null; notifyBoardEditorPause(); notifyOperationalFilesPause(); };
        const onVisibility = () => { if (document.hidden) { if (periodicTimer) clearTimeout(periodicTimer); periodicTimer = null; } else { checkVersions().catch(() => {}).finally(() => schedule()); } };
        window.addEventListener("online", onOnline); listenerCleanup.push(() => window.removeEventListener("online", onOnline));
        window.addEventListener("offline", onOffline); listenerCleanup.push(() => window.removeEventListener("offline", onOffline));
        document.addEventListener("visibilitychange", onVisibility); listenerCleanup.push(() => document.removeEventListener("visibilitychange", onVisibility));
        const onStorage = (event) => {
            if (event.key === permissionDeniedKey()) syncPermissionDeniedFromStorage(event.newValue);
            if (event.key === leaseKey() && !leader) {
                syncPermissionDeniedFromStorage();
                schedule();
            }
        };
        window.addEventListener("storage", onStorage); listenerCleanup.push(() => window.removeEventListener("storage", onStorage));
        if (window.frappe && window.frappe.realtime && typeof window.frappe.realtime.on === "function") {
            const socket = window.frappe.realtime.socket;
            if (socket && typeof socket.onAny === "function") {
                const onAny = (event, ...args) => {
                    if (event === "list_update" || event === "doc_update") realtimeEvent(args[0]);
                };
                socket.onAny(onAny);
                listenerCleanup.push(() => { if (typeof socket.offAny === "function") socket.offAny(onAny); });
            } else {
                window.frappe.realtime.on("list_update", realtimeEvent);
                window.frappe.realtime.on("doc_update", realtimeEvent);
                if (typeof window.frappe.realtime.off === "function") {
                    listenerCleanup.push(() => window.frappe.realtime.off("list_update", realtimeEvent));
                    listenerCleanup.push(() => window.frappe.realtime.off("doc_update", realtimeEvent));
                }
            }
            if (socket && typeof socket.on === "function") {
                const onConnect = () => { checkVersions().catch(() => {}).finally(() => schedule()); };
                socket.on("connect", onConnect);
                listenerCleanup.push(() => { if (typeof socket.off === "function") socket.off("connect", onConnect); });
            }
        }
        if (window.frappe && window.frappe.router && typeof window.frappe.router.on === "function") {
            let protectedRouteOrder = currentOrderName();
            if (protectedRouteOrder) openOrders.add(protectedRouteOrder);
            const onRouteChange = () => {
                const name = currentOrderName();
                if (protectedRouteOrder && protectedRouteOrder !== name) openOrders.delete(protectedRouteOrder);
                protectedRouteOrder = name;
                if (name) { openOrders.add(name); touchOrder(name); prefetch().catch(() => {}); }
            };
            window.frappe.router.on("change", onRouteChange);
            if (typeof window.frappe.router.off === "function") listenerCleanup.push(() => { if (protectedRouteOrder) openOrders.delete(protectedRouteOrder); window.frappe.router.off("change", onRouteChange); });
        }
    }
    function enable() {
        if (!runtimeReady()) return status();
        if (enabled && listenersInstalled && activeScopeKey === scopeKey()) return status();
        if (enableInFlight) return enableInFlight;
        enableInFlight = (async () => {
            if (enabled && activeScopeKey && activeScopeKey !== scopeKey()) await disable();
            enabled = true; runtimeEpoch += 1; activeScopeKey = scopeKey();
            notifyLocallyEnabled();
            activateFormOpen();
            restorePermissionDenied();
            // Install invalidation listeners before asynchronous IDB restore;
            // events during initial fetch must fence the response.
            claimLeadership();
            installListeners();
            try { window.localStorage.setItem(persistedFlagKey(), "1"); } catch (_) { /* local flag is best effort */ }
            const context = contextSnapshot();
            try {
                await openDb();
                await restorePending(context);
                if (!contextValid(context)) return status();
                const stored = await readStoredOfflineContext(context);
                if (storedContextUnexpired(stored.row, stored.active)
                    && stored.row.scope_key === context.scopeKey
                    && stored.row.site === context.site
                    && stored.row.user === context.user) {
                    await persistOfflineContext(context, {
                        service_worker_ready: stored.row.service_worker_ready === true,
                        assets_ready: stored.row.assets_ready === true,
                    });
                }
                await checkVersions();
                await prefetch();
                if (httpReachable === true) {
                    const latest = await readStoredOfflineContext(context);
                    await persistOfflineContext(context, {
                        renew_verified_access: true,
                        service_worker_ready: latest.row?.service_worker_ready === true,
                        assets_ready: latest.row?.assets_ready === true,
                    });
                }
            } finally {
                earlyRealtime.clear();
                if (enabled && contextValid(context)) { schedule(); startLeadershipHeartbeat(); }
            }
            return status();
        })().finally(() => { enableInFlight = null; });
        return enableInFlight;
    }
    async function disable() {
        enabled = false; runtimeEpoch += 1;
        try { window.localStorage.removeItem(persistedFlagKey()); } catch (_) { /* best effort */ }
        if (periodicTimer) clearTimeout(periodicTimer); periodicTimer = null;
        if (realtimeTimer) clearTimeout(realtimeTimer); realtimeTimer = null;
        if (leadershipTimer) clearInterval(leadershipTimer); leadershipTimer = null;
        listenerCleanup.splice(0).forEach((cleanup) => { try { cleanup(); } catch (_) { /* best effort */ } });
        listenersInstalled = false; pending = new Map(); activeScopeKey = null; releaseLeadership();
        if (formOpenAdapter && typeof formOpenAdapter.configure === "function") {
            Promise.resolve(formOpenAdapter.configure({ enabled: false, fromCache: true, syncCache: false })).catch(() => {});
        }
        return status();
    }
    async function restorePending(context = contextSnapshot()) {
        try {
            if (!contextValid(context)) return;
            const state = await transaction([META_STORE, INVALIDATION_STORE], "readonly", (stores) => Promise.all([
                request(stores[META_STORE].index("scope_key").getAll(context.scopeKey)),
                request(stores[INVALIDATION_STORE].index("scope_key").getAll(context.scopeKey)),
            ]).then(([rows, tombstones]) => ({ rows, tombstones })));
            if (!contextValid(context)) return;
            const rows = state.rows || [];
            const staleProjectionRows = rows.filter((row) => row.payload_present && Number(row.projection_version || 0) !== PROJECTION_VERSION);
            if (staleProjectionRows.length) {
                await transaction([META_STORE, PAYLOAD_STORE], "readwrite", (stores) => {
                    staleProjectionRows.forEach((row) => {
                        row.pending_refresh = true;
                        row.permission_invalidated = true;
                        row.freshness_state = "unknown";
                        row.payload_present = false;
                        row.payload_size_bytes = 0;
                        stores[PAYLOAD_STORE].delete(row.cache_key);
                        stores[META_STORE].put(row);
                    });
                });
            }
            (state.tombstones || []).forEach((row) => {
                tombstones.set(row.name, Number(row.generation || 0));
                invalidation.set(row.name, Number(row.generation || 0));
            });
            rows.forEach((row) => {
                invalidation.set(row.name, Number(row.invalidation_generation || 0));
                if (row.pending_refresh) pending.set(row.name, { generation: generationFor(row.name), reason: "restored" });
                retryCount = Math.max(retryCount, Number(row.retry_count || 0));
                if (row.next_retry_at && (!nextRetryAt || Date.parse(row.next_retry_at) < nextRetryAt)) nextRetryAt = Date.parse(row.next_retry_at);
            });
        } catch (_) { /* status exposes storage failure; no Recovery data is touched */ }
    }
    function startLeadershipHeartbeat() {
        if (leadershipTimer) clearInterval(leadershipTimer);
        leadershipTimer = setInterval(() => {
            if (!enabled || document.hidden || !leader) return;
            try {
                const current = JSON.parse(window.localStorage.getItem(leaseKey()) || "null");
                if (!current || current.tab_id !== tabId) { leader = false; return; }
                window.localStorage.setItem(leaseKey(), JSON.stringify({ tab_id: tabId, expires_at: now() + leaseMs }));
            } catch (_) { /* private browsing: keep fencing through context + IDB guards */ }
        }, Math.floor(leaseMs / 3));
    }
    function releaseLeadership() {
        try {
            const key = leaseKey();
            const current = JSON.parse(window.localStorage.getItem(key) || "null");
            if (current && current.tab_id === tabId) window.localStorage.removeItem(key);
        } catch (_) { /* best effort */ }
        leader = false;
    }
    async function status() {
        let rows = [];
        let dxfFiles = [];
        try { rows = await records(); } catch (_) { /* reported below */ }
        try { dxfFiles = await listOfficialDxf(); } catch (_) { dxfFiles = []; }
        const socket = window.frappe && window.frappe.realtime && window.frappe.realtime.socket;
        const usable = (row) => row.payload_present && Number(row.projection_version) === PROJECTION_VERSION && !row.permission_invalidated;
        const dxfBytes = dxfFiles.reduce((sum, row) => sum + Number(row.byte_length || 0), 0);
        return { enabled, paused, site: scope().site, user: scope().user, indexeddb: Boolean(window.indexedDB), browser_network: online, http_reachable: httpReachable, socket_connected: Boolean(socket && socket.connected), permission_denied: permissionDenied, cached_orders: rows.filter(usable).length, total_cache_size: rows.reduce((sum, row) => sum + (usable(row) ? Number(row.payload_size_bytes || 0) : 0), 0) + dxfBytes, dxf_file_count: dxfFiles.length, dxf_bytes: dxfBytes, pending_refresh: rows.filter((row) => row.pending_refresh).length, stale_orders: rows.filter((row) => row.freshness_state === "stale").length, unknown_orders: rows.filter((row) => row.freshness_state === "unknown").length, invalidated_by_permissions: rows.filter((row) => row.permission_invalidated).length, active_fetches: activeFetches, last_successful_version_check: lastVersionCheck, coordinator: enabled ? (paused ? "paused" : "running") : "disabled", storage_state: enabled ? (rows.length ? "enabled_with_data" : "enabled_empty") : "disabled_not_read", current_tab_leader: leader, retry_count: retryCount, next_retry_at: nextRetryAt, last_error_code: lastErrorCode, next_version_check_at: periodicTimer ? "scheduled" : null, metrics: { ...metrics } };
    }
    const api = {
        config: CONFIG, enable, disable, status,
        runtimeContext(name) {
            const current = scope();
            return {
                enabled,
                epoch: runtimeEpoch,
                site: current.site,
                user: current.user,
                scopeKey: scopeKey(),
                name: String(name || "").trim(),
                generation: generationFor(String(name || "").trim()),
                permissionDenied,
            };
        },
        whenLocallyEnabled,
        connectivity() {
            return {
                browser_online: online,
                http_reachable: httpReachable,
            };
        },
        registerFormOpen(adapter) {
            if (!formOpenAdapter && adapter && typeof adapter.configure === "function") {
                formOpenAdapter = Object.freeze(adapter);
                if (enabled) activateFormOpen();
            }
            return formOpenAdapter;
        },
        get formOpen() { return formOpenAdapter; },
        registerBoardEditor(adapter) {
            if (!boardEditorAdapter && adapter && typeof adapter.diagnostics === "function") {
                boardEditorAdapter = Object.freeze(adapter);
            }
            return boardEditorAdapter;
        },
        get boardEditor() { return boardEditorAdapter; },
        registerOperationalFiles(adapter) {
            if (!operationalFilesAdapter && adapter && typeof adapter.diagnostics === "function") {
                operationalFilesAdapter = Object.freeze(adapter);
            }
            return operationalFilesAdapter;
        },
        get operationalFiles() { return operationalFilesAdapter; },
        async list() { return records(); },
        async persistOfflineContext(extras = {}) { return persistOfflineContext(contextSnapshot(false), extras); },
        async offlineContextStatus() { return offlineContextStatus(contextSnapshot(false)); },
        async inspect(name) { return (await records()).find((row) => row.name === String(name || "").trim()) || null; },
        async readOfficial(name) { return readOfficial(name); },
        async commitSnapshot(payload, extras) { return commitSnapshot(payload, extras); },
        async mergeSnapshotResources(name, resources, completeness) { return mergeSnapshotResources(name, resources, completeness); },
        async forgetOfficial(name) { await removeUnavailable(name, contextSnapshot(false)); return true; },
        async putOfficialDxf(record) { return putOfficialDxf(record); },
        async readOfficialDxf(query) { return readOfficialDxf(query); },
        async forgetOfficialDxf(name) { return forgetOfficialDxf(name, contextSnapshot(false)); },
        async syncNow() { await checkVersions(); return status(); },
        async prefetchNow() { await prefetch(); return status(); },
        async refreshOrder(name) { await markPending(name, "manual"); await saveBatch([String(name || "").trim()]); return status(); },
        pause() { paused = true; if (periodicTimer) clearTimeout(periodicTimer); periodicTimer = null; if (realtimeTimer) clearTimeout(realtimeTimer); realtimeTimer = null; notifyBoardEditorPause(); notifyOperationalFilesPause(); return status(); },
        resume() { paused = false; schedule(); notifyBoardEditorResume(); notifyOperationalFilesResume(); return status(); },
        async clearOfficialCache() { runtimeEpoch += 1; await removeAllOfficial(contextSnapshot(false)); return status(); },
        configure(options = {}) {
            if (options.enabled === true) {
                if (runtimeReady()) {
                    try { window.localStorage.removeItem(disabledFlagKey()); } catch (_) {}
                }
                return enable();
            }
            if (options.enabled === false) {
                if (runtimeReady()) {
                    try {
                        window.localStorage.removeItem(persistedFlagKey());
                        window.localStorage.setItem(disabledFlagKey(), "1");
                    } catch (_) {}
                }
                return disable();
            }
            return status();
        },
        _markOpen(name, value = true) { if (value) { openOrders.add(name); touchOrder(name); } else openOrders.delete(name); },
    };
    namespace.dcoCache = Object.freeze(api);

    function initializeFromLifecycle() {
        if (!runtimeReady()) {
            if (autoInitContextKey) {
                const previous = autoInitContextKey;
                autoInitContextKey = null;
                purgeScopeStorage(previous).catch(() => {});
            }
            if (!autoInitRetryTimer && autoInitRetryCount < 50) {
                autoInitRetryCount += 1;
                autoInitRetryTimer = setTimeout(() => {
                    autoInitRetryTimer = null;
                    initializeFromLifecycle();
                }, 100);
            }
            return null;
        }
        autoInitRetryCount = 0;
        const contextKey = scopeKey();
        if (autoInitContextKey && autoInitContextKey !== contextKey) purgeScopeStorage(autoInitContextKey).catch(() => {});
        if (autoInitContextKey === contextKey) return autoInitPromise;
        autoInitContextKey = contextKey;
        autoInitPromise = (explicitlyDisabled() ? status() : enable()).catch(() => status());
        return autoInitPromise;
    }

    function bindLifecycle() {
        if (lifecycleBound) return;
        lifecycleBound = true;
        if (window.jQuery && typeof window.jQuery === "function") {
            window.jQuery(document).on("app_ready.almdinaDcoCache", initializeFromLifecycle);
            // app_ready is the first lifecycle point at which Desk, boot and
            // session context are guaranteed. Do not auto-enable while app
            // assets are still being evaluated.
            return;
        }
        initializeFromLifecycle();
    }
    bindLifecycle();
})();
