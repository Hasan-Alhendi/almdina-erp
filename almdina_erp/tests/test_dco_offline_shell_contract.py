from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def test_dco_offline_worker_serves_original_desk_document():
    worker = (ROOT / "www" / "dco-service-worker.js").read_text(encoding="utf-8")
    assert "DCO_NAVIGATION" in worker
    assert "dco_offline_route.js" in worker
    assert "dco_offline_route.js?v=9" in worker
    assert "selectCompatibleCachedAssetUrl" in worker
    assert "canonicalAssetUrl" in worker
    assert "boardEditorDeskPath" in worker
    assert "board-editor" in worker
    assert "cnc-sheet-settings" in worker
    assert "cnc-order-settings" in worker
    assert "operationalDeskPath" in worker
    assert "handleGetpage" in worker
    assert "frappe.desk.desk_page.getpage" in worker
    assert 'CACHE_VERSION = "v4"' in worker
    assert "almdina-dco-runtime-" in worker
    assert "request.mode === \"navigate\"" in worker
    assert "response.status === 401 || response.status === 403" in worker
    assert "frappe.csrf_token" in worker
    assert "deskDocumentKey" in worker
    assert "DCO_CACHE_DESK" in worker
    assert "isCncEngineAsset" in worker
    assert "cachePrecacheUrl" in worker
    assert "dco-offline-shell" not in worker
    assert "indexedDB" in worker
    assert "cacheFirstAsset" in worker
    assert "storeCurrentAsset" in worker
    assert "revalidateAssetInBackground" in worker
    assert "assetRevalidateFlights" in worker
    assert "navigator.onLine" not in worker.split("async function cacheFirstAsset", 1)[-1].split("async function cacheDoctypeMeta", 1)[0]
    assert "DESK_NETWORK_BUDGET_MS" in worker
    assert "bufferDeskResponse" in worker
    assert "response.arrayBuffer()" in worker
    assert "matchDoctypeMeta" in worker
    assert "requestDoctype(cachedUrl) !== doctype" in worker
    assert "frappe.desk.form.load.getdoctype" in worker
    assert "frappe.desk.listview.get_list_settings" in worker
    assert "isListSettingsRequest" in worker
    assert "isExplicitAccessDenial" in worker
    assert "revalidateListSettings" in worker
    assert 'method === "GET"' in worker
    assert "readOfflineIdentity" in worker
    assert "X-Almdina-Dco-Session-Restore" in worker
    assert "isSessionRestoreRequest" in worker
    assert "Offline session restore unavailable" in worker


def test_offline_shell_display_files_are_removed():
    assert not (ROOT / "www/dco-offline-shell.html").exists()
    assert not (ROOT / "public/js/dco_offline_shell.js").exists()
    assert not (ROOT / "public/css/dco_offline_shell.css").exists()
    bundle = (ROOT / "public/css/almdina_global.bundle.css").read_text(encoding="utf-8")
    manifest = (ROOT / "frontend_assets.py").read_text(encoding="utf-8")
    assert "dco_offline_shell" not in bundle
    assert "dco_offline_shell" not in manifest


