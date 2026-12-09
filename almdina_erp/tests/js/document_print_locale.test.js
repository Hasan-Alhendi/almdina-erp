"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../../public/js");

function read(relativePath) {
    return fs.readFileSync(path.join(root, relativePath), "utf8");
}

function escapeHtml(value) {
    return String(value)
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
}

const french = {
    "Special door": "Porte spéciale",
    "Add-ons": "Options",
    "Liner": "Doublure",
    "Back groove": "Rainure",
    "Door piece drawing {0}": "Dessin {0}",
    "Not specified": "Non précisé",
    "Side": "Côté",
    "All around": "Tout autour",
    "No customization": "Aucune personnalisation",
    "Draft": "Brouillon",
    "Customer": "Client",
    "Customer name": "Client",
    "Board size": "Dimensions du panneau",
    "Phone": "Téléphone",
    "Board": "Panneau",
    "Board specifications": "Spécifications du panneau",
    "Edge banding": "Chant",
    "Measurement details": "Détails des mesures",
    "Cost details": "Détails du coût",
    "Customer invoice document": "Facture client",
    "Edge color": "Couleur de chant",
    "Cutting machine": "Machine de coupe",
    "Door count": "Nombre de portes",
    "Order notes:": "Notes de commande :",
    "Measurements table": "Tableau des mesures",
    "Order measurements table": "Tableau des mesures de commande",
    "Custom": "Sur mesure",
    "Custom edge banding": "Chant personnalisé",
    "Type": "Type",
    "Width": "Largeur",
    "Length": "Longueur",
    "cm": "cm",
    "Edge type": "Type de chant",
    "Contact": "Contact",
    "Qty": "Qté",
    "Notes": "Notes",
    "Quotation details": "Détails du devis",
    "Description": "Description",
    "Quantity": "Quantité",
    "Unit": "Unité",
    "Unit price $": "Prix unitaire $",
    "Total $": "Total $",
    "Final total": "Total final",
    "No price lines are available for this order.": "Aucune ligne de prix.",
    "Order number:": "Numéro :",
    "Printed on:": "Imprimé le :",
    "Customer invoice": "Facture client",
    "Measurements": "Mesures",
    "Exceptional customization": "Personnalisation exceptionnelle",
    "Double Edge": "Double chant",
    "Full door double": "Double porte complète",
    "Recessed handle cutout": "Poignée encastrée",
    "Regular door": "Porte standard",
    "This documents the customer request and is not a manufacturing file.": "Ceci documente la demande.",
};

const arabic = {
    "Customer": "الزبون",
    "Customer name": "اسم الزبون",
    "Board size": "قياس اللوح",
    "Issued via MASAR — developed by Horizon Tech": "صادر عبر نظام مسار — من تطوير Horizon Tech",
    "Add-ons": "إضافات",
    "Liner": "لاينر",
    "Back groove": "فرزة ظهر",
    "Side": "ضلع",
    "Custom": "مخصص",
    "Measurements table": "جدول القياسات",
    "Measurement details": "تفاصيل القياسات",
    "Order measurements table": "جدول قياسات الطلب",
    "Board specifications": "مواصفات اللوح",
    "Edge banding": "القشاط",
    "Length": "الطول",
    "Width": "العرض",
    "cm": "سم",
    "Edge type": "نوع القشاط",
    "Contact": "للتواصل",
};

let active = french;
let pageDir = "ltr";

function translate(message, replacements) {
    const text = Object.prototype.hasOwnProperty.call(active, message) ? active[message] : message;
    if (!replacements) return text;
    return String(text).replace("{0}", String(replacements[0]));
}

const fakeWindow = {
    frappe: {
        boot: { lang: "fr" },
        utils: { escape_html: escapeHtml },
        datetime: { now_datetime: () => "2026-10-11 12:00:00" },
        ui: { form: { on() {} } },
        msgprint() {},
    },
};
fakeWindow.window = fakeWindow;

