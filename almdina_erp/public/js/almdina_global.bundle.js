// Ordered side-effect imports. Parity is locked to app_include_js_sources.
// These modules assign window/frappe globals and must stay in this order.
import "./almdina_locale.js";
import "./cnc/cnc_field_labels.js";
import "./cnc/cnc_tool_picker.js";
import "./cnc/cnc_profile_tool_binding.js";
import "./almdina_language_switcher.js";
import "./permission_context.js";
import "./frontend_foundation.js";
import "./door_cutting_order/core/door_cutting_order_form_asset_preloader.js";
import "./door_cutting_order/official_cache/door_cutting_order_cache.js";
import "./door_cutting_order/official_cache/door_cutting_order_form_open_adapter.js";
import "./dco_offline_route.js";
import "./dco_offline_bootstrap.js";
import "./almdina_ui.js";
import "./notes/notes_panel.js";
import "./notes/notes_dco_list_integration.js";
import "./door_cutting_order/list_view/door_cutting_order_compact_list_ux.js";
import "./page_revisit_refresh.js";
import "./responsive_device.js";
import "./shop_floor_quick_actions.js";
import "./shared_shell.js";
import "./almdina_shortcut_presentation.js";
import "./almdina_workspace_home_ux.js";
import "./almdina_desk_sidebar_ux.js";
import "./input_stability.js";
import "./door_cutting_order/drawing/door_cutting_order_special_shape_geometry.js";
import "./door_cutting_order/drawing/door_cutting_order_shape_output_contract.js";
