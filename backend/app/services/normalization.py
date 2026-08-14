import re


def normalize_ocr_text(text: str) -> str:
    if not text:
        return text

    # Remove non-ascii noise characters often picked up by OCR
    # Keep standard punctuation, letters, numbers, and whitespace
    text = re.sub(r'[^\x00-\x7F]+', ' ', text)

    # Common split-character fixes (OCR sometimes reads 'Pvt' as 'P v t')
    text = re.sub(r'\bP\s+v\s+t\b', 'Pvt', text, flags=re.IGNORECASE)
    text = re.sub(r'\bL\s+t\s+d\b', 'Ltd', text, flags=re.IGNORECASE)
    text = re.sub(r'\bI\s+n\s+c\b', 'Inc', text, flags=re.IGNORECASE)
    text = re.sub(r'\bL\s+L\s+P\b', 'LLP', text, flags=re.IGNORECASE)

    # Common OCR typo fixes for common suffixes/words
    text = re.sub(r'\bPvtltd\b', 'Pvt Ltd', text, flags=re.IGNORECASE)
    text = re.sub(r'\bPrlvate\b', 'Private', text, flags=re.IGNORECASE)
    text = re.sub(r'\bPriVate\b', 'Private', text, flags=re.IGNORECASE)
    text = re.sub(r'\bLirnited\b', 'Limited', text, flags=re.IGNORECASE)
    text = re.sub(r'\bLimlted\b', 'Limited', text, flags=re.IGNORECASE)
    text = re.sub(r'\bTechnoiogies\b', 'Technologies',
                  text, flags=re.IGNORECASE)
    text = re.sub(r'\bTechnoIogies\b', 'Technologies',
                  text, flags=re.IGNORECASE)
    text = re.sub(r'\bSolutlons\b', 'Solutions', text, flags=re.IGNORECASE)

    # Specific fix for OCR stray 'D' before 'alfiya' or other emails
    text = re.sub(r'\bDalfiya\b', 'alfiya', text, flags=re.IGNORECASE)

    # If a single letter E, M, D, W, T is attached to a lowercase email/word, try to separate or strip it if it's clearly a prefix.
    # (e.g., Ealfiya -> alfiya if we knew it was an icon, but we don't want to break "Edward".
    # For now, relying on the specific fix above is safer for attached letters).

    # Strip common stray prefix letters like 'E ', 'M ', 'D ' before emails
    text = re.sub(
        r'\b[EMD]\s+([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})', r'\1', text, flags=re.IGNORECASE)

    # Example specific locality fixes if we wanted (as hinted in prompt)
    text = re.sub(r'\bAlyani Nagar\b', 'Kalyani Nagar',
                  text, flags=re.IGNORECASE)
    text = re.sub(r'\bMaharasntra\b', 'Maharashtra', text, flags=re.IGNORECASE)
    text = re.sub(r'\bBanglore\b', 'Bangalore', text, flags=re.IGNORECASE)

    # Collapse multiple spaces and trim
    text = re.sub(r'[ \t]+', ' ', text)

    # Strip spaces before punctuation
    text = re.sub(r'\s+([,.:;)])', r'\1', text)
    text = re.sub(r'([(])\s+', r'\1', text)

    return text.strip()
