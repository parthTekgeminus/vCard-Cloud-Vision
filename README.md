# vCard — Visiting Card Extractor

vCard is a full-stack application for digitizing professional networks. It uses a hybrid Computer Vision + LLM pipeline to extract structured contact data — name, company, job title, emails, phones, websites, and addresses — from single- and double-sided business cards, without hallucinating or inferring information that isn't present on the card.

---

## Features

- **Automated card digitization** — extracts Name, Company, Job Title, Emails, Phones, Websites, and Addresses.
- **Hybrid deterministic + AI pipeline** — deterministic parsers handle high-confidence fields (phones, emails); OCR + LLM handles layout disambiguation and unstructured text.
- **Cloud Vision OCR** — uses Google Cloud Vision API for robust text extraction and orientation correction, improving accuracy on low-confidence fields before passing it to the LLM.
- **Secure authentication** — JWT-based auth with bcrypt password hashing and email verification.
- **MongoDB persistence** — async storage and retrieval via Motor.
- **Responsive UI** — React + TypeScript frontend with a glassmorphic design system.

---

## Tech Stack

### Frontend
- React 18, Vite, TypeScript
- React Router, Context API for state
- Vanilla CSS

### Backend
- FastAPI (Python 3.9+)
- MongoDB (Motor async driver)
- Google Cloud Vision API (OCR), OpenCV (image quality checks)
- LLM extraction via Groq (OpenAI-compatible API)
- PyJWT, Passlib (bcrypt)

---

## Architecture

```
📦 visiting-card-extractor
 ┣ 📂 backend
 ┃ ┣ 📂 app
 ┃ ┃ ┣ 📂 api          # Routers and dependencies (auth, contacts, jobs)
 ┃ ┃ ┣ 📂 core         # Config, security/JWT logic
 ┃ ┃ ┣ 📂 db           # MongoDB initializers
 ┃ ┃ ┣ 📂 repositories  # Data access layer (users, contacts, jobs)
 ┃ ┃ ┣ 📂 schemas       # Pydantic validation schemas
 ┃ ┃ ┗ 📂 services      # Business logic (auth, email, OCR, parsing, LLM extraction)
 ┃ ┗ 📜 requirements.txt
 ┣ 📂 frontend
 ┃ ┣ 📂 src
 ┃ ┃ ┣ 📂 context      # AuthContext state management
 ┃ ┃ ┣ 📂 pages        # UI pages (auth, dashboard, contacts, scan)
 ┃ ┃ ┗ 📜 api.ts        # Global fetch handlers
 ┗ 📜 README.md
```
---

## Local Development

### Prerequisites
- Node.js v18+ (managed via `nvm` recommended)
- Python 3.9+
- MongoDB (local instance or Atlas URI)

### Backend

```bash
cd backend
python3 -m venv venv
source venv/bin/activate        # Windows: .\venv\Scripts\activate
pip install -r requirements.txt
```

Create `backend/.env`:

```env
MONGODB_URI=mongodb://localhost:27017
MONGODB_DB_NAME=visiting_card_extractor
SECRET_KEY=your_jwt_secret_here
GROQ_API_KEY=your_groq_api_key_here
GOOGLE_APPLICATION_CREDENTIALS=../your_gcp_service_account_key.json
```

Run the dev server:

```bash
uvicorn app.main:app --reload --port 8000
```

### Frontend

```bash
cd frontend
npm install
npm run dev
```

Runs at `http://localhost:5173` by default.

---

## Production Deployment

The production stack is deployed entirely on AWS, split across a static frontend and a server-rendered API — there is no CI/CD pipeline; builds are run and synced manually.

| Layer | Where it lives |
|---|---|
| Frontend | Static Vite build in S3, served via CloudFront |
| Backend | FastAPI app on an EC2 instance, reverse-proxied by nginx |
| Database | MongoDB (confirm local vs. Atlas for this environment) |
| DNS | Route53 (registrar is GoDaddy; DNS is delegated to Route53) |
| TLS | Let's Encrypt via Certbot, terminated on the EC2 box |

### Frontend deploy

```bash
cd frontend
npm install
npm run build            # or: npm run build:test
aws s3 sync dist/ s3://<production-bucket>/ --exclude "business-logos/*" --delete
aws cloudfront create-invalidation --distribution-id <DISTRIBUTION_ID> --paths "/*"
```

> `--exclude "business-logos/*"` preserves uploaded assets in the bucket that aren't part of the build output. Confirm your IAM user has `s3:PutObject`/`s3:DeleteObject` and `cloudfront:CreateInvalidation` permissions before running this against production.

### Backend deploy

On the EC2 instance:

```bash
cd /home/ubuntu/apps/visiting-card-extractor/backend
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
```

Run as a systemd service (recommended over a manual/background process) so it restarts on crash or reboot. Example unit file:

```ini
[Unit]
Description=vCard Visiting Card Extractor API
After=network.target

[Service]
User=ubuntu
WorkingDirectory=/home/ubuntu/apps/visiting-card-extractor/backend
Environment="PATH=/home/ubuntu/apps/visiting-card-extractor/backend/venv/bin"
ExecStart=/home/ubuntu/apps/visiting-card-extractor/backend/venv/bin/uvicorn app.main:app --host 0.0.0.0 --port <PORT>
Restart=always

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now vcard-api
```

nginx then reverse-proxies the public API domain to `localhost:<PORT>`, with TLS managed by Certbot.

### Environment variables (production)

```env
MONGODB_URI=<production_or_atlas_uri>
MONGODB_DB_NAME=visiting_card_extractor
SECRET_KEY=<strong_random_secret>
GROQ_API_KEY=<production_groq_key>
GOOGLE_APPLICATION_CREDENTIALS=/path/to/your/gcp_key.json
```

Never commit `.env` files. Store production secrets in a secrets manager or restrict `.env` file permissions on the server (`chmod 600`).

---

## Ethics & Data Privacy

This project processes personally identifiable information (PII) — names, phone numbers, email addresses — and follows these principles in production:

1. **Strict data minimization** — the extraction pipeline only surfaces requested fields; LLM prompts are constrained to prevent fabrication of data not present on the card.
2. **Encryption** — passwords are hashed with bcrypt; production MongoDB should be encrypted at rest, and all traffic must run over TLS (HTTPS/WSS).
3. **User consent & right to be forgotten** — users can permanently delete their account and all associated data on demand.
4. **Bias & fairness** — the OCR/LLM pipeline is evaluated across diverse card formats and languages; failed jobs should be monitored to catch systematic bias against non-standard layouts.

---

## License

Licensed under the MIT License — see `LICENSE` for details.
