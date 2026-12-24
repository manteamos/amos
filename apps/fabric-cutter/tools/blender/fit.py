"""Sew drafted panels together on a body in Blender and show where the cloth is tight.

blender --background --factory-startup --python fit.py -- fitting.json output-folder

Writes result.blend, front.png, back.png and result.json. Lengths are metres here, mm in the JSON.
Trousers and shirts are symmetrical, so one side is built and mirrored.
"""
import json
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import delaunay_2d_cdt

STEP = 0.022      # cloth mesh spacing
STEPS = 400       # solver steps
SKIN = 0.003      # gap kept between cloth and body
TIGHT = 0.03      # stretch that counts as tight

MM = 0.001


# ---- small geometry helpers -------------------------------------------------

def perimeter(a, b):
    h = ((a - b) / (a + b)) ** 2
    return math.pi * (a + b) * (1 + 3 * h / (10 + math.sqrt(4 - 3 * h)))


def ellipse(girth, ratio):
    """Half-width and half-depth of an ellipse with this girth and depth/width ratio."""
    a = girth / perimeter(1, ratio)
    return a, a * ratio


def quarter(a, b, t):
    """Angle whose arc, from the side of the ellipse towards its front, is the share t of a quarter turn."""
    n, arc = 24, [0.0]
    for i in range(n):
        m = (i + 0.5) / n * math.pi / 2
        arc.append(arc[-1] + math.hypot(a * math.sin(m), b * math.cos(m)))
    want = max(0.0, min(1.0, t)) * arc[-1]
    i = next(i for i in range(n) if arc[i + 1] >= want - 1e-12)
    return (i + (want - arc[i]) / (arc[i + 1] - arc[i])) / n * math.pi / 2


def depth_for(girth, a):
    lo, hi = a * 0.2, a * 5
    for _ in range(40):
        mid = (lo + hi) / 2
        if perimeter(a, mid) < girth:
            lo = mid
        else:
            hi = mid
    return lo


def lerp(a, b, t):
    return a + (b - a) * t


def smooth(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


def table(rows, x):
    """Interpolate rows of (x, value, value...) sorted by x; flat beyond the ends."""
    if x <= rows[0][0]:
        return rows[0][1:]
    for p, q in zip(rows, rows[1:]):
        if x <= q[0]:
            t = (x - p[0]) / (q[0] - p[0])
            return tuple(lerp(i, j, t) for i, j in zip(p[1:], q[1:]))
    return rows[-1][1:]


def length(path):
    return sum(math.dist(p, q) for p, q in zip(path, path[1:]))


def resample(path, n):
    total, out, i, done = length(path), [path[0]], 0, 0.0
    for k in range(1, n):
        want = total * k / n
        while done + math.dist(path[i], path[i + 1]) < want:
            done += math.dist(path[i], path[i + 1])
            i += 1
        t = (want - done) / math.dist(path[i], path[i + 1])
        out.append((lerp(path[i][0], path[i + 1][0], t), lerp(path[i][1], path[i + 1][1], t)))
    return out + [path[-1]]


def span(outline, v):
    """Smallest and largest u where the outline crosses this v."""
    vs, us = [p[1] for p in outline], []
    if min(vs) - 1e-6 <= v <= max(vs) + 1e-6:
        v = min(max(v, min(vs) + 1e-6), max(vs) - 1e-6)
    for p, q in zip(outline, outline[1:] + outline[:1]):
        if (p[1] - v) * (q[1] - v) <= 0 and p[1] != q[1]:
            us.append(lerp(p[0], q[0], (v - p[1]) / (q[1] - p[1])))
    return (min(us), max(us)) if us else None


def inside(outline, p):
    hit = False
    for a, b in zip(outline, outline[1:] + outline[:1]):
        if (a[1] > p[1]) != (b[1] > p[1]) and p[0] < a[0] + (p[1] - a[1]) * (b[0] - a[0]) / (b[1] - a[1]):
            hit = not hit
    return hit


def mirror(path):
    return [(-u, v) for u, v in path]


# ---- body -------------------------------------------------------------------

class Body:
    """Lofted tubes joined into one skin."""

    def __init__(self):
        self.verts, self.faces = [], []

    def tube(self, rings, n=40):
        """rings: (centre, half-width vector, half-depth vector)"""
        start = len(self.verts)
        for c, a, b in rings:
            for i in range(n):
                t = 2 * math.pi * i / n
                self.verts.append(c + a * math.cos(t) + b * math.sin(t))
        for r in range(len(rings) - 1):
            for i in range(n):
                p, q = start + r * n + i, start + r * n + (i + 1) % n
                self.faces.append((p, q, q + n, p + n))
        self.faces.append(tuple(start + i for i in reversed(range(n))))
        self.faces.append(tuple(start + (len(rings) - 1) * n + i for i in range(n)))

    def build(self):
        me = bpy.data.meshes.new('Body')
        me.from_pydata([tuple(v) for v in self.verts], [], self.faces)
        ob = bpy.data.objects.new('Body', me)
        bpy.context.scene.collection.objects.link(ob)
        bpy.context.view_layer.objects.active = ob
        ob.select_set(True)
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.mesh.normals_make_consistent(inside=False)
        bpy.ops.object.mode_set(mode='OBJECT')
        m = ob.modifiers.new('Join', 'REMESH')
        m.mode, m.voxel_size = 'VOXEL', 0.009
        m = ob.modifiers.new('Soften', 'SMOOTH')
        m.factor, m.iterations = 0.5, 4
        solid = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
        ob.modifiers.clear()
        ob.data = solid
        for p in solid.polygons:
            p.use_smooth = True
        return ob


X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))


