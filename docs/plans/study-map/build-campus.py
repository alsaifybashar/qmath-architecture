"""Turns an Overpass answer (ways and relations with `out geom`) into the scene of one campus.

The query is campus-liu.overpassql: send it to an Overpass server and save the answer as valla.json.

python3 -I build-campus.py valla.json campus-liu.js                                     for the mockup
python3 -I build-campus.py valla.json ../../../apps/web/public/content/campus/liu.json  for the app
The routes are invented: closed walks between university buildings along real paths. They say nothing about a student.
"""
import heapq, json, math, random, sys

E = json.load(open(sys.argv[1]))['elements']
LAT, LON = 58.3985, 15.5765
KX, KY = 111320 * math.cos(math.radians(LAT)), 111320
rnd = random.Random(7)
m = lambda p: ((p['lon'] - LON) * KX, (p['lat'] - LAT) * KY)
deg = lambda x, y: [round(LON + x / KX, 6), round(LAT + y / KY, 6)]
T = lambda e: e.get('tags', {})

def inside(x, y, ring):
    r = False
    for (ax, ay), (bx, by) in zip(ring, ring[1:] + ring[:1]):
        if (ay > y) != (by > y) and x < (bx - ax) * (y - ay) / (by - ay) + ax: r = not r
    return r

def rings(e):
    """Outer ring with its holes. Members of a relation that are split over several ways are joined."""
    if e['type'] == 'way': return [[[m(p) for p in e['geometry']]]] if len(e.get('geometry', [])) > 3 else []
    def join(role):
        parts = [[m(p) for p in w['geometry']] for w in e.get('members', []) if w.get('role') == role and w.get('geometry')]
        out = []
        while parts:
            r = parts.pop(0)
            while r[0] != r[-1]:
                i = next((i for i, p in enumerate(parts) if r[-1] in (p[0], p[-1])), None)
                if i is None: break
                p = parts.pop(i); r += p[1:] if p[0] == r[-1] else p[-2::-1]
            if r[0] == r[-1] and len(r) > 3: out.append(r)
        return out
    holes = join('inner')
    return [[o] + [h for h in holes if inside(*h[0], o)] for o in join('outer')]

uni = rings(next(e for e in E if T(e).get('amenity') == 'university'))[0][0]
mid = lambda r: (sum(p[0] for p in r) / len(r), sum(p[1] for p in r) / len(r))
area = lambda r: abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(r, r[1:] + r[:1]))) / 2
LOW = {'allotment_house': 3, 'shed': 3, 'garage': 3, 'garages': 3, 'roof': 4, 'house': 6, 'detached': 6, 'terrace': 6, 'apartments': 11}

buildings, names, doors = [], {}, []
for e in E:
    t = T(e)
    if 'building' not in t: continue
    for rs in rings(e):
        c = mid(rs[0]); own = inside(*c, uni)
        try: h = float(t['height'])
        except (KeyError, ValueError):
            try: h = max(1, float(t['building:levels'])) * (4.4 if own else 3.3) + 1
            except (KeyError, ValueError): h = LOW.get(t['building'], 9 if area(rs[0]) > 250 else 4)
        buildings.append({'p': [[deg(*p) for p in r] for r in rs], 'h': round(h, 1), 'u': int(own)})
        if own and area(rs[0]) > 500:
            doors.append(c)
            if 'name' in t and (t['name'] not in names or area(rs[0]) > names[t['name']][1]): names[t['name']] = (c, area(rs[0]), h)

ground = {'green': [], 'wood': [], 'water': [], 'hard': []}
trees = [deg(*m(e)) for e in E if T(e).get('natural') == 'tree']
solid = [rings(e)[0][0] for e in E if 'building' in T(e) and rings(e)]
for e in E:
    t = T(e); k = None
    if t.get('natural') == 'water': k = 'water'
    elif t.get('natural') in ('wood', 'scrub') or t.get('landuse') == 'forest': k = 'wood'
    elif t.get('landuse') in ('grass', 'meadow', 'recreation_ground') or t.get('leisure') in ('park', 'garden', 'pitch') or t.get('natural') == 'grassland': k = 'green'
    elif t.get('amenity') == 'parking': k = 'hard'
    if not k or e['type'] == 'node': continue
    for rs in rings(e):
        ground[k].append([[deg(*p) for p in r] for r in rs])
        if k != 'wood': continue
        xs, ys = zip(*rs[0])
        for _ in range(min(260, int(area(rs[0]) / 170))):
            x, y = rnd.uniform(min(xs), max(xs)), rnd.uniform(min(ys), max(ys))
            if math.hypot(x, y) < 850 and inside(x, y, rs[0]) and not any(inside(x, y, h) for h in rs[1:]): trees.append(deg(x, y))

