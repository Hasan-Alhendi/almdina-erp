"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const rootDir = path.resolve(__dirname, "../..");
const smartSource = fs.readFileSync(
    path.join(rootDir, "public/js/door_cutting_order/responsive/door_cutting_order_mobile_smart_table.js"),
    "utf8"
);
const cardsSource = fs.readFileSync(
    path.join(rootDir, "public/js/door_cutting_order/responsive/door_cutting_order_mobile_cards_ux.js"),
    "utf8"
);
const responsiveSource = fs.readFileSync(
    path.join(rootDir, "public/js/responsive_device.js"),
    "utf8"
);
const catalog = fs.readFileSync(path.join(rootDir, "translations/ar.csv"), "utf8");

for (const forbidden of ["frm.dirty", "set_value", "scrollIntoView", "ResizeObserver", "MutationObserver", "cut_width_cm", "cut_length_cm"]) {
    assert.equal(smartSource.includes(forbidden), false, forbidden);
}
for (const required of [
    "edge_width_top",
    "edge_width_bottom",
    "edge_long_left",
    "edge_long_right",
    "mobile-piece-smart-table",
    "dco-mobile-smart-host",
    "changePieceType",
    "togglePieceCheck",
    "prepareNewPiece",
    "AlmdinaBulkPieceRows",
]) {
    assert.equal(smartSource.includes(required), true, required);
}
for (const row of [
    "Show details for door piece {0},إظهار تفاصيل الدرفة {0}",
    "Hide details for door piece {0},إخفاء تفاصيل الدرفة {0}",
    "No door pieces,لا توجد درفات",
    "{0} edge sides,{0} جهات قشاط",
    "Edit width,تعديل العرض",
    "Edit length,تعديل الطول",
    "Edit quantity,تعديل العدد",
    "Add door piece,إضافة درفة",
    "Select door pieces,تحديد الدرفات",
    "Delete door piece,حذف الدرفة",
    "Add-ons and grooves,الإضافات والفرزات",
    "Edit piece notes,تعديل الملاحظات",
    "Choose edge type,اختيار نوع القشاط",
    "Top edge,أعلى",
    "Bottom edge,أسفل",
    "Right edge,يمين",
    "Left edge,يسار",
    "Default,افتراضي",
]) {
    assert.equal(catalog.includes(row), true, row);
}

function element(tag) {
    const children = [];
    const classes = new Set();
    const attributes = {};
    const node = {
        tagName: String(tag || "div").toUpperCase(),
        nodeType: 1,
        children,
        parentElement: null,
        style: {},
        hidden: false,
        inert: false,
        dataset: {},
        _listeners: {},
        classList: {
            add(...names) { names.filter(Boolean).forEach(name => classes.add(name)); },
            remove(...names) { names.forEach(name => classes.delete(name)); },
            contains(name) { return classes.has(name); },
            toggle(name, force) {
                const next = force === undefined ? !classes.has(name) : Boolean(force);
                if (next) classes.add(name);
                else classes.delete(name);
                return next;
            },
        },
        appendChild(child) {
            if (child.parentElement) child.remove();
            child.parentElement = node;
            children.push(child);
            return child;
        },
        insertBefore(child, reference) {
            if (child.parentElement) child.remove();
            child.parentElement = node;
            const index = reference ? children.indexOf(reference) : -1;
            if (index < 0) children.push(child);
            else children.splice(index, 0, child);
            return child;
        },
        removeChild(child) {
            child.remove();
            return child;
        },
        remove() {
            if (!node.parentElement) return;
            const list = node.parentElement.children;
            const index = list.indexOf(node);
            if (index >= 0) list.splice(index, 1);
            node.parentElement = null;
        },
        setAttribute(name, value) { attributes[name] = String(value); },
        getAttribute(name) {
            return Object.prototype.hasOwnProperty.call(attributes, name) ? attributes[name] : null;
        },
        removeAttribute(name) { delete attributes[name]; },
        addEventListener(type, fn) {
            node._listeners[type] = node._listeners[type] || [];
            node._listeners[type].push(fn);
        },
        contains(child) {
            let current = child;
            while (current) {
                if (current === node) return true;
                current = current.parentElement;
            }
            return false;
        },
        closest(selector) {
            let current = node;
            while (current && current.classList) {
                if (matches(current, selector)) return current;
                current = current.parentElement;
            }
            return null;
        },
        querySelector(selector) {
            const found = queryAll(node, selector);
            return found[0] || null;
        },
        querySelectorAll(selector) {
            return queryAll(node, selector);
        },
        click() {
            const event = { target: node, preventDefault() {}, stopPropagation() {} };
            let current = node;
            while (current) {
                (current._listeners.click || []).forEach(fn => fn(event));
                current = current.parentElement;
            }
        },
        focus(options) {
            node._focusOptions = options || null;
            context.document.activeElement = node;
        },
        select() { node._selected = true; },
        replaceWith(next) {
            const parent = node.parentElement;
            if (!parent) return;
            const index = parent.children.indexOf(node);
            node.remove();
            if (index < 0 || index >= parent.children.length) parent.appendChild(next);
            else parent.insertBefore(next, parent.children[index]);
        },
        dispatchEvent(event) {
            (node._listeners[event.type] || []).forEach(fn => fn(event));
        },
        getBoundingClientRect() {
            return { width: context.viewportWidth, height: 40, top: 0, left: 0, right: 40, bottom: 40 };
        },
    };
    node.value = "";
    node.disabled = false;
    node.selectionStart = 0;
    node.selectionEnd = 0;
    Object.defineProperty(node, "parentNode", { get() { return node.parentElement; } });
    Object.defineProperty(node, "nextElementSibling", {
        get() {
            if (!node.parentElement) return null;
            const list = node.parentElement.children;
            const index = list.indexOf(node);
            return index >= 0 ? list[index + 1] || null : null;
        },
    });
    Object.defineProperty(node, "nextSibling", { get() { return node.nextElementSibling; } });
    Object.defineProperty(node, "className", {
        get() { return [...classes].join(" "); },
        set(value) {
            classes.clear();
            String(value || "").split(/\s+/).filter(Boolean).forEach(name => classes.add(name));
        },
    });
    Object.defineProperty(node, "id", {
        get() { return node.getAttribute("id") || ""; },
        set(value) { node.setAttribute("id", value); },
    });
    Object.defineProperty(node, "textContent", {
        get() {
            if (children.length) return children.map(child => child.textContent).join("");
            return node._text || "";
        },
        set(value) {
            node._text = String(value);
            children.length = 0;
        },
    });
    Object.defineProperty(node, "innerHTML", {
        get() { return node._html || ""; },
        set(value) {
            node._html = String(value);
            children.length = 0;
            if (node._html.includes("<svg")) {
                const svg = element("svg");
                const classMatch = node._html.match(/class="([^"]+)"/);
                if (classMatch) svg.className = classMatch[1];
                node.appendChild(svg);
            }
        },
    });
    return node;
}

