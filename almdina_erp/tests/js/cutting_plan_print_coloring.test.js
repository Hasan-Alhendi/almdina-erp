"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const planDir = path.join(root, "public/js/door_cutting_order");

function read(relative) {
    return fs.readFileSync(path.join(root, relative), "utf8");
}

function createDom() {
    const nodesById = new Map();

    function matches(node, selector) {
        if (!node || node.nodeType !== 1) return false;
        if (selector.startsWith("#")) return node.id === selector.slice(1);
        if (selector.startsWith(".")) {
            return String(node.className || "").split(/\s+/).includes(selector.slice(1));
        }
        const attrs = [...selector.matchAll(/\[([^=\]]+)="([^"]+)"\]/g)];
        if (attrs.length) {
            const tag = selector.split("[")[0];
            if (tag && node.tagName.toLowerCase() !== tag.toLowerCase()) return false;
            return attrs.every((attr) => node.getAttribute(attr[1]) === attr[2] || node[attr[1]] === attr[2]);
        }
        return node.tagName.toLowerCase() === selector.toLowerCase();
    }

    function walk(node, selector, found) {
        (node.childNodes || []).forEach((child) => {
            if (matches(child, selector)) found.push(child);
            walk(child, selector, found);
        });
        return found;
    }

    function element(tag) {
        const node = {
            nodeType: 1,
            tagName: String(tag || "div").toUpperCase(),
            id: "",
            className: "",
            textContent: "",
            innerHTML: "",
            get outerHTML() { return this.innerHTML; },
            value: "",
            checked: false,
            type: "",
            name: "",
            style: { setProperty() {} },
            dataset: {},
            childNodes: [],
            parentNode: null,
            attributes: {},
            listeners: {},
            classList: {
                add(name) {
                    const parts = new Set(String(node.className || "").split(/\s+/).filter(Boolean));
                    parts.add(name);
                    node.className = Array.from(parts).join(" ");
                },
                remove(name) {
                    node.className = String(node.className || "").split(/\s+/).filter((part) => part && part !== name).join(" ");
                },
                toggle(name, force) {
                    const has = String(node.className || "").split(/\s+/).includes(name);
                    if (force === true || (force !== false && !has)) node.classList.add(name);
                    else node.classList.remove(name);
                },
            },
            setAttribute(key, value) {
                node.attributes[key] = String(value);
                if (key === "id") {
                    node.id = String(value);
                    nodesById.set(node.id, node);
                }
                if (key === "class") node.className = String(value);
            },
            getAttribute(key) {
                if (key === "id") return node.id || null;
                if (key === "class") return node.className || null;
                return Object.prototype.hasOwnProperty.call(node.attributes, key) ? node.attributes[key] : null;
            },
            appendChild(child) {
                child.parentNode = node;
                node.childNodes.push(child);
                if (child.id) nodesById.set(child.id, child);
                return child;
            },
            cloneNode() {
                const copy = element(node.tagName);
                copy.innerHTML = node.innerHTML;
                copy.className = node.className;
                return copy;
            },
            removeChild(child) {
                node.childNodes = node.childNodes.filter((item) => item !== child);
                child.parentNode = null;
                if (child.id) nodesById.delete(child.id);
                return child;
            },
            addEventListener(type, handler) {
                (node.listeners[type] ||= []).push(handler);
            },
            dispatch(type, event = {}) {
                (node.listeners[type] || []).forEach((handler) => handler({
                    target: event.target || node,
                    key: event.key,
                    preventDefault() {},
                }));
            },
            querySelector(selector) {
                const child = walk(node, selector, [])[0];
                if (child) return child;
                const token = String(selector).replace(".", "");
                if (node.innerHTML && node.innerHTML.includes(token)) {
                    const found = element("div");
                    found.innerHTML = node.innerHTML;
                    return found;
                }
                return null;
            },
            querySelectorAll(selector) {
                const found = walk(node, selector, []);
                if (found.length) return found;
                const one = node.querySelector(selector);
                return one ? [one] : [];
            },
            focus() { node.focused = true; },
        };
        Object.defineProperty(node, "id", {
            get() { return node._id || ""; },
            set(value) {
                node._id = String(value || "");
                if (node._id) nodesById.set(node._id, node);
            },
        });
        return node;
    }

    const documentElement = element("html");
    documentElement.setAttribute("dir", "rtl");
    const head = element("head");
    const body = element("body");
    documentElement.appendChild(head);
    documentElement.appendChild(body);

    const document = {
        documentElement,
        head,
        body,
        createElement: element,
        createElementNS(_ns, tag) { return element(tag); },
        getElementById(id) { return nodesById.get(id) || null; },
    };
    return { document, body };
}

