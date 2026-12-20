# Renders the island close-up's pieces from Kenney's CC0 kits, in three looks.
#   Blender -b --factory-startup -P tools/sprites/render.py -- <assets-src> <out-dir> [look ...] [--only key,key]
# Every piece stands on one map tile (1 x 1 Blender units), seen from the island view's 2:1 angle.
import bpy, sys, os, json, math
from mathutils import Vector, Euler
from bpy_extras.object_utils import world_to_camera_view

argv = sys.argv[sys.argv.index('--') + 1:]
SRC, OUT = argv[0], argv[1]
rest = argv[2:]
ONLY = None
if '--only' in rest:
    i = rest.index('--only'); ONLY = set(rest[i + 1].split(',')); rest = rest[:i] + rest[i + 2:]
# --top: straight down, for the world map (a tile is TOP_PX square); otherwise the close-up's 2:1 view
TOP = '--top' in rest
rest = [a for a in rest if a != '--top']
LOOKS = rest or ['dirty', 'good', 'verygood']

SS = 8                                  # sprite pixels per island pixel: sharp up to the deepest zoom on a retina screen
TILE_PX = 30 * SS                       # a tile's diamond is this wide
PPU = TILE_PX / math.sqrt(2)            # pixels per Blender unit, across the screen
W, H = 512, 1024                        # every render; the tile centre sits at (W/2, AY)
AY = 896
TOP_PX = 128                            # top view: one tile is this many pixels square
if TOP: W, H, AY = 384, 384, 192

SUB = 'kenney_city-kit-suburban_20/Models/GLB format/'
COM = 'kenney_city-kit-commercial_2.1/Models/GLB format/'
IND = 'kenney_city-kit-industrial_2.0/Models/GLB format/'
NAT = 'kenney_nature-kit/Models/GLTF format/'
TEX = {'sub': 'kenney_city-kit-suburban_20/Models/Textures/', 'com': 'kenney_city-kit-commercial_2.1/Models/Textures/',
       'ind': 'kenney_city-kit-industrial_2.0/Models/Textures/'}

def srgb(r, g, b):
    f = lambda c: (c / 255) / 12.92 if c / 255 <= 0.04045 else ((c / 255 + 0.055) / 1.055) ** 2.4
    return (f(r), f(g), f(b), 1)

# the looks: how far colours fade and grime over, the light, and the nature kit's colours
LOOK = {
    'dirty':    dict(sat=0.55, val=0.86, grime=srgb(110, 96, 72), mix=0.3, sun=3.2, sky=srgb(160, 150, 126),
                     leaf=srgb(184, 166, 98), leaf2=srgb(150, 140, 84), crop=srgb(176, 150, 86), dirt=srgb(128, 100, 70)),
    'good':     dict(sat=1.0, val=1.0, grime=None, mix=0, sun=3.4, sky=srgb(196, 212, 230),
                     leaf=srgb(92, 152, 70), leaf2=srgb(66, 124, 62), crop=srgb(214, 186, 92), dirt=srgb(150, 110, 72)),
    'verygood': dict(sat=1.28, val=1.06, grime=None, mix=0, sun=3.8, sky=srgb(214, 228, 240),
                     leaf=srgb(78, 170, 66), leaf2=srgb(52, 140, 64), crop=srgb(232, 196, 84), dirt=srgb(150, 106, 66)),
}
NATURE = {'woodBark': srgb(122, 88, 60), 'woodBarkDark': srgb(98, 72, 52), 'woodInner': srgb(206, 176, 130), 'stone': srgb(150, 150, 144),
          'water': srgb(96, 168, 210), '_defaultMat': srgb(170, 166, 156)}

# what each piece is made of: (file, (x, y, z), turn in degrees, scale, options)
S_SUB, S_COM, S_IND = 0.52, 0.48, 0.5
def P(f, at=(0, 0, 0), turn=0, s=1.0, **o): return dict(f=f, at=at, turn=turn, s=s, **o)

