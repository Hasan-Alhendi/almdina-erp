"use strict";

const assert = require("assert");
const fs = require("fs");
const vm = require("vm");

const source = fs.readFileSync(
    "almdina_erp/public/js/customer/customer_list_mobile_toolbar.js",
    "utf8"
);
const css = fs.readFileSync(
    "almdina_erp/public/css/customer_list_mobile_toolbar.css",
    "utf8"
);

function mockNode(className = "") {
    const node = {
        nodeType: 1,
        className,
        children: [],
        parentNode: null,
        attributes: {},
        dataset: {},
        classList: {
            contains(name) {
                return String(node.className || "").split(/\s+/).includes(name);
            },
            toggle(name, force) {
                const enabled = force === undefined ? !this.contains(name) : Boolean(force);
                const names = new Set(String(node.className || "").split(/\s+/).filter(Boolean));
                if (enabled) names.add(name);
                else names.delete(name);
                node.className = [...names].join(" ");
                return enabled;
            },
        },
        setAttribute(name, value) {
            node.attributes[name] = String(value);
            if (name === "data-fieldname") node.dataset.fieldname = String(value);
        },
        getAttribute(name) {
            return Object.prototype.hasOwnProperty.call(node.attributes, name)
                ? node.attributes[name]
                : null;
        },
        hasAttribute(name) {
            return Object.prototype.hasOwnProperty.call(node.attributes, name);
        },
        removeAttribute(name) {
            delete node.attributes[name];
            if (name === "data-fieldname") delete node.dataset.fieldname;
        },
        appendChild(child) {
            if (child.parentNode) child.parentNode.removeChild(child);
            child.parentNode = node;
            node.children.push(child);
            return child;
        },
        removeChild(child) {
            const index = node.children.indexOf(child);
            if (index >= 0) node.children.splice(index, 1);
            child.parentNode = null;
            return child;
        },
        getBoundingClientRect() {
            return { width: context.window.innerWidth };
        },
    };
    return node;
}

const context = {
    console,
    document: {
        head: mockNode("head"),
        documentElement: { clientWidth: 390 },
        getElementById() { return null; },
        createElement() {
            return mockNode("link");
        },
    },
    frappe: { listview_settings: {} },
    window: {
        innerWidth: 390,
        addEventListener() {},
        matchMedia() {
            return { matches: false, addEventListener() {} };
        },
    },
};
context.window.window = context.window;
vm.createContext(context);

let onloadCalls = 0;
let refreshCalls = 0;
context.frappe.listview_settings.Customer = {
    add_fields: ["customer_name"],
    get_indicator: () => "hold",
    onload() { onloadCalls += 1; },
    refresh() { refreshCalls += 1; },
};
vm.runInContext(source, context);

const settings = context.frappe.listview_settings.Customer;
assert.strictEqual(settings.get_indicator(), "hold");
assert.deepStrictEqual(settings.add_fields, ["customer_name"]);

function slot(node) {
    return node.getAttribute("data-alm-customer-toolbar-slot");
}

function toolbar(width) {
    context.window.innerWidth = width;
    context.document.documentElement.clientWidth = width;
    const root = mockNode("page-container");
    const form = mockNode("page-form");
    const standard = mockNode("standard-filter-section");
    const mobile = mockNode("mobile-id-filter");
    const section = mockNode("filter-section");
    const selector = mockNode("filter-selector");
    const refresh = mockNode("es-button hidden-lg");
    const filterGroup = mockNode("flex items-center");
    const filterButton = mockNode("filter-button");
    const clearButton = mockNode("filter-x-button");
    const sort = mockNode("sort-selector");
    const sortGroup = mockNode("sort-selector-group hidden-xs");
    const sortButton = mockNode("es-button hidden-lg");
    const search = mockNode("frappe-control");
    const customerName = mockNode("frappe-control");
    search.setAttribute("data-fieldname", "name");
    customerName.setAttribute("data-fieldname", "customer_name");
    root.appendChild(form);
    form.appendChild(standard);
    form.appendChild(section);
    standard.appendChild(customerName);
    section.appendChild(mobile);
    mobile.appendChild(search);
    section.appendChild(selector);
    selector.appendChild(refresh);
    selector.appendChild(filterGroup);
    filterGroup.appendChild(filterButton);
    filterGroup.appendChild(clearButton);
    section.appendChild(sort);
    sort.appendChild(sortGroup);
    sort.appendChild(sortButton);
    return {
        root, search, customerName, refresh, filterGroup, clearButton, sortButton, sortGroup,
        listview: { page: { wrapper: root } },
    };
}

