"""Explicit isolated QA composition; all existing default routes are unchanged."""
import os
import re
from ..cutting.domain_engine import domain_cutting_engine

CITY2_TEST_SITE = "almadina-2.horizontechco.com"


def unified_v1_enabled_for_site(site: str) -> bool:
    return (
        os.environ.get("MASAR_NESTING_ENGINE") == "unified_v1"
        and os.environ.get("MASAR_ACCEPTANCE_SITE") == site
        and (site == CITY2_TEST_SITE or re.fullmatch(r"masar-qa(?:[.-][a-zA-Z0-9.-]+)?", site) is not None)
    )


def engine_for_current_site(default=domain_cutting_engine):
    if os.environ.get('MASAR_NESTING_ENGINE') != 'unified_v1':
        return default
    # No Frappe dependency is imported on existing routes. A V1 opt-in on a
    # shared or unmatched site fails closed before invoking the optimizer.
    import frappe
    site = str(getattr(frappe.local, 'site', '') or '')
    if not unified_v1_enabled_for_site(site):
        raise RuntimeError("Unified V1 requires an explicitly pinned test site")
    from ..cutting.v1_domain_engine import V1DomainCuttingEngineAdapter
    return V1DomainCuttingEngineAdapter()