PIECES = {
    'hut-0':   [P(SUB + 'building-type-r.glb', s=0.42, tex='sub/variation-c')],
    'hut-1':   [P(SUB + 'building-type-s.glb', s=0.42, tex='sub/variation-c')],
    'hut-2':   [P(SUB + 'building-type-c.glb', s=0.4, turn=90, tex='sub/variation-c')],
    'house-0': [P(SUB + 'building-type-a.glb', s=S_SUB)],
    'house-1': [P(SUB + 'building-type-f.glb', s=S_SUB, tex='sub/variation-b')],
    'house-2': [P(SUB + 'building-type-k.glb', s=S_SUB, tex='sub/variation-c')],
    'house-3': [P(SUB + 'building-type-m.glb', s=S_SUB, turn=90, tex='sub/variation-b')],
    'house-4': [P(SUB + 'building-type-t.glb', s=S_SUB)],
    'house-5': [P(SUB + 'building-type-i.glb', s=S_SUB, turn=90, tex='sub/variation-c')],
    'tower-0': [P(COM + 'building-a.glb', s=S_COM)],
    'tower-1': [P(COM + 'building-g.glb', s=S_COM, tex='com/variation-b')],
    'tower-2': [P(COM + 'building-skyscraper-a.glb', s=S_COM)],
    'tower-3': [P(COM + 'building-skyscraper-c.glb', s=S_COM, tex='com/variation-b')],
    'tower-4': [P(COM + 'building-skyscraper-e.glb', s=S_COM)],
    'tower-5': [P(COM + 'building-skyscraper-b.glb', s=S_COM, tex='com/variation-a')],
    # more of the kits' buildings, so no street repeats itself
    'house-6': [P(SUB + 'building-type-b.glb', s=S_SUB, tex='sub/variation-b')],
    'house-7': [P(SUB + 'building-type-d.glb', s=S_SUB, turn=90)],
    'house-8': [P(SUB + 'building-type-g.glb', s=S_SUB, tex='sub/variation-c')],
    'house-9': [P(SUB + 'building-type-j.glb', s=S_SUB)],
    'house-10': [P(SUB + 'building-type-l.glb', s=S_SUB, turn=90, tex='sub/variation-b')],
    'house-11': [P(SUB + 'building-type-o.glb', s=S_SUB, tex='sub/variation-c')],
    'tower-6': [P(COM + 'building-b.glb', s=S_COM, tex='com/variation-b')],
    'tower-7': [P(COM + 'building-d.glb', s=S_COM)],
    'tower-8': [P(COM + 'building-f.glb', s=S_COM, tex='com/variation-a')],
    'tower-9': [P(COM + 'building-h.glb', s=S_COM)],
    'tower-10': [P(COM + 'building-i.glb', s=S_COM, tex='com/variation-b')],
    'tower-11': [P(COM + 'building-m.glb', s=S_COM)],
    'tower-12': [P(COM + 'building-n.glb', s=S_COM, tex='com/variation-a')],
    'tower-13': [P(COM + 'building-skyscraper-d.glb', s=S_COM, tex='com/variation-b')],
    'tree-0':  [P(NAT + 'tree_default.glb', s=0.62)],
    'tree-1':  [P(NAT + 'tree_oak.glb', s=0.66)],
    'tree-2':  [P(NAT + 'tree_fat.glb', s=0.64)],
    'tree-3':  [P(NAT + 'tree_detailed.glb', s=0.6, dflt='leaf')],
    'tree-4':  [P(NAT + 'tree_cone.glb', s=0.6)],
    'tree-5':  [P(NAT + 'tree_tall.glb', s=0.6)],
    'tree-6':  [P(NAT + 'tree_plateau.glb', s=0.6)],
    'tree-7':  [P(NAT + 'tree_simple.glb', s=0.62), P(NAT + 'plant_bush.glb', at=(0.26, -0.22, 0), s=0.7)],
    'pine-0':  [P(NAT + 'tree_pineDefaultA.glb', s=0.58)],
    'pine-1':  [P(NAT + 'tree_pineRoundC.glb', s=0.62)],
    'pine-2':  [P(NAT + 'tree_pineTallB_detailed.glb', s=0.56)],
    'palm-0':  [P(NAT + 'tree_palmDetailedTall.glb', s=0.56)],
    'palm-1':  [P(NAT + 'tree_palmBend.glb', s=0.58, turn=120)],
    # street furniture and small things, each well under a tile: the game sets them round the streets
    'lamp':    [P('lamp')],
    'bench':   [P('bench')],
    'parasol': [P(COM + 'detail-parasol-a.glb', s=0.32)],
    'planter': [P(SUB + 'planter.glb', s=0.45)],
    'bush':    [P(NAT + 'plant_bushDetailed.glb', s=0.75)],
    'flowers': [P(NAT + 'flower_redA.glb', at=(-0.08, 0.04, 0), s=0.8), P(NAT + 'flower_yellowB.glb', at=(0.08, -0.06, 0), s=0.8), P(NAT + 'flower_purpleA.glb', at=(0.06, 0.1, 0), s=0.7)],
    'rocks':   [P(NAT + 'rock_smallB.glb', at=(-0.06, 0.04, 0), s=0.7), P(NAT + 'rock_smallFlatA.glb', at=(0.1, -0.06, 0), s=0.7)],
    'stump':   [P(NAT + 'stump_roundDetailed.glb', s=0.6), P(NAT + 'log.glb', at=(0.16, 0.1, 0), s=0.45, turn=30)],
    'grass':   [P(NAT + 'grass_large.glb', s=0.7)],
    'field-0': [P(NAT + 'crops_dirtDoubleRow.glb', s=0.88)] + [P(NAT + 'crops_wheatStageB.glb', at=(x, y, 0), s=0.6, dflt='crop') for x in (-0.24, 0, 0.24) for y in (-0.2, 0.2)],
    'field-1': [P(NAT + 'crops_dirtDoubleRow.glb', s=0.88)] + [P(NAT + 'crops_cornStageD.glb', at=(x, y, 0), s=0.4) for x in (-0.24, 0, 0.24) for y in (-0.2, 0.2)],
    'coalplant': [P(IND + 'building-e.glb', s=0.52, emit='top')],
    'nuclear': [P(IND + 'chimney-large.glb', at=(0.1, 0.12, 0), s=0.55, emit='top'), P('dome', at=(-0.2, -0.2, 0), s=0.2)],
    'port':    [P(IND + 'building-r.glb', at=(-0.12, 0.1, 0), s=0.4), P(IND + 'shipping-container-a.glb', at=(0.22, -0.22, 0), s=0.22, turn=90),
                P(IND + 'shipping-container-b.glb', at=(0.22, -0.22, 0.12), s=0.22, turn=90)],
    'dam':     [P('dam')],
    'tanks':   [P('basin', at=(-0.18, 0.16, 0)), P('basin', at=(0.16, -0.16, 0)), P(IND + 'detail-tank.glb', at=(0.26, 0.26, 0), s=0.35)],
    'cleanwater': [P(IND + 'water-tower.glb', s=0.55)],
    # the clean-up upgrades: a recycling yard (sorting hall + coloured skips), and wastewater filter beds
    'recycling': [P(IND + 'building-b.glb', at=(-0.14, -0.1, 0), s=0.36), P(IND + 'shipping-container-a.glb', at=(0.2, 0.24, 0), s=0.22),
                  P(IND + 'shipping-container-c.glb', at=(0.27, -0.12, 0), s=0.22, turn=90), P(IND + 'shipping-container-b.glb', at=(-0.2, 0.28, 0), s=0.22)],
    'filters':   [P('basin', at=(-0.17, 0.15, 0)), P('basin', at=(0.17, 0.17, 0)), P(IND + 'detail-tank-large.glb', at=(0.1, -0.2, 0), s=0.36)],
    'school':  [P(COM + 'building-e.glb', s=0.5, tex='com/variation-b'), P('flag', at=(0.36, -0.3, 0))],
    'colleges': [P(COM + 'building-k.glb', s=0.44)],
    'university': [P(COM + 'building-j.glb', s=0.44, tex='com/variation-b', dome=True)],
    'clinics': [P(COM + 'building-c.glb', s=0.55, cross=True)],
    'hospitals': [P(COM + 'building-l.glb', s=0.46, cross=True)],
    'solar':   [P(IND + 'solar-panel-landscape-group.glb', at=(-0.15, 0.12, 0), s=0.55), P(IND + 'solar-panel-landscape-group.glb', at=(0.15, -0.15, 0), s=0.55)],
    'turbine': [P(IND + 'windmill.glb', s=0.62, hub='blades', drop='blades')],
    'mine-coal': [P(NAT + 'rock_largeB.glb', at=(-0.06, 0.14, 0), s=0.62, tint=srgb(104, 96, 86)), P('adit', at=(-0.02, -0.12, 0)),
                  P(NAT + 'rock_smallA.glb', at=(0.26, -0.2, 0), s=0.75, tint=srgb(38, 36, 36)), P(NAT + 'rock_smallC.glb', at=(0.28, 0.06, 0), s=0.6, tint=srgb(46, 44, 42))],
    'mine-copper': [P(NAT + 'rock_largeD.glb', at=(-0.08, 0.12, 0), s=0.5, tint=srgb(184, 118, 74)), P(NAT + 'rock_smallB.glb', at=(-0.18, -0.24, 0), s=0.75, tint=srgb(200, 130, 80)),
                    P('headframe', at=(0.24, -0.1, 0))],
    'mine-oil': [P('pumpjack', at=(-0.05, 0, 0)), P(IND + 'detail-tank.glb', at=(0.24, 0.16, 0), s=0.4)],
}
# pieces that get a garden when people live well
GARDEN = {k for k in PIECES if k.split('-')[0] in ('hut', 'house', 'tower', 'school', 'colleges', 'university', 'clinics', 'hospitals', 'tree', 'pine', 'palm')}
GARDEN_AT = [((0.4, -0.38), 'flower_redA.glb'), ((0.42, 0.12), 'plant_bushSmall.glb'), ((-0.12, -0.42), 'flower_yellowA.glb'), ((0.12, -0.44), 'plant_bush.glb')]


