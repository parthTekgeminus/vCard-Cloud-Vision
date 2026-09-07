"""
Repository-layer integration test against a real MongoDB.

This is the gate for the _id consolidation. Every identifier path the refactor
touches -- users.id, card_jobs.job_id, contacts.contact_id,
otp_challenges.challenge_id, and the user_id foreign key joining them -- is
exercised here against a real database, because that is where the risk is. The
failure mode being guarded against is quiet: documents coming back without
their identifier rather than an exception.

Route-level testing was deliberately not used: /approve requires a job already
through the AI pipeline, which would make the gate slow, costly and flaky
without covering anything extra.

    cd backend && MONGODB_URI=... MONGODB_DB_NAME=bizscan_dev \
        python tests/integration_repositories.py

REFUSES to run against a database whose name is not dev/test. It writes and
deletes real documents.
"""

import asyncio
import os
import sys
import uuid

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.core.config import settings              # noqa: E402
from app.db import database                       # noqa: E402
from app.repositories import (                    # noqa: E402
    contact_repo, job_repo, otp_repo, user_repo,
)

MARKER = f"itest-{uuid.uuid4().hex[:8]}"
_passed = 0
_failed = []


def check(label, condition):
    global _passed
    if condition:
        _passed += 1
        print(f"  ok    {label}")
    else:
        _failed.append(label)
        print(f"  FAIL  {label}")


