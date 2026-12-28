"""GG Web Engine scene export - the actual logic, kept free of any Blender-UI
concerns so it has exactly one home.

This module is imported two ways:
- by `operator.py`, as part of the registered add-on, for interactive export via
  `File > Export > GG Web Engine`;
- by `../scripts/export_cli.py`, standalone (no add-on install needed), for
  headless/CI batch export via `blender --background --python export_cli.py`.

Both entry points call the same functions below. If you need this export logic in
another project, install/vendor this add-on and import it - don't copy this file;
that's exactly the drift this module replaced (see blender-addon/README.md).

## Export formats

Right now there is exactly one export format: a `.glb` (geometry/materials/lights,
via Blender's own glTF exporter) plus a sidecar `.meta` JSON file carrying
everything glTF has no slot for - empties, curves/splines, and rigid body physics
shapes - consumed by `Gg3dLoader.loadGgGlb` (`packages/core/src/3d/loader.ts`) and
the `"Glb"` level-JSON class. `collect_scene_metadata()` below is deliberately kept
separate from the glTF-writing half of `export_glb_meta()`: a planned second export
format - serializing a scene directly to a GG level JSON document (see
`gg-engine-level-json`) instead of a GLB+meta sidecar - will reuse this same scene
walk and shape/curve/dummy parsing to build level-JSON entities rather than a
`.meta` sidecar, so avoid folding scene-walking logic into the glTF-specific half.
"""
import json
import os
import struct

import bpy
from rna_prop_ui import rna_idprop_value_to_python

# Bumped whenever the .meta JSON shape changes in a way old readers can't ignore.
# `Gg3dLoader`/`GgMeta` on the JS side can check this to warn on stale/future
# exports instead of silently misreading them.
#
# 2: `body.dynamic` (boolean) replaced by `body.bodyType` ('dynamic'|'static'|'kinematic_pos'|
#    'kinematic_vel') - see `get_rigid_body_description`'s own comment on how it's derived from
#    Blender's `type`/`kinematic` rigid body properties. `IPhysicsBody3dComponentLoader
#    .loadFromGgGlb` (`packages/core/src/3d/loaders.ts`) migrates an older `.meta`'s `dynamic`
#    field on the fly, so re-exporting isn't required, but a `.meta` written by this version can no
#    longer be read by a core build that only understands format 1.
GG_META_FORMAT_VERSION = 2


def parse_curve_obj(obj):
    curve = bpy.data.curves[obj.data.name]
    spline = curve.splines[0]
    is_cyclic = spline.use_cyclic_u
    points = [
        {
            "x": p.co.x + obj.location.x,
            "y": p.co.y + obj.location.y,
            "z": p.co.z + obj.location.z,
        }
        for p in spline.points
    ]
    return {
        "name": obj.name,
        "cyclic": is_cyclic,
        "points": points,
        **{x: rna_idprop_value_to_python(obj[x]) for x in obj.keys() if x != "_RNA_UI"},
    }


def parse_dummy_obj(obj):
    obj.rotation_mode = "QUATERNION"
    return {
        "name": obj.name,
        "position": {
            "x": obj.location.x,
            "y": obj.location.y,
            "z": obj.location.z,
        },
        "rotation": {
            "x": obj.rotation_quaternion.x,
            "y": obj.rotation_quaternion.y,
            "z": obj.rotation_quaternion.z,
            "w": obj.rotation_quaternion.w,
        },
        **{x: rna_idprop_value_to_python(obj[x]) for x in obj.keys() if x != "_RNA_UI"},
    }


