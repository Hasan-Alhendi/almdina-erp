"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const controllerSource = fs.readFileSync(path.join(root, "public/js/board_editor/controller.js"), "utf8");
const pageSource = fs.readFileSync(path.join(root, "almdina_erp/page/board_editor/board_editor.js"), "utf8");
const bootstrapSource = fs.readFileSync(path.join(root, "public/js/dco_offline_bootstrap.js"), "utf8");
const translations = fs.readFileSync(path.join(root, "translations/ar.csv"), "utf8");

assert.match(pageSource, /controller\.js\?v=68/);
assert.match(bootstrapSource, /controller\.js\?v=68/);
assert.match(controllerSource, /lifecycle\.listen\(window, "offline"/);
assert.match(controllerSource, /lifecycle\.listen\(window, "online"/);
assert.match(controllerSource, /function refreshLocalCopyBanner/);
assert.match(controllerSource, /function startLocalCopyRevalidate/);
assert.match(controllerSource, /Checking for the latest version\./);
assert.match(controllerSource, /Saving requires a connection to the server\./);
assert.match(controllerSource, /Plan source changed while editing/);
assert.match(translations, /Checking for the latest version\.,جارٍ التحقق من أحدث نسخة\./);
assert.match(translations, /Saving requires a connection to the server\.,الحفظ يتطلب اتصالاً بالسيرفر\./);
assert.match(translations, /Plan source changed while editing,/);

const openBody = controllerSource.split("async function open(context, options)", 2)[1]
    .split("function suspend()", 1)[0];
assert.match(openBody, /startLocalCopyRevalidate/);
assert.doesNotMatch(
    openBody,
    /if \(browserOffline\) \{\s*localCopyChecking = false;\s*if \(store && localCopyVisible\) renderWorkspace/,
    "offline open must keep watching connectivity instead of freezing the banner",
);

const refreshBody = controllerSource.split("function refreshLocalCopyBanner()", 2)[1]
    .split("function startLocalCopyRevalidate", 1)[0];
assert.doesNotMatch(refreshBody, /renderWorkspace\(/);
assert.doesNotMatch(refreshBody, /innerHTML/);

const revalidateBody = controllerSource.split("function startLocalCopyRevalidate", 2)[1]
    .split("function composeEditorBanners", 1)[0];
assert.match(revalidateBody, /localCopyFlight/);
assert.match(revalidateBody, /offlineApi\.revalidate/);
assert.match(revalidateBody, /permission_denied/);
assert.match(revalidateBody, /sessionIsDirty\(\)/);
assert.match(revalidateBody, /browserDisconnected\(\)/);
assert.match(controllerSource, /function scheduleLocalCopyRetry/);
assert.match(controllerSource, /keepLocalCopyAfterTransientFailure/);
assert.doesNotMatch(revalidateBody, /freeze:\s*true/);
assert.match(controllerSource, /almdina:dco-server-reachable/);
assert.match(controllerSource, /Saving requires a connection to the server/);

console.log("Board editor local-copy banner regression passed");
