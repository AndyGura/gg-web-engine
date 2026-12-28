"""Tests of the material patch `export_glb_meta` applies to the .glb after Blender's glTF export
(`patch_glb_materials` and its helpers in `exporter.py`), without Blender: `bpy` and
`rna_prop_ui` are stubbed so the module imports.

Run from the repo root:  python3 -m unittest discover -s blender-addon/tests -v
"""
import copy
import json
import os
import struct
import sys
import types
import unittest

sys.modules.setdefault("bpy", types.ModuleType("bpy"))
_rna_prop_ui = types.ModuleType("rna_prop_ui")
_rna_prop_ui.rna_idprop_value_to_python = lambda value: value
sys.modules.setdefault("rna_prop_ui", _rna_prop_ui)
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "gg_web_engine_exporter"))

import exporter  # noqa: E402

NEAREST, LINEAR, LINEAR_MIPMAP_LINEAR = 9728, 9729, 9987
CLAMP, REPEAT, MIRROR = 33071, 10497, 33648
NO_OPTIONS = {setting: None for setting in exporter.MATERIAL_SETTINGS if setting != "color"}


def blender_glb(gltf, binary=b"\x01\x02\x03\x04\x05"):
    """A .glb laid out the way Blender's glTF exporter writes one (compact ASCII JSON padded with
    spaces, the binary chunk padded with zeros)."""
    encoded = json.dumps(gltf, separators=(",", ":")).encode()
    encoded += b" " * ((4 - len(encoded) % 4) % 4)
    binary += b"\x00" * ((4 - len(binary) % 4) % 4)
    body = struct.pack("<I4s", len(encoded), b"JSON") + encoded + struct.pack("<I4s", len(binary), b"BIN\x00") + binary
    return b"glTF" + struct.pack("<II", 2, 12 + len(body)) + body


def scene():
    """What Blender writes for three OBJ-imported materials: two sharing one texture, one with a
    flat color, every one PBR with KHR_materials_specular, one sampler."""
    return {
        "asset": {"generator": "Khronos glTF Blender I/O", "version": "2.0"},
        "extensionsUsed": ["KHR_materials_specular"],
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0, "name": "car"}],
        "materials": [
            {
                "name": "body",
                "doubleSided": True,
                "extensions": {"KHR_materials_specular": {"specularFactor": 0.5}},
                "extras": {"gg_unlit": 1, "gg_wrap_s": "clamp", "note": "kept"},
                "pbrMetallicRoughness": {
                    "baseColorTexture": {"index": 0},
                    "baseColorFactor": [0.8, 0.8, 0.8, 1],
                    "metallicRoughnessTexture": {"index": 0},
                    "metallicFactor": 0,
                    "roughnessFactor": 0.5,
                },
                "emissiveFactor": [0.1, 0.1, 0.1],
                "normalTexture": {"index": 0},
            },
            {
                "name": "glass",
                "doubleSided": True,
                "extensions": {"KHR_materials_specular": {"specularFactor": 0.5}},
                "pbrMetallicRoughness": {"baseColorTexture": {"index": 0}, "roughnessFactor": 0.5},
            },
            {
                "name": "strip",
                "doubleSided": True,
                "extensions": {"KHR_materials_specular": {"specularFactor": 0.5}},
                "pbrMetallicRoughness": {"baseColorFactor": [0.784, 0.392, 0.0, 1], "roughnessFactor": 0.5},
            },
        ],
        "meshes": [{"name": "car", "primitives": [{"attributes": {"POSITION": 0}, "material": 0}]}],
        "textures": [{"sampler": 0, "source": 0}],
        "images": [{"bufferView": 1, "mimeType": "image/png", "name": "car"}],
        "accessors": [{"bufferView": 0, "componentType": 5126, "count": 1, "type": "VEC3", "max": [1, 1, 1], "min": [0, 0, 0]}],
        "bufferViews": [{"buffer": 0, "byteLength": 12, "byteOffset": 0}, {"buffer": 0, "byteLength": 4, "byteOffset": 12}],
        "samplers": [{"magFilter": LINEAR, "minFilter": LINEAR_MIPMAP_LINEAR}],
        "buffers": [{"byteLength": 16}],
    }


