const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(
    path.resolve(__dirname, "../../public/js/door_cutting_order/list_view/door_cutting_order_list.js"),
    "utf8",
);
const window = {};
const context = {
    window,
    document: undefined,
    navigator: { onLine: false },
    frappe: { listview_settings: {}, views: {} },
    setTimeout,
    clearTimeout,
    console,
};
vm.runInNewContext(source, context);

const ux = window.AlmdinaDoorCuttingOrderListUX;
assert.equal(typeof ux.localListRows, "function");
assert.equal(typeof ux.installCombinedSearch, "function");

function listviewFor({ search = "", filters = [], sortBy = "modified", sortOrder = "desc" } = {}) {
    return {
        doctype: "Door Cutting Order",
        sort_by: sortBy,
        sort_order: sortOrder,
        page: { fields_dict: { name: { get_value: () => search } } },
        get_filters_for_args: () => filters,
        get_args() {
            return { filters: filters.slice(), or_filters: [], page_length: 20 };
        },
    };
}

function names(rows) {
    return rows.map((row) => row.name);
}

const cachedOrders = [
    {
        metadata: { name: "DCO-0001" },
        payload: {
            document: {
                customer: "أحمد علي",
                status: "Approved",
                current_assignee: "worker-a",
                price_approval_status: "Approved",
                modified: "2026-01-01",
            },
        },
    },
    {
        metadata: { name: "DCO-0002" },
        payload: {
            document: {
                customer: "Sara Nasser",
                status: "Draft",
                current_assignee: "worker-b",
                price_approval_status: "Unapproved",
                modified: "2026-01-02",
            },
        },
    },
    {
        metadata: { name: "DCO-0003" },
        payload: {
            document: {
                customer: "محمد الحسن",
                status: "Approved",
                current_assignee: "worker-a",
                price_approval_status: "Approved",
                modified: "2026-01-03",
            },
        },
    },
    {
        metadata: { name: "DCO-0004" },
        payload: {
            document: {
                customer: "AHMED Trading",
                status: "Approved",
                current_assignee: "worker-b",
                price_approval_status: "Unapproved",
                modified: "2026-01-04",
            },
        },
    },
];

const listview = listviewFor({
    search: "DCO-0002",
    filters: [["Door Cutting Order", "status", "=", "Approved"]],
});
const rows = ux.localListRows(listview, [
    { metadata: { name: "DCO-0001" }, payload: { document: { status: "Approved", modified: "2026-01-01" } } },
    { metadata: { name: "DCO-0002" }, payload: { document: { status: "Approved", modified: "2026-01-02" } } },
    { metadata: { name: "DCO-0003" }, payload: { document: { status: "Draft", modified: "2026-01-03" } } },
]);

assert.deepEqual(rows.map((row) => row.name), ["DCO-0002"]);
assert.equal(ux.localFilterMatch({ status: "Approved" }, ["Door Cutting Order", "status", "=", "Approved"]), true);
assert.equal(ux.localFilterMatch({ status: "Draft" }, ["Door Cutting Order", "status", "=", "Approved"]), false);

assert.deepEqual(
    names(ux.localListRows(listviewFor({ search: "DCO-0003" }), cachedOrders)),
    ["DCO-0003"],
    "offline search must match a full order number",
);
assert.deepEqual(
    names(ux.localListRows(listviewFor({ search: "0003" }), cachedOrders)),
    ["DCO-0003"],
    "offline search must match a partial order number",
);
assert.deepEqual(
    names(ux.localListRows(listviewFor({ search: "dco-0002" }), cachedOrders)),
    ["DCO-0002"],
    "offline order-number search must ignore English case",
);
assert.deepEqual(
    names(ux.localListRows(listviewFor({ search: "%DCO-0002%" }), cachedOrders)),
    ["DCO-0002"],
    "offline search must reuse normalizedTerm and ignore wrapping wildcards",
);

