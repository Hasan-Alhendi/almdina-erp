"""Scoped, expiring debug evidence. Never a preview or a plan revision."""
from contextlib import contextmanager
import json
import re

from ...application.cutting.inspector import digest, encoded

TTL_SECONDS = 600
MAX_BYTES = 12_000_000
MAX_REPORTS_PER_SITE = 12


class EvidenceStore:
    def __init__(self, cache, site, user, order):
        self.cache = cache
        site_prefix = "masar:inspector:" + digest(site)
        self.index_key = site_prefix + ":index"
        self.lock_key = site_prefix + ":lock"
        self.prefix = site_prefix + ":" + digest([user, order]) + ":"

    @contextmanager
    def lease(self):
        from redis.exceptions import LockError

        lock = self.cache.lock(self.lock_key, timeout=TTL_SECONDS)
        acquired = lock.acquire(blocking=False)
        try:
            yield acquired
        finally:
            if acquired:
                try:
                    lock.release()
                except LockError:
                    pass

    def put(self, report):
        payload = encoded(report)
        if len(payload) > MAX_BYTES:
            raise ValueError("evidence_size")
        key = self.prefix + report["manifest"]["run_id"]
        # The service holds the site lease for calculation and publication.
        recent = list(self.cache.get_value(self.index_key) or ())
        recent = [item for item in recent if item != key]
        for item in recent[:max(0, len(recent) - MAX_REPORTS_PER_SITE + 1)]:
            self.cache.delete_value(item)
        recent = recent[-(MAX_REPORTS_PER_SITE-1):]
        self.cache.set_value(self.index_key, [*recent, key], expires_in_sec=TTL_SECONDS)
        self.cache.set_value(key, payload, expires_in_sec=TTL_SECONDS)

    def get(self, run_id):
        if not isinstance(run_id, str) or not re.fullmatch("[a-f0-9]{32}", run_id):
            return None
        payload = self.cache.get_value(self.prefix + run_id)
        if not isinstance(payload, bytes) or len(payload) > MAX_BYTES:
            return None
        report = json.loads(payload)
        return report if report["manifest"]["run_id"] == run_id else None
