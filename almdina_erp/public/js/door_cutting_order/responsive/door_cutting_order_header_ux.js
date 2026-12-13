(() => {
    "use strict";

    const TAB_LABELS = {
        order_tab: "Order",
        results_tab: "Cutting Plan",
        operational_files_tab: "Operational Files",
        cost_tab: "Order Cost",
    };
    const HIDE_EVENT = "hide.almdinaDcoHeaderUx";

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



    function domNode(value) {
        if (!value) return null;
        return value.nodeType ? value : (value[0] && value[0].nodeType ? value[0] : null);
    }

    function forceRenderedTabLabels(frm, tabs) {
        if (!tabs) return;

        Object.entries(TAB_LABELS).forEach(([fieldname, message]) => {
            const label = __(message);
            const field = frm.fields_dict && frm.fields_dict[fieldname];
            if (field && field.df && field.df.label !== label) {
                frm.set_df_property(fieldname, "label", label);
            }

            const direct = typeof tabs.querySelector === "function"
                ? tabs.querySelector(`[data-fieldname="${fieldname}"]`)
                : null;
            const head = frm && frm._dco_presentation_head;
            const hosted = !direct && head && typeof head.querySelector === "function"
                ? head.querySelector(`[data-fieldname="${fieldname}"]`)
                : null;
            const source = direct || hosted;
            if (source) {
                const labelNode = source.querySelector(".nav-link, .form-tab, .tab-label, span") || source;
                if (labelNode.textContent !== label) labelNode.textContent = label;
            }
        });
    }

    function phoneViewport() {
        const width = Number(window.innerWidth);
        return Number.isFinite(width) && width <= 720;
    }

    function childWithClass(node, className) {
        return [...(node && node.children || [])].find(child => (
            child.classList && child.classList.contains(className)
        )) || null;
    }

    function tabList(tabs) {
        if (!tabs || typeof tabs.querySelectorAll !== "function") return null;
        if (tabs.matches && (tabs.matches(".form-tabs") || tabs.matches(".nav-tabs"))) return tabs;
        const lists = [...tabs.querySelectorAll(".form-tabs, .nav-tabs")];
        return lists.find(list => list.querySelector && list.querySelector(".nav-item, .nav-link, [data-fieldname]")) || lists[0] || null;
    }

    function releaseEditButtons(tabs) {
        if (!tabs || typeof tabs.querySelectorAll !== "function") return;
        tabs.querySelectorAll(".dco-mobile-tab-icon-action").forEach(button => {
            button.classList.remove("dco-mobile-tab-icon-action");
            if (button.getAttribute("data-dco-tab-aria") === "1") {
                button.removeAttribute("aria-label");
                button.removeAttribute("data-dco-tab-aria");
            }
            if (button.getAttribute("data-dco-tab-title") === "1") {
                button.removeAttribute("title");
                button.removeAttribute("data-dco-tab-title");
            }
        });
    }

    function editActionName(button) {
        if (button.classList.contains("dco-tab-edit-save")) return __("Save the edits");
        if (button.classList.contains("dco-tab-edit-cancel")) return __("Cancel the edit");
        const labelNode = button.querySelector && button.querySelector(".dco-tab-edit-start__label");
        return String((labelNode && labelNode.textContent) || button.textContent || "").replace(/\s+/g, " ").trim();
    }

    function compactEditButtons(root) {
        if (!root || typeof root.querySelectorAll !== "function") return;
        root.querySelectorAll(".dco-tab-edit-start, .dco-tab-edit-save, .dco-tab-edit-cancel").forEach(button => {
            const name = editActionName(button);
            const sessionAction = button.classList.contains("dco-tab-edit-save")
                || button.classList.contains("dco-tab-edit-cancel");
            if (name && (sessionAction || !button.getAttribute("aria-label"))) {
                button.setAttribute("aria-label", name);
                button.setAttribute("data-dco-tab-aria", "1");
            }
            if (name && !button.getAttribute("title")) {
                button.setAttribute("title", name);
                button.setAttribute("data-dco-tab-title", "1");
            }
            button.classList.add("dco-mobile-tab-icon-action");
        });
    }

    function revealActiveTab(scroller) {
        if (!scroller || typeof scroller.getBoundingClientRect !== "function" || typeof scroller.querySelector !== "function") return;
        const active = scroller.querySelector(".nav-link.active, .form-tab.active, .nav-item.active");
        const item = active && typeof active.closest === "function"
            ? (active.closest("li, .nav-item") || active)
            : active;
        if (!item || typeof item.getBoundingClientRect !== "function") return;
        const view = scroller.getBoundingClientRect();
        if (!view || !view.width) return;
        const key = (item.getAttribute && (item.getAttribute("data-fieldname") || item.id))
            || (active && active.getAttribute && active.getAttribute("data-fieldname"))
            || "";
        if (key && scroller._dcoRevealedTab === key) return;
        const rect = item.getBoundingClientRect();
        const before = rect.left - view.left;
        const after = rect.right - view.right;
        if (before < -1 || after > 1) {
            const delta = before < -1 ? before : after;
            if (typeof scroller.scrollBy === "function") scroller.scrollBy({ left: delta, top: 0, behavior: "auto" });
            else scroller.scrollLeft = (Number(scroller.scrollLeft) || 0) + delta;
        }
        if (key) scroller._dcoRevealedTab = key;
    }

    function bindTabReveal(scroller) {
        if (!scroller || scroller._dcoRevealBound || typeof scroller.addEventListener !== "function") return;
        scroller._dcoRevealBound = true;
        scroller.addEventListener("click", () => {
            scroller._dcoRevealedTab = "";
            const run = () => revealActiveTab(scroller);
            if (typeof window.requestAnimationFrame === "function") window.requestAnimationFrame(run);
            else run();
        });
    }

    function restoreMobileTabStrip(tabs) {
        const scroller = childWithClass(tabs, "dco-mobile-tab-scroller");
        const actions = childWithClass(tabs, "dco-mobile-tab-actions");
        const list = tabList(tabs);
        if (scroller) {
            [...(scroller.children || [])].forEach(child => {
                if (list && child === list && list !== tabs) tabs.insertBefore(list, scroller);
                else if (child !== list) tabs.insertBefore(child, scroller);
            });
            if (typeof scroller.remove === "function") scroller.remove();
        }
        const slot = tabs.querySelector && tabs.querySelector(".dco-tab-edit-toolbar-slot");
        if (slot && list && slot.parentElement !== list) list.appendChild(slot);
        if (actions && typeof actions.remove === "function") actions.remove();
        releaseEditButtons(tabs);
        tabs.classList.remove("dco-mobile-tab-strip");
    }

    function syncMobileTabStrip(tabs) {
        if (!tabs || typeof tabs.querySelector !== "function" || !document || typeof document.createElement !== "function") return;
        if (!phoneViewport()) {
            restoreMobileTabStrip(tabs);
            return;
        }
        const list = tabList(tabs);
        if (!list) return;
        const shell = list === tabs ? tabs : tabs;
        let scroller = childWithClass(shell, "dco-mobile-tab-scroller");
        let actions = childWithClass(shell, "dco-mobile-tab-actions");
        if (list !== shell) {
            if (!scroller) {
                scroller = document.createElement("div");
                scroller.className = "dco-mobile-tab-scroller";
                shell.insertBefore(scroller, list);
            }
            if (list.parentElement !== scroller) scroller.appendChild(list);
        } else if (!scroller) {
            scroller = document.createElement("div");
            scroller.className = "dco-mobile-tab-scroller";
            shell.insertBefore(scroller, shell.firstChild || null);
        }
        if (list === shell) {
            [...shell.children].forEach(child => {
                if (child === scroller || child === actions) return;
                if (child.classList && child.classList.contains("dco-tab-edit-toolbar-slot")) return;
                if (child.classList && child.classList.contains("dco-mobile-tab-actions")) return;
                scroller.appendChild(child);
            });
        }
        if (!actions) {
            actions = document.createElement("div");
            actions.className = "dco-mobile-tab-actions";
            shell.appendChild(actions);
        }
        const slot = shell.querySelector(".dco-tab-edit-toolbar-slot");
        if (slot && slot.parentElement !== actions) actions.appendChild(slot);
        shell.classList.add("dco-mobile-tab-strip");
        compactEditButtons(actions);
        bindTabReveal(scroller);
        revealActiveTab(scroller);
    }

    function currentFixedTop(frm) {
        const head = frm && frm._dco_presentation_head;
        if (!head) return 0;

        const style = window.getComputedStyle(head);
        const rect = head.getBoundingClientRect();
        // The phone header is shorter, but this offset stays measured from the
        // live head. Tab pinning does not use a second hardcoded height.
        const anchored = style.position === "fixed" || style.position === "sticky";
        if (anchored && rect.bottom > 0 && rect.top <= 1) {
            return Math.max(0, Math.round(rect.bottom));
        }
        return 0;
    }

    function updateFixedTabs(frm) {
        const tabs = frm && frm._dco_fixed_tabs;
        const placeholder = frm && frm._dco_tabs_placeholder;
        if (!tabs || !placeholder || !tabs.isConnected || !placeholder.isConnected) return;

        forceRenderedTabLabels(frm, tabs);
        const unified = window.AlmdinaDcoUnifiedDesktopHeader;
        if (unified && typeof unified.sync === "function") unified.sync(frm);
        syncMobileTabStrip(tabs);
        if (tabs.classList.contains("dco-unified-tabs-parked")) {
            placeholder.style.height = "0px";
            tabs.classList.remove("dco-tabs-is-fixed");
            tabs.style.removeProperty("top");
            tabs.style.removeProperty("left");
            tabs.style.removeProperty("width");
            return;
        }

        const top = currentFixedTop(frm);
        const anchorRect = placeholder.getBoundingClientRect();
        const pinned = tabs.classList.contains("dco-tabs-is-fixed");
        // Phone logs: pinning drops this anchor by 10px (58.8 -> 68.8) across
        // the header line, so the next frame unpins and the bar chatters.
        const hold = pinned ? 12 : 0;
        const shouldFix = anchorRect.top <= top + hold;

        if (shouldFix) {
            const measured = tabs.getBoundingClientRect().height || tabs.offsetHeight || 0;
            const height = quantizePx(measured) || 44;
            writePx(placeholder.style, "height", height);
            if (!tabs.classList.contains("dco-tabs-is-fixed")) tabs.classList.add("dco-tabs-is-fixed");
            writePx(tabs.style, "top", quantizePx(top));
            writePx(tabs.style, "left", quantizePx(anchorRect.left));
            writePx(tabs.style, "width", quantizePx(anchorRect.width));
        } else {
            writePx(placeholder.style, "height", 0);
            tabs.classList.remove("dco-tabs-is-fixed");
            clearInline(tabs.style, "top");
            clearInline(tabs.style, "left");
            clearInline(tabs.style, "width");
        }
    }

    function quantizePx(value) {
        const number = Number(value);
        if (!Number.isFinite(number)) return 0;
        return Math.round(number);
    }

    function writePx(style, property, value) {
        if (!style) return;
        const next = `${value}px`;
        if (style[property] === next) return;
        style[property] = next;
    }

    function clearInline(style, property) {
        if (!style || !style[property]) return;
        if (typeof style.removeProperty === "function") style.removeProperty(property);
        else delete style[property];
    }

    function isStripScroll(event) {
        const classList = event && event.target && event.target.classList;
        return Boolean(
            classList
            && (
                classList.contains("dco-route-stepper__scroller")
                || classList.contains("dco-mobile-tab-scroller")
            )
        );
    }

    function clearFixedTabListeners(frm, schedule, root, observer, structureObserver, cleanup, onScroll) {
        document.removeEventListener("scroll", onScroll || schedule, true);
        window.removeEventListener("resize", schedule);
        if (observer) observer.disconnect();
        if (structureObserver) structureObserver.disconnect();
        const $root = root && window.jQuery && window.jQuery(root);
        if ($root) $root.off(HIDE_EVENT, cleanup);
        if (frm._dco_fixed_tabs_schedule === schedule) {
            frm._dco_fixed_tabs_listener_installed = false;
            frm._dco_fixed_tabs_schedule = null;
            frm._dco_fixed_tabs_listener_root = null;
            frm._dco_fixed_tabs_resize_head = null;
            frm._dco_fixed_tabs_resize_parent = null;
            frm._dco_fixed_tabs_listener_cleanup = null;
        }
    }

    function ensureFixedTabListeners(frm, nodes) {
        const pageRoot = nodes.pageWrapper || nodes.pageContainer;
        const resizeParent = nodes.placeholder.parentElement;
        if (
            frm._dco_fixed_tabs_listener_installed
            && frm._dco_fixed_tabs_listener_root === pageRoot
            && frm._dco_fixed_tabs_resize_head === nodes.head
            && frm._dco_fixed_tabs_resize_parent === resizeParent
            && pageRoot.isConnected
        ) return;
        if (typeof frm._dco_fixed_tabs_listener_cleanup === "function") {
            frm._dco_fixed_tabs_listener_cleanup();
        }
        const schedule = () => {
            scheduleFrame(frm, "header-fixed-tabs-scroll", () => updateFixedTabs(frm));
        };
        const onScroll = (event) => {
            if (isStripScroll(event)) return;
            schedule();
        };
        const observer = window.ResizeObserver ? new window.ResizeObserver(schedule) : null;
        if (observer) {
            observer.observe(nodes.head);
            if (resizeParent && resizeParent !== nodes.head) observer.observe(resizeParent);
            if (nodes.tabs && nodes.tabs !== nodes.head && nodes.tabs !== resizeParent) observer.observe(nodes.tabs);
        }
        const structureObserver = typeof window.MutationObserver === "function"
            ? new window.MutationObserver(() => {
                scheduleFrame(frm, "header-structure-recovery", () => {
                    const owner = window.AlmdinaDcoFormPresentationOwner;
                    if (owner && typeof owner.isReady === "function" && !owner.isReady(frm)) {
                        owner.recover(frm);
                    } else {
                        updateFixedTabs(frm);
                    }
                });
            })
            : null;
        if (structureObserver) {
            // Observe only the live structural surfaces. Class changes are
            // limited to the owner classes; childList observes rebuilds inside
            // the current head/list without watching the entire document.
            structureObserver.observe(nodes.head, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ["class"],
            });
            if (nodes.tabs && nodes.tabs !== nodes.head) {
                structureObserver.observe(nodes.tabs, {
                    childList: true,
                    subtree: true,
                    attributes: true,
                    attributeFilter: ["class"],
                });
            }
            if (nodes.pageContainer && nodes.pageContainer !== nodes.head && nodes.pageContainer !== nodes.tabs) {
                structureObserver.observe(nodes.pageContainer, {
                    attributes: true,
                    attributeFilter: ["class"],
                });
            }
        }
        const cleanup = () => clearFixedTabListeners(frm, schedule, pageRoot, observer, structureObserver, cleanup, onScroll);
        const $root = pageRoot && window.jQuery && window.jQuery(pageRoot);
        if ($root) $root.on(HIDE_EVENT, cleanup);
        // Frappe may scroll a nested Desk container instead of window. Capture scrolls
        // from every ancestor so the tabs stay fixed regardless of which container scrolls.
        document.addEventListener("scroll", onScroll, true);
        window.addEventListener("resize", schedule, { passive: true });
        frm._dco_fixed_tabs_schedule = schedule;
        frm._dco_fixed_tabs_listener_root = pageRoot;
        frm._dco_fixed_tabs_resize_head = nodes.head;
        frm._dco_fixed_tabs_resize_parent = resizeParent;
        frm._dco_fixed_tabs_listener_cleanup = cleanup;
        frm._dco_fixed_tabs_listener_installed = true;
        const context = documentContext();
        if (context && typeof context.registerCleanup === "function") {
            context.registerCleanup(frm, "header-fixed-tabs-listeners", cleanup);
        }
    }

    window.AlmdinaDcoHeaderUx = Object.freeze({
        recoverPresentation(frm, nodes) {
            if (!frm || !nodes || !nodes.tabs || !nodes.placeholder) return false;
            forceRenderedTabLabels(frm, nodes.tabs);
            ensureFixedTabListeners(frm, nodes);
            updateFixedTabs(frm);
            return Boolean(
                frm._dco_fixed_tabs === nodes.tabs
                && frm._dco_tabs_placeholder === nodes.placeholder
                && frm._dco_fixed_tabs.isConnected
            );
        },
        isReady(frm, nodes) {
            const fixedTabsReady = Boolean(
                frm
                && nodes
                && frm._dco_fixed_tabs === nodes.tabs
                && frm._dco_tabs_placeholder === nodes.placeholder
                && nodes.tabs.isConnected
                && nodes.placeholder.isConnected
                && frm._dco_fixed_tabs_listener_root === (nodes.pageWrapper || nodes.pageContainer)
                && frm._dco_fixed_tabs_resize_head === nodes.head
                && frm._dco_fixed_tabs_resize_parent === nodes.placeholder.parentElement
                && frm._dco_fixed_tabs_listener_installed
            );
            if (!fixedTabsReady) return false;
            const unified = window.AlmdinaDcoUnifiedDesktopHeader;
            return !unified || typeof unified.isReady !== "function" || unified.isReady(frm);
        },
        syncMobileTabStrip,
        suspendPresentation(frm) {
            if (!frm || typeof frm._dco_fixed_tabs_listener_cleanup !== "function") return false;
            frm._dco_fixed_tabs_listener_cleanup();
            return true;
        },
    });
})();
