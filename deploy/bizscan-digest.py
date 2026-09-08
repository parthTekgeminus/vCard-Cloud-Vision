"""
Daily BizScan activity digest, sent to the on-call WhatsApp list.

Answers "did anything happen yesterday, and did any of it fail" in one message,
so nobody has to open a dashboard to find out that scanning has been broken
since Tuesday. It is deliberately a *summary*, not a report: anything that needs
more than one line belongs in the ai-usage endpoints.

RUNS ON THE APP HOST, not on a CI runner. MSG91 rejects non-allowlisted source
IPs with a 401, and CI runners have dynamic egress, so a send from anywhere else
fails -- silently, because MSG91 answers 200 either way.

    # print the message without sending it
    python bizscan-digest.py --dry-run

    # send
    python bizscan-digest.py

Recipients come from /home/ubuntu/alert-recipients.txt and the template from
/home/ubuntu/alert-config.env, the same two files the monitoring pager uses, so
changing who receives this needs no deploy.
"""

import argparse
import asyncio
import json
import sys
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone

from dotenv import dotenv_values
import motor.motor_asyncio as motor

ENV_FILE = "/home/ubuntu/vcard/.env"
RECIPIENTS_FILE = "/home/ubuntu/alert-recipients.txt"
ALERT_CONFIG = "/home/ubuntu/alert-config.env"
MSG91_URL = "https://api.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/bulk/"

WINDOW_HOURS = 24


def _clean(value: str | None) -> str:
    return (value or "").strip().strip('"').strip("'")


def _read_kv(path: str, key: str) -> str:
    try:
        with open(path, encoding="utf-8") as fh:
            for line in fh:
                if line.startswith(f"{key}="):
                    return line.split("=", 1)[1].strip().strip('"').strip("'")
    except FileNotFoundError:
        pass
    return ""


def recipients() -> list[str]:
    try:
        with open(RECIPIENTS_FILE, encoding="utf-8") as fh:
            return [
                line.strip()
                for line in fh
                if line.strip() and not line.lstrip().startswith("#")
            ]
    except FileNotFoundError:
        return []


async def collect(uri: str, db_name: str) -> dict:
    """
    Counts for the last WINDOW_HOURS.

    created_at is stored as an ISO-8601 UTC string on every collection here, so
    a string comparison is a chronological one -- true only while every writer
    keeps that format. ai_usage.ts is a real BSON date and is compared as one.
    """
    since_iso = (datetime.now(timezone.utc) - timedelta(hours=WINDOW_HOURS)).isoformat()
    since_dt = datetime.now(timezone.utc) - timedelta(hours=WINDOW_HOURS)

    client = motor.AsyncIOMotorClient(uri, serverSelectionTimeoutMS=20000)
    db = client[db_name]
    try:
        recent = {"created_at": {"$gte": since_iso}}
        stats = {
            "new_users": await db.users.count_documents(recent),
            "total_users": await db.users.count_documents({}),
            "jobs": await db.card_jobs.count_documents(recent),
            "contacts": await db.contacts.count_documents(recent),
            "stuck": await db.card_jobs.count_documents(
                {"status": "queued", "created_at": {"$lt": since_iso}}
            ),
            "failed_jobs": await db.card_jobs.count_documents(
                {**recent, "status": "failed"}
            ),
            "ai_calls": 0,
            "ai_bad": 0,
        }

        # One pass over ai_usage: total, and anything that was not a clean "ok".
        # "invalid" counts as bad -- it was billed, answered, and unusable, which
        # is the failure that hides behind a 200.
        cursor = db.ai_usage.aggregate(
            [
                {"$match": {"ts": {"$gte": since_dt}}},
                {
                    "$group": {
                        "_id": None,
                        "calls": {"$sum": 1},
                        "bad": {
                            "$sum": {
                                "$cond": [{"$eq": ["$status", "ok"]}, 0, 1]
                            }
                        },
                    }
                },
            ]
        )
        async for row in cursor:
            stats["ai_calls"] = row.get("calls", 0)
            stats["ai_bad"] = row.get("bad", 0)
        return stats
    finally:
        client.close()


def _plural(count: int, noun: str) -> str:
    """"1 card" / "2 cards". This is read by people every morning."""
    return f"{count} {noun}" if count == 1 else f"{count} {noun}s"


