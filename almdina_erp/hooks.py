from almdina_erp.frontend_assets import (
    app_include_css,
    app_include_js,
    doctype_js,
    doctype_list_js,
)
from almdina_erp.branding import APP_ICON, BRAND_NAME, FAVICON, SPLASH_LOGO

app_name = "almdina_erp"
app_title = BRAND_NAME
app_publisher = "Horizon Tech"
app_description = "MDF cutting, optimization, production and customer costing"
app_email = ""
app_license = "Proprietary"
app_version = "1.0.0-dev"

add_to_apps_screen = [
    {
        "name": "almdina_erp",
        "logo": APP_ICON,
        "title": BRAND_NAME,
        "route": "/desk/almdina-erp",
    }
]

website_context = {"favicon": FAVICON, "splash_image": SPLASH_LOGO}
update_website_context = "almdina_erp.branding.website_branding_context"
web_include_css = ["masar_auth.bundle.css"]

after_install = "almdina_erp.lifecycle.after_install"
after_migrate = "almdina_erp.lifecycle.after_migrate"

override_doctype_class = {
    "Door Cutting Order":
        "almdina_erp.almdina_erp.doctype.door_cutting_order.door_cutting_order_controller.DoorCuttingOrderController",
}

doc_events = {
    "Door Cutting Order": {
        "before_validate": [
            "almdina_erp.almdina_erp.services.order_plan_permission_service.enforce_plan_and_drawing_permissions",
            "almdina_erp.almdina_erp.services.order_version_activity_write_service.capture_order_activity_snapshot",
        ],
        "before_save":
            "almdina_erp.almdina_erp.services.notes_projection_service.preserve_order_projection_on_save",
    },
    "Version": {
        "before_insert":
            "almdina_erp.almdina_erp.services.order_version_activity_write_service.filter_door_cutting_order_version",
    },
    "Comment": {
        "on_update":
            "almdina_erp.almdina_erp.services.notes_projection_service.refresh_important_projection_from_comment",
        "on_trash":
            "almdina_erp.almdina_erp.services.notes_projection_service.clear_important_projection_for_deleted_comment",
    },
    "Cutting Plan": {
        "on_update": "almdina_erp.almdina_erp.services.cost_service.on_order_plan_update",
    },
}

permission_query_conditions = {
    "Door Cutting Order": "almdina_erp.permissions.door_cutting_order_query",
    "Production Stage": "almdina_erp.permissions.production_stage_query",
    "Cutting Plan": "almdina_erp.permissions.cutting_plan_query",
    "Door Cutting Price Approval": "almdina_erp.permissions.door_cutting_price_approval_query",
    "CNC Operational File": "almdina_erp.permissions.cnc_operational_file_query",
    "CNC Tool Preset": "almdina_erp.resource_permissions.cnc_tool_preset_query",
    "CNC Machine": "almdina_erp.resource_permissions.cnc_machine_query",
    "CNC Machining Profile": "almdina_erp.resource_permissions.cnc_machining_profile_query",
    "Customer": "almdina_erp.resource_permissions.customer_query",
    "Edge Banding Type": "almdina_erp.resource_permissions.edge_banding_type_query",
    "Production Routing": "almdina_erp.resource_permissions.production_routing_query",
}

has_permission = {
    "Door Cutting Order": "almdina_erp.almdina_erp.infrastructure.frappe.native_document_permissions.door_cutting_order_has_permission",
    "Production Stage": "almdina_erp.almdina_erp.infrastructure.frappe.native_document_permissions.production_stage_has_permission",
    "Cutting Plan": "almdina_erp.almdina_erp.infrastructure.frappe.native_document_permissions.cutting_plan_has_permission",
    "Door Cutting Price Approval": "almdina_erp.permissions.door_cutting_price_approval_has_permission",
    "CNC Operational File": "almdina_erp.permissions.cnc_operational_file_has_permission",
    "CNC Tool Preset": "almdina_erp.resource_permissions.cnc_tool_preset_has_permission",
    "CNC Machine": "almdina_erp.resource_permissions.cnc_machine_has_permission",
    "CNC Machining Profile": "almdina_erp.resource_permissions.cnc_machining_profile_has_permission",
    "Customer": "almdina_erp.resource_permissions.customer_has_permission",
    "Edge Banding Type": "almdina_erp.resource_permissions.edge_banding_type_has_permission",
    "Production Routing": "almdina_erp.resource_permissions.production_routing_has_permission",
    "Almdina ERP Settings": "almdina_erp.resource_permissions.factory_settings_has_permission",
}

boot_session = "almdina_erp.boot.boot_session"
extend_bootinfo = ["almdina_erp.boot.extend_bootinfo"]
before_job = ["almdina_erp.almdina_erp.infrastructure.backups.restore_state.block_job_during_restore"]