function matches(node, selector) {
    if (selector.startsWith(".")) return node.classList.contains(selector.slice(1));
    const tagged = selector.match(/^([a-zA-Z0-9]+)\.([A-Za-z0-9_-]+)$/);
    if (tagged) return node.tagName === tagged[1].toUpperCase() && node.classList.contains(tagged[2]);
    return node.tagName === String(selector || "").toUpperCase();
}

function queryAll(node, selector) {
    const parts = String(selector || "").trim().split(/\s+/).filter(Boolean);
    let current = [node];
    parts.forEach(part => {
        const next = [];
        current.forEach(start => {
            walk(start, part, next);
        });
        current = next;
    });
    return current;
}

function walk(node, selector, found) {
    for (const child of node.children || []) {
        if (matches(child, selector)) found.push(child);
        walk(child, selector, found);
    }
}

let orderCanEdit = false;
let coarse = false;
const documentElement = element("html");
documentElement.clientWidth = 390;
const context = {
    console,
    document: {
        documentElement,
        createElement: element,
    },
    viewportWidth: 390,
    frappe: {
        almdina: {
            orderCanEdit() { return orderCanEdit; },
        },
        ui: { form: { on() {} } },
    },
    requestAnimationFrame(callback) { callback(); },
    ResizeObserver: class {
        observe() {}
        disconnect() {}
    },
    window: {
        innerWidth: 390,
        screen: { width: 390, height: 844 },
        addEventListener() {},
        removeEventListener() {},
        matchMedia(query) {
            const enabled = coarse && (query === "(pointer: coarse)" || query === "(hover: none)");
            return { matches: enabled };
        },
    },
    AlmdinaMeasurementLifecycle: { registerFeature() { return true; } },
    __(text, values) {
        if (!Array.isArray(values)) return String(text);
        return values.reduce(
            (label, value, index) => label.replaceAll(`{${index}}`, String(value)),
            String(text)
        );
    },
};
context.window.AlmdinaMeasurementLifecycle = context.AlmdinaMeasurementLifecycle;
context.window.window = context.window;
context.window.document = context.document;
vm.createContext(context);
vm.runInContext(responsiveSource, context);
vm.runInContext(smartSource, context);
vm.runInContext(cardsSource, context);

const api = context.window.AlmdinaMobileSmartTable;
assert.equal(api.measureText("120.50"), "120.50");
assert.equal(api.measureText(10.125), "10.125");
assert.equal(api.measureText(1234567.89), "1234567.89");
assert.equal(api.measureText(null), "");
assert.equal(api.pieceTypeLabel("Glass"), "Glass Door");
assert.equal(api.pieceTypeLabel("L-Shaped Corner"), "L-shaped corner");
assert.equal(JSON.stringify(api.dimensionEdgeCounts({ edge_width_top: 1 })), JSON.stringify({ width: 1, length: 0 }));
assert.equal(JSON.stringify(api.dimensionEdgeCounts({
    edge_width_top: 1,
    edge_width_bottom: 1,
    edge_long_left: 1,
    edge_long_right: 1,
})), JSON.stringify({ width: 2, length: 2 }));
assert.equal(JSON.stringify(api.dimensionEdgeCounts({ edge_long_left: 1, edge_long_right: 0 })), JSON.stringify({ width: 0, length: 1 }));
assert.equal(JSON.stringify(api.dimensionEdgeMarks({
    edge_width_top: 1,
    edge_width_bottom: 1,
    edge_width_bottom_type_override: "ABS Wood",
}, "width")), JSON.stringify(["default", "custom"]));
assert.equal(JSON.stringify(api.dimensionEdgeMarks({
    edge_width_top: 0,
    edge_width_top_type_override: "ABS Wood",
    edge_width_bottom: 1,
    edge_width_bottom_type_override: "PVC White",
}, "width")), JSON.stringify(["custom"]));
assert.equal(JSON.stringify(api.dimensionEdgeMarks({
    edge_long_right: 1,
    edge_long_right_type_override: "PVC White",
    edge_long_left: 1,
    edge_long_left_type_override: "PVC White",
}, "length")), JSON.stringify(["custom", "custom"]));

const oneSide = api.sideModels(
    { doc: { default_edge_type: "PVC White" } },
    { edge_long_left: 1, edge_long_left_type_override: "ABS Wood", edge_long_right: 0 }
);
assert.equal(oneSide.find(side => side.side === "long_left").custom, true);
assert.equal(oneSide.find(side => side.side === "long_left").edgeType, "ABS Wood");
assert.equal(oneSide.find(side => side.side === "long_right").selected, false);
assert.equal(oneSide.find(side => side.side === "width_top").selected, false);
const explicitDefault = api.sideModels(
    { doc: { default_edge_type: "PVC White" } },
    { edge_width_top: 1, edge_width_top_type_override: "PVC White" }
);
assert.equal(explicitDefault.find(side => side.side === "width_top").custom, true);
assert.equal(explicitDefault.find(side => side.side === "width_top").edgeType, "PVC White");

function setViewport(width, screenWidth, screenHeight) {
    context.viewportWidth = width;
    context.document.documentElement.clientWidth = width;
    context.window.innerWidth = width;
    context.window.screen.width = screenWidth;
    context.window.screen.height = screenHeight;
}

function mount() {
    const input = element("input");
    input.className = "dco-fast-input";
    const fastTable = element("table");
    fastTable.className = "dco-fast-table";
    fastTable.appendChild(input);
    const scroll = element("div");
    scroll.className = "dco-fast-entry-scroll";
    scroll.appendChild(fastTable);
    const shell = element("div");
    shell.className = "dco-fast-entry-shell";
    shell.appendChild(scroll);
    const root = element("div");
    root.appendChild(shell);
    const frm = {
        doc: { default_edge_type: "PVC White", pieces: [] },
        fields_dict: { pieces_fast_entry: { $wrapper: { get: () => root } } },
        dirty() { frm._dirtyCalls += 1; },
        _dirtyCalls: 0,
    };
    return { frm, root, shell, scroll, input };
}

function refresh(frm) {
    context.window.AlmdinaMobilePieceCardsUX.refresh(frm);
}

function summaries(root) {
    return root.querySelectorAll(".dco-mobile-smart-summary");
}

function lineTones(cell) {
    return cell.querySelectorAll(".dco-mobile-smart-line").map(line => (
        line.classList.contains("is-custom-edge") ? "custom" : "default"
    ));
}

function piece(name, overrides = {}) {
    return {
        name,
        idx: overrides.idx,
        piece_type: "Regular",
        width_cm: 80,
        length_cm: 200,
        qty: 1,
        ...overrides,
        name,
    };
}

