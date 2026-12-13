"""Prism data-only Blender 4.5 scene builder. No project programs, URLs or file references."""

import argparse
import itertools
import json
import math
import re
from hashlib import sha256
from pathlib import Path


def check(ok, field):
    if not ok:
        raise ValueError(f"Invalid {field}")


def number(n, low, high, field):
    check(type(n) in (float, int) and low <= n <= high, field)
    return n


def integer(n, low, high, field):
    check(type(n) is int, field)
    return number(n, low, high, field)


def vector(v, field, low=-10000, high=10000):
    check(type(v) is list and len(v) == 3, field)
    return tuple(number(x, low, high, field) for x in v)


def fields(obj, required, optional=()):
    check(
        type(obj) is dict
        and set(required) <= obj.keys() <= set(required) | set(optional),
        "fields, expected " + ", ".join(required),
    )


def validate(job):
    fields(
        job,
        ["version", "fps", "frames", "width", "height", "camera", "objects", "lights"],
    )
    integer(job["version"], 1, 1, "version")
    integer(job["fps"], 1, 120, "fps")
    count = integer(job["frames"], 2, 3600, "frames")
    for dim in ("width", "height"):
        integer(job[dim], 16, 4096, dim)
        check(job[dim] % 2 == 0, dim)
    camera = job["camera"]
    fields(camera, ["keys", "fstop"], ["interpolation"])
    check(camera.get("interpolation", "ease") in ("ease", "continuous"), "camera interpolation")
    number(camera["fstop"], 0.1, 128, "fstop")
    keys = camera["keys"]
    check(isinstance(keys, list) and 2 <= len(keys) <= 128, "camera keys")
    prev = -1
    for key in keys:
        fields(
            key,
            ["frame", "target", "radius", "angle", "height", "lens"],
            ["roll", "focus"],
        )
        prev = integer(key["frame"], prev + 1, count - 1, "camera frame")
        vector(key["target"], "target")
        number(key["radius"], 0.01, 1000, "radius")
        number(key["height"], -1000, 1000, "height")
        number(key["angle"], -3600, 3600, "angle")
        number(key.get("roll", 0), -3600, 3600, "roll")
        number(key.get("focus", 1), 0.001, 10000, "focus")
        number(key["lens"], 1, 1000, "lens")
    check(keys[0]["frame"] == 0 and prev == count - 1, "camera coverage")
    names = {"camera"}
    for kind, limit in [("objects", 128), ("lights", 16)]:
        check(isinstance(job[kind], list) and 1 <= len(job[kind]) <= limit, kind)
        for obj in job[kind]:
            check(type(obj) is dict, kind)
            name = obj.get("id")
            check(
                isinstance(name, str)
                and re.fullmatch("[a-z][a-z0-9_-]{0,47}", name)
                and name not in names,
                "id",
            )
            names.add(name)
            if kind == "objects":
                fields(
                    obj,
                    ["id", "shape", "position", "size", "color"],
                    [
                        "roughness",
                        "metallic",
                        "rotation",
                        "bevel",
                        "spin",
                        "drop",
                        "mesh",
                        "motion",
                    ],
                )
                check(obj["shape"] in ["cube", "cylinder", "sphere", "mesh"], "shape")
                vector(obj["size"], "size", 0.001, 1000)
                vector(obj.get("rotation", [0, 0, 0]), "rotation")
                for key in ("metallic", "roughness"):
                    number(obj.get(key, 0), 0, 1, key)
                number(obj.get("bevel", 0), 0, min(obj["size"]) / 2, "bevel")
                number(obj.get("spin", 0), -3600, 3600, "spin")
                check(("mesh" in obj) == (obj["shape"] == "mesh"), "mesh")
                if "mesh" in obj:
                    mesh = obj["mesh"]
                    fields(mesh, ["vertices", "triangles"], ["smooth_faces"])
                    for key in ("vertices", "triangles"):
                        check(
                            type(mesh[key]) is list and 1 <= len(mesh[key]) <= 100000,
                            key,
                        )
                    integer(mesh.get("smooth_faces", 0), 0, len(mesh["triangles"]), "smooth faces")
                    for vertex in mesh["vertices"]:
                        vector(vertex, "vertex")
                    for face in mesh["triangles"]:
                        check(type(face) is list and len(face) == 3, "triangle")
                        for index in face:
                            integer(index, 0, len(mesh["vertices"]) - 1, "index")
                        check(len(set(face)) == 3, "degenerate triangle")
                if "drop" in obj:
                    check(
                        obj["shape"] == "sphere" and len(set(obj["size"])) == 1,
                        "drop sphere",
                    )
                    drop = obj["drop"]
                    fields(drop, ["floor", "restitution"])
                    number(drop["restitution"], 0, 0.98, "restitution")
                    number(
                        drop["floor"],
                        -10000,
                        vector(obj["position"], "position")[2] - obj["size"][2] / 2,
                        "floor",
                    )
            else:
                fields(obj, ["id", "position", "target", "color", "power", "size"], ["motion"])
                vector(obj["target"], "light target")
                check(obj["target"] != obj["position"], "light direction")
                number(obj["power"], 0, 100000, "power")
                number(obj["size"], 0.001, 1000, "size")
            if "motion" in obj:
                seq = obj["motion"]
                check(type(seq) is list and 2 <= len(seq) <= 128, "motion keys")
                prev = -1
                if kind == "objects":
                    check("spin" not in obj and "drop" not in obj, "conflicting motion")
                for key in seq:
                    if kind == "objects":
                        fields(key, ["frame", "position", "rotation"])
                        vector(key["position"], "motion position")
                        vector(key["rotation"], "motion rotation")
                    else:
                        fields(key, ["frame", "power", "color"])
                        number(key["power"], 0, 100000, "power")
                        vector(key["color"], "color", 0, 1)
                    prev = integer(key["frame"], prev + 1, count - 1, "motion frame")
                check(seq[0]["frame"] == 0 and prev == count - 1, "motion coverage")
                if kind == "objects":
                    check(seq[0]["position"] == obj["position"], "initial position")
                    check(seq[0]["rotation"] == obj.get("rotation", [0, 0, 0]), "initial rotation")
                else:
                    check(seq[0]["power"] == obj["power"], "initial power")
                    check(seq[0]["color"] == obj["color"], "initial color")
            vector(obj["color"], "color", 0, 1)
            vector(obj["position"], "position")


