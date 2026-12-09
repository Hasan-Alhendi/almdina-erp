"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");

const childMetadata = JSON.parse(fs.readFileSync(path.resolve(__dirname,
    "../../almdina_erp/doctype/door_cutting_order_detail/door_cutting_order_detail.json"), "utf8"));
const headerMetadata = JSON.parse(fs.readFileSync(path.resolve(__dirname,
    "../../almdina_erp/doctype/door_cutting_order/door_cutting_order.json"), "utf8"));
const childFields = new Map(childMetadata.fields.map(df => [df.fieldname, structuredClone(df)]));
const headerFields = new Map(headerMetadata.fields.map(df => [df.fieldname, structuredClone(df)]));
let fieldOverrides = new Map();
let mutateDerivedModel = null;

const handlers = {};
const windowListeners = new Map();
const cleanups = new WeakMap();
const dialogs = [];
const writes = [];
const scriptEvents = [];
const checkpointFrames = new WeakMap();
let selectedRecord = null;
let permission = true;
let officialSaves = 0;
let deletes = 0;
let coordinatorStarts = 0;
let coordinatorCancels = 0;
let confirmCallbacks = null;
let latestServerDocument = null;
let clipboardCopy = null;
let assignmentAllowsRecovery = true;
let pauseRemovalHook = null;
let pauseDerivedRebuild = null;
let recoveryDiscoveries = 0;
let serverDocumentReads = 0;
let capabilityRefreshes = 0;
const recoveryAlerts = [];

function makeDialog(options) {
    const markup = String(options.fields && options.fields[0] && options.fields[0].options || "");
    const buttonNames = ["continue", "delete", "dismiss"].filter((action) =>
        markup.includes(`data-edit-recovery-action="${action}"`)
    );
    const wrapper = {
        clickHandler: null,
        buttons: buttonNames.map((action) => ({
            disabled: action === "continue"
                && /data-edit-recovery-action="continue"[^>]*disabled="true"/.test(markup),
            dataset: { editRecoveryAction: action },
            closest(selector) {
                if (selector === "[data-draft-id]") return this.card;
                return null;
            },
            card: {
                dataset: { draftId: "draft-edit-1" },
                panel: null,
                querySelectorAll() { return []; },
                querySelector(selector) {
                    if (selector === '[data-edit-recovery-action="continue"]') {
                        return wrapper.buttons.find((item) => item.dataset.editRecoveryAction === "continue");
                    }
                    if (selector === "[data-edit-recovery-conflict]") return this.panel;
                    return null;
                },
                appendChild(panel) {
                    this.panel = panel;
                    wrapper.buttons.push({
                        disabled: false,
                        dataset: { editRecoveryAction: "copy" },
                        closest(selector) { return selector === "[data-draft-id]" ? this.card : null; },
                        card: this,
                    });
                },
                remove() { this.removed = true; },
            },
        })),
        addEventListener(name, callback) { if (name === "click") this.clickHandler = callback; },
        querySelectorAll() { return this.buttons; },
        querySelector() { return null; },
        fire(action) {
            const button = this.buttons.find((item) => item.dataset.editRecoveryAction === action);
            assert.ok(button, `missing ${action} button`);
            if (this.clickHandler) {
                this.clickHandler({ target: { closest: () => button } });
            }
        },
    };
    const dialog = {
        options,
        $wrapper: { get() { return wrapper; } },
        wrapper,
        hidden: false,
        show() {
            this.shown = true;
            this.hidden = false;
        },
        hide() {
            this.hidden = true;
            if (typeof this.onhide === "function") this.onhide();
        },
    };
    dialogs.push(dialog);
    return dialog;
}

const fakeWindow = {
    location: { host: "erp.example.test" },
    navigator: { clipboard: { async writeText(value) { clipboardCopy = value; } } },
    structuredClone,
    cur_frm: null,
    AlmdinaDoorCuttingFastEntry: {
        async render(frm) {
            if (mutateDerivedModel) mutateDerivedModel(frm);
            if (pauseDerivedRebuild) {
                pauseDerivedRebuild.started();
                await pauseDerivedRebuild.wait;
            }
        },
    },
    addEventListener(name, callback) { windowListeners.set(name, callback); },
    AlmdinaPermissions: {
        canDocument() { return permission; },
        async refresh() {
            capabilityRefreshes += 1;
            return { capabilities: { edit_order: permission } };
        },
    },
    AlmdinaOrderRevisionUX: {
        canOfferEditSession(frm) {
            return permission && !String(frm.doc.current_production_stage || "").trim();
        },
        isEditSessionActive(frm) { return Boolean(frm.coordinatorEditing); },
    },
};
const fakeDocument = {
    addEventListener() {},
    createElement() {
        return {
            attributes: {},
            setAttribute(name, value) { this.attributes[name] = value; },
            innerHTML: "",
        };
    },
};
const repository = {
    createIdentity() { return `local-id-${writes.length + 1}`; },
    async discover(scope) {
        recoveryDiscoveries += 1;
        repository.lastDiscovery = scope;
        return { ok: true, value: { records: selectedRecord ? [selectedRecord] : [], rejected: [] } };
    },
    async read() { return { ok: true, value: selectedRecord }; },
    async write(value) { writes.push(value); return { ok: true, value }; },
    async delete(identity, revision, attemptedAt) {
        repository.lastDelete = { identity, revision, attemptedAt };
        deletes += 1;
        return { ok: true, value: true };
    },
    async requestPersistence() { return false; },
    async hashCanonical(value) { return JSON.stringify(value); },
};

const documentTokens = new WeakMap();
const DocumentContext = {
    capture(frm) {
        let token = documentTokens.get(frm);
        if (!token) {
            token = { identity: `Door Cutting Order::${frm.doc.name}`, generation: 1 };
            documentTokens.set(frm, token);
        }
        return token;
    },
    isCurrent(frm, token) {
        const current = this.capture(frm);
        return current.identity === token.identity && current.generation === token.generation
            && fakeWindow.cur_frm === frm;
    },
    isSameDocument(frm, token) { return this.isCurrent(frm, token); },
    formIdentity(frm) { return `Door Cutting Order::${frm.doc.name}`; },
    registerCleanup(frm, key, cleanup) { cleanups.set(frm, { key, cleanup }); return true; },
    scheduleFrame(frm, key, callback) { checkpointFrames.set(frm, callback); },
};
fakeWindow.AlmdinaDocumentContext = DocumentContext;

const coordinatorStates = new WeakMap();
fakeWindow.AlmdinaDcoEditSessionCoordinator = {
    canStart(frm, kind) { return kind === "order" && !frm.coordinatorEditing && permission; },
    async start(frm, kind) {
        if (!this.canStart(frm, kind)) return false;
        frm.coordinatorEditing = true;
        frm.coordinatorGeneration = (frm.coordinatorGeneration || 0) + 1;
        coordinatorStarts += 1;
        coordinatorStates.set(frm, true);
        return true;
    },
    async cancel(frm, kind) {
        assert.equal(kind, "order");
        frm.coordinatorEditing = false;
        coordinatorCancels += 1;
        return true;
    },
        snapshot(frm) {
        return {
            sessionGeneration: frm.coordinatorGeneration || 0,
            phase: frm.coordinatorEditing ? "editing" : "idle",
            activeKind: frm.coordinatorEditing ? "order" : null,
        };
    },
    isSessionCurrent(frm, session) {
        return session.kind === "order"
            && frm.coordinatorEditing
            && session.sessionGeneration === frm.coordinatorGeneration
            && DocumentContext.isCurrent(frm, session.document);
    },
};

const fakeFrappe = {
    boot: { sitename: "erp.example.test" },
    session: { user: "operator@example.test" },
    utils: { copy_to_clipboard(value) { clipboardCopy = value; } },
    datetime: {},
    get_route() {
        const name = fakeWindow.cur_frm && fakeWindow.cur_frm.doc && fakeWindow.cur_frm.doc.name;
        return fakeFrappe.routeOverride || ["Form", "Door Cutting Order", name];
    },
    model: {
        clear_doc(doctype, name) {
            const doc = fakeWindow.cur_frm.doc;
            doc.pieces = doc.pieces.filter((row) => !(row.doctype === doctype && row.name === name));
            doc.pieces.forEach((row, index) => { row.idx = index + 1; });
            if (this.locals[doctype]) delete this.locals[doctype][name];
        },
        add_child(doc, doctype, fieldname) {
            doc[fieldname].push({ doctype, name: `new-row-${doc[fieldname].length + 1}`, __islocal: 1 });
            this.locals[doctype] = this.locals[doctype] || {};
            this.locals[doctype][doc[fieldname].at(-1).name] = doc[fieldname].at(-1);
            return doc[fieldname].at(-1);
        },
        locals: {},
    },
    ui: {
        Dialog: makeDialog,
        form: { on(doctype, events) { handlers[doctype] = { ...(handlers[doctype] || {}), ...events }; } },
    },
    meta: {
        get_docfield(doctype, fieldname) {
            const fields = doctype === "Door Cutting Order Detail" ? childFields : headerFields;
            const df = fields.get(fieldname);
            if (!df) return null;
            return fieldOverrides.has(fieldname) ? { ...df, ...fieldOverrides.get(fieldname) } : df;
        },
    },
    perm: {
        get_perm() { return fakeWindow.cur_frm.perm; },
    },
    async call(options) {
        if (options.method.endsWith(".get_order_lifecycle_context")) {
            capabilityRefreshes += 1;
            const doc = latestServerDocument || fakeWindow.cur_frm.doc;
            const eligible = doc.status === "Draft" && !doc.current_production_stage;
            assert.equal(options.args.order_name, doc.name);
            return { message: {
                order_name: doc.name, modified: doc.modified,
                edit_recovery_pre_dispatch: eligible,
                edit_recovery_eligible: eligible && permission && assignmentAllowsRecovery,
                edit_recovery_read_fields: { header: [...headerFields.keys()], piece: [...childFields.keys()] },
                edit_recovery_write_fields: { header: [...headerFields.keys()], piece: [...childFields.keys()] },
            } };
        }
        serverDocumentReads += 1;
        assert.equal(options.method, "frappe.client.get");
        assert.equal(options.args.doctype, "Door Cutting Order");
        assert.equal(options.args.name, fakeWindow.cur_frm.doc.name);
        return { message: latestServerDocument || fakeWindow.cur_frm.doc };
    },
    confirm(message, yes, no) { confirmCallbacks = { message, yes, no }; },
    show_alert(payload) { recoveryAlerts.push(payload); },
    msgprint(message) { fakeFrappe.lastMessage = message; },
};
fakeWindow.AlmdinaUi = {
    button(options = {}) {
        const attributes = Object.entries(options.attrs || {})
            .filter(([, value]) => value !== undefined && value !== null && value !== false)
            .map(([key, value]) => `${key}="${String(value)}"`)
            .join(" ");
        return `<button ${attributes}>${String(options.label || "")}</button>`;
    },
};

