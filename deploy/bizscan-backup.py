#!/usr/bin/env python3
"""
Nightly BizScan MongoDB backup -> s3://jsgbiznetwork-backups-851791243936/mongo/

Atlas M0 provides no backups of any kind, so this is the only copy of the
production data other than the live cluster.

Mirrors the existing jsgbiznetwork_prod job exactly: one gzipped `--archive`
per database at mongo/<db>/YYYY/MM/DD/<db>-<UTC>.archive.gz. The bucket already
has a lifecycle rule on the mongo/ prefix (Glacier IR at 30 days, expire at
365), so these inherit retention with nothing further to configure.

Credentials come from /home/ubuntu/.bizscan-backup.env, which must QUOTE the
URI: cron sources this file, and an unquoted "&" in the query string truncates
the value. The symptom is a *missing* variable, which points away from the
real cause.

Uses the read-only bizscan_prod_backup user. Exits non-zero if any database
fails, so a failure is visible to cron mail and to any monitor watching it.
"""

import datetime
import os
import subprocess
import sys
import tempfile

import boto3

BUCKET = "jsgbiznetwork-backups-851791243936"
REGION = "ap-south-1"
DATABASES = ["bizscan_prod", "bizscan_prod_deleted"]
ENV_FILE = "/home/ubuntu/.bizscan-backup.env"
LOCAL_DIR = "/home/ubuntu/backups/bizscan"
LOCAL_KEEP_DAYS = 14


def log(message: str) -> None:
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    print(f"{stamp}  {message}", flush=True)


def load_uri() -> str:
    if not os.path.exists(ENV_FILE):
        log(f"FATAL: {ENV_FILE} not found")
        sys.exit(1)
    for line in open(ENV_FILE):
        line = line.strip()
        if line.startswith("MONGODB_URI="):
            return line.split("=", 1)[1].strip().strip('"').strip("'")
    log(f"FATAL: MONGODB_URI not set in {ENV_FILE}")
    sys.exit(1)


def prune_local() -> None:
    if not os.path.isdir(LOCAL_DIR):
        return
    cutoff = datetime.datetime.now().timestamp() - LOCAL_KEEP_DAYS * 86400
    for name in os.listdir(LOCAL_DIR):
        path = os.path.join(LOCAL_DIR, name)
        if os.path.isfile(path) and os.path.getmtime(path) < cutoff:
            os.remove(path)
            log(f"pruned local {name}")


def main() -> int:
    uri = load_uri()
    now = datetime.datetime.now(datetime.timezone.utc)
    stamp = now.strftime("%Y%m%dT%H%M%SZ")
    date_path = now.strftime("%Y/%m/%d")

    os.makedirs(LOCAL_DIR, exist_ok=True)
    s3 = boto3.client("s3", region_name=REGION)
    failures = []

    for db in DATABASES:
        name = f"{db}-{stamp}.archive.gz"
        local = os.path.join(LOCAL_DIR, name)
        key = f"mongo/{db}/{date_path}/{name}"

        result = subprocess.run(
            ["mongodump", f"--uri={uri}", f"--db={db}",
             f"--archive={local}", "--gzip", "--quiet"],
            capture_output=True, text=True,
        )
        if result.returncode != 0:
            # The backup user is granted read on bizscan_prod only. Until it is
            # also granted read on the archive database, that one fails here --
            # loudly, rather than silently producing a partial backup.
            log(f"ERROR: mongodump {db} failed rc={result.returncode}: "
                f"{(result.stderr or '').strip()[:300]}")
            failures.append(db)
            continue

        size = os.path.getsize(local)
        if size == 0:
            log(f"ERROR: {db} dump is empty")
            failures.append(db)
            continue

        try:
            s3.upload_file(local, BUCKET, key)
            head = s3.head_object(Bucket=BUCKET, Key=key)
            if head["ContentLength"] != size:
                raise RuntimeError(
                    f"size mismatch: local {size} vs s3 {head['ContentLength']}")
            log(f"ok {db}: {size:,} bytes -> s3://{BUCKET}/{key}")
        except Exception as exc:
            log(f"ERROR: upload {db} failed: {exc}")
            failures.append(db)

    prune_local()

    if failures:
        log(f"FAILED for: {', '.join(failures)}")
        return 1
    log("backup complete")
    return 0


if __name__ == "__main__":
    sys.exit(main())
