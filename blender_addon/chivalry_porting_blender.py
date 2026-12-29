bl_info = {
    "name": "ChivalryPorting — glTF & PBR Importer",
    "author": "Gabriel Michelucci",
    "version": (1, 0, 0),
    "blender": (4, 2, 0),
    "location": "View3D > Sidebar (N) > ChivalryPorting",
    "description": "Import Chivalry 2 glTF meshes exported locally via ChivalryPorting and auto-wire PBR textures (_C/_N/_ARM/_U).",
    "category": "Import-Export",
}

import json
import os
import re
import bpy
from bpy.props import BoolProperty, StringProperty
from bpy.types import Operator, Panel, PropertyGroup


def find_matching_textures(gltf_path):
    """Find UModel-exported sibling PBR textures matching a mesh stem or folder."""
    folder = os.path.dirname(gltf_path)
    stem = os.path.splitext(os.path.basename(gltf_path))[0]
    core = re.sub(r"^(?:SKM|SK|SM)_", "", stem, flags=re.IGNORECASE)
    tokens = [t.lower() for t in core.split("_") if len(t) > 2]

    candidates = []
    if os.path.isdir(folder):
        for fn in os.listdir(folder):
            if fn.lower().endswith((".png", ".tga", ".dds")):
                candidates.append(os.path.join(folder, fn))

    def best_for(suffixes):
        matches = []
        for p in candidates:
            base = os.path.splitext(os.path.basename(p))[0]
            if any(base.upper().endswith(s) for s in suffixes):
                score = sum(1 for t in tokens if t in base.lower())
                matches.append((score, p))
        if not matches:
            return None
        matches.sort(key=lambda x: x[0], reverse=True)
        return matches[0][1]

    return {
        "color": best_for(("_C", "_D", "_ALBEDO", "_BASECOLOR")),
        "normal": best_for(("_N", "_NORMAL")),
        "arm": best_for(("_ARM", "_ORM", "_U", "_M")),
    }


