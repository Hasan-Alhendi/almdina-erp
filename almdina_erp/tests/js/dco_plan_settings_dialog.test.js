"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function element(tag, className) {
    const classes = new Set(String(className || "").split(/\s+/).filter(Boolean));
    const listeners = {};
    const node = {
        nodeType: 1,
        tagName: String(tag || "div").toUpperCase(),
        children: [],
        parentNode: null,
        parentElement: null,
        hidden: false,
        inert: false,
        disabled: false,
        classList: {
            contains: name => classes.has(name),
            add: name => classes.add(name),
            remove: name => classes.delete(name),
            toggle(name, force) {
                const next = force === undefined ? !classes.has(name) : Boolean(force);
                if (next) classes.add(name);
                else classes.delete(name);
                return next;
            },
        },
        style: { props: {}, setProperty(name, value) { this.props[name] = value; } },
        dataset: {},
        attributes: {},
        textContent: "",
        tabIndex: 0,
        setAttribute(name, value) { node.attributes[name] = String(value); },
        getAttribute(name) { return Object.prototype.hasOwnProperty.call(node.attributes, name) ? node.attributes[name] : null; },
        removeAttribute(name) { delete node.attributes[name]; },
        addEventListener(type, handler, capture) {
            const key = `${capture ? "c" : "b"}:${type}`;
            listeners[key] = listeners[key] || [];
            listeners[key].push(handler);
        },
        dispatch(type, event) {
            const payload = {
                ...event,
                target: event.target || node,
                currentTarget: node,
                preventDefault() {},
                stopPropagation() { payload.stopped = true; },
            };
            (listeners[`c:${type}`] || []).forEach(handler => handler(payload));
            if (payload.stopped) return payload;
            (listeners[`b:${type}`] || []).forEach(handler => handler(payload));
            return payload;
        },
        appendChild(child) {
            child.parentNode = node;
            child.parentElement = node;
            node.children.push(child);
            return child;
        },
        prepend(child) {
            child.parentNode = node;
            child.parentElement = node;
            node.children.unshift(child);
            return child;
        },
        append(...children) { children.forEach(child => node.appendChild(child)); },
        remove() {
            const parent = node.parentNode;
            if (!parent) return;
            parent.children = parent.children.filter(child => child !== node);
            node.parentNode = null;
            node.parentElement = null;
        },
        querySelector(selector) { return node.querySelectorAll(selector)[0] || null; },
        querySelectorAll(selector) {
            const want = String(selector || "");
            const found = [];
            const visit = current => {
                const className = [...(current.classList ? [] : [])];
                const matches = want.startsWith(".")
                    ? current.classList && current.classList.contains(want.slice(1).split(" ")[0])
                    : false;
                const attr = want.match(/\[data-fieldname="([^"]+)"\]/);
                const role = want.match(/\[data-role='([^']+)'\]/) || want.match(/\[data-role="([^"]+)"\]/);
                const ok = matches
                    || (attr && current.getAttribute("data-fieldname") === attr[1])
                    || (role && current.getAttribute("data-role") === role[1])
                    || (want === "input" && current.tagName === "INPUT")
                    || (want === "h2" && current.tagName === "H2")
                    || (want === ".dco-recalculate-plan" && current.classList && current.classList.contains("dco-recalculate-plan"));
                if (current !== node && ok) found.push(current);
                (current.children || []).forEach(visit);
            };
            visit(node);
            return found;
        },
        contains(child) {
            let current = child;
            while (current) {
                if (current === node) return true;
                current = current.parentNode;
            }
            return false;
        },
        focus() { node.focused = true; document.activeElement = node; },
        get className() { return [...classes].join(" "); },
        set className(value) {
            classes.clear();
            String(value || "").split(/\s+/).filter(Boolean).forEach(name => classes.add(name));
        },
        closest(selector) {
            let current = node;
            while (current) {
                if (selector === ".dco-recalculate-plan" && current.classList && current.classList.contains("dco-recalculate-plan")) return current;
                if (selector.startsWith(".") && current.classList && current.classList.contains(selector.slice(1))) return current;
                current = current.parentNode;
            }
            return null;
        },
    };
    node.className = className || "";
    return node;
}

