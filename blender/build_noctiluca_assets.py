"""Build the NOCTILUCA v2 Blender assets and export GLB.

Run with:
    C:\\工具\\Blender-5.2.3\\blender.exe --background --python blender/build_noctiluca_assets.py

The script is deliberately self-contained.  Geometry is authored in game
coordinates (x = east, y = up, z = south) and converted to Blender's Z-up
space at the last moment.  glTF export converts it back to Y-up, so the GLB
can be dropped into the existing Three.js world without a rotation fix.
"""

from __future__ import annotations

import math
import random
import struct
import zlib
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Vector


ROOT = Path(__file__).resolve().parent
ASSETS = ROOT / "assets"
TEXTURES = ROOT / "textures"
ASSETS.mkdir(parents=True, exist_ok=True)
TEXTURES.mkdir(parents=True, exist_ok=True)

PLATFORMS = [
    (0.0, 14.4, 3.55, 2.10),
    (0.0, -13.0, 3.35, 1.25),
    (-27.5, -24.2, 3.80, 4.50),
    (27.8, -14.2, 3.65, 2.80),
    (0.0, -52.0, 6.20, 3.80),
    (37.0, -50.0, 4.80, 3.20),
]

ISLANDS = [
    ("awaken", 0.0, 15.0, 11.6, 2.10, 1.3),
    ("heart", 0.0, -13.0, 6.4, 1.25, 2.7),
    ("tree", -27.5, -24.2, 13.8, 4.50, 4.2),
    ("chime", 27.8, -14.2, 11.8, 2.80, 5.4),
    ("observatory", 0.0, -52.0, 15.8, 3.80, 6.8),
    ("garden", 37.0, -50.0, 10.4, 3.20, 8.1),
    ("shoal-w", -14.0, 1.0, 3.8, 1.00, 9.1),
    ("shoal-e", 13.5, -3.5, 4.1, 1.15, 10.3),
    ("shoal-nw", -18.0, -43.0, 5.4, 1.75, 11.7),
    ("shoal-ne", 18.5, -34.0, 4.9, 1.55, 12.9),
    ("shoal-far", -45.0, -8.0, 6.8, 2.10, 14.2),
    ("shoal-far2", 53.0, -29.0, 6.2, 1.90, 15.6),
    ("shoal-s", -31.0, 30.0, 5.8, 1.65, 17.4),
    ("shoal-se", 33.0, 22.0, 6.0, 1.80, 19.2),
]


# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------
def g2b(p):
    """Game (x, up, z) -> Blender (x, -z, up)."""
    return (float(p[0]), -float(p[2]), float(p[1]))


def clamp(v, a, b):
    return min(b, max(a, v))


def lerp(a, b, t):
    return a + (b - a) * t


