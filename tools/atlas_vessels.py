"""Pick the selectable vessels out of the head and neck atlas and trace a centreline for each.

    python3 tools/atlas_vessels.py        # reads data/atlas.{json,bin}, writes data/vessels.{json,bin}

The atlas merges all head arteries into one mesh without part names, but every named BodyParts3D part is still a
separate connected piece of it. A vessel is a list of such pieces, each given by one of its vertices (SEEDS), found by
its course. Right-side pieces are the mirror partners of the left ones. The left internal carotid, M1 and A1 belong to
the fused left carotid mesh and are split by position (carotid_part).

Centrelines: geodesic distance over the mesh from the upstream end, cut into bands (1.5 mm, wider where the mesh is
coarse so that a band still holds a ring of vertices); each connected patch of a
band gives one centreline point (its centroid, with the mean distance to it as radius). Patches of neighbouring bands
that touch are linked, which gives a tree; it is written as one polyline per branch, upstream first.

Output ids: 1-7 left (1 neck carotid, 2 vertebral, 3 basilar, 4 intracranial internal carotid, 5 middle, 6 anterior,
7 posterior cerebral), 11-17 the same on the right (13 unused: the basilar artery is on the midline).
"""
import json, sys
from pathlib import Path
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parent.parent / 'data'
meta = json.loads((ROOT / 'atlas.json').read_text())
raw = (ROOT / 'atlas.bin').read_bytes()

def layer(name):
    off = meta['fields'][name][0]; verts = meta['layers'][name]['verts']; tris = meta['layers'][name]['triangles']
    points = np.frombuffer(raw, '<u2', verts * 3, off).reshape(-1, 3) * meta['scale'] + meta['bias']
    faces = np.frombuffer(raw, '<u2' if verts < 65536 else '<u4', tris * 3, meta['fields'][name + 'Tri'][0]).reshape(-1, 3)
    return points.astype(float), faces.astype(np.int64)

