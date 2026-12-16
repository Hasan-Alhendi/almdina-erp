"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const styles = fs.readFileSync(path.join(
    root,
    "public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_content_styles.js"
), "utf8");
const summary = fs.readFileSync(path.join(
    root,
    "public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_settings_summary_ux.js"
), "utf8");
const narrowStart = styles.indexOf("@media (max-width:520px)");
const narrowEnd = styles.indexOf("@media", narrowStart + 8);
const narrow = styles.slice(narrowStart, narrowEnd);
assert.equal(narrow.includes("flex-direction:column !important"), false);
assert.match(narrow, /flex-direction:row !important/);
assert.match(narrow, /overflow-x:auto !important/);
assert.match(narrow, /touch-action:pan-x !important/);
assert.match(styles, /@media \(max-width:720px\)/);
const tabStrip = styles.slice(
    styles.indexOf('[data-fieldname="cutting_plan_html"] .dco-plan-tabs,'),
    styles.indexOf("@media (max-width:900px)")
);
assert.match(tabStrip, /flex-wrap:nowrap !important/);
assert.match(tabStrip, /overflow-x:auto/);
assert.match(tabStrip, /min-width:0/);
const tabButton = styles.slice(
    styles.indexOf('[data-fieldname="cutting_plan_html"] .dco-plan-tabs .btn,'),
    styles.indexOf('[data-fieldname="cutting_plan_html"] .dco-plan-tabs .btn::before,')
);
assert.match(tabButton, /flex:0 0 auto !important/);
assert.match(tabButton, /white-space:nowrap !important/);
assert.match(tabButton, /width:auto !important/);
assert.match(tabButton, /max-width:none !important/);
const tablet = styles.slice(styles.indexOf("@media (max-width:760px)"), styles.indexOf("@media (max-width:520px)"));
assert.equal(tablet.includes("flex:1 1 0"), false);
assert.equal(tablet.includes(".dco-plan-tabs .btn"), false);
assert.doesNotMatch(summary, /<details/);
assert.match(summary, /Cutting settings — show details/);
assert.match(summary, /Cutting settings — hide details/);
const catalog = fs.readFileSync(path.join(root, "translations/ar.csv"), "utf8");
assert.match(catalog, /Cutting settings — show details,إعدادات القص — عرض التفاصيل/);
assert.match(catalog, /Cutting settings — hide details,إعدادات القص — إخفاء التفاصيل/);
assert.match(catalog, /Line and add-on guide,دليل الخطوط والإضافات/);
const editor = fs.readFileSync(path.join(
    root,
    "public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_edit_session_ux.js"
), "utf8");
assert.match(editor, /inputmode="decimal"/);
assert.match(editor, /min-height: 44px !important/);
assert.match(editor, /@media \(max-width: 720px\)/);
assert.match(summary, /dco-plan-settings-readonly__extra/);
assert.doesNotMatch(summary, /scrollIntoView/);

function tab(selected, rect) {
    return {
        getAttribute(name) { return name === "aria-selected" ? (selected ? "true" : "false") : null; },
        getBoundingClientRect() { return rect; },
    };
}

function list(active) {
    const node = {
        scrolls: [],
        scrollLeft: 0,
        children: [
            tab(false, { left: 0, right: 80 }),
            tab(false, { left: 84, right: 170 }),
            tab(false, { left: 174, right: 260 }),
            active,
        ],
        getBoundingClientRect() { return { left: 0, right: 180, width: 180 }; },
        querySelector(selector) {
            if (selector !== '[role="tab"][aria-selected="true"]') return null;
            return node.children.find(item => item.getAttribute("aria-selected") === "true") || null;
        },
        scrollBy(options) { node.scrolls.push(options); },
    };
    return node;
}

const source = fs.readFileSync(path.join(
    root,
    "public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_tabs_ux.js"
), "utf8");
assert.equal(source.includes("scrollIntoView"), false);
const windowObj = { addEventListener() {} };
vm.runInNewContext(source, {
    window: windowObj,
    document: { documentElement: { getAttribute() { return "rtl"; } } },
    frappe: { utils: { escape_html(value) { return String(value ?? ""); } } },
    __: message => message,
}, { filename: "door_cutting_order_plan_tabs_ux.js" });

const active = tab(true, { left: 260, right: 360 });
const scroller = list(active);
windowObj.AlmdinaPlanTabsUX.revealActivePlanTab({
    0: { querySelector(selector) { return selector === ".dco-plan-tabs" ? scroller : null; } },
});
assert.equal(scroller.scrolls.length, 1);
assert.equal(scroller.scrolls[0].left > 0, true);
assert.equal(scroller.scrolls[0].top, 0);

const visible = tab(true, { left: 20, right: 110 });
const fitted = list(visible);
windowObj.AlmdinaPlanTabsUX.revealActivePlanTab({
    0: { querySelector(selector) { return selector === ".dco-plan-tabs" ? fitted : null; } },
});
assert.equal(fitted.scrolls.length, 0);