def get_body_type(body):
    """Maps a Blender `RigidBodyObject`'s `type` ('ACTIVE'|'PASSIVE') + `kinematic` checkbox to
    this engine's `BodyType` ('dynamic'|'static'|'kinematic_pos'|'kinematic_vel' - see
    `packages/core/src/base/models/body-options.ts`).

    `kinematic` ("Animated" in the Physics panel) is only meaningful - and only exposed by
    Blender - on an `ACTIVE` body: checking it turns an otherwise-dynamic body into one driven
    entirely by its own keyframes/animation instead of forces, which is exactly `kinematic_pos`'s
    definition (a position-driven body Bullet still lets push/wake dynamic bodies it moves into).
    A `PASSIVE` body has no such checkbox - Blender lets you keyframe a Passive object's transform
    freely with no separate flag needed, since it was never being simulated in the first place -
    so there's no reliable, introspectable signal here to distinguish "genuinely static" from
    "Passive but animated" the way `kinematic` does for Active; every Passive body exports as
    plain `static` regardless.

    `kinematic_vel` (velocity-driven, as opposed to keyframe/position-driven) has no Blender
    authoring-time concept at all - it only makes sense for a body an app drives at runtime by
    setting `linearVelocity`/`angularVelocity` directly (e.g. a rotating platform) - so this
    exporter never produces it.
    """
    if body.type != "ACTIVE":
        return "static"
    if getattr(body, "kinematic", False):
        return "kinematic_pos"
    return "dynamic"


def get_rigid_body_description(obj, export_body_parameters=True):
    body = obj.rigid_body
    obj.rotation_mode = "QUATERNION"
    meta = {
        "name": obj.name,
        "position": {
            "x": obj.location.x,
            "y": obj.location.y,
            "z": obj.location.z,
        },
        # FIXME relative rotation
        "rotation": {
            "x": obj.rotation_quaternion.x,
            "y": obj.rotation_quaternion.y,
            "z": obj.rotation_quaternion.z,
            "w": obj.rotation_quaternion.w,
        },
        "shape": {
            "shape": body.collision_shape,
        },
    }
    if export_body_parameters:
        meta["body"] = {
            "bodyType": get_body_type(body),
            "mass": body.mass,
            "restitution": body.restitution,
            "friction": body.friction,
        }
    parent = obj.parent
    while parent:
        meta["position"]["x"] -= parent.location.x
        meta["position"]["y"] -= parent.location.y
        meta["position"]["z"] -= parent.location.z
        parent = parent.parent
    meta["position"]["x"] = round(meta["position"]["x"], 6)
    meta["position"]["y"] = round(meta["position"]["y"], 6)
    meta["position"]["z"] = round(meta["position"]["z"], 6)
    if meta["shape"]["shape"] == "SPHERE":
        meta["shape"]["radius"] = max(obj.dimensions.x, obj.dimensions.y, obj.dimensions.z) / 2
    elif meta["shape"]["shape"] == "BOX":
        meta["shape"]["dimensions"] = {"x": obj.dimensions.x, "y": obj.dimensions.y, "z": obj.dimensions.z}
    elif meta["shape"]["shape"] in ["CONE", "CYLINDER"]:
        meta["shape"]["radius"] = max(obj.dimensions.x, obj.dimensions.y) / 2
        meta["shape"]["height"] = obj.dimensions.z
    elif meta["shape"]["shape"] == "CAPSULE":
        meta["shape"]["radius"] = max(obj.dimensions.x, obj.dimensions.y) / 2
        meta["shape"]["centersDistance"] = obj.dimensions.z - max(obj.dimensions.x, obj.dimensions.y)
    elif meta["shape"]["shape"] == "CONVEX_HULL":
        meta["shape"]["vertices"] = [{"x": v.co.x, "y": v.co.y, "z": v.co.z} for v in obj.data.vertices]
    elif meta["shape"]["shape"] == "MESH":
        meta["shape"]["vertices"] = [{"x": v.co.x, "y": v.co.y, "z": v.co.z} for v in obj.data.vertices]
        import bmesh

        bm = bmesh.new()
        bm.from_mesh(obj.data)
        bmesh.ops.triangulate(bm, faces=bm.faces[:])
        meta["shape"]["faces"] = [[v.index for v in f.verts] for f in bm.faces]
        bm.free()
    elif meta["shape"]["shape"] == "COMPOUND":
        meta["shape"]["children"] = [
            get_rigid_body_description(sub_obj, export_body_parameters=False)
            for sub_obj in bpy.context.scene.objects
            if sub_obj.rigid_body is not None and sub_obj.parent == obj
        ]
    else:
        raise NotImplementedError(f"GG does not support exporting rigid body {meta['shape']['shape']} shape")
    return meta


