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
                text = text.split("{" + index + "}").join(String(value));
            });
        }
        return text;
    }

    // Labels owned by modules outside this phase, or by older builds. They are matched
    // only so existing buttons can be removed or placed. They are not displayed from here.
    const LEGACY_REMOVE_LABELS = new Set([
        "إلغاء تخصيص قشاط الدرف",
        "إلغاء تخصيص قشاط الدرفة",
        "إلغاء تخصيص القشاط",
        "طباعة جدول القياسات",
        "طباعة القياسات",
        "طباعة خطة القص",
        "طباعة فاتورة الزبون",
        "Print Customer Invoice",
        "تصدير DXF لأوتوكاد",
        "Export DXF for AutoCAD",
        "تصدير DXF",
        "Export DXF",
        "تنزيل DXF المرفوع",
        "Download uploaded DXF",
        "تصدير DXF للرسم",
        "تصدير DXF للتعديل",
        "تنزيل DXF للإنتاج",
        "رفع ملف DXF",
        "استبدال ملف DXF",
        "اعتماد الرسم",
        "إعادة اعتماد الرسم",
        "Reset Piece Edge Customization",
        "Reset Edge Customization",
    ]);
    const ACTIVE_REMOVE_IDS = Object.freeze([
        "Print cutting plan",
        "Print customer invoice",
        "Export DXF for AutoCAD",
        "Export DXF",
        "Download uploaded DXF",
        "Upload a DXF plan",
        "Replace the uploaded plan",
    ]);
    const LEGACY_BUTTON_GROUPS = Object.freeze(["الرسم / DXF", "دورة الطلب", "طباعة"]);
    const LEGACY_MOBILE_PRIMARY_LEFT = new Set(["إرسال للإنتاج", "Send to Production"]);
    const LEGACY_MOBILE_PRIMARY_RIGHT = new Set([
        "إلغاء الطلب",
        "Cancel Order",
        "استئناف الطلب",
        "Resume Order",
    ]);
    const LEGACY_BUTTON_ORDER = new Map([
        ["إرسال للإنتاج", 5],
        ["Send to Production", 5],
        ["إعادة حساب خطة القص", 10],
        ["إعادة للمسودة", 35],
        ["Return to draft", 35],
        ["إرجاع لمرحلة سابقة", 36],
        ["نسخ الطلب", 70],
        ["Start work", 89],
        ["إلغاء الطلب", 90],
        ["Cancel Order", 90],
        ["استئناف الطلب", 91],
        ["Resume Order", 91],
        ["عرض", 50],
    ]);
    const ACTIVE_BUTTON_ORDER = Object.freeze([
        ["Send to production", 5],
        ["Recalculate the cutting plan", 10],
        ["Return to draft", 35],
        ["Return to a previous stage", 36],
        ["Copy the order", 70],
        ["Start work", 89],
        ["Cancel the order", 90],
        ["Resume the order", 91],
        ["View", 50],
    ]);
    const LEGACY_ASYNC_ACTION_GROUPS = new Set(["صالة الإنتاج"]);
    const LEGACY_DRAWING_GROUP = "الرسم / DXF";
    const LEGACY_NOTES_LABEL = "الملاحظات";

    function matchesTranslated(label, messageId) {
        return label === messageId || label === translate(messageId);
    }

    function isRemovedLabel(label) {
        if (LEGACY_REMOVE_LABELS.has(label)) return true;
        return ACTIVE_REMOVE_IDS.some((messageId) => matchesTranslated(label, messageId));
    }

    function buttonGroups() {
        return [
            ...LEGACY_BUTTON_GROUPS,
            translate("Drawing / DXF"),
            translate("Order lifecycle"),
            translate("Print"),
        ];
    }

    function buttonOrder(label) {
        if (LEGACY_BUTTON_ORDER.has(label)) return LEGACY_BUTTON_ORDER.get(label);
        const locale = window.AlmdinaLocale;
        const messageId = locale?.legacyDcoMessageId ? locale.legacyDcoMessageId(label) : label;
        const active = ACTIVE_BUTTON_ORDER.find(([id]) => messageId === id || matchesTranslated(label, id));
        return active ? active[1] : undefined;
    }

    function documentContext() {
        return window.AlmdinaDocumentContext || null;
    }

    function scheduleFrame(frm, key, callback) {
        const context = documentContext();
        if (context && typeof context.scheduleFrame === "function") {
            return context.scheduleFrame(frm, key, callback);
        }
        return requestAnimationFrame(() => {
            if (window.cur_frm === frm) callback(frm);
        });
    }

    function text(node) {
        return String(node && node.textContent || "")
            .replace(/[\u200e\u200f]/g, "")
            .replace(/\s+/g, " ")
            .trim();
    }

    function actionLabel(node) {
        if (!node) return "";
        if (node.matches("button,a")) {
            const labeled = node.querySelector("[data-dco-action-label]");
            return text(labeled || node);
        }
        const trigger = node.querySelector(":scope > button, :scope > a");
        if (trigger) {
            const triggerLabel = trigger.querySelector("[data-dco-action-label]");
            if (triggerLabel) return text(triggerLabel);
        }
        return text(trigger || node);
    }

    function domNode(value) {
        if (!value) return null;
        return value.nodeType ? value : (value[0] && value[0].nodeType ? value[0] : null);
    }

    function measurementRoot(frm) {
        const field = frm && frm.fields_dict && frm.fields_dict.pieces_fast_entry;
        return field && field.$wrapper ? field.$wrapper.get(0) : null;
    }



    function showMeasurementInputHelp() {
        const title = __("Measurement entry help");
        const message = `
                <div style="text-align:start;line-height:1.9">
                    <div><b>${__("Fast entry:")}</b> ${__("enter width, press {0}, enter length, then {1} for the next row.", ["<kbd>Tab</kbd>", "<kbd>Enter</kbd>"])}</div>
                    <div><b>${__("Navigation:")}</b> ${__("use the arrow keys to move between cells.")}</div>
                    <div><b>${__("Edge banding:")}</b> ${__("click a side to toggle it; double-click a side to choose the edge type.")}</div>
                    <div><b>${__("Rotation:")}</b> ${__("one click toggles rotation.")}</div>
                    <div><b>${__("Lists:")}</b> ${__("option lists are scrollable when more choices are available.")}</div>
                    <div><b>${__("Final size:")}</b> ${__("trim is calculated from the edge thickness on each side.")}</div>
                </div>`;
        frappe.msgprint({ title, message, indicator: "blue" });
    }

    function ensureMeasurementHelpAction(actions) {
        if (!actions) return;
        let button = actions.querySelector(":scope > .dco-input-help");
        if (!button) {
            button = document.createElement("button");
            button.type = "button";
            button.className = "btn btn-default btn-sm dco-input-help";
            button.textContent = "i";
            actions.appendChild(button);
        }
        const label = __("Measurement entry help");
        button.title = label;
        button.setAttribute("aria-label", label);
        if (button.dataset.helpBound !== "1") {
            button.dataset.helpBound = "1";
            button.addEventListener("click", event => {
                event.preventDefault();
                event.stopPropagation();
                showMeasurementInputHelp();
            });
        }
    }

    function reconcileMeasurementToolbar(frm) {
        const root = measurementRoot(frm);
        const toolbar = root && root.querySelector(".dco-fast-entry-toolbar");
        if (!toolbar) return;

        const help = toolbar.querySelector(":scope > .dco-fast-help");
        const actions = toolbar.querySelector(":scope > .dco-measurement-table-actions");
        const titleText = __("Door Measurements Table");

        if (help) {
            const title = help.querySelector(":scope > .dco-measurement-title");
            const isExactTitle = help.children.length === 1
                && title
                && text(title) === titleText;
            if (!isExactTitle) {
                help.innerHTML = `<b class="dco-measurement-title">${titleText}</b>`;
            }
        }

        [...toolbar.children].forEach(child => {
            if (child !== help && child !== actions) child.remove();
        });

        if (actions) {
            [...actions.children].forEach(child => {
                if (!child.matches(".dco-print-measurements,.dco-open-measurements-window,.dco-input-help")) {
                    child.remove();
                }
            });
            ensureMeasurementHelpAction(actions);
        }
    }

    function observeMeasurementToolbar(frm) {
        const root = measurementRoot(frm);
        if (!root || !root.isConnected) {
            if (frm._dcoMeasurementToolbarObserver) frm._dcoMeasurementToolbarObserver.disconnect();
            frm._dcoMeasurementToolbarObserver = null;
            frm._dcoMeasurementToolbarObservedRoot = null;
            return;
        }
        if (
            frm._dcoMeasurementToolbarObservedRoot === root
            && frm._dcoMeasurementToolbarObserver
        ) return;
        if (frm._dcoMeasurementToolbarObserver) frm._dcoMeasurementToolbarObserver.disconnect();

        let scheduled = false;
        const observer = new MutationObserver(() => {
            if (scheduled) return;
            scheduled = true;
            scheduleFrame(frm, "measurement-toolbar-observer-frame", () => {
                scheduled = false;
                reconcileMeasurementToolbar(frm);
            });
        });
        observer.observe(root, { childList: true, subtree: true });
        frm._dcoMeasurementToolbarObserver = observer;
        frm._dcoMeasurementToolbarObservedRoot = root;
    }

    function removeLegacyButtons(frm, head) {
        const labels = new Set(LEGACY_REMOVE_LABELS);
        ACTIVE_REMOVE_IDS.forEach((messageId) => {
            labels.add(messageId);
            labels.add(translate(messageId));
        });
        const groups = buttonGroups();
        labels.forEach(label => {
            try { frm.remove_custom_button(label); } catch (error) { /* button may not exist */ }
            groups.forEach(group => {
                try { frm.remove_custom_button(label, group); } catch (error) { /* optional group */ }
            });
        });
        head.querySelectorAll(".page-actions button,.page-actions a,.page-actions .dropdown-item").forEach(node => {
            const label = text(node);
            const isPlanPrint = matchesTranslated(label, "Print cutting plan") || /^print\s*cutting\s*plan$/i.test(label);
            const isDxfExport = /تصدير\s*DXF/i.test(label) || matchesTranslated(label, "Export DXF") || /^export\s*dxf/i.test(label);
            const isCustomerInvoicePrint = matchesTranslated(label, "Print customer invoice") || /^print\s*customer\s*invoice$/i.test(label);
            if (isRemovedLabel(label) || isPlanPrint || isDxfExport || isCustomerInvoicePrint) {
                const group = node.closest(".btn-group,.dropdown");
                if (node.matches(".dropdown-item") && group) node.remove();
                else (group && actionLabel(group) === text(node) ? group : node).remove();
            }
        });
    }

    function removeDrawingDxfGroup(head) {
        head.querySelectorAll(".custom-actions > .btn-group,.custom-actions > .dropdown").forEach(group => {
            const label = actionLabel(group);
            if (label === LEGACY_DRAWING_GROUP || matchesTranslated(label, "Drawing / DXF") || /^drawing\s*\/\s*dxf$/i.test(label)) {
                group.remove();
            }
        });
    }

    function isSearchAction(node) {
        if (!node || !node.closest(".standard-actions")) return false;
        if (node.querySelector(".icon-search, .es-icon-sm[data-icon='search'], use[href*='search']")) {
            return true;
        }
        if (node.classList.contains("btn-open") && !text(node)) return true;
        const label = text(node);
        return /^(search|بحث)$/i.test(label);
    }

    function reconcileSearchPlacement(head) {
        const section = head && head.querySelector(".standard-items-section");
        const actions = head && head.querySelector(".page-actions");
        const searchBar = head && head.querySelector(".search-bar");
        const standardActions = actions && actions.querySelector(".standard-actions");
        if (!section || !actions || !searchBar || !standardActions) return;

        if (Number(window.innerWidth) <= 720) return;

        if (searchBar.parentElement !== standardActions) {
            standardActions.insertBefore(searchBar, standardActions.firstChild);
        }
    }

    function clearMobileActionSlots(actions) {
        if (!actions) return;
        actions.querySelectorAll("[data-dco-mobile-slot]").forEach(node => {
            node.removeAttribute("data-dco-mobile-slot");
        });
        actions.closest(".page-head")?.querySelectorAll(".search-bar[data-dco-mobile-slot]").forEach(node => {
            node.removeAttribute("data-dco-mobile-slot");
        });
        actions.querySelectorAll(
            ".custom-actions > button,.custom-actions > a,.custom-mobile-actions > button,.custom-mobile-actions > a,.standard-actions > button,.standard-actions > .btn,.standard-actions > a,.menu-btn-group > button,.menu-btn-group > .btn"
        ).forEach(node => {
            if (!node.style) return;
            node.style.removeProperty("--dco-mobile-grid-row");
            node.style.removeProperty("--dco-mobile-grid-col");
        });
    }

    function phoneViewport() {
        const width = Number(window.innerWidth);
        return Number.isFinite(width) && width <= 720;
    }

    function isShown(node) {
        return Boolean(node && !node.hidden && !(node.classList && node.classList.contains("hide")));
    }

    function rememberHome(node) {
        if (!node || node._dcoMobileHome) return;
        node._dcoMobileHome = { parent: node.parentElement, next: node.nextSibling };
    }

    function restoreHome(node) {
        const home = node && node._dcoMobileHome;
        if (!home || !home.parent || home.parent.isConnected === false) return;
        const next = home.next && home.next.parentElement === home.parent ? home.next : null;
        if (node.parentElement !== home.parent) home.parent.insertBefore(node, next);
    }

    function restoreMoved(head) {
        (head._dcoMobileMoved || []).forEach(node => {
            if (node.removeAttribute) node.removeAttribute("data-dco-mobile-slot");
            restoreHome(node);
        });
        head._dcoMobileMoved = [];
        const tools = head.querySelector && head.querySelector(".dco-mobile-identity-tools");
        if (tools && typeof tools.remove === "function") tools.remove();
    }

    function placeInCluster(head, node) {
        if (!node) return;
        const cluster = identityCluster(head);
        if (!cluster) return;
        rememberHome(node);
        if (node.parentElement !== cluster) cluster.appendChild(node);
        head._dcoMobileMoved = head._dcoMobileMoved || [];
        if (!head._dcoMobileMoved.includes(node)) head._dcoMobileMoved.push(node);
    }

    function identityCluster(head) {
        const title = head.querySelector(".page-title");
        if (!title) return null;
        const existing = [...(title.children || [])].find(child => (
            child.classList && child.classList.contains("dco-mobile-identity-tools")
        ));
        if (existing) return existing;
        const cluster = document.createElement("div");
        cluster.className = "dco-mobile-identity-tools";
        title.appendChild(cluster);
        return cluster;
    }

    function actionRoot(actions) {
        return (actions && actions.closest && actions.closest(".page-head")) || actions;
    }

    function customActionNodes(actions) {
        const root = actionRoot(actions);
        const placed = root && root._dcoMobileMoved ? root._dcoMobileMoved : [];
        const rooted = actions ? [...actions.querySelectorAll(
            ".custom-actions > button,.custom-actions > a,.custom-mobile-actions > button,.custom-mobile-actions > a"
        )] : [];
        const seen = new Set();
        return rooted.concat(placed).filter(node => {
            if (!node || seen.has(node) || !isShown(node)) return false;
            if (!(node.matches && node.matches("button,a"))) return false;
            seen.add(node);
            return true;
        });
    }

    function isNotesAction(node) {
        const label = actionLabel(node);
        return Boolean(
            node.classList.contains("dco-notes-toolbar-button")
            || label === LEGACY_NOTES_LABEL
            || matchesTranslated(label, "Notes")
        );
    }

    function isShareAction(node) {
        const label = actionLabel(node);
        return Boolean(
            node.classList.contains("dco-whatsapp-send-measurements")
            || matchesTranslated(label, "Share Changes")
        );
    }

    function isSendAction(node) {
        const label = actionLabel(node);
        return LEGACY_MOBILE_PRIMARY_LEFT.has(label) || matchesTranslated(label, "Send to production");
    }

    function isCancelAction(node) {
        const label = actionLabel(node);
        return label === "إلغاء الطلب" || label === "Cancel Order" || matchesTranslated(label, "Cancel the order");
    }

    function isResumeAction(node) {
        const label = actionLabel(node);
        return label === "استئناف الطلب" || label === "Resume Order" || matchesTranslated(label, "Resume the order");
    }

    function isSaveAction(node) {
        return matchesTranslated(actionLabel(node), "Save");
    }

    function iconControl(node) {
        if (!node) return null;
        if (node.matches && node.matches("button,a")) return node;
        const inner = node.querySelector && node.querySelector("button,a,.btn");
        return inner || node;
    }

    function unmarkPhoneHeader(head) {
        if (!head || !head.querySelectorAll) return;
        head.querySelectorAll(".dco-mobile-icon-action").forEach(node => {
            node.classList.remove("dco-mobile-icon-action");
            if (node.getAttribute("data-dco-mobile-aria") === "1") {
                node.removeAttribute("aria-label");
                node.removeAttribute("data-dco-mobile-aria");
            }
            if (node.getAttribute("data-dco-mobile-title") === "1") {
                node.removeAttribute("title");
                node.removeAttribute("data-dco-mobile-title");
            }
            if (node.querySelectorAll) {
                node.querySelectorAll(".dco-mobile-fallback-icon").forEach(icon => icon.remove());
            }
        });
        head.querySelectorAll(".dco-mobile-nav-suppressed").forEach(node => {
            node.classList.remove("dco-mobile-nav-suppressed");
        });
    }

    function markIconOnly(node) {
        const button = iconControl(node);
        if (!button || !button.classList) return;
        const name = actionLabel(button);
        if (name && !button.getAttribute("aria-label")) {
            button.setAttribute("aria-label", name);
            button.setAttribute("data-dco-mobile-aria", "1");
        }
        if (name && !button.getAttribute("title")) {
            button.setAttribute("title", name);
            button.setAttribute("data-dco-mobile-title", "1");
        }
        button.classList.add("dco-mobile-icon-action");
        const hasIcon = button.querySelector && button.querySelector(".dco-page-action-icon,svg,.icon");
        if (!hasIcon && document && typeof document.createElement === "function") {
            const glyph = document.createElement("span");
            glyph.className = "dco-mobile-fallback-icon";
            glyph.setAttribute("aria-hidden", "true");
            glyph.innerHTML = isSaveAction(button)
                ? '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="M3.5 8.5 6.5 11.5 12.5 4.5"/></svg>'
                : '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><circle cx="8" cy="8" r="2.5" fill="currentColor"/></svg>';
            button.appendChild(glyph);
        }
    }

    function editingSession(frm, primary) {
        if (frm && typeof frm.is_new === "function" && frm.is_new()) return true;
        const guard = window.frappe && frappe.almdina && frappe.almdina.orderCanEdit;
        if (typeof guard === "function" && guard(frm)) return true;
        return Boolean(primary && isSaveAction(primary));
    }

    function slotTarget(node) {
        if (!node || typeof node.closest !== "function") return node;
        if (node.classList.contains("primary-action")) return node.closest(".primary-action-group") || node;
        return node;
    }

    function assignSlot(node, slot) {
        const target = slotTarget(node);
        if (!target) return;
        target.setAttribute("data-dco-mobile-slot", slot);
    }

    function overflowMenu(frm) {
        const page = frm && frm.page;
        const menu = page && page.menu && (page.menu[0] || page.menu);
        return menu && typeof menu.querySelectorAll === "function" ? menu : null;
    }

    function clearOverflowMenu(frm) {
        const menu = overflowMenu(frm);
        if (!menu || typeof menu.querySelectorAll !== "function") return;
        menu.querySelectorAll("li.dco-mobile-overflow-item").forEach(item => item.remove());
    }

    function syncOverflowMenu(frm, nodes) {
        clearOverflowMenu(frm);
        const page = frm && frm.page;
        if (!page || typeof page.add_menu_item !== "function") return false;
        nodes.forEach(node => {
            const label = actionLabel(node);
            if (!label) return;
            const link = page.add_menu_item(label, () => {
                if (!node.isConnected || node.disabled) return;
                node.click();
            }, false);
            const element = link && (link[0] || link);
            const item = element && typeof element.closest === "function" ? element.closest("li") : null;
            if (item && item.classList) item.classList.add("dco-mobile-overflow-item");
            if (node.disabled && item && item.classList) item.classList.add("disabled");
        });
        return true;
    }

    function choosePhoneActions(frm, actions) {
        const buttons = customActionNodes(actions);
        const notes = buttons.find(isNotesAction) || null;
        const stagePrimary = buttons.find(node => node.classList && node.classList.contains("dco-stage-primary-action")) || null;
        const share = buttons.find(isShareAction) || null;
        const send = buttons.find(isSendAction) || null;
        const cancel = buttons.find(isCancelAction) || null;
        const resume = buttons.find(isResumeAction) || null;
        const root = actionRoot(actions);
        const primaryNative = [...root.querySelectorAll(".primary-action")].find(isShown) || null;
        const secondaryNative = [...root.querySelectorAll(".secondary-action")].find(isShown) || null;
        const editing = editingSession(frm, primaryNative);
        let primary = null;
        let companion = null;
        if (editing) {
            primary = primaryNative;
            companion = secondaryNative;
        } else if (send) {
            primary = send;
            companion = share;
        } else if (stagePrimary) {
            primary = stagePrimary;
            companion = notes || share;
        } else if (resume && !primaryNative) {
            primary = resume;
            companion = share;
        } else if (primaryNative) {
            primary = primaryNative;
            companion = share;
        } else if (share) {
            primary = share;
        }
        const reserved = new Set([notes, primary, companion, cancel, send, share].filter(Boolean));
        const overflow = buttons.filter(node => !reserved.has(node));
        const nativeOverflow = [primaryNative, secondaryNative].filter(node => node && !reserved.has(node));
        return { notes, primary, companion, overflow, nativeOverflow, cancel, send, share };
    }

    function applyMobileActionSlots(head, frm) {
        const actions = head && head.querySelector(".page-actions");
        if (!actions) return;
        clearMobileActionSlots(actions);
        if (actions.classList) actions.classList.remove("dco-mobile-actions-empty");
        unmarkPhoneHeader(head);
        if (!phoneViewport()) {
            restoreMoved(head);
            clearOverflowMenu(frm);
            head.removeAttribute("data-dco-mobile-header");
            return;
        }

        const choice = choosePhoneActions(frm, actions);
        const strip = [];
        const seen = new Set();
        const pushStrip = (node, slot) => {
            if (!node || seen.has(node)) return;
            seen.add(node);
            strip.push({ node, slot });
        };
        pushStrip(choice.cancel, "utility-cancel");
        pushStrip(choice.primary, "primary");
        if (choice.companion !== choice.primary) pushStrip(choice.companion, "companion");
        pushStrip(choice.send, "utility-send");
        pushStrip(choice.share, "companion");
        pushStrip(choice.notes, "utility-notes");
        strip.forEach(item => {
            const target = item.slot === "overflow" ? item.node : slotTarget(item.node);
            assignSlot(item.node, item.slot);
            placeInCluster(head, target);
            const control = iconControl(item.node);
            if (!(control && control.classList && control.classList.contains("dco-stage-primary-action"))) {
                markIconOnly(target);
            }
        });

        choice.overflow.forEach(node => assignSlot(node, "overflow"));
        const nativeOverflow = choice.nativeOverflow || [];
        const primaryGroup = actionRoot(actions).querySelector(".primary-action-group");
        const groupHoldsChosen = Boolean(
            primaryGroup
            && typeof primaryGroup.contains === "function"
            && strip.some(item => primaryGroup.contains(slotTarget(item.node)))
        );
        if (
            primaryGroup
            && !groupHoldsChosen
            && nativeOverflow.some(node => primaryGroup.contains && primaryGroup.contains(node))
        ) {
            primaryGroup.setAttribute("data-dco-mobile-slot", "overflow");
        } else {
            nativeOverflow.forEach(node => assignSlot(node, "overflow"));
        }
        syncOverflowMenu(frm, choice.overflow.concat(nativeOverflow));

        const nav = head.querySelector(".page-icon-group");
        if (nav && nav.classList) nav.classList.add("dco-mobile-nav-suppressed");
        const searchHost = head.querySelector(".search-bar .navbar-modal-search-mobile")
            || head.querySelector(".navbar-modal-search-mobile");
        if (searchHost) {
            const search = searchHost.closest ? (searchHost.closest(".search-bar") || searchHost) : searchHost;
            search.setAttribute("data-dco-mobile-slot", "utility-search");
            placeInCluster(head, search);
            markIconOnly(searchHost);
        }
        const menu = actions.querySelector(".menu-btn-group") || head.querySelector(".menu-btn-group");
        if (menu) {
            assignSlot(menu, "utility-menu");
            placeInCluster(head, menu);
            markIconOnly(menu);
        }
        const back = head.querySelector(".page-back-button");
        if (back) markIconOnly(back);
        if (actions.classList) actions.classList.add("dco-mobile-actions-empty");
        head.setAttribute("data-dco-mobile-header", "icon-row");
    }

    function dedupeButtons(head) {
        const seen = new Map();
        // Frappe owns grouped-action nodes and keeps internal references to them.
        // Removing a group directly from the DOM makes later asynchronous buttons
        // land in a detached node. Only dedupe ungrouped actions here.
        const candidates = [...head.querySelectorAll(
            ".custom-actions > button,.custom-actions > a"
        )];
        candidates.forEach(node => {
            const label = actionLabel(node);
            if (!label) return;
            if (seen.has(label)) {
                node.remove();
                return;
            }
            seen.set(label, node);
            const order = buttonOrder(label);
            if (order !== undefined && node.style.order !== String(order)) {
                node.style.order = String(order);
            }
        });

        head.querySelectorAll(".dropdown-menu").forEach(menu => {
            const group = menu.closest(".btn-group,.dropdown");
            if (LEGACY_ASYNC_ACTION_GROUPS.has(actionLabel(group)) || matchesTranslated(actionLabel(group), "Production floor")) return;
            const menuSeen = new Set();
            menu.querySelectorAll(".dropdown-item").forEach(item => {
                const label = text(item);
                if (!label) return;
                if (menuSeen.has(label)) item.remove();
                else menuSeen.add(label);
            });
        });
    }

    function anchorActionsToViewportLeft(head) {
        // Page actions stay in the sticky page-head flex flow (CSS). Viewport
        // fixed anchoring previously overlapped the title/breadcrumb and required
        // repeated getBoundingClientRect work on reconcile/resize — clear any
        // leftover compensation and skip measurement.
        const actions = head && head.querySelector(".page-actions");
        if (!actions) return;
        actions.style.removeProperty("--dco-viewport-left-compensation");
    }

    function presentCopyMenus(head) {
        const icons = window.AlmdinaDcoPageActionIcons;
        if (!head || !head.querySelectorAll || !icons || typeof icons.presentMenu !== "function") return;
        const labels = new Set(["Order copies", translate("Order copies"), "نسخ الطلب"]);
        head.querySelectorAll(".inner-group-button").forEach(group => {
            let stored = "";
            try {
                stored = decodeURIComponent(group.getAttribute("data-label") || "");
            } catch (error) {
                stored = "";
            }
            if (!labels.has(stored)) return;
            const button = group.querySelector("button,a");
            if (!button) return;
            icons.presentMenu(button, { icon: "copy", label: stored, tone: "neutral" });
        });
    }

    function reconcile(frm, currentHead = null) {
        reconcileMeasurementToolbar(frm);
        const head = currentHead || (frm && frm._dco_presentation_head);
        if (!head || !head.isConnected) return false;
        removeLegacyButtons(frm, head);
        removeDrawingDxfGroup(head);
        dedupeButtons(head);
        presentCopyMenus(head);
        reconcileSearchPlacement(head);
        applyMobileActionSlots(head, frm);
        anchorActionsToViewportLeft(head);
        return true;
    }

    function observe(frm, currentHead = null) {
        observeMeasurementToolbar(frm);
        const head = currentHead || (frm && frm._dco_presentation_head);
        if (!head || !head.isConnected) {
            if (frm._dcoToolbarObserver) frm._dcoToolbarObserver.disconnect();
            frm._dcoToolbarObserver = null;
            frm._dcoToolbarObservedHead = null;
            return;
        }
        if (frm._dcoToolbarObservedHead === head && frm._dcoToolbarObserver) return;
        if (frm._dcoToolbarObserver) frm._dcoToolbarObserver.disconnect();
        let scheduled = false;
        const observer = new MutationObserver(() => {
            if (scheduled) return;
            scheduled = true;
            scheduleFrame(frm, "toolbar-observer-frame", () => {
                scheduled = false;
                // Updating the primary action can change the observed head.
                // Doing that inside the MutationObserver callback can starve
                // rendering when Frappe rebuilds its form chrome.
                const revision = window.AlmdinaOrderRevisionUX;
                if (revision && typeof revision.syncPrimaryAction === "function") {
                    revision.syncPrimaryAction(frm);
                }
                reconcile(frm, frm._dco_presentation_head);
            });
        });
        // Only structural changes need reconciliation. Observing our own class/style
        // changes would create a needless feedback loop after every form refresh.
        observer.observe(head, { childList: true, subtree: true });
        frm._dcoToolbarObserver = observer;
        frm._dcoToolbarObservedHead = head;
    }

    function schedule(frm) {
        const head = frm && frm._dco_presentation_head;
        reconcile(frm, head);
        observe(frm, head);
    }

    window.AlmdinaDcoToolbarStabilityUx = Object.freeze({
        recoverPresentation(frm, head) {
            if (!frm || !head || !head.isConnected) return false;
            reconcile(frm, head);
            observe(frm, head);
            return frm._dcoToolbarObservedHead === head && Boolean(frm._dcoToolbarObserver);
        },
        isReady(frm, head) {
            return Boolean(
                frm
                && head
                && head.isConnected
                && frm._dcoToolbarObservedHead === head
                && frm._dcoToolbarObserver
            );
        },
        suspendPresentation(frm) {
            if (!frm) return false;
            ["_dcoToolbarObserver", "_dcoMeasurementToolbarObserver"].forEach(key => {
                if (frm[key] && typeof frm[key].disconnect === "function") frm[key].disconnect();
                frm[key] = null;
            });
            frm._dcoToolbarObservedHead = null;
            frm._dcoMeasurementToolbarObservedRoot = null;
            return true;
        },
    });

    if (typeof window.addEventListener === "function") {
        window.addEventListener("resize", () => {
            const frm = window.cur_frm;
            if (!frm || frm.doctype !== "Door Cutting Order") return;
            scheduleFrame(frm, "toolbar-viewport-anchor", () => reconcile(frm, frm._dco_presentation_head));
        });
    }
})();
