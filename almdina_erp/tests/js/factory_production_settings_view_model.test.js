"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const catalogSource = fs.readFileSync(
    path.resolve(__dirname, "../../public/js/factory_production_settings/catalog_labels.js"),
    "utf8"
);
const source = fs.readFileSync(
    path.resolve(__dirname, "../../public/js/factory_production_settings/view_model.js"),
    "utf8"
);

const fakeWindow = {};
const context = vm.createContext({ window: fakeWindow, Object, Array, Boolean, Number, String });
vm.runInContext(catalogSource, context);
vm.runInContext(source, context);

const moduleApi = fakeWindow.AlmdinaFactoryProductionSettingsViewModel;
assert.ok(moduleApi && typeof moduleApi.create === "function");
const model = moduleApi.create({
    translate(message, replacements) {
        let value = String(message == null ? "" : message);
        (replacements || []).forEach((replacement, index) => {
            value = value.split(`{${index}}`).join(String(replacement));
        });
        return value;
    },
});

const current = {
    optimization_catalog: [
        { id: "auto", label: "تلقائي", available: true },
        { id: "auto_pro", label: "Auto Pro", available: true },
        { id: "legacy_unknown", label: "خوارزمية قديمة", available: false },
    ],
    machine_type_catalog: [
        { id: "Panel Saw", label: "منشار ألواح" },
        { id: "CNC Router", label: "راوتر" },
    ],
    values: {
        default_kerf_mm: 5,
        cnc_default_preset_cut_path: "CUT-TOOL",
        cnc_default_preset_liner: "LINER-TOOL",
        cnc_default_preset_rear_groove: "",
        cnc_default_preset_handle_recess: "RECESS-TOOL",
        default_trim_margin_mm: 5,
        max_centerable_edge_gap_cm: 5,
        default_packing_mode: "auto",
        default_cutting_machine_type: "Panel Saw",
        default_optimization_time_limit_sec: 10,
        optimal_search_piece_limit: 20,
        default_cutting_cost_per_board_usd: 3,
        default_special_design_fee_usd: 1,
        default_special_cnc_fee_usd: 2,
        default_special_manual_edge_fee_usd: 4,
        default_special_margin_percent: 10,
        default_extra_double_unit_price_usd: 4,
        default_extra_full_door_double_unit_price_usd: 6,
        default_extra_liner_unit_price_usd: 2.5,
        default_extra_back_groove_unit_price_usd: 3,
        default_extra_recessed_handle_cutout_unit_price_usd: 1.25,
        default_production_routing: "Drawing",
        allow_stage_override: 0,
        allow_unplaced_approval: 1,
        print_factory_name: "Almdina",
        print_factory_description: "Factory",
        print_factory_address: "Address",
        print_factory_contacts: "111\n222",
        print_factory_terms_html: "<p><strong>تأكد من القياسات</strong></p><script>alert(1)</script>",
        whatsapp_measurements_text: "قياسات {order_name}",
        whatsapp_measurement_amendments_text: "تعديلات {order_name}",
        whatsapp_invoice_text: "فاتورة {order_name}",
    },
    whatsapp_stage_message_rows: [
        { id: "CNC", label: "CNC", text: "انتهى CNC {order_name}" },
    ],
    permissions: {
        can_manage_whatsapp_session: true,
        sections: {
            cutting: { editable: true },
            costing: { editable: false },
            extra_addons: { editable: false },
            production: { editable: true },
            print_identity: { editable: false },
            whatsapp_messages: { editable: true },
        },
    },
    legacy_values: {
        enforce_stock_control: 1,
        default_warehouse: "Old WH",
        reserve_stock_on_approval: 0,
        stock_consumption_point: "Approval",
        prefer_remnants_before_full_boards: 1,
        min_remnant_width_mm: 100,
        min_remnant_length_mm: 200,
        min_remnant_area_m2: 0.1,
        remnant_cost_policy: "Fixed",
        remnant_rate_usd_per_m2: 5,
    },
};

assert.equal(model.sectionEditable(current, "cutting"), true);
assert.equal(model.sectionEditable(current, "costing"), false);
assert.equal(model.sectionEditable(current, "missing"), false);
assert.equal(model.canManageWhatsAppSession(current), true);
assert.equal(model.canManageWhatsAppSession({ permissions: { sections: {} } }), false);
assert.equal(model.yesNo(1), "Yes");
assert.equal(model.yesNo(0), "No");
assert.equal(model.display(null), "—");
assert.equal(model.values(current).default_kerf_mm, 5);

