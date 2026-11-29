"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const frappe = {
    ui: { form: { on() {} }, Dialog: function Dialog() {} },
    show_alert() {},
    msgprint() {},
    confirm() {},
    utils: { escape_html: (value) => String(value ?? "") },
    datetime: { str_to_user: (value) => String(value || "") },
    boot: { sitename: "erp.example.test" },
    session: { user: "accountant@example.test" },
};
const fakeWindow = {
    structuredClone,
    frappe,
    AlmdinaUi: {
        button(options) {
            const action = options.attrs && options.attrs["data-cost-recovery-action"];
            return `<button type="button" data-cost-recovery-action="${action}">${options.label}</button>`;
        },
    },
    addEventListener() {},
};
const documentStub = { addEventListener() {}, documentElement: { getAttribute: () => "rtl" } };
const context = vm.createContext({
    window: fakeWindow,
    document: documentStub,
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
    structuredClone,
    frappe,
});

function run(relative) {
    vm.runInContext(
        fs.readFileSync(path.resolve(__dirname, relative), "utf8"),
        context,
        { filename: path.basename(relative) }
    );
}

run("../../public/js/door_cutting_order/recovery/application/door_cutting_order_recovery_projection.js");
run("../../public/js/door_cutting_order/recovery/application/door_cutting_order_checkpoint_session.js");
run("../../public/js/door_cutting_order/recovery/application/door_cutting_order_edit_recovery.js");
run("../../public/js/door_cutting_order/recovery/application/door_cutting_order_new_recovery.js");
run("../../public/js/door_cutting_order/recovery/application/door_cutting_order_cost_recovery.js");
run("../../public/js/door_cutting_order/order_entry/door_cutting_order_mutation_impact_policy.js");
run("../../public/js/door_cutting_order/core/door_cutting_order_workspace_store.js");
run("../../public/js/door_cutting_order/costing/door_cutting_order_cost_permissions_ux.js");

const Recovery = fakeWindow.AlmdinaDcoRecovery;
const Cost = Recovery.CostRecovery;
const policy = fakeWindow.AlmdinaOrderMutationImpactPolicy;
const prices = fakeWindow.AlmdinaCostPermissionsUX;

function piece(name, extra = {}) {
    return {
        name,
        piece_type: "Special",
        width_cm: 40,
        length_cm: 80,
        qty: 1,
        special_shape_geometry_json: "{\"outline\":\"a\"}",
        extra_double: 0,
        extra_liner: 0,
        extra_back_groove: 0,
        extra_recessed_handle_cutout: 0,
        clipped_corner_position: "",
        clipped_corner_width_cm: 0,
        clipped_corner_length_cm: 0,
        ...extra,
    };
}

function snapshot(draft, baseline) {
    return {
        editing: true,
        dirty: true,
        status: "ready",
        data: { cutting_plan: "PLAN-1", order: baseline },
        baseline,
        draft,
    };
}

const baseline = {
    board_rate_usd: 20,
    cutting_cost_per_board_usd: 3,
    offcut_price_usd: 5,
};
const settingsHash = "settings-hash";

function draftFrom(settings, manualPrices, offcutAssignments, pieces) {
    return Recovery.Projection.createCostRecoveryDraft({
        settings,
        manualPrices,
        offcutAssignments,
        cutting_plan: "PLAN-1",
        normalized_settings_hash: settingsHash,
        order_modified: "2026-11-29 10:00:00.000000",
        offcut_price_usd: baseline.offcut_price_usd,
        pieceBaselines: (pieces || []).map((row) => ({
            piece_key: row.name,
            basis_hash: `basis:${row.name}:${row.width_cm}:${row.special_shape_geometry_json}`,
        })),
        offcut_baseline_hash: "offcut-ids",
    });
}

function officialFor(cost, pieces, patch = {}) {
    return {
        view_costs: true,
        modified: cost.baseline.order_modified,
        cutting_plan: cost.baseline.cutting_plan,
        settings_hash: cost.baseline.normalized_settings_hash,
        offcut_price_usd: cost.baseline.offcut_price_usd,
        offcut_baseline_hash: cost.baseline.offcut_baseline_hash,
        pieces: (pieces || []).map((row) => ({
            piece_key: row.name,
            basis_hash: `basis:${row.name}:${row.width_cm}:${row.special_shape_geometry_json}`,
        })),
        ...patch,
    };
}

