"""
Populate a dev/test database through the real repository functions, then verify
identity integrity across the whole dataset.

The round-trip test proves a single document survives. This proves the system
holds together at volume: that every foreign key resolves, that no identifier
is duplicated or missing, and that listing, search, pagination and the
dashboard all still return documents carrying their ids.

    cd backend && MONGODB_URI=... MONGODB_DB_NAME=bizscan_dev \
        python tests/populate_dev_and_verify.py [--keep]

Refuses any database whose name is not dev/test.
"""

import asyncio
import os
import sys
import uuid

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.core.config import settings                      # noqa: E402
from app.db import database                               # noqa: E402
from app.repositories import contact_repo, job_repo, otp_repo, user_repo  # noqa: E402
from app.schemas.contact import CardJob                   # noqa: E402

USERS = 5
JOBS_PER_USER = 8
CONTACTS_PER_USER = 6
MARKER = f"popl-{uuid.uuid4().hex[:8]}"

_passed, _failed = 0, []


def check(label, ok, detail=""):
    global _passed
    if ok:
        _passed += 1
        print(f"  ok    {label}")
    else:
        _failed.append(label)
        print(f"  FAIL  {label}  {detail}")


async def main():
    keep = "--keep" in sys.argv
    db_name = settings.MONGODB_DB_NAME
    if not any(t in db_name for t in ("dev", "test")):
        print(f"REFUSING: MONGODB_DB_NAME is '{db_name}'; dev/test only.")
        return 1

    await database.init_db()
    db = database._get_db()
    print(f"\npopulating db='{db_name}'  marker={MARKER}")
    print(f"  {USERS} users x {JOBS_PER_USER} jobs + {CONTACTS_PER_USER} contacts\n")

    created = []
    for u in range(USERS):
        phone = f"9198{uuid.uuid4().int % 10**8:08d}"
        user, _ = await user_repo.find_or_create_user_by_phone(phone, f"Populated User {u}")
        uid = user["id"]

        job_ids, contact_ids = [], []
        for j in range(JOBS_PER_USER):
            job = CardJob(status="draft")
            payload = job.model_dump()
            payload["marker"] = MARKER
            await job_repo.save_job(uid, payload)
            status = ["review_required", "failed", "queued", "completed"][j % 4]
            await job_repo.update_job_status(uid, job.job_id, status)
            job_ids.append(job.job_id)

        for c in range(CONTACTS_PER_USER):
            cid = f"contact_{uuid.uuid4().hex}"
            await contact_repo.save_contact(uid, cid, {
                "person": {"display_name": f"Person {u}-{c}"},
                "organization": {"name": f"Org {c}"},
                "emails": [{"value": f"p{u}c{c}@example.com"}],
                "phones": [{"raw": f"+9198{u}{c}00000", "normalized": f"9198{u}{c}00000"}],
                "is_starred": c % 2 == 0,
                "marker": MARKER,
            })
            contact_ids.append(cid)

        challenge_id = str(uuid.uuid4())
        await otp_repo.create_otp_challenge(challenge_id, phone, "hash")
        created.append({"uid": uid, "phone": phone, "jobs": job_ids,
                        "contacts": contact_ids, "challenge": challenge_id})

    print(f"  created {USERS} users, {USERS*JOBS_PER_USER} jobs, "
          f"{USERS*CONTACTS_PER_USER} contacts\n")

    # ---------------------------------------------------- identity integrity
    user_ids = {c["uid"] for c in created}

    stored_users = await db.users.find({"phone": {"$in": [c["phone"] for c in created]}}).to_list(None)
    check("every user is stored under _id", len(stored_users) == USERS)
    check("no user carries a duplicate id field",
          all("id" not in u for u in stored_users))
    check("user _ids are unique",
          len({u["_id"] for u in stored_users}) == USERS)

    stored_jobs = await db.card_jobs.find({"marker": MARKER}).to_list(None)
    check("every job persisted", len(stored_jobs) == USERS * JOBS_PER_USER,
          f"got {len(stored_jobs)}")
    check("job _ids are unique",
          len({j["_id"] for j in stored_jobs}) == len(stored_jobs))
    check("no job carries a duplicate job_id field",
          all("job_id" not in j for j in stored_jobs))
    orphan_jobs = [j for j in stored_jobs if j.get("user_id") not in user_ids]
    check("every job.user_id resolves to a real user", not orphan_jobs,
          f"{len(orphan_jobs)} orphans")

    stored_contacts = await db.contacts.find({"marker": MARKER}).to_list(None)
    check("every contact persisted", len(stored_contacts) == USERS * CONTACTS_PER_USER,
          f"got {len(stored_contacts)}")
    check("contact _ids are unique",
          len({c["_id"] for c in stored_contacts}) == len(stored_contacts))
    check("no contact carries a duplicate contact_id field",
          all("contact_id" not in c for c in stored_contacts))
    orphan_contacts = [c for c in stored_contacts if c.get("user_id") not in user_ids]
    check("every contact.user_id resolves to a real user", not orphan_contacts,
          f"{len(orphan_contacts)} orphans")

    # ------------------------------------------------- reads at volume
    sample = created[0]
    uid = sample["uid"]

    jobs = await job_repo.get_jobs_by_user(uid, limit=100)
    check("get_jobs_by_user returns this user's jobs only",
          len(jobs) >= JOBS_PER_USER and all(j["user_id"] == uid for j in jobs))
    check("every listed job exposes job_id", all(j.get("job_id") for j in jobs))
    check("listed job_ids match what was created",
          set(sample["jobs"]).issubset({j["job_id"] for j in jobs}))

    pending = await job_repo.get_jobs_by_user(uid, status="pending", limit=100)
    check("status filtering works and keeps ids",
          all(j.get("job_id") for j in pending))

    page1 = await contact_repo.get_all_contacts(uid, skip=0, limit=3)
    page2 = await contact_repo.get_all_contacts(uid, skip=3, limit=3)
    check("pagination returns disjoint pages",
          not ({c["contact_id"] for c in page1} & {c["contact_id"] for c in page2}))
    check("paginated contacts all expose contact_id",
          all(c.get("contact_id") for c in page1 + page2))
    check("pagination never leaks a raw _id",
          all("_id" not in c for c in page1 + page2))

    total = await contact_repo.count_contacts(uid)
    check("count matches created", total == CONTACTS_PER_USER, f"got {total}")

    found = await contact_repo.get_all_contacts(uid, search="Person")
    check("search returns results carrying ids",
          found and all(c.get("contact_id") for c in found))

    starred = await contact_repo.get_starred_contacts(uid)
    check("starred filter works and keeps ids",
          starred and all(c.get("contact_id") for c in starred))

    dup = await contact_repo.find_duplicate(uid, ["p0c0@example.com"], [])
    check("find_duplicate returns a usable contact id",
          dup in sample["contacts"], f"got {dup}")

    stats = await contact_repo.get_dashboard_stats(uid)
    check("dashboard counts this user's jobs", stats["review_required_count"] >= 1)
    check("dashboard pending_jobs expose job_id",
          all(j.get("job_id") for j in stats["pending_jobs"]))

    # every created id must be individually fetchable
    misses = []
    for c in created:
        for jid in c["jobs"]:
            if await job_repo.get_job(c["uid"], jid) is None:
                misses.append(jid)
        for cid in c["contacts"]:
            if await contact_repo.get_contact(c["uid"], cid) is None:
                misses.append(cid)
    check("every created id is individually fetchable", not misses,
          f"{len(misses)} missing")

    # cross-user isolation at volume
    other = created[1]["uid"]
    leaks = [jid for jid in sample["jobs"] if await job_repo.get_job(other, jid)]
    check("no job leaks across users", not leaks, f"{len(leaks)} leaked")

    # ------------------------------------------------------------- cleanup
    if keep:
        print(f"\n  --keep: leaving {MARKER} data in {db_name}")
    else:
        for c in created:
            await user_repo.archive_and_delete_user(c["uid"])
        archive = database.get_deleted_db()
        for coll in ("users", "contacts", "card_jobs", "otp_challenges"):
            await archive[coll].delete_many(
                {"$or": [{"marker": MARKER},
                         {"phone": {"$in": [c["phone"] for c in created]}}]})
        await db.otp_challenges.delete_many(
            {"phone": {"$in": [c["phone"] for c in created]}})
        await db.card_jobs.delete_many({"marker": MARKER})
        await db.contacts.delete_many({"marker": MARKER})
        remaining = (await db.card_jobs.count_documents({"marker": MARKER})
                     + await db.contacts.count_documents({"marker": MARKER}))
        check("cleanup removed everything", remaining == 0, f"{remaining} left")

    await database.close_db()
    print(f"\n{_passed} checks passed, {len(_failed)} failed")
    for f in _failed:
        print(f"  FAILED: {f}")
    return 1 if _failed else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
