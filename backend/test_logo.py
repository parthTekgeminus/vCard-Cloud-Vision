import cv2
import numpy as np
import base64
from google.cloud import vision

def extract_logo_from_image(image_path: str):
    with open(image_path, "rb") as f:
        image_bytes = f.read()
        
    client = vision.ImageAnnotatorClient()
    image = vision.Image(content=image_bytes)

    # 1. Get text bounding boxes using Cloud Vision
    response = client.text_detection(image=image)
    if response.error.message:
        print("Vision API text detection error:", response.error.message)
        return None

    text_annotations = response.text_annotations
    text_rects = []
    if len(text_annotations) > 1:
        for annotation in text_annotations[1:]:
            vertices = annotation.bounding_poly.vertices
            xs = [v.x for v in vertices]
            ys = [v.y for v in vertices]
            x_min, x_max = min(xs), max(xs)
            y_min, y_max = min(ys), max(ys)
            text_rects.append((x_min, y_min, x_max - x_min, y_max - y_min)) # x, y, w, h

    # 2. Process image with OpenCV
    np_arr = np.frombuffer(image_bytes, np.uint8)
    img = cv2.imdecode(np_arr, cv2.IMREAD_COLOR)
    if img is None:
        return None
    
    height, width = img.shape[:2]
    print(f"Image dimensions: {width}x{height}")
    
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    blurred = cv2.GaussianBlur(gray, (5, 5), 0)
    edges = cv2.Canny(blurred, 50, 150)
    
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (10, 10))
    dilated = cv2.dilate(edges, kernel, iterations=1)
    
    contours, _ = cv2.findContours(dilated, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    print(f"Found {len(contours)} contours")
    
    best_logo_rect = None
    max_area = 0
    
    for contour in contours:
        x, y, w, h = cv2.boundingRect(contour)
        area = w * h
        
        if area < (width * height * 0.005) or area > (width * height * 0.5):
            continue
            
        if w/h > 5 or h/w > 5:
            continue

        overlap = False
        for (tx, ty, tw, th) in text_rects:
            ix_min = max(x, tx)
            iy_min = max(y, ty)
            ix_max = min(x + w, tx + tw)
            iy_max = min(y + h, ty + th)
            
            if ix_min < ix_max and iy_min < iy_max:
                overlap_area = (ix_max - ix_min) * (iy_max - iy_min)
                if overlap_area > 0.1 * area or overlap_area > 0.1 * (tw * th):
                    overlap = True
                    break
        
        if not overlap:
            if area > max_area:
                max_area = area
                best_logo_rect = (x, y, w, h)
                
    if not best_logo_rect:
        print("No logo found using non-text contours. Falling back to logo_detection.")
        logo_resp = client.logo_detection(image=image)
        if logo_resp.logo_annotations:
            logo = logo_resp.logo_annotations[0]
            vertices = logo.bounding_poly.vertices
            xs = [v.x for v in vertices]
            ys = [v.y for v in vertices]
            x_min, x_max = min(xs), max(xs)
            y_min, y_max = min(ys), max(ys)
            
            x_min = max(0, min(x_min, width - 1))
            x_max = max(0, min(x_max, width))
            y_min = max(0, min(y_min, height - 1))
            y_max = max(0, min(y_max, height))
            
            best_logo_rect = (x_min, y_min, x_max - x_min, y_max - y_min)

    if not best_logo_rect:
        print("No logo could be found.")
        return None

    print(f"Best logo rect: {best_logo_rect}")
    return "SUCCESS"

print(extract_logo_from_image(r"C:\Users\Admin\.gemini\antigravity-ide\brain\215baeea-c6fe-4d1c-9ca0-7b42d9477b91\.user_uploaded\media_1786616062689.png"))
