"""Almdina ERP business module."""
from .domain import v1_ports


def _v1_ports():
    from .infrastructure.cutting import checkpoint_engine, pattern_solver, unified_engine

    return v1_ports.V1Ports(
        checkpoint_engine, unified_engine.pack_envelopes, unified_engine.pack_checkpoint_portfolio,
        pattern_solver.solve_pattern_master, pattern_solver.solve_shelf_master,
    )


v1_ports.load_ports = _v1_ports
