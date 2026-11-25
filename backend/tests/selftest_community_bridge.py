"""Offline regressions for POST /api/auth/community/exchange.

Run: cd backend && python tests/selftest_community_bridge.py
No network, database, or credential files are used.
"""

import logging
import os
import sys
import time
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

import jwt
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("MONGODB_URI", "mongodb://localhost:27017")
os.environ["ENVIRONMENT"] = "test"
logging.disable(logging.CRITICAL)

with patch("dotenv.load_dotenv", return_value=False):
    from app.core.config import settings
    from app.core.security import verify_token
    from app.main import app
    from app.repositories import bridge_repo, user_repo


ISSUER = "community-test"
AUDIENCE = "bizscan-test"
SECRET = "test-bridge-secret-32-bytes-minimum"


def _make_assertion(
    *,
    secret: str = SECRET,
    algorithm: str = "HS256",
    iss: str | None = ISSUER,
    aud: str | None = AUDIENCE,
    scope: str | None = "card_scan",
    sub: str | None = "comm-user-1",
    phone: str | None = "+919876543210",
    jti: str | None = "jti-1",
    ttl: int = 60,
    iat_offset: int = 0,
    omit_iat: bool = False,
) -> str:
    now = int(time.time())
    payload: dict = {"exp": now + iat_offset + ttl}
    if not omit_iat:
        payload["iat"] = now + iat_offset
    if iss is not None:
        payload["iss"] = iss
    if aud is not None:
        payload["aud"] = aud
    if scope is not None:
        payload["scope"] = scope
    if sub is not None:
        payload["sub"] = sub
    if phone is not None:
        payload["phone"] = phone
    if jti is not None:
        payload["jti"] = jti
    return jwt.encode(payload, secret, algorithm=algorithm)


class _FakeUsersCollection:
    def __init__(self, initial: list[dict] | None = None):
        self.docs: list[dict] = [dict(d) for d in (initial or [])]

    async def find_one(self, query: dict):
        for doc in self.docs:
            if "$or" in query:
                for clause in query["$or"]:
                    if all(doc.get(k) == v for k, v in clause.items()):
                        return dict(doc)
            elif all(doc.get(k) == v for k, v in query.items()):
                return dict(doc)
        return None

    async def update_one(self, filt: dict, update: dict):
        for doc in self.docs:
            if all(doc.get(k) == v for k, v in filt.items()):
                doc.update(update.get("$set", {}))
                return

    async def insert_one(self, doc: dict):
        self.docs.append(dict(doc))


class _FakeDb:
    def __init__(self, users: list[dict] | None = None):
        self.users = _FakeUsersCollection(users)


class CommunityBridgeTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        self.orig_issuer = settings.COMMUNITY_BRIDGE_ISSUER
        self.orig_aud = settings.COMMUNITY_BRIDGE_AUDIENCE
        self.orig_secret = settings.COMMUNITY_BRIDGE_SECRET
        settings.COMMUNITY_BRIDGE_ISSUER = ISSUER
        settings.COMMUNITY_BRIDGE_AUDIENCE = AUDIENCE
        settings.COMMUNITY_BRIDGE_SECRET = SECRET

    def tearDown(self):
        settings.COMMUNITY_BRIDGE_ISSUER = self.orig_issuer
        settings.COMMUNITY_BRIDGE_AUDIENCE = self.orig_aud
        settings.COMMUNITY_BRIDGE_SECRET = self.orig_secret

    def test_unconfigured_bridge_returns_503(self):
        settings.COMMUNITY_BRIDGE_SECRET = None
        token = _make_assertion()
        res = self.client.post("/api/auth/community/exchange", json={"assertion": token})
        self.assertEqual(res.status_code, 503)

    def test_valid_exchange_provisions_user_mints_900s_token_and_enforces_replay(self):
        seen_jtis: set[str] = set()
        fake_db = _FakeDb()

        async def fake_consume(jti, expires_at, *, sub=None):
            if jti in seen_jtis:
                return False
            seen_jtis.add(jti)
            return True

        token = _make_assertion(jti="jti-unique-1", sub="comm-42", phone="+919876543210")
        with patch.object(bridge_repo, "consume_jti", side_effect=fake_consume), \
             patch.object(user_repo, "_get_db", return_value=fake_db):
            res = self.client.post("/api/auth/community/exchange", json={"assertion": token})
            self.assertEqual(res.status_code, 200)
            body = res.json()
            self.assertEqual(set(body.keys()), {"access_token", "token_type", "expires_in"})
            self.assertEqual(body["token_type"], "bearer")
            self.assertEqual(body["expires_in"], 900)

            decoded = jwt.decode(
                body["access_token"],
                settings.SECRET_KEY,
                algorithms=[settings.ALGORITHM],
            )
            self.assertEqual(verify_token(body["access_token"]), decoded["sub"])
            ttl = decoded["exp"] - int(time.time())
            self.assertTrue(880 <= ttl <= 905, f"unexpected ttl: {ttl}")
            self.assertEqual(len(fake_db.users.docs), 1)
            self.assertEqual(fake_db.users.docs[0]["phone"], "919876543210")
            self.assertEqual(fake_db.users.docs[0]["community_sub"], "comm-42")

            # Authenticated BizScan route accepts the minted Bearer token.
            me_res = self.client.get(
                "/api/auth/me",
                headers={"Authorization": f"Bearer {body['access_token']}"},
            )
            self.assertEqual(me_res.status_code, 200)
            self.assertEqual(me_res.json()["id"], decoded["sub"])

            # Single-use jti blocks replay.
            replay = self.client.post("/api/auth/community/exchange", json={"assertion": token})
            self.assertEqual(replay.status_code, 401)

    def test_10_digit_indian_phone_matches_existing_otp_user(self):
        fake_db = _FakeDb([
            {
                "_id": "existing-bizscan-user",
                "phone": "919876543210",
                "full_name": "Existing User",
                "is_active": True,
                "is_verified": True,
            }
        ])
        token = _make_assertion(jti="jti-match-1", sub="comm-99", phone="9876543210")
        with patch.object(bridge_repo, "consume_jti", AsyncMock(return_value=True)), \
             patch.object(user_repo, "_get_db", return_value=fake_db):
            res = self.client.post("/api/auth/community/exchange", json={"assertion": token})
        self.assertEqual(res.status_code, 200)
        self.assertEqual(verify_token(res.json()["access_token"]), "existing-bizscan-user")
        self.assertEqual(len(fake_db.users.docs), 1)
        self.assertEqual(fake_db.users.docs[0]["community_sub"], "comm-99")

    def test_rejects_bad_claims_lifetimes_and_signatures(self):
        cases = [
            ("wrong_secret", _make_assertion(secret="wrong-secret")),
            ("wrong_issuer", _make_assertion(iss="other-issuer")),
            ("wrong_audience", _make_assertion(aud="other-audience")),
            ("wrong_scope", _make_assertion(scope="admin")),
            ("missing_jti", _make_assertion(jti=None)),
            ("blank_jti", _make_assertion(jti="  ")),
            ("missing_sub", _make_assertion(sub=None)),
            ("expired", _make_assertion(ttl=-15)),
            ("ttl_over_60s_with_iat", _make_assertion(ttl=61)),
            ("ttl_over_60s_without_iat", _make_assertion(ttl=70, omit_iat=True)),
            ("bad_phone", _make_assertion(phone="not-a-phone")),
            ("empty_assertion", ""),
        ]
        with patch.object(bridge_repo, "consume_jti", AsyncMock(return_value=True)) as consume:
            for name, tok in cases:
                with self.subTest(name=name):
                    res = self.client.post("/api/auth/community/exchange", json={"assertion": tok})
                    self.assertEqual(res.status_code, 401, f"{name} returned {res.status_code}: {res.text}")
            self.assertEqual(consume.await_count, 0)

    def test_inactive_user_is_rejected_with_403(self):
        fake_db = _FakeDb([
            {
                "_id": "inactive-user",
                "phone": "919876543210",
                "is_active": False,
                "is_verified": True,
            }
        ])
        token = _make_assertion(jti="jti-inactive", sub="comm-inactive", phone="+919876543210")
        with patch.object(bridge_repo, "consume_jti", AsyncMock(return_value=True)), \
             patch.object(user_repo, "_get_db", return_value=fake_db):
            res = self.client.post("/api/auth/community/exchange", json={"assertion": token})
        self.assertEqual(res.status_code, 403)


if __name__ == "__main__":
    unittest.main(verbosity=2)
