"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../../public/js/door_cutting_order");

function read(relativePath) {
    return fs.readFileSync(path.join(root, relativePath), "utf8");
}

function elementFrom(html) {
    const node = {
        innerHTML: html,
        dataset: {},
        style: { setProperty() {} },
        get outerHTML() { return this.innerHTML; },
        querySelector(selector) {
            const token = String(selector || "").replace(".", "");
            if (!token || !this.innerHTML.includes(token)) return null;
            return elementFrom(this.innerHTML);
        },
        querySelectorAll(selector) {
            const found = this.querySelector(selector);
            return found ? [found] : [];
        },
        cloneNode() { return elementFrom(this.innerHTML); },
    };
    return node;
}

const prints = [];
const fakeWindow = {
    AlmdinaCuttingPlanPrintOptions: {
        printOptionsFromHint() { return { pieceColoring: false, printMode: "plain" }; },
    },
    AlmdinaOrderDocumentPrintTheme: {
        headerHtml() { return ""; },
        headerCss() { return ""; },
        fontCss() { return ""; },
        footerCss() { return ""; },
        footerHtml() { return ""; },
    },
    open() {
        return {
            document: {
                open() {},
                write(html) { prints.push(String(html)); },
                close() {},
            },
            close() {},
        };
    },
};
const documentStub = {
    documentElement: {
        lang: "ar",
        getAttribute(name) { return name === "dir" ? "rtl" : name === "lang" ? this.lang : null; },
    },
    getElementById() { return null; },
    createElement() { return elementFrom(""); },
    head: { appendChild() {} },
};
const frappe = {
    boot: { lang: "ar" },
    msgprint() {},
    ui: { form: { on() {} } },
    utils: { escape_html(value) { return String(value ?? ""); } },
};

const context = vm.createContext({
    window: fakeWindow,
    document: documentStub,
    frappe,
    console,
    JSON,
    Number,
    String,
    Math,
    Object,
    Array,
    Set,
    Map,
    WeakMap,
    Promise,
    Boolean,
    Error,
    __: (value) => value,
});

[
    "drawing/door_cutting_order_special_shape_geometry.js",
    "drawing/door_cutting_order_shape_output_contract.js",
    "drawing/door_cutting_order_clipped_corner_ux.js",
    "cutting_plan/door_cutting_order_piece_geometry.js",
    "cutting_plan/door_cutting_order_edge_display.js",
    "cutting_plan/door_cutting_order_cutting_plan_renderer.js",
].forEach((relativePath) => {
    vm.runInContext(read(relativePath), context, { filename: relativePath });
});

const renderer = fakeWindow.AlmdinaCuttingPlanRender;
const frm = {
    doc: {
        name: "DCO-BREAK-ONLY",
        customer: "عميل",
        board_description: "MDF",
        pieces: [],
    },
};
fakeWindow.cur_frm = frm;
let generation = 1;
fakeWindow.AlmdinaDocumentContext = {
    capture() { return { identity: frm.doc.name, generation }; },
    isCurrent(_frm, token) { return token.identity === frm.doc.name && token.generation === generation; },
};
fakeWindow.AlmdinaPermissions = { canDocument() { return true; } };
let currentRow;
let currentTab = "System";
fakeWindow.AlmdinaPlanTabsUX = { activeTab() { return currentTab; } };
fakeWindow.AlmdinaPlanWorkspaceState = {
    snapshot() { return { status: "ready", data: { order_name: frm.doc.name } }; },
    displayedPlanForTab() { return currentRow; },
};

function planFor(piece) {
    return {
        usable_board_width_cm: 122,
        usable_board_length_cm: 244,
        full_board_width_cm: 122,
        full_board_length_cm: 244,
        sheets: [{
            sheet_no: 1,
            pieces: [piece],
        }],
    };
}

function cornerPiece(label, flags) {
    return {
        id: label,
        x: 0,
        y: 0,
        w: 100,
        h: 200,
        original_w: 100,
        original_h: 200,
        area_m2: 0.2,
        label,
        piece_type: "Clipped Corner",
        clipped_corner_position: "Top Right",
        clipped_corner_width_cm: 20,
        clipped_corner_length_cm: 40,
        rotated: false,
        edge_width_top: 0,
        edge_width_bottom: 0,
        edge_long_right: 0,
        edge_long_left: 0,
        edge_break: 0,
        edge_break_only: 0,
        ...flags,
    };
}

function outline(html) {
    return (html.match(/<path d="([^"]+)"/) || [])[1] || "";
}

