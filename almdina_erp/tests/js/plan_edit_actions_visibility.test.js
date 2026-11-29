"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const layout = fs.readFileSync(
    path.join(root, "public/css/door_cutting_order_plan_workspace_layout.css"),
    "utf8"
);
const shell = fs.readFileSync(
    path.join(root, "public/css/door_cutting_order_plan_workspace_shell.css"),
    "utf8"
);
const editSession = fs.readFileSync(
    path.join(root, "public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_edit_session_ux.js"),
    "utf8"
);

// Edit mode must not hide the action shell; reuse suspend/disable instead.
assert.doesNotMatch(
    layout,
    /\.dco-plan-actions-shell\s*\{[^}]*display:\s*none\s*!important/
);
assert.match(editSession, /ORIGINAL_DISABLED_ATTR/);
assert.match(editSession, /ORIGINAL_TITLE_ATTR/);
assert.match(editSession, /ORIGINAL_HREF_ATTR/);
assert.match(editSession, /setPlanActionsSuspended/);
assert.match(editSession, /\.dco-plan-context-actions-host/);
assert.match(editSession, /\.dco-plan-context-approve/);
assert.match(editSession, /\.dco-open-board-editor/);
assert.match(editSession, /Unavailable while editing cutting settings/);
assert.match(editSession, /almdina-plan-settings-editor-style-v10/);
const contextActions = fs.readFileSync(
    path.join(root, "public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_context_actions_ux.js"),
    "utf8"
);
assert.doesNotMatch(contextActions, /if \(editing\) \{\s*target\.empty\(\);/);
assert.match(contextActions, /printEligible/);
assert.match(contextActions, /boardEditorEligible/);

// Number fields: spinner/value stay at the logical end; values are bold.
assert.match(
    editSession,
    /\.dco-plan-settings-editor__input-wrap \{[\s\S]*?direction:\s*ltr\s*!important/
);
assert.match(
    editSession,
    /input\[type="number"\]\.form-control \{[\s\S]*?font-weight:\s*700\s*!important/
);
assert.match(editSession, /has-suffix/);
assert.match(
    shell,
    /\.dco-plan-settings-editor__input-wrap \{[\s\S]*?direction:\s*ltr\s*!important/
);

console.log("plan_edit_actions_visibility.test.js: ok");