function geometry(label = "OWNED-CUT", extra = {}) {
    return {
        full_board_width_cm: 122,
        full_board_length_cm: 244,
        usable_board_width_cm: 122,
        usable_board_length_cm: 244,
        sheets: [{
            sheet_no: 1,
            pieces: [{
                id: 1, label, x: 0, y: 0, w: 40, h: 60,
                original_w: 40, original_h: 60, source_piece_no: 1,
                piece_type: "Regular", ...extra,
            }],
        }],
    };
}

function printHarness({ colored = false, arabic = false, dark = false } = {}) {
    const { document, body } = createDom();
    if (dark) document.documentElement.setAttribute("data-theme", "dark");
    const writes = [];
    const messages = [];
    const frm = {
        doctype: "Door Cutting Order",
        doc: {
            name: "A",
            doctype: "Door Cutting Order",
            board_description: "White",
            pieces: [
                { width_cm: 40, length_cm: 60, cut_width_cm: 40, cut_length_cm: 60, piece_type: "Regular" },
                { width_cm: 50, length_cm: 70, cut_width_cm: 50, cut_length_cm: 70, piece_type: "Regular" },
            ],
        },
        fields_dict: { cutting_plan_html: { $wrapper: { get() { return { querySelector() { return null; } }; } } } },
    };
    let allowed = true;
    const state = {
        status: "ready",
        identity: "Door Cutting Order::A",
        data: {
            order_name: "A",
            capabilities: { print: true },
            plans: { system_draft: { name: "SYSTEM-A", revision: 1, board: { description: "White" }, snapshot_json: JSON.stringify(geometry()) } },
            approved_plan: "SYSTEM-A",
        },
    };
    const window = {
        cur_frm: frm,
        addEventListener() {},
        AlmdinaOrderDocumentPrintTheme: {
            headerHtml(_identity, options) { return `<header>${options.reference || ""}</header>`; },
            headerCss() { return ""; },
            fontCss() { return ""; },
            footerCss() { return ""; },
            footerHtml() { return '<div class="footer">MASAR</div>'; },
        },
        open() {
            return {
                document: { open() {}, write(html) { writes.push(String(html)); }, close() {} },
                close() {},
            };
        },
        AlmdinaDocumentContext: {
            formIdentity() { return `Door Cutting Order::${frm.doc.name}`; },
            capture() { return { identity: frm.doc.name, generation: 1 }; },
            isCurrent(form, token) { return window.cur_frm === form && token.identity === frm.doc.name; },
        },
        AlmdinaPermissions: {
            canDocument(_form, capability) {
                return allowed && (capability === "print_cutting_plan" || capability.startsWith("view_"));
            },
        },
        AlmdinaFactoryPrintIdentity: { get() { return Promise.resolve({}); } },
        AlmdinaPlanWorkspaceState: {
            snapshot() { return state; },
            planForTab() { return state.data.plans.system_draft; },
            displayedPlanForTab() { return state.data.plans.system_draft; },
        },
    };
    if (arabic) {
        const catalog = read("translations/ar.csv").split(/\r?\n/);
        window.AlmdinaLocale = {
            currentLanguage() { return "ar"; },
            direction() { return "rtl"; },
            translate(message) {
                const entry = catalog.find((line) => line.startsWith(`${message},`));
                return entry ? entry.slice(message.length + 1) : String(message);
            },
        };
    }
    const frappe = {
        boot: { lang: arabic ? "ar" : "en" },
        ui: { form: { on() {} } },
        msgprint(message) { messages.push(message); },
        utils: { escape_html: String },
    };
    const context = vm.createContext({
        window, document, frappe, console, JSON, Number, String, Math, Object, Array, Set, Map, WeakMap, Promise, Boolean, Error,
        __: (value) => value,
    });
    [
        "drawing/door_cutting_order_special_shape_geometry.js",
        "drawing/door_cutting_order_shape_output_contract.js",
        "drawing/door_cutting_order_clipped_corner_ux.js",
        "drawing/door_cutting_order_liner_geometry.js",
        "drawing/door_cutting_order_machining_overlay.js",
        "order_entry/edge_banding/door_cutting_order_multi_edge_ux.js",
        "cutting_plan/door_cutting_order_piece_geometry.js",
        "cutting_plan/door_cutting_order_edge_display.js",
        "cutting_plan/door_cutting_order_plan_piece_coloring.js",
        "cutting_plan/door_cutting_order_cutting_plan_print_options.js",
        "cutting_plan/door_cutting_order_cutting_plan_renderer.js",
    ].forEach((file) => {
        vm.runInContext(fs.readFileSync(path.join(planDir, file), "utf8"), context, { filename: file });
    });
    window.__printColored = colored;
    return {
        window, document, body, frm, state, writes, messages,
        permission(value) { allowed = value; },
        dialog() { return document.getElementById("dco-cutting-plan-print-options"); },
        inputs() {
            const found = [];
            const visit = (node) => {
                if (node && node.tagName === "INPUT") found.push(node);
                (node.childNodes || []).forEach(visit);
            };
            visit(document.getElementById("dco-cutting-plan-print-options"));
            return found;
        },
        titleText() {
            const visit = (node) => {
                if (node && node.id === "dco-print-options-title") return node.textContent;
                for (const child of node.childNodes || []) {
                    const found = visit(child);
                    if (found) return found;
                }
                return "";
            };
            return visit(document.getElementById("dco-cutting-plan-print-options"));
        },
        async startPrint() { return window.AlmdinaCuttingPlanRender.print(frm); },
        confirm() {
            const dialog = document.getElementById("dco-cutting-plan-print-options");
            dialog.querySelector(".dco-print-options-confirm").dispatch("click");
        },
        cancel() {
            const dialog = document.getElementById("dco-cutting-plan-print-options");
            dialog.querySelector(".dco-print-options-cancel").dispatch("click");
        },
        chooseColored() {
            const inputs = this.inputs();
            inputs.find((input) => input.value === "colored").checked = true;
            inputs.find((input) => input.value === "plain").checked = false;
            this.dialog().dispatch("change");
        },
    };
}

