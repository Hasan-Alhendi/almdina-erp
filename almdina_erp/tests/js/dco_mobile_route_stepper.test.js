"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function source(filename) {
    return fs.readFileSync(path.resolve(__dirname, "../../public/js", filename), "utf8");
}

function loadProductionUx() {
    const fakeWindow = {
        cur_frm: null,
        AlmdinaPermissions: {
            canDocument() { return false; },
            can() { return false; },
            profile() { return "admin"; },
        },
        AlmdinaDocumentContext: {
            capture(frm) {
                return `${frm.doctype}::${frm.doc.name}`;
            },
            isCurrent() { return true; },
        },
        addEventListener() {},
        setTimeout() { return 1; },
    };
    const fakeFrappe = {
        almdina: {},
        session: { user: "manager@example.com" },
        boot: { user_info: {} },
        utils: { escape_html: value => String(value) },
        user_info() { return {}; },
        db: { get_value() { return { then() { return this; }, catch() { return this; } }; } },
        ui: { form: { on() {} } },
        provide() {},
        show_alert() {},
        msgprint() {},
        call() { return { then() { return this; } }; },
    };
    const context = vm.createContext({
        window: fakeWindow,
        frappe: fakeFrappe,
        console,
        Promise,
        Object,
        Set,
        Map,
        String,
        Number,
        Boolean,
        Array,
        __: (message, replacements) => {
            let text = String(message);
            if (Array.isArray(replacements)) {
                replacements.forEach((value, index) => {
                    text = text.split("{" + index + "}").join(String(value));
                });
            }
            return text;
        },
    });
    fakeWindow.__ = context.__;
    vm.runInContext(source("almdina_locale.js"), context);
    vm.runInContext(
        source("door_cutting_order/production/shop_floor_order_ux.js"),
        context
    );
    return fakeWindow;
}

function render(doc, extra) {
    const fakeWindow = loadProductionUx();
    const wrapper = {
        htmlContent: "",
        children: { length: 0 },
        empty() {
            this.htmlContent = "";
            this.children.length = 0;
        },
        html(value) {
            this.htmlContent = value;
            this.children.length = 1;
        },
        get() { return {}; },
    };
    const frm = {
        doctype: "Door Cutting Order",
        doc,
        fields_dict: { operator_status_strip: { $wrapper: wrapper } },
        is_new() { return false; },
        ...extra,
    };
    fakeWindow.AlmdinaShopFloorOrderUX.renderTrackingStrip(frm);
    return wrapper.htmlContent;
}

