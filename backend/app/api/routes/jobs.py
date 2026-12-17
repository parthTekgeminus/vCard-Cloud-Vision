from app.db.database import _get_db
from app.inngest_client import inngest_client
import inngest
import httpx
import time
import uuid
import logging
import os
import re
import asyncio

from fastapi import APIRouter, UploadFile, File, HTTPException, Header, Depends, BackgroundTasks, Query
from app.schemas.contact import CardJob, DraftContact, ProcessingMeta, ApproveRequest, confidence_level
from app.services.quality import assess_image_quality
from app.services.parsers import run_deterministic_parsers
from app.services.contact_dedup import merge_and_deduplicate_contact_fields
from app.services.field_judge import judge_contact_fields
from app.services.inngest_reconciler import IN_FLIGHT_STATUSES, reconcile_user_in_flight_jobs
from app.core.context import set_usage_context
from app.services.extraction import extract_ambiguous_fields
from app.services.validation import (
    validate_is_card, 
    validate_card_image, 
    validate_card_image_async,
    validate_card_text_with_groq,
)
from app.repositories import job_repo, contact_repo
from app.services.vision_ocr import extract_text_from_image
from app.services.logo_extractor import extract_logo_base64
from app.services.storage_service import get_card_image_bytes, upload_card_image
from app.api.dependencies import get_current_active_user
import base64
import io
import PIL.Image
import PIL.ImageOps

try:
    from app.services import vision
    VISION_AVAILABLE = True
except ImportError:
    vision = None
    VISION_AVAILABLE = False

logger = logging.getLogger(__name__)

router = APIRouter()

QUALITY_ISSUE_MESSAGES = {
    "unreadable_image": "We couldn't read that image. Try a different file.",
    "resolution_too_low": "Image resolution is too low. Move closer or use a higher-res photo.",
    "image_too_blurry": "The image looks blurry. Hold the camera steady and retake the photo.",
    "image_too_dark": "The image is too dark. Retake it in better lighting.",
    "image_too_bright_or_glare": "There's glare or overexposure. Reduce direct light and retake.",
}

_idempotency_cache: dict[str, str] = {}
USE_VISION_EXTRACTION = os.environ.get(
    "USE_VISION_EXTRACTION", "true").lower() != "false"
ALLOWED_TYPES = ("image/jpeg", "image/png", "image/webp")


def _normalize_exif_sync(data: bytes, filename: str = "") -> bytes:
    """Synchronous EXIF orientation normalizer to be run in a worker thread."""
    try:
        with PIL.Image.open(io.BytesIO(data)) as img:
            # Canvas captures/optimized uploads carry no EXIF. Preserve their
            # bytes instead of re-encoding every already-upright JPEG at the
            # encoder's default quality.
            if not img.getexif():
                return data
            img_exif = PIL.ImageOps.exif_transpose(img)
            if img_exif is not img:
                out = io.BytesIO()
                img_exif.save(out, format=img.format or "JPEG")
                return out.getvalue()
    except Exception as e:
        logger.warning("Failed EXIF normalization for %s: %s", filename, e)
    return data


class PipelineTimer:
    """Helper that logs start / end / duration for each pipeline step."""

    def __init__(self, job_id: str):
        self.job_id = job_id
        self.pipeline_start = time.time()
        self._step_start: float | None = None
        self._step_name: str = ""
        logger.info(
            "═══════════════════════════════════════════════════════════")
        logger.info("  PIPELINE START  │  job=%s  │  %s", job_id, self._ts())
        logger.info(
            "═══════════════════════════════════════════════════════════")

    # ── helpers ──
    @staticmethod
    def _ts() -> str:
        from datetime import datetime, timezone
        return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")

    def step_start(self, name: str) -> None:
        self._step_name = name
        self._step_start = time.time()
        logger.info("  ▶  [%s]  STARTED  │  job=%s  │  %s",
                    name, self.job_id, self._ts())

    def step_end(self, extra: str = "") -> None:
        elapsed = time.time() - (self._step_start or self.pipeline_start)
        msg = f"  ✓  [{self._step_name}]  DONE  │  job={self.job_id}  │  {self._ts()}  │  {elapsed:.3f}s"
        if extra:
            msg += f"  │  {extra}"
        logger.info(msg)

    def step_skip(self, reason: str = "") -> None:
        elapsed = time.time() - (self._step_start or self.pipeline_start)
        logger.info("  ⊘  [%s]  SKIPPED  │  job=%s  │  %s  │  %s",
                    self._step_name, self.job_id, self._ts(), reason)

    def step_fail(self, reason: str = "") -> None:
        elapsed = time.time() - (self._step_start or self.pipeline_start)
        logger.error("  ✗  [%s]  FAILED  │  job=%s  │  %s  │  %.3fs  │  %s",
                     self._step_name, self.job_id, self._ts(), elapsed, reason)

    def pipeline_end(self, final_status: str) -> None:
        total = time.time() - self.pipeline_start
        logger.info(
            "───────────────────────────────────────────────────────────")
        logger.info("  PIPELINE END  │  job=%s  │  status=%s  │  %s  │  total=%.3fs",
                    self.job_id, final_status, self._ts(), total)
        logger.info(
            "═══════════════════════════════════════════════════════════")


