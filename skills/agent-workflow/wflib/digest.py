"""Canonical content digest used to bind a human approval to the exact plan content."""
from __future__ import annotations

import hashlib
import json
from typing import Any, Dict

# Fields that legitimately differ between a reviewed draft and its approved snapshot.
VOLATILE_PLAN_FIELDS = ("handoff_id", "created_at", "approval")


def canonical_bytes(obj: Any) -> bytes:
    """Deterministic UTF-8 JSON (sorted keys, no insignificant whitespace)."""
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def plan_digest(document: Dict[str, Any]) -> str:
    """SHA-256 of the reviewable content of a plan envelope (see ``VOLATILE_PLAN_FIELDS``)."""
    content = {key: value for key, value in document.items() if key not in VOLATILE_PLAN_FIELDS}
    return hashlib.sha256(canonical_bytes(content)).hexdigest()
