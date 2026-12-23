"""Renders the ScentIQ bottle photography used on the public pages.

Original, unbranded bottles modelled in code and ray traced with Cycles.
Needs Blender's Python module, which is not a project dependency:

    uv venv -p 3.13 .venv-renders && uv pip install -p .venv-renders bpy==5.1.2
    .venv-renders/bin/python scripts/renders/bottles.py OUT_DIR set:tobacco-vanille

Targets: hero:<light 0-5>, hero-phone:<light 0-5>, set:<slug>, pack:<slug>,
auth:sign-in, auth:sign-up, scentinel:orb, room:<day or night>-<a or b>. Options: --scale 0.25, --samples 64.
See scripts/renders/README.md for the conversion to WebP.
"""

from __future__ import annotations

import math
import random
import sys
from pathlib import Path

import bpy
from mathutils import Vector

# slug: (shape, colour seen through the liquid, strength, fill, cap, wall colour, gobo)
BOTTLES = {
    "terre-dhermes": ("slab", "#eea62f", 1.0, 0.80, "steel", "#d9a441", "window"),
    "acqua-di-gio-profondo": ("arch", "#3f8fc4", 1.0, 0.84, "steel", "#5f93b8", "blinds"),
    "tobacco-vanille": ("cube", "#b8691a", 1.0, 0.74, "black", "#b9794a", "blinds"),
    "by-the-fireplace": ("round", "#cf8c2f", 1.0, 0.62, "wood", "#a37a55", "window"),
    "baccarat-rouge-540": ("cube", "#e2603c", 0.9, 0.82, "gold", "#b98d62", "leaf"),
    "philosykos": ("round", "#a9c96f", 0.9, 0.86, "black", "#8ba37c", "leaf"),
    "chloe": ("arch", "#f3b7a0", 0.8, 0.78, "gold", "#d99c90", "leaf"),
    "another-13": ("round", "#f3e3bd", 0.8, 0.70, "steel", "#b7aaa3", "window"),
    "grand-soir": ("facet", "#e5a31f", 1.0, 0.80, "gold", "#c08a3a", "blinds"),
    "blanche": ("slab", "#e6f1f0", 0.8, 0.86, "white", "#a9c4c6", "window"),
    "spicebomb": ("facet", "#c4551f", 1.0, 0.66, "black", "#b5633d", "window"),
    "aventus": ("slab", "#f0cf72", 0.9, 0.72, "black", "#c79a78", "leaf"),
}


# ---------------------------------------------------------------- helpers

