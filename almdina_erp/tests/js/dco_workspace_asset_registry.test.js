"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(
    path.resolve(
        __dirname,
        "../../public/js/door_cutting_order/core/door_cutting_order_workspace_asset_registry.js"
    ),
    "utf8"
);

function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });
    return { promise, resolve, reject };
}

class CustomEvent {
    constructor(type, options = {}) {
        this.type = type;
        this.detail = options.detail;
    }
}

(async () => {
    const calls = [];
    const events = [];
    const flights = [];
    const fakeWindow = {
        dispatchEvent(event) {
            events.push(event);
            return true;
        },
        AlmdinaFrontend: {
            requireAssets(assets) {
                const flight = deferred();
                calls.push(Array.from(assets));
                flights.push(flight);
                return flight.promise;
            },
        },
    };

    const context = vm.createContext({
        window: fakeWindow,
        console,
        Promise,
        Object,
        Array,
        Map,
        Set,
        String,
        CustomEvent,
    });

    vm.runInContext(source, context, {
        filename: "door_cutting_order_workspace_asset_registry.js",
    });

    const registry = fakeWindow.AlmdinaDcoWorkspaceAssetRegistry;
    assert.ok(registry);
    assert.deepEqual(Array.from(registry.activationFields()), ["results_tab", "cost_tab", "operational_files_tab"]);
    assert.equal(registry.featureForTab("order_tab"), "");
    assert.equal(await registry.ensureForTab("order_tab"), false);
    assert.equal(calls.length, 0, "Order workspace must not request a derived asset bundle");

    const planOne = registry.ensureForTab("results_tab");
    const planTwo = registry.ensure("plan");
    assert.strictEqual(planOne, planTwo, "concurrent Plan activation must share one asset flight");
    assert.equal(calls.length, 1);
    assert.ok(calls[0].length > 10, "Plan bundle should batch its presentation modules");
    assert.ok(calls[0].every(asset => asset.includes("/cutting_plan/")));
    assert.ok(calls[0].some(asset => asset.endsWith("door_cutting_order_plan_surface_bootstrap.js")));
    assert.ok(calls[0].some(asset => asset.endsWith("door_cutting_order_piece_geometry.js")));
    const coloringIndex = calls[0].findIndex(asset => asset.endsWith("door_cutting_order_plan_piece_coloring.js"));
    const printOptionsIndex = calls[0].findIndex(asset => asset.endsWith("door_cutting_order_cutting_plan_print_options.js"));
    const planRendererIndex = calls[0].findIndex(asset => asset.endsWith("door_cutting_order_cutting_plan_renderer.js"));
    assert.ok(coloringIndex >= 0 && planRendererIndex > coloringIndex,
        "Plan preview must load measurement coloring before the cutting-plan renderer");
    assert.ok(printOptionsIndex >= 0 && planRendererIndex > printOptionsIndex,
        "Plan print must load the print-options dialog before the cutting-plan renderer");
    assert.ok(calls[0].some(asset => asset.endsWith("door_cutting_order_plan_source_presentation.js")));
    assert.ok(calls[0].some(asset => asset.endsWith("door_cutting_order_plan_edit_session_ux.js")));
    assert.ok(calls[0].some(asset => asset.endsWith("secure_dxf_export.js")));

    fakeWindow.AlmdinaCuttingPlanPieceGeometry = {};
    fakeWindow.AlmdinaCuttingPlanPrintOptions = {};
    fakeWindow.AlmdinaPlanWorkspacePresenterAdapter = {};
    fakeWindow.AlmdinaCuttingPlanSurfaceBootstrap = {};
    fakeWindow.AlmdinaPlanFieldAccessAdapter = {};
    assert.equal(
        registry.isLoaded("plan"),
        false,
        "Plan readiness must wait for the ALMADINA-179 source presentation contract"
    );

    let installed = 0;
    fakeWindow.AlmdinaPlanSourcePresentation = {
        install() { installed += 1; return true; },
    };
    assert.equal(
        registry.isLoaded("plan"),
        false,
        "Plan readiness must not settle before the lazy edit-session API exists"
    );

    // The edit-session module is part of the same cold Plan bundle. A Plan feature
    // becomes ready only after that module has evaluated as well.
    fakeWindow.AlmdinaPlanEditSessionUX = {};
    assert.equal(registry.isLoaded("plan"), false,
        "The legacy Plan settings adapter is not the Preview Commit Save owner");
    assert.ok(!calls[0].some(asset => asset.endsWith("door_cutting_order_plan_preview_edit_ux.js")),
        "Preview Save must not evaluate in parallel with its legacy Plan adapter");
    flights[0].resolve(calls[0]);
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(calls.length, 2, "Preview Save installs only after the base Plan group resolves");
    assert.deepEqual(calls[1].map(asset => asset.split("/").pop()),
        ["door_cutting_order_plan_preview_edit_ux.js"]);
    assert.equal(registry.isLoaded("plan"), false);
    fakeWindow.AlmdinaPlanPreviewEditUX = {};
    flights[1].resolve(calls[1]);
    assert.equal(await planOne, true);
    assert.equal(installed, 1,
        "after the full asset group, source presentation must attach to the final renderer");
    assert.equal(await registry.ensure("plan"), true);
    assert.equal(installed, 2,
        "a cached ready asset group must repair a renderer replaced after source presentation");
    assert.equal(calls.length, 2, "loaded Plan assets must remain cached by ready globals");

    const costOne = registry.ensureForTab("cost_tab");
    const costTwo = registry.ensure("cost");
    assert.strictEqual(costOne, costTwo, "concurrent Cost activation must share one asset flight");
    assert.equal(calls.length, 3);
    assert.ok(calls[2].length >= 7);
    assert.ok(calls[2].every(asset => asset.includes("/costing/")));
    assert.ok(calls[2].some(asset => asset.endsWith("door_cutting_order_cost_presenter.js")));
    assert.ok(calls[2].some(asset => asset.endsWith("door_cutting_order_compact_pricing_ux.js")));

    flights[2].reject(new Error("offline"));
    await assert.rejects(costOne, /offline/);
    assert.equal(registry.isLoaded("cost"), false);

    const costRetry = registry.ensure("cost");
    assert.equal(calls.length, 4, "failed bundle must be retryable");
    fakeWindow.AlmdinaOrderCostUX = {};
    fakeWindow.AlmdinaCompactPricingUX = {};
    fakeWindow.AlmdinaCostWorkspacePresenterAdapter = {};
    fakeWindow.AlmdinaCostPermissionsUX = {};
    fakeWindow.AlmdinaCostEditSessionUX = {};
    assert.equal(
        registry.isLoaded("cost"),
        false,
        "Cost readiness must also wait for the final-price approval module"
    );
    fakeWindow.AlmdinaFinalPriceApprovalUX = {};
    flights[3].resolve(calls[3]);
    assert.equal(await costRetry, true);
    assert.equal(registry.isLoaded("cost"), true);

    const phases = events
        .filter(event => event.type === "almdina:workspace-assets-status")
        .map(event => `${event.detail.feature}:${event.detail.phase}`);
    assert.deepEqual(phases, [
        "plan:loading",
        "plan:loaded",
        "cost:loading",
        "cost:failed",
        "cost:loading",
        "cost:loaded",
    ]);

    // F6 and Static Checks already execute this lifecycle simulation. Keep the
    // ALMADINA-179 semantic projection regression on the same Plan bundle gate so
    // a future asset-order change cannot silently stop executing it.
    require("./offcut_plan_presentation.test.js");

    const operational = registry.ensureForTab("operational_files_tab");
    assert.equal(calls.length, 5);
    const operationalAssets = calls[4].map(asset => asset.split("/").pop());
    const edgeIndex = operationalAssets.indexOf("door_cutting_order_edge_display.js");
    const coloringIndexOps = operationalAssets.indexOf("door_cutting_order_plan_piece_coloring.js");
    const printOptionsIndexOps = operationalAssets.indexOf("door_cutting_order_cutting_plan_print_options.js");
    const rendererIndex = operationalAssets.indexOf("door_cutting_order_cutting_plan_renderer.js");
    assert.ok(edgeIndex >= 0 && rendererIndex > edgeIndex,
        "Operational files must load edge display before the cutting-plan renderer");
    assert.ok(coloringIndexOps >= 0 && rendererIndex > coloringIndexOps,
        "Operational files must load measurement coloring before the cutting-plan renderer");
    assert.ok(printOptionsIndexOps >= 0 && rendererIndex > printOptionsIndexOps,
        "Operational files must load print options before the cutting-plan renderer");
    assert.equal(registry.isLoaded("operational_files"), false);
    fakeWindow.AlmdinaCuttingPlanPieceGeometry = fakeWindow.AlmdinaCuttingPlanPieceGeometry || {};
    fakeWindow.AlmdinaEdgeDisplay = {};
    fakeWindow.AlmdinaPlanPieceColoring = {};
    fakeWindow.AlmdinaCuttingPlanPrintOptions = {};
    fakeWindow.AlmdinaCuttingPlanRender = {};
    fakeWindow.AlmdinaOperationalFilesUX = {};
    flights[4].resolve(calls[4]);
    assert.equal(await operational, true);

    console.log("DCO workspace asset registry simulation passed");
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