test("print options dialog appears and defaults to uncolored print", async () => {
    const h = printHarness({ arabic: true });
    const pending = h.startPrint();
    await Promise.resolve();
    const dialog = h.dialog();
    assert.ok(dialog, "the print button must open the options dialog");
    assert.equal(h.titleText(), "طباعة خطة القص");
    assert.equal(h.inputs().find((input) => input.value === "plain").checked, true);
    assert.equal(h.inputs().find((input) => input.value === "colored").checked, false);
    assert.equal(h.writes.length, 0, "printing must wait for confirmation");
    h.confirm();
    assert.equal(await pending, true);
    const html = h.writes.at(-1);
    assert.match(html, /class="dco-print-uncolored"/);
    assert.doesNotMatch(html, /dco-piece--measured/);
    assert.match(html, /html\.dco-print-uncolored \.dco-piece/);
    assert.match(html, /background: #fff !important/);
});

test("colored print reuses shared measurement colors from the light preview", async () => {
    const h = printHarness();
    const pending = h.startPrint();
    await Promise.resolve();
    h.chooseColored();
    h.confirm();
    assert.equal(await pending, true);
    const html = h.writes.at(-1);
    const preview = h.window.AlmdinaCuttingPlanRender.build(h.frm, JSON.parse(h.state.data.plans.system_draft.snapshot_json), { pieceColoring: true });
    const previewFill = preview.match(/data-measure-key="([^"]+)"[^>]*background:([^;"]+)/);
    const printFill = html.match(/data-measure-key="([^"]+)"[^>]*background:([^;"]+)/);
    assert.ok(previewFill && printFill);
    assert.equal(printFill[1], previewFill[1]);
    assert.equal(printFill[2], previewFill[2]);
    assert.match(html, /class="dco-print-colored"/);
    assert.match(html, /html\.dco-print-colored \.dco-piece--measured/);
    assert.match(html, /print-color-adjust: exact/);
    assert.match(html, /--dco-piece-measure-fill:/);
    assert.doesNotMatch(html, /--dco-piece-measure-fill-dark:[^;"]*;[^"]*background:var\(--dco-piece-measure-fill-dark\)/);
});

