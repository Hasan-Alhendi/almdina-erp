"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(
    path.resolve(__dirname, "../../public/js/door_cutting_order/core/door_cutting_order_form_asset_preloader.js"),
    "utf8"
);

function environment(route) {
    const listeners = {};
    const links = [];
    const marks = [];
    let currentLink = null;
    const document = {
        head: { appendChild(link) {
            link.href = new URL(link.href, "https://example.test/desk").href;
            currentLink = link;
            links.push(link);
        } },
        createElement() { return { dataset: {}, remove() { this.removed = true; } }; },
        getElementById() { return currentLink; },
    };
    const performance = {
        mark(name) { marks.push(name); },
        getEntriesByType() { return []; },
    };
    const frappe = {
        assets: { bundled_asset() { return "/assets/almdina_erp/dist/js/door_cutting_order_form.bundle.HASH.js"; } },
        get_route() { return route; },
        router: { on(event, handler) { listeners[event] = handler; } },
    };
    const windowObject = {
        frappe,
        location: { href: "https://example.test/desk" },
        document,
        performance,
        localStorage: { getItem() { return null; }, setItem() {} },
    };
    const context = vm.createContext({ window: windowObject, frappe, URL, Promise, Object, Array, Boolean, String, console });
    vm.runInContext(source, context, { filename: "door_cutting_order_form_asset_preloader.js" });
    return { windowObject, frappe, listeners, links, marks };
}

const list = environment(["List", "Door Cutting Order"]);
assert.equal(list.links.length, 0, "list navigation must not preload the form bundle");

const form = environment(["Form", "Door Cutting Order", "DCO-1"]);
const preloader = form.windowObject.AlmdinaDcoFormAssetPreloader;
assert.equal(form.links.length, 1);
assert.equal(form.links[0].rel, "preload");
assert.equal(form.links[0].as, "script");
assert.match(form.links[0].href, /door_cutting_order_form\.bundle\.HASH\.js$/);
assert.equal(form.frappe.require, undefined, "preload must not execute frappe.require");

form.listeners.change();
assert.equal(form.links.length, 1, "revisiting the same form must reuse one preload link");
preloader.setEnabled(false, { persist: false });
form.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-2"];
form.listeners.change();
assert.equal(form.links.length, 1, "disabled optimization must stop early preload");
assert.ok(form.marks.includes("dco-form-transition-start"));

console.log("DCO form asset preloader passed");
