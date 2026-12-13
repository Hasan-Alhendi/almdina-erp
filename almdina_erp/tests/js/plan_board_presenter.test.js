"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");

global.window = { innerWidth: 1400, innerHeight: 900 };
global.document = {};

require(path.resolve(
    __dirname,
    "../../public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_board_presenter.js"
));

const presenter = window.AlmdinaPlanBoardPresenter;
assert.ok(presenter, "Plan board presenter must be installed");
assert.equal(Object.isFrozen(presenter), true, "Presenter API must be immutable");

window.innerWidth = 500;
assert.equal(presenter.desiredBoardColumns(320), 2, "Phone viewport uses two columns");
assert.equal(presenter.desiredBoardColumns(1300), 2, "Phone classification is not overridden by a wide container");
window.AlmdinaResponsiveDevice = { isPhoneDevice: () => false };
assert.equal(presenter.desiredBoardColumns(500), 1, "Narrow desktop window stays one-column");
delete window.AlmdinaResponsiveDevice;

window.innerWidth = 800;
assert.equal(presenter.desiredBoardColumns(800), 2, "Tablet viewport stays two-column");

window.innerWidth = 1400;
assert.equal(presenter.desiredBoardColumns(500), 1, "Narrow plan root stays one-column");
assert.equal(presenter.desiredBoardColumns(600), 2, "Medium plan root uses two columns");
assert.equal(presenter.desiredBoardColumns(800), 3, "Wide plan root uses three columns");
assert.equal(presenter.desiredBoardColumns(1200), 4, "Wide plan root uses four columns");
assert.equal(presenter.desiredBoardColumns(1271), 4, "Five columns wait until each card can stay readable");
assert.equal(presenter.desiredBoardColumns(1272), 5, "Very wide plan root uses five columns");
assert.equal(presenter.desiredBoardColumns(1800), 5, "Extra width stays at five columns");

class FakeElement {
    constructor(className) {
        this.className = className || "";
        this.children = [];
        this.parent = null;
        this.style = {
            width: "",
            height: "",
            props: {},
            setProperty(name, value) { this.props[name] = value; },
            removeProperty(name) { delete this.props[name]; },
        };
        this.dataset = {};
        this.clientWidth = 0;
        this.clientHeight = 0;
    }

    get nextElementSibling() {
        if (!this.parent) return null;
        const index = this.parent.children.indexOf(this);
        return index >= 0 ? this.parent.children[index + 1] || null : null;
    }

    appendChild(child) {
        this.insertBefore(child, null);
        return child;
    }

    insertBefore(child, anchor) {
        if (child.parent) {
            const siblings = child.parent.children;
            const index = siblings.indexOf(child);
            if (index >= 0) siblings.splice(index, 1);
        }
        child.parent = this;
        const at = anchor ? this.children.indexOf(anchor) : -1;
        if (at < 0) this.children.push(child);
        else this.children.splice(at, 0, child);
        return child;
    }

    setAttribute(name, value) {
        this[name] = value;
    }

    remove() {
        if (!this.parent) return;
        const siblings = this.parent.children;
        siblings.splice(siblings.indexOf(this), 1);
        this.parent = null;
    }

    querySelector(selector) {
        return this.querySelectorAll(selector)[0] || null;
    }

    querySelectorAll(selector) {
        const className = selector.replace(/^:scope > \./, "").replace(/^\./, "");
        const directOnly = selector.startsWith(":scope >");
        const found = [];
        const visit = (node, direct) => {
            node.children.forEach(child => {
                if ((!directOnly || direct) && child.className.split(/\s+/).includes(className)) {
                    found.push(child);
                }
                if (!directOnly) visit(child, false);
            });
        };
        visit(this, true);
        return found;
    }
}

function childClasses(node) {
    return node.children.map(child => child.className);
}

document.createElement = () => new FakeElement("");

const belowPlan = new FakeElement("dco-cutting-plan");
belowPlan.clientWidth = 900;
belowPlan.appendChild(new FakeElement("dco-margin-policy-alert"));
belowPlan.appendChild(new FakeElement("dco-sheet-card"));
belowPlan.appendChild(new FakeElement("dco-sheet-card"));
belowPlan.appendChild(new FakeElement("dco-unplaced-pieces-warning"));
presenter.layoutBoardGallery(belowPlan);
assert.deepEqual(childClasses(belowPlan), [
    "dco-margin-policy-alert",
    "dco-unplaced-pieces-warning",
    "dco-board-gallery",
]);
assert.equal(belowPlan.children[2].children.length, 2);
presenter.layoutBoardGallery(belowPlan);
assert.deepEqual(childClasses(belowPlan), [
    "dco-margin-policy-alert",
    "dco-unplaced-pieces-warning",
    "dco-board-gallery",
]);
assert.equal(belowPlan.querySelectorAll(".dco-unplaced-pieces-warning").length, 1);