test("cancel closes the dialog without opening a print document", async () => {
    const h = printHarness();
    const pending = h.startPrint();
    await Promise.resolve();
    assert.ok(h.dialog());
    h.cancel();
    assert.equal(await pending, false);
    assert.equal(h.dialog(), null);
    assert.equal(h.writes.length, 0);
});

test("the same measurement keeps one color across boards and print pages", async () => {
    const h = printHarness();
    const plan = geometry("BOARD-1");
    plan.sheets.push({
        sheet_no: 2,
        pieces: [{
            id: 2, label: "BOARD-2", x: 0, y: 0, w: 60, h: 40,
            original_w: 40, original_h: 60, source_piece_no: 1, piece_type: "Regular", rotated: true,
        }],
    });
    for (let sheet = 3; sheet <= 12; sheet += 1) {
        plan.sheets.push({
            sheet_no: sheet,
            pieces: [{
                id: sheet, label: `BOARD-${sheet}`, x: 0, y: 0, w: 40, h: 60,
                original_w: 40, original_h: 60, source_piece_no: 1, piece_type: "Regular",
            }],
        });
    }
    h.state.data.plans.system_draft.snapshot_json = JSON.stringify(plan);
    const pending = h.startPrint();
    await Promise.resolve();
    h.chooseColored();
    h.confirm();
    assert.equal(await pending, true);
    const html = h.writes.at(-1);
    const keys = Array.from(html.matchAll(/data-measure-key="([^"]+)"/g)).map((match) => match[1]);
    const fills = Array.from(html.matchAll(/data-measure-key="([^"]+)"[^>]*background:([^;"]+)/g));
    assert.equal(new Set(keys).size, 1);
    assert.equal(new Set(fills.map((match) => match[2])).size, 1);
    assert.match(html, /BOARD-1/);
    assert.match(html, /BOARD-12/);
    assert.match(read("public/js/door_cutting_order/cutting_plan/door_cutting_order_cutting_plan_renderer.js"), /const MAX_SHEETS_PER_PAGE = 10/);
    assert.match(read("public/js/door_cutting_order/cutting_plan/door_cutting_order_cutting_plan_renderer.js"), /index \+= MAX_SHEETS_PER_PAGE/);
});

