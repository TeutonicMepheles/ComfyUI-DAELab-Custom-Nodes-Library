"""Register restored local crops against unedited detail and isolate satin metal response."""
import cv2
import numpy as np
import torch


def _align(source, candidate, mask):
    h, w = mask.shape
    outside = ~mask
    if min(h, w) < 48 or outside.sum() < max(256, h * w * .1):
        return candidate, 'insufficient_context'
    scale = min(1., 768. / max(w, h))
    size = (round(w * scale), round(h * scale))
    if min(size) < 32:
        return candidate, 'insufficient_context'
    fixed, moving = (cv2.resize(cv2.cvtColor(v, cv2.COLOR_RGB2GRAY), size,
                                interpolation=cv2.INTER_AREA) for v in (source, candidate))
    support = cv2.resize(outside.astype(np.uint8), size, interpolation=cv2.INTER_NEAREST)
    if not support.any() or fixed[support > 0].std() < .02:
        return candidate, 'flat_context'
    identity = np.eye(2, 3, dtype=np.float32)
    matrix = identity.copy()
    try:
        for width in (17, 9, 5):
            _, matrix = cv2.findTransformECC(
                fixed, moving, matrix, cv2.MOTION_AFFINE,
                (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 50, 1e-5), support, width)
    except cv2.error:
        return candidate, 'unresolved'
    if not np.isfinite(matrix).all() or np.abs(matrix[:, 2]).max() > .1 * min(size):
        return candidate, 'out_of_range'
    linear = matrix[:, :2]
    large_zoom = np.abs(linear - identity[:, :2]).max() > .1
    if large_zoom:
        # Some crops come back uniformly reduced. Allow a larger scale correction
        # only for a near-similarity with strong evidence in protected context.
        zoom = np.trace(linear) / 2
        if abs(zoom - 1) > .15 or np.abs(linear - zoom * identity[:, :2]).max() > .02:
            return candidate, 'out_of_range'
    warped = cv2.warpAffine(moving, matrix, size, flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP,
                            borderMode=cv2.BORDER_REFLECT)
    # Interpolate local motion only from the protected context. Candidate texture
    # inside the selection must not steer the registration.
    flow = cv2.calcOpticalFlowFarneback(fixed * 255, warped * 255, None, .5, 4, 21, 4, 7, 1.5, 0)
    weights = support.astype(np.float32)
    local = cv2.GaussianBlur(flow * weights[..., None], (0, 0), 5)
    local /= (.01 + cv2.GaussianBlur(weights, (0, 0), 5)[..., None])
    local = np.clip(local, -10, 10)
    # Compose the maps before sampling so fine sparkle is resampled only once.
    yy, xx = np.indices((h, w), dtype=np.float32)
    offset = cv2.resize(local, (w, h)) / scale
    px, py = xx + offset[..., 0], yy + offset[..., 1]
    mx, my = [a * px + b * py + c / scale for a, b, c in matrix]
    aligned = cv2.remap(candidate, mx, my, cv2.INTER_LANCZOS4, borderMode=cv2.BORDER_REFLECT)
    old = np.abs(candidate[outside] - source[outside]).mean()
    new = np.abs(aligned[outside] - source[outside]).mean()
    if not np.isfinite(new) or new >= old * (.65 if large_zoom else .95):
        return candidate, 'no_improvement'
    return np.clip(aligned, 0., 1.), 'aligned'


def _feature_alignment(source, candidate, mask):
    """Estimate a bounded similarity from distributed protected landmarks."""
    if not hasattr(cv2, 'SIFT_create'):
        return None
    h, w = mask.shape
    scale = min(1., 1280 / max(h, w))
    size = round(w * scale), round(h * scale)
    detector = cv2.SIFT_create(nfeatures=3000)

    def describe(image, support=None):
        gray = cv2.cvtColor(image, cv2.COLOR_RGB2GRAY)
        gray = cv2.resize(gray, size, interpolation=cv2.INTER_AREA)
        return detector.detectAndCompute(np.uint8(np.clip(gray * 255, 0, 255)), support)

    support = cv2.resize(np.uint8(~mask) * 255, size, interpolation=cv2.INTER_NEAREST)
    fixed, a = describe(source, support)
    moving, b = describe(candidate)
    if a is None or b is None or min(len(a), len(b)) < 12:
        return None
    pairs = [p for p, q in cv2.BFMatcher().knnMatch(a, b, k=2) if p.distance < .7 * q.distance]
    if len(pairs) < 12:
        return None
    src = np.float32([fixed[p.queryIdx].pt for p in pairs])
    dst = np.float32([moving[p.trainIdx].pt for p in pairs])
    matrix, keep = cv2.estimateAffinePartial2D(src, dst, ransacReprojThreshold=2.5)
    if matrix is None or keep.sum() < max(12, .55 * len(pairs)):
        return None
    points = src[keep.ravel() > 0]
    if cv2.contourArea(cv2.convexHull(points)) < .03 * size[0] * size[1]:
        return None
    matrix[:, 2] /= scale
    if (not .75 <= matrix[0, 0] <= 1.25 or abs(matrix[0, 1]) > .08
            or np.abs(matrix[:, 2]).max() > .25 * max(h, w)):
        return None
    bounds = cv2.transform(cv2.convexHull(cv2.findNonZero(np.uint8(mask))), matrix)
    if (bounds < 0).any() or (bounds >= (w, h)).any():
        return None
    return cv2.warpAffine(candidate, matrix, (w, h),
                          flags=cv2.INTER_LANCZOS4 | cv2.WARP_INVERSE_MAP).clip(0, 1)