def interpolate(keys, frame, mode="continuous"):
    """Time-weighted monotone cubic tangents with resting endpoints."""
    i = next(i for i in range(len(keys) - 1) if frame <= keys[i + 1]["frame"])
    a, b = keys[i : i + 2]
    duration = b["frame"] - a["frame"]
    t = (frame - a["frame"]) / duration

    def tangent(j, channel):
        if mode != "continuous" or j == 0 or j == len(keys) - 1:
            return 0
        left, mid, right = keys[j - 1 : j + 2]
        before = mid["frame"] - left["frame"]
        after = right["frame"] - mid["frame"]
        x = (channel(mid) - channel(left)) / before
        y = (channel(right) - channel(mid)) / after
        if x * y <= 0:
            return 0
        w1, w2 = 2 * after + before, after + 2 * before
        return (w1 + w2) / (w1 / x + w2 / y)

    def mix(channel):
        x, y = channel(a), channel(b)
        if t == 0 or t == 1:
            return x if t == 0 else y
        value = x + (y - x) * (t * t * (3 - 2 * t))
        value += duration * t * (1 - t) * (
            (1 - t) * tangent(i, channel) - t * tangent(i + 1, channel)
        )
        return min(max(value, min(x, y)), max(x, y))

    return mix


def camera_at(keys, frame, mode="ease"):
    """Orbit, dolly, crane, rack focus and roll share the shot clock."""
    mix = interpolate(keys, frame, mode)
    target = tuple(mix(lambda k: k["target"][axis]) for axis in range(3))
    theta = math.radians(mix(lambda k: k["angle"]))
    radius = mix(lambda k: k["radius"])
    height = mix(lambda k: k["height"])
    origin = (
        target[0] + radius * math.sin(theta),
        target[1] - radius * math.cos(theta),
        target[2] + height,
    )
    focus = math.hypot(radius, height)
    if mode == "continuous" and any("focus" in k for k in keys):
        focus = mix(lambda k: k.get("focus", math.hypot(k["radius"], k["height"])))
    elif mode == "ease":
        a, b = next(
            (a, b) for a, b in itertools.pairwise(keys) if a["frame"] <= frame <= b["frame"]
        )
        if "focus" in a or "focus" in b:
            focus = mix(lambda k: k.get("focus", math.hypot(k["radius"], k["height"])))
    return {
        "origin": origin,
        "target": target,
        "lens": mix(lambda k: k["lens"]),
        "roll": mix(lambda k: k.get("roll", 0)),
        "focus": focus,
    }