def add_legs(body, hip_a, hip_girth, z_hip, z_crotch, limits=()):
    """limits: (z, girth) the leg must stay under, from the finished trouser leg."""
    ax = hip_a / 2 - 0.018  # legs apart, so cloth fits between the thighs
    thigh = hip_girth * 0.56
    rows = [(0.02, 0.23), (z_crotch * 0.12, 0.225), (z_crotch * 0.38, 0.345), (z_crotch * 0.56, 0.36), (z_crotch - 0.02, 0.56), (z_hip, 0.56)]
    girths = []
    for z, k in rows:
        g = hip_girth * k
        for lz, lg in limits:
            if abs(z - lz) < 0.16:
                g = min(g, lg * 0.9)
        girths.append((z, g))
    rings = []
    for z, g in girths:
        a = min(ax, g / (2 * math.pi))
        rings.append((Vector((hip_a / 2 + 0.002, 0, z)), X * a, Y * depth_for(g, a)))
    for side in (1, -1):
        body.tube([(Vector((c.x * side, c.y, c.z)), a, b) for c, a, b in rings])
    return thigh


# ---- cloth panels -----------------------------------------------------------

class Cloth:
    def __init__(self):
        self.flat, self.pos, self.faces, self.seams, self.pins, self.shift = [], [], [], [], [], 0.0
        self.sleeve_from = 0

    def panel(self, edges, counts, place):
        """edges: [(name, path)] in loop order. Returns {name: [vertex index...]} including both ends."""
        rim, index = [], {}
        for name, path in edges:
            pts = resample(path, counts[name])
            index[name] = [len(rim) + i for i in range(len(pts))]
            rim += pts[:-1]
        for name in index:
            index[name][-1] %= len(rim)
        n, pts = len(rim), list(rim)
        us, vs = [p[0] for p in rim], [p[1] for p in rim]
        row, v = 0, min(vs) + STEP * 0.5
        while v < max(vs):
            u = min(us) + (STEP / 2 if row % 2 else 0)
            while u < max(us):
                if inside(rim, (u, v)) and min(math.dist((u, v), r) for r in rim) > STEP * 0.6:
                    pts.append((u, v))
                u += STEP
            v += STEP * 0.866
            row += 1
        co, _, faces, orig, _, _ = delaunay_2d_cdt([Vector(p) for p in pts], [(i, (i + 1) % n) for i in range(n)], [], 1, 1e-7)
        base = len(self.flat)
        if len(co) != len(pts) or any(len(o) != 1 for o in orig):
            raise RuntimeError('A panel could not be meshed')
        back = [o[0] for o in orig]
        for u, v in pts:
            self.flat.append((u + self.shift, v))
            self.pos.append(place(u, v))
        self.faces += [tuple(base + back[i] for i in f) for f in faces]
        self.shift += max(us) - min(us) + 1.0
        return {k: [base + i for i in idx] for k, idx in index.items()}

    def sew(self, a, b):
        assert len(a) == len(b)
        self.seams += [(i, j) for i, j in zip(a, b) if i != j]