def srgb(value: str) -> tuple[float, float, float, float]:
    raw = [int(value[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return (*[c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in raw], 1.0)


def reset() -> bpy.types.Scene:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    cycles = scene.cycles
    cycles.device = "CPU"
    cycles.use_adaptive_sampling = True
    cycles.adaptive_threshold = 0.02
    cycles.use_denoising = True
    cycles.denoiser = "OPENIMAGEDENOISE"
    cycles.max_bounces = 18
    cycles.transmission_bounces = 16
    cycles.transparent_max_bounces = 16
    cycles.glossy_bounces = 6
    cycles.diffuse_bounces = 3
    cycles.volume_bounces = 0
    cycles.caustics_reflective = False
    cycles.caustics_refractive = True
    cycles.blur_glossy = 0.6
    cycles.sample_clamp_indirect = 6
    scene.view_settings.view_transform = "AgX"
    scene.render.image_settings.file_format = "PNG"
    world = bpy.data.worlds.new("World")
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0, 0, 0, 1)
    return scene


def material(name: str, **inputs) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = mat.node_tree.nodes["Principled BSDF"]
    for key, value in inputs.items():
        shader.inputs[key.replace("_", " ")].default_value = value
    return mat


def see_through_shadow(mat: bpy.types.Material, tint) -> None:
    """Clear, tinted shadows for glass: quick to converge and close to a soft caustic."""
    tree = mat.node_tree
    shader = tree.nodes["Principled BSDF"]
    out = tree.nodes["Material Output"]
    path = tree.nodes.new("ShaderNodeLightPath")
    clear = tree.nodes.new("ShaderNodeBsdfTransparent")
    clear.inputs[0].default_value = tint
    mix = tree.nodes.new("ShaderNodeMixShader")
    tree.links.new(path.outputs["Is Shadow Ray"], mix.inputs[0])
    tree.links.new(shader.outputs[0], mix.inputs[1])
    tree.links.new(clear.outputs[0], mix.inputs[2])
    tree.links.new(mix.outputs[0], out.inputs["Surface"])


def glass() -> bpy.types.Material:
    mat = material("Glass", Base_Color=(0.985, 0.995, 0.99, 1), Roughness=0.0, IOR=1.5, Transmission_Weight=1.0)
    see_through_shadow(mat, (0.93, 0.95, 0.94, 1))
    return mat


def liquid(colour: str, density: float) -> bpy.types.Material:
    mat = material("Liquid", Base_Color=(1, 1, 1, 1), Roughness=0.0, IOR=1.36, Transmission_Weight=1.0)
    base = srgb(colour)
    see_through_shadow(mat, tuple(0.35 + 0.6 * c for c in base[:3]) + (1,))
    tree = mat.node_tree
    absorb = tree.nodes.new("ShaderNodeVolumeAbsorption")
    # Beer-Lambert: pick the absorption that turns white light into `colour` across half a unit.
    loss = [-math.log(max(c, 0.004)) / 0.5 * density for c in base[:3]]
    absorb.inputs["Density"].default_value = max(loss)
    absorb.inputs["Color"].default_value = (*[1 - c / max(loss) for c in loss], 1)
    tree.links.new(absorb.outputs[0], tree.nodes["Material Output"].inputs["Volume"])
    return mat


def bump(mat, scale: float, strength: float, stretch=(1, 1, 1), detail: float = 6) -> None:
    tree = mat.node_tree
    coords = tree.nodes.new("ShaderNodeTexCoord")
    mapping = tree.nodes.new("ShaderNodeMapping")
    mapping.inputs["Scale"].default_value = stretch
    noise = tree.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = scale
    noise.inputs["Detail"].default_value = detail
    node = tree.nodes.new("ShaderNodeBump")
    node.inputs["Strength"].default_value = strength
    node.inputs["Distance"].default_value = 0.02
    tree.links.new(coords.outputs["Object"], mapping.inputs[0])
    tree.links.new(mapping.outputs[0], noise.inputs["Vector"])
    tree.links.new(noise.outputs[0], node.inputs["Height"])
    tree.links.new(node.outputs[0], tree.nodes["Principled BSDF"].inputs["Normal"])


def mottled(name: str, dark, light, scale: float, roughness: float, strength: float, stretch=(1, 1, 1)):
    """Stone, plaster and wood: two tones mixed by stretched noise."""
    mat = material(name, Roughness=roughness)
    tree = mat.node_tree
    coords = tree.nodes.new("ShaderNodeTexCoord")
    mapping = tree.nodes.new("ShaderNodeMapping")
    mapping.inputs["Scale"].default_value = stretch
    noise = tree.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = scale
    noise.inputs["Detail"].default_value = 10
    noise.inputs["Roughness"].default_value = 0.62
    noise.inputs["Distortion"].default_value = 0.4
    ramp = tree.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.35
    ramp.color_ramp.elements[0].color = dark
    ramp.color_ramp.elements[1].position = 0.68
    ramp.color_ramp.elements[1].color = light
    tree.links.new(coords.outputs["Object"], mapping.inputs[0])
    tree.links.new(mapping.outputs[0], noise.inputs["Vector"])
    tree.links.new(noise.outputs[0], ramp.inputs[0])
    tree.links.new(ramp.outputs[0], tree.nodes["Principled BSDF"].inputs["Base Color"])
    bump(mat, scale * 2.4, strength, stretch)
    return mat


# ---------------------------------------------------------------- geometry

def outline(sides: int, w: float, d: float, radius: float, inset: float, arc: int = 10):
    """A polygon with rounded corners, inset by a distance. Four sides make a rounded rectangle."""
    if sides == 4:
        corners = [(w / 2, d / 2), (-w / 2, d / 2), (-w / 2, -d / 2), (w / 2, -d / 2)]
    else:
        ring = [math.pi / sides + 2 * math.pi * i / sides for i in range(sides)]
        reach = 1 / math.cos(math.pi / sides)
        corners = [(w / 2 * reach * math.cos(a), d / 2 * reach * math.sin(a)) for a in ring]
    points = []
    count = len(corners)
    rounding = max(radius - inset, 0.004)
    for i in range(count):
        prev, here, after = (Vector(corners[(i + k) % count]) for k in (-1, 0, 1))
        into, out = (here - prev).normalized(), (after - here).normalized()
        turn = into.angle(out)
        bisector = (out - into).normalized()
        tip = here + bisector * (inset / math.cos(turn / 2))
        centre = tip + bisector * (rounding / math.cos(turn / 2))
        start = Vector((into.y, -into.x))
        base = math.atan2(start.y, start.x)
        for step in range(arc + 1):
            angle = base + turn * step / arc
            points.append((centre.x + rounding * math.cos(angle), centre.y + rounding * math.sin(angle)))
    return points


def loft(name: str, rings, mat, flip: bool = False):
    """Skin a stack of (z, outline) rings and close both ends."""
    verts, faces = [], []
    n = len(rings[0][1])
    for z, points in rings:
        verts += [(x, y, z) for x, y in points]
    for r in range(len(rings) - 1):
        for i in range(n):
            j = (i + 1) % n
            faces.append((r * n + i, r * n + j, (r + 1) * n + j, (r + 1) * n + i))
    faces.append(tuple(reversed(range(n))))
    faces.append(tuple(range((len(rings) - 1) * n, len(rings) * n)))
    if flip:
        faces = [tuple(reversed(f)) for f in faces]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.shade_smooth()
    mesh.materials.append(mat)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    weighted = obj.modifiers.new("Normals", "WEIGHTED_NORMAL")
    weighted.keep_sharp = False
    weighted.weight = 100
    return obj


def solid(name, sides, w, d, h, z, corner, fillet, mat, flip=False, bottom=None, steps=8, shoulder=None):
    """A prism with filleted top and bottom edges. `shoulder` = (height, inset) adds a domed top."""
    low = fillet if bottom is None else bottom
    rings = [(z + low * (1 - math.cos(t)), outline(sides, w, d, corner, low * (1 - math.sin(t)))) for t in (math.pi / 2 * s / steps for s in range(steps + 1))]
    if shoulder:
        rise, reach = shoulder
        top = z + h - rise
        for s in range(steps * 3 + 1):
            t = math.pi / 2 * s / (steps * 3)
            rings.append((top + rise * math.sin(t), outline(sides, w, d, corner, reach * (1 - math.cos(t)))))
    else:
        rings += [(z + h - fillet * (1 - math.sin(t)), outline(sides, w, d, corner, fillet * (1 - math.cos(t)))) for t in (math.pi / 2 * s / steps for s in range(steps + 1))]
    return loft(name, rings, mat, flip)


SHAPES = {
    # sides, width, depth, height, corner radius, fillet, base thickness, wall, shoulder
    "slab": (4, 0.98, 0.44, 1.34, 0.07, 0.045, 0.17, 0.055, None),
    "cube": (4, 1.06, 0.62, 0.98, 0.05, 0.035, 0.20, 0.060, None),
    "round": (4, 0.78, 0.78, 1.16, 0.39, 0.060, 0.12, 0.050, None),
    "facet": (8, 0.90, 0.90, 1.12, 0.03, 0.030, 0.19, 0.055, None),
    "arch": (4, 0.90, 0.46, 1.42, 0.20, 0.060, 0.15, 0.050, (0.40, 0.21)),
}


def metals():
    gold = material("Gold", Base_Color=(0.86, 0.60, 0.28, 1), Metallic=1.0, Roughness=0.2)
    steel = material("Steel", Base_Color=(0.72, 0.72, 0.71, 1), Metallic=1.0, Roughness=0.22)
    for mat in (gold, steel):
        mat.node_tree.nodes["Principled BSDF"].inputs["Anisotropic"].default_value = 0.6
        bump(mat, 90, 0.04, (0.05, 0.05, 6), 2)
    return gold, steel


def cap_material(kind: str):
    gold, steel = metals()
    if kind == "gold":
        return gold, gold
    if kind == "steel":
        return steel, steel
    if kind == "black":
        return material("Lacquer", Base_Color=(0.008, 0.008, 0.009, 1), Roughness=0.16, Coat_Weight=1.0, Coat_Roughness=0.03), gold
    if kind == "white":
        return material("Porcelain", Base_Color=(0.82, 0.81, 0.78, 1), Roughness=0.3, Coat_Weight=0.6), steel
    wood = mottled("Walnut", srgb("#3a2112"), srgb("#8a5a34"), 5, 0.42, 0.12, (6, 6, 0.6))
    return wood, steel


def bottle(slug: str, at=(0, 0, 0), turn: float = 0.0, label: bool = True):
    shape, colour, density, fill, cap, _wall, _gobo = BOTTLES[slug]
    sides, w, d, h, corner, fillet, base, wall, shoulder = SHAPES[shape]
    parts = []
    clear = glass()
    outer = solid("Glass", sides, w, d, h, 0, corner, fillet, clear, shoulder=shoulder)
    iw, idp, ih = w - 2 * wall, d - 2 * wall, h - base - wall
    ic = max(corner - wall, 0.02)
    ish = (shoulder[0] - 0.02, shoulder[1] - 0.02) if shoulder else None
    inner = solid("Cavity", sides, iw, idp, ih, base, ic, 0.05, clear, flip=True, shoulder=ish)
    bpy.context.view_layer.objects.active = outer
    for obj in (outer, inner):
        obj.select_set(True)
    bpy.ops.object.join()
    outer.select_set(False)
    parts.append(outer)
    # The liquid overlaps the glass slightly, which is how Cycles expects touching media.
    lift = 0.004
    level = (ih - (shoulder[0] if shoulder else 0.02)) * fill
    parts.append(solid("Liquid", sides, iw + lift, idp + lift, level, base - lift, ic + lift, 0.006, liquid(colour, density), bottom=0.05))
    # Neck, collar, cap.
    cap_mat, metal = cap_material(cap)
    parts.append(solid("Collar", 4, 0.34, 0.34, 0.10, h - 0.006, 0.17, 0.012, metal))
    parts.append(solid("Ring", 4, 0.39, 0.39, 0.026, h + 0.004, 0.195, 0.01, metal))
    top = h + 0.095
    if cap == "wood":
        parts.append(solid("Cap", 4, 0.46, 0.46, 0.40, top, 0.23, 0.05, cap_mat))
    elif shape == "facet":
        parts.append(solid("Cap", 8, 0.46, 0.46, 0.40, top, 0.012, 0.014, cap_mat))
    elif shape == "cube":
        parts.append(solid("Cap", 4, 0.50, 0.40, 0.42, top, 0.022, 0.014, cap_mat))
    elif shape == "slab":
        parts.append(solid("Cap", 4, 0.42, 0.34, 0.46, top, 0.03, 0.014, cap_mat))
    elif shape == "arch":
        parts.append(solid("Cap", 4, 0.36, 0.36, 0.52, top, 0.18, 0.02, cap_mat))
    else:
        parts.append(solid("Cap", 4, 0.42, 0.42, 0.36, top, 0.21, 0.016, cap_mat))
    tube = material("Tube", Base_Color=(0.95, 0.95, 0.93, 1), Roughness=0.1, IOR=1.38, Transmission_Weight=0.85)
    parts.append(solid("Tube", 4, 0.034, 0.034, h - base - 0.03, base + 0.01, 0.017, 0.004, tube))
    if label:
        parts += label_on(shape, d, h, base, metal)
    holder = bpy.data.objects.new(slug, None)
    bpy.context.collection.objects.link(holder)
    for obj in parts:
        obj.parent = holder
    holder.location = at
    holder.rotation_euler[2] = turn
    return holder


FONT = None


def label_on(shape, depth, h, base, metal):
    """A paper label with a small wordmark, or foil lettering straight onto the glass."""
    parts = []
    front = -depth / 2 - 0.0035
    z = base + (h - base) * (0.42 if shape in {"cube", "slab"} else 0.34)
    paper = shape in {"cube", "slab"}
    if paper:
        stock = material("Paper", Base_Color=srgb("#efe8da"), Roughness=0.75)
        bump(stock, 160, 0.05)
        lw, lh = (0.52, 0.34) if shape == "cube" else (0.46, 0.46)
        parts.append(solid("Label", 4, lw, 0.005, lh, z - lh / 2, 0.0022, 0.001, stock, steps=2))
        parts[-1].location[1] = front
        ink = material("Ink", Base_Color=srgb("#1d1815"), Roughness=0.5)
        front -= 0.0042
    else:
        ink = metal
    if shape in {"round", "facet"}:
        return parts
    curve = bpy.data.curves.new("Wordmark", "FONT")
    curve.body = "ScentIQ"
    curve.align_x = "CENTER"
    curve.align_y = "CENTER"
    curve.size = 0.115
    curve.extrude = 0.0008
    if FONT:
        curve.font = bpy.data.fonts.load(FONT)
    curve.materials.append(ink)
    text = bpy.data.objects.new("Wordmark", curve)
    bpy.context.collection.objects.link(text)
    text.location = (0, front, z)
    text.rotation_euler = (math.pi / 2, 0, 0)
    parts.append(text)
    return parts


# ---------------------------------------------------------------- light and camera

def area(name, at, target, size, power, colour=(1, 1, 1), size_y=None, spread=math.pi):
    light = bpy.data.lights.new(name, "AREA")
    light.energy = power
    light.color = colour
    light.size = size
    if size_y:
        light.shape = "RECTANGLE"
        light.size_y = size_y
    light.spread = spread
    obj = bpy.data.objects.new(name, light)
    bpy.context.collection.objects.link(obj)
    obj.location = at
    obj.rotation_euler = (Vector(target) - Vector(at)).to_track_quat("-Z", "Y").to_euler()
    return obj


def edge(at, target, size, power, colour, size_y, receivers):
    """A thin strip that draws the edge of the glass. It lights nothing but `receivers`."""
    strip = area("Edge", at, target, size, power, colour, size_y=size_y)
    strip.visible_camera = False
    group = bpy.data.collections.new("Edge receivers")
    for obj in receivers:
        group.objects.link(obj)
    strip.light_linking.receiver_collection = group
    return strip


def camera(scene, at, target, lens, size, fstop=None, focus=None, shift=(0, 0)):
    cam = bpy.data.cameras.new("Camera")
    cam.lens = lens
    cam.shift_x, cam.shift_y = shift
    obj = bpy.data.objects.new("Camera", cam)
    bpy.context.collection.objects.link(obj)
    obj.location = at
    obj.rotation_euler = (Vector(target) - Vector(at)).to_track_quat("-Z", "Y").to_euler()
    if fstop:
        cam.dof.use_dof = True
        cam.dof.aperture_fstop = fstop
        cam.dof.focus_distance = (Vector(focus or target) - Vector(at)).length
    scene.camera = obj
    scene.render.resolution_x, scene.render.resolution_y = size
    return obj


def box(name, w, d, h, at, mat, fillet=0.015):
    obj = solid(name, 4, w, d, h, 0, max(fillet, 0.006), fillet, mat, steps=4)
    obj.location = at
    return obj


def plane(name, w, h, at, rotation, mat):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([(-w / 2, -h / 2, 0), (w / 2, -h / 2, 0), (w / 2, h / 2, 0), (-w / 2, h / 2, 0)], [], [(0, 1, 2, 3)])
    mesh.materials.append(mat)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = at
    obj.rotation_euler = rotation
    return obj


def sweep(mat, back=2.6):
    """A seamless set: floor curving up into a wall."""
    radius, half = 1.3, 14
    rows = [(-9, 0.0), (back - radius, 0.0)]
    rows += [(back - radius + radius * math.sin(t), radius - radius * math.cos(t)) for t in (math.pi / 2 * i / 24 for i in range(1, 25))]
    rows.append((back, 12))
    verts = [(x, y, z) for y, z in rows for x in (-half, half)]
    faces = [(2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2) for i in range(len(rows) - 1)]
    mesh = bpy.data.meshes.new("Sweep")
    mesh.from_pydata(verts, [], faces)
    mesh.shade_smooth()
    mesh.materials.append(mat)
    obj = bpy.data.objects.new("Sweep", mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def sun(at, target, power, colour, angle):
    light = bpy.data.lights.new("Sun", "SUN")
    light.energy, light.color, light.angle = power, colour, angle
    obj = bpy.data.objects.new("Sun", light)
    bpy.context.collection.objects.link(obj)
    obj.location = at
    obj.rotation_euler = (Vector(target) - Vector(at)).to_track_quat("-Z", "Y").to_euler()
    return obj


def gobo(kind: str, source: Vector, target: Vector, seed: int, sway: float = 0.0):
    """Shapes between the sun and the set, so the light falls like a real room's. `sway` bends the leaves."""
    mat = material("Gobo", Base_Color=(0, 0, 0, 1), Roughness=1)
    facing = (target - source).normalized()
    centre = target - facing * 5.2
    turn = facing.to_track_quat("-Z", "Y")
    rng = random.Random(seed)

    def strip(x, y, w, h, spin=0.0):
        local = Vector((x, y, 0))
        local.rotate(turn)
        obj = plane("Gobo", w, h, centre + local, (0, 0, 0), mat)
        obj.rotation_mode = "QUATERNION"
        from mathutils import Quaternion

        obj.rotation_quaternion = turn @ Quaternion((0, 0, 1), spin)
        obj.visible_camera = obj.visible_glossy = obj.visible_transmission = obj.visible_diffuse = False
        return obj

    if kind == "blinds":
        for i in range(-12, 13):
            strip(0.3, i * 0.36, 9, 0.17)
        strip(-3.6, 0, 3.0, 12), strip(3.4, 0, 2.6, 12)
    elif kind == "window":
        strip(0.86, 0, 0.13, 12), strip(0, 1.02, 12, 0.13), strip(0, -1.02, 12, 0.13)
        strip(-2.9, 0, 3.2, 12), strip(3.7, 0, 3.0, 12), strip(0, 3.9, 12, 3)
    elif kind == "room":
        # One tall window, and palms reaching in from its corners. The middle stays clear for text.
        strip(1.1, 0, 0.16, 20), strip(0, 0.5, 20, 0.16)
        strip(-7.2, 0, 6.0, 20), strip(8.6, 0, 6.0, 20)
        for x, y, spin, size in ((5.6, 3.2, -2.05, 1.7), (5.9, 0.6, -1.65, 1.5), (4.6, 4.4, -2.75, 1.5), (-4.6, -3.4, 0.62, 1.5), (-4.9, -1.6, 1.0, 1.1)):
            frond(x, y, spin + sway * (1 + 0.1 * x), size, rng, lambda pts: blade(pts, centre, turn, mat))
    else:
        for x, y, spin, size in ((-1.5, 0.2, 0.75, 1.5), (0.9, 1.5, -2.3, 1.35), (1.7, -1.1, 1.2, 1.2), (-0.6, -1.9, 0.3, 1.0), (-2.6, 1.9, -0.7, 1.4)):
            frond(x + rng.uniform(-0.2, 0.2), y + rng.uniform(-0.2, 0.2), spin + rng.uniform(-0.2, 0.2), size, rng, lambda pts: blade(pts, centre, turn, mat))


def blade(points, centre, turn, mat):
    """One flat leaf, placed in the plane of the gobo."""
    verts = []
    for x, y in points:
        local = Vector((x, y, 0))
        local.rotate(turn)
        verts.append(centre + local)
    mesh = bpy.data.meshes.new("Leaf")
    mesh.from_pydata(verts, [], [tuple(range(len(verts)))])
    mesh.materials.append(mat)
    obj = bpy.data.objects.new("Leaf", mesh)
    bpy.context.collection.objects.link(obj)
    obj.visible_camera = obj.visible_glossy = obj.visible_transmission = obj.visible_diffuse = False


def frond(x, y, spin, size, rng, place):
    """A palm frond: a bending stem with narrow leaves that shorten towards the tip."""
    count, heading = 15, spin
    for k in range(count):
        t = k / (count - 1)
        step = 0.155 * size
        x, y, heading = x + step * math.sin(heading), y + step * math.cos(heading), heading + 0.055
        length = size * (0.95 * math.sin(math.pi * (0.16 + 0.80 * t)) + 0.10) * rng.uniform(0.88, 1.08)
        for side in (-1, 1):
            lean = heading + side * (1.12 - 0.62 * t + rng.uniform(-0.07, 0.07))
            width = 0.052 * size
            points = []
            for edge in (1, -1):
                for q in (range(0, 9) if edge == 1 else range(8, -1, -1)):
                    u = q / 8
                    bend = lean + side * 0.35 * u
                    across = edge * width * math.sin(math.pi * min(1, u * 0.92 + 0.08)) ** 0.8
                    points.append((x + length * u * math.sin(bend) + across * math.cos(bend), y + length * u * math.cos(bend) - across * math.sin(bend)))
            place(points)


def glow(at, target, w, h, strength, colour):
    """A soft-edged light card. Seen through glass it reads as a glow, not a rectangle."""
    mat = bpy.data.materials.new("Glow")
    mat.use_nodes = True
    tree = mat.node_tree
    tree.nodes.clear()
    coords = tree.nodes.new("ShaderNodeTexCoord")
    mapping = tree.nodes.new("ShaderNodeMapping")
    mapping.inputs["Scale"].default_value = (2 / w, 2 / h, 1)
    gradient = tree.nodes.new("ShaderNodeTexGradient")
    gradient.gradient_type = "QUADRATIC_SPHERE"
    emit = tree.nodes.new("ShaderNodeEmission")
    emit.inputs[0].default_value = (*colour, 1)
    power = tree.nodes.new("ShaderNodeMath")
    power.operation = "MULTIPLY"
    power.inputs[1].default_value = strength
    clear = tree.nodes.new("ShaderNodeBsdfTransparent")
    add = tree.nodes.new("ShaderNodeAddShader")
    out = tree.nodes.new("ShaderNodeOutputMaterial")
    tree.links.new(coords.outputs["Object"], mapping.inputs[0])
    tree.links.new(mapping.outputs[0], gradient.inputs[0])
    tree.links.new(gradient.outputs[0], power.inputs[0])
    tree.links.new(power.outputs[0], emit.inputs[1])
    tree.links.new(emit.outputs[0], add.inputs[0])
    tree.links.new(clear.outputs[0], add.inputs[1])
    tree.links.new(add.outputs[0], out.inputs[0])
    facing = (Vector(target) - Vector(at)).to_track_quat("Z", "Y").to_euler()
    obj = plane("Glow", w, h, at, facing, mat)
    obj.visible_camera = obj.visible_shadow = False
    return obj


# ---------------------------------------------------------------- scenes

def shade(colour: str, factor: float):
    base = srgb(colour)
    return tuple(min(1, c * factor) for c in base[:3]) + (1,)


def scene_set(scene, slug: str, size=(1200, 1500)):
    """A sunlit coloured set for one bottle."""
    _shape, _c, _d, _f, _cap, wall, kind = BOTTLES[slug]
    seed = sorted(BOTTLES).index(slug)
    plaster = mottled("Plaster", shade(wall, 0.72), shade(wall, 0.86), 1.4, 0.92, 0.10)
    sweep(plaster)
    stone = mottled("Stone", shade(wall, 0.34), shade(wall, 0.62), 3.2, 0.62, 0.22, (1, 1, 2.4))
    height = 0.42
    box("Plinth", 2.2, 1.5, height, (0.12, 0.12, 0), stone, 0.02)
    if seed % 3 == 0:
        box("Block", 0.9, 0.9, 1.45, (1.32, 1.05, 0), stone, 0.02)
    elif seed % 3 == 1:
        slab = box("Block", 0.62, 0.62, 0.62, (-1.42, 0.55, 0), stone, 0.02)
        slab.rotation_euler[2] = 0.5
    bottle(slug, (0, 0, height), turn=(-0.34, 0.30, -0.22, 0.38)[seed % 4])
    target = Vector((0, 0, 1.1))
    direction = (Vector((-4.6, -4.4, 4.5)), Vector((4.4, -4.0, 4.3)))[seed % 2]
    sun(direction * 2, target, 10.5, (1.0, 0.90, 0.77), math.radians(0.9))
    gobo(kind, direction * 2, target, seed)
    area("Sky", (-direction.x * 0.9, -3.4, 4.2), target, 4.5, 150, (0.84, 0.91, 1.0))
    # Glow behind the liquid so the colour carries.
    glow((direction.x * -0.2, 1.3, 1.25), (0, 0, 1.05), 3.4, 3.4, 5.5, (1.0, 0.93, 0.84))
    camera(scene, (0, -7.4, 1.75), (0, 0, 1.22), 84, size, fstop=2.8, focus=(0, -0.25, 1.1))
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.view_settings.exposure = 0.45


def scene_pack(scene, slug: str, size=(600, 800)):
    """A white-ground product shot, for tinted plates inside the app views."""
    scene.view_settings.view_transform = "Standard"
    white = material("White", Base_Color=(1, 1, 1, 1), Roughness=1)
    white.node_tree.nodes["Principled BSDF"].inputs["Emission Color"].default_value = (1, 1, 1, 1)
    white.node_tree.nodes["Principled BSDF"].inputs["Emission Strength"].default_value = 0.35
    sweep(white, 3.4)
    bottle(slug, turn=0.0)
    area("Left", (-3.2, -1.6, 2.4), (0, 0, 0.8), 1.3, 70, size_y=3.4)
    area("Right", (3.4, -1.2, 2.0), (0, 0, 0.8), 1.0, 46, size_y=3.4)
    area("Top", (0, -0.5, 4.5), (0, 0, 0), 3, 80)
    for x in (-1.15, 1.15):  # black cards give clear glass its dark edges
        card = box("Card", 0.05, 1.6, 2.6, (x, 0.25, 0), material("Card", Base_Color=(0, 0, 0, 1), Roughness=1))
        card.visible_camera = card.visible_shadow = card.visible_diffuse = False
    camera(scene, (0, -9, 1.35), (0, 0, 0.93), 100, size)


SHELF = ["chloe", "tobacco-vanille", "acqua-di-gio-profondo", "grand-soir", "philosykos"]
SHELF_X = [-0.86, 0.34, 1.52, 2.62, 3.58]
PHONE_X = [-2.44, -1.22, 0.0, 1.16, 2.22]


def scene_shelf(scene, light: int, size, phone: bool = False):
    """The hero: five bottles on a dark shelf. Light 0 is the room; 1 to 5 light one bottle each."""
    stone = mottled("Shelf", srgb("#120e0b"), srgb("#2a211a"), 2.6, 0.30, 0.10, (1, 1, 3))
    box("Shelf", 16, 2.0, 0.24, (0, 0.15, -0.24), stone, 0.02)
    wall = mottled("Wall", srgb("#2a1f17"), srgb("#4a382a"), 1.3, 0.85, 0.16)
    plane("Wall", 20, 12, (0, 1.75, 2.4), (math.pi / 2, 0, 0), wall)
    places = PHONE_X if phone else SHELF_X
    holders = []
    for slug, x, turn, y in zip(SHELF, places, (0.32, -0.24, 0.18, 0.12, -0.3), (0.12, -0.12, 0.06, -0.10, 0.10)):
        holders.append(bottle(slug, (x, y, 0), turn=turn))
    if light == 0:
        area("Room", (-5, -4.5, 5), (0, 0, 0.6), 4, 190, (0.72, 0.82, 1.0))
        area("Rim", (0, -1.5, 6), (0, 0.4, 0), 9, 170, (1.0, 0.86, 0.70), size_y=0.7)
    else:
        x = places[light - 1]
        warm = (1.0, 0.80, 0.56)
        area("Spot", (x - 0.9, -2.4, 4.6), (x, 0, 0.5), 0.55, 190, warm, spread=0.72)
        glow((x, 1.3, 0.8), (x, 0, 0.75), 2.5, 2.9, 5.2, warm)
        lit = holders[light - 1].children
        edge((x - 1.0, -0.5, 1.2), (x, 0, 0.8), 0.12, 13, (1.0, 0.93, 0.84), 1.8, lit)
        edge((x + 1.0, -0.3, 1.2), (x, 0, 0.8), 0.10, 8, (1.0, 0.93, 0.84), 1.8, lit)
    if phone:
        camera(scene, (0, -9.0, 1.30), (0, 0, 1.0), 62, size, fstop=2.2, focus=(0, -0.2, 0.9), shift=(0, 0.16))
    else:
        camera(scene, (0, -10.5, 1.5), (0, 0, 1.34), 45, size, fstop=2.0, focus=(0, -0.2, 0.9))
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.view_settings.exposure = 0.25


def scene_auth(scene, which: str, size=(1200, 1500)):
    """Dusk and morning: a tight, moody frame beside the forms."""
    if which == "sign-in":
        slug, wall, key, turn = "grand-soir", "#3b2413", (1.0, 0.70, 0.40), 0.2
    else:
        slug, wall, key, turn = "philosykos", "#25352a", (1.0, 0.93, 0.76), -0.2
    sweep(mottled("Plaster", shade(wall, 0.7), shade(wall, 1.1), 1.4, 0.9, 0.12), 2.2)
    stone = mottled("Stone", shade(wall, 0.35), shade(wall, 0.8), 3, 0.28, 0.14, (1, 1, 2.4))
    box("Plinth", 5, 1.7, 0.4, (0, 0.1, 0), stone, 0.02)
    bottle(slug, (0.05, 0, 0.4), turn=turn)
    target = Vector((0, 0, 1.1))
    direction = Vector((5.0, -2.6, 3.0)) if which == "sign-in" else Vector((-4.6, -3.0, 4.2))
    sun(direction * 2, target, 7.0, key, math.radians(1.2))
    gobo("window" if which == "sign-in" else "leaf", direction * 2, target, 7)
    glow((0.1, 1.4, 1.15), (0, 0, 1.0), 3.2, 3.2, 7, key)
    area("Edge", (-1.6, -0.6, 1.3), (0, 0, 1.0), 0.16, 12, (0.85, 0.92, 1.0), size_y=2).visible_camera = False
    camera(scene, (0, -6.4, 1.5), (0, 0, 1.36), 72, size, fstop=2.2, focus=(0, -0.3, 1.0))
    scene.view_settings.look = "AgX - Medium High Contrast"


def scene_scentinel(scene, size=(2000, 1400)):
    """A glass sphere, half full of amber, alone on dark stone."""
    stone = mottled("Stone", srgb("#0f0b08"), srgb("#2a2019"), 2.6, 0.24, 0.12, (1, 1, 3))
    box("Shelf", 18, 13, 0.4, (0, -2.2, -0.4), stone, 0.02)
    plane("Wall", 24, 14, (0, 4.4, 3), (math.pi / 2, 0, 0), mottled("Wall", srgb("#21170f"), srgb("#3d2b1c"), 1.1, 0.9, 0.16))
    clear, amber = glass(), liquid("#dd9a1e", 0.95)
    x, radius = -1.75, 1.0

    def ball(name, r, mat, flip=False, cut=None):
        import bmesh

        mesh = bpy.data.meshes.new(name)
        form = bmesh.new()
        bmesh.ops.create_uvsphere(form, u_segments=128, v_segments=96, radius=r)
        if cut is not None:
            geometry = form.verts[:] + form.edges[:] + form.faces[:]
            split = bmesh.ops.bisect_plane(form, geom=geometry, plane_co=(0, 0, cut), plane_no=(0, 0, 1), clear_outer=True)
            bmesh.ops.edgeloop_fill(form, edges=[e for e in split["geom_cut"] if isinstance(e, bmesh.types.BMEdge)])
        if flip:
            bmesh.ops.reverse_faces(form, faces=form.faces)
        form.to_mesh(mesh)
        form.free()
        mesh.shade_smooth()
        if cut is not None:
            for polygon in mesh.polygons:
                polygon.use_smooth = len(polygon.vertices) < 10
        mesh.materials.append(mat)
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        obj.location = (x, 0, radius)
        return obj

    outer, inner = ball("Sphere", radius, clear), ball("Hollow", radius - 0.09, clear, flip=True)
    bpy.context.view_layer.objects.active = outer
    outer.select_set(True), inner.select_set(True)
    bpy.ops.object.join()
    filled = ball("Amber", radius - 0.087, amber, cut=-0.04)
    warm = (1.0, 0.76, 0.48)
    glow((x + 0.2, 2.6, 1.2), (x, 0, 1), 5.0, 5.0, 2.3, warm)
    area("Spot", (x - 2.2, -2.6, 5.2), (x, 0, 0.9), 0.8, 420, warm, spread=0.6)
    edge((x - 1.9, -0.8, 1.4), (x, 0, 1), 0.14, 22, (1.0, 0.93, 0.84), 2.4, (outer, filled))
    edge((x + 1.9, -0.6, 1.3), (x, 0, 1), 0.12, 12, (0.86, 0.92, 1.0), 2.4, (outer, filled))
    camera(scene, (0, -10.5, 2.3), (0, 0, -0.1), 46, size, fstop=2.0, focus=(x, -0.6, 1))
    scene.view_settings.look = "AgX - Medium High Contrast"


def scene_room(scene, which: str, size=(2400, 1500)):
    """An empty plaster room behind the app's own pages. The a and b frames differ only in how
    the leaves hang, so fading between them moves the shadows."""
    time, _, frame = which.partition("-")
    sway = 0.0 if frame == "a" else 0.09
    target = Vector((0.6, 1.2, 2.4))
    if time == "day":
        sweep(mottled("Plaster", srgb("#d8cfc2"), srgb("#ece5da"), 0.8, 0.95, 0.10))
        direction = Vector((-5.2, -5.0, 5.4))
        sun(direction * 2, target, 6.0, (1.0, 0.88, 0.72), math.radians(1.7))
        area("Sky", (4.5, -5.0, 6.0), target, 7, 560, (1.0, 0.96, 0.92))
        scene.view_settings.exposure = 0.45
    else:
        sweep(mottled("Plaster", srgb("#2b221b"), srgb("#41342a"), 0.8, 0.9, 0.14))
        direction = Vector((-5.4, -4.6, 4.4))
        sun(direction * 2, target, 3.4, (1.0, 0.62, 0.34), math.radians(1.8))
        area("Moon", (5.0, -5.0, 5.0), target, 7, 420, (0.86, 0.80, 0.78))
        scene.view_settings.exposure = 0.1
    gobo("room", direction * 2, target, 7, sway)
    camera(scene, (0, -8.2, 2.1), (0, 0, 2.05), 34, size)


def scene_ledge(scene, time: str, size=(2400, 150)):
    """The front of a long stone shelf, cut out, for bottles to stand on in the app. It is seen
    straight on from a little above, so any stretch of it matches any other."""
    if time == "day":
        stone = mottled("Ledge", srgb("#cdb697"), srgb("#ecdcc2"), 5.5, 0.42, 0.05, (1, 1, 5))
        area("Sky", (-2, 0.5, 7), (0, 0, 0), 14, 2100, (1.0, 0.90, 0.77))
        area("Front", (3, -9, 2.5), (0, -0.8, -0.1), 9, 820, (1.0, 0.90, 0.78))
    else:
        stone = mottled("Ledge", srgb("#33271e"), srgb("#5c4635"), 5.5, 0.30, 0.06, (1, 1, 5))
        area("Wash", (0, 2.2, 2.6), (0, -0.2, 0), 14, 900, (1.0, 0.74, 0.48), size_y=1.6)
        area("Front", (-3, -8, 2.6), (0, -0.8, -0.1), 9, 520, (1.0, 0.84, 0.68))
    box("Ledge", 14, 1.7, 0.24, (0, 0, -0.24), stone, 0.02)
    camera(scene, (0, -20, 2.4), (0, 0, 0), 50, size)
    scene.camera.data.type = "ORTHO"
    scene.camera.data.ortho_scale = 9
    scene.camera.location.z -= 0.11
    scene.render.film_transparent = True
    scene.render.image_settings.color_mode = "RGBA"


def main() -> None:
    global FONT
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    flags = dict(zip(sys.argv[1:], sys.argv[2:]))
    out, targets = Path(args[0]), [a for a in args[1:] if ":" in a]
    scale, samples = float(flags.get("--scale", 1)), int(flags.get("--samples", 160))
    FONT = flags.get("--font")
    for target in targets:
        kind, _, name = target.partition(":")
        scene = reset()
        scene.cycles.samples = samples
        if kind == "set":
            scene_set(scene, name)
        elif kind == "pack":
            scene_pack(scene, name)
        elif kind == "hero":
            scene_shelf(scene, int(name), (2200, 1240))
        elif kind == "hero-phone":
            scene_shelf(scene, int(name), (1000, 1250), phone=True)
        elif kind == "auth":
            scene_auth(scene, name)
        elif kind == "scentinel":
            scene_scentinel(scene)
        elif kind == "room":
            scene_room(scene, name)
        elif kind == "ledge":
            scene_ledge(scene, name)
        scene.render.resolution_percentage = int(scale * 100)
        scene.render.filepath = str(out / (target.replace(":", "-") + ".png"))
        bpy.ops.render.render(write_still=True)
        print("rendered", target, flush=True)


main()
