# Game Workshop vetted Blender recipe: build an original low-poly prop from simple parts,
# export it as GLB for Three.js, and render a small preview. Runs in background mode only:
#   blender --background --factory-startup --python blender_prop.py -- spec.json
# The spec is JSON data produced by the authoring agent and validated by the worker; this script
# never executes code from the spec.
import bpy, json, math, sys, os

def log(msg):
    print(f"RECIPE: {msg}", flush=True)

argv = sys.argv[sys.argv.index("--") + 1:]
with open(argv[0], "r", encoding="utf-8") as fh:
    spec = json.load(fh)

out_glb = spec["out_glb"]
out_png = spec.get("out_png")
SHAPES = {"box", "rounded_box", "sphere", "cylinder", "cone", "torus", "capsule"}

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

def material(color, roughness, metallic, emission):
    m = bpy.data.materials.new(name=f"mat_{color}")
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    r, g, b = (int(color[i:i + 2], 16) / 255.0 for i in (1, 3, 5))
    bsdf.inputs["Base Color"].default_value = (r ** 2.2, g ** 2.2, b ** 2.2, 1)
    bsdf.inputs["Roughness"].default_value = max(0.0, min(1.0, roughness))
    bsdf.inputs["Metallic"].default_value = max(0.0, min(1.0, metallic))
    if emission > 0:
        bsdf.inputs["Emission Color"].default_value = (r, g, b, 1)
        bsdf.inputs["Emission Strength"].default_value = min(5.0, emission)
    return m

parts = spec["parts"][:40]
objs = []
for i, p in enumerate(parts):
    shape = p["shape"]
    if shape not in SHAPES:
        raise ValueError(f"unknown shape {shape}")
    sx, sy, sz = [max(0.01, min(20.0, float(v))) for v in p["size"]]  # width, height, depth
    px, py, pz = [max(-50.0, min(50.0, float(v))) for v in p["position"]]
    # Three.js is Y-up; Blender is Z-up. glTF export converts, so build in Blender space.
    loc = (px, -pz, py)
    if shape in ("box", "rounded_box"):
        bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    elif shape == "sphere":
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.5, segments=20, ring_count=12, location=loc)
    elif shape == "cylinder":
        bpy.ops.mesh.primitive_cylinder_add(radius=0.5, depth=1, vertices=20, location=loc)
    elif shape == "cone":
        bpy.ops.mesh.primitive_cone_add(radius1=0.5, depth=1, vertices=20, location=loc)
    elif shape == "torus":
        bpy.ops.mesh.primitive_torus_add(major_radius=0.4, minor_radius=0.1, location=loc)
    elif shape == "capsule":
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.5, segments=20, ring_count=12, location=loc)
    o = bpy.context.active_object
    o.name = f"part_{i}"
    o.scale = (sx, sz, sy)
    rot = p.get("rotation") or [0, 0, 0]
    o.rotation_euler = (math.radians(float(rot[0])), -math.radians(float(rot[2])), math.radians(float(rot[1])))
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    bevel = float(spec.get("bevel") or (0.03 if shape == "rounded_box" else 0))
    if bevel > 0 and shape in ("box", "rounded_box", "cylinder"):
        mod = o.modifiers.new("bevel", "BEVEL")
        mod.width = min(0.1, bevel)
        mod.segments = 3
    if shape in ("sphere", "capsule", "cylinder", "cone", "torus"):
        bpy.ops.object.shade_smooth()
    o.data.materials.append(material(p["color"], float(p.get("roughness", 0.7)), float(p.get("metallic", 0)), float(p.get("emission", 0))))
    objs.append(o)

# Join into one object with its origin at the base centre.
bpy.ops.object.select_all(action="DESELECT")
for o in objs:
    o.select_set(True)
bpy.context.view_layer.objects.active = objs[0]
for o in objs:
    for m in list(o.modifiers):
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.modifier_apply(modifier=m.name)
bpy.context.view_layer.objects.active = objs[0]
bpy.ops.object.join()
prop = bpy.context.active_object
prop.name = spec["name"]
min_z = min((prop.matrix_world @ v.co).z for v in prop.data.vertices)
bpy.context.scene.cursor.location = (0, 0, min_z)
bpy.ops.object.origin_set(type="ORIGIN_CURSOR")
prop.location = (0, 0, 0)

os.makedirs(os.path.dirname(out_glb), exist_ok=True)
bpy.ops.export_scene.gltf(filepath=out_glb, export_format="GLB", use_selection=True, export_apply=True)
log(f"exported {out_glb}")

if out_png:
    dims = prop.dimensions
    size = max(dims.x, dims.y, dims.z, 0.5)
    bpy.ops.object.camera_add(location=(size * 1.6, -size * 1.9, size * 1.3))
    cam = bpy.context.active_object
    direction = prop.location.copy()
    direction.z += dims.z * 0.45
    cam.rotation_euler = (cam.location - direction).to_track_quat("Z", "Y").to_euler()
    scene.camera = cam
    bpy.ops.object.light_add(type="SUN", location=(3, -3, 6))
    bpy.context.active_object.data.energy = 4
    world = bpy.data.worlds.new("w")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.75, 0.88, 1.0, 1)
    world.node_tree.nodes["Background"].inputs[1].default_value = 0.9
    scene.world = world
    scene.render.engine = "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items] else "BLENDER_EEVEE"
    scene.render.resolution_x = 512
    scene.render.resolution_y = 384
    scene.render.filepath = out_png
    try:
        bpy.ops.render.render(write_still=True)
        log(f"rendered {out_png}")
    except Exception as exc:  # a preview is optional
        log(f"preview failed: {exc}")
