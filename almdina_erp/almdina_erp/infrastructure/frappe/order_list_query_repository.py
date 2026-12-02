from __future__ import annotations

from collections.abc import Sequence
from typing import Any

import frappe

from almdina_erp.almdina_erp.infrastructure.frappe import (
    production_routing_repository,
)
from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_runtime_repository import (
    list_order_plan_facts,
)
from almdina_erp.almdina_erp.infrastructure.frappe.shop_floor_query_repository import (
    FrappeShopFloorQueryRepository,
)
from almdina_erp.almdina_erp.infrastructure.frappe.order_status_metadata import (
    build_order_status_options,
)


_ORDER_DOCTYPE = "Door Cutting Order"
_STAGE_DOCTYPE = "Production Stage"
_PIECE_DOCTYPE = "Door Cutting Order Detail"
_ORDER_SUMMARY_FIELDS = (
    "name",
    "status",
    "production_path",
    "current_production_stage",
    "approved_plan",
    "drawing_dxf_status",
    "revision",
    "board_description",
    "allow_piece_mirroring",
    "full_board_width_mm",
    "board_width_cm",
    "full_board_length_mm",
    "board_length_cm",
    "default_edge_type",
)


class _ListOrderProjection:
    """Order header plus piece rows used only to reproduce plan-fact booleans."""

    def __init__(self, row: Any, pieces: list[Any]) -> None:
        self._row = row
        self.pieces = pieces
        self.flags = frappe._dict()
        self.doctype = _ORDER_DOCTYPE

    def __getattr__(self, name: str) -> Any:
        try:
            return self._row[name]
        except Exception:
            return getattr(self._row, name)