async def process_job(user_id: str, job_dict: dict, images: list[bytes], deterministic_parser, extract_ambiguous, validate_card):
    job_id = job_dict.get("job_id", "unknown")
    # Same stamp as the Inngest path — this in-process fallback runs the identical
    # AI calls and would otherwise record them against no user at all.
    set_usage_context(user_id=user_id, job_id=job_id, source="background_task")
    timer = PipelineTimer(job_id)
    if "intermediate_data" not in job_dict:
        job_dict["intermediate_data"] = {}

    try:
        # ── Step 1: Visual & Quality Card Validation (Concurrent, Non-Blocking Async) ──
        timer.step_start("Card & Quality Validation")
        side_labels = ["front", "back"]
        val_results = await asyncio.gather(*[
            validate_card_image_async(img_bytes)
            for img_bytes in images
        ])
        for idx, val_res in enumerate(val_results):
            side = side_labels[idx] if idx < len(
                side_labels) else f"image {idx+1}"
            if not val_res["valid"]:
                timer.step_fail(
                    f"validation failed on {side} side: {val_res['validation_status']} ({val_res['error_code']})")
                await job_repo.update_job_status(
                    user_id,
                    job_dict.get("job_id"),
                    "failed",
                    {
                        "error": val_res["validation_status"],
                        "warnings": [{
                            "code": val_res["error_code"] or "VALIDATION_FAILED",
                            "field": f"image ({side} side)",
                            "message": val_res["message"]
                        }]
                    }
                )
                timer.pipeline_end("failed")
                return
        timer.step_end(f"images={len(images)}, all passed visual validation")

        # ── Step 2: OCR Processing ──
        timer.step_start("OCR Processing")

        await job_repo.update_job_status(user_id, job_id, "cropping")

        await job_repo.update_job_status(user_id, job_id, "ocr_processing")

        ocr_results = await asyncio.gather(*[
            asyncio.to_thread(extract_text_from_image, img_bytes)
            for img_bytes in images
        ])

        ocr_texts = []
        front_fields_bboxes = []
        back_fields_bboxes = []
        for idx, (text, fields_bboxes) in enumerate(ocr_results):
            ocr_texts.append(text)
            if idx == 0:
                front_fields_bboxes = fields_bboxes
            elif idx == 1:
                back_fields_bboxes = fields_bboxes

        if len(ocr_texts) == 2:
            combined_text = f"[FRONT SIDE]\n{ocr_texts[0]}\n\n[BACK SIDE]\n{ocr_texts[1]}"
        else:
            combined_text = ocr_texts[0]

        from app.services.normalization import normalize_ocr_text
        combined_text = normalize_ocr_text(combined_text)
        field_texts = {}

        job_dict["intermediate_data"]["ocr_texts"] = ocr_texts
        job_dict["intermediate_data"]["combined_text"] = combined_text
        job_dict["intermediate_data"]["front_fields_bboxes"] = front_fields_bboxes
        job_dict["intermediate_data"]["back_fields_bboxes"] = back_fields_bboxes
        await job_repo.save_job(user_id, job_dict)

        timer.step_end(
            f"chars={len(combined_text)}, front_bboxes={len(front_fields_bboxes)}, back_bboxes={len(back_fields_bboxes)}")

        # ── Step 3: Non-Card Validation ──
        timer.step_start("Card Validation")
        deterministic = deterministic_parser(combined_text, field_texts)

        try:
            det_dump = {
                "emails": [e.model_dump() if hasattr(e, "model_dump") else str(e) for e in deterministic.get("emails", [])],
                "phones": [p.model_dump() if hasattr(p, "model_dump") else str(p) for p in deterministic.get("phones", [])],
                "websites": [w.model_dump() if hasattr(w, "model_dump") else str(w) for w in deterministic.get("websites", [])],
            }
            job_dict["intermediate_data"]["deterministic"] = det_dump
            await job_repo.save_job(user_id, job_dict)
        except Exception as e:
            logger.warning(
                f"Failed to save intermediate deterministic data: {e}")

        card_check = validate_card(
            ocr_text=combined_text,
            deterministic_results=deterministic,
            card_detected=True,
            card_detector_active=False,
        )
        if card_check["is_card"] and any(v.get("degraded") for v in val_results):
            card_check = await asyncio.to_thread(
                validate_card_text_with_groq, combined_text, deterministic
            )
        if not card_check["is_card"]:
            timer.step_fail(f"reason={card_check['reason']}")
            await job_repo.update_job_status(user_id, job_id, "failed", {"error": "not_a_card", "warnings": [{"code": "NOT_A_CARD", "field": "image", "message": card_check["reason"]}]})
            timer.pipeline_end("failed")
            return
        timer.step_end(
            f"is_card=True, det_emails={len(deterministic['emails'])}, det_phones={len(deterministic['phones'])}")

        # ── Step 4 & 5: LLM Extraction & Logo Extraction (Concurrent) ──
        timer.step_start("LLM and Logo Extraction")
        await job_repo.update_job_status(user_id, job_id, "extracting")
        known_values = {
            "emails": [e.value for e in deterministic["emails"]],
            "phones": [p.raw for p in deterministic["phones"]],
            "websites": [w.raw for w in deterministic["websites"]],
        }

        from app.services.layout import build_card_layout_text
        from app.services.gemini_extractor import extract_with_fallback
        from app.services.logo_extractor import extract_logo_from_image_async

        layout_text = build_card_layout_text(
            images, front_fields_bboxes, back_fields_bboxes)
        if layout_text:
            known_values["layout_region_text"] = layout_text

        llm_fields, logo_extraction_res, extractor_used = await extract_with_fallback(
            images,
            layout_text,
            combined_text,
            known_values,
            job_id=job_dict["job_id"],
            front_bboxes=front_fields_bboxes,
            groq_extract=extract_ambiguous,
            logo_extract=extract_logo_from_image_async,
        )

        logo_result = logo_extraction_res.get("logo", {})
        logo_url = logo_result.get("logo_url")
        logo_storage_key = logo_result.get("storage_uri")

        merged = merge_and_deduplicate_contact_fields(deterministic, llm_fields)

        # Build extra_fields dict for serialization
        extra_fields_dump = {}
        for key, ef in merged["extra_fields"].items():
            extra_fields_dump[key] = ef.model_dump(
            ) if hasattr(ef, "model_dump") else ef

        job_dict["intermediate_data"]["llm_fields"] = {
            "person": merged["person"].model_dump(),
            "organization": merged["organization"].model_dump(),
            "addresses": [a.model_dump() for a in merged["addresses"]],
            "websites": [w.model_dump() for w in merged["websites"]],
            "emails": [e.model_dump() for e in merged["emails"]],
            "extra_fields": extra_fields_dump
        }
        await job_repo.save_job(user_id, job_dict)

        person_name = merged["person"].display_name or "?"
        org_name = merged["organization"].name or "?"
        timer.step_end(
            f"person={person_name}, org={org_name}, extra_fields={len(extra_fields_dump)}, logo={'found' if logo_url else 'none'}")

        # ── Step 6: Build Draft Contact ──
        timer.step_start("Build Draft Contact")

        # Draft creation already persisted these exact, EXIF-normalized bytes.
        # Preserve their references instead of uploading the same photos again.
        source = (job_dict.get("draft_contact") or {}).get("source") or {}
        front_image_url = source.get("front_image_url")
        front_image_storage_key = source.get("front_image_storage_key")
        back_image_url = source.get("back_image_url")
        back_image_storage_key = source.get("back_image_storage_key")

        async def persist_missing_image(index: int, side: str):
            if index >= len(images):
                return None
            existing_url = source.get(f"{side}_image_url")
            existing_key = source.get(f"{side}_image_storage_key")
            if existing_url and existing_key:
                return None
            try:
                return await asyncio.to_thread(
                    upload_card_image, images[index], job_id, side=side)
            except Exception as exc:
                logger.error("Failed to persist %s card image: %s", side, exc)
                return None

        front_saved, back_saved = await asyncio.gather(
            persist_missing_image(0, "front"),
            persist_missing_image(1, "back"),
        )
        if front_saved:
            front_image_url = front_saved.get("front_image_url")
            front_image_storage_key = front_saved.get("front_image_storage_key")
        if back_saved:
            back_image_url = back_saved.get("back_image_url")
            back_image_storage_key = back_saved.get("back_image_storage_key")

        from app.schemas.contact import DraftContact, ProcessingMeta, Source
        draft = DraftContact(
            person=merged["person"],
            organization=merged["organization"],
            addresses=merged["addresses"],
            phones=merged["phones"],
            emails=merged["emails"],
            websites=merged["websites"],
            extra_fields=merged["extra_fields"],
            logo_url=logo_url,
            logo_storage_key=logo_storage_key,
            source=Source(
                front_image_url=front_image_url,
                front_image_storage_key=front_image_storage_key,
                back_image_url=back_image_url,
                back_image_storage_key=back_image_storage_key,
                bounding_boxes=front_fields_bboxes,
                back_bounding_boxes=back_fields_bboxes,
            ),
            processing=ProcessingMeta(
                ocr_provider="cloud_vision", extractor_provider=extractor_used),
        )

        field_warnings = judge_contact_fields(draft, llm_fields.get("warnings"))

        await job_repo.update_job_status(user_id, job_id, "review_required", {
            "draft_contact": draft.model_dump(),
            "warnings": [w.model_dump() for w in field_warnings],
        })
        timer.step_end("draft saved to DB")
        timer.pipeline_end("review_required")

        return
    except Exception as exc:
        logger.error(
            "Unhandled error during card processing (job=%s): %s", job_dict.get("job_id"), exc)
        await job_repo.update_job_status(user_id, job_dict.get("job_id"), "failed", {
            "error": "processing_error",
            "warnings": [{
                "code": "PROCESSING_ERROR",
                "field": "pipeline",
                "message": "Something went wrong while processing your card. Please try again."
            }]
        })
        timer.pipeline_end("failed")
        return


