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

    const planBundle = fs.readFileSync(
        path.resolve(__dirname, "../../public/js/door_cutting_order_plan_display.bundle.js"),
        "utf8"
    );
    const planImports = planBundle.split("\n").filter(line => line.startsWith("import "));
    assert.equal(planImports.at(-1).includes("door_cutting_order_plan_preview_edit_ux.js"), true);
    assert.ok(planImports.findIndex(line => line.includes("door_cutting_order_plan_edit_session_ux.js"))
        < planImports.findIndex(line => line.includes("door_cutting_order_plan_preview_edit_ux.js")));
    assert.equal(new Set(planImports).size, planImports.length, "Plan display modules execute once");
    assert.equal(planImports.some(line => line.includes("artcam_machining_ux.js")), false);

    const planOne = registry.ensureForTab("results_tab");
    const planTwo = registry.ensure("plan");
    assert.strictEqual(planOne, planTwo, "concurrent Plan activation must share one asset flight");
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], ["door_cutting_order_plan_display.bundle.js"]);
    assert.ok(planImports.some(line => line.includes("door_cutting_order_plan_surface_bootstrap.js")));
    assert.ok(planImports.some(line => line.includes("door_cutting_order_piece_geometry.js")));
    const coloringIndex = planImports.findIndex(line => line.includes("door_cutting_order_plan_piece_coloring.js"));
    const printOptionsIndex = planImports.findIndex(line => line.includes("door_cutting_order_cutting_plan_print_options.js"));
    const planRendererIndex = planImports.findIndex(line => line.includes("door_cutting_order_cutting_plan_renderer.js"));
    assert.ok(coloringIndex >= 0 && planRendererIndex > coloringIndex,
        "Plan preview must load measurement coloring before the cutting-plan renderer");
    assert.ok(printOptionsIndex >= 0 && planRendererIndex > printOptionsIndex,
        "Plan print must load the print-options dialog before the cutting-plan renderer");
    assert.ok(planImports.some(line => line.includes("door_cutting_order_plan_source_presentation.js")));
    assert.ok(planImports.some(line => line.includes("door_cutting_order_plan_edit_session_ux.js")));
    assert.ok(planImports.some(line => line.includes("secure_dxf_export.js")));

    fakeWindow.AlmdinaCuttingPlanPieceGeometry = {};
    fakeWindow.AlmdinaCuttingPlanPrintOptions = {};
    fakeWindow.AlmdinaPlanWorkspacePresenterAdapter = {};
    fakeWindow.AlmdinaCuttingPlanSurfaceBootstrap = {};
    fakeWindow.AlmdinaPlanFieldAccessAdapter = {};
    fakeWindow.AlmdinaPlanEditSessionUX = {};
    let installed = 0;
    fakeWindow.AlmdinaPlanSourcePresentation = {
        install() { installed += 1; return true; },
    };
    assert.equal(registry.isLoaded("plan"), false,
        "A resolved bundle is not ready until every Plan display global exists");
    flights[0].resolve(calls[0]);
    await assert.rejects(planOne, /did not initialize completely/);
    assert.equal(registry.isLoaded("plan"), false);

    const planRetry = registry.ensure("plan");
    assert.equal(calls.length, 2, "an uninitialized bundle must be requested again");
    assert.deepEqual(calls[1], ["door_cutting_order_plan_display.bundle.js"]);
    fakeWindow.AlmdinaPlanPreviewEditUX = {};
    flights[1].resolve(calls[1]);
    assert.equal(await planRetry, true);
    assert.equal(installed, 1,
        "after the bundle initializes, source presentation must attach to the final renderer");
    assert.equal(await registry.ensure("plan"), true);
    assert.equal(installed, 2,
        "a cached ready asset group must repair a renderer replaced after source presentation");
    assert.equal(calls.length, 2, "loaded Plan assets must remain cached by ready globals");
    assert.equal(registry.diagnostics().plan.phase, "ready");

    const costOne = registry.ensureForTab("cost_tab");
    const costTwo = registry.ensure("cost");
    assert.strictEqual(costOne, costTwo, "concurrent Cost activation must share one asset flight");
    assert.equal(calls.length, 3);
    assert.deepEqual(calls[2], ["door_cutting_order_cost_display.bundle.js"]);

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
    assert.equal(registry.diagnostics().cost.attempts, 2);

    const phases = events
        .filter(event => event.type === "almdina:workspace-assets-status")
        .map(event => `${event.detail.feature}:${event.detail.phase}`);
    assert.deepEqual(phases, [
        "plan:loading",
        "plan:failed",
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

    const prepared = await registry.prepare();
    assert.deepEqual(prepared.results.map(item => item.feature), ["plan", "cost"]);
    assert.equal(calls.length, 5, "first-load display preparation must not fetch operational assets");
    assert.equal(prepared.results.every(item => item.ok), true);

    console.log("DCO workspace asset registry simulation passed");
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
