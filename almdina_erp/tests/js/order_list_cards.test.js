"use strict";

const assert = require("assert");
const fs = require("fs");
const vm = require("vm");

const responsiveSource = fs.readFileSync(
    "almdina_erp/public/js/responsive_device.js",
    "utf8"
);
const source = fs.readFileSync(
    "almdina_erp/public/js/door_cutting_order/list_view/door_cutting_order_list.js",
    "utf8"
);
const cssSource = fs.readFileSync(
    "almdina_erp/public/css/door_cutting_order_mobile_list.css",
    "utf8"
);

let coarsePointer = false;
let noHover = false;
function KanbanView() {}
KanbanView.prototype.setup_defaults = function setupDefaults() {
    return Promise.resolve("base-ready");
};

const context = {
    console,
    document: { documentElement: { clientWidth: 390 } },
    frappe: {
        datetime: { str_to_user: value => `date:${value}` },
        listview_settings: {},
        model: {
            get_std_field(fieldname) {
                return { fieldname, fieldtype: "Data", label: "ID", parent: "Door Cutting Order" };
            },
        },
        session: { user: "cutting@example.com" },
        utils: {
            escape_html(value) {
                return String(value).replaceAll("<", "&lt;").replaceAll(">", "&gt;");
            },
        },
        views: { KanbanView },
    },
    window: {
        innerWidth: 390,
        screen: { width: 390, height: 844 },
        matchMedia(query) {
            if (query === "(pointer: coarse)") return { matches: coarsePointer };
            if (query === "(hover: none)") return { matches: noHover };
            return { matches: false };
        },
        AlmdinaLocale: {
            translate(message) { return message; },
            direction() { return cardDirection; },
        },
        AlmdinaShopFloorQuickActions: {
            actionFor(actionContext) {
                if (actionContext.canDeliver) {
                    return { kind: "deliver", label: "Delivered", indicator: "success" };
                }
                if (actionContext.canStart) {
                    return { kind: "start", label: "Start work", indicator: "primary" };
                }
                if (actionContext.canHandoff) {
                    return { kind: "handoff", label: "Finish and send", indicator: "success" };
                }
                return null;
            },
        },
    },
    __(value) { return value; },
};
let cardDirection = "rtl";
context.document.documentElement.getAttribute = () => cardDirection;
context.window.window = context.window;
vm.createContext(context);
vm.runInContext(responsiveSource, context);
vm.runInContext(source, context);

const responsive = context.window.AlmdinaResponsiveDevice;
const api = context.window.AlmdinaDoorCuttingOrderListUX;


const desktopListCss = fs.readFileSync(
    "almdina_erp/public/css/door_cutting_order_list.css",
    "utf8"
);

// Price approval remains filterable, but must not be painted beside any ID,
// in the header, or on mobile cards (regardless of approval status).
assert(!source.includes("dco-list-price-approval"), "ListView must not inject price approval badges");
assert(!desktopListCss.includes("dco-list-price-approval"), "desktop badge styles must be removed");
assert(!cssSource.includes("dco-list-price-approval"), "mobile badge styles must be removed");
const approvalFilterListSettings = context.frappe.listview_settings["Door Cutting Order"];
assert(approvalFilterListSettings.add_fields.includes("price_approval_status"), "price approval data must remain queryable");
assert(
    approvalFilterListSettings.custom_filter_configs.some(config => config.fieldname === "price_approval_status"),
    "price approval filtering must remain available"
);
for (const approvalStatus of ["Approved", "Unapproved", ""]) {
    const card = context.window.AlmdinaDoorCuttingOrderListUX.buildCard({
        name: "DCO-2026-00010",
        customer: "عميل الاختبار",
        price_approval_status: approvalStatus,
    }, false);
    assert(!card.includes("dco-list-price-approval"), "mobile cards must not show approval badges");
}

// The cost approval filter scopes active orders, not historical cancellations.
// Explicitly selecting Cancelled from the native status filter must still work.
const approvedPriceFilter = ["Door Cutting Order", "price_approval_status", "=", "Approved"];
const unapprovedPriceFilter = ["price_approval_status", "=", "Unapproved"];
const excludeCancelled = ["Door Cutting Order", "status", "!=", "Cancelled"];

function scopedApprovalQuery(filters, orFilters = []) {
    return JSON.parse(JSON.stringify(api.applyPriceApprovalScopeFilter(
        { filters, or_filters: orFilters, page_length: 20 },
        "Door Cutting Order"
    )));
}

assert.deepStrictEqual(
    scopedApprovalQuery([approvedPriceFilter]).filters,
    [approvedPriceFilter, excludeCancelled],
    "Approved excludes cancelled orders at query time"
);
assert.deepStrictEqual(
    scopedApprovalQuery([unapprovedPriceFilter]).filters,
    [unapprovedPriceFilter, excludeCancelled],
    "Unapproved also excludes cancelled orders at query time"
);
assert.deepStrictEqual(
    scopedApprovalQuery([]).filters, [],
    "Without a price filter, the ordinary list keeps cancelled history visible"
);
assert.deepStrictEqual(
    scopedApprovalQuery([["price_approval_status", "=", ""]]).filters,
    [["price_approval_status", "=", ""]],
    "Clearing the price filter restores ordinary status visibility"
);
assert.deepStrictEqual(
    scopedApprovalQuery([
        approvedPriceFilter, ["Door Cutting Order", "status", "=", "Cancelled"],
    ]).filters,
    [approvedPriceFilter, ["Door Cutting Order", "status", "=", "Cancelled"]],
    "Explicit Cancelled status selection takes priority over implicit exclusion"
);
assert.deepStrictEqual(
    scopedApprovalQuery([
        approvedPriceFilter, ["status", "in", ["Draft", "Cancelled"]],
    ]).filters,
    [approvedPriceFilter, ["status", "in", ["Draft", "Cancelled"]]],
    "Multi-status filters that include Cancelled are explicit requests for history"
);
assert.deepStrictEqual(
    scopedApprovalQuery([
        approvedPriceFilter, ["status", "=", "Delivered"],
    ]).filters,
    [approvedPriceFilter, ["status", "=", "Delivered"], excludeCancelled],
    "Other explicit statuses remain compatible with the exclusion"
);
assert.deepStrictEqual(
    scopedApprovalQuery([approvedPriceFilter, excludeCancelled]).filters,
    [approvedPriceFilter, excludeCancelled],
    "Repeated query preparation never duplicates the exclusion"
);
const combinedOr = [["Door Cutting Order", "name", "like", "%26-00012%"]];
const scopedCombinedQuery = scopedApprovalQuery([approvedPriceFilter], combinedOr);
assert.deepStrictEqual(scopedCombinedQuery.or_filters, combinedOr);
assert.strictEqual(scopedCombinedQuery.page_length, 20);
assert.deepStrictEqual(
    scopedApprovalQuery([["Other Doctype", "price_approval_status", "=", "Approved"]]).filters,
    [["Other Doctype", "price_approval_status", "=", "Approved"]],
    "Another DocType's approval filter must not change DCO results"
);

// Exercise the existing Frappe get_args interception, not just the pure policy.
const originalApprovalArgs = {
    filters: [approvedPriceFilter],
    or_filters: [],
};
const approvalQueryListview = {
    doctype: "Door Cutting Order",
    page: { fields_dict: { name: { get_value: () => "" } } },
    get_args() { return originalApprovalArgs; },
};
api.installCombinedSearch(approvalQueryListview);
api.installCombinedSearch(approvalQueryListview);
assert.deepStrictEqual(
    JSON.parse(JSON.stringify(approvalQueryListview.get_args().filters)),
    [approvedPriceFilter, excludeCancelled],
    "Actual list get_args must apply the exclusion once even without a search term"
);
assert.deepStrictEqual(originalApprovalArgs.filters, [approvedPriceFilter],
    "Query decoration must not mutate the original Frappe filter array");

const listFormatters = context.frappe.listview_settings["Door Cutting Order"].formatters;
context.frappe.user = {
    full_name(user) {
        return user === "edge@example.com" ? "موظف قشاط ." : "";
    },
};
assert.strictEqual(
    listFormatters.current_assignee("edge@example.com"),
    "<span>موظف قشاط .</span>",
    "assignee labels containing CSS-significant punctuation must render as HTML, never raw selector-like text"
);
assert.strictEqual(
    listFormatters.current_department("قسم #1 [خاص].", {}, { status: "At CNC" }),
    "<span>قسم #1 [خاص].</span>",
    "department labels must be wrapped so Frappe's jQuery width measurement cannot parse them as selectors"
);
assert.strictEqual(
    listFormatters.edge_color("لون <خاص>."),
    '<span class="dco-list-edge-color">لون &lt;خاص&gt;.</span>',
    "the existing edge-color formatter must remain unchanged and escaped"
);

const kanbanView = new context.frappe.views.KanbanView();
kanbanView.doctype = "Door Cutting Order";
kanbanView.card_meta = { title_field: { fieldname: "order_notes" } };
kanbanView.board = {
    fields: ["order_notes", "customer", "name", "order_notes"],
    show_labels: 0,
};
api.applyKanbanCardPresentation(kanbanView);
assert.strictEqual(kanbanView.card_meta.title_field.fieldname, "name");
assert.deepStrictEqual(
    [...kanbanView.board.fields],
    ["customer", "board_description", "edge_color", "order_notes"]
);
assert.strictEqual(kanbanView.board.show_labels, 1);
assert.strictEqual(
    context.frappe.views.KanbanView.prototype.__almdinaDcoCardPresentationInstalled,
    true
);