function breakOnlyPoints(html) {
    return (html.match(/dco-edge-break-only-svg"[^>]*points="([^"]+)"/) || [])[1] || "";
}

const alone = cornerPiece("alone", { edge_break_only: 1 });
const withSide = cornerPiece("with-side", {
    edge_break_only: 1,
    edge_width_top: 1,
});
const fullPath = cornerPiece("full-path", { edge_break: 1 });
const clear = cornerPiece("clear", {});
const aloneOutline = outline(renderer.build(frm, planFor(clear)));

const aloneHtml = renderer.build(frm, planFor(alone));
const alonePoints = breakOnlyPoints(aloneHtml);
assert.ok(alonePoints, "Break-only with no outer sides must draw the diagonal edge");
assert.equal(alonePoints.split(" ").length, 2, "Break-only highlighting must cover the diagonal segment only");
assert.equal(outline(aloneHtml), aloneOutline, "Edge banding must not change the cut outline");
assert.doesNotMatch(aloneHtml, /dco-edge-break-svg"/);

const withSideHtml = renderer.build(frm, planFor(withSide));
assert.ok(breakOnlyPoints(withSideHtml), "Break-only must still draw beside an outer side");
assert.match(withSideHtml, /dco-edge-line-svg "/);
assert.equal(outline(withSideHtml), aloneOutline);

const fullPathHtml = renderer.build(frm, planFor(fullPath));
assert.match(fullPathHtml, /dco-edge-break-svg"/);
assert.equal(breakOnlyPoints(fullPathHtml), "");
assert.equal(outline(fullPathHtml), aloneOutline);

const clearHtml = renderer.build(frm, planFor(clear));
assert.doesNotMatch(clearHtml, /dco-piece-edge-svg/);
assert.doesNotMatch(clearHtml, /dco-edge-line-svg/);

async function printed(piece) {
    prints.length = 0;
    const plan = planFor(piece);
    currentRow = { name: `PLAN-${piece.id}`, revision: 1, snapshot_json: JSON.stringify(plan) };
    const opened = await renderer.print(frm, plan);
    assert.equal(opened, true);
    return prints[prints.length - 1] || "";
}

async function main() {
    const printedAlone = await printed(alone);
    assert.equal(breakOnlyPoints(printedAlone), alonePoints, "Print must use the same break-only diagonal as the preview");
    assert.equal(outline(printedAlone), aloneOutline);

    const printedWithSide = await printed(withSide);
    assert.ok(breakOnlyPoints(printedWithSide));
    assert.match(printedWithSide, /dco-edge-line-svg "/);

    const printedFullPath = await printed(fullPath);
    assert.match(printedFullPath, /dco-edge-break-svg"/);
    assert.equal(breakOnlyPoints(printedFullPath), "");

    const printedClear = await printed(clear);
    assert.doesNotMatch(printedClear, /<svg class="dco-piece-edge-svg/);
    assert.doesNotMatch(printedClear, /<polyline/);
    assert.doesNotMatch(printedClear, /dco-edge-break-only-svg/);

    assert.equal(await renderer.print(frm, planFor(alone)), false,
        "a plan other than the verified row must be rejected");
    assert.equal(prints.length, 2, "a rejected plan cannot create a window");

    for (const tab of ["Custom", "Approved"]) {
        currentTab = tab;
        const piece = tab === "Custom" ? withSide : fullPath;
        const html = await printed(piece);
        // The verified plan row owns print identity, but plan names/revisions are
        // intentionally omitted from the printed header. Prove the chosen tab
        // renders its own physical edge geometry instead of an ID label.
        if (tab === "Custom") {
            assert.ok(breakOnlyPoints(html), "Custom print must include its break-only diagonal");
            assert.match(html, /dco-edge-line-svg "/, "Custom print must retain the adjacent side band");
            assert.doesNotMatch(html, /dco-edge-break-svg"/, "Custom print must not render Approved edge mode");
        } else {
            assert.match(html, /dco-edge-break-svg"/, "Approved print must render the full clipped-edge band");
            assert.equal(breakOnlyPoints(html), "", "Approved print must not render Custom break-only mode");
        }
        assert.match(html, /DCO-BREAK-ONLY/);
        assert.equal(await renderer.print(frm, planFor(alone)), false,
            `${tab} cannot print geometry from the other source`);
    }
    currentTab = "System";

    let release;
    fakeWindow.AlmdinaFactoryPrintIdentity = {
        get() { return new Promise(resolve => { release = resolve; }); },
    };
    currentRow = { name: "PLAN-alone", revision: 1,
        snapshot_json: JSON.stringify(planFor(alone)) };
    const before = prints.length;
    const revisionPrint = renderer.print(frm, planFor(alone));
    await new Promise(resolve => setTimeout(resolve, 0));
    currentRow = { ...currentRow, revision: 2 };
    release({});
    assert.equal(await revisionPrint, false);
    assert.equal(prints.length, before + 1, "revision change cannot issue final HTML");

    currentRow = { ...currentRow, revision: 3 };
    const generationPrint = renderer.print(frm, planFor(alone));
    await new Promise(resolve => setTimeout(resolve, 0));
    frm.doc.name = "OTHER";
    generation += 1;
    frm.doc.name = "DCO-BREAK-ONLY";
    generation += 1;
    release({});
    assert.equal(await generationPrint, false, "A→B→A must not reuse the old visit token");
    assert.equal(prints.length, before + 2, "route change cannot issue final HTML");

    const documentPrint = renderer.print(frm, planFor(alone));
    await new Promise(resolve => setTimeout(resolve, 0));
    frm.doc.board_description = "changed while waiting";
    release({});
    assert.equal(await documentPrint, false, "a changed board invalidates the frozen print document");
    assert.equal(prints.length, before + 3);

    console.log("Cutting plan break-only edge regression passed");
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