@router.post("/validate")
async def validate_uploaded_cards(
    files: list[UploadFile] = File(...,
                                   description="One or two images to validate"),
    current_user: dict = Depends(get_current_active_user)
):
    """
    Pre-flight validation for captured or uploaded card images.
    Detects:
      - Multiple cards in a single image frame (card_count >= 2)
      - Non-card / random images (not_a_card)
      - Poor quality / blurriness / dark lighting
    """
    if not files:
        raise HTTPException(400, "No image files provided.")
    if len(files) > 2:
        raise HTTPException(400, "Maximum 2 images allowed (front and back).")

    # This endpoint calls Gemini before any job exists, so there is no job_id to
    # attribute to -- but there is a user, and without this the validation of
    # every rejected upload lands in ai_usage owned by nobody.
    set_usage_context(user_id=current_user["id"], source="validate_endpoint")

    side_labels = ["front", "back"]
    any_degraded = False
    for idx, f in enumerate(files):
        side = side_labels[idx] if idx < len(side_labels) else f"image_{idx+1}"
        if f.content_type not in ALLOWED_TYPES:
            return {
                "valid": False,
                "status": "unsupported_type",
                "error_code": "UNSUPPORTED_TYPE",
                "side": side,
                "message": f"Unsupported file type ({f.content_type}). Please upload a JPG, PNG, or WebP photo."
            }
        data = await f.read()
        if len(data) > 10 * 1024 * 1024:
            return {
                "valid": False,
                "status": "file_too_large",
                "error_code": "FILE_TOO_LARGE",
                "side": side,
                "message": "File size exceeds 10MB limit."
            }
        data = await asyncio.to_thread(_normalize_exif_sync, data, f.filename or "")
        val_res = await validate_card_image_async(data)
        if not val_res["valid"]:
            return {
                "valid": False,
                "status": val_res["validation_status"],
                "error_code": val_res["error_code"],
                "side": side,
                "message": val_res["message"]
            }
        if val_res.get("degraded", False):
            any_degraded = True

    return {
        "valid": True,
        "status": "lenient_fallback" if any_degraded else "valid_single_card",
        "degraded": any_degraded,
        "error_code": None,
        "side": "all",
        "message": "Valid card detected (visual validator operating in degraded mode)." if any_degraded else "Valid card detected."
    }


