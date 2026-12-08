In your local Podman deployment, cards and logos use a **local-disk + S3 dual-write** design ([storage_service.py](file:///d:/vCard-Cloud-Vision/backend/app/services/storage_service.py#L14-L176)):

### 1. Local Disk Storage on `c2m2900` (`/opt/bizscan/data/uploads`)
Every card image and logo is **always written to local disk first** inside the container at `/app/uploads/...`, which your Podman mount persists on the host at `/opt/bizscan/data/uploads`:
- **Card front/back images (`upload_card_image`):**
  `/opt/bizscan/data/uploads/cards/<job_id>/<side>_<hex>.jpg` (or `.png`; includes snapshots and upright re-uploads if orientation correction rotated the image).
- **Extracted / rotated logos (`upload_logo` via [logo_extractor.py](file:///d:/vCard-Cloud-Vision/backend/app/services/logo_extractor.py#L199-L214) & [jobs.py](file:///d:/vCard-Cloud-Vision/backend/app/api/routes/jobs.py#L935-L945)):**
  `/opt/bizscan/data/uploads/logos/<job_or_contact_id>/logo_<hex>.png`
- **Serving local fallback URLs:** [main.py](file:///d:/vCard-Cloud-Vision/backend/app/main.py#L92-L95) mounts `/app/uploads` at `/uploads`, and [nginx.ip.conf](file:///d:/vCard-Cloud-Vision/deploy/podman/nginx.ip.conf#L34-L41) proxies `/uploads/` to `127.0.0.1:8000`.
- **Reading during OCR:** `get_card_image_bytes` checks `/app/uploads/` **first**, then falls back to S3 (`get_object`) or HTTP `GET`.

### 2. AWS S3 + CDN (`backend.env`)
Because your `backend.env` sets:
- `LOGO_BUCKET_NAME=vcard-jsgbiznetwork-logos`
- `LOGO_CDN_DOMAIN=logos.jsgbiznetwork.com`
- `AWS_REGION=ap-south-1` (with `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`)

both `upload_card_image` and `upload_logo` also upload (`put_object`) to S3 under those exact same `cards/...` and `logos/...` keys:
- **When S3 succeeds** (now that clock-skew compensation is active): MongoDB stores the CDN URL (`https://logos.jsgbiznetwork.com/cards/...` and `.../logos/...`) plus the storage key (`front_image_storage_key`, `back_image_storage_key`, `logo_storage_key`).
- **When S3 fails or `LOGO_BUCKET_NAME` is blank:** MongoDB automatically stores the local relative URL (`/uploads/cards/...` or `/uploads/logos/...`) served directly from `/opt/bizscan/data/uploads`.

### 3. MongoDB Records
MongoDB (`card_jobs` and contacts) stores **metadata, storage keys, and URLs** — not raw image binaries. *(Note: `delete_card_job` in [jobs.py](file:///d:/vCard-Cloud-Vision/backend/app/api/routes/jobs.py#L955-L963) only removes the MongoDB job document; files cached under `/opt/bizscan/data/uploads` stay on disk until pruned.)*

> [!TIP]
> Since your current `backend.env` points to `vcard-jsgbiznetwork-logos` / `logos.jsgbiznetwork.com`, test scans from `c2m2900` will upload into that shared S3 bucket. If you want local test scans kept **strictly on `c2m2900`** without writing to the shared S3 bucket, clear `LOGO_BUCKET_NAME=` in `backend.env` and restart `bizscan-backend` — all cards and logos will then be saved and served purely from `/opt/bizscan/data/uploads` via `/uploads/...`.