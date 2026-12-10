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
                ${!reference && meta ? `<div class="dco-unified-print-meta">${esc(meta)}</div>` : ""}
                ${badge ? `<div class="dco-unified-print-badge ${esc(badgeClass)}">${esc(badge)}</div>` : ""}
            </div>
        </header>`;
    }

    function headerCss() {
        return `
            .dco-unified-print-header{display:grid;grid-template-columns:minmax(0,1.7fr) minmax(42mm,.62fr);align-items:start;gap:5mm;padding-bottom:1.5mm;margin-bottom:1.6mm;border-bottom:1.2pt solid #172033}
            .dco-unified-print-brand{min-width:0;text-align:right;line-height:1.25;overflow-wrap:anywhere}
            .dco-unified-print-factory-name{font-size:12.8pt;font-weight:950;line-height:1.05;color:#172033}
            .dco-unified-print-factory-description{margin-top:.55mm;font-size:6.8pt;font-weight:800;line-height:1.35;color:#394550}
            .dco-unified-print-factory-address{margin-top:.42mm;font-size:6.35pt;font-weight:650;line-height:1.35;color:#5d6874}
            .dco-unified-print-factory-contacts{display:flex;flex-wrap:wrap;gap:.4mm 2.3mm;margin-top:.45mm;font-size:6.1pt;font-weight:700;line-height:1.3;color:#4f5a65}
            .dco-unified-print-factory-contacts span{white-space:nowrap}
            .dco-unified-print-document{min-width:0;text-align:left}
            .dco-unified-print-document h1{margin:0;font-size:10.8pt;font-weight:900;line-height:1.08;letter-spacing:-.05pt;color:#394550}
            .dco-unified-print-reference{margin-top:.7mm;font-size:15.6pt;font-weight:950;line-height:1.05;letter-spacing:.1pt;color:#2563eb;direction:ltr;unicode-bidi:plaintext;overflow-wrap:anywhere}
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

    function css(mode, shapeCss = "") {
        const measurements = mode === "measurements";
        const direction = documentDirection();
        const pageMargin = "0";
        const bodyPadding = measurements ? "6mm 6mm 12mm" : "7mm 7mm 12mm";
        const bodySize = measurements ? "8.1pt" : "8.5pt";
        const tableSize = measurements ? "7.65pt" : "8.05pt";
        const rowPadding = measurements ? "1.05mm 1.1mm" : "1.35mm 1.3mm";
        const sketchHeight = measurements ? "27mm" : "31mm";
        const sketchWidth = measurements ? "54mm" : "62mm";
        const defaultEdgeMarkColor = (
            window.AlmdinaEdgeDisplay && window.AlmdinaEdgeDisplay.EDGE_BAND_DEFAULT_COLOR
        ) || "#d00000";

        return `
            @page{size:A4 portrait;margin:${pageMargin}}
            *{box-sizing:border-box}
            html,body{margin:0;padding:0;background:#fff;color:#172033;direction:${direction};font-family:Tahoma,"Segoe UI",Arial,sans-serif}
            body{padding:${bodyPadding};font-size:${bodySize};line-height:1.28;-webkit-print-color-adjust:exact;print-color-adjust:exact;font-variant-numeric:tabular-nums}
            ${headerCss()}
            .info{display:grid;gap:1.2mm;margin:0 0 2.2mm}
            .shared-info{grid-template-columns:minmax(0,.95fr) minmax(0,1.15fr) minmax(0,1.55fr)}
            .financial-info{grid-template-columns:repeat(4,minmax(0,1fr));margin-top:1.2mm}
            .info>div{min-width:0;padding:1.05mm 1.5mm;border:.55pt solid #e4e8ee;border-radius:1.5mm;background:#f4f6f8;line-height:1.25;overflow-wrap:anywhere}
            .shared-info>div{display:flex;flex-wrap:wrap;align-items:center;column-gap:1.6mm;row-gap:.15mm}
            .info b{display:block;margin-bottom:.55mm;color:#5d6874;font-size:${measurements ? "6.35pt" : "6.65pt"};font-weight:800}
            .shared-info>div>b{display:inline;margin:0;flex:0 0 auto}
            .shared-info-primary{display:block;flex:0 1 auto;min-width:0;color:#172033;font-size:${measurements ? "8pt" : "8.3pt"};font-weight:850;line-height:1.2;overflow-wrap:anywhere}
            .shared-info-phone{display:flex;align-items:baseline;gap:1mm;margin-top:0;flex:0 1 auto;color:#5d6874;font-size:${measurements ? "6.35pt" : "6.65pt"};font-weight:700;line-height:1.25}
            .shared-info-customer .shared-info-phone{flex:1 0 100%}
            .shared-info-board .shared-info-detail{flex:1 0 100%}
            .shared-info-phone-label{flex:0 0 auto}
            .shared-info-phone-value{min-width:0;direction:ltr;unicode-bidi:plaintext;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
            .shared-info-detail{display:block;flex:0 1 auto;min-width:0;margin-top:0;color:#303a44;font-size:${measurements ? "6.55pt" : "6.8pt"};font-weight:750;line-height:1.35;overflow-wrap:anywhere}
            .shared-info-detail-label,.shared-info-detail-sep,.shared-info-detail-unit{white-space:nowrap}
            .shared-info-metric{direction:ltr;unicode-bidi:isolate;font-variant-numeric:tabular-nums;white-space:nowrap}
            .shared-info-detail-value{overflow-wrap:anywhere}
            .shared-info-production-grid{display:grid;flex:1 1 28mm;min-width:0;grid-template-columns:minmax(0,1.15fr) minmax(0,.85fr);column-gap:2.2mm;row-gap:.35mm;margin-top:0}
            .shared-info-line{display:block;min-width:0;overflow-wrap:anywhere;color:#303a44;font-size:${measurements ? "6.55pt" : "6.8pt"};font-weight:750;line-height:1.3}
            .title{margin:${measurements ? "1.4mm" : "1.8mm"} 0 1mm;font-size:${measurements ? "8pt" : "8.4pt"};font-weight:800;color:#394550}
            .table{width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed;border:.75pt solid #98a2ac;border-radius:2mm;overflow:hidden}
            .table thead{display:table-header-group}
            .table th,.table td{padding:${rowPadding};text-align:center;vertical-align:middle;border-inline-start:.55pt solid #c5cbd1;border-bottom:.55pt solid #c5cbd1;line-height:1.2}
            .table th:first-child,.table td:first-child{border-inline-start:0}
            .table tbody tr:last-child td{border-bottom:0}
            .table th{background:#eef1f4;color:#303a44;font-size:${measurements ? "7.15pt" : "7.45pt"};font-weight:900;white-space:nowrap}
            .table tr{break-inside:avoid;page-break-inside:avoid}
            .right{text-align:right!important;white-space:normal}
            .measurements{font-size:${tableSize}}
            .measurements tbody tr:nth-child(even){background:#fbfcfd}
            .measurements th:nth-child(1),.measurements td:nth-child(1){width:4%}
            .measurements th:nth-child(2),.measurements td:nth-child(2){width:8%}
            .measurements th:nth-child(3),.measurements td:nth-child(3),.measurements th:nth-child(4),.measurements td:nth-child(4){width:9%}
            .measurements th:nth-child(5),.measurements td:nth-child(5){width:6%}
            .measurements th:nth-child(6),.measurements td:nth-child(6){width:36%}
            .measurements th:nth-child(7),.measurements td:nth-child(7){width:28%}
            .dimension{display:inline-flex;min-width:12mm;flex-direction:column;align-items:center;gap:.35mm;line-height:1}
            .dimension b{font-size:${measurements ? "9pt" : "9.35pt"};font-weight:900}
            .dimension-lines{display:flex;min-height:1.7mm;flex-direction:column;align-items:center;gap:.35mm}
            .dimension-edge-line{display:block;width:9mm;height:.55pt;border-radius:999px;background:${defaultEdgeMarkColor};-webkit-print-color-adjust:exact;print-color-adjust:exact}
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
            .total{display:flex;justify-content:space-between;align-items:center;width:42%;margin:2.4mm 0 0 auto;padding:2mm 2.5mm;border:1.4pt solid #172033;border-radius:1.8mm;font-size:11pt;font-weight:900}
            .order-note{margin-top:2.2mm;padding:1.7mm 2mm;border:.7pt solid #b9c0c7;border-radius:1.8mm;font-size:7.5pt;line-height:1.4}
            .footer{position:fixed;right:6mm;bottom:0;left:6mm;display:flex;justify-content:center;align-items:center;flex-wrap:wrap;gap:1.5mm 3mm;margin:0;padding:1.2mm 0 2.4mm;border-top:.45pt solid #e4e8ec;background:#fff;color:#8a939c;font-size:8.5px;font-weight:650;line-height:1;break-inside:avoid;page-break-inside:avoid}
            .footer-contact{display:inline-flex;align-items:baseline;gap:1mm;color:#172033;font-size:9px;font-weight:800}
            .footer-contact-value{direction:ltr;unicode-bidi:isolate;font-variant-numeric:tabular-nums}
            .developer-signature__logo{height:18px;width:auto;max-width:90px;object-fit:contain;background:transparent;box-shadow:none}
            .developer-signature__fallback{color:#172033;font-size:8.5px;font-weight:800;letter-spacing:.03em}
            .factory-print-terms{margin-top:2.2mm;padding:0;border:0;border-radius:0;background:transparent;box-shadow:none;break-inside:auto;page-break-inside:auto}
            .factory-print-terms-body{color:#172033;font-size:8pt;line-height:1.45;overflow-wrap:anywhere;-webkit-print-color-adjust:exact;print-color-adjust:exact}
            .factory-print-terms-body p{margin:0 0 1mm}
            .factory-print-terms-body p:last-child{margin-bottom:0}
            .factory-print-terms-body h1,.factory-print-terms-body h2,.factory-print-terms-body h3,.factory-print-terms-body h4,.factory-print-terms-body h5,.factory-print-terms-body h6{margin:1mm 0 .4mm;color:inherit;font-weight:800;line-height:1.3}
            .factory-print-terms-body h1{font-size:14pt}
            .factory-print-terms-body h2{font-size:12pt}
            .factory-print-terms-body h3{font-size:11pt}
            .factory-print-terms-body h4,.factory-print-terms-body h5,.factory-print-terms-body h6{font-size:10pt}
            .factory-print-terms-body ol,.factory-print-terms-body ul{margin:.4mm 0 1mm;padding-inline-start:5mm}
            .factory-print-terms-body li{margin:0 0 .4mm}
            .factory-print-terms-body strong,.factory-print-terms-body b{font-weight:800}
            .factory-print-terms-body em,.factory-print-terms-body i{font-style:italic}
            .factory-print-terms-body u{text-decoration:underline}
            .factory-print-terms-body s,.factory-print-terms-body strike,.factory-print-terms-body del{text-decoration:line-through}
            .factory-print-terms-body a{color:inherit;text-decoration:underline}
            .factory-print-terms-body table{width:100%;border-collapse:collapse;margin:1mm 0}
            .factory-print-terms-body th,.factory-print-terms-body td{border:.4pt solid #d5dbe1;padding:.6mm 1mm;vertical-align:top}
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
    });
})();