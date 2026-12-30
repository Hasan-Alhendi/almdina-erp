"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const bootstrapSource = fs.readFileSync(path.join(root, "public/js/dco_offline_bootstrap.js"), "utf8");
const controllerSource = fs.readFileSync(path.join(root, "public/js/board_editor/controller.js"), "utf8");
const pageSource = fs.readFileSync(path.join(root, "almdina_erp/page/board_editor/board_editor.js"), "utf8");
const apiSource = fs.readFileSync(path.join(root, "public/js/board_editor/api.js"), "utf8");
const offlineSource = fs.readFileSync(
    path.join(root, "public/js/door_cutting_order/official_cache/board_editor_offline.js"),
    "utf8",
);
const pageviewSource = fs.readFileSync(
    path.resolve(root, "../../frappe/frappe/public/js/frappe/views/pageview.js"),
    "utf8",
);
const assetsSource = fs.readFileSync(
    path.resolve(root, "../../frappe/frappe/public/js/frappe/assets.js"),
    "utf8",
);

assert.match(pageviewSource, /method: "frappe.desk.desk_page.getpage"/);
assert.match(pageviewSource, /freeze: true/);
assert.match(assetsSource, /frappe\.dom\.freeze\(\)/);
assert.match(apiSource, /frappe\.call\(\{\s*method,\s*args,/);
assert.doesNotMatch(apiSource, /freeze:\s*true/);
assert.match(offlineSource, /window\.fetch\(`\/api\/method\/\$\{METHOD\}`/);
assert.doesNotMatch(offlineSource, /freeze:\s*true/);
assert.match(controllerSource, /applyPayload\(localPayload, "local"\)/);
assert.match(controllerSource, /offlineApi\.revalidate\(orderName, planName\)/);
assert.match(controllerSource, /sessionIsDirty\(\)/);
assert.match(controllerSource, /permission_denied/);
assert.match(controllerSource, /navigator\.onLine === false/);
assert.match(bootstrapSource, /installLocalFirstPageview/);
assert.match(bootstrapSource, /hydrateOfflinePageFromCache/);
assert.match(bootstrapSource, /revalidateOfflinePageDoc/);
assert.doesNotMatch(bootstrapSource, /frappe\.call\(/);
assert.doesNotMatch(bootstrapSource, /freeze_count\s*=\s*0/);
assert.doesNotMatch(pageSource, /unfreeze\(/);
assert.match(pageSource, /controller\.js\?v=65/);

const freeze = { count: 0 };
const locals = { DocType: { Page: { name: "Page" } }, Page: {} };
const originalCalls = [];
const context = {
    window: {},
    document: {
        readyState: "complete",
        addEventListener() {},
        querySelector() { return null; },
    },
    addEventListener() {},
    removeEventListener() {},
    navigator: { onLine: true, serviceWorker: null },
    location: {
        origin: "http://127.0.0.1:8001",
        href: "http://127.0.0.1:8001/desk/board-editor/ORD-1/PLAN-1",
        pathname: "/desk/board-editor/ORD-1/PLAN-1",
    },
    localStorage: {
        store: {},
        getItem(key) { return this.store[key] || null; },
        setItem(key, value) { this.store[key] = String(value); },
        removeItem(key) { delete this.store[key]; },
    },
    caches: {
        async open() {
            return {
                async match(key) {
                    if (String(key).includes("board-editor")) {
                        return {
                            async json() {
                                return {
                                    docs: [{
                                        name: "board-editor",
                                        doctype: "Page",
                                        script: "frappe.pages['board-editor'] = {};",
                                    }],
                                };
                            },
                        };
                    }
                    return null;
                },
                async put() {},
            };
        },
    },
    fetch: async () => ({ ok: true, status: 200, clone() { return this; }, async json() { return {}; } }),
    setTimeout,
    clearTimeout,
    console,
    URL,
};
context.window = context;
context.globalThis = context;
context.window.addEventListener = context.addEventListener;
context.window.removeEventListener = context.removeEventListener;
context.frappe = {
    boot: { sitename: "site1.local", developer_mode: 1 },
    session: { user: "editor@example.com" },
    csrf_token: "token",
    views: {
        pageview: {
            with_page(name, callback) {
                originalCalls.push(name);
                if (!(locals.Page[name] && locals.Page[name].script)) {
                    freeze.count += 1;
                }
                callback();
            },
        },
    },
    model: {
        sync(payload) {
            (payload.docs || []).forEach((doc) => {
                locals.Page[doc.name] = doc;
            });
        },
    },
    pages: {},
    get_route() { return ["board-editor", "ORD-1", "PLAN-1"]; },
    router: { on() {} },
};
context.locals = locals;
context.window.frappe = context.frappe;
context.window.locals = locals;
context.window.AlmdinaDcoOfflineRoute = {
    isOfflinePageName: (name) => name === "board-editor",
    pageDocKey: (site, user, page) => `/page/${site}/${user}/${page}`,
    doctypeMetaKey: () => "/doctype/Page",
    boardEditorFromPath: (pathname) => String(pathname || "").includes("board-editor"),
    isOfflineDeskPath: () => true,
};

vm.createContext(context);
vm.runInContext(bootstrapSource, context);

assert.equal(typeof context.frappe.views.pageview.with_page, "function");
assert.equal(context.frappe.views.pageview.__almdinaLocalFirstPage, true);

(async () => {
    await new Promise((resolve) => {
        context.frappe.views.pageview.with_page("board-editor", resolve);
    });
    assert.deepEqual(originalCalls, ["board-editor"]);
    assert.equal(freeze.count, 0, "cached board-editor page must open without Frappe getpage freeze");
    assert.equal(Boolean(locals.Page["board-editor"] && locals.Page["board-editor"].script), true);

    const openBody = controllerSource.split("async function open(context, options)", 2)[1]
        .split("function suspend()", 1)[0];
    const localPaint = openBody.indexOf('applyPayload(localPayload, "local")');
    const revalidate = openBody.indexOf("offlineApi.revalidate(orderName, planName)");
    assert.ok(localPaint >= 0 && revalidate > localPaint, "local paint happens before background revalidate");
    assert.match(openBody, /Promise\.resolve\(offlineApi\.revalidate/);
    assert.doesNotMatch(openBody, /await offlineApi\.revalidate/);

    console.log("Board editor local-first overlay regression passed");
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
