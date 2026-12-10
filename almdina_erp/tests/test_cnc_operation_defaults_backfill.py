"""Real Single DocType backfill for existing CNC operational files.

The settings DocType has ``issingle: 1`` and no database table. These tests
call the live database. They do not stub ``frappe.db.has_column``.
"""

from __future__ import annotations

import configparser
import json
import unittest
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4

import frappe
import pytest
from frappe.tests.utils import FrappeTestCase
from frappe.utils import cint

from almdina_erp.almdina_erp.infrastructure.frappe.cnc_operational_file_repository import (
    factory_cnc_operation_default_rows,
)
from almdina_erp.patches.v1_0.mark_existing_cnc_operation_defaults_initialized import (
    OperationDefaultsBackfillError,
    execute,
)


APP_ROOT = Path(__file__).resolve().parents[1]
PATCH_PATH = APP_ROOT / "patches" / "v1_0" / "mark_existing_cnc_operation_defaults_initialized.py"
PATCHES_PATH = APP_ROOT / "patches.txt"
REPOSITORY_PATH = (
    APP_ROOT / "almdina_erp" / "infrastructure" / "frappe" / "cnc_operational_file_repository.py"
)
PATCH_NAME = "almdina_erp.patches.v1_0.mark_existing_cnc_operation_defaults_initialized"
_SETTINGS = "Almdina ERP Settings"
_FLAG = "cnc_operation_defaults_backfill_done"
_DEFAULTS = "cnc_operation_defaults_json"
_FILE = "CNC Operational File"


class TestCncOperationDefaultsBackfillContract(unittest.TestCase):
    def test_backfill_patch_is_post_model_sync_and_does_not_probe_a_settings_table(self):
        self._assert_registration_and_source()

    def _assert_registration_and_source(self) -> None:
        parser = configparser.ConfigParser(allow_no_value=True, delimiters="\n")
        parser.optionxform = str
        parser.read(PATCHES_PATH, encoding="utf-8")
        text = PATCHES_PATH.read_text(encoding="utf-8")
        self.assertEqual(text.count(PATCH_NAME), 1)
        self.assertIn(PATCH_NAME, parser["post_model_sync"])
        self.assertNotIn(PATCH_NAME, parser["pre_model_sync"])

        source = PATCH_PATH.read_text(encoding="utf-8")
        self.assertNotIn('has_column("Almdina ERP Settings"', source)
        self.assertNotIn("has_column('Almdina ERP Settings'", source)
        self.assertIn("frappe.get_meta(_SETTINGS, cached=False).has_field(_FLAG)", source)
        self.assertIn("frappe.db.get_single_value(_SETTINGS, _FLAG, cache=False)", source)
        self.assertIn(
            "frappe.db.set_single_value(_SETTINGS, _FLAG, 1, update_modified=False)",
            source,
        )
        self.assertLess(source.index("_mark(targets)"), source.index("_set_flag()"))
        self.assertLess(source.index("set {_COLUMN} = 1"), source.index("def _set_flag("))
        self.assertLess(source.index("def _mark("), source.index("def _set_flag("))
        self.assertIn("class OperationDefaultsBackfillError", source)

        repository = REPOSITORY_PATH.read_text(encoding="utf-8")
        reader = repository.split("def factory_cnc_operation_default_rows", 1)[1].split(
            "def legacy_factory_operation_defaults", 1
        )[0]
        self.assertNotIn("has_column", reader)
        self.assertIn(
            'frappe.get_meta("Almdina ERP Settings").has_field("cnc_operation_defaults_json")',
            reader,
        )
        self.assertIn(
            'frappe.db.get_single_value("Almdina ERP Settings", "cnc_operation_defaults_json")',
            reader,
        )

        offenders: list[str] = []
        for base in (APP_ROOT / "almdina_erp", APP_ROOT / "patches"):
            for path in base.rglob("*.py"):
                body = path.read_text(encoding="utf-8")
                if (
                    'has_column("Almdina ERP Settings"' in body
                    or "has_column('Almdina ERP Settings'" in body
                ):
                    offenders.append(str(path.relative_to(APP_ROOT)))
        self.assertEqual(offenders, [])


