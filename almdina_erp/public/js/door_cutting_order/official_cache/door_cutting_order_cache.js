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
    const DB_VERSION = 1;
    const STORE = "official_orders";
    const API = "almdina_erp.almdina_erp.services.door_cutting_order_cache_service.";
    const DOCTYPE = "Door Cutting Order";

    let enabled = window.__ALMDINA_DCO_CACHE_ENABLED__ === true;
    let paused = false;
    let dbPromise = null;
    let timer = null;
    let generation = 0;
    let lastVersionCheck = null;
    let activeFetches = 0;
    let pending = new Map();
    let retryCount = 0;
    let nextRetryAt = null;
    let listenersInstalled = false;
    let online = navigator.onLine !== false;
    let httpReachable = null;
    const tabId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const leaseKey = () => `almdina:dco-cache-leader:${scopeKey()}`;
    const leaseMs = 15000;
    let leader = false;
    const openOrders = new Set();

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
        if (!window.frappe || typeof window.frappe.call !== "function") {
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
                const store = db.objectStoreNames.contains(STORE)
                    ? request.transaction.objectStore(STORE)
                    : db.createObjectStore(STORE, { keyPath: "cache_key" });
                if (!store.indexNames.contains("scope_key")) store.createIndex("scope_key", "scope_key");
                if (!store.indexNames.contains("last_accessed_at")) store.createIndex("last_accessed_at", "last_accessed_at");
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

    function transaction(mode, operation) {
        return openDb().then((db) => new Promise((resolve, reject) => {
            let result;
            let settled = false;
            let tx;
            try { tx = db.transaction([STORE], mode); } catch (error) { reject(error); return; }
            const store = tx.objectStore(STORE);
            tx.oncomplete = () => settled ? resolve(result) : reject(new Error("IndexedDB transaction failed"));
            tx.onerror = () => reject(tx.error || new Error("IndexedDB transaction failed"));
            tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted"));
            Promise.resolve(operation(store)).then((value) => { result = value; settled = true; }).catch((error) => {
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
        return transaction("readonly", (store) => request(store.index("scope_key").getAll(key)));
    }
    async function putOfficial(payload, requestedGeneration) {
        const name = String(payload && payload.name || "").trim();
        const modified = String(payload && payload.modified || "");
        if (!name || !modified) return { stored: false, reason: "invalid_payload" };
        const size = bytesOf(payload);
        if (size > CONFIG.maxBytes) return { stored: false, reason: "order_too_large" };
        const key = `${scopeKey()}::${encodeURIComponent(name)}`;
        return transaction("readwrite", async (store) => {
            const existing = await request(store.get(key));
            if (existing && String(existing.server_modified) > modified) return { stored: false, reason: "older_response" };
            const timestamp = new Date().toISOString();
            store.put({
                cache_key: key, scope_key: scopeKey(), site: scope().site, user: scope().user,
                doctype: DOCTYPE, name, schema_version: 1, server_modified: modified,
                payload, payload_size_bytes: size, cached_at: existing ? existing.cached_at : timestamp,
                last_accessed_at: timestamp, last_checked_at: timestamp, last_successful_sync_at: timestamp,
                freshness_state: requestedGeneration === generation ? "fresh" : "stale",
                pending_refresh: requestedGeneration !== generation || Boolean(pending.get(name)),
                retry_count: 0, next_retry_at: null, invalidation_generation: generation,
                last_error_code: null,
            });
            return { stored: true };
        });
    }
    async function markPending(name, reason = "realtime") {
        const normalized = String(name || "").trim();
        if (!normalized) return;
        generation += 1;
        pending.set(normalized, { generation, reason });
        const key = `${scopeKey()}::${encodeURIComponent(normalized)}`;
        try {
            await transaction("readwrite", async (store) => {
                const value = await request(store.get(key));
                if (!value) return;
                value.pending_refresh = true;
                value.freshness_state = "stale";
                value.invalidation_generation = generation;
                value.last_checked_at = new Date().toISOString();
                store.put(value);
            });
        } catch (_) { /* pending state remains in coordinator memory and retries */ }
        schedule();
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
        await transaction("readwrite", (store) => { remove.forEach((key) => store.delete(key)); });
    }
    async function saveBatch(names) {
        if (!online || paused || !names.length || activeFetches >= CONFIG.concurrency) return;
        activeFetches += 1;
        try {
            const requestedGeneration = generation;
            const response = await apiCall("get_order_cache_batch", { order_names: names });
            for (const payload of (response && response.orders) || []) await putOfficial(payload, requestedGeneration);
            for (const unavailable of (response && response.unavailable) || []) pending.delete(unavailable);
            names.forEach((name) => { if (!((response && response.unavailable) || []).includes(name)) pending.delete(name); });
            retryCount = 0; nextRetryAt = null;
            await cleanup();
        } catch (error) {
            retryCount += 1;
            nextRetryAt = now() + Math.min(CONFIG.retryMaxMs, CONFIG.retryBaseMs * (2 ** Math.min(retryCount, 8)) + Math.floor(Math.random() * 1000));
            pending.forEach((entry, name) => { entry.retry_count = retryCount; pending.set(name, entry); });
        } finally { activeFetches -= 1; schedule(); }
    }
    async function checkVersions() {
        if (!enabled || paused || !online || activeFetches || !scope().user || !claimLeadership()) return;
        const rows = await records();
        if (!rows.length) { lastVersionCheck = new Date().toISOString(); return; }
        activeFetches += 1;
        try {
            const result = await apiCall("check_order_cache_versions", { local_versions: rows.map((row) => ({ name: row.name, modified: row.server_modified })) });
            for (const item of (result && result.changed) || []) await markPending(item.name, "version_check");
            for (const name of (result && result.unavailable) || []) pending.delete(name);
            lastVersionCheck = new Date().toISOString();
            activeFetches -= 1;
            await saveBatch([...pending.keys()].slice(0, CONFIG.batchSize));
        } catch (_) { /* unknown freshness is retained locally */ }
        finally { if (activeFetches > 0) activeFetches -= 1; }
    }
    async function prefetch() {
        if (!enabled || paused || !online || activeFetches || !scope().user || !claimLeadership()) return;
        const rows = await records();
        const existing = new Set(rows.map((row) => row.name));
        const current = currentOrderName();
        if (current && !existing.has(current)) {
            await saveBatch([current]);
            existing.add(current);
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
            await saveBatch(names.slice(offset, offset + CONFIG.batchSize));
        }
    }
    function schedule() {
        if (timer) { clearTimeout(timer); timer = null; }
        if (!enabled || paused || document.hidden) return;
        const delay = nextRetryAt ? Math.max(1000, nextRetryAt - now()) : CONFIG.checkIntervalMs;
        timer = setTimeout(() => { timer = null; checkVersions().catch(() => {}); }, delay);
    }
    function realtimeEvent(message) {
        if (!enabled || !message || message.doctype !== DOCTYPE) return;
        if (message.name) markPending(message.name, "realtime");
        else checkVersions().catch(() => {});
    }
    function installListeners() {
        if (listenersInstalled) return;
        listenersInstalled = true;
        window.addEventListener("online", () => { online = true; nextRetryAt = null; checkVersions().then(prefetch).catch(() => {}); schedule(); });
        window.addEventListener("offline", () => { online = false; if (timer) clearTimeout(timer); timer = null; });
        document.addEventListener("visibilitychange", () => { if (document.hidden) { if (timer) clearTimeout(timer); timer = null; } else { checkVersions().catch(() => {}); schedule(); } });
        window.addEventListener("storage", (event) => { if (event.key === leaseKey() && !leader) schedule(); });
        if (window.frappe && window.frappe.realtime && typeof window.frappe.realtime.on === "function") {
            window.frappe.realtime.on("list_update", realtimeEvent);
            window.frappe.realtime.on("doc_update", realtimeEvent);
        }
        if (window.frappe && window.frappe.router && typeof window.frappe.router.on === "function") {
            window.frappe.router.on("change", () => { if (currentOrderName()) prefetch().catch(() => {}); });
        }
    }
    async function enable() {
        enabled = true; installListeners();
        try { await openDb(); await checkVersions(); await prefetch(); }
        finally { schedule(); }
        return status();
    }
    async function disable() {
        enabled = false; if (timer) clearTimeout(timer); timer = null; pending = new Map(); return status();
    }
    async function status() {
        let rows = [];
        try { rows = await records(); } catch (_) { /* reported below */ }
        const socket = window.frappe && window.frappe.realtime && window.frappe.realtime.socket;
        return { enabled, site: scope().site, user: scope().user, indexeddb: Boolean(window.indexedDB), browser_network: online, http_reachable: httpReachable, socket_connected: Boolean(socket && socket.connected), cached_orders: rows.length, total_cache_size: rows.reduce((sum, row) => sum + Number(row.payload_size_bytes || 0), 0), pending_refresh: pending.size + rows.filter((row) => row.pending_refresh).length, active_fetches: activeFetches, last_successful_version_check: lastVersionCheck, coordinator: paused ? "paused" : "running", current_tab_leader: leader || claimLeadership(), retry_count: retryCount, next_retry_at: nextRetryAt };
    }
    const api = {
        config: CONFIG, enable, disable, status,
        async list() { return records(); },
        async inspect(name) { return (await records()).find((row) => row.name === String(name || "").trim()) || null; },
        async syncNow() { await checkVersions(); return status(); },
        async prefetchNow() { await prefetch(); return status(); },
        async refreshOrder(name) { await markPending(name, "manual"); await saveBatch([String(name || "").trim()]); return status(); },
        pause() { paused = true; if (timer) clearTimeout(timer); timer = null; return status(); },
        resume() { paused = false; schedule(); return status(); },
        async clearOfficialCache() { const key = scopeKey(); await transaction("readwrite", async (store) => { const rows = await request(store.index("scope_key").getAll(key)); rows.forEach((row) => store.delete(row.cache_key)); }); pending.clear(); return status(); },
        configure(options = {}) { if (options.enabled === true) return enable(); if (options.enabled === false) return disable(); return status(); },
        _markOpen(name, value = true) { if (value) openOrders.add(name); else openOrders.delete(name); },
    };
    namespace.dcoCache = Object.freeze(api);
    if (enabled) enable().catch(() => {});
})();
