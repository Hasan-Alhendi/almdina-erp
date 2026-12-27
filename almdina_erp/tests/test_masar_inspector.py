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
