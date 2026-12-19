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

const listview = {
    sort_by: "modified",
    sort_order: "desc",
    page: { fields_dict: { name: { get_value: () => "DCO-0002" } } },
    get_filters_for_args: () => [["Door Cutting Order", "status", "=", "Approved"]],
};
const rows = ux.localListRows(listview, [
    { metadata: { name: "DCO-0001" }, payload: { document: { status: "Approved", modified: "2026-01-01" } } },
    { metadata: { name: "DCO-0002" }, payload: { document: { status: "Approved", modified: "2026-01-02" } } },
    { metadata: { name: "DCO-0003" }, payload: { document: { status: "Draft", modified: "2026-01-03" } } },
]);

assert.deepEqual(rows.map((row) => row.name), ["DCO-0002"]);
assert.equal(ux.localFilterMatch({ status: "Approved" }, ["Door Cutting Order", "status", "=", "Approved"]), true);
assert.equal(ux.localFilterMatch({ status: "Draft" }, ["Door Cutting Order", "status", "=", "Approved"]), false);

console.log("DCO offline native list behavior passed");
