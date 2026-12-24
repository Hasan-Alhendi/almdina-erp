"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../../");
const defaultsPath = path.join(
    root,
    "public/js/door_cutting_order/order_entry/door_cutting_order_defaults.js"
);
const operatorPath = path.join(
    root,
    "public/js/door_cutting_order/order_entry/door_cutting_order_operator_ux.js"
);

function createElement(tagName) {
    const node = {
        nodeType: 1,
        tagName: String(tagName || "div").toUpperCase(),
        className: "",
        textContent: "",
        children: [],
        attributes: {},
        parentNode: null,
        setAttribute(name, value) {
            this.attributes[name] = String(value);
        },
        removeAttribute(name) {
            delete this.attributes[name];
        },
        getAttribute(name) {
            return Object.prototype.hasOwnProperty.call(this.attributes, name)
                ? this.attributes[name]
                : null;
        },
        appendChild(child) {
            child.parentNode = this;
            this.children.push(child);
            return child;
        },
        remove() {
            if (!this.parentNode) return;
            this.parentNode.children = this.parentNode.children.filter(child => child !== this);
            this.parentNode = null;
        },
        querySelector(selector) {
            return queryAll(this, selector)[0] || null;
        },
        querySelectorAll(selector) {
            return queryAll(this, selector);
        },
        addEventListener() {},
    };
    return node;
}

function matches(node, selector) {
    if (!node || node.nodeType !== 1) return false;
    if (selector.startsWith(".")) {
        return String(node.className || "").split(/\s+/).includes(selector.slice(1));
    }
    return node.tagName === selector.toUpperCase();
}

function queryAll(node, selector) {
    const found = [];
    (node.children || []).forEach(child => {
        if (matches(child, selector)) found.push(child);
        found.push(...queryAll(child, selector));
    });
    return found;
}

function fieldControl(value) {
    const wrapper = createElement("div");
    const inputWrapper = createElement("div");
    inputWrapper.className = "control-input-wrapper";
    const input = createElement("input");
    input.value = value == null ? "" : String(value);
    inputWrapper.appendChild(input);
    wrapper.appendChild(inputWrapper);
    const listeners = [];
    return {
        wrapper,
        input,
        field: {
            $wrapper: {
                get() { return wrapper; },
            },
            $input: {
                val() { return input.value; },
                get() { return input; },
            },
        },
        setValue(next) {
            input.value = next == null ? "" : String(next);
            listeners.forEach(handler => handler());
        },
        bindInput(handler) {
            listeners.push(handler);
        },
        errorText() {
            const error = wrapper.querySelector(".dco-board-dimension-error");
            return error ? error.textContent : "";
        },
        invalid() {
            return input.getAttribute("aria-invalid") === "true";
        },
    };
}

function makeForm({ isNew = true, length = "", width = "", name = "new-door-cutting-order-1" } = {}) {
    const lengthField = fieldControl(length);
    const widthField = fieldControl(width);
    const frm = {
        doc: {
            doctype: "Door Cutting Order",
            name,
            board_length_cm: length,
            board_width_cm: width,
        },
        fields_dict: {
            board_length_cm: lengthField.field,
            board_width_cm: widthField.field,
        },
        is_new() { return isNew; },
        dirty() {},
        set_df_property() {},
        set_value() { return Promise.resolve(); },
    };
    lengthField.field.$input.get = () => {
        lengthField.input.addEventListener = (_type, handler) => lengthField.bindInput(handler);
        return lengthField.input;
    };
    widthField.field.$input.get = () => {
        widthField.input.addEventListener = (_type, handler) => widthField.bindInput(handler);
        return widthField.input;
    };
    return { frm, lengthField, widthField };
}

const handlers = {};
const window = {};
const document = {
    createElement,
};
const sandbox = {
    window,
    document,
    frappe: {
        ui: { form: { on(doctype, events) { handlers[doctype] = events; } } },
        call() { return Promise.resolve({ message: {} }); },
    },
    __: message => String(message),
    console,
    Promise,
    Object,
    String,
    Number,
};
window.frappe = sandbox.frappe;
window.AlmdinaDocumentContext = {
    capture() { return { name: "x" }; },
    isCurrent() { return true; },
};

vm.runInNewContext(fs.readFileSync(defaultsPath, "utf8"), sandbox, { filename: defaultsPath });

const api = window.AlmdinaOrderDimensionValidation;
assert.equal(typeof api.notePieceMeasurementEntry, "function");
assert.equal(typeof api.revealBoardDimensionsForSave, "function");

function paintNewOrder(setup) {
    const view = makeForm(setup);
    handlers["Door Cutting Order"].onload(view.frm);
    handlers["Door Cutting Order"].refresh(view.frm);
    return view;
}

// 1. Opening a new order does not show board-dimension messages or error styling.
const opened = paintNewOrder();
assert.equal(opened.lengthField.errorText(), "");
assert.equal(opened.widthField.errorText(), "");
assert.equal(opened.lengthField.invalid(), false);
assert.equal(opened.widthField.invalid(), false);
assert.equal(api.boardDimensions(opened.frm).valid, false);