test("special, L, clipped and glass bodies keep holes and manufacturing marks", async () => {
    const h = printHarness();
    h.frm.doc.pieces = [
        { width_cm: 40, length_cm: 70, cut_width_cm: 40, cut_length_cm: 70, piece_type: "Regular", edge_long_right: 1 },
        {
            width_cm: 42, length_cm: 70, cut_width_cm: 42, cut_length_cm: 70, piece_type: "Clipped Corner",
            clipped_corner_position: "Top Right", clipped_corner_width_cm: 8, clipped_corner_length_cm: 10,
        },
        {
            width_cm: 43, length_cm: 70, cut_width_cm: 43, cut_length_cm: 70, piece_type: "L-Shaped Corner",
            clipped_corner_position: "Top Left", clipped_corner_width_cm: 8, clipped_corner_length_cm: 10,
        },
        {
            width_cm: 44, length_cm: 70, cut_width_cm: 44, cut_length_cm: 70, piece_type: "Glass",
            glass_margin_mm: 40, glass_hole_local_mm: [[40, 40], [400, 40], [400, 660], [40, 660]],
        },
    ];
    const plan = {
        full_board_width_cm: 122, full_board_length_cm: 244,
        usable_board_width_cm: 122, usable_board_length_cm: 244,
        sheets: [{
            sheet_no: 1,
            pieces: [
                { id: 1, label: "R1", source_piece_no: 1, x: 0, y: 0, w: 40, h: 70, original_w: 40, original_h: 70, piece_type: "Regular" },
                { id: 2, label: "C1", source_piece_no: 2, x: 42, y: 0, w: 42, h: 70, original_w: 42, original_h: 70, piece_type: "Clipped Corner", clipped_corner_position: "Top Right", clipped_corner_width_cm: 8, clipped_corner_length_cm: 10 },
                { id: 3, label: "L1", source_piece_no: 3, x: 0, y: 72, w: 43, h: 70, original_w: 43, original_h: 70, piece_type: "L-Shaped Corner", clipped_corner_position: "Top Left", clipped_corner_width_cm: 8, clipped_corner_length_cm: 10 },
                { id: 4, label: "G1", source_piece_no: 4, x: 44, y: 72, w: 44, h: 70, original_w: 44, original_h: 70, piece_type: "Glass", glass_margin_mm: 40, glass_hole_local_mm: [[40, 40], [400, 40], [400, 660], [40, 660]] },
            ],
        }],
    };
    h.state.data.plans.system_draft.snapshot_json = JSON.stringify(plan);
    const pending = h.startPrint();
    await Promise.resolve();
    h.chooseColored();
    h.confirm();
    assert.equal(await pending, true);
    const html = h.writes.at(-1);
    assert.match(html, /data-piece-type="Clipped Corner"/);
    assert.match(html, /data-piece-type="L-Shaped Corner"/);
    assert.match(html, /data-piece-type="Glass"[\s\S]*fill-rule="evenodd"/);
    assert.match(html, /dco-edge-line/);
    assert.match(html, /html\.dco-print-colored \.dco-piece--measured\.dco-vector-piece \{\s*background: transparent !important;/);
    assert.match(html, /stroke: #e00000 !important/);
    assert.match(html, /dco-piece-number/);
});

test("dark desk theme still prints light paper colors", async () => {
    const h = printHarness({ dark: true });
    const pending = h.startPrint();
    await Promise.resolve();
    h.chooseColored();
    h.confirm();
    assert.equal(await pending, true);
    const html = h.writes.at(-1);
    assert.match(html, /background: #fff !important/);
    assert.doesNotMatch(html, /#3F362C/);
    const fill = html.match(/background:(#[0-9A-Fa-f]{6})/);
    const preview = h.window.AlmdinaCuttingPlanRender.build(
        h.frm,
        JSON.parse(h.state.data.plans.system_draft.snapshot_json),
        { pieceColoring: true }
    );
    const previewFill = preview.match(/data-measure-key="[^"]+"[^>]*background:(#[0-9A-Fa-f]{6})/);
    assert.ok(previewFill);
    assert.match(html, new RegExp(previewFill[1]));
    assert.ok(fill);
});

test("consecutive prints do not leak the coloring choice", async () => {
    const h = printHarness();
    let pending = h.startPrint();
    await Promise.resolve();
    h.chooseColored();
    h.confirm();
    assert.equal(await pending, true);
    assert.match(h.writes.at(-1), /class="dco-print-colored"/);
    pending = h.startPrint();
    await Promise.resolve();
    assert.equal(h.inputs().find((input) => input.value === "plain").checked, true);
    h.confirm();
    assert.equal(await pending, true);
    assert.match(h.writes.at(-1), /class="dco-print-uncolored"/);
    assert.doesNotMatch(h.writes.at(-1), /dco-piece--measured/);
});

test("print permission and source checks still run before and after the dialog", async () => {
    const h = printHarness();
    h.permission(false);
    assert.equal(await h.startPrint(), false);
    assert.equal(h.dialog(), null);
    h.permission(true);
    const pending = h.startPrint();
    await Promise.resolve();
    h.state.data.plans.system_draft = { ...h.state.data.plans.system_draft, revision: 9 };
    h.confirm();
    assert.equal(await pending, false);
    assert.equal(h.writes.length, 0);
});

test("preview, editor and operational files stay outside the print CSS scopes", () => {
    const preview = read("public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_content_styles.js");
    const editor = read("public/css/board_editor.css");
    const operational = read("public/css/door_cutting_order_operational_files.css");
    const renderer = read("public/js/door_cutting_order/cutting_plan/door_cutting_order_cutting_plan_renderer.js");
    assert.match(renderer, /html\.dco-print-uncolored/);
    assert.match(renderer, /html\.dco-print-colored/);
    assert.doesNotMatch(preview, /dco-print-colored|dco-print-uncolored/);
    assert.doesNotMatch(editor, /dco-print-colored|dco-print-uncolored/);
    assert.doesNotMatch(operational, /dco-print-colored|dco-print-uncolored/);
    assert.match(preview, /background:#F3EDE0 !important/);
    assert.match(read("translations/ar.csv"), /Colored print,طباعة ملونة/);
    assert.match(read("translations/ar.csv"), /Print without coloring,طباعة بدون تلوين/);
});
