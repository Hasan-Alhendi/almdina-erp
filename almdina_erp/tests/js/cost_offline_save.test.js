"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function source(relativePath) {
    return fs.readFileSync(path.resolve(__dirname, "../../", relativePath), "utf8");
}

function makeField() {
    return {
        df: {},
        refresh() {},
    };
}

function makeEnvironment(options = {}) {
    const alerts = [];
    const messages = [];
    let saveCalls = 0;
    let freezeCalls = 0;
    let flushCalls = 0;
    let reachableCalls = 0;
    let prepareCalls = 0;
    let generation = 1;
    const finishCalls = [];
    const clippedPiece = {
        name: "PIECE-CLIPPED-1",
        __almdina_pending_price_edit: "clipped",
        __almdina_pending_price_raw: "4.5",
        clipped_corner_edge_price_usd: 4.5,
    };
    const frm = {
        doctype: "Door Cutting Order",
        doc: {
            doctype: "Door Cutting Order",
            name: "DCO-COST-OFFLINE-A",
            docstatus: 0,
            revision_state: "Current",
            status: "Draft",
            modified: "2026-10-21 10:00:00.000000",
            pieces: options.clippedPending ? [clippedPiece] : [],
        },
        fields_dict: {
            board_rate_usd: makeField(),
            cutting_cost_per_board_usd: makeField(),
        },
        is_new() { return false; },
        is_dirty() { return false; },
        trigger() {},
    };

    const fakeWindow = {
        cur_frm: frm,
        dispatchEvent() {},
        addEventListener() {},
        removeEventListener() {},
        requestAnimationFrame(callback) { callback(); return 1; },
        AlmdinaDocumentContext: {
            formIdentity(target) {
                return `Door Cutting Order::${target.doc.name}`;
            },
            capture(target) {
                return Object.freeze({
                    identity: `Door Cutting Order::${target.doc.name}`,
                    generation,
                });
            },
            isCurrent(target, token) {
                return fakeWindow.cur_frm === target
                    && token.generation === generation
                    && token.identity === `Door Cutting Order::${target.doc.name}`;
            },
            scheduleFrame(_target, _key, callback) {
                callback();
                return 1;
            },
        },
        AlmdinaPermissions: {
            canDocument(_target, capability) {
                return [
                    "view_costs",
                    "edit_cost_settings",
                    "approve_special_price",
                    "edit_special_price",
                ].includes(capability);
            },
        },
        AlmdinaWorkspaceFieldEditor: {
            mount() {},
            unmount() {},
            focus() {},
        },
        AlmdinaCostWorkspacePresenterAdapter: { project() {} },
        AlmdinaCostPermissionsUX: {
            pendingPricePieces(target) {
                return (target.doc.pieces || []).filter((piece) => piece.__almdina_pending_price_edit);
            },
            async flushPendingPriceEdits(target) {
                flushCalls += 1;
                if (typeof options.flushImpl === "function") return options.flushImpl(target);
                return false;
            },
            async discardPendingPriceEdits() { return false; },
        },
        AlmdinaDcoRecovery: {
            CostRecovery: {
                proofFromWorkspaceResponse(sent) {
                    return {
                        settings: Boolean(sent && sent.settings),
                        special: (sent && sent.special) || [],
                        clipped: [],
                        offcut: false,
                    };
                },
            },
            CostCheckpoint: {
                async prepareOfficialSave() {
                    prepareCalls += 1;
                    if (options.localSaveOk === false) return { ok: false };
                    return { ok: true, empty: false, revision: 2, parts: { draft: { board_rate_usd: 12 } } };
                },
                notifyOffline(_frm, savedLocally) {
                    alerts.push({
                        message: savedLocally
                            ? "Cost inputs were saved on this device. Check the connection and press Save again."
                            : "The cost was not saved, and the latest inputs could not be confirmed on this device. Keep this page open and try again.",
                        savedLocally,
                    });
                },
                async finishOfficialSave(_frm, _attempt, proof) {
                    finishCalls.push(proof);
                    return { action: "retain" };
                },
            },
        },
        AlmdinaCostWorkspaceAPI: {
            load() {
                return Promise.resolve({
                    order_name: "DCO-COST-OFFLINE-A",
                    order_modified: "2026-10-21 10:00:00.000000",
                    can_edit_cost_settings: true,
                    order: { board_rate_usd: 10, cutting_cost_per_board_usd: 2 },
                    pieces: [],
                });
            },
            async officialWriteReachable() {
                reachableCalls += 1;
                if (typeof options.reachableImpl === "function") return options.reachableImpl();
                return options.reachable !== false;
            },
            async saveWorkspace() {
                saveCalls += 1;
                freezeCalls += 1;
                if (typeof options.afterWorkspaceSave === "function") options.afterWorkspaceSave();
                if (options.saveImpl) return options.saveImpl();
                return {
                    order_name: "DCO-COST-OFFLINE-A",
                    order_modified: "2026-10-21 10:00:01.000000",
                    can_edit_cost_settings: true,
                    order: { board_rate_usd: 12, cutting_cost_per_board_usd: 2 },
                    pieces: [],
                };
            },
        },
        almdina: {
            dcoCache: {
                async status() {
                    return { http_reachable: options.httpReachable, browser_network: options.reachable !== false };
                },
            },
        },
    };

    const fakeFrappe = {
        ui: { form: { on() {} } },
        msgprint(payload) { messages.push(payload); },
        show_alert(payload) { alerts.push(payload); },
        utils: { escape_html(value) { return String(value || ""); } },
    };

    const context = vm.createContext({
        window: fakeWindow,
        frappe: fakeFrappe,
        navigator: { onLine: options.onLine !== false },
        console,
        Promise,
        Object,
        Array,
        Map,
        Set,
        String,
        Number,
        Boolean,
        JSON,
        Date,
        structuredClone,
        CustomEvent: class CustomEvent {
            constructor(type, init = {}) {
                this.type = type;
                this.detail = init.detail;
            }
        },
        __: (value) => String(value),
    });
    context.window.window = context.window;
    context.window.navigator = context.navigator;

    vm.runInContext(source("public/js/door_cutting_order/core/door_cutting_order_workspace_store.js"), context);
    fakeWindow.AlmdinaWorkspaceStore = context.window.AlmdinaWorkspaceStore;
    vm.runInContext(source("public/js/door_cutting_order/costing/door_cutting_order_cost_workspace_state.js"), context);
    vm.runInContext(source("public/js/door_cutting_order/costing/door_cutting_order_cost_edit_session_ux.js"), context);

    return {
        window: fakeWindow,
        frm,
        alerts,
        saveCalls: () => saveCalls,
        freezeCalls: () => freezeCalls,
        flushCalls: () => flushCalls,
        reachableCalls: () => reachableCalls,
        prepareCalls: () => prepareCalls,
        finishCalls,
        clippedPending() {
            return Boolean(frm.doc.pieces[0] && frm.doc.pieces[0].__almdina_pending_price_edit === "clipped");
        },
    };
}

