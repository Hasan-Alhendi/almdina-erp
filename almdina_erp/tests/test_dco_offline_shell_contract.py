from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def test_dco_offline_worker_is_narrow_and_network_first_for_navigation():
    worker = (ROOT / "www" / "dco-service-worker.js").read_text(encoding="utf-8")
    assert "DCO_NAVIGATION" in worker
    assert "dco_offline_route.js" in worker
    assert "almdina-dco-shell-v2" in worker
    assert "request.mode === \"navigate\"" in worker
    assert "response.status === 401 || response.status === 403" in worker
    assert "fetch(request).then" in worker
    assert "api/" not in worker


def test_offline_shell_reads_only_official_stores_and_has_access_expiry():
    shell = (ROOT / "public/js/dco_offline_shell.js").read_text(encoding="utf-8")
    assert 'official_order_metadata' in shell
    assert 'official_order_payloads' in shell
    assert 'official_dxf_files' in shell
    assert '__offline_access_context__' in shell
    assert 'Date.parse(row.expires_at || "") > Date.now()' in shell
    assert 'permission_invalidated' in shell
    assert 'resources.costs' in shell


def test_bootstrap_registers_and_precaches_dco_shell_without_api_interception():
    bootstrap = (ROOT / "public/js/dco_offline_bootstrap.js").read_text(encoding="utf-8")
    assert 'navigator.serviceWorker.register(SW_URL, { scope: "/" })' in bootstrap
    assert 'DCO_PRECACHE' in bootstrap
    assert 'persistOfflineContext' in bootstrap
    assert 'frappe.call' not in bootstrap
    assert 'offlineContextStatus' in bootstrap
    assert 'registration.update()' in bootstrap
    assert 'window.location.replace(SHELL_URL)' not in bootstrap


def test_native_dco_list_is_the_only_listview_offline_fallback():
    list_view = (ROOT / "public/js/door_cutting_order/list_view/door_cutting_order_list.js").read_text(encoding="utf-8")
    assert "frappe.views.ListView.prototype" in list_view
    assert "if (this.doctype !== METHODS.doctype) return originalRefresh.apply(this, args);" in list_view
    assert "listview.render();" in list_view
    assert "listview.after_render();" in list_view
    assert "loadLocalList(this).then" in list_view


def test_offline_shell_uses_structured_plan_and_cost_presenters():
    shell = (ROOT / "public/js/dco_offline_shell.js").read_text(encoding="utf-8")
    assert "renderPlan" in shell
    assert "renderCost" in shell
    assert "dco-offline-board" in shell
    assert "dco-offline-cost-card" in shell
    assert "JSON.stringify(resources.plan_workspace" not in shell
    assert "JSON.stringify(costs" not in shell
