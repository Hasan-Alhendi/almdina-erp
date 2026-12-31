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
    process.env.FRAPPE_PAGEVIEW_JS || path.resolve(root, "../../frappe/frappe/public/js/frappe/views/pageview.js"),
    "utf8",
);
const assetsSource = fs.readFileSync(
    process.env.FRAPPE_ASSETS_JS || path.resolve(root, "../../frappe/frappe/public/js/frappe/assets.js"),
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
assert.match(pageSource, /controller\.js\?v=68/);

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
    const revalidate = openBody.indexOf("startLocalCopyRevalidate");
    assert.ok(localPaint >= 0 && revalidate > localPaint, "local paint happens before background revalidate");
    assert.match(controllerSource, /Promise\.resolve\(offlineApi\.revalidate/);
    assert.doesNotMatch(openBody, /await offlineApi\.revalidate/);
    assert.doesNotMatch(openBody, /await startLocalCopyRevalidate/);

    console.log("Board editor local-first overlay regression passed");
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});

function pageDoc(name) {
    return {
        docs: [{
            name,
            doctype: "Page",
            script: `frappe.pages['${name}'] = {};`,
        }],
    };
}

function makePageviewHarness(options = {}) {
    const freeze = { count: 0 };
    const locals = { DocType: { Page: { name: "Page" } }, Page: {} };
    const originalCalls = [];
    const callbackCalls = [];
    const fetchCalls = [];
    let releaseHydrate = null;
    const hydrateGate = options.delayHydrate
        ? new Promise((resolve) => { releaseHydrate = resolve; })
        : Promise.resolve();
    const route = { value: options.route || ["board-editor", "ORD-1", "PLAN-1"] };
    const locationState = {
        origin: "http://127.0.0.1:8001",
        href: `http://127.0.0.1:8001${options.pathname || "/desk/board-editor/ORD-1/PLAN-1"}`,
        pathname: options.pathname || "/desk/board-editor/ORD-1/PLAN-1",
    };
    const session = { user: options.user || "editor@example.com" };
    const context = {
        window: {},
        document: {
            readyState: "complete",
            addEventListener() {},
            querySelector() { return null; },
        },
        addEventListener() {},
        removeEventListener() {},
        navigator: { onLine: options.onLine !== false, serviceWorker: null },
        location: locationState,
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
                        await hydrateGate;
                        const pageName = String(key).split("/").pop();
                        if (["board-editor", "cnc-sheet-settings", "cnc-order-settings"].includes(pageName)) {
                            return {
                                async json() { return pageDoc(pageName); },
                            };
                        }
                        return null;
                    },
                    async put() {},
                };
            },
        },
        fetch: async (url) => {
            fetchCalls.push(String(url || ""));
            return { ok: true, status: 200, clone() { return this; }, async json() { return {}; } };
        },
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
        session,
        csrf_token: "token",
        views: {
            pageview: {
                with_page(name, callback) {
                    originalCalls.push(name);
                    if (!(locals.Page[name] && locals.Page[name].script)) {
                        freeze.count += 1;
                    }
                    callbackCalls.push(name);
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
        get_route() { return route.value.slice(); },
        router: { on() {} },
    };
    context.locals = locals;
    context.window.frappe = context.frappe;
    context.window.locals = locals;
    context.window.AlmdinaDcoOfflineRoute = {
        isOfflinePageName: (name) => ["board-editor", "cnc-sheet-settings", "cnc-order-settings"].includes(name),
        pageDocKey: (site, user, page) => `/page/${site}/${user}/${page}`,
        doctypeMetaKey: () => "/doctype/Page",
        boardEditorFromPath: (pathname) => String(pathname || "").includes("board-editor"),
        cncSheetFromPath: (pathname) => String(pathname || "").includes("cnc-sheet-settings"),
        cncOrderFromPath: (pathname) => String(pathname || "").includes("cnc-order-settings"),
        isOfflineDeskPath: () => true,
    };
    vm.createContext(context);
    vm.runInContext(bootstrapSource, context);
    return {
        context,
        freeze,
        originalCalls,
        callbackCalls,
        fetchCalls,
        locals,
        releaseHydrate() { if (releaseHydrate) releaseHydrate(); },
        navigate(pathname, nextRoute) {
            locationState.pathname = pathname;
            locationState.href = `http://127.0.0.1:8001${pathname}`;
            route.value = nextRoute;
        },
        setUser(user) { session.user = user; },
    };
}

(async () => {
    const stale = makePageviewHarness({ delayHydrate: true });
    let staleOpened = false;
    stale.context.frappe.views.pageview.with_page("board-editor", () => {
        staleOpened = true;
    });
    stale.navigate("/desk/door-cutting-order/ORD-2", ["Form", "Door Cutting Order", "ORD-2"]);
    stale.releaseHydrate();
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(staleOpened, false, "a stale hydrate must not open the page after the route changed");
    assert.deepEqual(stale.originalCalls, [], "original with_page must not run for a route the user left");
    assert.deepEqual(stale.callbackCalls, []);

    const once = makePageviewHarness({ delayHydrate: true });
    let onceCount = 0;
    once.context.frappe.views.pageview.with_page("board-editor", () => {
        onceCount += 1;
    });
    once.releaseHydrate();
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(onceCount, 1, "local-first with_page must invoke the callback once");
    assert.deepEqual(once.originalCalls, ["board-editor"]);

    const sessionChange = makePageviewHarness({ delayHydrate: true });
    let sessionOpened = false;
    sessionChange.context.frappe.views.pageview.with_page("board-editor", () => {
        sessionOpened = true;
    });
    sessionChange.setUser("other@example.com");
    sessionChange.releaseHydrate();
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(sessionOpened, false, "a stale hydrate must not open the page after the user session changed");
    assert.deepEqual(sessionChange.originalCalls, []);

    const offline = makePageviewHarness({ onLine: false });
    await new Promise((resolve) => {
        offline.context.frappe.views.pageview.with_page("board-editor", resolve);
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(offline.originalCalls, ["board-editor"]);
    assert.equal(offline.freeze.count, 0);
    assert.equal(
        offline.fetchCalls.some((url) => url.includes("frappe.desk.desk_page.getpage")),
        false,
        "confirmed disconnect must not revalidate the cached page definition",
    );

    const cnc = makePageviewHarness({
        pathname: "/desk/cnc-sheet-settings/ORD-1/1",
        route: ["cnc-sheet-settings", "ORD-1", "1"],
    });
    await new Promise((resolve) => {
        cnc.context.frappe.views.pageview.with_page("cnc-sheet-settings", resolve);
    });
    assert.deepEqual(cnc.originalCalls, ["cnc-sheet-settings"]);
    assert.equal(cnc.freeze.count, 0, "cached operational-file pages still open local-first");
    assert.equal(Boolean(cnc.locals.Page["cnc-sheet-settings"] && cnc.locals.Page["cnc-sheet-settings"].script), true);

    console.log("Board editor stale pageview regression passed");
    process.exit(process.exitCode || 0);
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