@router.post("/draft")
async def create_draft_job(
    files: list[UploadFile] = File(..., description="One or two images"),
    current_user: dict = Depends(get_current_active_user)
):
    user_id = current_user["id"]
    if len(files) > 2:
        raise HTTPException(400, "Maximum 2 images allowed (front and back).")

    images: list[bytes] = []
    for f in files:
        if f.content_type not in ALLOWED_TYPES:
            raise HTTPException(
                400, f"Unsupported file type: {f.content_type}")
        raw_data = await f.read()
        if len(raw_data) > 10 * 1024 * 1024:
            raise HTTPException(400, "Each file must be under 10 MB.")
        norm_data = await asyncio.to_thread(_normalize_exif_sync, raw_data, f.filename or "")
        images.append(norm_data)

    job = CardJob(status="draft")
    job_dict = job.model_dump()

    # Upload to storage concurrently via threadpool
    front_image_url, front_image_storage_key = None, None
    back_image_url, back_image_storage_key = None, None
    if images:
        if len(images) > 1:
            front_res, back_res = await asyncio.gather(
                asyncio.to_thread(upload_card_image,
                                  images[0], job.job_id, "front"),
                asyncio.to_thread(upload_card_image,
                                  images[1], job.job_id, "back"),
            )
            front_image_url = front_res["front_image_url"]
            front_image_storage_key = front_res["front_image_storage_key"]
            back_image_url = back_res["back_image_url"]
            back_image_storage_key = back_res["back_image_storage_key"]
        else:
            front_res = await asyncio.to_thread(upload_card_image, images[0], job.job_id, "front")
            front_image_url = front_res["front_image_url"]
            front_image_storage_key = front_res["front_image_storage_key"]

    from app.schemas.contact import DraftContact, Source
    draft = DraftContact(source=Source(
        front_image_url=front_image_url,
        front_image_storage_key=front_image_storage_key,
        back_image_url=back_image_url,
        back_image_storage_key=back_image_storage_key
    ))
    job_dict["draft_contact"] = draft.model_dump()

    # Save draft job
    await job_repo.save_job(user_id, job_dict)
    # Also push the initial draft state to history
    await job_repo.update_job_status(user_id, job.job_id, "draft", job_dict)

    return {"job_id": job.job_id, "status": "draft"}


