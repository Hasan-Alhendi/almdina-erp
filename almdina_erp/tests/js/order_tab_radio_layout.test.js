"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(
    path.resolve(
        __dirname,
        "../../public/js/door_cutting_order/order_entry/door_cutting_order_order_tab_layout_ux.js"
    ),
    "utf8"
);

function createNode(tag, className) {
    const classes = new Set(String(className || "").split(/\s+/).filter(Boolean));
    const node = {
        nodeType: 1,
        tagName: String(tag || "div").toUpperCase(),
        children: [],
        parentElement: null,
        style: {},
        attributes: {},
        classList: {
            add(name) { classes.add(name); },
            remove(name) { classes.delete(name); },
            contains(name) { return classes.has(name); },
            toggle(name, force) {
                const next = force === undefined ? !classes.has(name) : Boolean(force);
                if (next) classes.add(name);
                else classes.delete(name);
                return next;
            },
        },
        setAttribute(key, value) { this.attributes[key] = String(value); },
        getAttribute(key) { return this.attributes[key]; },
        removeAttribute(key) { delete this.attributes[key]; },
        appendChild(child) {
            if (child.parentElement) child.parentElement.removeChild(child);
            child.parentElement = node;
            node.children.push(child);
            return child;
        },
        insertBefore(child, reference) {
            if (child.parentElement) child.parentElement.removeChild(child);
            child.parentElement = node;
            const index = node.children.indexOf(reference);
            node.children.splice(index < 0 ? node.children.length : index, 0, child);
            return child;
        },
        removeChild(child) {
            node.children = node.children.filter((item) => item !== child);
            child.parentElement = null;
            return child;
        },
        remove() {
            if (this.parentElement) this.parentElement.removeChild(this);
        },
        insertAdjacentElement(position, child) {
            if (position !== "afterend" || !this.parentElement) return child;
            const siblings = this.parentElement.children;
            const index = siblings.indexOf(this);
            if (child.parentElement) child.parentElement.removeChild(child);
            child.parentElement = this.parentElement;
            siblings.splice(index + 1, 0, child);
            return child;
        },
        closest(selector) {
            let current = node;
            while (current) {
                if (matches(current, selector)) return current;
                current = current.parentElement;
            }
            return null;
        },
        querySelector(selector) {
            return queryAll(node, selector)[0] || null;
        },
        querySelectorAll(selector) {
            return queryAll(node, selector);
        },
    };
    Object.defineProperty(node, "className", {
        get() { return [...classes].join(" "); },
        set(value) {
            classes.clear();
            String(value || "").split(/\s+/).filter(Boolean).forEach((name) => classes.add(name));
        },
    });
    Object.defineProperty(node, "previousElementSibling", {
        get() {
            if (!node.parentElement) return null;
            const siblings = node.parentElement.children;
            return siblings[siblings.indexOf(node) - 1] || null;
        },
    });
    Object.defineProperty(node, "firstElementChild", {
        get() { return node.children[0] || null; },
    });
    Object.defineProperty(node, "innerHTML", {
        get() { return ""; },
        set() {},
    });
    return node;
}

function matches(node, selector) {
    if (selector === ".form-section") return node.classList.contains("form-section");
    if (selector.startsWith(".")) return node.classList.contains(selector.slice(1).split(".")[0])
        && selector.slice(1).split(".").every((name) => node.classList.contains(name));
    return false;
}

function queryAll(root, selector) {
    const direct = selector.startsWith(":scope > ");
    const rest = direct ? selector.slice(":scope > ".length) : selector;
    if (direct && rest.includes(">")) {
        const parts = rest.split(">").map((part) => part.trim()).filter(Boolean);
        let level = [root];
        parts.forEach((part) => {
            const next = [];
            level.forEach((node) => {
                node.children.forEach((child) => {
                    if (childMatches(child, part)) next.push(child);
                });
            });
            level = next;
        });
        return level;
    }
    const nodes = [];
    const visit = (current, fromRoot) => {
        current.children.forEach((child) => {
            const candidate = !direct || fromRoot;
            if (candidate && childMatches(child, rest)) nodes.push(child);
            if (!direct) visit(child, false);
        });
    };
    visit(root, true);
    return nodes;
}

function childMatches(node, selector) {
    if (selector.startsWith(".")) {
        return selector.slice(1).split(".").every((name) => node.classList.contains(name));
    }
    return false;
}

function field(name) {
    const node = createNode("div", "frappe-control");
    node.setAttribute("data-fieldname", name);
    return node;
}

function section(fields) {
    const sectionNode = createNode("div", "form-section");
    const body = createNode("div", "section-body");
    fields.forEach((name) => body.appendChild(field(name)));
    sectionNode.appendChild(body);
    return sectionNode;
}

