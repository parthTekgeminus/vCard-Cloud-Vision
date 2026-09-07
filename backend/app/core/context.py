"""
Request- and job-scoped attribution context.

The AI services (Cloud Vision OCR, Groq extraction, Gemini logo detection) sit
three or four frames below the point where we know *who* triggered the work.
Threading a user_id through every one of those signatures would touch a dozen
call sites and still miss the ones reached from a retry. Instead the pipeline
entry points stamp the context once and the services read it when they log.

contextvars propagate into `asyncio.to_thread` (it copies the current context),
which is how the synchronous OCR and Groq calls stay attributed.
"""

import contextvars
from typing import Any, Optional

_user_id: contextvars.ContextVar[Optional[str]] = contextvars.ContextVar(
    "bizscan_user_id", default=None)
_job_id: contextvars.ContextVar[Optional[str]] = contextvars.ContextVar(
    "bizscan_job_id", default=None)
_source: contextvars.ContextVar[Optional[str]] = contextvars.ContextVar(
    "bizscan_source", default=None)


def set_usage_context(
    *,
    user_id: Optional[str] = None,
    job_id: Optional[str] = None,
    source: Optional[str] = None,
) -> None:
    """Stamp the current task's context. Only non-None values are applied."""
    if user_id is not None:
        _user_id.set(user_id)
    if job_id is not None:
        _job_id.set(job_id)
    if source is not None:
        _source.set(source)


def get_usage_context() -> dict[str, Any]:
    return {
        "user_id": _user_id.get(),
        "job_id": _job_id.get(),
        "source": _source.get(),
    }
