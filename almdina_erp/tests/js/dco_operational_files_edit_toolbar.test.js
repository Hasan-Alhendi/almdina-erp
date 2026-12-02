"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function element(className) {
    const classes = new Set(String(className || "").split(/\s+/).filter(Boolean));
    const node = {
        children: [],
        parentElement: null,
        isConnected: true,
        nodeType: 1,
        tagName: "DIV",
        dataset: {},
        _attrs: {},
        _html: "",
        classList: {
            add(name) { classes.add(name); },
            contains(name) { return classes.has(name); },
        },
        getAttribute(name) { return Object.prototype.hasOwnProperty.call(node._attrs, name) ? node._attrs[name] : null; },
        setAttribute(name, value) { node._attrs[name] = String(value); },
        removeAttribute(name) { delete node._attrs[name]; },
        appendChild(child) {
            if (child.parentElement) {
                const index = child.parentElement.children.indexOf(child);
                if (index >= 0) child.parentElement.children.splice(index, 1);
            }
            child.parentElement = node;
            node.children.push(child);
            return child;
        },
        replaceChildren(child) {
            node.children.splice(0, node.children.length);
            if (child) node.appendChild(child);
        },
        remove() {
            const parent = node.parentElement;
            if (!parent) return;
            const index = parent.children.indexOf(node);
            if (index >= 0) parent.children.splice(index, 1);
            node.parentElement = null;
        },
        addEventListener(type, fn) {
            node._listeners = node._listeners || {};
            node._listeners[type] = node._listeners[type] || [];
            node._listeners[type].push(fn);
        },
        closest() { return node; },
        querySelector(selector) { return node.querySelectorAll(selector)[0] || null; },
        querySelectorAll(selector) {
            const found = [];
            const parts = String(selector || "").split(",").map(part => part.trim()).filter(Boolean);
            const visit = current => {
                (current.children || []).forEach(child => {
                    if (parts.some(part => matches(child, part))) found.push(child);
                    visit(child);
                });
            };
            visit(node);
            return found;
        },
    };
    Object.defineProperty(node, "className", {
        get() { return [...classes].join(" "); },
        set(value) {
            classes.clear();
            String(value || "").split(/\s+/).filter(Boolean).forEach(name => classes.add(name));
        },
    });
    Object.defineProperty(node, "childElementCount", { get() { return node.children.length; } });
    Object.defineProperty(node, "innerHTML", {
        get() { return node._html; },
        set(value) {
            node._html = String(value || "");
            node.children.splice(0, node.children.length);
            if (node._html.includes("dco-tab-edit-start")) node.appendChild(element("dco-tab-edit-start"));
        },
    });
    return node;

    function matches(child, selector) {
        const names = [...selector.matchAll(/\.([A-Za-z0-9_-]+)/g)].map(match => match[1]);
        if (names.length && !names.every(name => child.classList.contains(name))) return false;
        const field = selector.match(/\[data-fieldname="([^"]+)"\]/);
        if (field && child.dataset.fieldname !== field[1]) return false;
        const kind = selector.match(/\[data-almdina-tab-edit-kind="([^"]+)"\]/);
        if (kind && child.getAttribute("data-almdina-tab-edit-kind") !== kind[1]) return false;
        return Boolean(names.length || field || kind);
    }
}

const shell = element("dco-form-presentation-shell dco-unified-desktop-header");
const slot = element("dco-tab-edit-toolbar-slot");
shell.appendChild(slot);
let orderAllowed = true;
const frm = {
    doctype: "Door Cutting Order",
    doc: { name: "DCO-1" },
    wrapper: shell,
    page: {},
};
const context = {
    window: {
        addEventListener() {},
        AlmdinaPermissions: { version: () => 1 },
        AlmdinaOrderRevisionUX: { canOfferEditSession: () => orderAllowed },
        AlmdinaUi: {
            button(options) {
                const disabled = options.disabled ? " disabled" : "";
                return `<button class="btn ${options.className || ""}"${disabled}>${options.label || ""}</button>`;
            },
        },
        frappe: {
            utils: { escape_html: value => String(value || "") },
            ui: { form: { on() {} } },
        },
    },
    document: {
        getElementById() { return null; },
        createElement() { return element(""); },
    },
};
context.window.window = context.window;
context.frappe = context.window.frappe;
vm.createContext(context);
vm.runInContext(
    fs.readFileSync(path.join(__dirname, "../../public/js/door_cutting_order/core/door_cutting_order_page_edit_action_ux.js"), "utf8"),
    context
);
const api = context.window.AlmdinaPageEditActionUX;

assert.equal(api.renderToolbar(frm, "operational_files"), true);
const toolbar = shell.querySelector(".dco-tab-edit-toolbar");
assert.equal(toolbar.getAttribute("data-almdina-tab-edit-kind"), "order");
assert.equal(shell.querySelectorAll(".dco-tab-edit-start").length, 1);
assert.equal(toolbar._listeners.click.length, 1);
assert.equal(api.renderToolbar(frm, "operational_files"), true);
assert.equal(shell.querySelectorAll(".dco-tab-edit-toolbar").length, 1);
assert.equal(toolbar._listeners.click.length, 1);

assert.equal(api.renderToolbar(frm, "plan"), true);
assert.equal(shell.querySelector(".dco-tab-edit-toolbar").getAttribute("data-almdina-tab-edit-kind"), "plan");

orderAllowed = false;
assert.equal(api.renderToolbar(frm, "operational_files"), false);
assert.equal(shell.querySelector(".dco-tab-edit-toolbar"), null);
assert.equal(shell.querySelector(".dco-tab-edit-start"), null);

console.log("Operational files edit toolbar tests passed");
