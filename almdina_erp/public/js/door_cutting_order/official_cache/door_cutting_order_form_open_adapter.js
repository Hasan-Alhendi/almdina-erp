(() => {
    "use strict";

    const namespace = window.almdina = window.almdina || {};
    if (namespace.dcoCache && namespace.dcoCache.formOpen) return;

    const DOCTYPE = "Door Cutting Order";
    const FLAG = "almdina.dco-cache.form-open.enabled";
    const VALIDATE = "almdina_erp.almdina_erp.services.door_cutting_order_cache_service.validate_order_cache_open";
    const BATCH = "almdina_erp.almdina_erp.services.door_cutting_order_cache_service.get_order_cache_batch";
    const SNAPSHOT_SCHEMA = 1;
    const FINANCIAL_FIELDS = new Set([
        "board_rate_usd", "cutting_cost_per_board_usd", "mdf_cost_usd", "cutting_cost_usd",
        "edge_cost_usd", "total_cost_usd", "special_shapes_baseline_cost_usd",
        "special_shapes_estimated_total_usd", "special_shapes_final_total_usd",
        "extra_addons_total_usd", "customer_quote_total_usd", "material_variance_cost_usd",
        "actual_cost_usd", "customer_quote_status", "current_price_approval",
        "edge_break_rate_usd", "edge_break_cost_usd", "edge_long_rate_usd", "edge_width_rate_usd",
        "edge_long_cost_usd", "edge_width_cost_usd", "edge_rate_usd",
        "special_shape_estimated_unit_price_usd", "special_shape_custom_unit_price_usd",
        "special_shape_final_unit_price_usd", "special_shape_price_status", "special_shape_price_note",
        "special_shape_price_approved_by", "special_shape_price_approved_on",
        "clipped_corner_edge_price_usd", "clipped_corner_edge_price_status",
        "clipped_corner_edge_price_note", "clipped_corner_edge_price_set_by",
        "clipped_corner_edge_price_set_on", "extra_double_unit_price_usd", "extra_double_total_usd",
        "extra_full_door_double_unit_price_usd", "extra_full_door_double_total_usd",
        "extra_liner_unit_price_usd", "extra_liner_total_usd", "extra_back_groove_unit_price_usd",
        "extra_back_groove_total_usd", "extra_recessed_handle_cutout_unit_price_usd",
        "extra_recessed_handle_cutout_total_usd",
    ]);
    const metrics = {
        open_attempts: 0,
        cache_hits: 0,
        cache_misses: 0,
        version_mismatches: 0,
        permission_rejections: 0,
        projection_mismatches: 0,
        dirty_document_bypasses: 0,
        stale_response_rejections: 0,
        fallback_count: 0,
        indexeddb_read_ms: 0,
        server_validation_ms: 0,
        local_visible_ms: 0,
        update_complete_ms: 0,
        network_rpc_open: 0,
        served_local_reads: 0,
        missing_local_resource: 0,
        reused_payload_bytes: 0,
        transferred_bytes: 0,
    };
    let enabled = false;
    let epoch = 0;
    let sequence = 0;
    let lastReason = "disabled";
    let lastStatus = null;
    let lastSource = null;
    let lastCompleteness = null;
    let indicatorState = null;
    let indicatorTimer = null;
    let indicatorNode = null;
    let viewedName = "";
    const activeSnapshots = new Map();
    const resourceSync = new Map();
    const readFlights = new Map();
    const clock = () => window.performance?.now?.() || Date.now();

    function current() { return window.frappe || (typeof frappe !== "undefined" ? frappe : null); }
    function phrase(kind) {
        try {
            if (kind === "checking") return __("Local data — verifying");
            if (kind === "fresh") return __("Data is current");
            if (kind === "offline") return __("You are viewing a locally saved copy. The order may have changed since the last sync.");
            if (kind === "updating") return __("A newer copy is available — updating");
            if (kind === "access") return __("Updating access to this order");
            if (kind === "missing") return __("This view is not available in the local copy");
        } catch (_error) { /* Translator is optional until Desk finishes booting. */ }
        if (kind === "checking") return "Local data — verifying";
        if (kind === "fresh") return "Data is current";
        if (kind === "offline") return "You are viewing a locally saved copy. The order may have changed since the last sync.";
        if (kind === "updating") return "A newer copy is available — updating";
        if (kind === "access") return "Updating access to this order";
        if (kind === "missing") return "This view is not available in the local copy";
        return "";
    }
    function documentLocals() {
        if (typeof locals !== "undefined" && locals) return locals;
        return window.locals || null;
    }
    function scope() {
        const api = current();
        const site = String(api?.boot?.sitename || api?.boot?.site || api?.boot?.site_name || "").trim();
        const user = String(api?.session?.user || "").trim();
        return { site, user, scopeKey: `${encodeURIComponent(site)}::${encodeURIComponent(user)}` };
    }
    function flagKey() { return `${FLAG}:${scope().scopeKey}`; }
    function route() { return current()?.get_route?.() || []; }
    function orderName() {
        const value = route();
        if (value[0] !== "Form" || value[1] !== DOCTYPE) return "";
        return String(value.slice(2).join("/") || "").trim();
    }
    function enabledFromStorage() {
        try { return window.localStorage?.getItem(flagKey()) === "1"; } catch (_error) { return false; }
    }
    function clone(value) {
        if (value == null) return value;
        try { return JSON.parse(JSON.stringify(value)); }
        catch (_error) { return value; }
    }
    function online() { return window.navigator?.onLine !== false; }
    function guestUser(user) { return !user || user === "Guest"; }
    function currentAttempt(name, token) {
        const cache = namespace.dcoCache;
        const runtime = cache?.runtimeContext?.(name);
        const currentScope = scope();
        return Boolean(token && token.id === sequence && token.epoch === epoch
            && token.runtimeEpoch === runtime?.epoch
            && token.site === currentScope.site && token.user === currentScope.user
            && !guestUser(currentScope.user)
            && token.scopeKey === currentScope.scopeKey && token.name === name
            && token.generation === runtime?.generation && !runtime?.permissionDenied
            && orderName() === name && enabled);
    }
    function beginToken(name) {
        sequence += 1;
        const runtime = namespace.dcoCache?.runtimeContext?.(name) || {};
        const currentScope = scope();
        return {
            id: sequence,
            epoch,
            runtimeEpoch: runtime.epoch,
            site: currentScope.site,
            user: currentScope.user,
            scopeKey: currentScope.scopeKey,
            name,
            generation: runtime.generation,
            started: clock(),
            retries: 0,
        };
    }
    function dirtyDocument(name) {
        const frm = window.cur_frm;
        if (!frm || frm.doctype !== DOCTYPE || String(frm.doc?.name || "") !== name) return false;
        if (typeof frm.is_dirty === "function" && frm.is_dirty()) return true;
        return Boolean(frm.__almdina_edit_session_abandoned || frm.__almdina_recovery_restore_in_progress || frm.doc?.__unsaved);
    }
    function callMethod(method, args) {
        metrics.network_rpc_open += 1;
        return new Promise((resolve, reject) => {
            const api = current();
            if (!api || typeof api.call !== "function") {
                reject(Object.assign(new Error("Frappe RPC unavailable"), { code: "api_unavailable" }));
                return;
            }
            let settled = false;
            const finish = (handler, value) => {
                if (settled) return;
                settled = true;
                handler(value);
            };
            api.call({
                method,
                type: "GET",
                args,
                quiet: true,
                almdina_background: true,
                callback: (response) => finish(resolve, response && response.message),
                error: (error) => finish(reject, error || new Error("rpc_failed")),
            });
        });
    }
    function sessionFailure(error) {
        const status = Number(error?.status || error?.httpStatus || error?.xhr?.status || 0);
        if (status === 401 || status === 403) return true;
        const text = `${error?.exc_type || ""} ${error?.exception || ""} ${error?.message || ""}`;
        return /PermissionError|AuthenticationError|SessionExpired|Session Stopped|Not permitted/i.test(text);
    }
    function usableSnapshot(local) {
        if (!local || local.tombstone || !local.metadata || !local.payload) return null;
        const metadata = local.metadata;
        const projectionVersion = Number(namespace.dcoCache?.config?.projectionVersion || 0);
        if (!metadata.payload_present || metadata.permission_invalidated) return null;
        if (Number(metadata.projection_version) !== projectionVersion) return null;
        const payload = local.payload;
        if (Number(payload.snapshot_schema_version) !== SNAPSHOT_SCHEMA || !payload.document) return null;
        if (payload.completeness && payload.completeness.document !== true) return null;
        const name = String(payload.name || payload.document.name || "");
        if (!name || String(payload.document.name || name) !== name) return null;
        return payload;
    }
    function completenessOf(payload) {
        const source = payload && payload.completeness;
        if (!source || typeof source !== "object") return null;
        const copy = {};
        Object.keys(source).forEach((key) => {
            const value = source[key];
            if (typeof value === "boolean" || typeof value === "string") copy[key] = value;
        });
        return copy;
    }
    function lockPermissions(docinfo) {
        const permissions = { ...(docinfo.permissions || {}) };
        docinfo._almdina_server_permissions = clone(permissions);
        ["write", "create", "submit", "cancel", "delete", "amend"].forEach((key) => {
            if (key in permissions) permissions[key] = 0;
        });
        if (permissions.read == null) permissions.read = 1;
        docinfo.permissions = permissions;
    }
    function hydrate(snapshot, verified) {
        const api = current();
        const model = api && api.model;
        if (!model || typeof model.sync !== "function") return false;
        const doc = clone(snapshot.document);
        doc.doctype = DOCTYPE;
        doc.name = String(snapshot.name || doc.name || "");
        doc.__almdina_official_snapshot = 1;
        doc.__almdina_snapshot_verified = verified ? 1 : 0;
        doc.__unsaved = 0;
        delete doc.__islocal;
        const docinfo = snapshot.form_context && snapshot.form_context.docinfo
            ? clone(snapshot.form_context.docinfo)
            : { comments: [], attachments: [], versions: [], permissions: { read: 1 } };
        docinfo.doctype = DOCTYPE;
        docinfo.name = doc.name;
        if (!verified) lockPermissions(docinfo);
        model.sync({ docs: [doc], docinfo });
        const titles = snapshot.form_context && snapshot.form_context.link_titles;
        if (titles && typeof titles === "object") {
            api._link_titles = { ...(api._link_titles || {}), ...titles };
        }
        const storedRoot = documentLocals();
        const stored = storedRoot && storedRoot[DOCTYPE] && storedRoot[DOCTYPE][doc.name];
        if (stored) {
            stored.__almdina_official_snapshot = 1;
            stored.__almdina_snapshot_verified = verified ? 1 : 0;
            stored.__unsaved = 0;
            delete stored.__islocal;
            // Frappe treats a document synced in the last two minutes as fresh and
            // may discard it before a background reload. A local snapshot is not
            // that server sync, so the form must not be wiped while offline.
            delete stored.__last_sync_on;
        }
        activeSnapshots.set(doc.name, snapshot);
        lastCompleteness = completenessOf(snapshot);
        return true;
    }
    function stripFinancial(value) {
        if (Array.isArray(value)) return value.map(stripFinancial);
        if (!value || typeof value !== "object") return value;
        const copy = {};
        Object.keys(value).forEach((key) => {
            if (FINANCIAL_FIELDS.has(key)) return;
            copy[key] = stripFinancial(value[key]);
        });
        return copy;
    }
    function stripDisplayedCosts(name) {
        const api = current();
        const root = documentLocals();
        const doc = root && root[DOCTYPE] && root[DOCTYPE][name];
        if (!doc || !api?.model?.sync) return;
        const stripped = stripFinancial(clone(doc));
        stripped.doctype = DOCTYPE;
        stripped.name = name;
        stripped.__almdina_official_snapshot = 1;
        stripped.__almdina_snapshot_verified = 0;
        stripped.__unsaved = 0;
        api.model.sync({ docs: [stripped] });
        const snapshot = activeSnapshots.get(name);
        if (snapshot && snapshot.resources) delete snapshot.resources.costs;
        if (snapshot && snapshot.completeness) snapshot.completeness.costs = false;
        resourceSync.forEach((_value, key) => { if (key.startsWith(`${name}::costs`)) resourceSync.delete(key); });
    }
    function conceal(name) {
        const api = current();
        activeSnapshots.delete(name);
        resourceSync.forEach((_value, key) => { if (key.startsWith(`${name}::`)) resourceSync.delete(key); });
        if (api?.model?.remove_from_locals) api.model.remove_from_locals(DOCTYPE, name);
        const cache = namespace.dcoCache;
        if (cache && typeof cache.forgetOfficial === "function") cache.forgetOfficial(name).catch(() => {});
        if (orderName() === name && api?.set_route) api.set_route("List", DOCTYPE);
        if (api?.msgprint) {
            api.msgprint({
                title: phrase("access"),
                indicator: "red",
                message: phrase("access"),
            });
        }
    }
    function hostNode(frm) {
        const host = frm?.layout?.wrapper || frm?.page?.wrapper || frm?.wrapper;
        if (!host) return null;
        if (host.jquery) return host[0] || null;
        if (host.nodeType) return host;
        return host[0] || null;
    }
    function ensureStyle() {
        const doc = window.document;
        if (!doc || doc.getElementById("almdina-dco-local-indicator-style")) return;
        const style = doc.createElement("style");
        style.id = "almdina-dco-local-indicator-style";
        style.textContent = [
            ".almdina-dco-local-indicator{margin:8px 16px 0;padding:6px 10px;border-radius:8px;font-size:12px;line-height:1.4;background:var(--control-bg,#f4f5f6);color:var(--text-muted,#5b6270);}",
            ".almdina-dco-local-indicator[data-state='offline']{background:var(--yellow-50,#fff7e6);color:var(--text-color,#1f2933);}",
            "[data-theme='dark'] .almdina-dco-local-indicator{background:var(--control-bg,#1f242b);color:var(--text-muted,#c5cdd8);}",
            "[data-theme='dark'] .almdina-dco-local-indicator[data-state='offline']{background:#3a3120;color:var(--text-color,#f3f4f6);}",
        ].join("");
        (doc.head || doc.documentElement).appendChild(style);
    }
    function renderIndicator(frm, state) {
        indicatorState = state;
        if (!frm) frm = window.cur_frm;
        const host = hostNode(frm);
        if (!host || !window.document) return;
        ensureStyle();
        let node = host.querySelector(":scope > .almdina-dco-local-indicator, .almdina-dco-local-indicator");
        if (!state) {
            if (indicatorNode) indicatorNode.remove();
            if (node && node !== indicatorNode) node.remove();
            indicatorNode = null;
            return;
        }
        if (!node) {
            node = window.document.createElement("div");
            node.className = "almdina-dco-local-indicator";
            node.setAttribute("role", "status");
            host.insertBefore(node, host.firstChild);
        }
        indicatorNode = node;
        node.dataset.state = state;
        node.textContent = phrase(state);
        if (indicatorTimer) window.clearTimeout(indicatorTimer);
        if (state === "fresh") {
            indicatorTimer = window.setTimeout(() => {
                if (indicatorState === "fresh") renderIndicator(window.cur_frm, null);
            }, 2500);
        }
    }
    function rerender(name) {
        const frm = window.cur_frm;
        if (!frm || frm.doctype !== DOCTYPE || String(frm.doc?.name || "") !== name) return;
        if (dirtyDocument(name)) return;
        if (typeof frm.refresh === "function") frm.refresh();
    }
    function refreshResourceView(name, key) {
        const frm = window.cur_frm;
        if (!frm || frm.doctype !== DOCTYPE || String(frm.doc?.name || "") !== name || dirtyDocument(name)) return;
        if (key === "plan_workspace" && window.AlmdinaPlanWorkspaceState?.schedule) {
            window.AlmdinaPlanWorkspaceState.schedule(frm, true);
        } else if (key === "notes" && window.AlmdinaDoorCuttingOrderNotesUX?.refreshNotesSummary) {
            window.AlmdinaDoorCuttingOrderNotesUX.refreshNotesSummary(frm);
        }
    }
    function rememberResource(name, key, data) {
        const snapshot = activeSnapshots.get(name);
        if (snapshot) {
            snapshot.resources = { ...(snapshot.resources || {}), [key]: data };
            snapshot.completeness = { ...(snapshot.completeness || {}), [key]: true };
            lastCompleteness = completenessOf(snapshot);
        }
        resourceSync.set(`${name}::${key}`, "fresh");
        const cache = namespace.dcoCache;
        if (cache && typeof cache.mergeSnapshotResources === "function") {
            cache.mergeSnapshotResources(name, { [key]: data }, { [key]: true }).catch(() => {});
        }
    }
    function resourceData(name, key) {
        const snapshot = activeSnapshots.get(name);
        const resources = snapshot && snapshot.resources;
        if (!resources || !Object.prototype.hasOwnProperty.call(resources, key)) return null;
        const completeness = snapshot.completeness || {};
        if (completeness[key] === false || completeness[key] === "not_permitted") return null;
        return resources[key];
    }
    function storedResource(server, store) {
        if (typeof store === "function") return store(server);
        if (server && typeof server === "object" && Object.prototype.hasOwnProperty.call(server, "message")) {
            return server.message;
        }
        return server;
    }
    function readResource(request) {
        const spec = request || {};
        const key = String(spec.key || "");
        const name = String(spec.orderName || "").trim();
        const load = spec.load;
        const present = typeof spec.present === "function" ? spec.present : (data) => ({ message: clone(data) });
        if (typeof load !== "function") {
            return Promise.reject(Object.assign(new Error("resource_loader_missing"), { almdina_local_missing: key }));
        }
        if (!enabled || !key || !name || guestUser(scope().user)) {
            return Promise.resolve().then(() => load());
        }
        if (name !== orderName()) {
            if (spec.formView) {
                return Promise.reject(Object.assign(new Error("stale_view"), { almdina_stale: true }));
            }
            return Promise.resolve().then(() => load());
        }
        const cached = resourceData(name, key);
        if (cached != null) {
            metrics.served_local_reads += 1;
            refreshResourceInBackground(name, key, load, spec.store);
            return Promise.resolve(present(clone(cached)));
        }
        if (!online()) {
            metrics.missing_local_resource += 1;
            return Promise.reject(Object.assign(new Error("local_resource_missing"), { almdina_local_missing: key }));
        }
        const token = { epoch, sequence, name };
        return Promise.resolve().then(() => load()).then((server) => {
            if (token.epoch !== epoch || token.sequence !== sequence || orderName() !== name) {
                metrics.stale_response_rejections += 1;
                throw Object.assign(new Error("stale_view"), { almdina_stale: true });
            }
            const data = storedResource(server, spec.store);
            if (data !== undefined && data !== null) rememberResource(name, key, data);
            return server;
        });
    }
    function refreshResourceInBackground(name, key, load, store) {
        const syncKey = `${name}::${key}`;
        if (!online() || resourceSync.get(syncKey) === "fresh" || readFlights.has(syncKey)) return;
        readFlights.set(syncKey, true);
        const token = { epoch, sequence, name };
        Promise.resolve().then(() => load()).then((server) => {
            if (token.epoch !== epoch || token.sequence !== sequence || orderName() !== name) {
                metrics.stale_response_rejections += 1;
                return;
            }
            const data = storedResource(server, store);
            if (data === undefined || data === null) return;
            resourceSync.set(syncKey, "fresh");
            rememberResource(name, key, data);
            refreshResourceView(name, key);
        }).catch(() => {}).finally(() => {
            readFlights.delete(syncKey);
        });
    }
    function canLocalOpen(name) {
        return Boolean(enabled && name && name.indexOf("new-") !== 0 && !guestUser(scope().user));
    }
    function installFormFactory(api) {
        const views = api && api.views;
        const Base = views && views.FormFactory;
        if (!Base || Base.__almdinaDcoLocalForm) return;
        class LocalFormFactory extends Base {
            show() {
                const runtime = current();
                const activeRoute = (runtime && runtime.get_route && runtime.get_route()) || [];
                const pageName = runtime && runtime.get_route_str ? runtime.get_route_str() : "";
                const existed = Boolean(pageName && runtime.pages && runtime.pages[pageName]);
                const result = super.show();
                if (existed) this.revisitSavedOrder(activeRoute);
                return result;
            }
            revisitSavedOrder(activeRoute) {
                const name = (activeRoute || []).slice(2).join("/");
                if ((activeRoute || [])[1] !== DOCTYPE || !canLocalOpen(name) || dirtyDocument(name)) return;
                viewedName = name;
                const token = beginToken(name);
                revalidateOpenPage(name, token);
            }
            show_doc(route) {
                const activeRoute = route || [];
                const name = activeRoute.slice(2).join("/");
                const renamed = current()?.model?.new_names;
                if (activeRoute[1] !== DOCTYPE || !canLocalOpen(name) || (renamed && renamed[name])) {
                    return super.show_doc(activeRoute);
                }
                if (dirtyDocument(name)) {
                    metrics.dirty_document_bypasses += 1;
                    lastSource = "network";
                    lastReason = "dirty_document";
                    return super.show_doc(activeRoute);
                }
                viewedName = name;
                const token = beginToken(name);
                metrics.open_attempts += 1;
                return openFromLocal(name, token).then((outcome) => {
                    if (outcome === "stale" || !currentAttempt(name, token)) return null;
                    if (outcome !== "hit") {
                        lastSource = "network";
                        const loaded = super.show_doc(activeRoute);
                        persistServerSnapshot(name, token).catch(() => {});
                        return loaded;
                    }
                    if (typeof this.clear_attachment_preview_state === "function") {
                        this.clear_attachment_preview_state();
                    }
                    if (typeof this.render === "function") this.render(activeRoute[1], name);
                    return true;
                });
            }
        }
        LocalFormFactory.__almdinaDcoLocalForm = true;
        views.FormFactory = LocalFormFactory;
        const existing = api.view_factory && api.view_factory.Form;
        if (existing && existing instanceof Base && !(existing instanceof LocalFormFactory)) {
            Object.setPrototypeOf(existing, LocalFormFactory.prototype);
        }
    }
    function revalidateOpenPage(name, token) {
        const cache = namespace.dcoCache;
        if (!cache || typeof cache.readOfficial !== "function") return;
        cache.readOfficial(name).then((local) => {
            if (!currentAttempt(name, token)) return;
            const snapshot = usableSnapshot(local);
            if (!snapshot) return;
            activeSnapshots.set(name, snapshot);
            lastCompleteness = completenessOf(snapshot);
            revalidate(name, token, local.metadata).catch(() => {});
        }).catch(() => {});
    }
    async function applySnapshot(name, token, payload, extras, verified, source) {
        if (!currentAttempt(name, token) || dirtyDocument(name)) {
            metrics.stale_response_rejections += 1;
            return false;
        }
        if (!hydrate(payload, verified)) return false;
        const cache = namespace.dcoCache;
        if (cache && typeof cache.commitSnapshot === "function") {
            await cache.commitSnapshot(payload, extras || {});
        }
        if (!currentAttempt(name, token) || dirtyDocument(name)) return false;
        lastSource = source;
        lastStatus = source;
        rerender(name);
        return true;
    }
    async function revalidate(name, token, metadata) {
        if (!currentAttempt(name, token)) return;
        const serverStart = clock();
        let result;
        try {
            result = await callMethod(VALIDATE, {
                order_name: name,
                modified: metadata.server_modified,
                cache_revision: metadata.cache_revision,
                permission_fingerprint: metadata.permission_fingerprint,
                projection_version: namespace.dcoCache?.config?.projectionVersion,
                snapshot_schema_version: SNAPSHOT_SCHEMA,
            });
        } catch (error) {
            metrics.server_validation_ms += clock() - serverStart;
            if (!currentAttempt(name, token)) return;
            if (sessionFailure(error) || guestUser(scope().user)) {
                metrics.permission_rejections += 1;
                lastReason = "session_or_permission";
                conceal(name);
                return;
            }
            lastSource = "offline_snapshot";
            lastStatus = "offline_snapshot";
            lastReason = online() ? "validation_failed" : "offline";
            renderIndicator(window.cur_frm, "offline");
            return;
        }
        metrics.server_validation_ms += clock() - serverStart;
        if (!currentAttempt(name, token)) {
            metrics.stale_response_rejections += 1;
            if (token.id === sequence && orderName() === name && token.retries < 1) {
                token.retries += 1;
                const runtime = namespace.dcoCache?.runtimeContext?.(name) || {};
                token.generation = runtime.generation;
                token.runtimeEpoch = runtime.epoch;
                if (currentAttempt(name, token)) return revalidate(name, token, metadata);
            }
            return;
        }
        const status = String(result?.status || "invalid_response");
        lastStatus = status;
        if (status === "cache_hit" && result.reuse_allowed === true) {
            metrics.cache_hits += 1;
            lastSource = "local_then_revalidated";
            const info = current()?.model?.docinfo?.[DOCTYPE]?.[name];
            if (info && result.permissions) info.permissions = result.permissions;
            const stored = documentLocals()?.[DOCTYPE]?.[name];
            if (stored) stored.__almdina_snapshot_verified = 1;
            const frm = window.cur_frm;
            if (frm && String(frm.doc?.name || "") === name && result.permissions?.write && typeof frm.enable_save === "function") {
                frm.enable_save();
            }
            renderIndicator(frm, "fresh");
            return;
        }
        if (status === "version_mismatch") {
            metrics.version_mismatches += 1;
            renderIndicator(window.cur_frm, "updating");
            const updateStart = clock();
            const batch = await callMethod(BATCH, { order_names: [name] }).catch(() => null);
            if (!batch || !currentAttempt(name, token) || dirtyDocument(name)) return;
            const payload = (batch.orders || []).find((row) => row && row.name === name);
            if (!payload) return;
            metrics.transferred_bytes += JSON.stringify(payload).length;
            const applied = await applySnapshot(name, token, payload, {
                permissionFingerprint: batch.permission_fingerprints?.[name] || batch.permission_fingerprint,
                permissionFingerprints: batch.permission_fingerprints,
                projectionVersion: batch.projection_version,
            }, true, "local_then_updated");
            if (applied) {
                metrics.update_complete_ms += clock() - updateStart;
                renderIndicator(window.cur_frm, "fresh");
            }
            return;
        }
        if (status === "permission_changed") {
            metrics.permission_rejections += 1;
            stripDisplayedCosts(name);
            renderIndicator(window.cur_frm, "access");
            const batch = await callMethod(BATCH, { order_names: [name] }).catch((error) => {
                if (sessionFailure(error)) conceal(name);
                return null;
            });
            if (!batch || !currentAttempt(name, token) || dirtyDocument(name)) return;
            if ((batch.unavailable || []).includes(name) || batch.scope_denied === true) {
                conceal(name);
                return;
            }
            const payload = (batch.orders || []).find((row) => row && row.name === name);
            if (!payload) return;
            await applySnapshot(name, token, payload, {
                permissionFingerprint: batch.permission_fingerprints?.[name] || result.permission_fingerprint,
                permissionFingerprints: batch.permission_fingerprints,
                projectionVersion: batch.projection_version,
            }, true, "local_then_updated");
            renderIndicator(window.cur_frm, "fresh");
            return;
        }
        if (status === "unavailable" || status === "scope_denied") {
            metrics.permission_rejections += 1;
            lastReason = status;
            conceal(name);
            return;
        }
        metrics.projection_mismatches += status === "projection_mismatch" ? 1 : 0;
        metrics.fallback_count += 1;
        lastReason = result?.reason || status;
    }
    async function openFromLocal(name, token) {
        const cache = namespace.dcoCache;
        if (!cache || typeof cache.readOfficial !== "function") {
            lastReason = "official_cache_unavailable";
            return "miss";
        }
        const readStart = clock();
        let local;
        try { local = await cache.readOfficial(name); }
        catch (_error) {
            metrics.fallback_count += 1;
            lastReason = "indexeddb_failure";
            return "miss";
        }
        metrics.indexeddb_read_ms += clock() - readStart;
        if (!currentAttempt(name, token)) {
            metrics.stale_response_rejections += 1;
            return "stale";
        }
        const snapshot = usableSnapshot(local);
        if (!snapshot) {
            metrics.cache_misses += 1;
            metrics.fallback_count += 1;
            lastReason = local && local.tombstone ? "tombstone" : "no_local_snapshot";
            return "miss";
        }
        if (!hydrate(snapshot, false)) return "miss";
        metrics.local_visible_ms += clock() - token.started;
        metrics.reused_payload_bytes += JSON.stringify(snapshot).length;
        lastSource = online() ? "local_snapshot" : "offline_snapshot";
        lastStatus = lastSource;
        renderIndicator(window.cur_frm, online() ? "checking" : "offline");
        if (window.performance?.mark) window.performance.mark("dco-local-snapshot-visible");
        revalidate(name, token, local.metadata).catch(() => {});
        return "hit";
    }
    async function persistServerSnapshot(name, token) {
        if (!currentAttempt(name, token)) return;
        const batch = await callMethod(BATCH, { order_names: [name] });
        if (!currentAttempt(name, token)) return;
        const payload = (batch?.orders || []).find((row) => row && row.name === name);
        if (!payload || typeof namespace.dcoCache?.commitSnapshot !== "function") return;
        await namespace.dcoCache.commitSnapshot(payload, {
            permissionFingerprint: batch.permission_fingerprints?.[name] || batch.permission_fingerprint,
            permissionFingerprints: batch.permission_fingerprints,
            projectionVersion: batch.projection_version,
        });
        if (usableSnapshot({ metadata: { payload_present: true, projection_version: namespace.dcoCache.config.projectionVersion }, payload, tombstone: null })) {
            activeSnapshots.set(name, payload);
            lastCompleteness = completenessOf(payload);
        }
    }
    function onRefresh(frm) {
        if (!enabled || !frm || frm.doctype !== DOCTYPE || !frm.doc) return;
        if (!frm.doc.__almdina_official_snapshot) return;
        if (!frm.doc.__almdina_snapshot_verified && typeof frm.disable_save === "function") frm.disable_save();
        if (indicatorState) renderIndicator(frm, indicatorState);
    }
    function installHooks() {
        const api = current();
        if (!api) return;
        installFormFactory(api);
        if (api.ui?.form?.on && !api.ui.form.__almdinaDcoLocalForm) {
            api.ui.form.__almdinaDcoLocalForm = true;
            api.ui.form.on(DOCTYPE, {
                refresh: onRefresh,
                onload_post_render() {
                    if (window.performance?.mark) window.performance.mark("dco-form-ready");
                },
            });
        }
        if (api.router?.on && !api.router.__almdinaDcoFormOpenAdapter) {
            api.router.__almdinaDcoFormOpenAdapter = true;
            api.router.on("change", () => {
                installFormFactory(current());
                const name = orderName();
                if (name && name === viewedName) return;
                epoch += 1;
                sequence += 1;
                viewedName = "";
                activeSnapshots.clear();
                renderIndicator(null);
            });
        }
        if (!window.__almdinaDcoLocalOnline) {
            window.__almdinaDcoLocalOnline = true;
            window.addEventListener?.("online", () => {
                const name = orderName();
                const snapshot = name && activeSnapshots.get(name);
                if (!enabled || !name || !snapshot) return;
                const token = beginToken(name);
                const metadata = {
                    server_modified: snapshot.modified || snapshot.document?.modified,
                    cache_revision: snapshot.cache_revision || snapshot.document?.cache_revision,
                    permission_fingerprint: null,
                };
                namespace.dcoCache?.readOfficial?.(name).then((local) => {
                    if (local?.metadata) revalidate(name, token, local.metadata);
                }).catch(() => revalidate(name, token, metadata));
            });
        }
    }
    function warmDoctype() {
        const api = current();
        if (api?.model?.with_doctype) {
            try { api.model.with_doctype(DOCTYPE); } catch (_error) { /* meta warmup must not block opening */ }
        }
    }
    function status() {
        return Promise.resolve({
            enabled,
            last_status: lastStatus,
            last_reason: lastReason,
            last_source: lastSource,
            completeness: lastCompleteness,
            metrics: { ...metrics },
        });
    }
    function configure(options = {}) {
        installHooks();
        if (options.enabled === true) {
            enabled = true;
            epoch += 1;
            try { window.localStorage?.setItem(flagKey(), "1"); } catch (_error) { /* optional flag */ }
            const cache = namespace.dcoCache;
            if (cache && typeof cache.configure === "function") Promise.resolve(cache.configure({ enabled: true })).catch(() => {});
            warmDoctype();
            return status();
        }
        if (options.enabled === false) {
            enabled = false;
            epoch += 1;
            try { window.localStorage?.removeItem(flagKey()); } catch (_error) { /* optional flag */ }
            lastReason = "disabled";
            lastSource = null;
            renderIndicator(window.cur_frm, null);
        }
        return status();
    }
    function diagnostics() { return status(); }

    enabled = enabledFromStorage();
    installHooks();
    if (enabled) warmDoctype();
    if (!namespace.dcoCache || typeof namespace.dcoCache.registerFormOpen !== "function") return;
    namespace.dcoCache.registerFormOpen({ configure, status, diagnostics, readResource });
})();