const abovePlan = new FakeElement("dco-cutting-plan");
abovePlan.clientWidth = 900;
abovePlan.appendChild(new FakeElement("dco-unplaced-pieces-warning"));
abovePlan.appendChild(new FakeElement("dco-margin-policy-alert"));
abovePlan.appendChild(new FakeElement("dco-sheet-card"));
presenter.layoutBoardGallery(abovePlan);
assert.deepEqual(childClasses(abovePlan), [
    "dco-margin-policy-alert",
    "dco-unplaced-pieces-warning",
    "dco-board-gallery",
]);

const placedPlan = new FakeElement("dco-cutting-plan");
placedPlan.clientWidth = 900;
placedPlan.appendChild(new FakeElement("dco-sheet-card"));
presenter.layoutBoardGallery(placedPlan);
assert.deepEqual(childClasses(placedPlan), ["dco-board-gallery"]);

window.innerWidth = 390;
window.innerHeight = 800;
window.AlmdinaResponsiveDevice = { isPhoneDevice: () => true };
const phonePlan = new FakeElement("dco-cutting-plan");
phonePlan.clientWidth = 320;
["1", "2", "3"].forEach(() => {
    const card = new FakeElement("dco-sheet-card");
    const phoneBoard = new FakeElement("dco-sheet-board");
    phoneBoard.style.width = "244";
    phoneBoard.style.height = "122";
    card.appendChild(phoneBoard);
    phonePlan.appendChild(card);
});
const cardCount = phonePlan.querySelectorAll(".dco-sheet-card").length;
presenter.layoutBoardGallery(phonePlan);
assert.equal(phonePlan.dataset.boardColumns, "2");
assert.equal(phonePlan.dataset.phoneGallery, "1");
assert.equal(phonePlan.querySelectorAll(".dco-sheet-card").length, cardCount);
assert.deepEqual(
    phonePlan.querySelector(".dco-board-gallery").children.map(card => card.className),
    ["dco-sheet-card", "dco-sheet-card", "dco-sheet-card"]
);
const phoneBoardNode = phonePlan.querySelector(".dco-sheet-board");
assert.equal(phoneBoardNode.style.props["--dco-board-aspect"], "2 / 1");
const columnCap = Number.parseFloat(phoneBoardNode.style.props["--dco-board-screen-max-width"]);
assert.equal(columnCap <= ((320 - 6) / 2), true);
window.innerWidth = 1400;
window.AlmdinaResponsiveDevice = { isPhoneDevice: () => false };
presenter.layoutBoardGallery(phonePlan);
assert.equal(phonePlan.dataset.boardColumns, "1");
assert.equal(phonePlan.dataset.phoneGallery, undefined);
delete window.AlmdinaResponsiveDevice;

// Original-edge captions are presentation only; never alter board geometry.
const annotatedPlan = new FakeElement("dco-cutting-plan");
const sheet = annotatedPlan.appendChild(new FakeElement("dco-sheet-card"));
const board = sheet.appendChild(new FakeElement("dco-sheet-board"));
const piece = board.appendChild(new FakeElement("dco-piece"));
const plan = { sheets: [{ originalEdges: ["left", "top"] }] };
const resolveEdges = (_plan, row) => row.originalEdges;
presenter.ensureOriginalBoardEdges(annotatedPlan, plan, resolveEdges);
const caption = sheet.querySelector(":scope > .dco-board-original-edges");
assert.ok(caption);
assert.deepEqual(childClasses(caption), [
    "dco-board-original-edge dco-board-original-edge--top",
    "dco-board-original-edge dco-board-original-edge--left",
]);
assert.equal(caption.children[0].textContent, "Original edge · top");
assert.equal(sheet.children[0], caption);
assert.equal(board.children[0], piece);
presenter.ensureOriginalBoardEdges(annotatedPlan, plan, resolveEdges);
assert.equal(sheet.querySelector(":scope > .dco-board-original-edges"), caption);
plan.sheets[0].originalEdges = [];
presenter.ensureOriginalBoardEdges(annotatedPlan, plan, resolveEdges);
assert.equal(sheet.querySelector(":scope > .dco-board-original-edges"), null);
assert.equal(board.children[0], piece);

console.log("Cutting plan board presenter policy checks passed");