def collect_scene_metadata():
    """Walk `bpy.context.scene.objects` and return the format-agnostic dict of
    curves/dummies/rigid bodies described in this module's docstring. Also drives
    which objects get selected for the glTF export in `export_glb_meta` below, so
    call this before touching `obj.select_set`.
    """
    metadata = {"formatVersion": GG_META_FORMAT_VERSION, "curves": [], "dummies": [], "rigidBodies": []}
    for obj in bpy.data.objects:
        if obj.type == "CURVE":
            metadata["curves"].append(parse_curve_obj(obj))
        elif obj.type == "EMPTY":
            metadata["dummies"].append(parse_dummy_obj(obj))
    for obj in bpy.context.scene.objects:
        if obj.rigid_body is None:
            continue
        parent_body = obj.parent.rigid_body if obj.parent else None
        if parent_body is not None and parent_body.collision_shape == "COMPOUND":
            continue  # exported as a child of the COMPOUND shape instead
        metadata["rigidBodies"].append(get_rigid_body_description(obj))
    return metadata


# `export_vertex_color` values accepted by `export_glb_meta` (Blender's glTF exporter's own
# `export_vertex_color` enum, Blender 4.2+).
VERTEX_COLOR_MODES = ("MATERIAL", "ACTIVE", "NONE")


# --- Material settings written into the .glb after Blender's glTF export ---------------------------
#
# Blender's glTF exporter writes these only for node trees of particular shapes (unlit: a color fed
# straight into the output; MASK: an alpha clip pattern), never writes a minFilter without mipmaps
# ("Closest" interpolation gives NEAREST_MIPMAP_NEAREST) nor a different wrap per axis, and writes
# Base Color as the linear socket value (an MTL `Kd` imported unconverted reaches the file too
# bright). So `export_glb_meta` patches them into the .glb's JSON after the export, from material
# custom properties (`gg_<setting>`) and export-wide keyword arguments (`material_<setting>`; a
# property on a material wins). Nothing below imports `bpy`: `patch_glb_materials` is a plain
# function of the file's bytes.

# The settings a material custom property can hold, as `gg_<name>`:
# - `unlit` (bool): `KHR_materials_unlit` - drawn with no lighting (three.js: `MeshBasicMaterial`).
#   Drops what unlit leaves meaningless (metallic-roughness, normal, occlusion and emissive
#   textures, emissive factor, every other `KHR_materials_*` extension) and keeps the base color
#   texture; a textured material's color becomes white unless `color` is given.
# - `color` ("rrggbb", sRGB, with or without "#"): the base color factor, converted to the linear
#   values glTF stores (its alpha is kept).
# - `alpha_mode`: "opaque", "cutout" (glTF MASK) or "blend".
# - `alpha_cutoff` (0..1, 1.0 included): the cutout threshold, default 0.5; only with "cutout".
# - `texture_filter`: "nearest" or "linear" (both without mipmaps) or "linear_mipmap".
# - `wrap_s`, `wrap_t`: "clamp", "repeat" or "mirror", per texture axis.
# - `double_sided` (bool).
MATERIAL_SETTINGS = ("unlit", "color", "alpha_mode", "alpha_cutoff", "texture_filter", "wrap_s", "wrap_t", "double_sided")
MATERIAL_PROPERTY_PREFIX = "gg_"
ALPHA_MODES = ("opaque", "cutout", "blend")
# (magFilter, minFilter): NEAREST, LINEAR, LINEAR_MIPMAP_LINEAR
TEXTURE_FILTERS = {"nearest": (9728, 9728), "linear": (9729, 9729), "linear_mipmap": (9729, 9987)}
# CLAMP_TO_EDGE, REPEAT (glTF's default), MIRRORED_REPEAT
TEXTURE_WRAPS = {"clamp": 33071, "repeat": 10497, "mirror": 33648}

_GLB_MAGIC = b"glTF"
_GLB_JSON_CHUNK = b"JSON"


def srgb_to_linear(c):
    """One sRGB channel (0..1) as the linear value glTF stores."""
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


_TRUE_WORDS = ("true", "yes", "on", "1")
_FALSE_WORDS = ("false", "no", "off", "0")


