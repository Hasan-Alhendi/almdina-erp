const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const routeSource = fs.readFileSync(path.resolve(__dirname, "../../public/js/dco_offline_route.js"), "utf8");
const workerSource = fs.readFileSync(path.resolve(__dirname, "../../www/dco-service-worker.js"), "utf8");
const handlers = {};
const shellResponse = new Response("offline-shell", { status: 200 });
const cache = { match: async () => shellResponse };
const self = {
    addEventListener(name, callback) { handlers[name] = callback; },
    importScripts() {},
    clients: { claim: async () => {} },
};
const context = { self, window: self, importScripts() {}, URL, Promise, Set, Response, caches: { match: async () => shellResponse, open: async () => cache, keys: async () => [], delete: async () => true }, fetch: async () => { throw new Error("offline"); }, location: new URL("http://localhost:8001/") };
vm.runInNewContext(routeSource, context);
vm.runInNewContext(workerSource, context);

async function navigate(pathname) {
    let response;
    await handlers.fetch({
        request: { method: "GET", mode: "navigate", url: `http://localhost:8001${pathname}`, referrer: "" },
        respondWith(value) { response = value; },
    });
    return response;
}

async function main() {
    assert.equal((await navigate("/desk/almdina-erp/door-cutting-order")).status, 200);
    assert.equal((await navigate("/desk/almdina-erp/door-cutting-order/DCO-00042")).status, 200);
    let unrelatedHandled = false;
    handlers.fetch({
        request: { method: "GET", mode: "navigate", url: "http://localhost:8001/desk/almdina-erp/customer", referrer: "" },
        respondWith() { unrelatedHandled = true; },
    });
    assert.equal(unrelatedHandled, false);
    console.log("DCO offline worker route behavior passed");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
