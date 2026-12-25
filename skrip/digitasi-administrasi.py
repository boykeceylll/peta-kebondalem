#!/usr/bin/env python3
"""Digitasi Peta Administrasi Kecamatan Kendal (20 desa/kelurahan) -> GeoJSON.

Sumber: gambar `skrip/batas-administrasi-kecamatan-kendal.jpg`
(Peta Administrasi Kecamatan Kendal Kabupaten Kendal, sistem koordinat
Geografis WGS 1984). Butuh Pillow (`pip install pillow`).

Pemakaian (dari akar proyek):
    python skrip/digitasi-administrasi.py
    python skrip/digitasi-administrasi.py --input gambar.jpg --output data/administrasi-kendal.geojson

Cara kerja singkat:
1. Warna tiap desa/kelurahan diambil dari kotak legenda, lalu piksel peta
   diklasifikasikan ke warna terdekat (seed yang yakin saja).
2. Bagian dalam Kecamatan Kendal dibentuk dengan closing + isi lubang, lalu
   piksel non-seed diisi ke seed terdekat (BFS) sehingga jalan/teks/batas
   yang menutupi warna ikut terisi.
3. Komponen kecil dibuang; tiap wilayah disisakan satu komponen utama.
4. Batas piksel ditelusuri, disederhanakan bersama per ruas (shared-arc
   RDP, toleransi 0,85 px) agar batas antarwilayah tetap rapat, lalu
   dikonversi ke lon/lat memakai kalibrasi garis graticule gambar.

Hasil bersifat perkiraan/indikatif, bukan batas administrasi resmi.
"""
import argparse
import json
import math
import os
import sys
from collections import defaultdict, deque

try:
    from PIL import Image, ImageFilter
except ImportError:
    sys.exit('Pillow belum terpasang. Jalankan: pip install pillow')

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_IN = os.path.join(ROOT, 'skrip', 'batas-administrasi-kecamatan-kendal.jpg')
DEFAULT_OUT = os.path.join(ROOT, 'data', 'administrasi-kendal.geojson')

# Legenda (nama, y0, y1) pada gambar sumber; x kotak warna 658..675.
SWATCH_Y = [
    ('Balok', 111, 125), ('Bandengan', 130, 144), ('Banyutuwo', 150, 164),
    ('Bugangin', 169, 183), ('Candiroto', 188, 203), ('Jatis', 208, 222),
    ('Jotang', 226, 241), ('Kalibuntu Wetan', 246, 261), ('Karangsari', 265, 280),
    ('Kebondalem', 285, 300), ('Ketapang', 305, 318), ('Langenharjo', 324, 338),
    ('Ngilir', 343, 357), ('Pakauman', 363, 377), ('Patukangan', 382, 396),
    ('Pegulon', 401, 416), ('Sijeruk', 421, 435), ('Sukodono', 440, 454),
    ('Trompo', 459, 473), ('Tunggulrejo', 479, 493),
]
NAMES = [s[0] for s in SWATCH_Y]

# Area peta di dalam bingkai (tanpa legenda/judul).
X0, X1, Y0, Y1 = 22, 630, 21, 624

# Kalibrasi garis graticule dari gambar sumber:
# x: 51 -> 110°10'30"E, 238 -> 110°12'0"E, 425 -> 110°13'30"E, 612,5 -> 110°15'0"E
# y: 178,5 -> 6°54'0"S, 366 -> 6°55'30"S, 553,5 -> 6°57'0"S
LON0, LONX0, LON_SLOPE = 110.175, 51.0, 0.075 / 561.5
LAT0, LATY0, LAT_SLOPE = -6.9, 178.5, -0.025 / 187.5

R_CLOSING = 9
SEED_DIST = 16.0
SEED_MARGIN = 6.0
MIN_SEED_COMP = 6
RDP_TOL = 0.85


def hexc(c):
    return '#%02x%02x%02x' % tuple(max(0, min(255, round(v))) for v in c)


