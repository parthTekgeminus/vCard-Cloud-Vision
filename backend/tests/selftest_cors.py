"""
CORS policy checks.

Until 2026-09-07 this API combined `allow_origin_regex=r"^https?://.*"` with
`allow_credentials=True`. The regex matched every origin, making the explicit
allow-list dead code, and the auth cookie is SameSite=None with a 365-day
lifetime -- so a browser sends it cross-site and any website a logged-in user
visited could read their contacts.

These assert the policy directly, because that mistake is invisible in review:
the allow-list sitting above the regex looks careful and correct.

    cd backend && python tests/selftest_cors.py
"""

import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("MONGODB_URI", "mongodb://localhost:27017")

_passed, _failed = 0, []


def check(label, ok):
    global _passed
    if ok:
        _passed += 1
        print(f"  ok    {label}")
    else:
        _failed.append(label)
        print(f"  FAIL  {label}")


def run_for(environment: str):
    os.environ["ENVIRONMENT"] = environment
    os.environ["CORS_ALLOWED_ORIGINS"] = ""

    from app.core import config
    config.settings.ENVIRONMENT = environment
    config.settings.CORS_ALLOWED_ORIGINS = ""

    import app.main as m
    from starlette.testclient import TestClient

    # Each environment runs in a fresh process so app.main builds its actual
    # middleware with that environment, rather than reusing production's app.
    allowed = config.cors_allowed_origins()
    client = TestClient(m.app)

    def preflight(origin):
        r = client.options("/api/v1/contacts", headers={
            "Origin": origin,
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "authorization,content-type",
        })
        return r.headers.get("access-control-allow-origin")

    return allowed, preflight


def main(environment: str):
    import logging
    logging.disable(logging.INFO)

    allowed, preflight = run_for(environment)
    print(f"\n{environment}:")

    check("the allowed list includes the production frontend",
          "https://bizscan.jsgbiznetwork.com" in allowed)
    check("the allowed list includes the community test frontend",
          "https://test.jsgbiznetwork.com" in allowed)
    check("the allowed list includes the community production frontend",
          "https://jsgbiznetwork.com" in allowed)
    localhost = "http://localhost:5173"
    check("localhost follows the environment policy",
          (localhost in allowed) == (environment != "production"))
    check("middleware enforces the localhost policy",
          preflight(localhost) == (localhost if environment != "production" else None))
    check("no wildcard or regex in the allowed list",
          not any("*" in o for o in allowed))

    # The app object was built at import with whatever ENVIRONMENT was set then,
    # so these exercise the middleware as actually configured.
    check("an arbitrary origin is refused",
          preflight("https://evil-example.com") is None)
    check("a lookalike suffix domain is refused",
          preflight("https://bizscan.jsgbiznetwork.com.evil.com") is None)
    check("a lookalike prefix domain is refused",
          preflight("https://evil-bizscan.jsgbiznetwork.com") is None)
    check("an unlisted LAN origin is refused",
          preflight("http://192.168.1.123:5173") is None)
    check("an opaque origin is refused",
          preflight("null") is None)
    check("the production frontend is allowed",
          preflight("https://bizscan.jsgbiznetwork.com") == "https://bizscan.jsgbiznetwork.com")
    check("the staging frontend is allowed",
          preflight("https://bizscan-test.jsgbiznetwork.com") == "https://bizscan-test.jsgbiznetwork.com")
    check("the community test frontend is allowed",
          preflight("https://test.jsgbiznetwork.com") == "https://test.jsgbiznetwork.com")
    check("the community production frontend is allowed",
          preflight("https://jsgbiznetwork.com") == "https://jsgbiznetwork.com")

    from app.core import config
    config.settings.CORS_ALLOWED_ORIGINS = "https://example.org, https://two.example"
    check("CORS_ALLOWED_ORIGINS overrides the defaults",
          config.cors_allowed_origins() == ["https://example.org", "https://two.example"])

    print(f"\n{_passed} checks passed, {len(_failed)} failed")
    for f in _failed:
        print(f"  FAILED: {f}")
    return 1 if _failed else 0


if __name__ == "__main__":
    if len(sys.argv) == 2:
        sys.exit(main(sys.argv[1]))
    results = [subprocess.run([sys.executable, __file__, environment]).returncode
               for environment in ("production", "test", "development")]
    sys.exit(1 if any(results) else 0)