const lifecycleKanban = new context.frappe.views.KanbanView();
lifecycleKanban.doctype = "Door Cutting Order";
lifecycleKanban.card_meta = { title_field: { fieldname: "order_notes" } };
lifecycleKanban.board = { fields: [], show_labels: 0 };
const lifecycleSetup = lifecycleKanban.setup_defaults();

const otherKanban = {
    doctype: "Task",
    card_meta: { title_field: { fieldname: "subject" } },
    board: { fields: ["status"], show_labels: 0 },
};
api.applyKanbanCardPresentation(otherKanban);
assert.strictEqual(otherKanban.card_meta.title_field.fieldname, "subject");
assert.deepStrictEqual([...otherKanban.board.fields], ["status"]);
assert.strictEqual(otherKanban.board.show_labels, 0);

assert.deepStrictEqual(
    [...api.kanbanCardFields(["edge_color", { fieldname: "order_notes" }, "customer"])],
    ["customer", "board_description", "edge_color", "order_notes"]
);

const doc = {
    name: "DCO-2026-00010",
    customer: "عميل الاختبار",
    order_date: "2026-08-02",
    modified: "2026-08-20 09:00:00",
    status: "At Sharyoun",
    board_description: "أبيض لولو",
    edge_color: "أسود",
    default_edge_type: "PVC 2 مم",
    production_path: "Sharyoun",
    current_department: "شريون",
    current_assignee: "cutting@example.com",
    current_production_stage: "PST-10",
    department_status: "بحاجة للعمل",
    __almdinaProductionActionContext: {
        stage: "PST-10",
        canStart: true,
        canHandoff: false,
        canDeliver: false,
        assignmentState: "assigned",
        queueState: "ready",
    },
};

const model = api.cardViewModel(doc);
assert.strictEqual(model.state.key, "ready");
assert.strictEqual(model.state.label, "Ready to start");
assert.strictEqual(model.state.icon, "play");
assert.strictEqual(model.boardColor, "أبيض لولو");
assert.strictEqual(model.edgeColor, "أسود");
assert.strictEqual(model.edgeType, "PVC 2 مم");
assert.strictEqual(model.productionStageLabel, "شريون");
assert.strictEqual(model.stageLabel, "شريون");

cardDirection = "rtl";
const html = api.buildCard(doc, true);
assert(html.includes('dir="rtl"'), "Arabic/RTL sessions must render the card with dir=rtl");
assert(html.includes("dco-mobile-order-card is-ready"), "the ready order must render with the blue ready theme");
assert(html.includes('class="dco-card-customer-block"'), "customer identity must be the primary header block");
assert(html.includes('class="dco-card-header-meta"'), "stage and queue state must share a compact header meta column");
assert(html.includes('class="dco-card-stage"'), "the current production stage must be visible on the worker card");
assert(html.includes("شريون"), "the worker card must show the current department name");
assert(html.includes('class="dco-card-state-pill"'), "the card must expose a visual workflow-state pill");
assert(html.includes('class="dco-card-state-icon"'), "each workflow state must expose a semantic icon in addition to color");
assert(html.includes("Ready to start"), "the initial production state must be clear");
assert(html.includes('class="dco-card-order-link"'), "the order ID must be the detail-navigation affordance");
assert(html.includes("DCO-2026-00010"));
assert(html.includes("عميل الاختبار"));
assert(html.includes("Board color"));
assert(html.includes("أبيض لولو"));
assert(html.includes("Edge color"));
assert(html.includes("أسود"));
assert(html.includes("Edge type"));
assert(html.includes("PVC 2 مم"));
assert(html.includes("date:2026-08-02"));
assert.strictEqual((html.match(/dco-card-info-tile/g) || []).length, 3, "the approved card has exactly three information tiles");
assert(!html.includes("dco-card-workflow"), "stage/assignee internals must not compete with the approved card hierarchy");
assert(html.includes("Start work"), "the authorized assigned worker must get the start action");
assert(html.includes('data-action-kind="start"'));
assert(html.includes("is-start"));
assert(!html.includes("dco-card-open"), "the redundant open-order footer button must stay removed");
assert(!html.includes("<select"), "the card must not expose an arbitrary status selector");

cardDirection = "ltr";
const ltrHtml = api.buildCard(doc, true);
assert(ltrHtml.includes('dir="ltr"'), "LTR sessions must render the same card with dir=ltr");
assert(ltrHtml.includes("عميل الاختبار"), "customer names stay raw across directions");
assert(ltrHtml.includes("DCO-2026-00010"), "order IDs stay raw across directions");
assert(!source.includes('dir="rtl"'), "the card template must not hard-code dir=rtl");

const inProgress = {
    ...doc,
    department_status: "قيد العمل",
    __almdinaProductionActionContext: {
        stage: "PST-10",
        canStart: false,
        canHandoff: true,
        canDeliver: false,
        assignmentState: "assigned",
        queueState: "in_progress",
    },
};
const inProgressModel = api.cardViewModel(inProgress);
const inProgressHtml = api.buildCard(inProgress, false);
assert.strictEqual(inProgressModel.state.key, "in_progress");
assert.strictEqual(inProgressModel.state.icon, "activity");
assert(inProgressHtml.includes("dco-mobile-order-card is-in-progress"));
assert(inProgressHtml.includes("dco-card-stage"));
assert(inProgressHtml.includes("شريون"));
assert(inProgressHtml.includes("In progress"));
assert(inProgressHtml.includes("Finish work"), "an active mobile assignment must expose a clear finish action");
assert(inProgressHtml.includes('data-action-kind="handoff"'));
assert(inProgressHtml.includes("is-finish"));
assert(!inProgressHtml.includes("Finish and send"), "the compact mobile label should describe the worker action, not routing internals");

// Capability denial is represented only by the server-authorized action flags.
// The card may still describe the stage state, but it must render no action.
const permissionDenied = {
    ...doc,
    department_status: "بحاجة للعمل",
    __almdinaProductionActionContext: {
        stage: "PST-10",
        canStart: false,
        canHandoff: false,
        canDeliver: false,
        assignmentState: "assigned",
        queueState: "ready",
    },
};
const permissionDeniedHtml = api.buildCard(permissionDenied, false);
assert(permissionDeniedHtml.includes("Ready to start"));
assert(
    !permissionDeniedHtml.includes("dco-card-production-action"),
    "an assigned worker without the server-granted production capability must not see a workflow button"
);
assert(!permissionDeniedHtml.includes("Start work"));
assert(!permissionDeniedHtml.includes("Finish work"));

const readyForDelivery = {
    ...doc,
    status: "Ready for Delivery",
    department_status: "مكتمل",
    __almdinaProductionActionContext: {
        stage: "PST-10",
        canStart: false,
        canHandoff: false,
        canDeliver: false,
        assignmentState: "completed",
        queueState: "ready_for_delivery",
    },
};
const readyForDeliveryModel = api.cardViewModel(readyForDelivery);
const readyForDeliveryHtml = api.buildCard(readyForDelivery, false);
assert.strictEqual(readyForDeliveryModel.state.key, "ready_for_delivery");
assert.strictEqual(readyForDeliveryModel.state.label, "Ready for delivery");
assert.strictEqual(readyForDeliveryModel.state.icon, "package");
assert.strictEqual(readyForDeliveryModel.history, false);
assert(readyForDeliveryHtml.includes("dco-mobile-order-card is-ready-for-delivery"));
assert.strictEqual(readyForDeliveryModel.productionStageLabel, "");
assert(!readyForDeliveryHtml.includes("dco-card-stage"), "delivery cards must not repeat a production-stage chip");
assert(readyForDeliveryHtml.includes("Ready for delivery"), "production-complete orders must have an explicit waiting-for-delivery state");
assert(!readyForDeliveryHtml.includes("dco-card-complete-state"), "ready for delivery is still actionable work, not history");
assert(!readyForDeliveryHtml.includes("dco-card-production-action"), "delivery capability must still come only from the server");
assert(!readyForDeliveryHtml.includes("dco-list-row-completed"), "ready for delivery must not inherit completed green styling");

const deliveryAuthorized = {
    ...readyForDelivery,
    __almdinaProductionActionContext: {
        stage: "PST-10",
        canStart: false,
        canHandoff: false,
        canDeliver: true,
        assignmentState: "completed",
        queueState: "ready_for_delivery",
    },
};
const deliveryAuthorizedModel = api.cardViewModel(deliveryAuthorized);
const deliveryAuthorizedHtml = api.buildCard(deliveryAuthorized, false);
assert.strictEqual(deliveryAuthorizedModel.state.key, "ready_for_delivery");
assert.strictEqual(deliveryAuthorizedModel.action.kind, "deliver");
assert.strictEqual(deliveryAuthorizedModel.action.label, "Delivered");
assert(deliveryAuthorizedHtml.includes("Ready for delivery"), "delivery authorization must not replace the actual card state");
assert(deliveryAuthorizedHtml.includes('data-action-kind="deliver"'), "server-authorized delivery must render as the mobile quick action");
assert(deliveryAuthorizedHtml.includes("is-deliver"), "delivery must have its own purple action identity");
assert(deliveryAuthorizedHtml.includes("Delivered"), "the delivery action must use the agreed label");