def smoothstep(a, b, x):
    t = clamp((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def smootherstep(a, b, x):
    t = clamp((x - a) / (b - a), 0.0, 1.0)
    return t * t * t * (t * (t * 6.0 - 15.0) + 10.0)


def set_input(node, name, value):
    socket = node.inputs.get(name)
    if socket is not None:
        socket.default_value = value


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for coll in list(bpy.data.collections):
        bpy.data.collections.remove(coll)


COLLECTIONS = {}


def collection(name):
    if name not in COLLECTIONS:
        c = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(c)
        COLLECTIONS[name] = c
    return COLLECTIONS[name]


def add_empty(name, loc=(0.0, 0.0, 0.0), parent=None, coll="Landmarks"):
    obj = bpy.data.objects.new(name, None)
    obj.empty_display_size = 0.25
    obj.location = loc
    collection(coll).objects.link(obj)
    if parent is not None:
        obj.parent = parent
    return obj


def new_mesh(name, verts, faces, mat, parent=None, loc=(0.0, 0.0, 0.0),
             rot=None, scale=None, uvs=None, smooth=True, coll="Landmarks",
             recalc=False):
    mesh = bpy.data.meshes.new(name + "_mesh")
    mesh.from_pydata([tuple(map(float, v)) for v in verts], [], [tuple(f) for f in faces])
    mesh.update()
    if uvs is not None:
        layer = mesh.uv_layers.new(name="UVMap")
        loop_uvs = []
        for poly in mesh.polygons:
            for vi in poly.vertices:
                loop_uvs.extend(uvs[vi])
        layer.data.foreach_set("uv", np.asarray(loop_uvs, dtype=np.float32))
    if recalc:
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        bm.to_mesh(mesh)
        bm.free()
    if mat is not None:
        mesh.materials.append(mat)
    if smooth:
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    obj = bpy.data.objects.new(name, mesh)
    collection(coll).objects.link(obj)
    if parent is not None:
        obj.parent = parent
    obj.location = loc
    if rot is not None:
        obj.rotation_euler = rot
    if scale is not None:
        obj.scale = scale
    return obj


# ---------------------------------------------------------------------------
# Tiny PNG writer + tileable procedural textures
# ---------------------------------------------------------------------------
def write_png(path, arr):
    arr = np.asarray(arr, dtype=np.uint8)
    h, w, _ = arr.shape
    raw = b"".join(b"\x00" + arr[y].tobytes() for y in range(h))

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(raw, 6))
    png += chunk(b"IEND", b"")
    path.write_bytes(png)


def tile_noise(size, freq, seed):
    rng = np.random.default_rng(seed)
    grid = rng.random((freq, freq), dtype=np.float32)
    x = np.arange(size, dtype=np.float32) * (freq / size)
    ix = np.floor(x).astype(np.int32)
    fx = x - ix
    u = fx * fx * (3.0 - 2.0 * fx)
    x0 = ix % freq
    x1 = (ix + 1) % freq
    y0 = x0[:, None]
    y1 = x1[:, None]
    ux = u[None, :]
    uy = u[:, None]
    a = grid[y0, x0[None, :]]
    b = grid[y0, x1[None, :]]
    c = grid[y1, x0[None, :]]
    d = grid[y1, x1[None, :]]
    return (a * (1.0 - ux) + b * ux) * (1.0 - uy) + (c * (1.0 - ux) + d * ux) * uy


def fbm_tex(size, base_freq, octaves, seed, persistence=0.5):
    out = np.zeros((size, size), dtype=np.float32)
    amp = 1.0
    total = 0.0
    freq = base_freq
    for i in range(octaves):
        out += amp * tile_noise(size, freq, seed + i * 17)
        total += amp
        amp *= persistence
        freq *= 2
    return out / total


def normal_from_height(h, strength):
    dx = (np.roll(h, -1, axis=1) - np.roll(h, 1, axis=1)) * strength
    dy = (np.roll(h, -1, axis=0) - np.roll(h, 1, axis=0)) * strength
    n = np.dstack([-dx, -dy, np.ones_like(h)])
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    return np.clip((n * 0.5 + 0.5) * 255.0, 0, 255).astype(np.uint8)


def make_textures():
    size = 512
    # Bark: dark indigo, a few cyan sap veins.
    h = fbm_tex(size, 6, 5, 101, 0.55)
    n2 = fbm_tex(size, 14, 4, 202, 0.5)
    t = np.clip((h - 0.30) / 0.42, 0.0, 1.0)
    t = t * t * (3.0 - 2.0 * t)
    dark = np.array([0.018, 0.026, 0.070], dtype=np.float32)
    light = np.array([0.095, 0.145, 0.360], dtype=np.float32)
    col = dark[None, None, :] * (1.0 - t[..., None]) + light[None, None, :] * t[..., None]
    vein = np.clip((n2 - 0.70) / 0.08, 0.0, 1.0)[..., None]
    col += vein * np.array([0.035, 0.24, 0.42], dtype=np.float32)[None, None, :]
    col = np.clip(col, 0.0, 1.0)
    write_png(TEXTURES / "bark_color.png", (col * 255.0).astype(np.uint8))
    write_png(TEXTURES / "bark_normal.png", normal_from_height(h, 7.5))

    # Rock / island terrain: slate blue with violet and teal moss patches.
    h = fbm_tex(size, 5, 6, 303, 0.58)
    moss = fbm_tex(size, 9, 4, 404, 0.55)
    t = np.clip((h - 0.28) / 0.46, 0.0, 1.0)
    t = t * t * (3.0 - 2.0 * t)
    dark = np.array([0.070, 0.085, 0.175], dtype=np.float32)
    light = np.array([0.325, 0.305, 0.520], dtype=np.float32)
    col = dark[None, None, :] * (1.0 - t[..., None]) + light[None, None, :] * t[..., None]
    teal = np.clip((moss - 0.52) / 0.20, 0.0, 1.0)[..., None]
    col = col * (1.0 - teal * 0.42) + np.array([0.08, 0.30, 0.40], dtype=np.float32)[None, None, :] * teal * 0.42
    violet = np.clip((0.42 - moss) / 0.16, 0.0, 1.0)[..., None]
    col = col * (1.0 - violet * 0.22) + np.array([0.34, 0.20, 0.48], dtype=np.float32)[None, None, :] * violet * 0.22
    col = np.clip(col, 0.0, 1.0)
    write_png(TEXTURES / "rock_color.png", (col * 255.0).astype(np.uint8))
    write_png(TEXTURES / "rock_normal.png", normal_from_height(h, 9.0))


def image_texture_node(nodes, path, colorspace="sRGB"):
    img = bpy.data.images.load(str(path), check_existing=True)
    img.colorspace_settings.name = colorspace
    node = nodes.new("ShaderNodeTexImage")
    node.image = img
    node.interpolation = "Linear"
    return node


def make_material(name, base=(0.1, 0.1, 0.2), metallic=0.0, roughness=0.5,
                  emission=None, emission_strength=0.0, coat=0.0,
                  transmission=0.0, ior=1.45, color_tex=None, normal_tex=None,
                  double_sided=False):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    set_input(bsdf, "Base Color", (*base[:3], 1.0))
    set_input(bsdf, "Metallic", float(metallic))
    set_input(bsdf, "Roughness", float(roughness))
    set_input(bsdf, "IOR", float(ior))
    set_input(bsdf, "Coat Weight", float(coat))
    set_input(bsdf, "Transmission Weight", float(transmission))
    if emission is not None:
        set_input(bsdf, "Emission Color", (*emission[:3], 1.0))
        set_input(bsdf, "Emission Strength", float(emission_strength))
    if color_tex is not None:
        tex = image_texture_node(nt.nodes, color_tex, "sRGB")
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    if normal_tex is not None:
        tex = image_texture_node(nt.nodes, normal_tex, "Non-Color")
        nm = nt.nodes.new("ShaderNodeNormalMap")
        nm.inputs["Strength"].default_value = 1.0
        nt.links.new(tex.outputs["Color"], nm.inputs["Color"])
        nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
    mat.use_backface_culling = not double_sided
    return mat


def make_materials():
    mats = {}
    mats["Bark"] = make_material(
        "Bark_Indigo", base=(0.06, 0.09, 0.22), metallic=0.12, roughness=0.72,
        emission=(0.02, 0.12, 0.26), emission_strength=0.12,
        color_tex=TEXTURES / "bark_color.png", normal_tex=TEXTURES / "bark_normal.png",
    )
    mats["Rock"] = make_material(
        "Rock_Terrain", base=(0.20, 0.20, 0.34), metallic=0.05, roughness=0.82,
        emission=(0.015, 0.035, 0.085), emission_strength=0.18,
        color_tex=TEXTURES / "rock_color.png", normal_tex=TEXTURES / "rock_normal.png",
    )
    mats["Stone"] = make_material(
        "Stone_Violet", base=(0.105, 0.125, 0.31), metallic=0.38, roughness=0.40,
        emission=(0.035, 0.055, 0.20), emission_strength=0.16,
    )
    mats["Metal"] = make_material(
        "Metal_Indigo", base=(0.12, 0.15, 0.40), metallic=0.66, roughness=0.34,
        emission=(0.03, 0.06, 0.22), emission_strength=0.14,
    )
    mats["MetalDim"] = make_material(
        "Metal_Dim", base=(0.16, 0.20, 0.42), metallic=0.45, roughness=0.48,
    )
    mats["EmitGold"] = make_material(
        "Emit_Gold", base=(0.75, 0.50, 0.22), metallic=0.15, roughness=0.28,
        emission=(1.0, 0.68, 0.30), emission_strength=1.35,
    )
    mats["EmitCyan"] = make_material(
        "Emit_Cyan", base=(0.20, 0.70, 0.85), metallic=0.15, roughness=0.25,
        emission=(0.35, 0.90, 1.0), emission_strength=1.35,
    )
    mats["EmitPink"] = make_material(
        "Emit_Pink", base=(0.80, 0.35, 0.65), metallic=0.15, roughness=0.26,
        emission=(1.0, 0.42, 0.78), emission_strength=1.35,
    )
    mats["EmitStar"] = make_material(
        "Emit_Star", base=(0.80, 0.90, 1.0), metallic=0.0, roughness=0.2,
        emission=(0.72, 0.90, 1.0), emission_strength=1.8,
    )
    mats["CrystalGold"] = make_material(
        "Crystal_Gold", base=(1.0, 0.82, 0.50), metallic=0.25, roughness=0.075,
        emission=(1.0, 0.72, 0.34), emission_strength=0.85, coat=0.35, transmission=0.16,
    )
    mats["CrystalCyan"] = make_material(
        "Crystal_Cyan", base=(0.46, 0.84, 1.0), metallic=0.25, roughness=0.075,
        emission=(0.35, 0.80, 1.0), emission_strength=0.85, coat=0.35, transmission=0.16,
    )
    mats["CrystalPink"] = make_material(
        "Crystal_Pink", base=(1.0, 0.56, 0.82), metallic=0.25, roughness=0.075,
        emission=(1.0, 0.42, 0.78), emission_strength=0.85, coat=0.35, transmission=0.16,
    )
    mats["CrystalViolet"] = make_material(
        "Crystal_Violet", base=(0.66, 0.50, 1.0), metallic=0.25, roughness=0.075,
        emission=(0.56, 0.40, 1.0), emission_strength=0.85, coat=0.35, transmission=0.16,
    )
    mats["Crescent"] = make_material(
        "Crystal_Crescent", base=(0.90, 0.72, 0.40), metallic=0.20, roughness=0.12,
        emission=(0.90, 0.62, 0.28), emission_strength=0.42, coat=0.40, transmission=0.22,
    )
    mats["Leaf"] = make_material(
        "Leaf_Blue", base=(0.12, 0.32, 0.55), metallic=0.05, roughness=0.5,
        emission=(0.18, 0.55, 0.72), emission_strength=0.45, double_sided=True,
    )
    pairs = [
        ((0.47, 0.28, 1.0), (1.0, 0.77, 0.94)),
        ((0.57, 0.36, 1.0), (1.0, 0.89, 1.0)),
        ((0.31, 0.53, 1.0), (0.62, 0.94, 1.0)),
        ((0.55, 0.36, 1.0), (1.0, 0.68, 0.88)),
        ((1.0, 0.51, 0.73), (1.0, 0.94, 0.82)),
        ((0.35, 0.49, 1.0), (0.63, 0.91, 1.0)),
    ]
    for i, (a, b) in enumerate(pairs):
        mats[f"Petal{i}"] = make_material(
            f"Petal_{i}", base=a, metallic=0.0, roughness=0.34,
            emission=b, emission_strength=0.65, double_sided=True,
        )
    return mats


# ---------------------------------------------------------------------------
# Geometry helpers
# ---------------------------------------------------------------------------
def catmull_rom(points, per_seg=12, closed=False):
    p = np.asarray(points, dtype=np.float64)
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
        for t in np.linspace(0.0, 1.0, per_seg, endpoint=False):
            t2, t3 = t * t, t * t * t
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2
                              + (-p0 + 3 * p1 - 3 * p2 + p3) * t3))
    if not closed:
        out.append(p[-1])
    return np.asarray(out, dtype=np.float64)


