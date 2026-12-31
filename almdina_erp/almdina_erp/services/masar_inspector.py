"""QA-only diagnostics. Every read rechecks the live preview authority."""
import json
import os

import frappe
from frappe import _

from ..application.cutting.inspector import Recorder, compare, link_external
from ..application.cutting.version import ENGINE_VERSION
from ..domain.cutting.plan_settings import plan_settings_field_values, settings_for_system_search
from ..domain.cutting.search_trace import observe_search
from ..domain.cutting.tool_diameters import TOOL_DIAMETER_FIELDS, diameters_for_record
from ..domain.security.authorization import Capability
from ..infrastructure.frappe.inspector_store import EvidenceStore
from ..infrastructure.frappe.v1_qa_engine import unified_v1_enabled_for_site
from ..presentation.cutting.inspector import bundle, html
from .cutting_plan_preview_service import (
    _apply_factory_settings, _preview_order, _settings_authority, _settings_from_plan,
    _system_draft, _validated_candidates,
)


def _enabled():
    site = str(getattr(frappe.local, "site", "") or "")
    owner = os.environ.get("MASAR_INSPECTOR_OWNER", "").strip()
    return (
        os.environ.get("MASAR_INSPECTOR") == "1"
        and unified_v1_enabled_for_site(site)
        and owner not in ("", "Guest")
        and frappe.session.user == owner
    )


def _access(order_name):
    if not _enabled():
        frappe.throw(_("Inspector unavailable"), frappe.PermissionError)
    order = _preview_order(order_name)
    return order, EvidenceStore(frappe.cache, frappe.local.site, frappe.session.user, order.name)


def _read(store, run_id):
    report = store.get(run_id)
    if report is None:
        frappe.throw(_("Evidence unavailable or expired"), frappe.PermissionError)
    return report


@frappe.whitelist(methods=["POST"])
def available(order_name: str):
    if not _enabled():
        return False
    try:
        _access(order_name)
    except (frappe.PermissionError, frappe.ValidationError):
        return False
    return True


@frappe.whitelist(methods=["POST"])
def run(order_name: str, mode: str = "summary", piece_instance_id: str = ""):
    order, store = _access(order_name)
    if mode not in ("summary", "full", "focused") or (mode == "focused" and not piece_instance_id):
        frappe.throw(_("Invalid inspection mode"), frappe.ValidationError)
    focus = {"piece_instance_id": piece_instance_id} if mode == "focused" else None
    if len(piece_instance_id) > 160:
        frappe.throw(_("Invalid inspection mode"), frappe.ValidationError)
    source = _system_draft(order, Capability.RECALCULATE_PLAN)
    settings = plan_settings_field_values(settings_for_system_search(_settings_from_plan(source)))
    diameters = diameters_for_record(source, kerf_mm=settings["kerf_mm"])
    settings.update({field: diameters[field] for field in TOOL_DIAMETER_FIELDS})
    _apply_factory_settings(settings)
    _settings_authority(order, source, settings)
    with store.lease() as acquired:
        if not acquired:
            frappe.throw(_("Another inspection is running"), frappe.ValidationError)
        recorder = Recorder(mode, focus=focus, version=ENGINE_VERSION)
        recorder.inspection_settings = settings
        with observe_search(recorder):
            try:
                candidates, _seeds = _validated_candidates(order, source, settings)
            except Exception as error:
                recorder.failure("preview", error)
                recorder.emit("stop", reason="preview_failed", error=type(error).__name__)
            else:
                for candidate in candidates.values():
                    recorder.publish(candidate["snapshot"])
        report = recorder.report()
        store.put(report)
        return {"run_id": recorder.run_id, "status": report["coverage"]["status"]}


@frappe.whitelist(methods=["POST"])
def view(order_name: str, run_id: str):
    _order, store = _access(order_name)
    return html(_read(store, run_id), frappe.lang, _).decode()


@frappe.whitelist(methods=["POST"])
def download(order_name: str, run_id: str):
    _order, store = _access(order_name)
    content = bundle(_read(store, run_id), frappe.lang, _)
    frappe.local.response.update(type="download", filename=f"masar-{run_id}.zip",
                                 filecontent=content, content_type="application/zip")


@frappe.whitelist(methods=["POST"])
def compare_runs(order_name: str, first: str, second: str):
    _order, store = _access(order_name)
    try:
        return compare(_read(store, first), _read(store, second))
    except ValueError:
        frappe.throw(_("Different inputs or settings"), frappe.ValidationError)



@frappe.whitelist(methods=["POST"])
def import_result(order_name: str, run_id: str, result: str):
    _order, store = _access(order_name)
    report = _read(store, run_id)
    try:
        if not isinstance(result, str) or len(result) > 4000:
            raise ValueError("invalid result size")
        return link_external(report, json.loads(result))
    except ValueError:
        frappe.throw(_("Invalid external benchmark result"), frappe.ValidationError)