def _verified_alignment(source, candidate, mask):
    if not mask.any():
        return candidate, 'empty'
    if mask.all():
        raise ValueError('材质选区外没有可用于对齐的底图，请缩小选区。')
    ring = (cv2.dilate(np.uint8(mask), np.ones((25, 25), np.uint8)) > 0) & ~mask

    def error(image):
        delta = np.abs(image - source).mean(axis=2)
        return max(delta[~mask].mean() / .075, delta[ring].mean() / .12)

    aligned, status = _align(source, candidate, mask)
    score = error(aligned)
    if score <= (.35 if status in ('out_of_range', 'unresolved') else 1.):
        return aligned, status if status == 'aligned' else 'identity_verified'
    recovered = _feature_alignment(source, candidate, mask)
    if recovered is not None and error(recovered) <= min(1., .65 * score):
        return recovered, 'feature_aligned'
    raise ValueError(f'材质候选图与底图无法可靠对齐（{status}），已停止合成，请检查候选图。')


def register(base, candidate, mask, crop):
    x, y, w, h = [int(v) for v in crop.split(',')]
    if min(x, y) < 0 or min(w, h) < 1 or x + w > base.shape[2] or y + h > base.shape[1]:
        raise ValueError('Invalid material context bounds.')
    region = np.s_[:, y:y+h, x:x+w]
    if mask[region].sum() != mask.sum():
        raise ValueError('Material crop omits selected pixels.')
    result = candidate.clone()
    statuses = []
    arrays = [v[region].detach().cpu().numpy() for v in (base, candidate, mask)]
    for index, frame in enumerate(zip(*arrays)):
        image, status = _verified_alignment(*frame)
        statuses.append(status)
        result[region][index] = torch.from_numpy(image).to(base.device)
    return result, statuses


def metal_lightness(source_lab, model_lab, mask, intrinsic_lab, material_id):
    """Transfer broad reflectance and micrograin only from plausible metal pixels."""
    result = model_lab.clone()
    for index, selected in enumerate(mask):
        if not selected.any():
            continue
        lab = model_lab[index][selected]
        body = source_lab[index][selected][:, 0]
        light, a, b = lab.unbind(-1)
        if material_id == 'satin_silver':
            metal = (a.square() + b.square() < .035 ** 2)
        else:
            metal = (b > .025) & (a > -.025) & (a < .075)
        trusted = metal & (light > .43) & (light < .985)
        # Exclude sharp internal contours from both illumination and grain.
        field = model_lab[index, ..., 0].detach().cpu().numpy()
        kernel = np.ones((3, 3), np.uint8)
        contrast = cv2.dilate(field, kernel) - cv2.erode(field, kernel)
        interior = cv2.erode(selected.cpu().numpy().astype(np.uint8), kernel)
        contour = torch.from_numpy((contrast > .2) & (interior > 0)).to(lab.device)
        trusted = trusted & ~contour[selected]
        if trusted.float().mean() < .15:
            raise ValueError('Insufficient material response in the selected area.')
        center = light[trusted].median()
        samples = torch.zeros((*selected.shape, 2), device=lab.device, dtype=lab.dtype)
        samples[selected] = torch.stack(((light - center) * trusted, trusted.float()), dim=-1)
        fields = samples.cpu().numpy()
        # Missing regions borrow the broad exposure of nearby metal; the original
        # relief carries small islands where no model samples are available.
        blurred = cv2.GaussianBlur(fields, (0, 0), 7.)
        values = torch.from_numpy(blurred).to(lab.device)[selected]
        reflection = (values[:, 0] / values[:, 1].clamp_min(.04)).clamp(-.14, .14)
        grain = (light - center - reflection).clamp(-.045, .045)
        # Texture gaps reuse the model's high-frequency samples in scan order.
        # Broad exposure, colour and geometry are never copied into the gaps.
        donors = grain[trusted]
        missing = ~trusted
        if missing.any():
            offsets = torch.arange(int(missing.sum()), device=grain.device) % donors.numel()
            grain[missing] = .75 * donors[offsets]
        relief = .6 * (body - body.median()).clamp(-.16, .16)
        # The UI brushed silver sample has a darker silver body than its flat
        # catalog swatch. Reserve the upper range for directional reflections.
        anchor = intrinsic_lab[..., 0].reshape(())
        if material_id == 'satin_silver':
            anchor = .5 * (anchor + center.clamp(.62, .7))
        tone = anchor + .9 * reflection + .8 * grain + relief
        surface = intrinsic_lab.reshape(1, 3).expand_as(lab).clone()
        surface[:, 0] = tone.clamp(.42, .96)
        result[index][selected] = surface
    return result


