"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.resolve(
    __dirname,
    "../../public/js/door_cutting_order/recovery/presentation/door_cutting_order_cost_checkpoint.js"
), "utf8");

function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((accept, decline) => {
        resolve = accept;
        reject = decline;
    });
    return { promise, resolve, reject };
}

async function settle(turns = 8) {
    for (let index = 0; index < turns; index += 1) await Promise.resolve();
}

function record(id = "cost-draft-1") {
    return {
        draft_id: id,
        dirty_scope: "COST",
        recovery_revision: 3,
        payload_hash: `hash:${id}`,
        captured_at: "2026-11-29T10:00:00.000Z",
        official_save_attempted_at: null,
        session_origin_modified: "2026-11-29 10:00:00.000000",
        expected_server_modified: "2026-11-29 10:00:00.000000",
    };
}

function createHarness(integrated = false) {
    let activeTab = "cost_tab";
    let currentForm = null;
    let site = "erp.example.test";
    let user = "accountant@example.test";
    let viewCosts = true;
    let discoverImplementation = async () => ({ ok: true, value: { records: [record()], rejected: [] } });
    let readImplementation = async (identity) => ({ ok: true, value: record(identity.draft_id) });
    let deleteImplementation = async () => ({ ok: true, value: true });
    let applyPlanImplementation = () => ({
        blocked: false,
        settings: { board_rate_usd: 22 },
        prices: [{ piece_key: "ROW-1", kind: "special", input_state: "modified", raw_value: "15" }],
        offcut: [],
        retained: null,
    });
    const cleanups = new WeakMap();
    const dialogs = [];
    const messages = [];
    const alerts = [];
    const confirms = [];
    const officialSaves = [];
    let language = "en";
    const frames = new Map();
    const metrics = {
        backdropCount: 0,
        cancelCalls: 0,
        deleteCalls: 0,
        discoverCalls: 0,
        patchCalls: 0,
        priceRestoreCalls: 0,
        readCalls: 0,
        reentrantShows: 0,
        startCalls: 0,
    };

    const card = {
        dataset: { draftId: "cost-draft-1" },
        appendChild() {},
        querySelectorAll() { return []; },
    };

    class Dialog {
        constructor(options) {
            this.options = options;
            this.visible = false;
            this.hiding = false;
            this.showCount = 0;
            this.hideCount = 0;
            this.buttons = ["continue", "delete", "copy"].map((action) => ({
                dataset: { costRecoveryAction: action },
                disabled: false,
                closest(selector) {
                    if (selector === "[data-cost-recovery-action]") return this;
                    if (selector === "[data-draft-id]") return card;
                    return null;
                },
            }));
            this.wrapper = {
                addEventListener: (name, listener) => { this.listener = name === "click" ? listener : this.listener; },
                querySelector: (selector) => selector === ".dco-recovery-card" ? card : null,
                querySelectorAll: (selector) => selector === "[data-cost-recovery-action]" ? this.buttons : [],
            };
            this.$wrapper = {
                attr() {},
                get: () => this.wrapper,
            };
            dialogs.push(this);
        }

        show() {
            this.showCount += 1;
            // Bootstrap 4.6 refuses show() while the hide transition owns the modal.
            if (this.hiding) {
                metrics.reentrantShows += 1;
                return this;
            }
            if (!this.visible) {
                this.visible = true;
                metrics.backdropCount += 1;
            }
            return this;
        }

        hide() {
            if (!this.visible) return;
            this.hiding = true;
            this.hideCount += 1;
            if (typeof this.onhide === "function") this.onhide();
            this.hiding = false;
            this.visible = false;
            metrics.backdropCount -= 1;
        }

        click(action) {
            const button = this.buttons.find((candidate) => candidate.dataset.costRecoveryAction === action);
            if (!button || button.disabled || typeof this.listener !== "function") return Promise.resolve();
            return Promise.resolve(this.listener({ target: button }));
        }
    }

    const repository = {
        createIdentity: () => "identity-1",
        async hashCanonical(value) { return `hash:${JSON.stringify(value)}`; },
        async discover(identity) {
            metrics.discoverCalls += 1;
            return discoverImplementation(identity);
        },
        async read(identity) {
            metrics.readCalls += 1;
            return readImplementation(identity);
        },
        async delete(identity, revision, attemptedAt) {
            metrics.deleteCalls += 1;
            return deleteImplementation(identity, revision, attemptedAt);
        },
    };

    const sessionStates = [];
    const CheckpointSession = {
        STATES: { ERROR: "ERROR", RESTORING: "RESTORING" },
        create(options) {
            const state = {
                recovery_revision: Number(options.recoveryRevision || 0),
                saved_revision: Number(options.savedRevision || 0),
                target_name: options.targetName,
                state: "CLEAN",
            };
            sessionStates.push(state);
            return {
                beginRestore() { state.state = "RESTORING"; return true; },
                completeRestore() { state.state = "CLEAN"; },
                dispose() {},
                identity() {
                    return {
                        site: options.site,
                        user: options.user,
                        target_doctype: "Door Cutting Order",
                        target_name: options.targetName,
                        draft_id: options.draftId,
                    };
                },
                markDirty() {
                    state.recovery_revision += 1;
                    state.state = "DIRTY";
                },
                snapshot() { return { ...state }; },
                async flush() {
                    if (state.saved_revision !== state.recovery_revision) await options.capture();
                    state.saved_revision = state.recovery_revision;
                    state.state = "CLEAN";
                    return { ok: true, value: { recovery_revision: state.saved_revision } };
                },
            };
        },
    };

    const settings = { board_rate_usd: 20, cutting_cost_per_board_usd: 3, offcut_price_usd: 5 };
    const storeState = {
        status: "ready",
        baseline: settings,
        data: { can_edit_cost_settings: true, cutting_plan: "PLAN-1", order: settings },
        draft: { ...settings },
        dirty: false,
        editing: false,
    };
    const store = {
        beginEdit() { storeState.editing = true; return true; },
        replaceDraft(draft) {
            storeState.draft = { ...draft };
            storeState.dirty = JSON.stringify(draft) !== JSON.stringify(storeState.baseline);
        },
        commit() { return this.cancelEdit(); },
        patchDraft(settings) {
            metrics.patchCalls += 1;
            Object.assign(storeState.draft, settings);
            storeState.editing = true;
            storeState.dirty = true;
            return true;
        },
        snapshot() { return { ...storeState, draft: { ...storeState.draft } }; },
        cancelEdit() {
            storeState.editing = false;
            storeState.dirty = false;
            storeState.draft = { ...storeState.baseline };
            return true;
        },
    };

    const coordinatorState = { activeKind: null, phase: "idle", sessionGeneration: 0, token: null };
    let checkpoint = null;
    const coordinator = {
        async start(frm, kind) {
            metrics.startCalls += 1;
            coordinatorState.activeKind = kind;
            coordinatorState.phase = "starting";
            coordinatorState.sessionGeneration += 1;
            coordinatorState.token = contextOwner.capture(frm);
            // Reproduce the real Cost adapter: it asks Recovery whether editing may start.
            if (await checkpoint.blockUntilDecision(frm)) {
                coordinatorState.activeKind = null;
                coordinatorState.phase = "idle";
                return false;
            }
            coordinatorState.phase = "editing";
            return true;
        },
        snapshot() {
            return {
                activeKind: coordinatorState.activeKind,
                phase: coordinatorState.phase,
                sessionGeneration: coordinatorState.sessionGeneration,
            };
        },
        isSessionCurrent(frm, session) {
            return coordinatorState.phase === "editing"
                && coordinatorState.activeKind === session.kind
                && coordinatorState.sessionGeneration === Number(session.sessionGeneration)
                && contextOwner.isCurrent(frm, session.document);
        },
        async cancel() {
            metrics.cancelCalls += 1;
            coordinatorState.activeKind = null;
            coordinatorState.phase = "idle";
            return true;
        },
    };

    const contextOwner = {
        capture(frm) {
            return Object.freeze({
                identity: `Door Cutting Order::${frm.doc.name}`,
                generation: Number(frm.generation || 0),
            });
        },
        isSameDocument(frm, token) {
            const current = this.capture(frm);
            return current.identity === token.identity && current.generation === Number(token.generation);
        },
        isCurrent(frm, token) {
            return currentForm === frm && this.isSameDocument(frm, token);
        },
        registerCleanup(frm, key, cleanup) {
            let owned = cleanups.get(frm);
            if (!owned) {
                owned = new Map();
                cleanups.set(frm, owned);
            }
            const previous = owned.get(key);
            if (previous) previous();
            owned.set(key, cleanup);
            return true;
        },
        scheduleFrame(_frm, _key, callback) {
            if (integrated) {
                frames.set(_key, callback);
                return 1;
            }
            Promise.resolve().then(callback);
            return 1;
        },
        cancelEffect(_frm, key) { frames.delete(key); },
    };

    const CostRecoveryError = class CostRecoveryError extends Error {
        constructor(code, message) {
            super(message);
            this.code = code;
        }
    };
    const CostRecovery = {
        CostRecoveryError,
        assessRestore: () => ({ ok: true, conflicts: [], reveal: true }),
        applyPlan: (...args) => applyPlanImplementation(...args),
        changedSettings(snapshot) {
            return snapshot && snapshot.editing && snapshot.dirty
                ? { board_rate_usd: snapshot.draft.board_rate_usd }
                : {};
        },
        cleanupDecision: (_snapshot, remaining) => remaining
            ? { action: "retain" }
            : { action: "delete", expectedRevision: sessionStates.at(-1)?.saved_revision || 3 },
        async discover(repo, identity) { return repo.discover(identity); },
        exportReadable: () => "readable cost draft",
        hasInputs(inputs) {
            return Boolean(
                Object.keys(inputs && inputs.settings || {}).length
                || (inputs && inputs.manualPrices || []).length
                || (inputs && inputs.offcutAssignments || []).length
            );
        },
        localSaveConfirmed(snapshot) {
            return snapshot && snapshot.recovery_revision === snapshot.saved_revision;
        },
        manualPricesFromPieces: () => [],
        pricingBasis: (piece) => ({ name: piece && piece.name }),
        subtractProof: () => null,
        summarize: () => ({ door_count: 1, special_count: 1, clipped_count: 0, offcut_count: 0 }),
        unionInputs(left, retained) {
            return {
                settings: { ...(left && left.settings || {}), ...(retained && retained.draft || {}) },
                manualPrices: [...(left && left.manualPrices || []), ...(retained && retained.manual_prices || [])],
                offcutAssignments: [...(left && left.offcutAssignments || []), ...(retained && retained.offcut_assignments || [])],
            };
        },
        validateRecord: (selected) => ({
            baseline: {
                cutting_plan: "PLAN-1",
                normalized_settings_hash: "settings",
                offcut_baseline_hash: "offcuts",
                offcut_price_usd: 5,
                order_modified: selected.expected_server_modified,
            },
            draft: { board_rate_usd: 22 },
            manual_prices: [],
            offcut_assignments: [],
        }),
    };

    const fakeWindow = {
        AlmdinaCostEditSessionUX: {
            canEditCostSettings: () => true,
            sync() {},
        },
        AlmdinaCostOffcutAssignmentUX: {
            pendingAssignments: () => [],
            restorePending: () => true,
            savedAssignments: () => [],
        },
        AlmdinaCostPermissionsUX: {
            restorePendingPrices() { metrics.priceRestoreCalls += 1; },
        },
        AlmdinaCostWorkspaceState: {
            snapshot: () => store.snapshot(),
            storeFor: () => store,
        },
        AlmdinaDcoEditSessionCoordinator: coordinator,
        AlmdinaDcoRecovery: {
            CheckpointSession,
            CostRecovery,
            LocalCheckpoint: {
                repository: () => repository,
                recoveryIdentity: (draftId) => ({
                    site,
                    user,
                    target_doctype: "Door Cutting Order",
                    draft_id: String(draftId || ""),
                }),
                siteIdentity: () => site,
                userIdentity: () => user,
            },
            Projection: {
                COST_DRAFT_FIELDS: ["board_rate_usd", "offcut_price_usd"],
                createCostRecoveryDraft: (value) => ({
                    draft: value.settings,
                    manual_prices: value.manualPrices,
                    offcut_assignments: value.offcutAssignments,
                    baseline: {
                        cutting_plan: value.cutting_plan,
                        normalized_settings_hash: value.normalized_settings_hash,
                        order_modified: value.order_modified,
                        offcut_price_usd: value.offcut_price_usd,
                        offcut_baseline_hash: value.offcut_baseline_hash,
                    },
                }),
                createDcoInput: (doc) => ({ name: doc.name, pieces: doc.pieces || [] }),
                createPayload: (value) => value,
            },
        },
        AlmdinaDocumentContext: contextOwner,
        AlmdinaOrderMutationImpactPolicy: {},
        AlmdinaPermissions: {
            canDocument(_frm, capability) {
                return capability === "view_costs" ? viewCosts : true;
            },
        },
        AlmdinaUi: {
            button(options) {
                return `<button data-cost-recovery-action="${options.attrs["data-cost-recovery-action"]}">${options.label}</button>`;
            },
        },
        addEventListener() {},
        cur_frm: null,
    };
    const frappe = {
        boot: { sitename: site },
        confirm(message, yes, no) { confirms.push({ message, yes, no }); },
        datetime: { str_to_user: (value) => value },
        msgprint(message) { messages.push(message); },
        session: { user },
        show_alert(message) { alerts.push(message); },
        ui: { Dialog, form: { on() {} } },
        utils: { escape_html: (value) => String(value ?? "") },
    };
    fakeWindow.frappe = frappe;
    const documentStub = {
        addEventListener() {},
        createElement() {
            return { appendChild() {}, innerHTML: "", setAttribute() {} };
        },
        documentElement: { getAttribute: () => "rtl" },
        visibilityState: "visible",
    };
    const sandbox = vm.createContext({
        Array,
        Boolean,
        console,
        Date,
        document: documentStub,
        Error,
        frappe,
        JSON,
        Map,
        navigator: { clipboard: { async writeText() {} } },
        Number,
        Object,
        Promise,
        structuredClone,
        Set,
        String,
        WeakMap,
        window: fakeWindow,
    });
    vm.runInContext(source, sandbox, { filename: "door_cutting_order_cost_checkpoint.js" });
    checkpoint = fakeWindow.AlmdinaDcoRecovery.CostCheckpoint;

    let integratedRepo;
    let failTransaction = null;
    let holdWrite = null;
    if (integrated) {
        const recovery = fakeWindow.AlmdinaDcoRecovery;
        for (const name of ["Projection", "CheckpointSession", "CostRecovery"]) delete recovery[name];
        delete fakeWindow.AlmdinaOrderMutationImpactPolicy;
        delete fakeWindow.AlmdinaDcoEditSessionCoordinator;
        const load = (file) => vm.runInContext(
            fs.readFileSync(path.resolve(__dirname, "../../public/js/door_cutting_order", file), "utf8"),
            sandbox, { filename: path.basename(file) }
        );
        [
            "recovery/application/door_cutting_order_recovery_projection.js",
            "recovery/application/door_cutting_order_checkpoint_session.js",
            "recovery/application/door_cutting_order_cost_recovery.js",
            "recovery/infrastructure/door_cutting_order_recovery_indexeddb.js",
            "recovery/infrastructure/door_cutting_order_local_draft_repository.js",
            "order_entry/door_cutting_order_mutation_impact_policy.js",
            "core/door_cutting_order_edit_session_coordinator.js",
        ].forEach(load);
        const buckets = new Map();
        const gateway = {
            randomUUID: crypto.randomUUID,
            async sha256(value) { return crypto.createHash("sha256").update(value).digest("hex"); },
            async transaction(names, mode, operation) {
                if (mode === "readwrite" && holdWrite) {
                    const hold = holdWrite;
                    holdWrite = null;
                    hold.started.resolve();
                    await hold.resume.promise;
                }
                if (mode === "readwrite" && failTransaction) {
                    throw Object.assign(new Error("Injected local storage failure"), { code: failTransaction });
                }
                const stores = Object.fromEntries(names.map(name => {
                    if (!buckets.has(name)) buckets.set(name, new Map());
                    const rows = buckets.get(name);
                    return [name, {
                        get: key => rows.get(key),
                        put: row => rows.set(row.storage_key, row),
                        delete: key => rows.delete(key),
                        index: index => ({
                            getAll: value => [...rows.values()].filter(row => row[index] === value),
                            getAllKeys: value => [...rows.values()].filter(row => row[index] === value)
                                .map(row => row.storage_key),
                        }),
                    }];
                }));
                return operation(stores, async value => value);
            },
        };
        integratedRepo = recovery.LocalDraftRepository.create({ gateway });
        recovery.LocalCheckpoint.repository = () => integratedRepo;
        const catalog = fs.readFileSync(path.resolve(__dirname, "../../translations/ar.csv"), "utf8");
        fakeWindow.AlmdinaLocale = {
            translate: message => language === "ar"
                ? catalog.split("\n").find(line => line.startsWith(message + ","))?.slice(message.length + 1)
                    || message
                : message,
            direction: () => language === "ar" ? "rtl" : "ltr",
        };
        fakeWindow.AlmdinaCostWorkspaceState.settings = () => storeState.data.order;
        const priceOwner = fakeWindow.AlmdinaCostPermissionsUX;
        priceOwner.restorePendingPrices = (frm, prices) => {
            for (const price of prices) stagePrice(frm, price.raw_value, price.kind);
        };
        priceOwner.discardPendingPriceEdits = async (frm) => {
            for (const piece of frm.doc.pieces) {
                delete piece.__almdina_pending_price_edit;
                delete piece.__almdina_pending_price_raw;
            }
        };
        priceOwner.clearPendingSpecialPrices = priceOwner.discardPendingPriceEdits;
        priceOwner.pendingSpecialPrices = (frm) => frm.doc.pieces
            .filter(row => row.__almdina_pending_price_edit === "special")
            .map(row => ({ piece_name: row.name, unit_price_usd: Number(row.__almdina_pending_price_raw) }));
        fakeWindow.AlmdinaCostWorkspaceAPI = {
            async saveWorkspace(name, changes) {
                officialSaves.push({ name, changes });
                return {
                    order: settings,
                    saved_special_piece_names: changes.special_prices.map(row => row.piece_name),
                };
            },
        };
        let offcutDraft = [];
        Object.assign(fakeWindow.AlmdinaCostOffcutAssignmentUX, {
            pendingAssignments: () => offcutDraft,
            restorePending(_frm, rows) { offcutDraft = rows; },
            clearPending() { offcutDraft = []; },
        });
        delete fakeWindow.AlmdinaCostEditSessionUX;
        load("costing/door_cutting_order_cost_edit_session_ux.js");
    }

    function makeForm(name = "DCO-1") {
        const frm = {
            doctype: "Door Cutting Order",
            generation: 1,
            doc: {
                doctype: "Door Cutting Order",
                name,
                modified: "2026-11-29 10:00:00.000000",
                pieces: [{ name: "ROW-1" }],
            },
            get_active_tab: () => ({ df: { fieldname: activeTab } }),
            layout: { current_tab: { df: { fieldname: activeTab } } },
        };
        currentForm = frm;
        fakeWindow.cur_frm = frm;
        return frm;
    }

    function runCleanup(frm, key = "cost-recovery-discovery") {
        const callback = cleanups.get(frm)?.get(key);
        if (callback) callback();
    }

    return {
        alerts,
        checkpoint,
        confirms,
        coordinatorState,
        dialogs,
        makeForm,
        messages,
        metrics,
        record,
        repository,
        runCleanup,
        sessionStates,
        setActiveTab(value) { activeTab = value; },
        setApplyPlanImplementation(value) { applyPlanImplementation = value; },
        setCurrentForm(value) { currentForm = value; fakeWindow.cur_frm = value; },
        setDeleteImplementation(value) { deleteImplementation = value; },
        setDiscoverImplementation(value) { discoverImplementation = value; },
        setReadImplementation(value) { readImplementation = value; },
        setSite(value) { site = value; },
        setUser(value) { user = value; },
        setViewCosts(value) { viewCosts = value; },
        storeState,
        frames,
        officialSaves,
        integratedRepo,
        edit: fakeWindow.AlmdinaCostEditSessionUX,
        recovery: fakeWindow.AlmdinaDcoRecovery,
        failWrites(code) { failTransaction = code; },
        holdNextWrite() {
            holdWrite = { started: deferred(), resume: deferred() };
            return holdWrite;
        },
        setLanguage(value) { language = value; },
        offcut: fakeWindow.AlmdinaCostOffcutAssignmentUX,
    };
}

