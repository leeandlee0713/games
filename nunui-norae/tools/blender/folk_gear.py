"""감시관의 갑옷과 마을 사람의 덧옷"""
import numpy as np
from base import *
from cloth import *
from hair import lock
from hero_wear import out
from layout import FOLK as R
from mats import *

SK, HR, TOP, LOW, PNT, SSH, WRP, HAT, LTH, TRM, MTL, IRS, UND, CPE = range(1, 15)


def fl(name, u=.5, v=.5, s=.25):
    return lambda U, V: R[name](clamp(u + (np.asarray(U) - .5) * s), clamp(v + (np.asarray(V) - .5) * s))


def tx(name, a=1.0, b=1.0, c=0.0, d=0.0):
    return lambda U, V: R[name](clamp(c + np.asarray(U) * a), clamp(d + np.asarray(V) * b))


GOLD = fl('metal')
#            뿌리에서 끝까지의 너비: 밑은 넓게 겹치고 끝은 붓끝처럼 모인다
CLUMP = [(0, .92), (.28, 1.0), (.58, .74), (.82, .38), (1, .015)]


def furs(m, base, side, down, n, w, L, W, rng, slot=CPE, lift=.30, curl=.30, lean=.35, seg_=5, k=4, line=.55, tex='fur', th=.52, ao=(.42, 1.0), mat=FUR, closed=True, var=.16):
    """털 한 줄. base(t) 자리, side(t) 겉이 바라볼 쪽, down(t) 눕는 쪽. 가닥마다 휘는 쪽과 길이가 다르다"""
    if LOD[0] < 1:
        n, w, seg_, k = max(5, int(n * LOD[0] ** .6)), w / LOD[0] ** .55, 3 if LOD[0] > .4 else 2, 2
    for i in range(n):
        t = (i + .5 + rng.normal() * .12) / n if closed else clamp((i + rng.normal() * .10) / max(n - 1, 1))
        b, o, d = np.asarray(base(t), float).reshape(3), unit(np.asarray(side(t), float).reshape(3)), unit(np.asarray(down(t), float).reshape(3))
        l = L * (1 + rng.normal() * var)
        s = unit(np.cross(o, d)) * l
        a = lean * (.75 + .5 * rng.random()) * (1 if rng.random() > .22 else -.8)
        q = [b - d * l * .12, b + d * l * .24 + o * l * lift * .62 + s * a * .10, b + d * l * .62 + o * l * lift * .80 + s * a * .42, b + d * l * .98 + o * l * (lift * .80 + curl * .28) + s * a * .95]
        lock(m, q, w * (1 + rng.normal() * .14), W(t) if callable(W) else W, tx(tex), mat, th=th, up=o, n=seg_, k=k, ridge=0, back=.25, ao=ao, line=line, slot=slot, width=CLUMP)
    return m


