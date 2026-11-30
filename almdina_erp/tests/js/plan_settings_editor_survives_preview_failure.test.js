"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../../public/js/door_cutting_order");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

class El {
    constructor(className = "") {
        this.className = className;
        this.children = [];
        this.parent = null;
        this.attrs = {};
        this.id = "";
        this.value = "";
        this.disabled = false;
        this.hidden = false;
        this.textContent = "";
        this.selectionStart = null;
        this.selectionEnd = null;
        this._delegated = [];
    }

    add(child) {
        const node = child && child.jquery ? child[0] : child;
        if (!node) return this;
        if (node.parent) node.parent.children = node.parent.children.filter(item => item !== node);
        node.parent = this;
        this.children.push(node);
        return this;
    }

    remove() {
        let focused = globalThis.document && globalThis.document.activeElement;
        while (focused) {
            if (focused === this) {
                globalThis.document.activeElement = globalThis.document.body;
                break;
            }
            focused = focused.parent;
        }
        if (this.parent) this.parent.children = this.parent.children.filter(item => item !== this);
        this.parent = null;
        return this;
    }

    setAttribute(name, value) { this.attrs[name] = String(value); }
    getAttribute(name) { return this.attrs[name]; }
    focus() { globalThis.document.activeElement = this; }
    setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; }

    querySelector(selector) { return queryAll(this, selector)[0] || null; }
    querySelectorAll(selector) { return queryAll(this, selector); }

    insertAdjacentHTML(position, html) {
        const node = elementFromHtml(html);
        if (position === "afterbegin") this.children.unshift(node);
        else this.children.push(node);
        node.parent = this;
        return node;
    }
}

function elementFromHtml(html) {
    const node = new El((String(html).match(/class="([^"]+)"/) || [])[1] || "");
    node.markup = String(html);
    return node;
}

function tokens(selector) {
    return String(selector || "").trim().split(/\s+/).filter(Boolean);
}

function matchesOne(node, token) {
    if (token.startsWith(".")) return node.className.split(/\s+/).includes(token.slice(1));
    if (token.startsWith("#")) return node.id === token.slice(1);
    const equals = token.match(/^\[([^\]=]+)="([^"]*)"\]$/);
    if (equals) return String(node.attrs[equals[1]] ?? node[equals[1]] ?? "") === equals[2];
    const present = token.match(/^\[([^\]=]+)\]$/);
    if (present) return node.attrs[present[1]] !== undefined || node[present[1]] !== undefined;
    return false;
}

