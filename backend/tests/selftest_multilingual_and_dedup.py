"""Offline tests for multilingual Unicode validation and cross-field deduplication.

Run: python tests/selftest_multilingual_and_dedup.py
No network, database, or external API calls are used.
"""
import logging
import os
from pathlib import Path
import sys
import unittest
import unicodedata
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
        Contact,
        ContactUpdate,
        DraftContact,
        Email,
        ExtraField,
        Organization,
        Person,
        Phone,
        Website,
        validate_company_name,
        validate_phone_number,
    )
    from app.services.contact_dedup import merge_and_deduplicate_contact_fields
    from app.services import extraction, parsers


class MultilingualValidationTests(unittest.TestCase):
    def test_company_name_allows_hindi_marathi_and_indic_scripts(self):
        valid_names = [
            "सर्वोदय सुपर बाज़ार",  # Hindi with virama, matras, and nukta
            "सर्वोदय सुपर बाजार",
            "श्री गणेश फर्निचर & एंटरप्रायजेस",
            "र्‍हस्व मराठी संस्था",  # Marathi eyelash-ra with ZWJ (\u200d)
            "સર્વોદય સુપર બજાર",  # Gujarati
            "தமிழ்நாடு வர்த்தக நிறுவனம்",  # Tamil
            "సర్వోదయ సూపర్ బజార్",  # Telugu
            "ಸರ್ವೋದಯ ಸೂಪರ್ ಬಜಾರ್",  # Kannada
            "സർവോദയ സൂപ്പർ ബസാർ",  # Malayalam
            "সর্বোদয় সুপার বাজার",  # Bengali
            "ਸਰਵੋਦਯ ਸੁਪਰ ਬਾਜ਼ਾਰ",  # Punjabi / Gurmukhi
            "شركة الأمل للتجارة",  # Arabic
            "سروودیہ سپر بازار",  # Urdu
            "東京商事株式会社",  # Japanese
            unicodedata.normalize("NFD", "Café & Crème Brûlée"),  # Decomposed Latin diacritics
        ]
        for name in valid_names:
            with self.subTest(name=name):
                self.assertEqual(validate_company_name(name), name.strip())

    def test_company_name_still_rejects_invalid_symbols_and_marks_only(self):
        invalid_names = [
            "Acme@@@Corp",
            "Shop$$$123",
            "Test<script>",
            "!!!###",
            "\u094d\u093e\u094b",  # combining marks without base letters
        ]
        for name in invalid_names:
            with self.subTest(name=name):
                with self.assertRaises(ValueError):
                    validate_company_name(name)

    def test_phone_validation_rejects_indic_letters(self):
        with self.assertRaises(ValueError):
            validate_phone_number("मोबाइल 7982864089")
        self.assertEqual(validate_phone_number("+91 79828 64089"), "+91 79828 64089")

    def test_unicode_evidence_and_company_indicator_preserve_matras(self):
        norm = extraction._normalize_for_evidence("सर्वोदय सुपर बाज़ार")
        self.assertEqual(norm, "सर्वोदय सुपर बाज़ार")
        self.assertTrue(extraction._is_company_name("श्री गणेश फर्निचर"))
        self.assertFalse(extraction._is_company_name("आशीष यादव"))

    def test_approve_and_update_models_accept_hindi_company(self):
        draft = DraftContact(
            person=Person(display_name="आशीष यादव"),
            organization=Organization(name="सर्वोदय सुपर बाज़ार", job_title="स्टोर प्रबंधक"),
            phones=[Phone(raw="+917982864089", normalized="+917982864089")],
        )
        req = ApproveRequest(contact=draft)
        self.assertEqual(req.contact.organization.name, "सर्वोदय सुपर बाज़ार")

        upd = ContactUpdate(organization=Organization(name="सर्वोदय सुपर बाज़ार"))
        self.assertEqual(upd.organization.name, "सर्वोदय सुपर बाज़ार")


