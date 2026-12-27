"""Request-local MASAR evidence. Only explicit engineering fields cross this boundary."""
from collections import Counter
from copy import deepcopy
from hashlib import sha256
import json
import math
import re
import sys
import time
from uuid import uuid4

from ...domain.cutting.dxf_geometry import polygon_area
from ...domain.cutting.glass_opening_nesting import (
    finished_part_geometry_cm, material_outline_cm, raw_special_reservation_cm,
)
from ...domain.cutting.plan_portfolio import geometry_signature
from ...domain.cutting.search_trace import trace_event

SCHEMA = "masar.inspector/1"
MODES = ("off", "summary", "full", "focused")
FOCUS = {"piece_instance_id", "sheet_no", "operator", "candidate_id", "group"}
LIMITS = {"events": 12000, "bytes": 4_000_000, "geometry": 2_000_000,
          "final_bytes": 1_000_000, "worker_bytes": 384_000}
POSITION_SAMPLES = 128
DETAIL_KINDS = {"position", "positions", "state", "group", "comparison", "pruning"}
REPEATED_SPANS = {"packing", "pack_with_stable_kerf", "_run_preordered_method", "_accept_candidate"}
GALLERY_REASONS = {"published", "retained", "application_final", "snapshot_valid", "checkpoint_stage"}
FRAME_REASONS = {"published", "checkpoint_stage"}


def detail_event(kind, data):
    return (
        kind in DETAIL_KINDS
        or kind in ("span_start", "span_end") and data.get("name") in REPEATED_SPANS
        or kind == "candidate" and not (
            data.get("admission") or data.get("reason") in GALLERY_REASONS
            or data.get("reason") == "certified"
        )
    )


SOURCE = ("id", "piece_instance_id", "source_piece_no", "copy_no", "piece_type", "width_cm",
          "length_cm", "allow_rotation", "clipped_corner_position", "clipped_corner_width_cm",
          "clipped_corner_length_cm", "special_shape_geometry_json", "liner_specs_json",
          "extra_double", "extra_liner", "extra_back_groove", "extra_recessed_handle_cutout",
          "deduct_edge_thickness", "group_qty")
POSE = ("id", "piece_instance_id", "source_piece_no", "copy_no", "piece_type", "x", "y", "w", "h",
        "rotated", "mirrored", "placement_rotation_deg", "corner_rotation_quarter_turns",
        "glass_host_piece_id", "extra_double", "extra_liner", "extra_back_groove",
        "extra_recessed_handle_cutout")
METRICS = ("industrial_metrics", "industrial_rank", "score", "finished_geometry_area_m2",
           "envelope_area_m2", "reserved_material_area_m2", "unfinished_stock_count", "total_board_area_m2", "waste_area_m2")
GAPS = ("native_internal_positions", "checkpoint_compiled_search", "unvisited_space",
        "unreported_stop_causes", "machine_nc", "intermediate_mutations")


def encoded(value):
    return json.dumps(value, sort_keys=True, allow_nan=False, separators=(",", ":")).encode()


