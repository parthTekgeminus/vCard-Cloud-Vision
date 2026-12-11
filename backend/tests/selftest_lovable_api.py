"""Offline unit tests for Lovable UI-compatible FastAPI endpoints and schemas.

Run: python tests/selftest_lovable_api.py
No live MongoDB, Inngest, or external API calls are used.
"""
import asyncio
import logging
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("GEMINI_API_KEY", "mock-gemini-key")
os.environ.setdefault("GROQ_API_KEY", "mock-groq-key")
os.environ.setdefault("AI_USAGE_LOGGING_ENABLED", "false")
os.environ.setdefault("LOGO_BUCKET_NAME", "")
os.environ.setdefault("ENVIRONMENT", "development")
logging.disable(logging.CRITICAL)

with patch("dotenv.load_dotenv", return_value=False):
    from bson import ObjectId
    from fastapi import HTTPException, Response
    from pydantic import ValidationError
    from app.schemas.contact import (
        ApproveRequest,
        ContactCreate,
        DashboardStats,
        DraftContact,
        Email,
        Organization,
        Person,
        Phone,
    )
    from app.api.routes import auth as auth_route
    from app.api.routes import contacts as contacts_route
    from app.api.routes import jobs as jobs_route
    from app.repositories import user_repo
    from app.services import otp_service


