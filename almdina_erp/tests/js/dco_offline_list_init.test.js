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

    const hangingSettings = createHangingSettings();
    const settingsStarted = Date.now();
    const hungSettings = await hangingSettings.listview.get_list_view_settings();
    assert.deepEqual(JSON.parse(JSON.stringify(hungSettings)), {});
    assert.ok(Date.now() - settingsStarted < 1500, "hung get_list_settings must not block DCO list setup");

    const hangingFilters = createHangingFilterCall();
    const filterStarted = Date.now();
    await hangingFilters.listview.setup_list_filter_by();
    assert.ok(Date.now() - filterStarted < 1500, "hung List Filter GET must not block DCO list setup");

    const hangingRefresh = createHangingServerRefresh({ onLine: true });
    const refreshStarted = Date.now();
    await hangingRefresh.listview.refresh();
    assert.ok(Date.now() - refreshStarted < 400, "online hung server list must paint authorized local rows without waiting for a network budget");
    assert.equal(hangingRefresh.listview.data[0].name, "DCO-0007");
    assert.equal(hangingRefresh.listview._dcoOfflineMode, true);
    assert.equal(listSource.includes("LIST_SERVER_BUDGET_MS"), false);
    assert.equal(listSource.includes("navigator.onLine === false"), false);

    const delayedServer = createDelayedServerRefresh();
    const delayedStarted = Date.now();
    const delayedRefresh = delayedServer.listview.refresh();
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.ok(Date.now() - delayedStarted < 200, "local rows must appear while the official list request is still in flight");
    assert.equal(delayedServer.listview.data[0].name, "DCO-0007");
    assert.equal(delayedServer.listview._dcoOfflineMode, true);
    await delayedRefresh;
    await new Promise((resolve) => setTimeout(resolve, 280));
    assert.equal(delayedServer.listview.data[0].name, "SERVER-1");
    assert.equal(delayedServer.listview._dcoOfflineMode, false);

    const serverFirst = createServerFirstRefresh();
    await serverFirst.listview.refresh();
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(serverFirst.listview.data[0].name, "SERVER-1");
    assert.equal(serverFirst.listview._dcoOfflineMode, false);

    const failedServer = createHangingServerRefresh({ onLine: true, fail: true });
    await failedServer.listview.refresh();
    assert.equal(failedServer.listview.data[0].name, "DCO-0007");
    assert.equal(failedServer.listview._dcoOfflineMode, true);

    const deniedRefresh = createHangingServerRefresh({ onLine: true, deny: true });
    await assert.rejects(() => deniedRefresh.listview.refresh(), (error) => error.status === 403);
    assert.equal(deniedRefresh.listview._dcoOfflineMode, false);
    assert.equal((deniedRefresh.listview.data || []).length, 0);

    const skippedSearch = createSkippedSearchRefresh();
    await skippedSearch.listview.refresh();
    assert.equal(skippedSearch.listview.data.length, 2);
    skippedSearch.listview.page.fields_dict.name.get_value = () => "DCO-0008";
    const skippedStarted = Date.now();
    await skippedSearch.listview.refresh();
    assert.ok(Date.now() - skippedStarted < 1500, "a skipped Frappe refresh must reapply local search without waiting for the server");
    assert.equal(skippedSearch.listview.data.length, 1);
    assert.equal(skippedSearch.listview.data[0].name, "DCO-0008");
    skippedSearch.listview.page.fields_dict.name.get_value = () => "ليلى";
    await skippedSearch.listview.refresh();
    assert.equal(skippedSearch.listview.data.length, 1);
    assert.equal(skippedSearch.listview.data[0].name, "DCO-0008");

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

function createCacheWindow() {
    return {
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
}

function createHangingSettings() {
    class ListView {
        get_list_view_settings() {
            return Promise.resolve({});
        }
    }
    const frappe = {
        listview_settings: {},
        views: { ListView },
        call() {
            return new Promise(() => {});
        },
    };
    const window = { setTimeout, clearTimeout };
    vm.runInNewContext(listSource, {
        window,
        document: undefined,
        navigator: { onLine: true },
        frappe,
        setTimeout,
        clearTimeout,
        console,
    }, { filename: "door_cutting_order_list.js" });
    const listview = new ListView();
    listview.doctype = "Door Cutting Order";
    return { listview };
}

function createHangingFilterCall() {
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
        call() {
            return new Promise(() => {});
        },
    };
    const window = { setTimeout, clearTimeout };
    vm.runInNewContext(listSource, {
        window,
        document: undefined,
        navigator: { onLine: true },
        frappe,
        setTimeout,
        clearTimeout,
        console,
    }, { filename: "door_cutting_order_list.js" });
    const listview = new ListView();
    listview.doctype = "Door Cutting Order";
    return { listview };
}

