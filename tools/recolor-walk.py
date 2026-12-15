"""Recolours the walk frames so his feathers match the standing poses.

Feather pixels (the blue ones), his beak and his legs are each remapped so their
hue, saturation and brightness spread matches the same parts of the standing art. His eye
and outline are left alone.

    python3 tools/recolor-walk.py <folder with walk-00.png ... walk-15.png> <reference pose.png> <output folder>
"""
import sys
import numpy as np
from PIL import Image


def rgb_to_hsv(rgb):
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    v = rgb.max(-1)
    d = v - rgb.min(-1)
    s = np.where(v > 0, d / np.where(v > 0, v, 1), 0)
    dd = np.where(d > 0, d, 1)
    h = np.where(v == r, (g - b) / dd % 6, np.where(v == g, (b - r) / dd + 2, (r - g) / dd + 4)) / 6
    return np.stack([np.where(d > 0, h, 0), s, v], -1)


def hsv_to_rgb(hsv):
    h, s, v = hsv[..., 0] * 6, hsv[..., 1], hsv[..., 2]
    f = lambda n: v - v * s * np.clip(np.minimum((n + h) % 6, 4 - (n + h) % 6), 0, 1)
    return np.stack([f(5), f(3), f(1)], -1)


def feathers(rgba, part='feathers'):
    """HSV of the picture, and which pixels belong to the part being recoloured."""
    rgb = rgba[..., :3].astype(float) / 255
    hsv = rgb_to_hsv(rgb)
    h, s, v = hsv[..., 0], hsv[..., 1], hsv[..., 2]
    solid = rgba[..., 3] > 200
    mask = solid & (h > 0.58) & (h < 0.76) & (s > 0.22) & (v > 0.10)
    if part != 'feathers':  # beak and legs: the grey that is not eye or outline
        eye = (h > 0.05) & (h < 0.22) & (s > 0.35)
        mask = solid & ~mask & ~eye & (s < 0.3) & (v > 0.32) & (v < 0.88)
        # His legs are the bottom fifth of the picture; the beak is the grey above them.
        rows = np.arange(rgba.shape[0])[:, None] >= rgba.shape[0] * 0.78
        mask &= rows if part == 'legs' else ~rows
    return hsv, mask


def match(values, source_sorted, target_sorted):
    """Move each value to the same rank in the target's spread."""
    rank = np.searchsorted(source_sorted, values) / max(1, len(source_sorted) - 1)
    return np.interp(rank, np.linspace(0, 1, len(target_sorted)), target_sorted)


def main(frames_dir, reference, out_dir):
    reference = np.array(Image.open(reference).convert('RGBA'))
    frames = [np.array(Image.open(f'{frames_dir}/walk-{i:02d}.png').convert('RGBA')) for i in range(16)]
    for part in ('feathers', 'beak', 'legs'):
        ref_hsv, ref_mask = feathers(reference, part)
        parts = [feathers(f, part) for f in frames]
        # One mapping for all frames, so the colour does not flicker from frame to frame.
        src = {c: np.sort(np.concatenate([hsv[..., c][mask] for hsv, mask in parts])) for c in (1, 2)}
        ref = {c: np.sort(ref_hsv[..., c][ref_mask]) for c in (1, 2)}
        hue_shift = np.median(ref_hsv[..., 0][ref_mask]) - np.median(np.concatenate([hsv[..., 0][mask] for hsv, mask in parts]))
        for frame, (hsv, mask) in zip(frames, parts):
            out = hsv.copy()
            out[..., 0][mask] = (hsv[..., 0][mask] + hue_shift) % 1
            for c in (1, 2):
                out[..., c][mask] = match(hsv[..., c][mask], src[c], ref[c])
            rgb = (hsv_to_rgb(out) * 255).round().astype(np.uint8)
            frame[..., :3][mask] = rgb[mask]
    for i, frame in enumerate(frames):
        Image.fromarray(frame).resize((256, 256), Image.LANCZOS).save(f'{out_dir}/walk-{i:02d}.png', optimize=True)


if __name__ == '__main__':
    main(*sys.argv[1:4])