const context = vm.createContext({
    window: fakeWindow,
    document: {
        documentElement: {
            lang: "fr",
            getAttribute(name) {
                return name === "dir" ? pageDir : "fr";
            },
        },
        getElementById() { return null; },
        addEventListener() {},
    },
    frappe: fakeWindow.frappe,
    __: translate,
    console,
    Object,
    Map,
    Set,
    Array,
    Number,
    String,
    Boolean,
    Promise,
    Error,
});

vm.runInContext(read("almdina_locale.js"), context, { filename: "almdina_locale.js" });
vm.runInContext(read("door_cutting_order/printing/door_cutting_order_document_print_theme.js"), context, { filename: "theme.js" });
vm.runInContext(read("door_cutting_order/printing/door_cutting_order_document_print_presenter.js"), context, { filename: "presenter.js" });

fakeWindow.AlmdinaShapePrint = {
    hasVisual: () => true,
    css: "",
    notesCell(row, notes, options) {
        return `<figure data-caption="${escapeHtml(options.caption)}" data-label="${escapeHtml(options.label)}">${escapeHtml(notes)}</figure>`;
    },
};
fakeWindow.AlmdinaMultiEdgeBanding = {
    details() {
        return [
            { custom: true, edge_type: "PVC 1mm", side_label: "" },
            { custom: true, edge_type: "PVC 1mm", side_label: "" },
        ];
    },
};

const form = {
    doc: {
        name: "26-00089",
        customer: "أحمد",
        order_date: "2026-09-23",
        board_description: "لوح أبيض",
        board_length_cm: 244,
        board_width_cm: 122.5,
        edge_color: "أسود",
        default_edge_type: "PVC glossy 1mm",
        order_cutting_machine: "CNC",
        order_notes: "تسليم بعد الظهر",
        pieces: [{
            piece_type: "Special",
            width_cm: 80,
            length_cm: 210,
            qty: 2,
            notes: "مقبض",
            extra_liner: 1,
            extra_back_groove: 1,
        }],
    },
};

const quote = {
    kind: "customer_invoice",
    lines: [
        {
            type: "material",
            description: "ألواح MDF",
            quantity: 2,
            unit: "لوح",
            rate_usd: 12.5,
            amount_usd: 25,
            note: "ملاحظة السعر",
        },
        {
            type: "edge",
            description: "PVC 1mm",
            quantity: 4,
            unit: "m",
            rate_usd: 1,
            amount_usd: 4,
            note: "يتضمن أطرافًا مخصصة",
        },
        {
            type: "edge",
            description: "Default edge",
            quantity: 1,
            unit: "m",
            rate_usd: 1,
            amount_usd: 1,
            note: "طول من القشاط الافتراضي",
        },
    ],
    totals: [{ value_usd: 29 }],
};

const frenchHtml = fakeWindow.AlmdinaOrderDocumentPrint.html(
    form,
    "invoice",
    { print_factory_name: "Almadina" },
    quote,
    "0944123456"
);

