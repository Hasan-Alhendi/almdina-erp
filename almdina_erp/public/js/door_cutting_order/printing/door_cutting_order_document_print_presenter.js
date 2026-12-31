(() => {
    "use strict";

    const FRAME_ID = "dco-unified-document-print-frame";
    const PRINT_READY_TIMEOUT_MS = 8000;
    const PRINT_CLEANUP_TIMEOUT_MS = 120000;
    let activePrintCleanup = null;
    // Invariant: customer invoice = the exact measurement document + authorized quote details at the end.
    let activeFrm = null;
    let activeIdentity = "";

    function esc(value) {
        return frappe.utils.escape_html(String(value ?? ""));
    }

    function number(value) {
        const parsed = Number(value || 0);
        return Number.isFinite(parsed) ? parsed : 0;
    }

    function quantity(value) {
        return number(value).toLocaleString("en-US", { maximumFractionDigits: 3 });
    }

    function printMeasure(value) {
        if (value === null || value === undefined || typeof value === "boolean") return "—";
        const raw = typeof value === "string" ? value.trim().replace(",", ".") : value;
        if (raw === "") return "—";
        const parsed = Number(raw);
        if (!Number.isFinite(parsed)) return "—";
        const text = parsed.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
        return text || "0";
    }

    function money(value) {
        return number(value).toLocaleString("en-US", {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
        });
    }

    function documentContext() {
        return window.AlmdinaDocumentContext || null;
    }

    function captureIdentity(frm) {
        const context = documentContext();
        if (context && typeof context.capture === "function") {
            return context.capture(frm);
        }
        const doc = frm && frm.doc;
        return doc ? `${doc.doctype || frm.doctype || ""}::${doc.name || "__new__"}` : "";
    }

    function isCurrent(frm, identity) {
        const context = documentContext();
        if (context && typeof context.isCurrent === "function") {
            return context.isCurrent(frm, identity);
        }
        return Boolean(frm && identity && frm === activeFrm && identity === activeIdentity);
    }

    function currentCustomer(frm) {
        return String(frm && frm.doc && frm.doc.customer || "").trim();
    }

    function edgeBandingApi() {
        return window.AlmdinaMultiEdgeBanding || null;
    }

    function shapePrintApi() {
        return window.AlmdinaShapePrint || null;
    }

    function printThemeApi() {
        return window.AlmdinaOrderDocumentPrintTheme || null;
    }

    function printIdentityApi() {
        return window.AlmdinaFactoryPrintIdentity || null;
    }

    async function resolvePrintIdentity() {
        const api = printIdentityApi();
        if (api && typeof api.get === "function") {
            return Promise.resolve(api.get({ force: true }));
        }
        return api && typeof api.fallback === "function" ? api.fallback() : {};
    }

    async function resolveCustomerPhone(frm) {
        const customer = currentCustomer(frm);
        if (!customer || !frappe.db || typeof frappe.db.get_value !== "function") {
            return { customer, phone: "" };
        }
        try {
            const response = await frappe.db.get_value("Customer", customer, "mobile_no");
            return {
                customer,
                phone: String(response && response.message && response.message.mobile_no || "").trim(),
            };
        } catch (error) {
            console.warn("Customer phone lookup failed", error);
            return { customer, phone: "" };
        }
    }

    function customerPhoneIsCurrent(frm, resolved) {
        return Boolean(resolved && currentCustomer(frm) === resolved.customer);
    }

    async function ensureProfiles(frm) {
        const module = edgeBandingApi();
        if (module && typeof module.ensureProfiles === "function") {
            await Promise.resolve(module.ensureProfiles(frm));
        }
    }

    function labelSeparator() {
        const locale = window.AlmdinaLocale;
        const direction = locale && typeof locale.direction === "function" ? locale.direction() : "rtl";
        return direction === "ltr" ? ", " : "، ";
    }

    function pieceTypeLabel(value) {
        if (value === "Special") return __("Special door");
        if (value === "Clipped Corner") return __("Clipped corner");
        if (value === "L-Shaped Corner") return __("L-shaped corner");
        return __("Regular door");
    }

    function rowHasDrawing(row) {
        const renderer = shapePrintApi();
        return Boolean(renderer && renderer.hasVisual(row));
    }

    function extraAddonLabels(row) {
        if (!row) return [];
        return [
            ["extra_double", __("Double Edge")],
            ["extra_full_door_double", __("Full door double")],
            ["extra_liner", __("Liner")],
            ["extra_back_groove", __("Back groove")],
            ["extra_recessed_handle_cutout", __("Recessed handle cutout")],
        ].filter(([fieldname]) => Number(row[fieldname] || 0)).map(([, label]) => label);
    }

    function notesCellHtml(row) {
        const renderer = shapePrintApi();
        const addons = extraAddonLabels(row);
        const summary = addons.length ? `${__("Add-ons")}: ${addons.join(labelSeparator())}` : "";
        const notes = summary && row.notes ? `${summary} — ${row.notes}` : (summary || row.notes);
        const drawingLabel = __("Door piece drawing {0}", [row.index]);
        return renderer
            ? renderer.notesCell(row, notes, {
                label: drawingLabel,
                caption: drawingLabel,
            })
            : esc(notes || "—");
    }

    function shapePrintCss() {
        const renderer = shapePrintApi();
        return renderer ? renderer.css : "";
    }

    function authoritativeDocumentation(payload) {
        const result = new Map();
        const measurements = Array.isArray(payload && payload.measurements)
            ? payload.measurements
            : [];
        measurements.forEach(row => {
            const pieceName = String(row && row.piece_name || "").trim();
            if (!pieceName) return;
            result.set(pieceName, String(row.special_shape_drawing_json || ""));
        });
        return result;
    }

    function rows(frm, payload = null) {
        const module = edgeBandingApi();
        const documentation = authoritativeDocumentation(payload);
        return (frm.doc.pieces || []).map((source, index) => {
            const pieceName = String(source && source.name || "").trim();
            const hasAuthoritativeDocumentation = pieceName && documentation.has(pieceName);
            const printable = hasAuthoritativeDocumentation
                ? {
                    ...source,
                    special_shape_drawing_json: documentation.get(pieceName),
                    drawing_json: documentation.get(pieceName),
                }
                : source;
            return {
                ...printable,
                index: index + 1,
                source,
                pieceType: source.piece_type || "Regular",
                width: number(source.width_cm),
                length: number(source.length_cm),
                qty: Math.max(1, Math.trunc(number(source.qty) || 1)),
                notes: source.notes || "",
                details: module && typeof module.details === "function"
                    ? module.details(frm, source)
                    : [],
            };
        });
    }

    function customEdgeGroups(details) {
        const groups = new Map();
        (details || [])
            .filter(detail => Boolean(detail.custom))
            .forEach(detail => {
                const type = String(detail.edge_type || "").trim() || __("Not specified");
                if (!groups.has(type)) groups.set(type, { type, sides: [] });
                groups.get(type).sides.push(detail.side_label || __("Side"));
            });
        return [...groups.values()];
    }

    function sideSummary(group, customSideCount) {
        if (customSideCount === 4 && group.sides.length === 4) return __("All around");
        return group.sides.join(labelSeparator());
    }

    function customEdgeDetailsHtml(details) {
        const groups = customEdgeGroups(details);
        if (!groups.length) return `<span class="custom-edge-empty" aria-label="${esc(__("No customization"))}"></span>`;
        const customSideCount = groups.reduce((sum, group) => sum + group.sides.length, 0);
        return `<div class="custom-edge-summary">${groups.map(group => `
            <div class="custom-edge-line">
                <span>${esc(sideSummary(group, customSideCount))}</span>
                <b>${esc(group.type)}</b>
                <em>${esc(__("Custom"))}</em>
            </div>`).join("")}</div>`;
    }

    const WIDTH_EDGE_FIELDS = Object.freeze([
        ["edge_width_top", "edge_width_top_type_override"],
        ["edge_width_bottom", "edge_width_bottom_type_override"],
    ]);
    const LENGTH_EDGE_FIELDS = Object.freeze([
        ["edge_long_right", "edge_long_right_type_override"],
        ["edge_long_left", "edge_long_left_type_override"],
    ]);

    function edgeLineStates(source, fields) {
        return fields
            .filter(([selectedField]) => Boolean(source && source[selectedField]))
            .map(([, overrideField]) => (
                String(source && source[overrideField] || "").trim() ? "custom" : "default"
            ))
            .slice(0, 2);
    }

    function dimensionMark(value, states) {
        const marks = Array.isArray(states) ? states.slice(0, 2) : [];
        const lines = marks.map(state => (
            state === "custom"
                ? '<span class="dimension-edge-line is-custom-edge"></span>'
                : '<span class="dimension-edge-line"></span>'
        )).join("");
        return `<span class="dimension"><b>${quantity(value)}</b><span class="dimension-lines dimension-lines-${marks.length}">${lines}</span></span>`;
    }

    function measurementRowsHtmlWithPayload(frm, payload) {
        return rows(frm, payload).map(row => {
            const drawing = rowHasDrawing(row);
            return `<tr class="${drawing ? "row-with-drawing" : ""}">
                <td><b>${row.index}</b></td>
                <td>${esc(pieceTypeLabel(row.pieceType))}</td>
                <td>${dimensionMark(row.width, edgeLineStates(row.source, WIDTH_EDGE_FIELDS))}</td>
                <td>${dimensionMark(row.length, edgeLineStates(row.source, LENGTH_EDGE_FIELDS))}</td>
                <td>${row.qty}</td>
                <td class="right notes-cell ${drawing ? "notes-with-drawing" : ""}">${notesCellHtml(row)}</td>
                <td class="right custom-edge-cell">${customEdgeDetailsHtml(row.details)}</td>
            </tr>`;
        }).join("");
    }

    function measurementRowsHtml(frm) {
        return measurementRowsHtmlWithPayload(frm, null);
    }

    function sharedHeader(frm, printIdentity, mode) {
        const theme = printThemeApi();
        if (!theme || typeof theme.headerHtml !== "function") {
            throw new Error("Unified factory print header is unavailable");
        }
        const reference = frm.doc.name || __("Draft");
        const date = String(frm.doc.order_date || "").trim();
        const title = mode === "invoice"
            ? __("Customer invoice document")
            : __("Order measurements table");
        return theme.headerHtml(printIdentity, {
            title,
            reference,
            date,
        });
    }

    function productionLine(label, value) {
        return `<span class="shared-info-line"><span class="shared-info-detail-label">${esc(label)}</span>: <span class="shared-info-detail-value">${esc(value)}</span></span>`;
    }

    function sharedInfo(frm, customerPhone = "") {
        const doorCount = (frm.doc.pieces || []).reduce(
            (sum, row) => sum + Math.max(1, Math.trunc(number(row.qty) || 1)),
            0
        );
        const phone = String(customerPhone || "").trim();
        const boardLength = printMeasure(frm.doc.board_length_cm);
        const boardWidth = printMeasure(frm.doc.board_width_cm);
        const defaultEdgeType = String(frm.doc.default_edge_type || "").trim();
        return `<div class="info shared-info">
            <div class="shared-info-customer">
                ${productionLine(__("Customer name"), frm.doc.customer || "—")}
                <span class="shared-info-phone"><span class="shared-info-phone-label">${esc(__("Phone"))}</span>: <span class="shared-info-phone-value" dir="ltr">${esc(phone || "—")}</span></span>
            </div>
            <div class="shared-info-board">
                ${productionLine(__("Board specifications"), frm.doc.board_description || "—")}
                <span class="shared-info-detail"><span class="shared-info-detail-label">${esc(__("Board size"))}</span>: <span class="shared-info-size-values" dir="ltr"><span class="shared-info-metric" dir="ltr">${esc(boardLength)}</span> <span class="shared-info-detail-sep">×</span> <span class="shared-info-metric" dir="ltr">${esc(boardWidth)}</span> <span class="shared-info-detail-unit">${esc(__("cm"))}</span></span></span>
            </div>
            <div class="shared-info-production">
                ${productionLine(__("Edge type"), defaultEdgeType || "—")}
                ${productionLine(__("Edge color"), frm.doc.edge_color || __("Not specified"))}
            </div>
            <div class="shared-info-production">
                ${productionLine(__("Cutting machine"), frm.doc.order_cutting_machine || "—")}
                ${productionLine(__("Door count"), quantity(doorCount))}
            </div>
        </div>`;
    }

    function measurementTableWithPayload(frm, payload) {
        return `<table class="table measurements">
            <thead><tr><th>#</th><th>${esc(__("Type"))}</th><th>${esc(__("Width"))}</th><th>${esc(__("Length"))}</th><th>${esc(__("Qty"))}</th><th>${esc(__("Notes"))}</th><th>${esc(__("Custom edge banding"))}</th></tr></thead>
            <tbody>${measurementRowsHtmlWithPayload(frm, payload)}</tbody>
        </table>`;
    }

    function measurementTable(frm) {
        return measurementTableWithPayload(frm, null);
    }

    function orderNotesHtml(frm) {
        return frm.doc.order_notes
            ? `<div class="order-note"><b>${esc(__("Order notes:"))}</b> ${esc(frm.doc.order_notes)}</div>`
            : "";
    }

    function measurementDocumentBodyWithPayload(frm, payload, customerPhone = "") {
        return `
            ${sharedInfo(frm, customerPhone)}
            <div class="title">${esc(__("Measurement details"))}</div>
            ${measurementTableWithPayload(frm, payload)}
            ${orderNotesHtml(frm)}`;
    }

    function measurementDocumentBody(frm, customerPhone = "") {
        return measurementDocumentBodyWithPayload(frm, null, customerPhone);
    }

    function quoteLineNote(line) {
        const note = String(line.note || "").trim();
        if (!note) return "";
        if (line.type !== "edge") return note;
        // Historical stored edge-note sentinels. Matched only; not shown as UI labels.
        if (note.includes("من القشاط الافتراضي")) return "";
        return note.replace("يتضمن أطرافًا مخصصة", __("Exceptional customization"));
    }

    function quoteRowsHtml(payload) {
        const lines = Array.isArray(payload && payload.lines) ? payload.lines : [];
        if (!lines.length) {
            return `<tr><td colspan="6">${esc(__("No price lines are available for this order."))}</td></tr>`;
        }
        return lines.map((line, index) => {
            const note = quoteLineNote(line);
            const rate = line.rate_usd;
            return `<tr>
                <td>${index + 1}</td>
                <td class="right invoice-description"><b>${esc(line.description)}</b>${note ? `<span class="line-note">${esc(note)}</span>` : ""}</td>
                <td>${quantity(line.quantity)}</td>
                <td>${esc(line.unit)}</td>
                <td>${rate || rate === 0 ? money(rate) : "—"}</td>
                <td><b>${money(line.amount_usd)}</b></td>
            </tr>`;
        }).join("");
    }

    function quoteTotal(payload) {
        const totals = Array.isArray(payload && payload.totals) ? payload.totals : [];
        const explicit = totals.find(item => item && item.value_usd !== undefined && item.value_usd !== null);
        if (explicit) return number(explicit.value_usd);
        const lines = Array.isArray(payload && payload.lines) ? payload.lines : [];
        return lines.reduce((sum, line) => sum + number(line.amount_usd), 0);
    }

    function factoryTermsHtml(identity) {
        const api = printIdentityApi();
        if (!api || typeof api.sanitize !== "function") return "";
        const html = api.sanitize(identity && identity.print_factory_terms_html);
        if (!html) return "";
        return `<section class="factory-print-terms"><div class="factory-print-terms-body">${html}</div></section>`;
    }

    function quoteDetailsHtml(payload) {
        return `<section class="quote-details">
            <div class="title quote-title">${esc(__("Cost details"))}</div>
            <table class="table invoice"><thead><tr><th>#</th><th class="right">${esc(__("Description"))}</th><th>${esc(__("Quantity"))}</th><th>${esc(__("Unit"))}</th><th>${esc(__("Unit price $"))}</th><th>${esc(__("Total $"))}</th></tr></thead><tbody>${quoteRowsHtml(payload)}</tbody></table>
            <div class="total"><span>${esc(__("Final total"))}</span><span>$ ${money(quoteTotal(payload))}</span></div>
        </section>`;
    }

    function printCss() {
        const theme = printThemeApi();
        return theme && typeof theme.css === "function"
            ? theme.css("measurements", shapePrintCss(), __)
            : shapePrintCss();
    }

    function documentHtml(
        frm,
        mode = "measurements",
        printIdentity = null,
        quotePayload = null,
        customerPhone = ""
    ) {
        const api = printIdentityApi();
        const identity = printIdentity || (api && typeof api.fallback === "function" ? api.fallback() : {});
        const invoice = mode === "invoice";
        const locale = window.AlmdinaLocale;
        const language = locale ? locale.currentLanguage() : "ar";
        const direction = locale ? locale.direction() : "rtl";
        const documentTitle = invoice ? __("Customer invoice") : __("Measurements");
        const css = printCss();
        return `<!doctype html><html dir="${esc(direction)}" lang="${esc(language)}"><head><meta charset="utf-8"><title>${esc(documentTitle)} ${esc(frm.doc.name || "")}</title><style>${css}</style></head><body>
            ${sharedHeader(frm, identity, mode)}
            ${invoice
                ? measurementDocumentBodyWithPayload(frm, quotePayload, customerPhone)
                : measurementDocumentBody(frm, customerPhone)}
            ${invoice ? quoteDetailsHtml(quotePayload || {}) : ""}
            ${factoryTermsHtml(identity)}
            ${developerSignatureHtml()}
        </body></html>`;
    }

    function developerSignatureHtml() {
        return printThemeApi().footerHtml(__);
    }

    function printHtml(html) {
        activePrintCleanup?.();
        document.getElementById(FRAME_ID)?.remove();
        const frame = document.createElement("iframe");
        frame.id = FRAME_ID;
        frame.setAttribute("aria-hidden", "true");
        frame.style.cssText = "position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none;z-index:-1";
        let cleaned = false;
        let readyTimer;
        let cleanupTimer;
        const cleanup = () => {
            if (cleaned) return;
            cleaned = true;
            clearTimeout(readyTimer);
            clearTimeout(cleanupTimer);
            frame.onload = null;
            frame.remove();
            if (activePrintCleanup === cleanup) activePrintCleanup = null;
        };
        activePrintCleanup = cleanup;
        const fail = error => {
            if (cleaned) return;
            console.error("Unified order print failed", error);
            cleanup();
            frappe.msgprint(__("The print window could not be opened. Reload the page and try again."));
        };
        frame.onload = async () => {
            frame.onload = null;
            try {
                const win = frame.contentWindow;
                if (!win) throw new Error("Print window unavailable");
                const logo = win.document.querySelector(".footer .developer-signature__logo");
                if (!logo || !logo.complete || !logo.naturalWidth) {
                    throw new Error("Embedded print logo unavailable");
                }
                const theme = printThemeApi();
                const fontsReady = theme && typeof theme.whenDocumentFontsReady === "function"
                    ? theme.whenDocumentFontsReady(win.document)
                    : Promise.resolve(false);
                const [, fontsLoaded] = await Promise.all([
                    typeof logo.decode === "function" ? logo.decode() : Promise.resolve(),
                    fontsReady,
                ]);
                if (!fontsLoaded) throw new Error("Print fonts unavailable");
                if (cleaned || !frame.isConnected) return;
                clearTimeout(readyTimer);
                win.addEventListener("afterprint", cleanup, { once: true });
                cleanupTimer = setTimeout(cleanup, PRINT_CLEANUP_TIMEOUT_MS);
                win.focus();
                win.print();
            } catch (error) {
                fail(error);
            }
        };
        frame.srcdoc = html;
        readyTimer = setTimeout(() => fail(new Error("Print resources not ready")), PRINT_READY_TIMEOUT_MS);
        document.body.appendChild(frame);
    }

    async function printMeasurements(frm) {
        const documentIdentity = captureIdentity(frm);
        if (!isCurrent(frm, documentIdentity)) return false;
        const [, printIdentity, resolvedCustomer] = await Promise.all([
            ensureProfiles(frm),
            resolvePrintIdentity(),
            resolveCustomerPhone(frm),
        ]);
        if (!isCurrent(frm, documentIdentity) || !customerPhoneIsCurrent(frm, resolvedCustomer)) {
            return false;
        }
        const customerPhone = resolvedCustomer.phone;
        printHtml(documentHtml(frm, "measurements", printIdentity, null, customerPhone));
        return true;
    }

    async function printAuthorizedInvoice(frm, payload) {
        const documentIdentity = captureIdentity(frm);
        if (!isCurrent(frm, documentIdentity)) return false;
        if (!payload || payload.kind !== "customer_invoice" || payload.order_name !== frm.doc.name) {
            throw new Error("Authorized customer invoice payload does not match the active order");
        }
        const [, printIdentity, resolvedCustomer] = await Promise.all([
            ensureProfiles(frm),
            resolvePrintIdentity(),
            resolveCustomerPhone(frm),
        ]);
        if (!isCurrent(frm, documentIdentity) || !customerPhoneIsCurrent(frm, resolvedCustomer)) {
            return false;
        }
        const customerPhone = resolvedCustomer.phone;
        printHtml(documentHtml(frm, "invoice", printIdentity, payload, customerPhone));
        return true;
    }

    function requestAuthorizedInvoice(frm) {
        const financial = window.AlmdinaFinancialDocuments;
        if (financial && typeof financial.printCustomerInvoice === "function") {
            return financial.printCustomerInvoice(frm);
        }
        frappe.msgprint(__("The customer invoice could not be prepared. Reload the page and try again."));
        return Promise.resolve(false);
    }

    function printInvoice(frm) {
        return requestAuthorizedInvoice(frm);
    }

    function clickElement(event) {
        const target = event && event.target;
        if (!target) return null;
        if (target.nodeType === 1) return target;
        return target.parentElement || null;
    }

    function bindPrintInterception() {
        if (document._dcoUnifiedDocumentPrintBound) return;
        document._dcoUnifiedDocumentPrintBound = true;
        document.addEventListener("click", event => {
            const frm = activeFrm;
            const identity = activeIdentity;
            if (!frm || !isCurrent(frm, identity)) return;
            const target = clickElement(event);
            if (!target || typeof target.closest !== "function") return;
            const invoiceButton = target.closest(".dco-print-customer-invoice");
            const measurementButton = target.closest(".dco-print-measurements,.dco-entry-window-print");
            if (!invoiceButton && !measurementButton) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            const action = invoiceButton ? printInvoice(frm) : printMeasurements(frm);
            Promise.resolve(action).catch(error => {
                console.error("Order document preparation failed", error);
                frappe.msgprint(__("The document could not be prepared for printing. Reload the page and try again."));
            });
        }, true);
    }

    function schedule(frm) {
        activeFrm = frm;
        activeIdentity = captureIdentity(frm);
        bindPrintInterception();
    }

    frappe.ui.form.on("Door Cutting Order", {
        onload_post_render(frm) { schedule(frm); },
        refresh(frm) { schedule(frm); },
    });

    window.AlmdinaOrderDocumentPrint = Object.freeze({
        printInvoice,
        printAuthorizedInvoice,
        printMeasurements,
        html: documentHtml,
    });
})();