function stagePrice(frm, value, kind = "special") {
    const piece = frm.doc.pieces[0];
    piece.__almdina_pending_price_edit = kind;
    piece.__almdina_pending_price_raw = value;
}

async function costRecords(harness, frm) {
    const identity = harness.recovery.LocalCheckpoint.recoveryIdentity("discovery");
    const result = await harness.recovery.CostRecovery.discover(
        harness.integratedRepo, { ...identity, target_name: frm.doc.name }
    );
    assert.equal(result.ok, true);
    return result.value.records;
}

async function testCancelDeleteStartsFreshCheckpoint() {
    const harness = createHarness(true);
    const { checkpoint, edit, confirms } = harness;
    const frm = harness.makeForm();
    assert.equal(await edit.startEditing(frm), true);
    stagePrice(frm, "15");
    harness.offcut.restorePending(frm, [{ piece_instance_id: "OFF-1", business_state: "FACTORY_FACTORY" }]);
    assert.equal(checkpoint.noteInputs(frm), true);
    const initialWrite = await checkpoint.flush(frm);
    assert.equal(initialWrite.ok, true, JSON.stringify(initialWrite.error));
    assert.equal(await edit.cancelEditing(frm), true);
    assert.equal(harness.offcut.pendingAssignments(frm).length, 0);
    assert.equal(edit.isEditing(frm), false);
    assert.equal(harness.officialSaves.length, 0);
    const [saved] = await costRecords(harness, frm);
    assert.ok(saved);
    for (let cycle = 0; cycle < 3; cycle += 1) {
        const messageCount = harness.messages.length;
        assert.equal(await edit.startEditing(frm), false);
        assert.equal(harness.messages.length, messageCount, "the recovery dialog must remain unobstructed");
        await harness.dialogs.at(-1).click("continue");
        assert.equal(edit.isEditing(frm), true);
        assert.equal(frm.doc.pieces[0].__almdina_pending_price_raw, "15");
        assert.equal(harness.offcut.pendingAssignments(frm)[0].piece_instance_id, "OFF-1");
        assert.equal(await edit.cancelEditing(frm), true);
        assert.equal((await costRecords(harness, frm))[0].draft_id, saved.draft_id);
    }
    const messageCount = harness.messages.length;
    assert.equal(await edit.startEditing(frm), false);
    assert.equal(harness.messages.length, messageCount, "draft deletion must remain accessible");
    await harness.dialogs.at(-1).click("delete");
    await confirms.at(-1).yes();
    assert.equal((await costRecords(harness, frm)).length, 0);
    assert.equal(await edit.startEditing(frm), true);
    stagePrice(frm, "29");
    assert.equal(checkpoint.noteInputs(frm), true);
    const freshWrite = await checkpoint.flush(frm);
    assert.equal(freshWrite.ok, true, JSON.stringify(freshWrite.error));
    const [fresh] = await costRecords(harness, frm);
    assert.notEqual(fresh.draft_id, saved.draft_id);
    assert.equal(fresh.recovery_revision, 1);
}

