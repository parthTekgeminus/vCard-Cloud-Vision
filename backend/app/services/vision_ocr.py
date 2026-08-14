import logging
from google.cloud import vision

logger = logging.getLogger(__name__)


def extract_text_from_image(image_bytes: bytes) -> tuple[str, list[list[tuple[int, int]]]]:
    """
    Uses Google Cloud Vision API (document_text_detection) to extract text from an image.
    Returns a tuple of (full_text, text_boxes).
    """
    try:
        client = vision.ImageAnnotatorClient()
        image = vision.Image(content=image_bytes)

        response = client.document_text_detection(image=image)

        if response.error.message:
            raise Exception(f"Vision API error: {response.error.message}")

        text = ""
        text_boxes = []

        if response.full_text_annotation:
            text = response.full_text_annotation.text
            for page in response.full_text_annotation.pages:
                for block in page.blocks:
                    for paragraph in block.paragraphs:
                        for word in paragraph.words:
                            box = [(vertex.x, vertex.y) for vertex in word.bounding_box.vertices]
                            if len(box) >= 3: # Must be a valid polygon
                                text_boxes.append(box)

        return text, text_boxes
    except Exception as e:
        logger.error("Error during Cloud Vision OCR: %s", e)
        raise