const body = element("body");
const root = element("div", "dco-form");
const tools = element("div", "dco-plan-context-tools");
const slot = element("div", "dco-plan-workspace-settings-slot");
root.append(tools, slot);
body.appendChild(root);
const document = {
    body,
    documentElement: element("html"),
    activeElement: null,
    scrollingElement: null,
    head: { appendChild(node) { document._style = node; } },
    getElementById(id) { return document._style && document._style.id === id ? document._style : null; },
    createElement: tag => element(tag),
    querySelector(selector) { return body.querySelector(selector); },
    querySelectorAll(selector) { return body.querySelectorAll(selector); },
    contains: child => body.contains(child),
};
document.scrollingElement = document.documentElement;
document.documentElement.scrollTop = 240;

const phone = { value: true };
const presentations = {
    System: { rows: [{ fieldname: "trim_margin_mm", label: "Margin", value: "10", suffix: "mm" }], note: "" },
    Custom: { rows: [{ fieldname: "trim_margin_mm", label: "Margin", value: "18", suffix: "mm" }], note: "" },
};
const window = {
    innerWidth: 390,
    scrollY: 240,
    scrollTo(x, y) { window.scrollY = y; },
    addEventListener() {},
    visualViewport: { height: 640, addEventListener() {} },
    AlmdinaResponsiveDevice: { isPhoneDevice: () => phone.value },
    AlmdinaLocale: { translate: message => message },
    AlmdinaPlanEditSessionUX: { isEditing: frm => Boolean(frm.editing) },
    AlmdinaPlanSettingsSummaryUX: {
        readPresentation: frm => presentations[frm.__almdina_active_plan_tab || "System"],
    },
    cur_frm: null,
};
const frm = {
    doctype: "Door Cutting Order",
    wrapper: root,
    editing: false,
    dirty: false,
    __almdina_active_plan_tab: "System",
    __almdinaRecalculateInflight: false,
};
window.cur_frm = frm;

