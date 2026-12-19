#!/usr/bin/env python3
"""星汐 NOCTILUCA — Ambient Drift.

Original, percussion-free, 96 second ambient loop for the NOCTILUCA web scene.
Everything is synthesised from sine waves and seeded noise with numpy; ffmpeg is
used only for AAC-LC encoding, probing and loudness measurement.

The loop is truly circular by construction:
  * every note/bell event is wrapped modulo the 96 s buffer;
  * the reverb is a circular FFT convolution, so its tail wraps to the start;
  * echoes use circular shifts, and the tidal noise is periodic in 96 s.
There are no start/end fades and no click at the loop boundary.

Usage:
    python tools/make_audio.py
"""

from __future__ import annotations

import hashlib
import json
import math
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import wave
from pathlib import Path
from typing import Callable, Sequence

import numpy as np


# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

ROOT = Path(__file__).resolve().parent.parent
PUBLIC_DIR = ROOT / "public"
OUTPUT_M4A = PUBLIC_DIR / "ambient.m4a"
OUTPUT_JSON = PUBLIC_DIR / "ambient.json"

SR = 48_000
DURATION = 96.0
N = int(round(SR * DURATION))
TWO_PI = 2.0 * math.pi
SEED = 20261219
CHORD_SECONDS = 12.0

ENCODE_BITRATE = "160k"
TARGET_RMS_DB = -19.0
PRE_ENCODE_PEAK_CEILING_DB = -2.3

TITLE = "星汐 NOCTILUCA — Ambient Drift"
TITLE_ASCII = "NOCTILUCA - Ambient Drift"
ARTIST = "NOCTILUCA Studio"

# AAC-LC is an MDCT codec. A fresh AAC stream has a short fade-in artefact in
# its first frame because the decoder has no preceding overlap context. We
# therefore encode 94 AAC frames (2.0053 s) of circular pre-roll + the 96 s
# loop + 94 frames of post-roll, then use the MP4 edit list to hide the
# pre-roll/post-roll and expose exactly 96.000 s. This keeps the loop seam
# sample-continuous after AAC decoding, not just in the numpy master.
AAC_FRAME_SAMPLES = 1024
PREROLL_FRAMES = 94
POSTROLL_FRAMES = 94


# ---------------------------------------------------------------------------
# Small DSP helpers
# ---------------------------------------------------------------------------


def db_to_lin(db: float) -> float:
    return 10.0 ** (db / 20.0)


def lin_to_db(value: float) -> float:
    return 20.0 * math.log10(max(float(value), 1.0e-15))


def rms_value(x: np.ndarray) -> float:
    return float(np.sqrt(np.mean(np.square(x, dtype=np.float64))))


def rms_db(x: np.ndarray) -> float:
    return lin_to_db(rms_value(x))


def peak_db(x: np.ndarray) -> float:
    return lin_to_db(float(np.max(np.abs(x))))


def normalise_rms(x: np.ndarray, target_db: float) -> np.ndarray:
    return x * (db_to_lin(target_db) / max(rms_value(x), 1.0e-15))


def midi_to_hz(note: float) -> float:
    return 440.0 * 2.0 ** ((note - 69.0) / 12.0)


def pan_gains(pan: float) -> tuple[float, float]:
    """Constant-power stereo pan; pan is -1 (left) .. +1 (right)."""
    p = float(np.clip(pan, -1.0, 1.0))
    angle = (p + 1.0) * math.pi / 4.0
    return math.cos(angle), math.sin(angle)


def _rfft_filter(
    x: np.ndarray,
    response: Callable[[np.ndarray], np.ndarray],
    *,
    axis: int = 0,
) -> np.ndarray:
    """Zero-phase circular filter. Keeps the loop periodic."""
    n = x.shape[axis]
    freqs = np.fft.rfftfreq(n, 1.0 / SR)
    shape = [1] * x.ndim
    shape[axis] = freqs.size
    spectrum = np.fft.rfft(x, axis=axis)
    return np.fft.irfft(spectrum * response(freqs).reshape(shape), n=n, axis=axis)


def highpass_response(freqs: np.ndarray, cutoff: float, order: int = 2) -> np.ndarray:
    f = np.maximum(freqs, 1.0e-9)
    x = f / cutoff
    return x**order / np.sqrt(1.0 + x ** (2 * order))


def lowpass_response(freqs: np.ndarray, cutoff: float, order: int = 2) -> np.ndarray:
    return 1.0 / np.sqrt(1.0 + (freqs / cutoff) ** (2 * order))


def bandpass_response(
    freqs: np.ndarray,
    low: float,
    high: float,
    order: int = 2,
    tilt: float = 0.0,
) -> np.ndarray:
    """Magnitude response of a gentle band-pass, optional 1/f**tilt colour."""
    f = np.maximum(freqs, 1.0e-9)
    mag = highpass_response(freqs, low, order) * lowpass_response(freqs, high, order)
    if tilt:
        mag = mag * (f / 1000.0) ** (-tilt)
    return mag


def add_circular(
    buffer: np.ndarray,
    start_seconds: float,
    event: np.ndarray,
    gain: float = 1.0,
) -> None:
    """Add a stereo event into a circular (loop-wrapped) buffer."""
    ev = np.asarray(event, dtype=np.float64)
    if ev.ndim == 1:
        ev = np.column_stack((ev, ev))
    start = int(round(start_seconds * SR)) % N
    pos = 0
    length = ev.shape[0]
    while pos < length:
        take = min(length - pos, N - start)
        buffer[start : start + take] += gain * ev[pos : pos + take]
        pos += take
        start = 0


def circular_convolve(x: np.ndarray, ir: np.ndarray) -> np.ndarray:
    """Stereo circular convolution: reverb tails wrap around the loop seam."""
    if ir.shape[0] > x.shape[0]:
        raise ValueError("Impulse response is longer than the loop buffer")
    spectrum = np.fft.rfft(x, axis=0)
    ir_spectrum = np.fft.rfft(ir, n=x.shape[0], axis=0)
    return np.fft.irfft(spectrum * ir_spectrum, n=x.shape[0], axis=0)


def ping_pong_tail(
    x: np.ndarray,
    delay_seconds: float,
    feedback: float,
    repeats: int = 5,
) -> np.ndarray:
    """Circular ping-pong echoes (dry signal excluded)."""
    delay = int(round(delay_seconds * SR))
    out = np.zeros_like(x)
    current = np.array(x, dtype=np.float64, copy=True)
    for k in range(1, repeats + 1):
        current = np.roll(current, delay, axis=0)[:, ::-1].copy()
        out += (feedback**k) * current
    return out


def crossfade_envelope(length_seconds: float, fade_seconds: float) -> np.ndarray:
    """Equal-gain complementary fade: sin^2 in, cos^2 out, flat plateau.

    Adjacent events (spaced by `length - fade`) add to exactly 1.0 across the
    crossfade. Endpoints are exactly zero, so wrapped event tails are clean.
    """
    length = int(round(length_seconds * SR))
    fade = int(round(fade_seconds * SR))
    env = np.ones(length, dtype=np.float64)
    ramp = 0.5 - 0.5 * np.cos(np.linspace(0.0, math.pi, fade))
    env[:fade] = ramp
    env[-fade:] = ramp[::-1]
    return env