def count(path):
    return max(2, round(length(path) / STEP))


def trousers(data, body):
    m = {k: v * MM for k, v in data['measures'].items()}
    front, back = data['panels']['FRONT'], data['panels']['BACK']
    rise = m['length'] - m['inseam']
    zw = max(m['length'] + 0.03, rise + 0.8)
    vh, z = rise * 0.7, lambda v: zw - v
    wa, wb = ellipse(m['waist'], 0.78)
    ha, hb = ellipse(m['hip'], 0.72)
    drop = 0.012  # the body's crotch sits a little above the trouser crotch
    rings = [(-0.12, wa * 1.02, wb), (0, wa, wb), (vh, ha, hb), (rise - 0.05, ha * 0.98, hb * 0.86), (rise - drop, ha * 0.9, hb * 0.45)]
    body.tube([(Vector((0, 0, z(v))), X * a, Y * b) for v, a, b in rings])
    knee_v = rise + max(m['inseam'] / 2 - 0.05, m['inseam'] * 0.35)
    thigh = add_legs(body, ha, m['hip'], z(vh), z(rise - drop), [(z(knee_v), m['knee']), (z(m['length']), m['bottom'])])

    ring = data['info']['waistRing'] * MM
    outline = {n: [p for e in e2.values() for p in e[:-1]] for n, e2 in (('F', front), ('B', back))}

    def girth(v):
        return sum(s[1] - s[0] for s in (span(outline['F'], v), span(outline['B'], v)) if s)

    def place(which, side):
        sign, edge = (-1 if which == 'F' else 1), outline[which]

        def at(u, v):
            lo, hi = span(edge, max(v, 1e-4))[0], span(edge, v)[1]
            t = max(0, min(1, (u - lo) / max(hi - lo, 1e-6)))
            # Above the crotch: a quarter of the hips. Below: half of one leg.
            k = smooth(v / vh)
            a, b = lerp(wa, ha, k), lerp(wb, hb, k)
            grow = max(1.0, (ring if v < 0.002 else 2 * girth(min(max(v, 0.01), vh))) / perimeter(a, b))
            ang = quarter(a, b, t)
            hipp = Vector((a * grow * math.cos(ang), sign * b * grow * math.sin(ang), z(v)))
            r = max(girth(max(v, rise * 1.02)) / (2 * math.pi), 0.03)
            ang = t * math.pi
            leg = Vector((max(ha / 2 + r * math.cos(ang), 0.004), sign * r * math.sin(ang), z(v)))
            p = hipp.lerp(leg, smooth((v - vh) / (rise - vh)))
            return Vector((p.x * side, p.y, p.z))
        return at

    cloth, made = Cloth(), {}
    n = {'waist': count(front['waist']), 'crotch': count(front['crotch']), 'inseam': count(front['inseam']), 'hem': count(front['hem']), 'side': count(front['side'])}
    nb = {**n, 'waist': count(back['waist']), 'crotch': count(back['crotch']), 'hem': count(back['hem'])}
    for side in (1, -1):
        f = cloth.panel(list(front.items()), n, place('F', side))
        b = cloth.panel(list(back.items()), nb, place('B', side))
        cloth.sew(f['side'], b['side'])
        cloth.sew(f['inseam'], b['inseam'])
        cloth.pins += f['waist'] + b['waist']
        made[side] = (f, b)
    for i in (0, 1):
        cloth.sew(made[1][i]['crotch'], made[-1][i]['crotch'])

    zones = [
        ('Waist', z(0.05), z(-0.05), m['waist'], ring),
        ('Hip', z(vh + 0.05), z(vh - 0.06), m['hip'], 2 * girth(vh)),
        ('Thigh', z(rise + 0.12), z(rise + 0.02), thigh, girth(rise + 0.04)),
        ('Crotch seam', z(rise + 0.02), z(vh - 0.02), None, None),
    ]
    return cloth, zones, zw