def resample_radii(points_ctrl, radii_ctrl, points_resampled, closed=False):
    pc = np.asarray(points_ctrl, dtype=np.float64)
    pr = np.asarray(points_resampled, dtype=np.float64)
    if closed:
        pc = np.vstack([pc, pc[0]])
        radii_ctrl = list(radii_ctrl) + [radii_ctrl[0]]
    s_ctrl = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(pc, axis=0), axis=1))])
    s_res = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(pr, axis=0), axis=1))])
    s_res *= s_ctrl[-1] / max(s_res[-1], 1e-9)
    return np.interp(s_res, s_ctrl, np.asarray(radii_ctrl, dtype=np.float64))


def tube_arrays(points, radii, sides=12, cap=True, noise_amp=0.0, seed=0.0):
    pts = np.asarray(points, dtype=np.float64)
    rr = np.asarray(radii, dtype=np.float64)
    n = len(pts)
    tang = np.gradient(pts, axis=0)
    tang /= (np.linalg.norm(tang, axis=1, keepdims=True) + 1e-9)
    nrm = np.cross(tang[0], np.array([0.0, 0.0, 1.0]))
    if np.linalg.norm(nrm) < 1e-4:
        nrm = np.cross(tang[0], np.array([0.0, 1.0, 0.0]))
    nrm /= np.linalg.norm(nrm)
    verts = []
    uvs = []
    arc = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))])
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
            uvs.append((j / sides, arc[i] / 2.0))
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
        uvs.append((0.5, arc[0] / 2.0))
        c1 = len(verts)
        verts.append(pts[-1])
        uvs.append((0.5, arc[-1] / 2.0))
        for j in range(sides):
            faces.append((c0, (j + 1) % sides, j))
            a = (n - 1) * sides + j
            b = (n - 1) * sides + (j + 1) % sides
            faces.append((c1, a, b))
    return np.asarray(verts, dtype=np.float32), faces, uvs


def add_tube(name, points_game, r0, r1, sides, mat, parent, per_seg=8, noise_amp=0.0,
             seed=0.0, cap=True, coll="Landmarks"):
    ctrl = np.asarray([g2b(p) for p in points_game], dtype=np.float64)
    pts = catmull_rom(ctrl, per_seg=per_seg, closed=False)
    radii = resample_radii(ctrl, np.linspace(r0, r1, len(ctrl)), pts)
    verts, faces, uvs = tube_arrays(pts, radii, sides=sides, cap=cap, noise_amp=noise_amp, seed=seed)
    return new_mesh(name, verts, faces, mat, parent=parent, uvs=uvs, coll=coll, recalc=False)


def add_cylinder(name, r_top, r_bottom, height, segments, mat, parent, loc=(0, 0, 0),
                 rot=None, coll="Landmarks"):
    verts = []
    for z, r in ((height / 2.0, r_top), (-height / 2.0, r_bottom)):
        for j in range(segments):
            a = 2.0 * math.pi * j / segments
            verts.append((math.cos(a) * r, math.sin(a) * r, z))
    faces = []
    for j in range(segments):
        a = j
        b = (j + 1) % segments
        c = segments + (j + 1) % segments
        d = segments + j
        faces.append((a, b, c, d))
    # caps
    top_c = len(verts)
    verts.append((0.0, 0.0, height / 2.0))
    bot_c = len(verts)
    verts.append((0.0, 0.0, -height / 2.0))
    for j in range(segments):
        faces.append((top_c, segments + j, segments + (j + 1) % segments))
        faces.append((bot_c, (j + 1) % segments, j))
    return new_mesh(name, verts, faces, mat, parent=parent, loc=loc, rot=rot, coll=coll, recalc=True)


