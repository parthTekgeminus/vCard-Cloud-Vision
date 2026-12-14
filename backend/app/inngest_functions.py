"""
Durable Inngest Functions for BizScan.
Handles background card processing, multilingual OCR, LLM extraction, logo detection,
quality checks, bounding box grounding, and failure recovery.
"""
import io
import asyncio
import logging
import inngest
import PIL.Image
from app.inngest_client import inngest_client
from app.core.config import settings
from app.core.context import set_usage_context
from app.repositories import job_repo
from app.services.vision_ocr import extract_text_from_image
from app.services.layout import build_layout_text
from app.services.normalization import normalize_ocr_text
from app.services.parsers import run_deterministic_parsers
from app.services.contact_dedup import merge_and_deduplicate_contact_fields
from app.services.field_judge import judge_contact_fields
from app.services.extraction import extract_ambiguous_fields
from app.services.gemini_extractor import extract_with_gemini
from app.services.validation import validate_is_card, validate_card_image_async
from app.services.logo_extractor import extract_logo_from_image_async
from app.services.storage_service import get_card_image_bytes, upload_card_image
from app.services.orientation import detect_text_orientation_from_vertices, rotate_image_to_upright, rotate_bboxes_to_upright
from app.schemas.contact import DraftContact, Source, ProcessingMeta

logger = logging.getLogger(__name__)

QUALITY_ISSUE_MESSAGES = {
    "unreadable_image": "We couldn't read that image. Try a different file.",
    "resolution_too_low": "Image resolution is too low. Move closer or use a higher-res photo.",
    "image_too_blurry": "The image looks blurry. Hold the camera steady and retake the photo.",
    "image_too_dark": "The image is too dark. Retake it in better lighting.",
    "image_too_bright_or_glare": "There's glare or overexposure. Reduce direct light and retake.",
}


async def on_card_process_failure(ctx: inngest.Context, step: inngest.Step = None, **kwargs) -> None:
    """
    Invoked by Inngest if all retries are exhausted.
    Ensures MongoDB jobs never remain stuck in 'processing' or 'queued'.
    """
    event_data = ctx.event.data or {}
    job_id = event_data.get("job_id")
    user_id = event_data.get("user_id")

    logger.error(
        "❌ Inngest workflow exhausted retries for job %s (user %s)", job_id, user_id)
    if job_id and user_id:
        try:
            await job_repo.update_job_status(
                user_id,
                job_id,
                "failed",
                {
                    "error": "exhausted_retries",
                    "warnings": [{
                        "code": "PIPELINE_ERROR",
                        "field": "pipeline",
                        "message": "Processing could not complete after multiple retries. Please try scanning again."
                    }]
                }
            )
        except Exception as e:
            logger.error(
                "Failed to update status to failed on failure hook: %s", e)


