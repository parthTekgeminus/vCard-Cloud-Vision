"""
Self-checks for container-side cloud clock-skew compensation.

Covers HTTPS Date probing, 60-second threshold gating, Google Cloud Vision JWT /
OAuth assertion timestamps, AWS SigV4 X-Amz-Date signing, Vision client cache
epoch invalidation, probe failure resilience, and config overrides.

    cd backend && python tests/selftest_cloud_clock.py
"""

from __future__ import annotations

import base64
import email.utils
import json
import os
import sys
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import Mock, patch

import botocore.auth
import botocore.awsrequest
import botocore.compat
import botocore.credentials
import google.auth._helpers
import httpx
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from google.oauth2 import service_account

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("MONGODB_URI", "mongodb://localhost:27017")
os.environ["CLOUD_CLOCK_SYNC_ENABLED"] = "true"
os.environ.pop("CLOUD_CLOCK_OFFSET_SECONDS", None)

from app.core.config import _parse_optional_float, settings  # noqa: E402
from app.services import cloud_clock, storage_service, vision_ocr  # noqa: E402

_passed = 0


def check(label: str, condition: bool) -> None:
    global _passed
    if not condition:
        print(f"FAIL  {label}")
        sys.exit(1)
    _passed += 1
    print(f"ok    {label}")


def _rfc7231(dt: datetime) -> str:
    return email.utils.format_datetime(dt.astimezone(timezone.utc), usegmt=True)


def _decode_jwt_payload(jwt_token: bytes | str) -> dict:
    token_str = jwt_token.decode("utf-8") if isinstance(jwt_token, bytes) else jwt_token
    payload_b64 = token_str.split(".")[1]
    payload_b64 += "=" * (-len(payload_b64) % 4)
    return json.loads(base64.urlsafe_b64decode(payload_b64).decode("utf-8"))


def _make_ephemeral_sa_info() -> dict:
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    pem = key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    ).decode("ascii")
    return {
        "type": "service_account",
        "project_id": "test-project",
        "private_key_id": "test-key-id",
        "private_key": pem,
        "client_email": "test@test-project.iam.gserviceaccount.com",
        "client_id": "1234567890",
        "auth_uri": "https://accounts.google.com/o/oauth2/auth",
        "token_uri": "https://oauth2.googleapis.com/token",
    }


def _fake_head_with_skew(skew_seconds: float, fail_first: bool = False):
    calls = {"count": 0}

    def _head(url: str, **kwargs):
        calls["count"] += 1
        if fail_first and calls["count"] == 1:
            raise httpx.ConnectError("primary probe blocked")
        target_dt = datetime.now(timezone.utc) + timedelta(seconds=skew_seconds)
        return httpx.Response(200, headers={"Date": _rfc7231(target_dt)})

    return _head, calls


