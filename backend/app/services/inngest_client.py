import inngest
import os

inngest_client = inngest.Inngest(
    app_id="vcard-cloud-vision",
    event_key=os.environ.get("INNGEST_EVENT_KEY", "local"),
    is_production=os.environ.get("ENVIRONMENT") == "production",
)
