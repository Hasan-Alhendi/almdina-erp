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
                text = text.split(`{${index}}`).join(String(value));
            });
        }
        return text;
    }

    const MODULE_VERSION = 10;
    const existingApi = window.AlmdinaCostPageLayoutUX;
    if (existingApi && Number(existingApi.version || 0) >= MODULE_VERSION) return;

    const STYLE_ID = "dco-cost-page-layout-ux-v9";
    const LEGACY_STYLE_IDS = [
        "dco-cost-page-layout-ux-v1",
        "dco-cost-page-layout-ux-v2",
        "dco-cost-page-layout-ux-v3",
        "dco-cost-page-layout-ux-v4",
        "dco-cost-page-layout-ux-v5",
        "dco-cost-page-layout-ux-v6",
        "dco-cost-page-layout-ux-v7",
        "dco-cost-page-layout-ux-v8",
    ];
    const COST_API_FLAG = "__almdinaCostPageLayoutUX";
    const INTERNAL_REPORT_CLASS = "dco-secure-print-internal-cost-report";

    function costWrapper(frm) {
        const field = frm && frm.fields_dict && frm.fields_dict.order_cost_invoice_html;
        return field && field.$wrapper ? field.$wrapper : $();
    }

    function sectionByTitle(wrapper, title) {
        return wrapper.find(".dco-cost-section").filter(function matchSection() {
            const heading = $(this).children(".dco-cost-section-title").find("h4").first();
            return heading.length && heading.text().trim() === title;
        }).first();
    }

    function installStyles() {
        LEGACY_STYLE_IDS.forEach(id => {
            const legacy = document.getElementById(id);
            if (legacy) legacy.remove();
        });
        if (document.getElementById(STYLE_ID)) return;
        const style = document.createElement("style");
        style.id = STYLE_ID;
        style.textContent = `
            .${INTERNAL_REPORT_CLASS}{display:none!important}
            .dco-cost-actions-bar:empty{display:none!important}
            .dco-cost-invoice-section>.dco-cost-section-title{align-items:center;gap:14px}
            .dco-cost-invoice-heading{display:grid;gap:3px;min-width:0;flex:1}
            .dco-cost-invoice-heading>h4{margin:0}
            .dco-cost-invoice-heading>span{display:block;max-width:100%;text-align:start}
            .dco-cost-invoice-actions{display:flex;align-items:center;justify-content:flex-start;gap:7px;flex:0 0 auto;margin-inline-start:auto}
            .dco-cost-invoice-actions .btn{width:auto!important;min-height:32px;padding:6px 12px;border-radius:9px;font-size:11px;font-weight:850;white-space:nowrap;box-shadow:none}
            .dco-cost-invoice-actions .btn.dco-page-action-with-icon{display:inline-flex;align-items:center;justify-content:center;gap:6px}
            .dco-cost-invoice-actions .dco-page-action-icon{display:inline-flex;flex:0 0 auto;align-items:center;justify-content:center;width:14px;height:14px;color:inherit;line-height:0}
            .dco-cost-invoice-actions .dco-page-action-icon svg,
            .dco-cost-invoice-actions .dco-page-action-icon .icon{display:block;width:14px;height:14px;color:inherit;stroke:currentColor;fill:none}
            .dco-cost-invoice-actions .dco-page-action-icon[data-dco-action-icon="whatsapp"] svg{stroke:none;fill:currentColor}
            .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice{color:#ffffff;background:#000000;border-color:#000000;-webkit-text-fill-color:#ffffff;box-shadow:none}
            .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice .dco-page-action-label,
            .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice .dco-page-action-icon,
            .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice .dco-page-action-icon svg{color:#ffffff;-webkit-text-fill-color:#ffffff}
            .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice:hover:not(:disabled),
            .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice:focus-visible:not(:disabled),
            .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice:active:not(:disabled){color:#ffffff;background:#1a1a1a;border-color:#1a1a1a;-webkit-text-fill-color:#ffffff;box-shadow:none}
            .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice:active:not(:disabled),
            .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice:active:not(:disabled) .dco-page-action-label,
            .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice:active:not(:disabled) .dco-page-action-icon,
            .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice:active:not(:disabled) .dco-page-action-icon svg{color:#ffffff !important;-webkit-text-fill-color:#ffffff !important}
            .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice:active:not(:disabled){background:#1a1a1a !important;background-color:#1a1a1a !important;border-color:#1a1a1a !important}
            .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice:focus-visible:not(:disabled){outline:none;box-shadow:0 0 0 2px #ffffff,0 0 0 4px #000000}
            .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice:disabled,
            .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice.disabled,
            .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice:disabled .dco-page-action-label,
            .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice.disabled .dco-page-action-label,
            .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice:disabled .dco-page-action-icon,
            .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice.disabled .dco-page-action-icon,
            .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice:disabled .dco-page-action-icon svg,
            .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice.disabled .dco-page-action-icon svg{color:#ffffff;-webkit-text-fill-color:#ffffff}
            .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice:disabled,
            .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice.disabled{background:#262626;border-color:#3a3a3a;opacity:1;box-shadow:none}
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice{color:#167a42;background:#e8f6ed;border-color:color-mix(in srgb,#167a42 24%,#e8f6ed);-webkit-text-fill-color:#167a42}
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice .dco-page-action-label,
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice .dco-page-action-icon,
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice .dco-page-action-icon svg{color:#167a42;-webkit-text-fill-color:#167a42}
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:hover:not(:disabled),
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:focus-visible:not(:disabled),
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:active:not(:disabled),
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:hover:not(:disabled) .dco-page-action-label,
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:focus-visible:not(:disabled) .dco-page-action-label,
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:active:not(:disabled) .dco-page-action-label,
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:hover:not(:disabled) .dco-page-action-icon,
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:focus-visible:not(:disabled) .dco-page-action-icon,
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:active:not(:disabled) .dco-page-action-icon,
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:hover:not(:disabled) .dco-page-action-icon svg,
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:focus-visible:not(:disabled) .dco-page-action-icon svg,
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:active:not(:disabled) .dco-page-action-icon svg{color:#167a42;-webkit-text-fill-color:#167a42}
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:hover:not(:disabled),
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:focus-visible:not(:disabled),
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:active:not(:disabled){background:color-mix(in srgb,#167a42 14%,#e8f6ed);border-color:color-mix(in srgb,#167a42 36%,#e8f6ed);outline:none;box-shadow:0 0 0 3px color-mix(in srgb,#167a42 18%,transparent)}
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:active:not(:disabled),
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:active:not(:disabled) .dco-page-action-label,
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:active:not(:disabled) .dco-page-action-icon,
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:active:not(:disabled) .dco-page-action-icon svg{color:#167a42 !important;-webkit-text-fill-color:#167a42 !important}
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:active:not(:disabled){background:color-mix(in srgb,#167a42 14%,#e8f6ed) !important;background-color:color-mix(in srgb,#167a42 14%,#e8f6ed) !important;border-color:color-mix(in srgb,#167a42 36%,#e8f6ed) !important}
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:disabled,
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice.disabled,
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:disabled .dco-page-action-label,
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice.disabled .dco-page-action-label,
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:disabled .dco-page-action-icon,
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice.disabled .dco-page-action-icon,
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:disabled .dco-page-action-icon svg,
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice.disabled .dco-page-action-icon svg{color:color-mix(in srgb,#167a42 55%,#98a2b3);-webkit-text-fill-color:color-mix(in srgb,#167a42 55%,#98a2b3)}
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:disabled,
            .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice.disabled{background:color-mix(in srgb,#e8f6ed 70%,var(--alm-card,#fff));border-color:color-mix(in srgb,#167a42 14%,var(--alm-card-border,#e4e8ee));opacity:0.72;box-shadow:none}
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice,
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice .dco-page-action-label,
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice .dco-page-action-icon,
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice .dco-page-action-icon svg{color:#4ade80;-webkit-text-fill-color:#4ade80}
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice{background:rgba(22,122,66,0.18);border-color:rgba(74,222,128,0.28)}
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:hover:not(:disabled),
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:focus-visible:not(:disabled),
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:active:not(:disabled),
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:hover:not(:disabled) .dco-page-action-label,
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:focus-visible:not(:disabled) .dco-page-action-label,
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:active:not(:disabled) .dco-page-action-label,
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:hover:not(:disabled) .dco-page-action-icon,
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:focus-visible:not(:disabled) .dco-page-action-icon,
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:active:not(:disabled) .dco-page-action-icon,
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:hover:not(:disabled) .dco-page-action-icon svg,
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:focus-visible:not(:disabled) .dco-page-action-icon svg,
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:active:not(:disabled) .dco-page-action-icon svg{color:#4ade80;-webkit-text-fill-color:#4ade80}
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:hover:not(:disabled),
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:focus-visible:not(:disabled),
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:active:not(:disabled){background:rgba(22,122,66,0.28);border-color:rgba(74,222,128,0.4);box-shadow:0 0 0 3px rgba(74,222,128,0.18)}
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:active:not(:disabled),
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:active:not(:disabled) .dco-page-action-label,
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:active:not(:disabled) .dco-page-action-icon,
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:active:not(:disabled) .dco-page-action-icon svg{color:#4ade80 !important;-webkit-text-fill-color:#4ade80 !important}
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.dco-whatsapp-send-invoice:active:not(:disabled){background:rgba(22,122,66,0.28) !important;background-color:rgba(22,122,66,0.28) !important;border-color:rgba(74,222,128,0.4) !important}
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice{color:#ffffff;background:var(--alm-control-surface,#262626);border-color:var(--alm-control-border,#303030);-webkit-text-fill-color:#ffffff}
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice:hover:not(:disabled),
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice:focus-visible:not(:disabled),
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice:active:not(:disabled){color:#ffffff;background:var(--alm-nav-hover,#2a2a2a);border-color:var(--alm-nav-border,#303030);-webkit-text-fill-color:#ffffff}
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice:active:not(:disabled),
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice:active:not(:disabled) .dco-page-action-label,
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice:active:not(:disabled) .dco-page-action-icon,
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice:active:not(:disabled) .dco-page-action-icon svg{color:#ffffff !important;-webkit-text-fill-color:#ffffff !important}
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice:active:not(:disabled){background:var(--alm-nav-hover,#2a2a2a) !important;background-color:var(--alm-nav-hover,#2a2a2a) !important;border-color:var(--alm-nav-border,#303030) !important}
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice:focus-visible:not(:disabled){box-shadow:0 0 0 2px #ffffff,0 0 0 4px var(--alm-control-border,#303030)}
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice:disabled,
            [data-theme="dark"] .dco-cost-invoice-actions.almdina-ui .btn.alm-btn-primary.dco-secure-print-customer-invoice.disabled{color:#ffffff;background:var(--alm-canvas,#171717);border-color:var(--alm-control-border,#303030);-webkit-text-fill-color:#ffffff;opacity:1}
            .dco-cost-measurements-section>.dco-cost-section-title{cursor:default}
            .dco-cost-measurements-section.is-collapsed>:not(.dco-cost-section-title){display:none!important}
            .dco-cost-measurements-title{display:flex;align-items:center;justify-content:space-between;gap:12px;overflow:hidden}
            .dco-cost-measurements-title-main{display:flex;align-items:center;gap:8px;min-width:max-content;flex:0 0 auto;white-space:nowrap;isolation:isolate}
            .dco-cost-measurements-title-main h4{margin:0;white-space:nowrap;flex:0 0 auto;position:relative;z-index:1}
            .dco-cost-measurements-section>.dco-cost-measurements-title>span{min-width:0;flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
            .dco-cost-measurements-toggle{appearance:none!important;-webkit-appearance:none!important;display:inline-grid!important;place-items:center!important;width:26px!important;height:26px!important;min-width:26px!important;max-width:26px!important;min-height:26px!important;max-height:26px!important;flex:0 0 26px!important;padding:0!important;margin:0!important;overflow:hidden!important;position:relative!important;border:1px solid var(--border-color,#dfe4e8)!important;border-radius:7px!important;background:var(--card-bg,#fff)!important;color:var(--text-muted,#66727d)!important;cursor:pointer!important;font-size:0!important;line-height:0!important;text-indent:0!important;white-space:nowrap!important;box-shadow:none!important;user-select:none!important;transition:background-color .15s ease,border-color .15s ease,color .15s ease,transform .16s ease}
            .dco-cost-measurements-toggle::before{content:"⌄"!important;display:block!important;position:static!important;width:auto!important;height:auto!important;font-size:17px!important;line-height:1!important;font-family:inherit!important;color:inherit!important;transform:rotate(0deg);transition:transform .16s ease}
            .dco-cost-measurements-toggle::after{content:none!important;display:none!important}
            .dco-cost-measurements-toggle[aria-expanded="true"]::before{transform:rotate(180deg)}
            .dco-cost-measurements-toggle:hover{background:var(--subtle-fg,#f3f5f7)!important;color:var(--text-color,#26313b)!important}
            .dco-cost-measurements-toggle:focus-visible{outline:2px solid var(--alm-primary,#172033)!important;outline-offset:2px!important}
            .dco-cost-settings-section.is-collapsed>.dco-cost-settings-content{display:none!important}
            .dco-cost-settings-title{cursor:default}
            .dco-cost-settings-title-main{display:flex;align-items:center;gap:8px;min-width:max-content}
            .dco-cost-settings-title-main h4{margin:0}
            .dco-cost-settings-toggle{appearance:none;-webkit-appearance:none;display:inline-grid;place-items:center;width:26px;height:26px;min-width:26px;padding:0;border:1px solid var(--border-color,#dfe4e8);border-radius:7px;background:var(--card-bg,#fff);color:var(--text-muted,#66727d);cursor:pointer;font-size:0}
            .dco-cost-settings-toggle::before{content:"⌄";font-size:17px;line-height:1;transition:transform .16s ease}
            .dco-cost-settings-toggle[aria-expanded="true"]::before{transform:rotate(180deg)}
            .dco-cost-settings-content{padding:12px}
            .dco-cost-settings-basic{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
            .dco-cost-settings-basic>.form-group{margin:0!important;padding:10px;border:1px solid var(--border-color,#e1e6ea);border-radius:11px;background:var(--subtle-fg,#f8fafc)}
            .dco-cost-settings-special{display:grid;gap:12px;margin-top:12px}
            .dco-cost-settings-special>.dco-cost-section{margin:0!important;box-shadow:none!important}
            .dco-cost-settings-offcut:empty{display:none}
            .dco-cost-settings-offcut{margin-top:12px}
            .dco-cost-settings-offcut>.dco-cost-offcut-assignment{margin:0!important;box-shadow:none!important}
            .dco-cost-settings-basic>.dco-offcut-price-section{margin:0!important;box-shadow:none!important}
            @media(max-width:760px){.dco-cost-settings-basic{grid-template-columns:1fr}}

                .dco-cost-invoice-section>.dco-cost-section-title{display:flex!important;flex-direction:row!important;align-items:center!important}
                .dco-cost-invoice-actions{margin-inline-start:0}
                .dco-cost-invoice-actions .btn{padding:6px 9px;font-size:10px}
                .dco-cost-measurements-title{display:flex!important;flex-direction:row!important;align-items:center!important}
            }
        `;
        document.head.appendChild(style);
    }

    function documentIdentity(frm) {
        const context = window.AlmdinaDocumentContext;
        if (context && typeof context.formIdentity === "function") return context.formIdentity(frm);
        return `${frm && frm.doctype || ""}::${frm && frm.doc && frm.doc.name || "__new__"}`;
    }

    function uiState(frm) {
        const identity = documentIdentity(frm);
        const current = frm.__almdina_cost_page_ui_state;
        if (!current || current.identity !== identity) {
            frm.__almdina_cost_page_ui_state = {
                identity,
                measurementsExpanded: false,
                settingsExpanded: false,
            };
        }
        return frm.__almdina_cost_page_ui_state;
    }

    function measurementExpanded(frm) {
        return Boolean(uiState(frm).measurementsExpanded);
    }

    function costSettingsExpanded(frm) {
        return Boolean(uiState(frm).settingsExpanded);
    }

    function revealSettings(frm) {
        if (!frm) return false;
        uiState(frm).settingsExpanded = true;
        return enhance(frm);
    }

    function applyMeasurementState(frm, section, control) {
        const expanded = measurementExpanded(frm);
        section.toggleClass("is-collapsed", !expanded);
        control
            .removeAttr("aria-label")
            .attr("aria-expanded", expanded ? "true" : "false");
    }

    function toggleMeasurements(frm, section, control) {
        uiState(frm).measurementsExpanded = !measurementExpanded(frm);
        applyMeasurementState(frm, section, control);
    }

    function measurementHeadingId(frm) {
        const raw = String((frm && frm.doc && frm.doc.name) || "current");
        const token = raw.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "current";
        return `dco-cost-measurements-heading-${token}`;
    }

    function ensureMeasurementToggle(frm) {
        const wrapper = costWrapper(frm);
        if (!wrapper.length) return false;
        const section = sectionByTitle(wrapper, translate("Order measurement table"));
        if (!section.length) return false;

        section.addClass("dco-cost-measurements-section");
        const header = section.children(".dco-cost-section-title").first();
        if (!header.length) return false;
        header.addClass("dco-cost-measurements-title");

        let main = header.children(".dco-cost-measurements-title-main").first();
        if (!main.length) {
            main = $('<div class="dco-cost-measurements-title-main"></div>');
            const heading = header.children("h4").first();
            if (heading.length) {
                heading.before(main);
                main.append(heading);
            } else {
                header.prepend(main);
            }
        }

        const heading = main.children("h4").first();
        const headingId = measurementHeadingId(frm);
        if (heading.length) heading.attr("id", headingId);

        let control = main.children(".dco-cost-measurements-toggle").first();
        if (!control.length || !control.is("button")) {
            const replacement = $('<button type="button" class="dco-cost-measurements-toggle"></button>');
            if (control.length) control.replaceWith(replacement);
            else main.prepend(replacement);
            control = replacement;
        }

        // The control must stay physically empty. Its accessible name comes from
        // the visible heading via aria-labelledby, so no hidden Arabic text can
        // ever leak into the 26px toggle when Frappe/global CSS changes.
        control
            .empty()
            .removeAttr("aria-label title role tabindex")
            .attr("type", "button")
            .attr("aria-labelledby", headingId)
            .off("click.almdinaCostMeasurements")
            .on("click.almdinaCostMeasurements", event => {
                event.preventDefault();
                event.stopPropagation();
                toggleMeasurements(frm, section, control);
            });

        applyMeasurementState(frm, section, control);
        return true;
    }

    function costSettingFields(frm) {
        return ["board_rate_usd", "cutting_cost_per_board_usd"]
            .map(fieldname => frm && frm.fields_dict && frm.fields_dict[fieldname])
            .filter(Boolean);
    }

    function ensureCostSettingsAccordion(frm) {
        const wrapper = costWrapper(frm);
        const shell = wrapper.find(".dco-cost-shell").first();
        if (!shell.length) return false;

        const pricingSections = shell.children(".dco-cost-section").filter(function () {
            const title = $(this).children(".dco-cost-section-title").find("h4").first().text().trim();
            return title === translate("Special door pricing")
                || title === translate("Clipped-corner and L-shaped edge pricing");
        });
        const hasBasicSettings = costSettingFields(frm).length > 0;
        if (!pricingSections.length && !hasBasicSettings) return false;

        let section = shell.children(".dco-cost-settings-section").first();
        if (!section.length) {
            section = $(`
                <section class="dco-cost-section dco-cost-settings-section">
                    <div class="dco-cost-section-title dco-cost-settings-title">
                        <div class="dco-cost-settings-title-main">
                            <button type="button" class="dco-cost-settings-toggle"></button>
                            <h4>${translate("Cost settings")}</h4>
                        </div>
                        <span>${translate("Base prices and special door pricing")}</span>
                    </div>
                    <div class="dco-cost-settings-content">
                        <div class="dco-cost-settings-basic"></div>
                        <div class="dco-cost-settings-special"></div>
                        <div class="dco-cost-settings-offcut"></div>
                    </div>
                </section>
            `);
            const measurement = shell.children(".dco-cost-measurements-section").first();
            if (measurement.length) section.insertBefore(measurement);
            else shell.prepend(section);
        }

        const header = section.children(".dco-cost-settings-title").first();
        const control = header.find(".dco-cost-settings-toggle").first();
        const state = costSettingsExpanded(frm);
        section.toggleClass("is-collapsed", !state);
        control.attr({
            type: "button",
            "aria-expanded": state ? "true" : "false",
            "aria-label": translate("Cost settings"),
        }).off("click.almdinaCostSettings").on("click.almdinaCostSettings", event => {
            event.preventDefault();
            uiState(frm).settingsExpanded = !costSettingsExpanded(frm);
            ensureCostSettingsAccordion(frm);
        });

        const basic = section.find(".dco-cost-settings-basic").first();
        costSettingFields(frm).forEach(field => {
            const wrapper = field.$wrapper;
            const group = wrapper && wrapper.closest(".form-group");
            const node = group && group.length ? group : wrapper;
            if (node && node.length) basic.append(node);
        });
        const offcutSlot = section.find(".dco-cost-settings-offcut").first();
        shell.children(".dco-offcut-price-section").each(function () {
            offcutSlot.append(this);
        });
        pricingSections.each(function () {
            section.find(".dco-cost-settings-special").first().append(this);
        });
        return true;
    }

    function moveInvoiceActions(frm) {
        const wrapper = costWrapper(frm);
        if (!wrapper.length) return false;
        const section = wrapper.find(".dco-cost-invoice-section").first();
        const header = section.children(".dco-cost-section-title").first();
        if (!header.length) return false;

        let heading = header.children(".dco-cost-invoice-heading").first();
        if (!heading.length) {
            heading = $('<div class="dco-cost-invoice-heading"></div>');
            const title = header.children("h4").first();
            const subtitle = header.children("span").first();
            header.prepend(heading);
            if (title.length) heading.append(title);
            if (subtitle.length) heading.append(subtitle);
        }

        let actions = wrapper.find(".dco-cost-actions").first();
        if (!actions.length) {
            actions = $('<div class="dco-cost-actions"></div>');
        }
        actions.addClass("dco-cost-invoice-actions");
        header.append(actions);
        wrapper.find(".dco-cost-actions-bar").each(function removeEmptyBar() {
            if (!$(this).find(".dco-cost-actions").length) $(this).remove();
        });
        return true;
    }

    function renderOffcutAssignment(frm) {
        const offcut = window.AlmdinaCostOffcutAssignmentUX;
        return Boolean(offcut && typeof offcut.render === "function" && offcut.render(frm));
    }

    function enhance(frm) {
        if (!frm) return false;
        installStyles();
        const measurementReady = ensureMeasurementToggle(frm);
        const settingsReady = ensureCostSettingsAccordion(frm);
        const offcutReady = renderOffcutAssignment(frm);
        const actionsReady = moveInvoiceActions(frm);
        return measurementReady || settingsReady || offcutReady || actionsReady;
    }

    function wrapCostPresenter() {
        const original = window.AlmdinaOrderCostUX;
        if (!original || original[COST_API_FLAG] || typeof original.render !== "function") return false;

        const enhanced = {
            ...original,
            [COST_API_FLAG]: true,
            render(frm) {
                const result = original.render(frm);
                enhance(frm);
                requestAnimationFrame(() => enhance(frm));
                return result;
            },
        };
        if (typeof original.refreshInvoiceSection === "function") {
            enhanced.refreshInvoiceSection = function refreshInvoiceSection(frm) {
                const result = original.refreshInvoiceSection(frm);
                enhance(frm);
                requestAnimationFrame(() => enhance(frm));
                return result;
            };
        }
        window.AlmdinaOrderCostUX = Object.freeze(enhanced);
        return true;
    }

    function install(frm) {
        wrapCostPresenter();
        if (!frm) return false;
        enhance(frm);
        requestAnimationFrame(() => enhance(frm));
        return true;
    }

    frappe.ui.form.on("Door Cutting Order", {
        onload_post_render(frm) { install(frm); },
        refresh(frm) { install(frm); },
        almdina_edit_session_changed(frm) { enhance(frm); },
    });

    wrapCostPresenter();
    const current = window.cur_frm;
    if (current && current.doctype === "Door Cutting Order") {
        requestAnimationFrame(() => install(current));
    }

    window.AlmdinaCostPageLayoutUX = Object.freeze({
        version: MODULE_VERSION,
        enhance,
        install,
        revealSettings,
    });
})();
