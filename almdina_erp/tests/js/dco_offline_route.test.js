const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(
    path.resolve(__dirname, "../../public/js/dco_offline_route.js"),
    "utf8",
);
const self = {};
vm.runInNewContext(source, { self, window: self, URL });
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
assert.equal(route.isBoardEditorPath("/app/board-editor/26-00269/CP-2026-00485"), true);
assert.equal(route.isBoardEditorPath("/desk/board-editor/26-00269/CP-2026-00485"), true);
assert.equal(route.isBoardEditorPath("/desk/almdina-erp/board-editor/26-00269/CP-2026-00485"), true);
assert.equal(route.isBoardEditorPath("/app/board-editor/26-00269/CP-2026-00485/source"), true);
assert.equal(route.isOfflineDeskPath("/desk/almdina-erp/board-editor/26-00269/CP-2026-00485"), true);
assert.equal(route.boardEditorFromPath("/app/board-editor/26-00269/CP-2026-00485").planName, "CP-2026-00485");
assert.equal(route.isOfflineDeskPath("/app/board-editor/26-00269/CP-2026-00485"), true);
assert.equal(
    route.boardEditorDeskPath("/app/board-editor/26-00269/CP-2026-00485"),
    "/desk/board-editor/26-00269/CP-2026-00485",
);
assert.equal(
    route.boardEditorDeskPath("/app/board-editor/26-00269/CP-2026-00485/source"),
    "/desk/board-editor/26-00269/CP-2026-00485/source",
);
assert.equal(route.isDcoPath("/app/board-editor/26-00269/CP-2026-00485"), false);
assert.equal(route.isBoardEditorPath("/app/board-editor/26-00269"), false);
assert.equal(route.isOfflineDeskPath("/desk/almdina-erp/customer"), false);
assert.equal(route.isCncSheetPath("/desk/cnc-sheet-settings/26-00269/1"), true);
assert.equal(route.isCncSheetPath("/desk/almdina-erp/cnc-sheet-settings/26-00269/2"), true);
assert.equal(route.isCncOrderPath("/desk/cnc-order-settings/26-00269"), true);
assert.equal(route.isOfflineDeskPath("/desk/cnc-sheet-settings/26-00269/1"), true);
assert.equal(route.operationalDeskPath("/app/cnc-sheet-settings/26-00269/1"), "/desk/cnc-sheet-settings/26-00269/1");
assert.equal(route.operationalDeskPath("/app/cnc-order-settings/26-00269"), "/desk/cnc-order-settings/26-00269");
assert.equal(route.isOfflinePageName("cnc-sheet-settings"), true);
assert.equal(route.isOfflinePageName("cnc-order-settings"), true);
assert.equal(
    route.pageDocKey("site1.local", "accountant@gmail.com", "board-editor"),
    "/__almdina_dco_page_doc__/site1.local/accountant%40gmail.com/board-editor",
);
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

const origin = "http://localhost:8001";
assert.equal(
    route.assetsAreCompatible(
        `${origin}/assets/almdina_erp/js/door_cutting_order/core/door_cutting_order_document_context.js?v=1798372455511`,
        `${origin}/assets/almdina_erp/js/door_cutting_order/core/door_cutting_order_document_context.js`,
        origin,
    ),
    true,
);
assert.equal(
    route.assetsAreCompatible(
        `${origin}/assets/almdina_erp/js/door_cutting_order/core/door_cutting_order_form_presentation_owner.js?v=1798372455587`,
        `${origin}/assets/almdina_erp/js/door_cutting_order/core/door_cutting_order_form_presentation_owner.js?v=1735300000.123`,
        origin,
    ),
    true,
);
assert.equal(
    route.assetsAreCompatible(
        `${origin}/assets/almdina_erp/js/door_cutting_order/cnc/door_cutting_order_operational_files_ux.js?v=13`,
        `${origin}/assets/almdina_erp/js/door_cutting_order/cnc/door_cutting_order_operational_files_ux.js?v=12`,
        origin,
    ),
    false,
);
assert.equal(
    route.assetsAreCompatible(
        `${origin}/api/method/frappe.desk.form.load.getdoctype?doctype=Door%20Cutting%20Order`,
        `${origin}/api/method/frappe.desk.form.load.getdoctype?doctype=Customer`,
        origin,
    ),
    false,
);
assert.equal(
    route.selectCompatibleCachedAssetUrl(
        `${origin}/assets/app.js?v=1798372455511`,
        [
            `${origin}/assets/app.js?v=1798372000000`,
            `${origin}/assets/app.js`,
        ],
        origin,
    ),
    `${origin}/assets/app.js`,
);
assert.equal(route.isContentHashedAssetPath("/assets/almdina_erp/dist/js/door_cutting_order_form.bundle.MJJKXEDY.js"), true);
assert.equal(route.isDynamicAssetParam("v", "12"), false);
assert.equal(route.isDynamicAssetParam("v", "1798372455511"), true);

console.log("DCO offline route behavior passed");