@inngest_client.create_function(
    fn_id="process-business-card",
    name="Process Business Card Extraction",
    trigger=inngest.TriggerEvent(event="bizscan/card.process"),
    concurrency=[inngest.Concurrency(
        limit=settings.INNGEST_CONCURRENCY_LIMIT)],
    retries=3,
    on_failure=on_card_process_failure,
)
async def process_business_card(ctx: inngest.Context, step: inngest.Step) -> dict:
    """
    Durable, retryable business card extraction pipeline.
    Steps:
      1. Load images from durable storage
      2. Quality assessment
      3. Multilingual Google Cloud Vision OCR + Logo detection
      4. Deterministic parsing (phones, emails, modern TLD websites)
      5. Groq LLM semantic classification with script preservation
      6. Dual-sided SVG bounding box generation & draft contact creation
      7. MongoDB status update to 'review_required'
    """
    data = ctx.event.data or {}
    job_id = data.get("job_id")
    user_id = data.get("user_id")

    if not job_id or not user_id:
        raise inngest.NonRetriableError(
            "Missing job_id or user_id in event payload")

    # Stamp once here so the OCR, Groq and Gemini calls further down can attribute
    # themselves without every signature between here and there growing a user_id.
    set_usage_context(user_id=user_id, job_id=job_id, source="inngest")

    # 1. Fetch current job and check idempotency
    job = await job_repo.get_job(user_id, job_id)
    if not job:
        raise inngest.NonRetriableError(f"Job {job_id} not found in database")

    # If job has already reached a terminal/reviewed state, exit safely to prevent duplicate writes
    if job.get("status") in ("review_required", "completed", "approved"):
        logger.info("Job %s is already in '%s' status. Skipping execution.",
                    job_id, job.get("status"))
        return {"status": job.get("status"), "job_id": job_id, "skipped": True}

    logger.info(
        "▶ [Inngest] Starting durable card processing for job %s (user %s)", job_id, user_id)
    await job_repo.update_job_status(user_id, job_id, "quality_check")

    # 2. Load front & optional back card images from durable storage
    front_ref = data.get("front_image_key") or data.get("front_image_url")
    back_ref = data.get("back_image_key") or data.get("back_image_url")

    # Fallback to job draft_contact source if not directly in event
    source_info = job.get("draft_contact", {}).get("source", {})
    if not front_ref:
        front_ref = source_info.get(
            "front_image_storage_key") or source_info.get("front_image_url")
    if not back_ref:
        back_ref = source_info.get(
            "back_image_storage_key") or source_info.get("back_image_url")

    if not front_ref:
        await job_repo.update_job_status(
            user_id, job_id, "failed",
            {"error": "missing_image", "warnings": [
                {"code": "NO_IMAGE", "field": "image", "message": "No card image available."}]}
        )
        raise inngest.NonRetriableError(
            f"No image reference found for job {job_id}")

    images: list[bytes] = []
    try:
        front_bytes = await get_card_image_bytes(front_ref)
        images.append(front_bytes)
        if back_ref:
            back_bytes = await get_card_image_bytes(back_ref)
            images.append(back_bytes)
    except Exception as exc:
        logger.error("Failed to load image bytes for job %s: %s", job_id, exc)
        raise exc  # Retryable if transient S3 / network issue

    # 3. Card & Quality Validation (Concurrent, Non-Blocking Async)
    await job_repo.update_job_status(user_id, job_id, "ocr_processing")
    side_labels = ["front", "back"]

    val_task = asyncio.ensure_future(asyncio.gather(*[
        validate_card_image_async(b) for b in images
    ]))

    try:
        ocr_results = await asyncio.gather(*[
            asyncio.to_thread(extract_text_from_image, b) for b in images
        ])

        # Early exit: no usable text means it's not a card. Don't wait for Gemini.
        raw_text = "\n".join(t or "" for t, _ in ocr_results)
        quick = validate_is_card(
            ocr_text=raw_text,
            deterministic_results=run_deterministic_parsers(raw_text, {}),
            card_detected=True,
            card_detector_active=False,
        )
        if not quick["is_card"]:
            val_task.cancel()
            await job_repo.update_job_status(
                user_id, job_id, "failed",
                {"error": "not_a_card",
                 "warnings": [{"code": "NOT_A_CARD", "field": "image", "message": quick["reason"]}]},
            )
            return {"status": "failed", "reason": "not_a_card", "job_id": job_id}

        val_results = await val_task
    except BaseException:
        val_task.cancel()
        raise

    for idx, val_res in enumerate(val_results):
        if not val_res["valid"]:
            side = side_labels[idx] if idx < len(
                side_labels) else f"image {idx+1}"
            await job_repo.update_job_status(
                user_id, job_id, "failed",
                {
                    "error": val_res["validation_status"],
                    "warnings": [{
                        "code": val_res["error_code"] or "VALIDATION_FAILED",
                        "field": f"image ({side} side)",
                        "message": val_res["message"]
                    }],
                },
            )
            return {"status": "failed", "reason": val_res["validation_status"],
                    "error_code": val_res["error_code"], "job_id": job_id}

    normalized_images = []
    ocr_texts = []
    front_fields_bboxes = []
    back_fields_bboxes = []
    updated_front_url = None
    updated_front_key = None
    updated_back_url = None
    updated_back_key = None

    for idx, (text, fields_bboxes) in enumerate(ocr_results):
        b = images[idx]
        side = "front" if idx == 0 else "back"

        # Detect if text reading orientation was rotated (90°, 180°, 270°)
        orientation_angle = detect_text_orientation_from_vertices(
            fields_bboxes)
        if orientation_angle != 0:
            logger.info(
                "📐 Card %s side detected at %d° rotation. Auto-orienting to upright 0°...", side, orientation_angle)
            upright_bytes, rotated = rotate_image_to_upright(
                b, orientation_angle)
            if rotated:
                with PIL.Image.open(io.BytesIO(b)) as _im:
                    orig_w, orig_h = _im.size
                fields_bboxes = rotate_bboxes_to_upright(
                    fields_bboxes, orientation_angle, orig_w, orig_h)
                b = upright_bytes
                # Re-upload upright image to storage so dashboard & review previews are also upright
                try:
                    reup = await asyncio.to_thread(upload_card_image, upright_bytes, job_id, side=side)
                    if side == "front":
                        updated_front_key = reup.get("front_image_storage_key")
                        updated_front_url = reup.get("front_image_url")
                    else:
                        updated_back_key = reup.get("back_image_storage_key")
                        updated_back_url = reup.get("back_image_url")
                except Exception as up_err:
                    logger.warning(
                        "Failed to re-upload auto-oriented card image: %s", up_err)

        normalized_images.append(b)
        ocr_texts.append(text)
        if idx == 0:
            front_fields_bboxes = fields_bboxes
        elif idx == 1:
            back_fields_bboxes = fields_bboxes

    images = normalized_images

    layout_parts = []
    for b, bboxes, tag in zip(images, [front_fields_bboxes, back_fields_bboxes], ["FRONT", "BACK"]):
        with PIL.Image.open(io.BytesIO(b)) as im:
            w, h = im.size
        layout_parts.append(build_layout_text(bboxes, w, h, tag))
    layout_text = "\n".join(p for p in layout_parts if p)

    if len(ocr_texts) == 2:
        combined_text = f"[FRONT SIDE]\n{ocr_texts[0]}\n\n[BACK SIDE]\n{ocr_texts[1]}"
    else:
        combined_text = ocr_texts[0]

    # Normalize unicode text (NFC) while preserving all scripts
    combined_text = normalize_ocr_text(combined_text)

    # 5. Deterministic Parsing
    deterministic = run_deterministic_parsers(combined_text, {})

    # 6. Card Validation Check
    card_check = validate_is_card(
        ocr_text=combined_text,
        deterministic_results=deterministic,
        card_detected=True,
        card_detector_active=False,
    )
    if not card_check["is_card"]:
        logger.warning("Job %s failed card validation: %s",
                       job_id, card_check["reason"])
        await job_repo.update_job_status(
            user_id,
            job_id,
            "failed",
            {
                "error": "not_a_card",
                "warnings": [{"code": "NOT_A_CARD", "field": "image", "message": card_check["reason"]}]
            }
        )
        return {"status": "failed", "reason": "not_a_card", "job_id": job_id}

    # 7. LLM Extraction & Logo Extraction (Concurrent)
    await job_repo.update_job_status(user_id, job_id, "extracting")
    known_values = {
        "emails": [e.value for e in deterministic.get("emails", [])],
        "phones": [p.raw for p in deterministic.get("phones", [])],
        "websites": [w.raw for w in deterministic.get("websites", [])],
    }
    known_values["layout_region_text"] = layout_text

    async def run_llm_extraction():
        return await asyncio.to_thread(extract_ambiguous_fields, combined_text, known_values)

    async def run_logo_extraction():
        if not images:
            return {}
        try:
            return await extract_logo_from_image_async(
                images[0],
                storage_uri=job_id,
                text_boxes=front_fields_bboxes,
                company_name=None,
            )
        except Exception as e:
            logger.error("Error extracting logo for job %s: %s", job_id, e)
            return {}

    extractor_used = "groq"
    gem_res = None
    if settings.EXTRACTOR_MODE == "gemini":
        gem_res = await extract_with_gemini(
            images, layout_text, combined_text, known_values, job_id=job_id
        )

    if gem_res is not None:
        llm_fields, logo_extraction_res = gem_res
        extractor_used = "gemini"
    else:
        llm_fields, logo_extraction_res = await asyncio.gather(
            run_llm_extraction(),
            run_logo_extraction(),
        )

    logo_result = logo_extraction_res.get("logo", {})
    logo_url = logo_result.get("logo_url")
    logo_storage_key = logo_result.get("storage_uri")

    # Merge deterministic & LLM fields and scrub cross-field duplicates
    merged = merge_and_deduplicate_contact_fields(deterministic, llm_fields)

    # 8. Build Draft Contact & Update MongoDB
    front_image_url = updated_front_url or data.get(
        "front_image_url") or source_info.get("front_image_url")
    front_image_storage_key = updated_front_key or data.get(
        "front_image_key") or source_info.get("front_image_storage_key")
    back_image_url = updated_back_url or data.get(
        "back_image_url") or source_info.get("back_image_url")
    back_image_storage_key = updated_back_key or data.get(
        "back_image_key") or source_info.get("back_image_storage_key")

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
            ocr_provider="cloud_vision",
            extractor_provider=extractor_used,
        ),
    )

    # Preserve intermediate data in job document for review and diagnostics
    intermediate_data = {
        "ocr_texts": ocr_texts,
        "combined_text": combined_text,
        "front_fields_bboxes": front_fields_bboxes,
        "back_fields_bboxes": back_fields_bboxes,
        "deterministic": {
            "emails": [e.model_dump() if hasattr(e, "model_dump") else str(e) for e in deterministic.get("emails", [])],
            "phones": [p.model_dump() if hasattr(p, "model_dump") else str(p) for p in deterministic.get("phones", [])],
            "websites": [w.model_dump() if hasattr(w, "model_dump") else str(w) for w in deterministic.get("websites", [])],
        },
    }

    field_warnings = judge_contact_fields(draft, llm_fields.get("warnings"))

    await job_repo.update_job_status(
        user_id,
        job_id,
        "review_required",
        {
            "draft_contact": draft.model_dump(),
            "intermediate_data": intermediate_data,
            "warnings": [w.model_dump() for w in field_warnings],
        }
    )

    logger.info(
        "✓ [Inngest] Job %s successfully processed and moved to 'review_required'.", job_id)
    return {"status": "review_required", "job_id": job_id}
