"""그림판 나누기. 그물을 짜는 쪽과 그리는 쪽이 함께 쓴다"""
from base import Rect


def pack(free, items):
    """빈 네모들에 칸을 채워 넣는다. 짧은 변이 가장 덜 남는 자리를 고른다"""
    out = {}
    for n, w, h in sorted(items, key=lambda i: -(i[1] * i[2]) - 4 * max(i[1], i[2]) ** 2):
        best = None
        for f in free:
            if f[2] >= w and f[3] >= h:
                k = (min(f[2] - w, f[3] - h), max(f[2] - w, f[3] - h))
                if best is None or k < best[0]:
                    best = (k, f)
        if not best:
            raise ValueError(f'그림판이 찼다: {n} {w}x{h}')
        x, y = best[1][:2]
        out[n] = (x, y, w, h)
        nf = []
        for a, b, c, d in free:
            if x >= a + c or x + w <= a or y >= b + d or y + h <= b:
                nf.append((a, b, c, d))
                continue
            if x > a:
                nf.append((a, b, x - a, d))
            if x + w < a + c:
                nf.append((x + w, b, a + c - x - w, d))
            if y > b:
                nf.append((a, b, c, y - b))
            if y + h < b + d:
                nf.append((a, y + h, c, b + d - y - h))
        free = [f for i, f in enumerate(nf) if f[2] > 8 and f[3] > 8 and not any(j != i and g[0] <= f[0] and g[1] <= f[1] and g[0] + g[2] >= f[0] + f[2] and g[1] + g[3] >= f[1] + f[3] and (g != f or j < i) for j, g in enumerate(nf))]
    return out


class Sheet:
    def __init__(self, size, fixed, free=(), items=()):
        self.size = size
        self.r = {n: Rect(*q, size) for n, q in {**fixed, **pack(list(free), items)}.items()}

    def __getitem__(self, k):
        return self.r[k]

    def norm(self, k):
        r = self.r[k]
        s = self.size
        return [(r.x + r.pad) / s, (r.y + r.pad) / s, (r.w - 2 * r.pad) / s, (r.h - 2 * r.pad) / s]


HERO = Sheet(2048, dict(
    face=(0, 0, 1024, 820), iris=(0, 820, 204, 204), white=(204, 820, 220, 180), lash=(424, 820, 400, 60), brow=(424, 880, 256, 44), rim=(680, 880, 24, 24), ink=(832, 820, 180, 48),
    hairA=(1024, 0, 512, 384), hairB=(1536, 0, 512, 640), cord=(1024, 384, 64, 64), gold=(1088, 384, 96, 96), steel=(1184, 384, 96, 96), leather=(1280, 384, 96, 96), glow=(1376, 384, 64, 64), fur=(1376, 448, 160, 128),
), free=[(0, 1024, 2048, 1024), (1024, 576, 512, 448), (1536, 640, 512, 384), (704, 880, 320, 144)], items=[
    ('robe', 704, 352), ('collar', 640, 44), ('tailBL', 288, 600), ('tailBR', 288, 600), ('tailFL', 256, 540), ('tailFR', 224, 470),
    ('lining', 192, 256), ('peplum', 512, 120), ('sleeve', 320, 208), ('under', 192, 300), ('pants', 256, 380), ('boot', 288, 384),
    ('bracer', 256, 150), ('wrapc', 256, 150), ('belt', 384, 40), ('sash', 512, 76), ('swrap', 512, 116), ('stail', 144, 760), ('cape', 560, 176),
    ('tube', 256, 112), ('glove', 176, 176), ('sashend', 72, 320), ('nail', 56, 72),
])

GOAT = Sheet(1024, {}, free=[(0, 0, 1024, 1024)], items=[
    ('side', 620, 532), ('head', 300, 236), ('nose', 150, 150), ('eye', 176, 116), ('tuftA', 120, 170), ('tuftB', 120, 170), ('tuftC', 104, 150),
    ('coat', 620, 300), ('bib', 380, 130), ('cuff', 260, 150), ('horn', 110, 420), ('earI', 104, 150), ('earO', 104, 150), ('hoof', 64, 64),
])

# 산양 가슴털의 큰 털끝: (앞에서 잰 각도, 끝의 길이, 왼쪽 잔털끝, 오른쪽 잔털끝)
MANE = dict(
    coat=[(-172, .80, .0, .4), (-128, .88, .5, .0), (-84, .95, .0, .6), (-44, 1.01, .5, .0), (4, 1.13, .45, .55), (50, 1.02, .0, .5), (92, .94, .6, .0), (138, .87, .0, .5)],
    bib=[(-152, .87, 0, 0), (-107, .945, 0, 0), (-65, 1.00, 0, 0), (-21, 1.085, 0, 0), (28, 1.09, 0, 0), (71, 1.00, 0, 0), (115, .93, 0, 0), (170, .86, 0, 0)],
)

# 얼굴 칸. 사람마다 칸만 바꿔 쓴다. 주름과 흉터가 없는 얼굴은 넷이 한 칸을 나누어 쓴다
CELL = (256, 204)
CELLS = [f'face{i}' for i in range(19)] + [f'soft{i}' for i in range(8)]
FOLK = Sheet(2048, {**{f'face{i}': (i % 4 * 256, i // 4 * 204, 256, 204) for i in range(19)}, **{f'soft{i}': (768 + i % 2 * 128, 816 + i // 2 * 102, 128, 102) for i in range(4)}}, free=[(1024, 0, 1024, 2048), (0, 1024, 1024, 1024)], items=[
    *[(f'soft{i}', 128, 102) for i in range(4, 8)], ('ink', 144, 32),
    ('iris', 112, 112), ('white', 112, 96), ('lash', 240, 36), ('brow', 160, 28), ('rim', 16, 16), ('hairA', 360, 352), ('hairB', 200, 352),
    ('jack', 640, 320), ('jack2', 600, 290), ('collar', 480, 36), ('neck', 300, 48), ('sleeve', 300, 280), ('skirt', 720, 380), ('robe', 640, 300), ('tails', 560, 190), ('pants', 232, 320), ('wraps', 232, 260),
    ('sock', 200, 150), ('straw2', 360, 36), ('gslv', 240, 260), ('fleece', 380, 130), ('boot', 256, 280), ('sash', 480, 68), ('belt', 360, 36), ('end', 64, 230), ('shawl', 520, 200), ('muff', 380, 104), ('muffend', 104, 340),
    ('fur', 150, 110), ('tassel', 48, 150), ('straw', 300, 150), ('hat', 230, 200), ('wood', 88, 230), ('metal', 80, 80), ('leather', 80, 80), ('plain', 80, 80), ('glow', 40, 40),
    ('gjack', 280, 140), ('chest', 520, 212), ('plate', 220, 110), ('tasset', 220, 280), ('tabard', 150, 350), ('pleat', 480, 180), ('bracer', 200, 150), ('quilt', 460, 226), ('hide', 170, 330), ('cape', 360, 400), ('apron', 190, 240), ('paper', 120, 88), ('stew', 48, 48), ('baby', 120, 120), ('gold', 80, 80), ('cream', 48, 48), ('herb', 48, 48), ('dark', 40, 40), ('sky', 40, 40),
])
