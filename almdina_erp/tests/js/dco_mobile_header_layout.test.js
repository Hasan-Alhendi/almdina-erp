"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function matchSimple(node, selector) {
    if (!node) return false;
    if (selector.startsWith(".")) return node.classList.contains(selector.slice(1));
    const tagged = selector.match(/^([a-z]+)\.([A-Za-z0-9_-]+)$/);
    if (tagged) return node.tag === tagged[1] && node.classList.contains(tagged[2]);
    return node.tag === selector;
}

function match(node, selector) {
    const parts = String(selector || "").split(",").map(part => part.trim()).filter(Boolean);
    return parts.some(part => {
        if (part.includes(" > ")) {
            const [parentSel, childSel] = part.split(" > ");
            return matchSimple(node.parentElement, parentSel.trim()) && matchSimple(node, childSel.trim());
        }
        if (part.includes(" ")) {
            const [ancestor, self] = part.split(/\s+/);
            if (!matchSimple(node, self)) return false;
            let current = node.parentElement;
            while (current) {
                if (matchSimple(current, ancestor)) return true;
                current = current.parentElement;
            }
            return false;
        }
        return matchSimple(node, part);
    });
}

function el(tag, className) {
    const node = {
        tag,
        children: [],
        parentElement: null,
        textContent: "",
        hidden: false,
        disabled: false,
        attributes: {},
        style: { removeProperty() {} },
        classList: null,
    };
    const classes = new Set(String(className || "").split(/\s+/).filter(Boolean));
    Object.defineProperty(node, "className", {
        get() { return [...classes].join(" "); },
        set(value) {
            classes.clear();
            String(value || "").split(/\s+/).filter(Boolean).forEach(name => classes.add(name));
        },
    });
    node.classList = {
        contains: name => classes.has(name),
        add: (...names) => names.forEach(name => classes.add(name)),
        remove: (...names) => names.forEach(name => classes.delete(name)),
        toggle(name, force) {
            const next = force == null ? !classes.has(name) : Boolean(force);
            if (next) classes.add(name);
            else classes.delete(name);
            return next;
        },
    };
    node.setAttribute = (name, value) => { node.attributes[name] = String(value); };
    node.getAttribute = name => (Object.prototype.hasOwnProperty.call(node.attributes, name) ? node.attributes[name] : null);
    node.removeAttribute = name => { delete node.attributes[name]; };
    node.appendChild = child => {
        child.parentElement = node;
        node.children.push(child);
        return child;
    };
    node.insertBefore = (child, next) => {
        child.parentElement = node;
        const index = next ? node.children.indexOf(next) : -1;
        if (index < 0) node.children.push(child);
        else node.children.splice(index, 0, child);
        return child;
    };
    node.remove = () => {
        const parent = node.parentElement;
        if (!parent) return;
        const index = parent.children.indexOf(node);
        if (index >= 0) parent.children.splice(index, 1);
        node.parentElement = null;
    };
    node.matches = selector => match(node, selector);
    node.closest = selector => {
        let current = node;
        while (current) {
            if (current.matches && current.matches(selector)) return current;
            current = current.parentElement;
        }
        return null;
    };
    node.querySelectorAll = selector => {
        const found = [];
        const visit = current => {
            current.children.forEach(child => {
                if (match(child, selector)) found.push(child);
                visit(child);
            });
        };
        visit(node);
        return found;
    };
    node.querySelector = selector => node.querySelectorAll(selector)[0] || null;
    Object.defineProperty(node, "nextSibling", {
        get() {
            if (!node.parentElement) return null;
            const list = node.parentElement.children;
            return list[list.indexOf(node) + 1] || null;
        },
    });
    Object.defineProperty(node, "isConnected", {
        get() {
            let current = node;
            while (current) {
                if (current._connected) return true;
                current = current.parentElement;
            }
            return false;
        },
    });
    return node;
}