def wire_pbr_material(obj, gltf_path):
    tex = find_matching_textures(gltf_path)
    if not any(tex.values()):
        return

    mat_name = f"CP_{os.path.splitext(os.path.basename(gltf_path))[0]}"
    mat = bpy.data.materials.get(mat_name) or bpy.data.materials.new(name=mat_name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (400, 0)
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (80, 0)
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    if tex["color"]:
        img = bpy.data.images.load(tex["color"], check_existing=True)
        img.colorspace_settings.name = "sRGB"
        node = nt.nodes.new("ShaderNodeTexImage")
        node.image = img
        node.location = (-360, 260)
        nt.links.new(node.outputs["Color"], bsdf.inputs["Base Color"])

    if tex["arm"]:
        img = bpy.data.images.load(tex["arm"], check_existing=True)
        img.colorspace_settings.name = "Non-Color"
        node = nt.nodes.new("ShaderNodeTexImage")
        node.image = img
        node.location = (-560, 0)
        sep = nt.nodes.new("ShaderNodeSeparateColor")
        sep.location = (-260, 0)
        nt.links.new(node.outputs["Color"], sep.inputs["Color"])
        # Unreal ARM convention: R=AO, G=Roughness, B=Metallic
        nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
        nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])

    if tex["normal"]:
        img = bpy.data.images.load(tex["normal"], check_existing=True)
        img.colorspace_settings.name = "Non-Color"
        node = nt.nodes.new("ShaderNodeTexImage")
        node.image = img
        node.location = (-680, -280)
        # Flip Green channel (DirectX Unreal -> OpenGL Blender)
        sep = nt.nodes.new("ShaderNodeSeparateColor")
        sep.location = (-440, -280)
        inv = nt.nodes.new("ShaderNodeMath")
        inv.operation = "SUBTRACT"
        inv.inputs[0].default_value = 1.0
        inv.location = (-260, -280)
        comb = nt.nodes.new("ShaderNodeCombineColor")
        comb.location = (-100, -280)
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nmap.location = (60, -280)
        nt.links.new(node.outputs["Color"], sep.inputs["Color"])
        nt.links.new(sep.outputs["Red"], comb.inputs["Red"])
        nt.links.new(sep.outputs["Green"], inv.inputs[1])
        nt.links.new(inv.outputs["Value"], comb.inputs["Green"])
        nt.links.new(sep.outputs["Blue"], comb.inputs["Blue"])
        nt.links.new(comb.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    if obj.type == "MESH":
        if len(obj.data.materials) == 0:
            obj.data.materials.append(mat)
        else:
            obj.data.materials[0] = mat


class ChivalryPortingProps(PropertyGroup):
    export_dir: StringProperty(
        name="Export Folder",
        description="Folder containing ChivalryPorting glTF exports (or export_manifest.json)",
        subtype="DIR_PATH",
        default="",
    )
    wire_pbr: BoolProperty(
        name="Auto-wire PBR (_C/_N/_ARM)",
        description="Automatically connect sibling Color, Normal (DX->GL), and ARM textures",
        default=True,
    )
    reference_collection: BoolProperty(
        name="Put in REF_Chivalry Collection",
        description="Keep imported reference meshes isolated from your game's export collections",
        default=True,
    )


class CHIVALRYPORTING_OT_import_folder(Operator):
    bl_idname = "chivalry_porting.import_folder"
    bl_label = "Import Exported glTF Meshes"
    bl_options = {"REGISTER", "UNDO"}

    def execute(self, context):
        props = context.scene.chivalry_porting
        root = bpy.path.abspath(props.export_dir)
        if not root or not os.path.isdir(root):
            self.report({"ERROR"}, "Select a valid local ChivalryPorting export folder.")
            return {"CANCELLED"}

        gltf_files = []
        manifest_path = os.path.join(root, "export_manifest.json")
        if os.path.isfile(manifest_path):
            try:
                data = json.load(open(manifest_path, "r", encoding="utf-8"))
                for m in data.get("meshes", []):
                    p = m.get("fullPath") or os.path.join(root, m.get("file", ""))
                    if os.path.isfile(p) and p.lower().endswith((".gltf", ".glb")):
                        gltf_files.append(p)
            except Exception:
                pass

        if not gltf_files:
            for cur, _, files in os.walk(root):
                for fn in sorted(files):
                    if fn.lower().endswith((".gltf", ".glb")):
                        gltf_files.append(os.path.join(cur, fn))

        if not gltf_files:
            self.report({"WARNING"}, f"No .gltf/.glb files found under {root}")
            return {"CANCELLED"}

        target_col = None
        if props.reference_collection:
            target_col = bpy.data.collections.get("REF_Chivalry") or bpy.data.collections.new("REF_Chivalry")
            if target_col.name not in context.scene.collection.children:
                context.scene.collection.children.link(target_col)

        imported_count = 0
        for idx, gp in enumerate(gltf_files):
            before = set(bpy.data.objects)
            bpy.ops.import_scene.gltf(filepath=gp)
            new_objs = [o for o in bpy.data.objects if o not in before]
            for obj in new_objs:
                if obj.parent is None:
                    obj.location.x += idx * 2.5
                if target_col is not None:
                    for col in list(obj.users_collection):
                        col.objects.unlink(obj)
                    target_col.objects.link(obj)
                if props.wire_pbr and obj.type == "MESH":
                    wire_pbr_material(obj, gp)
            imported_count += 1

        self.report({"INFO"}, f"Imported {imported_count} glTF asset(s) from {root}")
        return {"FINISHED"}


class CHIVALRYPORTING_PT_panel(Panel):
    bl_label = "ChivalryPorting"
    bl_idname = "CHIVALRYPORTING_PT_panel"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "ChivalryPorting"

    def draw(self, context):
        layout = self.layout
        props = context.scene.chivalry_porting
        layout.prop(props, "export_dir")
        layout.prop(props, "wire_pbr")
        layout.prop(props, "reference_collection")
        layout.operator("chivalry_porting.import_folder", icon="IMPORT")


classes = (ChivalryPortingProps, CHIVALRYPORTING_OT_import_folder, CHIVALRYPORTING_PT_panel)


def register():
    for cls in classes:
        bpy.utils.register_class(cls)
    bpy.types.Scene.chivalry_porting = bpy.props.PointerProperty(type=ChivalryPortingProps)


def unregister():
    del bpy.types.Scene.chivalry_porting
    for cls in reversed(classes):
        bpy.utils.unregister_class(cls)


if __name__ == "__main__":
    register()
