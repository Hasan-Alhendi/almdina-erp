"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const operationalCss = fs.readFileSync(
    path.join(root, "public/css/door_cutting_order_operational_files.css"),
    "utf8"
);
const planStyles = fs.readFileSync(
    path.join(root, "public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_content_styles.js"),
    "utf8"
);
const presenter = fs.readFileSync(
    path.join(root, "public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_board_presenter.js"),
    "utf8"
);
const renderer = fs.readFileSync(
    path.join(root, "public/js/door_cutting_order/cutting_plan/door_cutting_order_cutting_plan_renderer.js"),
    "utf8"
);
const operationalUx = fs.readFileSync(
    path.join(root, "public/js/door_cutting_order/cnc/door_cutting_order_operational_files_ux.js"),
    "utf8"
);

function declarations(source, selector) {
    const index = source.indexOf(selector);
    assert.ok(index >= 0, selector);
    const open = source.indexOf("{", index);
    const close = source.indexOf("}", open);
    return source.slice(open + 1, close).replace(/\s+/g, "");
}

const planBoard = declarations(
    planStyles,
    '[data-theme="dark"] [data-fieldname="cutting_plan_html"] .dco-sheet-board'
);
const operationalBoard = declarations(
    operationalCss,
    '[data-theme="dark"] .dco-operational-files .dco-sheet-board'
);
assert.match(planBoard, /background:#3F362C!important/);
assert.match(operationalBoard, /background-color:var\(--alm-nav-dock,#1c1c1c\)!important/);
assert.match(operationalBoard, /border-color:var\(--alm-list-header-ink,#e5e5e5\)!important/);
assert.notEqual(operationalBoard, planBoard);

const planHatch = declarations(
    planStyles,
    '[data-theme="dark"] [data-fieldname="cutting_plan_html"] .dco-board-waste-hatch'
);
const operationalHatch = declarations(
    operationalCss,
    '[data-theme="dark"] .dco-operational-files .dco-board-waste-hatch'
);
assert.match(planHatch, /rgba\(214,190,150,\.16\)/);
assert.match(
    operationalHatch,
    /repeating-linear-gradient\(45deg,color-mix\(insrgb,var\(--alm-list-header-ink,#e5e5e5\)28%,transparent\)01px,transparent1px8px\)/
);
assert.notEqual(operationalHatch, planHatch);

const previewBoard = declarations(
    operationalCss,
    '[data-theme="dark"] .dco-operational-sheet__preview .dco-sheet-board'
);
assert.equal(previewBoard, operationalBoard);

const lightBoard = declarations(
    operationalCss,
    ".dco-operational-files .dco-board-gallery .dco-sheet-board {"
);
assert.equal(lightBoard.includes("background-color"), false);
assert.equal(lightBoard.includes("--alm-nav-dock"), false);
assert.match(renderer, /background:#fff/);
assert.match(renderer, /rgba\(71,85,105,\.18\) 0 1px,transparent 1px 8px/);

const printBoard = declarations(
    operationalCss,
    '[data-theme="dark"] .dco-operational-files .dco-sheet-board,\n    [data-theme="dark"] .dco-operational-sheet__preview .dco-sheet-board {\n        background-color: #fff !important;'
);
assert.match(printBoard, /background-color:#fff!important/);
assert.match(printBoard, /border-color:#111!important/);

assert.match(operationalCss, /--dco-door-fill-regular:\s*#34495e/);
assert.match(operationalCss, /--dco-door-fill-shaped:\s*#c9a35a/);
assert.match(operationalCss, /--dco-door-fill-exact:\s*#c07238/);
assert.match(operationalCss, /fill:\s*#ffffff;/);
assert.match(operationalCss, /\[data-theme="dark"\] \.dco-cnc-sheet-page \.dco-cnc-cut-preview__board-fill/);
assert.match(operationalCss, /grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
assert.match(operationalCss, /\.dco-operational-files\[data-board-columns="4"\] \.dco-board-gallery/);

const planButton = declarations(
    planStyles,
    '[data-fieldname="cutting_plan_html"] .dco-board-gallery .dco-board-focus-trigger {'
);
const operationalButton = declarations(
    operationalCss,
    ".dco-operational-files .dco-board-gallery .dco-board-focus-trigger {"
);
for (const declaration of [
    "width:28px",
    "min-width:28px",
    "height:28px",
    "min-height:28px",
    "padding:0",
    "border:1pxsolidvar(--alm-card-border,#e4e8ee)",
    "border-radius:7px",
    "background:var(--alm-surface-muted,#f4f6f8)",
    "color:var(--alm-text-strong,#101828)",
]) {
    assert.ok(planButton.includes(declaration), declaration);
    assert.ok(operationalButton.includes(declaration), declaration);
}

const planIcon = declarations(
    planStyles,
    '[data-fieldname="cutting_plan_html"] .dco-board-gallery .dco-board-focus-trigger__icon svg'
);
const operationalIcon = declarations(
    operationalCss,
    ".dco-operational-files .dco-board-gallery .dco-board-focus-trigger__icon svg"
);
assert.equal(operationalIcon, planIcon);
assert.match(operationalIcon, /width:14px/);
assert.match(operationalIcon, /stroke-width:1\.8/);

const planHover = declarations(
    planStyles,
    '[data-fieldname="cutting_plan_html"] .dco-board-gallery .dco-board-focus-trigger:hover'
);
const operationalHover = declarations(
    operationalCss,
    ".dco-operational-files .dco-board-gallery .dco-board-focus-trigger:hover"
);
assert.equal(operationalHover, planHover);
assert.match(operationalHover, /border-color:#9caab6/);
assert.match(operationalHover, /background:var\(--alm-card,#ffffff\)/);

assert.match(
    operationalCss,
    /\.dco-operational-files\[data-phone-gallery="1"\] \.dco-board-gallery \.dco-board-focus-trigger \{\s*width:\s*32px;/
);
assert.match(
    planStyles,
    /\.dco-cutting-plan\[data-phone-gallery="1"\] \.dco-board-gallery \.dco-board-focus-trigger \{\s*width:32px;/
);

const icon = presenter.slice(
    presenter.indexOf('class="dco-board-focus-trigger__icon"'),
    presenter.indexOf("</svg></span>") + "</svg></span>".length
);
assert.ok(operationalUx.includes(icon));
assert.match(operationalUx, /class="dco-board-focus-trigger dco-operational-files__open"/);
assert.match(operationalUx, /data-sheet-no=/);
assert.match(operationalUx, /querySelectorAll\("\.dco-operational-files__open"\)/);
assert.match(operationalUx, /openSheetSettingsTab\(frm\.doc\.name, sheetNo\)/);
assert.equal(operationalUx.includes("⤢"), false);
assert.match(planStyles, /\[data-theme="dark"\] \[data-fieldname="cutting_plan_html"\] \.dco-sheet-board/);

console.log("operational_files_board_surface.test.js passed");
