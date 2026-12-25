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
from app.services.vision_ocr import extract_ocr_with_languages
from app.services.layout import build_card_layout_text
from app.services.normalization import normalize_ocr_text
from app.services.parsers import run_deterministic_parsers
from app.services.contact_dedup import merge_and_deduplicate_contact_fields
from app.services.field_judge import judge_contact_fields
from app.services.gemini_extractor import extract_with_fallback
from app.services.validation import (
    validate_card_images_async,
    validate_is_card,
)
from app.services.storage_service import get_card_image_bytes, upload_card_image
from app.services.orientation import detect_text_orientation_from_vertices, rotate_image_to_upright, rotate_bboxes_to_upright
from app.schemas.contact import DraftContact, Source, ProcessingMeta

logger = logging.getLogger(__name__)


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

async def run_card_pipeline(
    user_id: str,
    job: dict,
    *,
    usage_source: str = "inngest",
    event_data: dict | None = None,
) -> dict:
    """
    Single shared card-processing pipeline used by both Inngest and POST /{job_id}/scan.
    Runs Cloud Vision OCR once (cached across retries), auto-orients images upright,
    and executes a single multimodal Gemini call for validation + extraction + logo bbox
    (falling back to Groq text extraction + validation on Gemini failure).
    """
    data = event_data or {}
    job_id = job["job_id"]
    side_labels = ["front", "back"]

    set_usage_context(user_id=user_id, job_id=job_id, source=usage_source)

    if job.get("status") in ("review_required", "completed", "approved"):
        logger.info("Job %s is already in '%s' status. Skipping execution.",
                    job_id, job.get("status"))
        return {"status": job.get("status"), "job_id": job_id, "skipped": True}

    logger.info(
        "▶ [%s] Starting single-call card pipeline for job %s (user %s)",
        usage_source, job_id, user_id,
    )
    await job_repo.update_job_status(user_id, job_id, "quality_check")

    source_info = (job.get("draft_contact") or {}).get("source") or {}
    cached = job.get("intermediate_data") or {}

    front_key = (
        cached.get("front_image_storage_key")
        or data.get("front_image_key")
        or source_info.get("front_image_storage_key")
    )
    front_url = (
        cached.get("front_image_url")
        or data.get("front_image_url")
        or source_info.get("front_image_url")
    )
    back_key = (
        cached.get("back_image_storage_key")
        or data.get("back_image_key")
        or source_info.get("back_image_storage_key")
    )
    back_url = (
        cached.get("back_image_url")
        or data.get("back_image_url")
        or source_info.get("back_image_url")
    )

    front_ref = front_key or front_url
    back_ref = back_key or back_url
    if not front_ref:
        logger.warning("Job %s failed: missing front image reference", job_id)
        await job_repo.update_job_status(
            user_id, job_id, "failed",
            {"error": "missing_image", "warnings": [
                {"code": "NO_IMAGE", "field": "image", "message": "No card image available."}]},
        )
        return {"status": "failed", "reason": "missing_image", "job_id": job_id}

    refs = [front_ref] + ([back_ref] if back_ref else [])
    try:
        images = list(await asyncio.gather(*(get_card_image_bytes(r) for r in refs)))
    except Exception as exc:
        logger.error("Failed to load image bytes for job %s: %s", job_id, exc)
        raise

    cached_ocr = cached.get("ocr_texts")
    use_cached_ocr = (
        isinstance(cached_ocr, list)
        and len(cached_ocr) == len(images)
        and cached.get("front_fields_bboxes") is not None
        and cached.get("ocr_source_refs") == refs
    )

    # 1. Pre-OCR local check + single combined Gemini visual validation (fast reject, 0 Vision cost)
    if not use_cached_ocr:
        val_res = await validate_card_images_async(images)
        if not val_res["valid"]:
            logger.warning(
                "Job %s rejected before OCR: code=%s status=%s reason=%r",
                job_id, val_res["error_code"],
                val_res["validation_status"], val_res.get("reason"),
            )
            await job_repo.update_job_status(
                user_id,
                job_id,
                "failed",
                {
                    "error": val_res["validation_status"],
                    "warnings": [{
                        "code": val_res["error_code"] or "VALIDATION_FAILED",
                        "field": "image",
                        "message": val_res["message"],
                    }],
                },
            )
            return {
                "status": "failed",
                "reason": val_res["validation_status"],
                "error_code": val_res["error_code"],
                "job_id": job_id,
            }

    # 2. Cloud Vision OCR (reuses cached OCR on retries when image refs match)
    if use_cached_ocr:
        logger.info("Reusing cached Cloud Vision OCR for job %s (skipping re-bill)", job_id)
        ocr_texts = list(cached_ocr)
        front_fields_bboxes = list(cached.get("front_fields_bboxes") or [])
        back_fields_bboxes = list(cached.get("back_fields_bboxes") or [])
        detected_languages = list(cached.get("detected_languages") or [])
    else:
        await job_repo.update_job_status(user_id, job_id, "ocr_processing")
        ocr_results = await asyncio.gather(*[
            asyncio.to_thread(extract_ocr_with_languages, b) for b in images
        ])

        normalized_images: list[bytes] = []
        ocr_texts = []
        front_fields_bboxes = []
        back_fields_bboxes = []
        detected_languages: list[str] = []
        cache_ok = True

        for idx, (text, fields_bboxes, langs) in enumerate(ocr_results):
            detected_languages.extend(langs)

            b = images[idx]
            side = "front" if idx == 0 else "back"

            orientation_angle = detect_text_orientation_from_vertices(fields_bboxes)
            if orientation_angle != 0:
                logger.info(
                    "📐 Card %s side detected at %d° rotation. Auto-orienting to upright 0°...",
                    side, orientation_angle,
                )
                upright_bytes, rotated = rotate_image_to_upright(b, orientation_angle)
                if rotated:
                    with PIL.Image.open(io.BytesIO(b)) as _im:
                        orig_w, orig_h = _im.size
                    fields_bboxes = rotate_bboxes_to_upright(
                        fields_bboxes, orientation_angle, orig_w, orig_h)
                    b = upright_bytes
                    try:
                        reup = await asyncio.to_thread(
                            upload_card_image, upright_bytes, job_id, side=side
                        )
                        if side == "front":
                            front_key = reup.get("front_image_storage_key") or front_key
                            front_url = reup.get("front_image_url") or front_url
                        else:
                            back_key = reup.get("back_image_storage_key") or back_key
                            back_url = reup.get("back_image_url") or back_url
                    except Exception as up_err:
                        cache_ok = False
                        logger.warning(
                            "Failed to re-upload auto-oriented card image for job %s (%s): %s",
                            job_id, side, up_err,
                        )

            normalized_images.append(b)
            ocr_texts.append(text)
            if idx == 0:
                front_fields_bboxes = fields_bboxes
            elif idx == 1:
                back_fields_bboxes = fields_bboxes

        images = normalized_images
        detected_languages = list(dict.fromkeys(detected_languages))
        logger.info("OCR complete for job %s (detected_languages=%s)", job_id, detected_languages)

    if not any((t or "").strip() for t in ocr_texts):
        logger.warning(
            "Job %s rejected after OCR: no readable text detected on %d image(s) (skipping LLM)",
            job_id, len(ocr_texts),
        )
        await job_repo.update_job_status(
            user_id,
            job_id,
            "failed",
            {
                "error": "not_a_card",
                "warnings": [{
                    "code": "NOT_A_CARD",
                    "field": "image",
                    "message": "Please upload a valid card image.",
                }],
            },
        )
        return {
            "status": "failed",
            "reason": "not_a_card",
            "error_code": "NOT_A_CARD",
            "job_id": job_id
        }

    layout_text = build_card_layout_text(images, front_fields_bboxes, back_fields_bboxes)
    if len(ocr_texts) == 2:
        combined_text = f"[FRONT SIDE]\n{ocr_texts[0]}\n\n[BACK SIDE]\n{ocr_texts[1]}"
    else:
        combined_text = ocr_texts[0]
    combined_text = normalize_ocr_text(combined_text)

    # 3. Deterministic Parsing + Persist OCR BEFORE calling the LLM
    deterministic = run_deterministic_parsers(combined_text, {})
    final_front_ref = front_key or front_url
    final_back_ref = back_key or back_url
    final_refs = [final_front_ref] + ([final_back_ref] if final_back_ref else [])

    intermediate_data = {
        "detected_languages": detected_languages,
        "ocr_texts": ocr_texts,
        "combined_text": combined_text,
        "front_fields_bboxes": front_fields_bboxes,
        "back_fields_bboxes": back_fields_bboxes,
        "front_image_url": front_url,
        "front_image_storage_key": front_key,
        "back_image_url": back_url,
        "back_image_storage_key": back_key,
        "ocr_source_refs": final_refs if (use_cached_ocr or cache_ok) else None,
        "deterministic": {
            "emails": [e.model_dump() if hasattr(e, "model_dump") else str(e) for e in deterministic.get("emails", [])],
            "phones": [p.model_dump() if hasattr(p, "model_dump") else str(p) for p in deterministic.get("phones", [])],
            "websites": [w.model_dump() if hasattr(w, "model_dump") else str(w) for w in deterministic.get("websites", [])],
        },
    }
    await job_repo.update_job_status(
        user_id, job_id, "extracting", {"intermediate_data": intermediate_data}
    )

    # 4. Single-call Gemini (validate + extract + logo bbox), with Groq fallback
    known_values = {
        "emails": [e.value for e in deterministic.get("emails", [])],
        "phones": [p.raw for p in deterministic.get("phones", [])],
        "websites": [w.raw for w in deterministic.get("websites", [])],
        "layout_region_text": layout_text,
    }
    llm_fields, logo_extraction_res, extractor_used, verdict = await extract_with_fallback(
        images,
        layout_text,
        combined_text,
        known_values,
        job_id=job_id,
        front_bboxes=front_fields_bboxes,
    )

    if not verdict["valid"]:
        logger.warning(
            "Job %s rejected by %s: code=%s status=%s reason=%r",
            job_id, extractor_used, verdict["error_code"],
            verdict["validation_status"], verdict.get("reason"),
        )
        await job_repo.update_job_status(
            user_id, job_id, "failed",
            {
                "error": verdict["validation_status"],
                "warnings": [{
                    "code": verdict["error_code"] or "VALIDATION_FAILED",
                    "field": "image",
                    "message": verdict["message"],
                }],
            },
        )
        return {
            "status": "failed",
            "reason": verdict["validation_status"],
            "error_code": verdict["error_code"],
            "job_id": job_id,
        }

    # Extra OCR heuristic guard only when Gemini failed and we ran text-only Groq fallback
    if extractor_used == "groq":
        card_check = validate_is_card(
            ocr_text=combined_text,
            deterministic_results=deterministic,
            card_detected=True,
            card_detector_active=False,
        )
        if not card_check["is_card"]:
            logger.warning(
                "Job %s rejected by post-OCR heuristic (groq fallback): %s",
                job_id, card_check["reason"],
            )
            await job_repo.update_job_status(
                user_id, job_id, "failed",
                {
                    "error": "not_a_card",
                    "warnings": [{"code": "NOT_A_CARD", "field": "image", "message": card_check["reason"]}],
                },
            )
            return {"status": "failed", "reason": "not_a_card", "job_id": job_id}

    logo_result = logo_extraction_res.get("logo", {})
    logo_url = logo_result.get("logo_url")
    logo_storage_key = logo_result.get("storage_uri")

    merged = merge_and_deduplicate_contact_fields(deterministic, llm_fields)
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
            front_image_url=front_url,
            front_image_storage_key=front_key,
            back_image_url=back_url,
            back_image_storage_key=back_key,
            bounding_boxes=front_fields_bboxes,
            back_bounding_boxes=back_fields_bboxes,
        ),
        processing=ProcessingMeta(
            ocr_provider="cloud_vision",
            extractor_provider=extractor_used,
        ),
    )

    field_warnings = judge_contact_fields(draft, llm_fields.get("warnings"))
    await job_repo.update_job_status(
        user_id,
        job_id,
        "review_required",
        {
            "draft_contact": draft.model_dump(),
            "intermediate_data": intermediate_data,
            "warnings": [w.model_dump() for w in field_warnings],
        },
    )

    logger.info(
        "✓ [%s] Job %s processed via %s and moved to 'review_required'.",
        usage_source, job_id, extractor_used,
    )
    return {"status": "review_required", "job_id": job_id}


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
    """Durable, retryable Inngest wrapper around run_card_pipeline."""
    data = ctx.event.data or {}
    job_id = data.get("job_id")
    user_id = data.get("user_id")

    if not job_id or not user_id:
        raise inngest.NonRetriableError(
            "Missing job_id or user_id in event payload")

    job = await job_repo.get_job(user_id, job_id)
    if not job:
        raise inngest.NonRetriableError(f"Job {job_id} not found in database")

    result = await run_card_pipeline(
        user_id, job, usage_source="inngest", event_data=data
    )
    if result.get("reason") == "missing_image":
        raise inngest.NonRetriableError(
            f"No image reference found for job {job_id}")
    return result