setViewport(390, 390, 844);
const view = mount();
const longNote = `ملاحظة طويلة ${"خامة".repeat(40)}`;
view.frm.doc.pieces = [
    piece("regular-1", { idx: 1, width_cm: "120.50", length_cm: 10.125, qty: 2, allow_rotation: 1 }),
    piece("plain", { idx: 2, width_cm: null, length_cm: "", qty: undefined, notes: longNote }),
    piece("one-edge", { idx: 3, edge_width_top: 1, width_cm: 88.5, cut_width_cm: 1, length_cm: 40 }),
    piece("custom-edge", {
        idx: 4,
        edge_long_left: 1,
        edge_long_left_type_override: "ABS Wood",
        length_cm: 1234567.89,
    }),
    piece("all-edges", {
        idx: 5,
        edge_width_top: 1,
        edge_width_bottom: 1,
        edge_long_left: 1,
        edge_long_right: 1,
        extra_liner: 1,
        extra_back_groove: 1,
    }),
    piece("special", { idx: 6, piece_type: "Special", special_shape_drawing_json: "{\"kind\":\"doc\"}" }),
    piece("clipped", { idx: 7, piece_type: "Clipped Corner" }),
    piece("l-shape", { idx: 8, piece_type: "L-Shaped Corner" }),
    piece("glass", { idx: 9, piece_type: "Glass", width_cm: 70, length_cm: 180 }),
];
const snapshot = JSON.stringify(view.frm.doc.pieces);
context.window.AlmdinaShapePrint = {
    hasVisual(row) { return row.name === "special"; },
    svg() { return '<svg class="dco-test-svg"></svg>'; },
};
context.window.AlmdinaClippedCornerGeometry = {
    isCornerCut(row) { return row.piece_type === "Clipped Corner" || row.piece_type === "L-Shaped Corner"; },
    summary(row) { return row.piece_type === "L-Shaped Corner" ? "L remaining 12×20" : "clip remaining 8×16"; },
};
context.window.AlmdinaGlassShape = {
    shapeButtonState(row) {
        return row.piece_type === "Glass" ? { title: "Glass Door — 640 × 1740 mm" } : null;
    },
};
documentElement.scrollTop = 140;
refresh(view.frm);
assert.equal(view.root.classList.contains("dco-mobile-piece-smart-table"), true);
assert.equal(view.root.classList.contains("dco-mobile-piece-read-table"), false);
assert.equal(view.scroll.classList.contains("dco-mobile-smart-source-suppressed"), true);
assert.equal(view.scroll.getAttribute("aria-hidden"), "true");
assert.equal(view.scroll.contains(view.input), true);
assert.equal(summaries(view.root).length, 9);
const host = view.root.querySelector(".dco-mobile-smart-host");
assert.equal(host._listeners.click.length, 1);
const first = summaries(view.root)[0];
assert.equal(first.textContent.includes("120.50"), true);
assert.equal(first.textContent.includes("10.125"), true);
assert.equal(first.querySelectorAll(".dco-mobile-smart-line").length, 0);
assert.equal(first.textContent.includes(longNote), false);
assert.equal(first.querySelector(".dco-mobile-smart-rotation"), null);
assert.equal(first.textContent.includes("↻"), false);
first.click();
const firstDetail = first.nextElementSibling;
const rotate = firstDetail.querySelector(".dco-mobile-smart-rotation");
assert.equal(rotate !== null, true);
assert.equal(rotate.tagName, "P");
assert.equal(rotate.textContent.includes("↻"), true);
assert.equal(rotate.textContent.includes("Can be rotated"), true);
rotate.click();
assert.equal(view.frm.doc.pieces[0].allow_rotation, 1);
assert.equal(view.frm._dirtyCalls, 0);
assert.equal(documentElement.scrollTop, 140);
assert.equal(firstDetail.textContent.includes("Allow rotation"), false);
assert.equal(firstDetail.textContent.includes("Edit edge sides"), false);
assert.equal(firstDetail.textContent.includes("No banding"), false);
assert.equal(firstDetail.textContent.includes("Default edge banding"), false);
assert.equal(firstDetail.textContent.includes("Use default"), false);

const plain = summaries(view.root)[1];
assert.equal(plain.textContent.includes("—"), true);
assert.equal(plain.textContent.includes(longNote), false);
assert.equal(plain.querySelector(".dco-mobile-smart-rotation"), null);
assert.equal(plain.textContent.includes("↻"), false);
plain.click();
const plainDetail = plain.nextElementSibling;
assert.equal(plain.classList.contains("is-open"), true);
assert.equal(plainDetail.hidden, false);
assert.equal(plainDetail.textContent.includes(longNote), true);
assert.equal(plainDetail.textContent.includes("Custom edge banding"), false);
assert.equal(plainDetail.textContent.includes("Edge sides"), false);
assert.equal(plainDetail.textContent.includes("No banding"), false);
assert.equal(plainDetail.textContent.includes("Default edge banding"), false);
assert.equal(plainDetail.textContent.includes("Use default"), false);
assert.equal(plainDetail.textContent.includes("Edit edge sides"), false);
assert.equal(plainDetail.textContent.includes("Can be rotated"), false);
assert.equal(plainDetail.querySelector(".dco-mobile-smart-addons"), null);
assert.equal(documentElement.scrollTop, 140);
assert.equal(first === summaries(view.root)[0], true);

const oneEdge = summaries(view.root)[2];
const widthCell = oneEdge.querySelectorAll(".dco-mobile-smart-measure")
    .find(cell => cell.dataset.dimension === "width");
const lengthCell = oneEdge.querySelectorAll(".dco-mobile-smart-measure")
    .find(cell => cell.dataset.dimension === "length");
assert.equal(widthCell.querySelectorAll(".dco-mobile-smart-line").length, 1);
assert.equal(lengthCell.querySelectorAll(".dco-mobile-smart-line").length, 0);
assert.equal(JSON.stringify(lineTones(widthCell)), JSON.stringify(["default"]));
assert.equal(widthCell.textContent.includes("88.5"), true);
assert.equal(widthCell.textContent.includes("1 edge sides") || widthCell.textContent.startsWith("88.5"), true);
assert.equal(oneEdge.textContent.includes("cut"), false);

oneEdge.click();
assert.equal(plainDetail.hidden, true);
assert.equal(plain.classList.contains("is-open"), false);
assert.equal(oneEdge.nextElementSibling.hidden, false);
const oneText = oneEdge.nextElementSibling.textContent;
assert.equal(oneText.includes("Custom edge banding"), false);
assert.equal(oneText.includes("Edge sides"), false);
assert.equal(oneText.includes("No banding"), false);
assert.equal(oneText.includes("Default edge banding"), false);
assert.equal(oneText.includes("Use default"), false);
assert.equal(oneText.includes("Edit edge sides"), false);
oneEdge.click();
assert.equal(oneEdge.nextElementSibling.hidden, true);