scheduler_events = {
    "cron": {
        "* * * * *": [
            "almdina_erp.almdina_erp.services.backup_restore_service.scheduled_backup_tick",
            "almdina_erp.almdina_erp.services.cutting_plan_recalculation_job_service.reclaim_abandoned_system_plan_recalculation_jobs",
        ],
    },
}

override_whitelisted_methods = {
    "frappe.desk.desktop.get_desktop_page":
        "almdina_erp.workspace_api.get_desktop_page",
    "frappe.desk.doctype.kanban_board.kanban_board.update_order":
        "almdina_erp.almdina_erp.services.order_kanban_service.update_order",
    "frappe.desk.doctype.kanban_board.kanban_board.update_order_for_single_card":
        "almdina_erp.almdina_erp.services.order_kanban_service.update_order_for_single_card",
    "frappe.desk.doctype.kanban_board.kanban_board.add_card":
        "almdina_erp.almdina_erp.services.order_kanban_service.add_card",
    "almdina_erp.almdina_erp.doctype.door_cutting_order.door_cutting_order.recalculate_order":
        "almdina_erp.almdina_erp.services.order_plan_permission_service.recalculate_order",
    "almdina_erp.almdina_erp.services.cutting_plan_service.submit_order_for_review":
        "almdina_erp.almdina_erp.services.order_lifecycle_permission_service.submit_order_for_review",
    "almdina_erp.almdina_erp.services.cutting_plan_service.approve_order":
        "almdina_erp.almdina_erp.services.order_approval_service.approve_order",
    "almdina_erp.almdina_erp.services.cutting_plan_service.reject_order":
        "almdina_erp.almdina_erp.services.order_review_service.reject_order",
    "almdina_erp.almdina_erp.services.cutting_plan_service.send_order_to_production":
        "almdina_erp.almdina_erp.services.order_dispatch_service.validate_order_for_dispatch",
    "almdina_erp.almdina_erp.services.cutting_plan_service.lock_cutting_plan":
        "almdina_erp.almdina_erp.services.drawing_approval_service.approve_production_dxf",
    "almdina_erp.almdina_erp.services.special_shape_service.approve_special_piece_price":
        "almdina_erp.almdina_erp.services.cost_permission_service.approve_special_piece_price",
    "almdina_erp.almdina_erp.services.export_validation_service.get_validated_dxf_plan":
        "almdina_erp.almdina_erp.services.dxf_export_service.get_validated_dxf_plan",
    "almdina_erp.almdina_erp.services.actual_consumption_reversal.reverse_actual_consumption":
        "almdina_erp.almdina_erp.services.legacy_endpoint_service.retired_product_endpoint",
    "almdina_erp.almdina_erp.services.actual_consumption_service.record_actual_consumption":
        "almdina_erp.almdina_erp.services.legacy_endpoint_service.retired_product_endpoint",
    "almdina_erp.almdina_erp.services.order_creation_service.create_door_cutting_order":
        "almdina_erp.almdina_erp.services.legacy_endpoint_service.retired_product_endpoint",
    "almdina_erp.almdina_erp.services.order_creation_service.get_new_order_defaults":
        "almdina_erp.almdina_erp.services.legacy_endpoint_service.retired_product_endpoint",
    "almdina_erp.almdina_erp.services.performance_service.benchmark_order_cutting_engine":
        "almdina_erp.almdina_erp.services.legacy_endpoint_service.retired_product_endpoint",
    "almdina_erp.almdina_erp.services.preflight_service.run_factory_preflight":
        "almdina_erp.almdina_erp.services.legacy_endpoint_service.retired_product_endpoint",
    "almdina_erp.almdina_erp.services.remnant_service.generate_order_remnants":
        "almdina_erp.almdina_erp.services.legacy_endpoint_service.retired_product_endpoint",
    "almdina_erp.almdina_erp.services.replacement_cancellation_service.cancel_replacement":
        "almdina_erp.almdina_erp.services.legacy_endpoint_service.cancel_legacy_replacement",
    "almdina_erp.almdina_erp.services.settings_access_service.get_stock_settings":
        "almdina_erp.almdina_erp.services.legacy_endpoint_service.retired_product_endpoint",
    "almdina_erp.almdina_erp.services.settings_access_service.update_stock_settings":
        "almdina_erp.almdina_erp.services.legacy_endpoint_service.retired_product_endpoint",
    "almdina_erp.almdina_erp.services.stock_availability_service.check_order_stock":
        "almdina_erp.almdina_erp.services.legacy_endpoint_service.retired_product_endpoint",
    "almdina_erp.almdina_erp.services.stock_service.check_order_stock":
        "almdina_erp.almdina_erp.services.legacy_endpoint_service.retired_product_endpoint",
    "almdina_erp.almdina_erp.services.stock_service.consume_order_materials":
        "almdina_erp.almdina_erp.services.legacy_endpoint_service.retired_product_endpoint",
    "almdina_erp.almdina_erp.services.production_service.start_stage":
        "almdina_erp.almdina_erp.services.legacy_endpoint_service.start_legacy_stage",
    "almdina_erp.almdina_erp.services.production_service.finish_stage":
        "almdina_erp.almdina_erp.services.legacy_endpoint_service.finish_legacy_stage",
    "almdina_erp.almdina_erp.services.production_service.pause_stage":
        "almdina_erp.almdina_erp.services.legacy_endpoint_service.retired_product_endpoint",
    "almdina_erp.almdina_erp.services.production_service.resume_stage":
        "almdina_erp.almdina_erp.services.legacy_endpoint_service.retired_product_endpoint",
    "almdina_erp.almdina_erp.services.shop_floor_service.get_shop_floor_context":
        "almdina_erp.almdina_erp.services.shop_floor_query_service.get_shop_floor_context",
    "almdina_erp.almdina_erp.services.shop_floor_service.get_dispatch_options":
        "almdina_erp.almdina_erp.services.shop_floor_query_service.get_dispatch_options",
    "almdina_erp.almdina_erp.services.shop_floor_service.get_revert_targets":
        "almdina_erp.almdina_erp.services.shop_floor_query_service.get_revert_targets",
    "almdina_erp.almdina_erp.services.shop_floor_service.get_my_inbox":
        "almdina_erp.almdina_erp.services.shop_floor_query_service.get_my_inbox",
    "almdina_erp.almdina_erp.services.shop_floor_service.get_my_archive":
        "almdina_erp.almdina_erp.services.shop_floor_query_service.get_my_archive",
    "almdina_erp.almdina_erp.services.shop_floor_service.mark_dxf_exported":
        "almdina_erp.almdina_erp.services.shop_floor_dxf_service.mark_dxf_exported",
    "almdina_erp.almdina_erp.services.shop_floor_service.upload_production_dxf":
        "almdina_erp.almdina_erp.services.shop_floor_dxf_service.upload_production_dxf",
    "almdina_erp.almdina_erp.services.shop_floor_service.recalculate_drawing_plan":
        "almdina_erp.almdina_erp.services.shop_floor_dxf_service.recalculate_drawing_plan",
    "almdina_erp.almdina_erp.services.shop_floor_service.approve_production_dxf":
        "almdina_erp.almdina_erp.services.drawing_approval_service.approve_production_dxf",
    "almdina_erp.almdina_erp.services.shop_floor_service.get_handoff_workers":
        "almdina_erp.almdina_erp.services.shop_floor_commands.get_handoff_workers",
    "almdina_erp.almdina_erp.services.shop_floor_service.get_handoff_context":
        "almdina_erp.almdina_erp.services.shop_floor_commands.get_handoff_context",
    "almdina_erp.almdina_erp.services.shop_floor_service.dispatch_order":
        "almdina_erp.almdina_erp.services.order_dispatch_service.dispatch_order",
    "almdina_erp.almdina_erp.services.shop_floor_commands.dispatch_order":
        "almdina_erp.almdina_erp.services.order_dispatch_service.dispatch_order",
    "almdina_erp.almdina_erp.services.shop_floor_service.start_my_stage":
        "almdina_erp.almdina_erp.services.shop_floor_commands.start_my_stage",
    "almdina_erp.almdina_erp.services.shop_floor_service.handoff_to_next":
        "almdina_erp.almdina_erp.services.shop_floor_commands.handoff_to_next",
    "almdina_erp.almdina_erp.services.shop_floor_service.mark_delivered":
        "almdina_erp.almdina_erp.services.shop_floor_commands.mark_delivered",
    "almdina_erp.almdina_erp.services.shop_floor_service.revert_department":
        "almdina_erp.almdina_erp.services.shop_floor_commands.revert_department",
    "almdina_erp.almdina_erp.services.shop_floor_service.return_order_to_draft":
        "almdina_erp.almdina_erp.services.order_revision_service.return_order_to_draft",
    "almdina_erp.almdina_erp.services.shop_floor_commands.return_order_to_draft":
        "almdina_erp.almdina_erp.services.order_revision_service.return_order_to_draft",
}

# wkhtmltopdf print formats only. Chromium documents do not use this filter.
jinja = {
    "filters": [
        "almdina_erp.almdina_erp.infrastructure.printing.wkhtml_font_runs.masar_print_runs",
    ],
}
