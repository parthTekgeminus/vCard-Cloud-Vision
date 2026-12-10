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

**BizScan** is an enterprise-ready, AI-driven business card scanning, text extraction, contact management, and digital networking platform. It transforms physical business cards into clean, validated, searchable digital contacts using a hybrid extraction pipeline combining **Google Cloud Vision OCR**, **Groq / LLM entity parsing**, **Google Gemini multimodal vision**, and **OpenCV** image processing.

---

## Table of Contents

- [Key Features](#key-features)
- [System Architecture & Processing Pipeline](#system-architecture--processing-pipeline)
- [Technology Stack](#technology-stack)
- [Project Directory Structure](#project-directory-structure)
- [Prerequisites](#prerequisites)
- [Environment Configuration](#environment-configuration)
- [Local Development Setup](#local-development-setup)
  - [1. Backend Setup](#1-backend-setup)
  - [2. Frontend Setup](#2-frontend-setup)
  - [3. Inngest Background Worker](#3-inngest-background-worker)
- [API Reference](#api-reference)
- [Offline-First & PWA Capabilities](#offline-first--pwa-capabilities)
- [Observability & AI Spend Tracking](#observability--ai-spend-tracking)
- [Deployment Architecture](#deployment-architecture)

---

## Key Features

### 📷 CamScanner-Grade Capture
- **In-App Camera Viewfinder**: High-definition video stream capture with real-time card framing, laser sweep animations, audio shutter feedback, and flash simulation.
- **Single & Double-Sided Scanning**: Seamlessly snaps front and back sides or ingests batch image uploads (`JPEG`, `PNG`, `HEIC`, `HEIF`).
- **EXIF & Deskew Preprocessing**: Automatically detects EXIF orientation metadata, deskews tilted cards, and runs blur/contrast quality checks before OCR.

### 🧠 Hybrid OCR & Intelligent Extraction
- **Google Cloud Vision OCR**: Extracts dense text and geometric bounding box coordinates for exact visual spatial mapping.
- **Hybrid Parsing Engine**:
  - **Deterministic Fast-Path**: High-precision regex engines for E.164 phone normalization, RFC-compliant emails, and URL sanitization.
  - **LLM Entity Extractor (Groq / GPT-OSS)**: Disambiguates complex business card layouts to extract names, job titles, companies, departments, physical addresses, tax IDs (GST/PAN), service offerings, and social profiles (LinkedIn, Twitter/X, Instagram, Facebook, WhatsApp).
- **Per-Field Confidence Scoring**: Evaluates extraction reliability (`high`, `medium`, `low`) with evidence attribution.
- **Deduplication Engine**: Flags existing duplicate contacts across phone numbers and email addresses with merge/replace options.

### 🎨 Multimodal Logo Detection & Isolation
- **Gemini Multimodal Detection**: Uses `gemini-3.5-flash-lite` to identify and isolate the exact visual bounding box of the company logo on the card.
- **OpenCV Crop & Alpha Transparency**: Automatically crops, pads, and optimizes logos with transparent alpha channels.
- **Cloud Storage & CDN**: Logos and card crops are stored in private AWS S3 buckets and distributed via CloudFront CDN.

### 🔐 Passwordless WhatsApp OTP Authentication
- **Secure MSG91 Integration**: Instant WhatsApp OTP delivery with phone identity verification.
- **Persistent Sessions**: 365-day persistent login with secure, HTTP-only cookies and signed JWT access tokens.
- **Developer Bypass Modes**: Configurable `DEV_FIXED_OTP` and bypass flags for offline or automated testing environments without consuming SMS/WhatsApp credits.

### ⚡ Event-Driven Asynchronous Pipeline
- **Inngest Workflow Engine**: Offloads image processing, OCR, LLM extraction, and S3 uploads to asynchronous background workers with step-level retries and idempotency.
- **Real-Time Job Polling**: Visual feedback loop transitioning from image upload → processing → review required / auto-approved.

### 📇 Comprehensive Contact Management
- **Interactive Review & Editing**: Card visualizer with side-by-side photo inspection, bounding box highlight overlays, custom field additions, and live validation.
- **Export Formats**: One-click vCard (`.vcf`) download for direct import into iOS Contacts, Google Contacts, Outlook, or CRM tools.
- **Search & Filter**: Search contacts by name, company, email, phone, or tags.

---

## System Architecture & Processing Pipeline

```
  ┌────────────────────────────────────────────────────────────────────────┐
  │                           Frontend (PWA)                               │
  │   React 19 + Vite + TailwindCSS + Workbox Offline Outbox Queue         │
  └───────────────┬────────────────────────────────────────┬───────────────┘
                  │ 1. Capture / Upload Photo(s)           │ Real-time Polling
                  ▼                                        ▼
  ┌────────────────────────────────────────┐     ┌─────────────────────────┐
  │       FastAPI Backend (/api/v1)        │     │ /api/v1/card-jobs/{id}  │
  │  - Auth & Cookie Validation            │     └─────────────────────────┘
  │  - Multipart Upload Ingestion          │
  │  - Enqueue Inngest Background Job      │
  └───────────────┬────────────────────────┘
                  │ 2. Trigger Event: "card/process.requested"
                  ▼
  ┌────────────────────────────────────────────────────────────────────────┐
  │                 Inngest Asynchronous Pipeline Steps                    │
  │                                                                        │
  │  [Step 1: Preprocess] -> EXIF Orientation, Blur & Contrast Check       │
  │  [Step 2: Storage]    -> Save card images to AWS S3                    │
  │  [Step 3: OCR]        -> Google Cloud Vision Text & Bounding Boxes     │
  │  [Step 4: Logo Crop]  -> Gemini Visual Logo Detection + OpenCV Crop    │
  │  [Step 5: Extract]    -> Deterministic Regex + Groq LLM Parsing        │
  │  [Step 6: Deduplicate]-> Phone & Email Conflict Check                  │
  │  [Step 7: Persist]    -> Save Card Job & Auto-create Draft Contact     │
  └───────────────┬────────────────────────────────────────────────────────┘
                  │ 3. Read/Write Data & Audit Logs
                  ▼
  ┌────────────────────────────────────────────────────────────────────────┐
  │                   MongoDB Atlas Database Cluster                       │
  │   - users          (Accounts & profiles)                               │
  │   - contacts       (Extracted and verified business contacts)          │
  │   - card_jobs      (Job statuses, OCR bounding boxes, extraction JSON) │
  │   - ai_usage       (Token usage, latencies, model costs per request)   │
  │   - otp_challenges (Active & expired verification challenges)          │
  └────────────────────────────────────────────────────────────────────────┘
```

---

## Technology Stack

### Frontend
- **Framework**: [React 19](https://react.dev/) with [Vite 8](https://vitejs.dev/) & [TypeScript](https://www.typescriptlang.org/)
- **Routing**: [React Router v7](https://reactrouter.com/)
- **Styling**: [Tailwind CSS v4](https://tailwindcss.com/) & Vanilla CSS custom design tokens
- **Animations**: [Framer Motion](https://www.framer.com/motion/)
- **PWA & Offline**: `vite-plugin-pwa`, Workbox, and IndexedDB local outbox queue
- **Icons**: FontAwesome 7 & Lucide Icons

### Backend
- **Framework**: [FastAPI](https://fastapi.tiangolo.com/) (Python 3.10+) with [Uvicorn](https://www.uvicorn.org/)
- **Validation**: [Pydantic v2](https://docs.pydantic.dev/latest/)
- **Database Driver**: [Motor](https://motor.readthedocs.io/) (Async MongoDB driver)
- **Background Jobs**: [Inngest Python SDK](https://www.inngest.com/docs/sdk/python)
- **Computer Vision**: [OpenCV](https://opencv.org/) (`opencv-python-headless`), [Pillow](https://python-pillow.org/)
- **Phone Validation**: Google's `phonenumbers` library
- **Security & Tokens**: `PyJWT`, `passlib[bcrypt]`, HTTP-only SameSite cookies

### AI & Cloud Services
- **OCR**: [Google Cloud Vision API](https://cloud.google.com/vision)
- **Logo Detection**: [Google Gemini 3.5 Flash Lite](https://ai.google.dev/) (`google-genai` SDK)
- **LLM Extraction**: [Groq](https://groq.com/) (`openai/gpt-oss-120b` or custom models)
- **Storage & CDN**: AWS S3 & CloudFront
- **Messaging / OTP**: [MSG91 WhatsApp API](https://msg91.com/)

---

## Project Directory Structure

```text
vCard-Cloud-Vision/
├── backend/
│   ├── app/
│   │   ├── api/
│   │   │   ├── dependencies.py      # Auth dependency, JWT extraction, dev bypass
│   │   │   └── routes/
│   │   │       ├── ai_usage.py      # AI token & cost analytics endpoints
│   │   │       ├── auth.py          # WhatsApp OTP request, verify, profile endpoints
│   │   │       ├── contacts.py      # Contact CRUD, vCard export, search, stats
│   │   │       └── jobs.py          # Card upload, status polling, rerun endpoints
│   │   ├── core/
│   │   │   ├── config.py            # Pydantic Settings & environment validation
│   │   │   └── security.py          # JWT signing, verification, and cookie helpers
│   │   ├── db/
│   │   │   ├── database.py          # Motor MongoDB connection lifecycle
│   │   │   └── identity.py          # Mongo _id <-> API ID mapping layer
│   │   ├── inngest_client.py        # Inngest client initialization
│   │   ├── inngest_functions.py     # Background card processing orchestration
│   │   ├── main.py                  # FastAPI application entrypoint & middleware
│   │   ├── repositories/            # Database query layers (user, contact, job, otp)
│   │   ├── schemas/                 # Pydantic request/response schemas
│   │   └── services/
│   │       ├── ai_pricing.py        # Cost estimation per model
│   │       ├── ai_usage.py          # Async buffered AI usage flusher
│   │       ├── extraction.py        # Groq LLM parsing & JSON extraction
│   │       ├── gemini_status.py     # Gemini health monitoring
│   │       ├── logo_extractor.py    # Gemini logo bounding box + OpenCV crop
│   │       ├── msg91.py             # MSG91 WhatsApp OTP client
│   │       ├── normalization.py     # Phone, email, address sanitizers
│   │       ├── orientation.py       # EXIF orientation and deskewing
│   │       ├── otp_service.py       # OTP generation and challenge verification
│   │       ├── quality.py           # Image blur & contrast assessment
│   │       ├── storage_service.py   # S3 & local filesystem storage service
│   │       ├── validation.py        # Extracted entity validation
│   │       └── vision_ocr.py        # Google Cloud Vision client
│   ├── .env.example                 # Comprehensive environment variable template
│   ├── requirements.txt             # Python backend dependencies
│   └── tests/                       # Unit and integration test suite
│
├── frontend/
│   ├── public/                      # Static assets, sound effects, PWA icons
│   ├── src/
│   │   ├── components/              # UI components (Scanner, Modals, Cards, etc.)
│   │   ├── context/                 # AuthContext & global providers
│   │   ├── hooks/                   # Custom React hooks
│   │   ├── pages/
│   │   │   ├── Account.tsx          # User profile and account deletion
│   │   │   ├── Capture.tsx          # Live camera viewfinder & file upload
│   │   │   ├── ContactEdit.tsx      # View / Edit contact fields & photo inspection
│   │   │   ├── Contacts.tsx         # My Cards list, search, filter, vCard export
│   │   │   ├── Dashboard.tsx        # Card statistics, review queue, quick actions
│   │   │   ├── ProcessingView.tsx   # Real-time scan animation & status polling
│   │   │   ├── Review.tsx           # Full card review and field confirmation
│   │   │   └── auth/Login.tsx       # WhatsApp phone + OTP login flow
│   │   ├── services/
│   │   │   ├── offlineQueue.ts      # IndexedDB offline outbox queue
│   │   │   └── syncEngine.ts        # Auto-sync worker on network reconnect
│   │   ├── App.tsx                  # App layout, bottom navigation, scan FAB
│   │   ├── api.ts                   # Axios / fetch client with error handling
│   │   └── main.tsx                 # React DOM mount point
│   ├── package.json                 # Node dependencies and build scripts
│   └── vite.config.ts               # Vite & PWA build configuration
│
├── deploy/                          # Production & Staging deployment configs
│   ├── ENVIRONMENTS.md              # Infrastructure specification & environment matrix
│   ├── nginx/                       # Nginx site configurations
│   └── systemd/                     # Systemd service unit files
└── README.md
```

---

## Prerequisites

- **Python**: `3.10` or higher
- **Node.js**: `18.x` or `20.x` LTS (with `npm`)
- **MongoDB**: MongoDB Atlas cluster or local MongoDB instance (v6.0+)
- **Google Cloud Platform**: Service account with **Cloud Vision API** enabled
- **AI Keys**:
  - Google Gemini API Key (for logo detection)
  - Groq API Key (for LLM field extraction)
- **AWS**: S3 Bucket and CloudFront CDN (for production logo/card storage; local filesystem used in dev)
- **Inngest CLI**: For running local background event handlers

---

## Environment Configuration

Create a `.env` file in the `backend/` directory:

```bash
cp backend/.env.example backend/.env
```

### Key Environment Variables

| Variable | Description | Example / Default |
|---|---|---|
| `ENVIRONMENT` | Target environment (`development`, `test`, `production`) | `development` |
| `MONGODB_URI` | MongoDB connection URI | `mongodb+srv://user:pass@cluster.mongodb.net/?retryWrites=true` |
| `MONGODB_DB_NAME` | Primary database name | `bizscan_dev` |
| `MONGODB_DELETED_DB_NAME` | Secondary archive database for deleted accounts | `bizscan_dev_deleted` |
| `SECRET_KEY` | Secret key for signing JWT tokens | `generate-a-strong-random-secret` |
| `DEV_AUTH_BYPASS` | Bypasses auth in local dev (returns mock user) | `false` |
| `SKIP_WHATSAPP_OTP` | Skips live MSG91 WhatsApp send (use `DEV_FIXED_OTP`) | `true` (in dev/test) |
| `DEV_FIXED_OTP` | Fixed OTP for testing when MSG91 send is bypassed | `123456` |
| `GROQ_API_KEY` | Groq API Key for LLM extraction | `gsk_...` |
| `GROQ_MODEL_ID` | Model used for card extraction | `openai/gpt-oss-120b` |
| `GEMINI_API_KEY` | Google Gemini API Key for logo detection | `AIzaSy...` |
| `GEMINI_LOGO_MODEL` | Gemini vision model for logos | `gemini-3.5-flash-lite` |
| `GOOGLE_APPLICATION_CREDENTIALS` | Path to GCP Service Account JSON | `/path/to/gcp-vision.json` |
| `AWS_REGION` | AWS Region for S3 storage | `ap-south-1` |
| `LOGO_BUCKET_NAME` | S3 bucket for cropped logos | `vcard-logos-dev` |
| `LOGO_CDN_DOMAIN` | CloudFront domain for logos | `https://logos.domain.com` |
| `INNGEST_APP_ID` | Unique Inngest app identifier | `bizscan-dev` |
| `INNGEST_IS_PRODUCTION` | Inngest production flag | `false` |

---

## Local Development Setup

### 1. Backend Setup

1. Open a terminal and navigate to `backend/`:
   ```bash
   cd backend
   ```

2. Create and activate a Python virtual environment:
   ```bash
   # Windows (PowerShell)
   python -m venv venv
   .\venv\Scripts\Activate.ps1

   # macOS / Linux
   python3 -m venv venv
   source venv/bin/activate
   ```

3. Install backend dependencies:
   ```bash
   pip install -r requirements.txt
   ```

4. Ensure your `backend/.env` is populated with your MongoDB URI and API keys.

5. Start the FastAPI development server:
   ```bash
   uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
   ```
   The backend API will be live at `http://localhost:8000`.

---

### 2. Frontend Setup

1. Open a new terminal and navigate to `frontend/`:
   ```bash
   cd frontend
   ```

2. Install Node dependencies:
   ```bash
   npm install
   ```

3. Start the Vite development server:
   ```bash
   npm run dev -- --host
   ```
   The frontend application will be live at `http://localhost:5173`.

---

### 3. Inngest Background Worker

BizScan uses Inngest to process business cards asynchronously. In development, run the Inngest Dev Server:

```bash
# In project root or backend directory:
npx inngest-cli@latest dev -u http://127.0.0.1:8000/api/inngest
```

This launches the Inngest local dashboard at `http://localhost:8288`, where you can inspect triggered card processing events, step executions, logs, and retries.

---

## API Reference

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/api/auth/send-otp` | Generate and dispatch WhatsApp OTP to phone number |
| `POST` | `/api/auth/verify-otp` | Validate OTP challenge, issue JWT, and set cookies |
| `GET` | `/api/auth/me` | Fetch authenticated user profile |
| `PATCH` | `/api/auth/me` | Update full name or profile fields |
| `DELETE` | `/api/auth/me` | Archive user data to deleted DB and wipe active records |
| `POST` | `/api/v1/card-jobs` | Upload 1 or 2 card photos to trigger background OCR & extraction |
| `GET` | `/api/v1/card-jobs/{job_id}` | Poll processing state, OCR text, and extracted fields |
| `GET` | `/api/v1/contacts` | List contacts with pagination, text search, and filters |
| `GET` | `/api/v1/contacts/{id}` | Get single contact details and card image URLs |
| `PUT` | `/api/v1/contacts/{id}` | Update contact details |
| `DELETE` | `/api/v1/contacts/{id}` | Delete a contact |
| `GET` | `/api/v1/contacts/{id}/vcard` | Export contact as standard RFC vCard (`.vcf`) |
| `GET` | `/api/v1/contacts/dashboard/stats` | Retrieve total, processed, pending, and failed card metrics |
| `GET` | `/api/v1/ai-usage/summary` | Admin metrics: token counts, latencies, and spend by model |
| `GET` | `/api/health` | Comprehensive system & database health check |
| `ALL` | `/api/inngest` | Inngest event router and function execution endpoint |

---

## Offline-First & PWA Capabilities

BizScan includes a built-in offline synchronization engine:
1. **Offline Detection**: Automatically detects network loss and displays a non-intrusive status banner.
2. **Local Outbox Queue**: When photos are taken while offline, image blobs are persisted in **IndexedDB** with queued timestamps.
3. **Background Synchronization**: Once network connectivity is restored, `syncEngine.ts` automatically uploads queued cards sequentially, triggers backend processing jobs, and updates the local state.
4. **Service Worker Caching**: Core application shells and font assets are cached for near-instant offline load times.

---

## Observability & AI Spend Tracking

Every call to external AI services (Google Cloud Vision, Groq, and Gemini) is captured by the asynchronous `ai_usage` flusher:
- **Metrics Collected**: User ID, endpoint, model identifier, prompt/completion token count, execution latency, HTTP status, and estimated financial cost.
- **Cost Calculation**: Dynamic rate matrix mapping pricing per million tokens for exact usage accounting.
- **Admin Dashboard**: Accessible by authorized administrator phone numbers via `/api/v1/ai-usage`.

---

## Deployment Architecture

The application is deployed across high-availability cloud infrastructure:
- **Frontend**: Distributed globally via **AWS CloudFront** and private **AWS S3** buckets with SPA origin routing.
- **Backend**: Hosted on **AWS EC2** behind an **Nginx** reverse proxy managed by **systemd** unit services (`vcard-backend.service`).
- **Database**: **MongoDB Atlas** with automated backups and network isolation.
- **Background Orchestration**: **Inngest Cloud** manages event dispatching, execution concurrency, and automated retries.

---

## License

Proprietary — Developed for **LMIA / TekGeminus Solutions Pvt. Ltd.** All rights reserved.