const context = vm.createContext({
    window: fakeWindow,
    document: fakeDocument,
    frappe: fakeFrappe,
    console,
    Object,
    Array,
    Set,
    Map,
    WeakMap,
    String,
    Number,
    Date,
    JSON,
    Promise,
    Blob,
    structuredClone,
    cint(value) { return Number.parseInt(value || 0, 10) || 0; },
    locals: {},
    __(message) {
        // This harness asserts an Arabic notice; exercise its actual catalog entry.
        const prefix = `${message},`;
        const entry = fs.readFileSync(path.resolve(__dirname, "../../translations/ar.csv"), "utf8")
            .split(/\r?\n/).find((line) => line.startsWith(prefix));
        const quoted = `"${message}",`;
        if (entry) return entry.slice(prefix.length);
        const translated = fs.readFileSync(path.resolve(__dirname, "../../translations/ar.csv"), "utf8")
            .split(/\r?\n/).find(line => line.startsWith(quoted));
        return translated ? translated.slice(quoted.length) : message;
    },
});
Object.defineProperty(context, "cur_frm", { get: () => fakeWindow.cur_frm });

function run(relative) {
    vm.runInContext(fs.readFileSync(path.resolve(__dirname, relative), "utf8"), context, {
        filename: path.basename(relative),
    });
}

run("fixtures/frappe_v16_17_5_field_display_status.js");
run("../../public/js/door_cutting_order/recovery/application/door_cutting_order_recovery_projection.js");
run("../../public/js/door_cutting_order/recovery/application/door_cutting_order_checkpoint_session.js");
run("../../public/js/door_cutting_order/recovery/application/door_cutting_order_new_recovery.js");
run("../../public/js/door_cutting_order/recovery/application/door_cutting_order_edit_recovery.js");
run("../../public/js/door_cutting_order/recovery/infrastructure/door_cutting_order_recovery_api.js");
fakeWindow.AlmdinaDcoRecovery.LocalDraftRepository = Object.freeze({ create: () => repository });
fakeWindow.AlmdinaDcoRecovery.LocalAssetRepository = Object.freeze({ create: () => ({}) });
run("../../public/js/door_cutting_order/recovery/presentation/door_cutting_order_local_checkpoint.js");

function makeRecord(overrides = {}) {
    const dco = fakeWindow.AlmdinaDcoRecovery.Projection.createDcoInput({
        customer: "LOCAL-CUSTOMER",
        order_notes: "restored notes",
        status: "not-restored",
        pieces: [
            { name: "EDIT-ROW-1", idx: 90, width_cm: 44, length_cm: 60, qty: 2, edge_break: 1, notes: "local notes", owner: "not-restored" },
            { name: "EDIT-ROW-2", idx: 91, width_cm: 82, length_cm: 90, qty: 1 },
        ],
    });
    return {
        schema_version: 2,
        draft_id: "draft-edit-1",
        mode: "EDIT",
        dirty_scope: "DCO",
        target_doctype: "Door Cutting Order",
        target_name: "DCO-EDIT-001",
        session_origin_modified: "2026-09-12 09:30:00.000000",
        expected_server_modified: "2026-09-12 09:30:00.000000",
        tab_session_id: "tab-edit-1",
        recovery_revision: 3,
        created_at: "2026-09-12T09:00:00.000Z",
        captured_at: "2026-09-12T09:20:00.000Z",
        official_save_state: "ACTIVE",
        official_save_attempted_at: null,
        payload_hash: "hash",
        payload: fakeWindow.AlmdinaDcoRecovery.Projection.createPayload({ dco, dirtyScope: "DCO" }),
        asset_refs: [],
        ...overrides,
    };
}

function form() {
    const frm = {
        doctype: "Door Cutting Order",
        doc: {
            doctype: "Door Cutting Order",
            name: "DCO-EDIT-001",
            modified: "2026-09-12 09:30:00.000000",
            docstatus: 0,
            status: "Draft",
            revision_state: "Current",
            production_path: "ROUTE-ONLY-BEFORE-DISPATCH",
            current_production_stage: null,
            customer: "SERVER-CUSTOMER",
            order_notes: "SERVER-NOTE",
            pieces: [
                { doctype: "Door Cutting Order Detail", name: "EDIT-ROW-1", idx: 1, width_cm: 10, edge_break: 0, notes: "server notes", owner: "server-1" },
                { doctype: "Door Cutting Order Detail", name: "EDIT-ROW-2", idx: 2, width_cm: 20, edge_break: 0, owner: "server-2" },
            ],
        },
        coordinatorEditing: false,
        perm: [{ read: 1, write: 1, create: 1 }, { read: 1, write: 0 }],
        dirtyState: false,
        is_new() { return false; },
        is_dirty() { return this.dirtyState; },
        get_field(fieldname) {
            return { get_status() {
                const df = fakeFrappe.meta.get_docfield("Door Cutting Order", fieldname);
                // Model a native control's own DocField instance; do not let
                // this test adapter mutate the shared metadata being audited.
                return fakeFrappe.perm.get_field_display_status(df && { ...df }, frm.doc, frm.perm);
            } };
        },
        add_child(fieldname) {
            return fakeFrappe.model.add_child(this.doc, "Door Cutting Order Detail", fieldname);
        },
        dirty() { this.dirtyState = true; },
        save() { officialSaves += 1; return Promise.resolve(); },
        refresh_fields() {},
        refresh_field() {},
        script_manager: { async trigger(event, doctype, name) {
            scriptEvents.push({ event, doctype, name });
            if (["pieces_add", "pieces_remove"].includes(event) && handlers["Door Cutting Order Detail"]
                && typeof handlers["Door Cutting Order Detail"][event] === "function") {
                handlers["Door Cutting Order Detail"][event](frm);
            }
            if (event === "pieces_remove" && pauseRemovalHook) {
                fakeFrappe.model.locals[doctype].UNRELATED_LOADED_DURING_HOOK = {
                    doctype,
                    name: "UNRELATED_LOADED_DURING_HOOK",
                    title: "must survive rollback",
                };
            }
            if (pauseRemovalHook && event === pauseRemovalHook.event) {
                pauseRemovalHook.started();
                await pauseRemovalHook.wait;
            }
        } },
    };
    fakeFrappe.model.locals["Door Cutting Order Detail"] = Object.fromEntries(
        frm.doc.pieces.map((row) => [row.name, row]),
    );
    frm.fields_dict = {
        pieces: {
            grid: {
                df: { fieldname: "pieces", options: "Door Cutting Order Detail" },
                perm: frm.perm,
                is_editable() { return false; },
                refresh() {},
            },
        },
    };
    return frm;
}

function currentToken(frm) {
    const old = DocumentContext.capture(frm);
    const next = { ...old, generation: old.generation + 1 };
    documentTokens.set(frm, next);
}

async function settle() {
    await new Promise(resolve => setImmediate(resolve));
}

function recoveryRecordFor(frm, rowValues = {}, headers = {}) {
    const source = structuredClone(frm.doc);
    Object.assign(source, headers);
    Object.assign(source.pieces[0], rowValues);
    const projection = fakeWindow.AlmdinaDcoRecovery.Projection;
    const payload = projection.createPayload({
        dco: projection.createDcoInput(source), dirtyScope: "DCO",
    });
    return makeRecord({
        target_name: frm.doc.name, payload,
        payload_hash: crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex"),
    });
}

function changedValue(df) {
    if (df.fieldtype === "Check") return 1;
    if (df.fieldtype === "Float" || df.fieldtype === "Int") return 2.5;
    if (df.fieldtype === "Select") return String(df.options).split("\n").filter(Boolean)[0];
    if (df.fieldtype === "Long Text") return JSON.stringify({ kind: "polygon", points: [[0, 0], [4, 0], [4, 5]] });
    return "Fixture custom input";
}

async function loaded(frm) {
    handlers["Door Cutting Order"].onload(frm);
    handlers["Door Cutting Order"].onload_post_render(frm);
    return fakeWindow.AlmdinaDcoRecovery.LocalCheckpoint.initializeEditForm(frm);
}

async function offerRecord(frm, record) {
    fakeWindow.cur_frm = frm;
    selectedRecord = record;
    latestServerDocument = null;
    permission = true;
    fakeFrappe.lastMessage = null;
    await loaded(frm);
    const dialog = dialogs.at(-1);
    assert.equal(dialog.shown, true);
    dialog.wrapper.fire("continue");
    await settle();
    return dialog;
}

async function assertAtomicRejection(frm, record, message) {
    const original = JSON.stringify(frm.doc);
    const originalRows = [...frm.doc.pieces];
    const originalList = frm.doc.pieces;
    const originalHash = record.payload_hash;
    const originalRevision = record.recovery_revision;
    const originalPayload = JSON.stringify(record.payload);
    const beforeWrites = writes.length;
    const beforeDeletes = deletes;
    await offerRecord(frm, record);
    const queued = checkpointFrames.get(frm);
    if (queued) { queued(); await settle(); }
    assert.equal(JSON.stringify(frm.doc), original, message);
    assert.equal(frm.doc.pieces, originalList, "failed hydration retains its original child table object");
    originalRows.forEach((row, index) => assert.equal(frm.doc.pieces[index], row));
    assert.equal(frm.dirtyState, false, "a rejected restore never reports partially restored input as dirty success");
    assert.equal(writes.length, beforeWrites, "rejected/rolled-back projection cannot replace its acknowledged source checkpoint");
    assert.equal(deletes, beforeDeletes, "a rejected restore retains the local draft");
    assert.equal(record.payload_hash, originalHash);
    assert.equal(record.recovery_revision, originalRevision);
    assert.equal(JSON.stringify(record.payload), originalPayload);
    assert.ok(fakeFrappe.lastMessage, "required input denial/mismatch must produce an explicit restore failure");
}