def edges(faces):
    e = np.vstack([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
    return np.unique(np.sort(e, axis=1), axis=0)

A, AF = layer('arteries'); C, CF = layer('carotid')
AE, CE = edges(AF), edges(CF)
_, piece = connected_components(coo_matrix((np.ones(len(AE)), (AE[:, 0], AE[:, 1])), shape=(len(A), len(A))), directed=False)
tree = cKDTree(A)

def piece_at(point, mirror=False, within=1.5):
    p = np.array(point, float)
    if mirror: p[0] = -p[0]
    d, i = tree.query(p)
    assert d < within, f'no artery piece at {p} (nearest {d:.1f} mm)'
    return int(piece[i])

END = (11, 126, 22)            # end of the left internal carotid, where M1 and A1 leave
BASILAR_TOP = (0, 122, 6)
# one vertex of each piece, left side
SEEDS = {2: [(18.87, -4.87, -15.24)], 5: [(47.01, 147.22, 19.88), (50.84, 145.9, 22.83), (57.92, 167.86, 28.56), (50.74, 146.38, 18.06),
         (55.89, 145.15, 14.45), (54.76, 153.38, -1.22), (58.36, 137.4, 23.91)], 6: [(2.83, 180.1, 45.83), (3.1, 159.19, 40.49)],
         7: [(5.24, 125.65, 9.27), (2.5, 136.05, -75.6)]}
BASILAR = (-.28, 122.11, 7.44)
# Right side pieces whose left partners are in the fused carotid mesh: found at the mirror image of a point on the left
# centrelines of the atlas file (common, external, internal carotid) and of the left M1 and A1.
def centreline(name, at):
    off, count, _ = meta['fields'][name]; line = np.frombuffer(raw, '<f4', count, off).reshape(-1, 4)
    return line[int(at * (len(line) - 1)), :3]
RIGHT = {'cca': centreline('cca', .5), 'eca': centreline('eca', .6), 'ica': centreline('ica', .6), 'm1': (27.99, 131.01, 23.96), 'a1': (5.32, 134.55, 31.7)}
SKULL_BASE = 75

def carotid_part(x, y, z):
    if y <= SKULL_BASE or (y < 92 and x > 34): return 1          # neck; the external carotid ends lateral to the internal one
    if y > 118 and x > 14.5: return 5                             # M1, lateral
    if y > 118 and (z > 25.5 or y > 129.5): return 6              # A1, forwards, medially and upwards
    return 4

ids_c = np.array([carotid_part(*p) for p in C], np.float32)
ids_a = np.zeros(len(A), np.float32)
def assign(pieces, value, keep=None):
    for q in pieces:
        sel = piece == q
        if keep is not None: sel &= keep
        assert not (ids_a[sel] > 0).any(), f'piece {q} claimed twice'
        ids_a[sel] = value
for vessel, seeds in SEEDS.items():
    assign([piece_at(s) for s in seeds], vessel)
    assign([piece_at(s, mirror=True) for s in seeds], vessel + 10)
assign([piece_at(BASILAR)], 3)
right = {k: piece_at(v, mirror=True, within=4.5) for k, v in RIGHT.items()}
assert len(set(right.values())) == 5, right
for k, q in right.items(): print('right', k, 'piece of', (piece == q).sum(), 'vertices', A[piece == q].min(0).round(0), A[piece == q].max(0).round(0), file=sys.stderr)
right_ica = right['ica']
assign([right['cca'], right['eca']], 11)
assign([right_ica], 11, A[:, 1] <= SKULL_BASE); assign([right_ica], 14, A[:, 1] > SKULL_BASE)
assign([right['m1']], 15); assign([right['a1']], 16)

BAND = 1.5
def centrelines(points, all_edges, chosen, upstream):
    """Polylines [x, y, z, radius] for the vertices `chosen`, each connected part traced from its end nearest `upstream`."""
    index = np.flatnonzero(chosen); local = -np.ones(len(points), np.int64); local[index] = np.arange(len(index))
    e = all_edges[chosen[all_edges[:, 0]] & chosen[all_edges[:, 1]]]; e = local[e]; p = points[index]
    w = np.linalg.norm(p[e[:, 0]] - p[e[:, 1]], axis=1)
    graph = coo_matrix((w, (e[:, 0], e[:, 1])), shape=(len(p), len(p)))
    count, part = connected_components(graph, directed=False)
    lines = []
    for k in range(count):
        members = np.flatnonzero(part == k)
        if len(members) < 30: continue
        start = members[np.argmin(np.linalg.norm(p[members] - np.array(upstream, float), axis=1))]
        dist = dijkstra(graph, directed=False, indices=start)
        inside = part[e[:, 0]] == k
        width = max(BAND, 2 * float(np.median(w[inside])))
        band = np.full(len(p), -1); band[members] = (dist[members] / width).astype(int)
        # patches: connected sets of vertices within one band
        same = (band[e[:, 0]] == band[e[:, 1]]) & (part[e[:, 0]] == k)
        n_patch, patch = connected_components(coo_matrix((np.ones(same.sum()), (e[same, 0], e[same, 1])), shape=(len(p), len(p))), directed=False)
        nodes = {}
        for q in np.unique(patch[members]):
            v = members[patch[members] == q]
            c = p[v].mean(0); nodes[q] = dict(c=c, r=float(np.linalg.norm(p[v] - c, axis=1).mean()), band=int(band[v[0]]), kids=[], parent=None, size=len(v))
        cross = e[(band[e[:, 0]] != band[e[:, 1]]) & (part[e[:, 0]] == k)]
        for a, b in cross:
            qa, qb = patch[a], patch[b]
            if qa not in nodes or qb not in nodes: continue
            lo, hi = (qa, qb) if nodes[qa]['band'] < nodes[qb]['band'] else (qb, qa)
            # a long edge can skip a band: the parent is the touching patch in the nearest band below
            if nodes[hi]['band'] > nodes[lo]['band'] and (nodes[hi]['parent'] is None or nodes[nodes[hi]['parent']]['band'] < nodes[lo]['band']):
                nodes[hi]['parent'] = lo
        for q in nodes:
            if nodes[q]['parent'] is not None: nodes[nodes[q]['parent']]['kids'].append(q)
        # depth of the subtree below each node, to follow the longest way first
        order = sorted(nodes, key=lambda q: -nodes[q]['band'])
        for q in order: nodes[q]['depth'] = 1 + max([nodes[c]['depth'] for c in nodes[q]['kids']], default=0)
        roots = [q for q in nodes if nodes[q]['parent'] is None]
        stack = [(max(roots, key=lambda q: nodes[q]['depth']), None)] if roots else []
        while stack:
            q, lead = stack.pop(); line = [lead] if lead is not None else []
            while True:
                line.append(q); kids = sorted(nodes[q]['kids'], key=lambda c: -nodes[c]['depth'])
                if not kids: break
                for other in kids[1:]:
                    if nodes[other]['depth'] * width >= 7.5: stack.append((other, q))     # side branches of at least 7.5 mm
                q = kids[0]
            if len(line) < 3: continue
            xyz = np.array([nodes[n]['c'] for n in line]); rad = np.array([nodes[n]['r'] for n in line])
            smooth = xyz.copy(); smooth[1:-1] = (xyz[:-2] + 2 * xyz[1:-1] + xyz[2:]) / 4
            rad[1:-1] = (rad[:-2] + rad[1:-1] + rad[2:]) / 3
            lines.append(np.column_stack([smooth, np.maximum(rad, .35)]))
    return lines

mirror = lambda p: (-p[0], p[1], p[2])
LOW = (20, -200, 0)             # "from below": the upstream end of the neck vessels is their lowest point
NAMES = {1: '颈动脉 · 颈段', 2: '椎动脉', 3: '基底动脉', 4: '颈内动脉 · 颅内段', 5: '大脑中动脉', 6: '大脑前动脉', 7: '大脑后动脉'}
SITES = {1: [5, 11, 10], 2: [17], 3: [22], 4: [18], 5: [23], 6: [25], 7: [32], 11: [6, 12, 13], 12: [14], 14: [21], 15: [24], 16: [26], 17: [33]}
UPSTREAM = {1: LOW, 2: LOW, 3: (0, 90, 0), 4: LOW, 5: END, 6: END, 7: BASILAR_TOP}
ANCHOR = {2: (19.16, 38.4, -14.36), 3: (-.28, 109.12, 5.78), 4: (15.26, 100.62, 13.05), 5: (27.99, 131.01, 23.96), 6: (5.32, 134.55, 31.7),
          7: (14.91, 123.81, -8.55), 11: (-24, -20, 2)}

vessels, flat = [], []
for vessel in [1, 2, 3, 4, 5, 6, 7, 11, 12, 14, 15, 16, 17]:
    base = vessel % 10; right = vessel > 10
    up = mirror(UPSTREAM[base]) if right else UPSTREAM[base]
    lines = []
    if vessel != 1:                                            # the left neck carotid keeps its own centrelines from the atlas file
        if (ids_c == vessel).any(): lines += centrelines(C, CE, ids_c == vessel, up)
        if (ids_a == vessel).any(): lines += centrelines(A, AE, ids_a == vessel, up)
    # label anchor: the vessel's own surface point nearest to the wanted position
    anchor = None
    if vessel != 1:
        want = np.array(ANCHOR.get(vessel) or mirror(ANCHOR[base]), float)
        own = np.vstack([C[ids_c == vessel], A[ids_a == vessel]])
        anchor = own[np.argmin(np.linalg.norm(own - want, axis=1))].round(2).tolist()
    ranges = []
    for line in lines:
        ranges.append([sum(len(x) for x in flat), len(line)]); flat.append(line)
    name = NAMES[base] if vessel == 3 else ('右' if right else '左') + NAMES[base]
    vessels.append(dict(id=vessel, name=name, side='midline' if vessel == 3 else 'right' if right else 'left', sites=SITES[vessel], anchor=anchor, lines=ranges,
                        vertices=int((ids_c == vessel).sum() + (ids_a == vessel).sum())))
    length = sum(float(np.linalg.norm(np.diff(l[:, :3], axis=0), axis=1).sum()) for l in lines)
    print(f'{vessel:2d} {name:<14} vertices {vessels[-1]["vertices"]:6d}  lines {len(lines):2d}  length {length:6.0f} mm  radius {np.mean([l[:,3].mean() for l in lines]) if lines else 0:.2f} mm', file=sys.stderr)

lines = np.vstack(flat).astype('<f4') if flat else np.zeros((0, 4), '<f4')
blob = ids_a.astype('<f4').tobytes() + ids_c.astype('<f4').tobytes() + lines.tobytes()
fields = {'arteries': [0, len(ids_a), 'float32'], 'carotid': [4 * len(ids_a), len(ids_c), 'float32'], 'lines': [4 * (len(ids_a) + len(ids_c)), lines.size, 'float32']}
(ROOT / 'vessels.bin').write_bytes(blob)
(ROOT / 'vessels.json').write_text(json.dumps(dict(
    note='Per-vertex vessel id for the atlas layers "arteries" and "carotid", and centrelines [x, y, z, radius] in atlas millimetres. Written by tools/atlas_vessels.py.',
    atlas=meta.get('sha256'), vessels=vessels, fields=fields), ensure_ascii=False, separators=(',', ':')))
