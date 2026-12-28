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
    const versionedLoads = [];
    const uxFlight = deferred();
    const fakeWindow = {
        location: { origin: "https://site1.local", href: "https://site1.local/desk" },
        dispatchEvent(event) {
            events.push(event);
            return true;
        },
        frappe: {
            require(asset) {
                calls.push([String(asset)]);
                return Promise.resolve();
            },
            assets: {
                bundled_asset(value) { return value; },
                _executed: [],
                load_asset(path, url) {
                    const name = String(path);
                    if (name.includes("door_cutting_order_plan_display.bundle.js")
                        || name.includes("door_cutting_order_cost_display.bundle.js")) {
                        const flight = deferred();
                        calls.push([name]);
                        flights.push(flight);
                        return flight.promise;
                    }
                    versionedLoads.push({ path: name, url: String(url) });
                    if (name.endsWith("door_cutting_order_operational_files_ux.js")) {
                        return uxFlight.promise;
                    }
                    return Promise.resolve();
                },
            },
        },
    };

    const context = vm.createContext({
        window: fakeWindow,
        frappe: fakeWindow.frappe,
        location: fakeWindow.location,
        console,
        Promise,
        Object,
        Array,
        Map,
        Set,
        String,
        URL,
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
    for (let i = 0; i < 40 && versionedLoads.length < 9; i += 1) {
        await Promise.resolve();
    }
    const operationalVersioned = versionedLoads.map(item => item.path.split("/").pop());
    const operationalAssets = operationalVersioned;
    const edgeIndex = operationalAssets.indexOf("door_cutting_order_edge_display.js");
    const coloringIndexOps = operationalAssets.indexOf("door_cutting_order_plan_piece_coloring.js");
    const printOptionsIndexOps = operationalAssets.indexOf("door_cutting_order_cutting_plan_print_options.js");
    const rendererIndex = operationalAssets.indexOf("door_cutting_order_cutting_plan_renderer.js");
    const presentationIndex = operationalAssets.indexOf("door_cutting_order_plan_source_presentation.js");
    assert.ok(edgeIndex >= 0 && rendererIndex > edgeIndex,
        "Operational files must load edge display before the cutting-plan renderer");
    assert.ok(presentationIndex > rendererIndex,
        "Operational files must reinstall board labels after the raw renderer");
    assert.ok(coloringIndexOps >= 0 && rendererIndex > coloringIndexOps,
        "Operational files must load measurement coloring before the cutting-plan renderer");
    assert.ok(printOptionsIndexOps >= 0 && rendererIndex > printOptionsIndexOps,
        "Operational files must load print options before the cutting-plan renderer");
    assert.deepEqual(operationalVersioned, [
        "door_cutting_order_piece_geometry.js",
        "door_cutting_order_edge_display.js",
        "door_cutting_order_plan_piece_coloring.js",
        "door_cutting_order_cutting_plan_print_options.js",
        "door_cutting_order_cutting_plan_renderer.js",
        "door_cutting_order_plan_source_presentation.js",
        "artcam_machining_ux.js",
        "cnc_local_engine.js",
        "door_cutting_order_operational_files_ux.js",
    ]);
    assert.equal(versionedLoads[6].url.includes("artcam_machining_ux.js?v=4"), true);
    assert.equal(versionedLoads[7].url.includes("cnc_local_engine.js?v=cnc-local-1"), true);
    assert.equal(versionedLoads[8].url.includes("door_cutting_order_operational_files_ux.js?v=13"), true);
    assert.equal(calls.some(entry => String(entry[0]).includes("?")), false,
        "versioned operational scripts must not be passed to frappe.require");
    assert.equal(registry.isLoaded("operational_files"), false);
    fakeWindow.AlmdinaCuttingPlanPieceGeometry = fakeWindow.AlmdinaCuttingPlanPieceGeometry || {};
    fakeWindow.AlmdinaEdgeDisplay = {};
    fakeWindow.AlmdinaPlanPieceColoring = {};
    fakeWindow.AlmdinaCuttingPlanPrintOptions = {};
    fakeWindow.AlmdinaCuttingPlanRender = {};
    fakeWindow.AlmdinaPlanSourcePresentation = fakeWindow.AlmdinaPlanSourcePresentation || { install() { return true; } };
    fakeWindow.AlmdinaOperationalFilesUX = {};
    uxFlight.resolve();
    assert.equal(await operational, true);
    const operationalCalls = calls.length;
    const operationalVersionedCount = versionedLoads.length;
    assert.equal(await registry.ensure("operational_files"), true);
    assert.equal(calls.length, operationalCalls, "loaded operational assets must not be requested again");
    assert.equal(versionedLoads.length, operationalVersionedCount);

    const prepared = await registry.prepare();
    assert.deepEqual(prepared.results.map(item => item.feature), ["plan", "cost"]);
    assert.equal(calls.length, operationalCalls, "first-load display preparation must not fetch operational assets");
    assert.equal(prepared.results.every(item => item.ok), true);

    console.log("DCO workspace asset registry simulation passed");
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
