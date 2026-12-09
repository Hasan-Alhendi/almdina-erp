"use strict";

const assert = require("assert");
const settings = require("../../public/js/cnc/order_operational_settings_ux.js");

const payload = {
    settings_revision: 4,
    cnc_machine: "CNC-01",
    perimeter_join_mode: "separate",
    sources: [
        { source_key: "cut_path", source_label: "CUT", default_name: "cut", profile_id: "P1", local_values: { final_depth_mm: 8, tool_values: { feed_rate: 100 } } },
        { source_key: "sheet_perimeter", source_label: "OUT", default_name: "out", profile_id: "P2", local_values: { final_depth_mm: 18 } },
        { source_key: "liner", hidden: true, default_name: "hidden liner", profile_id: "P3" },
    ],
};

const state = settings.createState(payload);
assert.deepStrictEqual(state.sources.map(row => row.source_key), ["cut_path", "sheet_perimeter"]);
settings.updateSelected(state, { final_depth_mm: 3, default_name: "edited cut" });
settings.selectSource(state, "sheet_perimeter");
settings.updateSelected(state, { default_name: "edited out" });
settings.selectSource(state, "cut_path");
assert.strictEqual(settings.selectedDraft(state).final_depth_mm, 3);
assert.strictEqual(settings.selectedDraft(state).default_name, "edited cut");
const body = settings.savePayload(state);
assert.strictEqual(body.sources[0].local_values.final_depth_mm, 3);
assert.strictEqual(body.sources[1].default_name, "edited out");
assert.strictEqual(body.sources.some(row => row.source_key === "liner"), false);
settings.moveSource(state, "sheet_perimeter", -1);
assert.deepStrictEqual(state.sources.map(row => row.source_key), ["sheet_perimeter", "cut_path"]);
assert.strictEqual(state.sources[1].final_depth_mm, 3);

console.log("order operational settings draft ok");
