// Content-hashed Plan display bundle. Import order is execution order.
// Preview Save is last so it decorates the legacy Plan adapter after that
// adapter has evaluated. Shared geometry modules appear once in this bundle.
// This file is not part of app_include_js. Desk warmup executes it via
// frappe.require after the form bundle is ready.
import "./door_cutting_order/cutting_plan/door_cutting_order_plan_preview_session.js";
import "./door_cutting_order/cutting_plan/door_cutting_order_plan_preview_search_job.js";
import "./door_cutting_order/cutting_plan/door_cutting_order_piece_geometry.js";
import "./door_cutting_order/cutting_plan/door_cutting_order_edge_display.js";
import "./door_cutting_order/cutting_plan/door_cutting_order_plan_piece_coloring.js";
import "./door_cutting_order/cutting_plan/door_cutting_order_cutting_plan_print_options.js";
import "./door_cutting_order/cutting_plan/door_cutting_order_cutting_plan_renderer.js";
import "./door_cutting_order/cutting_plan/door_cutting_order_plan_source_presentation.js";
import "./door_cutting_order/cutting_plan/secure_dxf_upload.js";
import "./door_cutting_order/cutting_plan/door_cutting_order_plan_ux.js";
import "./door_cutting_order/cutting_plan/door_cutting_order_text_board_plan_ux.js";
import "./door_cutting_order/cutting_plan/door_cutting_order_plan_controls_ux.js";
import "./door_cutting_order/cutting_plan/door_cutting_order_plan_content_styles.js";
import "./door_cutting_order/cutting_plan/door_cutting_order_plan_board_presenter.js";
import "./door_cutting_order/cutting_plan/door_cutting_order_plan_content_ux.js";
import "./door_cutting_order/cutting_plan/door_cutting_order_plan_context_actions_ux.js";
import "./door_cutting_order/cutting_plan/door_cutting_order_plan_tabs_ux.js";
import "./door_cutting_order/cutting_plan/door_cutting_order_plan_workspace_presenter_adapter.js";
import "./door_cutting_order/cutting_plan/door_cutting_order_plan_surface_bootstrap.js";
import "./door_cutting_order/cutting_plan/door_cutting_order_drawing_plan_ux.js";
import "./door_cutting_order/cutting_plan/door_cutting_order_drawing_approval_ux.js";
import "./door_cutting_order/cutting_plan/secure_dxf_export.js";
import "./door_cutting_order/cutting_plan/door_cutting_order_plan_edit_session_ux.js";
import "./door_cutting_order/cutting_plan/door_cutting_order_plan_preview_presenter.js";
import "./door_cutting_order/cutting_plan/door_cutting_order_plan_settings_summary_ux.js";
import "./door_cutting_order/cutting_plan/door_cutting_order_plan_settings_dialog_ux.js";
import "./door_cutting_order/cutting_plan/door_cutting_order_plan_field_access_adapter.js";
import "./door_cutting_order/cutting_plan/door_cutting_order_plan_preview_edit_ux.js";
