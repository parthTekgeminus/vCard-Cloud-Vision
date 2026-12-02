"""Offline tests for the 2-Tier Hybrid Dynamic Validation Engine & LLM Self-Judge.

Run: python tests/selftest_field_judge.py
No network, database, or external API calls are used.
"""
import logging
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("GEMINI_API_KEY", "mock-gemini-key")
os.environ.setdefault("GROQ_API_KEY", "mock-groq-key")
os.environ.setdefault("AI_USAGE_LOGGING_ENABLED", "false")
os.environ.setdefault("LOGO_BUCKET_NAME", "")
os.environ.setdefault("ENVIRONMENT", "development")
logging.disable(logging.CRITICAL)

with patch("dotenv.load_dotenv", return_value=False):
    from pydantic import ValidationError
    from app.schemas.contact import (
        Address,
        ApproveRequest,
        ContactUpdate,
        DraftContact,
        Email,
        ExtraField,
        Organization,
        Person,
        Phone,
        Warning,
        Website,
        validate_email_address,
        validate_safe_text,
        validate_website_url,
    )
    from app.services import extraction
    from app.services.field_judge import (
        _judge_extra_field,
        judge_contact_fields,
        merge_warnings,
    )


class DynamicValidationAndJudgeTests(unittest.TestCase):
    def test_open_source_email_validator(self):
        self.assertEqual(
            validate_email_address("mailto:alex+sales@company.co.in"),
            "alex+sales@company.co.in",
        )
        self.assertEqual(
            validate_email_address("müller@example.de"),
            "müller@example.de",
        )
        for bad in (
            "alex@ company.com",
            "alexcompany.com",
            "alex@company",
            "a@b@company.com",
            "@company.com",
        ):
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    validate_email_address(bad)

    def test_stdlib_and_idna_website_validation(self):
        valid_urls = [
            "company.com",
            "https://shop.example.com:8443/team?ref=card#top",
            "münchen.de/kontakt",
            "सरकार.भारत",
        ]
        for url in valid_urls:
            with self.subTest(url=url):
                self.assertEqual(validate_website_url(url), url.strip())

        for bad in ("user@company.com", "localhost", "bad url.com", "example.123"):
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    validate_website_url(bad)

    def test_validate_safe_text_and_schema_enforcement(self):
        self.assertEqual(validate_safe_text("आशीष यादव", "Name"), "आशीष यादव")
        self.assertEqual(
            validate_safe_text("र्‍हस्व मराठी संस्था", "Department"),
            "र्‍हस्व मराठी संस्था",
        )
        self.assertEqual(
            validate_safe_text("Sales & R&D — West", "Department"),
            "Sales & R&D — West",
        )

        for bad in ("Bad\x00Name", "<script>alert(1)</script>"):
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    validate_safe_text(bad, "Name")

        # Marathi ZWJ (\u200d) must pass across ApproveRequest & ContactUpdate fields
        approved = ApproveRequest(
            contact=DraftContact(
                person=Person(display_name="र्‍हस्व कुलकर्णी"),
                organization=Organization(
                    name="र्‍हस्व मराठी संस्था",
                    job_title="संचालक & भागीदार",
                    department="विक्री विभाग",
                ),
                addresses=[Address(display_lines=["मुख्य रस्ता, पुणे"])],
                extra_fields={"tagline": ExtraField(value="सर्वोत्तम सेवा — २०२६")},
            )
        )
        self.assertEqual(approved.contact.person.display_name, "र्‍हस्व कुलकर्णी")

        with self.assertRaises(ValidationError):
            ApproveRequest(
                contact=DraftContact(
                    person=Person(display_name="Ok Name"),
                    organization=Organization(job_title="<script>evil()</script>"),
                )
            )

        with self.assertRaises(ValidationError):
            ContactUpdate(
                extra_fields={"note": ExtraField(value="<iframe src='x'>")}
            )

    def test_stdnum_checksums_and_dynamic_extra_fields(self):
        # Indian GSTIN & PAN checksum / entity-type verification via python-stdnum
        self.assertIsNone(_judge_extra_field("gst_number", "27AAPFU0939F1ZV"))
        w_gst = _judge_extra_field("gst_number", "27AAPFU0939F1Z0")
        self.assertIsNotNone(w_gst)
        self.assertEqual(w_gst.code, "INVALID_GSTIN")

        self.assertIsNone(_judge_extra_field("pan_number", "AAACP1234F"))
        w_pan = _judge_extra_field("pan_number", "AAAXP1234F")
        self.assertIsNotNone(w_pan)
        self.assertEqual(w_pan.code, "INVALID_PAN")

        # IBAN & EU VAT checksum verification
        self.assertIsNone(_judge_extra_field("iban", "DE89370400440532013000"))
        w_iban = _judge_extra_field("iban", "DE89370400440532013001")
        self.assertIsNotNone(w_iban)
        self.assertEqual(w_iban.code, "INVALID_IBAN")

        self.assertIsNone(_judge_extra_field("vat_number", "DE136695976"))
        w_vat = _judge_extra_field("vat_number", "DE136695975")
        self.assertIsNotNone(w_vat)
        self.assertEqual(w_vat.code, "INVALID_VAT")

        # UPI / VPA & dynamic contact fields
        self.assertIsNone(_judge_extra_field("upi_id", "rahul.verma@okaxis"))
        w_upi = _judge_extra_field("upi_id", "not-a-upi-handle")
        self.assertIsNotNone(w_upi)
        self.assertEqual(w_upi.code, "SUSPECT_UPI")

        w_email = _judge_extra_field("alternate_email", "not-an-email")
        self.assertIsNotNone(w_email)
        self.assertEqual(w_email.code, "INVALID_EXTRA_EMAIL")

        self.assertIsNone(_judge_extra_field("linkedin_profile", "https://linkedin.com/in/raj"))
        self.assertIsNone(_judge_extra_field("whatsapp_number", "9876543210"))
        # 15-digit UAE TRN under tax_id must NOT be misread as Indian GSTIN
        self.assertIsNone(_judge_extra_field("tax_id", "100234567800003"))
        # Must NOT match "vat" substring inside "private_note"
        self.assertIsNone(_judge_extra_field("private_note", "Prefers WhatsApp after 6 PM"))

    def test_cross_field_misplacement_and_swap_suggestion(self):
        swapped = DraftContact(
            person=Person(display_name="सागर फर्निचर"),
            organization=Organization(name="आशीष यादव"),
        )
        warnings = judge_contact_fields(swapped)
        swap_warnings = [w for w in warnings if w.code == "POSSIBLE_COMPANY_IN_NAME"]
        self.assertEqual(len(swap_warnings), 1)
        self.assertEqual(swap_warnings[0].field, "person.display_name")
        self.assertIsNotNone(swap_warnings[0].suggestion)
        self.assertEqual(swap_warnings[0].suggestion.action, "swap_person_company")

        misplaced = DraftContact(
            person=Person(display_name="info@acme.com"),
            organization=Organization(name="+91 98765 43210", job_title="https://acme.com"),
        )
        m_warnings = {w.field: w for w in judge_contact_fields(misplaced)}
        self.assertEqual(m_warnings["person.display_name"].code, "EMAIL_IN_TEXT_FIELD")
        self.assertEqual(m_warnings["person.display_name"].suggestion.target_field, "emails")
        self.assertEqual(m_warnings["organization.name"].code, "PHONE_IN_TEXT_FIELD")
        self.assertEqual(m_warnings["organization.name"].suggestion.target_field, "phones")
        self.assertEqual(m_warnings["organization.job_title"].code, "URL_IN_TEXT_FIELD")
        self.assertEqual(m_warnings["organization.job_title"].suggestion.target_field, "websites")

    def test_ocr_noise_density_vs_clean_indic_text(self):
        clean = DraftContact(
            person=Person(display_name="आशीष यादव"),
            organization=Organization(name="सर्वोदय सुपर बाज़ार", job_title="स्टोर प्रबंधक"),
            phones=[Phone(raw="+917982864089")],
        )
        self.assertEqual(judge_contact_fields(clean), [])

        noisy = DraftContact(
            organization=Organization(name="a#9@k$!%"),
        )
        warnings = judge_contact_fields(noisy)
        self.assertTrue(any(w.code == "SUSPECT_OCR_NOISE" for w in warnings))

    def test_phone_plausibility_is_soft_warning_only(self):
        draft = DraftContact(phones=[Phone(raw="+1 555 123 4567")])
        warnings = judge_contact_fields(draft)
        self.assertEqual(len(warnings), 1)
        self.assertEqual(warnings[0].code, "UNVERIFIED_PHONE_PATTERN")
        self.assertEqual(warnings[0].severity, "warning")

    def test_piggybacked_llm_judge_grounding_and_merge(self):
        # Omitting warnings keeps backwards compatibility
        minimal = extraction._ExtractionPayload.model_validate({})
        self.assertEqual(minimal.warnings, [])

        # Exact EC2 failure shapes: warnings missing 'field', string warnings, null warnings,
        # unknown keys, and invalid suggested_action must NEVER discard primary extraction data.
        malformed_payloads = [
            {
                "person": {"display_name": "Rajesh Sharma", "confidence": 0.9},
                "organization": {"name": "Sagar Furniture", "job_title": "Director", "confidence": 0.9},
                "warnings": [
                    {"code": "OCR_UNCLEAR", "message": "Blurry text", "suggested_value": None},
                    {"code": "OCR_UNCLEAR", "message": "Missing field", "extra_key": 123},
                ],
            },
            {
                "person": {"display_name": "Rajesh Sharma", "confidence": 0.9},
                "organization": {"name": "Sagar Furniture", "job_title": "Director", "confidence": 0.9},
                "warnings": ["OCR_UNCLEAR"],
            },
            {
                "person": {"display_name": "Rajesh Sharma", "confidence": 0.9},
                "organization": {"name": "Sagar Furniture", "job_title": "Director", "confidence": 0.9},
                "warnings": None,
            },
            {
                "person": {"display_name": "Rajesh Sharma", "confidence": 0.9},
                "organization": {"name": "Sagar Furniture", "job_title": "Director", "confidence": 0.9},
                "warnings": [
                    {
                        "field": "person.display_name",
                        "code": "POSSIBLE_FIELD_SWAP",
                        "message": "Check name",
                        "suggested_action": "unsupported_action",
                        "extra_unknown": True,
                    }
                ],
            },
        ]
        for mp in malformed_payloads:
            with self.subTest(warnings=mp["warnings"]):
                validated = extraction._ExtractionPayload.model_validate(mp).model_dump()
                self.assertEqual(validated["person"]["display_name"], "Rajesh Sharma")
                self.assertEqual(validated["organization"]["name"], "Sagar Furniture")
                if isinstance(mp["warnings"], list) and len(mp["warnings"]) == 1 and isinstance(mp["warnings"][0], dict):
                    self.assertEqual(len(validated["warnings"]), 1)
                    self.assertIsNone(validated["warnings"][0]["suggested_action"])
                else:
                    self.assertEqual(validated["warnings"], [])

        # Simulate end-to-end _call_llm receiving Attempt-1 EC2 response shape:
        # must succeed on attempt 1 (only 1 Groq call, zero retries) and keep extracted fields.
        import json
        from types import SimpleNamespace

        mock_create_calls = []

        def fake_create(**kwargs):
            mock_create_calls.append(kwargs)
            content = json.dumps({
                "person": {"display_name": "Rajesh Sharma", "confidence": 0.9},
                "organization": {"name": "Sagar Furniture", "job_title": "Director", "confidence": 0.9},
                "addresses": [],
                "emails": [],
                "websites": [],
                "extra_fields": {},
                "warnings": [
                    {"code": "OCR_UNCLEAR", "message": "Watermark slightly unclear", "suggested_value": None}
                ],
            })
            return SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(content=content))],
                usage=SimpleNamespace(prompt_tokens=10, completion_tokens=10, total_tokens=20),
            )

        fake_client = SimpleNamespace(
            chat=SimpleNamespace(completions=SimpleNamespace(create=fake_create))
        )
        with patch.object(extraction, "_client", return_value=fake_client):
            llm_out = extraction.extract_ambiguous_fields("Rajesh Sharma\nDirector\nSagar Furniture", {})
        self.assertEqual(len(mock_create_calls), 1)
        self.assertEqual(llm_out["person"].display_name, "Rajesh Sharma")
        self.assertEqual(llm_out["organization"].name, "Sagar Furniture")
        self.assertEqual(llm_out["organization"].job_title, "Director")

        raw_payload = extraction._ExtractionPayload.model_validate({
            "person": {"display_name": "Sagar Furniture", "confidence": 0.9},
            "organization": {"name": "Rajesh Sharma", "confidence": 0.9},
            "warnings": [
                {
                    "field": "person.display_name",
                    "code": "POSSIBLE_COMPANY_IN_NAME",
                    "message": "Person and Company may be swapped.",
                    "suggested_action": "swap_person_company",
                    "label": "Swap Name & Company",
                },
                {
                    "field": "organization.job_title",
                    "code": "OCR_TYPO",
                    "message": "Title text looks slightly garbled.",
                    "suggested_action": "replace_value",
                    "suggested_value": "Hallucinated CEO Title",
                    "label": "Use OCR value",
                },
                {"field": "extra_fields.k1", "message": "w3"},
                {"field": "extra_fields.k2", "message": "w4"},
                {"field": "extra_fields.k3", "message": "w5"},
                {"field": "extra_fields.k4", "message": "w6 exceeds cap"},
            ],
        }).model_dump()

        ocr_text = "Sagar Furniture\nRajesh Sharma\nDirector\n+91 9876543210"
        grounded = extraction.validate_against_ocr(raw_payload, ocr_text, {})
        # Capped at 5 warnings
        self.assertEqual(len(grounded["warnings"]), 5)
        # Hallucinated suggested_value is cleared along with replace_value action
        typo_w = [w for w in grounded["warnings"] if w["code"] == "OCR_TYPO"][0]
        self.assertIsNone(typo_w["suggested_value"])
        self.assertIsNone(typo_w["suggested_action"])

        parsed = extraction.parse_extraction_json(grounded)
        draft = DraftContact(
            person=parsed["person"],
            organization=parsed["organization"],
        )
        merged = judge_contact_fields(draft, parsed["warnings"])
        # (person.display_name, POSSIBLE_COMPANY_IN_NAME) appears once after merge
        swap_matches = [w for w in merged if w.field == "person.display_name" and w.code == "POSSIBLE_COMPANY_IN_NAME"]
        self.assertEqual(len(swap_matches), 1)
        # Deduplication helper preserves first entry for same (field, code)
        w1 = Warning(code="X", field="organization.name", message="first")
        w2 = Warning(code="X", field="organization.name", message="second")
        self.assertEqual(len(merge_warnings([w1], [w2])), 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
