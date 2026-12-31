from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
import json
import os
import time
from zipfile import ZipFile
from io import BytesIO

import pytest

from almdina_erp.tests.test_v1_safety import fixture
from almdina_erp.almdina_erp.domain.cutting.search_trace import observe_search, trace_enabled
from almdina_erp.almdina_erp.domain.cutting.v1_foundation import CandidateStore, Deadline, run_operators
from almdina_erp.almdina_erp.application.cutting.inspector import Recorder, replay, compare
from almdina_erp.almdina_erp.presentation.cutting.inspector import bundle


def collect(mode="full", **options):
    context, plan = fixture()
    store = CandidateStore(context)
    recorder = Recorder(mode, **options)
    with observe_search(recorder):
        recorder.problem(context)
        bad = deepcopy(plan)
        bad["sheets"][0]["pieces"].pop()
        for candidate in (bad, plan, plan):
            store.offer(candidate, "fixture", (), Deadline(10))
        recorder.publish(store.snapshot()[0].plan)
    return store.snapshot(), recorder.report()


def test_off_and_deterministic_decisions():
    assert not trace_enabled()
    baseline, off = collect("off")
    recorded, report = collect()
    assert baseline == recorded
    assert not off["events"]
    assert [c["reason"] for c in report["candidates"]] == [
        "identity_mismatch", "certified", "retained", "duplicate_payload", "published"]
    assert report["candidates"][2]["after"] == [1]
    assert report["performance"]["first_valid_ms"] is not None
    assert not trace_enabled()


def test_replay_integrity_and_isolation():
    _, report = collect()
    frame = report["candidates"][-1]["frame"]
    sheets = replay(report["geometry"], frame)
    assert len(sheets[0]["pieces"]) == 4
    sheets[0]["pieces"][0]["x"] = 99
    assert replay(report["geometry"], frame) != sheets
    report["geometry"]["boards"][report["geometry"]["frames"][frame][0]]["w"] = 99
    with pytest.raises(ValueError):
        replay(report["geometry"], frame)


def test_quota_and_concurrency():
    with ThreadPoolExecutor(4) as threads:
        reports = list(threads.map(lambda _: collect(max_events=1)[1], range(4)))
    assert len({r["manifest"]["run_id"] for r in reports}) == 4
    for report in reports:
        assert report["coverage"]["status"] == "TRUNCATED"
        assert report["coverage"]["lost"]
        assert report["candidates"][-1]["reason"] == "published"
    assert not collect("summary")[1]["geometry"]["frames"]
    focused = collect("focused", focus={"piece_instance_id": "missing"})[1]
    assert [c["reason"] for c in focused["candidates"]] == ["published"]


def test_bundle_and_comparison():
    _, report = collect()
    report["summary"]["label"] = "</script><script>alert(1)</script>"
    with ZipFile(BytesIO(bundle(report))) as archive:
        assert b"</script><script>alert(1)" not in archive.read("report.html")
        assert json.loads(archive.read("trace.json")) == report["events"]
    assert compare(report, collect()[1])["same_settings"]
    other = deepcopy(report)
    other["manifest"]["input_hash"] = "different"
    with pytest.raises(ValueError):
        compare(report, other)


def test_scope_and_expiry_storage():
    from almdina_erp.almdina_erp.infrastructure.frappe.inspector_store import EvidenceStore

    class Cache(dict):
        def set_value(self, key, value, expires_in_sec):
            assert expires_in_sec == 600
            self[key] = value

        def get_value(self, key):
            return self.get(key)

        def delete_value(self, key):
            self.pop(key, None)

    cache = Cache()
    _, report = collect()
    key = report["manifest"]["run_id"]
    store = EvidenceStore(cache, "site", "user", "order")
    store.put(report)
    assert store.get(key) == report
    for scope in (("other", "user", "order"), ("site", "other", "order"), ("site", "user", "other")):
        assert EvidenceStore(cache, *scope).get(key) is None
    assert store.get("../" + key) is None
    for _ in range(12):
        other = Recorder().report()
        store.put(other)
    assert store.get(key) is None
    assert store.get(other["manifest"]["run_id"]) == other
    cache.clear()
    assert store.get(other["manifest"]["run_id"]) is None