async function testDeleteWithQueuedCheckpoint() {
    const harness = createHarness(true);
    const { checkpoint, edit, confirms } = harness;
    const frm = harness.makeForm();
    await edit.startEditing(frm);
    stagePrice(frm, "15");
    checkpoint.noteInputs(frm);
    const first = await checkpoint.flush(frm);
    assert.equal(first.ok, true);
    const dialog = await checkpoint.initialize(frm);
    stagePrice(frm, "29");
    checkpoint.noteInputs(frm);
    const frameKey = "cost-recovery-checkpoint";
    const lateFrame = harness.frames.get(frameKey);
    assert.equal(typeof lateFrame, "function");
    await dialog.click("delete");
    harness.failWrites("quota_exceeded");
    await confirms.at(-1).yes();
    assert.equal(dialog.visible, true);
    assert.equal((await costRecords(harness, frm))[0].draft_id, first.value.draft_id);
    assert.equal(harness.frames.get(frameKey), lateFrame);
    harness.failWrites(null);

    await dialog.click("delete");
    await confirms.at(-1).yes();
    assert.equal(harness.frames.has(frameKey), false);
    lateFrame();
    await settle();
    assert.equal((await costRecords(harness, frm)).length, 0);
    assert.equal(dialog.visible, false);
    assert.equal(harness.metrics.backdropCount, 0);
}