def add_sphere(name, radius, mat, parent, loc=(0, 0, 0), segments=16, rings=10,
               scale=None, coll="Landmarks"):
    verts = [(0.0, 0.0, radius)]
    for i in range(1, rings):
        phi = math.pi * i / rings
        z = math.cos(phi) * radius
        rr = math.sin(phi) * radius
        for j in range(segments):
            a = 2.0 * math.pi * j / segments
            verts.append((math.cos(a) * rr, math.sin(a) * rr, z))
    verts.append((0.0, 0.0, -radius))
    faces = []
    for j in range(segments):
        faces.append((0, 1 + j, 1 + (j + 1) % segments))
    for i in range(rings - 2):
        for j in range(segments):
            a = 1 + i * segments + j
            b = 1 + i * segments + (j + 1) % segments
            c = 1 + (i + 1) * segments + (j + 1) % segments
            d = 1 + (i + 1) * segments + j
            faces.append((a, b, c, d))
    bottom = len(verts) - 1
    base = 1 + (rings - 2) * segments
    for j in range(segments):
        faces.append((bottom, base + (j + 1) % segments, base + j))
    return new_mesh(name, verts, faces, mat, parent=parent, loc=loc, scale=scale, coll=coll, recalc=True)


def add_octahedron(name, radius, mat, parent, loc=(0, 0, 0), scale=None, coll="Landmarks"):
    r = radius
    verts = [(r, 0, 0), (-r, 0, 0), (0, r, 0), (0, -r, 0), (0, 0, r), (0, 0, -r)]
    faces = [
        (0, 2, 4), (2, 1, 4), (1, 3, 4), (3, 0, 4),
        (2, 0, 5), (1, 2, 5), (3, 1, 5), (0, 3, 5),
    ]
    return new_mesh(name, verts, faces, mat, parent=parent, loc=loc, scale=scale, coll=coll, recalc=True)


def add_icosahedron(name, radius, mat, parent, loc=(0, 0, 0), subdivisions=2, coll="Landmarks"):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdivisions, radius=radius)
    verts = [tuple(v.co) for v in bm.verts]
    faces = [tuple(v.index for v in f.verts) for f in bm.faces]
    bm.free()
    return new_mesh(name, verts, faces, mat, parent=parent, loc=loc, coll=coll, recalc=True)


def add_torus(name, R, r, mat, parent, loc=(0, 0, 0), major=72, minor=8,
              rot=None, coll="Landmarks"):
    """Torus in glTF's XY plane (Blender XZ), matching THREE.TorusGeometry."""
    verts = []
    for i in range(major):
        th = 2.0 * math.pi * i / major
        radial = np.array([math.cos(th), 0.0, math.sin(th)])
        for j in range(minor):
            ph = 2.0 * math.pi * j / minor
            p = (R + r * math.cos(ph)) * radial + np.array([0.0, r * math.sin(ph), 0.0])
            verts.append(tuple(p))
    faces = []
    for i in range(major):
        for j in range(minor):
            a = i * minor + j
            b = ((i + 1) % major) * minor + j
            c = ((i + 1) % major) * minor + (j + 1) % minor
            d = i * minor + (j + 1) % minor
            faces.append((a, b, c, d))
    return new_mesh(name, verts, faces, mat, parent=parent, loc=loc, rot=rot, coll=coll, recalc=True)


def add_box(name, dims, mat, parent, loc=(0, 0, 0), rot=None, coll="Landmarks"):
    dx, dy, dz = (d / 2.0 for d in dims)
    verts = [(-dx, -dy, -dz), (dx, -dy, -dz), (dx, dy, -dz), (-dx, dy, -dz),
             (-dx, -dy, dz), (dx, -dy, dz), (dx, dy, dz), (-dx, dy, dz)]
    faces = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    return new_mesh(name, verts, faces, mat, parent=parent, loc=loc, rot=rot, coll=coll, recalc=True)


def sample_curve(points_game, t):
    pts = catmull_rom([g2b(p) for p in points_game], per_seg=64, closed=False)
    idx = int(clamp(t, 0.0, 1.0) * (len(pts) - 1))
    p = pts[idx]
    return np.array([p[0], p[2], -p[1]], dtype=np.float64)  # back to game local


def petal_geometry(sections=14, height=0.88):
    verts = []
    for i in range(sections + 1):
        t = i / sections
        w = 0.30 * (math.sin(math.pi * t) ** 0.82)
        z = height * t
        verts.append((-w, 0.0, z))
        verts.append((w, 0.0, z))
    faces = []
    for i in range(sections):
        a = i * 2
        b = a + 1
        c = a + 2
        d = a + 3
        faces.append((a, b, d, c))
    return verts, faces


def crescent_geometry(R=1.55, r=1.31, d=0.68, depth=0.34, seg=64):
    x = (R * R - r * r + d * d) / (2.0 * d)
    y = math.sqrt(max(0.0, R * R - x * x))
    theta = math.atan2(y, x)
    phi = math.acos(clamp((x - d) / r, -1.0, 1.0))
    # The crescent is the ribbon between the outer arc and the inner arc.
    # A naive fan triangulation would fill the concave cut-out, so build
    # explicit outer/inner vertex pairs and connect them with quads.
    outer = []
    inner = []
    for i in range(seg + 1):
        t = i / seg
        a = theta + (2.0 * math.pi - 2.0 * theta) * t
        # Walk the inner arc from the upper intersection (phi) to the lower
        # intersection (2*pi-phi) through pi, matching the outer arc's t.
        b = phi + (2.0 * math.pi - 2.0 * phi) * t
        outer.append((R * math.cos(a), R * math.sin(a)))
        inner.append((d + r * math.cos(b), r * math.sin(b)))
    n = seg + 1
    verts = []
    for yy in (-depth / 2.0, depth / 2.0):
        for (gx, gy) in outer:
            verts.append((gx, yy, gy))
        for (gx, gy) in inner:
            verts.append((gx, yy, gy))
    faces = []
    # front and back ribbons
    for i in range(seg):
        o0, o1 = i, i + 1
        i0, i1 = n + i, n + i + 1
        faces.append((o0, o1, i1, i0))
        faces.append((2 * n + o1, 2 * n + o0, 2 * n + i0, 2 * n + i1))
    # outer and inner side walls
    for i in range(seg):
        o0, o1 = i, i + 1
        i0, i1 = n + i, n + i + 1
        faces.append((o0, 2 * n + o0, 2 * n + o1, o1))
        faces.append((i0, i1, 2 * n + i1, 2 * n + i0))
    # end caps (the two tips)
    faces.append((0, n, 2 * n + n, 2 * n + 0))
    faces.append((seg, 2 * n + seg, 2 * n + n + seg, n + seg))
    return verts, faces


