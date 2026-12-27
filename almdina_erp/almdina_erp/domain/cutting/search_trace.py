"""Optional, request-local observation port. No storage or presentation here."""

from __future__ import annotations

from contextlib import contextmanager
from contextvars import ContextVar
from typing import Any, Protocol


class WorkerEvidence(Protocol):
    def emit(self, kind: str, **data: Any) -> Any: ...
    def failure(self, boundary: str, error: Exception) -> None: ...
    def finish_worker(self) -> None: ...


class SearchTraceSink(Protocol):
    def emit(self, kind: str, **data: Any) -> Any: ...
    def sample_position(self) -> bool: ...
    def worker(self) -> WorkerEvidence | None: ...
    def failure(self, boundary: str, error: Exception) -> None: ...


class NullSink:
    def emit(self, kind: str, **data: Any) -> None:
        return None

    def failure(self, boundary: str, error: Exception) -> None:
        return None

    def worker(self):
        return None


NULL_SINK = NullSink()
_sink: ContextVar[SearchTraceSink] = ContextVar(
    "cutting_search_sink", default=NULL_SINK
)
_span: ContextVar[str | None] = ContextVar("cutting_search_span", default=None)


def trace_enabled() -> bool:
    return _sink.get() is not NULL_SINK


def _sample_position(sink):
    sample = getattr(sink, "sample_position", None)
    try:
        return sample is None or sample()
    except Exception as error:
        try:
            sink.failure("position", error)
        except Exception:
            pass
        return False


def trace_event(kind: str, **data: Any) -> Any:
    sink = _sink.get()
    if sink is NULL_SINK:
        return None
    if kind == "position" and not _sample_position(sink):
        return None
    return _emit(sink, kind, data)


def _emit(sink, kind, data):
    try:
        return sink.emit(kind, span_id=_span.get(), **data)
    except Exception as error:
        # Observer failure cannot change a manufacturing result. The collector
        # keeps a separate loss counter, independent of the event quota.
        try:
            sink.failure(kind, error)
        except Exception:
            pass  # Even a broken external observer cannot affect manufacturing.
        return None


@contextmanager
def observe_search(sink: SearchTraceSink | None):
    token = _sink.set(sink or NULL_SINK)
    parent = _span.set(None)
    try:
        yield sink
    finally:
        _span.reset(parent)
        _sink.reset(token)


@contextmanager
def span(name, **data):
    if not trace_enabled():
        yield
        return
    key = trace_event("span_start", name=name, **data)
    token = _span.set(key)
    try:
        yield
    except BaseException as error:
        trace_event("span_end", name=name, status="FAILED", error=type(error).__name__)
        raise
    else:
        trace_event("span_end", name=name, status="COMPLETED")
    finally:
        _span.reset(token)


def traced(name):
    """Observe actual calls. Do not retain arguments or generator locals."""
    from functools import wraps

    def decorate(function):
        @wraps(function)
        def wrapper(*args, **kwargs):
            if not trace_enabled():
                return function(*args, **kwargs)
            with span(name):
                return function(*args, **kwargs)
        return wrapper
    return decorate


def worker_trace():
    """Fork-local buffer. Never share a mutable sink across the pipe."""
    sink = _sink.get()
    if sink is NULL_SINK:
        return None
    try:
        return sink.worker()
    except Exception as error:
        try:
            sink.failure("worker", error)
        except Exception:
            pass
        return None


def candidate(plan, reason, **data):
    if trace_enabled():
        return trace_event("candidate", plan=plan, reason=reason, **data)


def position(row, x, y, reason, **data):
    sink = _sink.get()
    if sink is not NULL_SINK and _sample_position(sink):
        _emit(sink, "position", dict(piece_instance_id=row.get("piece_instance_id"),
              x=x, y=y, turns=row.get("corner_rotation_quarter_turns"),
              rotated=row.get("rotated"), mirrored=row.get("mirrored"), reason=reason, **data))
