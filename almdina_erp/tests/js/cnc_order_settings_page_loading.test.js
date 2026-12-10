"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const appRoot = path.resolve(__dirname, "../..");
const pageSource = fs.readFileSync(
    path.join(appRoot, "almdina_erp/page/cnc_order_settings/cnc_order_settings.js"),
    "utf8"
);

const METHOD = "almdina_erp.almdina_erp.services.cnc_operational_file_service";
const DEPENDENCIES = Object.freeze([
    "/assets/almdina_erp/js/almdina_locale.js",
    "/assets/almdina_erp/js/cnc/cnc_field_labels.js",
    "/assets/almdina_erp/js/cnc/cnc_tool_picker.js",
]);
const EDITOR = "/assets/almdina_erp/js/cnc/order_operational_settings_ux.js";

// Exact Frappe 16.60.2 AssetManager.extn behavior. A .js?v=2 path returns
// "v=2", which this page-level simulation rejects like the real loader.
function frappeExtension(src) {
    let value = String(src || "");
    if (value.indexOf("?") !== -1) value = value.split("?").slice(-1)[0];
    return value.split(".").slice(-1)[0];
}

function payload() {
    return {
        order_name: "DCO-TEST-1",
        settings_revision: 3,
        cnc_machine: "CNC-01",
        machine_size: "130 × 280 cm",
        perimeter_join_mode: "separate",
        can_edit: true,
        profiles: [{ profile_id: "profile:cut", name: "Cut profile", tool_preset: "T9" }],
        machines: [{ name: "CNC-01", width_cm: 130, length_cm: 280 }],
        // Regression for the _public_tool_presets addition to the endpoint payload.
        presets: [{
            name: "T9",
            description: "6 mm cutter",
            tool_number: "9",
            diameter_mm: 6,
            rate_units: "mm/min",
            feed_rate_mm_min: 3000,
            plunge_rate_mm_min: 1200,
        }],
        sources: [{
            source_key: "cut_path",
            source_label: "cut path",
            default_name: "in",
            profile_id: "profile:cut",
            local_values: {
                tool_preset: "T9",
                tool_values: { tool_number: "9", diameter_mm: 6, rate_units: "mm/min" },
            },
        }],
    };
}

function serverMessage(message) {
    return JSON.stringify([JSON.stringify({ message })]);
}

