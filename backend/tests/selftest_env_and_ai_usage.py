"""
Self-checks for the wrong-environment DB guard and the AI usage recorder.

Deliberately dependency-free: the backend has no test framework and adding
pytest to requirements.txt would install it onto the production host, which is a
2-vCPU box. Run it directly:

    cd backend && python tests/selftest_env_and_ai_usage.py

Exits non-zero on the first failure.
"""

import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

# Settings are read at import time, so the environment has to be set up first.
os.environ.setdefault("MONGODB_URI", "mongodb://localhost:27017")
os.environ["AI_USAGE_LOGGING_ENABLED"] = "true"
os.environ["AI_PRICING_JSON"] = (
    '{"groq":{"m1":{"input_per_million":10,"output_per_million":20}},'
    '"google_vision":{"*":{"per_unit":0.0015}}}'
)

from app.core import context  # noqa: E402
from app.db.database import (  # noqa: E402
    WrongEnvironmentDatabase,
    _uri_host,
    verify_expected_db,
)
from app.services import ai_pricing, ai_usage  # noqa: E402

_passed = 0


def check(label: str, condition: bool) -> None:
    global _passed
    if not condition:
        print(f"FAIL  {label}")
        sys.exit(1)
    _passed += 1
    print(f"ok    {label}")


def raises(fn) -> bool:
    try:
        fn()
    except WrongEnvironmentDatabase:
        return True
    return False


# --------------------------------------------------------------- URI parsing
SRV = "mongodb+srv://user:p%40ss&word@bizscan.ab12cde.mongodb.net/?appName=X"
check("host is parsed out of an SRV uri",
      _uri_host(SRV) == "bizscan.ab12cde.mongodb.net")
check("credentials never survive host parsing",
      "p%40ss" not in _uri_host(SRV) and "user" not in _uri_host(SRV))
check("plain mongodb:// uri parses",
      _uri_host("mongodb://localhost:27017/db") == "localhost:27017")

# ------------------------------------------------------------ db name guard
check("matching db name passes",
      verify_expected_db("bizscan_prod", "bizscan_prod") is None)
check("mismatched db name raises",
      raises(lambda: verify_expected_db("bizscan_prod", "bizscan_test")))
check("unset expectation is a no-op (local dev)",
      verify_expected_db("anything_at_all", None) is None)

# --------------------------------------------------------------- host guard
check("matching cluster host passes",
      verify_expected_db("bizscan_prod", "bizscan_prod", uri=SRV,
                         expected_host="bizscan.ab12cde.mongodb.net") is None)
check("right db name on the OLD cluster still raises",
      raises(lambda: verify_expected_db(
          "bizscan_prod", "bizscan_prod",
          uri="mongodb+srv://u:p@cluster0.eacfsp0.mongodb.net/",
          expected_host="bizscan.ab12cde.mongodb.net")))

# ------------------------------------------------------------------ pricing
ai_pricing._pricing_cache = None
check("token pricing is applied from AI_PRICING_JSON",
      ai_pricing.estimate_cost_usd("groq", "m1", input_tokens=1_000_000,
                                   output_tokens=500_000) == 20.0)
check("wildcard per-unit pricing is applied",
      ai_pricing.estimate_cost_usd("google_vision", "annotate_image", units=2)
      == 0.003)
check("an unpriced model yields None, not zero",
      ai_pricing.estimate_cost_usd("gemini", "some-model",
                                   input_tokens=1000) is None)


# ------------------------------------------------------------- usage records
class _GroqResponse:
    class usage:
        prompt_tokens = 120
        completion_tokens = 34


class _GeminiResponse:
    class usage_metadata:
        prompt_token_count = 7
        candidates_token_count = 9


check("groq-shaped usage is read",
      ai_usage.read_token_usage(_GroqResponse()) == (120, 34))
check("gemini-shaped usage is read",
      ai_usage.read_token_usage(_GeminiResponse()) == (7, 9))
check("a response with no usage block does not explode",
      ai_usage.read_token_usage(object()) == (None, None))


def drain() -> list:
    records = list(ai_usage._buffer)
    ai_usage._buffer.clear()
    return records


drain()
context.set_usage_context(user_id="u-1", job_id="j-1", source="selftest")

with ai_usage.track_ai_call("groq", "field_extraction", model="m1") as call:
    call.set_tokens(1_000_000, 500_000)

rec = drain()[0]
check("a successful call is recorded", rec["status"] == "ok")
check("the record is attributed to the user",
      rec["user_id"] == "u-1" and rec["job_id"] == "j-1")
check("the record carries the source", rec["source"] == "selftest")
check("tokens land on the record",
      rec["input_tokens"] == 1_000_000 and rec["output_tokens"] == 500_000)
check("cost is computed from the configured rate",
      rec["estimated_cost_usd"] == 20.0)
check("latency is measured", rec["latency_ms"] >= 0)

try:
    with ai_usage.track_ai_call("gemini", "logo_bbox", model="g1"):
        raise TimeoutError("provider timed out")
except TimeoutError:
    pass
rec = drain()[0]
check("a raising call is recorded as an error", rec["status"] == "error")
check("the exception type is kept", rec["error_type"] == "TimeoutError")

try:
    with ai_usage.track_ai_call("groq", "field_extraction", model="m1") as call:
        call.mark_invalid("schema mismatch")
        raise ValueError("bad json")
except ValueError:
    pass
rec = drain()[0]
check("mark_invalid survives a subsequent raise", rec["status"] == "invalid")
check("the invalid detail is preserved", rec["detail"] == "schema mismatch")
check("the raising type is still captured", rec["error_type"] == "ValueError")


# Attribution has to survive the thread hop: the OCR and Groq calls run inside
# asyncio.to_thread, which copies the context rather than sharing it.
def _in_thread() -> None:
    with ai_usage.track_ai_call("google_vision", "ocr",
                                model="annotate_image", units=3):
        pass


async def _thread_hop() -> None:
    context.set_usage_context(user_id="u-thread", job_id="j-thread",
                              source="selftest")
    await asyncio.to_thread(_in_thread)


drain()
asyncio.run(_thread_hop())
rec = drain()[0]
check("attribution survives asyncio.to_thread", rec["user_id"] == "u-thread")
check("vision units are recorded", rec["units"] == 3)
check("per-unit cost is applied", rec["estimated_cost_usd"] == 0.0045)


# A failing flush must not lose records.
async def _flush_requeues_on_failure() -> None:
    drain()
    with ai_usage.track_ai_call("groq", "field_extraction", model="m1"):
        pass
    before = len(ai_usage._buffer)
    written = await ai_usage.flush_once()   # no Mongo here, so this must fail
    check("a failed flush writes nothing", written == 0)
    check("a failed flush re-buffers instead of dropping",
          len(ai_usage._buffer) == before)


asyncio.run(_flush_requeues_on_failure())
drain()

print(f"\n{_passed} checks passed")