def buat_label(im):
    """Klasifikasi piksel -> label kelas (0..19) atau -1 (bukan wilayah)."""
    px = im.load()
    med = im.filter(ImageFilter.MedianFilter(3)).load()
    protos = []
    for _, y0, y1 in SWATCH_Y:
        pts = [px[x, y] for x in range(658, 676) for y in range(y0 + 3, y1 - 1)]
        protos.append(tuple(sum(p[i] for p in pts) / len(pts) for i in range(3)))

    rw, rh = X1 - X0, Y1 - Y0
    seed = [[-1] * rw for _ in range(rh)]
    for y in range(Y0, Y1):
        for x in range(X0, X1):
            p = med[x, y]
            best = 1e9
            second = 1e9
            bi = -1
            for i, q in enumerate(protos):
                d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2
                if d < best:
                    second = best
                    best = d
                    bi = i
                elif d < second:
                    second = d
            d = math.sqrt(best)
            if d < SEED_DIST and math.sqrt(second) - d > SEED_MARGIN:
                seed[y - Y0][x - X0] = bi

    # Buang bintik seed kecil
    seen = [[False] * rw for _ in range(rh)]
    for y in range(rh):
        for x in range(rw):
            if seed[y][x] < 0 or seen[y][x]:
                continue
            c = seed[y][x]
            q = deque([(x, y)])
            seen[y][x] = True
            cells = []
            while q:
                cx, cy = q.popleft()
                cells.append((cx, cy))
                for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    nx, ny = cx + dx, cy + dy
                    if 0 <= nx < rw and 0 <= ny < rh and not seen[ny][nx] and seed[ny][nx] == c:
                        seen[ny][nx] = True
                        q.append((nx, ny))
            if len(cells) < MIN_SEED_COMP:
                for x2, y2 in cells:
                    seed[y2][x2] = -1

    # Topeng interior = closing(seed) + isi lubang tertutup
    mask_im = Image.new('L', (rw, rh), 0)
    mp = mask_im.load()
    for y in range(rh):
        for x in range(rw):
            if seed[y][x] >= 0:
                mp[x, y] = 255
    k = 2 * R_CLOSING + 1
    closed = mask_im.filter(ImageFilter.MaxFilter(k)).filter(ImageFilter.MinFilter(k))
    cp = closed.load()
    inside = [[cp[x, y] > 0 for x in range(rw)] for y in range(rh)]

    outside = [[False] * rw for _ in range(rh)]
    q = deque()
    for x in range(rw):
        for y in (0, rh - 1):
            if not inside[y][x] and not outside[y][x]:
                outside[y][x] = True
                q.append((x, y))
    for y in range(rh):
        for x in (0, rw - 1):
            if not inside[y][x] and not outside[y][x]:
                outside[y][x] = True
                q.append((x, y))
    while q:
        x, y = q.popleft()
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nx, ny = x + dx, y + dy
            if 0 <= nx < rw and 0 <= ny < rh and not inside[ny][nx] and not outside[ny][nx]:
                outside[ny][nx] = True
                q.append((nx, ny))
    for y in range(rh):
        for x in range(rw):
            if not inside[y][x] and not outside[y][x]:
                inside[y][x] = True

    # Isi seluruh interior dengan label seed terdekat (BFS 8 arah)
    lab = [[seed[y][x] if inside[y][x] and seed[y][x] >= 0 else -1 for x in range(rw)] for y in range(rh)]
    dist = [[-1] * rw for _ in range(rh)]
    q = deque()
    for y in range(rh):
        for x in range(rw):
            if lab[y][x] >= 0:
                dist[y][x] = 0
                q.append((x, y))
    nb = ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1))
    while q:
        x, y = q.popleft()
        nd = dist[y][x] + 1
        for dx, dy in nb:
            nx, ny = x + dx, y + dy
            if 0 <= nx < rw and 0 <= ny < rh and inside[ny][nx] and dist[ny][nx] < 0:
                dist[ny][nx] = nd
                lab[ny][nx] = lab[y][x]
                q.append((nx, ny))

    # Sisakan satu komponen utama per kelas; komponen kecil diambil alih tetangga
    def komponen():
        seen = [[False] * rw for _ in range(rh)]
        out = []
        for y in range(rh):
            for x in range(rw):
                if lab[y][x] < 0 or seen[y][x]:
                    continue
                c = lab[y][x]
                dq = deque([(x, y)])
                seen[y][x] = True
                cells = []
                while dq:
                    cx, cy = dq.popleft()
                    cells.append((cx, cy))
                    for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                        nx, ny = cx + dx, cy + dy
                        if 0 <= nx < rw and 0 <= ny < rh and not seen[ny][nx] and lab[ny][nx] == c:
                            seen[ny][nx] = True
                            dq.append((nx, ny))
                out.append((c, cells))
        return out

    for _ in range(12):
        by_class = defaultdict(list)
        for c, cells in komponen():
            by_class[c].append(cells)
        changed = False
        for i in range(len(NAMES)):
            lst = sorted(by_class.get(i, []), key=len, reverse=True)
            for small in lst[1:]:
                if len(small) > 400:
                    continue
                neigh = defaultdict(int)
                for x, y in small:
                    for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                        nx, ny = x + dx, y + dy
                        if 0 <= nx < rw and 0 <= ny < rh and lab[ny][nx] >= 0 and lab[ny][nx] != i:
                            neigh[lab[ny][nx]] += 1
                if neigh:
                    tgt = max(neigh, key=neigh.get)
                    for x, y in small:
                        lab[y][x] = tgt
                    changed = True
        if not changed:
            break

    return lab, rw, rh, protos


