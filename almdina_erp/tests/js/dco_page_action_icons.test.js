"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const source = fs.readFileSync(
    path.join(root, "public/js/door_cutting_order/core/door_cutting_order_page_action_icons.js"),
    "utf8"
);
const presentationCss = fs.readFileSync(
    path.join(root, "public/css/door_cutting_order_form_presentation.css"),
    "utf8"
);
const tabCss = fs.readFileSync(
    path.join(root, "public/css/door_cutting_order_form_tab_layout.css"),
    "utf8"
);
const assets = fs.readFileSync(path.join(root, "frontend_assets.py"), "utf8");
const catalog = fs.readFileSync(path.join(root, "translations/ar.csv"), "utf8");

assert.match(assets, /door_cutting_order_page_action_icons\.js/);
assert.match(assets, /door_cutting_order_form_presentation\.css\?v=7/);
assert.match(assets, /door_cutting_order_form_tab_layout\.css\?v=12/);
assert.match(assets, /door_cutting_order_unified_desktop_header\.css\?v=8/);
assert.match(presentationCss, /--dco-nav-cluster-gap:\s*6px/);
assert.match(presentationCss, /--dco-nav-end-inset/);
assert.match(presentationCss, /\.page-icon-group/);
assert.match(tabCss, /\.dco-whatsapp-send-measurements/);
assert.match(tabCss, /#e8f6ed/);
assert.match(tabCss, /#167a42/);
assert.match(tabCss, /\.dco-page-action-icon/);
assert.match(tabCss, /\.dco-page-action-icon-only/);
assert.match(tabCss, /\.dco-page-action-tone-primary/);
assert.match(tabCss, /var\(--alm-accent, #2563eb\)/);
assert.match(tabCss, /#fff4e5/);
assert.match(tabCss, /#382b1b/);
assert.match(tabCss, /#fbbf77/);
assert.match(tabCss, /var\(--alm-control-surface, #262626\)/);
assert.ok(catalog.includes("Share Changes,مشاركة التعديلات"));

class FakeClassList {
    constructor() { this.values = new Set(); }
    add(...values) { values.forEach((value) => this.values.add(value)); }
    contains(value) { return this.values.has(value); }
    toggle(name, force) {
        const next = force == null ? !this.values.has(name) : Boolean(force);
        if (next) this.values.add(name);
        else this.values.delete(name);
        return next;
    }
}

function fakeButton(text) {
    const children = [];
    const node = {
        nodeType: 1,
        isConnected: true,
        classList: new FakeClassList(),
        textContent: text,
        attributes: {},
        title: "",
        children,
        setAttribute(name, value) { this.attributes[name] = String(value); },
        getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null; },
        prepend(...nodes) {
            nodes.reverse().forEach((child) => children.unshift(child));
            this.childElementCount = children.length;
        },
        querySelector(selector) {
            if (selector.includes("data-dco-action-icon")) {
                return children.find((child) => child.getAttribute && child.getAttribute("data-dco-action-icon")) || null;
            }
            if (selector.includes("data-dco-action-label")) {
                return children.find((child) => child.getAttribute && child.getAttribute("data-dco-action-label")) || null;
            }
            return null;
        },
        replaceChildren(...nodes) {
            children.length = 0;
            nodes.forEach((child) => children.push(child));
            this.childElementCount = children.length;
        },
        append(...nodes) {
            nodes.forEach((child) => children.push(child));
            this.childElementCount = children.length;
        },
        get childElementCount() { return children.length; },
        set childElementCount(_value) {},
    };
    return node;
}

function fakeElement(tag) {
    const attributes = {};
    const children = [];
    return {
        tagName: String(tag || "span").toUpperCase(),
        children,
        className: "",
        textContent: "",
        innerHTML: "",
        childElementCount: 0,
        setAttribute(name, value) { attributes[name] = String(value); },
        getAttribute(name) { return Object.prototype.hasOwnProperty.call(attributes, name) ? attributes[name] : null; },
        append(...nodes) {
            nodes.forEach((child) => children.push(child));
            this.childElementCount = children.length;
        },
    };
}

const context = {
    window: {},
    document: {
        createElement(tag) { return fakeElement(tag); },
    },
    String,
    Object,
    Boolean,
};
context.window = context;
vm.createContext(context);
vm.runInContext(source, context);

const api = context.window.AlmdinaDcoPageActionIcons;
assert.ok(api);
const button = fakeButton("Notes");
assert.equal(api.ensure(button, { icon: "message-square", label: "Notes 2" }), true);
assert.equal(button.classList.contains("dco-page-action-with-icon"), true);
assert.equal(button.querySelector("[data-dco-action-label]").textContent, "Notes 2");
assert.equal(button.querySelector("[data-dco-action-icon]").getAttribute("data-dco-action-icon"), "message-square");
assert.equal(api.ensure(button, { icon: "message-square", label: "Notes 3" }), true);
assert.equal(
    button.children.filter((child) => child.getAttribute && child.getAttribute("data-dco-action-icon")).length,
    1
);
assert.equal(button.querySelector("[data-dco-action-label]").textContent, "Notes 3");
assert.match(api.iconMarkup("whatsapp"), /currentColor/);
assert.doesNotMatch(api.iconMarkup("whatsapp"), /emoji/);
assert.equal(button.classList.contains("dco-page-action-icon-only"), false);

const start = fakeButton("Start work");
assert.equal(api.ensure(start, {
    icon: "play",
    label: "بدء العمل",
    presentation: "labeled",
    tone: "primary",
    stagePrimary: true,
}), true);
assert.equal(start.classList.contains("dco-page-action-tone-primary"), true);
assert.equal(start.classList.contains("dco-stage-primary-action"), true);
assert.equal(start.classList.contains("dco-page-action-icon-only"), false);
assert.equal(start.querySelector("[data-dco-action-label]").textContent, "بدء العمل");
assert.equal(start.querySelector("[data-dco-action-icon]").getAttribute("data-dco-action-icon"), "play");

const worker = fakeButton("Change worker");
assert.equal(api.ensure(worker, {
    icon: "user-round-cog",
    label: "تغيير العامل",
    presentation: "icon",
    tone: "neutral",
}), true);
assert.equal(worker.classList.contains("dco-page-action-icon-only"), true);
assert.equal(worker.getAttribute("aria-label"), "تغيير العامل");
assert.equal(worker.title, "تغيير العامل");

const menu = fakeButton("");
const menuLabel = fakeElement("span");
menuLabel.className = "es-button__label";
menuLabel.textContent = "نسخ الطلب";
menuLabel.classList = new FakeClassList();
const caret = fakeElement("svg");
menu.append(menuLabel, caret);
const previousQuery = menu.querySelector.bind(menu);
menu.querySelector = (selector) => {
    if (selector === ".es-button__label") return menuLabel;
    return previousQuery(selector);
};
assert.equal(api.presentMenu(menu, { icon: "copy", label: "نسخ الطلب", tone: "neutral" }), true);
assert.equal(menu.classList.contains("dco-page-action-menu"), true);
assert.equal(menu.classList.contains("dco-page-action-icon-only"), true);
assert.equal(menu.getAttribute("aria-label"), "نسخ الطلب");
assert.equal(menu.children.includes(caret), true);
assert.equal(menu.querySelector("[data-dco-action-icon]").getAttribute("data-dco-action-icon"), "copy");
assert.equal(api.presentMenu(menu, { icon: "copy", label: "نسخ الطلب", tone: "neutral" }), true);
assert.equal(
    menu.children.filter((child) => child.getAttribute && child.getAttribute("data-dco-action-icon")).length,
    1
);

const shopFloor = fs.readFileSync(
    path.join(root, "public/js/door_cutting_order/production/shop_floor_order_ux.js"),
    "utf8"
);
const lifecycle = fs.readFileSync(
    path.join(root, "public/js/door_cutting_order/core/order_lifecycle.js"),
    "utf8"
);
const toolbar = fs.readFileSync(
    path.join(root, "public/js/door_cutting_order/core/door_cutting_order_toolbar_stability_ux.js"),
    "utf8"
);
const headerCss = fs.readFileSync(
    path.join(root, "public/css/door_cutting_order_unified_desktop_header.css"),
    "utf8"
);
assert.match(shopFloor, /icon: "play"/);
assert.match(shopFloor, /tone: "primary"/);
assert.match(shopFloor, /icon: "user-round-cog"/);
assert.match(shopFloor, /icon: "undo"/);
assert.match(shopFloor, /tone: "success"/);
assert.match(shopFloor, /frm\.add_custom_button\(translate\("Start work"\)/);
assert.match(shopFloor, /frm\.add_custom_button\(translate\("Return to a previous stage"\), \(\) => openRevertDialog\(frm\)\);/);
assert.match(lifecycle, /icon: "file-input"/);
assert.doesNotMatch(lifecycle, /icon: "file-pen"/);
assert.match(lifecycle, /icon: "circle-x"/);
assert.match(headerCss, /\.btn-danger\.dco-page-action-with-icon \{[\s\S]*?border-radius: 999px !important;/);
assert.match(lifecycle, /tone: "warning"/);
assert.match(toolbar, /dco-stage-primary-action/);
assert.match(toolbar, /icon: "copy"/);
assert.match(toolbar, /\["Start work", 89\]/);
assert.match(toolbar, /\["Cancel the order", 90\]/);
assert.match(toolbar, /\["بدء العمل", 89\]/);
assert.match(tabCss, /\.dco-notes-toolbar-button,\s*\n\.dco-form-presentation-shell \.page-head \.dco-notes-toolbar-button \{\s*\n\s*border-radius: 999px;/);
assert.match(headerCss, /gap: var\(--dco-nav-cluster-gap, 6px\) !important/);
assert.match(headerCss, /\.dco-page-action-tone-primary \.dco-page-action-label/);

console.log("dco page action icons contract passed");
