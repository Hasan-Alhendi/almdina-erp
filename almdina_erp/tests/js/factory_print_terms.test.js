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
const coloredTerms = '<p>على المعمل أن يقدم ضمن هذا <span style="color: rgb(255, 0, 0);">الملف</span> <span style="color: rgb(0, 0, 255);">تفاصيل</span> الطلب.</p>';
const colored = identityApi.sanitize(
    `${coloredTerms}<span style="background-color: #fff3bf; color: #111111"><strong><u>مهم</u></strong></span>`
    + '<p class="ql-align-center ql-indent-1"><span style="font-size: 18px">عنوان</span></p>'
    + '<a href="javascript:alert(1)">رابط</a><a href="https://example.com/terms">آمن</a>'
    + '<span style="color:#ffffff">أبيض</span>'
    + '<span style="color:#ffffff;background-color:#111111">عكس</span>'
);
assert.equal(identityApi.sanitize(colored), colored);
assert.match(colored, /style="color: #ff0000"/);
assert.match(colored, /style="color: #0000ff"/);
assert.match(colored, /style="color: #111111; background-color: #fff3bf"/);
assert.match(colored, /<strong><u>مهم<\/u><\/strong>/);
assert.match(colored, /style="text-align: center; padding-inline-start: 1\.5em"/);
assert.match(colored, /style="font-size: 18px"/);
assert.match(colored, /href="https:\/\/example.com\/terms" rel="noopener noreferrer"/);
assert.doesNotMatch(colored, /javascript:|style="color: #ffffff"(?!;)/);
assert.match(colored, /style="color: #ffffff; background-color: #111111"/);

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
assert.match(measurementsFooter, /صادر عبر نظام مسار — من تطوير Horizon Tech/);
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
assert.match(termsCss, /margin-top:2\.2mm/);
assert.match(termsCss, /border:0/);
assert.match(termsCss, /padding:0/);
assert.match(termsCss, /background:transparent/);
assert.doesNotMatch(termsCss, /border:\.7pt|border-radius:1\.8mm|padding:2\.2mm|background:#fff/);
const termsBodyCss = measurements.split(".factory-print-terms-body{")[1].split("}")[0];
assert.match(termsBodyCss, /color:#172033/);
assert.match(termsBodyCss, /print-color-adjust:exact/);
const printedColors = fakeWindow.AlmdinaOrderDocumentPrint.html(frm, "measurements", {
    ...identity,
    print_factory_terms_html: coloredTerms,
});
assert.match(printedColors, /style="color: #ff0000"/);
assert.match(printedColors, /style="color: #0000ff"/);
const printedInvoice = fakeWindow.AlmdinaOrderDocumentPrint.html(frm, "invoice", {
    ...identity,
    print_factory_terms_html: coloredTerms,
}, {
    kind: "customer_invoice",
    order_name: "DCO-TERMS",
    lines: [{ description: "Board", quantity: 1, unit: "board", rate_usd: 12, amount_usd: 12 }],
    totals: [{ value_usd: 12 }],
});
assert.match(printedInvoice, /style="color: #ff0000"/);
assert.equal(printedInvoice.includes("data-theme"), false);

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