WIDTH = {'motorway': 14, 'secondary': 11, 'tertiary': 9, 'unclassified': 7, 'residential': 7, 'living_street': 6, 'service': 5, 'pedestrian': 6, 'cycleway': 4}
roads, graph = [], {}
for e in E:
    h = T(e).get('highway')
    if not h or h in ('corridor', 'platform') or e['type'] != 'way': continue
    q = [m(p) for p in e['geometry']]
    roads.append({'p': [deg(*p) for p in q], 'w': WIDTH.get(h, 2.6)})
    if h in ('motorway', 'secondary'): continue
    for a, b in zip(q, q[1:]):
        d = math.dist(a, b) * (1 if h in ('path', 'footway', 'pedestrian', 'cycleway') else 1.5)
        graph.setdefault(a, []).append((b, d)); graph.setdefault(b, []).append((a, d))

def component(s):
    seen, todo = {s}, [s]
    while todo:
        for b, _ in graph[todo.pop()]:
            if b not in seen: seen.add(b); todo.append(b)
    return seen
net, left = set(), set(graph)
while left:
    c = component(next(iter(left))); left -= c
    if len(c) > len(net): net = c

def walk(a, b):
    """Shortest path when each step is randomly longer, so that not everyone takes the same one."""
    taste = {}
    best, back, todo = {a: 0}, {}, [(0, a)]
    while todo:
        d, n = heapq.heappop(todo)
        if n == b: break
        if d > best[n]: continue
        for k, w in graph[n]:
            w *= taste.setdefault((int(k[0] // 60), int(k[1] // 60)), rnd.uniform(1, 3.5))
            if d + w < best.get(k, 1e9): best[k] = d + w; back[k] = n; heapq.heappush(todo, (d + w, k))
    out = [b]
    while out[-1] != a: out.append(back[out[-1]])
    return out[::-1]

stops = [min(net, key=lambda n: math.dist(n, c)) for c in doors]
stops = [s for s in dict.fromkeys(stops) if math.hypot(*s) < 600]
routes = []
while len(routes) < 60:
    tour = rnd.sample(stops, 3); way = []
    for a, b in zip(tour, tour[1:] + tour[:1]): way += walk(a, b)[:-1]
    way.append(tour[0])
    at = [0]
    for a, b in zip(way, way[1:]): at.append(at[-1] + math.dist(a, b))
    if 700 < at[-1] < 2600: routes.append({'p': [deg(*p) for p in way], 't': [round(v / at[-1], 5) for v in at]})

KEEP = ['A-huset', 'B-huset', 'C-huset', 'Key-huset', 'Studenthuset', 'Kårallen', 'Fysikhuset', 'Zenit', 'Campushallen', 'T9', 'D-huset', 'I-huset', 'Vallfarten', 'Terra']
data = {'at': [LON, LAT], 'buildings': buildings, 'ground': ground, 'trees': trees, 'roads': roads, 'routes': routes,
        'names': [{'n': n, 'at': deg(*names[n][0]), 'h': round(names[n][2], 1)} for n in KEEP if n in names]}
text = json.dumps(data, ensure_ascii=False, separators=(',', ':'))
open(sys.argv[2], 'w').write(text if sys.argv[2].endswith('.json') else '// Map data © OpenStreetMap contributors, ODbL 1.0. Built by build-campus.py; the routes are invented.\nself.CAMPUS = ' + text + ';\n')
print({k: len(v) for k, v in data.items()}, 'stops', len(stops), 'net', len(net), [x['n'] for x in data['names']])
