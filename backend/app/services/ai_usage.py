"""
AI call accounting: one record per Cloud Vision / Groq / Gemini request.

Answers "who is using the AI, on which model, how often, and how much of it
failed" -- which nothing in the app could answer before. An invalid Gemini key
once degraded card validation for three days while every endpoint returned 200;
a per-provider error rate makes that class of failure visible.

Two properties matter more than completeness here:

  * It never breaks a scan. Every path swallows its own errors, and a record is
    appended to an in-memory buffer rather than written inline, so Mongo being
    slow or down costs the user nothing.
  * It works from synchronous code. The OCR and Groq calls run inside
    asyncio.to_thread, so the recorder is a plain context manager -- usable in
    both sync and async call sites, because appending to a deque never blocks.

Attribution comes from app.core.context, stamped once at pipeline entry.
"""

import asyncio
import logging
import time
from collections import deque
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Iterator, Optional

from app.core.config import settings
from app.core.context import get_usage_context
from app.services.ai_pricing import estimate_cost_usd

logger = logging.getLogger(__name__)

PROVIDER_GROQ = "groq"
PROVIDER_GEMINI = "gemini"
PROVIDER_VISION = "google_vision"

_buffer: deque[dict] = deque(maxlen=max(100, settings.AI_USAGE_BUFFER_MAX))
_dropped = 0
_flusher: Optional[asyncio.Task] = None


class AiCall:
    """Mutable handle for the call in flight; the caller fills in what it learns."""

    __slots__ = (
        "provider", "operation", "model", "input_tokens", "output_tokens",
        "units", "status", "error_type", "detail",
    )

    def __init__(self, provider: str, operation: str, model: Optional[str],
                 units: Optional[int]) -> None:
        self.provider = provider
        self.operation = operation
        self.model = model
        self.units = units
        self.input_tokens: Optional[int] = None
        self.output_tokens: Optional[int] = None
        self.status = "ok"
        self.error_type: Optional[str] = None
        self.detail: Optional[str] = None

    def set_tokens(self, input_tokens: Optional[int], output_tokens: Optional[int]) -> None:
        self.input_tokens = _as_int(input_tokens)
        self.output_tokens = _as_int(output_tokens)

    def set_model(self, model: Optional[str]) -> None:
        if model:
            self.model = model

    def mark_invalid(self, detail: str) -> None:
        """
        The provider answered, but not usably -- unparseable JSON, no logo box.
        Distinct from an exception: it costs money and still produced nothing,
        which is exactly the failure mode that hides behind a 200.
        """
        self.status = "invalid"
        self.detail = detail


