(() => {
    "use strict";

    function esc(value) {
        return String(value ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }

    function contactLines(value) {
        return String(value || "")
            .split(/\r?\n/)
            .map(line => line.trim())
            .filter(Boolean);
    }

    function headerHtml(identity = {}, options = {}) {
        const contacts = contactLines(identity.print_factory_contacts);
        const title = String(options.title || "").trim();
        const reference = String(options.reference || "").trim();
        const date = String(options.date || "").trim();
        const meta = String(options.meta || "").trim();
        const badge = String(options.badge || "").trim();
        const badgeClass = String(options.badgeClass || "").trim();

        return `<header class="dco-unified-print-header">
            <div class="dco-unified-print-brand">
                <div class="dco-unified-print-factory-name">${esc(identity.print_factory_name || "")}</div>
                <div class="dco-unified-print-factory-description">${esc(identity.print_factory_description || "")}</div>
                <div class="dco-unified-print-factory-address">${esc(identity.print_factory_address || "")}</div>
                ${contacts.length ? `<div class="dco-unified-print-factory-contacts">${contacts.map(line => `<span>${esc(line)}</span>`).join("")}</div>` : ""}
            </div>
            <div class="dco-unified-print-document">
                <h1>${esc(title)}</h1>
                ${reference ? `<div class="dco-unified-print-reference">${esc(reference)}</div>` : ""}
                ${date ? `<div class="dco-unified-print-date">${esc(date)}</div>` : ""}
                ${meta ? `<div class="dco-unified-print-meta">${esc(meta)}</div>` : ""}
                ${badge ? `<div class="dco-unified-print-badge ${esc(badgeClass)}">${esc(badge)}</div>` : ""}
            </div>
        </header>`;
    }


    function fontCss() {
        return `
            @font-face{font-family:"IBM Plex Sans Arabic";src:url("/assets/almdina_erp/fonts/masar-print/IBMPlexSansArabic-Regular.ttf") format("truetype");font-style:normal;font-weight:400;font-display:swap}
            @font-face{font-family:"IBM Plex Sans Arabic";src:url("/assets/almdina_erp/fonts/masar-print/IBMPlexSansArabic-SemiBold.ttf") format("truetype");font-style:normal;font-weight:600;font-display:swap}
            @font-face{font-family:"IBM Plex Sans Arabic";src:url("/assets/almdina_erp/fonts/masar-print/IBMPlexSansArabic-Bold.ttf") format("truetype");font-style:normal;font-weight:700;font-display:swap}
            @font-face{font-family:"Inter";src:url("/assets/almdina_erp/fonts/masar-print/Inter-Variable.ttf") format("truetype");font-style:normal;font-weight:100 900;font-display:swap}
        `;
    }

    const FOOTER_PHONE = "0983876811";
    const FOOTER_LOGO = "/assets/almdina_erp/images/masar/MASAR-print-horizontal.svg";
    const FOOTER_LABEL = "Issued via MASAR — developed by Horizon Tech";
    const FOOTER_CONTACT = "Contact";

    function footerCopy(translate) {
        const locale = window.AlmdinaLocale;
        const language = locale && typeof locale.currentLanguage === "function"
            ? locale.currentLanguage()
            : window.frappe?.boot?.lang || "";
        const arabic = /^ar(?:[-_]|$)/i.test(language);
        const label = translate(FOOTER_LABEL);
        const contact = translate(FOOTER_CONTACT);
        return {
            label: arabic && label === FOOTER_LABEL
                ? "صادر عبر نظام مسار — من تطوير Horizon Tech" : label,
            contact: arabic && contact === FOOTER_CONTACT ? "للتواصل" : contact,
        };
    }

    function footerHtml(translate, includeContact = true) {
        const copy = footerCopy(translate);
        const label = esc(copy.label);
        const contact = includeContact
            ? `<span class="footer-contact"><span class="footer-contact-label">${esc(copy.contact)}:</span> <span class="footer-contact-value" dir="ltr">${FOOTER_PHONE}</span></span>`
            : "";
        return `<div class="footer"><img class="developer-signature__logo" src="${FOOTER_LOGO}" alt="MASAR"><div class="footer-copy" dir="auto"><span class="developer-signature__label">${label}</span>${contact}</div></div>`;
    }

    function footerCss() {
        return `
            .footer{position:static;display:flex;direction:ltr;justify-content:space-between;align-items:center;gap:3mm;margin:0;padding:1.2mm 0 2.4mm;border-top:.45pt solid #d3dce8;background:#fff;color:#64748b;font-size:7pt;font-weight:400;line-height:1.35;break-inside:avoid;page-break-inside:avoid}
            .footer-copy{text-align:right;min-width:0;overflow-wrap:anywhere}
            .footer-contact{display:block;color:inherit;font-size:7pt;font-weight:400}
            .footer-contact-value{direction:ltr;unicode-bidi:isolate;font-variant-numeric:tabular-nums}
            .developer-signature__logo{height:6mm;width:24mm;object-fit:contain;background:transparent;box-shadow:none}
            .developer-signature__fallback{color:#0d223b;font-size:8pt;font-weight:700}
        `;
    }

    function cssString(value) {
        return '"' + String(value).replace(/[\\'"<>\r\n\f]/g, character =>
            "\\" + character.codePointAt(0).toString(16) + " "
        ) + '"';
    }

    function pageFooterCss(translate, direction) {
        const { label, contact } = footerCopy(translate);
        const line = value => direction === "rtl" ? "\u202B" + value + "\u202C" : value;
        const copy = cssString(
            line(label.replace("Horizon Tech", "\u2066Horizon Tech\u2069")) + "\n"
            + line(contact + ": \u2066" + FOOTER_PHONE + "\u2069")
        );
        return `
            @page{
                @bottom-left{content:url("${FOOTER_LOGO}");width:30%;border-top:.45pt solid #d3dce8;margin-bottom:3mm;padding-top:1mm;text-align:left;vertical-align:middle;-webkit-print-color-adjust:exact;print-color-adjust:exact}
                @bottom-right{content:${copy};width:70%;border-top:.45pt solid #d3dce8;margin-bottom:3mm;padding-top:1mm;vertical-align:middle;white-space:pre-line;direction:${direction};text-align:right;font:400 7pt/1.35 Inter,"IBM Plex Sans Arabic",Tahoma,"Segoe UI",Arial,sans-serif;color:#64748b}
            }
            @media print{.footer{display:none}}
        `;
    }

    async function preparePageFooter(doc) {
        if (typeof window.CSSMarginRule !== "function") return;
        const image = doc.querySelector(".footer .developer-signature__logo");
        if (!image) return;
        // A print margin image can be omitted by Chromium when it only has
        // an external URL. Embed the already approved SVG in the print document.
        try {
            const response = await window.fetch(image.src);
            if (!response.ok) return;
            const source = await response.text();
            if (!/<svg(?:\s|>)/i.test(source)) return;
            const uri = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(source);
            const embedded = new doc.defaultView.Image();
            embedded.src = uri;
            await embedded.decode();
            const style = doc.createElement("style");
            style.textContent = `@page{@bottom-left{content:url(${cssString(uri)})}}`;
            doc.head.appendChild(style);
        } catch (_error) {
            // Keep the external image or the ordinary in-flow fallback.
        }
    }

    function headerCss() {
        return `
            .dco-unified-print-header{display:grid;grid-template-columns:minmax(0,1.7fr) minmax(42mm,.62fr);align-items:start;gap:5mm;padding-bottom:1.5mm;margin-bottom:1.6mm;border-bottom:.9pt solid #0062fc}
            .dco-unified-print-brand{min-width:0;text-align:right;line-height:1.25;overflow-wrap:anywhere}
            .dco-unified-print-factory-name{font-size:14pt;font-weight:700;line-height:1.15;color:#0d223b}
            .dco-unified-print-factory-description{margin-top:.55mm;font-size:6.8pt;font-weight:800;line-height:1.35;color:#394550}
            .dco-unified-print-factory-address{margin-top:.42mm;font-size:6.35pt;font-weight:650;line-height:1.35;color:#5d6874}
            .dco-unified-print-factory-contacts{display:flex;flex-wrap:wrap;gap:.4mm 2.3mm;margin-top:.45mm;font-size:6.1pt;font-weight:700;line-height:1.3;color:#4f5a65}
            .dco-unified-print-factory-contacts span{white-space:nowrap}
            .dco-unified-print-document{min-width:0;text-align:left}
            .dco-unified-print-document h1{margin:0;font-size:11pt;font-weight:700;line-height:1.15;letter-spacing:-.05pt;color:#0d223b}
            .dco-unified-print-reference{margin-top:.7mm;font-size:19pt;font-weight:700;line-height:1.05;letter-spacing:.1pt;color:#0062fc;direction:ltr;unicode-bidi:plaintext;overflow-wrap:anywhere}
            .dco-unified-print-date{margin-top:.75mm;font-size:6.7pt;font-weight:750;line-height:1.35;color:#5d6874;direction:ltr;unicode-bidi:plaintext}
            .dco-unified-print-meta{margin-top:.8mm;font-size:6.5pt;font-weight:700;line-height:1.4;color:#5d6874;overflow-wrap:anywhere}
            .dco-unified-print-badge{display:inline-block;margin-top:1.2mm;padding:.8mm 1.6mm;border:.75pt solid #8c1d1d;border-radius:1.6mm;background:#fff0f0;color:#8c1d1d;font-size:6.3pt;font-weight:900;line-height:1.2}
        `;
    }

    function documentDirection() {
        const locale = window.AlmdinaLocale;
        const direction = locale && typeof locale.direction === "function"
            ? String(locale.direction() || "")
            : "";
        return direction === "ltr" ? "ltr" : "rtl";
    }

    function css(mode, shapeCss = "", translate = window.__ || (value => value)) {
        const measurements = mode === "measurements";
        const direction = documentDirection();
        // Native page margin boxes keep content and footer in disjoint regions.
        const pageMargin = measurements ? "6mm 6mm 15mm" : "7mm 7mm 15mm";
        const bodyPadding = "0";
        const bodySize = measurements ? "8.1pt" : "8.5pt";
        const tableSize = measurements ? "7.65pt" : "8.05pt";
        const rowPadding = measurements ? "1.05mm 1.1mm" : "1.35mm 1.3mm";
        const sketchHeight = measurements ? "27mm" : "31mm";
        const sketchWidth = measurements ? "54mm" : "62mm";

        return `
            @page{size:A4 portrait;margin:${pageMargin}}
            *{box-sizing:border-box}
            html,body{margin:0;padding:0;background:#fff;color:#0d223b;direction:${direction};font-family:Inter,"IBM Plex Sans Arabic",Tahoma,"Segoe UI",Arial,sans-serif}
            body{padding:${bodyPadding};font-size:${bodySize};line-height:1.28;-webkit-print-color-adjust:exact;print-color-adjust:exact;font-variant-numeric:tabular-nums}
            ${fontCss()}
            ${headerCss()}
            .info{display:grid;gap:1.2mm;margin:0 0 2.2mm}
            .shared-info{grid-template-columns:repeat(4,minmax(0,1fr));gap:0;border:.55pt solid #d3dce8;border-radius:1.3mm;background:#f2f5f9;overflow:hidden}
            .financial-info{grid-template-columns:repeat(4,minmax(0,1fr));margin-top:1.2mm}
            .info>div{min-width:0;padding:1.05mm 1.5mm;border:.55pt solid #e4e8ee;border-radius:1.5mm;background:#f4f6f8;line-height:1.25;overflow-wrap:anywhere}
            .shared-info>div{display:grid;align-content:center;gap:.45mm;min-width:0;padding:1.1mm 1.5mm;border:0;border-radius:0;background:transparent;text-align:start}
            .shared-info>div+div{border-inline-start:.55pt solid #d3dce8}
            .info b{display:block;margin-bottom:.55mm;color:#64748b;font-size:6.5pt;font-weight:600}
            .shared-info-line,.shared-info-phone,.shared-info-detail{display:block;min-width:0;color:#3d434b;font-size:7pt;font-weight:400;line-height:1.3;overflow-wrap:anywhere}
            .shared-info-detail-label,.shared-info-phone-label{color:#64748b;font-size:6.5pt;font-weight:400}
            .shared-info-detail-value,.shared-info-phone-value{font-weight:600;color:#0d223b}
            .shared-info>div>:first-child .shared-info-detail-value{font-size:8pt;font-weight:700}
            .shared-info-phone-value,.shared-info-metric,.shared-info-size-values{direction:ltr;unicode-bidi:isolate;font-variant-numeric:tabular-nums}
            .shared-info-size-values{white-space:nowrap;font-weight:600;color:#0d223b}
            .shared-info-detail-sep,.shared-info-detail-unit{white-space:nowrap}
            .title{margin:${measurements ? "1.4mm" : "1.8mm"} 0 1mm;padding-inline-start:1.6mm;border-inline-start:1.6pt solid #0062fc;font-size:10pt;font-weight:700;color:#0d223b}
            .table{width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed;border:0;border-radius:0;overflow:visible}
            .table thead{display:table-header-group}
            .table th,.table td{padding:${rowPadding};text-align:center;vertical-align:middle;border-inline-start:.55pt solid #d3dce8;border-bottom:.55pt solid #d3dce8;line-height:1.2}
            .table th:last-child,.table td:last-child{border-inline-end:.55pt solid #d3dce8}
            .table thead th{border-top:.55pt solid #d3dce8}
            .table th{background:#0d223b;color:#fff;font-size:${measurements ? "7.15pt" : "7.45pt"};font-weight:900;white-space:nowrap}
            .table tr{break-inside:avoid;page-break-inside:avoid}
            .right{text-align:right!important;white-space:normal}
            .measurements{font-size:${tableSize}}
            .table tbody tr:nth-child(even){background:#f2f5f9}
            .measurements th:nth-child(1),.measurements td:nth-child(1){width:4%}
            .measurements th:nth-child(2),.measurements td:nth-child(2){width:8%}
            .measurements th:nth-child(3),.measurements td:nth-child(3),.measurements th:nth-child(4),.measurements td:nth-child(4){width:9%}
            .measurements th:nth-child(5),.measurements td:nth-child(5){width:6%}
            .measurements th:nth-child(6),.measurements td:nth-child(6){width:36%}
            .measurements th:nth-child(7),.measurements td:nth-child(7){width:28%}
            .dimension{display:inline-flex;min-width:12mm;flex-direction:column;align-items:center;gap:.35mm;line-height:1}
            .dimension b{font-size:${measurements ? "9pt" : "9.35pt"};font-weight:900}
            .dimension-lines{display:flex;min-height:1.7mm;flex-direction:column;align-items:center;gap:.35mm}
            .dimension-edge-line{display:block;width:9mm;height:.55pt;border-radius:999px;background:#172033}
            .dimension-edge-line.is-custom-edge{background:#2563eb}
            .dimension-lines-0{visibility:hidden}
            .custom-edge-empty{display:block;min-height:2mm}
            .custom-edge-summary{display:grid;gap:.8mm}
            .custom-edge-line{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.25fr) auto;align-items:center;gap:1mm;padding:.8mm 1.1mm;border:.7pt solid #d7b54b;border-radius:1.6mm;background:#fff8df;text-align:right}
            .custom-edge-line span{font-size:${measurements ? "6.65pt" : "6.95pt"};font-weight:800;color:#4c5258}
            .custom-edge-line b{font-size:${measurements ? "7.15pt" : "7.45pt"};font-weight:900;overflow-wrap:anywhere}
            .custom-edge-line em{padding:.25mm 1mm;border:.65pt solid currentColor;border-radius:999px;color:#805b00;font-size:${measurements ? "5.9pt" : "6.15pt"};font-style:normal;font-weight:900;white-space:nowrap}
            .notes-cell{font-size:${measurements ? "7.35pt" : "7.65pt"};line-height:1.35}
            .row-with-drawing td{padding-top:1.6mm;padding-bottom:1.6mm}
            .invoice{font-size:8.05pt;break-inside:avoid;page-break-inside:avoid}
            .invoice th,.invoice td{padding:1.4mm 1.5mm}
            .invoice th:nth-child(1),.invoice td:nth-child(1){width:5%}
            .invoice th:nth-child(2),.invoice td:nth-child(2){width:47%}
            .invoice th:nth-child(3),.invoice td:nth-child(3){width:11%}
            .invoice th:nth-child(4),.invoice td:nth-child(4){width:10%}
            .invoice th:nth-child(5),.invoice td:nth-child(5),.invoice th:nth-child(6),.invoice td:nth-child(6){width:13.5%}
            .invoice-description{line-height:1.32}
            .line-note{display:block;margin-top:.65mm;color:#66717c;font-size:6.8pt;font-weight:500;line-height:1.3}
            .total{display:flex;direction:rtl;justify-content:space-between;align-items:center;width:52%;margin:2.4mm auto 0 0;padding:2mm 2.5mm;border:0;border-radius:1.2mm;background:#0d223b;color:#fff;font-size:10pt;font-weight:700}
            .total span:last-child{font-size:18pt;direction:ltr;unicode-bidi:isolate}
            .order-note{margin-top:2.2mm;padding:1.7mm 2mm;border:.7pt solid #b9c0c7;border-radius:1.8mm;font-size:7.5pt;line-height:1.4}
            ${footerCss()}
            .footer{margin-top:3mm}
            ${typeof window.CSSMarginRule === "function" ? pageFooterCss(translate, direction) : ""}
            .factory-print-terms{margin-top:2.2mm;padding:2.2mm 2.6mm;border:.7pt solid #d5dbe1;border-radius:1.8mm;background:#fff;break-inside:auto;page-break-inside:auto}
            .factory-print-terms-body{font-size:8pt;line-height:1.45;overflow-wrap:anywhere}
            .factory-print-terms-body p{margin:0 0 1mm}
            .factory-print-terms-body p:last-child{margin-bottom:0}
            .factory-print-terms-body ol,.factory-print-terms-body ul{margin:.4mm 0 1mm;padding-inline-start:5mm}
            .factory-print-terms-body li{margin:0 0 .4mm}
            .factory-print-terms-body strong,.factory-print-terms-body b{font-weight:800}
            ${shapeCss}
            .dco-piece-notes{gap:1.1mm}
            .dco-piece-notes-text{font-size:${measurements ? "7.6pt" : "7.9pt"};font-weight:650;line-height:1.4}
            .dco-piece-sketch{padding:1mm 1.2mm .7mm;border:.7pt solid #aeb7bf;border-radius:1.8mm;background:#fff}
            .dco-piece-sketch>svg{width:100%;height:${sketchHeight};max-width:${sketchWidth};margin:0 auto;overflow:visible}
            .dco-piece-sketch figcaption{margin-top:.5mm;color:#5e6974;font-size:6.7pt;font-weight:800;line-height:1.2}
            @media print{a{color:inherit;text-decoration:none}}
        `;
    }

    window.AlmdinaOrderDocumentPrintTheme = Object.freeze({
        css,
        headerCss,
        headerHtml,
        fontCss,
        footerHtml,
        footerCss,
        preparePageFooter,
    });
})();