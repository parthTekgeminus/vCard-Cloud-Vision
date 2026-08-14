"""
MVP job store: in-memory dict, so you can build/demo the whole pipeline
before wiring up MongoDB. Swap this module's internals for `db.py`
(Motor/MongoDB) once you get to PRD Phase 2 persistence — the function
signatures here are deliberately the same shape a Mongo-backed version
would need, to make that swap mechanical.
"""
from typing import Dict, Optional
from app.schemas.contact import CardJob

_JOBS: Dict[str, CardJob] = {}
_CONTACTS: Dict[str, dict] = {}


def save_job(job: CardJob) -> None:
    _JOBS[job.job_id] = job


def get_job(job_id: str) -> Optional[CardJob]:
    return _JOBS.get(job_id)


def save_contact(contact_id: str, contact: dict) -> None:
    _CONTACTS[contact_id] = contact


def find_duplicate(emails: list[str], phones: list[str]) -> Optional[str]:
    """Exact match on normalized email/phone (FR-DUP-001)."""
    for cid, c in _CONTACTS.items():
        c_emails = {e["value"].lower() for e in c.get("emails", [])}
        c_phones = {p.get("normalized")
                    for p in c.get("phones", []) if p.get("normalized")}
        if c_emails.intersection(e.lower() for e in emails):
            return cid
        if c_phones.intersection(phones):
            return cid
    return None