def test_inspector_service_scope_and_download(monkeypatch):
    from contextlib import contextmanager
    from types import SimpleNamespace
    from almdina_erp.tests.frappe_test_stub import install_if_unavailable
    install_if_unavailable()
    from almdina_erp.almdina_erp.services import masar_inspector as svc
    from almdina_erp.almdina_erp.domain.cutting.plan_settings import normalize_plan_settings

    class Cache(dict):
        def set_value(self, key, value, expires_in_sec):
            self[key] = value

        def get_value(self, key):
            return self.get(key)

    @contextmanager
    def lease(self):
        yield True

    def throw(message, exception):
        raise exception(message)

    site = "almadina-2.horizontechco.com"
    for key, value in {"MASAR_INSPECTOR": "1", "MASAR_NESTING_ENGINE": "unified_v1",
                       "MASAR_ACCEPTANCE_SITE": site, "MASAR_INSPECTOR_OWNER": "cutting-qa"}.items():
        monkeypatch.setenv(key, value)
    monkeypatch.setattr(svc.frappe, "cache", Cache(), raising=False)
    monkeypatch.setattr(svc.frappe, "lang", "ar", raising=False)
    monkeypatch.setattr(svc.frappe, "local", SimpleNamespace(site=site, response={}))
    monkeypatch.setattr(svc.frappe, "session", SimpleNamespace(user="cutting-qa"))
    monkeypatch.setattr(svc.frappe, "throw", throw)
    monkeypatch.setattr(svc.EvidenceStore, "lease", lease)
    order = SimpleNamespace(name="TEST")
    source = SimpleNamespace(kerf_mm=3)
    settings = normalize_plan_settings(optimization_mode="smart", machine_type="CNC Router",
        optimization_time_limit_sec=3, kerf_mm=3, preferred_trim_mm=0, deduct_edge_thickness=True)
    _, snapshot = fixture()
    monkeypatch.setattr(svc, "_preview_order", lambda name: order)
    monkeypatch.setattr(svc, "_system_draft", lambda *args: source)
    monkeypatch.setattr(svc, "_settings_from_plan", lambda plan: settings)
    monkeypatch.setattr(svc, "_apply_factory_settings", lambda values: None)
    monkeypatch.setattr(svc, "_settings_authority", lambda *args: None)
    monkeypatch.setattr(svc, "_validated_candidates", lambda *args: ({"id": {"snapshot": snapshot}}, []))

    assert svc.available("TEST")
    monkeypatch.delenv("MASAR_INSPECTOR_OWNER")
    assert not svc.available("TEST")
    monkeypatch.setenv("MASAR_INSPECTOR_OWNER", "Guest")
    svc.frappe.session.user = "Guest"
    assert not svc.available("TEST")
    svc.frappe.session.user = "cutting-qa"
    monkeypatch.setenv("MASAR_INSPECTOR_OWNER", "cutting-qa")
    with pytest.raises(svc.frappe.ValidationError):
        svc.run("TEST", "wrong")
    run_id = svc.run("TEST", "full")["run_id"]
    assert 'dir="rtl"' in svc.view("TEST", run_id)
    svc.download("TEST", run_id)
    assert svc.frappe.local.response["filecontent"].startswith(b"PK")
    svc.frappe.session.user = "another-user-with-order-access"
    assert not svc.available("TEST")
    with pytest.raises(svc.frappe.PermissionError):
        svc.run("TEST", "full")
    assert not trace_enabled()
    with pytest.raises(svc.frappe.PermissionError):
        svc.download("TEST", run_id)
    # Even after an owner change, the previous user's report stays private.
    monkeypatch.setenv("MASAR_INSPECTOR_OWNER", svc.frappe.session.user)
    assert svc.available("TEST")
    with pytest.raises(svc.frappe.PermissionError):
        svc.download("TEST", run_id)
    svc.frappe.session.user = "cutting-qa"
    monkeypatch.setenv("MASAR_INSPECTOR_OWNER", "cutting-qa")
    svc.frappe.local.site = "almadina.horizontechco.com"
    monkeypatch.setenv("MASAR_ACCEPTANCE_SITE", svc.frappe.local.site)
    assert not svc.available("TEST")