def _normalize_settings(values, describe):
    """`values` (by setting name) without the `None`s, validated and normalized: booleans as bool,
    `color` as linear [r, g, b], `alpha_cutoff` as float. `describe(name)` names a setting in the
    `ValueError` raised for a value it can't use."""
    settings = {k: v for k, v in values.items() if v is not None}

    def fail(name, expected):
        raise ValueError(f"{describe(name)} must be {expected}, got {settings[name]!r}")

    for name in ("unlit", "double_sided"):
        if name in settings:
            value = settings[name]
            if isinstance(value, str):
                # a text custom property: bool("false") would be True
                word = value.strip().lower()
                if word not in _TRUE_WORDS + _FALSE_WORDS:
                    fail(name, f"true or false ({', '.join(_TRUE_WORDS + _FALSE_WORDS)} as text)")
                settings[name] = word in _TRUE_WORDS
            elif isinstance(value, (bool, int, float)):
                settings[name] = bool(value)
            else:
                fail(name, "true or false")
    if "color" in settings:
        value = settings["color"]
        hex_digits = value[1:] if isinstance(value, str) and value.startswith("#") else value
        try:
            if not isinstance(hex_digits, str) or len(hex_digits) != 6:
                raise ValueError()
            settings["color"] = [srgb_to_linear(int(hex_digits[i : i + 2], 16) / 255) for i in (0, 2, 4)]
        except ValueError:
            fail("color", 'an sRGB color "rrggbb"')
    if "alpha_mode" in settings and settings["alpha_mode"] not in ALPHA_MODES:
        fail("alpha_mode", f"one of {ALPHA_MODES}")
    if "alpha_cutoff" in settings:
        try:
            settings["alpha_cutoff"] = float(settings["alpha_cutoff"])
        except (TypeError, ValueError):
            fail("alpha_cutoff", "a number from 0 to 1")
        if not 0 <= settings["alpha_cutoff"] <= 1:
            fail("alpha_cutoff", "a number from 0 to 1")
    if "texture_filter" in settings and settings["texture_filter"] not in TEXTURE_FILTERS:
        fail("texture_filter", f"one of {tuple(TEXTURE_FILTERS)}")
    for name in ("wrap_s", "wrap_t"):
        if name in settings and settings[name] not in TEXTURE_WRAPS:
            fail(name, f"one of {tuple(TEXTURE_WRAPS)}")
    return settings


def resolve_material_settings(material_name, properties, defaults):
    """The settings for one material: `defaults` (the export-wide `material_<setting>` keyword
    arguments, by setting name) overridden by `properties` (the material's own `gg_<setting>`
    custom properties, by setting name), `None` meaning "not set", validated and normalized (see
    `_normalize_settings`). Raises `ValueError` naming the argument or the material's property.
    A boolean setting takes a bool, a number, or text (true / false, yes / no, on / off, 1 / 0)."""
    settings = _normalize_settings(defaults, lambda name: f"material_{name}")
    settings.update(
        _normalize_settings(properties, lambda name: f'material "{material_name}": {MATERIAL_PROPERTY_PREFIX}{name}')
    )
    return settings


def read_glb(data):
    """A .glb's JSON document and the chunks after it, as (type, bytes) pairs kept verbatim."""
    if data[:4] != _GLB_MAGIC:
        raise ValueError("not a binary glTF file")
    json_length, json_type = struct.unpack_from("<I4s", data, 12)
    if json_type != _GLB_JSON_CHUNK:
        raise ValueError("binary glTF file without a JSON chunk first")
    gltf = json.loads(data[20 : 20 + json_length].decode("utf-8"))
    chunks = []
    offset = 20 + json_length
    while offset < len(data):
        length, chunk_type = struct.unpack_from("<I4s", data, offset)
        chunks.append((chunk_type, data[offset + 8 : offset + 8 + length]))
        offset += 8 + length
    return gltf, chunks


def write_glb(gltf, chunks):
    """A .glb of `gltf` and `chunks`, the JSON encoded as Blender's exporter does (compact, ASCII),
    so what the patch didn't change comes out byte for byte as it went in."""
    encoded = json.dumps(gltf, separators=(",", ":"), allow_nan=False).encode("utf-8")
    encoded += b" " * ((4 - len(encoded) % 4) % 4)
    body = struct.pack("<I4s", len(encoded), _GLB_JSON_CHUNK) + encoded
    for chunk_type, chunk in chunks:
        body += struct.pack("<I4s", len(chunk), chunk_type) + chunk
    return _GLB_MAGIC + struct.pack("<II", 2, 12 + len(body)) + body


