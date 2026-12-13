"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function match(node, selector) {
    const raw = String(selector || "").trim();
    if (!raw || !node) return false;
    if (raw.includes(",")) return raw.split(",").some(part => match(node, part.trim()));
    const attribute = raw.match(/\[([^\]=]+)(?:=["']([^"']*)["'])?\]/);
    let body = raw;
    if (attribute) {
        const actual = node.getAttribute(attribute[1]);
        if (attribute[2] === undefined ? actual === null : actual !== attribute[2]) return false;
        body = raw.replace(attribute[0], "").trim();
        if (!body) return true;
    }
    const parts = body.split(".").filter(Boolean);
    const tag = body.startsWith(".") ? "" : parts.shift();
    if (tag && node.tag !== tag) return false;
    return parts.every(name => node.classList.contains(name));
}

function queryAll(node, selector) {
    const found = [];
    const visit = current => {
        (current.children || []).forEach(child => {
            if (match(child, selector)) found.push(child);
            visit(child);
        });
    };
    visit(node);
    return found;
}

function el(tag, className) {
    const classes = new Set(String(className || "").split(/\s+/).filter(Boolean));
    const node = {
        tag,
        children: [],
        parentElement: null,
        attributes: {},
        style: {},
        textContent: "",
        classList: {
            contains: name => classes.has(name),
            add(...names) { names.forEach(name => classes.add(name)); },
            remove(...names) { names.forEach(name => classes.delete(name)); },
        },
        set className(value) {
            classes.clear();
            String(value || "").split(/\s+/).filter(Boolean).forEach(name => classes.add(name));
        },
        get className() { return [...classes].join(" "); },
        _rect: { left: 0, right: 80, top: 0, bottom: 36, width: 80, height: 36 },
        getBoundingClientRect() { return { ...node._rect }; },
        setAttribute(name, value) { node.attributes[name] = String(value); },
        getAttribute(name) { return Object.prototype.hasOwnProperty.call(node.attributes, name) ? node.attributes[name] : null; },
        removeAttribute(name) { delete node.attributes[name]; },
        appendChild(child) {
            if (child.parentElement) child.remove();
            child.parentElement = node;
            node.children.push(child);
            return child;
        },
        insertBefore(child, next) {
            if (child.parentElement) child.remove();
            child.parentElement = node;
            const index = next ? node.children.indexOf(next) : -1;
            if (index < 0) node.children.push(child);
            else node.children.splice(index, 0, child);
            return child;
        },
        remove() {
            const parent = node.parentElement;
            if (!parent) return;
            const index = parent.children.indexOf(node);
            if (index >= 0) parent.children.splice(index, 1);
            node.parentElement = null;
        },
        matches: selector => match(node, selector),
        closest(selector) {
            let current = node;
            while (current) {
                if (current.matches && current.matches(selector)) return current;
                current = current.parentElement;
            }
            return null;
        },
        querySelector: selector => queryAll(node, selector)[0] || null,
        querySelectorAll: selector => queryAll(node, selector),
        addEventListener(type, handler) {
            node.listeners = node.listeners || {};
            node.listeners[type] = handler;
        },
        click() { if (node.listeners && node.listeners.click) node.listeners.click(); },
        scrollLeft: 0,
        scrollBy(options) { node.scrolls = node.scrolls || []; node.scrolls.push(options); },
        isConnected: true,
    };
    return node;
}

const shell = el("div", "form-tabs-list dco-sticky-tabs");
shell._rect = { left: 0, right: 360, top: 0, bottom: 52, width: 360, height: 52 };
const list = el("ul", "form-tabs nav-tabs");
const labels = ["Order", "Cutting Plan", "Operational Files", "Order Cost"];
const tabs = labels.map((label, index) => {
    const item = el("li", "nav-item");
    const link = el("a", index === 3 ? "nav-link active" : "nav-link");
    link.textContent = label;
    link.setAttribute("data-fieldname", ["order_tab", "results_tab", "operational_files_tab", "cost_tab"][index]);
    item.appendChild(link);
    item._rect = { left: index * 90, right: index * 90 + 88, top: 0, bottom: 36, width: 88, height: 36 };
    list.appendChild(item);
    return item;
});
const slot = el("li", "dco-tab-edit-toolbar-slot");
const edit = el("button", "dco-tab-edit-start");
const editLabel = el("span", "dco-tab-edit-start__label");
editLabel.textContent = "Edit order";
edit.appendChild(editLabel);
const save = el("button", "dco-tab-edit-save");
save.textContent = "Save";
save.hidden = true;
save.setAttribute("title", "Save the changes in this section only");
const cancel = el("button", "dco-tab-edit-cancel");
cancel.textContent = "Cancel";
cancel.setAttribute("title", "Discard the unsaved changes");
slot.appendChild(edit);
slot.appendChild(save);
slot.appendChild(cancel);
list.appendChild(slot);
shell.appendChild(list);

