"""One live Groq extraction call: prints effort, latency, token usage and the result.

Run from backend/:  python scripts/check_groq_reasoning.py
"""
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.config import settings
from app.services import extraction

SAMPLE = """Sandeep G. Dutta
General Manager
Sunshine Hospitality Private Limited
+91 89056 18706
sandeep.dutta@sunshinechennai.example
Flat No. 23, Kesari Market, Old Highway, Old City, Chennai - 600069"""

completions = extraction._client().chat.completions
real_create = completions.create
seen = {}

def spy(**kwargs):
    start = time.perf_counter()
    response = real_create(**kwargs)
    seen.update(ms=(time.perf_counter() - start) * 1000,
                usage=response.usage, effort=kwargs.get("reasoning_effort"))
    return response

completions.create = spy
result = extraction._call_llm(SAMPLE, {})
print("setting      :", repr(settings.GROQ_REASONING_EFFORT))
print("sent effort  :", seen.get("effort"))
print("latency ms   :", round(seen.get("ms", 0)))
print("usage        :", seen.get("usage"))
print("person       :", (result or {}).get("person"))
print("organization :", (result or {}).get("organization"))