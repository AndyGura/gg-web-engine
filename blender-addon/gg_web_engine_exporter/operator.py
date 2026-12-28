import os

import bpy
from bpy.props import BoolProperty, EnumProperty, FloatProperty, StringProperty
from bpy.types import Operator
from bpy_extras.io_utils import ExportHelper

from .exporter import export_glb_meta

# "As exported" keeps what Blender's glTF exporter wrote; a material's own `gg_<setting>`
# custom property wins over any of these (see exporter.MATERIAL_SETTINGS).
_KEEP = ("KEEP", "As Exported", "Leave it as Blender's glTF exporter writes it")
_WRAPS = [
    _KEEP,
    ("clamp", "Clamp", "Clamp to the edge"),
    ("repeat", "Repeat", "Repeat"),
    ("mirror", "Mirror", "Mirrored repeat"),
]


def _kept(value):
    return None if value == "KEEP" else value


class GG_OT_export_scene(Operator, ExportHelper):
    """Export the current scene to a format @gg-web-engine/core's loader can read"""

    bl_idname = "export_scene.gg_web_engine"
    bl_label = "Export GG Web Engine Scene"
    bl_options = {"PRESET"}

    filename_ext = ".glb"
    filter_glob: StringProperty(default="*.glb", options={"HIDDEN"})

    # Only one format exists today. This is an EnumProperty rather than a single
    # code path so a future "Level JSON" format (see exporter.py's module
    # docstring) is one more item here plus a dispatch branch in execute() below,
    # not a rework of the operator/UI.
    export_format: EnumProperty(
        name="Format",
        description="Target format for the exported scene",
        items=[
            (
                "GLB_META",
                "GLB + .meta",
                "Binary glTF (.glb) with a JSON sidecar (.meta) carrying rigid bodies, "
                "empties and curves - read by Gg3dLoader.loadGgGlb",
            ),
        ],
        default="GLB_META",
    )
    export_materials: BoolProperty(
        name="Export Materials",
        description="Include materials/textures in the .glb (uncheck to skip textures entirely, "
        "e.g. for a fast collision/layout-only export)",
        default=True,
    )
    export_copyright: StringProperty(
        name="Copyright",
        description="Copyright string embedded in the .glb (glTF asset.copyright field)",
        default="",
    )

    # Vertex data / content switches - see exporter.export_glb_meta's docstring. Defaults
    # match export_glb_meta's (and export_cli.py's).
    export_texcoords: BoolProperty(
        name="UVs",
        description="Write texture coordinates (UV maps)",
        default=True,
    )
    export_normals: BoolProperty(
        name="Normals",
        description="Write vertex normals. Unchecked also drops tangents and stops splitting "
        "vertices by normal (fewer vertices) - for meshes rendered unlit",
        default=True,
    )
    export_tangents: BoolProperty(
        name="Tangents",
        description="Write vertex tangents (needed by normal maps; requires Normals, UVs and a UV map)",
        default=True,
    )
    export_vertex_color: EnumProperty(
        name="Vertex Colors",
        description="Which color attributes to write as COLOR_n",
        items=[
            ("MATERIAL", "Material", "The glTF exporter's default: colors the materials use"),
            ("ACTIVE", "Active", "The active color attribute"),
            ("NONE", "None", "No vertex colors"),
        ],
        default="MATERIAL",
    )
    export_lights: BoolProperty(
        name="Lights",
        description="Write lights (KHR_lights_punctual)",
        default=True,
    )

    # Material settings for every material - see exporter.export_glb_meta's docstring.
    material_unlit: EnumProperty(
        name="Shading",
        description="Draw materials with or without lighting (KHR_materials_unlit)",
        items=[_KEEP, ("UNLIT", "Unlit", "No lighting: three.js loads MeshBasicMaterial"), ("LIT", "Lit", "Lit (PBR)")],
        default="KEEP",
    )
    material_alpha_mode: EnumProperty(
        name="Alpha",
        description="How materials use alpha",
        items=[
            _KEEP,
            ("opaque", "Opaque", "Ignore alpha"),
            ("cutout", "Cutout", "Draw only where alpha reaches the cutoff (glTF MASK)"),
            ("blend", "Blend", "Blend with what is behind"),
        ],
        default="KEEP",
    )
    material_alpha_cutoff: FloatProperty(
        name="Cutoff",
        description="Alpha a cut-out material is drawn from",
        min=0.0,
        max=1.0,
        default=0.5,
    )
    material_texture_filter: EnumProperty(
        name="Texture Filter",
        description="How textures are sampled",
        items=[
            _KEEP,
            ("nearest", "Nearest", "Nearest texel, no mipmaps (pixel art, original game textures)"),
            ("linear", "Linear", "Linear, no mipmaps"),
            ("linear_mipmap", "Linear Mipmap", "Linear with mipmaps"),
        ],
        default="KEEP",
    )
    material_wrap_s: EnumProperty(name="Wrap U", description="Texture wrap along U", items=_WRAPS, default="KEEP")
    material_wrap_t: EnumProperty(name="Wrap V", description="Texture wrap along V", items=_WRAPS, default="KEEP")
    material_double_sided: EnumProperty(
        name="Sides",
        description="Draw back faces too",
        items=[_KEEP, ("ON", "Double-Sided", "Both sides"), ("OFF", "Single-Sided", "Front faces only")],
        default="KEEP",
    )

    def draw(self, context):
        layout = self.layout
        layout.prop(self, "export_format")
        layout.prop(self, "export_materials")
        layout.prop(self, "export_copyright")
        col = layout.column(heading="Include")
        col.prop(self, "export_texcoords")
        col.prop(self, "export_normals")
        sub = col.column()
        sub.active = self.export_normals and self.export_texcoords
        sub.prop(self, "export_tangents")
        col.prop(self, "export_lights")
        layout.prop(self, "export_vertex_color")
        col = layout.column(heading="Materials")
        col.active = self.export_materials
        col.prop(self, "material_unlit")
        col.prop(self, "material_alpha_mode")
        sub = col.column()
        sub.active = self.material_alpha_mode == "cutout"
        sub.prop(self, "material_alpha_cutoff")
        col.prop(self, "material_texture_filter")
        col.prop(self, "material_wrap_s")
        col.prop(self, "material_wrap_t")
        col.prop(self, "material_double_sided")

    def execute(self, context):
        filepath = os.path.splitext(self.filepath)[0]
        try:
            if self.export_format == "GLB_META":
                export_glb_meta(
                    filepath,
                    export_materials=self.export_materials,
                    copyright=self.export_copyright,
                    export_texcoords=self.export_texcoords,
                    export_normals=self.export_normals,
                    export_tangents=self.export_tangents,
                    export_vertex_color=self.export_vertex_color,
                    export_lights=self.export_lights,
                    material_unlit={"UNLIT": True, "LIT": False}.get(self.material_unlit),
                    material_alpha_mode=_kept(self.material_alpha_mode),
                    material_alpha_cutoff=self.material_alpha_cutoff if self.material_alpha_mode == "cutout" else None,
                    material_texture_filter=_kept(self.material_texture_filter),
                    material_wrap_s=_kept(self.material_wrap_s),
                    material_wrap_t=_kept(self.material_wrap_t),
                    material_double_sided={"ON": True, "OFF": False}.get(self.material_double_sided),
                )
            else:
                raise NotImplementedError(f"Unknown export format {self.export_format}")
        except Exception as exc:  # noqa: BLE001 - surfaced to the user via self.report
            self.report({"ERROR"}, str(exc))
            return {"CANCELLED"}
        self.report({"INFO"}, f"Exported GG scene to {filepath}.glb / {filepath}.meta")
        return {"FINISHED"}


def menu_func_export(self, context):
    self.layout.operator(GG_OT_export_scene.bl_idname, text="GG Web Engine (.glb + .meta)")
