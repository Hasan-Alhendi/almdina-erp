"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const css = fs.readFileSync(path.join(root, "public/css/door_cutting_order_unified_desktop_header.css"), "utf8");
const header = fs.readFileSync(path.join(root, "public/js/door_cutting_order/responsive/door_cutting_order_header_ux.js"), "utf8");
const edit = fs.readFileSync(path.join(root, "public/js/door_cutting_order/core/door_cutting_order_page_edit_action_ux.js"), "utf8");
const assets = fs.readFileSync(path.join(root, "frontend_assets.py"), "utf8");

assert.match(header, /AlmdinaDcoUnifiedDesktopHeader/);
assert.match(header, /dco-unified-tabs-parked/);
assert.match(edit, /dco-form-presentation-shell\.dco-unified-desktop-header/);
assert.match(css, /dco-unified-desktop-header/);
assert.match(css, /min-height: 56px/);
assert.match(css, /display: none !important/);
assert.match(css, /\.nav-link\.active/);
assert.match(css, /dco-tab-edit-save/);
assert.match(css, /dco-tab-edit-cancel/);
assert.equal(css.includes(".dco-mobile-tab-strip"), false);
assert.match(assets, /door_cutting_order_unified_desktop_header\.js/);
assert.match(assets, /door_cutting_order_unified_desktop_header\.css\?v=8/);
assert.match(css, /\.dco-unified-order-actions/);
assert.match(css, /\.dco-unified-navigation-actions/);
assert.match(css, /margin-inline-start: 22px !important/);
assert.match(css, /gap: var\(--dco-nav-cluster-gap, 6px\) !important/);
assert.match(css, /\.dco-unified-order-actions \.btn/);
assert.match(css, /\.btn\.btn-danger:hover:not\(:disabled\):not\(\.disabled\)/);
assert.match(css, /\.dco-dispatch-toolbar-button:hover:not\(:disabled\):not\(\.disabled\)/);
assert.match(css, /150ms ease/);
assert.match(css, /:focus-visible:not\(:disabled\)/);
assert.match(css, /\.page-actions \.custom-actions/);
assert.match(css, /flex-wrap: nowrap !important/);
assert.match(css, /\.dco-page-action-label/);
assert.equal(/\.dco-page-action-with-icon,[\s\S]{0,240}background/.test(css), false);

function element(className) {
    const classes = new Set(String(className || "").split(/\s+/).filter(Boolean));
    const node = {
        children: [],
        parentElement: null,
        isConnected: true,
        style: {},
        dataset: {},
        _attrs: {},
        getAttribute(name) { return Object.prototype.hasOwnProperty.call(this._attrs, name) ? this._attrs[name] : null; },
        setAttribute(name, value) { this._attrs[name] = String(value); },
        classList: {
            add(name) { classes.add(name); },
            remove(name) { classes.delete(name); },
            contains(name) { return classes.has(name); },
        },
        matches(selector) {
            return selector.split(",").some(part => classes.has(part.trim().replace(/^\./, "")));
        },
        appendChild(child) {
            if (child.parentElement) child.parentElement.children.splice(child.parentElement.children.indexOf(child), 1);
            child.parentElement = node;
            node.children.push(child);
            return child;
        },
        insertBefore(child, anchor) {
            if (child.parentElement) child.parentElement.children.splice(child.parentElement.children.indexOf(child), 1);
            child.parentElement = node;
            const index = anchor ? node.children.indexOf(anchor) : -1;
            if (index < 0) node.children.push(child);
            else node.children.splice(index, 0, child);
            return child;
        },
        querySelector(selector) {
            return node.querySelectorAll(selector)[0] || null;
        },
        querySelectorAll(selector) {
            const found = [];
            const want = selector.split(",").map(part => part.trim().replace(/^\./, "")).filter(Boolean);
            const visit = current => {
                (current.children || []).forEach(child => {
                    if (want.some(name => child.classList && child.classList.contains(name))) found.push(child);
                    visit(child);
                });
            };
            visit(node);
            return found;
        },
        closest(selector) {
            let current = node;
            const name = String(selector || "").split(".").filter(Boolean);
            while (current) {
                if (name.every(part => current.classList && current.classList.contains(part))) return current;
                current = current.parentElement;
            }
            return null;
        },
        addEventListener(type, fn) {
            node._listeners = node._listeners || {};
            node._listeners[type] = node._listeners[type] || [];
            node._listeners[type].push(fn);
        },
        click() {
            (node._listeners && node._listeners.click || []).forEach(fn => fn());
        },
    };
    Object.defineProperty(node, "firstChild", { get() { return node.children[0] || null; } });
    Object.defineProperty(node, "lastChild", { get() { return node.children[node.children.length - 1] || null; } });
    Object.defineProperty(node, "className", {
        get() { return [...classes].join(" "); },
        set(value) {
            classes.clear();
            String(value || "").split(/\s+/).filter(Boolean).forEach(name => classes.add(name));
        },
    });
    return node;
}