def snapshot_record(value):
    """Detach event payloads while retaining references to immutable values."""
    if isinstance(value, dict):
        return {key: snapshot_record(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [snapshot_record(item) for item in value]
    return value


def digest(value):
    return sha256(encoded(value)).hexdigest()


def select(row, keys):
    return {k: row[k] for k in keys if k in row}


def board_record(sheet):
    board = select(sheet, ("sheet_no", "w", "h", "applied_trim_width_cm", "applied_trim_length_cm"))
    board["pieces"] = []
    for row in sheet["pieces"]:
        shape = finished_part_geometry_cm(row)
        outline = material_outline_cm(row)
        if shape is not None and outline is not None:
            board["pieces"].append(dict(select(row, POSE), outer=outline, holes=shape.holes))
        else:
            reservation = raw_special_reservation_cm(row)
            if reservation is None:
                raise ValueError("unproven_contour")
            board["pieces"].append(dict(select(row, POSE), outer=None, holes=[], stock_reservation=reservation))
    return snapshot_record(board)


def replay(geometry, frame):
    keys = geometry["frames"][frame]
    if digest(keys) != frame:
        raise ValueError("frame mismatch")
    boards = [geometry["boards"][key] for key in keys]
    if any(digest(board) != key for key, board in zip(keys, boards)):
        raise ValueError("board mismatch")
    return deepcopy(boards)


def compare(left, right):
    a, b = left["manifest"], right["manifest"]
    if a["schema"] != b["schema"] or not a["input_hash"] or a["input_hash"] != b["input_hash"]:
        raise ValueError("different problems")
    if a["settings_hash"] != b["settings_hash"]:
        raise ValueError("different settings")
    return dict(same_settings=True, runs=[r["manifest"]["run_id"] for r in (left, right)],
                results=[r["summary"].get("published", []) for r in (left, right)],
                performance=[r["performance"] for r in (left, right)])


def link_external(report, result):
    """External evidence is a claim tied to a case, never a certified MASAR plan."""
    required = {"engine", "version", "input_hash", "settings_hash", "boards", "elapsed_ms",
                "source_sha256", "validation"}
    if not isinstance(result, dict) or set(result) != required:
        raise ValueError("invalid contract")
    manifest = report["manifest"]
    if (result["engine"] not in ("CutNest CNC", "Cutting Optimization Pro", "MASAR")
            or not isinstance(result["version"], str) or not 1 <= len(result["version"]) <= 100
            or result["validation"] != "external"
            or not isinstance(result["source_sha256"], str)
            or not re.fullmatch("[a-f0-9]{64}", result["source_sha256"])
            or type(result["boards"]) is not int or result["boards"] < 1
            or type(result["elapsed_ms"]) not in (int, float)
            or not 0 <= result["elapsed_ms"] <= 1e12 or not math.isfinite(result["elapsed_ms"])
            or not manifest["input_hash"] or result["input_hash"] != manifest["input_hash"]
            or result["settings_hash"] != manifest["settings_hash"]):
        raise ValueError("incompatible evidence")
    return {"run_id": manifest["run_id"], "reported": dict(result)}


class WorkerJournal:
    """Single writer, bounded shared memory. Publish a record only after its bytes are complete."""
    def __init__(self):
        import multiprocessing as mp
        self.buffer = mp.RawArray("B", LIMITS["worker_bytes"])
        self.length = mp.RawValue("I", 0)

    def append(self, value, *, reserve=0):
        line = encoded(value) + b"\n"
        start = self.length.value
        end = start + len(line)
        if end + reserve > len(self.buffer):
            return False
        memoryview(self.buffer).cast("B")[start:end] = line
        self.length.value = end
        return True

    def records(self):
        for line in bytes(self.buffer[:self.length.value]).splitlines():
            yield json.loads(line)


class Recorder:
    def __init__(self, mode="summary", *, focus=None, max_events=LIMITS["events"], version="unknown"):
        if mode not in MODES or (mode == "focused" and (not focus or not set(focus) <= FOCUS)):
            raise ValueError("invalid mode or focus")
        self.mode = mode
        self.focus = focus or {}
        self.max_events = min(max_events, LIMITS["events"])
        self.details_used = self.detail_events = self.position_seen = self.position_sampled = 0
        self.engine_wall_ms = 0.
        self.start = time.monotonic()
        self.cpu = time.process_time()
        self.run_id = uuid4().hex
        self.version = version
        self.events = []
        self.geometry = {"frames": {}, "boards": {}}
        self.inputs = []
        self.settings = {}
        self.input_hash = ""
        self.counts = Counter()
        self.lost = Counter()
        self.errors = Counter()
        self.used = self.shapes = self.final_used = 0
        self.sequence = 0
        self.first_valid = self.best_at = None
        self.best = None
        self.best_history = []
        self.published = []
        self.inspection_settings = {}
        self.worker_cpu = 0
        self.worker_peak = None
        self.worker_id = None
        self.journal = None
        self.sent_boards = set()
        self.parent_span = None
        self.operator = None
        self.operator_scope = None
        self.spans = {}
        self.cost = 0.

    def sample_position(self):
        if self.mode == "off":
            return False
        self.position_seen += 1
        if self.mode == "summary" or self.position_sampled >= POSITION_SAMPLES:
            return False
        # Keep a sample near startup and spread the remaining sample over the run.
        if self.position_seen <= POSITION_SAMPLES // 2 or self.position_seen % 1024 == 0:
            self.position_sampled += 1
            return True
        return False

    def position_totals(self):
        counts, lost = self.counts.copy(), self.lost.copy()
        omitted = self.position_seen - self.position_sampled
        counts["position"] += omitted
        if self.mode != "summary":
            lost["position"] += omitted
        return +counts, +lost

    def problem(self, context):
        pieces, settings = context.read()
        self.configure(pieces, settings)

    def configure(self, pieces, settings):
        if self.mode == "off":
            return
        # Hash all effective engine input except descriptive order metadata.
        self.input_hash = digest([{k:v for k,v in p.items() if k not in ("notes", "display_label")}
                                  for p in pieces])
        self.settings = json.loads(encoded(settings))
        if len(encoded(self.settings)) > 100_000:
            self.settings = {"fingerprint": digest(settings)}
            self.lost["settings"] += 1
        self.inputs = [select(p, SOURCE + tuple(k for k in p if k.startswith(
            ("glass_", "edge_", "extra_", "liner_", "handle_", "rear_groove_", "back_groove_"))
            and not any(word in k for word in ("cost", "price", "name", "notes", "customer", "rate"))))
                       for p in pieces]
        if len(encoded(self.inputs)) > 500_000:
            self.inputs = []
            self.lost["inputs"] += 1

    def failure(self, boundary, error):
        self.errors[boundary] += 1

    def worker(self):
        child = Recorder(self.mode, focus=self.focus, max_events=self.max_events)
        child.start = self.start
        child.worker_id = child.run_id
        child.journal = WorkerJournal()
        child.parent_span = self.parent_span
        child.operator = self.operator
        return child

    def finish_worker(self):
        peak = None
        if sys.platform == "linux":
            import resource
            peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        counts, lost = self.position_totals()
        self.journal.append(dict(counts=counts, lost=lost, errors=self.errors,
                                 cpu=time.process_time(), cost=self.cost, peak=peak))

    def merge_worker(self, child):
        counts = Counter()
        boards = {}
        for record in child.journal.records():
            if "event" not in record:
                self.counts.update(record["counts"])
                self.errors.update(record["errors"])
                self.lost.update(record["lost"])
                self.worker_cpu += record["cpu"]
                if sys.platform == "linux":
                    self.worker_peak = max(self.worker_peak or 0, record["peak"])
                self.cost += record["cost"]
                return
            event = record["event"]
            counts[event["kind"]] += 1
            if event.get("frame"):
                boards.update(record["boards"])
                self._geometry(event, record["keys"], {k: boards[k] for k in record["keys"]})
            self._append(event)
        self.counts.update(counts)
        self.errors["worker_tail"] += 1

    def publish(self, plan):
        trace_event("candidate", reason="published", plan=plan, slot=len(self.published) + 1)

    def _geometry(self, event, keys, boards):
        frame = digest(keys)
        if frame not in self.geometry["frames"]:
            fresh = {k: v for k, v in boards.items() if k not in self.geometry["boards"]}
            size = len(encoded(fresh)) + len(encoded(keys)) + 70
            if self.shapes + size > LIMITS["geometry"] and event.get("reason") != "published":
                self.lost["geometry"] += 1
                event.pop("frame", None)
                return
            if self.shapes + size > LIMITS["geometry"] + LIMITS["final_bytes"]:
                self.lost["geometry"] += 1
                event.pop("frame", None)
                return
            self.shapes += size
            self.geometry["boards"].update(fresh)
            self.geometry["frames"][frame] = keys
        event["frame"] = frame
        if event["kind"] == "candidate":
            rows = [p for key in keys for p in self.geometry["boards"][key]["pieces"]]
            event["contour_area_m2"] = sum(
                polygon_area(p["outer"]) - sum(polygon_area(hole) for hole in p["holes"])
                for p in rows if p["outer"] is not None) / 10000
            event["bounds_area_m2"] = sum(p["w"] * p["h"] for p in rows) / 10000

    def _capture(self, event, sheets):
        keys, boards = [], {}
        for sheet in sheets:
            board = board_record(sheet)
            key = digest(board)
            keys.append(key)
            boards[key] = board
        self._geometry(event, keys, boards)

    def _over_quota(self, final=False, detail=False, size=1):
        if final:
            return self.final_used + size > LIMITS["final_bytes"]
        if detail and (self.detail_events >= self.max_events // 8
                       or self.details_used + size > LIMITS["bytes"] // 8):
            return True
        return len(self.events) >= self.max_events or self.used + size > LIMITS["bytes"]

    def _append(self, event):
        kind = event["kind"]
        final = event.get("reason") == "published"
        detail = detail_event(kind, event)
        size = len(encoded(event)) + 1
        if self._over_quota(final, detail, size):
            self.lost[kind] += 1
            return
        reserve = 4096 + (LIMITS["worker_bytes"] // 2 if detail else 0)
        if self.journal is not None:
            record = {"event": event}
            if event.get("frame"):
                keys = self.geometry["frames"][event["frame"]]
                record.update(keys=keys, boards={k:self.geometry["boards"][k] for k in keys
                                                if k not in self.sent_boards})
            if not self.journal.append(record, reserve=reserve):
                self.lost[event["kind"]] += 1
                return
            if event.get("frame"):
                self.sent_boards.update(keys)
        if final:
            self.final_used += size
        else:
            self.used += size
        if detail:
            self.detail_events += 1
            self.details_used += size
        self.events.append(event)

    def emit(self, kind, span_id=None, **data):
        if self.mode == "off":
            return
        start = time.monotonic()
        try:
            return self._emit(kind, span_id, data, start)
        finally:
            self.cost += time.monotonic() - start

    def _emit(self, kind, span_id, data, now):
        if kind in ("problem", "application_input"):
            pieces = data.pop("pieces")
            settings = data.pop("settings")
            if kind == "application_input" or not self.input_hash:
                self.configure(pieces, settings)
            else:
                self.settings["engine_problem"] = json.loads(encoded(settings))
            data["piece_count"] = len(pieces)
        if kind == "worker_batch":
            self.merge_worker(data["child"])
            return
        if kind == "engine_timing":
            self.engine_wall_ms += data["elapsed_ms"]
        detail = detail_event(kind, data)
        final = data.get("reason") == "published"
        self.counts[kind] += 1
        self.sequence += 1
        if self.mode == "summary" and detail:
            return None
        worker_reserve = 4096 + (LIMITS["worker_bytes"] // 2 if detail else 0)
        if not final and (self._over_quota(detail=detail) or self.worker_id
                          and self.journal.length.value >= LIMITS["worker_bytes"] - worker_reserve):
            self.lost[kind] += 1
            return None
        key = f"{self.worker_id or self.run_id}:{self.sequence}"
        elapsed = round((now - self.start) * 1000, 3)
        active_span = self.parent_span if kind != "operator_start" else None
        if not self.worker_id and span_id != self.operator_scope and kind != "operator_end":
            active_span = None
        event = dict(id=key, kind=kind, at_ms=elapsed, span=active_span or span_id, **data)
        if self.worker_id:
            event.update(worker=self.worker_id, span=span_id or active_span)
        if kind == "span_start":
            self.spans[key] = elapsed
        if kind == "span_end":
            event["elapsed_ms"] = round(elapsed - self.spans.pop(span_id, elapsed), 3)
            event["span"] = span_id or active_span
        if kind == "operator_start":
            self.operator_scope = span_id
            self.parent_span = key
            self.operator = data["operator"]
        if self.operator:
            event.setdefault("operator", self.operator)
        if kind == "operator_end":
            self.parent_span = self.operator = self.operator_scope = None
        if kind == "worker_error":
            self.errors["worker"] += 1
        if kind == "candidate" and data.get("validation") == "passed" and self.first_valid is None:
            self.first_valid = elapsed
        if kind == "candidate" and data.get("incumbent") and len(self.best_history) < 1000:
            self.best_at = elapsed
            self.best_history.append({"at_ms": elapsed, "serial": data["serial"]})
            self.best = None
        plan = event.pop("plan", None)
        sheets = event.pop("sheets", None)
        if kind == "candidate":
            event["candidate_id"] = key
            if isinstance(plan, dict):
                sheets = plan.get("sheets") or []
                event.update(select(plan, METRICS))
                event["complete"] = not plan.get("unplaced") and bool(sheets)
                if self.inputs:
                    expected = Counter(p["piece_instance_id"] for p in self.inputs)
                    observed = Counter(p.get("piece_instance_id") for s in sheets for p in s["pieces"])
                    event["complete"] = event["complete"] and expected == observed
                    event["missing"] = list((expected-observed).elements())
                    event["unexpected"] = list((observed-expected).elements())
                event["method"] = plan.get("method_key")
                event["boards"] = len(sheets)
                event["unplaced"] = len(plan.get("unplaced") or [])
                event["pieces"] = [p.get("piece_instance_id") for s in sheets for p in s["pieces"]]
                try:
                    event["geometry_fingerprint"] = geometry_signature(plan)
                except (TypeError, ValueError, KeyError, AttributeError, ArithmeticError):
                    self.errors["fingerprint"] += 1
                    event["geometry_fingerprint"] = None
                if final:
                    event["unfinished_stock_count"] = sum(
                        raw_special_reservation_cm(piece) is not None
                        for sheet in sheets for piece in sheet["pieces"]
                    )
                    self.published.append(json.loads(encoded(select(event, (
                        "slot", "geometry_fingerprint", "boards", "industrial_rank", "industrial_metrics",
                        "unfinished_stock_count",
                    )))))
                if data["reason"] in ("retained", "published") and plan.get("industrial_rank"):
                    if self.first_valid is None:
                        self.first_valid = elapsed
                    if data.get("incumbent") or final and self.best is None:
                        self.best = event["geometry_fingerprint"]
                        self.best_at = elapsed
        if self.mode == "focused" and not final and kind not in (
                "span_start", "span_end", "operator_start", "operator_end", "problem",
                "application_input", "portfolio", "schedule", "worker_error"):
            for field, value in self.focus.items():
                if field == "piece_instance_id" and value in event.get("pieces", []):
                    continue
                if field == "sheet_no" and sheets and any(sh.get("sheet_no") == value for sh in sheets):
                    continue
                if event.get(field) != value:
                    return key
        if sheets is not None and self.mode != "summary":
            capture = kind != "candidate" or data.get("reason") in FRAME_REASONS or data.get("incumbent")
            if not capture:
                if data.get("reason") in GALLERY_REASONS:
                    self.lost["candidate_frames"] += 1
            elif final or self.shapes < LIMITS["geometry"]:
                try:
                    self._capture(event, sheets)
                except (TypeError, ValueError, KeyError, ArithmeticError, AttributeError):
                    self.errors["geometry"] += 1
            else:
                self.lost["geometry"] += 1
        self._append(snapshot_record(event))
        return key

    def report(self):
        events = sorted(self.events, key=lambda e: e["at_ms"])
        peak = None
        if sys.platform == "linux":
            import resource
            peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        counts, lost = self.position_totals()
        status = "PARTIAL" if self.errors else "TRUNCATED" if lost else "BOUNDED"
        settings = dict(self.settings)
        if self.inspection_settings:
            settings["preview"] = self.inspection_settings
        return dict(manifest=dict(schema=SCHEMA, run_id=self.run_id, version=self.version,
                                  input_hash=self.input_hash, settings_hash=digest(settings),
                                  mode=self.mode, focus=self.focus),
                    summary=dict(inputs=self.inputs, settings=settings, published=self.published),
                    events=events, geometry=self.geometry,
                    candidates=[e for e in events if e["kind"] == "candidate"],
                    performance=dict(wall_ms=round((time.monotonic()-self.start)*1000, 3),
                                     cpu_ms=round((time.process_time()-self.cpu)*1000, 3),
                                     engine_wall_ms=round(self.engine_wall_ms, 3),
                                     worker_cpu_ms=round(self.worker_cpu*1000, 3),
                                     process_peak_kib=peak, worker_peak_kib=self.worker_peak, observer_ms=round(self.cost*1000, 3),
                                     first_valid_ms=self.first_valid, best_at_ms=self.best_at,
                                     best_fingerprint=self.best, incumbents=self.best_history),
                    coverage=dict(status=status, lost=dict(lost), errors=dict(self.errors),
                                  counts=dict(counts), limits=dict(LIMITS, events=self.max_events, position_samples_per_process=POSITION_SAMPLES),
                                  gaps=list(GAPS)))