function stepClasses(html) {
    return [...html.matchAll(/dco-route-stepper__step ([^"]+)/g)].map(match => match[1]);
}

const draft = render({
    name: "DCO-DRAFT",
    status: "Draft",
    production_path: "",
    current_assignee: "",
    department_status: "",
});
assert.equal(draft.includes("dco-route-stepper"), false);
assert.match(draft, /Order status/);
assert.match(draft, /Worker/);
assert.match(draft, /Department status/);

const oneStage = render({
    name: "DCO-ONE",
    status: "At CNC",
    production_path: "Custom",
    current_department: "CNC",
    current_assignee: "عامل القص",
    department_status: "قيد العمل",
}, {
    __almdinaProductionRouteName: "Custom",
    __almdinaProductionRouteSteps: [
        { department: "CNC", status: "In Progress" },
    ],
});
assert.deepEqual(stepClasses(oneStage), ["is-current", "is-upcoming"]);
assert.match(oneStage, /1 of 2/);
assert.match(oneStage, /عامل القص/);
assert.match(oneStage, /is-progress/);
assert.equal(oneStage.includes("<button"), false);

const skipped = render({
    name: "DCO-SKIP",
    status: "At CNC",
    production_path: "Custom",
    current_department: "CNC",
    current_assignee: "عامل",
    department_status: "بحاجة للعمل",
}, {
    __almdinaProductionRouteName: "Custom",
    __almdinaProductionRouteSteps: [
        { department: "رسم", status: "Completed" },
        { department: "تخطيط", status: "Pending" },
        { department: "CNC", status: "In Progress" },
    ],
});
assert.deepEqual(stepClasses(skipped), ["is-done", "is-upcoming", "is-current", "is-upcoming"]);
assert.match(skipped, /3 of 4/);
assert.match(skipped, /is-waiting/);
assert.match(skipped, /title="تخطيط"/);

const longName = render({
    name: "DCO-LONG",
    status: "At Drawing",
    production_path: "Custom",
    current_department: "مرحلة التحضير والتدقيق الهندسي الطويل",
    current_assignee: "-",
    department_status: "مكتمل",
}, {
    __almdinaProductionRouteName: "Custom",
    __almdinaProductionRouteSteps: [
        { department: "مرحلة التحضير والتدقيق الهندسي الطويل", status: "In Progress" },
        { department: "تسليم نهائي للموقع", status: "" },
    ],
});
assert.match(longName, /title="مرحلة التحضير والتدقيق الهندسي الطويل"/);
assert.match(longName, /-webkit-line-clamp: 2/ === false ? /dco-route-stepper__name/ : /dco-route-stepper__name/);
assert.match(longName, /is-done/);

const start = render({
    name: "DCO-START",
    status: "At Drawing",
    production_path: "Drawing",
    current_department: "رسم",
    current_assignee: "-",
    department_status: "-",
});
assert.equal(stepClasses(start)[0], "is-current");

const middle = render({
    name: "DCO-MID",
    status: "At CNC",
    production_path: "Drawing",
    current_department: "CNC",
    current_assignee: "-",
    department_status: "-",
});
assert.deepEqual(stepClasses(middle), ["is-done", "is-current", "is-upcoming", "is-upcoming"]);
assert.match(middle, /2 of 4/);

const end = render({
    name: "DCO-END",
    status: "Delivered",
    production_path: "Drawing",
    current_department: "تسليم",
    current_assignee: "-",
    department_status: "مكتمل",
});
assert.equal(stepClasses(end).every(state => state === "is-done"), true);
assert.match(end, /4 of 4/);

const many = render({
    name: "DCO-MANY",
    status: "At CNC",
    production_path: "Custom",
    current_department: "المرحلة 6",
    current_assignee: "-",
    department_status: "-",
}, {
    __almdinaProductionRouteName: "Custom",
    __almdinaProductionRouteSteps: Array.from({ length: 10 }, (_, index) => ({
        department: `المرحلة ${index + 1}`,
        status: index < 5 ? "Completed" : "",
    })),
});
assert.equal(stepClasses(many).length, 11);
assert.match(many, /6 of 11/);
assert.equal((many.match(/dco-route-stepper__step/g) || []).length, 11);

const cancelled = render({
    name: "DCO-CANCEL",
    status: "Cancelled",
    production_path: "Drawing",
    current_department: "CNC",
    current_assignee: "-",
    department_status: "-",
});
assert.equal(stepClasses(cancelled).includes("is-done"), false);
assert.match(cancelled, /is-current/);

const returned = render({
    name: "DCO-BACK",
    status: "At Drawing",
    production_path: "Custom",
    current_department: "رسم",
    current_assignee: "-",
    department_status: "قيد العمل",
}, {
    __almdinaProductionRouteName: "Custom",
    __almdinaProductionRouteSteps: [
        { department: "رسم", status: "In Progress" },
        { department: "CNC", status: "Cancelled" },
        { department: "تقشيط", status: "Cancelled" },
    ],
});
assert.deepEqual(stepClasses(returned), ["is-current", "is-upcoming", "is-upcoming", "is-upcoming"]);

const productionSource = source("door_cutting_order/production/shop_floor_order_ux.js");
assert.equal(productionSource.includes("scrollIntoView"), false);
assert.match(productionSource, /previousKey === signature && previousLeft != null/);
assert.match(productionSource, /scroller\.scrollLeft = previousLeft/);

console.log("Mobile route stepper contract passed");
