from infer import infer, cv, np
import json, sys


def area(n):
    x, y, r, b = n["bounds"]
    return (r - x) * (b - y)


def inset_view(image, scale, angle=0):
    """Keep the hand in context and move extended tips away from the frame edge."""
    h, w = image.shape[:2]
    transform = cv.getRotationMatrix2D((w / 2, h / 2), angle, scale)
    dims = (w, h)
    if angle:
        # Keep the same scale on both axes and invert the transform before
        # matching. The rotated raster is never used for compositing.
        side = max(h, w)
        dims = (side, side)
        transform[:, 2] += [(side - w) / 2, (side - h) / 2]
    padded = cv.warpAffine(image, transform, dims, borderValue=(114, 114, 114))
    inverse = cv.invertAffineTransform(transform)
    result = []
    for nail in infer(padded):
        points = np.asarray(nail["poly"]) @ inverse[:, :2].T + inverse[:, 2]
        points = np.clip(points, [0, 0], [w - 1, h - 1])
        if cv.contourArea(points.astype(np.float32)) < 8:
            continue
        result.append(dict(score=nail["score"], poly=points.tolist(),
                           bounds=[*points.min(0), *points.max(0)]))
    return result


def detect(img, mode):
    if mode == "angles":
        # Raised decorations can split a long nail into tip and bed. Re-detect
        # at two other angles; the caller still requires five distinct matches.
        candidates = inset_view(img, .96, 90)
        alternate = inset_view(img, .96, 30)
    elif mode == "extensions":
        # Only requested after the regular views have failed the per-finger match.
        candidates = inset_view(img, .65)
        alternate = inset_view(img, .55)
    else:
        candidates = infer(img)
        areas = sorted(area(n) for n in candidates if n["score"] >= .45)
        # A raised charm may leave only a small part of the nail visible.
        alternate = infer(img, flip=True) if len(areas) < 5 or areas[0] < .16 * areas[len(areas)//2] else []
    return dict(width=img.shape[1], height=img.shape[0],
                          candidates=candidates, alternate=alternate)


if __name__ == "__main__":
    if sys.argv[1] == "--worker":
        # Load ONNX during the cloud wait. Only decode when the backend has
        # finished writing its private file, then reuse it for alternate views.
        img = None
        for line in sys.stdin:
            mode = line.strip()
            if mode not in ("normal", "angles", "extensions"):
                raise ValueError("unknown view")
            if img is None:
                img = cv.imread(sys.argv[2])
            print(json.dumps(detect(img, mode)), flush=True)
    else:
        mode = "angles" if "--angles" in sys.argv else "extensions" if "--extensions" in sys.argv else "normal"
        print(json.dumps(detect(cv.imread(sys.argv[1]), mode)))
