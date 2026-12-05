#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Jom Kerja Lah — Skills Atlas : map generator
=============================================
Reproduces jom-kerja-lah-skills-map.html from official boundary data.

It downloads Malaysia state + district boundaries, simplifies and projects them
to the SVG/3D coordinate space the page expects, and injects them into
map_template.html (which carries all the HTML/CSS/JS — the placeholders
__GEO__ and __DGEO__ are replaced here).

USAGE
    pip install shapely            # only hard dependency
    python3 build_map.py           # writes jom-kerja-lah-skills-map.html

Files expected alongside this script:
    map_template.html              # the page template with __GEO__ / __DGEO__
Optional (auto-downloaded if missing):
    my_states.geojson              # DOSM state boundaries
    districts.geojson              # district boundaries

Notes
- The skills supply/demand/gap figures, employers and institutions are
  ILLUSTRATIVE synthetic data generated inside the page (see the JS). Only the
  geometry is real. In production, wire supply -> TVET output (UP_TVET/NOSS) +
  platform users, and demand -> geocoded MYFutureJobs postings.
- Geometry is state-level; district figures are modelled within each state.
"""

import json, os, urllib.request
from shapely.geometry import shape

STATES_URL = "https://raw.githubusercontent.com/dosm-malaysia/data-open/main/datasets/geodata/administrative_1_state.geojson"
DISTRICTS_URL = "https://raw.githubusercontent.com/nullifye/malaysia.geojson/master/malaysia.district.geojson"
STATES_FILE = "my_states.geojson"
DISTRICTS_FILE = "districts.geojson"
TEMPLATE = "map_template.html"
OUTPUT = "jom-kerja-lah-skills-map.html"

# Projection constants — must match the page.
W, PAD = 1000.0, 22.0

# geojson state name -> page id (W.P. Labuan & Putrajaya are intentionally dropped)
NAME2ID = {
    'Selangor':'SEL','Pahang':'PHG','Pulau Pinang':'PNG','Sarawak':'SWK','Kedah':'KDH',
    'Perak':'PRK','Sabah':'SBH','Kelantan':'KTN','Negeri Sembilan':'NSN',
    'W.P. Kuala Lumpur':'KUL','Perlis':'PLS','Johor':'JHR','Melaka':'MLK','Terengganu':'TRG'
}
# district feature code_state -> page id
CODE2ID = {1:'JHR',2:'KDH',3:'KTN',4:'MLK',5:'NSN',6:'PHG',7:'PNG',8:'PRK',
           9:'PLS',10:'SEL',11:'TRG',12:'SBH',13:'SWK',14:'KUL'}


def fetch(url, path):
    if os.path.exists(path):
        return
    print("downloading", path)
    urllib.request.urlretrieve(url, path)


def poly_to_path(poly, pxy):
    parts = []
    for ring in [poly.exterior] + list(poly.interiors):
        seg = ""
        for i, (lon, lat) in enumerate(ring.coords):
            x, y = pxy(lon, lat)
            seg += ("M" if i == 0 else "L") + "%.1f,%.1f" % (x, y)
        parts.append(seg + "Z")
    return "".join(parts)


def main():
    fetch(STATES_URL, STATES_FILE)
    fetch(DISTRICTS_URL, DISTRICTS_FILE)

    # ---- states ----
    sd = json.load(open(STATES_FILE))
    sgeom = {}
    for f in sd['features']:
        nm = f['properties'].get('state')
        if nm in NAME2ID:
            sgeom[NAME2ID[nm]] = shape(f['geometry']).buffer(0)

    minx = miny = 1e9; maxx = maxy = -1e9
    for g in sgeom.values():
        a, b, c, d = g.bounds
        minx = min(minx, a); miny = min(miny, b); maxx = max(maxx, c); maxy = max(maxy, d)
    scale = (W - 2 * PAD) / (maxx - minx)
    H = (maxy - miny) * scale + 2 * PAD

    def pxy(lon, lat):
        return (PAD + (lon - minx) * scale, PAD + (maxy - lat) * scale)

    GEO = {"w": round(W, 1), "h": round(H, 1), "states": {}}
    statebb = {}
    for sid, g in sgeom.items():
        gs = g.simplify(0.008, preserve_topology=True)
        polys = list(gs.geoms) if gs.geom_type == 'MultiPolygon' else [gs]
        amax = max(p.area for p in polys)
        polys = [p for p in polys if p.area >= 0.015 * amax]
        path = "".join(poly_to_path(p, pxy) for p in polys)
        big = max(polys, key=lambda p: p.area)
        cx, cy = pxy(big.centroid.x, big.centroid.y)
        GEO["states"][sid] = {"path": path, "cx": round(cx, 1), "cy": round(cy, 1)}
        a, b, c, d = g.bounds
        x0, y1 = pxy(a, b); x1, y0 = pxy(c, d)
        statebb[sid] = [round(x0, 1), round(y0, 1), round(x1, 1), round(y1, 1)]

    # ---- districts (projected with the same transform) ----
    dd = json.load(open(DISTRICTS_FILE))
    DGEO = {"states": {sid: {"bbox": statebb.get(sid), "districts": []} for sid in CODE2ID.values()}}
    cnt = {}
    for f in dd['features']:
        code = f['properties'].get('code_state')
        if code not in CODE2ID:
            continue
        sid = CODE2ID[code]
        g = shape(f['geometry']).buffer(0).simplify(0.006, preserve_topology=True)
        polys = list(g.geoms) if g.geom_type == 'MultiPolygon' else [g]
        amax = max(p.area for p in polys)
        polys = [p for p in polys if p.area >= 0.02 * amax]
        if not polys:
            continue
        path = "".join(poly_to_path(p, pxy) for p in polys)
        big = max(polys, key=lambda p: p.area)
        cx, cy = pxy(big.centroid.x, big.centroid.y)
        i = cnt.get(sid, 0); cnt[sid] = i + 1
        DGEO["states"][sid]["districts"].append(
            {"id": "%s-%d" % (sid, i), "name": f['properties'].get('name', ''),
             "path": path, "cx": round(cx, 1), "cy": round(cy, 1)})

    # ---- inject into template ----
    html = open(TEMPLATE, encoding='utf-8').read()
    html = html.replace("__GEO__", json.dumps(GEO)).replace("__DGEO__", json.dumps(DGEO))
    open(OUTPUT, 'w', encoding='utf-8').write(html)

    n_states = len(GEO["states"])
    n_dist = sum(len(s["districts"]) for s in DGEO["states"].values())
    print("wrote %s  (%d states, %d districts, viewBox %sx%s)" %
          (OUTPUT, n_states, n_dist, GEO["w"], GEO["h"]))


if __name__ == "__main__":
    main()