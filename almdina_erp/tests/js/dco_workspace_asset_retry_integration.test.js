"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../../public/js");
const foundation = fs.readFileSync(path.join(root, "frontend_foundation.js"), "utf8");
const registry = fs.readFileSync(
    path.join(root, "door_cutting_order/core/door_cutting_order_workspace_asset_registry.js"),
    "utf8"
);

const requireCalls = [];
const listeners = new Map();
function installCostGlobals() {
    fakeWindow.AlmdinaOrderCostUX = {};
    fakeWindow.AlmdinaCompactPricingUX = {};
    fakeWindow.AlmdinaCostWorkspacePresenterAdapter = {};
    fakeWindow.AlmdinaCostPermissionsUX = {};
    fakeWindow.AlmdinaCostEditSessionUX = {};
    fakeWindow.AlmdinaFinalPriceApprovalUX = {};
}
const fakeWindow = {
    location: { origin: "https://site1.local", href: "https://site1.local/desk" },
    frappe: {
        assets: {
            bundled_asset(value) { return value; },
            _executed: [],
            load_asset(path, url) {
                requireCalls.push([String(path)]);
                if (requireCalls.length === 3) installCostGlobals();
                fakeWindow.frappe.assets._executed.push(String(path));
                if (requireCalls.length === 1) {
                    const target = { src: String(url || `https://site1.local${path}?v=offline`) };
                    for (const handler of listeners.get("error") || []) handler({ target });
                }
                // Match Frappe v16: the Promise resolves even though a script may
                // have failed; the feature registry must validate globals itself.
                return Promise.resolve();
            },
        },
        require(assets) {
            requireCalls.push(Array.from(assets));
            return Promise.resolve();
        },
    },
    document: {
        addEventListener(type, handler) {
            if (!listeners.has(type)) listeners.set(type, new Set());
            listeners.get(type).add(handler);
        },
        removeEventListener(type, handler) {
            listeners.get(type)?.delete(handler);
        },
        querySelectorAll() { return []; },
    },
    dispatchEvent() { return true; },
};

class CustomEvent {
    constructor(type, options = {}) {
        this.type = type;
        this.detail = options.detail;
    }
}

const context = vm.createContext({
    window: fakeWindow,
    console,
    Promise,
    Object,
    Array,
    Map,
    Set,
    String,
    Boolean,
    Error,
    URL,
    CustomEvent,
});

vm.runInContext(foundation, context, { filename: "frontend_foundation.js" });
vm.runInContext(registry, context, { filename: "door_cutting_order_workspace_asset_registry.js" });

(async () => {
    const assets = fakeWindow.AlmdinaDcoWorkspaceAssetRegistry;
    assert.ok(assets);

    await assert.rejects(
        assets.ensure("cost"),
        /did not initialize completely/,
        "a resolved Frappe load without globals is a Registry failure"
    );
    assert.equal(requireCalls.length, 1);
    assert.equal(requireCalls[0][0], "door_cutting_order_cost_display.bundle.js");
    assert.equal(fakeWindow.frappe.assets._executed.includes(requireCalls[0][0]), false,
        "the failed cost bundle is removed from _executed so a retry can load it again");
    assert.deepEqual(Array.from(assets.diagnostics().cost.missing_globals), [
        "AlmdinaOrderCostUX",
        "AlmdinaCompactPricingUX",
        "AlmdinaCostWorkspacePresenterAdapter",
        "AlmdinaCostPermissionsUX",
        "AlmdinaCostEditSessionUX",
        "AlmdinaFinalPriceApprovalUX",
    ]);

    // The second attempt must load the bundle again through load_asset;
    // the old resolved group is no longer a deduplication hit.
    await assert.rejects(assets.ensure("cost"), /did not initialize completely/);
    assert.equal(requireCalls.length, 2);

    assert.equal(await assets.ensure("cost"), true);
    assert.equal(requireCalls.length, 3);
    assert.equal(assets.diagnostics().cost.phase, "ready");
    assert.deepEqual(Array.from(assets.diagnostics().cost.missing_globals), []);

    console.log("DCO real foundation/registry retry integration passed");
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
