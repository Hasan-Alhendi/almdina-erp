"""Experimental, request-local cooperation. Not wired into production dispatch."""
from copy import deepcopy
from dataclasses import dataclass
from hashlib import sha256
import json
import math
import time
from typing import Callable, Iterable, Protocol


@dataclass(frozen=True)
class ProblemContext:
    payload: str

    @classmethod
    def capture(cls, pieces, constraints):
        return cls(json.dumps([pieces, constraints], sort_keys=True, allow_nan=False))

    @property
    def fingerprint(self):
        return sha256(self.payload.encode()).hexdigest()

    def read(self):
        return json.loads(self.payload)


class Deadline:
    def __init__(self, seconds, *, cancelled=lambda: False):
        if not math.isfinite(seconds) or seconds < 0:
            raise ValueError('invalid budget')
        self.end = time.monotonic() + seconds
        self.cancelled = cancelled

    def remaining(self):
        return max(0., self.end - time.monotonic())

    def stopped(self):
        return self.cancelled() or self.remaining() == 0


@dataclass(frozen=True)
class Candidate:
    serial: int
    plan: dict
    operator: str
    parents: tuple[int, ...]


class CandidateStore:
    """Caller supplies the complete domain/industrial validation contract."""
    def __init__(self, context: ProblemContext, validate: Callable[[dict], bool]):
        self.context = context
        self._validate = validate
        self._items = []

    def snapshot(self):
        return deepcopy(tuple(self._items))

    def offer(self, plan, operator, parents):
        copy = deepcopy(plan)
        if copy.get('unplaced') or not self._validate(deepcopy(copy)):
            return False
        if any(item.plan == copy for item in self._items):
            return False
        self._items.append(Candidate(len(self._items) + 1, copy, operator, parents))
        return True


class Operator(Protocol):
    def __call__(self, context: ProblemContext, budget: Deadline,
                 candidates: tuple[Candidate, ...]) -> Iterable[dict]: ...


def run_operators(context, budget, store, operators: Iterable[tuple[str, Operator]]):
    """Sequential cooperative prototype; deadline is cooperative, not preemptive."""
    if store.context != context:
        raise ValueError('context mismatch')
    trace = []
    for name, operator in operators:
        if budget.stopped():
            break
        inputs = store.snapshot()
        parents = tuple(item.serial for item in inputs)
        start = time.monotonic()
        accepted = rejected = 0
        for plan in operator(context, budget, inputs):
            if budget.stopped():
                break
            if store.offer(plan, name, parents):
                accepted += 1
            else:
                rejected += 1
        trace.append(dict(operator=name, inputs=parents, accepted=accepted,
                          rejected=rejected, elapsed=time.monotonic()-start,
                          context=context.fingerprint))
    return trace