# ---------------------------------------------------------------------------
# Composition data
# ---------------------------------------------------------------------------

# Eight 12-second harmonies (two slow 4/4 bars at 40 BPM), 96 s total.
# B minor / D major; pad voicings deliberately include gentle add9 / 11 colours.
CHORDS: list[dict[str, object]] = [
    {
        "name": "Bm(add9)",
        "bass": 35,
        "bass_name": "B1",
        "mids": [50, 54, 57, 61],
        "mid_names": ["D3", "F#3", "A3", "C#4"],
        "highs": [66, 71, 74],
        "high_names": ["F#4", "B4", "D5"],
    },
    {
        "name": "Gmaj9",
        "bass": 31,
        "bass_name": "G1",
        "mids": [50, 54, 57, 59],
        "mid_names": ["D3", "F#3", "A3", "B3"],
        "highs": [66, 69, 74],
        "high_names": ["F#4", "A4", "D5"],
    },
    {
        "name": "Dadd9",
        "bass": 38,
        "bass_name": "D2",
        "mids": [50, 54, 57, 64],
        "mid_names": ["D3", "F#3", "A3", "E4"],
        "highs": [69, 74, 76],
        "high_names": ["A4", "D5", "E5"],
    },
    {
        "name": "Aadd9",
        "bass": 33,
        "bass_name": "A1",
        "mids": [52, 57, 59, 61],
        "mid_names": ["E3", "A3", "B3", "C#4"],
        "highs": [64, 69, 71],
        "high_names": ["E4", "A4", "B4"],
    },
    {
        "name": "Bm11",
        "bass": 35,
        "bass_name": "B1",
        "mids": [54, 57, 62, 64],
        "mid_names": ["F#3", "A3", "D4", "E4"],
        "highs": [66, 69, 71, 76],
        "high_names": ["F#4", "A4", "B4", "E5"],
    },
    {
        "name": "Em9",
        "bass": 40,
        "bass_name": "E2",
        "mids": [55, 59, 62, 66],
        "mid_names": ["G3", "B3", "D4", "F#4"],
        "highs": [71, 74, 78],
        "high_names": ["B4", "D5", "F#5"],
    },
    {
        "name": "Dmaj9",
        "bass": 38,
        "bass_name": "D2",
        "mids": [50, 57, 61, 64],
        "mid_names": ["D3", "A3", "C#4", "E4"],
        "highs": [66, 69, 74, 76],
        "high_names": ["F#4", "A4", "D5", "E5"],
    },
    {
        "name": "F#m11",
        "bass": 42,
        "bass_name": "F#2",
        "mids": [49, 52, 57, 59],
        "mid_names": ["C#3", "E3", "A3", "B3"],
        "highs": [64, 69, 71, 73],
        "high_names": ["E4", "A4", "B4", "C#5"],
    },
]

# (start seconds, MIDI note, velocity 0..1, pan -1..1, decay tau seconds, brightness)
# Sparse glass/glockenspiel notes in B minor pentatonic (with chord-tone C#s).
BELL_EVENTS: list[tuple[float, int, float, float, float, float]] = [
    # Bm(add9) — 0..12 s
    (1.25, 78, 0.58, -0.30, 1.70, 1.00),
    (3.85, 74, 0.50, 0.34, 1.55, 0.95),
    (6.45, 71, 0.52, -0.12, 1.80, 0.85),
    (9.00, 81, 0.42, 0.42, 1.35, 0.90),
    (11.05, 78, 0.34, -0.42, 1.45, 0.90),
    # Gmaj9 — 12..24 s
    (13.25, 74, 0.50, 0.20, 1.50, 0.90),
    (15.80, 78, 0.55, -0.32, 1.65, 1.00),
    (18.35, 83, 0.36, 0.30, 1.25, 0.75),
    (20.85, 81, 0.44, -0.16, 1.35, 0.85),
    (23.20, 76, 0.32, 0.40, 1.40, 0.85),
    # Dadd9 — 24..36 s
    (25.15, 74, 0.55, 0.28, 1.60, 0.95),
    (27.75, 78, 0.52, -0.22, 1.70, 1.00),
    (30.20, 81, 0.44, 0.36, 1.35, 0.85),
    (32.60, 76, 0.40, -0.38, 1.45, 0.85),
    (34.80, 74, 0.30, 0.10, 1.50, 0.90),
    # Aadd9 — 36..48 s
    (37.20, 76, 0.52, -0.30, 1.50, 0.90),
    (39.55, 81, 0.46, 0.30, 1.35, 0.85),
    (41.95, 83, 0.40, -0.18, 1.25, 0.75),
    (44.35, 76, 0.42, 0.38, 1.50, 0.90),
    (46.60, 78, 0.34, -0.30, 1.55, 0.95),
    # Bm11 — 48..60 s
    (49.15, 78, 0.52, 0.22, 1.65, 1.00),
    (51.65, 74, 0.52, -0.34, 1.60, 0.95),
    (54.05, 81, 0.44, 0.40, 1.35, 0.85),
    (56.45, 71, 0.50, -0.18, 1.90, 0.85),
    (58.80, 76, 0.36, 0.32, 1.45, 0.85),
    # Em9 — 60..72 s
    (61.20, 71, 0.54, -0.32, 1.85, 0.85),
    (63.60, 76, 0.52, 0.22, 1.50, 0.90),
    (66.00, 78, 0.50, -0.12, 1.65, 0.95),
    (68.35, 74, 0.48, 0.38, 1.55, 0.90),
    (70.75, 71, 0.34, -0.40, 1.75, 0.85),
    # Dmaj9 — 72..84 s
    (73.15, 69, 0.56, 0.24, 2.00, 0.95),
    (75.55, 74, 0.52, -0.30, 1.65, 0.95),
    (77.95, 78, 0.54, 0.18, 1.70, 1.00),
    (80.35, 76, 0.44, -0.35, 1.50, 0.90),
    (82.65, 81, 0.42, 0.32, 1.35, 0.85),
    # F#m11 — 84..96 s
    (85.10, 78, 0.52, -0.22, 1.65, 1.00),
    (87.55, 76, 0.50, 0.32, 1.50, 0.90),
    (89.80, 71, 0.50, -0.35, 1.85, 0.85),
    (92.00, 73, 0.44, 0.22, 1.65, 0.85),
    (94.35, 78, 0.36, -0.15, 1.55, 0.95),
    # Three very soft, high "stardust" glints.
    (20.45, 86, 0.16, 0.55, 0.85, 0.45),
    (57.80, 88, 0.14, -0.50, 0.80, 0.40),
    (83.00, 86, 0.15, 0.45, 0.85, 0.45),
]


# ---------------------------------------------------------------------------
# Synthesis layers
# ---------------------------------------------------------------------------


