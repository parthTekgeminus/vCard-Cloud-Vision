"""Offline tests for Inngest event ID tracking and dead/unlisted queue reconciliation.

Run: python tests/selftest_inngest_reconciler.py
No network, database, or Inngest server is required.
"""
import asyncio
from datetime import datetime, timedelta, timezone
import logging
import os
from pathlib import Path
import re
import sys
import unittest
from unittest.mock import AsyncMock, Mock, patch

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("GEMINI_API_KEY", "mock-gemini-key")
os.environ.setdefault("GROQ_API_KEY", "mock-groq-key")
os.environ.setdefault("AI_USAGE_LOGGING_ENABLED", "false")
os.environ.setdefault("LOGO_BUCKET_NAME", "")
os.environ.setdefault("ENVIRONMENT", "development")
logging.disable(logging.CRITICAL)

with patch("dotenv.load_dotenv", return_value=False):
    from fastapi import HTTPException, UploadFile
    from starlette.datastructures import Headers
    import io
    from app.api.routes import jobs
    from app.services import inngest_reconciler


class _FakeCursor:
    def __init__(self, docs):
        self._docs = docs

    def limit(self, _n):
        return self

    async def to_list(self, length=100):
        return list(self._docs[:length])


class _FakeUpdateResult:
    def __init__(self, modified_count: int):
        self.modified_count = modified_count


class _FakeCollection:
    def __init__(self, docs):
        self.docs = {d["_id"]: d for d in docs}

    def find(self, query, _projection=None):
        statuses = set(query.get("status", {}).get("$in", []))
        target_id = query.get("_id")
        matched = [
            dict(d)
            for d in self.docs.values()
            if d.get("user_id") == query.get("user_id")
            and (not statuses or d.get("status") in statuses)
            and (not target_id or d["_id"] == target_id)
        ]
        return _FakeCursor(matched)

    async def update_one(self, flt, update):
        doc = self.docs.get(flt.get("_id"))
        if not doc or doc.get("user_id") != flt.get("user_id"):
            return _FakeUpdateResult(0)
        allowed_statuses = flt.get("status", {}).get("$in")
        if allowed_statuses and doc.get("status") not in allowed_statuses:
            return _FakeUpdateResult(0)
        for k, v in (update.get("$set") or {}).items():
            doc[k] = v
        for k, v in (update.get("$push") or {}).items():
            doc.setdefault(k, []).append(v)
        return _FakeUpdateResult(1)


class _FakeDB:
    def __init__(self, docs):
        self.card_jobs = _FakeCollection(docs)


def _iso_ago(seconds: float) -> str:
    return (datetime.now(timezone.utc) - timedelta(seconds=seconds)).isoformat()


class ReconcilerTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        inngest_reconciler.clear_reconciler_cache()

    async def test_fresh_job_within_grace_is_untouched(self):
        fake_db = _FakeDB(
            [
                {
                    "_id": "job_fresh",
                    "user_id": "u1",
                    "status": "queued",
                    "inngest_event_id": "evt_1",
                    "created_at": _iso_ago(5),
                    "updated_at": _iso_ago(5),
                }
            ]
        )
        with patch.object(inngest_reconciler, "_get_db", return_value=fake_db), patch.object(
            inngest_reconciler.httpx, "AsyncClient"
        ) as http_cls:
            cleaned = await inngest_reconciler.reconcile_user_in_flight_jobs("u1")
        self.assertEqual(cleaned, 0)
        self.assertEqual(fake_db.card_jobs.docs["job_fresh"]["status"], "queued")
        http_cls.return_value.__aenter__.return_value.get.assert_not_called()

    async def test_active_inngest_batch_job_remains_queued_and_uses_alive_cache(self):
        fake_db = _FakeDB(
            [
                {
                    "_id": "job_batch_99",
                    "user_id": "u1",
                    "status": "queued",
                    "inngest_event_id": "evt_batch_99",
                    "created_at": _iso_ago(240),
                    "updated_at": _iso_ago(240),
                }
            ]
        )
        resp = Mock(status_code=200)
        resp.json.return_value = {"data": [{"run_id": "run_1", "status": "Queued"}]}
        mock_get = AsyncMock(return_value=resp)

        with patch.object(inngest_reconciler, "_get_db", return_value=fake_db), patch.object(
            inngest_reconciler.httpx.AsyncClient, "get", mock_get
        ):
            first = await inngest_reconciler.reconcile_user_in_flight_jobs("u1")
            second = await inngest_reconciler.reconcile_user_in_flight_jobs("u1")

        self.assertEqual(first, 0)
        self.assertEqual(second, 0)
        self.assertEqual(fake_db.card_jobs.docs["job_batch_99"]["status"], "queued")
        self.assertEqual(mock_get.await_count, 1)  # 2nd call hit alive cache

    async def test_missing_cancelled_and_failed_inngest_events_transition_to_failed(self):
        fake_db = _FakeDB(
            [
                {
                    "_id": "job_404",
                    "user_id": "u1",
                    "status": "queued",
                    "inngest_event_id": "evt_404",
                    "updated_at": _iso_ago(30),
                },
                {
                    "_id": "job_empty",
                    "user_id": "u1",
                    "status": "queued",
                    "inngest_event_id": "evt_empty",
                    "updated_at": _iso_ago(30),
                },
                {
                    "_id": "job_cancelled",
                    "user_id": "u1",
                    "status": "ocr_processing",
                    "inngest_event_id": "evt_cancelled",
                    "updated_at": _iso_ago(30),
                },
                {
                    "_id": "job_failed",
                    "user_id": "u1",
                    "status": "extracting",
                    "inngest_event_id": "evt_failed",
                    "updated_at": _iso_ago(30),
                },
                {
                    "_id": "job_legacy_stale",
                    "user_id": "u1",
                    "status": "queued",
                    "updated_at": _iso_ago(120),
                },
            ]
        )

        async def fake_get(url, headers=None):
            if "evt_404" in url:
                return Mock(status_code=404)
            if "evt_empty" in url:
                r = Mock(status_code=200)
                r.json.return_value = {"data": []}
                return r
            if "evt_cancelled" in url:
                r = Mock(status_code=200)
                r.json.return_value = {"data": [{"run_id": "r1", "status": "Cancelled"}]}
                return r
            if "evt_failed" in url:
                r = Mock(status_code=200)
                r.json.return_value = {"data": [{"run_id": "r2", "status": "Failed"}]}
                return r
            raise AssertionError(f"Unexpected URL: {url}")

        with patch.object(inngest_reconciler, "_get_db", return_value=fake_db), patch.object(
            inngest_reconciler.httpx.AsyncClient, "get", side_effect=fake_get
        ), patch.object(inngest_reconciler.inngest_client, "is_production", False):
            cleaned = await inngest_reconciler.reconcile_user_in_flight_jobs("u1")

        self.assertEqual(cleaned, 5)
        processing_view_lag_re = re.compile(r"retry|exhausted|quota|timeout|spike|lag", re.I)
        for jid, expected_err in (
            ("job_404", "queue_unavailable"),
            ("job_empty", "queue_unavailable"),
            ("job_cancelled", "queue_cancelled"),
            ("job_failed", "queue_failed"),
            ("job_legacy_stale", "stalled_in_queue"),
        ):
            doc = fake_db.card_jobs.docs[jid]
            self.assertEqual(doc["status"], "failed")
            self.assertEqual(doc["error"], expected_err)
            msg = doc["warnings"][0]["message"]
            self.assertFalse(
                processing_view_lag_re.search(msg),
                f"Message '{msg}' would trigger false Thank You screen in ProcessingView",
            )

    async def test_dev_server_unreachable_fails_stale_job(self):
        fake_db = _FakeDB(
            [
                {
                    "_id": "job_down",
                    "user_id": "u1",
                    "status": "queued",
                    "inngest_event_id": "evt_down",
                    "updated_at": _iso_ago(60),
                }
            ]
        )
        with patch.object(inngest_reconciler, "_get_db", return_value=fake_db), patch.object(
            inngest_reconciler.httpx.AsyncClient,
            "get",
            side_effect=httpx.ConnectError("connection refused"),
        ), patch.object(inngest_reconciler.inngest_client, "is_production", False):
            cleaned = await inngest_reconciler.reconcile_user_in_flight_jobs("u1")

        self.assertEqual(cleaned, 1)
        self.assertEqual(fake_db.card_jobs.docs["job_down"]["status"], "failed")
        self.assertEqual(fake_db.card_jobs.docs["job_down"]["error"], "queue_unavailable")

    async def test_single_and_batch_routes_record_event_ids_and_discard_on_empty_ids(self):
        fake_upload = UploadFile(
            file=io.BytesIO(b"fakejpeg"),
            filename="card.jpg",
            headers=Headers({"content-type": "image/jpeg"}),
        )
        with patch.object(jobs, "_normalize_exif_sync", return_value=b"fakejpeg"), patch.object(
            jobs,
            "upload_card_image",
            return_value={
                "front_image_url": "https://example.invalid/front.jpg",
                "front_image_storage_key": "cards/j/front.jpg",
            },
        ), patch.object(jobs.job_repo, "save_job", AsyncMock()), patch.object(
            jobs.job_repo, "set_inngest_event_id", AsyncMock()
        ) as set_evt, patch.object(
            jobs.inngest_client, "send", AsyncMock(return_value=["evt_single_1"])
        ):
            res = await jobs.create_card_job(
                files=[fake_upload],
                idempotency_key=None,
                current_user={"id": "u1"},
            )
        self.assertEqual(res["status"], "queued")
        set_evt.assert_awaited_once_with("u1", res["job_id"], "evt_single_1")

        # Empty event_ids must discard the job and return 503
        fake_upload2 = UploadFile(
            file=io.BytesIO(b"fakejpeg"),
            filename="card.jpg",
            headers=Headers({"content-type": "image/jpeg"}),
        )
        with patch.object(jobs, "_normalize_exif_sync", return_value=b"fakejpeg"), patch.object(
            jobs,
            "upload_card_image",
            return_value={
                "front_image_url": "https://example.invalid/front.jpg",
                "front_image_storage_key": "cards/j/front.jpg",
            },
        ), patch.object(jobs.job_repo, "save_job", AsyncMock()), patch.object(
            jobs, "_discard_unqueued_jobs", AsyncMock()
        ) as discard, patch.object(
            jobs.inngest_client, "send", AsyncMock(return_value=[])
        ):
            with self.assertRaises(HTTPException) as ctx:
                await jobs.create_card_job(
                    files=[fake_upload2],
                    idempotency_key=None,
                    current_user={"id": "u1"},
                )
        self.assertEqual(ctx.exception.status_code, 503)
        self.assertEqual(discard.await_count, 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
