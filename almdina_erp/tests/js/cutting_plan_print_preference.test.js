"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const source = fs.readFileSync(
    path.join(root, "public/js/door_cutting_order/cutting_plan/door_cutting_order_cutting_plan_print_options.js"),
    "utf8"
);

function createDom() {
    const nodesById = new Map();
    function element(tag) {
        const node = {
            nodeType: 1,
            tagName: String(tag || "div").toUpperCase(),
            id: "",
            className: "",
            textContent: "",
            innerHTML: "",
            disabled: false,
            style: {},
            childNodes: [],
            parentNode: null,
            attributes: {},
            listeners: {},
            classList: {
                toggle() {},
                add() {},
                remove() {},
            },
            setAttribute(key, value) {
                node.attributes[key] = String(value);
                if (key === "id") node.id = String(value);
            },
            getAttribute(key) {
                return Object.prototype.hasOwnProperty.call(node.attributes, key) ? node.attributes[key] : null;
            },
            appendChild(child) {
                child.parentNode = node;
                node.childNodes.push(child);
                if (child.id) nodesById.set(child.id, child);
                return child;
            },
            set innerHTML(value) {
                node._html = String(value || "");
                node.childNodes = [];
                if (node._parsingHtml) return;
                const modeMatches = [...node._html.matchAll(/data-print-mode="([^"]+)"/g)];
                modeMatches.forEach((match) => {
                    const item = element("button");
                    item.className = "dco-print-split-menu__item";
                    item.setAttribute("data-print-mode", match[1]);
                    item._parsingHtml = true;
                    item.innerHTML = match[1];
                    node.appendChild(item);
                });
            },
            get innerHTML() {
                return node._html || "";
            },
            removeChild(child) {
                node.childNodes = node.childNodes.filter((item) => item !== child);
                child.parentNode = null;
                if (child.id) nodesById.delete(child.id);
                return child;
            },
            addEventListener(type, handler) {
                (node.listeners[type] ||= []).push(handler);
            },
            contains(other) {
                return other === node || node.childNodes.includes(other);
            },
            closest(selector) {
                if (selector === "[data-print-mode]" && node.attributes["data-print-mode"]) return node;
                return null;
            },
            querySelector(selector) {
                return node.querySelectorAll(selector)[0] || null;
            },
            querySelectorAll(selector) {
                const found = [];
                const visit = (current) => {
                    (current.childNodes || []).forEach((child) => {
                        if (selector === ".dco-print-split" && String(child.className).includes("dco-print-split") && !String(child.className).includes("menu")) found.push(child);
                        if (selector === ".dco-print-cutting-plan" && String(child.className).includes("dco-print-cutting-plan")) found.push(child);
                        if (selector === ".dco-print-split__menu-btn" && String(child.className).includes("dco-print-split__menu-btn")) found.push(child);
                        if (selector === "[data-print-mode]" && child.attributes["data-print-mode"]) found.push(child);
                        visit(child);
                    });
                };
                visit(node);
                return found;
            },
            focus() { node.focused = true; },
            click() {
                const event = {
                    target: node,
                    preventDefault() {},
                    stopPropagation() { event._stopped = true; },
                };
                let current = node;
                while (current) {
                    (current.listeners.click || []).forEach((handler) => handler(event));
                    if (event._stopped) break;
                    current = current.parentNode;
                }
            },
            getBoundingClientRect() {
                return { left: 20, right: 120, top: 20, bottom: 52, width: 100, height: 32 };
            },
        };
        return node;
    }
    const documentElement = element("html");
    documentElement.setAttribute("dir", "rtl");
    const head = element("head");
    const body = element("body");
    const document = {
        documentElement,
        head,
        body,
        createElement: element,
        getElementById(id) { return nodesById.get(id) || null; },
        listeners: {},
        addEventListener(type, handler) {
            (document.listeners[type] ||= []).push(handler);
        },
        removeEventListener(type, handler) {
            document.listeners[type] = (document.listeners[type] || []).filter((item) => item !== handler);
        },
        dispatch(type, event) {
            (document.listeners[type] || []).forEach((handler) => handler(event));
        },
    };
    return { document, body, element };
}

function mountSplit(h) {
    const split = h.element("div");
    split.className = "dco-print-split";
    const main = h.element("button");
    main.className = "dco-print-cutting-plan";
    const menuBtn = h.element("button");
    menuBtn.className = "dco-print-split__menu-btn";
    split.appendChild(main);
    split.appendChild(menuBtn);
    h.body.appendChild(split);
    const printed = [];
    h.api.bindSplitButtons(h.body, {
        onPrint(_event, mode) { printed.push(mode); },
    });
    return { split, main, menuBtn, printed };
}