const custom = summaries(view.root)[3];
assert.equal(custom.textContent.includes("1234567.89"), true);
custom.click();
const customText = custom.nextElementSibling.textContent;
assert.equal(customText.includes("Custom edge banding"), true);
assert.equal(customText.includes("Left length side"), true);
assert.equal(customText.includes("ABS Wood"), true);
assert.equal(customText.includes("Right length side"), false);
assert.equal(customText.includes("No banding"), false);
assert.equal(customText.includes("Edge sides"), false);
assert.equal(customText.includes("Edit edge sides"), false);
assert.equal((customText.match(/ABS Wood/g) || []).length, 1);
assert.equal(custom.nextElementSibling.querySelectorAll(".dco-mobile-smart-custom-edges").length, 1);
assert.equal(custom.nextElementSibling.querySelector(".dco-mobile-smart-addons"), null);
const customLength = custom.querySelectorAll(".dco-mobile-smart-measure")
    .find(cell => cell.dataset.dimension === "length");
const customWidth = custom.querySelectorAll(".dco-mobile-smart-measure")
    .find(cell => cell.dataset.dimension === "width");
assert.equal(JSON.stringify(lineTones(customLength)), JSON.stringify(["custom"]));
assert.equal(JSON.stringify(lineTones(customWidth)), JSON.stringify([]));

const allEdges = summaries(view.root)[4];
const allWidth = allEdges.querySelectorAll(".dco-mobile-smart-measure")
    .find(cell => cell.dataset.dimension === "width");
const allLength = allEdges.querySelectorAll(".dco-mobile-smart-measure")
    .find(cell => cell.dataset.dimension === "length");
assert.equal(allWidth.querySelectorAll(".dco-mobile-smart-line").length, 2);
assert.equal(allLength.querySelectorAll(".dco-mobile-smart-line").length, 2);
assert.equal(JSON.stringify(lineTones(allWidth)), JSON.stringify(["default", "default"]));
assert.equal(JSON.stringify(lineTones(allLength)), JSON.stringify(["default", "default"]));
allEdges.click();
const allText = allEdges.nextElementSibling.textContent;
assert.equal(allText.includes("Default edge banding"), false);
assert.equal(allText.includes("Custom edge banding"), false);
assert.equal(allText.includes("Edge sides"), false);
assert.equal(allText.includes("No banding"), false);
assert.equal(allText.includes("Use default"), false);
assert.equal(allText.includes("Edit edge sides"), false);
assert.equal(allText.includes("Liner"), true);
assert.equal(allText.includes("Back groove"), true);

summaries(view.root)[5].click();
assert.equal(summaries(view.root)[5].nextElementSibling.querySelector(".dco-test-svg") !== null, true);
summaries(view.root)[6].click();
assert.equal(summaries(view.root)[6].nextElementSibling.textContent.includes("clip remaining 8×16"), true);
summaries(view.root)[7].click();
assert.equal(summaries(view.root)[7].nextElementSibling.textContent.includes("L remaining 12×20"), true);
summaries(view.root)[8].click();
const glassText = summaries(view.root)[8].nextElementSibling.textContent;
assert.equal(glassText.includes("Glass Door — 640 × 1740 mm"), true);
assert.equal(summaries(view.root)[8].textContent.includes("70"), true);
assert.equal(summaries(view.root)[8].textContent.includes("180"), true);

refresh(view.frm);
assert.equal(host._listeners.click.length, 1);
assert.equal(summaries(view.root)[0] === first, true);
assert.equal(view.frm._dirtyCalls, 0);
assert.equal(JSON.stringify(view.frm.doc.pieces), snapshot);
assert.equal(documentElement.scrollTop, 140);

const toneRow = view.frm.doc.pieces[2];
const toneWidth = toneRow.width_cm;
toneRow.edge_width_top_type_override = "PVC White";
refresh(view.frm);
const toned = summaries(view.root)[2];
const tonedWidth = toned.querySelectorAll(".dco-mobile-smart-measure")
    .find(cell => cell.dataset.dimension === "width");
assert.equal(JSON.stringify(lineTones(tonedWidth)), JSON.stringify(["custom"]));
assert.equal(tonedWidth.textContent.includes(String(toneWidth)), true);
assert.equal(view.frm._dirtyCalls, 0);
toneRow.edge_width_top_type_override = "";
refresh(view.frm);
assert.equal(JSON.stringify(lineTones(summaries(view.root)[2].querySelectorAll(".dco-mobile-smart-measure")
    .find(cell => cell.dataset.dimension === "width"))), JSON.stringify(["default"]));
toneRow.edge_width_top = 0;
toneRow.edge_width_top_type_override = "PVC White";
refresh(view.frm);
assert.equal(JSON.stringify(lineTones(summaries(view.root)[2].querySelectorAll(".dco-mobile-smart-measure")
    .find(cell => cell.dataset.dimension === "width"))), JSON.stringify([]));
toneRow.edge_width_top = 1;
toneRow.edge_width_top_type_override = "ABS Wood";
toneRow.edge_width_bottom = 1;
refresh(view.frm);
assert.equal(JSON.stringify(lineTones(summaries(view.root)[2].querySelectorAll(".dco-mobile-smart-measure")
    .find(cell => cell.dataset.dimension === "width"))), JSON.stringify(["custom", "default"]));
assert.equal(view.frm.doc.pieces[2].width_cm, toneWidth);
assert.equal(view.frm._dirtyCalls, 0);

view.frm.doc.pieces[3].edge_width_top = 1;
view.frm.doc.pieces[3].edge_width_top_type_override = "PVC White";
refresh(view.frm);
const twoSides = summaries(view.root)[3];
twoSides.click();
const twoText = twoSides.nextElementSibling.textContent;
assert.equal(twoText.includes("Custom edge banding"), true);
assert.equal(twoText.includes("Top width side"), true);
assert.equal(twoText.includes("PVC White"), true);
assert.equal(twoText.includes("Left length side"), true);
assert.equal(twoText.includes("ABS Wood"), true);
assert.equal(twoText.includes("Bottom width side"), false);
assert.equal(twoText.includes("Right length side"), false);
assert.equal(twoSides.nextElementSibling.querySelectorAll(".dco-mobile-smart-group-title").filter(node => node.textContent === "Custom edge banding").length, 1);
assert.equal(view.frm._dirtyCalls, 0);
assert.equal(documentElement.scrollTop, 140);

view.frm.doc.pieces[3] = piece("named-default", {
    idx: 4,
    edge_long_left: 1,
    edge_long_left_type_override: "ABS Wood",
    length_cm: 50,
});
context.window.AlmdinaMultiEdgeBanding = {
    canChooseEdgeProfile() { return false; },
    details(frm, row) {
        if (!row || row.name !== "named-default") return [];
        return [{
            side: "long_left",
            side_label: "Left length side",
            custom: true,
            edge_type: frm.doc.default_edge_type,
        }];
    },
};
refresh(view.frm);
const namedDefault = summaries(view.root)[3];
namedDefault.click();
const namedText = namedDefault.nextElementSibling.textContent;
assert.equal(namedText.includes("Custom edge banding"), true);
assert.equal(namedText.includes("Left length side"), true);
assert.equal(namedText.includes("PVC White"), true);
assert.equal(namedText.includes("Top width side"), false);
assert.equal(namedDefault.nextElementSibling.querySelector(".dco-mobile-smart-action") === null, true);

