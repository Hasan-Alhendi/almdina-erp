(() => {
    "use strict";

    if (window.__almdinaOrderActionPermissionGuardLoaded) return;
    window.__almdinaOrderActionPermissionGuardLoaded = true;

    const PLAN_ACTION_SELECTOR = [
        ".dco-recalculate-plan",
        ".dco-auto-pro-plan",
        ".dco-deep-plan",
        ".dco-optimal-plan",
    ].join(",");
    const MODE_ACTION_SELECTOR = [
        ".dco-auto-pro-plan",
        ".dco-deep-plan",
        ".dco-optimal-plan",
    ].join(",");
    const OPTIMIZER_FIELDS = [
        "packing_mode",
        "cutting_machine_type",
        "optimization_time_limit_sec",
    ];
    const MEASUREMENT_PRINT_SELECTOR = [
        ".dco-print-measurements",
        ".dco-entry-window-print",
    ].join(",");
    const WHATSAPP_SEND_SELECTOR = ".dco-whatsapp-send-measurements";
    const WHATSAPP_INVOICE_SELECTOR = ".dco-whatsapp-send-invoice";
    const CUSTOMER_INVOICE_SELECTOR = ".dco-print-customer-invoice";
    let observerFrame = null;

    function permissions() {
        return window.AlmdinaPermissions || null;
    }

    function can(frm, capability) {
        const api = permissions();
        if (!api) return false;
        if (frm && typeof api.canDocument === "function") {
            return api.canDocument(frm, capability);
        }
        return typeof api.can === "function" && api.can(capability);
    }

    function planIsLocked(frm) {
        if (!frm || !frm.doc || !frm.doc.approved_plan) return false;
        const status = String(frm.doc.status || "Draft").trim();
        if (status === "Draft" && !String(frm.doc.current_production_stage || "").trim()) {
            return false;
        }
        if (status === "At Drawing") return false;
        const stageType = String(frm.__almdina_stage_type || "").trim();
        return stageType !== "Drawing";
    }

    function canMutatePlan(frm) {
        const context = window.AlmdinaDocumentContext;
        return Boolean(
            context
            && typeof context.canTuneCuttingAlgorithm === "function"
            && context.canTuneCuttingAlgorithm(frm)
        );
    }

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
                text = text.split("{" + index + "}").join(String(value));
            });
        }
        return text;
    }

    function deny(message) {
        frappe.msgprint(translate(message));
    }

    function secureInvoicePrint(frm) {
        if (!can(frm, "print_customer_invoice")) {
            deny("You do not have permission to print the customer invoice.");
            return Promise.resolve(false);
        }
        const toolbar = window.AlmdinaCustomerInvoiceToolbarUX;
        if (!toolbar || typeof toolbar.printCustomerInvoice !== "function") {
            deny("Could not load the customer invoice print service. Reload the page and try again.");
            return Promise.resolve(false);
        }
        return Promise.resolve(toolbar.printCustomerInvoice(frm));
    }

    function protectPlanActions(frm) {
        const root = frm && frm.wrapper && (frm.wrapper[0] || frm.wrapper);
        if (!root) return;

        const mayRecalculate = can(frm, "recalculate_plan");
        const mayEditOptimizer = can(frm, "edit_optimizer_settings");
        const locked = planIsLocked(frm);
        const mayMutate = canMutatePlan(frm);
        root.querySelectorAll(PLAN_ACTION_SELECTOR).forEach(button => {
            const modeButton = button.matches(MODE_ACTION_SELECTOR);
            const allowed = !locked && mayMutate && mayRecalculate && (!modeButton || mayEditOptimizer);
            if (button.disabled === allowed) button.disabled = !allowed;
            const ariaValue = allowed ? "false" : "true";
            if (button.getAttribute("aria-disabled") !== ariaValue) {
                button.setAttribute("aria-disabled", ariaValue);
            }
            if (!allowed) {
                button.title = locked
                    ? translate("The plan is approved and locked")
                    : modeButton && !mayEditOptimizer
                        ? translate("You do not have permission to edit the optimizer settings")
                        : translate("You do not have permission to recalculate the cutting plan");
                button.setAttribute("data-dco-permission-title", "1");
            } else if (button.getAttribute("data-dco-permission-title") === "1" || (button.title && button.title.includes("صلاحية"))) {
                button.removeAttribute("title");
                button.removeAttribute("data-dco-permission-title");
            }
        });

    }

    function formRoot(frm) {
        return frm && frm.wrapper && (frm.wrapper[0] || frm.wrapper);
    }

    function pageRoot(frm) {
        const wrapper = frm && frm.page && frm.page.wrapper;
        return wrapper && (wrapper.nodeType ? wrapper : wrapper[0]);
    }

    function hideUnlessAllowed(root, selector, allowed) {
        if (!root) return;
        root.querySelectorAll(selector).forEach(button => {
            if (allowed) {
                if (button.hidden) button.hidden = false;
                button.removeAttribute("aria-hidden");
                return;
            }
            if (!button.hidden) button.hidden = true;
            if (button.getAttribute("aria-hidden") !== "true") {
                button.setAttribute("aria-hidden", "true");
            }
        });
    }

    function protectMeasurementPrint(frm) {
        const allowed = can(frm, "print_measurements");
        hideUnlessAllowed(formRoot(frm), MEASUREMENT_PRINT_SELECTOR, allowed);
        hideUnlessAllowed(formRoot(frm), WHATSAPP_SEND_SELECTOR, allowed);
        hideUnlessAllowed(pageRoot(frm), WHATSAPP_SEND_SELECTOR, allowed);
        const canSendInvoice = can(frm, "print_customer_invoice");
        hideUnlessAllowed(formRoot(frm), WHATSAPP_INVOICE_SELECTOR, canSendInvoice);
    }

    function protectMeasurementApi(frm) {
        const actions = window.AlmdinaMeasurementActions;
        if (!actions || actions.__almdinaPermissionGuarded || typeof actions.print !== "function") return;
        const originalPrint = actions.print.bind(actions);
        actions.print = targetFrm => {
            const active = targetFrm || window.cur_frm || frm;
            if (!can(active, "print_measurements")) {
                deny("You do not have permission to print the measurements.");
                return false;
            }
            return originalPrint(active);
        };
        actions.__almdinaPermissionGuarded = true;
    }

    function protectUnifiedPrintApi(frm) {
        const presenter = window.AlmdinaOrderDocumentPrint;
        if (!presenter || presenter.__almdinaPermissionGuarded) return;
        const originalMeasurements = typeof presenter.printMeasurements === "function"
            ? presenter.printMeasurements.bind(presenter)
            : null;
        const originalHtml = presenter.html;
        window.AlmdinaOrderDocumentPrint = Object.freeze({
            ...presenter,
            __almdinaPermissionGuarded: true,
            printInvoice(targetFrm) {
                return secureInvoicePrint(targetFrm || window.cur_frm || frm);
            },
            printMeasurements(targetFrm) {
                const active = targetFrm || window.cur_frm || frm;
                if (!can(active, "print_measurements")) {
                    deny("You do not have permission to print the measurements.");
                    return Promise.resolve(false);
                }
                return originalMeasurements
                    ? Promise.resolve(originalMeasurements(active))
                    : Promise.resolve(false);
            },
            html: originalHtml,
        });
    }

    function protectPlanPrintApis(frm) {
        const renderer = window.AlmdinaCuttingPlanRender;
        if (
            renderer
            && !renderer.__almdinaPrintPermissionGuarded
            && typeof renderer.print === "function"
        ) {
            const originalRendererPrint = renderer.print.bind(renderer);
            renderer.print = (targetFrm, planOverride = null, hint = null) => {
                const active = targetFrm || window.cur_frm || frm;
                if (!can(active, "print_cutting_plan")) {
                    deny("You do not have permission to print the cutting plan.");
                    return false;
                }
                return originalRendererPrint(active, planOverride, hint);
            };
            renderer.__almdinaPrintPermissionGuarded = true;
        }

        const tabs = window.AlmdinaPlanTabsUX;
        if (
            tabs
            && !tabs.__almdinaPrintPermissionGuarded
            && typeof tabs.printActivePlan === "function"
        ) {
            const originalTabsPrint = tabs.printActivePlan.bind(tabs);
            tabs.printActivePlan = (targetFrm, options) => {
                const active = targetFrm || window.cur_frm || frm;
                if (!can(active, "print_cutting_plan")) {
                    deny("You do not have permission to print the cutting plan.");
                    return false;
                }
                return originalTabsPrint(active, options);
            };
            tabs.__almdinaPrintPermissionGuarded = true;
        }
    }

    function apply(frm = window.cur_frm) {
        if (!frm || frm.doctype !== "Door Cutting Order") return;
        protectPlanActions(frm);
        protectMeasurementPrint(frm);
        protectMeasurementApi(frm);
        protectUnifiedPrintApi(frm);
        protectPlanPrintApis(frm);
    }

    function bindCaptureGuard(frm) {
        const root = frm && frm.wrapper && (frm.wrapper[0] || frm.wrapper);
        if (!root || root.__almdinaActionPermissionCaptureBound) return;
        root.__almdinaActionPermissionCaptureBound = true;
        root.addEventListener("click", event => {
            const planButton = event.target.closest && event.target.closest(PLAN_ACTION_SELECTOR);
            if (planButton && root.contains(planButton)) {
                const activeFrm = window.cur_frm;
                if (!activeFrm || activeFrm.doctype !== "Door Cutting Order") return;
                if (planIsLocked(activeFrm)) {
                    event.preventDefault();
                    event.stopPropagation();
                    event.stopImmediatePropagation();
                    deny("The plan is approved and locked");
                    return;
                }
                if (!can(activeFrm, "recalculate_plan")) {
                    event.preventDefault();
                    event.stopPropagation();
                    event.stopImmediatePropagation();
                    deny("You do not have permission to recalculate the cutting plan");
                    return;
                }
                const documentContext = window.AlmdinaDocumentContext;
                if (
                    documentContext
                    && typeof documentContext.canMutateCurrentStage === "function"
                    && !documentContext.canMutateCurrentStage(activeFrm)
                ) {
                    event.preventDefault();
                    event.stopPropagation();
                    event.stopImmediatePropagation();
                    const reason = typeof documentContext.stageMutationBlockReason === "function"
                        ? documentContext.stageMutationBlockReason(activeFrm)
                        : "";
                    deny(reason || "You can view this order only. Its current stage is outside your operational roles.");
                    return;
                }
                if (planButton.matches(MODE_ACTION_SELECTOR) && !can(activeFrm, "edit_optimizer_settings")) {
                    event.preventDefault();
                    event.stopPropagation();
                    event.stopImmediatePropagation();
                    deny("You do not have permission to edit the optimizer settings");
                }
            }
        }, true);
    }

    function bindGlobalDocumentGuard() {
        if (document.__almdinaDocumentPermissionBound) return;
        document.__almdinaDocumentPermissionBound = true;
        document.addEventListener("click", event => {
            const invoiceButton = event.target.closest && event.target.closest(CUSTOMER_INVOICE_SELECTOR);
            if (invoiceButton) {
                const frm = window.cur_frm;
                if (!frm || frm.doctype !== "Door Cutting Order") return;
                event.preventDefault();
                event.stopPropagation();
                event.stopImmediatePropagation();
                secureInvoicePrint(frm);
                return;
            }

            const measurementButton = event.target.closest && event.target.closest(MEASUREMENT_PRINT_SELECTOR);
            if (!measurementButton) return;
            const frm = window.cur_frm;
            if (frm && frm.doctype === "Door Cutting Order" && can(frm, "print_measurements")) return;
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
            deny("You do not have permission to print the measurements.");
        }, true);
    }

    function schedule(frm) {
        bindCaptureGuard(frm);
        bindGlobalDocumentGuard();
        apply(frm);
        const context = window.AlmdinaDocumentContext;
        if (context && typeof context.scheduleFrame === "function") {
            context.scheduleFrame(frm, "action-permission-frame", () => apply(frm));
            [100, 350, 900].forEach(delay => {
                context.schedule(frm, `action-permission-${delay}`, () => apply(frm), delay);
            });
            return;
        }
        requestAnimationFrame(() => {
            if (window.cur_frm === frm) apply(frm);
        });
        [100, 350, 900].forEach(delay => setTimeout(() => {
            if (window.cur_frm === frm) apply(frm);
        }, delay));
    }

    function scheduleObserverApply() {
        if (observerFrame !== null) return;
        observerFrame = requestAnimationFrame(() => {
            observerFrame = null;
            const frm = window.cur_frm;
            if (!frm || frm.doctype !== "Door Cutting Order") return;
            apply(frm);
        });
    }

    function observeFormRoot(frm) {
        const root = formRoot(frm);
        if (!root || typeof MutationObserver !== "function") return;
        if (root.__almdinaActionPermissionObserver) return;
        const observer = new MutationObserver(scheduleObserverApply);
        observer.observe(root, { childList: true, subtree: true });
        root.__almdinaActionPermissionObserver = observer;
    }

    frappe.ui.form.on("Door Cutting Order", {
        onload_post_render(frm) {
            observeFormRoot(frm);
            schedule(frm);
        },
        refresh(frm) {
            observeFormRoot(frm);
            schedule(frm);
        },
    });

    window.addEventListener("almdina:permissions-updated", () => schedule(window.cur_frm));
})();