const completed = {
    ...doc,
    status: "Completed",
    department_status: "مكتمل",
    __almdinaProductionActionContext: {
        stage: "PST-10",
        canStart: false,
        canHandoff: false,
        canDeliver: false,
        assignmentState: "completed",
        queueState: "completed",
    },
};
const completedModel = api.cardViewModel(completed);
const completedHtml = api.buildCard(completed, false);
assert.strictEqual(completedModel.state.key, "completed");
assert.strictEqual(completedModel.state.label, "Order completed");
assert.strictEqual(completedModel.state.icon, "circle-check");
assert.strictEqual(completedModel.history, true);
assert(completedHtml.includes("dco-mobile-order-card is-completed"));
assert(completedHtml.includes("Order completed"), "completed mobile work must show a non-interactive completion state");
assert(completedHtml.includes("dco-card-complete-state"));
assert(!completedHtml.includes("dco-card-production-action"), "completed history must not expose a workflow button");

const delivered = {
    ...readyForDelivery,
    status: "Delivered",
    modified: "2026-08-20 16:00:00",
    __almdinaProductionActionContext: {
        stage: "PST-10",
        canStart: false,
        canHandoff: false,
        canDeliver: false,
        assignmentState: "completed",
        queueState: "delivered",
    },
};
const deliveredModel = api.cardViewModel(delivered);
const deliveredHtml = api.buildCard(delivered, false);
assert.strictEqual(deliveredModel.state.key, "delivered");
assert.strictEqual(deliveredModel.state.label, "Delivered");
assert.strictEqual(deliveredModel.state.icon, "truck");
assert.strictEqual(deliveredModel.history, true);
assert.strictEqual(deliveredModel.action, null);
assert(deliveredHtml.includes("dco-mobile-order-card is-delivered"));
assert.strictEqual(deliveredModel.productionStageLabel, "");
assert(!deliveredHtml.includes("dco-card-stage"), "delivered cards must not repeat a production-stage chip");
assert(deliveredHtml.includes("dco-card-complete-state"));
assert(deliveredHtml.includes("Delivered"), "a delivered order must retain a non-interactive delivered state");
assert(!deliveredHtml.includes("dco-card-production-action"), "a delivered order must never render another workflow button");

const cancelled = {
    ...delivered,
    status: "Cancelled",
    current_department: "CNC",
    __almdinaProductionActionContext: {
        stage: "PST-10",
        canStart: false,
        canHandoff: false,
        canDeliver: false,
        assignmentState: "completed",
        queueState: "completed",
    },
};
const cancelledModel = api.cardViewModel(cancelled);
const cancelledHtml = api.buildCard(cancelled, false);
assert.strictEqual(cancelledModel.state.key, "cancelled");
assert.strictEqual(cancelledModel.state.label, "Cancelled");
assert.strictEqual(cancelledModel.state.icon, "x");
assert.strictEqual(cancelledModel.history, true);
assert.strictEqual(cancelledModel.action, null);
assert(cancelledHtml.includes("dco-mobile-order-card is-cancelled"));
assert(cancelledHtml.includes("dco-card-complete-state"));
assert(cancelledHtml.includes("Cancelled"), "a cancelled order must retain a non-interactive cancelled state");
assert(!cancelledHtml.includes("dco-card-production-action"), "a cancelled order must never render another workflow button");
assert(!cancelledHtml.includes("is-delivered"), "cancelled must not inherit delivered green styling");

assert.strictEqual(api.overviewStageLabel({ status: "At CNC", current_department: "CNC" }), "CNC");
assert.strictEqual(api.overviewStageLabel({ status: "Ready for Delivery" }), "Ready for delivery");
assert.strictEqual(api.overviewStageLabel({ status: "Delivered" }), "Delivered");
assert.strictEqual(api.productionStageLabel({ status: "At CNC", current_department: "CNC" }), "CNC");
assert.strictEqual(api.productionStageLabel({ status: "At Sharyoun", current_department: "شريون" }), "شريون");
assert.strictEqual(api.productionStageLabel({ status: "Ready for Delivery", current_department: "شريون" }), "");
assert.strictEqual(api.productionStageLabel({ status: "Delivered", current_department: "CNC" }), "");

const overviewCnc = {
    ...doc,
    status: "At CNC",
    current_department: "CNC",
    department_status: "بحاجة للعمل",
    __almdinaProductionActionContext: {
        stage: "PST-10",
        canStart: false,
        canHandoff: false,
        canDeliver: false,
        assignmentState: "completed",
        queueState: "completed",
        overview: true,
    },
};
const overviewCncModel = api.cardViewModel(overviewCnc);
const overviewCncHtml = api.buildCard(overviewCnc, false);
assert.strictEqual(overviewCncModel.state.key, "ready");
assert.strictEqual(overviewCncModel.overview, true);
assert.strictEqual(overviewCncModel.stageLabel, "CNC");
assert.strictEqual(overviewCncModel.productionStageLabel, "CNC");
assert(overviewCncHtml.includes("dco-card-stage"));
assert(!overviewCncHtml.includes("dco-mobile-order-card is-completed"));
assert(!overviewCncHtml.includes("Order completed"), "all-orders mobile cards must not treat unassigned work as worker-completed");
assert(overviewCncHtml.includes("dco-card-complete-state"));
assert(overviewCncHtml.includes("CNC"), "the all-orders footer must show the current stage name");
assert(!overviewCncHtml.includes("dco-card-production-action"));

const overviewReadyForDelivery = {
    ...readyForDelivery,
    __almdinaProductionActionContext: {
        ...readyForDelivery.__almdinaProductionActionContext,
        overview: true,
    },
};
const overviewReadyHtml = api.buildCard(overviewReadyForDelivery, false);
assert(overviewReadyHtml.includes("dco-card-complete-state"), "all-orders ready-for-delivery must keep the footer bar");
assert(overviewReadyHtml.includes("Ready for delivery"));
assert(!overviewReadyHtml.includes("dco-card-production-action"), "delivery capability must still come only from the server");

const overviewDelivered = {
    ...delivered,
    __almdinaProductionActionContext: {
        ...delivered.__almdinaProductionActionContext,
        overview: true,
    },
};
const overviewDeliveredHtml = api.buildCard(overviewDelivered, false);
assert(overviewDeliveredHtml.includes("dco-card-complete-state"));
assert(overviewDeliveredHtml.includes("Delivered"));
assert(!overviewDeliveredHtml.includes("dco-card-production-action"));

const overviewAuthorizedDelivery = {
    ...deliveryAuthorized,
    __almdinaProductionActionContext: {
        ...deliveryAuthorized.__almdinaProductionActionContext,
        overview: true,
    },
};
const overviewAuthorizedDeliveryHtml = api.buildCard(overviewAuthorizedDelivery, false);
assert(overviewAuthorizedDeliveryHtml.includes('data-action-kind="deliver"'), "an authorized delivery action must keep the button in all-orders view");
assert(!overviewAuthorizedDeliveryHtml.includes("dco-card-complete-state"), "the action button replaces the stage footer");

const phoneRoot = { getBoundingClientRect: () => ({ width: 340 }) };
assert.strictEqual(api.isPhoneLayout(phoneRoot), true, "a real phone must use order cards");
assert.strictEqual(responsive.usesCardLayout(phoneRoot), true);

context.document.documentElement.clientWidth = 390;
context.window.innerWidth = 390;
context.window.screen.width = 1440;
context.window.screen.height = 900;
coarsePointer = false;
noHover = false;
const narrowViewportRoot = { getBoundingClientRect: () => ({ width: 390 }) };
assert.strictEqual(
    api.isPhoneLayout(narrowViewportRoot),
    true,
    "a phone-sized viewport must use order cards without relying on screen.*"
);

context.document.documentElement.clientWidth = 820;
context.window.innerWidth = 820;
context.window.screen.width = 820;
context.window.screen.height = 1180;
coarsePointer = true;
noHover = true;
const tabletRoot = { getBoundingClientRect: () => ({ width: 820 }) };
assert.strictEqual(responsive.isTabletDevice(tabletRoot), true, "a portrait touch tablet must be detected as a tablet");
assert.strictEqual(api.isPhoneLayout(tabletRoot), true, "a tablet must use order cards");

context.document.documentElement.clientWidth = 1024;
context.window.innerWidth = 1024;
context.window.screen.width = 1366;
context.window.screen.height = 768;
coarsePointer = false;
noHover = false;
const laptopRoot = { getBoundingClientRect: () => ({ width: 1024 }) };
assert.strictEqual(responsive.isTabletDevice(laptopRoot), false, "a laptop must not be treated as a tablet");
assert.strictEqual(api.isPhoneLayout(laptopRoot), false, "a laptop must retain the original list table");

const otherWorker = {
    ...doc,
    current_assignee: "other@example.com",
    __almdinaProductionActionContext: null,
};
assert.strictEqual(api.quickActionContext(otherWorker).canStart, false);
assert(!api.buildCard(otherWorker, false).includes("dco-card-production-action"));