def patched(gltf, properties=None, **defaults):
    glb = blender_glb(gltf)
    out = exporter.patch_glb_materials(glb, properties or {}, {**NO_OPTIONS, **defaults})
    return exporter.read_glb(out)[0], out, glb


def material(gltf, name):
    return next(m for m in gltf["materials"] if m["name"] == name)


def sampler_of(gltf, texture_info):
    texture = gltf["textures"][texture_info["index"]]
    return gltf["samplers"][texture["sampler"]] if "sampler" in texture else {}


class UnchangedTest(unittest.TestCase):
    def test_returns_the_file_itself_without_any_option(self):
        glb = blender_glb(scene())
        self.assertIs(exporter.patch_glb_materials(glb, {}, NO_OPTIONS), glb)

    def test_returns_the_file_byte_for_byte_when_the_options_change_nothing(self):
        gltf = scene()
        del gltf["materials"][0]["extras"]
        glb = blender_glb(gltf)
        out = exporter.patch_glb_materials(glb, {"glass": {"double_sided": True}}, {**NO_OPTIONS, "texture_filter": "linear_mipmap"})
        self.assertEqual(out, glb)

    def test_reads_and_writes_a_blender_glb_back_byte_for_byte(self):
        glb = blender_glb(scene())
        self.assertEqual(exporter.write_glb(*exporter.read_glb(glb)), glb)

    def test_rewrites_only_the_json_chunk(self):
        gltf, out, glb = patched(scene(), unlit=True)
        json_length = struct.unpack_from("<I", glb, 12)[0]
        new_json_length = struct.unpack_from("<I", out, 12)[0]
        self.assertEqual(out[20 + new_json_length :], glb[20 + json_length :])
        before = scene()
        for key in ("meshes", "accessors", "bufferViews", "images", "buffers", "nodes", "scenes"):
            self.assertEqual(gltf[key], before[key])