def fleece(m, base, side, down, n, L, W, rng, slot=CPE, bulge=.10, lift=.30, curl=.25, valley=.50, lean=.16, sway=.26, var=.15, K=4, rows=5, soft=.60, ao=(.76, 1.0), closed=True, under=True, line=1.0, mat=FUR, th=.16, uv=None, size=None, full=None):
    """톱니처럼 갈라진 털 한 겹. base(t) 뿌리 자리, side(t) 겉이 바라볼 쪽, down(t) 눕는 쪽. 이웃한 뭉치가 골을 함께 써서 틈이 없다.
    bulge, lift, curl, th 는 길이 L 에 대한 비율. full(t) 는 부푼 정도로, 0 이면 무엇에 눌린 듯 납작하다"""
    q = LOD[0]
    if q < 1:
        n, K, rows = max(3, int(round(n * (.70 if q > .4 else .5)))), 2, 3 if q > .4 else 2
    e = (np.arange(n + 1) + np.r_[rng.normal(size=n) * .10, 0]) / n
    e[0], e[-1] = (e[0], e[0] + 1) if closed else (0, 1)
    l = L * (1 + np.clip(rng.normal(size=n), -1.6, 1.6) * var)
    if size:
        l = l * np.array([size((i + .5) / n) for i in range(n)])
    s = sway + lean * rng.normal(size=n)
    T, U, H, D, I = [], [], [], [], []
    for i in range(n):
        p = (i - 1) % n if closed or i else i
        for c in range(K + 1):
            u = c / K
            j = p if c == 0 else (i + 1) % n if (c == K and (closed or i < n - 1)) else i
            tip = 1 - abs(2 * u - 1)
            T.append(e[i] + (e[i + 1] - e[i]) * u)
            U.append(u)
            H.append(l[i] * (valley + (1 - valley) * tip ** 1.12) if 0 < c < K else valley * (l[i] + l[j]) / 2)
            D.append(s[i] * l[i] * tip)
            I.append(i)
    T, U, H, D, I = map(np.array, (T, U, H, D, I))
    f3 = lambda f: np.stack([np.asarray(f(t % 1 if closed else clamp(t)), float).reshape(3) for t in T])
    b, o, d = f3(base), unit(f3(side)), unit(f3(down))
    o = unit(o - d * (o * d).sum(1, keepdims=True) * .6)
    g = unit(np.cross(o, d))
    v = np.linspace(0, 1, rows + 1)
    k = v[None] * (H / L)[:, None]
    pf = np.array([full(t % 1 if closed else clamp(t)) for t in T])[:, None] if full else np.ones((len(T), 1))
    p1 = unit(d + o * lift * 2 * pf) * L * .5
    p2 = p1 + unit(d - o * curl * pf) * L * .5
    env = np.sin(PI * (.10 + .80 * v)) ** .8
    P = b[:, None] + 2 * (k * (1 - k))[..., None] * p1[:, None] + (k ** 2)[..., None] * p2[:, None] + o[:, None] * (bulge * pf * L * (1 - (2 * U - 1) ** 2)[:, None] * env[None])[..., None] + g[:, None] * (D[:, None] * v[None] ** 1.6)[..., None]
    # 골을 함께 쓰는 줄끼리 법선을 고르게 나눈다
    du = np.zeros_like(P)
    M = K + 1
    for i in range(n):
        a = slice(i * M, (i + 1) * M)
        du[a] = np.gradient(P[a], axis=0)
    dv = np.gradient(P, axis=1)
    N = np.cross(du, dv)
    N *= np.sign((N * o[:, None]).sum(-1, keepdims=True) + 1e-9)
    N = unit(N)
    for i in range(n if closed else n - 1):
        x, y = i * M + K, ((i + 1) % n) * M
        N[x] = N[y] = unit(N[x] + N[y])
    N = unit(N * (1 - soft) + unit(o + d * .10)[:, None] * soft)
    A = mix(ao[0], ao[1], smooth(0, .42, v))[None] * (1 - .16 * (np.abs(2 * U - 1) ** 3)[:, None] * (1 - v[None]))
    A = A * np.ones(P.shape[:2])
    Q = P - o[:, None] * (th * L * np.sin(PI * clamp(v * .5 + .5)) ** .7)[None, :, None]
    if callable(W):
        w = np.stack([np.asarray(W(t % 1 if closed else clamp(t))).reshape(-1)[:NB] for t in T])
        w = np.repeat(w[:, None], rows + 1, 1).reshape(-1, NB)
    else:
        w = W
    C = cells(n * M - 1, rows)
    col = np.repeat(np.arange(n * M - 1), rows * 2)
    C = C[(col % M) != K]
    r, V = 4, np.broadcast_to(v, P.shape[:2])
    face = uv or R['fleece']
    uv = face(np.broadcast_to(((I % r + U) / r)[:, None], P.shape[:2]), V)
    fl_ = (np.cross(P[1, 0] - P[0, 0], P[0, 1] - P[0, 0]) @ o[0]) < 0
    ln = line * smooth(-.05, .25, V)
    m.add(P, C, uv, w, mat, N, slot, ao=A, line=ln, flip=fl_)
    if under and q > .4:
        m.add(Q, C, face(np.broadcast_to(((I % r + U) / r)[:, None], P.shape[:2]), .15 + .25 * V), w, mat, np.broadcast_to(-o[:, None], P.shape), slot, ao=.55, line=ln, flip=not fl_)
    return m