async function runNativeMetadataRegressions() {
    const projection = fakeWindow.AlmdinaDcoRecovery.Projection;
    const hidden = childMetadata.fields.filter(df => df.hidden && df.fieldname !== "special_shape_drawing_json" && projection.PIECE_FIELDS.includes(df.fieldname));
    assert.equal(hidden.length, 38, "this count audits the current child metadata rather than a handmade field sample");
    const failures = [];
    async function check(name, callback) {
        fieldOverrides = new Map();
        mutateDerivedModel = null;
        try {
            await callback();
            console.log(`PASS native metadata ${name}`);
        } catch (error) {
            failures.push({ name, error });
            console.error(`FAIL native metadata ${name}: ${error.message}`);
        } finally {
            fieldOverrides = new Map();
            mutateDerivedModel = null;
        }
    }
    for (const df of hidden) {
        await check(`authorized hidden ${df.fieldname} roundtrip`, async () => {
            const frm = form();
            const value = changedValue(df);
            const record = recoveryRecordFor(frm, { [df.fieldname]: value });
            const metadataBefore = JSON.stringify([...childFields]);
            const headerMetadataBefore = JSON.stringify([...headerFields]);
            const beforeWrites = writes.length;
            await offerRecord(frm, record);
            assert.equal(frm.doc.pieces[0][df.fieldname], value,
                "custom-owned source input cannot be silently skipped because its native storage field is hidden");
            assert.equal(JSON.stringify([...childFields]), metadataBefore, "restore must not mutate shared child metadata");
            assert.equal(JSON.stringify([...headerFields]), headerMetadataBefore, "restore must not mutate shared header metadata");
            const queued = checkpointFrames.get(frm);
            assert.equal(typeof queued, "function");
            queued();
            await settle();
            assert.ok(writes.length > beforeWrites, "the complete restored projection remains checkpointable");
            const captured = writes.at(-1).payload.dco.pieces.find(row => row.piece_key === "EDIT-ROW-1");
            assert.equal(captured[df.fieldname], value, "the next acknowledged checkpoint retains the restored source value");
        });
        await check(`denied hidden ${df.fieldname} is atomic`, async () => {
            const frm = form();
            fieldOverrides.set(df.fieldname, { permlevel: 1 });
            const record = recoveryRecordFor(frm, { width_cm: 44, [df.fieldname]: changedValue(df) }, { customer: "LOCAL-CUSTOMER" });
            await assertAtomicRejection(frm, record,
                "permission denial for a required changed input cannot leave other headers/rows partially restored");
        });
    }
    for (const denial of ["read_only", "disabled", "is_virtual", "set_only_once", "hidden_due_to_dependency"]) {
        await check(`${denial} remains authoritative`, async () => {
            const frm = form();
            fieldOverrides.set("extra_liner", { [denial]: 1 });
            await assertAtomicRejection(frm, recoveryRecordFor(frm, { width_cm: 44, extra_liner: 1 }),
                "custom input visibility must not bypass actual current write restrictions");
        });
    }
    await check("unchanged readonly baseline remains eligible", async () => {
        const frm = form();
        frm.doc.pieces[0].extra_liner = 1;
        fieldOverrides.set("extra_liner", { read_only: 1 });
        await offerRecord(frm, recoveryRecordFor(frm, { extra_liner: 1, width_cm: 44 }));
        assert.equal(frm.doc.pieces[0].extra_liner, 1);
        assert.equal(frm.doc.pieces[0].width_cm, 44,
            "an unchanged current readonly value does not prevent restoration of authorized changes");
        assert.equal(frm.dirtyState, true);
    });
    await check("denied new row is rejected before child insertion", async () => {
        const frm = form();
        fieldOverrides.set("extra_liner", { permlevel: 1 });
        const record = recoveryRecordFor(frm, { width_cm: 44 });
        record.payload.dco.pieces.push({
            piece_key: "b2345678-1234-4123-8123-123456789abc",
            piece_type: "Regular", width_cm: 50, length_cm: 90, qty: 1, extra_liner: 1,
        });
        record.payload_hash = crypto.createHash("sha256").update(JSON.stringify(record.payload)).digest("hex");
        const beforeEvents = scriptEvents.length;
        await assertAtomicRejection(frm, record, "a prospective denied child input cannot cause partial row creation");
        assert.equal(scriptEvents.slice(beforeEvents).filter(event => event.event === "pieces_add").length, 0,
            "new child field permission is checked before native insertion hooks");
    });
    await check("derived UI source mismatch rolls back before checkpoint", async () => {
        const frm = form();
        mutateDerivedModel = target => { target.doc.pieces[0].width_cm = 777; };
        await assertAtomicRejection(frm, recoveryRecordFor(frm, { width_cm: 44 }, { customer: "LOCAL-CUSTOMER" }),
            "derived UI cannot silently change recovered source input and publish that lossy model as success");
    });
    await check("financial and calculated values stay excluded", async () => {
        const frm = form();
        frm.doc.pieces[0].extra_liner_unit_price_usd = 9;
        frm.doc.pieces[0].cut_width_cm = 8;
        const record = recoveryRecordFor(frm, { width_cm: 44, extra_liner_unit_price_usd: 999, cut_width_cm: 999 });
        assert.equal(Object.hasOwn(record.payload.dco.pieces[0], "extra_liner_unit_price_usd"), false);
        assert.equal(Object.hasOwn(record.payload.dco.pieces[0], "cut_width_cm"), false);
        await offerRecord(frm, record);
        assert.equal(frm.doc.pieces[0].width_cm, 44);
        assert.equal(frm.doc.pieces[0].extra_liner_unit_price_usd, 9);
        assert.equal(frm.doc.pieces[0].cut_width_cm, 8);
    });
    await check("the independently saved drawing stays canonical", async () => {
        const frm = form();
        frm.doc.pieces[0].special_shape_drawing_json = '{"notes":"official drawing"}';
        await offerRecord(frm, recoveryRecordFor(frm, {
            width_cm: 44,
            special_shape_drawing_json: '{"notes":"obsolete local drawing"}',
        }));
        assert.equal(frm.doc.pieces[0].width_cm, 44);
        assert.equal(frm.doc.pieces[0].special_shape_drawing_json, '{"notes":"official drawing"}');
    });
    if (failures.length) throw new AggregateError(failures.map(item => item.error),
        `${failures.length} native-metadata recovery regressions failed: ${failures.map(item => item.name).join("; ")}`);
}

async function runSaveFences() {
    const owner = fakeWindow.AlmdinaDcoRecovery.LocalCheckpoint;
    const events = handlers["Door Cutting Order"];
    const origin = "2026-09-12 09:30:00.000000";
    const next = "2026-09-12 10:30:00.000000";
    for (const scenario of ["unknown", "checkpoint", "official", "newer-local"]) {
        const frm = form();
        let sentRevision;
        const baselineDeletes = deletes;
        frm.save = async (_action, callback) => {
            fakeFrappe.validated = true;
            await events.before_save(frm);
            assert.equal(fakeFrappe.validated, true);
            sentRevision = owner.snapshot(frm).saved_revision;
            if (scenario === "unknown") {
                // Native Frappe can settle and even emit the hook without a response document.
                await events.after_save(frm);
                callback({});
                return;
            }
            const official = structuredClone(frm.doc);
            official.modified = next;
            frm.doc.modified = next;
            frm.dirtyState = false;
            if (scenario === "newer-local") {
                frm.doc.order_notes = "A later local input";
                frm.dirtyState = true;
                owner.markDirty(frm);
                await owner.flush(frm);
            }
            callback({ docs: [official] });
            await events.after_save(frm);
        };
        await offerRecord(frm, makeRecord());
        await owner.flush(frm);
        frm.__almdina_preserve_edit_session_after_save = scenario === "checkpoint" || scenario === "unknown";
        await frm.save();
        const snapshot = owner.snapshot(frm);
        if (scenario === "official") {
            assert.equal(deletes, baselineDeletes + 1);
            assert.equal(repository.lastDelete.revision, sentRevision);
            assert.equal(snapshot, null);
        } else {
            assert.equal(deletes, baselineDeletes);
            assert.equal(snapshot.session_origin_modified, origin);
            assert.equal(snapshot.expected_server_modified, scenario === "checkpoint" ? next : origin);
            if (scenario === "checkpoint") {
                assert.equal(writes.at(-1).expected_server_modified, next);
                assert.equal(writes.at(-1).payload.dco.order_notes, "restored notes");
            }
            if (scenario === "unknown") {
                assert.equal(snapshot.saved_revision, sentRevision);
                assert.equal(frm.dirtyState, true);
            }
            if (scenario === "newer-local") {
                assert.ok(snapshot.saved_revision > sentRevision);
                assert.equal(writes.at(-1).payload.dco.order_notes, "A later local input");
            }
        }
    }
}