async def main():
    db_name = settings.MONGODB_DB_NAME
    if not any(t in db_name for t in ("dev", "test")):
        print(f"REFUSING: MONGODB_DB_NAME is '{db_name}'. This test writes and "
              f"deletes documents and only runs against dev/test.")
        return 1

    await database.init_db()
    db = database._get_db()
    print(f"\nintegration test against db='{db_name}'  marker={MARKER}\n")

    phone = "9199" + uuid.uuid4().int.__str__()[:8]

    # ---------------------------------------------------------------- users
    user, created = await user_repo.find_or_create_user_by_phone(phone, "Integration Test")
    uid = user["id"]
    check("find_or_create_user_by_phone creates a user", created and bool(uid))
    check("the new user carries an identifier", isinstance(uid, str) and len(uid) > 0)

    again, created_again = await user_repo.find_or_create_user_by_phone(phone, "Integration Test")
    check("calling it again returns the same user, not a duplicate",
          not created_again and again["id"] == uid)

    fetched = await user_repo.get_user_by_id(uid)
    check("get_user_by_id round-trips", fetched is not None and fetched["id"] == uid)

    by_phone = await user_repo.get_user_by_phone(phone)
    check("get_user_by_phone round-trips", by_phone is not None and by_phone["id"] == uid)

    updated = await user_repo.update_user_profile(uid, {"full_name": "Renamed"})
    check("update_user_profile writes and returns the user",
          updated is not None and updated.get("full_name") == "Renamed")
    check("update_user_profile preserves the identifier", updated.get("id") == uid)

    # ----------------------------------------------------------------- jobs
    job_id = f"job_{uuid.uuid4().hex[:12]}"
    await job_repo.save_job(uid, {"job_id": job_id, "status": "draft", "marker": MARKER})
    job = await job_repo.get_job(uid, job_id)
    check("save_job then get_job round-trips", job is not None)
    check("the job carries its identifier", job and job.get("job_id") == job_id)
    check("the job carries its user_id foreign key", job and job.get("user_id") == uid)

    await job_repo.update_job_status(uid, job_id, "review_required")
    job = await job_repo.get_job(uid, job_id)
    check("update_job_status persists", job and job["status"] == "review_required")

    listed = await job_repo.get_jobs_by_user(uid)
    check("get_jobs_by_user finds it", any(j.get("job_id") == job_id for j in listed))
    check("listed jobs still carry their identifier",
          all(j.get("job_id") for j in listed))

    filtered = await job_repo.get_jobs_by_user(uid, status="review_required")
    check("get_jobs_by_user filters by status",
          any(j.get("job_id") == job_id for j in filtered))

    other = await job_repo.get_job("someone-else", job_id)
    check("a job is not readable by another user", other is None)

    raw_user = await db.users.find_one({"_id": uid})
    check("user is stored under _id", raw_user is not None)
    check("user has no leftover duplicate id field",
          raw_user is not None and "id" not in raw_user)

    raw_job = await db.card_jobs.find_one({"_id": job_id})
    check("job is stored under _id", raw_job is not None)
    check("job has no leftover duplicate job_id field",
          raw_job is not None and "job_id" not in raw_job)
    check("job.user_id resolves to the user's _id",
          raw_job is not None and raw_job.get("user_id") == raw_user["_id"])

    # ------------------------------------------------------------- contacts
    contact_id = f"contact_{uuid.uuid4().hex[:12]}"
    await contact_repo.save_contact(uid, contact_id, {
        "contact_id": contact_id,
        "person": {"display_name": "Integration Person"},
        "emails": [{"value": f"{MARKER}@example.com"}],
        "marker": MARKER,
    })
    contact = await contact_repo.get_contact(uid, contact_id)
    check("save_contact then get_contact round-trips", contact is not None)
    check("the contact carries its identifier",
          contact and contact.get("contact_id") == contact_id)

    all_contacts = await contact_repo.get_all_contacts(uid)
    check("get_all_contacts finds it",
          any(c.get("contact_id") == contact_id for c in all_contacts))
    check("listed contacts still carry their identifier",
          all(c.get("contact_id") for c in all_contacts))
    check("get_all_contacts never leaks a raw _id",
          all("_id" not in c for c in all_contacts))

    check("count_contacts is consistent",
          await contact_repo.count_contacts(uid) == len(all_contacts))

    upd = await contact_repo.update_contact(uid, contact_id, {"is_starred": True})
    check("update_contact writes", upd is not None and upd.get("is_starred") is True)
    check("update_contact preserves the identifier",
          upd and upd.get("contact_id") == contact_id)

    starred = await contact_repo.get_starred_contacts(uid)
    check("get_starred_contacts finds it",
          any(c.get("contact_id") == contact_id for c in starred))

    stats = await contact_repo.get_dashboard_stats(uid)
    check("get_dashboard_stats returns a shape", isinstance(stats, dict))

    other_c = await contact_repo.get_contact("someone-else", contact_id)
    check("a contact is not readable by another user", other_c is None)

    raw_contact = await db.contacts.find_one({"_id": contact_id})
    check("contact is stored under _id", raw_contact is not None)
    check("contact has no leftover duplicate contact_id field",
          raw_contact is not None and "contact_id" not in raw_contact)
    check("contact.user_id resolves to the user's _id",
          raw_contact is not None and raw_contact.get("user_id") == uid)

    # ------------------------------------------------------------------ otp
    challenge_id = str(uuid.uuid4())
    await otp_repo.create_otp_challenge(challenge_id, phone, "hash-value")
    ch = await otp_repo.get_otp_challenge(challenge_id)
    check("create then get_otp_challenge round-trips", ch is not None)
    check("the challenge carries its identifier",
          ch and ch.get("challenge_id") == challenge_id)

    raw_ch = await db.otp_challenges.find_one({"_id": challenge_id})
    check("otp challenge is stored under _id", raw_ch is not None)
    check("otp challenge has no leftover duplicate challenge_id field",
          raw_ch is not None and "challenge_id" not in raw_ch)

    attempts = await otp_repo.record_failed_attempt(challenge_id)
    check("record_failed_attempt increments", isinstance(attempts, int) and attempts >= 1)
    check("mark_otp_used succeeds", await otp_repo.mark_otp_used(challenge_id))

    # ------------------------------------------- archive-and-delete the user
    result = await user_repo.archive_and_delete_user(uid)
    check("archive_and_delete_user returns a summary", isinstance(result, dict))
    check("the user is gone from the live database",
          await user_repo.get_user_by_id(uid) is None)
    check("their contacts are gone",
          await contact_repo.get_contact(uid, contact_id) is None)
    check("their jobs are gone", await job_repo.get_job(uid, job_id) is None)

    archive = database.get_deleted_db()
    # Assert on stable fields, not on how the identifier is stored -- keying
    # these off _id would just mirror whatever the code does.
    check("the user was archived, not just deleted",
          await archive.users.count_documents({"phone": phone}) == 1)
    check("their contact was archived",
          await archive.contacts.count_documents({"marker": MARKER}) == 1)
    archived_user = await archive.users.find_one({"phone": phone})
    check("the archived user kept its identifier",
          archived_user is not None and archived_user["_id"] == uid)

    # -------------------------------------------------------------- cleanup
    await archive.users.delete_many({"phone": phone})
    await archive.contacts.delete_many({"marker": MARKER})
    await archive.card_jobs.delete_many({"marker": MARKER})
    await archive.otp_challenges.delete_many({"phone": phone})
    await db.otp_challenges.delete_many({"phone": phone})
    await db.users.delete_many({"phone": phone})
    await db.card_jobs.delete_many({"marker": MARKER})
    await db.contacts.delete_many({"marker": MARKER})
    print("\n  (test documents removed)")

    await database.close_db()

    print(f"\n{_passed} checks passed, {len(_failed)} failed")
    if _failed:
        for f in _failed:
            print(f"  FAILED: {f}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