view.frm.doc.pieces[3] = piece("profile-only", {
    idx: 4,
    edge_long_left: 1,
    edge_long_left_type_override: "ABS Wood",
    edge_width_top: 1,
    length_cm: 50,
});
const profileDialogs = [];
context.window.AlmdinaMultiEdgeBanding = {
    canChooseEdgeProfile() { return true; },
    openSideDialog(frm, tr, side) { profileDialogs.push(side); },
};
refresh(view.frm);
const profileRow = summaries(view.root)[3];
profileRow.click();
const profileDetail = profileRow.nextElementSibling;
const profileText = profileDetail.textContent;
assert.equal(profileText.includes("Custom edge banding"), true);
assert.equal(profileText.includes("Left length side"), true);
assert.equal(profileText.includes("ABS Wood"), true);
assert.equal(profileText.includes("Top width side"), false);
assert.equal(profileText.includes("Edge sides"), false);
assert.equal(profileText.includes("Edit edge sides"), false);
assert.equal(profileText.includes("No banding"), false);
assert.equal(profileText.includes("Default edge banding"), false);
assert.equal(profileText.includes("Use default"), false);
assert.equal(profileDetail.querySelector(".dco-mobile-smart-action") === null, true);
assert.equal(profileDialogs.length, 0);
assert.equal(view.frm.doc.pieces[3].edge_long_left_type_override, "ABS Wood");
assert.equal(view.frm.doc.pieces[3].edge_width_top, 1);
assert.equal(view.frm._dirtyCalls, 0);
delete context.window.AlmdinaMultiEdgeBanding;

for (const count of [13, 50]) {
    view.frm.doc.pieces = Array.from({ length: count }, (_, index) => piece(`count-${count}-${index + 1}`, {
        idx: index + 1,
        width_cm: "15.50",
        length_cm: 240.125,
    }));
    refresh(view.frm);
    assert.equal(summaries(view.root).length, count, `${count} pieces`);
    const stable = summaries(view.root)[0];
    refresh(view.frm);
    assert.equal(summaries(view.root)[0] === stable, true, `${count} pieces keep identity`);
}

view.frm.doc.pieces = Array.from({ length: 100 }, (_, index) => piece(`row-${index + 1}`, {
    idx: index + 1,
    width_cm: index % 2 ? "15.50" : 15.5,
    length_cm: 240.125,
    edge_width_bottom: index % 3 === 0 ? 1 : 0,
}));
refresh(view.frm);
assert.equal(summaries(view.root).length, 100);
const rowFifty = summaries(view.root)[49];
rowFifty.click();
assert.equal(rowFifty.nextElementSibling.hidden, false);
assert.equal(summaries(view.root)[0].nextElementSibling.hidden, true);
const before = summaries(view.root)[0];
refresh(view.frm);
assert.equal(summaries(view.root)[0] === before, true);
assert.equal(summaries(view.root).length, 100);
assert.equal(view.frm._dirtyCalls, 0);

view.frm.doc.pieces = [];
refresh(view.frm);
assert.equal(view.root.textContent.includes("No door pieces"), true);

orderCanEdit = true;
view.frm.doc.pieces = [piece("editable", { width_cm: 50, length_cm: 90 })];
refresh(view.frm);
assert.equal(view.root.classList.contains("dco-mobile-piece-smart-table"), true);
assert.equal(view.root.classList.contains("dco-mobile-piece-read-table"), false);
assert.equal(view.scroll.classList.contains("dco-mobile-smart-source-suppressed"), true);
assert.equal(view.scroll.inert, true);
assert.equal(view.scroll.contains(view.input), true);
assert.equal(view.root.querySelector(".dco-mobile-smart-edit"), null);
assert.equal(view.frm._dirtyCalls, 0);

orderCanEdit = false;
for (const width of [320, 360, 375, 390, 430, 600]) {
    setViewport(width, width, 800);
    refresh(view.frm);
    assert.equal(view.root.classList.contains("dco-mobile-piece-smart-table"), true, `phone ${width}`);
    assert.equal(view.root.classList.contains("dco-mobile-piece-read-table"), false, `phone ${width}`);
}
setViewport(760, 390, 844);
refresh(view.frm);
assert.equal(view.root.classList.contains("dco-mobile-piece-smart-table"), true, "landscape phone reading");

orderCanEdit = true;
refresh(view.frm);
assert.equal(view.root.classList.contains("dco-mobile-piece-smart-table"), true, "landscape phone edit");
assert.equal(view.root.classList.contains("dco-mobile-piece-read-table"), false, "landscape phone edit");
assert.equal(view.scroll.classList.contains("dco-mobile-smart-source-suppressed"), true);

orderCanEdit = false;
coarse = true;
setViewport(700, 800, 1280);
refresh(view.frm);
assert.equal(view.root.classList.contains("dco-mobile-piece-smart-table"), false, "tablet reading");
assert.equal(view.root.classList.contains("dco-mobile-piece-read-table"), true, "tablet keeps scroll table");

coarse = false;
setViewport(1280, 1440, 900);
refresh(view.frm);
assert.equal(view.root.classList.contains("dco-mobile-piece-smart-table"), false, "desktop");
assert.equal(view.root.classList.contains("dco-mobile-piece-read-table"), false, "desktop");

