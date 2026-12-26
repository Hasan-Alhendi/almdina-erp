"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.resolve(
    __dirname, "../../public/js/door_cutting_order/cnc/door_cutting_order_operational_files_ux.js"
), "utf8");
const translations = fs.readFileSync(path.resolve(__dirname, "../../translations/ar.csv"), "utf8");

assert.match(source, /function readSheetSettingsWorkspace/);
assert.match(source, /readSheetSettingsWorkspace\(orderName, sheetNo, main, request, openSheet, showSheetLoadError\)/);
assert.doesNotMatch(
    source.split("function mountSheetSettingsPage", 2)[1].split("function render", 1)[0],
    /formView:\s*true/,
);
assert.doesNotMatch(
    source.split("function mountSheetSettingsPage", 2)[1].split("function render", 1)[0],
    /almdina_stale\) return/,
);
assert.match(source, /Sheet settings took too long to load\. Try again\./);
assert.match(translations, /Sheet settings took too long to load\. Try again\.,استغرق تحميل إعدادات اللوح وقتاً أطول من المتوقع\. أعد المحاولة\./);
assert.match(translations, /^Retry,إعادة المحاولة$/m);

function node(children = {}) {
    const events = new Map();
    return {
        innerHTML: "",
        querySelector: selector => children[selector] || null,
        querySelectorAll: () => [],
        addEventListener(name, handler) { events.set(name, handler); },
        dispatch(name, target) { events.get(name)({ target }); },
    };
}

function workspace(orderName, plan) {
    return {
        eligible: true,
        can_prepare: true,
        cutting_plan: plan,
        plan_revision: 1,
        order_name: orderName,
        sheets: [{
            sheet_no: 1,
            settings_revision: 1,
            operation_defaults_initialized: true,
            sheet_width_cm: 122,
            sheet_length_cm: 244,
            operations: [{ operation_key: "cut_path" }],
            paths: [],
            machining: { associations: [], profiles: [] },
        }],
    };
}

async function flush() {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

async function run() {
    const body = node();
    const root = node({ "[data-sheet-body]": body });
    const retry = node();
    const main = node({
        ".dco-cnc-sheet-page": root,
        "[data-cnc-sheet-retry]": retry,
    });
    const rpc = [];
    let route = ["cnc-sheet-settings", "ORDER-A", "1"];
    const staleReads = [];
    const frappe = {
        boot: { sitename: "site1.local" },
        session: { user: "Administrator" },
        get_route: () => route,
        call(options) { rpc.push(options); },
    };
    const window = {
        frappe,
        confirm: () => true,
        almdina: {
            dcoCache: {
                formOpen: {
                    readResource(request) {
                        staleReads.push(request);
                        return Promise.reject(Object.assign(new Error("stale_view"), { almdina_stale: true }));
                    },
                },
            },
        },
    };
    vm.runInNewContext(source, {
        window,
        frappe,
        document: { documentElement: null },
        setTimeout,
        clearTimeout,
    });

    window.AlmdinaOperationalFilesUX.mountSheetSettingsPage(main, { orderName: "ORDER-A", sheetNo: 1 });
    await flush();
    assert.equal(staleReads.length, 0, "standalone sheet page must not use the form reader");
    assert.equal(rpc.length, 1);
    assert.equal(rpc[0].method.split(".").pop(), "get_cnc_operational_workspace");
    assert.equal(rpc[0].args.order_name, "ORDER-A");
    rpc.shift().callback({ message: workspace("ORDER-A", "PLAN-A") });
    await flush();
    assert.match(main.innerHTML, /dco-cnc-sheet-page/);
    assert.doesNotMatch(main.innerHTML, /Loading sheet settings/);

    let indexedDbReads = 0;
    window.AlmdinaCncOperationalOffline = {
        readWorkspace() {
            indexedDbReads += 1;
            return Promise.reject(new Error("IndexedDB open failed"));
        },
        networkUnavailable() { return false; },
    };
    route = ["cnc-sheet-settings", "ORDER-D", "4"];
    window.AlmdinaOperationalFilesUX.mountSheetSettingsPage(main, { orderName: "ORDER-D", sheetNo: 4 });
    await flush();
    assert.equal(indexedDbReads, 1, "online open still attempts the local copy");
    assert.equal(rpc.length, 1, "IndexedDB failure must fall back to the server while online");
    assert.equal(rpc[0].args.order_name, "ORDER-D");
    rpc.shift().callback({ message: workspace("ORDER-D", "PLAN-D") });
    await flush();
    assert.match(main.innerHTML, /PLAN-D|dco-cnc-sheet-page/);
    assert.doesNotMatch(main.innerHTML, /Sheet settings could not be loaded/);

    let hangingReads = 0;
    window.AlmdinaCncOperationalOffline = {
        readWorkspace() {
            hangingReads += 1;
            return new Promise(() => {});
        },
        networkUnavailable() { return false; },
    };
    route = ["cnc-sheet-settings", "ORDER-E", "4"];
    window.AlmdinaOperationalFilesUX.mountSheetSettingsPage(main, { orderName: "ORDER-E", sheetNo: 4 });
    await flush();
    assert.equal(hangingReads, 1);
    assert.equal(rpc.length, 1, "online open must not wait for IndexedDB before contacting the server");
    rpc.shift().callback({ message: workspace("ORDER-E", "PLAN-E") });
    await flush();
    assert.match(main.innerHTML, /PLAN-E|dco-cnc-sheet-page/);
    window.AlmdinaCncOperationalOffline = null;

    route = ["cnc-sheet-settings", "ORDER-B", "1"];
    window.AlmdinaOperationalFilesUX.mountSheetSettingsPage(main, { orderName: "ORDER-B", sheetNo: 1 });
    await flush();
    const pending = rpc.shift();
    assert.equal(pending.args.order_name, "ORDER-B");
    route = ["cnc-sheet-settings", "ORDER-C", "2"];
    pending.callback({ message: workspace("ORDER-B", "PLAN-B") });
    await flush();
    assert.match(main.innerHTML, /Loading sheet settings/);
    assert.doesNotMatch(main.innerHTML, /PLAN-B/);

    window.AlmdinaOperationalFilesUX.mountSheetSettingsPage(main, { orderName: "ORDER-C", sheetNo: 2 });
    await flush();
    rpc.shift().error({ status: 403, message: "Not permitted" });
    await flush();
    assert.match(main.innerHTML, /permission|صلاحية|Retry|إعادة/);
    assert.match(main.innerHTML, /data-cnc-sheet-retry/);

    route = ["cnc-sheet-settings", "ORDER-A", "1"];
    window.AlmdinaOperationalFilesUX.mountSheetSettingsPage(main, { orderName: "ORDER-A", sheetNo: 1 });
    await flush();
    rpc.shift().callback({ message: workspace("ORDER-A", "PLAN-A") });
    await flush();
    const painted = main.innerHTML;
    assert.match(painted, /PLAN-A|dco-cnc-sheet-page/);
    window.AlmdinaOperationalFilesUX.mountSheetSettingsPage(main, { orderName: "ORDER-A", sheetNo: 1 });
    await flush();
    assert.doesNotMatch(main.innerHTML, /Loading sheet settings/);
    rpc.shift().callback({ message: workspace("ORDER-A", "PLAN-A") });
    await flush();
    assert.doesNotMatch(main.innerHTML, /Loading sheet settings/);
    assert.ok(main.__cncSheetPageUi);

    console.log("cnc_sheet_settings_load.test.js passed");
}

run().catch((error) => {
    console.error(error);
    process.exit(1);
});