@router.post("/{job_id}/scan")
async def start_job_scan(
    job_id: str,
    background_tasks: BackgroundTasks,
    current_user: dict = Depends(get_current_active_user)
):
    user_id = current_user["id"]
    job = await job_repo.get_job(user_id, job_id)
    if not job:
        raise HTTPException(404, "Job not found")

    if job["status"] not in ("draft", "uploaded"):
        raise HTTPException(400, "Job has already been started")

    # Prefer the durable key: upload_card_image has already cached it locally.
    # Load both sides concurrently, preserving their order and side identity.
    source = (job.get("draft_contact") or {}).get("source") or {}
    front_ref = source.get("front_image_storage_key") or source.get("front_image_url")
    back_ref = source.get("back_image_storage_key") or source.get("back_image_url")
    if not front_ref:
        raise HTTPException(400, "Could not fetch images from storage")
    refs = [front_ref] + ([back_ref] if back_ref else [])
    try:
        images = await asyncio.gather(*(get_card_image_bytes(ref) for ref in refs))
    except Exception as exc:
        logger.warning("Could not load stored card photos for job %s: %s", job_id, exc)
        raise HTTPException(502, "Could not load the card photos. Please try again.") from exc
    if any(not image for image in images):
        raise HTTPException(400, "Could not fetch images from storage")

    await job_repo.update_job_status(user_id, job_id, "quality_check")
    job["status"] = "quality_check"  # for process_job
    background_tasks.add_task(process_job, user_id, job, images,
                              run_deterministic_parsers, extract_ambiguous_fields, validate_is_card)
    return {"job_id": job_id, "status": "quality_check"}


@router.post("/snapshot")
async def save_card_snapshot(
    file: UploadFile = File(..., description="A single captured card photo"),
    current_user: dict = Depends(get_current_active_user)
):
    """
    Fire-and-forget endpoint: saves a raw captured card photo to DB + storage
    the moment it's taken, even if the user never submits or closes the camera.
    """
    user_id = current_user["id"]

    if file.content_type not in ALLOWED_TYPES:
        raise HTTPException(400, f"Unsupported file type: {file.content_type}")

    data = await file.read()
    if len(data) > 10 * 1024 * 1024:
        raise HTTPException(400, "File must be under 10 MB.")

    # Non-blocking EXIF normalization
    data = await asyncio.to_thread(_normalize_exif_sync, data, file.filename or "")

    snapshot_id = f"snap_{uuid.uuid4().hex}"

    # Persist to local disk / S3 non-blocking
    storage_res = await asyncio.to_thread(upload_card_image, data, snapshot_id, "front")

    db = _get_db()
    from datetime import datetime, timezone
    await db.card_snapshots.insert_one({
        "_id": snapshot_id,
        "user_id": user_id,
        "filename": file.filename,
        "content_type": file.content_type,
        "size_bytes": len(data),
        "storage_key": storage_res.get("front_image_storage_key"),
        "image_url": storage_res.get("front_image_url"),
        "captured_at": datetime.now(timezone.utc).isoformat(),
        "used_in_job": None,  # will be linked when/if user submits
    })

    logger.info("📸 Snapshot %s saved for user %s (%d bytes)",
                snapshot_id, user_id, len(data))

    return {
        "snapshot_id": snapshot_id,
        "image_url": storage_res.get("front_image_url"),
        "storage_key": storage_res.get("front_image_storage_key"),
    }


async def _discard_unqueued_jobs(user_id: str, job_ids: list[str]) -> None:
    """
    Remove jobs whose processing event never reached the queue.

    Nothing except the Inngest function advances a job, so one left at "queued"
    after a failed emit is indistinguishable from one genuinely in flight and
    simply never completes. Dropping it lets the caller retry -- the client
    keeps the image in its offline outbox and re-uploads it later.
    """
    for job_id in job_ids:
        try:
            await job_repo.delete_job(user_id, job_id)
        except Exception:
            logger.exception("Could not remove unqueued job %s", job_id)