def _texture_infos(node):
    """Every textureInfo under `node` (a material, or the whole document): a dict with an `index`
    under a key ending in "Texture" (`baseColorTexture`, `normalTexture`, the `KHR_materials_*`
    ones...), at any depth."""
    found = []
    values = node.items() if isinstance(node, dict) else enumerate(node)
    for key, value in values:
        if isinstance(value, dict) and isinstance(key, str) and key.endswith("Texture") and isinstance(value.get("index"), int):
            found.append(value)
        elif isinstance(value, (dict, list)):
            found.extend(_texture_infos(value))
    return found


def _drop_unused(gltf, textures_used_before, samplers_used_before):
    """Removes the textures and samplers that were used before the patch and aren't any more,
    renumbering the references to the others."""
    used = {info["index"] for info in _texture_infos(gltf)}
    textures = gltf.get("textures", [])
    keep = [i for i in range(len(textures)) if i in used or i not in textures_used_before]
    if len(keep) < len(textures):
        renumber = {old: new for new, old in enumerate(keep)}
        gltf["textures"] = [textures[i] for i in keep]
        for info in _texture_infos(gltf):
            info["index"] = renumber[info["index"]]
    samplers = gltf.get("samplers", [])
    used = {t["sampler"] for t in gltf.get("textures", []) if "sampler" in t}
    keep = [i for i in range(len(samplers)) if i in used or i not in samplers_used_before]
    if len(keep) < len(samplers):
        renumber = {old: new for new, old in enumerate(keep)}
        gltf["samplers"] = [samplers[i] for i in keep]
        for texture in gltf.get("textures", []):
            if "sampler" in texture:
                texture["sampler"] = renumber[texture["sampler"]]
    for key in ("textures", "samplers"):
        if key in gltf and not gltf[key]:
            del gltf[key]


def _sampler_key(sampler):
    """What a sampler samples with: its filters and wraps, the glTF default wrap filled in."""
    return (
        sampler.get("magFilter"),
        sampler.get("minFilter"),
        sampler.get("wrapS", TEXTURE_WRAPS["repeat"]),
        sampler.get("wrapT", TEXTURE_WRAPS["repeat"]),
    )


def _patch_material(material, settings):
    """Applies everything but the texture samplers. Returns the `KHR_materials_*` extensions it
    removed."""
    removed = set()
    pbr = material.get("pbrMetallicRoughness")
    if settings.get("unlit"):
        extensions = material.setdefault("extensions", {})
        for name in [n for n in extensions if n.startswith("KHR_materials_") and n != "KHR_materials_unlit"]:
            del extensions[name]
            removed.add(name)
        extensions["KHR_materials_unlit"] = {}
        for key in ("normalTexture", "occlusionTexture", "emissiveTexture", "emissiveFactor"):
            material.pop(key, None)
        pbr = material.setdefault("pbrMetallicRoughness", {})
        pbr.pop("metallicRoughnessTexture", None)
        # the fallback KHR_materials_unlit recommends (and Blender writes) for a viewer without it
        pbr["metallicFactor"] = 0
        pbr["roughnessFactor"] = 0.9
        if "color" not in settings and "baseColorTexture" in pbr:
            alpha = pbr.get("baseColorFactor", [1, 1, 1, 1])[3]
            pbr["baseColorFactor"] = [1, 1, 1, alpha]
    elif settings.get("unlit") is False and "KHR_materials_unlit" in material.get("extensions", {}):
        # Blender writes unlit for some node trees on its own
        del material["extensions"]["KHR_materials_unlit"]
        removed.add("KHR_materials_unlit")
    if "color" in settings:
        pbr = material.setdefault("pbrMetallicRoughness", {})
        alpha = pbr.get("baseColorFactor", [1, 1, 1, 1])[3]
        pbr["baseColorFactor"] = settings["color"] + [alpha]
    mode = settings.get("alpha_mode")
    if mode == "opaque":
        material.pop("alphaMode", None)
        material.pop("alphaCutoff", None)
    elif mode == "blend":
        material["alphaMode"] = "BLEND"
        material.pop("alphaCutoff", None)
    elif mode == "cutout":
        material["alphaMode"] = "MASK"
        material["alphaCutoff"] = settings.get("alpha_cutoff", 0.5)
    elif "alpha_cutoff" in settings and material.get("alphaMode") == "MASK":
        material["alphaCutoff"] = settings["alpha_cutoff"]
    if settings.get("double_sided") is True:
        material["doubleSided"] = True
    elif settings.get("double_sided") is False:
        material.pop("doubleSided", None)
    return removed


