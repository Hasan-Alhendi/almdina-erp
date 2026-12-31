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

const staleArtcam = { markup() { return '<form data-artcam-editor><input data-field="name"></form>'; } };
const stalePanel = { dialogMarkup() { return "stale"; } };
const requests = [];
const context = {
    console,
    URL,
    Promise,
    setTimeout,
    clearTimeout,
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    location: { origin: "http://almdina.local:8000", hostname: "almdina.local" },
    _version_number: "freshness-test",
    performance: { getEntriesByType() { return [{ type: "navigate" }]; } },
    document: {
        body: { classList: { add() {}, remove() {} } },
        querySelector() { return null; },
        createElement(tag) {
            return { tagName: String(tag).toLowerCase(), src: "", href: "", rel: "", type: "", dataset: {} };
        },
    },
    AlmdinaArtcamMachining: staleArtcam,
    AlmdinaOperationalFilesUX: stalePanel,
    AlmdinaFrontend: {
        ensureStylesheet() { return Promise.resolve(); },
    },
};
context.window = context;
context.frappe = {
    boot: { developer_mode: 1, assets_json: {} },
    pages: { "cnc-sheet-settings": {} },
    dom: { freeze() {}, unfreeze() {} },
    utils: { escape_html(value) { return String(value); } },
    ui: { make_app_page() {} },
};
context.$ = () => ({ off() { return this; }, on() { return this; } });
context.document.head = {
    appendChild(element) {
        const src = String(element.src || element.href || "");
        if (element.tagName === "script") {
            const url = new URL(src, context.location.origin);
            requests.push({ path: url.pathname, url: url.href });
            if (!url.pathname.endsWith("almdina_ui.js")) {
                const file = path.join(appRoot, "public", url.pathname.replace("/assets/almdina_erp/", ""));
                vm.runInContext(fs.readFileSync(file, "utf8"), context, { filename: file });
            }
        }
        if (typeof element.onload === "function") element.onload();
    },
};
const main = { innerHTML: "" };
const wrapper = { querySelector(selector) { return selector === ".layout-main-section" ? main : null; } };
vm.createContext(context);
vm.runInContext(assetsSource, context);
vm.runInContext(pageSource, context);

async function mainTest() {
    context.frappe.pages["cnc-sheet-settings"].on_page_load(wrapper);
    await wrapper.__almdinaCncSheetBoot;
    const loaded = requests.map(row => path.basename(row.path));
    assert.deepEqual(loaded.slice(0, 5), [
        "almdina_ui.js",
        "door_cutting_order_plan_piece_coloring.js",
        "artcam_machining_ux.js",
        "cnc_local_engine.js",
        "door_cutting_order_operational_files_ux.js",
    ]);
    assert.equal(new URL(requests[1].url).searchParams.get("v"), "2");
    assert.equal(new URL(requests[2].url).searchParams.get("v"), "4");
    assert.equal(new URL(requests[3].url).searchParams.get("v"), "cnc-local-1");
    assert.equal(new URL(requests[4].url).searchParams.get("v"), "13");
    assert.equal(context.frappe.assets.extn("/assets/almdina_erp/js/cnc/artcam_machining_ux.js?v=4"), "v=4");
    assert.notEqual(context.AlmdinaArtcamMachining, staleArtcam);
    assert.notEqual(context.AlmdinaOperationalFilesUX, stalePanel);
    assert.equal(context.AlmdinaArtcamMachining.assetRevision, 4);
    assert.equal(context.AlmdinaOperationalFilesUX.assetRevision, 13);
    const sheet = { sheet_no: 1, machining: { profiles: [], associations: [] } };
    const workspace = { can_prepare: false, cnc_machines: [] };
    const editor = context.AlmdinaArtcamMachining.markup(workspace, sheet, {});
    assert.match(editor, /data-field="source" disabled>/);
    assert.match(editor, /data-artcam-calculate disabled>/);
    const panel = context.AlmdinaOperationalFilesUX.dialogMarkup(workspace, sheet, {});
    assert.match(panel, /data-sheet-section="associations"[^]*?<fieldset class="dco-artcam-readonly" disabled>/);
    console.log("cnc_sheet_asset_freshness.test.js passed");
}

mainTest().catch(error => { console.error(error); process.exitCode = 1; });