assert.deepEqual(
    names(ux.localListRows(listviewFor({ search: "أحمد علي" }), cachedOrders)),
    ["DCO-0001"],
    "offline search must match a full Arabic customer name",
);
assert.deepEqual(
    names(ux.localListRows(listviewFor({ search: "الحسن" }), cachedOrders)),
    ["DCO-0003"],
    "offline search must match a partial Arabic customer name",
);
assert.deepEqual(
    names(ux.localListRows(listviewFor({ search: "Sara Nasser" }), cachedOrders)),
    ["DCO-0002"],
    "offline search must match a full English customer name",
);
assert.deepEqual(
    names(ux.localListRows(listviewFor({ search: "sara" }), cachedOrders)),
    ["DCO-0002"],
    "offline English customer search must ignore case and allow partial matches",
);
assert.deepEqual(
    names(ux.localListRows(listviewFor({ search: "ahmed" }), cachedOrders)),
    ["DCO-0004"],
    "offline English customer search must match mixed-case stored names",
);

assert.deepEqual(
    names(ux.localListRows(listviewFor({
        search: "أحمد علي",
        filters: [["Door Cutting Order", "name", "like", "%أحمد علي%"]],
    }), cachedOrders)),
    ["DCO-0001"],
    "the automatic name filter created by the search field must not hide customer-name matches",
);
assert.deepEqual(
    names(ux.localListRows(listviewFor({
        search: "محمد",
        filters: [
            ["Door Cutting Order", "name", "like", "%محمد%"],
            ["Door Cutting Order", "status", "=", "Approved"],
        ],
    }), cachedOrders)),
    ["DCO-0003"],
    "explicit status filters must still apply when searching by customer name",
);
assert.deepEqual(
    names(ux.localListRows(listviewFor({
        search: "ahmed",
        filters: [
            ["Door Cutting Order", "name", "like", "%ahmed%"],
            ["Door Cutting Order", "current_assignee", "=", "worker-b"],
            ["Door Cutting Order", "price_approval_status", "=", "Unapproved"],
        ],
    }), cachedOrders)),
    ["DCO-0004"],
    "assignee and price-approval filters must combine with offline customer search",
);
assert.deepEqual(
    names(ux.localListRows(listviewFor({
        search: "ahmed",
        filters: [
            ["Door Cutting Order", "name", "like", "%ahmed%"],
            ["Door Cutting Order", "status", "=", "Draft"],
        ],
    }), cachedOrders)),
    [],
    "a customer-name match must still be excluded by a non-matching explicit status filter",
);
assert.deepEqual(
    names(ux.localListRows(listviewFor({
        search: "",
        filters: [["Door Cutting Order", "status", "=", "Approved"]],
        sortBy: "modified",
        sortOrder: "desc",
    }), cachedOrders)),
    ["DCO-0004", "DCO-0003", "DCO-0001"],
    "offline status filtering and modified sorting must keep working without a search term",
);
assert.deepEqual(
    names(ux.localListRows(listviewFor({
        search: "a",
        filters: [["Door Cutting Order", "name", "like", "%a%"]],
        sortBy: "name",
        sortOrder: "asc",
    }), cachedOrders)),
    ["DCO-0002", "DCO-0004"],
    "offline search results must keep the requested sort order",
);

const onlineListview = listviewFor({ search: "أحمد علي" });
ux.installCombinedSearch(onlineListview);
const onlineArgs = onlineListview.get_args();
assert.deepEqual(
    JSON.parse(JSON.stringify(onlineArgs.or_filters)),
    [
        ["Door Cutting Order", "name", "like", "%أحمد علي%"],
        ["Door Cutting Order", "customer", "like", "%أحمد علي%"],
    ],
    "online combined search must keep matching order number or customer name",
);

const loadLocalListSource = source.slice(
    source.indexOf("async function loadLocalList"),
    source.indexOf("function runDcoOfflineAwareRefresh"),
);
assert.match(loadLocalListSource, /localSearchTerm\(/);
assert.match(source, /function localSearchTerm\(listview\) \{[\s\S]*normalizedTerm\(/);
assert.match(loadLocalListSource, /cache\.list\(/);
assert.match(loadLocalListSource, /cache\.readOfficial\(/);
assert.doesNotMatch(loadLocalListSource, /frappe\.call/);
assert.doesNotMatch(
    loadLocalListSource,
    /records\.length\s*<\s*needed/,
    "offline search must scan every authorized cached order, not only the current page",
);

console.log("DCO offline native list behavior passed");