def _patch_samplers(gltf, requests):
    """Points every textureInfo in `requests` (pairs of a textureInfo and the sampler key it
    needs) at a texture sampling that way: one sampler per distinct key, the texture itself when
    nothing else uses it otherwise, else an existing texture of the same image and sampler, else a
    copy."""
    textures = gltf.get("textures", [])
    samplers = gltf.setdefault("samplers", [])

    def key_of(texture):
        return _sampler_key(samplers[texture["sampler"]]) if "sampler" in texture else _sampler_key({})

    def sampler_for(key):
        for i, sampler in enumerate(samplers):
            if _sampler_key(sampler) == key:
                return i
        sampler = {}
        for field, value in zip(("magFilter", "minFilter", "wrapS", "wrapT"), key):
            # REPEAT is glTF's default wrap
            if value is not None and not (field.startswith("wrap") and value == TEXTURE_WRAPS["repeat"]):
                sampler[field] = value
        samplers.append(sampler)
        return len(samplers) - 1

    def same_image(a, b):
        return {k: v for k, v in a.items() if k != "sampler"} == {k: v for k, v in b.items() if k != "sampler"}

    requested_ids = {id(info) for info, _ in requests}
    # whether each texture is still wanted as it samples now, by a textureInfo this patch leaves
    kept = set()
    for material in gltf.get("materials", []):
        for info in _texture_infos(material):
            if id(info) not in requested_ids:
                kept.add(info["index"])
    for info, key in requests:
        if key_of(textures[info["index"]]) == key:
            kept.add(info["index"])
    for info, key in requests:
        original = textures[info["index"]]
        if key_of(original) == key:
            continue
        target = None
        for i, texture in enumerate(textures):
            if same_image(texture, original) and key_of(texture) == key:
                target = i
                break
        if target is None and info["index"] not in kept:
            original["sampler"] = sampler_for(key)
            kept.add(info["index"])
            target = info["index"]
        if target is None:
            copy = json.loads(json.dumps(original))
            copy["sampler"] = sampler_for(key)
            textures.append(copy)
            target = len(textures) - 1
        info["index"] = target
    if not samplers:
        del gltf["samplers"]