const queueItems = [
    {
        name: "READY-OLD",
        doc: { status: "At CNC", department_status: "بحاجة للعمل" },
        flag: { assignment_state: "assigned", assignment_time: "2026-08-17 08:00:00" },
    },
    {
        name: "COMPLETED-OLD",
        doc: { status: "At CNC", department_status: "مكتمل" },
        flag: { assignment_state: "completed", completion_time: "2026-08-17 11:00:00" },
    },
    {
        name: "READY-DELIVERY-NEW",
        doc: { status: "Ready for Delivery", department_status: "مكتمل" },
        flag: {
            assignment_state: "completed",
            completion_time: "2026-08-17 10:00:00",
            ready_for_delivery_time: "2026-08-17 14:00:00",
        },
    },
    {
        name: "DELIVERED-OLD",
        doc: { status: "Delivered", department_status: "مكتمل", modified: "2026-08-17 15:00:00" },
        flag: { assignment_state: "completed", completion_time: "2026-08-17 13:00:00" },
    },
    {
        name: "READY-NEW",
        doc: { status: "At CNC", department_status: "بحاجة للعمل" },
        flag: { assignment_state: "assigned", assignment_time: "2026-08-17 10:00:00" },
    },
    {
        name: "IN-PROGRESS-OLDER-START",
        doc: { status: "At CNC", department_status: "قيد العمل" },
        flag: {
            assignment_state: "assigned",
            assignment_time: "2026-08-17 09:00:00",
            start_time: "2026-08-17 10:00:00",
        },
    },
    {
        name: "IN-PROGRESS-LATEST-START",
        doc: { status: "At CNC", department_status: "قيد العمل" },
        flag: {
            assignment_state: "assigned",
            assignment_time: "2026-08-17 07:00:00",
            start_time: "2026-08-17 11:00:00",
        },
    },
    {
        name: "COMPLETED-NEW",
        doc: { status: "At CNC", department_status: "مكتمل" },
        flag: { assignment_state: "completed", completion_time: "2026-08-17 12:00:00" },
    },
    {
        name: "READY-DELIVERY-OLD",
        doc: { status: "Ready for Delivery", department_status: "مكتمل" },
        flag: {
            assignment_state: "completed",
            completion_time: "2026-08-17 15:00:00",
            ready_for_delivery_time: "2026-08-17 13:00:00",
        },
    },
    {
        name: "DELIVERED-NEW",
        doc: { status: "Delivered", department_status: "مكتمل", modified: "2026-08-17 16:00:00" },
        flag: { assignment_state: "completed", completion_time: "2026-08-17 14:00:00" },
    },
];
assert.deepStrictEqual(
    Array.from(api.sortPersonalQueueItems(queueItems), item => item.name),
    [
        "IN-PROGRESS-LATEST-START",
        "IN-PROGRESS-OLDER-START",
        "READY-OLD",
        "READY-NEW",
        "READY-DELIVERY-NEW",
        "READY-DELIVERY-OLD",
        "COMPLETED-NEW",
        "COMPLETED-OLD",
        "DELIVERED-NEW",
        "DELIVERED-OLD",
    ],
    "mobile worker queue must use actual start time and final order completion time"
);

const desktopQueueItems = [
    {
        name: "READY",
        doc: { status: "At CNC", department_status: "بحاجة للعمل" },
        flag: { assignment_state: "assigned", assignment_time: "2026-08-17 09:00:00" },
    },
    {
        name: "IN-PROGRESS",
        doc: { status: "At CNC", department_status: "قيد العمل" },
        flag: { assignment_state: "assigned", assignment_time: "2026-08-17 08:00:00" },
    },
    {
        name: "READY-DELIVERY",
        doc: { status: "Ready for Delivery", department_status: "مكتمل" },
        flag: { assignment_state: "completed", completion_time: "2026-08-17 12:00:00" },
    },
    {
        name: "COMPLETED",
        doc: { status: "Completed", department_status: "مكتمل" },
        flag: { assignment_state: "completed", completion_time: "2026-08-17 11:00:00" },
    },
    {
        name: "DELIVERED",
        doc: { status: "Delivered", department_status: "مكتمل", modified: "2026-08-17 16:00:00" },
        flag: { assignment_state: "completed", completion_time: "2026-08-17 13:00:00" },
    },
];
assert.deepStrictEqual(
    Array.from(api.sortDesktopQueueItems(desktopQueueItems), item => item.name),
    ["IN-PROGRESS", "READY", "DELIVERED", "READY-DELIVERY", "COMPLETED"],
    "desktop table must preserve the legacy three-group ordering with all completed assignments newest-first"
);
assert(source.includes('const mobileLayout = root.classList.contains("dco-order-card-layout")'));
assert(source.includes("? sortPersonalQueueItems(queueItems)"));
assert(source.includes(": sortDesktopQueueItems(queueItems);"));
assert(source.includes("if (isOverviewDefaultSortActive(listview))"));
assert(source.includes("reorderOverviewListRows(listview, result);"));
assert(source.includes("installOverviewDefaultSort(listview)"));
assert(!source.includes("? sortOverviewListItems(queueItems)"));

assert.strictEqual(
    api.personalQueueState({ status: "At CNC", department_status: "قيد العمل" }, { assignment_state: "assigned" }),
    "in_progress"
);
assert.strictEqual(
    api.personalQueueState({ status: "At CNC", department_status: "بحاجة للعمل" }, { assignment_state: "assigned" }),
    "ready"
);
assert.strictEqual(
    api.personalQueueState({ status: "Ready for Delivery", department_status: "مكتمل" }, { assignment_state: "completed" }),
    "ready_for_delivery",
    "ready for delivery must be a first-class actionable queue state"
);
assert.strictEqual(
    api.personalQueueState({ status: "At CNC", department_status: "قيد العمل" }, { assignment_state: "completed" }),
    "completed",
    "completion must remain authoritative over stale display status"
);
assert.strictEqual(
    api.personalQueueState({ status: "Delivered", department_status: "مكتمل" }, { assignment_state: "completed" }),
    "delivered"
);

const overviewQueueItems = [
    {
        name: "DCO-DELIVERED-NEW",
        doc: { status: "Delivered", modified: "2026-09-02 11:00:00" },
        flag: {},
    },
    {
        name: "DCO-ACTIVE-OLD",
        doc: { status: "At CNC", modified: "2026-08-01 08:00:00" },
        flag: {},
    },
    {
        name: "DCO-READY",
        doc: { status: "Ready for Delivery", modified: "2026-09-01 09:00:00" },
        flag: {},
    },
    {
        name: "DCO-DELIVERED-OLD",
        doc: { status: "Delivered", modified: "2026-07-01 07:00:00" },
        flag: {},
    },
    {
        name: "DCO-CANCELLED",
        doc: { status: "Cancelled", modified: "2026-09-02 10:00:00" },
        flag: {},
    },
];
assert.deepStrictEqual(
    Array.from(api.sortOverviewListItems(overviewQueueItems), item => item.name),
    [
        "DCO-CANCELLED",
        "DCO-READY",
        "DCO-ACTIVE-OLD",
        "DCO-DELIVERED-NEW",
        "DCO-DELIVERED-OLD",
    ],
    "all-orders default sort must keep delivered rows last while remaining rows stay newest-first by modified"
);
assert.deepStrictEqual(
    Array.from(api.sortOverviewListItems(overviewQueueItems, "asc"), item => item.name),
    [
        "DCO-ACTIVE-OLD",
        "DCO-READY",
        "DCO-CANCELLED",
        "DCO-DELIVERED-OLD",
        "DCO-DELIVERED-NEW",
    ],
    "the extra default option may reverse its own time direction without changing Frappe built-in sorts"
);
assert.strictEqual(api.overviewListState({ status: "Delivered" }), "delivered");
assert.strictEqual(api.overviewListState({ current_department: "تم التسليم" }), "delivered");
assert.strictEqual(api.overviewListState({ status: "Ready for Delivery" }), "active");
assert.strictEqual(api.overviewListState({ status: "Cancelled" }), "active");
assert.strictEqual(typeof api.overviewListOrderBy, "undefined");
assert(!source.includes("IN ('Delivered')"));
assert(!source.includes("args.order_by = overviewListOrderBy"));
assert.strictEqual(api.overviewDefaultSortField, "__dco_default_sort");
assert.strictEqual(api.overviewDefaultSortLabel, "Default sort");
assert.strictEqual(
    api.overviewDefaultSortSql(),
    "`tabDoor Cutting Order`.`modified` desc"
);
assert.strictEqual(
    api.overviewDefaultSortSql("asc"),
    "`tabDoor Cutting Order`.`modified` asc"
);

const overviewSortStore = {
    data: {},
    getItem(key) {
        return Object.prototype.hasOwnProperty.call(this.data, key) ? this.data[key] : null;
    },
    setItem(key, value) {
        this.data[key] = String(value);
    },
};
assert.strictEqual(api.shouldSelectOverviewDefaultSort("", overviewSortStore), true);
assert.strictEqual(api.shouldSelectOverviewDefaultSort(api.overviewDefaultSortField, overviewSortStore), true);
assert.strictEqual(api.shouldSelectOverviewDefaultSort("modified", overviewSortStore), true);
assert.strictEqual(api.shouldSelectOverviewDefaultSort("name", overviewSortStore), false);
overviewSortStore.setItem(api.overviewDefaultSortMigrationKey, "1");
assert.strictEqual(api.shouldSelectOverviewDefaultSort("modified", overviewSortStore), false);
assert.strictEqual(api.shouldSelectOverviewDefaultSort("name", overviewSortStore), false);

