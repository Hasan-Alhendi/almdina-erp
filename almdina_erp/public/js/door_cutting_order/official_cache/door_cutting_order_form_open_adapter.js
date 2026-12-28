(() => {
    "use strict";

    const namespace = window.almdina = window.almdina || {};
    if (namespace.dcoCache && namespace.dcoCache.formOpen) return;

    const DOCTYPE = "Door Cutting Order";
    const FORM_BOOTSTRAP_ASSET = "/assets/almdina_erp/js/door_cutting_order/core/door_cutting_order_form_asset_bootstrap.js";
    // These doctype scripts normally run while Frappe constructs the form,
    // before the bundle. Measurement lifecycle throws without document context,
    // so Desk warmup has to execute them before the form bundle.
    const FORM_PREREQUISITE_ASSETS = Object.freeze([
        "/assets/almdina_erp/js/door_cutting_order/core/door_cutting_order_document_context.js",
        "/assets/almdina_erp/js/door_cutting_order/core/door_cutting_order_form_presentation_owner.js",
        FORM_BOOTSTRAP_ASSET,
    ]);
    const FLAG = "almdina.dco-cache.form-open.enabled";
    const DISABLED_FLAG = "almdina.dco-cache.form-open.disabled";
    const RUNTIME_CACHE = "almdina-dco-runtime-v4";
    const META_DOCTYPES = Object.freeze([
        DOCTYPE,
        "Door Cutting Order Detail",
        "List View Settings",
    ]);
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
    let metadataReady = false;
    let renderGeneration = 0;
    let warmupFlight = null;
    let formLoaderFlight = null;
    let formResourcesFlight = null;
    let openSerial = 0;
    const openState = {
        requested_name: "",
        stage: "idle",
        failure_reason: "",
        failure_detail: "",
        local_snapshot: false,
        projection_compatible: false,
        schema_compatible: false,
        indexeddb_read_ms: 0,
        resource_prepare_ms: 0,
        render_ms: 0,
        server_validation_ms: 0,
        server_validation: "idle",
        blocking_network: false,
        payload_bytes: 0,
    };
    const activeSnapshots = new Map();
    const resourceSync = new Map();
    const readFlights = new Map();
    let connectionRetryInstalled = false;
    const clock = () => window.performance?.now?.() || Date.now();

    function current() { return window.frappe || (typeof frappe !== "undefined" ? frappe : null); }
    function isolateDcoFormEvents(api) {
        const ScriptManager = api?.ui?.form?.ScriptManager
            || (typeof frappe !== "undefined" ? frappe.ui?.form?.ScriptManager : null);
        if (!ScriptManager || !ScriptManager.prototype || ScriptManager.prototype.__almdinaDcoLocalEvents) return;
        const originalTrigger = ScriptManager.prototype.trigger;
        if (typeof originalTrigger !== "function") return;
        ScriptManager.prototype.trigger = function triggerDcoLocalEvents(event_name, doctype, name) {
            if (!this.frm || this.frm.doctype !== DOCTYPE) {
                return originalTrigger.apply(this, arguments);
            }
            // Frappe waits for outstanding AJAX when a handler returns no Promise.
            // That stalls DCO local paint behind unrelated list/timeline requests.
            // Keep the wait for other DocTypes; DCO handlers that need their own
            // request still return that Promise explicitly.
            const runtime = current() || {};
            doctype = doctype || this.frm.doctype;
            name = name || this.frm.docname;
            const handlers = this.get_handlers(event_name, doctype);
            this.frm.selected_doc = typeof runtime.get_doc === "function"
                ? runtime.get_doc(doctype, name)
                : this.frm.selected_doc;
            const runner = (_function, is_old_style) => {
                const result = is_old_style
                    ? this.frm.cscript[_function](this.frm.doc, doctype, name)
                    : _function(this.frm, doctype, name);
                return result && typeof result.then === "function" ? result : Promise.resolve();
            };
            const tasks = [];
            (handlers.new_style || []).forEach((_function) => {
                if (event_name === "setup") runner(_function, false);
                else tasks.push(() => runner(_function, false));
            });
            (handlers.old_style || []).forEach((_function) => {
                if (event_name === "setup") runner(_function, true);
                else tasks.push(() => runner(_function, true));
            });
            return typeof runtime.run_serially === "function"
                ? runtime.run_serially(tasks)
                : Promise.resolve();
        };
        ScriptManager.prototype.__almdinaDcoLocalEvents = true;
    }
    function isLocalPresentationPending(frm) {
        const name = String(frm?.doc?.name || frm?.docname || "");
        if (!enabled || !name || name.indexOf("new-") === 0) return false;
        if (openState.requested_name !== name || !openState.local_snapshot) return false;
        return openState.stage !== "local_form_visible"
            && openState.stage !== "server_validation_started"
            && openState.stage !== "server_validation_completed";
    }
    function deferUntilLocalFormVisible(frm, callback) {
        if (typeof callback !== "function") return;
        if (!isLocalPresentationPending(frm)) {
            callback(frm);
            return;
        }
        const name = String(frm?.doc?.name || frm?.docname || "");
        const onVisible = (event) => {
            const shown = event?.detail?.name;
            if (shown && name && shown !== name) return;
            window.removeEventListener("almdina:dco-local-form-visible", onVisible);
            const currentForm = window.cur_frm;
            if (!currentForm || String(currentForm.doc?.name || currentForm.docname || "") !== name) return;
            callback(currentForm);
        };
        window.addEventListener("almdina:dco-local-form-visible", onVisible);
    }
    function announceLocalFormVisible(frm, name) {
        if (typeof window.dispatchEvent !== "function") return;
        window.dispatchEvent(new CustomEvent("almdina:dco-local-form-visible", {
            detail: { frm, name },
        }));
    }
    function phrase(kind) {
        try {
            if (kind === "checking") return __("You are viewing a local copy of this order. Checking for the latest version.");
            if (kind === "fresh") return __("Data is current");
            if (kind === "offline") return __("You are viewing a local copy of this order.");
            if (kind === "updating") return __("A newer copy is available — updating");
            if (kind === "access") return __("Updating access to this order");
            if (kind === "missing") return __("This view is not available in the local copy");
            if (kind === "failed_title") return __("Unable to open this order");
            if (kind === "form_resources_unavailable") return __("The saved copy of this order is on this device, but the form is not ready to show it. Reconnect and try again.");
            if (kind === "no_local_snapshot") return __("No saved copy of this order is available on this device.");
            if (kind === "form_render_failed" || kind === "form_identity_mismatch") return __("The saved copy of this order could not be shown. Try again.");
            if (kind === "retry") return __("Try again");
        } catch (_error) { /* Translator is optional until Desk finishes booting. */ }
        if (kind === "checking") return "You are viewing a local copy of this order. Checking for the latest version.";
        if (kind === "fresh") return "Data is current";
        if (kind === "offline") return "You are viewing a local copy of this order.";
        if (kind === "updating") return "A newer copy is available — updating";
        if (kind === "access") return "Updating access to this order";
        if (kind === "missing") return "This view is not available in the local copy";
        if (kind === "failed_title") return "Unable to open this order";
        if (kind === "form_resources_unavailable") return "The saved copy of this order is on this device, but the form is not ready to show it. Reconnect and try again.";
        if (kind === "no_local_snapshot") return "No saved copy of this order is available on this device.";
        if (kind === "form_render_failed" || kind === "form_identity_mismatch") return "The saved copy of this order could not be shown. Try again.";
        if (kind === "retry") return "Try again";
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
        try {
            return window.localStorage?.getItem(flagKey()) === "1"
                && window.localStorage?.getItem(`${DISABLED_FLAG}:${scope().scopeKey}`) !== "1";
        } catch (_error) { return false; }
    }
    function explicitlyDisabled() {
        try { return window.localStorage?.getItem(`${DISABLED_FLAG}:${scope().scopeKey}`) === "1"; }
        catch (_error) { return false; }
    }
    function clone(value) {
        if (value == null) return value;
        try { return JSON.parse(JSON.stringify(value)); }
        catch (_error) { return value; }
    }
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
    function dirtyDocumentReason(name) {
        const frm = window.cur_frm;
        if (!frm || frm.doctype !== DOCTYPE || String(frm.doc?.name || "") !== name) return "";
        if (frm.__almdina_recovery_restore_in_progress) return "recovery_restore_in_progress";
        if (frm.doc?.__unsaved) return "unsaved_document";
        if (typeof frm.is_dirty === "function" && frm.is_dirty()) return "frappe_dirty";
        // This is a lifecycle marker set when a cached Form instance leaves the
        // route. It is not proof that the current document contains edits. Once
        // Frappe reports a clean form, the official snapshot may safely reopen.
        return "";
    }
    function dirtyDocument(name) {
        const reason = dirtyDocumentReason(name);
        if (reason) {
            lastReason = reason;
            return true;
        }
        return false;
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
        if (!local || !local.metadata || !local.payload) return null;
        const metadata = local.metadata;
        const projectionVersion = Number(namespace.dcoCache?.config?.projectionVersion || 0);
        // Refresh markers share the invalidation store with hard tombstones so
        // generation fencing can reject late responses. They must not hide a
        // complete last-known payload while an ordinary refresh is pending.
        const hardTombstone = Boolean(
            local.tombstone
            && (
                local.tombstone.kind === "tombstone"
                || local.tombstone.reason === "unavailable"
                || local.tombstone.reason === "permission_changed"
                || local.tombstone.reason === "scope_denied"
                || !metadata.pending_refresh
            )
        );
        if (hardTombstone || !metadata.payload_present || metadata.permission_invalidated) return null;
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
            // is_fresh() is only five seconds. check_reload() after 120 seconds
            // removes the local document and calls getdoc. A snapshot must not
            // look like that server sync, or an offline form is wiped.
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
        const host = frm?.layout?.wrapper || frm?.page?.wrapper || frm?.wrapper || frm?.parent;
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
            ".almdina-dco-open-failed .layout-main,.almdina-dco-open-failed .form-layout,.almdina-dco-open-failed .form-dashboard,.almdina-dco-open-failed .form-footer{display:none !important;}",
            ".almdina-dco-open-preparing .page-head,.almdina-dco-open-preparing .form-tabs-list,.almdina-dco-open-preparing .form-tabs,.almdina-dco-open-preparing .layout-main,.almdina-dco-open-preparing .form-layout{visibility:hidden !important;}",
            ".almdina-dco-open-failure{margin:12px 16px;padding:12px 14px;border-radius:8px;background:var(--red-50,#fff1f0);color:var(--text-color,#1f2933);}",
            ".almdina-dco-open-failure button{margin-top:8px;}",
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
    function captureFormView() {
        const frm = window.cur_frm;
        const tab = frm && typeof frm.get_active_tab === "function" ? frm.get_active_tab() : null;
        return {
            tabField: tab && tab.df ? tab.df.fieldname : "",
            hash: window.location && window.location.hash ? window.location.hash : "",
            scrollX: window.scrollX || window.pageXOffset || 0,
            scrollY: window.scrollY || window.pageYOffset || 0,
        };
    }
    function restoreFormView(state) {
        if (!state) return;
        const frm = window.cur_frm;
        try {
            if (state.tabField && frm && frm.layout && Array.isArray(frm.layout.tabs)) {
                const tab = frm.layout.tabs.find((item) => item && item.df && item.df.fieldname === state.tabField);
                if (tab && typeof tab.set_active === "function") tab.set_active();
            }
        } catch (_error) { /* tab restore must not block the updated document */ }
        if (typeof window.scrollTo === "function") window.scrollTo(state.scrollX || 0, state.scrollY || 0);
    }
    function recoverLocalPresentation(frm) {
        const owner = window.AlmdinaDcoFormPresentationOwner;
        const layout = window.AlmdinaOrderTabLayoutUX;
        if (layout && typeof layout.apply === "function") {
            try { layout.apply(frm); } catch (_error) { /* layout recover must not block field paint */ }
        }
        if (!frm || !owner || typeof owner.recover !== "function") return true;
        try { return owner.recover(frm, { activate: true }) !== false; }
        catch (_error) { return false; }
    }
    function localOrderLayoutReady(frm) {
        const layout = window.AlmdinaOrderTabLayoutUX;
        if (!layout || typeof layout.isReady !== "function") return true;
        try { return layout.isReady(frm) === true; }
        catch (_error) { return false; }
    }
    function localPresentationReady(frm) {
        const owner = window.AlmdinaDcoFormPresentationOwner;
        recoverLocalPresentation(frm);
        if (owner && typeof owner.recover === "function" && typeof owner.isReady === "function") {
            // Header/sidebar/tab adapters may settle after the document is
            // visible. They must not keep the whole form hidden offline.
            try { owner.isReady(frm); } catch (_) { /* best effort */ }
        }
        return localOrderLayoutReady(frm);
    }
    function rerender(name) {
        const frm = window.cur_frm;
        if (!frm || frm.doctype !== DOCTYPE || String(frm.doc?.name || "") !== name) return;
        if (dirtyDocument(name)) return;
        const view = captureFormView();
        // frm.refresh() rebuilds Frappe chrome. Keep the local form visible and
        // restore the DCO presentation immediately instead of hiding the form.
        setPreparing(frm, false);
        if (typeof frm.refresh === "function") frm.refresh();
        const shown = displayedForm() || frm;
        localPresentationReady(shown);
        restoreFormView(view);
        setPreparing(shown, false);
        if (!localPresentationReady(shown)) {
            const started = clock();
            const tick = () => {
                const currentForm = displayedForm();
                if (!currentForm || String(currentForm.doc?.name || "") !== name) return;
                if (localPresentationReady(currentForm) || clock() - started > 15000) {
                    setPreparing(currentForm, false);
                    return;
                }
                later(tick, 16);
            };
            later(tick, 16);
        }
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
        const completeness = activeSnapshots.get(name)?.completeness || {};
        if (completeness[key] === false || completeness[key] === "not_permitted") {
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
        }).catch((error) => {
            if (error && (error.almdina_stale || error.almdina_local_missing)) throw error;
            metrics.missing_local_resource += 1;
            throw Object.assign(new Error("local_resource_missing"), { almdina_local_missing: key });
        });
    }
    function refreshResourceInBackground(name, key, load, store) {
        const syncKey = `${name}::${key}`;
        if (resourceSync.get(syncKey) === "fresh" || readFlights.has(syncKey)) return;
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
    async function waitUntilEnabled() {
        if (enabled) return true;
        for (let attempt = 0; attempt < 80; attempt += 1) {
            if (enabled) return true;
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
        return enabled;
    }
    function setStage(stage) {
        openState.stage = stage;
    }
    function formBundleReady() {
        return Boolean(window.AlmdinaDcoFormBundle && window.AlmdinaDcoFormBundle.ready === true);
    }
    function displayedForm() {
        const api = current();
        const layoutName = api?.router?.doctype_layout || DOCTYPE;
        const views = api?.views?.formview;
        const page = views && (views[layoutName] || views[DOCTYPE]);
        const frm = page && page.frm;
        if (frm && frm.doctype === DOCTYPE) return frm;
        const currentForm = window.cur_frm;
        if (currentForm && currentForm.doctype === DOCTYPE) return currentForm;
        return null;
    }
    function presentationSettled(name) {
        const frm = displayedForm();
        if (!frm) return false;
        return String(frm.docname || "") === name && String(frm.doc?.name || "") === name;
    }
    function presentationHost(frm) {
        const wrapper = frm?.page?.wrapper;
        if (wrapper) {
            if (wrapper.nodeType) return wrapper;
            if (wrapper[0] && wrapper[0].nodeType) return wrapper[0];
        }
        return hostNode(frm);
    }
    function setPreparing(frm, preparing) {
        ensureStyle();
        const active = Boolean(preparing);
        const host = presentationHost(frm);
        if (host && host.classList) host.classList.toggle("almdina-dco-open-preparing", active);
        const body = window.document && window.document.body;
        if (body && body.classList) body.classList.remove("almdina-dco-open-preparing");
    }
    function formPainted(name, generation) {
        const frm = displayedForm();
        if (!presentationSettled(name) || !frm) return false;
        // Local-first display waits for the requested document fields, not for
        // later header/toolbar chrome or secondary permission requests.
        return frm.__almdina_dco_fields_generation === generation && gridsSwitchable(frm);
    }
    function identityMismatched(name) {
        const frm = displayedForm();
        if (!frm) return false;
        const shown = String(frm.docname || frm.doc?.name || "");
        return Boolean(shown && shown !== name);
    }
    function gridsSwitchable(frm) {
        if (!frm || !frm.setup_done) return false;
        const grids = Array.isArray(frm.grids) ? frm.grids : [];
        return grids.every((table) => Boolean(table && table.grid && table.grid.grid_pagination));
    }
    function prepareGridsForDocumentSwitch(frm) {
        if (!frm || !frm.setup_done || !Array.isArray(frm.grids)) return;
        frm.grids.forEach((table) => {
            const grid = table && table.grid;
            if (!grid || grid.grid_pagination || grid.wrapper || typeof grid.make !== "function") return;
            const previous = grid.data;
            grid.data = [];
            try {
                grid.make();
            } catch (_error) {
                openState.failure_detail = "grid_pagination_missing";
            } finally {
                if (previous !== undefined) grid.data = previous;
            }
        });
    }
    function usesAsyncFormLifecycle(frm) {
        return Boolean(frm && frm.script_manager);
    }
    function later(fn, ms) {
        const timer = (typeof window.setTimeout === "function" && window.setTimeout)
            || (typeof setTimeout === "function" ? setTimeout : null);
        if (!timer) {
            fn();
            return 0;
        }
        return timer(fn, ms);
    }
    function wait(ms) {
        return new Promise((resolve) => later(resolve, ms));
    }
    function whenPresented(name, token, generation) {
        const immediate = displayedForm();
        if (presentationSettled(name) && !usesAsyncFormLifecycle(immediate) && localPresentationReady(immediate)) {
            setPreparing(immediate, false);
            return Promise.resolve(true);
        }
        const started = clock();
        const HUNG_RENDER_MS = 15000;
        return new Promise((resolve) => {
            const tick = () => {
                if (!currentAttempt(name, token)) {
                    resolve(false);
                    return;
                }
                if (formPainted(name, generation)) {
                    const frm = displayedForm();
                    localPresentationReady(frm);
                    setPreparing(frm, false);
                    resolve(true);
                    return;
                }
                if (identityMismatched(name)) {
                    openState.failure_detail = "form_identity_mismatch";
                    resolve(false);
                    return;
                }
                if (clock() - started > HUNG_RENDER_MS) {
                    resolve(false);
                    return;
                }
                later(tick, 16);
            };
            tick();
        });
    }
    function watchLatePresentation(name, token, generation, serial) {
        const tick = () => {
            if (!currentAttempt(name, token) || serial !== openSerial) return;
            if (!formPainted(name, generation)) {
                later(tick, 50);
                return;
            }
            const frm = displayedForm();
            if (!localPresentationReady(frm)) {
                later(tick, 50);
                return;
            }
            setPreparing(frm, false);
            clearOpenFailure(frm);
            openState.failure_reason = "";
            openState.failure_detail = "";
            lastReason = null;
            lastSource = "local_snapshot";
            lastStatus = lastSource;
            setStage("form_render_completed");
            setStage("local_form_visible");
            announceLocalFormVisible(frm, name);
            renderIndicator(frm, "checking");
            if (openState.server_validation === "idle") {
                setStage("server_validation_started");
                openState.server_validation = "started";
                const validationStarted = clock();
                revalidate(name, token, token.metadata || {}).catch(() => {}).finally(() => {
                    if (token.id !== sequence || orderName() !== name) return;
                    openState.server_validation_ms += clock() - validationStarted;
                    if (openState.server_validation === "started") openState.server_validation = "completed";
                    if (openState.stage === "server_validation_started") setStage("server_validation_completed");
                });
            }
        };
        later(tick, 50);
    }
    function clearOpenFailure(frm) {
        const host = hostNode(frm);
        if (!host || !host.classList) return;
        host.classList.remove("almdina-dco-open-failed");
        host.querySelectorAll(".almdina-dco-open-failure").forEach((node) => node.remove());
    }
    function presentFailure(name, reason) {
        lastReason = reason;
        lastSource = null;
        lastStatus = "open_failed";
        openState.failure_reason = reason;
        openState.blocking_network = false;
        if (reason === "form_resources_unavailable") setStage("form_resources_failed");
        else if (reason === "no_local_snapshot") setStage("local_snapshot_missing");
        else setStage("form_render_failed");
        const frm = displayedForm();
        setPreparing(frm, false);
        const api = current();
        if (api?.container?.change_to) {
            try { api.container.change_to(api.router?.doctype_layout || DOCTYPE); } catch (_error) { /* stay on the current page if Desk has no form container yet */ }
        }
        try {
            if (frm && typeof frm.disable_save === "function") frm.disable_save();
            if (frm?.page?.set_title) frm.page.set_title(phrase("failed_title"));
            const host = hostNode(frm) || frm?.parent;
            if (!host || !window.document?.createElement || !host.classList || !host.insertBefore) {
                const api = current();
                if (api?.msgprint) api.msgprint({ title: phrase("failed_title"), indicator: "red", message: phrase(reason) });
                return;
            }
            host.classList.add("almdina-dco-open-failed");
            let panel = host.querySelector(":scope > .almdina-dco-open-failure");
            if (!panel) {
                panel = window.document.createElement("div");
                panel.className = "almdina-dco-open-failure";
                panel.setAttribute("role", "alert");
                host.insertBefore(panel, host.firstChild);
            }
            panel.textContent = "";
            const message = window.document.createElement("div");
            message.textContent = phrase(reason);
            const retry = window.document.createElement("button");
            retry.type = "button";
            retry.className = "btn btn-sm btn-secondary";
            retry.textContent = phrase("retry");
            retry.addEventListener("click", () => {
                const api = current();
                const active = api?.get_route?.() || [];
                const factory = api?.view_factory?.Form;
                if (active[1] === DOCTYPE && factory && typeof factory.show_doc === "function") {
                    Promise.resolve(factory.show_doc(active)).catch(() => {});
                }
            });
            panel.appendChild(message);
            panel.appendChild(retry);
        } catch (_error) { /* The failure reason remains available in diagnostics. */ }
    }
    function metaEnvelope(payload) {
        if (!payload || typeof payload !== "object") return null;
        if (Array.isArray(payload.docs)) return payload;
        if (payload.message && Array.isArray(payload.message.docs)) return payload.message;
        return null;
    }
    function applyDoctypeMeta(envelope, doctype) {
        const api = current();
        if (!envelope || !api?.model) return false;
        if (typeof api.model.sync === "function") api.model.sync(envelope);
        const meta = Array.isArray(envelope.docs) ? envelope.docs[0] : null;
        if (meta && typeof api.model.init_doctype === "function") api.model.init_doctype(meta);
        if (envelope.user_settings && api.model.user_settings) {
            try {
                api.model.user_settings[doctype] = JSON.parse(envelope.user_settings);
            } catch (_error) { /* cached user settings are optional for first paint */ }
        }
        return Boolean(documentLocals()?.DocType?.[doctype] || api.get_meta?.(doctype));
    }
    async function hydrateDoctypeFromLocalCache() {
        const localsRoot = documentLocals();
        if (localsRoot?.DocType?.[DOCTYPE]) {
            metadataReady = true;
            return true;
        }
        if (!window.caches || typeof window.caches.open !== "function") return false;
        const routeApi = window.AlmdinaDcoOfflineRoute;
        const currentScope = scope();
        if (!routeApi || typeof routeApi.doctypeMetaKey !== "function" || !currentScope.site || guestUser(currentScope.user)) {
            return false;
        }
        try {
            const cache = await window.caches.open(RUNTIME_CACHE);
            for (const doctype of META_DOCTYPES) {
                if (documentLocals()?.DocType?.[doctype]) continue;
                const cached = await cache.match(routeApi.doctypeMetaKey(currentScope.site, currentScope.user, doctype));
                if (!cached) continue;
                applyDoctypeMeta(metaEnvelope(await cached.json()), doctype);
            }
        } catch (_error) {
            return Boolean(documentLocals()?.DocType?.[DOCTYPE]);
        }
        const ready = Boolean(documentLocals()?.DocType?.[DOCTYPE]);
        if (ready) metadataReady = true;
        return ready;
    }
    function warmDoctypePromise() {
        const model = current()?.model;
        if (documentLocals()?.DocType?.[DOCTYPE]) {
            metadataReady = true;
            return Promise.resolve();
        }
        return hydrateDoctypeFromLocalCache().then((ready) => {
            if (ready || !model || typeof model.with_doctype !== "function") return ready;
            return new Promise((resolve, reject) => {
                let settled = false;
                const finish = (error) => {
                    if (settled) return;
                    settled = true;
                    if (error) reject(error);
                    else resolve();
                };
                let returned;
                try {
                    returned = model.with_doctype(DOCTYPE, () => finish());
                } catch (error) {
                    finish(error);
                    return;
                }
                if (returned && typeof returned.then === "function") {
                    Promise.resolve(returned).then(() => finish(), (error) => finish(error));
                    return;
                }
                Promise.resolve().then(() => finish());
            });
        });
    }
    function loadFormAsset(asset) {
        const current = window.frappe;
        const path = String(asset || "").split("?")[0];
        if (!path) return Promise.reject(new Error("Frappe asset loader is unavailable"));
        // load_asset does not freeze Desk. frappe.require does, once per call,
        // which blocked the locally painted order list while form files loaded.
        if (current && current.assets && typeof current.assets.load_asset === "function") {
            const url = new URL(path, window.location.origin);
            const version = (current.boot && (current.boot.developer_mode || window.dev_server))
                ? String(Date.now())
                : String(window._version_number || "");
            if (version && !url.searchParams.get("v") && !path.includes(".bundle.")) {
                url.searchParams.set("v", version);
            }
            return current.assets.load_asset(path, url.toString());
        }
        if (current && typeof current.require === "function") return current.require(path);
        return Promise.reject(new Error("Frappe asset loader is unavailable"));
    }
    async function ensureFormLoader() {
        if (window.AlmdinaDocumentContext && window.AlmdinaDcoFormAssetBootstrap) {
            return window.AlmdinaDcoFormAssetBootstrap;
        }
        if (formLoaderFlight) {
            await formLoaderFlight;
            return window.AlmdinaDcoFormAssetBootstrap || null;
        }
        const current = window.frappe;
        if (!current || (typeof current.require !== "function"
            && !(current.assets && typeof current.assets.load_asset === "function"))) {
            return null;
        }
        formLoaderFlight = (async () => {
            for (const asset of FORM_PREREQUISITE_ASSETS) {
                await loadFormAsset(asset);
            }
            return window.AlmdinaDcoFormAssetBootstrap || null;
        })().catch((error) => {
            formLoaderFlight = null;
            throw error;
        });
        await formLoaderFlight;
        return window.AlmdinaDcoFormAssetBootstrap || null;
    }
    function formResourcesReady() {
        return Boolean(formBundleReady() && window.AlmdinaDcoFormAssetBootstrap);
    }
    async function ensureFormResources() {
        if (formResourcesReady()) return true;
        if (!formResourcesFlight) {
            formResourcesFlight = (async () => {
                const started = clock();
                await warmDoctypePromise();
                metadataReady = true;
                const bootstrap = await ensureFormLoader();
                if (!bootstrap || typeof bootstrap.load !== "function") {
                    throw Object.assign(
                        new Error("Door Cutting Order form loader is not initialized"),
                        { code: "form_bundle" }
                    );
                }
                await bootstrap.load({ announce: false });
                if (!formBundleReady()) {
                    throw Object.assign(new Error("Door Cutting Order form bundle did not become ready"), { code: "form_bundle" });
                }
                openState.resource_prepare_ms += clock() - started;
                return true;
            })().catch((error) => {
                formResourcesFlight = null;
                formLoaderFlight = null;
                throw error;
            });
        }
        try {
            await formResourcesFlight;
        } catch (error) {
            formResourcesFlight = null;
            throw error;
        }
        if (formBundleReady()) return true;
        formResourcesFlight = null;
        return ensureFormResources();
    }
    function warmupResources() {
        if (warmupFlight) return warmupFlight;
        warmupFlight = (async () => {
            let delay = 500;
            for (let attempt = 0; attempt < 5 && enabled; attempt += 1) {
                try {
                    await ensureFormResources();
                    const registry = window.AlmdinaDcoWorkspaceAssetRegistry;
                    if (!registry || typeof registry.prepare !== "function" || typeof registry.isLoaded !== "function") {
                        throw Object.assign(
                            new Error("DCO workspace asset registry is not initialized"),
                            { code: "workspace_registry" }
                        );
                    }
                    // Plan and Cost display bundles only. Operational machining
                    // assets stay lazy and must not delay the order list.
                    const features = typeof registry.displayFeatures === "function"
                        ? registry.displayFeatures()
                        : ["plan", "cost"];
                    const prepared = await registry.prepare({ features });
                    const failed = prepared?.results?.filter(item => !item.ok) || [];
                    const uninitialized = features.filter(name => !registry.isLoaded(name));
                    if (failed.length || uninitialized.length) {
                        throw Object.assign(
                            new Error("DCO workspace assets did not initialize completely"),
                            { code: "workspace_assets", failed, uninitialized }
                        );
                    }
                    if (!openState.requested_name) setStage("form_resources_ready");
                    return true;
                } catch (error) {
                    if (!openState.requested_name) {
                        openState.failure_detail = error?.code === "workspace_registry"
                            ? "workspace_registry"
                            : error?.code === "workspace_assets"
                                ? "workspace_assets"
                                : "form_bundle";
                        openState.failure_reason = "form_resources_unavailable";
                        setStage("form_resources_failed");
                    }
                    if (error?.code === "workspace_registry") break;
                    if (error?.code === "form_bundle" && !window.AlmdinaDcoFormAssetBootstrap) break;
                    await wait(delay);
                    delay = Math.min(delay * 2, 8000);
                }
            }
            return false;
        })().finally(() => { warmupFlight = null; });
        return warmupFlight;
    }
    function scheduleResourceWarmup() {
        const run = () => { if (enabled) warmupResources(); };
        later(run, 0);
        const jq = window.jQuery;
        if (jq && !jq.__almdinaDcoFormWarmup) {
            jq.__almdinaDcoFormWarmup = true;
            jq(window.document).on("app_ready.almdinaDcoFormWarmup", run);
        }
        if (!connectionRetryInstalled && typeof window.addEventListener === "function") {
            connectionRetryInstalled = true;
            window.addEventListener("online", () => {
                if (enabled) warmupResources();
            });
        }
    }
    function layoutNameFor(route) {
        return current()?.router?.doctype_layout || (route || [])[1] || DOCTYPE;
    }
    function classifyRenderError(error) {
        const message = String(error?.message || error || "");
        if (message.includes("go_to_page")) return "grid_pagination_missing";
        return "form_render_failed";
    }
    function presentLocal(factory, route, name) {
        const layoutName = layoutNameFor(route);
        const page = current()?.views?.formview?.[layoutName];
        const frm = page && page.frm;
        const generation = renderGeneration + 1;
        renderGeneration = generation;
        if (frm) {
            prepareGridsForDocumentSwitch(frm);
            clearOpenFailure(frm);
            setPreparing(frm, true);
            frm.__almdina_dco_switch_generation = generation;
        }
        if (typeof factory.clear_attachment_preview_state === "function") {
            factory.clear_attachment_preview_state();
        }
        setStage("form_render_started");
        try {
            factory.render(layoutName, name);
        } catch (error) {
            openState.failure_detail = classifyRenderError(error);
            setPreparing(displayedForm() || frm, false);
            return { ok: false, generation, reason: "form_render_failed" };
        }
        const shown = displayedForm();
        if (shown) {
            setPreparing(shown, true);
            if (shown.__almdina_dco_switch_generation !== generation) {
                shown.__almdina_dco_switch_generation = generation;
            }
        }
        if (identityMismatched(name)) {
            openState.failure_detail = "form_identity_mismatch";
            setPreparing(shown, false);
            return { ok: false, generation, reason: "form_identity_mismatch" };
        }
        return { ok: true, generation };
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
            make(route) {
                const activeRoute = route || [];
                if (activeRoute[1] !== DOCTYPE || typeof super.make !== "function") {
                    return typeof super.make === "function" ? super.make(route) : undefined;
                }
                return Promise.resolve()
                    .then(() => (enabled || explicitlyDisabled() ? true : waitUntilEnabled()))
                    .then(() => hydrateDoctypeFromLocalCache())
                    .then(() => {
                        if (canLocalOpen((activeRoute || []).slice(2).join("/"))) setPreparing(displayedForm(), true);
                        return super.make(activeRoute);
                    });
            }
            revisitSavedOrder(activeRoute) {
                const name = (activeRoute || []).slice(2).join("/");
                if ((activeRoute || [])[1] !== DOCTYPE || !canLocalOpen(name) || dirtyDocument(name)) return;
                if (openState.requested_name === name && openState.stage === "open_requested") return;
                viewedName = name;
                const token = beginToken(name);
                revalidateOpenPage(name, token);
            }
            show_doc(route) {
                const activeRoute = route || [];
                const name = activeRoute.slice(2).join("/");
                const renamed = current()?.model?.new_names;
                if (activeRoute[1] === DOCTYPE && name && name.indexOf("new-") !== 0 && !enabled && !explicitlyDisabled()) {
                    return waitUntilEnabled().then((ready) => (
                        ready ? this.show_doc(activeRoute) : super.show_doc(activeRoute)
                    ));
                }
                if (activeRoute[1] !== DOCTYPE || !canLocalOpen(name) || (renamed && renamed[name])) {
                    return super.show_doc(activeRoute);
                }
                if (dirtyDocument(name)) {
                    metrics.dirty_document_bypasses += 1;
                    lastReason = dirtyDocumentReason(name) || "dirty_document";
                    const frm = displayedForm() || window.cur_frm;
                    if (frm && frm.doctype === DOCTYPE && String(frm.doc?.name || frm.docname || "") === name) {
                        lastSource = "local_dirty";
                        return Promise.resolve(true);
                    }
                    return super.show_doc(activeRoute);
                }
                viewedName = name;
                let token = beginToken(name);
                metrics.open_attempts += 1;
                openSerial += 1;
                const serial = openSerial;
                openState.requested_name = name;
                openState.failure_reason = "";
                openState.failure_detail = "";
                openState.local_snapshot = false;
                openState.projection_compatible = false;
                openState.schema_compatible = false;
                openState.indexeddb_read_ms = 0;
                openState.resource_prepare_ms = 0;
                openState.render_ms = 0;
                openState.server_validation_ms = 0;
                openState.server_validation = "idle";
                openState.blocking_network = false;
                openState.payload_bytes = 0;
                setStage("open_requested");
                setPreparing(displayedForm(), true);
                return openFromLocal(name, token).then(async (outcome) => {
                    if (serial !== openSerial || orderName() !== name) return null;
                    if (outcome === "stale" || !currentAttempt(name, token)) {
                        token = beginToken(name);
                        outcome = await openFromLocal(name, token);
                        if (serial !== openSerial || orderName() !== name) return null;
                        if (outcome === "stale" || !currentAttempt(name, token)) {
                            setPreparing(displayedForm(), false);
                            lastSource = "network";
                            openState.blocking_network = true;
                            return Promise.resolve(super.show_doc(activeRoute)).catch(() => {
                                presentFailure(name, "no_local_snapshot");
                                return null;
                            });
                        }
                    }
                    if (outcome === "resources") {
                        presentFailure(name, "form_resources_unavailable");
                        return null;
                    }
                    if (outcome !== "hit") {
                        lastSource = "network";
                        openState.blocking_network = true;
                        setPreparing(displayedForm(), false);
                        const loaded = super.show_doc(activeRoute);
                        persistServerSnapshot(name, token).catch(() => {});
                        return Promise.resolve(loaded).catch(() => {
                            presentFailure(name, "no_local_snapshot");
                            return null;
                        });
                    }
                    const renderStarted = clock();
                    const presented = presentLocal(this, activeRoute, name);
                    if (!currentAttempt(name, token) || serial !== openSerial) return null;
                    if (!presented.ok) {
                        presentFailure(name, presented.reason || "form_render_failed");
                        return null;
                    }
                    const visible = await whenPresented(name, token, presented.generation);
                    if (!currentAttempt(name, token) || serial !== openSerial) return null;
                    if (!visible) {
                        presentFailure(name, openState.failure_detail === "form_identity_mismatch"
                            ? "form_identity_mismatch"
                            : "form_render_failed");
                        watchLatePresentation(name, token, presented.generation, serial);
                        return null;
                    }
                    openState.render_ms += clock() - renderStarted;
                    metrics.local_visible_ms += clock() - token.started;
                    metrics.reused_payload_bytes += token.payloadBytes || 0;
                    lastSource = "local_snapshot";
                    lastStatus = lastSource;
                    lastReason = null;
                    setStage("form_render_completed");
                    setStage("local_form_visible");
                    localPresentationReady(displayedForm());
                    setPreparing(displayedForm(), false);
                    announceLocalFormVisible(displayedForm(), name);
                    renderIndicator(displayedForm(), "checking");
                    if (window.performance?.mark) window.performance.mark("dco-local-snapshot-visible");
                    setStage("server_validation_started");
                    openState.server_validation = "started";
                    const validationStarted = clock();
                    revalidate(name, token, token.metadata || {}).catch(() => {}).finally(() => {
                        if (token.id !== sequence || orderName() !== name) return;
                        openState.server_validation_ms += clock() - validationStarted;
                        if (openState.server_validation === "started") openState.server_validation = "completed";
                        if (openState.stage === "server_validation_started") setStage("server_validation_completed");
                    });
                    return true;
                }).catch(() => {
                    if (serial !== openSerial || orderName() !== name) return null;
                    presentFailure(name, "form_render_failed");
                    return null;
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
                openState.server_validation = "access_revoked";
                conceal(name);
                return;
            }
            lastSource = "offline_snapshot";
            lastStatus = "offline_snapshot";
            lastReason = "offline";
            openState.server_validation = "offline";
            renderIndicator(displayedForm(), "offline");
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
            renderIndicator(frm, null);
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
                renderIndicator(window.cur_frm, null);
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
            renderIndicator(window.cur_frm, null);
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
        const readMs = clock() - readStart;
        metrics.indexeddb_read_ms += readMs;
        openState.indexeddb_read_ms = readMs;
        if (!currentAttempt(name, token)) {
            metrics.stale_response_rejections += 1;
            return "stale";
        }
        openState.local_snapshot = Boolean(local && local.payload && local.metadata);
        const snapshot = usableSnapshot(local);
        if (!snapshot) {
            metrics.cache_misses += 1;
            metrics.fallback_count += 1;
            lastReason = local && local.tombstone ? "tombstone" : "no_local_snapshot";
            setStage(local && local.metadata ? "local_snapshot_rejected" : "local_snapshot_missing");
            return "miss";
        }
        setStage("local_snapshot_found");
        openState.projection_compatible = true;
        openState.schema_compatible = true;
        setStage("local_snapshot_validated");
        if (!currentAttempt(name, token)) return "stale";
        setStage("form_resources_loading");
        try {
            await ensureFormResources();
        } catch (_error) {
            metrics.fallback_count += 1;
            lastReason = "form_resources_unavailable";
            openState.failure_detail = formBundleReady() ? "form_metadata" : "form_bundle";
            setStage("form_resources_failed");
            return "resources";
        }
        if (!currentAttempt(name, token)) return "stale";
        setStage("form_resources_ready");
        if (!hydrate(snapshot, false)) return "miss";
        token.metadata = local.metadata;
        token.payloadBytes = JSON.stringify(snapshot).length;
        setStage("local_document_hydrated");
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
        if (frm && frm.__almdina_dco_switch_generation) {
            frm.__almdina_dco_fields_generation = frm.__almdina_dco_switch_generation;
        }
        if (!enabled || !frm || frm.doctype !== DOCTYPE || !frm.doc) return;
        if (!frm.doc.__almdina_official_snapshot) return;
        if (!frm.doc.__almdina_snapshot_verified && typeof frm.disable_save === "function") frm.disable_save();
        if (indicatorState) renderIndicator(frm, indicatorState);
    }
    function installHooks() {
        const api = current();
        if (!api) return;
        isolateDcoFormEvents(api);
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
        hydrateDoctypeFromLocalCache().then((ready) => {
            if (ready) return;
            const api = current();
            if (api?.model?.with_doctype) {
                try { api.model.with_doctype(DOCTYPE); } catch (_error) { /* meta warmup must not block opening */ }
            }
        }).catch(() => {});
    }
    function status() {
        const frm = displayedForm();
        const displayed = frm ? String(frm.docname || frm.doc?.name || "") : "";
        const metadataPresent = metadataReady || Boolean(documentLocals()?.DocType?.[DOCTYPE]);
        const bundleReady = formBundleReady();
        const formVisible = Boolean(
            displayed
            && openState.requested_name
            && displayed === openState.requested_name
            && (
                openState.stage === "local_form_visible"
                || openState.stage === "form_render_completed"
                || openState.stage === "server_validation_started"
                || openState.stage === "server_validation_completed"
            )
        );
        const registry = window.AlmdinaDcoWorkspaceAssetRegistry;
        return Promise.resolve({
            enabled,
            last_status: lastStatus,
            last_reason: enabled && lastReason === "disabled" ? null : lastReason,
            last_source: lastSource,
            completeness: lastCompleteness,
            workspace_assets: registry && typeof registry.diagnostics === "function"
                ? registry.diagnostics()
                : {},
            metrics: { ...metrics },
            open: {
                requested_name: openState.requested_name,
                displayed_name: displayed,
                document_source: lastSource,
                local_snapshot_present: openState.local_snapshot,
                projection_compatible: openState.projection_compatible,
                snapshot_schema_compatible: openState.schema_compatible,
                form_metadata_ready: metadataPresent,
                form_bundle_ready: bundleReady,
                form_ready: Boolean(bundleReady && metadataPresent && formVisible),
                render_state: openState.stage,
                last_completed_stage: openState.stage,
                failure_reason: openState.failure_reason || null,
                failure_detail: openState.failure_detail || null,
                dirty_document_reason: dirtyDocumentReason(openState.requested_name) || null,
                server_validation: openState.server_validation,
                blocking_network: openState.blocking_network,
                indexeddb_read_ms: openState.indexeddb_read_ms,
                resource_prepare_ms: openState.resource_prepare_ms,
                render_ms: openState.render_ms,
                server_validation_ms: openState.server_validation_ms,
            },
        });
    }
    function prepareResources() {
        installHooks();
        if (!enabled) return configure({ enabled: true }).then(() => warmupResources()).then(() => status());
        return warmupResources().then(() => status());
    }
    function configure(options = {}) {
        installHooks();
        if (options.enabled === true) {
            if (options.fromCache && explicitlyDisabled()) return status();
            const alreadyEnabled = enabled;
            enabled = true;
            if (!alreadyEnabled) epoch += 1;
            if (lastReason === "disabled") lastReason = null;
            try {
                window.localStorage?.removeItem(`${DISABLED_FLAG}:${scope().scopeKey}`);
                window.localStorage?.setItem(flagKey(), "1");
            } catch (_error) { /* optional flag */ }
            if (options.syncCache !== false) {
                const cache = namespace.dcoCache;
                if (cache && typeof cache.configure === "function") Promise.resolve(cache.configure({ enabled: true })).catch(() => {});
            }
            warmDoctype();
            scheduleResourceWarmup();
            return status();
        }
        if (options.enabled === false) {
            enabled = false;
            epoch += 1;
            try {
                window.localStorage?.removeItem(flagKey());
                if (options.fromCache !== true) {
                    window.localStorage?.setItem(`${DISABLED_FLAG}:${scope().scopeKey}`, "1");
                }
            } catch (_error) { /* optional flag */ }
            lastReason = "disabled";
            lastSource = null;
            renderIndicator(window.cur_frm, null);
        }
        return status();
    }
    function diagnostics() { return status(); }

    // Scope is not reliable while app assets are evaluating. Cache lifecycle
    // activation enables this adapter after boot/session are ready.
    enabled = false;
    installHooks();
    if (enabled) {
        warmDoctype();
        scheduleResourceWarmup();
    }
    if (!namespace.dcoCache || typeof namespace.dcoCache.registerFormOpen !== "function") return;
    namespace.dcoCache.registerFormOpen({
        configure,
        status,
        diagnostics,
        prepareResources,
        readResource,
        isExplicitlyDisabled: explicitlyDisabled,
        isLocalPresentationPending,
        deferUntilLocalFormVisible,
    });
})();