function button(label, className) {
    const node = el("button", className || "");
    node.textContent = label;
    node.click = () => { node.clicked = (node.clicked || 0) + 1; };
    return node;
}

const head = el("div", "page-head");
head._connected = true;
const title = el("div", "page-title");
const titleArea = el("div", "title-area");
titleArea.appendChild(el("button", "page-back-button"));
const name = el("span", "ellipsis");
name.textContent = "DCO-00042-VERY-LONG";
titleArea.appendChild(name);
const status = el("span", "page-indicator-pill");
status.textContent = "Draft";
titleArea.appendChild(status);
title.appendChild(titleArea);
const actions = el("div", "page-actions");
const section = el("div", "standard-items-section");
const mobile = el("div", "custom-mobile-actions");
const standard = el("div", "standard-actions");
const send = button("Send to production");
const share = button("Share Changes", "dco-whatsapp-send-measurements");
const cancel = button("Cancel the order");
const notes = button("Notes", "dco-notes-toolbar-button");
const save = button("Save", "primary-action hide");
const edit = button("Edit", "primary-action");
const nav = el("span", "page-icon-group hide");
nav.appendChild(button("", "btn-prev"));
nav.appendChild(button("", "btn-next"));
const search = el("div", "search-bar");
search.appendChild(el("button", "navbar-modal-search-mobile"));
const menu = el("div", "menu-btn-group");
const menuButton = button("Menu");
const menuList = el("ul", "dropdown-menu");
menu.appendChild(menuButton);
menu.appendChild(menuList);
[send, share, cancel, notes].forEach(node => mobile.appendChild(node));
standard.appendChild(save);
standard.appendChild(edit);
standard.appendChild(nav);
standard.appendChild(search);
standard.appendChild(menu);
actions.appendChild(mobile);
actions.appendChild(standard);
section.appendChild(actions);
head.appendChild(title);
head.appendChild(section);

const added = [];
const frm = {
    doctype: "Door Cutting Order",
    doc: { name: "DCO-00042-VERY-LONG", status: "Draft" },
    fields_dict: {},
    _dco_presentation_head: head,
    is_new: () => false,
    remove_custom_button() {},
    page: {
        menu: [menuList],
        add_menu_item(label, click) {
            const item = el("li");
            const link = el("a");
            link.textContent = label;
            link.activate = click;
            item.appendChild(link);
            menuList.appendChild(item);
            added.push(item);
            return { 0: link };
        },
    },
};

const windowObj = {
    innerWidth: 390,
    scrollY: 120,
    addEventListener() {},
    frappe: { almdina: { orderCanEdit: () => false } },
};
const source = fs.readFileSync(path.resolve(
    __dirname,
    "../../public/js/door_cutting_order/core/door_cutting_order_toolbar_stability_ux.js"
), "utf8");
vm.runInNewContext(source, {
    window: windowObj,
    document: { createElement: tag => el(tag) },
    frappe: windowObj.frappe,
    MutationObserver: class { observe() {} disconnect() {} },
    __: message => message,
}, { filename: "door_cutting_order_toolbar_stability_ux.js" });