assert.strictEqual(api.usesOverviewDeliveredLastSort(), false);
assert.strictEqual(
    api.isOverviewDefaultSortActive({
        sort_selector: { sort_by: api.overviewDefaultSortField },
    }),
    false,
    "workers must not activate the overview default sort"
);
context.frappe.session.user = "Administrator";
assert.strictEqual(api.usesOverviewDeliveredLastSort(), true);
assert.strictEqual(
    api.isOverviewDefaultSortActive({
        sort_selector: { sort_by: api.overviewDefaultSortField },
    }),
    true
);
assert.strictEqual(
    api.isOverviewDefaultSortActive({
        sort_by: "name",
        sort_selector: { sort_by: "name", sort_order: "desc" },
    }),
    false,
    "built-in descending sort must not reuse delivered-last reordering"
);
assert.strictEqual(
    api.isOverviewDefaultSortActive({
        sort_by: "modified",
        sort_selector: { sort_by: "modified", sort_order: "desc" },
    }),
    false
);
context.frappe.session.user = "manager@example.com";
context.window.AlmdinaPermissions = {
    can(capability) { return capability === "view_all_orders"; },
};
assert.strictEqual(api.usesOverviewDeliveredLastSort(), true);
context.window.AlmdinaPermissions = {
    can() { return false; },
};
assert.strictEqual(api.usesOverviewDeliveredLastSort(), false);
context.frappe.session.user = "cutting@example.com";
context.window.AlmdinaPermissions = undefined;

const memoryStorage = {
    data: {},
    getItem(key) {
        return Object.prototype.hasOwnProperty.call(this.data, key) ? this.data[key] : null;
    },
    setItem(key, value) {
        this.data[key] = String(value);
    },
    clear() {
        this.data = {};
    },
};
context.window.localStorage = memoryStorage;

function mockSortSelector(sortBy) {
    return {
        sort_by: sortBy,
        sort_order: "desc",
        args: {
            sort_by: sortBy,
            sort_order: "desc",
            options: [
                { fieldname: "modified", label: "Last Updated" },
                { fieldname: "name", label: "ID" },
            ],
        },
        labels: {},
        make() {
            this.made = (this.made || 0) + 1;
        },
        set_value(nextSortBy, nextSortOrder) {
            this.sort_by = nextSortBy;
            this.sort_order = nextSortOrder;
        },
        get_sql_string() {
            return "`tabDoor Cutting Order`.`" + this.sort_by + "` " + this.sort_order;
        },
    };
}

context.frappe.session.user = "Administrator";
const defaultSelector = mockSortSelector("modified");
const defaultListview = {
    sort_by: "modified",
    sort_order: "desc",
    sort_selector: defaultSelector,
};
api.installOverviewDefaultSort(defaultListview);
assert.strictEqual(defaultSelector.sort_by, api.overviewDefaultSortField);
assert.strictEqual(
    defaultListview.sort_by,
    "modified",
    "installing the extra option must not rewrite Frappe ListView's native sort state"
);
assert.strictEqual(defaultSelector.get_sql_string(), api.overviewDefaultSortSql());
assert.strictEqual(defaultSelector.args.options[0].fieldname, api.overviewDefaultSortField);
assert.strictEqual(defaultSelector.args.options[0].label, api.overviewDefaultSortLabel);
assert.strictEqual(api.isOverviewDefaultSortActive(defaultListview), true);
assert.strictEqual(memoryStorage.getItem(api.overviewDefaultSortMigrationKey), "1");
api.installOverviewDefaultSort(defaultListview);
assert.strictEqual(
    defaultSelector.args.options.filter(option => option.fieldname === api.overviewDefaultSortField).length,
    1,
    "default sort option must be injected once"
);

defaultSelector.sort_by = "name";
defaultSelector.sort_order = "desc";
defaultListview.sort_by = "name";
assert.strictEqual(api.isOverviewDefaultSortActive(defaultListview), false);
assert.strictEqual(
    defaultSelector.get_sql_string(),
    "`tabDoor Cutting Order`.`name` desc",
    "built-in descending SQL must stay native after leaving the default option"
);

memoryStorage.clear();
memoryStorage.setItem(api.overviewDefaultSortMigrationKey, "1");
const lastUpdatedSelector = mockSortSelector("modified");
const lastUpdatedListview = {
    sort_by: "modified",
    sort_order: "desc",
    sort_selector: lastUpdatedSelector,
};
api.installOverviewDefaultSort(lastUpdatedListview);
assert.strictEqual(
    lastUpdatedSelector.sort_by,
    "modified",
    "explicit Last Updated must persist after the one-time default migration"
);
assert.strictEqual(api.isOverviewDefaultSortActive(lastUpdatedListview), false);

const nameSelector = mockSortSelector("name");
const nameListview = {
    sort_by: "name",
    sort_order: "desc",
    sort_selector: nameSelector,
};
api.installOverviewDefaultSort(nameListview);
assert.strictEqual(nameSelector.sort_by, "name");
assert.strictEqual(nameSelector.args.options[0].fieldname, api.overviewDefaultSortField);
assert.strictEqual(api.isOverviewDefaultSortActive(nameListview), false);

function frappeLikeSortSelector(sortBy) {
    const button = {
        attrs: { "data-value": "desc" },
        length: 1,
        attr(name, value) {
            if (arguments.length < 2) return this.attrs[name];
            this.attrs[name] = value;
            return this;
        },
        find() {
            return { length: 1, html() {} };
        },
    };
    const selector = {
        sort_by: sortBy,
        sort_order: "desc",
        args: {
            sort_by: sortBy,
            sort_order: "desc",
            options: [
                { fieldname: "modified", label: "Last Updated" },
                { fieldname: "name", label: "ID" },
            ],
        },
        labels: {},
        wrapper: {
            find(selectorName) {
                if (selectorName === ".btn-order") return button;
                return { length: 1, html() {}, attr() { return this; } };
            },
        },
        make() {
            this.made = (this.made || 0) + 1;
        },
        set_value(nextSortBy, nextSortOrder) {
            if (this.sort_by !== nextSortBy) this.sort_by = nextSortBy;
            if (this.sort_order !== nextSortOrder) {
                this.sort_order = nextSortOrder;
                button.attr("data-value", nextSortOrder);
            }
        },
        get_sql_string() {
            return "`tabDoor Cutting Order`.`" + this.sort_by + "` " + this.sort_order;
        },
        orderButton() {
            return button;
        },
    };
    selector.onchange = function onSortChange(sortBy, sortOrder) {
        if (!selector.listview) return;
        selector.listview.sort_by = sortBy;
        selector.listview.sort_order = sortOrder;
    };
    return selector;
}

memoryStorage.clear();
const toggleSelector = frappeLikeSortSelector("modified");
const toggleListview = {
    sort_by: "modified",
    sort_order: "desc",
    sort_selector: toggleSelector,
};
toggleSelector.listview = toggleListview;
const nativeSetValue = toggleSelector.set_value;
const nativeOnchange = toggleSelector.onchange;
api.installOverviewDefaultSort(toggleListview);
assert.strictEqual(toggleSelector.sort_by, api.overviewDefaultSortField);
assert.strictEqual(
    toggleSelector.set_value,
    nativeSetValue,
    "the extra option must not wrap or replace Frappe's native set_value"
);
assert.strictEqual(
    toggleSelector.onchange,
    nativeOnchange,
    "the extra option must not wrap or replace Frappe's native onchange"
);

toggleSelector.set_value(api.overviewDefaultSortField, "asc");
toggleSelector.onchange(toggleSelector.sort_by, toggleSelector.sort_order);
assert.strictEqual(toggleSelector.sort_order, "asc");
assert.strictEqual(toggleListview.sort_order, "asc");
assert.strictEqual(toggleSelector.orderButton().attr("data-value"), "asc");
assert.strictEqual(
    toggleSelector.get_sql_string(),
    "`tabDoor Cutting Order`.`modified` asc",
    "only the synthetic default option may translate to its custom SQL"
);

toggleSelector.set_value("name", toggleSelector.sort_order);
toggleSelector.onchange(toggleSelector.sort_by, toggleSelector.sort_order);
assert.strictEqual(toggleSelector.sort_by, "name");
assert.strictEqual(toggleSelector.orderButton().attr("data-value"), "asc");
assert.strictEqual(
    toggleSelector.get_sql_string(),
    "`tabDoor Cutting Order`.`name` asc",
    "Frappe ID sort SQL must remain exactly native"
);

toggleSelector.set_value(toggleSelector.sort_by, "desc");
toggleSelector.onchange(toggleSelector.sort_by, toggleSelector.sort_order);
assert.strictEqual(toggleSelector.sort_order, "desc");
assert.strictEqual(toggleListview.sort_order, "desc");
assert.strictEqual(toggleSelector.orderButton().attr("data-value"), "desc");
assert.strictEqual(
    toggleSelector.get_sql_string(),
    "`tabDoor Cutting Order`.`name` desc",
    "Frappe ascending/descending behavior must remain native"
);

context.frappe.session.user = "cutting@example.com";
context.window.AlmdinaPermissions = undefined;

