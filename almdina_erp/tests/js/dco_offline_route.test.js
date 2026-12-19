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
assert.equal(route.orderNameFromPath("/desk/almdina-erp/door-cutting-order"), "");
assert.equal(route.orderNameFromPath("/desk/almdina-erp/door-cutting-order/DCO-00042"), "DCO-00042");
assert.equal(route.orderNameFromPath("/desk/almdina-erp/door-cutting-order/DCO%2F00042"), "DCO/00042");
assert.equal(route.isDcoPath("/desk/almdina-erp/customer"), false);
assert.equal(route.isDcoPath("/app/door-cutting-order/DCO-00042"), false);

console.log("DCO offline route behavior passed");
