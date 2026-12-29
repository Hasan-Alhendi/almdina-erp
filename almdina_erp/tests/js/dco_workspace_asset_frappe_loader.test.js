"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const appRoot = path.resolve(__dirname, "../..");
const benchRoot = path.resolve(appRoot, "../../..");
const assetsSource = fs.readFileSync(
    process.env.FRAPPE_ASSETS_JS || path.join(benchRoot, "apps/frappe/frappe/public/js/frappe/assets.js"),
    "utf8"
);
const registrySource = fs.readFileSync(
    path.join(appRoot, "public/js/door_cutting_order/core/door_cutting_order_workspace_asset_registry.js"),
    "utf8"
);

function moduleFile(src) {
    const pathname = new URL(src, "http://almdina.local:8000").pathname;
    if (!pathname.startsWith("/assets/almdina_erp/")) return "";
    return path.join(appRoot, "public", pathname.replace("/assets/almdina_erp/", ""));
}

function bootContext() {
    const scriptSrcs = [];
    const listeners = new Map();
    const context = {
        console,
        URL,
        Promise,
        setTimeout,
        clearTimeout,
        localStorage: {
            getItem() { return null; },
            setItem() {},
            removeItem() {},
        },
        document: {
            head: null,
            addEventListener(type, handler) {
                if (!listeners.has(type)) listeners.set(type, new Set());
                listeners.get(type).add(handler);
            },
            removeEventListener(type, handler) {
                listeners.get(type)?.delete(handler);
            },
            querySelector() { return null; },
            querySelectorAll() { return []; },
            createElement(tag) {
                return {
                    tagName: String(tag).toLowerCase(),
                    src: "",
                    href: "",
                    rel: "",
                    type: "",
                    id: "",
                    dataset: {},
                };
            },
        },
    };
    context.window = context;
    context.globalThis = context;
    context.location = {
        origin: "http://almdina.local:8000",
        hostname: "almdina.local",
        href: "http://almdina.local:8000/desk",
    };
    context._version_number = "workspace-loader-test";
    context.performance = { getEntriesByType() { return [{ type: "navigate" }]; } };
    context.__ = (message) => message;
    context.frappe = {
        boot: { developer_mode: 1, assets_json: {}, sitename: "site1.local" },
        session: { user: "Administrator" },
        dom: { freeze() {}, unfreeze() {} },
    };
    context.document.head = {
        appendChild(element) {
            const src = String(element.src || element.href || "");
            if (element.tagName === "script") {
                scriptSrcs.push(src);
                const file = moduleFile(src);
                if (file && fs.existsSync(file)) {
                    vm.runInContext(fs.readFileSync(file, "utf8"), context, { filename: file });
                }
            }
            if (typeof element.onload === "function") element.onload();
        },
    };
    vm.createContext(context);
    vm.runInContext(assetsSource, context);
    vm.runInContext(registrySource, context, {
        filename: "door_cutting_order_workspace_asset_registry.js",
    });
    return { context, scriptSrcs, listeners };
}

async function versionedRequireFailsWithRealExtn() {
    const { context, scriptSrcs } = bootContext();
    const assets = context.AlmdinaDcoWorkspaceAssetRegistry.assetsFor("operational_files")
        .filter(asset => String(asset).includes("?"));
    assert.deepEqual(Array.from(assets, asset => String(asset).split("/").pop()), [
        "artcam_machining_ux.js?v=4",
        "cnc_local_engine.js?v=cnc-local-1",
        "door_cutting_order_operational_files_ux.js?v=13",
    ]);
    for (const asset of assets) {
        let caught = null;
        try {
            await context.frappe.require(asset);
        } catch (error) {
            caught = error;
        }
        assert.ok(caught, `frappe.require(${asset}) must reject`);
        assert.equal(caught.name, "TypeError");
        assert.equal(caught.message, "handler is not a function");
        assert.match(String(caught.stack), /AssetManager\.load_asset/);
        assert.equal(context.frappe.assets.extn(asset), asset.split("?")[1]);
    }
    assert.deepEqual(Array.from(scriptSrcs), []);
}

async function registryLoadsOperationalDependencies() {
    const { context, scriptSrcs } = bootContext();
    const registry = context.AlmdinaDcoWorkspaceAssetRegistry;
    assert.equal(await registry.ensure("operational_files"), true);
    assert.equal(registry.isLoaded("operational_files"), true);
    assert.equal(typeof context.AlmdinaCuttingPlanPieceGeometry, "object");
    assert.equal(typeof context.AlmdinaEdgeDisplay, "object");
    assert.equal(typeof context.AlmdinaPlanPieceColoring, "object");
    assert.equal(typeof context.AlmdinaCuttingPlanPrintOptions, "object");
    assert.equal(typeof context.AlmdinaCuttingPlanRender, "object");
    assert.equal(typeof context.AlmdinaPlanSourcePresentation, "object");
    assert.equal(typeof context.AlmdinaOperationalFilesUX, "object");
    assert.equal(context.AlmdinaArtcamMachining.assetRevision, 4);
    assert.equal(context.AlmdinaOperationalFilesUX.assetRevision, 13);
    assert.equal(context.AlmdinaCncLocalEngine.ENGINE_VERSION, "cnc-local-1");

    const loaded = scriptSrcs.map(src => new URL(src, "http://almdina.local:8000"));
    assert.deepEqual(Array.from(loaded, url => path.basename(url.pathname)), [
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
    assert.equal(loaded[6].searchParams.get("v"), "4");
    assert.equal(loaded[7].searchParams.get("v"), "cnc-local-1");
    assert.equal(loaded[8].searchParams.get("v"), "13");
    loaded.forEach(url => {
        assert.equal(context.frappe.assets.extn(url.pathname), "js");
    });

    const firstCount = scriptSrcs.length;
    assert.equal(await registry.ensure("operational_files"), true);
    assert.equal(scriptSrcs.length, firstCount, "a ready operational group must not reload");
}

async function registryRetriesAfterFailedVersionedLoad() {
    const { context, scriptSrcs, listeners } = bootContext();
    const original = context.document.head.appendChild;
    let failOnce = true;
    context.document.head.appendChild = function appendChild(element) {
        if (failOnce && String(element.src || "").includes("door_cutting_order_operational_files_ux.js")) {
            failOnce = false;
            for (const handler of listeners.get("error") || []) handler({ target: element });
            if (typeof element.onerror === "function") element.onerror();
            return;
        }
        return original.call(this, element);
    };
    const registry = context.AlmdinaDcoWorkspaceAssetRegistry;
    await assert.rejects(registry.ensure("operational_files"), /did not initialize completely/);
    assert.equal(registry.isLoaded("operational_files"), false);
    assert.equal(await registry.ensure("operational_files"), true);
    assert.equal(context.AlmdinaOperationalFilesUX.assetRevision, 13);
    assert.ok(scriptSrcs.some(src => src.includes("door_cutting_order_operational_files_ux.js?v=13")));
}

async function main() {
    await versionedRequireFailsWithRealExtn();
    await registryLoadsOperationalDependencies();
    await registryRetriesAfterFailedVersionedLoad();
    console.log("DCO workspace asset Frappe loader regression passed");
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