def use_gpu(sc):
    """Render on the graphics card when there is one (Metal on a Mac), else the CPU."""
    try:
        pr = bpy.context.preferences.addons['cycles'].preferences
        for kind in ('METAL', 'OPTIX', 'CUDA', 'HIP'):
            try: pr.compute_device_type = kind
            except TypeError: continue
            pr.get_devices()
            gpus = [d for d in pr.devices if d.type != 'CPU']
            if gpus:
                for d in pr.devices: d.use = d.type != 'CPU'
                sc.cycles.device = 'GPU'; return
    except Exception as e: print('gpu:', e)


def reset(look):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'; sc.cycles.samples = 64; sc.cycles.use_denoising = True
    use_gpu(sc)
    sc.render.film_transparent = True
    sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = W, H, 100
    sc.view_settings.view_transform = 'Standard'
    sc.render.image_settings.file_format = 'PNG'; sc.render.image_settings.color_mode = 'RGBA'
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    sc.collection.objects.link(cam); sc.camera = cam
    cam.data.type = 'ORTHO'; cam.data.sensor_fit = 'VERTICAL'; cam.data.clip_end = 100
    if TOP:
        cam.data.ortho_scale = H / TOP_PX; cam.rotation_euler = Euler((0, 0, 0)); cam.location = (0, 0, 30)
    else:
        cam.data.ortho_scale = H / PPU
        cam.rotation_euler = Euler((math.radians(60), 0, math.radians(45)))
        cam.location = cam.rotation_euler.to_matrix() @ Vector((0, 0, 30))
        cam.data.shift_y = (AY - H / 2) / H
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sc.collection.objects.link(sun)
    sun.data.energy = LOOK[look]['sun']; sun.data.angle = math.radians(8)      # one sun for every piece; a soft edge to its contact shadows
    # from the top the sun stands high in the north-west, so every piece casts a short shadow to the south-east
    sun.rotation_euler = (Vector((0.3, -0.36, -1.0)) if TOP else Vector((-0.35, 0.75, -1.0))).to_track_quat('-Z', 'Y').to_euler()
    w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True
    bg = w.node_tree.nodes['Background']; bg.inputs[0].default_value = LOOK[look]['sky']; bg.inputs[1].default_value = 0.9
    bpy.ops.mesh.primitive_plane_add(size=3 if TOP else 1.5); ground = bpy.context.active_object
    ground.is_shadow_catcher = True
    return sc, cam


