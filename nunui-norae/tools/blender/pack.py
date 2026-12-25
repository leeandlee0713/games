"""블렌더에서 나온 그물을 눌러 담고 그림판을 그려 src/assets/cast.js 로 묶는다"""
import base64
import glob
import io
import json
import os
import sys
import zlib
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)


def octa(n):
    n = n / np.maximum(np.abs(n).sum(-1, keepdims=True), 1e-9)
    e = n[:, :2].copy()
    lo = n[:, 2] < 0
    s = np.where(n[:, :2] >= 0, 1.0, -1.0)
    e[lo] = ((1 - np.abs(n[:, 1::-1])) * s)[lo]
    return e


def order(T, n):
    """꼭짓점을 쓰는 차례로 다시 세워 그래픽카드가 덜 헤매게 한다"""
    seen = -np.ones(n, int)
    f = T.ravel()
    u, i = np.unique(f, return_index=True)
    s = u[np.argsort(i)]
    seen[s] = np.arange(len(s))
    return s, seen[T]


BV, BI, KN = 48, 96, 300
# 표정이 옮기는 거리의 눈금. src/cast/toon.glsl.js 의 MO_STEP 과 같아야 한다
MO = .0001
# quick: 모양만 얼른 볼 때. 덜 눌러 담지만 펴면 똑같다
QUICK = 'quick' in sys.argv
wrap = lambda d: (d + 32768) % 65536 - 32768
fold = lambda d: np.where(d < 0, -d * 2 - 1, d * 2)


def unit(v):
    l = np.linalg.norm(v, axis=1, keepdims=True)
    return np.where(l > 1e-12, v / np.maximum(l, 1e-12), [0, 1, 0])


def guess(q, k, T):
    """세모에서 짐작한 꼭짓점 법선. src/cast/unpack.js 가 끝자리까지 같은 셈을 한다"""
    f = np.cross((q[T[:, 1]] - q[T[:, 0]]) * k, (q[T[:, 2]] - q[T[:, 0]]) * k)
    m = np.zeros((len(q), 3))
    np.add.at(m, T.ravel(), np.repeat(f, 3, axis=0))
    return unit(m)


def near(n, N):
    """법선 N 을 짐작한 법선 n 에 붙인 자로 다시 잰다"""
    s = np.where(n[:, 2] >= -1e-6, 1.0, -1.0)
    a = -1 / (s + n[:, 2])
    b = n[:, 0] * n[:, 1] * a
    t = np.stack([1 + s * n[:, 0] ** 2 * a, s * b, -s * n[:, 0]], -1)
    u = np.stack([b, s + n[:, 1] ** 2 * a, -n[:, 1]], -1)
    return np.stack([(N * t).sum(1), (N * u).sum(1), (N * n).sum(1)], -1)


