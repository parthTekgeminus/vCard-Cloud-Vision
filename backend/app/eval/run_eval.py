# backend/eval/run_eval.py
from app.services import layout
import PIL.Image, io
import asyncio, json, re, sys, time, statistics
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.db import database  # not needed unless you hit Mongo; remove if unused
from app.services.vision_ocr import extract_text_from_image
from app.services.normalization import normalize_ocr_text
from app.services.parsers import run_deterministic_parsers
from app.services.extraction import extract_ambiguous_fields
from app.services.contact_dedup import merge_and_deduplicate_contact_fields
from app.services.layout import build_layout_text
from app.services.gemini_extractor import extract_with_gemini

CARDS = Path(__file__).parent / "cards"
LABELS = json.loads((Path(__file__).parent / "labels.json").read_text())
# labels.json: {"card1.jpg": {"name": "...", "company": "...", "phones": ["+91..."], "emails": ["..."]}}

def norm(s): return re.sub(r"\s+", " ", (s or "").strip().lower())

async def run_one(path, mode):
    img = path.read_bytes()
    t0 = time.perf_counter()
    text, bboxes = await asyncio.to_thread(extract_text_from_image, img)
    text = normalize_ocr_text(text)
    with PIL.Image.open(io.BytesIO(img)) as im:
        w, h = im.size
    layout = build_layout_text(bboxes, w, h, "FRONT")
    det = run_deterministic_parsers(text, {})
    known = {"emails": [e.value for e in det["emails"]],
             "phones": [p.raw for p in det["phones"]],
             "websites": [w.raw for w in det["websites"]]}

    if mode == "groq":    
        llm = await asyncio.to_thread(extract_ambiguous_fields, text, known)
    else:
        res = await extract_with_gemini([img], layout, text, known, job_id="eval", store_logo=False)
        llm = res[0] if res else extract_ambiguous_fields(text, known) # mirror prod fallback

    m = merge_and_deduplicate_contact_fields(det, llm)
    return {
        "name": m["person"].display_name, "company": m["organization"].name,
        "phones": [p.normalized for p in m["phones"]],
        "emails": [e.value for e in m["emails"]],
    }, time.perf_counter() - t0

async def main():
    hits = {"name": 0, "company": 0, "phones": 0, "emails": 0}
    times = []
    for fname, gold in LABELS.items():
        got, dt = await run_one(CARDS / fname)
        times.append(dt)
        hits["name"] += norm(got["name"]) == norm(gold["name"])
        hits["company"] += norm(got["company"]) == norm(gold["company"])
        hits["phones"] += set(got["phones"]) == set(gold["phones"])
        hits["emails"] += {norm(e) for e in got["emails"]} == {norm(e) for e in gold["emails"]}
    n = len(LABELS)
    for k, v in hits.items(): print(f"{k:8} {v/n:.1%}")
    print(f"p50 {statistics.median(times):.2f}s  p95 {sorted(times)[int(.95*(n-1))]:.2f}s")

asyncio.run(main())