assert.strictEqual(
    api.desktopDeliveryRowState({ status: "Ready for Delivery" }),
    "ready_for_delivery"
);
assert.strictEqual(api.desktopDeliveryRowState({ status: "Delivered" }), "delivered");
assert.strictEqual(api.desktopDeliveryRowState({ status: "Cancelled" }), "cancelled");
assert.strictEqual(
    api.desktopDeliveryRowState({ status: "Cancelled", current_department: "تم التسليم" }),
    "cancelled"
);
assert.strictEqual(api.desktopDeliveryRowState({ status: "At CNC" }), "");
assert.strictEqual(api.desktopDeliveryRowState({ status: "Completed" }), "");
assert.strictEqual(
    api.desktopDeliveryRowState({ current_department: "جاهز للتسليم" }),
    "ready_for_delivery"
);
assert.strictEqual(
    api.desktopDeliveryRowState({ current_department: "تم التسليم" }),
    "delivered"
);

function mockClassList(initial = []) {
    const classes = new Set(initial);
    return {
        contains: name => classes.has(name),
        add(...names) { names.forEach(name => classes.add(name)); },
        remove(...names) { names.forEach(name => classes.delete(name)); },
        toggle(name, force) {
            const shouldHave = force === undefined ? !classes.has(name) : Boolean(force);
            if (shouldHave) classes.add(name);
            else classes.delete(name);
            return shouldHave;
        },
    };
}

function mockRow(name, extraClasses = []) {
    return {
        classList: mockClassList(["list-row-container", ...extraClasses]),
        dataset: { name },
        children: [],
        querySelector(selector) {
            if (selector === "[data-name]") return { dataset: { name } };
            if (selector === "a[href*='/door-cutting-order/']") return null;
            if (selector === ".dco-mobile-order-card") return null;
            return null;
        },
    };
}

function mockListview(rows, { cardLayout = false } = {}) {
    const result = {
        querySelectorAll(selector) {
            return selector === ".list-row-container" ? rows : [];
        },
    };
    const root = {
        nodeType: 1,
        classList: mockClassList(cardLayout ? ["dco-order-list", "dco-order-card-layout"] : ["dco-order-list"]),
        querySelector(selector) {
            return selector === ".result" ? result : null;
        },
    };
    return {
        page: { wrapper: root },
        data: [
            { name: "DCO-READY", status: "Ready for Delivery" },
            { name: "DCO-DELIVERED", status: "Delivered" },
            { name: "DCO-CANCELLED", status: "Cancelled" },
            { name: "DCO-PROD", status: "At CNC" },
        ],
        _root: root,
    };
}

const readyRow = mockRow("DCO-READY", ["dco-list-row-completed"]);
const deliveredRow = mockRow("DCO-DELIVERED");
const cancelledRow = mockRow("DCO-CANCELLED", ["dco-list-row-completed"]);
const productionRow = mockRow("DCO-PROD");
const desktopList = mockListview([readyRow, deliveredRow, cancelledRow, productionRow]);
api.applyDesktopDeliveryRowColors(desktopList);
assert(
    readyRow.classList.contains("dco-list-row-ready-for-delivery"),
    "desktop ready-for-delivery rows must use the light-green delivery class"
);
assert(
    !readyRow.classList.contains("dco-list-row-completed"),
    "desktop ready-for-delivery must not keep worker-completed green"
);
assert(
    deliveredRow.classList.contains("dco-list-row-delivered"),
    "desktop delivered rows must use the dark-green delivery class"
);
assert(
    cancelledRow.classList.contains("dco-list-row-cancelled"),
    "desktop cancelled rows must use the red cancelled class"
);
assert(
    !cancelledRow.classList.contains("dco-list-row-completed"),
    "desktop cancelled must not keep worker-completed green"
);
assert(!cancelledRow.classList.contains("dco-list-row-delivered"));

assert.equal(api.shouldHidePersonalHistoryRow("completed", false), true);
assert.equal(api.shouldHidePersonalHistoryRow("delivered", false), true);
assert.equal(api.shouldHidePersonalHistoryRow("ready", false), false);
assert.equal(api.shouldHidePersonalHistoryRow("ready_for_delivery", false), true);
assert.equal(api.shouldHidePersonalHistoryRow("ready_for_delivery", true), false);
assert.equal(api.shouldHidePersonalHistoryRow("completed", true), false);
assert.equal(api.canViewPersonalHistory({ can_view_history: false }), false);
assert.equal(api.canViewPersonalHistory({ can_view_history: true }), true);

const handedOffRow = mockRow("DCO-HANDED-OFF");
const assignedRow = mockRow("DCO-ASSIGNED");
const historyList = mockListview([assignedRow, handedOffRow]);
historyList.data = [
    { name: "DCO-ASSIGNED", status: "At CNC", department_status: "قيد العمل" },
    { name: "DCO-HANDED-OFF", status: "At CNC", department_status: "مكتمل" },
];
historyList._root.querySelectorAll = selector => (
    selector === ".list-row-container" ? [assignedRow, handedOffRow] : []
);
historyList._root.querySelector(".result").appendChild = () => {};
api.applyOperationalRolePresentation(historyList, {
    personal_view: true,
    can_view_history: false,
    orders: {
        "DCO-ASSIGNED": { assignment_state: "assigned" },
        "DCO-HANDED-OFF": { assignment_state: "completed" },
    },
});
assert(
    handedOffRow.classList.contains("dco-list-row-history-hidden"),
    "handed-off work must leave the personal queue without completed-history permission"
);
assert(
    !handedOffRow.classList.contains("dco-list-row-completed"),
    "hidden history must not keep the completed green style"
);
assert(!assignedRow.classList.contains("dco-list-row-history-hidden"));
assert(!assignedRow.classList.contains("dco-list-row-completed"));

api.applyOperationalRolePresentation(historyList, {
    personal_view: true,
    can_view_history: true,
    orders: {
        "DCO-ASSIGNED": { assignment_state: "assigned" },
        "DCO-HANDED-OFF": { assignment_state: "completed" },
    },
});
assert(!handedOffRow.classList.contains("dco-list-row-history-hidden"));
assert(
    handedOffRow.classList.contains("dco-list-row-completed"),
    "completed history remains green only when the actor may see finished orders"
);

const lastStageRow = mockRow("DCO-LAST-STAGE", ["dco-list-row-ready-for-delivery"]);
const lastStageAssignedRow = mockRow("DCO-LAST-ASSIGNED");
const lastStageList = mockListview([lastStageAssignedRow, lastStageRow]);
lastStageList.data = [
    { name: "DCO-LAST-ASSIGNED", status: "At Sanding", department_status: "قيد العمل" },
    { name: "DCO-LAST-STAGE", status: "Ready for Delivery", department_status: "مكتمل" },
];
lastStageList._root.querySelectorAll = selector => (
    selector === ".list-row-container" ? [lastStageAssignedRow, lastStageRow] : []
);
lastStageList._root.querySelector(".result").appendChild = () => {};
api.applyOperationalRolePresentation(lastStageList, {
    personal_view: true,
    can_view_history: false,
    orders: {
        "DCO-LAST-ASSIGNED": { assignment_state: "assigned" },
        "DCO-LAST-STAGE": { assignment_state: "completed", ready_for_delivery: true },
    },
});
assert(
    lastStageRow.classList.contains("dco-list-row-history-hidden"),
    "last-stage ready-for-delivery must leave the personal queue without completed-history permission"
);
assert(
    !lastStageRow.classList.contains("dco-list-row-ready-for-delivery"),
    "hidden last-stage leftover must not keep ready-for-delivery green"
);
assert(!lastStageAssignedRow.classList.contains("dco-list-row-history-hidden"));

api.applyOperationalRolePresentation(lastStageList, {
    personal_view: true,
    can_view_history: true,
    orders: {
        "DCO-LAST-ASSIGNED": { assignment_state: "assigned" },
        "DCO-LAST-STAGE": { assignment_state: "completed", ready_for_delivery: true },
    },
});
assert(!lastStageRow.classList.contains("dco-list-row-history-hidden"));
assert(
    lastStageRow.classList.contains("dco-list-row-ready-for-delivery"),
    "ready-for-delivery remains visible in the personal queue when history is granted"
);

api.applyOperationalRolePresentation(lastStageList, {
    personal_view: false,
    can_view_history: false,
    orders: {
        "DCO-LAST-ASSIGNED": { assignment_state: "assigned" },
        "DCO-LAST-STAGE": { assignment_state: "completed", ready_for_delivery: true },
    },
});
assert(
    !lastStageRow.classList.contains("dco-list-row-history-hidden"),
    "overview/delivery lists must keep ready-for-delivery rows without history permission"
);
assert(lastStageRow.classList.contains("dco-list-row-ready-for-delivery"));
assert(!productionRow.classList.contains("dco-list-row-ready-for-delivery"));
assert(!productionRow.classList.contains("dco-list-row-delivered"));
assert(!productionRow.classList.contains("dco-list-row-cancelled"));

readyRow.classList.add("dco-list-row-ready-for-delivery");
deliveredRow.classList.add("dco-list-row-delivered");
cancelledRow.classList.add("dco-list-row-cancelled");
const mobileList = mockListview([readyRow, deliveredRow, cancelledRow, productionRow], { cardLayout: true });
api.applyDesktopDeliveryRowColors(mobileList);
assert(
    !readyRow.classList.contains("dco-list-row-ready-for-delivery"),
    "mobile card layout must not receive desktop delivery row colors"
);
assert(
    !deliveredRow.classList.contains("dco-list-row-delivered"),
    "mobile card layout must not receive desktop delivered row colors"
);
assert(
    !cancelledRow.classList.contains("dco-list-row-cancelled"),
    "mobile card layout must not receive desktop cancelled row colors"
);

