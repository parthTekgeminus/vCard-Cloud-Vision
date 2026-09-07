"""
Print the AI usage report to a terminal.

The same aggregations the /api/v1/ai-usage endpoints serve, without needing a
token or an ADMIN_PHONES entry — useful on the box, and useful before the
allowlist is configured. It imports the repository rather than re-implementing
the pipelines, so this and the API can never disagree.

    cd backend && python scripts/ai_usage_report.py --days 30
    cd backend && python scripts/ai_usage_report.py --user <user_id>

Reads MONGODB_URI / MONGODB_DB_NAME from the environment or backend/.env, so it
reports on whichever environment it is run in.
"""

import argparse
import asyncio
import os
import sys
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.core.config import settings          # noqa: E402
from app.db import database                   # noqa: E402
from app.repositories import ai_usage_repo    # noqa: E402


def _fmt(n) -> str:
    if n is None:
        return "-"
    if isinstance(n, float):
        return f"{n:,.4f}" if 0 < n < 1 else f"{n:,.2f}"
    return f"{n:,}"


def _cost(value, calls_with_pricing: bool) -> str:
    # Absent pricing is not zero spend; say so rather than printing $0.00.
    if not calls_with_pricing:
        return "unpriced"
    return f"${value:,.4f}"


def _table(rows: list[dict], columns: list[tuple]) -> None:
    if not rows:
        print("    (nothing in this window)")
        return

    # Format first, then size the columns. Sizing on the raw values truncates
    # anything the formatter makes longer -- "1516.4" fits a 6-wide column but
    # "1,516.40" does not, and the report silently loses the decimals.
    def render(value, fmt):
        if fmt:
            return fmt(value)
        return "" if value is None else str(value)

    body = [[render(r.get(key), fmt) for _, key, fmt in columns] for r in rows]
    headers = [str(h) for h, _, _ in columns]
    widths = [
        min(40, max(len(headers[i]), *(len(row[i]) for row in body)))
        for i in range(len(columns))
    ]

    print("    " + "  ".join(h.ljust(w) for h, w in zip(headers, widths)))
    print("    " + "  ".join("-" * w for w in widths))
    for row in body:
        print("    " + "  ".join(cell[:w].ljust(w) for cell, w in zip(row, widths)))


async def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--days", type=int, default=30)
    parser.add_argument("--user", help="drill into one user_id")
    parser.add_argument("--top", type=int, default=20)
    args = parser.parse_args()

    await database.init_db()
    end = datetime.now(timezone.utc)
    start = end - timedelta(days=args.days)

    print()
    print(f"AI usage — environment={settings.ENVIRONMENT} db={settings.MONGODB_DB_NAME}")
    print(f"window: last {args.days} days  ({start:%Y-%m-%d} to {end:%Y-%m-%d})")
    print("=" * 78)

    if args.user:
        detail = await ai_usage_repo.user_detail(args.user, start, end)
        who = detail.get("full_name") or detail.get("phone") or "(unknown user)"
        print(f"\nUSER {args.user}  —  {who}\n")
        _table(detail["breakdown"], [
            ("PROVIDER", "provider", None), ("OPERATION", "operation", None),
            ("MODEL", "model", None), ("SOURCE", "source", None),
            ("CALLS", "calls", _fmt), ("ERR", "errors", _fmt),
            ("INVALID", "invalid", _fmt),
            ("IN TOK", "input_tokens", _fmt), ("OUT TOK", "output_tokens", _fmt),
            ("AVG ms", "avg_latency_ms", _fmt),
        ])
        await database.close_db()
        return

    ov = await ai_usage_repo.overview(start, end)
    priced = bool(ov.get("estimated_cost_usd"))
    print(f"""
  people using AI     {_fmt(ov['active_users'])}
  jobs processed      {_fmt(ov['jobs'])}
  provider calls      {_fmt(ov['calls'])}   ok {_fmt(ov['ok'])} / errors {_fmt(ov['errors'])} / invalid {_fmt(ov['invalid'])}
  tokens              {_fmt(ov['input_tokens'])} in, {_fmt(ov['output_tokens'])} out
  vision units        {_fmt(ov['units'])}
  avg latency         {_fmt(ov['avg_latency_ms'])} ms
  estimated cost      {_cost(ov['estimated_cost_usd'], priced)}""")

    if ov["invalid"]:
        # Billed, answered, unusable. It never shows up as an error rate.
        print(f"\n  NOTE: {ov['invalid']} call(s) were billed and returned nothing usable.")
    if not priced:
        print("\n  Cost is unpriced — set AI_PRICING_JSON to get spend figures.")

    print("\n  WHERE IT IS USED")
    _table(await ai_usage_repo.summary_by_provider(start, end), [
        ("PROVIDER", "provider", None), ("OPERATION", "operation", None),
        ("MODEL", "model", None), ("CALLS", "calls", _fmt),
        ("USERS", "user_count", _fmt), ("ERR", "errors", _fmt),
        ("IN TOK", "input_tokens", _fmt), ("OUT TOK", "output_tokens", _fmt),
        ("UNITS", "units", _fmt), ("AVG ms", "avg_latency_ms", _fmt),
    ])

    print("\n  WHO IS USING IT")
    _table(await ai_usage_repo.summary_by_user(start, end, limit=args.top), [
        ("USER ID", "user_id", None), ("NAME", "full_name", None),
        ("PHONE", "phone", None), ("CALLS", "calls", _fmt),
        ("JOBS", "job_count", _fmt), ("ERR", "errors", _fmt),
        ("IN TOK", "input_tokens", _fmt), ("OUT TOK", "output_tokens", _fmt),
        ("LAST SEEN", "last_seen", lambda d: d.strftime("%Y-%m-%d %H:%M") if d else "-"),
    ])

    print("\n  HOW MUCH, OVER TIME")
    _table(await ai_usage_repo.timeseries(start, end, unit="day"), [
        ("DAY", "bucket", lambda d: d.strftime("%Y-%m-%d") if d else "-"),
        ("USERS", "active_users", _fmt), ("CALLS", "calls", _fmt),
        ("ERR", "errors", _fmt), ("INVALID", "invalid", _fmt),
        ("IN TOK", "input_tokens", _fmt), ("OUT TOK", "output_tokens", _fmt),
        ("UNITS", "units", _fmt),
    ])
    print()
    await database.close_db()


if __name__ == "__main__":
    asyncio.run(main())