const source = fs.readFileSync(path.join(
    __dirname,
    "../../public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_settings_dialog_ux.js"
), "utf8");
const styles = fs.readFileSync(path.join(__dirname, "../../public/css/door_cutting_order_plan_workspace_layout.css"), "utf8");
assert.match(styles, /\.dco-plan-settings-phone \[data-fieldname="cutting_plan_html"\] \.dco-plan-workspace-boards-slot/);
assert.match(styles, /\.dco-plan-settings-phone \[data-fieldname="cutting_plan_html"\] \.dco-drawing-guide\.is-open/);
assert.match(styles, /\.dco-plan-settings-phone \[data-fieldname="cutting_plan_html"\] \.dco-drawing-guide \.dco-drawing-guide__toggle/);
assert.doesNotMatch(styles, /\[data-fieldname="cutting_plan_html"\] \.dco-sheet-card[^{]*display:\s*none/);
vm.runInNewContext(source, { window, document, __: message => message }, {
    filename: "door_cutting_order_plan_settings_dialog_ux.js",
});
const dialog = window.AlmdinaPlanSettingsDialogUX;

dialog.sync(frm);
dialog.sync(frm);
assert.equal(tools.querySelectorAll(".dco-plan-settings-dialog-btn").length, 1);
assert.equal(root.classList.contains("dco-plan-settings-phone"), true);
assert.equal(slot.inert, true);
const button = tools.querySelector(".dco-plan-settings-dialog-btn");
assert.equal(button.getAttribute("aria-label"), "Cutting settings");
assert.equal(button.getAttribute("title"), "Cutting settings");

tools.textContent = "";
tools.children = [];
dialog.sync(frm);
assert.equal(tools.querySelectorAll(".dco-plan-settings-dialog-btn").length, 1);

document.documentElement.scrollTop = 240;
window.scrollY = 240;
dialog.open(frm);
document.documentElement.scrollTop = 0;
window.scrollY = 0;
const shell = document.querySelector(".dco-plan-settings-dialog");
assert.equal(dialog.isOpen(), true);
assert.equal(shell.getAttribute("role"), "dialog");
assert.equal(shell.getAttribute("aria-modal"), "true");
assert.equal(shell.querySelector("input"), null);
assert.equal(
    shell.querySelector("[data-fieldname=\"trim_margin_mm\"]").querySelector(".dco-plan-settings-dialog__value").textContent,
    "10 mm"
);
assert.equal(shell.querySelector(".dco-plan-settings-dialog__footer").querySelector(".dco-recalculate-plan"), null);
assert.equal(frm.dirty, false);
dialog.close();
assert.equal(dialog.isOpen(), false);
assert.equal(frm.dirty, false);
assert.equal(document.documentElement.scrollTop, 240);
assert.equal(window.scrollY, 240);

frm.__almdina_active_plan_tab = "Custom";
dialog.open(frm);
assert.equal(
    shell.querySelector("[data-fieldname=\"trim_margin_mm\"]").querySelector(".dco-plan-settings-dialog__value").textContent,
    "18 mm"
);
dialog.noteRecalculation(frm, false);
assert.equal(shell.querySelector(".dco-plan-settings-dialog__status").textContent, "The cutting plan was not updated.");
frm.__almdina_active_plan_tab = "System";
dialog.sync(frm);
assert.equal(shell.querySelector(".dco-plan-settings-dialog__status").textContent, "");
dialog.close();

const input = element("input");
input.value = "10";
input.className = "";
const recalc = element("button", "dco-recalculate-plan");
const recalcSlot = element("div");
recalcSlot.setAttribute("data-role", "recalc");
recalcSlot.appendChild(recalc);
const actionBar = element("div", "dco-plan-settings-editor__action-bar");
actionBar.appendChild(recalcSlot);
const editor = element("section", "dco-plan-settings-editor");
editor.append(input, actionBar);
slot.appendChild(editor);
frm.editing = true;
let recalcClicks = 0;
dialog.open(frm);
shell.addEventListener("click", () => { recalcClicks += 1; });
assert.equal(editor.parentNode && editor.parentNode.className, "dco-plan-settings-dialog__fields");
assert.equal(shell.querySelector(".dco-plan-settings-dialog__fields").querySelector("input") === input, true);
assert.equal(shell.querySelector(".dco-plan-settings-dialog__footer").contains(recalc), true);
input.value = "12";
shell.dispatch("click", { target: recalc });
shell.dispatch("click", { target: recalc, preventDefault() {}, stopPropagation() { this.stopped = true; } });
assert.equal(recalcClicks, 1);
assert.equal(recalc.getAttribute("aria-busy"), "true");
dialog.noteRecalculation(frm, false);
assert.equal(dialog.isOpen(), true);
assert.equal(shell.querySelector(".dco-plan-settings-dialog__fields").contains(editor) === true, true);
assert.equal(recalc.getAttribute("aria-busy"), null);
dialog.close();
assert.equal(editor.parentNode === slot, true);
assert.equal(input.value, "12");
assert.equal(frm.dirty, false);
dialog.open(frm);
assert.equal(shell.querySelector("input") === input, true);
assert.equal(input.value, "12");
shell.dispatch("keydown", { key: "Escape", preventDefault() {} });
assert.equal(dialog.isOpen(), false);
assert.equal(frm.dirty, false);

dialog.open(frm);
phone.value = false;
window.innerWidth = 1280;
dialog.sync(frm);
assert.equal(root.classList.contains("dco-plan-settings-phone"), false);
assert.equal(tools.querySelector(".dco-plan-settings-dialog-btn"), null);
assert.equal(editor.parentNode === slot, true);
assert.equal(slot.inert, false);
assert.equal(dialog.isOpen(), false);

console.log("DCO plan settings dialog tests passed");