const desktopCssSource = fs.readFileSync(
    "almdina_erp/public/css/door_cutting_order_responsive.css",
    "utf8"
);
assert(
    desktopCssSource.includes(".dco-order-list:not(.dco-order-card-layout) .list-row-container.dco-list-row-ready-for-delivery"),
    "ready-for-delivery green is a desktop table style"
);
assert(
    desktopCssSource.includes(".dco-order-list:not(.dco-order-card-layout) .list-row-container.dco-list-row-delivered"),
    "delivered dark green is a desktop table style"
);
assert(
    desktopCssSource.includes(".dco-order-list:not(.dco-order-card-layout) .list-row-container.dco-list-row-cancelled"),
    "cancelled red is a desktop table style"
);
assert(desktopCssSource.includes(".list-row-container.dco-list-row-ready-for-delivery .level-right"));
assert(desktopCssSource.includes(".list-row-container.dco-list-row-delivered .level-right"));
assert(desktopCssSource.includes(".list-row-container.dco-list-row-cancelled .level-right"));
assert(desktopCssSource.includes("background: color-mix(in srgb, #16a34a 8%, var(--alm-card, #ffffff)) !important;"));
assert(desktopCssSource.includes("background: color-mix(in srgb, #047857 22%, var(--alm-card, #ffffff)) !important;"));
assert(desktopCssSource.includes("background: color-mix(in srgb, #b91c1c 18%, var(--alm-card, #ffffff)) !important;"));
assert(desktopCssSource.includes("border-color: #16a34a !important;"));
assert(desktopCssSource.includes("border-color: #047857 !important;"));
assert(desktopCssSource.includes("border-color: #b91c1c !important;"));
assert(!desktopCssSource.includes("background: #ecfdf3 !important;"));
assert(!desktopCssSource.includes("background: #a7f3d0 !important;"));
assert(!desktopCssSource.includes("background: #fecaca !important;"));

assert(cssSource.includes(".dco-card-header-meta"));
assert(cssSource.includes(".dco-card-stage"));
assert(cssSource.includes("#2563eb"), "ready/start must use the agreed blue identity");
assert(cssSource.includes("#f59e0b"), "in-progress/finish must use the agreed orange identity");
assert(cssSource.includes("#7c3aed"), "ready-for-delivery/deliver must use the agreed purple identity");
assert(cssSource.includes("#16a34a"), "completed must use the agreed green identity");
assert(cssSource.includes("#047857"), "delivered must use the agreed dark-green identity");
assert(cssSource.includes("#b91c1c"), "cancelled must use the agreed red identity");
assert(cssSource.includes(".is-ready-for-delivery"));
assert(cssSource.includes(".is-delivered"));
assert(cssSource.includes(".is-cancelled"));
assert(cssSource.includes(".is-deliver"));
assert(!source.includes("frappe.get_roles"), "mobile list presentation must remain capability-driven, never role-name-driven");

function hostOptions(options) {
    return JSON.parse(JSON.stringify(options));
}

const statusConfig = api.statusFilterConfig();
assert.strictEqual(statusConfig.fieldtype, "Select");
assert.strictEqual(statusConfig.fieldname, "status");
assert.strictEqual(statusConfig.condition, "=");
assert.strictEqual(statusConfig.label, "Status");
const statusOptions = api.statusFilterOptions();
assert.strictEqual(statusOptions[0].value, "");
assert.strictEqual(statusOptions[0].label, "All statuses");
assert.deepStrictEqual(
    hostOptions(statusOptions.slice(1)),
    [
        { value: "Draft", label: "Draft" },
        { value: "Delivered", label: "Delivered" },
        { value: "Cancelled", label: "Cancelled" },
    ]
);

const assigneeConfig = api.assigneeFilterConfig();
assert.strictEqual(assigneeConfig.fieldtype, "Select");
assert.strictEqual(assigneeConfig.fieldname, "current_assignee");
assert.strictEqual(assigneeConfig.condition, "=");
assert.strictEqual(assigneeConfig.label, "Current worker");
assert.deepStrictEqual(hostOptions(api.assigneeFilterOptions()), [
    { value: "", label: "All workers" },
]);

assert.deepStrictEqual(
    hostOptions(api.uniqueStatusOptions([
        { value: "الرسم", label: "الرسم" },
        { value: "الرسم", label: "اسم مكرر" },
        { value: "CNC", label: "CNC" },
        { value: "التغليف", label: "التغليف" },
    ])),
    [
        { value: "الرسم", label: "الرسم" },
        { value: "CNC", label: "CNC" },
        { value: "التغليف", label: "التغليف" },
    ]
);

const listSettings = context.frappe.listview_settings["Door Cutting Order"];
assert(Array.isArray(listSettings.custom_filter_configs));
assert.strictEqual(listSettings.custom_filter_configs[0].fieldname, "status");
assert.strictEqual(listSettings.custom_filter_configs[1].fieldname, "current_assignee");
assert.deepStrictEqual(
    hostOptions(listSettings.custom_filter_configs.map(config => config.fieldname)),
    ["status", "current_assignee", "price_approval_status"]
);
vm.runInContext(source, context);
assert.deepStrictEqual(
    hostOptions(context.frappe.listview_settings["Door Cutting Order"].custom_filter_configs.map(config => config.fieldname)),
    ["status", "current_assignee", "price_approval_status"],
    "re-evaluating the list script must not duplicate custom filters"
);

api.applyLoadedStatusFilterOptions({
    page: { fields_dict: { status: { df: {}, get_value() { return ""; } } } },
}, [
    { value: "Draft", label: "Draft" },
    { value: "الرسم", label: "الرسم" },
    { value: "CNC", label: "CNC" },
    { value: "التغليف", label: "التغليف" },
    { value: "Delivered", label: "Delivered" },
    { value: "Cancelled", label: "Cancelled" },
]);
assert(api.statusFilterOptions().some(option => option.value === "التغليف" && option.label === "التغليف"));
api.applyLoadedAssigneeFilterOptions({
    page: { fields_dict: { current_assignee: { df: {}, get_value() { return ""; } } } },
}, [
    { value: "worker-a@example.com", label: "أحمد" },
    { value: "worker-b@example.com", label: "باسم" },
]);
assert.deepStrictEqual(hostOptions(api.assigneeFilterOptions()), [
    { value: "", label: "All workers" },
    { value: "worker-a@example.com", label: "أحمد" },
    { value: "worker-b@example.com", label: "باسم" },
]);
assert(!source.includes("STAGE_BY_DEPARTMENT"));
assert(!source.includes("current_production_stage.stage_type"));
assert(!source.includes("كل الأقسام"));
assert(source.includes("get_status_filter_options"));
assert(source.includes("get_assignee_filter_options"));

function mockFilterNode(className = "") {
    const node = {
        nodeType: 1,
        className,
        children: [],
        parentNode: null,
        nextSibling: null,
        attributes: {},
        dataset: {},
        setAttribute(name, value) {
            node.attributes[name] = String(value);
            if (name.startsWith("data-")) {
                const key = name.slice(5).replace(/-([a-z])/g, (_match, letter) => letter.toUpperCase());
                node.dataset[key] = String(value);
            }
        },
        getAttribute(name) {
            return Object.prototype.hasOwnProperty.call(node.attributes, name)
                ? node.attributes[name]
                : null;
        },
        hasAttribute(name) {
            return Object.prototype.hasOwnProperty.call(node.attributes, name);
        },
        removeAttribute(name) {
            delete node.attributes[name];
            if (name.startsWith("data-")) {
                const key = name.slice(5).replace(/-([a-z])/g, (_match, letter) => letter.toUpperCase());
                delete node.dataset[key];
            }
        },
        classList: {
            contains(name) {
                return String(node.className || "").split(/\s+/).includes(name);
            },
            add(name) {
                const names = new Set(String(node.className || "").split(/\s+/).filter(Boolean));
                names.add(name);
                node.className = [...names].join(" ");
            },
            toggle(name, force) {
                const enabled = force === undefined ? !this.contains(name) : Boolean(force);
                if (enabled) this.add(name);
                else {
                    const names = new Set(String(node.className || "").split(/\s+/).filter(Boolean));
                    names.delete(name);
                    node.className = [...names].join(" ");
                }
                return enabled;
            },
        },
        getBoundingClientRect() {
            return { width: Number(context.window.innerWidth) };
        },
        querySelector(selector) {
            return findFilterNodes(node, selector)[0] || null;
        },
        querySelectorAll(selector) {
            return findFilterNodes(node, selector);
        },
        appendChild(child) {
            if (child.parentNode) child.parentNode.removeChild(child);
            child.parentNode = node;
            node.children.push(child);
            syncFilterSiblings(node);
            return child;
        },
        insertBefore(child, ref) {
            if (child.parentNode) child.parentNode.removeChild(child);
            child.parentNode = node;
            const idx = ref ? node.children.indexOf(ref) : -1;
            if (idx < 0) node.children.push(child);
            else node.children.splice(idx, 0, child);
            syncFilterSiblings(node);
            return child;
        },
        removeChild(child) {
            const idx = node.children.indexOf(child);
            if (idx >= 0) node.children.splice(idx, 1);
            child.parentNode = null;
            syncFilterSiblings(node);
            return child;
        },
    };
    return node;
}

