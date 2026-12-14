(() => {
    "use strict";

    const namespace = window.almdina = window.almdina || {};
    if (namespace.dcoCache) return;

    const CONFIG = Object.freeze({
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
    const DB_VERSION = 2;
    const STORE = "official_orders";
    const META_STORE = "official_order_metadata";
    const PAYLOAD_STORE = "official_order_payloads";
    const API = "almdina_erp.almdina_erp.services.door_cutting_order_cache_service.";
    const DOCTYPE = "Door Cutting Order";

    let enabled = window.__ALMDINA_DCO_CACHE_ENABLED__ === true;
    let paused = false;
    let dbPromise = null;
    const invalidation = new Map();
    const tombstones = new Map();
    let runtimeEpoch = 0;
    let lastVersionCheck = null;
    let activeFetches = 0;
    let pending = new Map();
    let retryCount = 0;
    let nextRetryAt = null;
    let lastErrorCode = null;
    let listenersInstalled = false;
    let listenerCleanup = [];
    let periodicTimer = null;
    let realtimeTimer = null;
    let leadershipTimer = null;
    let online = navigator.onLine !== false;
    let httpReachable = null;
    const metrics = { http_requests: 0, fetched_orders: 0, unchanged_orders: 0, realtime_events: 0, coalesced_events: 0, rejected_old_responses: 0, retries: 0, fetched_bytes: 0 };
    const tabId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const leaseKey = () => `almdina:dco-cache-leader:${scopeKey()}`;
    const leaseMs = 15000;
    let leader = false;
    const openOrders = new Set();
    const persistedFlagKey = () => `almdina:dco-cache-enabled:${scopeKey()}`;

    const scope = () => ({
        site: String(window.frappe && window.frappe.boot && (window.frappe.boot.sitename || window.frappe.boot.site) || "").trim(),
        user: String(window.frappe && window.frappe.session && window.frappe.session.user || "").trim(),
    });
    const scopeKey = () => {
        const current = scope();
        return `${encodeURIComponent(current.site)}::${encodeURIComponent(current.user)}`;
    };
    const currentOrderName = () => {
        const route = window.frappe && typeof window.frappe.get_route === "function" ? window.frappe.get_route() : [];
        return route && route[0] === "Form" && route[1] === DOCTYPE ? String(route[2] || "").trim() : "";
    };
    const now = () => Date.now();
    const bytesOf = (value) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
    const generationFor = (name) => Number(invalidation.get(name) || 0);
    const contextSnapshot = () => ({ scopeKey: scopeKey(), site: scope().site, user: scope().user, epoch: runtimeEpoch });
    const authenticated = () => Boolean(scope().user && scope().user !== "Guest");
    const contextValid = (context) => Boolean(
        enabled && context && context.epoch === runtimeEpoch && context.scopeKey === scopeKey()
        && context.user && context.user !== "Guest"
    );
    function claimLeadership() {
        try {
            const key = leaseKey();
            const current = JSON.parse(window.localStorage.getItem(key) || "null");
            if (!current || Number(current.expires_at || 0) <= now() || current.tab_id === tabId) {
                window.localStorage.setItem(key, JSON.stringify({ tab_id: tabId, expires_at: now() + leaseMs }));
                leader = true;
                return true;
            }
        } catch (_) {
            // Storage access can be blocked in private browsing; single-tab
            // operation remains safe and the current coordinator proceeds.
            leader = true;
            return true;
        }
        leader = false;
        return false;
    }
    const apiCall = (method, args = {}) => new Promise((resolve, reject) => {
        metrics.http_requests += 1;
        if (!window.frappe || typeof window.frappe.call !== "function") {
            httpReachable = false;
            reject(Object.assign(new Error("Frappe RPC unavailable"), { code: "http_unavailable" }));
            return;
        }
        window.frappe.call({ method: API + method, args, callback: (response) => {
            if (response && response.exc) {
                httpReachable = false;
                reject(Object.assign(new Error("Frappe RPC failed"), { code: "http_failure" }));
                return;
            }
            httpReachable = true;
            resolve(response && response.message);
        }, error: () => { httpReachable = false; reject(Object.assign(new Error("Frappe RPC failed"), { code: "http_failure" })); } });
    });

    function openDb() {
        if (dbPromise) return dbPromise;
        if (!window.indexedDB) return Promise.reject(Object.assign(new Error("IndexedDB unavailable"), { code: "api_unavailable" }));
        dbPromise = new Promise((resolve, reject) => {
            const request = window.indexedDB.open(DB_NAME, DB_VERSION);
            request.onupgradeneeded = () => {
                const db = request.result;
                const tx = request.transaction;
                const meta = db.objectStoreNames.contains(META_STORE)
                    ? tx.objectStore(META_STORE)
                    : db.createObjectStore(META_STORE, { keyPath: "cache_key" });
                const payloads = db.objectStoreNames.contains(PAYLOAD_STORE)
                    ? tx.objectStore(PAYLOAD_STORE)
                    : db.createObjectStore(PAYLOAD_STORE, { keyPath: "cache_key" });
                if (!meta.indexNames.contains("scope_key")) meta.createIndex("scope_key", "scope_key");
                if (!meta.indexNames.contains("last_accessed_at")) meta.createIndex("last_accessed_at", "last_accessed_at");
                if (db.objectStoreNames.contains(STORE)) {
                    const old = tx.objectStore(STORE);
                    const cursorRequest = old.openCursor();
                    cursorRequest.onsuccess = () => {
                        const cursor = cursorRequest.result;
                        if (!cursor) return;
                        const row = cursor.value;
                        const { payload, ...metadata } = row;
                        meta.put({ ...metadata, payload_key: row.cache_key });
                        payloads.put({ cache_key: row.cache_key, payload: payload || null });
                        cursor.continue();
                    };
                }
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

    async function records() {
        const key = scopeKey();
        return transaction([META_STORE], "readonly", (stores) => request(stores[META_STORE].index("scope_key").getAll(key)));
    }
    async function putOfficial(payload, context) {
        const name = String(payload && payload.name || "").trim();
        const modified = String(payload && payload.modified || "");
        if (!name || !modified) return { stored: false, reason: "invalid_payload" };
        const size = bytesOf(payload);
        if (size > CONFIG.maxBytes) return { stored: false, reason: "order_too_large" };
        if (!contextValid(context) || (tombstones.get(name) || 0) > Number(context.tombstones[name] || 0)) return { stored: false, reason: "stale_context" };
        const key = `${context.scopeKey}::${encodeURIComponent(name)}`;
        const requestedGeneration = Number(context.generations[name] || generationFor(name));
        return transaction([META_STORE, PAYLOAD_STORE], "readwrite", async (stores) => {
            const existing = await request(stores[META_STORE].get(key));
            if (existing && String(existing.server_modified) > modified) { metrics.rejected_old_responses += 1; return { stored: false, reason: "older_response" }; }
            if (!contextValid(context) || generationFor(name) !== requestedGeneration) return { stored: false, reason: "newer_invalidation" };
            const timestamp = new Date().toISOString();
            stores[META_STORE].put({
                cache_key: key, scope_key: context.scopeKey, site: context.site, user: context.user,
                doctype: DOCTYPE, name, schema_version: 1, server_modified: modified,
                payload_size_bytes: size, cached_at: existing ? existing.cached_at : timestamp,
                last_accessed_at: timestamp, last_checked_at: timestamp, last_successful_sync_at: timestamp,
                freshness_state: "fresh", pending_refresh: false,
                retry_count: 0, next_retry_at: null, invalidation_generation: requestedGeneration,
                permission_fingerprint: context.permissionFingerprint,
                projection_version: context.projectionVersion,
                last_error_code: null,
            });
            stores[PAYLOAD_STORE].put({ cache_key: key, payload });
            if (tombstones.get(name) === Number(context.tombstones[name] || 0)) tombstones.delete(name);
            return { stored: true };
        });
    }
    async function markPending(name, reason = "realtime") {
        const normalized = String(name || "").trim();
        if (!normalized) return;
        const key = `${scopeKey()}::${encodeURIComponent(normalized)}`;
        const known = await transaction([META_STORE], "readonly", (stores) => request(stores[META_STORE].get(key)));
        if (!known) return;
        if (pending.has(normalized)) metrics.coalesced_events += 1;
        const nextGeneration = generationFor(normalized) + 1;
        invalidation.set(normalized, nextGeneration);
        pending.set(normalized, { generation: nextGeneration, reason });
        try {
            await transaction([META_STORE], "readwrite", async (stores) => {
                const value = await request(stores[META_STORE].get(key));
                if (!value) return;
                value.pending_refresh = true;
                value.freshness_state = "stale";
                value.invalidation_generation = nextGeneration;
                stores[META_STORE].put(value);
            });
        } catch (_) { /* pending state remains in coordinator memory and retries */ }
        scheduleRealtime();
    }
    async function removeUnavailable(name) {
        const normalized = String(name || "").trim();
        if (!normalized) return;
        const nextGeneration = generationFor(normalized) + 1;
        invalidation.set(normalized, nextGeneration);
        tombstones.set(normalized, nextGeneration);
        pending.delete(normalized);
        const key = `${scopeKey()}::${encodeURIComponent(normalized)}`;
        try {
            await transaction([META_STORE, PAYLOAD_STORE], "readwrite", (stores) => {
                stores[META_STORE].delete(key);
                stores[PAYLOAD_STORE].delete(key);
            });
        } catch (error) {
            pending.set(normalized, { generation: nextGeneration, reason: "storage_failure" });
            throw error;
        }
    }
    async function cleanup() {
        const rows = await records();
        const cutoff = now() - CONFIG.retentionMs;
        const removable = rows.filter((row) => !row.pending_refresh && !openOrders.has(row.name));
        removable.sort((a, b) => String(a.last_accessed_at).localeCompare(String(b.last_accessed_at)));
        let total = rows.reduce((sum, row) => sum + Number(row.payload_size_bytes || 0), 0);
        const remove = [];
        for (const row of removable) {
            if (rows.length - remove.length <= CONFIG.maxOrders && total <= CONFIG.maxBytes && Date.parse(row.last_accessed_at) >= cutoff) break;
            remove.push(row.cache_key);
            total -= Number(row.payload_size_bytes || 0);
        }
        if (!remove.length) return;
        await transaction([META_STORE, PAYLOAD_STORE], "readwrite", (stores) => {
            remove.forEach((key) => { stores[META_STORE].delete(key); stores[PAYLOAD_STORE].delete(key); });
        });
    }
    async function touchOrder(name) {
        const normalized = String(name || "").trim();
        if (!normalized) return;
        const key = `${scopeKey()}::${encodeURIComponent(normalized)}`;
        try {
            await transaction([META_STORE], "readwrite", async (stores) => {
                const row = await request(stores[META_STORE].get(key));
                if (!row) return;
                row.last_accessed_at = new Date().toISOString();
                stores[META_STORE].put(row);
            });
        } catch (_) { /* cache diagnostics must not affect form navigation */ }
    }
    async function saveBatch(names) {
        if (!online || paused || !names.length || activeFetches >= CONFIG.concurrency) return false;
        activeFetches += 1;
        try {
            const context = contextSnapshot();
            context.generations = Object.fromEntries(names.map((name) => [name, generationFor(name)]));
            context.tombstones = Object.fromEntries(names.map((name) => [name, tombstones.get(name) || 0]));
            const response = await apiCall("get_order_cache_batch", { order_names: names });
            context.permissionFingerprint = response && response.permission_fingerprint;
            context.projectionVersion = response && response.projection_version;
            const storedNames = new Set();
            for (const payload of (response && response.orders) || []) {
                metrics.fetched_orders += 1;
                metrics.fetched_bytes += Number(bytesOf(payload) || 0);
                const result = await putOfficial(payload, context);
                if (result && result.stored) storedNames.add(payload.name);
            }
            for (const unavailable of (response && response.unavailable) || []) await removeUnavailable(unavailable);
            storedNames.forEach((name) => {
                if (generationFor(name) === context.generations[name]) pending.delete(name);
            });
            if (storedNames.size || (response && response.unavailable && response.unavailable.length)) {
                retryCount = 0; nextRetryAt = null; lastErrorCode = null;
            }
            await cleanup();
            return true;
        } catch (error) {
            retryCount += 1;
            metrics.retries += 1;
            lastErrorCode = String(error && error.code || "http_failure");
            nextRetryAt = now() + Math.min(CONFIG.retryMaxMs, CONFIG.retryBaseMs * (2 ** Math.min(retryCount, 8)) + Math.floor(Math.random() * 1000));
            pending.forEach((entry, name) => { entry.retry_count = retryCount; pending.set(name, entry); });
            try {
                await transaction([META_STORE], "readwrite", async (stores) => {
                    for (const name of names) {
                        const key = `${scopeKey()}::${encodeURIComponent(name)}`;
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
        if (!enabled || paused || !online || activeFetches || !authenticated() || !claimLeadership()) return;
        const rows = await records();
        if (!rows.length) { lastVersionCheck = new Date().toISOString(); schedule(); return; }
        activeFetches += 1;
        try {
            const result = await apiCall("check_order_cache_versions", { local_versions: rows.map((row) => ({ name: row.name, modified: row.server_modified, permission_fingerprint: row.permission_fingerprint, projection_version: row.projection_version })) });
            const permissionChanged = rows.filter((row) => row.permission_fingerprint !== result.permission_fingerprint || Number(row.projection_version) !== Number(result.projection_version));
            for (const row of permissionChanged) await markPending(row.name, "permission_changed");
            for (const item of (result && result.changed) || []) await markPending(item.name, "version_check");
            for (const name of (result && result.unavailable) || []) await removeUnavailable(name);
            const changedNames = new Set((result && result.changed || []).map((item) => item.name));
            const unavailableNames = new Set(result && result.unavailable || []);
            await transaction([META_STORE], "readwrite", async (stores) => {
                for (const row of rows) {
                    if (changedNames.has(row.name) || unavailableNames.has(row.name) || permissionChanged.some((item) => item.name === row.name)) continue;
                    if (generationFor(row.name) !== Number(row.invalidation_generation || 0)) continue;
                    const current = await request(stores[META_STORE].get(row.cache_key));
                    if (!current) continue;
                    current.last_checked_at = new Date().toISOString();
                    current.pending_refresh = false;
                    current.freshness_state = "fresh";
                    current.permission_fingerprint = result.permission_fingerprint;
                    current.projection_version = result.projection_version;
                    stores[META_STORE].put(current);
                    pending.delete(row.name);
                    metrics.unchanged_orders += 1;
                }
            });
            lastVersionCheck = new Date().toISOString();
            activeFetches -= 1;
            await saveBatch([...pending.keys()].slice(0, CONFIG.batchSize));
        } catch (_) { /* unknown freshness is retained locally */ }
        finally { if (activeFetches > 0) activeFetches -= 1; schedule(); }
    }
    async function prefetch() {
        if (!enabled || paused || !online || activeFetches || !authenticated() || !claimLeadership()) return;
        const rows = await records();
        const existing = new Set(rows.map((row) => row.name));
        const current = currentOrderName();
        if (current && !existing.has(current)) {
            const currentResult = await saveBatch([current]);
            if (currentResult) existing.add(current);
        }
        const candidates = await apiCall("get_order_cache_candidates", { limit: CONFIG.maxOrders });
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
        if (message.name) markPending(message.name, "realtime");
        else checkVersions().catch(() => {});
    }
    function installListeners() {
        if (listenersInstalled) return;
        listenersInstalled = true;
        const onOnline = () => { online = true; nextRetryAt = null; checkVersions().then(prefetch).catch(() => {}).finally(() => schedule()); };
        const onOffline = () => { online = false; if (periodicTimer) clearTimeout(periodicTimer); periodicTimer = null; };
        const onVisibility = () => { if (document.hidden) { if (periodicTimer) clearTimeout(periodicTimer); periodicTimer = null; } else { checkVersions().catch(() => {}).finally(() => schedule()); } };
        window.addEventListener("online", onOnline); listenerCleanup.push(() => window.removeEventListener("online", onOnline));
        window.addEventListener("offline", onOffline); listenerCleanup.push(() => window.removeEventListener("offline", onOffline));
        document.addEventListener("visibilitychange", onVisibility); listenerCleanup.push(() => document.removeEventListener("visibilitychange", onVisibility));
        const onStorage = (event) => { if (event.key === leaseKey() && !leader) schedule(); };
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
            const onRouteChange = () => { const name = currentOrderName(); if (name) { openOrders.add(name); touchOrder(name); prefetch().catch(() => {}); } };
            window.frappe.router.on("change", onRouteChange);
            if (typeof window.frappe.router.off === "function") listenerCleanup.push(() => window.frappe.router.off("change", onRouteChange));
        }
    }
    async function enable() {
        enabled = true; runtimeEpoch += 1;
        try { window.localStorage.setItem(persistedFlagKey(), "1"); } catch (_) { /* local flag is best effort */ }
        installListeners();
        try { await openDb(); await checkVersions(); await prefetch(); }
        finally { restorePending(); schedule(); startLeadershipHeartbeat(); }
        return status();
    }
    async function disable() {
        enabled = false; runtimeEpoch += 1;
        try { window.localStorage.removeItem(persistedFlagKey()); } catch (_) { /* best effort */ }
        if (periodicTimer) clearTimeout(periodicTimer); periodicTimer = null;
        if (realtimeTimer) clearTimeout(realtimeTimer); realtimeTimer = null;
        if (leadershipTimer) clearInterval(leadershipTimer); leadershipTimer = null;
        listenerCleanup.splice(0).forEach((cleanup) => { try { cleanup(); } catch (_) { /* best effort */ } });
        listenersInstalled = false; pending = new Map(); releaseLeadership();
        return status();
    }
    async function restorePending() {
        try {
            const rows = await records();
            rows.filter((row) => row.pending_refresh).forEach((row) => {
                invalidation.set(row.name, Number(row.invalidation_generation || 0));
                pending.set(row.name, { generation: generationFor(row.name), reason: "restored" });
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
        try { rows = await records(); } catch (_) { /* reported below */ }
        const socket = window.frappe && window.frappe.realtime && window.frappe.realtime.socket;
        return { enabled, paused, site: scope().site, user: scope().user, indexeddb: Boolean(window.indexedDB), browser_network: online, http_reachable: httpReachable, socket_connected: Boolean(socket && socket.connected), cached_orders: rows.length, total_cache_size: rows.reduce((sum, row) => sum + Number(row.payload_size_bytes || 0), 0), pending_refresh: rows.filter((row) => row.pending_refresh).length, stale_orders: rows.filter((row) => row.freshness_state === "stale").length, unknown_orders: rows.filter((row) => row.freshness_state === "unknown").length, active_fetches: activeFetches, last_successful_version_check: lastVersionCheck, coordinator: paused ? "paused" : "running", current_tab_leader: leader, retry_count: retryCount, next_retry_at: nextRetryAt, last_error_code: lastErrorCode, next_version_check_at: periodicTimer ? "scheduled" : null, metrics: { ...metrics } };
    }
    const api = {
        config: CONFIG, enable, disable, status,
        async list() { return records(); },
        async inspect(name) { return (await records()).find((row) => row.name === String(name || "").trim()) || null; },
        async syncNow() { await checkVersions(); return status(); },
        async prefetchNow() { await prefetch(); return status(); },
        async refreshOrder(name) { await markPending(name, "manual"); await saveBatch([String(name || "").trim()]); return status(); },
        pause() { paused = true; if (periodicTimer) clearTimeout(periodicTimer); periodicTimer = null; if (realtimeTimer) clearTimeout(realtimeTimer); realtimeTimer = null; return status(); },
        resume() { paused = false; schedule(); return status(); },
        async clearOfficialCache() { runtimeEpoch += 1; const key = scopeKey(); await transaction([META_STORE, PAYLOAD_STORE], "readwrite", async (stores) => { const rows = await request(stores[META_STORE].index("scope_key").getAll(key)); rows.forEach((row) => { stores[META_STORE].delete(row.cache_key); stores[PAYLOAD_STORE].delete(row.cache_key); }); }); pending.clear(); tombstones.clear(); return status(); },
        configure(options = {}) { if (options.enabled === true) { try { window.localStorage.setItem(persistedFlagKey(), "1"); } catch (_) {} return enable(); } if (options.enabled === false) { try { window.localStorage.removeItem(persistedFlagKey()); } catch (_) {} return disable(); } return status(); },
        _markOpen(name, value = true) { if (value) { openOrders.add(name); touchOrder(name); } else openOrders.delete(name); },
    };
    namespace.dcoCache = Object.freeze(api);
    try { enabled = enabled || window.localStorage.getItem(persistedFlagKey()) === "1"; } catch (_) { /* default disabled */ }
    if (enabled) enable().catch(() => {});
})();