def shirt(data, body):
    m = {k: v * MM for k, v in data['measures'].items()}
    panels, info = data['panels'], data['info']
    zn = max(1.45, m['length'] + 0.08)
    z = lambda v: zn - v
    half, drop, under = info['sp'][0] * MM, info['sp'][1] * MM, info['underarm'] * MM
    ca, cb = ellipse(m['chest'], 0.70)
    wa, wb = ellipse(m['waist'], 0.80)
    ha, hb = ellipse(m['hip'], 0.72)
    nr = m['neck'] / (2 * math.pi)
    vw, vh = under + 0.20, under + 0.40
    crotch = vh + 0.08
    rows = [(-0.09, nr, nr), (-0.004, nr * 1.03, nr), (drop + 0.012, half - 0.022, 0.05), (drop + 0.05, half - 0.03, cb * 0.62),
            (drop + 0.10, half - 0.04, cb * 0.85), (under - 0.03, ca, cb), (vw, wa, wb), (vh, ha, hb), (crotch, ha * 0.97, hb * 0.8)]
    body.tube([(Vector((0, -0.008 if v < drop else 0, z(v))), X * a, Y * b) for v, a, b in rows])
    add_legs(body, ha, m['hip'], z(vh), z(crotch))

    arm = m.get('arm', m['chest'] * 0.33)
    wrist = m.get('wrist', arm * 0.53)
    reach = max(m.get('sleeve', 0), 0.6)
    ang = math.radians(48)
    along, up = Vector((math.cos(ang), 0, -math.sin(ang))), Vector((math.sin(ang), 0, math.cos(ang)))
    ra = arm / (2 * math.pi)
    tip = Vector((half, 0, z(drop)))  # top of the shoulder
    axis = tip - up * (ra + 0.006) - along * 0.02
    limb = [(-0.02, 0.75), (0.02, 0.97), (0.10, 1.0), (0.28, 0.93), (reach * 0.55, 0.78)]
    for side in (1, -1):
        flip = lambda p: Vector((p.x * side, p.y, p.z))
        rings = [(flip(axis + along * s), flip(up) * ra * k, Y * ra * k) for s, k in limb]
        rw = min(wrist / (2 * math.pi), ra * 0.78)
        rings += [(flip(axis + along * s), flip(up) * rw, Y * rw) for s in (reach, reach + 0.03)]
        body.tube(rings, 28)

    def whole(p):
        """Half panel to full outline, starting at the left neck point."""
        r = {k: p[k] for k in ('neck', 'shoulder', 'arm', 'side', 'hem')}
        l = {k: list(reversed(mirror(v))) for k, v in r.items()}
        return [('neck', l['neck'] + r['neck'][1:]), ('shoulderR', r['shoulder']), ('armR', r['arm']), ('sideR', r['side']),
                ('hem', r['hem'] + l['hem'][1:]), ('sideL', l['side']), ('armL', l['arm']), ('shoulderL', l['shoulder'])]

    outlines = {n: [p for _, e in whole(panels[n]) for p in e[:-1]] for n in ('FRONT', 'BACK')}

    def girth(v):
        return sum(s[1] - s[0] for s in (span(outlines[n], v) for n in outlines) if s)

    neck_w = panels['FRONT']['neck'][-1][0]

    def place(name):
        sign, edge = (-1 if name == 'FRONT' else 1), outlines[name]

        def at(u, v):
            s = span(edge, v)
            wide = max((s[1] if s else 0.1), 1e-3)
            q = max(wide, under and panels[name]['side'][0][0]) if v < under else wide
            _, a, b = (0, *table(rows, max(v, under - 0.03)))
            grow = max(1.02, girth(max(v, under + 0.005)) / perimeter(a, b)) if v < m['length'] - 0.07 else 1.1
            t = math.copysign(math.pi / 2 - quarter(a, b, 1 - min(1, abs(u) / q)), u)
            round_ = Vector((a * grow * math.sin(t), sign * b * grow * math.cos(t), z(v)))
            line = max(0, (abs(u) - neck_w)) / (half - neck_w) * drop  # height of the shoulder seam above this point
            deep = max(0, v - line)
            flat = Vector((u, sign * (cb + 0.03) * math.sin(math.pi / 2 * min(1, deep / 0.13)) * math.cos(t * 0.8), z(v) + 0.012))
            return flat.lerp(round_, smooth((deep - 0.03) / max(under - drop - 0.03, 0.05)))
        return at

    cloth = Cloth()
    fe, be = dict(whole(panels['FRONT'])), dict(whole(panels['BACK']))
    n = {k: count(v) for k, v in fe.items()}
    nb = {**{k: count(v) for k, v in be.items()}, **{k: n[k] for k in n if k.startswith(('shoulder', 'side'))}}
    f = cloth.panel(list(fe.items()), n, place('FRONT'))
    b = cloth.panel(list(be.items()), nb, place('BACK'))
    for s in 'RL':
        cloth.sew(f['shoulder' + s], b['shoulder' + s])
        cloth.sew(f['side' + s], b['side' + s])

    zones = [
        ('Chest', z(under + 0.05), z(under - 0.05), m['chest'], girth(under + 0.002)),
        ('Belly', z(vw + 0.05), z(vw - 0.05), m['waist'], girth(vw)),
    ]
    if m['length'] > vh + 0.03:
        zones.append(('Hip', z(vh + 0.05), z(vh - 0.05), m['hip'], girth(vh)))
    if 'SLEEVE' in panels:
        sl = panels['SLEEVE']
        loop = [p for e in sl.values() for p in e[:-1]]
        cap = sl['capFront'][-1][1]
        ns = {'capFront': n['armR'], 'capBack': nb['armR'], 'underFront': count(sl['underFront']), 'underBack': count(sl['underFront']), 'hem': count(sl['hem'])}
        cloth.sleeve_from = len(cloth.flat)
        for side, tag in ((1, 'R'), (-1, 'L')):
            def at(u, v):
                lo, hi = span(loop, max(v, cap + 0.001)) or (-0.1, 0.1)
                t = max(-1, min(1, u / (hi if u > 0 else -lo))) * math.pi
                r = max((hi - lo) / (2 * math.pi), ra * (1 - 0.35 * min(1, v / reach)) + 0.008)
                p = axis + along * (v + 0.02) + up * r * math.cos(t) - Y * r * math.sin(t)
                return Vector((p.x * side, p.y, p.z))
            s = cloth.panel(list(sl.items()), ns, at)
            cloth.sew(s['underFront'], list(reversed(s['underBack'])))
            # Panels run shoulder to underarm on the right, underarm to shoulder on the left.
            fa, ba = f['arm' + tag], b['arm' + tag]
            if tag == 'L':
                fa, ba = fa[::-1], ba[::-1]
            cloth.sew(s['capFront'], fa)
            cloth.sew(s['capBack'][::-1], ba)
        wide = span(loop, cap + 0.002)
        zones.append(('Upper arm', None, None, arm, wide[1] - wide[0]))
    return cloth, zones, zn


