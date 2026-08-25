import time
import uuid
import logging
import os

from fastapi import APIRouter, UploadFile, File, HTTPException, Header, Depends, BackgroundTasks
from app.schemas.contact import CardJob, DraftContact, ProcessingMeta, ApproveRequest, confidence_level
from app.services.quality import assess_image_quality
from app.services.parsers import run_deterministic_parsers
from app.services.extraction import extract_ambiguous_fields
from app.services.validation import validate_is_card
from app.repositories import job_repo, contact_repo
from app.services.vision_ocr import extract_text_from_image
from app.services.logo_extractor import extract_logo_base64
from app.api.dependencies import get_current_active_user
import base64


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



async def process_job(user_id: str, job_dict: dict, images: list[bytes], deterministic_parser, extract_ambiguous, validate_card):
    try:
        # ── Step 1: Quality Check ──
        side_labels = ["front", "back"]
        for idx, img_bytes in enumerate(images):
            quality = assess_image_quality(img_bytes)
            if not quality["ok"]:
                side = side_labels[idx] if idx < len(
                    side_labels) else f"image {idx+1}"
                job_dict["status"] = "failed"
                job_dict["error"] = "image_quality"
                job_dict["warnings"] = [
                    {
                        "code": issue.upper(),
                        "field": f"image ({side} side)",
                        "message": f"{side.capitalize()} side: {QUALITY_ISSUE_MESSAGES.get(issue, issue)}",
                    }
                    for issue in quality["issues"]
                ]
                await job_repo.save_job(user_id, job_dict)
                return

        # ── Step 2: OCR Processing ──
        job_dict["status"] = "ocr_processing"
        await job_repo.save_job(user_id, job_dict)

        ocr_texts: list[str] = []
        front_fields_bboxes: list[dict] = []
        for idx, img_bytes in enumerate(images):
            text, fields_bboxes = extract_text_from_image(img_bytes)
            ocr_texts.append(text)
            if idx == 0:
                front_fields_bboxes = fields_bboxes

        if len(ocr_texts) == 2:
            combined_text = f"[FRONT SIDE]\n{ocr_texts[0]}\n\n[BACK SIDE]\n{ocr_texts[1]}"
        else:
            combined_text = ocr_texts[0]

        from app.services.normalization import normalize_ocr_text
        combined_text = normalize_ocr_text(combined_text)
        field_texts = {}

        # ── Step 3: Non-Card Validation ──
        deterministic = deterministic_parser(combined_text, field_texts)

        card_check = validate_card(
            ocr_text=combined_text,
            deterministic_results=deterministic,
            card_detected=True,
            card_detector_active=False,
        )
        if not card_check["is_card"]:
            job_dict["status"] = "failed"
            job_dict["error"] = "not_a_card"
            job_dict["warnings"] = [
                {
                    "code": "NOT_A_CARD",
                    "field": "image",
                    "message": card_check["reason"],
                }
            ]
            await job_repo.save_job(user_id, job_dict)
            return

        # ── Step 4: LLM Extraction ──
        job_dict["status"] = "extracting"
        await job_repo.save_job(user_id, job_dict)

        known_values = {
            "emails": [e.value for e in deterministic["emails"]],
            "phones": [p.raw for p in deterministic["phones"]],
            "websites": [w.raw for w in deterministic["websites"]],
        }

        llm_fields = None
        if USE_VISION_EXTRACTION and VISION_AVAILABLE:
            # We don't have numpy arrays from crops anymore; pass raw bytes if vision supports it.
            # But the vision.py (if it exists) likely expected numpy arrays.
            pass

        if llm_fields is None:
            llm_fields = extract_ambiguous(combined_text, known_values)


        websites = deterministic["websites"]
        existing_urls = {w.normalized for w in websites}
        for w in llm_fields.get("websites", []):
            if w.normalized not in existing_urls:
                websites.append(w)
                existing_urls.add(w.normalized)

        # Build extra_fields dict for serialization
        extra_fields_dump = {}
        for key, ef in llm_fields.get("extra_fields", {}).items():
            extra_fields_dump[key] = ef.model_dump(
            ) if hasattr(ef, "model_dump") else ef

        # ── Step 5: Logo Extraction ──
        # Try extracting logo from the front image (index 0)
        # from app.services.logo_extractor import extract_logo_from_image
        logo_url = None
        logo_storage_key = None
        # try:
        #     if images:
        #         company_name = llm_fields["organization"].name if llm_fields.get("organization") else None
        #         front_text_boxes_full = [box for box in front_fields_bboxes if box.get("type") == "text"]
        #         logo_result = extract_logo_from_image(
        #             images[0], 
        #             storage_uri=job_dict["job_id"], 
        #             text_boxes=front_text_boxes_full, 
        #             company_name=company_name
        #         ).get("logo", {})
        #         logo_url = logo_result.get("logo_url")
        #         logo_storage_key = logo_result.get("storage_uri")
        # except Exception as e:
        #     logger.error(f"Logo extraction failed non-fatally: {e}")

        front_image_base64 = base64.b64encode(images[0]).decode('utf-8') if images else None
        from app.schemas.contact import Source
        draft = DraftContact(
            person=llm_fields["person"],
            organization=llm_fields["organization"],
            addresses=llm_fields["addresses"],
            phones=deterministic["phones"],
            emails=deterministic["emails"],
            websites=websites,
            extra_fields=llm_fields.get("extra_fields", {}),
            logo_url=logo_url,
            logo_storage_key=logo_storage_key,
            source=Source(
                front_image_base64=front_image_base64,
                bounding_boxes=front_fields_bboxes
            ),
            processing=ProcessingMeta(
                ocr_provider="cloud_vision", extractor_provider="groq"),
        )

        job_dict["status"] = "review_required"
        job_dict["draft_contact"] = draft.model_dump()
        job_dict["processing_meta"] = draft.processing.model_dump()
        await job_repo.save_job(user_id, job_dict)

        return

    except Exception as exc:
        # ── Error Boundary: guarantee failed status on any unhandled error ──
        logger.exception(
            "Unhandled error during card processing (job=%s): %s", job_dict.get("job_id"), exc)
        job_dict["status"] = "failed"
        job_dict["error"] = "processing_error"
        job_dict["warnings"] = [
            {
                "code": "PROCESSING_ERROR",
                "field": "pipeline",
                "message": "Something went wrong while processing your card. Please try again.",
            }
        ]
        await job_repo.save_job(user_id, job_dict)
        return

