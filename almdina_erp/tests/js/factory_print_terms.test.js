"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");

function read(relative) {
    return fs.readFileSync(path.join(root, "public/js", relative), "utf8");
}

const fakeWindow = {
    frappe: {
        datetime: { now_datetime: () => "2026-12-03 11:00:00" },
        ui: { form: { on() {} } },
        utils: {
            escape_html(value) {
                return String(value ?? "")
                    .replace(/&/g, "&amp;")
                    .replace(/</g, "&lt;")
                    .replace(/>/g, "&gt;")
                    .replace(/"/g, "&quot;");
            },
        },
        call() { return Promise.resolve({ message: {} }); },
    },
    __: (message) => message,
};
fakeWindow.window = fakeWindow;
const context = vm.createContext({
    window: fakeWindow,
    document: {
        documentElement: { getAttribute: () => "rtl", lang: "ar" },
        getElementById() { return null; },
        addEventListener() {},
    },
    frappe: fakeWindow.frappe,
    __: fakeWindow.__,
    console,
    Object,
    Set,
    Array,
    String,
    Number,
    Promise,
    Error,
});

vm.runInContext(read("almdina_locale.js"), context, { filename: "locale.js" });
vm.runInContext(read("door_cutting_order/printing/door_cutting_order_print_identity.js"), context, { filename: "identity.js" });
vm.runInContext(read("door_cutting_order/printing/door_cutting_order_document_print_theme.js"), context, { filename: "theme.js" });
vm.runInContext(read("door_cutting_order/printing/door_cutting_order_document_print_presenter.js"), context, { filename: "presenter.js" });

const identityApi = fakeWindow.AlmdinaFactoryPrintIdentity;
const terms = "<p><strong>تأكد</strong></p><ol><li>أولاً</li></ol>";
const cleaned = identityApi.sanitize(
    `${terms}<script>alert(1)</script><p onclick="alert(1)">آمن</p><img src=x onerror="alert(1)">`
);
assert.match(cleaned, /<strong>تأكد<\/strong>/);
assert.match(cleaned, /<ol><li>أولاً<\/li><\/ol>/);
assert.match(cleaned, /<p>آمن<\/p>/);
assert.doesNotMatch(cleaned, /<script|onclick|<img|onerror/i);
assert.equal(identityApi.sanitize("<p></p>"), "");
assert.equal(identityApi.sanitize("<p><br></p>"), "");
assert.equal(identityApi.sanitize("<p>&nbsp;</p>"), "");
assert.equal(
    identityApi.sanitize('<p class="ql-align-right">عربي</p>'),
    '<p style="text-align: right">عربي</p>'
);

const frm = {
    doc: {
        name: "DCO-TERMS",
        customer: "Customer",
        order_date: "2026-12-03",
        order_notes: "ملاحظة الطلب",
        pieces: [{ piece_type: "Regular", width_cm: 40, length_cm: 70, qty: 1 }],
    },
};
const identity = identityApi.fallback();
const withTerms = {
    ...identity,
    print_factory_terms_html: `${terms}<script>bad()</script>`,
};
fakeWindow.AlmdinaFactoryPrintIdentity = identityApi;

const measurements = fakeWindow.AlmdinaOrderDocumentPrint.html(frm, "measurements", withTerms);
assert.equal(measurements.split('class="factory-print-terms"').length - 1, 1);
assert.ok(measurements.indexOf("ملاحظة الطلب") < measurements.indexOf('class="factory-print-terms"'));
assert.ok(measurements.indexOf('class="factory-print-terms"') < measurements.indexOf('class="footer"'));
const measurementsFooter = measurements.split('class="footer"')[1];
assert.match(measurementsFooter, /Issued via MASAR — developed by Horizon Tech/);
assert.match(measurementsFooter, /0983876811/);
assert.match(measurementsFooter, /data:image\/svg\+xml;base64,/);
assert.equal(measurements.includes("Factory Print Terms and Instructions"), false);
assert.equal(measurements.includes("factory-print-terms-title"), false);
assert.doesNotMatch(measurementsFooter, /Order number:|Printed on:/);
assert.equal(measurements.split('class="footer"').length - 1, 1);
assert.match(measurements, /<strong>تأكد<\/strong>/);
assert.doesNotMatch(measurements, /<script|bad\(\)/);
const termsCss = measurements.split(".factory-print-terms{")[1].split("}")[0];
assert.doesNotMatch(termsCss, /position:\s*fixed|overflow:\s*hidden|page-break-before:\s*always|height:\s*\d/);

const blank = fakeWindow.AlmdinaOrderDocumentPrint.html(frm, "measurements", {
    ...identity,
    print_factory_terms_html: "<p><br></p>",
});
assert.equal(blank.includes('class="factory-print-terms"'), false);

const invoice = fakeWindow.AlmdinaOrderDocumentPrint.html(frm, "invoice", withTerms, {
    kind: "customer_invoice",
    order_name: "DCO-TERMS",
    lines: [{ description: "Board", quantity: 1, unit: "board", rate_usd: 12, amount_usd: 12 }],
    totals: [{ value_usd: 12 }],
});
const priceTable = invoice.split('<table class="table invoice">')[1].split("</table>")[0];
assert.equal(priceTable.includes('class="factory-print-terms"'), false);
assert.equal(priceTable.includes("تأكد"), false);
assert.ok(invoice.indexOf("Final total") < invoice.indexOf('class="factory-print-terms"'));
assert.ok(invoice.indexOf('class="factory-print-terms"') < invoice.indexOf('class="footer"'));
assert.doesNotMatch(invoice.split('class="footer"')[1], /\$ 12|Final total/);
assert.match(invoice, /\$ 12\.00|\$ 12/);

const cuttingPlan = fs.readFileSync(
    path.join(root, "public/js/door_cutting_order/cutting_plan/door_cutting_order_cutting_plan_renderer.js"),
    "utf8"
);
const internalReport = fs.readFileSync(
    path.join(root, "public/js/door_cutting_order/costing/door_cutting_order_financial_documents_ux.js"),
    "utf8"
);
assert.equal(cuttingPlan.includes("print_factory_terms_html"), false);
assert.equal(cuttingPlan.includes("factory-print-terms"), false);
assert.equal(internalReport.includes("factory-print-terms"), false);

console.log("factory print terms ok");