const api = context.window.AlmdinaCustomerListToolbar;
for (const width of [320, 360, 375, 390, 414, 768]) {
    const view = toolbar(width);
    assert.strictEqual(api.reconcileCustomerListToolbar(view.listview), true, String(width));
    assert.strictEqual(api.reconcileCustomerListToolbar(view.listview), true, String(width));
    assert.strictEqual(view.root.classList.contains("alm-customer-list--mobile"), true, String(width));
    assert.strictEqual(slot(view.search), "search", String(width));
    assert.strictEqual(slot(view.refresh), "refresh", String(width));
    assert.strictEqual(slot(view.filterGroup), "filter", String(width));
    assert.strictEqual(slot(view.sortButton), "sort", String(width));
    assert.strictEqual(slot(view.customerName), "secondary", String(width));
    assert.strictEqual(slot(view.clearButton), null, String(width));
    assert.strictEqual(slot(view.sortGroup), null, String(width));
    assert.strictEqual(view.clearButton.parentNode, view.filterGroup, String(width));
}

const wrapped = toolbar(390);
settings.onload(wrapped.listview);
settings.refresh(wrapped.listview);
assert.strictEqual(onloadCalls, 1);
assert.strictEqual(refreshCalls, 1);
assert.strictEqual(slot(wrapped.search), "search");
assert.strictEqual(wrapped.root.classList.contains("alm-customer-list--mobile"), true);

const desktop = toolbar(1024);
assert.strictEqual(api.reconcileCustomerListToolbar(desktop.listview), false);
assert.strictEqual(desktop.root.classList.contains("alm-customer-list--mobile"), false);
assert.strictEqual(slot(desktop.search), null);
assert.strictEqual(slot(desktop.refresh), null);

assert.strictEqual(api.MOBILE_MAX_WIDTH, 768);
assert.strictEqual(css.includes(".dco-order-list"), false);
assert.strictEqual(css.includes(".alm-standard-list--mobile .page-form"), true);
assert.strictEqual(wrapped.root.classList.contains("alm-standard-list--mobile"), true);
assert.strictEqual(desktop.root.classList.contains("alm-standard-list--mobile"), false);

const edge = toolbar(390);
assert.strictEqual(
    context.window.AlmdinaEdgeBandingListToolbar.reconcileEdgeBandingListToolbar(edge.listview),
    true
);
assert.strictEqual(edge.root.classList.contains("alm-edge-banding-list--mobile"), true);
assert.strictEqual(edge.root.classList.contains("alm-standard-list--mobile"), true);
assert.strictEqual(slot(edge.search), "search");
assert.strictEqual(slot(edge.refresh), "refresh");
assert.strictEqual(slot(edge.filterGroup), "filter");
assert.strictEqual(slot(edge.sortButton), "sort");

const role = toolbar(390);
assert.strictEqual(
    context.window.AlmdinaRoleListToolbar.reconcileRoleListToolbar(role.listview),
    true
);
assert.strictEqual(role.root.classList.contains("alm-role-list--mobile"), true);
assert.strictEqual(role.root.classList.contains("alm-standard-list--mobile"), true);
assert.strictEqual(slot(role.search), "search");
assert.strictEqual(slot(role.refresh), "refresh");
assert.strictEqual(slot(role.filterGroup), "filter");
assert.strictEqual(slot(role.sortButton), "sort");
const roleDesktop = toolbar(1024);
assert.strictEqual(
    context.window.AlmdinaRoleListToolbar.reconcileRoleListToolbar(roleDesktop.listview),
    false
);
assert.strictEqual(roleDesktop.root.classList.contains("alm-role-list--mobile"), false);
assert.strictEqual(roleDesktop.root.classList.contains("alm-standard-list--mobile"), false);
assert.strictEqual(css.includes("grid-template-columns:"), true);
assert.strictEqual(css.includes("@media (max-width: 359px)"), true);
assert.strictEqual(source.includes("data-alm-customer-toolbar-slot"), true);
assert.strictEqual(source.includes("MutationObserver"), false);

console.log("Customer list mobile toolbar simulation passed");