async function testDeletePreservesNewerRevision() {
    const harness = createHarness(true);
    const { checkpoint, edit } = harness;
    const frm = harness.makeForm();
    await edit.startEditing(frm);
    stagePrice(frm, "15");
    checkpoint.noteInputs(frm);
    await checkpoint.flush(frm);
    const dialog = await checkpoint.initialize(frm);
    stagePrice(frm, "29");
    checkpoint.noteInputs(frm);
    const gate = harness.holdNextWrite();
    const write = checkpoint.flush(frm);
    await gate.started.promise;
    await dialog.click("delete");
    const deletion = harness.confirms.at(-1).yes();
    assert.equal((await costRecords(harness, frm)).length, 1, "delete waits for the in-flight checkpoint");
    gate.resume.resolve();
    assert.equal((await write).ok, true);
    await deletion;
    const [newer] = await costRecords(harness, frm);
    assert.equal(newer.recovery_revision, 2);
    assert.equal(newer.payload.cost_workspace_draft.manual_prices[0].raw_value, "29");
    assert.equal(dialog.visible, true, "the displayed revision no longer passes CAS");
    assert.ok(dialog.buttons.every(button => !button.disabled));
}

async function testDeletePreservesDifferentSession() {
    const harness = createHarness(true);
    const { checkpoint, edit, integratedRepo: repo } = harness;
    const frm = harness.makeForm();
    await edit.startEditing(frm);
    stagePrice(frm, "15");
    checkpoint.noteInputs(frm);
    await edit.cancelEditing(frm);
    const [old] = await costRecords(harness, frm);
    const identity = harness.recovery.LocalCheckpoint.recoveryIdentity(old.draft_id);
    await repo.delete({ ...identity, target_name: frm.doc.name }, old.recovery_revision, null);
    assert.equal(await edit.startEditing(frm), true);
    stagePrice(frm, "29");
    checkpoint.noteInputs(frm);

    // A separate tab publishes a different draft while this new session has a queued write.
    const inserted = await repo.write({
        ...old, ...identity, draft_id: crypto.randomUUID(),
        recovery_revision: 1, expected_recovery_revision: 0,
    });
    assert.equal(inserted.ok, true);
    const dialog = await checkpoint.initialize(frm);
    await dialog.click("delete");
    await harness.confirms.at(-1).yes();
    assert.equal(harness.frames.has("cost-recovery-checkpoint"), true);
    const write = await checkpoint.flush(frm);
    assert.equal(write.ok, true);
    assert.equal(write.value.payload.cost_workspace_draft.manual_prices[0].raw_value, "29");
    assert.notEqual(write.value.draft_id, inserted.value.draft_id);
    assert.equal(write.value.recovery_revision, 1);
}

