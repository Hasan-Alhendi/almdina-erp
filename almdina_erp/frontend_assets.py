"""Central frontend asset manifest for Almdina ERP.

The ordering in the source lists is runtime-significant. Desk receives those
sources through two Frappe content-hashed bundles, not as one request per file.
Keep feature ownership here and change ordering only with an explicit
dependency/behavior change and regression coverage.
"""

app_include_css_sources = [
    # Source order is the cascade order inside almdina_global.bundle.css.
    # The delivered stylesheet is content-hashed; these revisions stay so
    # existing source contracts can see which file changed.
    "/assets/almdina_erp/css/almdina_design_tokens.css?v=3",
    # Family tokens and Arabic @font-face. Not applied to elements yet.
    "/assets/almdina_erp/css/almdina_typography.css?v=1",
    "/assets/almdina_erp/css/almdina_components.css?v=3",
    "/assets/almdina_erp/css/almdina_patterns.css",
    "/assets/almdina_erp/css/almdina_page_templates.css?v=2",
    "/assets/almdina_erp/css/almdina_desk_theme.css?v=6",
    "/assets/almdina_erp/css/almdina_desk_sidebar.css?v=4",
    "/assets/almdina_erp/css/almdina_workspace_home.css?v=12",
    "/assets/almdina_erp/css/almdina_list_table.css?v=1",
    "/assets/almdina_erp/css/edge_banding_type_form.css?v=4",
    "/assets/almdina_erp/css/role_form.css?v=2",
    "/assets/almdina_erp/css/door_cutting_order_measurement_structure.css",
    "/assets/almdina_erp/css/door_cutting_order_responsive.css",
    "/assets/almdina_erp/css/door_cutting_order_recovery.css",
    "/assets/almdina_erp/css/door_cutting_order_dialog_cache.css",
    "/assets/almdina_erp/css/door_cutting_order_form_tab_layout.css?v=14",
    "/assets/almdina_erp/css/door_cutting_order_plan_workspace_layout.css?v=17",
    "/assets/almdina_erp/css/door_cutting_order_print_options.css",
    "/assets/almdina_erp/css/door_cutting_order_plan_workspace_shell.css?v=14",
    "/assets/almdina_erp/css/door_cutting_order_form_presentation.css?v=12",
    "/assets/almdina_erp/css/door_cutting_order_unified_desktop_header.css?v=8",
    "/assets/almdina_erp/css/door_cutting_order_version_timeline.css?v=7",
    "/assets/almdina_erp/css/door_cutting_order_form_sidebar.css",
    # Raw /assets paths are not content-fingerprinted by Frappe; bump the bounded
    # DCO list revision when its presentation contract changes.
    "/assets/almdina_erp/css/door_cutting_order_list.css?v=18",
    # Subject-direction correction must load after the list presentation owner:
    # inherit page direction so the checkbox stays at the logical start, and
    # isolate only ID text as LTR.
    "/assets/almdina_erp/css/door_cutting_order_list_rtl_subject.css?v=2",
    "/assets/almdina_erp/css/door_cutting_order_extra_addons.css?v=43e51d8109b0",
    "/assets/almdina_erp/css/door_cutting_order_glass_shape.css?v=4",
    "/assets/almdina_erp/css/door_cutting_order_final_price_approval.css?v=4",
    "/assets/almdina_erp/css/door_cutting_order_operational_files.css?v=31",
    "/assets/almdina_erp/css/notes.css?v=1",
    "/assets/almdina_erp/css/notes_interactions.css?v=1",
]

# Logical name only. include_style resolves it through assets.json. Do not add a
# timestamp: the build hash is the cache key. Arabic Desk receives the rtl_ twin,
# which the bundle entry forces to stay byte-identical to this authored CSS.
app_include_css = [
    "almdina_global.bundle.css",
]