function matchesSimple(node, token) {
    const parts = String(token || "").match(/(\.[^.#\[]+|#[^.#\[]+|\[[^\]]+\])/g);
    return Boolean(parts && parts.length && parts.every(part => matchesOne(node, part)));
}

function queryAll(root, selector) {
    const text = String(selector || "").trim();
    if (!text) return [];
    if (text.includes(",")) {
        const seen = new Set();
        const found = [];
        text.split(",").forEach(part => {
            queryAll(root, part.trim()).forEach(node => {
                if (!seen.has(node)) {
                    seen.add(node);
                    found.push(node);
                }
            });
        });
        return found;
    }
    if (text.includes(">")) {
        const steps = text.split(">").map(part => part.trim());
        const walk = (nodes, index) => {
            if (index >= steps.length) return nodes;
            const next = [];
            nodes.forEach(node => {
                node.children.forEach(child => {
                    if (matchesSimple(child, steps[index])) next.push(child);
                });
            });
            return walk(next, index + 1);
        };
        const start = queryAll(root, steps[0]);
        return walk(start, 1);
    }
    const parts = tokens(text);
    if (parts.length > 1) {
        return queryAll(root, parts[0]).flatMap(node => queryAll(node, parts.slice(1).join(" ")));
    }
    const found = [];
    const visit = node => {
        node.children.forEach(child => {
            if (matchesSimple(child, parts[0])) found.push(child);
            visit(child);
        });
    };
    visit(root);
    return found;
}

function collect(nodes) {
    const api = {
        jquery: true,
        length: nodes.length,
        nodes,
        0: nodes[0],
        get(index) { return nodes[index]; },
        first() { return collect(nodes.slice(0, 1)); },
        find(selector) { return collect(nodes.flatMap(node => queryAll(node, selector))); },
        children(selector) {
            const direct = nodes.flatMap(node => node.children);
            return collect(selector ? direct.filter(node => matchesSimple(node, selector)) : direct);
        },
        attr(name, value) {
            if (value === undefined) return nodes[0] ? nodes[0].attrs[name] : undefined;
            nodes.forEach(node => { node.attrs[name] = value; });
            return api;
        },
        prop(name, value) {
            if (value === undefined) return nodes[0] ? nodes[0][name] : undefined;
            nodes.forEach(node => { nodes; node[name] = value; });
            return api;
        },
        text(value) {
            if (value === undefined) return nodes[0] ? nodes[0].textContent : "";
            nodes.forEach(node => { node.textContent = String(value); });
            return api;
        },
        toggleClass(name, force) {
            nodes.forEach(node => {
                const list = node.className.split(/\s+/).filter(Boolean);
                const has = list.includes(name);
                const next = force === undefined ? !has : Boolean(force);
                node.className = (next ? list.concat(has ? [] : [name]) : list.filter(item => item !== name)).join(" ");
            });
            return api;
        },
        removeAttr(name) {
            nodes.forEach(node => { delete node.attrs[name]; });
            return api;
        },
        each(callback) {
            nodes.forEach((node, index) => callback(index, node));
            return api;
        },
        on(events, selector, handler) {
            if (typeof selector === "function") {
                handler = selector;
                selector = null;
            }
            nodes.forEach(node => node._delegated.push({ events, selector, handler }));
            return api;
        },
        off(events) {
            nodes.forEach(node => {
                node._delegated = node._delegated.filter(item => item.events !== events);
            });
            return api;
        },
        detach() {
            nodes.forEach(node => node.remove());
            return api;
        },
        remove() {
            nodes.forEach(node => node.remove());
            return api;
        },
        prepend(child) {
            nodes.forEach(node => {
                const incoming = typeof child === "string"
                    ? [elementFromHtml(child)]
                    : (child && child.jquery ? child.nodes : [child]);
                incoming.reverse().forEach(item => {
                    if (!item) return;
                    if (item.parent) item.parent.children = item.parent.children.filter(entry => entry !== item);
                    item.parent = node;
                    node.children.unshift(item);
                });
            });
            return api;
        },
        append(child) {
            nodes.forEach(node => node.add(child));
            return api;
        },
        html(value) {
            if (value === undefined) return nodes[0] ? nodes[0].markup || "" : "";
            nodes.forEach(node => {
                node.markup = String(value);
                node.children = [];
                if (!String(value).includes("dco-plan-workspace-settings-slot")) return;
                const chrome = new El("dco-plan-workspace-chrome");
                const slot = new El("dco-plan-workspace-settings-slot");
                slot.attrs["data-role"] = "settings-slot";
                chrome.add(slot);
                const warning = new El("dco-addon-cutter-warning-host");
                const content = new El("dco-plan-tab-content");
                node.add(chrome);
                node.add(warning);
                node.add(content);
            });
            return api;
        },
        empty() { return api.html(""); },
    };
    return api;
}

function $(target) {
    if (target && target.jquery) return target;
    if (typeof target === "string") {
        if (target === "head") return collect([document.head]);
        return collect([elementFromHtml(target)]);
    }
    if (Array.isArray(target)) return collect(target);
    return collect(target ? [target] : []);
}

function field(id, value) {
    const input = new El("form-control");
    input.id = id;
    input.attrs.id = id;
    input.value = value;
    input.attrs["data-almdina-plan-setting"] = id.replace("dco-plan-setting-", "");
    return input;
}

function emit(node, type) {
    let current = node;
    while (current) {
        current._delegated.forEach(item => {
            const names = String(item.events || "").split(/\s+/);
            const matchesType = names.some(name => name.split(".")[0] === type);
            if (!matchesType) return;
            if (!item.selector || matchesSimple(node, item.selector)) item.handler.call(node);
        });
        current = current.parent;
    }
}

async function run() {
    const frames = [];
    const messages = [];
    const calls = [];
    let allowRecalc = true;
    const persisted = {
        packing_mode: "smart", cutting_machine_type: "CNC Router", kerf_mm: 3,
        trim_margin_mm: 5, optimization_time_limit_sec: 30, deduct_edge_thickness: 1,
        liner_tool_diameter_mm: 6, handle_recess_tool_diameter_mm: 4,
        rear_groove_tool_diameter_mm: 5,
    };
    const workspace = {
        status: "ready",
        editing: true,
        dirty: true,
        draft: { ...persisted, kerf_mm: 4, rear_groove_tool_diameter_mm: 5 },
        data: {
            plans: { system_draft: { name: "CP-1", status: "Draft" } },
            calculation_settings: persisted,
        },
    };
    const form = new El("form");
    const plan = new El("cutting-plan-html");
    const slot = new El("dco-plan-workspace-settings-slot");
    slot.attrs["data-role"] = "settings-slot";
    const editor = new El("dco-plan-settings-editor");
    const inputs = {
        kerf_mm: field("dco-plan-setting-kerf_mm", "4"),
        trim_margin_mm: field("dco-plan-setting-trim_margin_mm", "5"),
        cutting_machine_type: field("dco-plan-setting-cutting_machine_type", "CNC Router"),
        optimization_time_limit_sec: field("dco-plan-setting-optimization_time_limit_sec", "30"),
        deduct_edge_thickness: field("dco-plan-setting-deduct_edge_thickness", "1"),
        liner_tool_diameter_mm: field("dco-plan-setting-liner_tool_diameter_mm", "6"),
        handle_recess_tool_diameter_mm: field("dco-plan-setting-handle_recess_tool_diameter_mm", "4"),
        rear_groove_tool_diameter_mm: field("dco-plan-setting-rear_groove_tool_diameter_mm", "5"),
    };
    Object.values(inputs).forEach(input => {
        input._delegated.push({
            events: "input",
            selector: null,
            handler() {
                const fieldname = input.getAttribute("data-almdina-plan-setting");
                workspace.draft[fieldname] = input.value;
                workspace.dirty = true;
            },
        });
        editor.add(input);
    });
    const recalc = new El("dco-plan-settings-editor__recalc-slot");
    recalc.attrs["data-role"] = "recalc";
    const button = new El("dco-recalculate-plan");
    button.disabled = false;
    button.textContent = "Recalculate with the current settings";
    recalc.add(button);
    editor.add(recalc);
    slot.add(editor);
    plan.add(slot);
    const toolbar = new El("dco-tab-edit-toolbar");
    toolbar.attrs["data-almdina-tab-edit-kind"] = "plan";
    const save = new El("dco-tab-edit-save");
    const cancel = new El("dco-tab-edit-cancel");
    cancel.disabled = false;
    toolbar.add(save);
    toolbar.add(cancel);
    form.add(plan);
    form.add(toolbar);
    const actions = new El("plan-actions");

    const frm = {
        doctype: "Door Cutting Order",
        doc: {
            doctype: "Door Cutting Order",
            name: "DCO-1",
            docstatus: 0,
            status: "Draft",
            revision_state: "Current",
            system_plan_json: { sheets: [{ id: "saved" }] },
        },
        wrapper: $(form),
        fields_dict: {
            cutting_plan_html: { $wrapper: $(plan) },
            plan_control_actions: { $wrapper: $(actions) },
        },
        is_new() { return false; },
        is_dirty() { return false; },
        set_df_property() {},
        trigger() {},
    };

    const document = {
        body: new El("body"),
        head: new El("head"),
        documentElement: { getAttribute(name) { return name === "dir" ? "rtl" : ""; } },
        activeElement: null,
        getElementById(id) {
            if (id === "almdina-plan-preview-style-v2" || id === "dco-simple-plan-controls-css-v2") {
                return { remove() {} };
            }
            return null;
        },
    };
    document.activeElement = document.body;

    const listeners = {};
    const window = {
        cur_frm: frm,
        document,
        jQuery: $,
        $: $,
        addEventListener(name, handler) {
            (listeners[name] || (listeners[name] = [])).push(handler);
        },
        dispatchEvent(event) {
            (listeners[event.type] || []).forEach(handler => handler(event));
            return true;
        },
        requestAnimationFrame(callback) {
            frames.push(callback);
            return frames.length;
        },
        setTimeout() { return 0; },
        clearTimeout() {},
        sessionStorage: { getItem() { return ""; }, removeItem() {} },
        AlmdinaDocumentContext: {
            formIdentity(target) { return `${target.doctype}::${target.doc.name}`; },
            capture(target) { return { name: target.doc.name }; },
            isCurrent(target, token) { return Boolean(token) && target.doc.name === token.name; },
            isSameDocument(target, token) {
                return Boolean(token) && target.doc.name === (token.name || token);
            },
        },
        AlmdinaPermissions: {
            canDocument(_target, capability) {
                return capability === "recalculate_plan" ? allowRecalc : true;
            },
        },
        AlmdinaPlanWorkspaceState: {
            snapshot() { return workspace; },
            storeFor() {
                return {
                    snapshot() { return workspace; },
                    patchDraft(values) { Object.assign(workspace.draft, values); workspace.dirty = true; },
                    cancelEdit() { workspace.editing = false; workspace.draft = null; workspace.dirty = false; },
                };
            },
            isCurrentDraftRow(row) { return String(row && row.status || "") === "Draft"; },
            activeSettings() { return workspace.editing ? { ...workspace.draft } : { ...persisted }; },
        },
        AlmdinaPlanWorkspacePresenterAdapter: {
            activeSettings() { return { ...persisted }; },
            project() {},
        },
        AlmdinaPlanEditSessionUX: {
            isEditing() { return workspace.editing; },
            draftCanChange() { return workspace.editing; },
            canEditPlanSettings() { return true; },
            syncPhaseLocks() {},
            schedule() {},
            startEditing() { workspace.editing = true; return true; },
            cancelEditing() { workspace.editing = false; workspace.draft = null; return true; },
            saveEditing() { return false; },
        },
        AlmdinaCuttingPlanRender: {
            build() { return "<div class=\"dco-sheet-card\"></div>"; },
            parse(target) {
                return target && target.doc && target.doc.system_plan_json
                    ? target.doc.system_plan_json
                    : null;
            },
            mountAddonCutterBanner(host, findings) {
                host.querySelectorAll(".dco-addon-cutter-warning").forEach(node => node.remove());
                const rows = Array.isArray(findings) ? findings.filter(Boolean) : [];
                if (!rows.length) return true;
                host.insertAdjacentHTML(
                    "afterbegin",
                    `<div class="dco-addon-cutter-warning" data-addon-cutter-source="server">${rows.map(row => row.door_no).join(",")}</div>`
                );
                return Boolean(host.querySelector(".dco-addon-cutter-warning"));
            },
        },
        AlmdinaPlanWorkspaceAPI: {
            preview(_name, requested) {
                const job = {};
                job.promise = new Promise((resolve, reject) => {
                    job.resolve = resolve;
                    job.reject = reject;
                });
                calls.push({ requested, job });
                return job.promise;
            },
            commitPreview(name, id) {
                const requested = calls.filter(call => call.requested).at(-1).requested;
                calls.push({ commit: id, name });
                return Promise.resolve({
                    exact_preview_commit: true,
                    committed_preview_id: id,
                    name,
                    cutting_plan: "CP-1",
                    plan_revision: 1,
                    plan_source_type: "System",
                    plan_status: "Draft",
                    ...requested,
                });
            },
        },
    };
    window.document = document;
    global.document = document;

    const context = vm.createContext({
        window,
        document,
        CustomEvent: class CustomEvent {
            constructor(type, options = {}) {
                this.type = type;
                this.detail = options.detail;
            }
        },
        frappe: {
            msgprint(message) { messages.push(String(message)); },
            utils: { escape_html: value => String(value ?? "") },
            ui: { form: { on() {} } },
        },
        __: value => String(value),
        $: $,
        console,
        Promise,
        Number,
        Set,
        JSON,
        Date,
        Object,
        Array,
        String,
        Boolean,
        Error,
        Math,
    });
    [
        "cutting_plan/door_cutting_order_plan_preview_session.js",
        "cutting_plan/door_cutting_order_plan_tabs_ux.js",
        "cutting_plan/door_cutting_order_plan_preview_presenter.js",
        "cutting_plan/door_cutting_order_plan_preview_edit_ux.js",
        "cutting_plan/door_cutting_order_plan_controls_ux.js",
    ].forEach(file => vm.runInContext(read(file), context, { filename: file }));

    const preview = window.AlmdinaPlanPreviewSession;
    const flush = () => {
        const batch = frames.splice(0, frames.length);
        batch.forEach(callback => callback());
    };
    const editors = () => queryAll(plan, ".dco-plan-settings-editor");
    const warnings = () => queryAll(plan, ".dco-addon-cutter-warning");
    const saveButton = () => form.querySelector(".dco-tab-edit-save");

    inputs.rear_groove_tool_diameter_mm.focus();
    inputs.rear_groove_tool_diameter_mm.setSelectionRange(1, 1);
    const rejected = preview.preview(frm, workspace.draft);
    flush();
    assert.equal(preview.snapshot(frm).status, "previewing");
    assert.equal(editors().length, 1);
    assert.equal(editors()[0], editor, "the edit card must stay mounted while calculation is in flight");
    assert.equal(button.disabled, true);
    assert.equal(saveButton().disabled, true);
    assert.equal(cancel.disabled, false);

    calls[0].job.resolve({
        calculation_rejected: true,
        addon_cutter_rejections: [{ door_no: "12", kind: "back_groove", width_mm: 4, diameter_mm: 5 }],
    });
    assert.equal(await rejected, false);
    flush();

    assert.equal(workspace.editing, true, "a rejected preview must not end the edit session");
    assert.equal(editors().length, 1);
    assert.equal(editors()[0], editor);
    assert.equal(editor.parent.className, "dco-plan-workspace-settings-slot");
    assert.equal(inputs.rear_groove_tool_diameter_mm.value, "5");
    assert.equal(inputs.kerf_mm.value, "4");
    assert.equal(workspace.draft.rear_groove_tool_diameter_mm, 5);
    assert.equal(workspace.draft.kerf_mm, 4);
    assert.equal(document.activeElement, inputs.rear_groove_tool_diameter_mm);
    assert.equal(inputs.rear_groove_tool_diameter_mm.selectionStart, 1);
    for (const input of Object.values(inputs)) assert.equal(input.parent, editor);
    assert.equal(warnings().length, 1);
    assert.match(warnings()[0].markup, /12/);
    assert.equal(queryAll(plan, ".dco-plan-preview-banner").length, 1);
    assert.equal(button.disabled, false);
    assert.equal(button.textContent, "Recalculate with the current settings");
    assert.equal(saveButton().disabled, true);
    assert.equal(preview.isCommittable(frm), false);
    assert.equal(await preview.commit(frm), false);
    assert.equal(cancel.parent, toolbar);

    const repeated = preview.preview(frm, workspace.draft);
    flush();
    calls.at(-1).job.resolve({
        calculation_rejected: true,
        addon_cutter_rejections: [{ door_no: "12", kind: "back_groove" }],
    });
    assert.equal(await repeated, false);
    flush();
    assert.equal(editors().length, 1);
    assert.equal(queryAll(plan, ".dco-recalculate-plan").length, 1);
    assert.equal(warnings().length, 1);
    assert.equal(button.disabled, false);

    const disconnected = preview.preview(frm, workspace.draft);
    flush();
    calls.at(-1).job.reject(new Error("network down"));
    await assert.rejects(disconnected, /network down/);
    flush();
    assert.equal(preview.snapshot(frm).status, "error");
    assert.equal(editors()[0], editor);
    assert.equal(button.disabled, false);
    assert.equal(saveButton().disabled, true);
    assert.equal(messages.some(message => /network down/.test(message)), false);

    inputs.rear_groove_tool_diameter_mm.value = "4";
    emit(inputs.rear_groove_tool_diameter_mm, "input");
    flush();
    assert.equal(workspace.draft.rear_groove_tool_diameter_mm, "4");
    assert.equal(preview.snapshot(frm).status, "stale");
    assert.equal(preview.isCommittable(frm), false);
    assert.equal(warnings().length, 0);
    assert.equal(editors()[0], editor);

    const corrected = preview.preview(frm, workspace.draft);
    flush();
    calls.at(-1).job.resolve({
        preview_id: "preview-ok",
        order_name: "DCO-1",
        source_plan_name: "CP-1",
        source_plan_revision: 1,
        source_plan_modified: "saved",
        plan: { sheets: [{ id: "next" }] },
        summary: {
            settings: calls.at(-1).requested,
            validation: { status: "Valid", needs_recalculation: false },
        },
    });
    assert.equal(await corrected, true);
    flush();
    assert.equal(preview.isCommittable(frm), true);
    assert.equal(warnings().length, 0);
    assert.equal(editors()[0], editor);
    assert.equal(saveButton().disabled, false);
    assert.equal(button.disabled, false);

    inputs.kerf_mm.value = "8";
    emit(inputs.kerf_mm, "input");
    flush();
    assert.equal(preview.snapshot(frm).status, "stale");
    assert.equal(preview.isCommittable(frm), false);
    assert.equal(saveButton().disabled, true);
    assert.equal(inputs.kerf_mm.value, "8");
    assert.equal(editors()[0], editor);

    const restored = preview.preview(frm, workspace.draft);
    flush();
    calls.at(-1).job.resolve({
        preview_id: "preview-commit",
        order_name: "DCO-1",
        source_plan_name: "CP-1",
        source_plan_revision: 1,
        source_plan_modified: "saved",
        plan: { sheets: [{ id: "commit" }] },
        summary: {
            settings: calls.at(-1).requested,
            validation: { status: "Valid", needs_recalculation: false },
        },
    });
    assert.equal(await restored, true);
    flush();
    const saving = preview.commit(frm);
    flush();
    assert.equal(editors()[0], editor);
    assert.equal(Boolean(await saving), true);
    flush();
    assert.equal(workspace.editing, true);
    assert.equal(editors()[0], editor);

    workspace.data.plans.system_draft = null;
    frm.doc.system_plan_json = null;
    const firstPlan = preview.preview(frm, workspace.draft);
    flush();
    calls.at(-1).job.resolve({
        calculation_rejected: true,
        addon_cutter_rejections: [{ door_no: "1", kind: "liner" }],
    });
    assert.equal(await firstPlan, false);
    flush();
    assert.equal(editors()[0], editor);
    assert.equal(button.textContent, "Calculate the cutting plan");
    assert.equal(button.disabled, false);
    assert.equal(warnings().length, 1);
    assert.equal(saveButton().disabled, true);

    const switched = preview.preview(frm, workspace.draft);
    flush();
    frm.doc.name = "DCO-OTHER";
    calls.at(-1).job.resolve({
        calculation_rejected: true,
        addon_cutter_rejections: [{ door_no: "99", kind: "back_groove" }],
    });
    assert.equal(await switched, false);
    flush();
    window.AlmdinaPlanPreviewEditUX.sync(frm);
    assert.notEqual(preview.snapshot(frm).status, "error");
    assert.equal(editors()[0], editor);
    assert.equal(inputs.kerf_mm.value, "8");
    assert.equal(warnings().length, 0);

    frm.doc.name = "DCO-1";
    allowRecalc = false;
    window.AlmdinaPlanControlsUX.syncRecalculateButton(frm);
    assert.equal(button.disabled, true);
    allowRecalc = true;
    window.AlmdinaPlanControlsUX.syncRecalculateButton(frm);
    assert.equal(button.disabled, false);

    workspace.editing = false;
    window.AlmdinaPlanWorkspaceState.storeFor().cancelEdit();
    assert.equal(window.AlmdinaPlanTabsUX.renderDualTabs(frm), true);
    assert.equal(editors().length, 0, "leaving edit mode must not put the card back");
    assert.equal(workspace.draft, null);
}

run().then(() => {
    console.log("plan settings editor survives preview failure");
}).catch(error => {
    console.error(error);
    process.exit(1);
});