function harness(width, pointer) {
    const listeners = { click: 0 };
    const shell = element("dco-form-presentation-shell");
    const head = element("page-head dco-responsive-head");
    const content = element("page-head-content");
    const title = element("page-title");
    title.textContent = "DCO-1 Draft";
    const cluster = element("standard-items-section");
    const actions = element("page-actions");
    const menu = element("menu-btn-group");
    actions.appendChild(menu);
    cluster.appendChild(actions);
    content.appendChild(title);
    content.appendChild(cluster);
    head.appendChild(content);
    const form = element("dco-operator-form");
    const tabs = element("form-tabs-list dco-sticky-tabs");
    const list = element("form-tabs");
    list.addEventListener("click", () => { listeners.click += 1; });
    const fields = ["order_tab", "results_tab", "operational_files_tab", "cost_tab"];
    const links = fields.map(field => {
        const item = element("nav-item");
        item.dataset.fieldname = field;
        const link = element(field === "order_tab" ? "nav-link active" : "nav-link");
        item.appendChild(link);
        list.appendChild(item);
        return link;
    });
    const slot = element("dco-tab-edit-toolbar-slot");
    const editButton = element("dco-tab-edit-start");
    const saveButton = element("dco-tab-edit-save");
    const cancelButton = element("dco-tab-edit-cancel");
    slot.appendChild(editButton);
    slot.appendChild(saveButton);
    slot.appendChild(cancelButton);
    list.appendChild(slot);
    tabs.appendChild(list);
    form.appendChild(tabs);
    shell.appendChild(head);
    shell.appendChild(form);
    const window = {
        innerWidth: width,
        screen: { width, height: 900 },
        matchMedia() { return { matches: pointer === "coarse" }; },
    };
    const document = {
        documentElement: { clientWidth: width },
        createElement() { return element(""); },
    };
    const context = { window, document };
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(root, "public/js/responsive_device.js"), "utf8"), context);
    vm.runInContext(fs.readFileSync(path.join(root, "public/js/door_cutting_order/responsive/door_cutting_order_unified_desktop_header.js"), "utf8"), context);
    const frm = {
        _dco_presentation_root: form,
        _dco_presentation_head: head,
        _dco_presentation_page_container: shell,
        _dco_fixed_tabs: tabs,
        _dco_tabs_placeholder: element("dco-tabs-fixed-placeholder"),
    };
    frm._dco_tabs_placeholder.style.height = "44px";
    return { frm, api: context.window.AlmdinaDcoUnifiedDesktopHeader, head, content, actions, tabs, list, slot, links, listeners, editButton, saveButton, cancelButton, window, viewport: document.documentElement };
}

const desktop = harness(1440, "fine");
assert.equal(desktop.api.REMOVED_TAB_STRIP_PX, 70);
assert.equal("UNIFIED_DESKTOP_HEADER_EXPERIMENT" in desktop.api, false);
assert.equal(desktop.api.sync(desktop.frm), true);
assert.equal(desktop.api.sync(desktop.frm), true);
assert.equal(desktop.api.isReady(desktop.frm), true);
assert.equal(desktop.api.isReady(null), false);
assert.equal(desktop.head.classList.contains("dco-unified-desktop-header"), true);
assert.equal(desktop.tabs.classList.contains("dco-unified-tabs-parked"), true);
assert.equal(desktop.actions.parentElement.classList.contains("standard-items-section"), true);
assert.notEqual(desktop.actions.parentElement, desktop.content);
const host = desktop.content.children[1];
assert.equal(host.classList.contains("dco-unified-desktop-tabs"), true);
assert.equal(desktop.content.children[2].classList.contains("standard-items-section"), true);
assert.equal(host.children[0], desktop.list);
assert.equal(desktop.list.children.filter(item => item.classList.contains("nav-item")).map(item => item.dataset.fieldname).join(","), "order_tab,results_tab,operational_files_tab,cost_tab");
const orderGroup = desktop.actions.firstChild;
assert.equal(orderGroup.classList.contains("dco-unified-order-actions"), true);
assert.equal(orderGroup.firstChild, desktop.slot);
const navGroup = desktop.actions.children[1];
assert.equal(navGroup.classList.contains("dco-unified-navigation-actions"), true);
assert.equal(navGroup.firstChild.classList.contains("menu-btn-group"), true);
assert.equal(desktop.actions.querySelectorAll(".dco-unified-order-actions").length, 1);
assert.equal(desktop.actions.querySelectorAll(".dco-unified-navigation-actions").length, 1);
assert.equal(desktop.slot.children.includes(desktop.editButton), true);
assert.equal(desktop.slot.children.includes(desktop.saveButton), true);
assert.equal(desktop.slot.children.includes(desktop.cancelButton), true);
assert.equal(desktop.tabs.querySelectorAll(".nav-item").length, 0);
assert.equal(desktop.tabs.style.display, "none");
assert.equal(desktop.tabs.style.height, "0px");
assert.equal(desktop.frm._dco_tabs_placeholder.style.height, "0px");
desktop.list.click();
assert.equal(desktop.listeners.click, 1);
desktop.api.sync(desktop.frm);
desktop.list.click();
assert.equal(desktop.listeners.click, 2);
assert.equal(desktop.list._listeners.click.length, 1);
assert.equal(desktop.content.querySelectorAll(".dco-unified-desktop-tabs").length, 1);
assert.equal(desktop.actions.querySelectorAll(".dco-tab-edit-save").length, 1);
const rebuilt = element("nav-item");
rebuilt.dataset.fieldname = "order_tab";
desktop.list.appendChild(rebuilt);
assert.equal(desktop.head.querySelectorAll(".nav-item").length, 5);
// Frappe may keep the tabs wrapper but replace the parked native list. The
// stale list must make readiness fail until sync adopts the replacement.
const rebuiltSurface = harness(1440, "fine");
rebuiltSurface.api.sync(rebuiltSurface.frm);
const replacedList = element("form-tabs");
replacedList.appendChild(element("nav-item"));
rebuiltSurface.list.isConnected = false;
rebuiltSurface.tabs.appendChild(replacedList);
assert.equal(rebuiltSurface.api.isReady(rebuiltSurface.frm), false);
assert.equal(rebuiltSurface.api.sync(rebuiltSurface.frm), true);
assert.equal(rebuiltSurface.api.isReady(rebuiltSurface.frm), true);
assert.equal(rebuiltSurface.content.querySelectorAll(".dco-unified-desktop-tabs")[0].children.length, 1);
const cancelAction = element("btn dco-page-action-with-icon");
const cancelLabel = element("dco-page-action-label");
cancelLabel.textContent = "Cancel order";
cancelAction.appendChild(cancelLabel);
desktop.actions.appendChild(cancelAction);
assert.equal(desktop.api.sync(desktop.frm), true);
assert.equal(cancelAction.getAttribute("aria-label"), "Cancel order");
assert.equal(cancelAction.getAttribute("title"), "Cancel order");
assert.equal(cancelLabel.textContent, "Cancel order");
assert.equal(cancelAction._listeners, undefined);
assert.equal(cancelAction.parentElement.classList.contains("dco-unified-order-actions"), true);
assert.equal(desktop.actions.querySelectorAll(".dco-unified-order-actions").length, 1);
assert.equal(desktop.tabs.querySelectorAll(".nav-item").length, 0);

