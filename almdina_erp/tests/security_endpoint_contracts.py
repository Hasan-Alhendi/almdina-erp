from __future__ import annotations

from types import MappingProxyType


class EndpointAuthorizationContract:
    """Static authorization ownership for one Frappe-whitelisted endpoint."""

    CAPABILITY = "capability"
    DELEGATE = "delegate"
    FAIL_CLOSED = "fail_closed"
    SELF_CONTEXT = "self_context"
    SELF_WRITE = "self_write"


def _contracts(module: str, contract: str, *functions: str) -> dict[str, str]:
    return {f"{module}.{function}": contract for function in functions}


C = EndpointAuthorizationContract.CAPABILITY
D = EndpointAuthorizationContract.DELEGATE
F = EndpointAuthorizationContract.FAIL_CLOSED
S = EndpointAuthorizationContract.SELF_CONTEXT
W = EndpointAuthorizationContract.SELF_WRITE

_GROUPS: tuple[tuple[str, str, tuple[str, ...]], ...] = (
    ("almdina_erp.almdina_erp.api", C, ("get_approved_cutting_plan_snapshot", "preview_door_cutting_order")),
    ("almdina_erp.almdina_erp.doctype.door_cutting_order.door_cutting_order", D, ("recalculate_order",)),
    ("almdina_erp.almdina_erp.services.approval_queue_service", F, ("approve_order_safely", "get_approval_queue_context", "get_pending_review_orders", "reject_order_safely")),
    ("almdina_erp.almdina_erp.services.order_version_activity_service", D, ("get_order_version_activity",)),
    ("almdina_erp.almdina_erp.services.order_operations_activity_service", D, ("get_order_operations_activity",)),
    ("almdina_erp.almdina_erp.services.plan_settings_activity_service", D, ("get_order_plan_settings_activity",)),
    ("almdina_erp.almdina_erp.services.archive_service", C, ("archive_approved_plan_pdf", "get_archive_context")),
    ("almdina_erp.almdina_erp.services.backup_restore_service", C, ("begin_backup_upload", "cancel_backup_upload", "create_backup_now", "download_backup_zip", "finish_backup_upload", "get_backup_context", "request_restore", "test_ssh_connection", "upload_backup_chunk")),
    ("almdina_erp.almdina_erp.services.cnc_operational_file_service", C, ("apply_cnc_perimeter_join", "calculate_cnc_association_toolpath", "delete_cnc_association", "download_cnc_sheet_nc", "generate_cnc_sheet_nc", "get_cnc_operational_offline_projection", "get_cnc_operational_workspace", "get_cnc_order_operational_settings", "get_cnc_sheet_program", "provision_cnc_sheet_operations", "restore_cnc_sheet_from_order", "retry_cnc_sheet_calculations", "save_cnc_operational_sheet", "save_cnc_order_operational_settings", "set_cnc_path_direction")),
    ("almdina_erp.almdina_erp.services.cost_document_service", C, ("get_customer_invoice_document", "get_internal_cost_report_document")),
    ("almdina_erp.almdina_erp.services.cost_permission_service", C, ("approve_special_piece_price", "get_order_cost_snapshot", "save_cost_workspace", "update_clipped_corner_edge_price", "update_order_cost_settings")),
    (
        "almdina_erp.almdina_erp.services.final_price_approval_service",
        C,
        ("approve_order_final_price", "cancel_order_final_price_approval"),
    ),
    ("almdina_erp.almdina_erp.services.cost_service", C, ("refresh_order_costs",)),
    ("almdina_erp.almdina_erp.services.door_cutting_order_cache_service", C, (
        "check_order_cache_versions", "get_order_cache_batch", "get_order_cache_candidates",
        "validate_order_cache_open",
    )),
    ("almdina_erp.almdina_erp.services.cutting_plan_command_service", C, ("recalculate_order_plan",)),
    (
        "almdina_erp.almdina_erp.services.cutting_plan_recalculation_job_service",
        C,
        (
            "enqueue_system_plan_recalculation",
            "get_system_plan_recalculation_status",
        ),
    ),
    ("almdina_erp.almdina_erp.services.cutting_plan_preview_service", C, ("acknowledge_cutting_plan_search_result", "cancel_cutting_plan_search", "commit_cutting_plan_preview", "continue_cutting_plan_search", "discard_cutting_plan_preview", "get_cutting_plan_search_result", "get_cutting_plan_search_status", "preview_cutting_plan", "restore_cutting_plan_preview", "select_cutting_plan_candidate")),
    ("almdina_erp.almdina_erp.services.cutting_plan_workspace_query_service", C, ("get_plan_workspace_snapshot",)),
    ("almdina_erp.almdina_erp.services.board_editor_query_service", C, ("get_board_editor_projection",)),
    ("almdina_erp.almdina_erp.services.board_editor_draft_service", C, ("save_board_editor_draft", "begin_board_editor_draft_from_current_source")),
    (
        "almdina_erp.almdina_erp.services.board_editor_drawing_service",
        C,
        (
            "get_board_editor_drawing",
            "get_board_editor_drawing_archive",
            "list_board_editor_drawings",
            "save_board_editor_drawing",
            "upload_board_editor_reference_image",
            "get_board_editor_reference_image",
            "shape_board_editor_text",
            "validate_board_editor_text",
        ),
    ),
    ("almdina_erp.almdina_erp.services.board_editor_draft_review_service", C, ("validate_board_editor_draft",)),
    ("almdina_erp.almdina_erp.services.board_editor_plan_create_service", C, ("create_board_editor_plan_copy",)),
    ("almdina_erp.almdina_erp.services.cutting_plan_service", D, ("approve_order", "lock_cutting_plan", "reject_order", "send_order_to_production", "submit_order_for_review")),
    ("almdina_erp.almdina_erp.services.drawing_approval_service", C, ("approve_production_dxf", "cancel_production_plan_approval")),
    ("almdina_erp.almdina_erp.services.dxf_export_service", C, ("download_uploaded_dxf", "get_validated_dxf_plan", "normalize_dxf_for_autocad",)),
    ("almdina_erp.almdina_erp.services.edge_banding_lookup_service", C, ("get_order_edge_banding_options", "save_order_edge_banding_override")),
    ("almdina_erp.almdina_erp.services.export_validation_service", D, ("get_validated_dxf_plan",)),
    ("almdina_erp.almdina_erp.services.legacy_endpoint_service", D, ("finish_legacy_stage", "start_legacy_stage")),
    ("almdina_erp.almdina_erp.services.legacy_endpoint_service", F, ("cancel_legacy_replacement", "retired_product_endpoint")),
    ("almdina_erp.almdina_erp.services.masar_inspector", C, (
        "available", "compare_runs", "download", "import_result", "run", "view",
    )),
    (
        "almdina_erp.almdina_erp.services.master_data_service",
        C,
        (
            "delete_master_data_record",
            "delete_production_routing",
            "delete_production_stage_definition",
            "get_master_data_console",
            "get_production_routing_console",
            "save_production_routing",
            "save_production_stage_definition",
            "search_operational_roles",
            "set_master_data_disabled",
            "set_production_routing_disabled",
            "set_production_stage_definition_disabled",
        ),
    ),
    ("almdina_erp.almdina_erp.services.master_data_service", S, ("can_open_master_data",)),
    ("almdina_erp.almdina_erp.services.new_order_recovery_service", C, ("reconcile_new_order_creation",)),
    ("almdina_erp.almdina_erp.services.notes_service", C, ("add_note", "clear_important_note", "delete_note", "edit_note", "get_notes", "get_order_notes_context", "set_important_note")),
    ("almdina_erp.almdina_erp.services.offcut_service", C, ("set_offcut_execution_owner",)),
    ("almdina_erp.almdina_erp.services.order_approval_service", C, ("approve_order",)),
    ("almdina_erp.almdina_erp.services.order_cancellation", C, ("cancel_order",)),
    ("almdina_erp.almdina_erp.services.order_defaults_service", C, ("get_order_defaults",)),
    ("almdina_erp.almdina_erp.services.order_dispatch_service", C, ("dispatch_order", "validate_order_for_dispatch")),
    ("almdina_erp.almdina_erp.services.order_lifecycle_permission_service", C, ("get_order_lifecycle_context", "submit_order_for_review")),
    ("almdina_erp.almdina_erp.services.order_kanban_service", C, ("add_card", "update_order", "update_order_for_single_card")),
    ("almdina_erp.almdina_erp.services.order_lifecycle_service", C, ("cancel_order", "resume_cancelled_order", "return_order_to_draft")),
    ("almdina_erp.almdina_erp.services.order_plan_permission_service", C, ("recalculate_order", "simulate_optimizer_plan")),
    ("almdina_erp.almdina_erp.services.plan_settings_edit_service", C, ("save_plan_settings",)),
    ("almdina_erp.almdina_erp.services.order_review_service", F, ("reject_order",)),
    ("almdina_erp.almdina_erp.services.order_revision_service", C, ("create_order_revision", "return_order_to_draft")),
    ("almdina_erp.almdina_erp.services.permission_context_service", S, ("get_permission_context",)),
    ("almdina_erp.almdina_erp.services.permission_management_service", C, ("export_permission_bundle", "export_role_permissions", "get_permission_audit", "get_permission_console", "get_role_permissions", "import_permission_bundle", "preview_permission_bundle_import", "preview_permission_import", "preview_role_permissions", "search_permission_roles", "update_role_permissions")),
    ("almdina_erp.almdina_erp.services.production_service", D, ("finish_stage", "start_stage")),
    ("almdina_erp.almdina_erp.services.production_service", F, ("pause_stage", "resume_stage")),
    ("almdina_erp.almdina_erp.services.production_settings_service", C, ("delete_cnc_tool_preset", "get_cutting_plan_print_preference", "get_factory_settings_audit", "get_print_identity", "get_production_settings", "save_artcam_tool", "save_cnc_machining_profile", "save_cnc_tool_preset", "set_cnc_tool_preset_enabled", "update_production_settings")),
    (
        "almdina_erp.almdina_erp.services.whatsapp_service",
        C,
        (
            "create_whatsapp_session",
            "get_whatsapp_delivery_status",
            "get_whatsapp_qr",
            "get_whatsapp_session",
            "reconnect_whatsapp_session",
            "send_order_invoice",
            "send_order_measurements",
            "stop_whatsapp_session",
        ),
    ),
    ("almdina_erp.almdina_erp.services.production_worker_service", C, ("get_reassignment_workers",)),
    ("almdina_erp.almdina_erp.services.shop_floor_commands", C, ("dispatch_order", "get_handoff_context", "get_handoff_workers", "handoff_to_next", "mark_delivered", "reassign_worker", "return_order_to_draft", "revert_department", "start_my_stage")),
    ("almdina_erp.almdina_erp.services.shop_floor_dxf_service", C, ("approve_production_dxf", "mark_dxf_exported", "recalculate_drawing_plan", "upload_production_dxf")),
    ("almdina_erp.almdina_erp.services.shop_floor_query_service", C, ("get_assignee_filter_options", "get_current_stage_context", "get_dispatch_options", "get_my_archive", "get_my_inbox", "get_order_operational_role_flags", "get_ready_for_delivery", "get_revert_targets", "get_shop_floor_context", "get_status_filter_options")),
    ("almdina_erp.almdina_erp.services.special_shape_service", D, ("approve_special_piece_price",)),
    ("almdina_erp.almdina_erp.services.special_shape_workspace_service", C, ("get_drawing_workspace", "remove_reference_image", "save_documentation_workspace", "upload_reference_image")),
    # Authenticated, POST-only write strictly to frappe.session.user (never an arbitrary user).
    ("almdina_erp.almdina_erp.services.user_language_service", W, ("set_current_user_language",)),
    ("almdina_erp.almdina_erp.services.workforce_service", C, ("adopt_workforce_user", "create_workforce_user", "get_workforce_console", "get_workforce_user_audit", "reset_workforce_password", "set_workforce_user_enabled", "update_workforce_user")),
)

_CONTRACTS: dict[str, str] = {}
for module, contract, functions in _GROUPS:
    _CONTRACTS.update(_contracts(module, contract, *functions))

WHITELISTED_ENDPOINT_CONTRACTS = MappingProxyType(_CONTRACTS)


__all__ = [
    "EndpointAuthorizationContract",
    "WHITELISTED_ENDPOINT_CONTRACTS",
]