class Blob:
    """그물을 겹마다 모아 적는다. 자리와 무늬 자리는 이웃 네모로, 법선은 세모로 짐작하고 어긋난 만큼만 남긴다"""

    ORDER = ('Im', 'I', 'Pm', 'P', 'Um', 'U', 'N', 'B', 'W', 'X', 'S', 'Q', 'M')

    def __init__(self):
        self.g = {k: [] for k in self.ORDER}
        self.n = 0
        self.rows = 0

    def room(self, bytes_):
        """펼친 뒤 놓일 자리"""
        while self.n % 4:
            self.n += 1
        at = self.n
        self.n += bytes_
        return at

    def two(self, k, d):
        d = fold(wrap(d))
        for c in range(d.shape[1]):
            self.g[k] += [(d[:, c] & 255).astype(np.uint8), (d[:, c] >> 8).astype(np.uint8)]

    def grid(self, k, q, most=140):
        """묶음마다 앞줄, 앞줄의 기울기, 이웃 네모 가운데 가장 잘 맞는 짐작을 고른다"""
        q = q.astype(np.int64)
        n = len(q)
        cost = lambda r: np.add.reduceat(np.log2(1 + 2 * np.abs(wrap(r))).sum(1), np.arange(0, n, BV))
        idx = np.arange(n) // BV
        d1 = np.diff(q, axis=0, prepend=0)
        res, best = d1.copy(), cost(d1)
        mode = np.zeros(len(best), np.uint8)
        for w in range(1, min(12 if QUICK else most, n - 1)):
            r = d1.copy()
            if w == 1:
                r[1:] -= d1[:-1]
            else:
                r[w:] = q[w:] - q[:-w]
                r[w + 1:] -= q[w:-1] - q[:-w - 1]
            c = cost(r)
            k_ = c < best - 4
            if k_.any():
                best = np.where(k_, c, best)
                mode[k_] = w
                on = k_[idx]
                res[on] = r[on]
        self.g[k + 'm'].append(mode)
        self.two(k, res)

    def index(self, f):
        f = f.astype(np.int64)
        n = len(f)
        at = np.arange(0, n, BI)
        idx = np.arange(n) // BI
        res = best = None
        mode = np.zeros(len(at), np.uint8)
        for m, back in enumerate((0, 3, 6, 12)):
            if back:
                r = f.copy()
                r[back:] -= f[:-back]
            else:
                r = np.maximum.accumulate(np.r_[-1, f])[:-1] + 1 - f
            new = np.r_[np.ones(6, bool), r[6:] != r[:-6]][:n]
            c = np.add.reduceat((np.log2(1 + 2 * np.abs(r)) + 1) * new, at)
            if best is None:
                res, best = r.copy(), c
                continue
            k = c < best
            best = np.where(k, c, best)
            mode[k] = m
            res[k[idx]] = r[k[idx]]
        self.g['Im'].append(mode)
        self.two('I', res[:, None])

    def bytes(self, k, a):
        d = np.diff(a.astype(np.int64), axis=0, prepend=0)
        self.g[k] += [(d[:, c] & 255).astype(np.uint8) for c in range(a.shape[1])]

    def all(self):
        return b''.join(x.tobytes() for k in self.ORDER for x in self.g[k])


def moves(blob, mo, P):
    """표정과 입모양. 움직이는 점마다 표의 줄 하나를 갖는다. 왼쪽 점은 오른쪽 짝의 줄을 뒤집어 쓴다"""
    q = np.round(mo / MO).astype(np.int64)
    n, K = q.shape[:2]
    on = np.abs(q).reshape(n, -1).max(1) > 0
    left = on & (P[:, 0] < -1e-6)
    q[left, :, 0] *= -1
    q = q.reshape(n, -1)
    row, rows = np.zeros(n, np.int64), []
    for i in np.where(on & ~left)[0]:
        rows.append(q[i])
        row[i] = len(rows)
    R = np.where(on & ~left)[0]
    for i in np.where(left)[0]:
        d = np.abs(P[R] - P[i] * [-1, 1, 1]).max(1)
        c = R[d < 2e-5]
        k = np.abs(q[c] - q[i]).max(1) if len(c) else np.array([9])
        if k.min() <= 1:
            row[i] = -row[c[k.argmin()]]
        else:
            rows.append(q[i])
            row[i] = -len(rows)
    # 줄 번호는 앞 번호의 다음이기 쉬우므로 어긋난 만큼만 적는다
    out, last = np.zeros(n, np.int64), 0
    for i in np.where(row)[0]:
        a = abs(row[i])
        r = a - last - 1
        out[i] = 1 + 2 * (-r * 2 - 1 if r < 0 else r * 2) + (row[i] < 0)
        last = a
    assert out.max() < 65536
    blob.g['Q'] += [(out & 255).astype(np.uint8), (out >> 8).astype(np.uint8)]
    T = np.array(rows).reshape(-1, K, 3)
    for j in range(K):
        blob.two('M', np.diff(T[:, j], axis=0, prepend=0))
    at = blob.rows
    blob.rows += len(T)
    return [at, len(T)], row, T