@router.post("")
async def create_card_job(
    files: list[UploadFile] = File(..., description="One or two images"),
    idempotency_key: str | None = Header(
        default=None, alias="Idempotency-Key"),
    current_user: dict = Depends(get_current_active_user)
):
    user_id = current_user["id"]
    if idempotency_key and idempotency_key in _idempotency_cache:
        existing = await job_repo.get_job(user_id, _idempotency_cache[idempotency_key])
        if existing:
            return {"job_id": existing["job_id"], "status": existing["status"]}

    if len(files) > 2:
        raise HTTPException(400, "Maximum 2 images allowed (front and back).")

    images: list[bytes] = []
    for f in files:
        if f.content_type not in ALLOWED_TYPES:
            raise HTTPException(
                400, f"Unsupported file type: {f.content_type}")
        raw_data = await f.read()
        if len(raw_data) > 10 * 1024 * 1024:
            raise HTTPException(400, "Each file must be under 10 MB.")
        norm_data = await asyncio.to_thread(_normalize_exif_sync, raw_data, f.filename or "")
        images.append(norm_data)

    if not images:
        raise HTTPException(400, "No valid image data provided.")

    job = CardJob(status="queued")
    job_dict = job.model_dump()

    # 1. Persist images to durable storage concurrently via threadpool (non-blocking)
    if len(images) > 1:
        front_res, back_res = await asyncio.gather(
            asyncio.to_thread(upload_card_image,
                              images[0], job.job_id, "front"),
            asyncio.to_thread(upload_card_image,
                              images[1], job.job_id, "back"),
        )
    else:
        front_res = await asyncio.to_thread(upload_card_image, images[0], job.job_id, "front")
        back_res = None

    from app.schemas.contact import DraftContact, Source
    job_dict["draft_contact"] = DraftContact(
        source=Source(
            front_image_url=front_res.get("front_image_url"),
            front_image_storage_key=front_res.get("front_image_storage_key"),
            back_image_url=back_res.get(
                "back_image_url") if back_res else None,
            back_image_storage_key=back_res.get(
                "back_image_storage_key") if back_res else None,
        )
    ).model_dump()

    # 2. Save job to MongoDB
    await job_repo.save_job(user_id, job_dict)
    if idempotency_key:
        _idempotency_cache[idempotency_key] = job.job_id

    # 3. Emit durable Inngest event
    try:
        event_ids = await inngest_client.send(
            inngest.Event(
                name="bizscan/card.process",
                data={
                    "job_id": job.job_id,
                    "user_id": user_id,
                    "front_image_key": front_res.get("front_image_storage_key"),
                    "front_image_url": front_res.get("front_image_url"),
                    "back_image_key": back_res.get("back_image_storage_key") if back_res else None,
                    "back_image_url": back_res.get("back_image_url") if back_res else None,
                }
            )
        )
        if not event_ids:
            raise RuntimeError("Inngest returned no event ID for single card job")
        await job_repo.set_inngest_event_id(user_id, job.job_id, event_ids[0])
        logger.info(
            "📡 Emitted Inngest event %s (bizscan/card.process) for job %s",
            event_ids[0],
            job.job_id,
        )
    except Exception as e:
        logger.error(
            "Failed to emit Inngest event for job %s: %s", job.job_id, e)
        await _discard_unqueued_jobs(user_id, [job.job_id])
        if idempotency_key:
            _idempotency_cache.pop(idempotency_key, None)
        raise HTTPException(
            503, "Could not schedule the card for processing. Please try again."
        ) from e

    return {"job_id": job.job_id, "status": "queued"}


