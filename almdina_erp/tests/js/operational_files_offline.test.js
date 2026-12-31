"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const source = fs.readFileSync(
    path.join(root, "public/js/door_cutting_order/official_cache/operational_files_offline.js"),
    "utf8",
);
const cacheSource = fs.readFileSync(
    path.join(root, "public/js/door_cutting_order/official_cache/door_cutting_order_cache.js"),
    "utf8",
);
const bootstrapSource = fs.readFileSync(
    path.join(root, "public/js/dco_offline_bootstrap.js"),
    "utf8",
);
const uxSource = fs.readFileSync(
    path.join(root, "public/js/door_cutting_order/cnc/door_cutting_order_operational_files_ux.js"),
    "utf8",
);
const orderSource = fs.readFileSync(
    path.join(root, "public/js/cnc/order_operational_settings_ux.js"),
    "utf8",
);
const serviceSource = fs.readFileSync(
    path.join(root, "almdina_erp/services/cnc_operational_file_service.py"),
    "utf8",
);
const bundleSource = fs.readFileSync(
    path.join(root, "public/js/almdina_global.bundle.js"),
    "utf8",
);

assert.match(cacheSource, /official_cnc_operational_projections/);
assert.match(cacheSource, /DB_VERSION = 7/);
assert.match(cacheSource, /registerOperationalFiles/);
assert.match(bundleSource, /operational_files_offline\.js/);
assert.match(source, /get_cnc_operational_offline_projection/);
assert.match(source, /view_cnc_operational_files/);
assert.doesNotMatch(source, /provision_cnc_sheet_operations/);
assert.doesNotMatch(source, /get_cnc_sheet_program/);
assert.doesNotMatch(source, /generate_cnc_sheet_nc/);
assert.match(source, /scheduleRetry/);
assert.match(source, /Math\.random\(\)/);
assert.match(bootstrapSource, /OPERATIONAL_FILES_ASSETS/);
assert.match(bootstrapSource, /persistOperationalFilesPages/);
assert.match(bootstrapSource, /getpage\?name=/);
assert.doesNotMatch(bootstrapSource, /isPageDefinitionRead/);
assert.match(bootstrapSource, /X-Frappe-CSRF-Token/);
assert.match(bootstrapSource, /operational_files_ready/);
assert.match(bootstrapSource, /door_cutting_order_plan_source_presentation\.js/);
assert.match(uxSource, /AlmdinaPlanSourcePresentation/);
assert.match(uxSource, /applyIdentityBoardTitles/);
assert.match(uxSource, /identityBoardLabel/);
assert.match(uxSource, /data-sheet-no/);
assert.doesNotMatch(uxSource, /presentedBoardSources/);
assert.doesNotMatch(uxSource, /applyPresentedBoardTitles/);
assert.match(uxSource, /readWorkspace/);
assert.match(uxSource, /loadOnline\(\)\.then\(\(response\) => deliver\(response, "server"\)\)/);
assert.match(bootstrapSource, /door_cutting_order_operational_files\.css\?v=31/);
assert.doesNotMatch(bootstrapSource, /door_cutting_order_operational_files\.css\?v=30/);
assert.doesNotMatch(bootstrapSource, /door_cutting_order_operational_files_ux\.js"/);
assert.match(bootstrapSource, /operationalFilesDisplayAssets/);
assert.match(source, /order_settings_revision/);
assert.match(source, /readForOpen\(orderName, null, \{ requirePages: false \}\)/);
assert.match(source, /row.scope_key === current.scopeKey/);
assert.match(source, /onversionchange/);
assert.match(source, /onblocked/);
assert.match(source, /workspaceFreshnessToken/);
assert.match(bootstrapSource, /verifyEngineManifest/);
assert.match(bootstrapSource, /prepareOperationalFilesInBackground/);
assert.match(bootstrapSource, /inspectEngineStorage/);
assert.match(bootstrapSource, /isCncEngineAsset/);
assert.match(bootstrapSource, /prioritizeEnginePrepare/);
assert.match(bootstrapSource, /priority: engineFetchPriority\(\)/);
assert.match(source, /prioritizeEnginePrepare/);
assert.doesNotMatch(bootstrapSource, /durable.ready && durable.operationalFilesReady/);
assert.match(uxSource, /This action needs an internet connection.|serverActionBlocked/);
assert.match(uxSource, /shouldUseLocalEngine/);
assert.match(uxSource, /sheetPageHasPaint/);
assert.match(uxSource, /The local operational-file engine is not ready/);
assert.match(orderSource, /readOrderSettings/);
assert.match(serviceSource, /def get_cnc_operational_offline_projection/);
assert.match(serviceSource, /"schema_version": 2/);
assert.match(serviceSource, /manufacturing/);
assert.match(bootstrapSource, /cnc_local_engine\.js/);
assert.match(bootstrapSource, /pyodide\.asm\.wasm/);
assert.match(serviceSource, /persist_if_missing=False/);
assert.match(
    serviceSource.split("def get_cnc_operational_offline_projection", 2)[1].split("def _revision", 1)[0],
    /persist_if_missing=False/,
);
assert.doesNotMatch(
    serviceSource.split("def get_cnc_operational_offline_projection", 2)[1].split("@frappe.whitelist", 1)[0],
    /persist_if_missing=True/,
);
assert.doesNotMatch(
    serviceSource.split("def get_cnc_operational_offline_projection", 2)[1].split("@frappe.whitelist", 1)[0],
    /provision_cnc_sheet_operations/,
);

console.log("operational_files_offline.test.js passed");
