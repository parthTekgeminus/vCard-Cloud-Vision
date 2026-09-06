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
| Frontend | `bizscan.jsgbiznetwork.com` | `bizscan-test.jsgbiznetwork.com` |
| API | `bizscan-api.jsgbiznetwork.com` | `bizscan-test-api.jsgbiznetwork.com` |
| Path | `/home/ubuntu/vcard` | `/home/ubuntu/vcard-staging` |
| Service | `vcard-backend.service` | `vcard-staging.service` |
| Port | `127.0.0.1:8000` | `127.0.0.1:8001` |
| Workers | 2 | 1 |
| Memory cap | `MemoryMax=2500M` | `MemoryMax=800M` |
| CPU | default | `CPUWeight=20` |
| Database | `visiting_card_extractor` | `visiting_card_extractor_staging` |
| Inngest app | `bizscan`, `IS_PRODUCTION=true` | `bizscan-staging`, `IS_PRODUCTION=false` |
| WhatsApp OTP | really sent | `SKIP_WHATSAPP_OTP=true`, fixed code `123456` |
| Indexing | indexed | `noindex` header + `Disallow: /` |

**Both APIs** run on the same EC2 instance behind one nginx, each with its own
vhost in `/etc/nginx/sites-available/` (`vcard-backend.conf`,
`bizscan-test.conf`) and its own Let's Encrypt certificate.

**Both frontends** are static builds in S3 behind CloudFront, private buckets
reached through an Origin Access Control. Neither is on the EC2 instance.

| | bucket | distribution |
|---|---|---|
| production | `vcard-jsgbiznetwork` | `EHWSX911XH2UH` |
| staging | `bizscan-test-jsgbiznetwork` | `E2DW0YAA168JP2` |

Both serve SPA routing: 403 and 404 return `/index.html` with a 200, so deep
links like `/login` work.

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

**`SKIP_WHATSAPP_OTP=true` with `DEV_FIXED_OTP=123456`, and `DEV_AUTH_BYPASS=false`.**
This combination matters and is easy to get wrong.

`SKIP_WHATSAPP_OTP` stops the real MSG91 send but still creates a genuine OTP
challenge, so staging performs **real authentication** and issues real tokens —
testers just log in with a known code and no message reaches anyone's phone.

`DEV_AUTH_BYPASS` is a blunter flag and is deliberately **off**. Read
`app/api/dependencies.py`: when it is on and no token is present, the
dependency returns `MOCK_DEV_USER` instead of raising 401, so the entire API
becomes unauthenticated. Staging briefly ran that way on 2026-09-06 and was
publicly readable until it was corrected.

Because staging now authenticates properly, it needs no nginx basic auth — and
must not have any, since a browser will not send basic-auth credentials on
cross-origin XHR from the frontend to the API, which would break the app.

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

CI/CD is `.github/workflows/deploy.yml`.

| push to | deploys |
|---|---|
| `test` | staging |
| `main` | production |

Auth is GitHub OIDC into `BizScan-GitHubDeploy`. **No secrets are stored in
GitHub.** The role can send one SSM document to one instance, write the two
frontend buckets, invalidate the two distributions, and read/write the
artifact bucket. Nothing else.

### How it works

A single `target` job resolves branch → environment once; every later job reads
its outputs. Deploying staging code to production is therefore not a mistake
the workflow can make.

**Backend.** The host has no GitHub credentials and cannot clone a private
repo, so the backend ships as a tarball via `s3://bizscan-deploy-851791243936`
(30-day expiry). The host has no AWS CLI either, so it fetches that tarball
using the application venv's **boto3** and the instance role — adding 230 MB of
tooling to a 2-vCPU box to copy one file is a poor trade.

Before restarting, the deploy runs `python -c 'import app.main'`. A broken tree
fails while the old process is still serving, rather than after it is gone. It
then polls for **401** on the health path: 401 proves the app is up *and* auth
is enforced, where 200 would mean up and unauthenticated.

`pip install` runs only when `requirements.txt` actually changes.

**Frontend.** Built with `--mode production` or `--mode test`, then checked
against the environment's expected API hostname *before* publishing. A bundle
pointing at the wrong API is the one mistake that would silently let staging
write to production data.

Staging's `robots.txt` is overwritten with `Disallow: /` after sync, because
`public/robots.txt` is production's and staging must never inherit it.

### The OIDC trap, twice over

Two things about the subject claim cost two failed runs. Both are invisible
until you compare the exact strings.

**1. `environment:` rewrites the subject.** Adding it to a job changes the
claim from `repo:OWNER/REPO:ref:refs/heads/test` to
`repo:OWNER/REPO:environment:staging`. Do not add it without updating the trust
policy. Pinning to the ref is also the stronger claim — a workflow can declare
any environment name, but it cannot fake its branch.

**2. This repo uses immutable IDs in the subject.** Check with:

```bash
gh api repos/parthTekgeminus/vCard-Cloud-Vision/actions/oidc/customization/sub
```

It returns `repo:parthTekgeminus@315753180/vCard-Cloud-Vision@1334028398` —
numeric owner and repo IDs embedded — where `tekgeminus-in/CommunityGenAI`
returns the plain name. The trust policy must match that exact string. The
error either way is an unhelpful `Not authorized to perform
sts:AssumeRoleWithWebIdentity`.

### Manual deploy, if the pipeline is unavailable

```bash
sudo -u ubuntu rsync -a --exclude venv --exclude .env --exclude .git \
     <new-code>/ /home/ubuntu/vcard-staging/
sudo -u ubuntu /home/ubuntu/vcard-staging/venv/bin/pip install -r \
     /home/ubuntu/vcard-staging/requirements.txt   # only if requirements changed
sudo systemctl restart vcard-staging.service
```

Production is the same with `vcard` / `vcard-backend`. **Restarting production
costs ~30-60s of 502s** while uvicorn reloads — nginx stays up and returns 502
throughout, so a fast 502 right after a deploy is startup, not a crash.

Access to the box is **SSM, not SSH** — port 22 is restricted to eight CIDRs:

```bash
aws ssm send-command --instance-ids i-0dd07bcb2612e4a63 \
  --document-name AWS-RunShellScript --profile alfiya --region ap-south-1 \
  --parameters 'commands=["systemctl status vcard-staging --no-pager"]'
```

### Branches

`main` was aligned with `test` on 2026-09-06 (it was still on v0.3.0 with the
old `app.db.mongodb` layer and password auth). The two had unrelated histories,
so this was a merge that took `test`'s tree wholesale — all 14 of the original
`main` commits remain in history.

## 5. Networking

The public IP is **Elastic**: `13.200.230.253`. It was previously an
Amazon-assigned `43.205.233.149`, which was released on 2026-09-06 and no longer
exists — any config still naming it is stale.

**Changing this IP breaks WhatsApp login.** MSG91 rejects non-allowlisted source
IPs with a 401, so a new address must be allowlisted at MSG91 *before* it is
attached, or OTP delivery stops for every user. Verified working from the current
IP on 2026-09-06.

DNS is Route 53, zone `Z01916343GBYKB7ZEWQ5D`. Four records:

| name | type | target |
|---|---|---|
| `bizscan` | alias | CloudFront `EHWSX911XH2UH` |
| `bizscan-api` | A, TTL 60 | `13.200.230.253` |
| `bizscan-test` | alias | CloudFront `E2DW0YAA168JP2` |
| `bizscan-test-api` | A, TTL 60 | `13.200.230.253` |

The two frontends point at CloudFront, not at the instance. Only the two API
names resolve to the box, so the IP warning above applies to those alone.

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

---

## 8. SEO — production only

Production serves real `robots.txt`, `sitemap.xml` and `llms.txt` from
`frontend/public/`. Before 2026-09-06 all three resolved through the SPA
404-to-`index.html` fallback, so crawlers asking for them received HTML with a
`text/html` content type.

`robots.txt` allows only `/`, `/login` and `/signup`. Every other route is
behind authentication and would bounce a crawler to the login page, so it is
excluded rather than crawled and discarded. `sitemap.xml` lists those same
three URLs for the same reason.

`index.html` carries canonical, `robots`, Open Graph, Twitter and
`WebApplication` JSON-LD. Twitter uses `summary`, not `summary_large_image`,
because the only artwork available is square (`icon-512.png`).

**Staging is excluded from search engines by two independent mechanisms**, so
neither one failing exposes it: an `X-Robots-Tag: noindex, nofollow, noarchive,
nosnippet` response header at CloudFront, and its own `Disallow: /` robots.txt
written by the deploy. The header is authoritative and does not depend on the
build being correct.

---

## 9. Code removed on 2026-09-06

`app/services/auth_service.py` and `app/services/email_service.py` were
deleted. They implemented **password authentication** — `register_user`,
`authenticate_user`, `get_password_hash`/`verify_password`, plus verification
and password-reset emails over SES.

That model was superseded by WhatsApp OTP in v0.4.0. Nothing imported
`auth_service`, the live route `app/api/routes/auth.py` mentions "password"
zero times, and there was no `.pyc` for either module on the production host —
so neither had ever been loaded in production.

`email_service.py` had never been committed at all; it existed only on the
server, which is what made the missing import look like a problem worth
solving. Deleting the caller was the better answer than committing the callee.

Still orphaned by that removal and safe to clean up in a follow-up:
`get_password_hash`, `verify_password` and `pwd_context` in `core/security.py`
(note `create_access_token` there is still used), the `UserCreate` schema, and
`passlib[bcrypt]` plus `bcrypt` in `requirements.txt`.