def patch_glb_materials(glb, material_properties, defaults):
    """The .glb `glb` (bytes) with the material settings applied (see `MATERIAL_SETTINGS`).

    `material_properties` maps a glTF material name (Blender's material name) to its own settings,
    keyed by setting name; `defaults` holds the export-wide ones. `None`, or a setting left out,
    means "as exported". The `gg_<setting>` keys are removed from the materials' `extras` (Blender
    copies custom properties there). Textures and samplers the patch leaves unused are removed (the
    images stay: their bytes are in the binary chunk). Returns `glb` itself, byte for byte, when
    nothing changes; when something does, only the JSON chunk is rewritten. Raises `ValueError` for a
    setting it can't use.
    """
    if not any(v is not None for v in defaults.values()) and not material_properties:
        return glb
    gltf, chunks = read_glb(glb)
    original = json.dumps(gltf, separators=(",", ":"))
    textures_used_before = {info["index"] for info in _texture_infos(gltf)}
    samplers_used_before = {t["sampler"] for t in gltf.get("textures", []) if "sampler" in t}
    removed_extensions = set()
    sampler_requests = []
    for material in gltf.get("materials", []):
        name = material.get("name", "")
        settings = resolve_material_settings(name, material_properties.get(name, {}), defaults)
        extras = material.get("extras")
        if isinstance(extras, dict):
            for setting in MATERIAL_SETTINGS:
                extras.pop(MATERIAL_PROPERTY_PREFIX + setting, None)
            if not extras:
                del material["extras"]
        if not settings:
            continue
        removed_extensions |= _patch_material(material, settings)
        if any(name in settings for name in ("texture_filter", "wrap_s", "wrap_t")):
            for info in _texture_infos(material):
                texture = gltf["textures"][info["index"]]
                sampler = gltf["samplers"][texture["sampler"]] if "sampler" in texture else {}
                mag, min_, wrap_s, wrap_t = _sampler_key(sampler)
                if "texture_filter" in settings:
                    mag, min_ = TEXTURE_FILTERS[settings["texture_filter"]]
                if "wrap_s" in settings:
                    wrap_s = TEXTURE_WRAPS[settings["wrap_s"]]
                if "wrap_t" in settings:
                    wrap_t = TEXTURE_WRAPS[settings["wrap_t"]]
                sampler_requests.append((info, (mag, min_, wrap_s, wrap_t)))
    if sampler_requests:
        _patch_samplers(gltf, sampler_requests)
    # what unlit stopped using (a metallic-roughness texture) and what samplers were replaced by
    _drop_unused(gltf, textures_used_before, samplers_used_before)
    materials = gltf.get("materials", [])
    used = gltf.get("extensionsUsed", [])
    if any("KHR_materials_unlit" in m.get("extensions", {}) for m in materials) and "KHR_materials_unlit" not in used:
        used.append("KHR_materials_unlit")
        if "extensionsUsed" not in gltf:
            # right after "asset", where Blender's exporter puts it
            entries = list(gltf.items())
            gltf.clear()
            for key, value in entries:
                gltf[key] = value
                if key == "asset":
                    gltf["extensionsUsed"] = used
            gltf.setdefault("extensionsUsed", used)
    for name in removed_extensions:
        if not any(name in m.get("extensions", {}) for m in materials):
            for key in ("extensionsUsed", "extensionsRequired"):
                if name in gltf.get(key, []):
                    gltf[key].remove(name)
                    if not gltf[key]:
                        del gltf[key]
    for material in materials:
        if material.get("extensions") == {}:
            del material["extensions"]
    if json.dumps(gltf, separators=(",", ":")) == original:
        return glb
    return write_glb(gltf, chunks)


def used_material_names(objects):
    """The names of the materials in the material slots of `objects` (empty slots skipped)."""
    return {slot.material.name for obj in objects for slot in obj.material_slots if slot.material}


def collect_material_properties():
    """The material settings of every material of the blend file that has any, as
    `{material name: {setting: value}}`, read from its `gg_<setting>` custom properties (see
    `MATERIAL_SETTINGS`). Not validated here: only the materials that reach the .glb are checked."""
    result = {}
    for material in bpy.data.materials:
        keys = set(material.keys())
        properties = {
            setting: rna_idprop_value_to_python(material[MATERIAL_PROPERTY_PREFIX + setting])
            for setting in MATERIAL_SETTINGS
            if MATERIAL_PROPERTY_PREFIX + setting in keys
        }
        if properties:
            result[material.name] = properties
    return result


