"""Shared physical inset geometry; requested trim is always mandatory."""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class AppliedTrim:
    """Symmetric inset on each physical board axis, in centimetres."""

    width_trim_cm: float
    length_trim_cm: float

    def usable_width_cm(self, *, full_width_cm: float) -> float:
        return full_width_cm - self.width_trim_cm * 2

    def usable_length_cm(self, *, full_length_cm: float) -> float:
        return full_length_cm - self.length_trim_cm * 2
