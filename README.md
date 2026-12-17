# BizScan (vCard Cloud Vision)

[![FastAPI](https://img.shields.io/badge/FastAPI-0.115.0-009688?style=flat-square&logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![React](https://img.shields.io/badge/React-19.2.8-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-7.0.2-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-8.2.1-646CFF?style=flat-square&logo=vite&logoColor=white)](https://vitejs.dev/)
[![MongoDB](https://img.shields.io/badge/MongoDB-Atlas-47A248?style=flat-square&logo=mongodb&logoColor=white)](https://www.mongodb.com/)
[![Google Cloud Vision](https://img.shields.io/badge/Google_Cloud-Vision_OCR-4285F4?style=flat-square&logo=googlecloud&logoColor=white)](https://cloud.google.com/vision)
[![Google Gemini](https://img.shields.io/badge/Google-Gemini_AI-8E75C2?style=flat-square&logo=googlegemini&logoColor=white)](https://ai.google.dev/)
[![Inngest](https://img.shields.io/badge/Inngest-Event_Queue-000000?style=flat-square&logo=inngest&logoColor=white)](https://www.inngest.com/)
[![TailwindCSS](https://img.shields.io/badge/TailwindCSS-v4-38B2AC?style=flat-square&logo=tailwind-css&logoColor=white)](https://tailwindcss.com/)
[![PWA Ready](https://img.shields.io/badge/PWA-Offline_First-5A0FC8?style=flat-square&logo=pwa&logoColor=white)](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps)

**BizScan** is an AI-driven business card scanning, text extraction, and contact management platform. It turns physical business cards into clean, validated, searchable digital contacts using a hybrid pipeline: **Google Cloud Vision OCR** for text and geometry, deterministic parsers for phones/emails/URLs, an **LLM extractor** (Groq by default, or Google Gemini multimodal with automatic Groq fallback), and **OpenCV** for image processing and logo cropping.

---

## Table of Contents

- [Key Features](#key-features)
- [System Architecture & Processing Pipeline](#system-architecture--processing-pipeline)
- [Extractor Modes](#extractor-modes)
- [Technology Stack](#technology-stack)
- [Project Directory Structure](#project-directory-structure)
- [Prerequisites](#prerequisites)
- [Environment Configuration](#environment-configuration)
- [Local Development Setup](#local-development-setup)
  - [1. Backend Setup](#1-backend-setup)
  - [2. Frontend Setup](#2-frontend-setup)
  - [3. Inngest Background Worker](#3-inngest-background-worker)
- [Testing](#testing)
- [API Reference](#api-reference)
- [Offline-First & PWA Capabilities](#offline-first--pwa-capabilities)
- [Observability & AI Spend Tracking](#observability--ai-spend-tracking)
- [Deployment](#deployment)
- [Security Notes](#security-notes)

---

## Key Features

### 📷 Camera Capture
- **In-App Camera Viewfinder**: Live video capture with card framing, scan animation, shutter sound, and flash effect.
- **Single & Double-Sided Scanning**: Capture front and back, or upload images in batch (`JPEG`, `PNG`, `HEIC`, `HEIF`).
- **Preprocessing**: EXIF orientation correction, deskewing, and blur/contrast quality checks before OCR.

### 🧠 Hybrid OCR & Extraction
- **Google Cloud Vision OCR**: Dense text plus bounding boxes, used for layout analysis and highlight overlays.
- **Deterministic Fast-Path**: Regex/library parsers for E.164 phone numbers, emails, and URLs.
- **LLM Entity Extraction**: Resolves names, job titles, companies, departments, addresses, tax IDs (GST/PAN), services, and social profiles (LinkedIn, X, Instagram, Facebook, WhatsApp). See [Extractor Modes](#extractor-modes).
- **OCR Grounding**: LLM output is fuzzy-matched back against the OCR text so hallucinated values are dropped; person vs. company names are disambiguated.
- **Per-Field Confidence**: Each field is scored `high` / `medium` / `low` with evidence.
- **Duplicate Detection**: Flags existing contacts that share a phone number or email.

### 🎨 Logo Detection & Isolation
- **Gemini Logo Detection**: Uses `gemini-3.5-flash-lite` (configurable) to locate the company logo on the card.
- **OpenCV Crop**: Crops, pads, and adds transparency to the logo.
- **Storage**: Logos and card images go to AWS S3 (served via CloudFront); the local filesystem is used in development.

### 🔐 Passwordless WhatsApp OTP Login
- **MSG91 Integration**: OTP delivered over WhatsApp.
- **Persistent Sessions**: 365-day JWT in an HTTP-only cookie.
- **Dev/Test Bypass**: `DEV_FIXED_OTP`, `SKIP_WHATSAPP_OTP`, and `DEV_AUTH_BYPASS` for local testing. These are **force-disabled when `ENVIRONMENT=production`**.

### ⚡ Asynchronous Pipeline
- **Inngest Workflows**: Card processing runs as a background function (`process_business_card`) with step-level retries.
- **Job Polling**: The UI moves from upload → processing → review / auto-approved.

### 📇 Contact Management
- **Review & Edit**: Side-by-side card image, bounding-box highlights, custom fields, and live validation.
- **Starred Contacts**: Pin important contacts.
- **vCard Export**: `.vcf` files are generated in the browser ([frontend/src/utils/vcard.ts](frontend/src/utils/vcard.ts)) for import into iOS/Google Contacts, Outlook, or a CRM.
- **Search**: Find contacts by name, company, email, or phone.
- **Multilingual UI**: `i18next` with browser language detection.

---

## System Architecture & Processing Pipeline

```
  ┌────────────────────────────────────────────────────────────────────────┐
  │                           Frontend (PWA)                               │
  │   React 19 + Vite + TailwindCSS + IndexedDB Offline Outbox Queue       │
  └───────────────┬────────────────────────────────────────┬───────────────┘
                  │ 1. Capture / Upload Photo(s)           │ Polling
                  ▼                                        ▼
  ┌────────────────────────────────────────┐     ┌─────────────────────────┐
  │       FastAPI Backend (/api)           │     │ /api/v1/card-jobs/{id}  │
  │  - Auth & Cookie Validation            │     └─────────────────────────┘
  │  - Multipart Upload Ingestion          │
  │  - Enqueue Inngest Background Job      │
  └───────────────┬────────────────────────┘
                  │ 2. Inngest event → process_business_card
                  ▼
  ┌────────────────────────────────────────────────────────────────────────┐
  │                 Inngest Asynchronous Pipeline                          │
  │                                                                        │
  │  [Preprocess]   -> EXIF orientation, deskew, blur & contrast check     │
  │  [Storage]      -> Save card images (S3 / local)                       │
  │  [OCR]          -> Google Cloud Vision text + bounding boxes           │
  │  [Deterministic]-> Phone / email / URL parsers + layout hints          │
  │  [Extract+Logo] -> Run in parallel:                                    │
  │                      • LLM fields (Gemini or Groq, see modes)          │
  │                      • Logo detection + OpenCV crop                    │
  │  [Ground]       -> Validate LLM output against OCR text                │
  │  [Deduplicate]  -> Phone & email conflict check                        │
  │  [Persist]      -> Save card job & draft contact                       │
  └───────────────┬────────────────────────────────────────────────────────┘
                  │ 3. Read/Write Data & Audit Logs
                  ▼
  ┌────────────────────────────────────────────────────────────────────────┐
  │                   MongoDB Atlas                                        │
  │   - users          (Accounts & profiles)                               │
  │   - contacts       (Extracted and verified business contacts)          │
  │   - card_jobs      (Job statuses, OCR bounding boxes, extraction JSON) │
  │   - ai_usage       (Token usage, latencies, model costs per request)   │
  │   - otp_challenges (Active & expired verification challenges)          │
  │                                                                        │
  │   Deleted accounts are archived to a separate "deleted" database.      │
  └────────────────────────────────────────────────────────────────────────┘
```

---

## Extractor Modes

Field extraction is selected by `EXTRACTOR_MODE` ([backend/app/services/gemini_extractor.py](backend/app/services/gemini_extractor.py)):

| Mode | Behaviour |
|---|---|
| `groq` *(default)* | OCR text → Groq LLM (`GROQ_MODEL_ID`) for fields, while Gemini logo detection runs in parallel. |
| `gemini` | Card images + OCR layout → Gemini multimodal (`GEMINI_EXTRACT_MODEL`, falls back to `GEMINI_LOGO_MODEL`) returns fields and logo in one call. **If Gemini fails or times out, the pipeline falls back to `groq` mode automatically.** |

The job records which extractor produced the result.

---

## Technology Stack

### Frontend
- **Framework**: [React 19](https://react.dev/) with [Vite 8](https://vitejs.dev/) & [TypeScript](https://www.typescriptlang.org/)
- **Routing**: [React Router v7](https://reactrouter.com/)
- **Data Fetching**: [TanStack Query](https://tanstack.com/query)
- **Styling**: [Tailwind CSS v4](https://tailwindcss.com/), Radix UI primitives, custom design tokens
- **Animations**: [Framer Motion](https://www.framer.com/motion/)
- **Charts**: [Recharts](https://recharts.org/) (AI usage dashboard)
- **i18n**: `i18next` + `react-i18next`
- **PWA & Offline**: `vite-plugin-pwa`, Workbox, IndexedDB outbox queue
- **Validation**: `libphonenumber-js`, `validator`
- **Icons**: FontAwesome 7 & Lucide

### Backend
- **Framework**: [FastAPI](https://fastapi.tiangolo.com/) with [Uvicorn](https://www.uvicorn.org/)
- **Validation**: [Pydantic v2](https://docs.pydantic.dev/latest/)
- **Database Driver**: [Motor](https://motor.readthedocs.io/) (async MongoDB)
- **Background Jobs**: [Inngest Python SDK](https://www.inngest.com/docs/sdk/python)
- **Computer Vision**: [OpenCV](https://opencv.org/) (`opencv-python-headless`), [Pillow](https://python-pillow.org/)
- **Phone Validation**: Google's `phonenumbers`
- **Security**: `PyJWT`, `passlib[bcrypt]`, HTTP-only cookies

### AI & Cloud Services
- **OCR**: [Google Cloud Vision API](https://cloud.google.com/vision)
- **Logo Detection / Multimodal Extraction**: [Google Gemini](https://ai.google.dev/) (`google-genai` SDK)
- **LLM Extraction**: [Groq](https://groq.com/) (`openai/gpt-oss-120b` by default)
- **Storage & CDN**: AWS S3 & CloudFront
- **OTP Messaging**: [MSG91 WhatsApp API](https://msg91.com/)

---

## Project Directory Structure

```text
vCard-Cloud-Vision/
├── backend/
│   ├── app/
│   │   ├── api/
│   │   │   ├── dependencies.py       # Auth dependency, JWT extraction, dev bypass
│   │   │   └── routes/
│   │   │       ├── ai_usage.py       # AI token & cost analytics (admin only)
│   │   │       ├── auth.py           # OTP send/verify, profile, logout, delete account
│   │   │       ├── contacts.py       # Contact CRUD, starred, dashboard stats
│   │   │       └── jobs.py           # Card upload, batch, validate, retry, approve
│   │   ├── core/
│   │   │   ├── config.py             # Settings & environment validation
│   │   │   ├── context.py            # Per-request/job user attribution (for AI usage)
│   │   │   └── security.py           # JWT signing/verification, cookie helpers
│   │   ├── db/
│   │   │   ├── database.py           # Motor connection lifecycle
│   │   │   └── identity.py           # Mongo _id <-> API ID mapping
│   │   ├── eval/run_eval.py          # Offline extraction-quality evaluation script
│   │   ├── inngest_client.py         # Inngest client initialization
│   │   ├── inngest_functions.py      # process_business_card pipeline
│   │   ├── main.py                   # FastAPI entrypoint, middleware, routers
│   │   ├── repositories/             # DB access (user, contact, job, otp, ai_usage, bridge)
│   │   ├── schemas/                  # Pydantic request/response models
│   │   └── services/
│   │       ├── ai_pricing.py         # Cost estimation per model
│   │       ├── ai_usage.py           # Buffered AI usage logger
│   │       ├── cloud_clock.py        # Clock-skew fix for Vision / S3 auth
│   │       ├── community_bridge.py   # Token exchange with the Community platform
│   │       ├── contact_dedup.py      # Duplicate contact detection
│   │       ├── extraction.py         # Groq LLM extraction + OCR grounding
│   │       ├── field_judge.py        # Field-level confidence scoring
│   │       ├── gemini_extractor.py   # Gemini multimodal extractor + Groq fallback
│   │       ├── gemini_status.py      # Gemini health monitoring
│   │       ├── inngest_reconciler.py # Recovers jobs stuck in Inngest
│   │       ├── job_queue.py          # Job queue status helpers
│   │       ├── layout.py             # OCR layout / region analysis
│   │       ├── logo_extractor.py     # Gemini logo bbox + OpenCV crop
│   │       ├── msg91.py              # MSG91 WhatsApp OTP client
│   │       ├── normalization.py      # Phone, email, address sanitizers
│   │       ├── orientation.py        # EXIF orientation & deskew
│   │       ├── otp_service.py        # OTP generation & verification
│   │       ├── parsers.py            # Deterministic regex parsers
│   │       ├── quality.py            # Blur & contrast checks
│   │       ├── storage_service.py    # S3 & local filesystem storage
│   │       ├── validation.py         # Extracted entity validation
│   │       └── vision_ocr.py         # Google Cloud Vision client
│   ├── tests/                        # Self-test scripts (see Testing)
│   ├── .env.example                  # Environment variable template
│   └── requirements.txt              # Python dependencies
│
├── frontend/
│   ├── public/                       # Static assets, PWA icons
│   ├── src/
│   │   ├── components/               # AppShell, CameraCapture, CardRow, FieldFeedback, ui/ ...
│   │   ├── context/                  # AuthContext & providers
│   │   ├── hooks/                    # Custom hooks
│   │   ├── lib/                      # Shared utilities (cn, etc.)
│   │   ├── pages/
│   │   │   ├── Account.tsx           # Profile, settings, account deletion
│   │   │   ├── Capture.tsx           # Camera viewfinder & upload (/scan)
│   │   │   ├── Contacts.tsx          # Card list, search, starred
│   │   │   ├── Dashboard.tsx         # Stats, review queue, quick actions (/)
│   │   │   ├── Editor.tsx            # Review / edit a scanned card or contact
│   │   │   └── auth/                 # Login.tsx, Signup.tsx (WhatsApp OTP)
│   │   ├── services/
│   │   │   ├── offlineQueue.ts       # IndexedDB outbox queue
│   │   │   └── syncEngine.ts         # Auto-sync on reconnect
│   │   ├── utils/                    # vcard.ts, validators.ts, social.ts, ...
│   │   ├── api.ts                    # API client
│   │   └── main.tsx                  # Router & app mount
│   ├── package.json
│   └── vite.config.ts                # Vite & PWA config
│
├── deploy/
│   ├── deploy_frontend_prod.sh       # Build frontend, sync to S3, invalidate CloudFront
│   ├── bizscan.crontab               # Nightly MongoDB backup schedule
│   ├── podman/                       # Containerfiles, nginx config, Podman deployment guide
│   └── systemd/                      # vcard-backend.service unit
├── docs/                             # Cost estimates & offline-sync design (PDF)
├── scripts/                          # Ops scripts (e.g. Atlas migration)
└── README.md
```

---

## Prerequisites

- **Python**: `3.10` or higher (the Podman image uses `3.14-slim`)
- **Node.js**: `20.19+` or `22.12+` (required by Vite 8), with `npm`
- **MongoDB**: Atlas cluster or local MongoDB (v6.0+)
- **Google Cloud**: Service account with the **Cloud Vision API** enabled
- **AI Keys**: Gemini API key (logo detection / Gemini mode) and Groq API key (LLM extraction)
- **AWS** *(production)*: S3 bucket and CloudFront distribution
- **Inngest CLI**: For running the background pipeline locally

---

## Environment Configuration

```bash
cp backend/.env.example backend/.env
```

### Key Environment Variables

**Core**

| Variable | Description | Example / Default |
|---|---|---|
| `ENVIRONMENT` | `development`, `test`, or `production` | `development` |
| `MONGODB_URI` | MongoDB connection URI | `mongodb+srv://user:pass@cluster.mongodb.net/` |
| `MONGODB_DB_NAME` | Primary database | `bizscan_dev` |
| `MONGODB_DELETED_URI` | Optional separate cluster for archived accounts | *(defaults to `MONGODB_URI`)* |
| `MONGODB_DELETED_DB_NAME` | Archive database for deleted accounts | `bizscan_dev_deleted` |
| `SECRET_KEY` | JWT signing secret — **must be set in every shared environment** | `openssl rand -hex 32` |
| `CORS_ALLOWED_ORIGINS` | Comma-separated allowed frontend origins | `http://localhost:5173` |
| `ADMIN_PHONES` | Comma-separated phones allowed to view AI usage | `+919800000000` |

**Auth / OTP**

| Variable | Description | Example / Default |
|---|---|---|
| `MSG91_AUTHKEY` | MSG91 API key | — |
| `MSG91_INTEGRATED_NUMBER` | WhatsApp sender number | — |
| `MSG91_OTP_NAMESPACE` / `MSG91_TEMPLATE_NAME` | WhatsApp template settings | `otp` |
| `SKIP_WHATSAPP_OTP` | Skip live WhatsApp send (dev/test only) | `false` |
| `DEV_FIXED_OTP` | Fixed OTP when send is skipped (dev/test only) | `123456` |
| `DEV_AUTH_BYPASS` | Return a mock user without login (dev only) | `false` |

> All bypass flags above are ignored when `ENVIRONMENT=production`.

**AI**

| Variable | Description | Example / Default |
|---|---|---|
| `EXTRACTOR_MODE` | `groq` or `gemini` (see [Extractor Modes](#extractor-modes)) | `groq` |
| `GROQ_API_KEY` | Groq API key | `gsk_...` |
| `GROQ_MODEL_ID` | Groq text model | `openai/gpt-oss-120b` |
| `GROQ_VISION_MODEL` | Groq vision model | `qwen/qwen3.8-27b` |
| `GEMINI_API_KEY` | Gemini API key | `AIzaSy...` |
| `GEMINI_LOGO_MODEL` | Gemini model for logos | `gemini-3.5-flash-lite` |
| `GEMINI_EXTRACT_MODEL` | Gemini model for field extraction | *(empty = use `GEMINI_LOGO_MODEL`)* |
| `GOOGLE_APPLICATION_CREDENTIALS` | Path to GCP service-account JSON | `/path/to/gcp-vision.json` |
| `AI_USAGE_LOGGING_ENABLED` | Record AI calls to `ai_usage` | `true` |

**Storage & Inngest**

| Variable | Description | Example / Default |
|---|---|---|
| `AWS_REGION` | S3 region | `ap-south-1` |
| `LOGO_BUCKET_NAME` | S3 bucket for logos | `vcard-logos-dev` |
| `LOGO_CDN_DOMAIN` | CloudFront domain for logos | `https://logos.example.com` |
| `INNGEST_APP_ID` | Inngest app ID | `bizscan` |
| `INNGEST_EVENT_KEY` / `INNGEST_SIGNING_KEY` | Inngest Cloud keys (production) | — |
| `INNGEST_IS_PRODUCTION` | Use Inngest Cloud instead of the dev server | `false` |

See [backend/.env.example](backend/.env.example) and [backend/app/core/config.py](backend/app/core/config.py) for the full list (timeouts, AI usage buffering, community bridge, clock sync).

---

## Local Development Setup

### 1. Backend Setup

```bash
cd backend

# Windows (PowerShell)
python -m venv venv
.\venv\Scripts\Activate.ps1

# macOS / Linux
python3 -m venv venv
source venv/bin/activate

pip install -r requirements.txt
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

API: `http://localhost:8000` · Interactive docs: `http://localhost:8000/docs`

### 2. Frontend Setup

```bash
cd frontend
npm install
npm run dev -- --host
```

App: `http://localhost:5173`. Camera access needs HTTPS or `localhost`; to test on a phone over LAN, serve over HTTPS (`@vitejs/plugin-basic-ssl` is included).

### 3. Inngest Background Worker

Card processing will not run without this.

```bash
npx inngest-cli@latest dev -u http://127.0.0.1:8000/api/inngest
```

Dashboard: `http://localhost:8288` — inspect events, step executions, logs, and retries.

---

## Testing

Tests are standalone self-test scripts (pytest is intentionally kept out of production requirements). Run them from `backend/`:

```bash
cd backend
python tests/selftest_cors.py
python tests/selftest_gemini_extractor.py
python tests/selftest_field_judge.py
# ...and the other tests/selftest_*.py files
```

`tests/integration_repositories.py` and `tests/populate_dev_and_verify.py` need a reachable **dev** MongoDB — never point them at production.

---

## API Reference

Interactive OpenAPI docs are available at `/docs` when the backend is running.

**Auth** — `/api/auth`

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/send-otp` | Send WhatsApp OTP |
| `POST` | `/verify-otp` | Verify OTP, issue JWT cookie |
| `POST` | `/community/exchange` | Exchange a Community platform token for a session |
| `GET` | `/me` | Current user profile |
| `PATCH` | `/me` | Update profile |
| `POST` | `/logout` | Clear session cookie |
| `DELETE` | `/delete-account` | Archive user data to the deleted DB and remove active records |

**Card Jobs** — `/api/v1/card-jobs`

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `` | Upload 1–2 card photos and start processing |
| `POST` | `/batch` | Upload multiple cards at once |
| `POST` | `/validate` | Check 1–2 images before creating a job |
| `POST` | `/draft` | Create a draft job from 1–2 images |
| `POST` | `/snapshot` | Save a single captured photo |
| `POST` | `/{job_id}/scan` | Start processing for a draft job |
| `GET` | `` | List jobs |
| `GET` | `/queue/status` | Processing queue status |
| `GET` | `/{job_id}` | Job status, OCR text, extracted fields |
| `POST` | `/{job_id}/retry` | Re-run processing |
| `POST` | `/{job_id}/approve` | Approve fields and save as contact |
| `DELETE` | `/{job_id}` | Delete a job |

**Contacts** — `/api/v1/contacts` (also aliased at `/api/contacts`)

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `` | List / search contacts |
| `POST` | `` | Create a contact manually |
| `GET` | `/starred` | Starred contacts |
| `GET` | `/dashboard/stats` | Total, processed, pending, failed counts |
| `GET` | `/{id}` | Contact details & card image URLs |
| `PUT` | `/{id}` | Update a contact |
| `DELETE` | `/{id}` | Delete a contact |

**AI Usage (admin)** — `/api/v1/ai-usage`

`GET /summary`, `/providers`, `/recent`, `/overview`, `/timeseries`, `/users/{user_id}`, `/dashboard` · `POST /flush`

**System**

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/health` | System & database health |
| `GET` | `/api/health/gemini` | Gemini availability |
| `ALL` | `/api/inngest` | Inngest function endpoint |

---

## Offline-First & PWA Capabilities

1. **Offline Detection**: Shows a status banner when the network drops.
2. **Local Outbox Queue**: Photos taken offline are stored in **IndexedDB**.
3. **Background Sync**: On reconnect, `syncEngine.ts` uploads queued cards one at a time and starts their jobs.
4. **Service Worker Caching**: App shell and fonts are cached for fast/offline loads.

See [docs/PWA_OFFLINE_SYNC_README.pdf](docs/PWA_OFFLINE_SYNC_README.pdf) for the design.

---

## Observability & AI Spend Tracking

Every call to Google Cloud Vision, Groq, and Gemini is recorded by the buffered `ai_usage` logger:
- **Metrics**: user, endpoint, model, prompt/completion tokens, latency, status, estimated cost.
- **Pricing**: Per-model rates in `ai_pricing.py`, overridable with `AI_PRICING_JSON`.
- **Access**: Only phones listed in `ADMIN_PHONES` can call `/api/v1/ai-usage/*`.

Cost estimates: [docs/](docs/).

---

## Deployment

Two supported setups:

**A. AWS (primary)**
- **Frontend**: Built and synced to S3, served via CloudFront — run `deploy/deploy_frontend_prod.sh`.
- **Backend**: EC2 behind Nginx, run by systemd ([deploy/systemd/vcard-backend.service](deploy/systemd/vcard-backend.service), Uvicorn with 4 workers on `127.0.0.1:8000`).

**B. Podman (single host)**
- Self-contained pod with backend + Nginx/frontend containers, IP-based TLS, and safety rules for shared hosts. See [deploy/podman/README.md](deploy/podman/README.md).

**Shared services**
- **Database**: MongoDB Atlas (allowlist the server's outbound IP). A nightly backup runs from [deploy/bizscan.crontab](deploy/bizscan.crontab).
- **Background jobs**: Inngest Cloud (`INNGEST_IS_PRODUCTION=true` plus event/signing keys).

---

## Security Notes

- **Never commit** `backend/.env` or GCP service-account JSON files — both are git-ignored; keep it that way.
- **`SECRET_KEY`**: `config.py` currently has a hard-coded fallback value. Always set a unique secret per environment; otherwise anyone who can read the repo can forge session tokens.
- **CORS**: Origins come only from `CORS_ALLOWED_ORIGINS` and cookies are sent cross-site, so list only trusted frontends (see `tests/selftest_cors.py`).

---

## License

Proprietary — Developed for **LMIA / TekGeminus Solutions Pvt. Ltd.** All rights reserved.
