"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "../../public/js");
const CONTEXT_PATH = path.join(
    ROOT,
    "door_cutting_order/cutting_plan/door_cutting_order_plan_context_actions_ux.js"
);
const EDIT_PATH = path.join(
    ROOT,
    "door_cutting_order/cutting_plan/door_cutting_order_plan_edit_session_ux.js"
);

function loadOwners(options = {}) {
    let editing = Boolean(options.editing);
    const calls = { print: 0, export: 0, upload: 0, approve: 0, open: 0 };
    const document = {
        documentElement: { getAttribute: () => "rtl" },
        body: { classList: { toggle() {}, contains() { return false; } } },
        getElementById: () => null,
        createElement: () => ({
            id: "",
            textContent: "",
            setAttribute() {},
        }),
        head: { appendChild() {} },
        querySelector: () => null,
    };
    const hostState = { htmlValue: "" };
    const host = {
        length: 1,
        jquery: true,
        empty() {
            hostState.htmlValue = "";
            return this;
        },
        html(value) {
            if (value === undefined) return hostState.htmlValue || "";
            hostState.htmlValue = String(value);
            return this;
        },
        find(selector) {
            const html = hostState.htmlValue || "";
            const matches = [];
            const className = String(selector || "").replace(/^\./, "");
            if (className && html.includes(className)) {
                const disabled = /disabled/.test(html) || html.includes("is-disabled");
                matches.push({
                    disabled,
                    classList: {
                        contains: (name) => html.includes(name),
                    },
                    getAttribute: (name) => {
                        if (name === "aria-disabled") {
                            return html.includes('aria-disabled="true"') ? "true" : "false";
                        }
                        return null;
                    },
                    tagName: className === "dco-open-board-editor" ? "A" : "BUTTON",
                });
            }
            const api = {
                off() { return this; },
                on(_event, handler) {
                    this._handler = handler;
                    return this;
                },
                each(fn) {
                    matches.forEach((el, index) => fn.call(el, index, el));
                    return this;
                },
                triggerClick(event) {
                    if (typeof this._handler === "function") {
                        return this._handler(event || { currentTarget: matches[0], preventDefault() {} });
                    }
                    return undefined;
                },
            };
            return api;
        },
    };
    const frm = {
        doctype: "Door Cutting Order",
        doc: {
            name: "26-00021",
            status: "Draft",
            production_path: "",
            docstatus: 0,
            revision_state: "Current",
        },
        __almdina_active_plan_tab: "System",
        fields_dict: {
            plan_control_actions: {
                $wrapper: {
                    length: 1,
                    toggle() { return this; },
                    find() {
                        return { each() { return this; }, length: 0 };
                    },
                },
            },
        },
        wrapper: { nodeType: 1, querySelector: () => null, querySelectorAll: () => [] },
        is_new() { return false; },
        is_dirty() { return false; },
    };
    const windowObj = {
        addEventListener() {},
        location: { origin: "https://erp.example.test" },
        open() {
            calls.open += 1;
            return { opener: null };
        },
        cur_frm: frm,
        AlmdinaLocale: {
            translate: (message) => message,
            direction: () => "rtl",
        },
        AlmdinaUi: {
            button: ({ label, disabled, className, attrs }) => {
                const title = attrs && attrs.title ? ` title="${attrs.title}"` : "";
                const aria = attrs && attrs["aria-label"] ? ` aria-label="${attrs["aria-label"]}"` : "";
                return `<button class="${className || ""}"${disabled ? " disabled aria-disabled=\"true\"" : ""}${title}${aria}>${label || ""}</button>`;
            },
        },
        AlmdinaPermissions: {
            canDocument: () => true,
            can: () => true,
        },
        AlmdinaDocumentContext: {
            canMutateCurrentStage: () => true,
            stageMutationBlockReason: () => "",
            scheduleFrame(_frm, _key, callback) { callback(); return 1; },
            capture() { return { identity: "Door Cutting Order::26-00021", generation: 1 }; },
            isCurrent() { return true; },
        },
        AlmdinaPlanEditSessionUX: {
            isEditing: () => editing,
        },
        AlmdinaPlanWorkspaceState: {
            snapshot: () => ({
                status: "ready",
                editing,
                data: {
                    order_name: "26-00021",
                    approved_plan: "",
                    capabilities: {
                        approve: true,
                        print: true,
                        export_dxf: true,
                        view_system: true,
                        view_approved: true,
                        view_uploaded: true,
                        upload_dxf: true,
                        replace_dxf: true,
                    },
                    plans: {
                        system_draft: {
                            name: "CP-SYS",
                            source_type: "System",
                            status: "Draft",
                            can_approve: true,
                            manufacturing_blocked: false,
                            validation: { status: "Valid", needs_recalculation: false },
                            totals: { required_boards: 3 },
                            snapshot_json: JSON.stringify({
                                sheets: [{ sheet_no: 1 }, { sheet_no: 2 }, { sheet_no: 3 }],
                            }),
                        },
                        uploaded_draft: null,
                        board_editor_draft: null,
                        approved: null,
                    },
                },
            }),
            storeFor: () => ({
                snapshot: () => windowObj.AlmdinaPlanWorkspaceState.snapshot(),
            }),
            activePlan: () => null,
        },
        AlmdinaPlanControlsUX: {
            runApproval: async () => { calls.approve += 1; return true; },
            canCalculate: () => true,
        },
        AlmdinaPlanTabsUX: {
            printActivePlan() { calls.print += 1; },
        },
        document,
        frappe: null,
        $: null,
    };
    const context = {
        window: windowObj,
        document,
        frappe: {
            utils: { escape_html: (value) => String(value ?? "") },
            msgprint() {},
            show_alert() {},
            confirm(_message, yes) { yes(); },
            set_route() {},
            call: async () => ({ message: {} }),
            almdina: {
                export_order_dxf() { calls.export += 1; return true; },
                upload_production_dxf() { calls.upload += 1; return true; },
            },
            provide() {},
            ui: { form: { on() {} } },
        },
        $: (value) => (value && value.jquery ? value : host),
        console,
        setTimeout,
        clearTimeout,
    };
    windowObj.frappe = context.frappe;
    windowObj.$ = context.$;
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(CONTEXT_PATH, "utf8"), context);
    return {
        owner: context.window.AlmdinaPlanContextActionsUX,
        host,
        frm,
        calls,
        setEditing(value) { editing = Boolean(value); },
        source: {
            context: fs.readFileSync(CONTEXT_PATH, "utf8"),
            edit: fs.readFileSync(EDIT_PATH, "utf8"),
        },
    };
}

