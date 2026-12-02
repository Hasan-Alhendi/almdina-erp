(() => {
    "use strict";

    if (window.AlmdinaPlanSettingsDialogUX) return;

    const STYLE_ID = "dco-plan-settings-dialog-css-v1";
    const SUCCESS_MESSAGE = "A new preview was created. Review it, then press “Save” to apply this change to the plan.";
    const state = {
        frm: null,
        open: false,
        shell: null,
        opener: null,
        scroll: null,
        source: "",
        bound: false,
    };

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

    function escapeHtml(value) {
        return String(value ?? "").replace(/[&<>"']/g, (char) => ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            "\"": "&quot;",
            "'": "&#39;",
        }[char]));
    }

    function formRoot(frm) {
        const wrapper = frm && frm.wrapper;
        return wrapper && (wrapper.nodeType ? wrapper : wrapper[0]);
    }

    function isPhone(root) {
        const device = window.AlmdinaResponsiveDevice;
        if (device && typeof device.isPhoneDevice === "function") {
            return Boolean(device.isPhoneDevice(root));
        }
        const width = window.innerWidth || 0;
        return width > 0 && width <= 600;
    }

    function isPlanEditing(frm) {
        const editor = window.AlmdinaPlanEditSessionUX;
        return Boolean(editor && typeof editor.isEditing === "function" && editor.isEditing(frm));
    }

    function settingsSlot(frm) {
        const root = formRoot(frm);
        return root && root.querySelector
            ? root.querySelector(".dco-plan-workspace-settings-slot")
            : null;
    }

    function sourceLabel(frm) {
        const tab = String((frm && frm.__almdina_active_plan_tab) || "System");
        if (tab === "Custom") return translate("Uploaded plan");
        if (tab === "Approved") return translate("Approved plan");
        if (tab === "BoardEditor") return translate("Edited plan");
        return translate("System plan");
    }

    function installStyles() {
        if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
        const style = document.createElement("style");
        style.id = STYLE_ID;
        style.textContent = `
            .dco-plan-settings-phone [data-fieldname="cutting_plan_html"] .dco-plan-workspace-settings-slot,
            .dco-plan-settings-phone [data-fieldname="cutting_plan_html"] .dco-plan-workspace-boards-slot {
                display:none !important;
                margin:0 !important;
                padding:0 !important;
                gap:0 !important;
                min-height:0 !important;
                height:0 !important;
            }
            .dco-plan-settings-phone [data-fieldname="cutting_plan_html"] .dco-drawing-guide,
            .dco-plan-settings-phone [data-fieldname="cutting_plan_html"] .dco-drawing-guide.is-open,
            .dco-plan-settings-phone [data-fieldname="cutting_plan_html"] .dco-drawing-guide .dco-drawing-guide__toggle,
            .dco-plan-settings-phone [data-fieldname="cutting_plan_html"] .dco-drawing-guide .dco-drawing-guide__card {
                display:none !important;
                margin:0 !important;
                padding:0 !important;
                gap:0 !important;
                min-height:0 !important;
                height:0 !important;
                border:0 !important;
            }
            .dco-plan-settings-dialog-btn.dco-plan-tool-btn {
                width:40px;
                min-width:40px;
                height:40px;
                min-height:40px;
                flex:0 0 40px;
            }
            .dco-plan-settings-dialog {
                --dco-plan-settings-dialog-height: calc(100dvh - 16px - env(safe-area-inset-bottom, 0px));
            }
            .dco-plan-settings-dialog .modal-dialog,
            .dco-plan-settings-dialog.dco-plan-settings-dialog--local {
                width:calc(100vw - 16px);
                max-width:calc(100vw - 16px);
                max-height:var(--dco-plan-settings-dialog-height);
                margin:8px auto;
            }
            .dco-plan-settings-dialog--local {
                position:fixed;
                inset:0;
                z-index:1050;
                display:flex;
                align-items:flex-end;
                justify-content:center;
                padding:8px;
                padding-bottom:calc(8px + env(safe-area-inset-bottom, 0px));
                background:rgba(16, 24, 40, .45);
                box-sizing:border-box;
            }
            .dco-plan-settings-dialog--local[hidden] { display:none !important; }
            .dco-plan-settings-dialog__layout {
                display:flex;
                flex-direction:column;
                max-height:var(--dco-plan-settings-dialog-height);
                min-height:0;
                background:var(--alm-card, #fff);
                color:var(--alm-text-strong, #101828);
            }
            .dco-plan-settings-dialog__source {
                margin:0 0 8px;
                color:var(--alm-text-muted, #667085);
                font-size:13px;
                font-weight:700;
            }
            .dco-plan-settings-dialog__status:empty { display:none; }
            .dco-plan-settings-dialog__status {
                margin:0 0 8px;
                padding:8px 10px;
                border-radius:8px;
                background:var(--alm-surface-muted, #f4f6f8);
                color:var(--alm-text-strong, #101828);
                font-size:13px;
                line-height:1.4;
            }
            .dco-plan-settings-dialog__fields {
                min-height:0;
                overflow:auto;
                display:flex;
                flex-direction:column;
                gap:8px;
                padding-bottom:8px;
            }
            .dco-plan-settings-dialog__row {
                display:flex;
                flex-direction:column;
                gap:4px;
                min-height:44px;
                padding:8px 10px;
                border:1px solid var(--alm-border, #d7dde4);
                border-radius:10px;
                background:var(--alm-surface-muted, #f8fafc);
            }
            .dco-plan-settings-dialog__label {
                font-size:13px;
                font-weight:700;
                color:var(--alm-text-muted, #667085);
            }
            .dco-plan-settings-dialog__value {
                font-size:16px;
                font-weight:750;
                color:var(--alm-text-strong, #101828);
            }
            .dco-plan-settings-dialog__note {
                margin:0;
                font-size:13px;
                line-height:1.4;
            }
            .dco-plan-settings-dialog__footer {
                display:flex;
                flex-direction:row;
                align-items:stretch;
                gap:8px;
                position:sticky;
                bottom:0;
                z-index:2;
                padding-top:8px;
                background:var(--alm-card, #fff);
            }
            .dco-plan-settings-dialog__close,
            .dco-plan-settings-dialog__footer .dco-recalculate-plan,
            .dco-plan-settings-dialog__footer .dco-plan-settings-editor__recalc-btn.btn {
                flex:1 1 0;
                width:auto !important;
                min-height:44px !important;
                height:auto !important;
                font-size:14px !important;
            }
            .dco-plan-settings-dialog .dco-plan-settings-editor__footer,
            .dco-plan-settings-dialog .dco-plan-settings-editor__lead {
                display:none !important;
            }
            body.dco-plan-settings-dialog-open { overflow:hidden; }
        `;
        document.head.appendChild(style);
    }

    function settingsButton(tools) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "btn btn-default btn-sm dco-plan-tool-btn dco-plan-settings-dialog-btn";
        const label = translate("Cutting settings");
        button.title = label;
        button.setAttribute("title", label);
        button.setAttribute("aria-label", label);
        button.innerHTML = `<span class="dco-plan-tool-btn__icon" aria-hidden="true"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 7h16"></path><path d="M4 17h16"></path><circle cx="9" cy="7" r="2.2"></circle><circle cx="15" cy="17" r="2.2"></circle></svg></span><span class="dco-plan-tool-btn__label">${escapeHtml(label)}</span>`;
        button.addEventListener("click", () => open(state.frm));
        tools.appendChild(button);
        return button;
    }

    function ensureButton(frm) {
        const root = formRoot(frm);
        const tools = root && root.querySelector ? root.querySelector(".dco-plan-context-tools") : null;
        if (!tools) return null;
        const existing = tools.querySelectorAll(".dco-plan-settings-dialog-btn");
        for (let index = 1; index < existing.length; index += 1) existing[index].remove();
        return existing[0] || settingsButton(tools);
    }

    function removeButtons(frm) {
        const root = formRoot(frm);
        if (!root || !root.querySelectorAll) return;
        root.querySelectorAll(".dco-plan-settings-dialog-btn").forEach((button) => button.remove());
    }

    function captureScroll() {
        const scrolling = document.scrollingElement || document.documentElement;
        return {
            windowY: window.scrollY || 0,
            element: scrolling,
            top: scrolling ? scrolling.scrollTop : 0,
        };
    }

    function restoreScroll(saved) {
        if (!saved) return;
        if (saved.element) saved.element.scrollTop = saved.top;
        if (typeof window.scrollTo === "function") window.scrollTo(0, saved.windowY || 0);
    }

    function fitViewport(shell) {
        if (!shell || !shell.root) return;
        const viewport = window.visualViewport;
        const height = viewport && viewport.height ? viewport.height : (window.innerHeight || 0);
        if (!height) return;
        shell.root.style.setProperty(
            "--dco-plan-settings-dialog-height",
            `${Math.max(240, height - 16)}px`
        );
    }

    function createLocalShell() {
        const root = document.createElement("div");
        root.className = "dco-plan-settings-dialog dco-plan-settings-dialog--local";
        root.setAttribute("role", "dialog");
        root.setAttribute("aria-modal", "true");
        root.hidden = true;
        const title = document.createElement("h2");
        title.id = "dco-plan-settings-dialog-title";
        title.tabIndex = -1;
        const layout = document.createElement("div");
        layout.className = "dco-plan-settings-dialog__layout";
        const source = document.createElement("p");
        source.className = "dco-plan-settings-dialog__source";
        const status = document.createElement("p");
        status.className = "dco-plan-settings-dialog__status";
        status.setAttribute("role", "status");
        const fields = document.createElement("div");
        fields.className = "dco-plan-settings-dialog__fields";
        const footer = document.createElement("div");
        footer.className = "dco-plan-settings-dialog__footer";
        const close = document.createElement("button");
        close.type = "button";
        close.className = "btn btn-default dco-plan-settings-dialog__close";
        footer.appendChild(close);
        layout.append(title, source, status, fields, footer);
        root.appendChild(layout);
        document.body.appendChild(root);
        close.addEventListener("click", () => closeDialog());
        root.addEventListener("keydown", (event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            closeDialog();
        });
        return {
            root,
            title,
            source,
            status,
            fields,
            footer,
            close,
            show() {
                root.hidden = false;
                document.body.classList.add("dco-plan-settings-dialog-open");
                if (typeof title.focus === "function") title.focus();
            },
            hide() {
                root.hidden = true;
                document.body.classList.remove("dco-plan-settings-dialog-open");
            },
        };
    }

    function createFrappeShell() {
        const dialog = new frappe.ui.Dialog({
            title: translate("Cutting settings"),
            size: "large",
        });
        const wrapper = dialog.$wrapper && (dialog.$wrapper[0] || dialog.$wrapper);
        if (!wrapper) return null;
        wrapper.classList.add("dco-plan-settings-dialog");
        wrapper.setAttribute("role", "dialog");
        wrapper.setAttribute("aria-modal", "true");
        if (dialog.footer && typeof dialog.footer.addClass === "function") dialog.footer.addClass("hide");
        const layout = document.createElement("div");
        layout.className = "dco-plan-settings-dialog__layout";
        const source = document.createElement("p");
        source.className = "dco-plan-settings-dialog__source";
        const status = document.createElement("p");
        status.className = "dco-plan-settings-dialog__status";
        status.setAttribute("role", "status");
        const fields = document.createElement("div");
        fields.className = "dco-plan-settings-dialog__fields";
        const footer = document.createElement("div");
        footer.className = "dco-plan-settings-dialog__footer";
        const close = document.createElement("button");
        close.type = "button";
        close.className = "btn btn-default dco-plan-settings-dialog__close";
        footer.appendChild(close);
        layout.append(source, status, fields, footer);
        if (dialog.body) dialog.body.appendChild(layout);
        const title = wrapper.querySelector(".modal-title") || wrapper.querySelector("h2");
        if (title && !title.id) title.id = "dco-plan-settings-dialog-title";
        if (title) wrapper.setAttribute("aria-labelledby", title.id);
        close.addEventListener("click", () => closeDialog());
        if (dialog.$wrapper && typeof dialog.$wrapper.on === "function") {
            dialog.$wrapper.on("hidden.bs.modal.dcoPlanSettings", () => {
                document.body.classList.remove("dco-plan-settings-dialog-open");
                if (!state.open) return;
                state.open = false;
                releaseEditor(state.frm);
                restoreScroll(state.scroll);
                focusOpener();
            });
        }
        return {
            root: wrapper,
            title,
            source,
            status,
            fields,
            footer,
            close,
            show() {
                if (typeof dialog.set_title === "function") dialog.set_title(translate("Cutting settings"));
                document.body.classList.add("dco-plan-settings-dialog-open");
                dialog.show();
                if (title && typeof title.focus === "function") title.focus();
            },
            hide() {
                dialog.hide();
            },
        };
    }

    function ensureShell() {
        if (state.shell) return state.shell;
        installStyles();
        const canUseFrappe = Boolean(
            window.frappe
            && frappe.ui
            && typeof frappe.ui.Dialog === "function"
            && typeof frappe.get_modal === "function"
        );
        state.shell = canUseFrappe ? (createFrappeShell() || createLocalShell()) : createLocalShell();
        const shell = state.shell;
        shell.root.addEventListener("click", (event) => {
            const button = event.target && event.target.closest
                ? event.target.closest(".dco-recalculate-plan")
                : null;
            if (!button || !shell.root.contains(button)) return;
            if (button.disabled || button.getAttribute("aria-busy") === "true" || (state.frm && state.frm.__almdinaRecalculateInflight)) {
                event.preventDefault();
                event.stopPropagation();
                return;
            }
            button.setAttribute("aria-busy", "true");
        }, true);
        return shell;
    }

    function editorInDialog() {
        const fields = state.shell && state.shell.fields;
        if (!fields || !fields.children) return null;
        return [...fields.children].find((child) => (
            child.classList && child.classList.contains("dco-plan-settings-editor")
        )) || null;
    }

    function releaseEditor(frm) {
        const editor = editorInDialog();
        const slot = settingsSlot(frm || state.frm);
        if (!editor || !slot) return editor;
        const footer = state.shell && state.shell.footer;
        const recalc = footer && [...footer.children].find((child) => (
            child.getAttribute && child.getAttribute("data-role") === "recalc"
        ));
        const home = editor.querySelector(".dco-plan-settings-editor__action-bar")
            || editor.querySelector(".dco-plan-settings-editor__footer");
        if (recalc && home && recalc.parentNode !== home) home.appendChild(recalc);
        if (editor.parentNode !== slot) slot.prepend(editor);
        return editor;
    }

    function placeRecalc(editor, footer) {
        if (!editor || !footer) return;
        const slot = editor.querySelector("[data-role='recalc']")
            || footer.querySelector("[data-role='recalc']");
        footer.querySelectorAll("[data-role='recalc']").forEach((node) => {
            if (node !== slot) node.remove();
        });
        if (slot && slot.parentNode !== footer) footer.appendChild(slot);
    }

    function clearReadRows(fields) {
        [...fields.children].forEach((child) => {
            if (!child.classList.contains("dco-plan-settings-editor")) child.remove();
        });
    }

    function renderRead(frm, shell) {
        releaseEditor(frm);
        clearReadRows(shell.fields);
        const summary = window.AlmdinaPlanSettingsSummaryUX;
        const presentation = summary && typeof summary.readPresentation === "function"
            ? summary.readPresentation(frm)
            : null;
        const rows = presentation && presentation.rows ? presentation.rows : [];
        rows.forEach((row) => {
            const item = document.createElement("div");
            item.className = "dco-plan-settings-dialog__row";
            item.setAttribute("data-fieldname", row.fieldname || "");
            const label = document.createElement("span");
            label.className = "dco-plan-settings-dialog__label";
            label.textContent = row.label || "";
            const value = document.createElement("span");
            value.className = "dco-plan-settings-dialog__value";
            value.textContent = `${row.value || ""}${row.suffix ? ` ${row.suffix}` : ""}`;
            item.append(label, value);
            shell.fields.appendChild(item);
        });
        if (presentation && presentation.note) {
            const note = document.createElement("p");
            note.className = "dco-plan-settings-dialog__note";
            note.textContent = presentation.note;
            shell.fields.appendChild(note);
        }
    }

    function renderEdit(frm, shell) {
        clearReadRows(shell.fields);
        const slot = settingsSlot(frm);
        const editor = (slot && [...slot.children].find((child) => child.classList.contains("dco-plan-settings-editor")))
            || editorInDialog();
        if (editor && editor.parentNode !== shell.fields) shell.fields.appendChild(editor);
        placeRecalc(editor, shell.footer);
        const controls = window.AlmdinaPlanControlsUX;
        if (controls && typeof controls.syncRecalculateButton === "function") {
            controls.syncRecalculateButton(frm);
        }
    }

    function render(frm) {
        const shell = ensureShell();
        const source = sourceLabel(frm);
        if (state.source && state.source !== source) shell.status.textContent = "";
        state.source = source;
        shell.source.textContent = source;
        shell.close.textContent = translate("Close");
        if (shell.title && shell.title.classList && !shell.title.classList.contains("modal-title")) {
            shell.title.textContent = translate("Cutting settings");
        }
        if (isPlanEditing(frm)) renderEdit(frm, shell);
        else renderRead(frm, shell);
        fitViewport(shell);
    }

    function focusOpener() {
        const opener = state.opener;
        if (opener && typeof opener.focus === "function" && document.contains(opener)) opener.focus();
    }

    function open(frm) {
        if (!frm || !isPhone(formRoot(frm))) return false;
        state.frm = frm;
        state.opener = document.activeElement && document.activeElement.classList
            && document.activeElement.classList.contains("dco-plan-settings-dialog-btn")
            ? document.activeElement
            : ensureButton(frm);
        state.scroll = captureScroll();
        state.open = true;
        render(frm);
        ensureShell().show();
        return true;
    }

    function closeDialog() {
        if (!state.open && !(state.shell && state.shell.root && state.shell.root.hidden === false)) return false;
        const frm = state.frm;
        state.open = false;
        releaseEditor(frm);
        restoreScroll(state.scroll);
        if (state.shell) state.shell.hide();
        document.body.classList.remove("dco-plan-settings-dialog-open");
        focusOpener();
        return true;
    }

    function sync(frm) {
        if (!frm || frm.doctype !== "Door Cutting Order") return false;
        state.frm = frm;
        installStyles();
        const root = formRoot(frm);
        const phone = Boolean(root && isPhone(root));
        if (root && root.classList) root.classList.toggle("dco-plan-settings-phone", phone);
        const slot = settingsSlot(frm);
        if (slot) slot.inert = phone && !state.open;
        if (!phone) {
            if (state.open) closeDialog();
            else releaseEditor(frm);
            removeButtons(frm);
            return false;
        }
        ensureButton(frm);
        if (state.open) render(frm);
        return true;
    }

    function editingHost(frm) {
        if (!state.open || !isPlanEditing(frm) || !state.shell || !window.jQuery) return null;
        return window.jQuery(state.shell.fields);
    }

    function noteRecalculation(frm, ok) {
        if (!state.open || !state.shell) return;
        const button = state.shell.footer.querySelector(".dco-recalculate-plan");
        if (button) button.removeAttribute("aria-busy");
        const previews = window.AlmdinaPlanPreviewSession;
        const snapshot = !ok && previews && typeof previews.snapshot === "function"
            ? previews.snapshot(frm)
            : null;
        const failure = snapshot && snapshot.error
            ? translate(snapshot.error)
            : translate("The cutting plan was not updated.");
        state.shell.status.textContent = ok ? translate(SUCCESS_MESSAGE) : failure;
        const controls = window.AlmdinaPlanControlsUX;
        if (controls && typeof controls.syncRecalculateButton === "function") {
            controls.syncRecalculateButton(frm);
        }
    }

    function bindGlobal() {
        if (state.bound || typeof window === "undefined") return;
        state.bound = true;
        window.addEventListener("resize", () => {
            if (window.cur_frm) sync(window.cur_frm);
            if (state.open) fitViewport(state.shell);
        });
        if (window.visualViewport && typeof window.visualViewport.addEventListener === "function") {
            window.visualViewport.addEventListener("resize", () => {
                if (state.open) fitViewport(state.shell);
            });
        }
        [
            "almdina:plan-workspace-updated",
            "almdina:plan-selection-changed",
            "almdina:plan-preview-updated",
            "almdina:permissions-updated",
        ].forEach((eventName) => {
            window.addEventListener(eventName, () => {
                if (window.cur_frm && window.cur_frm.doctype === "Door Cutting Order") sync(window.cur_frm);
            });
        });
    }

    bindGlobal();

    window.AlmdinaPlanSettingsDialogUX = Object.freeze({
        sync,
        open,
        close: closeDialog,
        isOpen: () => state.open,
        editingHost,
        releaseEditor,
        noteRecalculation,
    });
})();