async function testCancelCheckpointFailureRequiresConsent() {
    const harness = createHarness(true);
    const { checkpoint, edit, confirms } = harness;
    const frm = harness.makeForm();
    await edit.startEditing(frm);
    stagePrice(frm, "15");
    checkpoint.noteInputs(frm);
    await checkpoint.flush(frm);
    const [previous] = await costRecords(harness, frm);
    stagePrice(frm, "29");
    checkpoint.noteInputs(frm);
    harness.failWrites("quota_exceeded");
    harness.setLanguage("ar");
    const rejected = edit.cancelEditing(frm);
    for (let turn = 0; !confirms.length && turn < 100; turn += 1) await settle();
    assert.match(confirms[0].message, /تعذر حفظ أحدث التغييرات محليًا/);
    confirms[0].no();
    assert.equal(await rejected, false);
    assert.equal(edit.isEditing(frm), true);
    assert.equal(frm.doc.pieces[0].__almdina_pending_price_raw, "29");
    harness.setLanguage("en");
    const accepted = edit.cancelEditing(frm);
    for (let turn = 0; confirms.length < 2 && turn < 100; turn += 1) await settle();
    assert.match(confirms[1].message, /The latest changes could not be saved locally/);
    confirms[1].yes();
    assert.equal(await accepted, true);
    assert.equal(edit.isEditing(frm), false);
    assert.equal(frm.doc.pieces[0].__almdina_pending_price_raw, undefined);
    const [kept] = await costRecords(harness, frm);
    assert.equal(kept.payload_hash, previous.payload_hash);
    assert.equal(harness.officialSaves.length, 0);
}