orderCanEdit = true;
setViewport(390, 390, 844);
view.frm.doc.pieces = [
    piece("editable", {
        idx: 1,
        width_cm: "120.50",
        length_cm: 90,
        qty: 2,
        extra_liner: 1,
        extra_back_groove: 1,
        allow_rotation: 1,
        edge_break: 1,
        notes: "keep this note",
        special_shape_drawing_json: "{\"kind\":\"doc\"}",
    }),
    piece("second", { idx: 2, width_cm: 40, length_cm: 70, qty: 1 }),
];
const editCalls = [];
context.window.scrollX = 3;
context.window.scrollY = 80;
context.window.scrollTo = function scrollTo(x, y) {
    context.window.scrollX = x;
    context.window.scrollY = y;
};
context.window.AlmdinaDoorCuttingFastEntry = {
    isEditable() { return orderCanEdit; },
    beginMeasurementEdit(frm, rowName, field) {
        editCalls.push(["begin", rowName, field]);
        const row = frm.doc.pieces.find(item => item.name === rowName);
        return { ok: true, value: String(row[field] ?? ""), fieldname: field, rowName };
    },
    guardMeasurementEdit() { return { ok: true, blocked: false, message: "" }; },
    planDimensionInsert(current, insert, start, end) {
        const next = `${String(current ?? "").slice(0, start)}${insert}${String(current ?? "").slice(end)}`;
        return /^-?\d*\.?\d*$/.test(next) ? { replace: false, next } : null;
    },
    previewMeasurementEdit(frm, rowName, field, raw) {
        editCalls.push(["preview", rowName, field, raw]);
        const row = frm.doc.pieces.find(item => item.name === rowName);
        const number = Number(String(raw).replace(",", "."));
        if (field === "qty") {
            const qty = Math.max(1, Math.trunc(Number.isFinite(number) ? number : 1) || 1);
            if (Number(row.qty) !== qty) frm.dirty();
            row.qty = qty;
            return { ok: true, value: String(raw), modelValue: qty, message: "" };
        }
        if (!Number.isFinite(number) || number <= 0) {
            return { ok: true, value: String(raw), modelValue: 0, message: "Invalid dimension" };
        }
        if (field === "width_cm" && number > 300) {
            row[field] = number;
            frm.dirty();
            return { ok: true, value: String(raw), modelValue: number, message: "Exceeds width" };
        }
        if (Number(row[field]) !== number) frm.dirty();
        row[field] = number;
        return { ok: true, value: String(raw), modelValue: number, message: "" };
    },
    commitMeasurementEdit(frm, rowName, field) {
        editCalls.push(["commit", rowName, field]);
        const row = frm.doc.pieces.find(item => item.name === rowName);
        return {
            ok: true,
            value: String(row[field] ?? ""),
            modelValue: row[field],
            message: field === "width_cm" && Number(row[field]) > 300 ? "Exceeds width" : "",
        };
    },
    cancelMeasurementEdit(frm, rowName, field, original) {
        editCalls.push(["cancel", rowName, field, original]);
        const row = frm.doc.pieces.find(item => item.name === rowName);
        row[field] = field === "qty" ? Number(original) : original;
        return { ok: true, value: String(original), message: "" };
    },
    showMeasurementIssues() { return { ok: true, messages: {} }; },
};
const dirtyAtEdit = view.frm._dirtyCalls;
refresh(view.frm);
const edited = summaries(view.root)[0];
assert.equal(edited.querySelector(".dco-mobile-smart-edit") !== null, true);
assert.equal(edited.textContent.includes("120.50"), true);
const widthButton = edited.querySelectorAll(".dco-mobile-smart-edit").find(button => button.dataset.field === "width_cm");
widthButton.click();
assert.equal(view.frm.doc.pieces[0].width_cm, "120.50");
assert.equal(view.frm._dirtyCalls, dirtyAtEdit);
assert.equal(JSON.stringify(editCalls[0]), JSON.stringify(["begin", "editable", "width_cm"]));
const editor = view.root.querySelector(".dco-mobile-smart-editor");
assert.equal(editor.value, "120.50");
assert.equal(editor._focusOptions.preventScroll, true);
assert.equal(context.window.scrollY, 80);
assert.equal(view.scroll.classList.contains("dco-mobile-smart-source-suppressed"), true);
editor.value = "121.25";
editor.dispatchEvent({ type: "input", target: editor });
assert.equal(view.frm.doc.pieces[0].width_cm, 121.25);
assert.equal(view.frm.doc.pieces[0].extra_liner, 1);
editor.dispatchEvent({ type: "keydown", key: "Enter", preventDefault() {}, target: editor });
editor.dispatchEvent({ type: "blur", target: editor });
assert.equal(editCalls.filter(call => call[0] === "commit").length, 1);
const lengthEditor = view.root.querySelector(".dco-mobile-smart-editor");
assert.equal(lengthEditor.dataset.field, "length_cm");
lengthEditor.dispatchEvent({ type: "keydown", key: "Tab", preventDefault() {}, target: lengthEditor });
const qtyEditor = view.root.querySelector(".dco-mobile-smart-editor");
assert.equal(qtyEditor.dataset.field, "qty");
qtyEditor.value = "4";
qtyEditor.dispatchEvent({ type: "input", target: qtyEditor });
assert.equal(view.frm.doc.pieces[0].qty, 4);
qtyEditor.dispatchEvent({ type: "keydown", key: "Enter", preventDefault() {}, target: qtyEditor });
const nextWidth = view.root.querySelector(".dco-mobile-smart-editor");
assert.equal(nextWidth.dataset.pieceKey, "second");
assert.equal(nextWidth.dataset.field, "width_cm");
nextWidth.dispatchEvent({ type: "keydown", key: "Escape", preventDefault() {}, target: nextWidth });
assert.equal(editCalls.some(call => call[0] === "cancel"), true);
assert.equal(String(view.frm.doc.pieces[1].width_cm), "40");
assert.equal(view.root.querySelector(".dco-mobile-smart-editor"), null);
assert.equal(context.window.scrollY, 80);
const fast = context.window.AlmdinaDoorCuttingFastEntry;
fast.changePieceType = (frm, rowName, pieceType) => {
    editCalls.push(["type", rowName, pieceType]);
    const row = frm.doc.pieces.find(item => item.name === rowName);
    row.piece_type = pieceType;
    return { ok: true, pieceType, rowName };
};
fast.togglePieceCheck = (frm, rowName, fieldname) => {
    editCalls.push(["edge", rowName, fieldname]);
    const row = frm.doc.pieces.find(item => item.name === rowName);
    row[fieldname] = row[fieldname] ? 0 : 1;
    return { ok: true, rowName };
};
fast.prepareNewPiece = () => ({ ok: false, reason: "test" });
const selected = new Set();
context.window.AlmdinaBulkPieceRows = {
    selected: () => selected,
    setSelected(frm, name, on) {
        if (on) selected.add(name);
        else selected.delete(name);
        return selected;
    },
    selectAll(frm) {
        selected.clear();
        frm.doc.pieces.forEach(row => selected.add(row.name));
        return selected;
    },
    clear() { selected.clear(); return selected; },
    deleteSelected(frm, after) {
        editCalls.push(["bulk-delete"]);
        if (typeof after === "function") after();
        return true;
    },
};
const dirtyBeforeDetails = view.frm._dirtyCalls;
const scrollBeforeDetails = context.window.scrollY;
const current = summaries(view.root)[0];
current.click();
assert.equal(view.frm._dirtyCalls, dirtyBeforeDetails);
assert.equal(context.window.scrollY, scrollBeforeDetails);
const detail = current.nextElementSibling;
assert.equal(detail.querySelector(".dco-mobile-smart-type-select") !== null, true);
assert.equal(detail.textContent.includes("Add-ons and grooves"), true);
assert.equal(detail.textContent.includes("Delete door piece"), true);
assert.equal(detail.textContent.includes("Allow rotation"), false);
assert.equal(detail.textContent.includes("Liner"), true);
assert.equal(detail.textContent.includes("Back groove"), true);
assert.equal(detail.textContent.includes("keep this note"), true);
assert.equal(current.querySelector(".dco-mobile-smart-rotation"), null);
assert.equal(current.textContent.includes("↻"), false);
const editRotate = detail.querySelector(".dco-mobile-smart-rotation");
assert.equal(editRotate !== null, true);
assert.equal(editRotate.textContent.includes("Can be rotated"), true);
editRotate.click();
assert.equal(view.frm.doc.pieces[0].allow_rotation, 1);
assert.equal(editCalls.some(call => call[2] === "allow_rotation"), false);
const addons = detail.querySelector(".dco-mobile-smart-addons");
const deleteButton = [...detail.querySelectorAll(".dco-mobile-smart-action")]
    .find(button => button.dataset.smartAction === "delete");
