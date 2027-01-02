"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const jobSource = fs.readFileSync(
    path.resolve(
        __dirname,
        "../../public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_recalculation_job.js"
    ),
    "utf8"
);

function createClassList() {
    const values = new Set();
    return {
        add(name) { values.add(name); },
        remove(name) { values.delete(name); },
        contains(name) { return values.has(name); },
    };
}

function createNode(tag) {
    const node = {
        tagName: String(tag || "div").toUpperCase(),
        className: "",
        children: [],
        attributes: {},
        style: {},
        textContent: "",
        innerHTML: "",
        parentNode: null,
        classList: createClassList(),
        setAttribute(name, value) { this.attributes[name] = String(value); },
        removeAttribute(name) { delete this.attributes[name]; },
        appendChild(child) {
            child.parentNode = this;
            this.children.push(child);
            return child;
        },
        insertBefore(child, before) {
            child.parentNode = this;
            const index = this.children.indexOf(before);
            if (index < 0) this.children.push(child);
            else this.children.splice(index, 0, child);
            return child;
        },
        remove() {
            if (!this.parentNode) return;
            this.parentNode.children = this.parentNode.children.filter((item) => item !== this);
            this.parentNode = null;
        },
        querySelector(selector) {
            const wanted = String(selector || "").replace(/^\./, "");
            const visit = (current) => {
                if (String(current.className || "").split(/\s+/).includes(wanted)) return current;
                for (const child of current.children || []) {
                    const found = visit(child);
                    if (found) return found;
                }
                if (current.innerHTML && selector.startsWith(".") && current.innerHTML.includes(wanted)) {
                    const nested = createNode("div");
                    nested.className = wanted;
                    nested.parentNode = current;
                    current.children.push(nested);
                    return nested;
                }
                return null;
            };
            return visit(this);
        },
    };
    return node;
}

const planRoot = createNode("div");
planRoot.className = "form-tab-content";
planRoot.id = "door-cutting-order-results_tab";
const otherRoot = createNode("div");
let planTab = true;
const statusCalls = [];
const realtimeHandlers = new Map();
const formHandlers = {};

const frm = {
    doctype: "Door Cutting Order",
    doc: { name: "DCO-1", doctype: "Door Cutting Order" },
    wrapper: {
        nodeType: 1,
        querySelector(selector) {
            if (String(selector || "").includes("results_tab")) return planRoot;
            return planRoot.querySelector(selector);
        },
    },
    fields_dict: { cutting_plan_html: { $wrapper: { length: 1, get: () => planRoot } } },
    is_new() { return false; },
};

const fakeFrappe = {
    call(options) {
        statusCalls.push({ method: options.method, freeze: options.freeze, args: options.args });
        return Promise.resolve({
            message: {
                status: "completed",
                generation: 1,
                plan_name: "CP-1",
                plan_revision: 2,
            },
        });
    },
    ui: { form: { on(_doctype, mapping) { Object.assign(formHandlers, mapping); } } },
    realtime: {
        on(event, handler) { realtimeHandlers.set(event, handler); },
        off(event) { realtimeHandlers.delete(event); },
    },
};

const windowObject = {
    cur_frm: frm,
    AlmdinaPermissions: { canDocument() { return true; } },
    AlmdinaDocumentContext: {
        capture() { return { identity: "Door Cutting Order::DCO-1", generation: 1 }; },
        isCurrent() { return true; },
        isSameDocument() { return true; },
        registerCleanup() { return true; },
    },
    AlmdinaCuttingPlanSurfaceBootstrap: {
        workspaceActive() { return planTab; },
    },
    AlmdinaWorkspaceSyncCoordinator: {
        refreshCalls: 0,
        async refresh() {
            this.refreshCalls += 1;
            return ["plan"];
        },
    },
    AlmdinaPlanWorkspaceState: {
        snapshot() { return { status: "ready", data: {} }; },
    },
    dispatchEvent() {},
    addEventListener() {},
};
windowObject.window = windowObject;

const context = vm.createContext({
    window: windowObject,
    document: {
        createElement: createNode,
    },
    frappe: fakeFrappe,
    console,
    Set,
    Map,
    Object,
    String,
    Boolean,
    Number,
    Array,
    Date,
    Promise,
    getComputedStyle() { return { position: "relative" }; },
    CustomEvent: class CustomEvent {
        constructor(type, init) {
            this.type = type;
            this.detail = init && init.detail;
        }
    },
});

vm.runInContext(jobSource, context, { filename: "door_cutting_order_plan_recalculation_job.js" });
const job = windowObject.AlmdinaPlanRecalculationJob;

(async () => {
    job.bind(frm);
    await new Promise((resolve) => setTimeout(resolve, 0));
    job.applyState(frm, { status: "running", generation: 1 }, { force: true });
    assert.equal(planRoot.classList.contains("is-plan-recalculating"), true);
    assert.ok(planRoot.querySelector(".dco-plan-recalc-overlay"));
    assert.equal(otherRoot.classList.contains("is-plan-recalculating"), false);
    assert.equal(Boolean(frm.is_dirty && frm.is_dirty()), false);

    planTab = false;
    job.syncOverlay(frm);
    assert.equal(planRoot.classList.contains("is-plan-recalculating"), false);

    statusCalls.length = 0;
    windowObject.AlmdinaWorkspaceSyncCoordinator.refreshCalls = 0;
    realtimeHandlers.get("almdina_system_plan_recalculation")({
        order_name: "DCO-1",
        status: "completed",
        generation: 1,
        plan_name: "CP-1",
        plan_revision: 2,
    });
    await Promise.resolve();
    assert.equal(statusCalls.length, 0, "realtime outside the plan tab must not fetch the plan");
    assert.equal(windowObject.AlmdinaWorkspaceSyncCoordinator.refreshCalls, 0);

    planTab = true;
    job.applyState(frm, { status: "running", generation: 1 }, { force: true });
    statusCalls.length = 0;
    realtimeHandlers.get("almdina_system_plan_recalculation")({
        order_name: "DCO-1",
        status: "completed",
        generation: 1,
        plan_name: "CP-1",
        plan_revision: 2,
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(statusCalls.length, 1);
    assert.equal(statusCalls[0].freeze, false);
    assert.match(statusCalls[0].method, /get_system_plan_recalculation_status/);
    assert.equal(windowObject.AlmdinaWorkspaceSyncCoordinator.refreshCalls, 1);

    planTab = false;
    job.applyState(frm, { status: "running", generation: 2 }, { force: true });
    statusCalls.length = 0;
    windowObject.AlmdinaWorkspaceSyncCoordinator.refreshCalls = 0;
    planTab = true;
    formHandlers.on_tab_change(frm);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(statusCalls.length, 1, "returning to the plan tab must read status once");
    assert.equal(planRoot.classList.contains("is-plan-recalculating"), false);

    assert.doesNotMatch(jobSource, /setInterval\(/);
    assert.doesNotMatch(jobSource, /frappe\.dom\.freeze/);
    console.log("Plan recalculation realtime and overlay simulation passed");
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