# ---------------------------------------------------------------------------
# Landmark builders
# ---------------------------------------------------------------------------
def build_arch(coll, mats):
    root = add_empty("LM_Arch", g2b((0.0, 2.10 + 0.24, 15.5)), coll=coll)
    left = [[-2.65, 0.0, 0.0], [-2.58, 0.98, 0.04], [-2.28, 2.02, 0.0],
            [-1.65, 2.96, 0.0], [-0.82, 3.68, 0.0], [0.0, 4.06, 0.0]]
    for side, suffix in ((-1, "L"), (1, "R")):
        pts = [(x * side, y, z) for x, y, z in left]
        add_tube(f"Arch_Arc_{suffix}", pts, 0.20, 0.055, 10, mats["Stone"], root, per_seg=12)
        vein = [(x * 0.955 * side, y + 0.04, z + 0.21) for x, y, z in left]
        vein[-1] = (0.0, 3.93, 0.21)
        add_tube(f"Arch_Vein_{suffix}", vein, 0.022, 0.018, 5, mats["EmitCyan"], root, per_seg=12)

    star = add_empty("Arch_Star", g2b((0.0, 4.30, 0.05)), parent=root, coll=coll)
    add_octahedron("Arch_Star_Mesh", 0.28, mats["CrystalGold"], star, scale=(1.0, 1.0, 1.8), coll=coll)

    for side, suffix in ((-1, "L"), (1, "R")):
        x = side * 1.72
        y_top = 2.92
        length = 0.52
        add_cylinder(f"Arch_String_{suffix}", 0.011, 0.011, length, 6, mats["MetalDim"], root,
                     loc=g2b((x, y_top - length / 2.0, 0.08)), coll=coll)
        add_sphere(f"Arch_Lantern_{suffix}", 0.16, mats["EmitGold"], root,
                   loc=g2b((x, y_top - length - 0.08, 0.08)), segments=14, rings=10, coll=coll)
    return root


def build_heart(coll, mats):
    root = add_empty("LM_Heart", g2b((0.0, 1.25 + 0.24, -13.0)), coll=coll)
    add_cylinder("Heart_Pedestal", 1.0, 1.28, 0.48, 40, mats["Stone"], root,
                 loc=g2b((0.0, 0.24, 0.0)), coll=coll)
    add_torus("Heart_Rim", 1.02, 0.045, mats["EmitGold"], root, loc=g2b((0.0, 0.5, 0.0)),
              rot=(math.pi / 2.0, 0.0, 0.0), coll=coll)
    crescent = add_empty("Heart_Crescent", g2b((0.1, 2.72, 0.0)), parent=root, coll=coll)
    verts, faces = crescent_geometry()
    new_mesh("Heart_Crescent_Mesh", verts, faces, mats["Crescent"], parent=crescent,
             scale=(1.26, 1.26, 1.26), coll=coll, recalc=True)
    for name, R, r, mat, z in (
        ("Heart_RingA", 2.58, 0.024, mats["EmitBlue"] if "EmitBlue" in mats else mats["EmitCyan"], -0.58),
        ("Heart_RingB", 2.98, 0.013, mats["EmitGold"], -0.62),
    ):
        ring = add_empty(name, g2b((0.05, 2.95, z)), parent=root, coll=coll)
        add_torus(name + "_Mesh", R, r, mat, ring, major=96, minor=6, coll=coll)
    return root


def build_tree(coll, mats):
    root = add_empty("LM_Tree", g2b((-27.5, 4.50 + 0.24, -24.2)), coll=coll)
    trunk_pts = [[0.0, 0.0, 0.0], [0.38, 1.7, 0.16], [-0.24, 3.3, 0.04],
                 [0.26, 5.0, -0.16], [0.06, 6.5, 0.05], [0.0, 7.4, 0.0]]
    add_tube("Tree_Trunk", trunk_pts, 0.92, 0.36, 12, mats["Bark"], root, per_seg=9)
    rng = random.Random(31415926)
    for i in range(6):
        a = (i / 6.0) * math.pi * 2.0 + 0.35 + rng.random() * 0.25
        ca, sa = math.cos(a), math.sin(a)
        pts = [
            (ca * 0.45, 0.28, sa * 0.45), (ca * 1.15, 0.18, sa * 1.15),
            (ca * 1.8 + math.sin(a * 3.0) * 0.15, 0.08, sa * 1.8 + math.cos(a * 2.0) * 0.15),
            (ca * 2.65, 0.04, sa * 2.65),
        ]
        add_tube(f"Tree_Root_{i}", pts, 0.34, 0.035, 8, mats["Bark"], root, per_seg=7)

    canopy = [
        (4.4, 9.3, 0.8), (-4.0, 9.8, 1.2), (1.2, 10.8, -3.2), (-1.8, 9.7, 3.8),
        (2.9, 8.8, 3.6), (-3.2, 8.7, -3.4), (0.1, 11.6, 0.2), (5.1, 8.3, -1.8),
        (-5.0, 8.5, -1.5), (3.6, 11.3, -1.5), (-3.1, 11.1, -1.0), (0.2, 10.5, 1.9),
    ]
    for i, (cx, cy, cz) in enumerate(canopy):
        y_start = 4.15 + (i % 4) * 0.68
        sp = sample_curve(trunk_pts, clamp(y_start / 7.4, 0.05, 0.98))
        pts = [
            (sp[0], y_start, sp[2]),
            (cx * 0.40, y_start + 0.55, cz * 0.40),
            (cx * 0.80, cy - 0.78, cz * 0.80),
            (cx, cy - 0.20, cz),
        ]
        add_tube(f"Tree_Branch_{i}", pts, 0.30, 0.04, 8, mats["Bark"], root, per_seg=9)
        sub = [
            (cx * 0.72, cy - 0.8, cz * 0.72),
            (cx * 1.02 + 0.3, cy - 0.4, cz * 0.85 - 0.25),
            (cx * 1.15, cy - 0.1, cz * 0.9 + 0.3),
        ]
        add_tube(f"Tree_Sub_{i}", sub, 0.12, 0.025, 6, mats["Bark"], root, per_seg=6)

    for vi, phase in enumerate((0.0, math.pi)):
        pts = []
        for k in range(31):
            t = 0.06 + (k / 30.0) * 0.80
            P = sample_curve(trunk_pts, t)
            rad = lerp(0.92, 0.36, t) + 0.045
            ang = t * math.pi * 7.0 + phase
            pts.append((P[0] + math.cos(ang) * rad, P[1], P[2] + math.sin(ang) * rad))
        add_tube(f"Tree_Vein_{vi}", pts, 0.028, 0.021, 5, mats["EmitCyan"], root, per_seg=4)
    return root


