"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(
    path.resolve(
        __dirname,
        "../../public/js/door_cutting_order/core/door_cutting_order_form_asset_bootstrap.js"
    ),
    "utf8"
);

function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });
    return { promise, resolve, reject };
}

function runtime() {
    const hooks = [];
    const requireCalls = [];
    const flights = [];
    const messages = [];
    const removedScripts = [];
    const hashed = "/assets/almdina_erp/dist/js/door_cutting_order_form.bundle.HASHED.js";
    const frappe = {
        assets: {
            _executed: [],
            bundled_asset(name) {
                assert.equal(name, "door_cutting_order_form.bundle.js");
                return hashed;
            },
        },
        require(name) {
            requireCalls.push(name);
            const flight = deferred();
            flights.push(flight);
            return flight.promise;
        },
        msgprint(options) {
            messages.push(options);
        },
        ui: {
            form: {
                on(doctype, handlers) {
                    hooks.push({ doctype, handlers });
                },
            },
        },
    };
    const windowObject = {
        frappe,
        location: { origin: "https://example.test" },
        document: {
            querySelectorAll() {
                return [{
                    src: `https://example.test${hashed}`,
                    remove() { removedScripts.push(this.src); },
                }];
            },
        },
    };
    const context = vm.createContext({
        window: windowObject,
        frappe,
        __(value) { return value; },
        URL,
        Promise,
        Object,
        Array,
        Boolean,
        Error,
        console,
    });
    vm.runInContext(source, context, { filename: "door_cutting_order_form_asset_bootstrap.js" });
    return {
        windowObject,
        frappe,
        hooks,
        requireCalls,
        flights,
        messages,
        removedScripts,
        hashed,
    };
}

(async () => {
    const first = runtime();
    const bootstrap = first.windowObject.AlmdinaDcoFormAssetBootstrap;
    assert.ok(bootstrap);
    assert.equal(first.hooks.length, 1);
    assert.equal(first.hooks[0].doctype, "Door Cutting Order");

    const loadOne = first.hooks[0].handlers.before_load();
    const loadTwo = bootstrap.load();
    assert.strictEqual(loadOne, loadTwo, "concurrent form opens must share one bundle flight");
    assert.deepEqual(first.requireCalls, ["door_cutting_order_form.bundle.js"]);
    first.windowObject.AlmdinaDcoFormBundle = Object.freeze({ ready: true });
    first.flights[0].resolve();
    assert.equal(await loadOne, true);
    assert.equal(await bootstrap.load(), true);
    assert.equal(first.requireCalls.length, 1, "a ready Desk session must reuse the evaluated bundle");

    const retry = runtime();
    const failed = retry.hooks[0].handlers.before_load();
    retry.frappe.assets._executed.push(retry.hashed);
    retry.flights[0].resolve();
    await assert.rejects(failed, /did not become ready/);
    assert.deepEqual(retry.frappe.assets._executed, [], "Frappe's resolved-on-error cache must be cleared");
    assert.equal(retry.removedScripts.length, 1);
    assert.equal(retry.messages.length, 1);

    const secondAttempt = retry.windowObject.AlmdinaDcoFormAssetBootstrap.load();
    assert.deepEqual(retry.requireCalls, [
        "door_cutting_order_form.bundle.js",
        "door_cutting_order_form.bundle.js",
    ]);
    retry.windowObject.AlmdinaDcoFormBundle = Object.freeze({ ready: true });
    retry.flights[1].resolve();
    assert.equal(await secondAttempt, true, "a transport failure must be retryable without a cache-buster");

    console.log("DCO form bundle bootstrap lifecycle passed");
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