function createHangingServerRefresh({ onLine = true, deny = false, fail = false } = {}) {
    class ListView {
        refresh() {
            if (deny) return Promise.reject({ status: 403, statusText: "Forbidden" });
            this.refresh_id = (this.refresh_id || 0) + 1;
            if (fail) return Promise.reject(new Error("server list unavailable"));
            return new Promise(() => {});
        }
    }
    const frappe = {
        listview_settings: {},
        views: { ListView },
        call() {
            return Promise.resolve({ message: {} });
        },
    };
    const window = createCacheWindow();
    vm.runInNewContext(listSource, {
        window,
        document: { createElement() { return { className: "", textContent: "" }; } },
        navigator: { onLine },
        frappe,
        setTimeout,
        clearTimeout,
        console,
    }, { filename: "door_cutting_order_list.js" });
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
    window.cur_list = listview;
    return { listview };
}

function createDelayedServerRefresh() {
    class ListView {
        refresh() {
            this.refresh_id = (this.refresh_id || 0) + 1;
            return new Promise((resolve) => {
                setTimeout(() => {
                    this.data = [{ name: "SERVER-1", customer: "سيرفر" }];
                    resolve("server");
                }, 250);
            });
        }
    }
    const frappe = {
        listview_settings: {},
        views: { ListView },
        call() {
            return Promise.resolve({ message: {} });
        },
    };
    const window = createCacheWindow();
    vm.runInNewContext(listSource, {
        window,
        document: { createElement() { return { className: "", textContent: "" }; } },
        navigator: { onLine: true },
        frappe,
        setTimeout,
        clearTimeout,
        console,
    }, { filename: "door_cutting_order_list.js" });
    const listview = new ListView();
    listview.doctype = "Door Cutting Order";
    listview.page_length = 20;
    listview.start = 0;
    listview.data = [];
    listview.$result = null;
    listview.before_render = () => {};
    listview.render = () => { listview.rendered = true; };
    listview.after_render = () => {};
    listview.freeze = () => {};
    listview.page = { wrapper: null, fields_dict: {} };
    window.cur_list = listview;
    return { listview };
}

function createServerFirstRefresh() {
    class ListView {
        refresh() {
            this.refresh_id = (this.refresh_id || 0) + 1;
            this.data = [{ name: "SERVER-1", customer: "سيرفر" }];
            return Promise.resolve("server");
        }
    }
    const frappe = {
        listview_settings: {},
        views: { ListView },
        call() {
            return Promise.resolve({ message: {} });
        },
    };
    const window = {
        setTimeout,
        clearTimeout,
        almdina: {
            dcoCache: {
                async status() { return { enabled: true }; },
                async list() {
                    await new Promise((resolve) => setTimeout(resolve, 50));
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
    vm.runInNewContext(listSource, {
        window,
        document: { createElement() { return { className: "", textContent: "" }; } },
        navigator: { onLine: true },
        frappe,
        setTimeout,
        clearTimeout,
        console,
    }, { filename: "door_cutting_order_list.js" });
    const listview = new ListView();
    listview.doctype = "Door Cutting Order";
    listview.page_length = 20;
    listview.start = 0;
    listview.data = [];
    listview.$result = null;
    listview.before_render = () => {};
    listview.render = () => { listview.rendered = true; };
    listview.after_render = () => {};
    listview.freeze = () => {};
    listview.page = { wrapper: null, fields_dict: {} };
    window.cur_list = listview;
    return { listview };
}

function createSkippedSearchRefresh() {
    let calls = 0;
    class ListView {
        refresh() {
            calls += 1;
            if (calls === 1) {
                this.refresh_id = (this.refresh_id || 0) + 1;
                return new Promise(() => {});
            }
            return Promise.resolve();
        }
    }
    const frappe = {
        listview_settings: {},
        views: { ListView },
        call() {
            return Promise.resolve({ message: {} });
        },
    };
    const window = {
        setTimeout,
        clearTimeout,
        almdina: {
            dcoCache: {
                async status() { return { enabled: true }; },
                async list() {
                    return [
                        { name: "DCO-0007", payload_present: true, permission_invalidated: false },
                        { name: "DCO-0008", payload_present: true, permission_invalidated: false },
                    ];
                },
                async readOfficial(name) {
                    return {
                        payload: {
                            document: {
                                customer: name === "DCO-0008" ? "ليلى" : "أحمد",
                                status: "Draft",
                                modified: "2026-02-01",
                            },
                        },
                    };
                },
            },
        },
    };
    vm.runInNewContext(listSource, {
        window,
        document: { createElement() { return { className: "", textContent: "" }; } },
        navigator: { onLine: true },
        frappe,
        setTimeout,
        clearTimeout,
        console,
    }, { filename: "door_cutting_order_list.js" });
    const listview = new ListView();
    listview.doctype = "Door Cutting Order";
    listview.page_length = 20;
    listview.start = 0;
    listview.data = [];
    listview.$result = null;
    listview.before_render = () => {};
    listview.render = () => { listview.rendered = true; };
    listview.after_render = () => {};
    listview.freeze = () => {};
    listview.page = { wrapper: null, fields_dict: { name: { get_value: () => "" } } };
    window.cur_list = listview;
    return { listview };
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