const api = windowObj.AlmdinaDcoToolbarStabilityUx;
api.recoverPresentation(frm, head);
assert.equal(head.getAttribute("data-dco-mobile-header"), "icon-row");
assert.equal(title.querySelector(".ellipsis").textContent, "DCO-00042-VERY-LONG");
assert.equal(title.querySelector(".page-indicator-pill").textContent, "Draft");
assert.equal(notes.parentElement.classList.contains("dco-mobile-identity-tools"), true);
assert.equal(menu.parentElement.classList.contains("dco-mobile-identity-tools"), true);
assert.equal(cancel.parentElement.classList.contains("dco-mobile-identity-tools"), true);
assert.equal(send.parentElement.classList.contains("dco-mobile-identity-tools"), true);
assert.equal(share.parentElement.classList.contains("dco-mobile-identity-tools"), true);
assert.equal(nav.parentElement.classList.contains("dco-mobile-identity-tools"), false);
assert.equal(nav.classList.contains("dco-mobile-nav-suppressed"), true);
assert.equal(actions.classList.contains("dco-mobile-actions-empty"), true);
assert.equal(send.getAttribute("data-dco-mobile-slot"), "primary");
assert.equal(share.getAttribute("data-dco-mobile-slot"), "companion");
assert.equal(cancel.getAttribute("data-dco-mobile-slot"), "utility-cancel");
assert.equal(cancel.getAttribute("aria-label"), "Cancel the order");
assert.equal(cancel.getAttribute("title"), "Cancel the order");
assert.equal(cancel.classList.contains("dco-mobile-icon-action"), true);
assert.equal(send.classList.contains("dco-mobile-icon-action"), true);
assert.equal(share.classList.contains("dco-mobile-icon-action"), true);
assert.equal(notes.classList.contains("dco-mobile-icon-action"), true);
assert.equal(edit.getAttribute("data-dco-mobile-slot"), "overflow");
assert.equal(menuList.querySelectorAll("li.dco-mobile-overflow-item").length, 1);
assert.equal(menuList.querySelector("a").textContent, "Edit");
const before = added.length;
api.recoverPresentation(frm, head);
assert.equal(menuList.querySelectorAll("li.dco-mobile-overflow-item").length, 1, "menu items are not duplicated");
assert.equal(added.length, before + 1);
assert.equal(windowObj.scrollY, 120);
cancel.click();
assert.equal(cancel.clicked, 1);
menuList.querySelector("a").activate();
assert.equal(edit.clicked, 1);

const start = button("Start work", "dco-stage-primary-action dco-page-action-tone-primary");
const worker = button("Change worker");
mobile.appendChild(start);
mobile.appendChild(worker);
send.classList.add("hide");
api.recoverPresentation(frm, head);
assert.equal(start.getAttribute("data-dco-mobile-slot"), "primary");
assert.equal(start.classList.contains("dco-mobile-icon-action"), false);
assert.equal(start.parentElement.classList.contains("dco-mobile-identity-tools"), true);
assert.equal(worker.getAttribute("data-dco-mobile-slot"), "overflow");
assert.equal(
    [...menuList.querySelectorAll("a")].some(link => link.textContent === "Change worker"),
    true
);
send.classList.remove("hide");
start.classList.add("hide");
worker.classList.add("hide");

save.classList.remove("hide");
edit.classList.add("hide");
windowObj.frappe.almdina.orderCanEdit = () => true;
api.recoverPresentation(frm, head);
assert.equal(save.getAttribute("data-dco-mobile-slot"), "primary");
assert.equal(save.classList.contains("dco-mobile-icon-action"), true);
assert.equal(save.parentElement.classList.contains("dco-mobile-identity-tools"), true);
assert.equal(share.getAttribute("data-dco-mobile-slot"), "companion");
assert.equal(send.getAttribute("data-dco-mobile-slot"), "utility-send");
assert.equal(cancel.getAttribute("data-dco-mobile-slot"), "utility-cancel");

windowObj.innerWidth = 1280;
api.recoverPresentation(frm, head);
assert.equal(head.getAttribute("data-dco-mobile-header"), null);
assert.equal(send.parentElement, mobile);
assert.equal(notes.parentElement, mobile);
assert.equal(cancel.parentElement, mobile);
assert.equal(nav.parentElement, standard);
assert.equal(nav.classList.contains("dco-mobile-nav-suppressed"), false);
assert.equal(send.classList.contains("dco-mobile-icon-action"), false);
assert.equal(menuList.querySelectorAll("li.dco-mobile-overflow-item").length, 0);
assert.equal(head.querySelector(".dco-mobile-identity-tools"), null);

console.log("DCO mobile header layout tests passed");