# ---- simulation and report --------------------------------------------------

def weld(cloth):
    """One number per finished point: points sewn together share it."""
    group = list(range(len(cloth.flat)))

    def root(i):
        while group[i] != i:
            i = group[i]
        return i
    for a, b in cloth.seams:
        group[root(a)] = root(b)
    number = {}
    return [number.setdefault(root(i), len(number)) for i in range(len(group))]


def batches(pairs):
    """Split constraints into groups that share no point, so each group can be solved at once."""
    used, colour = {}, []
    for a, b in pairs:
        taken = used.setdefault(a, set()) | used.setdefault(b, set())
        c = next(i for i in range(len(taken) + 1) if i not in taken)
        used[a].add(c)
        used[b].add(c)
        colour.append(c)
    colour = np.array(colour)
    return [np.nonzero(colour == c)[0] for c in range(colour.max() + 1)]


def simulate(cloth, body, joined):
    """Position-based cloth: every edge pulls towards its length in the flat pattern, seams already closed.

    Blender's own cloth simulation was tried first; closing the seams often threw the garment off the body.
    """
    tree = BVHTree.FromObject(body, bpy.context.evaluated_depsgraph_get())
    count_, x = max(joined) + 1, np.zeros((max(joined) + 1, 3))
    np.add.at(x, joined, np.array([tuple(p) for p in cloth.pos]))
    x /= np.bincount(joined, minlength=count_)[:, None]

    flat = np.array(cloth.flat)
    rest, sides = {}, {}
    for f in cloth.faces:
        for i in range(3):
            a, b, c = f[i], f[(i + 1) % 3], f[(i + 2) % 3]
            rest[(min(a, b), max(a, b))] = math.dist(flat[a], flat[b])
            sides.setdefault((min(a, b), max(a, b)), []).append(c)
    links = [(joined[a], joined[b], r, 1.0) for (a, b), r in rest.items()]
    # Weak links across each fold line give the cloth a little stiffness.
    links += [(joined[c[0]], joined[c[1]], math.dist(flat[c[0]], flat[c[1]]), 0.04) for c in sides.values() if len(c) == 2]
    links = [l for l in links if l[0] != l[1]]
    ia, ib = np.array([l[0] for l in links]), np.array([l[1] for l in links])
    length_, stiff = np.array([l[2] for l in links]), np.array([l[3] for l in links])
    free = np.ones(count_)
    free[[joined[i] for i in cloth.pins]] = 0
    share = free[ia] + free[ib]
    groups = [g[share[g] > 0] for g in batches(list(zip(ia.tolist(), ib.tolist())))]
    parts = [(ia[g], ib[g], length_[g], stiff[g] / share[g], free[ia[g]][:, None], free[ib[g]][:, None]) for g in groups]

    speed = np.zeros_like(x)
    fall = np.array([0, 0, -0.0002])  # gentle, or the solver would let long pieces sag like rubber
    for step in range(STEPS):
        before = x.copy()
        pull = fall if step < STEPS * 0.6 else fall * 0.1  # settle almost weightless, leaving only real tightness
        x = x + (speed * 0.97 + pull) * free[:, None]
        for _ in range(12):
            for a, b, want, k, fa, fb in parts:
                d = x[a] - x[b]
                now = np.sqrt((d * d).sum(1)) + 1e-9
                d *= ((now - want) / now * k)[:, None]
                x[a] -= d * fa
                x[b] += d * fb
        for i, p in enumerate(x):
            near, normal, _, _ = tree.find_nearest(p, 0.15)
            if near is None:
                continue
            depth = (p[0] - near.x) * normal.x + (p[1] - near.y) * normal.y + (p[2] - near.z) * normal.z
            if depth < SKIN:
                x[i] = before[i] + (p - before[i]) * 0.6  # rubs against the skin
                near, normal, _, _ = tree.find_nearest(x[i])
                gap = (x[i][0] - near.x) * normal.x + (x[i][1] - near.y) * normal.y + (x[i][2] - near.z) * normal.z
                if gap < SKIN:
                    x[i] += np.array(normal) * (SKIN - gap)
        speed = np.clip(x - before, -0.02, 0.02)
        if step % 40 == 39:
            print(f'FIT {round(100 * (step + 1) / STEPS)}%', flush=True)
    return [Vector(x[j]) for j in joined], float(np.abs(speed).max())