def build_chimes(coll, mats):
    root = add_empty("LM_Chimes", g2b((27.8, 2.80 + 0.24, -14.2)), coll=coll)
    rng = random.Random(27182818)
    crystal_mats = [mats["CrystalCyan"], mats["CrystalViolet"], mats["CrystalPink"], mats["CrystalGold"]]
    pole_count, pole_r = 7, 2.82
    for i in range(pole_count):
        a = (i / pole_count) * math.pi * 2.0 + 0.28
        ca, sa = math.cos(a), math.sin(a)
        bx, bz = ca * pole_r, sa * pole_r
        pts = [
            (bx, 0.0, bz), (bx * 1.035, 1.5, bz * 1.035), (bx * 1.035, 2.9, bz * 1.035),
            (bx * 0.93, 3.76, bz * 0.93), (bx * 0.75, 4.15, bz * 0.75), (bx * 0.54, 4.26, bz * 0.54),
        ]
        add_tube(f"Chime_Pole_{i}", pts, 0.13, 0.032, 9, mats["Metal"], root, per_seg=9)
        T = (bx * 0.54, 4.24, bz * 0.54)
        tangent_x, tangent_z = -sa, ca
        offsets = [(0.0, -0.04, 0.0), (tangent_x * 0.28, -0.10, tangent_z * 0.28),
                   (-tangent_x * 0.22, -0.11, -tangent_z * 0.22)]
        for k in range(3):
            length = (1.5 if k == 0 else 0.95 if k == 1 else 1.95) + rng.random() * 0.42
            px, py, pz = T[0] + offsets[k][0], T[1] + offsets[k][1], T[2] + offsets[k][2]
            pivot = add_empty(f"Chime_Pivot_{i}_{k}", g2b((px, py, pz)), parent=root, coll=coll)
            add_cylinder(f"Chime_String_{i}_{k}", 0.011, 0.011, length, 5, mats["MetalDim"], pivot,
                         loc=g2b((0.0, -length / 2.0, 0.0)), coll=coll)
            add_octahedron(f"Chime_Crystal_{i}_{k}", 0.15, crystal_mats[(i + k + (i % 2)) % 4], pivot,
                           loc=g2b((0.0, -length - 0.08, 0.0)), scale=(1.0, 1.0, 2.8), coll=coll)

    add_cylinder("Chime_Pedestal", 0.72, 1.0, 0.36, 36, mats["Stone"], root,
                 loc=g2b((0.0, 0.18, 0.0)), coll=coll)
    add_torus("Chime_PedestalRim", 0.74, 0.035, mats["EmitGold"], root, loc=g2b((0.0, 0.38, 0.0)),
              rot=(math.pi / 2.0, 0.0, 0.0), coll=coll)
    orb = add_empty("Chime_Orb", g2b((0.0, 1.55, 0.0)), parent=root, coll=coll)
    add_octahedron("Chime_Orb_Mesh", 0.25, mats["CrystalGold"], orb, scale=(1.0, 1.0, 1.65), coll=coll)
    for i in range(2):
        ring = add_empty(f"Chime_OrbRing_{i}", g2b((0.0, 1.55, 0.0)), parent=root, coll=coll)
        add_torus(f"Chime_OrbRing_{i}_Mesh", 0.95 + i * 0.28, 0.022,
                  mats["EmitCyan"] if i == 0 else mats["EmitGold"], ring, major=64, minor=6, coll=coll)
    return root


