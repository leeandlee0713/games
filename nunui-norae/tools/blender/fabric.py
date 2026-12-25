"""천에 그리는 무늬. 길이는 미터, 색은 화면에 보이는 값"""
import numpy as np
from base import Curve, Path, bump, clamp, mix, smooth
from paint import Canvas, blob, curve, fbm, noise, poly, rgb, stroke

INK = rgb('#37333f')
GOLD = rgb('#e3b566')
GOLDD = rgb('#93602f')
RED = rgb('#a93331')
WINE = rgb('#74212d')
CREAM = rgb('#efe5d6')


class Cloth(Canvas):
    """칸 하나. X, Y 는 실제 길이이고 M 은 재질판(윤기, 어둠, 머릿결)"""

    def __init__(self, rect, wm, hm, base, weave=.05, seed=1):
        super().__init__(rect.w, rect.h, base)
        self.U, self.V = rect.grid()
        self.X, self.Y = self.U * wm, self.V * hm
        self.wm, self.hm = wm, hm
        self.px = max(wm / rect.w, hm / rect.h)
        self.M = np.zeros((rect.h, rect.w, 3))
        self.M[:] = [0, .5, .5]
        self.seed = seed
        if weave:
            n = fbm(self.X * 26 + seed, self.Y * 14, seed, 4)
            self.mul(smooth(.0, .7, n), [1 - weave * 2.2] * 3, 1)
            self.put(smooth(.1, .8, -n), np.ones(3), weave * .8)

    def out(self):
        return self.c, self.M

    def loop(self, n=.07):
        """몸을 한 바퀴 두르는 천. 오른쪽 끝을 왼쪽 끝에 맞춰 이음매를 없앤다"""
        w = self.c.shape[1]
        m = max(2, int(w * n))
        k = smooth(m, 0, np.arange(m) + .5)[None, :, None]
        for a in (self.c, self.M):
            v = a[:, w - m:][:, ::-1]
            v += (a[:, :m] - v) * k
        return self

    def shine(self, mask, v=.9):
        k = clamp(mask)
        self.M[..., 0] += (v - self.M[..., 0]) * k

    def grade(self, col, a, b, k=1.0):
        """세로로 물드는 색"""
        return self.put(smooth(a, b, self.V), col, k)

    def fold(self, u, v0, v1, w, k=.35, lean=0.0, lite=True):
        """그려 넣은 주름 하나. 어두운 골과 그 곁의 밝은 등"""
        x = self.U - u - lean * (self.V - v0)
        t = clamp((self.V - v0) / max(v1 - v0, 1e-6))
        s = np.sin(np.pi * np.clip(t, 0, 1)) ** .6 * (self.V >= min(v0, v1)) * (self.V <= max(v0, v1))
        g = np.exp(-(x / (w * (.35 + .65 * t))) ** 2) * s
        self.mul(g, [.70, .66, .74], k * 1.6)
        self.M[..., 1] -= .10 * g * k * 2
        if lite:
            self.put(np.exp(-((x - w * 1.5) / (w * .8)) ** 2) * s, np.ones(3), k * .22)
        return self

    def trim(self, d, z=1.0, red=True, gold=GOLD, line=True):
        """가장자리 금테. d 는 가장자리에서 안쪽으로 잰 거리"""
        p = self.px
        q = lambda a, b: smooth(a * z - p, a * z + p, d) * smooth(b * z + p, b * z - p, d)
        self.put(q(-1, .0165), gold, 1)
        self.shine(q(-1, .0165), .92)
        self.put(q(.0125, .0165), GOLDD, .85)
        self.put(q(-1, .0022), GOLDD, .55)
        self.put(q(.0052, .0072), np.array([1, .93, .70]), .75)
        if red:
            self.put(q(.0165, .0225), RED, 1)
            self.shine(q(.0165, .0225), 0)
        if line:
            self.put(q(.0285, .0312), gold * .92, .95)
            self.shine(q(.0285, .0312), .9)
        return self

    def cloud(self, x, y, r, col=GOLD, w=.0016, flip=1, rot=0.0, metal=.9):
        """불구름 한 송이: 크게 감긴 머리, 길게 흐르는 꼬리, 꼬리에서 갈라져 작게 감긴 싹, 위로 날리는 불꽃 두 갈래"""
        def curl(cx, cy, r0, turns, n):
            a = np.linspace(0, turns * 2 * np.pi, n) - np.pi / 2
            q = r0 * (1 - np.linspace(0, .86, n) ** .92)
            return np.c_[cx + q * np.cos(a), cy + q * np.sin(a)]
        tail = Path([(-4.6, -.30), (-3.5, .12), (-2.35, -.02), (-1.15, -.72), (-.12, -1.0)])(np.linspace(0, 1, 22))
        main = np.concatenate([tail, curl(0, 0, 1.0, 1.55, 44)[1:]])
        bud = np.concatenate([Path([(-3.7, .10), (-3.0, .10), (-2.32, .14)])(np.linspace(0, 1, 9)), curl(-2.22, .74, .60, 1.25, 26)[1:]])
        lick = [Path([(.30, -.98), (1.05, -1.42), (2.15, -1.42)])(np.linspace(0, 1, 11)), Path([(.92, -.42), (1.55, -.74), (2.45, -.62)])(np.linspace(0, 1, 11))]
        c, s = np.cos(rot), np.sin(rot)
        k = 0
        for q, wa, wb, wc in ((main, .12, 1.35, .60), (bud, .15, .95, .50), (lick[0], .95, .85, .08), (lick[1], .90, .75, .08)):
            q = (q * [flip, 1] + [flip * 1.1, 0]) @ np.array([[c, s], [-s, c]]) * r + [x, y]
            t = np.linspace(0, 1, len(q))
            k = np.maximum(k, stroke(self.X, self.Y, q, w * np.interp(t, [0, .36, 1], [wa, wb, wc]), self.px * 1.1))
        self.put(k, col, 1)
        return self.shine(k, metal) if metal else self

    def spiral(self, x, y, r, col=GOLD, w=.0016, flip=1, turns=1.35, tail=2.2, metal=.9, rot=0.0):
        """구름무늬 한 송이: 감긴 머리와 뒤로 흐르는 꼬리"""
        a = np.linspace(0, turns * 2 * np.pi, 46)
        rr = r * (1 - a / (a[-1] * 1.12))
        P = np.stack([rr * np.cos(a + np.pi / 2), rr * np.sin(a + np.pi / 2)], -1)
        t = np.linspace(1, 0, 14)[1:, None]
        T = np.c_[-t * r * tail, r * (1 - .55 * np.sin(t * np.pi * .9)) - .9 * r * t ** 2]
        T = np.concatenate([np.c_[-np.linspace(1, 0, 16) * r * tail, r - r * .75 * (np.linspace(1, 0, 16) ** 1.5)]])
        q = np.concatenate([T, P]) * [flip, 1]
        c, s = np.cos(rot), np.sin(rot)
        q = q @ np.array([[c, s], [-s, c]]) + [x, y]
        ww = w * np.concatenate([np.linspace(.15, 1, 16), np.linspace(1, .55, 46)])
        k = stroke(self.X, self.Y, q, ww, self.px * 1.1)
        self.put(k, col, 1)
        if metal:
            self.shine(k, metal)
        return self

    def flames(self, base, h, n, col=RED, col2=None, seed=0, lean=.12, x0=0.0, x1=None, up=-1, alpha=1.0, edge=GOLD, off=None):
        """밑단에서 타오르는 불꽃. base 는 밑금의 y(m)"""
        r = np.random.default_rng(seed)
        x1 = self.wm if x1 is None else x1
        w = (x1 - x0) / n
        order = np.argsort(r.random(n))
        for i in order:
            H = h * (.55 + .65 * r.random())
            cx = x0 + (i + .5 + r.normal() * .12) * w
            by = base if off is None else base - off(cx / self.wm)
            t = np.linspace(0, 1, 24)
            s = lean * (1 if r.random() > .3 else -1)
            c = cx + w * (s * 2.2 * np.sin(t * np.pi * 1.25) + s * 1.6 * t * t)
            hw = w * .74 * (1 - t) ** .72 * (1 + .30 * np.sin(np.pi * t))
            y = by + up * H * t
            pts = np.concatenate([np.stack([c - hw, y], -1), np.stack([c + hw, y], -1)[::-1]])
            k = poly(self.X, self.Y, pts, self.px * 1.2)
            if edge is not None:
                self.put(poly(self.X, self.Y, pts, self.px * 1.2, None), edge, alpha)
                hw2 = np.maximum(hw - .0024, 0)
                pts2 = np.concatenate([np.stack([c - hw2, y - up * 0], -1), np.stack([c + hw2, y], -1)[::-1]])
                k2 = poly(self.X, self.Y, pts2[:-1], self.px * 1.2)
                self.shine(clamp(k - k2) * alpha, .9)
                k = k2
            self.put(k, col, alpha)
            self.shine(k * alpha, 0)
            if col2 is not None:
                c2 = c + w * .05
                hw3 = hw * .46
                y3 = by + up * H * t * .62
                self.put(poly(self.X, self.Y, np.concatenate([np.stack([c2 - hw3, y3], -1), np.stack([c2 + hw3, y3], -1)[::-1]]), self.px * 2), col2, alpha * .9)
        return self


def ragged(u, n, seed, a=1.0):
    """해진 끝단의 들쭉날쭉함 0..1"""
    r = np.random.default_rng(seed)
    k = r.random(n + 2)
    x = np.asarray(u) * n
    i = np.clip(np.floor(x).astype(int), 0, n)
    f = x - i
    return a * (k[i] * (1 - f) + k[i + 1] * f)


def gold(rect, base='#e6b869', seed=3):
    c = Cloth(rect, .06, .06, rgb(base), .02, seed)
    c.M[..., 0] = 1
    n = fbm(c.X * 90, c.Y * 60, seed, 3)
    c.mul(smooth(.1, .8, n), [.86, .78, .70], .5)
    return c


def leather(rect, wm=.12, hm=.12, base='#6d4a38', seed=4):
    c = Cloth(rect, wm, hm, rgb(base), .05, seed)
    c.M[..., 0] = .45
    n = fbm(c.X * 60, c.Y * 60, seed, 4)
    c.mul(smooth(.15, .6, n), [.80, .74, .72], .6)
    c.put(smooth(.25, .7, -n), np.array([.86, .66, .50]), .16)
    return c
