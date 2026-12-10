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

const detailed = settings.createState({
    order_name: "26-00373",
    cnc_machine: "CNC-01",
    machine_size: "130 × 280 cm",
    perimeter_join_mode: "separate",
    profiles: [{ profile_id: "P1", name: "T9-CUT" }],
    sources: [
        {
            source_key: "cut_path",
            default_name: "in",
            profile_id: "P1",
            local_values: {
                final_depth_mm: 8,
                tool_preset: "T9",
                tool_values: {
                    rate_units: "mm/sec",
                    diameter_mm: 6,
                    tool_number: "9",
                    stepdown_mm: 3,
                    stepover_size_mm: 2,
                    stepover_percent: 40,
                    final_tool_offset_mm: 0.2,
                    spindle_speed_rpm: 18000,
                    feed_rate_mm_sec: 50,
                    plunge_rate_mm_sec: 20,
                    feed_rate_mm_min: 3000,
                    plunge_rate_mm_min: 1200,
                },
            },
        },
        { source_key: "sheet_perimeter", default_name: "out", profile_id: "P1" },
        { source_key: "selected_vectors", default_name: "selected", profile_id: "P1" },
    ],
});
const root = { innerHTML: "" };
settings.render(root, detailed);
assert.ok(root.innerHTML.includes("dco-operational-order__item is-selected"));
assert.ok(root.innerHTML.includes("data-order-perimeter"));
assert.ok(!root.innerHTML.includes("data-order-perimeter-select"));
assert.ok(!root.innerHTML.includes("<select class=\"form-control\" data-order-perimeter"));
assert.ok(root.innerHTML.includes('data-field="feed_rate_mm_sec"'));
assert.ok(root.innerHTML.includes('data-field="plunge_rate_mm_sec"'));
assert.ok(!root.innerHTML.includes('data-field="feed_rate_mm_min"'));
assert.ok(!root.innerHTML.includes('data-field="plunge_rate_mm_min"'));
assert.ok(!root.innerHTML.includes('data-field="final_tool_offset_mm"'));
assert.ok(!root.innerHTML.includes('data-field="stepover_percent"'));
assert.ok(!root.innerHTML.includes('data-field="diameter_mm"'));
assert.ok(root.innerHTML.includes("Diameter (mm)"));
assert.ok(root.innerHTML.includes(">in<"));
assert.ok(root.innerHTML.includes("cut path · T9-CUT"));

const previousWindow = global.window;
global.window = {
    frappe: {
        utils: {
            icon(name) {
                return `<svg class="icon icon-sm"><use href="#icon-${name}"></use></svg>`;
            },
        },
    },
};
settings.render(root, detailed);
assert.ok(root.innerHTML.includes('class="dco-operational-order__arrow" aria-hidden="true">↑</span>'));
assert.ok(root.innerHTML.includes('class="dco-operational-order__arrow" aria-hidden="true">↓</span>'));
assert.ok(!root.innerHTML.includes("#icon-down-line"));
assert.ok(!root.innerHTML.includes("#icon-up-line"));
if (previousWindow === undefined) delete global.window;
else global.window = previousWindow;
const kept = settings.savePayload(detailed).sources[0].local_values.tool_values;
assert.strictEqual(kept.feed_rate_mm_min, 3000);
assert.strictEqual(kept.plunge_rate_mm_min, 1200);
assert.strictEqual(kept.final_tool_offset_mm, 0.2);
assert.strictEqual(kept.stepover_percent, 40);
assert.strictEqual(kept.feed_rate_mm_sec, 50);

detailed.sources[0].tool.rate_units = "mm/min";
settings.render(root, detailed);
assert.ok(root.innerHTML.includes('data-field="feed_rate_mm_min"'));
assert.ok(!root.innerHTML.includes('data-field="feed_rate_mm_sec"'));

const css = require("fs").readFileSync(require("path").join(__dirname, "../../public/css/cnc_order_settings.css"), "utf8");
const shared = require("fs").readFileSync(require("path").join(__dirname, "../../public/css/door_cutting_order_operational_files.css"), "utf8");
const factory = require("fs").readFileSync(require("path").join(__dirname, "../../public/css/factory_production_settings.css"), "utf8");
assert.ok(css.includes("align-items: start"));
assert.ok(css.includes("flex-direction: column"));
assert.ok(css.includes(".dco-order-settings .dco-operational-order"));
assert.ok(!css.includes("!important"));
assert.ok(!/^[.]form-control/m.test(css));
assert.ok(!shared.includes(".dco-order-settings__fields"));
assert.ok(shared.includes(".dco-cnc-sheet-page__identity h1"));
assert.ok(shared.includes(".dco-operational-sheet .dco-artcam-row--main"));
assert.ok(factory.includes('.aps-section[data-section="cnc_operation_defaults"]'));

console.log("order operational settings draft ok");
