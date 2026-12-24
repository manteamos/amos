"""Lay out the cut pieces of every size in Blender, one collection and one camera per size.

blender --background --factory-startup --python cut.py -- sizes.json output-folder

Writes result.blend, size-0.png, size-1.png ... and result.json. Metres here, mm in the JSON.
"""
import json
import math
import os
import sys

import bpy

MM = 0.001
GAP = 0.05
CLOTH = [(0.16, 0.36, 0.62), (0.13, 0.46, 0.38), (0.72, 0.42, 0.10), (0.55, 0.20, 0.30), (0.36, 0.28, 0.58), (0.25, 0.42, 0.50), (0.48, 0.44, 0.16)]


def material(name, rgb):
    mat = bpy.data.materials.new(name)
    if not mat.node_tree:
        mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    nodes.clear()
    glow, out = nodes.new('ShaderNodeEmission'), nodes.new('ShaderNodeOutputMaterial')
    glow.inputs['Color'].default_value = (*rgb, 1)
    links.new(glow.outputs[0], out.inputs['Surface'])
    mat.diffuse_color = (*rgb, 1)
    return mat


def shape(name, paths, mat, where, z, closed=True, fill=False, line=0.0):
    cu = bpy.data.curves.new(name, 'CURVE')
    cu.dimensions = '2D' if fill else '3D'
    if fill:
        cu.fill_mode, cu.extrude = 'BOTH', 0.0006
    cu.bevel_depth = line
    cu.bevel_resolution = 0
    for path in paths:
        sp = cu.splines.new('POLY')
        sp.points.add(len(path) - 1)
        for p, (x, y) in zip(sp.points, path):
            p.co = (x, y, 0, 1)
        sp.use_cyclic_u = closed
    ob = bpy.data.objects.new(name, cu)
    ob.location.z = z
    cu.materials.append(mat)
    where.objects.link(ob)
    return ob


def text(body, x, y, size, mat, where, parent=None):
    cu = bpy.data.curves.new('Label', 'FONT')
    cu.body, cu.size, cu.align_x, cu.align_y = body, size, 'CENTER', 'CENTER'
    ob = bpy.data.objects.new('Label', cu)
    ob.location = (x, y, 0.004)
    cu.materials.append(mat)
    where.objects.link(ob)
    if parent:
        ob.parent = parent
    return ob


def main():
    source, out = sys.argv[sys.argv.index('--') + 1:][:2]
    out = os.path.abspath(out)
    with open(source, encoding='utf-8') as f:
        data = json.load(f)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    ink, chalk = material('Ink', (0.02, 0.02, 0.03)), material('Sewing line', (0.95, 0.95, 0.95))
    top, cameras, report = 0.0, [], []
    for k, size in enumerate(data['sizes']):
        group = bpy.data.collections.new(f"Size {size['label']}")
        scene.collection.children.link(group)
        cloth = material(f"Cloth {size['label']}", CLOTH[k % len(CLOTH)])
        # Long pieces first, stood on end; short ones stack in columns beside them.
        boxes = []
        for p in size['pieces']:
            turn = [(y * MM, -x * MM) for x, y in p['outline']]
            x0, x1 = min(q[0] for q in turn), max(q[0] for q in turn)
            y0, y1 = min(q[1] for q in turn), max(q[1] for q in turn)
            boxes.append((y1 - y0, x1 - x0, x0, y1, p))
        boxes.sort(key=lambda b: -b[0])
        tall, x, y, column = boxes[0][0], 0.0, 0.0, 0.0
        head = top - 0.12
        for h, w, x0, y1, p in boxes:
            if y > 0 and y + h > tall:
                x, y, column = x + column + GAP, 0.0, 0.0
            wide = max(w, 0.11)  # room for the label under narrow pieces
            dx, dy = x + (wide - w) / 2 - x0, head - y - y1
            put = lambda path: [(py * MM + dx, -px * MM + dy) for px, py in path]
            body = shape(f"{size['label']} {p['name']}", [put(p['outline'])], cloth, group, 0, fill=True)
            for lines, closed in ((p['sew'], True), (p['internals'], False)):
                if lines:
                    shape('Sewing line' if closed else 'Marks', [put(l) for l in lines], chalk, group, 0.002, closed, line=0.0012).parent = body
            if p['notches']:
                marks = [[(a + dx0, b + dy0) for dx0, dy0 in ((-0.005, 0), (0, 0.005), (0.005, 0), (0, -0.005))] for a, b in put(p['notches'])]
                shape('Notches', marks, ink, group, 0.003, fill=True).parent = body
            text(f"{p['name']}\n{size['label']}  x{p['qty']}", x + wide / 2, head - y - h - 0.028, min(0.024, wide / max(6, len(p['name'])) * 1.5), ink, group, body)
            y += h + 0.075
            column = max(column, wide)
        width, height = x + column, tall + 0.2
        text(f"Size {size['label']}", 0.16, top - 0.04, 0.08, ink, group)
        cam = bpy.data.objects.new(f"Camera {size['label']}", bpy.data.cameras.new('Camera'))
        cam.data.type, cam.data.ortho_scale = 'ORTHO', max(width, height) + 0.08
        cam.location = (width / 2, top - height / 2, 3)
        group.objects.link(cam)
        cameras.append((cam, width + 0.08, height + 0.08))
        report.append({'label': size['label'], 'pieces': sum(p['qty'] for p in size['pieces'])})
        top -= height + 0.25

    world = bpy.data.worlds.new('World')
    scene.world = world
    if not world.node_tree:
        world.use_nodes = True
    next(n for n in world.node_tree.nodes if n.type == 'BACKGROUND').inputs[0].default_value = (0.86, 0.87, 0.88, 1)
    scene.render.engine = 'CYCLES'
    scene.cycles.device, scene.cycles.samples, scene.cycles.use_denoising, scene.cycles.max_bounces = 'CPU', 12, False, 0
    scene.view_settings.view_transform = 'Standard'
    for k, (cam, w, h) in enumerate(cameras):
        big = 1500
        scene.render.resolution_x, scene.render.resolution_y = (big, round(big * h / w)) if w > h else (round(big * w / h), big)
        scene.camera = cam
        scene.render.filepath = os.path.join(out, f'size-{k}.png')
        bpy.ops.render.render(write_still=True)
        print(f'CUT {k + 1}/{len(cameras)}', flush=True)
    scene.camera = cameras[0][0]
    for screen in bpy.data.screens:  # open looking down on the first size, in colour
        for area in screen.areas:
            if area.type == 'VIEW_3D':
                area.spaces[0].shading.color_type = 'MATERIAL'
                area.spaces[0].region_3d.view_perspective = 'CAMERA'
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(out, 'result.blend'), compress=True)
    with open(os.path.join(out, 'result.json'), 'w', encoding='utf-8') as f:
        json.dump({'sizes': report, 'blender': bpy.app.version_string}, f)


if __name__ == '__main__':
    main()