# The pieces no kit has are made to sit beside Kenney's: the kits' own cool, slightly blue greys and
# flat saturated accents (sampled from their colour maps), the same soft, almost matte finish, and a
# small chamfer on every edge so each catches the same sun the kit pieces do.
KIT = {
    'concrete': srgb(176, 182, 206), 'concrete2': srgb(142, 149, 179), 'steel': srgb(81, 85, 102), 'dark': srgb(56, 56, 61),
    'timber': srgb(176, 96, 65), 'timber2': srgb(159, 106, 82), 'water': srgb(103, 148, 217), 'clear': srgb(118, 176, 226),
    'white': srgb(224, 230, 242), 'red': srgb(207, 83, 79), 'orange': srgb(255, 126, 68), 'yellow': srgb(242, 191, 96),
}
KIT_ROUGH = 0.62
BEVEL = 0.012            # Blender units (a tile is 1): the kits' chamfer at this scale


def mat(name, col, rough=KIT_ROUGH, metal=0.0):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']; b.inputs['Base Color'].default_value = col
    b.inputs['Roughness'].default_value = rough; b.inputs['Metallic'].default_value = metal
    if 'Specular IOR Level' in b.inputs: b.inputs['Specular IOR Level'].default_value = 0.35
    return m


def add_mesh(op, m, bevel=True, **kw):
    """A primitive with its scale applied (so the chamfer is even) and a small bevel on its edges, flat shaded like the kits."""
    getattr(bpy.ops.mesh, op)(**kw); o = bpy.context.active_object; o.data.materials.append(m)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel:
        d = o.dimensions
        b = o.modifiers.new('chamfer', 'BEVEL'); b.width = min(BEVEL, min(x for x in d if x > 0) * 0.3); b.segments = 2
        b.limit_method = 'ANGLE'; b.angle_limit = math.radians(40); b.harden_normals = True
    return o