class LovableApiTests(unittest.TestCase):
    def test_dashboard_stats_model_defaults_and_new_fields(self):
        stats = DashboardStats(
            total_contacts=12,
            total_scans=15,
            scans_today=3,
            review_required_count=2,
            failed_count=1,
            queued_count=0,
            pending_count=3,
            pending_jobs=[],
            recent_contacts=[{"contact_id": "contact_1"}],
        )
        self.assertEqual(stats.total_contacts, 12)
        self.assertEqual(stats.total_scans, 15)
        self.assertEqual(stats.scans_today, 3)
        self.assertEqual(len(stats.recent_contacts), 1)

    def test_contact_create_schema_validates_and_normalizes_phones(self):
        req = ContactCreate(
            contact=DraftContact(
                person=Person(display_name="पार्थ महाले", source="user"),
                organization=Organization(name="TEKGEMINUS", source="user"),
                phones=[Phone(raw="+91 98765 43210", source="user")],
                emails=[Email(value="parth@example.com", source="user")],
            )
        )
        self.assertEqual(req.contact.phones[0].normalized, "+919876543210")

        with self.assertRaises(ValidationError):
            ContactCreate(
                contact=DraftContact(
                    phones=[Phone(raw="123", source="user")],
                )
            )

    def test_create_contact_route_rejects_blank_and_saves_valid(self):
        user = {"id": "user-123"}
        blank = ContactCreate(contact=DraftContact())
        with self.assertRaises(HTTPException) as ctx:
            asyncio.run(contacts_route.create_contact(blank, current_user=user))
        self.assertEqual(ctx.exception.status_code, 422)

        valid = ContactCreate(
            contact=DraftContact(
                person=Person(display_name="Asha Rao", source="user"),
                is_starred=True,
            )
        )
        with patch.object(
            contacts_route.contact_repo,
            "save_contact",
            new=AsyncMock(side_effect=lambda uid, cid, data: {**data, "contact_id": cid}),
        ) as save_mock:
            created = asyncio.run(contacts_route.create_contact(valid, current_user=user))

        save_mock.assert_awaited_once()
        self.assertTrue(created["contact_id"].startswith("contact_"))
        self.assertTrue(created["is_starred"])
        self.assertIsNotNone(created.get("starred_at"))

    def test_approve_job_check_returns_duplicate_without_approving(self):
        user = {"id": "user-123"}
        job = {"job_id": "job_1", "status": "review_required"}
        existing = {"contact_id": "contact_existing", "person": {"display_name": "Existing User"}}
        req = ApproveRequest(
            contact=DraftContact(
                person=Person(display_name="New Scan", source="user"),
                emails=[Email(value="dup@example.com", source="user")],
            ),
            duplicate_action="check",
        )
        with (
            patch.object(jobs_route.job_repo, "get_job", new=AsyncMock(return_value=job)),
            patch.object(jobs_route.contact_repo, "find_duplicate", new=AsyncMock(return_value="contact_existing")),
            patch.object(jobs_route.contact_repo, "get_contact", new=AsyncMock(return_value=existing)),
            patch.object(jobs_route.job_repo, "update_job_status", new=AsyncMock()) as update_mock,
        ):
            res = asyncio.run(jobs_route.approve_job("job_1", req, current_user=user))

        self.assertEqual(res["status"], "duplicate")
        self.assertEqual(res["duplicate"]["contact_id"], "contact_existing")
        update_mock.assert_not_awaited()

    def test_retry_card_job_requeues_failed_job(self):
        user = {"id": "user-123"}
        failed_job = {
            "job_id": "job_fail",
            "status": "failed",
            "draft_contact": {
                "source": {
                    "front_image_storage_key": "cards/job_fail/front.jpg",
                    "front_image_url": "/uploads/cards/job_fail/front.jpg",
                }
            },
        }
        with (
            patch.object(jobs_route.job_repo, "get_job", new=AsyncMock(return_value=failed_job)),
            patch.object(jobs_route.job_repo, "update_job_status", new=AsyncMock()) as status_mock,
            patch.object(jobs_route.inngest_client, "send", new=AsyncMock(return_value=["evt_123"])),
            patch.object(jobs_route.job_repo, "set_inngest_event_id", new=AsyncMock()) as evt_mock,
        ):
            res = asyncio.run(jobs_route.retry_card_job("job_fail", current_user=user))

        self.assertEqual(res, {"job_id": "job_fail", "status": "queued"})
        status_mock.assert_awaited_once_with(
            "user-123", "job_fail", "queued", {"error": None, "warnings": []}
        )
        evt_mock.assert_awaited_once_with("user-123", "job_fail", "evt_123")

    def test_otp_service_respects_explicit_e164_international_numbers(self):
        with (
            patch.object(otp_service, "send_msg91_whatsapp_otp", new=AsyncMock(return_value={"success": True})),
            patch.object(otp_service.otp_repo, "create_otp_challenge", new=AsyncMock()),
        ):
            intl = asyncio.run(otp_service.generate_and_send_otp("+14155552671", "+91"))
            local = asyncio.run(otp_service.generate_and_send_otp("9876543210", "+91"))

        self.assertEqual(intl["data"]["phone"], "14155552671")
        self.assertEqual(local["data"]["phone"], "919876543210")

    def test_archive_and_delete_user_handles_legacy_objectid_and_canonical_id(self):
        class _FakeCursor:
            def __init__(self, docs):
                self._docs = docs

            async def to_list(self, length=None):
                return list(self._docs) if length is None else list(self._docs)[:length]

        class _FakeCollection:
            def __init__(self, docs=None):
                self.docs = list(docs or [])

            @staticmethod
            def _matches(doc, flt):
                if "$or" in flt:
                    return any(_FakeCollection._matches(doc, sub) for sub in flt["$or"])
                for key, expected in flt.items():
                    val = doc.get(key)
                    if isinstance(expected, dict) and "$in" in expected:
                        if val not in expected["$in"]:
                            return False
                    elif val != expected:
                        return False
                return True

            async def find_one(self, flt):
                return next((dict(d) for d in self.docs if self._matches(d, flt)), None)

            def find(self, flt):
                return _FakeCursor([dict(d) for d in self.docs if self._matches(d, flt)])

            async def update_one(self, flt, update, upsert=False):
                for doc in self.docs:
                    if self._matches(doc, flt):
                        doc.update(update.get("$set", {}))
                        return
                if upsert:
                    new_doc = {k: v for k, v in flt.items() if not isinstance(v, dict)}
                    new_doc.update(update.get("$set", {}))
                    self.docs.append(new_doc)

            async def insert_one(self, doc):
                self.docs.append(dict(doc))

            async def delete_one(self, flt):
                for i, doc in enumerate(self.docs):
                    if self._matches(doc, flt):
                        self.docs.pop(i)
                        return type("_Res", (), {"deleted_count": 1})()
                return type("_Res", (), {"deleted_count": 0})()

            async def delete_many(self, flt):
                before = len(self.docs)
                self.docs = [d for d in self.docs if not self._matches(d, flt)]
                return type("_Res", (), {"deleted_count": before - len(self.docs)})()

        class _FakeDb:
            def __init__(self, name):
                self.name = name
                self.users = _FakeCollection()
                self.contacts = _FakeCollection()
                self.card_jobs = _FakeCollection()
                self.otp_challenges = _FakeCollection()

        legacy_oid = ObjectId()
        primary = _FakeDb("bizscan_dev")
        deleted = _FakeDb("bizscan_dev_deleted")
        primary.users.docs = [
            {"_id": legacy_oid, "id": "uuid-legacy", "phone": "919226051984"},
            {"_id": "uuid-modern", "phone": "919999999999"},
        ]
        primary.contacts.docs = [{"_id": ObjectId(), "user_id": "uuid-legacy"}]
        primary.card_jobs.docs = [{"_id": ObjectId(), "user_id": "uuid-legacy"}]

        with (
            patch.object(user_repo, "_get_db", return_value=primary),
            patch.object(user_repo, "get_deleted_db", return_value=deleted),
        ):
            legacy_res = asyncio.run(user_repo.archive_and_delete_user("uuid-legacy"))
            modern_res = asyncio.run(user_repo.archive_and_delete_user("uuid-modern"))

        self.assertTrue(legacy_res["success"])
        self.assertEqual(legacy_res["user_id"], "uuid-legacy")
        self.assertEqual(legacy_res["archived_contacts"], 1)
        self.assertEqual(legacy_res["archived_jobs"], 1)
        self.assertTrue(modern_res["success"])
        self.assertEqual(modern_res["user_id"], "uuid-modern")
        self.assertEqual(primary.users.docs, [])
        self.assertEqual(primary.contacts.docs, [])
        self.assertEqual(primary.card_jobs.docs, [])
        self.assertEqual(len(deleted.users.docs), 2)
        self.assertEqual(deleted.users.docs[0]["_id"], legacy_oid)
        self.assertEqual(deleted.users.docs[0]["id"], "uuid-legacy")
        self.assertEqual(deleted.users.docs[0]["account_status"], "deleted")
        self.assertEqual(deleted.users.docs[1]["_id"], "uuid-modern")
        self.assertEqual(len(deleted.contacts.docs), 1)
        self.assertEqual(len(deleted.card_jobs.docs), 1)

    def test_delete_account_route_archive_result_handling(self):
        ok_resp = Response()
        with patch.object(
            auth_route.user_repo,
            "archive_and_delete_user",
            new=AsyncMock(return_value={"success": True, "archive_db": "bizscan_dev_deleted"}),
        ) as archive_mock:
            res = asyncio.run(auth_route.delete_account(ok_resp, current_user={"id": "uuid-legacy"}))

        archive_mock.assert_awaited_once_with("uuid-legacy")
        self.assertTrue(res["success"])

        with patch.object(
            auth_route.user_repo,
            "archive_and_delete_user",
            new=AsyncMock(return_value={"success": False, "message": "User not found."}),
        ):
            with self.assertRaises(HTTPException) as ctx:
                asyncio.run(auth_route.delete_account(Response(), current_user={"id": "missing"}))
        self.assertEqual(ctx.exception.status_code, 404)


if __name__ == "__main__":
    unittest.main(verbosity=2)
