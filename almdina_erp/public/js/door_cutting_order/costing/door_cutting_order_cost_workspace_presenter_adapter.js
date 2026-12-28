(() => {
    "use strict";

    function translate(message, replacements) {
        const locale = window.AlmdinaLocale;
        if (locale && typeof locale.translate === "function") {
            return locale.translate(message, replacements);
        }
        if (typeof __ === "function") {
            return replacements === undefined ? __(message) : __(message, replacements);
        }
        let text = String(message == null ? "" : message);
        if (Array.isArray(replacements)) {
            replacements.forEach((value, index) => {
                text = text.split(`{${index}}`).join(String(value));
            });
        }
        return text;
    }

    if (window.AlmdinaCostWorkspacePresenterAdapter) return;

    function stateOwner() {
        return window.AlmdinaCostWorkspaceState || null;
    }

    function snapshot(frm) {
        const owner = stateOwner();
        return owner && typeof owner.snapshot === "function" ? owner.snapshot(frm) : null;
    }

    function keepPaint() {
        return window.AlmdinaWorkspaceKeepPaint || null;
    }

    function identity(frm) {
        return window.AlmdinaDocumentContext?.formIdentity?.(frm)
            || `${frm?.doctype || frm?.doc?.doctype || ""}::${frm?.doc?.name || ""}`;
    }

    function data(frm) {
        const state = snapshot(frm);
        if (!frm?.doc || !state
            || state.identity !== identity(frm)
            || String(state.data?.order_name || "") !== String(frm.doc.name || "")) return null;
        const keeper = keepPaint();
        if (keeper && typeof keeper.presentationData === "function") {
            return keeper.presentationData(state);
        }
        return state && state.status === "ready" ? state.data : null;
    }

    function canView(frm) {
        const owner = stateOwner();
        return Boolean(owner && typeof owner.canView === "function" && owner.canView(frm));
    }

    function ready(frm) {
        const state = snapshot(frm);
        return Boolean(data(frm) && state.status === "ready");
    }

    function canPresent(frm) {
        return Boolean(data(frm));
    }

    function costLayoutWrapper(frm) {
        const field = frm && frm.fields_dict && frm.fields_dict.order_cost_invoice_html;
        return field && field.$wrapper && field.$wrapper.length ? field.$wrapper : null;
    }

    function hasMountedCostSurface(frm) {
        const wrapper = costLayoutWrapper(frm);
        if (!wrapper || typeof wrapper.find !== "function") return false;
        return Boolean(wrapper.find(".dco-cost-shell").length);
    }

    function syncBusy(frm) {
        const keeper = keepPaint();
        const wrapper = costLayoutWrapper(frm);
        if (!keeper || typeof keeper.markBusy !== "function" || !wrapper) return;
        keeper.markBusy(wrapper, keeper.isPresentationBusy(snapshot(frm)));
    }

    function number(value) {
        const parsed = Number(value || 0);
        return Number.isFinite(parsed) ? parsed : 0;
    }

    function money(value) {
        return number(value).toLocaleString("en-US", {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
        });
    }

    function esc(value) {
        return frappe.utils.escape_html(String(value ?? ""));
    }

    function projectOrder(frm, orderSnapshot) {
        if (!frm || !frm.doc || !orderSnapshot) return;
        // The read model includes the board description and other order inputs
        // for invoice calculation. It does not own those Form fields. Only the
        // Cost command/results surface may reconcile financial values here.
        COST_RESULT_FIELDS.forEach(fieldname => {
            if (Object.prototype.hasOwnProperty.call(orderSnapshot, fieldname)) {
                frm.doc[fieldname] = orderSnapshot[fieldname];
            }
        });
        const editor = window.AlmdinaWorkspaceFieldEditor;
        if (editor && typeof editor.project === "function") {
            editor.project(frm, orderSnapshot, COST_SETTING_FIELDS);
        }
    }

    const COST_SETTING_FIELDS = Object.freeze([
        "board_rate_usd", "cutting_cost_per_board_usd",
    ]);
    const COST_RESULT_FIELDS = Object.freeze([
        ...COST_SETTING_FIELDS,
        "mdf_cost_usd", "cutting_cost_usd", "edge_cost_usd", "total_cost_usd",
        "total_edge_meters",
        "special_shapes_baseline_cost_usd", "special_shapes_estimated_total_usd",
        "special_shapes_final_total_usd", "extra_addons_total_usd",
        "customer_quote_total_usd", "customer_quote_status",
        "material_variance_cost_usd", "actual_cost_usd",
    ]);
    const COST_PIECE_FIELDS = new Set([
        "edge_meters", "edge_break_length_cm", "edge_break_meters",
        "edge_long_rate_usd", "edge_width_rate_usd", "edge_long_cost_usd",
        "edge_width_cost_usd", "edge_cost_usd", "edge_rate_usd",
        "special_shape_estimated_unit_price_usd", "special_shape_custom_unit_price_usd",
        "special_shape_final_unit_price_usd", "special_shape_price_status",
        "special_shape_price_note", "special_shape_price_approved_by",
        "special_shape_price_approved_on", "edge_break_rate_usd", "edge_break_cost_usd",
        "clipped_corner_edge_price_usd", "clipped_corner_edge_price_status",
        "clipped_corner_edge_price_note", "clipped_corner_edge_price_set_by",
        "clipped_corner_edge_price_set_on", "extra_double_unit_price_usd",
        "extra_double_total_usd", "extra_full_door_double_unit_price_usd",
        "extra_full_door_double_total_usd", "extra_liner_unit_price_usd",
        "extra_liner_total_usd", "extra_back_groove_unit_price_usd",
        "extra_back_groove_total_usd", "extra_recessed_handle_cutout_unit_price_usd",
        "extra_recessed_handle_cutout_total_usd", "extra_addons_total_usd",
    ]);

    function projectPieces(frm, pieceSnapshots) {
        if (!frm || !frm.doc || !Array.isArray(frm.doc.pieces)) return;
        const byName = new Map(
            (pieceSnapshots || [])
                .filter((row) => row && row.name)
                .map((row) => [row.name, row])
        );
        frm.doc.pieces.forEach((piece) => {
            const financial = byName.get(piece && piece.name);
            if (!financial) return;
            // Inline special/clipped prices are a short-lived Cost-tab draft.
            // An asynchronous read snapshot may be older than the value the user
            // just typed, so never project over a pending draft. Save/Cancel clears
            // this marker and then reloads the authoritative snapshot normally.
            if (piece && piece.__almdina_pending_price_edit) return;
            Object.entries(financial).forEach(([fieldname, value]) => {
                if (!COST_PIECE_FIELDS.has(fieldname)) return;
                piece[fieldname] = value;
            });
        });
    }

    function project(frm) {
        const payload = data(frm);
        if (!payload) return false;
        // Transitional read-only view projection for the existing presenter.
        // The Cost workspace store remains authoritative; no DCO persistence is used.
        projectOrder(frm, payload.order || {});
        projectPieces(frm, payload.pieces || []);
        return true;
    }

    function pendingMessage(frm) {
        const state = snapshot(frm);
        if (state && state.status === "error") {
            return translate("Could not load the cost data. Try again.");
        }
        return translate("Loading the cost data...");
    }

    const HOSTED_COST_SETTING_FIELDS = Object.freeze([
        "board_rate_usd",
        "cutting_cost_per_board_usd",
    ]);

    function unwrapNode(wrapper) {
        if (!wrapper) return null;
        if (wrapper.nodeType) return wrapper;
        if (typeof wrapper.get === "function") return wrapper.get(0) || null;
        return wrapper[0] || null;
    }

    function costHtmlNode(frm) {
        const field = frm && frm.fields_dict && frm.fields_dict.order_cost_invoice_html;
        return unwrapNode(field && field.$wrapper);
    }

    function fieldHostNode(field) {
        const wrapper = field && field.$wrapper;
        const node = unwrapNode(wrapper);
        if (!node) return null;
        if (typeof node.closest === "function") {
            return node.closest(".form-group") || node;
        }
        const group = wrapper && typeof wrapper.closest === "function"
            ? unwrapNode(wrapper.closest(".form-group"))
            : null;
        return group || node;
    }

    function parkHostedCostSettings(frm) {
        // Layout UX physically moves native rate fields into the Cost HTML
        // shell. Replacing that HTML would destroy those Frappe controls.
        // Park them beside the HTML field first so the later layout enhance
        // can host them again.
        const htmlNode = costHtmlNode(frm);
        if (!htmlNode || typeof htmlNode.contains !== "function") return [];
        const parent = htmlNode.parentNode;
        const parked = [];
        HOSTED_COST_SETTING_FIELDS.forEach((fieldname) => {
            const field = frm && frm.fields_dict && frm.fields_dict[fieldname];
            const node = fieldHostNode(field);
            if (!node || !htmlNode.contains(node)) return;
            if (parent && typeof parent.insertBefore === "function") {
                parent.insertBefore(node, htmlNode);
                parked.push(node);
                return;
            }
            if (typeof htmlNode.removeChild === "function") {
                htmlNode.removeChild(node);
                parked.push(node);
            }
        });
        return parked;
    }

    function restoreCostSettingsLayout(frm) {
        const layout = window.AlmdinaCostPageLayoutUX;
        if (layout && typeof layout.enhance === "function") {
            layout.enhance(frm);
            return true;
        }
        return false;
    }

    function paintCostHtml(frm, painter) {
        parkHostedCostSettings(frm);
        const result = painter();
        restoreCostSettingsLayout(frm);
        return result;
    }

    function renderPending(frm) {
        if (canPresent(frm) && hasMountedCostSurface(frm)) {
            syncBusy(frm);
            return true;
        }
        const wrapper = costLayoutWrapper(frm);
        if (!wrapper) return false;
        wrapper.html(`
            <div class="dco-cost-shell">
                <div class="dco-cost-empty">${frappe.utils.escape_html(pendingMessage(frm))}</div>
            </div>
        `);
        // Rendering is intentionally side-effect free. Form/document lifecycle
        // hooks own workspace loading through AlmdinaCostWorkspaceState.schedule().
        return true;
    }

    function previewLines(frm) {
        const payload = data(frm);
        if (!payload || !Array.isArray(payload.invoice_preview_lines)) return null;
        const pending = new Set(payload.pending_factory_price_labels || []);
        return payload.invoice_preview_lines.map((line) => {
            const description = String((line && line.description) || "");
            const isPending = pending.has(description);
            return {
                type: line.type,
                description,
                quantity: number(line.quantity),
                unit: line.unit || "",
                rate: isPending ? null : number(line.rate_usd),
                amount: isPending ? 0 : number(line.amount_usd),
                pending: isPending,
                note: isPending
                    ? translate("Waiting for the inclusive special price")
                    : (line.note || ""),
            };
        });
    }

    function previewTotal(frm) {
        const payload = data(frm);
        if (!payload || payload.invoice_preview_total_usd === undefined) return null;
        return number(payload.invoice_preview_total_usd);
    }

    function pendingFactoryPriceLabels(frm) {
        const payload = data(frm);
        return payload && Array.isArray(payload.pending_factory_price_labels)
            ? payload.pending_factory_price_labels.filter(Boolean)
            : [];
    }

    function selectorValue(value) {
        const raw = String(value || "");
        if (window.CSS && typeof window.CSS.escape === "function") {
            return window.CSS.escape(raw);
        }
        return raw.replace(/["\\]/g, "\\$&");
    }

    function costRoot(frm) {
        const field = frm && frm.fields_dict && frm.fields_dict.order_cost_invoice_html;
        const wrapper = field && field.$wrapper;
        if (!wrapper) return null;
        if (typeof wrapper.get === "function") return wrapper.get(0) || null;
        if (wrapper[0]) return wrapper[0];
        return typeof wrapper.querySelector === "function" ? wrapper : null;
    }

    function reconcileNonFactoryPricingCards(frm) {
        const payload = data(frm);
        const root = costRoot(frm);
        if (!payload || !root || typeof root.querySelectorAll !== "function") return;
        (payload.pieces || []).forEach((piece) => {
            if (!piece || piece.factory_execution_qty === undefined || !piece.name) return;
            const hidden = number(piece.factory_execution_qty) <= 0;
            const key = selectorValue(piece.name);
            root.querySelectorAll(
                `[data-special-row="${key}"], [data-cut-corner-row="${key}"]`
            ).forEach((card) => {
                card.hidden = hidden;
            });
        });
    }

    function reconcileInvoiceTotalCard(frm) {
        const total = previewTotal(frm);
        if (total === null) return;
        const root = costRoot(frm);
        const card = root && typeof root.querySelector === "function"
            ? root.querySelector(".dco-invoice-total-card")
            : null;
        if (!card) return;

        const pending = pendingFactoryPriceLabels(frm);
        card.classList.toggle("is-pending", pending.length > 0);
        const caption = pending.length
            ? translate("Current total before pricing is complete")
            : translate("Order price total");
        const existingPanel = card.querySelector("[data-price-approval-panel]");
        const panelHtml = existingPanel
            ? existingPanel.outerHTML
            : '<div class="dco-price-approval-slot" data-price-approval-panel></div>';
        const existingStatus = card.querySelector("[data-price-status-host]");
        const statusHtml = existingStatus
            ? existingStatus.outerHTML
            : `<div class="dco-invoice-total-status" data-price-status-host>
                <span class="dco-price-approval-label">${esc(translate("Price approval status"))}</span>
            </div>`;
        card.innerHTML = `<div class="dco-invoice-total-top">
            ${statusHtml}
            <div class="dco-invoice-total-figure">
                <span class="dco-invoice-total-caption">${esc(caption)}</span>
                <b class="dco-invoice-total-amount">$ ${money(total)}</b>
            </div>
        </div>${panelHtml}`;
    }

    function reconcileFinalPriceApproval(frm) {
        const ux = window.AlmdinaFinalPriceApprovalUX;
        if (ux && typeof ux.reconcile === "function") {
            return ux.reconcile(frm);
        }
        return false;
    }

    function reconcileRenderedCommercialProjection(frm) {
        reconcileNonFactoryPricingCards(frm);
        reconcileInvoiceTotalCard(frm);
        reconcileFinalPriceApproval(frm);
    }

    function reconcileActiveCostEditSession(frm) {
        const editSession = window.AlmdinaCostEditSessionUX;
        if (!editSession || typeof editSession.sync !== "function") return false;
        if (
            typeof editSession.isEditing === "function"
            && !editSession.isEditing(frm)
        ) {
            return false;
        }
        // A full presenter render replaces the stable OFFCUT input node. When a
        // Cost edit session is active, synchronously re-bind the current draft to
        // that new node before control returns to any asynchronous caller.
        editSession.sync(frm);
        return true;
    }

    function install() {
        const legacy = window.AlmdinaOrderCostUX;
        if (!legacy || legacy.__a52WorkspaceOwned) return false;
        const wrapped = {
            ...legacy,
            __a52WorkspaceOwned: true,
            render(frm) {
                if (canView(frm) && !canPresent(frm)) {
                    return paintCostHtml(frm, () => renderPending(frm));
                }
                if (canPresent(frm)) project(frm);
                const result = paintCostHtml(frm, () => legacy.render(frm));
                if (canPresent(frm)) reconcileRenderedCommercialProjection(frm);
                reconcileActiveCostEditSession(frm);
                syncBusy(frm);
                return result;
            },
            refreshInvoiceSection(frm) {
                if (canView(frm) && !canPresent(frm)) {
                    return paintCostHtml(frm, () => renderPending(frm));
                }
                if (canPresent(frm)) project(frm);
                const result = paintCostHtml(frm, () => legacy.refreshInvoiceSection(frm));
                if (canPresent(frm)) reconcileRenderedCommercialProjection(frm);
                syncBusy(frm);
                return result;
            },
            invoiceLines(frm) {
                if (canView(frm) && !canPresent(frm)) return [];
                if (canPresent(frm)) {
                    project(frm);
                    const lines = previewLines(frm);
                    if (lines) return lines;
                }
                return legacy.invoiceLines(frm);
            },
            invoiceTotal(frm) {
                if (canView(frm) && !canPresent(frm)) return 0;
                if (canPresent(frm)) {
                    project(frm);
                    const total = previewTotal(frm);
                    if (total !== null) return total;
                }
                return legacy.invoiceTotal(frm);
            },
            quoteTotal(frm) {
                if (canView(frm) && !canPresent(frm)) return 0;
                if (canPresent(frm)) {
                    project(frm);
                    const total = previewTotal(frm);
                    if (total !== null) return total;
                }
                return legacy.quoteTotal(frm);
            },
        };
        window.AlmdinaOrderCostUX = Object.freeze(wrapped);
        return true;
    }

    function reconcilePermissionActions(frm) {
        const permissionUx = window.AlmdinaCostPermissionsUX;
        if (!permissionUx) return false;
        if (typeof permissionUx.reconcileRenderedActions === "function") {
            return permissionUx.reconcileRenderedActions(frm);
        }
        return false;
    }

    function refreshCurrent(event) {
        const frm = window.cur_frm;
        if (!frm || frm.doctype !== "Door Cutting Order") return;
        if (event?.detail?.identity
            && event.detail.identity !== identity(frm)) return;
        const presenter = window.AlmdinaOrderCostUX;
        if (presenter && typeof presenter.render === "function") presenter.render(frm);
        // Rendering is synchronous. Apply permissions directly to the markup that
        // was just produced instead of starting a timer-based second render pass.
        reconcilePermissionActions(frm);
    }

    window.addEventListener("almdina:cost-workspace-updated", refreshCurrent);

    window.AlmdinaCostWorkspacePresenterAdapter = Object.freeze({
        install,
        project,
        ready,
        canPresent,
        reconcilePermissionActions,
    });

    install();
})();