def test_bootstrap_registers_and_precaches_original_desk_assets():
    bootstrap = (ROOT / "public/js/dco_offline_bootstrap.js").read_text(encoding="utf-8")
    assert 'navigator.serviceWorker.register(SW_URL, { scope: "/" })' in bootstrap
    assert "DCO_PRECACHE" in bootstrap
    assert "isCncEngineAsset" in bootstrap
    assert "inspectEngineStorage" in bootstrap
    assert "prioritizeEnginePrepare" in bootstrap
    assert "persistOfflineContext" in bootstrap
    assert "frappe.call" not in bootstrap
    assert "offlineContextStatus" in bootstrap
    assert "registration.update()" in bootstrap
    assert "desk.bundle.js" in bootstrap
    assert "door_cutting_order_form.bundle.js" in bootstrap
    assert "door_cutting_order_plan_display.bundle.js" in bootstrap
    assert "door_cutting_order_cost_display.bundle.js" in bootstrap
    assert "board_editor/controller.js?v=66" in bootstrap
    assert "board_editor.css?v=61" in bootstrap
    assert "door_cutting_order_plan_piece_coloring.js?v=2" in bootstrap
    assert "persistBoardEditorPage" in bootstrap
    assert "persistOperationalFilesPages" in bootstrap
    assert "operational_files_offline.js" in bootstrap
    assert "cnc-sheet-settings" in bootstrap
    assert "cnc-order-settings" in bootstrap
    assert "isOfflineDeskPath" in bootstrap
    assert "DCO_CACHE_DESK" in bootstrap
    assert "persistDeskDocument" in bootstrap
    assert "refreshOnlineDeskShell" in bootstrap
    assert "DCO_DESK_SHELL_UPDATED" in bootstrap
    assert "almdina-dco-runtime-v4" in bootstrap
    assert "metadata_cached" in bootstrap
    assert "list_settings_cached" in bootstrap
    assert "app_ready.almdinaDcoOffline" in bootstrap
    assert "frappe?.app" in bootstrap
    assert "ensurePrepared" in bootstrap
    assert "diagnostics" in bootstrap
    assert "official_cache_not_ready" in bootstrap
    assert "dco_route" in bootstrap
    assert 'window.addEventListener("online"' in bootstrap
    assert "DCO_DESK_ACCESS_DENIED" in bootstrap
    assert "X-Almdina-Dco-Session-Restore" in bootstrap
    assert "ensureSessionReady" in bootstrap
    assert "settleFailedXhr" in bootstrap
    assert 'method: "GET"' in bootstrap
    assert "get_list_settings?doctype=Door%20Cutting%20Order" in bootstrap
    assert "window.frappe.csrf_token = token" in bootstrap
    assert "localStorage" not in bootstrap
    assert "indexedDB" not in bootstrap
    adapter = (ROOT / "public/js/door_cutting_order/official_cache/door_cutting_order_form_open_adapter.js").read_text(encoding="utf-8")
    assert "formLoaderFlight" in adapter
    assert "formResourcesFlight" in adapter
    assert "loadFormAsset" in adapter
    assert "load_asset" in adapter
    bootstrap_js = (ROOT / "public/js/dco_offline_bootstrap.js").read_text(encoding="utf-8")
    assert "completeOfflinePageOpen" in bootstrap_js
    assert "readCachedOfflinePageDoc" in bootstrap_js
    assert "hydrateOfflinePageDoctype" in bootstrap_js
    assert "pageview.show" in bootstrap_js
    assert "localPresentationReady" in adapter
    assert "recoverLocalPresentation" in adapter
    assert "isolateDcoFormEvents" in adapter
    assert "deferUntilLocalFormVisible" in adapter
    assert "body.classList.toggle(\"almdina-dco-open-preparing\"" not in adapter
    assert "frappe.after_server_call" not in adapter
    assert "prepareInFlight" in bootstrap
    assert "dco-offline-shell" not in bootstrap
    assert "window.location.replace" not in bootstrap
    cache = (ROOT / "public/js/door_cutting_order/official_cache/door_cutting_order_cache.js").read_text(encoding="utf-8")
    assert "renew_verified_access" in cache
    assert "storedContextUnexpired" in cache
    route = (ROOT / "public/js/dco_offline_route.js").read_text(encoding="utf-8")
    assert "/view/" in route or 'parts[0].toLowerCase() === "view"' in route
    assert "deskDocumentKey" in route


def test_native_dco_list_is_the_only_listview_offline_fallback():
    list_view = (ROOT / "public/js/door_cutting_order/list_view/door_cutting_order_list.js").read_text(encoding="utf-8")
    assert "frappe.views.ListView.prototype" in list_view
    assert "bindOfflineListRefresh" in list_view
    assert "__almdinaDcoOriginalListRefresh" in list_view
    assert "refresh_now" in list_view
    assert "listview.render();" in list_view
    assert "listview.after_render();" in list_view
    assert "loadLocalList(listview)" in list_view
    assert "installDcoListSettingsGet" in list_view
    assert "installDcoListFilterSetupGuard" in list_view
    assert 'type: "GET"' in list_view
    assert "frappe.desk.listview.get_list_settings" in list_view
    assert 'doctype !== "List Filter"' in list_view
    assert "waitForOfficialCache" in list_view
    assert "LIST_SERVER_BUDGET_MS" not in list_view
    assert "LIST_FILTER_BUDGET_MS" in list_view
    assert "LIST_SETTINGS_BUDGET_MS" in list_view
    assert "rejectLocalListAfterDenial" in list_view
    assert "showLocal().catch(() => {});" in list_view
    assert "navigator.onLine === false" not in list_view
    assert "no_change" in list_view
    assert "_dcoServerRefreshGeneration" in list_view
    assert "_dcoServerPaintToken" in list_view
    assert "_dcoListDeniedGeneration" in list_view
    translations = (ROOT / "translations" / "ar.csv").read_text(encoding="utf-8")
    assert "Local copy — {0} cached orders; this is not the server total." in list_view
    assert "نسخة محلية — {0} طلبات مخزّنة؛ هذا ليس إجمالي السيرفر." in translations


def test_form_open_adapter_keeps_original_formfactory():
    adapter = (ROOT / "public/js/door_cutting_order/official_cache/door_cutting_order_form_open_adapter.js").read_text(encoding="utf-8")
    assert "class LocalFormFactory extends Base" in adapter
    assert "waitUntilEnabled" in adapter
    assert "hydrateDoctypeFromLocalCache" in adapter
    assert "navigator.onLine" not in adapter
    assert "You are viewing a local copy of this order. Checking for the latest version." in adapter
    assert "dco-offline-shell" not in adapter
    worker = (ROOT / "www" / "dco-service-worker.js").read_text(encoding="utf-8")
    assert "DCO_DESK_ACCESS_DENIED" in worker
    assert "DCO_DESK_SHELL_UPDATED" in worker
    assert "cache: \"no-store\"" in worker
    translations = (ROOT / "translations" / "ar.csv").read_text(encoding="utf-8")
    assert "أنت تشاهد نسخة محلية من الطلب، جارٍ التحقق من أحدث نسخة." in translations
    assert "أنت تشاهد نسخة محلية من الطلب." in translations