def compose(stats: dict) -> str:
    """
    One line, for a template whose body is
    "JSG Biz Network monitoring alert: {{1}} / Please check."

    So it must lead with "BizScan" -- otherwise the page reads as a JSG outage --
    and must not repeat the word "alert". "daily" up front is what distinguishes
    this from a real page at a glance, which matters because it shares a template
    with one.

    NO URL, EVER. MSG91 accepts a variable containing one with HTTP 200 and a
    request_id, and then never delivers the message. Proven by test 2026-08-21.
    """
    day = datetime.now(timezone.utc).strftime("%d %b")
    parts = [
        f"BizScan daily {day}:",
        # "N new users (M total)" was read as N+M on the first real send. The
        # total leads now and the window is named, so neither number can be
        # mistaken for something to add to the other.
        f"{stats['total_users']} users total,"
        f" {stats['new_users']} new in last {WINDOW_HOURS}h.",
        f"{_plural(stats['jobs'], 'card')} scanned,",
        f"{_plural(stats['contacts'], 'contact')} saved,",
        f"{_plural(stats['ai_calls'], 'AI call')}.",
    ]
    problems = []
    if stats["ai_bad"]:
        problems.append(_plural(stats["ai_bad"], "AI failure"))
    if stats["failed_jobs"]:
        problems.append(f"{_plural(stats['failed_jobs'], 'card')} failed")
    if stats["stuck"]:
        problems.append(f"{_plural(stats['stuck'], 'job')} STUCK")
    parts.append(f"{', '.join(problems)}." if problems else "No failures.")
    return " ".join(parts)


def send(message: str) -> int:
    authkey = _read_kv(ENV_FILE, "MSG91_AUTHKEY")
    number = _read_kv(ENV_FILE, "MSG91_INTEGRATED_NUMBER")
    template = _read_kv(ALERT_CONFIG, "ALERT_TEMPLATE")
    namespace = _read_kv(ALERT_CONFIG, "ALERT_NAMESPACE")

    if not authkey or not number:
        print("MSG91 config missing - not sending")
        return 1
    if not template:
        print("no ALERT_TEMPLATE - refusing to send free-form")
        print("WhatsApp only delivers free-form inside a 24h reply window, so a")
        print("scheduled digest sent that way would simply never arrive.")
        return 1

    people = recipients()
    if not people:
        print(f"no recipients in {RECIPIENTS_FILE} - nobody to notify")
        return 0

    failures = 0
    for to in people:
        payload = {
            "integrated_number": number,
            "content_type": "template",
            "payload": {
                "messaging_product": "whatsapp",
                "type": "template",
                "template": {
                    "name": template,
                    "language": {"code": "en", "policy": "deterministic"},
                    "namespace": namespace or None,
                    "to_and_components": [
                        {
                            "to": [to],
                            "components": {"body_1": {"type": "text", "value": message}},
                        }
                    ],
                },
            },
        }
        request = urllib.request.Request(
            MSG91_URL,
            data=json.dumps(payload).encode(),
            headers={"authkey": authkey, "Content-Type": "application/json"},
            method="POST",
        )
        masked = f"{to[:4]}*****{to[-3:]}"
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                body = response.read().decode()[:200]
                print(f"sent {masked} -> HTTP {response.status} {body}")
        except urllib.error.HTTPError as exc:
            print(f"sent {masked} -> HTTP {exc.code} {exc.read().decode()[:200]}")
            failures += 1
        except Exception as exc:
            print(f"sent {masked} -> FAILED {exc}")
            failures += 1

    # A 200 here means MSG91 accepted the message, NOT that it was delivered.
    # The two are genuinely different and nothing in the response distinguishes
    # them -- the only proof of delivery is a handset.
    return 1 if failures else 0


async def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--dry-run", action="store_true", help="print the message, send nothing"
    )
    args = parser.parse_args()

    cfg = dotenv_values(ENV_FILE)
    uri = _clean(cfg.get("MONGODB_URI"))
    db_name = _clean(cfg.get("MONGODB_DB_NAME"))
    if not uri or not db_name:
        print(f"no Mongo config in {ENV_FILE}")
        return 1

    stats = await collect(uri, db_name)
    message = compose(stats)

    print(f"db      : {db_name}")
    print(f"window  : last {WINDOW_HOURS}h")
    print(f"stats   : {stats}")
    print(f"message : {message}")
    print(f"length  : {len(message)} chars")

    if args.dry_run:
        print("\n(dry run - nothing sent)")
        return 0
    print()
    return send(message)


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