def export_glb_meta(
    filepath,
    export_materials=True,
    copyright="",
    export_normals=True,
    export_tangents=True,
    export_texcoords=True,
    export_vertex_color="MATERIAL",
    export_lights=True,
    material_unlit=None,
    material_alpha_mode=None,
    material_alpha_cutoff=None,
    material_texture_filter=None,
    material_wrap_s=None,
    material_wrap_t=None,
    material_double_sided=None,
):
    """Export whatever is currently loaded in `bpy.context` as a `.glb` + `.meta`
    pair at `filepath` (no extension - `.glb`/`.meta` are appended). Caller is
    responsible for opening the right `.blend` first (the interactive operator
    doesn't need to - it already has one open; the headless CLI does).

    The keyword options map onto Blender's glTF exporter (`bpy.ops.export_scene.gltf`)
    and only change the `.glb`; the `.meta` sidecar is the same either way. Their
    defaults are this exporter's long-standing output, which is not the same as the
    glTF exporter's own defaults (tangents are on here, off there):

    - `export_materials`: False writes no materials/textures at all (glTF
      `export_materials="NONE"`, which also merges each mesh's per-material
      primitives into one).
    - `copyright`: the glTF `asset.copyright` string.
    - `export_normals`: write the NORMAL attribute. With False, Blender's glTF
      exporter (checked against io_scene_gltf2 5.2) also skips TANGENT whatever
      `export_tangents` says, and no longer splits vertices by normal: a vertex is
      only duplicated where UVs, colors or materials differ, so hard-edged meshes
      get fewer vertices. The loader then gets no normals (three.js's GLTFLoader
      switches such a mesh's lit material to `flatShading`), so use it for meshes
      rendered unlit (e.g. `MeshBasicMaterial`).
    - `export_tangents`: write the TANGENT attribute (only needed by normal maps).
      Only takes effect with `export_normals` and `export_texcoords`, and on
      meshes that have a UV map: tangents follow the UVs, and without TEXCOORD_n
      in the file nothing can use them.
    - `export_texcoords`: write TEXCOORD_n (UV maps). False also turns tangents off.
    - `export_vertex_color`: which color attributes become COLOR_n. "MATERIAL" is
      the glTF exporter's default (the colors a material's node tree reads; with
      its other defaults also the active color of a mesh without material, and the
      remaining color attributes); "ACTIVE" forces the active color attribute;
      "NONE" writes no COLOR_n at all. Passed to the glTF exporter only when it
      isn't "MATERIAL", so the default call stays the same on every Blender version.
    - `export_lights`: write lights (KHR_lights_punctual). Light objects are still
      selected for export either way.
    - `material_unlit`, `material_alpha_mode`, `material_alpha_cutoff`,
      `material_texture_filter`, `material_wrap_s`, `material_wrap_t`,
      `material_double_sided`: material settings for every material (see
      `MATERIAL_SETTINGS` for the values), written into the .glb after Blender's export.
      A material's own `gg_<setting>` custom property wins over these; `None` (the
      default) leaves the setting as Blender exported it. With none of them given and no
      material carrying such a property, the .glb is exactly Blender's.
    """
    if export_vertex_color not in VERTEX_COLOR_MODES:
        raise ValueError(f"export_vertex_color must be one of {VERTEX_COLOR_MODES}, got {export_vertex_color!r}")
    material_defaults = {
        "unlit": material_unlit,
        "alpha_mode": material_alpha_mode,
        "alpha_cutoff": material_alpha_cutoff,
        "texture_filter": material_texture_filter,
        "wrap_s": material_wrap_s,
        "wrap_t": material_wrap_t,
        "double_sided": material_double_sided,
    }
    exported = [obj for obj in bpy.context.scene.objects if obj.type in ["MESH", "LIGHT", "CURVE"]]
    # before the export, which is the slow part. Only the materials of what is exported: one nothing
    # exported uses doesn't reach the .glb, and `patch_glb_materials` checks whatever else does
    resolve_material_settings("(export-wide)", {}, material_defaults)
    material_properties = collect_material_properties() if export_materials else {}
    used = used_material_names(obj for obj in exported if not obj.hide_render)
    for name, properties in material_properties.items():
        if name in used:
            resolve_material_settings(name, properties, material_defaults)
    out_dir = os.path.dirname(filepath)
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)

    metadata = collect_scene_metadata()

    for obj in bpy.context.scene.objects:
        include_in_export = obj in exported
        include_in_glb = not obj.hide_render
        obj.select_set(state=include_in_export and include_in_glb)
        if not include_in_export:
            continue
        for modifier in obj.modifiers:
            bpy.ops.object.modifier_apply(modifier=modifier.name)

    optional_gltf_args = {}
    if export_vertex_color != "MATERIAL":
        optional_gltf_args["export_vertex_color"] = export_vertex_color
    bpy.ops.export_scene.gltf(
        export_format="GLB",
        export_copyright=copyright,
        export_texcoords=export_texcoords,
        export_normals=export_normals,
        export_tangents=export_tangents and export_texcoords,
        export_materials="EXPORT" if export_materials else "NONE",
        export_cameras=False,
        export_lights=export_lights,
        export_extras=True,
        export_yup=False,
        export_apply=False,
        export_animations=False,
        use_selection=True,
        export_skins=False,
        export_morph=False,
        filepath=filepath + ".glb",
        **optional_gltf_args,
    )
    if export_materials:
        with open(filepath + ".glb", "rb") as glb_file:
            glb = glb_file.read()
        patched = patch_glb_materials(glb, material_properties, material_defaults)
        if patched is not glb:
            with open(filepath + ".glb", "wb") as glb_file:
                glb_file.write(patched)
    with open(filepath + ".meta", "w") as outfile:
        json.dump(metadata, outfile)