def test_observer_failure_is_contained():
    class Broken:
        def emit(self, *args, **kwargs):
            raise RuntimeError()

        def failure(self, *args):
            raise RuntimeError()

    context, plan = fixture()
    with observe_search(Broken()):
        store = CandidateStore(context)
        assert store.offer(plan, "test", (), Deadline(10))
    assert not trace_enabled()


def test_shape_replay():
    from almdina_erp.tests.joint_nesting_cases import glass, regular
    from almdina_erp.almdina_erp.domain.cutting.primitives import expand_piece_groups
    from almdina_erp.almdina_erp.domain.cutting.unified_nesting import search, Constraints
    source = [glass(80, 80, margin=50), glass(65, 65, margin=50), regular(22, 22, 2)]
    pieces = expand_piece_groups([dict(row, piece_instance_id=f"row-{i}") for i, row in enumerate(source)])
    recorder = Recorder("full")
    with observe_search(recorder):
        plans, _ = search(pieces, Constraints(80, 80, .5), time.monotonic() + 3)
        recorder.publish(plans[0])
    report = recorder.report()
    assert not report["coverage"]["errors"]
    rows = replay(report["geometry"], report["candidates"][-1]["frame"])[0]["pieces"]
    assert sum(bool(p["holes"]) for p in rows) == 2
    assert sum(bool(p.get("glass_host_piece_id")) for p in rows) == 3
    assert any(e["kind"] == "nesting" for e in report["events"])


def test_measured_decisions_and_report_boundaries():
    from almdina_erp.almdina_erp.domain.cutting.evaluation import validate_plan
    context, plan = fixture()
    pieces, settings = context.read()
    plan["sheets"][0]["pieces"][0]["x"] = -2
    recorder = Recorder("full")
    with observe_search(recorder):
        assert validate_plan(plan, pieces, 100, 100, kerf_cm=.3)
        recorder.publish(plan)
    report = recorder.report()
    assert any(e.get("reason") == "outside_board" for e in report["events"])
    assert report["candidates"][-1]["frame"]
    assert report["performance"]["cpu_ms"] >= 0
    assert report["manifest"]["schema"] == "masar.inspector/1"
    assert b'dir="ltr"' in bundle_html(report, "en")
    assert b'dir="rtl"' in bundle_html(report, "ar")


def bundle_html(report, language):
    with ZipFile(BytesIO(bundle(report, language))) as archive:
        return archive.read("report.html")


def test_input_allowlist_and_setting_equivalence():
    context, plan = fixture()
    pieces, settings = context.read()
    pieces[0].update(notes="private note", customer="private customer", price=42)
    recorder = Recorder("full")
    recorder.configure(pieces, settings)
    assert "private" not in json.dumps(recorder.report())
    assert "price" not in json.dumps(recorder.report())
    other = Recorder("full")
    other.configure(pieces, dict(settings, kerf=.5))
    with pytest.raises(ValueError):
        compare(recorder.report(), other.report())


def test_overflow_and_failure():
    recorder = Recorder("full")
    with observe_search(recorder):
        for i in range(20):
            recorder.emit("position", piece_instance_id="x"*300000, x=i)
    report = recorder.report()
    assert report["coverage"]["status"] == "TRUNCATED"
    assert report["coverage"]["lost"]["position"]
    assert len(json.dumps(report)) < 12_000_000


def test_external_result_contract():
    from almdina_erp.almdina_erp.application.cutting.inspector import link_external
    _, report = collect()
    manifest = report["manifest"]
    result = dict(engine="CutNest CNC", version="recorded", input_hash=manifest["input_hash"],
                  settings_hash=manifest["settings_hash"], boards=1, elapsed_ms=120,
                  source_sha256="a"*64, validation="external")
    assert link_external(report, result)["reported"] == result
    for changes in (dict(settings_hash="wrong"), dict(boards=-1), dict(engine="other"),
                    dict(input_hash="wrong"), dict(elapsed_ms=float("nan")), dict(customer="x")):
        with pytest.raises(ValueError):
            link_external(report, dict(result, **changes))