app_include_js_sources = [
    "/assets/almdina_erp/js/almdina_locale.js",
    "/assets/almdina_erp/js/cnc/cnc_field_labels.js?v=6",
    "/assets/almdina_erp/js/cnc/cnc_tool_picker.js?v=3",
    "/assets/almdina_erp/js/cnc/cnc_profile_tool_binding.js?v=1",
    # Desk app-name menu language item. Loads after locale; binds sidebar_setup.
    "/assets/almdina_erp/js/almdina_language_switcher.js",
    "/assets/almdina_erp/js/permission_context.js",
    "/assets/almdina_erp/js/frontend_foundation.js?v=2",
    # Route-aware, non-executing preload for the DCO form bundle. The actual
    # frappe.require() gate remains owned by doctype_js/bootstrap.
    "/assets/almdina_erp/js/door_cutting_order/core/door_cutting_order_form_asset_preloader.js",
    # Official DCO cache and the local-first form adapter. Both are disabled by
    # default. The adapter replaces only the document source for an existing
    # Door Cutting Order form. It does not own list queries, Recovery drafts,
    # or write/submit.
    "/assets/almdina_erp/js/door_cutting_order/official_cache/door_cutting_order_cache.js?v=6",
    "/assets/almdina_erp/js/door_cutting_order/official_cache/board_editor_offline.js?v=6",
    "/assets/almdina_erp/js/door_cutting_order/official_cache/operational_files_offline.js?v=5",
    "/assets/almdina_erp/js/door_cutting_order/official_cache/door_cutting_order_form_open_adapter.js",
    "/assets/almdina_erp/js/dco_offline_route.js",
    # DCO-only offline Desk bootstrap. It registers the root-scoped worker
    # that serves the original Desk document and assets when the network fails.
    "/assets/almdina_erp/js/dco_offline_bootstrap.js",
    "/assets/almdina_erp/js/almdina_ui.js?v=2",
    "/assets/almdina_erp/js/notes/notes_panel.js",
    "/assets/almdina_erp/js/notes/notes_dco_list_integration.js?v=14",
    # Lightweight presentation policy only: it composes ListView formatters and
    # leaves lifecycle/runtime ownership with the canonical DCO list controller.
    "/assets/almdina_erp/js/door_cutting_order/list_view/door_cutting_order_compact_list_ux.js?v=13",
    "/assets/almdina_erp/js/page_revisit_refresh.js",
    "/assets/almdina_erp/js/responsive_device.js",
    "/assets/almdina_erp/js/shop_floor_quick_actions.js",
    "/assets/almdina_erp/js/shared_shell.js",
    "/assets/almdina_erp/js/almdina_shortcut_presentation.js?v=2",
    "/assets/almdina_erp/js/almdina_workspace_home_ux.js?v=12",
    "/assets/almdina_erp/js/almdina_desk_sidebar_ux.js?v=2",
    "/assets/almdina_erp/js/input_stability.js",
    "/assets/almdina_erp/js/door_cutting_order/drawing/door_cutting_order_special_shape_geometry.js",
    "/assets/almdina_erp/js/door_cutting_order/drawing/door_cutting_order_shape_output_contract.js",
]

# Logical name only. include_script resolves it through assets.json. The form
# bundle stays on its own require() path and must not be added here.
app_include_js = [
    "almdina_global.bundle.js",
]

