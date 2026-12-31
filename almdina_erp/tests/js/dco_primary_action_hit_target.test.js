"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");

function read(relativePath) {
    return fs.readFileSync(path.join(root, relativePath), "utf8");
}

const presentationCss = read("public/css/door_cutting_order_form_presentation.css");
const printPresenter = read("public/js/door_cutting_order/printing/door_cutting_order_document_print_presenter.js");
const saveRender = read("public/js/door_cutting_order/core/door_cutting_order_save_render_performance_ux.js");
const assets = read("frontend_assets.py");

assert.match(
    presentationCss,
    /\.dco-form-presentation-shell \.page-head \.primary-action > \*/ 
);
assert.match(
    presentationCss,
    /\.dco-operator-form \.page-head \.primary-action > \*/
);
assert.match(presentationCss, /pointer-events:\s*none/);
assert.match(assets, /door_cutting_order_form_presentation\.css\?v=12/);
assert.match(printPresenter, /function clickElement\(event\)/);
assert.match(printPresenter, /target\.nodeType === 1/);
assert.match(saveRender, /rawTarget\.nodeType === 1/);
assert.doesNotMatch(printPresenter, /event\.target\.closest\(/);
assert.doesNotMatch(saveRender, /event\.target\.closest\(/);

function createClassList() {
    const values = new Set();
    return {
        add(...tokens) { tokens.forEach((token) => values.add(token)); },
        contains(token) { return values.has(token); },
    };
}

function loadPrintPresenter() {
    const listeners = [];
    const documentElement = {
        _dcoUnifiedDocumentPrintBound: false,
        addEventListener(type, handler, capture) {
            listeners.push({ type, handler, capture });
        },
    };
    const formHandlers = {};
    const fakeWindow = {
        frappe: {
            ui: {
                form: {
                    on(_doctype, handlers) {
                        Object.assign(formHandlers, handlers);
                    },
                },
            },
        },
        AlmdinaDocumentContext: {
            capture() { return "doc-1"; },
            isCurrent() { return true; },
        },
    };
    const context = vm.createContext({
        window: fakeWindow,
        document: documentElement,
        frappe: fakeWindow.frappe,
        console,
        Object,
        String,
        Number,
        Boolean,
        Promise,
        Error,
        Map,
        Set,
    });
    vm.runInContext(printPresenter, context, {
        filename: "door_cutting_order_document_print_presenter.js",
    });
    formHandlers.refresh({
        doctype: "Door Cutting Order",
        doc: { name: "new-door-cutting-order-1" },
    });
    return { listeners, documentElement };
}

function loadSaveRender() {
    const listeners = [];
    const formRoot = {
        nodeType: 1,
        _dcoDeferredRenderTabsBound: false,
        addEventListener(type, handler) {
            listeners.push({ type, handler });
        },
        querySelector() { return null; },
    };
    const frm = {
        doctype: "Door Cutting Order",
        doc: { name: "DCO-HIT-1", pieces: [] },
        wrapper: formRoot,
        fields_dict: {},
        _dco_cost_render_deferred: true,
    };
    const formHandlers = {};
    const fakeWindow = {
        requestAnimationFrame(callback) {
            callback();
            return 1;
        },
    };
    const context = vm.createContext({
        window: fakeWindow,
        document: {
            createElement() {
                return { innerHTML: "", content: {}, querySelector() { return null; } };
            },
        },
        frappe: {
            ui: {
                form: {
                    on(_doctype, handlers) {
                        Object.assign(formHandlers, handlers);
                    },
                },
            },
        },
        console,
        Object,
        String,
        Array,
        Boolean,
    });
    vm.runInContext(saveRender, context, {
        filename: "door_cutting_order_save_render_performance_ux.js",
    });
    fakeWindow.AlmdinaSaveRenderPerformanceUX.install(frm);
    return { listeners, frm };
}

function verifyPrintPresenterIgnoresSaveLabelTextNode() {
    const env = loadPrintPresenter();
    const click = env.listeners.find((entry) => entry.type === "click" && entry.capture === true);
    assert.ok(click, "print presenter must bind a capture click handler");
    const textNode = { nodeType: 3, textContent: "حفظ", parentElement: { nodeType: 1, closest() { return null; } } };
    assert.doesNotThrow(() => {
        click.handler({
            target: textNode,
            preventDefault() {},
            stopImmediatePropagation() {},
        });
    });
}

function verifySaveRenderIgnoresSaveLabelTextNode() {
    const env = loadSaveRender();
    const click = env.listeners.find((entry) => entry.type === "click");
    assert.ok(click, "save-render UX must bind a form click handler");
    const parent = {
        nodeType: 1,
        closest(selector) {
            return selector === "[data-fieldname='cost_tab']" ? null : null;
        },
    };
    const textNode = { nodeType: 3, textContent: "حفظ", parentElement: parent };
    assert.doesNotThrow(() => {
        click.handler({ target: textNode });
    });
}

verifyPrintPresenterIgnoresSaveLabelTextNode();
verifySaveRenderIgnoresSaveLabelTextNode();
console.log("DCO primary-action hit target simulation passed");