async function testLegacyAndIndependentDrafts() {
    const harness = createHarness(true);
    const { checkpoint, edit, integratedRepo: repo, recovery } = harness;
    const { Projection } = recovery;
    const frm = harness.makeForm();
    await edit.startEditing(frm);
    stagePrice(frm, "15");
    checkpoint.noteInputs(frm);
    await edit.cancelEditing(frm);
    const [saved] = await costRecords(harness, frm);
    const payload = Projection.deserialize(saved.payload, "COST");
    const identity = recovery.LocalCheckpoint.recoveryIdentity(saved.draft_id);
    payload.cost_workspace_draft.manual_prices.push({
        kind: "clipped", piece_key: "OLD-CORNER", raw_value: "7", input_state: "modified",
    });
    const legacy = await repo.write({
        ...saved, ...identity, payload, expected_recovery_revision: saved.recovery_revision,
        recovery_revision: saved.recovery_revision + 1,
    });
    assert.equal(legacy.ok, true, JSON.stringify(legacy.error));
    const independent = [
        { draft_id: crypto.randomUUID(), dirty_scope: "DCO" },
        { draft_id: crypto.randomUUID(), dirty_scope: "PLAN" },
    ];
    for (const draft of independent) {
        const seeded = await repo.write({
            ...saved, ...identity, ...draft, recovery_revision: 1, expected_recovery_revision: 0,
            payload: Projection.createPayload({
                dco: payload.dco, dirtyScope: draft.dirty_scope,
                planWorkspaceDraft: draft.dirty_scope === "PLAN"
                    ? { projection_version: 1, baseline: { plan_name: "PLAN-1", normalized_settings_hash: "hash" },
                        draft: { kerf_mm: 3 } }
                    : null,
            }),
        });
        assert.equal(seeded.ok, true, JSON.stringify(seeded.error));
    }
    harness.setLanguage("ar");
    assert.equal(await edit.startEditing(frm), false);
    const dialog = harness.dialogs.at(-1);
    const html = dialog.options.fields[0].options;
    assert.match(html, /بعض المدخلات لم تعد مدعومة وستبقى في المسودة المحلية/);
    assert.doesNotMatch(html, /قص الزوايا|OLD-CORNER|Review cost differences/);
    await dialog.click("continue");
    assert.equal(frm.doc.pieces[0].__almdina_pending_price_raw, "15");
    assert.equal(frm.doc.pieces[0].__almdina_pending_price_edit, "special");
    assert.equal(await edit.saveEditing(frm), true);
    assert.deepEqual(harness.officialSaves[0].changes.special_prices, [{ piece_name: "ROW-1", unit_price_usd: 15 }]);
    const [kept] = await costRecords(harness, frm);
    const keptPrices = Projection.deserialize(kept.payload, "COST").cost_workspace_draft.manual_prices;
    assert.equal(keptPrices.length, 1);
    assert.equal(keptPrices[0].kind, "clipped");
    assert.equal(keptPrices[0].raw_value, "7");
    assert.equal(await edit.startEditing(frm), false);
    await harness.dialogs.at(-1).click("delete");
    await harness.confirms.at(-1).yes();
    assert.equal((await costRecords(harness, frm)).length, 0);
    for (const draft of independent) {
        const found = await repo.read({
            ...recovery.LocalCheckpoint.recoveryIdentity(draft.draft_id), target_name: frm.doc.name,
        });
        assert.equal(found.value?.dirty_scope, draft.dirty_scope);
    }
}