class UnlitTest(unittest.TestCase):
    def test_makes_a_material_unlit_and_drops_what_unlit_leaves_meaningless(self):
        gltf, _, _ = patched(scene(), {"body": {"unlit": True}})
        body = material(gltf, "body")
        self.assertEqual(body["extensions"], {"KHR_materials_unlit": {}})
        pbr = body["pbrMetallicRoughness"]
        self.assertEqual(pbr["baseColorTexture"], {"index": 0})
        self.assertNotIn("metallicRoughnessTexture", pbr)
        self.assertEqual((pbr["metallicFactor"], pbr["roughnessFactor"]), (0, 0.9))
        for key in ("emissiveFactor", "normalTexture"):
            self.assertNotIn(key, body)
        # the others keep KHR_materials_specular, so it stays listed
        self.assertEqual(gltf["extensionsUsed"], ["KHR_materials_specular", "KHR_materials_unlit"])
        self.assertIn("KHR_materials_specular", material(gltf, "glass")["extensions"])

    def test_lists_the_extension_right_after_asset_and_drops_specular_once_nothing_uses_it(self):
        gltf = scene()
        del gltf["extensionsUsed"]
        out, _, _ = patched(gltf, unlit=True)
        self.assertEqual(list(out)[:2], ["asset", "extensionsUsed"])
        self.assertEqual(out["extensionsUsed"], ["KHR_materials_unlit"])
        out, _, _ = patched(scene(), unlit=True)
        self.assertEqual(out["extensionsUsed"], ["KHR_materials_unlit"])

    def test_drops_a_texture_unlit_stops_using_and_renumbers_the_others(self):
        g = scene()
        # a roughness map of its own (texture 0), the color texture moved to 1
        g["textures"] = [{"sampler": 0, "source": 0}, {"sampler": 0, "source": 0, "name": "color"}]
        g["materials"][0]["pbrMetallicRoughness"]["baseColorTexture"] = {"index": 1}
        g["materials"][1]["pbrMetallicRoughness"]["baseColorTexture"] = {"index": 1}
        g["materials"][0]["normalTexture"] = {"index": 1}
        gltf, _, _ = patched(g, {"body": {"unlit": True}})
        self.assertEqual(gltf["textures"], [{"sampler": 0, "source": 0, "name": "color"}])
        self.assertEqual(material(gltf, "body")["pbrMetallicRoughness"]["baseColorTexture"], {"index": 0})
        self.assertEqual(material(gltf, "glass")["pbrMetallicRoughness"]["baseColorTexture"], {"index": 0})
        # the image stays: its bytes are in the binary chunk
        self.assertEqual(len(gltf["images"]), 1)

    def test_makes_a_material_blender_wrote_as_unlit_lit_again(self):
        g = scene()
        g["extensionsUsed"] = ["KHR_materials_unlit"]
        for m in g["materials"]:
            m["extensions"] = {"KHR_materials_unlit": {}}
        gltf, _, _ = patched(g, {"glass": {"unlit": True}}, unlit=False)
        self.assertNotIn("extensions", material(gltf, "body"))
        self.assertEqual(material(gltf, "glass")["extensions"], {"KHR_materials_unlit": {}})
        self.assertEqual(gltf["extensionsUsed"], ["KHR_materials_unlit"])
        gltf, _, _ = patched(g, unlit=False)
        self.assertNotIn("extensionsUsed", gltf)

    def test_turns_a_textured_material_white_and_keeps_a_flat_color_as_it_is(self):
        gltf, _, _ = patched(scene(), unlit=True)
        self.assertEqual(material(gltf, "body")["pbrMetallicRoughness"]["baseColorFactor"], [1, 1, 1, 1])
        self.assertEqual(material(gltf, "glass")["pbrMetallicRoughness"]["baseColorFactor"], [1, 1, 1, 1])
        self.assertEqual(material(gltf, "strip")["pbrMetallicRoughness"]["baseColorFactor"], [0.784, 0.392, 0.0, 1])

    def test_removes_its_own_custom_properties_from_extras_and_keeps_the_others(self):
        gltf, _, _ = patched(scene(), {"body": {"unlit": True}})
        self.assertEqual(material(gltf, "body")["extras"], {"note": "kept"})
        g = scene()
        g["materials"][0]["extras"] = {"gg_unlit": 1}
        gltf, _, _ = patched(g, {"body": {"unlit": True}})
        self.assertNotIn("extras", material(gltf, "body"))


class ColorTest(unittest.TestCase):
    def test_converts_an_srgb_color_to_the_linear_values_gltf_stores(self):
        gltf, _, _ = patched(scene(), {"strip": {"color": "c86400"}, "glass": {"color": "#FFFFFF"}}, unlit=True)
        r, g, b, a = material(gltf, "strip")["pbrMetallicRoughness"]["baseColorFactor"]
        # three.js draws a linear 0.578 as sRGB 200 again
        self.assertAlmostEqual(r, 0.5776, places=4)
        self.assertAlmostEqual(g, 0.1274, places=4)
        self.assertEqual((b, a), (0, 1))
        self.assertEqual(material(gltf, "glass")["pbrMetallicRoughness"]["baseColorFactor"], [1, 1, 1, 1])

    def test_gives_a_textured_material_a_color_given_for_it_and_keeps_its_alpha(self):
        g = scene()
        g["materials"][0]["pbrMetallicRoughness"]["baseColorFactor"] = [0.8, 0.8, 0.8, 0.25]
        gltf, _, _ = patched(g, {"body": {"color": "808080", "unlit": True}})
        r, _, _, a = material(gltf, "body")["pbrMetallicRoughness"]["baseColorFactor"]
        self.assertAlmostEqual(r, exporter.srgb_to_linear(128 / 255))
        self.assertEqual(a, 0.25)

    def test_sets_the_color_of_a_lit_material_without_making_it_unlit(self):
        gltf, _, _ = patched(scene(), {"strip": {"color": "ff0000"}})
        strip = material(gltf, "strip")
        self.assertEqual(strip["pbrMetallicRoughness"]["baseColorFactor"], [1, 0, 0, 1])
        self.assertIn("KHR_materials_specular", strip["extensions"])