function syncFilterSiblings(parent) {
    parent.children.forEach((child, index) => {
        child.nextSibling = parent.children[index + 1] || null;
    });
}

function findFilterNodes(node, selector) {
    const wanted = String(selector || "").replace(/^\./, "");
    const found = [];
    node.children.forEach(child => {
        if (child.classList.contains(wanted)) found.push(child);
        found.push(...findFilterNodes(child, selector));
    });
    return found;
}

context.document.createElement = function createElement() {
    return mockFilterNode();
};

function setFilterViewport(width, height) {
    context.window.innerWidth = width;
    context.window.screen.width = width;
    context.window.screen.height = height;
    context.document.documentElement.clientWidth = width;
}

const filterRoot = mockFilterNode("dco-order-list");
const pageForm = mockFilterNode("page-form");
const standardSection = mockFilterNode("standard-filter-section flex");
const filterSection = mockFilterNode("filter-section flex");
const filterSelector = mockFilterNode("filter-selector");
const statusWrapper = mockFilterNode("frappe-control");
const assigneeWrapper = mockFilterNode("frappe-control");
filterRoot.appendChild(pageForm);
pageForm.appendChild(standardSection);
pageForm.appendChild(filterSection);
filterSection.appendChild(filterSelector);
standardSection.appendChild(statusWrapper);
standardSection.appendChild(assigneeWrapper);

const statusListview = {
    page: {
        wrapper: filterRoot,
        fields_dict: {
            status: { wrapper: statusWrapper },
            current_assignee: { wrapper: assigneeWrapper },
        },
    },
};

function assertBesideFrappeFilter(message) {
    const slot = filterRoot.querySelector(".dco-status-filter-slot");
    assert(slot, message);
    assert.strictEqual(statusWrapper.parentNode, slot);
    assert.strictEqual(assigneeWrapper.parentNode, slot);
    assert.deepStrictEqual(slot.children, [statusWrapper, assigneeWrapper]);
    assert.strictEqual(slot.parentNode, filterSection);
    assert.strictEqual(filterSelector.nextSibling, slot);
}

setFilterViewport(390, 844);
assert.strictEqual(api.reconcileStatusFilterLayout(statusListview), true);
assertBesideFrappeFilter("card layout must place status then current worker beside Frappe's filter button");
assert.strictEqual(api.reconcileStatusFilterLayout(statusListview), true);
assert.strictEqual(filterRoot.querySelectorAll(".dco-status-filter-slot").length, 1);

setFilterViewport(1440, 900);
assert.strictEqual(api.reconcileStatusFilterLayout(statusListview), true);
assertBesideFrappeFilter("desktop must also place status then current worker beside Frappe's filter button");
assert.strictEqual(standardSection.children.filter(child => child === statusWrapper).length, 0);
assert.strictEqual(standardSection.children.filter(child => child === assigneeWrapper).length, 0);

statusWrapper.setAttribute("data-fieldname", "status");
assigneeWrapper.setAttribute("data-fieldname", "current_assignee");
const priceWrapper = mockFilterNode("form-group frappe-control");
priceWrapper.setAttribute("data-fieldname", "price_approval_status");
standardSection.appendChild(priceWrapper);
statusListview.page.fields_dict.price_approval_status = { wrapper: priceWrapper };
const orphanStatus = mockFilterNode("form-group frappe-control");
const orphanAssignee = mockFilterNode("form-group frappe-control");
const orphanPrice = mockFilterNode("form-group frappe-control");
orphanStatus.setAttribute("data-fieldname", "status");
orphanAssignee.setAttribute("data-fieldname", "current_assignee");
orphanPrice.setAttribute("data-fieldname", "price_approval_status");
standardSection.appendChild(orphanStatus);
standardSection.appendChild(orphanAssignee);
standardSection.appendChild(orphanPrice);
assert.strictEqual(api.reconcileStatusFilterLayout(statusListview), true);
assert.strictEqual(orphanStatus.parentNode, null);
assert.strictEqual(orphanAssignee.parentNode, null);
assert.strictEqual(orphanPrice.parentNode, null);
assert.strictEqual(standardSection.children.includes(orphanStatus), false);
assert.strictEqual(statusWrapper.parentNode.classList.contains("dco-status-filter-slot"), true);
assert.strictEqual(assigneeWrapper.parentNode.classList.contains("dco-status-filter-slot"), true);
assert.strictEqual(priceWrapper.parentNode.classList.contains("dco-status-filter-slot"), true);

function slotOf(node) {
    return node.getAttribute("data-dco-list-toolbar-slot");
}

function toolbarFixture() {
    const root = mockFilterNode("dco-order-list");
    const form = mockFilterNode("page-form");
    const standard = mockFilterNode("standard-filter-section");
    const mobileId = mockFilterNode("mobile-id-filter");
    const section = mockFilterNode("filter-section");
    const selector = mockFilterNode("filter-selector");
    const refresh = mockFilterNode("es-button hidden-lg");
    const filterGroup = mockFilterNode("flex items-center");
    const filterButton = mockFilterNode("filter-button");
    const clearButton = mockFilterNode("filter-x-button");
    const sort = mockFilterNode("sort-selector");
    const sortGroup = mockFilterNode("sort-selector-group hidden-xs");
    const sortButton = mockFilterNode("es-button hidden-lg");
    const search = mockFilterNode("frappe-control");
    const customer = mockFilterNode("frappe-control");
    const price = mockFilterNode("frappe-control");
    search.setAttribute("data-fieldname", "name");
    customer.setAttribute("data-fieldname", "customer");
    price.setAttribute("data-fieldname", "price_approval_status");
    statusWrapper.setAttribute("data-fieldname", "status");
    assigneeWrapper.setAttribute("data-fieldname", "current_assignee");
    root.appendChild(form);
    form.appendChild(standard);
    form.appendChild(section);
    standard.appendChild(customer);
    standard.appendChild(price);
    section.appendChild(mobileId);
    mobileId.appendChild(search);
    section.appendChild(selector);
    selector.appendChild(refresh);
    selector.appendChild(filterGroup);
    filterGroup.appendChild(filterButton);
    filterGroup.appendChild(clearButton);
    section.appendChild(sort);
    sort.appendChild(sortGroup);
    sort.appendChild(sortButton);
    return {
        root,
        search,
        customer,
        price,
        refresh,
        filterGroup,
        clearButton,
        sortButton,
        sortGroup,
        listview: {
            page: {
                wrapper: root,
                fields_dict: {
                    status: { wrapper: statusWrapper },
                    current_assignee: { wrapper: assigneeWrapper },
                    price_approval_status: { wrapper: price },
                },
            },
        },
    };
}

setFilterViewport(390, 844);
const phoneToolbar = toolbarFixture();
assert.strictEqual(api.reconcileStatusFilterLayout(phoneToolbar.listview), true);
assert.strictEqual(api.reconcileMobileListToolbarLayout(phoneToolbar.listview), true);
assert.strictEqual(api.reconcileMobileListToolbarLayout(phoneToolbar.listview), true);
assert.strictEqual(slotOf(phoneToolbar.search), "search");
assert.strictEqual(slotOf(phoneToolbar.refresh), "refresh");
assert.strictEqual(slotOf(assigneeWrapper), "assignee");
assert.strictEqual(slotOf(statusWrapper), "status");
assert.strictEqual(slotOf(phoneToolbar.filterGroup), "filter");
assert.strictEqual(slotOf(phoneToolbar.sortButton), "sort");
assert.strictEqual(slotOf(phoneToolbar.price), "secondary");
assert.strictEqual(slotOf(phoneToolbar.customer), "secondary");
assert.strictEqual(slotOf(phoneToolbar.clearButton), null);
assert.strictEqual(slotOf(phoneToolbar.sortGroup), null);
assert.strictEqual(phoneToolbar.clearButton.parentNode, phoneToolbar.filterGroup);

setFilterViewport(320, 700);
assert.strictEqual(api.reconcileMobileListToolbarLayout(phoneToolbar.listview), true);
assert.strictEqual(slotOf(phoneToolbar.search), "search");
assert.strictEqual(slotOf(phoneToolbar.price), "secondary");

setFilterViewport(1440, 900);
coarsePointer = false;
noHover = false;
assert.strictEqual(api.reconcileMobileListToolbarLayout(phoneToolbar.listview), false);
assert.strictEqual(slotOf(phoneToolbar.search), null);
assert.strictEqual(slotOf(phoneToolbar.refresh), null);
assert.strictEqual(slotOf(assigneeWrapper), null);
assert.strictEqual(slotOf(statusWrapper), null);
assert.strictEqual(slotOf(phoneToolbar.price), null);
assert.strictEqual(statusWrapper.parentNode.classList.contains("dco-status-filter-slot"), true);

lifecycleSetup.then(result => {
    assert.strictEqual(result, "base-ready");
    assert.strictEqual(lifecycleKanban.card_meta.title_field.fieldname, "name");
    assert.deepStrictEqual(
        [...lifecycleKanban.board.fields],
        ["customer", "board_description", "edge_color"]
    );
    assert.strictEqual(lifecycleKanban.board.show_labels, 1);
    console.log("Door Cutting Order five-state mobile-card simulation passed");
}).catch(error => {
    console.error(error);
    process.exitCode = 1;
});