def build_orrery(coll, mats):
    root = add_empty("LM_Orrery", g2b((0.0, 3.80 + 0.24, -52.0)), coll=coll)
    add_cylinder("Orrery_Pedestal", 1.0, 1.52, 1.08, 8, mats["Stone"], root,
                 loc=g2b((0.0, 0.54, 0.0)), coll=coll)
    add_torus("Orrery_BaseRing_A", 1.05, 0.05, mats["EmitGold"], root, loc=g2b((0.0, 1.1, 0.0)),
              rot=(math.pi / 2.0, 0.0, 0.0), coll=coll)
    add_torus("Orrery_BaseRing_B", 1.42, 0.03, mats["EmitCyan"], root, loc=g2b((0.0, 0.12, 0.0)),
              rot=(math.pi / 2.0, 0.0, 0.0), coll=coll)
    C = (0.0, 5.35, 0.0)
    ring_defs = [
        (3.32, 0.075, mats["EmitGold"], 0.35, 0.18, 0.12, 2, 0.3, True),
        (2.78, 0.060, mats["EmitCyan"], 1.10, -0.32, -0.17, 3, 1.4, False),
        (2.22, 0.055, mats["EmitPink"], -0.72, 0.82, 0.24, 2, 2.6, False),
        (1.65, 0.045, mats["EmitGold"], 0.12, -1.05, -0.31, 1, 3.3, False),
    ]
    for i, (R, tube, mat, tilt_x, tilt_z, speed, beads, phase, ticks) in enumerate(ring_defs):
        tilt = add_empty(f"Orrery_Tilt_{i}", g2b(C), parent=root, coll=coll)
        spin = add_empty(f"Orrery_Spin_{i}", (0.0, 0.0, 0.0), parent=tilt, coll=coll)
        add_torus(f"Orrery_Ring_{i}", R, tube, mat, spin, major=96, minor=8, coll=coll)
        for b in range(beads):
            a = (b / beads) * math.pi * 2.0 + phase
            add_sphere(f"Orrery_Bead_{i}_{b}", 0.15 + (0.05 if b == 0 else 0.0), mat, spin,
                       loc=g2b((math.cos(a) * R, math.sin(a) * R, 0.0)), segments=12, rings=8, coll=coll)
        if ticks:
            for k in range(24):
                a = (k / 24.0) * math.pi * 2.0
                add_box(f"Orrery_Tick_{k}", (0.035, 0.035, 0.27), mat, spin,
                        loc=g2b((math.cos(a) * R, math.sin(a) * R, 0.0)),
                        rot=(0.0, math.pi / 2.0 - a, 0.0), coll=coll)
    add_cylinder("Orrery_Axis", 0.032, 0.032, 8.5, 8, mats["EmitGold"], root,
                 loc=g2b(C), rot=(0.12, 0.0, 0.34), coll=coll)
    for s, suffix in ((-1, "A"), (1, "B")):
        add_sphere(f"Orrery_Cap_{suffix}", 0.16, mats["EmitGold"], root,
                   loc=g2b((math.cos(0.34) * s * 4.1, 5.35 + s * 0.75, s * 0.25)), segments=12, rings=8, coll=coll)
    star = add_empty("Orrery_Star", g2b(C), parent=root, coll=coll)
    add_icosahedron("Orrery_Star_Mesh", 0.55, mats["EmitStar"], star, subdivisions=2, coll=coll)

    planet_defs = [
        (4.35, 0.22, mats["EmitPink"], 0.075, 1.0, 0.55),
        (5.15, 0.17, mats["EmitCyan"], -0.052, 3.2, 0.34),
        (3.95, 0.135, mats["EmitGold"], 0.11, 5.1, 0.72),
    ]
    for i, (R, size, mat, speed, phase, incl) in enumerate(planet_defs):
        a = phase
        add_sphere(f"Orrery_Planet_{i}", size, mat, root,
                   loc=g2b((math.cos(a) * R, C[1] + math.sin(a + phase) * R * 0.18 * incl, math.sin(a) * R * 0.74)),
                   segments=18, rings=12, coll=coll)
    for i in range(4):
        a = math.pi / 4.0 + i * math.pi / 2.0
        x, z = math.cos(a) * 5.3, math.sin(a) * 5.3
        add_cylinder(f"Orrery_Monolith_{i}", 0.16, 0.34, 2.6, 4, mats["Stone"], root,
                     loc=g2b((x, 1.3, z)), rot=(0.0, 0.0, -a + math.pi / 4.0), coll=coll)
        strip_mat = mats["EmitGold"] if i % 2 else mats["EmitCyan"]
        add_box(f"Orrery_Strip_{i}", (0.045, 0.045, 1.7), strip_mat, root,
                loc=g2b((x * 0.96, 1.45, z * 0.96)), coll=coll)
        orb = add_empty(f"Orrery_MonolithOrb_{i}", g2b((x, 2.95, z)), parent=root, coll=coll)
        add_octahedron(f"Orrery_MonolithOrb_{i}_Mesh", 0.16, strip_mat, orb, scale=(1.0, 1.0, 1.55), coll=coll)
    return root


def build_garden(coll, mats):
    root = add_empty("LM_Garden", g2b((37.0, 3.20 + 0.24, -50.0)), coll=coll)
    add_cylinder("Garden_Pedestal", 0.62, 0.86, 0.34, 32, mats["Stone"], root,
                 loc=g2b((0.0, 0.17, 0.0)), coll=coll)
    add_torus("Garden_PedestalRim", 0.64, 0.032, mats["EmitGold"], root, loc=g2b((0.0, 0.35, 0.0)),
              rot=(math.pi / 2.0, 0.0, 0.0), coll=coll)
    echo = add_empty("Garden_Echo", g2b((0.0, 1.55, 0.0)), parent=root, coll=coll)
    add_octahedron("Garden_Echo_Mesh", 0.25, mats["CrystalGold"], echo, scale=(1.0, 1.0, 1.6), coll=coll)
    for i in range(3):
        ring = add_empty(f"Garden_EchoRing_{i}", g2b((0.0, 1.55, 0.0)), parent=root, coll=coll)
        add_torus(f"Garden_EchoRing_{i}_Mesh", 0.78 + i * 0.28, 0.018,
                  mats["EmitPink"] if i % 2 else mats["EmitGold"], ring, major=64, minor=6, coll=coll)

    rng = random.Random(16180339)
    petal_verts, petal_faces = petal_geometry()
    for i in range(12):
        if i < 6:
            angle = 0.22 + (i / 6.0) * math.pi * 2.0
            radius = 1.9 + (rng.random() - 0.5) * 0.25
            height = 0.95 + rng.random() * 0.35
            size = 0.92 + rng.random() * 0.16
            pair_index = i % 3
        else:
            j = i - 6
            angle = 0.55 + (j / 6.0) * math.pi * 2.0
            radius = 3.45 + (rng.random() - 0.5) * 0.25
            height = 1.25 + rng.random() * 0.45
            size = 1.0 + rng.random() * 0.22
            pair_index = 3 + (j % 3)
        bx, bz = math.cos(angle) * radius, math.sin(angle) * radius
        bend_x = math.cos(angle) * 0.22 + (rng.random() - 0.5) * 0.22
        bend_z = math.sin(angle) * 0.22 + (rng.random() - 0.5) * 0.22
        flower = add_empty(f"Garden_Flower_{i}", g2b((bx, 0.0, bz)), parent=root, coll=coll)
        stem_pts = [(0.0, 0.0, 0.0), (bend_x * 0.28, height * 0.48, bend_z * 0.28), (bend_x, height, bend_z)]
        add_tube(f"Garden_Stem_{i}", stem_pts, 0.055, 0.022, 7, mats["Leaf"], flower, per_seg=7)
        leaf = new_mesh(f"Garden_Leaf_{i}", petal_verts, petal_faces, mats["Leaf"], parent=flower,
                        loc=g2b((bend_x * 0.25, height * 0.42, bend_z * 0.25)),
                        rot=(0.85, 0.3, -angle), scale=(0.42 * size, 0.42 * size, 0.42 * size),
                        coll=coll)
        leaf.data.polygons.foreach_set("use_smooth", [False] * len(leaf.data.polygons))
        head = add_empty(f"Garden_Head_{i}", g2b((bend_x, height, bend_z)), parent=flower, coll=coll)
        pm = mats[f"Petal{pair_index}"]
        for p in range(6):
            pivot = add_empty(f"Garden_PetalPivot_{i}_{p}", (0.0, 0.0, 0.0), parent=head, coll=coll)
            pivot.rotation_euler = (0.0, 0.0, (p / 6.0) * math.pi * 2.0)
            petal = new_mesh(f"Garden_Petal_{i}_{p}", petal_verts, petal_faces, pm, parent=pivot,
                             rot=(0.12, 0.0, 0.0), scale=(size, size, size), coll=coll)
            petal.data.polygons.foreach_set("use_smooth", [False] * len(petal.data.polygons))
        add_sphere(f"Garden_Center_{i}", 0.16, mats["EmitGold"] if pair_index % 2 else mats["EmitPink"],
                   head, loc=g2b((0.0, 0.05, 0.0)), scale=(size * 0.9, size * 0.9, size * 0.9),
                   segments=14, rings=10, coll=coll)
    return root