@router.post("/batch")
async def create_batch_card_jobs(
    files: list[UploadFile] = File(...,
                                   description="Batch of up to 100+ card images"),
    side_type: str = Query(
        "single", description="'single' or 'double' sided batch upload"),
    current_user: dict = Depends(get_current_active_user)
):
    user_id = current_user["id"]
    if not files:
        raise HTTPException(400, "No files provided.")

    batch_id = f"batch_{uuid.uuid4().hex}"
    created_jobs = []
    processed_images: list[bytes] = []

    for f in files:
        if f.content_type not in ALLOWED_TYPES:
            continue
        raw_data = await f.read()
        if len(raw_data) > 10 * 1024 * 1024:
            continue
        data = await asyncio.to_thread(_normalize_exif_sync, raw_data, f.filename or "")
        processed_images.append(data)

    if not processed_images:
        raise HTTPException(400, "No valid images could be processed.")

    events_to_send = []

    if side_type == "double":
        # Group into consecutive pairs: 1st & 2nd = Card 1, 3rd & 4th = Card 2, etc.
        i = 0
        while i < len(processed_images):
            job = CardJob(status="queued", batch_id=batch_id)
            job_dict = job.model_dump()

            if i + 1 < len(processed_images):
                front_res, back_res = await asyncio.gather(
                    asyncio.to_thread(
                        upload_card_image, processed_images[i], job.job_id, "front"),
                    asyncio.to_thread(
                        upload_card_image, processed_images[i + 1], job.job_id, "back"),
                )
                i += 2
            else:
                front_res = await asyncio.to_thread(upload_card_image, processed_images[i], job.job_id, "front")
                back_res = None
                i += 1

            from app.schemas.contact import DraftContact, Source
            job_dict["draft_contact"] = DraftContact(
                source=Source(
                    front_image_url=front_res.get("front_image_url"),
                    front_image_storage_key=front_res.get(
                        "front_image_storage_key"),
                    back_image_url=back_res.get(
                        "back_image_url") if back_res else None,
                    back_image_storage_key=back_res.get(
                        "back_image_storage_key") if back_res else None,
                )
            ).model_dump()

            await job_repo.save_job(user_id, job_dict)
            created_jobs.append(job.job_id)

            events_to_send.append(
                inngest.Event(
                    name="bizscan/card.process",
                    data={
                        "job_id": job.job_id,
                        "user_id": user_id,
                        "batch_id": batch_id,
                        "front_image_key": front_res.get("front_image_storage_key"),
                        "front_image_url": front_res.get("front_image_url"),
                        "back_image_key": back_res.get("back_image_storage_key") if back_res else None,
                        "back_image_url": back_res.get("back_image_url") if back_res else None,
                    }
                )
            )
    else:
        # Single-sided: each image is 1 card
        for data in processed_images:
            job = CardJob(status="queued", batch_id=batch_id)
            job_dict = job.model_dump()

            front_res = await asyncio.to_thread(upload_card_image, data, job.job_id, "front")

            from app.schemas.contact import DraftContact, Source
            job_dict["draft_contact"] = DraftContact(
                source=Source(
                    front_image_url=front_res.get("front_image_url"),
                    front_image_storage_key=front_res.get(
                        "front_image_storage_key"),
                )
            ).model_dump()

            await job_repo.save_job(user_id, job_dict)
            created_jobs.append(job.job_id)

            events_to_send.append(
                inngest.Event(
                    name="bizscan/card.process",
                    data={
                        "job_id": job.job_id,
                        "user_id": user_id,
                        "batch_id": batch_id,
                        "front_image_key": front_res.get("front_image_storage_key"),
                        "front_image_url": front_res.get("front_image_url"),
                    }
                )
            )

    # Emit all Inngest events in batch
    if events_to_send:
        try:
            event_ids = await inngest_client.send(events_to_send)
            if not event_ids or len(event_ids) != len(created_jobs):
                raise RuntimeError(
                    f"Expected {len(created_jobs)} Inngest event IDs, got {len(event_ids or [])}"
                )
            await asyncio.gather(
                *(
                    job_repo.set_inngest_event_id(user_id, job_id, event_id)
                    for job_id, event_id in zip(created_jobs, event_ids)
                )
            )
            logger.info("📡 Emitted %d Inngest events for batch %s",
                        len(events_to_send), batch_id)
        except Exception as e:
            logger.error(
                "Failed to emit Inngest events for batch %s: %s", batch_id, e)
            await _discard_unqueued_jobs(user_id, created_jobs)
            raise HTTPException(
                503, "Could not schedule the batch for processing. Please try again."
            ) from e

    return {
        "batch_id": batch_id,
        "total_queued": len(created_jobs),
        "job_ids": created_jobs
    }


@router.get("/queue/status")
async def get_queue_status(current_user: dict = Depends(get_current_active_user)):
    user_id = current_user["id"]
    await reconcile_user_in_flight_jobs(user_id)
    db = _get_db()

    queued_count = await db.card_jobs.count_documents({
        "user_id": user_id,
        "status": {"$in": list(IN_FLIGHT_STATUSES)}
    })

    active_job = await db.card_jobs.find_one(
        {
            "user_id": user_id,
            "status": {"$in": ["quality_check", "cropping", "ocr_processing", "extracting"]}
        },
        {"_id": 1}
    )

    return {
        "queue_depth": queued_count,
        "currently_processing": active_job.get("_id") if active_job else None,
        "running": True
    }


@router.get("")
async def list_card_jobs(
    status: str | None = None,
    limit: int = 50,
    current_user: dict = Depends(get_current_active_user)
):
    user_id = current_user["id"]
    if not status or status in ("pending", *IN_FLIGHT_STATUSES):
        await reconcile_user_in_flight_jobs(user_id)
    jobs = await job_repo.get_jobs_by_user(user_id, status=status, limit=limit)
    return {"jobs": jobs, "total": len(jobs)}


@router.get("/{job_id}")
async def get_card_job(job_id: str, current_user: dict = Depends(get_current_active_user)):
    user_id = current_user["id"]
    job = await job_repo.get_job(user_id, job_id)
    if not job:
        raise HTTPException(404, "Job not found")
    if job.get("status") in IN_FLIGHT_STATUSES:
        cleaned = await reconcile_user_in_flight_jobs(user_id, target_job_id=job_id)
        if cleaned:
            job = await job_repo.get_job(user_id, job_id)
    return job