const door = piece("ROW-1");
const rawPrice = Cost.manualPricesFromPieces([
    prices.stagePendingPrice(door, "special", "15.5"),
]);
assert.equal(Object.keys(Cost.changedSettings(snapshot(baseline, baseline))).length, 0, "C01 settings stay clean");
const priceOnly = draftFrom({}, rawPrice, [], [door]);
assert.equal(priceOnly.manual_prices.length, 1, "C01");
assert.equal(JSON.stringify(priceOnly.draft), "{}", "C01");
assert.equal(priceOnly.manual_prices[0].piece_key, "ROW-1");
assert.equal(priceOnly.manual_prices[0].raw_value, "15.5");

const many = Array.from({ length: 30 }, (_, index) => piece(`ROW-${index + 1}`));
many.forEach((row, index) => prices.stagePendingPrice(row, "special", String(index + 1)));
const thirty = draftFrom({}, Cost.manualPricesFromPieces(many), [], many);
const encoded = Recovery.Projection.createPayload({
    dco: Recovery.Projection.createDcoInput({ pieces: many }),
    dirtyScope: "COST",
    costWorkspaceDraft: thirty,
});
const decoded = Recovery.Projection.deserialize(encoded, "COST").cost_workspace_draft;
assert.equal(decoded.manual_prices.length, 30, "C02");
assert.equal(JSON.stringify(decoded.manual_prices.map((row) => row.raw_value)), JSON.stringify(thirty.manual_prices.map((row) => row.raw_value)), "C02");

const started = Date.now();
const hundredDoors = Array.from({ length: 100 }, (_, index) => piece(`BULK-${index + 1}`));
hundredDoors.forEach((row, index) => prices.stagePendingPrice(row, "special", String(index)));
const hundred = draftFrom({}, Cost.manualPricesFromPieces(hundredDoors), [], hundredDoors);
Recovery.Projection.serialize(Recovery.Projection.createPayload({
    dco: Recovery.Projection.createDcoInput({ pieces: hundredDoors.map((row) => ({ name: row.name, width_cm: row.width_cm, length_cm: row.length_cm, qty: 1 })) }),
    dirtyScope: "COST",
    costWorkspaceDraft: hundred,
}));
assert.equal(hundred.manual_prices.length, 100, "C03");
assert.ok(Date.now() - started < 250, "C03");

const settingsDraft = draftFrom({
    board_rate_usd: 22,
    cutting_cost_per_board_usd: 4,
}, [], [], []);
assert.equal(settingsDraft.draft.board_rate_usd, 22, "C04");
assert.equal(settingsDraft.draft.cutting_cost_per_board_usd, 4, "C04");

const clippedDoor = piece("CLIP-1", { piece_type: "Clipped Corner" });
prices.stagePendingPrice(clippedDoor, "clipped", "7");
assert.equal(Cost.manualPricesFromPieces([clippedDoor]).length, 0, "C05 no new clipped capture");

const offcut = draftFrom({ offcut_price_usd: 9 }, [], [
    { piece_instance_id: "INST-1", business_state: "FACTORY_FACTORY" },
], []);
assert.equal(offcut.draft.offcut_price_usd, 9, "C06");
assert.equal(offcut.offcut_assignments[0].business_state, "FACTORY_FACTORY", "C06");
assert.equal(JSON.stringify(Cost.changedOffcutAssignments(
    [{ piece_instance_id: "INST-1", business_state: "CUSTOMER_FACTORY" }],
    { "INST-1": "FACTORY_FACTORY" }
)), JSON.stringify([{ piece_instance_id: "INST-1", business_state: "FACTORY_FACTORY" }]), "C06");

const zeroDoor = piece("ZERO-1");
const clearedDoor = piece("CLEAR-1");
prices.stagePendingPrice(zeroDoor, "special", "0");
prices.stagePendingPrice(clearedDoor, "special", "");
const states = Cost.manualPricesFromPieces([zeroDoor, clearedDoor, piece("UNTOUCHED-1")]);
assert.equal(JSON.stringify(states.map((row) => [row.piece_key, row.input_state, row.raw_value])), JSON.stringify([
    ["ZERO-1", "modified", "0"],
    ["CLEAR-1", "cleared", ""],
]), "C07");