def stretch(cloth, end):
    """Largest stretch at each point, compared with the flat pattern."""
    total, weight = [0.0] * len(end), [0.0] * len(end)
    for a, b, c in cloth.faces:
        (ax, ay), (bx, by), (cx, cy) = cloth.flat[a], cloth.flat[b], cloth.flat[c]
        d = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
        if abs(d) < 1e-9:
            continue
        p, q = end[b] - end[a], end[c] - end[a]
        fu = (p * (cy - ay) - q * (by - ay)) / d
        fv = (q * (bx - ax) - p * (cx - ax)) / d
        e, g, h = fu.dot(fu), fv.dot(fv), fu.dot(fv)
        big = math.sqrt((e + g) / 2 + math.sqrt(((e - g) / 2) ** 2 + h * h)) - 1
        for i in (a, b, c):
            total[i] += big * abs(d)
            weight[i] += abs(d)
    return [t / w if w else 0 for t, w in zip(total, weight)]


def colour(s):
    stops = [(0.0, (0.10, 0.28, 0.60)), (0.015, (0.16, 0.50, 0.52)), (TIGHT, (0.95, 0.72, 0.10)), (0.07, (0.80, 0.05, 0.03))]
    return (*table([(x, *c) for x, c in stops], s), 1.0)


def material(name, base=None, attribute=None):
    mat = bpy.data.materials.new(name)
    if not mat.node_tree:
        mat.use_nodes = True
    shader = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    shader.inputs['Roughness'].default_value = 0.8
    if base:
        shader.inputs['Base Color'].default_value = (*base, 1)
        mat.diffuse_color = (*base, 1)
    if attribute:
        node = mat.node_tree.nodes.new('ShaderNodeVertexColor')
        node.layer_name = attribute
        mat.node_tree.links.new(node.outputs['Color'], shader.inputs['Base Color'])
    return mat


