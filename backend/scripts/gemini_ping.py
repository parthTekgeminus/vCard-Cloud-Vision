import asyncio, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import PIL.Image
from google.genai import types
from app.core.config import settings
from app.services.validation import get_genai_client

async def timed(label, **kw):
    t0 = time.perf_counter()
    try:
        r = await asyncio.wait_for(
            get_genai_client().aio.models.generate_content(
                model=settings.GEMINI_LOGO_MODEL, **kw), 30)
        print(f"{label}: {time.perf_counter()-t0:.2f}s  ok  {r.text[:40]!r}")
    except Exception as e:
        print(f"{label}: {time.perf_counter()-t0:.2f}s  {type(e).__name__}: {e}")

async def main():
    print("model:", settings.GEMINI_LOGO_MODEL)
    cfg = types.GenerateContentConfig(max_output_tokens=20)
    for i in range(3):
        await timed(f"text {i}", contents=["Reply with: ok"], config=cfg)
    img = PIL.Image.new("RGB", (1024, 640), "white")
    for i in range(3):
        await timed(f"image {i}", contents=[img, "What is this? One word."], config=cfg)

asyncio.run(main())