def make(kind):
    """The few pieces no kit has."""
    made = []
    if kind == 'dome':
        o = add_mesh('primitive_uv_sphere_add', mat('dome', KIT['white'], 0.45), bevel=False, radius=1, segments=32, ring_count=16)
        bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='DESELECT'); bpy.ops.object.mode_set(mode='OBJECT')
        for v in o.data.vertices: v.co.z = max(v.co.z, 0)
        made.append(o)
    elif kind == 'flag':
        made.append(add_mesh('primitive_cylinder_add', mat('pole', KIT['white'], 0.4, 0.6), bevel=False, radius=0.012, depth=0.55, location=(0, 0, 0.275)))
        made.append(add_mesh('primitive_cube_add', mat('flag', KIT['yellow']), bevel=False, size=1, location=(0, -0.07, 0.48), scale=(0.006, 0.14, 0.09)))
    elif kind == 'dam':
        concrete, trim = mat('concrete', KIT['concrete']), mat('trim', KIT['concrete2'])
        made.append(add_mesh('primitive_cube_add', concrete, size=1, location=(0, 0, 0.17), scale=(0.24, 0.86, 0.34)))
        made.append(add_mesh('primitive_cube_add', trim, size=1, location=(0, 0, 0.35), scale=(0.27, 0.88, 0.03)))
        made.append(add_mesh('primitive_cube_add', mat('lake', KIT['water'], 0.12), bevel=False, size=1, location=(-0.26, 0, 0.14), scale=(0.3, 0.86, 0.28)))
        made.append(add_mesh('primitive_cube_add', mat('spill', KIT['white'], 0.2), size=1, location=(0.15, 0, 0.12), scale=(0.08, 0.2, 0.24)))
        for dy in (-0.3, 0.3): made.append(add_mesh('primitive_cube_add', trim, size=1, location=(0, dy, 0.4), scale=(0.2, 0.12, 0.08)))
    elif kind == 'basin':
        made.append(add_mesh('primitive_cylinder_add', mat('concrete', KIT['concrete']), radius=0.2, depth=0.12, location=(0, 0, 0.06), vertices=40))
        made.append(add_mesh('primitive_cylinder_add', mat('clear', KIT['clear'], 0.08), bevel=False, radius=0.17, depth=0.01, location=(0, 0, 0.115), vertices=40))
        made.append(add_mesh('primitive_cylinder_add', mat('steel', KIT['steel'], 0.5, 0.4), radius=0.012, depth=0.36, location=(0, 0, 0.125), rotation=(0, math.pi / 2, 0)))
    elif kind == 'adit':
        wood = mat('timber', KIT['timber'])
        made.append(add_mesh('primitive_cube_add', mat('dark', srgb(18, 16, 16), 1), bevel=False, size=1, location=(0, 0.02, 0.1), scale=(0.16, 0.04, 0.2)))
        for dx in (-0.1, 0.1): made.append(add_mesh('primitive_cube_add', wood, size=1, location=(dx, -0.01, 0.11), scale=(0.035, 0.035, 0.22)))
        made.append(add_mesh('primitive_cube_add', wood, size=1, location=(0, -0.01, 0.23), scale=(0.25, 0.04, 0.04)))
    elif kind == 'headframe':
        wood = mat('timber', KIT['timber2'])
        for dx, dy in ((-0.08, -0.08), (0.08, -0.08), (-0.08, 0.08), (0.08, 0.08)):
            leg = add_mesh('primitive_cube_add', wood, size=1, location=(dx * 0.7, dy * 0.7, 0.2), scale=(0.025, 0.025, 0.4))
            leg.rotation_euler = (dy * 0.6, -dx * 0.6, 0); made.append(leg)
        for z in (0.12, 0.26): made.append(add_mesh('primitive_cube_add', wood, size=1, location=(0, 0, z), scale=(0.15, 0.15, 0.02)))
        made.append(add_mesh('primitive_cylinder_add', mat('wheel', KIT['red'], 0.5, 0.3), radius=0.06, depth=0.02, location=(0, 0, 0.4), rotation=(math.pi / 2, 0, 0), vertices=24))
        made.append(add_mesh('primitive_cube_add', mat('shed', KIT['concrete2']), size=1, location=(0.14, 0.12, 0.05), scale=(0.12, 0.1, 0.1)))
    elif kind == 'lamp':
        dark = mat('lamppost', KIT['dark'], 0.45, 0.6)
        made.append(add_mesh('primitive_cylinder_add', dark, bevel=False, radius=0.012, depth=0.42, location=(0, 0, 0.21), vertices=12))
        made.append(add_mesh('primitive_cylinder_add', dark, bevel=False, radius=0.024, depth=0.03, location=(0, 0, 0.015), vertices=12))
        arm = add_mesh('primitive_cylinder_add', dark, bevel=False, radius=0.008, depth=0.1, location=(0.04, 0, 0.42), rotation=(0, math.pi / 2, 0), vertices=8); made.append(arm)
        made.append(add_mesh('primitive_cube_add', dark, size=1, location=(0.09, 0, 0.415), scale=(0.06, 0.035, 0.02)))
        glow = mat('lampglass', KIT['white'], 0.3); glow.node_tree.nodes['Principled BSDF'].inputs['Emission Color'].default_value = srgb(255, 236, 190)
        glow.node_tree.nodes['Principled BSDF'].inputs['Emission Strength'].default_value = 1.5
        made.append(add_mesh('primitive_cube_add', glow, bevel=False, size=1, location=(0.09, 0, 0.402), scale=(0.05, 0.028, 0.008)))
    elif kind == 'bench':
        wood, iron = mat('slat', KIT['timber']), mat('iron', KIT['dark'], 0.5, 0.5)
        made.append(add_mesh('primitive_cube_add', wood, size=1, location=(0, 0, 0.07), scale=(0.24, 0.07, 0.015)))
        made.append(add_mesh('primitive_cube_add', wood, size=1, location=(0, 0.035, 0.12), scale=(0.24, 0.012, 0.06)))
        for dx in (-0.1, 0.1): made.append(add_mesh('primitive_cube_add', iron, size=1, location=(dx, 0, 0.035), scale=(0.015, 0.07, 0.07)))
    elif kind == 'pumpjack':
        dark = mat('steel', KIT['steel'], 0.5, 0.4)
        made.append(add_mesh('primitive_cube_add', mat('slab', KIT['concrete2']), size=1, location=(0, 0, 0.02), scale=(0.46, 0.2, 0.04)))
        made.append(add_mesh('primitive_cube_add', mat('weight', KIT['orange']), size=1, location=(-0.17, 0, 0.13), scale=(0.07, 0.12, 0.09)))
        for dx in (-0.07, 0.07):
            leg = add_mesh('primitive_cylinder_add', dark, radius=0.014, depth=0.4, location=(dx / 2, 0, 0.19))
            leg.rotation_euler = (0, -math.atan2(dx, 0.38) * 0.5, 0); made.append(leg)
        made.append(add_mesh('primitive_cube_add', dark, size=1, location=(0.17, 0, 0.08), scale=(0.08, 0.1, 0.1)))
        if TOP: made.append(add_mesh('primitive_cube_add', dark, size=1, location=(0, 0, 0.4), scale=(0.36, 0.035, 0.03)))   # the beam, which the close-up animates
    return made


