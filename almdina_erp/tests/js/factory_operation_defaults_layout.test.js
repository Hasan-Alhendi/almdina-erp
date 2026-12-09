"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const css = fs.readFileSync(path.join(root, "public/css/factory_production_settings.css"), "utf8");
const translations = fs.readFileSync(path.join(root, "translations/ar.csv"), "utf8");

const sandbox = {
    document: { documentElement: { getAttribute() { return "rtl"; } } },
    AlmdinaUi: {
        button(options) {
            const attrs = options.attrs || {};
            const extra = Object.keys(attrs).map(key => ` ${key}="${attrs[key]}"`).join("");
            return `<button type="button" class="${options.className || ""}"${extra}>${options.label || ""}</button>`;
        },
        badge(options) {
            return `<span>${options.label || ""}</span>`;
        },
    },
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(
    fs.readFileSync(path.join(root, "public/js/factory_production_settings/renderer.js"), "utf8"),
    sandbox,
    { filename: "renderer.js" }
);

let pageHtml = "";
const renderer = sandbox.AlmdinaFactoryProductionSettingsRenderer.create({
    $body: { html(value) { pageHtml = String(value); return this; } },
    escapeHtml(value) { return String(value ?? ""); },
    translate(message) { return message; },
});

renderer.renderOperationalFiles({
    operationalFiles: {
        editable: true,
        defaultsEditable: true,
        presetCount: 1,
        machineCount: 1,
        profileCount: 1,
        profiles: [{ profile_id: "profile:cut", name: "Cut profile", enabled: 1 }],
        operationDefaults: [
            { source_key: "liner", source_label: "Liner", default_name: "My liner", profile_id: "profile:cut" },
            { source_key: "cut_path", source_label: "CUT", default_name: "My cut", profile_id: "" },
        ],
    },
});

function article(section) {
    const marker = `data-section="${section}"`;
    const start = pageHtml.indexOf(marker);
    assert.ok(start > 0, section);
    const open = pageHtml.lastIndexOf("<article", start);
    return pageHtml.slice(open, pageHtml.indexOf("</article>", start) + "</article>".length);
}

const defaults = article("cnc_operation_defaults");
const profiles = article("cnc_profiles");
assert.match(defaults, /aps-operation-defaults-save[^>]*>Save settings</);
assert.equal(defaults.includes("Choose a default name and machining profile"), false);
assert.equal(defaults.includes("aps-section-desc"), false);
assert.match(profiles, /aps-section-desc/);
assert.match(defaults, /aps-operation-defaults__head/);
assert.equal((defaults.match(/aps-operation-defaults__head/g) || []).length, 1);
assert.equal((defaults.match(/data-operation-default /g) || []).length, 2);
assert.match(defaults, /data-default-name value="My liner"/);
assert.match(defaults, /data-default-name value="My cut"/);
assert.match(defaults, /data-default-profile/);
assert.match(defaults, /data-operation-default-move="earlier"/);
assert.match(defaults, /data-operation-default-move="later"/);
assert.match(defaults, /aps-operation-default__label">Default operation name/);
assert.match(defaults, /Vector Source/);
assert.match(defaults, /Sequence/);
assert.ok(defaults.indexOf("aps-section-titles") < defaults.indexOf("aps-section-tools"));
assert.ok(defaults.indexOf("aps-operation-defaults__head") < defaults.indexOf("data-operation-default"));

const scoped = css.slice(css.indexOf('[data-section="cnc_operation_defaults"]'));
assert.match(css, /\.aps-section\[data-section="cnc_operation_defaults"\]\s*\{[^}]*grid-column:\s*1\s*\/\s*-1;/);
assert.match(css, /container:\s*aps-defaults\s*\/\s*inline-size;/);
assert.match(scoped, /padding-inline:/);
assert.match(scoped, /min-inline-size:\s*0;/);
assert.match(scoped, /@container aps-defaults \(min-width: 42rem\)/);
assert.match(scoped, /@container aps-defaults \(max-width: 41\.99rem\)/);
assert.equal(css.includes("minmax(10rem, 1.2fr)"), false);
assert.match(translations, /Save settings,حفظ الإعدادات/);
assert.match(translations, /Vector Source,مصدر المتجهات/);

console.log("factory_operation_defaults_layout.test.js: ok");