def _clear_settings_cache() -> None:
    frappe.clear_document_cache(_SETTINGS, _SETTINGS)
    cache = getattr(frappe.db, "value_cache", None)
    if isinstance(cache, dict):
        cache.pop(_SETTINGS, None)


def _singles() -> dict[str, str | None]:
    rows = frappe.db.sql(
        "select field, value from `tabSingles` where doctype = %s",
        (_SETTINGS,),
        as_dict=True,
    )
    return {row.field: row.value for row in rows}


def _restore_singles(original: dict[str, str | None]) -> None:
    current = _singles()
    for field in set(current) - set(original):
        frappe.db.sql(
            "delete from `tabSingles` where doctype = %s and field = %s",
            (_SETTINGS, field),
        )
    for field in set(original) - set(current) | {
        field for field, value in original.items() if current.get(field) != value
    }:
        frappe.db.sql(
            "delete from `tabSingles` where doctype = %s and field = %s",
            (_SETTINGS, field),
        )
        frappe.db.sql(
            "insert into `tabSingles` (doctype, field, value) values (%s, %s, %s)",
            (_SETTINGS, field, original[field]),
        )
    _clear_settings_cache()


def _plain(value):
    if isinstance(value, dict):
        return {key: _plain(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_plain(item) for item in value]
    if hasattr(value, "isoformat"):
        return value.isoformat()
    return value


def _state(name: str) -> dict:
    parent = dict(
        frappe.db.sql(
            f"select * from `tab{_FILE}` where name = %s",
            name,
            as_dict=True,
        )[0]
    )
    initialized = parent.pop("operation_defaults_initialized")
    paths = frappe.db.sql(
        "select * from `tabCNC Operational Path` where parent = %s order by idx, name",
        name,
        as_dict=True,
    )
    operations = frappe.db.sql(
        "select * from `tabCNC Operational Operation` where parent = %s order by idx, name",
        name,
        as_dict=True,
    )
    return {
        "initialized": initialized,
        "parent": _plain(parent),
        "paths": _plain([dict(row) for row in paths]),
        "operations": _plain([dict(row) for row in operations]),
    }


def _flag_is_set() -> bool:
    return bool(cint(frappe.db.get_single_value(_SETTINGS, _FLAG, cache=False)))


@contextmanager
def _allow_missing_links():
    original_exists = frappe.db.exists

    def _exists(doctype, name=None, *args, **kwargs):
        if doctype in {"Door Cutting Order", "Cutting Plan"}:
            return True
        return original_exists(doctype, name, *args, **kwargs)

    frappe.db.exists = _exists  # type: ignore[method-assign]
    try:
        yield
    finally:
        frappe.db.exists = original_exists  # type: ignore[method-assign]


@pytest.mark.skipif(
    not getattr(frappe.local, "site", None),
    reason="Requires a live Frappe site",
)
class TestCncOperationDefaultsBackfill(FrappeTestCase):
    def setUp(self) -> None:
        super().setUp()
        frappe.set_user("Administrator")
        self.created: list[str] = []
        self._original_singles: dict[str, str | None] = {}
        self._existing_initialized: dict[str, object] = {}
        self._ensure_post_model_schema()
        self._original_singles = _singles()
        self._existing_initialized = {
            row.name: row.operation_defaults_initialized
            for row in frappe.db.sql(
                f"""
                select name, operation_defaults_initialized
                  from `tab{_FILE}`
                """,
                as_dict=True,
            )
        }

    def tearDown(self) -> None:
        frappe.set_user("Administrator")
        for name in self.created:
            if frappe.db.exists(_FILE, name):
                frappe.delete_doc(_FILE, name, force=True, ignore_permissions=True)
        for name, initialized in self._existing_initialized.items():
            if not frappe.db.exists(_FILE, name):
                continue
            current = frappe.db.sql(
                f"select operation_defaults_initialized from `tab{_FILE}` where name = %s",
                name,
            )[0][0]
            if current != initialized:
                frappe.db.sql(
                    f"""
                    update `tab{_FILE}`
                       set operation_defaults_initialized = %s
                     where name = %s
                    """,
                    (initialized, name),
                )
        if self._original_singles:
            _restore_singles(self._original_singles)
        else:
            _clear_settings_cache()
        super().tearDown()

    def _ensure_post_model_schema(self) -> None:
        if not frappe.db.table_exists(_FILE) or not frappe.db.has_column(
            _FILE, "operation_defaults_initialized"
        ):
            frappe.reload_doc("Almdina ERP", "doctype", "cnc_operational_file", force=True)
            frappe.clear_cache(doctype=_FILE)
        if not frappe.get_meta(_SETTINGS, cached=False).has_field(_FLAG):
            frappe.reload_doc("Almdina ERP", "doctype", "almdina_erp_settings", force=True)
            frappe.clear_cache(doctype=_SETTINGS)
        _clear_settings_cache()

    def _set_flag(self, value: int) -> None:
        frappe.db.set_single_value(_SETTINGS, _FLAG, value, update_modified=False)
        _clear_settings_cache()

    def _insert(self, *, initialized: int) -> str:
        token = uuid4().hex[:10]
        path_key = f"cut_path:{token}:outer"
        document = frappe.new_doc(_FILE)
        document.naming_series = "CNC-FILE-.YYYY.-.#####"
        document.door_cutting_order = f"_Test Defaults Order {token}"
        document.cutting_plan = f"_Test Defaults Plan {token}"
        document.plan_revision = 1
        document.plan_source_type = "System"
        document.sheet_no = 1
        document.status = "Settings Saved"
        document.settings_fingerprint = f"fp-{token}"
        document.settings_revision = 3
        document.perimeter_join_mode = "separate"
        document.operation_defaults_initialized = initialized
        document.offset_left_cm = 1.25
        document.offset_bottom_cm = 2.5
        document.post_processor = f"post-{token}"
        document.machining_profiles_json = json.dumps(
            [{"profile_id": "profile:kept", "name": "Kept"}],
            ensure_ascii=False,
        )
        document.vector_associations_json = json.dumps(
            [{"association_id": "association:kept"}],
            ensure_ascii=False,
        )
        document.toolpath_snapshots_json = json.dumps(
            [{"toolpath_id": "toolpath:kept"}],
            ensure_ascii=False,
        )
        document.reversed_path_keys = json.dumps([path_key])
        document.cut_path_sequence = json.dumps([path_key])
        document.append(
            "operations",
            {
                "operation_key": "cut_path",
                "dxf_layer": "CUT_PATH",
                "sequence": 1,
                "tool_preset": "",
                "preset_source": "Sheet",
            },
        )
        document.append(
            "paths",
            {
                "path_key": path_key,
                "operation_key": "cut_path",
                "piece_instance_id": f"piece-{token}",
                "dxf_layer": "CUT_PATH",
                "sequence": 1,
                "tool_preset": "",
            },
        )
        document.flags.ignore_permissions = True
        document.flags.ignore_links = True
        with _allow_missing_links():
            document.save()
        self.created.append(document.name)
        return str(document.name)

    def _assert_untouched(self, before: dict[str, dict], names: list[str]) -> None:
        for name in names:
            after = _state(name)
            self.assertEqual(after["parent"], before[name]["parent"])
            self.assertEqual(after["paths"], before[name]["paths"])
            self.assertEqual(after["operations"], before[name]["operations"])

    def test_settings_single_has_no_table_and_has_column_raises(self) -> None:
        meta = frappe.get_meta(_SETTINGS, cached=False)
        self.assertEqual(meta.issingle, 1)
        self.assertTrue(meta.has_field(_FLAG))
        self.assertTrue(meta.has_field(_DEFAULTS))
        self.assertFalse(frappe.db.table_exists(_SETTINGS))
        with self.assertRaises(frappe.db.TableMissingError) as caught:
            frappe.db.has_column(_SETTINGS, _FLAG)
        self.assertEqual(caught.exception.args, ("DocType", _SETTINGS))

    def test_patch_marks_existing_files_and_leaves_later_files_unchanged(self) -> None:
        self._set_flag(0)
        historical = self._insert(initialized=0)
        preserved = self._insert(initialized=1)
        watched = [*self._existing_initialized, historical, preserved]
        before = {name: _state(name) for name in watched}
        singles_before = _singles()
        singles_before.pop(_FLAG, None)

        execute()

        self.assertTrue(_flag_is_set())
        self.assertFalse(frappe.db.table_exists(_SETTINGS))
        self._assert_untouched(before, watched)
        for name in watched:
            self.assertEqual(int(_state(name)["initialized"] or 0), 1)
        singles_after = _singles()
        singles_after.pop(_FLAG, None)
        self.assertEqual(singles_after, singles_before)
        self.assertEqual(int(_state(preserved)["initialized"] or 0), 1)
        self.assertEqual(before[preserved]["paths"], _state(preserved)["paths"])

        self._set_flag(0)
        retry_before = {name: _state(name) for name in watched}
        execute()
        self.assertTrue(_flag_is_set())
        self._assert_untouched(retry_before, watched)
        for name in watched:
            self.assertEqual(_state(name)["initialized"], retry_before[name]["initialized"])

        later = self._insert(initialized=0)
        later_before = _state(later)
        execute()
        later_after = _state(later)
        self.assertEqual(later_after, later_before)
        self.assertEqual(int(later_after["initialized"] or 0), 0)
        self.assertEqual(int(_state(historical)["initialized"] or 0), 1)
        self.assertEqual(_state(historical)["paths"], before[historical]["paths"])
        self.assertFalse(frappe.db.table_exists(_SETTINGS))

    def test_flag_stays_unset_when_the_file_update_fails(self) -> None:
        self._set_flag(0)
        name = self._insert(initialized=0)
        before = _state(name)
        singles_before = _singles()
        original_sql = frappe.db.sql

        def sql(query, *args, **kwargs):
            text = query if isinstance(query, str) else ""
            if "set operation_defaults_initialized = 1" in text.lower():
                raise RuntimeError("simulated backfill update failure")
            return original_sql(query, *args, **kwargs)

        frappe.db.sql = sql  # type: ignore[method-assign]
        try:
            with self.assertRaises(RuntimeError) as caught:
                execute()
            self.assertEqual(str(caught.exception), "simulated backfill update failure")
            self.assertNotIsInstance(caught.exception, OperationDefaultsBackfillError)
        finally:
            frappe.db.sql = original_sql  # type: ignore[method-assign]

        self.assertFalse(_flag_is_set())
        self.assertEqual(_state(name), before)
        self.assertEqual(_singles(), singles_before)

    def test_repository_reads_defaults_from_the_single_value(self) -> None:
        with self.assertRaises(frappe.db.TableMissingError):
            frappe.db.has_column(_SETTINGS, _DEFAULTS)
        payload = [
            {
                "source_key": "cut_path",
                "default_name": "قص الدرف",
                "profile_id": "profile:cut",
                "sequence": 1,
            }
        ]
        frappe.db.set_single_value(
            _SETTINGS,
            _DEFAULTS,
            json.dumps(payload, ensure_ascii=False),
            update_modified=False,
        )
        _clear_settings_cache()
        self.assertEqual(factory_cnc_operation_default_rows(), payload)
        frappe.db.set_single_value(_SETTINGS, _DEFAULTS, "", update_modified=False)
        _clear_settings_cache()
        self.assertEqual(factory_cnc_operation_default_rows(), [])
        self.assertFalse(frappe.db.table_exists(_SETTINGS))