def simpul_rdp(points, tol):
    n = len(points)
    if n <= 2:
        return list(range(n))
    keep = [False] * n
    keep[0] = keep[-1] = True
    stack = [(0, n - 1)]
    t2 = tol * tol
    while stack:
        i0, i1 = stack.pop()
        if i1 <= i0 + 1:
            continue
        ax, ay = points[i0]
        bx, by = points[i1]
        dx, dy = bx - ax, by - ay
        denom = dx * dx + dy * dy
        md = -1.0
        mi = -1
        for i in range(i0 + 1, i1):
            px, py = points[i]
            if denom == 0:
                d2 = (px - ax) ** 2 + (py - ay) ** 2
            else:
                t = ((px - ax) * dx + (py - ay) * dy) / denom
                t = max(0.0, min(1.0, t))
                cx, cy = ax + t * dx, ay + t * dy
                d2 = (px - cx) ** 2 + (py - cy) ** 2
            if d2 > md:
                md = d2
                mi = i
        if md > t2:
            keep[mi] = True
            stack.append((i0, mi))
            stack.append((mi, i1))
    return [i for i, v in enumerate(keep) if v]


def buat_geojson(lab, rw, rh, protos):
    warna = [hexc(p) for p in protos]

    def lab_at(x, y):
        if 0 <= x < rw and 0 <= y < rh:
            return lab[y][x]
        return -1

    def vid(x, y):
        return y * (rw + 1) + x

    def xy(v):
        return (v % (rw + 1), v // (rw + 1))

    def lonlat(x, y):
        # koordinat piksel asli -> lon/lat (vertex grid berada 0,5 px di kiri/atas pusat piksel)
        ox = X0 + x - 0.5
        oy = Y0 + y - 0.5
        return (round(LON0 + (ox - LONX0) * LON_SLOPE, 5),
                round(LAT0 + (oy - LATY0) * LAT_SLOPE, 5))

    # 1) Semua sisi batas antar piksel berbeda label (termasuk luar)
    edges = set()

    def add_edge(a, b):
        edges.add((a, b) if a < b else (b, a))

    for y in range(rh):
        for x in range(rw + 1):
            a, b = lab_at(x - 1, y), lab_at(x, y)
            if a != b and not (a < 0 and b < 0):
                add_edge(vid(x, y), vid(x, y + 1))
    for y in range(rh + 1):
        for x in range(rw):
            a, b = lab_at(x, y - 1), lab_at(x, y)
            if a != b and not (a < 0 and b < 0):
                add_edge(vid(x, y), vid(x + 1, y))

    adj = defaultdict(set)
    for a, b in edges:
        adj[a].add(b)
        adj[b].add(a)
    junctions = {v for v, ns in adj.items() if len(ns) != 2}
    used = set()

    def ekey(a, b):
        return (a, b) if a < b else (b, a)

    def simplify_polyline(vs):
        pts = [xy(v) for v in vs]
        return [vs[i] for i in simpul_rdp(pts, RDP_TOL)]

    # 2) Rangkaian batas antara junction (dipakai bersama antarwilayah)
    chains = []
    for v in sorted(junctions):
        for w in sorted(adj[v]):
            if ekey(v, w) in used:
                continue
            chain = [v]
            prev, cur = v, w
            used.add(ekey(prev, cur))
            while True:
                chain.append(cur)
                if cur in junctions:
                    break
                nxt = [z for z in adj[cur] if z != prev][0]
                used.add(ekey(cur, nxt))
                prev, cur = cur, nxt
            chains.append(chain)

    closed_loops = []
    for v in sorted(adj):
        for w in sorted(adj[v]):
            if ekey(v, w) in used:
                continue
            loop = [v]
            prev, cur = v, w
            used.add(ekey(prev, cur))
            while cur != v:
                loop.append(cur)
                nxt = [z for z in adj[cur] if z != prev][0]
                used.add(ekey(cur, nxt))
                prev, cur = cur, nxt
            loop.append(v)
            closed_loops.append(loop)

    chain_map = {}
    for ch in chains:
        chain_map[ekey(ch[0], ch[-1])] = simplify_polyline(ch)
    closed_simplified = {}
    for loop in closed_loops:
        closed_simplified[frozenset(loop)] = loop  # jarang/tidak terjadi di peta ini

    # 3) Loop batas berarah per kelas (kelas selalu di sisi kanan)
    def directed_edges(c):
        out = defaultdict(list)
        for y in range(rh):
            for x in range(rw):
                if lab[y][x] != c:
                    continue
                if lab_at(x, y - 1) != c:
                    out[vid(x, y)].append(vid(x + 1, y))
                if lab_at(x + 1, y) != c:
                    out[vid(x + 1, y)].append(vid(x + 1, y + 1))
                if lab_at(x, y + 1) != c:
                    out[vid(x + 1, y + 1)].append(vid(x, y + 1))
                if lab_at(x - 1, y) != c:
                    out[vid(x, y + 1)].append(vid(x, y))
        return out

    def trace_loops(c):
        avail = {k: list(v) for k, v in directed_edges(c).items()}
        loops = []
        for start in list(avail.keys()):
            while avail.get(start):
                nxt = avail[start].pop(0)
                loop = [start]
                while nxt != start:
                    loop.append(nxt)
                    cand = avail[nxt]
                    if len(cand) == 1:
                        nn = cand.pop(0)
                    else:
                        cx, cy = xy(nxt)
                        px, py = xy(loop[-2])
                        din = (cx - px, cy - py)
                        best = None
                        bi = 0
                        for i, vv in enumerate(cand):
                            vx, vy = xy(vv)
                            dout = (vx - cx, vy - cy)
                            score = 2 * (din[0] * dout[1] - din[1] * dout[0]) + (din[0] * dout[0] + din[1] * dout[1])
                            if best is None or score > best:
                                best = score
                                bi = i
                        nn = cand.pop(bi)
                    nxt = nn
                loop.append(start)
                loops.append(loop)
        return loops

    def simplify_class_loop(loop):
        ring = loop[:-1]
        jidx = [i for i, v in enumerate(ring) if v in junctions]
        if not jidx:
            return closed_simplified.get(frozenset(loop), loop)
        s = jidx[0]
        rot = ring[s:] + ring[:s] + [ring[s]]
        js = [i for i, v in enumerate(rot) if v in junctions]
        out = []
        for k in range(len(js) - 1):
            a, b = rot[js[k]], rot[js[k + 1]]
            simp = chain_map[ekey(a, b)]
            seg = list(simp) if a == simp[0] else list(reversed(simp))
            out.extend(seg[:-1])
        out.append(out[0])
        return out

    def signed_area_px(loop):
        pts = [xy(v) for v in loop]
        s = 0.0
        for i in range(len(pts) - 1):
            s += pts[i][0] * pts[i + 1][1] - pts[i + 1][0] * pts[i][1]
        return s / 2.0

    def point_in_ring(lon, lat, ring):
        inside = False
        j = len(ring) - 1
        for i in range(len(ring)):
            xi, yi = ring[i]
            xj, yj = ring[j]
            if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi:
                inside = not inside
            j = i
        return inside

    def luas_km2(ring):
        lat0 = -6.932
        mx = 111320.0 * math.cos(math.radians(lat0)) / 1000.0
        my = 110574.0 / 1000.0
        s = 0.0
        for i in range(len(ring) - 1):
            x1 = (ring[i][0] - 110.21) * mx
            y1 = (ring[i][1] - lat0) * my
            x2 = (ring[i + 1][0] - 110.21) * mx
            y2 = (ring[i + 1][1] - lat0) * my
            s += x1 * y2 - x2 * y1
        return abs(s) / 2.0

    def pusat_label(c):
        cells = [(x, y) for y in range(rh) for x in range(rw) if lab[y][x] == c]
        cx = sum(x for x, _ in cells) / len(cells)
        cy = sum(y for _, y in cells) / len(cells)
        bx, by = min(cells, key=lambda p: (p[0] - cx) ** 2 + (p[1] - cy) ** 2)
        return [round(LON0 + ((X0 + bx) - LONX0) * LON_SLOPE, 5),
                round(LAT0 + ((Y0 + by) - LATY0) * LAT_SLOPE, 5)]

    features = []
    total_luas = 0.0
    for c, nama in enumerate(NAMES):
        outers = []
        holes = []
        for loop in trace_loops(c):
            area = signed_area_px(loop)
            simp = simplify_class_loop(loop)
            ring = [lonlat(*xy(v)) for v in simp]
            if ring[0] != ring[-1]:
                ring.append(ring[0])
            if area > 0:
                outers.append((abs(area), ring))
            else:
                holes.append((abs(area), ring))
        outers = [o for o in sorted(outers, key=lambda t: t[0], reverse=True) if o[0] >= 4]
        holes = [h for h in holes if h[0] >= 4]
        polys = []
        for _, ring in outers:
            my_holes = [hr for ha, hr in holes if point_in_ring(hr[0][0], hr[0][1], ring)]
            polys.append([ring] + my_holes)
        if len(polys) == 1:
            geom = {'type': 'Polygon', 'coordinates': polys[0]}
        else:
            geom = {'type': 'MultiPolygon', 'coordinates': polys}
        luas = round(sum(luas_km2(p[0]) - sum(luas_km2(h) for h in p[1:]) for p in polys), 3)
        total_luas += luas
        features.append({
            'type': 'Feature',
            'properties': {
                'id': nama.lower().replace(' ', '-'),
                'nama': nama,
                'warna': warna[c],
                'luas_km2': luas,
                'titik_label': pusat_label(c),
            },
            'geometry': geom,
        })
        print('  %-16s luas≈%-5s km²  warna %s' % (nama, ('%.2f' % luas).replace('.', ','), warna[c]))

    gj = {
        'type': 'FeatureCollection',
        'name': 'administrasi-kecamatan-kendal',
        'judul': 'Peta Administrasi Kecamatan Kendal, Kabupaten Kendal',
        'cakupan': '20 desa/kelurahan di Kecamatan Kendal, Kabupaten Kendal, Jawa Tengah',
        'sumber': 'Gambar Peta Administrasi Kecamatan Kendal Kabupaten Kendal (sistem koordinat Geografis, WGS 1984) dari pengguna',
        'metode': 'Digitalisasi warna otomatis dari gambar peta oleh skrip/digitasi-administrasi.py; batas disederhanakan (toleransi 0,85 piksel ≈ 13 m).',
        'catatan': 'Batas hasil digitalisasi bersifat perkiraan/indikatif, bukan batas administrasi resmi. Untuk keperluan hukum/resmi rujuk data batas wilayah dari pemerintah/BIG.',
        'diperbarui': '2026-12-25',
        'features': features,
    }
    print('Total: %d desa/kelurahan, luas perkiraan %.2f km²' % (len(features), total_luas))
    return gj


def main():
    ap = argparse.ArgumentParser(description='Digitasi peta administrasi Kecamatan Kendal ke GeoJSON.')
    ap.add_argument('--input', default=DEFAULT_IN, help='gambar peta sumber (default: skrip/batas-administrasi-kecamatan-kendal.jpg)')
    ap.add_argument('--output', default=DEFAULT_OUT, help='berkas GeoJSON keluaran')
    args = ap.parse_args()
    if not os.path.exists(args.input):
        sys.exit('Gambar sumber tidak ditemukan: ' + args.input)
    im = Image.open(args.input).convert('RGB')
    if im.size != (950, 644):
        print('Peringatan: ukuran gambar %s bukan 950x644; kalibrasi/legenda mungkin tidak cocok.' % (im.size,), file=sys.stderr)
    print('Mendigitasi', args.input)
    lab, rw, rh, protos = buat_label(im)
    gj = buat_geojson(lab, rw, rh, protos)
    os.makedirs(os.path.dirname(os.path.abspath(args.output)), exist_ok=True)
    with open(args.output, 'w', encoding='utf-8') as f:
        json.dump(gj, f, ensure_ascii=False, separators=(',', ':'))
    print('Ditulis:', args.output, '(%d byte)' % os.path.getsize(args.output))


if __name__ == '__main__':
    main()