class Gear:
    def edge(self, g, us, vs, r, W, slot=MTL, mat=METAL, tex=None, n=26, closed=False, lift=0.0, sides=6):
        """곡면의 가장자리를 따라 도는 테"""
        us, vs = np.asarray(us, float), np.asarray(vs, float)
        p = g(us, vs)
        if lift:
            e = 1e-3
            nn = unit(np.cross(g(clamp(us + e), vs) - g(clamp(us - e), vs), g(us, clamp(vs + e)) - g(us, clamp(vs - e))))
            nn *= np.sign((nn * p * [1, 0, 1]).sum(-1).sum())
            p = p + nn * lift
        cord(self.m, p, r, W, tex or GOLD, mat, n=n, sides=sides, slot=slot, closed=closed)

    def stud(self, c, n, r, W, h=.5, slot=MTL, sides=9):
        """둥근 못머리"""
        lathe(self.m, c, n, [(r * 1.05, -.002), (r, r * .18), (r * .74, r * h * .82), (r * .36, r * h), (0, r * h * 1.04)], W, GOLD, METAL, sides, slot=slot)

    # ── 가슴과 등 ──
    def cuirass(self):
        """가슴받이와 등받이. 가죽을 여러 겹 눌러 만들고 금테를 둘렀다"""
        m, f, tw = self.m, self.f, self.f.tw(.18)
        for back in (0, 1):
            if not back:
                A = 1.30
                top = Curve([(-1.30, 1.255), (-1.10, 1.300), (-.76, 1.348), (-.50, 1.336), (-.22, 1.300), (0, 1.286), (.22, 1.300), (.50, 1.336), (.76, 1.348), (1.10, 1.300), (1.30, 1.255)])
                low = Curve([(-1.30, 1.090), (-.70, 1.082), (-.30, 1.066), (0, 1.046), (.30, 1.066), (.70, 1.082), (1.30, 1.090)])
            else:
                A = 1.34
                top = Curve([(-1.34, 1.255), (-1.10, 1.305), (-.72, 1.356), (0, 1.346), (.72, 1.356), (1.10, 1.305), (1.34, 1.255)])
                low = Curve([(-1.34, 1.090), (-.6, 1.078), (0, 1.060), (.6, 1.078), (1.34, 1.090)])

            def g(U, V, A=A, top=top, low=low, back=back):
                a = (np.asarray(U, float) - .5) * 2 * A
                y = mix(top(a), low(a), V)
                pf = .009 * bump(y, 1.240, .062) * bump(np.abs(a), .50, .42) if not back else .005 * bump(y, 1.27, .06) * bump(np.abs(a), .62, .36)
                # 가운데로 모인 등줄기
                pf = pf + .0045 * bump(a, 0, .085) * smooth(1.33, 1.24, y)
                return f.tor(a + PI * back, y, .0235 + pf)
            W = lambda U, V, g=g: tw(g(U, V))
            shell(m, g, 18, 8, W, tx('chest', .5, 1, .5 * back), fl('leather'), LEATHER, LEATHER, .0065, LTH, LTH)
            if self.far():
                continue
            u = np.r_[np.linspace(0, 1, 13), np.ones(4), np.linspace(1, 0, 13), np.zeros(4)]
            v = np.r_[np.zeros(13), np.linspace(.2, .8, 4), np.ones(13), np.linspace(.8, .2, 4)]
            self.edge(g, u, v, .0046, lambda P, t: tw(P), n=60, closed=True, lift=-.001)
            for s in (-1, 1):
                for v_ in (.22, .50, .78):
                    p = g(np.array(.5 + s * .462), np.array(v_))
                    self.stud(p, out((.5 + s * .462 - .5) * 2 * A + PI * back), .0056, tw(p[None]), sides=7)
        if self.far():
            return
        # 가슴 한가운데의 둥근 표식
        c, n = f.tor(0, 1.212, .040), np.array([0, .04, 1.0])
        w = tw(c[None])
        lathe(m, c, n, [(.034, -.010), (.034, .001), (.031, .005), (.0265, .005), (.0245, .0025), (.0225, .0025)], w, GOLD, METAL, 20, slot=MTL)
        lathe(m, c, n, [(.0230, .0020), (.0195, .0060), (.0110, .0095), (0, .0105)], w, fl('plain'), LEATHER, 16, slot=TRM)
        for i in range(8):
            a = i / 8 * 2 * PI
            self.stud(c + np.array([np.cos(a) * .0288, np.sin(a) * .0288, .0045]), n, .0030, w, sides=6)

    def harness(self):
        """가슴 표식에서 어깨를 넘어 등으로 가는 색 띠"""
        m, f, tw = self.m, self.f, self.f.tw(.18)
        for s in (-1, 1):
            q = np.array([(s * .07, 1.216), (s * .42, 1.292), (s * .70, 1.342), (s * 1.02, 1.374), (s * 1.55, 1.386), (s * 2.15, 1.372), (s * 2.62, 1.318), (s * 2.92, 1.240)])
            o = np.interp(q[:, 1], [1.215, 1.25, 1.30, 1.35, 1.39], [.035, .040, .040, .037, .030])
            nr = unit(out(q[:, 0]) + np.c_[0 * q[:, 0], 1.5 * smooth(1.33, 1.38, q[:, 1]), 0 * q[:, 0]])
            strap(m, f.tor(q[:, 0], q[:, 1], o), nr, .028, lambda P, t: tw(P), tx('collar', 1, 1), CLOTH, .0050, n=22, slot=TRM)
            if self.far():
                continue
            c = f.tor(s * .60, 1.326, .0465)
            n = unit(out(s * .60) + [0, .35, 0])
            x = unit(np.cross([0, 1.0, 0], n))
            y = np.cross(n, x)
            e = [c + x * a + y * b for a, b in ((-.0185, -.012), (.0185, -.012), (.0185, .012), (-.0185, .012), (-.0185, -.012))]
            for a, b in zip(e[:-1], e[1:]):
                cord(m, [a, (a + b) / 2, b], .0030, tw(c[None]), GOLD, METAL, n=2, sides=5, slot=MTL)

    def stand(self):
        """곧게 선 깃. 앞이 조금 벌어진다"""
        m, f, tw = self.m, self.f, self.f.tw(.1)
        i, j = self.sk.id('neck'), self.sk.id('chest')

        def g(U, V):
            th = .24 + (2 * PI - .48) * U
            c = np.cos(th)
            y = 1.374 - .018 * np.maximum(c, 0) + V * (.050 - .006 * np.maximum(c, 0))
            return f.tor(th, y, .0168 + .009 * V)
        W = {i: .45, j: .55}
        shell(m, g, 20, 3, W, lambda u, v: tx('neck')(u, 1 - v), fl('plain'), CLOTH, CLOTH, .0042, TOP, UND)
        if not self.far():
            self.edge(g, np.r_[np.zeros(4), np.linspace(.02, .98, 17), np.ones(4)], np.r_[0, .45, .85, .985, np.ones(17), .985, .85, .45, 0], .0043, W, n=50)

    # ── 어깨 ──
    def pauldron(self, sd):
        """둥근 어깨쇠와 그 아래로 겹친 두 장"""
        m, f = self.m, self.f
        k = -1 if sd == 'L' else 1
        F, r, al = f.arm(sd), f.k, f.al
        c0, x0, z0, t0 = F(np.array(0.0))
        d0 = x0 * np.sign(x0[0] * k)
        up = -t0
        a = .34
        u, d = up * np.cos(a) - d0 * np.sin(a), d0 * np.cos(a) + up * np.sin(a)
        C = c0 - d0 * .004 + up * .002
        half = f.tw(.55)
        jw = half((c0 + up * .03)[None])
        arm = F.w([.08])
        A = 1.62

        def dome(U, V):
            th = (np.asarray(U, float) - .5) * 2 * A
            e = 1 - (th / A) ** 2
            ph = mix(.10, 1.78 + .44 * e, V)
            q = np.minimum(ph, PI / 2)
            lo = np.maximum(ph - PI / 2, 0)
            keel = 1 + .055 * bump(th, 0, .13) * smooth(.15, .6, ph)
            s = np.sin(q) * keel + lo * .10
            return C + d * (.0720 * s * np.cos(np.clip(th, -PI / 2, PI / 2)) - .006 * np.maximum(np.abs(th) - PI / 2, 0))[..., None] * r + z0 * (.0725 * s * np.sin(th))[..., None] * r + u * (.0560 * np.cos(q) - .072 * lo)[..., None] * r
        W = jw * .55 + arm * .45
        shell(m, dome, 14, 9, W, tx('plate'), fl('leather'), LEATHER, LEATHER, .0060, LTH, LTH, face=d0)
        if not self.far():
            us = np.r_[np.linspace(0, 1, 15), np.ones(6), np.zeros(6)]
            vs = np.r_[np.ones(15), np.linspace(.86, .06, 6), np.linspace(.06, .86, 6)]
            self.edge(dome, us, vs, .0042, W, n=46, closed=True)
            p = dome(np.array(.5), np.array(.46))
            nn = unit(p - C)
            lathe(m, p - nn * .001, nn, [(.0200, -.003), (.0200, .002), (.0175, .0045), (.0150, .0030), (.0110, .0065), (.0050, .0095), (0, .0100)], W, GOLD, METAL, 14, slot=MTL)
        for i, (s0, s1, r0, r1, A2) in enumerate(((.046, .092, .0660, .0715, 1.36), (.086, .130, .0640, .0690, 1.18))):
            def lame(U, V, s0=s0, s1=s1, r0=r0, r1=r1, A2=A2):
                th = (np.asarray(U, float) - .5) * 2 * A2
                e = 1 - (th / A2) ** 2
                s = mix(s0, s1 + .016 * e, V) * al
                c, x, z, t = F(s)
                dd = x * np.sign((x[..., :1] * k).mean())
                return c + (dd * np.cos(th)[..., None] + z * np.sin(th)[..., None] * 1.05) * (mix(r0, r1, V) * r)[..., None]
            W2 = jw * (.30 - .12 * i) + arm * (.70 + .12 * i)
            shell(m, lame, 10, 3, W2, tx('plate', 1, .3, 0, .70), fl('leather'), LEATHER, LEATHER, .0050, LTH, LTH, face=d0)
            if not self.far():
                self.edge(lame, np.r_[0, np.linspace(0, 1, 13), 1], np.r_[.1, np.ones(13), .1], .0036, W2, n=26)

    # ── 허리 ──
    def buckle(self, y=1.014, off=.036):
        """매듭무늬를 새긴 네모 장식"""
        m, f = self.m, self.f
        c = f.tor(0, y, off)
        w = f.tw()(c[None])
        n = np.array([0, .02, 1.0])
        V, T = boxy((.036, .029, .0045))
        solid(m, V + c, T, w, lambda p, q: R['metal'](clamp(.5 + (p[:, 0] - c[0]) * 4), clamp(.5 + (p[:, 1] - c[1]) * 4)), METAL, .003, 2, slot=MTL)
        if self.far():
            return
        z = c + [0, 0, .0050]
        P = lambda q: [z + [a, b, 0] for a, b in q]
        cord(m, P([(-.031, -.024), (.031, -.024), (.031, .024), (-.031, .024), (-.031, -.024)]), .0028, w, GOLD, METAL, closed=True, n=28, sides=5, slot=MTL)
        for q in ([(-.018, 0), (0, .014), (.018, 0), (0, -.014), (-.018, 0)], [(-.010, .012), (-.022, .015), (-.018, .003), (0, -.004), (.018, .003), (.022, .015), (.010, .012)], [(-.010, -.012), (-.022, -.015), (-.018, -.003), (0, .004), (.018, -.003), (.022, -.015), (.010, -.012)]):
            cord(m, P(q), .0023, w, GOLD, METAL, closed=q[0] == q[-1], n=18, sides=5, slot=MTL)
        lathe(m, z, n, [(.0075, -.001), (.0070, .003), (.0035, .0052), (0, .0056)], w, fl('plain'), LEATHER, 10, slot=TRM)

    def panel(self, c0, hw, y0, y1, off, tex, slot, mat, flare=.085, point=.040, rim=True, th=.0060, us=8, vs=8, wid=.10, cut=(0, 1), r=.0040, sink=0):
        """허리에서 드리운 판 한 장. 아래 끝은 가운데가 뾰족하다"""
        m, f = self.m, self.f

        def g(U, V):
            U, V = np.asarray(U, float), np.asarray(V, float)
            t = c0 + (U - .5) * 2 * hw * (1 + wid * V)
            y = mix(y0, y1 + point * np.abs(2 * U - 1) ** 1.3, V)
            q = f.tor(t, np.maximum(y, .885), off) + out(t) * (flare * f.ll * (y0 - y) / .4 * (1 + .25 * np.abs(np.sin(t))) ** 1.0)[..., None]
            q[..., 1] = f.Y(y)
            return q

        def W(U, V):
            t = c0 + (np.asarray(U) - .5) * 2 * hw
            y = mix(y0, y1, V)
            return f.kw(t, y - sink * smooth(.74, .54, y))
        shell(m, g, us, vs, W, tx(tex, cut[1] - cut[0], 1, cut[0]), fl('leather' if mat == LEATHER else 'plain'), mat, mat, th, slot, slot)
        if rim and not self.far():
            u = np.r_[np.zeros(6), np.linspace(0, 1, 9), np.ones(6)]
            v = np.r_[np.linspace(.03, .92, 6), np.ones(9), np.linspace(.92, .03, 6)]
            pts = g(u, v)
            ww = W(u, v)
            s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))]
            s /= s[-1]

            def Wc(P, t):
                q = np.stack([np.interp(np.broadcast_to(np.asarray(t, float), (len(P),)), s, ww[:, b]) for b in range(NB)], -1)
                return q
            cord(m, pts, r, Wc, GOLD, METAL, n=40, sides=5, slot=MTL)
        return g, W

    def tassets(self):
        """허리 옆과 뒤를 덮는 가죽 치맛단"""
        for s in (-1, 1):
            self.panel(s * 2.52, .54, .992, .600, .034, 'tasset', LTH, LEATHER, flare=.080, cut=(0, 1) if s > 0 else (1, 0))
        for s in (-1, 1):
            self.panel(s * 1.32, .60, .992, .655, .042, 'tasset', LTH, LEATHER, flare=.095, cut=(0, 1) if s > 0 else (1, 0))

    def tabard(self):
        """앞으로 드리운 긴 천. 맹의 무늬를 수놓았다"""
        self.panel(0, .36, .996, .455, .036, 'tabard', TOP, CLOTH, flare=.078, point=.050, th=.0045, us=6, vs=10, wid=.18, r=.0032, sink=.075)

    def pleat(self, y1=.42, flare=.080, n=15, slot=LOW):
        """주름 잡은 속치마. 앞을 조금 튼다"""
        m, f = self.m, self.f
        top = 1.0

        def g(U, V):
            U, V = np.asarray(U, float), np.asarray(V, float)
            t = .10 + (2 * PI - .20) * U
            y = top - (top - y1) * V
            b = f.tor(t, np.maximum(y, .885), .020)
            pl = np.abs(((U * n) % 1) - .5) * 2
            q = b + out(t) * (flare * f.ll * V ** 1.12 * (1 + .25 * np.abs(np.sin(t))) + (pl - .5) * (.004 + .020 * V))[..., None]
            q[..., 1] = f.Y(y)
            return q
        us = np.sort(np.r_[np.arange(n) / n, (np.arange(n) + .5) / n, 1.0]) if LOD[0] == 1 else np.linspace(0, 1, (n if LOD[0] > .4 else 10) + 1)
        a = LOD[0]
        LOD[0] = 1.0 if a > .4 else a
        W = lambda U, V: f.kw(.10 + (2 * PI - .20) * U, top - (top - y1) * V)
        shell(m, g, us, np.linspace(0, 1, 9 if a == 1 else 5 if a > .4 else 3), W, tx('pleat'), fl('plain'), CLOTH, CLOTH, .0045, slot, slot)
        LOD[0] = a

    # ── 마을 사람의 덧옷 ──
    def vest(self):
        """솜을 두어 누빈 덧저고리. 깃과 앞섶, 겨드랑과 밑단에 털을 댔다"""
        m, f, tw = self.m, self.f, self.f.tw(.40)
        fw = lambda P, *_: tw(P)
        A = Curve([(.845, .27), (.95, .24), (1.06, .27), (1.18, .34), (1.28, .46), (1.345, .66), (1.388, .98)])
        y0, y1 = 1.386, .850

        def g(U, V):
            U, V = np.asarray(U, float), np.asarray(V, float)
            y = mix(y0, y1, V)
            a = A(y)
            t = a + (2 * PI - 2 * a) * U
            q = .0110 * np.sin(np.pi * clamp((y - .87) / .48))
            b = f.tor(t, np.maximum(y, .885), .0310 + q + .010 * smooth(1.0, .86, y))
            b = b + out(t) * (.030 * smooth(.98, .85, y))[..., None]
            b[..., 1] = f.Y(y)
            return b

        def W(U, V):
            P = g(U, V)
            y = mix(y0, y1, np.asarray(V, float)).ravel()
            k = smooth(.98, .90, y)[:, None]
            a = A(y)
            t = a + (2 * PI - 2 * a) * np.asarray(U, float).ravel()
            return tw(P) * (1 - k) + f.kw(t, y) * k
        shell(m, g, 30, 16, W, tx('quilt'), fl('fur', .5, .7, .3), CLOTH, FUR, .010, LOW, CPE)
        rng = np.random.default_rng(12)
        # 깃과 밑단의 털은 바로 밑 거죽의 무게를 그대로 따른다
        gu, gv = (q.ravel() for q in np.meshgrid(np.linspace(0, 1, 73), np.linspace(0, 1, 49), indexing='ij'))
        gp, gw = g(gu, gv), W(gu, gv)
        lay = lambda P, *_: gw[((np.asarray(P, float).reshape(-1, 1, 3) - gp[None]) ** 2).sum(-1).argmin(1)]
        if self.far():
            for s in (-1, 1):
                v = np.linspace(0, 1, 7)
                cord(m, g(0 * v + (0 if s > 0 else 1), v) + [0, 0, .004], .020, lay, fl('fur', .5, .75, .3), FUR, n=8, sides=6, slot=CPE)
            v = np.linspace(0, 1, 13)
            cord(m, g(v, 0 * v + 1), .020, lay, fl('fur', .5, .75, .3), FUR, n=14, sides=6, slot=CPE)
            return
        # 앞섶과 목둘레
        for s in (0, 1):
            v = np.linspace(0, 1, 15)
            cord(m, g(0 * v + s, v), .0150, lay, fl('fur', .5, .7, .3), FUR, n=18, sides=7, slot=CPE)
            e = lambda t, s=s: g(np.array(float(s)), np.array(clamp(t)))
            x = 1 if s == 0 else -1
            up = lambda t, dx, x=x: np.array([x * dx * .35, .1, 1.0]) if t > .20 else np.array([x * .7, .8, .7])
            for dx in (.80, -.75):
                fleece(m, lambda t, e=e, x=x, dx=dx: e(t) - [x * dx * .010, 0, -.006], lambda t, dx=dx: up(t, dx), lambda t, x=x, dx=dx: np.array([x * dx, -.75, .05]), 13, .040, lambda t, e=e: lay(e(t)), rng, closed=False, lift=.34)
        v = np.linspace(.0, 1, 23)
        cord(m, g(v, 0 * v + 1), .0150, lay, fl('fur', .5, .7, .3), FUR, n=34, sides=7, slot=CPE)

        def hem(t):
            return g(np.array(clamp(t)), np.array(1.0))

        hw = lambda t: lay(hem(t))
        o = lambda t: hem(t) * [1, 0, 1] + [0, .02, 0]
        for r, (dy, L) in enumerate(((.014, .038), (-.002, .045))):
            fleece(m, lambda t, dy=dy: hem(t) + [0, dy, 0], o, lambda t, r=r: unit(o(t)) * (.50 - .25 * r) + [0, -1.0, 0], 34, L, hw, rng, closed=False, lift=.26)
        # 겨드랑 둘레
        for sd, k in (('L', -1), ('R', 1)):
            F = f.arm(sd)
            c, x, z, t_ = F(np.array(.016 * f.al))
            d = x * np.sign(x[0] * k)
            nrm = unit(t_ + d * .42)
            e1 = unit(d - nrm * (d @ nrm))
            e2 = np.cross(nrm, e1)
            e2 = e2 * np.sign(e2[2])
            rr = .0600 * f.k
            loop = lambda t, c=c, e1=e1, e2=e2: c + e1 * np.cos(t * 2 * PI) * rr * 1.02 + e2 * np.sin(t * 2 * PI) * rr * 1.08
            ww = f.tw(.55)
            a = np.linspace(0, 1, 17)
            cord(m, np.array([loop(t) for t in a]), .0110, lambda P, t: ww(P), fl('fur', .5, .7, .3), FUR, n=24, sides=7, slot=CPE, closed=True)
            # 소매 쪽으로 나란히 눕는다
            fleece(m, loop, lambda t, loop=loop, c=c, nrm=nrm: unit(loop(t) - c) + nrm * .10, lambda t, loop=loop, c=c, nrm=nrm: nrm + unit(loop(t) - c) * .16, 15, .032, lambda t, loop=loop: ww(loop(t)[None]), rng, lift=.22)

    def bib(self):
        """대장장이의 가죽 앞치마. 가슴부터 무릎까지 내려온다"""
        m, f, tw = self.m, self.f, self.f.tw(.2)
        yy = [1.300, 1.200, 1.100, 1.02, .95, .86, .70, .52]
        half = Curve(sorted([(1.300, .52), (1.20, .66), (1.100, .92), (1.02, 1.08), (.95, 1.06), (.86, 1.02), (.70, .98), (.52, .94)]))
        far_ = Curve([(.50, .150), (.70, .118), (.84, .092), (.90, .070), (.97, .044), (1.02, .040), (1.12, .034), (1.30, .030)])

        def g(U, V):
            y = np.interp(V, np.linspace(0, 1, 8), yy)
            t = (np.asarray(U, float) - .5) * 2 * half(y)
            q = f.tor(t, np.maximum(y, .885), 0) + out(t) * ((far_(y) + .005 * np.sin(np.asarray(U) * 13) * smooth(.9, .55, y)))[..., None]
            q[..., 1] = f.Y(y - .02 * (2 * np.asarray(U, float) - 1) ** 2 * (np.asarray(V) > .9))
            return q

        def W(U, V):
            y = np.interp(np.asarray(V, float), np.linspace(0, 1, 8), yy).ravel()
            k = smooth(1.0, .92, y)[:, None]
            return tw(g(U, V)) * (1 - k) + f.kw((np.asarray(U, float).ravel() - .5) * 2 * half(y), y) * k
        shell(m, g, 14, 14, W, tx('hide'), fl('leather'), LEATHER, LEATHER, .0055, LTH, LTH)
        for s in (-1, 1):
            q = np.array([(s * .50, 1.292), (s * .74, 1.345), (s * 1.05, 1.378), (s * 1.60, 1.388), (s * 2.25, 1.366), (s * 2.75, 1.305), (s * 3.14, 1.215), (s * 3.50, 1.115), (s * 3.70, 1.020)])
            strap(m, f.tor(q[:, 0], q[:, 1], .030), unit(out(q[:, 0]) + np.c_[0 * q[:, 0], 1.4 * smooth(1.33, 1.38, q[:, 1]), 0 * q[:, 0]]), .024, lambda P, t: tw(P), tx('belt', .8), LEATHER, .0040, n=30, slot=LTH)
            if not self.far():
                self.stud(g(np.array(.5 + s * .46), np.array(.02)), out(s * .5), .0070, tw(g(np.array([.5 + s * .46]), np.array([.02]))))
        t = np.linspace(0, 2 * PI, 19)
        strap(m, f.tor(t, 1.018, .046), out(t), .026, lambda P, u: tw(P), tx('belt'), LEATHER, .0042, n=30, closed=True, slot=LTH)
