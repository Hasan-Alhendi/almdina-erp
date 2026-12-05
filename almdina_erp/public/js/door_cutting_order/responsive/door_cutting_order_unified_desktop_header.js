(() => {
    "use strict";

    if (window.AlmdinaDcoUnifiedDesktopHeader) return;

    // Desktop experiment. Set this to false to restore the separate tab strip
    // without removing the original header, tab, or edit modules.
    const UNIFIED_DESKTOP_HEADER_EXPERIMENT = true;
    // Removed strip from the current presentation rules:
    // 10px + 10px padding, 40px tab, 8px margin, 2px border.
    const REMOVED_TAB_STRIP_PX = 70;

    function tabList(tabs) {
        const remembered = tabs && tabs._dcoUnifiedList;
        if (remembered && remembered.isConnected) return remembered;
        if (!tabs || typeof tabs.querySelectorAll !== "function") return null;
        if (tabs.matches && (tabs.matches(".form-tabs") || tabs.matches(".nav-tabs"))) return tabs;
        const lists = [...tabs.querySelectorAll(".form-tabs, .nav-tabs")];
        return lists.find(list => list.querySelector && list.querySelector(".nav-item, .nav-link, [data-fieldname]"))
            || lists[0]
            || null;
    }

    function viewportNode() {
        return (document && (document.documentElement || document.body)) || null;
    }

    function isDesktop() {
        if (!UNIFIED_DESKTOP_HEADER_EXPERIMENT) return false;
        const device = window.AlmdinaResponsiveDevice;
        if (!device || typeof device.isPhoneDevice !== "function" || typeof device.isTabletDevice !== "function") {
            return false;
        }
        // Classify the viewport, not the form column. A narrow form root used to
        // look like a phone and skip the merge on a desktop window.
        const probe = viewportNode();
        return !device.isPhoneDevice(probe) && !device.isTabletDevice(probe);
    }

    function headContent(head) {
        return (head && head.querySelector && head.querySelector(".page-head-content")) || head;
    }

    function directChild(parent, className) {
        return [...(parent && parent.children || [])].find(child => (
            child.classList && child.classList.contains(className)
        )) || null;
    }

    function pageActions(content) {
        const cluster = directChild(content, "standard-items-section") || content;
        return (cluster.querySelector && cluster.querySelector(".page-actions"))
            || directChild(content, "page-actions");
    }

    function findSlot(frm, list) {
        const shell = frm && frm._dco_presentation_page_container;
        const scopes = [shell, frm && frm._dco_presentation_head, list && list.parentElement, list];
        for (const scope of scopes) {
            if (scope && typeof scope.querySelector === "function") {
                const slot = scope.querySelector(".dco-tab-edit-toolbar-slot");
                if (slot) return slot;
            }
        }
        return null;
    }

    function remember(tabs, list) {
        if (!tabs || !list) return;
        if (!tabs._dcoUnifiedList || tabs._dcoUnifiedList !== list) {
            tabs._dcoUnifiedList = list;
            tabs._dcoUnifiedHome = list.parentElement;
        }
    }

    function ensureHost(head) {
        const content = headContent(head);
        if (!content) return null;
        let host = directChild(content, "dco-unified-desktop-tabs");
        if (!host && typeof document !== "undefined" && typeof document.createElement === "function") {
            host = document.createElement("div");
            host.className = "dco-unified-desktop-tabs";
            const cluster = directChild(content, "standard-items-section") || directChild(content, "page-actions");
            // page-actions is nested, so it is not a valid insertBefore anchor.
            if (cluster && cluster.parentElement === content) content.insertBefore(host, cluster);
            else content.appendChild(host);
        }
        return host;
    }

    function paintStrip(strip, hidden) {
        if (!strip || !strip.style) return;
        const set = (name, value) => {
            if (typeof strip.style.setProperty === "function") strip.style.setProperty(name, value, "important");
            else strip.style[name] = value;
        };
        if (!hidden) {
            ["display", "height", "min-height", "margin", "padding", "border", "box-shadow", "overflow"].forEach(name => {
                if (typeof strip.style.removeProperty === "function") strip.style.removeProperty(name);
                else delete strip.style[name];
            });
            return;
        }
        set("display", "none");
        set("height", "0px");
        set("min-height", "0px");
        set("margin", "0");
        set("padding", "0");
        set("border", "0");
        set("box-shadow", "none");
        set("overflow", "hidden");
    }

    function inHeader(node) {
        let current = node && node.parentElement;
        while (current) {
            if (current.classList && (
                current.classList.contains("page-head")
                || current.classList.contains("dco-unified-desktop-tabs")
                || current.classList.contains("page-actions")
            )) return true;
            current = current.parentElement;
        }
        return false;
    }

    function groupHost(actions, className) {
        let host = directChild(actions, className);
        if (!host && typeof document !== "undefined" && typeof document.createElement === "function") {
            host = document.createElement("div");
            host.className = className;
            actions.appendChild(host);
        }
        return host;
    }

    function hasClass(node, names) {
        return Boolean(node && node.classList && names.some(name => node.classList.contains(name)));
    }

    function groupActions(actions) {
        if (!actions || typeof actions.appendChild !== "function") return;
        const order = groupHost(actions, "dco-unified-order-actions");
        const nav = groupHost(actions, "dco-unified-navigation-actions");
        if (!order || !nav) return;
        [...(actions.children || [])].forEach(child => {
            if (child === order || child === nav) return;
            if (hasClass(child, ["standard-actions", "page-icon-group", "menu-btn-group"])) nav.appendChild(child);
            else if (hasClass(child, [
                "dco-tab-edit-toolbar-slot",
                "custom-actions",
                "custom-mobile-actions",
                "dco-page-action-with-icon",
                "dco-dispatch-toolbar-button",
                "dco-notes-toolbar-button",
                "dco-whatsapp-send-measurements",
                "btn-danger",
            ])) order.appendChild(child);
        });
        if (actions.firstChild !== order) actions.insertBefore(order, actions.firstChild || null);
        actions.appendChild(nav);
    }

    function ungroupActions(actions) {
        if (!actions || !actions.children) return;
        ["dco-unified-order-actions", "dco-unified-navigation-actions"].forEach(className => {
            [...actions.children].forEach(group => {
                if (!group.classList || !group.classList.contains(className)) return;
                while (group.firstChild) actions.insertBefore(group.firstChild, group);
                if (typeof group.remove === "function") group.remove();
                else if (group.parentElement === actions) {
                    const index = actions.children.indexOf(group);
                    if (index >= 0) actions.children.splice(index, 1);
                    group.parentElement = null;
                }
            });
        });
    }

    function restore(frm) {
        const tabs = frm && frm._dco_fixed_tabs;
        const head = frm && frm._dco_presentation_head;
        const shell = frm && frm._dco_presentation_page_container;
        const list = tabs && tabs._dcoUnifiedList;
        const home = tabs && tabs._dcoUnifiedHome;
        ungroupActions(pageActions(headContent(head)));
        const slot = findSlot(frm, list);
        if (slot && list && list.isConnected && inHeader(slot)) list.appendChild(slot);
        if (list && home && home.isConnected && inHeader(list)) home.appendChild(list);
        paintStrip(tabs, false);
        const placeholder = frm && frm._dco_tabs_placeholder;
        if (placeholder && placeholder.style && typeof placeholder.style.removeProperty === "function") {
            placeholder.style.removeProperty("height");
        }
        if (head && head.classList) head.classList.remove("dco-unified-desktop-header");
        if (shell && shell.classList) shell.classList.remove("dco-unified-desktop-header");
        if (tabs && tabs.classList) tabs.classList.remove("dco-unified-tabs-parked");
    }

    function place(frm) {
        const head = frm._dco_presentation_head;
        const shell = frm._dco_presentation_page_container;
        const tabs = frm._dco_fixed_tabs;
        const list = tabList(tabs);
        if (!list) return false;
        remember(tabs, list);
        const host = ensureHost(head);
        const actions = pageActions(headContent(head));
        if (!host) return false;
        if (list.parentElement !== host) host.appendChild(list);
        const slot = findSlot(frm, list);
        if (slot && actions && slot.parentElement !== actions) actions.insertBefore(slot, actions.firstChild || null);
        head.classList.add("dco-unified-desktop-header");
        if (shell && shell.classList) shell.classList.add("dco-unified-desktop-header");
        tabs.classList.add("dco-unified-tabs-parked");
        paintStrip(tabs, true);
        const placeholder = frm._dco_tabs_placeholder;
        if (placeholder && placeholder.style) placeholder.style.height = "0px";
        groupActions(actions);
        keepActionNames(head);
        return true;
    }

    function visibleName(button) {
        if (!button || typeof button.querySelector !== "function") return "";
        const label = button.querySelector(".dco-page-action-label, .dco-tab-edit-start__label");
        const text = label && label.textContent != null ? label.textContent : button.textContent;
        return String(text || "").replace(/\s+/g, " ").trim();
    }

    function keepActionNames(head) {
        if (!head || typeof head.querySelectorAll !== "function") return;
        head.querySelectorAll(".dco-page-action-with-icon, .dco-tab-edit-start, .dco-tab-edit-save, .dco-tab-edit-cancel").forEach(button => {
            const name = visibleName(button) || button.getAttribute("title") || "";
            if (!name || typeof button.getAttribute !== "function") return;
            if (!button.getAttribute("aria-label")) button.setAttribute("aria-label", name);
            if (!button.getAttribute("title")) button.setAttribute("title", name);
        });
    }

    function syncNow(frm) {
        const tabs = frm && frm._dco_fixed_tabs;
        const head = frm && frm._dco_presentation_head;
        if (!tabs || !head || !tabs.classList || !head.classList) return false;
        if (!isDesktop()) {
            restore(frm);
            return false;
        }
        return place(frm);
    }

    function sync(frm) {
        let placed = false;
        try {
            placed = syncNow(frm);
        } catch (error) {
            console.error("Unified desktop header failed", error);
            return false;
        }
        // Edit actions are mounted later in the same refresh. One follow-up
        // moves that same slot into the header without adding another listener.
        if (placed && frm && !frm._dcoUnifiedFollowup && typeof window.requestAnimationFrame === "function") {
            frm._dcoUnifiedFollowup = true;
            window.requestAnimationFrame(() => {
                frm._dcoUnifiedFollowup = false;
                if (window.cur_frm && window.cur_frm !== frm) return;
                try { syncNow(frm); } catch (error) { console.error("Unified desktop header failed", error); }
            });
        }
        return placed;
    }

    window.AlmdinaDcoUnifiedDesktopHeader = Object.freeze({
        UNIFIED_DESKTOP_HEADER_EXPERIMENT,
        REMOVED_TAB_STRIP_PX,
        sync,
        restore,
        isActive(frm) {
            const tabs = frm && frm._dco_fixed_tabs;
            return Boolean(tabs && tabs.classList && tabs.classList.contains("dco-unified-tabs-parked"));
        },
    });
})();