def load(part, look):
    f = part['f']
    if not f.endswith('.glb'):
        objs = make(f)
    else:
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=os.path.join(SRC, f))
        objs = [o for o in bpy.data.objects if o not in before]
    if part.get('drop') and not TOP:   # from above the blades stay on: they can't spin in a top view
        for o in [o for o in objs if o.name.startswith(part['drop'])]:
            hub_local = o.matrix_world.translation.copy()
            bpy.data.objects.remove(o); objs.remove(o)
    roots = [o for o in objs if o.parent is None or o.parent not in objs]
    holder = bpy.data.objects.new('holder', None); bpy.context.scene.collection.objects.link(holder)
    for o in roots: o.parent = holder
    holder.scale = (part['s'],) * 3
    holder.rotation_euler = (0, 0, math.radians(part['turn']))
    holder.location = part['at']
    bpy.context.view_layer.update()
    if part.get('drop') and not TOP: part['_hub'] = holder.matrix_world @ hub_local
    if part.get('tex'):
        pack, name = part['tex'].split('/')
        img = bpy.data.images.load(os.path.join(SRC, TEX[pack], name + '.png'), check_existing=True)
        for o in objs:
            for sl in getattr(o, 'material_slots', []):
                if sl.material and sl.material.use_nodes:
                    for n in sl.material.node_tree.nodes:
                        if n.type == 'TEX_IMAGE': n.image = img
    nature_colours(objs, look, part.get('dflt'))
    if part.get('tint'):
        for o in objs:
            for sl in getattr(o, 'material_slots', []):
                if sl.material: sl.material = mat('tint', part['tint'], 0.85)
    return holder, [o for o in objs if o.type == 'MESH']