class FrappeOrderListQueryRepository:
    """Focused bulk read adapter for the Door Cutting Order list endpoint.

    Permission, stage, route, and timing reads stay one query each. Plan facts
    for the requested page are loaded in bulk and are not delegated to the
    shop-floor document summary, which materializes every order and plan.
    """

    def __init__(self) -> None:
        self._shop_floor = FrappeShopFloorQueryRepository()

    def current_user(self) -> str:
        return self._shop_floor.current_user()

    def is_admin(self) -> bool:
        return self._shop_floor.is_admin()

    def actor_roles(self, user: str | None = None) -> tuple[str, ...]:
        return self._shop_floor.actor_roles(user)

    def global_capabilities(self) -> frozenset[str]:
        return self._shop_floor.global_capabilities()

    def visible_order_names(self, order_names: Sequence[str]) -> frozenset[str]:
        names = [str(name).strip() for name in order_names if str(name or "").strip()]
        if not names:
            return frozenset()

        # frappe.get_list intentionally applies native DocType permissions,
        # user permissions and Almdina's permission_query_conditions. This one
        # query replaces per-row get_doc + has_permission checks without
        # broadening the user's document scope.
        rows = frappe.get_list(
            _ORDER_DOCTYPE,
            filters={"name": ["in", names]},
            fields=["name"],
            limit_page_length=max(len(names), 1),
        )
        return frozenset(str(row.name) for row in rows if row.name)

    def order_summaries(self, order_names: Sequence[str]) -> dict[str, Any]:
        names = [str(name).strip() for name in order_names if str(name or "").strip()]
        if not names:
            return {}

        rows = frappe.get_all(
            _ORDER_DOCTYPE,
            filters={"name": ["in", names]},
            fields=list(_ORDER_SUMMARY_FIELDS),
            limit_page_length=0,
        )
        pieces = frappe.get_all(
            _PIECE_DOCTYPE,
            filters={
                "parent": ["in", names],
                "parenttype": _ORDER_DOCTYPE,
                "parentfield": "pieces",
            },
            fields=["*"],
            order_by="parent asc, idx asc",
            limit_page_length=0,
        )
        _mask_unreadable_child_fields(pieces)
        pieces_by_parent: dict[str, list[Any]] = {}
        for piece in pieces:
            pieces_by_parent.setdefault(str(piece.parent), []).append(piece)

        projections = [
            _ListOrderProjection(row, pieces_by_parent.get(str(row.name), []))
            for row in rows
            if row.name
        ]
        facts = list_order_plan_facts(projections)
        summaries: dict[str, Any] = {}
        for projection in projections:
            fact = facts.get(str(projection.name))
            projection.has_cutting_plan = bool(fact and fact.has_cutting_plan)
            projection.plan_needs_recalculation = (
                bool(fact.plan_needs_recalculation) if fact is not None else True
            )
            projection.has_factory_work = (
                bool(fact.has_factory_work) if fact is not None else True
            )
            summaries[str(projection.name)] = projection
        return summaries

    def stage_summaries(self, stage_names: Sequence[str]) -> dict[str, Any]:
        names = [str(name).strip() for name in stage_names if str(name or "").strip()]
        if not names:
            return {}
        rows = frappe.get_all(
            _STAGE_DOCTYPE,
            filters={"name": ["in", names]},
            fields=[
                "name",
                "status",
                "stage_type",
                "department_label",
                "operational_role",
                "assigned_to",
                "start_time",
            ],
            limit_page_length=max(len(names), 1),
        )
        return {str(row.name): row for row in rows if row.name}

    def personal_order_stage_timings(
        self,
        order_names: Sequence[str],
        *,
        user: str,
    ) -> dict[str, Any]:
        """Return personal timings plus the order-wide final completion in one query."""
        names = [str(name).strip() for name in order_names if str(name or "").strip()]
        if not names:
            return {}
        placeholders = ", ".join(["%s"] * len(names))
        rows = frappe.db.sql(
            f"""
            select ps.door_cutting_order,
                   max(
                       case
                           when ps.assigned_to = %s
                            and ps.name = dco.current_production_stage
                            and ps.status in ('Pending', 'In Progress', 'Paused')
                           then coalesce(ps.assignment_time, ps.creation)
                       end
                   ) as assignment_time,
                   max(
                       case
                           when ps.assigned_to = %s
                            and ps.status = 'Completed'
                           then coalesce(ps.finish_time, ps.modified)
                       end
                   ) as completion_time,
                   max(
                       case
                           when ps.status = 'Completed'
                           then coalesce(ps.finish_time, ps.modified)
                       end
                   ) as order_completion_time
              from `tabProduction Stage` ps
              inner join `tabDoor Cutting Order` dco
                      on dco.name = ps.door_cutting_order
             where ifnull(ps.piece_label, '') = ''
               and ps.door_cutting_order in ({placeholders})
             group by ps.door_cutting_order
            """,
            [user, user, *names],
            as_dict=True,
        )
        return {str(row.door_cutting_order): row for row in rows}

    def production_routes(self, route_names: Sequence[str]) -> dict[str, Any]:
        routes: dict[str, Any] = {}
        for route_name in dict.fromkeys(
            str(value).strip() for value in route_names if str(value or "").strip()
        ):
            try:
                routes[route_name] = production_routing_repository.get_route(route_name)
            except (ValueError, AttributeError):
                continue
        return routes

    def assignee_filter_options(self) -> tuple[dict[str, str], ...]:
        """List current assignees from the actor's native DCO permission scope."""

        rows = frappe.get_list(
            _ORDER_DOCTYPE,
            filters={"current_assignee": ["is", "set"]},
            fields=["current_assignee"],
            distinct=True,
            limit_page_length=0,
        )
        assignees = sorted(
            {
                str(row.current_assignee).strip()
                for row in rows
                if str(row.current_assignee or "").strip()
            }
        )
        if not assignees:
            return ()

        users = frappe.get_all(
            "User",
            filters={"name": ["in", assignees]},
            fields=["name", "full_name"],
            limit_page_length=max(len(assignees), 1),
        )
        labels = {
            str(user.name): str(user.full_name or user.name).strip()
            for user in users
            if user.name
        }
        options = (
            {"value": user, "label": labels.get(user) or user}
            for user in assignees
        )
        return tuple(
            sorted(
                options,
                key=lambda option: (option["label"].casefold(), option["value"]),
            )
        )

    def status_filter_options(self) -> tuple[str, ...]:
        """Return the canonical visible Status values used by List and Kanban."""

        return build_order_status_options()


def _mask_unreadable_child_fields(rows: list[Any]) -> None:
    """Drop child values Document.load would hide from this user.

    Plan freshness reads piece fields. Keeping a financial value that Frappe
    would delete from ``get_doc`` would change the freshness result for a user
    who cannot read that permlevel.
    """

    if frappe.session.user == "Administrator" or not rows:
        return

    roles = set(frappe.get_roles())
    allowed = {
        int(perm.permlevel or 0)
        for perm in frappe.get_meta(_ORDER_DOCTYPE).permissions
        if perm.role in roles and perm.read
    }
    hidden = [
        df.fieldname
        for df in frappe.get_meta(_PIECE_DOCTYPE).fields
        if int(df.permlevel or 0) and int(df.permlevel) not in allowed
    ]
    if not hidden:
        return

    for row in rows:
        for fieldname in hidden:
            if fieldname in row:
                del row[fieldname]


__all__ = ["FrappeOrderListQueryRepository"]