# ---------------------------------------------------------------------------
# Terrain: faithful port of src/terrain.js heightAt()
# ---------------------------------------------------------------------------
def imul(a, b):
    return ((int(a) & 0xFFFFFFFF) * (int(b) & 0xFFFFFFFF)) & 0xFFFFFFFF


def hash2(ix, iz, seed=0.0):
    h = imul(ix, 374761393) ^ imul(iz, 668265263) ^ imul(int(seed), 1274126177)
    h = imul(h ^ (h >> 13), 1274126177)
    h = imul(h ^ (h >> 16), 2246822519)
    return ((h ^ (h >> 13)) & 0xFFFFFFFF) / 4294967296.0


def value_noise2(x, z, seed=0.0):
    ix, iz = math.floor(x), math.floor(z)
    fx, fz = x - ix, z - iz
    ux = fx * fx * (3.0 - 2.0 * fx)
    uz = fz * fz * (3.0 - 2.0 * fz)
    a = hash2(ix, iz, seed)
    b = hash2(ix + 1, iz, seed)
    c = hash2(ix, iz + 1, seed)
    d = hash2(ix + 1, iz + 1, seed)
    return lerp(lerp(a, b, ux), lerp(c, d, ux), uz)


def fbm2(x, z, octaves=4, seed=0.0):
    total = 0.0
    amp = 0.5
    norm = 0.0
    f = 1.0
    for i in range(octaves):
        total += amp * value_noise2(x * f, z * f, seed + i * 17.3)
        norm += amp
        amp *= 0.5
        f *= 2.03
    return total / norm


def height_at(x, z):
    base_depth = -1.7
    h = base_depth + (fbm2(x * 0.06, z * 0.06, 3, 5) - 0.5) * 0.32
    for (_id, ix, iz, r, ih, seed) in ISLANDS:
        dx, dz = x - ix, z - iz
        limit = r * 1.24
        if dx * dx + dz * dz > limit * limit:
            continue
        ang = math.atan2(dz, dx)
        warp = (1.0 + 0.11 * math.sin(ang * 3.0 + seed * 1.7)
                + 0.065 * math.sin(ang * 5.0 + seed * 2.3)
                + 0.035 * math.sin(ang * 8.0 + seed * 4.1))
        d = math.hypot(dx, dz) / (r * warp)
        if d >= 1.06:
            continue
        plateau = 1.0 - smootherstep(0.43, 1.04, d)
        contribution = (ih - base_depth) * plateau
        slope_mask = smoothstep(0.40, 0.72, d) * (1.0 - smoothstep(0.93, 1.06, d))
        rough = fbm2(x * 0.19 + seed * 4.1, z * 0.19 - seed * 2.7, 4, math.floor(seed * 100)) - 0.5
        contribution += rough * 1.25 * slope_mask
        contribution += (value_noise2(x * 0.75, z * 0.75, seed * 9.0) - 0.5) * 0.16 * slope_mask
        h = max(h, base_depth + contribution)
    return h


def build_terrain(coll, mats):
    size = 190.0
    seg = 192
    n = seg + 1
    verts = []
    uvs = []
    for iz in range(n):
        z = -size / 2.0 + (iz / seg) * size
        for ix in range(n):
            x = -size / 2.0 + (ix / seg) * size
            h = height_at(x, z)
            verts.append(g2b((x, h, z)))
            uvs.append((x / 26.0 + 0.5, z / 26.0 + 0.5))
    faces = []
    for iz in range(seg):
        for ix in range(seg):
            a = iz * n + ix
            b = a + 1
            d = a + n
            e = d + 1
            faces.append((a, d, b))
            faces.append((b, d, e))
    return new_mesh("Terrain_Rock", verts, faces, mats["Rock"], parent=None, uvs=uvs,
                    smooth=True, coll=coll, recalc=False)


# ---------------------------------------------------------------------------
# Export
# ---------------------------------------------------------------------------
def select_only(objs):
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objs:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objs[0] if objs else None


def export_glb(path, objs):
    select_only(objs)
    bpy.ops.export_scene.gltf(
        filepath=str(path),
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_materials="EXPORT",
        export_cameras=False,
        export_lights=False,
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_image_format="AUTO",
    )
    print(f"exported {path} ({path.stat().st_size / 1024 / 1024:.2f} MB)")


def main():
    reset_scene()
    make_textures()
    mats = make_materials()
    # EmitBlue alias used by Heart_RingA.
    mats["EmitBlue"] = mats["EmitCyan"]

    builders = [
        ("LM_Arch", build_arch),
        ("LM_Heart", build_heart),
        ("LM_Tree", build_tree),
        ("LM_Chimes", build_chimes),
        ("LM_Orrery", build_orrery),
        ("LM_Garden", build_garden),
    ]
    for coll_name, fn in builders:
        coll = coll_name
        fn(coll, mats)
    terrain_coll = "Terrain"
    build_terrain(terrain_coll, mats)

    # Save a single source .blend containing every generated asset.
    blend_path = ROOT / "noctiluca_landmarks.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))
    print(f"saved {blend_path}")

    landmark_objs = [o for o in bpy.data.objects if o.name.startswith(("LM_", "Arch_", "Heart_", "Tree_", "Chime_", "Orrery_", "Garden_"))]
    export_glb(ASSETS / "noctiluca_landmarks.glb", landmark_objs)
    terrain_objs = [o for o in bpy.data.objects if o.name == "Terrain_Rock"]
    export_glb(ASSETS / "noctiluca_terrain.glb", terrain_objs)

    # Print a compact inventory for the handoff log.
    for name in ("noctiluca_landmarks.glb", "noctiluca_terrain.glb"):
        p = ASSETS / name
        print(f"{name}: {p.stat().st_size} bytes")
    print(f"objects: {len(bpy.data.objects)}  materials: {len(bpy.data.materials)}")


if __name__ == "__main__":
    main()
