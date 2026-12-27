from infer import infer, cv, np
import json, sys

img = cv.imread(sys.argv[1])


def area(n):
    x, y, r, b = n["bounds"]
    return (r - x) * (b - y)


def inset_view(image, scale):
    """Keep the hand in context and move extended tips away from the frame edge."""
    h, w = image.shape[:2]
    transform = cv.getRotationMatrix2D((w / 2, h / 2), 0, scale)
    padded = cv.warpAffine(image, transform, (w, h), borderValue=(114, 114, 114))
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


if "--extensions" in sys.argv:
    # Only requested after the regular views have failed the per-finger match.
    candidates = inset_view(img, .65)
    alternate = inset_view(img, .55)
else:
    candidates = infer(img)
    areas = sorted(area(n) for n in candidates if n["score"] >= .45)
    # A raised charm may leave only a small part of the nail visible.
    alternate = infer(img, flip=True) if len(areas) < 5 or areas[0] < .16 * areas[len(areas)//2] else []
print(json.dumps(dict(width=img.shape[1], height=img.shape[0],
                      candidates=candidates, alternate=alternate)))