def _as_int(value: Any) -> Optional[int]:
    try:
        return int(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def read_token_usage(response: Any) -> tuple[Optional[int], Optional[int]]:
    """
    Pull prompt/completion counts off a provider response.

    Groq (OpenAI-shaped) uses usage.prompt_tokens / completion_tokens; the
    google-genai SDK uses usage_metadata.prompt_token_count /
    candidates_token_count. Neither is guaranteed to be present, and a missing
    usage block must never take down the call it was measuring.
    """
    try:
        usage = getattr(response, "usage", None)
        if usage is not None:
            return (
                _as_int(getattr(usage, "prompt_tokens", None)),
                _as_int(getattr(usage, "completion_tokens", None)),
            )
        meta = getattr(response, "usage_metadata", None)
        if meta is not None:
            return (
                _as_int(getattr(meta, "prompt_token_count", None)),
                _as_int(getattr(meta, "candidates_token_count", None)),
            )
    except Exception:
        pass
    return None, None


@contextmanager
def track_ai_call(
    provider: str,
    operation: str,
    *,
    model: Optional[str] = None,
    units: Optional[int] = None,
) -> Iterator[AiCall]:
    """
    Time one provider call and record it.

    Wrap only the request itself, and place it INSIDE any try/except the caller
    already has -- several call sites swallow provider errors and return an
    empty result, so an exception has to pass through here first or it gets
    recorded as a success.
    """
    call = AiCall(provider, operation, model, units)
    started = time.perf_counter()
    try:
        yield call
    except BaseException as exc:
        # Do not clobber a status the caller already set. mark_invalid() followed
        # by a raise is a real pattern (Groq returns 200 with unusable JSON, the
        # caller re-raises to trigger its retry) and "invalid" is the more
        # specific fact of the two.
        if call.status == "ok":
            call.status = "error"
        call.error_type = type(exc).__name__
        call.detail = call.detail or str(exc)[:300]
        raise
    finally:
        latency_ms = round((time.perf_counter() - started) * 1000, 2)
        try:
            _enqueue(call, latency_ms)
        except Exception:
            logger.debug("ai_usage: failed to buffer a record", exc_info=True)


def _enqueue(call: AiCall, latency_ms: float) -> None:
    global _dropped
    if not settings.AI_USAGE_LOGGING_ENABLED:
        return

    ctx = get_usage_context()
    record = {
        "ts": datetime.now(timezone.utc),
        "environment": settings.ENVIRONMENT,
        "provider": call.provider,
        "operation": call.operation,
        "model": call.model,
        "user_id": ctx["user_id"],
        "job_id": ctx["job_id"],
        "source": ctx["source"],
        "status": call.status,
        "error_type": call.error_type,
        "detail": call.detail,
        "latency_ms": latency_ms,
        "input_tokens": call.input_tokens,
        "output_tokens": call.output_tokens,
        "units": call.units,
        "estimated_cost_usd": estimate_cost_usd(
            call.provider,
            call.model,
            input_tokens=call.input_tokens,
            output_tokens=call.output_tokens,
            units=call.units,
        ),
    }

    if _buffer.maxlen is not None and len(_buffer) >= _buffer.maxlen:
        # The deque would silently evict its oldest entry; say so instead.
        _dropped += 1
        if _dropped % 100 == 1:
            logger.warning(
                "ai_usage buffer full (%s records); %s dropped so far. Is the "
                "flusher running and Mongo reachable?", _buffer.maxlen, _dropped)
    _buffer.append(record)


async def flush_once() -> int:
    """Drain the buffer into Mongo. Returns how many records were written."""
    if not _buffer:
        return 0

    batch: list[dict] = []
    while _buffer:
        batch.append(_buffer.popleft())

    # Imported here: app.repositories.ai_usage_repo imports app.db.database,
    # and this module is imported by the services that database.py does not
    # depend on. Keeping it local avoids an import cycle at startup.
    from app.repositories import ai_usage_repo

    try:
        return await ai_usage_repo.insert_records(batch)
    except Exception as exc:
        # Put them back rather than lose them, but never grow without bound --
        # the deque's maxlen enforces that for us.
        logger.warning("ai_usage flush failed, re-buffering %s records: %s", len(batch), exc)
        for record in reversed(batch):
            _buffer.appendleft(record)
        return 0


async def _flush_loop() -> None:
    interval = max(1.0, settings.AI_USAGE_FLUSH_SECONDS)
    while True:
        try:
            await asyncio.sleep(interval)
            await flush_once()
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("ai_usage flush loop error")


async def start_usage_flusher() -> None:
    global _flusher
    if not settings.AI_USAGE_LOGGING_ENABLED or _flusher is not None:
        return
    _flusher = asyncio.create_task(_flush_loop())
    logger.info(
        "ai_usage logging enabled (env=%s, flush=%ss, retention=%sd)",
        settings.ENVIRONMENT,
        settings.AI_USAGE_FLUSH_SECONDS,
        settings.AI_USAGE_RETENTION_DAYS,
    )


async def stop_usage_flusher() -> None:
    """Cancel the loop and make a last attempt at whatever is still buffered."""
    global _flusher
    if _flusher is not None:
        _flusher.cancel()
        try:
            await _flusher
        except (asyncio.CancelledError, Exception):
            pass
        _flusher = None
    try:
        await flush_once()
    except Exception:
        logger.debug("ai_usage: final flush failed", exc_info=True)