function createRuntime({ fallback = false, assetFailure = false, serverFailure = null } = {}) {
    const requireCalls = [];
    const stylesheetCalls = [];
    const rpcCalls = [];
    const consoleErrors = [];
    const events = new Map();
    const listenerCounts = new Map();
    const mainListeners = new Map();
    const writes = [];

    const document = {
        documentElement: {
            lang: "ar",
            getAttribute(name) { return name === "dir" ? "rtl" : ""; },
        },
        body: { contains() { return true; } },
        head: { appendChild() {} },
        addEventListener() {},
        createElement() { return {}; },
    };
    const main = {
        dataset: {},
        ownerDocument: document,
        isConnected: true,
        _html: "",
        get innerHTML() { return this._html; },
        set innerHTML(value) {
            this._html = String(value || "");
            writes.push(this._html);
        },
        addEventListener(name, handler) {
            const handlers = mainListeners.get(name) || [];
            handlers.push(handler);
            mainListeners.set(name, handlers);
            listenerCounts.set(name, handlers.length);
        },
        removeEventListener(name, handler) {
            const handlers = (mainListeners.get(name) || []).filter(item => item !== handler);
            mainListeners.set(name, handlers);
            listenerCounts.set(name, handlers.length);
        },
        dispatch(name, event) {
            (mainListeners.get(name) || []).slice().forEach(handler => handler(event));
        },
        contains() { return true; },
        querySelector() { return null; },
        querySelectorAll() { return []; },
    };
    const wrapper = {
        main: null,
        classList: { add() {} },
        querySelector(selector) {
            return selector === ".layout-main-section" ? this.main : null;
        },
    };

    const sandbox = {
        Promise,
        Object,
        Array,
        String,
        Number,
        Boolean,
        Error,
        Set,
        Map,
        JSON,
        document,
        console: {
            log() {},
            debug() {},
            warn() {},
            error(...args) { consoleErrors.push(args); },
        },
        __(value) { return String(value); },
    };
    sandbox.window = sandbox;

    function evaluateAsset(asset) {
        if (asset.endsWith(".css")) return;
        const relative = asset.replace("/assets/almdina_erp/", "public/");
        const source = fs.readFileSync(path.join(appRoot, relative), "utf8");
        vm.runInContext(source, context, { filename: relative });
    }

    const frappe = {
        boot: { lang: "ar", user: { language: "ar" } },
        pages: { "cnc-order-settings": {} },
        get_route() { return ["cnc-order-settings", "DCO-TEST-1"]; },
        ready(callback) { if (typeof callback === "function") callback(); },
        require(items) {
            const group = Array.from(Array.isArray(items) ? items : [items], item => String(item));
            requireCalls.push(group);
            for (const asset of group) {
                const extension = frappeExtension(asset);
                if (!new Set(["js", "css"]).has(extension)) {
                    return Promise.reject(new TypeError(`No Frappe asset handler for ${extension}`));
                }
                if (assetFailure && asset === EDITOR) {
                    return Promise.reject(new Error(`Failed to load ${asset}`));
                }
                evaluateAsset(asset);
            }
            return Promise.resolve(group);
        },
        call(options) {
            rpcCalls.push(options);
            if (serverFailure) options.error(serverFailure);
            else {
                const data = payload();
                if (options.args.factory_seed || options.args.values?.cnc_machine === "CNC-FACTORY") {
                    data.cnc_machine = "CNC-FACTORY";
                    data.machines.push({ name: "CNC-FACTORY", width_cm: 130, length_cm: 280 });
                }
                options.callback({ message: data });
            }
        },
        ui: {
            make_app_page(options) {
                assert.equal(options.parent, wrapper);
                wrapper.main = main;
                return { parent: wrapper };
            },
        },
        utils: { escape_html: value => String(value == null ? "" : value) },
        confirm(_message, callback) { callback(); },
        show_alert() {},
        msgprint() {},
        set_route() {},
    };
    sandbox.frappe = frappe;
    sandbox.$ = target => {
        assert.equal(target, wrapper);
        return {
            off(name) {
                events.delete(name);
                return this;
            },
            on(name, callback) {
                events.set(name, callback);
                return this;
            },
        };
    };
    const context = vm.createContext(sandbox);

    if (!fallback) {
        sandbox.AlmdinaFrontend = {
            requireAssets(items) { return frappe.require(items); },
            ensureStylesheet(href, options) {
                stylesheetCalls.push({ href, options });
                return Promise.resolve({ href });
            },
            errorMessage(error, fallbackMessage) {
                const response = (error && error.responseJSON) || error || {};
                try {
                    const outer = JSON.parse(response._server_messages || "[]");
                    const first = outer.length ? JSON.parse(outer[0]) : null;
                    return first && first.message ? first.message : fallbackMessage;
                } catch (_error) {
                    return fallbackMessage;
                }
            },
        };
    }

    vm.runInContext(pageSource, context, { filename: "cnc_order_settings.js" });
    return {
        consoleErrors,
        events,
        frappe,
        listenerCounts,
        main,
        requireCalls,
        rpcCalls,
        stylesheetCalls,
        window: sandbox,
        wrapper,
        writes,
    };
}

async function openTwice(runtime) {
    runtime.frappe.pages["cnc-order-settings"].on_page_load(runtime.wrapper);
    const first = runtime.frappe.pages["cnc-order-settings"].on_page_show(runtime.wrapper);
    const second = runtime.frappe.pages["cnc-order-settings"].on_page_show(runtime.wrapper);
    await Promise.all([first, second]);
    const mounted = runtime.wrapper.__almdinaCncOrderSettingsMount;
    if (mounted && mounted.instance && mounted.instance.ready) await mounted.instance.ready;
}