async function editAndDirty(env) {
    const state = env.window.AlmdinaCostWorkspaceState;
    const edit = env.window.AlmdinaCostEditSessionUX;
    await state.load(env.frm);
    assert.equal(await edit.startEditing(env.frm), true);
    const store = state.storeFor(env.frm);
    assert.equal(store.patchDraft({ board_rate_usd: 12 }), true);
    return { state, edit, store };
}

(async () => {
    const online = makeEnvironment({ reachable: true });
    const onlineEdit = await editAndDirty(online);
    assert.equal(await onlineEdit.edit.saveEditing(online.frm), true);
    assert.equal(online.saveCalls(), 1, "online save still uses the official workspace write");
    assert.equal(onlineEdit.state.snapshot(online.frm).editing, false);

    const offline = makeEnvironment({ reachable: false, onLine: false, httpReachable: false });
    const offlineEdit = await editAndDirty(offline);
    assert.equal(await offlineEdit.edit.saveEditing(offline.frm), false);
    assert.equal(offline.saveCalls(), 0, "confirmed disconnect must not send the official save");
    assert.equal(offline.freezeCalls(), 0, "confirmed disconnect must not start a frozen official write");
    assert.equal(offlineEdit.state.snapshot(offline.frm).editing, true, "edit mode stays open for retry");
    assert.equal(offlineEdit.store.snapshot().draft.board_rate_usd, 12);
    assert.equal(offline.alerts.some((row) => row.savedLocally === true), true);

    const localFail = makeEnvironment({ reachable: false, localSaveOk: false });
    const localFailEdit = await editAndDirty(localFail);
    assert.equal(await localFailEdit.edit.saveEditing(localFail.frm), false);
    assert.equal(localFail.saveCalls(), 0);
    assert.equal(localFail.alerts.some((row) => row.savedLocally === true), false,
        "a failed local checkpoint must not claim the inputs were saved on this device");

    const slow = makeEnvironment({ reachable: true, onLine: true, httpReachable: true });
    const slowEdit = await editAndDirty(slow);
    assert.equal(await slowEdit.edit.saveEditing(slow.frm), true);
    assert.equal(slow.saveCalls(), 1, "Slow 3G / reachable HTTP must still attempt the official save");

    let reachable = true;
    const partial = makeEnvironment({
        clippedPending: true,
        reachableImpl: () => reachable,
        afterWorkspaceSave() { reachable = false; },
        flushImpl(target) {
            const piece = target.doc.pieces[0];
            if (piece) {
                delete piece.__almdina_pending_price_edit;
                delete piece.__almdina_pending_price_raw;
            }
            return true;
        },
    });
    const partialEdit = await editAndDirty(partial);
    assert.equal(await partialEdit.edit.saveEditing(partial.frm), false);
    assert.equal(partial.saveCalls(), 1, "workspace save may succeed before the remaining clipped write");
    assert.equal(partial.flushCalls(), 0, "confirmed disconnect must not send the remaining clipped write");
    assert.equal(partial.clippedPending(), true, "the remaining clipped price stays pending");
    assert.equal(
        partialEdit.state.snapshot(partial.frm).editing,
        true,
        "partial official success must keep cost edit mode open for retry",
    );
    assert.equal(
        partial.finishCalls.some((proof) => proof && proof.settings === true && !(proof.clipped || []).length),
        true,
        "confirmed workspace save may settle settings without deleting the remaining clipped draft",
    );
    reachable = true;
    assert.equal(await partialEdit.edit.saveEditing(partial.frm), true, "retry must save the remaining clipped price");
    assert.equal(partial.saveCalls(), 1, "retry must not resend the confirmed workspace save");
    assert.equal(partial.flushCalls(), 1, "retry sends only the remaining clipped write");
    assert.equal(partial.clippedPending(), false);
    assert.equal(partialEdit.state.snapshot(partial.frm).editing, false);

    async function editWithoutChanges(env) {
        const state = env.window.AlmdinaCostWorkspaceState;
        const edit = env.window.AlmdinaCostEditSessionUX;
        await state.load(env.frm);
        assert.equal(await edit.startEditing(env.frm), true);
        return { state, edit, store: state.storeFor(env.frm) };
    }

    function assertNoOpSaveClosed(env, editState, label) {
        assert.equal(editState.state.snapshot(env.frm).editing, false, `${label}: editing returns to read-only`);
        assert.equal(editState.store.snapshot().dirty, false, `${label}: dirty returns to false`);
        assert.equal(env.saveCalls(), 0, `${label}: no official save request`);
        assert.equal(env.reachableCalls(), 0, `${label}: no connection probe`);
        assert.equal(env.prepareCalls(), 0, `${label}: no local draft checkpoint`);
        assert.equal(env.freezeCalls(), 0, `${label}: no freeze overlay`);
        assert.equal(
            env.alerts.some((row) => String(row.message || "").includes("saved")),
            false,
            `${label}: no save success or failure message`,
        );
    }

    const onlineNoOp = makeEnvironment({ reachable: true });
    const onlineNoOpEdit = await editWithoutChanges(onlineNoOp);
    assert.equal(await onlineNoOpEdit.edit.saveEditing(onlineNoOp.frm), true);
    assertNoOpSaveClosed(onlineNoOp, onlineNoOpEdit, "online no-op");

    const offlineNoOp = makeEnvironment({ reachable: false, onLine: false, httpReachable: false });
    const offlineNoOpEdit = await editWithoutChanges(offlineNoOp);
    assert.equal(await offlineNoOpEdit.edit.saveEditing(offlineNoOp.frm), true);
    assertNoOpSaveClosed(offlineNoOp, offlineNoOpEdit, "offline no-op");

    const reverted = makeEnvironment({ reachable: true });
    const revertedEdit = await editWithoutChanges(reverted);
    assert.equal(revertedEdit.store.patchDraft({ board_rate_usd: 12 }), true);
    assert.equal(revertedEdit.store.patchDraft({ board_rate_usd: 10 }), true);
    assert.equal(await revertedEdit.edit.saveEditing(reverted.frm), true);
    assertNoOpSaveClosed(reverted, revertedEdit, "reverted values");

    const sessionSource = source("public/js/door_cutting_order/costing/door_cutting_order_cost_edit_session_ux.js");
    const saveBody = sessionSource.split("async function saveEditing", 2)[1].split("function coordinatorSnapshot", 1)[0];
    assert.match(saveBody, /officialWriteReachable/);
    assert.ok(saveBody.indexOf("hasUnsavedCostEdits") < saveBody.indexOf("prepareOfficialSave"));
    assert.ok(saveBody.indexOf("prepareOfficialSave") < saveBody.indexOf("officialWriteReachable"));
    assert.ok(saveBody.indexOf("officialWriteReachable") < saveBody.indexOf("api.saveWorkspace"));
    assert.match(saveBody, /notifyLocalCostSave/);
    assert.doesNotMatch(saveBody, /finishOfficialSave/);

    const apiSource = source("public/js/door_cutting_order/costing/door_cutting_order_cost_workspace_api.js");
    assert.match(apiSource, /http_reachable/);
    assert.match(apiSource, /frappe\.auth\.get_logged_user/);
    assert.match(apiSource, /bindDisconnectAbort/);
    assert.match(apiSource, /freeze: true/);

    console.log("Cost offline save regression passed");
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
