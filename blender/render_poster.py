"""NOCTILUCA / 星汐 — 群星落潮.

Procedural key-art poster for the real-time dream "NOCTILUCA".
The image is built and rendered with Blender 4.5.9 (bpy module, Cycles CPU).

Run with the project's bpy Python:
    .venv\\Scripts\\python.exe render_poster.py

Default output (all next to this script):
    poster.png       2560 x 1440 final still
    noctiluca.blend  self-contained, packed, re-renderable scene
    poster.json      measured render metadata
    sky_backdrop.png packed procedural sky painting (also kept for inspection)

Only this directory is written.  No external textures are required.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import sys
import time
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent
WORK = ROOT / "_work"
for _key, _sub in (
    ("BLENDER_USER_CONFIG", "config"),
    ("BLENDER_USER_SCRIPTS", "scripts"),
    ("TMP", "tmp"),
    ("TEMP", "tmp"),
):
    _folder = WORK / _sub
    _folder.mkdir(parents=True, exist_ok=True)
    os.environ[_key] = str(_folder)

import bpy
import bmesh
from mathutils import Vector
from mathutils import noise as mnoise
from PIL import Image
from bpy_extras.object_utils import world_to_camera_view


SEED = 2319
TITLE = "星汐 NOCTILUCA — 群星落潮"
W = 2560
H = 1440
SCENE = None
CAM = None
PROJ = None
COLLECTIONS: dict[str, bpy.types.Collection] = {}

CAM_LOC = (0.0, -24.0, 2.6)
CAM_TARGET = (0.0, 20.0, 4.29)
CAM_LENS = 42.0
MOON_SCREEN = (0.740, 0.195)
MOON_R_FRAC = 0.078
MOON_Y = 90.0
INSTRUMENT_SCREEN = (0.800, 0.452)
INSTRUMENT_Y = 24.0

TREE_BASE = Vector((-2.2, 8.0, 1.18))
CANOPY_CENTER = Vector((-2.1, 8.1, 7.65))
CANOPY_RX = 4.15
CANOPY_RZ = 2.65
ISLAND_CENTER = Vector((-2.2, 8.0, 0.0))
ISLAND_RX = 5.1
ISLAND_RY = 3.55
CHIME_CENTER = Vector((-7.2, 3.4, 5.35))


# ---------------------------------------------------------------------------
# small utilities
# ---------------------------------------------------------------------------
def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def log(message: str) -> None:
    print(f"[noctiluca {time.strftime('%H:%M:%S')}] {message}", flush=True)


def set_attr(obj, name, value):
    try:
        setattr(obj, name, value)
        return True
    except Exception as exc:  # pragma: no cover - version tolerant
        log(f"optional attribute skipped: {type(obj).__name__}.{name} ({exc})")
        return False


def look_at(obj, target):
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat("-Z", "Y").to_euler()


# ---------------------------------------------------------------------------
# procedural sky painting (numpy, saved as a PNG and packed into the .blend)
# ---------------------------------------------------------------------------
def _fbm(h, w, gw, gh, octaves, persistence, seed, lacunarity=2.0):
    rng = np.random.default_rng(seed)
    acc = np.zeros((h, w), np.float32)
    amp = 1.0
    norm = 0.0
    for _ in range(octaves):
        g = rng.random((max(2, gh), max(2, gw))).astype(np.float32)
        im = Image.fromarray(g, mode="F").resize((w, h), Image.Resampling.BICUBIC)
        acc += amp * np.asarray(im, dtype=np.float32)
        norm += amp
        amp *= persistence
        gw = int(gw * lacunarity) + 1
        gh = int(gh * lacunarity) + 1
    acc /= norm
    acc -= acc.min()
    acc /= (acc.max() + 1e-6)
    return acc


def _fbm_warped(h, w, gw, gh, octaves, persistence, seed, warp=0.12):
    base = _fbm(h, w, gw, gh, octaves, persistence, seed)
    wx = _fbm(h, w, 4, 3, 4, 0.55, seed + 31) - 0.5
    wy = _fbm(h, w, 4, 3, 4, 0.55, seed + 67) - 0.5
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    sx = np.clip(xx + wx * w * warp, 0, w - 1).astype(np.int32)
    sy = np.clip(yy + wy * h * warp * 0.65, 0, h - 1).astype(np.int32)
    return base[sy, sx]


def _blur_float(a, sigma):
    if sigma <= 0:
        return a
    rad = max(1, int(sigma * 3.0))
    x = np.arange(-rad, rad + 1, dtype=np.float32)
    k = np.exp(-0.5 * (x / sigma) ** 2)
    k /= k.sum()
    out = np.empty_like(a)
    for c in range(a.shape[2]):
        tmp = np.apply_along_axis(lambda m: np.convolve(m, k, mode="same"), 0, a[:, :, c])
        out[:, :, c] = np.apply_along_axis(lambda m: np.convolve(m, k, mode="same"), 1, tmp)
    return out


def _add_gauss(img, cx, cy, sx, sy, color, amp):
    rad = int(math.ceil(max(sx, sy) * 3.6)) + 1
    h, w = img.shape[:2]
    x0, x1 = max(0, int(cx) - rad), min(w, int(cx) + rad + 1)
    y0, y1 = max(0, int(cy) - rad), min(h, int(cy) + rad + 1)
    if x0 >= x1 or y0 >= y1:
        return
    yy, xx = np.mgrid[y0:y1, x0:x1].astype(np.float32)
    weight = np.exp(-0.5 * (((xx - cx) / sx) ** 2 + ((yy - cy) / sy) ** 2))
    img[y0:y1, x0:x1] += (weight * amp)[..., None] * np.asarray(color, np.float32)


def _add_point(img, x, y, color, amp):
    h, w = img.shape[:2]
    x0, y0 = int(math.floor(x)), int(math.floor(y))
    if x0 < 0 or y0 < 0 or x0 >= w - 1 or y0 >= h - 1:
        return
    fx, fy = x - x0, y - y0
    c = np.asarray(color, np.float32) * amp
    img[y0, x0] += c * ((1 - fx) * (1 - fy))
    img[y0, x0 + 1] += c * (fx * (1 - fy))
    img[y0 + 1, x0] += c * ((1 - fx) * fy)
    img[y0 + 1, x0 + 1] += c * (fx * fy)


def _add_star_sparkle(img, cx, cy, sigma, color, amp, spike=0.28):
    _add_gauss(img, cx, cy, sigma, sigma, color, amp)
    _add_gauss(img, cx, cy, sigma * 2.6, sigma * 2.6, color, amp * 0.16)
    rad = int(max(7, sigma * 7))
    h, w = img.shape[:2]
    x0, x1 = max(0, int(cx) - rad), min(w, int(cx) + rad + 1)
    y0, y1 = max(0, int(cy) - rad), min(h, int(cy) + rad + 1)
    if x0 >= x1 or y0 >= y1:
        return
    yy, xx = np.mgrid[y0:y1, x0:x1].astype(np.float32)
    dx, dy = xx - cx, yy - cy
    line_len = max(3.0, sigma * 4.0)
    w_thin = max(0.55, sigma * 0.34)
    sx = np.exp(-np.abs(dx) / line_len) * np.exp(-0.5 * (dy / w_thin) ** 2)
    sy = np.exp(-np.abs(dy) / line_len) * np.exp(-0.5 * (dx / w_thin) ** 2)
    img[y0:y1, x0:x1] += ((sx + sy) * amp * spike)[..., None] * np.asarray(color, np.float32)


def _add_shooting_star(img, p0, p1, width, color, amp, power=1.8):
    x0, y0 = p0
    x1, y1 = p1
    n = int(max(abs(x1 - x0), abs(y1 - y0)) * 2.0) + 2
    ts = np.linspace(0.0, 1.0, n)
    for t in ts:
        x = x0 + (x1 - x0) * t
        y = y0 + (y1 - y0) * t
        _add_gauss(img, x, y, width * (0.55 + 0.65 * t), width * (0.55 + 0.65 * t),
                   color, amp * (t ** power) * 0.05)
    _add_gauss(img, x1, y1, width * 1.5, width * 1.5, color, amp * 0.6)
    _add_gauss(img, x1, y1, width * 4.0, width * 4.0, color, amp * 0.12)


def _noise1d(n, seed, base=9, octaves=4, persistence=0.55):
    rng = np.random.default_rng(seed)
    acc = np.zeros(n, np.float32)
    amp = 1.0
    norm = 0.0
    count = base
    x = np.linspace(0.0, 1.0, n, dtype=np.float32)
    for _ in range(octaves):
        knots = rng.random(count + 1).astype(np.float32)
        kx = np.linspace(0.0, 1.0, count + 1, dtype=np.float32)
        acc += amp * np.interp(x, kx, knots).astype(np.float32)
        norm += amp
        amp *= persistence
        count *= 2
    acc /= norm
    return acc


def generate_sky(sky_path: Path, horizon_frac: float, moon_px, moon_r_px, canopy_px, canopy_rx, canopy_ry):
    """Paint a restrained aurora / nebula / dense-star sky at output resolution."""
    t0 = time.perf_counter()
    rng = np.random.default_rng(SEED)
    w, h = W, H
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    xf = xx / w
    yf = yy / h
    horizon = float(horizon_frac)
    hrow = int(round(horizon * h))
    log(f"painting sky {w}x{h}, horizon at y={horizon:.4f}")

    # --- deep night gradient ------------------------------------------------
    stops_y = np.array([0.0, 0.20, 0.42, horizon - 0.06, horizon + 0.02, 1.0], np.float32)
    stops_c = np.array([
        [0.010, 0.015, 0.050],
        [0.014, 0.024, 0.075],
        [0.024, 0.046, 0.110],
        [0.044, 0.086, 0.170],
        [0.060, 0.115, 0.210],
        [0.020, 0.030, 0.070],
    ], np.float32)
    sky = np.empty((h, w, 3), np.float32)
    for c in range(3):
        sky[:, :, c] = np.interp(yf[:, 0], stops_y, stops_c[:, c])[:, None]

    # warm-cool horizon airglow
    glow = np.exp(-0.5 * ((yf - horizon) / 0.070) ** 2) * (0.65 + 0.35 * _noise1d(w, SEED + 12, base=14)[None, :])
    sky += glow[..., None] * np.array([0.038, 0.085, 0.145], np.float32)
    sky += np.exp(-0.5 * ((yf - horizon) / 0.012) ** 2)[..., None] * np.array([0.085, 0.155, 0.215], np.float32)

    # --- nebula / galactic band --------------------------------------------
    cloud = _fbm_warped(h, w, 5, 3, 5, 0.56, SEED + 101, warp=0.15)
    wisp = _fbm_warped(h, w, 7, 4, 5, 0.58, SEED + 202, warp=0.22)
    cloud_m = smoothstep(0.38, 0.72, cloud)
    wisp_m = smoothstep(0.50, 0.82, wisp)
    band_a = np.array([0.025 * w, 0.005 * h], np.float32)
    band_b = np.array([0.470 * w, 0.610 * h], np.float32)
    bd = band_b - band_a
    band_dist = np.abs((xx - band_a[0]) * bd[1] - (yy - band_a[1]) * bd[0]) / float(np.linalg.norm(bd))
    band = np.exp(-0.5 * (band_dist / (0.088 * w)) ** 2)
    band_soft = np.exp(-0.5 * (band_dist / (0.19 * w)) ** 2)
    g_violet = np.exp(-0.5 * (((xf - 0.56) / 0.25) ** 2 + ((yf - 0.11) / 0.17) ** 2))
    g_magenta = np.exp(-0.5 * (((xf - 0.62) / 0.13) ** 2 + ((yf - 0.31) / 0.095) ** 2))
    g_cyan = np.exp(-0.5 * (((xf - 0.15) / 0.20) ** 2 + ((yf - 0.40) / 0.13) ** 2))
    g_gold = np.exp(-0.5 * (((xf - 0.28) / 0.16) ** 2 + ((yf - 0.51) / 0.060) ** 2))
    sky += (band * (0.35 + 0.65 * cloud_m) * wisp_m)[..., None] * np.array([0.045, 0.060, 0.135], np.float32)
    sky += (band_soft * cloud_m * 0.8)[..., None] * np.array([0.020, 0.034, 0.070], np.float32)
    sky += (g_violet * (0.30 + 0.70 * cloud_m) * (0.35 + 0.65 * wisp_m))[..., None] * np.array([0.115, 0.050, 0.260], np.float32)
    sky += (g_magenta * cloud_m * wisp_m)[..., None] * np.array([0.260, 0.050, 0.170], np.float32)
    sky += (g_cyan * (0.30 + 0.70 * cloud_m))[..., None] * np.array([0.012, 0.085, 0.155], np.float32)
    sky += (g_gold * cloud_m)[..., None] * np.array([0.105, 0.070, 0.028], np.float32)
    del cloud, wisp, wisp_m, band_soft

    # --- star field ---------------------------------------------------------
    star_vis = 1.0 - smoothstep(horizon - 0.20, horizon - 0.012, yf)
    dens = (0.20 + 0.95 * band + 0.45 * g_violet + 0.35 * g_cyan) * star_vis
    dens = np.asarray(dens, np.float32)
    dmax = float(dens.max())
    star_palette = [
        ((0.72, 0.84, 1.00), 0.45),
        ((0.54, 0.88, 1.00), 0.17),
        ((0.76, 0.68, 1.00), 0.14),
        ((1.00, 0.85, 0.68), 0.14),
        ((1.00, 0.64, 0.82), 0.06),
        ((1.00, 0.98, 1.00), 0.04),
    ]
    pal_cols = np.array([c for c, _ in star_palette], np.float32)
    pal_probs = np.array([p for _, p in star_palette], np.float32)
    pal_probs /= pal_probs.sum()

    def sample_stars(count, reject=None):
        out = []
        while len(out) < count:
            k = (count - len(out)) * 4 + 32
            xs = rng.random(k) * w
            ys = rng.random(k) * h
            keep = rng.random(k) < (dens[np.clip(ys.astype(np.int32), 0, h - 1),
                                         np.clip(xs.astype(np.int32), 0, w - 1)] / dmax)
            for x_, y_ in zip(xs[keep], ys[keep]):
                if reject is not None and reject(float(x_), float(y_)):
                    continue
                out.append((float(x_), float(y_)))
                if len(out) >= count:
                    break
        return out

    # 7,600 sub-pixel dust stars
    for x_, y_ in sample_stars(7600):
        col = pal_cols[rng.choice(len(pal_cols), p=pal_probs)]
        amp = float(rng.uniform(0.22, 0.95) ** 1.6)
        _add_point(sky, x_, y_, col, amp)
    # 720 soft stars
    for x_, y_ in sample_stars(720):
        col = pal_cols[rng.choice(len(pal_cols), p=pal_probs)]
        sig = float(rng.uniform(0.65, 1.55))
        amp = float(rng.uniform(0.40, 1.15))
        _add_gauss(sky, x_, y_, sig, sig, col, amp)
    # 30 hand-placed-feeling hero stars, with restrained four-point glints
    def reject_hero(x_, y_):
        if math.hypot(x_ - moon_px[0], y_ - moon_px[1]) < moon_r_px * 1.10:
            return True
        if ((x_ - canopy_px[0]) / (canopy_rx * 0.95)) ** 2 + ((y_ - canopy_px[1]) / (canopy_ry * 0.95)) ** 2 < 1.0:
            return True
        if y_ > horizon * h - 0.075 * h:
            return True
        return False

    for x_, y_ in sample_stars(30, reject=reject_hero):
        col = pal_cols[rng.choice(len(pal_cols), p=pal_probs)]
        sig = float(rng.uniform(1.15, 2.15))
        amp = float(rng.uniform(0.95, 1.75))
        _add_star_sparkle(sky, x_, y_, sig, col, amp, spike=float(rng.uniform(0.16, 0.32)))

    # --- aurora curtains ----------------------------------------------------
    aur = np.zeros((h, w, 3), np.float32)

    def add_curtain(xa, xb, top_fn, hang, amp, seed, col_top, col_bottom, decay=0.11, phase=0.0):
        x0 = max(0, int(xa * w))
        x1 = min(w, int(xb * w) + 1)
        xs = np.arange(x0, x1, dtype=np.float32)
        xf_c = xs / w
        t = (xf_c - xa) / max(1e-5, xb - xa)
        top_f = top_fn(t, xf_c)
        y0 = max(0, int((top_f.min() - 0.015) * h))
        y1 = min(h, int((top_f.max() + hang + 0.015) * h))
        if x0 >= x1 or y0 >= y1:
            return
        Y = np.arange(y0, y1, dtype=np.float32)[:, None] / h
        Xf = xf_c[None, :]
        hh = Y - top_f[None, :]
        valid = (hh > -0.006) & (hh < hang)
        # 1-D ray striations, bent gently with height so the curtain has folds
        nn = _noise1d(w, seed, base=27, octaves=5, persistence=0.62)
        nn2 = _noise1d(w, seed + 5, base=8, octaves=3, persistence=0.5)
        bend = 0.024 * np.sin(Y * 6.283 * 2.2 + phase) + 0.008 * np.sin(Y * 6.283 * 5.1 + phase * 2.1)
        lookup = np.clip(((Xf + bend) % 1.0) * (w - 1), 0, w - 1).astype(np.int32)
        stri = nn[lookup]
        stri2 = nn2[lookup]
        rays = np.clip((stri - 0.35) / 0.38, 0.0, 1.0) ** 1.45
        rays = 0.10 + 0.90 * rays
        soft = np.exp(-np.maximum(hh, 0.0) / decay) * (1.0 - smoothstep(hang * 0.58, hang, hh))
        edge = smoothstep(-0.003, 0.012, hh) * (1.0 - smoothstep(hang * 0.82, hang, hh))
        alpha = soft * edge * rays * (0.55 + 0.45 * stri2)
        hem = np.exp(-0.5 * ((hh - 0.022) / 0.013) ** 2) * rays * (0.55 + 0.45 * stri2) * 0.30
        alpha = alpha + hem
        x_fade = smoothstep(0.0, 0.14, t) * (1.0 - smoothstep(0.86, 1.0, t))
        alpha = alpha * x_fade[None, :]
        alpha = np.where(valid, alpha, 0.0)
        # colour: luminous cyan-teal fringe under a cooler violet veil
        wv = smoothstep(0.10, 0.95, np.maximum(hh, 0.0) / max(hang, 1e-5))
        col = (np.asarray(col_top, np.float32)[None, None, :] * (1.0 - wv[..., None])
               + np.asarray(col_bottom, np.float32)[None, None, :] * wv[..., None])
        aur[y0:y1, x0:x1] += (alpha * amp)[..., None] * col

    # main left / centre curtain
    add_curtain(
        -0.03, 0.44,
        lambda t, x: 0.040 + 0.115 * t + 0.038 * np.sin(t * 5.2 + 0.3) + 0.015 * np.sin(t * 12.0 + 1.0),
        hang=0.225, amp=0.74, seed=SEED + 301,
        col_top=(0.09, 0.94, 0.90), col_bottom=(0.38, 0.27, 0.96), decay=0.085, phase=0.2,
    )
    # higher, quieter veil above the canopy
    add_curtain(
        0.20, 0.62,
        lambda t, x: 0.010 + 0.070 * t + 0.030 * np.sin(t * 4.8 + 2.0) + 0.012 * np.sin(t * 10.5),
        hang=0.16, amp=0.36, seed=SEED + 302,
        col_top=(0.18, 0.82, 1.00), col_bottom=(0.52, 0.29, 0.95), decay=0.070, phase=1.3,
    )
    # faint lavender ribbon near the moon, kept very restrained
    add_curtain(
        0.62, 1.02,
        lambda t, x: 0.018 + 0.050 * t + 0.018 * np.sin(t * 6.8 + 0.7) + 0.006 * np.sin(t * 14.0),
        hang=0.085, amp=0.16, seed=SEED + 303,
        col_top=(0.34, 0.74, 1.00), col_bottom=(0.54, 0.34, 0.94), decay=0.050, phase=2.0,
    )
    # left lower echo
    add_curtain(
        -0.03, 0.19,
        lambda t, x: 0.195 + 0.070 * t + 0.020 * np.sin(t * 7.5 + 0.5),
        hang=0.11, amp=0.26, seed=SEED + 304,
        col_top=(0.13, 0.80, 0.84), col_bottom=(0.24, 0.36, 0.88), decay=0.060, phase=0.7,
    )
    aur = _blur_float(aur, 1.15)
    sky += aur
    del aur

    # --- moon halo (the moon itself is a 3-D sphere in front) ---------------
    mr = float(moon_r_px)
    rr = np.sqrt((xx - moon_px[0]) ** 2 + (yy - moon_px[1]) ** 2) / mr
    halo = (
        0.42 * np.exp(-0.5 * ((rr - 0.98) / 0.27) ** 2)
        + 0.22 * np.exp(-0.5 * ((rr - 1.22) / 0.58) ** 2)
        + 0.075 * np.exp(-rr / 2.6)
    )
    sky += halo[..., None] * np.array([0.20, 0.31, 0.62], np.float32)
    ice_ring = np.exp(-0.5 * ((rr - 1.48) / 0.025) ** 2) * 0.060
    sky += ice_ring[..., None] * np.array([0.46, 0.56, 0.95], np.float32)
    del rr, halo, ice_ring

    # --- luminous cloud forming the body of the Lumen Tree canopy ------------
    ccx, ccy = canopy_px
    crx, cry = canopy_rx, canopy_ry
    cnoise = _fbm_warped(h, w, 6, 4, 5, 0.58, SEED + 404, warp=0.25)
    cn = smoothstep(0.30, 0.78, cnoise)
    crho = np.sqrt(((xx - ccx) / (crx * 1.12)) ** 2 + ((yy - ccy) / (cry * 1.08)) ** 2)
    cmask = np.exp(-0.5 * (crho / 0.72) ** 2) * (0.20 + 0.80 * cn)
    cmask *= smoothstep(horizon - 0.01, horizon - 0.12, yf)
    # cool cyan on the left, violet body, rose-violet toward the right
    side = smoothstep(-0.9, 0.9, (xx - ccx) / max(crx, 1.0))
    ccol = (np.array([0.20, 0.16, 0.62], np.float32)[None, None, :] * (1.0 - side[..., None])
            + np.array([0.62, 0.20, 0.52], np.float32)[None, None, :] * side[..., None])
    ccol = ccol * 0.72 + np.array([0.10, 0.48, 0.82], np.float32)[None, None, :] * 0.28
    sky += (cmask * 0.47)[..., None] * ccol
    sky += (np.exp(-0.5 * (crho / 1.28) ** 2) * 0.11)[..., None] * np.array([0.22, 0.24, 0.66], np.float32)
    del cnoise, cn, cmask, ccol, crho, side

    # --- two restrained shooting stars --------------------------------------
    _add_shooting_star(sky, (0.157 * w, 0.082 * h), (0.252 * w, 0.147 * h), 1.25,
                       (0.74, 0.90, 1.00), 1.35, power=2.0)
    _add_shooting_star(sky, (0.875 * w, 0.060 * h), (0.842 * w, 0.082 * h), 0.85,
                       (0.80, 0.84, 1.00), 0.65, power=1.8)

    # --- distant-water colour below the horizon ------------------------------
    upper = sky[:hrow].copy()
    need = h - hrow
    if need > 0 and hrow > 4:
        rows = np.clip(hrow - 1 - np.linspace(0, hrow - 1, need), 0, hrow - 1)
        refl = upper[rows.astype(np.int32)].copy()
        # mild vertical smear: 9-tap gaussian along the water depth
        kk = np.exp(-0.5 * (np.arange(-8, 9) / 2.6) ** 2)
        kk /= kk.sum()
        refl = np.stack([np.apply_along_axis(lambda m: np.convolve(m, kk, mode="same"), 0, refl[:, :, c])
                         for c in range(3)], axis=-1)
        sky[hrow:] = refl * 0.46 + np.array([0.008, 0.015, 0.036], np.float32)
        del refl
    # horizon seam softening
    seam_y = np.arange(max(0, hrow - 6), min(h, hrow + 7), dtype=np.float32)[:, None]
    seam = np.exp(-0.5 * ((seam_y - hrow) / 3.0) ** 2)
    sky[max(0, hrow - 6):min(h, hrow + 7)] += seam[..., None] * np.array([0.035, 0.060, 0.085], np.float32) * 0.6

    # tiny dither to kill banding before 8-bit export
    sky += rng.normal(0.0, 0.0022, sky.shape).astype(np.float32)
    sky = np.clip(sky, 0.0, 1.0)
    img8 = (sky * 255.0 + 0.5).astype(np.uint8)
    sky_path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(img8, "RGB").save(sky_path, optimize=True)
    log(f"sky painted in {time.perf_counter() - t0:.1f}s -> {sky_path.name}")
    return {
        "path": str(sky_path),
        "horizon_fraction": round(horizon, 5),
        "seconds": round(time.perf_counter() - t0, 2),
    }


# ---------------------------------------------------------------------------
# camera / projection
# ---------------------------------------------------------------------------
class CameraProjection:
    def __init__(self, cam, width, height):
        self.cam = cam
        self.w = width
        self.h = height
        self.tan_h = cam.data.sensor_width * 0.5 / cam.data.lens
        self.tan_v = self.tan_h * height / width
        m = cam.matrix_world.to_3x3()
        self.right = (m @ Vector((1.0, 0.0, 0.0))).normalized()
        self.up = (m @ Vector((0.0, 1.0, 0.0))).normalized()
        self.fwd = (m @ Vector((0.0, 0.0, -1.0))).normalized()
        self.loc = cam.matrix_world.translation.copy()

    def ray(self, u, v):
        ndx = 2.0 * u - 1.0
        ndy = 1.0 - 2.0 * v
        return (self.fwd + self.right * (ndx * self.tan_h) + self.up * (ndy * self.tan_v)).normalized()

    def unproject(self, u, v, y_plane):
        d = self.ray(u, v)
        t = (y_plane - self.loc.y) / d.y
        return self.loc + d * t

    def unproject_distance(self, u, v, distance):
        return self.loc + self.ray(u, v) * distance

    def project(self, point):
        co = world_to_camera_view(SCENE, self.cam, Vector(point))
        return float(co.x), float(1.0 - co.y), float(co.z)

    def px(self, point):
        x, y, _ = self.project(point)
        return x * self.w, y * self.h


def make_camera():
    global CAM, PROJ
    cam_data = bpy.data.cameras.new("Camera | 42mm portrait")
    cam = bpy.data.objects.new("Camera | Poster 16x9", cam_data)
    COLLECTIONS["11 · Camera"].objects.link(cam)
    cam.location = CAM_LOC
    look_at(cam, CAM_TARGET)
    cam_data.lens = CAM_LENS
    cam_data.sensor_width = 36.0
    cam_data.sensor_fit = "HORIZONTAL"
    cam_data.clip_start = 0.1
    cam_data.clip_end = 5000.0
    cam_data.dof.use_dof = True
    cam_data.dof.focus_distance = 31.8
    cam_data.dof.aperture_fstop = 2.2
    cam_data.dof.aperture_blades = 9
    cam_data.dof.aperture_ratio = 1.0
    SCENE.camera = cam
    CAM = cam
    bpy.context.view_layer.update()
    PROJ = CameraProjection(cam, W, H)
    return cam


def setup_scene(width, height, samples):
    global SCENE, W, H
    W, H = int(width), int(height)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    SCENE = scene
    scene.name = "NOCTILUCA · 群星落潮"
    scene.render.engine = "CYCLES"
    cy = scene.cycles
    cy.device = "CPU"
    cy.samples = int(samples)
    cy.seed = SEED
    cy.use_animated_seed = False
    cy.use_adaptive_sampling = True
    cy.adaptive_threshold = 0.02
    cy.adaptive_min_samples = 16
    cy.use_denoising = True
    cy.denoiser = "OPENIMAGEDENOISE"
    set_attr(cy, "denoising_use_gpu", False)
    set_attr(cy, "denoising_prefilter", "ACCURATE")
    cy.max_bounces = 6
    cy.diffuse_bounces = 2
    cy.glossy_bounces = 4
    cy.transmission_bounces = 4
    cy.volume_bounces = 0
    cy.transparent_max_bounces = 24
    cy.sample_clamp_indirect = 8.0
    cy.sample_clamp_direct = 0.0
    set_attr(cy, "use_auto_tile", True)
    set_attr(cy, "tile_size", 512)
    set_attr(cy, "caustics_reflective", False)
    set_attr(cy, "caustics_refractive", False)
    scene.render.resolution_x = W
    scene.render.resolution_y = H
    scene.render.resolution_percentage = 100
    scene.render.pixel_aspect_x = 1.0
    scene.render.pixel_aspect_y = 1.0
    scene.render.film_transparent = False
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.image_settings.color_depth = "8"
    scene.render.image_settings.compression = 25
    scene.render.dither_intensity = 0.7
    scene.render.use_file_extension = True
    scene.render.use_overwrite = True
    scene.render.threads_mode = "FIXED"
    scene.render.threads = min(24, os.cpu_count() or 24)
    scene.render.fps = 24
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.view_settings.exposure = -0.10
    scene.view_settings.gamma = 1.0
    world = bpy.data.worlds.new("World | Midnight void")
    world.use_nodes = True
    scene.world = world
    bg = world.node_tree.nodes.get("Background")
    bg.inputs[0].default_value = (0.002, 0.003, 0.010, 1.0)
    bg.inputs[1].default_value = 0.25
    bpy.context.preferences.filepaths.save_version = 0
    scene["artwork_title"] = TITLE
    scene["artwork_series"] = "星汐 NOCTILUCA"
    scene["artwork_note"] = "群星落潮的夜晚 / procedural Cycles key art"
    return scene


def make_collections():
    COLLECTIONS.clear()
    names = [
        "01 · Sky & Aurora",
        "02 · Ringed Moon",
        "03 · Somnia Instrument",
        "04 · Lumen Tree",
        "05 · Dream Island",
        "06 · Star Path",
        "07 · Wind-chime Crystals",
        "08 · Mirror Sea",
        "09 · Mist & Atmosphere",
        "10 · Lighting",
        "11 · Camera",
    ]
    for name in names:
        col = bpy.data.collections.new(name)
        SCENE.collection.children.link(col)
        COLLECTIONS[name] = col


def layout_scene():
    horizon = PROJ.project(Vector((0.0, 100000.0, CAM_LOC[2])))[1]
    moon_center = PROJ.unproject(*MOON_SCREEN, MOON_Y)
    a = PROJ.px(moon_center)
    b = PROJ.px(moon_center + PROJ.right * 1.0)
    px_per_world = math.hypot(b[0] - a[0], b[1] - a[1])
    moon_r = MOON_R_FRAC * W / px_per_world
    instrument_center = PROJ.unproject(*INSTRUMENT_SCREEN, INSTRUMENT_Y)
    c0 = PROJ.px(CANOPY_CENTER)
    c1 = PROJ.px(CANOPY_CENTER + PROJ.right * CANOPY_RX)
    c2 = PROJ.px(CANOPY_CENTER + PROJ.up * CANOPY_RZ)
    info = {
        "horizon_frac": horizon,
        "moon_center": moon_center,
        "moon_radius": moon_r,
        "moon_px": (MOON_SCREEN[0] * W, MOON_SCREEN[1] * H),
        "moon_r_px": MOON_R_FRAC * W,
        "instrument_center": instrument_center,
        "canopy_px": c0,
        "canopy_rx_px": abs(c1[0] - c0[0]),
        "canopy_ry_px": abs(c2[1] - c0[1]),
    }
    return info


# ---------------------------------------------------------------------------
# materials
# ---------------------------------------------------------------------------
def _set_input(node, name, value):
    if name not in node.inputs:
        raise KeyError(f"{node.bl_idname} has no input {name!r}")
    node.inputs[name].default_value = value


def make_emission(name, color, strength=1.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    em = nt.nodes.new("ShaderNodeEmission")
    _set_input(em, "Color", (*color[:3], 1.0))
    _set_input(em, "Strength", float(strength))
    nt.links.new(em.outputs[0], out.inputs["Surface"])
    return mat


def make_vcol_emission(name, strength):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    em = nt.nodes.new("ShaderNodeEmission")
    attr = nt.nodes.new("ShaderNodeAttribute")
    attr.attribute_name = "Col"
    _set_input(em, "Strength", float(strength))
    nt.links.new(attr.outputs["Color"], em.inputs["Color"])
    nt.links.new(em.outputs[0], out.inputs["Surface"])
    return mat


def make_principled(name, base, metallic=0.0, roughness=0.5, emission=None,
                    emission_strength=0.0, coat=0.0, transmission=0.0, ior=1.45):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    _set_input(bsdf, "Base Color", (*base[:3], 1.0))
    _set_input(bsdf, "Metallic", float(metallic))
    _set_input(bsdf, "Roughness", float(roughness))
    _set_input(bsdf, "IOR", float(ior))
    _set_input(bsdf, "Coat Weight", float(coat))
    _set_input(bsdf, "Transmission Weight", float(transmission))
    if emission is not None:
        _set_input(bsdf, "Emission Color", (*emission[:3], 1.0))
        _set_input(bsdf, "Emission Strength", float(emission_strength))
    return mat


def make_bark_material():
    mat = bpy.data.materials.new("Lumen Tree | indigo bark, bioluminescent sap")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    _set_input(mp, "Scale", (1.5, 1.5, 0.55))
    nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])
    n1 = nt.nodes.new("ShaderNodeTexNoise")
    _set_input(n1, "Scale", 2.4)
    _set_input(n1, "Detail", 5.0)
    _set_input(n1, "Roughness", 0.62)
    _set_input(n1, "Distortion", 0.25)
    nt.links.new(mp.outputs["Vector"], n1.inputs["Vector"])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.interpolation = "EASE"
    e = ramp.color_ramp.elements
    e[0].position = 0.28
    e[0].color = (0.004, 0.006, 0.022, 1.0)
    e[1].position = 0.78
    e[1].color = (0.030, 0.055, 0.160, 1.0)
    mid = e.new(0.52)
    mid.color = (0.011, 0.017, 0.058, 1.0)
    nt.links.new(n1.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    bump = nt.nodes.new("ShaderNodeBump")
    _set_input(bump, "Strength", 0.35)
    _set_input(bump, "Distance", 0.16)
    nt.links.new(n1.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    n2 = nt.nodes.new("ShaderNodeTexNoise")
    _set_input(n2, "Scale", 3.2)
    _set_input(n2, "Detail", 3.0)
    _set_input(n2, "Roughness", 0.55)
    _set_input(n2, "Distortion", 0.8)
    nt.links.new(mp.outputs["Vector"], n2.inputs["Vector"])
    ramp2 = nt.nodes.new("ShaderNodeValToRGB")
    ramp2.color_ramp.interpolation = "EASE"
    e2 = ramp2.color_ramp.elements
    e2[0].position = 0.57
    e2[0].color = (0.0, 0.0, 0.0, 1.0)
    e2[1].position = 0.79
    e2[1].color = (0.05, 0.46, 0.80, 1.0)
    nt.links.new(n2.outputs["Fac"], ramp2.inputs["Fac"])
    nt.links.new(ramp2.outputs["Color"], bsdf.inputs["Emission Color"])
    _set_input(bsdf, "Emission Strength", 0.6)
    _set_input(bsdf, "Metallic", 0.18)
    _set_input(bsdf, "Roughness", 0.46)
    _set_input(bsdf, "Coat Weight", 0.18)
    return mat


def make_rock_material(name, base_dark, base_light, glow_color, glow_strength):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    _set_input(mp, "Scale", (1.2, 1.2, 1.8))
    nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])
    n1 = nt.nodes.new("ShaderNodeTexNoise")
    _set_input(n1, "Scale", 1.15)
    _set_input(n1, "Detail", 6.0)
    _set_input(n1, "Roughness", 0.64)
    _set_input(n1, "Distortion", 0.35)
    nt.links.new(mp.outputs["Vector"], n1.inputs["Vector"])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.interpolation = "EASE"
    e = ramp.color_ramp.elements
    e[0].position = 0.25
    e[0].color = (*base_dark, 1.0)
    e[1].position = 0.82
    e[1].color = (*base_light, 1.0)
    nt.links.new(n1.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    bump = nt.nodes.new("ShaderNodeBump")
    _set_input(bump, "Strength", 0.38)
    _set_input(bump, "Distance", 0.22)
    nt.links.new(n1.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    _set_input(bsdf, "Roughness", 0.54)
    _set_input(bsdf, "Metallic", 0.10)

    # faint luminous moss on upward-facing surfaces
    geo = nt.nodes.new("ShaderNodeNewGeometry")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(geo.outputs["Normal"], sep.inputs["Vector"])
    nz = nt.nodes.new("ShaderNodeMapRange")
    _set_input(nz, "From Min", 0.30)
    _set_input(nz, "From Max", 0.95)
    _set_input(nz, "To Min", 0.0)
    _set_input(nz, "To Max", 1.0)
    nz.clamp = True
    nt.links.new(sep.outputs["Z"], nz.inputs["Value"])
    n2 = nt.nodes.new("ShaderNodeTexNoise")
    _set_input(n2, "Scale", 2.8)
    _set_input(n2, "Detail", 4.0)
    _set_input(n2, "Roughness", 0.55)
    nt.links.new(mp.outputs["Vector"], n2.inputs["Vector"])
    mr = nt.nodes.new("ShaderNodeMapRange")
    _set_input(mr, "From Min", 0.35)
    _set_input(mr, "From Max", 0.72)
    _set_input(mr, "To Min", 0.0)
    _set_input(mr, "To Max", 1.0)
    mr.clamp = True
    nt.links.new(n2.outputs["Fac"], mr.inputs["Value"])
    mul = nt.nodes.new("ShaderNodeMath")
    mul.operation = "MULTIPLY"
    nt.links.new(nz.outputs["Result"], mul.inputs[0])
    nt.links.new(mr.outputs["Result"], mul.inputs[1])
    mul2 = nt.nodes.new("ShaderNodeMath")
    mul2.operation = "MULTIPLY"
    nt.links.new(mul.outputs[0], mul2.inputs[0])
    mul2.inputs[1].default_value = glow_strength
    _set_input(bsdf, "Emission Color", (*glow_color, 1.0))
    nt.links.new(mul2.outputs[0], bsdf.inputs["Emission Strength"])
    return mat


def make_water_material():
    mat = bpy.data.materials.new("Sea | obsidian mirror, breathing ripples")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    mix = nt.nodes.new("ShaderNodeMixShader")
    diff = nt.nodes.new("ShaderNodeBsdfDiffuse")
    gloss = nt.nodes.new("ShaderNodeBsdfGlossy")
    fres = nt.nodes.new("ShaderNodeFresnel")
    _set_input(fres, "IOR", 1.33)
    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    _set_input(mp, "Scale", (0.34, 1.05, 1.0))
    nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])
    n1 = nt.nodes.new("ShaderNodeTexNoise")
    _set_input(n1, "Scale", 0.85)
    _set_input(n1, "Detail", 5.0)
    _set_input(n1, "Roughness", 0.58)
    _set_input(n1, "Distortion", 0.40)
    nt.links.new(mp.outputs["Vector"], n1.inputs["Vector"])
    bump1 = nt.nodes.new("ShaderNodeBump")
    _set_input(bump1, "Strength", 0.21)
    _set_input(bump1, "Distance", 0.24)
    nt.links.new(n1.outputs["Fac"], bump1.inputs["Height"])

    mp2 = nt.nodes.new("ShaderNodeMapping")
    _set_input(mp2, "Scale", (2.8, 7.2, 1.0))
    nt.links.new(tc.outputs["Object"], mp2.inputs["Vector"])
    n2 = nt.nodes.new("ShaderNodeTexNoise")
    _set_input(n2, "Scale", 1.35)
    _set_input(n2, "Detail", 2.5)
    _set_input(n2, "Roughness", 0.55)
    _set_input(n2, "Distortion", 0.25)
    nt.links.new(mp2.outputs["Vector"], n2.inputs["Vector"])
    bump2 = nt.nodes.new("ShaderNodeBump")
    _set_input(bump2, "Strength", 0.10)
    _set_input(bump2, "Distance", 0.045)
    nt.links.new(n2.outputs["Fac"], bump2.inputs["Height"])
    nt.links.new(bump1.outputs["Normal"], bump2.inputs["Normal"])
    nt.links.new(bump2.outputs["Normal"], gloss.inputs["Normal"])
    nt.links.new(bump2.outputs["Normal"], diff.inputs["Normal"])
    nt.links.new(bump2.outputs["Normal"], fres.inputs["Normal"])

    rr = nt.nodes.new("ShaderNodeMapRange")
    _set_input(rr, "From Min", 0.25)
    _set_input(rr, "From Max", 0.75)
    _set_input(rr, "To Min", 0.028)
    _set_input(rr, "To Max", 0.090)
    rr.clamp = True
    nt.links.new(n1.outputs["Fac"], rr.inputs["Value"])
    nt.links.new(rr.outputs["Result"], gloss.inputs["Roughness"])

    fm = nt.nodes.new("ShaderNodeMapRange")
    _set_input(fm, "From Min", 0.02)
    _set_input(fm, "From Max", 0.92)
    _set_input(fm, "To Min", 0.15)
    _set_input(fm, "To Max", 1.0)
    fm.clamp = True
    nt.links.new(fres.outputs["Fac"], fm.inputs["Value"])
    nt.links.new(fm.outputs["Result"], mix.inputs[0])
    _set_input(gloss, "Color", (0.82, 0.90, 1.0, 1.0))
    _set_input(diff, "Color", (0.003, 0.006, 0.018, 1.0))
    nt.links.new(diff.outputs[0], mix.inputs[1])
    nt.links.new(gloss.outputs[0], mix.inputs[2])
    nt.links.new(mix.outputs[0], out.inputs["Surface"])
    return mat


def make_moon_material():
    mat = bpy.data.materials.new("Moon | blue-violet maria and ice")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    em = nt.nodes.new("ShaderNodeEmission")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    n1 = nt.nodes.new("ShaderNodeTexNoise")
    _set_input(n1, "Scale", 3.0)
    _set_input(n1, "Detail", 8.0)
    _set_input(n1, "Roughness", 0.62)
    _set_input(n1, "Distortion", 0.35)
    nt.links.new(tc.outputs["Generated"], n1.inputs["Vector"])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.interpolation = "EASE"
    elems = ramp.color_ramp.elements
    elems[0].position = 0.30
    elems[0].color = (0.018, 0.028, 0.130, 1.0)
    elems[1].position = 0.78
    elems[1].color = (0.66, 0.76, 1.00, 1.0)
    for pos, col in ((0.46, (0.05, 0.08, 0.36, 1.0)), (0.58, (0.16, 0.22, 0.68, 1.0)),
                     (0.68, (0.36, 0.46, 0.95, 1.0))):
        el = elems.new(pos)
        el.color = col
    nt.links.new(n1.outputs["Fac"], ramp.inputs["Fac"])

    vor = nt.nodes.new("ShaderNodeTexVoronoi")
    _set_input(vor, "Scale", 8.0)
    _set_input(vor, "Randomness", 1.0)
    nt.links.new(tc.outputs["Generated"], vor.inputs["Vector"])
    vr = nt.nodes.new("ShaderNodeValToRGB")
    vr.color_ramp.interpolation = "EASE"
    ve = vr.color_ramp.elements
    ve[0].position = 0.10
    ve[0].color = (0.74, 0.74, 0.74, 1.0)
    ve[1].position = 0.85
    ve[1].color = (1.0, 1.0, 1.0, 1.0)
    ve.new(0.38).color = (0.97, 0.97, 0.97, 1.0)
    nt.links.new(vor.outputs["Distance"], vr.inputs["Fac"])
    mul = nt.nodes.new("ShaderNodeMixRGB")
    mul.blend_type = "MULTIPLY"
    mul.inputs["Fac"].default_value = 1.0
    nt.links.new(ramp.outputs["Color"], mul.inputs["Color1"])
    nt.links.new(vr.outputs["Color"], mul.inputs["Color2"])

    lw = nt.nodes.new("ShaderNodeLayerWeight")
    _set_input(lw, "Blend", 0.5)
    lim = nt.nodes.new("ShaderNodeMapRange")
    _set_input(lim, "From Min", 0.0)
    _set_input(lim, "From Max", 1.0)
    _set_input(lim, "To Min", 1.0)
    _set_input(lim, "To Max", 0.48)
    lim.clamp = True
    nt.links.new(lw.outputs["Fresnel"], lim.inputs["Value"])
    mul2 = nt.nodes.new("ShaderNodeMixRGB")
    mul2.blend_type = "MULTIPLY"
    mul2.inputs["Fac"].default_value = 1.0
    nt.links.new(mul.outputs["Color"], mul2.inputs["Color1"])
    nt.links.new(lim.outputs["Result"], mul2.inputs["Color2"])

    geo = nt.nodes.new("ShaderNodeNewGeometry")
    dot = nt.nodes.new("ShaderNodeVectorMath")
    dot.operation = "DOT_PRODUCT"
    dot.inputs[1].default_value = (-0.36, -0.44, 0.82)
    nt.links.new(geo.outputs["Normal"], dot.inputs[0])
    dr = nt.nodes.new("ShaderNodeMapRange")
    _set_input(dr, "From Min", -0.35)
    _set_input(dr, "From Max", 0.9)
    _set_input(dr, "To Min", 0.30)
    _set_input(dr, "To Max", 1.0)
    dr.clamp = True
    nt.links.new(dot.outputs["Value"], dr.inputs["Value"])
    mul3 = nt.nodes.new("ShaderNodeMixRGB")
    mul3.blend_type = "MULTIPLY"
    mul3.inputs["Fac"].default_value = 1.0
    nt.links.new(mul2.outputs["Color"], mul3.inputs["Color1"])
    nt.links.new(dr.outputs["Result"], mul3.inputs["Color2"])
    nt.links.new(mul3.outputs["Color"], em.inputs["Color"])
    _set_input(em, "Strength", 1.75)
    nt.links.new(em.outputs[0], out.inputs["Surface"])
    return mat


def make_ring_dust_material():
    mat = bpy.data.materials.new("Moon ring | icy dust and ringlets")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    mix = nt.nodes.new("ShaderNodeMixShader")
    trans = nt.nodes.new("ShaderNodeBsdfTransparent")
    em = nt.nodes.new("ShaderNodeEmission")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(tc.outputs["UV"], sep.inputs["Vector"])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.interpolation = "LINEAR"
    bands = [
        (0.00, 0.0), (0.045, 0.22), (0.085, 0.92), (0.125, 0.12), (0.18, 0.64),
        (0.235, 0.10), (0.30, 0.88), (0.35, 0.16), (0.42, 0.56), (0.475, 0.08),
        (0.54, 0.78), (0.59, 0.14), (0.66, 0.92), (0.705, 0.10), (0.76, 0.55),
        (0.81, 0.12), (0.87, 0.58), (0.92, 0.14), (0.965, 0.32), (1.00, 0.0),
    ]
    e = ramp.color_ramp.elements
    e[0].position, e[0].color = bands[0][0], (bands[0][1],) * 3 + (1.0,)
    e[1].position, e[1].color = bands[-1][0], (bands[-1][1],) * 3 + (1.0,)
    for pos, val in bands[1:-1]:
        el = e.new(pos)
        el.color = (val, val, val, 1.0)
    nt.links.new(sep.outputs["X"], ramp.inputs["Fac"])

    mp = nt.nodes.new("ShaderNodeMapping")
    _set_input(mp, "Scale", (42.0, 3.0, 1.0))
    nt.links.new(tc.outputs["UV"], mp.inputs["Vector"])
    nz = nt.nodes.new("ShaderNodeTexNoise")
    _set_input(nz, "Scale", 1.0)
    _set_input(nz, "Detail", 2.5)
    _set_input(nz, "Roughness", 0.55)
    nt.links.new(mp.outputs["Vector"], nz.inputs["Vector"])
    nr = nt.nodes.new("ShaderNodeMapRange")
    _set_input(nr, "From Min", 0.28)
    _set_input(nr, "From Max", 0.72)
    _set_input(nr, "To Min", 0.48)
    _set_input(nr, "To Max", 1.0)
    nr.clamp = True
    nt.links.new(nz.outputs["Fac"], nr.inputs["Value"])
    mul = nt.nodes.new("ShaderNodeMath")
    mul.operation = "MULTIPLY"
    nt.links.new(ramp.outputs["Color"], mul.inputs[0])
    nt.links.new(nr.outputs["Result"], mul.inputs[1])
    mul2 = nt.nodes.new("ShaderNodeMath")
    mul2.operation = "MULTIPLY"
    nt.links.new(mul.outputs[0], mul2.inputs[0])
    mul2.inputs[1].default_value = 0.64
    nt.links.new(mul2.outputs[0], mix.inputs[0])
    nt.links.new(trans.outputs[0], mix.inputs[1])
    nt.links.new(em.outputs[0], mix.inputs[2])

    colramp = nt.nodes.new("ShaderNodeValToRGB")
    colramp.color_ramp.interpolation = "EASE"
    ce = colramp.color_ramp.elements
    ce[0].position = 0.0
    ce[0].color = (0.34, 0.54, 1.0, 1.0)
    ce[1].position = 1.0
    ce[1].color = (1.0, 0.62, 0.78, 1.0)
    ce.new(0.5).color = (0.60, 0.50, 1.0, 1.0)
    nt.links.new(sep.outputs["X"], colramp.inputs["Fac"])
    nt.links.new(colramp.outputs["Color"], em.inputs["Color"])
    _set_input(em, "Strength", 1.3)
    nt.links.new(mix.outputs[0], out.inputs["Surface"])
    set_attr(mat, "surface_render_method", "DITHERED")
    return mat


def make_mist_material(name, color, strength, density):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    mix = nt.nodes.new("ShaderNodeMixShader")
    trans = nt.nodes.new("ShaderNodeBsdfTransparent")
    em = nt.nodes.new("ShaderNodeEmission")
    _set_input(em, "Color", (*color, 1.0))
    _set_input(em, "Strength", strength)
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(tc.outputs["Generated"], sep.inputs["Vector"])
    # soft vertical belly, transparent at the top and bottom
    fy = nt.nodes.new("ShaderNodeValToRGB")
    fy.color_ramp.interpolation = "EASE"
    ye = fy.color_ramp.elements
    ye[0].position = 0.02
    ye[0].color = (0, 0, 0, 1)
    ye[1].position = 0.98
    ye[1].color = (0, 0, 0, 1)
    for pos, val in ((0.26, 0.55), (0.48, 1.0), (0.68, 0.62)):
        el = ye.new(pos)
        el.color = (val, val, val, 1.0)
    nt.links.new(sep.outputs["Y"], fy.inputs["Fac"])
    fx = nt.nodes.new("ShaderNodeValToRGB")
    fx.color_ramp.interpolation = "EASE"
    xe = fx.color_ramp.elements
    xe[0].position = 0.0
    xe[0].color = (0, 0, 0, 1)
    xe[1].position = 1.0
    xe[1].color = (0, 0, 0, 1)
    for pos, val in ((0.12, 1.0), (0.88, 1.0)):
        el = xe.new(pos)
        el.color = (val, val, val, 1.0)
    nt.links.new(sep.outputs["X"], fx.inputs["Fac"])
    mp = nt.nodes.new("ShaderNodeMapping")
    _set_input(mp, "Scale", (5.0, 1.8, 1.0))
    nt.links.new(tc.outputs["Generated"], mp.inputs["Vector"])
    nz = nt.nodes.new("ShaderNodeTexNoise")
    _set_input(nz, "Scale", 1.3)
    _set_input(nz, "Detail", 4.0)
    _set_input(nz, "Roughness", 0.58)
    _set_input(nz, "Distortion", 0.4)
    nt.links.new(mp.outputs["Vector"], nz.inputs["Vector"])
    nr = nt.nodes.new("ShaderNodeMapRange")
    _set_input(nr, "From Min", 0.30)
    _set_input(nr, "From Max", 0.72)
    _set_input(nr, "To Min", 0.25)
    _set_input(nr, "To Max", 1.0)
    nr.clamp = True
    nt.links.new(nz.outputs["Fac"], nr.inputs["Value"])
    m1 = nt.nodes.new("ShaderNodeMath")
    m1.operation = "MULTIPLY"
    nt.links.new(fy.outputs["Color"], m1.inputs[0])
    nt.links.new(fx.outputs["Color"], m1.inputs[1])
    m2 = nt.nodes.new("ShaderNodeMath")
    m2.operation = "MULTIPLY"
    nt.links.new(m1.outputs[0], m2.inputs[0])
    nt.links.new(nr.outputs["Result"], m2.inputs[1])
    m3 = nt.nodes.new("ShaderNodeMath")
    m3.operation = "MULTIPLY"
    nt.links.new(m2.outputs[0], m3.inputs[0])
    m3.inputs[1].default_value = density
    nt.links.new(m3.outputs[0], mix.inputs[0])
    nt.links.new(trans.outputs[0], mix.inputs[1])
    nt.links.new(em.outputs[0], mix.inputs[2])
    nt.links.new(mix.outputs[0], out.inputs["Surface"])
    return mat


def make_crystal_material(name, color, strength):
    mat = make_principled(
        name,
        base=(color[0] * 0.16, color[1] * 0.16, color[2] * 0.20),
        metallic=0.25,
        roughness=0.075,
        emission=color,
        emission_strength=strength,
        coat=0.45,
        transmission=0.28,
        ior=1.45,
    )
    return mat


# ---------------------------------------------------------------------------
# geometry helpers
# ---------------------------------------------------------------------------
def new_mesh_obj(name, verts, faces, mat, col_name, smooth=True, vcol=None, uvs=None):
    mesh = bpy.data.meshes.new(name + " · mesh")
    if isinstance(verts, np.ndarray):
        verts = verts.tolist()
    if isinstance(faces, np.ndarray):
        faces = faces.tolist()
    mesh.from_pydata(verts, [], faces)
    mesh.update(calc_edges=True)
    if smooth and len(mesh.polygons):
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    if mat is not None:
        mesh.materials.append(mat)
    if vcol is not None:
        arr = np.asarray(vcol, np.float32)
        if arr.shape[1] == 3:
            arr = np.concatenate([arr, np.ones((arr.shape[0], 1), np.float32)], axis=1)
        attr = mesh.color_attributes.new(name="Col", type="FLOAT_COLOR", domain="POINT")
        attr.data.foreach_set("color", arr.reshape(-1))
    if uvs is not None:
        uv = mesh.uv_layers.new(name="UVMap")
        uv.data.foreach_set("uv", np.asarray(uvs, np.float32).reshape(-1))
    obj = bpy.data.objects.new(name, mesh)
    COLLECTIONS[col_name].objects.link(obj)
    return obj


def catmull_rom(points, per_seg=12, closed=False):
    p = np.asarray(points, np.float64)
    n = len(p)
    if n < 2:
        return p
    segs = n if closed else n - 1
    out = []
    for i in range(segs):
        p0 = p[(i - 1) % n] if closed else p[max(i - 1, 0)]
        p1 = p[i]
        p2 = p[(i + 1) % n] if closed else p[min(i + 1, n - 1)]
        p3 = p[(i + 2) % n] if closed else p[min(i + 2, n - 1)]
        ts = np.linspace(0.0, 1.0, per_seg, endpoint=False)
        for t in ts:
            t2, t3 = t * t, t * t * t
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2
                              + (-p0 + 3 * p1 - 3 * p2 + p3) * t3))
    if not closed:
        out.append(p[-1])
    return np.asarray(out, np.float64)


def resample_radii(points_ctrl, radii_ctrl, points_resampled, closed=False):
    pc = np.asarray(points_ctrl, np.float64)
    pr = np.asarray(points_resampled, np.float64)
    if closed:
        pc = np.vstack([pc, pc[0]])
        radii_ctrl = list(radii_ctrl) + [radii_ctrl[0]]
    s_ctrl = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(pc, axis=0), axis=1))])
    s_res = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(pr, axis=0), axis=1))])
    s_res *= s_ctrl[-1] / max(s_res[-1], 1e-9)
    return np.interp(s_res, s_ctrl, np.asarray(radii_ctrl, np.float64))


def tube_arrays(points, radii, sides=12, cap=True, noise_amp=0.0, seed=0.0):
    pts = np.asarray(points, np.float64)
    rr = np.asarray(radii, np.float64)
    n = len(pts)
    tang = np.gradient(pts, axis=0)
    tang /= (np.linalg.norm(tang, axis=1, keepdims=True) + 1e-9)
    nrm = np.cross(tang[0], np.array([0.0, 0.0, 1.0]))
    if np.linalg.norm(nrm) < 1e-4:
        nrm = np.cross(tang[0], np.array([0.0, 1.0, 0.0]))
    nrm /= np.linalg.norm(nrm)
    verts = []
    for i in range(n):
        t = tang[i]
        nrm = nrm - t * np.dot(nrm, t)
        ln = np.linalg.norm(nrm)
        if ln < 1e-5:
            nrm = np.cross(t, np.array([0.0, 0.0, 1.0]))
            if np.linalg.norm(nrm) < 1e-5:
                nrm = np.cross(t, np.array([1.0, 0.0, 0.0]))
            ln = np.linalg.norm(nrm)
        nrm /= ln
        binrm = np.cross(t, nrm)
        for j in range(sides):
            ang = 2.0 * math.pi * j / sides
            rad = rr[i] * (1.0 + noise_amp * (0.6 * math.sin(3.0 * ang + i * 0.37 + seed)
                                              + 0.4 * math.sin(5.0 * ang - i * 0.21 + seed * 1.7)))
            verts.append(pts[i] + rad * (math.cos(ang) * nrm + math.sin(ang) * binrm))
    faces = []
    for i in range(n - 1):
        for j in range(sides):
            a = i * sides + j
            b = i * sides + (j + 1) % sides
            c = (i + 1) * sides + (j + 1) % sides
            d = (i + 1) * sides + j
            faces.append((a, b, c, d))
    if cap:
        c0 = len(verts)
        verts.append(pts[0])
        c1 = len(verts)
        verts.append(pts[-1])
        for j in range(sides):
            faces.append((c0, (j + 1) % sides, j))
            a = (n - 1) * sides + j
            b = (n - 1) * sides + (j + 1) % sides
            faces.append((c1, a, b))
    return np.asarray(verts, np.float32), faces


def add_tube_obj(name, points, radii, mat, col_name, sides=12, per_seg=8,
                 noise_amp=0.0, seed=0.0, closed=False, smooth=True, cap=True):
    ctrl = np.asarray(points, np.float64)
    pts = catmull_rom(ctrl, per_seg=per_seg, closed=closed)
    if closed:
        pts = pts[:-1] if np.allclose(pts[0], pts[-1]) else pts
    rr = resample_radii(ctrl, radii, pts, closed=closed)
    verts, faces = tube_arrays(pts, rr, sides=sides, cap=cap, noise_amp=noise_amp, seed=seed)
    return new_mesh_obj(name, verts, faces, mat, col_name, smooth=smooth)


def add_curve_obj(name, points, radius, mat, col_name, cyclic=False, per_seg=6):
    pts = catmull_rom(points, per_seg=per_seg, closed=cyclic)
    cu = bpy.data.curves.new(name + " · curve", "CURVE")
    cu.dimensions = "3D"
    cu.resolution_u = 1
    cu.bevel_depth = float(radius)
    cu.bevel_resolution = 2
    cu.use_fill_caps = True
    sp = cu.splines.new("POLY")
    sp.points.add(len(pts) - 1)
    for i, p in enumerate(pts):
        sp.points[i].co = (float(p[0]), float(p[1]), float(p[2]), 1.0)
    sp.use_cyclic_u = bool(cyclic)
    ob = bpy.data.objects.new(name, cu)
    COLLECTIONS[col_name].objects.link(ob)
    cu.materials.append(mat)
    return ob


def torus_arrays(center, u, v, R, r, n_major=160, n_minor=10, arc=None, twist=0.0):
    center = np.asarray(center, np.float64)
    u = np.asarray(u, np.float64)
    v = np.asarray(v, np.float64)
    u /= np.linalg.norm(u)
    v = v - u * np.dot(u, v)
    v /= np.linalg.norm(v)
    w = np.cross(u, v)
    if arc is None:
        theta = np.linspace(0.0, 2.0 * math.pi, n_major, endpoint=False)
        closed = True
    else:
        theta = np.linspace(arc[0], arc[1], n_major)
        closed = False
    phi = np.linspace(0.0, 2.0 * math.pi, n_minor, endpoint=False)
    verts = []
    for th in theta:
        radial = math.cos(th) * u + math.sin(th) * v
        c = center + R * radial
        for ph in phi:
            verts.append(c + r * (math.cos(ph) * radial + math.sin(ph) * w))
    faces = []
    nm = n_major
    count = nm if closed else nm - 1
    for i in range(count):
        ni = (i + 1) % nm
        for j in range(n_minor):
            nj = (j + 1) % n_minor
            faces.append((i * n_minor + j, ni * n_minor + j, ni * n_minor + nj, i * n_minor + nj))
    if not closed:
        c0 = len(verts)
        verts.append(center + R * (math.cos(theta[0]) * u + math.sin(theta[0]) * v))
        c1 = len(verts)
        verts.append(center + R * (math.cos(theta[-1]) * u + math.sin(theta[-1]) * v))
        for j in range(n_minor):
            nj = (j + 1) % n_minor
            faces.append((c0, j, nj))
            a = (nm - 1) * n_minor + j
            b = (nm - 1) * n_minor + nj
            faces.append((c1, b, a))
    return np.asarray(verts, np.float32), faces


def add_torus_obj(name, center, u, v, R, r, mat, col_name, n_major=160, n_minor=10, arc=None):
    verts, faces = torus_arrays(center, u, v, R, r, n_major=n_major, n_minor=n_minor, arc=arc)
    return new_mesh_obj(name, verts, faces, mat, col_name, smooth=True)


def annulus_arrays(center, u, v, r_in, r_out, n_rad=22, n_ang=256):
    center = np.asarray(center, np.float64)
    u = np.asarray(u, np.float64)
    v = np.asarray(v, np.float64)
    u /= np.linalg.norm(u)
    v = v - u * np.dot(u, v)
    v /= np.linalg.norm(v)
    rs = np.linspace(r_in, r_out, n_rad + 1)
    angs = np.linspace(0.0, 2.0 * math.pi, n_ang + 1)
    verts = []
    uvs_v = []
    for i, rr in enumerate(rs):
        for j, th in enumerate(angs):
            verts.append(center + rr * (math.cos(th) * u + math.sin(th) * v))
            uvs_v.append(((rr - r_in) / (r_out - r_in), j / n_ang))
    faces = []
    for i in range(n_rad):
        for j in range(n_ang):
            a = i * (n_ang + 1) + j
            b = a + 1
            c = (i + 1) * (n_ang + 1) + j + 1
            d = (i + 1) * (n_ang + 1) + j
            faces.append((a, b, c, d))
    faces_arr = np.asarray(faces, np.int32)
    loop_uvs = np.asarray(uvs_v, np.float32)[faces_arr.reshape(-1)]
    return np.asarray(verts, np.float32), faces, loop_uvs


def add_annulus_obj(name, center, u, v, r_in, r_out, mat, col_name, n_rad=22, n_ang=256):
    verts, faces, loop_uvs = annulus_arrays(center, u, v, r_in, r_out, n_rad, n_ang)
    return new_mesh_obj(name, verts, faces, mat, col_name, smooth=True, uvs=loop_uvs)


_ICO_CACHE = {}


def ico_template(subdivisions=1):
    if subdivisions in _ICO_CACHE:
        return _ICO_CACHE[subdivisions]
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdivisions, radius=1.0)
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()
    tv = np.asarray([v.co[:] for v in bm.verts], np.float32)
    tf = np.asarray([[v.index for v in f.verts] for f in bm.faces], np.int32)
    bm.free()
    _ICO_CACHE[subdivisions] = (tv, tf)
    return tv, tf


def add_particle_mesh(name, pos, radii, colors, mat, col_name, template=None, smooth=True):
    pos = np.asarray(pos, np.float32)
    n = len(pos)
    if n == 0:
        return None
    if template is None:
        template = ico_template(1)
    tv, tf = template
    m = len(tv)
    radii = np.asarray(radii, np.float32)
    if radii.ndim == 1:
        scales = np.repeat(radii[:, None], 3, axis=1)
    else:
        scales = radii
    verts = pos[:, None, :] + scales[:, None, :] * tv[None, :, :]
    faces = (tf[None, :, :] + (np.arange(n, dtype=np.int32) * m)[:, None, None]).reshape(-1, 3)
    colors = np.asarray(colors, np.float32)
    if colors.ndim == 1:
        colors = np.tile(colors[None, :], (n, 1))
    vcol = np.repeat(colors, m, axis=0)
    return new_mesh_obj(name, verts.reshape(-1, 3), faces, mat, col_name, smooth=smooth, vcol=vcol)


def add_billboard(name, center, width, height, mat, col_name, right=None, up=None):
    if right is None:
        right = PROJ.right
    if up is None:
        up = PROJ.up
    c = Vector(center)
    verts = [
        c - right * (width * 0.5) - up * (height * 0.5),
        c + right * (width * 0.5) - up * (height * 0.5),
        c + right * (width * 0.5) + up * (height * 0.5),
        c - right * (width * 0.5) + up * (height * 0.5),
    ]
    obj = new_mesh_obj(name, [tuple(v) for v in verts], [(0, 1, 2, 3)], mat, col_name, smooth=False)
    return obj


def island_height(x, y, cx, cy, rx, ry, plateau_h):
    d = math.sqrt(((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2)
    s = float(smoothstep(0.50, 0.94, np.array([d]))[0])
    s2 = float(smoothstep(0.84, 1.0, np.array([d]))[0])
    return plateau_h * (1.0 - s) - 0.45 * s2


def add_island(name, cx, cy, rx, ry, plateau_h, mat, col_name, seed=0.0, nt=160, nr=30):
    theta = np.linspace(0.0, 2.0 * math.pi, nt, endpoint=False)
    radius_mod = (1.0 + 0.10 * np.sin(3.0 * theta + seed) + 0.060 * np.sin(5.0 * theta + seed * 0.7 + 1.1)
                  + 0.035 * np.sin(9.0 * theta + seed * 1.9 + 0.4))
    verts = []
    # centre
    zc = plateau_h + 0.08 * float(mnoise.noise(Vector((cx * 0.4, cy * 0.4, seed))))
    verts.append((cx, cy, zc))
    for i in range(1, nr + 1):
        rf = i / nr
        for j in range(nt):
            th = theta[j]
            rr = rf * radius_mod[j]
            x = cx + rx * rr * math.cos(th)
            y = cy + ry * rr * math.sin(th)
            z = plateau_h * (1.0 - float(smoothstep(0.50, 0.94, np.array([rf]))[0])) - 0.45 * float(smoothstep(0.84, 1.0, np.array([rf]))[0])
            fall = 1.0 - float(smoothstep(0.78, 1.0, np.array([rf]))[0])
            z += (0.13 * float(mnoise.noise(Vector((x * 0.55, y * 0.55, 4.3 + seed))))
                  + 0.055 * float(mnoise.noise(Vector((x * 1.6, y * 1.6, 9.1 + seed))))) * fall
            # small rim of wet rock slightly above the sea
            if rf > 0.96:
                z = max(z, -0.10)
            verts.append((x, y, z))
    faces = []
    for j in range(nt):
        faces.append((0, 1 + j, 1 + (j + 1) % nt))
    for i in range(nr - 1):
        a0 = 1 + i * nt
        b0 = 1 + (i + 1) * nt
        for j in range(nt):
            j1 = (j + 1) % nt
            faces.append((a0 + j, b0 + j, b0 + j1, a0 + j1))
    return new_mesh_obj(name, verts, faces, mat, col_name, smooth=True)


def crystal_arrays(base, height, width, sides=6, direction=1.0, tilt=(0.0, 0.0), rot_z=0.0):
    """Elongated hexagonal crystal. direction=-1 hangs downward from base."""
    h = float(height) * float(direction)
    w = float(width)
    rings = [(0.0, 0.03 * w), (0.27 * h, 0.92 * w), (0.68 * h, w), (1.0 * h, 0.02 * w)]
    rx, ry = tilt
    cz, sz = math.cos(rot_z), math.sin(rot_z)
    cx_, sx_ = math.cos(rx), math.sin(rx)
    cy_, sy_ = math.cos(ry), math.sin(ry)
    verts = []
    for k, (z, rad) in enumerate(rings):
        if k in (0, 3):
            pts = [(0.0, 0.0, z)]
        else:
            pts = []
            for j in range(sides):
                ang = 2.0 * math.pi * j / sides + (0.25 if k == 1 else 0.0)
                pts.append((rad * math.cos(ang), rad * math.sin(ang), z + 0.03 * h * math.sin(ang * 2.0 + 0.7)))
        for (x, y, zz) in pts:
            # rotate X, Y, then Z
            y1 = y * cx_ - zz * sx_
            z1 = y * sx_ + zz * cx_
            x2 = x * cy_ + z1 * sy_
            z2 = -x * sy_ + z1 * cy_
            x3 = x2 * cz - y1 * sz
            y3 = x2 * sz + y1 * cz
            verts.append((base[0] + x3, base[1] + y3, base[2] + z2))
    faces = []
    # tip to first ring
    for j in range(sides):
        faces.append((0, 1 + j, 1 + (j + 1) % sides))
    # ring1 -> ring2
    for j in range(sides):
        a = 1 + j
        b = 1 + (j + 1) % sides
        c = 1 + sides + (j + 1) % sides
        d = 1 + sides + j
        faces.append((a, b, c, d))
    # ring3 -> tip
    tip = len(verts) - 1
    for j in range(sides):
        faces.append((1 + sides + j, 1 + sides + (j + 1) % sides, tip))
    return np.asarray(verts, np.float32), faces


def add_crystal(name, base, height, width, mat, col_name, direction=1.0, tilt=(0.0, 0.0), rot_z=0.0):
    verts, faces = crystal_arrays(base, height, width, direction=direction, tilt=tilt, rot_z=rot_z)
    return new_mesh_obj(name, verts, faces, mat, col_name, smooth=False)


# ---------------------------------------------------------------------------
# scene parts
# ---------------------------------------------------------------------------
PAL = {
    "cyan": np.array([0.045, 0.55, 1.00], np.float32),
    "azure": np.array([0.035, 0.24, 1.00], np.float32),
    "violet": np.array([0.27, 0.12, 1.00], np.float32),
    "magenta": np.array([1.00, 0.10, 0.55], np.float32),
    "pink": np.array([1.00, 0.30, 0.52], np.float32),
    "gold": np.array([1.00, 0.62, 0.26], np.float32),
    "white": np.array([0.64, 0.85, 1.00], np.float32),
    "lilac": np.array([0.55, 0.40, 1.00], np.float32),
    "teal": np.array([0.035, 0.75, 0.72], np.float32),
}


def pick_colors(rng, names, probs=None):
    names = list(names)
    probs = np.asarray(probs if probs is not None else [1.0] * len(names), np.float64)
    probs = probs / probs.sum()
    idx = rng.choice(len(names), size=1, p=probs)[0] if False else rng.choice(len(names), p=probs)
    return PAL[names[idx]]


def build_backdrop(sky_path: Path, sky_mat):
    sky = bpy.data.images.load(str(sky_path), check_existing=False)
    sky.name = "Sky painting | aurora, nebula, star field"
    sky.colorspace_settings.name = "sRGB"
    sky.pack()
    tex = sky_mat.node_tree.nodes.new("ShaderNodeTexImage")
    tex.image = sky
    tex.interpolation = "Cubic"
    tex.extension = "EXTEND"
    tex.location = (-380, 80)
    em = sky_mat.node_tree.nodes.get("Emission")
    out = sky_mat.node_tree.nodes.get("Material Output")
    sky_mat.node_tree.links.new(tex.outputs["Color"], em.inputs["Color"])
    sky_mat.node_tree.links.new(em.outputs[0], out.inputs["Surface"])

    d = 400.0
    corners = []
    uvs = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]
    for (u, v) in ((0.0, 1.0), (1.0, 1.0), (1.0, 0.0), (0.0, 0.0)):
        corners.append(PROJ.loc + PROJ.ray(u, v) * d)
    obj = new_mesh_obj("Sky | painted aurora veil", [tuple(c) for c in corners], [(0, 1, 2, 3)],
                       sky_mat, "01 · Sky & Aurora", smooth=False,
                       uvs=np.asarray(uvs, np.float32).reshape(-1))
    set_attr(obj, "visible_diffuse", False)
    set_attr(obj, "visible_shadow", False)
    set_attr(obj, "visible_transmission", False)
    set_attr(obj, "visible_volume_scatter", False)
    set_attr(obj, "visible_glossy", True)
    return obj


def make_sky_material():
    mat = bpy.data.materials.new("Sky | emission backdrop")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.name = "Material Output"
    em = nt.nodes.new("ShaderNodeEmission")
    em.name = "Emission"
    _set_input(em, "Strength", 0.9)
    nt.links.new(em.outputs[0], out.inputs["Surface"])
    return mat


def build_moon(moon_center, moon_r, moon_mat, dust_mat):
    col = "02 · Ringed Moon"
    bpy.ops.mesh.primitive_uv_sphere_add(segments=128, ring_count=64, radius=float(moon_r),
                                         location=tuple(moon_center))
    moon = bpy.context.object
    moon.name = "Moon | ringed blue-violet giant"
    for c in list(moon.users_collection):
        c.objects.unlink(moon)
    COLLECTIONS[col].objects.link(moon)
    moon.data.materials.append(moon_mat)
    moon.data.polygons.foreach_set("use_smooth", [True] * len(moon.data.polygons))
    moon["note"] = "Procedural maria, limb and directional shading; emission only."

    theta = math.radians(37.0)
    phi = math.radians(-17.0)
    u = Vector((math.cos(phi), math.sin(phi), 0.0))
    v = Vector((-math.sin(phi) * math.cos(theta), math.cos(phi) * math.cos(theta), math.sin(theta)))
    # dusty ringlets
    dust = add_annulus_obj("Moon ring | translucent ringlets", moon_center, u, v,
                           moon_r * 1.31, moon_r * 2.11, dust_mat, col, n_rad=26, n_ang=288)
    set_attr(dust, "visible_shadow", False)
    # crisp icy ring edges
    rings = [
        ("Moon ring | inner ice thread", 1.435, 0.018, make_emission("Moon ring | ice blue", (0.30, 0.58, 1.0), 1.7)),
        ("Moon ring | violet thread", 1.635, 0.012, make_emission("Moon ring | violet", (0.56, 0.36, 1.0), 1.45)),
        ("Moon ring | pale gold thread", 1.825, 0.010, make_emission("Moon ring | pale gold", (1.0, 0.68, 0.44), 1.25)),
        ("Moon ring | outer silver thread", 2.045, 0.015, make_emission("Moon ring | outer silver", (0.55, 0.74, 1.0), 1.55)),
    ]
    for name, mult, rr, mat in rings:
        ob = add_torus_obj(name, moon_center, u, v, moon_r * mult, moon_r * rr, mat, col,
                           n_major=240, n_minor=8)
        set_attr(ob, "visible_shadow", False)
    return moon


def build_water(water_mat):
    col = "08 · Mirror Sea"
    verts = [(-320.0, -90.0, 0.0), (320.0, -90.0, 0.0), (320.0, 560.0, 0.0), (-320.0, 560.0, 0.0)]
    obj = new_mesh_obj("Sea | obsidian mirror of falling stars", verts, [(0, 1, 2, 3)], water_mat, col, smooth=False)
    obj["note"] = "One square kilometre of glossy, rippled water; no texture maps."
    return obj


def add_rock(name, loc, scale, rot, mat, col_name):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3, radius=1.0, location=tuple(loc))
    ob = bpy.context.object
    ob.name = name
    for c in list(ob.users_collection):
        c.objects.unlink(ob)
    COLLECTIONS[col_name].objects.link(ob)
    ob.scale = scale
    ob.rotation_euler = rot
    ob.data.materials.append(mat)
    ob.data.polygons.foreach_set("use_smooth", [True] * len(ob.data.polygons))
    return ob


def build_island(rock_mat, glow_mat, gold_mat, particle_mat, water_glow_mat):
    col = "05 · Dream Island"
    island = add_island("Dream Island | moss-dark cradle", ISLAND_CENTER.x, ISLAND_CENTER.y,
                        ISLAND_RX, ISLAND_RY, 1.15, rock_mat, col, seed=1.7)
    # faint bioluminescent shoreline (deliberately broken, not a neon outline)
    nt = 180
    th = np.linspace(0.0, 2.0 * math.pi, nt, endpoint=False)
    rad_mod = 1.0 + 0.10 * np.sin(3.0 * th + 1.7) + 0.060 * np.sin(5.0 * th + 2.29) + 0.035 * np.sin(9.0 * th + 3.63)
    shore_pts = []
    for k in range(nt):
        x = ISLAND_CENTER.x + ISLAND_RX * 0.985 * rad_mod[k] * math.cos(th[k])
        y = ISLAND_CENTER.y + ISLAND_RY * 0.985 * rad_mod[k] * math.sin(th[k])
        shore_pts.append((x, y, 0.025 + 0.012 * math.sin(th[k] * 13.0)))
    add_curve_obj("Shore | faint cyan tideline", shore_pts, 0.011, glow_mat, col, cyclic=True, per_seg=2)

    rng = np.random.default_rng(SEED + 501)
    # sparkling shoreline dust
    th2 = rng.uniform(0, 2 * math.pi, 330)
    rm2 = 1.0 + 0.10 * np.sin(3 * th2 + 1.7) + 0.060 * np.sin(5 * th2 + 2.29) + 0.035 * np.sin(9 * th2 + 3.63)
    rr2 = rng.uniform(0.93, 1.035, 330) * rm2
    pos = np.stack([ISLAND_CENTER.x + ISLAND_RX * rr2 * np.cos(th2),
                    ISLAND_CENTER.y + ISLAND_RY * rr2 * np.sin(th2),
                    rng.uniform(0.015, 0.075, 330)], axis=1)
    radii = rng.lognormal(math.log(0.024), 0.42, 330).clip(0.010, 0.065)
    cols = np.stack([PAL["cyan"], PAL["gold"], PAL["lilac"], PAL["white"]], axis=0)
    cidx = rng.choice(4, 330, p=[0.46, 0.27, 0.15, 0.12])
    add_particle_mesh("Shore | cyan and gold star grains", pos, radii, cols[cidx], particle_mat, col,
                      template=ico_template(1))
    # a handful of glowing tide-pool gems, larger
    for i in range(18):
        a = rng.uniform(0, 2 * math.pi)
        rm = 1.0 + 0.10 * math.sin(3 * a + 1.7) + 0.060 * math.sin(5 * a + 2.29) + 0.035 * math.sin(9 * a + 3.63)
        rr = rng.uniform(0.985, 1.02) * rm
        x = ISLAND_CENTER.x + ISLAND_RX * rr * math.cos(a)
        y = ISLAND_CENTER.y + ISLAND_RY * rr * math.sin(a)
        mm = gold_mat if i % 3 == 0 else glow_mat
        add_particle_mesh(f"Shore | tide gem {i:02d}", [(x, y, 0.035)], [rng.uniform(0.045, 0.085)],
                          [PAL["gold"] if i % 3 == 0 else PAL["cyan"]], mm, col, template=ico_template(1))

    # boulders that break the smooth island silhouette
    rocks = [
        (-5.55, 7.05, 0.42, (0.95, 0.72, 0.62), (0.1, 0.2, 0.5)),
        (-4.80, 9.65, 0.46, (0.85, 0.65, 0.56), (0.4, 0.3, 0.2)),
        (0.25, 9.70, 0.54, (1.20, 0.80, 0.74), (0.0, 0.4, 0.6)),
        (1.45, 6.15, 0.36, (0.82, 0.62, 0.56), (0.2, 0.1, 0.9)),
        (-0.35, 5.75, 0.30, (0.72, 0.52, 0.44), (0.3, 0.2, 0.1)),
        (-3.70, 10.20, 0.30, (0.65, 0.48, 0.40), (0.0, 0.0, 0.4)),
        (2.45, 8.55, 0.34, (0.74, 0.55, 0.46), (0.1, 0.3, 0.7)),
    ]
    for i, (x, y, h, sc, rot) in enumerate(rocks):
        z = island_height(x, y, ISLAND_CENTER.x, ISLAND_CENTER.y, ISLAND_RX, ISLAND_RY, 1.15) + h * 0.22
        add_rock(f"Boulder {i:02d}", (x, y, z), sc, rot, rock_mat, col)

    # little star-crystal shoots along the island's rim
    crystal_specs = [
        (-5.35, 7.25, 0.46, 0.115, "cyan", (0.10, -0.15)),
        (-5.55, 7.10, 0.28, 0.080, "lilac", (0.24, 0.12)),
        (1.70, 6.65, 0.40, 0.100, "pink", (-0.18, 0.10)),
        (1.85, 6.72, 0.24, 0.070, "gold", (0.12, 0.22)),
        (-1.15, 5.72, 0.34, 0.085, "cyan", (0.10, 0.18)),
        (0.60, 10.35, 0.52, 0.125, "lilac", (-0.15, 0.20)),
        (0.82, 10.32, 0.30, 0.075, "cyan", (0.20, 0.05)),
        (-4.35, 9.75, 0.36, 0.090, "teal", (0.16, -0.12)),
    ]
    for i, (x, y, h, w, cname, tilt) in enumerate(crystal_specs):
        z = island_height(x, y, ISLAND_CENTER.x, ISLAND_CENTER.y, ISLAND_RX, ISLAND_RY, 1.15) - 0.04
        cm = make_crystal_material(f"Star shoot | {cname} {i}", PAL[cname], 3.0)
        add_crystal(f"Star crystal shoot {i:02d}", (x, y, z), h, w, cm, col,
                    direction=1.0, tilt=tilt, rot_z=i * 0.71)
    return island


def sample_truncated_normal(rng, n, limit=1.65):
    out = []
    got = 0
    while got < n:
        need = int((n - got) * 2.4) + 64
        a = rng.normal(size=(need, 3))
        keep = a[np.linalg.norm(a, axis=1) < limit]
        out.append(keep)
        got += len(keep)
    return np.concatenate(out, axis=0)[:n]


def canopy_cloud(rng, n, halo_frac=0.24):
    lobes = [
        # dx, dy, dz, rx, ry, rz, weight
        (0.00, 0.00, 0.00, 3.10, 1.55, 1.95, 0.27),
        (-2.85, 0.15, -0.25, 1.65, 1.25, 1.30, 0.18),
        (2.35, 0.10, -0.05, 1.85, 1.30, 1.45, 0.19),
        (-0.50, 0.25, 1.50, 1.90, 1.15, 1.00, 0.11),
        (0.15, 0.00, -1.35, 1.90, 1.10, 0.85, 0.07),
        (-1.70, -0.30, -0.70, 1.25, 1.00, 0.85, 0.06),
        (-4.25, 0.35, 0.25, 1.00, 0.80, 0.80, 0.05),
        (3.65, 0.25, 0.45, 0.95, 0.75, 0.85, 0.04),
        (1.45, 0.30, 1.85, 1.05, 0.80, 0.70, 0.03),
    ]
    weights = np.array([l[6] for l in lobes], np.float64)
    weights /= weights.sum()
    counts = [int(round(n * w)) for w in weights]
    counts[-1] += n - sum(counts)
    pts_all = []
    for k, lobe in enumerate(lobes):
        m = counts[k]
        if m <= 0:
            continue
        nh = int(round(m * halo_frac))
        inner = sample_truncated_normal(rng, m - nh, 1.65) * 0.52
        if nh > 0:
            halo = sample_truncated_normal(rng, nh, 1.25) * 0.74
            p = np.vstack([inner, halo])
        else:
            p = inner
        c = np.array([CANOPY_CENTER.x + lobe[0], CANOPY_CENTER.y + lobe[1], CANOPY_CENTER.z + lobe[2]])
        sc = np.array([lobe[3], lobe[4], lobe[5]])
        pts_all.append(c + p * sc)
    pts = np.vstack(pts_all).astype(np.float64)
    # gentle domain warp: cloud lobes curl into one another
    x, y, z = pts[:, 0].copy(), pts[:, 1].copy(), pts[:, 2].copy()
    pts[:, 0] += 0.26 * np.sin(z * 1.4 + y * 1.2 + 0.3) + 0.11 * np.sin(x * 2.4)
    pts[:, 2] += 0.13 * np.sin(x * 1.55 + y * 1.25 + 0.6)
    pts[:, 1] += 0.18 * np.sin(x * 0.9 + z * 1.1)
    return pts


def canopy_colors(rng, pts, sparkle=False):
    cx, cy, cz = CANOPY_CENTER
    u = (pts[:, 0] - cx) / 4.3
    w = (pts[:, 2] - cz) / 2.7
    t = np.clip(0.42 + 0.32 * u + 0.20 * w + 0.18 * np.sin(pts[:, 0] * 1.12 + pts[:, 2] * 0.82 + pts[:, 1] * 0.5),
                0.0, 1.0)
    names = ["cyan", "azure", "violet", "magenta", "pink", "gold", "white"]
    cool = np.array([0.42, 0.30, 0.20, 0.030, 0.010, 0.025, 0.015], np.float64)
    warm = np.array([0.14, 0.22, 0.32, 0.16, 0.09, 0.045, 0.025], np.float64)
    probs = (1.0 - t)[:, None] * cool[None, :] + t[:, None] * warm[None, :]
    probs /= probs.sum(axis=1, keepdims=True)
    cums = np.cumsum(probs, axis=1)
    pick = (rng.random(len(pts))[:, None] > cums).sum(axis=1)
    pick = np.clip(pick, 0, len(names) - 1)
    pal_arr = np.stack([PAL[n] for n in names], axis=0)
    colors = pal_arr[pick].copy()
    if sparkle:
        # hero sparks lean icy white / pale gold / rose
        cums2 = np.cumsum([0.40, 0.24, 0.16, 0.10, 0.10])
        pick2 = np.searchsorted(cums2, rng.random(len(pts)))
        pick2 = np.clip(pick2, 0, 4)
        pal2 = np.stack([PAL["white"], PAL["cyan"], PAL["gold"], PAL["pink"], PAL["lilac"]], axis=0)
        colors = pal2[pick2]
    return np.clip(colors, 0.0, 1.0).astype(np.float32)


def make_canopy_veil_texture(path: Path):
    """Soft nebula veil cards that give the star-dust crown a volumetric body."""
    w, h = 1024, 768
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    U = xx / (w - 1) * 2.0 - 1.0
    V = 1.0 - yy / (h - 1) * 2.0
    dx, dz = U * 4.9, V * 3.15
    lobes = [
        (0.0, 0.0, 3.10, 1.95, 0.27), (-2.85, -0.25, 1.65, 1.30, 0.18),
        (2.35, -0.05, 1.85, 1.45, 0.19), (-0.50, 1.50, 1.90, 1.00, 0.11),
        (0.15, -1.35, 1.90, 0.85, 0.07), (-1.70, -0.70, 1.25, 0.85, 0.06),
        (-4.25, 0.25, 1.00, 0.80, 0.05), (3.65, 0.45, 0.95, 0.85, 0.04),
        (1.45, 1.85, 1.05, 0.70, 0.03),
    ]
    field = np.zeros((h, w), np.float32)
    for lx, lz, rx, rz, ww in lobes:
        field += ww * np.exp(-0.5 * ((dx - lx) / (rx * 0.58)) ** 2 - 0.5 * ((dz - lz) / (rz * 0.60)) ** 2)
    n1 = _fbm_warped(h, w, 5, 4, 5, 0.58, SEED + 778, warp=0.18)
    n2 = _fbm_warped(h, w, 9, 7, 4, 0.55, SEED + 779, warp=0.10)
    field_n = field * (0.55 + 0.65 * n1)
    alpha = smoothstep(0.10, 0.58, field_n) * (0.55 + 0.45 * n2)
    rr = np.sqrt((U / 0.98) ** 2 + (V / 0.97) ** 2)
    alpha *= 1.0 - smoothstep(0.80, 1.0, rr)
    alpha = np.clip(alpha * 0.92, 0.0, 1.0)
    side = np.clip(smoothstep(-0.80, 0.80, U * 0.78 + V * 0.22 + (n1 - 0.5) * 0.45), 0.0, 1.0)
    col_a = np.array([0.08, 0.42, 0.95], np.float32)
    col_b = np.array([0.48, 0.26, 0.96], np.float32)
    col_c = np.array([0.95, 0.28, 0.62], np.float32)
    col = (1.0 - side)[..., None] * col_a + side[..., None] * col_c
    col = col * 0.55 + col_b[None, None, :] * (0.45 * (0.55 + 0.45 * n2))[..., None]
    col *= (0.72 + 0.30 * n2)[..., None]
    rgba = np.zeros((h, w, 4), np.float32)
    rgba[..., :3] = np.clip(col, 0.0, 1.0)
    rgba[..., 3] = alpha
    rgba[alpha < 0.002, :3] = 0.0
    img8 = (np.clip(rgba, 0.0, 1.0) * 255.0 + 0.5).astype(np.uint8)
    Image.fromarray(img8, "RGBA").save(path, optimize=True)
    return path


def make_canopy_veil_material(name, image, strength, opacity):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    mix = nt.nodes.new("ShaderNodeMixShader")
    trans = nt.nodes.new("ShaderNodeBsdfTransparent")
    em = nt.nodes.new("ShaderNodeEmission")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = image
    tex.interpolation = "Cubic"
    tex.extension = "EXTEND"
    _set_input(em, "Strength", strength)
    mul = nt.nodes.new("ShaderNodeMath")
    mul.operation = "MULTIPLY"
    nt.links.new(tex.outputs["Alpha"], mul.inputs[0])
    mul.inputs[1].default_value = opacity
    nt.links.new(mul.outputs[0], mix.inputs[0])
    nt.links.new(tex.outputs["Color"], em.inputs["Color"])
    nt.links.new(trans.outputs[0], mix.inputs[1])
    nt.links.new(em.outputs[0], mix.inputs[2])
    nt.links.new(mix.outputs[0], out.inputs["Surface"])
    return mat


def build_canopy_veil(path: Path):
    col = "04 · Lumen Tree"
    img = bpy.data.images.load(str(path), check_existing=False)
    img.name = "Canopy veil | nebula body"
    img.colorspace_settings.name = "sRGB"
    set_attr(img, "alpha_mode", "STRAIGHT")
    img.pack()
    cards = [
        ("Canopy veil | back nebula", (0.0, 0.98, 0.02), 9.7, 6.3, 0.86, 0.90),
        ("Canopy veil | heart nebula", (0.0, 0.20, 0.05), 8.9, 5.7, 0.78, 0.42),
        ("Canopy veil | front breath", (0.0, -0.95, 0.0), 8.3, 5.2, 0.70, 0.14),
    ]
    for i, (name, off, width, height, strength, opacity) in enumerate(cards):
        center = CANOPY_CENTER + Vector(off)
        mat = make_canopy_veil_material(f"{name} | material", img, strength, opacity)
        ob = add_billboard(name, center, width, height, mat, col)
        set_attr(ob, "visible_shadow", False)
        set_attr(ob, "visible_diffuse", False)
        set_attr(ob, "visible_transmission", False)


def build_canopy(rng, mats):
    col = "04 · Lumen Tree"
    n = 40000
    pts = canopy_cloud(rng, n, halo_frac=0.28)
    colors = canopy_colors(rng, pts)
    # three brightness classes, different grain sizes
    classes = rng.choice(3, size=n, p=[0.66, 0.28, 0.06])
    for cls, (name, mat, mean, sig, lo, hi) in enumerate([
        ("Stardust | soft veil grains", mats["soft"], 0.020, 0.38, 0.009, 0.045),
        ("Stardust | glowing grains", mats["mid"], 0.028, 0.36, 0.013, 0.058),
        ("Stardust | bright grains", mats["bright"], 0.038, 0.35, 0.020, 0.080),
    ]):
        idx = np.where(classes == cls)[0]
        radii = rng.lognormal(math.log(mean), sig, len(idx)).clip(lo, hi)
        add_particle_mesh(name, pts[idx], radii, colors[idx], mat, col, template=ico_template(1))
    # bright star-seeds embedded in the cloud
    n_sp = 250
    sp_pts = canopy_cloud(rng, n_sp, halo_frac=0.05)
    sp_cols = canopy_colors(rng, sp_pts, sparkle=True)
    sp_rad = rng.lognormal(math.log(0.050), 0.30, n_sp).clip(0.030, 0.090)
    add_particle_mesh("Stardust | hero sparks in the crown", sp_pts, sp_rad, sp_cols, mats["sparkle"], col,
                      template=ico_template(1))
    return pts


def build_tree(rng, mats):
    col = "04 · Lumen Tree"
    bark = mats["bark"]
    base = TREE_BASE

    trunk_local = [
        (0.00, 0.00, 0.00), (0.18, 0.10, 1.15), (-0.16, 0.02, 2.35), (0.22, -0.05, 3.55),
        (-0.10, 0.05, 4.75), (0.16, 0.10, 5.85), (-0.02, 0.02, 6.75),
    ]
    trunk_ctrl = np.array([(base.x + p[0], base.y + p[1], base.z + p[2]) for p in trunk_local])
    trunk_radii = [0.92, 0.70, 0.57, 0.50, 0.43, 0.35, 0.23]
    trunk_pts = catmull_rom(trunk_ctrl, per_seg=10)
    trunk_r = resample_radii(trunk_ctrl, trunk_radii, trunk_pts)
    add_tube_obj("Lumen Tree | great indigo trunk", trunk_ctrl, trunk_radii, bark, col,
                 sides=18, per_seg=10, noise_amp=0.085, seed=1.3)

    branch_local = [
        ([(-0.10, 0.05, 4.75), (-1.25, 0.25, 5.70), (-2.75, 0.35, 6.35), (-4.05, 0.45, 6.70), (-4.95, 0.55, 6.95)],
         [0.34, 0.27, 0.19, 0.11, 0.045]),
        ([(0.10, 0.05, 4.95), (1.25, 0.20, 5.80), (2.45, 0.30, 6.45), (3.50, 0.20, 6.95), (4.15, 0.10, 7.35)],
         [0.32, 0.25, 0.18, 0.10, 0.040]),
        ([(0.05, 0.10, 5.60), (-0.55, 0.28, 6.75), (-0.95, 0.42, 7.45), (-1.10, 0.52, 7.85), (-1.20, 0.55, 8.05)],
         [0.28, 0.22, 0.15, 0.08, 0.035]),
        ([(0.14, 0.08, 5.90), (0.65, 0.00, 7.05), (0.90, -0.15, 7.60), (0.95, -0.30, 7.95), (0.85, -0.40, 8.10)],
         [0.26, 0.20, 0.14, 0.075, 0.032]),
        ([(-0.02, 0.02, 6.50), (-0.15, 0.18, 7.35), (-0.10, 0.28, 7.85), (-0.05, 0.32, 8.10)],
         [0.22, 0.17, 0.10, 0.030]),
        ([(-0.12, 0.02, 5.35), (-1.35, 0.10, 5.80), (-2.60, 0.20, 5.72), (-3.55, 0.15, 5.40)],
         [0.24, 0.18, 0.10, 0.040]),
        ([(0.10, 0.06, 5.45), (1.25, 0.05, 5.90), (2.35, 0.10, 5.75), (3.15, 0.05, 5.35)],
         [0.22, 0.17, 0.095, 0.040]),
    ]
    for i, (pts, rr) in enumerate(branch_local):
        ctrl = np.array([(base.x + p[0], base.y + p[1], base.z + p[2]) for p in pts])
        add_tube_obj(f"Lumen Tree | bough {i + 1:02d}", ctrl, rr, bark, col, sides=11, per_seg=8,
                     noise_amp=0.07, seed=2.0 + i)
    # (The finer twigs are intentionally omitted: the crown is carried by stardust,
    #  and bare black twigs read as hard scratches against the soft night sky.)
    # buttress roots spilling over the island
    for i, ang in enumerate((0.30, 1.05, 1.85, 2.65, 3.50, 4.35, 5.20, 5.95)):
        c, s = math.cos(ang), math.sin(ang)
        reach = 2.55 + 0.75 * ((i * 37) % 7) / 6.0
        wig = 0.28 * math.sin(i * 1.9)
        local = [
            (0.30 * c, 0.30 * s, 0.00),
            (0.95 * c - 0.15 * s, 0.95 * s + 0.15 * c, -0.08),
            (1.60 * c + 0.25 * s + wig * c, 1.60 * s - 0.25 * c + wig * s, -0.25),
            (reach * c - 0.25 * s, reach * s + 0.25 * c, -0.65),
        ]
        ctrl = []
        for (dx, dy, dz) in local:
            x, y = base.x + dx, base.y + dy
            z_surf = island_height(x, y, ISLAND_CENTER.x, ISLAND_CENTER.y, ISLAND_RX, ISLAND_RY, 1.15)
            ctrl.append((x, y, max(z_surf + 0.06, 0.05) if dz < -0.4 else base.z + dz))
        add_tube_obj(f"Lumen Tree | root {i + 1:02d}", ctrl, [0.33, 0.26, 0.15, 0.038], bark, col,
                     sides=12, per_seg=9, noise_amp=0.07, seed=6.0 + i)

    # glowing sap spirals climbing the trunk
    vein_specs = [
        ("Sap vein | cyan helix", 4.55, 1.38, 0.055, 0.84, 0.022, mats["cyan"]),
        ("Sap vein | lilac helix", 2.70, 1.14, 0.08, 0.72, 0.017, mats["lilac"]),
        ("Sap vein | gold-cyan helix", 5.55, 0.98, 0.10, 0.92, 0.015, mats["gold"]),
    ]
    for name, phase, turns, t0, t1, radius, mat in vein_specs:
        pts = []
        for t in np.linspace(t0, t1, 44):
            idx = int(round(t * (len(trunk_pts) - 1)))
            c = trunk_pts[idx]
            rr = trunk_r[idx] * 1.025
            a = phase + turns * 2.0 * math.pi * t
            pts.append((c[0] + rr * math.cos(a), c[1] + rr * math.sin(a), c[2]))
        add_curve_obj(name, pts, radius, mat, col, per_seg=2)
    # a few glowing knots / buds on the trunk
    knot_pts = []
    for t in (0.16, 0.28, 0.39, 0.51, 0.63, 0.75):
        idx = int(t * (len(trunk_pts) - 1))
        c = trunk_pts[idx]
        rr = trunk_r[idx] * 1.01
        a = 4.55 + 1.38 * 2 * math.pi * t
        knot_pts.append((c[0] + rr * math.cos(a), c[1] + rr * math.sin(a), c[2]))
    add_particle_mesh("Sap | bright knots on the trunk", knot_pts, np.full(len(knot_pts), 0.038),
                      np.tile(PAL["cyan"], (len(knot_pts), 1)), mats["bright"], col, template=ico_template(1))
    return trunk_pts, trunk_r


def build_strands(rng, mats):
    col = "04 · Lumen Tree"
    cx, cy, cz = CANOPY_CENTER
    bead_pos, bead_rad, bead_col = [], [], []
    strand_cols = [
        ("cyan", mats["cyan"], 0.58), ("lilac", mats["lilac"], 0.20),
        ("gold", mats["gold"], 0.14), ("pink", mats["pink"], 0.08),
    ]
    n_strands = 48
    for i in range(n_strands):
        # start under the crown, biased toward the front half so they read against the sky
        px = cx + rng.normal(0.0, 2.25)
        pz = cz - rng.uniform(0.75, 2.15) - 0.12 * abs(px - cx)
        py = cy + rng.uniform(-1.0, 0.9)
        length = rng.uniform(0.95, 2.85)
        if i % 8 == 0:
            length = rng.uniform(3.1, 4.2)
        length = min(length, max(0.55, pz - 1.55))
        drift = rng.normal(0.0, 0.44)
        sway = rng.uniform(-0.55, 0.55)
        phase = rng.uniform(0.0, 6.28)
        pts = []
        npts = 16
        for k in range(npts):
            t = k / (npts - 1)
            pts.append((px + drift * t * t + sway * math.sin(t * 2.7 + phase) * t
                        + 0.14 * math.sin(t * 6.6 + phase * 1.7) * t * t,
                        py + 0.18 * math.sin(t * 2.1 + phase) * t,
                        pz - length * t))
        # choose colour by cumulative weights
        r = rng.random()
        acc = 0.0
        cname, cmat = "cyan", mats["cyan"]
        for nm, mm, ww in strand_cols:
            acc += ww
            if r <= acc:
                cname, cmat = nm, mm
                break
        radius = rng.uniform(0.0070, 0.0140)
        add_curve_obj(f"Light filament {i + 1:02d} | {cname}", pts, radius, cmat, col, per_seg=2)
        # glowing beads along the strand and at the tip
        nbeads = rng.integers(1, 3)
        ts = sorted(set([round(float(x), 2) for x in rng.uniform(0.30, 0.94, nbeads)] + [1.0]))
        for t in ts:
            idx = int(round(t * (len(pts) - 1)))
            bead_pos.append(pts[idx])
            bead_rad.append(float(rng.uniform(0.022, 0.044) if t < 0.99 else rng.uniform(0.032, 0.055)))
            bead_col.append(PAL[cname] * (0.95 if cname != "gold" else 0.9))
    if bead_pos:
        add_particle_mesh("Light filaments | hanging beads", np.asarray(bead_pos, np.float32),
                          np.asarray(bead_rad, np.float32), np.asarray(bead_col, np.float32),
                          mats["bead"], col, template=ico_template(1))
    log(f"built {n_strands} hanging light filaments, {len(bead_pos)} beads")


def build_motes(rng, mats):
    col = "04 · Lumen Tree"
    mat = mats["mote"]
    # soft lights scattered over the mossy island top
    pts = []
    tries = 0
    while len(pts) < 260 and tries < 3000:
        tries += 1
        x = ISLAND_CENTER.x + rng.uniform(-ISLAND_RX * 0.93, ISLAND_RX * 0.93)
        y = ISLAND_CENTER.y + rng.uniform(-ISLAND_RY * 0.93, ISLAND_RY * 0.93)
        d = ((x - ISLAND_CENTER.x) / ISLAND_RX) ** 2 + ((y - ISLAND_CENTER.y) / ISLAND_RY) ** 2
        if d > 0.88:
            continue
        z = island_height(x, y, ISLAND_CENTER.x, ISLAND_CENTER.y, ISLAND_RX, ISLAND_RY, 1.15)
        if z < 0.2:
            continue
        pts.append((x, y, z + rng.uniform(0.04, 0.24)))
    pts = np.asarray(pts, np.float32)
    cols = np.stack([PAL["cyan"], PAL["gold"], PAL["lilac"], PAL["white"], PAL["teal"]], axis=0)
    idx = rng.choice(5, len(pts), p=[0.36, 0.30, 0.14, 0.10, 0.10])
    radii = rng.lognormal(math.log(0.024), 0.38, len(pts)).clip(0.011, 0.055)
    add_particle_mesh("Island | moss lights and star shoots", pts, radii, cols[idx], mat, col, template=ico_template(1))

    # fireflies floating in the air around the tree and over the shore
    n = 260
    fp = np.stack([
        CANOPY_CENTER.x + rng.normal(0.0, 2.9, n),
        CANOPY_CENTER.y + rng.normal(0.0, 1.7, n),
        rng.uniform(1.15, 6.4, n),
    ], axis=1).astype(np.float32)
    keep = ((fp[:, 2] > 1.15) & (fp[:, 0] > -8.4) & (fp[:, 0] < 3.6) & (fp[:, 1] > 4.4) & (fp[:, 1] < 12.0))
    fp = fp[keep]
    cols2 = np.stack([PAL["gold"], PAL["cyan"], PAL["pink"], PAL["lilac"], PAL["white"]], axis=0)
    idx2 = rng.choice(5, len(fp), p=[0.44, 0.30, 0.10, 0.10, 0.06])
    radii2 = rng.lognormal(math.log(0.023), 0.40, len(fp)).clip(0.010, 0.055)
    add_particle_mesh("Island | drifting fireflies", fp, radii2, cols2[idx2], mat, col, template=ico_template(1))

    # loose cloud sparkle around the crown's fringe
    n3 = 180
    cp = np.stack([
        CANOPY_CENTER.x + rng.normal(0.0, 3.4, n3),
        CANOPY_CENTER.y + rng.normal(0.0, 1.4, n3),
        CANOPY_CENTER.z + rng.normal(0.0, 2.0, n3),
    ], axis=1).astype(np.float32)
    idx3 = rng.choice(5, len(cp), p=[0.28, 0.24, 0.18, 0.20, 0.10])
    radii3 = rng.lognormal(math.log(0.030), 0.42, len(cp)).clip(0.012, 0.070)
    add_particle_mesh("Crown | escaping stardust", cp, radii3, cols2[idx3], mat, col, template=ico_template(1))


def build_star_path(rng, mats):
    col = "06 · Star Path"
    ctrl = np.array([
        (-6.8, -6.5, 0.035), (-6.0, -3.2, 0.035), (-7.0, -0.2, 0.035),
        (-6.5, 2.6, 0.035), (-5.6, 5.0, 0.035), (-4.8, 7.2, 0.035),
    ], np.float64)
    pts = catmull_rom(ctrl, per_seg=26)
    # the thin luminous thread
    add_curve_obj("Star path | cyan filament", pts, 0.012, mats["path_thread"], col, per_seg=2)
    pts2 = pts.copy()
    pts2[:, 0] += 0.055
    pts2[:, 2] += 0.022
    add_curve_obj("Star path | pale gold filament", pts2, 0.006, mats["gold"], col, per_seg=2)
    n = len(pts)
    tang = np.gradient(pts[:, :2], axis=0)
    tang /= (np.linalg.norm(tang, axis=1, keepdims=True) + 1e-9)
    normals = np.stack([-tang[:, 1], tang[:, 0]], axis=1)
    pal_names = ["cyan", "gold", "lilac", "pink", "white"]
    cols = np.stack([PAL[k] for k in pal_names], axis=0)

    # flat star-stones: glowing facets lying just above the water
    ns = 104
    ts = rng.uniform(0.0, 1.0, ns) ** 0.90
    idx = np.clip((ts * (n - 1)).astype(np.int32), 0, n - 2)
    frac = (ts * (n - 1)) - idx
    base = pts[idx] * (1.0 - frac[:, None]) + pts[idx + 1] * frac[:, None]
    lateral = rng.normal(0.0, 0.19, ns)
    pos = base.copy()
    pos[:, 0] += normals[idx, 0] * lateral
    pos[:, 1] += normals[idx, 1] * lateral
    pos[:, 2] = rng.uniform(0.020, 0.060, ns)
    rr = rng.lognormal(math.log(0.080), 0.44, ns).clip(0.030, 0.20)
    scales = np.stack([rr, rr * rng.uniform(0.48, 0.72, ns), rr * rng.uniform(0.16, 0.32, ns)], axis=1)
    ci = rng.choice(len(pal_names), ns, p=[0.48, 0.28, 0.13, 0.04, 0.07])
    add_particle_mesh("Star path | faceted star-stones", pos, scales, cols[ci], mats["stone"], col,
                      template=ico_template(0), smooth=False)

    # larger flat star-lilies with soft light
    nl = 14
    tl = rng.uniform(0.03, 0.98, nl)
    idxl = np.clip((tl * (n - 1)).astype(np.int32), 0, n - 2)
    basel = pts[idxl]
    latl = rng.normal(0.0, 0.22, nl)
    pl = basel.copy()
    pl[:, 0] += normals[idxl, 0] * latl
    pl[:, 1] += normals[idxl, 1] * latl
    pl[:, 2] = 0.028
    rl = rng.uniform(0.13, 0.30, nl)
    sl = np.stack([rl, rl * rng.uniform(0.55, 0.8, nl), np.full(nl, 0.018)], axis=1)
    cidx = rng.choice(len(pal_names), nl, p=[0.52, 0.22, 0.16, 0.04, 0.06])
    add_particle_mesh("Star path | luminous lilies", pl, sl, cols[cidx] * 0.85, mats["lily"], col,
                      template=ico_template(1))

    # drifting motes above the path
    nm = 130
    tm = rng.uniform(0.0, 1.0, nm)
    idxm = np.clip((tm * (n - 1)).astype(np.int32), 0, n - 2)
    basem = pts[idxm]
    latm = rng.normal(0.0, 0.42, nm)
    pm = basem.copy()
    pm[:, 0] += normals[idxm, 0] * latm
    pm[:, 1] += normals[idxm, 1] * latm
    pm[:, 2] = rng.uniform(0.06, 0.95, nm) ** 1.2
    rm = rng.lognormal(math.log(0.016), 0.40, nm).clip(0.008, 0.038)
    cim = rng.choice(len(pal_names), nm, p=[0.44, 0.26, 0.14, 0.07, 0.09])
    add_particle_mesh("Star path | rising motes", pm, rm, cols[cim], mats["mote"], col, template=ico_template(1))

    # star-sea drift: sparse luminous dust scattered across the mirror water
    nsea = 520
    tsea = rng.uniform(0.0, 1.0, nsea)
    idxsea = np.clip((tsea * (n - 1)).astype(np.int32), 0, n - 2)
    basesea = pts[idxsea]
    latsea = rng.normal(0.0, 1.65, nsea)
    psea = basesea.copy()
    psea[:, 0] += normals[idxsea, 0] * latsea + rng.normal(0.0, 2.2, nsea)
    psea[:, 1] += normals[idxsea, 1] * latsea + rng.normal(0.0, 1.7, nsea)
    psea[:, 2] = rng.uniform(0.008, 0.17, nsea)
    rsea = rng.lognormal(math.log(0.013), 0.42, nsea).clip(0.006, 0.032)
    cisea = rng.choice(len(pal_names), nsea, p=[0.40, 0.24, 0.17, 0.08, 0.11])
    add_particle_mesh("Sea | floating stardust", psea, rsea, cols[cisea], mats["sea"], col, template=ico_template(1))
    # 26 slightly larger sea glints
    ng = 26
    tg = rng.uniform(0.02, 0.98, ng)
    idxg = np.clip((tg * (n - 1)).astype(np.int32), 0, n - 2)
    pg = pts[idxg].copy()
    latg = rng.normal(0.0, 1.25, ng)
    pg[:, 0] += normals[idxg, 0] * latg
    pg[:, 1] += normals[idxg, 1] * latg
    pg[:, 2] = rng.uniform(0.015, 0.05, ng)
    rg = rng.uniform(0.026, 0.050, ng)
    cig = rng.choice(len(pal_names), ng, p=[0.36, 0.30, 0.15, 0.06, 0.13])
    add_particle_mesh("Sea | larger glints", pg, rg, cols[cig], mats["mote"], col, template=ico_template(1))
    return pts


def build_chimes(rng, mats):
    col = "07 · Wind-chime Crystals"
    c = CHIME_CENTER
    R = 1.35
    u = Vector((1.0, 0.0, 0.0))
    v = Vector((0.0, 0.0, 1.0))
    # crescent arch, opening downward like a sleeping moon
    arc_main = add_torus_obj("Chime | pale gold crescent arch", c, u, v, R, 0.036,
                             mats["gold_metal"], col, n_major=160, n_minor=10,
                             arc=(math.radians(12.0), math.radians(198.0)))
    add_torus_obj("Chime | inner light arc", c, u, v, R * 0.80, 0.014,
                  mats["gold"], col, n_major=130, n_minor=8,
                  arc=(math.radians(30.0), math.radians(174.0)))
    # little star at the crown of the arch
    top = c + Vector((0.0, 0.0, R + 0.06))
    add_crystal("Chime | crown star", top + Vector((0, 0, 0.10)), 0.34, 0.085,
                mats["crystal_cyan"], col, direction=1.0, tilt=(0.1, 0.12), rot_z=0.2)
    add_particle_mesh("Chime | crown bead", [tuple(top)], [0.06], [PAL["gold"]],
                      mats["bead"], col, template=ico_template(1))

    specs = [
        (38.0, 0.86, 0.82, 0.145, "cyan", 0.10),
        (70.0, 1.28, 1.08, 0.185, "lilac", -0.07),
        (90.0, 1.72, 1.34, 0.205, "white", 0.04),
        (112.0, 1.05, 0.94, 0.160, "pink", 0.09),
        (144.0, 1.38, 1.20, 0.180, "gold", -0.08),
    ]
    cap_pos, cap_rad, cap_col = [], [], []
    for i, (deg, thread_len, clen, cw, cname, sway) in enumerate(specs):
        a = math.radians(deg)
        attach = c + Vector((R * math.cos(a), 0.0, R * math.sin(a)))
        end = attach + Vector((sway, 0.06 * math.sin(i * 1.7), -thread_len))
        tpts = [tuple(attach), tuple(attach + (end - attach) * 0.5 + Vector((sway * 0.15, 0.0, 0.0))), tuple(end)]
        add_curve_obj(f"Chime | thread {i + 1:02d}", tpts, 0.0085, mats["thread"], col, per_seg=8)
        cmat = mats.get("crystal_" + cname, mats["crystal_cyan"])
        add_crystal(f"Chime | crystal {i + 1:02d} ({cname})", tuple(end), clen, cw, cmat, col,
                    direction=-1.0, tilt=(rng.uniform(-0.10, 0.10), rng.uniform(-0.09, 0.09)),
                    rot_z=rng.uniform(0.0, 1.0))
        # gold cap and a glowing drop at the tip
        cap_pos.append(tuple(end + Vector((0, 0, 0.02))))
        cap_rad.append(0.034)
        cap_col.append(PAL["gold"])
        cap_pos.append(tuple(end + Vector((0, 0, -clen - 0.015))))
        cap_rad.append(0.040)
        cap_col.append(PAL[cname] if cname != "white" else PAL["cyan"])
    add_particle_mesh("Chime | gold caps and crystal drops", np.asarray(cap_pos, np.float32),
                      np.asarray(cap_rad, np.float32), np.asarray(cap_col, np.float32),
                      mats["bead"], col, template=ico_template(1))
    # floating motes around the chimes
    n = 92
    mp = np.stack([c.x + rng.normal(0.0, 1.05, n), c.y + rng.normal(0.0, 0.55, n),
                   c.z + rng.normal(-0.15, 0.95, n)], axis=1).astype(np.float32)
    names = ["cyan", "gold", "pink", "lilac", "white"]
    cols = np.stack([PAL[k] for k in names], axis=0)
    ci = rng.choice(len(names), n, p=[0.35, 0.27, 0.10, 0.18, 0.10])
    rr = rng.lognormal(math.log(0.025), 0.42, n).clip(0.011, 0.06)
    add_particle_mesh("Chime | floating glass motes", mp, rr, cols[ci], mats["mote"], col, template=ico_template(1))
    return arc_main


def _ring_pt(center, u, v, R, theta):
    return Vector(center) + (Vector(u) * math.cos(theta) + Vector(v) * math.sin(theta)) * R


def build_instrument(rng, center, mats):
    col = "03 · Somnia Instrument"
    c = Vector(center)
    cx, cy, cz = c
    rock = mats["rock"]
    # tidal plinth
    add_island("Somnia | tidal observatory plinth", cx, cy, 3.15, 1.85, 0.78, rock, col,
               seed=3.4, nt=120, nr=22)
    # slender stand
    col_top = cz - 3.36 + 0.15
    add_tube_obj("Somnia | stand column", [(cx, cy, 0.72), (cx, cy, 1.25), (cx, cy, 1.80), (cx, cy, col_top)],
                 [0.38, 0.25, 0.17, 0.105], mats["gold_metal"], col, sides=14, per_seg=8, noise_amp=0.02, seed=8.0)
    for i, (zz, rr, tube) in enumerate(((0.93, 0.62, 0.070), (1.42, 0.38, 0.048), (2.02, 0.25, 0.036))):
        add_torus_obj(f"Somnia | stand collar {i + 1}", (cx, cy, zz), (1, 0, 0), (0, 1, 0), rr, tube,
                      mats["gold_metal"], col, n_major=96, n_minor=8)
    # crescent cradle (sleeping eyelid)
    u0 = Vector((1.0, 0.0, 0.0))
    v0 = Vector((0.0, 0.0, 1.0))
    add_torus_obj("Somnia | gold crescent cradle", c, u0, v0, 3.36, 0.085, mats["gold_metal"], col,
                  n_major=220, n_minor=10, arc=(math.radians(202.0), math.radians(338.0)))
    add_torus_obj("Somnia | cradle light thread", c, u0, v0, 3.48, 0.020, mats["cyan"], col,
                  n_major=190, n_minor=8, arc=(math.radians(213.0), math.radians(327.0)))

    # armillary rings
    c55 = math.cos(math.radians(55.0))
    s55 = math.sin(math.radians(55.0))
    c15 = math.cos(math.radians(15.0))
    s15 = math.sin(math.radians(15.0))
    c72 = math.cos(math.radians(72.0))
    s72 = math.sin(math.radians(72.0))
    rings = [
        ("outer", 2.86, Vector((1, 0, 0)), Vector((0, 0.28, 0.96)), 0.060, mats["gold_metal"]),
        ("middle", 2.48, Vector((c55, s55, 0)), Vector((-s55 * 0.30, c55 * 0.30, 0.954)), 0.050, mats["steel_blue"]),
        ("inner", 2.12, Vector((c15, s15, 0)), Vector((-s15 * c72, c15 * c72, s72)), 0.045, mats["gold_metal"]),
    ]
    for name, R, u, v, tube, mat in rings:
        add_torus_obj(f"Somnia | {name} armillary ring", c, u, v, R, tube, mat, col, n_major=220, n_minor=10)
    # luminous arc segments riding on the rings
    arcs = [
        ("Somnia | cyan dawn arc", 2.86, Vector((1, 0, 0)), Vector((0, 0.28, 0.96)), 0.024, 20, 106, mats["cyan"]),
        ("Somnia | gold meridian arc", 2.86, Vector((1, 0, 0)), Vector((0, 0.28, 0.96)), 0.020, 194, 253, mats["gold"]),
        ("Somnia | rose declination arc", 2.48, Vector((c55, s55, 0)), Vector((-s55 * 0.30, c55 * 0.30, 0.954)), 0.020, 238, 324, mats["pink"]),
        ("Somnia | lilac hour arc", 2.12, Vector((c15, s15, 0)), Vector((-s15 * c72, c15 * c72, s72)), 0.018, 24, 152, mats["lilac"]),
        ("Somnia | pale cyan lower arc", 2.12, Vector((c15, s15, 0)), Vector((-s15 * c72, c15 * c72, s72)), 0.016, 208, 262, mats["cyan"]),
    ]
    for name, R, u, v, tube, d0, d1, mat in arcs:
        add_torus_obj(name, c, u, v, R, tube, mat, col, n_major=180, n_minor=8,
                      arc=(math.radians(d0), math.radians(d1)))
    # graduation marks on the outer ring
    R1 = 2.86
    u1, v1 = Vector((1, 0, 0)), Vector((0, 0.28, 0.96))
    n_ticks = 56
    tick_pos, tick_rad, tick_col = [], [], []
    for k in range(n_ticks):
        a = 2.0 * math.pi * k / n_ticks
        tick_pos.append(tuple(_ring_pt(c, u1, v1, R1, a)))
        if k % 7 == 0:
            tick_rad.append(0.065)
            tick_col.append(PAL["gold"])
        elif k % 2 == 0:
            tick_rad.append(0.032)
            tick_col.append(PAL["cyan"])
        else:
            tick_rad.append(0.026)
            tick_col.append(PAL["white"])
    add_particle_mesh("Somnia | graduated ring ticks", np.asarray(tick_pos, np.float32),
                      np.asarray(tick_rad, np.float32), np.asarray(tick_col, np.float32),
                      mats["bead"], col, template=ico_template(1))

    # two fine pointers / sighting rods
    for i, deg in enumerate((32.0, 213.0)):
        a = math.radians(deg)
        d = (u1 * math.cos(a) + v1 * math.sin(a)).normalized()
        pts = [tuple(c), tuple(c + d * (R1 * 0.40)), tuple(c + d * (R1 * 0.97))]
        add_tube_obj(f"Somnia | sighting rod {i + 1}", pts, [0.032, 0.028, 0.020],
                     mats["gold_metal"], col, sides=8, per_seg=8, noise_amp=0.0, seed=10.0 + i)
        tip = c + d * (R1 * 0.86)
        add_crystal(f"Somnia | sighting diamond {i + 1}", tuple(tip), 0.32, 0.085,
                    mats["crystal_cyan"] if i == 0 else mats["crystal_lilac"], col,
                    direction=1.0, tilt=(0.0, 0.0), rot_z=a)

    # heart crystal on the vertical axis
    add_crystal("Somnia | heart crystal", (cx, cy, cz - 0.72), 1.44, 0.33, mats["crystal_cyan"], col,
                direction=1.0, tilt=(0.06, 0.05), rot_z=0.35)
    add_crystal("Somnia | heart crystal sheath", (cx, cy, cz - 0.42), 0.84, 0.17, mats["crystal_lilac"], col,
                direction=1.0, tilt=(-0.08, 0.04), rot_z=0.85)
    add_particle_mesh("Somnia | heart glow", [(cx, cy, cz)], [0.13], [PAL["white"]], mats["sparkle"], col,
                      template=ico_template(1))
    # tiny satellites riding the rings
    orbit_specs = [
        (u1, v1, 2.86, 58.0, 0.125, "cyan"), (u1, v1, 2.86, 251.0, 0.095, "gold"),
        (rings[1][2], rings[1][3], 2.48, 17.0, 0.120, "pink"), (rings[1][2], rings[1][3], 2.48, 197.0, 0.090, "lilac"),
        (rings[2][2], rings[2][3], 2.12, 72.0, 0.120, "gold"), (rings[2][2], rings[2][3], 2.12, 303.0, 0.100, "cyan"),
    ]
    op, orad, ocol = [], [], []
    for uu, vv, RR, deg, rad, cname in orbit_specs:
        op.append(tuple(_ring_pt(c, uu, vv, RR, math.radians(deg))))
        orad.append(rad)
        ocol.append(PAL[cname])
    add_particle_mesh("Somnia | orbiting planets", np.asarray(op, np.float32), np.asarray(orad, np.float32),
                      np.asarray(ocol, np.float32), mats["sparkle"], col, template=ico_template(1))

    # seven sleep-chimes hanging from the outer ring
    drops, drop_rad, drop_col = [], [], []
    for i, deg in enumerate((222.0, 238.0, 252.0, 268.0, 284.0, 300.0, 316.0)):
        a = math.radians(deg)
        attach = _ring_pt(c, u1, v1, R1, a)
        h = 0.62 + 0.44 * (0.5 + 0.5 * math.sin(i * 2.3 + 0.8))
        end = attach + Vector((0.04 * math.sin(i * 1.9), 0.0, -h))
        mid = (attach + end) * 0.5 + Vector((0.025 * math.cos(i), 0.0, 0.0))
        add_curve_obj(f"Somnia | sleep-chime thread {i + 1}", [tuple(attach), tuple(mid), tuple(end)],
                      0.0075, mats["thread"], col, per_seg=8)
        drops.append(tuple(end))
        drop_rad.append(0.052 + 0.020 * math.sin(i * 1.3 + 0.4) ** 2)
        drop_col.append([PAL["gold"], PAL["cyan"], PAL["lilac"]][i % 3])
    add_particle_mesh("Somnia | sleep-chime droplets", np.asarray(drops, np.float32),
                      np.asarray(drop_rad, np.float32), np.asarray(drop_col, np.float32),
                      mats["bead"], col, template=ico_template(1))

    # plinth shoreline dust and four crystals
    n = 160
    ang = rng.uniform(0.0, 2.0 * math.pi, n)
    rad = rng.uniform(0.91, 1.03, n)
    pp = np.stack([cx + 3.15 * rad * np.cos(ang), cy + 1.85 * rad * np.sin(ang),
                   rng.uniform(0.025, 0.13, n)], axis=1).astype(np.float32)
    names = ["cyan", "gold", "lilac", "white"]
    cols = np.stack([PAL[k] for k in names], axis=0)
    ci = rng.choice(len(names), n, p=[0.45, 0.28, 0.16, 0.11])
    rr = rng.lognormal(math.log(0.032), 0.40, n).clip(0.012, 0.08)
    add_particle_mesh("Somnia | plinth shoreline lights", pp, rr, cols[ci], mats["mote"], col, template=ico_template(1))
    for i, (deg, h, w, cname) in enumerate(((205, 0.56, 0.12, "cyan"), (226, 0.34, 0.08, "lilac"),
                                            (333, 0.62, 0.13, "cyan"), (312, 0.36, 0.085, "pink"))):
        a = math.radians(deg)
        x = cx + 2.95 * math.cos(a)
        y = cy + 1.72 * math.sin(a)
        add_crystal(f"Somnia | shore crystal {i + 1}", (x, y, 0.40), h, w, mats["crystal_" + cname], col,
                    direction=1.0, tilt=(rng.uniform(-0.2, 0.2), rng.uniform(-0.2, 0.2)), rot_z=i * 0.8)
    # drifting motes
    nm = 78
    mp = np.stack([cx + rng.normal(0.0, 3.2, nm), cy + rng.normal(0.0, 1.0, nm),
                   cz + rng.normal(-0.1, 2.8, nm)], axis=1).astype(np.float32)
    ci2 = rng.choice(len(names), nm, p=[0.36, 0.30, 0.22, 0.12])
    rm = rng.lognormal(math.log(0.03), 0.42, nm).clip(0.012, 0.07)
    add_particle_mesh("Somnia | floating instruments of light", mp, rm, cols[ci2], mats["mote"], col, template=ico_template(1))


def build_mist():
    col = "09 · Mist & Atmosphere"
    cards = [
        ("Mist | distant horizon veil", (0.50, 0.635), 21.0, 52.0, 4.2, 0.60,
         (0.16, 0.31, 0.62), 0.38, "Mist | cool horizon haze"),
        ("Mist | island water breath", (0.42, 0.695), 7.0, 23.0, 2.0, 0.28,
         (0.17, 0.35, 0.68), 0.32, "Mist | near water breath"),
        ("Mist | Somnia ground haze", (0.80, 0.645), 23.5, 15.0, 3.0, 0.50,
         (0.31, 0.27, 0.69), 0.32, "Mist | violet observatory haze"),
        ("Mist | chime breath", (0.20, 0.49), 4.0, 7.0, 3.2, 0.20,
         (0.18, 0.36, 0.65), 0.24, "Mist | quiet chime haze"),
    ]
    for name, screen, yplane, width, height, density, color, strength, matname in cards:
        center = PROJ.unproject(screen[0], screen[1], yplane)
        mat = make_mist_material(matname, color, strength, density)
        ob = add_billboard(name, center, width, height, mat, col)
        set_attr(ob, "visible_shadow", False)
        set_attr(ob, "visible_diffuse", False)
        set_attr(ob, "visible_glossy", False)
        set_attr(ob, "visible_transmission", False)
        set_attr(ob, "visible_volume_scatter", False)


def add_area_light(name, loc, target, color, power, size, size_y=None):
    ld = bpy.data.lights.new(name, "AREA")
    ld.energy = float(power)
    ld.color = color
    if size_y is None:
        ld.shape = "DISK"
        ld.size = float(size)
    else:
        ld.shape = "RECTANGLE"
        ld.size = float(size)
        ld.size_y = float(size_y)
    ob = bpy.data.objects.new(name, ld)
    COLLECTIONS["10 · Lighting"].objects.link(ob)
    ob.location = loc
    look_at(ob, target)
    return ob


def build_lights(inst_center):
    col = "10 · Lighting"
    lights = [
        ("Moon backlight | icy rim", (8.0, 19.0, 13.0), (0.0, 8.0, 6.6), (0.40, 0.58, 1.0), 1500.0, 8.0, 5.0),
        ("Aurora rim | cyan edge", (-9.0, 14.0, 10.0), (-2.0, 8.0, 5.8), (0.22, 0.72, 1.0), 850.0, 7.0, 5.0),
        ("Rose rim | canopy accent", (3.5, 11.5, 6.2), (-1.5, 8.0, 5.2), (1.0, 0.32, 0.68), 360.0, 4.0, 3.0),
        ("Sea fill | soft front blue", (-3.0, -2.0, 3.0), (-2.0, 8.0, 3.0), (0.25, 0.42, 0.90), 140.0, 6.0, 4.0),
        ("Somnia rim | cold starlight", (8.5, 18.5, 9.5), tuple(inst_center), (0.35, 0.55, 1.0), 700.0, 5.0, 4.0),
        ("Somnia fill | old gold", (17.0, 19.0, 6.5), tuple(inst_center), (1.0, 0.70, 0.38), 250.0, 4.0, 3.0),
        ("Chime fill | glass glint", (-8.5, 0.5, 5.0), tuple(CHIME_CENTER), (0.60, 0.80, 1.0), 100.0, 2.5, 2.5),
    ]
    for name, loc, target, color, power, sx, sy in lights:
        add_area_light(name, loc, target, color, power, sx, sy)
    return col


def make_vignette_mask(path: Path):
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    nx = (xx / W - 0.5) * 2.0
    ny = (yy / H - 0.5) * 2.0
    r = np.sqrt((nx * 0.94) ** 2 + (ny * 0.88) ** 2)
    vig = 1.0 - 0.36 * smoothstep(0.48, 1.30, r)
    vig *= 1.0 - 0.06 * smoothstep(0.65, 1.20, np.abs(nx))
    vig = np.clip(vig, 0.0, 1.0)
    img8 = (vig * 255.0 + 0.5).astype(np.uint8)
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(img8, "L").convert("RGB").save(path, optimize=True)
    return path


def setup_compositor(vignette_path: Path):
    scene = SCENE
    scene.use_nodes = True
    nt = scene.node_tree
    nt.nodes.clear()
    rl = nt.nodes.new("CompositorNodeRLayers")
    rl.name = "Render Layers"
    rl.location = (-900, 120)

    bloom = nt.nodes.new("CompositorNodeGlare")
    bloom.name = "Bloom | starlight halation"
    bloom.glare_type = "BLOOM"
    bloom.quality = "HIGH"
    bloom.location = (-600, 120)
    for key, val in (
        ("Threshold", 0.86), ("Smoothness", 0.24), ("Strength", 0.40),
        ("Size", 0.70), ("Saturation", 1.0), ("Tint", (1.0, 1.0, 1.0, 1.0)),
    ):
        bloom.inputs[key].default_value = val
    nt.links.new(rl.outputs["Image"], bloom.inputs["Image"])

    fog = nt.nodes.new("CompositorNodeGlare")
    fog.name = "Fog glow | dream air"
    fog.glare_type = "FOG_GLOW"
    fog.quality = "HIGH"
    fog.location = (-320, 120)
    for key, val in (
        ("Threshold", 1.02), ("Smoothness", 0.32), ("Strength", 0.18),
        ("Size", 0.80), ("Saturation", 1.0), ("Tint", (1.0, 1.0, 1.0, 1.0)),
    ):
        fog.inputs[key].default_value = val
    nt.links.new(bloom.outputs["Image"], fog.inputs["Image"])

    vig_img = bpy.data.images.load(str(vignette_path), check_existing=False)
    vig_img.name = "Vignette | subtle lens falloff"
    vig_img.colorspace_settings.name = "Non-Color"
    vig_img.pack()
    img = nt.nodes.new("CompositorNodeImage")
    img.name = "Vignette mask"
    img.image = vig_img
    img.location = (-580, -220)
    mix = nt.nodes.new("CompositorNodeMixRGB")
    mix.name = "Vignette multiply"
    mix.blend_type = "MULTIPLY"
    mix.inputs[0].default_value = 1.0
    mix.location = (-40, 100)
    nt.links.new(fog.outputs["Image"], mix.inputs[1])
    nt.links.new(img.outputs["Image"], mix.inputs[2])
    comp = nt.nodes.new("CompositorNodeComposite")
    comp.name = "Composite | final poster"
    comp.location = (220, 100)
    nt.links.new(mix.outputs["Image"], comp.inputs["Image"])
    scene.render.use_compositing = True
    scene.render.use_sequencer = False
    return nt


def make_materials():
    mats = {}
    mats["bark"] = make_bark_material()
    mats["rock"] = make_rock_material(
        "Island | wet indigo stone and luminous moss",
        base_dark=(0.006, 0.010, 0.030), base_light=(0.032, 0.060, 0.145),
        glow_color=(0.025, 0.42, 0.50), glow_strength=0.45,
    )
    mats["rock_plinth"] = mats["rock"]
    mats["cyan"] = make_emission("Light | cyan", (0.035, 0.54, 1.0), 2.0)
    mats["lilac"] = make_emission("Light | lilac", (0.50, 0.34, 1.0), 1.8)
    mats["pink"] = make_emission("Light | rose", (1.0, 0.27, 0.58), 1.6)
    mats["gold"] = make_emission("Light | pale gold", (1.0, 0.66, 0.32), 1.6)
    mats["teal"] = make_emission("Light | teal", (0.04, 0.68, 0.66), 1.8)
    mats["soft"] = make_vcol_emission("Stardust | soft veil grains", 0.50)
    mats["mid"] = make_vcol_emission("Stardust | glowing grains", 1.05)
    mats["bright"] = make_vcol_emission("Stardust | bright grains", 2.1)
    mats["sparkle"] = make_vcol_emission("Stardust | hero sparks", 5.8)
    mats["bead"] = make_vcol_emission("Stardust | hanging beads", 3.6)
    mats["mote"] = make_vcol_emission("Stardust | fireflies and motes", 2.8)
    mats["stone"] = make_vcol_emission("Star path | faceted stones", 1.3)
    mats["lily"] = make_vcol_emission("Star path | luminous lilies", 0.22)
    mats["sea"] = make_vcol_emission("Sea | floating stardust", 1.7)
    mats["path_thread"] = make_emission("Star path | cyan thread", (0.04, 0.58, 1.0), 1.3)
    mats["thread"] = make_emission("Light | chime threads", (1.0, 0.68, 0.36), 1.5)
    mats["gold_metal"] = make_principled(
        "Metal | antique pale gold", base=(0.36, 0.26, 0.12), metallic=0.90, roughness=0.24,
        emission=(0.70, 0.48, 0.22), emission_strength=0.28, coat=0.2,
    )
    mats["steel_blue"] = make_principled(
        "Metal | midnight blue steel", base=(0.07, 0.12, 0.22), metallic=0.90, roughness=0.23,
        emission=(0.12, 0.35, 0.65), emission_strength=0.25, coat=0.2,
    )
    mats["crystal_cyan"] = make_crystal_material("Crystal | cyan", (0.05, 0.55, 1.0), 1.6)
    mats["crystal_lilac"] = make_crystal_material("Crystal | lilac", (0.52, 0.36, 1.0), 1.5)
    mats["crystal_pink"] = make_crystal_material("Crystal | rose", (1.0, 0.30, 0.56), 1.45)
    mats["crystal_gold"] = make_crystal_material("Crystal | pale gold", (1.0, 0.68, 0.32), 1.35)
    mats["crystal_white"] = make_crystal_material("Crystal | ice white", (0.62, 0.82, 1.0), 1.7)
    return mats


def save_blend(blend_path: Path, sky_path: Path, vignette_path: Path, args, info):
    scene = SCENE
    blend_path = blend_path.resolve()
    blend_path.parent.mkdir(parents=True, exist_ok=True)
    # keep render output relative to the saved blend (poster.png beside it)
    scene.render.filepath = "//poster.png"
    scene["sky_backdrop_file"] = sky_path.name
    scene["vignette_file"] = vignette_path.name
    scene["saved_with"] = f"bpy {bpy.app.version_string}"
    scene["render_notes"] = ("Cycles CPU. Procedural geometry + packed sky backdrop. "
                             "Re-render from this file with F12; output is //poster.png.")
    about = bpy.data.texts.get("ABOUT · NOCTILUCA")
    if about is None:
        about = bpy.data.texts.new("ABOUT · NOCTILUCA")
    about.clear()
    about.write(
        "NOCTILUCA / 星汐 — 群星落潮\n"
        "Procedural key art for the real-time dream.\n\n"
        "Scene contents:\n"
        "  01 sky painting + packed aurora/nebula backdrop\n"
        "  02 ringed blue-violet moon\n"
        "  03 armillary Somnia instrument with crescent cradle\n"
        "  04 Lumen Tree (indigo trunk, star-dust crown, hanging light filaments)\n"
        "  05 Dream Island with glowing shore, roots, crystals\n"
        "  06 winding star path with faceted stones, lilies and motes\n"
        "  07 floating wind-chime crystals\n"
        "  08 mirror sea (glossy Fresnel + procedural ripples)\n"
        "  09 layered mist cards\n"
        "  10 area lights\n"
        "  11 42 mm camera, 16:9, f/2.2 depth of field\n\n"
        "Compositor: Bloom -> Fog Glow -> subtle vignette multiply.\n"
        "Color management: AgX / AgX - Medium High Contrast, exposure +0.35.\n"
        "No text or UI elements are rendered into the image.\n"
    )
    bpy.ops.file.pack_all()
    t0 = time.perf_counter()
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path), compress=True)
    dt = time.perf_counter() - t0
    log(f"saved blend in {dt:.2f}s -> {blend_path}")
    return dt


def validate_image(path: Path, width: int, height: int):
    with Image.open(path) as im:
        im.load()
        mode = im.mode
        size = im.size
        arr = np.asarray(im.convert("RGB"), dtype=np.float32) / 255.0
    lum = arr[..., 0] * 0.2126 + arr[..., 1] * 0.7152 + arr[..., 2] * 0.0722
    stats = {
        "width": int(size[0]),
        "height": int(size[1]),
        "aspect": "16:9" if abs(size[0] / size[1] - 16.0 / 9.0) < 1e-4 else f"{size[0]}:{size[1]}",
        "mode": mode,
        "format": "PNG",
        "mean_luminance": round(float(lum.mean()), 5),
        "median_luminance": round(float(np.median(lum)), 5),
        "luminance_std": round(float(lum.std()), 5),
        "min_luminance": round(float(lum.min()), 5),
        "max_luminance": round(float(lum.max()), 5),
        "black_fraction": round(float((lum < 0.02).mean()), 5),
        "white_fraction": round(float((lum > 0.98).mean()), 5),
        "channel_mean_rgb": [round(float(arr[..., c].mean()), 5) for c in range(3)],
    }
    if size != (width, height):
        raise RuntimeError(f"rendered image size mismatch: {size} != {(width, height)}")
    if stats["mean_luminance"] < 0.015 or stats["luminance_std"] < 0.015:
        raise RuntimeError(f"rendered image looks blank/black: {stats}")
    if stats["white_fraction"] > 0.20:
        raise RuntimeError(f"rendered image is blown out: white_fraction={stats['white_fraction']}")
    return stats


def file_record(path: Path):
    return {
        "path": str(path.resolve()),
        "bytes": int(path.stat().st_size),
        "sha256": sha256_file(path),
    }


def parse_args(argv=None):
    ap = argparse.ArgumentParser(description="Render the NOCTILUCA key-art poster with Blender 4.5.9 bpy.")
    ap.add_argument("--width", type=int, default=2560)
    ap.add_argument("--height", type=int, default=1440)
    ap.add_argument("--samples", type=int, default=72)
    ap.add_argument("--out", type=Path, default=ROOT / "poster.png")
    ap.add_argument("--blend", type=Path, default=ROOT / "noctiluca.blend")
    ap.add_argument("--meta", type=Path, default=ROOT / "poster.json")
    ap.add_argument("--sky", type=Path, default=ROOT / "sky_backdrop.png")
    ap.add_argument("--no-blend", action="store_true", help="Do not write a .blend (for previews).")
    ap.add_argument("--sky-only", action="store_true", help="Only paint the sky backdrop and exit.")
    ap.add_argument("--build-only", action="store_true", help="Build and save the .blend, but do not render.")
    return ap.parse_args(argv)


def build_scene(args, info, mats, sky_info):
    # sky material + backdrop
    sky_mat = make_sky_material()
    build_backdrop(args.sky, sky_mat)

    # moon and water
    moon_mat = make_moon_material()
    dust_mat = make_ring_dust_material()
    build_moon(info["moon_center"], info["moon_radius"], moon_mat, dust_mat)
    water_mat = make_water_material()
    build_water(water_mat)

    # island, tree, canopy, strands, motes
    build_island(mats["rock"], mats["cyan"], mats["gold"], mats["bead"], mats["mote"])
    rng = np.random.default_rng(SEED + 601)
    build_tree(rng, mats)
    rng = np.random.default_rng(SEED + 602)
    build_canopy(rng, mats)
    veil_path = make_canopy_veil_texture(WORK / "canopy_veil.png")
    build_canopy_veil(veil_path)
    rng = np.random.default_rng(SEED + 603)
    build_strands(rng, mats)
    rng = np.random.default_rng(SEED + 604)
    build_motes(rng, mats)

    # star path, chimes, instrument
    rng = np.random.default_rng(SEED + 605)
    build_star_path(rng, mats)
    rng = np.random.default_rng(SEED + 606)
    build_chimes(rng, mats)
    rng = np.random.default_rng(SEED + 607)
    build_instrument(rng, info["instrument_center"], mats)

    build_mist()
    build_lights(info["instrument_center"])
    vignette_path = make_vignette_mask(WORK / "vignette_mask.png")
    setup_compositor(vignette_path)
    return vignette_path


def main(argv=None):
    global PROJ, CAM, W, H
    t_start = time.perf_counter()
    args = parse_args(argv)
    args.out = args.out.resolve()
    args.blend = args.blend.resolve()
    args.meta = args.meta.resolve()
    args.sky = args.sky.resolve()
    setup_scene(args.width, args.height, args.samples)
    make_collections()
    make_camera()
    info = layout_scene()
    log(f"camera ready: horizon y={info['horizon_frac']:.4f}, moon R={info['moon_radius']:.2f} world units")
    sky_info = generate_sky(
        args.sky, info["horizon_frac"], info["moon_px"], info["moon_r_px"],
        info["canopy_px"], info["canopy_rx_px"], info["canopy_ry_px"],
    )
    if args.sky_only:
        log("sky-only run complete")
        return

    mats = make_materials()
    vignette_path = build_scene(args, info, mats, sky_info)
    log(f"scene built: {len(bpy.data.objects)} objects, {len(bpy.data.materials)} materials, "
        f"{len(bpy.data.meshes)} meshes")
    blend_seconds = 0.0
    if not args.no_blend:
        blend_seconds = save_blend(args.blend, args.sky, vignette_path, args, info)
    if args.build_only:
        log(f"build-only run complete -> {args.blend}")
        return

    args.out.parent.mkdir(parents=True, exist_ok=True)
    SCENE.render.filepath = str(args.out)
    log(f"rendering {W}x{H} Cycles CPU, {args.samples} samples -> {args.out}")
    t_render = time.perf_counter()
    bpy.ops.render.render(write_still=True)
    render_seconds = time.perf_counter() - t_render
    log(f"render complete in {render_seconds:.1f}s")

    if not args.out.exists():
        raise RuntimeError(f"render did not create {args.out}")
    img_stats = validate_image(args.out, W, H)
    total_seconds = time.perf_counter() - t_start
    record = {
        "artwork": {
            "title": TITLE,
            "series": "星汐 NOCTILUCA",
            "theme": "群星落潮的夜晚 / the night the stars fall in tide",
            "intended_use": "16:9 key visual and title-page background; no text or UI is baked in",
        },
        "image": {
            **img_stats,
            "file": file_record(args.out),
        },
        "render": {
            "engine": "CYCLES",
            "device": "CPU",
            "samples": int(args.samples),
            "seed": SEED,
            "adaptive_sampling": True,
            "adaptive_threshold": 0.02,
            "adaptive_min_samples": 16,
            "denoiser": "OPENIMAGEDENOISE",
            "max_bounces": 6,
            "diffuse_bounces": 2,
            "glossy_bounces": 4,
            "transmission_bounces": 4,
            "transparent_max_bounces": 24,
            "sample_clamp_indirect": 8.0,
            "threads": int(SCENE.render.threads),
            "render_seconds": round(render_seconds, 3),
            "total_script_seconds": round(total_seconds, 3),
            "sky_paint_seconds": sky_info["seconds"],
            "blend_save_seconds": round(blend_seconds, 3),
            "blender_version": bpy.app.version_string,
            "compositor": "Bloom (threshold 0.86, strength 0.40, size 0.70) -> Fog Glow (threshold 1.02, strength 0.18, size 0.80) -> vignette multiply",
            "color_management": {
                "view_transform": SCENE.view_settings.view_transform,
                "look": SCENE.view_settings.look,
                "exposure": round(float(SCENE.view_settings.exposure), 3),
            },
        },
        "scene": {
            "objects": len(bpy.data.objects),
            "meshes": len(bpy.data.meshes),
            "materials": len(bpy.data.materials),
            "collections": len(bpy.data.collections),
            "camera": {
                "location": list(CAM_LOC),
                "target": list(CAM_TARGET),
                "lens_mm": CAM_LENS,
                "sensor_mm": 36.0,
                "f_stop": 2.2,
                "focus_distance_m": 31.8,
                "horizon_screen_y": round(info["horizon_frac"], 5),
            },
            "moon_radius_world": round(info["moon_radius"], 3),
            "notes": "Fully procedural geometry, shaders and compositing; sky and vignette are generated by this script and packed into the .blend.",
        },
        "files": {
            "poster": file_record(args.out),
            "sky_backdrop": file_record(args.sky),
            "script": file_record(Path(__file__).resolve()),
        },
        "contents": [
            "Deep indigo night sky: dense stars, pale gold/cyan/pink accents, a diagonal galactic band, violet and magenta nebula, two restrained shooting stars.",
            "Teal-cyan and violet aurora curtains across the left and centre sky, with a faint lavender ribbon near the moon.",
            "A giant ringed blue-violet moon (right upper sky) with a soft icy halo and thin ringlet threads.",
            "A far-right armillary Somnia instrument: crescent cradle, three tilted rings, luminous arcs, graduation ticks, pointers, heart crystal, orbiting beads and seven hanging sleep-chimes.",
            "Centre-left Lumen Tree on a dark moss-lit island: twisted indigo trunk with glowing sap spirals, buttress roots, star-dust cloud crown (40k grains + hero sparks + soft nebula veil cards), 48 hanging light filaments with beads, fireflies and shoreline star dust.",
            "Winding cyan/gold star path from the lower-left water to the island, with faceted star-stones, luminous lilies, rising motes and floating sea stardust.",
            "Floating wind-chime crystals on a pale-gold crescent arch at left, with five faceted hanging crystals, threads, beads and glass motes.",
            "Obsidian mirror sea reflecting the sky, tree, moon and lights; layered mist cards, subtle bloom and vignette.",
        ],
        "known_limitations": [
            "Still key art only; no animation is included.",
            "Rendered with Cycles CPU (24 threads) for reliability; the GPU path was not used.",
            "Atmospheric mist is made from four camera-facing emissive alpha cards plus compositor glow, not a participating volumetric simulation.",
            "The sky and vignette are procedural 2D paintings generated by this script and packed as textures; all foreground objects, water reflections, lighting and depth of field are 3D Cycles.",
            "No title text, logo or UI is rendered; title overlay is left to the web layer.",
        ],
        "generated_at_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    if args.blend.exists() and not args.no_blend:
        record["files"]["blend"] = file_record(args.blend)
    args.meta.parent.mkdir(parents=True, exist_ok=True)
    tmp_meta = args.meta.with_suffix(args.meta.suffix + ".tmp")
    tmp_meta.write_text(json.dumps(record, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp_meta, args.meta)
    log(f"wrote metadata -> {args.meta}")
    log(f"POSTER OK | {args.out} | {W}x{H} | {render_seconds:.1f}s | "
        f"mean luma {img_stats['mean_luminance']:.4f}, std {img_stats['luminance_std']:.4f}")


if __name__ == "__main__":
    main()