function load(options = {}) {
    const { document, body, element } = createDom();
    const storage = options.storage || new Map();
    const calls = [];
    const window = {
        localStorage: {
            getItem(key) { return storage.has(key) ? storage.get(key) : null; },
            setItem(key, value) { storage.set(key, String(value)); },
        },
        location: { host: options.host || "site1.local" },
        innerWidth: 1200,
        innerHeight: 800,
        AlmdinaLocale: {
            direction() { return "rtl"; },
            translate(message) { return message; },
        },
        frappe: {
            boot: { sitename: options.site || "site1.local" },
            call(args) {
                calls.push(args.method);
                if (options.failFetch) return Promise.reject(new Error("offline"));
                return Promise.resolve({
                    message: { default_cutting_plan_print_mode: options.serverMode || "plain" },
                });
            },
        },
    };
    const context = vm.createContext({
        window, document, console, Promise, String, Boolean, Object, Map,
        frappe: window.frappe,
        __: (value) => value,
    });
    vm.runInContext(source, context, { filename: "print_options.js" });
    return { window, document, body, element, storage, calls, api: window.AlmdinaCuttingPlanPrintOptions };
}

test("resolver prefers explicit mode, then factory preference, then plain", () => {
    const h = load();
    assert.equal(h.api.resolvePrintMode("colored", "plain"), "colored");
    assert.equal(h.api.resolvePrintMode("plain", "colored"), "plain");
    assert.equal(h.api.resolvePrintMode(null, "colored"), "colored");
    assert.equal(h.api.resolvePrintMode(undefined, "nope"), "plain");
    assert.equal(h.api.printOptionsFromHint({ pieceColoring: false }).pieceColoring, false);
    assert.equal(h.api.printOptionsFromHint({ printMode: "colored" }).pieceColoring, true);
});

test("local preference is site-scoped and used when the server is unreachable", async () => {
    const storage = new Map();
    const first = load({ storage, site: "factory-a.local", serverMode: "colored" });
    await first.api.prefetch();
    assert.equal(first.api.factoryPreference(), "colored");
    const offline = load({ storage, site: "factory-a.local", failFetch: true });
    await offline.api.prefetch();
    assert.equal(offline.api.factoryPreference(), "colored");
    const otherSite = load({ storage, site: "factory-b.local", failFetch: true });
    await otherSite.api.prefetch();
    assert.equal(otherSite.api.factoryPreference(), "plain");
});

test("one-off print mode is not stored as the factory preference", () => {
    const h = load();
    h.api.remember("plain");
    const options = h.api.printOptionsFromHint({ printMode: "colored" });
    assert.equal(options.printMode, "colored");
    assert.equal(h.api.factoryPreference(), "plain");
});

test("split button markup keeps print and menu as one control", () => {
    const h = load();
    const html = h.api.splitButtonHtml({ label: "Print", className: "dco-print-cutting-plan" });
    assert.match(html, /dco-print-split/);
    assert.match(html, /dco-print-cutting-plan/);
    assert.match(html, /dco-print-split__menu-btn/);
    assert.match(html, /aria-haspopup="menu"/);
});

test("the chevron opens the menu without printing", () => {
    const h = load();
    h.api.remember("plain");
    const ui = mountSplit(h);
    ui.menuBtn.click();
    assert.equal(ui.printed.length, 0);
    const menu = h.document.getElementById("dco-cutting-plan-print-mode-menu");
    assert.ok(menu);
    assert.match(menu.innerHTML, /data-print-mode="colored"/);
    assert.match(menu.innerHTML, /Factory preference/);
});

test("choosing a one-off mode prints once and leaves the factory preference unchanged", () => {
    const h = load();
    h.api.remember("plain");
    const ui = mountSplit(h);
    ui.menuBtn.click();
    const menu = h.document.getElementById("dco-cutting-plan-print-mode-menu");
    const colored = menu.querySelectorAll("[data-print-mode]").find((item) => item.getAttribute("data-print-mode") === "colored");
    colored.click();
    assert.deepEqual(ui.printed, ["colored"]);
    assert.equal(h.api.factoryPreference(), "plain");
    assert.equal(h.document.getElementById("dco-cutting-plan-print-mode-menu"), null);
});

test("closing the menu without a choice does not print", () => {
    const h = load();
    const ui = mountSplit(h);
    ui.menuBtn.click();
    h.document.dispatch("keydown", { key: "Escape", preventDefault() {} });
    assert.equal(ui.printed.length, 0);
    assert.equal(h.document.getElementById("dco-cutting-plan-print-mode-menu"), null);
    ui.menuBtn.click();
    h.document.dispatch("mousedown", { target: h.body });
    assert.equal(ui.printed.length, 0);
    assert.equal(h.document.getElementById("dco-cutting-plan-print-mode-menu"), null);
});

test("the main print button prints with the factory preference", () => {
    const h = load();
    h.api.remember("colored");
    const ui = mountSplit(h);
    ui.main.click();
    assert.deepEqual(ui.printed, [null]);
    assert.equal(h.api.printOptionsFromHint(null).printMode, "colored");
});
