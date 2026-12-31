"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../../public/js/door_cutting_order/official_cache");
const cacheSource = fs.readFileSync(path.join(root, "door_cutting_order_cache.js"), "utf8");
const adapterSource = fs.readFileSync(path.join(root, "door_cutting_order_form_open_adapter.js"), "utf8");
const listeners = {};
const formHandlers = {};
const storage = new Map();
const frappe = {
    boot: { sitename: "site1.local" },
    session: { user: "user@example.com" },
    get_route: () => ["List", "Door Cutting Order"],
    router: { on(event, handler) { listeners[event] = handler; }, off() {} },
    realtime: { on() {}, off() {} },
    ui: { form: { on(doctype, handlers) { formHandlers[doctype] = handlers; } } },
    call() {},
};
const windowObject = {
    frappe,
    almdina: {},
    __ALMDINA_DCO_CACHE_ENABLED__: false,
    localStorage: {
        getItem(key) { return storage.get(key) || null; },
        setItem(key, value) { storage.set(key, String(value)); },
        removeItem(key) { storage.delete(key); },
    },
    addEventListener() {},
    removeEventListener() {},
    indexedDB: null,
};
const context = vm.createContext({
    window: windowObject,
    frappe,
    navigator: { onLine: true },
    document: { hidden: false },
    TextEncoder,
    Promise,
    Object,
    Array,
    Boolean,
    String,
    Number,
    Date,
    Math,
    JSON,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    console,
});

assert.doesNotThrow(() => vm.runInContext(cacheSource, context, { filename: "door_cutting_order_cache.js" }));
assert.ok(Object.isFrozen(windowObject.almdina.dcoCache));
assert.doesNotThrow(() => vm.runInContext(adapterSource, context, { filename: "door_cutting_order_form_open_adapter.js" }));
assert.ok(windowObject.almdina.dcoCache.formOpen);
assert.equal(typeof windowObject.almdina.dcoCache.formOpen.configure, "function");
assert.ok(formHandlers["Door Cutting Order"]);

console.log("DCO real cache/adapter bundle integration passed");
