(() => {
    "use strict";

    const namespace = window.almdina = window.almdina || {};
    const DB_NAME = "almdina_erp_dco_order_cache";
    const DB_VERSION = 7;
    const STORE = "official_board_editor_projections";
    const METHOD =
        "almdina_erp.almdina_erp.services.board_editor_query_service.get_board_editor_projection";
    const ASSET_TOKEN_KEY = "board_editor_assets_token";
    const CONCURRENCY = 1;

    let dbPromise = null;
    let paused = false;
    let draining = false;
    const queue = [];
    const queued = new Set();
    const inflight = new Map();
    const generations = new Map();
    const failedPrepares = new Map();
    let lastOpen = {
        source: null,
        order_name: "",
        plan_name: "",
        init_ms: null,
        at: null,
    };
    let lastRead = {
        order_name: "",
        plan_name: "",
        ready: false,
        reasons: [],
        checks_ms: {},
        total_ms: null,
        at: null,
    };
    const revalidateFlights = new Map();
    let lastPrepare = {
        state: "idle",
        order_name: "",
        plan_name: "",
        error: null,
        at: null,
    };
    let preparedAssetsToken = "";
    let assetsReady = false;
    let assetsReason = "board_editor_assets_not_checked";

    const cacheApi = () => namespace.dcoCache || null;
    const scope = () => {
        const runtime = cacheApi()?.runtimeContext?.() || {};
        return {
            site: String(runtime.site || window.frappe?.boot?.sitename || "").trim(),
            user: String(runtime.user || window.frappe?.session?.user || "").trim(),
            scopeKey: String(runtime.scopeKey || ""),
            enabled: runtime.enabled === true,
        };
    };
    const bytesOf = (value) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
    const recordKey = (scopeKey, orderName, planName) => (
        `${scopeKey}::${encodeURIComponent(orderName)}::${encodeURIComponent(planName)}`
    );
    const generationKey = (orderName, planName) => `${orderName}::${planName}`;

    function currentAssetToken() {
        const list = window.AlmdinaDcoOffline?.boardEditorAssets?.() || [];
        return list.join("|");
    }

    function permissionAllowed() {
        const permissions = window.AlmdinaPermissions;
        if (permissions && typeof permissions.can === "function") {
            return permissions.can("use_board_editor") === true
                && permissions.can("view_cutting_plan") === true;
        }
        return true;
    }

    function openDb() {
        if (dbPromise) return dbPromise;
        if (!window.indexedDB) return Promise.reject(new Error("IndexedDB unavailable"));
        dbPromise = new Promise((resolve, reject) => {
            const request = window.indexedDB.open(DB_NAME, DB_VERSION);
            request.onupgradeneeded = () => {
                try { request.transaction.abort(); } catch (_) { /* official cache owns schema upgrades */ }
                reject(new Error("Board editor cache schema is not ready"));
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

    function payloadComplete(payload, orderName, planName) {
        if (!payload || typeof payload !== "object") return false;
        if (String(payload.order_name || "").trim() !== orderName) return false;
        if (String((payload.plan && payload.plan.name) || "").trim() !== planName) return false;
        if (!payload.projection || typeof payload.projection !== "object") return false;
        if (!payload.capabilities || payload.capabilities.use_board_editor !== true) return false;
        if (!payload.freshness || typeof payload.freshness !== "object") return false;
        if (!payload.editor_draft || typeof payload.editor_draft !== "object") return false;
        if (!payload.saved_drawings || typeof payload.saved_drawings !== "object") return false;
        return true;
    }

    function revisionToken(payload) {
        const plan = (payload && payload.plan) || {};
        const freshness = (payload && payload.freshness) || {};
        const draft = (payload && payload.editor_draft) || {};
        return [
            freshness.content_revision_token || plan.content_revision_token || "",
            plan.modified || "",
            plan.input_fingerprint || "",
            String(draft.draft_version || 0),
            JSON.stringify(payload.saved_drawings || {}),
        ].join("|");
    }

    async function readRecord(orderName, planName) {
        const current = scope();
        if (!current.scopeKey || !orderName || !planName) return null;
        const key = recordKey(current.scopeKey, orderName, planName);
        return withStore("readonly", (store) => requestValue(store.get(key)));
    }

    async function listRecords() {
        const current = scope();
        if (!current.scopeKey) return [];
        const rows = await withStore("readonly", (store) => {
            if (!store.indexNames.contains("scope_key")) return requestValue(store.getAll());
            return requestValue(store.index("scope_key").getAll(current.scopeKey));
        });
        return Array.isArray(rows) ? rows : [];
    }

    async function deleteRecord(orderName, planName) {
        const current = scope();
        if (!current.scopeKey) return;
        const key = recordKey(current.scopeKey, orderName, planName);
        generations.set(generationKey(orderName, planName), (generations.get(generationKey(orderName, planName)) || 0) + 1);
        await withStore("readwrite", (store) => {
            store.delete(key);
        });
    }

    async function forgetOrder(orderName) {
        const current = scope();
        if (!current.scopeKey) return;
        const rows = await listRecords();
        const targets = rows.filter((row) => !orderName || row.order_name === orderName);
        for (const row of targets) {
            await deleteRecord(row.order_name, row.plan_name);
        }
    }

    async function officialOrder(orderName) {
        const api = cacheApi();
        if (!api || typeof api.readOfficial !== "function") return null;
        return api.readOfficial(orderName);
    }

    function eligiblePlans(snapshot) {
        const workspace = snapshot && snapshot.resources && snapshot.resources.plan_workspace;
        const plans = workspace && workspace.plans;
        const caps = (workspace && workspace.capabilities) || {};
        if (!plans || typeof plans !== "object") return [];
        if (!permissionAllowed()) return [];
        const selected = [];
        const seen = new Set();
        const consider = (row, allowed) => {
            const name = String((row && row.name) || "").trim();
            if (!allowed || !name || seen.has(name)) return;
            seen.add(name);
            selected.push({
                name,
                modified: String(row.modified || ""),
                revision: row.revision,
                source_type: String(row.source_type || ""),
                status: String(row.status || ""),
            });
        };
        consider(plans.system_draft, caps.view_system !== false);
        consider(plans.uploaded_draft, caps.view_uploaded !== false);
        consider(plans.approved, caps.view_approved !== false);
        consider(plans.board_editor_draft, caps.view_system !== false);
        return selected;
    }

    async function storageWouldExceed(extraBytes) {
        const api = cacheApi();
        if (!api || typeof api.status !== "function") return false;
        const status = await api.status();
        const used = Number(status.total_cache_size || 0) + Number(status.board_editor_bytes || 0);
        const limit = Number(api.config && api.config.maxBytes) || (200 * 1024 * 1024);
        const rows = await listRecords();
        const editorBytes = rows.reduce((sum, row) => sum + Number(row.payload_size_bytes || 0), 0);
        return (used + editorBytes + extraBytes) > limit;
    }

    function serverCall(orderName, planName) {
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
            body: JSON.stringify({ order_name: orderName, plan_name: planName }),
        }).then(async (response) => {
            const status = Number(response.status || 0);
            let data = null;
            try { data = await response.json(); } catch (_) { data = null; }
            if (status === 401 || status === 403) {
                throw Object.assign(new Error("Board editor projection denied"), {
                    httpStatus: status,
                    permission_denied: true,
                });
            }
            if (!response.ok || (data && data.exc)) {
                const missing = status === 404
                    || String((data && data.exc_type) || "").includes("DoesNotExist")
                    || String((data && data._server_messages) || "").toLowerCase().includes("not available");
                throw Object.assign(new Error(missing ? "Board editor plan unavailable" : "Board editor projection failed"), {
                    httpStatus: status,
                    code: missing ? "missing" : "http_failure",
                    missing: missing,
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

    async function storeProjection(orderName, planName, payload, extras = {}) {
        const current = scope();
        if (!current.scopeKey || !payloadComplete(payload, orderName, planName)) {
            return { stored: false, reason: "incomplete_projection" };
        }
        const size = bytesOf(payload);
        if (await storageWouldExceed(size)) return { stored: false, reason: "storage_limit" };
        const key = recordKey(current.scopeKey, orderName, planName);
        const token = revisionToken(payload);
        const expectedGeneration = extras.generation;
        const existing = await readRecord(orderName, planName);
        if (
            existing
            && expectedGeneration != null
            && Number(existing.generation || 0) !== Number(expectedGeneration)
        ) {
            return { stored: false, reason: "stale_generation" };
        }
        if (existing && existing.revision_token && existing.revision_token > token && extras.allowOlder !== true) {
            // Lexicographic compare is not a clock; keep the newer prepared_at instead.
        }
        if (existing && existing.prepared_at && extras.prepared_at && existing.prepared_at > extras.prepared_at) {
            return { stored: false, reason: "older_response" };
        }
        const official = await officialOrder(orderName);
        const fingerprint = official && official.metadata && official.metadata.permission_fingerprint;
        const record = {
            cache_key: key,
            scope_key: current.scopeKey,
            site: current.site,
            user: current.user,
            order_name: orderName,
            plan_name: planName,
            payload,
            payload_size_bytes: size,
            revision_token: token,
            content_revision_token: String(
                (payload.freshness && payload.freshness.content_revision_token)
                || (payload.plan && payload.plan.content_revision_token)
                || "",
            ),
            source_input_fingerprint: String((payload.plan && payload.plan.input_fingerprint) || ""),
            draft_version: Number((payload.editor_draft && payload.editor_draft.draft_version) || 0),
            drawing_versions: payload.saved_drawings || {},
            permission_fingerprint: fingerprint || extras.permission_fingerprint || null,
            projection_schema: String((payload.projection && payload.projection.schema_version) || ""),
            assets_token: currentAssetToken(),
            prepared_at: extras.prepared_at || new Date().toISOString(),
            generation: Number(existing && existing.generation || 0),
            permission_invalidated: false,
        };
        await withStore("readwrite", (store) => {
            store.put(record);
        });
        return { stored: true, record };
    }

    async function preparePlan(orderName, planName, extras = {}) {
        if (paused) {
            lastPrepare = { state: "paused", order_name: orderName, plan_name: planName, error: "offline", at: new Date().toISOString() };
            return { stored: false, reason: "offline" };
        }
        const existing = await readRecord(orderName, planName);
        if (
            existing
            && existing.permission_invalidated !== true
            && extras.plan_modified
            && existing.payload
            && String((existing.payload.plan && existing.payload.plan.modified) || "") === String(extras.plan_modified)
            && existing.assets_token === currentAssetToken()
        ) {
            return { stored: true, skipped: true, reason: "unchanged_revision" };
        }
        const failed = failedPrepares.get(generationKey(orderName, planName));
        if (
            failed
            && String(failed.plan_modified || "") === String(extras.plan_modified || "")
        ) {
            lastPrepare = {
                state: "failed",
                order_name: orderName,
                plan_name: planName,
                error: failed.error,
                at: failed.at,
            };
            return { stored: false, skipped: true, reason: "prepare_failed" };
        }
        const genKey = generationKey(orderName, planName);
        const generation = (generations.get(genKey) || 0) + 1;
        generations.set(genKey, generation);
        inflight.set(genKey, generation);
        lastPrepare = { state: "running", order_name: orderName, plan_name: planName, error: null, at: new Date().toISOString() };
        const startedAt = new Date().toISOString();
        try {
            const payload = await serverCall(orderName, planName);
            if (inflight.get(genKey) !== generation) return { stored: false, reason: "stale_response" };
            const result = await storeProjection(orderName, planName, payload, {
                generation: existing ? existing.generation : 0,
                prepared_at: startedAt,
            });
            if (result.stored) failedPrepares.delete(genKey);
            lastPrepare = {
                state: result.stored ? "ready" : "rejected",
                order_name: orderName,
                plan_name: planName,
                error: result.stored ? null : result.reason,
                at: new Date().toISOString(),
            };
            return result;
        } catch (error) {
            if (isPermissionDenial(error)) {
                await deleteRecord(orderName, planName);
                lastPrepare = { state: "denied", order_name: orderName, plan_name: planName, error: "permission_denied", at: new Date().toISOString() };
                return { stored: false, reason: "permission_denied" };
            }
            const failedAt = new Date().toISOString();
            const failedError = String(error && error.message || error);
            failedPrepares.set(genKey, {
                plan_modified: String(extras.plan_modified || ""),
                error: failedError,
                at: failedAt,
            });
            lastPrepare = { state: "failed", order_name: orderName, plan_name: planName, error: failedError, at: failedAt };
            return { stored: false, reason: "prepare_failed" };
        } finally {
            if (inflight.get(genKey) === generation) inflight.delete(genKey);
        }
    }

    async function queueOrder(orderName) {
        const name = String(orderName || "").trim();
        if (!name || queued.has(name)) return;
        queued.add(name);
        queue.push(name);
        drainQueue();
    }

    async function queueStoredOrders() {
        const api = cacheApi();
        if (!api || typeof api.list !== "function") return;
        const rows = await api.list();
        const current = window.frappe && typeof frappe.get_route === "function" ? frappe.get_route() : [];
        const currentOrder = current && current[0] === "Form" && current[1] === "Door Cutting Order"
            ? String(current[2] || "").trim()
            : "";
        const names = rows
            .filter((row) => row && row.payload_present && !row.permission_invalidated)
            .map((row) => row.name)
            .sort((left, right) => (left === currentOrder ? -1 : right === currentOrder ? 1 : 0));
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
                const official = await officialOrder(orderName);
                if (!official || !official.payload) continue;
                const plans = eligiblePlans(official.payload);
                for (let index = 0; index < plans.length; index += CONCURRENCY) {
                    if (paused) break;
                    const plan = plans[index];
                    await preparePlan(orderName, plan.name, { plan_modified: plan.modified });
                }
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

    async function inspect(orderName, planName) {
        const row = await readRecord(String(orderName || "").trim(), String(planName || "").trim());
        if (!row) return { stored: false, reason: "not_prepared" };
        return {
            stored: true,
            order_name: row.order_name,
            plan_name: row.plan_name,
            bytes: row.payload_size_bytes,
            projection_schema: row.projection_schema,
            content_revision_token: row.content_revision_token,
            source_input_fingerprint: row.source_input_fingerprint,
            draft_version: row.draft_version,
            drawing_versions: row.drawing_versions,
            permission_fingerprint: row.permission_fingerprint,
            prepared_at: row.prepared_at,
            assets_token_matches: row.assets_token === currentAssetToken(),
            permission_invalidated: row.permission_invalidated === true,
            complete: payloadComplete(row.payload, row.order_name, row.plan_name),
        };
    }

    function displayAssetsAlreadyLoaded() {
        return Boolean(
            window.AlmdinaBoardEditor
            && window.AlmdinaBoardEditor.WorkspaceController
            && window.AlmdinaBoardEditor.Api
        );
    }

    async function readForOpen(orderName, planName, options = {}) {
        const started = Date.now();
        const name = String(orderName || "").trim();
        const plan = String(planName || "").trim();
        const reasons = [];
        const checks = {};
        const timed = async (label, operation) => {
            const mark = Date.now();
            try {
                return await operation();
            } finally {
                checks[label] = Date.now() - mark;
            }
        };
        const cache = cacheApi();
        if (cache && typeof cache.whenLocallyEnabled === "function" && cache.runtimeContext
            && cache.runtimeContext().enabled !== true) {
            await timed("when_locally_enabled", () => cache.whenLocallyEnabled());
        }
        const context = await timed("offline_context", async () => (
            cache?.offlineContextStatus ? cache.offlineContextStatus() : { valid: false, reason: "official_cache_unavailable" }
        ));
        if (!context.valid) reasons.push(context.reason || "offline_context_invalid");
        const permissionMark = Date.now();
        if (!permissionAllowed()) reasons.push("use_board_editor_denied");
        checks.permission = Date.now() - permissionMark;
        const displayReady = options.displayAssetsReady === true || displayAssetsAlreadyLoaded();
        if (!displayReady) {
            await timed("asset_readiness", () => refreshAssetReadiness());
            if (!assetsReady) reasons.push(assetsReason || "board_editor_assets_not_ready");
        } else {
            checks.asset_readiness = 0;
            assetsReady = true;
            assetsReason = null;
        }
        const official = await timed("official_order", () => officialOrder(name));
        if (!official || !official.payload) reasons.push("order_not_cached");
        if (official && official.metadata && official.metadata.permission_invalidated) reasons.push("order_permission_invalidated");
        const row = await timed("projection_record", () => readRecord(name, plan));
        if (!row) reasons.push("projection_not_prepared");
        if (row && row.permission_invalidated) reasons.push("projection_permission_invalidated");
        if (row && !payloadComplete(row.payload, name, plan)) reasons.push("projection_incomplete");
        if (row && official && official.metadata && row.permission_fingerprint
            && official.metadata.permission_fingerprint
            && row.permission_fingerprint !== official.metadata.permission_fingerprint) {
            reasons.push("permission_fingerprint_mismatch");
        }
        if (!displayReady && row && row.assets_token && row.assets_token !== currentAssetToken()) {
            reasons.push("assets_token_mismatch");
        }
        const ready = reasons.length === 0;
        lastRead = {
            order_name: name,
            plan_name: plan,
            ready,
            reasons: reasons.slice(),
            checks_ms: checks,
            total_ms: Date.now() - started,
            at: new Date().toISOString(),
        };
        return {
            ready,
            reasons,
            payload: ready ? row.payload : null,
            revision_token: row ? row.revision_token : "",
            prepared_at: row ? row.prepared_at : null,
            checks_ms: checks,
            total_ms: lastRead.total_ms,
        };
    }

    function revalidate(orderName, planName) {
        const name = String(orderName || "").trim();
        const plan = String(planName || "").trim();
        const flightKey = generationKey(name, plan);
        if (revalidateFlights.has(flightKey)) return revalidateFlights.get(flightKey);
        const startedAt = new Date().toISOString();
        const generation = (generations.get(flightKey) || 0) + 1;
        generations.set(flightKey, generation);
        const flight = (async () => {
            try {
                const payload = await serverCall(name, plan);
                if (generations.get(flightKey) !== generation) {
                    return { ok: false, payload: null, permission_denied: false, stale: true };
                }
                const stored = await storeProjection(name, plan, payload, { prepared_at: startedAt });
                if (stored && stored.reason === "older_response") {
                    return { ok: false, payload: null, permission_denied: false, stale: true };
                }
                return { ok: true, payload, permission_denied: false, stored: stored && stored.stored === true };
            } catch (error) {
                if (isPermissionDenial(error)) {
                    await deleteRecord(name, plan);
                    return { ok: false, payload: null, permission_denied: true, error };
                }
                if (error && (error.missing === true || error.code === "missing" || Number(error.httpStatus) === 404)) {
                    return { ok: false, payload: null, permission_denied: false, missing: true, error };
                }
                return { ok: false, payload: null, permission_denied: false, offline: true, error };
            } finally {
                if (revalidateFlights.get(flightKey) === flight) revalidateFlights.delete(flightKey);
            }
        })();
        revalidateFlights.set(flightKey, flight);
        return flight;
    }

    async function refreshAssetReadiness() {
        const token = currentAssetToken();
        preparedAssetsToken = token;
        if (!token) {
            assetsReady = false;
            assetsReason = "board_editor_asset_list_unavailable";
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
            let cachedUrls = null;
            const matches = await Promise.all(assets.map(async (asset) => {
                if (await cache.match(asset)) return true;
                const routeApi = window.AlmdinaDcoOfflineRoute;
                if (!routeApi || typeof routeApi.selectCompatibleCachedAssetUrl !== "function") return false;
                if (!cachedUrls) {
                    const keys = await cache.keys();
                    cachedUrls = keys.map((entry) => (entry && entry.url) || String(entry || ""));
                }
                const selected = routeApi.selectCompatibleCachedAssetUrl(asset, cachedUrls, window.location.origin);
                return Boolean(selected && await cache.match(selected));
            }));
            assetsReady = matches.length > 0 && matches.every(Boolean);
            assetsReason = assetsReady ? null : "board_editor_assets_not_cached";
            return assetsReady;
        } catch (_) {
            assetsReady = false;
            assetsReason = "board_editor_assets_unreadable";
            return false;
        }
    }

    function noteOpen(details) {
        lastOpen = {
            source: details && details.source || null,
            order_name: details && details.order_name || "",
            plan_name: details && details.plan_name || "",
            init_ms: details && details.init_ms != null ? Number(details.init_ms) : null,
            at: new Date().toISOString(),
        };
    }

    async function diagnostics() {
        await refreshAssetReadiness();
        const rows = await listRecords().catch(() => []);
        const bytes = rows.reduce((sum, row) => sum + Number(row.payload_size_bytes || 0), 0);
        return {
            assets_ready: assetsReady,
            assets_reason: assetsReason,
            assets_token: preparedAssetsToken,
            prepared_plans: rows.filter((row) => row && row.permission_invalidated !== true).length,
            stored_bytes: bytes,
            background: {
                paused,
                draining,
                queued: queue.length,
                inflight: inflight.size,
                last_prepare: lastPrepare,
            },
            last_open: lastOpen,
            last_read: lastRead,
            plans: rows.map((row) => ({
                order_name: row.order_name,
                plan_name: row.plan_name,
                bytes: row.payload_size_bytes,
                content_revision_token: row.content_revision_token,
                prepared_at: row.prepared_at,
                complete: payloadComplete(row.payload, row.order_name, row.plan_name),
            })),
        };
    }

    async function notReadyReason(orderName, planName) {
        const result = await readForOpen(orderName, planName);
        return result.ready ? null : (result.reasons[0] || "not_prepared");
    }

    const api = {
        queueOrder,
        queueStoredOrders,
        forgetOrder,
        pause,
        resume,
        inspect,
        readForOpen,
        revalidate,
        diagnostics,
        notReadyReason,
        noteOpen,
        preparePlan,
        storePayload: (orderName, planName, payload) => storeProjection(
            String(orderName || "").trim(),
            String(planName || "").trim(),
            payload,
            { prepared_at: new Date().toISOString() },
        ),
        payloadComplete,
        revisionToken,
        ASSET_TOKEN_KEY,
    };

    window.AlmdinaBoardEditorOffline = api;
    if (cacheApi() && typeof cacheApi().registerBoardEditor === "function") {
        cacheApi().registerBoardEditor(api);
    }
})();