const source = fs.readFileSync(path.resolve(
    __dirname,
    "../../public/js/door_cutting_order/responsive/door_cutting_order_header_ux.js"
), "utf8");
const presentation = fs.readFileSync(path.resolve(
    __dirname,
    "../../public/css/door_cutting_order_form_presentation.css"
), "utf8");
assert.equal(source.includes("scrollIntoView"), false);
assert.equal(presentation.includes("touch-action: pan-x"), true);
assert.equal(presentation.includes("overscroll-behavior-x: contain"), true);
assert.equal(presentation.includes(".dco-mobile-tab-scroller > .form-tabs"), true);

const windowObj = {
    innerWidth: 390,
    scrollY: 80,
    requestAnimationFrame(callback) { callback(); },
    getComputedStyle() { return { position: "static" }; },
    addEventListener() {},
    removeEventListener() {},
};
vm.runInNewContext(source, {
    window: windowObj,
    document: { createElement: tag => el(tag), addEventListener() {}, removeEventListener() {} },
    frappe: {},
    __: message => message,
}, { filename: "door_cutting_order_header_ux.js" });

const api = windowObj.AlmdinaDcoHeaderUx;
const scroller = () => child(shell, "dco-mobile-tab-scroller");
const actions = () => child(shell, "dco-mobile-tab-actions");
function child(node, className) {
    return node.children.find(item => item.classList.contains(className)) || null;
}

api.syncMobileTabStrip(shell);
assert.equal(shell.classList.contains("dco-mobile-tab-strip"), true);
assert.equal(list.parentElement, scroller());
assert.equal(slot.parentElement, actions());
assert.equal(Boolean(scroller().querySelector(".dco-tab-edit-toolbar-slot")), false);
assert.equal(edit.getAttribute("aria-label"), "Edit order");
assert.equal(edit.getAttribute("title"), "Edit order");
assert.equal(edit.classList.contains("dco-mobile-tab-icon-action"), true);
assert.equal(scroller().scrolls[0].left > 0, true);
assert.equal(windowObj.scrollY, 80);

const before = scroller().scrolls.length;
scroller().scrollLeft = 30;
api.syncMobileTabStrip(shell);
assert.equal(scroller().scrolls.length, before);
assert.equal(scroller().scrollLeft, 30);

tabs[3].querySelector(".nav-link").classList.remove("active");
tabs[0].querySelector(".nav-link").classList.add("active");
tabs[0]._rect = { left: -40, right: 48, top: 0, bottom: 36, width: 88, height: 36 };
scroller()._rect = { left: 0, right: 180, top: 0, bottom: 36, width: 180, height: 36 };
scroller().click();
assert.equal(scroller().scrolls.at(-1).left < 0, true);

save.hidden = false;
cancel.hidden = false;
api.syncMobileTabStrip(shell);
assert.equal(save.getAttribute("aria-label"), "Save the edits");
assert.equal(save.getAttribute("title"), "Save the changes in this section only");
assert.equal(cancel.getAttribute("aria-label"), "Cancel the edit");
assert.equal(cancel.getAttribute("title"), "Discard the unsaved changes");
assert.equal(presentation.includes("font-size: 0 !important"), true);
assert.equal(presentation.includes(".dco-form-presentation-shell .dco-tab-local-edit-actions:has(.dco-tab-edit-save) .page-head .primary-action"), true);
assert.equal(presentation.includes("width: 40px !important"), true);
assert.equal(presentation.includes("column-gap: 2px !important"), true);
assert.equal(presentation.includes("padding-inline: 6px !important"), true);
assert.equal(save.parentElement.parentElement, actions());
assert.equal(cancel.classList.contains("dco-mobile-tab-icon-action"), true);