class AlphaTest(unittest.TestCase):
    def test_writes_each_alpha_mode(self):
        gltf, _, _ = patched(
            scene(),
            {"body": {"alpha_mode": "cutout", "alpha_cutoff": 1.0}, "glass": {"alpha_mode": "blend"}, "strip": {"alpha_mode": "cutout"}},
        )
        self.assertEqual((material(gltf, "body")["alphaMode"], material(gltf, "body")["alphaCutoff"]), ("MASK", 1.0))
        self.assertEqual(material(gltf, "glass")["alphaMode"], "BLEND")
        self.assertNotIn("alphaCutoff", material(gltf, "glass"))
        self.assertEqual(material(gltf, "strip")["alphaCutoff"], 0.5)
        back, _, _ = patched(gltf, alpha_mode="opaque")
        for m in back["materials"]:
            self.assertNotIn("alphaMode", m)
            self.assertNotIn("alphaCutoff", m)

    def test_takes_a_cutoff_alone_for_a_material_exported_as_mask(self):
        g = scene()
        g["materials"][2].update({"alphaMode": "MASK", "alphaCutoff": 0.5})
        gltf, _, _ = patched(g, alpha_cutoff=0.75)
        self.assertEqual(material(gltf, "strip")["alphaCutoff"], 0.75)
        self.assertNotIn("alphaCutoff", material(gltf, "glass"))

    def test_turns_double_sided_off_and_on(self):
        gltf, _, _ = patched(scene(), {"glass": {"double_sided": True}}, double_sided=False)
        self.assertNotIn("doubleSided", material(gltf, "body"))
        self.assertTrue(material(gltf, "glass")["doubleSided"])


class SamplerTest(unittest.TestCase):
    def test_writes_each_filter_without_mipmaps_where_asked(self):
        for name, mag, min_ in (("nearest", NEAREST, NEAREST), ("linear", LINEAR, LINEAR), ("linear_mipmap", LINEAR, LINEAR_MIPMAP_LINEAR)):
            gltf, _, _ = patched(scene(), texture_filter=name)
            sampler = sampler_of(gltf, material(gltf, "body")["pbrMetallicRoughness"]["baseColorTexture"])
            self.assertEqual((sampler.get("magFilter"), sampler.get("minFilter")), (mag, min_), name)

    def test_shares_one_sampler_and_one_texture_between_materials_asking_the_same(self):
        gltf, _, _ = patched(scene(), texture_filter="nearest", wrap_s="clamp", wrap_t="mirror")
        self.assertEqual(len(gltf["textures"]), 1)
        self.assertEqual(gltf["samplers"], [{"magFilter": NEAREST, "minFilter": NEAREST, "wrapS": CLAMP, "wrapT": MIRROR}])
        self.assertEqual(material(gltf, "glass")["pbrMetallicRoughness"]["baseColorTexture"], {"index": 0})

    def test_gives_a_shared_texture_an_entry_per_combination(self):
        gltf, _, _ = patched(scene(), {"body": {"texture_filter": "nearest", "wrap_s": "clamp", "wrap_t": "clamp"}})
        body = material(gltf, "body")
        glass = material(gltf, "glass")
        body_info = body["pbrMetallicRoughness"]["baseColorTexture"]
        glass_info = glass["pbrMetallicRoughness"]["baseColorTexture"]
        self.assertNotEqual(body_info["index"], glass_info["index"])
        self.assertEqual(gltf["textures"][body_info["index"]]["source"], gltf["textures"][glass_info["index"]]["source"])
        self.assertEqual(sampler_of(gltf, body_info), {"magFilter": NEAREST, "minFilter": NEAREST, "wrapS": CLAMP, "wrapT": CLAMP})
        self.assertEqual(sampler_of(gltf, glass_info), {"magFilter": LINEAR, "minFilter": LINEAR_MIPMAP_LINEAR})
        # samplers stay one per combination
        keys = [exporter._sampler_key(s) for s in gltf["samplers"]]
        self.assertEqual(len(keys), len(set(keys)))

    def test_changes_one_axis_and_keeps_the_other_as_exported(self):
        g = scene()
        g["samplers"][0]["wrapT"] = MIRROR
        gltf, _, _ = patched(g, wrap_s="clamp")
        sampler = sampler_of(gltf, material(gltf, "glass")["pbrMetallicRoughness"]["baseColorTexture"])
        self.assertEqual((sampler["wrapS"], sampler["wrapT"], sampler["minFilter"]), (CLAMP, MIRROR, LINEAR_MIPMAP_LINEAR))

    def test_gives_a_texture_without_a_sampler_one(self):
        g = scene()
        del g["textures"][0]["sampler"]
        del g["samplers"]
        gltf, _, _ = patched(g, texture_filter="nearest")
        self.assertEqual(gltf["samplers"], [{"magFilter": NEAREST, "minFilter": NEAREST}])
        self.assertEqual(gltf["textures"][0]["sampler"], 0)