def finish(cloth, end, strain, joined):
    """The sewn garment as a plain mesh, coloured by stretch."""
    verts, worst = {}, {}
    for i, j in enumerate(joined):
        verts[j] = end[i]
        worst[j] = max(worst.get(j, 0), strain[i])
    faces = [tuple(joined[i] for i in f) for f in cloth.faces]
    me = bpy.data.meshes.new('Garment')
    me.from_pydata([tuple(verts[j]) for j in range(len(verts))], [], [f for f in faces if len(set(f)) == 3])
    ob = bpy.data.objects.new('Garment', me)
    bpy.context.scene.collection.objects.link(ob)
    layer = me.color_attributes.new('Tightness', 'FLOAT_COLOR', 'POINT')
    for i, s in worst.items():
        layer.data[i].color = colour(s)
    me.color_attributes.active_color = layer
    for p in me.polygons:
        p.use_smooth = True
    me.materials.append(material('Cloth', attribute='Tightness'))
    m = ob.modifiers.new('Smooth edges', 'SUBSURF')
    m.levels = m.render_levels = 1
    m = ob.modifiers.new('Thickness', 'SOLIDIFY')
    m.thickness, m.offset = 0.0012, 1
    return ob


def aim(ob, target):
    ob.rotation_euler = (Vector(target) - ob.location).to_track_quat('-Z', 'Y').to_euler()