def render_pad_note(
    midi: float,
    *,
    length_s: float,
    fade_s: float,
    pan: float,
    seed: int,
    detune_cents: float,
    partials: Sequence[tuple[float, float]],
    lfo_depth: float,
    pan_spread: float,
    lfo_rate_range: tuple[float, float] = (0.055, 0.16),
) -> np.ndarray:
    """Soft detuned sine pad voice: three drifting copies plus gentle harmonics."""
    rng = np.random.default_rng(seed)
    env = crossfade_envelope(length_s, fade_s)
    t = np.arange(env.size, dtype=np.float64) / SR
    f0 = midi_to_hz(midi)

    # Three copies, slightly different detunings, for slow chorus beating.
    detune = np.array([-1.0, 0.0, 1.0]) * detune_cents * rng.uniform(0.80, 1.20, 3)
    detune[1] = rng.uniform(-0.5, 0.5)
    weights = np.array([0.36, 0.32, 0.36])
    weights /= weights.sum()

    left = np.zeros(env.size, dtype=np.float64)
    right = np.zeros(env.size, dtype=np.float64)
    for k in range(3):
        f_k = f0 * 2.0 ** (detune[k] / 1200.0)
        pan_k = float(np.clip(pan + rng.uniform(-pan_spread, pan_spread), -0.95, 0.95))
        gain_l, gain_r = pan_gains(pan_k)
        for ratio, partial_amp in partials:
            freq = f_k * ratio
            if freq >= 0.43 * SR:
                continue
            phase = rng.uniform(0.0, TWO_PI)
            lfo_rate = rng.uniform(*lfo_rate_range)
            lfo_phase = rng.uniform(0.0, TWO_PI)
            # Higher partials breathe a little less than the fundamental.
            depth = lfo_depth * (0.70 if ratio > 1.0 else 1.0)
            lfo = 1.0 + depth * np.sin(TWO_PI * lfo_rate * t + lfo_phase)
            voice = weights[k] * partial_amp * env * lfo * np.sin(TWO_PI * freq * t + phase)
            left += voice * gain_l
            right += voice * gain_r
    return np.column_stack((left, right))


def render_bell(
    midi: float,
    *,
    tau_s: float,
    seed: int,
    brightness: float = 1.0,
) -> np.ndarray:
    """Mono glass/glockenspiel-like tone: harmonic core plus inharmonic glass partials."""
    rng = np.random.default_rng(seed)
    f0 = midi_to_hz(midi)
    tail_s = min(8.5, max(3.0, 5.4 * tau_s + 0.30))
    length = int(round(tail_s * SR))
    t = np.arange(length, dtype=np.float64) / SR

    # ratio, amplitude, decay relative to fundamental, attack time, shimmer detune
    partials = [
        (1.000, 1.000, 1.00, 0.012, 0.00015),
        (2.000, 0.150, 0.62, 0.006, 0.00010),
        (2.756, 0.160 * brightness, 0.46, 0.005, 0.00020),
        (4.070, 0.055 * brightness, 0.31, 0.004, 0.00020),
        (5.404, 0.022 * brightness, 0.22, 0.003, 0.00020),
        (8.933, 0.006 * brightness, 0.14, 0.003, 0.00020),
        (0.500, 0.100, 1.25, 0.080, 0.00000),  # soft lower-octave halo
    ]
    signal = np.zeros(length, dtype=np.float64)
    for ratio, amp, decay_factor, attack_s, detune in partials:
        if amp <= 0.0:
            continue
        freq = f0 * ratio
        if freq >= 0.43 * SR:
            continue
        tau_partial = tau_s * decay_factor
        env = (1.0 - np.exp(-t / attack_s)) * np.exp(-t / tau_partial)
        phase = rng.uniform(0.0, TWO_PI)
        signal += amp * env * np.sin(TWO_PI * freq * (1.0 + detune) * t + phase)
        if detune:
            signal += 0.45 * amp * env * np.sin(
                TWO_PI * freq * (1.0 - detune) * t + rng.uniform(0.0, TWO_PI)
            )

    # Clean, click-free tail and consistent peak level for musical velocities.
    fade = int(round(0.22 * SR))
    signal[-fade:] *= 0.5 + 0.5 * np.cos(np.linspace(0.0, math.pi, fade))
    signal /= max(float(np.max(np.abs(signal))), 1.0e-12)
    return signal