assert.equal(addons !== null, true);
assert.equal(addons.classList.contains("is-danger"), false);
assert.equal(addons.querySelector(".dco-mobile-smart-addons-count").textContent, "2");
assert.equal(deleteButton !== null && deleteButton !== addons, true);
const addonCalls = [];
fast.openPieceAddonsFor = (frm, rowName) => {
    addonCalls.push(rowName);
};
addons.click();
assert.equal(JSON.stringify(addonCalls), JSON.stringify(["editable"]));
const edgeEdit = [...detail.querySelectorAll(".dco-mobile-smart-action")]
    .find(button => button.dataset.smartAction === "edge-editor");
assert.equal(edgeEdit !== undefined, true);
assert.equal(edgeEdit.textContent.includes("Edit edge sides"), true);
edgeEdit.click();
const edgeToggle = [...detail.querySelectorAll(".dco-mobile-smart-action")].find(button => button.dataset.smartAction === "edge");
edgeToggle.click();
assert.equal(editCalls.some(call => call[0] === "edge"), true);
const typeSelect = detail.querySelector(".dco-mobile-smart-type-select");
typeSelect.value = "Special";
view.root.querySelector(".dco-mobile-smart-host").dispatchEvent({ type: "change", target: typeSelect });
assert.equal(view.frm.doc.pieces[0].piece_type, "Special");
assert.equal(editCalls.some(call => call[0] === "type" && call[2] === "Special"), true);
const selectMode = [...view.root.querySelectorAll(".dco-mobile-smart-action")].find(button => button.dataset.smartAction === "select-mode");
selectMode.click();
assert.equal(view.root.querySelector(".dco-mobile-smart-select") !== null, true);
const selectAll = [...view.root.querySelectorAll(".dco-mobile-smart-action")].find(button => button.dataset.smartAction === "select-all");
selectAll.click();
assert.equal(selected.has("editable") && selected.has("second"), true);
assert.equal(context.window.scrollY, scrollBeforeDetails);

view.frm.doc.pieces[1].allow_rotation = 1;
view.frm.doc.pieces[1].edge_long_left = 1;
view.frm.doc.pieces[1].edge_long_left_type_override = "ABS Wood";
view.frm.doc.pieces[1].edge_width_top = 1;
const modeDialogs = [];
fast.pieceSourceRow = () => ({ name: "second" });
context.window.AlmdinaMultiEdgeBanding = {
    canChooseEdgeProfile() { return true; },
    openSideDialog(frm, tr, side) { modeDialogs.push(side); },
};
orderCanEdit = true;
refresh(view.frm);
const modeRow = summaries(view.root).find(row => row.dataset.pieceKey === "second");
modeRow.click();
const modeDetail = modeRow.nextElementSibling;
const modeButton = [...modeDetail.querySelectorAll(".dco-mobile-smart-action")]
    .find(button => button.dataset.smartAction === "edge-editor");
assert.equal(modeButton !== undefined, true);
assert.equal(modeDetail.querySelector(".dco-mobile-smart-rotation") !== null, true);
assert.equal([...modeDetail.querySelectorAll(".dco-mobile-smart-action")]
    .some(button => button.dataset.smartAction === "edge-type"), false);
const dirtyBeforeMode = view.frm._dirtyCalls;
modeButton.click();
const edgeEditorNode = modeDetail.querySelector(".dco-mobile-smart-edge-editor");
const edgeRows = [...edgeEditorNode.querySelectorAll(".dco-mobile-smart-edge-row")];
assert.equal(edgeRows.length, 4);
assert.equal(edgeRows.map(row => row.querySelector(".dco-mobile-smart-edge-glyph").textContent).join(""), "↑↓→←");
assert.equal(edgeRows.map(row => row.querySelector(".dco-mobile-smart-edge-short").textContent).join("|"), "Top edge|Bottom edge|Right edge|Left edge");
assert.equal(edgeRows[0].textContent.includes("Top width side"), false);
assert.equal(edgeRows[0].querySelector(".dco-mobile-smart-edge-mark").getAttribute("aria-label"), "Top width side");
assert.equal(edgeRows[0].classList.contains("is-default"), true);
assert.equal(edgeRows[0].querySelector(".dco-mobile-smart-edge-state").textContent, "Default");
assert.equal(edgeRows[0].textContent.includes("PVC White"), false);
assert.equal(edgeRows[1].classList.contains("is-none"), true);
assert.equal(edgeRows[1].querySelector(".dco-mobile-smart-edge-state").textContent, "No banding");
assert.equal(edgeRows[3].classList.contains("is-custom"), true);
assert.equal(edgeRows[3].querySelector(".dco-mobile-smart-edge-state").textContent, "ABS Wood");
assert.equal(edgeEditorNode.textContent.includes("Use default"), false);
assert.equal(edgeEditorNode.textContent.includes("Default edge banding"), false);
const modeChoose = edgeRows[0].querySelector(".dco-mobile-smart-edge-choose");
assert.equal(modeChoose !== null, true);
assert.equal(modeChoose.dataset.smartAction, "edge-type");
assert.equal(modeChoose.dataset.side, "width_top");
assert.equal(modeChoose.getAttribute("aria-label"), "Choose edge type");
assert.equal(modeChoose.getAttribute("title"), "Choose edge type");
assert.equal(modeChoose.textContent.includes("Use default"), false);
assert.equal(edgeRows[1].querySelector(".dco-mobile-smart-edge-choose"), null);
modeChoose.click();
assert.equal(JSON.stringify(modeDialogs), JSON.stringify(["width_top"]));
assert.equal(view.frm.doc.pieces[1].edge_long_left_type_override, "ABS Wood");
assert.equal(view.frm.doc.pieces[1].edge_width_top, 1);
assert.equal(view.frm._dirtyCalls, dirtyBeforeMode);

fast.isEditable = () => false;
orderCanEdit = true;
refresh(view.frm);
const permittedRead = summaries(view.root).find(row => row.dataset.pieceKey === "second");
if (permittedRead.nextElementSibling.hidden) permittedRead.click();
assert.equal(permittedRead.nextElementSibling.textContent.includes("Edit edge sides"), false);
assert.equal(permittedRead.nextElementSibling.textContent.includes("ABS Wood"), true);
assert.equal(view.frm._dirtyCalls, dirtyBeforeMode);
fast.isEditable = () => orderCanEdit;

