(() => {
    "use strict";

    if (window.AlmdinaDcoWorkspaceActivationLifecycle) return;

    const DOCTYPE = "Door Cutting Order";
    const ACTIVATION_FRAME_KEY = "workspace-sync-active-tab";
    const ACTIVATION_CLEANUP_KEY = "workspace-sync-tab-activation";

    function coordinator() {
        return window.AlmdinaWorkspaceSyncCoordinator || null;
    }

    function assetRegistry() {
        return window.AlmdinaDcoWorkspaceAssetRegistry || null;
    }

    function documentContext() {
        return window.AlmdinaDocumentContext || null;
    }

    function isOrderForm(frm) {
        return Boolean(frm && frm.doc && frm.doctype === DOCTYPE);
    }

    function formRoot(frm) {
        const wrapper = frm && frm.wrapper;
        return wrapper && (wrapper.nodeType ? wrapper : wrapper[0]);
    }

    function currentTabFieldname(frm) {
        // Frappe v16 can leave layout.current_tab pointing at the previously
        // activated tab while get_active_tab() already reflects the tab that is
        // actually selected in the form. Prefer the host's canonical active-tab
        // API and keep layout.current_tab only as a compatibility fallback.
        const activeTab = frm && typeof frm.get_active_tab === "function"
            ? frm.get_active_tab()
            : null;
        const activeFieldname = String(
            activeTab
            && activeTab.df
            && activeTab.df.fieldname
            || ""
        ).trim();
        if (activeFieldname) return activeFieldname;

        return String(
            frm
            && frm.layout
            && frm.layout.current_tab
            && frm.layout.current_tab.df
            && frm.layout.current_tab.df.fieldname
            || ""
        ).trim();
    }

    function activationFields() {
        const registry = assetRegistry();
        if (registry && typeof registry.activationFields === "function") {
            return new Set(registry.activationFields());
        }
        const owner = coordinator();
        if (!owner || typeof owner.activationFields !== "function") return new Set();
        return new Set(owner.activationFields());
    }

    function capture(frm) {
        const context = documentContext();
        if (context && typeof context.capture === "function") return context.capture(frm);
        return null;
    }

    function activationStillCurrent(frm, identity, fieldname) {
        if (!isOrderForm(frm) || currentTabFieldname(frm) !== fieldname) return false;
        const context = documentContext();
        if (identity && context && typeof context.isCurrent === "function") {
            return context.isCurrent(frm, identity);
        }
        return window.cur_frm === frm;
    }

    function reconcileLoadedFeature(frm, fieldname) {
        const permissionOwner = window.AlmdinaOrderPermissionRefreshUX;
        if (permissionOwner && typeof permissionOwner.applySurfaces === "function") {
            permissionOwner.applySurfaces(frm);
        }

        if (fieldname === "results_tab" || fieldname === "cost_tab") {
            // The page-level edit toolbar is eager, while the feature edit-session
            // APIs are lazy. Re-evaluate it after either bundle becomes ready so a
            // first visit cannot retain the pre-load disabled state.
            const editActions = window.AlmdinaPageEditActionUX;
            if (editActions && typeof editActions.sync === "function") {
                editActions.sync(frm);
            }
        }
    }

    function initializeLoadedFeature(frm, fieldname) {
        if (fieldname === "operational_files_tab") {
            const panel = window.AlmdinaOperationalFilesUX;
            if (panel && typeof panel.render === "function") panel.render(frm);
            return;
        }
        if (fieldname !== "cost_tab") return;

        // Cost-only modules are evaluated after the form's original refresh hooks.
        // Initialize their runtime owners explicitly before the first Cost state
        // activation so the initial render already has secure print actions and
        // their observers/presenter wrappers installed.
        const financialDocuments = window.AlmdinaFinancialDocuments;
        if (financialDocuments && typeof financialDocuments.apply === "function") {
            financialDocuments.apply(frm);
        }

        const invoiceToolbar = window.AlmdinaCustomerInvoiceToolbarUX;
        if (invoiceToolbar && typeof invoiceToolbar.install === "function") {
            invoiceToolbar.install(frm);
        }
    }

    async function activate(frm, options = {}) {
        const owner = coordinator();
        if (!isOrderForm(frm) || !owner || typeof owner.activateCurrent !== "function") {
            return [];
        }

        const fieldname = String(options.fieldname || currentTabFieldname(frm)).trim();
        const identity = capture(frm);
        const registry = assetRegistry();
        if (registry && typeof registry.ensureForTab === "function") {
            await registry.ensureForTab(fieldname);
            // Downloading a feature may outlive the tab click or even the document.
            // Keep the cached assets, but never activate stale workspace data.
            if (!activationStillCurrent(frm, identity, fieldname)) return [];
            reconcileLoadedFeature(frm, fieldname);
            initializeLoadedFeature(frm, fieldname);
        }

        // Keep the legacy activation contract explicit for lifecycle checks:
        // return owner.activateCurrent(frm, options);
        const loaded = await owner.activateCurrent(frm, { ...options, fieldname });
        if (fieldname === "cost_tab" && activationStillCurrent(frm, identity, fieldname)) {
            const costRecovery = window.AlmdinaDcoRecovery && window.AlmdinaDcoRecovery.CostCheckpoint;
            if (costRecovery && typeof costRecovery.initialize === "function") {
                costRecovery.initialize(frm);
            }
        }
        return loaded;
    }

    function schedule(frm, options = {}) {
        if (!isOrderForm(frm)) return null;
        const context = documentContext();
        const run = () => {
            activate(frm, options).catch((error) => {
                console.error("DCO active workspace load failed", error);
            });
        };
        if (context && typeof context.scheduleFrame === "function") {
            return context.scheduleFrame(frm, ACTIVATION_FRAME_KEY, run);
        }
        const requestFrame = window.requestAnimationFrame || window.setTimeout;
        return requestFrame.call(window, run);
    }

    function install(frm) {
        if (!isOrderForm(frm)) return false;
        const root = formRoot(frm);
        if (!root || typeof root.addEventListener !== "function") return false;
        if (
            frm.__almdinaWorkspaceActivationRoot === root
            && frm.__almdinaWorkspaceActivationHandler
        ) {
            return true;
        }

        const previousRoot = frm.__almdinaWorkspaceActivationRoot;
        const previousHandler = frm.__almdinaWorkspaceActivationHandler;
        if (
            previousRoot
            && previousHandler
            && typeof previousRoot.removeEventListener === "function"
        ) {
            previousRoot.removeEventListener("click", previousHandler);
        }

        const handler = (event) => {
            const target = event && event.target && typeof event.target.closest === "function"
                ? event.target.closest("[data-fieldname]")
                : null;
            const fieldname = String(target && target.getAttribute("data-fieldname") || "");
            if (!fieldname || !activationFields().has(fieldname)) return;

            // Compatibility fallback for hosts/themes where the delegated field
            // click remains available. Frappe v16's authoritative activation signal
            // is on_tab_change below; the shared frame key keeps both paths idempotent.
            schedule(frm, { fieldname });
        };

        root.addEventListener("click", handler);
        frm.__almdinaWorkspaceActivationRoot = root;
        frm.__almdinaWorkspaceActivationHandler = handler;

        const context = documentContext();
        if (context && typeof context.registerCleanup === "function") {
            context.registerCleanup(frm, ACTIVATION_CLEANUP_KEY, () => {
                if (typeof root.removeEventListener === "function") {
                    root.removeEventListener("click", handler);
                }
                if (frm.__almdinaWorkspaceActivationRoot === root) {
                    frm.__almdinaWorkspaceActivationRoot = null;
                    frm.__almdinaWorkspaceActivationHandler = null;
                }
            });
        }
        return true;
    }

    function activateOnLifecycle(frm) {
        install(frm);
        schedule(frm);
    }

    frappe.ui.form.on(DOCTYPE, {
        onload_post_render(frm) {
            activateOnLifecycle(frm);
        },
        refresh(frm) {
            activateOnLifecycle(frm);
        },
        on_tab_change(frm) {
            // Frappe v16 updates active_tab_map before firing this host lifecycle
            // event, so get_active_tab() is authoritative here. This is the primary
            // activation signal for lazy Plan/Cost workspaces.
            schedule(frm);
        },
    });

    window.addEventListener("almdina:permissions-updated", () => {
        const frm = window.cur_frm;
        if (isOrderForm(frm)) schedule(frm, { force: true });
    });

    window.AlmdinaDcoWorkspaceActivationLifecycle = Object.freeze({
        activationFields,
        activate,
        schedule,
        install,
    });
})();