def test_cancellation_and_deadline():
    context, _ = fixture()
    for budget, expected in ((Deadline(2, cancelled=lambda: True), "CANCELLED"),
                             (Deadline(0), "TIMEOUT")):
        recorder = Recorder("full")
        with observe_search(recorder):
            assert not run_operators(context, budget, CandidateStore(context), [("test", lambda: None)])
        assert any(e.get("status") == expected for e in recorder.report()["events"])


@pytest.mark.skipif(os.name != "posix", reason="V1 uses fork")
def test_worker_outcomes():
    context, plan = fixture()
    def worker(ctx, budget, inputs):
        from almdina_erp.almdina_erp.domain.cutting.search_trace import trace_event
        trace_event("attempt", name="child")
        yield plan
    def failure(*args):
        raise ValueError("private")
    def slow(*args):
        from almdina_erp.almdina_erp.domain.cutting.search_trace import trace_event
        trace_event("attempt", name="before_timeout")
        time.sleep(2)
        yield plan
    recorder = Recorder("full")
    with observe_search(recorder):
        trace = run_operators(context, Deadline(3), CandidateStore(context),
            [("worker", worker), ("failure", failure), ("slow", slow)],
            allocate=lambda index, budget: (1, 1, .1)[index])
    assert [row["error"] for row in trace] == [None, "RuntimeError", "Timeout"]
    report = recorder.report()
    assert any(e.get("name") == "child" for e in report["events"])
    assert any(e.get("name") == "before_timeout" for e in report["events"])
    assert "private" not in json.dumps(report)
    assert report["coverage"]["status"] == "PARTIAL"

def test_pressure_preserves_worker_evidence_and_totals():
    from almdina_erp.almdina_erp.domain.cutting.search_trace import trace_event

    parent = Recorder("full")
    worker = parent.worker()
    with observe_search(worker):
        for i in range(12000):
            trace_event("span_start", name="packing", method="x" * 100)
            trace_event("position", piece_instance_id="a", x=i)
        trace_event("stop", reason="deadline")
    worker.finish_worker()
    parent.merge_worker(worker)
    report = parent.report()
    assert report["coverage"]["counts"]["position"] == 12000
    assert report["coverage"]["lost"]["position"] > 11000
    assert report["events"][-1]["reason"] == "deadline"
    assert not report["coverage"]["errors"]


def test_inspector_filters_handle_count_and_identity_list(tmp_path):
    import shutil
    import subprocess
    from almdina_erp.almdina_erp.presentation.cutting.inspector import html

    if not shutil.which("node"):
        pytest.skip("Node is required for the filter contract")
    _, report = collect()
    source = html(report).decode().split("<script>")[-1].split("</script>")[0]
    start = source.index("function values(")
    end = source.index("function matches(")
    script = tmp_path / "filters.js"
    script.write_text("const valuesByEvent=new Map();\n" + source[start:end] + """
const assert=require("node:assert/strict");
assert.deepEqual(values({id:"a",pieces:43},"piece_instance_id"),[]);
assert.deepEqual(values({id:"b",pieces:["p1","p2"]},"piece_instance_id"),["p1","p2"]);
""", encoding="utf8")
    subprocess.run(["node", str(script)], check=True)


def test_two_million_probes_leave_room_for_engine_evidence():
    from almdina_erp.almdina_erp.domain.cutting.search_trace import position, trace_event

    context, plan = fixture()
    recorder = Recorder("full", max_events=64)
    with observe_search(recorder):
        recorder.problem(context)
        row = {"piece_instance_id": "a:1"}
        for _ in range(2_000_000):
            position(row, 0, 0, "chosen")
        trace_event("operator_start", operator="checkpoint122", allocation_sec=1)
        assert CandidateStore(context).offer(plan, "checkpoint122", (), Deadline(10))
        trace_event("operator_end", operator="checkpoint122", status="COMPLETED")
    report = recorder.report()
    assert report["coverage"]["counts"]["position"] >= 2_000_000
    assert report["coverage"]["lost"]["position"] > 1_990_000
    assert [c["reason"] for c in report["candidates"]] == ["certified", "retained"]
    assert report["events"][-1]["kind"] == "operator_end"
