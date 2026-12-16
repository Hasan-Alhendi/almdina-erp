(() => {
    "use strict";

    const root = window.AlmdinaDcoRecovery = window.AlmdinaDcoRecovery || Object.create(null);
    if (root.ServerReconciliation) return;

    const METHOD = "almdina_erp.almdina_erp.services.new_order_recovery_service.reconcile_new_order_creation";

    async function reconcileNewCreation(creationToken) {
        const response = await frappe.call({
            method: METHOD,
            args: { creation_token: String(creationToken || "") },
            freeze: false,
        });
        const result = response && response.message;
        if (!result || !["CREATED", "NOT_FOUND"].includes(result.status)) {
            const error = new Error("Server returned an invalid NEW recovery reconciliation result");
            error.code = "invalid_reconciliation";
            throw error;
        }
        if (result.status === "CREATED" && !String(result.door_cutting_order || "").trim()) {
            const error = new Error("Server reconciliation omitted the permanent DCO identity");
            error.code = "invalid_reconciliation";
            throw error;
        }
        return Object.freeze({ ...result });
    }

    root.ServerReconciliation = Object.freeze({ METHOD, reconcileNewCreation });

    async function readEditContext(name) {
        const response = await frappe.call({
            method: "almdina_erp.almdina_erp.services.order_lifecycle_permission_service.get_order_lifecycle_context",
            type: "GET",
            args: { order_name: name, include_edit_recovery: true },
            quiet: true,
        });
        const context = response && response.message;
        if (context?.order_name !== name || !context.modified) throw new Error("Invalid order recovery context");
        return context;
    }

    async function readOrder(name) {
        const response = await frappe.call({
            method: "frappe.client.get",
            type: "GET",
            args: { doctype: "Door Cutting Order", name },
            quiet: true,
        });
        const doc = response && response.message;
        if (doc?.doctype !== "Door Cutting Order" || doc.name !== name || !doc.modified) {
            throw new Error("Invalid order recovery document");
        }
        return doc;
    }

    root.EditRecoveryApi = Object.freeze({ readEditContext, readOrder });
})();