function assertToolsPresent(html) {
    assert.match(html, /dco-open-board-editor/);
    assert.match(html, /dco-print-cutting-plan/);
    assert.match(html, /dco-export-dxf/);
    assert.match(html, /dco-upload-dxf-plan/);
    assert.match(html, /dco-plan-context-approve/);
}

{
    const { owner, host, frm, calls, setEditing, source } = loadOwners({ editing: false });
    assert.doesNotMatch(source.context, /if \(editing\) \{\s*target\.empty\(\);/);
    assert.match(source.edit, /\.dco-plan-context-actions-host/);
    assert.match(source.edit, /\.dco-plan-context-approve/);

    owner.render(frm, host);
    const readHtml = host.html();
    assertToolsPresent(readHtml);
    assert.doesNotMatch(readHtml, /data-almdina-plan-edit-suspended="1"/);
    assert.equal(owner.canPrint(frm, owner.rowForTab(frm)), true);
    assert.equal(owner.canOpenBoardEditor(frm, owner.rowForTab(frm)), true);

    setEditing(true);
    owner.render(frm, host);
    const editHtml = host.html();
    assertToolsPresent(editHtml);
    assert.match(editHtml, /data-almdina-plan-edit-suspended="1"/);
    assert.match(editHtml, /dco-open-board-editor[\s\S]*aria-disabled="true"/);
    assert.match(editHtml, /dco-print-cutting-plan[\s\S]*disabled/);
    assert.match(editHtml, /dco-export-dxf[\s\S]*disabled/);
    assert.match(editHtml, /dco-upload-dxf-plan[\s\S]*disabled/);
    assert.match(editHtml, /dco-plan-context-approve[\s\S]*disabled/);
    assert.equal(owner.canPrint(frm, owner.rowForTab(frm)), false);
    assert.equal(owner.canExport(frm, owner.rowForTab(frm)), false);
    assert.equal(owner.canUpload(frm), false);
    assert.equal(owner.canApprove(frm, "System", owner.rowForTab(frm)), false);
    assert.equal(owner.canOpenBoardEditor(frm, owner.rowForTab(frm)), false);
    assert.equal(owner.printEligible(frm, owner.rowForTab(frm)), true);
    assert.equal(owner.boardEditorEligible(frm, owner.rowForTab(frm)), true);

    assert.equal(owner.runPrint(frm), false);
    assert.equal(owner.runExport(frm), false);
    assert.equal(owner.runUpload(frm), false);
    assert.equal(owner.runOpenBoardEditor(frm, { preventDefault() {} }), false);
    assert.equal(calls.print, 0);
    assert.equal(calls.export, 0);
    assert.equal(calls.upload, 0);
    assert.equal(calls.open, 0);

    // Re-render while still editing must keep actions mounted and disabled.
    owner.render(frm, host);
    assertToolsPresent(host.html());
    assert.match(host.html(), /disabled|is-disabled|aria-disabled="true"/);

    setEditing(false);
    owner.render(frm, host);
    const afterCancel = host.html();
    assertToolsPresent(afterCancel);
    assert.doesNotMatch(afterCancel, /data-almdina-plan-edit-suspended="1"/);
    assert.equal(owner.canPrint(frm, owner.rowForTab(frm)), true);
    assert.equal(owner.canOpenBoardEditor(frm, owner.rowForTab(frm)), true);
    assert.equal(owner.runPrint(frm), true);
    assert.equal(calls.print, 1);
}

{
    const document = {
        documentElement: { getAttribute: () => "rtl" },
        getElementById: () => null,
        createElement: () => ({ id: "", textContent: "", setAttribute() {} }),
        head: { appendChild() {} },
        querySelector: () => null,
    };
    const hostState = { htmlValue: "" };
    const host = {
        length: 1,
        jquery: true,
        empty() { hostState.htmlValue = ""; return this; },
        html(value) {
            if (value === undefined) return hostState.htmlValue || "";
            hostState.htmlValue = String(value);
            return this;
        },
        find() { return { off() { return this; }, on() { return this; } }; },
    };
    let editing = false;
    const frm = {
        doctype: "Door Cutting Order",
        doc: { name: "26-00021", status: "Draft", production_path: "" },
        __almdina_active_plan_tab: "System",
        fields_dict: {
            plan_control_actions: {
                $wrapper: { length: 1, toggle() { return this; }, find() { return { length: 0 }; } },
            },
        },
    };
    const windowObj = {
        addEventListener() {},
        location: { origin: "https://erp.example.test" },
        AlmdinaLocale: { translate: (m) => m, direction: () => "rtl" },
        AlmdinaUi: {
            button: ({ label, disabled, className }) => (
                `<button class="${className || ""}"${disabled ? " disabled" : ""}>${label || ""}</button>`
            ),
        },
        AlmdinaPermissions: {
            canDocument: (_frm, capability) => capability !== "export_dxf",
            can: (capability) => capability !== "export_dxf",
        },
        AlmdinaDocumentContext: {
            canMutateCurrentStage: () => true,
            stageMutationBlockReason: () => "",
        },
        AlmdinaPlanEditSessionUX: { isEditing: () => editing },
        AlmdinaPlanWorkspaceState: {
            snapshot: () => ({
                status: "ready",
                data: {
                    approved_plan: "",
                    capabilities: {
                        approve: true,
                        print: true,
                        export_dxf: false,
                        view_system: true,
                        upload_dxf: true,
                        replace_dxf: true,
                    },
                    plans: {
                        system_draft: {
                            name: "CP-SYS",
                            source_type: "System",
                            status: "Draft",
                            can_approve: true,
                            manufacturing_blocked: false,
                            validation: { status: "Valid", needs_recalculation: false },
                            totals: { required_boards: 1 },
                            snapshot_json: JSON.stringify({ sheets: [{ sheet_no: 1 }] }),
                        },
                        uploaded_draft: null,
                        board_editor_draft: null,
                        approved: null,
                    },
                },
            }),
        },
        document,
        frappe: null,
        $: null,
    };
    const context = {
        window: windowObj,
        document,
        frappe: {
            utils: { escape_html: (value) => String(value ?? "") },
            msgprint() {},
            show_alert() {},
            confirm(_m, yes) { yes(); },
            set_route() {},
            call: async () => ({ message: {} }),
            almdina: {},
            provide() {},
            ui: { form: { on() {} } },
        },
        $: (value) => (value && value.jquery ? value : host),
        console,
    };
    windowObj.frappe = context.frappe;
    windowObj.$ = context.$;
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(CONTEXT_PATH, "utf8"), context);
    const owner = context.window.AlmdinaPlanContextActionsUX;
    owner.render(frm, host);
    assert.doesNotMatch(host.html(), /dco-export-dxf/);
    editing = true;
    owner.render(frm, host);
    assert.doesNotMatch(host.html(), /dco-export-dxf/);
    assert.match(host.html(), /dco-print-cutting-plan/);
}

console.log("plan_context_actions_edit_visibility.test.js: ok");