function dom(className) {
    const classes = new Set(String(className || "").split(/\s+/).filter(Boolean));
    const listeners = {};
    const element = {
        get className() { return [...classes].join(" "); },
        set className(value) {
            classes.clear();
            String(value || "").split(/\s+/).filter(Boolean).forEach(name => classes.add(name));
        },
        children: [],
        parentElement: null,
        dataset: {},
        style: { setProperty() {} },
        scrollLeft: 0,
        scrollTop: 0,
        clientWidth: 180,
        clientHeight: 220,
        firstChild: null,
        _rect: { left: 0, top: 0, width: 180, height: 220 },
        classList: {
            contains: name => classes.has(name),
            add(name) { classes.add(name); },
            toggle(name, force) {
                const next = force === undefined ? !classes.has(name) : Boolean(force);
                if (next) classes.add(name);
                else classes.delete(name);
                return next;
            },
        },
        getBoundingClientRect() { return { ...element._rect }; },
        setAttribute() {},
        addEventListener(type, handler) {
            listeners[type] = listeners[type] || [];
            listeners[type].push(handler);
        },
        listenerCount(type) { return (listeners[type] || []).length; },
        emit(type, event) { (listeners[type] || []).forEach(handler => handler(event)); },
        querySelector(selector) {
            const name = String(selector || "").replace(/^\./, "");
            const visit = (current) => {
                if (current !== element && current.classList && current.classList.contains(name)) return current;
                for (const child of current.children || []) {
                    const found = visit(child);
                    if (found) return found;
                }
                return null;
            };
            return visit(element);
        },
        appendChild(child) {
            child.parentElement = element;
            element.children.push(child);
            element.firstChild = element.children[0];
            return child;
        },
        insertBefore(child) { return element.appendChild(child); },
        closest(selector) {
            const name = String(selector || "").replace(/^\./, "");
            let current = element;
            while (current) {
                if (current.classList && current.classList.contains(name)) return current;
                current = current.parentElement;
            }
            return null;
        },
        contains(child) {
            let current = child;
            while (current) {
                if (current === element) return true;
                current = current.parentElement;
            }
            return false;
        },
    };
    return element;
}

const presenterSource = fs.readFileSync(path.join(
    root,
    "public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_board_presenter.js"
), "utf8");
const presenterWindow = {
    innerWidth: 390,
    innerHeight: 700,
    addEventListener() {},
    AlmdinaLocale: { translate: message => message, direction: () => "rtl" },
};
const presenterDocument = { createElement: tag => dom(tag), querySelector() { return null; } };
vm.runInNewContext(presenterSource, {
    window: presenterWindow,
    document: presenterDocument,
    __: message => message,
}, { filename: "door_cutting_order_plan_board_presenter.js" });
const presenter = presenterWindow.AlmdinaPlanBoardPresenter;
const phoneFit = presenter.focusFitWidth(0.5);
assert.equal(phoneFit <= 362, true);
assert.equal(phoneFit >= 160, true);
presenterWindow.innerWidth = 1280;
presenterWindow.innerHeight = 800;
assert.equal(presenter.focusFitWidth(0.5) >= 240, true);

const board = dom("dco-sheet-board");
const body = dom("dco-board-focus__body");
body.appendChild(board);
const overlay = dom("dco-board-focus");
overlay.dataset.focusZoom = "1";
overlay.appendChild(body);
presenter.bindFocusGestures(overlay, 200);
presenter.bindFocusGestures(overlay, 200);
assert.equal(body.listenerCount("pointerdown"), 1);
body.emit("pointerdown", { pointerId: 1, clientX: 20, clientY: 40, target: board });
body.emit("pointerdown", { pointerId: 2, clientX: 60, clientY: 40, target: board });
body.emit("pointermove", { pointerId: 2, clientX: 140, clientY: 40, target: board, preventDefault() {} });
const zoomed = Number(overlay.dataset.focusZoom);
assert.equal(zoomed > 1, true);
assert.equal(zoomed <= 2, true);
body.emit("pointermove", { pointerId: 2, clientX: 800, clientY: 40, target: board, preventDefault() {} });
assert.equal(Number(overlay.dataset.focusZoom), 2);
body.emit("pointerup", { pointerId: 1 });
body.emit("pointerup", { pointerId: 2 });
body.emit("pointerdown", { pointerId: 3, clientX: 30, clientY: 30, target: board });
body.emit("pointermove", { pointerId: 3, clientX: 10, clientY: 30, target: board, preventDefault() {} });
assert.equal(body.scrollLeft > 0, true);

const planRoot = dom("dco-cutting-plan");
const guide = dom("dco-drawing-guide");
guide.appendChild(dom("dco-drawing-guide__card"));
planRoot.appendChild(guide);
presenter.syncDrawingGuide(planRoot);
presenter.syncDrawingGuide(planRoot);
const toggles = guide.children.filter(child => child.classList.contains("dco-drawing-guide__toggle"));
assert.equal(toggles.length, 1);
assert.equal(guide.classList.contains("is-open"), false);
guide.emit("click", { target: toggles[0] });
assert.equal(guide.classList.contains("is-open"), true);
assert.equal(planRoot.dataset.dcoGuideOpen, "1");
presenter.syncDrawingGuide(planRoot);
assert.equal(guide.children.filter(child => child.classList.contains("dco-drawing-guide__toggle")).length, 1);
assert.equal(guide.classList.contains("is-open"), true);

console.log("DCO mobile plan workspace tests passed");
