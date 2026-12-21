const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const listSource = fs.readFileSync(
    path.resolve(__dirname, "../../public/js/door_cutting_order/list_view/door_cutting_order_list.js"),
    "utf8",
);

function createListHarness() {
    const calls = [];
    class ListView {
        get_list_view_settings() {
            return Promise.resolve().then(() => {
                this.list_view_settings = { source: "post" };
            });
        }
    }
    const frappe = {
        listview_settings: {},
        views: { ListView },
        call(opts) {
            calls.push(opts);
            if (opts.type === "GET" && opts.method === "frappe.desk.listview.get_list_settings") {
                return Promise.resolve({ message: { name: "Door Cutting Order", fields: "[]" } });
            }
            return Promise.reject({ status: opts.forceStatus || 0, statusText: "error" });
        },
    };
    const window = {};
    const context = {
        window,
        document: undefined,
        navigator: { onLine: false },
        frappe,
        setTimeout,
        clearTimeout,
        console,
    };
    vm.runInNewContext(listSource, context, { filename: "door_cutting_order_list.js" });
    return { frappe, calls, ListView };
}

async function main() {
    const harness = createListHarness();
    const listview = new harness.ListView();
    listview.doctype = "Door Cutting Order";
    listview.page_length = 20;
    listview.start = 0;
    listview.data = [];
    listview.$result = { length: 0 };
    listview.before_render = () => { listview.beforeRendered = true; };
    listview.render = () => { listview.rendered = true; };
    listview.after_render = () => { listview.afterRendered = true; };
    listview.toggle_result_area = () => {};
    listview.freeze = () => {};
    listview.refresh = async function originalRefresh() {
        throw new Error("server list unavailable");
    };

    const settings = await listview.get_list_view_settings();
    assert.equal(harness.calls[0].type, "GET");
    assert.equal(harness.calls[0].method, "frappe.desk.listview.get_list_settings");
    assert.equal(harness.calls[0].args.doctype, "Door Cutting Order");
    assert.equal(settings.name, "Door Cutting Order");
    assert.equal(listview.list_view_settings.name, "Door Cutting Order");

    const other = new harness.ListView();
    other.doctype = "Customer";
    await other.get_list_view_settings();
    assert.equal(other.list_view_settings.source, "post");
    assert.equal(harness.calls.length, 1, "non-DCO lists keep the original settings request");

    harness.frappe.call = (opts) => {
        harness.calls.push(opts);
        return Promise.reject({ status: 403, statusText: "Forbidden" });
    };
    const denied = new harness.ListView();
    denied.doctype = "Door Cutting Order";
    await assert.rejects(() => denied.get_list_view_settings(), (error) => error.status === 403);

    harness.frappe.call = (opts) => {
        harness.calls.push(opts);
        return Promise.reject({ status: 0, statusText: "error" });
    };
    const offline = new harness.ListView();
    offline.doctype = "Door Cutting Order";
    offline.page_length = 20;
    offline.start = 0;
    offline.data = [];
    offline.$result = null;
    offline.before_render = () => {};
    offline.render = () => { offline.rendered = true; };
    offline.after_render = () => {};
    offline.freeze = () => {};
    const continued = await offline.get_list_view_settings();
    assert.deepEqual(JSON.parse(JSON.stringify(continued)), {});

    const hanging = createHangingFilterSetup();
    const setupResult = await Promise.race([
        hanging.listview.setup_list_filter_by().then(() => "resolved"),
        new Promise((resolve) => setTimeout(() => resolve("pending"), 50)),
    ]);
    assert.equal(setupResult, "resolved", "DCO list filter setup must settle when List Filter GET fails");
    assert.equal(hanging.otherSettled, false, "non-DCO lists keep the original hanging get_list helper");

    const shared = createSharedOfflineList();
    await shared.settings;
    const loaded = await shared.listview.refresh();
    assert.equal(loaded, true);
    assert.equal(shared.listview.rendered, true);
    assert.equal(shared.listview.afterRendered, true);
    assert.equal(shared.listview.data[0].name, "DCO-0007");
    assert.equal(shared.calls[0].type, "GET");
    assert.equal(shared.calls[0].method, "frappe.desk.listview.get_list_settings");

    console.log("DCO offline list init integration passed");
}

function createHangingFilterSetup() {
    class ListView {
        setup_list_filter_by() {
            return frappe.db.get_list("List Filter", { fields: ["name"] });
        }
    }
    const frappe = {
        listview_settings: {},
        views: { ListView },
        db: {
            get_list() {
                return new Promise(() => {});
            },
        },
        call(opts) {
            if (opts && typeof opts.error === "function") opts.error({ status: 0 });
            return Promise.resolve();
        },
    };
    const window = { setTimeout, clearTimeout };
    const context = {
        window,
        document: undefined,
        navigator: { onLine: false },
        frappe,
        setTimeout,
        clearTimeout,
        console,
    };
    vm.runInNewContext(listSource, context, { filename: "door_cutting_order_list.js" });
    const listview = new ListView();
    listview.doctype = "Door Cutting Order";
    const other = new ListView();
    other.doctype = "Customer";
    let otherSettled = false;
    other.setup_list_filter_by().then(() => { otherSettled = true; });
    return {
        listview,
        get otherSettled() { return otherSettled; },
    };
}

function createSharedOfflineList() {
    const calls = [];
    class ListView {
        get_list_view_settings() {
            return Promise.resolve({});
        }
        refresh() {
            return Promise.reject(new Error("server list unavailable"));
        }
    }
    const frappe = {
        listview_settings: {},
        views: { ListView },
        call(opts) {
            calls.push(opts);
            return Promise.resolve({ message: { name: "Door Cutting Order" } });
        },
    };
    const window = {
        setTimeout,
        clearTimeout,
        almdina: {
            dcoCache: {
                async status() { return { enabled: true }; },
                async list() {
                    return [{ name: "DCO-0007", payload_present: true, permission_invalidated: false }];
                },
                async readOfficial() {
                    return {
                        payload: {
                            document: { customer: "أحمد", status: "Draft", modified: "2026-02-01" },
                        },
                    };
                },
            },
        },
    };
    const context = {
        window,
        document: { createElement() { return { className: "", textContent: "" }; } },
        navigator: { onLine: false },
        frappe,
        setTimeout,
        clearTimeout,
        console,
    };
    vm.runInNewContext(listSource, context, { filename: "door_cutting_order_list.js" });
    const listview = new ListView();
    listview.doctype = "Door Cutting Order";
    listview.page_length = 20;
    listview.start = 0;
    listview.data = [];
    listview.$result = null;
    listview.before_render = () => {};
    listview.render = () => { listview.rendered = true; };
    listview.after_render = () => { listview.afterRendered = true; };
    listview.freeze = () => {};
    listview.page = { wrapper: null, fields_dict: {} };
    const settings = listview.get_list_view_settings();
    return { calls, listview, settings };
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