assert.equal(Cost.proofFromWorkspaceResponse({ settings: true, special: [] }, null), null, "C08");
const extra = Cost.unionInputs(
    { settings: {}, manualPrices: [{ piece_key: "ROW-2", kind: "special", input_state: "modified", raw_value: "4" }], offcutAssignments: [] },
    { draft: { board_rate_usd: 22 }, manual_prices: [{ piece_key: "ROW-1", kind: "special", input_state: "modified", raw_value: "3" }], offcut_assignments: [] }
);
assert.equal(extra.manualPrices.length, 2, "C09");
assert.equal(Cost.hasInputs(extra), true, "C10");

const records = [
    { dirty_scope: "DCO", draft_id: "dco" },
    { dirty_scope: "PLAN", draft_id: "plan" },
    { dirty_scope: "COST", draft_id: "cost", mode: "EDIT" },
];
async function main() {
const discovered = await Cost.discover({
    async discover() {
        return { ok: true, value: { records, rejected: [] } };
    },
}, { site: "erp.example.test", user: "accountant@example.test", target_name: "DCO-1" });
assert.equal(JSON.stringify(discovered.value.records.map((row) => row.draft_id)), JSON.stringify(["cost"]), "C11 C25");

const full = draftFrom({ board_rate_usd: 22 }, priceOnly.manual_prices, offcut.offcut_assignments, [door]);
assert.equal(Cost.cleanupDecision({ recovery_revision: 4, saved_revision: 4 }, null).action, "delete", "C12 C23");
assert.equal(Cost.cleanupDecision({ recovery_revision: 5, saved_revision: 4 }, null).action, "retain_newer", "C13 C24");

const plan = Cost.applyPlan(priceOnly, {
    edit_cost_settings: true,
    edit_clipped_price: true,
    edit_offcut_classification: true,
    official: officialFor(priceOnly, [door]),
});
assert.equal(plan.blocked, false, "C14");
assert.equal(plan.prices[0].raw_value, "15.5", "C14");

const conflicted = Cost.applyPlan(priceOnly, {
    edit_cost_settings: true,
    official: officialFor(priceOnly, [door], { modified: "2026-11-29 11:00:00.000000" }),
});
assert.equal(conflicted.blocked, true, "C15");
assert.equal(conflicted.code, "cost_conflict", "C15");
assert.equal(conflicted.prices.length, 0, "C15");

const basisDoor = piece("ROW-1", { width_cm: 55 });
const basisConflict = Cost.assessRestore(priceOnly, officialFor(priceOnly, [basisDoor]));
assert.equal(basisConflict.conflicts.some((row) => row.code === "pricing_basis" && row.piece_key === "ROW-1"), true, "C16");

const missing = Cost.assessRestore(priceOnly, officialFor(priceOnly, [piece("OTHER-1")]));
assert.equal(missing.conflicts.some((row) => row.code === "piece_missing" && row.piece_key === "ROW-1"), true, "C17");
const reordered = officialFor(priceOnly, [piece("OTHER-2"), door]);
reordered.pieces = [reordered.pieces[1], reordered.pieces[0]].filter((row) => row.piece_key === "ROW-1" || row.piece_key === "OTHER-2");
const orderSafe = Cost.assessRestore(priceOnly, {
    ...officialFor(priceOnly, [door]),
    pieces: [
        { piece_key: "ROW-9", basis_hash: "unused" },
        officialFor(priceOnly, [door]).pieces[0],
    ],
});
assert.equal(orderSafe.ok, true, "C18");
assert.equal(Cost.applyPlan(priceOnly, {
    edit_cost_settings: true,
    official: orderSafe && officialFor(priceOnly, [door]),
}).prices[0].piece_key, "ROW-1", "C18");

assert.equal(Cost.assessRestore(priceOnly, officialFor(priceOnly, [door], { cutting_plan: "PLAN-2" })).ok, false, "C19");
assert.equal(Cost.assessRestore(offcut, officialFor(offcut, [], { offcut_baseline_hash: "other-ids" })).conflicts.some((row) => row.code === "offcut_identity"), true, "C19");

const hidden = Cost.assessRestore(priceOnly, { view_costs: false, modified: priceOnly.baseline.order_modified });
assert.equal(hidden.reveal, false, "C20");
assert.throws(() => Cost.exportReadable(priceOnly, { view_costs: false }), (error) => error.code === "permission_denied", "C20");

const partial = Cost.subtractProof(full, full, {
    settings: true,
    special: [],
    clipped: [],
    offcut: false,
});
assert.equal("board_rate_usd" in partial.draft, false, "C21");
assert.equal(partial.manual_prices.length, 1, "C21");
assert.equal(Cost.proofFromWorkspaceResponse(
    { settings: true, special: [{ piece_key: "ROW-1", raw_value: "15.5", input_state: "modified" }] },
    { order: { board_rate_usd: 22, cutting_cost_per_board_usd: 3 } }
), null, "C22");
const proven = Cost.proofFromWorkspaceResponse(
    { settings: true, special: [{ piece_key: "ROW-1", kind: "special", raw_value: "15.5", input_state: "modified" }] },
    { order: { board_rate_usd: 22, cutting_cost_per_board_usd: 3 }, saved_special_piece_names: ["ROW-1"] }
);
const savedAll = draftFrom({ board_rate_usd: 22 }, priceOnly.manual_prices, [], [door]);
assert.equal(Cost.subtractProof(savedAll, savedAll, proven), null, "C23");
const newer = Cost.subtractProof({
    ...full,
    manual_prices: [...full.manual_prices, { piece_key: "ROW-2", kind: "special", input_state: "modified", raw_value: "8" }],
}, full, proven);
assert.equal(newer.manual_prices.length, 1, "C24");
assert.equal(newer.manual_prices[0].piece_key, "ROW-2", "C24");

assert.throws(() => Recovery.EditRecovery.validateRecord({
    mode: "EDIT",
    dirty_scope: "COST",
    target_doctype: "Door Cutting Order",
    target_name: "DCO-1",
    draft_id: "cost",
    session_origin_modified: "2026-11-29 10:00:00.000000",
    expected_server_modified: "2026-11-29 10:00:00.000000",
    recovery_revision: 1,
    payload: encoded,
}, {
    site: "erp.example.test",
    user: "accountant@example.test",
    target_doctype: "Door Cutting Order",
    target_name: "DCO-1",
    draft_id: "cost",
}, "2026-11-29 10:00:00.000000"), (error) => error.code === "invalid_edit_draft", "C28");

const legacyCost = Recovery.Projection.createCostWorkspaceDraft({
    editing: true,
    dirty: true,
    baseline: { board_rate_usd: 20, cutting_cost_per_board_usd: 3 },
    draft: { board_rate_usd: 21, cutting_cost_per_board_usd: 4 },
}, { cutting_plan: "PLAN-1", normalized_settings_hash: settingsHash });
const legacyPayload = Recovery.Projection.deserialize(Recovery.Projection.createPayload({
    dco: Recovery.Projection.createDcoInput({ pieces: [{ name: "ROW-1", width_cm: 40, length_cm: 80, qty: 1 }] }),
    dirtyScope: "COST",
    costWorkspaceDraft: legacyCost,
}), "COST");
assert.equal(legacyPayload.cost_workspace_draft.manual_prices, undefined, "C29");
assert.equal(Cost.assessRestore(legacyPayload.cost_workspace_draft, {
    view_costs: true,
    modified: "2026-11-29 12:00:00.000000",
    cutting_plan: "PLAN-1",
    settings_hash: settingsHash,
    offcut_price_usd: null,
    offcut_baseline_hash: null,
    pieces: [],
}).ok, true, "C29");

const limitedDraft = draftFrom(
    { board_rate_usd: 22 },
    [
        { piece_key: "ROW-1", kind: "special", input_state: "modified", raw_value: "15.5" },
        { piece_key: "CLIP-1", kind: "clipped", input_state: "modified", raw_value: "7" },
    ],
    [],
    [door, clippedDoor]
);
const limited = Cost.applyPlan(limitedDraft, {
    edit_cost_settings: true,
    edit_clipped_price: true,
    edit_offcut_classification: false,
    official: officialFor(limitedDraft, [door]),
});
assert.equal(limited.blocked, false, "C30");
assert.equal(JSON.stringify(limited.prices.map((row) => row.kind)), JSON.stringify(["special"]), "C30");
assert.equal(limited.retained.manual_prices[0].kind, "clipped", "C30");
assert.equal(limited.settings.board_rate_usd, 22, "C30");

const store = fakeWindow.AlmdinaWorkspaceStore.create("cost");
const requestId = store.beginLoad("cost-1");
assert.equal(store.resolveLoad("cost-1", requestId, baseline), true, "C04 store load");
assert.equal(store.beginEdit(), true, "C04 store edit");
assert.equal(store.patchDraft({ board_rate_usd: 30 }), true, "C04 store patch");
assert.equal(Cost.changedSettings(store.snapshot()).board_rate_usd, 30, "C04 store");
const basis = Cost.pricingBasis(door, policy);
assert.equal(basis.width_cm, 40, "C16 policy");
assert.equal(basis.special_shape_geometry_json, door.special_shape_geometry_json, "C16 policy");
assert.equal("customer_quote_total_usd" in basis, false, "C13 derived");

const recordsById = new Map();
let failWrites = false;
let failDelete = false;
const repository = {
    createIdentity: () => "draft-cost-1",
    async hashCanonical(value) { return `hash:${JSON.stringify(value)}`; },
    async write(input) {
        if (failWrites) return { ok: false, error: { code: "storage_failure", message: "IndexedDB unavailable" } };
        const current = recordsById.get(input.draft_id);
        const expected = Number(input.expected_recovery_revision);
        const stored = current ? Number(current.recovery_revision) : 0;
        if (expected !== stored) return { ok: false, error: { code: "stale_revision", message: "CAS" } };
        const record = {
            ...input,
            payload_hash: `hash-${input.recovery_revision}`,
            official_save_state: "ACTIVE",
            official_save_attempted_at: null,
        };
        recordsById.set(input.draft_id, record);
        return { ok: true, value: record };
    },
    async read(identity) {
        return { ok: true, value: recordsById.get(identity.draft_id) || null };
    },
    async discover() {
        return { ok: true, value: { records: [...recordsById.values()], rejected: [] } };
    },
    async delete(identity, revision) {
        if (failDelete) return { ok: false, error: { code: "storage_failure", message: "delete failed" } };
        const current = recordsById.get(identity.draft_id);
        if (!current || Number(current.recovery_revision) !== Number(revision)) {
            return { ok: false, error: { code: "stale_revision", message: "CAS" } };
        }
        recordsById.delete(identity.draft_id);
        return { ok: true, value: true };
    },
};
fakeWindow.AlmdinaDcoRecovery.LocalCheckpoint = {
    repository: () => repository,
    siteIdentity: () => "erp.example.test",
    userIdentity: () => "accountant@example.test",
    recoveryIdentity: (draftId) => ({
        site: "erp.example.test",
        user: "accountant@example.test",
        target_doctype: "Door Cutting Order",
        draft_id: String(draftId || ""),
    }),
};
fakeWindow.AlmdinaDocumentContext = {
    capture: () => ({ identity: "Door Cutting Order::DCO-1" }),
    isSameDocument: () => true,
    isCurrent: () => true,
    registerCleanup() {},
    scheduleFrame(frm, key, callback) { callback(); },
};
fakeWindow.AlmdinaPermissions = { canDocument: () => true };
fakeWindow.AlmdinaCostWorkspaceState = {
    snapshot: () => snapshot({ ...baseline, board_rate_usd: 22 }, baseline),
    storeFor: () => store,
};
fakeWindow.AlmdinaCostOffcutAssignmentUX = {
    pendingAssignments: () => [],
    savedAssignments: () => [],
    restorePending() { return true; },
};
run("../../public/js/door_cutting_order/recovery/presentation/door_cutting_order_cost_checkpoint.js");
const checkpoint = fakeWindow.AlmdinaDcoRecovery.CostCheckpoint;
const markup = checkpoint.costDiscoveryHtml({
    draft_id: "draft-cost-1",
    captured_at: "2026-11-29T10:00:00.000Z",
    door_count: 2,
    special_count: 2,
    has_unsupported_inputs: true,
    offcut_count: 1,
    conflict: true,
}, "DCO-1");
assert.equal(markup.includes("Restore cost edits") || markup.includes("Review cost differences"), true, "C11");
assert.equal(markup.includes('data-cost-recovery-action="continue"'), true, "C11");
assert.equal(markup.includes('data-cost-recovery-action="delete"'), true, "C12");
assert.equal(markup.includes('data-cost-recovery-action="dismiss"'), false, "C11");
assert.equal(markup.includes("Edited clipped-corner prices"), false, "C05");
assert.equal(markup.includes("Some inputs are no longer supported and will remain in the local draft."), true);
const checkpointSource = fs.readFileSync(path.resolve(
    __dirname,
    "../../public/js/door_cutting_order/recovery/presentation/door_cutting_order_cost_checkpoint.js"
), "utf8");
assert.equal(/dir\s*=\s*["'](?:rtl|ltr)["']/.test(checkpointSource), false, "direction");
assert.equal(markup.includes(`dir="${"rtl"}"`), true, "direction");

const frm = {
    doctype: "Door Cutting Order",
    doc: {
        name: "DCO-1",
        modified: "2026-11-29 10:00:00.000000",
        pieces: [prices.stagePendingPrice(piece("ROW-1"), "special", "15.5")],
    },
};
assert.equal(checkpoint.noteInputs(frm), true, "C01 checkpoint");
const session = Recovery.CheckpointSession.create({
    repository,
    site: "erp.example.test",
    user: "accountant@example.test",
    mode: "EDIT",
    draftId: "draft-cas",
    tabSessionId: "tab-1",
    targetName: "DCO-1",
    sessionOriginModified: frm.doc.modified,
    expectedServerModified: frm.doc.modified,
    dirtyScope: "COST",
    capture: async () => ({ payload: encoded, asset_refs: [] }),
});
session.markDirty("COST");
const first = await session.flush();
assert.equal(first.ok, true, "C26");
const other = Recovery.CheckpointSession.create({
    repository,
    site: "erp.example.test",
    user: "accountant@example.test",
    mode: "EDIT",
    draftId: "draft-cas",
    tabSessionId: "tab-2",
    targetName: "DCO-1",
    sessionOriginModified: frm.doc.modified,
    expectedServerModified: frm.doc.modified,
    dirtyScope: "COST",
    capture: async () => ({ payload: encoded, asset_refs: [] }),
});
other.markDirty("COST");
const raced = await other.flush();
assert.equal(raced.ok, false, "C26");
assert.equal(raced.error.code, "stale_revision", "C26");
assert.equal(session.beginRestore(), true, "C14 session");
session.completeRestore();

failWrites = true;
const failing = Recovery.CheckpointSession.create({
    repository,
    site: "erp.example.test",
    user: "accountant@example.test",
    mode: "EDIT",
    draftId: "draft-fail",
    tabSessionId: "tab-3",
    targetName: "DCO-1",
    sessionOriginModified: frm.doc.modified,
    expectedServerModified: frm.doc.modified,
    dirtyScope: "COST",
    capture: async () => ({ payload: encoded, asset_refs: [] }),
});
failing.markDirty("COST");
const failed = await failing.flush();
assert.equal(failed.ok, false, "C27");
assert.equal(Cost.localSaveConfirmed(failing.snapshot()), false, "C27");
failWrites = false;

const pinned = await checkpoint.prepareOfficialSave(frm);
assert.equal(pinned.ok, true, "C21 pin");
const partialProof = await checkpoint.finishOfficialSave(frm, pinned, {
    settings: true,
    special: [],
    clipped: [],
    offcut: false,
});
assert.equal(partialProof.action, "retain", "C21");
const partialPayload = Recovery.Projection.deserialize(recordsById.get("draft-cost-1").payload, "COST");
assert.equal(partialPayload.cost_workspace_draft.draft.board_rate_usd, undefined, "C21 settings proof");
assert.equal(partialPayload.cost_workspace_draft.manual_prices[0].raw_value, "15.5", "C21 price kept");
prices.stagePendingPrice(frm.doc.pieces[0], "special", "99");
assert.equal(checkpoint.noteInputs(frm), true, "C24");
const newerProof = await checkpoint.finishOfficialSave(frm, pinned, {
    settings: true,
    special: [{ piece_key: "ROW-1", kind: "special", input_state: "modified", raw_value: "15.5" }],
    clipped: [],
    offcut: false,
});
assert.equal(newerProof.action, "retain", "C24");
const newerPayload = Recovery.Projection.deserialize(recordsById.get("draft-cost-1").payload, "COST");
assert.equal(newerPayload.cost_workspace_draft.manual_prices[0].raw_value, "99", "C24");
const cleared = await checkpoint.finishOfficialSave(frm, pinned, {
    settings: true,
    special: [{ piece_key: "ROW-1", kind: "special", input_state: "modified", raw_value: "99" }],
    clipped: [],
    offcut: false,
});
assert.equal(cleared.action, "delete", "C23");
assert.equal(recordsById.has("draft-cost-1"), false, "C23");

console.log("DCO cost recovery regression passed");
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
