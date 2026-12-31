"""Select the cutting engine while keeping Inspector access QA-only."""
import os
import re
from ..cutting.domain_engine import domain_cutting_engine

CITY2_TEST_SITE = "almadina-2.horizontechco.com"


def unified_v1_enabled_for_site(site: str) -> bool:
    """Require explicit V1 opt-in on a pinned site for QA diagnostics."""
    return (
        os.environ.get("MASAR_NESTING_ENGINE") == "unified_v1"
        and os.environ.get("MASAR_ACCEPTANCE_SITE") == site
        and (site == CITY2_TEST_SITE or re.fullmatch(r"masar-qa(?:[.-][a-zA-Z0-9.-]+)?", site) is not None)
    )


def engine_for_current_site(default=domain_cutting_engine):
    if os.environ.get("MASAR_NESTING_ENGINE", "unified_v1") != "unified_v1":
        return default
    from ..cutting.v1_domain_engine import V1DomainCuttingEngineAdapter
    return V1DomainCuttingEngineAdapter()
