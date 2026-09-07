"""
Per-model rates used to turn recorded token counts into an estimated spend.

Deliberately EMPTY by default. Provider prices change, and a number that is
merely plausible is worse than no number here: it would be read as a bill.
Every ai_usage record stores its raw token and unit counts regardless, so
"who is using the AI, on what, how often" works with no pricing configured at
all — only the cost column stays null.

To turn cost on, read the current rates off the provider's own pricing page and
set AI_PRICING_JSON in that environment's .env:

    AI_PRICING_JSON='{"groq":{"openai/gpt-oss-120b":{"input_per_million":0.15,
                      "output_per_million":0.75}},
                      "google_vision":{"*":{"per_unit":0.0015}}}'

  groq / gemini    -> "input_per_million", "output_per_million"
  google_vision    -> "per_unit" (Vision bills per feature per image, not tokens)

"*" is a wildcard model key, used when a provider bills a flat rate.
"""

import json
import logging
from typing import Any, Optional

from app.core.config import settings

logger = logging.getLogger(__name__)

DEFAULT_PRICING: dict[str, dict[str, dict[str, float]]] = {}

_pricing_cache: Optional[dict[str, Any]] = None


def _pricing() -> dict[str, Any]:
    global _pricing_cache
    if _pricing_cache is not None:
        return _pricing_cache

    table: dict[str, Any] = json.loads(json.dumps(DEFAULT_PRICING))
    raw = settings.AI_PRICING_JSON
    if raw:
        try:
            override = json.loads(raw)
            for provider, models in override.items():
                table.setdefault(provider, {}).update(models)
        except Exception as exc:
            logger.warning(
                "AI_PRICING_JSON is not valid JSON, falling back to defaults: %s", exc)

    _pricing_cache = table
    return table


def _rate_for(provider: str, model: Optional[str]) -> Optional[dict[str, float]]:
    models = _pricing().get(provider)
    if not models:
        return None
    if model and model in models:
        return models[model]
    return models.get("*")


def estimate_cost_usd(
    provider: str,
    model: Optional[str],
    *,
    input_tokens: Optional[int] = None,
    output_tokens: Optional[int] = None,
    units: Optional[int] = None,
) -> Optional[float]:
    """Estimated USD for one call, or None when no rate is configured."""
    rate = _rate_for(provider, model)
    if not rate:
        return None

    cost = 0.0
    priced = False

    if units is not None and "per_unit" in rate:
        cost += units * float(rate["per_unit"])
        priced = True
    if input_tokens is not None and "input_per_million" in rate:
        cost += (input_tokens / 1_000_000) * float(rate["input_per_million"])
        priced = True
    if output_tokens is not None and "output_per_million" in rate:
        cost += (output_tokens / 1_000_000) * float(rate["output_per_million"])
        priced = True

    return round(cost, 8) if priced else None
