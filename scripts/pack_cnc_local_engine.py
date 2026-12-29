#!/usr/bin/env python3
"""Copy the allow-listed CNC engine sources into the browser asset tree."""

from __future__ import annotations

import hashlib
import json
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "almdina_erp" / "almdina_erp"
TARGET = ROOT / "almdina_erp" / "public" / "cnc_engine" / "python"

ALLOWLIST = (
    "application/__init__.py",
    "application/cnc/__init__.py",
    "application/cnc/local_engine.py",
    "application/cnc/program.py",
    "application/cnc/nc_export.py",
    "application/cnc/operation_defaults.py",
    "application/cnc/machining_setup.py",
    "application/cnc/workspace.py",
    "application/cnc/simulation_nc.py",
    "application/orders/__init__.py",
    "application/orders/plan_snapshot_security.py",
    "domain/__init__.py",
    "domain/cnc/__init__.py",
    "domain/cnc/artcam_machining.py",
    "domain/cnc/machine_profile.py",
    "domain/cnc/nc_interpreter.py",
    "domain/cnc/operation_defaults.py",
    "domain/cnc/operational_file.py",
    "domain/cnc/operations.py",
    "domain/cnc/order_operational_settings.py",
    "domain/cnc/overlay_binding.py",
    "domain/cnc/perimeter.py",
    "domain/cnc/placement.py",
    "domain/cnc/post_processor.py",
    "domain/cnc/post_processors.py",
    "domain/cnc/program.py",
    "domain/cnc/tool_preset.py",
    "domain/cutting/__init__.py",
    "domain/cutting/addon_cutter_rules.py",
    "domain/cutting/approved_cut_paths.py",
    "domain/cutting/cutter_center_paths.py",
    "domain/cutting/dxf_geometry.py",
    "domain/cutting/dxf_geometry_snapshot.py",
    "domain/cutting/dxf_issue.py",
    "domain/cutting/dxf_text_labels.py",
    "domain/cutting/dxf_topology.py",
    "domain/cutting/extra_overlays.py",
    "domain/cutting/finished_outline.py",
    "domain/cutting/finished_piece_geometry.py",
    "domain/cutting/glass_opening_dxf.py",
    "domain/cutting/liner_geometry.py",
    "domain/cutting/machining_overlay.py",
    "domain/cutting/manufacturing_curves.py",
    "domain/cutting/manufacturing_requirements.py",
    "domain/cutting/offcut_policy.py",
    "domain/cutting/piece_cut_dimensions.py",
    "domain/cutting/placement_orientation.py",
    "domain/cutting/primitives.py",
    "domain/cutting/tool_diameters.py",
    "domain/orders/__init__.py",
    "domain/orders/costing.py",
    "domain/orders/extra_addons.py",
    "domain/orders/glass_margins.py",
    "domain/orders/liner_specs.py",
    "domain/orders/piece_policy.py",
    "domain/orders/piece_types.py",
    "domain/security/__init__.py",
    "domain/security/authorization.py",
)

FORBIDDEN_NAMES = (
    "optimizer.py",
    "glass_opening_nesting.py",
    "evaluation.py",
    "registry.py",
    "maxrects.py",
    "guillotine.py",
    "shelf.py",
    "skyline.py",
)

STUB_INITS = {
    "domain/cutting/__init__.py": '"""CNC browser package. Cutting-plan optimization is not included."""\n',
    "domain/security/__init__.py": '"""Capability names used by CNC tool presets."""\n',
}


def main() -> None:
    if TARGET.exists():
        shutil.rmtree(TARGET)
    package = TARGET / "almdina_erp" / "almdina_erp"
    files = []
    for relative in ALLOWLIST:
        source = SOURCE / relative
        if not source.is_file():
            raise SystemExit(f"missing allow-listed module: {relative}")
        destination = package / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        if relative in STUB_INITS:
            destination.write_text(STUB_INITS[relative], encoding="utf-8")
        else:
            shutil.copy2(source, destination)
        digest = hashlib.sha256(destination.read_bytes()).hexdigest()
        files.append({"path": relative, "sha256": digest, "bytes": destination.stat().st_size})
    leaked = [
        path.name
        for path in package.rglob("*.py")
        if path.name in FORBIDDEN_NAMES
    ]
    if leaked:
        raise SystemExit(f"forbidden cutting-plan modules in browser package: {leaked}")
    manifest = {
        "engine_version": "cnc-local-1",
        "technology": "python-shared-source",
        "files": files,
        "bytes": sum(item["bytes"] for item in files),
    }
    (TARGET.parent / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(json.dumps({"files": len(files), "bytes": manifest["bytes"]}))


if __name__ == "__main__":
    main()
