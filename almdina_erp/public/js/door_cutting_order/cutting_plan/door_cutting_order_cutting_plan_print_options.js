(() => {
    "use strict";

    if (window.AlmdinaCuttingPlanPrintOptions) return;

    const METHOD = "almdina_erp.almdina_erp.services.production_settings_service.get_cutting_plan_print_preference";
    const FIELD = "default_cutting_plan_print_mode";
    const MENU_ID = "dco-cutting-plan-print-mode-menu";
    const STYLE_ID = "dco-cutting-plan-print-split-css";
    let memoryPreference = null;
    let pendingPrefetch = null;
    let openMenu = null;

    function translate(message, replacements) {
        const locale = window.AlmdinaLocale;
        if (locale && typeof locale.translate === "function") {
            return locale.translate(message, replacements);
        }
        if (typeof __ === "function") {
            return replacements === undefined ? __(message) : __(message, replacements);
        }
        return String(message == null ? "" : message);
    }

    function uiDirection() {
        const locale = window.AlmdinaLocale;
        if (locale && typeof locale.direction === "function") {
            return locale.direction() === "rtl" ? "rtl" : "ltr";
        }
        const html = document.documentElement;
        return html && html.getAttribute("dir") === "rtl" ? "rtl" : "ltr";
    }

    function isPrintMode(value) {
        return value === "colored" || value === "plain";
    }

    function resolvePrintMode(explicitMode, factoryPreference) {
        if (isPrintMode(explicitMode)) return explicitMode;
        if (isPrintMode(factoryPreference)) return factoryPreference;
        return "plain";
    }

    function siteScope() {
        const boot = window.frappe && window.frappe.boot ? window.frappe.boot : {};
        return String(boot.sitename || boot.site_name || (window.location && window.location.host) || "site");
    }

    function storageKey() {
        return `almdina.cutting_plan_print_mode.${siteScope()}`;
    }

    function readStoredPreference() {
        try {
            const stored = window.localStorage && window.localStorage.getItem(storageKey());
            return isPrintMode(stored) ? stored : null;
        } catch (error) {
            return null;
        }
    }

    function writeStoredPreference(mode) {
        if (!isPrintMode(mode)) return;
        try {
            if (window.localStorage) window.localStorage.setItem(storageKey(), mode);
        } catch (error) {
            /* Local persistence is best effort for offline print. */
        }
    }

    function remember(mode) {
        const resolved = resolvePrintMode(null, mode);
        memoryPreference = resolved;
        writeStoredPreference(resolved);
        return resolved;
    }

    function factoryPreference() {
        if (isPrintMode(memoryPreference)) return memoryPreference;
        const stored = readStoredPreference();
        if (stored) {
            memoryPreference = stored;
            return stored;
        }
        return "plain";
    }

    function explicitModeFromHint(hint) {
        if (!hint || typeof hint !== "object") return null;
        if (isPrintMode(hint.printMode)) return hint.printMode;
        if (hint.pieceColoring === true) return "colored";
        if (hint.pieceColoring === false) return "plain";
        return null;
    }

    function printOptionsFromHint(hint) {
        const mode = resolvePrintMode(explicitModeFromHint(hint), factoryPreference());
        return { pieceColoring: mode === "colored", printMode: mode };
    }

    function prefetch() {
        if (pendingPrefetch) return pendingPrefetch;
        const caller = window.frappe && typeof window.frappe.call === "function"
            ? window.frappe.call.bind(window.frappe)
            : null;
        if (!caller) return Promise.resolve(factoryPreference());
        pendingPrefetch = Promise.resolve(caller({ method: METHOD }))
            .then((response) => {
                const payload = response && response.message ? response.message : response;
                const mode = payload && payload[FIELD];
                if (isPrintMode(mode)) remember(mode);
                return factoryPreference();
            })
            .catch(() => factoryPreference())
            .finally(() => {
                pendingPrefetch = null;
            });
        return pendingPrefetch;
    }

    function illustrationHtml(colored) {
        const fills = colored ? ["#ACC9DE", "#E5B6A1", "#D7DDA6"] : ["#fff", "#fff", "#fff"];
        return `<svg class="dco-print-mode-art" viewBox="0 0 52 40" aria-hidden="true" focusable="false">
            <rect x="1" y="1" width="50" height="38" fill="#fff" stroke="#111"></rect>
            <rect x="5" y="6" width="18" height="12" fill="${fills[0]}" stroke="#111"></rect>
            <rect x="26" y="6" width="20" height="12" fill="${fills[1]}" stroke="#111"></rect>
            <rect x="5" y="22" width="28" height="12" fill="${fills[2]}" stroke="#111"></rect>
        </svg>`;
    }

    function ensureStyles() {
        if (!document.head || document.getElementById(STYLE_ID)) return;
        const style = document.createElement("style");
        style.id = STYLE_ID;
        style.textContent = `
            .dco-print-split{display:inline-flex;align-items:stretch;position:relative;vertical-align:middle;flex:0 0 auto}
            .dco-print-split .dco-print-cutting-plan{border-start-end-radius:0!important;border-end-end-radius:0!important}
            .dco-print-split__menu-btn{min-width:28px;width:28px;height:36px;padding:0 6px;border-start-start-radius:0!important;border-end-start-radius:0!important;margin-inline-start:-1px;display:inline-flex;align-items:center;justify-content:center;border:1px solid var(--alm-card-border,#e4e8ee);background:var(--alm-surface-muted,#f4f6f8);color:var(--alm-text-strong,#101828)}
            .dco-print-split__menu-btn:hover,.dco-print-split__menu-btn:focus-visible{border-color:color-mix(in srgb, var(--alm-primary,#172033) 35%, transparent);background:var(--alm-card,#fff);color:var(--alm-primary,#172033);outline:none}
            .dco-print-split__menu-btn[disabled],.dco-print-split .dco-print-cutting-plan[disabled],.dco-print-split.is-disabled .dco-print-split__menu-btn{pointer-events:none;opacity:.72}
            @media (max-width:767px){.dco-print-split__menu-btn{height:40px;min-width:32px;width:32px}}
            .dco-print-split-menu{position:fixed;z-index:1080;min-width:220px;padding:6px;border:1px solid var(--alm-control-border,#d5dde6);border-radius:10px;background:var(--alm-surface,#fff);color:var(--alm-text-strong,#0f172a);box-shadow:var(--alm-shadow-lg,0 16px 40px rgba(15,23,42,.18))}
            .dco-print-split-menu[hidden]{display:none!important}
            .dco-print-split-menu__item{display:flex;align-items:center;gap:8px;width:100%;padding:8px 10px;border:0;border-radius:8px;background:transparent;color:inherit;text-align:start;cursor:pointer}
            .dco-print-split-menu__item:hover,.dco-print-split-menu__item:focus-visible{background:var(--alm-control-surface,#f8fafc);outline:none}
            .dco-print-split-menu__check{width:14px;flex:0 0 14px;font-weight:800}
            .dco-print-split-menu__copy{display:flex;flex-direction:column;gap:2px;min-width:0}
            .dco-print-split-menu__hint{font-size:11px;color:var(--alm-text-muted,#64748b)}
            [data-theme="dark"] .dco-print-split-menu{background:var(--alm-nav-dock,#1c1c1c);color:var(--alm-list-header-ink,#e5e5e5);border-color:var(--alm-nav-border,#303030)}
            [data-theme="dark"] .dco-print-split-menu__item:hover,[data-theme="dark"] .dco-print-split-menu__item:focus-visible{background:var(--alm-control-surface,#262626)}
            .dco-print-mode-art{width:52px;height:40px;border:1px solid #111;background:#fff}
        `;
        document.head.appendChild(style);
    }

    function splitButtonHtml(options = {}) {
        ensureStyles();
        const disabled = options.disabled === true;
        const label = String(options.label || translate("Print"));
        const icon = String(options.iconHtml || "");
        const preference = factoryPreference();
        const mainTitle = preference === "colored"
            ? translate("Print using the factory preference: colored print")
            : translate("Print using the factory preference: print without coloring");
        const menuTitle = translate("Choose a different print mode for this print only");
        const disabledAttr = disabled ? " disabled aria-disabled=\"true\"" : "";
        const disabledClass = disabled ? " is-disabled" : "";
        const extraClass = String(options.className || "dco-print-cutting-plan");
        return `<div class="dco-print-split${disabledClass}" data-print-preference="${preference}">
            <button type="button" class="btn btn-default btn-sm dco-plan-tool-btn ${extraClass}${disabledClass}"${disabledAttr} title="${mainTitle}" aria-label="${mainTitle}">${icon}<span class="dco-plan-tool-btn__label">${label}</span></button>
            <button type="button" class="btn btn-default btn-sm dco-print-split__menu-btn${disabledClass}"${disabledAttr} aria-haspopup="menu" aria-expanded="false" title="${menuTitle}" aria-label="${menuTitle}"><span aria-hidden="true">▾</span></button>
        </div>`;
    }

    function closeOpenMenu() {
        if (!openMenu) return;
        const { menu, button, onDoc, onKey } = openMenu;
        if (button) button.setAttribute("aria-expanded", "false");
        if (menu && menu.parentNode) menu.parentNode.removeChild(menu);
        document.removeEventListener("mousedown", onDoc, true);
        document.removeEventListener("keydown", onKey, true);
        openMenu = null;
    }

    function positionMenu(menu, anchor) {
        const rect = anchor.getBoundingClientRect();
        const width = menu.offsetWidth || 220;
        const rtl = uiDirection() === "rtl";
        let left = rtl ? rect.right - width : rect.left;
        left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
        let top = rect.bottom + 4;
        if (top + menu.offsetHeight > window.innerHeight - 8) {
            top = Math.max(8, rect.top - menu.offsetHeight - 4);
        }
        menu.style.left = `${left}px`;
        menu.style.top = `${top}px`;
        menu.setAttribute("dir", uiDirection());
    }

    function menuItem(mode, preference) {
        const selected = preference === mode;
        const title = mode === "colored" ? translate("Colored print") : translate("Print without coloring");
        const hint = selected ? translate("Factory preference") : "";
        return `<button type="button" class="dco-print-split-menu__item" role="menuitem" data-print-mode="${mode}">
            <span class="dco-print-split-menu__check" aria-hidden="true">${selected ? "✓" : ""}</span>
            <span class="dco-print-split-menu__copy"><span>${title}</span>${hint ? `<span class="dco-print-split-menu__hint">${hint}</span>` : ""}</span>
        </button>`;
    }

    function showMenu(button, onChoose) {
        closeOpenMenu();
        ensureStyles();
        const preference = factoryPreference();
        const menu = document.createElement("div");
        menu.id = MENU_ID;
        menu.className = "dco-print-split-menu";
        menu.setAttribute("role", "menu");
        menu.innerHTML = `${menuItem("colored", preference)}${menuItem("plain", preference)}`;
        document.body.appendChild(menu);
        positionMenu(menu, button);
        button.setAttribute("aria-expanded", "true");
        const items = [...menu.querySelectorAll("[data-print-mode]")];
        if (items[0] && typeof items[0].focus === "function") items[0].focus();

        function onDoc(event) {
            if (menu.contains(event.target) || button.contains(event.target)) return;
            closeOpenMenu();
        }
        function onKey(event) {
            if (event.key === "Escape") {
                event.preventDefault();
                closeOpenMenu();
                if (typeof button.focus === "function") button.focus();
                return;
            }
            const index = items.indexOf(document.activeElement);
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const delta = event.key === "ArrowDown" ? 1 : -1;
                const next = items[(index + delta + items.length) % items.length];
                if (next && typeof next.focus === "function") next.focus();
            }
        }
        menu.addEventListener("click", (event) => {
            const item = event.target.closest("[data-print-mode]");
            if (!item) return;
            const mode = item.getAttribute("data-print-mode");
            closeOpenMenu();
            if (isPrintMode(mode) && typeof onChoose === "function") onChoose(mode);
        });
        document.addEventListener("mousedown", onDoc, true);
        document.addEventListener("keydown", onKey, true);
        openMenu = { menu, button, onDoc, onKey };
    }

    function bindSplitButtons(root, handlers = {}) {
        if (!root || typeof root.querySelectorAll !== "function") return;
        ensureStyles();
        prefetch();
        root.querySelectorAll(".dco-print-split").forEach((split) => {
            if (split.getAttribute("data-print-split-bound") === "1") return;
            split.setAttribute("data-print-split-bound", "1");
            const main = split.querySelector(".dco-print-cutting-plan");
            const menuBtn = split.querySelector(".dco-print-split__menu-btn");
            if (main) {
                main.addEventListener("click", (event) => {
                    if (main.disabled || main.getAttribute("aria-disabled") === "true") return;
                    if (typeof handlers.onPrint === "function") handlers.onPrint(event, null);
                });
            }
            if (menuBtn) {
                menuBtn.addEventListener("click", (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    if (menuBtn.disabled || menuBtn.getAttribute("aria-disabled") === "true") return;
                    if (openMenu && openMenu.button === menuBtn) {
                        closeOpenMenu();
                        return;
                    }
                    showMenu(menuBtn, (mode) => {
                        if (typeof handlers.onPrint === "function") handlers.onPrint(event, mode);
                    });
                });
                menuBtn.addEventListener("keydown", (event) => {
                    if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        menuBtn.click();
                    }
                });
            }
        });
    }

    prefetch();

    window.AlmdinaCuttingPlanPrintOptions = Object.freeze({
        resolvePrintMode,
        factoryPreference,
        remember,
        prefetch,
        explicitModeFromHint,
        printOptionsFromHint,
        splitButtonHtml,
        bindSplitButtons,
        closeMenu: closeOpenMenu,
        illustrationHtml,
    });
})();
