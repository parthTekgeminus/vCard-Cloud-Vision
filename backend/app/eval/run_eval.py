# backend/app/eval/run_eval.py
import asyncio, io, json, re, statistics, sys, time
from pathlib import Path
import PIL.Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.services.vision_ocr import extract_ocr_with_languages
from app.services.extraction import extract_ambiguous_fields
from app.services.contact_dedup import merge_and_deduplicate_contact_fields
from app.services.layout import build_layout_text
from app.services.gemini_extractor import extract_with_gemini

CARDS = Path(__file__).parent / "cards"
LABELS = json.loads((Path(__file__).parent / "labels.json").read_text())
# labels.json: {"card1.jpg": {"name": "...", "company": "...", "phones": ["+91..."], "emails": ["..."]}}

def norm(s): return re.sub(r"\s+", " ", (s or "").strip().lower())

async def run_one(path, mode="gemini"):
    img = path.read_bytes()
    t0 = time.perf_counter()
    text, bboxes, langs = await asyncio.to_thread(extract_ocr_with_languages, img)
    with PIL.Image.open(io.BytesIO(img)) as im:
        w, h = im.size
    layout_text = build_layout_text(bboxes, w, h, "FRONT")
    context = {"layout_region_text": layout_text, "detected_languages": langs}

    if mode == "groq":
        llm = await asyncio.to_thread(extract_ambiguous_fields, text, context)
    else:
        res = await extract_with_gemini([img], layout_text, text, detected_languages=langs, job_id="eval")
        llm = res.fields if res is not None else await asyncio.to_thread(extract_ambiguous_fields, text, context)

    m = merge_and_deduplicate_contact_fields(llm)
    return {
        "name": m["person"].display_name,
        "company": m["organization"].name,
        "phones": [p.normalized or p.raw for p in m["phones"]],
        "emails": [e.value for e in m["emails"]],
    }, time.perf_counter() - t0

async def main():
    hits = {"name": 0, "company": 0, "phones": 0, "emails": 0}
    times = []
    mode = sys.argv[1] if len(sys.argv) > 1 else "gemini"
    for fname, gold in LABELS.items():
        got, dt = await run_one(CARDS / fname, mode)
        times.append(dt)
        hits["name"] += norm(got["name"]) == norm(gold["name"])
        hits["company"] += norm(got["company"]) == norm(gold["company"])
        hits["phones"] += set(got["phones"]) == set(gold["phones"])
        hits["emails"] += {norm(e) for e in got["emails"]} == {norm(e) for e in gold["emails"]}
    n = len(LABELS)
    for k, v in hits.items():
        print(f"{k:8} {v/n:.1%}")
    print(f"p50 {statistics.median(times):.2f}s  p95 {sorted(times)[int(.95*(n-1))]:.2f}s")

asyncio.run(main())