class DeduplicationTests(unittest.TestCase):
    def test_parsers_ignore_numeric_email_local_parts_and_urls(self):
        text = (
            "Mob: +91 79828 64089\n"
            "Alt: 07982864089\n"
            "Email: 9820123456@gmail.com\n"
            "WhatsApp: https://wa.me/919820123456\n"
            "Web: www.sarvodaya.in\n"
            "https://sarvodaya.in/\n"
        )
        parsed = parsers.run_deterministic_parsers(text)
        self.assertEqual(len(parsed["phones"]), 1)
        self.assertEqual(parsed["phones"][0].normalized, "+917982864089")
        self.assertEqual([e.value for e in parsed["emails"]], ["9820123456@gmail.com"])
        # sarvodaya.in and www.sarvodaya.in collapse; wa.me stays as a distinct URL
        urls = [w.raw for w in parsed["websites"]]
        self.assertEqual(len(urls), 2)

    def test_parsers_normalize_devanagari_digits_in_phones(self):
        parsed = parsers.extract_phones("मो.: +९१ ७९८२८६४०८९")
        self.assertEqual(len(parsed), 1)
        self.assertEqual(parsed[0].normalized, "+917982864089")
        self.assertEqual(validate_phone_number(parsed[0].raw), parsed[0].raw)

    def test_cross_field_scrubber_removes_duplicate_phones_emails_and_websites(self):
        deterministic = {
            "phones": [
                Phone(raw="+91 79828 64089", normalized="+917982864089", source="deterministic"),
                Phone(raw="7982864089", normalized=None, source="deterministic"),
            ],
            "emails": [
                Email(value="sales@sarvodaya.in", source="deterministic"),
            ],
            "websites": [
                Website(raw="www.sarvodaya.in", normalized="https://www.sarvodaya.in", source="deterministic"),
            ],
        }
        llm_fields = {
            "person": Person(display_name="आशीष यादव", source="llm"),
            "organization": Organization(
                name="सर्वोदय सुपर बाज़ार",
                department="sales@sarvodaya.in",  # accidentally leaked email
                source="llm",
            ),
            "emails": [
                Email(value="Sales@Sarvodaya.in", source="llm"),
                Email(value="mailto:owner@sarvodaya.in", source="llm"),
            ],
            "websites": [
                Website(raw="https://sarvodaya.in/", normalized="https://sarvodaya.in/", source="llm"),
                Website(raw="sarvodaya.in", normalized="https://sarvodaya.in", source="llm"),
            ],
            "addresses": [
                Address(
                    display_lines=[
                        "12 MG Road, Pune 411001",
                        "Mob: 7982864089",
                        "Email: sales@sarvodaya.in",
                    ],
                    locality="Pune",
                    source="llm",
                )
            ],
            "extra_fields": {
                "whatsapp": ExtraField(value="WhatsApp: +91 7982864089", source="llm"),
                "alternate_contact": ExtraField(value="7982864089", source="llm"),
                "email": ExtraField(value="sales@sarvodaya.in", source="llm"),
                "alternate_email": ExtraField(value="support@sarvodaya.in", source="llm"),
                "payment_info": ExtraField(value="UPI: 7982864089@ybl | GPay: 7982864089", source="llm"),
                "tagline": ExtraField(value="शुद्ध एवं ताज़ा सामान", source="llm"),
            },
        }

        merged = merge_and_deduplicate_contact_fields(deterministic, llm_fields)
        self.assertEqual([p.normalized for p in merged["phones"]], ["+917982864089"])
        self.assertEqual(
            [e.value for e in merged["emails"]],
            ["sales@sarvodaya.in", "owner@sarvodaya.in", "support@sarvodaya.in"],
        )
        self.assertEqual(len(merged["websites"]), 1)
        self.assertIsNone(merged["organization"].department)
        self.assertEqual(merged["addresses"][0].display_lines, ["12 MG Road, Pune 411001"])
        self.assertEqual(set(merged["extra_fields"].keys()), {"payment_info", "tagline"})
        self.assertEqual(merged["extra_fields"]["payment_info"].value, "UPI: 7982864089@ybl")
        self.assertEqual(merged["extra_fields"]["tagline"].value, "शुद्ध एवं ताज़ा सामान")

    def test_distinct_country_e164_numbers_sharing_last10_are_preserved(self):
        req = ApproveRequest(
            contact=DraftContact(
                phones=[
                    Phone(raw="+1 555 123 4567", normalized="+15551234567"),
                    Phone(raw="+44 555 123 4567", normalized="+445551234567"),
                    Phone(raw="7982864089"),
                    Phone(raw="+91 79828 64089"),
                ],
                emails=[
                    Email(value="Info@Acme.com"),
                    Email(value="mailto:info@acme.com"),
                ],
            )
        )
        self.assertEqual(len(req.contact.phones), 3)
        self.assertEqual([e.value for e in req.contact.emails], ["Info@Acme.com"])

    def test_contact_read_and_update_models_deduplicate_legacy_rows(self):
        c = Contact(
            contact_id="c1",
            phones=[Phone(raw="+917982864089", normalized="+917982864089"), Phone(raw="7982864089")],
            emails=[Email(value="a@b.com"), Email(value="A@B.COM")],
            websites=[Website(raw="www.a.com"), Website(raw="https://a.com/")],
        )
        self.assertEqual(len(c.phones), 1)
        self.assertEqual(len(c.emails), 1)
        self.assertEqual(len(c.websites), 1)

        with self.assertRaises(ValidationError):
            ContactUpdate(organization=Organization(name="Bad@@@Name"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