def main() -> None:
    import logging

    logging.disable(logging.INFO)
    sa_info = _make_ephemeral_sa_info()

    # 1. Config helper parsing
    check("_parse_optional_float handles None and empty comments",
          _parse_optional_float(None) is None
          and _parse_optional_float("   ") is None
          and _parse_optional_float("# comment") is None)
    check("_parse_optional_float parses signed floats",
          _parse_optional_float(" -931.5 ") == -931.5)

    # 2. Small skew (< 60s) leaves active offset at exact 0.0
    cloud_clock._reset_for_tests()
    settings.CLOUD_CLOCK_SYNC_ENABLED = True
    settings.CLOUD_CLOCK_OFFSET_SECONDS = None
    small_head, small_calls = _fake_head_with_skew(-12.0)
    offset = cloud_clock.sync_cloud_clock_skew(force=True, http_head=small_head)
    check("sub-60s skew keeps active offset at 0.0", offset == 0.0)
    check("synced hosts do not call second fallback probe", small_calls["count"] == 1)

    # 3. Large forward host skew (host is +931s ahead => offset ~= -931s),
    #    including fallback after primary URL fails
    cloud_clock._reset_for_tests()
    skewed_head, skewed_calls = _fake_head_with_skew(-931.0, fail_first=True)
    offset = cloud_clock.sync_cloud_clock_skew(force=True, http_head=skewed_head)
    check("large host skew activates negative compensation (~-931s)",
          -936.0 <= offset <= -926.0)
    check("fallback probe succeeds when first URL fails", skewed_calls["count"] == 2)
    check("epoch increments when skew activates", cloud_clock.get_clock_epoch() == 1)

    # 4. Google auth naive UTC helper + real JWT/OAuth assertion signing
    g_now = google.auth._helpers.utcnow()
    raw_now_naive = datetime.now(timezone.utc).replace(tzinfo=None)
    delta_g = (g_now - raw_now_naive).total_seconds()
    check("google.auth._helpers.utcnow stays offset-naive", g_now.tzinfo is None)
    check("google.auth._helpers.utcnow is shifted by ~-931s", -938.0 <= delta_g <= -924.0)

    creds = service_account.Credentials.from_service_account_info(
        sa_info,
        scopes=["https://www.googleapis.com/auth/cloud-vision"],
    )
    assertion_jwt = creds._make_authorization_grant_assertion()
    oauth_claims = _decode_jwt_payload(assertion_jwt)
    expected_iat = int(datetime.now(timezone.utc).timestamp() + offset)
    check("GCP OAuth assertion iat is compensated to real UTC",
          abs(oauth_claims["iat"] - expected_iat) <= 3
          and oauth_claims["exp"] == oauth_claims["iat"] + 3600)

    grpc_creds = service_account.Credentials.from_service_account_info(
        sa_info
    ).with_always_use_jwt_access(True)
    grpc_creds._create_self_signed_jwt("https://vision.googleapis.com/")
    bearer_headers = {}
    grpc_creds.before_request(Mock(), "POST", "https://vision.googleapis.com/", bearer_headers)
    bearer_jwt = bearer_headers["authorization"].split(" ", 1)[1]
    grpc_claims = _decode_jwt_payload(bearer_jwt)
    check("GCP self-signed Vision gRPC JWT iat is compensated to real UTC",
          abs(grpc_claims["iat"] - expected_iat) <= 3
          and grpc_claims["exp"] == grpc_claims["iat"] + 3600)

    # 5. Botocore get_current_datetime + real SigV4 X-Amz-Date header
    b_naive = botocore.compat.get_current_datetime(remove_tzinfo=True)
    b_aware = botocore.compat.get_current_datetime(remove_tzinfo=False)
    check("botocore get_current_datetime preserves naive/aware contract",
          b_naive.tzinfo is None and b_aware.tzinfo == timezone.utc)

    aws_creds = botocore.credentials.Credentials("AKIA_TEST", "SECRET_TEST")
    signer = botocore.auth.SigV4Auth(aws_creds, "s3", "ap-south-1")
    req = botocore.awsrequest.AWSRequest(
        method="PUT",
        url="https://example-bucket.s3.ap-south-1.amazonaws.com/test.jpg",
        data=b"abc",
    )
    signer.add_auth(req)
    amz_dt = datetime.strptime(req.headers["X-Amz-Date"], "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc)
    delta_aws = (amz_dt - datetime.now(timezone.utc)).total_seconds()
    check("AWS SigV4 X-Amz-Date is shifted by ~-931s", -938.0 <= delta_aws <= -924.0)

    # 6. Subsequent non-forced call uses O(1) cache (does not re-probe HTTP)
    cached_offset = cloud_clock.ensure_cloud_clock_synced()
    check("cached fast-path returns active offset without network I/O",
          -936.0 <= cached_offset <= -926.0 and skewed_calls["count"] == 2)

    # 7. Probe failures keep current offset cleanly without crashing
    def _all_fail(url: str, **kwargs):
        raise httpx.TimeoutException("timeout")

    kept = cloud_clock.sync_cloud_clock_skew(force=True, http_head=_all_fail)
    check("failed forced re-probe preserves active offset safely", kept == offset)

    # 8. Vision client epoch invalidation rebuilds cached client when skew epoch changes
    cloud_clock._reset_for_tests()
    settings.CLOUD_CLOCK_SYNC_ENABLED = False
    settings.CLOUD_CLOCK_OFFSET_SECONDS = None
    fake_client_1, fake_client_2 = Mock(name="c1"), Mock(name="c2")
    with patch.object(vision_ocr, "_vision_client", None), \
         patch.object(vision_ocr, "_vision_client_epoch", -1), \
         patch.object(vision_ocr.vision, "ImageAnnotatorClient", side_effect=[fake_client_1, fake_client_2]) as factory:
        c_a = vision_ocr._get_vision_client()
        c_b = vision_ocr._get_vision_client()
        settings.CLOUD_CLOCK_OFFSET_SECONDS = -900.0
        c_c = vision_ocr._get_vision_client()
    check("Vision client is cached while epoch matches and rebuilt when skew epoch shifts",
          c_a is fake_client_1 and c_b is fake_client_1 and c_c is fake_client_2 and factory.call_count == 2)

    # 9. Explicit offset skips probing; recovery to <60s resets active offset to 0.0
    cloud_clock._reset_for_tests()
    settings.CLOUD_CLOCK_SYNC_ENABLED = True
    settings.CLOUD_CLOCK_OFFSET_SECONDS = None
    large_head, _ = _fake_head_with_skew(-900.0)
    cloud_clock.sync_cloud_clock_skew(force=True, http_head=large_head)
    check("skew activated before recovery check", cloud_clock.get_cloud_clock_status()["active_offset_seconds"] != 0.0)

    recovered_head, _ = _fake_head_with_skew(0.0)
    cloud_clock.sync_cloud_clock_skew(force=True, http_head=recovered_head)
    check("recovery within 60s clears active offset back to 0.0",
          cloud_clock.get_cloud_clock_status()["active_offset_seconds"] == 0.0)

    # Restore clean test env
    cloud_clock._reset_for_tests()
    settings.CLOUD_CLOCK_OFFSET_SECONDS = None
    settings.CLOUD_CLOCK_SYNC_ENABLED = True
    print(f"\nAll {_passed} cloud clock skew assertions passed.")


if __name__ == "__main__":
    main()