// 2. Re-running refresh / table redraw must not treat init as user entry.
api.refreshBoardDimensionValidation(opened.frm);
handlers["Door Cutting Order"].refresh(opened.frm);
assert.equal(opened.lengthField.errorText(), "");
assert.equal(opened.widthField.errorText(), "");

// 3-5. Entering a door width validates board width only.
api.notePieceMeasurementEntry(opened.frm, "width_cm");
assert.equal(opened.widthField.errorText(), "Board width must be a positive number.");
assert.equal(opened.lengthField.errorText(), "");
assert.equal(opened.widthField.invalid(), true);
assert.equal(opened.lengthField.invalid(), false);

// Entering a door length validates board length only.
api.notePieceMeasurementEntry(opened.frm, "length_cm");
assert.equal(opened.lengthField.errorText(), "Board length must be a positive number.");
assert.equal(opened.widthField.errorText(), "Board width must be a positive number.");

// 6. Correcting a board value clears the matching message immediately.
opened.widthField.setValue("122");
opened.frm.doc.board_width_cm = 122;
api.refreshBoardDimensionValidation(opened.frm);
assert.equal(opened.widthField.errorText(), "");
assert.equal(opened.widthField.invalid(), false);
assert.equal(opened.lengthField.errorText(), "Board length must be a positive number.");

opened.lengthField.setValue("244");
opened.frm.doc.board_length_cm = 244;
api.refreshBoardDimensionValidation(opened.frm);
assert.equal(opened.lengthField.errorText(), "");
assert.equal(api.boardDimensions(opened.frm).valid, true);

// 7. Save reveals both empty fields.
const saveEmpty = paintNewOrder({ name: "new-door-cutting-order-save-empty" });
api.revealBoardDimensionsForSave(saveEmpty.frm);
assert.equal(saveEmpty.lengthField.errorText(), "Board length must be a positive number.");
assert.equal(saveEmpty.widthField.errorText(), "Board width must be a positive number.");

// 8. Save with only one valid field shows the invalid field only.
const saveOne = paintNewOrder({
    name: "new-door-cutting-order-save-one",
    length: "244",
    width: "",
});
api.revealBoardDimensionsForSave(saveOne.frm);
assert.equal(saveOne.lengthField.errorText(), "");
assert.equal(saveOne.widthField.errorText(), "Board width must be a positive number.");

// 9. Zero or negative values remain invalid and are shown on save.
["0", "-4", "abc"].forEach((value, index) => {
    const invalid = paintNewOrder({
        name: `new-door-cutting-order-invalid-${index}`,
        length: value,
        width: value,
    });
    assert.equal(api.positiveNumber(value), null);
    api.revealBoardDimensionsForSave(invalid.frm);
    assert.equal(invalid.lengthField.errorText(), "Board length must be a positive number.");
    assert.equal(invalid.widthField.errorText(), "Board width must be a positive number.");
});

// 10. Valid measurements stay clean on open and save.
const valid = paintNewOrder({
    name: "new-door-cutting-order-valid",
    length: "244",
    width: "122",
});
assert.equal(valid.lengthField.errorText(), "");
assert.equal(valid.widthField.errorText(), "");
api.revealBoardDimensionsForSave(valid.frm);
assert.equal(valid.lengthField.errorText(), "");
assert.equal(valid.widthField.errorText(), "");
assert.equal(api.boardDimensions(valid.frm).valid, true);

// Existing saved orders keep immediate display of invalid persisted values.
const existing = makeForm({
    isNew: false,
    name: "DCO-2026-00001",
    length: "",
    width: "",
});
handlers["Door Cutting Order"].refresh(existing.frm);
assert.equal(existing.lengthField.errorText(), "Board length must be a positive number.");
assert.equal(existing.widthField.errorText(), "Board width must be a positive number.");

const defaultsSource = fs.readFileSync(defaultsPath, "utf8");
assert.match(defaultsSource, /function shouldShowBoardFieldError/);
assert.match(defaultsSource, /New orders wait/);
assert.doesNotMatch(defaultsSource, /display:\s*none/);

const operatorSource = fs.readFileSync(operatorPath, "utf8");
assert.match(operatorSource, /notePieceMeasurementEntry\(frm, pieceFieldname\)/);
assert.match(operatorSource, /revealBoardDimensionsForSave\(frm\)/);
assert.match(operatorSource, /correspondingBoardDimensionReady/);
assert.match(operatorSource, /Please enter board length and width first\./);
assert.match(operatorSource, /Exceeds length/);
assert.match(operatorSource, /Exceeds width/);

const catalog = fs.readFileSync(path.join(root, "translations/ar.csv"), "utf8");
assert.match(catalog, /^Board length must be a positive number\.,يجب أن يكون طول اللوح رقماً موجباً أكبر من الصفر\.$/m);
assert.match(catalog, /^Board width must be a positive number\.,يجب أن يكون عرض اللوح رقماً موجباً أكبر من الصفر\.$/m);

console.log("board_dimension_validation_timing.test.js passed");