const sections = model.sections(current);
assert.equal(sections.length, 7);
assert.deepEqual(
    JSON.parse(JSON.stringify(sections.map(section => [section.key, section.editable]))),
    [
        ["cutting", true],
        ["costing", false],
        ["extra_addons", false],
        ["production", true],
        ["print_identity", false],
        ["whatsapp_messages", true],
        ["cnc", false],
    ]
);
assert.equal(sections[0].rows[0].value, 5);
assert.equal(sections[1].rows[0].value, "3 USD");
assert.equal(sections[2].rows[1].value, "6 USD");
assert.equal(sections[2].rows[2].value, "2.5 USD");
assert.equal(sections[2].rows[3].value, "3 USD");
assert.equal(sections[2].rows[4].value, "1.25 USD");
assert.equal(sections[3].rows[1].value, "Denied");
assert.equal(sections[3].rows[2].value, "Allowed");
assert.equal(sections[4].rows[3].multiline, true);
assert.equal(sections[4].rows[4].label, "Factory Print Terms and Instructions");
assert.equal(sections[4].rows[4].value, "تأكد من القياسات");
assert.equal(sections[4].editable, false);
assert.equal(sections[5].rows[0].multiline, true);
assert.equal(sections[5].rows[0].value, "قياسات {order_name}");
assert.equal(sections[5].rows[1].value, "تعديلات {order_name}");
assert.equal(sections[5].rows.length, 4);
assert.equal(sections[5].rows[3].value, "انتهى CNC {order_name}");
const cncRows = sections.find(section => section.key === "cnc").rows;
assert.deepEqual(
    JSON.parse(JSON.stringify(cncRows.slice(0, 4).map(row => [row.label, row.value]))),
    [
        ["Cut Between Pieces Preset", "CUT-TOOL"],
        ["Liner Preset", "LINER-TOOL"],
        ["Rear Groove Preset", "—"],
        ["Handle Recess Preset", "RECESS-TOOL"],
    ]
);
assert.equal(sections[0].rows[1].value, "Enabled");
assert.equal(sections[0].rows[2].value, "Same as cutting tool");
assert.equal(sections[0].rows[6].value, 5);
assert.equal(sections[0].rows[7].value, "Panel Saw");
assert.equal(sections[0].rows[8].value, 10);
assert.equal(model.catalogLabel(current, "optimization_catalog", "legacy_unknown"), "خوارزمية قديمة");
assert.equal(model.catalogLabel(current, "optimization_catalog", "ghost_id"), "ghost_id");

const legacy = model.legacy(current);
assert.equal(legacy.length, 10);
assert.equal(legacy[0].value, "Yes");
assert.equal(legacy[1].value, "Old WH");
assert.equal(legacy[9].value, "5 USD");

const page = model.page(current);
assert.equal(page.hasLegacy, true);
assert.equal(page.canManageWhatsAppSession, true);
assert.equal(page.sections.length, 7);
assert.equal(page.legacy.length, 10);
assert.equal(page.activeTab, "settings");
assert.equal(page.operationalFiles.editable, false);
assert.equal(page.operationalFiles.presetCount, 0);

const tabbed = model.page({
    current: Object.assign({}, current, {
        cnc_tool_presets: [{ name: "Finish" }, { name: "Shallow" }],
        permissions: Object.assign({}, current.permissions, {
            sections: Object.assign({}, current.permissions.sections, {
                cnc: { editable: true },
            }),
        }),
    }),
    activeTab: "operational_files",
});
assert.equal(tabbed.activeTab, "operational_files");
assert.equal(tabbed.operationalFiles.editable, true);
assert.equal(tabbed.operationalFiles.presetCount, 2);

const backupCurrent = JSON.parse(JSON.stringify(current));
backupCurrent.permissions.can_manage_backups = true;
backupCurrent.permissions.can_restore_backups = false;
backupCurrent.permissions.sections.backup_restore = { editable: true };
backupCurrent.values.local_backup_enabled = 1;
backupCurrent.values.local_backup_frequency = "Daily";
backupCurrent.values.local_backup_retention = 7;
backupCurrent.values.external_backup_enabled = 0;
backupCurrent.values.external_backup_frequency = "Weekly";
backupCurrent.values.external_backup_retention = 4;
const backupPage = model.page(backupCurrent);
assert.equal(backupPage.sections.length, 8);
assert.equal(backupPage.sections[7].key, "backup_restore");
assert.equal(backupPage.showBackupPanel, true);
assert.equal(backupPage.sections[7].rows[2].value, "Last 7 backups");
assert.equal(backupPage.sections[7].rows[5].value, "Last 4 backups");

const arModel = moduleApi.create({
    translate(message, replacements) {
        const catalog = {
            "Last {0} backups": "آخر {0} نسخ احتياطية",
            "Automatic": "تلقائي",
            "Panel Saw": "منشار ألواح",
            Enabled: "مفعّل",
            Disabled: "معطّل",
            Daily: "يومي",
            Weekly: "أسبوعي",
        };
        let value = Object.prototype.hasOwnProperty.call(catalog, message) ? catalog[message] : message;
        (replacements || []).forEach((replacement, index) => {
            value = String(value).split(`{${index}}`).join(String(replacement));
        });
        return value;
    },
});
const arBackup = arModel.page(backupCurrent);
assert.equal(arBackup.sections[7].rows[2].value, "آخر 7 نسخ احتياطية");
assert.equal(arModel.catalogLabel(current, "optimization_catalog", "auto"), "تلقائي");

const restoreOnly = model.page({
    values: {},
    permissions: { can_restore_backups: true, sections: { backup_restore: { editable: false } } },
});
assert.equal(restoreOnly.sections.some(section => section.key === "backup_restore"), false);
assert.equal(restoreOnly.showBackupPanel, true);

const noLegacy = model.page({ values: {}, permissions: { sections: {} } });
assert.equal(noLegacy.hasLegacy, false);
assert.equal(noLegacy.legacy.length, 10, "legacy rows retain historical field labels even when values are absent");

console.log("Factory production settings view-model simulation passed");