const phone = harness(390, "coarse");
phone.api.sync(phone.frm);
assert.equal(phone.api.isReady(phone.frm), true);
assert.equal(phone.api.isActive(phone.frm), false);
assert.equal(phone.head.classList.contains("dco-unified-desktop-header"), false);
assert.equal(phone.list.children.length, 5);
assert.equal(phone.actions.querySelector(".dco-unified-order-actions"), null);
assert.equal(phone.list.children[4], phone.slot);

const tablet = harness(1200, "coarse");
tablet.api.sync(tablet.frm);
assert.equal(tablet.api.isReady(tablet.frm), true);
assert.equal(tablet.api.isActive(tablet.frm), false);
assert.equal(tablet.tabs.classList.contains("dco-unified-tabs-parked"), false);
assert.equal(tablet.list.children.length, 5);

const unavailable = harness(1440, "fine");
unavailable.api.sync(unavailable.frm);
delete unavailable.window.AlmdinaResponsiveDevice;
assert.equal(unavailable.api.isReady(unavailable.frm), false);
unavailable.api.sync(unavailable.frm);
assert.equal(unavailable.api.isActive(unavailable.frm), false);
assert.equal(unavailable.api.isReady(unavailable.frm), true);

const resized = harness(1440, "fine");
resized.api.sync(resized.frm);
resized.window.innerWidth = 390;
resized.viewport.clientWidth = 390;
resized.api.sync(resized.frm);
assert.equal(resized.api.isActive(resized.frm), false);
assert.equal(resized.api.isReady(resized.frm), true);

const late = harness(1600, "fine");
late.list.children.pop();
late.slot.parentElement = null;
assert.equal(late.api.sync(late.frm), true);
assert.equal(late.actions.querySelector(".dco-tab-edit-toolbar-slot"), null);
late.list.appendChild(late.slot);
assert.equal(late.api.sync(late.frm), true);
assert.equal(late.actions.querySelector(".dco-unified-order-actions").firstChild, late.slot);
assert.equal(late.list.querySelectorAll(".dco-tab-edit-save").length, 0);

desktop.api.restore(desktop.frm);
assert.equal(desktop.api.isActive(desktop.frm), false);
assert.equal(desktop.list.parentElement, desktop.tabs);
assert.equal(desktop.list.children[desktop.list.children.length - 1], desktop.slot);
assert.equal(desktop.tabs.style.display, undefined);
assert.equal(desktop.head.classList.contains("dco-unified-desktop-header"), false);
assert.equal(desktop.actions.querySelector(".dco-unified-order-actions"), null);
assert.equal(desktop.actions.querySelector(".dco-unified-navigation-actions"), null);
assert.equal(desktop.actions.querySelector(".menu-btn-group").parentElement, desktop.actions);

console.log("Unified desktop header tests passed");
