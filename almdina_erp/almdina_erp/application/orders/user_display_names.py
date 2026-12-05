"""Pure helpers for user display labels in activity / audit presentation.

Identity (User.name / email login) stays unchanged. These helpers only choose
what humans see in timeline copy.
"""

from __future__ import annotations


def looks_like_email(value: str | None) -> bool:
    return "@" in str(value or "")


def choose_user_display_name(
    user_id: str | None,
    full_name: str | None,
    *,
    unknown: str,
) -> str:
    """Pick a non-email display label for a user identity.

    Preference:
    1. Trusted full_name that is not the raw id and not email-like
    2. Non-email user id (legacy username logins)
    3. Translated unknown placeholder — never the email address
    """

    uid = str(user_id or "").strip()
    name = str(full_name or "").strip()
    if name and name != uid and not looks_like_email(name):
        return name
    if uid and not looks_like_email(uid):
        return uid
    return str(unknown or "").strip() or "Unknown user"


def collect_unique_user_ids(*groups: object) -> list[str]:
    seen: set[str] = set()
    ordered: list[str] = []
    for group in groups:
        if group is None:
            continue
        if isinstance(group, (str, bytes)):
            values = [group]
        elif isinstance(group, dict):
            values = group.values()
        else:
            try:
                values = list(group)  # type: ignore[arg-type]
            except TypeError:
                values = [group]
        for raw in values:
            uid = str(raw or "").strip()
            if not uid or uid in seen:
                continue
            seen.add(uid)
            ordered.append(uid)
    return ordered


__all__ = [
    "choose_user_display_name",
    "collect_unique_user_ids",
    "looks_like_email",
]
