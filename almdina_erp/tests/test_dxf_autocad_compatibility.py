import io
from pathlib import Path

import pytest

ezdxf = pytest.importorskip("ezdxf")

from almdina_erp.tests.frappe_test_stub import install_if_unavailable

install_if_unavailable()

from almdina_erp.almdina_erp.services.dxf_export_service import _normalized_dxf_filename
from almdina_erp.almdina_erp.services.dxf_autocad_normalization import (
    assert_single_dxf_document,
    rebuild_autocad_dxf,
)


def test_normalized_dxf_uses_order_number_as_filename():
    assert _normalized_dxf_filename("26-00001") == "26-00001.dxf"
    assert _normalized_dxf_filename("DCO-2026-00018") == "DCO-2026-00018.dxf"


ROOT = Path(__file__).resolve().parents[1]
CUTTING_PLAN = ROOT / "public" / "js" / "door_cutting_order" / "cutting_plan"
SECURE_DXF = CUTTING_PLAN / "secure_dxf_export.js"
WORKFLOW_JS = ROOT / "public" / "js" / "door_cutting_order_workflow.js"
HOOKS = ROOT / "hooks.py"


def _source(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def test_secure_export_uses_r12_ascii_and_simple_line_entities():
    src = _source(SECURE_DXF)
    assert 'const DXF_VERSION = "AC1015"' in src
    assert 'pair(100, "AcDbPolyline")' in src
    assert 'pair(0, "LINE")' in src
    assert 'pair(10, dxfNumber(x1))' in src
    assert 'pair(11, dxfNumber(x2))' in src
    assert 'pair(21, dxfNumber(y2))' in src
    assert 'pair(31, 0)' in src


def test_secure_export_declares_mm_units_for_ac1015_without_legacy_polylines():
    src = _source(SECURE_DXF)
    assert 'const DXF_VERSION = "AC1015"' in src
    assert 'pair(0, "POLYLINE")' not in src
    assert 'pair(0, "VERTEX")' not in src
    assert 'pair(9, "$INSUNITS") + pair(70, 4)' in src


def test_secure_export_has_minimal_sections_layers_and_eof_self_check():
    src = _source(SECURE_DXF)
    for token in [
        'pair(2, "HEADER")',
        'pair(2, "TABLES")',
        'pair(2, "BLOCKS")',
        'pair(2, "ENTITIES")',
        'layer("SHEET_OUTLINE", 8)',
        'layer("CUT_PATH", 1)',
        'layer("Liner", EXTRA_OVERLAY_LAYER_COLORS.Liner)',
        'layer(TEXT_LABEL_LAYER, 7)',
        'const EXTRA_DOUBLE_DXF_TEXT = "دبل القشاط"',
        'const EXTRA_FULL_DOOR_DOUBLE_DXF_TEXT = "دبل كامل"',
        "function dxfAsciiText",
        "maxY - pad - textHeight",
        'function extraAddonTextEntities',
        'pair(0, "EOF")',
        'validateDxfText(dxf)',
        'content.endsWith("0\\r\\nEOF\\r\\n")',
    ]:
        assert token in src


def test_autocad_export_button_is_distinct_from_legacy_exporter():
    src = _source(SECURE_DXF)
    assert 'تصدير DXF لأوتوكاد' in src
    assert 'Export DXF for AutoCAD' in src
    assert 'const STRIP_EXPORT_LABELS = [' in src
    assert '"تصدير DXF"' in src
    assert '"Export DXF"' in src
    assert '"تنزيل DXF المرفوع"' in src
    assert "download_uploaded_dxf" in src
    assert "shouldDownloadOriginalUpload" in src


def test_export_keeps_required_cut_and_preview_layers():
    src = _source(SECURE_DXF)
    assert 'rectangle("SHEET_OUTLINE"' in src
    assert 'line(SAW_CENTER_LAYER' in src
    assert 'closedPath(FINISHED_GEOMETRY_LAYER' in src
    assert 'const fullWidth = num(sheet.full_width_cm || plan.full_board_width_cm) * 10' in src
    assert 'const pieceWidth = num(piece.w) * 10' in src
    assert 'pair(0, "LINE")' in src
    assert 'const NORMALIZE_DXF_METHOD =' in src
    assert 'normalize_dxf_for_autocad' in src
    assert 'content_b64: btoa(dxf)' in src
    assert 'application/dxf;charset=utf-8' in src


def test_export_uses_resolved_per_axis_trim_without_rewriting_optimizer_spacing():
    src = _source(SECURE_DXF)
    assert "function appliedTrimMm(plan, sheet)" in src
    assert "function sheetTrimCm(plan, sheet, axis)" in src
    assert 'axis === "x" ? "applied_trim_width_cm" : "applied_trim_length_cm"' in src
    assert "const appliedTrim = appliedTrimMm(plan, sheet);" in src
    assert "const x = offsetX + appliedTrim.width + num(piece.x) * 10;" in src
    assert (
        "const y = offsetY + fullHeight - appliedTrim.length - num(piece.y) * 10 - pieceHeight;"
        in src
    )
    assert "const trimMm = num(plan.trim_cm) * 10;" not in src
    assert "piece.x) * 10" in src
    assert "piece.y) * 10" in src


def test_secure_exporter_strips_legacy_buttons_and_legacy_workflow_stays_deleted():
    secure = _source(SECURE_DXF)
    hooks = _source(HOOKS)

    assert not WORKFLOW_JS.exists()
    assert '"public/js/door_cutting_order_workflow.js"' not in hooks
    assert 'const STRIP_EXPORT_LABELS = [' in secure
    assert 'function isExportButtonLabel(text)' in secure
    assert 'STRIP_EXPORT_LABELS.includes(value)' in secure
    assert '/تصدير\\s*DXF/i.test(value)' in secure
    assert 'function installToolbarGuard(frm)' in secure
    assert "plan_control_actions" in secure
    assert 'frm.remove_custom_button(label)' in secure
    assert 'new MutationObserver(() => stripUnauthorizedExportButtons(frm))' in secure
    # AutoCAD export is hosted in the cutting-plan section, not the toolbar.
    assert "frm.add_custom_button(label, () => validatedExport(frm))" not in secure
    assert "frm.add_custom_button(buttonLabel()" not in secure


def test_plan_section_hosts_permissioned_print_and_dxf_actions():
    plan = _source(CUTTING_PLAN / "door_cutting_order_plan_ux.js")
    assert "dco-print-cutting-plan" in plan
    assert "dco-export-dxf" in plan
    assert "dco-upload-dxf-plan" in plan
    assert 'can(frm, "print_cutting_plan")' in plan or "print_cutting_plan" in plan
    assert 'can(frm, "upload_dxf")' in plan
    assert 'can(frm, "replace_dxf")' in plan
    assert "printCuttingPlan" in plan
    assert "exportCuttingPlanDxf" in plan
    assert "uploadCuttingPlanDxf" in plan
    assert "export_order_dxf" in plan
    assert "upload_production_dxf" in plan


def test_dxf_import_service_is_wired_for_round_trip():
    importer = ROOT / "almdina_erp" / "services" / "dxf_import_service.py"
    src = _source(importer)
    assert "def parse_production_dxf" in src
    assert "_parse_r12_lines" in src


def test_secure_export_declares_exact_layer_table_count():
    src = _source(SECURE_DXF)
    assert "const DXF_LAYER_COUNT = 9" in src
    assert 'pair(2, "LAYER") + pair(70, DXF_LAYER_COUNT + (textOutlineLayer ? 1 : 0) + (hasRawStock ? 1 : 0))' in src
    assert 'if (hasRawStock) dxf += layer(RAW_STOCK_LAYER, 30)' in src



def _sample_r12_bytes(newline: bytes) -> bytes:
    source = ezdxf.new("R12")
    source.layers.add(name="SHEET_OUTLINE", color=8)
    source.layers.add(name="CUT_PATH", color=1)
    modelspace = source.modelspace()
    modelspace.add_line((10, 20), (110, 20), dxfattribs={"layer": "SHEET_OUTLINE"})
    modelspace.add_line((15.5, 25.25), (15.5, 95.75), dxfattribs={"layer": "CUT_PATH"})
    output = io.StringIO()
    source.write(output)
    return output.getvalue().replace("\n", "\r\n").encode("ascii").replace(b"\r\n", newline)


@pytest.mark.parametrize("newline", [b"\r\n", b"\n"])
def test_rebuild_autocad_dxf_preserves_geometry_for_crlf_and_lf(newline):
    raw = _sample_r12_bytes(newline)
    source = ezdxf.read(io.StringIO(raw.decode("ascii").replace("\r\n", "\n")))
    source_lines = list(source.modelspace())

    normalized = rebuild_autocad_dxf(raw)
    text = normalized.decode("utf-8")
    assert_single_dxf_document(text)

    result = ezdxf.read(io.StringIO(text))
    result_lines = list(result.modelspace())
    assert result.dxfversion == "AC1024"
    assert len(result_lines) == len(source_lines)
    assert {line.dxf.layer for line in result_lines} == {"SHEET_OUTLINE", "CUT_PATH"}
    assert [
        (tuple(line.dxf.start), tuple(line.dxf.end))
        for line in result_lines
    ] == [
        (tuple(line.dxf.start), tuple(line.dxf.end))
        for line in source_lines
    ]
    assert result.audit().has_errors is False


def test_rebuild_autocad_dxf_preserves_unused_canonical_layers():
    source = ezdxf.new("R12")
    expected_colors = {
        "SHEET_OUTLINE": 8,
        "CUT_PATH": 1,
        "OFFCUT": 2,
        "Liner": 5,
        "Rear Groove": 3,
        "Handle Recess": 6,
        "text": 7,
    }
    for name, color in expected_colors.items():
        source.layers.add(name=name, color=color)
    modelspace = source.modelspace()
    modelspace.add_line((0, 0), (1220, 0), dxfattribs={"layer": "SHEET_OUTLINE"})
    modelspace.add_line((10, 10), (410, 10), dxfattribs={"layer": "CUT_PATH"})
    output = io.StringIO()
    source.write(output)

    normalized = rebuild_autocad_dxf(output.getvalue().encode("ascii"))
    result = ezdxf.read(io.StringIO(normalized.decode("utf-8")))
    layer_names = {str(layer.dxf.name) for layer in result.layers}
    assert expected_colors.keys() <= layer_names
    assert {line.dxf.layer for line in result.modelspace()} == {"SHEET_OUTLINE", "CUT_PATH"}
    for name, color in expected_colors.items():
        assert int(result.layers.get(name).dxf.color) == color
    assert result.audit().has_errors is False


def test_rebuild_autocad_dxf_rejects_non_line_geometry():
    source = ezdxf.new("R12")
    source.modelspace().add_circle((0, 0), 10)
    output = io.StringIO()
    source.write(output)

    with pytest.raises(ValueError, match="unsupported entities: CIRCLE"):
        rebuild_autocad_dxf(output.getvalue().encode("ascii"))


def test_rebuild_autocad_dxf_preserves_text_labels():
    source = ezdxf.new("R12")
    source.layers.add(name="text", color=7)
    source.layers.add(name="CUT_PATH", color=1)
    modelspace = source.modelspace()
    modelspace.add_line((0, 0), (10, 0), dxfattribs={"layer": "CUT_PATH"})
    text = modelspace.add_text(
        "1",
        dxfattribs={
            "layer": "text",
            "insert": (5, 5, 0),
            "height": 20,
            "halign": 1,
            "valign": 2,
        },
    )
    text.dxf.align_point = (5, 5, 0)
    output = io.StringIO()
    source.write(output)

    normalized = rebuild_autocad_dxf(output.getvalue().encode("ascii"))
    result = ezdxf.read(io.StringIO(normalized.decode("utf-8")))
    entities = list(result.modelspace())
    types = {entity.dxftype() for entity in entities}
    assert types == {"LINE", "TEXT"}
    labels = [entity for entity in entities if entity.dxftype() == "TEXT"]
    assert len(labels) == 1
    assert labels[0].dxf.text == "1"
    assert str(labels[0].dxf.layer) == "text"
    assert str(labels[0].dxf.style) == "Tahoma"
    assert result.audit().has_errors is False


def test_rebuild_autocad_dxf_decodes_arabic_text_escapes():
    source = ezdxf.new("R12")
    source.layers.add(name="text", color=7)
    source.layers.add(name="CUT_PATH", color=1)
    modelspace = source.modelspace()
    modelspace.add_line((0, 0), (400, 0), dxfattribs={"layer": "CUT_PATH"})
    modelspace.add_text(
        r"\U+062F\U+0628\U+0644 \U+0627\U+0644\U+0642\U+0634\U+0627\U+0637",
        dxfattribs={"layer": "text", "insert": (40, 520), "height": 12},
    )
    modelspace.add_text(
        r"\U+062F\U+0628\U+0644 \U+0643\U+0627\U+0645\U+0644",
        dxfattribs={"layer": "text", "insert": (40, 500), "height": 12},
    )
    output = io.StringIO()
    source.write(output)

    normalized = rebuild_autocad_dxf(output.getvalue().encode("ascii"))
    result = ezdxf.read(io.StringIO(normalized.decode("utf-8")))
    labels = [entity for entity in result.modelspace() if entity.dxftype() == "TEXT"]
    assert {label.dxf.text for label in labels} == {"دبل القشاط", "دبل كامل"}
    assert all(str(label.dxf.style) == "Tahoma" for label in labels)
    assert all(str(label.dxf.layer) == "text" for label in labels)

def test_exported_linear_dxf_survives_autocad_normalization(tmp_path):
    import os
    import subprocess

    client_path = tmp_path / "client.dxf"
    env = os.environ.copy()
    env["LINER_DXF_OUT"] = str(client_path)
    subprocess.run(
        ["node", str(ROOT / "tests" / "js" / "secure_dxf_topology_export.test.js")],
        check=True,
        env=env,
    )
    raw = client_path.read_bytes()
    source = ezdxf.read(io.StringIO(raw.decode("ascii").replace("\r\n", "\n")))
    source_entities = list(source.modelspace())
    source_types = [entity.dxftype() for entity in source_entities]
    assert "LINE" in source_types
    assert "TEXT" in source_types
    source_paths = [
        entity for entity in source_entities
        if entity.dxftype() == "LWPOLYLINE" and entity.dxf.layer == "Liner"
    ]
    assert len(source_paths) == 1
    assert source_paths[0].closed is False
    source_points = [(float(point[0]), float(point[1])) for point in source_paths[0].get_points("xy")]
    assert len(source_points) == 8
    source_regions = [
        entity for entity in source_entities
        if entity.dxftype() == "LWPOLYLINE" and entity.dxf.layer == "GEOMETRY"
    ]
    assert source_regions and all(entity.closed for entity in source_regions)
    assert {entity.dxf.layer for entity in source_entities if entity.dxftype() == "LINE"} >= {
        "SHEET_OUTLINE",
        "GEOMETRY",
    }
    source_saw_paths = [entity for entity in source_entities if entity.dxf.layer == "CUT_PATH"]
    assert len(source_saw_paths) == 1
    assert source_saw_paths[0].dxftype() == "LWPOLYLINE"
    assert source_saw_paths[0].closed is True
    source_saw_points = list(source_saw_paths[0].get_points("xy"))
    assert source_saw_points == [(2.5, 507.5), (507.5, 507.5), (507.5, 2.5), (2.5, 2.5)]

    normalized = rebuild_autocad_dxf(raw)
    result = ezdxf.read(io.StringIO(normalized.decode("utf-8")))
    assert result.dxfversion == "AC1024"
    result_entities = list(result.modelspace())
    assert len(result_entities) == len(source_entities)
    result_paths = [
        entity for entity in result_entities
        if entity.dxftype() == "LWPOLYLINE" and entity.dxf.layer == "Liner"
    ]
    assert len(result_paths) == 1
    assert result_paths[0].closed is False
    assert [(float(point[0]), float(point[1])) for point in result_paths[0].get_points("xy")] == source_points
    result_regions = [
        entity for entity in result_entities
        if entity.dxftype() == "LWPOLYLINE" and entity.dxf.layer == "GEOMETRY"
    ]
    assert len(result_regions) == len(source_regions)
    assert {entity.dxf.layer for entity in result_entities if entity.dxftype() == "LINE"} >= {
        "SHEET_OUTLINE",
        "GEOMETRY",
    }
    result_saw_paths = [entity for entity in result_entities if entity.dxf.layer == "CUT_PATH"]
    assert len(result_saw_paths) == 1
    assert result_saw_paths[0].dxftype() == "LWPOLYLINE"
    assert result_saw_paths[0].closed is True
    assert list(result_saw_paths[0].get_points("xy")) == source_saw_points
    assert any(entity.dxftype() == "TEXT" for entity in result_entities)
    assert result.audit().has_errors is False


def test_secure_dxf_export_asset_is_cache_busted():
    registry = ROOT / "public" / "js" / "door_cutting_order" / "core" / "door_cutting_order_workspace_asset_registry.js"
    src = _source(registry)
    assert "cutting_plan/secure_dxf_export.js" in src
    assert "?v=2" not in src

