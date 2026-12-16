from __future__ import annotations
from almdina_erp.almdina_erp.domain.cutting.search_trace import traced, trace_event

from dataclasses import asdict, dataclass, field
from typing import Any, Mapping

from almdina_erp.almdina_erp.domain.orders.plan_fingerprint import fingerprint_payload
from almdina_erp.almdina_erp.domain.cutting.plan_settings import EDGE_PROTECTION_FIELDS, EdgeProtectionPolicy
from almdina_erp.almdina_erp.domain.cutting.tool_diameters import TOOL_DIAMETER_FIELDS


PREVIEW_SESSION_VERSION = 3


def optimizer_settings_fingerprint(settings: Mapping[str, Any]) -> str:
    """Fingerprint one normalized optimizer-settings draft deterministically."""
    payload = {
        "version": 1,
        "settings": {
            "packing_mode": str(settings.get("packing_mode") or "").strip(),
            "cutting_machine_type": str(
                settings.get("cutting_machine_type") or ""
            ).strip(),
            "kerf_mm": float(settings.get("kerf_mm") or 0),
            "trim_margin_mm": float(settings.get("trim_margin_mm") or 0),
            "optimization_time_limit_sec": float(
                settings.get("optimization_time_limit_sec") or 0
            ),
        },
    }
    if "deduct_edge_thickness" in settings:
        from almdina_erp.almdina_erp.domain.cutting.piece_cut_dimensions import (
            coerce_deduct_edge_thickness,
        )

        payload["settings"]["deduct_edge_thickness"] = (
            1 if coerce_deduct_edge_thickness(settings.get("deduct_edge_thickness")) else 0
        )
    # Preserve hashes for already-issued v1 preview tokens. New sessions carry
    # the factory-owned centering policy and therefore use an explicit v2 hash.
    if "max_centerable_edge_gap_cm" in settings:
        payload["version"] = 2
        payload["settings"]["max_centerable_edge_gap_cm"] = float(
            settings.get("max_centerable_edge_gap_cm") or 0
        )
    if any(key in settings for key in EDGE_PROTECTION_FIELDS):
        payload["version"] = 3
        payload["settings"].update(EdgeProtectionPolicy.from_settings(settings).field_values())
    if any(key in settings for key in TOOL_DIAMETER_FIELDS):
        payload["version"] = 4
        payload["settings"].update({
            fieldname: float(settings.get(fieldname) or 0)
            for fieldname in TOOL_DIAMETER_FIELDS
        })
    return fingerprint_payload(payload)


@dataclass(frozen=True, slots=True)
class CuttingPlanPreviewSession:
    """Trusted, temporary result of one optimizer preview.

    The browser receives only ``preview_id`` plus a safe presentation DTO. The
    exact snapshot kept here is the server-owned artifact that can later be
    committed without running the optimizer a second time.
    """

    preview_id: str
    order_name: str
    user: str
    source_plan_name: str
    source_plan_modified: str
    input_fingerprint: str
    settings_fingerprint: str
    settings: dict[str, Any]
    snapshot: dict[str, Any]
    created_at: str
    candidates: dict[str, dict[str, Any]] = field(default_factory=dict)
    search_seeds: tuple[dict[str, Any], ...] = ()
    search_round: int = 0
    source_revision: int = 0
    expires_at: str = ""
    version: int = PREVIEW_SESSION_VERSION
    search_report_id: str = ''

    def as_cache_value(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_cache_value(cls, value: Mapping[str, Any]) -> "CuttingPlanPreviewSession":
        return cls(
            search_report_id=str(value.get('search_report_id') or ''),
            candidates=dict(value.get("candidates") or {}),
            search_seeds=tuple(value.get("search_seeds") or ()),
            search_round=int(value.get("search_round") or 0),
            source_revision=int(value.get("source_revision") or 0),
            expires_at=str(value.get("expires_at") or ""),
            version=int(value.get("version") or 1),
            preview_id=str(value.get("preview_id") or ""),
            order_name=str(value.get("order_name") or ""),
            user=str(value.get("user") or ""),
            source_plan_name=str(value.get("source_plan_name") or ""),
            source_plan_modified=str(value.get("source_plan_modified") or ""),
            input_fingerprint=str(value.get("input_fingerprint") or ""),
            settings_fingerprint=str(value.get("settings_fingerprint") or ""),
            settings=dict(value.get("settings") or {}),
            snapshot=dict(value.get("snapshot") or {}),
            created_at=str(value.get("created_at") or ""),
        )


@traced('merge_preview_candidates')
def merge_preview_candidates(current, previous, *, limit=5):
    """Keep the same final cutter contract when continuing a trusted preview."""
    from almdina_erp.almdina_erp.domain.cutting.optimizer import _candidate_is_better
    from almdina_erp.almdina_erp.domain.cutting.cut_line_quality import final_system_sort_keys
    by_geometry = {}
    for candidate in [*previous.values(),*current.values()]:
        signature = candidate['geometry_fingerprint']
        existing = by_geometry.get(signature)
        if existing is None or _candidate_is_better(candidate['snapshot'],existing['snapshot']):
            by_geometry[signature] = candidate
    candidates = list(by_geometry.values())
    keys = final_system_sort_keys([c['snapshot'] for c in candidates])
    ranked = [candidate for _, candidate in
              sorted(zip(keys, candidates), key=lambda item: item[0])][:limit]
    trace_event('gallery',before=[c['snapshot'] for c in previous.values()],
        after=[c['snapshot'] for c in ranked],reason='continue_merge_final_sort_dedup_limit',
        previous_preview_candidate_ids=list(previous),current_preview_candidate_ids=list(current),
        selected_preview_candidate_ids=[c['candidate_id'] for c in ranked])
    return {c['candidate_id']:c for c in ranked}


__all__ = [
    "PREVIEW_SESSION_VERSION",
    "CuttingPlanPreviewSession",
    "optimizer_settings_fingerprint",
]
