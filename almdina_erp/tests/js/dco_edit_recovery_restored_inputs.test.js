"use strict";

// EDIT restore records derived-result impact through the real policy function.
// Recovery UI tests never load this module: the call site uses optional
// chaining, so a ReferenceError inside recordRestoredInputs stayed invisible.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(
    path.resolve(
        __dirname,
        "../../public/js/door_cutting_order/order_entry/door_cutting_order_mutation_impact_policy.js"
    ),
    "utf8"
);

const invalidations = [];
const planStaleMarks = [];

const fakeCoordinator = {
    invalidate(frm, resources, reason) {
        invalidations.push({
            frm,
            resources: Array.from(resources),
            reason,
        });
    },
};

const context = vm.createContext({
    window: {
        AlmdinaWorkspaceSyncCoordinator: fakeCoordinator,
        AlmdinaFastSaveUX: {
            markOrderInputPlanStale(frm) {
                planStaleMarks.push(frm);
            },
        },
    },
    frappe: {
        ui: {
            form: {
                on() {},
            },
        },
    },
    console,
    Set,
    Object,
    String,
    Boolean,
    Array,
});
context.window.window = context.window;

vm.runInContext(source, context, {
    filename: "door_cutting_order_mutation_impact_policy.js",
});

const policy = context.window.AlmdinaOrderMutationImpactPolicy;
const recordRestoredInputs = policy.recordRestoredInputs;
assert.equal(typeof recordRestoredInputs, "function");
assert.equal(
    policy.recordRestoredInputs,
    recordRestoredInputs,
    "the regression must call the loaded policy function, not a replacement"
);

function order(name, pieces) {
    return {
        doctype: "Door Cutting Order",
        doc: { name, pieces },
    };
}

function regularRow(name) {
    return {
        name,
        piece_type: "Regular",
        width_cm: 40,
        length_cm: 80,
        qty: 1,
    };
}

function specialRow(name) {
    return {
        name,
        piece_type: "Special",
        special_shape_price_status: "Approved",
        width_cm: 55,
        length_cm: 190,
        qty: 2,
        special_shape_custom_unit_price_usd: 125,
    };
}

function restore(frm, change) {
    invalidations.length = 0;
    planStaleMarks.length = 0;
    recordRestoredInputs(frm, change);
    return {
        impact: frm.__almdinaWorkspaceMutationImpact || null,
        invalidations: invalidations.map((entry) => ({
            resources: entry.resources,
            reason: entry.reason,
            frm: entry.frm,
        })),
        planStaleMarks: planStaleMarks.slice(),
    };
}

function assertPlanAndCost(result, frm, reason) {
    assert.deepEqual(result.invalidations, [{
        resources: ["plan", "cost"],
        reason,
        frm,
    }]);
    assert.ok(result.impact);
    assert.deepEqual(Array.from(result.impact.resources), ["plan", "cost"]);
    assert.deepEqual(Array.from(result.impact.reasons), [reason]);
    assert.deepEqual(result.planStaleMarks, [frm]);
}

const addedLeaf = order("DCO-ADDED-LEAF", []);
const addedRow = regularRow("NEW-LEAF");
const addedLeafResult = restore(addedLeaf, {
    structuralChange: true,
    headerFields: [],
    pieceChanges: [{ row: addedRow, fieldnames: ["notes"] }],
});
assertPlanAndCost(addedLeafResult, addedLeaf, "order_inputs_changed");
assert.equal(addedLeafResult.impact.specialPriceBasisChanged, false);
assert.equal(addedRow.__almdina_special_price_basis_stale, undefined,
    "a new regular leaf must not mark the special-price basis stale");

const measured = order("DCO-MEASUREMENTS", []);
const measuredRow = regularRow("ROW-MEASURED");
const measuredResult = restore(measured, {
    structuralChange: false,
    headerFields: [],
    pieceChanges: [{ row: measuredRow, fieldnames: ["width_cm", "length_cm"] }],
});
assertPlanAndCost(measuredResult, measured, "order_inputs_changed");
assert.equal(measuredResult.impact.specialPriceBasisChanged, false);
assert.equal(measuredRow.__almdina_special_price_basis_stale, undefined,
    "regular measurement recovery must not invalidate an approved special price");

const planned = order("DCO-PLAN-COST", []);
const plannedRow = specialRow("ROW-PLAN");
const plannedResult = restore(planned, {
    structuralChange: false,
    headerFields: ["board_length_cm", "board_width_cm", "default_edge_type"],
    pieceChanges: [{ row: plannedRow, fieldnames: ["allow_rotation", "edge_long_right"] }],
});
assertPlanAndCost(plannedResult, planned, "order_inputs_changed");
assert.equal(plannedResult.impact.specialPriceBasisChanged, false);
assert.equal(plannedRow.__almdina_special_price_basis_stale, undefined,
    "board and edge recovery must keep the approved special-price basis");

const priced = order("DCO-SPECIAL-PRICE", []);
const pricedRow = specialRow("ROW-SPECIAL");
const pricedResult = restore(priced, {
    structuralChange: false,
    headerFields: [],
    pieceChanges: [{ row: pricedRow, fieldnames: ["qty"] }],
});
assertPlanAndCost(pricedResult, priced, "special_price_basis_changed");
assert.equal(pricedResult.impact.specialPriceBasisChanged, true);
assert.equal(pricedRow.__almdina_special_price_basis_stale, true);
assert.equal(pricedRow.__almdina_special_price_basis_stale_field, "qty");

const untouched = order("DCO-UNCHANGED-DERIVED", []);
const untouchedRow = specialRow("ROW-NOTES");
const untouchedResult = restore(untouched, {
    structuralChange: false,
    headerFields: ["customer", "order_notes", "edge_color"],
    pieceChanges: [{ row: untouchedRow, fieldnames: ["notes"] }],
});
assert.equal(untouchedResult.impact, null);
assert.deepEqual(untouchedResult.invalidations, []);
assert.deepEqual(untouchedResult.planStaleMarks, []);
assert.equal(untouchedRow.__almdina_special_price_basis_stale, undefined,
    "restoring notes must not mark the special-price basis stale");

console.log("DCO edit recovery restored-input impact regression passed");