async function runOfficialVersionRestore() {
    const owner = fakeWindow.AlmdinaDcoRecovery.LocalCheckpoint;
    const events = handlers["Door Cutting Order"];
    const origin = "2026-09-12 09:30:00.000000";
    const newer = "2026-09-12 10:00:00.000000";
    const savedModified = "2026-09-12 11:00:00.000000";

    const unchanged = form();
    fakeWindow.cur_frm = unchanged;
    latestServerDocument = null;
    selectedRecord = makeRecord();
    const savesBeforeUnchanged = officialSaves;
    await loaded(unchanged);
    const unchangedHtml = dialogs.at(-1).options.fields[0].options;
    assert.match(unchangedHtml, /استعادة التعديلات/);
    assert.match(unchangedHtml, /حذف المسودة/);
    assert.doesNotMatch(unchangedHtml, /مراجعة فروقات المسودة/);
    dialogs.at(-1).wrapper.fire("continue");
    await settle();
    assert.equal(unchanged.doc.customer, "LOCAL-CUSTOMER");
    assert.equal(unchanged.doc.modified, origin, "an unchanged server order keeps its modified token");
    assert.equal(unchanged.dirtyState, true);
    assert.equal(officialSaves, savesBeforeUnchanged, "restore does not save officially");
    assert.equal(owner.snapshot(unchanged).expected_server_modified, origin);

    const otherUser = form();
    fakeWindow.cur_frm = otherUser;
    selectedRecord = makeRecord();
    latestServerDocument = {
        ...structuredClone(otherUser.doc),
        modified: newer,
        customer: "SERVER-OTHER-CUSTOMER",
        production_path: "ROUTE-FROM-OTHER",
        pieces: otherUser.doc.pieces.map((row) => ({ ...row, width_cm: 77 })),
    };
    const startsBeforeOther = coordinatorStarts;
    const deletesBeforeOther = deletes;
    const savesBeforeOther = officialSaves;
    await loaded(otherUser);
    const otherHtml = dialogs.at(-1).options.fields[0].options;
    assert.match(otherHtml, /استعادة التعديلات/);
    assert.match(otherHtml, /حذف المسودة/);
    assert.doesNotMatch(otherHtml, /مراجعة فروقات المسودة/);
    assert.doesNotMatch(otherHtml, /data-edit-recovery-action="copy"/);
    dialogs.at(-1).wrapper.fire("continue");
    await settle();
    assert.equal(coordinatorStarts, startsBeforeOther + 1, "a newer server order still enters edit mode");
    assert.equal(otherUser.doc.customer, "LOCAL-CUSTOMER", "the local draft wins a field another user changed");
    assert.equal(otherUser.doc.pieces.map((row) => row.width_cm).join(","), "44,82");
    assert.equal(otherUser.doc.modified, newer, "the edit session is based on the current official modified token");
    assert.equal(otherUser.doc.production_path, "ROUTE-FROM-OTHER", "fields outside the recovery allowlist stay official");
    assert.equal(otherUser.doc.status, "Draft");
    assert.equal(otherUser.doc.pieces[0].owner, "server-1");
    assert.equal(otherUser.dirtyState, true);
    assert.equal(officialSaves, savesBeforeOther);
    assert.equal(deletes, deletesBeforeOther, "restore keeps the local draft until an explicit save or delete");
    assert.equal(owner.snapshot(otherUser).session_origin_modified, origin);
    assert.equal(owner.snapshot(otherUser).expected_server_modified, newer);
    latestServerDocument = null;

    const doors = form();
    const surviving = doors.doc.pieces[1];
    fakeWindow.cur_frm = doors;
    selectedRecord = makeRecord();
    latestServerDocument = {
        ...structuredClone(doors.doc),
        modified: newer,
        customer: "SERVER-DOOR-EDITOR",
        pieces: [
            {
                ...surviving,
                width_cm: 99,
                owner: "other-owner",
                special_shape_drawing_json: "{\"notes\":\"official drawing\"}",
            },
            { doctype: "Door Cutting Order Detail", name: "EDIT-ROW-NEW", idx: 2, width_cm: 5, owner: "other-user" },
        ],
    };
    await loaded(doors);
    dialogs.at(-1).wrapper.fire("continue");
    await settle();
    assert.deepEqual(doors.doc.pieces.map((row) => row.name), ["new-row-2", "EDIT-ROW-2"],
        "the draft row set is restored without duplicating the other user's added door");
    assert.equal(doors.doc.pieces[1], surviving, "a door that still exists keeps its row object");
    assert.equal(doors.doc.pieces[0].width_cm, 44, "a door deleted on the server is restored from the draft");
    assert.equal(doors.doc.pieces[1].width_cm, 82, "the draft value wins the same door field");
    assert.equal(doors.doc.pieces[1].owner, "other-owner");
    assert.equal(doors.doc.pieces[1].special_shape_drawing_json, "{\"notes\":\"official drawing\"}");
    assert.equal(doors.doc.pieces.filter((row) => row.name === "EDIT-ROW-NEW").length, 0);
    assert.equal(doors.doc.pieces.filter((row) => row.name === "EDIT-ROW-2").length, 1);
    assert.equal(doors.doc.customer, "LOCAL-CUSTOMER");
    assert.equal(officialSaves, savesBeforeOther);
    latestServerDocument = null;

    const timestampOnly = form();
    fakeWindow.cur_frm = timestampOnly;
    selectedRecord = makeRecord();
    latestServerDocument = {
        ...structuredClone(timestampOnly.doc),
        modified: newer,
    };
    await loaded(timestampOnly);
    assert.doesNotMatch(dialogs.at(-1).options.fields[0].options, /مراجعة فروقات المسودة/);
    dialogs.at(-1).wrapper.fire("continue");
    await settle();
    assert.equal(timestampOnly.doc.modified, newer);
    assert.equal(timestampOnly.doc.customer, "LOCAL-CUSTOMER");
    assert.equal(timestampOnly.doc.pieces.map((row) => row.width_cm).join(","), "44,82");
    assert.equal(timestampOnly.dirtyState, true);
    assert.equal(officialSaves, savesBeforeOther);
    latestServerDocument = null;

    const discard = form();
    discard.doc.modified = newer;
    discard.doc.customer = "SERVER-LATEST";
    discard.doc.pieces[0].width_cm = 77;
    fakeWindow.cur_frm = discard;
    latestServerDocument = null;
    selectedRecord = makeRecord();
    const savesBeforeDiscard = officialSaves;
    const deletesBeforeDiscard = deletes;
    await loaded(discard);
    assert.match(dialogs.at(-1).options.fields[0].options, /استعادة التعديلات/);
    assert.doesNotMatch(dialogs.at(-1).options.fields[0].options, /مراجعة فروقات المسودة/);
    dialogs.at(-1).wrapper.fire("delete");
    await confirmCallbacks.yes();
    await settle();
    assert.equal(deletes, deletesBeforeDiscard + 1);
    assert.equal(discard.doc.customer, "SERVER-LATEST", "deleting the draft leaves the current official inputs");
    assert.equal(discard.doc.pieces[0].width_cm, 77);
    assert.equal(discard.doc.modified, newer);
    assert.equal(officialSaves, savesBeforeDiscard);
    assert.equal(discard.dirtyState, false);

    const persisted = form();
    fakeWindow.cur_frm = persisted;
    selectedRecord = makeRecord();
    latestServerDocument = {
        ...structuredClone(persisted.doc),
        modified: newer,
        customer: "SERVER-BEFORE-SAVE",
    };
    persisted.save = async (_action, callback) => {
        fakeFrappe.validated = true;
        await events.before_save(persisted);
        assert.equal(fakeFrappe.validated, true, "explicit Save is allowed against the adopted official version");
        const official = structuredClone(persisted.doc);
        official.modified = savedModified;
        persisted.doc.modified = savedModified;
        persisted.dirtyState = false;
        callback({ docs: [official] });
        await events.after_save(persisted);
    };
    const deletesBeforeSave = deletes;
    await loaded(persisted);
    dialogs.at(-1).wrapper.fire("continue");
    await settle();
    assert.equal(persisted.doc.customer, "LOCAL-CUSTOMER");
    assert.equal(persisted.doc.modified, newer);
    await persisted.save();
    assert.equal(deletes, deletesBeforeSave + 1, "an acknowledged official Save removes the restored draft");
    assert.equal(owner.snapshot(persisted), null);
    latestServerDocument = null;

    const cancelled = form();
    fakeWindow.cur_frm = cancelled;
    selectedRecord = makeRecord();
    latestServerDocument = {
        ...structuredClone(cancelled.doc),
        modified: newer,
        customer: "SERVER-BEFORE-CANCEL",
    };
    const deletesBeforeCancel = deletes;
    const draftPayload = JSON.stringify(selectedRecord.payload);
    await loaded(cancelled);
    dialogs.at(-1).wrapper.fire("continue");
    await settle();
    assert.equal(await owner.beforeEditCancel(cancelled), true);
    assert.equal(deletes, deletesBeforeCancel, "cancel keeps the local draft");
    assert.equal(owner.snapshot(cancelled), null, "cancel releases only the in-memory edit session");
    assert.equal(JSON.stringify(selectedRecord.payload), draftPayload, "cancel does not replace the stored draft payload");
    assert.equal(writes.at(-1).payload.dco.customer, "LOCAL-CUSTOMER");
    assert.equal(writes.at(-1).expected_server_modified, newer);
    latestServerDocument = null;

    const offline = form();
    fakeWindow.cur_frm = offline;
    selectedRecord = makeRecord();
    latestServerDocument = {
        ...structuredClone(offline.doc),
        modified: newer,
        customer: "SERVER-BEFORE-OFFLINE",
    };
    const originalWrite = repository.write;
    repository.write = async () => ({ ok: false, error: { code: "storage_failure", message: "offline" } });
    const deletesBeforeOffline = deletes;
    const savesBeforeOffline = officialSaves;
    await loaded(offline);
    dialogs.at(-1).wrapper.fire("continue");
    await settle();
    const queued = checkpointFrames.get(offline);
    assert.equal(typeof queued, "function");
    queued();
    await settle();
    assert.equal(offline.doc.customer, "LOCAL-CUSTOMER", "a failed local flush keeps the restored inputs on the form");
    assert.equal(offline.dirtyState, true);
    assert.equal(deletes, deletesBeforeOffline);
    assert.equal(officialSaves, savesBeforeOffline);
    assert.equal(selectedRecord.payload.dco.customer, "LOCAL-CUSTOMER");
    repository.write = originalWrite;
    latestServerDocument = null;

    const dialogsBeforeEmpty = dialogs.length;
    selectedRecord = null;
    const empty = form();
    fakeWindow.cur_frm = empty;
    await loaded(empty);
    assert.equal(dialogs.length, dialogsBeforeEmpty, "no local draft means no recovery dialog");

    const dialogsBeforeInvalid = dialogs.length;
    selectedRecord = makeRecord({ target_name: "DCO-OTHER-USER" });
    const foreign = form();
    fakeWindow.cur_frm = foreign;
    await loaded(foreign);
    assert.equal(dialogs.length, dialogsBeforeInvalid, "a draft for another order is not offered");
    assert.equal(foreign.doc.customer, "SERVER-CUSTOMER");
    selectedRecord = makeRecord({ mode: "NEW", expected_server_modified: null, session_origin_modified: null });
    const malformed = form();
    fakeWindow.cur_frm = malformed;
    await loaded(malformed);
    assert.equal(dialogs.length, dialogsBeforeInvalid, "an invalid edit draft is refused");
    assert.equal(malformed.doc.customer, "SERVER-CUSTOMER");

    const checkpointSource = fs.readFileSync(path.resolve(__dirname,
        "../../public/js/door_cutting_order/recovery/presentation/door_cutting_order_local_checkpoint.js"), "utf8");
    const costSource = fs.readFileSync(path.resolve(__dirname,
        "../../public/js/door_cutting_order/recovery/presentation/door_cutting_order_cost_checkpoint.js"), "utf8");
    const newSource = fs.readFileSync(path.resolve(__dirname,
        "../../public/js/door_cutting_order/recovery/application/door_cutting_order_new_recovery.js"), "utf8");
    assert.match(checkpointSource, /Continue the order/);
    assert.doesNotMatch(checkpointSource, /Review draft differences/);
    assert.match(costSource, /Server version conflict/);
    assert.match(newSource, /function hydrate/);
    selectedRecord = makeRecord();
    latestServerDocument = null;
}

