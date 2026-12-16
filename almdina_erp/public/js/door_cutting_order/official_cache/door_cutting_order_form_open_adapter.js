(() => {
    "use strict";

    const namespace = window.almdina = window.almdina || {};
    if (namespace.dcoCache && namespace.dcoCache.formOpen) return;

    const DOCTYPE = "Door Cutting Order";
    const FLAG = "almdina.dco-cache.form-open.enabled";
    const METHOD = "almdina_erp.almdina_erp.services.door_cutting_order_cache_service.validate_order_cache_open";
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
        hydration_ms: 0,
        form_ready_ms: 0,
        reused_payload_bytes: 0,
        transferred_bytes: 0,
    };
    let enabled = false;
    let epoch = 0;
    let sequence = 0;
    let lastReason = "disabled";
    let lastStatus = null;
    let transitionStartedAt = 0;
    const clock = () => window.performance?.now?.() || Date.now();

    function current() { return window.frappe || (typeof frappe !== "undefined" ? frappe : null); }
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
        return value[0] === "Form" && value[1] === DOCTYPE ? String(value[2] || "").trim() : "";
    }
    function enabledFromStorage() {
        try { return window.localStorage?.getItem(flagKey()) === "1"; } catch (_error) { return false; }
    }
    function currentAttempt(name, token) {
        const cache = namespace.dcoCache;
        const runtime = cache?.runtimeContext?.(name);
        const currentScope = scope();
        return token?.id === sequence && token.epoch === epoch && token.runtimeEpoch === runtime?.epoch
            && token.site === currentScope.site && token.user === currentScope.user
            && token.scopeKey === currentScope.scopeKey && token.name === name
            && token.generation === runtime?.generation && !runtime?.permissionDenied
            && orderName() === name && enabled;
    }
    function markFallback(reason) {
        metrics.fallback_count += 1;
        metrics.cache_misses += 1;
        lastReason = String(reason || "unknown");
    }
    function dirtyDocument(name) {
        const frm = window.cur_frm;
        if (!frm || frm.doctype !== DOCTYPE || String(frm.doc?.name || "") !== name) return false;
        if (typeof frm.is_dirty === "function" && frm.is_dirty()) return true;
        return Boolean(frm.__almdina_edit_session_abandoned || frm.__almdina_recovery_restore_in_progress);
    }
    function callValidation(args) {
        return new Promise((resolve, reject) => {
            const api = current();
            if (!api || typeof api.call !== "function") return reject(Object.assign(new Error("Frappe RPC unavailable"), { code: "api_unavailable" }));
            api.call({ method: METHOD, type: "GET", args, quiet: true, callback: response => resolve(response && response.message), error: reject });
        });
    }
    function classify(status) {
        lastStatus = status;
        if (status === "cache_hit") metrics.cache_hits += 1;
        else {
            metrics.cache_misses += 1;
            metrics.fallback_count += 1;
        }
        if (status === "version_mismatch") metrics.version_mismatches += 1;
        if (status === "permission_changed" || status === "unavailable" || status === "scope_denied") metrics.permission_rejections += 1;
        if (status === "projection_mismatch") metrics.projection_mismatches += 1;
    }
    async function probe(name, token) {
        const cache = namespace.dcoCache;
        if (!cache || typeof cache.readOfficial !== "function") { markFallback("official_cache_unavailable"); return; }
        if (dirtyDocument(name)) { metrics.dirty_document_bypasses += 1; markFallback("dirty_document"); return; }
        const readStart = clock();
        let local;
        try { local = await cache.readOfficial(name); }
        catch (_error) { markFallback("indexeddb_failure"); return; }
        metrics.indexeddb_read_ms += clock() - readStart;
        if (!currentAttempt(name, token)) { metrics.stale_response_rejections += 1; return; }
        if (!local || !local.metadata || !local.payload) { markFallback("no_local_payload"); return; }
        const metadata = local.metadata;
        const projectionVersion = Number(namespace.dcoCache?.config?.projectionVersion || 0);
        if (!metadata.payload_present || metadata.pending_refresh || metadata.permission_invalidated || local.tombstone
            || Number(metadata.projection_version) !== projectionVersion) {
            markFallback(local.tombstone ? "tombstone" : "local_metadata_not_usable");
            return;
        }
        token.generation = Number(metadata.invalidation_generation || 0);
        if (!currentAttempt(name, token)) { metrics.stale_response_rejections += 1; return; }
        const serverStart = clock();
        let result;
        try {
            result = await callValidation({
                order_name: name,
                modified: metadata.server_modified,
                cache_revision: metadata.cache_revision,
                permission_fingerprint: metadata.permission_fingerprint,
                projection_version: projectionVersion,
            });
        } catch (_error) { markFallback("validation_failed"); return; }
        metrics.server_validation_ms += clock() - serverStart;
        if (!currentAttempt(name, token)) { metrics.stale_response_rejections += 1; return; }
        const latest = await cache.readOfficial(name).catch(() => null);
        if (!latest || latest.metadata?.invalidation_generation !== metadata.invalidation_generation) {
            metrics.stale_response_rejections += 1;
            markFallback("local_invalidation_during_validation");
            return;
        }
        classify(String(result?.status || "invalid_response"));
        if (result?.status === "cache_miss" && result.reuse_allowed === false) lastReason = result.reason || "projection_incomplete_for_form_sync";
        // Deliberately do not call frappe.model.sync: this projection is not a
        // form-complete getdoc response. Native FormFactory continues normally.
    }
    function onRouteChange() {
        const name = orderName();
        epoch += 1;
        sequence += 1;
        transitionStartedAt = clock();
        if (!enabled || !name) return;
        metrics.open_attempts += 1;
        const runtime = namespace.dcoCache?.runtimeContext?.(name) || {};
        const currentScope = scope();
        const token = {
            id: sequence,
            epoch,
            runtimeEpoch: runtime.epoch,
            site: currentScope.site,
            user: currentScope.user,
            scopeKey: currentScope.scopeKey,
            name,
            generation: runtime.generation,
        };
        probe(name, token).catch(() => markFallback("adapter_failure"));
    }
    function status() { return Promise.resolve({ enabled, last_status: lastStatus, last_reason: lastReason, metrics: { ...metrics } }); }
    function configure(options = {}) {
        if (options.enabled === true) {
            enabled = true;
            epoch += 1;
            try { window.localStorage?.setItem(flagKey(), "1"); } catch (_error) { /* optional flag */ }
            return status();
        }
        if (options.enabled === false) {
            enabled = false;
            epoch += 1;
            try { window.localStorage?.removeItem(flagKey()); } catch (_error) { /* optional flag */ }
            lastReason = "disabled";
        }
        return status();
    }
    function diagnostics() { return status(); }

    enabled = enabledFromStorage();
    if (current()?.router?.on && !current().router.__almdinaDcoFormOpenAdapter) {
        current().router.__almdinaDcoFormOpenAdapter = true;
        current().router.on("change", onRouteChange);
    }
    if (current()?.ui?.form?.on) {
        current().ui.form.on(DOCTYPE, {
            onload_post_render() {
                if (!transitionStartedAt) return;
                metrics.form_ready_ms = clock() - transitionStartedAt;
            },
        });
    }
    if (!namespace.dcoCache || typeof namespace.dcoCache.registerFormOpen !== "function") return;
    namespace.dcoCache.registerFormOpen({ configure, status, diagnostics });
    onRouteChange();
})();
