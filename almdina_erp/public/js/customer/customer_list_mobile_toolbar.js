(() => {
    "use strict";

    const MOBILE_MAX_WIDTH = 768;
    const STYLESHEET_ID = "alm-customer-list-mobile-toolbar";
    const STYLESHEET_HREF = "/assets/almdina_erp/css/customer_list_mobile_toolbar.css?v=2";
    const SLOT_ATTRIBUTE = "data-alm-customer-toolbar-slot";
    const MOBILE_CLASS = "alm-customer-list--mobile";

    function ensureStylesheet() {
        if (typeof document === "undefined" || !document.head) return;
        if (document.getElementById(STYLESHEET_ID)) return;
        const link = document.createElement("link");
        link.id = STYLESHEET_ID;
        link.rel = "stylesheet";
        link.href = STYLESHEET_HREF;
        document.head.appendChild(link);
    }

    function eachElement(node, visit) {
        if (!node || !node.children) return;
        Array.from(node.children).forEach(child => {
            if (!child || child.nodeType !== 1) return;
            visit(child);
            eachElement(child, visit);
        });
    }

    function findElement(root, predicate) {
        let found = null;
        eachElement(root, node => {
            if (!found && predicate(node)) found = node;
        });
        return found;
    }

    function hasClassName(node, name) {
        return Boolean(node && node.classList && node.classList.contains(name));
    }

    function fieldName(node) {
        if (!node) return "";
        if (node.dataset && node.dataset.fieldname) return String(node.dataset.fieldname);
        if (typeof node.getAttribute === "function") {
            return String(node.getAttribute("data-fieldname") || "");
        }
        return "";
    }

    function tagSlot(node, slot) {
        if (node && typeof node.setAttribute === "function") {
            node.setAttribute(SLOT_ATTRIBUTE, slot);
        }
    }

    function clearSlots(root) {
        const pageForm = findElement(root, node => hasClassName(node, "page-form"));
        eachElement(pageForm || root, node => {
            if (
                typeof node.hasAttribute === "function"
                && node.hasAttribute(SLOT_ATTRIBUTE)
                && typeof node.removeAttribute === "function"
            ) {
                node.removeAttribute(SLOT_ATTRIBUTE);
            }
        });
    }

    function directChild(parent, predicate) {
        if (!parent || !parent.children) return null;
        return Array.from(parent.children).find(child => child && child.nodeType === 1 && predicate(child)) || null;
    }

    function positiveWidth(value) {
        const width = Number(value);
        return Number.isFinite(width) && width > 0 ? width : null;
    }

    function viewportWidth(root) {
        const widths = [
            root && root.getBoundingClientRect && root.getBoundingClientRect().width,
            typeof document !== "undefined" && document.documentElement && document.documentElement.clientWidth,
            typeof window !== "undefined" && window.innerWidth,
        ].map(positiveWidth).filter(Boolean);
        return widths.length ? Math.min(...widths) : Number.POSITIVE_INFINITY;
    }

    function usesMobileToolbar(root) {
        return viewportWidth(root) <= MOBILE_MAX_WIDTH;
    }

    function rootNode(listview) {
        const wrapper = listview && listview.page && listview.page.wrapper;
        if (!wrapper) return null;
        return wrapper.nodeType ? wrapper : wrapper[0];
    }

    function installToolbar(listview, reconcile) {
        if (!listview) return;
        if (listview._almStandardListToolbarInstalled) {
            reconcile(listview);
            return;
        }
        listview._almStandardListToolbarInstalled = true;
        const onResize = () => reconcile(listview);
        if (typeof window.addEventListener === "function") {
            window.addEventListener("resize", onResize, { passive: true });
        }
        if (window.matchMedia) {
            try {
                const media = window.matchMedia("(max-width: 768px)");
                if (typeof media.addEventListener === "function") media.addEventListener("change", onResize);
                else if (typeof media.addListener === "function") media.addListener(onResize);
            } catch (error) {
                // matchMedia is optional; resize still reconciles the toolbar.
            }
        }
        reconcile(listview);
    }

    function bindStandardListToolbar(doctype, markerClass) {
        frappe.listview_settings = frappe.listview_settings || {};
        const existing = frappe.listview_settings[doctype] || {};
        const originalOnload = existing.onload;
        const originalRefresh = existing.refresh;

        function reconcile(listview) {
            const root = rootNode(listview);
            if (!root || !root.classList) return false;
            ensureStylesheet();
            clearSlots(root);
            const mobile = usesMobileToolbar(root);
            root.classList.toggle(markerClass, mobile);
            root.classList.toggle("alm-standard-list--mobile", mobile);
            if (!mobile) return false;
            return layoutToolbar(root);
        }

        function install(listview) {
            installToolbar(listview, reconcile);
        }

        frappe.listview_settings[doctype] = Object.assign({}, existing, {
            onload(listview) {
                if (typeof originalOnload === "function") originalOnload.call(this, listview);
                install(listview);
            },
            refresh(listview) {
                if (typeof originalRefresh === "function") originalRefresh.call(this, listview);
                install(listview);
            },
        });
        return reconcile;
    }

    function layoutToolbar(root) {
        const pageForm = findElement(root, node => hasClassName(node, "page-form"));
        if (!pageForm) return false;
        const search = findElement(pageForm, node =>
            hasClassName(node, "frappe-control") && fieldName(node) === "name"
        );
        const filterSelector = findElement(pageForm, node => hasClassName(node, "filter-selector"));
        const sortSelector = findElement(pageForm, node => hasClassName(node, "sort-selector"));
        const refresh = filterSelector && (
            directChild(filterSelector, node => hasClassName(node, "hidden-lg"))
            || findElement(filterSelector, node => hasClassName(node, "hidden-lg"))
        );
        const filterButton = filterSelector && findElement(
            filterSelector,
            node => hasClassName(node, "filter-button")
        );
        const filterGroup = filterButton && filterButton.parentNode && filterButton.parentNode !== filterSelector
            ? filterButton.parentNode
            : filterButton;
        const sortButton = sortSelector && (
            directChild(sortSelector, node => hasClassName(node, "hidden-lg"))
            || findElement(sortSelector, node => hasClassName(node, "hidden-lg"))
        );

        tagSlot(search, "search");
        tagSlot(refresh, "refresh");
        tagSlot(filterGroup, "filter");
        tagSlot(sortButton, "sort");
        eachElement(pageForm, node => {
            if (!hasClassName(node, "frappe-control") || node === search) return;
            if (typeof node.getAttribute === "function" && node.getAttribute(SLOT_ATTRIBUTE)) return;
            tagSlot(node, "secondary");
        });
        return true;
    }

    const reconcileCustomerListToolbar = bindStandardListToolbar("Customer", MOBILE_CLASS);
    const reconcileEdgeBandingListToolbar = bindStandardListToolbar(
        "Edge Banding Type",
        "alm-edge-banding-list--mobile"
    );
    const reconcileRoleListToolbar = bindStandardListToolbar(
        "Role",
        "alm-role-list--mobile"
    );

    window.AlmdinaCustomerListToolbar = Object.freeze({
        MOBILE_MAX_WIDTH,
        STYLESHEET_HREF,
        reconcileCustomerListToolbar,
        usesMobileToolbar,
    });
    window.AlmdinaEdgeBandingListToolbar = Object.freeze({
        MOBILE_MAX_WIDTH,
        reconcileEdgeBandingListToolbar,
        usesMobileToolbar,
    });
    window.AlmdinaRoleListToolbar = Object.freeze({
        MOBILE_MAX_WIDTH,
        reconcileRoleListToolbar,
        usesMobileToolbar,
    });
})();
