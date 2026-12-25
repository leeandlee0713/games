"""어떤 인물이 있고 어떤 그림판을 쓰는지"""
import numpy as np
import folk_paint
import goat_paint
import hero_paint
import paint

KINDS = dict(hero={}, buck={}, doe={}, folk=dict(files=['folk-man', 'folk-woman', 'folk-kid', 'folk-elder', 'folk-top', 'folk-face1', 'folk-face2', 'folk-face3', 'folk-face4'], box=[[-1.5, -.3, -1.5], [3.0, 3.0, 3.0]]))
_c = {}


def of(fn, i):
    if fn not in _c:
        _c[fn] = fn()
    return _c[fn][i]


def second():
    """마을 사람 그림판과 둘째 색 자리. 얼굴과 머리 칸은 둘째 색을 쓰지 않는다"""
    from layout import CELLS, FOLK
    a, m = of(folk_paint.main, 0), of(folk_paint.main, 1)[..., 2].copy()
    for k in CELLS + ['white', 'lash', 'brow', 'rim', 'ink', 'hairA', 'hairB']:
        r = FOLK[k]
        m[r.y:r.y + r.h, r.x:r.x + r.w] = 0
    return np.concatenate([a, (np.round(m * 17) / 17)[..., None]], -1)


FACES = (1020, 1024)


def cloth():
    """얼굴 칸을 비운 나머지. 얼굴은 색이 곱게 번지므로 따로 무손실로 담는다"""
    a = second().copy()
    h, w = FACES
    a[:h, :w, :3] = a[:h, :w, :3].mean((0, 1))
    return a


def half(a):
    return (a[::2, ::2] + a[1::2, ::2] + a[::2, 1::2] + a[1::2, 1::2]) / 4


PICS = dict(
    hero=lambda: (of(hero_paint.main, 0), 90),
    heromsk=lambda: (half(of(hero_paint.main, 1)), 86),
    goat=lambda: (of(goat_paint.main, 0), 90),
    goatmsk=lambda: (half(of(goat_paint.main, 1)), 84),
    folk=lambda: (cloth(), 90),
    folkface=lambda: (second()[:FACES[0], :FACES[1]], None),
    folkmsk=lambda: (half(of(folk_paint.main, 1)), 84),
    shade=lambda: (np.repeat(paint.shade(256, None)[..., None], 3, -1), None),
)
