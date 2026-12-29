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
const pageSource = fs.readFileSync(
    path.join(appRoot, "almdina_erp/page/cnc_sheet_settings/cnc_sheet_settings.js"),
    "utf8"
);
const orderPageSource = fs.readFileSync(
    path.join(appRoot, "almdina_erp/page/cnc_order_settings/cnc_order_settings.js"),
    "utf8"
);

function moduleFile(src) {
    const pathname = new URL(src, "http://almdina.local:8000").pathname;
    if (!pathname.startsWith("/assets/almdina_erp/")) return "";
    return path.join(appRoot, "public", pathname.replace("/assets/almdina_erp/", ""));
}

function bootContext() {
    const scriptSrcs = [];
    const logs = [];
    const context = {
        console: {
            error(...args) { logs.push(args); },
            debug() {},
            log() {},
        },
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
            body: { classList: { add() {}, remove() {} } },
            head: null,
            querySelector() { return null; },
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
    };
    context._version_number = "sheet-loader-test";
    context.performance = { getEntriesByType() { return [{ type: "navigate" }]; } };
    context.__ = (message) => message;
    context.$ = () => ({
        off() { return this; },
        on() { return this; },
    });
    const main = { innerHTML: "" };
    const wrapper = {
        querySelector(selector) {
            return selector === ".layout-main-section" ? main : null;
        },
    };
    context.frappe = {
        boot: { developer_mode: 1, assets_json: {}, sitename: "site1.local" },
        session: { user: "Administrator" },
        pages: { "cnc-sheet-settings": {}, "cnc-order-settings": {} },
        dom: { freeze() {}, unfreeze() {} },
        call() {},
        get_route() { return ["cnc-sheet-settings", "26-00373", "4"]; },
        utils: { escape_html: (value) => String(value == null ? "" : value) },
        ui: {
            make_app_page({ parent }) {
                parent.querySelector = wrapper.querySelector;
            },
        },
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
    vm.runInContext(pageSource, context);
    return { context, scriptSrcs, logs, wrapper, main };
}

async function loaderRejectsVersionedRequire() {
    const { context, scriptSrcs } = bootContext();
    const asset = "/assets/almdina_erp/js/cnc/artcam_machining_ux.js?v=4";
    let caught = null;
    try {
        await context.frappe.require(asset);
    } catch (error) {
        caught = error;
    }
    assert.ok(caught, "frappe.require of a ?v=4 path must reject");
    assert.equal(caught.name, "TypeError");
    assert.equal(caught.message, "handler is not a function");
    assert.match(String(caught.stack), /AssetManager\.load_asset/);
    assert.equal(context.frappe.assets.extn(asset), "v=4");
    assert.deepEqual(scriptSrcs, []);
    return caught;
}

async function pageBootstrapLoadsVersionedScripts() {
    const harness = bootContext();
    const { context, scriptSrcs, wrapper, logs } = harness;
    context.frappe.pages["cnc-sheet-settings"].on_page_load(wrapper);
    await wrapper.__almdinaCncSheetBoot;
    assert.equal(logs.length, 0, logs.map(row => row[1] && row[1].message).join("; "));
    assert.equal(typeof context.AlmdinaOperationalFilesUX.mountSheetSettingsPage, "function");
    assert.equal(context.AlmdinaArtcamMachining.assetRevision, 4);
    assert.equal(context.AlmdinaOperationalFilesUX.assetRevision, 13);
    assert.equal(context.AlmdinaCncLocalEngine.ENGINE_VERSION, "cnc-local-1");

    const loaded = scriptSrcs.map((src) => new URL(src, "http://almdina.local:8000"));
    assert.deepEqual(loaded.map((url) => path.basename(url.pathname)), [
        "almdina_ui.js",
        "door_cutting_order_plan_piece_coloring.js",
        "artcam_machining_ux.js",
        "cnc_local_engine.js",
        "door_cutting_order_operational_files_ux.js",
    ]);
    assert.equal(loaded[1].searchParams.get("v"), "2");
    assert.equal(loaded[2].searchParams.get("v"), "4");
    assert.equal(loaded[3].searchParams.get("v"), "cnc-local-1");
    assert.equal(loaded[4].searchParams.get("v"), "13");
    loaded.forEach((url) => {
        assert.equal(context.frappe.assets.extn(url.pathname), "js");
    });
}

function orderSettingsPageDoesNotPassQueryScriptsToRequire() {
    assert.doesNotMatch(
        orderPageSource,
        /frappe\.require\([^)]*\?v=/,
        "order settings must not pass versioned JavaScript paths to frappe.require"
    );
    assert.match(orderPageSource, /Frappe owns cache versioning for frappe\.require/);
    const jsAssets = [...orderPageSource.matchAll(/["'](\/assets\/[^"']+\.js[^"']*)["']/g)].map(row => row[1]);
    assert.ok(jsAssets.length >= 4);
    jsAssets.forEach((asset) => {
        assert.equal(asset.includes("?"), false, `${asset} must stay a clean Frappe require path`);
    });
}

async function main() {
    const failure = await loaderRejectsVersionedRequire();
    await pageBootstrapLoadsVersionedScripts();
    orderSettingsPageDoesNotPassQueryScriptsToRequire();
    console.log("cnc sheet settings page loading contract passed");
    console.log(`loader failure: ${failure.name}: ${failure.message}`);
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
