"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");

function source(relative) {
    return fs.readFileSync(path.join(root, relative), "utf8");
}

const css = source("public/css/door_cutting_order_extra_addons.css");
const closeRule = css.slice(
    css.indexOf(".dco-addons-modal .dco-addons-footer .btn,"),
    css.indexOf(".dco-addons-remove:not(:disabled)")
);
assert.match(closeRule, /\.dco-dialog-close/);
assert.match(closeRule, /min-height:\s*var\(--alm-height-button,\s*42px\)/);
assert.match(closeRule, /border-radius:\s*var\(--alm-radius-button,\s*10px\)/);
assert.match(closeRule, /\.modal-footer \.es-button\.dco-dialog-close/);
assert.match(closeRule, /background:\s*var\(--control-bg\)/);
assert.match(closeRule, /color:\s*var\(--text-color\)/);
assert.match(closeRule, /background:\s*var\(--btn-default-hover-bg\)/);
assert.match(closeRule, /outline:\s*var\(--focus-default\)/);
assert.equal(closeRule.includes("btn-primary"), false);
assert.equal(closeRule.includes("[data-variant=\"solid\"]"), false);
assert.equal(closeRule.includes("#fff"), false);
assert.equal(closeRule.includes("#dbe4f0"), false);

const addons = source("public/js/door_cutting_order/order_entry/extra_addons/door_cutting_order_addons_dialog.js");
assert.match(
    addons,
    /class="btn btn-default btn-sm dco-dialog-close" data-addons-cancel/
);
assert.match(addons, /class="btn btn-sm alm-btn-primary" data-addons-apply/);
assert.equal(addons.includes("data-addons-apply") && addons.includes("dco-dialog-close\" data-addons-apply"), false);

const corner = source("public/js/door_cutting_order/drawing/door_cutting_order_clipped_corner_ux.js");
const glass = source("public/js/door_cutting_order/drawing/door_cutting_order_glass_shape_ux.js");
assert.match(corner, /primary_action_label: readOnly\s*\?\s*\(__\("Close"\)\)\s*:\s*\(__\("Apply corner"\)\)/);
assert.match(glass, /primary_action_label: readOnly \? __\("Close"\) : __\("Apply Shape"\)/);
assert.match(corner, /button\.removeClass\("btn-primary"\)\.addClass\("btn-default btn-sm dco-dialog-close"\)/);
assert.match(corner, /button\.removeAttr\("data-variant"\)/);
assert.match(glass, /corners\.markDialogCloseButton\(dialog\)/);
const cornerReadOnly = corner.slice(corner.indexOf("if (readOnly) {"), corner.indexOf("root.querySelectorAll(\".dco-corner-position\")"));
assert.match(cornerReadOnly, /markDialogCloseButton\(dialog\)/);
assert.equal(corner.includes("data-liner-cancel") && corner.includes("dco-dialog-close\" data-liner"), false);

const context = {
    frappe: { utils: { escape_html: (value) => String(value) } },
    __: (message) => message,
    document: { head: { appendChild() {} }, createElement: () => ({}) },
};
context.window = context;
context.globalThis = context;
vm.createContext(context);
vm.runInContext(
    source("public/js/door_cutting_order/drawing/door_cutting_order_clipped_corner_ux.js"),
    context,
    { filename: "door_cutting_order_clipped_corner_ux.js" }
);

const classes = new Set(["btn", "btn-primary", "btn-modal-primary", "es-button"]);
const attrs = new Map([["data-variant", "solid"]]);
const button = {
    length: 1,
    removeClass(name) {
        classes.delete(name);
        return button;
    },
    addClass(name) {
        name.split(/\s+/).forEach((item) => classes.add(item));
        return button;
    },
    removeAttr(name) {
        attrs.delete(name);
        return button;
    },
};
context.window.AlmdinaClippedCornerEditor.markDialogCloseButton({
    get_primary_btn: () => button,
});
assert.equal(classes.has("btn-primary"), false);
assert.equal(classes.has("btn-default"), true);
assert.equal(classes.has("btn-sm"), true);
assert.equal(classes.has("dco-dialog-close"), true);
assert.equal(attrs.has("data-variant"), false);

console.log("door dialog close button contract passed");