(async () => {
    await runNativeMetadataRegressions();
    selectedRecord = makeRecord();
    const frm = form();
    fakeWindow.cur_frm = frm;
    const startsBeforeRestore = coordinatorStarts;
    await loaded(frm);
    assert.equal(repository.lastDiscovery.site, "erp.example.test");
    assert.equal(repository.lastDiscovery.user, "operator@example.test");
    assert.equal(repository.lastDiscovery.target_name, "DCO-EDIT-001");
    assert.equal(repository.lastDiscovery.mode, "EDIT");
    assert.equal(dialogs.at(-1).shown, true);
    assert.equal(dialogs.at(-1).options.title, "استعادة تعديلات الطلب");
    assert.match(dialogs.at(-1).options.fields[0].options, /dir="rtl"/);

    dialogs.at(-1).wrapper.fire("continue");
    await settle();
    assert.equal(coordinatorStarts, startsBeforeRestore + 1);
    assert.equal(frm.doc.customer, "LOCAL-CUSTOMER", JSON.stringify(fakeFrappe.lastMessage));
    assert.equal(frm.doc.order_notes, "restored notes", "authorized header inputs are restored in full");
    assert.equal(frm.doc.pieces.map((row) => row.name).join(","), "EDIT-ROW-1,EDIT-ROW-2");
    assert.equal(frm.doc.pieces.map((row) => row.width_cm).join(","), "44,82");
    assert.equal(frm.doc.pieces[0].idx, 1, "restore preserves Frappe row identity and order metadata");
    assert.equal(frm.doc.pieces[0].owner, "server-1", "locked fields are not hydrated");
    assert.equal(frm.doc.pieces[0].edge_break, 1, "authorized custom edge input survives native hidden storage metadata");
    assert.equal(frm.doc.pieces[0].notes, "local notes", "authorized notes remain part of the complete restore");
    assert.equal(frm.doc.status, "Draft", "workflow fields are not hydrated");
    assert.equal(frm.dirtyState, true, "recovered values remain unsaved in the current form");
    assert.equal(officialSaves, 0, "restore never invokes the official Save action");
    assert.equal(deletes, 0, "restore retains the draft until an explicit user discard");
    assert.equal(fakeWindow.AlmdinaDcoRecovery.LocalCheckpoint.snapshot(frm).mode, "EDIT");
    frm.save();
    assert.equal(officialSaves, 1, "official persistence remains available through an explicit Save action");

    const stickyForm = form();
    stickyForm.coordinatorEditing = true;
    stickyForm.coordinatorGeneration = 17;
    fakeWindow.cur_frm = stickyForm;
    selectedRecord = makeRecord();
    const startsBeforeSticky = coordinatorStarts;
    await loaded(stickyForm);
    assert.equal(dialogs.at(-1).shown, true, "a hydrated active order session still discovers its persisted EDIT draft");
    dialogs.at(-1).wrapper.fire("continue");
    await settle();
    assert.equal(coordinatorStarts, startsBeforeSticky, "sticky order recovery reuses the existing session");
    assert.equal(stickyForm.coordinatorGeneration, 17, "sticky restore remains bound to its captured session generation");
    assert.equal(stickyForm.doc.customer, "LOCAL-CUSTOMER", JSON.stringify(fakeFrappe.lastMessage));

    const structuralForm = form();
    const originalRow1 = structuralForm.doc.pieces[0];
    const originalRow2 = structuralForm.doc.pieces[1];
    const removedRow = { doctype: "Door Cutting Order Detail", name: "EDIT-ROW-3", idx: 3, width_cm: 30 };
    structuralForm.doc.pieces.push(removedRow);
    const addedPieceKey = "e4c16a0d-6149-4d3c-9b70-1c0aadd12345";
    const structuralDco = fakeWindow.AlmdinaDcoRecovery.Projection.createDcoInput({
        customer: "STRUCTURAL-CUSTOMER",
        pieces: [
            { name: "EDIT-ROW-2", width_cm: 82, length_cm: 90, qty: 1 },
            { name: addedPieceKey, width_cm: 35, length_cm: 40, qty: 1 },
            { name: "EDIT-ROW-1", width_cm: 44, length_cm: 60, qty: 2 },
        ],
    });
    selectedRecord = makeRecord({
        payload: fakeWindow.AlmdinaDcoRecovery.Projection.createPayload({
            dco: structuralDco,
            dirtyScope: "DCO",
        }),
    });
    fakeWindow.cur_frm = structuralForm;
    await loaded(structuralForm);
    dialogs.at(-1).wrapper.fire("continue");
    await settle();
    assert.deepEqual(structuralForm.doc.pieces.map((row) => row.name), [
        "EDIT-ROW-2", "new-row-3", "EDIT-ROW-1",
    ], "EDIT restore applies saved row removal, local addition and order through Frappe model seams");
    assert.equal(structuralForm.doc.pieces[0], originalRow2, "persisted child object identity survives reorder");
    assert.equal(structuralForm.doc.pieces[2], originalRow1, "persisted child object identity survives reorder");
    assert.equal(structuralForm.doc.pieces[1].width_cm, 35, "local addition is materialized with saved fields");
    assert.ok(structuralForm.doc.pieces[1].__unedited, "model-created row remains eligible for the existing Frappe row lifecycle");
    assert.equal(structuralForm.doc.pieces[1].idx, 2);
    assert.ok(scriptEvents.some((event) => event.event === "pieces_add" && event.name === "new-row-3"),
        "restore awaits the existing child-row add lifecycle hook");
    assert.ok(!structuralForm.doc.pieces.includes(removedRow), "rows removed by the saved draft leave the live child model");
    assert.ok(scriptEvents.some((event) => event.event === "before_pieces_remove" && event.name === "EDIT-ROW-3"));
    assert.ok(scriptEvents.some((event) => event.event === "pieces_remove" && event.name === "EDIT-ROW-3"));

    const successfulRestoreWrites = writes.length;
    assert.equal(typeof checkpointFrames.get(structuralForm), "function",
        "successful restore schedules the completed DCO projection");
    checkpointFrames.get(structuralForm)();
    await settle();
    assert.equal(writes.length, successfulRestoreWrites + 1,
        "successful hydration checkpoints once through the existing owner");
    fakeFrappe.validated = true;
    await handlers["Door Cutting Order"].before_save(structuralForm);
    assert.equal(fakeFrappe.validated, true,
        "completed hydration keeps the next explicit native Save available");
    const completedProjection = writes.at(-1).payload.dco;
    assert.equal(completedProjection.customer, "STRUCTURAL-CUSTOMER");
    assert.deepEqual(completedProjection.pieces.map((piece) => piece.piece_key), [
        "EDIT-ROW-2", addedPieceKey, "EDIT-ROW-1",
    ], "only the completed row set and stable recovery identities are persisted");
    assert.equal(completedProjection.pieces[1].width_cm, 35);

    const interruptedStructuralForm = form();
    interruptedStructuralForm.doc.pieces.push({
        doctype: "Door Cutting Order Detail", name: "EDIT-ROW-3", idx: 3, width_cm: 30,
    });
    fakeWindow.cur_frm = interruptedStructuralForm;
    selectedRecord = makeRecord({ payload: fakeWindow.AlmdinaDcoRecovery.Projection.createPayload({
        dco: structuralDco, dirtyScope: "DCO",
    }) });
    const retainedRecord = JSON.stringify(selectedRecord);
    const retainedRevision = selectedRecord.recovery_revision;
    await loaded(interruptedStructuralForm);
    let signalStructuralRebuild;
    const structuralRebuildStarted = new Promise((resolve) => { signalStructuralRebuild = resolve; });
    let resumeStructuralRebuild;
    const structuralRebuildWait = new Promise((resolve) => { resumeStructuralRebuild = resolve; });
    pauseDerivedRebuild = { started: signalStructuralRebuild, wait: structuralRebuildWait };
    const writesBeforeInterruptedStructure = writes.length;
    dialogs.at(-1).wrapper.fire("continue");
    await structuralRebuildStarted;
    assert.equal(fakeWindow.AlmdinaDcoRecovery.LocalCheckpoint.snapshot(interruptedStructuralForm)
        .recovery_revision, retainedRevision,
    "native child lifecycle callbacks must not advance the checkpoint during hydration");
    // Also emulate a previously queued visibility/pagehide/frame flush while the
    // same model is being restored; it must not persist even fully applied data
    // until the final authoritative ownership check acknowledges the operation.
    await fakeWindow.AlmdinaDcoRecovery.LocalCheckpoint.flush(interruptedStructuralForm);
    assert.equal(writes.length, writesBeforeInterruptedStructure,
        "flushes during hydration cannot overwrite the acknowledged source checkpoint");
    fakeFrappe.validated = true;
    await handlers["Door Cutting Order"].before_save(interruptedStructuralForm);
    assert.equal(fakeFrappe.validated, false,
        "native Save must not publish a model while hydration still awaits its final ownership check");
    assert.ok(recoveryAlerts.at(-1).message.includes("الاستعادة المحلية"),
        "the active operator is told that local restoration is still in progress");
    assert.equal(writes.length, writesBeforeInterruptedStructure);
    const alertsBeforeDepartedSave = recoveryAlerts.length;
    fakeWindow.cur_frm = form();
    fakeFrappe.validated = true;
    await assert.rejects(
        handlers["Door Cutting Order"].before_save(interruptedStructuralForm),
        (error) => error.code === "recovery_document_inactive",
        "a departed hydration owner rejects only its originating Save",
    );
    assert.equal(fakeFrappe.validated, true,
        "departed recovery must not alter the replacement form's process-global validation flag");
    assert.equal(recoveryAlerts.length, alertsBeforeDepartedSave,
        "departed recovery must not show its Save notice on the replacement document");
    fakeWindow.cur_frm = interruptedStructuralForm;
    latestServerDocument = {
        ...interruptedStructuralForm.doc,
        current_production_stage: "DYNAMIC-DISPATCH-DURING-STRUCTURAL-RESTORE",
    };
    resumeStructuralRebuild();
    pauseDerivedRebuild = null;
    await settle();
    assert.equal(interruptedStructuralForm.doc.customer, "SERVER-CUSTOMER");
    assert.deepEqual(interruptedStructuralForm.doc.pieces.map((row) => row.name), [
        "EDIT-ROW-1", "EDIT-ROW-2", "EDIT-ROW-3",
    ], "a failed final ownership check rolls back additions, removals and order");
    assert.equal(writes.length, writesBeforeInterruptedStructure);
    assert.equal(JSON.stringify(selectedRecord), retainedRecord,
        "failed hydration retains the exact acknowledged source checkpoint");
    latestServerDocument = null;

    const reusedRestoreForm = form();
    fakeWindow.cur_frm = reusedRestoreForm;
    selectedRecord = makeRecord();
    await loaded(reusedRestoreForm);
    let signalOldRestore;
    const oldRestoreStarted = new Promise((resolve) => { signalOldRestore = resolve; });
    let resumeOldRestore;
    const oldRestoreWait = new Promise((resolve) => { resumeOldRestore = resolve; });
    pauseDerivedRebuild = { started: signalOldRestore, wait: oldRestoreWait };
    dialogs.at(-1).wrapper.fire("continue");
    await oldRestoreStarted;
    const oldRestoreCleanup = cleanups.get(reusedRestoreForm);
    const oldVisit = DocumentContext.capture(reusedRestoreForm);
    reusedRestoreForm.doc = { ...form().doc, name: "DCO-REUSED-B" };
    documentTokens.set(reusedRestoreForm, {
        identity: "Door Cutting Order::DCO-REUSED-B", generation: oldVisit.generation + 1,
    });
    oldRestoreCleanup.cleanup();
    reusedRestoreForm.doc.customer = "CURRENT-B-INPUT";
    assert.equal(fakeWindow.AlmdinaDcoRecovery.LocalCheckpoint.markDirty(reusedRestoreForm), true,
        "unfinished A hydration must not suppress mutations on B reusing the same Form object");
    const writesBeforeReusedB = writes.length;
    await fakeWindow.AlmdinaDcoRecovery.LocalCheckpoint.flush(reusedRestoreForm);
    assert.equal(writes.length, writesBeforeReusedB + 1);
    assert.equal(writes.at(-1).target_name, "DCO-REUSED-B");
    assert.equal(writes.at(-1).payload.dco.customer, "CURRENT-B-INPUT");
    fakeFrappe.validated = true;
    await handlers["Door Cutting Order"].before_save(reusedRestoreForm);
    assert.equal(fakeFrappe.validated, true, "unfinished A hydration cannot block B's explicit Save");

    cleanups.get(reusedRestoreForm).cleanup();
    reusedRestoreForm.coordinatorEditing = false;
    reusedRestoreForm.dirtyState = false;
    selectedRecord = makeRecord({ target_name: "DCO-REUSED-B" });
    await loaded(reusedRestoreForm);
    let signalNewRestore;
    const newRestoreStarted = new Promise((resolve) => { signalNewRestore = resolve; });
    let resumeNewRestore;
    const newRestoreWait = new Promise((resolve) => { resumeNewRestore = resolve; });
    pauseDerivedRebuild = { started: signalNewRestore, wait: newRestoreWait };
    dialogs.at(-1).wrapper.fire("continue");
    await newRestoreStarted;
    resumeOldRestore();
    await settle();
    fakeFrappe.validated = true;
    await handlers["Door Cutting Order"].before_save(reusedRestoreForm);
    assert.equal(fakeFrappe.validated, false,
        "stale A finalization must not clear B's own unfinished restore guard");
    resumeNewRestore();
    pauseDerivedRebuild = null;
    await settle();
    fakeFrappe.validated = true;
    await handlers["Door Cutting Order"].before_save(reusedRestoreForm);
    assert.equal(fakeFrappe.validated, true, "B's own completed restore releases only B's Save guard");

    // 10/50/100 local piece additions must use bounded server calls.
    // Keep the actual Frappe Desk timings as a separate required gate.
    for (const count of [10, 50, 100]) {
        selectedRecord = makeRecord({
            payload: fakeWindow.AlmdinaDcoRecovery.Projection.createPayload({
                dco: fakeWindow.AlmdinaDcoRecovery.Projection.createDcoInput({
                    customer: "BULK-RESTORE",
                    pieces: Array.from({ length: count }, (_, index) => ({
                        name: `e4c16a0d-6149-4d3c-9b70-${index.toString(16).padStart(12, "0")}`,
                        width_cm: 20 + index,
                        length_cm: 40,
                        qty: 1,
                    })),
                }),
                dirtyScope: "DCO",
            }),
        });
        const batchForm = form();
        fakeWindow.cur_frm = batchForm;
        await loaded(batchForm);
        const beforeReads = serverDocumentReads;
        const beforeCapabilities = capabilityRefreshes;
        dialogs.at(-1).wrapper.fire("continue");
        for (let attempt = 0; attempt < 200 && !batchForm.dirtyState; attempt += 1) {
            await new Promise((resolve) => setImmediate(resolve));
        }
        assert.equal(batchForm.dirtyState, true, `restore ${count} pieces reached a dirty, explicit-Save form`);
        assert.equal(batchForm.doc.pieces.length, count);
        assert.equal(serverDocumentReads - beforeReads, 1,
            `restore ${count} pieces uses one input read`);
        assert.equal(capabilityRefreshes - beforeCapabilities, 3,
            `restore ${count} pieces refreshes capabilities at operation boundaries only`);
        assert.equal(officialSaves, 1, "bulk recovery cannot trigger an extra official Save");
    }

    const interruptedForm = form();
    const interruptedRemovedRow = { doctype: "Door Cutting Order Detail", name: "EDIT-ROW-3", idx: 3, width_cm: 30 };
    interruptedForm.doc.pieces.push(interruptedRemovedRow);
    fakeWindow.cur_frm = interruptedForm;
    selectedRecord = makeRecord({ payload: fakeWindow.AlmdinaDcoRecovery.Projection.createPayload({
        dco: fakeWindow.AlmdinaDcoRecovery.Projection.createDcoInput({
            customer: "LOCAL-CUSTOMER",
            pieces: [
                { name: "EDIT-ROW-1", width_cm: 44, length_cm: 60, qty: 2 },
                { name: "EDIT-ROW-2", width_cm: 82, length_cm: 90, qty: 1 },
            ],
        }),
        dirtyScope: "DCO",
    }) });
    await loaded(interruptedForm);
    let signalRemovalStarted;
    const removalStarted = new Promise((resolve) => { signalRemovalStarted = resolve; });
    let resumeRemoval;
    const removalWait = new Promise((resolve) => { resumeRemoval = resolve; });
    pauseRemovalHook = { event: "before_pieces_remove", started: signalRemovalStarted, wait: removalWait };
    const deletesBeforeInterruptedRestore = deletes;
    dialogs.at(-1).wrapper.fire("continue");
    await removalStarted;
    const capturedGeneration = interruptedForm.coordinatorGeneration;
    await fakeWindow.AlmdinaDcoEditSessionCoordinator.cancel(interruptedForm, "order");
    assert.equal(await fakeWindow.AlmdinaDcoEditSessionCoordinator.start(interruptedForm, "order"), true);
    assert.notEqual(interruptedForm.coordinatorGeneration, capturedGeneration);
    resumeRemoval();
    pauseRemovalHook = null;
    await settle();
    assert.equal(interruptedForm.coordinatorEditing, true, "a replacement order session is not canceled by the stale restore");
    assert.deepEqual(interruptedForm.doc.pieces.map((row) => row.name), ["EDIT-ROW-1", "EDIT-ROW-2", "EDIT-ROW-3"],
        "the restore stops before removing a row when its captured session ends during an awaited hook");
    assert.equal(interruptedForm.doc.customer, "SERVER-CUSTOMER", "stale restore does not apply header values after the hook");
    assert.equal(interruptedForm.dirtyState, false, "stale restore does not mark the replacement session dirty");
    assert.equal(deletes, deletesBeforeInterruptedRestore, "stale restore keeps the local checkpoint");

    const discoveriesBeforeActiveStageChecks = recoveryDiscoveries;
    const dialogsBeforeActiveStageChecks = dialogs.length;
    const alertsBeforeActiveStageChecks = recoveryAlerts.length;
    const deletesBeforeActiveStageChecks = deletes;
    for (const stageId of ["DYNAMIC-CUTTING-STAGE-7", "DYNAMIC-FINISHING-STAGE-19"]) {
        const activeStageForm = form();
        activeStageForm.doc.current_production_stage = stageId;
        fakeWindow.cur_frm = activeStageForm;
        selectedRecord = makeRecord();
        await loaded(activeStageForm);
        await settle();
        assert.equal(activeStageForm.doc.current_production_stage, stageId);
    }
    assert.equal(recoveryDiscoveries, discoveriesBeforeActiveStageChecks + 2,
        "active dynamic production stages inspect only the existing local draft to explain retention");
    assert.equal(dialogs.length, dialogsBeforeActiveStageChecks,
        "active dynamic production stages never offer EDIT recovery");
    assert.equal(recoveryAlerts.length, alertsBeforeActiveStageChecks + 2);
    assert.ok(recoveryAlerts.at(-1).message.includes("لا يمكن استعادتها بعد بدء الإنتاج"),
        "an ineligible local draft remains stored and receives a non-actionable Arabic explanation");
    assert.equal(deletes, deletesBeforeActiveStageChecks, "an ineligible draft is never silently deleted");

    const returnedToDraft = form();
    returnedToDraft.doc.modified = "2026-09-12 10:00:00.000000";
    fakeWindow.cur_frm = returnedToDraft;
    selectedRecord = makeRecord();
    const startsBeforeReturn = coordinatorStarts;
    await loaded(returnedToDraft);
    assert.equal(coordinatorStarts, startsBeforeReturn, "returning to Draft never applies an old checkpoint");
    assert.equal(returnedToDraft.dirtyState, false);
    dialogs.at(-1).wrapper.fire("continue");
    await settle();
    assert.equal(coordinatorStarts, startsBeforeReturn + 1,
        "return to Draft restores the local draft onto the current official order");
    assert.equal(returnedToDraft.doc.customer, "LOCAL-CUSTOMER");
    assert.equal(returnedToDraft.doc.modified, "2026-09-12 10:00:00.000000",
        "restore keeps the current official modified token instead of the draft's older token");
    assert.equal(returnedToDraft.dirtyState, true);
    assert.equal(deletes, deletesBeforeActiveStageChecks);

    const reassigned = form();
    fakeWindow.cur_frm = reassigned;
    selectedRecord = makeRecord();
    const startsBeforeReassignment = coordinatorStarts;
    await loaded(reassigned);
    const reassignedDialog = dialogs.at(-1);
    assignmentAllowsRecovery = false;
    reassignedDialog.wrapper.fire("continue");
    await settle();
    assert.equal(coordinatorStarts, startsBeforeReassignment,
        "fresh assignment policy can block recovery even with the cached client edit capability");
    assert.equal(reassigned.dirtyState, false);
    assert.equal(deletes, deletesBeforeActiveStageChecks);
    assignmentAllowsRecovery = true;

    const dispatchedDuringRestore = form();
    const pendingRemovedRow = {
        doctype: "Door Cutting Order Detail",
        name: "EDIT-ROW-3",
        idx: 3,
        width_cm: 30,
    };
    dispatchedDuringRestore.doc.pieces.push(pendingRemovedRow);
    fakeWindow.cur_frm = dispatchedDuringRestore;
    selectedRecord = makeRecord({ payload: fakeWindow.AlmdinaDcoRecovery.Projection.createPayload({
        dco: fakeWindow.AlmdinaDcoRecovery.Projection.createDcoInput({
            customer: "LOCAL-CUSTOMER",
            pieces: [
                { name: "EDIT-ROW-1", width_cm: 44, length_cm: 60, qty: 2 },
                { name: "EDIT-ROW-2", width_cm: 82, length_cm: 90, qty: 1 },
            ],
        }),
        dirtyScope: "DCO",
    }) });
    await loaded(dispatchedDuringRestore);
    let signalDispatchPause;
    const dispatchPause = new Promise((resolve) => { signalDispatchPause = resolve; });
    let resumeDispatchPause;
    const dispatchWait = new Promise((resolve) => { resumeDispatchPause = resolve; });
    pauseRemovalHook = { event: "before_pieces_remove", started: signalDispatchPause, wait: dispatchWait };
    const originalDispatchRows = [...dispatchedDuringRestore.doc.pieces];
    const originalDispatchCustomer = dispatchedDuringRestore.doc.customer;
    const deletesBeforeDispatch = deletes;
    dialogs.at(-1).wrapper.fire("continue");
    await dispatchPause;
    latestServerDocument = {
        ...dispatchedDuringRestore.doc,
        current_production_stage: "DYNAMIC-STAGE-ACTIVATED-DURING-RESTORE",
    };
    resumeDispatchPause();
    pauseRemovalHook = null;
    await settle();
    assert.deepEqual(dispatchedDuringRestore.doc.pieces, originalDispatchRows,
        "a newly active server stage stops restore before any row mutation");
    assert.equal(dispatchedDuringRestore.doc.customer, originalDispatchCustomer,
        "a newly active server stage stops restore before any header mutation");
    assert.equal(dispatchedDuringRestore.dirtyState, false);
    assert.equal(deletes, deletesBeforeDispatch, "dispatch conflict retains the EDIT draft");
    latestServerDocument = null;

    const changedDuringRebuild = form();
    const changedRow = { doctype: "Door Cutting Order Detail", name: "EDIT-ROW-3", idx: 3, width_cm: 30 };
    changedDuringRebuild.doc.pieces.push(changedRow);
    fakeFrappe.model.locals["Door Cutting Order Detail"][changedRow.name] = changedRow;
    const originalRebuildRows = [...changedDuringRebuild.doc.pieces];
    fakeWindow.cur_frm = changedDuringRebuild;
    selectedRecord = makeRecord({ payload: fakeWindow.AlmdinaDcoRecovery.Projection.createPayload({
        dco: fakeWindow.AlmdinaDcoRecovery.Projection.createDcoInput({
            customer: "LOCAL-CUSTOMER",
            pieces: [
                { name: "EDIT-ROW-1", width_cm: 44, length_cm: 60, qty: 2 },
                { name: "EDIT-ROW-2", width_cm: 82, length_cm: 90, qty: 1 },
            ],
        }),
        dirtyScope: "DCO",
    }) });
    await loaded(changedDuringRebuild);
    let signalRebuildStarted;
    const rebuildStarted = new Promise((resolve) => { signalRebuildStarted = resolve; });
    let resumeRebuild;
    const rebuildWait = new Promise((resolve) => { resumeRebuild = resolve; });
    pauseDerivedRebuild = { started: signalRebuildStarted, wait: rebuildWait };
    const writesBeforeRebuildConflict = writes.length;
    const deletesBeforeRebuildConflict = deletes;
    dialogs.at(-1).wrapper.fire("continue");
    await rebuildStarted;
    assert.equal(changedDuringRebuild.doc.customer, "LOCAL-CUSTOMER",
        "the race test pauses after model application and before dirty/checkpoint");
    latestServerDocument = {
        ...changedDuringRebuild.doc,
        current_production_stage: "DYNAMIC-STAGE-ACTIVATED-DURING-UI-REBUILD",
    };
    resumeRebuild();
    pauseDerivedRebuild = null;
    await settle();
    assert.equal(changedDuringRebuild.doc.customer, "SERVER-CUSTOMER",
        "a lifecycle change during derived UI rebuild rolls the recovery back");
    assert.deepEqual(changedDuringRebuild.doc.pieces, originalRebuildRows,
        "rollback restores the original row set and object identities");
    assert.equal(changedDuringRebuild.dirtyState, false,
        "a post-rebuild ownership conflict cannot dirty the live form");
    assert.equal(writes.length, writesBeforeRebuildConflict,
        "a post-rebuild ownership conflict cannot checkpoint partial recovery state");
    assert.equal(deletes, deletesBeforeRebuildConflict,
        "the EDIT draft remains retained after a post-rebuild conflict");
    latestServerDocument = null;

    const postHookForm = form();
    const postHookRemovedRow = { doctype: "Door Cutting Order Detail", name: "EDIT-ROW-3", idx: 3, width_cm: 30, notes: "keep me" };
    postHookForm.doc.pieces.push(postHookRemovedRow);
    fakeFrappe.model.locals["Door Cutting Order Detail"][postHookRemovedRow.name] = postHookRemovedRow;
    const originalPiecesList = postHookForm.doc.pieces;
    const originalRows = [...postHookForm.doc.pieces];
    const originalRowValues = originalRows.map((row) => ({ ...row }));
    const originalCustomer = postHookForm.doc.customer;
    const originalOrderNotes = postHookForm.doc.order_notes;
    const originalLocalRow = fakeFrappe.model.locals["Door Cutting Order Detail"][postHookRemovedRow.name];
    fakeWindow.cur_frm = postHookForm;
    selectedRecord = makeRecord({ payload: fakeWindow.AlmdinaDcoRecovery.Projection.createPayload({
        dco: fakeWindow.AlmdinaDcoRecovery.Projection.createDcoInput({
            customer: "LOCAL-CUSTOMER",
            pieces: [
                { name: "EDIT-ROW-1", width_cm: 44, length_cm: 60, qty: 2 },
                { name: "EDIT-ROW-2", width_cm: 82, length_cm: 90, qty: 1 },
            ],
        }),
        dirtyScope: "DCO",
    }) });
    await loaded(postHookForm);
    let signalPostHookStarted;
    const postHookStarted = new Promise((resolve) => { signalPostHookStarted = resolve; });
    let resumePostHook;
    const postHookWait = new Promise((resolve) => { resumePostHook = resolve; });
    pauseRemovalHook = { event: "pieces_remove", started: signalPostHookStarted, wait: postHookWait };
    const writesBeforePostHook = writes.length;
    const deletesBeforePostHook = deletes;
    dialogs.at(-1).wrapper.fire("continue");
    await postHookStarted;
    assert.equal(postHookForm.doc.customer, "LOCAL-CUSTOMER", "the post-hook test reaches the applied-but-uncommitted projection");
    assert.ok(!postHookForm.doc.pieces.includes(postHookRemovedRow), "the Frappe removal path has run before the post-hook");
    const postHookGeneration = postHookForm.coordinatorGeneration;
    await fakeWindow.AlmdinaDcoEditSessionCoordinator.cancel(postHookForm, "order");
    assert.equal(await fakeWindow.AlmdinaDcoEditSessionCoordinator.start(postHookForm, "order"), true);
    assert.notEqual(postHookForm.coordinatorGeneration, postHookGeneration);
    resumePostHook();
    pauseRemovalHook = null;
    await settle();
    assert.equal(postHookForm.coordinatorEditing, true, "post-hook rollback leaves the replacement session untouched");
    assert.equal(postHookForm.doc.pieces, originalPiecesList, "rollback restores the exact Frappe child table object");
    assert.deepEqual(postHookForm.doc.pieces, originalRows, "rollback restores the exact row order and identity set");
    postHookForm.doc.pieces.forEach((row, index) => {
        assert.equal(row, originalRows[index], "rollback preserves each persisted child object reference");
        assert.deepEqual(row, originalRowValues[index], "rollback restores every original child value");
    });
    assert.equal(postHookForm.doc.customer, originalCustomer, "rollback restores header values");
    assert.equal(postHookForm.doc.order_notes, originalOrderNotes);
    assert.equal(fakeFrappe.model.locals["Door Cutting Order Detail"][postHookRemovedRow.name], originalLocalRow,
        "rollback restores Frappe's local child registration");
    assert.equal(fakeFrappe.model.locals["Door Cutting Order Detail"].UNRELATED_LOADED_DURING_HOOK.title,
        "must survive rollback", "rollback preserves unrelated local documents added during the awaited hook");
    assert.equal(postHookForm.dirtyState, false, "partial restore does not leave the form dirty");
    assert.equal(postHookForm.doc.__unsaved, undefined, "partial restore does not set Frappe's unsaved marker");
    assert.equal(writes.length, writesBeforePostHook, "hook callbacks cannot checkpoint a partial projection");
    assert.equal(deletes, deletesBeforePostHook, "the draft remains available after rollback");

    await runOfficialVersionRestore();

    const staleForm = form();
    fakeWindow.cur_frm = staleForm;
    selectedRecord = makeRecord();
    const oldRead = repository.read;
    repository.read = async () => {
        currentToken(staleForm);
        return { ok: true, value: selectedRecord };
    };
    const startsBeforeStale = coordinatorStarts;
    await loaded(staleForm);
    dialogs.at(-1).wrapper.fire("continue");
    await settle();
    assert.equal(coordinatorStarts, startsBeforeStale, "stale document callback cannot start a session");
    assert.equal(staleForm.doc.customer, "SERVER-CUSTOMER", "stale response cannot mutate the replacement DCO");
    repository.read = oldRead;

    const staleServerForm = form();
    fakeWindow.cur_frm = staleServerForm;
    selectedRecord = makeRecord();
    await loaded(staleServerForm);
    const staleServerDialog = dialogs.at(-1);
    const originalCall = fakeFrappe.call;
    fakeFrappe.call = async (options) => {
        currentToken(staleServerForm);
        return originalCall(options);
    };
    const startsBeforeStaleServer = coordinatorStarts;
    staleServerDialog.wrapper.fire("continue");
    await settle();
    assert.equal(coordinatorStarts, startsBeforeStaleServer, "stale canonical response cannot start or apply recovery");
    assert.equal(staleServerForm.doc.customer, "SERVER-CUSTOMER");
    fakeFrappe.call = originalCall;

    const revokedDuringFetchForm = form();
    fakeWindow.cur_frm = revokedDuringFetchForm;
    selectedRecord = makeRecord();
    permission = true;
    await loaded(revokedDuringFetchForm);
    const revokedDuringFetchDialog = dialogs.at(-1);
    const writesBeforeRevocation = writes.length;
    const deletesBeforeRevocation = deletes;
    fakeFrappe.call = async (options) => {
        const response = await originalCall(options);
        permission = false;
        return response;
    };
    revokedDuringFetchDialog.wrapper.fire("continue");
    await settle();
    assert.equal(revokedDuringFetchForm.doc.customer, "SERVER-CUSTOMER",
        "capability revoked during canonical GET prevents applying the recovery projection");
    assert.equal(revokedDuringFetchForm.dirtyState, false,
        "capability revocation during the GET does not dirty the form");
    assert.equal(writes.length, writesBeforeRevocation,
        "capability revocation during the GET does not checkpoint recovery");
    assert.equal(deletes, deletesBeforeRevocation,
        "capability revocation during the GET retains the recovery draft");
    fakeFrappe.call = originalCall;
    permission = true;

    const discardForm = form();
    fakeWindow.cur_frm = discardForm;
    selectedRecord = makeRecord();
    await loaded(discardForm);
    const decisionDialog = dialogs.at(-1);
    assert.equal(decisionDialog.options.static, true, "EDIT recovery stays open until restore or delete");
    assert.equal(decisionDialog.options.fields[0].options.includes('data-edit-recovery-action="dismiss"'), false,
        "EDIT recovery does not offer a temporary dismissal");
    assert.equal(decisionDialog.options.fields[0].options.includes('data-edit-recovery-action="continue"'), true);
    assert.equal(decisionDialog.options.fields[0].options.includes('data-edit-recovery-action="delete"'), true);
    decisionDialog.hide();
    assert.equal(decisionDialog.hidden, false, "Escape or an outside click cannot bypass the decision on this order");
    decisionDialog.wrapper.fire("delete");
    assert.ok(confirmCallbacks, "deleting a draft requires an explicit user confirmation");
    const deletesBeforeCancel = deletes;
    await confirmCallbacks.no();
    assert.equal(deletes, deletesBeforeCancel, "cancelling deletion keeps the draft");
    assert.equal(decisionDialog.hidden, false, "cancelling deletion keeps the recovery decision open");
    const originalDelete = repository.delete;
    repository.delete = async () => ({ ok: false, error: { code: "conflict" } });
    decisionDialog.wrapper.fire("delete");
    await confirmCallbacks.yes();
    await settle();
    assert.equal(decisionDialog.hidden, false, "a failed delete does not close the decision");
    assert.equal(deletes, deletesBeforeCancel, "a rejected delete does not count as removal");
    repository.delete = originalDelete;
    decisionDialog.wrapper.fire("delete");
    await confirmCallbacks.yes();
    assert.equal(deletes, deletesBeforeCancel + 1);
    assert.equal(repository.lastDelete.revision, selectedRecord.recovery_revision);
    assert.equal(decisionDialog.hidden, true, "a confirmed delete closes the decision");

    const forcedForm = form();
    fakeWindow.cur_frm = forcedForm;
    permission = true;
    selectedRecord = makeRecord();
    const startsBeforeForcedDismiss = coordinatorStarts;
    const cancelsBeforeForcedDismiss = coordinatorCancels;
    await loaded(forcedForm);
    const forcedDialog = dialogs.at(-1);
    permission = false;
    windowListeners.get("almdina:permissions-updated")();
    assert.equal(forcedDialog.hidden, true, "permission revocation dismisses discovery");
    assert.equal(deletes, deletesBeforeCancel + 1, "forced capability cancellation never discards the user's recovery data");
    assert.equal(coordinatorStarts, startsBeforeForcedDismiss, "permission revocation does not open an edit session");
    assert.equal(coordinatorCancels, cancelsBeforeForcedDismiss, "permission revocation does not cancel an unrelated edit session");

    const sameOrderForm = form();
    fakeWindow.cur_frm = sameOrderForm;
    permission = true;
    selectedRecord = makeRecord();
    await loaded(sameOrderForm);
    const sameOrderDialog = dialogs.at(-1);
    const discoveriesBeforeLeave = recoveryDiscoveries;
    const deletesBeforeLeave = deletes;
    fakeFrappe.routeOverride = ["List", "Door Cutting Order"];
    sameOrderDialog.hide();
    assert.equal(sameOrderDialog.hidden, true, "leaving the order closes the recovery decision");
    assert.equal(deletes, deletesBeforeLeave, "leaving the order does not delete the draft");
    const sameOrderVisit = DocumentContext.capture(sameOrderForm);
    documentTokens.set(sameOrderForm, {
        identity: sameOrderVisit.identity,
        generation: sameOrderVisit.generation + 1,
    });
    sameOrderForm.__almdina_edit_session_abandoned = true;
    sameOrderForm.dirtyState = true;
    sameOrderForm.doc.customer = "UNSAVED-CACHED-EDIT";
    let officialReloads = 0;
    sameOrderForm.reload_doc = function reloadOfficial() {
        officialReloads += 1;
        this.dirtyState = false;
        this.doc.customer = "SERVER-CUSTOMER";
        return Promise.resolve();
    };
    fakeFrappe.routeOverride = null;
    await fakeWindow.AlmdinaDcoRecovery.LocalCheckpoint.initializeEditForm(sameOrderForm);
    assert.equal(officialReloads, 1, "returning to the cached form reloads the official document");
    assert.equal(sameOrderForm.doc.customer, "SERVER-CUSTOMER");
    assert.equal(recoveryDiscoveries, discoveriesBeforeLeave + 1,
        "returning to the same order and the same Form rediscovers the EDIT draft");
    assert.equal(dialogs.at(-1).shown, true);
    assert.equal(dialogs.at(-1).hidden, false);
    assert.notEqual(dialogs.at(-1), sameOrderDialog);

    const reusedOrderForm = sameOrderForm;
    const reusedVisit = DocumentContext.capture(reusedOrderForm);
    cleanups.get(reusedOrderForm).cleanup();
    reusedOrderForm.doc = { ...form().doc, name: "DCO-DISMISS-REUSED-B" };
    reusedOrderForm.__almdina_edit_session_abandoned = false;
    reusedOrderForm.dirtyState = false;
    documentTokens.set(reusedOrderForm, {
        identity: "Door Cutting Order::DCO-DISMISS-REUSED-B",
        generation: reusedVisit.generation + 1,
    });
    selectedRecord = makeRecord({ target_name: "DCO-DISMISS-REUSED-B" });
    await loaded(reusedOrderForm);
    assert.equal(recoveryDiscoveries, discoveriesBeforeLeave + 2,
        "opening another order on the reused Form discovers that order's draft");
    assert.equal(dialogs.at(-1).shown, true);

    const english = form();
    fakeWindow.cur_frm = english;
    selectedRecord = makeRecord();
    fakeWindow.AlmdinaLocale = { translate: value => value, direction: () => "ltr" };
    await loaded(english);
    assert.equal(dialogs.at(-1).options.title, "Restore order edits");
    assert.match(dialogs.at(-1).options.fields[0].options, /dir="ltr"/);
    assert.match(dialogs.at(-1).options.fields[0].options, /Official piece count/);
    assert.match(dialogs.at(-1).options.fields[0].options, /Restore edits/);
    assert.doesNotMatch(dialogs.at(-1).options.fields[0].options, /Review draft differences/);
    delete fakeWindow.AlmdinaLocale;

    await runSaveFences();
    console.log("DCO EDIT recovery presentation simulation passed");
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