def nature_colours(objs, look, dflt):
    """The nature kit's own colours are turquoise and coral: give its parts natural ones, by look."""
    L = LOOK[look]
    for o in objs:
        for sl in getattr(o, 'material_slots', []):
            m = sl.material
            if not m or not m.use_nodes: continue
            b = m.node_tree.nodes.get('Principled BSDF')
            if not b or b.inputs['Base Color'].is_linked: continue
            n = m.name.split('.')[0]
            if n == '_defaultMat' and dflt: col = L[dflt]
            elif n.startswith('leafs') or n == 'grass': col = L['leaf2'] if 'Dark' in n else L['leaf']
            elif n == 'corn': col = L['crop']
            elif n.startswith('dirt'): col = L['dirt'] if n == 'dirt' else tuple(c * 0.75 for c in L['dirt'][:3]) + (1,)
            else: col = NATURE.get(n)
            if col:
                sl.material = m = m.copy(); m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = col


def grade(look):
    """Fade, darken and grime every colour for dirty; brighten and saturate for very good."""
    L = LOOK[look]
    if L['sat'] == 1 and L['val'] == 1 and not L['mix']: return
    for m in bpy.data.materials:
        if not m.use_nodes: continue
        nt = m.node_tree; b = nt.nodes.get('Principled BSDF')
        if not b: continue
        inp = b.inputs['Base Color']
        if inp.is_linked: src = inp.links[0].from_socket
        else:
            rgb = nt.nodes.new('ShaderNodeRGB'); rgb.outputs[0].default_value = inp.default_value; src = rgb.outputs[0]
        hsv = nt.nodes.new('ShaderNodeHueSaturation')
        hsv.inputs['Saturation'].default_value = L['sat']; hsv.inputs['Value'].default_value = L['val']
        nt.links.new(src, hsv.inputs['Color']); out = hsv.outputs['Color']
        if L['mix']:
            mx = nt.nodes.new('ShaderNodeMix'); mx.data_type = 'RGBA'; mx.blend_type = 'MULTIPLY' if False else 'MIX'
            mx.inputs['Factor'].default_value = L['mix']; mx.inputs[7].default_value = L['grime']
            nt.links.new(out, mx.inputs[6]); out = mx.outputs[2]
        nt.links.new(out, inp)