def drop_at(height, seconds, restitution):
    """Vertical distance above contact for a dropped sphere, in metres."""
    gravity = 9.81
    impact = math.sqrt(2 * height / gravity)
    if seconds < impact:
        return height - 0.5 * gravity * seconds**2
    seconds -= impact
    half_period = impact * restitution
    while half_period > 0.0001:
        if seconds < 2 * half_period:
            return 0.5 * gravity * seconds * (2 * half_period - seconds)
        seconds -= 2 * half_period
        half_period *= restitution
    return 0


def build(job, samples):
    import bpy
    from mathutils import Quaternion, Vector

    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.seed = 7
    scene.cycles.use_denoising = samples >= 8
    scene.render.resolution_x = job["width"]
    scene.render.resolution_y = job["height"]
    scene.render.resolution_percentage = 100
    scene.render.fps = job["fps"]
    scene.render.fps_base = 1
    scene.render.threads_mode = "FIXED"
    scene.render.threads = 4
    scene.frame_start, scene.frame_end = 1, job["frames"]
    scene.world = bpy.data.worlds.new("Stage")
    scene.world.color = (0.015, 0.015, 0.022)
    scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = "//frames/"
    view = scene.view_layers[0]
    view.use_pass_z = view.use_pass_normal = True
    view.use_pass_object_index = view.use_pass_vector = True

    def link(name, data):
        ob = bpy.data.objects.new(name, data)
        scene.collection.objects.link(ob)
        return ob

    for idx, spec in enumerate(job["objects"], 1):
        name = spec["id"]
        shape = spec["shape"]
        if shape == "mesh":
            mesh = bpy.data.meshes.new(name)
            mesh.from_pydata(spec["mesh"]["vertices"], [], spec["mesh"]["triangles"])
            mesh.update()
            # Preserve hard cap edges and old flat-shaded imports.
            for index in range(spec["mesh"].get("smooth_faces", 0)):
                mesh.polygons[index].use_smooth = True
            ob = link(name, mesh)
            ob.scale = spec["size"]
        else:
            if shape == "cube":
                bpy.ops.mesh.primitive_cube_add(size=1)
            elif shape == "cylinder":
                bpy.ops.mesh.primitive_cylinder_add(vertices=96, radius=0.5, depth=1)
            else:
                bpy.ops.mesh.primitive_uv_sphere_add(
                    segments=64, ring_count=32, radius=0.5
                )
            ob = bpy.context.object
            ob.name = name
            ob.scale = spec["size"]
            bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
            if shape != "cube":
                for poly in ob.data.polygons:
                    poly.use_smooth = shape == "sphere" or len(poly.vertices) == 4
        ob.pass_index = idx
        ob.location = spec["position"]
        ob.rotation_euler = tuple(map(math.radians, spec.get("rotation", [0, 0, 0])))
        if spec.get("bevel"):
            mod = ob.modifiers.new("Edge", "BEVEL")
            mod.width = spec["bevel"]
            mod.segments = 5
            mod.harden_normals = True
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        shader = mat.node_tree.nodes.get("Principled BSDF")
        shader.inputs["Base Color"].default_value = (*spec["color"], 1)
        shader.inputs["Roughness"].default_value = spec.get("roughness", 0.4)
        shader.inputs["Metallic"].default_value = spec.get("metallic", 0)
        ob.data.materials.append(mat)
        z_angle = ob.rotation_euler.z
        for f in range(job["frames"]):
            if "motion" in spec:
                mix = interpolate(spec["motion"], f)
                ob.location = tuple(mix(lambda key: key["position"][n]) for n in range(3))
                ob.rotation_euler = tuple(
                    math.radians(mix(lambda key: key["rotation"][n])) for n in range(3)
                )
                ob.keyframe_insert("location", frame=f + 1)
                ob.keyframe_insert("rotation_euler", frame=f + 1)
            if "spin" in spec:
                ob.rotation_euler.z = z_angle + math.radians(spec["spin"]) * f / (
                    job["frames"] - 1
                )
                ob.keyframe_insert("rotation_euler", frame=f + 1)
            if "drop" in spec:
                contact = spec["drop"]["floor"] + spec["size"][2] / 2
                ob.location.z = contact + drop_at(
                    spec["position"][2] - contact,
                    f / job["fps"],
                    spec["drop"]["restitution"],
                )
                ob.keyframe_insert("location", frame=f + 1)

    for spec in job["lights"]:
        light = bpy.data.lights.new(spec["id"], "AREA")
        light.energy, light.size, light.color = (
            spec["power"],
            spec["size"],
            spec["color"],
        )
        ob = link(spec["id"], light)
        ob.location = spec["position"]
        ob.rotation_euler = (
            (Vector(spec["target"]) - ob.location).to_track_quat("-Z", "Y").to_euler()
        )

        if "motion" in spec:
            for f in range(job["frames"]):
                mix = interpolate(spec["motion"], f)
                light.energy = mix(lambda key: key["power"])
                light.color = tuple(mix(lambda key: key["color"][n]) for n in range(3))
                light.keyframe_insert("energy", frame=f + 1)
                light.keyframe_insert("color", frame=f + 1)

    lens = bpy.data.cameras.new("camera")
    cam = scene.camera = link("camera", lens)
    cam.rotation_mode = "QUATERNION"
    lens.dof.use_dof = True
    lens.dof.aperture_fstop = job["camera"]["fstop"]
    poses = []
    previous = None
    for f in range(job["frames"]):
        pose = camera_at(job["camera"]["keys"], f, job["camera"].get("interpolation", "ease"))
        poses.append(pose)
        cam.location = pose["origin"]
        orientation = (Vector(pose["target"]) - cam.location).to_track_quat("-Z", "Y")
        orientation = orientation @ Quaternion((0, 0, 1), math.radians(pose["roll"]))
        if previous is not None and previous.dot(orientation) < 0:
            orientation.negate()
        previous = orientation
        cam.rotation_quaternion = orientation
        lens.lens = pose["lens"]
        lens.dof.focus_distance = pose["focus"]
        cam.keyframe_insert("location", frame=f + 1)
        cam.keyframe_insert("rotation_quaternion", frame=f + 1)
        lens.keyframe_insert("lens", frame=f + 1)
        lens.keyframe_insert("dof.focus_distance", frame=f + 1)
    scene.frame_set(1)
    return scene, poses


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("request", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--samples", type=int, default=8)
    parser.add_argument("--frames", type=int, nargs="+")
    parser.add_argument("--passes", action="store_true")
    args = parser.parse_args()
    integer(args.samples, 1, 1024, "samples")
    check(args.request.stat().st_size <= 8 * 1024**2, "request size")
    source = args.request.read_bytes()
    job = json.loads(source)
    validate(job)
    frames = args.frames if args.frames is not None else list(range(job["frames"]))
    check(len(set(frames)) == len(frames), "duplicate frame")
    for f in frames:
        integer(f, 0, job["frames"] - 1, "output frame")
    output = args.output.resolve()
    output.mkdir(mode=0o700, exist_ok=False)
    import bpy

    check(bpy.app.version[:2] == (4, 5), "Blender version, expected 4.5 LTS")
    scene, poses = build(job, args.samples)
    blend = output / "scene.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(blend), check_existing=False)
    check(blend.is_file(), "scene output")
    files = [blend]
    for f in frames:
        scene.frame_set(f + 1)
        png = output / f"frame-{f:05}.png"
        scene.render.image_settings.color_depth = "8"
        scene.render.filepath = str(png)
        bpy.ops.render.render(write_still=True)
        files.append(png)
        if args.passes:
            exr = png.with_suffix(".exr")
            scene.render.image_settings.file_format = "OPEN_EXR_MULTILAYER"
            bpy.data.images["Render Result"].save_render(str(exr), scene=scene)
            scene.render.image_settings.file_format = "PNG"
            files.append(exr)
    receipt = {
        "version": 1,
        "blender": bpy.app.version_string,
        "samples": args.samples,
        "source_sha256": sha256(source).hexdigest(),
        "frames": frames,
        "camera": poses,
        "masks": {obj["id"]: i for i, obj in enumerate(job["objects"], 1)},
        "files": {p.name: sha256(p.read_bytes()).hexdigest() for p in files},
    }
    (output / "receipt.json").write_text(
        json.dumps(receipt, indent=2) + "\n", encoding="utf-8"
    )


if __name__ == "__main__":
    main()
