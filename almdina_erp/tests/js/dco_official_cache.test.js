const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(
    path.resolve(__dirname, "../../public/js/door_cutting_order/official_cache/door_cutting_order_cache.js"),
    "utf8",
);

function load() {
    const listeners = new Map();
    const storage = new Map();
    const window = {
        almdina: {},
        __ALMDINA_DCO_CACHE_ENABLED__: false,
        addEventListener(name, callback) { listeners.set(name, callback); },
        removeEventListener() {},
        localStorage: {
            getItem(key) { return storage.get(key) || null; },
            setItem(key, value) { storage.set(key, String(value)); },
            removeItem(key) { storage.delete(key); },
        },
        frappe: { boot: { sitename: "site1.local" }, session: { user: "user@example.com" } },
    };
    const context = {
        window,
        navigator: { onLine: true },
        document: { hidden: false, addEventListener() {}, removeEventListener() {} },
        TextEncoder,
        setTimeout() { return 1; },
        clearTimeout() {},
        setInterval() { return 1; },
        clearInterval() {},
        CustomEvent: class CustomEvent {},
    };
    vm.runInNewContext(source, context, { filename: "door_cutting_order_cache.js" });
    return window.almdina.dcoCache;
}

test("official cache stays inert and status is read-only while disabled", async () => {
    const cache = load();
    const status = await cache.status();
    assert.equal(status.enabled, false);
    assert.equal(status.current_tab_leader, false);
    assert.equal(status.cached_orders, 0);
});

