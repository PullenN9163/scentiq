"""Ray traces the bottles that `build.mjs` exported, as cut-outs on a transparent ground.

    .venv-renders/bin/python scripts/bottles/render.py MESHES OUT [slug ...] [--samples 64] [--height 1000]

Skips bottles whose picture is newer than their shape. See README.md.
"""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

MM = 0.01


def srgb(value: str) -> tuple[float, float, float]:
    raw = [int(value[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    red, green, blue = (c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in raw)
    return red, green, blue


def mixed(a, b, share: float):
    return tuple(x + (y - x) * share for x, y in zip(a, b, strict=True))


def studio(samples: int) -> bpy.types.Scene:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    cycles = scene.cycles
    cycles.device = "CPU"
    cycles.samples = samples
    cycles.use_adaptive_sampling = True
    cycles.adaptive_threshold = 0.03
    cycles.use_denoising = True
    cycles.denoiser = "OPENIMAGEDENOISE"
    cycles.max_bounces = 16
    cycles.transmission_bounces = 14
    cycles.transparent_max_bounces = 12
    cycles.glossy_bounces = 5
    cycles.diffuse_bounces = 2
    cycles.volume_bounces = 0
    cycles.caustics_reflective = False
    cycles.caustics_refractive = True
    cycles.blur_glossy = 0.6
    cycles.sample_clamp_indirect = 5
    cycles.film_transparent_glass = False
    scene.render.film_transparent = True
    scene.render.use_persistent_data = False
    scene.view_settings.view_transform = "Standard"
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    world = bpy.data.worlds.new("World")
    scene.world = world
    world.use_nodes = True
    # A bright backdrop straight behind, falling to dark at the sides: that is what draws the edges of clear glass.
    # The camera's side of the room stays dim, brighter toward the ceiling, so black stays black and metal has depth.
    tree = world.node_tree
    coords = tree.nodes.new("ShaderNodeTexCoord")
    split = tree.nodes.new("ShaderNodeSeparateXYZ")
    side = tree.nodes.new("ShaderNodeMath")
    side.operation = "ABSOLUTE"
    ramp = tree.nodes.new("ShaderNodeValToRGB")
    stops = ramp.color_ramp.elements
    stops[0].position, stops[0].color = 0.0, (1, 1, 1, 1)
    stops[1].position, stops[1].color = 1.0, (0.16, 0.16, 0.17, 1)
    for position, tone in ((0.34, 0.92), (0.52, 0.22), (0.74, 0.12)):
        stops.new(position).color = (tone, tone, tone, 1)
    tree.links.new(coords.outputs["Generated"], split.inputs[0])
    tree.links.new(split.outputs[0], side.inputs[0])
    tree.links.new(side.outputs[0], ramp.inputs[0])
    height = tree.nodes.new("ShaderNodeValToRGB")
    height.color_ramp.elements[0].position, height.color_ramp.elements[0].color = 0.40, (0.05, 0.05, 0.055, 1)
    height.color_ramp.elements[1].position, height.color_ramp.elements[1].color = 0.80, (0.62, 0.62, 0.64, 1)
    lifted = tree.nodes.new("ShaderNodeMapRange")
    lifted.inputs["From Min"].default_value = -1
    tree.links.new(split.outputs[2], lifted.inputs[0])
    tree.links.new(lifted.outputs[0], height.inputs[0])
    behind = tree.nodes.new("ShaderNodeMapRange")
    behind.inputs["From Min"].default_value, behind.inputs["From Max"].default_value = -0.12, 0.12
    tree.links.new(split.outputs[1], behind.inputs[0])
    sides = tree.nodes.new("ShaderNodeMix")
    sides.data_type = "RGBA"
    tree.links.new(behind.outputs[0], sides.inputs["Factor"])
    tree.links.new(height.outputs[0], sides.inputs[6])
    tree.links.new(ramp.outputs[0], sides.inputs[7])
    tree.links.new(sides.outputs[2], tree.nodes["Background"].inputs[0])
    tree.nodes["Background"].inputs[1].default_value = 0.95
    return scene


class Shop:
    """Makes the material for each finish."""

    def __init__(self, base: Path) -> None:
        self.base = base

    def new(self, name: str, **inputs):
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        shader = mat.node_tree.nodes["Principled BSDF"]
        for key, value in inputs.items():
            shader.inputs[key.replace("_", " ")].default_value = value
        return mat

    def fade(self, mat, top, bottom) -> None:
        """Colors the finish from the bottom of the piece to its top."""
        tree = mat.node_tree
        coords = tree.nodes.new("ShaderNodeTexCoord")
        split = tree.nodes.new("ShaderNodeSeparateXYZ")
        ramp = tree.nodes.new("ShaderNodeValToRGB")
        ramp.color_ramp.interpolation = "EASE"
        ramp.color_ramp.elements[0].position, ramp.color_ramp.elements[0].color = 0.06, (*bottom, 1)
        ramp.color_ramp.elements[1].position, ramp.color_ramp.elements[1].color = 0.72, (*top, 1)
        tree.links.new(coords.outputs["Generated"], split.inputs[0])
        tree.links.new(split.outputs[2], ramp.inputs[0])
        tree.links.new(ramp.outputs[0], tree.nodes["Principled BSDF"].inputs["Base Color"])

    def bump(self, mat, scale, strength, stretch=(1, 1, 1), distance=0.004) -> None:
        tree = mat.node_tree
        coords = tree.nodes.new("ShaderNodeTexCoord")
        mapping = tree.nodes.new("ShaderNodeMapping")
        mapping.inputs["Scale"].default_value = stretch
        noise = tree.nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = scale
        noise.inputs["Detail"].default_value = 5
        node = tree.nodes.new("ShaderNodeBump")
        node.inputs["Strength"].default_value = strength
        node.inputs["Distance"].default_value = distance
        tree.links.new(coords.outputs["Object"], mapping.inputs[0])
        tree.links.new(mapping.outputs[0], noise.inputs["Vector"])
        tree.links.new(noise.outputs[0], node.inputs["Height"])
        tree.links.new(node.outputs[0], tree.nodes["Principled BSDF"].inputs["Normal"])

    def clear_shadow(self, mat, tint) -> None:
        """Clear, tinted shadows for glass: quick to converge and close to a soft caustic."""
        tree = mat.node_tree
        path = tree.nodes.new("ShaderNodeLightPath")
        through = tree.nodes.new("ShaderNodeBsdfTransparent")
        through.inputs[0].default_value = (*tint, 1)
        mix = tree.nodes.new("ShaderNodeMixShader")
        tree.links.new(path.outputs["Is Shadow Ray"], mix.inputs[0])
        tree.links.new(tree.nodes["Principled BSDF"].outputs[0], mix.inputs[1])
        tree.links.new(through.outputs[0], mix.inputs[2])
        tree.links.new(mix.outputs[0], tree.nodes["Material Output"].inputs["Surface"])

    def glass(self, paint, hollow: bool):
        depth = paint.get("depth", 0)
        # Light crosses a hollow body twice as often as a solid piece, so each crossing takes less of the tint.
        share = 0.5 if hollow else 1.0
        tint = lambda color: tuple(max(c, 0.0004) ** share for c in mixed((0.985, 0.992, 0.99), srgb(color), depth))
        top = tint(paint["color"])
        frost = paint["finish"] == "frost"
        mat = self.new("Glass", Base_Color=(*top, 1), Roughness=0.34 if frost else 0.0, IOR=1.5, Transmission_Weight=1.0)
        if paint.get("to"):
            self.fade(mat, top, tint(paint["to"]))
        self.clear_shadow(mat, mixed((0.95, 0.96, 0.955), srgb(paint["color"]), depth * 0.8))
        return mat

    def liquid(self, paint, depth: float):
        base = srgb(paint["color"])
        mat = self.new("Liquid", Base_Color=(1, 1, 1, 1), Roughness=0.0, IOR=1.36, Transmission_Weight=1.0)
        self.clear_shadow(mat, tuple(0.35 + 0.6 * c for c in base))
        tree = mat.node_tree
        absorb = tree.nodes.new("ShaderNodeVolumeAbsorption")
        # Beer-Lambert: the absorption that turns white light into this color across the bottle's depth.
        loss = [-math.log(max(c, 0.004)) / depth for c in base]
        absorb.inputs["Density"].default_value = max(max(loss), 0.001)
        absorb.inputs["Color"].default_value = (*[1 - c / max(max(loss), 0.001) for c in loss], 1)
        tree.links.new(absorb.outputs[0], tree.nodes["Material Output"].inputs["Volume"])
        return mat

    def sparkle(self, paint):
        """Lacquer set with fine flakes that each face their own way."""
        color = srgb(paint["color"])
        mat = self.new("Sparkle", Base_Color=(*color, 1), Roughness=0.3, Coat_Weight=0.5, Coat_Roughness=0.1)
        tree = mat.node_tree
        shader = tree.nodes["Principled BSDF"]
        coords = tree.nodes.new("ShaderNodeTexCoord")
        cells = tree.nodes.new("ShaderNodeTexVoronoi")
        cells.inputs["Scale"].default_value = 190
        ramp = tree.nodes.new("ShaderNodeValToRGB")
        ramp.color_ramp.interpolation = "CONSTANT"
        ramp.color_ramp.elements[0].color = (*color, 1)
        ramp.color_ramp.elements[1].position = 0.72
        ramp.color_ramp.elements[1].color = (*mixed(color, (0.75, 0.78, 0.85), 0.35), 1)
        split = tree.nodes.new("ShaderNodeSeparateColor")
        node = tree.nodes.new("ShaderNodeBump")
        node.inputs["Strength"].default_value = 0.9
        node.inputs["Distance"].default_value = 0.008
        tree.links.new(coords.outputs["Object"], cells.inputs["Vector"])
        tree.links.new(cells.outputs["Color"], split.inputs[0])
        tree.links.new(split.outputs[0], ramp.inputs[0])
        tree.links.new(split.outputs[1], node.inputs["Height"])
        tree.links.new(ramp.outputs[0], shader.inputs["Base Color"])
        tree.links.new(node.outputs[0], shader.inputs["Normal"])
        return mat

    def make(self, paint, hollow: bool = False):
        finish, color = paint["finish"], srgb(paint["color"])
        solid = (*color, 1)
        if finish in {"glass", "frost"} and paint.get("depth", 0) < 1:
            return self.glass(paint, hollow)
        if finish == "sparkle":
            return self.sparkle(paint)
        looks = {
            "metal": {"Metallic": 1.0, "Roughness": 0.16},
            "satin": {"Metallic": 1.0, "Roughness": 0.36},
            "lacquer": {"Roughness": 0.14, "Coat_Weight": 1.0, "Coat_Roughness": 0.03},
            "glass": {"Roughness": 0.05, "Coat_Weight": 1.0, "Coat_Roughness": 0.02},
            "frost": {"Roughness": 0.45},
            "plastic": {"Roughness": 0.36},
            "wood": {"Roughness": 0.45},
            "stone": {"Roughness": 0.6},
            "fabric": {"Roughness": 0.9},
        }
        mat = self.new(finish, Base_Color=solid, **looks[finish])
        if paint.get("to"):
            self.fade(mat, color, srgb(paint["to"]))
        if finish == "satin":
            self.bump(mat, 90, 0.08, (0.05, 0.05, 6))
        elif finish == "wood":
            self.bump(mat, 9, 0.5, (6, 6, 0.6))
        elif finish == "fabric":
            self.bump(mat, 60, 0.8)
        elif finish == "stone":
            self.bump(mat, 14, 0.4)
        return mat

    def art(self, files):
        mat = self.new("Art", Roughness=0.32)
        tree = mat.node_tree
        shader = tree.nodes["Principled BSDF"]
        ink = tree.nodes.new("ShaderNodeTexImage")
        ink.image = bpy.data.images.load(str(self.base / files["ink"]))
        tree.links.new(ink.outputs["Color"], shader.inputs["Base Color"])
        tree.links.new(ink.outputs["Alpha"], shader.inputs["Alpha"])
        if files.get("foil"):
            foil = tree.nodes.new("ShaderNodeTexImage")
            foil.image = bpy.data.images.load(str(self.base / files["foil"]))
            foil.image.colorspace_settings.name = "Non-Color"
            tree.links.new(foil.outputs["Color"], shader.inputs["Metallic"])
        return mat


def add(name: str, mesh_data, mat):
    raw = mesh_data["positions"]
    verts = [(raw[i] * MM, -raw[i + 2] * MM, raw[i + 1] * MM) for i in range(0, len(raw), 3)]
    index = mesh_data["indices"]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], [tuple(index[i : i + 3]) for i in range(0, len(index), 3)])
    if mesh_data.get("uvs"):
        layer = mesh.uv_layers.new(name="UV")
        uvs = mesh_data["uvs"]
        for loop in mesh.loops:
            layer.data[loop.index].uv = uvs[2 * loop.vertex_index : 2 * loop.vertex_index + 2]
    mesh.materials.append(mat)
    mesh.shade_smooth()
    mesh.set_sharp_from_angle(angle=math.radians(28))
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    if not mesh_data.get("uvs"):
        weighted = obj.modifiers.new("Normals", "WEIGHTED_NORMAL")
        weighted.keep_sharp = True
        weighted.weight = 100
    return obj


def softbox(at, target, w, h, power):
    light = bpy.data.lights.new("Softbox", "AREA")
    light.energy, light.shape, light.size, light.size_y = power, "RECTANGLE", w, h
    obj = bpy.data.objects.new("Softbox", light)
    bpy.context.collection.objects.link(obj)
    obj.location = at
    obj.rotation_euler = (Vector(target) - Vector(at)).to_track_quat("-Z", "Y").to_euler()
    obj.visible_transmission = False
    return obj


def graded(light, low: float, high: float) -> None:
    """Fades a softbox from one corner to the other, so flat metal is never one flat tone."""
    light.data.use_nodes = True
    tree = light.data.node_tree
    place = tree.nodes.new("ShaderNodeNewGeometry")
    split = tree.nodes.new("ShaderNodeSeparateXYZ")
    total = tree.nodes.new("ShaderNodeMath")
    scale = tree.nodes.new("ShaderNodeMapRange")
    scale.inputs["From Max"].default_value = 2
    scale.inputs["To Min"].default_value, scale.inputs["To Max"].default_value = low, high
    tree.links.new(place.outputs["Parametric"], split.inputs[0])
    tree.links.new(split.outputs[0], total.inputs[0])
    tree.links.new(split.outputs[1], total.inputs[1])
    tree.links.new(total.outputs[0], scale.inputs[0])
    tree.links.new(scale.outputs[0], tree.nodes["Emission"].inputs["Strength"])


def backdrop(middle, w: float, h: float) -> None:
    """A soft glow behind the bottle, seen only through its glass."""
    mat = bpy.data.materials.new("Backdrop")
    mat.use_nodes = True
    tree = mat.node_tree
    tree.nodes.clear()
    coords = tree.nodes.new("ShaderNodeTexCoord")
    mapping = tree.nodes.new("ShaderNodeMapping")
    mapping.inputs["Location"].default_value = (0, -0.12, 0)
    mapping.inputs["Scale"].default_value = (1.5 / w, 1.3 / h, 1)
    fall = tree.nodes.new("ShaderNodeTexGradient")
    fall.gradient_type = "SPHERICAL"
    ramp = tree.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.interpolation = "EASE"
    ramp.color_ramp.elements[0].color, ramp.color_ramp.elements[1].color = (0.5, 0.5, 0.51, 1), (1.12, 1.12, 1.12, 1)
    ramp.color_ramp.elements[1].position = 0.85
    emit = tree.nodes.new("ShaderNodeEmission")
    end = tree.nodes.new("ShaderNodeOutputMaterial")
    tree.links.new(coords.outputs["Object"], mapping.inputs[0])
    tree.links.new(mapping.outputs[0], fall.inputs[0])
    tree.links.new(fall.outputs[0], ramp.inputs[0])
    tree.links.new(ramp.outputs[0], emit.inputs[0])
    tree.links.new(emit.outputs[0], end.inputs[0])
    mesh = bpy.data.meshes.new("Backdrop")
    mesh.from_pydata([(-w / 2, -h / 2, 0), (w / 2, -h / 2, 0), (w / 2, h / 2, 0), (-w / 2, h / 2, 0)], [], [(0, 1, 2, 3)])
    mesh.materials.append(mat)
    obj = bpy.data.objects.new("Backdrop", mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = (middle.x, 1.3, middle.z)
    obj.rotation_euler = (math.pi / 2, 0, 0)
    obj.visible_camera = obj.visible_glossy = obj.visible_diffuse = obj.visible_shadow = False


def shoot(scene, base: Path, slug: str, out: Path, height: int) -> None:
    bottle = json.loads((base / f"{slug}.json").read_text("utf8"))
    shop = Shop(base)
    body = None
    metals = bpy.data.collections.new("Metals")
    low, high = Vector((9, 9, 9)), Vector((-9, -9, -9))
    for number, piece in enumerate(bottle["pieces"]):
        role = piece["role"]
        if role == "art":
            mat = shop.art(bottle["art"])
        elif role == "liquid":
            ys = piece["mesh"]["positions"][2::3]
            mat = shop.liquid(piece["paint"], max(0.05, (max(ys) - min(ys)) * MM))
        elif role == "tube":
            mat = shop.new("Tube", Base_Color=(0.95, 0.95, 0.93, 1), Roughness=0.05, IOR=1.385, Transmission_Weight=1.0)
        elif role == "cavity":
            mat = body.data.materials[0]
        else:
            mat = shop.make(piece["paint"], hollow=role == "body")
        obj = add(f"{role}{number}", piece["mesh"], mat)
        if role == "body":
            body = obj
        if piece["paint"]["finish"] in {"metal", "satin"} or (role == "art" and bottle["art"].get("foil")):
            metals.objects.link(obj)
        for vert in obj.data.vertices:
            low = Vector(map(min, low, vert.co))
            high = Vector(map(max, high, vert.co))
    tall, wide = high.z - low.z, high.x - low.x
    middle = Vector(((low.x + high.x) / 2, 0, (low.z + high.z) / 2))
    softbox((-2.6, -2.2, middle.z + 0.7), middle, 0.8, 3.0, 62)
    softbox((2.9, -1.7, middle.z + 0.4), middle, 0.5, 3.0, 34)
    softbox((0, -0.8, tall + 2.6), middle, 2.6, 2.0, 46)
    softbox((0.3, -5.5, middle.z + 0.6), middle, 2.4, 2.4, 46).visible_glossy = False
    if metals.objects:  # An empty list of receivers would light everything.
        front = softbox((-0.4, -2.8, middle.z + 0.2), middle, 4.4, 4.4, 70)
        graded(front, 0.45, 1.25)
        front.visible_diffuse = False
        front.light_linking.receiver_collection = metals
    backdrop(middle, wide * 2.1, tall * 1.7)
    cam = bpy.data.cameras.new("Camera")
    cam.lens, cam.sensor_fit, cam.sensor_height = 100, "VERTICAL", 24
    camera = bpy.data.objects.new("Camera", cam)
    bpy.context.collection.objects.link(camera)
    # Fill the frame with a little air around the bottle, whichever way it is longer.
    aspect = 3 / 4
    need = max(tall * 1.05, wide * 1.06 / aspect)
    distance = need * cam.lens / cam.sensor_height + high.y - low.y
    camera.location = middle + Vector((0, -distance, distance * 0.045))
    camera.rotation_euler = (middle - camera.location).to_track_quat("-Z", "Y").to_euler()
    scene.camera = camera
    scene.render.resolution_x, scene.render.resolution_y = round(height * aspect), height
    scene.render.filepath = str(out / f"{slug}.png")
    bpy.ops.render.render(write_still=True)


def main() -> None:
    args = sys.argv[1:]
    flags = {args[i]: args[i + 1] for i in range(len(args) - 1) if args[i].startswith("--")}
    plain = [arg for i, arg in enumerate(args) if not arg.startswith("--") and (i == 0 or not args[i - 1].startswith("--"))]
    base, out, slugs = Path(plain[0]).resolve(), Path(plain[1]).resolve(), plain[2:]
    out.mkdir(parents=True, exist_ok=True)
    for slug in slugs or sorted(path.stem for path in base.glob("*.json")):
        picture = out / f"{slug}.png"
        if not slugs and picture.exists() and picture.stat().st_mtime > (base / f"{slug}.json").stat().st_mtime:
            continue
        scene = studio(int(flags.get("--samples", 64)))
        shoot(scene, base, slug, out, int(flags.get("--height", 1000)))
        print("rendered", slug, flush=True)


main()