assert.match(frenchHtml, /Issued via MASAR — developed by Horizon Tech/);
assert.match(frenchHtml, /0983876811/);
assert.match(frenchHtml, /data:image\/svg\+xml;base64,/);
assert.equal(frenchHtml.split('class="footer"').length - 1, 1);
assert.doesNotMatch(frenchHtml.split('class="footer"')[1], /Order number:|Printed on:|Numéro|Imprimé/);
assert.match(frenchHtml, /lang="fr"/);
assert.match(frenchHtml, /dir="ltr"/);
assert.match(frenchHtml, /direction:ltr/);
assert.match(frenchHtml, /Client/);
assert.match(frenchHtml, /Téléphone/);
assert.match(frenchHtml, /Spécifications du panneau/);
assert.match(frenchHtml, /<span class="shared-info-detail-label">Type de chant<\/span>/);
assert.match(frenchHtml, /Facture client/);
assert.match(frenchHtml, /Couleur de chant/);
assert.match(frenchHtml, /\.dco-unified-print-reference\{[^}]*color:#0062fc/);
assert.match(frenchHtml, /shared-info-customer/);
assert.match(frenchHtml, /shared-info-board/);
assert.match(frenchHtml, /\.shared-info\{grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
assert.match(frenchHtml, /Dimensions du panneau/);
assert.match(frenchHtml, /shared-info-production/);
assert.match(frenchHtml, /Porte spéciale/);
assert.match(frenchHtml, /<em>Sur mesure<\/em>/);
assert.match(frenchHtml, /Dessin 1/);
assert.match(frenchHtml, /Options: Doublure, Rainure/);
assert.match(frenchHtml, /Côté, Côté/);
assert.match(frenchHtml, /Détails des mesures/);
assert.match(frenchHtml, /Notes de commande :/);
assert.match(frenchHtml, /Personnalisation exceptionnelle/);
assert.match(frenchHtml, /Détails du coût/);
assert.match(frenchHtml, /أحمد/);
assert.match(frenchHtml, /لوح أبيض/);
assert.match(frenchHtml, /أسود/);
assert.match(frenchHtml, /تسليم بعد الظهر/);
assert.match(frenchHtml, /مقبض/);
assert.match(frenchHtml, /ألواح MDF/);
assert.match(frenchHtml, /ملاحظة السعر/);
assert.match(frenchHtml, /PVC 1mm/);
assert.match(frenchHtml, /CNC/);
assert.match(frenchHtml, /class="shared-info-metric" dir="ltr">244</);
assert.match(frenchHtml, /class="shared-info-metric" dir="ltr">122\.5</);
assert.doesNotMatch(frenchHtml, /244\.000|122\.500/);
assert.match(frenchHtml, /<span class="shared-info-detail-label">Type de chant<\/span>/);
assert.doesNotMatch(frenchHtml, /Type par défaut/);
assert.match(frenchHtml, /PVC glossy 1mm/);
assert.match(frenchHtml, /\$ 29\.00/);
assert.doesNotMatch(frenchHtml, /،/);
assert.doesNotMatch(frenchHtml, /خاصة|إضافات|على الداير|لا يوجد تخصيص|جدول القياسات|الزبون|الهاتف|لون القشاط|عدد الدرف|ملاحظات الطلب|غير محدد|ضلع|مسودة|تفاصيل عرض السعر|من القشاط الافتراضي|يتضمن أطرافًا مخصصة|تخصيص استثنائي/);

active = arabic;
pageDir = "rtl";
fakeWindow.frappe.boot.lang = "ar";
const arabicHtml = fakeWindow.AlmdinaOrderDocumentPrint.html(
    form,
    "measurements",
    { print_factory_name: "Almadina" },
    null,
    "0944123456"
);

assert.match(arabicHtml, /lang="ar"/);
assert.match(arabicHtml, /dir="rtl"/);
assert.match(arabicHtml, /direction:rtl/);
assert.match(arabicHtml, /اسم الزبون/);
assert.match(arabicHtml, /<em>مخصص<\/em>/);
assert.match(arabicHtml, /إضافات: لاينر، فرزة ظهر/);
assert.match(arabicHtml, /تفاصيل القياسات/);
assert.match(arabicHtml, /مواصفات اللوح/);
assert.match(arabicHtml, /قياس اللوح/);
assert.match(arabicHtml, /صادر عبر نظام مسار — من تطوير Horizon Tech/);
assert.doesNotMatch(arabicHtml, /معلومات التصنيع/);
assert.match(arabicHtml, /للتواصل/);
assert.match(arabicHtml, /0983876811/);
assert.match(arabicHtml, /مقبض/);
assert.match(arabicHtml, /PVC 1mm/);
const arabicHead = arabicHtml.split("<thead>")[1].split("</thead>")[0];
const arabicRow = arabicHtml.split("<tbody>")[1].split("</tr>")[0];
assert.ok(arabicHead.indexOf(">Notes<") < arabicHead.indexOf(">Custom edge banding<"));
assert.ok(arabicRow.indexOf("notes-cell") < arabicRow.indexOf("custom-edge-cell"));
assert.ok(arabicRow.indexOf("مقبض") < arabicRow.indexOf("PVC 1mm"));
assert.match(arabicHtml, /\.measurements th:nth-child\(6\),\.measurements td:nth-child\(6\)\{width:36%\}/);
assert.match(arabicHtml, /\.measurements th:nth-child\(7\),\.measurements td:nth-child\(7\)\{width:28%\}/);
const frenchHead = frenchHtml.split("<thead>")[1].split("</thead>")[0];
assert.ok(frenchHead.indexOf("Notes") < frenchHead.indexOf("Chant personnalisé"));
assert.doesNotMatch(arabicHtml, /<em>Custom<\/em>/);
assert.match(arabicHtml, /<span class="shared-info-detail-sep">×<\/span>/);
assert.match(arabicHtml, /<span class="shared-info-detail-unit">سم<\/span>/);
assert.match(arabicHtml, /<span class="shared-info-detail-label">نوع القشاط<\/span>/);
assert.doesNotMatch(arabicHtml, /النوع الافتراضي/);
assert.match(arabicHtml, /class="shared-info-metric" dir="ltr">244</);
assert.match(arabicHtml, /class="shared-info-metric" dir="ltr">122\.5</);
assert.match(arabicHtml, /unicode-bidi:isolate/);
assert.doesNotMatch(arabicHtml, /text-overflow:\s*ellipsis/);

const catalog = fs.readFileSync(path.resolve(__dirname, "../../translations/ar.csv"), "utf8");
for (const row of ["Length,الطول", "Width,العرض", "cm,سم", "Edge type,نوع القشاط", "Edge banding,القشاط", "Contact,للتواصل"]) {
    assert.ok(catalog.includes(row), row);
}

const longEdge = 'PVC <أبيض> & "مطبخ" بسماكة واحد مم للواجهات الطويلة جداً والمقاومة للرطوبة';
const longBoard = "MDF أبيض عالي اللمعان سماكة 18 مم وجهين ميلامين مقاوم للرطوبة للمطابخ الواسعة";
const longForm = {
    doc: {
        ...form.doc,
        board_description: longBoard,
        board_length_cm: "244.000",
        board_width_cm: "122.500",
        default_edge_type: longEdge,
        pieces: [{
            piece_type: "Regular",
            width_cm: 40,
            length_cm: 80,
            qty: 1,
            edge_long_right: 1,
        }],
    },
};
fakeWindow.AlmdinaMultiEdgeBanding.details = () => [];
const longHtml = fakeWindow.AlmdinaOrderDocumentPrint.html(
    longForm,
    "measurements",
    { print_factory_name: "Almadina" },
    null,
    ""
);
assert.match(longHtml, /class="shared-info-metric" dir="ltr">244</);
assert.match(longHtml, /class="shared-info-metric" dir="ltr">122\.5</);
assert.doesNotMatch(longHtml, /244\.000|122\.500/);
assert.ok(longHtml.includes(longBoard));
assert.ok(longHtml.includes('PVC &lt;أبيض&gt; &amp; &quot;مطبخ&quot; بسماكة واحد مم للواجهات الطويلة جداً والمقاومة للرطوبة'));
assert.doesNotMatch(longHtml, /<b>PVC/);
assert.match(longHtml, /class="custom-edge-empty"/);
assert.doesNotMatch(longHtml, /class="custom-edge-summary"/);

const blankForm = {
    doc: {
        ...form.doc,
        board_length_cm: null,
        board_width_cm: "  ",
        default_edge_type: "",
        full_board_length_mm: 9990,
        full_board_width_mm: 1220,
        pieces: [],
    },
};
const blankHtml = fakeWindow.AlmdinaOrderDocumentPrint.html(
    blankForm,
    "measurements",
    { print_factory_name: "Almadina" },
    null,
    ""
);
assert.equal(blankHtml.split('class="shared-info-metric" dir="ltr">—</span>').length - 1, 2);
assert.match(blankHtml, /class="shared-info-detail-value">—</);
assert.doesNotMatch(blankHtml, /9990|1220|shared-info-metric" dir="ltr">0</);

console.log("Browser print locale simulation passed");
