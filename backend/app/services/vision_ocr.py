import logging
from google.cloud import vision

logger = logging.getLogger(__name__)


def extract_text_from_image(image_bytes: bytes) -> tuple[str, list[dict]]:
    """
    Uses Google Cloud Vision API (document_text_detection and logo_detection) to extract text and logos.
    Returns a tuple of (full_text, fields_bboxes) where fields_bboxes contains dictionaries
    with 'vertices', 'confidence', and 'type' keys.
    """
    try:
        client = vision.ImageAnnotatorClient()
        image = vision.Image(content=image_bytes)

        # We can perform multiple features in a single annotate_image request to save network calls
        request = vision.AnnotateImageRequest(
            image=image,
            features=[
                vision.Feature(
                    type_=vision.Feature.Type.DOCUMENT_TEXT_DETECTION),
                vision.Feature(type_=vision.Feature.Type.LOGO_DETECTION),
            ]
        )
        response = client.annotate_image(request)

        if response.error.message:
            raise Exception(f"Vision API error: {response.error.message}")

        text = ""
        fields_bboxes = []

        if response.full_text_annotation:
            text = response.full_text_annotation.text
            for page in response.full_text_annotation.pages:
                for block in page.blocks:
                    for paragraph in block.paragraphs:
                        for word in paragraph.words:
                            box = [(vertex.x, vertex.y)
                                   for vertex in word.bounding_box.vertices]
                            if len(box) >= 3:
                                word_text = "".join(
                                    [symbol.text for symbol in getattr(word, "symbols", [])])
                                fields_bboxes.append({
                                    "vertices": box,
                                    "confidence": getattr(word, "confidence", 1.0),
                                    "type": "text",
                                    "text": word_text
                                })

        for logo in response.logo_annotations:
            box = [(vertex.x, vertex.y)
                   for vertex in logo.bounding_poly.vertices]
            if len(box) >= 3:
                fields_bboxes.append({
                    "vertices": box,
                    "confidence": logo.score,
                    "type": "logo"
                })

        return text, fields_bboxes
    except Exception as e:
        logger.error("Error during Cloud Vision OCR: %s", e)
        raise