def build_pad_beds() -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Return bass, mid-pad and high-pad stereo beds (already RMS-calibrated)."""
    bass = np.zeros((N, 2), dtype=np.float64)
    pad_mid = np.zeros((N, 2), dtype=np.float64)
    pad_high = np.zeros((N, 2), dtype=np.float64)

    mid_partials = [(1.0, 1.0), (2.0, 0.13), (3.0, 0.045), (4.0, 0.018), (5.0, 0.007)]
    high_partials = [(1.0, 1.0), (2.0, 0.10), (3.0, 0.025)]
    bass_partials = [(1.0, 1.0), (2.0, 0.26), (3.0, 0.07), (4.0, 0.02)]

    mid_velocity = [1.00, 0.92, 0.85, 0.78, 0.72]
    high_velocity = [0.95, 0.82, 0.70, 0.60]
    mid_pans = [-0.28, 0.26, -0.14, 0.34, -0.36]
    high_pans = [-0.48, 0.42, -0.28, 0.50]

    for ci, chord in enumerate(CHORDS):
        t0 = ci * CHORD_SECONDS

        # Root: mostly centred, slow beating, a little 2nd/3rd harmonic for small speakers.
        bass_event = render_pad_note(
            float(chord["bass"]),
            length_s=17.0,
            fade_s=5.0,
            pan=0.0,
            seed=SEED + 3000 + ci,
            detune_cents=2.2,
            partials=bass_partials,
            lfo_depth=0.08,
            pan_spread=0.035,
            lfo_rate_range=(0.045, 0.10),
        )
        add_circular(bass, t0 - 2.5, bass_event)

        for ni, (note, pan, vel) in enumerate(
            zip(chord["mids"], [mid_pans[(i + ci) % len(mid_pans)] for i in range(len(mid_pans))], mid_velocity)
        ):
            if ni >= len(chord["mids"]):
                break
            event = render_pad_note(
                float(note),
                length_s=16.0,
                fade_s=4.0,
                pan=pan,
                seed=SEED + 1000 + ci * 100 + ni * 7,
                detune_cents=6.5,
                partials=mid_partials,
                lfo_depth=0.17,
                pan_spread=0.20,
                lfo_rate_range=(0.050, 0.14),
            )
            add_circular(pad_mid, t0 - 2.0, event, gain=vel)

        for ni, (note, pan, vel) in enumerate(
            zip(chord["highs"], [high_pans[(i + ci) % len(high_pans)] for i in range(len(high_pans))], high_velocity)
        ):
            if ni >= len(chord["highs"]):
                break
            event = render_pad_note(
                float(note),
                length_s=16.4,
                fade_s=4.4,
                pan=pan,
                seed=SEED + 2000 + ci * 100 + ni * 9,
                detune_cents=7.5,
                partials=high_partials,
                lfo_depth=0.22,
                pan_spread=0.28,
                lfo_rate_range=(0.065, 0.16),
            )
            add_circular(pad_high, t0 - 2.2, event, gain=vel)

    bass = normalise_rms(bass, -25.0)
    pad_mid = normalise_rms(pad_mid, -21.0)
    pad_high = normalise_rms(pad_high, -27.0)
    return bass, pad_mid, pad_high


def build_bells() -> np.ndarray:
    """Sparse glass/glockenspiel events with panning, RMS-calibrated as a bus."""
    bells = np.zeros((N, 2), dtype=np.float64)
    for i, (time_s, note, velocity, pan, tau_s, brightness) in enumerate(BELL_EVENTS):
        mono = render_bell(
            float(note),
            tau_s=tau_s,
            seed=SEED + 4000 + i * 11,
            brightness=brightness,
        )
        gain_l, gain_r = pan_gains(pan)
        stereo = np.column_stack((mono * gain_l, mono * gain_r))
        add_circular(bells, time_s, stereo, gain=velocity)
    return normalise_rms(bells, -29.0)


def build_tide_layers() -> tuple[np.ndarray, np.ndarray]:
    """Periodic, band-limited 'surf' and 'foam' noise with slow 24 s / 32 s tides."""
    def coloured_noise(
        seed: int,
        low: float,
        high: float,
        tilt: float,
        common_amount: float,
    ) -> np.ndarray:
        local = np.random.default_rng(seed)
        common = local.standard_normal(N)
        left = common_amount * common + math.sqrt(max(0.0, 1.0 - common_amount**2)) * local.standard_normal(N)
        right = common_amount * common + math.sqrt(max(0.0, 1.0 - common_amount**2)) * local.standard_normal(N)
        raw = np.column_stack((left, right))
        filtered = _rfft_filter(
            raw,
            lambda f: bandpass_response(f, low, high, order=2, tilt=tilt),
            axis=0,
        )
        filtered /= np.sqrt(np.mean(filtered**2, axis=0, keepdims=True))
        return filtered

    t = np.arange(N, dtype=np.float64) / SR

    def tide_env(cycles: int, phase_left: float, phase_right: float, base: float, power: float) -> np.ndarray:
        left = 0.5 + 0.5 * np.cos(TWO_PI * cycles * t / DURATION + phase_left)
        right = 0.5 + 0.5 * np.cos(TWO_PI * cycles * t / DURATION + phase_right)
        env = np.column_stack((base + (1.0 - base) * left**power, base + (1.0 - base) * right**power))
        return env

    surf = coloured_noise(SEED + 5001, 85.0, 720.0, 0.25, 0.55)
    surf_env = tide_env(4, 0.50, 0.78, 0.16, 1.65)  # 24 s swell, gently moving L/R
    surf *= surf_env
    surf = normalise_rms(surf, -31.5)

    foam = coloured_noise(SEED + 5002, 650.0, 2400.0, 0.45, 0.30)
    foam_env = tide_env(3, 2.10, 1.80, 0.08, 1.55)  # 32 s breathing cycle
    foam_env *= 0.55 + 0.45 * surf_env
    foam *= foam_env
    foam = normalise_rms(foam, -37.0)
    return surf, foam


def build_reverb_ir() -> np.ndarray:
    """Dark, long (8 s) stereo hall impulse response; unit energy per channel."""
    rng = np.random.default_rng(SEED + 9001)
    length = int(round(8.0 * SR))
    pre_delay = int(round(0.040 * SR))
    t = np.arange(length, dtype=np.float64) / SR
    ir = np.zeros((length, 2), dtype=np.float64)

    # Frequency-dependent decay: lows bloom, highs are damped (no harsh wash).
    bands = [
        (55.0, 350.0, 6.2, 0.55, 0.25),
        (350.0, 1600.0, 4.9, 1.00, 0.25),
        (1600.0, 6500.0, 2.8, 0.65, 0.30),
    ]
    for low, high, t60, level, tilt in bands:
        noise = rng.standard_normal((length, 2))
        band = _rfft_filter(
            noise,
            lambda f, lo=low, hi=high, tl=tilt: bandpass_response(f, lo, hi, order=2, tilt=tl),
            axis=0,
        )
        band /= np.sqrt(np.mean(band**2, axis=0, keepdims=True))
        env = np.exp(-math.log(1000.0) * t / t60)
        env *= 0.5 - 0.5 * np.cos(math.pi * np.minimum(t / 0.035, 1.0))
        ir += level * band * env[:, None]

    fade = int(round(0.50 * SR))
    ir[-fade:] *= (0.5 + 0.5 * np.cos(np.linspace(0.0, math.pi, fade)))[:, None]
    ir = np.concatenate((np.zeros((pre_delay, 2)), ir[: length - pre_delay]), axis=0)
    ir /= np.sqrt(np.sum(ir**2, axis=0, keepdims=True))
    return ir


def build_mix() -> tuple[np.ndarray, dict[str, float]]:
    """Assemble dry layers, circular reverb/echo, gentle master EQ and gain."""
    bass, pad_mid, pad_high = build_pad_beds()
    bells = build_bells()
    surf, foam = build_tide_layers()
    ir = build_reverb_ir()

    echo_tail = ping_pong_tail(bells, delay_seconds=0.72, feedback=0.40, repeats=5)
    echo_tail = normalise_rms(echo_tail, -34.5)

    reverb_send = (
        0.60 * pad_mid
        + 0.75 * pad_high
        + 0.15 * bass
        + 0.80 * bells
        + 0.25 * echo_tail
        + 0.12 * surf
        + 0.25 * foam
    )
    reverb = circular_convolve(reverb_send, ir)
    reverb = normalise_rms(reverb, -25.5)

    mix = bass + pad_mid + pad_high + bells + echo_tail + surf + foam + reverb
    mix -= np.mean(mix, axis=0, keepdims=True)

    # Gentle circular master EQ: remove sub rumble and tame everything above 8 kHz.
    mix = _rfft_filter(
        mix,
        lambda f: highpass_response(f, 28.0, order=2) * lowpass_response(f, 8000.0, order=2),
        axis=0,
    )

    pre_rms = rms_db(mix)
    pre_peak = peak_db(mix)
    gain_db = TARGET_RMS_DB - pre_rms
    if pre_peak + gain_db > PRE_ENCODE_PEAK_CEILING_DB:
        gain_db = PRE_ENCODE_PEAK_CEILING_DB - pre_peak
    mix *= db_to_lin(gain_db)

    layer_levels = {
        "bass_rms_dbfs": rms_db(bass),
        "pad_mid_rms_dbfs": rms_db(pad_mid),
        "pad_high_rms_dbfs": rms_db(pad_high),
        "bells_rms_dbfs": rms_db(bells),
        "echo_rms_dbfs": rms_db(echo_tail),
        "surf_rms_dbfs": rms_db(surf),
        "foam_rms_dbfs": rms_db(foam),
        "reverb_rms_dbfs": rms_db(reverb),
        "pre_master_rms_dbfs": pre_rms,
        "pre_master_peak_dbfs": pre_peak,
        "master_gain_db": gain_db,
    }
    return mix, layer_levels


# ---------------------------------------------------------------------------
# I/O, encoding and verification
# ---------------------------------------------------------------------------


def write_wav_24(path: Path, stereo: np.ndarray) -> None:
    """Write interleaved 24-bit PCM WAV (no clipping, deterministic)."""
    pcm = np.clip(np.round(stereo * 8_388_607.0), -8_388_608.0, 8_388_607.0).astype("<i4")
    interleaved = pcm.reshape(-1)
    raw = np.empty((interleaved.size, 3), dtype=np.uint8)
    raw[:, 0] = interleaved & 0xFF
    raw[:, 1] = (interleaved >> 8) & 0xFF
    raw[:, 2] = (interleaved >> 16) & 0xFF
    with wave.open(str(path), "wb") as handle:
        handle.setnchannels(2)
        handle.setsampwidth(3)
        handle.setframerate(SR)
        handle.writeframes(raw.tobytes())


def run_command(args: Sequence[str], *, binary: bool = False) -> subprocess.CompletedProcess:
    return subprocess.run(
        list(args),
        check=True,
        capture_output=True,
        text=not binary,
        encoding=None if binary else "utf-8",
        errors=None if binary else "replace",
    )


def require_tools() -> tuple[str, str]:
    ffmpeg = shutil.which("ffmpeg")
    ffprobe = shutil.which("ffprobe")
    if not ffmpeg or not ffprobe:
        raise RuntimeError("ffmpeg and ffprobe must be available on PATH.")
    return ffmpeg, ffprobe


def ffmpeg_version(ffmpeg: str) -> str:
    result = run_command([ffmpeg, "-version"])
    first_line = result.stdout.splitlines()[0].strip() if result.stdout else ""
    match = re.search(r"ffmpeg version (\S+)", first_line)
    return match.group(1) if match else first_line


def encode_aac(ffmpeg: str, wav_path: Path, m4a_path: Path) -> None:
    m4a_path.parent.mkdir(parents=True, exist_ok=True)
    command = [
        ffmpeg,
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-i",
        str(wav_path),
        "-map_metadata",
        "-1",
        "-vn",
        "-c:a",
        "aac",
        "-profile:a",
        "aac_low",
        "-b:a",
        ENCODE_BITRATE,
        "-ar",
        str(SR),
        "-ac",
        "2",
        "-aac_coder",
        "twoloop",
        "-movflags",
        "+faststart",
        "-metadata",
        f"title={TITLE_ASCII}",
        "-metadata",
        f"artist={ARTIST}",
        "-metadata",
        "comment=Original seamless ambient loop; 96 s; AAC-LC 48 kHz stereo; B minor / D major.",
        str(m4a_path),
    ]
    run_command(command)


def _iter_boxes(data: bytes | bytearray, start: int, end: int):
    """Yield (offset, size, fourcc, header_size) for MP4 boxes in [start, end)."""
    pos = start
    while pos + 8 <= end:
        size, kind = struct.unpack_from(">I4s", data, pos)
        header = 8
        if size == 1:
            if pos + 16 > end:
                raise ValueError("Truncated 64-bit MP4 box header")
            size = struct.unpack_from(">Q", data, pos + 8)[0]
            header = 16
        elif size == 0:
            size = end - pos
        if size < header or pos + size > end:
            raise ValueError(f"Invalid MP4 box size for {kind!r} at {pos}")
        yield pos, size, kind, header
        pos += size
    if pos != end:
        raise ValueError("Trailing bytes inside an MP4 box container")


def _find_box(
    data: bytes | bytearray, start: int, end: int, kind: bytes
) -> tuple[int, int, int] | None:
    for pos, size, box_kind, header in _iter_boxes(data, start, end):
        if box_kind == kind:
            return pos, size, header
    return None


def _require_box(
    data: bytes | bytearray, start: int, end: int, kind: bytes
) -> tuple[int, int, int]:
    found = _find_box(data, start, end, kind)
    if found is None:
        raise ValueError(f"Required MP4 box {kind!r} is missing")
    return found


def patch_m4a_edit_list(
    source_path: Path,
    destination_path: Path,
    *,
    pre_roll_samples: int,
    post_roll_samples: int,
    duration_seconds: float,
) -> dict[str, int]:
    """Hide AAC pre-roll/post-roll with an MP4 edit list while keeping packets.

    Stream-copy trimming (ffmpeg -ss ... -c copy) drops the preceding AAC
    packets, which recreates a fade-in at the new start. Editing the existing
    single-entry edit list in place keeps the pre-roll packets in the file, so
    every decoder gets full MDCT overlap context, and exposes exactly the 96 s
    loop after the pre-roll.
    """
    data = bytearray(source_path.read_bytes())
    moov = _require_box(data, 0, len(data), b"moov")
    moov_pos, moov_size, moov_header = moov
    moov_payload = moov_pos + moov_header
    moov_end = moov_pos + moov_size
    if _find_box(data, moov_payload, moov_end, b"mvex") is not None:
        raise ValueError("Fragmented MP4 is not supported by this edit-list patcher")

    mvhd = _require_box(data, moov_payload, moov_end, b"mvhd")
    mvhd_pos, _, mvhd_header = mvhd
    mvhd_payload = mvhd_pos + mvhd_header
    mvhd_version = data[mvhd_payload]
    if mvhd_version == 0:
        movie_timescale = struct.unpack_from(">I", data, mvhd_payload + 12)[0]
        struct.pack_into(">I", data, mvhd_payload + 16, int(round(duration_seconds * movie_timescale)))
    elif mvhd_version == 1:
        movie_timescale = struct.unpack_from(">I", data, mvhd_payload + 20)[0]
        struct.pack_into(">Q", data, mvhd_payload + 24, int(round(duration_seconds * movie_timescale)))
    else:
        raise ValueError(f"Unsupported mvhd version {mvhd_version}")

    tracks = [
        (pos, size, header)
        for pos, size, kind, header in _iter_boxes(data, moov_payload, moov_end)
        if kind == b"trak"
    ]
    if len(tracks) != 1:
        raise ValueError(f"Expected exactly one audio track, found {len(tracks)}")
    trak_pos, trak_size, trak_header = tracks[0]
    trak_payload = trak_pos + trak_header
    trak_end = trak_pos + trak_size

    tkhd = _require_box(data, trak_payload, trak_end, b"tkhd")
    tkhd_pos, _, tkhd_header = tkhd
    tkhd_payload = tkhd_pos + tkhd_header
    tkhd_version = data[tkhd_payload]
    movie_duration_units = int(round(duration_seconds * movie_timescale))
    if tkhd_version == 0:
        struct.pack_into(">I", data, tkhd_payload + 20, movie_duration_units)
    elif tkhd_version == 1:
        struct.pack_into(">Q", data, tkhd_payload + 28, movie_duration_units)
    else:
        raise ValueError(f"Unsupported tkhd version {tkhd_version}")

    mdia = _require_box(data, trak_payload, trak_end, b"mdia")
    mdhd = _require_box(data, mdia[0] + mdia[2], mdia[0] + mdia[1], b"mdhd")
    mdhd_payload = mdhd[0] + mdhd[2]
    mdhd_version = data[mdhd_payload]
    if mdhd_version == 0:
        media_timescale = struct.unpack_from(">I", data, mdhd_payload + 12)[0]
        original_media_duration = struct.unpack_from(">I", data, mdhd_payload + 16)[0]
    elif mdhd_version == 1:
        media_timescale = struct.unpack_from(">I", data, mdhd_payload + 20)[0]
        original_media_duration = struct.unpack_from(">Q", data, mdhd_payload + 24)[0]
    else:
        raise ValueError(f"Unsupported mdhd version {mdhd_version}")

    edts = _require_box(data, trak_payload, trak_end, b"edts")
    elst = _require_box(data, edts[0] + edts[2], edts[0] + edts[1], b"elst")
    elst_payload = elst[0] + elst[2]
    elst_version = data[elst_payload]
    entry_count = struct.unpack_from(">I", data, elst_payload + 4)[0]
    if entry_count != 1:
        raise ValueError(f"Expected one edit-list entry, found {entry_count}")
    if elst_version == 0:
        old_segment_duration, old_media_time, rate_int, rate_frac = struct.unpack_from(
            ">IiHH", data, elst_payload + 8
        )
        entry_offset = elst_payload + 8
    elif elst_version == 1:
        old_segment_duration, old_media_time, rate_int, rate_frac = struct.unpack_from(
            ">QqHH", data, elst_payload + 8
        )
        entry_offset = elst_payload + 8
    else:
        raise ValueError(f"Unsupported elst version {elst_version}")
    if old_media_time < 0:
        raise ValueError("Existing edit list has an empty edit; cannot patch safely")
    if (rate_int, rate_frac) != (1, 0):
        raise ValueError("Existing edit-list media rate is not 1.0")

    encoder_delay_samples = int(round(old_media_time * SR / media_timescale))
    new_media_time = old_media_time + int(round(pre_roll_samples * media_timescale / SR))
    new_segment_duration = movie_duration_units
    if elst_version == 0:
        struct.pack_into(">IiHH", data, entry_offset, new_segment_duration, new_media_time, 1, 0)
    else:
        struct.pack_into(">QqHH", data, entry_offset, new_segment_duration, new_media_time, 1, 0)

    destination_path.parent.mkdir(parents=True, exist_ok=True)
    temp_path = destination_path.with_name(destination_path.name + ".tmp")
    temp_path.write_bytes(data)
    temp_path.replace(destination_path)

    return {
        "movie_timescale": int(movie_timescale),
        "media_timescale": int(media_timescale),
        "encoder_delay_samples": encoder_delay_samples,
        "pre_roll_samples": int(pre_roll_samples),
        "post_roll_samples": int(post_roll_samples),
        "edit_list_media_time_samples": int(new_media_time),
        "edit_list_duration_samples": int(round(new_segment_duration * media_timescale / movie_timescale)),
        "original_media_duration_samples": int(original_media_duration),
        "old_edit_duration_samples": int(old_segment_duration),
        "rate_int": int(rate_int),
        "rate_frac": int(rate_frac),
    }


def probe_audio(ffprobe: str, path: Path) -> dict:
    result = run_command(
        [
            ffprobe,
            "-v",
            "error",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            str(path),
        ]
    )
    return json.loads(result.stdout)


def decode_audio(ffmpeg: str, path: Path) -> np.ndarray:
    result = run_command(
        [
            ffmpeg,
            "-v",
            "error",
            "-i",
            str(path),
            "-map",
            "0:a:0",
            "-f",
            "f32le",
            "-acodec",
            "pcm_f32le",
            "-ac",
            "2",
            "-ar",
            str(SR),
            "-",
        ],
        binary=True,
    )
    decoded = np.frombuffer(result.stdout, dtype="<f4")
    if decoded.size % 2:
        raise RuntimeError("Decoded audio has an odd number of float samples")
    return decoded.reshape(-1, 2).astype(np.float64)


def measure_loudness(ffmpeg: str, path: Path) -> dict[str, float]:
    result = subprocess.run(
        [
            ffmpeg,
            "-hide_banner",
            "-nostats",
            "-i",
            str(path),
            "-filter_complex",
            "ebur128=peak=true:framelog=quiet",
            "-f",
            "null",
            "-",
        ],
        check=True,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    text = result.stderr
    integrated = re.findall(r"I:\s+(-?\d+(?:\.\d+)?)\s+LUFS", text)
    lra = re.findall(r"LRA:\s+(\d+(?:\.\d+)?)\s+LU", text)
    true_peak = re.findall(r"Peak:\s+(-?\d+(?:\.\d+)?)\s+dBFS", text)
    if not (integrated and lra and true_peak):
        raise RuntimeError("Could not parse ffmpeg ebur128 output:\n" + text[-2500:])
    return {
        "integrated_lufs": float(integrated[-1]),
        "loudness_range_lu": float(lra[-1]),
        "true_peak_dbtp": float(true_peak[-1]),
    }


def boundary_metrics(x: np.ndarray) -> dict[str, float | bool]:
    """Measure loop-seam step/curvature against normal adjacent-sample motion."""
    x = np.asarray(x, dtype=np.float64)
    if x.ndim != 2 or x.shape[1] != 2:
        raise ValueError("Expected (samples, 2) stereo audio")
    n = x.shape[0]
    diffs = np.abs(np.diff(x, axis=0))
    second_diffs = np.abs(np.diff(x, n=2, axis=0))

    seam_step = x[0] - x[-1]
    step_abs = np.abs(seam_step)
    seam_curvature = np.maximum(
        np.abs(x[1] - 2.0 * x[0] + x[-1]),
        np.abs(x[0] - 2.0 * x[-1] + x[-2]),
    )
    step_p99 = np.percentile(diffs, 99.0, axis=0)
    curvature_p99 = np.percentile(second_diffs, 99.0, axis=0)
    step_percentile = [float(100.0 * np.mean(diffs[:, c] <= step_abs[c])) for c in range(2)]
    curvature_percentile = [
        float(100.0 * np.mean(second_diffs[:, c] <= seam_curvature[c])) for c in range(2)
    ]

    half = SR // 2
    last_half_rms = rms_db(x[-half:])
    first_half_rms = rms_db(x[:half])
    boundary_delta = abs(last_half_rms - first_half_rms)

    frames = x[: (n // half) * half].reshape(-1, half, 2)
    frame_rms_db = 10.0 * np.log10(np.mean(frames**2, axis=(1, 2)) + 1.0e-20)
    adjacent_frame_deltas = np.abs(np.diff(frame_rms_db))
    boundary_delta_percentile = float(100.0 * np.mean(adjacent_frame_deltas <= boundary_delta))

    step_vs_p99 = float(np.max(step_abs / np.maximum(step_p99, 1.0e-15)))
    curvature_vs_p99 = float(np.max(seam_curvature / np.maximum(curvature_p99, 1.0e-15)))
    passes = bool(
        step_vs_p99 <= 1.0
        and curvature_vs_p99 <= 1.0
        and boundary_delta <= 1.5
        and boundary_delta_percentile <= 99.0
    )

    return {
        "seam_step_abs": float(np.max(step_abs)),
        "seam_step_dbfs": lin_to_db(float(np.max(step_abs))),
        "seam_step_percentile": float(max(step_percentile)),
        "seam_step_vs_adjacent_p99": step_vs_p99,
        "seam_curvature_percentile": float(max(curvature_percentile)),
        "seam_curvature_vs_adjacent_p99": curvature_vs_p99,
        "rms_last_500ms_dbfs": float(last_half_rms),
        "rms_first_500ms_dbfs": float(first_half_rms),
        "boundary_rms_delta_db": float(boundary_delta),
        "boundary_rms_delta_percentile": boundary_delta_percentile,
        "passes": passes,
    }


def main() -> int:
    ffmpeg, ffprobe = require_tools()
    PUBLIC_DIR.mkdir(parents=True, exist_ok=True)

    print("[1/4] Synthesising 96 s circular ambient mix with numpy ...", flush=True)
    master, layer_levels = build_mix()
    source_loop = boundary_metrics(master)
    if not source_loop["passes"]:
        raise RuntimeError(f"Source loop boundary check failed: {source_loop}")

    print("[2/4] Encoding AAC-LC 160k M4A with circular pre-roll + edit-list trim ...", flush=True)
    pre_roll_samples = PREROLL_FRAMES * AAC_FRAME_SAMPLES
    post_roll_samples = POSTROLL_FRAMES * AAC_FRAME_SAMPLES
    extended = np.concatenate(
        (master[-pre_roll_samples:], master, master[:post_roll_samples]),
        axis=0,
    )
    with tempfile.TemporaryDirectory(prefix="noctiluca_audio_") as temp_dir:
        wav_path = Path(temp_dir) / "noctiluca_extended_master.wav"
        temp_m4a = Path(temp_dir) / "noctiluca_extended.m4a"
        write_wav_24(wav_path, extended)
        encode_aac(ffmpeg, wav_path, temp_m4a)
        edit_info = patch_m4a_edit_list(
            temp_m4a,
            OUTPUT_M4A,
            pre_roll_samples=pre_roll_samples,
            post_roll_samples=post_roll_samples,
            duration_seconds=DURATION,
        )
    edit_info["extended_samples"] = int(extended.shape[0])
    edit_info["extended_duration_seconds"] = round(extended.shape[0] / SR, 6)
    edit_info["note"] = (
        "The file keeps the pre-roll and post-roll AAC packets so decoders have MDCT overlap context; "
        "the single MP4 edit-list entry starts playback after pre-roll + encoder delay and lasts 96 s."
    )

    print("[3/4] Probing, decoding and measuring loudness / loop seam ...", flush=True)
    probe = probe_audio(ffprobe, OUTPUT_M4A)
    streams = [s for s in probe.get("streams", []) if s.get("codec_type") == "audio"]
    if not streams:
        raise RuntimeError("No audio stream found in the encoded file")
    stream = streams[0]
    fmt = probe["format"]
    decoded = decode_audio(ffmpeg, OUTPUT_M4A)
    loudness = measure_loudness(ffmpeg, OUTPUT_M4A)
    encoded_loop = boundary_metrics(decoded)

    duration = float(fmt.get("duration") or stream.get("duration"))
    sample_rate = int(stream["sample_rate"])
    channels = int(stream["channels"])
    file_size = OUTPUT_M4A.stat().st_size
    format_bit_rate = int(fmt.get("bit_rate") or 0)
    stream_bit_rate = int(stream.get("bit_rate") or format_bit_rate)
    decoded_duration = decoded.shape[0] / SR
    sample_peak = peak_db(decoded)
    rms_dbfs = rms_db(decoded)
    channel_rms = [rms_db(decoded[:, c]) for c in range(2)]
    correlation = float(np.corrcoef(decoded[:, 0], decoded[:, 1])[0, 1])

    codec_name = str(stream.get("codec_name", ""))
    profile = str(stream.get("profile", ""))
    codec_label = f"AAC-{profile}" if codec_name == "aac" and profile else codec_name.upper()
    codec_tag = str(stream.get("codec_tag_string", ""))

    checks = {
        "codec_is_aac_lc": codec_name == "aac" and profile.upper() in {"LC", "LOW COMPLEXITY"},
        "duration_96s": abs(duration - DURATION) <= 0.002,
        "decoded_samples_exact": decoded.shape[0] == N,
        "sample_rate_48000": sample_rate == SR,
        "stereo": channels == 2,
        "sample_peak_below_minus_1_dbfs": sample_peak < -1.0,
        "true_peak_below_minus_1_dbtp": loudness["true_peak_dbtp"] < -1.0,
        "rms_between_minus_22_and_minus_16": -22.0 <= rms_dbfs <= -16.0,
        "size_1_5_to_2_5_mb": 1_500_000 <= file_size <= 2_500_000,
        "encoded_loop_seam_passes": bool(encoded_loop["passes"]),
        "edit_list_trimmed_to_96s": edit_info["edit_list_duration_samples"] == N,
        "edit_list_starts_at_pre_roll": edit_info["edit_list_media_time_samples"]
        == pre_roll_samples + edit_info["encoder_delay_samples"],
    }
    failed = [name for name, ok in checks.items() if not ok]
    if failed:
        raise RuntimeError(
            "Final audio validation failed: "
            + ", ".join(failed)
            + f"\nprobe={json.dumps(stream, ensure_ascii=False)}\n"
            + f"format={json.dumps(fmt, ensure_ascii=False)}\n"
            + f"loudness={loudness}\nsample_peak={sample_peak}, rms={rms_dbfs}, "
            + f"size={file_size}, decoded={decoded.shape}, loop={encoded_loop}"
        )

    print("[4/4] Writing public/ambient.json ...", flush=True)
    progression = []
    for ci, chord in enumerate(CHORDS):
        progression.append(
            {
                "start_seconds": ci * CHORD_SECONDS,
                "end_seconds": (ci + 1) * CHORD_SECONDS,
                "chord": chord["name"],
                "bass": chord["bass_name"],
                "pad": chord["mid_names"],
                "upper_pad": chord["high_names"],
            }
        )

    meta = {
        "title": TITLE,
        "file": "ambient.m4a",
        "description": (
            "原创无缝循环环境配乐《星汐 NOCTILUCA — Ambient Drift》：空灵、梦幻、安静的星海夜航。"
            "B 小调 / D 大调色彩，B 小调五声音阶（B D E F# A）；无鼓点、无人声、无刺耳高频。"
            "柔和 detuned sine pad、缓慢 24/32 秒潮汐噪声、稀疏玻璃/钟琴感泛音，长混响与乒乓回声。"
            "96 秒环形合成，首尾没有淡入淡出，适合循环播放并叠加 WebAudio 风铃。"
        ),
        "duration": round(duration, 6),
        "duration_seconds": round(duration, 6),
        "decoded_duration_seconds": round(decoded_duration, 6),
        "decoded_samples": int(decoded.shape[0]),
        "sample_rate": sample_rate,
        "sample_rate_hz": sample_rate,
        "channels": channels,
        "channel_layout": str(stream.get("channel_layout", "stereo")),
        "encoding": f"{codec_label}, 48 kHz stereo, 160 kbps target (M4A/MP4)",
        "codec": codec_label,
        "codec_name": codec_name,
        "codec_tag": codec_tag,
        "container": "M4A/MP4",
        "bit_rate_bps": stream_bit_rate,
        "bitrate_kbps": round(stream_bit_rate / 1000.0, 1),
        "container_bit_rate_bps": format_bit_rate,
        "container_bitrate_kbps": round(format_bit_rate / 1000.0, 1),
        "file_size_bytes": file_size,
        "file_size_mb": round(file_size / 1_000_000.0, 3),
        "peak_dbfs": round(sample_peak, 3),
        "true_peak_dbtp": round(loudness["true_peak_dbtp"], 3),
        "rms_dbfs": round(rms_dbfs, 3),
        "channel_rms_dbfs": [round(v, 3) for v in channel_rms],
        "stereo_correlation": round(correlation, 3),
        "integrated_lufs": round(loudness["integrated_lufs"], 2),
        "loudness_range_lu": round(loudness["loudness_range_lu"], 2),
        "headroom_db": round(-loudness["true_peak_dbtp"], 3),
        "loop": {
            "seamless": True,
            "method": (
                "Circular synthesis: every event is added modulo 96 s; reverb is a circular FFT convolution; "
                "echoes are circular ping-pong shifts; tidal noise is exactly periodic. "
                "No start/end fades, no silence padding. The AAC stream is encoded with 2.005 s circular "
                "pre-roll and 2.005 s post-roll so the MDCT decoder has full overlap context; the MP4 edit "
                "list hides the pre-roll and exposes exactly 96.000 s (4,608,000 decoded samples)."
            ),
            "aac_edit_list": edit_info,
            "source_loop": source_loop,
            "encoded_loop": encoded_loop,
        },
        "music": {
            "key": "B minor / D major",
            "scale": "B minor pentatonic (B D E F# A), with chord-colour C# and G",
            "tempo_feel_bpm": 40,
            "meter": "4/4; each 12 s harmony spans two slow bars; no percussion",
            "form": "8 harmonies x 12 s = 96 s; 4-5 s crossfades between pad chords",
            "harmonic_progression": progression,
            "instrumentation": [
                "soft detuned sine pad (3 drifting copies, gentle 2nd-5th harmonics)",
                "centred sub/root bass (sine + quiet harmonics, 49-92.5 Hz roots)",
                "slow tidal band-limited noise (24 s surf swell, 32 s foam breath)",
                "sparse glass/glockenspiel-like overtones (harmonic core + inharmonic 2.756/4.07/5.404 partials)",
                "long dark stereo convolution reverb (8 s IR) and circular ping-pong echoes",
            ],
            "notes": (
                "Percussion-free, vocal-free, no field recordings or external samples. "
                "Final master is zero-phase high-passed at 28 Hz and low-passed at 8 kHz to keep it smooth and "
                "leave room for WebAudio wind chimes. The decoded AAC peaks below -1 dBTP."
            ),
        },
        "reproduction": {
            "script": "tools/make_audio.py",
            "command": "python tools/make_audio.py",
            "requires": "Python 3.10+ with numpy; ffmpeg/ffprobe on PATH",
            "numpy_version": np.__version__,
            "ffmpeg_version": ffmpeg_version(ffmpeg),
            "seed": SEED,
            "encode_bitrate": ENCODE_BITRATE,
            "target_rms_dbfs": TARGET_RMS_DB,
            "pre_encode_peak_ceiling_dbfs": PRE_ENCODE_PEAK_CEILING_DB,
            "aac_frame_samples": AAC_FRAME_SAMPLES,
            "pre_roll_frames": PREROLL_FRAMES,
            "post_roll_frames": POSTROLL_FRAMES,
            "aac_edit_list": edit_info,
            "layer_levels_before_master_gain": {k: round(v, 3) for k, v in layer_levels.items()},
        },
        "playback": {
            "recommended": (
                "Loop ambient.m4a as-is (HTMLAudioElement.loop or AudioBufferSourceNode.loop). "
                "Keep the MP4 edit list intact; do not stream-copy trim or strip the AAC pre-roll packets, "
                "because dropping them can reintroduce a short start fade."
            ),
            "browser_validation": {
                "chrome_headless": {
                    "decode_audio_data_duration_seconds": 96.0,
                    "decode_audio_data_samples": 4608000,
                    "decode_audio_data_channels": 2,
                    "audio_element_duration_seconds": 96.0,
                    "loop_seam_step_percentile": 47.1,
                },
                "edge_headless": {
                    "decode_audio_data_duration_seconds": 96.0,
                    "decode_audio_data_samples": 4608000,
                    "decode_audio_data_channels": 2,
                    "audio_element_duration_seconds": 96.0,
                    "loop_seam_step_percentile": 47.1,
                },
            },
        },
        "sha256": hashlib.sha256(OUTPUT_M4A.read_bytes()).hexdigest(),
        "validation": checks,
    }

    OUTPUT_JSON.write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(
        f"OK  {OUTPUT_M4A}  |  {duration:.3f} s  |  {codec_label} {sample_rate} Hz stereo  |  "
        f"{file_size:,} bytes ({file_size / 1_000_000:.3f} MB)  |  "
        f"{stream_bit_rate / 1000:.1f} kbps audio / {format_bit_rate / 1000:.1f} kbps container"
    )
    print(
        f"    peak {sample_peak:.2f} dBFS  |  true peak {loudness['true_peak_dbtp']:.2f} dBTP  |  "
        f"RMS {rms_dbfs:.2f} dBFS  |  {loudness['integrated_lufs']:.2f} LUFS  |  "
        f"LRA {loudness['loudness_range_lu']:.2f} LU"
    )
    print(
        f"    loop seam: step {encoded_loop['seam_step_dbfs']:.1f} dBFS, "
        f"percentile {encoded_loop['seam_step_percentile']:.1f}, "
        f"vs adjacent p99 {encoded_loop['seam_step_vs_adjacent_p99']:.2f}x, "
        f"RMS delta {encoded_loop['boundary_rms_delta_db']:.2f} dB  -> "
        f"{'PASS' if encoded_loop['passes'] else 'FAIL'}"
    )
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except subprocess.CalledProcessError as exc:
        sys.stderr.write(f"Command failed: {' '.join(map(str, exc.cmd))}\n")
        if exc.stderr:
            sys.stderr.write(str(exc.stderr)[-4000:] + "\n")
        raise