@router.post("")
async def create_card_job(
    background_tasks: BackgroundTasks,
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
        data = await f.read()
        if len(data) > 10 * 1024 * 1024:
            raise HTTPException(400, "Each file must be under 10 MB.")
        images.append(data)

    job = CardJob(status="quality_check")
    job_dict = job.model_dump()
    await job_repo.save_job(user_id, job_dict)
    if idempotency_key:
        _idempotency_cache[idempotency_key] = job.job_id
        
    background_tasks.add_task(process_job, user_id, job_dict, images, run_deterministic_parsers, extract_ambiguous_fields, validate_is_card)
    return {"job_id": job.job_id, "status": job.status}



@router.get("/{job_id}")
async def get_card_job(job_id: str, current_user: dict = Depends(get_current_active_user)):
    user_id = current_user["id"]
    job = await job_repo.get_job(user_id, job_id)
    if not job:
        raise HTTPException(404, "Job not found")
    return job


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

    contact_dict = approve_req.contact.model_dump()

    import uuid
    if approve_req.duplicate_action == "update_existing" and approve_req.existing_contact_id:
        contact_id = approve_req.existing_contact_id
    else:
        contact_id = f"contact_{uuid.uuid4().hex[:12]}"

    contact_dict["contact_id"] = contact_id

    # Save duplicate info if needed, but for now just save the contact
    await contact_repo.save_contact(user_id, contact_id, contact_dict)

    job["status"] = "approved"
    job["draft_contact"] = contact_dict
    await job_repo.save_job(user_id, job)

    return {"msg": "Contact saved", "contact_id": contact_dict["contact_id"]}

@router.delete("/{job_id}")
async def delete_card_job(job_id: str, current_user: dict = Depends(get_current_active_user)):
    user_id = current_user["id"]
    job = await job_repo.get_job(user_id, job_id)
    if not job:
        raise HTTPException(404, "Job not found")
    
    await job_repo.delete_job(user_id, job_id)
    return {"msg": "Job deleted"}
