"""
Move existing documents onto the consolidated _id scheme.

Documents written before the consolidation carry their identifier in an
ordinary field (`id`, `job_id`, `contact_id`, `challenge_id`) alongside a
throwaway ObjectId in `_id`. The new code queries `_id`, so those documents
become invisible to it -- a user in the old shape simply cannot log in.

_id is immutable, so a document cannot be updated into the new shape: each one
is re-inserted under its real identifier and the old copy removed. Safe to
re-run; already-migrated documents are skipped.

    cd backend && MONGODB_URI=... MONGODB_DB_NAME=bizscan_test \
        python scripts/migrate_ids_to_id.py --dry-run
    ... python scripts/migrate_ids_to_id.py
"""

import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.core.config import settings   # noqa: E402
from app.db import database            # noqa: E402

# collection -> the field that becomes _id
COLLECTIONS = {
    "users": "id",
    "card_jobs": "job_id",
    "contacts": "contact_id",
    "otp_challenges": "challenge_id",
    "card_snapshots": "snapshot_id",
}

# Not sparse, so once the field is gone every document indexes as null and the
# second insert collides. These must go with the data.
OBSOLETE_INDEXES = {
    "users": ["id_1"],
    "card_jobs": ["job_id_1", "job_id_1_user_id_1"],
    "contacts": ["contact_id_1"],
    "otp_challenges": ["challenge_id_1"],
    "card_snapshots": ["snapshot_id_1"],
}


async def main() -> int:
    dry = "--dry-run" in sys.argv
    await database.init_db()
    db = database._get_db()

    print(f"\n{'DRY RUN: ' if dry else ''}migrating db='{settings.MONGODB_DB_NAME}'\n")
    total_moved = total_skipped = 0

    for coll, field in COLLECTIONS.items():
        if coll not in await db.list_collection_names():
            continue
        pending = await db[coll].find({field: {"$exists": True}}).to_list(None)
        already = await db[coll].count_documents({field: {"$exists": False}})
        if not pending:
            print(f"  {coll:<16} nothing to migrate ({already} already on _id)")
            continue

        moved = skipped = 0
        for doc in pending:
            new_id = doc.get(field)
            if new_id is None:
                skipped += 1
                continue
            new_doc = {k: v for k, v in doc.items() if k not in (field, "_id")}
            new_doc["_id"] = new_id
            if dry:
                moved += 1
                continue
            # If a migrated copy already exists, drop the stale original rather
            # than failing the whole run.
            if await db[coll].find_one({"_id": new_id}):
                await db[coll].delete_one({"_id": doc["_id"]})
                skipped += 1
                continue
            await db[coll].insert_one(new_doc)
            await db[coll].delete_one({"_id": doc["_id"]})
            moved += 1

        total_moved += moved
        total_skipped += skipped
        print(f"  {coll:<16} {moved} migrated, {skipped} skipped, {already} already on _id")

    print()
    for coll, names in OBSOLETE_INDEXES.items():
        if coll not in await db.list_collection_names():
            continue
        for name in names:
            try:
                existing = await db[coll].index_information()
                if name not in existing:
                    continue
                if dry:
                    print(f"  would drop index {coll}.{name}")
                else:
                    await db[coll].drop_index(name)
                    print(f"  dropped index {coll}.{name}")
            except Exception as exc:
                print(f"  could not drop {coll}.{name}: {exc}")

    print(f"\n{'would migrate' if dry else 'migrated'} {total_moved} documents"
          f"{f', skipped {total_skipped}' if total_skipped else ''}")
    await database.close_db()
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