def stage(ob, out):
    scene = bpy.context.scene
    zs = [v.co.z for v in ob.data.vertices]
    xs = [abs(v.co.x) for v in ob.data.vertices]
    mid, tall, wide = (min(zs) + max(zs)) / 2, max(zs) - min(zs), 2 * max(xs)
    world = scene.world or bpy.data.worlds.new('World')
    scene.world = world
    if not world.node_tree:
        world.use_nodes = True
    bg = next(n for n in world.node_tree.nodes if n.type == 'BACKGROUND')
    bg.inputs[0].default_value, bg.inputs[1].default_value = (0.9, 0.92, 0.95, 1), 0.7
    scene.render.engine = 'CYCLES'
    scene.cycles.device, scene.cycles.samples, scene.cycles.use_denoising = 'CPU', 24, False
    scene.render.resolution_x, scene.render.resolution_y = 480, 640
    scene.view_settings.view_transform = 'Standard'
    size = max(tall * 1.12, wide * 1.12 * 4 / 3)
    for name, sign in (('back', 1), ('front', -1)):
        light = bpy.data.objects.new(f'Light {name}', bpy.data.lights.new(name, 'SUN'))
        light.data.energy, light.data.angle, light.location = 1.6, 0.3, (1.5, sign * 3, mid + 2)
        aim(light, (0, 0, mid))
        cam = bpy.data.objects.new(f'Camera {name}', bpy.data.cameras.new(name))
        cam.data.type, cam.data.ortho_scale, cam.location = 'ORTHO', size, (0, sign * 4, mid + 0.25)
        aim(cam, (0, 0, mid))
        scene.collection.objects.link(light)
        scene.collection.objects.link(cam)
        scene.camera = cam
        scene.render.filepath = os.path.join(out, name + '.png')
        bpy.ops.render.render(write_still=True)


def main():
    source, out = sys.argv[sys.argv.index('--') + 1:][:2]
    out = os.path.abspath(out)
    with open(source, encoding='utf-8') as f:
        data = json.load(f)
    for p in data['panels'].values():
        for k in p:
            p[k] = [(u * MM, v * MM) for u, v in p[k]]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    shape = Body()
    cloth, zones, _ = (trousers if data['garment'] == 'trousers' else shirt)(data, shape)
    body = shape.build()
    body.data.materials.clear()
    body.data.materials.append(material('Body', base=(0.55, 0.53, 0.50)))
    joined = weld(cloth)
    end, moving = simulate(cloth, body, joined)
    strain = stretch(cloth, end)
    report = []
    for name, low, high, girth, garment in zones:
        if low is None:  # the sleeve panels
            ids = range(cloth.sleeve_from, len(end))
        else:
            ids = [i for i, p in enumerate(end) if low <= p.z <= high and not 0 < cloth.sleeve_from <= i and (girth or abs(p.x) < 0.05)]
        tight = sum(strain[i] > TIGHT for i in ids) / len(ids) if ids else 0
        report.append({'zone': name, 'easeMm': round((garment - girth) / MM) if girth else None, 'tight': round(tight, 3)})
    # Shown slightly slimmer, so skin does not poke through the cloth between its points.
    normals = [v.normal.copy() for v in body.data.vertices]
    for v, n in zip(body.data.vertices, normals):
        v.co -= n * 0.006
    ob = finish(cloth, end, strain, joined)
    stage(ob, out)
    for screen in bpy.data.screens:  # show the tightness colours as soon as the file is opened
        for area in screen.areas:
            if area.type == 'VIEW_3D':
                area.spaces[0].shading.color_type = 'VERTEX'
                area.spaces[0].region_3d.view_perspective = 'CAMERA'
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(out, 'result.blend'), compress=True)
    ordered = sorted(strain)
    result = {
        'zones': report, 'movingMm': round(moving / MM, 2),
        'stretch': [round(ordered[int(len(ordered) * q)], 4) for q in (0.5, 0.9, 0.99)], 'points': len(end), 'blender': bpy.app.version_string,
    }
    with open(os.path.join(out, 'result.json'), 'w', encoding='utf-8') as f:
        json.dump(result, f)
    print('FIT done', json.dumps(result), flush=True)


if __name__ == '__main__':
    main()