(async () => {
    const cold = createRuntime();
    await openTwice(cold);

    assert.deepEqual(cold.requireCalls, [DEPENDENCIES.slice(), [EDITOR]]);
    assert.ok(cold.requireCalls.flat().every(asset => frappeExtension(asset) === "js"));
    assert.equal(cold.stylesheetCalls.length, 2);
    assert.ok(cold.stylesheetCalls.every(call => call.href.includes("?v=")), "direct CSS revisions stay intact");
    assert.equal(typeof cold.window.AlmdinaLocale.translate, "function");
    assert.equal(typeof cold.window.AlmdinaCncLabels.profileLabel, "function");
    assert.equal(typeof cold.window.AlmdinaCncToolPicker.bind, "function");
    assert.equal(typeof cold.window.AlmdinaOrderOperationalSettings.mount, "function");
    assert.equal(typeof cold.wrapper.__almdinaCncOrderSettingsMount.instance.getState, "function");
    assert.equal(typeof cold.wrapper.__almdinaCncOrderSettingsMount.instance.dispose, "function");
    assert.equal(typeof cold.frappe.pages["cnc-order-settings"].on_page_show, "function");
    assert.equal(typeof cold.wrapper.__almdinaCncOrderSettingsMount.instance.ready.then, "function");
    assert.equal(cold.rpcCalls.length, 1, "overlapping on_page_show calls mount and load once");
    assert.equal(cold.rpcCalls[0].method, `${METHOD}.get_cnc_order_operational_settings`);
    assert.equal(
        JSON.stringify(cold.rpcCalls[0].args),
        JSON.stringify({ order_name: "DCO-TEST-1", factory_seed: 0 })
    );
    assert.equal(cold.rpcCalls[0].silent, true);
    assert.equal(typeof cold.wrapper.__almdinaCncOrderSettingsMount.instance.getState().presets[0], "object");
    assert.ok(cold.main.innerHTML.includes("dco-operational-order"), "source list is rendered");
    assert.ok(cold.main.innerHTML.includes("dco-tool-picker"), "real tool picker markup is rendered");
    assert.ok(cold.main.innerHTML.includes("Cut profile"), "profile labels reach the editor");
    assert.ok(cold.main.innerHTML.includes("T9"), "the public tool preset reaches the editor");
    assert.equal(cold.consoleErrors.length, 0);

    const restoreButton = {
        closest(selector) { return selector === "button" ? this : null; },
        hasAttribute(name) { return name === "data-restore-factory"; },
    };
    cold.main.dispatch("click", { target: restoreButton });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(cold.rpcCalls[1].args.factory_seed, 1);
    assert.match(cold.main.innerHTML, /value="CNC-FACTORY" selected/);

    const saveButton = {
        closest(selector) { return selector === "button" ? this : null; },
        hasAttribute(name) { return name === "data-save-order-settings"; },
        getAttribute() { return null; },
    };
    cold.main.dispatch("click", { target: saveButton });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(cold.rpcCalls.length, 3, "the mounted editor wires the save endpoint");
    assert.equal(cold.rpcCalls[2].method, `${METHOD}.save_cnc_order_operational_settings`);
    assert.equal(cold.rpcCalls[2].args.base_revision, 3);
    assert.equal(cold.rpcCalls[2].args.values.cnc_machine, "CNC-FACTORY");

    const listenersBeforeRevisit = new Map(cold.listenerCounts);
    cold.events.get("hide.almdinaCncOrderSettings")();
    await cold.frappe.pages["cnc-order-settings"].on_page_show(cold.wrapper);
    assert.equal(
        cold.rpcCalls.filter(call =>
            call.method === `${METHOD}.get_cnc_order_operational_settings` && !call.args.factory_seed
        ).length,
        1,
        "revisit preserves the draft without a duplicate read"
    );
    assert.deepEqual(cold.listenerCounts, listenersBeforeRevisit, "revisit does not duplicate listeners");

    const fallback = createRuntime({ fallback: true });
    await openTwice(fallback);
    assert.deepEqual(fallback.requireCalls, [
        [
            "/assets/almdina_erp/css/door_cutting_order_operational_files.css",
            "/assets/almdina_erp/css/cnc_order_settings.css",
        ],
        DEPENDENCIES.slice(),
        [EDITOR],
    ]);
    assert.ok(
        fallback.requireCalls.flat().every(asset => !asset.includes("?")),
        "the frappe.require fallback never receives query revisions"
    );
    assert.equal(fallback.rpcCalls.length, 1);

    const assetError = createRuntime({ assetFailure: true });
    await openTwice(assetError);
    assert.equal(assetError.rpcCalls.length, 0);
    assert.equal(assetError.consoleErrors.length, 1, "the original asset failure is logged once");
    assert.match(assetError.consoleErrors[0][0], /interface bootstrap failed/);
    assert.match(assetError.consoleErrors[0][1].message, /Failed to load/);
    assert.equal((assetError.main.innerHTML.match(/role="alert"/g) || []).length, 1);
    assert.match(assetError.main.innerHTML, /Order settings interface could not be loaded/);

    const rejection = {
        status: 417,
        responseJSON: {
            exc_type: "ValidationError",
            _server_messages: serverMessage("The order settings are unavailable for this order."),
        },
    };
    const serverError = createRuntime({ serverFailure: rejection });
    await openTwice(serverError);
    assert.equal(serverError.rpcCalls.length, 1);
    assert.equal(serverError.consoleErrors.length, 1, "the original server failure is logged once");
    assert.equal(serverError.consoleErrors[0][1], rejection);
    assert.equal((serverError.main.innerHTML.match(/role="alert"/g) || []).length, 1);
    assert.match(serverError.main.innerHTML, /The order settings are unavailable for this order/);
    assert.ok(!serverError.main.innerHTML.includes("Loading order operational settings"));

    console.log("CNC order settings page loading and lifecycle regression passed");
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
