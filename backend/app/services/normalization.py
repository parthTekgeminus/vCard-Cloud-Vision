import re
import unicodedata


def normalize_ocr_text(text: str) -> str:
    """
    Normalizes OCR text while preserving ALL Unicode scripts
    (English, Hindi, Marathi, Arabic, Urdu, Chinese, Japanese, Russian, etc.).
    Only strips non-printable control characters.
    """
    if not text:
        return text

    # 1. Normalize unicode composition (NFC)
    text = unicodedata.normalize("NFC", text)

    # 2. Strip only non-printable control characters (keep all letters, marks, numbers, punctuation, spaces)
    text = "".join(
        ch for ch in text if ch in "\n\t" or unicodedata.category(ch)[0] != "C"
    )

    # 3. Common split-character fixes (OCR sometimes reads 'Pvt' as 'P v t')
    text = re.sub(r"\bP\s+v\s+t\b", "Pvt", text, flags=re.IGNORECASE)
    text = re.sub(r"\bL\s+t\s+d\b", "Ltd", text, flags=re.IGNORECASE)
    text = re.sub(r"\bI\s+n\s+c\b", "Inc", text, flags=re.IGNORECASE)
    text = re.sub(r"\bL\s+L\s+P\b", "LLP", text, flags=re.IGNORECASE)

    # 4. Common OCR typo fixes for company suffixes
    text = re.sub(r"\bPvtltd\b", "Pvt Ltd", text, flags=re.IGNORECASE)
    text = re.sub(r"\bPrlvate\b", "Private", text, flags=re.IGNORECASE)
    text = re.sub(r"\bPriVate\b", "Private", text, flags=re.IGNORECASE)
    text = re.sub(r"\bLirnited\b", "Limited", text, flags=re.IGNORECASE)
    text = re.sub(r"\bLimlted\b", "Limited", text, flags=re.IGNORECASE)
    text = re.sub(r"\bTechnoiogies\b", "Technologies", text, flags=re.IGNORECASE)
    text = re.sub(r"\bTechnoIogies\b", "Technologies", text, flags=re.IGNORECASE)
    text = re.sub(r"\bSolutlons\b", "Solutions", text, flags=re.IGNORECASE)

    # 5. Collapse excessive whitespace while preserving newlines
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)

    return text.strip()
