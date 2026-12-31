"""External solver boundary for the opt-in V1 portfolio."""
from dataclasses import dataclass
from typing import Callable, Protocol


class Checkpoint(Protocol):
    def eligible(self, *args) -> bool: ...
    def try_optimize(self, *args) -> dict | None: ...
    def worker_available(self) -> bool: ...


@dataclass(frozen=True)
class V1Ports:
    checkpoint: Checkpoint
    pack_envelopes: Callable
    pack_checkpoint_portfolio: Callable
    solve_pattern_master: Callable
    solve_shelf_master: Callable


# The package composition root supplies the default for direct research callers.
load_ports: Callable[[], V1Ports]