def top_points(meshes, holder):
    """Chimney tops: the highest bits of the model, one per stack."""
    pts = []
    for o in meshes:
        mw = o.matrix_world
        pts += [mw @ v.co for v in o.data.vertices]
    zmax = max(p.z for p in pts)
    tops = [p for p in pts if p.z > zmax - 0.04]
    groups = []
    for p in tops:
        for g in groups:
            if (g[0] - p).xy.length < 0.12: g.append(p); break
        else: groups.append([p])
    return [sum(g, Vector()) / len(g) for g in groups][:3]


def px(sc, cam, p):
    v = world_to_camera_view(sc, cam, p)
    return [round(v.x * W, 1), round((1 - v.y) * H, 1)]


def render(key, look):
    sc, cam = reset(look)
    meta = {}
    parts = [dict(p) for p in PIECES[key]]
    if look == 'verygood' and key in GARDEN:
        parts += [P(NAT + f, at=(x, y, 0), s=0.7) for (x, y), f in GARDEN_AT[:3 if key.startswith(('tree', 'pine')) else 4]]
    for part in parts:
        holder, meshes = load(part, look)
        if part.get('emit') == 'top':
            tops = top_points(meshes, holder)
            if key == 'nuclear': tops = [sum(tops, Vector()) / len(tops)]
            pts = []
            for q in (px(sc, cam, p) for p in tops):   # one puff per chimney, however its rim was split
                for o in pts:
                    if abs(o[0] - q[0]) + abs(o[1] - q[1]) < 4 * SS: break
                else: pts.append(q)
            meta['emit'] = pts
        if part.get('_hub') is not None: meta['hub'] = px(sc, cam, part['_hub'])
        if part.get('cross') or part.get('dome'):
            zmax = max((o.matrix_world @ v.co).z for o in meshes for v in o.data.vertices)
            if part.get('cross'):
                red = mat('red', KIT['red'], 0.5)
                add_mesh('primitive_cube_add', red, size=1, location=(0, 0, zmax + 0.02), scale=(0.24, 0.07, 0.03))
                add_mesh('primitive_cube_add', red, size=1, location=(0, 0, zmax + 0.02), scale=(0.07, 0.24, 0.03))
            else:
                for o in make('dome'):
                    o.data.materials[0] = mat('gold', KIT['yellow'], 0.3, 0.7); o.scale = (0.14,) * 3; o.location = (0, 0, zmax)
    if key == 'mine-oil' and not TOP: meta['pivot'] = px(sc, cam, Vector((-0.05, 0, 0.4)))
    grade(look)
    os.makedirs(os.path.join(OUT, look), exist_ok=True)
    sc.render.filepath = os.path.join(OUT, look, key + '.png')
    bpy.ops.render.render(write_still=True)
    return meta


metas = {}
for look in LOOKS:
    for key in PIECES:
        if ONLY and key not in ONLY: continue
        metas.setdefault(look, {})[key] = render(key, look)
        print('rendered', look, key, metas[look][key], flush=True)
# a partial run (--only) adds to the pieces earlier partial runs re-rendered, rather than forgetting them
path = os.path.join(OUT, 'meta-' + '-'.join(LOOKS) + ('-part' if ONLY else '') + '.json')
if ONLY and os.path.exists(path):
    old = json.load(open(path))['looks']
    for look, pieces in old.items():
        for k, v in pieces.items(): metas.setdefault(look, {}).setdefault(k, v)
with open(path, 'w') as f:
    json.dump({'ss': TOP_PX / 16 if TOP else SS, 'w': W, 'h': H, 'ax': W / 2, 'ay': AY, 'looks': metas}, f)