class PrecedenceAndValidationTest(unittest.TestCase):
    def test_a_material_property_wins_over_the_export_wide_option(self):
        gltf, _, _ = patched(scene(), {"glass": {"alpha_mode": "blend", "unlit": False}}, alpha_mode="cutout", unlit=True)
        self.assertEqual(material(gltf, "body")["alphaMode"], "MASK")
        self.assertEqual(material(gltf, "glass")["alphaMode"], "BLEND")
        self.assertNotIn("KHR_materials_unlit", material(gltf, "glass")["extensions"])

    def test_refuses_a_value_it_cannot_use_naming_where_it_came_from(self):
        cases = [
            ({"body": {"alpha_mode": "masked"}}, {}, 'material "body": gg_alpha_mode'),
            ({"body": {"color": "red"}}, {}, 'material "body": gg_color'),
            ({"body": {"color": "12345"}}, {}, "gg_color"),
            ({"body": {"alpha_cutoff": 1.5}}, {}, "gg_alpha_cutoff"),
            ({}, {"texture_filter": "trilinear"}, "material_texture_filter"),
            ({}, {"wrap_t": "edge"}, "material_wrap_t"),
        ]
        for properties, defaults, message in cases:
            with self.assertRaisesRegex(ValueError, message):
                patched(scene(), properties, **defaults)

    def test_reads_a_boolean_given_as_text(self):
        gltf, _, _ = patched(scene(), {"body": {"unlit": "false"}, "glass": {"unlit": "True"}})
        self.assertNotIn("KHR_materials_unlit", material(gltf, "body").get("extensions", {}))
        self.assertIn("KHR_materials_unlit", material(gltf, "glass")["extensions"])
        gltf, _, _ = patched(scene(), {"strip": {"double_sided": "off"}}, double_sided=" Yes ")
        self.assertFalse(material(gltf, "strip").get("doubleSided", False))
        self.assertTrue(material(gltf, "glass")["doubleSided"])
        for value in ("maybe", "", [1]):
            with self.assertRaisesRegex(ValueError, 'material "body": gg_unlit must be true or false'):
                patched(scene(), {"body": {"unlit": value}})

    def test_ignores_the_properties_of_a_material_not_in_the_file(self):
        gltf, _, _ = patched(scene(), {"unused": {"alpha_mode": "masked"}, "glass": {"alpha_mode": "blend"}})
        self.assertEqual(material(gltf, "glass")["alphaMode"], "BLEND")

    def test_names_the_materials_of_the_objects_given(self):
        def obj(*materials):
            slots = [types.SimpleNamespace(material=types.SimpleNamespace(name=m) if m else None) for m in materials]
            return types.SimpleNamespace(material_slots=slots)

        self.assertEqual(exporter.used_material_names([obj("body", None), obj(), obj("glass", "body")]), {"body", "glass"})

    def test_leaves_the_input_document_alone(self):
        g = scene()
        before = copy.deepcopy(g)
        patched(g, unlit=True, texture_filter="nearest")
        self.assertEqual(g, before)


if __name__ == "__main__":
    unittest.main()