@router.post("/{job_id}/retry")
async def retry_card_job(
    job_id: str,
    current_user: dict = Depends(get_current_active_user),
):
    """Re-queues a failed or stalled scan job through Inngest."""
    user_id = current_user["id"]
    job = await job_repo.get_job(user_id, job_id)
    if not job:
        raise HTTPException(404, "Job not found")

    if job.get("status") in ("review_required", "approved", "completed"):
        return {"job_id": job_id, "status": job["status"]}

    source = (job.get("draft_contact") or {}).get("source") or {}
    front_ref = source.get("front_image_storage_key") or source.get("front_image_url")
    if not front_ref:
        raise HTTPException(400, "No stored card image is available to retry.")

    await job_repo.update_job_status(
        user_id,
        job_id,
        "queued",
        {"error": None, "warnings": []},
    )

    try:
        event_ids = await inngest_client.send(
            inngest.Event(
                name="bizscan/card.process",
                data={
                    "job_id": job_id,
                    "user_id": user_id,
                    "front_image_key": source.get("front_image_storage_key"),
                    "front_image_url": source.get("front_image_url"),
                    "back_image_key": source.get("back_image_storage_key"),
                    "back_image_url": source.get("back_image_url"),
                },
            )
        )
        if not event_ids:
            raise RuntimeError("Inngest returned no event ID on retry")
        await job_repo.set_inngest_event_id(user_id, job_id, event_ids[0])
    except Exception as exc:
        logger.error("Failed to re-emit Inngest event for job %s: %s", job_id, exc)
        await job_repo.update_job_status(
            user_id,
            job_id,
            "failed",
            {"error": "Could not queue scan for retry."},
        )
        raise HTTPException(
            503, "Could not schedule the card for retry. Please try again."
        ) from exc

    return {"job_id": job_id, "status": "queued"}


@router.post("/{job_id}/approve")
async def approve_job(
    job_id: str,
    approve_req: ApproveRequest,
    current_user: dict = Depends(get_current_active_user)
):
    user_id = current_user["id"]
    job = await job_repo.get_job(user_id, job_id)
    if not job:
        raise HTTPException(404, "Job not found")
    if job["status"] not in ("review_required", "approved"):
        raise HTTPException(
            400, f"Cannot approve job in status {job['status']}")

    if approve_req.duplicate_action == "cancel":
        return {"cancelled": True}

    contact_dict = approve_req.contact.model_dump()

    if approve_req.duplicate_action == "check":
        emails = [e["value"] for e in contact_dict.get("emails") or [] if e.get("value")]
        phones = [p["normalized"] for p in contact_dict.get("phones") or [] if p.get("normalized")]
        dup_id = await contact_repo.find_duplicate(user_id, emails, phones)
        if dup_id:
            dup = await contact_repo.get_contact(user_id, dup_id)
            if dup:
                return {"status": "duplicate", "duplicate": dup}

    import uuid
    import base64
    from datetime import datetime, timezone
    from app.services.storage_service import upload_logo

    if approve_req.duplicate_action == "update_existing" and approve_req.existing_contact_id:
        contact_id = approve_req.existing_contact_id
        existing = await contact_repo.get_contact(user_id, contact_id)
        if existing and existing.get("created_at"):
            contact_dict["created_at"] = existing["created_at"]
    else:
        contact_id = f"contact_{uuid.uuid4().hex}"

    contact_dict["contact_id"] = contact_id
    if contact_dict.get("is_starred"):
        contact_dict["starred_at"] = datetime.now(timezone.utc).isoformat()

    # If logo was rotated in the client, save new rotated logo image bytes
    if contact_dict.get("logo_url") and str(contact_dict["logo_url"]).startswith("data:image"):
        try:
            _, b64data = contact_dict["logo_url"].split(",", 1)
            raw_bytes = base64.b64decode(b64data)
            up_res = upload_logo(raw_bytes, contact_id,
                                 content_type="image/png")
            contact_dict["logo_url"] = up_res.get("logo_url")
            contact_dict["logo_storage_key"] = up_res.get("logo_storage_key")
        except Exception as e:
            logger.warning("Failed to save rotated logo from data URL: %s", e)

    saved = await contact_repo.save_contact(user_id, contact_id, contact_dict)

    await job_repo.update_job_status(user_id, job_id, "approved", {"draft_contact": saved})

    return {"msg": "Contact saved", "contact_id": saved["contact_id"], "contact": saved}


@router.delete("/{job_id}")
async def delete_card_job(job_id: str, current_user: dict = Depends(get_current_active_user)):
    user_id = current_user["id"]
    job = await job_repo.get_job(user_id, job_id)
    if not job:
        raise HTTPException(404, "Job not found")

    await job_repo.delete_job(user_id, job_id)
    return {"msg": "Job deleted"}
