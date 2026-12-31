(() => {
    "use strict";

    // Frappe and the DCO offline/form meta hydrators can evaluate this file more
    // than once in the same Desk session. Re-running would append the same
    // custom_filter_configs again and leave duplicate controls beside search.
    if (window.AlmdinaDoorCuttingOrderListUX) return;

    const METHODS = Object.freeze({
        doctype: "Door Cutting Order",
        roleFlags: "almdina_erp.almdina_erp.services.shop_floor_query_service.get_order_operational_role_flags",
        statusFilterOptions: "almdina_erp.almdina_erp.services.shop_floor_query_service.get_status_filter_options",
        assigneeFilterOptions: "almdina_erp.almdina_erp.services.shop_floor_query_service.get_assignee_filter_options",
    });
    const KANBAN_CARD_FIELDS = Object.freeze([
        "customer",
        "board_description",
        "edge_color",
    ]);
    const KANBAN_VIEW_PATCH_KEY = "__almdinaDcoCardPresentationInstalled";
    const MOBILE_CARD_STYLESHEET_ID = "almdina-dco-mobile-list-css";
    const MOBILE_CARD_STYLESHEET_HREF = "/assets/almdina_erp/css/door_cutting_order_mobile_list.css?v=13";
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

    function uiDirection() {
        const locale = window.AlmdinaLocale;
        if (locale && typeof locale.direction === "function") {
            const value = locale.direction();
            if (value === "ltr" || value === "rtl") return value;
        }
        const root = typeof document !== "undefined" ? document.documentElement : null;
        const dir = root && root.getAttribute("dir");
        return dir === "ltr" ? "ltr" : "rtl";
    }

    const STATUS_LABELS = Object.freeze({
        Draft: "Draft",
        "Pending Review": "Pending Review",
        Approved: "Approved",
        "Ready for Delivery": "Ready for delivery",
        Delivered: "Delivered",
        Completed: "Order completed",
        Rejected: "Order rejected",
        "On Hold": "Order on hold",
        Cancelled: "Cancelled",
    });
    const MOBILE_CARD_STATES = Object.freeze({
        in_progress: Object.freeze({
            label: "In progress",
            cardClass: "is-in-progress",
            icon: "activity",
            history: false,
        }),
        ready: Object.freeze({
            label: "Ready to start",
            cardClass: "is-ready",
            icon: "play",
            history: false,
        }),
        ready_for_delivery: Object.freeze({
            label: "Ready for delivery",
            cardClass: "is-ready-for-delivery",
            icon: "package",
            history: false,
        }),
        completed: Object.freeze({
            label: "Order completed",
            cardClass: "is-completed",
            icon: "circle-check",
            history: true,
        }),
        delivered: Object.freeze({
            label: "Delivered",
            cardClass: "is-delivered",
            icon: "truck",
            history: true,
        }),
        cancelled: Object.freeze({
            label: "Cancelled",
            cardClass: "is-cancelled",
            icon: "x",
            history: true,
        }),
    });
    const MOBILE_ACTION_PRESENTATION = Object.freeze({
        start: Object.freeze({
            label: "Start work",
            className: "is-start",
            icon: "play",
        }),
        handoff: Object.freeze({
            label: "Finish work",
            className: "is-finish",
            icon: "check",
        }),
        deliver: Object.freeze({
            label: "Delivered",
            className: "is-deliver",
            icon: "package-check",
        }),
    });
    const PERSONAL_QUEUE_SORT_RULES = Object.freeze({
        in_progress: Object.freeze({ rank: 0, field: "start_time", direction: -1 }),
        ready: Object.freeze({ rank: 1, field: "assignment_time", direction: 1 }),
        ready_for_delivery: Object.freeze({ rank: 2, field: "ready_for_delivery_time", direction: -1 }),
        completed: Object.freeze({ rank: 3, field: "completion_time", direction: -1 }),
        delivered: Object.freeze({ rank: 4, field: "modified", direction: -1 }),
    });
    const DESKTOP_QUEUE_SORT_RULES = Object.freeze({
        in_progress: Object.freeze({ rank: 0, field: "assignment_time", direction: 1 }),
        ready: Object.freeze({ rank: 1, field: "assignment_time", direction: 1 }),
        completed: Object.freeze({ rank: 2, field: "completion_time", direction: -1 }),
    });
    const OVERVIEW_LIST_SORT_RULES = Object.freeze({
        active: Object.freeze({ rank: 0, field: "modified", direction: -1 }),
        delivered: Object.freeze({ rank: 1, field: "modified", direction: -1 }),
    });
    const OVERVIEW_DEFAULT_SORT_FIELD = "__dco_default_sort";
    const OVERVIEW_DEFAULT_SORT_LABEL = "Default sort";
    const OVERVIEW_DEFAULT_SORT_MIGRATION_KEY = "dco.overviewDefaultSort.v1";
    const DESKTOP_DELIVERY_ROW_CLASS = Object.freeze({
        ready_for_delivery: "dco-list-row-ready-for-delivery",
        delivered: "dco-list-row-delivered",
        cancelled: "dco-list-row-cancelled",
    });
    const DESKTOP_DELIVERY_ROW_CLASSES = Object.freeze([
        DESKTOP_DELIVERY_ROW_CLASS.ready_for_delivery,
        DESKTOP_DELIVERY_ROW_CLASS.delivered,
        DESKTOP_DELIVERY_ROW_CLASS.cancelled,
    ]);
    const STATUS_FILTER_SLOT_CLASS = "dco-status-filter-slot";
    const STATUS_FILTER_FIELDNAME = "status";
    const STATUS_FILTER_ALL_LABEL = "All statuses";
    const ASSIGNEE_FILTER_FIELDNAME = "current_assignee";
    const ASSIGNEE_FILTER_ALL_LABEL = "All workers";
    const PRICE_APPROVAL_FILTER_FIELDNAME = "price_approval_status";
    const PRICE_APPROVAL_FILTER_ALL_LABEL = "All price statuses";
    const PRICE_APPROVAL_STATUS_APPROVED = "Approved";
    const PRICE_APPROVAL_STATUS_UNAPPROVED = "Unapproved";
    const DEFAULT_STATUS_OPTIONS = Object.freeze([
        Object.freeze({ value: "Draft", label: "Draft" }),
        Object.freeze({ value: "Delivered", label: "Delivered" }),
        Object.freeze({ value: "Cancelled", label: "Cancelled" }),
    ]);
    const PRICE_APPROVAL_FILTER_OPTIONS = Object.freeze([
        Object.freeze({ value: PRICE_APPROVAL_STATUS_APPROVED, label: "Approved" }),
        Object.freeze({ value: PRICE_APPROVAL_STATUS_UNAPPROVED, label: "Unapproved" }),
    ]);
    let loadedStatusOptions = [...DEFAULT_STATUS_OPTIONS];
    let loadedAssigneeOptions = [];
    let statusOptionsGeneration = 0;
    let assigneeOptionsGeneration = 0;

    frappe.listview_settings = frappe.listview_settings || {};
    const existing = frappe.listview_settings[METHODS.doctype] || {};
    const originalOnload = existing.onload;
    const originalRefresh = existing.refresh;

    function kanbanCardFields(fields) {
        const configured = Array.isArray(fields) ? fields : [];
        return [...new Set([...KANBAN_CARD_FIELDS, ...configured]
            .map(field => typeof field === "string" ? field : field && field.fieldname)
            .map(fieldname => String(fieldname || "").trim())
            .filter(fieldname => fieldname && fieldname !== "name"))];
    }

    function kanbanNameField() {
        if (frappe.model && typeof frappe.model.get_std_field === "function") {
            const field = frappe.model.get_std_field("name");
            if (field) return field;
        }
        return {
            fieldname: "name",
            fieldtype: "Data",
            label: "ID",
            parent: METHODS.doctype,
        };
    }

    function applyKanbanCardPresentation(view) {
        if (!view || view.doctype !== METHODS.doctype) return view;

        view.card_meta = Object.assign({}, view.card_meta || {}, {
            title_field: kanbanNameField(),
        });
        if (view.board) {
            view.board.fields = kanbanCardFields(view.board.fields);
            view.board.show_labels = 1;
        }
        return view;
    }

    function installKanbanCardPresentation() {
        // Frappe v16 otherwise selects the first visible text field as the card
        // title. For DCO that is optional order_notes, which renders as `null`.
        // Keep the correction Kanban-scoped so Form/List document titles stay intact.
        const prototype = frappe.views
            && frappe.views.KanbanView
            && frappe.views.KanbanView.prototype;
        if (!prototype || prototype[KANBAN_VIEW_PATCH_KEY]) return;

        const originalSetupDefaults = prototype.setup_defaults;
        if (typeof originalSetupDefaults !== "function") return;

        prototype.setup_defaults = function dcoKanbanSetupDefaults(...args) {
            return Promise.resolve(originalSetupDefaults.apply(this, args)).then(result => {
                applyKanbanCardPresentation(this);
                return result;
            });
        };

        const originalRender = prototype.render;
        if (typeof originalRender === "function") {
            prototype.render = function dcoReadOnlyKanbanRender(...args) {
                const result = originalRender.apply(this, args);
                if (
                    this.doctype === METHODS.doctype
                    && this.board
                    && this.board.field_name === STATUS_FILTER_FIELDNAME
                    && this.$result
                ) {
                    this.$result.find(".kanban-cards").each((_index, element) => {
                        const sortable = window.Sortable && window.Sortable.get(element);
                        if (sortable) sortable.option("disabled", true);
                    });
                    this.$result.find(".add-card, .new-card-area").remove();
                    this.$result.find(".kanban-card-body").css("cursor", "default");
                }
                return result;
            };
        }
        prototype[KANBAN_VIEW_PATCH_KEY] = true;
    }

    installKanbanCardPresentation();

    function rootNode(listview) {
        const wrapper = listview && listview.page && listview.page.wrapper;
        return wrapper && (wrapper.nodeType ? wrapper : wrapper[0]);
    }

    function ensureMobileCardStylesheet() {
        if (typeof document === "undefined" || !document.head) return;
        if (document.getElementById(MOBILE_CARD_STYLESHEET_ID)) return;
        const link = document.createElement("link");
        link.id = MOBILE_CARD_STYLESHEET_ID;
        link.rel = "stylesheet";
        link.href = MOBILE_CARD_STYLESHEET_HREF;
        document.head.appendChild(link);
    }

    function escapeHtml(value) {
        if (frappe.utils && typeof frappe.utils.escape_html === "function") {
            return frappe.utils.escape_html(String(value ?? ""));
        }
        return String(value ?? "")
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;")
            .replaceAll('"', "&quot;")
            .replaceAll("'", "&#039;");
    }

    function displayValue(value) {
        const normalized = String(value ?? "").trim();
        return normalized || "—";
    }

    function listTextHtml(value) {
        const text = String(value ?? "");
        return text ? `<span>${escapeHtml(text)}</span>` : "";
    }

    function isEmailLike(value) {
        return String(value || "").includes("@");
    }

    function assigneeLabel(userId) {
        const id = String(userId || "").trim();
        if (!id) return "";
        let name = "";
        if (frappe.user && typeof frappe.user.full_name === "function") {
            name = String(frappe.user.full_name(id) || "").trim();
        }
        if (!name && typeof frappe.user_info === "function") {
            const info = frappe.user_info(id) || {};
            name = String(info.fullname || info.full_name || "").trim();
        }
        if (!name || name === id || isEmailLike(name)) return "";
        return name;
    }

    function rememberAssigneeNames(rows) {
        const map = {};
        (rows || []).forEach((row) => {
            const id = String(row && row.name || "").trim();
            const fullname = String(row && row.full_name || "").trim();
            if (!id || !fullname || fullname === id || isEmailLike(fullname)) return;
            map[id] = { fullname, email: id };
        });
        if (!Object.keys(map).length) return;
        if (typeof frappe.update_user_info === "function") {
            frappe.update_user_info(map);
            return;
        }
        frappe.boot = frappe.boot || {};
        frappe.boot.user_info = Object.assign({}, frappe.boot.user_info || {}, map);
    }

    function resolveAssigneeNames(listview) {
        if (!listview || !frappe.db || typeof frappe.db.get_list !== "function") return;
        const missing = [...new Set(
            (listview.data || [])
                .map(doc => String(doc && doc.current_assignee || "").trim())
                .filter(Boolean)
        )].filter(id => !assigneeLabel(id));
        if (!missing.length) return;
        if (listview._dcoAssigneeNamesKey === missing.join("\u001f")) return;
        listview._dcoAssigneeNamesKey = missing.join("\u001f");
        frappe.db.get_list("User", {
            filters: { name: ["in", missing] },
            fields: ["name", "full_name"],
            limit: missing.length,
        }).then((rows) => {
            rememberAssigneeNames(rows);
            if (typeof listview.render_list === "function") listview.render_list();
        }).catch(() => {
            listview._dcoAssigneeNamesKey = null;
        });
    }

    function searchField(listview) {
        return listview && listview.page && listview.page.fields_dict
            ? listview.page.fields_dict.name
            : null;
    }

    function searchInputs(listview) {
        const root = rootNode(listview);
        if (!root) return [];
        return [...root.querySelectorAll(
            ".list-search input, .list-search .form-control, input[data-fieldname='name'], input[data-dco-order-search='1']"
        )];
    }

    function normalizedTerm(value) {
        return String(value || "")
            .trim()
            .replace(/^%+/, "")
            .replace(/%+$/, "");
    }

    function isNameFilter(filter, doctype) {
        return Array.isArray(filter)
            && filter.length >= 4
            && filter[0] === doctype
            && filter[1] === "name";
    }

    function uniqueStatusOptions(rows) {
        const options = [];
        const seen = new Set();
        (rows || []).forEach((row) => {
            const value = String(row && (row.value || row.label) || "").trim();
            const label = String(row && (row.label || row.value) || "").trim();
            if (!value || seen.has(value)) return;
            seen.add(value);
            options.push({ value, label: label || value });
        });
        return options;
    }

    function queryFilterFact(filter, doctype) {
        if (!Array.isArray(filter)) return null;
        if (filter.length >= 4) {
            if (filter[0] !== doctype) return null;
            return { field: filter[1], operator: String(filter[2] || "=").toLowerCase(), value: filter[3] };
        }
        if (filter.length === 3) {
            return { field: filter[0], operator: String(filter[1] || "=").toLowerCase(), value: filter[2] };
        }
        if (filter.length === 2) {
            return { field: filter[0], operator: "=", value: filter[1] };
        }
        return null;
    }

    function filterIncludesValue(fact, expected) {
        if (!fact) return false;
        if (fact.operator === "=") return String(fact.value || "").trim() === expected;
        if (fact.operator === "in" && Array.isArray(fact.value)) {
            return fact.value.some(value => String(value || "").trim() === expected);
        }
        return false;
    }

    function applyPriceApprovalScopeFilter(args, doctype) {
        // This is a ListView query policy, not a mutation of commercial approval history.
        // All-price views retain cancellations; price-filtered views omit them unless
        // the user explicitly requested Cancelled through a status filter.
        if (!args || doctype !== METHODS.doctype || !Array.isArray(args.filters)) return args;
        const facts = args.filters.map(filter => queryFilterFact(filter, doctype));
        const priceFiltered = facts.some(fact =>
            fact && fact.field === PRICE_APPROVAL_FILTER_FIELDNAME
            && (filterIncludesValue(fact, PRICE_APPROVAL_STATUS_APPROVED)
                || filterIncludesValue(fact, PRICE_APPROVAL_STATUS_UNAPPROVED))
        );
        if (!priceFiltered) return args;

        const statusFilters = [
            ...facts,
            ...(Array.isArray(args.or_filters)
                ? args.or_filters.map(filter => queryFilterFact(filter, doctype)) : []),
        ].filter(fact => fact && fact.field === STATUS_FILTER_FIELDNAME);
        if (statusFilters.some(fact =>
            filterIncludesValue(fact, "Cancelled")
            || (fact.operator === "!=" && String(fact.value || "").trim() === "Cancelled")
        )) return args;

        return {
            ...args,
            filters: [...args.filters, [doctype, STATUS_FILTER_FIELDNAME, "!=", "Cancelled"]],
        };
    }

    function installCombinedSearch(listview) {
        if (!listview || listview._dcoCombinedSearchInstalled || typeof listview.get_args !== "function") return;
        const originalGetArgs = listview.get_args.bind(listview);

        listview.get_args = function dcoCombinedSearchArgs() {
            const args = applyPriceApprovalScopeFilter(originalGetArgs(), this.doctype);
            const field = searchField(this);
            const term = normalizedTerm(field && typeof field.get_value === "function" ? field.get_value() : "");
            if (!term) return args;

            args.filters = (args.filters || []).filter(filter => !isNameFilter(filter, this.doctype));
            const pattern = `%${term}%`;
            args.or_filters = [
                ...(args.or_filters || []),
                [this.doctype, "name", "like", pattern],
                [this.doctype, "customer", "like", pattern],
            ];
            return args;
        };

        listview._dcoCombinedSearchInstalled = true;
    }

    function applySearchHint(listview) {
        const field = searchField(listview);
        if (field && field.df) {
            field.df.label = translate("Customer name or order number");
            field.df.description = translate("Search by customer name or order number, for example DCO-2026-00004");
        }
        if (field && typeof field.set_label === "function") {
            field.set_label(translate("Customer name or order number"));
        }

        const root = rootNode(listview);
        if (root) {
            const wrapper = field && field.wrapper ? (field.wrapper.nodeType ? field.wrapper : field.wrapper[0]) : null;
            const label = wrapper && wrapper.querySelector(".control-label");
            if (label) label.textContent = translate("Customer name or order number");
        }

        searchInputs(listview).forEach(input => {
            input.setAttribute("data-dco-order-search", "1");
            input.placeholder = translate("Search by customer name or order number");
            input.setAttribute("aria-label", translate("Search by customer name or order number"));
            input.title = translate("You can search by customer name or order number, for example DCO-2026-00004");
        });
    }

    function isPhoneLayout(root) {
        const responsiveDevice = window.AlmdinaResponsiveDevice;
        if (responsiveDevice && typeof responsiveDevice.usesCardLayout === "function") {
            return responsiveDevice.usesCardLayout(root);
        }
        if (responsiveDevice && typeof responsiveDevice.isPhoneLayout === "function") {
            return responsiveDevice.isPhoneLayout(root);
        }
        try {
            return Boolean(
                window.matchMedia
                && window.matchMedia("(max-width: 600px)").matches
            );
        } catch (error) {
            return false;
        }
    }

    function statusFilterOptions() {
        return [
            { value: "", label: translate(STATUS_FILTER_ALL_LABEL) },
            ...loadedStatusOptions.map(option => ({
                value: option.value,
                label: translate(option.label),
            })),
        ];
    }

    function statusFilterConfig(options = {}) {
        const localize = options.localize !== false;
        const labelFor = (message) => (localize ? translate(message) : message);
        return {
            fieldtype: "Select",
            fieldname: STATUS_FILTER_FIELDNAME,
            label: labelFor("Status"),
            options: localize
                ? statusFilterOptions()
                : [
                    { value: "", label: STATUS_FILTER_ALL_LABEL },
                    ...loadedStatusOptions.map(option => ({
                        value: option.value,
                        label: option.label,
                    })),
                ],
            condition: "=",
        };
    }

    function assigneeFilterOptions() {
        return [
            { value: "", label: translate(ASSIGNEE_FILTER_ALL_LABEL) },
            ...loadedAssigneeOptions.map(option => ({
                value: option.value,
                label: option.label,
            })),
        ];
    }

    function assigneeFilterConfig(options = {}) {
        const localize = options.localize !== false;
        const labelFor = (message) => (localize ? translate(message) : message);
        return {
            fieldtype: "Select",
            fieldname: ASSIGNEE_FILTER_FIELDNAME,
            label: labelFor("Current worker"),
            options: localize
                ? assigneeFilterOptions()
                : [
                    { value: "", label: ASSIGNEE_FILTER_ALL_LABEL },
                    ...loadedAssigneeOptions.map(option => ({
                        value: option.value,
                        label: option.label,
                    })),
                ],
            condition: "=",
        };
    }

    function priceApprovalFilterOptions() {
        return [
            { value: "", label: translate(PRICE_APPROVAL_FILTER_ALL_LABEL) },
            ...PRICE_APPROVAL_FILTER_OPTIONS.map(option => ({
                value: option.value,
                label: translate(option.label),
            })),
        ];
    }

    function priceApprovalFilterConfig(options = {}) {
        const localize = options.localize !== false;
        const labelFor = (message) => (localize ? translate(message) : message);
        return {
            fieldtype: "Select",
            fieldname: PRICE_APPROVAL_FILTER_FIELDNAME,
            label: labelFor("Price approval status"),
            options: localize
                ? priceApprovalFilterOptions()
                : [
                    { value: "", label: PRICE_APPROVAL_FILTER_ALL_LABEL },
                    ...PRICE_APPROVAL_FILTER_OPTIONS.map(option => ({
                        value: option.value,
                        label: option.label,
                    })),
                ],
            condition: "=",
        };
    }

    function statusFilterField(listview) {
        return listview && listview.page && listview.page.fields_dict
            ? listview.page.fields_dict[STATUS_FILTER_FIELDNAME]
            : null;
    }

    function assigneeFilterField(listview) {
        return listview && listview.page && listview.page.fields_dict
            ? listview.page.fields_dict[ASSIGNEE_FILTER_FIELDNAME]
            : null;
    }

    function priceApprovalFilterField(listview) {
        return listview && listview.page && listview.page.fields_dict
            ? listview.page.fields_dict[PRICE_APPROVAL_FILTER_FIELDNAME]
            : null;
    }

    function controlWrapper(field) {
        if (!field) return null;
        if (field.$wrapper) {
            if (field.$wrapper.nodeType) return field.$wrapper;
            if (field.$wrapper[0]) return field.$wrapper[0];
        }
        const wrapper = field.wrapper;
        if (!wrapper) return null;
        return wrapper.nodeType ? wrapper : wrapper[0];
    }

    function insertAfter(reference, node) {
        if (!reference || !node) return false;
        const parent = reference.parentNode;
        if (!parent) return false;
        if (reference.nextSibling) parent.insertBefore(node, reference.nextSibling);
        else parent.appendChild(node);
        return true;
    }

    function ensureStatusFilterSlot(root) {
        if (!root || typeof root.querySelector !== "function") return null;
        const existingSlot = root.querySelector(`.${STATUS_FILTER_SLOT_CLASS}`);
        if (existingSlot) return existingSlot;
        if (typeof document === "undefined" || typeof document.createElement !== "function") {
            return null;
        }

        const slot = document.createElement("div");
        slot.className = `${STATUS_FILTER_SLOT_CLASS} standard-filter-section flex`;
        const filterSection = root.querySelector(".filter-section");
        const filterSelector = filterSection && filterSection.querySelector(".filter-selector");
        if (insertAfter(filterSelector, slot)) return slot;
        if (filterSection) {
            filterSection.appendChild(slot);
            return slot;
        }
        const pageForm = root.querySelector(".page-form");
        if (pageForm) {
            pageForm.appendChild(slot);
            return slot;
        }
        return null;
    }

    function applyStatusFilterHint(listview) {
        const field = statusFilterField(listview);
        if (field && field.df) {
            field.df.label = translate("Status");
            if (typeof field.set_label === "function") field.set_label(translate("Status"));
        }
        const wrapper = controlWrapper(field);
        if (!wrapper || typeof wrapper.querySelector !== "function") return;
        const select = wrapper.querySelector("select");
        if (!select) return;
        select.setAttribute("aria-label", translate("Status"));
        select.setAttribute("title", translate(STATUS_FILTER_ALL_LABEL));
    }

    function applyAssigneeFilterHint(listview) {
        const field = assigneeFilterField(listview);
        if (field && field.df) {
            field.df.label = translate("Current worker");
            if (typeof field.set_label === "function") field.set_label(translate("Current worker"));
        }
        const wrapper = controlWrapper(field);
        if (!wrapper || typeof wrapper.querySelector !== "function") return;
        const select = wrapper.querySelector("select");
        if (!select) return;
        select.setAttribute("aria-label", translate("Current worker"));
        select.setAttribute("title", translate(ASSIGNEE_FILTER_ALL_LABEL));
    }

    function applyPriceApprovalFilterHint(listview) {
        const field = priceApprovalFilterField(listview);
        if (field && field.df) {
            field.df.label = translate("Price approval status");
            if (typeof field.set_label === "function") {
                field.set_label(translate("Price approval status"));
            }
        }
        const wrapper = controlWrapper(field);
        if (!wrapper || typeof wrapper.querySelector !== "function") return;
        const select = wrapper.querySelector("select");
        if (!select) return;
        select.setAttribute("aria-label", translate("Price approval status"));
        select.setAttribute("title", translate(PRICE_APPROVAL_FILTER_ALL_LABEL));
    }

    function applyLoadedStatusFilterOptions(listview, rows) {
        loadedStatusOptions = uniqueStatusOptions(rows);
        const field = statusFilterField(listview);
        if (!field || !field.df) return true;
        const current = typeof field.get_value === "function" ? field.get_value() : "";
        field.df.options = statusFilterOptions();
        if (typeof field.set_options === "function") field.set_options(current);
        if (current && typeof field.set_input === "function") field.set_input(current);
        applyStatusFilterHint(listview);
        return true;
    }

    function hydrateStatusFilterOptions(listview) {
        if (!listview || !window.frappe || typeof frappe.call !== "function") return;
        const generation = ++statusOptionsGeneration;
        listview._dcoStatusOptionsGeneration = generation;
        frappe.call({
            method: METHODS.statusFilterOptions,
            freeze: false,
        }).then((response) => {
            if (listview._dcoStatusOptionsGeneration !== generation) return;
            applyLoadedStatusFilterOptions(listview, response && response.message);
        }).catch(() => {
            if (listview._dcoStatusOptionsGeneration === generation) {
                loadedStatusOptions = [...DEFAULT_STATUS_OPTIONS];
            }
        });
    }

    function applyLoadedAssigneeFilterOptions(listview, rows) {
        loadedAssigneeOptions = uniqueStatusOptions(rows);
        const field = assigneeFilterField(listview);
        if (!field || !field.df) return true;
        const current = typeof field.get_value === "function" ? field.get_value() : "";
        field.df.options = assigneeFilterOptions();
        if (typeof field.set_options === "function") field.set_options(current);
        if (current && typeof field.set_input === "function") field.set_input(current);
        applyAssigneeFilterHint(listview);
        return true;
    }

    function hydrateAssigneeFilterOptions(listview) {
        if (!listview || !window.frappe || typeof frappe.call !== "function") return;
        const generation = ++assigneeOptionsGeneration;
        listview._dcoAssigneeOptionsGeneration = generation;
        frappe.call({
            method: METHODS.assigneeFilterOptions,
            freeze: false,
        }).then((response) => {
            if (listview._dcoAssigneeOptionsGeneration !== generation) return;
            applyLoadedAssigneeFilterOptions(listview, response && response.message);
        }).catch(() => {
            if (listview._dcoAssigneeOptionsGeneration === generation) {
                loadedAssigneeOptions = [];
            }
        });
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

    function elementFieldname(node) {
        if (!node) return "";
        if (node.dataset && node.dataset.fieldname) return String(node.dataset.fieldname);
        if (typeof node.getAttribute === "function") {
            return String(node.getAttribute("data-fieldname") || "");
        }
        return "";
    }

    function hasClassName(node, name) {
        return Boolean(node && node.classList && node.classList.contains(name));
    }

    function tagToolbarSlot(node, slot) {
        if (node && typeof node.setAttribute === "function") {
            node.setAttribute("data-dco-list-toolbar-slot", slot);
        }
    }

    function clearToolbarSlots(root) {
        const pageForm = findElement(root, node => hasClassName(node, "page-form"));
        eachElement(pageForm || root, node => {
            if (
                typeof node.hasAttribute === "function"
                && node.hasAttribute("data-dco-list-toolbar-slot")
                && typeof node.removeAttribute === "function"
            ) {
                node.removeAttribute("data-dco-list-toolbar-slot");
            }
        });
    }

    function searchToolbarHost(listview) {
        const root = rootNode(listview);
        const pageForm = root && findElement(root, node => hasClassName(node, "page-form"));
        if (!pageForm) return null;
        return findElement(pageForm, node =>
            hasClassName(node, "frappe-control") && elementFieldname(node) === "name"
        ) || findElement(pageForm, node =>
            hasClassName(node, "frappe-control") && elementFieldname(node) === "customer"
        ) || findElement(pageForm, node =>
            hasClassName(node, "frappe-control")
            && typeof node.querySelector === "function"
            && node.querySelector("[data-dco-order-search='1']")
        );
    }

    function directChild(parent, predicate) {
        if (!parent || !parent.children) return null;
        return Array.from(parent.children).find(child => child && child.nodeType === 1 && predicate(child)) || null;
    }

    function reconcileMobileListToolbarLayout(listview) {
        const root = rootNode(listview);
        if (!root) return false;

        clearToolbarSlots(root);
        if (!isPhoneLayout(root)) return false;

        const pageForm = findElement(root, node => hasClassName(node, "page-form"));
        if (!pageForm) return false;

        const searchHost = searchToolbarHost(listview);
        const statusWrapper = controlWrapper(statusFilterField(listview));
        const assigneeWrapper = controlWrapper(assigneeFilterField(listview));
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

        tagToolbarSlot(searchHost, "search");
        tagToolbarSlot(refresh, "refresh");
        tagToolbarSlot(assigneeWrapper, "assignee");
        tagToolbarSlot(statusWrapper, "status");
        tagToolbarSlot(filterGroup, "filter");
        tagToolbarSlot(sortButton, "sort");
        eachElement(pageForm, node => {
            if (!hasClassName(node, "frappe-control")) return;
            if (node === searchHost || node === statusWrapper || node === assigneeWrapper) return;
            if (typeof node.getAttribute === "function" && node.getAttribute("data-dco-list-toolbar-slot")) return;
            tagToolbarSlot(node, "secondary");
        });
        return true;
    }

    function removeOrphanCustomFilterControls(root, liveByFieldname) {
        const pageForm = root && findElement(root, node => hasClassName(node, "page-form"));
        if (!pageForm) return;
        const orphans = [];
        eachElement(pageForm, node => {
            if (!hasClassName(node, "frappe-control")) return;
            const fieldname = elementFieldname(node);
            const live = liveByFieldname[fieldname];
            if (!live || node === live) return;
            orphans.push(node);
        });
        orphans.forEach(node => {
            if (node.parentNode && typeof node.parentNode.removeChild === "function") {
                node.parentNode.removeChild(node);
            }
        });
    }

    function reconcileStatusFilterLayout(listview) {
        const root = rootNode(listview);
        const statusWrapper = controlWrapper(statusFilterField(listview));
        const assigneeWrapper = controlWrapper(assigneeFilterField(listview));
        const priceWrapper = controlWrapper(priceApprovalFilterField(listview));
        if (!root || !statusWrapper || !assigneeWrapper) return false;

        const target = ensureStatusFilterSlot(root);
        if (!target) return false;
        if (statusWrapper.parentNode !== target) target.appendChild(statusWrapper);
        if (assigneeWrapper.parentNode !== target) target.appendChild(assigneeWrapper);
        if (priceWrapper && priceWrapper.parentNode !== target) target.appendChild(priceWrapper);
        removeOrphanCustomFilterControls(root, {
            [STATUS_FILTER_FIELDNAME]: statusWrapper,
            [ASSIGNEE_FILTER_FIELDNAME]: assigneeWrapper,
            [PRICE_APPROVAL_FILTER_FIELDNAME]: priceWrapper,
        });
        applyStatusFilterHint(listview);
        applyAssigneeFilterHint(listview);
        applyPriceApprovalFilterHint(listview);
        return true;
    }

    function applyCardLayoutClass(listview) {
        const root = rootNode(listview);
        if (!root) return false;
        const enabled = isPhoneLayout(root);
        root.classList.add("dco-order-list");
        root.classList.toggle("dco-order-card-layout", enabled);
        listview._dcoLastCardLayout = enabled;
        return enabled;
    }

    function orderDocuments(listview) {
        return new Map((listview.data || []).map(doc => [String(doc.name || ""), doc]));
    }

    function rowDocumentName(container, fallback) {
        const named = [container, container.querySelector("[data-name]")]
            .find(element => element && element.dataset && element.dataset.name);
        if (named) return String(named.dataset.name);

        const link = container.querySelector("a[href*='/door-cutting-order/']");
        if (link) {
            const segment = String(link.getAttribute("href") || "").split("/").filter(Boolean).pop();
            if (segment) return decodeURIComponent(segment);
        }
        return String((fallback && fallback.name) || "");
    }

    function dateLabel(value) {
        if (!value) return "—";
        if (frappe.datetime && typeof frappe.datetime.str_to_user === "function") {
            return frappe.datetime.str_to_user(value);
        }
        return String(value);
    }

    function quickActionContext(doc) {
        const authorized = doc.__almdinaProductionActionContext || {};
        return {
            order: doc.name,
            stage: authorized.stage || doc.current_production_stage,
            stageType: doc.current_department || "",
            canStart: authorized.canStart === true,
            canHandoff: authorized.canHandoff === true,
            canDeliver: authorized.canDeliver === true,
            assignmentState: authorized.assignmentState || "",
            queueState: authorized.queueState || "",
            overview: authorized.overview === true,
        };
    }

    function actionPresentation(action) {
        if (!action) return null;
        return MOBILE_ACTION_PRESENTATION[action.kind] || null;
    }

    function mobileActionLabel(action) {
        const presentation = actionPresentation(action);
        return presentation ? translate(presentation.label) : (action && action.label || "");
    }

    function mobileActionClass(action) {
        const presentation = actionPresentation(action);
        return presentation ? presentation.className : "";
    }

    function mobileActionIcon(action) {
        const presentation = actionPresentation(action);
        return presentation ? presentation.icon : "check";
    }

    function mobileActionConfirmation(action, doc) {
        const orderName = displayValue(doc && doc.name);
        if (action && action.kind === "deliver") {
            return `${translate("Confirm delivery of the order to the customer?")} ${orderName}`;
        }
        if (action && action.kind === "handoff") {
            return `${translate("Confirm finishing work on the order?")} ${orderName}`;
        }
        return `${translate("Do you want to start work on the order?")} ${orderName}`;
    }

    function fallbackStatusLabel(doc) {
        return translate(STATUS_LABELS[doc.status] || doc.status || "Unspecified");
    }

    function productionStageLabel(doc) {
        const status = String(doc && doc.status || "").trim();
        if (status === "Delivered" || status === "Ready for Delivery") {
            return "";
        }
        return String(doc && doc.current_department || "").trim();
    }

    function overviewStageLabel(doc) {
        const status = String(doc && doc.status || "").trim();
        if (status === "Delivered" || status === "Ready for Delivery") {
            return translate(STATUS_LABELS[status] || status);
        }
        const department = productionStageLabel(doc);
        if (department) return department;
        return fallbackStatusLabel(doc);
    }

    function cardStateDefinition(key) {
        const definition = MOBILE_CARD_STATES[key];
        if (!definition) return null;
        return Object.freeze({
            key,
            label: translate(definition.label),
            cardClass: definition.cardClass,
            icon: definition.icon,
            history: definition.history === true,
        });
    }

    function cardState(doc, context, action) {
        const status = String(doc.status || "").trim();
        if (status === "Cancelled") return cardStateDefinition("cancelled");
        if (status === "Delivered") return cardStateDefinition("delivered");
        if (status === "Ready for Delivery") return cardStateDefinition("ready_for_delivery");

        const completed = context.overview
            ? status === "Completed"
            : context.queueState === "completed"
                || context.assignmentState === "completed"
                || status === "Completed";
        if (completed) return cardStateDefinition("completed");

        const inProgress = context.queueState === "in_progress"
            || String(doc.department_status || "").trim() === "قيد العمل"
            || (action && action.kind === "handoff");
        if (inProgress) return cardStateDefinition("in_progress");

        const hasProductionContext = Boolean(
            context.queueState === "ready"
            || String(doc.current_production_stage || "").trim()
            || String(doc.current_department || "").trim()
            || String(doc.current_assignee || "").trim()
            || context.assignmentState === "assigned"
            || (action && action.kind === "start")
        );
        if (hasProductionContext) return cardStateDefinition("ready");

        return Object.freeze({
            key: "neutral",
            label: fallbackStatusLabel(doc),
            cardClass: "is-neutral",
            icon: "activity",
            history: false,
        });
    }

    function cardViewModel(doc) {
        const context = quickActionContext(doc);
        const quickActions = window.AlmdinaShopFloorQuickActions;
        const candidateAction = quickActions && quickActions.actionFor(context);
        const state = cardState(doc, context, candidateAction);
        const action = state.history ? null : candidateAction;
        const overview = context.overview === true;
        const productionStage = productionStageLabel(doc);
        return Object.freeze({
            orderId: displayValue(doc.name),
            customer: displayValue(doc.customer),
            boardColor: displayValue(doc.board_description),
            edgeColor: displayValue(doc.edge_color),
            edgeType: displayValue(doc.default_edge_type),
            date: dateLabel(doc.order_date),
            context,
            action,
            state,
            history: state.history,
            overview,
            productionStageLabel: productionStage,
            stageLabel: overview ? overviewStageLabel(doc) : productionStage,
        });
    }

    function iconSvg(name, className = "") {
        const paths = {
            user: '<path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/>',
            board: '<path d="M5 5.5h14v13H5z"/><path d="M8 8.5h8M8 12h8M8 15.5h5"/>',
            droplet: '<path d="M12 3s-5 5.2-5 10a5 5 0 0 0 10 0c0-4.8-5-10-5-10Z"/>',
            layers: '<path d="m12 3 8 4-8 4-8-4 8-4Z"/><path d="m4 12 8 4 8-4M4 17l8 4 8-4"/>',
            calendar: '<path d="M5 5h14v15H5z"/><path d="M8 3v4M16 3v4M5 9h14"/>',
            play: '<path d="m10 8 6 4-6 4V8Z"/>',
            activity: '<path d="M3 12h4l2.2-5 4.1 10 2.2-5H21"/>',
            check: '<path d="m7.5 12.5 3 3 6-7"/>',
            "circle-check": '<circle cx="12" cy="12" r="9"/><path d="m8 12 2.5 2.5L16 9"/>',
            package: '<path d="m12 3 8 4-8 4-8-4 8-4Z"/><path d="M4 7v10l8 4 8-4V7M12 11v10"/>',
            "package-check": '<path d="m12 3 8 4-8 4-8-4 8-4Z"/><path d="M4 7v10l8 4 8-4V7M12 11v4"/><path d="m9 16 2 2 4-4"/>',
            truck: '<path d="M3 6h11v10H3z"/><path d="M14 10h4l3 3v3h-7z"/><circle cx="7" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>',
            x: '<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6M15 9l-6 6"/>',
            chevron: '<path d="m10 7 5 5-5 5"/>',
        };
        const body = paths[name] || "";
        return `<svg class="dco-card-icon ${escapeHtml(className)}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
    }

    function renderStatusPill(state) {
        return `
            <span class="dco-card-state-pill" role="status">
                <span class="dco-card-state-dot" aria-hidden="true"></span>
                <span class="dco-card-state-icon" aria-hidden="true">${iconSvg(state.icon)}</span>
                <span>${escapeHtml(state.label)}</span>
            </span>
        `;
    }

    function renderStageChip(model) {
        const label = String(model && model.productionStageLabel || "").trim();
        if (!label) return "";
        return `<span class="dco-card-stage">${escapeHtml(label)}</span>`;
    }

    function renderCustomer(model) {
        return `
            <div class="dco-card-customer-block">
                <span class="dco-card-customer-avatar" aria-hidden="true">${iconSvg("user")}</span>
                <div class="dco-card-customer-copy">
                    <span class="dco-card-eyebrow">${escapeHtml(translate("Customer name"))}</span>
                    <strong class="dco-card-customer-name">${escapeHtml(model.customer)}</strong>
                </div>
            </div>
        `;
    }

    function renderOrderLink(model) {
        return `
            <div class="dco-card-order-row">
                <span class="dco-card-order-label">${escapeHtml(translate("Order ID"))}</span>
                <button
                    type="button"
                    class="dco-card-order-link"
                    aria-label="${escapeHtml(translate("Open the order"))} ${escapeHtml(model.orderId)}"
                    title="${escapeHtml(translate("Open the order"))}"
                >
                    <span>${escapeHtml(model.orderId)}</span>
                    ${iconSvg("chevron", "dco-card-order-chevron")}
                </button>
            </div>
        `;
    }

    function renderInfoTile(label, value, iconName, className) {
        return `
            <div class="dco-card-info-tile ${escapeHtml(className || "")}">
                <span class="dco-card-info-icon" aria-hidden="true">${iconSvg(iconName)}</span>
                <div class="dco-card-info-copy">
                    <span>${escapeHtml(translate(label))}</span>
                    <strong>${escapeHtml(value)}</strong>
                </div>
            </div>
        `;
    }

    function renderDate(model) {
        return `
            <div class="dco-card-date-row">
                ${iconSvg("calendar", "dco-card-date-icon")}
                <strong>${escapeHtml(model.date)}</strong>
            </div>
        `;
    }

    function renderAction(model) {
        if (model.action) {
            return `
                <footer class="dco-card-actions">
                    <button
                        type="button"
                        class="btn dco-card-production-action ${mobileActionClass(model.action)}"
                        data-action-kind="${escapeHtml(model.action.kind)}"
                    >
                        <span>${escapeHtml(mobileActionLabel(model.action))}</span>
                        <span class="dco-card-action-icon" aria-hidden="true">${iconSvg(mobileActionIcon(model.action))}</span>
                    </button>
                </footer>
            `;
        }
        if (model.overview) {
            return `
                <div class="dco-card-complete-state" role="status">
                    <span>${escapeHtml(model.stageLabel)}</span>
                    <span class="dco-card-complete-icon" aria-hidden="true">${iconSvg(model.state.icon)}</span>
                </div>
            `;
        }
        if (model.history) {
            return `
                <div class="dco-card-complete-state" role="status">
                    <span>${escapeHtml(model.state.label)}</span>
                    <span class="dco-card-complete-icon" aria-hidden="true">${iconSvg(model.state.icon)}</span>
                </div>
            `;
        }
        return "";
    }

    function buildCard(doc, hasSelection, preparedModel = null) {
        const model = preparedModel || cardViewModel(doc);
        return `
            <article
                class="dco-mobile-order-card ${model.state.cardClass}"
                data-order-name="${escapeHtml(doc.name)}"
                data-card-state="${escapeHtml(model.state.key)}"
                data-selectable="${hasSelection ? "1" : "0"}"
                dir="${escapeHtml(uiDirection())}"
            >
                <header class="dco-card-header">
                    ${renderCustomer(model)}
                    <div class="dco-card-header-meta">
                        ${renderStageChip(model)}
                        ${renderStatusPill(model.state)}
                    </div>
                </header>
                ${renderOrderLink(model)}
                <section class="dco-card-info-grid" aria-label="${escapeHtml(translate("Order details"))}">
                    ${renderInfoTile("Board color", model.boardColor, "board", "is-board")}
                    ${renderInfoTile("Edge color", model.edgeColor, "droplet", "is-edge-color")}
                    ${renderInfoTile("Edge type", model.edgeType, "layers", "is-edge-type")}
                </section>
                ${renderDate(model)}
                ${renderAction(model)}
            </article>
        `;
    }

    function cardRenderSignature(doc, hasSelection, model) {
        const action = model.action || {};
        return JSON.stringify([
            model.orderId,
            model.customer,
            model.boardColor,
            model.edgeColor,
            model.edgeType,
            model.date,
            model.state.key,
            model.state.label,
            model.state.icon,
            action.kind || "",
            mobileActionLabel(model.action),
            model.context.stage || "",
            model.context.assignmentState || "",
            model.context.queueState || "",
            model.overview ? 1 : 0,
            model.stageLabel || "",
            model.productionStageLabel || "",
            hasSelection ? 1 : 0,
            String(doc.department_status || ""),
        ]);
    }

    function bindCard(listview, container, card, doc) {
        const open = event => {
            event.preventDefault();
            event.stopPropagation();
            frappe.set_route("Form", METHODS.doctype, doc.name);
        };
        const orderLink = card.querySelector(".dco-card-order-link");
        if (orderLink) orderLink.addEventListener("click", open);

        const actionButton = card.querySelector(".dco-card-production-action");
        const quickActions = window.AlmdinaShopFloorQuickActions;
        if (actionButton && quickActions) {
            actionButton.addEventListener("click", event => {
                event.preventDefault();
                event.stopPropagation();
                const context = quickActionContext(doc);
                const action = quickActions.actionFor(context);
                if (!action) return;
                frappe.confirm(
                    mobileActionConfirmation(action, doc),
                    () => quickActions.perform(context, {
                        button: actionButton,
                        onSuccess: () => listview.refresh(),
                        skipFinalConfirmation: action.kind === "handoff",
                    })
                );
            });
        }
        container.classList.add("dco-order-card-container");
    }

    function removeMobileCard(container) {
        container.classList.remove("dco-order-card-container");
        const card = [...container.children]
            .find(child => child.classList.contains("dco-mobile-order-card"));
        if (card) card.remove();
    }

    function renderMobileCards(listview) {
        const root = rootNode(listview);
        if (!root) return;

        const docs = orderDocuments(listview);
        const containers = [...root.querySelectorAll(".list-row-container")];
        if (!applyCardLayoutClass(listview)) {
            containers.forEach(removeMobileCard);
            return;
        }
        ensureMobileCardStylesheet();

        containers.forEach(container => {
            const name = rowDocumentName(container);
            const doc = name && docs.get(name);
            if (!doc) {
                removeMobileCard(container);
                return;
            }

            const originalCheckbox = container.querySelector("input.list-row-checkbox, input[type='checkbox']");
            const hasSelection = Boolean(originalCheckbox);
            const model = cardViewModel(doc);
            const signature = cardRenderSignature(doc, hasSelection, model);
            const previous = [...container.children]
                .find(child => child.classList.contains("dco-mobile-order-card"));
            if (previous && previous.dataset.dcoRenderSignature === signature) {
                container.classList.add("dco-order-card-container");
                return;
            }
            if (previous) previous.remove();

            const holder = document.createElement("div");
            holder.innerHTML = buildCard(doc, hasSelection, model).trim();
            const card = holder.firstElementChild;
            if (!card) return;
            card.dataset.dcoRenderSignature = signature;
            container.appendChild(card);
            bindCard(listview, container, card, doc);
        });
    }

    function installResponsiveObserver(listview) {
        const root = rootNode(listview);
        if (!root || listview._dcoResponsiveObserverInstalled) return;

        listview._dcoLastCardLayout = isPhoneLayout(root);
        const refreshLayout = () => {
            const next = isPhoneLayout(root);
            if (next === listview._dcoLastCardLayout) return;
            listview._dcoLastCardLayout = next;
            renderMobileCards(listview);
            reconcileStatusFilterLayout(listview);
            reconcileMobileListToolbarLayout(listview);
        };
        if (typeof ResizeObserver === "function") {
            listview._dcoResponsiveObserver = new ResizeObserver(refreshLayout);
            listview._dcoResponsiveObserver.observe(root);
        }
        window.addEventListener("resize", refreshLayout, { passive: true });
        if (window.matchMedia) {
            try {
                const media = window.matchMedia("(max-width: 600px)");
                const onMedia = () => refreshLayout();
                if (typeof media.addEventListener === "function") {
                    media.addEventListener("change", onMedia);
                } else if (typeof media.addListener === "function") {
                    media.addListener(onMedia);
                }
                listview._dcoCardMediaQuery = media;
                listview._dcoCardMediaHandler = onMedia;
            } catch (error) {
                /* matchMedia unavailable */
            }
        }
        listview._dcoResponsiveObserverInstalled = true;
    }

    function clearOperationalRoleRows(listview) {
        const root = rootNode(listview);
        if (!root) return;
        root.querySelectorAll(
            ".dco-list-row-other-role,.dco-list-row-completed,.dco-list-row-history-hidden,.dco-list-row-ready-for-delivery,.dco-list-row-delivered,.dco-list-row-cancelled"
        ).forEach(node => {
            node.classList.remove("dco-list-row-other-role");
            node.classList.remove("dco-list-row-completed");
            node.classList.remove("dco-list-row-history-hidden");
            DESKTOP_DELIVERY_ROW_CLASSES.forEach(className => node.classList.remove(className));
        });
    }

    function desktopDeliveryRowState(doc) {
        const status = String(doc && doc.status || "").trim();
        if (status === "Cancelled") return "cancelled";
        if (status === "Delivered") return "delivered";
        if (
            doc && doc.__almdinaProductionActionContext
            && doc.__almdinaProductionActionContext.readyForDelivery === true
        ) return "ready_for_delivery";
        if (status === "Ready for Delivery") return "ready_for_delivery";
        const department = String(doc && doc.current_department || "").trim();
        if (department === "تم التسليم") return "delivered";
        if (department === "جاهز للتسليم") return "ready_for_delivery";
        return "";
    }

    function applyDesktopDeliveryRowColors(listview) {
        const root = rootNode(listview);
        if (!root) return;

        const result = root.querySelector(".result") || root;
        const mobileLayout = root.classList.contains("dco-order-card-layout");
        const docs = orderDocuments(listview);
        [...result.querySelectorAll(".list-row-container")].forEach(container => {
            const name = rowDocumentName(container);
            const hidden = container.classList.contains("dco-list-row-history-hidden");
            const state = name && !mobileLayout && !hidden
                ? desktopDeliveryRowState(docs.get(name) || {})
                : "";
            container.classList.toggle(
                DESKTOP_DELIVERY_ROW_CLASS.ready_for_delivery,
                state === "ready_for_delivery"
            );
            container.classList.toggle(
                DESKTOP_DELIVERY_ROW_CLASS.delivered,
                state === "delivered"
            );
            container.classList.toggle(
                DESKTOP_DELIVERY_ROW_CLASS.cancelled,
                state === "cancelled"
            );
            if (state) {
                container.classList.remove("dco-list-row-completed");
            }
            const card = container.querySelector(".dco-mobile-order-card");
            if (card) {
                DESKTOP_DELIVERY_ROW_CLASSES.forEach(className => card.classList.remove(className));
            }
        });
    }

    function queueTimeValue(item, fieldname) {
        if (fieldname === "modified") {
            return String(item.doc && item.doc.modified || item.flag && item.flag.completion_time || "");
        }
        return String(item.flag && item.flag[fieldname] || "");
    }

    function compareQueueTimes(left, right, rule) {
        const leftValue = queueTimeValue(left, rule.field);
        const rightValue = queueTimeValue(right, rule.field);
        if (!leftValue && !rightValue) return left.name.localeCompare(right.name);
        if (!leftValue) return 1;
        if (!rightValue) return -1;
        const compared = leftValue.localeCompare(rightValue);
        return compared ? compared * rule.direction : left.name.localeCompare(right.name);
    }

    function personalQueueState(doc, flag = {}) {
        const status = String(doc && doc.status || "").trim();
        if (status === "Delivered") return "delivered";
        if (flag.ready_for_delivery === true || status === "Ready for Delivery") {
            return "ready_for_delivery";
        }
        if (flag.assignment_state === "completed" || status === "Completed") return "completed";
        if (String(doc && doc.department_status || "").trim() === "قيد العمل") {
            return "in_progress";
        }
        return "ready";
    }

    function desktopQueueState(doc, flag = {}) {
        if (flag.assignment_state === "completed") return "completed";
        if (String(doc && doc.department_status || "").trim() === "قيد العمل") {
            return "in_progress";
        }
        return "ready";
    }

    function sortQueueItemsByRules(items, stateResolver, rules, fallbackState) {
        return [...items].sort((left, right) => {
            const leftState = stateResolver(left.doc, left.flag);
            const rightState = stateResolver(right.doc, right.flag);
            const leftRule = rules[leftState] || rules[fallbackState];
            const rightRule = rules[rightState] || rules[fallbackState];
            if (leftRule.rank !== rightRule.rank) return leftRule.rank - rightRule.rank;
            return compareQueueTimes(left, right, leftRule);
        });
    }

    function sortPersonalQueueItems(items) {
        return sortQueueItemsByRules(
            items,
            personalQueueState,
            PERSONAL_QUEUE_SORT_RULES,
            "ready"
        );
    }

    function sortDesktopQueueItems(items) {
        return sortQueueItemsByRules(
            items,
            desktopQueueState,
            DESKTOP_QUEUE_SORT_RULES,
            "ready"
        );
    }

    function usesOverviewDeliveredLastSort() {
        const user = String(frappe.session && frappe.session.user || "").trim();
        if (user === "Administrator") return true;
        const permissions = window.AlmdinaPermissions;
        return Boolean(
            permissions
            && typeof permissions.can === "function"
            && permissions.can("view_all_orders")
        );
    }

    function overviewSortStorage() {
        try {
            return window.localStorage || null;
        } catch (error) {
            return null;
        }
    }

    function overviewDefaultSortSql(sortOrder = "desc") {
        const order = normalizedSortOrder(sortOrder);
        return "`tab" + METHODS.doctype + "`.`modified` " + order;
    }

    function listSortBy(listview) {
        if (listview && listview.sort_selector && listview.sort_selector.sort_by) {
            return String(listview.sort_selector.sort_by).trim();
        }
        return String(listview && listview.sort_by || "").trim();
    }

    function shouldSelectOverviewDefaultSort(sortBy, storage) {
        const field = String(sortBy || "").trim();
        if (!field || field === OVERVIEW_DEFAULT_SORT_FIELD) return true;
        if (field !== "modified") return false;
        const store = storage === undefined ? overviewSortStorage() : storage;
        try {
            return !(store && typeof store.getItem === "function"
                && store.getItem(OVERVIEW_DEFAULT_SORT_MIGRATION_KEY));
        } catch (error) {
            return true;
        }
    }

    function markOverviewDefaultSortMigrated(storage) {
        const store = storage === undefined ? overviewSortStorage() : storage;
        try {
            if (store && typeof store.setItem === "function") {
                store.setItem(OVERVIEW_DEFAULT_SORT_MIGRATION_KEY, "1");
            }
        } catch (error) {
            // Private mode and quota errors must not block list rendering.
        }
    }

    function isOverviewDefaultSortActive(listview) {
        return usesOverviewDeliveredLastSort()
            && listSortBy(listview) === OVERVIEW_DEFAULT_SORT_FIELD;
    }

    function ensureOverviewDefaultSortOption(selector) {
        if (!selector) return;
        selector.args = selector.args || {};
        const options = Array.isArray(selector.args.options) ? [...selector.args.options] : [];
        if (!options.some(option => option && option.fieldname === OVERVIEW_DEFAULT_SORT_FIELD)) {
            options.unshift({
                fieldname: OVERVIEW_DEFAULT_SORT_FIELD,
                label: translate(OVERVIEW_DEFAULT_SORT_LABEL),
            });
        }
        selector.args.options = options;
        selector.labels = selector.labels || {};
        selector.labels[OVERVIEW_DEFAULT_SORT_FIELD] = translate(OVERVIEW_DEFAULT_SORT_LABEL);
    }

    function normalizedSortOrder(sortOrder) {
        return String(sortOrder || "desc").toLowerCase() === "asc" ? "asc" : "desc";
    }

    function selectOverviewDefaultSort(listview, selector) {
        selector.args = selector.args || {};
        selector.args.sort_by = OVERVIEW_DEFAULT_SORT_FIELD;
        selector.args.sort_order = "desc";
        selector.args.sort_by_label = translate(OVERVIEW_DEFAULT_SORT_LABEL);
        if (typeof selector.set_value === "function") {
            selector.set_value(OVERVIEW_DEFAULT_SORT_FIELD, "desc");
        } else {
            selector.sort_by = OVERVIEW_DEFAULT_SORT_FIELD;
            selector.sort_order = "desc";
        }
    }

    function patchOverviewSortSelectorSql(selector) {
        if (!selector || selector._dcoOverviewSqlPatched) return;
        if (typeof selector.get_sql_string !== "function") return;
        const original = selector.get_sql_string.bind(selector);
        selector.get_sql_string = function dcoOverviewGetSqlString() {
            if (this.sort_by === OVERVIEW_DEFAULT_SORT_FIELD) {
                return overviewDefaultSortSql(this.sort_order);
            }
            return original();
        };
        selector._dcoOverviewSqlPatched = true;
    }

    function installOverviewDefaultSort(listview) {
        if (!listview || !usesOverviewDeliveredLastSort()) return;
        const selector = listview.sort_selector;
        if (!selector) return;

        ensureOverviewDefaultSortOption(selector);
        patchOverviewSortSelectorSql(selector);

        if (selector._dcoOverviewSortOptionInstalled) return;

        const current = listSortBy(listview);
        if (shouldSelectOverviewDefaultSort(current)) {
            selectOverviewDefaultSort(listview, selector);
        }
        markOverviewDefaultSortMigrated();
        if (typeof selector.make === "function") selector.make();
        ensureOverviewDefaultSortOption(selector);
        patchOverviewSortSelectorSql(selector);
        selector._dcoOverviewSortOptionInstalled = true;
    }

    function overviewListState(doc) {
        return desktopDeliveryRowState(doc) === "delivered" ? "delivered" : "active";
    }

    function sortOverviewListItems(items, sortOrder = "desc") {
        const direction = normalizedSortOrder(sortOrder) === "asc" ? 1 : -1;
        const rules = {
            active: Object.assign({}, OVERVIEW_LIST_SORT_RULES.active, { direction }),
            delivered: Object.assign({}, OVERVIEW_LIST_SORT_RULES.delivered, { direction }),
        };
        return sortQueueItemsByRules(
            items,
            overviewListState,
            rules,
            "active"
        );
    }

    function applyOrderedListRows(listview, result, ordered) {
        const current = [...result.querySelectorAll(".list-row-container")]
            .filter(container => Boolean(rowDocumentName(container)));
        const needsReorder = ordered.some((container, index) => current[index] !== container);
        if (!needsReorder) return;
        listview._dcoApplyingRolePresentation = true;
        ordered.forEach(container => result.appendChild(container));
        const schedule = window.requestAnimationFrame || (callback => window.setTimeout(callback, 16));
        schedule(() => {
            listview._dcoApplyingRolePresentation = false;
        });
    }

    function reorderOverviewListRows(listview, result) {
        const docs = orderDocuments(listview);
        const queueItems = [];
        [...result.querySelectorAll(".list-row-container")].forEach(container => {
            const name = rowDocumentName(container);
            if (!name) return;
            queueItems.push({ container, flag: {}, name, doc: docs.get(name) || {} });
        });
        applyOrderedListRows(
            listview,
            result,
            sortOverviewListItems(
                queueItems,
                listview && listview.sort_selector && listview.sort_selector.sort_order
            ).map(item => item.container)
        );
    }

    function isHistoryQueueState(state) {
        return state === "completed" || state === "delivered";
    }

    function isPersonalQueueFinishedState(state) {
        return isHistoryQueueState(state) || state === "ready_for_delivery";
    }

    function canViewPersonalHistory(payload) {
        if (payload && typeof payload.can_view_history === "boolean") {
            return payload.can_view_history;
        }
        const permissions = window.AlmdinaPermissions;
        return Boolean(
            permissions
            && typeof permissions.can === "function"
            && permissions.can("view_shop_floor_history")
        );
    }

    function shouldHidePersonalHistoryRow(queueState, canViewHistory) {
        return !canViewHistory && isPersonalQueueFinishedState(queueState);
    }

    function applyOperationalRolePresentation(listview, payload) {
        const root = rootNode(listview);
        const result = root && root.querySelector(".result");
        if (!root || !result) return;

        const personalView = Boolean(payload && payload.personal_view);
        const canViewHistory = canViewPersonalHistory(payload);
        const flags = payload && payload.orders && typeof payload.orders === "object"
            ? payload.orders
            : {};
        const docs = orderDocuments(listview);
        docs.forEach((doc, name) => {
            const flag = flags[name] || {};
            doc.__almdinaProductionActionContext = {
                stage: flag.active_stage_name || doc.current_production_stage || "",
                canStart: flag.can_start_stage === true,
                canHandoff: flag.can_handoff_stage === true,
                canDeliver: flag.can_mark_delivered === true,
                readyForDelivery: flag.ready_for_delivery === true,
                assignmentState: flag.assignment_state || "",
                queueState: personalQueueState(doc, flag),
                overview: !personalView,
            };
        });
        renderMobileCards(listview);
        if (!personalView) {
            clearOperationalRoleRows(listview);
            applyDesktopDeliveryRowColors(listview);
            if (isOverviewDefaultSortActive(listview)) {
                reorderOverviewListRows(listview, result);
            }
            return;
        }

        const mobileLayout = root.classList.contains("dco-order-card-layout");
        const queueItems = [];
        [...result.querySelectorAll(".list-row-container")].forEach(container => {
            const name = rowDocumentName(container);
            if (!name) return;
            const flag = flags[name] || {};
            const doc = docs.get(name) || {};
            const queueState = personalQueueState(doc, flag);
            const hideHistory = shouldHidePersonalHistoryRow(queueState, canViewHistory);
            container.classList.toggle("dco-list-row-history-hidden", hideHistory);
            if (hideHistory) {
                container.classList.remove("dco-list-row-other-role");
                container.classList.remove("dco-list-row-completed");
                DESKTOP_DELIVERY_ROW_CLASSES.forEach(className => container.classList.remove(className));
                const hiddenCard = container.querySelector(".dco-mobile-order-card");
                if (hiddenCard) {
                    hiddenCard.classList.remove("dco-list-row-other-role");
                    hiddenCard.classList.remove("dco-list-row-completed");
                    DESKTOP_DELIVERY_ROW_CLASSES.forEach(className => hiddenCard.classList.remove(className));
                }
                return;
            }
            const isHistory = mobileLayout
                ? isHistoryQueueState(queueState)
                : desktopQueueState(doc, flag) === "completed";
            container.classList.remove("dco-list-row-other-role");
            container.classList.toggle("dco-list-row-completed", isHistory);
            const card = container.querySelector(".dco-mobile-order-card");
            if (card) {
                card.classList.remove("dco-list-row-other-role");
                card.classList.remove("dco-list-row-completed");
            }
            queueItems.push({ container, flag, name, doc });
        });
        applyDesktopDeliveryRowColors(listview);

        const orderedItems = mobileLayout
            ? sortPersonalQueueItems(queueItems)
            : sortDesktopQueueItems(queueItems);
        applyOrderedListRows(
            listview,
            result,
            orderedItems.map(item => item.container)
        );
    }

    function roleFlagNames(listview) {
        return (listview.data || [])
            .map(doc => String(doc && doc.name || "").trim())
            .filter(Boolean);
    }

    function invalidateRoleFlags(listview) {
        listview._dcoRoleFlagGeneration = Number(listview._dcoRoleFlagGeneration || 0) + 1;
        listview._dcoRoleFlagsPayload = null;
        listview._dcoRoleFlagsPayloadGeneration = null;
        (listview.data || []).forEach(doc => {
            if (doc) doc.__almdinaProductionActionContext = null;
        });
    }

    function requestOperationalRoleFlags(listview) {
        if (!listview || !window.frappe || typeof frappe.call !== "function") return Promise.resolve(null);
        const names = roleFlagNames(listview);
        if (!names.length) {
            clearOperationalRoleRows(listview);
            return Promise.resolve(null);
        }

        const generation = Number(listview._dcoRoleFlagGeneration || 0);
        const key = `${generation}:${names.join("\u001f")}`;
        if (listview._dcoRoleFlagsPendingKey === key && listview._dcoRoleFlagsPendingPromise) {
            return listview._dcoRoleFlagsPendingPromise;
        }

        const request = Promise.resolve(frappe.call({
            method: METHODS.roleFlags,
            args: { order_names: names },
            freeze: false,
        })).then(response => {
            if (Number(listview._dcoRoleFlagGeneration || 0) !== generation) return null;
            const payload = response && response.message;
            listview._dcoRoleFlagsPayload = payload || { personal_view: false, can_view_history: false, orders: {} };
            listview._dcoRoleFlagsPayloadGeneration = generation;
            applyOperationalRolePresentation(listview, listview._dcoRoleFlagsPayload);
            return listview._dcoRoleFlagsPayload;
        }).catch(error => {
            if (Number(listview._dcoRoleFlagGeneration || 0) === generation) {
                console.debug("Could not classify Door Cutting Order list rows by operational role", error);
                applyDesktopDeliveryRowColors(listview);
            }
            return null;
        }).finally(() => {
            if (listview._dcoRoleFlagsPendingKey === key) {
                listview._dcoRoleFlagsPendingKey = null;
                listview._dcoRoleFlagsPendingPromise = null;
            }
        });
        listview._dcoRoleFlagsPendingKey = key;
        listview._dcoRoleFlagsPendingPromise = request;
        return request;
    }

    function applyOperationalRoleRows(listview) {
        return requestOperationalRoleFlags(listview);
    }

    function runScheduledPresentation(listview) {
        listview._dcoPresentationFrame = null;
        const refreshRoleFlags = listview._dcoPresentationNeedsRoleRefresh === true;
        listview._dcoPresentationNeedsRoleRefresh = false;

        applySearchHint(listview);
        applyStatusFilterHint(listview);
        resolveAssigneeNames(listview);
        if (refreshRoleFlags) {
            invalidateRoleFlags(listview);
            renderMobileCards(listview);
            applyDesktopDeliveryRowColors(listview);
            applyOperationalRoleRows(listview);
            return;
        }

        const generation = Number(listview._dcoRoleFlagGeneration || 0);
        if (
            listview._dcoRoleFlagsPayload
            && listview._dcoRoleFlagsPayloadGeneration === generation
        ) {
            applyOperationalRolePresentation(listview, listview._dcoRoleFlagsPayload);
            return;
        }
        renderMobileCards(listview);
        applyDesktopDeliveryRowColors(listview);
    }

    function schedulePresentation(listview, { refreshRoleFlags = false } = {}) {
        if (!listview) return;
        if (refreshRoleFlags) listview._dcoPresentationNeedsRoleRefresh = true;
        if (listview._dcoPresentationFrame != null) return;
        const schedule = window.requestAnimationFrame || (callback => window.setTimeout(callback, 16));
        listview._dcoPresentationFrame = schedule(() => runScheduledPresentation(listview));
    }

    function installRowsObserver(listview) {
        if (listview._dcoRowsObserverInstalled || typeof MutationObserver !== "function") return;
        const root = rootNode(listview);
        const result = root && root.querySelector(".result");
        if (!result) return;

        const observer = new MutationObserver(mutations => {
            if (listview._dcoApplyingRolePresentation) return;
            const frappeRowsAdded = mutations.some(mutation =>
                [...mutation.addedNodes].some(node =>
                    node.nodeType === 1
                    && (node.matches(".list-row-container") || node.querySelector(".list-row-container"))
                )
            );
            if (frappeRowsAdded) schedulePresentation(listview);
        });
        observer.observe(result, { childList: true, subtree: true });
        listview._dcoRowsObserver = observer;
        listview._dcoRowsObserverInstalled = true;
    }

    function localFilterMatch(row, filter) {
        if (!Array.isArray(filter) || filter.length < 4) return true;
        const field = String(filter[1] || "").trim();
        const operator = String(filter[2] || "=").toLowerCase();
        const expected = String(filter[3] ?? "").trim().toLowerCase();
        const actual = String((row && row[field]) ?? "").trim().toLowerCase();
        if (operator === "like") return actual.includes(expected.replace(/^%|%$/g, ""));
        if (operator === "in") return expected.split(",").map(value => value.trim()).includes(actual);
        if (operator === "not set") return !actual;
        if (operator === "!=") return actual !== expected;
        return actual === expected;
    }

    function localSearchTerm(listview) {
        const field = searchField(listview);
        return normalizedTerm(field && typeof field.get_value === "function" ? field.get_value() : "");
    }

    function localSearchMatch(row, term) {
        const needle = normalizedTerm(term).toLowerCase();
        if (!needle) return true;
        return [row && row.name, row && row.customer].some(value =>
            String(value || "").trim().toLowerCase().includes(needle)
        );
    }

    function localListRows(listview, records) {
        const rows = (records || []).map(record => {
            const document = record && record.payload && (record.payload.document || record.payload);
            return document && record.metadata && record.metadata.name
                ? { ...document, doctype: METHODS.doctype, name: record.metadata.name }
                : null;
        }).filter(Boolean);
        const search = localSearchTerm(listview);
        const filters = typeof listview?.get_filters_for_args === "function" ? listview.get_filters_for_args() : [];
        const activeFilters = search
            ? (filters || []).filter(filter => !isNameFilter(filter, METHODS.doctype))
            : (filters || []);
        const filtered = rows.filter(row => {
            if (search && !localSearchMatch(row, search)) return false;
            return activeFilters.every(filter => localFilterMatch(row, filter));
        });
        const field = String(listview.sort_by || "modified").split(" ")[0];
        const descending = String(listview.sort_order || "desc").toLowerCase() === "desc";
        filtered.sort((left, right) => {
            const a = left && left[field] != null ? left[field] : "";
            const b = right && right[field] != null ? right[field] : "";
            const result = String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
            return descending ? -result : result;
        });
        return filtered;
    }

    function localListIndicator(listview, count) {
        const root = rootNode(listview);
        if (!root) return;
        let indicator = root.querySelector(".dco-local-list-indicator");
        if (!indicator) {
            indicator = document.createElement("div");
            indicator.className = "dco-local-list-indicator text-muted small mb-2";
            const target = root.querySelector(".page-form") || root.querySelector(".list-row-container") || root.firstChild;
            if (target && target.parentNode) target.parentNode.insertBefore(indicator, target);
        }
        if (indicator) indicator.textContent = translate("Local copy — {0} cached orders; this is not the server total.", [count]);
    }

    async function waitForOfficialCache() {
        for (let attempt = 0; attempt < 80; attempt += 1) {
            const cache = window.almdina && window.almdina.dcoCache;
            if (cache && typeof cache.status === "function") {
                try {
                    const state = await cache.status();
                    if (state && state.enabled) return cache;
                } catch (_) { /* cache boot can lag behind the first offline list paint */ }
            }
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
        return window.almdina && window.almdina.dcoCache;
    }

    const LIST_SETTINGS_BUDGET_MS = 800;
    const LIST_FILTER_BUDGET_MS = 800;

    function isAccessDeniedError(error) {
        const status = Number(error && (error.status || error.statusCode || (error.xhr && error.xhr.status)));
        return status === 401 || status === 403;
    }

    function settleWithinBudget(promise, budgetMs, fallback) {
        return new Promise((resolve, reject) => {
            let settled = false;
            const timer = setTimeout(() => {
                if (settled) return;
                settled = true;
                resolve(typeof fallback === "function" ? fallback() : fallback);
            }, budgetMs);
            Promise.resolve(promise).then((value) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                resolve(value);
            }).catch((error) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                reject(error);
            });
        });
    }

    function installDcoListSettingsGet() {
        const prototype = frappe.views && frappe.views.ListView && frappe.views.ListView.prototype;
        if (!prototype || prototype.__almdinaDcoListSettingsGetInstalled) return;
        const originalGetSettings = prototype.get_list_view_settings;
        if (typeof originalGetSettings !== "function") return;
        prototype.get_list_view_settings = function dcoGetListViewSettings() {
            if (!this || this.doctype !== METHODS.doctype) {
                return originalGetSettings.apply(this, arguments);
            }
            const listview = this;
            const request = frappe.call({
                method: "frappe.desk.listview.get_list_settings",
                args: { doctype: this.doctype },
                type: "GET",
            }).then((doc) => {
                listview.list_view_settings = (doc && doc.message) || {};
                return listview.list_view_settings;
            }).catch((error) => {
                if (isAccessDeniedError(error)) throw error;
                listview.list_view_settings = listview.list_view_settings || {};
                return listview.list_view_settings;
            });
            return settleWithinBudget(request, LIST_SETTINGS_BUDGET_MS, () => {
                listview.list_view_settings = listview.list_view_settings || {};
                return listview.list_view_settings;
            }).catch((error) => {
                if (isAccessDeniedError(error)) throw error;
                listview.list_view_settings = listview.list_view_settings || {};
                return listview.list_view_settings;
            });
        };
        prototype.__almdinaDcoListSettingsGetInstalled = true;
    }

    function installDcoListFilterSetupGuard() {
        const prototype = frappe.views && frappe.views.ListView && frappe.views.ListView.prototype;
        if (!prototype || prototype.__almdinaDcoListFilterSetupInstalled) return;
        const originalSetup = prototype.setup_list_filter_by;
        if (typeof originalSetup !== "function") return;
        prototype.setup_list_filter_by = function dcoSetupListFilterBy() {
            if (!this || this.doctype !== METHODS.doctype) {
                return originalSetup.apply(this, arguments);
            }
            const db = frappe.db;
            const originalGetList = db && db.get_list;
            if (typeof originalGetList === "function") {
                db.get_list = function dcoListFilterGetList(doctype, args) {
                    if (doctype !== "List Filter") {
                        return originalGetList.apply(this, arguments);
                    }
                    // Frappe's get_list resolves only from the success callback.
                    // A failed offline GET otherwise leaves ListView.show() pending
                    // and the original list never reaches refresh/loadLocalList.
                    const requestArgs = Object.assign({}, args || {});
                    requestArgs.doctype = doctype;
                    if (!requestArgs.fields) requestArgs.fields = ["name"];
                    if (!("limit" in requestArgs)) requestArgs.limit = 20;
                    return new Promise((resolve) => {
                        let settled = false;
                        const finish = (rows) => {
                            if (settled) return;
                            settled = true;
                            resolve(rows);
                        };
                        const timer = setTimeout(() => finish([]), LIST_FILTER_BUDGET_MS);
                        frappe.call({
                            method: "frappe.desk.reportview.get_list",
                            args: requestArgs,
                            type: "GET",
                            callback(response) {
                                clearTimeout(timer);
                                finish((response && response.message) || []);
                            },
                            error(error) {
                                clearTimeout(timer);
                                if (isAccessDeniedError(error)) {
                                    finish([]);
                                    return;
                                }
                                finish([]);
                            },
                        });
                    });
                };
            }
            return Promise.resolve(originalSetup.apply(this, arguments)).catch(() => undefined).finally(() => {
                if (typeof originalGetList === "function") db.get_list = originalGetList;
            });
        };
        prototype.__almdinaDcoListFilterSetupInstalled = true;
    }

    async function loadLocalList(listview) {
        const cache = await waitForOfficialCache();
        if (!cache || typeof cache.list !== "function" || typeof cache.readOfficial !== "function") return false;
        const metadata = (await cache.list() || [])
            .filter(row => row && row.payload_present && !row.permission_invalidated);
        const pageLength = Math.max(1, Number(listview.page_length || listview.selected_page_count || 20));
        const start = Math.max(0, Number(listview.start || 0));
        const needed = start + pageLength;
        const search = localSearchTerm(listview);
        const filters = typeof listview?.get_filters_for_args === "function" ? listview.get_filters_for_args() : [];
        const requiresPayloadScan = Boolean(search || (filters || []).length);
        const candidates = requiresPayloadScan ? metadata : metadata.slice().sort((left, right) => (
            String(right?.server_modified || "").localeCompare(String(left?.server_modified || ""))
        )).slice(0, needed);
        const records = [];
        const batchSize = 10;
        for (let index = 0; index < candidates.length; index += batchSize) {
            const batch = candidates.slice(index, index + batchSize);
            const loaded = await Promise.all(batch.map(async row => ({
                metadata: row,
                payload: (await cache.readOfficial(row.name))?.payload,
            })));
            loaded.forEach(record => {
                if (!record.payload) return;
                if (!requiresPayloadScan || localListRows(listview, [record]).length) records.push(record);
            });
        }
        const rows = localListRows(listview, records);
        const loaded = rows.slice(0, needed);
        if (listview._dcoListRefreshGeneration && listview._dcoLocalPaintGeneration
            && listview._dcoLocalPaintGeneration !== listview._dcoListRefreshGeneration) {
            return false;
        }
        if (listview._dcoServerRefreshGeneration
            && listview._dcoServerRefreshGeneration === listview._dcoListRefreshGeneration) {
            return false;
        }
        if ((listview._dcoServerPaintToken || 0) !== (listview._dcoLocalPaintToken || 0)) {
            return false;
        }
        if (listview._dcoListDeniedGeneration === listview._dcoListRefreshGeneration) {
            return false;
        }
        listview._dcoOfflineMode = true;
        listview._dcoOfflineRows = rows;
        listview.data = loaded;
        listview.total_count = requiresPayloadScan ? rows.length : metadata.length;
        listview.start = 0;
        if (listview.$result) listview.toggle_result_area();
        listview.before_render();
        listview.render();
        listview.after_render();
        if (typeof listview.set_result_height === "function") listview.set_result_height();
        if (listview.$paging_area) {
            listview.$paging_area.toggle(Boolean(loaded.length));
            const total = requiresPayloadScan ? rows.length : metadata.length;
            listview.$paging_area.find(".btn-more").toggle(loaded.length < total);
        }
        if (typeof listview.freeze === "function") listview.freeze(false);
        localListIndicator(listview, requiresPayloadScan ? rows.length : metadata.length);
        installListRuntime(listview);
        schedulePresentation(listview);
        return true;
    }

    function isCurrentListRefresh(listview, generation) {
        if (!listview || listview.doctype !== METHODS.doctype) return false;
        if (listview._dcoListRefreshGeneration !== generation) return false;
        if (window.cur_list && window.cur_list !== listview) return false;
        return true;
    }

    function clearLocalListIndicator(listview) {
        rootNode(listview)?.querySelector(".dco-local-list-indicator")?.remove();
    }

    function rejectLocalListAfterDenial(listview) {
        if (!listview) return;
        listview._dcoOfflineMode = false;
        listview._dcoOfflineRows = [];
        listview.data = [];
        clearLocalListIndicator(listview);
        if (typeof listview.freeze === "function") listview.freeze(false);
        if (typeof listview.toggle_result_area === "function") listview.toggle_result_area();
        if (typeof listview.render === "function") listview.render();
    }

    async function paintLocalListIfCurrent(listview, generation) {
        if (!isCurrentListRefresh(listview, generation)) return false;
        if (listview._dcoServerRefreshGeneration === generation) return false;
        if (listview._dcoListDeniedGeneration === generation) return false;
        listview._dcoLocalPaintGeneration = generation;
        listview._dcoLocalPaintToken = listview._dcoServerPaintToken || 0;
        const usedLocal = await loadLocalList(listview);
        if (!isCurrentListRefresh(listview, generation)) return false;
        if (listview._dcoServerRefreshGeneration === generation) return false;
        return usedLocal;
    }

    function runDcoOfflineAwareRefresh(listview, originalRefresh, args) {
        if (!listview || listview.doctype !== METHODS.doctype) {
            return originalRefresh.apply(listview, args);
        }
        const generation = (listview._dcoListRefreshGeneration || 0) + 1;
        listview._dcoListRefreshGeneration = generation;
        const refreshIdBefore = listview.refresh_id || 0;
        const previousFinish = listview._dcoRefreshFinish;
        if (typeof previousFinish === "function") previousFinish(true);

        const serverRefresh = Promise.resolve(originalRefresh.apply(listview, args)).then((result) => {
            if (
                isCurrentListRefresh(listview, generation)
                && (listview.refresh_id || 0) !== refreshIdBefore
            ) {
                listview._dcoServerPaintToken = (listview._dcoServerPaintToken || 0) + 1;
                listview._dcoServerRefreshGeneration = generation;
                listview._dcoOfflineMode = false;
                listview._dcoOfflineRows = [];
                clearLocalListIndicator(listview);
            }
            return result;
        });

        return new Promise((resolve, reject) => {
            let settled = false;
            const finish = (value) => {
                if (settled) return;
                settled = true;
                if (listview._dcoRefreshFinish === finish) listview._dcoRefreshFinish = null;
                resolve(value);
            };
            const fail = (error) => {
                if (settled) return;
                settled = true;
                if (listview._dcoRefreshFinish === finish) listview._dcoRefreshFinish = null;
                reject(error);
            };
            listview._dcoRefreshFinish = finish;

            const showLocal = () => paintLocalListIfCurrent(listview, generation).then((usedLocal) => {
                if (usedLocal) finish(true);
                return usedLocal;
            });

            // Local IndexedDB rows paint as soon as the list UI is ready.
            // Official server refresh continues in parallel and replaces them
            // only after a real new reportview result for this generation.
            showLocal().catch(() => {});

            serverRefresh.then((result) => {
                if (!isCurrentListRefresh(listview, generation)) {
                    finish(result);
                    return;
                }
                // Frappe no_change resolves without a new reportview.get.
                // That is not a server success and must not wipe a local search.
                if ((listview.refresh_id || 0) === refreshIdBefore) {
                    showLocal().then((usedLocal) => {
                        if (!usedLocal && !settled) finish(result);
                    }).catch(() => {
                        if (!settled) finish(result);
                    });
                    return;
                }
                finish(result);
            }).catch((error) => {
                if (isAccessDeniedError(error)) {
                    if (isCurrentListRefresh(listview, generation)) {
                        listview._dcoListDeniedGeneration = generation;
                        rejectLocalListAfterDenial(listview);
                    }
                    fail(error);
                    return;
                }
                if (!isCurrentListRefresh(listview, generation)) {
                    fail(error);
                    return;
                }
                paintLocalListIfCurrent(listview, generation).then((usedLocal) => {
                    if (usedLocal) finish(true);
                    else fail(error);
                }).catch(() => fail(error));
            });
        });
    }

    function bindOfflineListRefresh(listview) {
        if (!listview || listview.doctype !== METHODS.doctype || listview.__almdinaDcoOfflineRefreshBound) return;
        const prototype = frappe.views && frappe.views.ListView && frappe.views.ListView.prototype;
        const nativeRefresh = prototype && prototype.__almdinaDcoOriginalListRefresh;
        const originalRefresh = (typeof nativeRefresh === "function"
            ? nativeRefresh
            : (listview.refresh_now || listview.refresh || function () {})
        ).bind(listview);
        const wrapped = function dcoOfflineAwareRefreshNow(...args) {
            return runDcoOfflineAwareRefresh(listview, originalRefresh, args);
        };
        listview.refresh_now = wrapped;
        listview.refresh = (frappe.utils && typeof frappe.utils.throttle === "function")
            ? frappe.utils.throttle(wrapped, 1000)
            : wrapped;
        listview.__almdinaDcoOfflineRefreshBound = true;
    }

    function installOfflineListRuntime() {
        installDcoListSettingsGet();
        installDcoListFilterSetupGuard();
        const prototype = frappe.views && frappe.views.ListView && frappe.views.ListView.prototype;
        if (prototype && !prototype.__almdinaDcoOfflineListInstalled) {
            const originalRefresh = prototype.refresh;
            prototype.__almdinaDcoOriginalListRefresh = originalRefresh;
            prototype.refresh = function dcoOfflineAwareRefresh(...args) {
                return runDcoOfflineAwareRefresh(this, originalRefresh.bind(this), args);
            };
            prototype.__almdinaDcoOfflineListInstalled = true;
        }
        const current = window.cur_list;
        if (current && current.doctype === METHODS.doctype) {
            bindOfflineListRefresh(current);
            if (current.$result && !(current.data && current.data.length)) {
                Promise.resolve(
                    typeof current.refresh_now === "function" ? current.refresh_now() : current.refresh()
                ).catch(() => {});
            }
        }
    }

    installOfflineListRuntime();

    function installListRuntime(listview) {
        const root = rootNode(listview);
        if (root) root.classList.add("dco-order-list");
        applyCardLayoutClass(listview);
        installCombinedSearch(listview);
        installResponsiveObserver(listview);
        installRowsObserver(listview);
        installOverviewDefaultSort(listview);
        reconcileStatusFilterLayout(listview);
        reconcileMobileListToolbarLayout(listview);
        hydrateStatusFilterOptions(listview);
        hydrateAssigneeFilterOptions(listview);
    }

    function dcoCustomFilterConfigs(existingConfigs) {
        const owned = new Set([
            STATUS_FILTER_FIELDNAME,
            ASSIGNEE_FILTER_FIELDNAME,
            PRICE_APPROVAL_FILTER_FIELDNAME,
        ]);
        const preserved = (Array.isArray(existingConfigs) ? existingConfigs : [])
            .filter(config => config && config.fieldname && !owned.has(config.fieldname));
        return [
            ...preserved,
            statusFilterConfig({ localize: false }),
            assigneeFilterConfig({ localize: false }),
            priceApprovalFilterConfig({ localize: false }),
        ];
    }

    frappe.listview_settings[METHODS.doctype] = Object.assign({}, existing, {
        add_fields: [...new Set([
            ...(existing.add_fields || []),
            "customer", "order_date", "status", "modified",
            "board_description", "edge_color", "default_edge_type", "production_path",
            "order_notes",
            "current_department", "current_assignee",
            "current_production_stage",
            "price_approval_status",
        ])],
        custom_filter_configs: dcoCustomFilterConfigs(existing.custom_filter_configs),
        formatters: Object.assign({}, existing.formatters || {}, {
            current_department(value, df, doc) {
                let label = value || "";
                if (doc.status === "Ready for Delivery") label = translate("Ready for delivery");
                else if (doc.status === "Delivered") label = translate("Delivered");
                else if (value === "تسليم") {
                    if (doc.status === "Ready for Delivery") label = translate("Ready for delivery");
                    else if (doc.status === "Delivered") label = translate("Delivered");
                }
                return listTextHtml(label);
            },
            edge_color(value) {
                return value ? `<span class="dco-list-edge-color">${escapeHtml(value)}</span>` : "";
            },
            current_assignee(value) {
                return listTextHtml(assigneeLabel(value));
            },
        }),
        onload(listview) {
            if (typeof originalOnload === "function") originalOnload(listview);
            bindOfflineListRefresh(listview);
            installListRuntime(listview);
            schedulePresentation(listview);
        },
        refresh(listview) {
            if (typeof originalRefresh === "function") originalRefresh(listview);
            installListRuntime(listview);
            schedulePresentation(listview, { refreshRoleFlags: true });
        },
    });

    window.AlmdinaDoorCuttingOrderListUX = Object.freeze({
        applyDesktopDeliveryRowColors,
        applyKanbanCardPresentation,
        applyLoadedAssigneeFilterOptions,
        applyLoadedStatusFilterOptions,
        applyOperationalRolePresentation,
        assigneeFilterConfig,
        assigneeFilterOptions,
        buildCard,
        cardViewModel,
        canViewPersonalHistory,
        desktopDeliveryRowState,
        isPhoneLayout,
        kanbanCardFields,
        installCombinedSearch,
        localFilterMatch,
        localListRows,
        applyPriceApprovalScopeFilter,
        installOverviewDefaultSort,
        isOverviewDefaultSortActive,
        overviewDefaultSortField: OVERVIEW_DEFAULT_SORT_FIELD,
        overviewDefaultSortLabel: OVERVIEW_DEFAULT_SORT_LABEL,
        overviewDefaultSortMigrationKey: OVERVIEW_DEFAULT_SORT_MIGRATION_KEY,
        overviewDefaultSortSql,
        overviewListState,
        overviewStageLabel,
        priceApprovalFilterConfig,
        priceApprovalFilterOptions,
        productionStageLabel,
        personalQueueState,
        quickActionContext,
        reconcileStatusFilterLayout,
        reconcileMobileListToolbarLayout,
        renderMobileCards,
        shouldSelectOverviewDefaultSort,
        sortDesktopQueueItems,
        sortOverviewListItems,
        sortPersonalQueueItems,
        shouldHidePersonalHistoryRow,
        statusFilterConfig,
        statusFilterOptions,
        uniqueStatusOptions,
        usesOverviewDeliveredLastSort,
    });
})();
