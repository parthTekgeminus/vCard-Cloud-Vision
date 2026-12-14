import statistics
from typing import List


def build_layout_text(fields_bboxes: List[dict], img_w: int, img_h: int, tag: str) -> str:
    """Group Vision word boxes into lines with normalized position and relative height."""
    words = []
    for b in fields_bboxes:
        if b.get("type") != "text" or not b.get("text") or len(b.get("vertices", [])) < 3:
            continue
        xs = [v[0] for v in b["vertices"]]
        ys = [v[1] for v in b["vertices"]]
        words.append({"t": b["text"], "x0": min(xs), "x1": max(xs),
                      "y0": min(ys), "y1": max(ys)})
    if not words or not img_w or not img_h:
        return ""

    med_h = statistics.median(w["y1"] - w["y0"] for w in words) or 1
    words.sort(key=lambda w: (w["y0"] + w["y1"]) / 2)

    lines: list[list[dict]] = []
    for w in words:
        yc = (w["y0"] + w["y1"]) / 2
        if lines:
            last = lines[-1]
            last_yc = sum((x["y0"] + x["y1"]) / 2 for x in last) / len(last)
            if abs(yc - last_yc) < 0.6 * med_h:
                last.append(w)
                continue
        lines.append([w])

    out = []
    for line in lines:
        line.sort(key=lambda w: w["x0"])
        y0 = min(w["y0"] for w in line)
        y1 = max(w["y1"] for w in line)
        x0 = min(w["x0"] for w in line)
        x1 = max(w["x1"] for w in line)
        h_rel = (y1 - y0) / med_h  # 1.0 = typical body text; >1.5 = headline
        parts = []
        for w in line:
            if parts and (w["x0"] - prev_x1) > max(2.5 * med_h, 0.08 * img_w):
                parts.append("|")
            parts.append(w["t"])
            prev_x1 = w["x1"]
        text = " ".join(parts)
        out.append(
            f"[{tag} y={y0/img_h:.2f} x={x0/img_w:.2f}-{x1/img_w:.2f} size={h_rel:.1f}x] {text}")
    return "\n".join(out)


def build_card_layout_text(
    images: list[bytes],
    front_bboxes: list[dict],
    back_bboxes: list[dict],
) -> str:
    """Build combined FRONT/BACK normalized layout summary for one or two card images."""
    import io
    import PIL.Image

    parts = []
    for b, bboxes, tag in zip(images, [front_bboxes, back_bboxes], ["FRONT", "BACK"]):
        if not bboxes:
            continue
        try:
            with PIL.Image.open(io.BytesIO(b)) as im:
                w, h = im.size
        except Exception:
            continue
        part = build_layout_text(bboxes, w, h, tag)
        if part:
            parts.append(part)
    return "\n".join(parts)