const placeholder = {
    isConnected: true,
    parentElement: { isConnected: true },
    style: {},
    getBoundingClientRect() { return { top: -5, left: 8, width: 360 }; },
};
const head = { isConnected: true, getBoundingClientRect() { return { top: 0, bottom: 0 }; } };
const frm = { _dco_presentation_head: head, _dco_fixed_tabs: shell, _dco_tabs_placeholder: placeholder };
shell.offsetHeight = 52;
api.recoverPresentation(frm, {
    tabs: shell,
    placeholder,
    head,
    pageWrapper: { isConnected: true },
    pageContainer: { isConnected: true },
});
assert.equal(placeholder.style.height, "52px");
assert.equal(windowObj.scrollY, 80);

windowObj.innerWidth = 1280;
api.syncMobileTabStrip(shell);
assert.equal(scroller(), null);
assert.equal(actions(), null);
assert.equal(slot.parentElement, list);
assert.equal(list.parentElement, shell);
assert.equal(edit.classList.contains("dco-mobile-tab-icon-action"), false);
assert.equal(edit.getAttribute("aria-label"), null);

function verifyStickyGeometrySettles() {
    let frames = 0;
    let notifications = 0;
    const observers = [];
    class ResizeObserver {
        constructor(callback) {
            this.callback = callback;
            observers.push(this);
        }
        observe() {}
        disconnect() { this.callback = null; }
    }
    const heightState = { value: "" };
    const stablePlaceholder = {
        isConnected: true,
        parentElement: { isConnected: true },
        style: {
            get height() { return heightState.value; },
            set height(value) {
                if (heightState.value === value) return;
                heightState.value = value;
                notifications += 1;
                if (notifications > 12) throw new Error("sticky geometry write loop");
                observers.forEach(observer => {
                    if (observer.callback) observer.callback();
                });
            },
        },
        getBoundingClientRect() { return { top: -8, left: 8.6, width: 359.4 }; },
    };
    const stableShell = el("div", "form-tabs-list dco-sticky-tabs");
    stableShell.getBoundingClientRect = () => {
        const written = Number.parseFloat(heightState.value);
        const fractional = Number.isFinite(written) && Math.abs(written - Math.round(written)) > 0.05;
        const height = fractional ? 52.8 : 52.2;
        return { left: 0, right: 360, top: 0, bottom: height, width: 360, height };
    };
    stableShell.offsetHeight = 52;
    const stableHead = {
        isConnected: true,
        getBoundingClientRect() { return { top: 0, bottom: 48.4 }; },
    };
    const scrollHandlers = [];
    const stableWindow = {
        innerWidth: 390,
        ResizeObserver,
        requestAnimationFrame(callback) {
            frames += 1;
            if (frames > 20) throw new Error("sticky frame loop");
            callback();
        },
        getComputedStyle() { return { position: "sticky" }; },
        addEventListener() {},
        removeEventListener() {},
    };
    vm.runInNewContext(source, {
        window: stableWindow,
        document: {
            createElement: tag => el(tag),
            addEventListener(type, handler) {
                if (type === "scroll") scrollHandlers.push(handler);
            },
            removeEventListener() {},
        },
        requestAnimationFrame: callback => stableWindow.requestAnimationFrame(callback),
        frappe: {},
        __: message => message,
    }, { filename: "door_cutting_order_header_ux.js" });
    stableWindow.AlmdinaDcoHeaderUx.recoverPresentation({
        _dco_presentation_head: stableHead,
        _dco_fixed_tabs: stableShell,
        _dco_tabs_placeholder: stablePlaceholder,
    }, {
        tabs: stableShell,
        placeholder: stablePlaceholder,
        head: stableHead,
        pageWrapper: { isConnected: true },
        pageContainer: { isConnected: true },
    });
    const settledHeight = stablePlaceholder.style.height;
    const settledTop = stableShell.style.top;
    const writes = notifications;
    for (let index = 0; index < 8; index += 1) {
        observers.forEach(observer => {
            if (observer.callback) observer.callback();
        });
    }
    assert.equal(settledHeight, "52px");
    assert.equal(settledTop, "48px");
    assert.equal(stablePlaceholder.style.height, settledHeight);
    assert.equal(stableShell.style.top, settledTop);
    assert.equal(notifications, writes);
    const framesBeforeStripScroll = frames;
    scrollHandlers.forEach(handler => handler({
        target: { classList: { contains: name => name === "dco-route-stepper__scroller" } },
    }));
    assert.equal(frames, framesBeforeStripScroll);
    scrollHandlers.forEach(handler => handler({
        target: { classList: { contains: () => false } },
    }));
    assert.equal(frames > framesBeforeStripScroll, true);
}

verifyStickyGeometrySettles();

console.log("DCO mobile tab strip tests passed");
