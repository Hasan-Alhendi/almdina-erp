(() => {
    "use strict";

    if (window.AlmdinaPlanContentStyles) return;

    const STYLE_ID = "dco-plan-content-layout-css-v28";
    const LEGACY_STYLE_IDS = [
        "dco-plan-content-layout-css-v8",
        "dco-plan-content-layout-css-v9",
        "dco-plan-content-layout-css-v10",
        "dco-plan-content-layout-css-v11",
        "dco-plan-content-layout-css-v12",
        "dco-plan-content-layout-css-v13",
        "dco-plan-content-layout-css-v14",
        "dco-plan-content-layout-css-v15",
        "dco-plan-content-layout-css-v16",
        "dco-plan-content-layout-css-v17",
        "dco-plan-content-layout-css-v18",
        "dco-plan-content-layout-css-v19",
        "dco-plan-content-layout-css-v20",
        "dco-plan-content-layout-css-v21",
        "dco-plan-content-layout-css-v22",
        "dco-plan-content-layout-css-v23",
        "dco-plan-content-layout-css-v24",
        "dco-plan-content-layout-css-v25",
        "dco-plan-content-layout-css-v26",
        "dco-plan-content-layout-css-v27",
    ];
    const DOUBLE_EDGE_MARK_COLOR = (
        window.AlmdinaEdgeDisplay && window.AlmdinaEdgeDisplay.DOUBLE_EDGE_MARK_COLOR
    ) || "#FF8000";
    const CSS_TEXT = `
        .dco-operator-form .dco-plan-settings-readonly[data-almdina-plan-settings-summary-owner="stable"],
        .dco-operator-form .dco-plan-section-card.dco-layout-card > .section-head,
        .dco-operator-form .dco-plan-section-card.dco-layout-card > .section-body,
        .dco-operator-form .dco-plan-section-card.dco-layout-card .form-column,
        .dco-operator-form .dco-plan-layout-section > .section-head,
        .dco-operator-form .dco-plan-layout-section > .section-body,
        .dco-operator-form .form-section:has([data-fieldname="cutting_plan_html"]) > .section-head,
        .dco-operator-form .form-section:has([data-fieldname="cutting_plan_html"]) > .section-body,
        .dco-operator-form [data-fieldname="cutting_plan_html"],
        .dco-operator-form [data-fieldname="cutting_plan_html"] > .frappe-control,
        .dco-operator-form [data-fieldname="cutting_plan_html"] > .form-group {
            max-width:none !important;
            width:100% !important;
            margin-inline:0 !important;
            box-sizing:border-box !important;
        }
        .dco-operator-form .dco-plan-actions-section.form-section,
        .dco-operator-form .form-section:has([data-fieldname="plan_control_actions"]),
        .dco-operator-form .form-section[data-fieldname="plan_actions_section"] {
            border:none !important;
            border-bottom:none !important;
            margin:0 !important;
            padding:0 !important;
            min-height:0 !important;
        }
        .dco-operator-form .dco-plan-actions-section > .section-head {
            display:none !important;
        }
        .dco-operator-form .dco-plan-actions-section > .section-body,
        .dco-operator-form .form-section[data-fieldname="plan_actions_section"] > .section-body {
            padding:0 !important;
            margin:0 !important;
            min-height:0 !important;
        }
        .dco-operator-form [data-fieldname="plan_control_actions"][data-almdina-plan-bootstrap="1"] {
            display:block !important;
        }
        /* Keep the authorized first System-plan action reachable in read mode. */
        .dco-operator-form .form-section[data-fieldname="plan_actions_section"]:has([data-fieldname="plan_control_actions"][style*="display: none"]):not(:has([data-almdina-plan-bootstrap="1"])),
        .dco-operator-form .dco-plan-actions-section:has([data-fieldname="plan_control_actions"][style*="display: none"]):not(:has([data-almdina-plan-bootstrap="1"])),
        .dco-operator-form .form-section[data-fieldname="plan_actions_section"]:has([data-almdina-workspace-editing="0"][data-fieldname="plan_control_actions"]):not(:has([data-almdina-plan-bootstrap="1"])) {
            display:none !important;
            height:0 !important;
            margin:0 !important;
            padding:0 !important;
            overflow:hidden !important;
        }
        .dco-operator-form .dco-plan-settings-readonly[data-almdina-plan-settings-summary-owner="stable"] {
            display:none !important;
        }
        .dco-operator-form .dco-plan-workspace-settings-slot > .dco-plan-settings-readonly[data-almdina-plan-settings-summary-owner="stable"],
        .dco-operator-form .dco-plan-workspace-settings-slot > .dco-plan-settings-editor {
            display:inline-flex !important;
            flex-wrap:wrap !important;
            align-items:center !important;
            gap:6px !important;
            width:auto !important;
            max-width:100% !important;
            box-sizing:border-box !important;
            margin:0 !important;
            padding:0 !important;
            border:0 !important;
            border-radius:0 !important;
            background:transparent !important;
            box-shadow:none !important;
            overflow:visible !important;
        }
        .dco-operator-form .dco-plan-workspace-settings-slot .dco-plan-settings-editor__field {
            flex:0 0 auto !important;
            min-height:26px !important;
            box-sizing:border-box !important;
        }
        .dco-operator-form .dco-plan-section-card.dco-layout-card.dco-ui-card,
        .dco-operator-form .dco-plan-layout-section.dco-ui-card,
        .dco-operator-form .form-section.dco-ui-card:has([data-fieldname="cutting_plan_html"]) {
            padding:0 !important;
            margin-block:0 var(--dco-section-stack-gap, 8px) !important;
            max-width:none !important;
            width:100% !important;
        }
        /* Workspace chrome owns the section title; hide the Frappe section head duplicate. */
        .dco-operator-form .dco-plan-section-card.dco-layout-card > .section-head,
        .dco-operator-form .dco-plan-layout-section > .section-head,
        .dco-operator-form .form-section:has([data-fieldname="cutting_plan_html"]) > .section-head {
            display:none !important;
            height:0 !important;
            margin:0 !important;
            padding:0 !important;
            border:0 !important;
            overflow:hidden !important;
        }
        .dco-operator-form .dco-plan-section-card.dco-layout-card > .section-body,
        .dco-operator-form .dco-plan-layout-section > .section-body,
        .dco-operator-form .form-section:has([data-fieldname="cutting_plan_html"]) > .section-body {
            padding:4px var(--dco-tab-card-inset-inline, 44px) 8px !important;
            max-width:none !important;
        }
        .dco-plan-actions-section {
            border:0 !important;
            box-shadow:none !important;
            margin-top:-4px !important;
            background:transparent !important;
        }
        .dco-plan-actions-section > .section-body {
            padding-top:0 !important;
        }
        .dco-plan-actions-native {
            width:100% !important;
            max-width:100% !important;
            margin-bottom:0 !important;
        }
        .dco-plan-section-card.dco-layout-card > .section-body,
        .dco-plan-section-card.dco-layout-card .form-column,
        [data-fieldname="cutting_plan_html"],
        [data-fieldname="cutting_plan_html"] > .frappe-control,
        [data-fieldname="cutting_plan_html"] > .form-group,
        [data-fieldname="cutting_plan_html"] .control-input-wrapper {
            width:100% !important;
            max-width:none !important;
            box-sizing:border-box !important;
        }
        [data-fieldname="plan_control_actions"] .dco-plan-calculate-host {
            margin:0 !important;
            padding-block:8px !important;
            padding-inline:var(--dco-tab-card-inset-inline, 44px) !important;
        }
        [data-fieldname="plan_control_actions"] .dco-plan-recalc-action-bar .dco-plan-calculate-host {
            padding:0 !important;
            width:auto !important;
        }
        [data-fieldname="plan_control_actions"] .dco-plan-recalc-action-bar {
            width:100% !important;
            max-width:100% !important;
            box-sizing:border-box !important;
            margin:0 0 6px !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-plan-workspace-chrome {
            width:100% !important;
            max-width:none !important;
            box-sizing:border-box !important;
            gap:6px !important;
            margin:0 0 6px !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-plan-workspace-title-meta {
            display:flex !important;
            flex-wrap:wrap !important;
            align-items:center !important;
            gap:6px 8px !important;
            width:100% !important;
            margin:8px 0 0 !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-plan-workspace-settings-slot {
            display:inline-flex !important;
            flex-wrap:wrap !important;
            align-items:center !important;
            gap:6px !important;
            flex:1 1 auto !important;
            min-width:0 !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-plan-workspace-meta-end {
            display:inline-flex !important;
            flex-wrap:wrap !important;
            align-items:center !important;
            justify-content:flex-end !important;
            gap:6px !important;
            margin-inline-start:auto !important;
            min-width:0 !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-plan-workspace-coverage-slot,
        [data-fieldname="cutting_plan_html"] .dco-plan-workspace-boards-slot,
        [data-fieldname="cutting_plan_html"] .dco-plan-workspace-status-meta {
            display:inline-flex !important;
            flex-wrap:wrap !important;
            align-items:center !important;
            gap:6px !important;
            min-width:0 !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-plan-workspace-coverage-slot:empty {
            display:none !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-plan-workspace-control-row {
            display:flex !important;
            flex-wrap:nowrap !important;
            align-items:center !important;
            gap:8px 12px !important;
            width:100% !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-plan-workspace-control-row > .dco-plan-tabs {
            flex:1 1 auto !important;
            min-width:0 !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-plan-workspace-control-row > .dco-plan-context-actions-host {
            flex:0 0 auto !important;
            width:auto !important;
            margin:0 !important;
        }
        /* The workspace polish sheet sets width:100% on the tab strip and the
           actions host with equal specificity. Whichever tag is injected last
           wins, and a non-shrinking 100% host collapses the tab strip to 0. */
        @media (min-width:901px) {
            .dco-a53-workspace-polish [data-fieldname="cutting_plan_html"] .dco-plan-workspace-control-row > .dco-plan-tabs {
                flex:1 1 auto !important;
                width:auto !important;
                max-width:100% !important;
                min-width:0 !important;
            }
            .dco-a53-workspace-polish [data-fieldname="cutting_plan_html"] .dco-plan-workspace-control-row > .dco-plan-context-actions-host {
                flex:0 1 auto !important;
                width:auto !important;
                max-width:100% !important;
                min-width:0 !important;
            }
            .dco-a53-workspace-polish [data-fieldname="cutting_plan_html"] .dco-plan-workspace-control-row > .dco-plan-context-actions-host > .dco-plan-context-bar {
                width:auto !important;
                max-width:100% !important;
            }
        }
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs,
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs.dco-plan-tabs--underline {
            width:auto !important;
            max-width:100%;
            min-width:0;
            display:flex !important;
            flex-wrap:nowrap !important;
            align-items:stretch !important;
            gap:2px !important;
            overflow-x:auto;
            overflow-y:hidden;
            overscroll-behavior-x:contain;
            padding:0 !important;
            margin:0 !important;
            border:0 !important;
            border-bottom:0 !important;
            border-radius:0;
            background:transparent;
            box-shadow:none;
            box-sizing:border-box !important;
        }
        @media (max-width:900px) {
            [data-fieldname="cutting_plan_html"] .dco-plan-workspace-control-row {
                flex-wrap:wrap !important;
            }
            [data-fieldname="cutting_plan_html"] .dco-plan-workspace-control-row > .dco-plan-tabs,
            [data-fieldname="cutting_plan_html"] .dco-plan-workspace-control-row > .dco-plan-context-actions-host {
                flex:1 1 100% !important;
                width:100% !important;
            }
            [data-fieldname="cutting_plan_html"] .dco-plan-workspace-meta-end {
                margin-inline-start:0 !important;
                width:100% !important;
                justify-content:flex-start !important;
            }
        }
        @media (max-width:720px) {
            [data-fieldname="cutting_plan_html"] .dco-plan-workspace-title-meta {
                gap:4px 6px !important;
                margin:0 !important;
            }
            [data-fieldname="cutting_plan_html"] .dco-plan-workspace-meta-end {
                width:auto !important;
                flex:0 1 auto !important;
            }
            [data-fieldname="cutting_plan_html"] .dco-plan-workspace-status-meta {
                flex:1 1 100% !important;
            }
            [data-fieldname="cutting_plan_html"] .dco-plan-workspace-control-row {
                gap:4px !important;
            }
            [data-fieldname="cutting_plan_html"] .dco-plan-tabs,
            [data-fieldname="cutting_plan_html"] .dco-plan-tabs.dco-plan-tabs--underline {
                flex-direction:row !important;
                flex-wrap:nowrap !important;
                align-items:center !important;
                overflow-x:auto !important;
                overflow-y:hidden !important;
                overscroll-behavior-x:contain !important;
                touch-action:pan-x !important;
                scrollbar-width:none !important;
                max-width:100% !important;
            }
            [data-fieldname="cutting_plan_html"] .dco-plan-tabs .btn {
                flex:0 0 auto !important;
                white-space:nowrap !important;
            }
            [data-fieldname="cutting_plan_html"] .dco-uploaded-plan-mismatch-banner,
            [data-fieldname="cutting_plan_html"] .dco-plan-historical-banner,
            [data-fieldname="cutting_plan_html"] .dco-margin-policy-alert {
                margin-bottom:6px !important;
                padding:8px 10px !important;
            }
        }
        /* Workspace chrome owns the screen title; keep renderer title for print. */
        [data-fieldname="cutting_plan_html"] .dco-cutting-plan > h2,
        [data-fieldname="cutting_plan_html"] .dco-cutting-plan > .dco-plan-header-cards,
        [data-fieldname="cutting_plan_html"] .dco-cutting-plan > .dco-summary-grid,
        [data-fieldname="cutting_plan_html"] .dco-cutting-plan > .dco-piece-groups,
        [data-fieldname="cutting_plan_html"] .dco-cutting-plan > .dco-plan-method-line {
            display:none !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-plan-meta-strip,
        [data-fieldname="cutting_plan_html"] .dco-plan-context-actions-host,
        [data-fieldname="cutting_plan_html"] .dco-plan-tab-content,
        [data-fieldname="cutting_plan_html"] .dco-cutting-plan,
        [data-fieldname="cutting_plan_html"] .dco-extra-addon-legend,
        [data-fieldname="cutting_plan_html"] .dco-edge-band-legend,
        [data-fieldname="cutting_plan_html"] .dco-margin-policy-alert,
        [data-fieldname="cutting_plan_html"] .dco-board-gallery {
            width:100% !important;
            max-width:none !important;
            box-sizing:border-box !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-plan-meta-strip,
        [data-fieldname="cutting_plan_html"] .dco-drawing-guide {
            display:grid !important;
            grid-template-columns:repeat(2, minmax(0, 1fr)) !important;
            gap:6px !important;
            direction:inherit !important;
            margin:0 0 6px !important;
            padding:0 !important;
            border:0 !important;
            background:transparent !important;
            box-shadow:none !important;
            box-sizing:border-box !important;
        }
        /* Screen-only: title + legend symbols share one compact horizontal row.
           Print keeps its own legend markup/CSS outside these card wrappers. */
        [data-fieldname="cutting_plan_html"] .dco-drawing-guide__card {
            display:flex !important;
            flex-direction:row !important;
            flex-wrap:wrap !important;
            align-items:center !important;
            gap:8px 12px !important;
            min-width:0 !important;
            margin:0 !important;
            padding:6px 9px !important;
            border:1px solid var(--alm-card-border,#e4e8ee) !important;
            border-radius:var(--alm-radius-sm, 10px) !important;
            background:var(--alm-card, #fff) !important;
            box-shadow:0 1px 2px rgba(15,23,42,.03) !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-drawing-guide__toggle {
            display:none !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-drawing-guide__title {
            margin:0 !important;
            flex:0 0 auto !important;
            white-space:nowrap !important;
            font-size:11px !important;
            font-weight:800 !important;
            line-height:1.2 !important;
            color:var(--alm-text-strong,#101828) !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-drawing-guide__body {
            display:flex !important;
            flex:1 1 auto !important;
            flex-wrap:wrap !important;
            align-items:center !important;
            gap:6px 12px !important;
            min-width:0 !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-plan-workspace-status-slot {
            display:flex !important;
            flex-wrap:wrap !important;
            align-items:center !important;
            gap:6px !important;
            margin:0 0 6px !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-special-raw-coverage {
            display:inline-flex !important;
            align-items:center !important;
            gap:6px !important;
            max-width:100% !important;
            margin:0 !important;
            padding:4px 9px !important;
            border:1px solid var(--alm-card-border,#e4e8ee) !important;
            border-radius:999px !important;
            background:var(--alm-surface-muted,#f4f6f8) !important;
            color:var(--alm-text-strong,#101828) !important;
            font-size:11px !important;
            font-weight:750 !important;
            line-height:1.3 !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-special-raw-coverage.is-incomplete {
            border-color:color-mix(in srgb, #dc7b72 55%, transparent) !important;
            background:#fff4f2 !important;
            color:#9b2f26 !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-special-raw-coverage__mark {
            font-size:14px !important;
            line-height:1 !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-plan-meta-strip .dco-edge-band-legend,
        [data-fieldname="cutting_plan_html"] .dco-drawing-guide .dco-edge-band-legend,
        [data-fieldname="cutting_plan_html"] .dco-plan-meta-strip .dco-extra-addon-legend,
        [data-fieldname="cutting_plan_html"] .dco-drawing-guide .dco-extra-addon-legend {
            flex:1 1 auto !important;
            margin:0 !important;
            min-width:0 !important;
            padding:0 !important;
            border:0 !important;
            background:transparent !important;
        }
        @media (max-width:720px) {
            [data-fieldname="cutting_plan_html"] .dco-plan-meta-strip,
            [data-fieldname="cutting_plan_html"] .dco-drawing-guide {
                grid-template-columns:minmax(0, 1fr) !important;
            }
        }
        [data-fieldname="cutting_plan_html"] .dco-edge-band-legend {
            display:flex !important;
            flex-wrap:wrap !important;
            align-items:center !important;
            gap:8px 14px !important;
            color:var(--alm-text-strong,#101828) !important;
            font-size:11px !important;
            font-weight:700 !important;
            line-height:1.2 !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-edge-band-legend-item {
            display:inline-flex !important;
            align-items:center !important;
            gap:6px !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-extra-addon-legend {
            display:flex !important;
            flex-wrap:wrap !important;
            align-items:center !important;
            gap:8px 14px !important;
            color:var(--alm-text-strong,#101828) !important;
            font-size:11px !important;
            font-weight:700 !important;
            line-height:1.2 !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-extra-addon-legend-item {
            display:inline-flex !important;
            align-items:center !important;
            gap:6px !important;
            white-space:nowrap !important;
            flex:0 0 auto !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-extra-addon-legend-swatch {
            flex:0 0 auto !important;
            display:block !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-extra-addon-legend .dco-extra-addon-text {
            display:inline !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-extra-addon-legend-title {
            color:var(--alm-text-strong,#101828) !important;
            font-weight:900 !important;
            white-space:nowrap !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-addon-cutter-warning__title {
            display:block !important;
            margin:0 0 4px !important;
            font-size:13px !important;
            font-weight:850 !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-addon-cutter-warning__summary {
            margin:0 0 6px !important;
            font-size:12px !important;
            font-weight:650 !important;
            line-height:1.45 !important;
        }
        /* Legend copy only — never retarget in-board .dco-extra-addon-text marks. */
        [data-fieldname="cutting_plan_html"] .dco-extra-addon-legend-item > span:not(.dco-extra-addon-text):not(.dco-extra-addon-legend-swatch) {
            color:var(--alm-text-secondary,#344054) !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-extra-addon-legend .dco-extra-addon-text[data-addon-kind="double"] {
            color:${DOUBLE_EDGE_MARK_COLOR} !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-extra-addon-legend .dco-extra-addon-text[data-addon-kind="full_door_double"] {
            color:var(--alm-accent-success,#10b981) !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs .btn,
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs--underline .btn,
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs .btn:hover,
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs--underline .btn:hover,
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs .btn:focus,
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs--underline .btn:focus,
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs .btn:active,
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs--underline .btn:active,
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs .btn.is-active,
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs--underline .btn.is-active,
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs .btn[aria-selected="true"],
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs--underline .btn[aria-selected="true"] {
            position:relative;
            flex:0 0 auto !important;
            width:auto !important;
            max-width:none !important;
            min-height:36px !important;
            margin:0 !important;
            padding:8px 12px 10px !important;
            white-space:nowrap !important;
            border:0 !important;
            border-top:0 !important;
            border-right:0 !important;
            border-bottom:0 !important;
            border-left:0 !important;
            border-radius:0 !important;
            background:transparent !important;
            background-image:none !important;
            box-shadow:none !important;
            text-decoration:none !important;
            outline:none;
            color:var(--alm-text-subtle, #667085) !important;
            font-weight:650 !important;
            line-height:1.3;
            transition:color .16s ease, font-weight .16s ease;
        }
        /* Kill any second underline/indicator; Content Styles owns one ::after only. */
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs .btn::before,
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs--underline .btn::before {
            content:none !important;
            display:none !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs .btn::after,
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs--underline .btn::after {
            content:"" !important;
            position:absolute !important;
            inset-inline:10px !important;
            bottom:0 !important;
            height:2.5px !important;
            border:0 !important;
            border-radius:999px !important;
            background:transparent !important;
            box-shadow:none !important;
            transition:background-color .16s ease, transform .16s ease;
            transform:scaleX(.55);
            transform-origin:center;
            pointer-events:none !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs .btn:hover:not(:disabled):not(.is-active),
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs--underline .btn:hover:not(:disabled):not(.is-active) {
            color:var(--alm-text-secondary, #344054) !important;
            background:transparent !important;
            border-bottom:0 !important;
            text-decoration:none !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs .btn.is-active,
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs--underline .btn.is-active,
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs .btn[aria-selected="true"],
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs--underline .btn[aria-selected="true"] {
            /* brand-soft-fg stays navy in Light and becomes readable blue in Dark */
            color:var(--alm-brand-soft-fg, #172033) !important;
            background:transparent !important;
            border-bottom:0 !important;
            box-shadow:none !important;
            text-decoration:none !important;
            font-weight:850 !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs .btn.is-active::after,
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs--underline .btn.is-active::after,
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs .btn[aria-selected="true"]::after,
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs--underline .btn[aria-selected="true"]::after {
            background:var(--alm-brand-soft-fg, #172033) !important;
            transform:scaleX(1);
        }
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs .btn:focus-visible,
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs--underline .btn:focus-visible {
            outline:2px solid color-mix(in srgb, var(--alm-accent, #2563eb) 55%, transparent);
            outline-offset:2px;
            border-radius:8px !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs .btn:disabled,
        [data-fieldname="cutting_plan_html"] .dco-plan-tabs--underline .btn:disabled {
            opacity:.45;
            cursor:not-allowed;
        }
        @media (prefers-reduced-motion: reduce) {
            [data-fieldname="cutting_plan_html"] .dco-plan-tabs .btn,
            [data-fieldname="cutting_plan_html"] .dco-plan-tabs .btn::after,
            [data-fieldname="cutting_plan_html"] .dco-plan-tabs--underline .btn,
            [data-fieldname="cutting_plan_html"] .dco-plan-tabs--underline .btn::after {
                transition:none;
            }
        }
        [data-fieldname="cutting_plan_html"] .dco-plan-tab-content > .dco-cutting-plan {
            margin-top:0 !important;
            padding-top:0 !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-special-raw-coverage {
            margin-top:0 !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-addon-cutter-warning {
            display:block !important;
            width:100% !important;
            box-sizing:border-box !important;
            margin:0 0 8px !important;
            padding:10px 12px !important;
            border:1px solid color-mix(in srgb, var(--alm-status-danger-fg, #b91c1c) 35%, transparent) !important;
            border-radius:var(--alm-radius-sm, 10px) !important;
            background:var(--alm-danger-soft, #fff1f2) !important;
            color:var(--alm-status-danger-fg, #b91c1c) !important;
            font-size:12px !important;
            line-height:1.45 !important;
        }
        [data-theme="light"] [data-fieldname="cutting_plan_html"] .dco-addon-cutter-warning {
            border-color:#d9534f !important;
            background:#fff5f5 !important;
            color:#a94442 !important;
        }
        [data-theme="dark"] [data-fieldname="cutting_plan_html"] .dco-addon-cutter-warning {
            border-color:var(--alm-status-danger-border, rgba(248, 113, 113, 0.28)) !important;
            background:var(--alm-danger-soft, rgba(185, 28, 28, 0.18)) !important;
            color:var(--alm-status-danger-fg, #f87171) !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-addon-cutter-warning__items {
            margin:0 !important;
            padding-inline-start:1.2em !important;
            font-size:12px !important;
            line-height:1.5 !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-margin-policy-alert {
            display:flex !important;
            align-items:flex-start !important;
            gap:8px !important;
            direction:inherit !important;
            margin:0 0 6px !important;
            padding:8px 10px !important;
            border:1px solid var(--alm-status-warning-border, rgba(180, 83, 9, 0.24)) !important;
            border-radius:10px !important;
            background:linear-gradient(135deg,var(--alm-warning-bg,#fff7e8),color-mix(in srgb, var(--alm-warning,#b45309) 4%, var(--alm-card,#ffffff))) !important;
            color:var(--alm-status-warning-fg, #b45309) !important;
            box-shadow:none !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-uploaded-plan-mismatch-banner {
            display:flex !important;
            align-items:flex-start !important;
            gap:12px !important;
            direction:inherit !important;
            width:100% !important;
            box-sizing:border-box !important;
            margin:0 0 14px !important;
            padding:14px 16px !important;
            border:2px solid #d9480f !important;
            border-radius:12px !important;
            background:color-mix(in srgb, var(--alm-warning,#b45309) 10%, var(--alm-card,#ffffff)) !important;
            color:#9c2b00 !important;
            box-shadow:0 1px 0 rgba(217,72,15,.14) !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-uploaded-plan-mismatch-banner__icon {
            flex:0 0 auto;
            font-size:22px !important;
            line-height:1.2 !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-uploaded-plan-mismatch-banner__body {
            min-width:0;
            flex:1 1 auto;
        }
        [data-fieldname="cutting_plan_html"] .dco-uploaded-plan-mismatch-banner__title {
            display:block;
            margin:0 0 4px !important;
            font-size:15px !important;
            font-weight:900 !important;
            line-height:1.35 !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-uploaded-plan-mismatch-banner__summary {
            display:block;
            font-size:13px !important;
            font-weight:700 !important;
            line-height:1.6 !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-plan-historical-banner {
            display:flex !important;
            flex-direction:column !important;
            gap:3px !important;
            margin:0 0 12px !important;
            padding:9px 12px !important;
            border:1px solid var(--alm-border,#d7dde4) !important;
            border-radius:9px !important;
            background:var(--alm-muted-bg,#f6f7f8) !important;
            color:var(--alm-text-muted,#59636e) !important;
            box-shadow:none !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-plan-historical-banner__title {
            font-size:13px !important;
            font-weight:700 !important;
            line-height:1.4 !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-plan-historical-banner__summary {
            font-size:12px !important;
            font-weight:400 !important;
            line-height:1.5 !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-margin-policy-alert__icon {
            flex:0 0 auto;
            font-size:16px !important;
            line-height:1.25 !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-margin-policy-alert__body {
            display:flex;
            flex-direction:column;
            gap:4px;
            min-width:0;
            flex:1 1 auto;
        }
        [data-fieldname="cutting_plan_html"] .dco-margin-policy-alert__row {
            display:flex;
            flex-direction:row;
            align-items:center;
            justify-content:space-between;
            gap:10px;
            min-width:0;
        }
        [data-fieldname="cutting_plan_html"] .dco-margin-policy-alert__copy {
            min-width:0;
            flex:1 1 auto;
        }
        [data-fieldname="cutting_plan_html"] .dco-margin-policy-alert__title {
            display:inline;
            margin-left:5px;
            font-size:11.5px !important;
            font-weight:900 !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-margin-policy-alert__summary {
            display:inline;
            font-size:11px !important;
            font-weight:750 !important;
            line-height:1.45 !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-margin-policy-alert__details {
            margin-top:0;
        }
        [data-fieldname="cutting_plan_html"] .dco-margin-policy-alert__note {
            margin:0;
            font-size:10.5px !important;
            font-weight:700 !important;
            line-height:1.45 !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-margin-policy-alert__edges {
            display:flex;
            flex-wrap:nowrap;
            align-items:center;
            gap:5px;
            flex:0 0 auto;
            margin-top:0;
        }
        [data-fieldname="cutting_plan_html"] .dco-margin-policy-alert__edge {
            display:inline-flex;
            align-items:center;
            min-height:22px;
            padding:2px 7px;
            border:1px solid var(--alm-status-warning-border, rgba(180, 83, 9, 0.24));
            border-radius:999px;
            background:color-mix(in srgb, var(--alm-card,#ffffff) 78%, transparent);
            color:var(--alm-status-warning-fg, #b45309);
            font-size:9.5px !important;
            font-weight:850 !important;
            white-space:nowrap;
        }
        [data-fieldname="cutting_plan_html"] .dco-margin-policy-alert__edge.is-zero {
            border-color:var(--alm-warning, #b45309);
            background:color-mix(in srgb, var(--alm-warning,#b45309) 16%, var(--alm-card,#ffffff));
            color:var(--alm-status-warning-fg, #b45309);
        }
        [data-fieldname="cutting_plan_html"] .dco-board-original-edges,
        .dco-board-focus .dco-board-original-edges {
            display:flex;
            flex-wrap:wrap;
            align-items:center;
            gap:1px 6px;
            margin:0 0 2px;
            padding:0;
            direction:inherit;
            line-height:1.15;
            pointer-events:none;
        }
        [data-fieldname="cutting_plan_html"] .dco-board-original-edge,
        .dco-board-focus .dco-board-original-edge {
            position:static;
            color:#8a5a00;
            font-family:var(--alm-font-family-ui);
            font-size:9px;
            font-weight:700;
            line-height:1.15;
            white-space:nowrap;
        }
        [data-fieldname="cutting_plan_html"] .dco-board-original-edge--top,
        [data-fieldname="cutting_plan_html"] .dco-board-original-edge--bottom,
        [data-fieldname="cutting_plan_html"] .dco-board-original-edge--left,
        [data-fieldname="cutting_plan_html"] .dco-board-original-edge--right,
        .dco-board-focus .dco-board-original-edge--top,
        .dco-board-focus .dco-board-original-edge--bottom,
        .dco-board-focus .dco-board-original-edge--left,
        .dco-board-focus .dco-board-original-edge--right {
            position:static;
        }
        [data-fieldname="cutting_plan_html"] .dco-board-gallery {
            display:grid !important;
            grid-template-columns:1fr;
            gap:8px !important;
            width:100%;
            margin:0;
            padding:0;
            align-items:start;
        }
        [data-fieldname="cutting_plan_html"] .dco-cutting-plan[data-board-columns="2"] .dco-board-gallery {
            grid-template-columns:repeat(2,minmax(0,1fr));
        }
        [data-fieldname="cutting_plan_html"] .dco-cutting-plan[data-board-columns="3"] .dco-board-gallery {
            grid-template-columns:repeat(3,minmax(0,1fr));
        }
        [data-fieldname="cutting_plan_html"] .dco-cutting-plan[data-board-columns="4"] .dco-board-gallery {
            grid-template-columns:repeat(4,minmax(0,1fr));
        }
        [data-fieldname="cutting_plan_html"] .dco-cutting-plan[data-board-columns="5"] .dco-board-gallery {
            grid-template-columns:repeat(5,minmax(0,1fr));
        }
        [data-fieldname="cutting_plan_html"] .dco-board-gallery > .dco-sheet-card {
            min-width:0 !important;
            width:100% !important;
            max-width:100% !important;
            margin:0 !important;
            padding:5px !important;
            border:1px solid var(--alm-card-border,#e4e8ee) !important;
            border-radius:var(--alm-radius-card, 12px) !important;
            background:var(--alm-card,#ffffff) !important;
            box-shadow:none !important;
            page-break-inside:avoid;
            break-inside:avoid;
            overflow:hidden;
            transition:border-color .16s ease,box-shadow .16s ease,transform .16s ease;
        }
        [data-fieldname="cutting_plan_html"] .dco-board-gallery > .dco-sheet-card:hover {
            border-color:color-mix(in srgb, var(--alm-primary, #172033) 22%, var(--alm-card-border, #e4e8ee)) !important;
            box-shadow:0 3px 10px rgba(24,36,48,.055) !important;
            transform:translateY(-1px);
        }
        [data-fieldname="cutting_plan_html"] .dco-board-gallery .dco-sheet-title {
            display:grid !important;
            grid-template-columns:auto minmax(0,1fr) auto;
            align-items:center !important;
            gap:5px !important;
            min-height:27px;
            margin:0 0 4px !important;
            padding:0 0 5px !important;
            border-bottom:1px solid var(--alm-card-border,#e4e8ee);
            color:var(--alm-text-strong,#101828) !important;
            font-size:10.5px !important;
            line-height:1.3 !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-board-gallery .dco-sheet-title > :first-child {
            color:var(--alm-text-strong,#101828) !important;
            font-size:11.5px !important;
            font-weight:900 !important;
            white-space:nowrap;
        }
        [data-fieldname="cutting_plan_html"] .dco-board-gallery .dco-sheet-title > :nth-child(2) {
            min-width:0;
            color:var(--alm-text-subtle,#667085) !important;
            font-size:9px !important;
            font-weight:750 !important;
            white-space:nowrap;
            overflow:hidden;
            text-overflow:ellipsis;
        }
        [data-fieldname="cutting_plan_html"] .dco-board-gallery .dco-board-focus-trigger {
            display:inline-flex;
            align-items:center;
            justify-content:center;
            width:28px;
            min-width:28px;
            height:28px;
            min-height:28px;
            padding:0;
            border:1px solid var(--alm-card-border,#e4e8ee);
            border-radius:7px;
            background:var(--alm-surface-muted,#f4f6f8);
            color:var(--alm-text-strong,#101828);
            font-size:9.5px;
            font-weight:850;
            line-height:1;
            cursor:pointer;
        }
        [data-fieldname="cutting_plan_html"] .dco-board-gallery .dco-board-focus-trigger__icon {
            display:inline-flex;
            width:14px;
            height:14px;
            line-height:0;
        }
        [data-fieldname="cutting_plan_html"] .dco-board-gallery .dco-board-focus-trigger__icon svg {
            display:block;
            width:14px;
            height:14px;
            fill:none;
            stroke:currentColor;
            stroke-width:1.8;
            stroke-linecap:round;
            stroke-linejoin:round;
            pointer-events:none;
        }
        [data-fieldname="cutting_plan_html"] .dco-board-gallery .dco-board-focus-trigger:hover,
        [data-fieldname="cutting_plan_html"] .dco-board-gallery .dco-board-focus-trigger:focus-visible {
            border-color:#9caab6;
            background:var(--alm-card,#ffffff);
            outline:none;
            box-shadow:0 0 0 2px rgba(80,105,130,.12);
        }
        [data-fieldname="cutting_plan_html"] .dco-board-gallery .dco-sheet-board {
            width:100% !important;
            height:auto !important;
            max-width:none !important;
            aspect-ratio:var(--dco-board-aspect,1 / 2) !important;
            margin:0 !important;
            background-size:20px 20px !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-cutting-plan[data-board-columns="2"] .dco-board-gallery .dco-sheet-board,
        [data-fieldname="cutting_plan_html"] .dco-cutting-plan[data-board-columns="3"] .dco-board-gallery .dco-sheet-board,
        [data-fieldname="cutting_plan_html"] .dco-cutting-plan[data-board-columns="4"] .dco-board-gallery .dco-sheet-board,
        [data-fieldname="cutting_plan_html"] .dco-cutting-plan[data-board-columns="5"] .dco-board-gallery .dco-sheet-board {
            width:min(100%,var(--dco-board-screen-max-width,100%)) !important;
            margin:0 auto !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-board-gallery .dco-piece {
            padding:1px !important;
            font-size:clamp(7px,.62vw,10px) !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-board-gallery .dco-piece-kind-badge {
            padding:1px 3px !important;
            font-size:7px !important;
            line-height:1.2 !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-cutting-plan[data-board-columns="4"] .dco-board-gallery .dco-sheet-title > :nth-child(2),
        [data-fieldname="cutting_plan_html"] .dco-cutting-plan[data-board-columns="5"] .dco-board-gallery .dco-sheet-title > :nth-child(2) {
            font-size:8.5px !important;
        }
        body.dco-board-focus-open { overflow:hidden !important; }
        .dco-board-focus {
            position:fixed;
            inset:0;
            z-index:10050;
            display:grid;
            place-items:center;
            padding:10px;
            background:rgba(20,27,34,.72);
            backdrop-filter:blur(3px);
        }
        .dco-board-focus__dialog {
            width:min(1320px,98vw);
            height:min(96vh,980px);
            display:flex;
            flex-direction:column;
            overflow:hidden;
            border:1px solid rgba(255,255,255,.45);
            border-radius:16px;
            background:var(--alm-card,#ffffff);
            box-shadow:0 24px 80px rgba(0,0,0,.28);
            direction:inherit;
        }
        .dco-board-focus__header {
            flex:0 0 auto;
            display:flex;
            align-items:center;
            justify-content:space-between;
            gap:14px;
            min-height:58px;
            padding:9px 12px;
            border-bottom:1px solid var(--border-color,#dfe3e8);
            background:var(--alm-card,#ffffff);
        }
        .dco-board-focus__identity {
            min-width:0;
            display:flex;
            align-items:center;
            gap:10px;
            flex:1 1 auto;
        }
        .dco-board-focus__identity strong {
            flex:0 0 auto;
            font-size:14px;
            font-weight:900;
        }
        .dco-board-focus__stats {
            min-width:0;
            overflow:hidden;
            text-overflow:ellipsis;
            white-space:nowrap;
            color:var(--text-muted,#68737d);
            font-size:11px;
            font-weight:750;
        }
        .dco-board-focus__actions {
            flex:0 0 auto;
            display:flex;
            align-items:center;
            gap:7px;
        }
        .dco-board-focus__zoom {
            display:inline-flex;
            align-items:center;
            overflow:hidden;
            border:1px solid var(--border-color,#dfe3e8);
            border-radius:9px;
            background:var(--alm-surface-muted,#f4f6f8);
        }
        .dco-board-focus__zoom button,
        .dco-board-focus__fit {
            min-width:34px;
            height:34px;
            border:0;
            background:transparent;
            color:var(--text-color,#202a33);
            font-size:14px;
            font-weight:900;
            cursor:pointer;
        }
        .dco-board-focus__fit {
            padding:0 10px;
            border:1px solid var(--border-color,#dfe3e8);
            border-radius:9px;
            background:var(--alm-surface-muted,#f4f6f8);
            font-size:11px;
        }
        .dco-board-focus__zoom button:hover,
        .dco-board-focus__fit:hover {
            background:var(--alm-card,#ffffff);
        }
        .dco-board-focus__zoom-value {
            min-width:52px;
            text-align:center;
            font-size:10px;
            font-weight:850;
            color:var(--text-muted,#68737d);
        }
        .dco-board-focus__close {
            width:36px;
            height:36px;
            display:inline-grid;
            place-items:center;
            border:1px solid var(--border-color,#dfe3e8);
            border-radius:9px;
            background:var(--alm-surface-muted,#f4f6f8);
            color:var(--text-color,#202a33);
            font-size:20px;
            line-height:1;
            cursor:pointer;
        }
        .dco-board-focus__body {
            min-height:0;
            flex:1 1 auto;
            overflow:auto;
            display:flex;
            align-items:flex-start;
            justify-content:center;
            padding:10px 18px 18px;
            background:var(--alm-surface-muted,#f4f6f8);
            overscroll-behavior:contain;
        }
        .dco-board-focus .dco-sheet-card {
            flex:0 0 auto;
            width:auto !important;
            max-width:none !important;
            margin:0 !important;
            padding:0 !important;
            border:0 !important;
            background:transparent !important;
            box-shadow:none !important;
        }
        .dco-board-focus .dco-sheet-title { display:none !important; }
        .dco-board-focus .dco-board-focus-trigger { display:none !important; }
        .dco-board-focus .dco-sheet-board {
            width:var(--dco-focus-board-width,480px) !important;
            height:auto !important;
            max-width:none !important;
            aspect-ratio:var(--dco-board-aspect,1 / 2) !important;
            margin:0 auto !important;
            background-size:24px 24px !important;
            box-shadow:0 8px 26px rgba(28,38,48,.12);
        }
        .dco-board-focus .dco-piece { font-size:clamp(10px,.72vw,13px) !important; }
        .dco-board-focus .dco-piece-kind-badge { font-size:8px !important;padding:2px 5px !important; }
        @media (max-width:760px) {
            [data-fieldname="plan_control_actions"] .dco-plan-actions { grid-template-columns:1fr !important; }
            [data-fieldname="plan_control_actions"] .dco-plan-actions-title {
                align-items:flex-start !important;
                flex-direction:column !important;
            }
            [data-fieldname="plan_control_actions"] .dco-plan-mode-hint {
                max-width:100% !important;
                border-radius:9px !important;
            }
            [data-fieldname="plan_control_actions"] .dco-plan-document-actions .btn { flex:1 1 180px; }
            [data-fieldname="cutting_plan_html"] .dco-plan-tabs {
                width:100%;
                max-width:100%;
                margin-inline:0 !important;
            }
            [data-fieldname="cutting_plan_html"] .dco-margin-policy-alert {
                gap:7px !important;
                padding:8px 9px !important;
            }
            [data-fieldname="cutting_plan_html"] .dco-board-gallery > .dco-sheet-card { padding:5px !important; }
            [data-fieldname="cutting_plan_html"] .dco-board-gallery .dco-sheet-title {
                grid-template-columns:auto minmax(0,1fr) auto;
            }
            .dco-board-focus__dialog {
                width:99vw;
                height:98vh;
                border-radius:12px;
            }
            .dco-board-focus__header {
                align-items:flex-start;
                gap:8px;
                flex-wrap:wrap;
            }
            .dco-board-focus__identity {
                flex:1 1 100%;
                order:1;
            }
            .dco-board-focus__actions {
                order:2;
                width:100%;
                justify-content:flex-start;
            }
        }
        @media (max-width:520px) {
            [data-fieldname="plan_control_actions"] .dco-plan-document-actions .btn {
                flex:1 1 100%;
                width:100%;
            }
            [data-fieldname="cutting_plan_html"] .dco-plan-tabs {
                align-items:center !important;
                flex-direction:row !important;
                flex-wrap:nowrap !important;
                overflow-x:auto !important;
                overflow-y:hidden !important;
                overscroll-behavior-x:contain !important;
                touch-action:pan-x !important;
            }
            [data-fieldname="cutting_plan_html"] .dco-margin-policy-alert__row {
                flex-wrap:wrap;
                align-items:flex-start;
            }
            [data-fieldname="cutting_plan_html"] .dco-margin-policy-alert__edges {
                display:flex !important;
                flex-wrap:wrap;
                margin-inline-start:auto;
            }
            [data-fieldname="cutting_plan_html"] .dco-margin-policy-alert__edge { justify-content:center; }
            [data-fieldname="cutting_plan_html"] .dco-board-gallery { gap:8px !important; }
            [data-fieldname="cutting_plan_html"] .dco-board-gallery .dco-sheet-board { width:100% !important; }
            [data-fieldname="cutting_plan_html"] .dco-board-gallery .dco-sheet-title > :nth-child(2) {
                white-space:normal;
                line-height:1.45 !important;
            }
            [data-fieldname="cutting_plan_html"] .dco-board-original-edge {
                font-size:8px;
            }
            .dco-board-focus { padding:2px; }
            .dco-board-focus__dialog { width:100%;height:99vh;border-radius:10px; }
            .dco-board-focus__body { padding:8px; }
            .dco-board-focus__stats { font-size:10px; }
            .dco-board-focus__fit { display:none; }
        }
        @media (max-width:720px) {
            [data-fieldname="cutting_plan_html"] .dco-board-gallery .dco-sheet-title {
                min-height:36px;
                font-size:13px !important;
            }
            [data-fieldname="cutting_plan_html"] .dco-board-gallery .dco-sheet-title > :first-child {
                font-size:14px !important;
                white-space:normal;
            }
            [data-fieldname="cutting_plan_html"] .dco-board-gallery .dco-sheet-title > :nth-child(2) {
                font-size:12px !important;
                white-space:normal;
            }
            [data-fieldname="cutting_plan_html"] .dco-drawing-guide {
                display:flex !important;
                flex-direction:column !important;
            }
            [data-fieldname="cutting_plan_html"] .dco-drawing-guide__toggle {
                display:inline-flex !important;
                align-items:center !important;
                align-self:flex-start !important;
                min-height:36px !important;
                margin:0 0 4px !important;
                padding:0 2px !important;
                border:0 !important;
                background:transparent !important;
                color:var(--alm-accent, #2563eb) !important;
                font-size:13px !important;
                font-weight:800 !important;
            }
            [data-fieldname="cutting_plan_html"] .dco-drawing-guide:not(.is-open) .dco-drawing-guide__card {
                display:none !important;
            }
            .dco-board-focus__body { touch-action:none; }
            .dco-board-focus__actions button,
            .dco-board-focus__zoom button,
            .dco-board-focus__fit {
                display:inline-flex !important;
                min-width:40px;
                min-height:40px;
            }
            .dco-board-focus__identity strong { font-size:15px; }
            .dco-board-focus__stats { font-size:13px; white-space:normal; }
        }
        [data-fieldname="cutting_plan_html"] .dco-cutting-plan[data-phone-gallery="1"] .dco-board-gallery {
            display:grid !important;
            grid-template-columns:repeat(2,minmax(0,1fr));
            gap:6px !important;
            width:100%;
            max-width:100%;
            min-width:0;
            overflow-x:hidden;
        }
        [data-fieldname="cutting_plan_html"] .dco-cutting-plan[data-phone-gallery="1"] .dco-board-gallery > .dco-sheet-card {
            width:100% !important;
            max-width:100% !important;
            min-width:0 !important;
            overflow:hidden;
        }
        [data-fieldname="cutting_plan_html"] .dco-cutting-plan[data-phone-gallery="1"] .dco-board-gallery .dco-sheet-board {
            width:100% !important;
            max-width:100% !important;
            height:auto !important;
            aspect-ratio:var(--dco-board-aspect,1 / 2) !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-cutting-plan[data-phone-gallery="1"] .dco-board-gallery .dco-sheet-title {
            grid-template-columns:minmax(0,1fr) auto auto;
            min-height:28px !important;
            margin-bottom:2px !important;
            padding-bottom:3px !important;
            font-size:11px !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-cutting-plan[data-phone-gallery="1"] .dco-board-gallery .dco-sheet-title > :first-child {
            min-width:0;
            overflow:hidden;
            text-overflow:ellipsis;
            white-space:nowrap !important;
            font-size:12px !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-cutting-plan[data-phone-gallery="1"] .dco-board-gallery .dco-sheet-title > :nth-child(2) {
            white-space:nowrap !important;
            overflow:hidden;
            text-overflow:ellipsis;
            font-size:9px !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-cutting-plan[data-phone-gallery="1"] .dco-board-gallery .dco-board-focus-trigger {
            width:32px;
            min-width:32px;
            height:32px;
            min-height:32px;
        }
        [data-theme="dark"] [data-fieldname="cutting_plan_html"] .dco-cutting-plan,
        [data-theme="dark"] [data-fieldname="cutting_plan_html"] .dco-plan-empty-state,
        [data-theme="dark"] [data-fieldname="cutting_plan_html"] .dco-summary-card,
        [data-theme="dark"] [data-fieldname="cutting_plan_html"] .dco-piece-groups,
        [data-theme="dark"] [data-fieldname="cutting_plan_html"] .dco-sheet-card {
            background:var(--alm-nav-dock,#1c1c1c) !important;
            border-color:var(--alm-nav-border,#303030) !important;
            color:var(--alm-list-header-ink,#e5e5e5) !important;
        }
        [data-theme="dark"] [data-fieldname="cutting_plan_html"] .dco-special-raw-coverage.is-incomplete {
            background:var(--alm-danger-soft,rgba(185,28,28,.18)) !important;
            border-color:var(--alm-danger-soft-border,rgba(248,113,113,.35)) !important;
            color:var(--alm-status-danger-fg,#f87171) !important;
        }
        [data-theme="dark"] [data-fieldname="cutting_plan_html"] .dco-margin-policy-alert,
        [data-theme="dark"] [data-fieldname="cutting_plan_html"] .dco-uploaded-plan-mismatch-banner {
            background:var(--alm-warning-bg,rgba(245,158,11,.14)) !important;
            border-color:var(--alm-status-warning-border,rgba(251,191,36,.28)) !important;
            color:var(--alm-status-warning-fg,#fbbf24) !important;
            box-shadow:none !important;
        }
        [data-theme="dark"] [data-fieldname="cutting_plan_html"] .dco-plan-historical-banner {
            background:var(--alm-nav-dock,#1c1c1c) !important;
            border-color:var(--alm-nav-border,#303030) !important;
            color:var(--alm-list-header-ink,#e5e5e5) !important;
        }
        [data-theme="dark"] [data-fieldname="cutting_plan_html"] .dco-plan-historical-banner.is-blocked {
            background:var(--alm-warning-bg,rgba(245,158,11,.14)) !important;
            border-color:var(--alm-status-warning-border,rgba(251,191,36,.28)) !important;
            color:var(--alm-status-warning-fg,#fbbf24) !important;
        }
        [data-theme="dark"] [data-fieldname="cutting_plan_html"] .dco-unplaced-pieces-warning {
            background:var(--alm-danger-soft,rgba(185,28,28,.18)) !important;
            border-color:var(--alm-danger-soft-border,rgba(248,113,113,.35)) !important;
            color:var(--alm-status-danger-fg,#f87171) !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-sheet-board,
        .dco-board-focus .dco-sheet-board {
            background:#F3EDE0 !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-board-waste-hatch,
        .dco-board-focus .dco-board-waste-hatch {
            background-image:repeating-linear-gradient(45deg,rgba(122,96,58,.14) 0 1px,transparent 1px 8px) !important;
        }
        [data-fieldname="cutting_plan_html"] .dco-shaped-piece-outline path,
        .dco-board-focus .dco-shaped-piece-outline path {
            stroke-width:1 !important;
            vector-effect:non-scaling-stroke;
        }
        [data-fieldname="cutting_plan_html"] .dco-special-raw-piece:not(.dco-vector-piece),
        .dco-board-focus .dco-special-raw-piece:not(.dco-vector-piece) {
            border-width:1px !important;
            box-shadow:none !important;
        }
        [data-theme="dark"] [data-fieldname="cutting_plan_html"] .dco-sheet-board,
        [data-theme="dark"] .dco-board-focus .dco-sheet-board {
            background:#3F362C !important;
            background-color:#3F362C !important;
            border-color:var(--alm-list-header-ink,#e5e5e5) !important;
        }
        [data-theme="dark"] [data-fieldname="cutting_plan_html"] .dco-piece--measured,
        [data-theme="dark"] .dco-board-focus .dco-piece--measured {
            color:var(--alm-list-header-ink,#e5e5e5) !important;
        }
        [data-theme="dark"] [data-fieldname="cutting_plan_html"] .dco-piece--measured:not(.dco-vector-piece),
        [data-theme="dark"] .dco-board-focus .dco-piece--measured:not(.dco-vector-piece) {
            background:var(--dco-piece-measure-fill-dark) !important;
        }
        [data-theme="dark"] [data-fieldname="cutting_plan_html"] .dco-piece--measured .dco-shaped-piece-outline path,
        [data-theme="dark"] .dco-board-focus .dco-piece--measured .dco-shaped-piece-outline path {
            fill:var(--dco-piece-measure-fill-dark) !important;
        }
        [data-theme="dark"] [data-fieldname="cutting_plan_html"] .dco-piece--measured :is(.dco-piece-label, .dco-piece-size, .dco-piece-number),
        [data-theme="dark"] .dco-board-focus .dco-piece--measured :is(.dco-piece-label, .dco-piece-size, .dco-piece-number) {
            color:var(--alm-list-header-ink,#e5e5e5) !important;
        }
        [data-theme="dark"] [data-fieldname="cutting_plan_html"] .dco-board-waste-hatch,
        [data-theme="dark"] .dco-board-focus .dco-board-waste-hatch {
            background-image:repeating-linear-gradient(45deg,rgba(214,190,150,.16) 0 1px,transparent 1px 8px) !important;
        }
        [data-theme="dark"] .dco-board-focus,
        [data-theme="dark"] .dco-board-focus__dialog,
        [data-theme="dark"] .dco-board-focus__header,
        [data-theme="dark"] .dco-board-focus__body {
            background:var(--alm-nav-dock,#1c1c1c);
            color:var(--alm-list-header-ink,#e5e5e5);
            border-color:var(--alm-nav-border,#303030);
        }
        [data-theme="dark"] .dco-board-focus {
            background:rgba(0,0,0,.72);
        }
        [data-theme="dark"] .dco-board-focus__zoom,
        [data-theme="dark"] .dco-board-focus__fit,
        [data-theme="dark"] .dco-board-focus__close {
            background:var(--alm-control-surface,#262626);
            color:var(--alm-list-header-ink,#e5e5e5);
            border-color:var(--alm-nav-border,#303030);
        }
        @media print {
            [data-fieldname="cutting_plan_html"] .dco-sheet-board,
            .dco-board-focus .dco-sheet-board,
            [data-theme="dark"] [data-fieldname="cutting_plan_html"] .dco-sheet-board,
            [data-theme="dark"] .dco-board-focus .dco-sheet-board {
                background:#fff !important;
                background-color:#fff !important;
                border-color:#111 !important;
            }
            [data-fieldname="cutting_plan_html"] .dco-board-waste-hatch,
            .dco-board-focus .dco-board-waste-hatch,
            [data-theme="dark"] [data-fieldname="cutting_plan_html"] .dco-board-waste-hatch,
            [data-theme="dark"] .dco-board-focus .dco-board-waste-hatch {
                background-image:repeating-linear-gradient(45deg,rgba(71,85,105,.18) 0 1px,transparent 1px 8px) !important;
            }
            [data-fieldname="cutting_plan_html"] .dco-shaped-piece-outline path,
            .dco-board-focus .dco-shaped-piece-outline path {
                stroke-width:2 !important;
            }
            [data-fieldname="cutting_plan_html"] .dco-special-raw-piece:not(.dco-vector-piece),
            .dco-board-focus .dco-special-raw-piece:not(.dco-vector-piece) {
                border-width:2px !important;
                box-shadow:inset 0 0 0 2px rgba(255,255,255,.45) !important;
            }
        }
        .dco-plan-recalc-overlay {
            position:absolute;
            inset:0;
            z-index:20;
            display:flex;
            align-items:center;
            justify-content:center;
            padding:24px;
            background:color-mix(in srgb, #fff 72%, transparent);
            backdrop-filter:blur(7px);
            -webkit-backdrop-filter:blur(7px);
            pointer-events:auto;
        }
        [data-theme="dark"] .dco-plan-recalc-overlay {
            background:color-mix(in srgb, var(--bg-color, #1f272e) 68%, transparent);
        }
        .dco-plan-recalc-overlay__panel {
            display:flex;
            flex-direction:column;
            align-items:center;
            gap:10px;
            max-width:28rem;
            text-align:center;
            color:var(--alm-primary, #172033);
        }
        [data-theme="dark"] .dco-plan-recalc-overlay__panel {
            color:var(--text-color, #f3f4f6);
        }
        .dco-plan-recalc-overlay__title {
            font-size:var(--alm-font-size-lg, 16px);
            font-weight:var(--alm-font-weight-heavy, 800);
        }
        .dco-plan-recalc-overlay__body {
            font-size:var(--alm-font-size-sm, 12px);
            font-weight:var(--alm-font-weight-semibold, 600);
            color:var(--text-muted, #6b7280);
        }
        .dco-plan-recalc-overlay__spinner {
            width:28px;
            height:28px;
            border-radius:50%;
            border:3px solid color-mix(in srgb, var(--alm-primary, #172033) 18%, transparent);
            border-top-color:var(--alm-primary, #172033);
            animation:dco-plan-recalc-spin .8s linear infinite;
        }
        @keyframes dco-plan-recalc-spin {
            to { transform:rotate(360deg); }
        }
        @media (prefers-reduced-motion: reduce) {
            .dco-plan-recalc-overlay__spinner { animation:none; }
        }
        .is-plan-recalculating > :not(.dco-plan-recalc-overlay) {
            pointer-events:none;
        }
        .dco-plan-recalc-failure {
            margin:0 0 8px;
            padding:8px 10px;
            border:1px solid var(--alm-status-danger-border, rgba(220,38,38,.26));
            border-radius:var(--alm-radius-sm, 10px);
            background:var(--alm-danger-bg, rgba(239,68,68,.065));
            color:var(--alm-danger, #b91c1c);
            font-size:var(--alm-font-size-sm, 12px);
            font-weight:var(--alm-font-weight-semibold, 600);
        }
    `;

    function install() {
        LEGACY_STYLE_IDS.forEach((id) => {
            const legacy = document.getElementById(id);
            if (legacy) legacy.remove();
        });
        if (document.getElementById(STYLE_ID)) return;
        const style = document.createElement("style");
        style.id = STYLE_ID;
        style.textContent = CSS_TEXT;
        document.head.appendChild(style);
    }

    window.AlmdinaPlanContentStyles = Object.freeze({ install });
})();