async function testSingleFlightAndModalLifecycle() {
    const harness = createHarness();
    const pending = deferred();
    harness.setDiscoverImplementation(() => pending.promise);
    const frm = harness.makeForm();
    const first = harness.checkpoint.initialize(frm);
    const second = harness.checkpoint.initialize(frm);
    assert.strictEqual(second, first, "concurrent initialize calls reuse the exact discovery Promise");
    assert.equal(harness.metrics.discoverCalls, 1, "concurrent initialize calls issue one IndexedDB discovery");
    pending.resolve({ ok: true, value: { records: [record()], rejected: [] } });
    const dialog = await first;
    assert.ok(dialog && dialog.visible);
    assert.equal(harness.dialogs.length, 1);
    assert.strictEqual(harness.checkpoint.initialize(frm), first, "an open modal keeps the same visit Promise");
    assert.equal(harness.metrics.discoverCalls, 1);
    assert.equal(harness.metrics.backdropCount, 1);

    // Model a host-driven hide: recovery must never call show() from hide.bs.modal.
    dialog.hide();
    assert.equal(harness.metrics.reentrantShows, 0, "onhide never re-enters Bootstrap show()");
    assert.equal(harness.metrics.backdropCount, 0, "the modal lifecycle leaves no backdrop behind");
    assert.equal(harness.checkpoint.hasPendingDecision(frm), false);
}

async function testRestoreActionLockFailureAndOfficialSave() {
    const harness = createHarness();
    const frm = harness.makeForm("DCO-RESTORE");
    const read = deferred();
    harness.setReadImplementation(() => read.promise);
    const dialog = await harness.checkpoint.initialize(frm);
    dialog.click("continue");
    dialog.click("continue");
    assert.equal(harness.metrics.readCalls, 1, "repeated Restore clicks start one operation");
    assert.ok(dialog.buttons.every((button) => button.disabled), "all recovery actions lock together");
    read.reject(new Error("IndexedDB read failed"));
    await settle();
    assert.ok(dialog.buttons.every((button) => !button.disabled), "restore failure re-enables every action");
    assert.equal(dialog.visible, true);

    harness.setReadImplementation(async (identity) => ({ ok: true, value: record(identity.draft_id) }));
    dialog.click("continue");
    await settle(20);
    assert.equal(harness.metrics.startCalls, 1, "restore starts one Cost edit session without circular blocking");
    assert.equal(harness.metrics.patchCalls, 1);
    assert.equal(harness.metrics.priceRestoreCalls, 1);
    assert.equal(dialog.visible, false);
    assert.equal(harness.metrics.backdropCount, 0);

    const attempt = await harness.checkpoint.prepareOfficialSave(frm);
    assert.equal(attempt.ok, true, "restored inputs can enter the formal Save pipeline");
    const result = await harness.checkpoint.finishOfficialSave(frm, attempt, {
        settings: true, special: [], clipped: [], offcut: false,
    });
    assert.equal(result.action, "delete", "confirmed formal Save cleans the proven local draft");
}

async function testDeleteCancelSuccessAndFailure() {
    const harness = createHarness();
    const frm = harness.makeForm("DCO-DELETE");
    const dialog = await harness.checkpoint.initialize(frm);
    dialog.click("delete");
    assert.equal(harness.confirms.length, 1);
    assert.ok(dialog.buttons.every((button) => button.disabled));
    harness.confirms[0].no();
    assert.ok(dialog.buttons.every((button) => !button.disabled), "cancel returns to the existing recovery modal");
    assert.equal(dialog.showCount, 1, "cancel does not reopen or duplicate the recovery modal");
    assert.equal(harness.metrics.backdropCount, 1);

    const deletion = deferred();
    harness.setDeleteImplementation(() => deletion.promise);
    dialog.click("delete");
    harness.confirms[1].yes();
    dialog.click("continue");
    assert.equal(harness.metrics.deleteCalls, 1, "delete and restore cannot run together");
    deletion.resolve({ ok: true, value: true });
    await settle();
    assert.equal(dialog.visible, false);
    assert.equal(harness.metrics.backdropCount, 0, "successful deletion closes modal and backdrop once");

    const failedHarness = createHarness();
    const failedForm = failedHarness.makeForm("DCO-DELETE-FAIL");
    failedHarness.setDeleteImplementation(async () => ({ ok: false, error: { code: "stale_revision" } }));
    const failedDialog = await failedHarness.checkpoint.initialize(failedForm);
    failedDialog.click("delete");
    failedHarness.confirms[0].yes();
    await settle();
    assert.equal(failedDialog.visible, true);
    assert.ok(failedDialog.buttons.every((button) => !button.disabled), "delete failure releases loading state");
    assert.equal(failedHarness.messages.length, 1);
}

