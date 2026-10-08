"""
Mapping between the identifier Mongo stores and the name the API uses.

Documents store their identifier in `_id` -- the one field Mongo guarantees to
be unique, by construction rather than by an index that could fail to build.
The API and the frontend still speak `job_id`, `contact_id`, `challenge_id` and
`id`, so the repository layer translates at the boundary and nothing above it
changes.

Keeping the translation here, rather than inline in each repository, means the
two directions cannot drift apart.
"""

from typing import Any, Optional

# Public identifier name per collection.
USER_ID = "id"
JOB_ID = "job_id"
CONTACT_ID = "contact_id"
CHALLENGE_ID = "challenge_id"


def to_mongo(doc: dict, field: str) -> dict:
    """Outgoing: move the public identifier into `_id`.

    Returns a copy -- callers frequently reuse the dict they passed in, and
    mutating it would leave them holding a document with no public id.
    """
    out = dict(doc)
    if field in out:
        out["_id"] = out.pop(field)
    return out


def from_mongo(doc: Optional[dict], field: str) -> Optional[dict]:
    """Incoming: expose `_id` under its public name. None passes through."""
    if doc is None:
        return None
    out = dict(doc)
    raw_id = out.pop("_id", None)

    # Preserve existing public id (UUID) if present; otherwise use stringified _id
    if field not in out or not out[field]:
        if raw_id is not None:
            out[field] = str(raw_id)
    else:
        out[field] = str(out[field])

    return out


def from_mongo_many(docs: list[dict], field: str) -> list[dict]:
    return [from_mongo(d, field) for d in docs]


def id_filter(field: str, value: Any, **extra: Any) -> dict:
    """A query filter keyed on `_id`, plus any additional constraints.

    `id_filter(JOB_ID, job_id, user_id=uid)` reads as the query it replaces
    while making it obvious which part is the identifier.
    """
    query: dict[str, Any] = {"_id": value}
    query.update(extra)
    return query
