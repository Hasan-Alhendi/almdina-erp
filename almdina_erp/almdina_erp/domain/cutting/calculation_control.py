"""Cooperative cancellation for cutting-plan search.

The optimizer remains deterministic when no token is bound. A bound token may
raise ``CalculationCancelled`` at safe loop and stage boundaries without
changing packing rules, kerf, or result selection for a completed search.
"""

from __future__ import annotations

from contextlib import contextmanager
from contextvars import ContextVar, Token
from typing import Iterator, Protocol


class CalculationCancelled(Exception):
    """Raised when a running calculation is asked to stop at a safe point."""


class CancellationToken(Protocol):
    def is_cancelled(self) -> bool: ...


_TOKEN: ContextVar[CancellationToken | None] = ContextVar(
    "almdina_cutting_cancellation_token",
    default=None,
)


def current_cancellation_token() -> CancellationToken | None:
    return _TOKEN.get()


def bind_cancellation_token(token: CancellationToken | None) -> Token:
    return _TOKEN.set(token)


def reset_cancellation_token(token: Token) -> None:
    _TOKEN.reset(token)


@contextmanager
def cancellation_scope(token: CancellationToken | None) -> Iterator[None]:
    handle = bind_cancellation_token(token)
    try:
        yield
    finally:
        reset_cancellation_token(handle)


def check_cancelled() -> None:
    token = _TOKEN.get()
    if token is not None and token.is_cancelled():
        raise CalculationCancelled()


def budget_exhausted(deadline: float | None, now: float) -> bool:
    """Return True when the search deadline has passed.

    Cancellation is checked first so a cancelled search never treats a partial
    timeout result as a completed plan.
    """

    check_cancelled()
    return deadline is not None and now >= deadline


__all__ = [
    "CalculationCancelled",
    "CancellationToken",
    "bind_cancellation_token",
    "budget_exhausted",
    "cancellation_scope",
    "check_cancelled",
    "current_cancellation_token",
    "reset_cancellation_token",
]