async function testNavigationTabAndOldCallbackGuards() {
    const harness = createHarness();
    const firstDiscovery = deferred();
    harness.setDiscoverImplementation(() => firstDiscovery.promise);
    const frm = harness.makeForm("DCO-OLD");
    const pending = harness.checkpoint.initialize(frm);
    harness.setActiveTab("results_tab");
    firstDiscovery.resolve({ ok: true, value: { records: [record("old")], rejected: [] } });
    assert.equal(await pending, null, "leaving Cost during IndexedDB discovery suppresses the stale modal");
    assert.equal(harness.dialogs.length, 0);

    harness.setActiveTab("cost_tab");
    harness.setDiscoverImplementation(async () => ({ ok: true, value: { records: [record("return")], rejected: [] } }));
    const returned = await harness.checkpoint.initialize(frm);
    assert.ok(returned.visible, "returning to Cost starts a fresh discovery");
    await harness.checkpoint.suspend(frm);
    assert.equal(returned.visible, false, "leaving the order closes the presentation without deleting its draft");
    frm.generation += 1;
    const revisited = await harness.checkpoint.initialize(frm);
    assert.ok(revisited.visible, "revisiting the same order in a new generation offers recovery again");
    assert.equal(harness.metrics.deleteCalls, 0);

    const staleHarness = createHarness();
    const oldRequest = deferred();
    const newRequest = deferred();
    let requestNumber = 0;
    staleHarness.setDiscoverImplementation(() => (++requestNumber === 1 ? oldRequest.promise : newRequest.promise));
    const reusedForm = staleHarness.makeForm("DCO-A");
    const oldPromise = staleHarness.checkpoint.initialize(reusedForm);
    staleHarness.runCleanup(reusedForm);
    reusedForm.doc.name = "DCO-B";
    reusedForm.generation += 1;
    const newPromise = staleHarness.checkpoint.initialize(reusedForm);
    newRequest.resolve({ ok: true, value: { records: [record("new")], rejected: [] } });
    const newDialog = await newPromise;
    oldRequest.resolve({ ok: true, value: { records: [record("old")], rejected: [] } });
    await oldPromise;
    assert.equal(staleHarness.dialogs.length, 1, "an old callback cannot create a second modal");
    assert.equal(newDialog.visible, true, "an old callback cannot close the newer document modal");
    assert.equal(newDialog.options.fields[0].options.includes("DCO-B"), true);
}

async function testPermissionConflictAndActionNavigationGuards() {
    const denied = createHarness();
    denied.setViewCosts(false);
    const deniedForm = denied.makeForm("DCO-DENIED");
    assert.equal(await denied.checkpoint.initialize(deniedForm), null);
    assert.equal(denied.metrics.discoverCalls, 0, "discovery does not reveal cost drafts without view_costs");

    const conflict = createHarness();
    conflict.setApplyPlanImplementation(() => ({
        blocked: true,
        code: "cost_conflict",
        conflicts: [{ code: "cost_settings" }],
        prices: [],
    }));
    const conflictForm = conflict.makeForm("DCO-CONFLICT");
    const conflictDialog = await conflict.checkpoint.initialize(conflictForm);
    conflictDialog.click("continue");
    await settle(20);
    assert.equal(conflict.metrics.startCalls, 0, "conflicts are rendered before a Cost edit session starts");
    assert.equal(conflictDialog.visible, true);
    assert.ok(conflictDialog.buttons.every((button) => !button.disabled));

    const staleAction = createHarness();
    const read = deferred();
    staleAction.setReadImplementation(() => read.promise);
    const actionForm = staleAction.makeForm("DCO-ACTION");
    const actionDialog = await staleAction.checkpoint.initialize(actionForm);
    actionDialog.click("continue");
    staleAction.runCleanup(actionForm);
    actionForm.doc.name = "DCO-NEXT";
    actionForm.generation += 1;
    read.resolve({ ok: true, value: record("cost-draft-1") });
    await settle();
    assert.equal(staleAction.metrics.startCalls, 0);
    assert.equal(staleAction.metrics.patchCalls, 0, "a callback from an old visit cannot apply prices to another order");

    const revoked = createHarness();
    const revokedRead = deferred();
    revoked.setReadImplementation(() => revokedRead.promise);
    const revokedForm = revoked.makeForm("DCO-REVOKED");
    const revokedDialog = await revoked.checkpoint.initialize(revokedForm);
    revokedDialog.click("continue");
    revoked.setViewCosts(false);
    revokedRead.resolve({ ok: true, value: record("cost-draft-1") });
    await settle();
    assert.equal(revoked.metrics.startCalls, 0);
    assert.equal(revoked.metrics.patchCalls, 0, "permission revocation invalidates an in-flight restore");

    const actorChanged = createHarness();
    const actorDiscovery = deferred();
    actorChanged.setDiscoverImplementation(() => actorDiscovery.promise);
    const actorForm = actorChanged.makeForm("DCO-ACTOR");
    const actorPromise = actorChanged.checkpoint.initialize(actorForm);
    actorChanged.setUser("another-user@example.test");
    actorDiscovery.resolve({ ok: true, value: { records: [record("actor")], rejected: [] } });
    assert.equal(await actorPromise, null, "user/site ownership is rechecked after asynchronous discovery");
    assert.equal(actorChanged.dialogs.length, 0);
}

(async () => {
    await testCancelDeleteStartsFreshCheckpoint();
    await testDeleteWithQueuedCheckpoint();
    await testDeletePreservesNewerRevision();
    await testDeletePreservesDifferentSession();
    await testCancelCheckpointFailureRequiresConsent();
    await testLegacyAndIndependentDrafts();
    await testSingleFlightAndModalLifecycle();
    await testRestoreActionLockFailureAndOfficialSave();
    await testDeleteCancelSuccessAndFailure();
    await testNavigationTabAndOldCallbackGuards();
    await testPermissionConflictAndActionNavigationGuards();
    console.log("DCO cost recovery lifecycle regression passed");
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