door_cutting_order_form_bundle_sources = [
    # The source order remains runtime-significant even though Frappe's
    # content-hashed bundle transports these modules as one browser asset.
    "public/js/door_cutting_order/core/door_cutting_order_form_sidebar_controller.js",
    # Presentation adapter for Door Cutting Order Version timeline messages
    # about pieces. Mounts on the live FormTimeline instance only.
    "public/js/door_cutting_order/core/door_cutting_order_version_timeline_adapter.js",
    # Sole authority for DCO edit-session ownership. Feature-local edit
    # state remains a temporary projection behind registered adapters.
    "public/js/door_cutting_order/core/door_cutting_order_edit_session_coordinator.js",
    "public/js/permission_context.js",
    "public/js/door_cutting_order/core/door_cutting_order_workspace_store.js",
    "public/js/door_cutting_order/core/door_cutting_order_workspace_keep_paint.js",
    "public/js/door_cutting_order/core/door_cutting_order_workspace_sync_coordinator.js",
    "public/js/door_cutting_order/core/door_cutting_order_workspace_field_editor.js",
    # Plan/Cost transport + state stay eager and lightweight so workspace
    # registration/freshness remain deterministic. Their renderers/actions are
    # loaded only when the corresponding tab is activated.
    "public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_workspace_api.js",
    "public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_workspace_state.js",
    "public/js/door_cutting_order/costing/door_cutting_order_cost_workspace_api.js",
    "public/js/door_cutting_order/costing/door_cutting_order_cost_workspace_state.js",
    # Recovery is a bounded overlay: projections/application state do not own
    # the form or workspaces, and browser storage stays behind repositories.
    "public/js/door_cutting_order/recovery/application/door_cutting_order_recovery_projection.js",
    "public/js/door_cutting_order/recovery/infrastructure/door_cutting_order_recovery_indexeddb.js",
    "public/js/door_cutting_order/recovery/infrastructure/door_cutting_order_local_draft_repository.js",
    "public/js/door_cutting_order/recovery/infrastructure/door_cutting_order_local_asset_repository.js",
    "public/js/door_cutting_order/recovery/infrastructure/door_cutting_order_recovery_api.js",
    "public/js/door_cutting_order/recovery/application/door_cutting_order_checkpoint_session.js",
    "public/js/door_cutting_order/recovery/application/door_cutting_order_new_recovery.js",
    "public/js/door_cutting_order/recovery/application/door_cutting_order_edit_recovery.js",
    "public/js/door_cutting_order/recovery/application/door_cutting_order_cost_recovery.js",
    "public/js/door_cutting_order/core/door_cutting_order_workspace_asset_registry.js",
    "public/js/door_cutting_order/core/door_cutting_order_workspace_asset_status_ux.js",
    "public/js/door_cutting_order/core/door_cutting_order_workspace_activation_lifecycle.js",
    # Background System plan recalc must exist before after_save impact
    # reconciliation so explicit measurement saves can enqueue without freeze.
    "public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_recalculation_job.js",
    # DCO-specific dependency policy is deliberately separate from the shared
    # freshness primitive: only this feature knows which inputs affect Plan,
    # Cost, or the special-price basis.
    "public/js/door_cutting_order/order_entry/door_cutting_order_mutation_impact_policy.js",
    # This tracker must be present before the operator edits board/piece inputs.
    # Recalculation reads those inputs from the persisted order, so a later
    # Plan-tab activation must know whether an edit checkpoint is required.
    "public/js/door_cutting_order/cutting_plan/door_cutting_order_fast_save_ux.js",
    "public/js/door_cutting_order/printing/door_cutting_order_print_identity.js",
    "public/js/door_cutting_order/order_entry/door_cutting_order_defaults.js",
    "public/js/door_cutting_order/drawing/door_cutting_order_clipped_corner_ux.js",
    "public/js/door_cutting_order/drawing/door_cutting_order_glass_shape_ux.js",
    "public/js/door_cutting_order/drawing/door_cutting_order_liner_geometry.js",
    "public/js/door_cutting_order/drawing/door_cutting_order_machining_overlay.js",
    "public/js/door_cutting_order/drawing/door_cutting_order_liner_ux.js",
    "public/js/door_cutting_order/printing/door_cutting_order_shape_print.js",
    # Door add-on selection owns customer requirements; Full Door Double also
    # impacts Plan quantity while other extras remain cost-only.
    "public/js/door_cutting_order/order_entry/extra_addons/door_cutting_order_extra_addons_ux.js",
    "public/js/door_cutting_order/order_entry/extra_addons/door_cutting_order_addons_dialog.js",
    "public/js/door_cutting_order/order_entry/door_cutting_order_operator_ux.js",
    # Presentation-only owner for the native Order tab fields. It does not
    # duplicate document state or save commands; it only arranges the existing
    # Frappe controls into the compact intake/material/measurements hierarchy.
    "public/js/door_cutting_order/order_entry/door_cutting_order_order_tab_layout_ux.js",
    # Radio presentation and client-only required check for the operational
    # cutting machine. Schema stays optional so the server accepts null.
    "public/js/door_cutting_order/order_entry/door_cutting_order_cutting_machine_ux.js",
    # Yes/No pills for the board mirroring checkbox. The stored value stays 0 or 1.
    "public/js/door_cutting_order/order_entry/door_cutting_order_piece_mirroring_ux.js",
    # Qty+Enter is a focused keyboard behavior layered on the operator's
    # existing row materialization/model-sync contract; it owns no rendering.
    "public/js/door_cutting_order/order_entry/measurements/door_cutting_order_fast_entry_keyboard_ux.js",
    # Measurement features keep their existing Frappe hook order; this owner
    # only centralizes cancellable frame/timer work for FE-ARCH-008.
    "public/js/door_cutting_order/order_entry/measurements/door_cutting_order_measurement_lifecycle.js",
    # Presentation-critical geometry is verified before the lifecycle may
    # stamp the measurement surface ready; structural CSS is a static asset.
    "public/js/door_cutting_order/order_entry/measurements/door_cutting_order_measurement_presentation_owner.js",
    "public/js/door_cutting_order/order_entry/measurements/door_cutting_order_bulk_rows_ux.js",
    "public/js/door_cutting_order/order_entry/measurements/door_cutting_order_keyboard_columns_ux.js",
    "public/js/door_cutting_order/order_entry/measurements/door_cutting_order_compact_measurements_ux.js",
    "public/js/door_cutting_order/order_entry/measurements/door_cutting_order_measurement_actions_ux.js",
    "public/js/door_cutting_order/order_entry/measurements/door_cutting_order_measurement_toolbar_ux.js",
    "public/js/door_cutting_order/drawing/special_shape_facade.js",
    "public/js/door_cutting_order/core/door_cutting_order_action_permission_guard.js",
    "public/js/door_cutting_order/order_entry/measurements/door_cutting_order_measurement_resilience_ux.js",
    "public/js/door_cutting_order/order_entry/measurements/door_cutting_order_table_performance_ux.js",
    "public/js/door_cutting_order/order_entry/edge_banding/door_cutting_order_multi_edge_ux.js",
    "public/js/door_cutting_order/order_entry/edge_banding/door_cutting_order_edge_profile_controls_ux.js",
    "public/js/door_cutting_order/order_entry/edge_banding/door_cutting_order_edge_profile_double_click_guard.js",
    # Multi-edge/profile modules keep their feature APIs, while one structural
    # runtime owner prevents their historical broad observers from competing.
    "public/js/door_cutting_order/order_entry/edge_banding/door_cutting_order_edge_render_owner.js",
    "public/js/door_cutting_order/order_entry/edge_banding/door_cutting_order_cut_dimensions_ux.js",
    "public/js/door_cutting_order/printing/door_cutting_order_document_print_theme.js",
    "public/js/door_cutting_order/printing/door_cutting_order_document_print_presenter.js",
    "public/js/door_cutting_order/printing/door_cutting_order_document_compactness_ux.js",
    "public/js/door_cutting_order/order_entry/edge_banding/door_cutting_order_edge_color_ux.js",
    "public/js/door_cutting_order/order_entry/door_cutting_order_board_text_ux.js",
    "public/js/door_cutting_order/core/door_cutting_order_save_render_performance_ux.js",
    # Permission navigation/recovery stays on the critical path. Hidden Plan
    # and Cost HTML are not readiness failures; their feature bundles own them.
    "public/js/door_cutting_order/core/door_cutting_order_tab_permissions_ux.js",
    "public/js/door_cutting_order/core/door_cutting_order_permission_refresh_ux.js",
    "public/js/door_cutting_order/responsive/door_cutting_order_header_ux.js",
    "public/js/door_cutting_order/responsive/door_cutting_order_unified_desktop_header.js",
    # Idempotent leading icons for DCO page actions (notes / WhatsApp / dispatch / cancel).
    "public/js/door_cutting_order/core/door_cutting_order_page_action_icons.js",
    # Collaboration is independent from the DCO save/revision lifecycle. This
    # adapter only mounts a button and opens the globally reusable NotesPanel.
    "public/js/door_cutting_order/notes/door_cutting_order_notes_ux.js",
    "public/js/door_cutting_order/production/shop_floor_order_ux.js",
    "public/js/door_cutting_order/core/door_cutting_order_toolbar_stability_ux.js",
    "public/js/door_cutting_order/core/door_cutting_order_revision_ux.js",
    # Visual timer for the recovery toast. It does not own checkpoint state.
    "public/js/door_cutting_order/presentation/door_cutting_order_recovery_toast.js",
    # Integration runs only after the existing Edit Session owner is present.
    # It batches local IndexedDB writes through DocumentContext frames and
    # never calls the official Save path.
    "public/js/door_cutting_order/recovery/presentation/door_cutting_order_local_checkpoint.js",
    "public/js/door_cutting_order/recovery/presentation/door_cutting_order_cost_checkpoint.js",
    # Explicit Order-save intent must win over any transient plan-checkpoint
    # preserve marker before Frappe evaluates after_save.
    "public/js/door_cutting_order/core/door_cutting_order_edit_save_intent_ux.js",
    "public/js/door_cutting_order/core/order_lifecycle.js",
    "public/js/input_stability.js",
    "public/js/door_cutting_order/responsive/door_cutting_order_mobile_cards_ux.js",
    # Phone read-only piece table. It derives a view from the saved rows and
    # does not own inputs, save, or desktop/tablet layout.
    "public/js/door_cutting_order/responsive/door_cutting_order_mobile_smart_table.js",
    # The page coordinator reads feature APIs dynamically. On Plan/Cost first
    # activation the workspace-updated event re-renders it after lazy assets load.
    "public/js/door_cutting_order/core/door_cutting_order_page_edit_action_ux.js",
    # Authoritative edit-session navigation guard. It wraps the current DCO
    # Frappe Tab instances so every native/programmatic activation is rejected
    # before visual state, active_tab_map, URL hash, or on_tab_change can move.
    "public/js/door_cutting_order/core/door_cutting_order_tab_edit_lifecycle_guard.js",
    "public/js/door_cutting_order/core/door_cutting_order_plan_cost_workspace_visual_ux.js",
    "public/js/door_cutting_order/core/door_cutting_order_workspace_freshness_ux.js",
    "public/js/door_cutting_order/order_entry/door_cutting_order_whatsapp_delivery_ux.js",
]

doctype_js = {
    "Door Cutting Order": [
        # Frappe executes __js synchronously while constructing the Form. These
        # two lifecycle owners must therefore exist before the awaited bundle
        # gate runs from before_load.
        "public/js/door_cutting_order/core/door_cutting_order_document_context.js",
        "public/js/door_cutting_order/core/door_cutting_order_form_presentation_owner.js",
        # Loads the content-hashed form bundle only when a Form is actually
        # opened. ListView metadata loading never evaluates this gate.
        "public/js/door_cutting_order/core/door_cutting_order_form_asset_bootstrap.js",
    ],
    "Edge Banding Type": "public/js/edge_banding_type_ux.js",
    "Production Routing": "public/js/production_routing_ux.js",
    "Role": "public/js/role_form_ux.js",
}

doctype_list_js = {
    "Door Cutting Order": "public/js/door_cutting_order/list_view/door_cutting_order_list.js",
    "Customer": "public/js/customer/customer_list_mobile_toolbar.js",
    "Edge Banding Type": "public/js/customer/customer_list_mobile_toolbar.js",
    "Role": "public/js/customer/customer_list_mobile_toolbar.js",
}