const root = createNode("div", "dco-operator-form");
const orderSection = section([
    "order_details_section",
    "customer",
    "order_date",
    "order_notes",
    "order_cutting_machine",
    "important_note_preview",
]);
const boardSection = section([
    "board_section",
    "board_description",
    "board_length_cm",
    "board_width_cm",
    "default_edge_type",
    "edge_color",
    "allow_piece_mirroring",
]);
const piecesSection = section(["pieces_section", "pieces_fast_entry"]);
root.appendChild(orderSection);
root.appendChild(boardSection);
root.appendChild(piecesSection);

const fields = {};
root.querySelectorAll(".frappe-control").forEach((node) => {
    fields[node.getAttribute("data-fieldname")] = { wrapper: node, $wrapper: node };
});

const frm = {
    doctype: "Door Cutting Order",
    doc: { pieces: [], edge_color: "", default_edge_type: "" },
    wrapper: root,
    fields_dict: fields,
    is_new() { return false; },
};

const windowObj = { addEventListener() {} };
const documentObj = {
    getElementById() { return null; },
    createElement: (tag) => createNode(tag),
    head: createNode("head"),
};

vm.runInNewContext(source, {
    window: windowObj,
    document: documentObj,
    frappe: {
        ui: { form: { on() {} } },
        utils: { escape_html: (value) => String(value ?? "") },
    },
    __: (message) => message,
    $: () => ({ append() {} }),
    requestAnimationFrame(callback) { callback(); },
}, { filename: "door_cutting_order_order_tab_layout_ux.js" });

windowObj.AlmdinaOrderTabLayoutUX.apply(frm);

const notes = orderSection.querySelector(":scope > .section-body > .dco-intake-row--notes");
const noteNames = notes.children
    .filter((child) => child.getAttribute("data-fieldname"))
    .map((child) => child.getAttribute("data-fieldname"));
assert.deepEqual(noteNames, ["order_notes", "order_cutting_machine"]);
assert.equal(orderSection.querySelector(".dco-intake-row--machine"), null);
assert.equal(notes.children[0], fields.order_notes.wrapper);
assert.equal(notes.children[1], fields.order_cutting_machine.wrapper);

const pair = orderSection.querySelector(":scope > .section-body > .dco-intake-row--pair");
assert.deepEqual(
    pair.children.map((child) => child.getAttribute("data-fieldname")),
    ["customer", "order_date"]
);

const edge = boardSection.querySelector(":scope > .section-body > .dco-material-row--edge");
assert.deepEqual(
    edge.children.map((child) => child.getAttribute("data-fieldname")),
    ["default_edge_type", "edge_color", "allow_piece_mirroring"]
);
assert.equal(boardSection.querySelector(".dco-material-row--mirroring"), null);
assert.equal(edge.children[2], fields.allow_piece_mirroring.wrapper);

const primary = boardSection.querySelector(":scope > .section-body > .dco-material-row--primary");
assert.deepEqual(
    primary.children.map((child) => child.getAttribute("data-fieldname")),
    ["board_description", "board_length_cm", "board_width_cm"]
);

assert.equal(fields.order_cutting_machine.wrapper.parentElement, notes);
assert.equal(fields.allow_piece_mirroring.wrapper.parentElement, edge);
assert.equal(source.includes('set_value("order_cutting_machine"'), false);
assert.equal(source.includes("frm.save"), false);
assert.equal(source.includes("leave the previous document's read-only text"), true);
assert.equal(source.includes("display.textContent = \"\""), true);
assert.equal(source.includes("display.classList.remove(\"hide\")"), true);
assert.equal(source.includes("label.textContent = __(field.df.label)"), true);

const desktop = source.slice(source.indexOf("@media (min-width: 981px)"), source.indexOf("@media (max-width: 980px)"));
assert.match(desktop, /\.dco-cutting-machine-row \{[^}]*flex-direction: column !important/);
assert.match(desktop, /\.dco-piece-mirroring-row \{[^}]*flex-direction: column/);
assert.match(desktop, /dco-order-intake-card > \.section-body \{[^}]*grid-template-columns: minmax\(0, 1\.4fr\) minmax\(0, 1fr\)/);
assert.match(desktop, /dco-material-edge-card > \.section-body \{[^}]*grid-template-columns: minmax\(0, 1\.7fr\) minmax\(0, 1fr\) minmax\(0, \.85fr\)/);
assert.equal(desktop.includes(".dco-intake-row--pair,"), true);
assert.equal(desktop.includes(".dco-material-row--primary,"), true);
assert.equal(desktop.includes("grid-template-columns: subgrid"), true);
assert.match(desktop, /justify-content: flex-start/);
assert.equal(source.includes('pair: Object.freeze(["customer", "order_date"])'), true);
assert.equal(source.includes('notes: Object.freeze(["order_notes", "order_cutting_machine"])'), true);
const tablet = source.slice(source.indexOf("@media (max-width: 980px)"), source.indexOf("@media (max-width: 700px)"));
assert.match(tablet, /\.dco-intake-row--notes \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
assert.match(tablet, /allow_piece_mirroring"\] \{[^}]*grid-column: 1 \/ -1/);

console.log("order tab radio layout tests passed");