def enamel_response(source, light, selected):
    """Keep smooth body colour and amplify reflected light on the inside bevel."""
    # Ivory panels already have little headroom for additional edge highlights.
    blend = ((.90 - source[:, :1]) / .12).clamp(0., 1.)
    if source[:, 0].median() >= .90:
        return source, light
    if min(selected.shape) < 3 or selected.all() or source.shape[0] < 16:
        return source, light
    inside = selected.cpu().numpy()
    distance = cv2.distanceTransform(inside.astype(np.uint8), cv2.DIST_L2, 5)
    weights = (distance[inside] / 5).clip(.1, 1.)
    field = np.zeros((*inside.shape, 2), dtype=np.float32)
    field[inside, 1] = weights

    def smooth(values, sigma):
        field[inside, 0] = values * weights
        sample = cv2.GaussianBlur(field, (0, 0), sigma)[inside]
        return sample[:, 0] / sample[:, 1].clip(1e-6)

    # Normalize against selected samples so holes and metal trim add no colour.
    raw = light.detach().cpu().numpy().ravel()
    fine, local, broad = (smooth(raw, sigma) for sigma in (1.25, 6., 16.))
    dy, dx = np.gradient(cv2.GaussianBlur(distance, (0, 0), 2.))
    direction = (.55 * dx + .835 * dy)[inside]
    rim = np.exp(-((distance[inside] - 4.) / 3.7) ** 2)
    shine = ((local - np.quantile(local, .65)) / (.03 + local.std())).clip(0., 1.2)
    response = fine + .45 * (fine - broad).clip(-.04, .055)
    response += .12 * (rim * (direction.clip(0, 1)**1.7 + .32 * direction.clip(-1, 0)) + .15 * shine**2)
    # A narrow reflection on the lit bevel gives darker enamel a glossy edge.
    headroom = ((.76 - broad) / .18).clip(0., 1.)
    glint = np.exp(-((distance[inside] - 3.) / 1.65) ** 2)
    # Let existing bright areas carry a broader reflection across the face.
    reflection = ((local - broad - .004) / .045).clip(0., 1.)
    response += headroom * (.18 * glint * direction.clip(0., 1.)**2 + .115 * reflection**2)
    # Suppress substrate grain without rotating the original hue.
    chroma = torch.linalg.norm(source[:, 1:], dim=-1).detach().cpu().numpy()
    saturation = smooth(chroma, 3.)
    scale = np.where(chroma > .02, (saturation / chroma.clip(.001)).clip(.85, 1.22), 1.)
    pigment = source.clone()
    pigment[:, 1:] *= torch.from_numpy(scale).to(source)[:, None]
    finish = torch.from_numpy(response).to(source)[:, None] + .008
    return torch.lerp(source, pigment, blend), torch.lerp(light, finish, blend)


def pale_glitter_response(body, light, selected):
    """Remove broad dark patches while preserving the model's individual flakes."""
    inside = selected.cpu().numpy()
    distance = cv2.distanceTransform(inside.astype(np.uint8), cv2.DIST_L2, 5)
    weight = (distance[inside] / 3).clip(.25, 1.)
    field = np.zeros((*inside.shape, 2), dtype=np.float32)
    delta = light - body
    field[inside, 0] = delta.detach().cpu().numpy().ravel() * weight
    field[inside, 1] = weight
    blurred = cv2.GaussianBlur(field, (0, 0), 5.)[inside]
    broad = torch.from_numpy(blurred[:, 0] / blurred[:, 1].clip(1e-6)).to(body)[:, None]
    flakes = delta - broad
    # Keep small bright flashes visible on ivory by reserving lightness headroom.
    diffuse = broad + .85 * (-.063 - broad).clamp_min(0.)
    return body + .5 * (diffuse - .048) + torch.where(flakes < 0, .78 * flakes, 1.18 * flakes)
