const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(
    path.resolve(__dirname, "../../public/js/dco_offline_route.js"),
    "utf8",
);
const self = {};
vm.runInNewContext(source, { self, window: self });
const route = self.AlmdinaDcoOfflineRoute;

assert.equal(route.isDcoPath("/desk/almdina-erp/door-cutting-order"), true);
assert.equal(route.isListPath("/desk/almdina-erp/door-cutting-order"), true);
assert.equal(route.isDcoPath("/desk/almdina-erp/door-cutting-order/view/list"), true);
assert.equal(route.isListPath("/desk/almdina-erp/door-cutting-order/view/list"), true);
assert.equal(route.isListPath("/desk/almdina-erp/door-cutting-order/view/list/"), true);
assert.equal(route.isListPath("/desk/almdina-erp/door-cutting-order/view/report"), true);
assert.equal(route.isListPath("/desk/almdina-erp/door-cutting-order/view/kanban"), true);
assert.equal(route.orderNameFromPath("/desk/almdina-erp/door-cutting-order"), "");
assert.equal(route.orderNameFromPath("/desk/almdina-erp/door-cutting-order/view/list"), "");
assert.equal(route.orderNameFromPath("/desk/almdina-erp/door-cutting-order/DCO-00042"), "DCO-00042");
assert.equal(route.orderNameFromPath("/desk/almdina-erp/door-cutting-order/26-00376"), "26-00376");
assert.equal(route.orderNameFromPath("/desk/almdina-erp/door-cutting-order/DCO%2F00042"), "DCO/00042");
assert.equal(route.isDcoPath("/desk/almdina-erp/door-cutting-order/view"), false);
assert.equal(route.isDcoPath("/desk/almdina-erp/customer"), false);
assert.equal(route.isDcoPath("/app/door-cutting-order/DCO-00042"), false);
assert.equal(
    route.deskDocumentKey("site1.local", "accountant@gmail.com"),
    "/__almdina_dco_desk_document__/site1.local/accountant%40gmail.com",
);
assert.equal(
    route.doctypeMetaKey("site1.local", "accountant@gmail.com", "Door Cutting Order Detail"),
    "/__almdina_dco_doctype_meta__/site1.local/accountant%40gmail.com/Door%20Cutting%20Order%20Detail",
);
assert.notEqual(
    route.doctypeMetaKey("site1.local", "accountant@gmail.com", "Door Cutting Order"),
    route.doctypeMetaKey("site1.local", "accountant@gmail.com", "List View Settings"),
);

console.log("DCO offline route behavior passed");
