# BizScan — production and staging

Both environments run on **one EC2 instance**, `i-0dd07bcb2612e4a63` (`bizscan-api`,
t3.medium, ap-south-1a). Written 2026-09-06 from the live boxes, not from intent —
if this file and the box disagree, the box is right and this file is stale.

> The files under `deploy/` in this repo are **not** what runs. They were already
> stale before this document existed. Read the live unit and nginx config over SSM.

---

## 1. The two environments

| | production | staging |
|---|---|---|
| Hostname | `bizscan-api.jsgbiznetwork.com` | `bizscan-test.jsgbiznetwork.com` |
| Path | `/home/ubuntu/vcard` | `/home/ubuntu/vcard-staging` |
| Service | `vcard-backend.service` | `vcard-staging.service` |
| Port | `127.0.0.1:8000` | `127.0.0.1:8001` |
| Workers | 2 | 1 |
| Memory cap | `MemoryMax=2500M` | `MemoryMax=800M` |
| CPU | default | `CPUWeight=20` |
| Database | `visiting_card_extractor` | `visiting_card_extractor_staging` |
| Inngest app | `bizscan`, `IS_PRODUCTION=true` | `bizscan-staging`, `IS_PRODUCTION=false` |
| Auth | real WhatsApp OTP | `DEV_AUTH_BYPASS=true` |
| Reachable by | anyone | HTTP basic auth at nginx |

Both sit behind the same nginx, each with its own vhost in `/etc/nginx/sites-available/`
(`vcard-backend.conf`, `bizscan-test.conf`) and its own Let's Encrypt certificate.

---

## 2. Why staging is configured the way it is

Each of these exists because of a specific failure it prevents. Changing one
without understanding it will reintroduce that failure.

**`MemoryMax=800M` and `CPUWeight=20`.** Staging shares a box with production, so
without hard caps a runaway test starves the live service. The ceiling matters:
production was cgroup-OOM-killed on 2026-09-04 at a 1200M cap while the host still
had ~700MB free and 1.9GB of unused swap. A cgroup limit kills inside the cgroup
regardless of host memory — **swap does not protect you**, and `free` shows nothing
wrong. Prod's cap is now 2500M; 800M for staging leaves headroom even if both peak.

**A separate database name.** The single most important line. Without it, "testing
on staging" writes to real customer records.

**A separate Inngest app id, and `IS_PRODUCTION=false`.** Inngest is the job queue.
Staging copied from prod's `.env` inherits `INNGEST_APP_ID=bizscan` and registers
against the *same queue*, so staging would pick up and process **real production
jobs**. This is not hypothetical — it was caught during setup.

**`DEV_AUTH_BYPASS=true`, plus basic auth.** The bypass stops staging sending real
WhatsApp OTPs to real phones. But read `app/api/dependencies.py`: when the flag is
on and no token is present, the dependency returns `MOCK_DEV_USER` instead of
raising 401 — **the API is completely unauthenticated**. That is why nginx basic
auth is not optional here. If you ever turn the bypass off, the app authenticates
properly and basic auth can go; while it is on, basic auth is the only thing
between staging and the internet.

---

## 3. Things that are shared, deliberately or otherwise

Staging is *not* fully isolated. It shares with production:

- the same MongoDB **cluster** (different database — that is the isolation)
- the same S3 logo bucket `vcard-jsgbiznetwork-logos` and CDN `logos.jsgbiznetwork.com`
- the same Gemini, Groq, AWS and MSG91 credentials
- the same host, kernel and nginx — a reboot or a bad `nginx -t` affects both

Acceptable today. If staging ever needs to be genuinely independent, the buckets
and API keys are the next things to split.

---

## 4. Deploying

There is **no CI/CD yet**. Deployment is manual.

Intended branch mapping once pipelines exist:

- `test` branch → staging
- `main` branch → production

**Production currently runs the `test` branch**, and `main` is behind (v0.3.0 vs
v0.4.0). `main` must be brought forward before production is switched to it —
deploying `main` today would regress production hard.

Manual deploy, staging:

```bash
# code
sudo -u ubuntu rsync -a --exclude venv --exclude .env --exclude .git \
     <new-code>/ /home/ubuntu/vcard-staging/
# deps, only if requirements.txt changed
sudo -u ubuntu /home/ubuntu/vcard-staging/venv/bin/pip install -r \
     /home/ubuntu/vcard-staging/requirements.txt
sudo systemctl restart vcard-staging.service
```

Production is the same with `vcard` / `vcard-backend.service`. **Restarting
production costs ~30-60s of 502s** while uvicorn reloads — nginx stays up and
returns 502 during it, so a fast 502 after a deploy is startup, not a crash.

Access to the box is **SSM, not SSH** — port 22 is restricted to eight CIDRs:

```bash
aws ssm send-command --instance-ids i-0dd07bcb2612e4a63 \
  --document-name AWS-RunShellScript --profile alfiya --region ap-south-1 \
  --parameters 'commands=["systemctl status vcard-staging --no-pager"]'
```

---

## 5. Networking

The public IP is **Elastic**: `13.200.230.253`. It was previously an
Amazon-assigned `43.205.233.149`, which was released on 2026-09-06 and no longer
exists — any config still naming it is stale.

**Changing this IP breaks WhatsApp login.** MSG91 rejects non-allowlisted source
IPs with a 401, so a new address must be allowlisted at MSG91 *before* it is
attached, or OTP delivery stops for every user. Verified working from the current
IP on 2026-09-06.

DNS is Route 53, zone `Z01916343GBYKB7ZEWQ5D`, TTL 60 on both A records.

---

## 6. Monitoring

`monitor.yml` in `tekgeminus-in/CommunityGenAI` runs every 15 minutes from GitHub
Actions and covers BizScan production: auth enforcement, frontend, TLS expiry,
disk, memory, swap, service state, recent OOM kills, and **cgroup memory against
the service's cap, failing at 85%** so the next approach to the ceiling pages
before a kill rather than after. Failures send WhatsApp via MSG91 and open a
GitHub issue.

**Two gaps, stated rather than hidden:**

- **Staging is not monitored.** Deliberate — it is allowed to be broken.
- **Application errors are not covered.** The monitor watches infrastructure. An
  invalid Gemini key once degraded card validation to "lenient pass" for three
  days while every endpoint returned 200 and every check stayed green. Catching
  that class of failure needs crash analytics (Sentry or equivalent), which is
  not deployed.

---

## 7. Do not serve the API schema

`docs_url`, `redoc_url` and `openapi_url` are all `None` in `app/main.py`. They
were previously public, publishing all 32 paths, 43 operations and 29 data models
including field names for contacts and auth tokens. All three must stay `None` —
`/redoc` and `/openapi.json` are separate routes, so disabling only `/docs`
leaves the schema fully readable.