def mesh(blob, d, morph=False, box=None):
    P, T = d['P'], d['T'].astype(int)
    # 겉이 바깥을 보도록 세모가 도는 쪽을 살갗의 방향에 맞춘다
    f = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    k = np.linalg.norm(f, axis=1)
    bad = (f * d['N'][T].mean(1)).sum(1) < -.1 * k
    T[bad] = T[bad][:, [0, 2, 1]]
    T = T[k > 1e-12]
    s, T = order(T, len(P))
    g = lambda k: d[k][s]
    P = P[s]
    lo, hi = P.min(0), P.max(0)
    sz = np.maximum(hi - lo, 1e-6)
    if box:
        lo, sz = np.array(box[0], float), np.array(box[1], float)
        assert (P >= lo).all() and (P <= lo + sz).all()
    n = len(P)
    assert n < 65536, n
    lo, sz = lo.round(5), sz.round(5)
    W = g('W')
    top = np.argsort(-W, axis=1)[:, :4]
    w = np.take_along_axis(W, top, 1)
    w = w / np.maximum(w.sum(1, keepdims=True), 1e-9)
    wq = np.round(w * 51).astype(int) * 5
    wq[:, 0] += 255 - wq.sum(1)
    top[wq == 0] = 0
    # 0.08 mm 보다 잔 자리는 눈에 띄지 않으므로 버린다
    st = np.maximum(1, np.floor(.00008 / (sz / 65535))).astype(int)
    qp = np.clip(np.round((P - lo) / sz * 65535 / st), 0, 65535 // st).astype(np.int64)
    aX = np.stack([g('mat'), g('slot'), np.round(np.clip(g('ao'), 0, 1) * 63.75) * 4, np.round(np.clip(g('line') / 2, 0, 1) * 31.875) * 8], -1).round().clip(0, 255).astype(np.uint8)
    o = dict(n=n, t=len(T), lo=lo.tolist(), sz=sz.tolist(), st=st.tolist())
    for k, b in (('P', 8), ('N', 8), ('U', 4), ('B', 4), ('W', 4), ('X', 4)):
        o[k] = blob.room(n * b)
    blob.index(T.ravel())
    blob.grid('P', qp)
    blob.grid('U', np.round(np.clip(g('UV'), 0, 1) * 65535 / 8).astype(np.int64), 100)
    blob.two('N', np.round(octa(near(guess(qp * st, sz / 65535, T), g('N'))) * KN).astype(np.int64))
    blob.bytes('B', top)
    blob.bytes('W', wq)
    blob.bytes('X', aX)
    if morph and 'shut' in d and np.abs(d['shut']).max() > 0:
        o['S'] = blob.room(n * 8)
        blob.two('S', np.diff(np.clip(np.round(g('shut') / .05 * 2047), -2047, 2047).astype(np.int64), axis=0, prepend=0))
    row = table = None
    if morph and 'mo' in d:
        assert 'S' in o
        o['M'], row, table = moves(blob, g('mo'), P)
    o['I'] = blob.room(len(T) * 6)
    if CHECK is not None:
        CHECK.append(dict(P=qp * st, N=g('N'), T=T, U=np.round(np.clip(g('UV'), 0, 1) * 65535 / 8) * 8, B=top, W=wq, X=aX))
        if row is not None:
            CHECK[-1].update(Q=row, M=table)
    return o


CHECK = None


def b64(b):
    return base64.b64encode(b).decode()


def webp(a, quality=90, lossless=False):
    im = Image.fromarray(np.clip(np.round(a * 255), 0, 255).astype(np.uint8))
    f = io.BytesIO()
    im.save(f, 'WEBP', quality=quality, method=2 if QUICK else 5, lossless=lossless, exact=True)
    return f.getvalue(), im


def main():
    global CHECK
    import looks
    if 'check' in sys.argv:
        CHECK = []
    out = os.path.join(ROOT, '.dev', 'bl')
    blob = Blob()
    meta = dict(kinds={})
    pics = {}
    for name, spec in looks.KINDS.items():
        k = None
        for f in spec.get('files', [name]):
            f = os.path.join(out, f'{f}.npz')
            if not os.path.exists(f):
                continue
            z = np.load(f, allow_pickle=True)
            info = json.loads(str(z['info']))
            if k is None:
                k = dict(skel=info['skel'], parts={}, **{x: info[x] for x in info if x not in ('skel', 'parts')})
            k.setdefault('roots', {}).update(info.get('roots', {}))
            by = {}
            for a in z.files:
                p, _, q_ = a.rpartition('/')
                by.setdefault(p, {})[q_] = a
            for p in info['parts']:
                assert p not in k['parts'], f'같은 조각이 둘: {p}'
                k['parts'][p] = mesh(blob, {q_: z[a] for q_, a in by[p].items()}, True, spec.get('box'))
        if k is None:
            continue
        if spec.get('box'):
            k['box'] = spec['box']
        meta['kinds'][name] = k
    for name, fn in looks.PICS.items():
        a, ql = fn()
        b, im = webp(a, 60 if ql is None else ql, ql is None)
        im.save(os.path.join(out, f'{name}.png'))
        pics[name] = b
    # 표정 표는 텍스처 한 장에 담는다. 한 줄이 모양 수만큼의 칸이고, 옆으로 여러 줄을 나란히 놓는다
    from head import MORPHS
    w = 1024 // len(MORPHS)
    h = -(-blob.rows // w)
    meta['mo'] = dict(names=MORPHS, rows=blob.rows, w=w, h=h, at=blob.room(w * len(MORPHS) * h * 8))
    meta['bytes'] = blob.n
    press = lambda b: (lambda c: c.compress(b) + c.flush())(zlib.compressobj(2 if QUICK else 9, zlib.DEFLATED, -15))
    raw = press(blob.all())
    print('겹마다', {k: len(press(b''.join(x.tobytes() for x in blob.g[k]))) // 1024 for k in blob.ORDER}, 'KB, 표정 줄', blob.rows)
    js = '// tools/blender/pack.py 가 만든 파일. 직접 고치지 않는다\n'
    js += f'export const META = {json.dumps(meta, separators=(",", ":"))};\n'
    js += f'export const MESH = "{b64(raw)}";\n'
    js += 'export const PICS = {' + ','.join(f'"{n}":"{b64(b)}"' for n, b in pics.items()) + '};\n'
    if CHECK is not None:
        with open(os.path.join(out, 'check.bin'), 'wb') as f:
            for c in CHECK:
                for k, t in (('P', '<u2'), ('N', '<f4'), ('T', '<u2'), ('U', '<u2'), ('B', 'u1'), ('W', 'u1'), ('X', 'u1'), ('Q', '<i2'), ('M', '<i2')):
                    if k in c:
                        f.write(np.asarray(c[k]).astype(t).tobytes())
    p = os.path.join(ROOT, 'src', 'assets', 'cast.js')
    open(p, 'w', encoding='utf8', newline='\n').write(js)
    print('그물', len(raw) // 1024, 'KB', {n: len(b) // 1024 for n, b in pics.items()}, '전체', len(js) // 1024, 'KB')
    for n, k in meta['kinds'].items():
        ps = k['parts']
        print(n, {p: (m['n'], m['t']) for p, m in ps.items()} if len(ps) < 12 else {x: (len([p for p in ps if p.endswith(x)]), sum(m['t'] for p, m in ps.items() if p.endswith(x))) for x in ('/a', '/b', '/c')}, '뼈', len(k['skel']['names']))


if __name__ == '__main__':
    if 'paint' in sys.argv:
        import looks
        for fn in looks.PICS.values():
            fn()
    else:
        main()