orderCanEdit = false;
refresh(view.frm);
const readAgain = summaries(view.root).find(row => row.dataset.pieceKey === "second");
readAgain.click();
const readDetail = readAgain.nextElementSibling;
assert.equal(readDetail.textContent.includes("Edit edge sides"), false);
assert.equal(readDetail.textContent.includes("Use default"), false);
assert.equal(readDetail.textContent.includes("Default edge banding"), false);
assert.equal(readDetail.textContent.includes("ABS Wood"), true);
assert.equal(readDetail.querySelector(".dco-mobile-smart-rotation") !== null, true);
assert.equal(readDetail.querySelector(".dco-mobile-smart-action") === null, true);
assert.equal(view.frm.doc.pieces[1].edge_width_top, 1);
assert.equal(view.frm._dirtyCalls, dirtyBeforeMode);

orderCanEdit = true;
refresh(view.frm);
const editAgain = summaries(view.root).find(row => row.dataset.pieceKey === "second");
editAgain.click();
assert.equal([...editAgain.nextElementSibling.querySelectorAll(".dco-mobile-smart-action")]
    .some(button => button.dataset.smartAction === "edge-editor"), true);
assert.equal([...editAgain.nextElementSibling.querySelectorAll(".dco-mobile-smart-action")]
    .some(button => button.dataset.smartAction === "edge-type"), false);
delete context.window.AlmdinaMultiEdgeBanding;
orderCanEdit = false;

setViewport(390, 390, 844);
const entry = element("div");
entry.className = "dco-measurement-entry-window";
entry.appendChild(view.root);
refresh(view.frm);
assert.equal(view.root.classList.contains("dco-mobile-piece-smart-table"), false, "entry window");
assert.equal(view.root.classList.contains("dco-mobile-piece-read-table"), false, "entry window");

const layoutCss = fs.readFileSync(
    path.join(rootDir, "public/css/door_cutting_order_responsive.css"),
    "utf8"
);
const layoutJs = fs.readFileSync(
    path.join(rootDir, "public/js/door_cutting_order/order_entry/door_cutting_order_order_tab_layout_ux.js"),
    "utf8"
);
const tabTokens = fs.readFileSync(
    path.join(rootDir, "public/css/door_cutting_order_form_tab_layout.css"),
    "utf8"
);
const smartInsetRule = layoutCss.slice(layoutCss.indexOf("dco-measurements-mobile-smart"));
assert.equal(smartInsetRule.includes("--dco-mobile-smart-outer-inset: 8px"), true);
assert.equal(smartInsetRule.includes("--dco-mobile-smart-card-inset: 8px"), true);
assert.equal(smartInsetRule.includes("width: 100vw"), false);
assert.equal(smartInsetRule.includes("transform: scale"), false);
assert.equal(layoutJs.includes("--dco-mobile-smart-card-inset: 8px"), true);
assert.equal(layoutJs.includes("padding-inline: var(--dco-tab-card-inset-inline, 44px) !important"), true);
assert.equal(tabTokens.includes("--dco-tab-card-inset-inline: 44px"), true);
assert.equal(tabTokens.includes("--dco-tab-card-inset-inline: 32px"), true);
assert.equal(tabTokens.includes("--dco-tab-content-gutter: 12px"), true);
assert.equal(layoutCss.includes("padding-inline: var(--dco-mobile-measurements-inset, 20px)"), true);
assert.equal(layoutCss.includes(".dco-mobile-smart-action.dco-mobile-smart-addons"), true);
assert.equal(layoutCss.includes(".dco-mobile-smart-action.dco-mobile-smart-edge-edit"), true);
assert.equal(layoutCss.includes(".dco-mobile-smart-edge-editor .dco-mobile-smart-edge-row"), true);
assert.equal(layoutCss.includes(".dco-mobile-smart-actions > .dco-mobile-smart-edge-editor"), true);
assert.equal(layoutCss.includes("flex: 1 0 100%"), true);
assert.equal(layoutCss.includes("overflow-x: hidden"), true);
assert.equal(layoutCss.includes(".dco-mobile-smart-edge-row.is-custom"), true);
const defaultEdgeRule = layoutCss.split(".dco-mobile-smart-line.is-default-edge {")[1].split("}")[0];
assert.match(defaultEdgeRule, /background:\s*#d00000/);
const darkDefaultEdgeRule = layoutCss.split('[data-theme="dark"] .dco-mobile-smart-line.is-default-edge {')[1].split("}")[0];
assert.match(darkDefaultEdgeRule, /background:\s*#d00000/);
assert.doesNotMatch(darkDefaultEdgeRule, /--alm-text-strong|--text-color/);
const customEdgeRule = layoutCss.split(".dco-mobile-smart-line.is-custom-edge {")[1].split("}")[0];
assert.match(customEdgeRule, /background:\s*var\(--alm-accent,\s*#2563eb\)/);
assert.equal(layoutCss.includes(".dco-mobile-smart-edge-row.is-none"), true);
assert.equal(layoutCss.includes(".dco-mobile-smart-rotation"), true);
assert.equal(layoutCss.includes("[dir=\"rtl\"] .dco-mobile-smart-addons-arrow"), true);
assert.equal(layoutCss.includes("[data-theme=\"dark\"] .dco-mobile-piece-smart-table .dco-mobile-smart-action.dco-mobile-smart-addons"), true);
assert.equal(layoutCss.includes(".dco-mobile-piece-smart-table {\n    box-sizing: border-box;") || layoutCss.includes("overflow-x: hidden !important"), true);

function pageGutter(viewport) {
    if (viewport <= 720) return 12;
    if (viewport <= 1200) return 16;
    return 20;
}

function smartTableWidth(viewport) {
    const gutter = pageGutter(viewport);
    const outerInset = 8;
    const cardInset = 8;
    const border = 1;
    const margin = outerInset - gutter;
    const pageContent = viewport - (gutter * 2);
    const cardBorderBox = pageContent - (margin * 2);
    return cardBorderBox - (cardInset * 2) - (border * 2);
}

const widthCases = [
    [320, 286],
    [360, 326],
    [374, 340],
    [375, 341],
    [390, 356],
    [430, 396],
    [600, 566],
    [760, 726],
];
for (const [viewport, expected] of widthCases) {
    const table = smartTableWidth(viewport);
    assert.equal(table, expected, `table at ${viewport}`);
    assert.equal(table + 16 + 2 <= viewport, true, `fits ${viewport}`);
    assert.equal(table > viewport - 88, true, `wider than the stacked inset at ${viewport}`);
}
assert.equal(smartTableWidth(374) >= 335 && smartTableWidth(374) <= 345, true);
const sharedCardInset = pageGutter(374) === 12 ? 32 : 36;
const stackedTable = 374 - (pageGutter(374) * 2) - (sharedCardInset * 2) - 2;
assert.equal(stackedTable, 284);
assert.equal(smartTableWidth(374) - stackedTable, 56);

console.log("Mobile smart piece table tests passed");
